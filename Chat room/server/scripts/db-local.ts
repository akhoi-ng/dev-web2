/**
 * PostgreSQL nhúng cho máy dev (không cần cài PostgreSQL hay Docker):
 *   npm run db:local              khởi động (lần đầu tự khởi tạo cluster + database chat, chat_test)
 *   npm run db:local -- --stop    tắt cluster đang chạy
 *
 * Dữ liệu nằm cố định ở server/data/postgres (đã .gitignore), nên vẫn còn sau khi tắt/bật lại.
 * Đổi bằng DB_LOCAL_DIR / DB_LOCAL_PORT. Cổng mặc định 55433, user/password chat/chat.
 */
import fs from "node:fs/promises";
import path from "node:path";
import EmbeddedPostgres from "embedded-postgres";
import { SERVER_ROOT } from "../src/config.js";

const dataDir = path.resolve(process.env.DB_LOCAL_DIR ?? path.join(SERVER_ROOT, "data", "postgres"));
const port = Number(process.env.DB_LOCAL_PORT ?? 55433);
const user = "chat";
const password = "chat";
const databases = ["chat", "chat_test"];

const pg = new EmbeddedPostgres({
  databaseDir: dataDir,
  port,
  user,
  password,
  persistent: true,
  // Không phụ thuộc locale của máy: database tạo với encoding UTF8
  initdbFlags: ["--encoding=UTF8", "--locale=C"],
});

const fresh = !(await fs
  .access(path.join(dataDir, "PG_VERSION"))
  .then(() => true)
  .catch(() => false));

if (process.argv.includes("--stop")) {
  if (fresh) {
    console.log("Chưa có cluster ở", dataDir);
    process.exit(0);
  }
  await pg.stop();
  console.log("Đã tắt PostgreSQL ở", dataDir);
  process.exit(0);
}

if (fresh) {
  console.log("Khởi tạo cluster mới tại", dataDir);
  await pg.initialise();
}
await pg.start();

const client = pg.getPgClient();
await client.connect();
for (const db of databases) {
  const { rowCount } = await client.query("SELECT 1 FROM pg_database WHERE datname = $1", [db]);
  if (!rowCount) {
    await client.query(`CREATE DATABASE "${db}"`);
    console.log(`Đã tạo database "${db}"`);
  }
}
await client.end();

console.log(
  [
    "",
    "PostgreSQL đang chạy.",
    `  Dữ liệu: ${dataDir}`,
    `  DATABASE_URL=postgresql://${user}:${password}@localhost:${port}/chat?schema=chat`,
    `  TEST_DATABASE_URL=postgresql://${user}:${password}@localhost:${port}/chat_test?schema=chat`,
    "",
    "Lần đầu (terminal khác): npm run db:migrate && npm run db:seed",
    "Tắt: Ctrl+C (hoặc npm run db:local -- --stop)",
    "",
  ].join("\n"),
);

const shutdown = async (signal: string) => {
  console.log(`\nNhận ${signal}, đang tắt PostgreSQL…`);
  await pg.stop().catch(() => {});
  process.exit(0);
};
process.on("SIGINT", () => void shutdown("SIGINT"));
process.on("SIGTERM", () => void shutdown("SIGTERM"));
process.on("SIGHUP", () => void shutdown("SIGHUP"));
// Giữ tiến trình chạy
setInterval(() => {}, 1 << 30);
