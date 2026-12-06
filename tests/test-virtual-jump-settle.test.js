/**
 * @file tests/test-virtual-jump-settle.test.js
 *
 * 大檔（虛擬捲動）點搜尋結果，第一次跳到的行常常不對、第二次才對（2026-12-06 回報）。
 *
 * 兩個原因：
 *  1. 科判系列講記第一次開檔時，/api/kepan 在跳行「之後」才回來，接著改繪科判標題
 *     （標題變高）並顯示黏性地標列；跳行的修正迴圈早已結束，目標行被推到畫面外
 *     （實測 4,224px）。第二次點時這些都已就緒，所以總是對的。
 *  2. 冷伺服器第一次產生深處的片段若超過 4 秒，安全計時器解鎖後 scrollToLineVirtual
 *     就直接放棄跳行，畫面停在別處。
 *
 * 修法：跳完後有一段穩定期，內文／地標列尺寸或字型變化時重新對齊，讀者一動手就停；
 * 安全計時器只解鎖捲動，不取消跳行。
 *
 * 結構斷言一定跑；真瀏覽器（Playwright）只在裝得起來時跑，否則略過。
 */
const { test, describe, before, after } = require('node:test');
const assert = require('node:assert/strict');
const { spawn } = require('node:child_process');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const ROOT_DIR = path.resolve(__dirname, '..');
const APP_JS = fs.readFileSync(path.join(ROOT_DIR, 'app.js'), 'utf8');

function fnBody(src, sig) {
  const start = src.indexOf(sig);
  if (start < 0) return '';
  let depth = 0;
  for (let i = src.indexOf('{', start); i < src.length; i++) {
    if (src[i] === '{') depth++;
    else if (src[i] === '}' && --depth === 0) return src.slice(start, i + 1);
  }
  return '';
}

describe('虛擬捲動跳行的穩定期：結構', () => {
  const body = fnBody(APP_JS, 'async function scrollToLineVirtual(');

  test('修正迴圈結束後進入穩定期，而非立即解鎖', () => {
    assert.ok(body.length > 1000);
    assert.match(body, /const settle = \(\) => \{/);
    assert.match(body, /attempt >= 3\) return settle\(\);/);
    assert.match(body, /new ResizeObserver\(/);
    assert.match(body, /getElementById\('kepanBar'\)/, '黏性地標列換高度也要重新對齊');
    assert.match(body, /loadingdone/, '網頁字型晚到也要重新對齊');
    assert.match(APP_JS, /const VIRTUAL_JUMP_SETTLE_MS = \d+;/);
  });

  test('讀者一捲動／點按／按鍵就結束跳行，不再拉回', () => {
    assert.match(body, /\['wheel', 'touchstart', 'mousedown'\]/);
    assert.match(body, /window\.addEventListener\('keydown', onUserMove, true\)/);
    assert.match(body, /lock\.userMoved = true; release\(\);/);
  });

  test('安全計時器只解鎖捲動，掛載完成後仍完成跳行', () => {
    assert.doesNotMatch(body, /if \(v\._jumpLock !== lock\) return; \/\/ superseded by a newer jump/,
      '不可因安全計時器解鎖就放棄跳行');
    assert.match(body, /const stillWanted = \(\) => v\._jumpSeq === seq && !lock\.userMoved/);
    assert.match(body, /clearTimeout\(safetyTimer\);/);
  });

  test('teardownVirtual 清掉進行中的跳行監看', () => {
    const td = fnBody(APP_JS, 'function teardownVirtual(');
    assert.match(td, /v\._jumpLock && v\._jumpLock\.cleanup\) v\._jumpLock\.cleanup\(\);/);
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

const CN = ['', '一', '二', '三'];
const LONG = '此科判標題刻意寫得很長以便路徑換成好幾行';
const CH = '如是我聞一時佛在舍衛國祇樹給孤獨園與大比丘眾千二百五十人俱皆是大阿羅漢眾所知識';

/** 超過 1 MB 的科判講記（走虛擬捲動），文件後段放一行搜尋目標。回傳目標行號。 */
function writeLargeSeries(dir) {
  fs.mkdirSync(dir, { recursive: true });
  let seed = 777;
  const rnd = () => { seed = (seed * 1103515245 + 12345) & 0x7fffffff; return seed / 0x7fffffff; };
  const para = (n) => { let t = ''; for (let i = 0; i < n; i++) t += CH[Math.floor(rnd() * CH.length)]; return t + '。'; };
  const L = ['---', 'title: "大講記"', '---', '## 甲一、總科（分多科）', ''];
  let target = 0;
  for (let i = 1; Buffer.byteLength(L.join('\n')) < 1.6 * 1024 * 1024; i++) {
    L.push(`### 乙${i}、第${i}大段${LONG}（分二科）`, '', para(100), '');
    for (let j = 1; j <= 2; j++) {
      L.push(`#### 丙${CN[j]}、第${i}之${j}${LONG}（分三科）`, '', para(80 + Math.floor(rnd() * 300)), '');
      for (let k = 1; k <= 3; k++) L.push(`##### 丁${CN[k]}、第${i}之${j}之${k}${LONG}`, '', para(50 + Math.floor(rnd() * 400)), '');
    }
    if (i === 160) { L.push(`搜尋目標在此${para(60)}`, ''); target = L.length - 1; }
  }
  fs.writeFileSync(path.join(dir, '講記T1.md'), L.join('\n') + '\n');
  fs.writeFileSync(path.join(dir, '講記T2.md'), '---\ntitle: "二"\n---\n## 乙二、第二篇（分二科）\n\n正文。\n');
  fs.writeFileSync(path.join(dir, '0總目錄.md'), '- [[講記T1]]\n- [[講記T2]]\n');
  return target;
}

describe('虛擬捲動跳行的穩定期：瀏覽器實測', () => {
  const pw = loadPlaywright();
  const skip = !pw ? '未安裝 playwright' : false;
  let child = null, port = 0, tmp = '', browser = null, targetLine = 0;
  const FILE = '論/講記/講記T1.md';

  before(async () => {
    if (skip) return;
    try { browser = await pw.chromium.launch(); } catch (_) { browser = null; return; }
    tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'mdw-jump-settle-'));
    const mdRoot = path.join(tmp, 'vault');
    targetLine = writeLargeSeries(path.join(mdRoot, '論', '講記'));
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

  async function home(t, routes) {
    if (!browser) { t.skip('無法啟動 Chromium'); return null; }
    const ctx = await browser.newContext({ viewport: { width: 1280, height: 850 }, serviceWorkers: 'block' });
    const page = await ctx.newPage();
    for (const [re, ms] of routes || []) {
      await page.route(re, async (r) => { await new Promise(x => setTimeout(x, ms)); r.continue(); });
    }
    await page.goto(`http://127.0.0.1:${port}/`);
    await page.waitForSelector('#searchResults', { state: 'attached' });
    await page.waitForTimeout(800);
    return { ctx, page };
  }

  /** 走搜尋結果的點選路徑（委派到 #searchResults 的 click handler → openFile） */
  const clickResult = (page) => page.evaluate(({ file, line }) => {
    const sr = document.getElementById('searchResults');
    sr.insertAdjacentHTML('beforeend', `<div class="search-result-item" id="fakeHit" data-file="${file}" data-line="${line}">x</div>`);
    document.getElementById('globalSearchInput').value = '搜尋目標';
    document.getElementById('fakeHit').click();
    document.getElementById('fakeHit').remove();
  }, { file: FILE, line: targetLine });

  /** 目標行相對於閱讀框頂端的位置；不在 DOM 時回 null */
  const targetTop = (page) => page.evaluate((line) => {
    const el = document.getElementById('L' + line);
    if (!el) return null;
    return el.getBoundingClientRect().top - document.getElementById('content').getBoundingClientRect().top;
  }, targetLine);

  test('科判講記：第一次點搜尋結果，就和第二次落在同一位置', { skip }, async (t) => {
    // 讓科判資料晚一點回來，確定改繪與地標列發生在跳行之後
    const h = await home(t, [[/\/api\/kepan/, 1200]]); if (!h) return;
    try {
      await clickResult(h.page);
      await h.page.waitForFunction(() => {
        const bar = document.getElementById('kepanBar');
        return bar && !bar.hidden && document.querySelector('.kepan-heading');
      }, null, { timeout: 15000 });
      await h.page.waitForTimeout(800);
      const first = await targetTop(h.page);
      const viewH = await h.page.evaluate(() => document.getElementById('content').clientHeight);
      assert.ok(first !== null, '目標行應已掛載');
      assert.ok(first > 0 && first < viewH, `第一次點選後目標行應在畫面內（實際 ${Math.round(first)}px，畫面高 ${viewH}px）`);

      await clickResult(h.page);
      await h.page.waitForTimeout(800);
      const second = await targetTop(h.page);
      assert.ok(Math.abs(first - second) <= 4, `第一次（${Math.round(first)}px）應與第二次（${Math.round(second)}px）相同`);
    } finally { await h.ctx.close(); }
  });

  test('片段載入超過 4 秒（冷伺服器）也不放棄跳行', { skip }, async (t) => {
    const h = await home(t, [[/\/api\/render-chunk/, 4600]]); if (!h) return;
    try {
      await clickResult(h.page);
      await h.page.waitForFunction((line) => !!document.getElementById('L' + line), targetLine, { timeout: 20000 });
      await h.page.waitForTimeout(1500);
      const top = await targetTop(h.page);
      const viewH = await h.page.evaluate(() => document.getElementById('content').clientHeight);
      assert.ok(top > 0 && top < viewH, `慢速載入後目標行仍應在畫面內（實際 ${Math.round(top)}px）`);
    } finally { await h.ctx.close(); }
  });

  test('跳完後版面才變高（圖片、字型晚到），目標行仍留在原位', { skip }, async (t) => {
    const h = await home(t); if (!h) return;
    try {
      await clickResult(h.page);
      await h.page.waitForFunction((line) => !!document.getElementById('L' + line), targetLine, { timeout: 15000 });
      await h.page.waitForTimeout(400);
      const before = await targetTop(h.page);
      await h.page.evaluate((line) => {
        document.getElementById('content').style.overflowAnchor = 'none';
        const spacer = document.createElement('div');
        spacer.style.height = '300px';
        document.getElementById('L' + line).closest('section.chunk').prepend(spacer);
      }, targetLine);
      await h.page.waitForTimeout(400);
      const later = await targetTop(h.page);
      assert.ok(Math.abs(later - before) <= 4, `目標行應被拉回原位（之前 ${Math.round(before)}px，之後 ${Math.round(later)}px）`);
    } finally { await h.ctx.close(); }
  });

  test('讀者自己捲動後，穩定期不再把畫面拉回', { skip }, async (t) => {
    const h = await home(t); if (!h) return;
    try {
      await clickResult(h.page);
      await h.page.waitForFunction((line) => !!document.getElementById('L' + line), targetLine, { timeout: 15000 });
      await h.page.waitForTimeout(300);
      // 讀者滾輪往下捲，之後版面才變化（例如圖片晚到）
      await h.page.mouse.move(640, 400);
      await h.page.mouse.wheel(0, 600);
      await h.page.waitForTimeout(300);
      const afterWheel = await targetTop(h.page);
      await h.page.evaluate((line) => {
        // 關掉瀏覽器的捲動錨定，否則 Chromium 會自己補償，分不出是誰把畫面拉回
        document.getElementById('content').style.overflowAnchor = 'none';
        const el = document.getElementById('L' + line);
        const spacer = document.createElement('div');
        spacer.style.height = '300px';
        el.closest('section.chunk').prepend(spacer);
      }, targetLine);
      await h.page.waitForTimeout(400);
      const later = await targetTop(h.page);
      assert.ok(later - afterWheel >= 250,
        `讀者捲動後不應再被拉回（捲動後 ${Math.round(afterWheel)}px，版面變化後 ${Math.round(later)}px）`);
    } finally { await h.ctx.close(); }
  });
});
