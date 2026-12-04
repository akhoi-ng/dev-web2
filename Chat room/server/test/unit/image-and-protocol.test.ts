import sharp from "sharp";
import { describe, expect, it } from "vitest";
import { HttpError } from "../../src/errors.js";
import { processImage } from "../../src/images/process.js";
import { detectImageKind } from "../../src/images/signature.js";
import { ClientFrame, DisplayName } from "../../src/ws/protocol.js";

const limits = { maxPixels: 40_000_000, maxEdge: 2048 };

async function makeImage(format: "png" | "jpeg" | "webp", w = 40, h = 30): Promise<Buffer> {
  return sharp({ create: { width: w, height: h, channels: 3, background: { r: 200, g: 80, b: 40 } } })
    .toFormat(format)
    .toBuffer();
}

describe("magic bytes", () => {
  it("nhận JPEG, PNG, WebP theo nội dung", async () => {
    expect(detectImageKind(await makeImage("png"))).toBe("png");
    expect(detectImageKind(await makeImage("jpeg"))).toBe("jpeg");
    expect(detectImageKind(await makeImage("webp"))).toBe("webp");
  });

  it("từ chối file text (dù tên là .png), GIF, PDF", () => {
    expect(detectImageKind(Buffer.from("day la file text doi duoi thanh .png\n"))).toBeNull();
    expect(detectImageKind(Buffer.from("GIF89a\x01\x00\x01\x00", "latin1"))).toBeNull();
    expect(detectImageKind(Buffer.from("%PDF-1.7\n"))).toBeNull();
    expect(detectImageKind(Buffer.from("RIFF\x00\x00\x00\x00WAVE", "latin1"))).toBeNull();
  });
});

describe("processImage", () => {
  it("re-encode sang WebP, giữ kích thước nhỏ", async () => {
    const out = await processImage(await makeImage("png", 40, 30), limits);
    expect(out).toMatchObject({ mimeType: "image/webp", width: 40, height: 30, sourceKind: "png" });
    expect(detectImageKind(out.data)).toBe("webp");
  });

  it("thu nhỏ cạnh dài về maxEdge", async () => {
    const out = await processImage(await makeImage("jpeg", 300, 150), { ...limits, maxEdge: 100 });
    expect([out.width, out.height]).toEqual([100, 50]);
  });

  it("bỏ metadata EXIF", async () => {
    const withExif = await sharp(await makeImage("jpeg"))
      .withExif({ IFD0: { Copyright: "secret-gps-owner" } })
      .jpeg()
      .toBuffer();
    expect((await sharp(withExif).metadata()).exif).toBeDefined();
    const out = await processImage(withExif, limits);
    expect((await sharp(out.data).metadata()).exif).toBeUndefined();
  });

  it("415 khi không phải ảnh", async () => {
    await expect(processImage(Buffer.from("hello"), limits)).rejects.toMatchObject({ status: 415, code: "UNSUPPORTED_TYPE" });
  });

  it("422 khi chữ ký PNG nhưng dữ liệu hỏng", async () => {
    const png = await makeImage("png");
    const broken = Buffer.concat([png.subarray(0, 16), Buffer.alloc(200, 0x41)]);
    await expect(processImage(broken, limits)).rejects.toBeInstanceOf(HttpError);
    await expect(processImage(broken, limits)).rejects.toMatchObject({ status: 422 });
  });

  it("422 khi ảnh vượt số pixel cho phép", async () => {
    await expect(processImage(await makeImage("png", 200, 200), { ...limits, maxPixels: 1000 })).rejects.toMatchObject({ status: 422 });
  });
});

describe("protocol", () => {
  it("chuẩn hóa display name", () => {
    expect(DisplayName.parse("  An ​  Nguyễn \n")).toBe("An Nguyễn");
    expect(DisplayName.safeParse("   ").success).toBe(false);
    expect(DisplayName.safeParse("x".repeat(33)).success).toBe(false);
  });

  it("message:send bắt buộc clientMessageId là UUID và format html@1", () => {
    const base = { roomId: "web", clientMessageId: crypto.randomUUID(), content: { format: "html", version: 1, body: "<p>x</p>" } };
    expect(ClientFrame.safeParse({ type: "message:send", data: base }).success).toBe(true);
    expect(ClientFrame.safeParse({ type: "message:send", data: { ...base, clientMessageId: "abc" } }).success).toBe(false);
    expect(ClientFrame.safeParse({ type: "message:send", data: { ...base, content: { ...base.content, format: "markdown" } } }).success).toBe(false);
    expect(ClientFrame.safeParse({ type: "message:send", data: { ...base, imageId: "not-uuid" } }).success).toBe(false);
    expect(ClientFrame.safeParse({ type: "room:delete", data: {} }).success).toBe(false);
  });
});
