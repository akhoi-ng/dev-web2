import { defineConfig } from "vitest/config";

export default defineConfig({
  test: {
    environment: "node",
    include: ["test/**/*.test.ts"],
    testTimeout: 30_000,
    hookTimeout: 60_000,
    // Integration test dùng chung database chat_test: chạy từng file một
    fileParallelism: false,
    env: { LOG_SILENT: "1" },
  },
});
