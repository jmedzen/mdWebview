/**
 * @file tests/test-header-action-buttons.test.js
 *
 * 閱讀頁麵包屑旁的「連結」「加書籤」兩顆按鈕（依 20 條 UX 準則重新設計）：
 *   - 同一套線條 SVG 圖示（不再用 🔖 emoji），書籤是緞帶、已加書籤時實心
 *   - 已加書籤用主題強調色，不寫死紫色；有 aria-pressed
 *   - hover／按下／鍵盤焦點都有樣式；減少動態時不播動畫
 *   - 按鈕文字不變：連結／已複製、加書籤／已加書籤
 */
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const ROOT = path.resolve(__dirname, '..');
const app = require('./helpers/frontend-src').readFrontendSrc();
const css = fs.readFileSync(path.join(ROOT, 'style.css'), 'utf8');

test('兩顆按鈕都是 type=button，圖示是 SVG，不再用 emoji', () => {
  assert.match(app, /<button type="button" class="copy-link-btn" id="copyLinkBtn"/);
  assert.match(app, /<button type="button" class="bookmark-btn" id="bookmarkBtn"[^`]*aria-pressed="false"/);
  assert.doesNotMatch(app, /<span class="bookmark-icon">🔖<\/span>/);
  assert.match(app, /ico\('hdr-btn-icon bookmark-icon'/);
  assert.match(app, /ico\('hdr-btn-icon icon-check'/);
});

test('文字不變；勾勾由圖示呈現', () => {
  assert.match(app, /lbl\.textContent = '已複製'/);
  assert.match(app, /lbl\.textContent = '已加書籤'/);
  assert.match(app, /lbl\.textContent = '加書籤'/);
  assert.match(app, /lbl\.textContent = '連結'/);
  assert.match(app, /btn\.setAttribute\('aria-pressed', 'true'\)/);
});

test('已加書籤用主題強調色，不寫死紫色', () => {
  const m = css.match(/\n\.bookmark-btn\.bookmarked \{([^}]*)\}/);
  assert.ok(m);
  assert.match(m[1], /background: var\(--accent-dim\)/);
  assert.doesNotMatch(css, /rgba\(203, 166, 247, 0\.15\)/);
});

test('hover／按下／鍵盤焦點樣式，減少動態時關閉', () => {
  assert.match(css, /\.copy-link-btn:active,\s*\.bookmark-btn:active \{[^}]*transform: scale\(0\.96\)/);
  assert.match(css, /\.copy-link-btn:focus-visible,\s*\.bookmark-btn:focus-visible \{[^}]*outline: 2px solid var\(--accent\)/);
  assert.match(css, /@media \(prefers-reduced-motion: reduce\) \{\s*\.copy-link-btn,\s*\.bookmark-btn,[\s\S]{0,400}animation: none;/);
});
