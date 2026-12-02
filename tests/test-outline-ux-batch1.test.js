/**
 * @file tests/test-outline-ux-batch1.test.js
 *
 * 三種大綱閱讀審計（2026-12-02）第一批：
 *   1. 心智圖主按鈕「閱讀此科」字色：.mm button { color: inherit } 的權重比 .mm-pri 高，字色要寫成 .mm .mm-pri。
 *   2. 科判樹可以用鍵盤操作：整棵樹一個 Tab 停點、↑↓←→ Home End、Enter／空白鍵前往；＋／− 鈕不再是 Tab 停點。
 *   3. 大綱心智圖直排折疊成三行時，寬度要加回內距與線，第三行不被切半。
 *   4. 觸控目標：＋／− 撐滿 44 高的列；地標列路徑、心智圖鈕、大綱分頁心智圖鈕至少 24／28 高。
 */
const { test, describe } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const ROOT = path.resolve(__dirname, '..');
const CSS = fs.readFileSync(path.join(ROOT, 'style.css'), 'utf8');
const SIDE = fs.readFileSync(path.join(ROOT, 'kepan-sidebar.js'), 'utf8');

describe('大綱閱讀審計第一批', () => {
  test('主按鈕字色不被 .mm button 蓋掉', () => {
    assert.match(CSS, /\.mm button, \.mm input \{ font: inherit; color: inherit; \}/);
    assert.match(CSS, /\.mm \.mm-pri \{ background: var\(--accent\); color: var\(--bg-primary\);/);
    assert.doesNotMatch(CSS, /\n\.mm-pri \{ background/, '不能只寫 .mm-pri（權重不夠）');
  });

  test('科判樹：roving tabindex 與樹狀鍵盤', () => {
    assert.match(SIDE, /role="treeitem" tabindex="\$\{id === tabId \? 0 : -1\}"/);
    assert.match(SIDE, /aria-setsize="\$\{sib\.length\}" aria-posinset=/);
    assert.match(SIDE, /class="kepan-toggle" data-toggle tabindex="-1"/, '＋／− 不是 Tab 停點');
    for (const k of ['ArrowDown', 'ArrowUp', 'Home', 'End', 'ArrowRight', 'ArrowLeft', 'Enter']) {
      assert.ok(SIDE.includes(`case '${k}'`), `treeKey 要處理 ${k}`);
    }
    assert.match(SIDE, /\$\('kepanTree'\)\.addEventListener\('keydown', treeKey\)/);
    assert.match(SIDE, /if \(hadFocus && S\.focusId != null\)/, '重畫後焦點還給同一科');
    assert.match(CSS, /\.kepan-row:focus-visible \{ outline: 2px solid var\(--accent\)/);
  });

  test('直排折疊三行：寬度含內距與線', () => {
    assert.match(CSS, /\.mm-vert \.mm-leaf\.is-folded \.mm-sut \{[^}]*max-width: calc\(3 \* 1\.6em \+ 10px\)/);
    assert.match(CSS, /\.mm-vert \.mm-sut \{ border-left: 0; border-right: 2px solid [^;]+; padding: 8px 8px 0 0; \}/,
      '右側 2px 線＋8px 內距＝10px，改了這裡要一起改 max-width');
  });

  test('觸控目標', () => {
    assert.match(CSS, /@media \(pointer: coarse\) \{\n  \.kepan-toggle::after \{ inset: -13px -6px -13px -16px; \}/);
    assert.match(CSS, /\.kepan-path a \{[^}]*min-height: 24px;/);
    assert.match(CSS, /\.kepan-path-more \{[^}]*min-height: 24px;/);
    assert.match(CSS, /\.kepan-mm-btn \{\n[^}]*min-height: 28px;/);
    assert.match(CSS, /\.toc-mm-btn \{ color: var\(--text-normal\); min-height: 28px; \}/);
  });
});
