// 後台預先生成：「不預先生成的經論」清單（settings.tts.pregenExclude）的畫面接線
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const { readFrontendSrc } = require('./helpers/frontend-src');

const ROOT = path.resolve(__dirname, '..');
const html = fs.readFileSync(path.join(ROOT, 'index.html'), 'utf8');
const app = readFrontendSrc();
const css = fs.readFileSync(path.join(ROOT, 'style.css'), 'utf8');

test('預先生成卡片裡有搜尋框、加入按鈕、搜尋結果與排除清單', () => {
  const card = html.slice(html.indexOf('id="adminTtsJobsCard"'), html.indexOf('id="adminTtsJobs"'));
  for (const id of ['adminTtsExclude', 'adminTtsExcludeInput', 'adminTtsExcludeAddBtn', 'adminTtsExcludeResults', 'adminTtsExcludeChips', 'adminTtsExcludeCount']) {
    assert.ok(card.includes(`id="${id}"`), id);
  }
  // 後台表單的「未儲存」偵測不要被這些控制項觸發（它們各自即時存檔）
  assert.match(card, /id="adminTtsExcludeInput" data-no-dirty/);
  assert.match(card, /id="adminTtsExcludeAddBtn" data-no-dirty/);
});

test('加入、移除都只送 pregenExclude 給後台設定 API，並在估算表顯示已排除幾部', () => {
  assert.match(app, /body: \{ settings: \{ pregenExclude: list \} \}/);
  assert.match(app, /function renderTtsExclude\(\)/);
  assert.match(app, /renderTtsExclude\(\);\n  \}/, 'renderTtsAdmin 結尾重畫排除清單');
  assert.match(app, /e\.excludedFiles \? `（已排除 \$\{e\.excludedFiles\} 部不預先生成的經）`/);
  assert.match(app, /aria-label="\$\{escHtml\(`移除「\$\{l\.name\}」，恢復預先生成`\)\}"/, '移除鈕有可讀的名稱');
});

test('搜尋結果與移除鈕有足夠的點擊範圍，窄畫面每筆佔滿一列', () => {
  assert.match(css, /\.admin-shell \.tts-ex-pick \{[^}]*min-height: 44px/);
  assert.match(css, /\.admin-shell \.tts-ex-remove \{[^}]*width: 32px; height: 32px/);
  assert.match(css, /@media \(max-width: 480px\) \{\n  \.admin-shell \.tts-ex-item \{ width: 100%; \}/);
});
