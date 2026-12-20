/**
 * @file tests/test-learner-phone-reading.test.js
 * UI/UX 報告第 1 項（2026-12-20）：手機讀講記，讓正文早一點出來。
 *   ① 往下讀時科判地標列收成一行（目前的科＋位置），往上捲、回頁頂或點一下展開；收合時補捲動位置，字不跳。
 *   ② 檔首手寫的「← 前一篇 · 目錄 · 後一篇 →」在手機收起；檔尾那一行照舊交給卷終頁尾。
 *   ③ 頁頂資料夾路徑與日期併成一格。
 */
const { test, describe } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const ROOT = path.join(__dirname, '..');
const read = f => fs.readFileSync(path.join(ROOT, f), 'utf8');
const JS = read('kepan-sidebar.js');
const RF = read('reader-footer.js');
const CSS = read('style.css');
const SEC = CSS.slice(CSS.indexOf('UI/UX 報告第 1 項'));

describe('① 地標列收成一行', () => {
  test('只在窄螢幕；往下捲收、往上捲或頁頂附近展開；點一下展開', () => {
    assert.match(JS, /matchMedia\('\(max-width: 768px\)'\)/);
    assert.match(JS, /if \(top < COMPACT_TOP_PX\) setCompact\(false\);/);
    assert.match(JS, /else if \(dy > 6\) setCompact\(true\);/);
    assert.match(JS, /else if \(dy < -24\) setCompact\(false\);/);
    assert.match(JS, /bar\.addEventListener\('click', e => \{\s*if \(!bar\.classList\.contains\('is-compact'\)\) return;/);
  });
  test('黏在頂端時把高度差補回捲動位置，補的這次不算讀者捲動', () => {
    assert.match(JS, /if \(d && stuck\) \{ compactAt = Date\.now\(\); content\.scrollTop \+= d; \}/);
    assert.match(JS, /Date\.now\(\) - compactAt > COMPACT_LOCK_MS/);
  });
  test('收合時只留目前的科與全論位置', () => {
    assert.match(SEC, /\.kepan-bar\.is-compact \.kepan-landmark > :not\(\.kepan-pos\) \{ display: none; \}/);
    assert.match(SEC, /\.kepan-bar\.is-compact \.kepan-path > a\.is-current \{ display: block;/);
  });
});

describe('② 檔首手寫導覽', () => {
  test('箭頭不影響判讀；檔首前兩段標 doc-manual-nav-head，手機收起', () => {
    assert.match(RF, /function manualNavLabel\(a\)/);
    assert.match(RF, /replace\(\/\[←→‹›«»<>\\s\]\/g, ''\)/);
    assert.match(RF, /kids\.slice\(0, 2\)\) if \(p\.tagName === 'P' && isManualNavPara\(p\)\) p\.classList\.add\('doc-manual-nav-head'\)/);
    assert.match(SEC, /\.markdown-body \.doc-manual-nav-head \{ display: none; \}/);
  });
});

describe('③ 頁頂路徑與日期一格', () => {
  test('600px 以下用 grid，連結／書籤兩顆在右邊跨兩列', () => {
    assert.match(SEC, /\.content-header:has\(> \.file-path-row\.is-doc\) > \.file-path-row \{ display: contents; \}/);
    assert.match(SEC, /\.copy-link-btn \{ grid-column: 2; grid-row: 1 \/ span 2; \}/);
  });
});
