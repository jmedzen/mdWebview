// 2026-12-01 UX 審查第 7 批：焦點層次、陰影四級、線條圖示。
const { test } = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const path = require('path');

const root = path.join(__dirname, '..');
const js = fs.readFileSync(path.join(root, 'app.js'), 'utf8');
const css = fs.readFileSync(path.join(root, 'style.css'), 'utf8');
const html = fs.readFileSync(path.join(root, 'index.html'), 'utf8');

test('陰影四級變數，深色主題浮層加亮邊', () => {
  for (const n of [1, 2, 3, 4]) assert.match(css, new RegExp(`--elev-${n}:`));
  assert.match(css, /\[data-theme="obsidian-dark"\],\s*\[data-theme="solarized"\],\s*\[data-theme="gruvbox"\]\s*\{[^}]*--elev-4:[^;]*rgba\(255, 255, 255/);
  assert.ok((css.match(/box-shadow: var\(--elev-[1-4]\)/g) || []).length >= 30);
});

test('手機標題喇叭平常淡色，朗讀中才上色', () => {
  assert.match(css, /@media \(hover: none\)[\s\S]{0,400}color: var\(--text-muted\)/);
  assert.match(css, /body\.tts-enabled\.tts-active \.markdown-body \.tts-head-btn \{[^}]*color: var\(--tts-accent-text\)/);
});

test('首頁分享鈕是外框樣式', () => {
  const m = css.match(/\.home-verse-btn-share \{[^}]*\}/);
  assert.ok(m);
  assert.doesNotMatch(m[0], /background:/);
  assert.match(m[0], /border-color: #06c755/);
});

test('後台打開時焦點在頁面標題，不框住關閉鈕', () => {
  assert.match(html, /<h2 class="admin-page-title" id="adminPageTitle" tabindex="-1">/);
  assert.match(js, /el\.id === 'adminSettingsOverlay' \? \$\('adminPageTitle'\)/);
});

test('選單與偏好設定分頁不用表情符號；辭典鈕是「辭」字', () => {
  const menu = html.slice(html.indexOf('id="userMenuPanel"'), html.indexOf('</header>'));
  assert.doesNotMatch(menu, /[🔖⚙👤🛠↪]/u);
  const tabs = html.match(/<button type="button" class="settings-tab-btn[^>]*>[\s\S]*?<\/button>/g) || [];
  assert.equal(tabs.length, 4);
  for (const t of tabs) assert.doesNotMatch(t, /[🎨🔊🪷💾]/u);
  assert.match(html, /<span class="dict-glyph" aria-hidden="true">辭<\/span>/);
});
