import { execFileSync } from 'node:child_process';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

/** Migrate + làm sạch + seed database test trước khi chạy E2E. */
export default function globalSetup(): void {
  const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
  const env = {
    ...process.env,
    DATABASE_URL: process.env.TEST_DATABASE_URL ?? 'postgresql://songchat:songchat@localhost:55434/songchat_test?schema=songchat',
    UPLOAD_DIR: './data/uploads-e2e',
  };
  const run = (args: string[]) => execFileSync(process.execPath, args, { cwd: root, env, stdio: 'pipe' });
  run([path.join(root, 'node_modules', 'prisma', 'build', 'index.js'), 'migrate', 'deploy']);
  run([path.join(root, 'node_modules', 'tsx', 'dist', 'cli.mjs'), path.join(root, 'e2e', 'reset-db.ts')]);
}
