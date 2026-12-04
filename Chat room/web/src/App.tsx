import { useCallback, useEffect, useState } from "react";
import { ChatView } from "./components/ChatView";
import { JoinScreen } from "./components/JoinScreen";
import { ApiError, fetchRooms } from "./lib/api";
import { prefs } from "./lib/prefs";
import type { Room } from "./lib/types";

export function App() {
  const [rooms, setRooms] = useState<Room[] | null>(null);
  const [roomsError, setRoomsError] = useState<string | null>(null);
  const [name, setName] = useState(prefs.getName());
  const [roomId, setRoomId] = useState<string | null>(prefs.getRoom());
  // Đã có tên + phòng từ lần trước -> reload vào thẳng phòng
  const [entered, setEntered] = useState(Boolean(prefs.getName() && prefs.getRoom()));

  const loadRooms = useCallback(() => {
    setRoomsError(null);
    fetchRooms()
      .then((r) => setRooms(r.rooms))
      .catch((err) => setRoomsError(err instanceof ApiError ? err.message : "Không tải được danh sách phòng"));
  }, []);

  useEffect(loadRooms, [loadRooms]);

  const currentRoom = rooms?.find((r) => r.id === roomId) ?? null;

  if (!rooms) {
    return (
      <div className="flex h-full items-center justify-center p-4 text-sm text-muted">
        {roomsError ? (
          <div className="text-center">
            <p className="text-danger">{roomsError}</p>
            <button className="mt-3 rounded-md border border-line px-3 py-1.5 text-fg hover:bg-surface-2" onClick={loadRooms}>
              Thử lại
            </button>
          </div>
        ) : (
          "Đang tải danh sách phòng…"
        )}
      </div>
    );
  }

  if (!entered || !currentRoom || !name) {
    return (
      <JoinScreen
        rooms={rooms}
        initialName={name}
        initialRoom={currentRoom?.id ?? rooms[0]?.id ?? null}
        onJoin={(n, r) => {
          prefs.setName(n);
          prefs.setRoom(r);
          setName(n);
          setRoomId(r);
          setEntered(true);
        }}
      />
    );
  }

  return (
    <ChatView
      rooms={rooms}
      room={currentRoom}
      displayName={name}
      onSelectRoom={(id) => {
        prefs.setRoom(id);
        setRoomId(id);
      }}
      onChangeName={() => setEntered(false)}
    />
  );
}
