/**
 * Tạo các phòng có sẵn (# Chung, # Web). Chạy lại nhiều lần an toàn.
 *   npm run db:seed
 */
import { PrismaClient } from "@prisma/client";
import { loadEnvFile, readConfig } from "../src/config.js";
import { seedRooms } from "../src/seed.js";

loadEnvFile();
const config = readConfig();
const prisma = new PrismaClient({ datasourceUrl: config.databaseUrl });
try {
  await seedRooms(prisma);
  const rooms = await prisma.room.findMany({ orderBy: { createdAt: "asc" } });
  console.log("Phòng hiện có:", rooms.map((r) => `#${r.name} (${r.id})`).join(", "));
} finally {
  await prisma.$disconnect();
}
