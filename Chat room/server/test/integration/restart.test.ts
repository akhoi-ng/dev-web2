import fs from "node:fs/promises";
import { afterAll, describe, expect, it } from "vitest";
import type { RunningServer } from "../../src/bootstrap.js";
import type { Config } from "../../src/config.js";
import { TestClient, makeImage, resetTestDb, startTestServer, testConfig, upload } from "./helpers.js";

let config: Config;
let server: RunningServer | null = null;

afterAll(async () => {
  await server?.close();
  if (config) await fs.rm(config.uploadDir, { recursive: true, force: true });
});

describe("restart server", () => {
  it("tin nhắn và ảnh còn nguyên sau khi tắt/bật server; membership cũ mất, client join lại", async () => {
    config = await testConfig();
    server = await startTestServer(config);
    await resetTestDb(server.prisma);

    const a = await TestClient.connect(server);
    await a.join("web", "An");
    const img = (await upload(server, await makeImage("png"))).body.image!;
    const cmid = a.sendMessage("web", "<p>trước khi restart</p>", { imageId: img.id });
    const ack = await a.ack(cmid);
    expect(ack.status).toBe("ok");

    await server.close();
    server = null;
    // Connection bị đóng khi server tắt
    await new Promise((r) => setTimeout(r, 100));
    expect(a.closeCode).not.toBeNull();

    server = await startTestServer(config);
    expect(server.hub.snapshot()).toEqual({ connections: [], rooms: {} });

    const history = (await (await fetch(`${server.url}/api/rooms/web/messages`)).json()) as {
      messages: { clientMessageId: string; image: { url: string } | null; content: { body: string } }[];
    };
    expect(history.messages).toHaveLength(1);
    expect(history.messages[0]).toMatchObject({ clientMessageId: cmid, content: { body: "<p>trước khi restart</p>" } });
    const imgRes = await fetch(`${server.url}${history.messages[0]!.image!.url}`);
    expect(imgRes.status).toBe(200);
    expect((await imgRes.arrayBuffer()).byteLength).toBeGreaterThan(0);

    // Client mới join lại và gửi tiếp được; id tiếp tục tăng
    const b = await TestClient.connect(server);
    await b.join("web", "An");
    const ack2 = await b.ack(b.sendMessage("web", "<p>sau restart</p>"));
    if (ack.status === "ok" && ack2.status === "ok") expect(ack2.message.id).toBeGreaterThan(ack.message.id);
    await b.close();
  });
});
