/**
 * @file tests/test-mindmap-dblzoom.test.js
 *
 * 心智圖空白處雙擊（手機雙點）放大、Shift＋雙擊縮小（2026-12-02 使用者建議）。
 */
const { test, describe, before, after } = require('node:test');
const { spawn } = require('node:child_process');
const os = require('node:os');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const MM = require('../kepan-mindmap.js');

const ROOT = path.resolve(__dirname, '..');
const ROOT_DIR = ROOT;
const SRC = fs.readFileSync(path.join(ROOT, 'kepan-mindmap.js'), 'utf8');
const CSS = fs.readFileSync(path.join(ROOT, 'style.css'), 'utf8');

describe('心智圖空白處雙擊縮放', () => {
  test('isEmptyDoubleTap：350ms、24px 內才算', () => {
    const a = { t: 1000, x: 100, y: 100 };
    assert.equal(MM.isEmptyDoubleTap(a, { t: 1200, x: 110, y: 105 }), true);
    assert.equal(MM.isEmptyDoubleTap(a, { t: 1000 + MM.TAP2_MS, x: 100, y: 100 }), false, '太慢');
    assert.equal(MM.isEmptyDoubleTap(a, { t: 1100, x: 140, y: 100 }), false, '太遠');
    assert.equal(MM.isEmptyDoubleTap(null, { t: 1100, x: 100, y: 100 }), false, '沒有上一下');
    assert.equal(MM.isEmptyDoubleTap(a, { t: 900, x: 100, y: 100 }), false, '時間倒退');
  });

  test('tapZoom：一次兩格、經過 100% 停、不超出上下限', () => {
    assert.equal(MM.tapZoom(1, 1), 1.563);
    assert.equal(MM.tapZoom(1, -1), 0.64);
    assert.equal(MM.tapZoom(0.7, 1), 1, '0.7 → 0.875 → 先停 100%');
    assert.equal(MM.tapZoom(2.2, 1), MM.ZOOM_MAX);
    assert.equal(MM.tapZoom(MM.ZOOM_MAX, 1), MM.ZOOM_MAX);
    assert.equal(MM.tapZoom(0.25, -1), MM.ZOOM_MIN);
  });

  test('接線：click 判斷雙擊、拖曳／雙指不算、Shift 縮小、以點的位置為中心、會滑動', () => {
    assert.match(SRC, /if \(moved \|\| multi\) \{ lastEmpty = null; return; \}/);
    assert.match(SRC, /isEmptyDoubleTap\(lastEmpty, cur\)\) \{ lastEmpty = null; tapZoomAt\(e\.shiftKey \? -1 : 1, cur\.x, cur\.y\)/);
    assert.match(SRC, /function tapZoomAt\(dir, cx, cy\) \{\n    if \(M\.outline\) return;/);
    assert.match(SRC, /glide\(\);\n    zoomAt\(s, cx, cy\);/);
    assert.match(SRC, /'已放到最大' : '已縮到最小'/);
    assert.match(SRC, /if \(!pts\.size\) \{ moved = false; multi = false; \}/);
  });

  test('畫布不讓瀏覽器自己縮放整頁；說明卡、提示、螢幕報讀都講到', () => {
    assert.match(CSS, /\.mm-stage \{\n  position: relative; flex: 1; overflow: hidden; touch-action: none;/);
    assert.match(SRC, /mm-intro-zoom"><b>放大縮小<\/b>：在空白處雙擊（手機雙點）/);
    assert.match(SRC, /雙擊空白處放大（Shift 縮小）/);
    assert.match(SRC, /aria-label="心智圖：拖曳移動；雙擊空白處放大、Shift＋雙擊縮小/);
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


function writeCorpus(dir) {
  fs.mkdirSync(dir, { recursive: true });
  const O = ['# 雙擊縮放測試', ''];
  for (let i = 1; i <= 4; i++) {
    O.push(`## 第${i}章`, '', '本章說明。', '');
    for (let j = 1; j <= 3; j++) O.push(`### 第${i}之${j}節`, '', '這是一段講解內文。', '');
  }
  fs.writeFileSync(path.join(dir, '雙擊.md'), O.join('\n') + '\n');
}

const SHOT = process.env.MDW_SHOT_DIR || '';

describe('心智圖空白處雙擊縮放：瀏覽器實測', () => {
  const pw = loadPlaywright();
  const skip = !pw ? '未安裝 playwright' : false;
  let child = null, port = 0, tmp = '', browser = null;

  before(async () => {
    if (skip) return;
    try { browser = await pw.chromium.launch(); } catch (_) { browser = null; return; }
    tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'mdw-mm-dbl-'));
    const mdRoot = path.join(tmp, 'vault');
    writeCorpus(path.join(mdRoot, '測試'));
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

  async function open(t, ctxOpts, intro = false) {
    if (!browser) { t.skip('無法啟動 Chromium'); return null; }
    const ctx = await browser.newContext({ serviceWorkers: 'block', ...ctxOpts });
    await ctx.addInitScript(i => { if (!i) localStorage.setItem('mdw-mindmap-intro-v1', '1'); }, intro);
    const page = await ctx.newPage();
    await page.goto(`http://127.0.0.1:${port}/?file=${encodeURIComponent('測試/雙擊.md')}`, { waitUntil: 'networkidle' });
    await page.addStyleTag({ content: '#adminSetupOverlay{display:none!important}' });
    await page.waitForFunction(() => typeof window.mdwOutline === 'function' && !!window.mdwOutline(), null, { timeout: 15000 });
    await page.evaluate(() => window.MdwMindmap.open({ src: 'outline' }));
    await page.waitForTimeout(900);
    return { ctx, page };
  }
  const state = page => page.evaluate(() => { const M = window.MdwMindmap._state; return { s: M.scale, tx: M.tx, ty: M.ty }; });
  /** 畫布上一個不在任何節點、按鈕上的點（畫布左上角附近） */
  async function emptyPoint(page) {
    return page.evaluate(() => {
      const r = document.getElementById('mmStage').getBoundingClientRect();
      for (let y = r.top + 30; y < r.bottom - 30; y += 17) for (let x = r.left + 30; x < r.right - 80; x += 17) {
        const el = document.elementFromPoint(x, y);
        if (el && el.closest('#mmStage') && !el.closest('.mm-node, .mm-tog, .mm-act, .mm-mini, .mm-zoom, .mm-hint')) return { x, y };
      }
      return null;
    });
  }
  /** 雙擊點在世界座標裡的位置：放大前後要在同一個螢幕位置（以點為中心） */
  const worldAt = (st, p, stageRect) => ({ x: (p.x - stageRect.left - st.tx) / st.s, y: (p.y - stageRect.top - st.ty) / st.s });

  test('滑鼠：雙擊空白處以點為中心放大，Shift＋雙擊縮小，單擊不縮放', { skip }, async (t) => {
    const h = await open(t, { viewport: { width: 1280, height: 800 } }); if (!h) return;
    const { page } = h;
    try {
      const p = await emptyPoint(page); assert.ok(p, '找得到空白處');
      const rect = await page.evaluate(() => { const r = document.getElementById('mmStage').getBoundingClientRect(); return { left: r.left, top: r.top }; });
      const s0 = await state(page);
      await page.mouse.click(p.x, p.y);
      await page.waitForTimeout(450);
      assert.equal((await state(page)).s, s0.s, '單擊不縮放');
      const w0 = worldAt(s0, p, rect);
      await page.mouse.dblclick(p.x, p.y);
      await page.waitForTimeout(450);
      const s1 = await state(page);
      assert.equal(s1.s, MM.tapZoom(s0.s, 1), '放大兩格');
      const w1 = worldAt(s1, p, rect);
      assert.ok(Math.abs(w1.x - w0.x) < 1 && Math.abs(w1.y - w0.y) < 1, '點的位置不動');
      const sel = await page.evaluate(() => String(getSelection()));
      assert.equal(sel, '', '雙擊不反白文字');
      if (SHOT) await page.screenshot({ path: path.join(SHOT, 'desk-after-dblclick.png') });
      await page.keyboard.down('Shift');
      await page.mouse.dblclick(p.x, p.y);
      await page.keyboard.up('Shift');
      await page.waitForTimeout(450);
      assert.equal((await state(page)).s, MM.tapZoom(s1.s, -1), 'Shift＋雙擊縮小');
    } finally { await h.ctx.close(); }
  });

  test('拖曳後馬上點一下不算雙擊', { skip }, async (t) => {
    const h = await open(t, { viewport: { width: 1280, height: 800 } }); if (!h) return;
    const { page } = h;
    try {
      const p = await emptyPoint(page);
      const s0 = await state(page);
      await page.mouse.click(p.x, p.y);
      await page.mouse.move(p.x, p.y); await page.mouse.down();
      await page.mouse.move(p.x + 40, p.y + 30, { steps: 5 }); await page.mouse.up();
      await page.mouse.click(p.x + 40, p.y + 30);
      await page.waitForTimeout(450);
      assert.equal((await state(page)).s, s0.s, '拖曳不算一下');
    } finally { await h.ctx.close(); }
  });

  test('手機：雙點空白處放大，頁面本身不縮放', { skip }, async (t) => {
    const h = await open(t, { viewport: { width: 375, height: 740 }, hasTouch: true, isMobile: true, deviceScaleFactor: 2 }); if (!h) return;
    const { page } = h;
    try {
      const p = await emptyPoint(page); assert.ok(p, '找得到空白處');
      if (SHOT) await page.screenshot({ path: path.join(SHOT, 'phone375-before.png') });
      const s0 = await state(page);
      await page.touchscreen.tap(p.x, p.y);
      await page.waitForTimeout(120);
      await page.touchscreen.tap(p.x, p.y);
      await page.waitForTimeout(450);
      assert.equal((await state(page)).s, MM.tapZoom(s0.s, 1), '雙點放大');
      const vv = await page.evaluate(() => window.visualViewport ? window.visualViewport.scale : 1);
      assert.equal(vv, 1, '瀏覽器沒有把整頁放大');
      if (SHOT) await page.screenshot({ path: path.join(SHOT, 'phone375-after.png') });
    } finally { await h.ctx.close(); }
  });

  test('說明卡寫到雙擊放大', { skip }, async (t) => {
    const h = await open(t, { viewport: { width: 1280, height: 800 } }, true); if (!h) return;
    const { page } = h;
    try {
      await page.evaluate(() => { const b = document.getElementById('mmIntro'); if (b.hidden) document.getElementById('mmHelpBtn').click(); });
      await page.waitForTimeout(300);
      const txt = await page.textContent('#mmIntro');
      assert.match(txt, /空白處雙擊/);
      if (SHOT) await page.screenshot({ path: path.join(SHOT, 'desk-help-card.png') });
    } finally { await h.ctx.close(); }
  });
});
