import { execFileSync } from "node:child_process";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { PrismaClient } from "@prisma/client";
import sharp from "sharp";
import { WebSocket } from "ws";
import { startServer, type RunningServer } from "../../src/bootstrap.js";
import { SERVER_ROOT, loadEnvFile, readConfig, type Config } from "../../src/config.js";
import { seedRooms } from "../../src/seed.js";
import type { ServerFrame } from "../../src/ws/protocol.js";

loadEnvFile();

export const TEST_DATABASE_URL =
  process.env.TEST_DATABASE_URL ?? "postgresql://chat:chat@localhost:55433/chat_test?schema=chat";

let migrated = false;

/** Áp migration lên database test (idempotent) và xóa sạch dữ liệu. Cần `npm run db:local` đang chạy. */
export async function resetTestDb(prisma: PrismaClient): Promise<void> {
  if (!migrated) {
    const prismaBin = path.join(SERVER_ROOT, "node_modules", "prisma", "build", "index.js");
    execFileSync(process.execPath, [prismaBin, "migrate", "deploy"], {
      cwd: SERVER_ROOT,
      env: { ...process.env, DATABASE_URL: TEST_DATABASE_URL },
      stdio: "pipe",
    });
    migrated = true;
  }
  await prisma.$executeRawUnsafe('TRUNCATE "messages", "images" RESTART IDENTITY CASCADE');
  await seedRooms(prisma);
}

export async function testConfig(overrides: Partial<Config> = {}): Promise<Config> {
  const uploadDir = await fs.mkdtemp(path.join(os.tmpdir(), "chat-uploads-"));
  const base = readConfig({ ...process.env, NODE_ENV: "test", DATABASE_URL: TEST_DATABASE_URL, FAULT_INJECTION: "", CLEANUP_INTERVAL_MS: "0" });
  // webDistDir: null -> test không phụ thuộc việc web/ đã build hay chưa (không có SPA fallback)
  return { ...base, uploadDir, webDistDir: null, ...overrides, faults: new Set() };
}

export async function startTestServer(config: Config): Promise<RunningServer> {
  return startServer(config, { port: 0 });
}

/** Client WebSocket thô cho test: gom mọi frame nhận được, chờ frame theo điều kiện. */
export class TestClient {
  readonly frames: ServerFrame[] = [];
  connectionId = "";
  closeCode: number | null = null;
  private waiters: { pred: (f: ServerFrame) => boolean; resolve: (f: ServerFrame) => void }[] = [];

  private constructor(readonly ws: WebSocket) {
    ws.on("message", (raw) => {
      const frame = JSON.parse(raw.toString()) as ServerFrame;
      this.frames.push(frame);
      this.waiters = this.waiters.filter((w) => {
        if (!w.pred(frame)) return true;
        w.resolve(frame);
        return false;
      });
    });
    ws.on("close", (code) => {
      this.closeCode = code;
    });
    ws.on("error", () => {});
  }

  static async connect(server: RunningServer, headers: Record<string, string> = {}): Promise<TestClient> {
    const ws = new WebSocket(`${server.url.replace("http", "ws")}/ws`, { headers });
    const client = new TestClient(ws);
    const failed = new Promise<never>((_, reject) => ws.once("error", reject));
    const hello = await Promise.race([client.next((f) => f.type === "hello"), failed]);
    if (hello.type === "hello") client.connectionId = hello.data.connectionId;
    return client;
  }

  send(frame: unknown): void {
    this.ws.send(typeof frame === "string" ? frame : JSON.stringify(frame));
  }

  /** Frame đầu tiên (đã nhận hoặc sắp nhận) thỏa điều kiện và chưa được lấy. */
  next(pred: (f: ServerFrame) => boolean, timeoutMs = 3000): Promise<ServerFrame> {
    const found = this.frames.find((f) => pred(f) && !this.consumed.has(f));
    if (found) {
      this.consumed.add(found);
      return Promise.resolve(found);
    }
    return new Promise((resolve, reject) => {
      const waiter = {
        pred: (f: ServerFrame) => pred(f) && !this.consumed.has(f),
        resolve: (f: ServerFrame) => {
          clearTimeout(timer);
          this.consumed.add(f);
          resolve(f);
        },
      };
      // Hết hạn thì gỡ waiter, để frame tới sau không bị một waiter đã bỏ cuộc "nuốt" mất
      const timer = setTimeout(() => {
        this.waiters = this.waiters.filter((w) => w !== waiter);
        reject(new Error(`Hết ${timeoutMs}ms chờ frame`));
      }, timeoutMs);
      this.waiters.push(waiter);
    });
  }
  private consumed = new Set<ServerFrame>();

  async join(roomId: string, displayName = "Tester"): Promise<void> {
    this.send({ type: "room:join", data: { roomId, displayName } });
    await this.next((f) => f.type === "room:joined" && f.data.roomId === roomId);
  }

  async leave(roomId: string): Promise<void> {
    this.send({ type: "room:leave", data: { roomId } });
    await this.next((f) => f.type === "room:left" && f.data.roomId === roomId);
  }

  sendMessage(roomId: string, body: string, opts: { clientMessageId?: string; imageId?: string | null } = {}): string {
    const clientMessageId = opts.clientMessageId ?? crypto.randomUUID();
    this.send({
      type: "message:send",
      data: { roomId, clientMessageId, content: { format: "html", version: 1, body }, imageId: opts.imageId ?? null },
    });
    return clientMessageId;
  }

  async ack(clientMessageId: string, timeoutMs = 3000) {
    const f = await this.next((x) => x.type === "ack" && x.data.clientMessageId === clientMessageId, timeoutMs);
    if (f.type !== "ack") throw new Error("unreachable");
    return f.data;
  }

  messagesNew(): Extract<ServerFrame, { type: "message:new" }>["data"]["message"][] {
    return this.frames.flatMap((f) => (f.type === "message:new" ? [f.data.message] : []));
  }

  close(): Promise<void> {
    if (this.ws.readyState === WebSocket.CLOSED) return Promise.resolve();
    return new Promise((resolve) => {
      this.ws.once("close", () => resolve());
      this.ws.close();
    });
  }
}

export const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

export async function makeImage(format: "png" | "jpeg" | "webp", w = 64, h = 48): Promise<Buffer> {
  return sharp({ create: { width: w, height: h, channels: 3, background: { r: 30, g: 120, b: 200 } } })
    .toFormat(format)
    .toBuffer();
}

export async function upload(server: RunningServer, bytes: Buffer, filename = "photo.png", type = "image/png") {
  const form = new FormData();
  form.append("image", new Blob([new Uint8Array(bytes)], { type }), filename);
  const res = await fetch(`${server.url}/api/images`, { method: "POST", body: form });
  return { status: res.status, body: (await res.json()) as { image?: { id: string; url: string; width: number; height: number; mimeType: string }; error?: { code: string } } };
}
