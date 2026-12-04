import { defineConfig } from "@playwright/test";

/**
 * E2E chạy trên database chat_test và cổng riêng (API 4101, web 5176), không đụng dữ liệu dev.
 * Cần `npm run db:local` (thư mục server) đang chạy.
 *
 * Trình duyệt: mặc định Chromium của Playwright (`npm run e2e:install` một lần).
 * Không muốn tải: PW_CHANNEL=msedge (Edge có sẵn trên Windows) hoặc PW_CHANNEL=chrome.
 */
const TEST_DB = process.env.TEST_DATABASE_URL ?? "postgresql://chat:chat@localhost:55433/chat_test?schema=chat";
const API_PORT = 4101;
const WEB_PORT = 5176;

export default defineConfig({
  testDir: "e2e",
  timeout: 60_000,
  expect: { timeout: 8_000 },
  fullyParallel: false,
  workers: 1,
  reporter: [["list"]],
  globalSetup: "./e2e/global-setup.ts",
  use: {
    baseURL: `http://localhost:${WEB_PORT}`,
    channel: process.env.PW_CHANNEL || undefined,
    trace: "retain-on-failure",
  },
  webServer: [
    {
      command: "npm run start",
      cwd: "../server",
      url: `http://localhost:${API_PORT}/api/health`,
      reuseExistingServer: false,
      timeout: 60_000,
      env: {
        PORT: String(API_PORT),
        DATABASE_URL: TEST_DB,
        ALLOWED_ORIGINS: `http://localhost:${WEB_PORT}`,
        CLEANUP_INTERVAL_MS: "0",
        LOG_SILENT: "1",
        // Không phục vụ web/dist từ API trong E2E
        WEB_DIST_DIR: "./__none__",
      },
    },
    {
      command: `npx vite --port ${WEB_PORT}`,
      url: `http://localhost:${WEB_PORT}`,
      reuseExistingServer: false,
      timeout: 60_000,
      env: { CHAT_API: `http://localhost:${API_PORT}` },
    },
  ],
});
