# DESIGN - Realtime Chat Room

## 1. Kiến trúc

```mermaid
flowchart LR
  subgraph Browser["Browser (mỗi tab = 1 connection)"]
    UI["React + Tiptap<br/>useChatRoom / ChatSocket"]
  end
  subgraph Server["Server Node (1 instance)"]
    HTTP["Express 5<br/>/api/rooms, /api/rooms/:id/messages<br/>POST /api/images, GET /uploads/*"]
    HUB["ChatHub (ws)<br/>connections: connId → {socket, roomId, displayName}<br/>rooms: roomId → Set&lt;connId&gt;"]
    SAN["sanitize-html<br/>(allowlist)"]
    IMG["magic bytes + sharp<br/>(re-encode WebP)"]
  end
  DB[("PostgreSQL<br/>rooms, messages, images")]
  FS[("Local filesystem<br/>data/uploads/&lt;storageKey&gt;")]

  UI -- "1. GET phòng, lịch sử (?after=)" --> HTTP
  UI -- "2. POST multipart ảnh → imageId" --> HTTP
  UI <-- "3. WS frame: room:join/leave, message:send<br/>ack, message:new" --> HUB
  HTTP --> DB
  HTTP --> IMG --> FS
  HUB --> SAN --> DB
```

Phân chia trách nhiệm:

| Thành phần | Trách nhiệm | Không làm |
|---|---|---|
| HTTP | Danh sách phòng, lịch sử có cursor, upload ảnh | Không đẩy tin realtime |
| WebSocket | Membership theo connection, gửi tin, ack, phát `message:new` | Không truyền bytes ảnh, không phải nguồn dữ liệu lâu dài |
| PostgreSQL | Nguồn dữ liệu chuẩn: phòng, tin nhắn, metadata ảnh | Không chứa bytes ảnh, không chứa URL |
| File storage | Bytes ảnh tại `storageKey` | — |
| Editor (Tiptap) | Soạn nội dung, xuất HTML | **Không** phải ranh giới tin cậy: server luôn validate + sanitize lại |

Khi restart server, toàn bộ connection và membership (bộ nhớ) mất. Dữ liệu trong DB và storage còn nguyên. Client tự kết nối lại, join lại phòng rồi tải phần bỏ lỡ qua HTTP.

## 2. Công nghệ

| Lớp | Thư viện | Phiên bản | License |
|---|---|---|---|
| HTTP | Express | 5.3.0 | MIT |
| WebSocket server | ws | 8.23.1 | MIT |
| WebSocket client | WebSocket API của browser + `ChatSocket` tự viết (reconnect, backoff) | — | — |
| DB | PostgreSQL 17 (`embedded-postgres` 17.12.0-beta.19 cho dev) | — | PostgreSQL License / MIT |
| ORM | Prisma | 6.19.3 | Apache-2.0 |
| Validation | zod | 4.6.7 | MIT |
| Sanitizer (server, quyết định cuối) | sanitize-html | 2.18.2 | MIT |
| Sanitizer (client, lớp thứ hai) | DOMPurify | 3.5.1 | MPL-2.0 OR Apache-2.0 |
| Xử lý ảnh | sharp | 0.35.6 | Apache-2.0 |
| Multipart | busboy | 1.6.0 | MIT |
| Header bảo mật / CSP | helmet | 8.3.0 | MIT |
| UI | React 18.3.1, Vite 5.4.21, Tailwind 3.4.19, lucide-react | — | MIT / ISC |
| **Editor** | **Tiptap**: `@tiptap/react`, `@tiptap/starter-kit`, `@tiptap/pm`, `@tiptap/extensions` | **3.35.1** | **MIT** |
| Test | Vitest 5.1.2, Playwright 1.65.2 | — | MIT / Apache-2.0 |

**Chọn Tiptap thay vì Quill:** Tiptap xuất HTML trực tiếp (`getHTML()`) và có schema ProseMirror chặt. Node/mark không bật thì không tồn tại trong document, nên dán HTML lạ vào editor sẽ bị bỏ thẻ. Danh sách extension bật trong editor trùng với allowlist của server. Phần lõi MIT; không dùng extension hay dịch vụ trả phí nào.

Extension bật: Document, Paragraph, Text, Bold, Italic, BulletList, OrderedList, ListItem, ListKeymap, HardBreak, Link (`isAllowedUri` chỉ nhận http/https/mailto), UndoRedo, Placeholder. Tắt: heading, blockquote, code, codeBlock, horizontalRule, strike, underline, dropcursor, gapcursor, trailingNode.

## 3. Lược đồ dữ liệu

Migration: [server/prisma/migrations/20261204000000_init/migration.sql](server/prisma/migrations/20261204000000_init/migration.sql). Bảng nằm trong schema `chat`.

```mermaid
erDiagram
  rooms ||--o{ messages : "1 phòng - nhiều tin"
  images |o--o| messages : "0 hoặc 1 ảnh / tin; 1 ảnh gắn tối đa 1 tin"
  rooms {
    text id PK "seed: chung, web"
    text name
    timestamptz created_at
  }
  messages {
    serial id PK "server cấp, thứ tự + cursor"
    text room_id FK
    uuid client_message_id UK "idempotency"
    varchar32 display_name "nhãn tự nhập"
    text content_format "html"
    int content_version "1"
    text content_body "HTML đã sanitize; '' nếu chỉ có ảnh"
    uuid image_id UK,FK "nullable, ON DELETE RESTRICT"
    timestamptz created_at "giờ server"
  }
  images {
    uuid id PK "UUIDv4 ngẫu nhiên"
    text storage_key UK "ab/ab…32hex.webp, server sinh"
    text mime_type "theo file đã lưu"
    int width
    int height
    int byte_size
    image_status status "unattached | attached"
    timestamptz created_at
    timestamptz attached_at
  }
```

Ràng buộc ở tầng DB, đứng sau các kiểm tra trong code như một lớp phòng thủ cuối:
- `messages.client_message_id UNIQUE`: gửi lặp không thể tạo bản ghi thứ hai.
- `messages.image_id UNIQUE`: một ảnh chỉ thuộc một tin.
- `FK image_id ON DELETE RESTRICT`: job dọn dẹp không thể xóa ảnh đã gắn.
- `CHECK (content_body <> '' OR image_id IS NOT NULL)`: không có tin rỗng hoàn toàn.
- Index `(room_id, id)` cho lịch sử theo cursor; `(status, created_at)` cho job dọn.

## 4. Đặc tả HTTP

Lỗi luôn có dạng `{ "error": { "code": string, "message": string } }`.

### `GET /api/rooms`
`200 { "rooms": [{ "id": "chung", "name": "Chung" }, { "id": "web", "name": "Web" }] }`

### `GET /api/rooms/:roomId/messages`
Query: `limit` (1-100, mặc định 50) và **tối đa một** trong hai `after=<id>` hoặc `before=<id>`.

| Query | Trả về (luôn theo `id` tăng dần) | `hasMore` |
|---|---|---|
| (không cursor) | `limit` tin mới nhất | còn tin cũ hơn |
| `after=<id>` | tin có `id > after` | còn tin mới hơn (client gọi tiếp với `after` = id cuối) |
| `before=<id>` | trang ngay trước `id` | còn tin cũ hơn |

`200 { "messages": MessageDto[], "hasMore": boolean }`. Lỗi: `400 BAD_QUERY`, `404 ROOM_NOT_FOUND`. Có header `Cache-Control: no-store`.

### `POST /api/images`
`multipart/form-data`, đúng một file ở trường `image`.

| Kết quả | Mã |
|---|---|
| Thành công | `201 { "image": { id, url, mimeType: "image/webp", width, height } }` |
| Không phải multipart | `415 NOT_MULTIPART` |
| Thiếu file / sai tên trường / nhiều file | `400 NO_FILE` / `UNEXPECTED_FIELD` / `TOO_MANY_FILES` |
| File > 5 MB | `413 FILE_TOO_LARGE` (dừng nhận ngay khi vượt) |
| Magic bytes không phải JPEG/PNG/WebP | `415 UNSUPPORTED_TYPE` |
| Decode lỗi, định dạng thật khác chữ ký, > 40 MP | `422 INVALID_IMAGE` |

### `GET /uploads/<storageKey>`
Bytes ảnh WebP. Key phải khớp `^[0-9a-f]{2}/[0-9a-f]{32}\.webp$`, nếu không trả 404. Header `X-Content-Type-Options: nosniff`, `Cache-Control: immutable`.

### `GET /api/debug/connections` (chỉ khi không phải production)
Snapshot membership trong bộ nhớ: `{ connections: [{ id, roomId, displayName }], rooms: { roomId: [connId] } }`.

### MessageDto (dùng chung cho HTTP, `ack`, `message:new`)
```json
{
  "id": 1042,
  "roomId": "web",
  "clientMessageId": "6f1c2a4e-…",
  "displayName": "An",
  "content": { "format": "html", "version": 1, "body": "<p>Đọc <strong>chương 3</strong></p>" },
  "image": { "id": "…", "url": "/uploads/a3/a3f9….webp", "mimeType": "image/webp", "width": 800, "height": 600 },
  "createdAt": "2026-12-04T09:15:00.000Z"
}
```
`image` là `null` nếu tin không có ảnh. `url` được server dựng từ `storageKey` lúc trả về, DB không lưu URL.

## 5. Đặc tả WebSocket

Endpoint `ws(s)://<host>/ws`. Mỗi frame là JSON text `{ "type": string, "data": object }`. Frame binary bị từ chối (`BAD_FRAME`). Server kiểm tra header `Origin` khi upgrade: origin không nằm trong `ALLOWED_ORIGINS` thì bị trả 403 (chống Cross-Site WebSocket Hijacking).

| Hướng | type | data | Ghi chú |
|---|---|---|---|
| S→C | `hello` | `{ connectionId }` | Gửi ngay sau khi connect; client coi là "open" từ lúc này |
| C→S | `room:join` | `{ roomId, displayName }` | `displayName` được chuẩn hóa: bỏ ký tự điều khiển/ẩn, gộp khoảng trắng, 1-32 ký tự. Connection đang ở phòng khác thì server tự rời phòng đó |
| S→C | `room:joined` | `{ roomId }` | Client chỉ tải lịch sử sau frame này |
| C→S | `room:leave` | `{ roomId }` | Rời phòng chưa join → `error NOT_IN_ROOM` |
| S→C | `room:left` | `{ roomId }` | |
| C→S | `message:send` | `{ roomId, clientMessageId: uuid, content: { format: "html", version: 1, body }, imageId: uuid \| null }` | |
| S→C | `ack` | `{ clientMessageId, status: "ok", duplicate, message: MessageDto }` hoặc `{ clientMessageId, status: "error", error: { code, message } }` | Chỉ gửi cho connection đã gửi tin |
| S→C | `message:new` | `{ message: MessageDto }` | Tới mọi connection khác **đang ở đúng phòng**; không gửi lại cho người gửi |
| S→C | `error` | `{ code, message, requestType }` | Lỗi không gắn với tin nào (frame hỏng, join phòng không tồn tại). Lỗi bất ngờ phía server (vd DB lỗi khi join) → `INTERNAL`; với `room:join` client tự join lại sau 3 giây |

Mã lỗi: `BAD_FRAME`, `ROOM_NOT_FOUND`, `NOT_IN_ROOM`, `PAYLOAD_TOO_LARGE`, `EMPTY_MESSAGE`, `IMAGE_NOT_FOUND`, `IMAGE_ALREADY_ATTACHED`, `CLIENT_ID_CONFLICT`, `INTERNAL`.

Mọi frame hợp lệ đều được trả lời: lỗi bất ngờ khi xử lý `message:send` thành `ack` lỗi `INTERNAL`, khi xử lý frame khác thành `error INTERNAL`. Server không bao giờ im lặng khiến client chờ mãi.

Close code: frame > 64 KB bị đóng với `1009`. Server ping mỗi 25 giây; connection không trả pong trong một chu kỳ bị `terminate()` và bị xóa khỏi membership.

### Luồng `message:send`

```mermaid
sequenceDiagram
  participant A as Tab A (người gửi)
  participant S as Server (ChatHub)
  participant DB as PostgreSQL
  participant B as Tab B (cùng phòng)
  A->>A: hiển thị lạc quan "đang gửi…" (clientMessageId)
  A->>S: message:send {roomId, clientMessageId, content, imageId}
  S->>S: zod; membership(conn) == roomId? (không → ack NOT_IN_ROOM)
  S->>S: ≤10 KB → sanitize allowlist → rỗng? (không ảnh → EMPTY_MESSAGE)
  S->>DB: BEGIN
  S->>DB: pg_advisory_xact_lock(phòng)
  S->>DB: SELECT theo client_message_id
  alt đã có (retry)
    S->>DB: COMMIT
    S-->>A: ack {status ok, duplicate: true, message cũ} (không phát lại)
  else chưa có
    S->>DB: UPDATE images SET attached WHERE id=? AND status='unattached' (phải đúng 1 dòng)
    S->>DB: INSERT messages
    S->>DB: COMMIT
    S-->>A: ack {status ok, duplicate: false, message (id server cấp)}
    S-->>B: message:new {message}
  end
  Note over S,DB: Lỗi bất kỳ trong transaction → ROLLBACK (ảnh trở lại unattached) → ack error, KHÔNG phát
```

## 6. Quyết định thiết kế

**Bắt buộc** là yêu cầu của đề. **Tự chọn** là quyết định của nhóm, kèm lý do.

### WebSocket và đồng bộ

| Quyết định | Loại | Lựa chọn | Lý do |
|---|---|---|---|
| Room tạo sẵn hay động | Bắt buộc | Seed `chung`, `web` (`npm run db:seed`, idempotent); `GET /api/rooms` trả đúng hai phòng | Đề yêu cầu room tạo sẵn bằng seed và để "quản lý phòng" ngoài phạm vi bài |
| Kỹ thuật realtime | Tự chọn | WebSocket (`ws`) | Hai chiều liên tục; membership gắn với connection đang mở. Không dùng Socket.IO để tự quản lý `connectionId`/room/listener, dễ quan sát frame trong DevTools và dễ gửi frame giả mạo khi test |
| Lịch sử qua HTTP hay WS | Tự chọn | HTTP, cursor theo `id` | Request/response có cache, retry, phân trang sẵn; WS chỉ làm việc realtime |
| Lưu trước, phát sau | Bắt buộc | `ack` và `message:new` chỉ gửi sau khi transaction COMMIT | Tab khác không bao giờ thấy tin không tồn tại trong DB. Test: `FAULT_INJECTION=message-insert` |
| Chống trùng khi retry | Bắt buộc | `client_message_id UNIQUE` + kiểm tra trong transaction sau khóa advisory; đụng UNIQUE thì đọc lại bản ghi cũ | Retry trả bản ghi cũ (`duplicate: true`), không tạo dòng mới, không phát lại. Cùng id nhưng khác phòng → `CLIENT_ID_CONFLICT` |
| Cô lập phòng | Bắt buộc | Server không tin `roomId` của client: so với membership của connection; phát chỉ tới `rooms[roomId]` | Phòng khác không nhận được cả frame (không phải client tự lọc) |
| Membership lưu ở đâu | Tự chọn | Bộ nhớ của process (`Map`), dọn khi `close` | Chỉ đúng với một instance (xem Giới hạn) |
| Sắp xếp theo trường nào | Tự chọn | `messages.id` (serial) + `pg_advisory_xact_lock` theo phòng | Khóa làm cho các tin cùng phòng commit tuần tự, nên thứ tự `id` trùng thứ tự commit. Nhờ vậy `?after=<lastId>` không bỏ sót tin có id nhỏ hơn nhưng commit muộn hơn. Không dùng đồng hồ client |
| Hiển thị lạc quan hay chờ ack | Tự chọn | Lạc quan: tin chờ nằm cuối danh sách với nhãn "đang gửi…"/"chờ kết nối…"; khớp ack bằng `clientMessageId`; chỉ hiện "đã gửi" khi có ack chứa `id` | Phản hồi nhanh. Quá 10 giây không có ack thì báo lỗi kèm nút Gửi lại / Sửa / Bỏ |
| Đồng bộ sau reconnect | Tự chọn | Backoff 0,5 → 10 giây có jitter. Có `hello` mới thì `room:join` → chờ `room:joined` → `GET ?after=<syncedId>` lặp tới `hasMore=false`, cursor là id cuối của trang vừa tải → hợp nhất theo `id` → gửi lại tin còn chờ với **cùng** `clientMessageId`. `syncedId` là mốc "mọi tin có id ≤ mốc đã có trên tab", tách khỏi "id lớn nhất đã thấy" | Join trước rồi mới tải, nên tin đến trong lúc tải không bị lọt. Cursor không đi theo id lớn nhất đã thấy, vì tin realtime tới giữa lúc tải sẽ làm nhảy qua đoạn chưa tải (BUG-04). Tin bị mất ack nhưng đã lưu sẽ xuất hiện trong lịch sử và được khớp lại bằng `clientMessageId` |
| Listener khi đổi phòng/reconnect | Bắt buộc | `ChatSocket` gỡ `onmessage/onclose…` của socket cũ trước khi tạo socket mới. `useChatRoom` đăng ký bằng `subscribe()` và gỡ trong cleanup của `useEffect`. Kết quả HTTP trễ của phòng cũ bị bỏ nhờ bộ đếm thế hệ | Không nhân đôi tin dù đổi phòng/reconnect nhiều lần (E2E kiểm tra) |
| Frame của một connection | Tự chọn | Xử lý tuần tự bằng hàng đợi Promise | `room:join` xong mới tới `message:send` gửi ngay sau đó |

### Rich content

| Quyết định | Loại | Lựa chọn | Lý do |
|---|---|---|---|
| Editor | Tự chọn | Tiptap 3.35.1 (MIT) | Xem mục 2 |
| Nguồn chuẩn | Tự chọn | HTML, lưu kèm `content_format='html'`, `content_version=1` | Sau khi sanitize thì hiển thị được ngay; hầu hết editor nhập được HTML nếu đổi editor; khớp sanitizer allowlist chuẩn |
| Định dạng hỗ trợ | Bắt buộc | `p, br, strong, em, ul, ol, li, a[href]` (`b`→`strong`, `i`→`em`) | Theo đề |
| Validate và sanitize ở đâu | Bắt buộc | Server, trước khi lưu và trước khi phát ([content/sanitize.ts](server/src/content/sanitize.ts)). Client chạy DOMPurify với cùng allowlist trước khi `dangerouslySetInnerHTML` | Editor không phải ranh giới tin cậy; ai cũng gửi được frame tùy ý |
| Chính sách link | Bắt buộc | `href` chỉ giữ khi là URL tuyệt đối scheme `http:`, `https:`, `mailto:` (phân tích bằng `new URL`, nên `java\tscript:` hay entity cũng bị nhận ra). URL tương đối, `//host`, `javascript:`, `data:` thì bị bỏ `href`, chữ vẫn giữ. Khi hiển thị, client thêm `target="_blank" rel="noopener noreferrer nofollow"` | OWASP: link là dữ liệu không tin cậy |
| Thẻ nguy hiểm | Bắt buộc | `script, style, iframe, object, embed, template, svg, math, noscript…` bị bỏ **cả nội dung**; thẻ khác bị bỏ thẻ, giữ chữ; mọi thuộc tính ngoài `href` (`on*`, `style`) bị bỏ | Allowlist, không phải blocklist |
| Giới hạn kích thước | Tự chọn | 10 KB (bytes UTF-8) cho HTML gốc **và** HTML sau sanitize; vượt thì từ chối cả tin (không cắt). Frame WS tối đa 64 KB | |
| Tin rỗng | Bắt buộc | Trích text thuần, bỏ ký tự zero-width/`&nbsp;`, trim. Rỗng và không có ảnh → `EMPTY_MESSAGE`. Rỗng nhưng có ảnh → lưu `body = ''`. DB có CHECK | `<p></p>`, `<p><br></p>`, `<script>…</script>` đều là rỗng |
| Hiển thị tin cũ | Tự chọn | Client chỉ render `html@1`; format/version khác hiện "[Định dạng nội dung không được hỗ trợ]" | Đổi editor sau này thì thêm renderer theo version thay vì sửa dữ liệu cũ |
| CSP | Tự chọn | helmet: `script-src 'self'`, `object-src 'none'`, `frame-ancestors 'none'` | Lớp giảm thiệt hại thêm, không thay sanitize |

### Ảnh đính kèm

| Quyết định | Loại | Lựa chọn | Lý do |
|---|---|---|---|
| Truyền ảnh | Bắt buộc | Upload multipart qua HTTP; tin chỉ mang `imageId`. Không Base64 trong nội dung, không binary qua WS | Cache/CDN được, lịch sử không phải tải bytes ảnh |
| Kiểm tra file | Bắt buộc | Magic bytes (JPEG `FFD8FF`, PNG `89504E47…`, WebP `RIFF…WEBP`), rồi sharp decode toàn bộ và định dạng decode phải khớp chữ ký; tối đa 40 MP | Tên file, đuôi, MIME từ browser không được tin |
| Chuẩn hóa | Tự chọn | Xoay theo EXIF, thu cạnh dài ≤ 2048 px, re-encode WebP q82, **bỏ metadata EXIF/GPS** | Bytes lưu trữ do server tạo ra (loại file polyglot), ảnh nhỏ hơn, không lộ vị trí |
| Giới hạn | Tự chọn | 5 MB, 1 file / request; dừng nhận ngay khi vượt | |
| Nơi lưu | Tự chọn | Local filesystem `server/data/uploads` (ngoài source code, ghi file tạm rồi rename) | Đề cho phép; lớp `LocalStorage` tách riêng để thay bằng object storage |
| Storage key và URL | Tự chọn | Server sinh `storageKey` = 128 bit ngẫu nhiên (không dùng tên gốc, khác `imageId`); URL `/uploads/<key>` dựng lúc trả response | Đổi nơi lưu không phải sửa bản ghi tin |
| Gắn ảnh vào tin | Bắt buộc | Trong **cùng transaction** lưu tin: `UPDATE … WHERE id=? AND status='unattached'` phải đổi đúng 1 dòng, rồi mới INSERT | Hai tin tranh nhau một ảnh thì chỉ một tin thắng; tin lỗi thì rollback, ảnh vẫn `unattached` |
| Ảnh không dùng | Tự chọn | Job mỗi 10 phút (và `npm run cleanup`): xóa bản ghi `unattached` cũ hơn 24 giờ (DELETE có điều kiện status) rồi xóa file; sau đó quét file không có bản ghi và cũ hơn cả TTL lẫn 1 phút | An toàn khi chạy song song với gửi tin (khóa dòng của Postgres). Mốc 1 phút tránh xóa file của upload đang dở (đã ghi file, chưa ghi DB) khi dọn tay với TTL = 0 |
| Upload lỗi | Bắt buộc | Editor không bị đụng tới; ô ảnh báo lỗi kèm Thử lại / Bỏ ảnh; nút Gửi khóa khi đang upload. Bản nháp (HTML + ảnh đã upload) lưu `sessionStorage` theo phòng | Mất mạng, reload hay đổi phòng không mất chữ đang soạn |

## 7. Giới hạn còn tồn tại

1. **Một instance server.** Membership nằm trong bộ nhớ process. Chạy nhiều instance sau load balancer thì tin không tới connection ở instance khác. Muốn mở rộng cần message broker (Redis pub/sub, Postgres LISTEN/NOTIFY).
2. **Display name không xác thực.** Hai tab có thể cùng tên "An"; hệ thống không dùng tên cho quyết định phân quyền nào.
3. **`imageId` chưa gắn hoạt động như bearer token.** Không có đăng nhập nên server không biết ai upload. Ai biết một `imageId` còn `unattached` (UUIDv4, 122 bit ngẫu nhiên) đều có thể gắn nó vào tin của mình trong thời gian TTL.
4. **Ảnh và lịch sử là công khai** với bất kỳ ai truy cập được server (không có phân quyền). URL ảnh khó đoán nhưng không bí mật.
5. **Không có rate limit** cho gửi tin hay upload; một client có thể spam.
6. **Allowlist cắt dữ liệu vĩnh viễn.** Nội dung bị loại khi sanitize không được lưu, nên mở rộng allowlist sau này không khôi phục được tin cũ.
7. **Membership có thể "treo" tối đa ~50 giây** sau khi client mất mạng đột ngột (2 chu kỳ ping 25 giây). Trong lúc đó server vẫn ghi frame vào socket chết; việc này không ảnh hưởng tính đúng vì client tải phần bỏ lỡ khi nối lại.
8. **Tin đang chờ chỉ nằm trong bộ nhớ tab.** Reload hoặc bấm đổi tên hiển thị ngay khi tin còn "đang gửi"/"chờ kết nối" (chưa ack) thì tin đó mất khỏi giao diện; nếu server chưa lưu thì tin không bao giờ được gửi. Nếu server đã lưu, tin vẫn xuất hiện trong lịch sử. Tin chờ của một phòng chỉ được gửi lại khi tab quay về đúng phòng đó (server chỉ nhận tin của phòng connection đang tham gia). Bản nháp chưa gửi thì được giữ qua reload.
9. **`messages.id` là `serial` (int4)**, đủ khoảng 2,1 tỉ tin; hệ thống lớn cần `bigserial`.
10. **Khóa advisory theo phòng** tuần tự hóa việc ghi trong một phòng. Phù hợp với lưu lượng chat của lớp học, có thể là nút cổ chai với phòng rất đông.
11. **Không giới hạn số tin chờ/gửi lại** phía client và không có hàng đợi bền vững (IndexedDB).
12. **Bundle web ~620 KB** (gzip ~200 KB), chủ yếu do ProseMirror; chưa tách chunk.

## 8. Phần do coding agent sinh và phần nhóm rà soát

Mã nguồn và tài liệu được sinh bằng coding agent (Claude Code) theo đặc tả ở trên, sau khi nhóm duyệt stack, lược đồ DB và hợp đồng HTTP/WebSocket. Trong lúc làm, agent chạy toàn bộ test và tự sửa các lỗi mà test phát hiện (BUG-01…03 trong [TESTING.md](TESTING.md)). Sau đó một lượt audit code bằng coding agent tìm thêm BUG-04…07; mỗi lỗi được tái hiện, sửa và có test hồi quy. Lần chạy gần nhất: server 107, E2E 8.

| Phần | Sinh bởi agent | Nhóm tự rà soát / chỉnh sửa (nhóm điền) |
|---|---|---|
| Đặc tả, lược đồ DB, hợp đồng HTTP/WS (mục 3-5) | Có | |
| `server/src/ws/hub.ts` (membership, lưu-rồi-phát) | Có | |
| `server/src/messages/service.ts` (idempotency, transaction, gắn ảnh) | Có | |
| `server/src/content/sanitize.ts` (allowlist) | Có | |
| `server/src/images/*` (magic bytes, re-encode, cleanup) | Có | |
| `web/src/hooks/useChatRoom.ts`, `web/src/lib/socket.ts` | Có | |
| `web/src/components/*` (UI, Tiptap) | Có | |
| Bộ test (Vitest, Playwright), TESTING.md | Có | |
| Kiểm thử thủ công trên trình duyệt + video | Không | |
