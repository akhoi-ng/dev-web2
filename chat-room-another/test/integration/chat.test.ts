import type { PrismaClient } from '@prisma/client';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import type { RunningServer } from '../../server/bootstrap.ts';
import { BAO, DM_MINH, GROUP, LAN, MINH, TestClient, VY, resetTestDb, sleep, startTestServer, testConfig } from './helpers.ts';

let server: RunningServer;
let prisma: PrismaClient;
const clients: TestClient[] = [];

const track = async (p: Promise<TestClient>) => {
  const c = await p;
  clients.push(c);
  return c;
};
const as = (...args: Parameters<typeof TestClient.as> extends [unknown, ...infer R] ? R : never) => track(TestClient.as(server, ...args));
const countMessages = (where: object = {}) => prisma.message.count({ where });

beforeAll(async () => {
  server = await startTestServer(await testConfig());
  prisma = server.prisma;
});
afterAll(async () => {
  await server?.close();
});
beforeEach(async () => {
  await resetTestDb(prisma);
  server.config.faults.clear();
});
afterEach(async () => {
  await Promise.all(clients.splice(0).map((c) => c.close()));
});

describe('kết nối, hồ sơ, phòng', () => {
  it('connectionId riêng cho mỗi connection; user:join cập nhật online', async () => {
    const a = await as(LAN);
    const b = await as(MINH);
    expect(a.connectionId).not.toBe(b.connectionId);
    expect(server.hub.onlineUserIds().sort()).toEqual([LAN.id, MINH.id].sort());
    await b.close();
    await sleep(80);
    expect(server.hub.onlineUserIds()).toEqual([LAN.id]);
  });

  it('origin lạ bị từ chối khi upgrade', async () => {
    await expect(TestClient.connect(server, { Origin: 'https://evil.example' })).rejects.toThrow();
  });

  it('join phòng không tồn tại -> ROOM_NOT_FOUND', async () => {
    const a = await as(LAN);
    a.send({ type: 'room:join', data: { roomId: 'room-khong-co' } });
    expect(await a.next('error')).toMatchObject({ data: { code: 'ROOM_NOT_FOUND', requestType: 'room:join' } });
  });

  it('gửi tin khi chưa user:join -> NO_PROFILE', async () => {
    const c = await track(TestClient.connect(server));
    await c.join(GROUP);
    const cmid = c.sendMessage(GROUP, '<p>ẩn danh</p>');
    expect(await c.ack(cmid)).toMatchObject({ status: 'error', error: { code: 'NO_PROFILE' } });
  });

  it('bootstrap HTTP: phòng tạo sẵn, danh bạ, online; KHÔNG kèm toàn bộ tin', async () => {
    await as(LAN, GROUP);
    const body = (await (await fetch(`${server.url}/api/bootstrap`)).json()) as Record<string, unknown>;
    expect((body.conversations as { id: string }[]).map((c) => c.id).sort()).toEqual(['room-design-team', 'room-minh-anh', 'room-quoc-bao', 'room-thao-vy']);
    expect(body.onlineUserIds).toEqual([LAN.id]);
    expect(body).not.toHaveProperty('messagesByRoom');
  });
});

describe('lưu trước, phát sau + cô lập phòng', () => {
  it('tin tới đúng các tab đang ở phòng; phòng khác chỉ nhận room:activity không có nội dung', async () => {
    const a = await as(LAN, GROUP);
    const b = await as(BAO, GROUP);
    const c = await as(MINH, DM_MINH);
    const cmid = a.sendMessage(GROUP, '<p>Xin chào <strong>cả nhóm</strong></p>');
    const ack = await a.ack(cmid);
    expect(ack).toMatchObject({ status: 'ok', duplicate: false, message: { roomId: GROUP, senderId: LAN.id, format: 'html', version: 1 } });
    if (ack.status !== 'ok') throw new Error();
    expect(await prisma.message.findUnique({ where: { id: ack.message.id } })).not.toBeNull();
    expect(await b.next('message:new')).toMatchObject({ data: { message: { id: ack.message.id } } });

    const act = await c.next('room:activity');
    expect(act.data).toEqual({ roomId: GROUP, kind: 'message', messageId: ack.message.id, senderId: LAN.id, createdAt: ack.message.createdAt });
    await sleep(150);
    expect(c.of('message:new')).toHaveLength(0);
    expect(JSON.stringify(c.frames)).not.toContain('cả nhóm');
    expect(a.of('message:new')).toHaveLength(0);
  });

  it('đổi phòng nhiều lần: chỉ ở một phòng, không nhận lặp', async () => {
    const sender = await as(LAN, GROUP);
    const hopper = await as(MINH);
    for (const r of [GROUP, DM_MINH, GROUP, DM_MINH, GROUP]) await hopper.join(r);
    const snap = server.hub.snapshot();
    expect(snap.connections.find((c) => c.id === hopper.connectionId)?.roomId).toBe(GROUP);
    expect(snap.rooms[DM_MINH] ?? []).not.toContain(hopper.connectionId);
    await sender.post(GROUP, '<p>một lần</p>');
    await sleep(150);
    expect(hopper.of('message:new')).toHaveLength(1);
  });

  it('giả mạo frame vào phòng chưa join -> NOT_IN_ROOM, không lưu, không phát', async () => {
    const victim = await as(LAN, DM_MINH);
    const attacker = await as(VY, GROUP);
    const cmid = attacker.sendMessage(DM_MINH, '<p>giả mạo</p>');
    expect(await attacker.ack(cmid)).toMatchObject({ status: 'error', error: { code: 'NOT_IN_ROOM' } });
    attacker.send({ type: 'message:react', data: { roomId: DM_MINH, messageId: 1, emoji: '👍' } });
    expect(await attacker.next('error')).toMatchObject({ data: { code: 'NOT_IN_ROOM' } });
    attacker.send({ type: 'typing:update', data: { roomId: DM_MINH, isTyping: true } });
    expect(await attacker.next('error')).toMatchObject({ data: { code: 'NOT_IN_ROOM' } });
    await sleep(150);
    expect(await countMessages()).toBe(0);
    expect(victim.of('message:new')).toHaveLength(0);
    expect(victim.of('typing:changed')).toHaveLength(0);
  });

  it('DB lỗi -> ack INTERNAL, không phát; gửi lại cùng id sau khi DB ổn -> phát đúng một lần', async () => {
    const a = await as(LAN, GROUP);
    const b = await as(BAO, GROUP);
    server.config.faults.add('message-insert');
    const cmid = a.sendMessage(GROUP, '<p>lúc lỗi</p>');
    expect(await a.ack(cmid)).toMatchObject({ status: 'error', error: { code: 'INTERNAL' } });
    await sleep(150);
    expect(b.of('message:new')).toHaveLength(0);
    expect(await countMessages()).toBe(0);
    server.config.faults.clear();
    a.sendMessage(GROUP, '<p>lúc lỗi</p>', { clientMessageId: cmid });
    expect(await a.ack(cmid)).toMatchObject({ status: 'ok', duplicate: false });
    await b.next('message:new');
    await sleep(100);
    expect(b.of('message:new')).toHaveLength(1);
  });

  it('typing chỉ tới người khác trong cùng phòng', async () => {
    const a = await as(LAN, GROUP);
    const b = await as(BAO, GROUP);
    const c = await as(MINH, DM_MINH);
    a.send({ type: 'typing:update', data: { roomId: GROUP, isTyping: true } });
    expect(await b.next('typing:changed')).toMatchObject({ data: { userId: LAN.id, isTyping: true } });
    await sleep(100);
    expect(a.of('typing:changed')).toHaveLength(0);
    expect(c.of('typing:changed')).toHaveLength(0);
  });
});

describe('chống trùng theo clientMessageId', () => {
  it('gửi lặp tuần tự: 1 bản ghi, ack trả bản ghi cũ, không phát lại', async () => {
    const a = await as(LAN, GROUP);
    const b = await as(BAO, GROUP);
    const cmid = crypto.randomUUID();
    const acks = [];
    for (let i = 0; i < 3; i++) {
      a.sendMessage(GROUP, `<p>lần ${i}</p>`, { clientMessageId: cmid });
      acks.push(await a.ack(cmid));
    }
    expect(acks.map((x) => x.status === 'ok' && x.duplicate)).toEqual([false, true, true]);
    expect(new Set(acks.map((x) => (x.status === 'ok' ? x.message.id : -1))).size).toBe(1);
    await sleep(150);
    expect(await countMessages({ clientMessageId: cmid })).toBe(1);
    expect(b.of('message:new')).toHaveLength(1);
  });

  it('nhiều connection gửi đồng thời cùng id: 1 bản ghi, phát 1 lần', async () => {
    const observer = await as(VY, GROUP);
    const senders = await Promise.all([LAN, MINH, BAO, LAN, MINH].map((u) => as(u, GROUP)));
    const cmid = crypto.randomUUID();
    senders.forEach((s) => s.sendMessage(GROUP, '<p>đồng thời</p>', { clientMessageId: cmid }));
    const acks = await Promise.all(senders.map((s) => s.ack(cmid)));
    expect(acks.every((x) => x.status === 'ok')).toBe(true);
    expect(acks.filter((x) => x.status === 'ok' && !x.duplicate)).toHaveLength(1);
    await sleep(200);
    expect(await countMessages({ clientMessageId: cmid })).toBe(1);
    expect(observer.of('message:new')).toHaveLength(1);
  });

  it('mất ack (drop-ack) -> gửi lại cùng id nhận bản ghi cũ, phòng không thấy trùng', async () => {
    const a = await as(LAN, GROUP);
    const b = await as(BAO, GROUP);
    server.config.faults.add('drop-ack');
    const cmid = a.sendMessage(GROUP, '<p>ack bị mất</p>');
    await expect(a.ack(cmid, 400)).rejects.toThrow(/Hết/);
    const first = await b.next('message:new');
    a.sendMessage(GROUP, '<p>ack bị mất</p>', { clientMessageId: cmid });
    const ack = await a.ack(cmid);
    expect(ack).toMatchObject({ status: 'ok', duplicate: true, message: { id: first.data.message.id } });
    await sleep(150);
    expect(b.of('message:new')).toHaveLength(1);
  });

  it('cùng id ở phòng khác -> CLIENT_ID_CONFLICT', async () => {
    const a = await as(LAN, GROUP);
    const cmid = crypto.randomUUID();
    await a.post(GROUP, '<p>x</p>', { clientMessageId: cmid });
    await a.join(DM_MINH);
    a.sendMessage(DM_MINH, '<p>x</p>', { clientMessageId: cmid });
    expect(await a.ack(cmid)).toMatchObject({ status: 'error', error: { code: 'CLIENT_ID_CONFLICT' } });
  });
});

describe('nội dung: validate + sanitize trên server', () => {
  const xss: [string, string][] = [
    ['<p>a<img src=x onerror="alert(1)"></p>', '<p>a</p>'],
    ['<p><a href="javascript:alert(1)">bấm</a></p>', '<p><a>bấm</a></p>'],
    ['<p>b</p><script>alert(1)</script>', '<p>b</p>'],
    ['<p>c</p><iframe src="https://evil.example"></iframe>', '<p>c</p>'],
    ['<p style="color:red" onmouseover="x()">d</p>', '<p>d</p>'],
  ];
  it.each(xss)('gửi thẳng qua WS %s -> lưu và phát bản sạch', async (payload, expected) => {
    const a = await as(VY, GROUP);
    const b = await as(BAO, GROUP);
    const ack = await a.ack(a.sendMessage(GROUP, payload));
    expect(ack).toMatchObject({ status: 'ok', message: { html: expected } });
    expect(await b.next('message:new')).toMatchObject({ data: { message: { html: expected } } });
    const row = await prisma.message.findFirstOrThrow();
    expect(row.contentBody).toBe(expected);
  });

  it.each(['<p></p>', '<p>   </p>', '<p><br></p>', '<script>alert(1)</script>'])('tin rỗng %j bị từ chối', async (body) => {
    const a = await as(LAN, GROUP);
    expect(await a.ack(a.sendMessage(GROUP, body))).toMatchObject({ status: 'error', error: { code: 'EMPTY_MESSAGE' } });
    expect(await countMessages()).toBe(0);
  });

  it('> 10 KB -> PAYLOAD_TOO_LARGE; frame > 64 KB -> đóng 1009', async () => {
    const a = await as(LAN, GROUP);
    expect(await a.ack(a.sendMessage(GROUP, `<p>${'x'.repeat(11 * 1024)}</p>`))).toMatchObject({ status: 'error', error: { code: 'PAYLOAD_TOO_LARGE' } });
    a.sendMessage(GROUP, `<p>${'x'.repeat(70 * 1024)}</p>`);
    await sleep(300);
    expect(a.closeCode).toBe(1009);
  });

  it('frame hỏng không làm sập connection', async () => {
    const a = await as(LAN, GROUP);
    a.send('không phải json');
    expect(await a.next('error')).toMatchObject({ data: { code: 'BAD_FRAME' } });
    a.ws.send(Buffer.from([1, 2, 3]), { binary: true });
    expect(await a.next('error')).toMatchObject({ data: { code: 'BAD_FRAME' } });
    expect(await a.ack(a.sendMessage(GROUP, '<p>vẫn sống</p>'))).toMatchObject({ status: 'ok' });
  });

  it('trả lời tin ở phòng khác -> INVALID_REPLY', async () => {
    const a = await as(LAN, DM_MINH);
    const otherId = await a.post(DM_MINH, '<p>ở phòng Minh Anh</p>');
    await a.join(GROUP);
    expect(await a.ack(a.sendMessage(GROUP, '<p>trả lời</p>', { replyToId: otherId }))).toMatchObject({ status: 'error', error: { code: 'INVALID_REPLY' } });
    expect(await a.post(GROUP, '<p>gốc</p>')).toBeGreaterThan(0);
  });
});

describe('reaction và thu hồi (tính năng giữ lại)', () => {
  it('reaction bật/tắt, chỉ phát trong phòng, lưu DB', async () => {
    const a = await as(LAN, GROUP);
    const b = await as(BAO, GROUP);
    const c = await as(MINH, DM_MINH);
    const id = await a.post(GROUP, '<p>thả tim đi</p>');
    b.send({ type: 'message:react', data: { roomId: GROUP, messageId: id, emoji: '❤️' } });
    expect(await a.next('message:reacted')).toMatchObject({ data: { messageId: id, reactions: [{ emoji: '❤️', userIds: [BAO.id] }] } });
    b.send({ type: 'message:react', data: { roomId: GROUP, messageId: id, emoji: '❤️' } });
    expect(await a.next('message:reacted')).toMatchObject({ data: { reactions: [] } });
    b.send({ type: 'message:react', data: { roomId: GROUP, messageId: id, emoji: '<script>' } });
    expect(await b.next('error')).toMatchObject({ data: { code: 'INVALID_INPUT' } });
    await sleep(100);
    expect(c.of('message:reacted')).toHaveLength(0);
    expect(await prisma.reaction.count()).toBe(0);
  });

  it('chỉ người gửi trên đúng trình duyệt (khóa thiết bị) mới thu hồi được', async () => {
    const a = await as(LAN, GROUP, undefined);
    const b = await as(BAO, GROUP);
    const id = await a.post(GROUP, '<p>sẽ thu hồi</p>');

    // Cùng hồ sơ Lan Phương nhưng trình duyệt khác (khóa thiết bị khác) -> FORBIDDEN
    const impostor = await as(LAN, GROUP, `another-device-${'z'.repeat(32)}`);
    impostor.send({ type: 'message:delete', data: { roomId: GROUP, messageId: id } });
    expect(await impostor.next('error')).toMatchObject({ data: { code: 'FORBIDDEN' } });
    b.send({ type: 'message:delete', data: { roomId: GROUP, messageId: id } });
    expect(await b.next('error')).toMatchObject({ data: { code: 'FORBIDDEN' } });

    a.send({ type: 'message:delete', data: { roomId: GROUP, messageId: id } });
    expect(await b.next('message:deleted')).toMatchObject({ data: { roomId: GROUP, messageId: id } });
    const row = await prisma.message.findUniqueOrThrow({ where: { id } });
    expect(row.deletedAt).not.toBeNull();
    expect(row.contentBody).toBe('');
    const hist = (await (await fetch(`${server.url}/api/rooms/${GROUP}/messages`)).json()) as { messages: { id: number; deleted: boolean; html: string }[] };
    expect(hist.messages.find((m) => m.id === id)).toMatchObject({ deleted: true, html: '' });
  });

  it('tạo phòng mới: phát room:created cho mọi connection, có thành viên', async () => {
    const a = await as(LAN);
    const b = await as(VY);
    a.send({ type: 'room:create', data: { requestId: 'req-1', title: 'Nhóm Mùa Hè', type: 'group', memberIds: [VY.id, 'user-khong-ton-tai'] } });
    const created = await b.next('room:created');
    expect(created.data.conversation).toMatchObject({ title: 'Nhóm Mùa Hè', type: 'group', seeded: false });
    expect(created.data.conversation.memberIds.sort()).toEqual([LAN.id, VY.id].sort());
    await a.join(created.data.conversation.id);
    expect(await a.post(created.data.conversation.id, '<p>chào phòng mới</p>')).toBeGreaterThan(0);
  });
});

describe('lịch sử HTTP và đồng bộ phần bỏ lỡ', () => {
  it('mất kết nối rồi tải ?after=<lastId> theo trang -> đủ, đúng thứ tự, không trùng', async () => {
    const a = await as(LAN, GROUP);
    let b = await as(BAO, GROUP);
    await a.post(GROUP, '<p>1</p>');
    const seen = await b.next('message:new');
    await b.close();
    const missed: number[] = [];
    for (let i = 2; i <= 6; i++) missed.push(await a.post(GROUP, `<p>${i}</p>`));

    b = await as(BAO, GROUP);
    const collected: number[] = [];
    let after = seen.data.message.id;
    for (;;) {
      const page = (await (await fetch(`${server.url}/api/rooms/${GROUP}/messages?after=${after}&limit=2`)).json()) as { messages: { id: number }[]; hasMore: boolean };
      collected.push(...page.messages.map((m) => m.id));
      if (!page.hasMore) break;
      after = page.messages.at(-1)!.id;
    }
    expect(collected).toEqual(missed);
  });

  it('không cursor: tin mới nhất; before: trang cũ hơn; lỗi query', async () => {
    const a = await as(LAN, GROUP);
    for (let i = 1; i <= 5; i++) await a.post(GROUP, `<p>${i}</p>`);
    const latest = (await (await fetch(`${server.url}/api/rooms/${GROUP}/messages?limit=2`)).json()) as { messages: { id: number; html: string }[]; hasMore: boolean };
    expect(latest.messages.map((m) => m.html)).toEqual(['<p>4</p>', '<p>5</p>']);
    expect(latest.hasMore).toBe(true);
    const older = (await (await fetch(`${server.url}/api/rooms/${GROUP}/messages?before=${latest.messages[0]!.id}`)).json()) as { messages: { html: string }[] };
    expect(older.messages.map((m) => m.html)).toEqual(['<p>1</p>', '<p>2</p>', '<p>3</p>']);
    expect((await fetch(`${server.url}/api/rooms/${GROUP}/messages?after=1&before=2`)).status).toBe(400);
    expect((await fetch(`${server.url}/api/rooms/khong-co/messages`)).status).toBe(404);
  });
});
