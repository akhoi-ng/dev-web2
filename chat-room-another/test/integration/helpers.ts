import { execFileSync } from 'node:child_process';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import type { PrismaClient } from '@prisma/client';
import sharp from 'sharp';
import { WebSocket } from 'ws';
import type { Attachment, ServerWsEvent, UserProfile } from '../../src/types/chat.ts';
import { startServer, type RunningServer } from '../../server/bootstrap.ts';
import { ROOT_DIR, loadEnvFile, readConfig, type Config } from '../../server/config.ts';
import { SEED_PROFILES, seedProfilesAndRooms } from '../../server/seed.ts';

loadEnvFile();

export const TEST_DATABASE_URL =
  process.env.TEST_DATABASE_URL ?? 'postgresql://songchat:songchat@localhost:55434/songchat_test?schema=songchat';

let migrated = false;

/** Migrate database test (idempotent), xóa sạch dữ liệu, seed hồ sơ + phòng. Cần `npm run db:local`. */
export async function resetTestDb(prisma: PrismaClient): Promise<void> {
  if (!migrated) {
    execFileSync(process.execPath, [path.join(ROOT_DIR, 'node_modules', 'prisma', 'build', 'index.js'), 'migrate', 'deploy'], {
      cwd: ROOT_DIR,
      env: { ...process.env, DATABASE_URL: TEST_DATABASE_URL },
      stdio: 'pipe',
    });
    migrated = true;
  }
  await prisma.$executeRawUnsafe('TRUNCATE "reactions", "attachments", "messages", "room_members", "rooms", "profiles" RESTART IDENTITY CASCADE');
  await seedProfilesAndRooms(prisma);
}

export async function testConfig(overrides: Partial<Config> = {}): Promise<Config> {
  const uploadDir = await fs.mkdtemp(path.join(os.tmpdir(), 'songchat-uploads-'));
  const base = readConfig({ ...process.env, NODE_ENV: 'test', DATABASE_URL: TEST_DATABASE_URL, FAULT_INJECTION: '', CLEANUP_INTERVAL_MS: '0' }, []);
  return { ...base, uploadDir, ...overrides, faults: new Set() };
}

export const startTestServer = (config: Config) => startServer(config, { port: 0, ui: 'none' });

export const PROFILE = Object.fromEntries(SEED_PROFILES.map((p) => [p.id, p])) as Record<string, UserProfile>;
export const LAN = PROFILE['user-lan-phuong']!;
export const MINH = PROFILE['user-minh-anh']!;
export const BAO = PROFILE['user-quoc-bao']!;
export const VY = PROFILE['user-thao-vy']!;
export const GROUP = 'room-design-team';
export const DM_MINH = 'room-minh-anh';

type Frame<T extends ServerWsEvent['type']> = Extract<ServerWsEvent, { type: T }>;

/** Client WebSocket thô: gom frame, chờ frame theo điều kiện. */
export class TestClient {
  readonly frames: ServerWsEvent[] = [];
  connectionId = '';
  closeCode: number | null = null;
  private waiters: { pred: (f: ServerWsEvent) => boolean; resolve: (f: ServerWsEvent) => void }[] = [];
  private consumed = new Set<ServerWsEvent>();

  private constructor(readonly ws: WebSocket) {
    ws.on('message', (raw) => {
      const frame = JSON.parse(raw.toString()) as ServerWsEvent;
      this.frames.push(frame);
      this.waiters = this.waiters.filter((w) => {
        if (!w.pred(frame)) return true;
        w.resolve(frame);
        return false;
      });
    });
    ws.on('close', (code) => {
      this.closeCode = code;
    });
    ws.on('error', () => {});
  }

  static async connect(server: RunningServer, headers: Record<string, string> = {}): Promise<TestClient> {
    const ws = new WebSocket(`${server.url.replace('http', 'ws')}/ws`, { headers });
    const client = new TestClient(ws);
    const failed = new Promise<never>((_, reject) => ws.once('error', reject));
    const hello = await Promise.race([client.next('hello'), failed]);
    client.connectionId = hello.data.connectionId;
    return client;
  }

  /** connect + user:join (+ room:join nếu có) */
  static async as(server: RunningServer, user: UserProfile, roomId?: string, deviceKey = `dev-${user.id}-${'k'.repeat(32)}`): Promise<TestClient> {
    const c = await TestClient.connect(server);
    c.send({ type: 'user:join', data: { user, deviceKey } });
    await c.next('presence:updated');
    if (roomId) await c.join(roomId);
    return c;
  }

  send(frame: unknown): void {
    this.ws.send(typeof frame === 'string' ? frame : JSON.stringify(frame));
  }

  next<T extends ServerWsEvent['type']>(type: T, pred: (f: Frame<T>) => boolean = () => true, timeoutMs = 3000): Promise<Frame<T>> {
    const match = (f: ServerWsEvent) => f.type === type && pred(f as Frame<T>) && !this.consumed.has(f);
    const found = this.frames.find(match);
    if (found) {
      this.consumed.add(found);
      return Promise.resolve(found as Frame<T>);
    }
    return new Promise((resolve, reject) => {
      const waiter = {
        pred: match,
        resolve: (f: ServerWsEvent) => {
          clearTimeout(timer);
          this.consumed.add(f);
          resolve(f as Frame<T>);
        },
      };
      const timer = setTimeout(() => {
        this.waiters = this.waiters.filter((w) => w !== waiter);
        reject(new Error(`Hết ${timeoutMs}ms chờ frame ${type}`));
      }, timeoutMs);
      this.waiters.push(waiter);
    });
  }

  of<T extends ServerWsEvent['type']>(type: T): Frame<T>[] {
    return this.frames.filter((f) => f.type === type) as Frame<T>[];
  }

  async join(roomId: string): Promise<void> {
    this.send({ type: 'room:join', data: { roomId } });
    await this.next('room:joined', (f) => f.data.roomId === roomId);
  }

  sendMessage(roomId: string, body: string, opts: { clientMessageId?: string; attachments?: { id: string; caption?: string }[]; replyToId?: number | null } = {}): string {
    const clientMessageId = opts.clientMessageId ?? crypto.randomUUID();
    this.send({
      type: 'message:send',
      data: { roomId, clientMessageId, content: { format: 'html', version: 1, body }, attachments: opts.attachments ?? [], replyToId: opts.replyToId ?? null },
    });
    return clientMessageId;
  }

  async ack(clientMessageId: string, timeoutMs = 3000) {
    return (await this.next('ack', (f) => f.data.clientMessageId === clientMessageId, timeoutMs)).data;
  }

  /** Gửi và chờ ack thành công, trả về id */
  async post(roomId: string, body: string, opts: Parameters<TestClient['sendMessage']>[2] = {}): Promise<number> {
    const ack = await this.ack(this.sendMessage(roomId, body, opts));
    if (ack.status !== 'ok') throw new Error(`ack lỗi: ${ack.error.code} ${ack.error.message}`);
    return ack.message.id;
  }

  close(): Promise<void> {
    if (this.ws.readyState === WebSocket.CLOSED) return Promise.resolve();
    return new Promise((resolve) => {
      this.ws.once('close', () => resolve());
      this.ws.close();
    });
  }
}

export const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

export async function makeImage(format: 'png' | 'jpeg' | 'webp' | 'gif', w = 64, h = 48): Promise<Buffer> {
  return sharp({ create: { width: w, height: h, channels: 3, background: { r: 30, g: 120, b: 200 } } })
    .toFormat(format)
    .toBuffer();
}

export async function upload(server: RunningServer, bytes: Buffer, filename: string, type = 'application/octet-stream') {
  const form = new FormData();
  form.append('file', new Blob([new Uint8Array(bytes)], { type }), filename);
  const res = await fetch(`${server.url}/api/uploads`, { method: 'POST', body: form });
  return { status: res.status, body: (await res.json()) as { attachment?: Attachment; error?: { code: string; message: string } } };
}

export async function uploadOk(server: RunningServer, bytes: Buffer, filename: string): Promise<Attachment> {
  const r = await upload(server, bytes, filename);
  if (!r.body.attachment) throw new Error(`upload lỗi ${r.status} ${JSON.stringify(r.body)}`);
  return r.body.attachment;
}
