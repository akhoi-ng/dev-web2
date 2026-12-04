import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { ApiError, fetchBootstrap, fetchConversations, fetchMessages } from '../lib/api';
import { getDeviceKey, newUuid, saveTabProfile } from '../lib/identity';
import { ChatSocket, socketUrl, type ConnectionStatus, type SocketState } from '../lib/socket';
import type { Attachment, ChatMessage, Conversation, TypingUser, UserProfile } from '../types/chat';
import { mergeMessages } from '../utils/chatLogic';
import { htmlToPlainText } from '../utils/richText';

export type { ConnectionStatus };

/** Tin đã bấm gửi nhưng chưa có ack thành công (hiển thị lạc quan cuối danh sách). */
interface PendingMessage {
  localSeq: number;
  clientMessageId: string;
  roomId: string;
  sender: UserProfile;
  html: string;
  plainText: string;
  attachments: Attachment[];
  replyToId: number | null;
  createdAt: number;
  status: 'sending' | 'failed';
  error: string | null;
  /** Tự gửi lại (cùng clientMessageId) sau khi join lại phòng */
  autoRetry: boolean;
}

export interface RoomHistoryState {
  loading: boolean;
  hasOlder: boolean;
  loadingOlder: boolean;
  error: string | null;
}

const PAGE_SIZE = 50;
const CATCH_UP_PAGE = 100;
const ACK_TIMEOUT_MS = 10_000;

/**
 * Trạng thái realtime của một tab.
 *
 * Vòng đời phòng đang mở (mỗi lần đổi phòng hoặc mỗi connection mới sau reconnect):
 *   user:join (nhãn hồ sơ) -> room:join -> chờ room:joined -> HTTP lịch sử:
 *     lần đầu: trang mới nhất; nối lại: trang mới nhất (làm mới reaction/thu hồi) + ?after=<lastId>
 *     lặp tới hết -> hợp nhất theo id do server cấp -> gửi lại tin còn chờ với CÙNG clientMessageId.
 * Đổi phòng: cleanup gửi room:leave, listener được gỡ trong cleanup, kết quả HTTP trễ của phòng cũ
 * bị bỏ nhờ bộ đếm thế hệ. Phòng khác chỉ báo room:activity (không có nội dung) -> số chưa đọc +
 * tải lại câu xem trước qua HTTP.
 */
export function useChatSocket(currentUser: UserProfile, activeRoomId: string | null, onRoomCreated?: (conversation: Conversation) => void) {
  const socket = useMemo(() => new ChatSocket(socketUrl()), []);
  const [socketState, setSocketState] = useState<SocketState>(socket.state);
  const [isLoading, setIsLoading] = useState(true);
  const [conversations, setConversations] = useState<Conversation[]>([]);
  const [confirmedByRoom, setConfirmedByRoom] = useState<Record<string, ChatMessage[]>>({});
  const [pending, setPending] = useState<PendingMessage[]>([]);
  const [sentByMe, setSentByMe] = useState<ReadonlySet<string>>(() => new Set());
  const [directory, setDirectory] = useState<UserProfile[]>([currentUser]);
  const [onlineUserIds, setOnlineUserIds] = useState<string[]>([]);
  const [typingUsers, setTypingUsers] = useState<TypingUser[]>([]);
  const [unreadByRoom, setUnreadByRoom] = useState<Record<string, number>>({});
  const [errorBanner, setErrorBanner] = useState<string | null>(null);
  const [joinedRoomId, setJoinedRoomId] = useState<string | null>(null);
  const [history, setHistory] = useState<RoomHistoryState>({ loading: true, hasOlder: false, loadingOlder: false, error: null });

  const activeRoomRef = useRef(activeRoomId);
  activeRoomRef.current = activeRoomId;
  const currentUserRef = useRef(currentUser);
  currentUserRef.current = currentUser;
  const onRoomCreatedRef = useRef(onRoomCreated);
  onRoomCreatedRef.current = onRoomCreated;
  const joinedRef = useRef<string | null>(null);
  const lastIdRef = useRef<Record<string, number>>({});
  const confirmedRef = useRef(confirmedByRoom);
  confirmedRef.current = confirmedByRoom;
  const pendingRef = useRef(pending);
  pendingRef.current = pending;
  const timers = useRef(new Map<string, ReturnType<typeof setTimeout>>());
  const syncGen = useRef(0);
  const seq = useRef(0);
  const myRoomRequests = useRef(new Set<string>());
  const refreshTimer = useRef<ReturnType<typeof setTimeout> | null>(null);

  // ── socket lifecycle ──────────────────────────────────────────────────────────────────────
  useEffect(() => {
    const off = socket.onState(setSocketState);
    socket.start();
    return () => {
      off();
      socket.dispose();
    };
  }, [socket]);

  const loadBootstrap = useCallback(async () => {
    try {
      const data = await fetchBootstrap();
      setConversations(data.conversations);
      if (data.directory.length) setDirectory(data.directory);
      setOnlineUserIds(data.onlineUserIds);
    } catch (err) {
      setErrorBanner(err instanceof ApiError ? err.message : 'Không tải được danh sách cuộc trò chuyện');
    } finally {
      setIsLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadBootstrap();
  }, [loadBootstrap]);

  /** Tải lại câu xem trước/thứ tự phòng qua HTTP (gộp các lần gọi dồn dập) */
  const refreshConversations = useCallback(() => {
    if (refreshTimer.current) clearTimeout(refreshTimer.current);
    refreshTimer.current = setTimeout(() => {
      fetchConversations()
        .then((r) => setConversations(r.conversations))
        .catch(() => {});
    }, 250);
  }, []);

  // ── helpers ───────────────────────────────────────────────────────────────────────────────
  const updatePending = useCallback((fn: (prev: PendingMessage[]) => PendingMessage[]) => {
    pendingRef.current = fn(pendingRef.current);
    setPending(fn);
  }, []);

  const clearAckTimer = useCallback((cmid: string) => {
    const t = timers.current.get(cmid);
    if (t) clearTimeout(t);
    timers.current.delete(cmid);
  }, []);

  const touchPreview = useCallback((m: ChatMessage) => {
    setConversations((prev) =>
      prev.map((c) =>
        c.id === m.roomId && (!c.lastMessage || c.lastMessage.id <= m.id)
          ? {
              ...c,
              updatedAt: m.createdAt,
              lastMessage: {
                id: m.id,
                senderId: m.senderId,
                senderName: m.senderName,
                preview: m.deleted ? 'Tin nhắn đã được thu hồi' : m.plainText || (m.attachments.some((a) => a.kind === 'image') ? 'Đã gửi một hình ảnh' : 'Đã gửi tệp đính kèm'),
                createdAt: m.createdAt,
                deleted: m.deleted,
              },
            }
          : c,
      ),
    );
  }, []);

  /** Hợp nhất tin của phòng đang mở theo id; tin chờ có cùng clientMessageId coi như đã gửi */
  const merge = useCallback(
    (roomId: string, incoming: ChatMessage[]) => {
      if (roomId !== activeRoomRef.current || !incoming.length) return;
      const list = incoming.filter((m) => m.roomId === roomId);
      for (const m of list) if (m.id > (lastIdRef.current[roomId] ?? 0)) lastIdRef.current[roomId] = m.id;
      setConfirmedByRoom((prev) => ({ ...prev, [roomId]: mergeMessages(prev[roomId] ?? [], list) }));
      const cmids = new Set(list.map((m) => m.clientMessageId));
      const resolved = pendingRef.current.filter((p) => cmids.has(p.clientMessageId));
      if (resolved.length) {
        resolved.forEach((p) => clearAckTimer(p.clientMessageId));
        updatePending((prev) => prev.filter((p) => !cmids.has(p.clientMessageId)));
        setSentByMe((prev) => new Set([...prev, ...resolved.map((p) => p.clientMessageId)]));
      }
    },
    [clearAckTimer, updatePending],
  );

  const transmit = useCallback(
    (p: PendingMessage) => {
      clearAckTimer(p.clientMessageId);
      const sent =
        joinedRef.current === p.roomId &&
        socket.send({
          type: 'message:send',
          data: {
            roomId: p.roomId,
            clientMessageId: p.clientMessageId,
            content: { format: 'html', version: 1, body: p.html },
            attachments: p.attachments.map((a) => ({ id: a.id, ...(a.caption ? { caption: a.caption } : {}) })),
            replyToId: p.replyToId,
          },
        });
      updatePending((prev) => prev.map((x) => (x.clientMessageId === p.clientMessageId ? { ...x, status: 'sending', error: null } : x)));
      if (sent) {
        timers.current.set(
          p.clientMessageId,
          setTimeout(() => {
            timers.current.delete(p.clientMessageId);
            updatePending((prev) =>
              prev.map((x) =>
                x.clientMessageId === p.clientMessageId && x.status === 'sending'
                  ? { ...x, status: 'failed', autoRetry: true, error: 'Chưa nhận được xác nhận từ máy chủ' }
                  : x,
              ),
            );
          }, ACK_TIMEOUT_MS),
        );
      }
    },
    [socket, clearAckTimer, updatePending],
  );

  const syncRoom = useCallback(
    async (roomId: string) => {
      const gen = ++syncGen.current;
      const stale = () => gen !== syncGen.current || roomId !== activeRoomRef.current;
      setHistory((h) => ({ ...h, loading: true, error: null }));
      try {
        const known = lastIdRef.current[roomId] ?? 0;
        // Trang mới nhất: lần đầu là lịch sử; khi nối lại thì làm mới reaction/thu hồi của các tin gần đây
        const latest = await fetchMessages(roomId, { limit: PAGE_SIZE });
        if (stale()) return;
        merge(roomId, latest.messages);
        if (!known) setHistory((h) => ({ ...h, hasOlder: latest.hasMore }));
        // Phần bỏ lỡ: mọi tin có id > lastId đã biết trước khi mất kết nối
        let after = known;
        while (known) {
          const page = await fetchMessages(roomId, { after, limit: CATCH_UP_PAGE });
          if (stale()) return;
          merge(roomId, page.messages);
          if (!page.hasMore || !page.messages.length) break;
          after = page.messages[page.messages.length - 1].id;
        }
        setHistory((h) => ({ ...h, loading: false }));
      } catch (err) {
        if (stale()) return;
        setHistory((h) => ({ ...h, loading: false, error: err instanceof ApiError ? err.message : 'Không tải được lịch sử' }));
        return;
      }
      for (const p of pendingRef.current) if (p.roomId === roomId && (p.status === 'sending' || p.autoRetry)) transmit(p);
    },
    [merge, transmit],
  );

  // ── danh tính + phòng ─────────────────────────────────────────────────────────────────────
  const connectionId = socketState.status === 'connected' ? socketState.connectionId : null;

  // Mỗi connection mới: gửi nhãn hồ sơ + khóa thiết bị (trước room:join, server xử lý tuần tự)
  useEffect(() => {
    if (!connectionId) return;
    socket.send({ type: 'user:join', data: { user: currentUserRef.current, deviceKey: getDeviceKey() } });
  }, [socket, connectionId]);

  // Nối lại sau khi mất kết nối: làm mới danh sách phòng (phòng mới, câu xem trước bị lỡ)
  const seenConnections = useRef(0);
  useEffect(() => {
    if (!connectionId) return;
    if (seenConnections.current++ > 0) void loadBootstrap();
  }, [connectionId, loadBootstrap]);

  // Đổi phòng: bỏ cache của phòng cũ (vào lại sẽ tải mới, không có khoảng trống)
  const prevRoom = useRef<string | null>(null);
  useEffect(() => {
    const old = prevRoom.current;
    prevRoom.current = activeRoomId;
    syncGen.current += 1;
    setHistory({ loading: true, hasOlder: false, loadingOlder: false, error: null });
    setTypingUsers([]);
    if (old && old !== activeRoomId) {
      delete lastIdRef.current[old];
      setConfirmedByRoom((prev) => {
        const next = { ...prev };
        delete next[old];
        return next;
      });
    }
  }, [activeRoomId]);

  useEffect(() => {
    joinedRef.current = null;
    setJoinedRoomId(null);
    if (!connectionId || !activeRoomId) return;
    socket.send({ type: 'room:join', data: { roomId: activeRoomId } });
    return () => {
      joinedRef.current = null;
      setJoinedRoomId(null);
      // Chỉ leave trên đúng connection đã join (connection mới sau reconnect chưa join phòng nào)
      if (socket.state.connectionId === connectionId) socket.send({ type: 'room:leave', data: { roomId: activeRoomId } });
    };
  }, [socket, connectionId, activeRoomId]);

  // ── frame từ server: listener gắn một lần, gỡ trong cleanup ───────────────────────────────
  useEffect(() => {
    return socket.subscribe((frame) => {
      switch (frame.type) {
        case 'room:joined':
          if (frame.data.roomId !== activeRoomRef.current) return;
          joinedRef.current = frame.data.roomId;
          setJoinedRoomId(frame.data.roomId);
          void syncRoom(frame.data.roomId);
          return;
        case 'message:new':
          merge(frame.data.message.roomId, [frame.data.message]);
          touchPreview(frame.data.message);
          setTypingUsers((prev) => prev.filter((t) => !(t.roomId === frame.data.message.roomId && t.userId === frame.data.message.senderId)));
          return;
        case 'ack': {
          const d = frame.data;
          clearAckTimer(d.clientMessageId);
          if (d.status === 'ok') {
            updatePending((prev) => prev.filter((p) => p.clientMessageId !== d.clientMessageId));
            setSentByMe((prev) => new Set(prev).add(d.clientMessageId));
            merge(d.message.roomId, [d.message]);
            touchPreview(d.message);
          } else {
            const autoRetry = d.error.code === 'NOT_IN_ROOM' || d.error.code === 'NO_PROFILE';
            updatePending((prev) =>
              prev.map((p) => (p.clientMessageId === d.clientMessageId ? { ...p, status: 'failed', error: d.error.message, autoRetry } : p)),
            );
          }
          return;
        }
        case 'message:reacted': {
          const { roomId, messageId, reactions } = frame.data;
          setConfirmedByRoom((prev) =>
            prev[roomId] ? { ...prev, [roomId]: prev[roomId].map((m) => (m.id === messageId ? { ...m, reactions } : m)) } : prev,
          );
          return;
        }
        case 'message:deleted': {
          const { roomId, messageId } = frame.data;
          setConfirmedByRoom((prev) =>
            prev[roomId]
              ? {
                  ...prev,
                  [roomId]: prev[roomId].map((m) => (m.id === messageId ? { ...m, deleted: true, html: '', plainText: '', attachments: [], reactions: [] } : m)),
                }
              : prev,
          );
          return;
        }
        case 'typing:changed': {
          const { roomId, userId, userName, isTyping } = frame.data;
          if (userId === currentUserRef.current.id) return;
          setTypingUsers((prev) => {
            const without = prev.filter((t) => !(t.roomId === roomId && t.userId === userId));
            return isTyping ? [...without, { roomId, userId, userName, updatedAt: Date.now() }] : without;
          });
          return;
        }
        case 'room:activity': {
          const { roomId, kind, senderId } = frame.data;
          if (kind === 'message' && roomId !== activeRoomRef.current && senderId !== currentUserRef.current.id) {
            setUnreadByRoom((prev) => ({ ...prev, [roomId]: (prev[roomId] ?? 0) + 1 }));
          }
          refreshConversations();
          return;
        }
        case 'room:created': {
          const conv = frame.data.conversation;
          setConversations((prev) => (prev.some((c) => c.id === conv.id) ? prev : [conv, ...prev]));
          if (frame.data.requestId && myRoomRequests.current.delete(frame.data.requestId)) onRoomCreatedRef.current?.(conv);
          return;
        }
        case 'presence:updated':
          setOnlineUserIds(frame.data.onlineUserIds);
          setDirectory(frame.data.directory);
          return;
        case 'error':
          setErrorBanner(frame.data.message);
          return;
        default:
          return;
      }
    });
  }, [socket, merge, syncRoom, clearAckTimer, updatePending, touchPreview, refreshConversations]);

  // Hết hạn chỉ báo "đang nhập" cũ
  useEffect(() => {
    const timer = window.setInterval(() => {
      const cutoff = Date.now() - 4500;
      setTypingUsers((prev) => (prev.some((t) => t.updatedAt <= cutoff) ? prev.filter((t) => t.updatedAt > cutoff) : prev));
    }, 2000);
    return () => window.clearInterval(timer);
  }, []);

  useEffect(() => {
    const map = timers.current;
    return () => {
      for (const t of map.values()) clearTimeout(t);
      map.clear();
      if (refreshTimer.current) clearTimeout(refreshTimer.current);
    };
  }, []);

  // ── actions ───────────────────────────────────────────────────────────────────────────────
  const notConnected = () => setErrorBanner('Mất kết nối tới máy chủ, thao tác chưa được gửi. Đang kết nối lại…');

  const sendMessage = useCallback(
    ({ roomId, html, attachments, replyToId }: { roomId: string; html: string; attachments: Attachment[]; replyToId?: number | null }) => {
      const plainText = htmlToPlainText(html);
      if (!plainText && attachments.length === 0) return;
      const p: PendingMessage = {
        localSeq: ++seq.current,
        clientMessageId: newUuid(),
        roomId,
        sender: currentUserRef.current,
        html: plainText ? html : '',
        plainText,
        attachments,
        replyToId: replyToId ?? null,
        createdAt: Date.now(),
        status: 'sending',
        error: null,
        autoRetry: true,
      };
      updatePending((prev) => [...prev, p]);
      transmit(p);
    },
    [transmit, updatePending],
  );

  const retryMessage = useCallback(
    (cmid: string) => {
      const p = pendingRef.current.find((x) => x.clientMessageId === cmid);
      if (p) transmit({ ...p, autoRetry: true });
    },
    [transmit],
  );

  const discardMessage = useCallback(
    (cmid: string) => {
      clearAckTimer(cmid);
      updatePending((prev) => prev.filter((x) => x.clientMessageId !== cmid));
    },
    [clearAckTimer, updatePending],
  );

  const toggleReaction = useCallback(
    (roomId: string, messageId: number, emoji: string) => {
      if (!socket.send({ type: 'message:react', data: { roomId, messageId, emoji } })) notConnected();
    },
    [socket],
  );

  const deleteMessage = useCallback(
    (roomId: string, messageId: number) => {
      if (!socket.send({ type: 'message:delete', data: { roomId, messageId } })) notConnected();
    },
    [socket],
  );

  const sendTyping = useCallback(
    (roomId: string, isTyping: boolean) => {
      if (joinedRef.current === roomId) socket.send({ type: 'typing:update', data: { roomId, isTyping } });
    },
    [socket],
  );

  const createConversation = useCallback(
    (title: string, type: 'direct' | 'group', memberIds: string[]) => {
      const requestId = newUuid();
      myRoomRequests.current.add(requestId);
      if (!socket.send({ type: 'room:create', data: { requestId, title, type, memberIds } })) notConnected();
    },
    [socket],
  );

  const syncUserProfile = useCallback(
    (user: UserProfile) => {
      currentUserRef.current = user;
      saveTabProfile(user);
      socket.send({ type: 'user:join', data: { user, deviceKey: getDeviceKey() } });
    },
    [socket],
  );

  const markRoomRead = useCallback((roomId: string) => {
    setUnreadByRoom((prev) => {
      if (!prev[roomId]) return prev;
      const next = { ...prev };
      delete next[roomId];
      return next;
    });
  }, []);

  const loadOlder = useCallback(async () => {
    const roomId = activeRoomRef.current;
    const first = roomId ? confirmedRef.current[roomId]?.[0] : undefined;
    if (!roomId || !first) return;
    setHistory((h) => ({ ...h, loadingOlder: true }));
    try {
      const page = await fetchMessages(roomId, { before: first.id, limit: PAGE_SIZE });
      if (roomId !== activeRoomRef.current) return;
      merge(roomId, page.messages);
      setHistory((h) => ({ ...h, hasOlder: page.hasMore, loadingOlder: false }));
    } catch (err) {
      setHistory((h) => ({ ...h, loadingOlder: false, error: err instanceof ApiError ? err.message : 'Không tải được tin cũ' }));
    }
  }, [merge]);

  const retryHistory = useCallback(() => {
    if (activeRoomRef.current) void syncRoom(activeRoomRef.current);
  }, [syncRoom]);

  // Tin hiển thị = tin đã xác nhận (theo id) + tin chờ của tab này (cuối danh sách)
  const messagesByRoom = useMemo(() => {
    const out: Record<string, ChatMessage[]> = {};
    for (const [roomId, list] of Object.entries(confirmedByRoom)) {
      out[roomId] = list.map((m) => (sentByMe.has(m.clientMessageId) ? { ...m, delivery: 'sent' as const } : m));
    }
    for (const p of pending) {
      (out[p.roomId] ??= []).push({
        id: -p.localSeq,
        clientMessageId: p.clientMessageId,
        roomId: p.roomId,
        senderId: p.sender.id,
        senderName: p.sender.name,
        senderAvatar: p.sender.avatarUrl,
        format: 'html',
        version: 1,
        html: p.html,
        plainText: p.plainText,
        attachments: p.attachments,
        reactions: [],
        replyToId: p.replyToId,
        createdAt: p.createdAt,
        deleted: false,
        delivery: p.status,
        deliveryError: p.error ?? undefined,
      });
    }
    return out;
  }, [confirmedByRoom, pending, sentByMe]);

  return {
    status: socketState.status,
    socketState,
    socket,
    isLoading,
    conversations,
    messagesByRoom,
    directory,
    onlineUserIds,
    typingUsers,
    unreadByRoom,
    errorBanner,
    joinedRoomId,
    history,
    clearErrorBanner: () => setErrorBanner(null),
    markRoomRead,
    sendMessage,
    retryMessage,
    discardMessage,
    toggleReaction,
    deleteMessage,
    sendTyping,
    createConversation,
    syncUserProfile,
    loadOlder,
    retryHistory,
  };
}
