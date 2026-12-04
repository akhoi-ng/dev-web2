import test from 'node:test';
import assert from 'node:assert/strict';
import {
  extractPlainText,
  parseRichHtmlToAst,
  sanitizeLinkUrl,
  sanitizeRichHtml,
} from './richText';

test('sanitizes bold, italic, list, and safe links cleanly', () => {
  const raw =
    '<p>Xin chào <b>nhóm</b> và <i>bạn</i>, xem <a href="https://example.com/docs" onclick="alert(1)">tài liệu</a></p>';
  const clean = sanitizeRichHtml(raw);
  assert.equal(
    clean,
    '<p>Xin chào <strong>nhóm</strong> và <em>bạn</em>, xem <a href="https://example.com/docs">tài liệu</a></p>'
  );
  assert.equal(extractPlainText(clean), 'Xin chào nhóm và bạn, xem tài liệu');
});

test('strips script, iframe, svg, and event handler XSS payloads completely', () => {
  const malicious =
    '<p>An toàn</p><script>alert("xss")</script><iframe src="https://evil.test"></iframe><img src="x" onerror="alert(1)" /><a href="javascript:alert(1)">Bấm vào đây</a>';
  const clean = sanitizeRichHtml(malicious);
  assert.equal(clean.includes('<script'), false);
  assert.equal(clean.includes('alert('), false);
  assert.equal(clean.includes('<iframe'), false);
  assert.equal(clean.includes('javascript:'), false);
  assert.equal(clean.includes('onerror'), false);
  assert.equal(extractPlainText(clean), 'An toàn Bấm vào đây');
});

test('sanitizeLinkUrl allows only http, https, and mailto protocols', () => {
  assert.equal(sanitizeLinkUrl('https://songchat.vn/demo'), 'https://songchat.vn/demo');
  assert.equal(sanitizeLinkUrl('mailto:team@songchat.vn'), 'mailto:team@songchat.vn');
  assert.equal(sanitizeLinkUrl('javascript:alert(1)'), undefined);
  assert.equal(sanitizeLinkUrl('data:text/html,<script>alert(1)</script>'), undefined);
});

test('preserves allowlisted text colors and strips arbitrary inline styles', () => {
  const html =
    '<span style="color: #dc2626; position: fixed; top: 0">Khẩn cấp</span> <span style="color: rgb(0, 104, 255)">Xanh</span> <span style="color: #123456">Lạ</span>';
  const ast = parseRichHtmlToAst(html);
  const first = ast[0];
  assert.equal(first.type, 'element');
  if (first.type === 'element') {
    assert.equal(first.color, '#dc2626');
  }
  const clean = sanitizeRichHtml(html);
  assert.equal(clean.includes('position:'), false);
  assert.equal(clean.includes('#0068ff'), true);
  assert.equal(clean.includes('#123456'), false);
});
