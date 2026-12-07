/**
 * @file tests/test-search-close-on-menus.test.js
 *
 * 右上角搜尋框開著時，去點別的選單（使用者選單、側欄漢堡鈕…）要自己收起：
 *   - 桌機：頁內搜尋列 #pageSearchBar 關掉，不再浮在使用者選單上。
 *   - iPad／手機：放大鏡打開的側欄「搜尋」抽屜收起。
 *   - 在閱讀區裡點字不關（還要按 Enter 跳下一個）。
 *
 * 靜態檢查一定跑；真瀏覽器（Playwright）只在本機裝得起來時跑，否則略過。
 */

const { test, describe, before, after } = require('node:test');
const assert = require('node:assert/strict');
const { spawn } = require('node:child_process');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { readFrontendSrc } = require('./helpers/frontend-src');
const { resolveTestMdRoot } = require('./helpers/md-root');

const ROOT_DIR = path.resolve(__dirname, '..');
const APP_JS = readFrontendSrc();

describe('搜尋框遇到別的選單自己收起：靜態檢查', () => {
  test('有 dismissHeaderSearchFor()，且用 capture 階段的 click 監聽', () => {
    assert.match(APP_JS, /function dismissHeaderSearchFor\(ctl\)/);
    assert.match(APP_JS, /dismissHeaderSearchFor\(ctl\);\s*\}, true\);/);
  });
  test('閱讀區、搜尋列、放大鏡本身不觸發收起', () => {
    assert.match(APP_JS, /ctl\.closest\('#pageSearchBar, #headerPageSearchBtn'\)\) return;/);
    assert.match(APP_JS, /!ctl\.closest\('#content'\)/);
    assert.match(APP_JS, /!ctl\.closest\('#sidebar, #sidebarToggle'\)/);
  });
});

function loadPlaywright() {
  try { return require('playwright'); } catch (_) { return null; }
}

function startServer(env, { timeoutMs = 60000 } = {}) {
  return new Promise((resolve, reject) => {
    const child = spawn(process.execPath, ['server.js'], {
      cwd: ROOT_DIR,
      env: { ...process.env, ...env },
      stdio: ['ignore', 'pipe', 'pipe']
    });
    let out = '';
    const timer = setTimeout(() => {
      child.kill('SIGKILL');
      reject(new Error(`server did not become ready in time. Output:\n${out}`));
    }, timeoutMs);
    const onData = (chunk) => {
      out += chunk.toString();
      const m = out.match(/MDWEBVIEW_READY port=(\d+)/);
      if (m) { clearTimeout(timer); resolve({ child, port: Number(m[1]) }); }
    };
    child.stdout.on('data', onData);
    child.stderr.on('data', onData);
    child.once('error', (err) => { clearTimeout(timer); reject(err); });
    child.once('exit', (code) => { clearTimeout(timer); reject(new Error(`server exited early with code ${code}. Output:\n${out}`)); });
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

const FILE = '01-大正藏/03般若部類/T0251《般若波羅蜜多心經》.md';

describe('搜尋框遇到別的選單自己收起：瀏覽器實測', () => {
  const pw = loadPlaywright();
  const mdRoot = resolveTestMdRoot();
  const hasFile = fs.existsSync(path.join(mdRoot, FILE));
  const skip = !pw ? '未安裝 playwright' : (!hasFile ? '缺測試語料（先跑 tests/fixtures/make-test-corpus.js）' : false);

  let child = null;
  let port = 0;
  let userData = '';
  let browser = null;

  before(async () => {
    if (skip) return;
    try { browser = await pw.chromium.launch(); } catch (_) { browser = null; return; }
    userData = fs.mkdtempSync(path.join(os.tmpdir(), 'mdw-search-close-'));
    const started = await startServer({
      MDW_DEPLOY_TARGET: 'win-app',
      PORT: '0',
      HOST: '127.0.0.1',
      MDW_USER_DATA: userData,
      CONFIG_PATH: path.join(userData, 'config.json'),
      LOG_DIR: path.join(userData, 'logs'),
      MD_ROOT: mdRoot,
      DICTIONARY_PATH: path.join(userData, 'dicts'),
      DICTIONARY_ENABLED: 'false',
      MDW_RENDER_POOL_SIZE: '2',
      MDW_INDEX_POOL_SIZE: '2'
    });
    child = started.child;
    port = started.port;
  });

  after(async () => {
    if (browser) await browser.close().catch(() => {});
    await stopServer(child);
    if (userData) { try { fs.rmSync(userData, { recursive: true, force: true }); } catch (_) {} }
  });

  async function openWithSearch(t, ctxOpts) {
    if (!browser) { t.skip('無法啟動 Chromium'); return null; }
    const ctx = await browser.newContext({ viewport: { width: 1280, height: 800 }, serviceWorkers: 'block', ...ctxOpts });
    const page = await ctx.newPage();
    await page.goto(`http://127.0.0.1:${port}/?file=${encodeURIComponent(FILE)}`, { waitUntil: 'networkidle' });
    await page.waitForSelector('text=觀自在菩薩', { state: 'visible' });
    // 桌機放大鏡改為全文搜尋；桌機的頁內搜尋列用 Ctrl+F 打開。手機／iPad 照舊點放大鏡開搜尋抽屜。
    if (ctxOpts) await page.click('#headerPageSearchBtn');
    else await page.keyboard.press('Control+f');
    await page.waitForTimeout(250);
    return { ctx, page };
  }
  const st = (page) => page.evaluate(() => ({
    bar: document.getElementById('pageSearchBar').classList.contains('visible'),
    sidebar: !document.getElementById('sidebar').classList.contains('collapsed'),
    menu: !document.getElementById('userMenuPanel').hidden,
  }));

  test('桌機：開使用者選單，頁內搜尋列收起', { skip }, async (t) => {
    const h = await openWithSearch(t); if (!h) return;
    try {
      assert.equal((await st(h.page)).bar, true);
      await h.page.click('#userMenuBtn');
      await h.page.waitForTimeout(250);
      const s = await st(h.page);
      assert.equal(s.menu, true);
      assert.equal(s.bar, false);
    } finally { await h.ctx.close(); }
  });

  test('桌機：按側欄漢堡鈕，頁內搜尋列收起', { skip }, async (t) => {
    const h = await openWithSearch(t); if (!h) return;
    try {
      await h.page.click('#sidebarToggle');
      await h.page.waitForTimeout(250);
      assert.equal((await st(h.page)).bar, false);
    } finally { await h.ctx.close(); }
  });

  test('桌機：在經文裡點字，頁內搜尋列不收起', { skip }, async (t) => {
    const h = await openWithSearch(t); if (!h) return;
    try {
      await h.page.click('text=觀自在菩薩');
      await h.page.waitForTimeout(250);
      assert.equal((await st(h.page)).bar, true);
    } finally { await h.ctx.close(); }
  });

  for (const [label, dev] of [['iPad', 'iPad Pro 11 landscape'], ['手機', 'iPhone 13']]) {
    test(`${label}：放大鏡開的搜尋抽屜，開使用者選單時收起`, { skip }, async (t) => {
      const h = await openWithSearch(t, { ...pw.devices[dev], serviceWorkers: 'block' }); if (!h) return;
      try {
        assert.equal((await st(h.page)).sidebar, true, '放大鏡應打開側欄搜尋');
        await h.page.click('#userMenuBtn');
        await h.page.waitForTimeout(300);
        const s = await st(h.page);
        assert.equal(s.menu, true);
        assert.equal(s.sidebar, false);
      } finally { await h.ctx.close(); }
    });

    test(`${label}：漢堡鈕照常收起搜尋抽屜（不會收了又打開）`, { skip }, async (t) => {
      const h = await openWithSearch(t, { ...pw.devices[dev], serviceWorkers: 'block' }); if (!h) return;
      try {
        await h.page.click('#sidebarToggle');
        await h.page.waitForTimeout(300);
        assert.equal((await st(h.page)).sidebar, false);
      } finally { await h.ctx.close(); }
    });
  }
});
