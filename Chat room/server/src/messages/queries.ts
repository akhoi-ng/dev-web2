import type { PrismaClient } from "@prisma/client";
import { messageDto, type MessageDto } from "../dto.js";

export interface HistoryQuery {
  after?: number;
  before?: number;
  limit: number;
}

export interface HistoryPage {
  messages: MessageDto[];
  /** after: còn tin mới hơn trang này. before / không cursor: còn tin cũ hơn trang này. */
  hasMore: boolean;
}

/**
 * Lịch sử một phòng, luôn trả theo id tăng dần (thứ tự server cấp).
 *   - after=<id>  : tin có id > after (bù phần bỏ lỡ sau reconnect; client lặp tới khi hasMore=false)
 *   - before=<id> : trang cũ hơn (cuộn lên xem tin cũ)
 *   - không cursor: `limit` tin mới nhất
 */
export async function listMessages(prisma: PrismaClient, roomId: string, q: HistoryQuery): Promise<HistoryPage> {
  const take = q.limit + 1;
  if (q.after !== undefined) {
    const rows = await prisma.message.findMany({
      where: { roomId, id: { gt: q.after } },
      orderBy: { id: "asc" },
      take,
      include: { image: true },
    });
    return { messages: rows.slice(0, q.limit).map(messageDto), hasMore: rows.length > q.limit };
  }
  const rows = await prisma.message.findMany({
    where: { roomId, ...(q.before !== undefined ? { id: { lt: q.before } } : {}) },
    orderBy: { id: "desc" },
    take,
    include: { image: true },
  });
  const page = rows.slice(0, q.limit).reverse();
  return { messages: page.map(messageDto), hasMore: rows.length > q.limit };
}
