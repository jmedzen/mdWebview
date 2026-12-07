/**
 * @file tests/test-panel-resize.test.js
 *
 * 2026-12-07 三個側欄的寬度把手：
 *   - 書籤與歷程（本篇筆記・書籤・歷程）右側欄新增把手 #notesResizeHandle。
 *   - 三個把手 hover 時亮的線和側欄一樣高（100%），尊重 prefers-reduced-motion。
 *   - 共用 attachPanelResize：Pointer Events（滑鼠、iPad 觸控）、鍵盤（role=separator、方向鍵、Home／End）、
 *     雙擊回預設，寬度記在 localStorage mdw-panel-widths-v1。
 *   - 左側欄拖寬後仍收得起來（.sidebar.collapsed width !important 蓋過 inline width）。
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

describe('側欄寬度把手：靜態檢查', () => {
  test('書籤與歷程側欄裡有把手，三個把手都接上 attachPanelResize', () => {
    const aside = HTML.slice(HTML.indexOf('id="notesPanel"'), HTML.indexOf('</aside>', HTML.indexOf('id="notesPanel"')));
    assert.match(aside, /class="resize-handle np-resize-handle" id="notesResizeHandle"/);
    for (const name of ['left', 'dict', 'notes']) assert.match(APP_JS, new RegExp(`name: '${name}', handle: \\$\\('`));
    assert.match(APP_JS, /setupNotesResizeHandle\(\);/);
    assert.match(APP_JS, /const PANEL_WIDTHS_KEY = 'mdw-panel-widths-v1';/);
  });

  test('hover 亮線和側欄一樣高（top:0; bottom:0），不再是固定 96px', () => {
    const sec = CSS.slice(CSS.indexOf('/* ── §10 Resize Handle'), CSS.indexOf('/* ── §11 Content Area'));
    const after = sec.slice(sec.indexOf('.dict-resize-handle::after {'), sec.indexOf('}', sec.indexOf('.dict-resize-handle::after {')));
    assert.match(after, /top: 0;/);
    assert.match(after, /bottom: 0;/);
    assert.doesNotMatch(sec, /height: 96px;/);
    assert.match(sec, /@media \(prefers-reduced-motion: reduce\)/);
    assert.match(sec, /touch-action: none;/);
  });

  test('左側欄收起時蓋過拖出來的 inline 寬度', () => {
    assert.match(CSS, /\.sidebar\.collapsed \{[^}]*width: 0 !important;/);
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


describe('側欄寬度把手：瀏覽器實測', () => {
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
    userData = fs.mkdtempSync(path.join(os.tmpdir(), 'mdw-panel-resize-'));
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
  const box = (page, sel) => page.$eval(sel, el => { const r = el.getBoundingClientRect(); return { l: r.left, w: r.width, h: r.height }; });
  const saved = (page) => page.evaluate(() => JSON.parse(localStorage.getItem('mdw-panel-widths-v1') || '{}'));
  const drag = async (page, sel, dx) => {
    const h = await box(page, sel);
    await page.mouse.move(h.l + h.w / 2, 400);
    await page.mouse.down();
    await page.mouse.move(h.l + h.w / 2 + dx, 400, { steps: 5 });
    await page.mouse.up();
  };

  test('桌機：書籤與歷程側欄可拖拉、鍵盤調整、記住寬度；三個亮線都滿高', { skip }, async (t) => {
    if (!browser) { t.skip('無法啟動 Chromium'); return; }
    const ctx = await browser.newContext({ viewport: { width: 1280, height: 800 }, serviceWorkers: 'block' });
    const page = await ctx.newPage();
    const errs = [];
    page.on('pageerror', e => { if (!/sandboxed/.test(e.message)) errs.push(e.message); });
    try {
      await page.goto(url(), { waitUntil: 'networkidle' });
      await page.waitForSelector('#notesPanelBtn');
      // 收著的時候把手看不見
      assert.equal(await page.isVisible('#notesResizeHandle'), false);
      await page.click('#notesPanelBtn');
      await page.click('#spTabBookmarks');
      assert.equal((await box(page, '#notesPanel')).w, 340);
      const h = await box(page, '#notesResizeHandle');
      assert.equal(h.h, (await box(page, '#notesPanel')).h, '把手和側欄一樣高');
      // 往左拖 100 → 變寬 100
      await drag(page, '#notesResizeHandle', -100);
      assert.equal((await box(page, '#notesPanel')).w, 440);
      assert.equal((await saved(page)).notes, 440);
      // 鍵盤：→ 把手往右＝變窄 16；Home 最窄、End 最寬
      assert.equal(await page.getAttribute('#notesResizeHandle', 'role'), 'separator');
      await page.focus('#notesResizeHandle');
      await page.keyboard.press('ArrowRight');
      assert.equal((await box(page, '#notesPanel')).w, 424);
      assert.equal(await page.getAttribute('#notesResizeHandle', 'aria-valuenow'), '424');
      await page.keyboard.press('Home');
      assert.equal((await box(page, '#notesPanel')).w, 260);
      await page.keyboard.press('End');
      assert.equal((await box(page, '#notesPanel')).w, 560);
      // 雙擊回預設
      await page.dblclick('#notesResizeHandle');
      assert.equal((await box(page, '#notesPanel')).w, 340);
      await drag(page, '#notesResizeHandle', -60);
      // hover 亮線滿高
      const hb = await box(page, '#notesResizeHandle');
      await page.mouse.move(hb.l + 3, 300);
      await page.waitForTimeout(350);
      const line = await page.$eval('#notesResizeHandle', el => { const s = getComputedStyle(el, '::after'); return { h: parseFloat(s.height), o: s.opacity }; });
      assert.equal(line.h, hb.h);
      assert.equal(line.o, '1');
      // 重新整理後沿用寬度
      await page.reload({ waitUntil: 'networkidle' });
      if (await page.$eval('#notesPanel', el => el.classList.contains('collapsed'))) await page.click('#notesPanelBtn');
      assert.equal((await box(page, '#notesPanel')).w, 400);

      // 辭典把手
      await page.click('#dictToggleBtn');
      await page.waitForTimeout(300);
      const dh = await box(page, '#dictResizeHandle');
      assert.equal(dh.h, (await box(page, '#dictSidebar')).h);
      const dw = (await box(page, '#dictSidebar')).w;
      await drag(page, '#dictResizeHandle', -40);
      assert.equal((await box(page, '#dictSidebar')).w, dw + 40);
      assert.equal((await saved(page)).dict, dw + 40);
      await page.click('#dictToggleBtn');

      // 左側欄：拖寬後仍收得起來，再打開維持拖過的寬度
      if (await page.$eval('#sidebar', el => el.classList.contains('collapsed'))) await page.click('#sidebarToggle');
      await page.waitForTimeout(300);
      const lw = (await box(page, '#sidebar')).w;
      await drag(page, '#resizeHandle', 50);
      assert.equal((await box(page, '#sidebar')).w, Math.min(500, lw + 50));
      assert.equal((await box(page, '#resizeHandle')).h, (await box(page, '#sidebar')).h);
      await page.click('#sidebarToggle');
      await page.waitForTimeout(400);
      assert.equal((await box(page, '#sidebar')).w, 0);
      await page.click('#sidebarToggle');
      await page.waitForTimeout(400);
      assert.equal((await box(page, '#sidebar')).w, Math.min(500, lw + 50));
      assert.deepEqual(errs, []);
    } finally { await ctx.close(); }
  });

  test('iPad：手指拖得動書籤與歷程側欄', { skip }, async (t) => {
    if (!browser) { t.skip('無法啟動 Chromium'); return; }
    const ctx = await browser.newContext({ viewport: { width: 1180, height: 820 }, hasTouch: true, serviceWorkers: 'block' });
    const page = await ctx.newPage();
    try {
      await page.goto(url(), { waitUntil: 'networkidle' });
      await page.click('#notesPanelBtn');
      const h = await box(page, '#notesResizeHandle');
      const cdp = await ctx.newCDPSession(page);
      const tp = (type, x) => cdp.send('Input.dispatchTouchEvent', { type, touchPoints: type === 'touchEnd' ? [] : [{ x, y: 400 }] });
      await tp('touchStart', h.l + 3);
      for (let i = 1; i <= 4; i++) await tp('touchMove', h.l + 3 - i * 20);
      await tp('touchEnd');
      assert.equal((await box(page, '#notesPanel')).w, 420);
    } finally { await ctx.close(); }
  });

  test('手機：沒有把手，存過的寬度不影響抽屜', { skip }, async (t) => {
    if (!browser) { t.skip('無法啟動 Chromium'); return; }
    const ctx = await browser.newContext({ viewport: { width: 375, height: 740 }, hasTouch: true, isMobile: true, serviceWorkers: 'block' });
    await ctx.addInitScript(() => { try { localStorage.setItem('mdw-panel-widths-v1', '{"left":450,"notes":500}'); } catch (_) {} });
    const page = await ctx.newPage();
    try {
      await page.goto(url(), { waitUntil: 'networkidle' });
      assert.equal(await page.isVisible('#resizeHandle'), false);
      assert.equal(await page.isVisible('#notesResizeHandle'), false);
      assert.equal(await page.$eval('#sidebar', el => el.style.width), '');
    } finally { await ctx.close(); }
  });
});
