/**
 * @file tests/test-search-input-clear.test.js
 *
 * 側欄全文搜尋框的 ✕ 清除鈕（2026-12-13 使用者要求；search-input-clear.js）：
 * 框內有字才出現；點下去清空搜尋字、側欄回到起始畫面、游標留在搜尋框。
 * 程式直接改 value（點熱門搜尋詞等）也要跟著出現，所以顯示與否交給 CSS :placeholder-shown。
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
const HTML = fs.readFileSync(path.join(ROOT_DIR, 'index.html'), 'utf8');
const CSS = fs.readFileSync(path.join(ROOT_DIR, 'style.css'), 'utf8');
const JS = fs.readFileSync(path.join(ROOT_DIR, 'search-input-clear.js'), 'utf8');

describe('搜尋框清除鈕：結構', () => {
  test('✕ 跟搜尋框在同一個 .search-input-field 裡，有 aria-label，不是送出鈕', () => {
    const m = HTML.match(/<div class="search-input-field">([\s\S]*?)<\/div>/);
    assert.ok(m, 'index.html 要有 .search-input-field');
    assert.match(m[1], /id="globalSearchInput"/);
    assert.match(m[1], /<button type="button" id="globalSearchClear" class="sidebar-filter-clear search-input-clear"[^>]*aria-label="清除搜尋文字"/);
    assert.ok(HTML.indexOf('id="globalSearchBtn"') > HTML.indexOf('id="globalSearchClear"'), '搜尋鈕留在框外右邊');
  });

  test('框內沒字時隱藏（CSS :placeholder-shown），觸控時放大', () => {
    assert.match(CSS, /\.search-input-field \.search-input:placeholder-shown ~ \.search-input-clear \{ display: none; \}/);
    assert.match(CSS, /@media \(pointer: coarse\) \{\s*\.search-input-field \.search-input \{ padding-right: 44px; \}\s*\.search-input-field \.search-input-clear \{[^}]*width: 40px; height: 40px;/);
  });

  test('點下去清空、送 input 事件（側欄回到起始畫面）、游標回搜尋框', () => {
    assert.match(JS, /input\.value = '';\s*input\.dispatchEvent\(new Event\('input', \{ bubbles: true \}\)\);\s*input\.focus\(\);/);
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

function writeVault(dir) {
  fs.mkdirSync(path.join(dir, '經'), { recursive: true });
  fs.writeFileSync(path.join(dir, '經', '甲經.md'), '---\ntitle: "甲經"\n---\n# 甲經\n\n佛告須菩提，如是如是。\n');
  fs.writeFileSync(path.join(dir, '經', '乙經.md'), '---\ntitle: "乙經"\n---\n# 乙經\n\n須菩提白佛言。\n');
}

describe('搜尋框清除鈕：瀏覽器實測', () => {
  const pw = loadPlaywright();
  const skip = !pw ? '未安裝 playwright' : false;
  let child = null, port = 0, tmp = '', browser = null;

  before(async () => {
    if (skip) return;
    try { browser = await pw.chromium.launch(); } catch (_) { browser = null; return; }
    tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'mdw-search-clear-'));
    const mdRoot = path.join(tmp, 'vault');
    writeVault(mdRoot);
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

  test('桌機：有字才出現，點下去清空、回起始畫面、游標在框內', { skip }, async (t) => {
    if (!browser) { t.skip('無法啟動 Chromium'); return; }
    const ctx = await browser.newContext({ serviceWorkers: 'block', viewport: { width: 1280, height: 800 } });
    const page = await ctx.newPage();
    try {
      await page.goto(`http://127.0.0.1:${port}/?file=${encodeURI('經/甲經.md')}`);
      await page.waitForSelector('#markdownBody .line-anchor', { state: 'attached', timeout: 15000 });
      await page.evaluate(() => { const b = document.querySelector('.sidebar-tab[data-tab="search"]'); b && b.click(); });
      await page.waitForSelector('#globalSearchInput', { state: 'visible' });
      assert.equal(await page.isVisible('#globalSearchClear'), false, '空的時候不顯示');
      await page.fill('#globalSearchInput', '須菩提');
      assert.equal(await page.isVisible('#globalSearchClear'), true, '有字就顯示');
      // ✕ 在框內右側，不蓋到搜尋鈕
      const box = await page.evaluate(() => {
        const r = (id) => document.getElementById(id).getBoundingClientRect();
        return { inp: r('globalSearchInput').toJSON(), x: r('globalSearchClear').toJSON(), go: r('globalSearchBtn').toJSON() };
      });
      assert.ok(box.x.right <= box.inp.right && box.x.left > box.inp.left + box.inp.width / 2, '✕ 在框內右半');
      assert.ok(box.x.right <= box.go.left, '✕ 不蓋到搜尋鈕');

      // 程式直接改 value 也要跟著（熱門搜尋詞、網址帶入）
      await page.evaluate(() => { document.getElementById('globalSearchInput').value = ''; });
      assert.equal(await page.isVisible('#globalSearchClear'), false);
      await page.evaluate(() => { document.getElementById('globalSearchInput').value = '如是'; });
      assert.equal(await page.isVisible('#globalSearchClear'), true);

      await page.click('#globalSearchClear');
      assert.equal(await page.inputValue('#globalSearchInput'), '');
      assert.equal(await page.isVisible('#globalSearchClear'), false);
      assert.equal(await page.evaluate(() => document.activeElement && document.activeElement.id), 'globalSearchInput');
    } finally { await ctx.close(); }
  });

  test('手機：抽屜裡的 ✕ 觸控大小 40×40，點下去清空', { skip }, async (t) => {
    if (!browser) { t.skip('無法啟動 Chromium'); return; }
    const ctx = await browser.newContext({ serviceWorkers: 'block', ...pw.devices['iPhone 13'] });
    const page = await ctx.newPage();
    try {
      await page.goto(`http://127.0.0.1:${port}/?file=${encodeURI('經/甲經.md')}`);
      await page.waitForSelector('#markdownBody .line-anchor', { state: 'attached', timeout: 15000 });
      await page.click('#headerPageSearchBtn');
      await page.waitForSelector('#globalSearchInput', { state: 'visible' });
      await page.fill('#globalSearchInput', '須菩提');
      const sz = await page.evaluate(() => { const r = document.getElementById('globalSearchClear').getBoundingClientRect(); return [r.width, r.height]; });
      assert.deepEqual(sz.map(Math.round), [40, 40]);
      await page.tap('#globalSearchClear');
      assert.equal(await page.inputValue('#globalSearchInput'), '');
    } finally { await ctx.close(); }
  });
});
