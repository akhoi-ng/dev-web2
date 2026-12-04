import fs from 'node:fs/promises';
import { afterAll, describe, expect, it } from 'vitest';
import type { RunningServer } from '../../server/bootstrap.ts';
import type { Config } from '../../server/config.ts';
import { GROUP, LAN, TestClient, makeImage, resetTestDb, startTestServer, testConfig, uploadOk } from './helpers.ts';

let config: Config;
let server: RunningServer | null = null;

afterAll(async () => {
  await server?.close();
  if (config) await fs.rm(config.uploadDir, { recursive: true, force: true });
});

describe('restart server', () => {
  it('tin, reaction và tệp còn nguyên sau khi tắt/bật; membership cũ mất, client join lại', async () => {
    config = await testConfig();
    server = await startTestServer(config);
    await resetTestDb(server.prisma);

    const a = await TestClient.as(server, LAN, GROUP);
    const img = await uploadOk(server, await makeImage('png'), 'x.png');
    const id = await a.post(GROUP, '<p>trước khi restart</p>', { attachments: [{ id: img.id }] });
    a.send({ type: 'message:react', data: { roomId: GROUP, messageId: id, emoji: '🔥' } });
    await a.next('message:reacted');

    await server.close();
    server = null;
    await new Promise((r) => setTimeout(r, 100));
    expect(a.closeCode).not.toBeNull();

    server = await startTestServer(config);
    expect(server.hub.snapshot()).toEqual({ connections: [], rooms: {} });
    const hist = (await (await fetch(`${server.url}/api/rooms/${GROUP}/messages`)).json()) as {
      messages: { id: number; html: string; reactions: unknown[]; attachments: { url: string }[] }[];
    };
    expect(hist.messages).toHaveLength(1);
    expect(hist.messages[0]).toMatchObject({ id, html: '<p>trước khi restart</p>', reactions: [{ emoji: '🔥', userIds: [LAN.id] }] });
    expect((await fetch(`${server.url}${hist.messages[0]!.attachments[0]!.url}`)).status).toBe(200);

    const b = await TestClient.as(server, LAN, GROUP);
    expect(await b.post(GROUP, '<p>sau restart</p>')).toBeGreaterThan(id);
    await b.close();
  });
});
