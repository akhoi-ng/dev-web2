import { describe, expect, it } from 'vitest';
import { checkContent, extractPlainText, safeHref, sanitizeMessageHtml } from '../../server/sanitize.ts';

describe('sanitizeMessageHtml - allowlist (sanitize-html)', () => {
  it('giữ nguyên nội dung hợp lệ do Quill xuất ra', () => {
    const html =
      '<p>Xem <a href="https://developer.mozilla.org/">MDN</a> và <strong>đọc trước</strong> <em>nhé</em>.</p><ul><li>một</li></ul><ol><li>hai</li></ol>';
    expect(sanitizeMessageHtml(html)).toBe(html);
  });

  it('b -> strong, i -> em; br tự đóng', () => {
    expect(sanitizeMessageHtml('<p><b>x</b><i>y</i>a<br>b</p>')).toBe('<p><strong>x</strong><em>y</em>a<br />b</p>');
  });

  it('định dạng ngoài allowlist của bản cũ (u, s, code, blockquote, mark, span màu) chỉ còn chữ', () => {
    expect(sanitizeMessageHtml('<p><u>u</u><s>s</s><code>c</code><mark>m</mark><span style="color:#dc2626">r</span></p><blockquote>q</blockquote>')).toBe(
      '<p>uscmr</p>q',
    );
  });

  const cases: [string, string, string][] = [
    ['img onerror', '<p>hi<img src=x onerror="alert(1)"></p>', '<p>hi</p>'],
    ['script (bỏ cả nội dung)', '<p>a</p><script>alert(document.cookie)</script><p>b</p>', '<p>a</p><p>b</p>'],
    ['iframe (bỏ cả nội dung)', '<iframe src="https://evil.example">x</iframe><p>ok</p>', '<p>ok</p>'],
    ['style tag', '<style>body{display:none}</style><p>ok</p>', '<p>ok</p>'],
    ['style attribute', '<p style="position:fixed;inset:0">ok</p>', '<p>ok</p>'],
    ['onclick', '<p onclick="alert(1)">ok</p>', '<p>ok</p>'],
    ['a javascript:', '<a href="javascript:alert(1)">x</a>', '<a>x</a>'],
    ['a JavaScript: hoa thường', '<a href="JaVaScRiPt:alert(1)">x</a>', '<a>x</a>'],
    ['a javascript: entity', '<a href="jav&#x61;script:alert(1)">x</a>', '<a>x</a>'],
    ['a javascript: có tab', '<a href="java\tscript:alert(1)">x</a>', '<a>x</a>'],
    ['a data:', '<a href="data:text/html;base64,PHNjcmlwdD4=">x</a>', '<a>x</a>'],
    ['a protocol-relative', '<a href="//evil.example/x">x</a>', '<a>x</a>'],
    ['a URL tương đối', '<a href="/admin">x</a>', '<a>x</a>'],
    ['a thuộc tính lạ', '<a href="https://a.example/" target="_top" onmouseover="x()">x</a>', '<a href="https://a.example/">x</a>'],
    ['a mailto', '<a href="mailto:an@example.com">mail</a>', '<a href="mailto:an@example.com">mail</a>'],
    ['svg onload', '<svg onload="alert(1)"><circle/></svg><p>ok</p>', '<p>ok</p>'],
    ['object/embed', '<object data="x.swf"></object><embed src="x"><p>ok</p>', '<p>ok</p>'],
    ['comment', '<p>a<!-- <script>alert(1)</script> --></p>', '<p>a</p>'],
    ['thẻ không đóng', '<p>a<img src=x onerror=alert(1)//', '<p>a</p>'],
  ];

  it.each(cases)('%s', (_name, input, expected) => {
    const out = sanitizeMessageHtml(input);
    expect(out).toBe(expected);
    expect(out).not.toMatch(/onerror|onload|onclick|javascript:|<script|<iframe|style=/i);
  });
});

describe('safeHref', () => {
  it.each([
    ['https://example.com/a?b=1', 'https://example.com/a?b=1'],
    ['mailto:a@b.co', 'mailto:a@b.co'],
    ['javascript:alert(1)', null],
    ['ftp://example.com', null],
    ['example.com', null],
  ])('%s -> %s', (input, expected) => expect(safeHref(input)).toBe(expected));
});

describe('tin rỗng và text thuần', () => {
  it.each(['<p></p>', '<p>   </p>', '<p>&nbsp;</p>', '<p><br></p>', '<ul><li></li></ul>', '<p>​</p>', '', '<script>alert(1)</script>', '<img src=x onerror=alert(1)>'])(
    '%j là rỗng',
    (html) => {
      expect(extractPlainText(sanitizeMessageHtml(html))).toBe('');
      expect(checkContent(html, false, 10240)).toMatchObject({ ok: false, code: 'EMPTY_MESSAGE' });
    },
  );

  it('rỗng nhưng có tệp đính kèm thì hợp lệ, body = ""', () => {
    expect(checkContent('<p></p>', true, 10240)).toEqual({ ok: true, body: '', plainText: '' });
  });

  it('text thuần tách các đoạn/mục bằng dấu cách, giải mã entity', () => {
    expect(extractPlainText('<p>a &amp; b</p><ul><li>x</li><li>y</li></ul>')).toBe('a & b x y');
  });

  it('nội dung > 10 KB (bytes UTF-8) bị từ chối nguyên tin', () => {
    expect(checkContent(`<p>${'ệ'.repeat(4000)}</p>`, false, 10 * 1024)).toMatchObject({ ok: false, code: 'PAYLOAD_TOO_LARGE' });
    expect(checkContent('<'.repeat(3000), false, 10 * 1024)).toMatchObject({ ok: false, code: 'PAYLOAD_TOO_LARGE' });
  });
});
