/**
 * @file tests/test-search-this-page-sidebar.test.js
 *
 * 側欄全文搜尋的「只搜本頁」藥丸（2026-12-06 使用者要求）：
 * 點下去要把搜尋結果列在側欄（跟全庫搜尋同一種清單），不是跳到頁內搜尋列。
 * 藥丸是開／關切換：開著＝範圍是目前這部經，關掉回到原本的範圍。手機抽屜不收起。
 *
 * 結構斷言一定跑；真瀏覽器（Playwright）只在裝得起來時跑，否則略過。
 */
const { test, describe, before, after } = require('node:test');
const assert = require('node:assert/strict');
const { spawn } = require('node:child_process');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const ROOT_DIR = path.resolve(__dirname, '..');
const APP_JS = fs.readFileSync(path.join(ROOT_DIR, 'app.js'), 'utf8');
const CSS = fs.readFileSync(path.join(ROOT_DIR, 'style.css'), 'utf8');

describe('只搜本頁：結構', () => {
  test('藥丸切換搜尋範圍為本頁並在側欄搜尋，不再打開頁內搜尋列', () => {
    const i = APP_JS.indexOf("$('searchThisPageBtn')?.addEventListener('click'");
    assert.ok(i > 0);
    const body = APP_JS.slice(i, i + 900);
    assert.match(body, /sel\.value = '__CURRENT_FILE__'/);
    assert.match(body, /performGlobalSearch\(q\)/);
    assert.doesNotMatch(body, /openPageSearch\(\)/);
    assert.doesNotMatch(body, /closeMobileSidebars\(\)/, '手機抽屜要留著顯示結果');
  });

  test('藥丸有按下狀態，強調色底的字用 --bg-primary', () => {
    assert.match(APP_JS, /btn\.setAttribute\('aria-pressed', on \? 'true' : 'false'\)/);
    assert.match(CSS, /\.search-this-page-btn\.is-on \{[^}]*background: var\(--accent\);[^}]*color: var\(--bg-primary\);/);
  });
});

// ───────────── 真瀏覽器 ─────────────

function loadPlaywright() { try { return require('playwright'); } catch (_) { return null; } }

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
    child.once('error', (err) => { clearTimeout(timer); reject(err); });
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

/** 兩部經都有「須菩提」；甲經裡有 3 處，散在前、中、後段。回傳甲經各處的行號。 */
function writeVault(dir) {
  fs.mkdirSync(path.join(dir, '經'), { recursive: true });
  const L = ['---', 'title: "甲經"', '---', '# 甲經', ''];
  const hits = [];
  for (let i = 1; i <= 120; i++) {
    if (i === 3 || i === 60 || i === 115) { L.push(`第${i}段：佛告須菩提，如是如是。`); hits.push(L.length); }
    else L.push(`第${i}段：如是我聞，一時佛在舍衛國祇樹給孤獨園。`);
    L.push('');
  }
  fs.writeFileSync(path.join(dir, '經', '甲經.md'), L.join('\n') + '\n');
  fs.writeFileSync(path.join(dir, '經', '乙經.md'), '---\ntitle: "乙經"\n---\n# 乙經\n\n須菩提白佛言。\n\n須菩提言。\n');
  return hits;
}

describe('只搜本頁：瀏覽器實測', () => {
  const pw = loadPlaywright();
  const skip = !pw ? '未安裝 playwright' : false;
  let child = null, port = 0, tmp = '', browser = null, hits = [];
  const FILE = '經/甲經.md';

  before(async () => {
    if (skip) return;
    try { browser = await pw.chromium.launch(); } catch (_) { browser = null; return; }
    tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'mdw-this-page-'));
    const mdRoot = path.join(tmp, 'vault');
    hits = writeVault(mdRoot);
    ({ child, port } = await startServer({
      MDW_DEPLOY_TARGET: 'win-app', PORT: '0', HOST: '127.0.0.1',
      MDW_USER_DATA: tmp, CONFIG_PATH: path.join(tmp, 'config.json'),
      LOG_DIR: path.join(tmp, 'logs'), INDEX_DIR: path.join(tmp, 'index'),
      MD_ROOT: mdRoot, DICTIONARY_PATH: path.join(tmp, 'dicts'), DICTIONARY_ENABLED: 'false',
      MDW_RENDER_POOL_SIZE: '1', MDW_INDEX_POOL_SIZE: '1'
    }));
  });

  after(async () => {
    if (browser) await browser.close().catch(() => {});
    await stopServer(child);
    if (tmp) { try { fs.rmSync(tmp, { recursive: true, force: true }); } catch (_) {} }
  });

  async function openReader(t, opts) {
    if (!browser) { t.skip('無法啟動 Chromium'); return null; }
    const ctx = await browser.newContext({ serviceWorkers: 'block', ...opts });
    const page = await ctx.newPage();
    await page.goto(`http://127.0.0.1:${port}/?file=${encodeURI(FILE)}`);
    await page.waitForSelector('#markdownBody .line-anchor', { state: 'attached', timeout: 15000 });
    await page.waitForTimeout(500);
    return { ctx, page };
  }

  const resultFiles = (page) => page.$$eval('#searchResults .search-result-item', els => els.map(e => e.dataset.file + '#' + e.dataset.line));

  test('桌機：藥丸開著時結果列在側欄、只含本頁；點結果跳到該行；關掉回全庫', { skip }, async (t) => {
    const h = await openReader(t, { viewport: { width: 1280, height: 800 } }); if (!h) return;
    const { page } = h;
    try {
      await page.evaluate(() => { const b = document.querySelector('.sidebar-tab[data-tab="search"]'); b && b.click(); });
      await page.fill('#globalSearchInput', '須菩提');
      await page.click('#searchThisPageBtn');
      await page.waitForSelector('#searchResults .search-result-item', { timeout: 15000 });
      assert.deepEqual(await resultFiles(page), hits.map(l => `${FILE}#${l}`));
      assert.equal(await page.getAttribute('#searchThisPageBtn', 'aria-pressed'), 'true');
      assert.equal(await page.inputValue('#searchFolderSelect'), '__CURRENT_FILE__');
      assert.match(await page.textContent('#searchResults .search-status'), /^本頁找到 3 個結果/);
      assert.equal(await page.isVisible('#pageSearchBar.visible'), false, '不再跳到頁內搜尋列');

      await page.click(`#searchResults .search-result-item[data-line="${hits[2]}"]`);
      await page.waitForTimeout(1500);
      const pos = await page.evaluate((line) => {
        const el = document.getElementById('L' + line);
        const c = document.getElementById('content').getBoundingClientRect();
        const r = el.getBoundingClientRect();
        return { top: r.top - c.top, h: c.height };
      }, hits[2]);
      assert.ok(pos.top >= 0 && pos.top < pos.h, `目標行應在畫面內（${Math.round(pos.top)} / ${pos.h}）`);
      // 點完仍是本頁範圍、結果清單還在
      assert.equal(await page.getAttribute('#searchThisPageBtn', 'aria-pressed'), 'true');
      assert.equal((await resultFiles(page)).length, 3);

      await page.click('#searchThisPageBtn');
      await page.waitForFunction(() => document.querySelectorAll('#searchResults .search-result-item').length === 5, null, { timeout: 15000 });
      assert.equal(await page.getAttribute('#searchThisPageBtn', 'aria-pressed'), 'false');
      assert.equal(await page.inputValue('#searchFolderSelect'), '');
    } finally { await h.ctx.close(); }
  });

  test('手機：點藥丸後抽屜不收起，結果列在抽屜裡', { skip }, async (t) => {
    const h = await openReader(t, { ...pw.devices['iPhone 13'] }); if (!h) return;
    const { page } = h;
    try {
      await page.click('#headerPageSearchBtn');
      await page.waitForSelector('#globalSearchInput', { state: 'visible' });
      await page.fill('#globalSearchInput', '須菩提');
      await page.tap('#searchThisPageBtn');
      await page.waitForSelector('#searchResults .search-result-item', { timeout: 15000 });
      assert.equal(await page.evaluate(() => document.getElementById('sidebar').classList.contains('collapsed')), false);
      assert.equal((await resultFiles(page)).length, 3);
    } finally { await h.ctx.close(); }
  });
});
