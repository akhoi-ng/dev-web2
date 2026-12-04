import { expect, test, type Browser, type BrowserContext, type Page } from "@playwright/test";

/** PNG 1x1 hợp lệ */
const PNG_1X1 = Buffer.from(
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==",
  "base64",
);

const uid = () => Math.random().toString(36).slice(2, 8);

interface Tab {
  context: BrowserContext;
  page: Page;
}

/** Mỗi "tab" là một browser context riêng (localStorage/sessionStorage riêng) */
async function openTab(browser: Browser, name: string, room: "chung" | "web"): Promise<Tab> {
  const context = await browser.newContext();
  const page = await context.newPage();
  await page.goto("/");
  await page.getByLabel("Tên hiển thị").fill(name);
  await page.locator("label", { hasText: room === "chung" ? "Chung" : "Web" }).click();
  await page.getByRole("button", { name: "Vào phòng" }).click();
  await waitJoined(page);
  return { context, page };
}

async function waitJoined(page: Page) {
  await expect(page.getByTestId("connection-status")).toHaveAttribute("data-status", "joined");
}

async function switchRoom(page: Page, room: "chung" | "web") {
  await page.getByTestId(`room-${room}`).click();
  await waitJoined(page);
}

async function typeAndSend(page: Page, text: string) {
  await page.getByTestId("editor").click();
  await page.keyboard.type(text);
  await page.getByTestId("send").click();
}

const messages = (page: Page, text: string) => page.getByTestId("message").filter({ hasText: text });

/** Gửi nhanh nhiều tin vào phòng bằng WebSocket thô (từ một page cùng origin), chờ đủ ack. */
async function sendRaw(page: Page, room: "chung" | "web", texts: string[]) {
  await page.evaluate(
    async ({ room, texts }) => {
      const ws = new WebSocket(`ws://${location.host}/ws`);
      const frames: { type: string }[] = [];
      ws.onmessage = (e) => frames.push(JSON.parse(e.data));
      const waitFor = async (pred: () => boolean) => {
        for (let i = 0; i < 400 && !pred(); i++) await new Promise((r) => setTimeout(r, 25));
        if (!pred()) throw new Error("timeout");
      };
      await waitFor(() => frames.some((f) => f.type === "hello"));
      ws.send(JSON.stringify({ type: "room:join", data: { roomId: room, displayName: "Bot" } }));
      await waitFor(() => frames.some((f) => f.type === "room:joined"));
      for (const t of texts) {
        const data = { roomId: room, clientMessageId: crypto.randomUUID(), content: { format: "html", version: 1, body: `<p>${t}</p>` }, imageId: null };
        ws.send(JSON.stringify({ type: "message:send", data }));
      }
      await waitFor(() => frames.filter((f) => f.type === "ack").length >= texts.length);
      ws.close();
    },
    { room, texts },
  );
}

async function setOffline(page: Page, on: boolean) {
  const checkbox = page.getByTestId("simulate-offline");
  if (!(await checkbox.isVisible())) await page.locator("summary", { hasText: "Công cụ kiểm thử" }).click();
  await checkbox.setChecked(on);
}

test.describe("Chat Room E2E", () => {
  const tabs: Tab[] = [];
  test.afterEach(async () => {
    await Promise.all(tabs.splice(0).map((t) => t.context.close()));
  });

  test("tin mới hiện tức thời ở tab cùng phòng, không lọt sang phòng khác; đổi phòng nhiều lần không nhân đôi", async ({ browser }) => {
    const a = await openTab(browser, "An", "chung");
    const b = await openTab(browser, "Bình", "chung");
    const c = await openTab(browser, "Chi", "web");
    tabs.push(a, b, c);

    const t1 = `xin chào ${uid()}`;
    await typeAndSend(a.page, t1);
    await expect(messages(b.page, t1)).toHaveCount(1);
    await expect(messages(a.page, t1).getByTestId("sent-label")).toBeVisible();
    await c.page.waitForTimeout(800);
    await expect(messages(c.page, t1)).toHaveCount(0);

    for (const room of ["chung", "web", "chung", "web", "chung"] as const) await switchRoom(c.page, room);
    await expect(messages(c.page, t1)).toHaveCount(1); // lịch sử tải lại, không trùng

    const t2 = `sau khi đổi phòng ${uid()}`;
    await typeAndSend(a.page, t2);
    await expect(messages(c.page, t2)).toHaveCount(1);
    await c.page.waitForTimeout(800);
    await expect(messages(c.page, t2)).toHaveCount(1);
    await expect(messages(b.page, t2)).toHaveCount(1);
  });

  test("reload trang: lịch sử còn nguyên, vẫn ở đúng phòng", async ({ browser }) => {
    const a = await openTab(browser, "An", "web");
    tabs.push(a);
    const t = `trước reload ${uid()}`;
    await typeAndSend(a.page, t);
    await expect(messages(a.page, t).getByTestId("sent-label")).toBeVisible();
    await a.page.reload();
    await waitJoined(a.page);
    await expect(messages(a.page, t)).toHaveCount(1);
    await expect(a.page.getByRole("heading", { name: "Web" })).toBeVisible();
  });

  test("mất kết nối khi tab khác đang gửi: nối lại thì đủ tin, đúng thứ tự, không trùng; tin gửi lúc offline được gửi sau", async ({ browser }) => {
    const a = await openTab(browser, "An", "web");
    const b = await openTab(browser, "Bình", "web");
    tabs.push(a, b);
    const tag = uid();

    await setOffline(b.page, true);
    await expect(b.page.getByTestId("connection-status")).toHaveAttribute("data-status", "closed");
    for (let i = 1; i <= 3; i++) {
      await typeAndSend(a.page, `bỏ lỡ ${tag} #${i}`);
      await expect(messages(a.page, `bỏ lỡ ${tag} #${i}`).getByTestId("sent-label")).toBeVisible();
    }
    await expect(messages(b.page, `bỏ lỡ ${tag}`)).toHaveCount(0);

    // B soạn và gửi lúc đang mất kết nối -> "chờ kết nối…", gửi tự động sau khi nối lại
    await typeAndSend(b.page, `gửi lúc offline ${tag}`);
    await expect(b.page.getByTestId("pending-message").filter({ hasText: `gửi lúc offline ${tag}` })).toContainText("chờ kết nối");

    await setOffline(b.page, false);
    await waitJoined(b.page);
    await expect(messages(b.page, `bỏ lỡ ${tag}`)).toHaveCount(3);
    const texts = await messages(b.page, `bỏ lỡ ${tag}`).allInnerTexts();
    expect(texts.map((t) => t.match(/#(\d)/)?.[1])).toEqual(["1", "2", "3"]);

    await expect(messages(b.page, `gửi lúc offline ${tag}`).getByTestId("sent-label")).toBeVisible();
    await expect(messages(a.page, `gửi lúc offline ${tag}`)).toHaveCount(1);
    await a.page.waitForTimeout(800);
    await expect(messages(a.page, `gửi lúc offline ${tag}`)).toHaveCount(1);
  });

  // Hồi quy BUG-04 (TESTING.md): cursor catch-up từng đọc "id lớn nhất đã thấy", nên một tin realtime
  // tới giữa lúc đang tải phần bỏ lỡ (> 1 trang) làm nhảy cóc qua cả đoạn giữa.
  test("bỏ lỡ nhiều hơn một trang catch-up và có tin mới tới giữa chừng: vẫn đủ tin, không lặp", async ({ browser }) => {
    const bot = await openTab(browser, "Bot", "chung");
    const b = await openTab(browser, "Bình", "chung");
    tabs.push(bot, b);
    const tag = `catchup-${uid()}`;

    await setOffline(b.page, true);
    await expect(b.page.getByTestId("connection-status")).toHaveAttribute("data-status", "closed");
    const missed = Array.from({ length: 150 }, (_, i) => `${tag} #${String(i + 1).padStart(3, "0")}`);
    await sendRaw(bot.page, "chung", missed); // 150 > CATCH_UP_PAGE (100)

    // Làm chậm trang catch-up đầu tiên để tin mới chắc chắn tới qua WebSocket trong lúc đang tải
    let delayed = false;
    await b.page.route("**/api/rooms/chung/messages?after=*", async (route) => {
      if (!delayed) {
        delayed = true;
        await new Promise((r) => setTimeout(r, 2000));
      }
      await route.continue();
    });
    await setOffline(b.page, false);
    await waitJoined(b.page);
    await sendRaw(bot.page, "chung", [`${tag} #moi`]);

    const all = messages(b.page, tag);
    await expect(all).toHaveCount(151, { timeout: 15_000 });
    const texts = await all.allInnerTexts();
    expect(texts.map((t) => t.match(/#(\d{3}|moi)/)?.[1])).toEqual([...missed.map((m) => m.slice(-3)), "moi"]);
  });

  // Hồi quy BUG-06 (TESTING.md): "Sửa" từng ghi đè bản nháp đang soạn mà không hỏi.
  test("bấm Sửa tin gửi lỗi khi ô soạn đang có nội dung: hỏi trước; từ chối thì giữ nguyên cả bản nháp lẫn tin lỗi", async ({ browser }) => {
    const context = await browser.newContext();
    // Đánh tráo ack đầu tiên thành lỗi để có một tin "gửi lỗi" thật trên giao diện
    await context.routeWebSocket(/\/ws$/, (ws) => {
      const server = ws.connectToServer();
      let tampered = false;
      server.onMessage((raw) => {
        const f = JSON.parse(String(raw));
        if (!tampered && f.type === "ack") {
          tampered = true;
          ws.send(JSON.stringify({ type: "ack", data: { clientMessageId: f.data.clientMessageId, status: "error", error: { code: "INTERNAL", message: "giả lập lỗi" } } }));
          return;
        }
        ws.send(raw);
      });
    });
    const page = await context.newPage();
    tabs.push({ context, page });
    await page.goto("/");
    await page.getByLabel("Tên hiển thị").fill("An");
    await page.getByRole("button", { name: "Vào phòng" }).click();
    await waitJoined(page);

    const failed = `tin lỗi ${uid()}`;
    const draft = `nháp mới ${uid()}`;
    await typeAndSend(page, failed);
    const pendingMsg = page.getByTestId("pending-message").filter({ hasText: failed });
    await expect(pendingMsg.getByTestId("pending-error")).toHaveText("giả lập lỗi");
    await page.getByTestId("editor").click();
    await page.keyboard.type(draft);

    // Từ chối: bản nháp và tin lỗi đều còn
    page.once("dialog", (d) => void d.dismiss());
    await pendingMsg.getByRole("button", { name: "Sửa" }).click();
    await expect(page.getByTestId("editor")).toContainText(draft);
    await expect(pendingMsg).toHaveCount(1);

    // Đồng ý: ô soạn nhận nội dung tin lỗi, tin lỗi rời danh sách chờ
    page.once("dialog", (d) => void d.accept());
    await pendingMsg.getByRole("button", { name: "Sửa" }).click();
    await expect(page.getByTestId("editor")).toContainText(failed);
    await expect(page.getByTestId("editor")).not.toContainText(draft);
    await expect(pendingMsg).toHaveCount(0);
  });

  test("upload ảnh: khóa nút Gửi khi đang tải; mất mạng khi upload thì giữ nguyên chữ đang soạn; thử lại rồi gửi", async ({ browser }) => {
    const a = await openTab(browser, "An", "chung");
    const b = await openTab(browser, "Bình", "chung");
    tabs.push(a, b);
    const draft = `nháp quan trọng ${uid()}`;

    await a.page.getByTestId("editor").click();
    await a.page.keyboard.type(draft);

    // Mất mạng đúng lúc upload
    await a.page.route("**/api/images", (route) => route.abort("internetdisconnected"));
    await a.page.getByTestId("file-input").setInputFiles({ name: "anh.png", mimeType: "image/png", buffer: PNG_1X1 });
    await expect(a.page.getByTestId("upload-error")).toBeVisible();
    await expect(a.page.getByTestId("editor")).toContainText(draft);
    await expect(a.page.getByTestId("send")).toBeDisabled();

    // Mạng chậm: trong lúc upload nút Gửi bị khóa
    await a.page.unroute("**/api/images");
    await a.page.route("**/api/images", async (route) => {
      await new Promise((r) => setTimeout(r, 1500));
      await route.continue();
    });
    await a.page.getByTestId("upload-error").getByRole("button", { name: "Thử lại" }).click();
    await expect(a.page.getByTestId("attachment")).toHaveAttribute("data-state", "uploading");
    await expect(a.page.getByTestId("send")).toBeDisabled();
    await expect(a.page.getByTestId("attachment")).toHaveAttribute("data-state", "ready");
    await expect(a.page.getByTestId("editor")).toContainText(draft);
    await expect(a.page.getByTestId("send")).toBeEnabled();

    await a.page.getByTestId("send").click();
    const onB = messages(b.page, draft);
    await expect(onB).toHaveCount(1);
    await expect(onB.locator("img")).toBeVisible();
    const src = await onB.locator("img").getAttribute("src");
    expect(src).toMatch(/^\/uploads\/[0-9a-f]{2}\/[0-9a-f]{32}\.webp$/);
  });

  test("file .txt đổi đuôi .png bị server từ chối, chữ đang soạn không mất", async ({ browser }) => {
    const a = await openTab(browser, "An", "web");
    tabs.push(a);
    const draft = `vẫn còn ${uid()}`;
    await a.page.getByTestId("editor").click();
    await a.page.keyboard.type(draft);
    await a.page.getByTestId("file-input").setInputFiles({ name: "fake.png", mimeType: "image/png", buffer: Buffer.from("day la text, khong phai anh\n".repeat(10)) });
    await expect(a.page.getByTestId("upload-error")).toContainText("không phải ảnh");
    await expect(a.page.getByTestId("editor")).toContainText(draft);
    // Reload: bản nháp chữ vẫn còn (sessionStorage)
    await a.page.reload();
    await waitJoined(a.page);
    await expect(a.page.getByTestId("editor")).toContainText(draft);
  });

  test("payload XSS gửi thẳng qua WebSocket không chạy ở tab khác; gửi lặp cùng clientMessageId chỉ hiện 1 lần", async ({ browser }) => {
    const a = await openTab(browser, "Mallory", "web");
    const b = await openTab(browser, "Bình", "web");
    tabs.push(a, b);
    const tag = uid();

    const result = await a.page.evaluate(async (tag) => {
      const ws = new WebSocket(`ws://${location.host}/ws`);
      const frames: { type: string; data: Record<string, unknown> }[] = [];
      ws.onmessage = (e) => frames.push(JSON.parse(e.data));
      await new Promise((r) => (ws.onopen = r));
      const waitFor = async (pred: (f: { type: string; data: Record<string, unknown> }) => boolean) => {
        for (let i = 0; i < 100; i++) {
          const f = frames.find(pred);
          if (f) return f;
          await new Promise((r) => setTimeout(r, 50));
        }
        throw new Error("timeout");
      };
      ws.send(JSON.stringify({ type: "room:join", data: { roomId: "web", displayName: "Mallory" } }));
      await waitFor((f) => f.type === "room:joined");
      const body =
        `<p>xss-${tag}</p><img src=x onerror="window.__xss='img'">` +
        `<a href="javascript:window.__xss='href'">bấm</a><script>window.__xss='script'</script>` +
        `<iframe src="javascript:window.__xss='iframe'"></iframe><p style="position:fixed" onmouseover="window.__xss='p'">style</p>`;
      const cmid = crypto.randomUUID();
      const frame = JSON.stringify({ type: "message:send", data: { roomId: "web", clientMessageId: cmid, content: { format: "html", version: 1, body }, imageId: null } });
      for (let i = 0; i < 3; i++) ws.send(frame); // gửi lặp cùng clientMessageId
      await waitFor((f) => f.type === "ack" && frames.filter((x) => x.type === "ack").length >= 3);
      const acks = frames.filter((f) => f.type === "ack").map((f) => f.data as { duplicate: boolean; message: { content: { body: string } } });
      // Frame giả mạo vào phòng chưa join
      ws.send(JSON.stringify({ type: "message:send", data: { roomId: "chung", clientMessageId: crypto.randomUUID(), content: { format: "html", version: 1, body: "<p>giả mạo</p>" }, imageId: null } }));
      const forged = await waitFor((f) => f.type === "ack" && (f.data as { status: string }).status === "error");
      ws.close();
      return { duplicates: acks.map((x) => x.duplicate), stored: acks[0]!.message.content.body, forged: forged.data };
    }, tag);

    expect(result.duplicates).toEqual([false, true, true]);
    expect(result.stored).not.toMatch(/onerror|javascript:|<script|<iframe|style=|onmouseover/i);
    expect(result.forged).toMatchObject({ status: "error", error: { code: "NOT_IN_ROOM" } });

    const onB = messages(b.page, `xss-${tag}`);
    await expect(onB).toHaveCount(1);
    await b.page.waitForTimeout(500);
    await expect(onB).toHaveCount(1);
    await onB.hover();
    expect(await b.page.evaluate(() => (window as unknown as { __xss?: string }).__xss)).toBeUndefined();
    await expect(onB.locator("img, script, iframe, [onerror], [style], [onmouseover]")).toHaveCount(0);
    await expect(onB.locator("a")).not.toHaveAttribute("href", /javascript/);
  });
});
