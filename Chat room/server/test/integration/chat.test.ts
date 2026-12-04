import type { PrismaClient } from "@prisma/client";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import type { RunningServer } from "../../src/bootstrap.js";
import { TestClient, resetTestDb, sleep, startTestServer, testConfig } from "./helpers.js";

let server: RunningServer;
let prisma: PrismaClient;
const clients: TestClient[] = [];

async function client(room?: string, name = "Tester"): Promise<TestClient> {
  const c = await TestClient.connect(server);
  clients.push(c);
  if (room) await c.join(room, name);
  return c;
}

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

describe("kết nối và tham gia phòng", () => {
  it("mỗi connection nhận connectionId riêng qua hello", async () => {
    const a = await client();
    const b = await client();
    expect(a.connectionId).toMatch(/^c-/);
    expect(a.connectionId).not.toBe(b.connectionId);
  });

  it("join phòng không tồn tại bị từ chối", async () => {
    const a = await client();
    a.send({ type: "room:join", data: { roomId: "khong-co", displayName: "An" } });
    const f = await a.next((x) => x.type === "error");
    expect(f).toMatchObject({ type: "error", data: { code: "ROOM_NOT_FOUND", requestType: "room:join" } });
  });

  it("display name rỗng bị từ chối", async () => {
    const a = await client();
    a.send({ type: "room:join", data: { roomId: "web", displayName: "   " } });
    expect(await a.next((x) => x.type === "error")).toMatchObject({ data: { code: "BAD_FRAME" } });
  });

  it("disconnect thì server dọn membership", async () => {
    const a = await client("web");
    expect(server.hub.snapshot().rooms.web).toContain(a.connectionId);
    await a.close();
    await sleep(50);
    expect(server.hub.snapshot().rooms.web ?? []).not.toContain(a.connectionId);
    expect(server.hub.snapshot().connections.map((c) => c.id)).not.toContain(a.connectionId);
  });

  it("origin lạ bị từ chối khi upgrade (chống Cross-Site WebSocket Hijacking)", async () => {
    await expect(TestClient.connect(server, { Origin: "https://evil.example" })).rejects.toThrow();
  });

  it("DB lỗi khi join -> server trả error INTERNAL (không im lặng); join lại sau đó thành công", async () => {
    server.config.faults.add("room-join");
    const a = await client();
    a.send({ type: "room:join", data: { roomId: "web", displayName: "An" } });
    expect(await a.next((x) => x.type === "error")).toMatchObject({ data: { code: "INTERNAL", requestType: "room:join" } });
    expect(server.hub.snapshot().rooms.web ?? []).not.toContain(a.connectionId);

    // Fault chỉ làm lỗi lần join đầu của mỗi connection (giống DB lỗi thoáng qua)
    await a.join("web", "An");
    expect(server.hub.snapshot().rooms.web).toContain(a.connectionId);
  });

  it("DB lỗi ngoài transaction khi gửi tin -> vẫn có ack INTERNAL để client gửi lại", async () => {
    const a = await client("web", "An");
    const spy = vi.spyOn(prisma.room, "findUnique").mockRejectedValueOnce(new Error("DB mất kết nối"));
    try {
      const cmid = a.sendMessage("web", "<p>lúc DB lỗi</p>");
      expect(await a.ack(cmid)).toMatchObject({ status: "error", error: { code: "INTERNAL" } });
      expect(await countMessages()).toBe(0);
    } finally {
      spy.mockRestore();
    }
  });
});

describe("lưu trước, phát sau + cô lập phòng", () => {
  it("tin gửi vào phòng chỉ tới các tab cùng phòng; người gửi nhận ack có id server cấp", async () => {
    const a = await client("chung", "An");
    const b = await client("chung", "Bình");
    const c = await client("web", "Chi");

    const cmid = a.sendMessage("chung", "<p>Xin chào <strong>cả lớp</strong></p>");
    const ack = await a.ack(cmid);
    expect(ack).toMatchObject({ status: "ok", duplicate: false });
    if (ack.status !== "ok") throw new Error();
    expect(ack.message.id).toBeTypeOf("number");
    expect(ack.message).toMatchObject({ roomId: "chung", displayName: "An", clientMessageId: cmid, content: { format: "html", version: 1 } });

    const got = await b.next((f) => f.type === "message:new");
    expect(got).toMatchObject({ data: { message: { id: ack.message.id, clientMessageId: cmid } } });

    // Khi ack/message:new tới nơi, bản ghi đã nằm trong DB
    const row = await prisma.message.findUnique({ where: { id: ack.message.id } });
    expect(row?.contentBody).toBe("<p>Xin chào <strong>cả lớp</strong></p>");

    await sleep(200);
    expect(c.messagesNew()).toHaveLength(0); // phòng khác không nhận được frame nào
    expect(a.messagesNew()).toHaveLength(0); // người gửi đã có bản ghi qua ack
  });

  it("đổi phòng nhiều lần: chỉ ở một phòng, không nhận lặp, không lọt tin phòng cũ", async () => {
    const sender = await client("chung", "An");
    const webSender = await client("web", "Dũng");
    const hopper = await client(undefined, "Chi");
    for (const room of ["chung", "web", "chung", "web", "chung"]) await hopper.join(room, "Chi");
    // Cố ý không gửi room:leave ở các lần đổi: server vẫn tự rời phòng cũ
    expect(server.hub.snapshot().connections.find((c) => c.id === hopper.connectionId)?.roomId).toBe("chung");
    expect(server.hub.snapshot().rooms.web).not.toContain(hopper.connectionId);

    const id1 = sender.sendMessage("chung", "<p>tin chung</p>");
    await sender.ack(id1);
    const id2 = webSender.sendMessage("web", "<p>tin web</p>");
    await webSender.ack(id2);
    await sleep(200);
    expect(hopper.messagesNew().map((m) => m.clientMessageId)).toEqual([id1]);

    await hopper.leave("chung");
    const id3 = sender.sendMessage("chung", "<p>sau khi leave</p>");
    await sender.ack(id3);
    await sleep(150);
    expect(hopper.messagesNew()).toHaveLength(1);
  });

  it("giả mạo frame gửi vào phòng chưa join -> NOT_IN_ROOM, không lưu, không phát", async () => {
    const victim = await client("chung", "Bình");
    const attacker = await client("web", "Mallory");
    const cmid = attacker.sendMessage("chung", "<p>tin giả mạo</p>");
    expect(await attacker.ack(cmid)).toMatchObject({ status: "error", error: { code: "NOT_IN_ROOM" } });

    const lurker = await client(undefined, "X"); // chưa join phòng nào
    const cmid2 = lurker.sendMessage("web", "<p>chưa join</p>");
    expect(await lurker.ack(cmid2)).toMatchObject({ status: "error", error: { code: "NOT_IN_ROOM" } });

    await sleep(150);
    expect(await countMessages()).toBe(0);
    expect(victim.messagesNew()).toHaveLength(0);
  });

  it("leave phòng chưa join bị từ chối", async () => {
    const a = await client("web");
    a.send({ type: "room:leave", data: { roomId: "chung" } });
    expect(await a.next((f) => f.type === "error")).toMatchObject({ data: { code: "NOT_IN_ROOM" } });
  });

  it("DB lỗi khi ghi -> ack lỗi, KHÔNG phát; gửi lại sau khi DB ổn thì phát đúng một lần", async () => {
    const a = await client("web", "An");
    const b = await client("web", "Bình");
    server.config.faults.add("message-insert");
    const cmid = a.sendMessage("web", "<p>lúc DB lỗi</p>");
    expect(await a.ack(cmid)).toMatchObject({ status: "error", error: { code: "INTERNAL" } });
    await sleep(150);
    expect(b.messagesNew()).toHaveLength(0);
    expect(await countMessages()).toBe(0);

    server.config.faults.clear();
    a.sendMessage("web", "<p>lúc DB lỗi</p>", { clientMessageId: cmid });
    expect(await a.ack(cmid)).toMatchObject({ status: "ok", duplicate: false });
    await b.next((f) => f.type === "message:new");
    expect(b.messagesNew()).toHaveLength(1);
  });
});

describe("chống trùng theo clientMessageId", () => {
  it("gửi lặp cùng clientMessageId: DB chỉ 1 bản ghi, ack trả bản ghi cũ, không phát lại", async () => {
    const a = await client("web", "An");
    const b = await client("web", "Bình");
    const cmid = crypto.randomUUID();
    const acks = [];
    for (let i = 0; i < 3; i++) {
      a.sendMessage("web", `<p>lần ${i}</p>`, { clientMessageId: cmid });
      acks.push(await a.ack(cmid));
    }
    expect(acks.map((x) => x.status === "ok" && x.duplicate)).toEqual([false, true, true]);
    const ids = new Set(acks.map((x) => (x.status === "ok" ? x.message.id : -1)));
    expect(ids.size).toBe(1);
    // Bản ghi cũ được giữ nguyên (lần gửi đầu thắng)
    expect(acks[2]).toMatchObject({ message: { content: { body: "<p>lần 0</p>" } } });
    await sleep(200);
    expect(await countMessages({ clientMessageId: cmid })).toBe(1);
    expect(b.messagesNew()).toHaveLength(1);
  });

  it("nhiều connection gửi đồng thời cùng clientMessageId: vẫn 1 bản ghi, phát 1 lần", async () => {
    const observer = await client("chung", "Obs");
    const senders = await Promise.all(Array.from({ length: 6 }, (_, i) => client("chung", `S${i}`)));
    const cmid = crypto.randomUUID();
    senders.forEach((s) => s.sendMessage("chung", "<p>đồng thời</p>", { clientMessageId: cmid }));
    const acks = await Promise.all(senders.map((s) => s.ack(cmid)));
    expect(acks.every((x) => x.status === "ok")).toBe(true);
    expect(acks.filter((x) => x.status === "ok" && !x.duplicate)).toHaveLength(1);
    await sleep(200);
    expect(await countMessages({ clientMessageId: cmid })).toBe(1);
    expect(observer.messagesNew()).toHaveLength(1);
  });

  it("mất ack (FAULT drop-ack): client gửi lại cùng id -> nhận bản ghi cũ, phòng không thấy trùng", async () => {
    const a = await client("web", "An");
    const b = await client("web", "Bình");
    server.config.faults.add("drop-ack");
    const cmid = a.sendMessage("web", "<p>ack bị mất</p>");
    await expect(a.ack(cmid, 400)).rejects.toThrow(/Hết/);
    const first = await b.next((f) => f.type === "message:new");

    a.sendMessage("web", "<p>ack bị mất</p>", { clientMessageId: cmid });
    const ack = await a.ack(cmid);
    expect(ack).toMatchObject({ status: "ok", duplicate: true });
    if (first.type === "message:new" && ack.status === "ok") expect(ack.message.id).toBe(first.data.message.id);
    await sleep(150);
    expect(b.messagesNew()).toHaveLength(1);
    expect(await countMessages()).toBe(1);
  });

  it("dùng lại clientMessageId ở phòng khác -> CLIENT_ID_CONFLICT", async () => {
    const a = await client("web", "An");
    const cmid = a.sendMessage("web", "<p>x</p>");
    await a.ack(cmid);
    await a.join("chung", "An");
    a.sendMessage("chung", "<p>x</p>", { clientMessageId: cmid });
    expect(await a.ack(cmid)).toMatchObject({ status: "error", error: { code: "CLIENT_ID_CONFLICT" } });
    expect(await countMessages()).toBe(1);
  });
});

describe("nội dung: validate + sanitize trên server", () => {
  const xss: [string, string][] = [
    ['<p>a<img src=x onerror="alert(1)"></p>', "<p>a</p>"],
    ['<p><a href="javascript:alert(1)">bấm</a></p>', "<p><a>bấm</a></p>"],
    ["<p>b</p><script>alert(1)</script>", "<p>b</p>"],
    ['<p>c</p><iframe src="https://evil.example"></iframe>', "<p>c</p>"],
    ['<p style="color:red" onmouseover="x()">d</p>', "<p>d</p>"],
  ];

  it.each(xss)("gửi thẳng qua WS %s -> lưu và phát bản đã làm sạch", async (payload, expected) => {
    const a = await client("web", "Mallory");
    const b = await client("web", "Bình");
    const cmid = a.sendMessage("web", payload);
    const ack = await a.ack(cmid);
    expect(ack).toMatchObject({ status: "ok", message: { content: { body: expected } } });
    const got = await b.next((f) => f.type === "message:new");
    expect(got).toMatchObject({ data: { message: { content: { body: expected } } } });
    const row = await prisma.message.findFirstOrThrow({ where: { clientMessageId: cmid } });
    expect(row.contentBody).toBe(expected);
    expect(row.contentBody).not.toMatch(/onerror|javascript:|<script|<iframe|style=|onmouseover/i);
  });

  it.each(["<p></p>", "<p>   </p>", "<p>&nbsp;</p>", "<p><br></p>", "<script>alert(1)</script>", "<img src=x onerror=alert(1)>"])(
    "tin rỗng %j bị từ chối",
    async (body) => {
      const a = await client("web");
      const cmid = a.sendMessage("web", body);
      expect(await a.ack(cmid)).toMatchObject({ status: "error", error: { code: "EMPTY_MESSAGE" } });
      expect(await countMessages()).toBe(0);
    },
  );

  it("nội dung > 10 KB bị từ chối nguyên tin", async () => {
    const a = await client("web");
    const cmid = a.sendMessage("web", `<p>${"x".repeat(11 * 1024)}</p>`);
    expect(await a.ack(cmid)).toMatchObject({ status: "error", error: { code: "PAYLOAD_TOO_LARGE" } });
  });

  it("frame > 64 KB: server đóng connection (1009)", async () => {
    const a = await client("web");
    a.sendMessage("web", `<p>${"x".repeat(70 * 1024)}</p>`);
    await sleep(300);
    expect(a.closeCode).toBe(1009);
  });

  it("frame hỏng không làm sập connection", async () => {
    const a = await client("web");
    a.send("không phải json");
    expect(await a.next((f) => f.type === "error")).toMatchObject({ data: { code: "BAD_FRAME" } });
    a.send({ type: "room:delete", data: { roomId: "web" } });
    expect(await a.next((f) => f.type === "error")).toMatchObject({ data: { code: "BAD_FRAME" } });
    a.ws.send(Buffer.from([1, 2, 3]), { binary: true });
    expect(await a.next((f) => f.type === "error")).toMatchObject({ data: { code: "BAD_FRAME" } });
    a.send({ type: "message:send", data: { roomId: "web", clientMessageId: crypto.randomUUID(), content: { format: "markdown", version: 1, body: "x" } } });
    expect(await a.next((f) => f.type === "ack")).toMatchObject({ data: { status: "error", error: { code: "BAD_FRAME" } } });
    // Vẫn gửi được tin hợp lệ
    const cmid = a.sendMessage("web", "<p>vẫn sống</p>");
    expect(await a.ack(cmid)).toMatchObject({ status: "ok" });
  });
});

describe("lịch sử qua HTTP và đồng bộ phần bỏ lỡ", () => {
  it("tab mất kết nối rồi tải ?after=<lastId> -> đủ tin, đúng thứ tự, không trùng", async () => {
    const a = await client("web", "An");
    let b = await client("web", "Bình");
    const c1 = a.sendMessage("web", "<p>1</p>");
    await a.ack(c1);
    const seen = await b.next((f) => f.type === "message:new");
    const lastId = seen.type === "message:new" ? seen.data.message.id : 0;

    await b.close(); // mất mạng
    const missed: string[] = [];
    for (let i = 2; i <= 6; i++) {
      const cmid = a.sendMessage("web", `<p>${i}</p>`);
      await a.ack(cmid);
      missed.push(cmid);
    }

    // Nối lại: join trước, rồi tải phần bỏ lỡ theo trang nhỏ (limit=2) cho tới hết
    b = await client("web", "Bình");
    const collected: { id: number; clientMessageId: string }[] = [];
    let after = lastId;
    for (;;) {
      const res = await fetch(`${server.url}/api/rooms/web/messages?after=${after}&limit=2`);
      const page = (await res.json()) as { messages: { id: number; clientMessageId: string }[]; hasMore: boolean };
      collected.push(...page.messages);
      if (!page.hasMore) break;
      after = page.messages.at(-1)!.id;
    }
    expect(collected.map((m) => m.clientMessageId)).toEqual(missed);
    const ids = collected.map((m) => m.id);
    expect([...ids].sort((x, y) => x - y)).toEqual(ids);
    expect(new Set(ids).size).toBe(ids.length);
  });

  it("không cursor: N tin mới nhất; before: trang cũ hơn", async () => {
    const a = await client("chung", "An");
    for (let i = 1; i <= 5; i++) await a.ack(a.sendMessage("chung", `<p>${i}</p>`));
    const latest = (await (await fetch(`${server.url}/api/rooms/chung/messages?limit=2`)).json()) as {
      messages: { id: number; content: { body: string } }[];
      hasMore: boolean;
    };
    expect(latest.messages.map((m) => m.content.body)).toEqual(["<p>4</p>", "<p>5</p>"]);
    expect(latest.hasMore).toBe(true);
    const older = (await (await fetch(`${server.url}/api/rooms/chung/messages?before=${latest.messages[0]!.id}&limit=10`)).json()) as {
      messages: { content: { body: string } }[];
      hasMore: boolean;
    };
    expect(older.messages.map((m) => m.content.body)).toEqual(["<p>1</p>", "<p>2</p>", "<p>3</p>"]);
    expect(older.hasMore).toBe(false);
  });

  it("lịch sử mỗi phòng tách biệt", async () => {
    const a = await client("chung", "An");
    const b = await client("web", "Bình");
    await a.ack(a.sendMessage("chung", "<p>c</p>"));
    await b.ack(b.sendMessage("web", "<p>w</p>"));
    const chung = (await (await fetch(`${server.url}/api/rooms/chung/messages`)).json()) as { messages: { roomId: string }[] };
    expect(chung.messages.every((m) => m.roomId === "chung")).toBe(true);
    expect(chung.messages).toHaveLength(1);
  });

  it("query sai -> 400, phòng không có -> 404", async () => {
    expect((await fetch(`${server.url}/api/rooms/web/messages?after=abc`)).status).toBe(400);
    expect((await fetch(`${server.url}/api/rooms/web/messages?limit=1000`)).status).toBe(400);
    expect((await fetch(`${server.url}/api/rooms/nope/messages`)).status).toBe(404);
  });
});
