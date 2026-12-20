/**
 * @file tests/test-search-rank.test.js
 * UI/UX 報告第 2 項（2026-12-20）：全文搜尋的「相關度」真的依相關度排，不再是資料夾順序。
 */
const { test, describe } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const R = require('../lib/search-rank');

describe('orderTasks：含關鍵詞段落多的檔先掃', () => {
  test('段落數由多到少，同數照原順序；不改原陣列', () => {
    const t = [{ id: 'a', units: [1] }, { id: 'b', units: [1, 2, 3] }, { id: 'c', units: [1] }, { id: 'd', units: [1, 2] }];
    assert.deepEqual(R.orderTasks(t).map(x => x.id), ['b', 'd', 'a', 'c']);
    assert.deepEqual(t.map(x => x.id), ['a', 'b', 'c', 'd']);
  });
  test('都是 1 段（小檔）時順序不變', () => {
    const t = ['x', 'y', 'z'].map(id => ({ id, units: [0] }));
    assert.deepEqual(R.orderTasks(t).map(x => x.id), ['x', 'y', 'z']);
  });
});

describe('rankResultsByFile：整部經一起排', () => {
  const r = (file, line) => ({ file, line });
  test('「應無所住」：1 處的經排到 16 處的後面；同一部經各處照原順序', () => {
    const res = [r('心經淺述', 330), r('法華方便品', 10), r('金剛經', 5), r('金剛經', 9), r('金剛經', 20)];
    R.rankResultsByFile(res, []);
    assert.deepEqual(res.map(x => `${x.file}:${x.line}`), ['金剛經:5', '金剛經:9', '金剛經:20', '心經淺述:330', '法華方便品:10']);
  });
  test('經名相符的排最前；處數相同照原順序', () => {
    const res = [r('A', 1), r('A', 2), r('B', 1), r('C', 1), r('C', 2)];
    R.rankResultsByFile(res, new Set(['B']));
    assert.deepEqual(res.map(x => x.file), ['B', 'A', 'A', 'C', 'C']);
  });
  test('只有一部經或空陣列不動', () => {
    const one = [r('A', 3), r('A', 1)];
    assert.deepEqual(R.rankResultsByFile(one, []).map(x => x.line), [3, 1]);
    assert.deepEqual(R.rankResultsByFile([], []), []);
  });
});

describe('接線', () => {
  const SRV = fs.readFileSync(path.join(__dirname, '..', 'server.js'), 'utf8');
  test('掃描前排檔、回傳前整頁排；單檔搜尋（本篇找字）照行號不排', () => {
    assert.match(SRV, /const allTasks = searchRank\.orderTasks\(Array\.from\(byFile\.values\(\)\)\);/);
    assert.match(SRV, /if \(!isSingleFile && !isFilenameOnly\) searchRank\.rankResultsByFile\(results, nameHits\.map\(h => h\.file\)\);/);
  });
});
