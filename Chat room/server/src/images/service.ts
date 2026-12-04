import { randomUUID } from "node:crypto";
import type { PrismaClient } from "@prisma/client";
import type { Config } from "../config.js";
import { imageDto, type ImageDto } from "../dto.js";
import { log } from "../log.js";
import { newStorageKey, type LocalStorage } from "../storage/local.js";
import { processImage } from "./process.js";

/**
 * Bước 1 của pipeline ảnh (HTTP POST /api/images): bytes đã nhận -> kiểm tra nội dung -> re-encode
 * -> ghi file với storageKey ngẫu nhiên -> ghi metadata (status 'unattached') -> trả imageId.
 * Nếu ghi DB lỗi sau khi đã ghi file, file vừa ghi bị xóa bù để không thành file mồ côi.
 */
export async function storeUploadedImage(
  deps: { prisma: PrismaClient; storage: LocalStorage; config: Config },
  input: Buffer,
): Promise<ImageDto> {
  const { prisma, storage, config } = deps;
  const processed = await processImage(input, { maxPixels: config.imageMaxPixels, maxEdge: config.imageMaxEdge });
  const storageKey = newStorageKey();
  await storage.put(storageKey, processed.data);
  try {
    const image = await prisma.image.create({
      data: {
        id: randomUUID(),
        storageKey,
        mimeType: processed.mimeType,
        width: processed.width,
        height: processed.height,
        byteSize: processed.data.length,
        status: "unattached",
      },
    });
    log.info("image stored", { imageId: image.id, storageKey, from: processed.sourceKind, bytes: processed.data.length });
    return imageDto(image);
  } catch (err) {
    await storage.delete(storageKey).catch((e) => log.error("không xóa bù được file sau khi ghi DB lỗi", e, { storageKey }));
    throw err;
  }
}

/**
 * File không có bản ghi chỉ bị coi là mồ côi khi đã cũ hơn mức này, kể cả khi TTL = 0 (lệnh dọn
 * tay khi demo): upload đang chạy ghi file TRƯỚC rồi mới ghi DB, nên trong khoảng giữa hai bước
 * file mới ghi chưa có bản ghi nhưng không phải mồ côi.
 */
export const ORPHAN_MIN_AGE_MS = 60_000;

export interface CleanupResult {
  expiredRecords: number;
  deletedFiles: number;
  orphanFiles: number;
  failedFiles: string[];
}

/**
 * Dọn ảnh 'unattached' quá hạn: xóa bản ghi DB rồi xóa file. Sau đó quét kho, xóa file không có
 * bản ghi tương ứng (file .tmp ghi dở, file còn lại khi lần xóa trước lỗi) và đã cũ hơn TTL.
 *
 * An toàn khi chạy song song với message:send: lệnh xóa có điều kiện status='unattached'. Nếu
 * transaction gửi tin đã khóa và gắn ảnh trước, lệnh xóa thấy 'attached' và bỏ qua; nếu lệnh xóa
 * chạy trước, gửi tin nhận IMAGE_NOT_FOUND. FK ON DELETE RESTRICT là lớp chặn thứ hai.
 */
export async function cleanupUnattachedImages(
  deps: { prisma: PrismaClient; storage: LocalStorage },
  ttlMs: number,
  now = new Date(),
): Promise<CleanupResult> {
  const { prisma, storage } = deps;
  const cutoff = new Date(now.getTime() - ttlMs);
  const result: CleanupResult = { expiredRecords: 0, deletedFiles: 0, orphanFiles: 0, failedFiles: [] };

  const stale = await prisma.image.findMany({
    where: { status: "unattached", createdAt: { lt: cutoff } },
    select: { id: true, storageKey: true },
    take: 1000,
  });
  for (const img of stale) {
    const { count } = await prisma.image.deleteMany({ where: { id: img.id, status: "unattached" } });
    if (count !== 1) continue;
    result.expiredRecords += 1;
    try {
      await storage.delete(img.storageKey);
      result.deletedFiles += 1;
    } catch (err) {
      // Bản ghi đã xóa: file sẽ được lần quét mồ côi kế tiếp dọn
      result.failedFiles.push(img.storageKey);
      log.error("xóa file ảnh hết hạn lỗi", err, { storageKey: img.storageKey });
    }
  }

  const files = await storage.list();
  const orphanCutoff = Math.min(cutoff.getTime(), now.getTime() - ORPHAN_MIN_AGE_MS);
  const candidates = files.filter((f) => f.mtimeMs < orphanCutoff);
  if (candidates.length) {
    const keys = candidates.map((f) => f.key);
    const known = new Set(
      (await prisma.image.findMany({ where: { storageKey: { in: keys } }, select: { storageKey: true } })).map((r) => r.storageKey),
    );
    for (const f of candidates) {
      if (known.has(f.key)) continue;
      try {
        await storage.deleteRaw(f.key);
        result.orphanFiles += 1;
      } catch (err) {
        result.failedFiles.push(f.key);
        log.error("xóa file mồ côi lỗi", err, { key: f.key });
      }
    }
  }
  if (result.expiredRecords || result.orphanFiles || result.failedFiles.length) log.info("cleanup", { ...result });
  return result;
}
