import sanitizeHtml from "sanitize-html";

/**
 * Chính sách nội dung rich text (format "html", version 1).
 *
 * Server là ranh giới tin cậy: mọi HTML từ client (kể cả frame gửi thẳng không qua editor) đi qua
 * đây TRƯỚC khi lưu DB và TRƯỚC khi phát. Allowlist, không phải blocklist: thứ gì không có trong
 * danh sách đều bị loại.
 *
 *   - Thẻ được giữ: p, br, strong, em, ul, ol, li, a  (b -> strong, i -> em)
 *   - Thuộc tính được giữ: chỉ href trên thẻ a
 *   - href chỉ giữ khi là URL tuyệt đối có scheme http:, https:, mailto:
 *     (javascript:, data:, vbscript:, URL tương đối, protocol-relative //x đều bị bỏ href)
 *   - script, style, iframe, object, embed, template, noscript, svg, math...: bỏ CẢ nội dung
 *   - Thẻ khác (img, div, span, h1...): bỏ thẻ, giữ phần chữ bên trong
 */
export const CONTENT_FORMAT = "html";
export const CONTENT_VERSION = 1;

export const ALLOWED_TAGS = ["p", "br", "strong", "em", "ul", "ol", "li", "a"] as const;
export const ALLOWED_SCHEMES = ["http", "https", "mailto"] as const;

const ALLOWED_PROTOCOLS = new Set(ALLOWED_SCHEMES.map((s) => `${s}:`));

/** Trả href đã chuẩn hóa nếu là URL tuyệt đối với scheme cho phép, ngược lại null. */
export function safeHref(raw: string | undefined): string | null {
  if (!raw) return null;
  let url: URL;
  try {
    // URL parser bỏ tab/xuống dòng/khoảng trắng đầu cuối như browser, nên "java\tscript:" vẫn bị
    // nhận ra là javascript:. Chuỗi không có scheme (URL tương đối) ném lỗi -> bị loại.
    url = new URL(raw.trim());
  } catch {
    return null;
  }
  if (!ALLOWED_PROTOCOLS.has(url.protocol)) return null;
  if ((url.protocol === "http:" || url.protocol === "https:") && !url.hostname) return null;
  return url.href;
}

const OPTIONS: sanitizeHtml.IOptions = {
  allowedTags: [...ALLOWED_TAGS],
  allowedAttributes: { a: ["href"] },
  allowedSchemes: [...ALLOWED_SCHEMES],
  allowedSchemesAppliedToAttributes: ["href"],
  allowProtocolRelative: false,
  allowedStyles: {},
  allowVulnerableTags: false,
  disallowedTagsMode: "discard",
  // Các thẻ này bị bỏ cùng toàn bộ nội dung bên trong (không để lại chữ của script/style...)
  nonTextTags: ["script", "style", "textarea", "option", "noscript", "iframe", "object", "embed", "template", "title", "svg", "math", "select", "xmp", "noembed", "noframes"],
  transformTags: {
    b: "strong",
    i: "em",
    a: (_tagName, attribs) => {
      const href = safeHref(attribs.href);
      const kept: sanitizeHtml.Attributes = {};
      if (href) kept.href = href;
      return { tagName: "a", attribs: kept };
    },
  },
};

/** Làm sạch HTML theo allowlist. Kết quả an toàn để lưu DB và chèn vào DOM. */
export function sanitizeMessageHtml(html: string): string {
  return sanitizeHtml(html, OPTIONS).trim();
}

const INVISIBLE = /[​-‍⁠﻿­]/g;

/**
 * Trích text thuần để kiểm tra tin rỗng. "<p></p>", "<p>&nbsp;</p>", "<p><br></p>", "<ul><li></li></ul>"
 * hay chỉ ký tự zero-width đều cho chuỗi rỗng.
 */
export function extractText(html: string): string {
  const text = sanitizeHtml(html, { allowedTags: [], allowedAttributes: {}, nonTextTags: OPTIONS.nonTextTags });
  return text.replace(INVISIBLE, "").replace(/&nbsp;/g, " ").trim();
}

export type ContentCheck =
  | { ok: true; body: string; isEmpty: boolean }
  | { ok: false; code: "PAYLOAD_TOO_LARGE" | "EMPTY_MESSAGE"; message: string };

/**
 * Validate + sanitize nội dung của một tin.
 *   1. Kích thước HTML gốc <= maxBytes (từ chối cả tin nếu vượt, không cắt bớt)
 *   2. Sanitize theo allowlist
 *   3. Rỗng = không còn chữ sau khi trích text và trim. Rỗng mà có ảnh: body = '' (hợp lệ).
 */
export function checkContent(rawBody: string, hasImage: boolean, maxBytes: number): ContentCheck {
  const rawBytes = Buffer.byteLength(rawBody, "utf8");
  if (rawBytes > maxBytes) {
    return { ok: false, code: "PAYLOAD_TOO_LARGE", message: `Nội dung ${rawBytes} bytes, tối đa ${maxBytes} bytes` };
  }
  const clean = sanitizeMessageHtml(rawBody);
  const isEmpty = extractText(clean) === "";
  if (isEmpty && !hasImage) {
    return { ok: false, code: "EMPTY_MESSAGE", message: "Tin nhắn không có nội dung chữ và không có ảnh" };
  }
  // Sanitize có thể làm chuỗi dài ra (ví dụ "<" thành "&lt;"); vẫn giữ giới hạn sau khi làm sạch
  if (Buffer.byteLength(clean, "utf8") > maxBytes) {
    return { ok: false, code: "PAYLOAD_TOO_LARGE", message: `Nội dung sau khi làm sạch vượt ${maxBytes} bytes` };
  }
  return { ok: true, body: isEmpty ? "" : clean, isEmpty };
}
