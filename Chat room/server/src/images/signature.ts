export type ImageKind = "jpeg" | "png" | "webp";

export const SIGNATURE_BYTES = 12;

const PNG = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);

/**
 * Nhận dạng định dạng theo chữ ký (magic bytes) ở đầu file. Tên file, phần mở rộng và MIME type do
 * browser khai báo KHÔNG được tin: file .txt đổi đuôi thành .png vẫn bị từ chối ở đây.
 *   JPEG: FF D8 FF
 *   PNG : 89 50 4E 47 0D 0A 1A 0A
 *   WebP: "RIFF" <4 byte kích thước> "WEBP"
 */
export function detectImageKind(head: Buffer): ImageKind | null {
  if (head.length >= 3 && head[0] === 0xff && head[1] === 0xd8 && head[2] === 0xff) return "jpeg";
  if (head.length >= PNG.length && head.subarray(0, PNG.length).equals(PNG)) return "png";
  if (head.length >= 12 && head.toString("latin1", 0, 4) === "RIFF" && head.toString("latin1", 8, 12) === "WEBP") {
    return "webp";
  }
  return null;
}
