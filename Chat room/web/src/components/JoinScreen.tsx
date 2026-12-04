import { Hash, MessagesSquare } from "lucide-react";
import { useState } from "react";
import type { Room } from "../lib/types";

export function JoinScreen(props: {
  rooms: Room[];
  initialName: string;
  initialRoom: string | null;
  onJoin: (name: string, roomId: string) => void;
}) {
  const [name, setName] = useState(props.initialName);
  const [room, setRoom] = useState(props.initialRoom);
  const clean = name.replace(/\s+/g, " ").trim();
  const valid = clean.length >= 1 && clean.length <= 32 && room !== null;

  return (
    <main className="flex min-h-full items-center justify-center px-4 py-10">
      <form
        className="w-full max-w-sm rounded-xl border border-line bg-surface p-6 shadow-sm"
        onSubmit={(e) => {
          e.preventDefault();
          if (valid) props.onJoin(clean, room!);
        }}
      >
        <div className="mb-5 flex items-center gap-2">
          <MessagesSquare className="h-6 w-6 text-accent" aria-hidden />
          <h1 className="text-lg font-semibold">Chat Room</h1>
        </div>

        <label className="block text-sm font-medium" htmlFor="display-name">
          Tên hiển thị
        </label>
        <input
          id="display-name"
          className="mt-1 w-full rounded-md border border-line bg-bg px-3 py-2 text-sm outline-none focus:border-accent"
          value={name}
          maxLength={32}
          autoFocus
          autoComplete="nickname"
          placeholder="Ví dụ: An"
          onChange={(e) => setName(e.target.value)}
        />
        <p className="mt-1 text-xs text-muted">Nhãn tự đặt, không phải tài khoản: ai cũng có thể nhập cùng một tên.</p>

        <fieldset className="mt-5">
          <legend className="text-sm font-medium">Phòng</legend>
          <div className="mt-2 grid gap-2">
            {props.rooms.map((r) => (
              <label
                key={r.id}
                className={`flex cursor-pointer items-center gap-2 rounded-md border px-3 py-2 text-sm ${
                  room === r.id ? "border-accent bg-accent-soft" : "border-line hover:bg-surface-2"
                }`}
              >
                <input type="radio" name="room" className="sr-only" checked={room === r.id} onChange={() => setRoom(r.id)} />
                <Hash className="h-4 w-4 text-muted" aria-hidden />
                {r.name}
              </label>
            ))}
          </div>
        </fieldset>

        <button
          type="submit"
          disabled={!valid}
          className="mt-6 w-full rounded-md bg-accent px-3 py-2 text-sm font-medium text-accent-fg disabled:cursor-not-allowed disabled:opacity-50"
        >
          Vào phòng
        </button>
      </form>
    </main>
  );
}
