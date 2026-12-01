// 2026-12-01 UX 審查第 4 批：退場動畫、統一緩動、按下回饋、檔案樹不重播進場。
const { test } = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const path = require('path');

const css = fs.readFileSync(path.join(__dirname, '..', 'style.css'), 'utf8');
const js = fs.readFileSync(path.join(__dirname, '..', 'app.js'), 'utf8');

test('緩動曲線集中成三個變數', () => {
  for (const name of ['--ease-out', '--ease-in', '--ease-std']) {
    assert.match(css, new RegExp(name.replace(/-/g, '\\-') + ':\\s*cubic-bezier\\('));
  }
});

test('不再用 transition: all（只動需要的屬性）', () => {
  assert.doesNotMatch(css, /transition:\s*all\b/);
});

test('檔案樹第一次之後不再重播滑入動畫', () => {
  assert.match(css, /\.file-tree\.tree-settled \.tree-item\s*\{\s*animation:\s*none/);
  assert.match(js, /classList\.add\('tree-settled'\)/);
});

test('選單與對話框有退場動畫，減少動態時立即關閉', () => {
  assert.match(css, /@keyframes mdwLeave/);
  assert.match(css, /\.is-leaving\s*\{[^}]*animation:\s*mdwLeave/);
  const m = js.match(/const animateOut = \(el, hide\) => \{[\s\S]*?\n  \};/);
  assert.ok(m, 'animateOut exists');
  assert.match(m[0], /prefers-reduced-motion|reducedMotion|smoothBehavior/);
  assert.match(js, /const cancelLeave = \(el\) =>/);
});

test('按鈕按下有縮放回饋', () => {
  assert.match(css, /:active:not\(:disabled\)[^{]*\{\s*transform:\s*scale\(0\.96\)/);
});
