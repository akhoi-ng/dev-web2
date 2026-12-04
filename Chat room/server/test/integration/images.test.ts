import fs from "node:fs/promises";
import path from "node:path";
import type { PrismaClient } from "@prisma/client";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from "vitest";
import type { RunningServer } from "../../src/bootstrap.js";
import { cleanupUnattachedImages } from "../../src/images/service.js";
import { TestClient, makeImage, resetTestDb, sleep, startTestServer, testConfig, upload } from "./helpers.js";

let server: RunningServer;
let prisma: PrismaClient;
const clients: TestClient[] = [];

async function client(room: string, name = "Tester"): Promise<TestClient> {
  const c = await TestClient.connect(server);
  clients.push(c);
  await c.join(room, name);
  return c;
}

async function filesInStore(): Promise<string[]> {
  return (await server.storage.list()).map((f) => f.key);
}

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

describe("POST /api/images", () => {
  it.each(["png", "jpeg", "webp"] as const)("nhận %s: lưu file WebP với storageKey ngẫu nhiên, bản ghi 'unattached'", async (fmt) => {
    const { status, body } = await upload(server, await makeImage(fmt, 64, 48), `ảnh gốc.${fmt}`, `image/${fmt}`);
    expect(status).toBe(201);
    expect(body.image).toMatchObject({ mimeType: "image/webp", width: 64, height: 48 });
    const row = await prisma.image.findUniqueOrThrow({ where: { id: body.image!.id } });
    expect(row.status).toBe("unattached");
    expect(row.storageKey).toMatch(/^[0-9a-f]{2}\/[0-9a-f]{32}\.webp$/);
    expect(row.storageKey).not.toContain(row.id);
    expect(body.image!.url).toBe(`/uploads/${row.storageKey}`);
    expect(await filesInStore()).toEqual([row.storageKey]);

    const res = await fetch(`${server.url}${body.image!.url}`);
    expect(res.status).toBe(200);
    expect(res.headers.get("content-type")).toBe("image/webp");
    expect(res.headers.get("x-content-type-options")).toBe("nosniff");
  });

  it("file .txt đổi đuôi .png (khai báo image/png) -> 415, không ghi DB, không ghi file", async () => {
    const fake = Buffer.from("Day la file text, chi doi ten thanh .png\n".repeat(20));
    const { status, body } = await upload(server, fake, "fake.png", "image/png");
    expect(status).toBe(415);
    expect(body.error?.code).toBe("UNSUPPORTED_TYPE");
    expect(await prisma.image.count()).toBe(0);
    expect(await filesInStore()).toEqual([]);
  });

  it("chữ ký PNG nhưng nội dung hỏng -> 422", async () => {
    const png = await makeImage("png");
    const broken = Buffer.concat([png.subarray(0, 20), Buffer.alloc(500, 0x42)]);
    const { status, body } = await upload(server, broken);
    expect(status).toBe(422);
    expect(body.error?.code).toBe("INVALID_IMAGE");
    expect(await prisma.image.count()).toBe(0);
  });

  it("file > 5 MB -> 413", async () => {
    const big = Buffer.concat([await makeImage("png"), Buffer.alloc(5 * 1024 * 1024 + 10, 0)]);
    const { status, body } = await upload(server, big);
    expect(status).toBe(413);
    expect(body.error?.code).toBe("FILE_TOO_LARGE");
    expect(await prisma.image.count()).toBe(0);
  });

  it("không có file / sai tên trường -> 400; không phải multipart -> 415", async () => {
    const form = new FormData();
    form.append("note", "x");
    expect((await fetch(`${server.url}/api/images`, { method: "POST", body: form })).status).toBe(400);
    const wrong = new FormData();
    wrong.append("file", new Blob([new Uint8Array(await makeImage("png"))]), "a.png");
    expect((await fetch(`${server.url}/api/images`, { method: "POST", body: wrong })).status).toBe(400);
    expect((await fetch(`${server.url}/api/images`, { method: "POST", body: "x", headers: { "content-type": "text/plain" } })).status).toBe(415);
  });

  it("đường dẫn ảnh lạ -> 404, không đọc được file ngoài kho", async () => {
    for (const p of ["/uploads/../package.json", "/uploads/ab/..%2F..%2Fpackage.json", "/uploads/..%2F..%2Fpackage.json/x.webp"]) {
      const res = await fetch(`${server.url}${p}`);
      expect(res.status).toBe(404);
      expect(await res.text()).not.toContain("chat-room-server");
    }
    expect((await fetch(`${server.url}/uploads/ab/${"0".repeat(32)}.webp`)).status).toBe(404);
  });
});

describe("gắn ảnh vào tin nhắn (cùng transaction)", () => {
  it("tin chỉ có ảnh hợp lệ; ảnh chuyển 'attached'; message:new mang URL ảnh", async () => {
    const a = await client("web", "An");
    const b = await client("web", "Bình");
    const img = (await upload(server, await makeImage("png"))).body.image!;
    const cmid = a.sendMessage("web", "<p></p>", { imageId: img.id });
    const ack = await a.ack(cmid);
    expect(ack).toMatchObject({ status: "ok", message: { content: { body: "" }, image: { id: img.id, url: img.url } } });
    expect(await b.next((f) => f.type === "message:new")).toMatchObject({ data: { message: { image: { id: img.id } } } });
    const row = await prisma.image.findUniqueOrThrow({ where: { id: img.id } });
    expect(row.status).toBe("attached");
    expect(row.attachedAt).not.toBeNull();
  });

  it("tin có cả chữ và ảnh", async () => {
    const a = await client("chung");
    const img = (await upload(server, await makeImage("jpeg"), "x.jpg", "image/jpeg")).body.image!;
    const ack = await a.ack(a.sendMessage("chung", "<p>ảnh nè</p>", { imageId: img.id }));
    expect(ack).toMatchObject({ status: "ok", message: { content: { body: "<p>ảnh nè</p>" }, image: { id: img.id } } });
  });

  it("dùng lại imageId đã gắn -> IMAGE_ALREADY_ATTACHED, không tạo tin", async () => {
    const a = await client("web");
    const img = (await upload(server, await makeImage("png"))).body.image!;
    await a.ack(a.sendMessage("web", "<p>lần 1</p>", { imageId: img.id }));
    const ack2 = await a.ack(a.sendMessage("web", "<p>lần 2</p>", { imageId: img.id }));
    expect(ack2).toMatchObject({ status: "error", error: { code: "IMAGE_ALREADY_ATTACHED" } });
    expect(await prisma.message.count()).toBe(1);
  });

  it("hai tin tranh nhau cùng một ảnh (đồng thời) -> đúng một tin thành công", async () => {
    const senders = await Promise.all([client("web", "A"), client("web", "B"), client("web", "C")]);
    const img = (await upload(server, await makeImage("png"))).body.image!;
    const ids = senders.map((s) => s.sendMessage("web", "<p>tranh ảnh</p>", { imageId: img.id }));
    const acks = await Promise.all(senders.map((s, i) => s.ack(ids[i]!)));
    expect(acks.filter((x) => x.status === "ok")).toHaveLength(1);
    expect(acks.filter((x) => x.status === "error" && x.error.code === "IMAGE_ALREADY_ATTACHED")).toHaveLength(2);
    expect(await prisma.message.count({ where: { imageId: img.id } })).toBe(1);
  });

  it("imageId không tồn tại -> IMAGE_NOT_FOUND", async () => {
    const a = await client("web");
    const ack = await a.ack(a.sendMessage("web", "<p>x</p>", { imageId: crypto.randomUUID() }));
    expect(ack).toMatchObject({ status: "error", error: { code: "IMAGE_NOT_FOUND" } });
    expect(await prisma.message.count()).toBe(0);
  });

  it("ghi tin lỗi -> rollback: ảnh vẫn 'unattached', gửi lại được", async () => {
    const a = await client("web");
    const img = (await upload(server, await makeImage("png"))).body.image!;
    server.config.faults.add("message-insert");
    const cmid = a.sendMessage("web", "<p>x</p>", { imageId: img.id });
    expect(await a.ack(cmid)).toMatchObject({ status: "error", error: { code: "INTERNAL" } });
    expect((await prisma.image.findUniqueOrThrow({ where: { id: img.id } })).status).toBe("unattached");
    server.config.faults.clear();
    a.sendMessage("web", "<p>x</p>", { clientMessageId: cmid, imageId: img.id });
    expect(await a.ack(cmid)).toMatchObject({ status: "ok", duplicate: false });
  });

  it("gửi lại cùng clientMessageId kèm ảnh đã gắn bởi chính tin đó -> duplicate, không báo lỗi ảnh", async () => {
    const a = await client("web");
    const img = (await upload(server, await makeImage("png"))).body.image!;
    const cmid = a.sendMessage("web", "<p>x</p>", { imageId: img.id });
    await a.ack(cmid);
    a.sendMessage("web", "<p>x</p>", { clientMessageId: cmid, imageId: img.id });
    expect(await a.ack(cmid)).toMatchObject({ status: "ok", duplicate: true });
  });
});

describe("dọn ảnh chưa gắn", () => {
  it("xóa bản ghi + file của ảnh 'unattached' quá hạn; giữ ảnh đã gắn và ảnh còn hạn; xóa file mồ côi", async () => {
    const a = await client("web");
    const attached = (await upload(server, await makeImage("png"))).body.image!;
    await a.ack(a.sendMessage("web", "<p>x</p>", { imageId: attached.id }));
    const stale = (await upload(server, await makeImage("png"))).body.image!;
    const fresh = (await upload(server, await makeImage("png"))).body.image!;
    // Đẩy thời điểm tạo của ảnh đã gắn và ảnh quá hạn về 25 giờ trước
    await prisma.image.updateMany({ where: { id: { in: [attached.id, stale.id] } }, data: { createdAt: new Date(Date.now() - 25 * 3600_000) } });
    const staleKey = (await prisma.image.findUniqueOrThrow({ where: { id: stale.id } })).storageKey;

    // File mồ côi (không có bản ghi), cũ hơn TTL
    const orphanKey = `ff/${"f".repeat(32)}.webp`;
    await server.storage.put(orphanKey, Buffer.from("orphan"));
    const old = new Date(Date.now() - 25 * 3600_000);
    await fs.utimes(path.join(server.storage.root, "ff", `${"f".repeat(32)}.webp`), old, old);

    const result = await cleanupUnattachedImages({ prisma, storage: server.storage }, 24 * 3600_000);
    expect(result).toMatchObject({ expiredRecords: 1, deletedFiles: 1, orphanFiles: 1, failedFiles: [] });
    expect(await prisma.image.findUnique({ where: { id: stale.id } })).toBeNull();
    expect(await server.storage.exists(staleKey)).toBe(false);
    expect(await server.storage.exists(orphanKey)).toBe(false);
    expect(await prisma.image.findUnique({ where: { id: attached.id } })).not.toBeNull();
    expect(await prisma.image.findUnique({ where: { id: fresh.id } })).not.toBeNull();

    // Ảnh đã bị dọn không gắn được nữa
    const ack = await a.ack(a.sendMessage("web", "<p>y</p>", { imageId: stale.id }));
    expect(ack).toMatchObject({ status: "error", error: { code: "IMAGE_NOT_FOUND" } });
    await sleep(10);
  });

  it("dọn với TTL = 0 không xóa file vừa ghi mà chưa có bản ghi (upload đang dở); file đó cũ hơn 1 phút thì mới là mồ côi", async () => {
    const key = `ee/${"e".repeat(32)}.webp`;
    const file = path.join(server.storage.root, "ee", `${"e".repeat(32)}.webp`);
    await server.storage.put(key, Buffer.from("đang upload, chưa ghi DB"));

    const r1 = await cleanupUnattachedImages({ prisma, storage: server.storage }, 0);
    expect(r1.orphanFiles).toBe(0);
    expect(await server.storage.exists(key)).toBe(true);

    const twoMinutesAgo = new Date(Date.now() - 2 * 60_000);
    await fs.utimes(file, twoMinutesAgo, twoMinutesAgo);
    const r2 = await cleanupUnattachedImages({ prisma, storage: server.storage }, 0);
    expect(r2.orphanFiles).toBe(1);
    expect(await server.storage.exists(key)).toBe(false);
  });
});
