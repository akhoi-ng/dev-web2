import { useCallback, useEffect, useRef, useState } from "react";
import { ApiError, fetchMessages } from "../lib/api";
import { newClientMessageId } from "../lib/prefs";
import type { ChatSocket, SocketState } from "../lib/socket";
import type { ImageDto, MessageDto } from "../lib/types";

/** Tin đã bấm gửi nhưng chưa có ack thành công (hiển thị lạc quan ở cuối danh sách). */
export interface PendingMessage {
  clientMessageId: string;
  roomId: string;
  displayName: string;
  body: string;
  image: ImageDto | null;
  status: "sending" | "failed";
  /** Đã thực sự ghi frame vào socket (false = đang chờ kết nối) */
  transmitted: boolean;
  error: { code: string; message: string } | null;
  /** Tự gửi lại (cùng clientMessageId) sau khi join lại phòng */
  autoRetry: boolean;
  createdAt: number;
}

export interface HistoryState {
  loading: boolean;
  error: string | null;
  hasOlder: boolean;
  loadingOlder: boolean;
}

const PAGE_SIZE = 50;
const CATCH_UP_PAGE = 100;
const ACK_TIMEOUT_MS = 10_000;
/** Server báo lỗi INTERNAL khi join (vd DB lỗi thoáng qua): thử join lại sau khoảng này */
const JOIN_RETRY_MS = 3_000;

/**
 * Trạng thái một phòng chat trên một tab.
 *
 * Vòng đời (mỗi lần đổi phòng hoặc mỗi connection mới sau reconnect):
 *   1. room:join  -> chờ room:joined (join TRƯỚC, nên tin tới trong lúc tải lịch sử không bị lọt)
 *   2. HTTP lịch sử: lần đầu lấy trang mới nhất, sau đó ?after=<syncedId> lặp tới hết (phần bỏ lỡ)
 *   3. Hợp nhất mọi nguồn (HTTP, message:new, ack) theo id do server cấp -> không trùng, đúng thứ tự
 *   4. Gửi lại các tin còn chờ của phòng này với CÙNG clientMessageId (server chống trùng)
 * Đổi phòng: cleanup gửi room:leave và gỡ listener của phòng cũ; mọi kết quả HTTP trễ của phòng cũ
 * bị bỏ qua nhờ bộ đếm thế hệ (syncGen).
 *
 * Hai con trỏ khác nhau:
 *   - lastIdRef  : id lớn nhất đã thấy (từ bất kỳ nguồn nào). KHÔNG dùng làm cursor tải phần bỏ lỡ,
 *                  vì message:new tới giữa lúc catch-up sẽ đẩy nó vượt qua khoảng chưa tải.
 *   - syncedIdRef: mọi tin có id <= giá trị này chắc chắn đã có trên tab (lịch sử liền mạch).
 *                  Chỉ tăng theo từng trang catch-up đã tải xong, hoặc theo tin realtime khi
 *                  connection đang "live" (đã catch-up xong, frame tới tuần tự trên cùng socket).
 */
export function useChatRoom(socket: ChatSocket, socketState: SocketState, roomId: string, displayName: string) {
  const [messages, setMessages] = useState<MessageDto[]>([]);
  const [pending, setPending] = useState<PendingMessage[]>([]);
  const [mine, setMine] = useState<ReadonlySet<string>>(() => new Set());
  const [joined, setJoined] = useState(false);
  const [roomError, setRoomError] = useState<string | null>(null);
  const [history, setHistory] = useState<HistoryState>({ loading: true, error: null, hasOlder: false, loadingOlder: false });

  const roomRef = useRef(roomId);
  roomRef.current = roomId;
  const lastIdRef = useRef(0);
  const syncedIdRef = useRef(0);
  /** Đã catch-up xong trên connection hiện tại: tin realtime tới sau đó nối tiếp liền mạch */
  const liveRef = useRef(false);
  const nameRef = useRef(displayName);
  nameRef.current = displayName;
  const joinRetryTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const joinedRef = useRef(false);
  const syncGen = useRef(0);
  const messagesRef = useRef(messages);
  messagesRef.current = messages;
  const pendingRef = useRef(pending);
  pendingRef.current = pending;
  const timers = useRef(new Map<string, ReturnType<typeof setTimeout>>());

  const updatePending = useCallback((fn: (prev: PendingMessage[]) => PendingMessage[]) => {
    pendingRef.current = fn(pendingRef.current);
    setPending(fn);
  }, []);

  const clearAckTimer = useCallback((cmid: string) => {
    const t = timers.current.get(cmid);
    if (t) clearTimeout(t);
    timers.current.delete(cmid);
  }, []);

  /** Hợp nhất theo id. Tin của phòng khác (không nên tới) bị bỏ qua. */
  const merge = useCallback(
    (incoming: MessageDto[]) => {
      const list = incoming.filter((m) => m.roomId === roomRef.current);
      if (!list.length) return;
      for (const m of list) if (m.id > lastIdRef.current) lastIdRef.current = m.id;
      if (liveRef.current) syncedIdRef.current = lastIdRef.current;
      setMessages((prev) => {
        const byId = new Map(prev.map((m) => [m.id, m]));
        for (const m of list) byId.set(m.id, m);
        return [...byId.values()].sort((a, b) => a.id - b.id);
      });
      // Tin đang chờ mà bản ghi đã có trên server (vd ack bị mất nhưng lịch sử trả về) -> đã gửi
      const cmids = new Set(list.map((m) => m.clientMessageId));
      const resolved = pendingRef.current.filter((p) => cmids.has(p.clientMessageId));
      if (resolved.length) {
        resolved.forEach((p) => clearAckTimer(p.clientMessageId));
        updatePending((prev) => prev.filter((p) => !cmids.has(p.clientMessageId)));
        setMine((prev) => new Set([...prev, ...resolved.map((p) => p.clientMessageId)]));
      }
    },
    [clearAckTimer, updatePending],
  );

  const transmit = useCallback(
    (p: PendingMessage): boolean => {
      clearAckTimer(p.clientMessageId);
      const sent =
        p.roomId === roomRef.current &&
        joinedRef.current &&
        socket.send({
          type: "message:send",
          data: { roomId: p.roomId, clientMessageId: p.clientMessageId, content: { format: "html", version: 1, body: p.body }, imageId: p.image?.id ?? null },
        });
      updatePending((prev) =>
        prev.map((x) => (x.clientMessageId === p.clientMessageId ? { ...x, status: "sending", transmitted: sent, error: null } : x)),
      );
      if (sent) {
        timers.current.set(
          p.clientMessageId,
          setTimeout(() => {
            timers.current.delete(p.clientMessageId);
            updatePending((prev) =>
              prev.map((x) =>
                x.clientMessageId === p.clientMessageId && x.status === "sending"
                  ? { ...x, status: "failed", autoRetry: true, error: { code: "TIMEOUT", message: "Chưa nhận được xác nhận từ máy chủ" } }
                  : x,
              ),
            );
          }, ACK_TIMEOUT_MS),
        );
      }
      return sent;
    },
    [socket, clearAckTimer, updatePending],
  );

  const syncAfterJoin = useCallback(async () => {
    const room = roomRef.current;
    const gen = ++syncGen.current;
    const stale = () => gen !== syncGen.current || room !== roomRef.current;
    liveRef.current = false;
    setHistory((h) => ({ ...h, loading: true, error: null }));
    try {
      if (syncedIdRef.current === 0) {
        const page = await fetchMessages(room, { limit: PAGE_SIZE });
        if (stale()) return;
        merge(page.messages);
        syncedIdRef.current = page.messages.at(-1)?.id ?? 0;
        setHistory((h) => ({ ...h, hasOlder: page.hasMore }));
      }
      // Phần bỏ lỡ: mọi tin có id > syncedId, lặp từng trang cho tới hết. Cursor đi theo id cuối của
      // trang vừa tải, không theo lastIdRef (xem chú thích đầu hook).
      for (;;) {
        const page = await fetchMessages(room, { after: syncedIdRef.current, limit: CATCH_UP_PAGE });
        if (stale()) return;
        merge(page.messages);
        const last = page.messages.at(-1);
        if (last) syncedIdRef.current = last.id;
        if (!page.hasMore || !last) break;
      }
      // Đã có đủ tới thời điểm trang cuối được trả về; mọi tin sau đó tới qua WebSocket (đã join từ
      // trước khi tải), nên từ đây lịch sử liền mạch tới id lớn nhất đã thấy.
      syncedIdRef.current = Math.max(syncedIdRef.current, lastIdRef.current);
      liveRef.current = true;
      setHistory((h) => ({ ...h, loading: false }));
    } catch (err) {
      if (stale()) return;
      setHistory((h) => ({ ...h, loading: false, error: err instanceof ApiError ? err.message : "Không tải được lịch sử" }));
      return;
    }
    for (const p of pendingRef.current) {
      if (p.roomId === room && (p.status === "sending" || p.autoRetry)) transmit(p);
    }
  }, [merge, transmit]);

  // Đổi phòng: xóa danh sách của phòng cũ (khai báo TRƯỚC effect join để chạy trước nó)
  useEffect(() => {
    lastIdRef.current = 0;
    syncedIdRef.current = 0;
    liveRef.current = false;
    syncGen.current += 1;
    setMessages([]);
    setRoomError(null);
    setHistory({ loading: true, error: null, hasOlder: false, loadingOlder: false });
  }, [roomId]);

  // Listener frame: gắn khi vào phòng, GỠ trong cleanup (đổi phòng/unmount) -> không nhân đôi
  useEffect(() => {
    return socket.subscribe((frame) => {
      switch (frame.type) {
        case "room:joined":
          if (frame.data.roomId !== roomRef.current) return;
          joinedRef.current = true;
          setJoined(true);
          setRoomError(null);
          void syncAfterJoin();
          return;
        case "message:new":
          merge([frame.data.message]);
          return;
        case "ack": {
          const d = frame.data;
          clearAckTimer(d.clientMessageId);
          if (d.status === "ok") {
            updatePending((prev) => prev.filter((p) => p.clientMessageId !== d.clientMessageId));
            setMine((prev) => new Set(prev).add(d.clientMessageId));
            merge([d.message]);
          } else {
            // NOT_IN_ROOM có thể do gửi đúng lúc đang join lại -> tự thử lại sau khi join xong
            const autoRetry = d.error.code === "NOT_IN_ROOM";
            updatePending((prev) =>
              prev.map((p) => (p.clientMessageId === d.clientMessageId ? { ...p, status: "failed", error: d.error, autoRetry } : p)),
            );
          }
          return;
        }
        case "error":
          if (frame.data.requestType !== "room:join") return;
          if (frame.data.code === "INTERNAL") {
            // Lỗi tạm thời phía server: connection vẫn mở nên không có reconnect nào tự join lại
            setRoomError("Máy chủ gặp lỗi khi vào phòng, đang thử lại…");
            if (joinRetryTimer.current) clearTimeout(joinRetryTimer.current);
            joinRetryTimer.current = setTimeout(() => {
              joinRetryTimer.current = null;
              if (!joinedRef.current) socket.send({ type: "room:join", data: { roomId: roomRef.current, displayName: nameRef.current } });
            }, JOIN_RETRY_MS);
          } else {
            setRoomError(frame.data.message);
          }
          return;
        default:
          return;
      }
    });
  }, [socket, merge, syncAfterJoin, clearAckTimer, updatePending]);

  // Join mỗi khi có connection mới (connectionId đổi sau reconnect) hoặc đổi phòng / đổi tên
  const connectionId = socketState.status === "open" ? socketState.connectionId : null;
  useEffect(() => {
    joinedRef.current = false;
    liveRef.current = false;
    setJoined(false);
    if (!connectionId) return;
    socket.send({ type: "room:join", data: { roomId, displayName } });
    return () => {
      if (joinRetryTimer.current) clearTimeout(joinRetryTimer.current);
      joinRetryTimer.current = null;
      joinedRef.current = false;
      liveRef.current = false;
      setJoined(false);
      // Chỉ leave trên đúng connection đã join (connection mới sau reconnect chưa join phòng nào)
      if (socket.state.connectionId === connectionId) socket.send({ type: "room:leave", data: { roomId } });
    };
  }, [socket, connectionId, roomId, displayName]);

  useEffect(() => {
    const map = timers.current;
    return () => {
      for (const t of map.values()) clearTimeout(t);
      map.clear();
    };
  }, []);

  const send = useCallback(
    (body: string, image: ImageDto | null) => {
      const p: PendingMessage = {
        clientMessageId: newClientMessageId(),
        roomId: roomRef.current,
        displayName,
        body,
        image,
        status: "sending",
        transmitted: false,
        error: null,
        autoRetry: true,
        createdAt: Date.now(),
      };
      updatePending((prev) => [...prev, p]);
      transmit(p);
    },
    [displayName, transmit, updatePending],
  );

  const retry = useCallback(
    (cmid: string) => {
      const p = pendingRef.current.find((x) => x.clientMessageId === cmid);
      if (p) transmit({ ...p, autoRetry: true });
      updatePending((prev) => prev.map((x) => (x.clientMessageId === cmid ? { ...x, autoRetry: true } : x)));
    },
    [transmit, updatePending],
  );

  const discard = useCallback(
    (cmid: string) => {
      clearAckTimer(cmid);
      updatePending((prev) => prev.filter((x) => x.clientMessageId !== cmid));
    },
    [clearAckTimer, updatePending],
  );

  const loadOlder = useCallback(async () => {
    const first = messagesRef.current[0];
    if (!first) return;
    const room = roomRef.current;
    setHistory((h) => ({ ...h, loadingOlder: true }));
    try {
      const page = await fetchMessages(room, { before: first.id, limit: PAGE_SIZE });
      if (room !== roomRef.current) return;
      merge(page.messages);
      setHistory((h) => ({ ...h, hasOlder: page.hasMore, loadingOlder: false }));
    } catch (err) {
      if (room !== roomRef.current) return;
      setHistory((h) => ({ ...h, loadingOlder: false, error: err instanceof ApiError ? err.message : "Không tải được tin cũ" }));
    }
  }, [merge]);

  const retryHistory = useCallback(() => void syncAfterJoin(), [syncAfterJoin]);

  return {
    messages,
    pending: pending.filter((p) => p.roomId === roomId),
    mine,
    joined,
    roomError,
    history,
    send,
    retry,
    discard,
    loadOlder,
    retryHistory,
  };
}
