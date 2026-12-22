'use strict';
/**
 * 全文搜尋順便比對經名（檔名）。
 *
 * 只比對檔案清單上的名字，不讀任何檔案內容，所以很便宜（幾萬個檔也只是字串比對）。
 * 規則跟內文搜尋一致：
 *   - 寬鬆比對：經名與關鍵字都先去掉標點、空白（normalizeLooseTerm）
 *   - 字組比對（繁簡、異體）：兩邊都換成字組代表字（fold）再比
 *   - 英數不分大小寫；多個關鍵字（空白分開）時，每一個都要出現在經名裡
 * 排序：經名正好等於關鍵字 → 以關鍵字開頭 → 其他；同一級短的在前，再照檔案樹順序。
 * 目錄檔（0-索引、總目錄）排在所有經之後。
 * 只比對檔名本身，不比對資料夾名稱（不然搜「大正藏」會把整個資料夾的經都列成經名相符）。
 */

const { isCatalogFile } = require('./search-rank');

/**
 * @param {Array<{relPath:string,name:string}>} files 檔案清單（name 含 .md）
 * @param {string[]} terms 已切好的關鍵字（寬鬆模式時已正規化）
 * @param {{loose?:boolean, fold?:(s:string)=>string, normalize?:(s:string)=>string, limit?:number}} opts
 * @returns {{hits:Array<{file:string,fileName:string}>, total:number}}
 */
/** 經號前綴：T0235、X1234、A091a、B12 等，後面接空白。 */
const CATALOG_PREFIX_RE = /^[A-Za-z]{1,3}\d+[a-z]?[\s_-]+/;

function matchFileNames(files, terms, opts = {}) {
  const limit = opts.limit > 0 ? opts.limit : 50;
  const fold = typeof opts.fold === 'function' ? opts.fold : (s => s);
  const normalize = opts.loose && typeof opts.normalize === 'function' ? opts.normalize : (s => s);
  const norm = s => fold(normalize(String(s || ''))).toLowerCase();
  const keys = (terms || []).map(norm).filter(Boolean);
  if (!keys.length || !Array.isArray(files)) return { hits: [], total: 0 };
  const whole = keys.join('');
  const found = [];
  for (let i = 0; i < files.length; i++) {
    const f = files[i];
    const fileName = String(f.name || '').replace(/(?:\.md|\.page\.html)$/i, '');
    const n = norm(fileName);
    if (!n) continue;
    let ok = true;
    for (const k of keys) { if (!n.includes(k)) { ok = false; break; } }
    if (!ok) continue;
    // 排序時不看經號前綴（「T0235 金剛般若波羅蜜經」當作以「金剛」開頭）
    const bare = norm(fileName.replace(CATALOG_PREFIX_RE, '')) || n;
    const rank = bare === whole || n === whole ? 0 : bare.startsWith(keys[0]) ? 1 : 2;
    found.push({ file: f.relPath, fileName, rank, cat: isCatalogFile(f.relPath || f.name) ? 1 : 0, len: bare.length, i });
  }
  found.sort((a, b) => a.cat - b.cat || a.rank - b.rank || a.len - b.len || a.i - b.i);
  return {
    hits: found.slice(0, limit).map(h => ({ file: h.file, fileName: h.fileName })),
    total: found.length,
  };
}

module.exports = { matchFileNames };
