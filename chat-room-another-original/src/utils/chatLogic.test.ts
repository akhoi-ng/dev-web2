import test from 'node:test';
import assert from 'node:assert/strict';
import {
  collectRoomAttachments,
  filterAndSortConversations,
  formatFileSize,
  toggleMessageReaction,
  upsertMessageIdempotent,
  validateUploadMetadata,
} from './chatLogic';
import type { ChatMessage, Conversation } from '../types/chat';

function makeMsg(overrides: Partial<ChatMessage>): ChatMessage {
  return {
    id: 'm1',
    roomId: 'r1',
    senderId: 'u1',
    senderName: 'Minh Anh',
    senderAvatar: '',
    html: '<p>Xin chào</p>',
    plainText: 'Xin chào',
    attachments: [],
    reactions: [],
    createdAt: 1000,
    ...overrides,
  };
}

test('upsertMessageIdempotent prevents duplicates by id and reconciles optimistic clientId', () => {
  const optimistic = makeMsg({ id: 'temp-1', clientId: 'cid-1', plainText: 'Đang gửi...' });
  const confirmed = makeMsg({ id: 'srv-1', clientId: 'cid-1', plainText: 'Đã xác nhận' });

  const afterConfirm = upsertMessageIdempotent([optimistic], confirmed);
  assert.equal(afterConfirm.length, 1);
  assert.equal(afterConfirm[0].id, 'srv-1');

  // Re-applying same server broadcast must remain idempotent
  const afterDuplicate = upsertMessageIdempotent(afterConfirm, confirmed);
  assert.equal(afterDuplicate.length, 1);
});

test('toggleMessageReaction adds, joins, and removes emoji reactions cleanly', () => {
  let list = toggleMessageReaction([], '👍', 'u1');
  assert.deepEqual(list, [{ emoji: '👍', userIds: ['u1'] }]);

  list = toggleMessageReaction(list, '👍', 'u2');
  assert.deepEqual(list, [{ emoji: '👍', userIds: ['u1', 'u2'] }]);

  list = toggleMessageReaction(list, '👍', 'u1');
  assert.deepEqual(list, [{ emoji: '👍', userIds: ['u2'] }]);

  list = toggleMessageReaction(list, '👍', 'u2');
  assert.deepEqual(list, []);
});

test('validateUploadMetadata rejects dangerous active scripts and oversized files', () => {
  assert.equal(validateUploadMetadata('payload.html', 'text/html', 120).ok, false);
  assert.equal(validateUploadMetadata('vector.svg', 'image/svg+xml', 500).ok, false);
  assert.equal(validateUploadMetadata('huge.png', 'image/png', 20 * 1024 * 1024).ok, false);

  const validImg = validateUploadMetadata('mockup.png', 'image/png', 4096);
  assert.equal(validImg.ok, true);
  if (validImg.ok) assert.equal(validImg.kind, 'image');

  const validPdf = validateUploadMetadata('baocao.pdf', 'application/pdf', 20480);
  assert.equal(validPdf.ok, true);
  if (validPdf.ok) assert.equal(validPdf.kind, 'file');
});

test('formatFileSize formats bytes, KB, and MB cleanly', () => {
  assert.equal(formatFileSize(512), '512 B');
  assert.equal(formatFileSize(1536), '1.5 KB');
  assert.equal(formatFileSize(2.5 * 1024 * 1024), '2.5 MB');
});

test('filterAndSortConversations filters by query and tab and sorts newest first', () => {
  const convs: Conversation[] = [
    {
      id: 'c1',
      title: 'Nhóm Thiết Kế',
      type: 'group',
      avatarUrl: '',
      subtitle: 'UI/UX',
      memberIds: ['u1', 'u2'],
      updatedAt: 100,
    },
    {
      id: 'c2',
      title: 'Quốc Bảo',
      type: 'direct',
      avatarUrl: '',
      subtitle: 'Frontend',
      memberIds: ['u1', 'u3'],
      updatedAt: 500,
    },
  ];
  const msgs = {
    c1: [makeMsg({ id: 'a', roomId: 'c1', createdAt: 900 })],
    c2: [makeMsg({ id: 'b', roomId: 'c2', createdAt: 400 })],
  };

  const all = filterAndSortConversations(convs, msgs, { c1: 0, c2: 2 }, '', 'all');
  assert.equal(all[0].id, 'c1');

  const unread = filterAndSortConversations(convs, msgs, { c1: 0, c2: 2 }, '', 'unread');
  assert.equal(unread.length, 1);
  assert.equal(unread[0].id, 'c2');

  const groups = filterAndSortConversations(convs, msgs, {}, '', 'group');
  assert.equal(groups.length, 1);
  assert.equal(groups[0].id, 'c1');
});

test('collectRoomAttachments separates images and files newest-first excluding deleted messages', () => {
  const msgs = [
    makeMsg({
      id: 'm1',
      createdAt: 100,
      attachments: [
        { id: 'a1', kind: 'file', url: '/api/uploads/1.pdf', name: 'spec.pdf', mimeType: 'application/pdf', size: 1024 },
      ],
    }),
    makeMsg({
      id: 'm2',
      createdAt: 200,
      deleted: true,
      attachments: [
        { id: 'a2', kind: 'image', url: '/api/uploads/2.png', name: 'deleted.png', mimeType: 'image/png', size: 1024 },
      ],
    }),
    makeMsg({
      id: 'm3',
      createdAt: 300,
      attachments: [
        { id: 'a3', kind: 'image', url: '/api/uploads/3.png', name: 'hero.png', mimeType: 'image/png', size: 2048 },
      ],
    }),
  ];

  const { images, files } = collectRoomAttachments(msgs);
  assert.equal(images.length, 1);
  assert.equal(images[0].id, 'a3');
  assert.equal(files.length, 1);
  assert.equal(files[0].id, 'a1');
});
