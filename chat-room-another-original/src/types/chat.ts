export interface UserProfile {
  id: string;
  name: string;
  role: string;
  avatarUrl: string;
  accentColor: string;
}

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

export interface ChatMessage {
  id: string;
  clientId?: string;
  roomId: string;
  senderId: string;
  senderName: string;
  senderAvatar: string;
  html: string;
  plainText: string;
  attachments: Attachment[];
  reactions: MessageReaction[];
  replyToId?: string;
  createdAt: number;
  deleted?: boolean;
}

export interface Conversation {
  id: string;
  title: string;
  type: 'direct' | 'group';
  avatarUrl: string;
  subtitle: string;
  memberIds: string[];
  updatedAt: number;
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

export interface ChatStateSnapshot {
  conversations: Conversation[];
  messagesByRoom: Record<string, ChatMessage[]>;
  directory: UserProfile[];
  onlineUserIds: string[];
}

export type ClientWsEvent =
  | { type: 'user:join'; user: UserProfile }
  | {
      type: 'message:send';
      payload: {
        clientId: string;
        roomId: string;
        html: string;
        attachments: Attachment[];
        replyToId?: string;
      };
    }
  | {
      type: 'message:react';
      payload: {
        roomId: string;
        messageId: string;
        emoji: string;
      };
    }
  | {
      type: 'message:delete';
      payload: {
        roomId: string;
        messageId: string;
      };
    }
  | {
      type: 'typing:update';
      payload: {
        roomId: string;
        isTyping: boolean;
      };
    }
  | {
      type: 'room:create';
      payload: {
        title: string;
        type: 'direct' | 'group';
        memberIds: string[];
      };
    };

export type ServerWsEvent =
  | { type: 'state:sync'; payload: ChatStateSnapshot }
  | { type: 'presence:updated'; payload: { onlineUserIds: string[]; directory: UserProfile[] } }
  | { type: 'message:new'; payload: { message: ChatMessage } }
  | {
      type: 'message:reacted';
      payload: { roomId: string; messageId: string; reactions: MessageReaction[] };
    }
  | { type: 'message:deleted'; payload: { roomId: string; messageId: string } }
  | {
      type: 'typing:changed';
      payload: { roomId: string; userId: string; userName: string; isTyping: boolean };
    }
  | { type: 'room:created'; payload: { conversation: Conversation } }
  | { type: 'error'; payload: { message: string } };
