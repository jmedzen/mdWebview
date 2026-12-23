'use strict';
// 2026-12-23 性能審計第 2～4 項：索引在工作執行緒建立／合併，結果要和逐字建立的一模一樣。
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { PackedBigrams } = require('../lib/bigram-store');
const { extractBigramsFromText } = require('../lib/text');
const { buildInWorkers, mergeInWorker, splitTasks } = require('../lib/index-build');
const { KeyTable } = require('../lib/index-build-worker');

const CH = '如是我聞一時佛在舍衛國祇樹給孤獨園，。\n　與大比丘眾千二百五十人俱𠀀a𤙖';
function rnd(seed) { let s = seed; return () => (s = (s * 1103515245 + 12345) % 2147483648) / 2147483648; }
const CHARS = Array.from(CH);
function text(r, n) { let t = ''; for (let i = 0; i < n; i++) t += CHARS[Math.floor(r() * CHARS.length)]; return t; }

/** 寫出測試檔，回傳 tasks 與每段文字。files：[[段落文字…]…] */
function corpus(dir, files) {
  let unitId = 0;
  const units = [];
  const tasks = files.map((parts, i) => {
    const fullPath = path.join(dir, `f${i}.md`);
    fs.writeFileSync(fullPath, parts.join(''));
    let off = 0;
    return { fullPath, units: parts.map((t) => {
      const u = { unitId: unitId++, byteOffset: off, byteLength: Buffer.byteLength(t) };
      off += u.byteLength; units.push(t);
      return u;
    }) };
  });
  return { tasks, units };
}
function expected(units) {
  const map = new Map();
  units.forEach((t, id) => { for (const bg of extractBigramsFromText(t)) { if (!map.has(bg)) map.set(bg, []); map.get(bg).push(id); } });
  return PackedBigrams.fromMap(map);
}
function same(a, b) {
  assert.deepEqual(Array.from(a.keys), Array.from(b.keys));
  assert.deepEqual(Array.from(a.offsets), Array.from(b.offsets));
  assert.deepEqual(Array.from(a.postings), Array.from(b.postings));
}
function tmp(t) { const d = fs.mkdtempSync(path.join(os.tmpdir(), 'mdw-ib-')); t.after(() => fs.rmSync(d, { recursive: true, force: true })); return d; }

test('整個重建：分成多段、多執行緒，結果與逐字建立相同，且放在共用記憶體', async (t) => {
  const r = rnd(7);
  const { tasks, units } = corpus(tmp(t), Array.from({ length: 30 }, () => Array.from({ length: 1 + Math.floor(r() * 4) }, () => text(r, 5 + Math.floor(r() * 80)))));
  assert.ok(splitTasks(tasks, 1000).length > 3);
  const got = await buildInWorkers(tasks, { threads: 3, partBytes: 1000 });
  same(got, expected(units));
  assert.ok(got.postings.buffer instanceof SharedArrayBuffer);
  same(await buildInWorkers(tasks), expected(units)); // 只有一段時不經過合併
});

test('增量合併：改一個檔，結果與整個重建相同', async (t) => {
  const r = rnd(11);
  const dir = tmp(t);
  const files = Array.from({ length: 10 }, () => [text(r, 60), text(r, 40)]);
  const { tasks, units } = corpus(dir, files);
  const old = expected(units); // 一般陣列（不是共用記憶體）也要能用
  files[4] = [text(r, 50), text(r, 30)];
  const next = corpus(dir, files);
  const remap = new Int32Array(units.length).map((_, i) => (tasks[4].units.some(u => u.unitId === i) ? -1 : i));
  same(await mergeInWorker({ old, remap, tasks: [next.tasks[4]] }), expected(next.units));
});

test('列清單後被刪掉的檔當作空的；空經庫與中止都不會卡住', async (t) => {
  const r = rnd(3);
  const { tasks, units } = corpus(tmp(t), [[text(r, 40)], [text(r, 40)], [text(r, 40)]]);
  fs.unlinkSync(tasks[1].fullPath);
  same(await buildInWorkers(tasks), expected([units[0], '', units[2]]));
  assert.equal((await buildInWorkers([])).size, 0);
  assert.equal(await mergeInWorker({ old: expected(units), remap: new Int32Array(3), tasks }, () => true).then(() => 'done'), 'done');
});

test('KeyTable：加倍後流水號不變', () => {
  const table = new KeyTable(4);
  const keys = Array.from({ length: 5000 }, (_, i) => 0x4E004E00 + i * 65537);
  keys.forEach((k, i) => assert.equal(table.idOf(k), i));
  keys.forEach((k, i) => assert.equal(table.idOf(k), i));
});

test('喊停：很快回 null，不等剩下的段落做完', async (t) => {
  const r = rnd(5);
  const { tasks } = corpus(tmp(t), Array.from({ length: 40 }, () => [text(r, 200000)]));
  let stop = false;
  setTimeout(() => { stop = true; }, 30);
  assert.equal(await buildInWorkers(tasks, { isAborted: () => stop, threads: 1, partBytes: 1000 }), null);
});
