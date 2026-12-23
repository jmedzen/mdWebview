'use strict';
/**
 * 全文搜尋結果頁的「辭典詞條」（2026-12-23）：GET /api/dict-hits?q=般若&variants=1
 *
 * 規則和辭典面板的「模糊」相同：詞條名稱裡含有整個查詢字串就算符合，不查釋義內文。
 * 每部辭典最多回 PER_DICT 條，另給該部與全部的符合總數。
 * 次序：名稱完全相同 → 開頭相同 → 中間含有；同類裡短的在前，再依辭典原順序。
 * 名稱完全相同的附釋義開頭。
 */
const PER_DICT = 5;
const MAX_QUERY = 40;
const EXCERPT_CHARS = 110;
const EDGE_PUNCT = /^[\s「『（("“'‘【《〈]+|[\s」』）)"”'’】》〉，、。；：！？!?.,;:]+$/g;

/** 去掉頭尾標點與空白；太長回傳空字串。 */
function cleanQuery(q) {
  const t = String(q || '').replace(EDGE_PUNCT, '');
  return Array.from(t).length > MAX_QUERY ? '' : t;
}

/**
 * 在詞條名對照表（Map：字組代表字詞條名 → 條目陣列，lib/term-card.js headwordMap）裡找。
 * fold＝null 時不做字組比對，只認原字。回傳 [{ path, name, total, items }]，依辭典檔順序。
 */
function matchHeadwords(map, q, { fold = null, foldKey = s => s, perDict = PER_DICT } = {}) {
  const want = fold ? fold(q) : q;
  const pre = foldKey(q); // 對照表的鍵都換成代表字了，先用鍵篩掉絕大多數
  const dicts = new Map();
  for (const [key, entries] of map) {
    if (!key.includes(pre)) continue;
    for (const e of entries) {
      const hw = fold ? key : e.headword;
      const at = hw.indexOf(want);
      if (at < 0) continue;
      let d = dicts.get(e.relPath);
      if (!d) { d = { path: e.relPath, name: e.name, order: e.fi, items: [] }; dicts.set(e.relPath, d); }
      d.items.push({ e, rank: hw === want ? 0 : at === 0 ? 1 : 2 });
    }
  }
  return Array.from(dicts.values()).sort((a, b) => a.order - b.order).map(d => {
    d.items.sort((a, b) => a.rank - b.rank || a.e.headword.length - b.e.headword.length || a.e.ei - b.e.ei);
    return { path: d.path, name: d.name, total: d.items.length, items: d.items.slice(0, perDict) };
  });
}

/** deps：{ headwordMap, readDictExcerpt, fold, isVariantSearch, sendJSON, onError } */
function create(deps) {
  async function lookup(rawQ, variants) {
    const q = cleanQuery(rawQ);
    if (!q) return { q: '', total: 0, dicts: [] };
    const found = matchHeadwords(await deps.headwordMap(), q, { fold: variants ? deps.fold : null, foldKey: deps.fold });
    const dicts = await Promise.all(found.map(async d => ({
      path: d.path.startsWith('dict:') ? d.path : `dict:${d.path}`,
      name: d.name,
      total: d.total,
      items: await Promise.all(d.items.map(async ({ e, rank }) => {
        const out = { headword: e.headword, ei: e.ei, line: e.line };
        if (rank === 0) {
          out.exact = true;
          out.excerpt = await deps.readDictExcerpt(e.fullPath, e.offset, e.len, EXCERPT_CHARS).catch(() => '');
        }
        return out;
      })),
    })));
    return { q, total: dicts.reduce((n, d) => n + d.total, 0), dicts };
  }

  async function handle(req, res, query) {
    try {
      const data = await lookup(query && query.q, deps.isVariantSearch(query || {}));
      if (res.setHeader) res.setHeader('Cache-Control', 'private, max-age=300');
      deps.sendJSON(res, 200, data);
    } catch (err) {
      if (deps.onError) deps.onError(err);
      deps.sendJSON(res, 500, { error: 'Dictionary lookup failed' });
    }
  }

  return { lookup, handle };
}

module.exports = { create, cleanQuery, matchHeadwords, PER_DICT, MAX_QUERY };
