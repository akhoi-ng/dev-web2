import type { ClientWsEvent, ServerWsEvent } from '../types/chat';

export type ConnectionStatus = 'connecting' | 'connected' | 'reconnecting';

export interface SocketState {
  status: ConnectionStatus;
  /** Id server cấp cho connection hiện tại; đổi sau mỗi lần reconnect */
  connectionId: string | null;
  attempt: number;
  retryAt: number | null;
  simulatedOffline: boolean;
}

type FrameListener = (frame: ServerWsEvent) => void;
type StateListener = (state: SocketState) => void;

/**
 * Một WebSocket cho cả tab, tự kết nối lại (WebSocket API của browser không tự làm).
 *   - Trước khi tạo socket mới, gỡ toàn bộ handler của socket cũ: không xử lý frame hai lần.
 *   - Component đăng ký bằng subscribe() và gỡ trong cleanup của useEffect.
 *   - Backoff 0,5 s -> 10 s có jitter; sự kiện "online" của browser thử lại ngay.
 *   - Chỉ báo "connected" sau frame hello (đã có connectionId).
 *   - Không tự xếp hàng frame khi mất kết nối: tin chờ do useChatSocket quản lý và gửi lại
 *     cùng clientMessageId sau khi join lại phòng.
 */
export class ChatSocket {
  private ws: WebSocket | null = null;
  private readonly frameListeners = new Set<FrameListener>();
  private readonly stateListeners = new Set<StateListener>();
  private timer: ReturnType<typeof setTimeout> | null = null;
  private disposed = false;
  private _state: SocketState = { status: 'connecting', connectionId: null, attempt: 0, retryAt: null, simulatedOffline: false };

  constructor(private readonly url: string) {}

  get state(): SocketState {
    return this._state;
  }

  start(): void {
    this.disposed = false;
    window.addEventListener('online', this.onOnline);
    this.open();
  }

  dispose(): void {
    this.disposed = true;
    window.removeEventListener('online', this.onOnline);
    this.clearTimer();
    this.detach();
  }

  subscribe(fn: FrameListener): () => void {
    this.frameListeners.add(fn);
    return () => {
      this.frameListeners.delete(fn);
    };
  }

  onState(fn: StateListener): () => void {
    this.stateListeners.add(fn);
    return () => {
      this.stateListeners.delete(fn);
    };
  }

  send(frame: ClientWsEvent): boolean {
    if (!this.ws || this.ws.readyState !== WebSocket.OPEN || this._state.status !== 'connected') return false;
    this.ws.send(JSON.stringify(frame));
    return true;
  }

  /** Mô phỏng mất mạng (nút trong Công cụ kiểm thử): đóng WS, không tự nối lại cho tới khi tắt. */
  setSimulatedOffline(on: boolean): void {
    this.setState({ simulatedOffline: on });
    if (on) {
      this.clearTimer();
      this.detach();
      this.setState({ status: 'reconnecting', connectionId: null, retryAt: null });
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
    if (this._state.status !== 'connected') this.reconnectNow();
  };

  private open(): void {
    this.detach();
    const ws = new WebSocket(this.url);
    this.ws = ws;
    this.setState({ status: this._state.attempt > 0 ? 'reconnecting' : 'connecting', connectionId: null, retryAt: null });

    ws.onmessage = (event) => {
      let frame: ServerWsEvent;
      try {
        frame = JSON.parse(String(event.data)) as ServerWsEvent;
      } catch {
        return;
      }
      if (frame.type === 'hello') this.setState({ status: 'connected', connectionId: frame.data.connectionId, attempt: 0 });
      for (const fn of [...this.frameListeners]) fn(frame);
    };
    ws.onclose = () => {
      if (this.ws !== ws) return;
      this.ws = null;
      this.setState({ status: 'reconnecting', connectionId: null });
      this.scheduleReconnect();
    };
    ws.onerror = () => {
      // luôn có close đi kèm
    };
  }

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
  const proto = location.protocol === 'https:' ? 'wss:' : 'ws:';
  return `${proto}//${location.host}/ws`;
}
