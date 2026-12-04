import { defineConfig } from 'vitest/config';

// Tách khỏi vite.config.ts (plugin React/Tailwind không cần cho test server)
export default defineConfig({
  test: {
    environment: 'node',
    include: ['test/**/*.test.ts'],
    testTimeout: 30_000,
    hookTimeout: 60_000,
    // Integration test dùng chung database songchat_test: chạy từng file một
    fileParallelism: false,
    env: { LOG_SILENT: '1' },
  },
});
