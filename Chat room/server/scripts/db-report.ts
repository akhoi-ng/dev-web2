/**
 * Bằng chứng đối chiếu giao diện <-> database <-> kho file:
 *   npm run db:report              10 tin mới nhất mỗi phòng + toàn bộ ảnh + kiểm tra file tồn tại
 *   npm run db:report -- --all     mọi tin nhắn
 */
import { PrismaClient } from "@prisma/client";
import { loadEnvFile, readConfig } from "../src/config.js";
import { LocalStorage } from "../src/storage/local.js";

loadEnvFile();
const config = readConfig();
const prisma = new PrismaClient({ datasourceUrl: config.databaseUrl });
const storage = new LocalStorage(config.uploadDir);
const all = process.argv.includes("--all");

const short = (s: string, n = 60) => (s.length > n ? `${s.slice(0, n - 1)}…` : s);

try {
  const rooms = await prisma.room.findMany({ orderBy: { createdAt: "asc" }, include: { _count: { select: { messages: true } } } });
  for (const room of rooms) {
    console.log(`\n=== #${room.name} (room_id=${room.id}) - ${room._count.messages} tin ===`);
    const rows = await prisma.message.findMany({
      where: { roomId: room.id },
      orderBy: { id: "desc" },
      ...(all ? {} : { take: 10 }),
      include: { image: true },
    });
    console.table(
      rows.reverse().map((m) => ({
        id: m.id,
        client_message_id: m.clientMessageId.slice(0, 8),
        display_name: m.displayName,
        format: `${m.contentFormat}@${m.contentVersion}`,
        body: short(m.contentBody),
        image: m.image ? m.image.storageKey : "",
        created_at: m.createdAt.toISOString(),
      })),
    );
  }

  const dupCheck = await prisma.$queryRaw<{ n: bigint }[]>`
    SELECT count(*) AS n FROM (SELECT client_message_id FROM messages GROUP BY client_message_id HAVING count(*) > 1) d`;
  console.log(`\nclient_message_id trùng: ${dupCheck[0]?.n ?? 0n} (phải là 0 nhờ UNIQUE)`);

  const images = await prisma.image.findMany({ orderBy: { createdAt: "asc" }, include: { message: { select: { id: true, roomId: true } } } });
  console.log(`\n=== images (${images.length}) - kho: ${storage.root} ===`);
  console.table(
    await Promise.all(
      images.map(async (img) => ({
        id: img.id.slice(0, 8),
        status: img.status,
        message: img.message ? `#${img.message.id} (${img.message.roomId})` : "",
        storage_key: img.storageKey,
        size: `${img.width}x${img.height} ${img.mimeType} ${img.byteSize}B`,
        file_exists: (await storage.exists(img.storageKey)) ? "yes" : "MISSING",
        created_at: img.createdAt.toISOString(),
      })),
    ),
  );

  const files = await storage.list();
  const known = new Set(images.map((i) => i.storageKey));
  const orphans = files.filter((f) => !known.has(f.key));
  console.log(`File trong kho: ${files.length}. File không có bản ghi DB: ${orphans.length}`);
  for (const f of orphans) console.log(`  - ${f.key}`);
} finally {
  await prisma.$disconnect();
}
