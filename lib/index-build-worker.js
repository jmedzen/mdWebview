/**
 * @file lib/index-build-worker.js — 建全文雙字索引的工作執行緒（由 lib/index-build.js 啟動，做完就結束）
 *
 * 過去工作執行緒只斷詞，把雙字字串逐筆送回，主執行緒再一筆一筆放進 Map：主執行緒整段滿載，
 * 重建期間最簡單的請求也要等 0.3～1.5 秒，工作執行緒反而閒著（2026-12-23 性能審計第 3、4 項）。
 * 現在斷詞、排序、合併都在這裡做，只用數字陣列；結果放共用記憶體（SharedArrayBuffer），
 * 主執行緒拿到就能直接查，下一次增量更新再傳進來也不必複製。
 *
 * 訊息：
 *   { type:'part', tasks:[{ fullPath, units:[{ unitId, byteOffset, byteLength }] }] } → { part:{ keys, offsets, postings } }
 *   { type:'merge-parts', parts:[…] }（各段的段落編號一段比一段大）→ { keys, offsets, postings }
 *   { type:'merge-delta', old:{ keys, offsets, postings, extra }, remap, tasks } → { keys, offsets, postings, extra }
 */
'use strict';

const fs = require('fs');
const { parentPort, isMainThread } = require('worker_threads');
const { scanBigramCodes } = require('./text');
const { PackedBigrams, decodeKey } = require('./bigram-store');
const { mergePacked } = require('./index-incremental');

/** 共用記憶體的 Uint32Array：主執行緒與工作執行緒看的是同一份。 */
function sharedU32(n) { return new Uint32Array(new SharedArrayBuffer(n * 4)); }

/** 數字鍵 → 流水號（0 起算）的開放定址雜湊表。比 Map<number, …> 快，也不佔 V8 heap。 */
class KeyTable {
  constructor(bits = 16) { this.n = 0; this.keys = new Uint32Array(1 << (bits - 1)); this._alloc(bits); }

  _alloc(bits) {
    this.shift = 32 - bits;
    this.mask = (1 << bits) - 1;
    this.slots = new Int32Array(1 << bits).fill(-1);
    for (let i = 0; i < this.n; i++) {
      let h = Math.imul(this.keys[i], 0x9E3779B1) >>> this.shift;
      while (this.slots[h] >= 0) h = (h + 1) & this.mask;
      this.slots[h] = i;
    }
    this.bits = bits;
  }

  /** 找出流水號；沒有就新增。 */
  idOf(key) {
    let h = Math.imul(key, 0x9E3779B1) >>> this.shift;
    for (;;) {
      const s = this.slots[h];
      if (s < 0) break;
      if (this.keys[s] === key) return s;
      h = (h + 1) & this.mask;
    }
    if (this.n === this.keys.length) { // 半滿就加倍
      const grown = new Uint32Array(this.keys.length * 2);
      grown.set(this.keys);
      this.keys = grown;
      this._alloc(this.bits + 1);
      h = Math.imul(key, 0x9E3779B1) >>> this.shift;
      while (this.slots[h] >= 0) h = (h + 1) & this.mask;
    }
    this.keys[this.n] = key;
    this.slots[h] = this.n;
    return this.n++;
  }
}

function grow(arr, n) {
  if (n < arr.length) return arr;
  const next = new arr.constructor(arr.length * 2);
  next.set(arr);
  return next;
}

/**
 * 斷詞並建成一段緊湊索引（鍵遞增、每串段落編號遞增）。tasks 的 unitId 必須由小到大。
 * 先依序記下（鍵的流水號, 段落編號），最後用計數排序一次排好。
 * @param {Array<{fullPath:string, units:Array<{unitId:number, byteOffset:number, byteLength:number}>}>} tasks
 * @param {(n:number) => Uint32Array} [alloc]
 */
function buildPart(tasks, alloc = sharedU32) {
  const table = new KeyTable();
  let lastUnit = new Int32Array(1 << 15).fill(-1); // 每個鍵最後一次出現在哪個段落：同段落只記一次
  let ids = new Uint32Array(1 << 16);
  let unitOf = new Uint32Array(1 << 16);
  let total = 0;
  let unitId = 0;
  const add = (code) => {
    const id = table.idOf(code);
    if (id >= lastUnit.length) {
      const n = lastUnit.length;
      lastUnit = grow(lastUnit, id);
      lastUnit.fill(-1, n);
    }
    if (lastUnit[id] === unitId) return;
    lastUnit[id] = unitId;
    if (total === ids.length) { ids = grow(ids, total); unitOf = grow(unitOf, total); }
    ids[total] = id;
    unitOf[total++] = unitId;
  };

  for (const task of tasks) {
    let buf;
    try {
      buf = fs.readFileSync(task.fullPath);
    } catch (err) {
      // 列清單之後才刪除或改名的檔：當作空的，檔案監看會再觸發一次更新
      if (err.code === 'ENOENT' || err.code === 'ENOTDIR' || err.code === 'EISDIR') continue;
      throw err;
    }
    for (const u of task.units) {
      const start = u.byteOffset || 0;
      if (start >= buf.length) continue;
      unitId = u.unitId;
      scanBigramCodes(buf.toString('utf8', start, Math.min(buf.length, start + (u.byteLength || 0))), add);
    }
  }

  const n = table.n;
  const keys = alloc(n);
  keys.set(table.keys.subarray(0, n));
  keys.sort();
  const rank = new Uint32Array(n); // 流水號 → 排序後的位置
  for (let r = 0; r < n; r++) rank[table.idOf(keys[r])] = r;
  const offsets = alloc(n + 1);
  for (let i = 0; i < total; i++) offsets[rank[ids[i]] + 1]++;
  for (let r = 0; r < n; r++) offsets[r + 1] += offsets[r];
  const postings = alloc(total);
  const at = offsets.slice(0, n);
  for (let i = 0; i < total; i++) postings[at[rank[ids[i]]]++] = unitOf[i];
  return { keys, offsets, postings };
}

/** 把幾段索引接成一份。parts 依段落編號由小到大，同一個鍵的位置串直接相接就是遞增的。 */
function mergeParts(parts, alloc = sharedU32) {
  const pos = new Uint32Array(parts.length);
  const nextKey = () => {
    let k = -1;
    for (let i = 0; i < parts.length; i++) {
      if (pos[i] < parts[i].keys.length) { const v = parts[i].keys[pos[i]]; if (k < 0 || v < k) k = v; }
    }
    return k;
  };
  let n = 0;
  for (let k = nextKey(); k >= 0; k = nextKey()) {
    n++;
    for (let i = 0; i < parts.length; i++) if (pos[i] < parts[i].keys.length && parts[i].keys[pos[i]] === k) pos[i]++;
  }
  const keys = alloc(n);
  const offsets = alloc(n + 1);
  const postings = alloc(parts.reduce((sum, p) => sum + p.postings.length, 0));
  pos.fill(0);
  let w = 0;
  for (let r = 0; r < n; r++) {
    const k = nextKey();
    keys[r] = k;
    offsets[r] = w;
    for (let i = 0; i < parts.length; i++) {
      const part = parts[i];
      if (pos[i] >= part.keys.length || part.keys[pos[i]] !== k) continue;
      for (let j = part.offsets[pos[i]], end = part.offsets[pos[i] + 1]; j < end; j++) postings[w++] = part.postings[j];
      pos[i]++;
    }
  }
  offsets[n] = w;
  return { keys, offsets, postings };
}

/** 增量更新：只斷改過的檔案，再和舊索引合併。 */
function mergeDelta({ old, remap, tasks }) {
  const part = buildPart(tasks, (n) => new Uint32Array(n));
  const delta = new Map();
  for (let i = 0; i < part.keys.length; i++) delta.set(decodeKey(part.keys[i]), part.postings.subarray(part.offsets[i], part.offsets[i + 1]));
  const out = mergePacked(new PackedBigrams(old.keys, old.offsets, old.postings, old.extra), remap, delta, sharedU32);
  return { keys: out.keys, offsets: out.offsets, postings: out.postings, extra: out.extra };
}

if (!isMainThread && parentPort) {
  parentPort.on('message', (msg) => {
    try {
      let result = null;
      if (msg.type === 'part') result = buildPart(msg.tasks);
      else if (msg.type === 'merge-parts') result = mergeParts(msg.parts);
      else if (msg.type === 'merge-delta') result = mergeDelta(msg);
      parentPort.postMessage({ ok: true, result });
    } catch (err) {
      parentPort.postMessage({ ok: false, error: err.message, code: err.code });
    }
  });
}

module.exports = { buildPart, mergeParts, mergeDelta, KeyTable, sharedU32 };
