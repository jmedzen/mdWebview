/**
 * @file tests/test-ui-icons.test.js
 * 圖示位置（ui-icons.js 的 ICON_SLOT_SEL）上的 emoji 都要有對應的線條圖示，漏掉的會原樣留在畫面上。
 * 🪷 例外：蓮花是品牌標誌，刻意保留。
 */
'use strict';
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const { readFrontendSrc } = require('./helpers/frontend-src');

const ROOT = path.resolve(__dirname, '..');
const html = fs.readFileSync(path.join(ROOT, 'index.html'), 'utf8');
const js = readFrontendSrc();
const icons = require('../ui-icons.js').create({ $: () => null });
const KEEP = new Set(['🪷']);

/** 只有 swapEmojiIcons 用得到的部分的假元素 */
function slot(text, className = 'admin-nav-icon') {
  const classes = new Set([className]);
  return {
    textContent: text, innerHTML: '', firstElementChild: null, dataset: {},
    classList: { contains: (c) => classes.has(c), add: (c) => classes.add(c) },
    matches: () => true, querySelectorAll: () => [],
  };
}
function swapped(text) {
  const el = slot(text);
  icons.swapEmojiIcons(el);
  return el;
}

/** 原始碼裡寫死在圖示位置上的文字：[{ cls, text }] */
function slotTexts(src) {
  const names = [...icons.ICON_SLOT_SEL.matchAll(/(?:^|, )\.([\w-]+)(?=,|$)/g)].map((m) => m[1]);
  const re = new RegExp(`<(?:span|div) class="(${names.join('|')})"[^>]*>([^<$]+)</`, 'g');
  return [...src.matchAll(re)].map((m) => ({ cls: m[1], text: m[2].trim() }));
}

test('後台選單、卡片與各處圖示位置的 emoji 都有線條圖示', () => {
  const found = [...slotTexts(html), ...slotTexts(js)];
  const nav = found.filter((x) => x.cls === 'admin-nav-icon');
  assert.equal(nav.length, (html.match(/class="admin-nav-item"/g) || []).length, '每個後台選單項目都要檢查到');
  assert.ok(found.some((x) => x.cls === 'config-card-icon'));
  const missing = found.filter((x) => !KEEP.has(x.text) && !swapped(x.text).innerHTML.includes('<svg'));
  assert.deepEqual(missing, [], '這些圖示要補進 ui-icons.js 的 EMOJI_TO_ICON');
});

test('朗讀統計卡片（程式產生）的 emoji 都有線條圖示', () => {
  const src = fs.readFileSync(path.join(ROOT, 'admin-analytics.js'), 'utf8');
  const at = src.indexOf('const cards = [');
  const block = src.slice(at, src.indexOf('\n    ];', at));
  const emoji = [...block.matchAll(/\['([^']+)', /g)].map((m) => m[1]);
  assert.ok(emoji.length >= 9, `只找到 ${emoji.length} 張卡片`);
  assert.deepEqual(emoji.filter((e) => !swapped(e).innerHTML.includes('<svg')), []);
});

test('換成 SVG 後記得原本的 emoji，後台搜尋清單用它畫同一個圖示', () => {
  const el = swapped('💬');
  assert.match(el.innerHTML, /^<svg class="ui-icon"/);
  assert.equal(el.dataset.emoji, '💬');
  assert.ok(el.classList.contains('has-ui-icon'));
  assert.match(icons.ICON_SLOT_SEL, /\.admin-palette-icon/);
  assert.match(js, /navIcon\.dataset\.emoji/);
});

test('不認得的文字原樣留著', () => {
  const el = swapped('▤');
  assert.equal(el.innerHTML, '');
  assert.equal(el.dataset.emoji, undefined);
});
