import type { Prisma, PrismaClient } from "@prisma/client";
import type { Config } from "../config.js";
import { CONTENT_FORMAT, CONTENT_VERSION, checkContent } from "../content/sanitize.js";
import { messageDto, type MessageDto } from "../dto.js";
import { SendError, isUniqueViolation, type WsErrorCode } from "../errors.js";
import { log } from "../log.js";

export interface SendInput {
  roomId: string;
  displayName: string;
  clientMessageId: string;
  body: string;
  imageId: string | null;
}

export type SendResult =
  | { ok: true; duplicate: boolean; message: MessageDto }
  | { ok: false; code: WsErrorCode; message: string };

/** Khóa advisory theo phòng: namespace cố định + hash của roomId. */
const LOCK_NAMESPACE = 0x43484154; // "CHAT"

/**
 * Lưu một tin nhắn. Hàm này chỉ GHI; việc phát message:new do hub làm SAU KHI hàm trả về ok
 * (tức là sau khi transaction đã commit). Membership của connection đã được hub kiểm tra trước.
 *
 * Thứ tự:
 *   1. Phòng phải tồn tại
 *   2. Validate kích thước + sanitize + kiểm tra rỗng (checkContent)
 *   3. Transaction:
 *        a. pg_advisory_xact_lock theo phòng: các tin cùng phòng commit tuần tự, nên thứ tự id
 *           trùng thứ tự commit. Client tải `?after=<id>` không bỏ sót tin có id nhỏ hơn commit muộn.
 *        b. clientMessageId đã có -> trả bản ghi cũ (duplicate), không tạo mới, không phát lại
 *        c. Gắn ảnh: UPDATE ... WHERE id=? AND status='unattached' (đổi đúng 1 dòng, nếu không -> lỗi)
 *        d. INSERT message
 *   4. Mọi lỗi trong transaction -> rollback toàn bộ (ảnh trở lại 'unattached')
 */
export async function saveMessage(
  deps: { prisma: PrismaClient; config: Config },
  input: SendInput,
): Promise<SendResult> {
  const { prisma, config } = deps;

  const room = await prisma.room.findUnique({ where: { id: input.roomId }, select: { id: true } });
  if (!room) return { ok: false, code: "ROOM_NOT_FOUND", message: `Phòng "${input.roomId}" không tồn tại` };

  const content = checkContent(input.body, input.imageId !== null, config.messageMaxBytes);
  if (!content.ok) return { ok: false, code: content.code, message: content.message };

  try {
    const outcome = await prisma.$transaction(async (tx) => {
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(${LOCK_NAMESPACE}::int, hashtext(${input.roomId}))`;

      const existing = await tx.message.findUnique({ where: { clientMessageId: input.clientMessageId }, include: { image: true } });
      if (existing) return { kind: "existing" as const, record: existing };

      if (input.imageId) await attachImage(tx, input.imageId);

      if (config.faults.has("message-insert")) {
        throw new Error("FAULT_INJECTION message-insert: giả lập ghi DB lỗi");
      }

      const created = await tx.message.create({
        data: {
          roomId: input.roomId,
          clientMessageId: input.clientMessageId,
          displayName: input.displayName,
          contentFormat: CONTENT_FORMAT,
          contentVersion: CONTENT_VERSION,
          contentBody: content.body,
          imageId: input.imageId,
        },
        include: { image: true },
      });
      return { kind: "created" as const, record: created };
    });

    if (outcome.kind === "created") return { ok: true, duplicate: false, message: messageDto(outcome.record) };
    return duplicateOf(outcome.record, input.roomId);
  } catch (err) {
    // Hai lần gửi cùng clientMessageId chạy song song ở hai phòng khác nhau (khác khóa advisory)
    // có thể đụng UNIQUE; lỗi gắn ảnh cũng có thể do chính lần gửi trước của tin này. Kiểm tra lại.
    if (isUniqueViolation(err, "client_message_id") || err instanceof SendError) {
      const existing = await prisma.message.findUnique({ where: { clientMessageId: input.clientMessageId }, include: { image: true } });
      if (existing) return duplicateOf(existing, input.roomId);
    }
    if (err instanceof SendError) return { ok: false, code: err.code, message: err.message };
    if (isUniqueViolation(err, "image_id")) {
      return { ok: false, code: "IMAGE_ALREADY_ATTACHED", message: "Ảnh đã được gắn cho tin nhắn khác" };
    }
    log.error("lưu tin nhắn lỗi", err, { roomId: input.roomId, clientMessageId: input.clientMessageId });
    return { ok: false, code: "INTERNAL", message: "Không lưu được tin nhắn, hãy gửi lại" };
  }
}

async function attachImage(tx: Prisma.TransactionClient, imageId: string): Promise<void> {
  const { count } = await tx.image.updateMany({
    where: { id: imageId, status: "unattached" },
    data: { status: "attached", attachedAt: new Date() },
  });
  if (count === 1) return;
  const image = await tx.image.findUnique({ where: { id: imageId }, select: { status: true } });
  if (!image) throw new SendError("IMAGE_NOT_FOUND", "Ảnh không tồn tại hoặc đã hết hạn, hãy chọn lại ảnh");
  throw new SendError("IMAGE_ALREADY_ATTACHED", "Ảnh đã được gắn cho tin nhắn khác");
}

function duplicateOf(record: Parameters<typeof messageDto>[0], roomId: string): SendResult {
  if (record.roomId !== roomId) {
    return { ok: false, code: "CLIENT_ID_CONFLICT", message: "clientMessageId đã được dùng cho một tin ở phòng khác" };
  }
  return { ok: true, duplicate: true, message: messageDto(record) };
}
