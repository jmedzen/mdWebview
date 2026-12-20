/**
 * @file tests/test-read-map.test.js
 * UI/UX 報告第 5 項（2026-12-20）：總目錄頁顯示每一講讀到哪裡，另存每篇進度（歷程只留 20 篇）。
 */
const { test, describe } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const RM = require('../read-map.js');
const read = f => fs.readFileSync(path.join(__dirname, '..', f), 'utf8');

describe('read-map.js 純函式', () => {
  test('badgeText：98% 以上算讀完，其他寫百分比，沒讀過空字串', () => {
    assert.equal(RM.badgeText(100), '讀完');
    assert.equal(RM.badgeText(RM.DONE_PCT), '讀完');
    assert.equal(RM.badgeText(45.4), '45%');
    assert.equal(RM.badgeText(0), '1%');
    assert.equal(RM.badgeText(null), '');
  });
  test('summarize：讀完幾篇、讀一部分幾篇、最近讀還沒讀完的那篇', () => {
    const prog = { a: { pct: 100, ts: 5 }, b: { pct: 40, ts: 9 }, c: { pct: 20, ts: 3 } };
    const s = RM.summarize(['a', 'b', 'c', 'd'], p => prog[p] || null);
    assert.deepEqual({ total: s.total, done: s.done, partial: s.partial, last: s.last.path }, { total: 4, done: 1, partial: 2, last: 'b' });
    assert.equal(RM.summarize(['x'], () => null).last, null);
  });
});

describe('接線', () => {
  test('捲動存進度時另記一份；資料夾總覽查不到時用它', () => {
    assert.match(read('library-lists.js'), /if \(root\.MdwReadMap\) root\.MdwReadMap\.record\(filePath, pct, line\);/);
    assert.match(read('folder-view.js'), /function folderProgressOf\(map, path\)/);
    assert.match(read('folder-view.js'), /return \{ get: path => folderProgressOf\(map, path\) \};/);
  });
  test('只在總目錄頁加標示；不改原文、列印時隱藏', () => {
    const app = read('app.js');
    assert.match(app, /if \(!folderIndexName\(fp\.split\('\/'\)\.pop\(\)\)\) return;/);
    assert.match(app, /annotateTocProgress\(container\);/);
    assert.match(read('style.css'), /@media print \{ \.markdown-body \.toc-prog, \.markdown-body \.toc-summary \{ display: none; \} \}/);
  });
  test('只往前記：讀完的不會因為回頭翻變回較小的百分比', () => {
    assert.match(read('read-map.js'), /const best = prev && typeof prev\.p === 'number' && prev\.p >= DONE_PCT \? prev\.p : p;/);
  });
});
