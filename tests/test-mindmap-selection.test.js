/**
 * @file tests/test-mindmap-selection.test.js
 *
 * 心智圖框內選字（2026-12-02 使用者要求）：在末端科的經文／解釋裡選到字時，底部動作列換成
 * 「辭典、複製（附出處）、到原文」。
 *   - 辭典：辭典面板疊在心智圖上面（body.mm-dict），Esc 先關辭典、再取消選取、最後才離開心智圖。
 *   - 複製（附出處）：「字」——《篇名》第 N 行（科名）＋短連結；行號由 /api/kepan/sutra?find= 比對原檔。
 *   - 到原文：離開心智圖、打開該篇，把同樣的字選起來，正文的選字彈窗接手。
 */
const { test, describe, before, after } = require('node:test');
const assert = require('node:assert/strict');
const { spawn } = require('node:child_process');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const kepan = require('../lib/kepan.js');

const ROOT_DIR = path.resolve(__dirname, '..');
const SRC = fs.readFileSync(path.join(ROOT_DIR, 'kepan-mindmap.js'), 'utf8');
const CSS = fs.readFileSync(path.join(ROOT_DIR, 'style.css'), 'utf8');

describe('locateText：選的字在原檔第幾行', () => {
  const L = ['### 丙二、別序', '', '> 爾時，世尊食時，著衣持鉢，', '> 入舍衛大城**乞食**。', '', '講解[^1]在這裡。'];
  test('引言、跨行、粗體、註腳都比得到', () => {
    assert.equal(kepan.locateText(L, 1, '爾時，世尊'), 3);
    assert.equal(kepan.locateText(L, 1, '持鉢，\n入舍衛'), 3);
    assert.equal(kepan.locateText(L, 1, '乞食。'), 4);
    assert.equal(kepan.locateText(L, 1, '講解在這裡'), 6);
  });
  test('找不到或參數不對傳 0', () => {
    assert.equal(kepan.locateText(L, 1, '沒有這句'), 0);
    assert.equal(kepan.locateText(L, 0, '爾時'), 0);
    assert.equal(kepan.locateText(L, 1, '  '), 0);
  });
});

describe('結構', () => {
  test('動作列有三個選字鈕，其他功能沒有加', () => {
    for (const id of ['mmSelDict', 'mmSelCite', 'mmSelOrig', 'mmSelLbl']) assert.match(SRC, new RegExp(`id="${id}"`));
    assert.doesNotMatch(SRC, /id="mmSel(Speak|Search|Card|Share)"/);
  });
  test('選字模式只顯示選字鈕；辭典疊在心智圖上', () => {
    assert.match(CSS, /\.mm-act:not\(\.is-selmode\) \.mm-sel-only, \.mm-act\.is-selmode > :not\(\.mm-sel-only\) \{ display: none; \}/);
    assert.match(CSS, /body\.mm-dict \.dict-sidebar \{ z-index: 10010 !important; \}/);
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
const CN = ['', '一', '二', '三', '四', '五'];
function writeCorpus(root, dicts) {
  const k = path.join(root, '講記');
  fs.mkdirSync(k, { recursive: true });
  const S = ['如是我聞：一時，佛在舍衛國祇樹給孤獨園。', '爾時，世尊食時，著衣持鉢，入舍衛大城乞食。', '時，長老須菩提在大眾中即從座起。', '佛告須菩提：「應如是降伏其心。」'];
  const L = ['# 金剛經講記', ''];
  let c = 0;
  for (let a = 1; a <= 3; a++) {
    L.push(`## 甲${CN[a]}、第${a}分（分三）`);
    for (let b = 1; b <= 3; b++) {
      L.push(`### 乙${CN[b]}、第${a}之${b}科（分四）`);
      for (let d = 1; d <= 4; d++) L.push(`#### 丙${CN[d]}、第${a}${b}${d}`, '', '> ' + S[(c++) % S.length], '', '此段講解。', '');
    }
  }
  fs.writeFileSync(path.join(k, '金剛經講記.md'), L.join('\n') + '\n');
  fs.mkdirSync(dicts, { recursive: true });
  fs.writeFileSync(path.join(dicts, '佛學小辭典.md'), ['# 佛學小辭典', '', '### 【乞食】', '', '比丘乞食以資身。', ''].join('\n'));
}

describe('心智圖選字：瀏覽器實測', () => {
  const pw = loadPlaywright();
  const skip = !pw ? '未安裝 playwright' : false;
  let child = null, port = 0, tmp = '', browser = null;
  before(async () => {
    if (skip) return;
    try { browser = await pw.chromium.launch(); } catch (_) { browser = null; return; }
    tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'mdw-mm-sel-'));
    const mdRoot = path.join(tmp, 'vault');
    writeCorpus(mdRoot, path.join(tmp, 'dicts'));
    ({ child, port } = await startServer({
      MDW_DEPLOY_TARGET: 'win-app', PORT: '0', HOST: '127.0.0.1',
      MDW_USER_DATA: tmp, CONFIG_PATH: path.join(tmp, 'config.json'),
      LOG_DIR: path.join(tmp, 'logs'), INDEX_DIR: path.join(tmp, 'index'),
      MD_ROOT: mdRoot, DICTIONARY_PATH: path.join(tmp, 'dicts'), DICTIONARY_ENABLED: 'true',
      MDW_RENDER_POOL_SIZE: '1', MDW_INDEX_POOL_SIZE: '1'
    }));
  });
  after(async () => {
    if (browser) await browser.close().catch(() => {});
    await stopServer(child);
    if (tmp) { try { fs.rmSync(tmp, { recursive: true, force: true }); } catch (_) {} }
  });

  const FILE = '講記/金剛經講記.md';
  async function setup(t, viewport, touch) {
    if (!browser) { t.skip('無法啟動 Chromium'); return null; }
    const ctx = await browser.newContext({ viewport, serviceWorkers: 'block', hasTouch: !!touch, isMobile: !!touch, permissions: ['clipboard-read', 'clipboard-write'] });
    await ctx.addInitScript(() => localStorage.setItem('mdw-mindmap-intro-v1', '1'));
    const page = await ctx.newPage();
    const errs = [];
    page.on('pageerror', e => { if (!/sandboxed/.test(e.message)) errs.push(e.message); });
    await page.goto(`http://127.0.0.1:${port}/?file=${encodeURIComponent(FILE)}`, { waitUntil: 'networkidle' });
    await page.addStyleTag({ content: '#adminSetupOverlay{display:none!important}' });
    await page.waitForFunction(() => document.body.classList.contains('has-kepan'), null, { timeout: 15000 });
    await page.evaluate(() => window.MdwMindmap.open({}));
    await page.waitForTimeout(1200);
    for (let i = 0; i < 3 && !(await page.evaluate(() => [...document.querySelectorAll('.mm-node .mm-s')].some(x => x.textContent.startsWith('爾時')))); i++) {
      await page.evaluate(() => document.getElementById('mmMore').click());
      await page.waitForTimeout(900);
    }
    return { ctx, page, errs };
  }
  // 選「爾時」那一框經文的 [a, b)
  const pick = (page, a, b) => page.evaluate(([a, b]) => {
    const s = [...document.querySelectorAll('.mm-node .mm-s')].find(x => x.textContent.startsWith('爾時'));
    const t = s.firstChild, r = document.createRange();
    r.setStart(t, a); r.setEnd(t, b);
    getSelection().removeAllRanges(); getSelection().addRange(r);
  }, [a, b]);
  const act = page => page.evaluate(() => {
    const a = document.getElementById('mmAct');
    return { hidden: a.hidden, sel: a.classList.contains('is-selmode'), vis: [...a.children].filter(c => c.getClientRects().length).map(c => c.textContent.trim()), on: window.MdwMindmap._state.on };
  });

  for (const [name, vp, touch] of [['桌機', { width: 1280, height: 800 }, false], ['手機', { width: 375, height: 760 }, true]]) {
    test(`${name}：選字模式、複製（附出處）、辭典疊在圖上、Esc 順序`, { skip }, async (t) => {
      const h = await setup(t, vp, touch); if (!h) return;
      const { page } = h;
      try {
        await pick(page, 3, 15);
        await page.waitForTimeout(400);
        const a = await act(page);
        assert.equal(a.sel, true);
        assert.deepEqual(a.vis.slice(1), ['辭典', '複製（附出處）', '到原文']);
        assert.match(a.vis[0], /^已選 12 字/);

        await page.click('#mmSelCite');
        await page.waitForTimeout(700);
        const clip = await page.evaluate(() => navigator.clipboard.readText());
        assert.match(clip, /^「世尊食時，著衣持鉢，入舍」\n——《金剛經講記》第 13 行（丙二 第112）\nhttp:\/\/127\.0\.0\.1:\d+\/F[0-9a-f]+L13$/);
        assert.equal((await act(page)).sel, true, '按動作列後仍在選字模式');

        await pick(page, 18, 20);   // 乞食
        await page.waitForTimeout(400);
        await page.click('#mmSelDict');
        await page.waitForTimeout(1200);
        const d = await page.evaluate(() => {
          const s = document.getElementById('dictSidebar'), r = s.getBoundingClientRect();
          return { open: !s.classList.contains('collapsed'), top: s.contains(document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2)), q: document.getElementById('dictSearchInput').value, over: document.body.classList.contains('mm-dict') };
        });
        assert.deepEqual(d, { open: true, top: true, q: '乞食', over: true });

        await page.evaluate(() => document.getElementById('mmClose').focus());
        await page.keyboard.press('Escape');
        await page.waitForTimeout(300);
        const e1 = await page.evaluate(() => ({ dict: !document.getElementById('dictSidebar').classList.contains('collapsed'), over: document.body.classList.contains('mm-dict'), on: window.MdwMindmap._state.on }));
        assert.deepEqual(e1, { dict: false, over: false, on: true }, 'Esc 先關辭典');
        await page.keyboard.press('Escape');
        await page.waitForTimeout(300);
        const e2 = await act(page);
        assert.equal(e2.sel, false, '再按 Esc 取消選取');
        assert.equal(e2.on, true);
        assert.equal(await page.evaluate(() => getSelection().toString()), '');
        assert.deepEqual(h.errs, []);
      } finally { await h.ctx.close(); }
    });

    test(`${name}：到原文把同樣的字選起來，正文選字彈窗出現`, { skip }, async (t) => {
      const h = await setup(t, vp, touch); if (!h) return;
      const { page } = h;
      try {
        await pick(page, 3, 15);
        await page.waitForTimeout(400);
        await page.click('#mmSelOrig');
        await page.waitForTimeout(1500);
        const r = await page.evaluate(() => ({
          on: window.MdwMindmap._state.on, sel: getSelection().toString(),
          inBody: getSelection().rangeCount > 0 && document.getElementById('markdownBody').contains(getSelection().getRangeAt(0).commonAncestorContainer),
          popup: document.getElementById('selectionSharePopup')?.classList.contains('visible'),
        }));
        assert.deepEqual(r, { on: false, sel: '世尊食時，著衣持鉢，入舍', inBody: true, popup: true });
        assert.deepEqual(h.errs, []);
      } finally { await h.ctx.close(); }
    });
  }

  test('桌機：滑鼠拖曳選字也進選字模式，點空白處回到科的動作', { skip }, async (t) => {
    const h = await setup(t, { width: 1280, height: 800 }, false); if (!h) return;
    const { page } = h;
    try {
      await page.evaluate(() => { const b = document.querySelector('.mm-bar'); if (b && !b.classList.contains('is-more')) document.getElementById('mmMoreBtn')?.click(); });
      if (await page.evaluate(() => document.getElementById('mmVert').getAttribute('aria-pressed')) === 'true') await page.click('#mmVert');
      await page.waitForTimeout(400);
      await page.click('#mmZoomPct');
      await page.waitForTimeout(600);
      await page.evaluate(() => {
        const s = [...document.querySelectorAll('.mm-node .mm-s')].find(x => x.textContent.startsWith('爾時'));
        const M = window.MdwMindmap._state, r = s.getBoundingClientRect(), st = document.getElementById('mmStage').getBoundingClientRect();
        M.tx += st.left + st.width / 2 - r.left; M.ty += st.top + st.height / 3 - r.top;
        document.getElementById('mmWorld').style.transform = `translate(${M.tx}px,${M.ty}px) scale(${M.scale})`;
      });
      await page.waitForTimeout(300);
      const b = await page.evaluate(() => { const r = [...document.querySelectorAll('.mm-node .mm-s')].find(x => x.textContent.startsWith('爾時')).getBoundingClientRect(); return { x: r.left, y: r.top }; });
      await page.mouse.move(b.x + 2, b.y + 10); await page.mouse.down();
      await page.mouse.move(b.x + 120, b.y + 10, { steps: 8 }); await page.mouse.up();
      await page.waitForTimeout(400);
      const dbg = await page.evaluate(() => ({ s: getSelection().toString(), sc: window.MdwMindmap._state.scale }));
      assert.equal((await act(page)).sel, true, JSON.stringify({ b, dbg }));
      const st = await page.evaluate(() => { const r = document.getElementById('mmStage').getBoundingClientRect(); return { x: r.left + 30, y: r.top + 30 }; });
      await page.mouse.click(st.x, st.y);
      await page.waitForTimeout(400);
      const a = await act(page);
      assert.equal(a.sel, false);
      assert.equal(a.on, true);
      assert.deepEqual(h.errs, []);
    } finally { await h.ctx.close(); }
  });
});
