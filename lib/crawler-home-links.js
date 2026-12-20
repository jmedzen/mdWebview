'use strict';
/**
 * lib/crawler-home-links.js — 給搜尋引擎看的首頁（server.js §8 handleCrawlerSsr 的 Mode A）
 * 「精選推薦經文」連結。
 *
 * 後台推薦清單（suggestList.adminList）常是從麵包屑貼上的文字，例如
 * 「01-大正藏 / 03般若部類 / T0251《般若波羅蜜多心經》」：有「 / 」、可能沒有 .md、
 * 也可能是資料夾。網站的推薦卡片（/api/suggest-list）會先整理，爬蟲首頁以前直接拿原字串
 * 做成 ?file=，Google 就爬到一堆 404。這裡用同樣的整理規則，再到磁碟確認：
 *   - 是經文檔 → /?file=<含 .md 的路徑>
 *   - 是資料夾 → /?dir=<路徑>
 *   - 都不是（已改名、刪除）→ 不列
 */
const fs = require('fs');
const path = require('path');

/** 與 server.js handleSuggestList 相同：反斜線轉斜線、每段去頭尾空白、去掉空段。 */
function normalizeSuggestPath(p) {
  return String(p == null ? '' : p)
    .replace(/\\/g, '/')
    .split('/')
    .map(s => s.trim())
    .filter(Boolean)
    .join('/');
}

/**
 * @param {Object}   deps
 * @param {Function} deps.getMdRoot        - 經文根目錄
 * @param {Function} deps.resolveMdPath    - server.js 的經文路徑解析（含越界、隱藏檔檢查）
 * @param {Function} deps.hasHiddenSegment - lib/utils.js
 */
function create({ getMdRoot, resolveMdPath, hasHiddenSegment }) {
  function isFile(p) { try { return fs.statSync(p).isFile(); } catch (_) { return false; } }
  function isDir(p) { try { return fs.statSync(p).isDirectory(); } catch (_) { return false; } }

  /** @returns {{ param: 'file'|'dir', path: string, name: string } | null} */
  function resolveSuggestLink(item) {
    const p = normalizeSuggestPath(item);
    if (!p || p.includes('\0') || p.startsWith('dict:')) return null;

    const md = resolveMdPath(p);
    if (md && isFile(md.resolved)) {
      return { param: 'file', path: md.relPath, name: path.posix.basename(md.relPath).replace(/\.md$/i, '') };
    }

    const root = getMdRoot();
    if (!root) return null;
    const resolved = path.resolve(root, p);
    const rel = path.relative(root, resolved);
    if (!rel || rel.startsWith('..') || path.isAbsolute(rel) || hasHiddenSegment(rel)) return null;
    if (isDir(resolved)) {
      return { param: 'dir', path: p, name: p.split('/').pop() };
    }
    return null;
  }

  /** 整理後去重，最多 limit 筆。 */
  function buildLinks(list, limit = 15) {
    const out = [];
    const seen = new Set();
    for (const item of Array.isArray(list) ? list : []) {
      if (out.length >= limit) break;
      const link = resolveSuggestLink(item);
      if (!link) continue;
      const key = link.param + ':' + link.path;
      if (seen.has(key)) continue;
      seen.add(key);
      out.push(link);
    }
    return out;
  }

  return { resolveSuggestLink, buildLinks };
}

module.exports = { create, normalizeSuggestPath };
