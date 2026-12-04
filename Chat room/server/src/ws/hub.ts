import { randomUUID } from "node:crypto";
import type { IncomingMessage, Server } from "node:http";
import type { Duplex } from "node:stream";
import type { PrismaClient } from "@prisma/client";
import { WebSocket, WebSocketServer, type RawData } from "ws";
import type { Config } from "../config.js";
import type { WsErrorCode } from "../errors.js";
import { log } from "../log.js";
import { saveMessage, type SendResult } from "../messages/service.js";
import { ClientFrame, type ServerFrame } from "./protocol.js";

export const WS_PATH = "/ws";
/** Frame lớn hơn bị ws đóng connection với mã 1009. Nội dung tin (10 KB) nằm thoải mái trong đó. */
export const WS_MAX_PAYLOAD = 64 * 1024;

interface Connection {
  id: string;
  socket: WebSocket;
  roomId: string | null;
  displayName: string | null;
  alive: boolean;
  /** Frame của một connection được xử lý tuần tự (join xong mới tới send ngay sau nó). */
  queue: Promise<void>;
}

export interface HubSnapshot {
  connections: { id: string; roomId: string | null; displayName: string | null }[];
  rooms: Record<string, string[]>;
}

/**
 * Quản lý connection và room membership TRONG BỘ NHỚ (chỉ đúng khi chạy một instance server).
 *   connections: connectionId -> { socket, roomId, displayName }
 *   rooms:       roomId -> Set<connectionId>
 * Mỗi connection ở tối đa một phòng. Disconnect -> xóa khỏi cả hai map.
 */
export class ChatHub {
  private readonly wss: WebSocketServer;
  private readonly connections = new Map<string, Connection>();
  private readonly rooms = new Map<string, Set<string>>();
  private heartbeat: NodeJS.Timeout | null = null;
  /** clientMessageId đã "làm mất" ack một lần (FAULT_INJECTION=drop-ack) */
  private readonly droppedAcks = new Set<string>();
  /** connectionId đã bị lỗi room:join một lần (FAULT_INJECTION=room-join) */
  private readonly failedJoins = new Set<string>();

  constructor(private readonly deps: { prisma: PrismaClient; config: Config }) {
    this.wss = new WebSocketServer({ noServer: true, maxPayload: WS_MAX_PAYLOAD });
    this.wss.on("connection", (socket, req) => this.onConnection(socket, req));
  }

  attach(server: Server): void {
    server.on("upgrade", (req: IncomingMessage, socket: Duplex, head: Buffer) => {
      const url = new URL(req.url ?? "/", "http://localhost");
      if (url.pathname !== WS_PATH) {
        socket.write("HTTP/1.1 404 Not Found\r\nConnection: close\r\n\r\n");
        return socket.destroy();
      }
      // Chống Cross-Site WebSocket Hijacking: browser luôn gửi Origin; origin lạ bị từ chối.
      // Client không phải browser (không có Origin) vẫn được nhận vì không có cookie để lạm dụng.
      const origin = req.headers.origin;
      if (origin && !this.deps.config.allowedOrigins.includes(origin)) {
        log.warn("ws origin bị từ chối", { origin });
        socket.write("HTTP/1.1 403 Forbidden\r\nConnection: close\r\n\r\n");
        return socket.destroy();
      }
      this.wss.handleUpgrade(req, socket, head, (ws) => this.wss.emit("connection", ws, req));
    });

    // Server không nhận được thông báo khi mạng của client mất đột ngột; ping định kỳ phát hiện
    // connection chết rồi terminate -> sự kiện close dọn membership.
    this.heartbeat = setInterval(() => {
      for (const conn of this.connections.values()) {
        if (!conn.alive) {
          log.info("ws heartbeat timeout", { connectionId: conn.id });
          conn.socket.terminate();
          continue;
        }
        conn.alive = false;
        conn.socket.ping();
      }
    }, this.deps.config.heartbeatMs);
    this.heartbeat.unref();
  }

  snapshot(): HubSnapshot {
    const rooms: Record<string, string[]> = {};
    for (const [roomId, ids] of this.rooms) rooms[roomId] = [...ids];
    return {
      connections: [...this.connections.values()].map((c) => ({ id: c.id, roomId: c.roomId, displayName: c.displayName })),
      rooms,
    };
  }

  async close(): Promise<void> {
    if (this.heartbeat) clearInterval(this.heartbeat);
    for (const conn of this.connections.values()) conn.socket.terminate();
    await new Promise<void>((resolve) => this.wss.close(() => resolve()));
  }

  private onConnection(socket: WebSocket, req: IncomingMessage): void {
    const conn: Connection = { id: `c-${randomUUID().slice(0, 8)}`, socket, roomId: null, displayName: null, alive: true, queue: Promise.resolve() };
    this.connections.set(conn.id, conn);
    log.info("ws connect", { connectionId: conn.id, origin: req.headers.origin ?? null });

    socket.on("pong", () => {
      conn.alive = true;
    });
    socket.on("message", (raw: RawData, isBinary: boolean) => {
      conn.queue = conn.queue.then(() => this.onFrame(conn, raw, isBinary)).catch((err) => log.error("ws xử lý frame lỗi", err, { connectionId: conn.id }));
    });
    socket.on("close", (code) => {
      this.removeFromRoom(conn);
      this.connections.delete(conn.id);
      this.failedJoins.delete(conn.id);
      log.info("ws disconnect", { connectionId: conn.id, code });
    });
    socket.on("error", (err) => log.warn("ws socket error", { connectionId: conn.id, error: err.message }));

    this.send(conn, { type: "hello", data: { connectionId: conn.id } });
  }

  private async onFrame(conn: Connection, raw: RawData, isBinary: boolean): Promise<void> {
    if (isBinary) return this.sendError(conn, "BAD_FRAME", "Không nhận frame binary (ảnh gửi qua HTTP POST /api/images)", null);
    let json: unknown;
    try {
      json = JSON.parse(raw.toString());
    } catch {
      return this.sendError(conn, "BAD_FRAME", "Frame không phải JSON", null);
    }
    const parsed = ClientFrame.safeParse(json);
    if (!parsed.success) {
      const type = typeof (json as { type?: unknown })?.type === "string" ? (json as { type: string }).type : null;
      const detail = parsed.error.issues.map((i) => `${i.path.join(".") || "frame"}: ${i.message}`).join("; ");
      // Frame message:send sai cấu trúc nhưng có clientMessageId -> trả ack lỗi để client khớp được
      const cmid = (json as { data?: { clientMessageId?: unknown } })?.data?.clientMessageId;
      if (type === "message:send" && typeof cmid === "string") {
        return this.send(conn, { type: "ack", data: { clientMessageId: cmid, status: "error", error: { code: "BAD_FRAME", message: detail } } });
      }
      return this.sendError(conn, "BAD_FRAME", detail, type);
    }

    const frame = parsed.data;
    try {
      switch (frame.type) {
        case "room:join":
          return await this.onJoin(conn, frame.data.roomId, frame.data.displayName);
        case "room:leave":
          return this.onLeave(conn, frame.data.roomId);
        case "message:send":
          return await this.onSend(conn, frame.data);
      }
    } catch (err) {
      // Lỗi bất ngờ (DB mất kết nối...) vẫn phải được trả lời: nếu im lặng, client đứng chờ room:joined
      // hoặc ack mãi mà không biết để thử lại.
      log.error("ws xử lý frame lỗi", err, { connectionId: conn.id, type: frame.type });
      if (frame.type === "message:send") {
        return this.ackError(conn, frame.data.clientMessageId, "INTERNAL", "Không lưu được tin nhắn, hãy gửi lại");
      }
      return this.sendError(conn, "INTERNAL", "Máy chủ gặp lỗi, hãy thử lại", frame.type);
    }
  }

  private async onJoin(conn: Connection, roomId: string, displayName: string): Promise<void> {
    if (this.deps.config.faults.has("room-join") && !this.failedJoins.has(conn.id)) {
      this.failedJoins.add(conn.id);
      throw new Error("FAULT_INJECTION room-join: giả lập DB lỗi khi vào phòng");
    }
    const room = await this.deps.prisma.room.findUnique({ where: { id: roomId }, select: { id: true } });
    if (!room) return this.sendError(conn, "ROOM_NOT_FOUND", `Phòng "${roomId}" không tồn tại`, "room:join");
    // Mỗi connection ở một phòng: join phòng mới thì tự rời phòng cũ (kể cả khi client quên leave)
    if (conn.roomId && conn.roomId !== roomId) this.removeFromRoom(conn);
    conn.roomId = roomId;
    conn.displayName = displayName;
    let members = this.rooms.get(roomId);
    if (!members) this.rooms.set(roomId, (members = new Set()));
    members.add(conn.id);
    log.info("room join", { connectionId: conn.id, roomId, displayName });
    this.send(conn, { type: "room:joined", data: { roomId } });
  }

  private onLeave(conn: Connection, roomId: string): void {
    if (conn.roomId !== roomId) return this.sendError(conn, "NOT_IN_ROOM", `Connection không ở phòng "${roomId}"`, "room:leave");
    this.removeFromRoom(conn);
    log.info("room leave", { connectionId: conn.id, roomId });
    this.send(conn, { type: "room:left", data: { roomId } });
  }

  private async onSend(
    conn: Connection,
    data: { roomId: string; clientMessageId: string; content: { body: string }; imageId: string | null },
  ): Promise<void> {
    const { clientMessageId } = data;
    // Không tin roomId từ client: connection phải thực sự đang ở đúng phòng đó
    if (!conn.roomId || conn.roomId !== data.roomId || !conn.displayName) {
      log.warn("message:send bị từ chối: chưa join phòng", { connectionId: conn.id, claimed: data.roomId, actual: conn.roomId });
      return this.ackError(conn, clientMessageId, "NOT_IN_ROOM", `Connection chưa tham gia phòng "${data.roomId}"`);
    }

    const result: SendResult = await saveMessage(this.deps, {
      roomId: conn.roomId,
      displayName: conn.displayName,
      clientMessageId,
      body: data.content.body,
      imageId: data.imageId,
    });

    if (!result.ok) return this.ackError(conn, clientMessageId, result.code, result.message);

    // Tới đây transaction đã commit: an toàn để báo người gửi và phát cho phòng
    if (this.deps.config.faults.has("drop-ack") && !result.duplicate && !this.droppedAcks.has(clientMessageId)) {
      this.droppedAcks.add(clientMessageId);
      log.warn("FAULT_INJECTION drop-ack: tin đã lưu nhưng không gửi ack", { clientMessageId, id: result.message.id });
    } else {
      this.send(conn, { type: "ack", data: { clientMessageId, status: "ok", duplicate: result.duplicate, message: result.message } });
    }
    if (result.duplicate) {
      log.info("message duplicate (không phát lại)", { connectionId: conn.id, id: result.message.id, clientMessageId });
      return;
    }
    log.info("message saved", { connectionId: conn.id, roomId: conn.roomId, id: result.message.id });
    this.broadcast(result.message.roomId, { type: "message:new", data: { message: result.message } }, conn.id);
  }

  /** Phát tới mọi connection đang ở phòng, trừ connection gửi (đã có bản ghi qua ack). */
  private broadcast(roomId: string, frame: ServerFrame, exceptId: string): void {
    const members = this.rooms.get(roomId);
    if (!members) return;
    const payload = JSON.stringify(frame);
    for (const id of members) {
      if (id === exceptId) continue;
      const conn = this.connections.get(id);
      if (conn && conn.roomId === roomId && conn.socket.readyState === WebSocket.OPEN) conn.socket.send(payload);
    }
  }

  private removeFromRoom(conn: Connection): void {
    if (!conn.roomId) return;
    const members = this.rooms.get(conn.roomId);
    members?.delete(conn.id);
    if (members && members.size === 0) this.rooms.delete(conn.roomId);
    conn.roomId = null;
  }

  private send(conn: Connection, frame: ServerFrame): void {
    if (conn.socket.readyState === WebSocket.OPEN) conn.socket.send(JSON.stringify(frame));
  }

  private ackError(conn: Connection, clientMessageId: string, code: WsErrorCode, message: string): void {
    this.send(conn, { type: "ack", data: { clientMessageId, status: "error", error: { code, message } } });
  }

  private sendError(conn: Connection, code: WsErrorCode, message: string, requestType: string | null): void {
    this.send(conn, { type: "error", data: { code, message, requestType } });
  }
}
