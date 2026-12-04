import type { ClientFrame, ServerFrame } from "./types";

export type SocketStatus = "connecting" | "open" | "closed";

export interface SocketState {
  status: SocketStatus;
  /** Id server cấp cho connection hiện tại (đổi sau mỗi lần reconnect) */
  connectionId: string | null;
  /** Số lần thử lại liên tiếp */
  attempt: number;
  /** Thời điểm sẽ thử kết nối lại (ms epoch) khi status = closed */
  retryAt: number | null;
  /** Đang mô phỏng mất mạng (nút trong phần Công cụ kiểm thử) */
  simulatedOffline: boolean;
}

type FrameListener = (frame: ServerFrame) => void;
type StateListener = (state: SocketState) => void;

/**
 * Một WebSocket cho cả tab, tự kết nối lại (WebSocket API của browser không tự làm việc này).
 *
 * - Trước khi tạo socket mới, handler của socket cũ bị gỡ (onmessage = null...), nên một frame không
 *   bao giờ được xử lý hai lần dù đã reconnect nhiều lần.
 * - Component đăng ký listener bằng subscribe() và gỡ trong cleanup của effect.
 * - Backoff lũy thừa 0,5 s -> 10 s có jitter; sự kiện "online" của browser thử lại ngay.
 * - Trạng thái "open" chỉ được báo sau frame hello (đã có connectionId), lúc đó mới join phòng.
 */
export class ChatSocket {
  private ws: WebSocket | null = null;
  private readonly frameListeners = new Set<FrameListener>();
  private readonly stateListeners = new Set<StateListener>();
  private timer: ReturnType<typeof setTimeout> | null = null;
  private disposed = false;
  private _state: SocketState = { status: "connecting", connectionId: null, attempt: 0, retryAt: null, simulatedOffline: false };

  constructor(private readonly url: string) {}

  get state(): SocketState {
    return this._state;
  }

  start(): void {
    this.disposed = false;
    window.addEventListener("online", this.onOnline);
    this.open();
  }

  dispose(): void {
    this.disposed = true;
    window.removeEventListener("online", this.onOnline);
    this.clearTimer();
    this.detach();
  }

  subscribe(fn: FrameListener): () => void {
    this.frameListeners.add(fn);
    return () => this.frameListeners.delete(fn);
  }

  onState(fn: StateListener): () => void {
    this.stateListeners.add(fn);
    return () => this.stateListeners.delete(fn);
  }

  /** Gửi frame nếu connection đang mở; trả false nếu không gửi được (người gọi tự xử lý). */
  send(frame: ClientFrame): boolean {
    if (!this.ws || this.ws.readyState !== WebSocket.OPEN || this._state.status !== "open") return false;
    this.ws.send(JSON.stringify(frame));
    return true;
  }

  /** Mô phỏng mất mạng: đóng connection và không tự nối lại cho tới khi tắt. */
  setSimulatedOffline(on: boolean): void {
    this.setState({ simulatedOffline: on });
    if (on) {
      this.clearTimer();
      this.detach();
      this.setState({ status: "closed", connectionId: null, retryAt: null });
    } else {
      this.setState({ attempt: 0 });
      this.open();
    }
  }

  reconnectNow(): void {
    if (this._state.simulatedOffline || this.disposed) return;
    this.clearTimer();
    this.open();
  }

  private onOnline = () => {
    if (this._state.status === "closed") this.reconnectNow();
  };

  private open(): void {
    this.detach();
    const ws = new WebSocket(this.url);
    this.ws = ws;
    this.setState({ status: "connecting", connectionId: null, retryAt: null });

    ws.onmessage = (event) => {
      let frame: ServerFrame;
      try {
        frame = JSON.parse(String(event.data)) as ServerFrame;
      } catch {
        return;
      }
      if (frame.type === "hello") {
        this.setState({ status: "open", connectionId: frame.data.connectionId, attempt: 0 });
      }
      for (const fn of [...this.frameListeners]) fn(frame);
    };
    ws.onclose = () => {
      if (this.ws !== ws) return;
      this.ws = null;
      this.setState({ status: "closed", connectionId: null });
      this.scheduleReconnect();
    };
    ws.onerror = () => {
      // Lỗi luôn đi kèm sự kiện close; xử lý ở onclose
    };
  }

  /** Gỡ toàn bộ handler của socket cũ rồi đóng nó. */
  private detach(): void {
    const ws = this.ws;
    if (!ws) return;
    this.ws = null;
    ws.onopen = null;
    ws.onmessage = null;
    ws.onclose = null;
    ws.onerror = null;
    if (ws.readyState === WebSocket.OPEN || ws.readyState === WebSocket.CONNECTING) ws.close();
  }

  private scheduleReconnect(): void {
    if (this.disposed || this._state.simulatedOffline) return;
    const attempt = this._state.attempt + 1;
    const base = Math.min(10_000, 500 * 2 ** (attempt - 1));
    const delay = Math.round(base * (0.5 + Math.random() * 0.5));
    this.setState({ attempt, retryAt: Date.now() + delay });
    this.clearTimer();
    this.timer = setTimeout(() => this.open(), delay);
  }

  private clearTimer(): void {
    if (this.timer) clearTimeout(this.timer);
    this.timer = null;
  }

  private setState(patch: Partial<SocketState>): void {
    this._state = { ...this._state, ...patch };
    for (const fn of [...this.stateListeners]) fn(this._state);
  }
}

export function socketUrl(): string {
  const proto = location.protocol === "https:" ? "wss:" : "ws:";
  return `${proto}//${location.host}/ws`;
}
