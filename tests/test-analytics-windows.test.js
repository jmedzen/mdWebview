/**
 * @file tests/test-analytics-windows.test.js — 數據分析期間、分格、時區、去重
 *
 * 規則（lib/time-buckets.js）：
 *   1d  ＝ 最近 24 個當地整點小時（含目前這一小時），24 格。
 *   Nd  ＝ 後台時區最近 N 個日曆日（含今天），N 格。
 *   摘要數字與趨勢圖是同一段期間：各格加總等於摘要。
 */

const { test, describe, before, after } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');

const TEST_LOG_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'mdwebview-analytics-win-'));
process.env.LOG_DIR = TEST_LOG_DIR;
process.env.INDEX_DIR = TEST_LOG_DIR;

const tb = require('../lib/time-buckets.js');

const H = 3600000;

describe('time-buckets：期間與分格', () => {
  test('1d：24 格、每格一小時，最後一格含現在；:30 偏移的時區以當地整點切', () => {
    const now = Date.parse('2026-11-20T03:17:45Z');
    const w = tb.analyticsWindow('1d', 'Asia/Taipei', now);
    assert.equal(w.keys.length, 24);
    assert.equal(w.edges.length, 25);
    assert.equal(w.keys[23], '2026-11-20 11:00');
    assert.equal(w.start, Date.parse('2026-11-19T04:00:00Z'));
    assert.equal(w.bucketOf(now), 23);
    assert.equal(w.bucketOf(w.start - 1), -1);
    // 印度 UTC+5:30：當地 08:47 → 這一小時從當地 08:00（UTC 02:30）開始
    const k = tb.analyticsWindow('1d', 'Asia/Kolkata', now);
    assert.equal(k.edges[23], Date.parse('2026-11-20T02:30:00Z'));
    assert.equal(k.keys[23], '2026-11-20 08:00');
  });

  test('7d：當地 7 個日曆日（含今天），第一格從當地午夜開始', () => {
    const now = Date.parse('2026-11-20T03:00:00Z'); // 臺北 11/20 11:00
    const w = tb.analyticsWindow('7d', 'Asia/Taipei', now);
    assert.deepEqual(w.keys, ['2026-11-14', '2026-11-15', '2026-11-16', '2026-11-17', '2026-11-18', '2026-11-19', '2026-11-20']);
    assert.equal(w.start, Date.parse('2026-11-13T16:00:00Z'));
    assert.equal(w.bucketOf(Date.parse('2026-11-19T16:30:00Z')), 6, '臺北 11/20 00:30 是今天');
    assert.equal(w.bucketOf(Date.parse('2026-11-13T15:59:59Z')), -1);
  });

  test('日光節約時間：23／25 小時的日子不漏也不重複', () => {
    // 紐約 2026-03-08 只有 23 小時，2026-11-01 有 25 小時
    const spring = tb.dayWindow(5, 'America/New_York', Date.parse('2026-03-10T15:00:00Z'));
    assert.deepEqual(spring.keys, ['2026-03-06', '2026-03-07', '2026-03-08', '2026-03-09', '2026-03-10']);
    assert.equal(spring.edges[3] - spring.edges[2], 23 * H);
    assert.equal(spring.bucketOf(Date.parse('2026-03-09T03:30:00Z')), 2, '3/8 晚上 11:30（EDT）');
    assert.equal(spring.bucketOf(Date.parse('2026-03-09T04:00:00Z')), 3, '3/9 00:00（EDT）');
    const fall = tb.dayWindow(3, 'America/New_York', Date.parse('2026-11-02T15:00:00Z'));
    assert.deepEqual(fall.keys, ['2026-10-31', '2026-11-01', '2026-11-02']);
    assert.equal(fall.edges[2] - fall.edges[1], 25 * H);
    assert.equal(fall.bucketOf(Date.parse('2026-11-02T04:30:00Z')), 1, '11/1 晚上 11:30（EST）');
  });

  test('不認得的時區與 auto 都當 UTC；localClock 與 Intl 結果一致', () => {
    assert.equal(tb.validTz('Not/A_Zone'), 'UTC');
    assert.equal(tb.validTz('auto'), 'UTC');
    const clock = tb.localClock('Asia/Taipei');
    for (const iso of ['2026-11-19T15:59:59Z', '2026-11-19T16:00:00Z', '2026-11-19T16:14:59Z']) {
      const t = Date.parse(iso);
      const p = tb.tzParts(t, 'Asia/Taipei');
      assert.equal(clock(t).p.h, p.h, iso);
      assert.equal(clock(t).date, tb.dateKey(t, 'Asia/Taipei'), iso);
    }
  });
});

describe('getAnalyticsData：期間、分格、時區與兩層合併', () => {
  // 日期以「今天」為準：模組載入時的日誌清理會刪掉 7 天前的原始日誌
  const D0 = new Date().toISOString().slice(0, 10);
  const day = (n) => new Date(Date.parse(`${D0}T00:00:00Z`) - n * 24 * H).toISOString().slice(0, 10);
  const NOW = Date.parse(`${D0}T03:00:00Z`); // 臺北 D0 11:00
  let analytics;
  const entry = (o) => Object.assign({ level: 'INFO', ip: '203.0.113.1', message: '' }, o);
  const render = (id, ts, ip, p) => entry({ id, timestamp: ts, tag: 'Render', ip, path: p, message: `Loaded document: "${p}" (1ms)` });

  before(async () => {
    const { ANALYTICS_STORE_VERSION } = require('../lib/constants.js');
    // 26 天前（UTC）的原始日誌已刪除，只剩每日摘要
    const store = {
      version: ANALYTICS_STORE_VERSION,
      updatedAt: new Date(0).toISOString(),
      lifetime: {
        requests: 3, views: 3, searchCount: 0, ips: { '198.51.100.9': { requests: 3, lastAccess: new Date(NOW - 2 * 24 * H).toISOString() } },
        files: { 'old/B.md': { views: 3, ips: { '198.51.100.77': 1, '198.51.100.9': 1 }, lastAccess: new Date(NOW - 2 * 24 * H).toISOString() } },
        searches: {}, dictSearchCount: 0, dictLookupCount: 0, dictBrowseCount: 0, dictSearches: {}, dictLookups: {}, share: {}
      },
      daily: {
        [day(26)]: { views: 3, searchCount: 0, dictSearchCount: 0, dictLookupCount: 0, ips: { '198.51.100.9': 3 }, files: { 'old/B.md': 3 }, searches: {}, dictSearches: {}, dictLookups: {}, share: {} }
      },
      processedIds: {}
    };
    fs.writeFileSync(path.join(TEST_LOG_DIR, 'analytics-aggregates.json'), JSON.stringify(store));
    const lines = {
      [day(7)]: [
        render('a1', `${day(7)}T15:00:00.000Z`, '203.0.113.2', 'A.md') // 臺北 7 天前 23:00：7 天期間外
      ],
      [day(6)]: [
        entry({ id: 's1', timestamp: `${day(6)}T00:00:00.000Z`, tag: 'Search', query: '般若', message: '[full] Query: "般若"' })
      ],
      [day(1)]: [
        render('a2', `${day(1)}T03:30:00.000Z`, '203.0.113.3', 'A.md'), // 1d 期間外（從 04:00 起算）
        render('a3', `${day(1)}T16:30:00.000Z`, '203.0.113.4', 'A.md'), // 臺北今天 00:30
        render('a3', `${day(1)}T16:30:00.000Z`, '203.0.113.4', 'A.md'), // 同一筆重複：只算一次
        render('bot', `${day(1)}T17:00:00.000Z`, '203.0.113.5', 'A.md')
      ],
      [D0]: [
        render('a4', `${D0}T02:30:00.000Z`, '203.0.113.4', 'C.md')
      ]
    };
    lines[day(1)][3].isBot = true;
    for (const [day, list] of Object.entries(lines)) {
      fs.writeFileSync(path.join(TEST_LOG_DIR, `access-${day}.jsonl`), list.map(e => JSON.stringify(e)).join('\n') + '\n');
    }
    analytics = require('../lib/analytics.js');
    await analytics.initializeAnalyticsStore();
  });

  after(() => {
    try { fs.rmSync(TEST_LOG_DIR, { recursive: true, force: true }); } catch (_) {}
  });

  const sum = (rows, f) => rows.reduce((x, r) => x + (r[f] || 0), 0);

  test('7d（臺北）：7 格、含今天；前一天深夜的不算；趨勢加總＝摘要', async () => {
    const d = await analytics.getAnalyticsData('7d', 'Asia/Taipei', { now: NOW });
    assert.equal(d.dailyTrend.length, 7);
    assert.equal(d.dailyTrend[0].date, day(6));
    assert.equal(d.dailyTrend[6].date, D0);
    assert.equal(d.summary.totalViews, 3, 'a2、a3、a4（a1 在期間外、重複與機器人不算）');
    assert.equal(sum(d.dailyTrend, 'views'), d.summary.totalViews);
    assert.equal(d.dailyTrend[6].views, 2, '臺北今天：a3（00:30）與 a4');
    assert.equal(d.dailyTrend[6].uniqueIps, 1);
    assert.equal(d.summary.totalSearches, 1);
    assert.equal(d.dailyTrend[0].searches, 1);
    assert.equal(d.shareCard.trend.length, 7);
    assert.equal(d.approximate, false);
    assert.equal(d.window.granularity, 'day');
  });

  test('同樣資料以 UTC 切日：a3 歸昨天', async () => {
    const d = await analytics.getAnalyticsData('7d', 'UTC', { now: NOW });
    assert.equal(d.dailyTrend[6].date, D0);
    assert.equal(d.dailyTrend[5].views, 2, 'UTC 昨天：a2、a3');
    assert.equal(d.dailyTrend[6].views, 1);
  });

  test('1d：24 格整點，最後一格是目前這一小時；加總＝摘要', async () => {
    const d = await analytics.getAnalyticsData('1d', 'Asia/Taipei', { now: NOW });
    assert.equal(d.dailyTrend.length, 24);
    assert.equal(d.dailyTrend[23].date, `${D0} 11:00`);
    assert.equal(d.summary.totalViews, 2, 'a3、a4；a2 在 24 小時之前');
    assert.equal(sum(d.dailyTrend, 'views'), 2);
    assert.equal(d.dailyTrend[22].views, 1, 'a4 在 10:30');
    assert.equal(d.window.granularity, 'hour');
  });

  test('30d：原始日誌已刪的日子用每日摘要補，標示 approximate；單篇訪客只算當天有來的人', async () => {
    const d = await analytics.getAnalyticsData('30d', 'Asia/Taipei', { now: NOW });
    assert.equal(d.dailyTrend.length, 30);
    assert.equal(d.approximate, true);
    const row = d.dailyTrend.find(r => r.date === day(26));
    assert.equal(row.views, 3);
    assert.equal(sum(d.dailyTrend, 'views'), d.summary.totalViews);
    const b = d.topFiles.find(f => f.path === 'old/B.md');
    assert.equal(b.views, 3);
    assert.equal(b.uniqueIps, 1, '198.51.100.77 看過這篇但不是那天來的，不該算進來');
    assert.ok(b.lastAccess.startsWith(day(26)), '最後瀏覽時間不能取 lifetime 裡別天的時間');
  });

  test('記憶體緩衝：沒有落地的紀錄不算；落地後只算一次', async () => {
    const extra = render('m1', `${D0}T02:45:00.000Z`, '203.0.113.9', 'D.md');
    const buf = [extra];
    analytics.setInMemoryLogBufferRef(buf);
    let d = await analytics.getAnalyticsData('1d', 'Asia/Taipei', { now: NOW });
    assert.equal(d.summary.totalViews, 2, '沒有交給 appendToPersistentLog 的（DEBUG、節流掉的）不算');
    analytics.appendToPersistentLog(extra);
    await new Promise(r => setTimeout(r, 50)); // 等 appendFile 寫完，檔案與緩衝兩邊都有這一筆
    d = await analytics.getAnalyticsData('1d', 'Asia/Taipei', { now: NOW });
    assert.equal(d.summary.totalViews, 3);
    analytics.setInMemoryLogBufferRef([]);
  });

  test('allTime：每日趨勢含早安圖格子且與 dailyTrend 對齊', async () => {
    const d = await analytics.getAnalyticsData('allTime', 'Asia/Taipei', { now: NOW });
    assert.equal(d.shareCard.trend.length, d.dailyTrend.length);
    assert.deepEqual(d.shareCard.trend.map(r => r.date), d.dailyTrend.map(r => r.date));
  });
});
