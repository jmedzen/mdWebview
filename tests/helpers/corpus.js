'use strict';

/**
 * 經文資料（語料）是否存在的判斷，給需要真實經文庫的測試用。
 *
 * 雲端沙盒與 CI 沒有經文庫（config.json 的 settings.mdRoot 指向使用者 Mac 上的
 * 大覺藏集，倉庫內的 md/ 是空的），這些測試會因為讀不到檔案而 404 失敗，
 * 但那不是程式錯誤。用法：
 *
 *   test('名稱', { skip: skipUnlessCorpus(SMALL_FILE_REL) }, async () => { ... });
 *
 * 經文存在時回傳 false，測試照常執行；缺少時回傳說明字串，node:test 把它記為 skipped。
 * 路徑解析與伺服器相同：一般路徑相對於 mdRoot（MD_ROOT > config.json > <repo>/md），
 * `dict:` 開頭的路徑相對於辭典目錄（需開啟辭典功能）。
 */
const fs = require('node:fs');
const path = require('node:path');
const { resolveTestMdRoot } = require('./md-root');

function corpusFilePath(rel) {
  if (rel.startsWith('dict:')) {
    const dictRoot = require('../../lib/config').getDictionaryPath();
    return dictRoot ? path.join(dictRoot, rel.slice(5)) : null;
  }
  return path.join(resolveTestMdRoot(), rel);
}

function hasCorpusFile(rel) {
  const p = corpusFilePath(rel);
  try {
    return !!p && fs.statSync(p).isFile();
  } catch (_) {
    return false;
  }
}

/** 經文庫裡至少有一個 .md 檔。 */
function hasAnyCorpus(root = resolveTestMdRoot()) {
  const walk = (dir, depth) => {
    let entries;
    try { entries = fs.readdirSync(dir, { withFileTypes: true }); } catch (_) { return false; }
    for (const e of entries) {
      if (e.name.startsWith('.')) continue;
      if (e.isFile() && e.name.endsWith('.md')) return true;
    }
    if (depth >= 6) return false;
    return entries.some(e => !e.name.startsWith('.') && e.isDirectory() && walk(path.join(dir, e.name), depth + 1));
  };
  return walk(root, 0);
}

/**
 * 不傳參數：經文庫完全沒有 .md 時跳過。
 * 傳入相對路徑：任一檔案不存在就跳過。
 * @returns {false|string} 給 node:test 的 skip 選項
 */
function skipUnlessCorpus(...rels) {
  if (rels.length === 0) {
    return hasAnyCorpus() ? false : '缺經文資料：經文庫沒有任何 .md（雲端沙盒正常，請在有經文庫的 Mac 上跑）';
  }
  const missing = rels.filter(rel => !hasCorpusFile(rel));
  return missing.length === 0 ? false : `缺經文資料：${missing.join('、')}（雲端沙盒正常，請在有經文庫的 Mac 上跑）`;
}

module.exports = { corpusFilePath, hasCorpusFile, hasAnyCorpus, skipUnlessCorpus };
