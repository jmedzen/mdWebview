/**
 * @file tests/test-boot-guard.test.js
 * 開機檢查（boot-guard.js，2026-12-27）：後台回報的兩種「開機就壞掉」——
 *   1. abide.js 沒載到 → init() 讀 window.MdwAbide.create 出錯
 *   2. 新 index.html 配到好幾版以前的 app.js → 找不到元素，addEventListener 出錯
 * 以及對應的自動重新載入、救不回來時照常開機並提示。
 */
'use strict';
const { test, describe, before, after } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawn } = require('node:child_process');

const ROOT_DIR = path.resolve(__dirname, '..');
const read = (f) => fs.readFileSync(path.join(ROOT_DIR, f), 'utf8');
const { decide, MAX_RELOADS } = require('../boot-guard.js');

describe('boot-guard.js：登記與判斷', () => {
  test('在 <head> 同步載入，排在 error-report.js 之後、其他腳本之前；預快取、打包', () => {
    const html = read('index.html');
    const at = html.indexOf('<script src="boot-guard.js?v=__APP_VERSION__"></script>');
    assert.ok(at > html.indexOf('<script src="error-report.js'));
    assert.ok(at < html.indexOf('<script src="boot-doc.js') && at < html.indexOf('</head>'));
    assert.ok(read('sw.js').includes("'/boot-guard.js',"));
    assert.ok(read('Dockerfile').includes(' boot-guard.js '));
    assert.match(read('app.js'), /window\.__mdwAppLoaded = true/);
  });

  test('decide', () => {
    const s = { failed: [], appLoaded: true, appSyntaxError: false, online: true, tries: 0 };
    assert.equal(decide(s), 'ok');
    assert.equal(decide({ ...s, failed: ['abide.js'] }), 'reload');
    assert.equal(decide({ ...s, appLoaded: false }), 'reload', '舊版 app.js');
    assert.equal(decide({ ...s, appLoaded: false, appSyntaxError: true }), 'ok', '瀏覽器太舊：重新載入沒有用');
    assert.equal(decide({ ...s, failed: ['abide.js'], tries: MAX_RELOADS }), 'giveup');
    assert.equal(decide({ ...s, failed: ['abide.js'], online: false }), 'giveup', '離線時不重新載入');
  });
});

function loadPlaywright() { try { return require('playwright'); } catch (_) { return null; } }

function startServer(env) {
  return new Promise((resolve, reject) => {
    const child = spawn(process.execPath, ['server.js'], { cwd: ROOT_DIR, env: { ...process.env, ...env }, stdio: ['ignore', 'pipe', 'pipe'] });
    let out = '';
    const timer = setTimeout(() => { child.kill('SIGKILL'); reject(new Error(`server not ready:\n${out}`)); }, 60000);
    const onData = (c) => { out += c; const m = out.match(/MDWEBVIEW_READY port=(\d+)/); if (m) { clearTimeout(timer); resolve({ child, port: Number(m[1]) }); } };
    child.stdout.on('data', onData); child.stderr.on('data', onData);
    child.once('exit', (code) => { clearTimeout(timer); reject(new Error(`server exited ${code}:\n${out}`)); });
  });
}

describe('boot-guard.js：真瀏覽器', () => {
  const pw = loadPlaywright();
  let child = null; let base = ''; let tmp = ''; let browser = null;

  before(async () => {
    if (!pw) return;
    try { browser = await pw.chromium.launch(); } catch (_) { return; }
    tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'mdw-boot-guard-'));
    fs.mkdirSync(path.join(tmp, 'md'));
    fs.writeFileSync(path.join(tmp, 'md', 'a.md'), '# 甲\n\n如是我聞\n');
    const s = await startServer({
      MDW_DEPLOY_TARGET: 'win-app', PORT: '0', HOST: '127.0.0.1', MDW_USER_DATA: tmp,
      CONFIG_PATH: path.join(tmp, 'config.json'), LOG_DIR: path.join(tmp, 'logs'), MD_ROOT: path.join(tmp, 'md'),
      DICTIONARY_PATH: path.join(tmp, 'dicts'), DICTIONARY_ENABLED: 'false', MDW_RENDER_POOL_SIZE: '1', MDW_INDEX_POOL_SIZE: '1'
    });
    child = s.child; base = `http://127.0.0.1:${s.port}`;
  });
  after(async () => {
    if (browser) await browser.close();
    if (child) await new Promise(r => { child.once('exit', r); child.kill('SIGTERM'); setTimeout(() => child.kill('SIGKILL'), 8000).unref(); });
    if (tmp) fs.rmSync(tmp, { recursive: true, force: true });
  });

  /** 開一頁；setup(page) 可攔截請求。回傳錯誤回報與首頁載入次數。 */
  async function open(url, setup) {
    const ctx = await browser.newContext({ serviceWorkers: 'block' });
    const page = await ctx.newPage();
    const reports = []; let loads = 0;
    page.on('request', r => {
      if (r.url().endsWith('/api/client-error')) reports.push(JSON.parse(r.postData()));
      if (r.isNavigationRequest() && r.frame() === page.mainFrame()) loads++;
    });
    await setup(page);
    await page.goto(base + url);
    return { ctx, page, reports, loads: () => loads };
  }
  /** 開機完成：右上角選單按得開。 */
  async function assertBooted(page) {
    await page.waitForFunction(() => {
      const b = document.getElementById('userMenuBtn');
      if (!b) return false;
      if (b.getAttribute('aria-expanded') !== 'true') b.click();
      return b.getAttribute('aria-expanded') === 'true';
    }, null, { timeout: 20000, polling: 300 });
  }

  test('abide.js 第一次沒載到：自動重新載入一次就正常，不送錯誤', async (t) => {
    if (!browser) { t.skip('沒有 Chromium'); return; }
    let n = 0;
    const o = await open('/?file=a.md', p => p.route(/\/abide\.js/, r => (n++ ? r.continue() : r.abort())));
    await o.page.waitForFunction(() => window.MdwAbide);
    await assertBooted(o.page);
    assert.equal(o.loads(), 2);
    assert.deepEqual(o.reports, []);
    assert.equal(await o.page.locator('#bootGuardNotice').count(), 0);
    assert.equal(await o.page.evaluate(() => sessionStorage.getItem('mdWebview-boot-reloads')), null);
    await o.ctx.close();
  });

  test('拿到舊版 app.js：舊程式不開機，重新載入後正常，不送錯誤', async (t) => {
    if (!browser) { t.skip('沒有 Chromium'); return; }
    let n = 0;
    const old = "document.addEventListener('DOMContentLoaded', async () => { document.getElementById('adminSettingsBtn').addEventListener('click', () => {}); });";
    const o = await open('/', p => p.route(/\/app\.js/, r => (n++ ? r.continue() : r.fulfill({ contentType: 'application/javascript', body: old }))));
    await o.page.waitForFunction(() => window.__mdwAppLoaded);
    await assertBooted(o.page);
    assert.equal(o.loads(), 2);
    assert.deepEqual(o.reports, []);
    await o.ctx.close();
  });

  test('一直載不到：最多重新載入兩次，之後照常開機、提示讀者、回報一筆寫明哪支程式', async (t) => {
    if (!browser) { t.skip('沒有 Chromium'); return; }
    const o = await open('/', p => p.route(/\/related-sites\.js/, r => r.abort()));
    await o.page.waitForSelector('#bootGuardNotice', { timeout: 20000 });
    await assertBooted(o.page);
    assert.equal(o.loads(), 1 + MAX_RELOADS);
    assert.ok(o.reports.some(r => /程式載入失敗：related-sites\.js/.test(r.message)));
    await o.ctx.close();
  });

  test('網站連不上：不重新載入（免得只剩瀏覽器錯誤頁），照常開機並提示', async (t) => {
    if (!browser) { t.skip('沒有 Chromium'); return; }
    const o = await open('/', async p => {
      await p.route(/\/related-sites\.js/, r => r.abort());
      await p.route(/\/api\/version/, r => r.abort());
    });
    await o.page.waitForSelector('#bootGuardNotice', { timeout: 20000 });
    await assertBooted(o.page);
    assert.equal(o.loads(), 1);
    await o.ctx.close();
  });
});
