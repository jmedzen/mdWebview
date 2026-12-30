'use strict';
/**
 * @file lib/internal-library.js — 內部測試文章（只給「內測人員」與管理員讀）
 *
 * 文章放在和經論資料庫（mdRoot）、辭典都分開的資料夾：
 *   - 後台「網站與經文庫 › 內部測試文章」填的資料夾（settings.internalDir）
 *   - 沒填時 = 環境變數 INTERNAL_DIR（絕對路徑；相對路徑以 config.json 所在資料夾為準）
 *   - 都沒有 = config.json 所在資料夾下的 internal/（Docker：/data/internal → 主機 ./data/internal）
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
 * 後台的開關（settings.internalEnabled，沒設定過 = 開）關掉時，除了管理員的 status 以外都不提供內容；
 * 文章、註解、內測人員名單都不動，再打開就恢復。
 * 單機模式沒有帳號，這個功能不開放。
 */
const fs = require('fs');
const path = require('path');
const { APP_ROOT, CONFIG_PATH, IS_SINGLE_USER } = require('./constants');
const { config } = require('./config');
const { hasHiddenSegment, isMarkdownPath, isForbiddenContentRoot, isRealPathWithinRoot } = require('./utils');
const quietLog = require('./quiet-log');
const internalNotes = require('./internal-notes');
const { isPagePath, stripDocExt } = require('./html-page');

const PREFIX = 'internal:';
const ROUTE = '/api/internal/';
const DEFAULT_DIR_NAME = 'internal';
const SCAN_TTL_MS = 5000;
const MAX_FILES = 5000;
const MAX_DEPTH = 12;
const PRIVATE_CACHE = 'private, no-store';

const DIAGNOSE_MAX = 20000;
/** 會列出來的文章：.md，以及互動網頁 .page.html（一般 .html 不列，和經論資料庫一樣）。 */
const isDoc = name => isMarkdownPath(name) || isPagePath(name);

/** 相對路徑以 config.json 所在資料夾為準。 */
const toAbs = raw => path.resolve(path.dirname(path.resolve(CONFIG_PATH)), raw);
/** 後台沒填時用的資料夾：INTERNAL_DIR，再來是 config.json 旁的 internal/。 */
const defaultDir = () => toAbs(String(process.env.INTERNAL_DIR || '').trim() || DEFAULT_DIR_NAME);
const settingDir = () => (typeof config.settings.internalDir === 'string' ? config.settings.internalDir.trim() : '');
/** 內部文章資料夾的實際路徑（不保證存在）。 */
const internalDir = () => (settingDir() ? toAbs(settingDir()) : defaultDir());
/** 功能有沒有打開；沒設定過就是開。 */
const isEnabled = () => config.settings.internalEnabled !== false;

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
  // 換過資料夾或關掉功能以後，原本的 internal/ 裡可能還有文章，一樣不能送
  return [internalDir(), defaultDir(), toAbs(DEFAULT_DIR_NAME)].some(dir => isInside(lower(file), lower(dir)));
}

/** 把某個資料夾設成經論資料庫或辭典，會不會和內部文章資料夾重疊（後台存設定時檢查）。 */
function conflictsWithContentRoot(dir, own = internalDir()) {
  return !!dir && fs.existsSync(own) && overlaps(own, dir);
}

/** 這個資料夾不能放內部文章的原因；可以用回空字串。 */
function dirProblem(dir, mdRoot, dictionaryPath) {
  if (isForbiddenContentRoot(dir, null)) return '內部文章資料夾不能設在系統目錄';
  if (overlaps(dir, mdRoot)) return '內部文章資料夾和經論資料庫重疊，必須分開放';
  if (overlaps(dir, dictionaryPath)) return '內部文章資料夾和辭典資料夾重疊，必須分開放';
  return '';
}

/** 後台新填的資料夾多查一項：不可以包住程式或 config.json（資料庫、金鑰、草稿都在旁邊）。 */
function newDirProblem(dir, mdRoot, dictionaryPath) {
  if (overlaps(dir, CONFIG_PATH) || isInside(path.resolve(APP_ROOT), dir)) return '這個資料夾裡有網站的程式或設定檔，請另外建一個專用的資料夾';
  return dirProblem(dir, mdRoot, dictionaryPath);
}

/** 後台用：目前的開關與資料夾。 */
const settingsInfo = () => ({ enabled: isEnabled(), dir: internalDir(), defaultDir: defaultDir() });

/**
 * 後台存設定：先算出要改成什麼，還不寫入。
 * @param {{ internalEnabled?: boolean, internalDir?: string }} incoming 沒給的欄位不動
 * @param {{ mdRoot: string, dictionaryPath: string }} next 同一次儲存後的經論資料庫與辭典
 * @returns {{ error?: string, code?: string, field?: string, dirChanged: boolean, needsDir: boolean, dir: string, values: object }}
 */
function planSettings(incoming, next) {
  const { internalEnabled, internalDir: rawDir } = incoming;
  const bad = (error, code) => ({ error, code, field: 'internalDir' });
  if (internalEnabled !== undefined && typeof internalEnabled !== 'boolean') return { ...bad('欄位 internalEnabled 必須為布林值', 'INVALID_FIELD_TYPE'), field: 'internalEnabled' };
  if (rawDir !== undefined && typeof rawDir !== 'string') return bad('欄位 internalDir 必須為字串', 'INVALID_FIELD_TYPE');
  if (rawDir && rawDir.includes('\0')) return bad('資料夾路徑含有不能用的字元', 'INVALID_PATH');
  const values = {};
  let dir = internalDir();
  if (rawDir !== undefined) {
    const wanted = rawDir.trim() ? toAbs(rawDir.trim()) : defaultDir();
    // 和預設相同就存成空白：以後改環境變數仍然有效
    if (wanted !== dir) values.internalDir = wanted === defaultDir() ? '' : wanted;
    dir = wanted;
  }
  if (internalEnabled !== undefined && internalEnabled !== isEnabled()) values.internalEnabled = internalEnabled;
  const dirChanged = values.internalDir !== undefined;
  const enabled = internalEnabled === undefined ? isEnabled() : internalEnabled;
  const needsDir = dirChanged || (values.internalEnabled === true);
  if (needsDir) {
    const why = dirChanged ? newDirProblem(dir, next.mdRoot, next.dictionaryPath) : dirProblem(dir, next.mdRoot, next.dictionaryPath);
    if (why) return bad(why, 'FORBIDDEN_ROOT');
  }
  return { dirChanged, needsDir: needsDir && enabled, dir, values };
}

/** 要用的資料夾必須存在；create = true 時幫忙建立。回傳 null 或 { status, body }。 */
async function prepareDir(plan, create) {
  if (!plan.needsDir) return null;
  const fail = (status, error, code) => ({ status, body: { error, code, path: plan.dir, field: 'internalDir' } });
  try {
    if (!(await fs.promises.stat(plan.dir)).isDirectory()) return fail(400, `內部文章的路徑是檔案，不是資料夾："${plan.dir}"`, 'NOT_DIRECTORY');
    await fs.promises.access(plan.dir, fs.constants.R_OK | fs.constants.X_OK);
    return null;
  } catch (err) {
    if (err.code !== 'ENOENT') return fail(400, `伺服器讀不到內部文章的資料夾（${err.code || err.message}）："${plan.dir}"`, 'NOT_READABLE');
    if (!create) return fail(404, `內部文章的資料夾 "${plan.dir}" 不存在。`, 'DIR_NOT_FOUND');
  }
  try { await fs.promises.mkdir(plan.dir, { recursive: true }); return null; } catch (err) {
    return fail(400, `無法建立內部文章的資料夾（${err.code || err.message}）："${plan.dir}"`, 'MKDIR_FAILED');
  }
}

/** 「檢測路徑」：看填的資料夾能不能用、會列出幾篇，規則和目錄掃描相同（捷徑與點開頭的不算）。 */
async function diagnose(rawDir, roots) {
  const raw = String(rawDir || '').trim();
  const dir = raw && !raw.includes('\0') ? toAbs(raw) : defaultDir();
  const out = { path: dir, exists: false, isDir: false, readable: false, writable: false, count: 0, images: 0, links: 0, unreadable: 0, sampleNames: [], truncated: false,
    problem: dir === internalDir() ? dirProblem(dir, roots.mdRoot, roots.dictionaryPath) : newDirProblem(dir, roots.mdRoot, roots.dictionaryPath) };
  if (out.problem) return out; // 不能用的位置不列內容
  try { out.isDir = (await fs.promises.stat(dir)).isDirectory(); out.exists = true; } catch (err) {
    if (err.code !== 'ENOENT' && err.code !== 'ENOTDIR') out.exists = out.isDir = true; // 在，但沒有權限看
    return out;
  }
  if (!out.isDir) return out;
  const can = (p, mode) => fs.promises.access(p, mode).then(() => true, () => false);
  out.readable = await can(dir, fs.constants.R_OK | fs.constants.X_OK);
  out.writable = await can(dir, fs.constants.W_OK);
  if (!out.readable) return out;
  let seen = 0;
  const walk = async (cur, depth) => {
    let entries;
    try { entries = await fs.promises.readdir(cur, { withFileTypes: true }); } catch (_) { out.unreadable++; return; }
    for (const e of entries) {
      if (e.name.startsWith('.')) continue;
      if (++seen > DIAGNOSE_MAX || out.count >= MAX_FILES) { out.truncated = true; return; }
      const full = path.join(cur, e.name);
      if (e.isSymbolicLink()) out.links++;
      else if (e.isDirectory()) { if (depth < MAX_DEPTH) await walk(full, depth + 1); } else if (e.isFile() && isDoc(e.name)) {
        if (!(await can(full, fs.constants.R_OK))) { out.unreadable++; continue; }
        out.count++;
        if (out.sampleNames.length < 5) out.sampleNames.push(e.name);
      } else if (e.isFile() && /\.(png|jpe?g|webp|gif|svg|avif)$/i.test(e.name)) out.images++;
    }
  };
  await walk(dir, 0);
  return out;
}

/** 登入中的使用者可不可以讀內部文章。 */
function canRead(user) {
  return !!user && user.status === 'active' && (user.role === 'admin' || !!user.is_tester);
}

/**
 * @param {object} deps getUser(req)、getMdRoot()、getDictionaryPath()、getSectionIndex、sendJSON、
 *   search（lib/internal-search.js）、guardMutation、readBody（lib/accounts.js）、log(訊息, req)、
 *   handlers：{ render, sectionIndex, renderChunk, media, searchFile, htmlPage, htmlPageInfo }（server.js 的閱讀路由，多收一個 area 參數）
 */
function create(deps) {
  const { getUser, getMdRoot, getDictionaryPath, getSectionIndex, sendJSON, handlers, search, guardMutation, readBody, log } = deps;
  let scan = null; // { root, at, promise }

  /** 資料夾不能用的原因；可以用回空字串。 */
  function problem() {
    if (IS_SINGLE_USER) return '單機模式沒有帳號，不提供內部測試文章';
    return dirProblem(internalDir(), getMdRoot(), getDictionaryPath());
  }

  /** 目前可用的資料夾；不能用或還沒建立回 null。 */
  function root() {
    if (!isEnabled()) return null;
    const why = problem();
    if (why) {
      if (!IS_SINGLE_USER && fs.existsSync(internalDir())) quietLog.warn('Internal', `Internal library is off: ${why}`, null, { everyMs: 3600000 });
      return null;
    }
    const dir = internalDir();
    try { return fs.statSync(dir).isDirectory() ? dir : null; } catch (_) { return null; }
  }

  /**
   * `internal:夾/檔.md` 或 `internal:夾/檔.page.html` → { root, fsRel, relPath, resolved }；不合規則或沒有這個檔回 null。
   * 註解用這個；讀內文的路由用下面分開的 resolveMd、resolvePage，互動網頁才不會被當成 Markdown 送出。
   */
  function resolve(rawPath) {
    const p = String(rawPath || '');
    if (!p.startsWith(PREFIX) || p.includes('\0') || p.length > 1000) return null;
    const dir = root();
    if (!dir) return null;
    let fsRel = p.slice(PREFIX.length).replace(/\\/g, '/').split('/').map(s => s.trim()).filter(Boolean).join('/');
    if (!fsRel || fsRel.split('/').includes('..')) return null;
    if (!isDoc(fsRel)) fsRel += '.md';
    const resolved = path.resolve(dir, fsRel);
    const rel = path.relative(dir, resolved);
    if (!rel || !isInside(resolved, dir) || hasHiddenSegment(rel)) return null;
    try { if (!fs.lstatSync(resolved).isFile()) return null; } catch (_) { return null; }
    return { root: dir, fsRel, relPath: PREFIX + fsRel, resolved };
  }

  const resolveMd = p => (isPagePath(p) ? null : resolve(p));
  const resolvePage = p => (isPagePath(p) ? resolve(p) : null);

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
      } else if (e.isFile() && isDoc(e.name)) {
        let st;
        try { st = await fs.promises.stat(full); } catch (_) { continue; }
        counter.n++;
        const node = { type: 'file', name: stripDocExt(e.name), path: PREFIX + relPath, size: st.size, mtime: st.mtimeMs };
        if (isPagePath(e.name)) node.page = 1; // 互動網頁
        out.push(node);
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
    const walk = nodes => { for (const n of nodes) { if (n.type === 'directory') walk(n.children); else out.push({ relPath: n.path, name: n.name, fullPath: path.join(dir, n.path.slice(PREFIX.length)), size: n.size, mtime: n.mtime, page: !!n.page }); } };
    if (dir) walk(await tree());
    return out;
  }

  const countFiles = nodes => nodes.reduce((n, x) => n + (x.type === 'file' ? 1 : countFiles(x.children)), 0);

  // 交給 server.js 閱讀路由的一組做法：找檔、章節索引、圖片網址都換成內部的
  const area = {
    resolve: resolveMd,
    resolvePage,
    /** 直接打開互動網頁的檔案網址時，轉到閱讀器裡的那一篇（檔名放在 # 後面，不會送回伺服器）。 */
    readerUrl: relPath => `/#internal=${encodeURIComponent(relPath.slice(PREFIX.length)).replace(/%2F/g, '/')}`,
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
    // 關掉時：目錄說明「已關閉」讓側欄收起來，其他一律 404；管理員的 status 照常
    if (!isEnabled() && !(name === 'status' && user.role === 'admin')) return name === 'tree' && get ? sendJSON(res, 200, { enabled: false, tree: [], notes: {} }) : notFound();
    if (name === 'tree' && get) {
      const list = await files();
      await internalNotes.followMoves(list);
      sendJSON(res, 200, { enabled: true, tree: await tree(), notes: internalNotes.counts(), unread: internalNotes.unread(user) });
      if (root()) search.ensure(list); // 有人打開目錄就先把全文索引準備好
      return;
    }
    if (internalNotes.isRoute(name)) return internalNotes.handle(req, res, name, query, { user, resolve, files, sendJSON, guardMutation, readBody, log });
    if (name === 'search' && get) {
      const r = await search.search(await files(), query);
      return sendJSON(res, r.status, r.body);
    }
    if (name === 'render' && get) return handlers.render(req, res, query, area);
    if (name === 'section-index' && get) return handlers.sectionIndex(req, res, query, area);
    if (name === 'render-chunk' && get) return handlers.renderChunk(req, res, query, area);
    if (name === 'search-file' && get) return handlers.searchFile(req, res, query, area);
    if (name === 'html-page' && get) return handlers.htmlPage(req, res, query, area);
    if (name === 'html-page/info' && get) return handlers.htmlPageInfo(req, res, query, area);
    if (name === 'media' && (get || req.method === 'HEAD')) return handlers.media(req, res, query, area);
    if (name === 'status' && get && user.role === 'admin') {
      const dir = internalDir();
      return sendJSON(res, 200, { enabled: isEnabled(), dir, exists: fs.existsSync(dir), problem: problem(), files: countFiles(await tree()), index: search.status() });
    }
    return notFound();
  }

  return { isRoute, handle, resolve, tree, files, root, problem, area };
}

module.exports = { create, internalDir, isEnabled, settingsInfo, planSettings, prepareDir, diagnose, isInternalFile, conflictsWithContentRoot, canRead, overlaps, PREFIX, ROUTE };
