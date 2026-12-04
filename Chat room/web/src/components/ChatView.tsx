import { Hash, MessagesSquare, PencilLine, WifiOff } from "lucide-react";
import { useCallback, useEffect, useMemo, useState } from "react";
import { useChatRoom } from "../hooks/useChatRoom";
import { ChatSocket, socketUrl, type SocketState } from "../lib/socket";
import type { ImageDto, Room } from "../lib/types";
import { Composer } from "./Composer";
import { ConnectionBadge } from "./ConnectionBadge";
import { MessageList } from "./MessageList";

export interface RestoreRequest {
  roomId: string;
  /** Tin gửi lỗi được đưa về ô soạn; chỉ bỏ khỏi danh sách chờ khi người dùng đồng ý thay bản nháp */
  clientMessageId: string;
  body: string;
  image: ImageDto | null;
  nonce: number;
}

export function ChatView(props: {
  rooms: Room[];
  room: Room;
  displayName: string;
  onSelectRoom: (roomId: string) => void;
  onChangeName: () => void;
}) {
  const { rooms, room, displayName } = props;
  const socket = useMemo(() => new ChatSocket(socketUrl()), []);
  const [socketState, setSocketState] = useState<SocketState>(socket.state);

  useEffect(() => {
    const off = socket.onState(setSocketState);
    socket.start();
    return () => {
      off();
      socket.dispose();
    };
  }, [socket]);

  const chat = useChatRoom(socket, socketState, room.id, displayName);
  const [restore, setRestore] = useState<RestoreRequest | null>(null);
  const { discard } = chat;
  const finishRestore = useCallback(
    (req: RestoreRequest, accepted: boolean) => {
      if (accepted) discard(req.clientMessageId);
      setRestore(null);
    },
    [discard],
  );

  useEffect(() => {
    document.title = `# ${room.name} - Chat Room`;
  }, [room.name]);

  return (
    <div className="flex h-full min-h-0 flex-col md:flex-row">
      {/* Sidebar (màn hình rộng) */}
      <aside className="hidden w-60 shrink-0 flex-col border-r border-line bg-surface md:flex">
        <div className="flex items-center gap-2 px-4 py-4">
          <MessagesSquare className="h-5 w-5 text-accent" aria-hidden />
          <span className="font-semibold">Chat Room</span>
        </div>
        <nav className="flex-1 px-2" aria-label="Phòng">
          {rooms.map((r) => (
            <button
              key={r.id}
              data-testid={`room-${r.id}`}
              onClick={() => props.onSelectRoom(r.id)}
              aria-current={r.id === room.id ? "page" : undefined}
              className={`mb-1 flex w-full items-center gap-2 rounded-md px-3 py-2 text-left text-sm ${
                r.id === room.id ? "bg-accent-soft font-medium text-fg" : "text-muted hover:bg-surface-2 hover:text-fg"
              }`}
            >
              <Hash className="h-4 w-4" aria-hidden />
              {r.name}
            </button>
          ))}
        </nav>
        <div className="border-t border-line p-3 text-sm">
          <div className="flex items-center justify-between gap-2">
            <span className="truncate" title={displayName}>
              {displayName}
            </span>
            <button className="text-muted hover:text-fg" title="Đổi tên hiển thị" aria-label="Đổi tên hiển thị" onClick={props.onChangeName}>
              <PencilLine className="h-4 w-4" />
            </button>
          </div>
          <TestTools socket={socket} state={socketState} />
        </div>
      </aside>

      {/* Thanh trên (màn hình hẹp) */}
      <header className="flex items-center gap-2 border-b border-line bg-surface px-4 py-2 md:hidden">
        <label className="sr-only" htmlFor="room-select">
          Phòng
        </label>
        <select
          id="room-select"
          className="rounded-md border border-line bg-bg px-2 py-1 text-sm"
          value={room.id}
          onChange={(e) => props.onSelectRoom(e.target.value)}
        >
          {rooms.map((r) => (
            <option key={r.id} value={r.id}>
              # {r.name}
            </option>
          ))}
        </select>
        <button className="ml-auto truncate text-sm text-muted" onClick={props.onChangeName}>
          {displayName}
        </button>
      </header>

      <main className="flex min-h-0 min-w-0 flex-1 flex-col">
        <div className="flex items-center gap-3 border-b border-line bg-surface px-4 py-3">
          <h1 className="flex items-center gap-1 font-semibold">
            <Hash className="h-4 w-4 text-muted" aria-hidden />
            {room.name}
          </h1>
          <ConnectionBadge state={socketState} joined={chat.joined} onReconnect={() => socket.reconnectNow()} />
        </div>

        {chat.roomError && <div className="bg-danger-soft px-4 py-2 text-sm text-danger">{chat.roomError}</div>}

        {/* key riêng cho từng component (không trùng nhau giữa các phần tử anh em) */}
        <MessageList
          key={`list-${room.id}`}
          messages={chat.messages}
          pending={chat.pending}
          mine={chat.mine}
          history={chat.history}
          socketOpen={socketState.status === "open" && chat.joined}
          onLoadOlder={() => void chat.loadOlder()}
          onRetryHistory={chat.retryHistory}
          onRetry={chat.retry}
          onDiscard={chat.discard}
          onEdit={(p) => setRestore({ roomId: p.roomId, clientMessageId: p.clientMessageId, body: p.body, image: p.image, nonce: Date.now() })}
        />

        <Composer
          key={`composer-${room.id}`}
          roomId={room.id}
          roomName={room.name}
          restore={restore}
          onRestoreConsumed={finishRestore}
          onSend={chat.send}
        />
      </main>
    </div>
  );
}

/** Công cụ để quay video kiểm thử: mô phỏng mất mạng (đóng WebSocket, chặn tự nối lại). */
function TestTools({ socket, state }: { socket: ChatSocket; state: SocketState }) {
  return (
    <details className="mt-3 text-xs text-muted">
      <summary className="cursor-pointer select-none">Công cụ kiểm thử</summary>
      <div className="mt-2 space-y-2">
        <div>
          connectionId: <code data-testid="connection-id">{state.connectionId ?? "-"}</code>
        </div>
        <label className="flex items-center gap-2">
          <input
            type="checkbox"
            data-testid="simulate-offline"
            checked={state.simulatedOffline}
            onChange={(e) => socket.setSimulatedOffline(e.target.checked)}
          />
          <WifiOff className="h-3.5 w-3.5" aria-hidden />
          Mô phỏng mất kết nối WebSocket
        </label>
        <a className="block underline" href="/api/debug/connections" target="_blank" rel="noreferrer">
          Xem membership trên server
        </a>
      </div>
    </details>
  );
}
