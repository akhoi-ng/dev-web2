import type { Attachment, ChatMessage, Conversation, MessageReaction } from '../types/chat';

export const ALLOWED_IMAGE_MIMES = new Set([
  'image/png',
  'image/jpeg',
  'image/jpg',
  'image/webp',
  'image/gif',
]);

export const BLOCKED_EXTENSIONS = new Set([
  '.html',
  '.htm',
  '.xhtml',
  '.svg',
  '.js',
  '.mjs',
  '.cjs',
  '.ts',
  '.jsx',
  '.tsx',
  '.exe',
  '.dll',
  '.bat',
  '.cmd',
  '.sh',
  '.ps1',
  '.php',
  '.jsp',
  '.asp',
  '.aspx',
]);

export const ALLOWED_FILE_EXTENSIONS = new Set([
  '.png',
  '.jpg',
  '.jpeg',
  '.webp',
  '.gif',
  '.pdf',
  '.txt',
  '.md',
  '.csv',
  '.json',
  '.doc',
  '.docx',
  '.xls',
  '.xlsx',
  '.ppt',
  '.pptx',
  '.zip',
  '.rar',
  '.7z',
  '.mp3',
  '.wav',
  '.mp4',
  '.webm',
]);

export const MAX_UPLOAD_BYTES = 15 * 1024 * 1024; // 15 MB

/**
 * Idempotently appends or reconciles a message in a room list.
 * Deduplicates by message.id or matching optimistic clientId.
 */
export function upsertMessageIdempotent(
  existing: ChatMessage[],
  incoming: ChatMessage
): ChatMessage[] {
  const indexById = existing.findIndex((m) => m.id === incoming.id);
  if (indexById !== -1) {
    const next = [...existing];
    next[indexById] = incoming;
    return next;
  }
  if (incoming.clientId) {
    const indexByClient = existing.findIndex(
      (m) => m.clientId && m.clientId === incoming.clientId
    );
    if (indexByClient !== -1) {
      const next = [...existing];
      next[indexByClient] = incoming;
      return next;
    }
  }
  return [...existing, incoming].sort((a, b) => a.createdAt - b.createdAt);
}

/**
 * Toggles a user's emoji reaction on a message's reaction list.
 */
export function toggleMessageReaction(
  reactions: MessageReaction[],
  emoji: string,
  userId: string
): MessageReaction[] {
  const cleanEmoji = emoji.trim().slice(0, 8);
  if (!cleanEmoji || !userId) return reactions;

  const existingIdx = reactions.findIndex((r) => r.emoji === cleanEmoji);
  if (existingIdx === -1) {
    return [...reactions, { emoji: cleanEmoji, userIds: [userId] }];
  }

  const target = reactions[existingIdx];
  const hasReacted = target.userIds.includes(userId);
  const nextUserIds = hasReacted
    ? target.userIds.filter((id) => id !== userId)
    : [...target.userIds, userId];

  if (nextUserIds.length === 0) {
    return reactions.filter((_, idx) => idx !== existingIdx);
  }

  const next = [...reactions];
  next[existingIdx] = { emoji: cleanEmoji, userIds: nextUserIds };
  return next;
}

export function formatFileSize(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes < 0) return '0 B';
  if (bytes < 1024) return `${bytes} B`;
  const kb = bytes / 1024;
  if (kb < 1024) return `${kb.toFixed(kb >= 100 ? 0 : 1)} KB`;
  const mb = kb / 1024;
  if (mb < 1024) return `${mb.toFixed(mb >= 100 ? 0 : 1)} MB`;
  return `${(mb / 1024).toFixed(2)} GB`;
}

export function sanitizeDisplayFilename(name: string): string {
  const base = name.replace(/[/\\]/g, '_').replace(/[\x00-\x1f\x7f]/g, '').trim();
  if (!base) return 'tep-dinh-kem';
  return base.slice(0, 140);
}

export function validateUploadMetadata(
  originalName: string,
  mimeType: string,
  size: number
): { ok: true; kind: 'image' | 'file'; ext: string } | { ok: false; reason: string } {
  if (size <= 0) {
    return { ok: false, reason: 'Tệp tin rỗng không thể tải lên.' };
  }
  if (size > MAX_UPLOAD_BYTES) {
    return { ok: false, reason: 'Kích thước tệp vượt quá giới hạn 15 MB.' };
  }
  const cleanName = sanitizeDisplayFilename(originalName);
  const dotIdx = cleanName.lastIndexOf('.');
  const ext = dotIdx >= 0 ? cleanName.slice(dotIdx).toLowerCase() : '';

  if (BLOCKED_EXTENSIONS.has(ext)) {
    return { ok: false, reason: `Định dạng tệp "${ext}" bị chặn vì lý do bảo mật.` };
  }
  if (!ext || !ALLOWED_FILE_EXTENSIONS.has(ext)) {
    return { ok: false, reason: `Định dạng tệp "${ext || 'không xác định'}" chưa được hỗ trợ.` };
  }

  const isImageExt = ['.png', '.jpg', '.jpeg', '.webp', '.gif'].includes(ext);
  const isImageMime = ALLOWED_IMAGE_MIMES.has(mimeType.toLowerCase());
  const kind: 'image' | 'file' = isImageExt && isImageMime ? 'image' : 'file';

  return { ok: true, kind, ext };
}

export function getConversationPreview(messages: ChatMessage[] | undefined): string {
  if (!messages || messages.length === 0) {
    return 'Bắt đầu cuộc trò chuyện mới';
  }
  const last = messages[messages.length - 1];
  if (last.deleted) {
    return 'Tin nhắn đã được thu hồi';
  }
  if (last.plainText) {
    return last.plainText;
  }
  if (last.attachments.length > 0) {
    const imgCount = last.attachments.filter((a) => a.kind === 'image').length;
    const fileCount = last.attachments.length - imgCount;
    if (imgCount > 0 && fileCount === 0) {
      return imgCount === 1 ? 'Đã gửi một hình ảnh' : `Đã gửi ${imgCount} hình ảnh`;
    }
    if (fileCount > 0 && imgCount === 0) {
      return fileCount === 1
        ? `Đã gửi tệp: ${last.attachments[0].name}`
        : `Đã gửi ${fileCount} tệp tin`;
    }
    return `Đã gửi ${imgCount} ảnh và ${fileCount} tệp`;
  }
  return 'Tin nhắn mới';
}

export function filterAndSortConversations(
  conversations: Conversation[],
  messagesByRoom: Record<string, ChatMessage[]>,
  unreadByRoom: Record<string, number>,
  query: string,
  tab: 'all' | 'unread' | 'group'
): Conversation[] {
  const normalizedQuery = query.trim().toLowerCase();
  return [...conversations]
    .filter((conv) => {
      if (tab === 'unread' && (unreadByRoom[conv.id] ?? 0) <= 0) return false;
      if (tab === 'group' && conv.type !== 'group') return false;
      if (!normalizedQuery) return true;
      if (conv.title.toLowerCase().includes(normalizedQuery)) return true;
      if (conv.subtitle.toLowerCase().includes(normalizedQuery)) return true;
      const roomMsgs = messagesByRoom[conv.id] ?? [];
      return roomMsgs.some(
        (m) =>
          !m.deleted &&
          (m.plainText.toLowerCase().includes(normalizedQuery) ||
            m.attachments.some((a) => a.name.toLowerCase().includes(normalizedQuery)))
      );
    })
    .sort((a, b) => {
      const aLast = messagesByRoom[a.id]?.[messagesByRoom[a.id].length - 1]?.createdAt ?? a.updatedAt;
      const bLast = messagesByRoom[b.id]?.[messagesByRoom[b.id].length - 1]?.createdAt ?? b.updatedAt;
      return bLast - aLast;
    });
}

export function collectRoomAttachments(messages: ChatMessage[] | undefined): {
  images: Array<Attachment & { messageId: string; senderName: string; createdAt: number }>;
  files: Array<Attachment & { messageId: string; senderName: string; createdAt: number }>;
} {
  const images: Array<Attachment & { messageId: string; senderName: string; createdAt: number }> = [];
  const files: Array<Attachment & { messageId: string; senderName: string; createdAt: number }> = [];
  if (!messages) return { images, files };

  for (let i = messages.length - 1; i >= 0; i--) {
    const msg = messages[i];
    if (msg.deleted) continue;
    for (const att of msg.attachments) {
      const item = {
        ...att,
        messageId: msg.id,
        senderName: msg.senderName,
        createdAt: msg.createdAt,
      };
      if (att.kind === 'image') {
        images.push(item);
      } else {
        files.push(item);
      }
    }
  }
  return { images, files };
}

export function formatShortTime(timestamp: number): string {
  const d = new Date(timestamp);
  const hh = String(d.getHours()).padStart(2, '0');
  const mm = String(d.getMinutes()).padStart(2, '0');
  return `${hh}:${mm}`;
}

export function isSameDay(a: number, b: number): boolean {
  const da = new Date(a);
  const db = new Date(b);
  return (
    da.getFullYear() === db.getFullYear() &&
    da.getMonth() === db.getMonth() &&
    da.getDate() === db.getDate()
  );
}

export function formatDateSeparator(timestamp: number): string {
  const now = Date.now();
  if (isSameDay(timestamp, now)) return 'Hôm nay';
  const yesterday = now - 24 * 60 * 60 * 1000;
  if (isSameDay(timestamp, yesterday)) return 'Hôm qua';
  const d = new Date(timestamp);
  return `${String(d.getDate()).padStart(2, '0')}/${String(d.getMonth() + 1).padStart(2, '0')}/${d.getFullYear()}`;
}
