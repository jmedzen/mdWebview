'use strict';
// 辭典側欄 UX 檢查（20 條原則）：鍵盤可達、觸控 44、字級階梯、線條圖示、骨架、黏住的操作列、小辭典只顯示一條。
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');

const ROOT = path.resolve(__dirname, '..');
const app = fs.readFileSync(path.join(ROOT, 'app.js'), 'utf8');
const html = fs.readFileSync(path.join(ROOT, 'index.html'), 'utf8');
const css = fs.readFileSync(path.join(ROOT, 'style.css'), 'utf8');

function dictSection() {
  const a = css.indexOf('/* ── §35 Dictionary Sidebar');
  const b = css.indexOf('/* ── Dictionary entry prev/next navigation');
  assert.ok(a > 0 && b > a);
  return css.slice(a, b);
}

test('查詢結果與分組標題是按鈕（可 Tab、可按 Enter），分組標題有 aria-expanded', () => {
  assert.match(app, /<button type="button" class="dict-result-item"/);
  assert.match(app, /<button type="button" class="dict-result-file" aria-expanded="true">/);
  assert.doesNotMatch(app, /<div class="dict-result-item"/);
  assert.match(app, /fileHeader\.setAttribute\('aria-expanded'/);
});

test('搜尋框 ↓ 進到結果、清單內 ↑↓ 移動', () => {
  assert.match(app, /e\.key === 'ArrowDown' && !e\.isComposing/);
  assert.match(app, /function dictKeyNavItems\(\)/);
});

test('辭典面板不再用 emoji 圖示', () => {
  const a = html.indexOf('<aside class="dict-sidebar');
  const panel = html.slice(a, html.indexOf('</aside>', a));
  assert.doesNotMatch(panel, /[📖⚠️🔍⏳✕]/u);
  assert.doesNotMatch(app, /dict-placeholder"><span>[📖⚠️🔍⏳]/u);
});

test('字級只用 12／14／16 階梯，不再有 N/13 的零碎字級', () => {
  assert.doesNotMatch(dictSection(), /\/ 13\)/);
});

test('觸控裝置點擊尺寸 44', () => {
  assert.match(dictSection(), /@media \(pointer: coarse\) \{\s*\.dict-sidebar \{ --dict-hit: 44px; \}/);
});

test('釋義操作列黏在底部；載入中用骨架', () => {
  assert.match(dictSection(), /\.dict-entry-actions \{[^}]*position: sticky;[^}]*bottom: 0;/);
  assert.match(app, /body\.innerHTML = DICT_ENTRY_SKELETON;/);
});

test('小辭典整部回傳時只留下這一條', () => {
  assert.match(app, /function trimDictEntryToHeadword\(root, focus\)/);
  assert.match(app, /fillDictEntryBody\(bodyEl, html, opts\.highlight, \{ line: it\.line, hw: it\.hw \}\)/);
});

test('方案 A：上方一列＝搜尋框＋辭典選擇（篩選鈕）＋關閉；模式是分段按鈕', () => {
  const a = html.indexOf('<div class="dict-sidebar-header">');
  const head = html.slice(a, html.indexOf('<div class="dict-tabs"', a));
  for (const id of ['dictSearchInput', 'dictFileListToggle', 'dictSidebarClose']) assert.match(head, new RegExp(`id="${id}"`));
  assert.match(html, /<div class="dict-tabs" id="dictTabs" role="group" aria-label="查詢模式">/);
  assert.match(app, /t\.setAttribute\('aria-pressed', String\(t === tab\)\)/);
  // 看釋義時收起最近查過；手機再收起模式
  assert.match(dictSection(), /\.dict-sidebar\.dict-showing-entry \.dict-history \{\s*display: none;/);
});

test('字放大時底部操作列改兩列，不會被擠出面板', () => {
  assert.match(dictSection(), /container: dict-entry \/ inline-size;/);
  assert.match(dictSection(), /@container dict-entry \(width < calc\(15\.5em \+ 24px\)\) \{[^}]*flex-wrap: wrap;/);
  assert.match(dictSection(), /\.dict-entry-btn \{[^}]*min-width: 0;/);
});
