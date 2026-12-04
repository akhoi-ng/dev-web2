import fs from "node:fs";
import path from "node:path";
import express, { type NextFunction, type Request, type Response } from "express";
import helmet from "helmet";
import type { PrismaClient } from "@prisma/client";
import { z } from "zod";
import type { Config } from "./config.js";
import { HttpError } from "./errors.js";
import { receiveSingleFile } from "./images/receive.js";
import { storeUploadedImage } from "./images/service.js";
import { log } from "./log.js";
import { listMessages } from "./messages/queries.js";
import { STORAGE_KEY_RE, UPLOADS_PATH, type LocalStorage } from "./storage/local.js";
import type { ChatHub } from "./ws/hub.js";

export interface AppDeps {
  prisma: PrismaClient;
  storage: LocalStorage;
  config: Config;
  hub: () => ChatHub | null;
}

const cursor = z.coerce.number().int().min(0).max(2_147_483_647);
const HistoryQuery = z
  .object({
    after: cursor.optional(),
    before: cursor.optional(),
    limit: z.coerce.number().int().min(1).max(100).default(50),
  })
  .refine((q) => q.after === undefined || q.before === undefined, { message: "Chỉ dùng một trong hai: after hoặc before" });

export function createApp(deps: AppDeps): express.Express {
  const { prisma, storage, config } = deps;
  const app = express();
  app.disable("x-powered-by");
  app.set("query parser", "simple");

  app.use(
    helmet({
      contentSecurityPolicy: {
        directives: {
          defaultSrc: ["'self'"],
          scriptSrc: ["'self'"],
          // Tiptap/ProseMirror đặt style inline trên một số phần tử của editor
          styleSrc: ["'self'", "'unsafe-inline'"],
          imgSrc: ["'self'", "blob:", "data:"],
          connectSrc: ["'self'"],
          objectSrc: ["'none'"],
          frameAncestors: ["'none'"],
          baseUri: ["'self'"],
          formAction: ["'self'"],
        },
      },
    }),
  );

  app.get("/api/health", (_req, res) => {
    res.json({ ok: true });
  });

  app.get("/api/rooms", async (_req, res) => {
    const rooms = await prisma.room.findMany({ orderBy: { createdAt: "asc" }, select: { id: true, name: true } });
    res.json({ rooms });
  });

  app.get("/api/rooms/:roomId/messages", async (req, res) => {
    const roomId = String(req.params.roomId);
    const q = HistoryQuery.safeParse(req.query);
    if (!q.success) throw new HttpError(400, "BAD_QUERY", q.error.issues.map((i) => i.message).join("; "));
    const room = await prisma.room.findUnique({ where: { id: roomId }, select: { id: true } });
    if (!room) throw new HttpError(404, "ROOM_NOT_FOUND", `Phòng "${roomId}" không tồn tại`);
    res.set("Cache-Control", "no-store");
    res.json(await listMessages(prisma, roomId, q.data));
  });

  app.post("/api/images", async (req, res) => {
    const bytes = await receiveSingleFile(req, config.imageMaxBytes);
    const image = await storeUploadedImage(deps, bytes);
    res.status(201).json({ image });
  });

  // Trạng thái membership trong bộ nhớ (để quay video/đối chiếu), tắt trên production
  if (config.env !== "production") {
    app.get("/api/debug/connections", (_req, res) => {
      res.set("Cache-Control", "no-store");
      res.json(deps.hub()?.snapshot() ?? { connections: [], rooms: {} });
    });
  }

  app.use("/api", (_req, _res) => {
    throw new HttpError(404, "NOT_FOUND", "Không có endpoint này");
  });

  // Ảnh: URL dựng từ storage key. Key sai định dạng -> 404, không bao giờ chạm tới đường dẫn ngoài kho.
  app.get(`${UPLOADS_PATH}/:dir/:file`, (req, res, next) => {
    const key = `${req.params.dir}/${req.params.file}`;
    if (!STORAGE_KEY_RE.test(key)) return next(new HttpError(404, "NOT_FOUND", "Không có ảnh này"));
    res.set({
      "Content-Type": "image/webp",
      "X-Content-Type-Options": "nosniff",
      // Key ngẫu nhiên và nội dung không bao giờ đổi -> cache lâu dài
      "Cache-Control": "public, max-age=31536000, immutable",
    });
    res.sendFile(storage.pathFor(key), { dotfiles: "deny", headers: { "Content-Type": "image/webp" } }, (err) => {
      if (err && !res.headersSent) next(new HttpError(404, "NOT_FOUND", "Không có ảnh này"));
    });
  });

  // Bản build của web (npm run build ở web/) -> chạy cả ứng dụng trên một cổng
  if (config.webDistDir && fs.existsSync(path.join(config.webDistDir, "index.html"))) {
    const dist = config.webDistDir;
    app.use(express.static(dist, { index: false, maxAge: "1h" }));
    app.get(/^\/(?!api\/|uploads\/|ws$).*/, (_req, res) => {
      res.sendFile(path.join(dist, "index.html"));
    });
  }

  app.use((err: unknown, _req: Request, res: Response, _next: NextFunction) => {
    if (err instanceof HttpError) {
      if (err.status >= 500) log.error(err.message, err);
      res.status(err.status).json({ error: { code: err.code, message: err.message } });
      return;
    }
    // body-parser / express lỗi có status (ví dụ JSON hỏng)
    const status = (err as { status?: number })?.status;
    if (typeof status === "number" && status >= 400 && status < 500) {
      res.status(status).json({ error: { code: "BAD_REQUEST", message: (err as Error).message } });
      return;
    }
    log.error("unhandled", err);
    res.status(500).json({ error: { code: "INTERNAL", message: "Lỗi máy chủ" } });
  });

  return app;
}
