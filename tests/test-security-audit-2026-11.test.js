/**
 * 2026-11 資安檢查後的修補：
 * - 爬蟲版頁面（偽裝 Googlebot 即可觸發）的每 IP 限速、同時渲染上限與快取（lib/ssr-guard.js）
 * - 匿名 /api/admin/status 只回白名單設定（不含 suggestList 黑名單、路徑、朗讀設定）
 * - 存取日誌遮蔽 OAuth 的 code／state
 */
'use strict';

const { test, describe, before, after, beforeEach } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const http = require('http');

const TMP = fs.mkdtempSync(path.join(os.tmpdir(), 'mdw-sec2611-'));
const VAULT = path.join(TMP, 'md');
fs.mkdirSync(path.join(VAULT, 'sub'), { recursive: true });
process.env.CONFIG_PATH = path.join(TMP, 'config.json');
process.env.MD_ROOT = VAULT;
process.env.TTS_CACHE_DIR = path.join(TMP, 'tts-cache');
process.env.TTS_FFMPEG = 'off';
process.env.TTS_EDGE_TTS = 'off';
fs.writeFileSync(path.join(VAULT, 'sub', 'a.md'), '# 測試經\n\n如是我聞。一時佛在舍衛國。\n');

const ssrGuard = require('../lib/ssr-guard.js');

describe('lib/ssr-guard', () => {
  beforeEach(() => ssrGuard.reset());

  test('每個 IP 有突發上限，之後依時間補充', () => {
    const t0 = 1000000;
    for (let i = 0; i < ssrGuard.RATE_BURST; i++) assert.equal(ssrGuard.allow('1.2.3.4', t0), true);
    assert.equal(ssrGuard.allow('1.2.3.4', t0), false, '超過突發上限要擋');
    assert.equal(ssrGuard.allow('5.6.7.8', t0), true, '別的 IP 不受影響');
    assert.equal(ssrGuard.allow('1.2.3.4', t0 + 1000), true, '一秒後補回額度');
  });

  test('追蹤的 IP 數有上限', () => {
    for (let i = 0; i < ssrGuard.MAX_RATE_ENTRIES + 50; i++) ssrGuard.allow(`ip-${i}`, 1);
    assert.ok(ssrGuard.stats().trackedIps <= ssrGuard.MAX_RATE_ENTRIES);
  });

  test('同一篇只渲染一次，之後讀快取', async () => {
    let n = 0;
    const render = async () => { n++; await new Promise((r) => setTimeout(r, 10)); return { bodyHtml: '<p>x</p>' }; };
    const [a, b] = await Promise.all([ssrGuard.getOrRender('k', render), ssrGuard.getOrRender('k', render)]);
    await ssrGuard.getOrRender('k', render);
    assert.equal(n, 1);
    assert.equal(a.bodyHtml, b.bodyHtml);
  });

  test('同時渲染有上限，排隊滿了丟 SSR_BUSY', async () => {
    let release;
    const gate = new Promise((r) => { release = r; });
    let running = 0; let peak = 0;
    const render = async () => { running++; peak = Math.max(peak, running); await gate; running--; return { bodyHtml: '' }; };
    const total = ssrGuard.MAX_CONCURRENT + ssrGuard.MAX_WAITING + 3;
    const ps = [];
    for (let i = 0; i < total; i++) ps.push(ssrGuard.getOrRender(`doc-${i}`, render).then(() => 'ok', (e) => e.code));
    await new Promise((r) => setImmediate(r));
    release();
    const results = await Promise.all(ps);
    assert.equal(peak, ssrGuard.MAX_CONCURRENT);
    assert.equal(results.filter((x) => x === 'SSR_BUSY').length, 3);
    assert.equal(results.filter((x) => x === 'ok').length, ssrGuard.MAX_CONCURRENT + ssrGuard.MAX_WAITING);
    assert.equal(ssrGuard.stats().active, 0, '全部結束後名額歸還');
  });
});

describe('伺服器端修補', () => {
  let srv; let baseUrl = ''; let config; let auth;

  function request(p, headers = {}) {
    auth.apiRateLimits.clear();
    return new Promise((resolve, reject) => {
      const req = http.request(new URL(p, baseUrl), { agent: false, headers: { Connection: 'close', ...headers } }, (res) => {
        const chunks = [];
        res.on('data', (c) => chunks.push(c));
        res.on('end', () => {
          const body = Buffer.concat(chunks).toString('utf8'); let json = null;
          try { json = JSON.parse(body); } catch (_) {}
          resolve({ status: res.statusCode, headers: res.headers, body, json });
        });
      });
      req.on('error', reject);
      req.end();
    });
  }

  before(async () => {
    srv = require('../server.js');
    auth = require('../lib/auth.js');
    ({ config } = require('../lib/config.js'));
    config.settings.mdRoot = VAULT;
    require('../lib/config.js').invalidateMdRootMemo();
    await new Promise((r) => srv.server.listen(0, '127.0.0.1', () => { baseUrl = `http://127.0.0.1:${srv.server.address().port}`; r(); }));
  });

  after(async () => {
    srv.resetTreeWatcher(); srv.resetDictWatcher(); srv.resetConfigWatcher();
    try { require('../lib/tts.js').stop(); } catch (_) {}
    await srv.terminateWorkerPools();
    if (srv.server.closeAllConnections) srv.server.closeAllConnections();
    await new Promise((r) => srv.server.close(r));
    fs.rmSync(TMP, { recursive: true, force: true });
  });

  test('偽裝爬蟲的 SSR 請求超過突發上限回 429，正常請求可以拿到渲染結果', async () => {
    ssrGuard.reset();
    const bot = { 'User-Agent': 'Mozilla/5.0 (compatible; Googlebot/2.1; +http://www.google.com/bot.html)' };
    const first = await request(`/?file=${encodeURIComponent('sub/a.md')}`, bot);
    assert.equal(first.status, 200);
    assert.match(first.body, /如是我聞/);
    const statuses = [];
    for (let i = 0; i < ssrGuard.RATE_BURST + 5; i++) statuses.push((await request(`/?file=${encodeURIComponent('sub/a.md')}`, bot)).status);
    assert.ok(statuses.includes(429), `應該出現 429：${statuses.join(',')}`);
    // 一般讀者（非爬蟲）不受這個限速影響
    assert.equal((await request(`/?file=${encodeURIComponent('sub/a.md')}`)).status, 200);
    ssrGuard.reset();
  });

  test('匿名 /api/admin/status 只回白名單設定', async () => {
    config.settings.suggestList = { enabled: true, adminList: ['推薦'], blackList: ['不公開的詞'] };
    config.settings.someFutureSecret = 'should-not-leak';
    try {
      const r = await request('/api/admin/status');
      assert.equal(r.status, 200);
      assert.equal(r.json.settings.mdRoot, undefined);
      assert.equal(r.json.settings.dictionaryPath, undefined);
      assert.equal(r.json.settings.tts, undefined);
      assert.equal(r.json.settings.suggestList, undefined);
      assert.equal(r.json.settings.someFutureSecret, undefined);
      assert.ok(!r.body.includes('不公開的詞'));
      assert.ok('siteName' in r.json.settings, '讀者需要的欄位仍在');
    } finally {
      delete config.settings.someFutureSecret;
      delete config.settings.suggestList;
    }
  });

  test('存取日誌遮蔽 OAuth 的 code 與 state', async () => {
    const { Logger } = require('../lib/logger.js');
    const seen = [];
    const orig = Logger.info;
    Logger.info = function (tag, msg, ...rest) { seen.push(String(msg)); return orig.call(this, tag, msg, ...rest); };
    try {
      await request('/api/auth/google/callback?code=SECRETCODE123&state=SECRETSTATE456');
    } finally { Logger.info = orig; }
    const line = seen.find((m) => m.includes('/api/auth/google/callback'));
    assert.ok(line, '應該有存取日誌');
    assert.ok(!line.includes('SECRETCODE123') && !line.includes('SECRETSTATE456'), line);
    assert.match(line, /code=\[REDACTED\]/);
  });
});
