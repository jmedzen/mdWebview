'use strict';
// 2026-12 性能審計第 7 項：索引增量更新的合併結果，要和整個重建一模一樣。
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { PackedBigrams } = require('../lib/bigram-store');
const { mergePacked, diffFiles, fileStamp } = require('../lib/index-incremental');

// 小型模擬：檔案 → 段落 → 雙字
function build(files) {
  const map = new Map();
  const units = [];
  for (const f of files) for (const text of f.units) {
    const id = units.length; units.push({ file: f.name, text });
    for (let i = 0; i + 1 < text.length; i++) {
      const bg = text.slice(i, i + 2);
      let l = map.get(bg); if (!l) map.set(bg, l = []);
      if (l[l.length - 1] !== id) l.push(id);
    }
  }
  return { units, bigrams: PackedBigrams.fromMap(map) };
}
const dump = (p) => [...p.entries()].map(([k, v]) => [k, Array.from(v)]).sort((a, b) => (a[0] < b[0] ? -1 : 1));

function rnd(seed) { let s = seed; return () => (s = (s * 1103515245 + 12345) % 2147483648) / 2147483648; }
const CH = '如是我聞一時佛在舍衛國祇樹給孤獨園與大比丘眾千二百五十人俱𠀀';
function text(r, n) { let t = ''; for (let i = 0; i < n; i++) t += CH[Math.floor(r() * CH.length)]; return t; }

test('改檔、新增、刪除：增量合併＝整個重建', () => {
  for (let seed = 1; seed <= 25; seed++) {
    const r = rnd(seed);
    const oldFiles = [];
    for (let i = 0; i < 12; i++) oldFiles.push({ name: 'f' + String(i).padStart(2, '0'), units: Array.from({ length: 1 + Math.floor(r() * 3) }, () => text(r, 5 + Math.floor(r() * 30))) });
    const old = build(oldFiles);
    // 新清單：刪幾個、改幾個、插入幾個（維持名稱排序＝目錄樹順序）
    const newFiles = [];
    const changed = new Set();
    for (const f of oldFiles) {
      const x = r();
      if (x < 0.15) continue; // 刪除
      if (x < 0.35) { newFiles.push({ name: f.name, units: [text(r, 10), text(r, 7)] }); changed.add(f.name); continue; }
      newFiles.push(f);
      if (r() < 0.2) { const n = { name: f.name + 'a', units: [text(r, 12)] }; newFiles.push(n); changed.add(n.name); }
    }
    const full = build(newFiles);
    // remap：沒變的檔案的舊段落 → 新編號；新斷詞只做變動的檔案
    const oldUnitsByFile = new Map();
    old.units.forEach((u, id) => { if (!oldUnitsByFile.has(u.file)) oldUnitsByFile.set(u.file, []); oldUnitsByFile.get(u.file).push(id); });
    const remap = new Int32Array(old.units.length).fill(-1);
    const delta = new Map();
    let next = 0;
    for (const f of newFiles) {
      if (!changed.has(f.name)) { for (const id of oldUnitsByFile.get(f.name)) remap[id] = next++; continue; }
      for (const t of f.units) {
        const id = next++;
        for (let i = 0; i + 1 < t.length; i++) {
          const bg = t.slice(i, i + 2); let l = delta.get(bg); if (!l) delta.set(bg, l = []);
          if (l[l.length - 1] !== id) l.push(id);
        }
      }
    }
    const merged = mergePacked(old.bigrams, remap, delta);
    assert.deepEqual(dump(merged), dump(full.bigrams), `seed ${seed}`);
  }
});

test('diffFiles：大小或修改時間不同算改過；不見的算刪除', () => {
  const old = new Map([['a.md', '10:100'], ['b.md', '20:200'], ['c.md', '30:300']]);
  const files = [{ relPath: 'a.md', size: 10, mtimeMs: 100 }, { relPath: 'b.md', size: 21, mtimeMs: 200 }, { relPath: 'd.md', size: 1, mtimeMs: 1 }];
  const { changed, removed } = diffFiles(files, old);
  assert.deepEqual([...changed].sort(), ['b.md', 'd.md']);
  assert.deepEqual(removed, ['c.md']);
  assert.equal(fileStamp(files[0]), '10:100');
});
