import fs from "node:fs/promises";
import path from "node:path";
import { randomBytes, randomUUID } from "node:crypto";

/**
 * Storage key: "<2 hex>/<32 hex>.webp", sinh ngẫu nhiên phía server (128 bit), không chứa tên file
 * gốc hay imageId. Hai ký tự đầu làm thư mục con để mỗi thư mục không quá nhiều file.
 */
export const STORAGE_KEY_RE = /^[0-9a-f]{2}\/[0-9a-f]{32}\.webp$/;

export function newStorageKey(): string {
  const hex = randomBytes(16).toString("hex");
  return `${hex.slice(0, 2)}/${hex}.webp`;
}

export interface StoredFileInfo {
  key: string;
  mtimeMs: number;
}

/**
 * Lưu bytes ảnh trên ổ đĩa của server, trong thư mục ngoài source code (mặc định server/data/uploads),
 * nên file còn nguyên sau restart. Key không đúng định dạng bị từ chối, không thể thoát khỏi thư mục gốc.
 */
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
    return path.join(this.root, ...key.split("/"));
  }

  async put(key: string, body: Buffer): Promise<void> {
    const target = this.pathFor(key);
    await fs.mkdir(path.dirname(target), { recursive: true });
    // Ghi ra file tạm rồi rename: không ai đọc được file ghi dở
    const tmp = `${target}.${randomUUID()}.tmp`;
    try {
      await fs.writeFile(tmp, body, { flag: "wx" });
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
    // Dọn thư mục con nếu đã rỗng
    await fs.rmdir(path.dirname(file)).catch(() => {});
  }

  /** Liệt kê mọi file trong kho (kể cả file .tmp mồ côi) cho job dọn dẹp. */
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

  /** Xóa file theo đường dẫn tương đối bất kỳ trong kho (dùng cho file .tmp mồ côi). */
  async deleteRaw(relative: string): Promise<void> {
    const full = path.resolve(this.root, relative);
    if (!full.startsWith(this.root + path.sep)) throw new Error(`Đường dẫn thoát khỏi kho: ${relative}`);
    await fs.rm(full, { force: true });
  }
}

/** URL công khai của ảnh, do server dựng từ storage key lúc trả response (DB không lưu URL). */
export const UPLOADS_PATH = "/uploads";
export function imageUrl(storageKey: string): string {
  return `${UPLOADS_PATH}/${storageKey}`;
}
