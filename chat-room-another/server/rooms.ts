import { randomBytes } from 'node:crypto';
import type { PrismaClient } from '@prisma/client';
import type { Conversation, UserProfile } from '../src/types/chat.ts';
import { conversationDto, profileDto } from './dto.ts';

export const DEFAULT_AVATAR = '/src/assets/images/avatar_minh_anh_1796354684845.jpg';

const LAST_MESSAGE_INCLUDE = {
  members: true,
  messages: {
    orderBy: { id: 'desc' as const },
    take: 1,
    include: { attachments: { select: { kind: true, originalName: true } } },
  },
};

/** Danh sách phòng kèm câu xem trước của tin cuối (sidebar). */
export async function listConversations(prisma: PrismaClient): Promise<Conversation[]> {
  const rooms = await prisma.room.findMany({ orderBy: { updatedAt: 'desc' }, include: LAST_MESSAGE_INCLUDE });
  return rooms.map((r) => conversationDto(r, r.messages[0] ?? null));
}

export async function getConversation(prisma: PrismaClient, roomId: string): Promise<Conversation | null> {
  const r = await prisma.room.findUnique({ where: { id: roomId }, include: LAST_MESSAGE_INCLUDE });
  return r ? conversationDto(r, r.messages[0] ?? null) : null;
}

export async function listDirectory(prisma: PrismaClient): Promise<UserProfile[]> {
  return (await prisma.profile.findMany({ orderBy: { createdAt: 'asc' } })).map(profileDto);
}

/** Tạo phòng mới (tính năng giữ lại từ bản gốc; phòng tạo sẵn vẫn có từ seed). */
export async function createRoom(
  prisma: PrismaClient,
  creator: UserProfile,
  input: { title: string; type: 'direct' | 'group'; memberIds: string[] },
): Promise<Conversation> {
  const wanted = [...new Set([creator.id, ...input.memberIds])];
  const members = await prisma.profile.findMany({ where: { id: { in: wanted } } });
  const memberIds = members.map((m) => m.id);
  const firstOther = members.find((m) => m.id !== creator.id);
  const id = `room-${randomBytes(4).toString('hex')}`;
  await prisma.room.create({
    data: {
      id,
      title: input.title,
      type: input.type,
      avatarUrl: firstOther?.avatarUrl ?? DEFAULT_AVATAR,
      subtitle: input.type === 'group' ? `${memberIds.length} thành viên · Nhóm trao đổi` : (firstOther?.role ?? 'Trò chuyện trực tiếp'),
      seeded: false,
      createdBy: creator.id,
      members: { create: memberIds.map((profileId) => ({ profileId })) },
    },
  });
  return (await getConversation(prisma, id))!;
}
