/**
 * Chạy tay job dọn ảnh chưa gắn tin nhắn:
 *   npm run cleanup                      dùng UNATTACHED_TTL_MINUTES trong .env
 *   npm run cleanup -- --ttl-minutes=0   xóa ngay mọi ảnh 'unattached' (để demo)
 */
import { PrismaClient } from "@prisma/client";
import { loadEnvFile, readConfig } from "../src/config.js";
import { cleanupUnattachedImages } from "../src/images/service.js";
import { LocalStorage } from "../src/storage/local.js";

loadEnvFile();
const config = readConfig();
const arg = process.argv.find((a) => a.startsWith("--ttl-minutes="));
const ttlMs = arg ? Number(arg.split("=")[1]) * 60_000 : config.unattachedTtlMs;
if (!Number.isFinite(ttlMs) || ttlMs < 0) {
  console.error("--ttl-minutes phải là số >= 0");
  process.exit(1);
}

const prisma = new PrismaClient({ datasourceUrl: config.databaseUrl });
const storage = new LocalStorage(config.uploadDir);
try {
  const before = await prisma.image.groupBy({ by: ["status"], _count: true });
  console.log("Trước khi dọn:", Object.fromEntries(before.map((r) => [r.status, r._count])));
  const result = await cleanupUnattachedImages({ prisma, storage }, ttlMs);
  console.log(`Ảnh 'unattached' cũ hơn ${ttlMs / 60_000} phút:`, result);
  const after = await prisma.image.groupBy({ by: ["status"], _count: true });
  console.log("Sau khi dọn:", Object.fromEntries(after.map((r) => [r.status, r._count])));
} finally {
  await prisma.$disconnect();
}
