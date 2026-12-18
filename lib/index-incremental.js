/**
 * @file lib/index-incremental.js — 全文索引的增量更新（2026-12 性能審計第 7 項）
 *
 * 過去經文庫任何一個檔案變動，都要整個重建雙字索引：真實經文庫約 150 秒、記憶體高峰 3.6 GB 以上。
 * 這裡只重新斷詞「新增或改過的檔案」，其餘檔案的位置串沿用舊索引（重新編號），
 * 再把兩者合併成新的緊湊格式（lib/bigram-store.js PackedBigrams）。
 *
 * 編號規則：新的檔案清單照目錄樹順序；沒變的檔案相對順序不變，所以舊段落編號對應到新編號是
 * 遞增的（remap 單調），舊位置串重新編號後仍然有序，和新斷出來的位置串做一次合併排序即可。
 */
'use strict';

const { PackedBigrams, encodeKey } = require('./bigram-store');

/** 一個檔案的「版本」：大小＋修改時間。和上次不同就重新斷詞。 */
function fileStamp(f) {
  return `${f.size || 0}:${Math.round(f.mtimeMs || 0)}`;
}

/**
 * 比對新舊檔案清單。
 * @param {Array<{relPath:string,size:number,mtimeMs:number}>} files 新的檔案清單（目錄樹順序）
 * @param {Map<string,string>} oldStamps 上次建索引時每個檔案的 fileStamp
 * @returns {{ changed: Set<string>, removed: string[] }}
 */
function diffFiles(files, oldStamps) {
  const changed = new Set();
  const present = new Set();
  for (const f of files) {
    present.add(f.relPath);
    if (oldStamps.get(f.relPath) !== fileStamp(f)) changed.add(f.relPath);
  }
  const removed = [];
  for (const rel of oldStamps.keys()) if (!present.has(rel)) removed.push(rel);
  return { changed, removed };
}

function toSortedList(v) {
  let arr;
  if (typeof v === 'number') arr = Uint32Array.of(v);
  else if (v && v.buf) arr = v.buf.slice(0, v.n);
  else arr = Uint32Array.from(v);
  arr.sort();
  return arr;
}

/**
 * 合併：舊索引（依 remap 重新編號、丟掉 -1 的段落）＋新斷詞的結果 → 新的 PackedBigrams。
 * @param {PackedBigrams} old
 * @param {Int32Array} remap 舊段落編號 → 新編號；-1 表示該段落已刪除或要重斷
 * @param {Map<string, number|ArrayLike<number>|{buf:Uint32Array,n:number}>} delta 新斷詞結果（新編號），會被清空
 * @returns {PackedBigrams}
 */
function mergePacked(old, remap, delta) {
  // 新斷詞的鍵排序
  const dCodes = [];
  const dLists = [];
  const extraDelta = new Map();
  for (const [bg, v] of delta) {
    const k = encodeKey(bg);
    if (k < 0) { extraDelta.set(bg, toSortedList(v)); continue; }
    dCodes.push(k);
    dLists.push(toSortedList(v));
  }
  delta.clear();
  const dOrder = dCodes.map((_, i) => i).sort((a, b) => dCodes[a] - dCodes[b]);

  const oKeys = old.keys, oOff = old.offsets, oPost = old.postings;
  const keptCount = (i) => {
    let c = 0;
    for (let j = oOff[i]; j < oOff[i + 1]; j++) if (remap[oPost[j]] >= 0) c++;
    return c;
  };

  // 第一輪：算出每個鍵合併後的長度（0 的鍵丟掉）
  const outKeys = [];
  const outLens = [];
  let i = 0, d = 0, total = 0;
  const nO = oKeys.length, nD = dOrder.length;
  while (i < nO || d < nD) {
    const ko = i < nO ? oKeys[i] : Infinity;
    const kd = d < nD ? dCodes[dOrder[d]] : Infinity;
    let len = 0, key;
    if (ko < kd) { key = ko; len = keptCount(i); i++; }
    else if (kd < ko) { key = kd; len = dLists[dOrder[d]].length; d++; }
    else { key = ko; len = keptCount(i) + dLists[dOrder[d]].length; i++; d++; }
    if (len > 0) { outKeys.push(key); outLens.push(len); total += len; }
  }

  const keys = Uint32Array.from(outKeys);
  const offsets = new Uint32Array(keys.length + 1);
  for (let r = 0, p = 0; r < keys.length; r++) { offsets[r] = p; p += outLens[r]; offsets[r + 1] = p; }
  const postings = new Uint32Array(total);

  // 第二輪：填入（兩串都遞增，合併排序）
  i = 0; d = 0;
  let r = 0;
  const fill = (oi, list) => {
    let p = offsets[r];
    let j = oi >= 0 ? oOff[oi] : 0;
    const jEnd = oi >= 0 ? oOff[oi + 1] : 0;
    let q = 0;
    const qEnd = list ? list.length : 0;
    let next = -1;
    const advanceOld = () => {
      while (j < jEnd) { const m = remap[oPost[j++]]; if (m >= 0) return m; }
      return -1;
    };
    next = advanceOld();
    while (next >= 0 || q < qEnd) {
      if (next >= 0 && (q >= qEnd || next <= list[q])) {
        if (!(q < qEnd && next === list[q])) postings[p++] = next;
        next = advanceOld();
      } else {
        postings[p++] = list[q++];
      }
    }
    // 重複編號（理論上不會發生）時長度會比預估少：補上最後一個值維持遞增、不留 0
    while (p < offsets[r + 1]) { postings[p] = postings[p - 1]; p++; }
    r++;
  };
  while (i < nO || d < nD) {
    const ko = i < nO ? oKeys[i] : Infinity;
    const kd = d < nD ? dCodes[dOrder[d]] : Infinity;
    if (ko < kd) { if (keptCount(i) > 0) fill(i, null); i++; }
    else if (kd < ko) { const l = dLists[dOrder[d]]; if (l.length) fill(-1, l); dLists[dOrder[d]] = null; d++; }
    else {
      const l = dLists[dOrder[d]];
      if (keptCount(i) + l.length > 0) fill(i, l);
      dLists[dOrder[d]] = null; i++; d++;
    }
  }

  // 少數不是兩個 BMP 字的鍵
  const extra = new Map();
  for (const [bg, list] of old.extra) {
    const kept = [];
    for (let j = 0; j < list.length; j++) { const m = remap[list[j]]; if (m >= 0) kept.push(m); }
    const add = extraDelta.get(bg);
    if (add) { for (const u of add) kept.push(u); extraDelta.delete(bg); }
    if (kept.length) extra.set(bg, Uint32Array.from(new Set(kept)).sort());
  }
  for (const [bg, list] of extraDelta) if (list.length) extra.set(bg, list);

  return new PackedBigrams(keys, offsets, postings, extra);
}

module.exports = { fileStamp, diffFiles, mergePacked };

/**
 * 增量更新整份索引。回傳新的 searchIndex 物件；變動太多（不划算）或中途被中止時回傳 null，由呼叫端改走整個重建。
 *
 * @param {object} p
 * @param {object} p.oldIndex     目前的 searchIndex（ready、fileList、units、bigrams、fileStamps）
 * @param {Array}  p.files        新的檔案清單（目錄樹順序；含 relPath、name、fullPath、size、mtimeMs）
 * @param {string} p.vaultSig
 * @param {(file:object, fileId:number) => Promise<Array>} p.unitsForFile  切段落（大檔依辭條），回傳不含 unitId 的段落
 * @param {(tasks:Array, onResult:Function) => Promise<void>} p.tokenize  丟給 worker pool 斷詞
 * @param {() => boolean} p.isAborted
 * @param {number} [p.maxChangedRatio=0.1]
 * @returns {Promise<object|null>}
 */
async function updateIndexIncrementally(p) {
  const { oldIndex, files, vaultSig, unitsForFile, tokenize, isAborted } = p;
  const maxRatio = p.maxChangedRatio === undefined ? 0.1 : p.maxChangedRatio;
  if (!oldIndex || !oldIndex.ready || !oldIndex.fileStamps || !(oldIndex.bigrams instanceof PackedBigrams)) return null;
  const { changed, removed } = diffFiles(files, oldIndex.fileStamps);
  if (changed.size > Math.max(200, Math.ceil(files.length * maxRatio))) return null;

  const oldIdByPath = new Map();
  for (const f of oldIndex.fileList) if (f) oldIdByPath.set(f.relPath, f.id);
  const oldUnitsByFile = new Map();
  for (const u of oldIndex.units) {
    let l = oldUnitsByFile.get(u.fileId);
    if (!l) oldUnitsByFile.set(u.fileId, (l = []));
    l.push(u);
  }

  const fileList = [];
  const fileMap = new Map();
  const units = [];
  const fileStamps = new Map();
  const remap = new Int32Array(oldIndex.units.length).fill(-1);
  const tasks = [];
  for (let fileId = 0; fileId < files.length; fileId++) {
    if (isAborted()) return null;
    const file = files[fileId];
    fileList[fileId] = { id: fileId, relPath: file.relPath, name: file.name, fullPath: file.fullPath };
    fileMap.set(file.relPath, fileId);
    fileStamps.set(file.relPath, fileStamp(file));
    const oldId = oldIdByPath.get(file.relPath);
    if (!changed.has(file.relPath) && oldId !== undefined) {
      for (const u of oldUnitsByFile.get(oldId) || []) {
        const unitId = units.length;
        remap[u.unitId] = unitId;
        units.push({ unitId, fileId, entryIndex: u.entryIndex, headword: u.headword, byteOffset: u.byteOffset, byteLength: u.byteLength, lineStart: u.lineStart });
      }
      continue;
    }
    const fresh = await unitsForFile(file, fileId);
    const task = { fullPath: file.fullPath, units: [] };
    for (const u of fresh) {
      const unitId = units.length;
      units.push(Object.assign({}, u, { unitId, fileId }));
      task.units.push({ unitId, byteOffset: u.byteOffset, byteLength: u.byteLength });
    }
    if (task.units.length) tasks.push(task);
  }

  const delta = new Map();
  await tokenize(tasks, (result) => {
    for (const r of result.results) {
      for (const bg of r.bigrams) {
        let list = delta.get(bg);
        if (!list) { list = { buf: new Uint32Array(2), n: 0 }; delta.set(bg, list); }
        if (list.n === list.buf.length) { const g = new Uint32Array(list.buf.length * 2); g.set(list.buf); list.buf = g; }
        list.buf[list.n++] = r.unitId;
      }
    }
  });
  if (isAborted()) return null;

  const bigrams = mergePacked(oldIndex.bigrams, remap, delta);
  return {
    ready: true,
    building: false,
    vaultSig,
    createdAt: new Date().toISOString(),
    fileList,
    fileMap,
    units,
    bigrams,
    fileStamps,
    incremental: { changed: changed.size, removed: removed.length },
  };
}

module.exports.updateIndexIncrementally = updateIndexIncrementally;
