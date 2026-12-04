import { useCallback, useEffect, useRef, useState } from 'react';
import type {
  Attachment,
  ChatMessage,
  ClientWsEvent,
  Conversation,
  ServerWsEvent,
  TypingUser,
  UserProfile,
} from '../types/chat';
import { upsertMessageIdempotent } from '../utils/chatLogic';
import { extractPlainText, sanitizeRichHtml } from '../utils/richText';

export type ConnectionStatus = 'connecting' | 'connected' | 'reconnecting';

interface UseChatSocketResult {
  status: ConnectionStatus;
  isLoading: boolean;
  conversations: Conversation[];
  messagesByRoom: Record<string, ChatMessage[]>;
  directory: UserProfile[];
  onlineUserIds: string[];
  typingUsers: TypingUser[];
  unreadByRoom: Record<string, number>;
  errorBanner: string | null;
  clearErrorBanner: () => void;
  markRoomRead: (roomId: string) => void;
  sendMessage: (params: {
    roomId: string;
    html: string;
    attachments: Attachment[];
    replyToId?: string;
  }) => void;
  toggleReaction: (roomId: string, messageId: string, emoji: string) => void;
  deleteMessage: (roomId: string, messageId: string) => void;
  sendTyping: (roomId: string, isTyping: boolean) => void;
  createConversation: (title: string, type: 'direct' | 'group', memberIds: string[]) => void;
  syncUserProfile: (user: UserProfile) => void;
}

export function useChatSocket(
  currentUser: UserProfile,
  activeRoomId: string | null,
  onRoomCreated?: (conversation: Conversation) => void
): UseChatSocketResult {
  const [status, setStatus] = useState<ConnectionStatus>('connecting');
  const [isLoading, setIsLoading] = useState(true);
  const [conversations, setConversations] = useState<Conversation[]>([]);
  const [messagesByRoom, setMessagesByRoom] = useState<Record<string, ChatMessage[]>>({});
  const [directory, setDirectory] = useState<UserProfile[]>([currentUser]);
  const [onlineUserIds, setOnlineUserIds] = useState<string[]>([currentUser.id]);
  const [typingUsers, setTypingUsers] = useState<TypingUser[]>([]);
  const [unreadByRoom, setUnreadByRoom] = useState<Record<string, number>>({});
  const [errorBanner, setErrorBanner] = useState<string | null>(null);

  const wsRef = useRef<WebSocket | null>(null);
  const queueRef = useRef<ClientWsEvent[]>([]);
  const reconnectTimerRef = useRef<number | null>(null);
  const retryCountRef = useRef(0);
  const activeRoomRef = useRef<string | null>(activeRoomId);
  const currentUserRef = useRef<UserProfile>(currentUser);
  const onRoomCreatedRef = useRef(onRoomCreated);

  activeRoomRef.current = activeRoomId;
  currentUserRef.current = currentUser;
  onRoomCreatedRef.current = onRoomCreated;

  const sendEvent = useCallback((event: ClientWsEvent) => {
    const ws = wsRef.current;
    if (ws && ws.readyState === WebSocket.OPEN) {
      ws.send(JSON.stringify(event));
    } else {
      queueRef.current.push(event);
    }
  }, []);

  // Expire stale typing indicators every 2 seconds
  useEffect(() => {
    const timer = window.setInterval(() => {
      const cutoff = Date.now() - 4500;
      setTypingUsers((prev) => prev.filter((t) => t.updatedAt > cutoff));
    }, 2000);
    return () => window.clearInterval(timer);
  }, []);

  // Hydrate initial state via HTTP as fast fallback while WebSocket opens
  useEffect(() => {
    let cancelled = false;
    fetch('/api/state')
      .then((res) => (res.ok ? res.json() : null))
      .then((data) => {
        if (!data || cancelled) return;
        setConversations((prev) => (prev.length === 0 ? data.conversations ?? [] : prev));
        setMessagesByRoom((prev) =>
          Object.keys(prev).length === 0 ? data.messagesByRoom ?? {} : prev
        );
        if (Array.isArray(data.directory) && data.directory.length > 0) {
          setDirectory(data.directory);
        }
        if (Array.isArray(data.onlineUserIds)) {
          setOnlineUserIds(data.onlineUserIds);
        }
        setIsLoading(false);
      })
      .catch(() => {
        // WebSocket sync will handle state recovery
      });
    return () => {
      cancelled = true;
    };
  }, []);

  useEffect(() => {
    let unmounted = false;

    const connect = () => {
      if (unmounted) return;
      const protocol = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
      const wsUrl = `${protocol}//${window.location.host}/ws`;
      const ws = new WebSocket(wsUrl);
      wsRef.current = ws;

      ws.onopen = () => {
        if (unmounted) return;
        retryCountRef.current = 0;
        setStatus('connected');
        ws.send(JSON.stringify({ type: 'user:join', user: currentUserRef.current }));

        // Flush queued events sent during brief disconnect
        const pending = [...queueRef.current];
        queueRef.current = [];
        for (const ev of pending) {
          ws.send(JSON.stringify(ev));
        }
      };

      ws.onmessage = (msgEvent) => {
        if (unmounted) return;
        let parsed: ServerWsEvent;
        try {
          parsed = JSON.parse(msgEvent.data) as ServerWsEvent;
        } catch {
          return;
        }

        if (parsed.type === 'state:sync') {
          setConversations(parsed.payload.conversations);
          setMessagesByRoom(parsed.payload.messagesByRoom);
          setDirectory(parsed.payload.directory);
          setOnlineUserIds(parsed.payload.onlineUserIds);
          setIsLoading(false);
          return;
        }

        if (parsed.type === 'presence:updated') {
          setOnlineUserIds(parsed.payload.onlineUserIds);
          setDirectory(parsed.payload.directory);
          return;
        }

        if (parsed.type === 'message:new') {
          const message = parsed.payload.message;
          setMessagesByRoom((prev) => ({
            ...prev,
            [message.roomId]: upsertMessageIdempotent(prev[message.roomId] ?? [], message),
          }));
          setConversations((prev) =>
            prev.map((c) =>
              c.id === message.roomId ? { ...c, updatedAt: message.createdAt } : c
            )
          );
          setTypingUsers((prev) =>
            prev.filter(
              (t) => !(t.roomId === message.roomId && t.userId === message.senderId)
            )
          );
          if (
            message.roomId !== activeRoomRef.current &&
            message.senderId !== currentUserRef.current.id
          ) {
            setUnreadByRoom((prev) => ({
              ...prev,
              [message.roomId]: (prev[message.roomId] ?? 0) + 1,
            }));
          }
          return;
        }

        if (parsed.type === 'message:reacted') {
          const { roomId, messageId, reactions } = parsed.payload;
          setMessagesByRoom((prev) => ({
            ...prev,
            [roomId]: (prev[roomId] ?? []).map((m) =>
              m.id === messageId ? { ...m, reactions } : m
            ),
          }));
          return;
        }

        if (parsed.type === 'message:deleted') {
          const { roomId, messageId } = parsed.payload;
          setMessagesByRoom((prev) => ({
            ...prev,
            [roomId]: (prev[roomId] ?? []).map((m) =>
              m.id === messageId
                ? { ...m, deleted: true, html: '', plainText: '', attachments: [] }
                : m
            ),
          }));
          return;
        }

        if (parsed.type === 'typing:changed') {
          const { roomId, userId, userName, isTyping } = parsed.payload;
          if (userId === currentUserRef.current.id) return;
          setTypingUsers((prev) => {
            const without = prev.filter(
              (t) => !(t.roomId === roomId && t.userId === userId)
            );
            if (!isTyping) return without;
            return [...without, { roomId, userId, userName, updatedAt: Date.now() }];
          });
          return;
        }

        if (parsed.type === 'room:created') {
          const conv = parsed.payload.conversation;
          setConversations((prev) => {
            if (prev.some((c) => c.id === conv.id)) return prev;
            return [conv, ...prev];
          });
          setMessagesByRoom((prev) => (prev[conv.id] ? prev : { ...prev, [conv.id]: [] }));
          onRoomCreatedRef.current?.(conv);
          return;
        }

        if (parsed.type === 'error') {
          setErrorBanner(parsed.payload.message);
        }
      };

      ws.onclose = () => {
        if (unmounted) return;
        setStatus('reconnecting');
        const delay = Math.min(5000, 700 * Math.pow(1.6, retryCountRef.current));
        retryCountRef.current += 1;
        reconnectTimerRef.current = window.setTimeout(connect, delay);
      };

      ws.onerror = () => {
        ws.close();
      };
    };

    connect();

    return () => {
      unmounted = true;
      if (reconnectTimerRef.current !== null) {
        window.clearTimeout(reconnectTimerRef.current);
      }
      wsRef.current?.close();
    };
  }, []);

  const markRoomRead = useCallback((roomId: string) => {
    setUnreadByRoom((prev) => {
      if (!prev[roomId]) return prev;
      const next = { ...prev };
      delete next[roomId];
      return next;
    });
  }, []);

  const syncUserProfile = useCallback(
    (user: UserProfile) => {
      currentUserRef.current = user;
      sendEvent({ type: 'user:join', user });
    },
    [sendEvent]
  );

  const sendMessage = useCallback(
    ({
      roomId,
      html,
      attachments,
      replyToId,
    }: {
      roomId: string;
      html: string;
      attachments: Attachment[];
      replyToId?: string;
    }) => {
      const safeHtml = sanitizeRichHtml(html);
      const plainText = extractPlainText(safeHtml);
      if (!plainText && attachments.length === 0) return;

      const clientId = `client-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
      const optimistic: ChatMessage = {
        id: clientId,
        clientId,
        roomId,
        senderId: currentUserRef.current.id,
        senderName: currentUserRef.current.name,
        senderAvatar: currentUserRef.current.avatarUrl,
        html: safeHtml,
        plainText,
        attachments,
        reactions: [],
        replyToId,
        createdAt: Date.now(),
      };

      setMessagesByRoom((prev) => ({
        ...prev,
        [roomId]: upsertMessageIdempotent(prev[roomId] ?? [], optimistic),
      }));

      sendEvent({
        type: 'message:send',
        payload: { clientId, roomId, html: safeHtml, attachments, replyToId },
      });
    },
    [sendEvent]
  );

  const toggleReaction = useCallback(
    (roomId: string, messageId: string, emoji: string) => {
      sendEvent({
        type: 'message:react',
        payload: { roomId, messageId, emoji },
      });
    },
    [sendEvent]
  );

  const deleteMessage = useCallback(
    (roomId: string, messageId: string) => {
      sendEvent({
        type: 'message:delete',
        payload: { roomId, messageId },
      });
    },
    [sendEvent]
  );

  const sendTyping = useCallback(
    (roomId: string, isTyping: boolean) => {
      sendEvent({
        type: 'typing:update',
        payload: { roomId, isTyping },
      });
    },
    [sendEvent]
  );

  const createConversation = useCallback(
    (title: string, type: 'direct' | 'group', memberIds: string[]) => {
      sendEvent({
        type: 'room:create',
        payload: { title, type, memberIds },
      });
    },
    [sendEvent]
  );

  return {
    status,
    isLoading,
    conversations,
    messagesByRoom,
    directory,
    onlineUserIds,
    typingUsers,
    unreadByRoom,
    errorBanner,
    clearErrorBanner: () => setErrorBanner(null),
    markRoomRead,
    sendMessage,
    toggleReaction,
    deleteMessage,
    sendTyping,
    createConversation,
    syncUserProfile,
  };
}
