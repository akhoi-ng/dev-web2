import DOMPurify from "dompurify";

/**
 * Lớp phòng thủ thứ hai khi hiển thị. Server đã sanitize trước khi lưu và phát (đó là ranh giới tin
 * cậy); client làm sạch lại với CÙNG allowlist trước khi chèn vào DOM, phòng trường hợp dữ liệu cũ
 * hoặc server cấu hình sai. Không bao giờ chèn HTML chưa qua hàm này.
 */
const ALLOWED_TAGS = ["p", "br", "strong", "em", "ul", "ol", "li", "a"];
const SAFE_URI = /^(?:https?:|mailto:)/i;

const purify = DOMPurify(window);

// Link do người khác đặt: mở tab mới, không cho trang đích điều khiển tab này, không gửi referrer
purify.addHook("afterSanitizeAttributes", (node) => {
  if (node.tagName === "A") {
    if (node.getAttribute("href")) {
      node.setAttribute("target", "_blank");
      node.setAttribute("rel", "noopener noreferrer nofollow");
    }
  }
});

export function renderSafeHtml(html: string): string {
  return purify.sanitize(html, {
    ALLOWED_TAGS,
    ALLOWED_ATTR: ["href"],
    ALLOWED_URI_REGEXP: SAFE_URI,
    KEEP_CONTENT: true,
    RETURN_TRUSTED_TYPE: false,
  }) as string;
}

/** Cùng quy tắc với server/src/content/sanitize.ts: URL tuyệt đối, scheme http/https/mailto. */
export function isSafeHref(raw: string): boolean {
  try {
    const url = new URL(raw.trim());
    if (url.protocol === "mailto:") return true;
    return (url.protocol === "http:" || url.protocol === "https:") && url.hostname !== "";
  } catch {
    return false;
  }
}

/** Người dùng gõ "example.com" -> "https://example.com"; trả null nếu không hợp lệ. */
export function normalizeLinkInput(raw: string): string | null {
  const v = raw.trim();
  if (!v) return null;
  if (isSafeHref(v)) return new URL(v).href;
  if (/^[a-z][a-z0-9+.-]*:/i.test(v)) return null; // scheme khác (javascript:, data:...)
  const withScheme = `https://${v}`;
  return isSafeHref(withScheme) ? new URL(withScheme).href : null;
}

export function htmlByteLength(html: string): number {
  return new TextEncoder().encode(html).length;
}
