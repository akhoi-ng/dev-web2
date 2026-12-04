import { z } from "zod";
import type { MessageDto } from "../dto.js";
import type { WsErrorCode } from "../errors.js";

/**
 * Hợp đồng WebSocket. Mỗi frame là JSON { "type": string, "data": object }.
 *
 * Client -> Server
 *   room:join     { roomId, displayName }
 *   room:leave    { roomId }
 *   message:send  { roomId, clientMessageId, content: { format: "html", version: 1, body }, imageId | null }
 *
 * Server -> Client
 *   hello         { connectionId }
 *   room:joined   { roomId }
 *   room:left     { roomId }
 *   ack           { clientMessageId, status: "ok", duplicate, message }
 *               | { clientMessageId, status: "error", error: { code, message } }
 *   message:new   { message }
 *   error         { code, message, requestType }
 */

const CONTROL_CHARS = /[\u0000-\u001F\u007F-\u009F​-‏‪-‮⁠-⁩﻿]/g;

/** Display name là nhãn tự nhập: bỏ ký tự điều khiển/ẩn, gộp khoảng trắng, 1-32 ký tự. */
export const DisplayName = z
  .string()
  .transform((s) => s.replace(CONTROL_CHARS, "").replace(/\s+/g, " ").trim())
  .pipe(z.string().min(1, "Tên hiển thị trống").max(32, "Tên hiển thị tối đa 32 ký tự"));

const RoomId = z.string().min(1).max(64);

export const ClientFrame = z.discriminatedUnion("type", [
  z.object({ type: z.literal("room:join"), data: z.object({ roomId: RoomId, displayName: DisplayName }) }),
  z.object({ type: z.literal("room:leave"), data: z.object({ roomId: RoomId }) }),
  z.object({
    type: z.literal("message:send"),
    data: z.object({
      roomId: RoomId,
      clientMessageId: z.uuid(),
      content: z.object({ format: z.literal("html"), version: z.literal(1), body: z.string() }),
      imageId: z.uuid().nullable().default(null),
    }),
  }),
]);
export type ClientFrame = z.infer<typeof ClientFrame>;

export type ServerFrame =
  | { type: "hello"; data: { connectionId: string } }
  | { type: "room:joined"; data: { roomId: string } }
  | { type: "room:left"; data: { roomId: string } }
  | {
      type: "ack";
      data:
        | { clientMessageId: string; status: "ok"; duplicate: boolean; message: MessageDto }
        | { clientMessageId: string; status: "error"; error: { code: WsErrorCode; message: string } };
    }
  | { type: "message:new"; data: { message: MessageDto } }
  | { type: "error"; data: { code: WsErrorCode; message: string; requestType: string | null } };
