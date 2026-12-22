// 2026-12-01 UX 審查第 5 批：手機放大鏡＝全文搜尋、標題列經名開小卡、搜尋寬容。
const { test } = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const path = require('path');
const { stripSnippetMarkdown } = require('../lib/text');

const root = path.join(__dirname, '..');
const js = fs.readFileSync(path.join(root, 'app.js'), 'utf8');
const html = fs.readFileSync(path.join(root, 'index.html'), 'utf8');
const server = fs.readFileSync(path.join(root, 'server.js'), 'utf8');

test('搜尋摘要去掉 Markdown 記號，經文不動', () => {
  assert.equal(stripSnippetMarkdown('# 金剛般若波羅蜜經講記\n\n## 一、法會因由分\n如是我聞'), '金剛般若波羅蜜經講記  一、法會因由分 如是我聞');
  assert.equal(stripSnippetMarkdown('> **須菩提**！於意云何？'), '須菩提！於意云何？');
  assert.equal(stripSnippetMarkdown('- 第一義\n* 第二義'), '第一義 第二義');
  assert.equal(stripSnippetMarkdown('經文中的#號'), '經文中的#號');
  assert.equal(stripSnippetMarkdown('敷座而坐。[^1]'), '敷座而坐。');
});

test('手機放大鏡打開全文搜尋，搜尋框下有「只搜本頁」', () => {
  assert.ok(html.includes('id="searchThisPageBtn"'));
  assert.match(html, />只搜本頁</);
  assert.match(js, /if \(isNarrowView\(\)\) \{[\s\S]{0,300}openSidebarTab\('search'\)/);
});

test('點標題列的經名打開本篇小卡，小卡裡有本頁大綱（2026-12-22 起，原本是直接開大綱）', () => {
  const card = fs.readFileSync(path.join(root, 'title-card.js'), 'utf8');
  assert.match(js, /setupTitleCard\(\);/);
  assert.match(card, /openSidebarTab\(hasKepan\(\) \? 'kepan' : 'toc'\)/);
  assert.match(card, /function syncActivePillRole\(indicator, hasFile\)/);
});

test('全文搜尋先把全形英數轉半形', () => {
  assert.match(server, /const q = halfwidthAlnum\(query\.q \|\| ''\)\.trim\(\);/);
});
