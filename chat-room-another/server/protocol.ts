import { z } from 'zod';

/**
 * Kiểm tra mọi frame client gửi lên. Frame: { "type": string, "data": object }.
 * Đặc tả đầy đủ trong DESIGN.md mục "Đặc tả WebSocket".
 */
const CONTROL_CHARS = /[\u0000-\u001F\u007F-\u009F​-‏‪-‮⁠-⁩﻿]/g;

const label = (max: number, label: string) =>
  z
    .string()
    .transform((s) => s.replace(CONTROL_CHARS, '').replace(/\s+/g, ' ').trim())
    .pipe(z.string().min(1, `${label} trống`).max(max, `${label} tối đa ${max} ký tự`));

const AVATAR_RE = /^\/src\/assets\/images\/[A-Za-z0-9_.-]+\.(jpg|jpeg|png|webp)$/;

export const ProfileInput = z.object({
  id: z.string().regex(/^[A-Za-z0-9_-]{3,64}$/, 'id hồ sơ không hợp lệ'),
  name: label(60, 'Tên hiển thị'),
  role: z
    .string()
    .optional()
    .transform((s) => (s ?? '').replace(CONTROL_CHARS, '').replace(/\s+/g, ' ').trim().slice(0, 60) || 'Thành viên'),
  // Chỉ nhận avatar có sẵn trong app; URL lạ -> avatar mặc định (không để client trỏ ảnh ra ngoài)
  avatarUrl: z
    .string()
    .optional()
    .transform((s) => (s && AVATAR_RE.test(s) ? s : '')),
  accentColor: z
    .string()
    .optional()
    .transform((s) => (s && /^#[0-9a-fA-F]{6}$/.test(s) ? s.toLowerCase() : '#0068ff')),
});

const RoomId = z.string().min(1).max(64);
const MessageId = z.number().int().positive();

export const ClientFrame = z.discriminatedUnion('type', [
  z.object({
    type: z.literal('user:join'),
    data: z.object({ user: ProfileInput, deviceKey: z.string().regex(/^[A-Za-z0-9_-]{32,128}$/, 'deviceKey không hợp lệ') }),
  }),
  z.object({ type: z.literal('room:join'), data: z.object({ roomId: RoomId }) }),
  z.object({ type: z.literal('room:leave'), data: z.object({ roomId: RoomId }) }),
  z.object({
    type: z.literal('message:send'),
    data: z.object({
      roomId: RoomId,
      clientMessageId: z.uuid(),
      content: z.object({ format: z.literal('html'), version: z.literal(1), body: z.string() }),
      attachments: z
        .array(z.object({ id: z.uuid(), caption: z.string().max(1000).optional() }))
        .max(20)
        .default([]),
      replyToId: MessageId.nullable().default(null),
    }),
  }),
  z.object({ type: z.literal('message:react'), data: z.object({ roomId: RoomId, messageId: MessageId, emoji: z.string().min(1).max(16) }) }),
  z.object({ type: z.literal('message:delete'), data: z.object({ roomId: RoomId, messageId: MessageId }) }),
  z.object({ type: z.literal('typing:update'), data: z.object({ roomId: RoomId, isTyping: z.boolean() }) }),
  z.object({
    type: z.literal('room:create'),
    data: z.object({
      requestId: z.string().max(64).default(''),
      title: label(80, 'Tên cuộc trò chuyện'),
      type: z.enum(['direct', 'group']),
      memberIds: z.array(z.string().max(64)).max(50).default([]),
    }),
  }),
]);

export type ClientFrame = z.infer<typeof ClientFrame>;
