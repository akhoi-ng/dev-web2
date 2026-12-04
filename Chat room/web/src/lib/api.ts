import type { ImageDto, MessageDto, Room } from "./types";

export class ApiError extends Error {
  constructor(
    readonly status: number,
    readonly code: string,
    message: string,
  ) {
    super(message);
  }
}

async function request<T>(url: string, init?: RequestInit): Promise<T> {
  let res: Response;
  try {
    res = await fetch(url, init);
  } catch (err) {
    if ((err as Error).name === "AbortError") throw err;
    throw new ApiError(0, "NETWORK", "Không kết nối được máy chủ (mất mạng?)");
  }
  const body = (await res.json().catch(() => null)) as { error?: { code: string; message: string } } | null;
  if (!res.ok) {
    throw new ApiError(res.status, body?.error?.code ?? "HTTP_" + res.status, body?.error?.message ?? `Lỗi HTTP ${res.status}`);
  }
  return body as T;
}

export function fetchRooms(): Promise<{ rooms: Room[] }> {
  return request("/api/rooms");
}

export interface HistoryPage {
  messages: MessageDto[];
  hasMore: boolean;
}

export function fetchMessages(roomId: string, q: { after?: number; before?: number; limit?: number } = {}): Promise<HistoryPage> {
  const params = new URLSearchParams();
  if (q.after !== undefined) params.set("after", String(q.after));
  if (q.before !== undefined) params.set("before", String(q.before));
  params.set("limit", String(q.limit ?? 50));
  return request(`/api/rooms/${encodeURIComponent(roomId)}/messages?${params}`);
}

/** Bước 1 của pipeline ảnh: upload multipart, nhận imageId. Bytes ảnh không bao giờ đi qua WebSocket. */
export async function uploadImage(file: File, signal?: AbortSignal): Promise<ImageDto> {
  const form = new FormData();
  form.append("image", file, file.name);
  const { image } = await request<{ image: ImageDto }>("/api/images", { method: "POST", body: form, signal });
  return image;
}
