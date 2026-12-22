'use strict';
/**
 * 全文搜尋的「相關度」排序（2026-12-20，UI/UX 報告第 2 項）。
 *
 * 以前伺服器依掃描順序（索引段落順序／檔案樹順序）回傳，前端的「相關度」其實是資料夾順序：
 * 搜「應無所住」時，只有 1 處的心經淺述排第一，16 處的金剛經講記排第 9。
 *
 * 兩步：
 *   1. orderTasks()：掃描前，把候選檔依「含關鍵詞的段落數」由多到少排（大檔切成很多段，
 *      段落數就是不讀檔也知道的訊號；小檔都是 1 段，維持原本順序）。排序是固定的，
 *      「載入更多」用「第幾個檔」當游標仍然接得上。
 *   2. rankResultsByFile()：這一頁的結果依「經名相符 → 處數多 → 原本順序」整部經一起排；
 *      同一部經裡各處仍照行號。
 */

/** 目錄檔（0-索引、0金剛經_總目錄）只列篇名，不是經文，兩步都排最後（2026-12-21 UI/UX 審計第 3 項）。 */
function isCatalogFile(file) {
  const name = String(file || '').split('/').pop().replace(/\.md$/i, '');
  return /^0[-_－]/.test(name) || /^0(?!\d).*(?:目錄|索引)$/.test(name);
}

const taskFile = t => (t && ((t.units && t.units[0] && t.units[0].file) || t.fullPath)) || '';

/** tasks：[{ units: [...] }, …]（同一檔一個）。目錄檔最後，其餘依段落數由多到少，同數照原順序。回傳新陣列。 */
function orderTasks(tasks) {
  return (tasks || [])
    .map((t, i) => ({ t, i, n: (t && t.units && t.units.length) || 0, cat: isCatalogFile(taskFile(t)) ? 1 : 0 }))
    .sort((a, b) => a.cat - b.cat || b.n - a.n || a.i - b.i)
    .map(x => x.t);
}

/**
 * results：[{ file, line, … }]，同一部經的各處相連。nameFiles：經名相符的檔（Set 或陣列）。
 * 就地重排並回傳 results。
 */
function rankResultsByFile(results, nameFiles) {
  if (!Array.isArray(results) || results.length < 2) return results;
  const names = nameFiles instanceof Set ? nameFiles : new Set(nameFiles || []);
  const groups = new Map();
  for (const r of results) {
    let g = groups.get(r.file);
    if (!g) { g = { file: r.file, items: [], i: groups.size, cat: isCatalogFile(r.file) ? 1 : 0 }; groups.set(r.file, g); }
    g.items.push(r);
  }
  if (groups.size < 2) return results;
  const order = Array.from(groups.values()).sort((a, b) =>
    a.cat - b.cat
    || (names.has(b.file) ? 1 : 0) - (names.has(a.file) ? 1 : 0)
    || b.items.length - a.items.length
    || a.i - b.i);
  let k = 0;
  for (const g of order) for (const r of g.items) results[k++] = r;
  return results;
}

module.exports = { orderTasks, rankResultsByFile, isCatalogFile };
