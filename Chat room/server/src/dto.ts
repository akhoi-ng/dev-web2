import type { Image, Message } from "@prisma/client";
import { imageUrl } from "./storage/local.js";

/** Cùng một cấu trúc cho lịch sử (HTTP) và message:new / ack (WebSocket). */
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

export function imageDto(img: Image): ImageDto {
  return { id: img.id, url: imageUrl(img.storageKey), mimeType: img.mimeType, width: img.width, height: img.height };
}

export function messageDto(m: Message & { image: Image | null }): MessageDto {
  return {
    id: m.id,
    roomId: m.roomId,
    clientMessageId: m.clientMessageId,
    displayName: m.displayName,
    content: { format: m.contentFormat, version: m.contentVersion, body: m.contentBody },
    image: m.image ? imageDto(m.image) : null,
    createdAt: m.createdAt.toISOString(),
  };
}
