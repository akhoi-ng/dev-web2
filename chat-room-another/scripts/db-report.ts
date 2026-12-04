/**
 * Bằng chứng đối chiếu giao diện <-> database <-> kho tệp:
 *   npm run db:report           10 tin mới nhất mỗi phòng + bảng attachments + kiểm tra tệp tồn tại
 *   npm run db:report -- --all  mọi tin
 */
import { PrismaClient } from '@prisma/client';
import { loadEnvFile, readConfig } from '../server/config.ts';
import { LocalStorage } from '../server/storage.ts';

loadEnvFile();
const config = readConfig();
const prisma = new PrismaClient({ datasourceUrl: config.databaseUrl });
const storage = new LocalStorage(config.uploadDir);
const all = process.argv.includes('--all');
const short = (s: string, n = 56) => (s.length > n ? `${s.slice(0, n - 1)}…` : s);

try {
  const rooms = await prisma.room.findMany({ orderBy: { createdAt: 'asc' }, include: { _count: { select: { messages: true } } } });
  for (const room of rooms) {
    console.log(`\n=== ${room.title} (room_id=${room.id}, ${room.seeded ? 'tạo sẵn' : 'tạo mới'}) - ${room._count.messages} tin ===`);
    const rows = await prisma.message.findMany({
      where: { roomId: room.id },
      orderBy: { id: 'desc' },
      ...(all ? {} : { take: 10 }),
      include: { attachments: true, _count: { select: { reactions: true } } },
    });
    console.table(
      rows.reverse().map((m) => ({
        id: m.id,
        client_message_id: m.clientMessageId.slice(0, 8),
        sender: m.senderName,
        format: `${m.contentFormat}@${m.contentVersion}`,
        body: m.deletedAt ? '(đã thu hồi)' : short(m.contentBody),
        attachments: m.attachments.map((a) => `${a.kind}:${a.storageKey}`).join(' '),
        reactions: m._count.reactions,
        created_at: m.createdAt.toISOString(),
      })),
    );
  }

  const dup = await prisma.$queryRaw<{ n: bigint }[]>`
    SELECT count(*) AS n FROM (SELECT client_message_id FROM messages GROUP BY client_message_id HAVING count(*) > 1) d`;
  console.log(`\nclient_message_id trùng: ${dup[0]?.n ?? 0n} (phải là 0 nhờ UNIQUE)`);
  const multiImage = await prisma.$queryRaw<{ n: bigint }[]>`
    SELECT count(*) AS n FROM (SELECT message_id FROM attachments WHERE kind = 'image' AND message_id IS NOT NULL GROUP BY message_id HAVING count(*) > 1) d`;
  console.log(`Tin có hơn 1 ảnh: ${multiImage[0]?.n ?? 0n} (phải là 0)`);

  const atts = await prisma.attachment.findMany({ orderBy: { createdAt: 'asc' } });
  console.log(`\n=== attachments (${atts.length}) - kho: ${storage.root} ===`);
  console.table(
    await Promise.all(
      atts.map(async (a) => ({
        id: a.id.slice(0, 8),
        kind: a.kind,
        status: a.status,
        message_id: a.messageId ?? '',
        name: short(a.originalName, 30),
        storage_key: a.storageKey,
        mime: a.mimeType.split(';')[0],
        bytes: a.byteSize,
        file_exists: (await storage.exists(a.storageKey)) ? 'yes' : 'MISSING',
      })),
    ),
  );
  const files = await storage.list();
  const known = new Set(atts.map((a) => a.storageKey));
  const orphans = files.filter((f) => !known.has(f.key));
  console.log(`Tệp trong kho: ${files.length}. Tệp không có bản ghi DB: ${orphans.length}`);
  for (const f of orphans) console.log(`  - ${f.key}`);
} finally {
  await prisma.$disconnect();
}
