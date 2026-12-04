import type { Request } from "express";
import busboy from "busboy";
import { HttpError } from "../errors.js";

export const IMAGE_FIELD = "image";

/**
 * Đọc đúng MỘT file từ multipart/form-data (trường "image") vào bộ nhớ, dừng ngay khi vượt maxBytes.
 * Không ghi file tạm: bytes chỉ nằm trong RAM tới khi xử lý xong.
 *   - không phải multipart            -> 415 NOT_MULTIPART
 *   - không có file / sai tên trường  -> 400 NO_FILE / UNEXPECTED_FIELD
 *   - nhiều hơn 1 file                -> 400 TOO_MANY_FILES
 *   - file > maxBytes                 -> 413 FILE_TOO_LARGE
 *   - client hủy giữa chừng           -> 400 REQUEST_ABORTED
 */
export function receiveSingleFile(req: Request, maxBytes: number): Promise<Buffer> {
  const contentType = req.headers["content-type"] ?? "";
  if (!/^multipart\/form-data/i.test(contentType)) {
    return Promise.reject(new HttpError(415, "NOT_MULTIPART", "Request phải là multipart/form-data"));
  }
  const declared = Number(req.headers["content-length"]);
  // Thêm 64 KB cho phần header của multipart
  if (Number.isFinite(declared) && declared > maxBytes + 64 * 1024) {
    return Promise.reject(tooLarge(maxBytes));
  }

  return new Promise<Buffer>((resolve, reject) => {
    let settled = false;
    let fileCount = 0;
    let receiving: Promise<Buffer> | null = null;

    let bb: busboy.Busboy;
    try {
      bb = busboy({ headers: req.headers, limits: { files: 1, fileSize: maxBytes, fields: 5, fieldSize: 1024, parts: 6 } });
    } catch {
      return reject(new HttpError(400, "BAD_MULTIPART", "multipart/form-data không hợp lệ"));
    }

    const fail = (err: HttpError) => {
      if (settled) return;
      settled = true;
      req.unpipe(bb);
      bb.destroy(new Error(err.code));
      // Đọc và bỏ phần body còn lại để browser nhận được response lỗi thay vì lỗi kết nối
      req.resume();
      reject(err);
    };

    req.on("close", () => {
      if (!req.complete) fail(new HttpError(400, "REQUEST_ABORTED", "Client hủy request giữa chừng"));
    });

    bb.on("file", (name, stream) => {
      stream.on("error", () => {});
      fileCount += 1;
      if (name !== IMAGE_FIELD) {
        stream.resume();
        return fail(new HttpError(400, "UNEXPECTED_FIELD", `Trường file phải tên "${IMAGE_FIELD}"`));
      }
      if (fileCount > 1) {
        stream.resume();
        return fail(new HttpError(400, "TOO_MANY_FILES", "Mỗi lần chỉ upload 1 ảnh"));
      }
      receiving = new Promise<Buffer>((res) => {
        const chunks: Buffer[] = [];
        stream.on("data", (c: Buffer) => chunks.push(c));
        stream.on("limit", () => {
          chunks.length = 0;
          fail(tooLarge(maxBytes));
        });
        stream.on("end", () => res(Buffer.concat(chunks)));
      });
    });
    bb.on("filesLimit", () => fail(new HttpError(400, "TOO_MANY_FILES", "Mỗi lần chỉ upload 1 ảnh")));
    bb.on("error", () => fail(new HttpError(400, "BAD_MULTIPART", "multipart/form-data không hợp lệ")));
    bb.on("close", () => {
      if (settled) return;
      if (!receiving) return fail(new HttpError(400, "NO_FILE", `Thiếu file ở trường "${IMAGE_FIELD}"`));
      receiving.then((buf) => {
        if (settled) return;
        if (buf.length === 0) return fail(new HttpError(400, "NO_FILE", "File rỗng"));
        settled = true;
        resolve(buf);
      });
    });
    req.pipe(bb);
  });
}

function tooLarge(maxBytes: number): HttpError {
  return new HttpError(413, "FILE_TOO_LARGE", `Ảnh vượt giới hạn ${(maxBytes / 1024 / 1024).toFixed(0)} MB`);
}
