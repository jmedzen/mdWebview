/**
 * @file tests/test-outline-ux-batch2.test.js
 *
 * 三種大綱閱讀審計（2026-12-02）第二批：
 *   1. 側欄單擊＝閱讀＋展開（使用者 D2），目錄（大綱分頁）同樣單擊就展開。
 *   2. 「文字大綱」改名：科判心智圖叫「科判列表」，大綱心智圖叫「大綱列表」（使用者 D3）。
 *   3. 搜尋也找品名（篇名），列在科名結果前面。
 *   4. 地標列位置改寫「第 N／M 科」，不再是百分比。
 *   5. 前後科按鈕標出「子科・」「上層・」。
 *   6. 手機心智圖工具列收進「⋯」；科判列可朗讀此科。
 */
const { test, describe } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const KS = require('../kepan-sidebar.js');

const ROOT = path.resolve(__dirname, '..');
const read = f => fs.readFileSync(path.join(ROOT, f), 'utf8');
const CSS = read('style.css'), SIDE = read('kepan-sidebar.js'), MM = read('kepan-mindmap.js'), APP = require('./helpers/frontend-src').readFrontendSrc();

// 小樹：1 根 → 2、5；2 → 3、4；每篇第一科：篇0=1、篇1=4、篇2=5
const N = [null,
  { m: '甲一', t: '序分', p: 0, k: [2, 5], f: 0 },
  { m: '乙一', t: '證信序', p: 1, k: [3, 4], f: 0 },
  { m: '丙一', t: '如是', p: 2, k: [], f: 0 },
  { m: '丙二', t: '我聞', p: 2, k: [], f: 1 },
  { m: '乙二', t: '發起序', p: 1, k: [], f: 2 },
];
const payload = { files: ['01序品.md', '03譬喻品.md', '04信解品.md'] };

describe('大綱閱讀審計第二批', () => {
  test('posLabel：第 N／M 科，千分位', () => {
    assert.equal(KS.posLabel(24, 1804), '第 24／1,804 科');
    assert.equal(KS.posLabel(1, 5), '第 1／5 科');
  });

  test('searchFiles：品名找篇，回傳該篇第一科', () => {
    assert.deepEqual(KS.searchFiles(payload, N, '譬喻'), [{ f: 1, id: 4, name: '03譬喻品.md' }]);
    assert.deepEqual(KS.searchFiles(payload, N, '品').map(h => h.id), [1, 4, 5]);
    assert.deepEqual(KS.searchFiles(payload, N, '譬喻 信解'), [], '多個關鍵字要全中');
    assert.deepEqual(KS.searchFiles({ files: ['a.md'] }, N, 'a'), [], '只有一篇不必搜篇名');
    assert.deepEqual(KS.searchFiles(payload, N, '  '), []);
  });

  test('navRel：上層／子科／同層', () => {
    assert.equal(KS.navRel(N, 2, 3), '子科');
    assert.equal(KS.navRel(N, 3, 2), '上層');
    assert.equal(KS.navRel(N, 3, 4), '');
    assert.equal(KS.navRel(N, 3, 0), '');
  });

  test('前後科：關係另放小標，名字本身不變', () => {
    assert.match(SIDE, /tag\.className = 'kepan-nav-rel'/);
    assert.match(CSS, /\.kepan-nav-rel \{/);
    assert.match(SIDE, /navRel\(N, id, t\.next\)/);
  });

  test('地標列不再寫百分比', () => {
    assert.match(SIDE, /<span class="kepan-pos">\$\{posLabel\(id, N\.length - 1\)\}<\/span>/);
  });

  test('改名：科判列表／大綱列表，不再叫文字大綱', () => {
    assert.doesNotMatch(MM.replace(/前叫「文字大綱」/, ''), /文字大綱/);
    assert.match(MM, /科判列表/);
    assert.match(MM, /大綱列表/);
    assert.match(MM, /\$\('mmOutline'\)\.textContent = w\.list/);
  });

  test('心智圖搜尋也找篇名', () => {
    assert.match(MM, /searchFiles\(/);
  });

  test('目錄單擊：收起的先展開再前往', () => {
    assert.ok((APP.match(/chevron\.click\(\)/g) || []).length >= 2, '一般目錄與虛擬目錄兩處');
  });

  test('手機心智圖工具列：次要按鈕收進「⋯」', () => {
    assert.match(MM, /id="mmMoreBtn"|mmMoreBtn/);
    assert.match(CSS, /\.mm-bar:not\(\.is-more\) \.mm-fold-phone\s*\{\s*display: ?none/);
    assert.doesNotMatch(CSS, /\.kepan-mm-btn span \{ display: none; \}/, '手機也顯示「心智圖」字樣');
  });

  test('科判列朗讀鈕：有朗讀才出現，點了朗讀到下一科前', () => {
    assert.match(SIDE, /canSpeak \? `<button type="button" class="kepan-tts-btn" data-speak tabindex="-1"/);
    assert.match(SIDE, /function speak\(id\)/);
    assert.match(CSS, /\.kepan-tts-btn/);
  });

  test('說明改寫：點科名＝閱讀並展開，不再提雙擊', () => {
    assert.match(SIDE, /\['點科名', '跳到那一科閱讀，並展開子科'\]/);
  });
});
