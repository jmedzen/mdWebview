'use strict';
/**
 * 讀檔並切行的小型 LRU 快取（科判心智圖 /api/kepan/sutra 用）。
 *
 * 心智圖一次展開會連發十幾次 /api/kepan/sutra（經文、解釋字數、解釋全文），每次都要讀整篇
 * 講記再 split；1–2 MB 的講記每次約 20 ms。這裡依「路徑＋大小＋修改時間」快取切好的行，
 * 檔案一改，鍵就不同，自然重讀。
 */
const fs = require('fs');

function createFileLinesCache({ maxBytes = 32 * 1024 * 1024 } = {}) {
  const map = new Map(); // key -> { lines, bytes }
  let total = 0;

  function evict() {
    while (total > maxBytes && map.size) {
      const [k, v] = map.entries().next().value;
      map.delete(k);
      total -= v.bytes;
    }
  }

  async function getLines(resolved) {
    const st = await fs.promises.stat(resolved);
    const key = `${resolved}|${st.size}|${st.mtimeMs}`;
    const hit = map.get(key);
    if (hit) { map.delete(key); map.set(key, hit); return hit.lines; }
    const text = await fs.promises.readFile(resolved, 'utf8');
    const lines = text.split(/\r?\n/);
    // 同一個檔案的舊版本（改檔前的鍵）一併丟掉
    for (const [k, v] of map) {
      if (k.startsWith(resolved + '|')) { map.delete(k); total -= v.bytes; }
    }
    const bytes = text.length * 2;
    if (bytes <= maxBytes / 4) {
      map.set(key, { lines, bytes });
      total += bytes;
      evict();
    }
    return lines;
  }

  function clear() { map.clear(); total = 0; }
  function stats() { return { entries: map.size, bytes: total }; }

  return { getLines, clear, stats };
}

module.exports = { createFileLinesCache };
