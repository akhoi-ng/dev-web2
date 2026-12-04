import DOMPurify from 'dompurify';

/**
 * Tiện ích rich text phía client.
 *
 * Server (server/sanitize.ts, thư viện sanitize-html) là ranh giới tin cậy: mọi HTML đều được làm
 * sạch ở đó trước khi lưu và phát. Ở client, DOMPurify làm sạch LẠI với cùng allowlist trước khi
 * hiển thị (lớp phòng thủ thứ hai), và nội dung được dựng thành phần tử React, không dùng innerHTML.
 */
export const ALLOWED_TAGS = ['p', 'br', 'strong', 'em', 'ul', 'ol', 'li', 'a'];
const SAFE_URI = /^(?:https?:|mailto:)/i;

/** Cùng quy tắc với server: URL tuyệt đối scheme http/https/mailto. */
export function sanitizeLinkUrl(raw: string | undefined): string | undefined {
  if (!raw) return undefined;
  try {
    const url = new URL(raw.trim());
    if (url.protocol === 'mailto:') return url.href;
    if ((url.protocol === 'http:' || url.protocol === 'https:') && url.hostname) return url.href;
  } catch {
    // không phải URL tuyệt đối
  }
  return undefined;
}

/** "example.com" -> "https://example.com/"; scheme khác (javascript:, data:...) -> undefined */
export function normalizeLinkInput(raw: string): string | undefined {
  const v = raw.trim();
  if (!v) return undefined;
  const direct = sanitizeLinkUrl(v);
  if (direct) return direct;
  if (/^[a-z][a-z0-9+.-]*:/i.test(v)) return undefined;
  return sanitizeLinkUrl(`https://${v}`);
}

/** Làm sạch HTML với allowlist và trả về DocumentFragment để dựng phần tử React. */
export function purifyToFragment(html: string): DocumentFragment {
  return DOMPurify.sanitize(html, {
    ALLOWED_TAGS,
    ALLOWED_ATTR: ['href'],
    ALLOWED_URI_REGEXP: SAFE_URI,
    KEEP_CONTENT: true,
    RETURN_DOM_FRAGMENT: true,
  }) as unknown as DocumentFragment;
}

/** Text thuần từ HTML (kiểm tra rỗng, hiển thị lạc quan). */
export function htmlToPlainText(html: string): string {
  const frag = purifyToFragment(html.replace(/<\/(p|li)>|<br\s*\/?>/gi, (m) => `${m} `));
  return (frag.textContent ?? '').replace(/[​-‍⁠﻿]/g, '').replace(/\s+/g, ' ').trim();
}

export function htmlByteLength(html: string): number {
  return new TextEncoder().encode(html).length;
}
