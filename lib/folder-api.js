'use strict';
/**
 * @file lib/folder-api.js — 資料夾總覽與分享整個資料夾 API
 *
 * 原 server.js §18 中段：/D… 短網址、資料夾分享連結、資料夾早安圖、/api/file-brief。
 * 純函式在 lib/folder-overview.js、lib/folder-card.js。
 * 原封不動從 server.js 搬出（2026-12）。server.js 啟動時以 create(deps) 建立一次，
 * 需要的 server.js 工具從 deps 傳進來；server.js 留同名轉接函式，呼叫端不用改。
 */
const folderCard = require('./folder-card');
const folderOverview = require('./folder-overview');
const fs = require('fs');

function create(deps) {
  const { Logger, SECURITY_HEADERS, config, escapeHtmlString, getBaseUrl, isCrawlerRequest, isRealPathWithinRoot, listMdFilesForQr, resolveMdPath, sendIndexWithShareOg, sendJSON } = deps;

// ── 資料夾總覽與分享整個資料夾（lib/folder-overview.js、lib/folder-card.js） ──────────
/** 資料夾路徑正規化（去頭尾斜線、空段、NFC）；有 ..、隱藏段或 \0 回 null。 */
function normalizeDirParam(dir) {
  const d = String(dir || '').replace(/\\/g, '/').split('/').map(s => s.trim()).filter(Boolean).join('/').normalize('NFC');
  if (!d || d.includes('\0') || d.split('/').some(s => s === '..' || s.startsWith('.'))) return null;
  return d;
}

/**
 * 資料夾裡（含子資料夾）的經文，依路徑排序；資料夾不存在回空陣列。回傳的陣列是共用的，不要改它。
 * 這條路不經 /api/ 限速，所以同一份經文清單只整理一次：先查有沒有這個資料夾，
 * 有才整理，整理過的留著，直到清單重掃（listMdFilesForQr 換新陣列）為止。
 */
const dirFilesCache = new WeakMap(); // 經文清單 -> Map<資料夾, 路徑陣列 | null（還沒整理）>
const pathOrder = new Intl.Collator('zh-Hant');
async function listDirFiles(dir) {
  const files = await listMdFilesForQr();
  let dirs = dirFilesCache.get(files);
  if (!dirs) {
    dirs = new Map();
    for (const f of files) {
      if (!f || !f.relPath) continue;
      const p = String(f.relPath).normalize('NFC');
      for (let i = p.indexOf('/'); i > 0; i = p.indexOf('/', i + 1)) dirs.set(p.slice(0, i), null);
    }
    dirFilesCache.set(files, dirs);
  }
  if (!dirs.has(dir)) return [];
  let list = dirs.get(dir);
  if (!list) {
    const prefix = dir + '/';
    list = files.filter(f => f && f.relPath).map(f => String(f.relPath).normalize('NFC'))
      .filter(p => p.startsWith(prefix)).sort(pathOrder.compare);
    dirs.set(dir, list);
  }
  return list;
}

/** 卡片與預覽用的資料夾摘要。 */
async function folderSummary(dir) {
  const paths = await listDirFiles(dir);
  if (!paths.length) return null;
  const segs = dir.split('/');
  const strip = s => s.replace(/^(?:\d+-(?=[^\d\s-])|(?:[A-Z]|CC|GA|GB|JB|LC|TX|YP|ZS|ZW)?\d*-?(?=[^\x00-\x7F]))/, ''); // 和 folder-view.js folderDisplayName 同一條規則
  const items = paths.slice(0, 16).map(p => folderOverview.parseName(p.split('/').pop()));
  return { name: strip(segs[segs.length - 1]), parent: segs.length > 1 ? strip(segs[segs.length - 2]) : '', count: paths.length, items };
}

/**
 * GET /D<14 碼>：分享整個資料夾的短連結。用經文清單推出所有資料夾反查，302 到 /?dir=…；
 * 找不到（改名、刪除）回首頁。和 /F 一樣用 302。
 */
async function handleShortDirRedirect(req, res, parsed) {
  let location = '/';
  let dir = null;
  try {
    dir = folderOverview.resolveDir(await listMdFilesForQr(), parsed.code);
    if (dir) location = `/?dir=${encodeURIComponent(dir)}`;
  } catch (err) {
    Logger.warn('ShareLink', `Folder short link lookup failed: ${err && err.message ? err.message : err}`, req);
  }
  if (req.method === 'GET') Logger.info('ShareLink', `Folder short link ${parsed.code} -> ${dir || 'home (not found)'}`, req, { dir, code: parsed.code });
  res.writeHead(302, Object.assign({ Location: location, 'Cache-Control': 'no-store' }, SECURITY_HEADERS));
  res.end();
}

/** /?dir=…：首頁 HTML，og 換成這個資料夾（標題、前幾部經名、資料夾預覽圖）。讀者與爬蟲同一份。 */
async function handleDirShareLink(req, res, query) {
  const dir = normalizeDirParam(query.dir);
  let og = null;
  let crawlBody = null;
  try {
    const sum = dir && await folderSummary(dir);
    if (sum) {
      const baseUrl = getBaseUrl(req, config.settings.siteUrl);
      const site = config.settings.siteName || 'mdWebview';
      const titles = sum.items.slice(0, 6).map(i => i.title).join('、');
      og = {
        title: `${sum.name}（共 ${sum.count} 部）— ${site}`,
        desc: `${titles}${sum.count > 6 ? '……' : ''}`,
        img: folderCard.available() ? `${baseUrl}/api/folder-card.jpg?dir=${encodeURIComponent(dir)}` : `${baseUrl}/og-preview.png`,
        url: `${baseUrl}/?dir=${encodeURIComponent(dir)}`,
        canonical: true
      };
      const isBot = isCrawlerRequest(req, query);
      if (req.method === 'GET') Logger.info('ShareLink', `Access folder: "${dir}"`, req, { dir, isBot });
      // 爬蟲：直接在頁面裡放子資料夾與經目連結（讀者照常由前端畫總覽）。
      // 清單來自 listMdFilesForQr 的 10 分鐘快取，和 sitemap 同一份經文清單，不另外掃磁碟。
      if (isBot) crawlBody = folderCrawlerBody(dir, sum.name, await listDirFiles(dir), baseUrl);
    }
  } catch (err) {
    Logger.warn('ShareLink', `Folder share page failed: ${err && err.message ? err.message : err}`, req);
  }
  return sendIndexWithShareOg(req, res, og, crawlBody);
}

/** 爬蟲版資料夾總覽：子資料夾（連到 /?dir=）＋直屬經文（連到 /?file=）。 */
function folderCrawlerBody(dir, name, paths, baseUrl) {
  const base = escapeHtmlString(baseUrl);
  const prefix = dir + '/';
  const subs = new Map();
  const direct = [];
  for (const p of paths) {
    const rest = p.slice(prefix.length);
    const slash = rest.indexOf('/');
    if (slash < 0) direct.push(p);
    else {
      const sub = rest.slice(0, slash);
      subs.set(sub, (subs.get(sub) || 0) + 1);
    }
  }
  const segs = dir.split('/');
  let h = '<div class="crawler-folder-content" style="max-width:860px;margin:32px auto;padding:24px;line-height:1.8;">';
  h += `<nav><a href="${base}/">首頁</a>`;
  for (let i = 0; i < segs.length - 1; i++) {
    h += ` › <a href="${base}/?dir=${encodeURIComponent(segs.slice(0, i + 1).join('/'))}">${escapeHtmlString(segs[i])}</a>`;
  }
  h += '</nav>';
  h += `<h1>${escapeHtmlString(name)}（共 ${paths.length} 部）</h1>`;
  if (subs.size) {
    h += '<h2>子資料夾</h2><ul>';
    for (const [sub, n] of subs) {
      h += `<li><a href="${base}/?dir=${encodeURIComponent(prefix + sub)}">${escapeHtmlString(sub)}</a>（${n} 部）</li>`;
    }
    h += '</ul>';
  }
  if (direct.length) {
    h += '<h2>經目</h2><ul>';
    for (const p of direct) {
      const it = folderOverview.parseName(p.split('/').pop());
      h += `<li><a href="${base}/?file=${encodeURIComponent(p)}">${escapeHtmlString(it.title || p.split('/').pop().replace(/(?:\.md|\.page\.html)$/i, ''))}</a></li>`;
    }
    h += '</ul>';
  }
  return h + '</div>';
}

/** GET /api/folder-card.jpg?dir=…&size=og|portrait：資料夾預覽圖／目錄卡片。 */
async function handleFolderCard(req, res, query) {
  const dir = normalizeDirParam(query.dir);
  if (!dir) return sendJSON(res, 400, { error: 'Missing dir' });
  if (!folderCard.available()) return sendJSON(res, 503, { error: '伺服器不能畫圖' });
  try {
    const sum = await folderSummary(dir);
    if (!sum) return sendJSON(res, 404, { error: 'Folder not found' });
    const baseUrl = getBaseUrl(req, config.settings.siteUrl);
    const buf = await folderCard.render({
      size: query.size, ...sum,
      url: `${baseUrl}/D${folderOverview.dirCode(dir)}`,
      siteName: config.settings.siteName || 'mdWebview'
    });
    res.writeHead(200, Object.assign({
      'Content-Type': 'image/jpeg', 'Content-Length': buf.length, 'Cache-Control': 'public, max-age=600'
    }, SECURITY_HEADERS));
    return res.end(req.method === 'HEAD' ? undefined : buf);
  } catch (err) {
    Logger.error('FolderCard', `Folder card failed for "${dir}": ${err && err.message ? err.message : err}`, req);
    return sendJSON(res, 500, { error: 'Render failed' });
  }
}

const briefCache = new Map();
const BRIEF_CACHE_MAX = 300;
const BRIEF_FULL_SCAN_BYTES = 8 * 1024 * 1024; // 更大的檔只讀前 2 MB（卷數改成「至少」）

/** GET /api/file-brief?path=…：資料夾總覽右側預覽（譯者、卷數、前幾個標題、開頭一段）。 */
async function handleFileBrief(req, res, query) {
  const r = resolveMdPath(query.path);
  if (!r || String(query.path || '').startsWith('dict:')) return sendJSON(res, 404, { error: 'File not found' });
  try {
    if (!(await isRealPathWithinRoot(r.root, r.resolved))) return sendJSON(res, 403, { error: 'Access denied' });
    const st = await fs.promises.stat(r.resolved);
    const key = `${r.resolved}|${st.size}|${st.mtimeMs}`;
    let brief = briefCache.get(key);
    if (!brief) {
      let text;
      let partial = false;
      if (st.size > BRIEF_FULL_SCAN_BYTES) {
        const fh = await fs.promises.open(r.resolved, 'r');
        try {
          const buf = Buffer.alloc(2 * 1024 * 1024);
          const { bytesRead } = await fh.read(buf, 0, buf.length, 0);
          text = buf.slice(0, bytesRead).toString('utf-8');
        } finally { await fh.close(); }
        partial = true;
      } else {
        text = await fs.promises.readFile(r.resolved, 'utf-8');
      }
      brief = folderOverview.parseBrief(text);
      if (partial) { brief.partial = true; delete brief.chars; }
      briefCache.set(key, brief);
      while (briefCache.size > BRIEF_CACHE_MAX) briefCache.delete(briefCache.keys().next().value);
    }
    const etag = `W/"${st.size}-${st.mtimeMs}-brief"`;
    if (req.headers['if-none-match'] === etag) {
      res.writeHead(304, Object.assign({ ETag: etag, 'Cache-Control': 'no-cache' }, SECURITY_HEADERS));
      return res.end();
    }
    res.writeHead(200, Object.assign({ 'Content-Type': 'application/json; charset=utf-8', ETag: etag, 'Cache-Control': 'no-cache' }, SECURITY_HEADERS));
    return res.end(JSON.stringify({ path: r.relPath, size: st.size, ...brief }));
  } catch (err) {
    if (err && err.code === 'ENOENT') return sendJSON(res, 404, { error: 'File not found' });
    Logger.error('FileBrief', `Brief failed for "${query.path}": ${err && err.message ? err.message : err}`, req);
    return sendJSON(res, 500, { error: 'Failed' });
  }
}

  return {
    handleShortDirRedirect,
    handleDirShareLink,
    handleFolderCard,
    handleFileBrief
  };
}

module.exports = { create };
