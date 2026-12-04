import { randomUUID } from 'node:crypto';
import type { PrismaClient } from '@prisma/client';
import type { Attachment } from '../src/types/chat.ts';
import type { Config } from './config.ts';
import { attachmentDto } from './dto.ts';
import { validateUpload } from './files.ts';
import { log } from './log.ts';
import { newStorageKey, type LocalStorage } from './storage.ts';

/**
 * Bước 1 của pipeline tệp (HTTP POST /api/uploads): bytes -> xác thực nội dung -> (ảnh: re-encode)
 * -> ghi tệp với storageKey ngẫu nhiên -> ghi metadata status 'unattached' -> trả id.
 * Ghi DB lỗi sau khi đã ghi tệp: xóa bù tệp vừa ghi.
 */
export async function storeUpload(
  deps: { prisma: PrismaClient; storage: LocalStorage; config: Config },
  input: Buffer,
  originalName: string,
): Promise<Attachment> {
  const { prisma, storage, config } = deps;
  const v = await validateUpload(input, originalName, config);
  const storageKey = newStorageKey(v.ext);
  await storage.put(storageKey, v.data);
  try {
    const row = await prisma.attachment.create({
      data: {
        id: randomUUID(),
        kind: v.kind,
        storageKey,
        mimeType: v.mimeType,
        originalName: v.name,
        byteSize: v.data.length,
        width: v.kind === 'image' ? v.width : null,
        height: v.kind === 'image' ? v.height : null,
        status: 'unattached',
      },
    });
    log.info('upload stored', { id: row.id, kind: row.kind, storageKey, bytes: row.byteSize });
    return attachmentDto(row);
  } catch (err) {
    await storage.delete(storageKey).catch((e) => log.error('không xóa bù được tệp sau khi ghi DB lỗi', e, { storageKey }));
    throw err;
  }
}

export interface CleanupResult {
  expiredRecords: number;
  deletedFiles: number;
  orphanFiles: number;
  failedFiles: string[];
}

/**
 * Dọn tệp 'unattached' quá hạn (xóa bản ghi có điều kiện status rồi xóa tệp), sau đó xóa tệp trong
 * kho không có bản ghi nào và đã cũ hơn TTL (tệp .tmp ghi dở, tệp của tin đã thu hồi mà xóa lỗi).
 * An toàn khi chạy song song với gửi tin: transaction gửi tin khóa dòng (FOR UPDATE) trước khi đổi
 * status; lệnh xóa có điều kiện status='unattached' nên không bao giờ xóa tệp đã gắn.
 */
export async function cleanupUnattached(
  deps: { prisma: PrismaClient; storage: LocalStorage },
  ttlMs: number,
  now = new Date(),
): Promise<CleanupResult> {
  const { prisma, storage } = deps;
  const cutoff = new Date(now.getTime() - ttlMs);
  const result: CleanupResult = { expiredRecords: 0, deletedFiles: 0, orphanFiles: 0, failedFiles: [] };

  const stale = await prisma.attachment.findMany({
    where: { status: 'unattached', createdAt: { lt: cutoff } },
    select: { id: true, storageKey: true },
    take: 1000,
  });
  for (const a of stale) {
    const { count } = await prisma.attachment.deleteMany({ where: { id: a.id, status: 'unattached' } });
    if (count !== 1) continue;
    result.expiredRecords += 1;
    try {
      await storage.delete(a.storageKey);
      result.deletedFiles += 1;
    } catch (err) {
      result.failedFiles.push(a.storageKey);
      log.error('xóa tệp hết hạn lỗi', err, { storageKey: a.storageKey });
    }
  }

  const files = (await storage.list()).filter((f) => f.mtimeMs < cutoff.getTime());
  if (files.length) {
    const known = new Set(
      (await prisma.attachment.findMany({ where: { storageKey: { in: files.map((f) => f.key) } }, select: { storageKey: true } })).map(
        (r) => r.storageKey,
      ),
    );
    for (const f of files) {
      if (known.has(f.key)) continue;
      try {
        await storage.deleteRaw(f.key);
        result.orphanFiles += 1;
      } catch (err) {
        result.failedFiles.push(f.key);
        log.error('xóa tệp mồ côi lỗi', err, { key: f.key });
      }
    }
  }
  if (result.expiredRecords || result.orphanFiles || result.failedFiles.length) log.info('cleanup', { ...result });
  return result;
}
