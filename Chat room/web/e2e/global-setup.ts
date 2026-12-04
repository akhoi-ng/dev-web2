import { execFileSync } from "node:child_process";
import path from "node:path";
import { fileURLToPath } from "node:url";

/** Áp migration + seed phòng lên database test trước khi chạy E2E. */
export default function globalSetup(): void {
  const serverDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..", "server");
  const env = {
    ...process.env,
    DATABASE_URL: process.env.TEST_DATABASE_URL ?? "postgresql://chat:chat@localhost:55433/chat_test?schema=chat",
  };
  const prismaBin = path.join(serverDir, "node_modules", "prisma", "build", "index.js");
  const tsxBin = path.join(serverDir, "node_modules", "tsx", "dist", "cli.mjs");
  execFileSync(process.execPath, [prismaBin, "migrate", "deploy"], { cwd: serverDir, env, stdio: "pipe" });
  execFileSync(process.execPath, [tsxBin, "scripts/seed.ts"], { cwd: serverDir, env, stdio: "pipe" });
}
