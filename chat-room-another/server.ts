/**
 * Sóng Chat - điểm khởi động server.
 *   npm run dev     HTTP API + WebSocket + Vite (HMR) trên cùng cổng 3000
 *   npm start       phục vụ bản build dist/ (chạy `npm run build` trước)
 *
 * Mã nguồn server nằm trong thư mục server/. Đặc tả: DESIGN.md.
 */
import { ConfigError, loadEnvFile, readConfig } from './server/config.ts';
import { startServer } from './server/bootstrap.ts';
import { log } from './server/log.ts';
import { WS_PATH } from './server/hub.ts';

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
log.info(`Sóng Chat server đang chạy tại ${running.url} (WebSocket ${WS_PATH})`, {
  mode: config.production ? 'production (dist/)' : 'development (Vite)',
  uploadDir: config.uploadDir,
  faults: [...config.faults],
});

let closing = false;
const shutdown = async (signal: string) => {
  if (closing) return;
  closing = true;
  log.info(`Nhận ${signal}, đang tắt server…`);
  await running.close().catch((err) => log.error('tắt server lỗi', err));
  process.exit(0);
};
process.on('SIGINT', () => void shutdown('SIGINT'));
process.on('SIGTERM', () => void shutdown('SIGTERM'));
