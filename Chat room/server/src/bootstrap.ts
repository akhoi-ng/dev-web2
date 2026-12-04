import http from "node:http";
import type { AddressInfo } from "node:net";
import { PrismaClient } from "@prisma/client";
import { createApp } from "./app.js";
import type { Config } from "./config.js";
import { cleanupUnattachedImages } from "./images/service.js";
import { log } from "./log.js";
import { LocalStorage } from "./storage/local.js";
import { ChatHub } from "./ws/hub.js";

export interface RunningServer {
  url: string;
  port: number;
  prisma: PrismaClient;
  storage: LocalStorage;
  hub: ChatHub;
  config: Config;
  close(): Promise<void>;
}

/** Dựng toàn bộ server (HTTP + WebSocket + job dọn ảnh). Dùng chung cho CLI và integration test. */
export async function startServer(config: Config, opts: { port?: number } = {}): Promise<RunningServer> {
  const prisma = new PrismaClient({ datasourceUrl: config.databaseUrl });
  await prisma.$connect();
  const storage = new LocalStorage(config.uploadDir);
  await storage.init();

  let hub: ChatHub | null = null;
  const app = createApp({ prisma, storage, config, hub: () => hub });
  const server = http.createServer(app);
  hub = new ChatHub({ prisma, config });
  hub.attach(server);

  let cleanupTimer: NodeJS.Timeout | null = null;
  if (config.cleanupIntervalMs > 0) {
    const run = () =>
      cleanupUnattachedImages({ prisma, storage }, config.unattachedTtlMs).catch((err) => log.error("cleanup job lỗi", err));
    cleanupTimer = setInterval(run, config.cleanupIntervalMs);
    cleanupTimer.unref();
    void run();
  }

  await new Promise<void>((resolve, reject) => {
    server.once("error", reject);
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
      server.closeAllConnections();
      await new Promise<void>((resolve) => server.close(() => resolve()));
      await prisma.$disconnect();
    },
  };
}
