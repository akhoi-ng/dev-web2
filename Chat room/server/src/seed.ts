import type { PrismaClient } from "@prisma/client";

/** Phòng có sẵn. Ứng dụng không có chức năng tạo/xóa phòng. */
export const SEED_ROOMS = [
  { id: "chung", name: "Chung" },
  { id: "web", name: "Web" },
] as const;

/** Idempotent: chạy lại nhiều lần không tạo trùng, không đụng tới tin nhắn. */
export async function seedRooms(prisma: PrismaClient): Promise<void> {
  for (const [i, room] of SEED_ROOMS.entries()) {
    await prisma.room.upsert({
      where: { id: room.id },
      update: { name: room.name },
      // createdAt tăng dần để GET /api/rooms trả đúng thứ tự seed
      create: { id: room.id, name: room.name, createdAt: new Date(Date.UTC(2026, 0, 1, 0, 0, i)) },
    });
  }
}
