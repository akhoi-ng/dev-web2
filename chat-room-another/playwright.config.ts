import { defineConfig } from '@playwright/test';

/**
 * E2E chạy server riêng ở cổng 3001 trên database songchat_test và thư mục tệp data/uploads-e2e,
 * không đụng dữ liệu dev. Cần `npm run db:local` đang chạy.
 * Trình duyệt: `npx playwright install chromium`, hoặc dùng Edge/Chrome có sẵn: PW_CHANNEL=msedge
 */
const TEST_DB = process.env.TEST_DATABASE_URL ?? 'postgresql://songchat:songchat@localhost:55434/songchat_test?schema=songchat';
const PORT = 3001;

export default defineConfig({
  testDir: 'e2e',
  timeout: 60_000,
  expect: { timeout: 10_000 },
  fullyParallel: false,
  workers: 1,
  reporter: [['list']],
  globalSetup: './e2e/global-setup.ts',
  use: {
    baseURL: `http://localhost:${PORT}`,
    channel: process.env.PW_CHANNEL || undefined,
    viewport: { width: 1360, height: 820 },
    trace: 'retain-on-failure',
  },
  webServer: {
    command: 'npx tsx server.ts',
    url: `http://localhost:${PORT}/api/health`,
    reuseExistingServer: false,
    timeout: 90_000,
    env: {
      PORT: String(PORT),
      DATABASE_URL: TEST_DB,
      ALLOWED_ORIGINS: `http://localhost:${PORT}`,
      UPLOAD_DIR: './data/uploads-e2e',
      CLEANUP_INTERVAL_MS: '0',
      LOG_SILENT: '1',
    },
  },
});
