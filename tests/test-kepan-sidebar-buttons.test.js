/**
 * @file tests/test-kepan-sidebar-buttons.test.js
 *
 * 科判分頁搜尋框右邊的「心智圖」「?」兩顆鈕：使用者反映太小（v5.3.x）。
 * 鎖定：桌機 40×40、觸控 44×44（觸控目標準則）；兩顆之間有間距；搜尋提示簡短；
 * 篩選框 ✕ 清除鈕觸控時放大。
 */
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const ROOT = path.resolve(__dirname, '..');
const HTML = fs.readFileSync(path.join(ROOT, 'index.html'), 'utf8');
const CSS = fs.readFileSync(path.join(ROOT, 'style.css'), 'utf8');

test('搜尋提示簡短，完整例子放在 title', () => {
  assert.match(HTML, /id="kepanSearch"[^>]*placeholder="搜尋科名、科判字"/);
  assert.match(HTML, /id="kepanSearch"[^>]*title="[^"]*丙一/);
});

test('輸入框與清除鈕包在 .kepan-search-field 裡（清除鈕不會壓到右邊的鈕）', () => {
  assert.match(HTML, /<div class="kepan-search-field">\s*<input type="search" id="kepanSearch"[\s\S]*?id="kepanSearchClear"[^>]*>✕<\/button>\s*<\/div>\s*[\s\S]*?id="kepanMindmapBtn"/);
});

test('兩顆鈕：桌機 40px、觸控 44px，間距 8px', () => {
  assert.match(CSS, /\.kepan-search \{ --kp-btn: 40px; gap: 8px; \}/);
  assert.match(CSS, /\.kepan-help-btn \{[^}]*width: var\(--kp-btn\); height: var\(--kp-btn\)/);
  assert.match(CSS, /@media \(hover: none\), \(pointer: coarse\), \(max-width: 768px\) \{\s*\.kepan-search \{ --kp-btn: 44px; \}/);
  assert.match(CSS, /\.kepan-help-btn:focus-visible \{ outline: 2px solid var\(--accent\)/);
});

test('aria-label 保留', () => {
  assert.match(HTML, /id="kepanMindmapBtn"[^>]*aria-label="打開整頁心智圖"/);
  assert.match(HTML, /id="kepanHelpBtn"[^>]*aria-label="科判操作說明"/);
});

test('觸控時篩選框 ✕ 清除鈕放大到 40×40、說明卡關閉鈕 44×44', () => {
  const coarse = CSS.slice(CSS.indexOf('/* 篩選框裡的 ✕ 清除鈕'));
  assert.match(coarse, /\.sidebar-filter-clear \{ right: 6px; width: 40px; height: 40px;/);
  assert.match(coarse, /\.kepan-help-close \{ width: 44px; height: 44px;/);
});
