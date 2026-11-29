/**
 * @file lib/time-buckets.js — 時區切日／切小時的共用工具（數據分析、朗讀統計、活躍使用者、報表信共用）
 *
 * 為什麼要有這個檔：
 *   以前各處自己算區間，結果「7 天」在流量圖是 8 格（第一格只有半天）、在朗讀圖用 UTC 切日、
 *   「1 天」流量是 25 格、朗讀是 24 格。這裡統一定義：
 *     - 1d  ＝ 最近 24 個整點小時（含目前這一小時），小時以後台時區的整點切。
 *     - Nd  ＝ 後台時區的最近 N 個日曆日（含今天，今天到目前為止）。
 *   摘要數字與趨勢圖用同一段期間，兩者加總對得起來。
 *
 * 另一個目的是效能：Intl.DateTimeFormat 每建一個要幾十微秒，以前每筆日誌都 new 一個，
 * 這裡每個時區只建一次，並以 15 分鐘為單位快取「當地時間」。
 */

const HOUR_MS = 60 * 60 * 1000;
const DAY_MS = 24 * HOUR_MS;
const QUARTER_MS = 15 * 60 * 1000; // 全世界的時區偏移都是 15 分鐘的倍數

const fmtCache = new Map();
const validCache = new Map();

/** 'auto'、空值、不認得的時區一律當 UTC。 */
function validTz(tz) {
  if (!tz || tz === 'auto') return 'UTC';
  let ok = validCache.get(tz);
  if (ok === undefined) {
    try { new Intl.DateTimeFormat('en-US', { timeZone: tz }); ok = true; } catch (_) { ok = false; }
    if (validCache.size > 200) validCache.clear();
    validCache.set(tz, ok);
  }
  return ok ? tz : 'UTC';
}

function formatterFor(tz) {
  let fmt = fmtCache.get(tz);
  if (!fmt) {
    fmt = new Intl.DateTimeFormat('en-US', {
      timeZone: tz, hourCycle: 'h23', year: 'numeric', month: '2-digit', day: '2-digit',
      hour: '2-digit', minute: '2-digit', second: '2-digit', weekday: 'short'
    });
    fmtCache.set(tz, fmt);
  }
  return fmt;
}

const WD = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];

/** ms 在 tz 的年月日時分秒與星期（0＝週日）。 */
function tzParts(ms, tz) {
  const p = {};
  for (const part of formatterFor(tz).formatToParts(new Date(ms))) p[part.type] = part.value;
  return {
    y: +p.year, m: +p.month, d: +p.day, h: +p.hour % 24, min: +p.minute, s: +p.second,
    wd: WD.indexOf(p.weekday)
  };
}

function tzOffset(ms, tz) {
  const p = tzParts(ms, tz);
  return Date.UTC(p.y, p.m - 1, p.d, p.h, p.min, p.s) - Math.floor(ms / 1000) * 1000;
}

/** 某時區的 y/m/d 00:00 對應的 UTC 毫秒（處理日光節約時間）。d 可超出月份範圍。 */
function zonedMidnight(y, m, d, tz) {
  const guess = Date.UTC(y, m - 1, d);
  let t = guess - tzOffset(guess, tz);
  const off2 = tzOffset(t, tz);
  if (guess - off2 !== t) t = guess - off2;
  return t;
}

const pad2 = (n) => String(n).padStart(2, '0');

/**
 * 回傳一個「ms → 當地時間」的快取函式。同一個 15 分鐘內的時間共用一次 Intl 計算，
 * 一次掃幾萬筆日誌時只需要幾百次 Intl 呼叫。
 */
function localClock(tz) {
  tz = validTz(tz);
  const cache = new Map();
  return function parts(ms) {
    const q = Math.floor(ms / QUARTER_MS);
    let base = cache.get(q);
    if (!base) {
      const t0 = q * QUARTER_MS;
      const p = tzParts(t0, tz);
      base = { t0, p, date: `${p.y}-${pad2(p.m)}-${pad2(p.d)}`, hourKey: `${p.y}-${pad2(p.m)}-${pad2(p.d)} ${pad2(p.h)}:00` };
      if (cache.size > 20000) cache.clear();
      cache.set(q, base);
    }
    return base;
  };
}

function dateKey(ms, tz) {
  const p = tzParts(ms, tz);
  return `${p.y}-${pad2(p.m)}-${pad2(p.d)}`;
}

/** 數據分析可選的期間：天數；allTime＝0（不分格）。 */
const RANGE_DAYS = { '1d': 1, '7d': 7, '30d': 30, '90d': 90, allTime: 0 };

/**
 * 算出一段數據分析期間與它的格子。
 *   range: '1d' | '7d' | '30d' | '90d'
 * 回傳 { tz, hourly, start, end, edges, keys, bucketOf(t) }
 *   edges：length = keys.length + 1 的格子邊界（UTC 毫秒），第 i 格是 [edges[i], edges[i+1])。
 *   keys：1d 是 'YYYY-MM-DD HH:00'，其餘是 'YYYY-MM-DD'（皆為 tz 的當地時間）。
 *   end：最後一格的結尾（今天午夜／下一個整點），可能晚於 now。
 *   bucketOf(t)：t 所在的格子序號，不在期間內回傳 -1。
 */
function analyticsWindow(range, tzRaw, now = Date.now()) {
  const days = RANGE_DAYS[range];
  if (!days) throw new Error(`analyticsWindow: unsupported range ${range}`);
  if (days === 1) {
    const edges = [];
    const keys = [];
    const tz = validTz(tzRaw);
    // 目前這個當地整點的開頭（:30、:45 偏移的時區也以當地整點切）
    const p = tzParts(now, tz);
    const hourStart = Math.floor(now / 1000) * 1000 - (p.min * 60 + p.s) * 1000;
    for (let i = 0; i <= 24; i++) edges.push(hourStart - (23 - i) * HOUR_MS);
    for (let i = 0; i < 24; i++) {
      const q = tzParts(edges[i], tz);
      keys.push(`${q.y}-${pad2(q.m)}-${pad2(q.d)} ${pad2(q.h)}:00`);
    }
    const start = edges[0];
    return {
      tz, hourly: true, start, end: edges[24], edges, keys,
      bucketOf: (t) => (t >= start && t < edges[24] ? Math.floor((t - start) / HOUR_MS) : -1)
    };
  }
  return dayWindow(days, tzRaw, now);
}

/** tz 的最近 days 個日曆日（含今天），每天一格；格式同 analyticsWindow。 */
function dayWindow(days, tzRaw, now = Date.now()) {
  const tz = validTz(tzRaw);
  days = Math.max(1, Math.floor(days));
  const edges = [];
  const keys = [];
  const p = tzParts(now, tz);
  for (let i = 0; i <= days; i++) edges.push(zonedMidnight(p.y, p.m, p.d - (days - 1) + i, tz));
  for (let i = 0; i < days; i++) keys.push(dateKey(edges[i] + HOUR_MS * 12, tz));
  const start = edges[0];
  const end = edges[days];
  return {
    tz, hourly: false, start, end, edges, keys,
    bucketOf: (t) => {
      if (!(t >= start && t < end)) return -1;
      // 先用 24 小時估，再依日光節約時間的 23／25 小時日微調
      let i = Math.min(days - 1, Math.floor((t - start) / DAY_MS));
      while (i > 0 && t < edges[i]) i--;
      while (i < days - 1 && t >= edges[i + 1]) i++;
      return i;
    }
  };
}

module.exports = { HOUR_MS, DAY_MS, RANGE_DAYS, validTz, tzParts, tzOffset, zonedMidnight, dateKey, localClock, analyticsWindow, dayWindow };
