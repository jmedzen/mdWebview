'use strict';
// 觸控裝置的點擊範圍至少 44×44（style.css §T）。實測在 375 手機上逐一量過，
// 這裡鎖住規則本身，避免之後改版把它拿掉或把列高改回去。
const { test } = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const path = require('path');

const css = fs.readFileSync(path.join(__dirname, '..', 'style.css'), 'utf8');
const app = fs.readFileSync(path.join(__dirname, '..', 'app.js'), 'utf8');
const kepan = fs.readFileSync(path.join(__dirname, '..', 'kepan-sidebar.js'), 'utf8');

function coarseBlock() {
  const start = css.indexOf('/* ── §T 觸控點擊範圍');
  assert.ok(start > 0, '找不到 §T 觸控點擊範圍段落');
  const at = css.indexOf('@media (pointer: coarse) {', start);
  assert.ok(at > 0);
  let depth = 0;
  for (let i = css.indexOf('{', at); i < css.length; i++) {
    if (css[i] === '{') depth++;
    else if (css[i] === '}' && --depth === 0) return css.slice(at, i + 1);
  }
  throw new Error('§T 區塊沒有結束');
}

test('標題列按鈕、側欄列、選單項目在觸控裝置上至少 44px', () => {
  const b = coarseBlock();
  assert.match(b, /\.sidebar-toggle,\s*\.header-right \.control-btn \{[^}]*width: 44px;[^}]*height: 44px;/);
  assert.match(b, /\.tree-item-row,\s*\.toc-item-row,\s*\.search-result-file \{ min-height: 44px; \}/);
  for (const sel of ['.user-menu-item', '.modal-close-btn', '.home-chip', '.ov-page', '.back-to-top', '.panel-action-btn']) {
    assert.ok(b.includes(sel), `§T 應包含 ${sel}`);
  }
});

test('連結／加書籤本體就是 44 高（不靠 ::after）', () => {
  const b = coarseBlock();
  assert.match(b, /\.copy-link-btn,\s*\.bookmark-btn \{[^}]*min-height: 44px;[^}]*min-width: 44px;/);
  assert.ok(!b.includes('.bookmark-btn::after'), '加書籤不應再用 ::after 擴大');
});

test('外觀要小巧的目標用透明 ::after 擴大點擊區', () => {
  const b = coarseBlock();
  for (const sel of ['.home-link::after', '.ov-link::after']) {
    assert.ok(b.includes(sel), `§T 應包含 ${sel}`);
  }
});

test('主題色票加上名稱後本身就有 54×54（9 個含「自動」排 5 欄），不再需要透明外框', () => {
  const css = fs.readFileSync(path.join(__dirname, '..', 'style.css'), 'utf8');
  assert.match(css, /\.user-menu-theme \{[^}]*width: 54px;[^}]*min-height: 54px;/);
});

test('虛擬捲動列高與 CSS 一致：觸控時 44', () => {
  assert.match(app, /const TOC_ROW_H = \(window\.matchMedia && window\.matchMedia\('\(pointer: coarse\)'\)\.matches\) \? 44 : 34;/);
  assert.match(kepan, /const ROW_HEIGHT = \(typeof window !== 'undefined' && window\.matchMedia && window\.matchMedia\('\(pointer: coarse\)'\)\.matches\) \? 44 : 28;/);
  const b = coarseBlock();
  assert.match(b, /\.toc-item-row\.virtual \{ min-height: 44px;/);
  assert.match(b, /\.kepan-row \{ min-height: 44px; \}/);
});
