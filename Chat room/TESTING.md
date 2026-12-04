# TESTING - Realtime Chat Room

Gồm ba lớp kiểm thử:

| Lớp | Công cụ | Chạy | Phạm vi |
|---|---|---|---|
| Unit | Vitest | `cd server && npm run test:unit` | Allowlist sanitize, tin rỗng, giới hạn kích thước, magic bytes, re-encode/EXIF, schema frame |
| Integration | Vitest + server thật + PostgreSQL thật (`chat_test`) + client `ws` thô | `cd server && npm run test:integration` | Cô lập phòng, membership, lưu-rồi-phát, idempotency (tuần tự + đồng thời), mất ack, XSS qua WS, upload, gắn ảnh trong transaction, cleanup, restart |
| E2E | Playwright (Chromium hoặc `PW_CHANNEL=msedge`) | `cd web && npm run e2e` | Nhiều tab thật, đổi phòng, reload, mất kết nối, upload lỗi/chậm, file giả, XSS hiển thị |

Integration và E2E cần `npm run db:local` (thư mục `server`) đang chạy. Cả hai dùng database `chat_test`, không đụng dữ liệu dev.

**Kết quả lần chạy gần nhất (04/12/2026, Windows 11, Node 24.11, Edge):** server `5 files, 107 tests passed`, E2E `8 passed`. Ngoài ra cả bộ E2E đã chạy với `FAULT_INJECTION=room-join` (mọi connection lỗi ở lần join đầu): các test đi qua giao diện đều qua nhờ client tự join lại; hai test mở WebSocket thô (không có logic thử lại) thì không áp dụng.

## 1. Ma trận kịch bản bắt buộc

| # | Tình huống | Test tự động | Kiểm tra thủ công (mục 3) |
|---|---|---|---|
| 1 | Nhiều tab cùng phòng và khác phòng: tin tới đúng phòng, không lọt | `chat.test.ts` › *tin gửi vào phòng chỉ tới các tab cùng phòng…*; E2E › *tin mới hiện tức thời…* | M1 |
| 2 | Đổi phòng nhiều lần không lặp tin | `chat.test.ts` › *đổi phòng nhiều lần…*; E2E › *…đổi phòng nhiều lần không nhân đôi* | M2 |
| 3 | Reload trang: dữ liệu còn | E2E › *reload trang…* | M3 |
| 4 | Restart server: tin và ảnh còn, client join lại | `restart.test.ts` | M4 |
| 5 | Ngắt mạng khi tab khác đang gửi → nối lại không mất, không trùng | `chat.test.ts` › *tab mất kết nối rồi tải ?after=…*; E2E › *mất kết nối khi tab khác đang gửi…*, *bỏ lỡ nhiều hơn một trang catch-up và có tin mới tới giữa chừng…* (150 tin bỏ lỡ + 1 tin realtime) | M5 |
| 6 | Gửi lặp cùng `clientMessageId` → DB 1 bản ghi | `chat.test.ts` › *gửi lặp…*, *nhiều connection gửi đồng thời…*, *mất ack (FAULT drop-ack)…*; E2E › *payload XSS… gửi lặp…* | M6 |
| 7 | Giả mạo frame vào phòng chưa join → từ chối | `chat.test.ts` › *giả mạo frame gửi vào phòng chưa join…*; E2E (frame giả mạo trong test XSS) | M7 |
| 8 | Payload XSS qua WS (`<img onerror>`, `javascript:`, `<script>`, `<iframe>`, `style`) | `sanitize.test.ts` (21 payload); `chat.test.ts` › *gửi thẳng qua WS…* (lưu DB + phát đều đã sạch); E2E › *payload XSS… không chạy ở tab khác* | M8 |
| 9 | Tin rỗng `<p></p>` (và `<p> </p>`, `<p>&nbsp;</p>`, `<p><br></p>`, chỉ `<script>`) | `sanitize.test.ts` › *tin rỗng*; `chat.test.ts` › *tin rỗng … bị từ chối* | M8 |
| 10 | File `.txt` đổi đuôi `.png` | `images.test.ts` › *file .txt đổi đuôi .png…*; E2E › *file .txt đổi đuôi .png…* | M9 |
| 11 | Dùng lại `imageId` đã gắn | `images.test.ts` › *dùng lại imageId đã gắn…*, *hai tin tranh nhau cùng một ảnh…* | M10 |
| 12 | Ngắt mạng khi upload → draft không mất | E2E › *upload ảnh: … mất mạng khi upload thì giữ nguyên chữ đang soạn…* | M11 |
| 13 | Lỗi ghi DB → không phát; gửi lại được | `chat.test.ts` › *DB lỗi khi ghi…*, *DB lỗi khi join…*, *DB lỗi ngoài transaction khi gửi tin…*; `images.test.ts` › *ghi tin lỗi → rollback…* | M12, M14 |
| 14 | Dọn ảnh `unattached` quá hạn (DB + file + file mồ côi) | `images.test.ts` › *dọn ảnh chưa gắn*, *dọn với TTL = 0 không xóa file vừa ghi…* | M13 |

Các test khác: join phòng không tồn tại, origin lạ bị chặn khi upgrade, disconnect dọn membership, frame hỏng/binary/sai format không làm sập connection, frame > 64 KB bị đóng 1009, nội dung > 10 KB bị từ chối, phân trang `before`/`after`, path traversal ở `/uploads`, ảnh > 5 MB → 413, ảnh hỏng → 422, EXIF bị bỏ.

## 2. Công cụ hỗ trợ kiểm thử thủ công

- **DevTools → Network:** bộ lọc `Fetch/XHR` (lịch sử, upload) và `WS` → chọn `/ws` → tab *Messages* để xem từng frame.
- **Công cụ kiểm thử** (góc dưới sidebar): hiện `connectionId` và ô *Mô phỏng mất kết nối WebSocket*. Ô này đóng WS và chặn tự nối lại cho tới khi bỏ chọn. Chế độ Offline của DevTools không đóng WebSocket đang mở trên mọi phiên bản Chrome/Edge, nên dùng ô này cho chắc.
- **Membership trên server:** http://localhost:4100/api/debug/connections
- **Đối chiếu DB ↔ kho file:** `cd server && npm run db:report` (tin mỗi phòng, bảng `images`, `file_exists`, số `client_message_id` trùng, file mồ côi). Hoặc `npm run db:studio`.
- **File ảnh:** thư mục `server/data/uploads/`.
- **Gửi frame tùy ý** (Console của một tab đang mở app):

```js
const ws = new WebSocket(`ws://${location.host}/ws`);
ws.onmessage = (e) => console.log("←", JSON.parse(e.data));
const send = (type, data) => ws.send(JSON.stringify({ type, data }));
// sau khi thấy "hello":
send("room:join", { roomId: "web", displayName: "Mallory" });
const msg = (body, extra = {}) => ({ roomId: "web", clientMessageId: crypto.randomUUID(), content: { format: "html", version: 1, body }, imageId: null, ...extra });
```

- **Giả lập sự cố:** đặt trong `server/.env` rồi restart server:
  - `FAULT_INJECTION=message-insert`: mọi lần ghi tin đều lỗi → ack `INTERNAL`, không có `message:new`.
  - `FAULT_INJECTION=drop-ack`: tin được lưu và phát cho người khác, nhưng ack lần đầu bị "làm mất". Sau 10 giây tab gửi báo lỗi; bấm *Gửi lại* thì nhận ack `duplicate: true` cùng `id`, không có bản ghi thứ hai.
  - `FAULT_INJECTION=room-join`: lần `room:join` đầu tiên của mỗi connection lỗi như DB lỗi thoáng qua → server trả `error INTERNAL`, tab báo "đang thử lại" rồi tự join lại sau 3 giây.

## 3. Kịch bản thủ công (dùng khi quay video)

Chuẩn bị: chạy theo README (dev hoặc bản build một cổng), mở 3 cửa sổ: **A** (Chrome, tên An, # Chung), **B** (Chrome ẩn danh, tên Bình, # Chung), **C** (Edge, tên Chi, # Web). Mỗi cửa sổ mở DevTools → Network → WS.

| # | Bước | Kỳ vọng |
|---|---|---|
| M1 | A gửi "xin chào" (có **đậm**, danh sách, link) | B hiện ngay; C không hiện **và không nhận frame** nào trong tab WS. A thấy frame `ack` có `id`, nhãn "✓ đã gửi"; B thấy `message:new` cùng `id` |
| M2 | C bấm Chung → Web → Chung → Web → Chung. A gửi một tin | C thấy tin đúng **một** lần. Trong tab WS của C, mỗi lần đổi phòng có `room:leave`/`room:join`. `/api/debug/connections`: C chỉ nằm ở một phòng |
| M3 | Reload A (F5) | Vào thẳng # Chung, lịch sử đủ, không trùng. Network: `GET /api/rooms/chung/messages?limit=50` sau frame `room:joined` |
| M4 | Bản build một cổng: Ctrl+C server, chờ badge "Mất kết nối…", `npm start` lại | Các tab tự kết nối lại (backoff), tin và ảnh cũ còn nguyên. `db:report` khớp giao diện |
| M5 | B bật *Mô phỏng mất kết nối*. A gửi 3 tin. B soạn và gửi 1 tin (hiện "chờ kết nối…"). B tắt mô phỏng | B nhận đủ 3 tin, đúng thứ tự, không trùng (Network: `GET …?after=<lastId>`). Tin của B được gửi tự động, A nhận đúng một lần |
| M6 | Console (mục 2): `const m = msg("<p>lặp</p>"); for (let i=0;i<3;i++) send("message:send", m)` | 3 ack: `duplicate` false, true, true, cùng `id`. B nhận 1 `message:new`. `db:report`: `client_message_id trùng: 0` |
| M7 | Console: join `web` rồi `send("message:send", { ...msg("<p>giả</p>"), roomId: "chung" })` | `ack` `NOT_IN_ROOM`; A/B (# Chung) không nhận gì; DB không có dòng mới |
| M8 | Console: gửi lần lượt `<img src=x onerror=alert(1)>`, `<p><a href="javascript:alert(1)">x</a></p>`, `<script>alert(1)</script><p>s</p>`, `<iframe src="https://example.com"></iframe><p>i</p>`, `<p style="color:red">st</p>`, `<p></p>` | Không có alert. Ack trả `body` đã sạch (`<p>s</p>`, `<p><a>x</a></p>`…). Hai payload chỉ có `<img>`/`<p></p>` → `EMPTY_MESSAGE`. Kiểm tra cột `content_body` trong DB |
| M9 | Tạo `fake.txt` (nội dung chữ), đổi tên `fake.png`, đính kèm | Ô ảnh báo "không phải ảnh JPEG, PNG hoặc WebP"; Network: `POST /api/images` → 415; không có file mới trong `data/uploads`, không có dòng trong `images` |
| M10 | Console: upload một ảnh (bằng UI ở tab khác, xem `imageId` trong response), gửi 2 tin cùng `imageId` | Tin 1 ok, tin 2 `IMAGE_ALREADY_ATTACHED` |
| M11 | Soạn chữ, DevTools → Network → Offline (hoặc tắt Wi-Fi), chọn ảnh | Upload lỗi, chữ còn nguyên, nút Gửi khóa trong lúc tải. Bật mạng lại → *Thử lại* → gửi được. Reload giữa chừng: chữ nháp vẫn còn |
| M12 | `FAULT_INJECTION=message-insert`, restart, gửi tin có ảnh | Ack `INTERNAL`, tab khác không nhận gì, ảnh trong DB vẫn `unattached`. Bỏ biến, restart, *Gửi lại* → thành công |
| M13 | Upload ảnh rồi bỏ (không gửi). `npm run cleanup -- --ttl-minutes=0` | Bản ghi `unattached` và file bị xóa; ảnh đã gắn còn nguyên |
| M14 | `FAULT_INJECTION=room-join`, restart, mở tab vào phòng | Tab WS: `room:join` → `error` `INTERNAL` (`requestType: "room:join"`), thanh trên báo "đang thử lại"; ~3 giây sau có `room:join` mới → `room:joined`, lịch sử tải bình thường |

## 4. Bug report phát hiện trong quá trình làm

### BUG-01: Danh sách tin bị nhân đôi sau khi đổi phòng hoặc reload

- **Phát hiện bởi:** E2E *tin mới hiện tức thời… đổi phòng nhiều lần không nhân đôi* và *reload trang…* (lần chạy đầu: thấy 8 bản và 2 bản của cùng một tin).
- **Tái hiện:** vào # Web, đổi phòng Chung ↔ Web vài lần → mỗi lần đổi, phía trên xuất hiện thêm một khối "Đang tải lịch sử…" hoặc danh sách tin cũ.
- **Kỳ vọng:** mỗi tin hiện đúng một lần.
- **Thực tế:** DB chỉ có 1 bản ghi (đã kiểm tra bằng truy vấn), nhưng DOM có nhiều danh sách `MessageList` cùng lúc.
- **Nguyên nhân:** trong `ChatView`, hai phần tử anh em `<MessageList key={room.id}>` và `<Composer key={room.id}>` dùng **cùng key**. React không reconcile đúng các phần tử trùng key, nên các `MessageList` cũ không bị gỡ khỏi DOM.
- **Sửa:** key riêng `list-<room>` và `composer-<room>` ([web/src/components/ChatView.tsx](web/src/components/ChatView.tsx)).
- **Chặn hồi quy:** hai test E2E trên giờ đều qua.

### BUG-02: Yêu cầu "Sửa" tin lỗi bị áp lại sau khi đổi phòng

- **Phát hiện bởi:** rà soát code sau khi E2E qua.
- **Tái hiện:** ở # Chung có tin gửi lỗi → bấm *Sửa* (nội dung về ô soạn) → đổi sang # Web rồi quay lại # Chung → nội dung "Sửa" cũ ghi đè bản nháp mới của # Chung.
- **Nguyên nhân:** `restore` nằm trong state của `ChatView` và không bao giờ bị xóa; `Composer` mount lại sau khi đổi phòng lại áp nó lần nữa.
- **Sửa:** `RestoreRequest` mang `roomId`; Composer chỉ áp khi đúng phòng và gọi `onRestoreConsumed()` để xóa yêu cầu ngay sau khi dùng.
- **Chặn hồi quy:** chưa có test tự động (cần một tin lỗi thật trong E2E); kiểm tra thủ công theo các bước tái hiện ở trên.

### BUG-03 (hạ tầng test): Waiter hết hạn "nuốt" frame tới sau

- **Phát hiện bởi:** integration test *mất ack (FAULT drop-ack)* bị timeout dù server gửi ack đúng.
- **Nguyên nhân:** helper `TestClient.next()` không gỡ waiter khi hết hạn; frame ack của lần gửi lại bị giao cho waiter đã bỏ cuộc.
- **Sửa:** gỡ waiter trong timeout ([server/test/integration/helpers.ts](server/test/integration/helpers.ts)). Lỗi nằm ở hạ tầng test, không ở ứng dụng.

### BUG-04: Nối lại sau khi bỏ lỡ nhiều tin thì mất một đoạn ở giữa

- **Phát hiện bởi:** audit code (`useChatRoom.ts`), sau đó tái hiện bằng Playwright.
- **Tái hiện:** tab B bật *Mô phỏng mất kết nối*. Phòng có thêm 150 tin (nhiều hơn một trang catch-up = 100). B tắt mô phỏng; trong lúc B đang tải trang catch-up đầu tiên thì có một tin mới tới qua WebSocket.
- **Kỳ vọng:** B hiện đủ 151 tin, đúng thứ tự, không trùng (yêu cầu của đề: *kết nối lại sau khi mất mạng không bỏ lỡ hay lặp tin nhắn*).
- **Thực tế:** B chỉ hiện 101/151 tin; tin #101…#150 không bao giờ hiện cho tới khi reload. DB vẫn đủ 151 bản ghi. Nút "Tải tin cũ hơn" không cứu được vì khoảng trống nằm giữa danh sách.
- **Nguyên nhân:** vòng catch-up dùng `lastIdRef` (id lớn nhất đã thấy từ mọi nguồn) làm cursor `?after=`. Tin realtime tới giữa chừng đẩy `lastIdRef` vượt qua đoạn chưa tải, nên trang thứ hai bắt đầu sau tin mới nhất.
- **Sửa:** tách `syncedIdRef` ("mọi tin có id ≤ mốc này đã có trên tab"). Cursor catch-up đi theo id cuối của trang vừa tải; tin realtime chỉ đẩy mốc này khi connection đã catch-up xong ([web/src/hooks/useChatRoom.ts](web/src/hooks/useChatRoom.ts)). Nhờ vậy catch-up bị ngắt giữa chừng (mất mạng lần nữa) cũng tiếp tục đúng chỗ ở lần nối sau.
- **Chặn hồi quy:** E2E *bỏ lỡ nhiều hơn một trang catch-up và có tin mới tới giữa chừng…* (trên code cũ: 101/151; code mới: 151/151 và đúng thứ tự).

### BUG-05: DB lỗi khi vào phòng thì tab treo ở "Đang kết nối…"

- **Phát hiện bởi:** audit code (`ws/hub.ts`), tái hiện bằng cách đổi tên tạm bảng `rooms` trên database test.
- **Tái hiện:** DB lỗi đúng lúc tab gửi `room:join` (vd PostgreSQL vừa khởi động lại).
- **Kỳ vọng:** server trả lỗi; tab báo lỗi và tự thử lại khi DB ổn.
- **Thực tế:** server chỉ ghi log, không gửi `room:joined` cũng không gửi `error`. Connection vẫn mở nên client không reconnect, cũng không join lại: tab treo cho tới khi socket rớt. Tương tự, DB lỗi ở bước tra phòng (ngoài transaction) khi gửi tin thì không có ack.
- **Nguyên nhân:** `onJoin` và bước đầu của `saveMessage` gọi Prisma ngoài mọi `try`; lỗi rơi vào `.catch` của hàng đợi frame, nơi chỉ log.
- **Sửa:** `onFrame` bắt mọi lỗi bất ngờ: `message:send` → `ack` lỗi `INTERNAL`; frame khác → `error INTERNAL` kèm `requestType`. Client nhận `INTERNAL` cho `room:join` thì báo "đang thử lại" và join lại sau 3 giây. Thêm `FAULT_INJECTION=room-join` để kiểm thử và quay video (M14).
- **Chặn hồi quy:** `chat.test.ts` › *DB lỗi khi join…*, *DB lỗi ngoài transaction khi gửi tin…* (cả hai fail trên code cũ). Cả bộ E2E chạy được với `FAULT_INJECTION=room-join`.

### BUG-06: "Sửa" tin gửi lỗi ghi đè bản nháp đang soạn mà không hỏi

- **Phát hiện bởi:** audit code (`Composer.tsx`).
- **Tái hiện:** có một tin gửi lỗi; gõ một bản nháp mới vào ô soạn; bấm *Sửa* ở tin lỗi.
- **Kỳ vọng:** không mất chữ đang soạn mà không báo.
- **Thực tế:** bản nháp mới bị thay bằng nội dung tin lỗi, không thể lấy lại.
- **Sửa:** ô soạn đang có chữ hoặc ảnh thì hỏi xác nhận. Từ chối thì giữ nguyên cả bản nháp lẫn tin lỗi; tin lỗi chỉ rời danh sách chờ khi người dùng đồng ý. Upload ảnh đang dở bị hủy để không ghi đè ảnh của tin được khôi phục.
- **Chặn hồi quy:** E2E *bấm Sửa tin gửi lỗi khi ô soạn đang có nội dung…* (dùng `routeWebSocket` của Playwright để đổi ack đầu tiên thành lỗi).

### BUG-07: Dọn tay với TTL = 0 có thể xóa file của một upload đang dở

- **Phát hiện bởi:** audit code (`images/service.ts`).
- **Tái hiện (khó gặp):** chạy `npm run cleanup -- --ttl-minutes=0` đúng lúc một upload vừa ghi file nhưng chưa ghi bản ghi `images`.
- **Thực tế:** bước quét file mồ côi coi file đó là mồ côi (chưa có bản ghi, `mtime` < now) và xóa; bản ghi được tạo ngay sau đó trỏ tới file không tồn tại.
- **Sửa:** file chỉ bị coi là mồ côi khi cũ hơn cả TTL lẫn 1 phút (`ORPHAN_MIN_AGE_MS`).
- **Chặn hồi quy:** `images.test.ts` › *dọn với TTL = 0 không xóa file vừa ghi…*.
