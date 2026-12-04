# TESTING - Sóng Chat

| Lớp | Công cụ | Lệnh | Phạm vi |
|---|---|---|---|
| Unit | Vitest | `npx vitest run test/unit` | Allowlist sanitize (21 payload), tin rỗng, giới hạn bytes, xác thực tệp theo nội dung, re-encode/EXIF, schema frame/hồ sơ |
| Integration | Vitest + server thật + PostgreSQL thật (`songchat_test`) + client `ws` thô | `npx vitest run test/integration` | Cô lập phòng, NO_PROFILE, giả mạo frame, lưu-rồi-phát, idempotency (tuần tự + đồng thời), mất ack, XSS, reply, reaction, thu hồi (khóa thiết bị), tạo phòng, upload, gắn tệp trong transaction, 1 ảnh/tin, cleanup, restart |
| E2E | Playwright | `npm run e2e` (`PW_CHANNEL=msedge` nếu không tải Chromium) | Giao diện thật nhiều tab: realtime, số chưa đọc, đổi phòng, reload, mất kết nối, upload lỗi/chậm, file giả, reaction/thu hồi, XSS |

Cần `npm run db:local` đang chạy. Integration/E2E dùng database `songchat_test` và thư mục tệp riêng.

**Lần chạy gần nhất (04/12/2026, Windows 11, Node 26.10, Edge):** `npm test` → 5 files, **95 passed**; `npm run e2e` → **7 passed**; `npm run lint` (TypeScript strict) → 0 lỗi.

## 1. Ma trận kịch bản bắt buộc

| # | Tình huống | Tự động | Thủ công |
|---|---|---|---|
| 1 | Nhiều tab cùng/khác phòng, không lọt phòng | `chat.test.ts` › *tin tới đúng các tab đang ở phòng…*; E2E #1 | M1 |
| 2 | Đổi phòng nhiều lần không lặp | `chat.test.ts` › *đổi phòng nhiều lần…*; E2E #1 | M2 |
| 3 | Reload | E2E #2 | M3 |
| 4 | Restart server (tin, reaction, tệp còn) | `restart.test.ts` | M4 |
| 5 | Mất kết nối khi tab khác gửi | `chat.test.ts` › *?after=<lastId> theo trang*; E2E #3 | M5 |
| 6 | Gửi lặp cùng `clientMessageId` | `chat.test.ts` › *gửi lặp tuần tự*, *đồng thời*, *drop-ack*; E2E #7 | M6 |
| 7 | Frame giả mạo vào phòng chưa join | `chat.test.ts` › *giả mạo frame…* (send, react, typing); E2E #7 | M7 |
| 8 | XSS qua WS | `sanitize.test.ts`; `chat.test.ts` › *gửi thẳng qua WS…*; E2E #7 | M8 |
| 9 | Tin rỗng `<p></p>` | `sanitize.test.ts`; `chat.test.ts` › *tin rỗng…* | M8 |
| 10 | `.txt` đổi đuôi `.png` | `files-and-protocol.test.ts`; `uploads.test.ts`; E2E #5 | M9 |
| 11 | Dùng lại id tệp đã gắn; 2 ảnh một tin | `uploads.test.ts` › *dùng lại…*, *2 ảnh…*, *tranh nhau…* | M10 |
| 12 | Mất mạng khi upload, draft không mất | E2E #4 (route abort) + #5 (draft sau reload) | M11 |
| 13 | Lỗi ghi DB → không phát | `chat.test.ts` › *DB lỗi…*; `uploads.test.ts` › *rollback* | M12 |
| 14 | Dọn tệp unattached | `uploads.test.ts` › *dọn tệp chưa gắn* | M13 |

Tính năng giữ lại từ bản gốc cũng có test: reaction (chỉ phát trong phòng, emoji hợp lệ), thu hồi (đúng hồ sơ + đúng thiết bị, xóa tệp), typing theo phòng, tạo phòng, trả lời tin (cùng phòng).

## 2. Công cụ hỗ trợ

- DevTools → Network → **WS** (Chrome mới: **Socket**) → dòng `ws` → tab **Messages**: xem frame. HMR của Vite là một dòng WS khác (có `?token=`), bỏ qua.
- **Công cụ kiểm thử** (dưới hồ sơ ở sidebar): `connectionId`, ô *Mô phỏng mất kết nối WebSocket* (đóng WS và chặn tự nối lại), link membership trên server.
- `npm run db:report`: tin mỗi phòng, bảng `attachments` (status, message_id, `file_exists`), số `client_message_id` trùng, số tin có hơn 1 ảnh, tệp mồ côi.
- Gửi frame tùy ý từ Console của tab đang mở app:

```js
const ws = new WebSocket(`ws://${location.host}/ws`);
ws.onmessage = (e) => console.log('←', JSON.parse(e.data));
const send = (type, data) => ws.send(JSON.stringify({ type, data }));
send('user:join', { user: { id: 'user-thao-vy', name: 'Thảo Vy' }, deviceKey: 'x'.repeat(40) });
send('room:join', { roomId: 'room-design-team' });
const msg = (body, extra = {}) => ({ roomId: 'room-design-team', clientMessageId: crypto.randomUUID(),
  content: { format: 'html', version: 1, body }, attachments: [], replyToId: null, ...extra });
```

- Giả lập sự cố (`.env`, restart): `FAULT_INJECTION=message-insert` (ghi lỗi → ack `INTERNAL`, không phát), `FAULT_INJECTION=drop-ack` (lưu + phát nhưng mất ack lần đầu → sau 10 giây "Gửi lại" → `duplicate: true`).

## 3. Kịch bản thủ công (quay video)

Chuẩn bị 3 cửa sổ: **A** Chrome (Lan Phương, *Nhóm Thiết Kế*), **B** Chrome ẩn danh (đổi hồ sơ → Quốc Bảo, *Nhóm Thiết Kế*), **C** Edge (Minh Anh, phòng *Minh Anh*). Mỗi cửa sổ mở DevTools → Network.

| # | Bước | Kỳ vọng |
|---|---|---|
| M1 | A gửi tin có **đậm**, danh sách, link | B hiện ngay (`message:new`); A có `ack` kèm `id` và "✓ Đã gửi". C **không** có `message:new`, chỉ có `room:activity` (không chứa chữ) và số chưa đọc ở *Nhóm Thiết Kế* tăng |
| M2 | C bấm qua lại *Nhóm Thiết Kế* ↔ *Minh Anh* 5 lần; A gửi tin | C thấy tin đúng một lần; WS có `room:leave`/`room:join`; `/api/debug/connections`: C ở một phòng |
| M3 | Reload A | Vẫn Lan Phương, vẫn *Nhóm Thiết Kế*, lịch sử đủ; Network: `GET …/messages?limit=50` sau `room:joined` |
| M4 | `npm run build && npm start`; Ctrl+C rồi `npm start` lại | Các tab tự nối lại; tin, reaction, ảnh, tệp còn nguyên; `db:report` khớp |
| M5 | B bật *Mô phỏng mất kết nối*; A gửi 3 tin; B gửi 1 tin ("Đang gửi…"); B tắt mô phỏng | B nhận đủ 3 tin đúng thứ tự (`GET …?after=<lastId>`); tin của B tự gửi, A nhận đúng một lần |
| M6 | Console: `const m = msg('<p>lặp</p>'); for (let i=0;i<3;i++) send('message:send', m)` | 3 ack `duplicate` false/true/true cùng `id`; B nhận 1 `message:new`; `db:report`: trùng = 0 |
| M7 | Console: `send('message:send', { ...msg('<p>giả</p>'), roomId: 'room-minh-anh' })` | `ack` `NOT_IN_ROOM`; C không nhận gì |
| M8 | Console: gửi `<img src=x onerror=alert(1)>`, `<p><a href="javascript:alert(1)">x</a></p>`, `<script>alert(1)</script><p>s</p>`, `<iframe src="https://example.com"></iframe><p>i</p>`, `<p style="color:red">st</p>`, `<p></p>` | Không có alert; ack trả HTML sạch; payload chỉ có `<img>`/`<p></p>` → `EMPTY_MESSAGE`; xem `content_body` trong DB |
| M9 | Tạo `fake.txt` (chữ), đổi tên `fake.png`, đính kèm, Gửi | Báo "không phải ảnh JPEG, PNG, WebP hoặc GIF"; chữ đang soạn còn; `POST /api/uploads` → 415; không có tệp/bản ghi mới |
| M10 | Đính kèm 2 ảnh | Ảnh thứ hai bị từ chối ngay ("tối đa 1 hình ảnh"). Console: gửi 2 tin cùng một `attachmentId` → tin 2 `ATTACHMENT_ALREADY_ATTACHED` |
| M11 | Soạn chữ + chọn ảnh; DevTools → Offline; Gửi | Lỗi upload, chữ và ảnh vẫn trong ô soạn; bật mạng, Gửi lại → thành công; reload giữa chừng: chữ nháp còn |
| M12 | `FAULT_INJECTION=message-insert`, gửi tin có ảnh | ack `INTERNAL`, tab khác không nhận gì, tệp vẫn `unattached`; bỏ biến, restart, *Gửi lại* → thành công |
| M13 | Làm M12 (tin có ảnh bị lỗi ghi) rồi bấm *Bỏ* ở tin lỗi → ảnh đã upload còn `unattached` (`db:report`); chạy `npm run cleanup -- --ttl-minutes=0` | Bản ghi + tệp của ảnh unattached bị xóa; ảnh/tệp đã gắn tin còn nguyên |
| M14 | A thu hồi tin của mình; B (đổi sang hồ sơ Lan Phương) thử thu hồi tin của A | A: mọi tab thấy "Tin nhắn đã được thu hồi", tệp bị xóa khỏi `data/uploads`. B: báo lỗi "Chỉ người gửi, trên trình duyệt đã gửi…" |

## 4. Bug report

### BUG-01 (bản gốc): Tin nhắn lọt sang mọi connection
- **Tái hiện:** bản gốc, mở 2 tab ở 2 phòng khác nhau, DevTools → WS. Gửi tin ở phòng 1.
- **Thực tế:** tab phòng 2 nhận đủ frame `message:new` (kể cả nội dung); giao diện chỉ ẩn nhờ client lọc.
- **Nguyên nhân:** `broadcast(wss, …)` duyệt `wss.clients`.
- **Sửa:** `room:join` + `ChatHub.broadcastRoom`; phòng khác chỉ nhận `room:activity` không nội dung. **Test:** `chat.test.ts` kiểm tra frame của tab phòng khác không chứa chữ của tin.

### BUG-02 (bản gốc): Gửi lại sau mất kết nối tạo tin trùng
- **Nguyên nhân:** `clientId` không unique; server luôn tạo id mới; client xếp hàng frame rồi gửi lại khi nối lại.
- **Sửa:** `client_message_id UUID UNIQUE` + trả bản ghi cũ. **Test:** *gửi lặp*, *đồng thời*, *drop-ack*.

### BUG-03 (bản gốc): Màu chữ bị mất khi gửi
- **Tái hiện:** bản gốc, chọn chữ → màu đỏ → gửi.
- **Thực tế:** tin hiện màu mặc định. Đã kiểm chứng: trên Edge, `execCommand('foreColor', false, '#dc2626')` sinh `<font color="#dc2626">chu do</font>`; `sanitizeRichHtml` của bản gốc trả về `chu do` vì danh sách thẻ của nó không có `font`.
- **Xử lý:** đổi sang Quill; màu chữ không thuộc allowlist bắt buộc nên bị bỏ khỏi thanh công cụ (xem DESIGN mục 6).

### BUG-04 (bản gốc): Ghi dữ liệu lỗi vẫn phát tin
- **Nguyên nhân:** `saveStore` nuốt lỗi `writeFileSync` rồi `broadcast` vẫn chạy → tab khác thấy tin không tồn tại sau restart.
- **Sửa:** transaction PostgreSQL, phát sau commit. **Test:** *DB lỗi → ack INTERNAL, không phát*.

### BUG-05 (bản gốc): Ai cũng thu hồi được tin của người khác
- **Tái hiện:** bản gốc, đổi hồ sơ sang người gửi rồi bấm thu hồi.
- **Sửa:** kiểm tra thêm khóa thiết bị (sha256). **Test:** *chỉ người gửi trên đúng trình duyệt…*.
