'use strict';
// 字級收斂（UX 檢查第 3 批）：介面小字只用 12 與 14 兩級，不再有 10～15.5 之間的零碎字級；
// 手機上側欄跟經文差一級、輸入框 16px（避免 iOS 聚焦放大）、可點按鈕至少 14。
const { test } = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const path = require('path');

const css = fs.readFileSync(path.join(__dirname, '..', 'style.css'), 'utf8').replace(/\/\*[\s\S]*?\*\//g, '');

test('font-size 不再出現 10、11、11.5、12.5、13、13.5、14.5、15 等零碎字級', () => {
  const bad = [];
  const re = /font-size:\s*(?:calc\()?([\d.]+)px/g;
  let m;
  while ((m = re.exec(css))) {
    const v = parseFloat(m[1]);
    if (v < 16 && v !== 12 && v !== 14) bad.push(`${v}px @${css.slice(0, m.index).split('\n').length}`);
  }
  assert.deepStrictEqual(bad, []);
});

test('側欄字級：桌機 = 經文 × 0.875，次要文字用 --sidebar-small-font-size', () => {
  assert.match(css, /--sidebar-font-size: calc\(min\(var\(--content-font-size, 16px\), 32px\) \* 0\.875\);/);
  assert.match(css, /--sidebar-small-font-size: calc\(var\(--sidebar-font-size\) \* 12 \/ 14\);/);
  assert.ok(!/var\(--sidebar-font-size\) \* 1[012] \/ 13/.test(css), '舊的 /13 比例應已換掉');
});

test('手機：側欄 15、次要 14、輸入框 16、可點按鈕 14', () => {
  const at = css.indexOf('html {\n    --sidebar-font-size: calc(min(var(--content-font-size, 16px), 32px) * 0.9375);');
  assert.ok(at > 0, '找不到手機側欄字級');
  const block = css.slice(at - 40, at + 900);
  assert.match(block, /--sidebar-small-font-size: 14px;/);
  assert.match(block, /select,\s*textarea \{ font-size: 16px !important; \}/);
  assert.match(block, /body \.segment-btn,[\s\S]*?\{ font-size: 14px; \}/);
});
