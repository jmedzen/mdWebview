/**
 * @file tests/test-tab-counts.test.js
 *
 * 2026-12-08 右側欄（本篇筆記／書籤／歷程／離線）與手機書籤抽屜分頁上的數字樣式統一：
 *   - 同一個 setTabCount()：0 不顯示，超過 99 顯示「99+」（完整數字放 title）。
 *     以前抽屜的書籤／歷程會顯示「0」，側欄不會。
 *   - 同一種外觀：小圓角膠囊，字色跟著分頁（平常／滑過／目前分頁）走。
 *   - 「離線」分頁不再是 inline-flex（數字會浮到右上角）。
 *
 * 靜態檢查一定跑；真瀏覽器（Playwright）只在本機裝得起來時跑，否則略過。
 */

const { test, describe, before, after } = require('node:test');
const assert = require('node:assert/strict');
const { spawn } = require('node:child_process');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { resolveTestMdRoot } = require('./helpers/md-root');

const ROOT_DIR = path.resolve(__dirname, '..');
const HTML = fs.readFileSync(path.join(ROOT_DIR, 'index.html'), 'utf8');
const APP_JS = fs.readFileSync(path.join(ROOT_DIR, 'app.js'), 'utf8');
const CSS = fs.readFileSync(path.join(ROOT_DIR, 'style.css'), 'utf8');

const COUNT_IDS = ['spCountNotes', 'spCountBookmarks', 'spCountRecent', 'spCountOffline',
  'libraryCountNotes', 'libraryCountBookmarks', 'libraryCountRecent', 'libraryCountOffline'];

describe('分頁數字：靜態檢查', () => {
  test('每個分頁數字都是 <small data-no-t2s>', () => {
    for (const id of COUNT_IDS) assert.match(HTML, new RegExp(`<small id="${id}" data-no-t2s></small>`), id);
  });

  test('數字一律經過 setTabCount（0 不顯示、超過 99 顯示 99+）', () => {
    assert.match(APP_JS, /function setTabCount\(id, n\)/);
    assert.match(APP_JS, /v \? \(v > 99 \? '99\+' : String\(v\)\) : ''/);
    for (const id of COUNT_IDS) {
      // 不再直接寫 textContent
      assert.doesNotMatch(APP_JS, new RegExp(`\\$\\('${id}'\\)\\.textContent\\s*=`), id);
    }
  });

  test('離線分頁和其他分頁一樣是 inline-block', () => {
    assert.match(CSS, /body\.tts-enabled \.tts-offline-tab \{ display: inline-block; \}/);
    assert.doesNotMatch(CSS, /\.tts-offline-tab \{ display: inline-flex; \}/);
  });

  test('數字膠囊字色跟著分頁走，空的不顯示', () => {
    const rule = CSS.slice(CSS.indexOf('.library-tab small {'), CSS.indexOf('}', CSS.indexOf('.library-tab small {')));
    assert.match(rule, /color: inherit;/);
    assert.match(rule, /currentColor/);
    assert.match(CSS, /\.library-tab small:empty \{ display: none; \}/);
  });
});

function loadPlaywright() { try { return require('playwright'); } catch (_) { return null; } }

function startServer(env, { timeoutMs = 60000 } = {}) {
  return new Promise((resolve, reject) => {
    const child = spawn(process.execPath, ['server.js'], { cwd: ROOT_DIR, env: { ...process.env, ...env }, stdio: ['ignore', 'pipe', 'pipe'] });
    let out = '';
    const timer = setTimeout(() => { child.kill('SIGKILL'); reject(new Error(`server did not become ready in time. Output:\n${out}`)); }, timeoutMs);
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

function firstMdFile(root) {
  const stack = [''];
  while (stack.length) {
    const rel = stack.shift();
    const entries = fs.readdirSync(path.join(root, rel), { withFileTypes: true }).sort((a, b) => a.name.localeCompare(b.name));
    for (const e of entries) {
      if (e.name.startsWith('.')) continue;
      const r = rel ? `${rel}/${e.name}` : e.name;
      if (e.isFile() && e.name.endsWith('.md')) return r;
      if (e.isDirectory()) stack.push(r);
    }
  }
  return null;
}

describe('分頁數字：瀏覽器實測', () => {
  const pw = loadPlaywright();
  const mdRoot = resolveTestMdRoot();
  const FILE = fs.existsSync(mdRoot) ? firstMdFile(mdRoot) : null;
  const skip = !pw ? '未安裝 playwright' : (!FILE ? 'md/ 沒有 .md（先跑 tests/fixtures/make-test-corpus.js）' : false);

  let child = null;
  let port = 0;
  let userData = '';
  let browser = null;

  before(async () => {
    if (skip) return;
    try { browser = await pw.chromium.launch(); } catch (_) { browser = null; return; }
    userData = fs.mkdtempSync(path.join(os.tmpdir(), 'mdw-tab-counts-'));
    const started = await startServer({
      MDW_DEPLOY_TARGET: 'win-app', PORT: '0', HOST: '127.0.0.1', MDW_USER_DATA: userData,
      CONFIG_PATH: path.join(userData, 'config.json'), LOG_DIR: path.join(userData, 'logs'), MD_ROOT: mdRoot,
      DICTIONARY_PATH: path.join(ROOT_DIR, 'dicts'), MDW_RENDER_POOL_SIZE: '2', MDW_INDEX_POOL_SIZE: '2'
    });
    child = started.child;
    port = started.port;
  });

  after(async () => {
    if (browser) await browser.close().catch(() => {});
    await stopServer(child);
    if (userData) { try { fs.rmSync(userData, { recursive: true, force: true }); } catch (_) {} }
  });

  // 120 個書籤、0 筆歷程（不開經文，免得自己加一筆）、2 個離線
  const seed = async (ctx) => {
    const now = Date.now();
    const bm = Array.from({ length: 120 }, (_, i) => ({ filePath: `x/書${i}.md`, fileName: `書籤${i}`, ts: now - i }));
    const off = { 'v|a.md': { path: 'a.md', voiceId: 'v', title: 'A', ts: now }, 'v|b.md': { path: 'b.md', voiceId: 'v', title: 'B', ts: now } };
    await ctx.addInitScript(([bm, off]) => {
      if (sessionStorage.getItem('seeded')) return;
      sessionStorage.setItem('seeded', '1');
      localStorage.setItem('mdWebview-user-bookmarks', JSON.stringify(bm));
      localStorage.setItem('mdWebview-user-recentfiles', '[]');
      localStorage.setItem('mdWebview-tts-offline', JSON.stringify(off));
    }, [bm, off]);
  };

  const pills = (page, scope) => page.$$eval(`${scope} .library-tab small`, els => els.filter(e => e.getClientRects().length).map(e => {
    const s = getComputedStyle(e);
    const t = e.closest('.library-tab');
    return { id: e.id, text: e.textContent, title: e.title, h: Math.round(e.getBoundingClientRect().height), fs: s.fontSize, fw: s.fontWeight,
      dy: Math.round((e.getBoundingClientRect().top + e.getBoundingClientRect().bottom) / 2 - (t.getBoundingClientRect().top + t.getBoundingClientRect().bottom) / 2),
      same: s.color === getComputedStyle(t).color };
  }));

  const check = (list, ids) => {
    const byId = Object.fromEntries(list.map(p => [p.id, p]));
    assert.equal(byId[ids.bm].text, '99+');
    assert.equal(byId[ids.bm].title, '120');
    assert.equal(byId[ids.off].text, '2');
    assert.equal(byId[ids.recent], undefined, '0 筆不顯示');
    // 同一種外觀、同一條垂直中線、字色跟著分頁
    const ref = list[0];
    for (const p of list) {
      assert.equal(p.fs, ref.fs, p.id);
      assert.equal(p.fw, ref.fw, p.id);
      assert.equal(p.h, ref.h, p.id);
      assert.ok(Math.abs(p.dy - ref.dy) <= 1, `${p.id} 垂直位置 ${p.dy} vs ${ref.dy}`);
      assert.ok(p.same, `${p.id} 字色要跟分頁一樣`);
    }
  };

  test('桌機側欄：99+、0 不顯示、四個分頁數字同一樣式', { skip }, async (t) => {
    if (!browser) { t.skip('無法啟動 Chromium'); return; }
    const ctx = await browser.newContext({ viewport: { width: 1280, height: 800 }, serviceWorkers: 'block' });
    await seed(ctx);
    const page = await ctx.newPage();
    try {
      await page.goto(`http://127.0.0.1:${port}/`, { waitUntil: 'networkidle' });
      await page.evaluate(() => document.body.classList.add('tts-enabled'));
      await page.click('#notesPanelBtn');
      await page.click('#spTabBookmarks');
      await page.waitForTimeout(200);
      check(await pills(page, '#notesPanel'), { bm: 'spCountBookmarks', recent: 'spCountRecent', off: 'spCountOffline' });
      // 預設寬度 340px：關閉鈕還在側欄裡看得到
      const closeOk = await page.$eval('#notesPanel .np-close', el => { const r = el.getBoundingClientRect(); const p = el.closest('#notesPanel').getBoundingClientRect(); return r.width > 0 && r.right <= p.right + 0.5; });
      assert.ok(closeOk);
    } finally { await ctx.close(); }
  });

  test('手機抽屜：同一套規則（以前會顯示「0」）', { skip }, async (t) => {
    if (!browser) { t.skip('無法啟動 Chromium'); return; }
    const ctx = await browser.newContext({ viewport: { width: 375, height: 740 }, hasTouch: true, isMobile: true, serviceWorkers: 'block' });
    await seed(ctx);
    const page = await ctx.newPage();
    try {
      await page.goto(`http://127.0.0.1:${port}/`, { waitUntil: 'networkidle' });
      await page.evaluate(() => document.body.classList.add('tts-enabled'));
      await page.tap('#userMenuBtn');
      await page.tap('#userMenuLibraryBtn');
      await page.waitForSelector('#libraryDrawer.open');
      await page.waitForTimeout(300);
      assert.equal(await page.textContent('#libraryCountRecent'), '');
      check(await pills(page, '#libraryDrawer'), { bm: 'libraryCountBookmarks', recent: 'libraryCountRecent', off: 'libraryCountOffline' });
    } finally { await ctx.close(); }
  });
});
