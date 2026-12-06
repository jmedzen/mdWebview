/**
 * 網站需求熱度統計（lib/load-metrics.js、GET /api/admin/load）：
 * 分類、百分位、每分鐘收格與每小時尖峰、空白分鐘補格、寫檔接續且不含個人資料、
 * 以及 API 只給管理員。
 */
const { test, describe, after } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const http = require('http');
const { spawn } = require('child_process');
const { createLoadMetrics, categorize, percentileFromHist, LATENCY_EDGES } = require('../lib/load-metrics');
const { analyticsWindow } = require('../lib/time-buckets');

const MIN = 60 * 1000;
const HOUR = 60 * MIN;

describe('load-metrics 計數', () => {
  test('依路徑分類', () => {
    assert.equal(categorize('/', 'GET'), 'page');
    assert.equal(categorize('/api/search', 'GET'), 'search');
    assert.equal(categorize('/api/dict-search', 'GET'), 'search');
    assert.equal(categorize('/api/render', 'GET'), 'read');
    assert.equal(categorize('/api/kepan/sutra', 'GET'), 'read');
    assert.equal(categorize('/api/tts/speak', 'POST'), 'tts');
    assert.equal(categorize('/api/share-card/meta', 'GET'), 'share');
    assert.equal(categorize('/app.js', 'GET'), 'static');
    assert.equal(categorize('/api/admin/hardware', 'GET'), 'admin');
    assert.equal(categorize('/api/auth/login', 'POST'), 'other');
  });

  test('直方圖百分位取該格上界', () => {
    const hist = new Array(LATENCY_EDGES.length).fill(0);
    hist[0] = 90; hist[5] = 10; // 90 個 <10ms、10 個 250–500ms
    assert.equal(percentileFromHist(hist, 0.5), 10);
    assert.equal(percentileFromHist(hist, 0.95), 500);
    assert.equal(percentileFromHist(new Array(LATENCY_EDGES.length).fill(0), 0.95), 0);
  });

  test('每小時尖峰＝最忙的那一分鐘；錯誤、爬蟲、處理中高峰都記下', () => {
    let T = Date.UTC(2026, 11, 6, 2, 0, 5);
    const m = createLoadMetrics({ now: () => T });
    // 02:00 這分鐘 30 次、02:01 這分鐘 90 次（其中 3 次 500、2 次 429、10 次爬蟲）
    for (let i = 0; i < 30; i++) m.record({ pathname: '/', method: 'GET', status: 200, durationMs: 5 });
    T += MIN;
    const ends = [m.begin(), m.begin(), m.begin()];
    for (let i = 0; i < 90; i++) {
      m.record({ pathname: '/api/search', method: 'GET', status: i < 3 ? 500 : (i < 5 ? 429 : 200), durationMs: 120, bot: i >= 80 });
    }
    ends.forEach((e) => { e(); e(); }); // 重複呼叫不會扣成負數
    assert.equal(m.inflight, 0);
    T += MIN;
    m.roll(T);
    const h = m._hours.get(Date.UTC(2026, 11, 6, 2));
    assert.equal(h.n, 120);
    assert.equal(h.peak, 90);
    assert.equal(h.e5, 3);
    assert.equal(h.r429, 2);
    assert.equal(h.e4, 2);
    assert.equal(h.bot, 10);
    assert.equal(h.inflight, 3);
    assert.equal(h.cat.search, 90);
    assert.equal(h.cat.page, 30);
    m.stop();
  });

  test('1h 給 60 格、1d 依當地整點給 24 格，進行中的分鐘也算進去', () => {
    let T = Date.UTC(2026, 11, 6, 2, 30, 10);
    const m = createLoadMetrics({ now: () => T });
    for (let i = 0; i < 12; i++) m.record({ pathname: '/', method: 'GET', status: 200, durationMs: 30 });
    T += 3 * MIN; // 中間兩分鐘沒有請求
    for (let i = 0; i < 4; i++) m.record({ pathname: '/', method: 'GET', status: 200, durationMs: 30 });
    const s1 = m.snapshot('1h');
    assert.equal(s1.points.length, 60);
    assert.deepEqual(s1.points.slice(-4).map((p) => p.requests), [12, 0, 0, 4]);
    assert.equal(s1.live.rpmLastMinute, 0);
    assert.equal(s1.live.rpmCurrent, 4);
    assert.equal(s1.live.peakRpm1h, 12);
    assert.equal(s1.live.requests5m, 16);
    const s = m.snapshot('1d', analyticsWindow('1d', 'Asia/Taipei', T));
    assert.equal(s.points.length, 24);
    const last = s.points[s.points.length - 1];
    assert.equal(last.key, '2026-12-06 10:00');
    assert.equal(last.requests, 16);
    assert.equal(last.peakRpm, 12);
    assert.equal(s.totals.requests, 16);
    m.stop();
  });

  test('寫檔後重新啟動可接續；檔案只有計數', async () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'loadm-'));
    const file = path.join(dir, 'load-metrics.json');
    let T = Date.now() - 2 * HOUR;
    const a = createLoadMetrics({ now: () => T, filePath: file });
    for (let i = 0; i < 7; i++) a.record({ pathname: '/secret/路徑?ip=1.2.3.4', method: 'GET', status: 200, durationMs: 8 });
    T += HOUR; // 跨整點時會自動寫檔
    a.roll(T);
    await a.save();
    a.stop();
    const raw = fs.readFileSync(file, 'utf8');
    assert.doesNotMatch(raw, /secret|路徑|1\.2\.3\.4/);
    const b = createLoadMetrics({ now: () => T, filePath: file });
    b.load();
    const total = [...b._hours.values()].reduce((n, h) => n + h.n, 0);
    assert.equal(total, 7);
    b.stop();
    fs.rmSync(dir, { recursive: true, force: true });
  });
});

describe('GET /api/admin/load', () => {
  const ROOT = path.join(__dirname, '..');
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'loadm-srv-'));
  const md = path.join(tmp, 'md');
  fs.mkdirSync(md, { recursive: true });
  fs.writeFileSync(path.join(md, 'a.md'), '# a\n');
  fs.writeFileSync(path.join(tmp, 'config.json'), JSON.stringify({ settings: {} }));
  let child, port;
  after(() => { if (child && child.exitCode === null) child.kill('SIGTERM'); fs.rmSync(tmp, { recursive: true, force: true }); });

  test('沒登入的訪客拿不到', async () => {
    await new Promise((resolve, reject) => {
      child = spawn(process.execPath, ['server.js'], {
        cwd: ROOT,
        env: Object.assign({}, process.env, {
          PORT: '0', HOST: '127.0.0.1', MD_ROOT: md, CONFIG_PATH: path.join(tmp, 'config.json'),
          MDW_USER_DATA: path.join(tmp, 'data'), USERS_DB_PATH: path.join(tmp, 'users.db'),
          LOAD_METRICS_PATH: path.join(tmp, 'load-metrics.json'),
        }),
      });
      let buf = '';
      child.stdout.on('data', (c) => { buf += c; const m = /MDWEBVIEW_READY port=(\d+)/.exec(buf); if (m && !port) { port = +m[1]; resolve(); } });
      child.stderr.on('data', () => {});
      child.on('exit', (code) => { if (!port) reject(new Error(`server exited (${code})`)); });
      setTimeout(() => reject(new Error('server not ready')), 30000).unref();
    });
    const r = await new Promise((resolve, reject) => {
      http.get({ host: '127.0.0.1', port, path: '/api/admin/load?range=1d' }, (res) => {
        let body = ''; res.on('data', (d) => { body += d; }); res.on('end', () => resolve({ status: res.statusCode, body }));
      }).on('error', reject);
    });
    assert.equal(r.status, 401);
  });
});
