/**
 * @file tests/test-section-label.test.js
 * UI/UX 報告第 3 項（2026-12-20）：本篇筆記、今日複習、書籤歷程寫篇名與所在科，不寫檔名與行號。
 */
const { test, describe } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const SL = require('../section-label.js');
const ROOT = path.join(__dirname, '..');
const read = f => fs.readFileSync(path.join(ROOT, f), 'utf8');

describe('section-label.js 純函式', () => {
  test('labelFromText：去掉句尾科數、原文「辰一、顯色」寫成「辰一 顯色」', () => {
    assert.equal(SL.labelFromText('卯二、第二義（分三科）'), '卯二 第二義');
    assert.equal(SL.labelFromText('辰一 顯色'), '辰一 顯色');
    assert.equal(SL.labelFromText('  釋經題  '), '釋經題');
    assert.equal(SL.labelFromText('正宗分(分四科)'), '正宗分');
    assert.equal(SL.labelFromText('一、緣起'), '一 緣起');
    assert.ok(SL.labelFromText('長'.repeat(80)).length <= SL.MAX_LABEL);
  });
  test('pickAt：行號 ≤ line 的最後一個標題；之前沒有標題回傳空字串', () => {
    const heads = [[21, '卯二 第二義'], [23, '辰一 顯色'], [39, '辰二 形色']];
    assert.equal(SL.pickAt(heads, 10), '');
    assert.equal(SL.pickAt(heads, 23), '辰一 顯色');
    assert.equal(SL.pickAt(heads, 30), '辰一 顯色');
    assert.equal(SL.pickAt(heads, 999), '辰二 形色');
    assert.equal(SL.pickAt([], 5), '');
  });
});

describe('接線', () => {
  test('本篇筆記卡片寫所在科，行號放在 title；畫劃線時記下所在科', () => {
    const np = read('notes-panel.js');
    assert.match(np, /function npWhere\(h\)/);
    assert.match(np, /title="\$\{HL\.placeText\(h\.filePath, h\.line\)\}">\$\{escHtml\(npWhere\(h\)\)\}/);
    assert.match(read('highlight-ui.js'), /window\.MdwSectionLabel\.rememberAll\(list\)/);
  });
  test('今日複習卡：篇名先找書籤再找歷程，位置用記下的科', () => {
    const rv = read('review-cards.js');
    assert.match(rv, /\|\| \(state\.recentFiles \|\| \[\]\)\.find\(x => x\.filePath === h\.filePath\)/);
    assert.match(rv, /function whereOf\(h\)/);
  });
  test('打開一篇時把 frontmatter 的 title 記成歷程與書籤的篇名（不動時間戳）', () => {
    const ll = read('library-lists.js');
    assert.match(ll, /function rememberDocTitle\(filePath, title\)/);
    assert.doesNotMatch(ll.slice(ll.indexOf('function rememberDocTitle'), ll.indexOf('return { addRecentFile')), /\.ts =/);
    assert.match(read('app.js'), /if \(fm && fm\.title && !inner && !filePath\.startsWith\('dict:'\)\) rememberDocTitle\(filePath, fm\.title\);/);
  });
  test('手機書架清單寫完整篇名', () => {
    assert.match(read('home-page.js'), /<span class="home-item-title">\$\{escHtml\(libraryTitleOf\(r\)\)\}<\/span>/);
  });
});
