import { LIMITS, type Attachment, type ChatMessage, type Conversation } from '../types/chat';

export const IMAGE_EXTENSIONS = new Set(['.png', '.jpg', '.jpeg', '.webp', '.gif']);

export const BLOCKED_EXTENSIONS = new Set([
  '.html', '.htm', '.xhtml', '.svg', '.js', '.mjs', '.cjs', '.ts', '.jsx', '.tsx', '.exe', '.dll',
  '.bat', '.cmd', '.sh', '.ps1', '.php', '.jsp', '.asp', '.aspx', '.msi', '.vbs', '.jar', '.scr',
]);

export const ALLOWED_FILE_EXTENSIONS = new Set([
  ...IMAGE_EXTENSIONS,
  '.pdf', '.txt', '.md', '.csv', '.json', '.doc', '.docx', '.xls', '.xlsx', '.ppt', '.pptx',
  '.zip', '.rar', '.7z', '.mp3', '.wav', '.mp4', '.webm',
]);

export function extensionOf(name: string): string {
  const dot = name.lastIndexOf('.');
  return dot >= 0 ? name.slice(dot).toLowerCase() : '';
}

/**
 * Kiểm tra nhanh phía client (đuôi tệp, dung lượng) để báo lỗi sớm. KHÔNG phải kiểm tra bảo mật:
 * server xác thực lại theo nội dung thật (magic bytes) khi upload.
 */
export function precheckFile(name: string, size: number): { ok: true; kind: 'image' | 'file' } | { ok: false; reason: string } {
  if (size <= 0) return { ok: false, reason: 'Tệp tin rỗng không thể tải lên.' };
  const ext = extensionOf(name);
  if (BLOCKED_EXTENSIONS.has(ext)) return { ok: false, reason: `Định dạng tệp "${ext}" bị chặn vì lý do bảo mật.` };
  if (!ext || !ALLOWED_FILE_EXTENSIONS.has(ext)) return { ok: false, reason: `Định dạng tệp "${ext || 'không xác định'}" chưa được hỗ trợ.` };
  const kind = IMAGE_EXTENSIONS.has(ext) ? 'image' : 'file';
  const max = kind === 'image' ? LIMITS.imageMaxBytes : LIMITS.fileMaxBytes;
  if (size > max) return { ok: false, reason: `Kích thước ${kind === 'image' ? 'ảnh' : 'tệp'} vượt quá giới hạn ${max / 1024 / 1024} MB.` };
  return { ok: true, kind };
}

/** Hợp nhất danh sách tin theo id do server cấp (không trùng, đúng thứ tự). */
export function mergeMessages(existing: ChatMessage[], incoming: ChatMessage[]): ChatMessage[] {
  if (!incoming.length) return existing;
  const byId = new Map(existing.map((m) => [m.id, m]));
  for (const m of incoming) byId.set(m.id, m);
  return [...byId.values()].sort((a, b) => a.id - b.id);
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

export function getConversationPreview(conv: Conversation): string {
  return conv.lastMessage?.preview ?? 'Bắt đầu cuộc trò chuyện mới';
}

export function filterAndSortConversations(
  conversations: Conversation[],
  messagesByRoom: Record<string, ChatMessage[]>,
  unreadByRoom: Record<string, number>,
  query: string,
  tab: 'all' | 'unread' | 'group',
): Conversation[] {
  const q = query.trim().toLowerCase();
  return [...conversations]
    .filter((conv) => {
      if (tab === 'unread' && (unreadByRoom[conv.id] ?? 0) <= 0) return false;
      if (tab === 'group' && conv.type !== 'group') return false;
      if (!q) return true;
      if (conv.title.toLowerCase().includes(q) || conv.subtitle.toLowerCase().includes(q)) return true;
      if (conv.lastMessage?.preview.toLowerCase().includes(q)) return true;
      // Tìm trong các tin đã tải của phòng (tin của phòng chưa mở không nằm ở client)
      return (messagesByRoom[conv.id] ?? []).some(
        (m) => !m.deleted && (m.plainText.toLowerCase().includes(q) || m.attachments.some((a) => a.name.toLowerCase().includes(q))),
      );
    })
    .sort((a, b) => (b.lastMessage?.createdAt ?? b.updatedAt) - (a.lastMessage?.createdAt ?? a.updatedAt));
}

type RoomAttachment = Attachment & { messageId: number; senderName: string; createdAt: number };

export function collectRoomAttachments(messages: ChatMessage[] | undefined): { images: RoomAttachment[]; files: RoomAttachment[] } {
  const images: RoomAttachment[] = [];
  const files: RoomAttachment[] = [];
  for (const msg of [...(messages ?? [])].reverse()) {
    if (msg.deleted || msg.id < 0) continue;
    for (const att of msg.attachments) {
      const item = { ...att, messageId: msg.id, senderName: msg.senderName, createdAt: msg.createdAt };
      (att.kind === 'image' ? images : files).push(item);
    }
  }
  return { images, files };
}

export function formatShortTime(timestamp: number): string {
  const d = new Date(timestamp);
  return `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
}

export function isSameDay(a: number, b: number): boolean {
  const da = new Date(a);
  const db = new Date(b);
  return da.getFullYear() === db.getFullYear() && da.getMonth() === db.getMonth() && da.getDate() === db.getDate();
}

export function formatDateSeparator(timestamp: number): string {
  const now = Date.now();
  if (isSameDay(timestamp, now)) return 'Hôm nay';
  if (isSameDay(timestamp, now - 24 * 60 * 60 * 1000)) return 'Hôm qua';
  const d = new Date(timestamp);
  return `${String(d.getDate()).padStart(2, '0')}/${String(d.getMonth() + 1).padStart(2, '0')}/${d.getFullYear()}`;
}
