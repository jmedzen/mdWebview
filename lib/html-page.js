'use strict';
/**
 * lib/html-page.js — 經文資料夾裡的互動網頁（檔名結尾 .page.html），2026-12
 *
 * 閱讀器平常只讀 .md。有版面、有按鈕的頁面（例：金剛經三譯對照，讀者自己選要看哪幾譯）
 * 用 .page.html 放進同一個資料夾，就會列在目錄裡，由 html-page.js（前端）放進隔離的內嵌頁打開。
 * 只認 .page.html：資料夾裡原本就有的一般 .html（另存的網頁之類）照舊不列、也打不開。
 *
 * 隔離（ARCHITECTURE.md §29）：頁面的程式碰不到網站的 cookie、localStorage、登入與後台。
 *   - 回應帶 CSP `sandbox`（沒有 allow-same-origin），直接打開檔案網址也一樣被當成別的來源；
 *     內嵌頁的 sandbox 屬性是第二道。
 *   - CSP 其餘：不能連線（connect-src 'none'）、不能送表單、不能再內嵌、不能載入外部程式；
 *     字型與樣式只准 Google Fonts，圖片要嵌在檔案裡。
 *   - 直接在分頁打開檔案網址：轉到閱讀器裡的那一頁。
 */
const crypto = require('crypto');
const fs = require('fs');
const path = require('path');
const { pageThemes } = require('./html-page-theme');

const PAGE_RE = /\.page\.html$/i;
const DOC_EXT_RE = /(?:\.md|\.page\.html)$/i;
const MAX_PAGE_BYTES = 8 * 1024 * 1024;

/** 是不是互動網頁（檔名結尾 .page.html，前面要有名字）。 */
const isPagePath = (p) => PAGE_RE.test(String(p || '')) && !/(?:^|[\\/])\.page\.html$/i.test(String(p));
/** 去掉 .md 或 .page.html，得到顯示用的名稱。 */
const stripDocExt = (p) => String(p || '').replace(DOC_EXT_RE, '');

const SANDBOX = 'allow-scripts allow-forms allow-popups allow-popups-to-escape-sandbox';
const PAGE_CSP = [
  `sandbox ${SANDBOX}`,
  "default-src 'none'",
  "script-src 'unsafe-inline'",
  "style-src 'unsafe-inline' https://fonts.googleapis.com",
  'font-src https://fonts.gstatic.com data:',
  'img-src data: blob:',
  'media-src data: blob:',
  "connect-src 'none'",
  "frame-src 'none'",
  "form-action 'none'",
  "base-uri 'none'",
  "object-src 'none'",
  "frame-ancestors 'self'"
].join('; ');

// 放進頁面的三份程式：小幫手、文字定位（和 highlights.js 同一份）、劃線與筆記
const BRIDGE = [path.join(__dirname, 'html-page-bridge.js'), path.join(__dirname, '..', 'text-anchor.js'), path.join(__dirname, 'html-page-marks.js')]
  .map((f) => fs.readFileSync(f, 'utf8')).join('\n');
const BRIDGE_TAG = crypto.createHash('sha1').update(BRIDGE + PAGE_CSP).digest('hex').slice(0, 8);

/** 把小幫手放在頁面所有程式之前：<head> 之後，沒有就 <html>、<!doctype> 之後，都沒有就最前面。 */
function injectBridge(html) {
  const src = String(html || '').replace(/^\uFEFF/, '');
  const m = /<head(?:\s[^>]*)?>/i.exec(src) || /<html(?:\s[^>]*)?>/i.exec(src) || /^\s*<!doctype[^>]*>/i.exec(src);
  const at = m ? m.index + m[0].length : 0;
  return `${src.slice(0, at)}<script>${BRIDGE}</script>${src.slice(at)}`;
}

const ENTITIES = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ', middot: '·', hellip: '…', mdash: '—', ndash: '–', ldquo: '“', rdquo: '”', lsquo: '‘', rsquo: '’' };
function decodeEntities(s) {
  return s.replace(/&(?:#(\d+)|#x([\da-f]+)|([a-z]+));/gi, (all, dec, hex, name) => {
    if (name) return ENTITIES[name.toLowerCase()] || all;
    const n = dec ? parseInt(dec, 10) : parseInt(hex, 16);
    return n > 0 && n <= 0x10ffff && !(n >= 0xd800 && n <= 0xdfff) ? String.fromCodePoint(n) : '';
  });
}
const plain = (s) => decodeEntities(String(s || '').replace(/<[^>]*>/g, '')).replace(/\s+/g, ' ').trim();
const esc = (s) => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

function metaDescription(html) {
  for (const m of html.matchAll(/<meta\s[^>]*>/gi)) {
    if (!/\sname\s*=\s*["']?description["'\s>]/i.test(m[0])) continue;
    const c = /\scontent\s*=\s*(?:"([^"]*)"|'([^']*)')/i.exec(m[0]);
    if (c) return plain(c[1] !== undefined ? c[1] : c[2]);
  }
  return '';
}

const CRAWLER_TEXT_MAX = 400 * 1024;

/** 頁面的文字切成一塊一塊（標題記住層級）；頁面的標籤與程式都不留。總字數超過 max 就停。 */
function textBlocks(src, max) {
  const clean = src.replace(/<!--[\s\S]*?-->/g, '').replace(/<(script|style|template|noscript|svg|head)(?=[\s>])[\s\S]*?<\/\1\s*>/gi, '\n');
  const blocks = [];
  let size = 0;
  // 先切成區塊再去標籤；標題記住層級
  const parts = clean.replace(/<(h[1-6])(?=[\s>])[^>]*>/gi, (_, h) => `\n\u0001${h[1]}`)
    .replace(/<\/?(?:p|div|section|article|header|footer|main|nav|aside|ul|ol|li|dl|dt|dd|table|thead|tbody|tr|td|th|blockquote|pre|figure|figcaption|h[1-6]|br|hr)(?=[\s/>])[^>]*>/gi, '\n').split('\n');
  for (const p of parts) {
    const h = /^\u0001([1-6])/.exec(p);
    const text = plain(h ? p.slice(2) : p).replace(/\u0001/g, '');
    if (!text) continue;
    size += text.length;
    if (size > max) break;
    blocks.push({ h: h ? h[1] : '', text });
  }
  return blocks;
}

/** 頁面的純文字，一塊一行（內部測試文章的全文索引用）。只有寫在 HTML 裡的字，程式跑起來才產生的不算。 */
const pageText = (html) => textBlocks(String(html || ''), Infinity).map(b => b.text).join('\n');

/**
 * 讀出標題、簡介與純文字（搜尋引擎版與預覽用）。文字全部重新跳脫，頁面的標籤與程式一個都不留。
 * @returns {{ title: string, description: string, bodyHtml: string }}
 */
function describe(html, fallbackName) {
  const src = String(html || '');
  const blocks = textBlocks(src, CRAWLER_TEXT_MAX);
  const t = /<title(?:\s[^>]*)?>([\s\S]*?)<\/title>/i.exec(src);
  const title = (t && plain(t[1])) || fallbackName || '';
  let description = metaDescription(src);
  if (!description) {
    description = blocks.filter(b => !b.h && b.text.length >= 12).map(b => b.text).join(' ').slice(0, 180) || title;
  }
  return {
    title: title.slice(0, 200),
    description: description.slice(0, 300),
    bodyHtml: blocks.map(b => (b.h ? `<h${b.h}>${esc(b.text)}</h${b.h}>` : `<p>${esc(b.text)}</p>`)).join('\n')
  };
}

/** 目錄樹裡的互動網頁（搜尋「經名相符」用；全文索引不收）。形狀和 server.js flattenTreeToFiles 一樣。 */
function pagesInTree(nodes, mdRoot, acc = []) {
  for (const n of nodes || []) {
    if (n.type === 'directory') pagesInTree(n.children, mdRoot, acc);
    else if (n.page) acc.push({ fullPath: path.join(mdRoot, n.path), relPath: n.path, name: n.path.split('/').pop(), size: n.size || 0, mtimeMs: 0, page: true });
  }
  return acc;
}

/**
 * @param {Object} deps server.js 的工具：getMdRoot、hasHiddenSegment、isRealPathWithinRoot、sendJSON、sendCompressed、SECURITY_HEADERS、Logger
 */
function create(deps) {
  const { getMdRoot, hasHiddenSegment, isRealPathWithinRoot, sendJSON, sendCompressed, SECURITY_HEADERS, Logger } = deps;

  /** 只解析經文庫裡的 .page.html；其他檔案、隱藏路徑、庫外路徑一律 null。 */
  function resolvePage(filePath) {
    const rel = String(filePath || '').replace(/\\/g, '/').split('/').map(s => s.trim()).filter(Boolean).join('/');
    const root = getMdRoot();
    if (!root || !rel || rel.includes('\0') || rel.startsWith('dict:') || !isPagePath(rel)) return null;
    const resolved = path.resolve(root, rel);
    const back = path.relative(root, resolved);
    if (!back || back.startsWith('..') || path.isAbsolute(back) || hasHiddenSegment(back)) return null;
    return { resolved, relPath: back.split(path.sep).join('/'), root };
  }

  // 以下的 area：內部測試文章（lib/internal-library.js）自己的找檔方式；檔名不進日誌
  const nameOf = (r, area) => (area ? 'an internal page' : `"${r.relPath}"`);

  /** 解析＋檢查；不行就回錯誤並傳回 null。 */
  async function locate(req, res, query, area) {
    const r = area ? area.resolvePage(query.path) : resolvePage(query.path);
    if (!r) { sendJSON(res, 404, { error: 'File not found' }); return null; }
    let st;
    try {
      st = await fs.promises.stat(r.resolved);
      if (!st.isFile()) throw Object.assign(new Error('not a file'), { code: 'ENOENT' });
      if (!(await isRealPathWithinRoot(r.root, r.resolved))) { sendJSON(res, 403, { error: 'Access denied' }); return null; }
    } catch (err) {
      if (err && (err.code === 'ENOENT' || err.code === 'ENOTDIR')) { sendJSON(res, 404, { error: 'File not found: ' + r.relPath }); return null; }
      Logger.error('HtmlPage', `Stat failed for ${nameOf(r, area)}: ${err.message}`, err, req);
      sendJSON(res, 500, { error: 'Internal Server Error' });
      return null;
    }
    if (st.size > MAX_PAGE_BYTES) { sendJSON(res, 413, { error: '這個網頁超過 8 MB，太大了', code: 'PAGE_TOO_LARGE' }); return null; }
    return Object.assign(r, { st });
  }

  // 標題與簡介（鍵含大小與修改時間，改檔自動重讀）
  const infoCache = new Map();
  async function readInfo(r) {
    const key = `${r.resolved}|${r.st.size}|${r.st.mtimeMs}`;
    let info = infoCache.get(key);
    if (!info) {
      const html = await fs.promises.readFile(r.resolved, 'utf-8');
      const { title, description } = describe(html, stripDocExt(path.basename(r.resolved)));
      info = { title, description, themes: pageThemes(html) };
      if (infoCache.size >= 200) infoCache.delete(infoCache.keys().next().value);
      infoCache.set(key, info);
    }
    return info;
  }

  /** GET /api/html-page/info?path=…[&peek=1]：標題、簡介、頁面裡和網站同名的主題。閱讀器打開一頁時先問這個；peek＝只是預覽，不算一次閱讀。 */
  async function handleInfo(req, res, query, area = null) {
    const r = await locate(req, res, query, area);
    if (!r) return;
    try {
      const info = await readInfo(r);
      if (query.peek !== '1' && !area) Logger.info('Render', `Loaded document (html page): "${r.relPath}"`, req, { path: r.relPath });
      return sendJSON(res, 200, { path: r.relPath, size: r.st.size, ...info });
    } catch (err) {
      Logger.error('HtmlPage', `Info failed for ${nameOf(r, area)}: ${err.message}`, err, req);
      return sendJSON(res, 500, { error: 'Internal Server Error' });
    }
  }

  /** GET /api/html-page?path=…：頁面本身，帶隔離標頭。只給閱讀器的內嵌頁用。 */
  async function handlePage(req, res, query, area = null) {
    const r = await locate(req, res, query, area);
    if (!r) return;
    // 直接在分頁打開（貼網址、另開新視窗）：帶回閱讀器，才有標題列、書籤與返回
    if (req.headers['sec-fetch-dest'] === 'document') {
      res.writeHead(302, Object.assign({ Location: area ? area.readerUrl(r.relPath) : `/?file=${encodeURIComponent(r.relPath)}`, 'Cache-Control': 'no-store', Vary: 'Sec-Fetch-Dest' }, SECURITY_HEADERS));
      return res.end();
    }
    const etag = `W/"${r.st.size}-${r.st.mtimeMs}-${BRIDGE_TAG}"`;
    const headers = Object.assign({}, SECURITY_HEADERS, {
      'Content-Type': 'text/html; charset=utf-8',
      'Content-Security-Policy': PAGE_CSP,
      'Referrer-Policy': 'no-referrer',
      'X-Robots-Tag': 'noindex',
      'Cache-Control': 'private, no-cache', // 每次都回來問：內嵌頁與直接打開的回應不同
      'ETag': etag
    });
    if (req.headers['if-none-match'] === etag) { res.writeHead(304, headers); return res.end(); }
    try {
      const html = injectBridge(await fs.promises.readFile(r.resolved, 'utf-8'));
      return sendCompressed(req, res, 200, headers, Buffer.from(html, 'utf-8'));
    } catch (err) {
      Logger.error('HtmlPage', `Read failed for ${nameOf(r, area)}: ${err.message}`, err, req);
      return sendJSON(res, 500, { error: 'Internal Server Error' });
    }
  }

  return { resolvePage, handleInfo, handlePage };
}

module.exports = { create, isPagePath, stripDocExt, injectBridge, describe, pageText, pagesInTree, PAGE_CSP, SANDBOX, MAX_PAGE_BYTES, DOC_EXT_RE };
