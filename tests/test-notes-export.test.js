/**
 * @file tests/test-notes-export.test.js
 * 筆記篩選與匯出（notes-export.js，2026-12 學習增強方案第 4 項：在既有筆記側欄與匯出上加強）。
 * 測純函式（篩選、科判路徑、==螢光== 轉 <mark>）、buildLibraryMarkdown 的科判分組，
 * 以及接線：側欄與書籤清單用同一個篩選、匯出走原本的 exportLibraryMarkdown、設定裡的全部匯出不變。
 */
'use strict';
const { test, describe } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');

const NX = require('../notes-export.js');
const K = require('../kepan-sidebar.js');
const HL = require('../highlights.js');

const ROOT = path.resolve(__dirname, '..');
const read = (f) => fs.readFileSync(path.join(ROOT, f), 'utf8');
const src = read('notes-export.js');
const app = read('app.js');
const html = read('index.html');
const css = read('style.css');
const prefs = read('prefs-backup.js');
const panel = read('notes-panel.js');
const hlui = read('highlight-ui.js');

const DAY = 86400000;
const NOW = Date.UTC(2026, 11, 9);

describe('篩選條件', () => {
  test('normalizeFilter 只留合法的值', () => {
    assert.deepEqual(NX.normalizeFilter(null), { colors: [], notesOnly: false, days: 0 });
    assert.deepEqual(NX.normalizeFilter({ colors: ['b', 'x', 'r', 'r'], notesOnly: 1, days: '30' }), { colors: ['r', 'b'], notesOnly: true, days: 30 });
    assert.equal(NX.normalizeFilter({ days: 12 }).days, 0);
  });

  test('四色全選等於沒篩選', () => {
    assert.equal(NX.filterActive({}), false);
    assert.equal(NX.filterActive({ colors: ['r', 'y', 'g', 'b'] }), false);
    assert.equal(NX.filterActive({ colors: ['g'] }), true);
    assert.equal(NX.filterActive({ notesOnly: true }), true);
    assert.equal(NX.filterActive({ days: 7 }), true);
  });

  test('matchesFilter：顏色、有筆記、日期一起看', () => {
    const h = { c: 'y', n: '  ', ts: NOW - 3 * DAY };
    assert.equal(NX.matchesFilter(h, { colors: ['y'] }, NOW), true);
    assert.equal(NX.matchesFilter(h, { colors: ['r', 'g'] }, NOW), false);
    assert.equal(NX.matchesFilter(h, { notesOnly: true }, NOW), false, '只有空白不算筆記');
    assert.equal(NX.matchesFilter(Object.assign({}, h, { n: '觀想' }), { notesOnly: true }, NOW), true);
    assert.equal(NX.matchesFilter(h, { days: 7 }, NOW), true);
    assert.equal(NX.matchesFilter(Object.assign({}, h, { ts: NOW - 40 * DAY }), { days: 30 }, NOW), false);
    // 劃線很舊但筆記是最近寫的：算最近
    assert.equal(NX.matchesFilter({ c: 'r', ts: NOW - 400 * DAY, n: 'x', nAt: NOW - DAY }, { days: 7 }, NOW), true);
    assert.equal(NX.matchesFilter({ c: 'r' }, { days: 7 }, NOW), false, '沒有時間的劃線不算在日期範圍內');
  });

  test('filterKey 與 filterLabel', () => {
    assert.equal(NX.filterKey({ colors: ['b', 'r'], notesOnly: true, days: 7 }), 'rb|1|7');
    const names = { r: '朱', y: '黃', g: '綠', b: '藍' };
    assert.equal(NX.filterLabel({}, names), '');
    assert.equal(NX.filterLabel({ colors: ['r', 'y'], notesOnly: true, days: 30 }, names), '朱、黃・有筆記・30 天內');
    assert.equal(NX.filterLabel({ days: 365 }, names), '一年內');
  });

  test('markToHtml 只把 ==…== 換成 <mark>，跳脫的等號不誤配', () => {
    assert.equal(NX.markToHtml('前 ==色即是空== 後'), '前 <mark>色即是空</mark> 後');
    assert.equal(NX.markToHtml('a \\= b ==x== c'), 'a \\= b <mark>x</mark> c');
    assert.equal(NX.markToHtml('==a\\=b=='), '<mark>a\\=b</mark>');
  });
});

describe('科判路徑', () => {
  const payload = {
    title: '論', files: ['卷一', '卷二'],
    heads: { 0: [[5, 1], [9, 2], [12, 3]], 1: [[3, 4]] },
    nodes: [[0, '甲一', '總標', 0, 0, 5], [1, '乙一', '釋名', 0, 0, 9], [2, '丙一', '別解', 0, 0, 12], [3, '丁一', '結', 0, 1, 3]],
  };

  test('依行號找到所在的科，從上到下串起來', () => {
    assert.equal(NX.kepanPathOf(K, payload, '卷一', 10), '甲一 總標 › 乙一 釋名');
    assert.equal(NX.kepanPathOf(K, payload, '卷一', 20), '甲一 總標 › 乙一 釋名 › 丙一 別解');
  });

  test('層數多時只列最後幾層，前面用「…」', () => {
    assert.equal(NX.kepanPathOf(K, payload, '卷二', 8), '… › 乙一 釋名 › 丙一 別解 › 丁一 結');
    assert.equal(NX.kepanPathOf(K, payload, '卷二', 8, 2), '… › 丙一 別解 › 丁一 結');
  });

  test('不在這部科判裡、沒有 payload 時是空字串', () => {
    assert.equal(NX.kepanPathOf(K, payload, '別的', 3), '');
    assert.equal(NX.kepanPathOf(K, null, '卷一', 3), '');
    assert.equal(NX.kepanPathOf(null, payload, '卷一', 3), '');
  });

  test('fileNameOf 去掉資料夾與 .md', () => {
    assert.equal(NX.fileNameOf('論/講記/卷一.md'), '卷一');
  });
});

describe('Markdown 依科判分組', () => {
  const doc = HL.plainTextOfMarkdown('# 卷一\n\n第一段經文在這裡。\n\n## 小標\n\n第二段經文在這裡。\n');
  const highlights = [
    { filePath: 'a/卷一.md', line: 3, off: 0, q: '第一段', c: 'r', n: '記一' },
    { filePath: 'a/卷一.md', line: 7, off: 0, q: '第二段', c: 'y' },
  ];
  const base = { bookmarks: [{ filePath: 'a/卷一.md', fileName: '卷一' }, { filePath: 'b/別篇.md', fileName: '別篇' }], highlights, docs: new Map([['a/卷一.md', doc]]) };

  test('有 kepanOf 時用科判路徑當小標', () => {
    const md = HL.buildLibraryMarkdown(Object.assign({}, base, { kepanOf: (fp, line) => (line < 5 ? '甲一 總標' : '甲一 總標 › 乙一 釋名') }));
    assert.match(md, /### 甲一 總標\n/);
    assert.match(md, /### 甲一 總標 › 乙一 釋名\n/);
    assert.doesNotMatch(md, /### 小標/);
  });

  test('沒有 kepanOf（設定裡的全部匯出）照舊用標題，也列其他書籤', () => {
    const md = HL.buildLibraryMarkdown(base);
    assert.match(md, /### 小標/);
    assert.match(md, /## 其他書籤/);
    assert.match(md, /書籤 2 個・劃線 2 處/);
  });

  test('onlyWithHighlights：不列沒有劃線的書籤，也不報書籤數', () => {
    const md = HL.buildLibraryMarkdown(Object.assign({}, base, { onlyWithHighlights: true, title: '卷一・劃線與筆記' }));
    assert.doesNotMatch(md, /其他書籤|別篇/);
    assert.doesNotMatch(md, /書籤 \d+ 個/);
    assert.match(md, /^# 卷一・劃線與筆記/);
  });
});

describe('接線', () => {
  test('篩選列在本篇筆記側欄與書籤清單各一份，有四色、日期與匯出選單', () => {
    for (const id of ['notesFilterBar', 'libraryNoteBar']) {
      const i = html.indexOf(`id="${id}"`);
      assert.ok(i > 0, `index.html 要有 #${id}`);
      const block = html.slice(i, html.indexOf('</div>', i));
      for (const c of ['r', 'y', 'g', 'b']) assert.ok(block.includes(`data-nx-color="${c}"`), `${id} 少了 ${c} 色`);
      assert.match(block, /data-nx-days/);
      assert.match(block, /aria-haspopup="menu"/);
      for (const a of ['one:md', 'all:md', 'one:print', 'all:print']) assert.ok(block.includes(`data-nx-act="${a}"`), `${id} 少了 ${a}`);
    }
    // 有筆記：書籤清單用 chip；本篇筆記側欄沿用原本的「只看筆記」按鈕
    assert.match(html.slice(html.indexOf('id="libraryNoteBar"')), /data-nx-notes/);
    assert.match(panel, /only\.addEventListener\('click', \(\) => toggleNoteFilterNotes\(\)\)/);
  });

  test('本篇筆記、書籤清單、書籤下的劃線都用同一個篩選', () => {
    assert.match(panel, /all\.filter\(h => noteFilterOk\(h\) && \(!q \|\| highlightMatches\(h, q\)\)\)/);
    assert.match(panel, /\$\{noteFilterKey\(\)\}/, '篩選要進快取鍵，換條件才會重畫');
    assert.match(panel, /some\(h => noteFilterOk\(h\)/);
    assert.match(panel, /\$\('libraryNoteBar'\)/, '寬螢幕時篩選列要跟著書籤搬進側欄');
    assert.match(hlui, /highlightsOf\(filePath\)\.filter\(noteFilterOk\)/);
    assert.doesNotMatch(app + panel, /notesPanel\.onlyNotes|onlyNotes: false/, '舊的 notesPanel.onlyNotes 已由共用篩選取代');
  });

  test('匯出沿用 exportLibraryMarkdown，列印走同一份 Markdown', () => {
    assert.match(src, /return exportLibraryMarkdown\(\{/);
    assert.match(src, /deliver: mode === 'print' \? \(md => printMarkdown\(md, title\)\) : undefined/);
    assert.match(src, /window\.__mdwSanitizeRenderedHtml/, '列印的 HTML 要先過消毒');
    assert.match(src, /K\.payloadFor/, '科判借用科判側欄的快取');
    assert.match(read('kepan-sidebar.js'), /payloadFor: fetchPayload/);
    assert.match(prefs, /if \(typeof o\.prepare === 'function'\)/);
    assert.match(prefs, /if \(typeof o\.deliver === 'function'\)/);
  });

  test('設定「備份與管理」的全部匯出照舊（不帶參數）', () => {
    assert.match(app, /exportLibraryMarkdown\(\)/);
    assert.match(prefs, /const bookmarks = \(o\.bookmarks \|\| state\.bookmarks \|\| \[\]\)\.slice\(\)/);
    assert.match(prefs, /personalExportFileName\(o\.label \|\| \(noteN \? '書籤劃線與筆記' : '書籤與劃線'\), 'md'\)/);
  });

  test('選單：Esc 關選單並回到按鈕，方向鍵移動，輸入法選字時不動作', () => {
    assert.match(src, /e\.key === 'Escape'\) \{ e\.preventDefault\(\); closeMenu\(true\)/);
    assert.match(src, /ArrowDown/);
    assert.match(src, /e\.isComposing \|\| e\.keyCode === 229/);
    assert.match(src, /aria-expanded', 'true'/);
  });

  test('篩選條件記在這台裝置', () => {
    assert.equal(NX.STORAGE, 'mdWebview-notes-filter');
    assert.match(src, /localStorage\.setItem\(STORAGE/);
  });

  test('樣式在 style.css 檔尾自成一段，列印時藏起篩選列', () => {
    const i = css.indexOf('§41 筆記篩選與匯出');
    assert.ok(i > 0 && i > css.indexOf('§40 註腳就地預覽'), '§41 要在檔尾');
    const sec = css.slice(i);
    assert.doesNotMatch(sec, /#[0-9a-fA-F]{3,8}\b(?![\w-]*\s*\{)/, '顏色用變數，不寫死');
    assert.match(sec, /@media print \{ \.nx-bar/);
    assert.match(sec, /@media \(pointer: coarse\)/);
  });
});
