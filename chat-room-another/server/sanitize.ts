import sanitizeHtml from 'sanitize-html';

/**
 * Chính sách nội dung rich text (format "html", version 1).
 *
 * Server là ranh giới tin cậy: HTML từ client (kể cả frame gửi thẳng, không qua editor) đi qua đây
 * TRƯỚC khi lưu DB và TRƯỚC khi phát. Dùng thư viện sanitize-html (parser htmlparser2) theo
 * ALLOWLIST, không dùng regex.
 *
 *   - Thẻ giữ lại: p, br, strong, em, ul, ol, li, a   (b -> strong, i -> em)
 *   - Thuộc tính: chỉ href trên a, chỉ khi là URL tuyệt đối scheme http:, https:, mailto:
 *   - script, style, iframe, object, embed, template, svg, math...: bỏ CẢ nội dung
 *   - Thẻ khác (img, div, span, u, s, code, blockquote, mark...): bỏ thẻ, giữ chữ
 */
export const CONTENT_FORMAT = 'html';
export const CONTENT_VERSION = 1;

export const ALLOWED_TAGS = ['p', 'br', 'strong', 'em', 'ul', 'ol', 'li', 'a'] as const;
const ALLOWED_PROTOCOLS = new Set(['http:', 'https:', 'mailto:']);
const DROP_WITH_CONTENT = [
  'script', 'style', 'textarea', 'option', 'noscript', 'iframe', 'object', 'embed',
  'template', 'title', 'svg', 'math', 'select', 'xmp', 'noembed', 'noframes',
];

/** href đã chuẩn hóa nếu là URL tuyệt đối scheme cho phép, ngược lại null. */
export function safeHref(raw: string | undefined): string | null {
  if (!raw) return null;
  let url: URL;
  try {
    // URL parser bỏ tab/xuống dòng như browser: "java\tscript:" vẫn bị nhận ra là javascript:
    url = new URL(raw.trim());
  } catch {
    return null;
  }
  if (!ALLOWED_PROTOCOLS.has(url.protocol)) return null;
  if ((url.protocol === 'http:' || url.protocol === 'https:') && !url.hostname) return null;
  return url.href;
}

const OPTIONS: sanitizeHtml.IOptions = {
  allowedTags: [...ALLOWED_TAGS],
  allowedAttributes: { a: ['href'] },
  allowedSchemes: ['http', 'https', 'mailto'],
  allowedSchemesAppliedToAttributes: ['href'],
  allowProtocolRelative: false,
  allowedStyles: {},
  allowVulnerableTags: false,
  disallowedTagsMode: 'discard',
  nonTextTags: DROP_WITH_CONTENT,
  transformTags: {
    b: 'strong',
    i: 'em',
    a: (_tagName, attribs) => {
      const href = safeHref(attribs.href);
      const kept: sanitizeHtml.Attributes = {};
      if (href) kept.href = href;
      return { tagName: 'a', attribs: kept };
    },
  },
};

export function sanitizeMessageHtml(html: string): string {
  return sanitizeHtml(html, OPTIONS).trim();
}

const INVISIBLE = /[​-‍⁠﻿­]/g;
const BLOCK_END = /<\/(p|li)>|<br\s*\/?>/gi;

/** Text thuần (để kiểm tra rỗng, xem trước ở sidebar, tìm kiếm). */
export function extractPlainText(html: string): string {
  const spaced = html.replace(BLOCK_END, (m) => `${m} `);
  const text = sanitizeHtml(spaced, { allowedTags: [], allowedAttributes: {}, nonTextTags: DROP_WITH_CONTENT });
  return decodeEntities(text).replace(INVISIBLE, '').replace(/\s+/g, ' ').trim();
}

function decodeEntities(s: string): string {
  return s
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/&nbsp;/g, ' ')
    .replace(/&amp;/g, '&');
}

export type ContentCheck =
  | { ok: true; body: string; plainText: string }
  | { ok: false; code: 'PAYLOAD_TOO_LARGE' | 'EMPTY_MESSAGE'; message: string };

/**
 * Validate + sanitize nội dung một tin:
 *   1. HTML gốc <= maxBytes (bytes UTF-8); vượt thì từ chối cả tin, không cắt
 *   2. Sanitize theo allowlist
 *   3. Rỗng = không còn chữ sau khi trích text + trim. Rỗng mà có tệp đính kèm: body = '' (hợp lệ)
 */
export function checkContent(rawBody: string, hasAttachments: boolean, maxBytes: number): ContentCheck {
  const rawBytes = Buffer.byteLength(rawBody, 'utf8');
  if (rawBytes > maxBytes) {
    return { ok: false, code: 'PAYLOAD_TOO_LARGE', message: `Nội dung ${rawBytes} bytes, tối đa ${maxBytes} bytes` };
  }
  const clean = sanitizeMessageHtml(rawBody);
  const plainText = extractPlainText(clean);
  if (!plainText && !hasAttachments) {
    return { ok: false, code: 'EMPTY_MESSAGE', message: 'Vui lòng nhập nội dung hoặc đính kèm tệp.' };
  }
  if (Buffer.byteLength(clean, 'utf8') > maxBytes) {
    return { ok: false, code: 'PAYLOAD_TOO_LARGE', message: `Nội dung sau khi làm sạch vượt ${maxBytes} bytes` };
  }
  return { ok: true, body: plainText ? clean : '', plainText };
}
