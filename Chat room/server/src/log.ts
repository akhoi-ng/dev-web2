/** Log tối giản dạng một dòng. LOG_SILENT=1 (integration test) tắt mọi log trừ lỗi. */
const silent = () => process.env.LOG_SILENT === "1";

function line(level: string, msg: string, extra?: Record<string, unknown>): string {
  const time = new Date().toISOString();
  return extra ? `${time} ${level} ${msg} ${JSON.stringify(extra)}` : `${time} ${level} ${msg}`;
}

export const log = {
  info(msg: string, extra?: Record<string, unknown>) {
    if (!silent()) console.log(line("INFO ", msg, extra));
  },
  warn(msg: string, extra?: Record<string, unknown>) {
    if (!silent()) console.warn(line("WARN ", msg, extra));
  },
  error(msg: string, err?: unknown, extra?: Record<string, unknown>) {
    if (silent() && process.env.LOG_ERRORS !== "1") return;
    const detail = err instanceof Error ? (err.stack ?? err.message) : err === undefined ? "" : String(err);
    console.error(line("ERROR", msg, extra), detail);
  },
};
