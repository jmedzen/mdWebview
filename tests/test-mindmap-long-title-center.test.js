/**
 * @file tests/test-mindmap-long-title-center.test.js
 *
 * 心智圖兩個修正（2026-12-02）：
 *   a. 超長科名／大綱標題：直排時科名不能縮，文字溢出框外、壓到展開圓點。框要跟著長大（直排往左多折幾行），
 *      橫排、直排、桌機、手機 375、科判與大綱都不可溢出。
 *   b. 展開後置中：末端科經文是展開後才抓的，抓到後框變大、整張圖重排，原本的置中就歪了。
 *      要用經文放進去後的大小置中；切換經文全文／折疊、經文開關後也要再對一次。讀者自己拖動後就不再搶畫面。
 *
 * 結構檢查一定跑；真瀏覽器（Playwright）裝得起來才跑。
 */
const { test, describe, before, after } = require('node:test');
const assert = require('node:assert/strict');
const { spawn } = require('node:child_process');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const ROOT_DIR = path.resolve(__dirname, '..');
const MM_JS = fs.readFileSync(path.join(ROOT_DIR, 'kepan-mindmap.js'), 'utf8');
const CSS = fs.readFileSync(path.join(ROOT_DIR, 'style.css'), 'utf8');

describe('心智圖長科名與置中：結構', () => {
  test('直排時科名可以縮（其他子元素仍不縮）', () => {
    assert.match(CSS, /\.mm-vert \.mm-node > \*, \.mm-vert \.mm-hd > \* \{ flex-shrink: 0; \}\s*\n(?:\/\*[^*]*\*\/\s*\n)?\.mm-vert \.mm-t \{ flex-shrink: 1; min-height: 0;/,
      '.mm-vert .mm-t 要排在 flex-shrink:0 之後覆蓋它');
  });
  test('置中目標：經文抓到、折疊鈕、經文開關都會重新置中', () => {
    assert.match(MM_JS, /else if \(!M\.pending\.size && !M\.xpending\.size\) reaim\(\);/, '經文抓回來後重新置中');
    assert.match(MM_JS, /M\.folded\.add\(id\); render\(true\); reaim\(\);/, '折疊鈕後重新置中');
    assert.match(MM_JS, /if \(!reaim\(\) && M\.sel && M\.pos\.has\(M\.sel\)\) center\(M\.sel\);/, '經文開關後重新置中');
    assert.match(MM_JS, /function aimValid\(\) \{ return !!\(M\.aim && M\.userMoveAt <= M\.aim\.at/, '讀者拖動後就不再搶畫面');
    assert.match(MM_JS, /if \(blockPending\(id\)\) \{ M\.aimTimer = setTimeout\(reaim, AIM_WAIT_MS\); return; \}/, '展開時先等經文');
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
// 使用者回報的那一科（34 字）、科判能認得的最長（40 字），大綱標題沒有長度限制（80 字以上）
const LONG = '（十）色及眾生身摶取中觀破相應行住（為離於影像相自在中無巧便）';
const XL = '此科判標題刻意寫得非常長用來測試心智圖節點在橫排與直排時能否把整段文字收進框內';
const XXL = '這是大綱模式的超長標題刻意寫到八十個字以上用來測試心智圖節點能否把整段文字完整收進框內而不溢出也不壓到展開圓點與連線並且在手機寬度下也一樣正常顯示不會跑出框外';
const SUTRA = '爾時世尊從三昧安詳而起，告舍利弗：諸佛智慧甚深無量，其智慧門難解難入。';

function writeCorpus(dir) {
  fs.mkdirSync(dir, { recursive: true });
  const L = ['---', 'title: "長科名測試"', '---', '# 長科名測試', '## 甲一、序分（分四科）', '', '經文甲一。', ''];
  for (let i = 1; i <= 4; i++) {
    L.push(`### 乙${CN[i]}、${i === 2 ? XL : i === 3 ? LONG : '第' + i + '科'}（分三科）`, '', '講解。', '');
    for (let j = 1; j <= 3; j++) {
      L.push(`#### 丙${CN[j]}、${j === 2 ? LONG : '第' + i + '之' + j + '科'}（分三科）`, '', '講解。', '');
      for (let k = 1; k <= 3; k++) {
        L.push(`##### 丁${CN[k]}、${k === 1 ? XL : '第' + i + '之' + j + '之' + k}`, '', `> ${SUTRA.repeat(k === 3 ? 6 : 2)}`, '', '講解。', '');
      }
    }
  }
  L.push('## 甲二、流通分', '', '經文。');
  fs.writeFileSync(path.join(dir, '長科名.md'), L.join('\n') + '\n');
  const O = ['# 長大綱測試', ''];
  for (let i = 1; i <= 3; i++) {
    O.push(`## ${i === 2 ? XXL : '第' + i + '章'}`, '', '本章說明。', '');
    for (let j = 1; j <= 3; j++) O.push(`### ${j === 1 ? XXL : '第' + i + '之' + j + '節'}`, '', '這是一段講解內文，'.repeat(j === 3 ? 30 : 6), '');
  }
  fs.writeFileSync(path.join(dir, '長大綱.md'), O.join('\n') + '\n');
}

/** 每個節點：科名、科判字、標頭有沒有超出框；展開圓點有沒有壓到框 */
function probeOverflow() {
  const M = window.MdwMindmap._state, bad = [];
  for (const [id, e] of M.els) {
    const r = e.d.getBoundingClientRect();
    for (const ch of e.d.querySelectorAll('.mm-t, .mm-m, .mm-hd')) {
      const q = ch.getBoundingClientRect();
      if (q.bottom > r.bottom + 1 || q.right > r.right + 1 || q.left < r.left - 1 || q.top < r.top - 1) bad.push(`${id} ${ch.className} 超出框`);
    }
    if (e.tg) {
      const q = e.tg.getBoundingClientRect();
      if (q.top < r.bottom - 1 && q.bottom > r.top + 1 && q.left < r.right - 1 && q.right > r.left + 1) bad.push(`${id} 展開圓點壓到框`);
    }
  }
  return { n: M.els.size, bad };
}

/** 置中目標那一塊（這一科＋看得到的子科）在畫面上的中心，與畫面中心的差 */
function probeCenter(id) {
  const M = window.MdwMindmap._state;
  let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
  const stack = [id];
  while (stack.length) {
    const x = stack.pop(), e = M.els.get(x);
    if (!e) continue;
    const r = e.d.getBoundingClientRect();
    x0 = Math.min(x0, r.left); y0 = Math.min(y0, r.top); x1 = Math.max(x1, r.right); y1 = Math.max(y1, r.bottom);
    if (e.d.getAttribute('aria-expanded') === 'true') stack.push(...M.N[x].k);
  }
  const s = document.getElementById('mmStage').getBoundingClientRect();
  return { dx: (x0 + x1) / 2 - (s.left + s.width / 2), dy: (y0 + y1) / 2 - (s.top + s.height / 2), w: x1 - x0, h: y1 - y0 };
}

describe('心智圖長科名與置中：瀏覽器實測', () => {
  const pw = loadPlaywright();
  const skip = !pw ? '未安裝 playwright' : false;
  let child = null, port = 0, tmp = '', browser = null;

  before(async () => {
    if (skip) return;
    try { browser = await pw.chromium.launch(); } catch (_) { browser = null; return; }
    tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'mdw-mm-long-'));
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

  /** 打開心智圖；sutraDelay：/api/kepan/sutra 故意晚回（模擬慢網路） */
  async function open(t, { viewport, hz = false, outline = false, sutraDelay = 0 }) {
    if (!browser) { t.skip('無法啟動 Chromium'); return null; }
    const ctx = await browser.newContext({ viewport, serviceWorkers: 'block' });
    if (sutraDelay) await ctx.route(/\/api\/kepan\/sutra/, async r => { await new Promise(res => setTimeout(res, sutraDelay)); r.continue(); });
    await ctx.addInitScript(h => { localStorage.setItem('mdw-mindmap-v1', JSON.stringify(h ? { hz: true } : {})); localStorage.setItem('mdw-mindmap-intro-v1', '1'); }, hz);
    const page = await ctx.newPage();
    const file = encodeURIComponent('測試/' + (outline ? '長大綱.md' : '長科名.md'));
    await page.goto(`http://127.0.0.1:${port}/?file=${file}`, { waitUntil: 'networkidle' });
    await page.addStyleTag({ content: '#adminSetupOverlay{display:none!important}' });
    await page.waitForFunction(o => (o ? typeof window.mdwOutline === 'function' && !!window.mdwOutline() : document.body.classList.contains('has-kepan')), outline, { timeout: 15000 });
    await page.evaluate(o => window.MdwMindmap.open(o ? { src: 'outline' } : {}), outline);
    await page.waitForTimeout(sutraDelay + 900);
    return { ctx, page };
  }
  /** 展開 levels 到 4 層，讓長科名的末端科都畫出來 */
  async function allLevels(page) {
    await page.click('#mmMore');
    await page.waitForTimeout(900);
  }

  for (const [vpName, viewport] of [['桌機', { width: 1280, height: 800 }], ['手機375', { width: 375, height: 740 }]]) {
    for (const hz of [false, true]) {
      for (const outline of [false, true]) {
        const name = `${vpName} ${hz ? '橫排' : '直排'} ${outline ? '大綱' : '科判'}`;
        test(`${name}：超長標題收在框內，不壓到展開圓點`, { skip }, async (t) => {
          const h = await open(t, { viewport, hz, outline }); if (!h) return;
          try {
            await allLevels(h.page);
            const r = await h.page.evaluate(probeOverflow);
            assert.ok(r.n >= 10, `應畫出足夠的節點（${r.n}）`);
            const long = await h.page.evaluate(k => [...window.MdwMindmap._state.els.values()].filter(e => e.d.textContent.includes(k)).length, outline ? XXL.slice(0, 12) : XL.slice(0, 12));
            assert.ok(long >= 1, '超長標題的節點要畫出來');
            assert.deepEqual(r.bad, [], `${name} 有溢出：${r.bad.join('；')}`);
          } finally { await h.ctx.close(); }
        });
      }
    }
  }

  /** 找一個「子科都是末端科」的科，收起再用展開圓點打開 */
  async function expandLeafParent(page) {
    const id = await page.evaluate(() => {
      const M = window.MdwMindmap._state;
      return M.N.findIndex((n, i) => i > 0 && n.k.length && n.k.every(k => !M.N[k].k.length) && n.t.includes('第3之1科'));
    });
    assert.ok(id > 0, '找得到第 3 之 1 科');
    // 聚焦它的上一層，收起它；清掉經文快取，再打開時就像第一次展開，要重新抓經文
    const pid = await page.evaluate(i => window.MdwMindmap._state.N[i].p, id);
    await page.click(`.mm-node[data-id="${pid}"]`, { force: true });
    await page.waitForTimeout(450);
    await page.click('#mmFocus');
    await page.waitForTimeout(500);
    await page.click(`.mm-tog[data-tog="${id}"]`);
    await page.waitForTimeout(500);
    await page.evaluate(() => window.MdwMindmap._state.texts.clear());
    await page.click(`.mm-tog[data-tog="${id}"]`);
    return id;
  }

  for (const [label, delay] of [['經文 300ms 才回', 300], ['經文 1.5 秒才回（超過等待時間）', 1500]]) {
    for (const hz of [false, true]) {
      test(`${hz ? '橫排' : '直排'} ${label}：展開後用經文放進去的大小置中`, { skip }, async (t) => {
        const h = await open(t, { viewport: { width: 1280, height: 800 }, hz, sutraDelay: delay }); if (!h) return;
        try {
          const id = await expandLeafParent(h.page);
          await h.page.waitForTimeout(delay + 1200);
          const c = await h.page.evaluate(probeCenter, id);
          assert.ok(c.w > 200 && c.h > 100, `展開的一塊要有經文的大小（${Math.round(c.w)}×${Math.round(c.h)}）`);
          assert.ok(Math.abs(c.dx) <= 6 && Math.abs(c.dy) <= 6, `沒置中：偏 ${Math.round(c.dx)}, ${Math.round(c.dy)}`);

          // 折疊一則經文（框變小）：仍然置中
          await h.page.evaluate(i => { const M = window.MdwMindmap._state; M.els.get(M.N[i].k[2]).d.querySelector('.mm-fold').click(); }, id);
          await h.page.waitForTimeout(700);
          const c2 = await h.page.evaluate(probeCenter, id);
          assert.ok(Math.abs(c2.dx) <= 6 && Math.abs(c2.dy) <= 6, `折疊後沒置中：偏 ${Math.round(c2.dx)}, ${Math.round(c2.dy)}`);

          // 關掉經文：框全部變小，仍然置中
          await h.page.evaluate(() => { const b = document.querySelector('.mm-bar'); if (b && !b.classList.contains('is-more')) document.getElementById('mmMoreBtn')?.click(); });
          await h.page.click('#mmSutra');
          await h.page.waitForTimeout(700);
          const c3 = await h.page.evaluate(probeCenter, id);
          assert.ok(c3.h < c.h || c3.w < c.w, '關掉經文後整塊應變小');
          assert.ok(Math.abs(c3.dx) <= 6 && Math.abs(c3.dy) <= 6, `關掉經文後沒置中：偏 ${Math.round(c3.dx)}, ${Math.round(c3.dy)}`);
        } finally { await h.ctx.close(); }
      });
    }
  }

  test('展開後讀者自己拖動了：經文晚到時不再搶畫面', { skip }, async (t) => {
    const h = await open(t, { viewport: { width: 1280, height: 800 }, sutraDelay: 1500 }); if (!h) return;
    try {
      await expandLeafParent(h.page);
      await h.page.waitForTimeout(800);   // 已過等待時間、經文還沒到
      await h.page.mouse.move(100, 600);
      await h.page.mouse.down(); await h.page.mouse.move(180, 560, { steps: 4 }); await h.page.mouse.up();
      const before = await h.page.evaluate(() => { const M = window.MdwMindmap._state; return [M.tx, M.ty]; });
      await h.page.waitForTimeout(1500);
      const after = await h.page.evaluate(() => { const M = window.MdwMindmap._state; return [M.tx, M.ty]; });
      assert.deepEqual(after, before, '拖動後畫面不應被拉回');
    } finally { await h.ctx.close(); }
  });
});
