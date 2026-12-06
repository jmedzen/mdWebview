/**
 * @file tests/test-menus-larger.test.js
 *
 * 2026-12 使用者要求：右上角「使用者選單」與「朗讀（讀誦）選單」畫面放大。
 * 鎖定：選單寬 360、字 16／17（跟著介面字級 --ui-font-scale）、項目高 ≥ 48／52、
 * 字級按鈕 48×40；次要文字不小於 14px。
 */
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const CSS = fs.readFileSync(path.join(__dirname, '..', 'style.css'), 'utf8');
const rule = (sel) => {
  const re = new RegExp(`(^|\\n)${sel.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')} \\{([^}]*)\\}`);
  const m = CSS.match(re);
  assert.ok(m, `找不到 ${sel}`);
  return m[2];
};

test('使用者選單：寬 360、字 16，跟著介面字級縮放', () => {
  const r = rule('.user-menu-panel');
  assert.match(r, /width: min\(calc\(360px \* var\(--ui-font-scale, 1\)\), calc\(100vw - 16px\)\);/);
  assert.match(r, /font-size: calc\(16px \* var\(--ui-font-scale, 1\)\);/);
});

test('使用者選單：項目至少 48 高、字級按鈕 48×40、次要文字 14px', () => {
  assert.match(rule('.user-menu-item'), /min-height: 48px;/);
  const f = rule('.user-menu-font-btn');
  assert.match(f, /min-width: 48px;/);
  assert.match(f, /height: 40px;/);
  for (const sel of ['.user-menu-item small', '.user-menu-sub', '.user-menu-theme-name', '.user-menu-count']) {
    assert.match(rule(sel), /font-size: calc\(14px \* var\(--ui-font-scale, 1\)\);/, sel);
  }
});

test('朗讀選單：寬 360、字 17 跟著介面字級、每項至少 52 高', () => {
  const r = rule('.tts-menu');
  assert.match(r, /width: min\(calc\(360px \* var\(--ui-font-scale, 1\)\), calc\(100vw - 16px\)\);/);
  assert.match(r, /font-size: calc\(17px \* var\(--ui-font-scale, 1\)\);/);
  assert.match(rule('.tts-menu-item'), /min-height: 52px;/);
});
