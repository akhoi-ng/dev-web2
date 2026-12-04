import { randomUUID } from 'node:crypto';
import type { PrismaClient } from '@prisma/client';
import { CONTENT_FORMAT, CONTENT_VERSION, extractPlainText, sanitizeMessageHtml } from './sanitize.ts';
import { newStorageKey, type LocalStorage } from './storage.ts';

/**
 * Dữ liệu tạo sẵn (giữ nguyên nội dung demo của bản gốc, HTML chỉnh về đúng allowlist).
 * Idempotent: chạy lại không tạo trùng hồ sơ/phòng/tin (tin có clientMessageId cố định).
 */
const IMG = '/src/assets/images';

export const SEED_PROFILES = [
  { id: 'user-lan-phuong', name: 'Lan Phương', role: 'Trưởng nhóm Sản phẩm', avatarUrl: `${IMG}/avatar_current_user_1796354687813.jpg`, accentColor: '#0068ff' },
  { id: 'user-minh-anh', name: 'Minh Anh', role: 'Thiết kế UI/UX', avatarUrl: `${IMG}/avatar_minh_anh_1796354684845.jpg`, accentColor: '#0ea5e9' },
  { id: 'user-quoc-bao', name: 'Quốc Bảo', role: 'Kỹ sư Frontend', avatarUrl: `${IMG}/avatar_quoc_bao_1796354685127.jpg`, accentColor: '#16a34a' },
  { id: 'user-thao-vy', name: 'Thảo Vy', role: 'Giám đốc Sáng tạo', avatarUrl: `${IMG}/avatar_thao_vy_1796354685977.jpg`, accentColor: '#7c3aed' },
];

export const SEED_ROOMS = [
  {
    id: 'room-design-team',
    title: 'Nhóm Thiết Kế Sản Phẩm',
    type: 'group' as const,
    avatarUrl: `${IMG}/avatar_minh_anh_1796354684845.jpg`,
    subtitle: '4 thành viên · Trao đổi giao diện & tài liệu',
    memberIds: ['user-lan-phuong', 'user-minh-anh', 'user-quoc-bao', 'user-thao-vy'],
  },
  { id: 'room-minh-anh', title: 'Minh Anh', type: 'direct' as const, avatarUrl: `${IMG}/avatar_minh_anh_1796354684845.jpg`, subtitle: 'Thiết kế UI/UX', memberIds: ['user-lan-phuong', 'user-minh-anh'] },
  { id: 'room-quoc-bao', title: 'Quốc Bảo', type: 'direct' as const, avatarUrl: `${IMG}/avatar_quoc_bao_1796354685127.jpg`, subtitle: 'Kỹ sư Frontend', memberIds: ['user-lan-phuong', 'user-quoc-bao'] },
  { id: 'room-thao-vy', title: 'Thảo Vy', type: 'direct' as const, avatarUrl: `${IMG}/avatar_thao_vy_1796354685977.jpg`, subtitle: 'Giám đốc Sáng tạo', memberIds: ['user-lan-phuong', 'user-thao-vy'] },
];

const SEED_DOC = [
  'KẾ HOẠCH RA MẮT SÓNG CHAT — QUÝ 4',
  '===================================',
  '1. Hoàn thiện trình soạn thảo rich text (Quill) cho tin nhắn và ghi chú ảnh.',
  '2. Đồng bộ tin nhắn real-time qua WebSocket theo từng phòng.',
  '3. Đính kèm tệp tin và tối đa 1 ảnh mỗi tin nhắn.',
  '4. Kiểm thử tương thích giao diện sáng/tối và thiết bị di động.',
].join('\n');

const SEED_SPEC = [
  '# Hướng dẫn Hệ thống Thiết kế Sóng Chat',
  '',
  '- **Font chữ hiển thị**: Plus Jakarta Sans',
  '- **Font nội dung**: DM Sans',
  '- **Màu nhấn chính**: `#0068FF`',
  '- **Hỗ trợ giao diện**: Chế độ Sáng & Chế độ Tối đồng bộ.',
].join('\n');

interface SeedMessage {
  clientMessageId: string;
  roomId: string;
  senderId: string;
  minutesAgo: number;
  html: string;
  file?: { name: string; mimeType: string; ext: string; content: string };
  reactions?: { emoji: string; userIds: string[] }[];
}

const SEED_MESSAGES: SeedMessage[] = [
  {
    clientMessageId: '5e3d0c1a-0001-4a5b-8c11-000000000001',
    roomId: 'room-thao-vy',
    senderId: 'user-thao-vy',
    minutesAgo: 125,
    html: '<p>Chiều nay 15:00 tụi mình họp chốt giao diện bản chính thức nhé. Nhớ mang theo bản mẫu <strong>chế độ tối</strong> nữa.</p>',
  },
  {
    clientMessageId: '5e3d0c1a-0001-4a5b-8c11-000000000002',
    roomId: 'room-quoc-bao',
    senderId: 'user-quoc-bao',
    minutesAgo: 42,
    html: '<p><em>Đã hoàn tất tối ưu tự động kết nối lại WebSocket khi mạng chập chờn.</em></p><p>Cậu kiểm tra thử xem độ mượt ổn chưa nhé.</p>',
    reactions: [{ emoji: '👍', userIds: ['user-lan-phuong'] }],
  },
  {
    clientMessageId: '5e3d0c1a-0001-4a5b-8c11-000000000003',
    roomId: 'room-design-team',
    senderId: 'user-minh-anh',
    minutesAgo: 18,
    html:
      '<p>Chào cả nhóm! Mình vừa cập nhật <strong>bản thiết kế giao diện nhắn tin mới</strong> và danh sách hạng mục cần rà soát:</p>' +
      '<ul><li>Trình soạn thảo <em>Quill</em> hỗ trợ in đậm, in nghiêng, danh sách &amp; liên kết</li>' +
      '<li>Chỉnh sửa chữ trực tiếp trên ảnh trước khi gửi</li><li>Đồng bộ tin nhắn real-time qua WebSocket theo phòng</li></ul>',
    file: { name: 'Ke-hoach-Ra-mat-Q4.txt', mimeType: 'text/plain; charset=utf-8', ext: 'txt', content: SEED_DOC },
    reactions: [
      { emoji: '🔥', userIds: ['user-quoc-bao', 'user-thao-vy'] },
      { emoji: '👍', userIds: ['user-lan-phuong'] },
    ],
  },
  {
    clientMessageId: '5e3d0c1a-0001-4a5b-8c11-000000000004',
    roomId: 'room-minh-anh',
    senderId: 'user-minh-anh',
    minutesAgo: 14,
    html: '<p>Phương ơi, gửi mình ảnh chụp mới để mình thêm chú thích trực tiếp bằng công cụ <strong>sửa chữ trên ảnh</strong> nhé!</p>',
  },
  {
    clientMessageId: '5e3d0c1a-0001-4a5b-8c11-000000000005',
    roomId: 'room-design-team',
    senderId: 'user-quoc-bao',
    minutesAgo: 9,
    html: '<p>Mình đã nối xong kênh /ws và tải tệp trực tiếp. Mọi người thử mở thêm một tab trình duyệt mới hoặc đổi tài khoản ở góc trái để kiểm tra tốc độ đồng bộ tức thì nhé!</p>',
    reactions: [{ emoji: '❤️', userIds: ['user-minh-anh'] }],
  },
  {
    clientMessageId: '5e3d0c1a-0001-4a5b-8c11-000000000006',
    roomId: 'room-design-team',
    senderId: 'user-lan-phuong',
    minutesAgo: 3,
    html: '<p>Tuyệt vời! Mình gửi kèm tài liệu quy chuẩn màu sắc và phông chữ. Bạn có thể bấm vào ảnh để xem phóng to hoặc dùng nút <strong>Sửa chữ trên ảnh</strong> khi tải ảnh lên.</p>',
    file: { name: 'Huong-dan-Thiet-ke-UI.md', mimeType: 'text/markdown; charset=utf-8', ext: 'md', content: SEED_SPEC },
  },
];

/** Hồ sơ + phòng tạo sẵn + thành viên (không có tin nhắn). Dùng cho seed và integration test. */
export async function seedProfilesAndRooms(prisma: PrismaClient): Promise<void> {
  for (const p of SEED_PROFILES) {
    await prisma.profile.upsert({ where: { id: p.id }, create: p, update: {} });
  }
  const now = Date.now();
  for (const r of SEED_ROOMS) {
    const { memberIds, ...room } = r;
    await prisma.room.upsert({ where: { id: r.id }, create: { ...room, seeded: true, updatedAt: new Date(now - 200 * 60_000) }, update: {} });
    for (const profileId of memberIds) {
      await prisma.roomMember.upsert({ where: { roomId_profileId: { roomId: r.id, profileId } }, create: { roomId: r.id, profileId }, update: {} });
    }
  }
}

export async function seedDatabase(prisma: PrismaClient, storage: LocalStorage): Promise<{ createdMessages: number }> {
  await seedProfilesAndRooms(prisma);
  const now = Date.now();

  let createdMessages = 0;
  for (const m of SEED_MESSAGES) {
    if (await prisma.message.findUnique({ where: { clientMessageId: m.clientMessageId }, select: { id: true } })) continue;
    const sender = SEED_PROFILES.find((p) => p.id === m.senderId)!;
    const createdAt = new Date(now - m.minutesAgo * 60_000);
    const body = sanitizeMessageHtml(m.html);
    let storageKey: string | null = null;
    if (m.file) {
      storageKey = newStorageKey(m.file.ext);
      await storage.put(storageKey, Buffer.from(m.file.content, 'utf8'));
    }
    await prisma.$transaction(async (tx) => {
      const msg = await tx.message.create({
        data: {
          roomId: m.roomId,
          clientMessageId: m.clientMessageId,
          senderId: sender.id,
          senderName: sender.name,
          senderAvatar: sender.avatarUrl,
          contentFormat: CONTENT_FORMAT,
          contentVersion: CONTENT_VERSION,
          contentBody: body,
          plainText: extractPlainText(body),
          attachmentCount: m.file ? 1 : 0,
          createdAt,
        },
      });
      if (m.file && storageKey) {
        await tx.attachment.create({
          data: {
            id: randomUUID(),
            kind: 'file',
            storageKey,
            mimeType: m.file.mimeType,
            originalName: m.file.name,
            byteSize: Buffer.byteLength(m.file.content, 'utf8'),
            status: 'attached',
            messageId: msg.id,
            position: 0,
            createdAt,
            attachedAt: createdAt,
          },
        });
      }
      for (const r of m.reactions ?? []) {
        for (const profileId of r.userIds) await tx.reaction.create({ data: { messageId: msg.id, profileId, emoji: r.emoji, createdAt } });
      }
      await tx.room.update({ where: { id: m.roomId }, data: { updatedAt: createdAt } });
    });
    createdMessages += 1;
  }
  return { createdMessages };
}
