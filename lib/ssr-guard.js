/**
 * @file lib/ssr-guard.js — 爬蟲版頁面（Crawler SSR）的資源保護
 *
 * 爬蟲判斷只看 User-Agent，任何人都能自稱 Googlebot。爬蟲版頁面會讀整篇講記、
 * 渲染全文，一篇大檔可以產生十幾 MB 的 HTML，所以這條路徑需要自己的保護：
 *
 * - 每個 IP 的速率限制（token bucket）：正常爬蟲遠低於這個速度，超過回 429。
 * - 同時渲染的數量上限：多出來的請求短暫排隊，排滿就回 503（不再拖垮整個伺服器）。
 * - 渲染結果快取：同一篇（大小、修改時間不變）只渲染一次，同時到的請求共用同一次渲染。
 */

'use strict';

const RATE_PER_SEC = 5;          // 每個 IP 每秒補充的請求數
const RATE_BURST = 20;           // 每個 IP 可以一次連續送出的請求數
const MAX_RATE_ENTRIES = 10000;  // 追蹤的 IP 上限，超過時丟掉最久沒來的
const MAX_CONCURRENT = 4;        // 同時進行的全文渲染數
const MAX_WAITING = 16;          // 排隊中的渲染請求上限
const CACHE_MAX_CHARS = 48 * 1024 * 1024; // 快取的 HTML 總字元數上限（約 100 MB 記憶體以內）
const CACHE_MAX_ENTRY_CHARS = 16 * 1024 * 1024; // 單篇超過這個大小就不快取（仍可渲染）

const buckets = new Map(); // ip -> { tokens, at }；Map 的順序＝最近使用順序

/**
 * 這個 IP 現在能不能再要一頁爬蟲版頁面。
 * @param {string} ip
 * @param {number} [now]
 * @returns {boolean}
 */
function allow(ip, now = Date.now()) {
  const key = String(ip || '');
  let b = buckets.get(key);
  if (b) {
    buckets.delete(key);
    b.tokens = Math.min(RATE_BURST, b.tokens + ((now - b.at) / 1000) * RATE_PER_SEC);
    b.at = now;
  } else {
    b = { tokens: RATE_BURST, at: now };
  }
  buckets.set(key, b);
  while (buckets.size > MAX_RATE_ENTRIES) buckets.delete(buckets.keys().next().value);
  if (b.tokens < 1) return false;
  b.tokens -= 1;
  return true;
}

// ── 同時渲染上限 ─────────────────────────────────────────────

let active = 0;
const waiting = [];

function busyError() {
  return Object.assign(new Error('Crawler SSR is busy'), { code: 'SSR_BUSY', statusCode: 503 });
}

/** 取得一個渲染名額；排隊已滿時丟出 SSR_BUSY。 */
function acquire() {
  if (active < MAX_CONCURRENT) { active++; return Promise.resolve(); }
  if (waiting.length >= MAX_WAITING) return Promise.reject(busyError());
  return new Promise((resolve) => waiting.push(resolve));
}

function release() {
  const next = waiting.shift();
  if (next) next(); // 名額直接交給下一位，active 不變
  else active = Math.max(0, active - 1);
}

// ── 渲染結果快取 ─────────────────────────────────────────────

const cache = new Map();   // key -> { value, chars }；Map 的順序＝LRU
const inflight = new Map(); // key -> Promise
let cachedChars = 0;

function sizeOf(value) {
  let n = 0;
  for (const k of Object.keys(value || {})) if (typeof value[k] === 'string') n += value[k].length;
  return n;
}

function remember(key, value) {
  const chars = sizeOf(value);
  if (chars > CACHE_MAX_ENTRY_CHARS) return;
  const old = cache.get(key);
  if (old) { cache.delete(key); cachedChars -= old.chars; }
  cache.set(key, { value, chars });
  cachedChars += chars;
  while (cachedChars > CACHE_MAX_CHARS && cache.size > 0) {
    const [k, e] = cache.entries().next().value;
    cache.delete(k);
    cachedChars -= e.chars;
  }
}

/**
 * 取得某篇的渲染結果：快取命中直接回傳；否則在名額限制下執行 render()，
 * 同一個 key 同時只渲染一次。
 *
 * @template T
 * @param {string} key  檔案路徑＋大小＋修改時間
 * @param {() => Promise<T>} render
 * @returns {Promise<T>}
 */
function getOrRender(key, render) {
  const hit = cache.get(key);
  if (hit) { cache.delete(key); cache.set(key, hit); return Promise.resolve(hit.value); }
  const pending = inflight.get(key);
  if (pending) return pending;
  const p = (async () => {
    await acquire();
    try {
      const value = await render();
      remember(key, value);
      return value;
    } finally {
      release();
    }
  })();
  inflight.set(key, p);
  const clear = () => { if (inflight.get(key) === p) inflight.delete(key); };
  p.then(clear, clear);
  return p;
}

/** 測試用：清掉所有狀態。 */
function reset() {
  buckets.clear();
  cache.clear();
  inflight.clear();
  cachedChars = 0;
  active = 0;
  waiting.length = 0;
}

function stats() {
  return { active, waiting: waiting.length, cached: cache.size, cachedChars, trackedIps: buckets.size };
}

module.exports = {
  allow,
  acquire,
  release,
  getOrRender,
  reset,
  stats,
  RATE_PER_SEC,
  RATE_BURST,
  MAX_CONCURRENT,
  MAX_WAITING,
  MAX_RATE_ENTRIES
};
