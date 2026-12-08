// Apple HIG 審視報告（2026-12-07）各項實作的原始碼檢查。
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const path = require('path');

const root = path.join(__dirname, '..');
const js = require('./helpers/frontend-src').readFrontendSrc();
const css = fs.readFileSync(path.join(root, 'style.css'), 'utf8');
const html = fs.readFileSync(path.join(root, 'index.html'), 'utf8');
const mm = fs.readFileSync(path.join(root, 'kepan-mindmap.js'), 'utf8');

test('1／2：CBETA 檔頭收成「經文資訊」，標題只出現一次', () => {
  assert.match(js, /function foldCbetaHeader\(/);
  assert.match(js, /sum\.textContent = '經文資訊';/);
  assert.match(js, /function docTitleParts\(/);
  assert.match(js, /function dedupeDocTitle\(/);
  assert.match(css, /details\.doc-meta/);
});

test('3：標題在畫面上時，手機標題列膠囊收起', () => {
  assert.match(js, /function setupDocHeadWatch\(/);
  assert.match(css, /body\.doc-head-onscreen \.header-active-file/);
});

test('4／5：自動主題跟隨系統，深色主題宣告 color-scheme', () => {
  assert.match(js, /AUTO_THEME_LIGHT = 'paper'/);
  assert.match(js, /AUTO_THEME_DARK = 'obsidian-dark'/);
  assert.match(js, /prefers-color-scheme: dark/);
  assert.match(html, /class="user-menu-theme" data-value="auto"/);
  assert.match(css, /color-scheme: dark/);
  assert.match(fs.readFileSync(path.join(root, 'lib', 'config.js'), 'utf8'), /defaultTheme: process\.env\.DEFAULT_THEME \|\| 'auto'/);
  assert.match(fs.readFileSync(path.join(root, 'lib', 'static-cache.js'), 'utf8'), /auto/);
});

test('6：高對比與減少透明', () => {
  assert.match(css, /@media \(prefers-contrast: more\)/);
  assert.match(css, /@media \(prefers-reduced-transparency: reduce\)/);
});

test('8／16：偏好設定的主題改用色票、手機設定面板可下滑關閉', () => {
  assert.match(html, /id="settingThemeGroup"/);
  assert.doesNotMatch(html, /id="settingThemeSelect"/);
  assert.match(html, /id="userSettingsGrabber"/);
  assert.match(js, /function setupSettingsSheetSwipe\(/);
});

test('9／10：手機底部分頁列、抽屜分頁顯示文字', () => {
  assert.match(html, /<nav class="mobile-tabbar" id="mobileTabBar"/);
  assert.match(js, /function setupMobileTabBar\(/);
  assert.match(css, /--tabbar-h/);
});

test('11：放大鏡在所有寬度都是全文搜尋', () => {
  assert.match(js, /const label = '全文搜尋';/);
});

test('12：iPad 直向側欄預設收起並記住', () => {
  assert.match(js, /TABLET_SIDEBAR_KEY = 'mdWebview-tablet-sidebar'/);
  assert.match(js, /function isTabletPortrait\(/);
});

test('13：介面 emoji 換成線條圖示', () => {
  assert.match(js, /const EMOJI_TO_ICON = /);
  assert.match(js, /function swapEmojiIcons\(/);
});

test('15：心智圖桌機工具列把次要選項收進 ⋯', () => {
  assert.match(mm, /id="mmVert"[^>]*>|class="[^"]*mm-fold-desk[^"]*" id="mmVert"/);
  assert.match(css, /\.mm-bar:not\(\.is-more\) \.mm-fold-desk \{ display: none; \}/);
});

test('17：快捷鍵列表（? 鍵與選單項目）', () => {
  assert.match(js, /function openShortcutsHelp\(/);
  assert.match(html, /id="userMenuShortcutsBtn"/);
});
