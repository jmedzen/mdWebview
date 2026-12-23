/**
 * @file lib/load-metrics.js — 網站需求熱度（負載）統計
 *
 * 後台「硬體監控」原本只有「最近 60 秒請求數」與「開機以來平均延遲」兩個即時數字，
 * 重新整理就看不到剛才的尖峰，也看不出是哪一類請求、慢不慢、有沒有出錯。
 * 這裡用很輕的方式把每一次 HTTP 請求記成「每分鐘一格」的計數，再彙總成「每小時一格」：
 *
 *   - 每分鐘：請求數、爬蟲請求數、4xx／5xx／429、回應時間分佈（固定 10 格直方圖，
 *     可算 p50／p95）、同時處理中的請求高峰、分類（頁面／閱讀／搜尋／朗讀／分享圖／
 *     靜態檔／後台／其他）
 *   - 每分鐘結束時取樣：本程式 CPU、記憶體 RSS、事件迴圈延遲 p99、朗讀排隊數
 *   - 每小時：上面全部相加，另記「這一小時最忙的那一分鐘」請求數（尖峰 req/min）
 *
 * 只存計數，不存 IP、網址、帳號等任何個人資料。
 * 記憶體：最近 180 分鐘＋最近 35 天的小時格（約 840 格），合計不到 1 MB。
 * 寫檔：每 10 分鐘與每個整點把小時格寫進 LOG_DIR/load-metrics.json（暫存檔＋改名），
 * 重新啟動後接續；最多遺失最近 10 分鐘。
 */

const fs = require('fs');
const path = require('path');
const os = require('os');
const quietLog = require('./quiet-log');

const MINUTE_MS = 60 * 1000;
const HOUR_MS = 60 * MINUTE_MS;
const KEEP_MINUTES = 180;
const KEEP_HOURS = 35 * 24;
const SAVE_EVERY_MS = 10 * MINUTE_MS;
const FILE_VERSION = 1;

/** 回應時間直方圖的上界（毫秒）；最後一格是「超過 5 秒」。 */
const LATENCY_EDGES = [10, 25, 50, 100, 250, 500, 1000, 2500, 5000, Infinity];
const CATEGORIES = ['page', 'read', 'search', 'tts', 'share', 'static', 'admin', 'other'];

const STATIC_EXT = /\.(?:js|mjs|css|map|png|jpe?g|gif|webp|avif|svg|ico|woff2?|ttf|otf|eot|json|webmanifest|txt|xml|mp3|m4a|wav|ogg|pdf)$/i;

/** 依路徑分類；只看 pathname，O(1) 字串比對。 */
function categorize(pathname, method) {
  const p = String(pathname || '');
  if (p.startsWith('/api/')) {
    if (p.startsWith('/api/admin/')) return 'admin';
    if (p.startsWith('/api/tts/') || p.startsWith('/api/listen/')) return 'tts';
    if (p === '/api/search' || p === '/api/search-file' || p === '/api/suggest-list' ||
        p.startsWith('/api/dict-')) return 'search';
    if (p === '/api/render' || p === '/api/render-chunk' || p.startsWith('/api/html-page') || p === '/api/file' || p === '/api/file-brief' ||
        p === '/api/tree' || p === '/api/tree-lite' || p === '/api/section-index' || p.startsWith('/api/kepan') || p === '/api/media') return 'read';
    if (p.startsWith('/api/share-card') || p === '/api/pic-card') return 'share';
    return 'other';
  }
  if (p.startsWith('/admin/')) return 'admin';
  if (STATIC_EXT.test(p) || p.startsWith('/vendor/') || p.startsWith('/fonts/') || p.startsWith('/assets/')) return 'static';
  if (method === 'GET' || method === 'HEAD') return 'page';
  return 'other';
}

function latencyBin(ms) {
  for (let i = 0; i < LATENCY_EDGES.length; i++) if (ms < LATENCY_EDGES[i]) return i;
  return LATENCY_EDGES.length - 1;
}

function emptyCats() {
  const o = {};
  for (const c of CATEGORIES) o[c] = 0;
  return o;
}

function emptyMinute(t) {
  return {
    t, n: 0, bot: 0, e4: 0, e5: 0, r429: 0,
    hist: new Array(LATENCY_EDGES.length).fill(0),
    latSum: 0, inflight: 0, cat: emptyCats(),
    cpu: null, rss: null, lag: null, ttsQ: null
  };
}

function emptyHour(t) {
  return {
    t, n: 0, bot: 0, e4: 0, e5: 0, r429: 0,
    hist: new Array(LATENCY_EDGES.length).fill(0),
    latSum: 0, peak: 0, minutes: 0, inflight: 0, cat: emptyCats(),
    cpuSum: 0, cpuMax: 0, samples: 0, rssMax: 0, lagMax: 0, ttsQMax: 0
  };
}

/** 從直方圖估百分位數：回傳該格上界（最後一格以 5000+ 表示）。 */
function percentileFromHist(hist, q) {
  const total = hist.reduce((a, b) => a + b, 0);
  if (!total) return 0;
  const target = Math.ceil(total * q);
  let acc = 0;
  for (let i = 0; i < hist.length; i++) {
    acc += hist[i];
    if (acc >= target) return Number.isFinite(LATENCY_EDGES[i]) ? LATENCY_EDGES[i] : 5000;
  }
  return 5000;
}

function createLoadMetrics(opts = {}) {
  const now = opts.now || (() => Date.now());
  const filePath = opts.filePath || null;
  let ttsProbe = null;
  let inflight = 0;
  let cur = emptyMinute(Math.floor(now() / MINUTE_MS) * MINUTE_MS);
  const minutes = []; // 已結束的分鐘格，舊→新
  const hours = new Map(); // hourStart → hour
  let lastCpu = process.cpuUsage();
  let lastCpuAt = now();
  let lagHist = null;
  try {
    const { monitorEventLoopDelay } = require('perf_hooks');
    lagHist = monitorEventLoopDelay({ resolution: 20 });
    lagHist.enable();
  } catch (_) { lagHist = null; }
  let timer = null;
  let saveTimer = null;
  let dirty = false;
  let saving = null;

  function hourOf(t) {
    const h = Math.floor(t / HOUR_MS) * HOUR_MS;
    let rec = hours.get(h);
    if (!rec) {
      rec = emptyHour(h);
      hours.set(h, rec);
      // 只保留最近 KEEP_HOURS 小時
      const cutoff = h - KEEP_HOURS * HOUR_MS;
      for (const k of hours.keys()) if (k < cutoff) hours.delete(k);
    }
    return rec;
  }

  function sample(m) {
    const t = now();
    const usage = process.cpuUsage();
    const elapsedUs = Math.max(1, (t - lastCpuAt) * 1000);
    const usedUs = (usage.user - lastCpu.user) + (usage.system - lastCpu.system);
    const cores = Math.max(1, (os.cpus() || []).length || 1);
    m.cpu = Math.max(0, Math.min(100, +(usedUs / elapsedUs / cores * 100).toFixed(1)));
    lastCpu = usage;
    lastCpuAt = t;
    m.rss = process.memoryUsage().rss;
    if (lagHist) {
      // 事件迴圈延遲 p99（毫秒）：Node 主執行緒被卡住多久，是「伺服器忙不過來」最直接的訊號
      m.lag = +(lagHist.percentile(99) / 1e6).toFixed(1);
      lagHist.reset();
    }
    if (ttsProbe) {
      try { const q = ttsProbe(); m.ttsQ = q ? (Number(q.queued) || 0) + (Number(q.running) || 0) : 0; } catch (_) { m.ttsQ = null; }
    }
  }

  /** 收掉目前這一分鐘：取樣、併入小時格、推進到 t 所在的分鐘。 */
  function roll(t) {
    const minuteStart = Math.floor(t / MINUTE_MS) * MINUTE_MS;
    if (minuteStart <= cur.t) return;
    sample(cur);
    const h = hourOf(cur.t);
    h.n += cur.n; h.bot += cur.bot; h.e4 += cur.e4; h.e5 += cur.e5; h.r429 += cur.r429;
    h.latSum += cur.latSum;
    for (let i = 0; i < h.hist.length; i++) h.hist[i] += cur.hist[i];
    for (const c of CATEGORIES) h.cat[c] += cur.cat[c];
    h.peak = Math.max(h.peak, cur.n);
    h.inflight = Math.max(h.inflight, cur.inflight);
    h.minutes++;
    if (cur.cpu !== null) { h.cpuSum += cur.cpu; h.cpuMax = Math.max(h.cpuMax, cur.cpu); h.samples++; }
    if (cur.rss !== null) h.rssMax = Math.max(h.rssMax, cur.rss);
    if (cur.lag !== null) h.lagMax = Math.max(h.lagMax, cur.lag);
    if (cur.ttsQ !== null) h.ttsQMax = Math.max(h.ttsQMax, cur.ttsQ);
    minutes.push(cur);
    while (minutes.length > KEEP_MINUTES) minutes.shift();
    // 中間完全沒請求的分鐘也補上空格，圖才不會把兩段接在一起
    let next = cur.t + MINUTE_MS;
    while (next < minuteStart) {
      if (minuteStart - next > KEEP_MINUTES * MINUTE_MS) { next = minuteStart - KEEP_MINUTES * MINUTE_MS; continue; }
      minutes.push(emptyMinute(next));
      next += MINUTE_MS;
    }
    while (minutes.length > KEEP_MINUTES) minutes.shift();
    const crossedHour = Math.floor(cur.t / HOUR_MS) !== Math.floor(minuteStart / HOUR_MS);
    cur = emptyMinute(minuteStart);
    cur.inflight = inflight;
    dirty = true;
    if (crossedHour) save();
  }

  /** 一個請求開始（處理中 +1）。回傳結束時要呼叫的函式。 */
  function begin() {
    inflight++;
    const t = now();
    if (t - cur.t >= MINUTE_MS) roll(t);
    if (inflight > cur.inflight) cur.inflight = inflight;
    let done = false;
    return function end() {
      if (done) return;
      done = true;
      inflight = Math.max(0, inflight - 1);
    };
  }

  /** 一個請求回應完畢。 */
  function record({ pathname, method, status, durationMs, bot }) {
    const t = now();
    if (t - cur.t >= MINUTE_MS) roll(t);
    cur.n++;
    if (bot) cur.bot++;
    const s = Number(status) || 0;
    if (s >= 500) cur.e5++;
    else if (s >= 400) { cur.e4++; if (s === 429) cur.r429++; }
    const d = Math.max(0, Number(durationMs) || 0);
    cur.latSum += d;
    cur.hist[latencyBin(d)]++;
    cur.cat[categorize(pathname, method)]++;
  }

  function hourSummary(list) {
    const out = emptyHour(list.length ? list[0].t : 0);
    for (const h of list) {
      out.n += h.n; out.bot += h.bot; out.e4 += h.e4; out.e5 += h.e5; out.r429 += h.r429;
      out.latSum += h.latSum; out.minutes += h.minutes;
      for (let i = 0; i < out.hist.length; i++) out.hist[i] += h.hist[i] || 0;
      for (const c of CATEGORIES) out.cat[c] += (h.cat && h.cat[c]) || 0;
      out.peak = Math.max(out.peak, h.peak || 0);
      out.inflight = Math.max(out.inflight, h.inflight || 0);
      out.cpuSum += h.cpuSum || 0; out.samples += h.samples || 0;
      out.cpuMax = Math.max(out.cpuMax, h.cpuMax || 0);
      out.rssMax = Math.max(out.rssMax, h.rssMax || 0);
      out.lagMax = Math.max(out.lagMax, h.lagMax || 0);
      out.ttsQMax = Math.max(out.ttsQMax, h.ttsQMax || 0);
    }
    return out;
  }

  /** 把一組（分鐘或小時）格子轉成前端要的一個點。 */
  function point(key, agg, spanMinutes) {
    const n = agg.n;
    return {
      key,
      requests: n,
      bots: agg.bot,
      avgRpm: spanMinutes > 0 ? +(n / spanMinutes).toFixed(1) : 0,
      peakRpm: agg.peak,
      errors5xx: agg.e5,
      errors4xx: agg.e4,
      rateLimited: agg.r429,
      errorRatePct: n ? +((agg.e5 / n) * 100).toFixed(2) : 0,
      avgMs: n ? Math.round(agg.latSum / n) : 0,
      p50Ms: percentileFromHist(agg.hist, 0.5),
      p95Ms: percentileFromHist(agg.hist, 0.95),
      inflightMax: agg.inflight,
      cpuAvgPct: agg.samples ? +(agg.cpuSum / agg.samples).toFixed(1) : 0,
      cpuMaxPct: agg.cpuMax,
      rssMaxBytes: agg.rssMax,
      lagMaxMs: agg.lagMax,
      ttsQueueMax: agg.ttsQMax,
      categories: Object.assign({}, agg.cat)
    };
  }

  function minuteAsHour(m) {
    return {
      t: m.t, n: m.n, bot: m.bot, e4: m.e4, e5: m.e5, r429: m.r429, hist: m.hist, latSum: m.latSum,
      peak: m.n, minutes: 1, inflight: m.inflight, cat: m.cat,
      cpuSum: m.cpu || 0, cpuMax: m.cpu || 0, samples: m.cpu === null ? 0 : 1,
      rssMax: m.rss || 0, lagMax: m.lag || 0, ttsQMax: m.ttsQ || 0
    };
  }

  /**
   * 後台用的快照。
   *   range '1h'：最近 60 分鐘，每分鐘一格
   *   range '1d'／'7d'／'30d'：依 time-buckets 的期間（1d=24 個當地整點，其餘為當地日曆日）
   */
  function snapshot(range, win) {
    const t = now();
    if (t - cur.t >= MINUTE_MS) roll(t);
    // 「最近 5 分鐘／1 小時」含進行中的這一分鐘，剛開站或剛重啟時才不會一片空白
    const recent = minutes.filter((m) => m.t >= t - 5 * MINUTE_MS).concat(cur);
    const lastHourMinutes = minutes.filter((m) => m.t > t - HOUR_MS).concat(cur);
    const last5 = hourSummary(recent.map(minuteAsHour));
    const last60 = hourSummary(lastHourMinutes.map(minuteAsHour));
    const lastFull = minutes.length ? minutes[minutes.length - 1] : null;
    let lastSampled = null;
    for (let i = minutes.length - 1; i >= 0; i--) if (minutes[i].cpu !== null) { lastSampled = minutes[i]; break; }
    const now24 = hourSummary([...hours.values()].filter((h) => h.t >= t - 24 * HOUR_MS));
    const live = {
      rpmLastMinute: lastFull ? lastFull.n : 0,
      rpmCurrent: cur.n,
      inflight,
      peakRpm1h: last60.peak,
      peakRpm24h: Math.max(now24.peak, last60.peak),
      p95Ms5m: percentileFromHist(last5.hist, 0.95),
      p50Ms5m: percentileFromHist(last5.hist, 0.5),
      errorRatePct5m: last5.n ? +((last5.e5 / last5.n) * 100).toFixed(2) : 0,
      requests5m: last5.n,
      cpuPct: lastSampled ? lastSampled.cpu : null,
      lagMs: lastSampled ? lastSampled.lag : null,
      rssBytes: process.memoryUsage().rss,
      ttsQueue: ttsProbe ? (() => { try { const q = ttsProbe(); return (Number(q.queued) || 0) + (Number(q.running) || 0); } catch (_) { return null; } })() : null,
      trackingSince: trackingSince
    };

    let points = [];
    let totals = null;
    if (range === '1h') {
      const start = Math.floor(t / MINUTE_MS) * MINUTE_MS - 59 * MINUTE_MS;
      const byT = new Map(minutes.map((m) => [m.t, m]));
      byT.set(cur.t, cur);
      for (let i = 0; i < 60; i++) {
        const mt = start + i * MINUTE_MS;
        const m = byT.get(mt) || emptyMinute(mt);
        points.push(point(mt, hourSummary([minuteAsHour(m)]), 1));
      }
    } else if (win) {
      // 已收掉的分鐘都已併入小時格；只有進行中的這一分鐘（cur）還沒算進去
      const pendingHour = minuteAsHour(cur);
      const groups = win.keys.map(() => []);
      for (const h of hours.values()) {
        const i = win.bucketOf(h.t);
        if (i >= 0) groups[i].push(h);
      }
      if (pendingHour.n || pendingHour.minutes) {
        const i = win.bucketOf(t);
        if (i >= 0) groups[i].push(pendingHour);
      }
      points = win.keys.map((key, i) => {
        const span = Math.max(1, Math.round((Math.min(win.edges[i + 1], t) - win.edges[i]) / MINUTE_MS));
        return point(key, hourSummary(groups[i]), span);
      });
      const all = hourSummary(groups.flat());
      totals = point('total', all, Math.max(1, Math.round((Math.min(win.end, t) - win.start) / MINUTE_MS)));
    }
    if (!totals) totals = point('total', last60, 60);
    return { live, range, points, totals, latencyEdges: LATENCY_EDGES.map((e) => (Number.isFinite(e) ? e : null)), categories: CATEGORIES };
  }

  let trackingSince = new Date(now()).toISOString();

  function serialize() {
    return JSON.stringify({ version: FILE_VERSION, trackingSince, savedAt: new Date(now()).toISOString(), hours: [...hours.values()] });
  }

  function load() {
    if (!filePath) return;
    try {
      const raw = JSON.parse(fs.readFileSync(filePath, 'utf8'));
      if (!raw || raw.version !== FILE_VERSION || !Array.isArray(raw.hours)) return;
      const cutoff = now() - KEEP_HOURS * HOUR_MS;
      for (const h of raw.hours) {
        if (!h || !Number.isFinite(h.t) || h.t < cutoff) continue;
        const rec = Object.assign(emptyHour(h.t), h);
        if (!Array.isArray(rec.hist) || rec.hist.length !== LATENCY_EDGES.length) rec.hist = new Array(LATENCY_EDGES.length).fill(0);
        rec.cat = Object.assign(emptyCats(), h.cat || {});
        hours.set(rec.t, rec);
      }
      if (raw.trackingSince) trackingSince = raw.trackingSince;
    } catch (err) { // 沒有檔案或壞檔：從零開始
      if (!quietLog.isMissing(err)) quietLog.warn('Metrics', 'Load statistics file is unreadable; starting from zero', err);
    }
  }

  function save() {
    if (!filePath || !dirty) return saving || Promise.resolve();
    if (saving) return saving;
    dirty = false;
    const data = serialize();
    const tmp = `${filePath}.${process.pid}.tmp`;
    saving = fs.promises.mkdir(path.dirname(filePath), { recursive: true })
      .then(() => fs.promises.writeFile(tmp, data))
      .then(() => fs.promises.rename(tmp, filePath))
      .catch((err) => { dirty = true; quietLog.warn('Metrics', 'Load statistics could not be saved', err, { everyMs: 3600 * 1000 }); })
      .finally(() => { saving = null; });
    return saving;
  }

  function start() {
    load();
    if (!timer) {
      // 每分鐘收一次格，沒有請求時 CPU／記憶體也照樣取樣
      timer = setInterval(() => roll(now()), MINUTE_MS);
      if (timer.unref) timer.unref();
    }
    if (!saveTimer && filePath) {
      saveTimer = setInterval(save, SAVE_EVERY_MS);
      if (saveTimer.unref) saveTimer.unref();
    }
  }

  function stop() {
    if (timer) clearInterval(timer);
    if (saveTimer) clearInterval(saveTimer);
    timer = null; saveTimer = null;
    if (lagHist) try { lagHist.disable(); } catch (_) {}
  }

  return {
    begin, record, snapshot, start, stop, save, load, roll,
    setTtsProbe(fn) { ttsProbe = typeof fn === 'function' ? fn : null; },
    get inflight() { return inflight; },
    _hours: hours, _minutes: minutes
  };
}

module.exports = { createLoadMetrics, categorize, percentileFromHist, LATENCY_EDGES, CATEGORIES };
