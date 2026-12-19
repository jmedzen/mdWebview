/**
 * @file lib/error-store.js
 * @description 近期錯誤：伺服器端 Logger.error 與讀者瀏覽器回報的 JavaScript 錯誤。
 *
 * 系統日誌（systemLogBuffer）只留最近 600 筆、和 HTTP 紀錄混在一起，流量一多錯誤很快就被擠掉，
 * 讀者手機上的錯誤更是完全收不到。這裡另外保存：
 *   - groups：同一種錯誤（來源＋標籤＋訊息＋位置）合併成一組，記次數、第一次／最後一次時間、
 *     最近出現的頁面與瀏覽器，最多 MAX_GROUPS 組（滿了先丟只出現一次的瀏覽器回報）。
 *   - events：每一次發生的時間與組別，最多 MAX_EVENTS 筆，給報表信算「這段期間幾次」。
 * 寫入 <dir>/errors.json（5 秒去抖），重開伺服器後還在。
 *
 * 不可在這裡呼叫 Logger.error：Logger.error 會寫回這裡，形成迴圈。
 */
'use strict';

const fs = require('fs');
const path = require('path');

const MAX_GROUPS = 200;
const MAX_EVENTS = 2000;
const MAX_MESSAGE = 300;
const MAX_STACK = 1500;
const FILE_NAME = 'errors.json';
const SAVE_DELAY_MS = 5000;

let groups = new Map();
let events = [];
let filePath = null;
let saveTimer = null;
let dirty = false; // 有新紀錄還沒寫檔；沒變就不寫（關機時也不多寫一個檔）

function clip(s, n) {
  s = String(s == null ? '' : s);
  return s.length > n ? s.slice(0, n) + '…' : s;
}

/** 合併同類錯誤用的鍵：數字換成 #，避免「第 123 行」「port 5173」之類每次都不同。 */
function keyOf(e) {
  const msg = String(e.message || '').slice(0, 200).replace(/\d+/g, '#');
  return [e.source, e.tag || '', msg, e.where || ''].join('|');
}

/**
 * 記一筆錯誤。
 * @param {{source:'server'|'client', tag?:string, message:string, where?:string, stack?:string,
 *          page?:string, ua?:string, version?:string, t?:number}} e
 */
function record(e) {
  if (!e || !e.message) return null;
  const t = Number.isFinite(e.t) ? e.t : Date.now();
  const item = {
    source: e.source === 'client' ? 'client' : 'server',
    tag: clip(e.tag || '', 40),
    message: clip(e.message, MAX_MESSAGE),
    where: clip(e.where || '', 200)
  };
  const key = keyOf(item);
  let g = groups.get(key);
  if (!g) {
    if (groups.size >= MAX_GROUPS) {
      // 滿了先丟「瀏覽器回報、只出現過一次、最久沒再出現」的：大量各不相同的回報
      // 只會互相擠掉，不會把伺服器錯誤或一再出現的錯誤擠出清單。
      let victim = null; let best = null;
      for (const [k, v] of groups) {
        const rank = [v.source === 'client' ? 0 : 1, Math.min(v.count, 2), v.lastAt];
        if (!best || rank[0] < best[0] || (rank[0] === best[0] && (rank[1] < best[1] || (rank[1] === best[1] && rank[2] < best[2])))) {
          best = rank; victim = k;
        }
      }
      if (victim) groups.delete(victim);
    }
    g = { key, ...item, count: 0, firstAt: t, lastAt: t, stack: '', pages: [], ua: '', version: '' };
    groups.set(key, g);
  } else {
    groups.delete(key); // 重新放到尾端：Map 的順序就是最近出現的順序
    groups.set(key, g);
  }
  g.count++;
  g.lastAt = Math.max(g.lastAt, t);
  if (e.stack) g.stack = clip(e.stack, MAX_STACK);
  if (e.ua) g.ua = clip(e.ua, 80);
  if (e.version) g.version = clip(e.version, 20);
  if (e.page) {
    const page = clip(e.page, 200);
    g.pages = [page, ...g.pages.filter(p => p !== page)].slice(0, 5);
  }
  events.push({ t, key, source: item.source });
  if (events.length > MAX_EVENTS) events.splice(0, events.length - MAX_EVENTS);
  scheduleSave();
  return g;
}

/** 最近出現的在前。 */
function list({ limit = 50 } = {}) {
  return [...groups.values()].sort((a, b) => b.lastAt - a.lastAt).slice(0, limit);
}

/** [start, end) 期間的次數與種類。 */
function countsBetween(start, end) {
  const out = { server: 0, client: 0, kinds: 0, total: 0 };
  const keys = new Set();
  for (const ev of events) {
    if (ev.t < start || ev.t >= end) continue;
    out[ev.source === 'client' ? 'client' : 'server']++;
    keys.add(ev.key);
  }
  out.total = out.server + out.client;
  out.kinds = keys.size;
  return out;
}

/** 期間內最常發生的幾種（報表信用）。 */
function topBetween(start, end, n = 5) {
  const counts = new Map();
  for (const ev of events) if (ev.t >= start && ev.t < end) counts.set(ev.key, (counts.get(ev.key) || 0) + 1);
  return [...counts.entries()].sort((a, b) => b[1] - a[1]).slice(0, n)
    .map(([key, count]) => { const g = groups.get(key); return g ? { ...g, periodCount: count } : null; })
    .filter(Boolean);
}

function clear() {
  groups = new Map();
  events = [];
  scheduleSave();
}

function snapshot() {
  return { version: 1, groups: [...groups.values()], events };
}

function saveNow() {
  if (saveTimer) { clearTimeout(saveTimer); saveTimer = null; }
  if (!filePath || !dirty) return;
  dirty = false;
  try {
    fs.mkdirSync(path.dirname(filePath), { recursive: true });
    const tmp = `${filePath}.tmp-${process.pid}`;
    fs.writeFileSync(tmp, JSON.stringify(snapshot()));
    fs.renameSync(tmp, filePath);
  } catch (err) {
    console.warn(`[error-store] 無法寫入 ${filePath}: ${err.message}`);
  }
}

function scheduleSave() {
  dirty = true;
  if (!filePath || saveTimer) return;
  saveTimer = setTimeout(saveNow, SAVE_DELAY_MS);
  if (saveTimer.unref) saveTimer.unref();
}

/** 指定存放資料夾（通常是 LOG_DIR）並讀回上次的紀錄。dir 為 null 時只放記憶體。 */
function configure({ dir } = {}) {
  filePath = dir ? path.join(dir, FILE_NAME) : null;
  groups = new Map();
  events = [];
  dirty = false;
  if (!filePath) return;
  try {
    const raw = JSON.parse(fs.readFileSync(filePath, 'utf8'));
    const gs = Array.isArray(raw.groups) ? raw.groups : [];
    gs.sort((a, b) => (a.lastAt || 0) - (b.lastAt || 0)).slice(-MAX_GROUPS)
      .forEach(g => { if (g && g.key) groups.set(g.key, g); });
    events = (Array.isArray(raw.events) ? raw.events : [])
      .filter(ev => ev && Number.isFinite(ev.t) && groups.has(ev.key)).slice(-MAX_EVENTS);
  } catch (_) { /* 第一次啟動或檔案壞了：從空的開始 */ }
}

// ── 讀者回報的清理 ────────────────────────────────────────

/** 只留路徑：去掉網域與查詢字串（查詢可能帶讀者搜尋的字），但保留 ?file= 指向哪篇經文。 */
function cleanPage(u) {
  try {
    const url = new URL(String(u || ''), 'http://x');
    const file = url.searchParams.get('file');
    return url.pathname + (file ? `?file=${file}` : '');
  } catch (_) { return ''; }
}

/** 堆疊裡的網址只留路徑，去掉 ?v= 指紋，比較好讀也不洩漏網域。 */
function cleanStack(s) {
  return String(s || '').replace(/https?:\/\/[^/\s)]+/g, '').replace(/\?v=[\w.-]+/g, '');
}

/** 粗略的瀏覽器／系統，例如「Safari · iOS」。不存完整 UA。 */
function shortUa(ua) {
  ua = String(ua || '');
  const os = /iPhone|iPad|iPod/.test(ua) ? 'iOS' : /Android/.test(ua) ? 'Android' : /Mac OS X|Macintosh/.test(ua) ? 'macOS'
    : /Windows/.test(ua) ? 'Windows' : /HarmonyOS|OpenHarmony/.test(ua) ? 'HarmonyOS' : /Linux/.test(ua) ? 'Linux' : '';
  const br = /Edg\//.test(ua) ? 'Edge' : /SamsungBrowser/.test(ua) ? 'Samsung' : /CriOS|Chrome\//.test(ua) ? 'Chrome'
    : /FxiOS|Firefox\//.test(ua) ? 'Firefox' : /Safari\//.test(ua) ? 'Safari' : '';
  return [br, os].filter(Boolean).join(' · ') || '其他';
}

/**
 * 堆疊裡第一個有網址的那一行（錯誤真正發生的地方）。
 * Chrome「at f (url:1:2)」、Safari／Firefox「f@url:1:2」都算。
 */
function firstFrame(stack) {
  return String(stack || '').split('\n').find(l => /[a-z][\w+.-]*:\/\//i.test(l)) || '';
}

/**
 * Android App 內建瀏覽器（Facebook、LINE 等的 in-app browser）注入的腳本，網址是 iabjs://，
 * 例如 iabjs://navigation_performance_logger_android 的「Java object is gone」，不是我們的程式。
 */
const IAB_RE = /^iabjs:/i;

/** 擴充套件、第三方腳本或瀏覽器自己丟的錯誤，不是我們能修的，不收。 */
function isNoise(message, where, stack) {
  const m = String(message || '');
  const w = String(where || '');
  if (!m || m === 'Script error.' || m === 'Script error') return true;
  if (/^(chrome|moz|safari|safari-web)-extension:/.test(w)) return true;
  if (IAB_RE.test(w) || /(^|[\s(@])iabjs:\/\//i.test(firstFrame(stack))) return true;
  if (/ResizeObserver loop/.test(m)) return true;
  return false;
}

/** 把瀏覽器送來的內容整理成 record() 的格式；不收的回傳 null。 */
function fromClient(body, { ua = '' } = {}) {
  if (!body || typeof body !== 'object') return null;
  const message = String(body.message || '').trim();
  const src = cleanStack(String(body.source || ''));
  const line = Number.parseInt(body.line, 10);
  const col = Number.parseInt(body.col, 10);
  const where = src ? `${src}${Number.isFinite(line) ? `:${line}` : ''}${Number.isFinite(col) ? `:${col}` : ''}` : '';
  if (isNoise(message, String(body.source || ''), String(body.stack || ''))) return null;
  return {
    source: 'client',
    tag: body.kind === 'rejection' ? 'Promise' : 'JS',
    message,
    where,
    stack: cleanStack(body.stack),
    page: cleanPage(body.page),
    ua: shortUa(ua),
    version: String(body.version || '').replace(/[^\w.-]/g, '').slice(0, 20)
  };
}

module.exports = {
  configure, record, list, countsBetween, topBetween, clear, saveNow,
  fromClient, shortUa, cleanPage, cleanStack, isNoise,
  MAX_GROUPS, MAX_EVENTS
};
