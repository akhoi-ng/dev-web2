import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { z } from 'zod';

/** Thư mục gốc của project (chứa package.json). */
export const ROOT_DIR = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

/** Đọc .env ở thư mục gốc nếu có. Biến đã có trong môi trường được giữ nguyên. */
export function loadEnvFile(file = path.join(ROOT_DIR, '.env')): void {
  try {
    process.loadEnvFile(file);
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code !== 'ENOENT') throw err;
  }
}

export const FAULTS = ['message-insert', 'drop-ack'] as const;
export type Fault = (typeof FAULTS)[number];

const int = (def: number, min = 0) =>
  z
    .string()
    .optional()
    .transform((v) => (v === undefined || v.trim() === '' ? def : Number(v)))
    .pipe(z.number().int().min(min));

const list = (def: string[]) =>
  z
    .string()
    .optional()
    .transform((v) =>
      v === undefined || v.trim() === ''
        ? def
        : v
            .split(',')
            .map((s) => s.trim())
            .filter(Boolean),
    );

const EnvSchema = z.object({
  NODE_ENV: z.enum(['development', 'production', 'test']).default('development'),
  PORT: int(3000),
  DATABASE_URL: z.string().min(1, 'Thiếu DATABASE_URL (xem .env.example)'),
  ALLOWED_ORIGINS: list(['http://localhost:3000', 'http://127.0.0.1:3000']),
  WS_HEARTBEAT_MS: int(25_000, 1000),
  MESSAGE_MAX_BYTES: int(10 * 1024, 64),
  UPLOAD_DIR: z.string().optional(),
  IMAGE_MAX_BYTES: int(10 * 1024 * 1024, 1024),
  FILE_MAX_BYTES: int(15 * 1024 * 1024, 1024),
  IMAGE_MAX_PIXELS: int(40_000_000, 1),
  IMAGE_MAX_EDGE: int(2048, 16),
  UNATTACHED_TTL_MINUTES: int(24 * 60, 0),
  CLEANUP_INTERVAL_MS: int(10 * 60 * 1000, 0),
  FAULT_INJECTION: list([]),
});

export interface Config {
  env: 'development' | 'production' | 'test';
  /** Phục vụ bản build (dist/) thay vì Vite dev middleware */
  production: boolean;
  port: number;
  databaseUrl: string;
  allowedOrigins: string[];
  heartbeatMs: number;
  messageMaxBytes: number;
  uploadDir: string;
  imageMaxBytes: number;
  fileMaxBytes: number;
  imageMaxPixels: number;
  imageMaxEdge: number;
  unattachedTtlMs: number;
  cleanupIntervalMs: number;
  /** Lỗi giả lập đang bật; integration test bật/tắt lúc chạy */
  faults: Set<Fault>;
}

export class ConfigError extends Error {}

export function readConfig(env: NodeJS.ProcessEnv = process.env, argv: string[] = process.argv): Config {
  const parsed = EnvSchema.safeParse(env);
  if (!parsed.success) {
    const lines = parsed.error.issues.map((i) => `  - ${i.path.join('.')}: ${i.message}`);
    throw new ConfigError(`Cấu hình không hợp lệ:\n${lines.join('\n')}`);
  }
  const e = parsed.data;
  const production = argv.includes('--production') || e.NODE_ENV === 'production';
  const faults = new Set<Fault>();
  for (const f of e.FAULT_INJECTION) {
    if (!(FAULTS as readonly string[]).includes(f)) {
      throw new ConfigError(`FAULT_INJECTION không hợp lệ: "${f}". Chỉ nhận: ${FAULTS.join(', ')}`);
    }
    if (!production) faults.add(f as Fault);
  }
  return {
    env: production ? 'production' : e.NODE_ENV,
    production,
    port: e.PORT,
    databaseUrl: e.DATABASE_URL,
    allowedOrigins: e.ALLOWED_ORIGINS,
    heartbeatMs: e.WS_HEARTBEAT_MS,
    messageMaxBytes: e.MESSAGE_MAX_BYTES,
    uploadDir: path.resolve(ROOT_DIR, e.UPLOAD_DIR ?? path.join('data', 'uploads')),
    imageMaxBytes: e.IMAGE_MAX_BYTES,
    fileMaxBytes: e.FILE_MAX_BYTES,
    imageMaxPixels: e.IMAGE_MAX_PIXELS,
    imageMaxEdge: e.IMAGE_MAX_EDGE,
    unattachedTtlMs: e.UNATTACHED_TTL_MINUTES * 60_000,
    cleanupIntervalMs: e.CLEANUP_INTERVAL_MS,
    faults,
  };
}
