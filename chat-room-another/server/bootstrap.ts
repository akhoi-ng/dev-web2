import fs from 'node:fs';
import http from 'node:http';
import type { AddressInfo } from 'node:net';
import path from 'node:path';
import express from 'express';
import { PrismaClient } from '@prisma/client';
import { createApp, errorHandler } from './app.ts';
import { ROOT_DIR, type Config } from './config.ts';
import { ChatHub } from './hub.ts';
import { log } from './log.ts';
import { LocalStorage } from './storage.ts';
import { cleanupUnattached } from './uploads.ts';

export interface RunningServer {
  url: string;
  port: number;
  prisma: PrismaClient;
  storage: LocalStorage;
  hub: ChatHub;
  config: Config;
  close(): Promise<void>;
}

/**
 * Dựng toàn bộ server: HTTP API + WebSocket + job dọn tệp + giao diện.
 *   ui: 'vite' (dev, HMR chung cổng) | 'dist' (bản build) | 'none' (integration test)
 */
export async function startServer(config: Config, opts: { port?: number; ui?: 'vite' | 'dist' | 'none' } = {}): Promise<RunningServer> {
  const ui = opts.ui ?? (config.production ? 'dist' : 'vite');
  const prisma = new PrismaClient({ datasourceUrl: config.databaseUrl });
  await prisma.$connect();
  const storage = new LocalStorage(config.uploadDir);
  await storage.init();

  let hub: ChatHub | null = null;
  const app = createApp({ prisma, storage, config, hub: () => hub });
  const server = http.createServer(app);
  hub = new ChatHub({ prisma, storage, config });
  hub.attach(server);

  let vite: { close(): Promise<void> } | null = null;
  if (ui === 'vite') {
    const { createServer } = await import('vite');
    // WebSocket HMR của Vite dùng chung cổng với app (đường dẫn khác /ws nên không đụng ChatHub)
    const v = await createServer({
      server: { middlewareMode: true, ws: { server } },
      appType: 'spa',
    });
    app.use(v.middlewares);
    vite = v;
  } else if (ui === 'dist') {
    const distDir = path.resolve(ROOT_DIR, 'dist');
    if (!fs.existsSync(path.join(distDir, 'index.html'))) {
      throw new Error('Chưa có bản build: chạy `npm run build` trước `npm start`.');
    }
    app.use(express.static(distDir, { index: false, maxAge: '1h' }));
    app.get(/^\/(?!api\/|ws$).*/, (_req, res) => res.sendFile(path.join(distDir, 'index.html')));
  }
  app.use(errorHandler);

  let cleanupTimer: NodeJS.Timeout | null = null;
  if (config.cleanupIntervalMs > 0) {
    const run = () => cleanupUnattached({ prisma, storage }, config.unattachedTtlMs).catch((err) => log.error('cleanup job lỗi', err));
    cleanupTimer = setInterval(run, config.cleanupIntervalMs);
    cleanupTimer.unref();
    void run();
  }

  await new Promise<void>((resolve, reject) => {
    server.once('error', reject);
    server.listen(opts.port ?? config.port, () => resolve());
  });
  const port = (server.address() as AddressInfo).port;
  const activeHub = hub;

  return {
    url: `http://localhost:${port}`,
    port,
    prisma,
    storage,
    hub: activeHub,
    config,
    async close() {
      if (cleanupTimer) clearInterval(cleanupTimer);
      await activeHub.close();
      await vite?.close();
      server.closeAllConnections();
      await new Promise<void>((resolve) => server.close(() => resolve()));
      await prisma.$disconnect();
    },
  };
}
