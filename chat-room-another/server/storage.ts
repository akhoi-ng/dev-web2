import fs from 'node:fs/promises';
import path from 'node:path';
import { randomBytes, randomUUID } from 'node:crypto';

/**
 * Storage key: "<2 hex>/<32 hex>.<ext>", sinh ngẫu nhiên phía server (128 bit). Không chứa tên tệp
 * gốc hay id của bản ghi. Phần mở rộng lấy từ loại tệp đã xác thực theo nội dung.
 */
export const STORAGE_KEY_RE = /^[0-9a-f]{2}\/[0-9a-f]{32}\.[a-z0-9]{2,5}$/;

export function newStorageKey(ext: string): string {
  const hex = randomBytes(16).toString('hex');
  return `${hex.slice(0, 2)}/${hex}.${ext}`;
}

export interface StoredFileInfo {
  key: string;
  mtimeMs: number;
}

/** Tệp nằm trên ổ đĩa server (mặc định data/uploads), ngoài source code; còn nguyên sau restart. */
export class LocalStorage {
  readonly root: string;

  constructor(root: string) {
    this.root = path.resolve(root);
  }

  async init(): Promise<void> {
    await fs.mkdir(this.root, { recursive: true });
  }

  pathFor(key: string): string {
    if (!STORAGE_KEY_RE.test(key)) throw new Error(`Storage key không hợp lệ: ${key}`);
    return path.join(this.root, ...key.split('/'));
  }

  async put(key: string, body: Buffer): Promise<void> {
    const target = this.pathFor(key);
    await fs.mkdir(path.dirname(target), { recursive: true });
    // Ghi tệp tạm rồi rename: không ai đọc được tệp ghi dở
    const tmp = `${target}.${randomUUID()}.tmp`;
    try {
      await fs.writeFile(tmp, body, { flag: 'wx' });
      await fs.rename(tmp, target);
    } catch (err) {
      await fs.rm(tmp, { force: true }).catch(() => {});
      throw err;
    }
  }

  async exists(key: string): Promise<boolean> {
    try {
      await fs.access(this.pathFor(key));
      return true;
    } catch {
      return false;
    }
  }

  async delete(key: string): Promise<void> {
    const file = this.pathFor(key);
    await fs.rm(file, { force: true });
    await fs.rmdir(path.dirname(file)).catch(() => {});
  }

  /** Mọi tệp trong kho (kể cả .tmp mồ côi) cho job dọn dẹp và báo cáo. */
  async list(): Promise<StoredFileInfo[]> {
    const out: StoredFileInfo[] = [];
    let dirs: string[];
    try {
      dirs = await fs.readdir(this.root);
    } catch {
      return out;
    }
    for (const dir of dirs) {
      if (!/^[0-9a-f]{2}$/.test(dir)) continue;
      const files = await fs.readdir(path.join(this.root, dir)).catch(() => [] as string[]);
      for (const name of files) {
        const stat = await fs.stat(path.join(this.root, dir, name)).catch(() => null);
        if (stat?.isFile()) out.push({ key: `${dir}/${name}`, mtimeMs: stat.mtimeMs });
      }
    }
    return out;
  }

  async deleteRaw(relative: string): Promise<void> {
    const full = path.resolve(this.root, relative);
    if (!full.startsWith(this.root + path.sep)) throw new Error(`Đường dẫn thoát khỏi kho: ${relative}`);
    await fs.rm(full, { force: true });
  }
}

export const UPLOADS_PATH = '/api/uploads';
export function fileUrl(storageKey: string): string {
  return `${UPLOADS_PATH}/${storageKey}`;
}
