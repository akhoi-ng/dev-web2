import { expect, test, type Browser, type BrowserContext, type Page } from '@playwright/test';

const PNG_1X1 = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==', 'base64');
const GROUP = 'room-design-team';
const DM = 'room-minh-anh';
const uid = () => Math.random().toString(36).slice(2, 8);

interface Tab {
  context: BrowserContext;
  page: Page;
}

/** Mỗi "tab" là một browser context riêng (sessionStorage/localStorage riêng = trình duyệt khác) */
async function openTab(browser: Browser, profile: string, room: string): Promise<Tab> {
  const context = await browser.newContext();
  const page = await context.newPage();
  await page.goto('/');
  await expect(page.getByTestId('connection-status')).toHaveAttribute('data-status', 'connected');
  if (profile !== 'Lan Phương') {
    await page.getByRole('button', { name: /Đổi hồ sơ/ }).click();
    await page.getByRole('dialog').getByRole('button', { name: new RegExp(profile) }).click();
  }
  await switchRoom(page, room);
  return { context, page };
}

async function switchRoom(page: Page, room: string) {
  await page.getByTestId(`room-${room}`).click();
  await expect(page.getByTestId('room-status')).toHaveAttribute('data-joined', 'yes');
}

async function typeAndSend(page: Page, text: string) {
  await page.getByTestId('editor').click();
  await page.keyboard.type(text);
  await page.getByTestId('send').click();
}

const messages = (page: Page, text: string) => page.getByTestId('message').filter({ hasText: text });

async function setOffline(page: Page, on: boolean) {
  const box = page.getByTestId('simulate-offline');
  if (!(await box.isVisible())) await page.locator('summary', { hasText: 'Công cụ kiểm thử' }).click();
  await box.setChecked(on);
}

test.describe('Sóng Chat E2E', () => {
  const tabs: Tab[] = [];
  test.afterEach(async () => {
    await Promise.all(tabs.splice(0).map((t) => t.context.close()));
  });

  test('tin hiện tức thời ở tab cùng phòng, không lọt sang phòng khác (chỉ tăng số chưa đọc); đổi phòng nhiều lần không nhân đôi', async ({ browser }) => {
    const a = await openTab(browser, 'Lan Phương', GROUP);
    const b = await openTab(browser, 'Quốc Bảo', GROUP);
    const c = await openTab(browser, 'Minh Anh', DM);
    tabs.push(a, b, c);

    const t1 = `xin chào ${uid()}`;
    await typeAndSend(a.page, t1);
    await expect(messages(b.page, t1)).toHaveCount(1);
    await expect(messages(a.page, t1).getByTestId('delivery-sent')).toBeVisible();
    await expect(c.page.getByTestId(`unread-${GROUP}`)).toHaveText('1');
    await expect(messages(c.page, t1)).toHaveCount(0);

    for (const room of [GROUP, DM, GROUP, DM, GROUP]) await switchRoom(c.page, room);
    await expect(messages(c.page, t1)).toHaveCount(1);
    const t2 = `sau khi đổi phòng ${uid()}`;
    await typeAndSend(a.page, t2);
    await expect(messages(c.page, t2)).toHaveCount(1);
    await c.page.waitForTimeout(700);
    await expect(messages(c.page, t2)).toHaveCount(1);
  });

  test('reload: lịch sử còn, vẫn đúng hồ sơ và phòng', async ({ browser }) => {
    const a = await openTab(browser, 'Thảo Vy', DM);
    tabs.push(a);
    const t = `trước reload ${uid()}`;
    await typeAndSend(a.page, t);
    await expect(messages(a.page, t).getByTestId('delivery-sent')).toBeVisible();
    await a.page.reload();
    await expect(a.page.getByTestId('room-status')).toHaveAttribute('data-joined', 'yes');
    await expect(messages(a.page, t)).toHaveCount(1);
    await expect(a.page.locator('main header h2')).toHaveText('Minh Anh');
    await expect(a.page.getByRole('button', { name: /Thảo Vy/ }).last()).toBeVisible();
  });

  test('mất kết nối khi tab khác đang gửi: nối lại đủ tin, đúng thứ tự, không trùng; tin gửi lúc mất kết nối được gửi sau', async ({ browser }) => {
    const a = await openTab(browser, 'Lan Phương', GROUP);
    const b = await openTab(browser, 'Quốc Bảo', GROUP);
    tabs.push(a, b);
    const tag = uid();

    await setOffline(b.page, true);
    await expect(b.page.getByTestId('connection-status')).toHaveAttribute('data-status', 'reconnecting');
    for (let i = 1; i <= 3; i++) {
      await typeAndSend(a.page, `bỏ lỡ ${tag} #${i}`);
      await expect(messages(a.page, `bỏ lỡ ${tag} #${i}`).getByTestId('delivery-sent')).toBeVisible();
    }
    await expect(messages(b.page, `bỏ lỡ ${tag}`)).toHaveCount(0);
    await typeAndSend(b.page, `gửi lúc offline ${tag}`);
    await expect(messages(b.page, `gửi lúc offline ${tag}`).getByTestId('delivery-sending')).toBeVisible();

    await setOffline(b.page, false);
    await expect(b.page.getByTestId('room-status')).toHaveAttribute('data-joined', 'yes');
    await expect(messages(b.page, `bỏ lỡ ${tag}`)).toHaveCount(3);
    const order = (await messages(b.page, `bỏ lỡ ${tag}`).allInnerTexts()).map((t) => t.match(/#(\d)/)?.[1]);
    expect(order).toEqual(['1', '2', '3']);
    await expect(messages(b.page, `gửi lúc offline ${tag}`).getByTestId('delivery-sent')).toBeVisible();
    await expect(messages(a.page, `gửi lúc offline ${tag}`)).toHaveCount(1);
    await a.page.waitForTimeout(700);
    await expect(messages(a.page, `gửi lúc offline ${tag}`)).toHaveCount(1);
  });

  test('upload: mất mạng khi upload giữ nguyên chữ + tệp; đang upload khóa nút Gửi; tối đa 1 ảnh mỗi tin', async ({ browser }) => {
    const a = await openTab(browser, 'Lan Phương', GROUP);
    const b = await openTab(browser, 'Quốc Bảo', GROUP);
    tabs.push(a, b);
    const draft = `nháp quan trọng ${uid()}`;

    await a.page.getByTestId('editor').click();
    await a.page.keyboard.type(draft);
    await a.page.getByTestId('image-input').setInputFiles({ name: 'anh.png', mimeType: 'image/png', buffer: PNG_1X1 });
    await a.page.getByTestId('image-input').setInputFiles({ name: 'anh2.png', mimeType: 'image/png', buffer: PNG_1X1 });
    await expect(a.page.getByTestId('composer-error')).toContainText('tối đa 1 hình ảnh');
    await expect(a.page.getByTestId('staged-files').locator('img')).toHaveCount(1);

    await a.page.route('**/api/uploads', (route) => route.abort('internetdisconnected'));
    await a.page.getByTestId('send').click();
    await expect(a.page.getByTestId('composer-error')).toContainText('mất mạng');
    await expect(a.page.getByTestId('editor')).toContainText(draft);
    await expect(a.page.getByTestId('staged-files').locator('img')).toHaveCount(1);

    await a.page.unroute('**/api/uploads');
    await a.page.route('**/api/uploads', async (route) => {
      await new Promise((r) => setTimeout(r, 1500));
      await route.continue();
    });
    await a.page.getByTestId('send').click();
    await expect(a.page.getByTestId('send')).toBeDisabled();
    await expect(a.page.getByTestId('send')).toContainText('Đang tải');
    const onB = messages(b.page, draft);
    await expect(onB).toHaveCount(1);
    await expect(onB.locator('figure img')).toHaveAttribute('src', /^\/api\/uploads\/[0-9a-f]{2}\/[0-9a-f]{32}\.webp$/);
    await expect(a.page.getByTestId('editor')).not.toContainText(draft);
  });

  test('file .txt đổi đuôi .png bị server từ chối, chữ đang soạn không mất; bản nháp còn sau reload', async ({ browser }) => {
    const a = await openTab(browser, 'Lan Phương', DM);
    tabs.push(a);
    const draft = `vẫn còn ${uid()}`;
    await a.page.getByTestId('editor').click();
    await a.page.keyboard.type(draft);
    await a.page.getByTestId('image-input').setInputFiles({ name: 'fake.png', mimeType: 'image/png', buffer: Buffer.from('day la text\n'.repeat(10)) });
    await a.page.getByTestId('send').click();
    await expect(a.page.getByTestId('composer-error')).toContainText('không phải ảnh');
    await expect(a.page.getByTestId('editor')).toContainText(draft);
    await a.page.reload();
    await expect(a.page.getByTestId('room-status')).toHaveAttribute('data-joined', 'yes');
    await expect(a.page.getByTestId('editor')).toContainText(draft);
  });

  test('reaction và thu hồi tin hiển thị realtime ở tab khác', async ({ browser }) => {
    const a = await openTab(browser, 'Lan Phương', GROUP);
    const b = await openTab(browser, 'Quốc Bảo', GROUP);
    tabs.push(a, b);
    const t = `thả tim ${uid()}`;
    await typeAndSend(a.page, t);
    const onB = messages(b.page, t);
    await expect(onB).toHaveCount(1);
    await onB.hover();
    await onB.getByRole('button', { name: /Thả cảm xúc/ }).click();
    await b.page.getByRole('button', { name: 'Chọn cảm xúc ❤️' }).click();
    await expect(messages(a.page, t).getByRole('button', { name: /Cảm xúc ❤️ \(1\)/ })).toBeVisible();

    const onA = messages(a.page, t);
    await onA.hover();
    await onA.getByRole('button', { name: 'Thu hồi tin nhắn' }).click();
    await expect(b.page.getByTestId('message').filter({ hasText: 'Tin nhắn đã được thu hồi' })).not.toHaveCount(0);
    await expect(messages(b.page, t)).toHaveCount(0);
  });

  test('XSS gửi thẳng qua WebSocket không chạy ở tab khác; gửi lặp cùng clientMessageId hiện 1 lần; frame giả mạo bị từ chối', async ({ browser }) => {
    const a = await openTab(browser, 'Thảo Vy', GROUP);
    const b = await openTab(browser, 'Quốc Bảo', GROUP);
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
        throw new Error('timeout');
      };
      const send = (type: string, data: unknown) => ws.send(JSON.stringify({ type, data }));
      send('user:join', { user: { id: 'user-thao-vy', name: 'Thảo Vy' }, deviceKey: 'x'.repeat(40) });
      send('room:join', { roomId: 'room-design-team' });
      await waitFor((f) => f.type === 'room:joined');
      const body =
        `<p>xss-${tag}</p><img src=x onerror="window.__xss='img'"><a href="javascript:window.__xss='href'">bấm</a>` +
        `<script>window.__xss='script'</script><iframe src="javascript:window.__xss='iframe'"></iframe><p style="position:fixed" onmouseover="window.__xss='p'">style</p>`;
      const msg = { roomId: 'room-design-team', clientMessageId: crypto.randomUUID(), content: { format: 'html', version: 1, body }, attachments: [], replyToId: null };
      for (let i = 0; i < 3; i++) send('message:send', msg);
      await waitFor(() => frames.filter((x) => x.type === 'ack').length >= 3);
      const acks = frames.filter((f) => f.type === 'ack').map((f) => f.data as { duplicate: boolean; message: { html: string } });
      send('message:send', { ...msg, roomId: 'room-minh-anh', clientMessageId: crypto.randomUUID() });
      const forged = await waitFor((f) => f.type === 'ack' && (f.data as { status: string }).status === 'error');
      ws.close();
      return { duplicates: acks.map((x) => x.duplicate), stored: acks[0]!.message.html, forged: forged.data };
    }, tag);

    expect(result.duplicates).toEqual([false, true, true]);
    expect(result.stored).not.toMatch(/onerror|javascript:|<script|<iframe|style=|onmouseover/i);
    expect(result.forged).toMatchObject({ status: 'error', error: { code: 'NOT_IN_ROOM' } });
    const onB = messages(b.page, `xss-${tag}`);
    await expect(onB).toHaveCount(1);
    await onB.hover();
    await b.page.waitForTimeout(500);
    await expect(onB).toHaveCount(1);
    expect(await b.page.evaluate(() => (window as unknown as { __xss?: string }).__xss)).toBeUndefined();
    await expect(onB.locator('script, iframe, [onerror], [style], [onmouseover], img[src="x"]')).toHaveCount(0);
  });
});
