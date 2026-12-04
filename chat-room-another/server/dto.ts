import type { Attachment as AttachmentRow, Message, Profile, Reaction, Room, RoomMember } from '@prisma/client';
import type { Attachment, ChatMessage, Conversation, LastMessagePreview, MessageReaction, UserProfile } from '../src/types/chat.ts';
import { fileUrl } from './storage.ts';

/** Include chuẩn khi đọc tin để dựng DTO */
export const MESSAGE_INCLUDE = {
  attachments: { orderBy: { position: 'asc' as const } },
  reactions: { orderBy: { createdAt: 'asc' as const } },
};

export type MessageRow = Message & { attachments: AttachmentRow[]; reactions: Reaction[] };

export function attachmentDto(a: AttachmentRow): Attachment {
  return {
    id: a.id,
    kind: a.kind,
    url: fileUrl(a.storageKey),
    name: a.originalName,
    mimeType: a.mimeType,
    size: a.byteSize,
    ...(a.width ? { width: a.width } : {}),
    ...(a.height ? { height: a.height } : {}),
    ...(a.caption ? { caption: a.caption } : {}),
  };
}

export function reactionsDto(rows: Reaction[]): MessageReaction[] {
  const byEmoji = new Map<string, string[]>();
  for (const r of rows) {
    const list = byEmoji.get(r.emoji) ?? [];
    list.push(r.profileId);
    byEmoji.set(r.emoji, list);
  }
  return [...byEmoji.entries()].map(([emoji, userIds]) => ({ emoji, userIds }));
}

/** Cùng một cấu trúc cho lịch sử (HTTP), ack và message:new (WebSocket). */
export function messageDto(m: MessageRow): ChatMessage {
  const deleted = m.deletedAt !== null;
  return {
    id: m.id,
    clientMessageId: m.clientMessageId,
    roomId: m.roomId,
    senderId: m.senderId,
    senderName: m.senderName,
    senderAvatar: m.senderAvatar,
    format: m.contentFormat,
    version: m.contentVersion,
    html: deleted ? '' : m.contentBody,
    plainText: deleted ? '' : m.plainText,
    attachments: deleted ? [] : m.attachments.map(attachmentDto),
    reactions: deleted ? [] : reactionsDto(m.reactions),
    replyToId: m.replyToId,
    createdAt: m.createdAt.getTime(),
    deleted,
  };
}

export function profileDto(p: Profile): UserProfile {
  return { id: p.id, name: p.name, role: p.role, avatarUrl: p.avatarUrl, accentColor: p.accentColor };
}

/** Câu xem trước ở sidebar */
export function previewOf(m: Message & { attachments: Pick<AttachmentRow, 'kind' | 'originalName'>[] }): LastMessagePreview {
  let preview: string;
  if (m.deletedAt) preview = 'Tin nhắn đã được thu hồi';
  else if (m.plainText) preview = m.plainText.slice(0, 140);
  else {
    const images = m.attachments.filter((a) => a.kind === 'image').length;
    const files = m.attachments.length - images;
    if (images && !files) preview = 'Đã gửi một hình ảnh';
    else if (files && !images) preview = files === 1 ? `Đã gửi tệp: ${m.attachments[0]!.originalName}` : `Đã gửi ${files} tệp tin`;
    else if (images && files) preview = `Đã gửi ${images} ảnh và ${files} tệp`;
    else preview = 'Tin nhắn mới';
  }
  return {
    id: m.id,
    senderId: m.senderId,
    senderName: m.senderName,
    preview,
    createdAt: m.createdAt.getTime(),
    deleted: m.deletedAt !== null,
  };
}

export function conversationDto(
  r: Room & { members: RoomMember[] },
  last: (Message & { attachments: Pick<AttachmentRow, 'kind' | 'originalName'>[] }) | null,
): Conversation {
  return {
    id: r.id,
    title: r.title,
    type: r.type,
    avatarUrl: r.avatarUrl,
    subtitle: r.subtitle,
    memberIds: r.members.map((m) => m.profileId),
    seeded: r.seeded,
    updatedAt: r.updatedAt.getTime(),
    lastMessage: last ? previewOf(last) : null,
  };
}
