/**
 * @file tests/test-error-reporting.test.js
 *
 * 近期錯誤（2026-12 維護體檢第 6 項）：
 *   - lib/error-store.js：同類合併、數字視為相同、上限、期間次數、存檔與讀回、讀者回報的清理
 *   - lib/logger.js：Logger.error 會交給錯誤收集器
 *   - admin-errors.js：燈號與篩選（純函式）
 *   - 新檔案登記：index.html、sw.js、Dockerfile
 *   - 實際伺服器：POST /api/client-error（同源才收）、GET /api/admin/errors
 *   - 真瀏覽器（有 Playwright 時）：頁面丟錯 → 後台「近期錯誤」看得到
 */
'use strict';

const { test, describe, before, after } = require('node:test');
const assert = require('node:assert/strict');
const { spawn } = require('node:child_process');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const ROOT_DIR = path.resolve(__dirname, '..');
const read = (f) => fs.readFileSync(path.join(ROOT_DIR, f), 'utf8');
const store = require('../lib/error-store');
const AdminErrors = require('../admin-errors.js');

describe('lib/error-store.js', () => {
  test('同類錯誤合併：數字不同也算同一種，次數累加、最近的排前面', () => {
    store.configure({});
    store.record({ source: 'server', tag: 'Search', message: 'timeout after 1200 ms', t: 1000 });
    store.record({ source: 'server', tag: 'Search', message: 'timeout after 3400 ms', t: 2000 });
    store.record({ source: 'client', tag: 'JS', message: 'x is undefined', where: '/app.js:10:5', t: 1500 });
    const list = store.list();
    assert.equal(list.length, 2);
    assert.equal(list[0].tag, 'Search');
    assert.equal(list[0].count, 2);
    assert.equal(list[0].firstAt, 1000);
    assert.equal(list[0].lastAt, 2000);
    assert.deepEqual(store.countsBetween(0, 3000), { server: 2, client: 1, kinds: 2, total: 3 });
    assert.deepEqual(store.countsBetween(1600, 3000), { server: 1, client: 0, kinds: 1, total: 1 });
    const top = store.topBetween(0, 3000, 1);
    assert.equal(top[0].periodCount, 2);
  });

  test('組數有上限，滿了丟掉最久沒再出現的', () => {
    store.configure({});
    for (let i = 0; i < store.MAX_GROUPS + 5; i++) store.record({ source: 'server', tag: `T${'x'.repeat(i % 3)}`, message: `m-${String.fromCharCode(65 + (i % 26))}${'y'.repeat(Math.floor(i / 26))}`, t: i });
    assert.equal(store.list({ limit: 1000 }).length, store.MAX_GROUPS);
  });

  test('存檔後重新 configure 讀得回來；clear 清空', () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'mdw-errstore-'));
    try {
      store.configure({ dir });
      store.record({ source: 'server', tag: 'Boot', message: 'disk full', t: 5 });
      store.saveNow();
      store.configure({ dir });
      assert.equal(store.list()[0].message, 'disk full');
      assert.equal(store.countsBetween(0, 10).total, 1);
      store.clear();
      store.saveNow();
      store.configure({ dir });
      assert.equal(store.list().length, 0);
    } finally {
      store.configure({});
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });

  test('讀者回報：頁面只留路徑與 ?file=、網址去掉網域與版本指紋、UA 只留瀏覽器與系統', () => {
    const e = store.fromClient({
      kind: 'rejection', message: 'Failed to fetch',
      source: 'https://example.org/app.js?v=5.7.1-abc', line: '12', col: 3,
      stack: 'TypeError: Failed\n    at x (https://example.org/app.js?v=5.7.1-abc:12:3)',
      page: 'https://example.org/?file=%E9%87%91.md&search=%E7%A7%81', version: '5.7.1-abc'
    }, { ua: 'Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) AppleWebKit/605.1.15 Version/17.0 Mobile/15E148 Safari/604.1' });
    assert.equal(e.source, 'client');
    assert.equal(e.tag, 'Promise');
    assert.equal(e.where, '/app.js:12:3');
    assert.equal(e.stack.includes('example.org'), false);
    assert.equal(e.stack.includes('?v='), false);
    assert.equal(e.page, '/?file=金.md');
    assert.equal(e.page.includes('search'), false);
    assert.equal(e.ua, 'Safari · iOS');
  });

  test('擴充套件、跨網域 Script error.、ResizeObserver 不收', () => {
    assert.equal(store.fromClient({ message: 'Script error.' }), null);
    assert.equal(store.fromClient({ message: 'boom', source: 'chrome-extension://abc/x.js' }), null);
    assert.equal(store.fromClient({ message: 'ResizeObserver loop limit exceeded' }), null);
    assert.equal(store.fromClient({ message: '' }), null);
  });

  test('Android App 內建瀏覽器注入的 iabjs:// 腳本不收；我們自己的錯照收', () => {
    const msg = 'Error invoking postMessage: Java object is gone';
    assert.equal(store.fromClient({ message: msg, source: 'iabjs://navigation_performance_logger_android', line: 1 }), null);
    assert.equal(store.fromClient({ message: msg, stack: `Error: ${msg}\n    at iabjs://navigation_performance_logger_android:1:812\n    at https://x.test/app.js:3:4` }), null);
    assert.equal(store.fromClient({ message: msg, stack: `post@iabjs://navigation_performance_logger_android:1:812` }), null);
    // 我們的程式出錯、只是途中經過注入的腳本：照收
    assert.ok(store.fromClient({ message: 'x', stack: 'TypeError: x\n    at render (https://x.test/kepan-mindmap.js:782:42)\n    at iabjs://navigation_performance_logger_android:1:1' }));
    assert.ok(store.fromClient({ message: 'x', source: 'https://x.test/app.js', line: 1 }));
  });
});

describe('error-report.js（讀者端）', () => {
  const vm = require('node:vm');
  function load() {
    const handlers = {}, posts = [];
    const window = { addEventListener: (t, f) => { handlers[t] = f; } };
    const ctx = {
      window, document: { currentScript: { src: 'https://x.test/error-report.js?v=1.2.3' } },
      location: { href: 'https://x.test/', pathname: '/', search: '' }, navigator: { onLine: true }, URL,
      fetch: (u, o) => { posts.push(JSON.parse(o.body)); return Promise.resolve(); }
    };
    vm.runInNewContext(read('error-report.js'), ctx);
    return { handlers, posts };
  }
  test('iabjs:// 的錯誤（來源或堆疊）與 Promise 失敗都不送；自己的錯照送', () => {
    const { handlers, posts } = load();
    const msg = 'Error invoking postMessage: Java object is gone';
    handlers.error({ message: msg, filename: 'iabjs://navigation_performance_logger_android', lineno: 1, colno: 9 });
    handlers.error({ message: msg, filename: '', error: { message: msg, stack: `Error: ${msg}\n    at iabjs://navigation_performance_logger_android:1:9` } });
    handlers.unhandledrejection({ reason: { message: msg, stack: `Error: ${msg}\n    at iabjs://navigation_performance_logger_android:1:9` } });
    assert.equal(posts.length, 0);
    handlers.error({ message: 'boom', filename: 'https://x.test/app.js', lineno: 3, colno: 4, error: { message: 'boom', stack: 'Error: boom\n    at https://x.test/app.js:3:4' } });
    assert.equal(posts.length, 1);
    assert.equal(posts[0].message, 'boom');
  });
});

describe('Logger.error 交給錯誤收集器', () => {
  test('setErrorSink 收到 tag、訊息與堆疊', () => {
    // 載入 lib/logger 會連帶開 worker pool，放在子行程跑完就結束，免得測試行程停不下來
    const { execFileSync } = require('node:child_process');
    const script = `
      const { Logger, setErrorSink } = require('./lib/logger');
      const got = [];
      setErrorSink(e => got.push(e));
      console.error = () => {};
      Logger.error('Test', 'something broke', new Error('inner'));
      process.stdout.write(JSON.stringify(got));
      process.exit(0);`;
    const out = execFileSync(process.execPath, ['-e', script], { cwd: ROOT_DIR, encoding: 'utf8', timeout: 30000 });
    const got = JSON.parse(out.slice(out.indexOf('[')));
    assert.equal(got.length, 1);
    assert.equal(got[0].source, 'server');
    assert.equal(got[0].tag, 'Test');
    assert.match(got[0].message, /something broke: inner/);
    assert.match(got[0].stack, /Error: inner/);
  });
});

describe('admin-errors.js 純函式', () => {
  test('燈號：沒錯誤綠燈、有錯誤黃燈並分來源、讀不到黃燈', () => {
    assert.deepEqual(AdminErrors.lightFor({ last24h: { total: 0, server: 0, client: 0 } }), { level: 'ok', text: '近 24 小時沒有錯誤' });
    assert.deepEqual(AdminErrors.lightFor({ last24h: { total: 3, server: 1, client: 2 } }), { level: 'warn', text: '近 24 小時 伺服器 1、讀者端 2 次' });
    assert.equal(AdminErrors.lightFor(null).level, 'warn');
  });
  test('篩選來源', () => {
    const g = [{ source: 'server' }, { source: 'client' }, { source: 'client' }];
    assert.equal(AdminErrors.filterGroups(g, 'all').length, 3);
    assert.equal(AdminErrors.filterGroups(g, 'client').length, 2);
    assert.equal(AdminErrors.filterGroups(g, 'server').length, 1);
  });
});

describe('新檔案登記（index.html、sw.js、Dockerfile）', () => {
  const html = read('index.html');
  test('error-report.js 在 <head> 不 defer、比其他腳本早', () => {
    const i = html.indexOf('<script src="error-report.js?v=__APP_VERSION__"></script>');
    assert.ok(i !== -1 && i < html.indexOf('</head>'));
    assert.ok(i < html.indexOf('<script src="i18n/boot.js'));
  });
  test('admin-errors.js 打開後台才載入（ADMIN_SCRIPTS）；後台有「近期錯誤」頁', () => {
    assert.match(read('app.js'), /const ADMIN_SCRIPTS = \[[\s\S]*?'admin-errors\.js'[\s\S]*?\];/);
    assert.match(html, /data-page="errors" data-pane="errors"/);
    assert.match(html, /id="adminPaneErrors"/);
    assert.match(read('app.js'), /errors: 'adminPaneErrors'/);
  });
  test('兩個新檔都打包進映像；讀者端的預快取，後台檔不預抓', () => {
    const sw = read('sw.js');
    const docker = read('Dockerfile');
    for (const f of ['error-report.js', 'admin-errors.js']) {
      assert.equal(sw.includes(`'/${f}',`), !f.startsWith('admin-'), f);
      assert.ok(docker.includes(` ${f} `), `Dockerfile 要 COPY ${f}`);
    }
  });
});

// ── 實際伺服器 ─────────────────────────────────────────────────
function loadPlaywright() {
  try { return require('playwright'); } catch (_) { return null; }
}

function startServer(env, { timeoutMs = 60000 } = {}) {
  return new Promise((resolve, reject) => {
    const child = spawn(process.execPath, ['server.js'], { cwd: ROOT_DIR, env: { ...process.env, ...env }, stdio: ['ignore', 'pipe', 'pipe'] });
    let out = '';
    const timer = setTimeout(() => { child.kill('SIGKILL'); reject(new Error(`server not ready:\n${out}`)); }, timeoutMs);
    const onData = (chunk) => {
      out += chunk.toString();
      const m = out.match(/MDWEBVIEW_READY port=(\d+)/);
      if (m) { clearTimeout(timer); resolve({ child, port: Number(m[1]) }); }
    };
    child.stdout.on('data', onData);
    child.stderr.on('data', onData);
    child.once('exit', (code) => { clearTimeout(timer); reject(new Error(`server exited ${code}:\n${out}`)); });
  });
}

function stopServer(child) {
  return new Promise((resolve) => {
    if (!child || child.exitCode !== null) return resolve();
    child.once('exit', () => resolve());
    child.kill('SIGTERM');
    setTimeout(() => { if (child.exitCode === null) child.kill('SIGKILL'); resolve(); }, 8000).unref();
  });
}

describe('伺服器：/api/client-error 與 /api/admin/errors', () => {
  let child = null;
  let port = 0;
  let userData = '';
  const base = () => `http://127.0.0.1:${port}`;

  before(async () => {
    userData = fs.mkdtempSync(path.join(os.tmpdir(), 'mdw-errors-'));
    fs.mkdirSync(path.join(userData, 'md'), { recursive: true });
    fs.writeFileSync(path.join(userData, 'md', 'a.md'), '# A\n\n![圖](x.png)\n\n內文\n');
    ({ child, port } = await startServer({
      // 單機模式：後台不必登入，方便讀 /api/admin/errors
      MDW_DEPLOY_TARGET: 'win-app',
      PORT: '0', HOST: '127.0.0.1',
      MDW_USER_DATA: userData,
      CONFIG_PATH: path.join(userData, 'config.json'),
      LOG_DIR: path.join(userData, 'logs'),
      MD_ROOT: path.join(userData, 'md'),
      DICTIONARY_PATH: path.join(userData, 'dicts'),
      DICTIONARY_ENABLED: 'false',
      MDW_RENDER_POOL_SIZE: '1', MDW_INDEX_POOL_SIZE: '1'
    }));
  });

  after(async () => {
    await stopServer(child);
    if (userData) fs.rmSync(userData, { recursive: true, force: true });
  });

  const post = (body, headers = {}) => fetch(`${base()}/api/client-error`, {
    method: 'POST', headers: { 'Content-Type': 'application/json', Origin: base(), ...headers }, body: JSON.stringify(body)
  });

  test('同源回報收下，後台看得到；跨站回報 403', async () => {
    const ok = await post({ kind: 'error', message: 'cannot read foo of undefined', source: `${base()}/app.js?v=1`, line: 7, col: 2, page: `${base()}/?file=a.md&q=secret` });
    assert.equal(ok.status, 200);
    assert.deepEqual(await ok.json(), { ok: true, kept: true });
    const bad = await post({ message: 'x' }, { Origin: 'https://evil.example' });
    assert.equal(bad.status, 403);
    const noise = await post({ message: 'Script error.' });
    assert.deepEqual(await noise.json(), { ok: true, kept: false });

    const r = await fetch(`${base()}/api/admin/errors`);
    assert.equal(r.status, 200);
    const data = await r.json();
    const g = data.groups.find(x => x.message === 'cannot read foo of undefined');
    assert.ok(g, '後台要看得到剛才的回報');
    assert.equal(g.source, 'client');
    assert.equal(g.where, '/app.js:7:2');
    assert.deepEqual(g.pages, ['/?file=a.md']);
    assert.ok(data.last24h.client >= 1);
  });

  test('清空', async () => {
    const r = await fetch(`${base()}/api/admin/errors/clear`, { method: 'POST', headers: { 'Content-Type': 'application/json', Origin: base() }, body: '{}' });
    assert.equal(r.status, 200);
    const d = await (await fetch(`${base()}/api/admin/errors`)).json();
    assert.equal(d.groups.length, 0);
  });

  test('真瀏覽器：頁面丟出的錯誤送到後台，「近期錯誤」頁列出來', async (t) => {
    const pw = loadPlaywright();
    if (!pw) { t.skip('未安裝 playwright'); return; }
    let browser;
    try { browser = await pw.chromium.launch(); } catch (_) { t.skip('無法啟動 Chromium'); return; }
    try {
      const ctx = await browser.newContext({ serviceWorkers: 'block' });
      const page = await ctx.newPage();
      await page.goto(`${base()}/`, { waitUntil: 'networkidle' });
      const sent = page.waitForRequest(req => req.url().endsWith('/api/client-error') && (req.postData() || '').includes('e2e boom'));
      await page.evaluate(() => { setTimeout(() => { throw new Error('e2e boom from page'); }, 0); });
      await sent;
      await page.evaluate(() => Promise.reject(new Error('e2e rejected promise')).catch(() => {}));
      // 未接住的 Promise
      const sent2 = page.waitForRequest(req => req.url().endsWith('/api/client-error') && (req.postData() || '').includes('e2e unhandled'));
      await page.evaluate(() => { Promise.reject(new Error('e2e unhandled')); });
      await sent2;
      await page.waitForTimeout(200);
      const d = await (await fetch(`${base()}/api/admin/errors`)).json();
      assert.ok(d.groups.some(g => g.message.includes('e2e boom from page') && g.source === 'client'));
      assert.ok(d.groups.some(g => g.message.includes('e2e unhandled') && g.tag === 'Promise'));
      assert.ok(!d.groups.some(g => g.message.includes('e2e rejected promise')), '已接住的 Promise 不可回報');

      // 同一頁只改 #hash 不會重新開機，另開一頁直接進後台
      const adminPage = await ctx.newPage();
      await adminPage.goto(`${base()}/#admin/errors`, { waitUntil: 'networkidle' });
      await adminPage.waitForSelector('#adminPaneErrors .admin-errors-item', { timeout: 15000 });
      const text = await adminPage.locator('#adminErrorsList').innerText();
      assert.match(text, /e2e boom from page/);
      assert.match(await adminPage.locator('#adminErrorsSummary').innerText(), /讀者端/);
      // 篩選「伺服器」：剛才的讀者端錯誤不見了
      await adminPage.click('#adminErrorsCats [data-kind="server"]');
      assert.doesNotMatch(await adminPage.locator('#adminErrorsList').innerText(), /e2e boom from page/);
      await ctx.close();
    } finally {
      await browser.close();
    }
  });
  // 放最後：灌滿上限後同一 IP 的回報都會被擋
  test('每個 IP 每小時最多 30 筆', async () => {
    let limited = 0;
    for (let i = 0; i < 32; i++) {
      const r = await post({ message: `flood ${i}` });
      if (r.status === 429) limited++;
    }
    assert.ok(limited >= 1, '超過上限要回 429');
  });

});
