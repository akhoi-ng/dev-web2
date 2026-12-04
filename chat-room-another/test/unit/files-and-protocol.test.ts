import sharp from 'sharp';
import { describe, expect, it } from 'vitest';
import { detectImageKind, validateUpload } from '../../server/files.ts';
import { ClientFrame, ProfileInput } from '../../server/protocol.ts';

const limits = { imageMaxBytes: 10 * 1024 * 1024, fileMaxBytes: 15 * 1024 * 1024, imageMaxPixels: 40_000_000, imageMaxEdge: 2048 };

async function makeImage(format: 'png' | 'jpeg' | 'webp' | 'gif', w = 40, h = 30): Promise<Buffer> {
  return sharp({ create: { width: w, height: h, channels: 3, background: { r: 200, g: 80, b: 40 } } })
    .toFormat(format)
    .toBuffer();
}

describe('xác thực tệp theo nội dung', () => {
  it('nhận dạng ảnh theo magic bytes', async () => {
    for (const f of ['png', 'jpeg', 'webp', 'gif'] as const) expect(detectImageKind(await makeImage(f))).toBe(f);
    expect(detectImageKind(Buffer.from('day la text'))).toBeNull();
  });

  it('ảnh được re-encode WebP, đổi đuôi tên hiển thị', async () => {
    const v = await validateUpload(await makeImage('png'), 'ảnh nhóm.png', limits);
    expect(v).toMatchObject({ kind: 'image', mimeType: 'image/webp', ext: 'webp', width: 40, height: 30, name: 'ảnh nhóm.webp' });
    expect(detectImageKind(v.data)).toBe('webp');
  });

  it('bỏ metadata EXIF và thu nhỏ cạnh dài', async () => {
    const withExif = await sharp(await makeImage('jpeg', 300, 150))
      .withExif({ IFD0: { Copyright: 'gps-owner' } })
      .jpeg()
      .toBuffer();
    const v = await validateUpload(withExif, 'a.jpg', { ...limits, imageMaxEdge: 100 });
    if (v.kind !== 'image') throw new Error();
    expect([v.width, v.height]).toEqual([100, 50]);
    expect((await sharp(v.data).metadata()).exif).toBeUndefined();
  });

  it('file .txt đổi đuôi .png -> 415', async () => {
    await expect(validateUpload(Buffer.from('day la file text\n'.repeat(5)), 'fake.png', limits)).rejects.toMatchObject({ status: 415, code: 'UNSUPPORTED_TYPE' });
  });

  it('ảnh PNG đặt tên .pdf -> 415 (nội dung không khớp đuôi)', async () => {
    await expect(validateUpload(await makeImage('png'), 'baocao.pdf', limits)).rejects.toMatchObject({ status: 415 });
  });

  it('tệp nhị phân đổi đuôi .txt (có byte NUL) -> 415', async () => {
    await expect(validateUpload(Buffer.from([0x4d, 0x5a, 0x00, 0x01, 0x02]), 'notes.txt', limits)).rejects.toMatchObject({ status: 415 });
  });

  it('đuôi nguy hiểm bị chặn kể cả nội dung là text', async () => {
    await expect(validateUpload(Buffer.from('<script>alert(1)</script>'), 'x.html', limits)).rejects.toMatchObject({ status: 415, code: 'BLOCKED_TYPE' });
    await expect(validateUpload(Buffer.from('<svg onload=alert(1)>'), 'x.svg', limits)).rejects.toMatchObject({ code: 'BLOCKED_TYPE' });
  });

  it('PDF, text UTF-8, docx (zip) hợp lệ được giữ nguyên bytes', async () => {
    const pdf = await validateUpload(Buffer.from('%PDF-1.7\n...'), 'bao-cao.pdf', limits);
    expect(pdf).toMatchObject({ kind: 'file', mimeType: 'application/pdf', ext: 'pdf' });
    const md = await validateUpload(Buffer.from('# Tiêu đề\n- mục'), 'ghi-chu.md', limits);
    expect(md).toMatchObject({ kind: 'file', ext: 'md' });
    const docx = await validateUpload(Buffer.from([0x50, 0x4b, 0x03, 0x04, 1, 2, 3]), 'a.docx', limits);
    expect(docx).toMatchObject({ kind: 'file', ext: 'docx' });
  });

  it('chữ ký PNG nhưng dữ liệu hỏng -> 422', async () => {
    const png = await makeImage('png');
    await expect(validateUpload(Buffer.concat([png.subarray(0, 16), Buffer.alloc(200, 0x41)]), 'x.png', limits)).rejects.toMatchObject({ status: 422 });
  });

  it('vượt giới hạn dung lượng theo loại -> 413', async () => {
    await expect(validateUpload(await makeImage('png'), 'x.png', { ...limits, imageMaxBytes: 10 })).rejects.toMatchObject({ status: 413 });
    await expect(validateUpload(Buffer.from('%PDF-1.7 abc'), 'x.pdf', { ...limits, fileMaxBytes: 5 })).rejects.toMatchObject({ status: 413 });
  });
});

describe('protocol', () => {
  it('hồ sơ: chuẩn hóa tên, avatar ngoài app bị bỏ, màu không hợp lệ -> mặc định', () => {
    const p = ProfileInput.parse({ id: 'user-x', name: '  An ​ Nguyễn ', avatarUrl: 'https://evil.example/a.jpg', accentColor: 'red' });
    expect(p).toEqual({ id: 'user-x', name: 'An Nguyễn', role: 'Thành viên', avatarUrl: '', accentColor: '#0068ff' });
    expect(ProfileInput.safeParse({ id: '../x', name: 'a' }).success).toBe(false);
  });

  it('message:send: clientMessageId UUID, format html@1, tệp theo id UUID', () => {
    const base = { roomId: 'room-a', clientMessageId: crypto.randomUUID(), content: { format: 'html', version: 1, body: '<p>x</p>' } };
    expect(ClientFrame.safeParse({ type: 'message:send', data: base }).success).toBe(true);
    expect(ClientFrame.safeParse({ type: 'message:send', data: { ...base, clientMessageId: 'client-123' } }).success).toBe(false);
    expect(ClientFrame.safeParse({ type: 'message:send', data: { ...base, attachments: [{ id: 'x', url: '/etc/passwd' }] } }).success).toBe(false);
    expect(ClientFrame.safeParse({ type: 'message:send', data: { ...base, content: { ...base.content, version: 2 } } }).success).toBe(false);
  });
});
