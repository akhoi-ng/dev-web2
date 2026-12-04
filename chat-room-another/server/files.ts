import sharp, { type Metadata } from 'sharp';
import { HttpError } from './errors.ts';

/**
 * Xác thực tệp theo NỘI DUNG thật (magic bytes), không tin tên tệp hay MIME do browser khai báo.
 * Tệp .txt đổi đuôi thành .png bị từ chối; ảnh được decode lại và re-encode.
 */
export type ImageKind = 'jpeg' | 'png' | 'webp' | 'gif';

export function detectImageKind(buf: Buffer): ImageKind | null {
  if (buf.length >= 3 && buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff) return 'jpeg';
  if (buf.length >= 8 && buf.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))) return 'png';
  if (buf.length >= 12 && buf.toString('latin1', 0, 4) === 'RIFF' && buf.toString('latin1', 8, 12) === 'WEBP') return 'webp';
  if (buf.length >= 6 && /^GIF8[79]a$/.test(buf.toString('latin1', 0, 6))) return 'gif';
  return null;
}

export const IMAGE_EXTS = new Set(['.png', '.jpg', '.jpeg', '.webp', '.gif']);

export const BLOCKED_EXTS = new Set([
  '.html', '.htm', '.xhtml', '.svg', '.js', '.mjs', '.cjs', '.ts', '.jsx', '.tsx', '.exe', '.dll',
  '.bat', '.cmd', '.sh', '.ps1', '.php', '.jsp', '.asp', '.aspx', '.msi', '.vbs', '.jar', '.scr',
]);

const startsWith = (buf: Buffer, bytes: number[], offset = 0) =>
  buf.length >= offset + bytes.length && bytes.every((b, i) => buf[offset + i] === b);

const isZip = (b: Buffer) => startsWith(b, [0x50, 0x4b, 0x03, 0x04]) || startsWith(b, [0x50, 0x4b, 0x05, 0x06]);
const isOle = (b: Buffer) => startsWith(b, [0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1]);

/** Văn bản: UTF-8 hợp lệ và không có byte NUL (loại tệp nhị phân đổi đuôi .txt). */
function isUtf8Text(b: Buffer): boolean {
  if (b.includes(0)) return false;
  try {
    new TextDecoder('utf-8', { fatal: true }).decode(b);
    return true;
  } catch {
    return false;
  }
}

interface FileRule {
  mime: string;
  check: (b: Buffer) => boolean;
}

/** Tệp không phải ảnh được nhận, kèm điều kiện nội dung tương ứng với đuôi tệp. */
export const FILE_RULES: Record<string, FileRule> = {
  '.pdf': { mime: 'application/pdf', check: (b) => b.toString('latin1', 0, 5) === '%PDF-' },
  '.txt': { mime: 'text/plain; charset=utf-8', check: isUtf8Text },
  '.md': { mime: 'text/markdown; charset=utf-8', check: isUtf8Text },
  '.csv': { mime: 'text/csv; charset=utf-8', check: isUtf8Text },
  '.json': { mime: 'application/json; charset=utf-8', check: isUtf8Text },
  '.zip': { mime: 'application/zip', check: isZip },
  '.docx': { mime: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document', check: isZip },
  '.xlsx': { mime: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', check: isZip },
  '.pptx': { mime: 'application/vnd.openxmlformats-officedocument.presentationml.presentation', check: isZip },
  '.doc': { mime: 'application/msword', check: isOle },
  '.xls': { mime: 'application/vnd.ms-excel', check: isOle },
  '.ppt': { mime: 'application/vnd.ms-powerpoint', check: isOle },
  '.rar': { mime: 'application/vnd.rar', check: (b) => startsWith(b, [0x52, 0x61, 0x72, 0x21, 0x1a, 0x07]) },
  '.7z': { mime: 'application/x-7z-compressed', check: (b) => startsWith(b, [0x37, 0x7a, 0xbc, 0xaf, 0x27, 0x1c]) },
  '.mp3': {
    mime: 'audio/mpeg',
    check: (b) => b.toString('latin1', 0, 3) === 'ID3' || (b.length > 1 && b[0] === 0xff && (b[1]! & 0xe0) === 0xe0),
  },
  '.wav': { mime: 'audio/wav', check: (b) => b.toString('latin1', 0, 4) === 'RIFF' && b.toString('latin1', 8, 12) === 'WAVE' },
  '.mp4': { mime: 'video/mp4', check: (b) => b.toString('latin1', 4, 8) === 'ftyp' },
  '.webm': { mime: 'video/webm', check: (b) => startsWith(b, [0x1a, 0x45, 0xdf, 0xa3]) },
};

export function extOf(name: string): string {
  const dot = name.lastIndexOf('.');
  return dot >= 0 ? name.slice(dot).toLowerCase() : '';
}

/** Tên hiển thị an toàn (không /, \, ký tự điều khiển), tối đa 140 ký tự. */
export function sanitizeDisplayFilename(name: string): string {
  const base = name
    .replace(/[/\\]/g, '_')
    .replace(/[\x00-\x1f\x7f]/g, '')
    .trim();
  return (base || 'tep-dinh-kem').slice(0, 140);
}

export type ValidatedUpload =
  | { kind: 'image'; data: Buffer; mimeType: 'image/webp'; ext: 'webp'; width: number; height: number; name: string }
  | { kind: 'file'; data: Buffer; mimeType: string; ext: string; name: string };

export interface UploadLimits {
  imageMaxBytes: number;
  fileMaxBytes: number;
  imageMaxPixels: number;
  imageMaxEdge: number;
}

export async function validateUpload(input: Buffer, originalName: string, limits: UploadLimits): Promise<ValidatedUpload> {
  const name = sanitizeDisplayFilename(originalName);
  const ext = extOf(name);
  if (input.length === 0) throw new HttpError(400, 'EMPTY_FILE', 'Tệp tin rỗng không thể tải lên.');
  if (BLOCKED_EXTS.has(ext)) throw new HttpError(415, 'BLOCKED_TYPE', `Định dạng tệp "${ext}" bị chặn vì lý do bảo mật.`);

  const imageKind = detectImageKind(input);
  if (IMAGE_EXTS.has(ext) || (!ext && imageKind)) {
    if (!imageKind) {
      throw new HttpError(415, 'UNSUPPORTED_TYPE', `Nội dung tệp "${name}" không phải ảnh JPEG, PNG, WebP hoặc GIF.`);
    }
    if (input.length > limits.imageMaxBytes) {
      throw new HttpError(413, 'FILE_TOO_LARGE', `Ảnh vượt giới hạn ${Math.round(limits.imageMaxBytes / 1024 / 1024)} MB.`);
    }
    const img = await processImage(input, imageKind, limits);
    const base = ext ? name.slice(0, -ext.length) : name;
    return { kind: 'image', ...img, mimeType: 'image/webp', ext: 'webp', name: `${base || 'anh'}.webp` };
  }

  const rule = FILE_RULES[ext];
  if (!rule) throw new HttpError(415, 'UNSUPPORTED_TYPE', `Định dạng tệp "${ext || 'không xác định'}" chưa được hỗ trợ.`);
  if (imageKind || !rule.check(input)) {
    throw new HttpError(415, 'UNSUPPORTED_TYPE', `Nội dung tệp không khớp với đuôi "${ext}".`);
  }
  if (input.length > limits.fileMaxBytes) {
    throw new HttpError(413, 'FILE_TOO_LARGE', `Tệp vượt giới hạn ${Math.round(limits.fileMaxBytes / 1024 / 1024)} MB.`);
  }
  return { kind: 'file', data: input, mimeType: rule.mime, ext: ext.slice(1), name };
}

/**
 * Ảnh: sharp decode toàn bộ (định dạng thật phải khớp chữ ký), chặn ảnh quá nhiều pixel, xoay theo
 * EXIF, thu cạnh dài <= maxEdge, re-encode WebP (giữ chuyển động của GIF/WebP động), BỎ metadata.
 */
async function processImage(input: Buffer, kind: ImageKind, limits: UploadLimits) {
  const animated = kind === 'gif' || kind === 'webp';
  let meta: Metadata;
  try {
    meta = await sharp(input, { limitInputPixels: false, animated }).metadata();
  } catch {
    throw new HttpError(422, 'INVALID_IMAGE', 'Không đọc được ảnh (tệp hỏng hoặc không đúng định dạng).');
  }
  if (meta.format !== kind) {
    throw new HttpError(422, 'INVALID_IMAGE', `Nội dung ảnh (${meta.format}) không khớp chữ ký tệp (${kind}).`);
  }
  const width = meta.width ?? 0;
  const frameHeight = meta.pageHeight ?? meta.height ?? 0;
  if (!width || !frameHeight) throw new HttpError(422, 'INVALID_IMAGE', 'Ảnh không có kích thước hợp lệ.');
  if (width * frameHeight > limits.imageMaxPixels) {
    throw new HttpError(422, 'INVALID_IMAGE', `Ảnh ${width}x${frameHeight} vượt giới hạn ${limits.imageMaxPixels} pixel.`);
  }
  try {
    const { data, info } = await sharp(input, { limitInputPixels: limits.imageMaxPixels, animated, failOn: 'error' })
      .rotate()
      .resize({ width: limits.imageMaxEdge, height: limits.imageMaxEdge, fit: 'inside', withoutEnlargement: true })
      .webp({ quality: 82 })
      .toBuffer({ resolveWithObject: true });
    const height = (info as { pageHeight?: number }).pageHeight ?? info.height;
    return { data, width: info.width, height };
  } catch {
    throw new HttpError(422, 'INVALID_IMAGE', 'Ảnh bị hỏng, không decode được toàn bộ dữ liệu.');
  }
}
