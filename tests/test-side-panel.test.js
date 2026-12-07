/**
 * @file tests/test-side-panel.test.js
 *
 * 2026-12 右上角整合：
 *   - 專注模式從右上角移進使用者選單（Alt Z 也能進入）。
 *   - 本篇筆記、書籤、歷程同一個右側欄、同一顆按鈕（三個分頁）；辭典仍是獨立按鈕，和側欄共用位置。
 *   - 寬螢幕的選單不再列「書籤與歷程」；手機（≤768）選單照舊打開書籤抽屜，
 *     抽屜第一個分頁是本篇筆記（2026-12-06），內容由右側欄搬過來。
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

describe('右上角整合：靜態檢查', () => {
  test('右上角不再有專注模式鈕；專注模式在使用者選單裡', () => {
    const right = HTML.slice(HTML.indexOf('<div class="header-right">'), HTML.indexOf('<div class="user-menu" id="userMenu">'));
    assert.doesNotMatch(right, /id="focusModeBtn"/);
    const panel = HTML.slice(HTML.indexOf('id="userMenuPanel"'), HTML.indexOf('</header>'));
    assert.match(panel, /class="user-menu-item focus-mode-btn" id="focusModeBtn"/);
  });

  test('側欄有四個分頁（本篇筆記、書籤、歷程、離線），沒有辭典分頁', () => {
    for (const id of ['spTabNotes', 'spTabBookmarks', 'spTabRecent', 'notesPanelNotes', 'notesPanelLib']) {
      assert.ok(HTML.includes(`id="${id}"`), id);
    }
    const aside = HTML.slice(HTML.indexOf('id="notesPanel"'), HTML.indexOf('</aside>', HTML.indexOf('id="notesPanel"')));
    assert.equal((aside.match(/role="tab"/g) || []).length, 4); // 本篇筆記、書籤、歷程、離線（2026-12-07）
    assert.doesNotMatch(aside, /辭典/);
    // 辭典仍是獨立按鈕
    assert.match(HTML, /id="dictToggleBtn"/);
  });

  test('手機抽屜：本篇筆記分頁排第一，內容和右側欄共用同一份 DOM', () => {
    const drawer = HTML.slice(HTML.indexOf('id="libraryDrawer"'), HTML.indexOf('</aside>', HTML.indexOf('id="libraryDrawer"')));
    const tabs = drawer.match(/data-tab="(\w+)"/g);
    assert.deepEqual(tabs, ['data-tab="notes"', 'data-tab="bookmarks"', 'data-tab="recent"', 'data-tab="offline"']);
    assert.match(drawer, /id="libraryNotesPane"/);
    assert.match(APP_JS, /function placeNotesBody\(inDrawer\)/);
    assert.match(APP_JS, /placeNotesBody\(!!HL && !ok\)/);
  });

  test('Alt N 開關側欄、Alt Z 專注模式，輸入框裡不攔', () => {
    assert.match(APP_JS, /e\.code !== 'KeyN'\) return;\s*\n\s*if \(btn\.hidden \|\| isTtsTypingTarget\(e\.target\)\) return;/);
    assert.match(APP_JS, /e\.code !== 'KeyZ'\) return;\s*\n\s*if \(focusModeNarrowMq\.matches \|\| isTtsTypingTarget\(e\.target\)\) return;/);
  });
});

function loadPlaywright() {
  try { return require('playwright'); } catch (_) { return null; }
}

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

describe('右上角整合：瀏覽器實測', () => {
  const pw = loadPlaywright();
  const mdRoot = resolveTestMdRoot();
  // md/ 只有 .gitkeep 時也算空的：要真的找得到一個 .md 才跑，否則會開 ?file=null 等不到書籤鈕
  const FILE = fs.existsSync(mdRoot) ? firstMdFile(mdRoot) : null;
  const skip = !pw ? '未安裝 playwright' : (!FILE ? 'md/ 沒有 .md（先跑 tests/fixtures/make-test-corpus.js）' : false);

  let child = null;
  let port = 0;
  let userData = '';
  let browser = null;

  before(async () => {
    if (skip) return;
    try { browser = await pw.chromium.launch(); } catch (_) { browser = null; return; }
    userData = fs.mkdtempSync(path.join(os.tmpdir(), 'mdw-side-panel-'));
    const started = await startServer({
      MDW_DEPLOY_TARGET: 'win-app', PORT: '0', HOST: '127.0.0.1', MDW_USER_DATA: userData,
      CONFIG_PATH: path.join(userData, 'config.json'), LOG_DIR: path.join(userData, 'logs'), MD_ROOT: mdRoot,
      DICTIONARY_PATH: path.join(ROOT_DIR, 'dicts'), DICTIONARY_ENABLED: 'true', MDW_RENDER_POOL_SIZE: '2', MDW_INDEX_POOL_SIZE: '2'
    });
    child = started.child;
    port = started.port;
  });

  after(async () => {
    if (browser) await browser.close().catch(() => {});
    await stopServer(child);
    if (userData) { try { fs.rmSync(userData, { recursive: true, force: true }); } catch (_) {} }
  });

  const url = () => `http://127.0.0.1:${port}/?file=${encodeURIComponent(FILE)}`;
  const tabOf = (page) => page.$eval('#notesPanel [role="tab"][aria-selected="true"]', el => el.dataset.spTab);
  const collapsed = (page) => page.$eval('#notesPanel', el => el.classList.contains('collapsed'));

  test('桌機：一顆側欄鈕切換本篇筆記／書籤／歷程，書籤列表搬進側欄', { skip }, async (t) => {
    if (!browser) { t.skip('無法啟動 Chromium'); return; }
    const ctx = await browser.newContext({ viewport: { width: 1280, height: 800 }, serviceWorkers: 'block' });
    const page = await ctx.newPage();
    const errs = [];
    page.on('pageerror', e => { if (!/sandboxed/.test(e.message)) errs.push(e.message); });
    try {
      // 首頁（沒開經文）也有側欄鈕：書籤、歷程不必開著經文
      await page.goto(`http://127.0.0.1:${port}/`, { waitUntil: 'networkidle' });
      assert.equal(await page.isVisible('#notesPanelBtn'), true);
      await page.goto(url(), { waitUntil: 'networkidle' });
      await page.waitForSelector('#bookmarkBtn');
      await page.click('#bookmarkBtn');
      await page.click('#notesPanelBtn');
      assert.equal(await collapsed(page), false);
      assert.equal(await tabOf(page), 'notes');
      await page.click('#spTabBookmarks');
      assert.equal(await tabOf(page), 'bookmarks');
      assert.equal(await page.$eval('#libraryList', el => !!el.closest('#notesPanelLib')), true);
      assert.equal(await page.isVisible('#notesPanelLib .library-open'), true);
      assert.equal(await page.textContent('#spCountBookmarks'), '1');
      // 方向鍵切到歷程，焦點留在分頁上
      await page.focus('#spTabBookmarks');
      await page.keyboard.press('ArrowRight');
      assert.equal(await tabOf(page), 'recent');
      assert.equal(await page.evaluate(() => document.activeElement.id), 'spTabRecent');
      // 辭典和側欄共用位置：開辭典就收側欄；再開側欄回到上次的分頁
      await page.click('#dictToggleBtn');
      assert.equal(await collapsed(page), true);
      await page.click('#notesPanelBtn');
      assert.equal(await tabOf(page), 'recent');
      assert.equal(await page.$eval('#dictSidebar', el => el.classList.contains('collapsed')), true);
      // Alt N 關起來
      await page.evaluate(() => document.activeElement && document.activeElement.blur());
      await page.keyboard.press('Alt+KeyN');
      assert.equal(await collapsed(page), true);
      // 寬螢幕選單：有專注模式、沒有「書籤與歷程」
      await page.click('#userMenuBtn');
      assert.equal(await page.isVisible('#focusModeBtn'), true);
      assert.equal(await page.isVisible('#userMenuLibraryBtn'), false);
      await page.click('#focusModeBtn');
      assert.equal(await page.evaluate(() => document.body.classList.contains('focus-mode')), true);
      assert.equal(await page.$eval('#userMenuPanel', el => el.hidden || el.classList.contains('is-leaving')), true);
      await page.keyboard.press('Escape');
      await page.keyboard.press('Alt+KeyZ');
      assert.equal(await page.evaluate(() => document.body.classList.contains('focus-mode')), true);
      await page.keyboard.press('Alt+KeyZ');
      assert.equal(await page.evaluate(() => document.body.classList.contains('focus-mode')), false);
      assert.deepEqual(errs, []);
    } finally { await ctx.close(); }
  });

  test('手機：沒有側欄鈕，選單打開抽屜；本篇筆記是第一個分頁，記住上次的分頁', { skip }, async (t) => {
    if (!browser) { t.skip('無法啟動 Chromium'); return; }
    const ctx = await browser.newContext({ viewport: { width: 375, height: 740 }, hasTouch: true, isMobile: true, serviceWorkers: 'block' });
    const now = Date.now();
    const hl = [{ id: 'hp1', filePath: FILE, line: 1, off: 0, q: '不存在的引文甲乙丙', pre: '', suf: '', c: 'r', ts: now, n: '手機筆記', nAt: now }];
    await ctx.addInitScript((h) => { try { if (!localStorage.getItem('mdWebview-user-highlights')) localStorage.setItem('mdWebview-user-highlights', JSON.stringify(h)); } catch (_) {} }, hl);
    const page = await ctx.newPage();
    const errs = [];
    page.on('pageerror', e => { if (!/sandboxed/.test(e.message)) errs.push(e.message); });
    const openDrawer = async () => {
      await page.tap('#userMenuBtn');
      await page.tap('#userMenuLibraryBtn');
      await page.waitForSelector('#libraryDrawer.open');
      await page.waitForTimeout(250);
    };
    const drawerTab = () => page.$eval('#libraryDrawer [role="tab"][aria-selected="true"]', el => el.dataset.tab);
    try {
      await page.goto(url(), { waitUntil: 'networkidle' });
      await page.waitForTimeout(300);
      assert.equal(await page.isVisible('#notesPanelBtn'), false);
      await page.tap('#userMenuBtn');
      assert.equal(await page.isVisible('#focusModeBtn'), false);
      assert.equal(await page.isVisible('#userMenuLibraryBtn'), true);
      await page.keyboard.press('Escape');
      await openDrawer();
      // 分頁順序：本篇筆記、書籤、歷程；第一次打開就在本篇筆記
      // 只看畫面上看得到的分頁：「離線」分頁（#455）沒開朗讀時用 CSS 藏起來，不是 hidden 屬性
      const order = await page.$$eval('#libraryDrawer .library-tab', els => els.filter(e => !e.hidden && e.getClientRects().length > 0).map(e => e.dataset.tab));
      assert.deepEqual(order, ['notes', 'bookmarks', 'recent']);
      assert.equal(await drawerTab(), 'notes');
      assert.equal(await page.$eval('#notesPanelList', el => !!el.closest('#libraryNotesPane')), true);
      assert.equal(await page.isVisible('#notesPanelSearch'), true);
      assert.equal(await page.isVisible('#libraryFilter'), false);
      assert.equal(await page.textContent('#libraryCountNotes'), '1');
      assert.equal(await page.locator('#libraryNotesPane .np-card[data-np-id="hp1"]').count(), 1);
      // 換到書籤：列表在抽屜裡，筆記內容藏起來
      await page.tap('#libraryTabBookmarks');
      assert.equal(await drawerTab(), 'bookmarks');
      assert.equal(await page.isVisible('#libraryFilter'), true);
      assert.equal(await page.isVisible('#libraryNotesPane'), false);
      assert.equal(await page.$eval('#libraryList', el => !!el.closest('#libraryDrawer')), true);
      assert.equal(await page.$eval('#libraryList', el => el.getAttribute('role')), 'tabpanel');
      // 關掉再開：記住書籤分頁
      await page.tap('#libraryCloseBtn');
      await page.waitForTimeout(300);
      await openDrawer();
      assert.equal(await drawerTab(), 'bookmarks');
      // 方向鍵：從書籤往左回到本篇筆記
      await page.focus('#libraryTabBookmarks');
      await page.keyboard.press('ArrowLeft');
      assert.equal(await drawerTab(), 'notes');
      assert.equal(await page.evaluate(() => document.activeElement.id), 'libraryTabNotes');
      // 點筆記卡片的「編輯筆記」：抽屜收起來，筆記框打開
      await page.tap('#libraryNotesPane [data-np-edit="hp1"]');
      await page.waitForTimeout(400);
      assert.equal(await page.$eval('#libraryDrawer', el => el.classList.contains('open')), false);
      assert.equal(await page.isVisible('.hl-note-editor'), true);
      // 轉成寬螢幕：筆記內容搬回右側欄，抽屜的筆記分頁藏起來
      await page.setViewportSize({ width: 1280, height: 800 });
      await page.waitForTimeout(400);
      assert.equal(await page.$eval('#notesPanelList', el => !!el.closest('#notesPanelNotes')), true);
      assert.equal(await page.$eval('#libraryTabNotes', el => el.hidden), true);
      assert.deepEqual(errs, []);
    } finally { await ctx.close(); }
  });

  test('手機首頁（沒開經文）：記住的是本篇筆記時，這次先開書籤', { skip }, async (t) => {
    if (!browser) { t.skip('無法啟動 Chromium'); return; }
    const ctx = await browser.newContext({ viewport: { width: 375, height: 740 }, hasTouch: true, isMobile: true, serviceWorkers: 'block' });
    const page = await ctx.newPage();
    try {
      await page.goto(`http://127.0.0.1:${port}/`, { waitUntil: 'networkidle' });
      await page.waitForTimeout(300);
      await page.tap('#userMenuBtn');
      await page.tap('#userMenuLibraryBtn');
      await page.waitForSelector('#libraryDrawer.open');
      assert.equal(await page.$eval('#libraryDrawer [role="tab"][aria-selected="true"]', el => el.dataset.tab), 'bookmarks');
      assert.equal(await page.isVisible('#libraryTabNotes'), true);
    } finally { await ctx.close(); }
  });
});
