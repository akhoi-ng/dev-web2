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

/**
 * Mã lỗi dùng trong ack và frame `error` của WebSocket. Giữ chung một danh sách để client và
 * tài liệu (DESIGN.md) tham chiếu cùng tên.
 */
export type WsErrorCode =
  | "BAD_FRAME"
  | "ROOM_NOT_FOUND"
  | "NOT_IN_ROOM"
  | "PAYLOAD_TOO_LARGE"
  | "EMPTY_MESSAGE"
  | "IMAGE_NOT_FOUND"
  | "IMAGE_ALREADY_ATTACHED"
  | "CLIENT_ID_CONFLICT"
  | "INTERNAL";

export class SendError extends Error {
  constructor(
    readonly code: WsErrorCode,
    message: string,
  ) {
    super(message);
  }
}

/** Lỗi vi phạm ràng buộc UNIQUE của Prisma (P2002), kèm tên cột nếu có. */
export function isUniqueViolation(err: unknown, column?: string): boolean {
  if (typeof err !== "object" || err === null) return false;
  const e = err as { code?: unknown; meta?: { target?: unknown } };
  if (e.code !== "P2002") return false;
  if (!column) return true;
  const target = e.meta?.target;
  if (Array.isArray(target)) return target.some((t) => String(t).includes(column));
  return typeof target === "string" ? target.includes(column) : true;
}
