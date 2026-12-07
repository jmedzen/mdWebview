'use strict';
// 系統「減少動態」開著時：CSS 全站動畫與轉場直接到終點，JS 平滑捲動改直接跳位置。
const { test } = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const path = require('path');

const css = fs.readFileSync(path.join(__dirname, '..', 'style.css'), 'utf8');
// app.js 加上拆出去的前端檔（ARCHITECTURE.md §0.1.1）
const app = require('./helpers/frontend-src').readFrontendSrc();

test('style.css 有全站 reduced-motion 底線（動畫、轉場、平滑捲動）', () => {
  const at = css.indexOf('/* ── §RM 尊重系統「減少動態」');
  assert.ok(at > 0, '找不到 §RM 段落');
  const block = css.slice(at, at + 2000);
  assert.match(block, /@media \(prefers-reduced-motion: reduce\) \{\s*\*,\s*\*::before,\s*\*::after \{/);
  for (const decl of ['animation-duration: 0.01ms !important', 'animation-iteration-count: 1 !important',
    'transition-duration: 0.01ms !important', 'scroll-behavior: auto !important']) {
    assert.ok(block.includes(decl), `缺少 ${decl}`);
  }
  // 載入中的轉圈保留（必要的狀態提示）
  assert.match(block, /\.spinner,[\s\S]*?animation-iteration-count: infinite !important/);
});

test("app.js 平滑捲動一律經過 smoothBehavior()，沒有寫死 'smooth'", () => {
  assert.match(app, /const smoothBehavior = \(\) => \(window\.matchMedia && window\.matchMedia\('\(prefers-reduced-motion: reduce\)'\)\.matches \? 'auto' : 'smooth'\);/);
  const hard = app.split('\n').filter((l) => /behavior:\s*'smooth'/.test(l));
  assert.deepStrictEqual(hard, []);
  assert.ok((app.match(/behavior: smoothBehavior\(\)/g) || []).length >= 14);
});
