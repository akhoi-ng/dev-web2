import express, { type NextFunction, type Request, type RequestHandler, type Response } from 'express';
import multer from 'multer';
import type { PrismaClient } from '@prisma/client';
import { z } from 'zod';
import type { BootstrapPayload } from '../src/types/chat.ts';
import type { Config } from './config.ts';
import { HttpError } from './errors.ts';
import type { ChatHub } from './hub.ts';
import { log } from './log.ts';
import { listMessages } from './messages.ts';
import { listConversations, listDirectory } from './rooms.ts';
import { STORAGE_KEY_RE, type LocalStorage } from './storage.ts';
import { storeUpload } from './uploads.ts';

export interface AppDeps {
  prisma: PrismaClient;
  storage: LocalStorage;
  config: Config;
  hub: () => ChatHub | null;
}

/** Express 4 không tự bắt lỗi của handler async */
const wrap =
  (fn: (req: Request, res: Response) => Promise<void>): RequestHandler =>
  (req, res, next) => {
    fn(req, res).catch(next);
  };

const cursor = z.coerce.number().int().min(0).max(2_147_483_647);
const HistoryQuery = z
  .object({ after: cursor.optional(), before: cursor.optional(), limit: z.coerce.number().int().min(1).max(100).default(50) })
  .refine((q) => q.after === undefined || q.before === undefined, { message: 'Chỉ dùng một trong hai: after hoặc before' });

/** Các route /api. SPA (Vite dev middleware hoặc dist/) được gắn sau trong bootstrap. */
export function createApp(deps: AppDeps): express.Express {
  const { prisma, storage, config } = deps;
  const app = express();
  app.disable('x-powered-by');

  app.use((_req, res, next) => {
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Referrer-Policy', 'same-origin');
    if (config.production) {
      res.setHeader(
        'Content-Security-Policy',
        "default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline' https://fonts.googleapis.com; " +
          "font-src 'self' https://fonts.gstatic.com; img-src 'self' blob: data:; connect-src 'self'; media-src 'self'; " +
          "object-src 'none'; frame-ancestors 'none'; base-uri 'self'; form-action 'self'",
      );
    }
    next();
  });

  app.get('/api/health', (_req, res) => {
    res.json({ ok: true, onlineCount: deps.hub()?.onlineUserIds().length ?? 0 });
  });

  // Khởi tạo client: phòng (kèm câu xem trước), danh bạ, ai đang online. KHÔNG kèm toàn bộ tin nhắn.
  app.get(
    '/api/bootstrap',
    wrap(async (_req, res) => {
      const payload: BootstrapPayload = {
        conversations: await listConversations(prisma),
        directory: await listDirectory(prisma),
        onlineUserIds: deps.hub()?.onlineUserIds() ?? [],
      };
      res.set('Cache-Control', 'no-store').json(payload);
    }),
  );

  app.get(
    '/api/conversations',
    wrap(async (_req, res) => {
      res.set('Cache-Control', 'no-store').json({ conversations: await listConversations(prisma) });
    }),
  );

  app.get(
    '/api/rooms/:roomId/messages',
    wrap(async (req, res) => {
      const q = HistoryQuery.safeParse(req.query);
      if (!q.success) throw new HttpError(400, 'BAD_QUERY', q.error.issues.map((i) => i.message).join('; '));
      const roomId = String(req.params.roomId);
      const room = await prisma.room.findUnique({ where: { id: roomId }, select: { id: true } });
      if (!room) throw new HttpError(404, 'ROOM_NOT_FOUND', `Phòng "${roomId}" không tồn tại`);
      res.set('Cache-Control', 'no-store').json(await listMessages(prisma, roomId, q.data));
    }),
  );

  // Bước 1 của pipeline tệp: multipart, MỘT tệp ở trường "file", giữ trong RAM rồi xác thực nội dung
  const upload = multer({
    storage: multer.memoryStorage(),
    limits: { fileSize: Math.max(config.imageMaxBytes, config.fileMaxBytes), files: 1, fields: 2, parts: 3 },
  });
  app.post('/api/uploads', (req, res, next) => {
    upload.single('file')(req, res, (err: unknown) => {
      if (err) {
        if (err instanceof multer.MulterError) {
          if (err.code === 'LIMIT_FILE_SIZE') return next(new HttpError(413, 'FILE_TOO_LARGE', 'Tệp vượt giới hạn dung lượng.'));
          return next(new HttpError(400, 'BAD_UPLOAD', `Upload không hợp lệ (${err.code}). Gửi đúng một tệp ở trường "file".`));
        }
        return next(new HttpError(400, 'BAD_UPLOAD', 'Không đọc được dữ liệu upload.'));
      }
      const file = req.file;
      if (!file) return next(new HttpError(400, 'NO_FILE', 'Chưa chọn tệp nào để tải lên.'));
      // multer giải mã tên tệp theo latin1; đổi lại UTF-8 cho tên tiếng Việt
      const name = Buffer.from(file.originalname, 'latin1').toString('utf8');
      storeUpload(deps, file.buffer, name)
        .then((attachment) => res.status(201).json({ attachment }))
        .catch(next);
    });
  });

  // Tệp: URL dựng từ storage key; chỉ phục vụ tệp có bản ghi trong DB
  app.get(
    '/api/uploads/:dir/:file',
    wrap(async (req, res) => {
      const key = `${req.params.dir}/${req.params.file}`;
      if (!STORAGE_KEY_RE.test(key)) throw new HttpError(404, 'NOT_FOUND', 'Không tìm thấy tệp tin.');
      const row = await prisma.attachment.findUnique({ where: { storageKey: key } });
      if (!row) throw new HttpError(404, 'NOT_FOUND', 'Không tìm thấy tệp tin.');
      const inline = row.kind === 'image' && req.query.download !== '1';
      const encoded = encodeURIComponent(row.originalName);
      res.set({
        'Content-Type': row.mimeType,
        'Content-Disposition': `${inline ? 'inline' : 'attachment'}; filename="${row.originalName.replace(/[^\x20-\x7e]|"/g, '_')}"; filename*=UTF-8''${encoded}`,
        // Tệp người dùng tải lên không bao giờ được chạy script, kể cả khi mở trực tiếp
        'Content-Security-Policy': "default-src 'none'; img-src 'self'; media-src 'self'; style-src 'unsafe-inline'; sandbox",
        'Cache-Control': 'private, max-age=3600',
      });
      await new Promise<void>((resolve, reject) =>
        res.sendFile(storage.pathFor(key), { dotfiles: 'deny', headers: { 'Content-Type': row.mimeType } }, (err) => (err ? reject(err) : resolve())),
      ).catch(() => {
        if (!res.headersSent) throw new HttpError(404, 'NOT_FOUND', 'Không tìm thấy tệp tin.');
      });
    }),
  );

  if (!config.production) {
    app.get('/api/debug/connections', (_req, res) => {
      res.set('Cache-Control', 'no-store').json(deps.hub()?.snapshot() ?? { connections: [], rooms: {} });
    });
  }

  app.use('/api', (_req, _res, next) => next(new HttpError(404, 'NOT_FOUND', 'Không có endpoint này')));

  return app;
}

/** Gắn sau cùng (sau Vite/SPA) */
export function errorHandler(err: unknown, _req: Request, res: Response, _next: NextFunction): void {
  if (err instanceof HttpError) {
    if (err.status >= 500) log.error(err.message, err);
    res.status(err.status).json({ error: { code: err.code, message: err.message } });
    return;
  }
  log.error('unhandled', err);
  res.status(500).json({ error: { code: 'INTERNAL', message: 'Lỗi máy chủ' } });
}
