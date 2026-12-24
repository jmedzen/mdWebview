'use strict';
/**
 * @file lib/cbeta-cite.js — 「引用複製」要的 CBETA 出處（POST /api/cite，前端 cite-copy.js）
 *
 * 經藏裡的 CBETA 經文檔沒有頁欄行、校勘記，所以向 CBETA API 取這一卷的 HTML，把選取的字對到
 * 原書的位置，回傳：卷、品名、起訖行首資訊、範圍內的校勘。
 *
 *   - 送去 CBETA 的只有經號與卷號；讀者選了哪些字、讀者是誰都不送。
 *   - 卷的 HTML 存在 INDEX_DIR/cbeta-cache（可隨時刪），30 天內不重抓；CBETA 連不上時用舊的。
 *   - 查不到就回 { cbeta: { … }, found: false }，前端改用「冊、經號」，不編造頁碼。
 */
const fs = require('fs');
const path = require('path');
const zlib = require('zlib');
const { promisify } = require('util');

const gzip = promisify(zlib.gzip);
const gunzip = promisify(zlib.gunzip);

const API_BASE = 'https://cbdata.dila.edu.tw/stable/';
const VERSION_URL = 'https://cbetaonline.dila.edu.tw/getData.php?type=cbapi';
const FETCH_TIMEOUT_MS = 8000;
const DEADLINE_MS = 15000;           // 一次查詢最多等多久（可能要看好幾卷）
const JUAN_TTL_MS = 30 * 86400000;
const VERSION_TTL_MS = 86400000;
const VERSION_RETRY_MS = 600000;
const MAX_BYTES = 12 * 1024 * 1024;
const MAX_JUANS_PER_QUERY = 6;
const MAX_CACHE_FILES = 3000;
const MAX_PARSED = 8;
const TEXT_MAX = 6000;
const CTX = 40;                      // 選取前後各取幾個字來分辨重複的句子
const UPSTREAM_PER_MIN = 90;         // 全站每分鐘最多向 CBETA 要幾次
const PER_IP_PER_MIN = 40;

const CANONS = '(?:ZS|ZW|GA|GB|LC|TX|CC|YP|[A-Z])';
const FILE_RE = new RegExp(`^(${CANONS})([ABab]?\\d{3,4}[A-Za-z]?)(?=[《\\s_.-]|$)`);
const LB_RE = new RegExp(`^(${CANONS})(\\d{2,3})n([ABab]?\\d{3,4}[A-Za-z]?)_?p([a-z]?)(\\d{3,4})([a-z])(\\d{2})$`);

// ── 純函式 ──────────────────────────────────────────────────

/** 檔名開頭的經號：「T1800《請觀音經疏》.md」→ { work:'T1800', canon:'T', no:'1800' }；不是 CBETA 經號回 null。 */
function workOfFile(filePath) {
  const base = String(filePath || '').split('/').pop().replace(/\.md$/i, '');
  const m = FILE_RE.exec(base);
  if (!m) return null;
  return { work: m[1] + m[2], canon: m[1], no: m[2].replace(/^0+(?=\d)/, '') };
}

/** CBETA 檔頭「第 39 冊」→ 'T39'；沒有寫冊數回 ''。 */
function volOfHeader(canon, lines) {
  for (const l of lines.slice(0, 12)) {
    const m = /【經文資訊】.*?第\s*(\d+)\s*冊/.exec(l);
    if (m) return canon + m[1].padStart(2, '0');
  }
  return '';
}

/** 只留文字與數字：標點、空白、Markdown 記號兩邊都不一樣，比對時一律不看。 */
const norm = s => String(s || '').replace(/[^\p{L}\p{N}]+/gu, '');

const ENT = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ' };
const decode = s => s.replace(/&(?:#x([0-9a-f]+)|#(\d+)|(\w+));/gi, (all, h, d, n) => {
  if (n) return ENT[n.toLowerCase()] || all;
  const c = parseInt(h || d, h ? 16 : 10);
  return c > 0 && c <= 0x10ffff ? String.fromCodePoint(c) : '';
});
const attr = (tag, name) => {
  const m = new RegExp(`\\s${name}=(?:"([^"]*)"|'([^']*)')`).exec(tag);
  return m ? decode(m[1] !== undefined ? m[1] : m[2]) : '';
};
const plain = html => decode(html.replace(/<[^>]*>/g, '')).replace(/\s+/g, ' ').trim();
const unpad = s => s.replace(/^0+(?=.)/, '');

/**
 * 一卷的 HTML → { text, lbs:[[位置,行首資訊,R版]], notes:[[位置,標記,標號,校勘id]], mulu:[[位置,品名]], notesText }。
 * text 是 norm 過的整卷文字，位置都是它的索引。
 */
function parseJuan(html) {
  const src = String(html || '');
  let from = src.search(/<div id=['"]body['"]/);
  if (from < 0) from = 0;
  let to = src.search(/<div id=['"]back['"]/);
  if (to < from) to = src.search(/<div id=['"]cbeta-copyright['"]/);
  if (to < from) to = src.length;
  const out = { text: '', lbs: [], notes: [], mulu: [], notesText: new Map() };
  const buf = [];
  let n = 0;
  // 行首資訊、星號、CBETA 註記的行號是畫面標示，不是經文
  const body = src.slice(from, to).replace(/<span class=['"](?:cbeta-linehead|star)['"][^>]*>[^<]*<\/span>/g, '');
  const re = /<span class=["']lb(?:\s[^"']*)?["']([^>]*)>[^<]*<\/span>|<([^>]*)>|([^<]+)/g;
  let m;
  while ((m = re.exec(body))) {
    if (m[3] !== undefined) {
      const t = norm(decode(m[3]));
      if (t) { buf.push(t); n += t.length; }
    } else if (m[1] !== undefined) {
      out.lbs.push([n, attr(m[1], 'id'), attr(m[1], 'data-lr')]);
    } else if (/^mulu\b/.test(m[2])) {
      const s = attr(m[2], 's');
      if (s) out.mulu.push([n, s]);
    } else if (/^a\b/.test(m[2]) && /\snoteAnchor|["']noteAnchor/.test(m[2])) {
      const cls = attr(m[2], 'class');
      const id = attr(m[2], 'href').replace(/^#/, '');
      if (!id) continue;
      if (/\badd\b/.test(cls)) {
        const k = `[A${unpad(id.split('_')[2] || '')}]`;
        out.notes.push([n, k, k, id]);
      } else if (/\bstar\b/.test(cls)) {
        out.notes.push([n, '[＊]', `[＊${attr(m[2], 'data-star-no')}]`, id]);
      } else {
        const k = `[${attr(m[2], 'data-label') || unpad(id.split('-')[0].slice(-3))}]`;
        out.notes.push([n, k, k, id]);
      }
    }
  }
  out.text = buf.join('');
  const back = /<(div|span) class=['"]footnote[^'"]*['"] id=['"]([^'"]+)['"][^>]*>([\s\S]*?)<\/\1>(?=\s*(?:<(?:div|span)\b|<\/div>|$))/g;
  const tail = src.slice(to);
  while ((m = back.exec(tail))) out.notesText.set(m[2], plain(m[3]));
  return out;
}

/** 位置 pos 之前最後一筆（含同位置）；陣列依位置排序。 */
function lastAt(list, pos) {
  let lo = 0, hi = list.length;
  while (lo < hi) { const mid = (lo + hi) >> 1; if (list[mid][0] <= pos) lo = mid + 1; else hi = mid; }
  return lo ? list[lo - 1] : null;
}

const commonTail = (a, b) => { let i = 0; while (i < a.length && i < b.length && a[a.length - 1 - i] === b[b.length - 1 - i]) i++; return i; };
const commonHead = (a, b) => { let i = 0; while (i < a.length && i < b.length && a[i] === b[i]) i++; return i; };

/** 所有出現 needle 的位置裡，前後文最吻合的一個：{ s, e, ctx }；沒有回 null。 */
function bestAt(text, needle, pre, suf) {
  let best = null;
  for (let i = text.indexOf(needle); i >= 0; i = text.indexOf(needle, i + 1)) {
    const e = i + needle.length;
    const ctx = commonTail(text.slice(Math.max(0, i - CTX), i), pre) + commonHead(text.slice(e, e + CTX), suf);
    if (!best || ctx > best.ctx) best = { s: i, e, ctx };
  }
  return best;
}

/**
 * 選取的字（norm 過）在這一卷的哪裡。完全相同優先；兩邊有幾個字不同（異體、修訂）時，
 * 用開頭與結尾各幾個字夾出範圍，長度差太多就不算。
 */
function locate(text, needle, pre = '', suf = '') {
  if (!needle) return null;
  const hit = bestAt(text, needle, pre, suf);
  if (hit) return Object.assign(hit, { exact: true });
  for (const k of [16, 10, 7]) {
    if (needle.length < k * 2) continue;
    for (let a = 0; a <= Math.min(12, needle.length - 2 * k); a += 3) {
      const h = bestAt(text, needle.slice(a, a + k), pre + needle.slice(0, a), needle.slice(a + k));
      if (!h) continue;
      for (let b = 0; b <= Math.min(12, needle.length - 2 * k); b += 3) {
        const end = needle.length - b;
        const tail = needle.slice(end - k, end);
        const want = h.s - a + needle.length;
        const slack = Math.max(6, Math.round(needle.length * 0.08));
        const t = text.indexOf(tail, Math.max(h.s, want - b - k - slack));
        if (t < 0 || Math.abs(t + k + b - want) > slack) continue;
        return { s: Math.max(0, h.s - a), e: Math.min(text.length, t + k + b), ctx: h.ctx, exact: false };
      }
    }
  }
  return null;
}

const splitLb = id => {
  const m = LB_RE.exec(id || '');
  return m ? { vol: m[1] + m[2], no: unpad(m[3]), prefix: m[4], page: m[4] + unpad(m[5]), col: m[6], line: unpad(m[7]) } : null;
};

/** 起訖頁欄行：「p. 968a7-15」「p. 5a10-c13」「pp. 1c19-2a5」。 */
function pageRange(a, b) {
  if (!a || !b) return '';
  if (a.page !== b.page) return `pp. ${a.page}${a.col}${a.line}-${b.page}${b.col}${b.line}`;
  if (a.col !== b.col) return `p. ${a.page}${a.col}${a.line}-${b.col}${b.line}`;
  return `p. ${a.page}${a.col}${a.line}${a.line === b.line ? '' : '-' + b.line}`;
}

/** 卍續藏另有新文豐版（R）與原版（Z）的頁碼：「R017.0684.a18」→ ['R017','0684','a18'] 與 Z 的 ['2B'…]。 */
function zEdition(lr) {
  const m = /^R(\d{3})\.(\d{4})\.([a-z])(\d{2})$/.exec(lr || '');
  if (!m) return null;
  const r = Number(m[1]);
  const vol = r <= 95 ? `Z 1:${r}` : r <= 127 ? `Z 2:${r - 95}` : `Z 2B:${r - 127}`;
  const p = Number(m[2]);
  const leaf = Math.ceil(p / 2);
  // 原版一葉兩面四欄：單數頁是 a、b，雙數頁是 c、d
  const col = p % 2 ? m[3] : (m[3] === 'a' ? 'c' : 'd');
  return { r: { vol: `R${r}`, raw: `R${m[1]}_p${m[2]}${m[3]}${m[4]}`, page: String(p), col: m[3], line: unpad(m[4]) },
    z: { vol, raw: `${vol}_p${String(leaf).padStart(4, '0')}${col}${m[4]}`, page: String(leaf), col, line: unpad(m[4]) } };
}

function altEditions(la, lb) {
  const a = zEdition(la), b = zEdition(lb);
  if (!a || !b) return null;
  const one = k => ({
    book: `${a[k].vol}, ${pageRange(a[k], b[k])}`,
    line: a[k].raw === b[k].raw ? a[k].raw : `${a[k].raw} ~ ${b[k].raw}`,
  });
  const r = one('r'), z = one('z');
  return { book: ` // ${r.book} // ${z.book}`, line: ` // ${r.line} // ${z.line}` };
}

/** 對到的範圍 → 出處資料。notes 的 at 是「選取的第幾個字（不算標點）之前」。 */
function describe(parsed, hit) {
  const first = lastAt(parsed.lbs, hit.s), last = lastAt(parsed.lbs, hit.e - 1);
  const a = first && splitLb(first[1]), b = last && splitLb(last[1]);
  if (!a || !b) return null;
  const pin = lastAt(parsed.mulu, hit.s);
  const alt = altEditions(first[2], last[2]);
  const notes = parsed.notes.filter(x => x[0] >= hit.s && x[0] < hit.e)
    .map(x => ({ at: x[0] - hit.s, mark: x[1], label: x[2], text: parsed.notesText.get(x[3]) || '' }))
    .filter(x => x.text);   // 星號可能指向別卷的校勘，這一卷的資料裡沒有內容
  return {
    vol: a.vol, no: a.no, pages: pageRange(a, b),
    lineHead: (first[1] === last[1] ? first[1] : `${first[1]} ~ ${last[1]}`),
    altBook: alt ? alt.book : '', altLine: alt ? alt.line : '',
    pin: pin ? pin[1] : '', notes,
  };
}

const DIGIT = { 〇: 0, 零: 0, 一: 1, 二: 2, 三: 3, 四: 4, 五: 5, 六: 6, 七: 7, 八: 8, 九: 9 };
/** 中文數字（到千）→ 數；「一百二十」「廿三」「二〇〇」都認。看不懂回 0。 */
function cnNum(s) {
  if (/^\d+$/.test(s)) return Number(s);
  const t = s.replace(/廿/g, '二十').replace(/卅/g, '三十');
  if (/^[〇零一二三四五六七八九]+$/.test(t)) return Number([...t].map(c => DIGIT[c]).join(''));
  let sum = 0, cur = 0;
  for (const c of t) {
    if (c in DIGIT) cur = DIGIT[c];
    else { sum += (cur || 1) * { 十: 10, 百: 100, 千: 1000 }[c]; cur = 0; }
  }
  return sum + cur;
}

/** 依檔案裡「卷第N」的標示與所在位置，排出要先看哪幾卷。 */
function juanOrder(juans, lines, line) {
  if (juans.length <= 1) return juans.slice();
  let idx = -1;
  for (let i = Math.min(line, lines.length) - 1; i >= 0; i--) {
    const l = lines[i];
    if (l.length > 80 || !l.includes('卷')) continue;
    const m = /卷第?([〇零一二三四五六七八九十百千廿卅]+|\d+)/.exec(l);
    if (m) { idx = juans.indexOf(cnNum(m[1])); if (idx >= 0) break; }
  }
  if (idx < 0) idx = Math.min(juans.length - 1, Math.floor(juans.length * line / Math.max(1, lines.length)));
  const out = [juans[idx]];
  for (let d = 1; d < juans.length && out.length < MAX_JUANS_PER_QUERY; d++) {
    if (juans[idx + d] !== undefined) out.push(juans[idx + d]);
    if (juans[idx - d] !== undefined) out.push(juans[idx - d]);
  }
  return out.slice(0, MAX_JUANS_PER_QUERY);
}

/** 選取處在檔案裡的前後文（norm 過）。檔案裡找不到這段字時退回前端給的前文。 */
function contextInFile(lines, line, needle, pre) {
  const from = Math.max(0, line - 9);
  const head = norm(lines.slice(from, line - 1).join(''));
  let body = '';
  for (let i = line - 1; i < lines.length && body.length < needle.length + 4000; i++) body += norm(lines[i]);
  const all = head + body;
  let best = null;
  for (let i = all.indexOf(needle, head.length); i >= 0; i = all.indexOf(needle, i + 1)) {
    const score = commonTail(all.slice(Math.max(0, i - CTX), i), pre);
    if (!best || score > best.score) best = { i, score };
  }
  if (!best) return { pre, suf: '' };
  return { pre: all.slice(Math.max(0, best.i - CTX), best.i), suf: all.slice(best.i + needle.length, best.i + needle.length + CTX) };
}

/** 選取處所在的小標題（不是 CBETA 的檔案用）；「# 」以外的卷題照列。 */
function headingBefore(lines, line) {
  for (let i = Math.min(line, lines.length) - 1; i >= 0; i--) {
    const m = /^\s{0,3}#{1,6}\s+(.+?)\s*#*\s*$/.exec(lines[i]);
    if (!m) continue;
    const t = m[1].replace(/!?\[\[(?:[^\]|]*\|)?([^\]]*)\]\]/g, '$1').replace(/\[\^[^\]]*\]/g, '').replace(/\[([^\]]*)\]\([^)]*\)/g, '$1')
      .replace(/<[^>]*>/g, '').replace(/[*_`~=]+/g, '').trim();
    if (t) return t.slice(0, 60);
  }
  return '';
}

// ── 取資料與路由 ────────────────────────────────────────────

/**
 * @param {object} host
 *   cacheDir、resolveMdPath、getMdRoot、isRealPathWithinRoot、readBodyOr413、sendJSON、
 *   sameOrigin(req)、clientKey(req)、isBot(req)、logger、fetchImpl（測試用）
 */
function create(host) {
  const { cacheDir, resolveMdPath, getMdRoot, isRealPathWithinRoot, readBodyOr413, sendJSON, sameOrigin, clientKey, isBot, logger } = host;
  const doFetch = host.fetchImpl || ((...a) => fetch(...a));
  const linesCache = require('./file-lines-cache').createFileLinesCache({ maxBytes: 48 * 1024 * 1024 });
  const inflight = new Map();
  const parsedCache = new Map();
  const ipHits = new Map();
  let upstream = { t: 0, n: 0 };
  let version = { v: '', t: 0, tried: 0 };
  let writes = 0;

  function allowIp(req) {
    const k = clientKey(req), now = Date.now();
    let e = ipHits.get(k);
    if (!e || now - e.t > 60000) { e = { t: now, n: 0 }; ipHits.set(k, e); }
    if (ipHits.size > 5000) for (const [key, v] of ipHits) if (now - v.t > 60000 || ipHits.size > 5000) ipHits.delete(key);
    return ++e.n <= PER_IP_PER_MIN;
  }

  async function get(url) {
    const now = Date.now();
    if (now - upstream.t > 60000) upstream = { t: now, n: 0 };
    if (++upstream.n > UPSTREAM_PER_MIN) throw new Error('CBETA request budget used up');
    const res = await doFetch(url, { signal: AbortSignal.timeout(FETCH_TIMEOUT_MS), headers: { Accept: 'application/json, text/plain, */*' } });
    if (!res.ok) throw new Error(`CBETA answered ${res.status}`);
    const size = Number(res.headers && res.headers.get && res.headers.get('content-length')) || 0;
    if (size > MAX_BYTES) throw new Error('CBETA response too large');
    const text = await res.text();
    if (text.length > MAX_BYTES) throw new Error('CBETA response too large');
    return text;
  }

  async function prune() {
    const names = await fs.promises.readdir(cacheDir);
    if (names.length <= MAX_CACHE_FILES) return;
    const st = [];
    for (const n of names) { try { st.push([n, (await fs.promises.stat(path.join(cacheDir, n))).mtimeMs]); } catch (_) { /* 剛被刪 */ } }
    st.sort((a, b) => a[1] - b[1]);
    for (const [n] of st.slice(0, names.length - Math.floor(MAX_CACHE_FILES * 0.9))) await fs.promises.unlink(path.join(cacheDir, n)).catch(() => {});
  }

  async function writeCache(file, obj) {
    try {
      await fs.promises.mkdir(cacheDir, { recursive: true });
      const tmp = `${file}.${process.pid}.${Date.now()}.tmp`;
      await fs.promises.writeFile(tmp, await gzip(JSON.stringify(obj)));
      await fs.promises.rename(tmp, file);
      if (writes++ % 50 === 0) await prune();
    } catch (err) { logger.warn('Cite', `CBETA cache write failed: ${err.message}`); }
  }

  /** 一卷：{ html, info }。CBETA 沒有這部或這卷時 html 是 ''。連不上且沒有舊檔就丟例外。 */
  function juan(work, n) {
    const key = `${work}_${String(n).padStart(3, '0')}`;
    if (inflight.has(key)) return inflight.get(key);
    const p = (async () => {
      const file = path.join(cacheDir, `${key}.json.gz`);
      let old = null;
      try { old = JSON.parse((await gunzip(await fs.promises.readFile(file))).toString('utf8')); } catch (_) { /* 還沒存過或壞檔 */ }
      if (old && Date.now() - old.t < JUAN_TTL_MS) return old;
      try {
        const d = JSON.parse(await get(`${API_BASE}juans?work=${encodeURIComponent(work)}&juan=${n}&edition=CBETA&work_info=1`));
        const w = d.work_info || {};
        const got = { t: Date.now(), html: (Array.isArray(d.results) && typeof d.results[0] === 'string' && d.results[0]) || '',
          info: { title: String(w.title || ''), vol: String(w.vol || ''), juans: String(w.juan_list || '').split(',').map(Number).filter(x => x > 0) } };
        await writeCache(file, got);
        return got;
      } catch (err) {
        if (old) return old;
        throw err;
      }
    })().finally(() => inflight.delete(key));
    inflight.set(key, p);
    return p;
  }

  async function parsed(work, n) {
    const got = await juan(work, n);
    const key = `${work}_${n}_${got.t}`;
    let p = parsedCache.get(key);
    if (p) parsedCache.delete(key); else p = parseJuan(got.html);
    parsedCache.set(key, p);
    while (parsedCache.size > MAX_PARSED) parsedCache.delete(parsedCache.keys().next().value);
    return { got, p };
  }

  /** CBETA 目前版次（2026.R3）。查不到用上次記得的，都沒有就回 ''，引用裡只寫 CBETA。 */
  async function currentVersion() {
    const now = Date.now();
    const file = path.join(cacheDir, '_version.json.gz');
    if (!version.t) {
      try { const o = JSON.parse((await gunzip(await fs.promises.readFile(file))).toString('utf8')); version = { v: String(o.v || ''), t: Number(o.t) || 1, tried: 0 }; } catch (_) { version.t = 1; }
    }
    if (now - version.t < VERSION_TTL_MS || now - version.tried < VERSION_RETRY_MS) return version.v;
    version.tried = now;
    try {
      const m = /currentVersion\s*=\s*["'](\d{4}\.[A-Z]\d{1,2})["']/.exec(await get(VERSION_URL));
      if (m) { version = { v: m[1], t: now, tried: now }; await writeCache(file, { v: m[1], t: now }); }
    } catch (err) { logger.warn('Cite', `CBETA version lookup failed: ${err.message}`); }
    return version.v;
  }

  async function lookup(file, lines, line, text, pre) {
    const w = workOfFile(file);
    if (!w) return { cbeta: null, heading: headingBefore(lines, line) };
    const out = { cbeta: { work: w.work, no: w.no, vol: volOfHeader(w.canon, lines), title: '', version: '', juan: 0 }, found: false, heading: '' };
    const needle = norm(text);
    const deadline = Date.now() + DEADLINE_MS;
    const ver = currentVersion();
    try {
      const first = await juan(w.work, 1);
      let juans = first.info.juans;
      if (!juans.length && !first.html) { await ver; return { cbeta: null, heading: headingBefore(lines, line) }; }   // CBETA 沒有這個經號
      if (!juans.length) juans = [1];
      out.cbeta.title = first.info.title;
      out.cbeta.version = await ver;
      const ctx = contextInFile(lines, line, needle, norm(pre).slice(-CTX));
      let best = null;
      for (const n of juanOrder(juans, lines, line)) {
        if (Date.now() > deadline) break;
        const { p } = await parsed(w.work, n);
        const hit = locate(p.text, needle, ctx.pre, ctx.suf);
        if (!hit) continue;
        const score = hit.ctx + (hit.exact ? 1000 : 0);
        if (!best || score > best.score) best = { score, n, hit, p };
        // 前後文也對得上才算定案；太短又到處都有的句子要多看幾卷
        if (hit.exact && (needle.length >= 20 || hit.ctx >= Math.min(12, ctx.pre.length + ctx.suf.length))) break;
      }
      const d = best && describe(best.p, best.hit);
      if (d) {
        Object.assign(out, d, { found: true, exact: best.hit.exact });
        out.cbeta.juan = best.n; out.cbeta.vol = d.vol; out.cbeta.no = d.no;
        delete out.vol; delete out.no;
      }
    } catch (err) {
      out.offline = true;
      out.cbeta.version = await ver;
      logger.warn('Cite', `CBETA lookup failed for ${w.work}: ${err.message}`);
    }
    return out;
  }

  async function handle(req, res) {
    if (!sameOrigin(req)) return sendJSON(res, 403, { error: '請求來源不符', code: 'BAD_ORIGIN' });
    if (isBot(req)) return sendJSON(res, 403, { error: 'Not available' });
    const data = await readBodyOr413(req, res);
    if (data === null) return;
    const text = typeof data.text === 'string' ? data.text : '';
    const line = Number(data.line);
    if (!text.trim() || !Number.isInteger(line) || line < 1) return sendJSON(res, 400, { error: 'Bad request' });
    if (text.length > TEXT_MAX) return sendJSON(res, 400, { error: `選取太長，最多 ${TEXT_MAX} 字`, code: 'TOO_LONG' });
    const r = resolveMdPath(data.path);
    if (!r) return sendJSON(res, 404, { error: 'File not found' });
    if (!allowIp(req)) return sendJSON(res, 429, { error: '查詢太頻繁，請稍後再試', code: 'RATE_LIMITED' });
    try {
      if (!(await isRealPathWithinRoot(r.root, r.resolved))) return sendJSON(res, 403, { error: 'Access denied' });
      const lines = await linesCache.getLines(r.resolved);
      const inMain = path.resolve(r.root) === path.resolve(getMdRoot());
      const out = await lookup(inMain ? r.resolved.split(path.sep).join('/') : '', lines, line, text, typeof data.pre === 'string' ? data.pre.slice(-200) : '');
      return sendJSON(res, 200, out);
    } catch (err) {
      if (err && err.code === 'ENOENT') return sendJSON(res, 404, { error: 'File not found' });
      logger.error('Cite', 'Citation lookup failed', err, req);
      return sendJSON(res, 500, { error: 'Internal error' });
    }
  }

  return { handle, lookup };
}

module.exports = { create, workOfFile, volOfHeader, norm, parseJuan, locate, describe, pageRange, zEdition, altEditions, splitLb, cnNum, juanOrder, contextInFile, headingBefore, TEXT_MAX };
