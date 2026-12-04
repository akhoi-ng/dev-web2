import type { Prisma, PrismaClient } from '@prisma/client';
import { REACTION_CHOICES, type ChatMessage, type HistoryPage, type MessageReaction, type SendAttachmentRef, type WsErrorCode } from '../src/types/chat.ts';
import type { Config } from './config.ts';
import { MESSAGE_INCLUDE, messageDto, reactionsDto, type MessageRow } from './dto.ts';
import { WsError, isUniqueViolation } from './errors.ts';
import { log } from './log.ts';
import { CONTENT_FORMAT, CONTENT_VERSION, checkContent } from './sanitize.ts';
import type { LocalStorage } from './storage.ts';

export interface SendInput {
  roomId: string;
  sender: { id: string; name: string; avatarUrl: string };
  deviceHash: string;
  clientMessageId: string;
  body: string;
  attachments: SendAttachmentRef[];
  replyToId: number | null;
}

export type SendResult =
  | { ok: true; duplicate: boolean; message: ChatMessage }
  | { ok: false; code: WsErrorCode; message: string };

const LOCK_NAMESPACE = 0x534f4e47; // "SONG"
const MAX_ATTACHMENTS = 10;

/**
 * Lưu một tin. Hàm này CHỈ GHI; hub phát message:new sau khi hàm trả ok (transaction đã commit).
 *
 *   1. Phòng tồn tại; tối đa 10 tệp, không trùng id
 *   2. Validate kích thước + sanitize + kiểm tra rỗng
 *   3. Transaction:
 *        a. pg_advisory_xact_lock theo phòng -> tin cùng phòng commit tuần tự, thứ tự id = thứ tự commit
 *        b. clientMessageId đã có -> trả bản ghi cũ (duplicate), không tạo mới
 *        c. replyToId phải là tin cùng phòng
 *        d. Tệp phải tồn tại, đang 'unattached', tối đa 1 ảnh
 *        e. INSERT message, rồi UPDATE từng tệp WHERE status='unattached' (phải đổi đúng 1 dòng)
 *   4. Lỗi bất kỳ -> rollback toàn bộ, tệp vẫn 'unattached'
 */
export async function saveMessage(deps: { prisma: PrismaClient; config: Config }, input: SendInput): Promise<SendResult> {
  const { prisma, config } = deps;

  const room = await prisma.room.findUnique({ where: { id: input.roomId }, select: { id: true } });
  if (!room) return { ok: false, code: 'ROOM_NOT_FOUND', message: `Phòng "${input.roomId}" không tồn tại` };

  const refs = input.attachments;
  if (refs.length > MAX_ATTACHMENTS) return { ok: false, code: 'TOO_MANY_ATTACHMENTS', message: `Tối đa ${MAX_ATTACHMENTS} tệp mỗi tin` };
  if (new Set(refs.map((r) => r.id)).size !== refs.length) return { ok: false, code: 'INVALID_INPUT', message: 'Tệp đính kèm bị trùng' };

  const content = checkContent(input.body, refs.length > 0, config.messageMaxBytes);
  if (!content.ok) return { ok: false, code: content.code, message: content.message };

  try {
    const outcome = await prisma.$transaction(async (tx) => {
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(${LOCK_NAMESPACE}::int, hashtext(${input.roomId}))`;

      const existing = await tx.message.findUnique({ where: { clientMessageId: input.clientMessageId }, include: MESSAGE_INCLUDE });
      if (existing) return { kind: 'existing' as const, record: existing };

      if (input.replyToId !== null) {
        const target = await tx.message.findFirst({ where: { id: input.replyToId, roomId: input.roomId }, select: { id: true } });
        if (!target) throw new WsError('INVALID_REPLY', 'Tin được trả lời không thuộc phòng này');
      }

      if (refs.length) {
        const rows = await tx.attachment.findMany({ where: { id: { in: refs.map((r) => r.id) } }, select: { id: true, kind: true, status: true } });
        if (rows.length !== refs.length) throw new WsError('ATTACHMENT_NOT_FOUND', 'Tệp đính kèm không tồn tại hoặc đã hết hạn, hãy chọn lại');
        if (rows.some((r) => r.status !== 'unattached')) throw new WsError('ATTACHMENT_ALREADY_ATTACHED', 'Tệp đã được gắn cho tin nhắn khác');
        if (rows.filter((r) => r.kind === 'image').length > 1) throw new WsError('TOO_MANY_IMAGES', 'Mỗi tin nhắn chỉ được đính kèm tối đa 1 hình ảnh');
      }

      if (config.faults.has('message-insert')) throw new Error('FAULT_INJECTION message-insert: giả lập ghi DB lỗi');

      const created = await tx.message.create({
        data: {
          roomId: input.roomId,
          clientMessageId: input.clientMessageId,
          senderId: input.sender.id,
          senderName: input.sender.name,
          senderAvatar: input.sender.avatarUrl,
          senderDeviceHash: input.deviceHash,
          contentFormat: CONTENT_FORMAT,
          contentVersion: CONTENT_VERSION,
          contentBody: content.body,
          plainText: content.plainText,
          attachmentCount: refs.length,
          replyToId: input.replyToId,
        },
      });

      const now = new Date();
      for (const [position, ref] of refs.entries()) {
        const { count } = await tx.attachment.updateMany({
          where: { id: ref.id, status: 'unattached' },
          data: { status: 'attached', messageId: created.id, position, caption: cleanCaption(ref.caption), attachedAt: now },
        });
        if (count !== 1) throw new WsError('ATTACHMENT_ALREADY_ATTACHED', 'Tệp đã được gắn cho tin nhắn khác');
      }
      await tx.room.update({ where: { id: input.roomId }, data: { updatedAt: created.createdAt } });

      const full = await tx.message.findUniqueOrThrow({ where: { id: created.id }, include: MESSAGE_INCLUDE });
      return { kind: 'created' as const, record: full };
    });

    if (outcome.kind === 'created') return { ok: true, duplicate: false, message: messageDto(outcome.record) };
    return duplicateOf(outcome.record, input.roomId);
  } catch (err) {
    // Lần gửi song song cùng clientMessageId (khác phòng) đụng UNIQUE, hoặc lỗi tệp do chính lần gửi
    // trước của tin này: kiểm tra lại bản ghi theo clientMessageId
    if (isUniqueViolation(err, 'client_message_id') || err instanceof WsError) {
      const existing = await prisma.message.findUnique({ where: { clientMessageId: input.clientMessageId }, include: MESSAGE_INCLUDE });
      if (existing) return duplicateOf(existing, input.roomId);
    }
    if (err instanceof WsError) return { ok: false, code: err.code, message: err.message };
    if (isUniqueViolation(err, 'message_id')) return { ok: false, code: 'TOO_MANY_IMAGES', message: 'Mỗi tin nhắn chỉ được đính kèm tối đa 1 hình ảnh' };
    log.error('lưu tin nhắn lỗi', err, { roomId: input.roomId, clientMessageId: input.clientMessageId });
    return { ok: false, code: 'INTERNAL', message: 'Không lưu được tin nhắn, hãy gửi lại' };
  }
}

function cleanCaption(caption: string | undefined): string | null {
  if (!caption) return null;
  const c = caption.replace(/[\u0000-\u001f\u007f]/g, ' ').trim().slice(0, 300);
  return c || null;
}

function duplicateOf(record: MessageRow, roomId: string): SendResult {
  if (record.roomId !== roomId) {
    return { ok: false, code: 'CLIENT_ID_CONFLICT', message: 'clientMessageId đã được dùng cho một tin ở phòng khác' };
  }
  return { ok: true, duplicate: true, message: messageDto(record) };
}

/**
 * Thu hồi tin (soft delete): chỉ đúng người gửi TRÊN ĐÚNG trình duyệt đã gửi (khóa thiết bị).
 * Nội dung bị xóa khỏi DB; bản ghi tệp bị xóa trong transaction, tệp trên đĩa xóa sau khi commit.
 * Trả về { alreadyDeleted } để hub không phát lại sự kiện.
 */
export async function deleteMessage(
  deps: { prisma: PrismaClient; storage: LocalStorage },
  input: { roomId: string; messageId: number; senderId: string; deviceHash: string },
): Promise<{ alreadyDeleted: boolean }> {
  const { prisma, storage } = deps;
  const keys = await prisma.$transaction(async (tx) => {
    const msg = await tx.message.findFirst({ where: { id: input.messageId, roomId: input.roomId } });
    if (!msg) throw new WsError('MESSAGE_NOT_FOUND', 'Tin nhắn không tồn tại trong phòng này');
    if (msg.deletedAt) return null;
    if (msg.senderId !== input.senderId || !msg.senderDeviceHash || msg.senderDeviceHash !== input.deviceHash) {
      throw new WsError('FORBIDDEN', 'Chỉ người gửi, trên trình duyệt đã gửi, mới thu hồi được tin này');
    }
    const atts = await tx.attachment.findMany({ where: { messageId: msg.id }, select: { storageKey: true } });
    await tx.attachment.deleteMany({ where: { messageId: msg.id } });
    await tx.reaction.deleteMany({ where: { messageId: msg.id } });
    await tx.message.update({
      where: { id: msg.id },
      data: { deletedAt: new Date(), contentBody: '', plainText: '', attachmentCount: 0 },
    });
    return atts.map((a) => a.storageKey);
  });
  if (keys === null) return { alreadyDeleted: true };
  for (const key of keys) {
    // Lỗi xóa tệp: tệp không còn bản ghi -> job dọn tệp mồ côi sẽ xóa sau
    await storage.delete(key).catch((err) => log.error('xóa tệp của tin thu hồi lỗi', err, { key }));
  }
  return { alreadyDeleted: false };
}

/** Bật/tắt một reaction của một hồ sơ trên một tin; trả danh sách reaction mới của tin. */
export async function toggleReaction(
  prisma: PrismaClient,
  input: { roomId: string; messageId: number; profileId: string; emoji: string },
): Promise<MessageReaction[]> {
  if (!(REACTION_CHOICES as readonly string[]).includes(input.emoji)) {
    throw new WsError('INVALID_INPUT', 'Biểu tượng cảm xúc không hợp lệ');
  }
  return prisma.$transaction(async (tx: Prisma.TransactionClient) => {
    const msg = await tx.message.findFirst({ where: { id: input.messageId, roomId: input.roomId }, select: { id: true, deletedAt: true } });
    if (!msg || msg.deletedAt) throw new WsError('MESSAGE_NOT_FOUND', 'Tin nhắn không tồn tại hoặc đã thu hồi');
    const key = { messageId_profileId_emoji: { messageId: msg.id, profileId: input.profileId, emoji: input.emoji } };
    const existing = await tx.reaction.findUnique({ where: key });
    if (existing) await tx.reaction.delete({ where: key });
    else await tx.reaction.create({ data: { messageId: msg.id, profileId: input.profileId, emoji: input.emoji } });
    return reactionsDto(await tx.reaction.findMany({ where: { messageId: msg.id }, orderBy: { createdAt: 'asc' } }));
  });
}

/**
 * Lịch sử một phòng, luôn theo id tăng dần:
 *   after=<id>  : tin có id > after (bù phần bỏ lỡ; lặp tới hasMore=false)
 *   before=<id> : trang cũ hơn
 *   không cursor: `limit` tin mới nhất
 */
export async function listMessages(
  prisma: PrismaClient,
  roomId: string,
  q: { after?: number; before?: number; limit: number },
): Promise<HistoryPage> {
  const take = q.limit + 1;
  if (q.after !== undefined) {
    const rows = await prisma.message.findMany({ where: { roomId, id: { gt: q.after } }, orderBy: { id: 'asc' }, take, include: MESSAGE_INCLUDE });
    return { messages: rows.slice(0, q.limit).map(messageDto), hasMore: rows.length > q.limit };
  }
  const rows = await prisma.message.findMany({
    where: { roomId, ...(q.before !== undefined ? { id: { lt: q.before } } : {}) },
    orderBy: { id: 'desc' },
    take,
    include: MESSAGE_INCLUDE,
  });
  return { messages: rows.slice(0, q.limit).reverse().map(messageDto), hasMore: rows.length > q.limit };
}
