import fs from 'node:fs/promises';
import path from 'node:path';
import type { PrismaClient } from '@prisma/client';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import type { RunningServer } from '../../server/bootstrap.ts';
import { cleanupUnattached } from '../../server/uploads.ts';
import { BAO, GROUP, LAN, MINH, TestClient, makeImage, resetTestDb, startTestServer, testConfig, upload, uploadOk } from './helpers.ts';

let server: RunningServer;
let prisma: PrismaClient;
const clients: TestClient[] = [];

async function as(...args: Parameters<typeof TestClient.as> extends [unknown, ...infer R] ? R : never) {
  const c = await TestClient.as(server, ...args);
  clients.push(c);
  return c;
}
const keysInStore = async () => (await server.storage.list()).map((f) => f.key).sort();

beforeAll(async () => {
  server = await startTestServer(await testConfig());
  prisma = server.prisma;
});
afterAll(async () => {
  await server?.close();
  await fs.rm(server.config.uploadDir, { recursive: true, force: true });
});
beforeEach(async () => {
  await resetTestDb(prisma);
  server.config.faults.clear();
  await fs.rm(server.config.uploadDir, { recursive: true, force: true });
  await fs.mkdir(server.config.uploadDir, { recursive: true });
});
afterEach(async () => {
  await Promise.all(clients.splice(0).map((c) => c.close()));
});

describe('POST /api/uploads', () => {
  it('ảnh -> WebP, storageKey ngẫu nhiên, bản ghi unattached, phục vụ inline + nosniff + CSP sandbox', async () => {
    const att = await uploadOk(server, await makeImage('png'), 'sơ đồ.png');
    expect(att).toMatchObject({ kind: 'image', mimeType: 'image/webp', name: 'sơ đồ.webp', width: 64, height: 48 });
    const row = await prisma.attachment.findUniqueOrThrow({ where: { id: att.id } });
    expect(row.status).toBe('unattached');
    expect(row.storageKey).toMatch(/^[0-9a-f]{2}\/[0-9a-f]{32}\.webp$/);
    expect(att.url).toBe(`/api/uploads/${row.storageKey}`);
    expect(await keysInStore()).toEqual([row.storageKey]);
    const res = await fetch(`${server.url}${att.url}`);
    expect(res.status).toBe(200);
    expect(res.headers.get('content-type')).toBe('image/webp');
    expect(res.headers.get('content-disposition')).toMatch(/^inline/);
    expect(res.headers.get('x-content-type-options')).toBe('nosniff');
    expect(res.headers.get('content-security-policy')).toContain('sandbox');
  });

  it('tệp PDF giữ nguyên bytes, tải về dạng attachment với tên gốc', async () => {
    const att = await uploadOk(server, Buffer.from('%PDF-1.7\nnoi dung'), 'Báo cáo.pdf');
    expect(att).toMatchObject({ kind: 'file', mimeType: 'application/pdf', name: 'Báo cáo.pdf' });
    const res = await fetch(`${server.url}${att.url}`);
    expect(res.headers.get('content-disposition')).toContain(`filename*=UTF-8''${encodeURIComponent('Báo cáo.pdf')}`);
    expect(await res.text()).toBe('%PDF-1.7\nnoi dung');
  });

  it('file .txt đổi đuôi .png -> 415, không ghi DB, không ghi tệp', async () => {
    const r = await upload(server, Buffer.from('Day la file text, chi doi ten thanh .png\n'.repeat(10)), 'fake.png', 'image/png');
    expect(r).toMatchObject({ status: 415, body: { error: { code: 'UNSUPPORTED_TYPE' } } });
    expect(await prisma.attachment.count()).toBe(0);
    expect(await keysInStore()).toEqual([]);
  });

  it('đuôi nguy hiểm bị chặn; nhiều tệp/trường sai -> 400; quá dung lượng -> 413', async () => {
    expect((await upload(server, Buffer.from('<script>alert(1)</script>'), 'x.html')).status).toBe(415);
    const form = new FormData();
    form.append('file', new Blob(['a']), 'a.txt');
    form.append('file', new Blob(['b']), 'b.txt');
    expect((await fetch(`${server.url}/api/uploads`, { method: 'POST', body: form })).status).toBe(400);
    const big = Buffer.concat([Buffer.from('%PDF-1.7\n'), Buffer.alloc(15 * 1024 * 1024 + 10, 0x20)]);
    expect((await upload(server, big, 'big.pdf')).status).toBe(413);
  });

  it('đường dẫn lạ / tệp không có bản ghi -> 404', async () => {
    expect((await fetch(`${server.url}/api/uploads/../package.json`)).status).toBe(404);
    expect((await fetch(`${server.url}/api/uploads/ab/${'0'.repeat(32)}.webp`)).status).toBe(404);
  });
});

describe('gắn tệp vào tin (cùng transaction)', () => {
  it('tin chỉ có ảnh + 2 tệp: hợp lệ, tất cả chuyển attached, message:new mang URL', async () => {
    const a = await as(LAN, GROUP);
    const b = await as(BAO, GROUP);
    const img = await uploadOk(server, await makeImage('jpeg'), 'a.jpg');
    const f1 = await uploadOk(server, Buffer.from('ghi chú'), 'note.txt');
    const f2 = await uploadOk(server, Buffer.from('%PDF-1.4 x'), 'x.pdf');
    const ack = await a.ack(a.sendMessage(GROUP, '<p></p>', { attachments: [{ id: img.id, caption: 'ERD' }, { id: f1.id }, { id: f2.id }] }));
    expect(ack).toMatchObject({ status: 'ok', message: { html: '', attachments: [{ id: img.id, caption: 'ERD' }, { id: f1.id }, { id: f2.id }] } });
    expect(await b.next('message:new')).toMatchObject({ data: { message: { attachments: [{ url: img.url }, {}, {}] } } });
    expect(await prisma.attachment.count({ where: { status: 'attached' } })).toBe(3);
  });

  it('2 ảnh trong một tin -> TOO_MANY_IMAGES, không gắn ảnh nào', async () => {
    const a = await as(LAN, GROUP);
    const i1 = await uploadOk(server, await makeImage('png'), '1.png');
    const i2 = await uploadOk(server, await makeImage('png'), '2.png');
    expect(await a.ack(a.sendMessage(GROUP, '<p>hai ảnh</p>', { attachments: [{ id: i1.id }, { id: i2.id }] }))).toMatchObject({
      status: 'error',
      error: { code: 'TOO_MANY_IMAGES' },
    });
    expect(await prisma.attachment.count({ where: { status: 'attached' } })).toBe(0);
    expect(await prisma.message.count()).toBe(0);
  });

  it('dùng lại tệp đã gắn -> ATTACHMENT_ALREADY_ATTACHED; id không tồn tại -> ATTACHMENT_NOT_FOUND', async () => {
    const a = await as(LAN, GROUP);
    const img = await uploadOk(server, await makeImage('png'), 'x.png');
    await a.post(GROUP, '<p>lần 1</p>', { attachments: [{ id: img.id }] });
    expect(await a.ack(a.sendMessage(GROUP, '<p>lần 2</p>', { attachments: [{ id: img.id }] }))).toMatchObject({
      status: 'error',
      error: { code: 'ATTACHMENT_ALREADY_ATTACHED' },
    });
    expect(await a.ack(a.sendMessage(GROUP, '<p>x</p>', { attachments: [{ id: crypto.randomUUID() }] }))).toMatchObject({
      status: 'error',
      error: { code: 'ATTACHMENT_NOT_FOUND' },
    });
    expect(await prisma.message.count()).toBe(1);
  });

  it('nhiều tin tranh nhau cùng một tệp (đồng thời) -> đúng một tin thắng', async () => {
    const senders = await Promise.all([as(LAN, GROUP), as(MINH, GROUP), as(BAO, GROUP)]);
    const img = await uploadOk(server, await makeImage('png'), 'x.png');
    const ids = senders.map((s) => s.sendMessage(GROUP, '<p>tranh</p>', { attachments: [{ id: img.id }] }));
    const acks = await Promise.all(senders.map((s, i) => s.ack(ids[i]!)));
    expect(acks.filter((x) => x.status === 'ok')).toHaveLength(1);
    expect(await prisma.message.count()).toBe(1);
  });

  it('ghi tin lỗi -> rollback: tệp vẫn unattached; gửi lại cùng id thì thành công', async () => {
    const a = await as(LAN, GROUP);
    const img = await uploadOk(server, await makeImage('png'), 'x.png');
    server.config.faults.add('message-insert');
    const cmid = a.sendMessage(GROUP, '<p>x</p>', { attachments: [{ id: img.id }] });
    expect(await a.ack(cmid)).toMatchObject({ status: 'error', error: { code: 'INTERNAL' } });
    expect((await prisma.attachment.findUniqueOrThrow({ where: { id: img.id } })).status).toBe('unattached');
    server.config.faults.clear();
    a.sendMessage(GROUP, '<p>x</p>', { clientMessageId: cmid, attachments: [{ id: img.id }] });
    expect(await a.ack(cmid)).toMatchObject({ status: 'ok', duplicate: false });
    a.sendMessage(GROUP, '<p>x</p>', { clientMessageId: cmid, attachments: [{ id: img.id }] });
    expect(await a.ack(cmid)).toMatchObject({ status: 'ok', duplicate: true });
  });

  it('thu hồi tin xóa bản ghi và tệp đính kèm', async () => {
    const a = await as(LAN, GROUP);
    const img = await uploadOk(server, await makeImage('png'), 'x.png');
    const id = await a.post(GROUP, '<p>có ảnh</p>', { attachments: [{ id: img.id }] });
    const key = (await prisma.attachment.findUniqueOrThrow({ where: { id: img.id } })).storageKey;
    a.send({ type: 'message:delete', data: { roomId: GROUP, messageId: id } });
    await a.next('room:activity', (f) => f.data.kind === 'update');
    expect(await prisma.attachment.count()).toBe(0);
    expect(await server.storage.exists(key)).toBe(false);
    expect((await fetch(`${server.url}${img.url}`)).status).toBe(404);
  });
});

describe('dọn tệp chưa gắn', () => {
  it('xóa bản ghi + tệp unattached quá hạn và tệp mồ côi; giữ tệp đã gắn và còn hạn', async () => {
    const a = await as(LAN, GROUP);
    const attached = await uploadOk(server, await makeImage('png'), 'a.png');
    await a.post(GROUP, '<p>x</p>', { attachments: [{ id: attached.id }] });
    const stale = await uploadOk(server, Buffer.from('cũ'), 'old.txt');
    const fresh = await uploadOk(server, Buffer.from('mới'), 'new.txt');
    await prisma.attachment.updateMany({ where: { id: { in: [attached.id, stale.id] } }, data: { createdAt: new Date(Date.now() - 25 * 3600_000) } });
    const staleKey = (await prisma.attachment.findUniqueOrThrow({ where: { id: stale.id } })).storageKey;
    const orphan = `ff/${'f'.repeat(32)}.txt`;
    await server.storage.put(orphan, Buffer.from('mồ côi'));
    const old = new Date(Date.now() - 25 * 3600_000);
    await fs.utimes(path.join(server.storage.root, 'ff', `${'f'.repeat(32)}.txt`), old, old);

    const result = await cleanupUnattached({ prisma, storage: server.storage }, 24 * 3600_000);
    expect(result).toMatchObject({ expiredRecords: 1, deletedFiles: 1, orphanFiles: 1, failedFiles: [] });
    expect(await server.storage.exists(staleKey)).toBe(false);
    expect(await server.storage.exists(orphan)).toBe(false);
    expect(await prisma.attachment.findUnique({ where: { id: attached.id } })).not.toBeNull();
    expect(await prisma.attachment.findUnique({ where: { id: fresh.id } })).not.toBeNull();
  });
});
