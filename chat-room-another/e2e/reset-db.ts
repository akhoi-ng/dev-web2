/** Chạy bởi global-setup: xóa sạch database test rồi seed dữ liệu mẫu đầy đủ. */
import fs from 'node:fs/promises';
import { PrismaClient } from '@prisma/client';
import { readConfig } from '../server/config.ts';
import { seedDatabase } from '../server/seed.ts';
import { LocalStorage } from '../server/storage.ts';

const config = readConfig(process.env, []);
const prisma = new PrismaClient({ datasourceUrl: config.databaseUrl });
try {
  await prisma.$executeRawUnsafe('TRUNCATE "reactions", "attachments", "messages", "room_members", "rooms", "profiles" RESTART IDENTITY CASCADE');
  await fs.rm(config.uploadDir, { recursive: true, force: true });
  const storage = new LocalStorage(config.uploadDir);
  await storage.init();
  await seedDatabase(prisma, storage);
} finally {
  await prisma.$disconnect();
}
