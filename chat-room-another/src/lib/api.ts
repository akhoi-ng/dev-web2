import type { Attachment, BootstrapPayload, Conversation, HistoryPage } from '../types/chat';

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
    if ((err as Error).name === 'AbortError') throw err;
    throw new ApiError(0, 'NETWORK', 'Không thể kết nối máy chủ (mất mạng?).');
  }
  const body = (await res.json().catch(() => null)) as { error?: { code: string; message: string } } | null;
  if (!res.ok) throw new ApiError(res.status, body?.error?.code ?? `HTTP_${res.status}`, body?.error?.message ?? `Lỗi HTTP ${res.status}`);
  return body as T;
}

export const fetchBootstrap = () => request<BootstrapPayload>('/api/bootstrap');

export const fetchConversations = () => request<{ conversations: Conversation[] }>('/api/conversations');

export function fetchMessages(roomId: string, q: { after?: number; before?: number; limit?: number } = {}): Promise<HistoryPage> {
  const params = new URLSearchParams();
  if (q.after !== undefined) params.set('after', String(q.after));
  if (q.before !== undefined) params.set('before', String(q.before));
  params.set('limit', String(q.limit ?? 50));
  return request(`/api/rooms/${encodeURIComponent(roomId)}/messages?${params}`);
}

/** Upload MỘT tệp qua HTTP multipart; nhận id để gửi kèm tin qua WebSocket. Bytes không đi qua WS. */
export async function uploadFile(file: File, signal?: AbortSignal): Promise<Attachment> {
  const form = new FormData();
  form.append('file', file, file.name);
  const { attachment } = await request<{ attachment: Attachment }>('/api/uploads', { method: 'POST', body: form, signal });
  return attachment;
}
