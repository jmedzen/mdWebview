/**
 * 心智圖解釋欄的字型、字級、行距、對齊跟著主畫面閱讀設定（2026-12-18 使用者回報：解釋欄字體大小與字型固定不變）。
 */
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const CSS = fs.readFileSync(path.join(__dirname, '..', 'style.css'), 'utf8');
const rule = sel => {
  const i = CSS.indexOf(sel + ' {');
  assert.ok(i >= 0, sel);
  return CSS.slice(i, CSS.indexOf('}', i));
};

test('解釋欄本文用 --cjk-serif、--content-font-size、--content-line-height、--content-text-align', () => {
  const r = rule('.mm-xp-body');
  assert.match(r, /font-family: var\(--cjk-serif\)/);
  assert.match(r, /font-size: calc\(var\(--content-font-size, 16px\) \* 1\.0625\)/);
  assert.match(r, /line-height: var\(--content-line-height, 1\.9\)/);
  assert.match(r, /text-align: var\(--content-text-align, start\)/);
  assert.doesNotMatch(r, /font: 17px/);
});

test('手機抽屜也跟著字級', () => {
  assert.match(rule('.mm-xp.is-sheet .mm-xp-body'), /font-size: var\(--content-font-size, 16px\)/);
});
