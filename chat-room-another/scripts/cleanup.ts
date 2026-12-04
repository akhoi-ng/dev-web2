/**
 * Chạy tay job dọn tệp chưa gắn tin:
 *   npm run cleanup                      dùng UNATTACHED_TTL_MINUTES
 *   npm run cleanup -- --ttl-minutes=0   dọn ngay mọi tệp 'unattached' (để demo)
 */
import { PrismaClient } from '@prisma/client';
import { loadEnvFile, readConfig } from '../server/config.ts';
import { LocalStorage } from '../server/storage.ts';
import { cleanupUnattached } from '../server/uploads.ts';

loadEnvFile();
const config = readConfig();
const arg = process.argv.find((a) => a.startsWith('--ttl-minutes='));
const ttlMs = arg ? Number(arg.split('=')[1]) * 60_000 : config.unattachedTtlMs;
if (!Number.isFinite(ttlMs) || ttlMs < 0) {
  console.error('--ttl-minutes phải là số >= 0');
  process.exit(1);
}
const prisma = new PrismaClient({ datasourceUrl: config.databaseUrl });
try {
  const count = async () => Object.fromEntries((await prisma.attachment.groupBy({ by: ['status'], _count: true })).map((r) => [r.status, r._count]));
  console.log('Trước khi dọn:', await count());
  console.log(`Tệp 'unattached' cũ hơn ${ttlMs / 60_000} phút:`, await cleanupUnattached({ prisma, storage: new LocalStorage(config.uploadDir) }, ttlMs));
  console.log('Sau khi dọn:', await count());
} finally {
  await prisma.$disconnect();
}
