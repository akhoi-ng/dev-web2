import { useEffect, useState } from "react";
import type { SocketState } from "../lib/socket";

export function ConnectionBadge({ state, joined, onReconnect }: { state: SocketState; joined: boolean; onReconnect: () => void }) {
  const [now, setNow] = useState(Date.now());
  useEffect(() => {
    if (state.status !== "closed" || !state.retryAt) return;
    const t = setInterval(() => setNow(Date.now()), 500);
    return () => clearInterval(t);
  }, [state.status, state.retryAt]);

  let tone = "bg-warning-soft text-warning";
  let label: string;
  if (state.status === "open" && joined) {
    tone = "bg-accent-soft text-success";
    label = "Đã kết nối";
  } else if (state.status === "open" || state.status === "connecting") {
    label = "Đang kết nối…";
  } else if (state.simulatedOffline) {
    tone = "bg-danger-soft text-danger";
    label = "Mất kết nối (mô phỏng)";
  } else {
    tone = "bg-danger-soft text-danger";
    const secs = state.retryAt ? Math.max(0, Math.ceil((state.retryAt - now) / 1000)) : 0;
    label = `Mất kết nối, thử lại sau ${secs}s`;
  }

  return (
    <div className="ml-auto flex items-center gap-2 text-xs" role="status" aria-live="polite">
      <span data-testid="connection-status" data-status={state.status === "open" && joined ? "joined" : state.status} className={`rounded-full px-2 py-0.5 ${tone}`}>
        {label}
      </span>
      {state.status === "closed" && !state.simulatedOffline && (
        <button className="text-muted underline hover:text-fg" onClick={onReconnect}>
          Kết nối lại
        </button>
      )}
    </div>
  );
}
