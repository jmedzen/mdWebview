/**
 * @file tests/test-search-results-page.test.js
 *
 * 全文搜尋結果頁（主閱讀區，2026-12-06 使用者選 A「經卷式」，app.js §8b）：
 * 側欄搜尋按 Enter → 主畫面依經分組列出結果（每部先 3 處、手機 2 處）、資料夾篩選、
 * 側欄變結果目錄；點一處開經文並在頁頂顯示「第 N／M 處」，↑↓ 逐處跳、「回結果」與返回鍵回到結果頁（不重搜、位置保留）。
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
const HTML = fs.readFileSync(path.join(ROOT_DIR, 'index.html'), 'utf8');

describe('結果頁：結構', () => {
  test('index.html 有結果頁容器與導覽條', () => {
    assert.match(HTML, /<div class="search-view" id="searchView" hidden><\/div>/);
    assert.match(HTML, /<div class="srp-nav" id="srpNav"[^>]*hidden><\/div>/);
  });
  test('goHome 與 openFile 都會收起結果頁', () => {
    const g = APP_JS.slice(APP_JS.indexOf('function goHome('), APP_JS.indexOf('function goHome(') + 2500);
    assert.match(g, /closeSearchView\(\);\s*srpHideNav\(\);/);
    const o = APP_JS.slice(APP_JS.indexOf('async function openFile('), APP_JS.indexOf('async function openFile(') + 400);
    assert.match(o, /if \(!srp\.navOpening\) \{ srp\.nav = null; srpHideNav\(\); \}/);
  });
  test('「只搜本頁」永遠不開結果頁', () => {
    assert.match(APP_JS, /const toPage = scopeVal !== '__CURRENT_FILE__' && /);
  });
  test('強調色底的篩選鈕字用 --bg-primary', () => {
    assert.match(CSS, /\.srp-chip\.on \{[^}]*background: var\(--accent\);[^}]*color: var\(--bg-primary\);/);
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

/**
 * 三個資料夾：
 *   甲部/經一.md：「須菩提」5 處（第 3／6／9／12／15 段）
 *   甲部/經二.md：1 處
 *   乙部/經三.md：2 處
 */
function writeVault(dir) {
  fs.mkdirSync(path.join(dir, '甲部'), { recursive: true });
  fs.mkdirSync(path.join(dir, '乙部'), { recursive: true });
  const L = ['---', 'title: "經一"', '---', '# 經一', ''];
  const hits = [];
  for (let i = 1; i <= 160; i++) {
    if ([3, 6, 9, 12, 150].includes(i)) { L.push(`第${i}段：佛告須菩提，如是如是。`); hits.push(L.length); }
    else L.push(`第${i}段：如是我聞，一時佛在舍衛國祇樹給孤獨園，與大比丘眾千二百五十人俱。`);
    L.push('');
  }
  fs.writeFileSync(path.join(dir, '甲部', '經一.md'), L.join('\n') + '\n');
  fs.writeFileSync(path.join(dir, '甲部', '經二.md'), '---\ntitle: "經二"\n---\n# 經二\n\n須菩提白佛言。\n');
  fs.writeFileSync(path.join(dir, '乙部', '經三.md'), '---\ntitle: "經三"\n---\n# 經三\n\n須菩提言。\n\n長老須菩提。\n');
  return hits;
}

describe('結果頁：瀏覽器實測', () => {
  const pw = loadPlaywright();
  const skip = !pw ? '未安裝 playwright' : false;
  let child = null, port = 0, tmp = '', browser = null, hits = [];

  before(async () => {
    if (skip) return;
    try { browser = await pw.chromium.launch(); } catch (_) { browser = null; return; }
    tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'mdw-srp-'));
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

  async function open(t, opts, url = '/') {
    if (!browser) { t.skip('無法啟動 Chromium'); return null; }
    const ctx = await browser.newContext({ serviceWorkers: 'block', ...opts });
    const page = await ctx.newPage();
    const errors = [];
    page.on('pageerror', e => errors.push(e.message));
    await page.goto(`http://127.0.0.1:${port}${url}`);
    // 經目只先畫第一層（file-tree.js 延遲展開），等任何一列出現即可
    await page.waitForFunction(() => document.querySelectorAll('#fileTree .tree-item-row').length > 0 || document.querySelector('#searchView:not([hidden]) .srp-group'), null, { timeout: 20000 });
    return { ctx, page, errors };
  }

  const groupInfo = (page) => page.$$eval('#srpList .srp-group', els => els.map(g => ({
    file: g.dataset.file, hits: g.querySelectorAll('.srp-hit').length, count: g.querySelector('.srp-gc').textContent,
  })));

  test('桌機：Enter 打開結果頁、分組、展開、篩選、開經逐處跳、回結果', { skip }, async (t) => {
    const h = await open(t, { viewport: { width: 1280, height: 860 } }); if (!h) return;
    const { page } = h;
    try {
      await page.evaluate(() => { const b = document.querySelector('.sidebar-tab[data-tab="search"]'); b && b.click(); });
      await page.fill('#globalSearchInput', '須菩提');
      await page.press('#globalSearchInput', 'Enter');
      await page.waitForSelector('#searchView:not([hidden]) .srp-group', { timeout: 15000 });
      assert.match(page.url(), /\?search=/);
      const groups = await groupInfo(page);
      assert.equal(groups.length, 3);
      const g1 = groups.find(g => g.file === '甲部/經一.md');
      assert.equal(g1.hits, 3, '每部先列 3 處');
      assert.equal(g1.count, '5 處');
      assert.match(await page.textContent('#srpStat'), /8 處 · 3 部/);
      // 側欄是結果目錄
      assert.equal(await page.$$eval('#searchResults .srp-toc-item', els => els.length), 3);
      assert.equal(await page.$$eval('#searchResults .search-result-item', els => els.length), 0);
      // 資料夾篩選：乙部
      const chips = await page.$$eval('.srp-chip', els => els.map(e => e.textContent.trim()));
      assert.deepEqual(chips, ['全部', '甲部6', '乙部2']);
      await page.click('.srp-chip[data-srp-folder="乙部"]');
      await page.waitForFunction(() => document.querySelectorAll('#srpList .srp-group').length === 1, null, { timeout: 15000 });
      assert.equal(await page.inputValue('#searchFolderSelect'), '乙部');
      await page.click('.srp-chip[data-srp-folder=""]');
      await page.waitForFunction(() => document.querySelectorAll('#srpList .srp-group').length === 3, null, { timeout: 15000 });

      // 展開其餘 2 處
      await page.click('#srpList .srp-group[data-file="甲部/經一.md"] .srp-expand');
      assert.equal(await page.$$eval('#srpList .srp-group[data-file="甲部/經一.md"] .srp-hit', els => els.length), 5);
      // 打開經一第 2 處 → 經文到那一行，頁頂「第 2／5 處」
      await page.click(`#srpList .srp-hit[data-file="甲部/經一.md"][data-line="${hits[1]}"]`);
      await page.waitForSelector('#srpNav:not([hidden])', { timeout: 15000 });
      assert.equal(await page.isHidden('#searchView'), true);
      assert.match(await page.textContent('#srpNav .srp-nav-pos'), /第 2／5 處/);
      // 下一處 ×3 → 第 5 處（第 150 段，遠在下方）
      for (let i = 0; i < 3; i++) { await page.click('#srpNav [data-srp-nav="1"]'); await page.waitForTimeout(500); }
      await page.waitForTimeout(1200);
      assert.match(await page.textContent('#srpNav .srp-nav-pos'), /第 5／5 處/);
      const pos = await page.evaluate((line) => {
        const el = document.getElementById('L' + line);
        const c = document.getElementById('content').getBoundingClientRect();
        return el ? el.getBoundingClientRect().top - c.top : -1;
      }, hits[4]);
      assert.ok(pos >= 0 && pos < 860, `第 5 處應在畫面內（${Math.round(pos)}）`);
      assert.equal(await page.isDisabled('#srpNav [data-srp-nav="1"]'), true);

      // 回結果：不重搜、還是展開狀態
      let refetched = false;
      page.on('request', r => { if (r.url().includes('/api/search?')) refetched = true; });
      await page.click('#srpNav [data-srp-back]');
      await page.waitForSelector('#searchView:not([hidden]) .srp-group');
      assert.equal(refetched, false, '回結果不應重新搜尋');
      assert.equal(await page.$$eval('#srpList .srp-group[data-file="甲部/經一.md"] .srp-hit', els => els.length), 5);
      assert.equal(await page.isHidden('#srpNav'), true);

      // 從結果頁開經再按返回鍵 → 回結果頁
      await page.click('#srpList .srp-group[data-file="乙部/經三.md"] .srp-hit');
      await page.waitForSelector('#srpNav:not([hidden])');
      await page.goBack();
      await page.waitForSelector('#searchView:not([hidden]) .srp-group', { timeout: 15000 });
      assert.equal(refetched, false, '返回鍵回結果頁不應重新搜尋');

      // 鍵盤：↓ 移到下一處、Esc 回剛才讀的經
      await page.focus('#srpList .srp-hit');
      await page.keyboard.press('ArrowDown');
      assert.equal(await page.evaluate(() => [...document.querySelectorAll('#srpList .srp-hit')].indexOf(document.activeElement)), 1);
      await page.keyboard.press('Escape');
      await page.waitForFunction(() => document.getElementById('searchView').hidden, null, { timeout: 15000 });
      assert.deepEqual(h.errors.filter(m => !/serviceWorker/.test(m)), []);
    } finally { await h.ctx.close(); }
  });

  test('側欄「在主畫面看全部結果」與「只搜本頁」', { skip }, async (t) => {
    const h = await open(t, { viewport: { width: 1280, height: 860 } }, '/?file=' + encodeURI('甲部/經一.md')); if (!h) return;
    const { page } = h;
    try {
      await page.waitForSelector('#markdownBody .line-anchor', { state: 'attached', timeout: 15000 });
      await page.evaluate(() => { const b = document.querySelector('.sidebar-tab[data-tab="search"]'); b && b.click(); });
      await page.fill('#globalSearchInput', '須菩提');
      await page.click('#searchThisPageBtn');
      await page.waitForSelector('#searchResults .search-result-item', { timeout: 15000 });
      assert.equal(await page.isHidden('#searchView'), true, '只搜本頁不開結果頁');
      assert.equal(await page.$$eval('#searchResults [data-srp-open]', els => els.length), 0);
      await page.click('#searchThisPageBtn');
      await page.waitForSelector('#searchResults [data-srp-open]', { timeout: 15000 });
      await page.click('#searchResults [data-srp-open]');
      await page.waitForSelector('#searchView:not([hidden]) .srp-group');
      // Esc 回剛才讀的經
      await page.focus('#srpTitle');
      await page.keyboard.press('Escape');
      await page.waitForSelector('#markdownBody .line-anchor', { state: 'attached', timeout: 15000 });
      assert.match(page.url(), /file=/);
    } finally { await h.ctx.close(); }
  });

  test('手機：網址 ?search= 直接顯示結果頁，每部 2 處，抽屜不打開', { skip }, async (t) => {
    const h = await open(t, { ...pw.devices['iPhone 13'] }, '/?search=' + encodeURIComponent('須菩提')); if (!h) return;
    const { page } = h;
    try {
      await page.waitForSelector('#searchView:not([hidden]) .srp-group', { timeout: 15000 });
      const g1 = (await groupInfo(page)).find(g => g.file === '甲部/經一.md');
      assert.equal(g1.hits, 2);
      assert.equal(await page.evaluate(() => document.getElementById('sidebar').classList.contains('collapsed')), true);
      const sw = await page.evaluate(() => document.documentElement.scrollWidth);
      assert.ok(sw <= 390, `不應橫向溢出（${sw}）`);
    } finally { await h.ctx.close(); }
  });
});
