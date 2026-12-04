import sharp, { type Metadata } from "sharp";
import { HttpError } from "../errors.js";
import { detectImageKind, type ImageKind } from "./signature.js";

export interface ProcessedImage {
  data: Buffer;
  mimeType: "image/webp";
  width: number;
  height: number;
  sourceKind: ImageKind;
}

export interface ProcessLimits {
  maxPixels: number;
  maxEdge: number;
}

/**
 * Kiểm tra nội dung file thật rồi chuẩn hóa:
 *   1. Magic bytes phải là JPEG/PNG/WebP (415 UNSUPPORTED_TYPE nếu không)
 *   2. sharp phải decode được toàn bộ ảnh và định dạng decode khớp magic bytes (422 INVALID_IMAGE)
 *   3. Chặn ảnh quá nhiều pixel (decompression bomb)
 *   4. Xoay theo EXIF, thu nhỏ cạnh dài <= maxEdge, re-encode WebP và BỎ metadata (EXIF/GPS)
 * Re-encode nghĩa là bytes lưu trữ do server tạo ra, không phải bytes client gửi lên.
 */
export async function processImage(input: Buffer, limits: ProcessLimits): Promise<ProcessedImage> {
  const kind = detectImageKind(input);
  if (!kind) {
    throw new HttpError(415, "UNSUPPORTED_TYPE", "File không phải ảnh JPEG, PNG hoặc WebP (kiểm tra theo nội dung file)");
  }

  let meta: Metadata;
  try {
    meta = await sharp(input, { limitInputPixels: false }).metadata();
  } catch {
    throw new HttpError(422, "INVALID_IMAGE", "Không đọc được ảnh (file hỏng hoặc không đúng định dạng)");
  }
  const decodedKind: string | undefined = meta.format;
  if (decodedKind !== kind) {
    throw new HttpError(422, "INVALID_IMAGE", `Nội dung ảnh (${meta.format}) không khớp chữ ký file (${kind})`);
  }
  const width = meta.width ?? 0;
  const height = meta.height ?? 0;
  if (!width || !height) throw new HttpError(422, "INVALID_IMAGE", "Ảnh không có kích thước hợp lệ");
  if (width * height > limits.maxPixels) {
    throw new HttpError(422, "INVALID_IMAGE", `Ảnh ${width}x${height} vượt giới hạn ${limits.maxPixels} pixel`);
  }

  try {
    const { data, info } = await sharp(input, { limitInputPixels: limits.maxPixels, failOn: "error" })
      .rotate()
      .resize({ width: limits.maxEdge, height: limits.maxEdge, fit: "inside", withoutEnlargement: true })
      .webp({ quality: 82 })
      .toBuffer({ resolveWithObject: true });
    return { data, mimeType: "image/webp", width: info.width, height: info.height, sourceKind: kind };
  } catch {
    throw new HttpError(422, "INVALID_IMAGE", "Ảnh bị hỏng, không decode được toàn bộ dữ liệu");
  }
}
