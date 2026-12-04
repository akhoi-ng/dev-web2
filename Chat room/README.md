# Realtime Chat Room

Ứng dụng chat nhiều phòng, tin nhắn cập nhật tức thời qua WebSocket, soạn rich text an toàn (Tiptap) và đính kèm tối đa một ảnh mỗi tin.

- Thiết kế, đặc tả HTTP/WebSocket, quyết định kỹ thuật và giới hạn: [DESIGN.md](DESIGN.md)
- Kịch bản kiểm thử (tự động + thủ công) và bug report: [TESTING.md](TESTING.md)

```
Chat room/
├── server/          Express 5 + ws + Prisma (PostgreSQL) + sanitize-html + sharp
│   ├── prisma/      schema.prisma + migration SQL
│   ├── src/         app.ts (HTTP), ws/hub.ts (WebSocket), messages/, images/, content/sanitize.ts
│   ├── scripts/     db-local, seed, cleanup, db-report
│   └── test/        unit/ + integration/ (Vitest, server thật + Postgres thật)
└── web/             React 18 + Vite + Tailwind + Tiptap 3 + DOMPurify
    ├── src/         hooks/useChatRoom.ts, lib/socket.ts, components/
    └── e2e/         Playwright (nhiều tab, mất mạng, upload, XSS)
```

## Yêu cầu

- Node.js >= 20.12 (đã chạy thử với Node 26.10), npm
- PostgreSQL: không cần cài. `npm run db:local` chạy PostgreSQL 17 nhúng (gói `embedded-postgres`). Muốn dùng PostgreSQL có sẵn hoặc Docker thì chỉ cần đổi `DATABASE_URL`.

## Cài đặt và chạy (chế độ dev, 3 terminal)

```bash
# 1. Server: cài gói + tạo file cấu hình
cd server
npm install
cp .env.example .env          # Windows PowerShell: Copy-Item .env.example .env

# Terminal 1: PostgreSQL nhúng (cổng 55433, dữ liệu ở server/data/postgres). Để chạy suốt.
npm run db:local

# Terminal 2: tạo bảng + seed phòng (# Chung, # Web), rồi chạy API + WebSocket ở cổng 4100
npm run db:migrate
npm run db:seed
npm run dev

# Terminal 3: web (Vite, cổng 5175, proxy /api /uploads /ws sang 4100)
cd web
npm install
npm run dev
```

Mở http://localhost:5175 ở nhiều tab hoặc nhiều trình duyệt, nhập tên hiển thị và chọn phòng.

`db:seed` chạy lại bao nhiêu lần cũng được: không tạo trùng phòng, không xóa tin nhắn.

## Chạy bản build trên một cổng

```bash
cd web && npm run build          # tạo web/dist
cd ../server && npm start        # phục vụ cả SPA + API + WebSocket tại http://localhost:4100
```

Dùng chế độ này để quay video "restart server": Ctrl+C rồi `npm start` lại. Tab đang mở sẽ tự kết nối lại và tải phần bỏ lỡ.

## Kiểm thử

```bash
# Server: unit + integration (cần `npm run db:local` đang chạy; dùng database chat_test riêng)
cd server
npm test

# Web: E2E Playwright (tự bật API ở cổng 4101 + Vite ở cổng 5176, dùng database chat_test)
cd web
npm run e2e:install              # tải Chromium cho Playwright (một lần)
npm run e2e
# Không muốn tải Chromium: dùng Edge/Chrome có sẵn
#   PowerShell: $env:PW_CHANNEL="msedge"; npm run e2e
#   bash:       PW_CHANNEL=msedge npm run e2e
```

Kết quả lần chạy gần nhất: server 107/107 test, E2E 8/8 test. Chi tiết từng kịch bản ở [TESTING.md](TESTING.md).

## Lệnh hữu ích (thư mục server)

| Lệnh | Việc |
|---|---|
| `npm run db:local` | Bật PostgreSQL nhúng (`-- --stop` để tắt) |
| `npm run db:migrate` | Áp migration (`prisma migrate deploy`) |
| `npm run db:seed` | Tạo/cập nhật hai phòng có sẵn |
| `npm run db:report` | In tin nhắn mỗi phòng, bảng `images`, đối chiếu file trong kho (bằng chứng UI ↔ DB ↔ storage) |
| `npm run db:studio` | Prisma Studio để xem bảng |
| `npm run cleanup` | Dọn ảnh `unattached` quá hạn (`-- --ttl-minutes=0` để dọn ngay) |
| `npm run dev` / `npm start` | Chạy server (dev có watch) |
| `npm test` | Unit + integration |

Trạng thái membership trong bộ nhớ (connection nào ở phòng nào): http://localhost:4100/api/debug/connections. Endpoint này tắt khi `NODE_ENV=production`.

## Cấu hình (`server/.env`)

Xem đầy đủ trong [server/.env.example](server/.env.example). Các biến chính:

| Biến | Mặc định | Ý nghĩa |
|---|---|---|
| `DATABASE_URL` | `postgresql://chat:chat@localhost:55433/chat?schema=chat` | Database chính |
| `TEST_DATABASE_URL` | `…/chat_test?schema=chat` | Database cho integration/E2E (bị xóa dữ liệu khi test) |
| `ALLOWED_ORIGINS` | `http://localhost:5175,…:4100` | Origin được mở WebSocket. Mở bằng IP LAN thì thêm origin đó vào |
| `MESSAGE_MAX_BYTES` | `10240` | Giới hạn HTML mỗi tin |
| `IMAGE_MAX_BYTES` | `5242880` | Giới hạn ảnh upload (5 MB) |
| `UPLOAD_DIR` | `./data/uploads` | Nơi lưu file ảnh |
| `UNATTACHED_TTL_MINUTES` | `1440` | Ảnh chưa gắn tin quá thời gian này bị dọn |
| `FAULT_INJECTION` | (trống) | `message-insert`, `drop-ack`, `room-join`: giả lập sự cố để kiểm thử (bỏ qua trên production) |

## Dữ liệu nằm ở đâu

- Database: `server/data/postgres` (PostgreSQL nhúng). Bảng nằm trong schema `chat`.
- File ảnh: `server/data/uploads/<2 hex>/<32 hex>.webp`. Tên file do server sinh ngẫu nhiên, không dùng tên file gốc.
- Cả hai thư mục đã được `.gitignore`. Restart server hoặc tắt/bật DB không làm mất dữ liệu.

## Sự cố thường gặp

- `npm install` báo `install-scripts … not yet covered by allowScripts` (npm 11): nếu sau đó Prisma báo thiếu engine, chạy `npx prisma generate` trong `server/`.
- WebSocket bị từ chối 403 khi mở bằng IP LAN: thêm origin (ví dụ `http://192.168.1.5:5175`) vào `ALLOWED_ORIGINS`.
- Cổng 55433/4100/5175 đã bị chiếm: đổi bằng `DB_LOCAL_PORT` (nhớ sửa `DATABASE_URL`), `PORT`, hoặc `vite --port`.
