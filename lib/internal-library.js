'use strict';
/**
 * @file lib/internal-library.js — 內部測試文章（只給「內測人員」與管理員讀）
 *
 * 文章放在和經論資料庫（mdRoot）、辭典都分開的資料夾：
 *   - 環境變數 INTERNAL_DIR（絕對路徑；相對路徑以 config.json 所在資料夾為準）
 *   - 沒設定時 = config.json 所在資料夾下的 internal/（Docker：/data/internal → 主機 ./data/internal）
 *
 * 安全原則（改這裡以前先看）：
 *   1. 內部文章只從 /api/internal/* 送出。每個請求先查身分，不是內測人員或管理員一律 404，
 *      和不存在的網址看起來一樣。
 *   2. 前端用 `internal:` 開頭的路徑稱呼內部文章，但 server.js 的 resolveRoot／resolveMdPath
 *      **不認得**這個字首，也不可以加進去：朗讀、引用、分享圖、預先下載等公開 API 都靠它們找檔，
 *      加了就會把內部文章送給任何人（2026-12-29 實測過）。
 *   3. 回應一律 `private, no-store`；存取日誌不記查詢字串（檔名會進熱門推薦）。
 *   4. 資料夾不可以和經論資料庫、辭典互相包含；有衝突時整個功能關掉。
 *   5. 捷徑（symlink）、點開頭的檔案與資料夾不列也不送。
 * 單機模式沒有帳號，這個功能不開放。
 */
const fs = require('fs');
const path = require('path');
const { CONFIG_PATH, IS_SINGLE_USER } = require('./constants');
const { hasHiddenSegment, isMarkdownPath, isForbiddenContentRoot, isRealPathWithinRoot } = require('./utils');
const quietLog = require('./quiet-log');
const internalNotes = require('./internal-notes');

const PREFIX = 'internal:';
const ROUTE = '/api/internal/';
const DEFAULT_DIR_NAME = 'internal';
const SCAN_TTL_MS = 5000;
const MAX_FILES = 5000;
const MAX_DEPTH = 12;
const PRIVATE_CACHE = 'private, no-store';

/** 內部文章資料夾的實際路徑（不保證存在）。 */
function internalDir(env = process.env) {
  const base = path.dirname(path.resolve(CONFIG_PATH));
  const raw = String(env.INTERNAL_DIR || '').trim();
  if (!raw) return path.join(base, DEFAULT_DIR_NAME);
  return path.isAbsolute(raw) ? path.resolve(raw) : path.resolve(base, raw);
}

function isInside(child, parent) {
  const rel = path.relative(parent, child);
  return rel === '' || (rel !== '..' && !rel.startsWith('..' + path.sep) && !path.isAbsolute(rel));
}

/** 兩個路徑互相包含（或相同）；同時比對實際位置，捷徑也算。 */
function overlaps(a, b) {
  if (!a || !b) return false;
  const real = p => { try { return fs.realpathSync(p); } catch (_) { return path.resolve(p); } };
  const pairs = [[path.resolve(a), path.resolve(b)], [real(a), real(b)]];
  return pairs.some(([x, y]) => isInside(x, y) || isInside(y, x));
}

/** 靜態檔案路由用：這個檔案在內部資料夾裡（程式目錄旁的 internal/ 不能被當成網站檔案送出）。 */
function isInternalFile(file) {
  const lower = p => path.resolve(p).toLowerCase(); // macOS 的檔名不分大小寫
  return isInside(lower(file), lower(internalDir()));
}

/** 把某個資料夾設成經論資料庫或辭典，會不會和內部文章資料夾重疊（後台存設定時檢查）。 */
function conflictsWithContentRoot(dir) {
  const own = internalDir();
  return !!dir && fs.existsSync(own) && overlaps(own, dir);
}

/** 登入中的使用者可不可以讀內部文章。 */
function canRead(user) {
  return !!user && user.status === 'active' && (user.role === 'admin' || !!user.is_tester);
}

/**
 * @param {object} deps getUser(req)、getMdRoot()、getDictionaryPath()、getSectionIndex、sendJSON、
 *   search（lib/internal-search.js）、guardMutation、readBody（lib/accounts.js）、log(訊息, req)、
 *   handlers：{ render, sectionIndex, renderChunk, media, searchFile }（server.js 的閱讀路由，多收一個 area 參數）
 */
function create(deps) {
  const { getUser, getMdRoot, getDictionaryPath, getSectionIndex, sendJSON, handlers, search, guardMutation, readBody, log } = deps;
  let scan = null; // { root, at, promise }

  /** 資料夾不能用的原因；可以用回空字串。 */
  function problem() {
    const dir = internalDir();
    if (IS_SINGLE_USER) return '單機模式沒有帳號，不提供內部測試文章';
    if (isForbiddenContentRoot(dir, null)) return '內部文章資料夾不能設在系統目錄';
    if (overlaps(dir, getMdRoot())) return '內部文章資料夾和經論資料庫重疊，必須分開放';
    if (overlaps(dir, getDictionaryPath())) return '內部文章資料夾和辭典資料夾重疊，必須分開放';
    return '';
  }

  /** 目前可用的資料夾；不能用或還沒建立回 null。 */
  function root() {
    const why = problem();
    if (why) {
      if (!IS_SINGLE_USER && fs.existsSync(internalDir())) quietLog.warn('Internal', `Internal library is off: ${why}`, null, { everyMs: 3600000 });
      return null;
    }
    const dir = internalDir();
    try { return fs.statSync(dir).isDirectory() ? dir : null; } catch (_) { return null; }
  }

  /** `internal:夾/檔.md` → { root, fsRel, relPath, resolved }；不合規則或沒有這個檔回 null。 */
  function resolve(rawPath) {
    const p = String(rawPath || '');
    if (!p.startsWith(PREFIX) || p.includes('\0') || p.length > 1000) return null;
    const dir = root();
    if (!dir) return null;
    let fsRel = p.slice(PREFIX.length).replace(/\\/g, '/').split('/').map(s => s.trim()).filter(Boolean).join('/');
    if (!fsRel || fsRel.split('/').includes('..')) return null;
    if (!isMarkdownPath(fsRel)) fsRel += '.md';
    const resolved = path.resolve(dir, fsRel);
    const rel = path.relative(dir, resolved);
    if (!rel || !isInside(resolved, dir) || hasHiddenSegment(rel)) return null;
    try { if (!fs.lstatSync(resolved).isFile()) return null; } catch (_) { return null; }
    return { root: dir, fsRel, relPath: PREFIX + fsRel, resolved };
  }

  async function scanDir(dir, rel, depth, counter) {
    let entries;
    try { entries = await fs.promises.readdir(dir, { withFileTypes: true }); } catch (err) {
      quietLog.warn('Internal', 'An internal folder could not be read', err);
      return [];
    }
    const out = [];
    for (const e of entries) {
      if (e.name.startsWith('.') || counter.n >= MAX_FILES) continue;
      const full = path.join(dir, e.name);
      const relPath = rel ? `${rel}/${e.name}` : e.name;
      if (e.isDirectory()) {
        if (depth >= MAX_DEPTH) continue;
        const children = await scanDir(full, relPath, depth + 1, counter);
        if (children.length) out.push({ type: 'directory', name: e.name, path: PREFIX + relPath, children });
      } else if (e.isFile() && isMarkdownPath(e.name)) {
        let st;
        try { st = await fs.promises.stat(full); } catch (_) { continue; }
        counter.n++;
        out.push({ type: 'file', name: e.name.replace(/\.md$/i, ''), path: PREFIX + relPath, size: st.size, mtime: st.mtimeMs });
      }
    }
    return out.sort((a, b) => (a.type === b.type ? a.name.localeCompare(b.name, 'zh-Hant', { numeric: true }) : a.type === 'directory' ? -1 : 1));
  }

  /** 目錄樹（短時間內重複要就用同一份）。 */
  function tree() {
    const dir = root();
    if (!dir) return Promise.resolve([]);
    if (!scan || scan.root !== dir || Date.now() - scan.at > SCAN_TTL_MS) scan = { root: dir, at: Date.now(), promise: scanDir(dir, '', 0, { n: 0 }) };
    return scan.promise;
  }

  /** 目錄樹攤平成檔案清單，給全文索引用。 */
  async function files() {
    const dir = root();
    const out = [];
    const walk = nodes => { for (const n of nodes) { if (n.type === 'directory') walk(n.children); else out.push({ relPath: n.path, name: n.name, fullPath: path.join(dir, n.path.slice(PREFIX.length)), size: n.size, mtime: n.mtime }); } };
    if (dir) walk(await tree());
    return out;
  }

  const countFiles = nodes => nodes.reduce((n, x) => n + (x.type === 'file' ? 1 : countFiles(x.children)), 0);

  // 交給 server.js 閱讀路由的一組做法：找檔、章節索引、圖片網址都換成內部的
  const area = {
    resolve,
    getSectionIndex,
    /** 文章裡的圖片改走要登入的路由（渲染程式寫的是公開的 /api/media）。 */
    rewriteHtml: html => html.replace(/(\ssrc=["'])\/api\/media\?/g, `$1${ROUTE}media?`),
    /** 圖片：doc 是引用它的文章；回傳 { root, docPath }。 */
    media(docPath) {
      const dir = root();
      const doc = String(docPath || '');
      if (!dir || !doc.startsWith(PREFIX)) return null;
      return { root: dir, docPath: doc.slice(PREFIX.length), isWithin: p => isRealPathWithinRoot(dir, p) };
    }
  };

  /** 之後不論哪個處理函式寫標頭，快取一律改成只留在這位使用者手上、不存檔。 */
  function lockCache(res) {
    const writeHead = res.writeHead;
    res.writeHead = function (status, ...rest) {
      const i = rest.findIndex(x => x && typeof x === 'object');
      const headers = i >= 0 ? Object.assign({}, rest[i]) : {};
      for (const k of Object.keys(headers)) if (k.toLowerCase() === 'cache-control') delete headers[k];
      headers['Cache-Control'] = PRIVATE_CACHE;
      headers['X-Robots-Tag'] = 'noindex, nofollow';
      if (i >= 0) rest[i] = headers; else rest.push(headers);
      res.removeHeader('Cache-Control');
      return writeHead.call(res, status, ...rest);
    };
  }

  const isRoute = pathname => pathname.startsWith(ROUTE);

  async function handle(req, res, pathname, query) {
    const user = getUser(req);
    lockCache(res);
    const notFound = () => sendJSON(res, 404, { error: 'Not found' });
    if (IS_SINGLE_USER || !canRead(user)) return notFound();
    const get = req.method === 'GET';
    const name = pathname.slice(ROUTE.length);
    if (name === 'tree' && get) {
      const list = await files();
      internalNotes.followMoves(list.map(f => f.relPath));
      sendJSON(res, 200, { tree: await tree(), notes: internalNotes.counts() });
      if (root()) search.ensure(list); // 有人打開目錄就先把全文索引準備好
      return;
    }
    if (internalNotes.isRoute(name)) return internalNotes.handle(req, res, name, query, { user, resolve, sendJSON, guardMutation, readBody, log });
    if (name === 'search' && get) {
      const r = await search.search(await files(), query);
      return sendJSON(res, r.status, r.body);
    }
    if (name === 'render' && get) return handlers.render(req, res, query, area);
    if (name === 'section-index' && get) return handlers.sectionIndex(req, res, query, area);
    if (name === 'render-chunk' && get) return handlers.renderChunk(req, res, query, area);
    if (name === 'search-file' && get) return handlers.searchFile(req, res, query, area);
    if (name === 'media' && (get || req.method === 'HEAD')) return handlers.media(req, res, query, area);
    if (name === 'status' && get && user.role === 'admin') {
      const dir = internalDir();
      return sendJSON(res, 200, { dir, exists: fs.existsSync(dir), problem: problem(), files: countFiles(await tree()), index: search.status() });
    }
    return notFound();
  }

  return { isRoute, handle, resolve, tree, root, problem, area };
}

module.exports = { create, internalDir, isInternalFile, conflictsWithContentRoot, canRead, overlaps, PREFIX, ROUTE };
