import type { WsErrorCode } from '../src/types/chat.ts';

/** Lỗi HTTP có mã máy đọc được. Response: { error: { code, message } } */
export class HttpError extends Error {
  constructor(
    readonly status: number,
    readonly code: string,
    message: string,
  ) {
    super(message);
  }
}

/** Lỗi nghiệp vụ trả về client qua ack / frame error. */
export class WsError extends Error {
  constructor(
    readonly code: WsErrorCode,
    message: string,
  ) {
    super(message);
  }
}

/** Lỗi vi phạm UNIQUE của Prisma (P2002), lọc theo tên cột nếu có. */
export function isUniqueViolation(err: unknown, column?: string): boolean {
  if (typeof err !== 'object' || err === null) return false;
  const e = err as { code?: unknown; meta?: { target?: unknown } };
  if (e.code !== 'P2002') return false;
  if (!column) return true;
  const target = e.meta?.target;
  if (Array.isArray(target)) return target.some((t) => String(t).includes(column));
  return typeof target === 'string' ? target.includes(column) : true;
}
