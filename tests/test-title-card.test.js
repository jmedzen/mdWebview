/**
 * @file tests/test-title-card.test.js
 * 標題列的經名與本篇小卡（title-card.js，2026-12-22 方案 B）。
 * 純函式直接測；其餘檢查程式接線與樣式（實際畫面要在瀏覽器看）。
 */
'use strict';
const { test, describe } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const { splitTitle, folderLevels, fitMiddle } = require('../title-card.js');

const ROOT = path.resolve(__dirname, '..');
const read = (f) => fs.readFileSync(path.join(ROOT, f), 'utf8');
const src = read('title-card.js');
const app = read('app.js');
const css = read('style.css');
const html = read('index.html');

describe('經名拆成前段與後段', () => {
  const cases = [
    ['金剛般若波羅蜜經', '金剛般若波羅蜜經', ''],
    ['大聖妙吉祥菩薩最勝威德祕密八字陀羅尼修行念誦儀軌次第法', '大聖妙吉祥菩薩最勝威德祕密八字陀羅尼修行念誦', '儀軌次第法'],
    ['華嚴綱要(第1卷-第44卷)', '華嚴綱要', '(第1卷-第44卷)'],
    ['T185a妙老答疑--卷15', 'T185a妙老答疑', '--卷15'],
    ['大般若波羅蜜多經卷第五百七十七', '大般若波羅蜜多經', '卷第五百七十七'],
    ['長老-維摩詰散講-觀眾生品07_紐西蘭慈明寺', '長老-維摩詰散講-觀眾生品', '07_紐西蘭慈明寺']
  ];
  for (const [title, head, tail] of cases) {
    test(title, () => assert.deepEqual(splitTitle(title), { head, tail }));
  }

  test('前段加後段一定等於原字串，前段不會是空的，罕見字不拆成半個', () => {
    for (const t of ['', '經', '第一卷第二卷第三卷第四卷第五卷', '卷一二三四五六七八九十', '𮜒𡱁𠂕𧓹𤟷𠂕𮜒𡱁𠂕𧓹', ...cases.map(c => c[0])]) {
      const { head, tail } = splitTitle(t);
      assert.equal(head + tail, t);
      assert.ok(!t || head.length > 0, `${t} 的前段是空的`);
      assert.ok(Array.from(tail).length <= 12);
      assert.ok(!/^[\udc00-\udfff]/.test(tail));
    }
  });
});

test('手機兩行經名：放得下就全寫，放不下省略中間並保留卷次', () => {
  const fits = (n) => (s) => Array.from(s).length <= n;
  assert.equal(fitMiddle('金剛般若波羅蜜經', fits(16)), '金剛般若波羅蜜經');
  assert.equal(fitMiddle('大聖妙吉祥菩薩最勝威德祕密八字陀羅尼修行念誦儀軌次第法', fits(16)), '大聖妙吉祥菩薩最勝威…儀軌次第法');
  assert.equal(fitMiddle('長老-維摩詰散講-觀眾生品07_紐西蘭慈明寺', fits(16)), '長老-維摩詰…07_紐西蘭慈明寺');
  // 再窄也至少留第一個字與卷次，不會卡住
  assert.equal(fitMiddle('華嚴綱要(第1卷-第44卷)', fits(3)), '華…(第1卷-第44卷)');
});

test('每一層目錄都有自己的路徑；根目錄的檔案沒有目錄；辭典去掉 dict: 前綴', () => {
  assert.deepEqual(folderLevels('10-玅境長老/瑜伽師地論本地分/卷分QA/T185a.md'), [
    { name: '10-玅境長老', path: '10-玅境長老' },
    { name: '瑜伽師地論本地分', path: '10-玅境長老/瑜伽師地論本地分' },
    { name: '卷分QA', path: '10-玅境長老/瑜伽師地論本地分/卷分QA' }
  ]);
  assert.deepEqual(folderLevels('使用說明.md'), []);
  assert.deepEqual(folderLevels('dict:丁福保/般若.md'), [{ name: '丁福保', path: '丁福保' }]);
});

describe('接線', () => {
  test('小卡是對話框，由 app.js 的對話框管理（焦點、Tab）一起看著', () => {
    assert.match(html, /id="titleCardOverlay" hidden>\s*<div class="title-card" id="titleCard" role="dialog" aria-modal="true" aria-labelledby="titleCardName" tabindex="-1">/);
    assert.match(app, /const MODAL_IDS = \[[^\]]*'titleCardOverlay'\]/);
    assert.match(src, /id="titleCardName"/);
  });

  test('Esc 只關小卡：先看 defaultPrevented 與輸入法選字，關了就 preventDefault', () => {
    const i = src.indexOf("e.key !== 'Escape'");
    assert.ok(i > 0);
    const part = src.slice(i - 60, i + 200);
    assert.match(part, /e\.defaultPrevented \|\| e\.isComposing \|\| e\.keyCode === 229/);
    assert.match(part, /e\.preventDefault\(\);\s*closeTitleCard\(\);/);
  });

  test('換頁、回首頁時小卡收起，「只搜本頁」照舊歸位', () => {
    assert.match(src, /if \(rt\.open && filePath !== rt\.path\) closeTitleCard\(/);
    assert.match(src, /onActiveFileChange\(!!filePath\)/);
    assert.match(app, /onActiveFileChange: syncSearchScopeForFile/);
    assert.match(app, /function syncSearchScopeForFile\(hasFile\)[\s\S]{0,300}state\.searchScopeBeforeThisPage = '';[\s\S]{0,60}syncSearchThisPageBtn\(hasFile\)/);
  });

  test('上下篇與卷終頁尾用同一個目標', () => {
    assert.match(read('reader-footer.js'), /total: sib\.files\.length, index: sib\.i, prev, next/);
    assert.match(app, /readerFooterModel: \(\.\.\.a\) => readerFooterMod\(\)\.readerFooterModel\(\.\.\.a\)/);
  });

  test('經名、目錄、路徑寫進 HTML 前都跳脫', () => {
    for (const m of src.matchAll(/\$\{(rt\.title|rt\.tag|d\.name|d\.path|path|head|tail|t\.title|baseName\(path\))\}/g)) {
      const line = src.slice(src.lastIndexOf('\n', m.index), src.indexOf('\n', m.index));
      assert.match(line, /setAttribute\('aria-label'/, `沒有 escHtml：${line.trim()}`);
    }
  });

  test('進度只設在標題列與小卡，不設在 <html>（避免整篇重算樣式）', () => {
    assert.doesNotMatch(src, /documentElement\.style\.setProperty/);
  });
});

describe('樣式', () => {
  test('桌機兩行、手機（≤600）經名兩行，觸控高度 44px', () => {
    assert.match(css, /\.header-active-file\.is-doc \{[^}]*height: 44px;[^}]*max-width: none;/);
    assert.match(css, /@media \(max-width: 600px\) \{[\s\S]{0,400}\.header-active-file\.is-doc \{ flex: 1 1 0;/);
    assert.match(css, /\.title-card \.tc-close \{[^}]*width: 44px; height: 44px;/);
  });
  test('手機小卡貼底、不超過畫面高，並讓開底部安全區', () => {
    assert.match(css, /bottom: 0; width: 100%; max-height: calc\(88dvh/);
    assert.match(css, /calc\(14px \+ env\(safe-area-inset-bottom, 0px\)\)/);
  });
  test('舊的「點膠囊開大綱」樣式不留', () => {
    assert.doesNotMatch(css + app, /is-toc-trigger|openTocFromPill/);
  });
});
