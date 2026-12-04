import { ConfigError, loadEnvFile, readConfig } from "./config.js";
import { startServer } from "./bootstrap.js";
import { log } from "./log.js";
import { WS_PATH } from "./ws/hub.js";

loadEnvFile();

let config;
try {
  config = readConfig();
} catch (err) {
  if (err instanceof ConfigError) {
    console.error(err.message);
    process.exit(1);
  }
  throw err;
}

const running = await startServer(config);
log.info(`Chat server chạy tại ${running.url} (WebSocket ${WS_PATH})`, {
  env: config.env,
  uploadDir: config.uploadDir,
  faults: [...config.faults],
});

let closing = false;
const shutdown = async (signal: string) => {
  if (closing) return;
  closing = true;
  log.info(`Nhận ${signal}, đang tắt server…`);
  await running.close().catch((err) => log.error("tắt server lỗi", err));
  process.exit(0);
};
process.on("SIGINT", () => void shutdown("SIGINT"));
process.on("SIGTERM", () => void shutdown("SIGTERM"));
