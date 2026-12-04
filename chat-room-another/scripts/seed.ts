/**
 * Tạo hồ sơ, phòng và tin nhắn mẫu (idempotent).
 *   npm run db:seed
 */
import { PrismaClient } from '@prisma/client';
import { loadEnvFile, readConfig } from '../server/config.ts';
import { seedDatabase } from '../server/seed.ts';
import { LocalStorage } from '../server/storage.ts';

loadEnvFile();
const config = readConfig();
const prisma = new PrismaClient({ datasourceUrl: config.databaseUrl });
const storage = new LocalStorage(config.uploadDir);
await storage.init();
try {
  const { createdMessages } = await seedDatabase(prisma, storage);
  const rooms = await prisma.room.findMany({ orderBy: { createdAt: 'asc' } });
  console.log(`Phòng: ${rooms.map((r) => r.title).join(', ')}`);
  console.log(`Tin mẫu mới tạo: ${createdMessages}`);
} finally {
  await prisma.$disconnect();
}
