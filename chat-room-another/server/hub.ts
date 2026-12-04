import { createHash, randomUUID } from 'node:crypto';
import type { IncomingMessage, Server } from 'node:http';
import type { Duplex } from 'node:stream';
import type { PrismaClient } from '@prisma/client';
import { WebSocket, WebSocketServer, type RawData } from 'ws';
import type { ServerWsEvent, UserProfile, WsErrorCode } from '../src/types/chat.ts';
import type { Config } from './config.ts';
import { profileDto } from './dto.ts';
import { WsError } from './errors.ts';
import { log } from './log.ts';
import { deleteMessage, saveMessage, toggleReaction } from './messages.ts';
import { ClientFrame } from './protocol.ts';
import { createRoom, DEFAULT_AVATAR, listDirectory } from './rooms.ts';
import type { LocalStorage } from './storage.ts';

export const WS_PATH = '/ws';
export const WS_MAX_PAYLOAD = 64 * 1024;

interface Connection {
  id: string;
  socket: WebSocket;
  profile: UserProfile | null;
  deviceHash: string | null;
  roomId: string | null;
  alive: boolean;
  queue: Promise<void>;
}

export interface HubSnapshot {
  connections: { id: string; profileId: string | null; roomId: string | null }[];
  rooms: Record<string, string[]>;
}

/**
 * Connection và membership nằm TRONG BỘ NHỚ (đúng với một instance server):
 *   connections: connectionId -> { socket, profile, roomId }
 *   rooms:       roomId -> Set<connectionId>
 * Mỗi connection ở tối đa một phòng (phòng đang mở trên tab). Disconnect -> dọn cả hai map.
 *
 * Phạm vi phát:
 *   - Nội dung phòng (message:new, message:reacted, message:deleted, typing:changed): CHỈ connection
 *     đang ở phòng đó.
 *   - Metadata không chứa nội dung (room:activity, room:created, presence:updated): mọi connection.
 */
export class ChatHub {
  private readonly wss: WebSocketServer;
  private readonly connections = new Map<string, Connection>();
  private readonly rooms = new Map<string, Set<string>>();
  private heartbeat: NodeJS.Timeout | null = null;
  private readonly droppedAcks = new Set<string>();

  constructor(private readonly deps: { prisma: PrismaClient; storage: LocalStorage; config: Config }) {
    this.wss = new WebSocketServer({ noServer: true, maxPayload: WS_MAX_PAYLOAD });
    this.wss.on('connection', (socket, req) => this.onConnection(socket, req));
  }

  attach(server: Server): void {
    server.on('upgrade', (req: IncomingMessage, socket: Duplex, head: Buffer) => {
      const url = new URL(req.url ?? '/', 'http://localhost');
      // Các đường dẫn khác (ví dụ HMR của Vite) không thuộc hub
      if (url.pathname !== WS_PATH) return;
      // Chống Cross-Site WebSocket Hijacking: browser luôn gửi Origin
      const origin = req.headers.origin;
      if (origin && !this.deps.config.allowedOrigins.includes(origin)) {
        log.warn('ws origin bị từ chối', { origin });
        socket.write('HTTP/1.1 403 Forbidden\r\nConnection: close\r\n\r\n');
        socket.destroy();
        return;
      }
      this.wss.handleUpgrade(req, socket, head, (ws) => this.wss.emit('connection', ws, req));
    });

    this.heartbeat = setInterval(() => {
      for (const conn of this.connections.values()) {
        if (!conn.alive) {
          conn.socket.terminate();
          continue;
        }
        conn.alive = false;
        conn.socket.ping();
      }
    }, this.deps.config.heartbeatMs);
    this.heartbeat.unref();
  }

  onlineUserIds(): string[] {
    const ids = new Set<string>();
    for (const c of this.connections.values()) if (c.profile) ids.add(c.profile.id);
    return [...ids];
  }

  snapshot(): HubSnapshot {
    const rooms: Record<string, string[]> = {};
    for (const [roomId, ids] of this.rooms) rooms[roomId] = [...ids];
    return {
      connections: [...this.connections.values()].map((c) => ({ id: c.id, profileId: c.profile?.id ?? null, roomId: c.roomId })),
      rooms,
    };
  }

  async close(): Promise<void> {
    if (this.heartbeat) clearInterval(this.heartbeat);
    for (const conn of this.connections.values()) conn.socket.terminate();
    await new Promise<void>((resolve) => this.wss.close(() => resolve()));
  }

  private onConnection(socket: WebSocket, req: IncomingMessage): void {
    const conn: Connection = {
      id: `c-${randomUUID().slice(0, 8)}`,
      socket,
      profile: null,
      deviceHash: null,
      roomId: null,
      alive: true,
      queue: Promise.resolve(),
    };
    this.connections.set(conn.id, conn);
    log.info('ws connect', { connectionId: conn.id, origin: req.headers.origin ?? null });

    socket.on('pong', () => {
      conn.alive = true;
    });
    socket.on('message', (raw: RawData, isBinary: boolean) => {
      // Frame của một connection xử lý tuần tự: room:join xong mới tới message:send ngay sau đó
      conn.queue = conn.queue
        .then(() => this.onFrame(conn, raw, isBinary))
        .catch((err) => log.error('ws xử lý frame lỗi', err, { connectionId: conn.id }));
    });
    socket.on('close', (code) => {
      this.leaveRoom(conn);
      this.connections.delete(conn.id);
      log.info('ws disconnect', { connectionId: conn.id, code });
      if (conn.profile) void this.broadcastPresence();
    });
    socket.on('error', (err) => log.warn('ws socket error', { connectionId: conn.id, error: err.message }));

    this.send(conn, { type: 'hello', data: { connectionId: conn.id } });
  }

  private async onFrame(conn: Connection, raw: RawData, isBinary: boolean): Promise<void> {
    if (isBinary) return this.sendError(conn, 'BAD_FRAME', 'Không nhận frame binary (tệp gửi qua HTTP POST /api/uploads)', null);
    let json: unknown;
    try {
      json = JSON.parse(raw.toString());
    } catch {
      return this.sendError(conn, 'BAD_FRAME', 'Frame không phải JSON', null);
    }
    const parsed = ClientFrame.safeParse(json);
    if (!parsed.success) {
      const type = typeof (json as { type?: unknown })?.type === 'string' ? (json as { type: string }).type : null;
      const detail = parsed.error.issues.map((i) => `${i.path.join('.') || 'frame'}: ${i.message}`).join('; ');
      const cmid = (json as { data?: { clientMessageId?: unknown } })?.data?.clientMessageId;
      if (type === 'message:send' && typeof cmid === 'string') return this.ackError(conn, cmid, 'BAD_FRAME', detail);
      return this.sendError(conn, 'BAD_FRAME', detail, type);
    }

    const frame = parsed.data;
    try {
      switch (frame.type) {
        case 'user:join':
          return await this.onUserJoin(conn, frame.data.user, frame.data.deviceKey);
        case 'room:join':
          return await this.onRoomJoin(conn, frame.data.roomId);
        case 'room:leave':
          if (conn.roomId !== frame.data.roomId) throw new WsError('NOT_IN_ROOM', `Connection không ở phòng "${frame.data.roomId}"`);
          this.leaveRoom(conn);
          return this.send(conn, { type: 'room:left', data: { roomId: frame.data.roomId } });
        case 'message:send':
          return await this.onSend(conn, frame.data);
        case 'message:react': {
          const profile = this.requireMember(conn, frame.data.roomId);
          const reactions = await toggleReaction(this.deps.prisma, { ...frame.data, profileId: profile.id });
          return this.broadcastRoom(frame.data.roomId, { type: 'message:reacted', data: { roomId: frame.data.roomId, messageId: frame.data.messageId, reactions } });
        }
        case 'message:delete': {
          const profile = this.requireMember(conn, frame.data.roomId);
          const { alreadyDeleted } = await deleteMessage(this.deps, {
            ...frame.data,
            senderId: profile.id,
            deviceHash: conn.deviceHash ?? '',
          });
          if (alreadyDeleted) return;
          this.broadcastRoom(frame.data.roomId, { type: 'message:deleted', data: frame.data });
          return this.broadcastAll({
            type: 'room:activity',
            data: { roomId: frame.data.roomId, kind: 'update', messageId: frame.data.messageId, senderId: profile.id, createdAt: Date.now() },
          });
        }
        case 'typing:update': {
          const profile = this.requireMember(conn, frame.data.roomId);
          return this.broadcastRoom(
            frame.data.roomId,
            { type: 'typing:changed', data: { roomId: frame.data.roomId, userId: profile.id, userName: profile.name, isTyping: frame.data.isTyping } },
            conn.id,
          );
        }
        case 'room:create': {
          if (!conn.profile) throw new WsError('NO_PROFILE', 'Cần user:join trước');
          const conversation = await createRoom(this.deps.prisma, conn.profile, frame.data);
          log.info('room created', { roomId: conversation.id, by: conn.profile.id });
          return this.broadcastAll({ type: 'room:created', data: { conversation, requestId: frame.data.requestId || null } });
        }
      }
    } catch (err) {
      if (err instanceof WsError) return this.sendError(conn, err.code, err.message, frame.type);
      log.error('xử lý frame lỗi', err, { type: frame.type });
      return this.sendError(conn, 'INTERNAL', 'Lỗi máy chủ', frame.type);
    }
  }

  private async onUserJoin(conn: Connection, user: { id: string; name: string; role: string; avatarUrl: string; accentColor: string }, deviceKey: string) {
    const profile = await this.deps.prisma.profile.upsert({
      where: { id: user.id },
      create: { id: user.id, name: user.name, role: user.role, avatarUrl: user.avatarUrl || DEFAULT_AVATAR, accentColor: user.accentColor },
      update: { name: user.name, role: user.role, ...(user.avatarUrl ? { avatarUrl: user.avatarUrl } : {}), accentColor: user.accentColor },
    });
    conn.profile = profileDto(profile);
    conn.deviceHash = createHash('sha256').update(deviceKey).digest('hex');
    log.info('user join', { connectionId: conn.id, profileId: profile.id });
    await this.broadcastPresence();
  }

  private async onRoomJoin(conn: Connection, roomId: string) {
    const room = await this.deps.prisma.room.findUnique({ where: { id: roomId }, select: { id: true } });
    if (!room) throw new WsError('ROOM_NOT_FOUND', `Phòng "${roomId}" không tồn tại`);
    if (conn.roomId && conn.roomId !== roomId) this.leaveRoom(conn);
    conn.roomId = roomId;
    let members = this.rooms.get(roomId);
    if (!members) this.rooms.set(roomId, (members = new Set()));
    members.add(conn.id);
    log.info('room join', { connectionId: conn.id, roomId });
    this.send(conn, { type: 'room:joined', data: { roomId } });
  }

  private async onSend(conn: Connection, data: Extract<ClientFrame, { type: 'message:send' }>['data']) {
    const { clientMessageId } = data;
    if (!conn.profile || !conn.deviceHash) return this.ackError(conn, clientMessageId, 'NO_PROFILE', 'Cần user:join trước khi gửi tin');
    // Không tin roomId từ client: connection phải thực sự đang ở phòng đó
    if (conn.roomId !== data.roomId) {
      log.warn('message:send bị từ chối: chưa join phòng', { connectionId: conn.id, claimed: data.roomId, actual: conn.roomId });
      return this.ackError(conn, clientMessageId, 'NOT_IN_ROOM', `Connection chưa tham gia phòng "${data.roomId}"`);
    }

    const result = await saveMessage(this.deps, {
      roomId: data.roomId,
      sender: conn.profile,
      deviceHash: conn.deviceHash,
      clientMessageId,
      body: data.content.body,
      attachments: data.attachments,
      replyToId: data.replyToId,
    });
    if (!result.ok) return this.ackError(conn, clientMessageId, result.code, result.message);

    // Transaction đã commit: báo người gửi rồi phát cho phòng
    if (this.deps.config.faults.has('drop-ack') && !result.duplicate && !this.droppedAcks.has(clientMessageId)) {
      this.droppedAcks.add(clientMessageId);
      log.warn('FAULT_INJECTION drop-ack: tin đã lưu nhưng không gửi ack', { clientMessageId, id: result.message.id });
    } else {
      this.send(conn, { type: 'ack', data: { clientMessageId, status: 'ok', duplicate: result.duplicate, message: result.message } });
    }
    if (result.duplicate) return;
    log.info('message saved', { connectionId: conn.id, roomId: data.roomId, id: result.message.id });
    this.broadcastRoom(data.roomId, { type: 'message:new', data: { message: result.message } }, conn.id);
    this.broadcastAll({
      type: 'room:activity',
      data: { roomId: data.roomId, kind: 'message', messageId: result.message.id, senderId: result.message.senderId, createdAt: result.message.createdAt },
    });
  }

  private requireMember(conn: Connection, roomId: string): UserProfile {
    if (!conn.profile) throw new WsError('NO_PROFILE', 'Cần user:join trước');
    if (conn.roomId !== roomId) throw new WsError('NOT_IN_ROOM', `Connection chưa tham gia phòng "${roomId}"`);
    return conn.profile;
  }

  private async broadcastPresence(): Promise<void> {
    const directory = await listDirectory(this.deps.prisma);
    this.broadcastAll({ type: 'presence:updated', data: { onlineUserIds: this.onlineUserIds(), directory } });
  }

  /** Chỉ các connection đang ở phòng (trừ exceptId nếu có) */
  private broadcastRoom(roomId: string, frame: ServerWsEvent, exceptId?: string): void {
    const members = this.rooms.get(roomId);
    if (!members) return;
    const payload = JSON.stringify(frame);
    for (const id of members) {
      if (id === exceptId) continue;
      const conn = this.connections.get(id);
      if (conn && conn.roomId === roomId && conn.socket.readyState === WebSocket.OPEN) conn.socket.send(payload);
    }
  }

  private broadcastAll(frame: ServerWsEvent): void {
    const payload = JSON.stringify(frame);
    for (const conn of this.connections.values()) if (conn.socket.readyState === WebSocket.OPEN) conn.socket.send(payload);
  }

  private leaveRoom(conn: Connection): void {
    if (!conn.roomId) return;
    const members = this.rooms.get(conn.roomId);
    members?.delete(conn.id);
    if (members && members.size === 0) this.rooms.delete(conn.roomId);
    conn.roomId = null;
  }

  private send(conn: Connection, frame: ServerWsEvent): void {
    if (conn.socket.readyState === WebSocket.OPEN) conn.socket.send(JSON.stringify(frame));
  }

  private ackError(conn: Connection, clientMessageId: string, code: WsErrorCode, message: string): void {
    this.send(conn, { type: 'ack', data: { clientMessageId, status: 'error', error: { code, message } } });
  }

  private sendError(conn: Connection, code: WsErrorCode, message: string, requestType: string | null): void {
    this.send(conn, { type: 'error', data: { code, message, requestType } });
  }
}
