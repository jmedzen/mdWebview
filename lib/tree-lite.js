'use strict';
/**
 * 精簡版經目（GET /api/tree-lite）。
 *
 * 完整的 /api/tree 每個節點都帶 path（等於上層 path＋名稱）與 type（有沒有 children 就知道），
 * 8 千多篇的經目原始 JSON 約 1.5 MB，其中一半是重複的路徑字串。精簡版只留
 * name／children（資料夾）或 name／size／mtime（檔案），前端再用 MdwFileTree.expandLite()
 * 補回 path 與 type，得到與 /api/tree 完全相同的結構。
 *
 * /api/tree 保留不動：舊版前端（還沒更新的 PWA）仍讀它。
 */

const liteCache = new WeakMap();

function toLite(nodes) {
  if (!Array.isArray(nodes)) return [];
  return nodes.map((n) => {
    if (n.type === 'directory') return { name: n.name, children: toLite(n.children) };
    const out = { name: n.name, size: n.size };
    if (n.mtime) out.mtime = n.mtime;
    if (n.page) out.page = 1; // 互動網頁：副檔名是 .page.html，不是 .md
    return out;
  });
}

/** 同一個 tree 物件只轉一次（回傳同一個物件，sendJSONCached 也就只序列化、壓縮一次）。 */
function liteTreeFor(tree) {
  if (!tree || typeof tree !== 'object') return toLite(tree);
  let lite = liteCache.get(tree);
  if (!lite) { lite = toLite(tree); liteCache.set(tree, lite); }
  return lite;
}

module.exports = { toLite, liteTreeFor };
