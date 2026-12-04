import crypto from 'node:crypto';
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import express from 'express';
import multer from 'multer';
import { WebSocket, WebSocketServer } from 'ws';
import type {
  Attachment,
  ChatMessage,
  ChatStateSnapshot,
  ClientWsEvent,
  Conversation,
  ServerWsEvent,
  UserProfile,
} from './src/types/chat.ts';
import {
  ALLOWED_IMAGE_MIMES,
  MAX_UPLOAD_BYTES,
  sanitizeDisplayFilename,
  toggleMessageReaction,
  validateUploadMetadata,
} from './src/utils/chatLogic.ts';
import { extractPlainText, sanitizeRichHtml } from './src/utils/richText.ts';

const PORT = 3000;
const ROOT_DIR = process.cwd();
const DATA_DIR = path.resolve(ROOT_DIR, 'data');
const STORE_PATH = path.resolve(DATA_DIR, 'chat-store.json');
const UPLOADS_DIR = path.resolve(ROOT_DIR, 'uploads');

fs.mkdirSync(DATA_DIR, { recursive: true });
fs.mkdirSync(UPLOADS_DIR, { recursive: true });

// Ensure real downloadable seed files exist on disk for initial demo conversations
const SEED_DOC_FILE = 'seed-ke-hoach-q4.txt';
const SEED_SPEC_FILE = 'seed-huong-dan-ui.md';
const seedDocPath = path.resolve(UPLOADS_DIR, SEED_DOC_FILE);
const seedSpecPath = path.resolve(UPLOADS_DIR, SEED_SPEC_FILE);

if (!fs.existsSync(seedDocPath)) {
  fs.writeFileSync(
    seedDocPath,
    [
      'KẾ HOẠCH RA MẮT SÓNG CHAT — QUÝ 4',
      '===================================',
      '1. Hoàn thiện trình soạn thảo WYSIWYG trực tiếp cho tin nhắn và ghi chú ảnh.',
      '2. Đồng bộ tin nhắn real-time qua WebSocket trên nhiều thiết bị.',
      '3. Hỗ trợ đính kèm nhiều tệp tin và ảnh chất lượng cao (tối đa 15 MB/tệp).',
      '4. Kiểm thử tương thích giao diện sáng/tối và thiết bị di động.',
    ].join('\n'),
    'utf8'
  );
}

if (!fs.existsSync(seedSpecPath)) {
  fs.writeFileSync(
    seedSpecPath,
    [
      '# Hướng dẫn Hệ thống Thiết kế Sóng Chat',
      '',
      '- **Font chữ hiển thị**: Plus Jakarta Sans',
      '- **Font nội dung**: DM Sans',
      '- **Màu nhấn chính**: `#0068FF`',
      '- **Hỗ trợ giao diện**: Chế độ Sáng & Chế độ Tối đồng bộ.',
    ].join('\n'),
    'utf8'
  );
}

const DEFAULT_DIRECTORY: UserProfile[] = [
  {
    id: 'user-lan-phuong',
    name: 'Lan Phương',
    role: 'Trưởng nhóm Sản phẩm',
    avatarUrl: '/src/assets/images/avatar_current_user_1796354687813.jpg',
    accentColor: '#0068ff',
  },
  {
    id: 'user-minh-anh',
    name: 'Minh Anh',
    role: 'Thiết kế UI/UX',
    avatarUrl: '/src/assets/images/avatar_minh_anh_1796354684845.jpg',
    accentColor: '#0ea5e9',
  },
  {
    id: 'user-quoc-bao',
    name: 'Quốc Bảo',
    role: 'Kỹ sư Frontend',
    avatarUrl: '/src/assets/images/avatar_quoc_bao_1796354685127.jpg',
    accentColor: '#16a34a',
  },
  {
    id: 'user-thao-vy',
    name: 'Thảo Vy',
    role: 'Giám đốc Sáng tạo',
    avatarUrl: '/src/assets/images/avatar_thao_vy_1796354685977.jpg',
    accentColor: '#7c3aed',
  },
];

interface PersistedStore {
  conversations: Conversation[];
  messagesByRoom: Record<string, ChatMessage[]>;
  directory: UserProfile[];
}

function createInitialStore(): PersistedStore {
  const now = Date.now();
  const min = 60 * 1000;

  const conversations: Conversation[] = [
    {
      id: 'room-design-team',
      title: 'Nhóm Thiết Kế Sản Phẩm',
      type: 'group',
      avatarUrl: '/src/assets/images/avatar_minh_anh_1796354684845.jpg',
      subtitle: '4 thành viên · Trao đổi giao diện & tài liệu',
      memberIds: ['user-lan-phuong', 'user-minh-anh', 'user-quoc-bao', 'user-thao-vy'],
      updatedAt: now - 3 * min,
    },
    {
      id: 'room-minh-anh',
      title: 'Minh Anh',
      type: 'direct',
      avatarUrl: '/src/assets/images/avatar_minh_anh_1796354684845.jpg',
      subtitle: 'Thiết kế UI/UX',
      memberIds: ['user-lan-phuong', 'user-minh-anh'],
      updatedAt: now - 14 * min,
    },
    {
      id: 'room-quoc-bao',
      title: 'Quốc Bảo',
      type: 'direct',
      avatarUrl: '/src/assets/images/avatar_quoc_bao_1796354685127.jpg',
      subtitle: 'Kỹ sư Frontend',
      memberIds: ['user-lan-phuong', 'user-quoc-bao'],
      updatedAt: now - 42 * min,
    },
    {
      id: 'room-thao-vy',
      title: 'Thảo Vy',
      type: 'direct',
      avatarUrl: '/src/assets/images/avatar_thao_vy_1796354685977.jpg',
      subtitle: 'Giám đốc Sáng tạo',
      memberIds: ['user-lan-phuong', 'user-thao-vy'],
      updatedAt: now - 125 * min,
    },
  ];

  const seedDocSize = fs.statSync(seedDocPath).size;
  const seedSpecSize = fs.statSync(seedSpecPath).size;

  const messagesByRoom: Record<string, ChatMessage[]> = {
    'room-design-team': [
      {
        id: 'msg-seed-1',
        roomId: 'room-design-team',
        senderId: 'user-minh-anh',
        senderName: 'Minh Anh',
        senderAvatar: '/src/assets/images/avatar_minh_anh_1796354684845.jpg',
        html: '<p>Chào cả nhóm! Mình vừa cập nhật <strong>bản thiết kế giao diện nhắn tin mới</strong> và danh sách hạng mục cần rà soát:</p><ul><li>Trình soạn thảo <em>WYSIWYG</em> hỗ trợ in đậm, in nghiêng, danh sách &amp; trích dẫn</li><li>Chỉnh sửa chữ trực tiếp trên ảnh trước khi gửi</li><li>Đồng bộ tin nhắn real-time qua <code>WebSocket</code></li></ul>',
        plainText:
          'Chào cả nhóm! Mình vừa cập nhật bản thiết kế giao diện nhắn tin mới và danh sách hạng mục cần rà soát: Trình soạn thảo WYSIWYG hỗ trợ in đậm, in nghiêng, danh sách & trích dẫn Chỉnh sửa chữ trực tiếp trên ảnh trước khi gửi Đồng bộ tin nhắn real-time qua WebSocket',
        attachments: [
          {
            id: 'att-seed-doc',
            kind: 'file',
            url: `/api/uploads/${SEED_DOC_FILE}`,
            name: 'Ke-hoach-Ra-mat-Q4.txt',
            mimeType: 'text/plain',
            size: seedDocSize,
          },
        ],
        reactions: [
          { emoji: '🔥', userIds: ['user-quoc-bao', 'user-thao-vy'] },
          { emoji: '👍', userIds: ['user-lan-phuong'] },
        ],
        createdAt: now - 18 * min,
      },
      {
        id: 'msg-seed-2',
        roomId: 'room-design-team',
        senderId: 'user-quoc-bao',
        senderName: 'Quốc Bảo',
        senderAvatar: '/src/assets/images/avatar_quoc_bao_1796354685127.jpg',
        html: '<p>Mình đã nối xong kênh <code>/ws</code> và tải tệp trực tiếp. Mọi người thử mở thêm một tab trình duyệt mới hoặc đổi tài khoản ở góc trái để kiểm tra tốc độ đồng bộ tức thì nhé!</p>',
        plainText:
          'Mình đã nối xong kênh /ws và tải tệp trực tiếp. Mọi người thử mở thêm một tab trình duyệt mới hoặc đổi tài khoản ở góc trái để kiểm tra tốc độ đồng bộ tức thì nhé!',
        attachments: [],
        reactions: [{ emoji: '❤️', userIds: ['user-minh-anh'] }],
        createdAt: now - 9 * min,
      },
      {
        id: 'msg-seed-3',
        roomId: 'room-design-team',
        senderId: 'user-lan-phuong',
        senderName: 'Lan Phương',
        senderAvatar: '/src/assets/images/avatar_current_user_1796354687813.jpg',
        html: '<p>Tuyệt vời! Mình gửi kèm tài liệu quy chuẩn màu sắc và phông chữ. Bạn có thể bấm vào ảnh bên dưới để xem phóng to hoặc dùng nút <strong>Sửa chữ trên ảnh</strong> khi tải ảnh lên.</p>',
        plainText:
          'Tuyệt vời! Mình gửi kèm tài liệu quy chuẩn màu sắc và phông chữ. Bạn có thể bấm vào ảnh bên dưới để xem phóng to hoặc dùng nút Sửa chữ trên ảnh khi tải ảnh lên.',
        attachments: [
          {
            id: 'att-seed-spec',
            kind: 'file',
            url: `/api/uploads/${SEED_SPEC_FILE}`,
            name: 'Huong-dan-Thiet-ke-UI.md',
            mimeType: 'text/markdown',
            size: seedSpecSize,
          },
        ],
        reactions: [],
        createdAt: now - 3 * min,
      },
    ],
    'room-minh-anh': [
      {
        id: 'msg-ma-1',
        roomId: 'room-minh-anh',
        senderId: 'user-minh-anh',
        senderName: 'Minh Anh',
        senderAvatar: '/src/assets/images/avatar_minh_anh_1796354684845.jpg',
        html: '<p>Phương ơi, gửi mình ảnh chụp mới để mình thêm chú thích trực tiếp bằng công cụ <strong>WYSIWYG trên ảnh</strong> nhé!</p>',
        plainText:
          'Phương ơi, gửi mình ảnh chụp mới để mình thêm chú thích trực tiếp bằng công cụ WYSIWYG trên ảnh nhé!',
        attachments: [],
        reactions: [],
        createdAt: now - 14 * min,
      },
    ],
    'room-quoc-bao': [
      {
        id: 'msg-qb-1',
        roomId: 'room-quoc-bao',
        senderId: 'user-quoc-bao',
        senderName: 'Quốc Bảo',
        senderAvatar: '/src/assets/images/avatar_quoc_bao_1796354685127.jpg',
        html: '<blockquote>Đã hoàn tất tối ưu tự động kết nối lại WebSocket khi mạng chập chờn.</blockquote><p>Cậu kiểm tra thử xem độ mượt ổn chưa nhé.</p>',
        plainText:
          'Đã hoàn tất tối ưu tự động kết nối lại WebSocket khi mạng chập chờn. Cậu kiểm tra thử xem độ mượt ổn chưa nhé.',
        attachments: [],
        reactions: [{ emoji: '👍', userIds: ['user-lan-phuong'] }],
        createdAt: now - 42 * min,
      },
    ],
    'room-thao-vy': [
      {
        id: 'msg-tv-1',
        roomId: 'room-thao-vy',
        senderId: 'user-thao-vy',
        senderName: 'Thảo Vy',
        senderAvatar: '/src/assets/images/avatar_thao_vy_1796354685977.jpg',
        html: '<p>Chiều nay 15:00 tụi mình họp chốt giao diện bản chính thức nhé. Nhớ mang theo bản mẫu <mark>chế độ tối</mark> nữa.</p>',
        plainText:
          'Chiều nay 15:00 tụi mình họp chốt giao diện bản chính thức nhé. Nhớ mang theo bản mẫu chế độ tối nữa.',
        attachments: [],
        reactions: [],
        createdAt: now - 125 * min,
      },
    ],
  };

  return {
    conversations,
    messagesByRoom,
    directory: DEFAULT_DIRECTORY,
  };
}

function loadStore(): PersistedStore {
  try {
    if (fs.existsSync(STORE_PATH)) {
      const parsed = JSON.parse(fs.readFileSync(STORE_PATH, 'utf8')) as PersistedStore;
      if (Array.isArray(parsed.conversations) && parsed.messagesByRoom && Array.isArray(parsed.directory)) {
        return parsed;
      }
    }
  } catch (err) {
    console.error('Không thể đọc dữ liệu lưu trữ, khởi tạo dữ liệu mặc định:', err);
  }
  const initial = createInitialStore();
  saveStore(initial);
  return initial;
}

function saveStore(data: PersistedStore): void {
  try {
    fs.writeFileSync(STORE_PATH, JSON.stringify(data, null, 2), 'utf8');
  } catch (err) {
    console.error('Lỗi lưu dữ liệu hội thoại:', err);
  }
}

const store: PersistedStore = loadStore();

// Track active WebSocket connections and their identified user profiles
const clientProfiles = new Map<WebSocket, UserProfile>();

function getOnlineUserIds(): string[] {
  const ids = new Set<string>();
  for (const profile of clientProfiles.values()) {
    ids.add(profile.id);
  }
  return Array.from(ids);
}

function buildStateSnapshot(): ChatStateSnapshot {
  return {
    conversations: store.conversations,
    messagesByRoom: store.messagesByRoom,
    directory: store.directory,
    onlineUserIds: getOnlineUserIds(),
  };
}

function safeSend(ws: WebSocket, event: ServerWsEvent): void {
  if (ws.readyState === WebSocket.OPEN) {
    ws.send(JSON.stringify(event));
  }
}

function broadcast(wss: WebSocketServer, event: ServerWsEvent, exclude?: WebSocket): void {
  const serialized = JSON.stringify(event);
  for (const client of wss.clients) {
    if (client !== exclude && client.readyState === WebSocket.OPEN) {
      client.send(serialized);
    }
  }
}

function isValidAttachmentUrl(url: string): boolean {
  return (
    typeof url === 'string' &&
    (url.startsWith('/api/uploads/') || url.startsWith('/src/assets/images/')) &&
    !url.includes('..')
  );
}

async function startServer() {
  const app = express();
  app.use(express.json({ limit: '1mb' }));

  // Configure safe disk storage for file & image uploads
  const storage = multer.diskStorage({
    destination: (_req, _file, cb) => {
      cb(null, UPLOADS_DIR);
    },
    filename: (_req, file, cb) => {
      const cleanOriginal = sanitizeDisplayFilename(file.originalname);
      const dotIdx = cleanOriginal.lastIndexOf('.');
      const ext = dotIdx >= 0 ? cleanOriginal.slice(dotIdx).toLowerCase() : '';
      const safeExt = /^[.a-z0-9]{2,8}$/.test(ext) ? ext : '';
      cb(null, `${crypto.randomUUID()}${safeExt}`);
    },
  });

  const upload = multer({
    storage,
    limits: {
      fileSize: MAX_UPLOAD_BYTES,
      files: 10,
    },
  });

  app.get('/api/health', (_req, res) => {
    res.json({ ok: true, onlineCount: getOnlineUserIds().length });
  });

  app.get('/api/state', (_req, res) => {
    res.json(buildStateSnapshot());
  });

  app.post('/api/upload', (req, res) => {
    upload.array('files', 10)(req, res, (err) => {
      if (err) {
        const message =
          err instanceof multer.MulterError && err.code === 'LIMIT_FILE_SIZE'
            ? 'Kích thước tệp vượt quá giới hạn 15 MB.'
            : 'Không thể tải tệp lên. Vui lòng thử lại.';
        res.status(400).json({ error: message });
        return;
      }

      const files = (req.files as Express.Multer.File[] | undefined) ?? [];
      if (files.length === 0) {
        res.status(400).json({ error: 'Chưa chọn tệp nào để tải lên.' });
        return;
      }

      const uploaded: Attachment[] = [];
      for (const file of files) {
        const originalName = Buffer.from(file.originalname, 'latin1').toString('utf8');
        const cleanName = sanitizeDisplayFilename(originalName);
        const validation = validateUploadMetadata(cleanName, file.mimetype, file.size);
        if (!validation.ok) {
          // Immediately remove rejected file from disk
          fs.unlink(file.path, () => {});
          res.status(400).json({ error: validation.reason });
          return;
        }

        uploaded.push({
          id: crypto.randomUUID(),
          kind: validation.kind,
          url: `/api/uploads/${encodeURIComponent(file.filename)}`,
          name: cleanName,
          mimeType: file.mimetype || 'application/octet-stream',
          size: file.size,
        });
      }

      res.json({ attachments: uploaded });
    });
  });

  // Confined upload serving route with strict path traversal protection and safe headers
  app.get('/api/uploads/:storedName', (req, res) => {
    const rawName = req.params.storedName;
    if (!rawName || rawName.includes('/') || rawName.includes('\\') || rawName.includes('..')) {
      res.status(400).json({ error: 'Tên tệp không hợp lệ.' });
      return;
    }

    const resolvedPath = path.resolve(UPLOADS_DIR, rawName);
    if (!resolvedPath.startsWith(UPLOADS_DIR + path.sep)) {
      res.status(403).json({ error: 'Truy cập bị từ chối.' });
      return;
    }

    if (!fs.existsSync(resolvedPath) || !fs.statSync(resolvedPath).isFile()) {
      res.status(404).json({ error: 'Không tìm thấy tệp tin.' });
      return;
    }

    const ext = path.extname(resolvedPath).toLowerCase();
    const mimeByExt: Record<string, string> = {
      '.png': 'image/png',
      '.jpg': 'image/jpeg',
      '.jpeg': 'image/jpeg',
      '.webp': 'image/webp',
      '.gif': 'image/gif',
      '.pdf': 'application/pdf',
      '.txt': 'text/plain; charset=utf-8',
      '.md': 'text/markdown; charset=utf-8',
      '.csv': 'text/csv; charset=utf-8',
      '.json': 'application/json; charset=utf-8',
    };
    const contentType = mimeByExt[ext] ?? 'application/octet-stream';
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Content-Type', contentType);

    const downloadName = typeof req.query.name === 'string'
      ? sanitizeDisplayFilename(req.query.name)
      : rawName;

    // Serve only verified raster images inline unless download=1 is requested
    const forceDownload = req.query.download === '1';
    const isSafeInlineImage = ALLOWED_IMAGE_MIMES.has(contentType);
    if (forceDownload || !isSafeInlineImage) {
      res.setHeader(
        'Content-Disposition',
        `attachment; filename="${downloadName.replace(/"/g, '')}"; filename*=UTF-8''${encodeURIComponent(downloadName)}`
      );
    } else {
      res.setHeader('Content-Disposition', 'inline');
    }

    res.sendFile(resolvedPath);
  });

  const server = http.createServer(app);
  const wss = new WebSocketServer({ server, path: '/ws' });

  wss.on('connection', (ws) => {
    // Send authoritative state immediately upon connect
    safeSend(ws, { type: 'state:sync', payload: buildStateSnapshot() });

    ws.on('message', (rawData) => {
      let event: ClientWsEvent;
      try {
        event = JSON.parse(rawData.toString('utf8')) as ClientWsEvent;
      } catch {
        safeSend(ws, { type: 'error', payload: { message: 'Dữ liệu WebSocket không hợp lệ.' } });
        return;
      }

      if (!event || typeof event.type !== 'string') return;

      if (event.type === 'user:join') {
        const incomingUser = event.user;
        if (!incomingUser?.id || !incomingUser?.name) return;
        const cleanUser: UserProfile = {
          id: String(incomingUser.id).slice(0, 64),
          name: String(incomingUser.name).trim().slice(0, 60) || 'Thành viên',
          role: String(incomingUser.role || 'Thành viên').trim().slice(0, 60),
          avatarUrl: isValidAttachmentUrl(incomingUser.avatarUrl)
            ? incomingUser.avatarUrl
            : DEFAULT_DIRECTORY[0].avatarUrl,
          accentColor: /^#[0-9a-fA-F]{6}$/.test(incomingUser.accentColor || '')
            ? incomingUser.accentColor
            : '#0068ff',
        };
        clientProfiles.set(ws, cleanUser);

        // Update directory if profile name/avatar changed or new user joined
        const existingIdx = store.directory.findIndex((u) => u.id === cleanUser.id);
        if (existingIdx >= 0) {
          store.directory[existingIdx] = cleanUser;
        } else {
          store.directory.push(cleanUser);
        }
        saveStore(store);

        broadcast(wss, {
          type: 'presence:updated',
          payload: {
            onlineUserIds: getOnlineUserIds(),
            directory: store.directory,
          },
        });
        return;
      }

      const sender = clientProfiles.get(ws) ?? DEFAULT_DIRECTORY[0];

      if (event.type === 'message:send') {
        const { clientId, roomId, html, attachments, replyToId } = event.payload ?? {};
        const conversation = store.conversations.find((c) => c.id === roomId);
        if (!conversation) {
          safeSend(ws, { type: 'error', payload: { message: 'Cuộc trò chuyện không tồn tại.' } });
          return;
        }

        const safeHtml = sanitizeRichHtml(String(html ?? '').slice(0, 12000));
        const plainText = extractPlainText(safeHtml);
        const safeAttachments: Attachment[] = Array.isArray(attachments)
          ? attachments
              .slice(0, 10)
              .filter((a) => a && isValidAttachmentUrl(a.url))
              .map((a) => ({
                id: String(a.id || crypto.randomUUID()).slice(0, 64),
                kind: a.kind === 'image' ? 'image' : 'file',
                url: a.url,
                name: sanitizeDisplayFilename(String(a.name || 'tep-dinh-kem')),
                mimeType: String(a.mimeType || 'application/octet-stream').slice(0, 120),
                size: Number.isFinite(a.size) ? Math.max(0, Math.min(a.size, MAX_UPLOAD_BYTES)) : 0,
                caption: a.caption ? String(a.caption).slice(0, 300) : undefined,
              }))
          : [];

        if (!plainText && safeAttachments.length === 0) {
          safeSend(ws, { type: 'error', payload: { message: 'Vui lòng nhập nội dung hoặc đính kèm tệp.' } });
          return;
        }

        const message: ChatMessage = {
          id: crypto.randomUUID(),
          clientId: typeof clientId === 'string' ? clientId.slice(0, 64) : undefined,
          roomId,
          senderId: sender.id,
          senderName: sender.name,
          senderAvatar: sender.avatarUrl,
          html: safeHtml,
          plainText,
          attachments: safeAttachments,
          reactions: [],
          replyToId: typeof replyToId === 'string' ? replyToId.slice(0, 64) : undefined,
          createdAt: Date.now(),
        };

        if (!store.messagesByRoom[roomId]) {
          store.messagesByRoom[roomId] = [];
        }
        store.messagesByRoom[roomId].push(message);
        conversation.updatedAt = message.createdAt;
        saveStore(store);

        broadcast(wss, { type: 'message:new', payload: { message } });
        return;
      }

      if (event.type === 'message:react') {
        const { roomId, messageId, emoji } = event.payload ?? {};
        const roomMessages = store.messagesByRoom[roomId];
        if (!roomMessages) return;
        const target = roomMessages.find((m) => m.id === messageId);
        if (!target || target.deleted) return;

        target.reactions = toggleMessageReaction(target.reactions, String(emoji ?? ''), sender.id);
        saveStore(store);

        broadcast(wss, {
          type: 'message:reacted',
          payload: { roomId, messageId, reactions: target.reactions },
        });
        return;
      }

      if (event.type === 'message:delete') {
        const { roomId, messageId } = event.payload ?? {};
        const roomMessages = store.messagesByRoom[roomId];
        if (!roomMessages) return;
        const target = roomMessages.find((m) => m.id === messageId);
        if (!target || target.senderId !== sender.id) return;

        target.deleted = true;
        target.html = '';
        target.plainText = '';
        target.attachments = [];
        saveStore(store);

        broadcast(wss, {
          type: 'message:deleted',
          payload: { roomId, messageId },
        });
        return;
      }

      if (event.type === 'typing:update') {
        const { roomId, isTyping } = event.payload ?? {};
        if (!roomId) return;
        broadcast(
          wss,
          {
            type: 'typing:changed',
            payload: {
              roomId,
              userId: sender.id,
              userName: sender.name,
              isTyping: Boolean(isTyping),
            },
          },
          ws
        );
        return;
      }

      if (event.type === 'room:create') {
        const rawTitle = String(event.payload?.title ?? '').trim().slice(0, 80);
        if (!rawTitle) {
          safeSend(ws, { type: 'error', payload: { message: 'Vui lòng nhập tên cuộc trò chuyện.' } });
          return;
        }
        const memberIds = Array.from(
          new Set([
            sender.id,
            ...(Array.isArray(event.payload?.memberIds)
              ? event.payload.memberIds.map((id) => String(id).slice(0, 64))
              : []),
          ])
        );
        const type: 'direct' | 'group' = event.payload?.type === 'direct' ? 'direct' : 'group';
        const firstOther = store.directory.find((u) => u.id !== sender.id && memberIds.includes(u.id));
        const conversation: Conversation = {
          id: `room-${crypto.randomUUID().slice(0, 8)}`,
          title: rawTitle,
          type,
          avatarUrl: firstOther?.avatarUrl ?? DEFAULT_DIRECTORY[1].avatarUrl,
          subtitle:
            type === 'group'
              ? `${memberIds.length} thành viên · Nhóm trao đổi`
              : firstOther?.role ?? 'Trò chuyện trực tiếp',
          memberIds,
          updatedAt: Date.now(),
        };

        store.conversations.unshift(conversation);
        store.messagesByRoom[conversation.id] = [];
        saveStore(store);

        broadcast(wss, { type: 'room:created', payload: { conversation } });
      }
    });

    ws.on('close', () => {
      clientProfiles.delete(ws);
      broadcast(wss, {
        type: 'presence:updated',
        payload: {
          onlineUserIds: getOnlineUserIds(),
          directory: store.directory,
        },
      });
    });
  });

  if (process.env.NODE_ENV !== 'production') {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distDir = path.resolve(ROOT_DIR, 'dist');
    app.use(express.static(distDir));
    app.get('*', (_req, res) => {
      res.sendFile(path.resolve(distDir, 'index.html'));
    });
  }

  server.listen(PORT, '0.0.0.0', () => {
    console.log(`Sóng Chat server đang chạy tại http://localhost:${PORT}`);
  });
}

startServer().catch((err) => {
  console.error('Khởi động máy chủ thất bại:', err);
  process.exit(1);
});
