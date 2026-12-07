// PWA 及時更新（2026-12-06）：手機、iPad 安裝成 App 後，網站更新了，有些程式還是舊的。
//
// 原因：
// 1. 新版 Service Worker 在 install 當下就 skipWaiting()，而它常是在頁面「正在載入」時被抓到
//    （頁面一載入就 reg.update()）。Chromium 實測約一半機率卡住：新版停在「等待中」永遠不啟用，
//    之後任何開啟本站的導覽都在等它，整頁卡住。改由頁面載入完成、閒置時才送 SKIP_WAITING。
// 2. 手機 PWA 很少真的被關掉，回到前景不會重新載入，也不會檢查 sw.js；以前只顯示「有新版」橫幅，
//    沒看到或按了「稍後」就一直用舊程式。改為回到前景時檢查，閒置（沒在朗讀／輸入）就直接重新載入並停在同一行；
//    正忙就顯示橫幅，等下次退到背景時再換新。
// 3. 伺服器：原地更新檔案後幾秒內，新指紋網址可能送出舊內容又標 immutable 一年，舊程式被存在新網址下。
const { test, describe, before, after } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { readFrontendSrc } = require('./helpers/frontend-src');
const { spawn } = require('node:child_process');

const ROOT_DIR = path.resolve(__dirname, '..');
const read = (f) => fs.readFileSync(path.join(ROOT_DIR, f), 'utf8');

describe('PWA 更新：結構', () => {
  const sw = read('sw.js');
  const app = readFrontendSrc();

  test('sw.js 安裝時不搶著 skipWaiting（只在頁面送 SKIP_WAITING 時才換手）', () => {
    const install = sw.match(/self\.addEventListener\('install', event => \{([\s\S]*?)\n\}\);/)[1];
    assert.doesNotMatch(install, /skipWaiting/);
    assert.match(sw, /event\.data\.type === 'SKIP_WAITING'[\s\S]{0,80}self\.skipWaiting\(\)/);
  });

  test('註冊時 updateViaCache:none；新版裝好後等頁面載完、閒置才請它接手', () => {
    assert.match(app, /register\('\/sw\.js', \{ updateViaCache: 'none' \}\)/);
    const reg = app.match(/const registerSw = \(\) => \{([\s\S]*?)\n {6}\};/)[1];
    assert.doesNotMatch(reg, /postMessage\(/, 'registerSw 裡不直接送 SKIP_WAITING');
    assert.match(reg, /activateWaitingWorker\(reg\)/);
    assert.match(app, /function activateWaitingWorker\(reg\) \{[\s\S]{0,700}document\.readyState === 'complete'/);
  });

  test('回到前景會叫瀏覽器檢查 sw.js，並問伺服器有沒有新版', () => {
    const watcher = app.match(/function initUpdateWatcher\(\) \{([\s\S]*?)\n {2}\}/)[1];
    assert.match(watcher, /checkServiceWorkerUpdate\(resumed\)/);
    assert.match(watcher, /checkForNewVersion\(resumed, resumed\)/);
    assert.match(watcher, /_reloadWhenHidden && !updateReloadWouldInterrupt\(\)/);
  });

  test('朗讀中、輸入中、選字中不自動重新載入；同一版只自動重新載入一次', () => {
    const fn = app.match(/function updateReloadWouldInterrupt\(\) \{([\s\S]*?)\n {2}\}/)[1];
    assert.match(fn, /ttsRt\.active/);
    assert.match(fn, /INPUT\|TEXTAREA\|SELECT/);
    assert.match(fn, /getSelection/);
    assert.match(app, /tried !== serverVersion && !updateReloadWouldInterrupt\(\)/);
  });
});

describe('PWA 更新：伺服器不把舊內容標成新指紋', () => {
  const { entryMatchesFileVersion } = require('../lib/static-cache');
  const { getAssetFileVersion } = require('../lib/asset-version');
  const { contentEtag } = require('../lib/static-cache');

  test('記憶體快取內容與指紋不符 → 不算相符（不會 immutable）', () => {
    const fv = getAssetFileVersion('/app.js');
    assert.ok(fv, 'app.js 應在指紋範圍內');
    const real = contentEtag(fs.readFileSync(path.join(ROOT_DIR, 'app.js')));
    assert.equal(entryMatchesFileVersion('/app.js', real), true);
    assert.equal(entryMatchesFileVersion('/app.js', contentEtag(Buffer.from('舊的 app.js'))), false);
    // 不在指紋範圍內的檔案不受影響
    assert.equal(entryMatchesFileVersion('/no-such-file.js', contentEtag(Buffer.from('x'))), true);
  });
});

// ── 實際改版：v1 載入 → 改檔 → 回到前景 → 自動換成新版 ─────────────────────
function loadPlaywright() { try { return require('playwright'); } catch (_) { return null; } }

function startServer(cwd, env, { timeoutMs = 60000 } = {}) {
  return new Promise((resolve, reject) => {
    const child = spawn(process.execPath, [path.join(ROOT_DIR, 'server.js')], { cwd, env: { ...process.env, ...env }, stdio: ['ignore', 'pipe', 'pipe'] });
    let out = '';
    const timer = setTimeout(() => { child.kill('SIGKILL'); reject(new Error(`server not ready:\n${out}`)); }, timeoutMs);
    const onData = (c) => { out += c.toString(); const m = out.match(/MDWEBVIEW_READY port=(\d+)/); if (m) { clearTimeout(timer); resolve({ child, port: Number(m[1]) }); } };
    child.stdout.on('data', onData); child.stderr.on('data', onData);
    child.once('error', (e) => { clearTimeout(timer); reject(e); });
    child.once('exit', (code) => { clearTimeout(timer); reject(new Error(`server exited ${code}:\n${out}`)); });
  });
}
function stopServer(child) {
  return new Promise((resolve) => {
    if (!child || child.exitCode !== null) return resolve();
    child.once('exit', () => resolve()); child.kill('SIGTERM');
    setTimeout(() => { if (child.exitCode === null) child.kill('SIGKILL'); resolve(); }, 8000).unref();
  });
}

/** 前端檔案複製到暫存目錄（伺服器以 cwd 為 APP_ROOT），測試才能「改版」而不動到 repo。 */
function copyClient(dest) {
  for (const name of fs.readdirSync(ROOT_DIR)) {
    const src = path.join(ROOT_DIR, name);
    const st = fs.statSync(src);
    if (st.isFile()) fs.copyFileSync(src, path.join(dest, name));
  }
  for (const dir of ['i18n', 'vendor', 'lib']) fs.cpSync(path.join(ROOT_DIR, dir), path.join(dest, dir), { recursive: true });
  // 伺服器端的 render worker 從 APP_ROOT 載入，要找得到相依套件
  try { fs.symlinkSync(path.join(ROOT_DIR, 'node_modules'), path.join(dest, 'node_modules'), 'dir'); } catch (_) {}
}

/** 模擬手機把 App 退到背景、過一陣子再點回來。 */
async function backgroundAndResume(page, awayMs) {
  await page.evaluate((ms) => {
    const set = (v) => Object.defineProperty(document, 'visibilityState', { value: v, configurable: true });
    set('hidden'); document.dispatchEvent(new Event('visibilitychange'));
    // 把「退到背景的時間」往前推，不必真的等
    const realNow = Date.now; Date.now = () => realNow() + ms;
    set('visible'); document.dispatchEvent(new Event('visibilitychange'));
  }, awayMs);
}

const FILE = '經/測試經.md';

describe('PWA 更新：改版後回到前景就換成新版', () => {
  const pw = loadPlaywright();
  const skip = !pw ? '未安裝 playwright' : false;
  let child = null; let port = 0; let tmp = ''; let app = ''; let browser = null; let appJs = '';

  const setMark = (v) => fs.writeFileSync(path.join(app, 'app.js'), `${appJs}\nwindow.__BUILD_MARK = ${JSON.stringify(v)};\n`);

  before(async () => {
    if (skip) return;
    try { browser = await pw.chromium.launch(); } catch (_) { browser = null; return; }
    tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'mdw-pwa-update-'));
    app = path.join(tmp, 'app'); fs.mkdirSync(app);
    copyClient(app);
    appJs = fs.readFileSync(path.join(app, 'app.js'), 'utf8');
    setMark('v1');
    const md = path.join(tmp, 'md');
    fs.mkdirSync(path.join(md, '經'), { recursive: true });
    const paras = Array.from({ length: 80 }, (_, i) => `第${i + 1}段。一時，佛在舍衛國祇樹給孤獨園，與大比丘眾千二百五十人俱。`).join('\n\n');
    fs.writeFileSync(path.join(md, FILE), `# 測試經\n\n${paras}\n`);
    fs.writeFileSync(path.join(tmp, 'config.json'), JSON.stringify({ settings: {} }));
    const s = await startServer(app, {
      MDW_DEPLOY_TARGET: 'win-app', PORT: '0', HOST: '127.0.0.1',
      MDW_USER_DATA: tmp, CONFIG_PATH: path.join(tmp, 'config.json'), LOG_DIR: path.join(tmp, 'logs'),
      MD_ROOT: md, DICTIONARY_PATH: path.join(tmp, 'dicts'), DICTIONARY_ENABLED: 'false',
      TTS_EDGE_TTS: 'off', MDW_RENDER_POOL_SIZE: '1', MDW_INDEX_POOL_SIZE: '1'
    });
    child = s.child; port = s.port;
  });
  after(async () => {
    if (browser) await browser.close().catch(() => {});
    await stopServer(child);
    if (tmp) { try { fs.rmSync(tmp, { recursive: true, force: true }); } catch (_) {} }
  });

  test('v1 → 改檔 → 退到背景再回來：自動重新載入成 v2、停在同一行、新版 SW 接手；之後開啟不卡住', { skip, timeout: 180000 }, async (t) => {
    if (!browser) return t.skip('chromium 無法啟動');
    const ctx = await browser.newContext({ viewport: { width: 1280, height: 800 } });
    const page = await ctx.newPage();
    try {
      await page.goto(`http://127.0.0.1:${port}/?file=${encodeURIComponent(FILE)}`);
      await page.waitForSelector('#markdownBody p');
      await page.waitForFunction(() => navigator.serviceWorker && navigator.serviceWorker.controller, null, { timeout: 20000 });
      assert.equal(await page.evaluate(() => window.__BUILD_MARK), 'v1');

      // 讀到中間
      const info = await page.evaluate(() => {
        const spans = [...document.querySelectorAll('#markdownBody span[id^="L"]')];
        const el = spans[Math.floor(spans.length / 2)];
        if (el) el.scrollIntoView();
        return { n: spans.length, id: el && el.id, url: location.href };
      });
      assert.ok(info.n > 20, `經文應已顯示：${JSON.stringify(info)}`);
      await page.waitForTimeout(500);

      setMark('v2');
      await page.waitForTimeout(6000); // 伺服器指紋每 5 秒重算

      // App 退到背景五分鐘再點回來
      const nav = page.waitForEvent('framenavigated', { timeout: 30000 });
      await backgroundAndResume(page, 5 * 60 * 1000);
      await nav;
      await page.waitForFunction(() => window.__BUILD_MARK === 'v2', null, { timeout: 20000 });
      const url = new URL(page.url());
      assert.equal(url.searchParams.get('file'), FILE);
      assert.ok(Number(url.searchParams.get('line')) > 1, `重新載入後應停在原本那一行附近，網址：${page.url()}`);

      // 新版 SW 接手（不再卡在等待中）
      await page.waitForFunction(async () => {
        const r = await navigator.serviceWorker.getRegistration();
        return r && r.active && !r.waiting && !r.installing;
      }, null, { timeout: 20000 });
      await page.waitForFunction(async () => (await caches.keys()).filter(k => k.startsWith('mdwebview-shell-')).length === 1, null, { timeout: 15000 })
        .catch(async () => assert.fail(`舊版殼快取應已清掉：${await page.evaluate(async () => (await caches.keys()).join(','))}`));

      // 再開一次（以前約一半機率在這裡整頁卡住）
      const p2 = await ctx.newPage();
      await p2.goto(`http://127.0.0.1:${port}/?file=${encodeURIComponent(FILE)}`, { waitUntil: 'domcontentloaded', timeout: 15000 });
      assert.equal(await p2.evaluate(() => window.__BUILD_MARK), 'v2');
      await p2.close();
    } finally {
      await ctx.close();
    }
  });

  test('正在朗讀／輸入時不自動刷新：只顯示橫幅', { skip, timeout: 120000 }, async (t) => {
    if (!browser) return t.skip('chromium 無法啟動');
    setMark('v3');
    await new Promise((r) => setTimeout(r, 6000));
    const ctx = await browser.newContext({ viewport: { width: 390, height: 844 } });
    const page = await ctx.newPage();
    try {
      await page.goto(`http://127.0.0.1:${port}/?file=${encodeURIComponent(FILE)}`);
      await page.waitForSelector('#markdownBody p');
      await page.waitForTimeout(9000); // 超過「剛開啟」的幾秒
      setMark('v4');
      await page.waitForTimeout(6000);
      // 模擬正在輸入（搜尋框、筆記）
      await page.evaluate(() => { const i = document.createElement('input'); i.id = '__typing'; document.body.appendChild(i); i.focus(); });
      let navigated = false;
      page.on('framenavigated', (f) => { if (f === page.mainFrame()) navigated = true; });
      await backgroundAndResume(page, 0); // 只是切走一下又回來
      await page.waitForSelector('.update-banner', { timeout: 10000 });
      await page.evaluate(() => { const realNow = Date.now; Date.now = () => realNow() + 5 * 60 * 1000; });
      await backgroundAndResume(page, 5 * 60 * 1000);
      await page.waitForTimeout(2000);
      assert.equal(navigated, false, '輸入中不應自動重新載入');
      assert.equal(await page.evaluate(() => window.__BUILD_MARK), 'v3');
    } finally {
      await ctx.close();
    }
  });
});
