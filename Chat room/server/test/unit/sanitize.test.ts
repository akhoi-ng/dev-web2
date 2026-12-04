import { describe, expect, it } from "vitest";
import { checkContent, extractText, safeHref, sanitizeMessageHtml } from "../../src/content/sanitize.js";

describe("sanitizeMessageHtml - allowlist", () => {
  it("giữ nguyên nội dung hợp lệ", () => {
    const html =
      '<p>Xem <a href="https://developer.mozilla.org/">tài liệu MDN</a> và <strong>đọc trước</strong> <em>nhé</em>.</p><ul><li><p>một</p></li></ul><ol><li>hai</li></ol><p>a<br>b</p>';
    // sanitize-html in thẻ rỗng dạng tự đóng: <br> -> <br />
    expect(sanitizeMessageHtml(html)).toBe(html.replace("<br>", "<br />"));
  });

  it("chuyển b -> strong, i -> em", () => {
    expect(sanitizeMessageHtml("<p><b>x</b><i>y</i></p>")).toBe("<p><strong>x</strong><em>y</em></p>");
  });

  const cases: [string, string, string][] = [
    ["img onerror", '<p>hi<img src=x onerror="alert(1)"></p>', "<p>hi</p>"],
    ["script (bỏ cả nội dung)", "<p>a</p><script>alert(document.cookie)</script><p>b</p>", "<p>a</p><p>b</p>"],
    ["iframe (bỏ cả nội dung)", '<iframe src="https://evil.example">x</iframe><p>ok</p>', "<p>ok</p>"],
    ["style tag", "<style>body{display:none}</style><p>ok</p>", "<p>ok</p>"],
    ["style attribute", '<p style="position:fixed;inset:0">ok</p>', "<p>ok</p>"],
    ["onclick trên thẻ được phép", '<p onclick="alert(1)">ok</p>', "<p>ok</p>"],
    ["a javascript:", '<a href="javascript:alert(1)">x</a>', "<a>x</a>"],
    ["a JavaScript: hoa thường", '<a href="JaVaScRiPt:alert(1)">x</a>', "<a>x</a>"],
    ["a javascript: entity", '<a href="jav&#x61;script:alert(1)">x</a>', "<a>x</a>"],
    ["a javascript: có tab", '<a href="java\tscript:alert(1)">x</a>', "<a>x</a>"],
    ["a data:", '<a href="data:text/html;base64,PHNjcmlwdD5hbGVydCgxKTwvc2NyaXB0Pg==">x</a>', "<a>x</a>"],
    ["a vbscript:", '<a href="vbscript:msgbox(1)">x</a>', "<a>x</a>"],
    ["a protocol-relative", '<a href="//evil.example/x">x</a>', "<a>x</a>"],
    ["a URL tương đối", '<a href="/admin">x</a>', "<a>x</a>"],
    ["a thuộc tính lạ", '<a href="https://a.example/" target="_top" onmouseover="x()" style="c:red">x</a>', '<a href="https://a.example/">x</a>'],
    ["a mailto", '<a href="mailto:an@example.com">mail</a>', '<a href="mailto:an@example.com">mail</a>'],
    ["svg onload", '<svg onload="alert(1)"><circle/></svg><p>ok</p>', "<p>ok</p>"],
    ["object/embed", '<object data="x.swf"></object><embed src="x"><p>ok</p>', "<p>ok</p>"],
    ["div/span/h1 bị bỏ thẻ, giữ chữ", "<div><h1>Tiêu đề</h1><span>chữ</span></div>", "Tiêu đềchữ"],
    ["comment", "<p>a<!-- <script>alert(1)</script> --></p>", "<p>a</p>"],
    ["thẻ không đóng", '<p>a<img src=x onerror=alert(1)//', "<p>a</p>"],
  ];

  it.each(cases)("%s", (_name, input, expected) => {
    const out = sanitizeMessageHtml(input);
    expect(out).toBe(expected);
    expect(out).not.toMatch(/onerror|onload|onclick|javascript:|<script|<iframe|style=/i);
  });
});

describe("safeHref", () => {
  it.each([
    ["https://example.com/a?b=1", "https://example.com/a?b=1"],
    ["  http://example.com  ", "http://example.com/"],
    ["mailto:a@b.co", "mailto:a@b.co"],
    ["javascript:alert(1)", null],
    ["ftp://example.com", null],
    ["example.com", null],
    ["https://", null],
  ])("%s -> %s", (input, expected) => {
    expect(safeHref(input)).toBe(expected);
  });
});

describe("tin rỗng", () => {
  it.each(["<p></p>", "<p>   </p>", "<p>&nbsp;</p>", "<p><br></p>", "<ul><li><p></p></li></ul>", "<p>​</p>", "", "   ", "<script>alert(1)</script>", '<img src=x onerror="alert(1)">'])(
    "%j là rỗng",
    (html) => {
      expect(extractText(sanitizeMessageHtml(html))).toBe("");
      expect(checkContent(html, false, 10240)).toMatchObject({ ok: false, code: "EMPTY_MESSAGE" });
    },
  );

  it("rỗng nhưng có ảnh thì hợp lệ, body = ''", () => {
    expect(checkContent("<p></p>", true, 10240)).toEqual({ ok: true, body: "", isEmpty: true });
  });

  it("có chữ thì hợp lệ", () => {
    expect(checkContent("<p> x </p>", false, 10240)).toMatchObject({ ok: true, body: "<p> x </p>" });
  });
});

describe("giới hạn kích thước", () => {
  it("từ chối HTML gốc vượt giới hạn (không cắt bớt)", () => {
    const html = `<p>${"a".repeat(10 * 1024)}</p>`;
    expect(checkContent(html, false, 10 * 1024)).toMatchObject({ ok: false, code: "PAYLOAD_TOO_LARGE" });
  });

  it("tính theo bytes UTF-8, không theo số ký tự", () => {
    const html = `<p>${"ệ".repeat(4000)}</p>`; // 4000 ký tự nhưng 12000 bytes
    expect(checkContent(html, false, 10 * 1024)).toMatchObject({ ok: false, code: "PAYLOAD_TOO_LARGE" });
  });

  it("từ chối khi sanitize làm chuỗi dài quá giới hạn", () => {
    const html = "<".repeat(3000); // 3000 bytes -> "&lt;" x 3000 = 12000 bytes
    expect(checkContent(html, false, 10 * 1024)).toMatchObject({ ok: false, code: "PAYLOAD_TOO_LARGE" });
  });
});
