/**
 * @file tests/test-outline-ux-batch3.test.js
 *
 * 三種大綱閱讀審計（2026-12-02）第三批，與同日回報的心智圖錯誤：
 *   1. 心智圖每部書記住層數、展開、縮放（本機），「重設」清掉。
 *   2. 第一次打開的三步說明卡，之後在工具列「?」；說明三種看法的關係（側欄說明也有）。
 *   3. 地標列換篇時先說「本篇從 X 講到 Y」，捲到下一科換回路徑。
 *   4. 書籤與歷程記「讀到哪一科／哪一節」（只在本機）。
 *   5. 回報：開過科判心智圖，再到只有大綱的文章開心智圖，下方還留著上一部的「丑五 結／閱讀此科」；
 *      心智圖開著時換篇，圖過時。修法：沒有選取也收起動作列；換篇後資料不同就關掉。
 */
const { test, describe } = require('node:test');
const { readFrontendSrc } = require('./helpers/frontend-src');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const KS = require('../kepan-sidebar.js');

const ROOT = path.resolve(__dirname, '..');
const read = f => fs.readFileSync(path.join(ROOT, f), 'utf8');
const CSS = read('style.css'), SIDE = read('kepan-sidebar.js'), MM = read('kepan-mindmap.js'), APP = readFrontendSrc();

describe('大綱閱讀審計第三批', () => {
  test('心智圖每部書的檢視：讀回時檢查 id 範圍、最多 40 部、關閉與離開頁面時記', () => {
    assert.match(MM, /const BOOKS = 'mdw-mindmap-books-v1', BOOKS_MAX = 40/);
    assert.match(MM, /id >= 0 && id < M\.N\.length/);
    assert.match(MM, /M\.on = false;\n    rememberBook\(\);/);
    assert.match(MM, /addEventListener\('pagehide', \(\) => \{ if \(M\.on\) rememberBook\(\); \}\)/);
    assert.match(MM, /id="mmReset"/);
    assert.match(MM, /\$\('mmReset'\)\.addEventListener\('click', \(\) => \{\n      forgetBook\(\);/);
  });

  test('說明卡：只自動出現一次、? 再叫出、Esc 先收說明卡、手機收進 ⋯', () => {
    assert.match(MM, /const INTRO = 'mdw-mindmap-intro-v1'/);
    assert.match(MM, /maybeIntro\(\);\n  \}/);
    assert.match(MM, /class="mm-btn mm-help-btn mm-fold-phone" id="mmHelpBtn"/);
    assert.match(MM, /function escape\(\) \{\n    if \(!\$\('mmIntro'\)\.hidden\) \{ showIntro\(false\); \$\('mmHelpBtn'\)\.focus\(\); return; \}/);
    assert.match(MM, /三種看法，同一份大綱/);
    assert.match(SIDE, /三種看法，同一份科判/);
    assert.match(CSS, /\.mm-intro \{/);
    assert.match(CSS, /\.mm-intro-on \.mm-act \{ visibility: hidden; \}/);
  });

  test('fileSpan：一篇的第一科、最後一科、科數', () => {
    const N = [null, { f: 0 }, { f: 0 }, { f: 1 }, { f: 1 }, { f: 1 }, { f: 2 }];
    assert.deepEqual(KS.fileSpan(N, 1), { first: 3, last: 5, count: 3 });
    assert.equal(KS.fileSpan(N, 9), null);
  });

  test('地標列換篇提示以目前打開的檔為準', () => {
    assert.match(SIDE, /const f = S\.fileIndex;/);
    assert.match(SIDE, /本篇從 \$\{name\(span\.first\)\} 講到/);
    assert.match(SIDE, /S\.barFile = -2; S\.intro = 0;/, '換書時重來');
  });

  test('書籤與歷程記讀到哪裡（本機），同步回來同一位置時沿用', () => {
    assert.match(APP, /function readingSectionLabel\(\)/);
    assert.match(APP, /讀到 \$\{escHtml\(b\.where\)\}/);
    assert.match(APP, /const keepWhere = /);
    assert.match(APP, /\$\{item\.where \|\| ''\}/, '書籤搜尋也找科名');
  });

  test('回報修正：沒有選取也收起動作列；showAct 遇到不在這份資料的 id 不出錯', () => {
    assert.match(MM, /showAct\(M\.sel\);\n    if \(M\.sel\) center\(M\.sel, mem \? mem\.z : 1\); else fit\(\);/);
    assert.match(MM, /if \(!id \|\| !n\) \{ box\.hidden = !M\.selMode; return; \}/);   // 選字模式（2026-12-02）時動作列留著
  });

  test('回報修正：心智圖開著時換篇，資料不同就關掉', () => {
    assert.match(MM, /function checkStale\(\)/);
    assert.match(MM, /mdw:outline-ready', \(\) => \{ openFromUrl\('outline'\); checkStale\(\); \}/);
    assert.match(MM, /mdw:kepan-ready', \(\) => \{ openFromUrl\('kepan'\); checkStale\(\); \}/);
  });
});
