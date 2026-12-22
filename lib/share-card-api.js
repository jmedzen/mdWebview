'use strict';
/**
 * @file lib/share-card-api.js — 每日經句與早安圖 API
 *
 * 原 server.js §18 中段：每日經文來源（後台文字框＋sutra-quote/ 資料夾）、每日經句換一句、
 * 早安圖（分享卡）圖片與事件、QR 短網址（/V…、/Q…）、經句與選字的分享連結。
 * 原封不動從 server.js 搬出（2026-12）。server.js 啟動時以 create(deps) 建立一次，
 * 需要的 server.js 工具從 deps 傳進來；server.js 留同名轉接函式，呼叫端不用改。
 */
const accounts = require('./accounts');
const accountsDb = require('./db');
const crypto = require('crypto');
const fs = require('fs');
const home = require('./home');
const path = require('path');
const shareCardServer = require('./share-card-server');
const shareLink = require('./share-link');
const shareQr = require('./share-qr');
const shareQuotes = require('./share-quotes');
const shareStats = require('./share-stats');
const sutraQuotes = require('./sutra-quotes');

function create(deps) {
  const { IS_SINGLE_USER, Logger, SECURITY_HEADERS, ShareCard, collectFilesAsync, config, escapeHtmlString, getBaseUrl, getIndexHtml, getMdRoot, indexHtmlHeaders, isRealPathWithinRoot, readBodyOr413, requireAdmin, resolveMdPath, sendCompressed, sendJSON } = deps;

// ── 每日經文（兩個來源：後台文字框 + sutra-quote/ 資料夾）────────
/** 每日經文換句用的時區：後台選了特定時區就用它；「自動」時沿用報表信的時區（預設 Asia/Taipei）。 */
function dailyVerseTimezone() {
  const tz = config.settings.timezone;
  if (tz && tz !== 'auto') {
    try { new Intl.DateTimeFormat('en-US', { timeZone: tz }); return tz; } catch (_) {}
  }
  try { return require('./reports').getSettings().timezone || 'Asia/Taipei'; } catch (_) { return 'Asia/Taipei'; }
}

/**
 * 合併兩個來源的經句。後台文字框在前（重複時以後台的出處與路徑為準），資料夾在後。
 * 文字框從未設定時用預設清單；刻意清空就是空的。
 */
async function collectDailyVerses() {
  const sl = config.settings.suggestList || {};
  const textbox = home.resolveVerses(sl.dailyVerses);
  const folder = await sutraQuotes.getFolderVerses();
  const merged = home.mergeVerses(textbox, folder.verses);
  return {
    textbox,
    textboxIsDefault: sl.dailyVerses === undefined || sl.dailyVerses === null,
    folder,
    merged,
    rotateHours: home.normalizeRotateHours(sl.dailyVerseRotateHours),
    timezone: dailyVerseTimezone()
  };
}

/** GET /api/admin/daily-verses：後台「每日經文」區塊的來源筆數與狀態。 */
async function handleAdminDailyVerses(req, res) {
  if (!requireAdmin(req, res, sendJSON)) return;
  try {
    const d = await collectDailyVerses();
    const now = Date.now();
    const pick = home.pickRotatingVerse(d.merged, now, d.rotateHours, d.timezone);
    sendJSON(res, 200, {
      rotateHours: d.rotateHours,
      timezone: d.timezone,
      textbox: { count: d.textbox.length, isDefault: d.textboxIsDefault, defaults: home.versesToText(home.DEFAULT_DAILY_VERSES) },
      folder: {
        dir: d.folder.dir,
        envVar: 'SUTRA_QUOTE_DIR',
        exists: d.folder.exists,
        fileCount: d.folder.files.length,
        files: d.folder.files.slice(0, 50),
        count: d.folder.count,
        errors: d.folder.errors.slice(0, 20)
      },
      total: d.merged.length,
      duplicates: d.textbox.length + d.folder.count - d.merged.length,
      current: pick.verse,
      nextAt: pick.verse ? pick.nextAt : 0
    });
  } catch (err) {
    Logger.error('Suggest', 'Failed to collect daily verses', err, req);
    sendJSON(res, 500, { error: 'Failed to load daily verses' });
  }
}

// ── 每日經句：換一句、分享卡（早安圖） ──────────────────────────────────
// 前端：首頁「↻ 換一句」「分享早安圖」；繪圖程式 share-card.js（前後端共用），
// 伺服器端圖庫／字型／畫圖在 lib/share-card-server.js。

/** 經句加上分享用的代號 id。 */
function withVerseId(verse) {
  if (!verse) return verse;
  return { ...verse, id: home.verseId(verse.text) };
}

/** 依代號在目前的經句清單（後台＋資料夾）裡找那一句。 */
async function findVerseById(id) {
  if (!/^[0-9a-f]{10}$/.test(String(id || ''))) return null;
  const dv = await collectDailyVerses();
  const v = dv.merged.find(x => home.verseId(x.text) === id);
  return v ? withVerseId(v) : null;
}

/** 依代號找選句（選字製作的早安圖）；不存在或後台已隱藏回 null。 */
function findQuoteById(id) {
  const s = String(id || '');
  if (!shareQuotes.ID_RE.test(s) || !accountsDb.isAvailable()) return null;
  let r = null;
  try { r = accountsDb.getShareQuote(s); } catch (_) { r = null; }
  if (!r || r.hidden_at) return null;
  return { kind: 'quote', id: r.id, text: r.text, source: r.source || '', path: r.path, line: r.line || null };
}

/**
 * 早安圖的內容：q=<選句代號> 或 id=<每日經句代號>。
 * 回傳 { kind: 'quote'|'verse', id, text, source, path?, line? } 或 null。
 */
async function findCardSubject(query) {
  if (query.q) return findQuoteById(query.q);
  const v = await findVerseById(query.id);
  return v ? { ...v, kind: 'verse' } : null;
}

/** 卡片頁尾站名後的字。 */
function cardLabel(subject) {
  return subject && subject.kind === 'quote' ? '經文選句' : '每日經句';
}

/** 站名與網址主機名（卡片頁尾用）。 */
function shareCardSite(req) {
  const siteName = String(config.settings.siteName || 'mdWebview');
  let host = '';
  try { host = new URL(getBaseUrl(req, config.settings.siteUrl) || 'http://x').host; } catch (_) {}
  if (host === 'x') host = '';
  return { siteName, host };
}

/** 卡片參數（日期、問候、版型、尺寸）整理成合法值。 */
function shareCardParams(query, req) {
  // 連結沒帶日期時用「網站時區」的今天（不用伺服器的 UTC）；沒帶問候時用不分時間的「吉祥」，
  // 因為這張圖是給不知道在哪個時區的收件人（LINE 預覽的爬蟲）看的。
  // 瀏覽器端畫卡一定會帶上傳送者自己時區的日期與問候。
  const base = ShareCard.normalizeBase(query.base || query.b);   // 沒帶或不認得一律奶油，舊連結不變
  return {
    date: ShareCard.normalizeDate(query.d) || ShareCard.zonedNow(dailyVerseTimezone()).ymd,
    greeting: ShareCard.GREETINGS.includes(query.g) ? query.g : '吉祥',
    // 底色只影響紙底版型；B 只給奶油，月白／竹青／素紙各有專屬版型（K／L／M）
    layout: ShareCard.layoutFor(query.layout || query.l, base),
    base,
    size: ShareCard.normalizeSize(query.size),
    // size=preview：分享面板裡的小預覽（直式版面、較小的畫布），傳出去的仍是 size=portrait
    preview: query.size === 'preview',
    // 預覽圖：瀏覽器的 Accept 有 image/webp 就出 WebP（更小）；其他情況維持 JPEG
    webp: query.size === 'preview' && /image\/webp/.test(String((req && req.headers.accept) || '')),
    qr: query.qr === '1'
  };
}

/** 卡片上 QR 碼的短網址（只有直式、而且分享面板打開 QR 開關時才畫）。 */
function shareCardQrUrl(req, subject, p) {
  if (!p.qr || p.size !== 'portrait' || !subject) return '';
  return shareQr.qrUrl(getBaseUrl(req, config.settings.siteUrl), subject.kind === 'quote' ? 'quote' : 'verse', subject.id, p.layout);
}

/** GET /api/daily-verse?id=… 取某一句；GET /api/daily-verse/random?not=… 隨機換另一句。 */
async function handleDailyVerseApi(req, res, pathname, query) {
  try {
    if (pathname === '/api/daily-verse/random') {
      const dv = await collectDailyVerses();
      const list = dv.merged;
      if (!list.length) return sendJSON(res, 200, { verse: null, total: 0 });
      const not = String(query.not || '');
      const pool = list.length > 1 ? list.filter(v => home.verseId(v.text) !== not) : list;
      const v = pool[crypto.randomInt(pool.length)];
      res.setHeader('Cache-Control', 'no-store');
      return sendJSON(res, 200, { verse: withVerseId(v), total: list.length });
    }
    const v = await findVerseById(query.id);
    if (!v) return sendJSON(res, 404, { error: 'Verse not found' });
    return sendJSON(res, 200, { verse: v });
  } catch (err) {
    Logger.error('ShareCard', 'Failed to load daily verse', err, req, { share: { ev: 'error', stage: 'verse' } });
    return sendJSON(res, 500, { error: 'Failed to load verse' });
  }
}

/**
 * GET /api/share-card/meta?id=&d= — 前端備援（伺服器不能畫圖時在瀏覽器畫）需要的資料：
 * 經句、背景圖網址、站名、伺服器能不能畫。
 */
async function handleShareCardMeta(req, res, query) {
  try {
    const v = await findCardSubject(query);
    if (!v) return sendJSON(res, 404, { error: 'Verse not found' });
    const p = shareCardParams(query);
    const pics = await shareCardServer.listPics();
    const rel = shareCardServer.pickPic(pics.list, v.id, p.date);
    sendJSON(res, 200, {
      verse: v,
      label: cardLabel(v),
      date: p.date,
      pic: rel ? `/api/pic-card?p=${encodeURIComponent(rel)}` : null,
      qrUrl: shareCardQrUrl(req, v, { ...p, qr: true, size: 'portrait' }),
      renderer: shareCardServer.available(),
      ...shareCardSite(req)
    });
  } catch (err) {
    Logger.error('ShareCard', 'Failed to build share card meta', err, req, { share: { ev: 'error', stage: 'meta', verse: query.id, quote: query.q } });
    sendJSON(res, 500, { error: 'Failed to build share card' });
  }
}

/** 網址上的底色參數：奶油（預設）不寫，舊連結與快取網址維持原樣。 */
function shareCardBaseQs(p, key) {
  return p.base && p.base !== 'cream' ? `&${key}=${p.base}` : '';
}

/** GET /api/share-card.jpg?id=&layout=A|B|C&base=cream|moon|…&size=portrait|preview|og&d=YYYY-MM-DD&g=早安 — 畫好的卡片。 */
async function handleShareCardImage(req, res, query) {
  if (!shareCardServer.available()) {
    return sendJSON(res, 503, { error: 'Share card renderer unavailable', renderer: false });
  }
  try {
    const v = await findCardSubject(query);
    if (!v) return sendJSON(res, 404, { error: 'Verse not found' });
    const p = shareCardParams(query, req);
    const pics = await shareCardServer.listPics();
    const rel = shareCardServer.pickPic(pics.list, v.id, p.date);
    let picAbs = rel ? shareCardServer.resolvePic(rel) : null;
    if (picAbs && !(await shareCardServer.isRealPicPath(picAbs))) picAbs = null;
    const timing = {};
    const buf = await shareCardServer.render({ ...p, verse: v, label: cardLabel(v), picAbs, qr: shareCardQrUrl(req, v, p), ...shareCardSite(req) }, timing);
    const etag = `"sc-${crypto.createHash('md5').update(buf).digest('hex').slice(0, 16)}"`;
    const headers = Object.assign({
      'Content-Type': p.webp ? 'image/webp' : 'image/jpeg',
      'Content-Length': buf.length,
      // 預覽圖網址已含 id／版型／日期／問候，內容固定，瀏覽器可放心久存；其餘維持 1 小時
      'Cache-Control': p.size === 'preview' || p.preview ? 'public, max-age=86400' : 'public, max-age=3600',
      'ETag': etag,
      ...(p.preview ? { 'Vary': 'Accept' } : {}),
      // 瀏覽器開發工具「Timing」看得到：解碼背景圖／畫圖／JPEG 編碼各花幾毫秒（快取命中則只有 cache）
      'Server-Timing': shareCardServerTiming(timing)
    }, SECURITY_HEADERS);
    // dl=1：手機「存圖片」的「直接下載」按鈕。用 attachment 讓瀏覽器（含華為瀏覽器）交給下載管理員存檔
    if (query.dl === '1') {
      const fn = `share-card-${p.date}-${p.layout}${p.base !== 'cream' ? `-${p.base}` : ''}.${p.webp ? 'webp' : 'jpg'}`;
      headers['Content-Disposition'] = `attachment; filename="${fn.replace(/[^\w.-]/g, '')}"`;
    }
    // og 尺寸 = 分享連結的預覽圖（LINE／FB 預覽機器人來抓）；面板內的直式預覽不記，
    // 它們是每次打開面板自動畫的，真正的分享動作由前端回報。
    if (p.size === 'og' && req.method === 'GET') {
      const isQuote = v.kind === 'quote';
      Logger.info('ShareCard', `Share card og:image: layout ${p.layout}, ${isQuote ? 'quote' : 'verse'} ${v.id}${rel ? `, pic ${rel}` : ''}`, req,
        { share: { ev: 'og', layout: p.layout, verse: isQuote ? undefined : v.id, quote: isQuote ? v.id : undefined, pic: rel || undefined } });
    }
    if (req.headers['if-none-match'] === etag) {
      res.writeHead(304, headers);
      return res.end();
    }
    res.writeHead(200, headers);
    res.end(req.method === 'HEAD' ? undefined : buf);
  } catch (err) {
    Logger.error('ShareCard', 'Failed to render share card', err, req, { share: { ev: 'error', stage: 'render', verse: query.id, quote: query.q, layout: query.layout || query.l } });
    if (!res.headersSent) sendJSON(res, 500, { error: 'Failed to render share card' });
  }
}

/** render() 填回的耗時 → Server-Timing 標頭。 */
function shareCardServerTiming(t) {
  const parts = [`cache;desc="${t.cache || 'miss'}"`];
  // read = 從磁碟快取讀成品；decode／draw／encode = 真的畫了一張（thread = 在工作執行緒或主執行緒畫）
  for (const k of ['read', 'decode', 'draw', 'encode']) if (Number.isFinite(t[k])) parts.push(`${k};dur=${t[k]}`);
  if (t.thread) parts.push(`thread;desc="${t.thread}"`);
  return parts.join(', ');
}

/** GET /api/pic-card?p=<相對路徑> — 圖庫裡的背景圖（給瀏覽器備援繪圖用）。 */
async function handlePicCard(req, res, query) {
  const abs = shareCardServer.resolvePic(query.p);
  if (!abs || !(await shareCardServer.isRealPicPath(abs))) {
    return sendJSON(res, 404, { error: 'Not found' });
  }
  const ext = path.extname(abs).toLowerCase();
  const type = ext === '.png' ? 'image/png' : ext === '.webp' ? 'image/webp' : 'image/jpeg';
  try {
    const st = await fs.promises.stat(abs);
    const etag = `"pc-${st.size.toString(36)}-${Math.floor(st.mtimeMs).toString(36)}"`;
    const headers = Object.assign({ 'Content-Type': type, 'Cache-Control': 'public, max-age=86400', 'ETag': etag }, SECURITY_HEADERS);
    if (req.headers['if-none-match'] === etag) { res.writeHead(304, headers); return res.end(); }
    headers['Content-Length'] = st.size;
    res.writeHead(200, headers);
    if (req.method === 'HEAD') return res.end();
    fs.createReadStream(abs).on('error', () => res.destroy()).pipe(res);
  } catch (_) {
    if (!res.headersSent) sendJSON(res, 404, { error: 'Not found' });
  }
}

/**
 * POST /api/share-card/event — 早安圖面板的動作回報（不擋使用者、失敗也不提示）。
 * body：{ ev, verse, layout, d, stage }。背景圖由伺服器依經句＋日期自己算，不信任前端。
 * 事件與欄位定義見 lib/share-stats.js；不記帳號或其他個人資料。
 */
async function handleShareCardEvent(req, res) {
  let data = {};
  data = await readBodyOr413(req, res);
  if (data === null) return;
  const ev = String(data.ev || '');
  if (!shareStats.CLIENT_EVENTS.has(ev)) return sendJSON(res, 400, { error: 'Unknown event' });
  const verseIdStr = /^[0-9a-f]{10}$/.test(String(data.verse || '')) ? String(data.verse) : '';
  const quote = data.quote ? findQuoteById(data.quote) : null;
  const v = quote || (verseIdStr ? await findVerseById(verseIdStr).catch(() => null) : null);
  const layout = data.layout ? ShareCard.normalizeLayout(data.layout) : '';
  let pic = '';
  if (v && shareStats.SEND_EVENTS.has(ev)) {
    try {
      const date = ShareCard.normalizeDate(data.d) || ShareCard.normalizeDate(new Date().toISOString().slice(0, 10));
      const pics = await shareCardServer.listPics();
      pic = shareCardServer.pickPic(pics.list, v.id, date) || '';
    } catch (_) {}
  }
  const share = { ev, layout: layout || undefined, verse: v && !quote ? v.id : undefined, quote: quote ? quote.id : undefined,
    pic: pic || undefined, stage: ev === 'error' ? String(data.stage || '') : undefined };
  const parts = [layout && `layout ${layout}`, v && `${quote ? 'quote' : 'verse'} ${v.id}`, pic && `pic ${pic}`, ev === 'error' && `stage ${share.stage || 'other'}`].filter(Boolean);
  Logger.info('ShareCard', `Share card ${ev}${parts.length ? `: ${parts.join(', ')}` : ''}`, req, { share });
  return sendJSON(res, 200, { ok: true });
}

/**
 * GET /api/admin/share-card：後台看畫圖引擎、字型、圖庫狀態。
 * ?pics=1 另附 gallery（每張圖的大小、寬高、修改時間、可用與否，與被略過的檔案）；
 * ?rescan=1 先立刻重掃圖庫（平常最多每分鐘重掃一次），上傳或改檔後想馬上確認時用。
 */
async function handleAdminShareCard(req, res, query = {}) {
  if (!requireAdmin(req, res, sendJSON)) return;
  try {
    await shareCardServer.listPics(undefined, { force: query.rescan === '1' });
    const out = shareCardServer.status();
    if (query.pics === '1') out.gallery = await shareCardServer.describePics();
    sendJSON(res, 200, out);
  } catch (err) {
    Logger.error('ShareCard', 'Failed to read share card gallery', err, req);
    sendJSON(res, 500, { error: 'Failed to read gallery' });
  }
}

// ── 早安圖 QR 碼的短網址（/V…、/Q…，見 lib/share-qr.js） ─────────────────
let qrFileList = { at: 0, files: null, pending: null };
/** 經文檔清單（每日經句沒填路徑時用出處找經；10 分鐘重掃一次）。 */
function listMdFilesForQr() {
  if (qrFileList.files && Date.now() - qrFileList.at < 10 * 60 * 1000) return Promise.resolve(qrFileList.files);
  if (!qrFileList.pending) {
    qrFileList.pending = collectFilesAsync(getMdRoot())
      .then(files => { qrFileList = { at: Date.now(), files, pending: null }; return files; })
      .catch(err => { qrFileList.pending = null; throw err; });
  }
  return qrFileList.pending;
}

/**
 * GET /V<7 碼><版型>、/Q<7 碼><版型>：掃早安圖上的 QR 進來。
 * 記一筆 qrScan，再 302 轉到原文那一行；找不到就回首頁（每日經句顯示那一句）。
 * 用 302（不用 301），經文或行號改了，舊圖上的 QR 也會跟著轉到新的地方。
 */
async function handleShareQrRedirect(req, res, parsed) {
  let location = '/';
  let share = { ev: 'qrScan', layout: parsed.layout || undefined };
  try {
    if (parsed.kind === 'quote') {
      let r = null;
      if (accountsDb.isAvailable()) {
        try { r = accountsDb.getShareQuoteByPrefix(parsed.code); } catch (_) { r = null; }
      }
      if (r && !r.hidden_at && r.path) {
        location = shareQr.fileUrl(r.path, r.line);
        share.quote = r.id;
      }
    } else {
      const dv = await collectDailyVerses();
      const v = dv.merged.find(x => home.verseId(x.text).startsWith(parsed.code));
      if (v) {
        const id = home.verseId(v.text);
        share.verse = id;
        const target = await shareQr.locateVerse(v, { resolveMdPath, listFiles: async () => (await listMdFilesForQr()).filter(f => !f.page) });
        location = target ? shareQr.fileUrl(target.path, target.line) : `/?verse=${id}`;
      }
    }
  } catch (err) {
    Logger.warn('ShareCard', `QR redirect lookup failed: ${err && err.message ? err.message : err}`, req);
  }
  if (req.method === 'GET') {
    const what = share.quote ? `quote ${share.quote}` : share.verse ? `verse ${share.verse}` : `unknown ${parsed.kind} ${parsed.code}`;
    Logger.info('ShareCard', `Share card qrScan: ${parsed.layout ? `layout ${parsed.layout}, ` : ''}${what} -> ${location}`, req, { share });
  }
  res.writeHead(302, Object.assign({ Location: location, 'Cache-Control': 'no-store' }, SECURITY_HEADERS));
  res.end();
}

/**
 * GET /F<14 碼>[L<行>]：經文某一行的短分享連結（lib/share-link.js）。
 * 用經文清單反查路徑，302 轉到 /?file=…&line=…；找不到（改名、刪除、辭典）回首頁。
 * 用 302 不用 301：檔案改名後換個碼，舊連結不會被瀏覽器永久記成錯的。
 * 爬蟲（LINE、Google Chat 預覽）跟著轉址後，拿到的是原本那一頁的預覽。
 */
async function handleShortFileRedirect(req, res, parsed) {
  let location = '/';
  let found = null;
  try {
    const files = await listMdFilesForQr();
    found = shareLink.resolve(files, parsed.code);
    if (found) {
      location = shareQr.fileUrl(found.path, parsed.line) + (parsed.mindmap ? '&mm=1' : parsed.outlineMap ? '&mm=2' : '');
      if (found.ambiguous) Logger.warn('ShareLink', `Short link code ${parsed.code} matches several files; using ${found.path}`, req);
    }
  } catch (err) {
    Logger.warn('ShareLink', `Short link lookup failed: ${err && err.message ? err.message : err}`, req);
  }
  if (req.method === 'GET') {
    Logger.info('ShareLink', `Short link ${parsed.code}${parsed.line ? ` line ${parsed.line}` : ''} -> ${found ? found.path : 'home (not found)'}`, req, { path: found ? found.path : null, code: parsed.code });
  }
  res.writeHead(302, Object.assign({ Location: location, 'Cache-Control': 'no-store' }, SECURITY_HEADERS));
  res.end();
}

/** 首頁 HTML，og／twitter 標籤換成早安圖（og 為 null 時原樣送出）。 */
function sendIndexWithShareOg(req, res, og, crawlBody = null) {
  const nonce = crypto.randomBytes(16).toString('base64');
  getIndexHtml(nonce, req, (err, baseHtmlBuffer) => {
    if (err) {
      res.writeHead(500, Object.assign({ 'Content-Type': 'text/plain' }, SECURITY_HEADERS));
      return res.end('Server Error');
    }
    let html = baseHtmlBuffer.toString('utf-8');
    if (og) {
      const title = escapeHtmlString(og.title);
      const desc = escapeHtmlString(og.desc);
      const img = escapeHtmlString(og.img);
      const url = escapeHtmlString(og.url);
      const rep = (re, tag) => { html = re.test(html) ? html.replace(re, () => tag) : html.replace('</head>', () => `  ${tag}\n</head>`); };
      rep(/<meta property="og:title"[^>]*>/i, `<meta property="og:title" content="${title}">`);
      rep(/<meta property="og:description"[^>]*>/i, `<meta property="og:description" content="${desc}">`);
      rep(/<meta property="og:url"[^>]*>/i, `<meta property="og:url" content="${url}">`);
      rep(/<meta property="og:image" content="[^"]*">/i, `<meta property="og:image" content="${img}">`);
      rep(/<meta property="og:image:type"[^>]*>/i, '<meta property="og:image:type" content="image/jpeg">');
      rep(/<meta name="twitter:title"[^>]*>/i, `<meta name="twitter:title" content="${title}">`);
      rep(/<meta name="twitter:description"[^>]*>/i, `<meta name="twitter:description" content="${desc}">`);
      rep(/<meta name="twitter:image" content="[^"]*">/i, `<meta name="twitter:image" content="${img}">`);
      // 有自己網址的頁面（資料夾總覽）：canonical、<title>、description 也換成這一頁，
      // 否則搜尋引擎會把它當成首頁的重複頁，sitemap 列了也不收錄。
      if (og.canonical) {
        rep(/<link rel="canonical"[^>]*>/i, `<link rel="canonical" href="${url}">`);
        rep(/<meta name="description"[^>]*>/i, `<meta name="description" content="${desc}">`);
        html = html.replace(/<title>[^<]*<\/title>/i, () => `<title>${title}</title>`);
      }
    }
    if (crawlBody) {
      html = html.replace(/<div class="welcome-screen" id="welcomeScreen">/i, '<div class="welcome-screen" id="welcomeScreen" style="display:none">');
      html = html.replace(/<div class="content-wrapper" id="contentWrapper" style="display:none">/i, '<div class="content-wrapper" id="contentWrapper" style="display:block">');
      html = html.replace(/<article class="markdown-body" id="markdownBody"><\/article>/i, () => `<article class="markdown-body" id="markdownBody">${crawlBody}</article>`);
    }
    const headers = indexHtmlHeaders({ 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-cache' }, nonce);
    sendCompressed(req, res, 200, headers, Buffer.from(html, 'utf-8'));
  });
}

/** og:title 用的第一段（去掉句末標點，太長截斷）。 */
function shareOgFirst(text) {
  const plain = Array.from(String(text).replace(/[，。；：、！？,.;:!?]+$/, ''));
  return plain.length > 40 ? `${plain.slice(0, 38).join('')}…` : plain.join('');
}

/**
 * 分享連結 /?verse=<id>&d=&g=&l= ：一般讀者照常拿到首頁（前端會顯示那一句），
 * 但 og:title / og:description / og:image 換成這一句與它的早安圖，LINE、Facebook 預覽就會出現卡片。
 */
async function handleVerseShareLink(req, res, query) {
  const v = await findVerseById(query.verse).catch(() => null);
  let og = null;
  if (v) {
    const p = shareCardParams(query);
    // 有人點開了分享出去的早安圖連結（爬蟲來抓預覽時 isBotEntry 會把它排除）。
    if (req.method === 'GET') {
      Logger.info('ShareCard', `Share card visit: layout ${p.layout}, verse ${v.id}`, req, { share: { ev: 'visit', layout: p.layout, verse: v.id } });
    }
    const baseUrl = getBaseUrl(req, config.settings.siteUrl);
    const site = config.settings.siteName || 'mdWebview';
    const qs = `id=${v.id}&layout=${p.layout}${shareCardBaseQs(p, 'base')}&size=og&d=${p.date}&g=${encodeURIComponent(p.greeting)}`;
    og = {
      title: `${p.greeting}．${shareOgFirst(v.text)}`,
      desc: `${v.text}${v.source ? `　《${v.source}》` : ''}　— ${site} · 每日經句`,
      img: `${baseUrl}/api/share-card.jpg?${qs}`,
      url: `${baseUrl}/?verse=${v.id}&d=${p.date}&g=${encodeURIComponent(p.greeting)}&l=${p.layout}${shareCardBaseQs(p, 'b')}`
    };
  }
  sendIndexWithShareOg(req, res, og);
}

/** 選句的分享連結：打開那一篇並跳到那一行，預覽圖是那張早安圖。 */
function quoteShareUrl(baseUrl, quote, p) {
  return `${baseUrl}/?file=${encodeURIComponent(quote.path)}${quote.line ? `&line=${quote.line}` : ''}` +
    `&quote=${quote.id}&d=${p.date}&g=${encodeURIComponent(p.greeting)}&l=${p.layout}${shareCardBaseQs(p, 'b')}`;
}

/**
 * 選句分享連結 /?file=<經文>&line=<行>&quote=<id>&d=&g=&l= ：讀者直接看到那一篇的那一行，
 * og 換成這段選句的早安圖。代號不存在或已隱藏時就是一般的經文連結。
 */
function handleQuoteShareLink(req, res, query) {
  const q = findQuoteById(query.quote);
  let og = null;
  if (q) {
    const p = shareCardParams(query);
    if (req.method === 'GET') {
      Logger.info('ShareCard', `Share card visit: layout ${p.layout}, quote ${q.id}`, req, { share: { ev: 'visit', layout: p.layout, quote: q.id } });
    }
    const baseUrl = getBaseUrl(req, config.settings.siteUrl);
    const site = config.settings.siteName || 'mdWebview';
    const qs = `q=${q.id}&layout=${p.layout}${shareCardBaseQs(p, 'base')}&size=og&d=${p.date}&g=${encodeURIComponent(p.greeting)}`;
    og = {
      title: `${p.greeting}．${shareOgFirst(q.text)}`,
      desc: `${q.text}${q.source ? `　《${q.source}》` : ''}　— ${site} · 經文選句`,
      img: `${baseUrl}/api/share-card.jpg?${qs}`,
      url: quoteShareUrl(baseUrl, q, p)
    };
  }
  sendIndexWithShareOg(req, res, og);
}

/**
 * POST /api/share-card/quote { path, line, text } — 用選取的經文建立選句（要登入）。
 * 伺服器到原檔核對並擷取文字（見 lib/share-quotes.js），回傳 { quote }。
 * 同一人同一篇同一段字重按拿回同一個代號；每人每小時／每天有配額（管理員不限）。
 */
async function handleCreateShareQuote(req, res) {
  if (IS_SINGLE_USER || !accountsDb.isAvailable()) {
    return sendJSON(res, 503, { error: '這個網站沒有開啟帳號功能', code: 'UNAVAILABLE' });
  }
  if (!accounts.isSameOriginStrict(req)) return sendJSON(res, 403, { error: '請求來源不符', code: 'BAD_ORIGIN' });
  if (!accounts.isJsonRequest(req)) return sendJSON(res, 415, { error: '只接受 JSON 請求', code: 'JSON_REQUIRED' });
  const user = require('./session').getUser(req);
  if (!user) return sendJSON(res, 401, { error: '登入後才能用選取的經文製作早安圖', code: 'LOGIN_REQUIRED' });
  let data = {};
  data = await readBodyOr413(req, res);
  if (data === null) return;
  const text = typeof data.text === 'string' ? data.text : '';
  const r = resolveMdPath(typeof data.path === 'string' ? data.path : '');
  if (!r) return sendJSON(res, 404, { error: '找不到這一篇', code: 'NOT_FOUND' });
  // 要翻全文才找得到（或找不到）的次數有上限（lib/share-quotes.js）；行號附近就找到的退還
  const refund = shareQuotes.chargeAttempt(user.id);
  if (!refund) {
    res.setHeader('Retry-After', '600');
    return sendJSON(res, 429, { error: '試了太多次，請過幾分鐘再選一次', code: 'TOO_MANY_TRIES' });
  }
  try {
    const inside = await isRealPathWithinRoot(r.root, r.resolved).catch(() => false);
    if (!inside) return sendJSON(res, 404, { error: '找不到這一篇', code: 'NOT_FOUND' });
    const st = await fs.promises.stat(r.resolved);
    if (st.size > shareQuotes.MAX_SOURCE_BYTES) return sendJSON(res, 413, { error: '這一篇太大，無法製作', code: 'TOO_LARGE' });
    const md = await fs.promises.readFile(r.resolved, 'utf-8');
    const lineNum = Number.parseInt(data.line, 10);
    const got = await shareQuotes.extractQuoteAsync(md, text, Number.isInteger(lineNum) ? lineNum : null);
    if (!got.scanned) refund();
    if (!got.ok) {
      const msg = {
        EMPTY: '沒有選到文字',
        TOO_LONG: `選取太長，早安圖最多 ${shareQuotes.MAX_CHARS} 字`,
        TOO_SHORT: `請至少選 ${shareQuotes.MIN_CHARS} 個字`,
        NOT_IN_SOURCE: '這段文字對不回經文原文，請重新選取'
      }[got.code] || '無法製作';
      return sendJSON(res, 400, { error: msg, code: got.code, max: shareQuotes.MAX_CHARS, length: got.length });
    }
    const key = shareQuotes.textKey(got.text);
    const existing = accountsDb.findShareQuote(user.id, r.relPath, key);
    if (existing && existing.hidden_at) {
      return sendJSON(res, 403, { error: '這段文字的早安圖已被管理員停用', code: 'HIDDEN' });
    }
    if (existing) return sendJSON(res, 200, { quote: findQuoteById(existing.id), reused: true });
    if (user.role !== 'admin') {
      const t = Date.now();
      if (accountsDb.countShareQuotesSince(user.id, t - 3600 * 1000) >= shareQuotes.QUOTA_PER_HOUR ||
          accountsDb.countShareQuotesSince(user.id, t - 24 * 3600 * 1000) >= shareQuotes.QUOTA_PER_DAY) {
        Logger.warn('ShareCard', `Share quote quota reached for user ${user.id}`, req);
        return sendJSON(res, 429, { error: '今天製作的早安圖太多了，請稍後再試', code: 'QUOTA' });
      }
    }
    let row = null;
    for (let i = 0; i < 3 && !row; i++) {
      const id = crypto.randomBytes(5).toString('hex');
      if (accountsDb.getShareQuote(id)) continue;
      row = accountsDb.createShareQuote({ id, userId: user.id, path: r.relPath, line: got.line, text: got.text,
        source: shareQuotes.sourceTitle(r.relPath), textKey: key });
    }
    if (!row) throw new Error('could not allocate quote id');
    Logger.info('ShareCard', `Share quote created: ${row.id} from "${r.relPath}" line ${got.line}`, req, { path: r.relPath });
    return sendJSON(res, 200, { quote: findQuoteById(row.id) });
  } catch (err) {
    Logger.error('ShareCard', 'Failed to create share quote', err, req, { share: { ev: 'error', stage: 'quote' } });
    if (!res.headersSent) sendJSON(res, 500, { error: '製作失敗，請稍後再試' });
  }
}

/** GET /api/share-card/quote?id= — 選句內容（公開；已隱藏回 404）。 */
function handleGetShareQuote(req, res, query) {
  const q = findQuoteById(query.id);
  if (!q) return sendJSON(res, 404, { error: 'Not found' });
  sendJSON(res, 200, { quote: q });
}

/** GET /api/admin/share-quotes?q=&offset= — 後台選句清單。 */
function handleAdminShareQuotes(req, res, query) {
  if (!requireAdmin(req, res, sendJSON)) return;
  if (!accountsDb.isAvailable()) return sendJSON(res, 200, { total: 0, items: [] });
  const offset = Math.max(0, Number.parseInt(query.offset, 10) || 0);
  const list = accountsDb.listShareQuotes({ q: String(query.q || '').slice(0, 100), limit: 50, offset });
  sendJSON(res, 200, {
    total: list.total,
    offset,
    items: list.items.map(r => ({ id: r.id, text: r.text, source: r.source || '', path: r.path, line: r.line || null,
      user: r.user_label || '', createdAt: r.created_at, hidden: !!r.hidden_at }))
  });
}

/** POST /api/admin/share-quotes/hide { id, hidden } — 隱藏／恢復選句（隱藏後圖片與預覽都失效）。 */
async function handleAdminHideShareQuote(req, res) {
  if (!requireAdmin(req, res, sendJSON)) return;
  if (!accounts.lenientSameOrigin(req)) return sendJSON(res, 403, { error: '請求來源不符', code: 'BAD_ORIGIN' });
  let data = {};
  data = await readBodyOr413(req, res);
  if (data === null) return;
  const id = String(data.id || '');
  if (!shareQuotes.ID_RE.test(id) || !accountsDb.isAvailable()) return sendJSON(res, 400, { error: 'Invalid id' });
  if (!accountsDb.setShareQuoteHidden(id, !!data.hidden)) return sendJSON(res, 404, { error: 'Not found' });
  Logger.info('Admin', `Share quote ${id} ${data.hidden ? 'hidden' : 'restored'}`, req);
  sendJSON(res, 200, { ok: true });
}

  return {
    collectDailyVerses,
    handleAdminDailyVerses,
    withVerseId,
    handleDailyVerseApi,
    handleShareCardMeta,
    handleShareCardImage,
    handlePicCard,
    handleShareCardEvent,
    handleAdminShareCard,
    listMdFilesForQr,
    handleShareQrRedirect,
    handleShortFileRedirect,
    sendIndexWithShareOg,
    handleVerseShareLink,
    handleQuoteShareLink,
    handleCreateShareQuote,
    handleGetShareQuote,
    handleAdminShareQuotes,
    handleAdminHideShareQuote
  };
}

module.exports = { create };
