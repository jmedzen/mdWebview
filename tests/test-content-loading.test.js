// 2026-12-01 UX 審查第 6 批：開經文不閃爍（遮罩延遲、舊內容變淡保留、淡入、骨架）。
const { test } = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const path = require('path');

const root = path.join(__dirname, '..');
const js = fs.readFileSync(path.join(root, 'app.js'), 'utf8');
const css = fs.readFileSync(path.join(root, 'style.css'), 'utf8');
const html = fs.readFileSync(path.join(root, 'index.html'), 'utf8');

test('遮罩延遲 150 毫秒、骨架 1 秒後才出現', () => {
  assert.match(js, /const LOADING_DELAY_MS = 150;/);
  assert.match(js, /const SKELETON_DELAY_MS = 1000;/);
  assert.match(js, /function beginContentLoading\(\)/);
  assert.match(js, /function endContentLoading\(\)/);
});

test('openFile 不再直接切換遮罩與閱讀區', () => {
  assert.equal((js.match(/loading\.style\.display = 'flex'/g) || []).length, 1, '只在延遲計時器裡顯示遮罩');
  assert.doesNotMatch(js, /\n\s*loading\.style\.display = 'none';\n\s*wrapper\.style\.display = 'block';/);
  assert.ok((js.match(/endContentLoading\(\);/g) || []).length >= 4);
});

test('舊內容變淡、新內容淡入、骨架樣式，減少動態時不動', () => {
  assert.match(css, /\.content-wrapper\.is-stale\s*\{[^}]*opacity:\s*0\.45/);
  assert.match(css, /\.content-wrapper\.is-entering\s*\{[^}]*animation:\s*mdwContentIn 0\.15s/);
  assert.match(css, /\.content-loading\.over-stale\s*\{[^}]*backdrop-filter:\s*none/);
  assert.match(css, /\.content-loading\.is-slow \.content-skeleton\s*\{/);
  assert.match(css, /@media \(prefers-reduced-motion: reduce\)\s*\{\s*\.content-wrapper\.is-stale/);
  assert.ok(html.includes('class="content-skeleton" aria-hidden="true"'));
});
