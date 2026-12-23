'use strict';

/**
 * 搜尋索引的段落：把章節索引（section index）的條目轉成索引段落，全文與辭典索引共用。
 *
 * 條目從第一個「最深層標題」開始，之前的經題、前言、上層標題不屬於任何條目。過去這一段沒有進索引：
 * 別處有結果時，大檔開頭的內容就搜不到（2026-12-23）。這裡補成一段（entryIndex -1，跟整檔一段相同）。
 *
 * @param {{ entries: Array<{headword:string, offset:number, len:number, lineStart:number}> }} idx
 * @returns {Array<{entryIndex:number, headword:string, byteOffset:number, byteLength:number, lineStart:number}>} 從位元組 0 起首尾相接
 */
function unitsFromSections(idx) {
  const units = idx.entries.map((e, i) => ({ entryIndex: i, headword: e.headword, byteOffset: e.offset, byteLength: e.len, lineStart: e.lineStart }));
  const head = idx.entries.length ? idx.entries[0].offset : 0;
  if (head > 0) units.unshift({ entryIndex: -1, headword: '', byteOffset: 0, byteLength: head, lineStart: 1 });
  return units;
}

const uncoveredCache = new WeakMap(); // units 陣列 → 開頭沒進索引的檔案 id

/** 舊版建的索引裡，開頭沒有進索引的檔案 id。新版建的索引一律是空的。 */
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

module.exports = { unitsFromSections, filesWithUnindexedHead };
