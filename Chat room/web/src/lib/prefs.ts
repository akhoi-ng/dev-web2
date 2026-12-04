import type { ImageDto } from "./types";

/**
 * Lưu tạm phía browser. Mọi truy cập storage đều bọc try/catch: chế độ ẩn danh hoặc bị chặn
 * storage thì ứng dụng vẫn chạy, chỉ không nhớ được.
 *   localStorage   : tên hiển thị, phòng đang chọn (nhớ qua reload)
 *   sessionStorage : bản nháp theo phòng (chữ đang soạn + ảnh đã upload), sống theo tab
 */
function read(storage: () => Storage, key: string): string | null {
  try {
    return storage().getItem(key);
  } catch {
    return null;
  }
}

function write(storage: () => Storage, key: string, value: string | null): void {
  try {
    if (value === null) storage().removeItem(key);
    else storage().setItem(key, value);
  } catch {
    // bỏ qua: storage đầy hoặc bị chặn
  }
}

const local = () => window.localStorage;
const session = () => window.sessionStorage;

export const prefs = {
  getName: () => read(local, "chat:name") ?? "",
  setName: (v: string) => write(local, "chat:name", v),
  getRoom: () => read(local, "chat:room"),
  setRoom: (v: string | null) => write(local, "chat:room", v),
};

export interface Draft {
  html: string;
  image: ImageDto | null;
}

export const drafts = {
  get(roomId: string): Draft | null {
    const raw = read(session, `chat:draft:${roomId}`);
    if (!raw) return null;
    try {
      const d = JSON.parse(raw) as Draft;
      return typeof d.html === "string" ? { html: d.html, image: d.image ?? null } : null;
    } catch {
      return null;
    }
  },
  set(roomId: string, draft: Draft): void {
    write(session, `chat:draft:${roomId}`, JSON.stringify(draft));
  },
  clear(roomId: string): void {
    write(session, `chat:draft:${roomId}`, null);
  },
};

/** UUID v4 cho clientMessageId. crypto.randomUUID chỉ có trong secure context (https, localhost). */
export function newClientMessageId(): string {
  if (typeof crypto.randomUUID === "function") return crypto.randomUUID();
  const b = crypto.getRandomValues(new Uint8Array(16));
  b[6] = (b[6]! & 0x0f) | 0x40;
  b[8] = (b[8]! & 0x3f) | 0x80;
  const h = [...b].map((x) => x.toString(16).padStart(2, "0")).join("");
  return `${h.slice(0, 8)}-${h.slice(8, 12)}-${h.slice(12, 16)}-${h.slice(16, 20)}-${h.slice(20)}`;
}
