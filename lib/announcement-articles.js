'use strict';
/**
 * lib/announcement-articles.js — 公告說明文章
 *
 * 首頁公告就是已發布文章的標題，一篇一則；讀者點了打開那篇，看更新的內容與新功能怎麼用。
 * 文章由後台「首頁頁尾與公告 → 公告文章」撰寫；草稿不會出現在公告裡。
 *
 * 存放位置（刻意和經論資料庫分開，絕不寫進 mdRoot／辭典目錄）：
 *   - 環境變數 ANNOUNCEMENT_ARTICLE_DIR（絕對路徑；相對路徑以 config.json 所在資料夾為準）
 *   - 沒設定時 = config.json 所在資料夾下的 articles/
 *     （Docker 預設 CONFIG_PATH=/data/config.json → /data/articles
 *       → 主機的 ./data/articles，已在 ./data 掛載點內，跟 config.json 一起備份）
 *   若算出來的資料夾落在經論資料庫（mdRoot）或辭典目錄裡面，一律拒絕讀寫，免得文章混進經藏、
 *   被索引、出現在檔案樹或搜尋結果裡。
 *
 * 檔案格式：每篇一個 <id>.md，開頭 frontmatter，其後是 Markdown 正文：
 *   ---
 *   title: 新功能：選一段經文離線朗讀
 *   draft: false
 *   createdAt: 2026-12-07T06:00:00.000Z
 *   publishedAt: 2026-12-07T06:00:00.000Z   （第一次發布的時間；沒有這一行就用 createdAt）
 *   updatedAt: 2026-12-07T06:00:00.000Z
 *   ---
 *   正文……
 *
 * 公告順序：新發布的在最上面。改版前（2026-12-25 以前）公告文字是另外填的，那些文章留有
 * announcement 這一行，對照 settings.announcementMessage 沿用站長原本排的順序；兩者都不再顯示。
 * 刪除不是真的刪掉：改名成 .deleted-<id>-<時間>.md（點開頭的檔案不會被讀取），要救回改回原名即可。
 *
 * 圖片：放在同一個資料夾的 images/ 子資料夾（例如 articles/images/mindmap-1.jpg），
 * 正文寫 ![說明](images/mindmap-1.jpg)。輸出 HTML 時改成 /api/announcement-articles/images/<檔名>，
 * 由 server.js 從這個資料夾送出；只接受 png／jpg／webp／gif 和簡單檔名，不會讀到資料夾以外的檔案。
 */

const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { marked } = require('marked');
const { CONFIG_PATH } = require('./constants');
const { stripFrontmatter } = require('./markdown');
const quietLog = require('./quiet-log');

const ENV_VAR = 'ANNOUNCEMENT_ARTICLE_DIR';
const DEFAULT_DIR_NAME = 'articles'; // 2026-12-07 使用者指定（原為 announcement-articles）
const ID_RE = /^[a-z0-9][a-z0-9-]{0,63}$/;
const SCAN_TTL_MS = 10000;
const MAX_FILES = 500;
const MAX_TITLE = 120;
const MAX_LINE = 500;
const MAX_BODY_BYTES = 200 * 1024;
const IMAGE_DIR = 'images';
const IMAGE_RE = /^[A-Za-z0-9][A-Za-z0-9._-]{0,120}\.(png|jpe?g|webp|gif)$/i;
const IMAGE_URL = '/api/announcement-articles/images/';
const IMAGE_TYPES = { png: 'image/png', jpg: 'image/jpeg', jpeg: 'image/jpeg', webp: 'image/webp', gif: 'image/gif' };

/** 資料夾的實際路徑。 */
function articlesDir(env = process.env) {
  const base = path.dirname(path.resolve(CONFIG_PATH));
  const raw = String(env[ENV_VAR] || '').trim();
  if (!raw) return path.join(base, DEFAULT_DIR_NAME);
  return path.isAbsolute(raw) ? raw : path.resolve(base, raw);
}

function isInside(child, parent) {
  if (!child || !parent) return false;
  const rel = path.relative(path.resolve(parent), path.resolve(child));
  return rel === '' || (!rel.startsWith('..') && !path.isAbsolute(rel));
}

/**
 * 資料夾不可以在經論資料庫或辭典目錄裡（也不可以反過來把它們包進來）。
 * @returns {string} 空字串 = 沒問題；否則是給後台看的原因
 */
function conflictReason(dir, settings = {}) {
  const roots = [['經論資料庫（mdRoot）', settings.mdRoot], ['辭典目錄', settings.dictionaryPath]];
  for (const [label, root] of roots) {
    if (!root) continue;
    if (isInside(dir, root)) return `說明文章資料夾不能放在${label}裡面：${dir}`;
    if (isInside(root, dir)) return `說明文章資料夾不能包含${label}：${dir}`;
  }
  return '';
}

/** 公告的一行 → 比對用的文字（和前端 renderHomeNotice 去項目符號的規則相同）。 */
function normLine(line) {
  return String(line || '').replace(/^\s*(?:[*\-•·]|\d+[.、)])\s+/, '').replace(/\s+/g, ' ').trim();
}

function splitAnnouncement(message) {
  return String(message || '').split(/\r?\n/).map(normLine).filter(Boolean);
}

// ── 讀取與快取 ─────────────────────────────────────────────────────────

let getSettings = () => ({});
let cache = { dir: '', at: 0, sig: '', list: [], error: '' };

/** server.js 開機時呼叫：給模組讀目前設定（mdRoot、辭典目錄）的方法。 */
function init(settingsGetter) {
  if (typeof settingsGetter === 'function') getSettings = settingsGetter;
  cache.at = 0;
}

function parseFile(id, text, stat) {
  const { body, frontmatter: fm } = stripFrontmatter(text);
  const title = String(fm.title || '').trim() || id;
  const created = Date.parse(fm.createdAt || '') || (stat ? stat.birthtimeMs || stat.mtimeMs : 0);
  const updated = Date.parse(fm.updatedAt || '') || (stat ? stat.mtimeMs : created);
  return {
    id,
    title: title.slice(0, MAX_TITLE),
    announcement: normLine(fm.announcement || '').slice(0, MAX_LINE), // 只用來沿用舊公告的順序
    draft: /^(?:true|yes|1)$/i.test(String(fm.draft || '').trim()),
    createdAt: Math.round(created) || 0,
    updatedAt: Math.round(updated) || 0,
    publishedAt: Date.parse(fm.publishedAt || '') || 0,
    body: body.replace(/^\n+/, '')
  };
}

/** 掃資料夾（每 10 秒最多一次；檔案的時間或大小沒變就沿用上次的結果）。 */
function scan(force = false) {
  const dir = articlesDir();
  const now = Date.now();
  if (!force && cache.dir === dir && now - cache.at < SCAN_TTL_MS) return cache;
  const reason = conflictReason(dir, getSettings() || {});
  if (reason) {
    cache = { dir, at: now, sig: '', list: [], error: reason };
    return cache;
  }
  let names = [];
  try {
    names = fs.readdirSync(dir).filter(n => /\.md$/i.test(n) && !n.startsWith('.')).slice(0, MAX_FILES);
  } catch (err) {
    if (!quietLog.isMissing(err)) quietLog.warn('Announce', `Article folder ${dir} could not be read`, err);
    cache = { dir, at: now, sig: '', list: [], error: err.code === 'ENOENT' ? '' : String(err.message || err) };
    return cache;
  }
  const stats = [];
  for (const name of names) {
    const id = name.replace(/\.md$/i, '');
    if (!ID_RE.test(id)) continue;
    try {
      const st = fs.statSync(path.join(dir, name));
      if (st.isFile() && st.size <= MAX_BODY_BYTES * 2) stats.push({ id, name, st });
    } catch (_) { /* 被刪掉了 */ }
  }
  const sig = stats.map(s => `${s.id}:${s.st.mtimeMs}:${s.st.size}`).sort().join('|');
  if (!force && cache.dir === dir && sig === cache.sig) {
    cache.at = now;
    return cache;
  }
  const list = [];
  for (const { id, name, st } of stats) {
    try { list.push(parseFile(id, fs.readFileSync(path.join(dir, name), 'utf8'), st)); } catch (err) { quietLog.warn('Announce', `Article ${name} could not be read and is hidden`, err); }
  }
  list.sort((a, b) => (b.updatedAt - a.updatedAt) || a.id.localeCompare(b.id));
  cache = { dir, at: now, sig, list, error: '' };
  return cache;
}

function all() { return scan().list; }
function get(id) { return ID_RE.test(String(id || '')) ? all().find(a => a.id === id) || null : null; }

/** 給讀者看的清單（不含草稿、不含正文）。 */
function publicList() {
  return all().filter(a => !a.draft).map(({ id, title, updatedAt, createdAt }) => ({ id, title, updatedAt, createdAt }));
}

const publishedTime = (a) => a.publishedAt || a.createdAt || 0;

/** 首頁公告的順序：改版後發布的由新到舊，接著是原本就在公告裡的（照站長原本排的順序）。 */
function publishedInOrder(settings = getSettings() || {}) {
  const legacy = splitAnnouncement(settings.announcementMessage);
  const rank = (a) => (a.announcement ? legacy.indexOf(a.announcement) : -1);
  return all().filter(a => !a.draft).sort((a, b) => (rank(a) - rank(b)) || (publishedTime(b) - publishedTime(a)) || a.id.localeCompare(b.id));
}

/**
 * 首頁公告（/api/suggest-list 與 __APP_CONFIG__ 共用）：一篇已發布的文章一行，文字就是標題。
 * links = { "<標題>": { id, title } }，讀者點那一行就打開文章；標題相同的只列第一篇。
 */
function notice(settings = getSettings() || {}) {
  const links = {};
  let updatedAt = settings.announcementUpdatedAt || 0;
  for (const a of publishedInOrder(settings)) {
    const title = a.title.replace(/\s+/g, ' ').trim();
    if (Object.hasOwn(links, title)) continue;
    links[title] = { id: a.id, title };
    updatedAt = Math.max(updatedAt, publishedTime(a));
  }
  return {
    enabled: !!settings.enableAnnouncement,
    message: Object.keys(links).map(t => `* ${t}`).join('\n'), // 前端會去掉行首的「* 」
    updatedAt,
    collapsed: settings.announcementCollapsedCount ?? 3,
    links
  };
}

// ── Markdown → HTML ────────────────────────────────────────────────────

function escHtml(s) {
  return String(s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
}

function safeHref(href) {
  const h = String(href || '').trim();
  const compact = h.replace(/[\u0000- \u007f-\u009f]+/g, '').toLowerCase();
  if (/^(?:javascript|vbscript|data|file):/.test(compact)) return '';
  return h;
}

// 文章是管理員寫的，但仍然不讓原始 HTML 進來：一律當文字顯示，網址只允許一般連結。
const renderer = new marked.Renderer();
renderer.html = (token) => escHtml(typeof token === 'string' ? token : (token && token.text) || '');
const baseLink = renderer.link.bind(renderer);
renderer.link = function (token) {
  const href = safeHref(token.href);
  if (!href) return escHtml(token.text || '');
  const html = baseLink(Object.assign({}, token, { href }));
  // 站外連結開新分頁
  return /^https?:\/\//i.test(href) ? html.replace(/^<a /, '<a target="_blank" rel="noopener noreferrer" ') : html;
};
const baseImage = renderer.image.bind(renderer);
/** 正文裡的 images/<檔名>（或 ./images/<檔名>）→ 伺服器送圖的網址；其他網址照舊。 */
function imageHref(href) {
  const m = /^(?:\.\/)?images\/([^/?#]+)$/.exec(String(href || '').trim());
  if (!m) return href;
  let name = m[1];
  try { name = decodeURIComponent(name); } catch (_) { /* 保留原字 */ }
  return IMAGE_RE.test(name) ? IMAGE_URL + encodeURIComponent(name) : href;
}
renderer.image = function (token) {
  const href = safeHref(imageHref(token.href));
  if (!href) return escHtml(token.text || '');
  return baseImage(Object.assign({}, token, { href })).replace(/^<img /, '<img loading="lazy" ');
};

function renderHtml(body) {
  const src = String(body || '').slice(0, MAX_BODY_BYTES);
  try {
    return marked.parse(src, { renderer, gfm: true, breaks: true, async: false });
  } catch (_) {
    return `<p>${escHtml(src).replace(/\n/g, '<br>')}</p>`;
  }
}

// ── 寫入 ───────────────────────────────────────────────────────────────

function fmValue(v) {
  const s = String(v == null ? '' : v).replace(/[\r\n]+/g, ' ').trim();
  // stripFrontmatter 只去掉成對的外層引號；用雙引號包起來，開頭結尾是引號的值也不會被吃掉
  return /^["']|["']$|^\s|\s$/.test(s) ? `"${s}"` : s;
}

function serialize(a) {
  return [
    '---',
    `title: ${fmValue(a.title)}`,
    ...(a.announcement ? [`announcement: ${fmValue(a.announcement)}`] : []),
    `draft: ${a.draft ? 'true' : 'false'}`,
    `createdAt: ${new Date(a.createdAt).toISOString()}`,
    ...(a.publishedAt ? [`publishedAt: ${new Date(a.publishedAt).toISOString()}`] : []),
    `updatedAt: ${new Date(a.updatedAt).toISOString()}`,
    '---',
    '',
    String(a.body || '').replace(/\r\n/g, '\n').replace(/\s+$/, ''),
    ''
  ].join('\n');
}

function newId(now = new Date()) {
  const ymd = now.toISOString().slice(0, 10).replace(/-/g, '');
  for (let i = 0; i < 20; i++) {
    const id = `${ymd}-${crypto.randomBytes(2).toString('hex')}`;
    if (!get(id)) return id;
  }
  return `${ymd}-${crypto.randomBytes(4).toString('hex')}`;
}

function writableDir() {
  const dir = articlesDir();
  const reason = conflictReason(dir, getSettings() || {});
  if (reason) throw Object.assign(new Error(reason), { status: 409, code: 'DIR_CONFLICT' });
  fs.mkdirSync(dir, { recursive: true });
  return dir;
}

/**
 * 新增或修改一篇。input = { id?, title, body, draft }
 * @returns {object} 存好的文章
 */
function save(input = {}) {
  const title = String(input.title || '').replace(/\s+/g, ' ').trim().slice(0, MAX_TITLE);
  if (!title) throw Object.assign(new Error('請輸入標題'), { status: 400, code: 'TITLE_REQUIRED' });
  const body = String(input.body || '');
  if (Buffer.byteLength(body, 'utf8') > MAX_BODY_BYTES) throw Object.assign(new Error('文章太長（上限 200 KB）'), { status: 413, code: 'TOO_LONG' });
  let id = input.id ? String(input.id).trim().toLowerCase() : '';
  if (id && !ID_RE.test(id)) throw Object.assign(new Error('文章代號只能用英文小寫、數字和 -'), { status: 400, code: 'BAD_ID' });
  const dir = writableDir();
  scan(true);
  const prev = id ? get(id) : null;
  if (!id) id = newId();
  const now = Date.now();
  // 第一次發布的時間：之後再改、暫時收回草稿都不變，公告順序才不會跳動
  const firstPublished = prev ? prev.publishedAt || (prev.draft ? 0 : prev.createdAt) : 0;
  const article = {
    id,
    title,
    announcement: prev ? prev.announcement : '',
    draft: !!input.draft,
    createdAt: prev ? prev.createdAt || now : now,
    updatedAt: now,
    publishedAt: input.draft ? firstPublished : firstPublished || now,
    body
  };
  const file = path.join(dir, `${id}.md`);
  const tmp = path.join(dir, `.${id}.${process.pid}.${now}.tmp`);
  fs.writeFileSync(tmp, serialize(article), 'utf8');
  fs.renameSync(tmp, file);
  scan(true);
  return get(id) || article;
}

/** 刪除（改名成點開頭的檔案保留下來）。 */
function remove(id) {
  if (!ID_RE.test(String(id || ''))) return false;
  const dir = writableDir();
  const file = path.join(dir, `${id}.md`);
  if (!fs.existsSync(file)) return false;
  const stamp = new Date().toISOString().replace(/[:.]/g, '-');
  fs.renameSync(file, path.join(dir, `.deleted-${id}-${stamp}.md`));
  scan(true);
  return true;
}

/**
 * 說明文章圖片的實際檔案。檔名不合規則、資料夾和經論資料庫衝突、檔案不存在都回 null。
 * @returns {{ file: string, type: string, size: number, mtimeMs: number } | null}
 */
function imageFile(name) {
  const n = String(name || '');
  const m = IMAGE_RE.exec(n);
  if (!m) return null;
  const dir = articlesDir();
  if (conflictReason(dir, getSettings() || {})) return null;
  const file = path.join(dir, IMAGE_DIR, n);
  try {
    const st = fs.statSync(file);
    if (!st.isFile()) return null;
    return { file, type: IMAGE_TYPES[m[1].toLowerCase()], size: st.size, mtimeMs: st.mtimeMs };
  } catch (_) { return null; }
}

/** 給後台看的資料夾狀態。 */
function dirInfo() {
  const c = scan();
  let exists = false;
  try { exists = fs.statSync(c.dir).isDirectory(); } catch (_) { exists = false; }
  return { dir: c.dir, envVar: ENV_VAR, exists, error: c.error, count: c.list.length };
}

module.exports = {
  ENV_VAR, ID_RE, MAX_BODY_BYTES, IMAGE_DIR, IMAGE_URL, imageFile, imageHref,
  articlesDir, conflictReason, isInside, normLine, splitAnnouncement,
  init, scan, all, get, publicList, publishedInOrder, notice, renderHtml, save, remove, dirInfo, serialize, parseFile
};
