import type { UserProfile } from '../types/chat';

/**
 * Lưu tạm phía browser; mọi truy cập storage đều bọc try/catch (ẩn danh, bị chặn storage vẫn chạy).
 *   sessionStorage : hồ sơ đang dùng của TAB này (mỗi tab đóng vai một người), bản nháp theo phòng
 *   localStorage   : khóa thiết bị (bí mật ngẫu nhiên) dùng để chứng minh "tin này do trình duyệt này
 *                    gửi" khi thu hồi tin. Server chỉ lưu sha256 của khóa.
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
    // bỏ qua
  }
}

const local = () => window.localStorage;
const session = () => window.sessionStorage;

let memoryDeviceKey: string | null = null;

export function getDeviceKey(): string {
  const stored = read(local, 'songchat:deviceKey');
  if (stored && /^[A-Za-z0-9_-]{32,128}$/.test(stored)) return stored;
  if (!memoryDeviceKey) {
    const bytes = crypto.getRandomValues(new Uint8Array(32));
    memoryDeviceKey = [...bytes].map((b) => b.toString(16).padStart(2, '0')).join('');
  }
  write(local, 'songchat:deviceKey', memoryDeviceKey);
  return memoryDeviceKey;
}

export function loadTabProfile(fallback: UserProfile): UserProfile {
  const raw = read(session, 'songchat:profile');
  if (!raw) return fallback;
  try {
    const p = JSON.parse(raw) as UserProfile;
    return typeof p.id === 'string' && typeof p.name === 'string' ? { ...fallback, ...p } : fallback;
  } catch {
    return fallback;
  }
}

export function saveTabProfile(p: UserProfile): void {
  write(session, 'songchat:profile', JSON.stringify(p));
}

export const tabRoom = {
  get: () => read(session, 'songchat:room'),
  set: (roomId: string | null) => write(session, 'songchat:room', roomId),
};

export const drafts = {
  get: (roomId: string) => read(session, `songchat:draft:${roomId}`) ?? '',
  set: (roomId: string, html: string) => write(session, `songchat:draft:${roomId}`, html || null),
  clear: (roomId: string) => write(session, `songchat:draft:${roomId}`, null),
};

/** UUID v4 (crypto.randomUUID chỉ có trong secure context: https hoặc localhost). */
export function newUuid(): string {
  if (typeof crypto.randomUUID === 'function') return crypto.randomUUID();
  const b = crypto.getRandomValues(new Uint8Array(16));
  b[6] = (b[6] & 0x0f) | 0x40;
  b[8] = (b[8] & 0x3f) | 0x80;
  const h = [...b].map((x) => x.toString(16).padStart(2, '0')).join('');
  return `${h.slice(0, 8)}-${h.slice(8, 12)}-${h.slice(12, 16)}-${h.slice(16, 20)}-${h.slice(20)}`;
}
