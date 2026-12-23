/**
 * @file tests/test-search-load-more.test.js
 *
 * 全文搜尋「載入更多」與側欄搜尋面板重新排版（2026-12-07 使用者要求）：
 * - /api/search 分頁：start＝從第幾個候選檔接著掃，回傳 nextStart（沒有更多是 null）；
 *   結果在「檔」的邊界切齊，各頁不重複、合起來就是全部；每經超過 250 處的列在 truncatedFiles。
 * - 結果頁：頁頂提示「已列出前 N 處，還有更多」，頁底「載入更多」接著列下一批；
 *   被每經上限截掉的經標「250+ 處」，可按「載入本經全部」就地換上全部各處。
 * - 側欄結果目錄「還有更多」旁也有「載入更多」鈕（2026-12-13 使用者要求），不用捲到頁底。
 * - 側欄：標題列只留比對方式；範圍選單與「只搜本頁」同一列；排序、全部收合移到結果狀態列。
 */
const { test, describe, before, after } = require('node:test');
const assert = require('node:assert/strict');
const { spawn } = require('node:child_process');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const ROOT_DIR = path.resolve(__dirname, '..');
const HTML = fs.readFileSync(path.join(ROOT_DIR, 'index.html'), 'utf8');

describe('側欄結構', () => {
  const panel = HTML.slice(HTML.indexOf('id="panelSearch"'), HTML.indexOf('id="searchResults"'));
  const header = panel.slice(panel.indexOf('class="panel-header"'), panel.indexOf('search-input-wrapper'));
  test('標題列只留比對方式（排序、全部收合不在標題列）', () => {
    assert.match(header, /id="searchModeBtn"/);
    assert.ok(!/searchSortBtn|searchCollapseAllBtn/.test(header));
  });
  test('搜尋框在範圍選單上面；範圍選單與「只搜本頁」同一列；保留搜尋鈕', () => {
    assert.ok(panel.indexOf('globalSearchInput') < panel.indexOf('searchFolderSelect'));
    const row = panel.slice(panel.indexOf('class="search-scope-row"'), panel.indexOf('id="searchListTools"'));
    assert.match(row, /id="searchFolderSelect"/);
    assert.match(row, /id="searchThisPageBtn"/);
    assert.match(panel, /id="globalSearchBtn"/);
  });
  test('排序與全部收合放在 #searchListTools', () => {
    const tools = panel.slice(panel.indexOf('id="searchListTools"'));
    assert.match(tools, /id="searchSortBtn"/);
    assert.match(tools, /id="searchCollapseAllBtn"/);
  });
});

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

const P = '如是我聞，一時佛在舍衛國祇樹給孤獨園。';
// 220 部經各 8 處（1,760 處，超過一頁 1,500）＋一部 300 處（超過每經 250）
function writeVault(dir) {
  const put = (rel, body) => { fs.mkdirSync(path.dirname(path.join(dir, rel)), { recursive: true }); fs.writeFileSync(path.join(dir, rel), body); };
  for (let i = 1; i <= 220; i++) put(`${i <= 110 ? '甲部' : '乙部'}/第${String(i).padStart(3, '0')}經.md`, `# 第${i}經\n\n` + Array.from({ length: 8 }, (_, k) => `${P}須菩提${k}。\n`).join('\n'));
  put('甲部/大經.md', '# 大經\n\n' + Array.from({ length: 300 }, (_, k) => `${P}須菩提${k}。\n`).join('\n'));
}

describe('載入更多', () => {
  let child = null, port = 0, tmp = '', browser = null;
  const pw = loadPlaywright();

  before(async () => {
    tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'mdw-loadmore-'));
    const mdRoot = path.join(tmp, 'vault');
    writeVault(mdRoot);
    ({ child, port } = await startServer({
      MDW_DEPLOY_TARGET: 'win-app', PORT: '0', HOST: '127.0.0.1',
      MDW_USER_DATA: tmp, CONFIG_PATH: path.join(tmp, 'config.json'),
      LOG_DIR: path.join(tmp, 'logs'), INDEX_DIR: path.join(tmp, 'index'),
      MD_ROOT: mdRoot, DICTIONARY_PATH: path.join(tmp, 'dicts'), DICTIONARY_ENABLED: 'false',
      MDW_RENDER_POOL_SIZE: '1', MDW_INDEX_POOL_SIZE: '2'
    }));
    if (pw) { try { browser = await pw.chromium.launch(); } catch (_) { browser = null; } }
  });

  after(async () => {
    if (browser) await browser.close().catch(() => {});
    await stopServer(child);
    if (tmp) { try { fs.rmSync(tmp, { recursive: true, force: true }); } catch (_) {} }
  });

  const api = async (qs) => (await fetch(`http://127.0.0.1:${port}/api/search?q=${encodeURIComponent('須菩提')}&mode=loose&${qs || ''}`)).json();

  test('API：分頁在檔案邊界切齊、不重複，合起來就是全部；每經截斷有列出', async () => {
    let start = 0, pages = 0;
    const seen = new Set();
    let total = 0;
    const truncated = new Set();
    while (start !== null && pages < 10) {
      const j = await api(`start=${start}`);
      pages++;
      assert.equal(j.start, start);
      const files = new Set(j.results.map(r => r.file));
      for (const f of files) { assert.ok(!seen.has(f), `檔案重複出現在兩頁：${f}`); seen.add(f); }
      total += j.results.length;
      for (const f of j.truncatedFiles) truncated.add(f);
      if (j.nextStart !== null) { assert.equal(j.capped, true); assert.ok(j.results.length >= 1500); }
      else assert.equal(j.capped, false);
      start = j.nextStart;
    }
    assert.ok(pages >= 2, '超過 1,500 處應該分成兩頁以上');
    assert.equal(seen.size, 221);
    assert.equal(total, 220 * 8 + 250);
    assert.deepEqual(Array.from(truncated), ['甲部/大經.md']);
  });

  test('API：單檔搜尋可要長上下文（ctx=1），列出全部 300 處', async () => {
    const j = await api(`folder=${encodeURIComponent('甲部/大經.md')}&ctx=1`);
    assert.equal(j.results.length, 300);
    assert.equal(j.capped, false);
    assert.equal(j.nextStart, null);
    assert.ok(typeof j.results[0].ctx === 'string' && j.results[0].ctx.length > 0);
  });

  test('結果頁：提示文字、載入更多、載入本經全部', async (t) => {
    if (!browser) { t.skip('無法啟動 Chromium'); return; }
    const ctx = await browser.newContext({ serviceWorkers: 'block', viewport: { width: 1280, height: 800 } });
    const page = await ctx.newPage();
    const errors = [];
    page.on('pageerror', e => { if (!/serviceWorker|sandboxed/.test(e.message)) errors.push(e.message); });
    try {
      await page.goto(`http://127.0.0.1:${port}/?search=${encodeURIComponent('須菩提')}`);
      await page.waitForSelector('#searchView:not([hidden]) .srp-group', { timeout: 20000 });
      assert.match(await page.textContent('.srp-cap'), /^已列出前 [\d,]+ 處，還有更多/);
      assert.match(await page.textContent('#srpStat'), /\+ 處/);
      const big = '#srpList .srp-group[data-file="甲部/大經.md"]';
      // 捲到底，出現「載入更多」
      for (let i = 0; i < 40 && !(await page.$('#srpMore [data-srp-load-more]')); i++) {
        await page.evaluate(() => { const c = document.getElementById('content'); c.scrollTop = c.scrollHeight; });
        await page.waitForTimeout(150);
      }
      // 每經截斷：250+ 處
      assert.match(await page.textContent(`${big} .srp-gc`), /^250\+ 處$/);
      assert.match(await page.textContent('#srpMore'), /已列出前 [\d,]+ 處（[\d,]+ 部），還有更多/);
      const before = await page.evaluate(() => document.querySelectorAll('#srpList .srp-group').length);
      await page.click('#srpMore [data-srp-load-more]');
      await page.waitForFunction(() => !document.querySelector('.srp-cap'), null, { timeout: 20000 });
      assert.match(await page.textContent('#srpStat'), /2,010 處 · 221 部/);
      const afterN = await page.evaluate(() => document.querySelectorAll('#srpList .srp-group').length);
      assert.ok(afterN > before, '載入更多後多出新的經');
      // 載入本經全部
      await page.click(`${big} [data-srp-expand]`);
      await page.click(`${big} [data-srp-file-all]`);
      await page.waitForFunction((sel) => /^300 處$/.test((document.querySelector(sel + ' .srp-gc') || {}).textContent || ''), big, { timeout: 20000 });
      assert.equal(await page.$(`${big} .srp-cut`), null);
      assert.equal(await page.$$eval(`${big} .srp-hit`, els => els.length), 300);
      assert.deepEqual(errors, []);
    } finally { await ctx.close(); }
  });

  // 2026-12-23 性能審計第 5 項：第一次回應只有前 30 部經帶長上下文，往下捲時一批一批補
  test('長上下文：只有前 30 部隨結果送來，捲到後面與第二頁時自動補上', async (t) => {
    const first = await api('ctx=1');
    const withCtx = new Set(first.results.filter(r => r.ctx !== undefined).map(r => r.file));
    assert.equal(withCtx.size, 30);
    const part = await api('ctx=1&ctxfrom=30&ctxn=5');
    assert.deepEqual(Object.keys(part), ['ctx']);
    assert.deepEqual(Object.keys(part.ctx), Array.from(new Set(first.results.map(r => r.file))).slice(30, 35));

    if (!browser) { t.skip('無法啟動 Chromium'); return; }
    const ctx = await browser.newContext({ serviceWorkers: 'block', viewport: { width: 1280, height: 800 } });
    const page = await ctx.newPage();
    const asked = [];
    page.on('request', r => { const u = new URL(r.url()).searchParams; if (u.has('ctxfrom')) asked.push([Number(u.get('start') || 0), Number(u.get('ctxfrom'))]); });
    try {
      await page.goto(`http://127.0.0.1:${port}/?search=${encodeURIComponent('須菩提')}`);
      await page.waitForSelector('#searchView:not([hidden]) .srp-group', { timeout: 20000 });
      const toEnd = async () => {
        for (let i = 0; i < 40 && !(await page.$('#srpMore [data-srp-load-more]')) && await page.$('#srpMore'); i++) {
          await page.evaluate(() => { const c = document.getElementById('content'); c.scrollTop = c.scrollHeight; });
          await page.waitForTimeout(100);
        }
      };
      // 每部經第一處都帶前後文：短片段只有這一行，長上下文會帶到隔行
      const short = () => page.$$eval('#srpList .srp-group:not([data-file="甲部/大經.md"])', els => els.filter(el => el.querySelector('.srp-tx').textContent.split('須菩提').length < 3).length);
      await toEnd();
      await page.waitForFunction(() => document.querySelectorAll('#srpList .srp-group').length > 60, null, { timeout: 10000 });
      const settle = async () => { for (let i = 0; i < 50 && await short(); i++) await page.waitForTimeout(100); return short(); };
      assert.equal(await settle(), 0, '第一頁每部經都補上長上下文');
      assert.ok(asked.length >= 2 && asked.every(([s]) => s === 0), JSON.stringify(asked));
      assert.equal(new Set(asked.map(String)).size, asked.length, '同一批不重複要');
      await page.click('#srpMore [data-srp-load-more]');
      await page.waitForFunction(() => !document.querySelector('.srp-cap'), null, { timeout: 20000 });
      await page.evaluate(() => { const c = document.getElementById('content'); c.scrollTop = c.scrollHeight; });
      await page.waitForTimeout(300);
      assert.equal(await settle(), 0, '第二頁也補上');
      assert.ok(asked.some(([s]) => s > 0), JSON.stringify(asked));
    } finally { await ctx.close(); }
  });

  test('側欄結果目錄：「還有更多」旁有「載入更多」，按了接著列，列完鈕就消失', async (t) => {
    if (!browser) { t.skip('無法啟動 Chromium'); return; }
    const ctx = await browser.newContext({ serviceWorkers: 'block', viewport: { width: 1280, height: 800 } });
    const page = await ctx.newPage();
    const errors = [];
    page.on('pageerror', e => { if (!/serviceWorker|sandboxed/.test(e.message)) errors.push(e.message); });
    try {
      await page.goto(`http://127.0.0.1:${port}/?search=${encodeURIComponent('須菩提')}`);
      await page.waitForSelector('#searchView:not([hidden]) .srp-group', { timeout: 20000 });
      const st = '#searchResults .search-status';
      await page.waitForSelector(`${st} [data-srp-load-more]`, { timeout: 15000 });
      assert.match(await page.textContent(st), /還有更多\s*載入更多$/);
      await page.click(`${st} [data-srp-load-more]`);
      await page.waitForFunction(() => !document.querySelector('.srp-cap'), null, { timeout: 20000 });
      assert.match(await page.textContent('#srpStat'), /2,010 處 · 221 部/);
      assert.match(await page.textContent(st), /結果目錄：221 部、2,010 處$/);
      assert.equal(await page.$(`${st} [data-srp-load-more]`), null, '全部列出後不再有載入更多');
      assert.deepEqual(errors, []);
    } finally { await ctx.close(); }
  });

  test('側欄：只搜本頁時，範圍選單寫出經名；排序與全部收合在結果狀態列', async (t) => {
    if (!browser) { t.skip('無法啟動 Chromium'); return; }
    const ctx = await browser.newContext({ serviceWorkers: 'block', viewport: { width: 1280, height: 800 } });
    const page = await ctx.newPage();
    try {
      await page.goto(`http://127.0.0.1:${port}/?file=${encodeURIComponent('甲部/第001經.md')}`);
      await page.waitForSelector('#searchThisPageBtn:not([hidden])', { state: 'attached', timeout: 20000 });
      await page.evaluate(() => document.getElementById('sidebarTab-search').click());
      assert.ok(!(await page.isVisible('#searchSortBtn')), '還沒有結果時不顯示排序');
      await page.click('#searchThisPageBtn');
      assert.match(await page.$eval('#searchFolderSelect', s => s.options[s.selectedIndex].textContent), /本頁：第001經/);
      await page.fill('#globalSearchInput', '須菩提');
      await page.press('#globalSearchInput', 'Enter');
      await page.waitForSelector('#searchResults .search-status #searchSortBtn', { timeout: 15000 });
      assert.ok(await page.isVisible('#searchCollapseAllBtn'));
      // 同一列
      const [a, b] = await page.$$eval('#searchResults .search-status-t, #searchSortBtn', els => els.map(e => Math.round(e.getBoundingClientRect().top + e.getBoundingClientRect().height / 2)));
      assert.ok(Math.abs(a - b) < 6, `狀態文字與排序同一列（${a} / ${b}）`);
      await page.click('#searchSortBtn');
      assert.ok(await page.isVisible('#searchSortDropdown .sort-option[data-sort="file-asc"]'));
    } finally { await ctx.close(); }
  });
});
