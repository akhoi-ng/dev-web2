/**
 * Hợp đồng dữ liệu dùng chung cho client và server (HTTP + WebSocket).
 * Đặc tả đầy đủ: DESIGN.md.
 */

/** Hồ sơ hiển thị: nhãn tự đặt, KHÔNG phải danh tính đã xác thực. */
export interface UserProfile {
  id: string;
  name: string;
  role: string;
  avatarUrl: string;
  accentColor: string;
}

/** Tệp đính kèm đã lưu trên server. URL do server dựng từ storageKey. */
export interface Attachment {
  id: string;
  kind: 'image' | 'file';
  url: string;
  name: string;
  mimeType: string;
  size: number;
  width?: number;
  height?: number;
  caption?: string;
}

export interface MessageReaction {
  emoji: string;
  userIds: string[];
}

export type DeliveryState = 'sending' | 'failed' | 'sent';

export interface ChatMessage {
  /** Id do server cấp; là thứ tự chuẩn. Tin đang chờ ack (chỉ ở client) có id âm. */
  id: number;
  clientMessageId: string;
  roomId: string;
  senderId: string;
  senderName: string;
  senderAvatar: string;
  format: string;
  version: number;
  /** HTML đã được server sanitize theo allowlist */
  html: string;
  plainText: string;
  attachments: Attachment[];
  reactions: MessageReaction[];
  replyToId: number | null;
  /** Giờ server (epoch ms) */
  createdAt: number;
  deleted: boolean;
  /** Chỉ có ở client: trạng thái gửi của tin do tab này gửi */
  delivery?: DeliveryState;
  deliveryError?: string;
}

export interface LastMessagePreview {
  id: number;
  senderId: string;
  senderName: string;
  preview: string;
  createdAt: number;
  deleted: boolean;
}

export interface Conversation {
  id: string;
  title: string;
  type: 'direct' | 'group';
  avatarUrl: string;
  subtitle: string;
  memberIds: string[];
  seeded: boolean;
  updatedAt: number;
  lastMessage: LastMessagePreview | null;
}

export interface TypingUser {
  roomId: string;
  userId: string;
  userName: string;
  updatedAt: number;
}

export interface ImageTextLayer {
  id: string;
  text: string;
  xPercent: number;
  yPercent: number;
  fontSize: number;
  color: string;
  background: 'none' | 'dark' | 'light';
  bold: boolean;
  italic: boolean;
}

export interface BootstrapPayload {
  conversations: Conversation[];
  directory: UserProfile[];
  onlineUserIds: string[];
}

export interface HistoryPage {
  messages: ChatMessage[];
  hasMore: boolean;
}

export type WsErrorCode =
  | 'BAD_FRAME'
  | 'NO_PROFILE'
  | 'ROOM_NOT_FOUND'
  | 'NOT_IN_ROOM'
  | 'PAYLOAD_TOO_LARGE'
  | 'EMPTY_MESSAGE'
  | 'ATTACHMENT_NOT_FOUND'
  | 'ATTACHMENT_ALREADY_ATTACHED'
  | 'TOO_MANY_IMAGES'
  | 'TOO_MANY_ATTACHMENTS'
  | 'INVALID_REPLY'
  | 'CLIENT_ID_CONFLICT'
  | 'MESSAGE_NOT_FOUND'
  | 'FORBIDDEN'
  | 'INVALID_INPUT'
  | 'INTERNAL';

export interface SendAttachmentRef {
  id: string;
  caption?: string;
}

export type ClientWsEvent =
  | { type: 'user:join'; data: { user: UserProfile; deviceKey: string } }
  | { type: 'room:join'; data: { roomId: string } }
  | { type: 'room:leave'; data: { roomId: string } }
  | {
      type: 'message:send';
      data: {
        roomId: string;
        clientMessageId: string;
        content: { format: 'html'; version: 1; body: string };
        attachments: SendAttachmentRef[];
        replyToId: number | null;
      };
    }
  | { type: 'message:react'; data: { roomId: string; messageId: number; emoji: string } }
  | { type: 'message:delete'; data: { roomId: string; messageId: number } }
  | { type: 'typing:update'; data: { roomId: string; isTyping: boolean } }
  | {
      type: 'room:create';
      data: { requestId: string; title: string; type: 'direct' | 'group'; memberIds: string[] };
    };

export type AckData =
  | { clientMessageId: string; status: 'ok'; duplicate: boolean; message: ChatMessage }
  | { clientMessageId: string; status: 'error'; error: { code: WsErrorCode; message: string } };

export type ServerWsEvent =
  | { type: 'hello'; data: { connectionId: string } }
  | { type: 'room:joined'; data: { roomId: string } }
  | { type: 'room:left'; data: { roomId: string } }
  | { type: 'ack'; data: AckData }
  | { type: 'message:new'; data: { message: ChatMessage } }
  | { type: 'message:reacted'; data: { roomId: string; messageId: number; reactions: MessageReaction[] } }
  | { type: 'message:deleted'; data: { roomId: string; messageId: number } }
  | { type: 'typing:changed'; data: { roomId: string; userId: string; userName: string; isTyping: boolean } }
  /** Gửi tới MỌI connection nhưng KHÔNG chứa nội dung tin: chỉ để cập nhật số chưa đọc ở sidebar */
  | { type: 'room:activity'; data: { roomId: string; kind: 'message' | 'update'; messageId: number; senderId: string; createdAt: number } }
  | { type: 'room:created'; data: { conversation: Conversation; requestId: string | null } }
  | { type: 'presence:updated'; data: { onlineUserIds: string[]; directory: UserProfile[] } }
  | { type: 'error'; data: { code: WsErrorCode; message: string; requestType: string | null } };

/** Giới hạn dùng chung (server là nơi kiểm tra cuối cùng) */
export const LIMITS = {
  messageMaxBytes: 10 * 1024,
  imageMaxBytes: 10 * 1024 * 1024,
  fileMaxBytes: 15 * 1024 * 1024,
  maxAttachments: 10,
  maxImagesPerMessage: 1,
  captionMaxChars: 300,
} as const;

export const REACTION_CHOICES = ['👍', '❤️', '😂', '😮', '🔥'] as const;
