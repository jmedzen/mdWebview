/**
 * @file tests/test-mindmap-fixes2.test.js
 *
 * 心智圖第二批修正（2026-12-02 使用者回報）：
 *   1. 科判講記換到只有大綱的文章（或反過來），心智圖留著上一部的圖：節點依 id 快取，換資料沒清。
 *   2. 選取的框滑過時被陰影蓋掉，滑鼠移開才看得到。
 *   3. 經文不超過三行就不顯示折疊鈕。
 *   4. 顏色每一層都分色（原本只有第一層）。
 *   5. Esc 離開心智圖（焦點不在心智圖裡也一樣；說明卡開著先收說明卡）。
 */
const { test, describe, before, after } = require('node:test');
const assert = require('node:assert/strict');
const { spawn } = require('node:child_process');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const MM = require('../kepan-mindmap.js');

const ROOT_DIR = path.resolve(__dirname, '..');
const SRC = fs.readFileSync(path.join(ROOT_DIR, 'kepan-mindmap.js'), 'utf8');
const CSS = fs.readFileSync(path.join(ROOT_DIR, 'style.css'), 'utf8');

describe('結構與純函式', () => {
  test('colorIndex：根的子科依序分色；更深的科＝父色＋兄弟序號，第一個子科沿用父色，六色循環', () => {
    // 0 → 1,2 ; 1 → 3,4,5 ; 3 → 6,7
    const N = [{ p: -1, k: [1, 2] }, { p: 0, k: [3, 4, 5] }, { p: 0, k: [] }, { p: 1, k: [6, 7] }, { p: 1, k: [] }, { p: 1, k: [] }, { p: 3, k: [] }, { p: 3, k: [] }];
    assert.equal(MM.colorIndex(N, 0, 1), 0);
    assert.equal(MM.colorIndex(N, 0, 2), 1);
    assert.equal(MM.colorIndex(N, 0, 3), 0, '第一個子科沿用父色');
    assert.equal(MM.colorIndex(N, 0, 4), 1);
    assert.equal(MM.colorIndex(N, 0, 5), 2);
    assert.equal(MM.colorIndex(N, 0, 7), 1);
    assert.equal(MM.colorIndex(N, 1, 4), 1, '聚焦到 1 時，1 的子科依序分色');
    const wide = [{ p: -1, k: Array.from({ length: 8 }, (_, i) => i + 1) }, ...Array.from({ length: 8 }, () => ({ p: 0, k: [] }))];
    assert.equal(MM.colorIndex(wide, 0, 7), 0, '第 7 個循環回 0');
  });
  test('換資料時清掉快取的節點、選取與動作列', () => {
    assert.match(SRC, /for \(const e of M\.els\.values\(\)\) \{ e\.d\.remove\(\); if \(e\.tg\) e\.tg\.remove\(\); \}\n    M\.els\.clear\(\);/);
  });
  test('滑過時選取、目前位置、朗讀中的框留著', () => {
    assert.match(CSS, /\.mm-node\.is-sel:hover \{ box-shadow: 0 0 0 2px var\(--accent\)/);
    assert.match(CSS, /\.mm-node\.is-here:hover \{/);
  });
  test('三行以內不顯示折疊鈕；Esc 由 document 接住', () => {
    assert.match(CSS, /\.mm-leaf\.is-short \.mm-fold \{ display: none; \}/);
    assert.match(SRC, /if \(!M\.on \|\| e\.key !== 'Escape' \|\| e\.defaultPrevented \|\| e\.isComposing\) return;/);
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


const CN = ['', '一', '二', '三', '四', '五', '六', '七', '八', '九', '十'];
function writeCorpus(root) {
  const k = path.join(root, '講記');
  fs.mkdirSync(k, { recursive: true });
  for (let i = 1; i <= 5; i++) {
    const L = [];
    if (i === 1) L.push('## 甲一、總科（分五科）');
    L.push(`## 乙${CN[i]}、第${i}篇（分四科）`);
    for (let j = 1; j <= 8; j++) L.push(`### 丙${CN[j]}、第${i}之${j}`, '', j === 8 ? '> ' + '經文很長，'.repeat(60) : `> 第${i}篇第${j}科的經文`, '', `第${i}之${j}的講解。`, '');
    fs.writeFileSync(path.join(k, `講記T${i}.md`), '---\ntitle: "測試講記"\n---\n' + L.join('\n') + '\n');
  }
  const o = path.join(root, '經');
  fs.mkdirSync(o, { recursive: true });
  for (const [name, n] of [['甲經', 3], ['乙經', 5]]) {
    const L = [`# ${name}`, ''];
    for (let i = 1; i <= n; i++) L.push(`## ${name}第${i}品`, '', `${name}第${i}品的內文。`, '');
    fs.writeFileSync(path.join(o, `${name}.md`), L.join('\n') + '\n');
  }
}

describe('心智圖第二批修正：瀏覽器實測', () => {
  const pw = loadPlaywright();
  const skip = !pw ? '未安裝 playwright' : false;
  let child = null, port = 0, tmp = '', browser = null;
  before(async () => {
    if (skip) return;
    try { browser = await pw.chromium.launch(); } catch (_) { browser = null; return; }
    tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'mdw-mm-fix2-'));
    const mdRoot = path.join(tmp, 'vault');
    writeCorpus(mdRoot);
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

  const KEPAN = '講記/講記T2.md', OUT_A = '經/甲經.md', OUT_B = '經/乙經.md';
  async function page0(t, file, viewport = { width: 1280, height: 800 }) {
    if (!browser) { t.skip('無法啟動 Chromium'); return null; }
    const ctx = await browser.newContext({ viewport, serviceWorkers: 'block' });
    await ctx.addInitScript(() => localStorage.setItem('mdw-mindmap-intro-v1', '1'));
    const page = await ctx.newPage();
    const errs = [];
    page.on('pageerror', e => { if (!/sandboxed/.test(e.message)) errs.push(e.message); });
    await page.goto(`http://127.0.0.1:${port}/?file=${encodeURIComponent(file)}`, { waitUntil: 'networkidle' });
    await page.addStyleTag({ content: '#adminSetupOverlay{display:none!important}' });
    await ready(page, file);
    return { ctx, page, errs };
  }
  const ready = (page, file) => page.waitForFunction(f => {
    const o = window.mdwOutline && window.mdwOutline();
    if (!o || o.file !== f) return false;
    return f.startsWith('講記') ? document.body.classList.contains('has-kepan') : !document.body.classList.contains('has-kepan');
  }, file, { timeout: 15000 });
  async function openMap(page) { await page.evaluate(() => window.MdwMindmap.open({})); await page.waitForTimeout(900); }
  /** 圖上每一個框的字都要是目前這份資料的（科名或標題），不能留著上一部的 */
  const probe = page => page.evaluate(() => {
    const M = window.MdwMindmap._state, bad = [];
    for (const [id, e] of M.els) {
      const n = M.N[id];
      const want = id === 0 ? M.payload.title : n.t.replace(/（.*$/, '');
      if (!e.d.textContent.includes(want.slice(0, 4))) bad.push(`${id}:${e.d.textContent.slice(0, 12)}≠${want}`);
    }
    const act = document.getElementById('mmAct');
    return { on: M.on, src: M.src, n: M.els.size, bad, act: act.hidden ? '' : document.getElementById('mmActLbl').textContent };
  });

  const combos = [['科判→大綱', KEPAN, OUT_A], ['大綱→科判', OUT_A, KEPAN], ['大綱→大綱', OUT_A, OUT_B]];
  for (const [name, from, to] of combos) {
    for (const keepOpen of [false, true]) {
      test(`${name}（心智圖${keepOpen ? '開著' : '關著'}換篇）：再打開是新的圖`, { skip }, async (t) => {
        const h = await page0(t, from); if (!h) return;
        const { page } = h;
        try {
          await openMap(page);
          const a = await probe(page);
          assert.equal(a.bad.length, 0);
          await page.evaluate(() => { const M = window.MdwMindmap._state; const id = [...M.els.keys()].find(i => i > 0); document.querySelector(`.mm-node[data-id="${id}"]`).click(); });
          await page.waitForTimeout(300);
          if (!keepOpen) await page.click('#mmClose');
          await page.evaluate(f => window.mdwOpenFile(f), to);
          await ready(page, to);
          await page.waitForTimeout(1200);
          assert.equal((await probe(page)).on, false, '換篇後舊圖關掉');
          await openMap(page);
          const b = await probe(page);
          assert.equal(b.on, true);
          assert.equal(b.src, to.startsWith('講記') ? 'kepan' : 'outline');
          assert.ok(b.n >= 3, `畫出新圖（${b.n}）`);
          assert.deepEqual(b.bad, [], '沒有上一部留下的框');
          assert.ok(!/丙|第2之/.test(b.act) || to.startsWith('講記'), `動作列不是上一部的（${b.act}）`);
          assert.deepEqual(h.errs, []);
        } finally { await h.ctx.close(); }
      });
    }
  }

  test('選取的框：點下去、滑鼠還在上面時就看得到', { skip }, async (t) => {
    const h = await page0(t, KEPAN); if (!h) return;
    const { page } = h;
    try {
      await openMap(page);
      // 畫面裡看得到的一個科（不是根）
      const pt = await page.evaluate(() => {
        const s = document.getElementById('mmStage').getBoundingClientRect();
        for (const [id, e] of window.MdwMindmap._state.els) {
          if (!id) continue;
          const r = e.d.getBoundingClientRect(), x = r.left + Math.min(20, r.width / 2), y = r.top + Math.min(14, r.height / 2);
          if (x > s.left + 10 && x < s.right - 80 && y > s.top + 10 && y < s.bottom - 80 && document.elementFromPoint(x, y)?.closest('.mm-node') === e.d) return { id, x, y };
        }
        return null;
      });
      assert.ok(pt, '畫面裡有科');
      const sel = `.mm-node[data-id="${pt.id}"]`;
      await page.mouse.move(pt.x, pt.y);
      await page.mouse.click(pt.x, pt.y);
      await page.waitForTimeout(250);
      const bs = await page.$eval(sel, d => ({ sel: d.classList.contains('is-sel'), bs: getComputedStyle(d).boxShadow, hover: d.matches(':hover') }));
      assert.ok(bs.sel && bs.hover, '已選取且滑鼠在上面');
      assert.match(bs.bs, /0px 0px 0px 2px/, `選取框要在（${bs.bs}）`);
    } finally { await h.ctx.close(); }
  });

  test('經文三行以內沒有折疊鈕，長的有', { skip }, async (t) => {
    const h = await page0(t, KEPAN); if (!h) return;
    const { page } = h;
    try {
      await openMap(page);
      await page.click('#mmMore'); await page.waitForTimeout(1200);
      const r = await page.evaluate(() => [...document.querySelectorAll('.mm-leaf:not(.no-sut)')].map(d => ({ long: d.textContent.includes('經文很長'), fold: getComputedStyle(d.querySelector('.mm-fold')).display !== 'none' })));
      assert.ok(r.some(x => x.long) && r.some(x => !x.long), '長短都有畫出來');
      for (const x of r) assert.equal(x.fold, x.long, x.long ? '長經文要有折疊鈕' : '短經文不要折疊鈕');
    } finally { await h.ctx.close(); }
  });

  test('每一層都分色：同一個父科的子科顏色不同', { skip }, async (t) => {
    const h = await page0(t, KEPAN); if (!h) return;
    const { page } = h;
    try {
      await openMap(page);
      await page.click('#mmMore'); await page.waitForTimeout(900);
      const r = await page.evaluate(() => {
        const M = window.MdwMindmap._state, out = [];
        for (const [id] of M.els) {
          const n = M.N[id];
          if (n.k.length < 2 || !n.k.every(k => M.els.has(k))) continue;
          out.push(new Set(n.k.slice(0, 6).map(k => M.els.get(k).d.style.getPropertyValue('--c'))).size === Math.min(6, n.k.length));
        }
        return out;
      });
      assert.ok(r.length >= 2, '至少兩層有多個子科');
      assert.ok(r.every(Boolean), '兄弟之間各不同色');
    } finally { await h.ctx.close(); }
  });

  test('Esc：說明卡開著先收；點過空白畫布（焦點不在圖裡）也能離開，焦點回到打開前', { skip }, async (t) => {
    const h = await page0(t, KEPAN); if (!h) return;
    const { page } = h;
    try {
      await page.focus('#kepanMindmapBtn').catch(() => {});
      const opener = await page.evaluate(() => document.activeElement && document.activeElement.id);
      await openMap(page);
      await page.click('#mmHelpBtn'); await page.waitForTimeout(200);
      await page.keyboard.press('Escape'); await page.waitForTimeout(150);
      assert.equal(await page.evaluate(() => document.getElementById('mmIntro').hidden), true, '先收說明卡');
      assert.equal(await page.evaluate(() => window.MdwMindmap._state.on), true, '心智圖還開著');
      await page.evaluate(() => document.activeElement.blur());
      await page.keyboard.press('Escape'); await page.waitForTimeout(200);
      assert.equal(await page.evaluate(() => window.MdwMindmap._state.on), false, 'Esc 離開');
      if (opener) assert.equal(await page.evaluate(() => document.activeElement && document.activeElement.id), opener, '焦點回到打開前');
    } finally { await h.ctx.close(); }
  });
});
