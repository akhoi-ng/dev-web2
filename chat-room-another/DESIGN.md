# DESIGN - Sóng Chat (Realtime Chat Room, bản 2)

## 1. Kiến trúc

```mermaid
flowchart LR
  subgraph Browser["Browser (mỗi tab = 1 connection, 1 hồ sơ)"]
    UI["React 19 + Quill 2<br/>useChatSocket / ChatSocket"]
  end
  subgraph Server["Node (1 process, cổng 3000)"]
    HTTP["Express 4<br/>/api/bootstrap, /api/conversations,<br/>/api/rooms/:id/messages, /api/uploads"]
    HUB["ChatHub (ws) - bộ nhớ<br/>connections: connId → {socket, profile, roomId}<br/>rooms: roomId → Set&lt;connId&gt;"]
    SAN["sanitize-html (allowlist)"]
    FILES["magic bytes + sharp<br/>(ảnh → WebP, bỏ EXIF)"]
    UIS["Vite middleware (dev)<br/>hoặc dist/ (build)"]
  end
  DB[("PostgreSQL 17<br/>profiles, rooms, room_members,<br/>messages, attachments, reactions")]
  FS[("data/uploads/&lt;storageKey&gt;")]

  UI -- "HTTP: bootstrap, lịch sử ?after=/?before=" --> HTTP
  UI -- "HTTP multipart: 1 tệp / request → attachmentId" --> HTTP
  UI <-- "WS /ws: user:join, room:join/leave, message:send/react/delete,<br/>typing, room:create ⇄ ack, message:new, room:activity…" --> HUB
  HTTP --> DB
  HTTP --> FILES --> FS
  HUB --> SAN --> DB
```

| Thành phần | Trách nhiệm | Không làm |
|---|---|---|
| HTTP | Khởi tạo (phòng + câu xem trước + danh bạ + online), lịch sử có cursor, upload tệp, phục vụ tệp | Không đẩy sự kiện realtime |
| WebSocket | Nhãn hồ sơ của connection, membership phòng, gửi/react/thu hồi tin, đang nhập, tạo phòng, online | Không truyền bytes tệp; không phải nguồn dữ liệu lâu dài |
| PostgreSQL | Nguồn chuẩn: hồ sơ, phòng, tin, metadata tệp, reaction | Không chứa bytes tệp, không chứa URL |
| Storage | Bytes tệp tại `storageKey` | — |
| Quill | Soạn nội dung, xuất HTML | **Không** phải ranh giới tin cậy |

Restart server: connection và membership (bộ nhớ) mất, DB và tệp còn nguyên. Client tự nối lại (backoff), gửi lại `user:join` + `room:join`, tải phần bỏ lỡ qua HTTP.

## 2. Công nghệ

| Lớp | Thư viện | Phiên bản | License |
|---|---|---|---|
| HTTP | Express | 4.22.3 | MIT |
| Multipart | multer (memoryStorage) | 2.5.0 | MIT |
| WebSocket | ws (server) + WebSocket API của browser với `ChatSocket` tự viết | 8.23.1 | MIT |
| DB | PostgreSQL 17 (`embedded-postgres` 17.12.0-beta.19 cho dev) | — | PostgreSQL / MIT |
| ORM | Prisma | 6.19.3 | Apache-2.0 |
| Validation | zod | 4.6.7 | MIT |
| Sanitizer server | sanitize-html | 2.18.2 | MIT |
| Sanitizer client | DOMPurify | 3.5.1 | MPL-2.0 OR Apache-2.0 |
| Ảnh | sharp | 0.35.6 | Apache-2.0 |
| UI | React 19.3.1, Vite 8.4.1, Tailwind 4.3.5, lucide-react 0.546.0 | — | MIT / ISC |
| **Editor** | **Quill** (`quill`, chỉ dùng `quill.core.css`, thanh công cụ tự vẽ) | **2.0.3** | **BSD-3-Clause** |
| Test | Vitest 5.1.2, Playwright 1.65.2 | — | MIT / Apache-2.0 |

**Vì sao đổi editor tự viết sang Quill:** bản gốc dùng `contentEditable` + `document.execCommand` (API đã bị đánh dấu lỗi thời, HTML sinh ra khác nhau giữa trình duyệt, màu chữ sinh thẻ `<font>` bị bộ lọc bỏ nên mất khi gửi) và đề yêu cầu editor bên thứ ba có ghi phiên bản/license. Quill 2 giữ document model riêng (Delta); chỉ bật `bold, italic, list, link` nên định dạng ngoài phạm vi không thể xuất hiện, kể cả khi dán HTML. `getSemanticHTML()` xuất `p/strong/em/ul/ol/li/a`. Thanh công cụ, emoji, popup link, khay tệp, sửa chữ trên ảnh của bản gốc được giữ. Quill 2.0.3 đổi mọi dấu cách thành `&nbsp;` trong `getSemanticHTML`; composer đổi lại thành dấu cách thường.

## 3. Lược đồ dữ liệu

Migration: [prisma/migrations/20261204100000_init/migration.sql](prisma/migrations/20261204100000_init/migration.sql), schema `songchat`.

```mermaid
erDiagram
  profiles ||--o{ room_members : ""
  rooms ||--o{ room_members : ""
  rooms ||--o{ messages : "1 phòng - nhiều tin"
  profiles ||--o{ messages : "người gửi"
  messages ||--o{ attachments : "0..10 tệp, tối đa 1 ảnh"
  messages ||--o{ reactions : ""
  messages |o--o{ messages : "reply_to_id"
  profiles {
    varchar64 id PK "nhãn tự chọn, không xác thực"
    varchar60 name
    varchar60 role
    text avatar_url "chỉ ảnh có sẵn trong app"
  }
  rooms {
    varchar64 id PK
    varchar80 title
    room_type type "direct | group"
    bool seeded "true: tạo sẵn bằng seed"
    timestamptz updated_at "hoạt động cuối"
  }
  messages {
    serial id PK "server cấp: thứ tự + cursor"
    varchar64 room_id FK
    uuid client_message_id UK "idempotency"
    varchar64 sender_id FK
    varchar60 sender_name "ảnh chụp lúc gửi"
    char64 sender_device_hash "sha256 khóa thiết bị"
    varchar16 content_format "html"
    int content_version "1"
    text content_body "HTML đã sanitize"
    text plain_text "xem trước, tìm kiếm"
    int attachment_count
    int reply_to_id FK "nullable"
    timestamptz deleted_at "thu hồi (soft delete)"
    timestamptz created_at "giờ server"
  }
  attachments {
    uuid id PK
    attachment_kind kind "image | file"
    text storage_key UK "ab/ab…32hex.ext"
    varchar120 mime_type "theo nội dung đã xác thực"
    varchar140 original_name
    int byte_size
    attachment_status status "unattached | attached"
    int message_id FK "nullable, ON DELETE RESTRICT"
    varchar300 caption
    timestamptz created_at
  }
  reactions {
    int message_id PK,FK
    varchar64 profile_id PK,FK
    varchar16 emoji PK
  }
```

Bảng `attachments` mở rộng bảng `images` trong slide vì bản này giữ tính năng gửi tệp (PDF, Office, zip, âm thanh, video...) của bản gốc. Ảnh vẫn theo đúng pipeline của slide; quy tắc "tối đa 1 ảnh" được kiểm tra ở server và ràng buộc ở DB.

Ràng buộc ở tầng DB (lớp chặn cuối sau kiểm tra trong code):
- `messages.client_message_id UNIQUE`
- `CHECK (deleted_at IS NOT NULL OR content_body <> '' OR attachment_count > 0)`: không có tin rỗng
- `CHECK ((status = 'attached') = (message_id IS NOT NULL))`
- `UNIQUE INDEX attachments(message_id) WHERE kind = 'image'`: **tối đa một ảnh mỗi tin**
- FK `attachments.message_id ON DELETE RESTRICT`: job dọn không xóa được tệp đã gắn

## 4. Đặc tả HTTP

Lỗi: `{ "error": { "code", "message" } }`.

| Method & path | Mô tả | Response |
|---|---|---|
| `GET /api/health` | | `{ ok, onlineCount }` |
| `GET /api/bootstrap` | Khởi tạo client | `{ conversations: Conversation[], directory: UserProfile[], onlineUserIds: string[] }`. **Không** kèm tin nhắn |
| `GET /api/conversations` | Làm mới sidebar (sau `room:activity`) | `{ conversations }` |
| `GET /api/rooms/:roomId/messages?limit=&after=\|before=` | Lịch sử, luôn theo `id` tăng dần. Không cursor: mới nhất. `after`: tin có id > after (bù phần bỏ lỡ, lặp tới `hasMore=false`). `before`: trang cũ hơn | `{ messages: ChatMessage[], hasMore }`; `400 BAD_QUERY`, `404 ROOM_NOT_FOUND` |
| `POST /api/uploads` | multipart, **một** tệp ở trường `file` | `201 { attachment }` (status unattached). `400 NO_FILE/BAD_UPLOAD`, `413 FILE_TOO_LARGE`, `415 UNSUPPORTED_TYPE/BLOCKED_TYPE`, `422 INVALID_IMAGE` |
| `GET /api/uploads/<storageKey>[?download=1]` | Tệp có bản ghi trong DB | Ảnh: `inline`; tệp khác hoặc `download=1`: `attachment; filename*=UTF-8''<tên gốc>`. Luôn có `nosniff` và `Content-Security-Policy: …; sandbox` |
| `GET /api/debug/connections` | Membership trong bộ nhớ (tắt ở bản build) | `{ connections, rooms }` |

**Quy tắc tệp** ([server/files.ts](server/files.ts)):

| Loại | Kiểm tra nội dung | Lưu |
|---|---|---|
| Ảnh `.png .jpg .jpeg .webp .gif` (≤ 10 MB) | Magic bytes, sharp decode toàn bộ, định dạng decode phải khớp chữ ký, ≤ 40 MP | Re-encode **WebP** (giữ ảnh động), cạnh dài ≤ 2048, **bỏ EXIF/GPS**; tên hiển thị đổi đuôi `.webp` |
| `.pdf` | `%PDF-` | Giữ nguyên bytes (≤ 15 MB) |
| `.txt .md .csv .json` | UTF-8 hợp lệ, không có byte NUL | như trên |
| `.docx .xlsx .pptx .zip` / `.doc .xls .ppt` / `.rar .7z` / `.mp3 .wav .mp4 .webm` | Chữ ký ZIP / OLE / RAR / 7z / ID3-MPEG / RIFF-WAVE / ftyp / EBML | như trên |
| `.html .svg .js .exe .bat .ps1 …` | Bị chặn theo đuôi | — |

Đuôi không khớp nội dung (`.txt` đổi thành `.png`, PNG đặt tên `.pdf`) bị từ chối `415`.

**ChatMessage** (dùng chung cho HTTP, `ack`, `message:new`):
```json
{ "id": 42, "clientMessageId": "6f1c…", "roomId": "room-design-team",
  "senderId": "user-lan-phuong", "senderName": "Lan Phương", "senderAvatar": "/src/assets/images/…jpg",
  "format": "html", "version": 1, "html": "<p>Chốt lịch <strong>15:00</strong></p>", "plainText": "Chốt lịch 15:00",
  "attachments": [{ "id": "…", "kind": "image", "url": "/api/uploads/ab/ab….webp", "name": "erd.webp",
                    "mimeType": "image/webp", "size": 31244, "width": 800, "height": 500 }],
  "reactions": [{ "emoji": "❤️", "userIds": ["user-quoc-bao"] }],
  "replyToId": null, "createdAt": 1796356551925, "deleted": false }
```

## 5. Đặc tả WebSocket

`ws(s)://<host>/ws`, frame JSON `{ "type", "data" }`, tối đa 64 KB (vượt: đóng `1009`), không nhận frame binary. Header `Origin` phải nằm trong `ALLOWED_ORIGINS` (chống Cross-Site WebSocket Hijacking). Ping 25 giây, connection không trả pong bị terminate và dọn membership.

| Hướng | type | data | Phạm vi / ghi chú |
|---|---|---|---|
| S→C | `hello` | `{ connectionId }` | |
| C→S | `user:join` | `{ user: {id,name,role,avatarUrl,accentColor}, deviceKey }` | Gắn nhãn hồ sơ cho connection (upsert `profiles`); `deviceKey` (bí mật ngẫu nhiên trong localStorage) chỉ lưu dạng sha256. Gửi lại khi đổi hồ sơ |
| S→C | `presence:updated` | `{ onlineUserIds, directory }` | Mọi connection |
| C→S | `room:join` / `room:leave` | `{ roomId }` | Mỗi connection ở tối đa 1 phòng; join phòng mới tự rời phòng cũ |
| S→C | `room:joined` / `room:left` | `{ roomId }` | Client chỉ tải lịch sử sau `room:joined` |
| C→S | `message:send` | `{ roomId, clientMessageId: uuid, content: {format:"html",version:1,body}, attachments: [{id, caption?}], replyToId }` | Cần `user:join` và đang ở đúng `roomId` |
| S→C | `ack` | `{ clientMessageId, status:"ok", duplicate, message }` \| `{ clientMessageId, status:"error", error:{code,message} }` | Chỉ connection gửi |
| S→C | `message:new` | `{ message }` | Connection khác **trong phòng** |
| S→C | `room:activity` | `{ roomId, kind: "message"\|"update", messageId, senderId, createdAt }` | Mọi connection, **không có nội dung**: tăng số chưa đọc + gọi `GET /api/conversations` |
| C→S | `message:react` | `{ roomId, messageId, emoji }` | Emoji trong danh sách cho phép; cần ở trong phòng |
| S→C | `message:reacted` | `{ roomId, messageId, reactions }` | Trong phòng |
| C→S | `message:delete` | `{ roomId, messageId }` | Chỉ đúng hồ sơ người gửi **và** đúng khóa thiết bị |
| S→C | `message:deleted` | `{ roomId, messageId }` | Trong phòng (+ `room:activity` kind update) |
| C→S / S→C | `typing:update` / `typing:changed` | `{ roomId, isTyping }` / `{ roomId, userId, userName, isTyping }` | Người khác trong phòng |
| C→S | `room:create` | `{ requestId, title, type, memberIds }` | |
| S→C | `room:created` | `{ conversation, requestId }` | Mọi connection |
| S→C | `error` | `{ code, message, requestType }` | |

Mã lỗi: `BAD_FRAME, NO_PROFILE, ROOM_NOT_FOUND, NOT_IN_ROOM, PAYLOAD_TOO_LARGE, EMPTY_MESSAGE, ATTACHMENT_NOT_FOUND, ATTACHMENT_ALREADY_ATTACHED, TOO_MANY_IMAGES, TOO_MANY_ATTACHMENTS, INVALID_REPLY, CLIENT_ID_CONFLICT, MESSAGE_NOT_FOUND, FORBIDDEN, INVALID_INPUT, INTERNAL`.

### Luồng gửi tin có tệp

```mermaid
sequenceDiagram
  participant A as Tab A
  participant S as Server
  participant DB as PostgreSQL
  participant B as Tab B (cùng phòng)
  participant C as Tab C (phòng khác)
  A->>A: bấm Gửi: khóa nút, upload từng tệp
  A->>S: POST /api/uploads (multipart) ×n
  S->>DB: INSERT attachments (unattached)
  S-->>A: { attachment.id }
  A->>A: tin chờ "Đang gửi…" (clientMessageId)
  A->>S: message:send { clientMessageId, body, attachments:[ids] }
  S->>S: profile? membership == roomId? ≤10 KB → sanitize → rỗng?
  S->>DB: BEGIN; pg_advisory_xact_lock(phòng)
  S->>DB: client_message_id đã có? → COMMIT, ack duplicate (không phát)
  S->>DB: tệp tồn tại, unattached, ≤1 ảnh; INSERT message; UPDATE attachments WHERE status='unattached'
  S->>DB: COMMIT
  S-->>A: ack { id server cấp } → "Đã gửi"
  S-->>B: message:new
  S-->>C: room:activity (không nội dung) → số chưa đọc +1
  Note over S,DB: Lỗi bất kỳ → ROLLBACK, tệp vẫn unattached → ack lỗi, KHÔNG phát
```

## 6. Quyết định thiết kế

**Bắt buộc** = yêu cầu của đề; **Tự chọn** = quyết định của nhóm.

| Quyết định | Loại | Lựa chọn | Lý do |
|---|---|---|---|
| Phòng tạo sẵn | Bắt buộc | 4 phòng seed (`seeded=true`, ≥ 2 theo đề) | Tính năng "tạo phòng" của bản gốc vẫn giữ, phòng mới lưu DB (`seeded=false`) |
| Lịch sử qua HTTP hay WS | Tự chọn | HTTP có cursor; bỏ cơ chế gửi toàn bộ state qua WS của bản gốc | Không gửi lịch sử mọi phòng cho mọi tab; phân trang được |
| Lưu trước, phát sau | Bắt buộc | Commit xong mới `ack`/phát | Tab khác không bao giờ thấy tin không có trong DB |
| Chống trùng | Bắt buộc | `client_message_id UNIQUE` + kiểm tra trong transaction sau advisory lock | Retry trả bản ghi cũ, không phát lại |
| Cô lập phòng | Bắt buộc | Server so `roomId` với membership của connection; nội dung chỉ phát trong phòng | Bản gốc phát toàn hệ thống rồi client lọc |
| Sidebar của phòng khác | Tự chọn | `room:activity` không chứa nội dung + HTTP `/api/conversations` | Giữ được số chưa đọc và câu xem trước của bản gốc mà không đẩy nội dung qua WS tới connection ngoài phòng |
| Membership | Tự chọn | Bộ nhớ process | Một instance (xem Giới hạn) |
| Thứ tự | Tự chọn | `messages.id` serial + `pg_advisory_xact_lock` theo phòng | Thứ tự id = thứ tự commit trong phòng → `?after=` không bỏ sót |
| Hiển thị khi gửi | Tự chọn | Lạc quan: "Đang gửi…" → "Đã gửi" khi có ack chứa id; quá 10 giây hoặc lỗi → "Gửi lại / Bỏ" | Bản gốc chèn tin lạc quan nhưng không bao giờ báo lỗi |
| Reconnect | Tự chọn | `ChatSocket`: backoff 0,5–10 giây, gỡ handler socket cũ; khi `hello` mới: `user:join` → `room:join` → trang mới nhất (làm mới reaction/thu hồi) + `?after=<lastId>` lặp tới hết → hợp nhất theo id → gửi lại tin chờ với **cùng** `clientMessageId` | Bản gốc xếp hàng frame và gửi lại mù, không bù phần bỏ lỡ |
| Listener | Bắt buộc | `subscribe()` trả hàm gỡ, gọi trong cleanup; kết quả HTTP của phòng cũ bị bỏ qua (bộ đếm thế hệ); đổi phòng bỏ cache phòng cũ | Không nhân đôi tin (E2E kiểm tra) |
| Danh tính | Tự chọn | Hồ sơ là nhãn tự chọn (giữ "đổi hồ sơ" của bản gốc), lưu theo tab (sessionStorage) | Đề: display name không xác thực |
| Thu hồi tin | Tự chọn | Soft delete; chỉ đúng hồ sơ + đúng **khóa thiết bị** (sha256 trong DB); xóa bản ghi tệp trong transaction, xóa tệp sau commit | Không có đăng nhập; tránh việc đổi hồ sơ là xóa được tin người khác |
| Editor | Tự chọn | Quill 2.0.3 | Mục 2 |
| Nguồn chuẩn | Tự chọn | HTML + `content_format`/`content_version`; `plain_text` sinh lại từ HTML | |
| Định dạng | Bắt buộc | `p, br, strong, em, ul, ol, li, a[href http/https/mailto]` | Định dạng ngoài allowlist của bản gốc (gạch chân, gạch ngang, code, trích dẫn, highlight, màu) bị bỏ khỏi thanh công cụ vì trái với allowlist bắt buộc |
| Sanitize | Bắt buộc | `sanitize-html` ở server trước khi lưu và phát; client: DOMPurify cùng allowlist → dựng phần tử React (không `innerHTML`) | Bản gốc tự viết parser bằng regex |
| Giới hạn | Tự chọn | HTML ≤ 10 KB (gốc và sau sanitize); ảnh ≤ 10 MB (ảnh sửa trên canvas xuất PNG khá lớn); tệp khác ≤ 15 MB (giữ của bản gốc); ≤ 10 tệp/tin | |
| Tin rỗng | Bắt buộc | Trích text, bỏ zero-width/`&nbsp;`, trim; rỗng và không có tệp → `EMPTY_MESSAGE`; DB có CHECK | |
| Tệp | Bắt buộc | Upload HTTP (mỗi tệp một request) khi bấm Gửi; tin chỉ mang id; gắn trong cùng transaction; tối đa 1 ảnh | Giữ luồng "chọn → sửa chữ trên ảnh → gửi" của bản gốc |
| Upload lỗi | Bắt buộc | Không xóa chữ và khay tệp; tệp đã upload thành công không upload lại khi thử lại; nút Gửi khóa trong lúc upload; bản nháp lưu sessionStorage theo phòng | |
| Dọn tệp | Tự chọn | Job 10 phút + `npm run cleanup`: `unattached` > 24 giờ và tệp mồ côi | Tệp upload nhưng gửi lỗi/bỏ dở, tệp cũ trước khi "sửa chữ trên ảnh" |
| Lưu tệp | Tự chọn | Local filesystem ngoài source code, ghi tệp tạm rồi rename, key 128 bit ngẫu nhiên | |
| Header bảo mật | Tự chọn | `nosniff`; CSP chặt ở bản build; tệp người dùng có `CSP sandbox` | |

## 7. Giới hạn còn tồn tại

1. **Một instance server**: membership trong bộ nhớ; nhiều instance cần broker (Redis pub/sub, LISTEN/NOTIFY).
2. **Hồ sơ không xác thực**: ai cũng chọn được bất kỳ hồ sơ nào và sửa tên/vai trò của hồ sơ đó (tính năng của bản gốc). Reaction gắn theo hồ sơ nên có thể "giả" người khác thả cảm xúc. Thu hồi tin được bảo vệ thêm bằng khóa thiết bị, nhưng xóa localStorage là mất quyền thu hồi tin cũ.
3. **`attachmentId` chưa gắn là bearer token**: ai biết id (UUIDv4) có thể gắn vào tin của mình trong thời gian TTL.
4. **Lịch sử, tệp, danh sách phòng công khai** với mọi người truy cập được server; `room_members` chỉ để hiển thị, không dùng để phân quyền (không có đăng nhập).
5. **Không rate limit** gửi tin, upload, tạo phòng.
6. **Tìm kiếm** ở sidebar/trong phòng chỉ trên tiêu đề, câu xem trước và các tin đã tải về tab (bản gốc tải toàn bộ tin nên tìm được mọi tin).
7. **Reaction/thu hồi của tin cũ hơn 50 tin gần nhất** xảy ra lúc tab mất kết nối sẽ chỉ thấy sau khi đổi phòng hoặc reload (khi nối lại chỉ làm mới trang mới nhất + phần bỏ lỡ).
8. Allowlist cắt dữ liệu vĩnh viễn; mở rộng sau này không khôi phục được tin cũ.
9. Tin đang chờ ack chỉ nằm trong bộ nhớ tab: reload lúc "Đang gửi…" thì tin biến khỏi giao diện (nếu server đã lưu thì vẫn có trong lịch sử).
10. Bundle web lớn (Quill + React), chưa tách chunk; thiếu `favicon.ico` (có từ bản gốc).

## 8. Phần do coding agent sinh và phần nhóm rà soát

Bản gốc (giao diện, các component, sửa chữ trên ảnh) do nhóm làm với AI Studio. Việc chỉnh theo slide (server mới, DB, hook WebSocket, Quill composer, sanitize, test, tài liệu) do coding agent (Claude Code) thực hiện sau khi nhóm chốt: giữ mọi tính năng, dùng PostgreSQL nhúng, đổi editor nếu editor cũ không đạt.

| Phần | Agent sinh / sửa | Nhóm tự rà soát / chỉnh sửa (nhóm điền) |
|---|---|---|
| `server/*`, `server.ts`, `prisma/*`, `scripts/*` | Viết mới | |
| `src/hooks/useChatSocket.ts`, `src/lib/*`, `src/types/chat.ts` | Viết lại | |
| `src/components/WysiwygComposer.tsx` (Quill), `RichTextRenderer.tsx` | Viết lại, giữ giao diện | |
| `ChatThread.tsx`, `Sidebar.tsx`, `App.tsx` | Sửa theo hợp đồng mới | |
| `ImageWysiwygModal.tsx`, `ImageLightbox.tsx`, `InfoDrawer.tsx`, `Modals.tsx`, `Avatar.tsx` | Giữ nguyên (chỉ thêm 1 trường kiểu) | |
| `test/*`, `e2e/*`, README, DESIGN, TESTING | Viết mới | |
| Kiểm thử thủ công + video | — | |
