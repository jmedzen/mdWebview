'use strict';

const uncoveredCache = new WeakMap(); // index.units → 開頭沒進索引的檔案 id

function filesWithUnindexedHead(units) {
  let ids = uncoveredCache.get(units);
  if (!ids) {
    const first = new Map();
    for (const u of units) {
      const at = u.byteOffset || 0;
      if (!first.has(u.fileId) || at < first.get(u.fileId)) first.set(u.fileId, at);
    }
    ids = [...first].filter(([, at]) => at > 0).map(([id]) => id);
    uncoveredCache.set(units, ids);
  }
  return ids;
}

/**
 * 索引找不到「同一段落裡同時有所有查詢詞」時，判斷還有哪些檔案值得掃（審計 2026-12-23 #5）。
 *
 * 過去一律當成「索引不能用」，把整個經藏讀一遍；但兩個字以上的詞，索引說沒有就是沒有。
 * 大檔依辭條切段落，多個詞可能落在相鄰兩段，所以這裡以「檔」為單位再求一次交集：
 *   - 某個詞整個經藏都沒有、或沒有任何一檔同時有這些詞 → 空集合，直接回報沒有結果
 *   - 有檔案同時有這些詞 → 只掃這幾檔
 *
 * 大檔第一個辭條之前的內容（經題、前言）沒有進索引，這些檔一律留下來掃。
 * 辭典搜尋不用這個模組：每部辭典開頭都有這種內容，省不到。
 *
 * 單字詞不參與：索引只記相鄰的兩個字，獨立出現的單字（旁邊是英數字）查不到，不能當作沒有。
 *
 * @param {{ units: Array<{fileId:number, byteOffset?:number}>, fileList: Array<{relPath:string}> }} index
 * @param {string[]} terms
 * @param {(term: string) => (ArrayLike<number>|null)} unitsOfTerm 某個詞的候選段落；null＝索引無法判斷
 * @returns {Set<string>|null} 可能有結果的檔案 relPath；null＝索引對每個詞都無法判斷，照舊全掃
 */
function filesWithAllTerms(index, terms, unitsOfTerm) {
  let files = null;
  for (const term of terms) {
    const units = unitsOfTerm(term);
    if (units === null || units === undefined) continue;
    const mine = new Set();
    for (let i = 0; i < units.length; i++) {
      const u = index.units[units[i]];
      if (u && (files === null || files.has(u.fileId))) mine.add(u.fileId);
    }
    files = mine;
    if (files.size === 0) break;
  }
  if (files === null) return null;
  for (const id of filesWithUnindexedHead(index.units)) files.add(id);
  const out = new Set();
  for (const id of files) if (index.fileList[id]) out.add(index.fileList[id].relPath);
  return out;
}

module.exports = { filesWithAllTerms };
