// 資料夾總覽在 Android Chrome 上手指拖不動（2026-12-03 使用者回報）。
// 原因：手機版 .folder-list 是 overflow:hidden＋overscroll-behavior:contain。Chrome 把 overflow:hidden
// 當成（不能被手指捲的）捲動容器，contain 又不讓捲動往外傳給 #content，所以手指放在經目上整頁不動，
// 下面的經也就點不到。iOS Safari 不這樣處理，所以只有 Android 壞。
const { test, describe, before, after } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const os = require('node:os');
const { spawn } = require('node:child_process');

const ROOT_DIR = path.resolve(__dirname, '..');
const css = fs.readFileSync(path.join(ROOT_DIR, 'style.css'), 'utf8');

describe('資料夾總覽手機清單 CSS', () => {
  test('手機版 .folder-list 用 overflow:clip、不擋捲動往外傳', () => {
    const mq = css.split('@media (max-width: 768px)').find(b => /\n\s*\.folder-list \{/.test(b.slice(0, 2000)));
    assert.ok(mq, '找不到手機版 .folder-list 規則');
    const rule = mq.match(/\n\s*\.folder-list \{([^}]*)\}/)[1];
    assert.match(rule, /overflow: clip/);
    assert.match(rule, /overscroll-behavior: auto/);
  });
});

function loadPlaywright() { try { return require('playwright'); } catch (_) { return null; } }

function startServer(env, { timeoutMs = 60000 } = {}) {
  return new Promise((resolve, reject) => {
    const child = spawn(process.execPath, ['server.js'], { cwd: ROOT_DIR, env: { ...process.env, ...env }, stdio: ['ignore', 'pipe', 'pipe'] });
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

const DIR = '01-大正藏/01阿含部類';
function makeCorpus(md) {
  const d = path.join(md, DIR); fs.mkdirSync(d, { recursive: true });
  for (let i = 1; i <= 60; i++) {
    const c = `T${String(i).padStart(4, '0')}`;
    fs.writeFileSync(path.join(d, `${c}《經名第${i}》.md`), `# ${c}《經名第${i}》\n\n某某譯\n\n## 卷第一\n\n${'如是我聞。'.repeat(300)}\n`);
  }
}

describe('資料夾總覽：Android Chrome 手指拖曳與點開經', () => {
  const pw = loadPlaywright();
  const skip = !pw ? '未安裝 playwright' : false;
  const SHOT_DIR = process.env.ANDROID_OVERVIEW_SHOT_DIR || '';
  let child = null; let port = 0; let tmp = ''; let browser = null;

  before(async () => {
    if (skip) return;
    try { browser = await pw.chromium.launch(); } catch (_) { browser = null; return; }
    tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'mdw-android-fo-'));
    const md = path.join(tmp, 'md'); makeCorpus(md);
    const s = await startServer({
      MDW_DEPLOY_TARGET: 'win-app', PORT: '0', HOST: '127.0.0.1',
      MDW_USER_DATA: tmp, CONFIG_PATH: path.join(tmp, 'config.json'), LOG_DIR: path.join(tmp, 'logs'),
      MD_ROOT: md, DICTIONARY_PATH: path.join(tmp, 'dicts'), DICTIONARY_ENABLED: 'false',
      MDW_RENDER_POOL_SIZE: '1', MDW_INDEX_POOL_SIZE: '1'
    });
    child = s.child; port = s.port;
  });
  after(async () => {
    if (browser) await browser.close().catch(() => {});
    await stopServer(child);
    if (tmp) { try { fs.rmSync(tmp, { recursive: true, force: true }); } catch (_) {} }
  });

  test('手指放在經目上往上拖，整頁會捲；點經目→下方預覽→開始閱讀會打開那部經', { skip }, async (t) => {
    if (!browser) { t.skip('無法啟動 Chromium'); return; }
    const ctx = await browser.newContext({ ...pw.devices['Pixel 7'], serviceWorkers: 'block' });
    try {
      const page = await ctx.newPage();
      const cdp = await ctx.newCDPSession(page);
      const touch = (type, pts) => cdp.send('Input.dispatchTouchEvent', { type, touchPoints: pts });
      const drag = async (x, y0, dy) => {
        await touch('touchStart', [{ x, y: y0 }]);
        for (let i = 1; i <= 10; i++) { await touch('touchMove', [{ x, y: y0 - (i * dy) / 10 }]); await page.waitForTimeout(16); }
        await touch('touchEnd', []);
        await page.waitForTimeout(500);
      };
      const tap = async (x, y) => { await touch('touchStart', [{ x, y }]); await page.waitForTimeout(40); await touch('touchEnd', []); };

      await page.goto(`http://127.0.0.1:${port}/?dir=${encodeURIComponent(DIR)}`, { waitUntil: 'networkidle' });
      await page.waitForSelector('#folderList .folder-item');
      await page.waitForTimeout(300);
      if (SHOT_DIR) await page.screenshot({ path: path.join(SHOT_DIR, 'after-0-top.png') });

      const vh = page.viewportSize().height;
      const startY = Math.round(vh * 0.75);
      const under = await page.evaluate((y) => { const e = document.elementFromPoint(200, y); return !!(e && e.closest('.folder-item')); }, startY);
      assert.ok(under, '拖曳起點要在經目上');
      await drag(200, startY, 400);
      const st = await page.evaluate(() => document.getElementById('content').scrollTop);
      assert.ok(st > 200, `手指在經目上拖曳應捲動整頁（scrollTop=${st}）`);
      assert.equal(await page.evaluate(() => !!(document.getElementById('folderSheet') || {}).open), false, '拖曳不應打開預覽');
      if (SHOT_DIR) await page.screenshot({ path: path.join(SHOT_DIR, 'after-1-dragged.png') });

      // 等慣性捲動停下來：機器忙時 500ms 不夠，捲動中的點按只會停住捲動、不算點擊
      for (let i = 0, last = -1; i < 40; i++) {
        const now = await page.evaluate(() => document.getElementById('content').scrollTop);
        if (now === last) break;
        last = now; await page.waitForTimeout(150);
      }

      // 捲下去之後點一部原本在畫面外的經
      const box = await page.evaluate((h) => {
        const el = [...document.querySelectorAll('#folderList .folder-item')].find(e => { const r = e.getBoundingClientRect(); return r.top > h * 0.5 && r.bottom < h - 20; });
        const r = el.getBoundingClientRect(); return { x: r.x + r.width / 2, y: r.y + r.height / 2, path: el.dataset.path };
      }, vh);
      await tap(box.x, box.y);
      const opened = await page.waitForSelector('#folderSheet[open] .folder-btn.primary', { timeout: 5000 }).then(() => true, () => false);
      if (!opened) { await tap(box.x, box.y); await page.waitForSelector('#folderSheet[open] .folder-btn.primary'); }
      await page.waitForTimeout(300);
      if (SHOT_DIR) await page.screenshot({ path: path.join(SHOT_DIR, 'after-2-sheet.png') });
      const b = await page.evaluate(() => { const r = document.querySelector('#folderSheet .folder-btn.primary').getBoundingClientRect(); return { x: r.x + r.width / 2, y: r.y + r.height / 2 }; });
      await tap(b.x, b.y);
      await page.waitForFunction((p) => new URL(location.href).searchParams.get('file') === p, box.path, { timeout: 10000 });
      assert.equal(await page.evaluate(() => document.body.classList.contains('folder-open')), false);
      await page.waitForSelector('#markdownContent h1, .markdown-body h1', { timeout: 10000 }).catch(() => {});
      if (SHOT_DIR) await page.screenshot({ path: path.join(SHOT_DIR, 'after-3-opened.png') });
    } finally { await ctx.close(); }
  });
});
