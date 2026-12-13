/**
 * @file tests/test-mindmap-explain-panel.test.js
 *
 * 心智圖解釋欄（2026-12-13，使用者選方案 C）：框裡只放經文，末端科框下掛「解釋」標籤（字數只給讀螢幕與預覽）；
 * 點標籤、動作列「解釋」或 E 打開解釋欄讀全文（桌機右側欄、手機底部抽屜），換科跟著換，Esc 關閉。
 * 同一批也加了搜尋框旁的「‹ 3／12 ›」上一個／下一個搜尋結果（Shift＋Enter 上一個）。
 */
const { test, describe, before, after } = require('node:test');
const assert = require('node:assert/strict');
const { spawn } = require('node:child_process');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const X = require('../mindmap-explain.js');

const ROOT_DIR = path.resolve(__dirname, '..');
const SRC = fs.readFileSync(path.join(ROOT_DIR, 'kepan-mindmap.js'), 'utf8');
const XSRC = fs.readFileSync(path.join(ROOT_DIR, 'mindmap-explain.js'), 'utf8');

describe('mindmap-explain.js 純函式', () => {
  test('字數加千分位、標籤文字', () => {
    assert.equal(X.fmtCount(3343), '3,343');
    assert.equal(X.fmtCount(146025), '146,025');
    assert.equal(X.fmtCount(95), '95');
    assert.equal(X.badgeText('解釋', 3343), '解釋 3,343 字');
    assert.equal(X.badgeText('整節', 12), '整節 12 字');
  });
  test('朗讀到第幾行 → 正在念的那一段', () => {
    const P = [{ l: 10 }, { l: 14 }, { l: 20 }];
    assert.equal(X.paraAt(P, 9), -1);
    assert.equal(X.paraAt(P, 10), 0);
    assert.equal(X.paraAt(P, 15), 1);
    assert.equal(X.paraAt(P, 99), 2);
    assert.equal(X.paraAt([], 5), -1);
  });
  test('抽屜高度：太低就關，最高 92%', () => {
    assert.equal(X.sheetFrac(100, 1000), 0);
    assert.equal(X.sheetFrac(250, 1000), 0.3);
    assert.equal(X.sheetFrac(600, 1000), 0.6);
    assert.equal(X.sheetFrac(990, 1000), 0.92);
  });
  test('桌機滑鼠停留 0.6 秒才浮出開頭；側欄／抽屜的判斷同註腳預覽', () => {
    assert.equal(X.TIP_DELAY_MS, 600);
    assert.match(XSRC, /matchMedia\('\(max-width: 768px\), \(pointer: coarse\) and \(orientation: portrait\)'\)/);
  });
});

describe('kepan-mindmap.js 接線', () => {
  test('搜尋：‹ › 鈕、Shift＋Enter 上一個、nextHit 頭尾相接', () => {
    for (const id of ['mmHitNav', 'mmHitPrev', 'mmHitNext', 'mmHitPos']) assert.match(SRC, new RegExp(`id="${id}"`));
    assert.match(SRC, /nextHit\(e\.shiftKey \? -1 : 1\)/);
    assert.match(SRC, /M\.hitIdx = \(M\.hitIdx \+ d \+ M\.hits\.length\) % M\.hits\.length;/);
  });
  test('Esc 先關解釋欄（在取消選字之後、離開心智圖之前）', () => {
    const i = SRC.indexOf('function escape() {');
    const body = SRC.slice(i, SRC.indexOf('\n  }\n', i));
    assert.ok(body.indexOf('clearSel()') < body.indexOf('xp.close()') && body.indexOf('xp.close()') < body.indexOf('\n    close();'));
  });
  test('欄裡選字也走心智圖的選字動作列', () => {
    assert.match(SRC, /closest\('\.mm-sut, \.mm-xp-sut, \.mm-xp-x'\)/);
  });
});

describe('標籤不壓到框內文字（2026-12-13）', () => {
  const CSS = fs.readFileSync(path.join(ROOT_DIR, 'style.css'), 'utf8');
  test('解釋開著時所有末端科（含沒經文的）框底留空間；標籤往外移', () => {
    assert.match(CSS, /\.mm\.mm-explain \.mm-leaf \{ padding-bottom: 22px; \}/);
    assert.match(CSS, /\.mm\.mm-explain\.mm-vert\.mm-notext \.mm-leaf \{ min-width: 52px; \}/);
    assert.match(CSS, /\.mm\.mm-explain:not\(\.mm-vert\) \.mm-leaf \{[^}]*padding-right:/);
    assert.match(CSS, /\.mm-xb \{\s*position: absolute; left: 50%; bottom: 0; transform: translate\(-50%, 60%\)/);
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
const LONG = '這是很長的講解。'.repeat(120);   // 960 字，超過舊的 600 字上限
function writeCorpus(root) {
  const k = path.join(root, '講記');
  fs.mkdirSync(k, { recursive: true });
  const L = ['# 金剛經講記', ''];
  for (let a = 1; a <= 3; a++) {
    L.push(`## 甲${CN[a]}、第${a}分（分三）`, '', `甲${a}的總說。`, '');
    for (let b = 1; b <= 3; b++) {
      L.push(`### 乙${CN[b]}、第${a}之${b}科（分四）`);
      for (let d = 1; d <= 4; d++) {
        const x = `${a}${b}${d}`;
        L.push(`#### 丙${CN[d]}、第${x}`, '', `> 經文${x}：如是我聞。`, '', `第一段${x}。${x === '111' ? LONG : ''}`, '', `第二段${x}。`, '');
      }
    }
  }
  fs.writeFileSync(path.join(k, '金剛經講記.md'), L.join('\n') + '\n');
}

describe('心智圖解釋欄：瀏覽器實測', () => {
  const pw = loadPlaywright();
  const skip = !pw ? '未安裝 playwright' : false;
  let child = null, port = 0, tmp = '', browser = null;
  before(async () => {
    if (skip) return;
    try { browser = await pw.chromium.launch(); } catch (_) { browser = null; return; }
    tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'mdw-mm-xp-'));
    const mdRoot = path.join(tmp, 'vault');
    writeCorpus(mdRoot);
    ({ child, port } = await startServer({
      MDW_DEPLOY_TARGET: 'win-app', PORT: '0', HOST: '127.0.0.1',
      MDW_USER_DATA: tmp, CONFIG_PATH: path.join(tmp, 'config.json'),
      LOG_DIR: path.join(tmp, 'logs'), INDEX_DIR: path.join(tmp, 'index'),
      MD_ROOT: mdRoot, DICTIONARY_ENABLED: 'false',
      MDW_RENDER_POOL_SIZE: '1', MDW_INDEX_POOL_SIZE: '1'
    }));
  });
  after(async () => {
    if (browser) await browser.close().catch(() => {});
    await stopServer(child);
    if (tmp) { try { fs.rmSync(tmp, { recursive: true, force: true }); } catch (_) {} }
  });

  async function setup(t, viewport, touch) {
    if (!browser) { t.skip('無法啟動 Chromium'); return null; }
    const ctx = await browser.newContext({ viewport, serviceWorkers: 'block', hasTouch: !!touch, isMobile: !!touch });
    await ctx.addInitScript(() => localStorage.setItem('mdw-mindmap-intro-v1', '1'));
    const page = await ctx.newPage();
    const errs = [];
    page.on('pageerror', e => { if (!/sandboxed/.test(e.message)) errs.push(e.message); });
    await page.goto(`http://127.0.0.1:${port}/?file=${encodeURIComponent('講記/金剛經講記.md')}`, { waitUntil: 'networkidle' });
    await page.addStyleTag({ content: '#adminSetupOverlay{display:none!important}' });
    await page.waitForFunction(() => document.body.classList.contains('has-kepan'), null, { timeout: 15000 });
    await page.evaluate(() => window.MdwMindmap.open({}));
    // 手機預設少一層：末端科還沒畫出來就多開一層
    for (let i = 0; i < 3 && !(await page.evaluate(() => [...document.querySelectorAll('.mm-node.mm-leaf')].some(d => d.textContent.includes('第111')))); i++) {
      await page.evaluate(() => document.getElementById('mmMore').click());
      await page.waitForTimeout(600);
    }
    await page.waitForFunction(() => [...document.querySelectorAll('.mm-xb')].some(b => !b.hidden), null, { timeout: 10000 });
    return { ctx, page, errs };
  }
  const xpState = page => page.evaluate(() => {
    const x = document.getElementById('mmXp');
    return {
      open: !x.hidden, sheet: x.classList.contains('is-sheet'), t: document.getElementById('mmXpT').textContent,
      n: document.getElementById('mmXpN').textContent, paras: [...x.querySelectorAll('#mmXpX p')].map(p => p.textContent.slice(0, 6)),
      sut: document.getElementById('mmXpSut').textContent, act: document.getElementById('mmAct').hidden, sel: window.MdwMindmap._state.sel
    };
  });
  // 點「第111」框下的標籤
  const clickBadge = page => page.evaluate(() => {
    const nd = [...document.querySelectorAll('.mm-node.mm-leaf')].find(d => d.textContent.includes('第111'));
    nd.querySelector('.mm-xb').click();
  });

  test('桌機：標籤、右側欄全文、換科跟著換、Esc 關閉、E 打開', { skip }, async (t) => {
    const h = await setup(t, { width: 1280, height: 800 }); if (!h) return;
    const { page } = h;
    try {
      const badges = await page.evaluate(() => [...document.querySelectorAll('.mm-xb')].filter(b => !b.hidden).map(b => [b.textContent, b.getAttribute('aria-label')]));
      assert.ok(badges.every(([t]) => t === '解釋'), '標籤只寫「解釋」，不寫字數：' + JSON.stringify(badges));
      assert.ok(badges.some(([, a]) => a === '解釋 974 字，打開解釋欄'), '字數留給讀螢幕：' + JSON.stringify(badges));
      assert.equal(await page.evaluate(() => document.querySelectorAll('.mm-x').length), 0, '框裡不再放解釋');
      const w0 = await page.evaluate(() => document.getElementById('mmStage').clientWidth);
      await clickBadge(page);
      await page.waitForFunction(() => document.querySelectorAll('#mmXpX p[data-l]').length > 0);
      let s = await xpState(page);
      assert.equal(s.open, true); assert.equal(s.sheet, false);
      assert.equal(s.t, '第111'); assert.equal(s.n, '解釋 974 字');
      assert.equal(s.sut, '經文111：如是我聞。');
      assert.deepEqual(s.paras, ['第一段111', '第二段111']);
      assert.ok(await page.evaluate(() => document.getElementById('mmStage').clientWidth) < w0 - 300, '桌機側欄讓圖面變窄');
      assert.ok(await page.evaluate(() => document.querySelector('.mm-xb.is-on') !== null), '這一科的標籤亮起來');
      await page.click('#mmXpNext');
      await page.waitForFunction(() => document.getElementById('mmXpT').textContent === '第112');
      await page.waitForFunction(() => document.querySelectorAll('#mmXpX p[data-l]').length === 2);
      s = await xpState(page);
      assert.deepEqual(s.paras, ['第一段112', '第二段112']);
      await page.keyboard.press('Escape');
      assert.equal((await xpState(page)).open, false);
      assert.equal(await page.evaluate(() => window.MdwMindmap._state.on), true, 'Esc 只關解釋欄');
      await page.keyboard.press('e');
      await page.waitForTimeout(300);
      assert.equal((await xpState(page)).open, true, 'E 打開');
      assert.deepEqual(h.errs, []);
    } finally { await h.ctx.close(); }
  });

  test('科判列表只放科判與經文論文，不接解釋（2026-12-14）', { skip }, async (t) => {
    const h = await setup(t, { width: 1280, height: 800 }); if (!h) return;
    const { page } = h;
    try {
      const reqs = [];
      page.on('request', r => { if (/[?&]explain=1\b/.test(r.url())) reqs.push(r.url()); });
      await page.evaluate(() => document.getElementById('mmOutline').click()); // 在 ⋯ 選單裡
      await page.waitForFunction(() => [...document.querySelectorAll('#mmOutlineBox .mm-ol-sut')].some(p => p.textContent.includes('經文111')));
      await page.waitForTimeout(800);
      const st = await page.evaluate(() => ({
        sut: [...document.querySelectorAll('#mmOutlineBox .mm-ol-sut')].map(p => p.textContent),
        exp: document.querySelectorAll('#mmOutlineBox .mm-ol-exp').length,
        text: document.getElementById('mmOutlineBox').textContent
      }));
      assert.ok(st.sut.some(x => x === '經文111：如是我聞。'), '經文照舊：' + JSON.stringify(st.sut));
      assert.equal(st.exp, 0, '沒有解釋段落');
      assert.doesNotMatch(st.text, /第一段111/, '列表裡看不到解釋的字');
      assert.deepEqual(reqs, [], '不再抓 600 字解釋');
      assert.deepEqual(h.errs, []);
    } finally { await h.ctx.close(); }
  });

  test('標籤不蓋到框內經文、科名（桌機、手機）', { skip }, async (t) => {
    for (const [vp, touch] of [[{ width: 1280, height: 800 }, 0], [{ width: 375, height: 760 }, 1]]) {
      const h = await setup(t, vp, touch); if (!h) return;
      try {
        const worst = await h.page.evaluate(() => {
          let w = -Infinity;
          for (const n of document.querySelectorAll('.mm-node.mm-leaf')) {
            const b = n.querySelector('.mm-xb');
            if (!b || b.hidden) continue;
            const br = b.getBoundingClientRect();
            const it = document.createTreeWalker(n, NodeFilter.SHOW_TEXT);
            for (let x; (x = it.nextNode());) {
              if (b.contains(x) || !x.nodeValue.trim()) continue;
              const rg = document.createRange(); rg.selectNodeContents(x);
              for (const rc of rg.getClientRects()) if (rc.width && rc.right > br.left && rc.left < br.right) w = Math.max(w, rc.bottom - br.top);
            }
          }
          return w;
        });
        assert.ok(worst < 0, `標籤蓋到框內文字 ${worst}px（${vp.width}）`);
        // 藏經文後框最窄：相鄰兩科的標籤不能疊在一起
        await h.page.evaluate(() => document.getElementById('mmSutra').click());
        await h.page.waitForTimeout(500);
        const gap = await h.page.evaluate(() => {
          const bs = [...document.querySelectorAll('.mm-xb')].filter(b => !b.hidden).map(b => b.getBoundingClientRect());
          let g = Infinity;
          for (let i = 0; i < bs.length; i++) for (let j = i + 1; j < bs.length; j++) {
            const a = bs[i], c = bs[j];
            if (Math.abs(a.top - c.top) > a.height) continue;
            g = Math.min(g, Math.max(a.left, c.left) - Math.min(a.right, c.right));
          }
          return g;
        });
        assert.ok(gap > 0, `藏經文時相鄰標籤疊在一起 ${gap}px（${vp.width}）`);
      } finally { await h.ctx.close(); }
    }
  });

  test('手機：底部抽屜取代動作列；Esc 關閉', { skip }, async (t) => {
    const h = await setup(t, { width: 375, height: 760 }, true); if (!h) return;
    const { page } = h;
    try {
      await clickBadge(page);
      await page.waitForFunction(() => document.querySelectorAll('#mmXpX p[data-l]').length > 0);
      const s = await xpState(page);
      assert.equal(s.open, true); assert.equal(s.sheet, true);
      assert.equal(s.act, true, '抽屜開著時底部動作列收起');
      const box = await page.evaluate(() => { const r = document.getElementById('mmXp').getBoundingClientRect(); return { top: r.top, bottom: r.bottom, h: innerHeight }; });
      assert.ok(Math.abs(box.bottom - box.h) < 2 && box.top > box.h * 0.3, JSON.stringify(box));
      await page.keyboard.press('Escape');
      const s2 = await xpState(page);
      assert.equal(s2.open, false);
      assert.equal(s2.act, false, '關掉後動作列回來');
      assert.deepEqual(h.errs, []);
    } finally { await h.ctx.close(); }
  });

  test('搜尋：‹ 1／N › 前後跳、Shift＋Enter 上一個、清空就收起', { skip }, async (t) => {
    const h = await setup(t, { width: 1280, height: 800 }); if (!h) return;
    const { page } = h;
    try {
      const nav = () => page.evaluate(() => ({ hidden: document.getElementById('mmHitNav').hidden, pos: document.getElementById('mmHitPos').textContent, sel: window.MdwMindmap._state.sel }));
      assert.equal((await nav()).hidden, true);
      await page.fill('#mmSearch', '之');
      await page.waitForFunction(() => !document.getElementById('mmHitNav').hidden);
      const a = await nav();
      assert.equal(a.pos, '1／9');
      await page.click('#mmHitNext');
      const b = await nav();
      assert.equal(b.pos, '2／9'); assert.notEqual(b.sel, a.sel);
      await page.click('#mmHitPrev');
      assert.equal((await nav()).pos, '1／9');
      await page.click('#mmHitPrev');
      assert.equal((await nav()).pos, '9／9', '頭尾相接');
      await page.focus('#mmSearch');
      await page.keyboard.press('Shift+Enter');
      assert.equal((await nav()).pos, '8／9');
      await page.keyboard.press('Enter');
      assert.equal((await nav()).pos, '9／9');
      await page.fill('#mmSearch', '');
      await page.waitForTimeout(400);
      assert.equal((await nav()).hidden, true);
      assert.deepEqual(h.errs, []);
    } finally { await h.ctx.close(); }
  });
});
