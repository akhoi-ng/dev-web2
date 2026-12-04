/** Cấu trúc dữ liệu khớp với server (server/src/dto.ts, server/src/ws/protocol.ts). */
export interface Room {
  id: string;
  name: string;
}

export interface ImageDto {
  id: string;
  url: string;
  mimeType: string;
  width: number;
  height: number;
}

export interface MessageDto {
  id: number;
  roomId: string;
  clientMessageId: string;
  displayName: string;
  content: { format: string; version: number; body: string };
  image: ImageDto | null;
  createdAt: string;
}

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

export type ClientFrame =
  | { type: "room:join"; data: { roomId: string; displayName: string } }
  | { type: "room:leave"; data: { roomId: string } }
  | {
      type: "message:send";
      data: { roomId: string; clientMessageId: string; content: { format: "html"; version: 1; body: string }; imageId: string | null };
    };

export const MESSAGE_MAX_BYTES = 10 * 1024;
export const IMAGE_MAX_BYTES = 5 * 1024 * 1024;
export const IMAGE_ACCEPT = "image/jpeg,image/png,image/webp";
