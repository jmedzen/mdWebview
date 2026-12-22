'use strict';
/**
 * 常用經名對照表的伺服器端：依「目前的檔案樹＋目前的表」建索引（快取），以及三支 API。
 * 解析與配對的規則在 lib/sutra-names.js；server.js 只留路由與接線。
 *
 *   GET  /api/sutra-names              { names: [[本經路徑, 常用名稱…]] }，首頁與側欄比對用
 *   GET  /api/related-texts?file=路徑   { related: { main, lectures, commentaries, alts } | null }
 *   GET  /api/admin/sutra-names        後台：目前的表、內建的表、找不到的檔案
 *   POST /api/admin/sutra-names        { text, check }；check 只檢查不儲存
 */

const sutraNames = require('./sutra-names');

function create(deps) {
  const { getSettings, saveConfig, getTree, flattenTree, fold, requireAdmin, sendJSON, sendJSONCached, readBody, onChange, log, logError } = deps;
  let memo = { tree: null, text: null, index: null, pub: null };

  const currentText = () => {
    const t = getSettings().sutraNames;
    return typeof t === 'string' && t.trim() ? t : sutraNames.DEFAULT_TEXT;
  };
  const buildFor = (tree, text) => sutraNames.build(text, flattenTree(tree).map(f => f.relPath), { fold });

  /** 檔案樹或表換了才重建（約 7,500 篇 0.2 秒）。 */
  function indexFor(tree) {
    const text = currentText();
    if (memo.tree !== tree || memo.text !== text) {
      const index = buildFor(tree, text);
      memo = { tree, text, index, pub: { names: index.publicNames() } };
    }
    return memo.index;
  }

  /**
   * 全文搜尋的經名相符：查詢正好是常用名稱時本經排第一並標 main。
   * files 是這次搜尋範圍裡的檔案；本經不在範圍裡就不加。回傳 { hits, added }。
   */
  function pinHits(tree, q, hits, files, limit) {
    const mains = indexFor(tree).mainsFor(q);
    if (!mains.length) return { hits, added: 0 };
    const inScope = new Set(files.map(f => f.relPath));
    const use = mains.filter(p => inScope.has(`${p}.md`));
    const had = new Set(hits.map(h => h.file));
    return { hits: sutraNames.pinMains(hits, use, limit), added: use.filter(p => !had.has(`${p}.md`)).length };
  }

  function adminState(index) {
    const text = currentText();
    return { text, isDefault: text === sutraNames.DEFAULT_TEXT, defaultText: sutraNames.DEFAULT_TEXT, count: index.entries.length, problems: index.problems };
  }

  const PATHS = new Set(['/api/sutra-names', '/api/related-texts', '/api/admin/sutra-names']);
  /** 這條路徑是不是這個模組的。 */
  const owns = pathname => PATHS.has(pathname);

  async function handle(req, res, pathname, query) {
    try {
      await route(req, res, pathname, query);
    } catch (err) {
      logError(`${pathname} failed`, err, req);
      if (!res.headersSent) sendJSON(res, 500, { error: '讀取經名對照表失敗' });
    }
  }

  async function route(req, res, pathname, query) {
    const admin = pathname === '/api/admin/sutra-names';
    if (admin && !requireAdmin(req, res, sendJSON)) return;
    if (req.method !== 'GET' && !(admin && req.method === 'POST')) return sendJSON(res, 405, { error: 'Method not allowed' });
    const tree = await getTree();
    const index = indexFor(tree);
    if (pathname === '/api/sutra-names') return sendJSONCached(req, res, memo.pub);
    if (pathname === '/api/related-texts') return sendJSON(res, 200, { related: index.relatedFor(String((query && query.file) || '')) });
    if (req.method === 'GET') return sendJSON(res, 200, adminState(index));
    const data = await readBody(req, res);
    if (data === null) return;
    const text = String(data.text === undefined ? '' : data.text).replace(/\r\n?/g, '\n');
    if (!text.trim()) return sendJSON(res, 400, { error: '對照表是空的。要回到內建的表，請按「回復預設」。' });
    if (Buffer.byteLength(text) > sutraNames.MAX_TEXT) return sendJSON(res, 400, { error: '對照表太長（上限 100 KB）' });
    if (data.check === true) {
      const draft = buildFor(tree, text);
      return sendJSON(res, 200, { count: draft.entries.length, problems: draft.problems });
    }
    const settings = getSettings();
    // 和內建的一樣就不存，之後升版時內建的表更新了才跟得上
    if (text === sutraNames.DEFAULT_TEXT) delete settings.sutraNames;
    else settings.sutraNames = text;
    saveConfig();
    onChange();
    const next = indexFor(tree);
    log(`Sutra names saved: ${next.entries.length} entries, ${next.problems.length} problems`, req);
    sendJSON(res, 200, Object.assign({ ok: true }, adminState(next)));
  }

  return { owns, handle, pinHits };
}

module.exports = { create };
