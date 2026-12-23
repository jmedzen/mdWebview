/**
 * @file tests/test-learner-ux-batch1.test.js
 *
 * 學習者 UI/UX 報告（2026-12-20）第一批小修：
 *   第 4 項：前一科／後一科膠囊捲動時淡出、停下來再出現，邊線陰影加深，觸控按鈕 44px；
 *   第 10 項：手機地標列路徑連結與「⋯ 上 N 層」點擊區約 44px；
 *   第 11 項：心智圖第一次的說明卡在桌機貼左下、手機最多半個畫面高；
 *   第 12 項：右上角選單「主題」標籤不被色票擠成直排。
 */
const { test, describe } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');

const ROOT = path.join(__dirname, '..');
const JS = fs.readFileSync(path.join(ROOT, 'kepan-sidebar.js'), 'utf8');
const CSS = fs.readFileSync(path.join(ROOT, 'style.css'), 'utf8');
const SECTION = CSS.slice(CSS.indexOf('學習者 UX 第一批'));

describe('第 4 項：前一科／後一科膠囊', () => {
  test('捲動時加上 is-quiet，停下 NAV_QUIET_MS 後拿掉；膠囊裡有焦點時不淡出', () => {
    assert.match(JS, /const NAV_QUIET_MS = \d+;/);
    assert.match(JS, /nav\.classList\.add\('is-quiet'\)/);
    assert.match(JS, /setTimeout\(\(\) => \{[\s\S]{0,300}nav\.classList\.remove\('is-quiet'\);\s*\}, NAV_QUIET_MS\)/);
    assert.match(JS, /nav\.contains\(document\.activeElement\)/);
    assert.match(JS, /addEventListener\('focusin'/);
  });
  test('is-quiet 隱藏且不可點；減少動態時不做轉場', () => {
    assert.match(SECTION, /\.kepan-nav\.is-quiet \{[^}]*opacity: 0;[^}]*pointer-events: none;/);
    assert.match(SECTION, /prefers-reduced-motion: reduce\) \{ \.kepan-nav \{ transition: none; \}/);
  });
  test('觸控時按鈕至少 44px 高', () => {
    assert.match(SECTION, /@media \(pointer: coarse\) \{[\s\S]*?\.kepan-nav-btn \{ min-height: 44px; \}/);
  });
});

describe('第 10 項：地標列路徑的點擊區', () => {
  test('路徑容器上下墊 10px（不被 overflow 裁掉），::after 各擴 10px', () => {
    assert.match(SECTION, /\.kepan-path \{ padding: 10px 0;/);
    assert.match(SECTION, /\.kepan-path a::after, \.kepan-path-more::after \{ content: ''; position: absolute; inset: -10px -2px; \}/);
  });
});

describe('第 11 項：心智圖說明卡', () => {
  test('桌機貼左下、不置中；手機最多半高', () => {
    assert.match(SECTION, /@media \(min-width: 900px\) \{\s*\.mm-intro \{ left: 16px; transform: none;/);
    assert.match(SECTION, /@media \(max-width: 899px\) \{\s*\.mm-intro \{ max-height: 50%; \}/);
  });
});

describe('第 12 項：選單「主題」標籤', () => {
  test('標籤不縮、不換行；色票欄寬可縮到 44px', () => {
    assert.match(CSS, /\.user-menu-label \{[^}]*flex-shrink: 0;[^}]*white-space: nowrap;/);
    assert.match(CSS, /grid-template-columns: repeat\(5, minmax\(44px, 54px\)\);/);
  });
});
