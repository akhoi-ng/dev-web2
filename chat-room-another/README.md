# Sóng Chat - Realtime Chat Room (bản 2)

Ứng dụng nhắn tin realtime kiểu Messenger: nhiều phòng, rich text an toàn (Quill 2), đính kèm tệp và tối đa 1 ảnh mỗi tin, reaction, trả lời, thu hồi tin, đang nhập, trạng thái online, tạo phòng, đổi hồ sơ, sửa chữ trên ảnh trước khi gửi, chế độ sáng/tối.

Bản này được chỉnh lại theo slide *Realtime Web Application* (Block 11, tuần 10) từ bản gốc AI Studio: thêm PostgreSQL, tách HTTP/WebSocket, lưu trước rồi mới phát, cô lập phòng, chống trùng, sanitize bằng thư viện, xác thực tệp theo nội dung. Mọi tính năng của bản gốc được giữ lại.

- Kiến trúc, đặc tả HTTP/WebSocket, quyết định và giới hạn: [DESIGN.md](DESIGN.md)
- Kịch bản kiểm thử, cách quay video, bug report: [TESTING.md](TESTING.md)

```
chat-room-another/
├── server.ts            điểm khởi động (HTTP API + WebSocket + Vite/dist trên cùng cổng 3000)
├── server/              app.ts (HTTP), hub.ts (WebSocket), messages.ts, uploads.ts, files.ts,
│                        sanitize.ts, rooms.ts, seed.ts, protocol.ts (zod), dto.ts, storage.ts
├── prisma/              schema.prisma + migration SQL (có CHECK và unique index bổ sung)
├── scripts/             db-local, seed, cleanup, db-report
├── src/                 React 19 + Tailwind 4: hooks/useChatSocket.ts, lib/socket.ts, components/
├── test/                unit/ + integration/ (Vitest, server thật + PostgreSQL thật)
└── e2e/                 Playwright (nhiều tab, mất kết nối, upload, XSS, reaction/thu hồi)
```

## Yêu cầu

- Node.js >= 20.12 (đã chạy với Node 26.10), npm
- PostgreSQL: không cần cài. `npm run db:local` chạy PostgreSQL 17 nhúng (gói `embedded-postgres`) ở cổng 55434. Dùng PostgreSQL khác thì đổi `DATABASE_URL`.

## Cài đặt và chạy

```bash
npm install
cp .env.example .env          # PowerShell: Copy-Item .env.example .env

# Terminal 1: PostgreSQL nhúng (dữ liệu ở data/postgres). Để chạy suốt.
npm run db:local

# Terminal 2: tạo bảng + dữ liệu mẫu (4 hồ sơ, 4 phòng tạo sẵn, 6 tin mẫu), rồi chạy app
npm run db:migrate
npm run db:seed
npm run dev                   # http://localhost:3000
```

Mở http://localhost:3000 ở nhiều cửa sổ (nên dùng thêm cửa sổ ẩn danh hoặc trình duyệt khác), bấm hồ sơ ở góc dưới bên trái để mỗi cửa sổ đóng vai một người.

`db:seed` chạy lại bao nhiêu lần cũng được: không tạo trùng, không xóa tin của người dùng.

### Bản build (một cổng, không Vite)

```bash
npm run build                 # tạo dist/
npm start                     # phục vụ dist/ + API + WebSocket ở cổng 3000, có CSP
```

## Kiểm thử

```bash
npm test                      # 95 unit + integration (cần npm run db:local; dùng database songchat_test)

npx playwright install chromium   # một lần (hoặc dùng Edge/Chrome có sẵn, xem dưới)
npm run e2e                       # 7 kịch bản E2E, server riêng ở cổng 3001 trên database test
# PowerShell: $env:PW_CHANNEL="msedge"; npm run e2e      bash: PW_CHANNEL=msedge npm run e2e
```

## Lệnh hữu ích

| Lệnh | Việc |
|---|---|
| `npm run db:local` | PostgreSQL nhúng (`-- --stop` để tắt) |
| `npm run db:migrate` / `npm run db:seed` | Tạo bảng / dữ liệu mẫu |
| `npm run db:report` | In tin mỗi phòng, bảng `attachments`, đối chiếu tệp trong kho (bằng chứng UI ↔ DB ↔ storage) |
| `npm run db:studio` | Prisma Studio |
| `npm run cleanup` | Dọn tệp chưa gắn tin quá hạn (`-- --ttl-minutes=0` để dọn ngay) |
| `npm run lint` | TypeScript `--noEmit` (strict) |

Membership trong bộ nhớ server: http://localhost:3000/api/debug/connections (tắt ở bản build).

## Dữ liệu nằm ở đâu

- Database: `data/postgres`, schema `songchat` (bảng `profiles`, `rooms`, `room_members`, `messages`, `attachments`, `reactions`).
- Tệp: `data/uploads/<2 hex>/<32 hex>.<đuôi>`. Tên do server sinh ngẫu nhiên; tên gốc chỉ nằm trong DB.
- Cả hai đã `.gitignore`. Restart server hay tắt/bật DB không mất dữ liệu.

## Thay đổi so với bản gốc (AI Studio)

| Bản gốc | Bản này |
|---|---|
| Lưu toàn bộ vào `data/chat-store.json`, ghi lỗi chỉ log rồi vẫn phát | PostgreSQL + Prisma; ghi trong transaction, commit xong mới `ack`/phát |
| Phát `message:new` cho MỌI connection, client tự lọc | `room:join`/`room:leave`; nội dung chỉ tới connection trong phòng; phòng khác nhận `room:activity` không có nội dung |
| `clientId` không ràng buộc, retry tạo bản trùng | `client_message_id UUID UNIQUE`, retry trả bản ghi cũ |
| Lịch sử toàn bộ phòng gửi qua WS khi kết nối | Lịch sử qua HTTP có cursor `?after=` / `?before=`; nối lại thì tải phần bỏ lỡ |
| Sanitizer tự viết bằng regex, allowlist rộng (u, s, code, mark, blockquote, màu) | `sanitize-html` theo allowlist của đề (p, br, strong, em, ul, ol, li, a) ở server + DOMPurify ở client |
| Editor tự viết bằng `document.execCommand` (đã lỗi thời; màu chữ bị mất khi gửi) | Quill 2.0.3 (BSD-3-Clause), giữ thanh công cụ, emoji, popup link của bản gốc |
| Kiểm tra tệp theo tên/MIME do client khai; client tự gửi URL tệp | Magic bytes + decode lại ảnh (WebP, bỏ EXIF); tin chỉ mang `attachmentId`; bảng `attachments` có status |
| Tối đa 10 tệp, nhiều ảnh mỗi tin | Tối đa 10 tệp, **tối đa 1 ảnh** mỗi tin (ràng buộc cả ở DB) |
| Thu hồi tin: chỉ so `senderId` (ai đổi hồ sơ cũng xóa được) | Phải đúng hồ sơ **và** đúng trình duyệt đã gửi (khóa thiết bị) |

Bản gốc được giữ nguyên ở thư mục `chat-room-another-original` trên máy (không đưa lên git).
