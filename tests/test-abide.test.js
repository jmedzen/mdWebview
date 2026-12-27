/**
 * @file tests/test-abide.test.js
 *
 * 安住一境（abide.js）：讀經、靜坐與計時，原本的專注模式是其中的「不計時」。
 *   - 純函式：挑一句經文、倒數的寫法。
 *   - 真瀏覽器（Playwright，假時鐘）：四個入口、計時讀經、靜坐倒數、暫停、重新整理、時間到、Esc／Alt Z。
 */

const { test, describe, before, after } = require('node:test');
const assert = require('node:assert/strict');
const { spawn } = require('node:child_process');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { resolveTestMdRoot } = require('./helpers/md-root');
const { hasAnyCorpus } = require('./helpers/corpus');
const { pickVerse, leftText } = require('../abide.js');

const ROOT_DIR = path.resolve(__dirname, '..');
const HTML = fs.readFileSync(path.join(ROOT_DIR, 'index.html'), 'utf8');

describe('安住一境：純函式與頁面', () => {
  test('倒數寫成 分:秒', () => {
    assert.equal(leftText(20 * 60000), '20:00');
    assert.equal(leftText(61000), '1:01');
    assert.equal(leftText(-5), '0:00');
  });

  test('挑經文：取讀到的位置之前那一句，去掉引號，標題與太短的不取', () => {
    const p = '「舍利子！色不異空，空不異色，色即是空，空即是色；受、想、行、識，亦復如是。舍利子！是諸法空相，不生不滅。」';
    assert.equal(pickVerse(p, 0.6), '色不異空，空不異色，色即是空，空即是色；受、想、行、識，亦復如是。');
    assert.equal(pickVerse(p, 1), '是諸法空相，不生不滅。');
    assert.equal(pickVerse('唐三藏法師玄奘譯'), '');
    assert.equal(pickVerse(''), '');
  });

  test('講記只取引用的經文，不取講者的話', () => {
    assert.equal(pickVerse('經上說「應無所住而生其心」，意思是心不要執著。', 1, true), '應無所住而生其心');
    assert.equal(pickVerse('這一段是我自己的說明，沒有引用經文。', 1, true), '');
  });

  test('入口：手機分頁列、右上角、使用者選單；首頁蓮花不是入口', () => {
    assert.deepEqual([...HTML.matchAll(/data-mtab="(\w+)"/g)].map(m => m[1]), ['files', 'search', 'abide', 'listen', 'library']);
    assert.match(HTML, /id="abideBtn"/);
    assert.match(HTML, /id="focusModeBtn"/);
    assert.doesNotMatch(fs.readFileSync(path.join(ROOT_DIR, 'home-lotus.js'), 'utf8'), /abide/i);
  });
});

function loadPlaywright() {
  try { return require('playwright'); } catch (_) { return null; }
}

function startServer(env, { timeoutMs = 60000 } = {}) {
  return new Promise((resolve, reject) => {
    const child = spawn(process.execPath, ['server.js'], {
      cwd: ROOT_DIR,
      env: { ...process.env, ...env },
      stdio: ['ignore', 'pipe', 'pipe']
    });
    let out = '';
    const timer = setTimeout(() => {
      child.kill('SIGKILL');
      reject(new Error(`server did not become ready in time. Output:\n${out}`));
    }, timeoutMs);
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

describe('安住一境：瀏覽器實測', () => {
  const pw = loadPlaywright();
  const mdRoot = resolveTestMdRoot();
  const hasCorpus = hasAnyCorpus(mdRoot); // md/ 只有 .gitkeep 也算空
  const skip = !pw ? '未安裝 playwright' : (!hasCorpus ? 'md/ 為空（先跑 tests/fixtures/make-test-corpus.js）' : false);

  let child = null;
  let port = 0;
  let userData = '';
  let browser = null;
  let doc = '';

  before(async () => {
    if (skip) return;
    try { browser = await pw.chromium.launch(); } catch (_) { browser = null; return; }
    userData = fs.mkdtempSync(path.join(os.tmpdir(), 'mdw-abide-'));
    const started = await startServer({
      MDW_DEPLOY_TARGET: 'win-app',
      PORT: '0',
      HOST: '127.0.0.1',
      MDW_USER_DATA: userData,
      CONFIG_PATH: path.join(userData, 'config.json'),
      LOG_DIR: path.join(userData, 'logs'),
      MD_ROOT: mdRoot,
      DICTIONARY_PATH: path.join(userData, 'dicts'),
      DICTIONARY_ENABLED: 'false',
      MDW_RENDER_POOL_SIZE: '2',
      MDW_INDEX_POOL_SIZE: '2'
    });
    child = started.child;
    port = started.port;
  });

  after(async () => {
    if (browser) await browser.close().catch(() => {});
    await stopServer(child);
    if (userData) { try { fs.rmSync(userData, { recursive: true, force: true }); } catch (_) {} }
  });

  function firstDoc(dir) {
    for (const e of fs.readdirSync(dir, { withFileTypes: true }).sort((a, b) => a.name.localeCompare(b.name))) {
      if (e.name.startsWith('.')) continue;
      const full = path.join(dir, e.name);
      const hit = e.isDirectory() ? firstDoc(full) : (/\.md$/.test(e.name) && fs.statSync(full).size > 600 ? full : '');
      if (hit) return hit;
    }
    return '';
  }

  async function openPage(t, ctxOpts, home) {
    if (!browser) { t.skip('無法啟動 Chromium'); return null; }
    if (!doc) doc = path.relative(mdRoot, firstDoc(mdRoot)).split(path.sep).join('/');
    const ctx = await browser.newContext({ viewport: { width: 1280, height: 800 }, serviceWorkers: 'block', ...ctxOpts });
    const page = await ctx.newPage();
    const errs = [];
    page.on('pageerror', e => { if (!/sandboxed/.test(e.message)) errs.push(e.message); });
    await page.addInitScript(() => { // 記下放了哪些聲音
      window.__rang = [];
      const play = HTMLMediaElement.prototype.play;
      HTMLMediaElement.prototype.play = function () { window.__rang.push(this.src.split('/').pop()); return play.call(this); };
    });
    await page.clock.install();
    await page.goto(`http://127.0.0.1:${port}/${home ? '?home=1' : `?file=${encodeURIComponent(doc)}`}`);
    await page.waitForSelector(home ? '#homeVerseText' : '#markdownBody p', { state: 'attached' });
    await page.clock.runFor(1500);
    return { ctx, page, errs, text: sel => page.textContent(sel), run: ms => page.clock.runFor(ms) };
  }
  const inFocus = (page) => page.evaluate(() => document.body.classList.contains('focus-mode'));

  test('管理員才有 5 秒的測試選項，休息也是 5 秒；一般使用者看不到，存過也不會用到', { skip }, async (t) => {
    const h = await openPage(t); if (!h) return;
    try {
      await h.page.click('#abideBtn');
      assert.equal(await h.page.locator('[data-abide-pick="5"]').count(), 0);
      await h.page.keyboard.press('Escape');
      await h.page.route('**/api/admin/status*', async r => { const res = await r.fetch(); r.fulfill({ response: res, json: { ...(await res.json()), isSingleUser: false, authMode: 'admin', isSetup: true, isAuthenticated: true } }); });
      await h.page.reload();
      await h.page.waitForSelector('#markdownBody p', { state: 'attached' });
      await h.run(1500);
      await h.page.click('#abideBtn');
      await h.page.click('[data-abide-pick="5"]');
      assert.match(await h.text('.abide-go-read strong'), /^讀經 5 秒$/);
      await h.page.click('[data-abide="read"]');
      await h.run(1000);
      assert.match(await h.text('#abideStat'), /^還有 [45] 秒$/);
      await h.run(5000);
      assert.equal(await h.text('#abideTitle'), '休息時刻');
      assert.equal(await h.page.evaluate(() => window.__rang.at(-1)), 'read-end.mp3');
      await h.run(6000);
      assert.equal(await h.text('#abideTitle'), '休息好了');
      assert.equal(await h.page.evaluate(() => window.__rang.at(-1)), 'bell.mp3');
      await h.page.unroute('**/api/admin/status*');
      await h.page.reload();
      await h.page.waitForSelector('#markdownBody p', { state: 'attached' });
      await h.run(1500);
      await h.page.click('#abideBtn');
      assert.equal(await h.page.locator('[data-abide-pick="5"]').count(), 0);
      assert.equal(await h.text('.abide-go-read strong'), '讀經 20 分鐘');
      assert.deepEqual(h.errs, []);
    } finally { await h.ctx.close(); }
  });

  test('電腦：不計時專注，點「離開」、Esc、Alt Z 都能離開', { skip }, async (t) => {
    const h = await openPage(t); if (!h) return;
    try {
      assert.equal((await h.text('#abideBtn')).trim(), ''); // 只有圖示
      // 右上角的選單：都在自己的按鈕下方、右邊對齊按鈕
      for (const [btn, panel] of [['#userMenuBtn', '#userMenuPanel'], ['#abideBtn', '#abideCard']]) {
        await h.page.click(btn);
        await h.run(400);
        await h.page.$eval(panel, el => el.getAnimations().forEach(x => x.finish())); // 量落定後的位置
        const b = await (await h.page.$(btn)).boundingBox(), m = await (await h.page.$(panel)).boundingBox();
        assert.ok(Math.abs((m.x + m.width) - (b.x + b.width)) <= 1, `${panel} 右邊對齊 ${btn}`);
        assert.ok(Math.abs(m.y - (b.y + b.height) - 12) <= 1, `${panel} 在 ${btn} 下方 12px`);
        assert.equal(await h.page.getAttribute(btn, 'aria-expanded'), 'true');
        if (btn === '#userMenuBtn') { await h.page.keyboard.press('Escape'); await h.run(400); }
      }
      await h.page.click('[data-abide-pick="4"]');
      await h.page.click('[data-abide="read"]');
      await h.run(500);
      assert.equal(await inFocus(h.page), true);
      assert.equal(await h.page.isVisible('.app-header'), false);
      assert.equal(await h.text('#abideStat'), '專注中');
      const box = await (await h.page.$('#abideLeave')).boundingBox();
      assert.ok(box.height >= 44);
      await h.page.click('#abideLeave');
      assert.equal(await inFocus(h.page), false);
      assert.equal(await h.page.isVisible('#abideOverlay'), false);
      for (const key of ['Escape', 'Alt+KeyZ']) {
        await h.page.keyboard.press('Alt+KeyZ');
        assert.equal(await inFocus(h.page), true);
        await h.page.keyboard.press(key);
        assert.equal(await inFocus(h.page), false, key);
      }
      assert.deepEqual(h.errs, []);
    } finally { await h.ctx.close(); }
  });

  test('手機：讀經計時、暫停、工具列、重新整理，時間到接靜坐', { skip }, async (t) => {
    const h = await openPage(t, { viewport: { width: 390, height: 780 }, hasTouch: true, isMobile: true }); if (!h) return;
    const { page, run, text } = h;
    try {
      await page.click('#abideTab');
      await page.click('[data-abide-pick="0"]');
      await page.click('[data-abide="read"]');
      await run(125000);
      assert.equal(await text('#abideStat'), '還有 18 分');
      assert.equal(await page.evaluate(() => document.body.classList.contains('tabbar-on')), false);
      // 叫回工具列：計時照走，剩下的時間寫在分頁列
      await page.click('#abideStatBtn');
      await page.click('[data-abide="tools"]');
      await run(500);
      const strip = await (await page.$('#abideStrip')).boundingBox(), head = await (await page.$('#appHeader')).boundingBox(), main = await (await page.$('#content')).boundingBox();
      assert.ok(Math.abs(strip.y - head.y - head.height) <= 1 && main.y >= strip.y + strip.height - 1, '倒數在標題列正下方，不蓋住內文');
      assert.equal(await text('#abideKind') + await text('#abideStat'), '讀經還有 18 分');
      assert.equal(await text('#abideLeave'), '收起工具列');
      assert.equal(await text('#abideTab'), '安住');
      await page.click('#abideLeave');
      assert.equal(await inFocus(page), true);
      await page.click('#abideStatBtn');
      await page.click('[data-abide="tools"]');
      // 暫停時不走
      await page.click('#abideTab');
      await page.click('[data-abide="hold"]');
      await run(300000);
      assert.equal(await text('#abideRunLeft'), '還有 18 分鐘');
      await page.click('[data-abide="hold"]');
      await page.click('[data-abide="tools"]');
      await page.reload();
      await page.waitForSelector('#markdownBody p', { state: 'attached' });
      await run(1500);
      assert.match(await text('#abideStat'), /^還有 1[78] 分$/);
      await run(18 * 60000);
      assert.equal(await inFocus(page), false);
      // 時間到直接進休息，中間沒有對話框
      assert.equal(await text('#abideTitle'), '休息時刻');
      assert.equal(await page.isVisible('#abideRestClock'), true);
      const rang = () => page.evaluate(() => window.__rang.at(-1));
      assert.equal(await rang(), 'read-end.mp3');
      // iOS 的 <audio> 帶 Range 來要，要回 206 才播得了
      const part = await page.request.get(new URL('/assets/abide/read-end.mp3', page.url()).href, { headers: { Range: 'bytes=0-1' } });
      assert.equal(part.status(), 206);
      assert.match(part.headers()['content-range'], /^bytes 0-1\/\d+$/);
      // 靜坐：倒數一直顯示，按鈕自己隱去
      await page.click('[data-abide-next="sit"]');
      await page.click('#abideCard .abide-btn.primary');
      await run(10000);
      assert.match(await text('#abideClock'), /^19:(49|50)$/);
      assert.equal(await page.isVisible('#abideClock'), true);
      assert.equal(await page.$eval('#abideSit', el => el.classList.contains('is-quiet')), true);
      await run(20 * 60000);
      assert.equal(await page.isVisible('#abideSit'), false);
      assert.equal(await rang(), 'sit-end.mp3');
      // 休息：半透明燈箱，倒數在中央
      assert.match(await text('#abideRestClock'), /^4:5\d$/);
      await page.$eval('#abideCard', el => el.getAnimations().forEach(x => x.finish()));
      const card = await (await page.$('#abideCard')).boundingBox();
      assert.ok(Math.abs(card.x + card.width / 2 - 195) <= 1 && Math.abs(card.y + card.height / 2 - 390) <= 1, '在畫面正中央');
      assert.match(await page.$eval('#abideOverlay', el => getComputedStyle(el).backgroundColor), /^rgba\(0, 0, 0, 0\.6\)$/);
      await page.click('#abideCard [data-abide="more"]');
      assert.match(await text('#abideRestClock'), /^9:5\d$/);
      await page.click('#abideCard [data-abide="hold"]');
      const held = await text('#abideRestClock');
      await run(60000);
      assert.equal(await text('#abideRestClock'), held);
      await page.click('#abideCard [data-abide="hold"]');
      // 收起後照樣倒數，按「安住」再打開
      await page.click('#abideCard [data-abide="close"]');
      assert.equal(await page.isVisible('#abideOverlay'), false);
      assert.equal(await text('#abideKind'), '休息');
      assert.match(await text('#abideStat'), /^還有 \d+ 分$/);
      assert.equal(await text('#abideLeave'), '結束休息');
      await page.click('#abideTab');
      await run(10 * 60000);
      assert.equal(await text('#abideTitle'), '休息好了');
      assert.equal(await rang(), 'bell.mp3');
      // 再休息 5 分；選靜坐、勾自動開始，時間到直接接著坐
      await page.click('#abideCard [data-abide="more"]');
      await run(1000);
      assert.match(await text('#abideRestClock'), /^4:5\d$/);
      await page.click('[data-abide-next="sit"]');
      assert.equal(await text('#abideCard .abide-btn.primary'), '現在就開始靜坐');
      await page.check('#abideAuto');
      await run(5 * 60000);
      assert.equal(await page.isVisible('#abideSit'), true);
      assert.equal(await page.isVisible('#abideOverlay'), false);
      assert.equal(await page.evaluate(() => JSON.parse(localStorage.getItem('mdWebview-user-abide')).auto), true);
      await page.evaluate(() => { document.getElementById('abideStop').click(); });
      assert.equal(await page.isVisible('#abideSit'), false);
      await page.click('#abideTab');
      assert.match(await text('#abideCard'), /今天讀經 20 分鐘，靜坐 20 分鐘/);
      assert.deepEqual(h.errs, []);
    } finally { await h.ctx.close(); }
  });

  test('首頁：點蓮花不會進入；不計時靜坐沒有倒數與暫停，Esc 結束', { skip }, async (t) => {
    const h = await openPage(t, {}, true); if (!h) return;
    const { page, run, text } = h;
    try {
      const lotus = await page.$('#homeLotus, .home-lotus');
      if (lotus) { const b = await lotus.boundingBox(); if (b) await page.mouse.click(b.x + b.width / 2, b.y + b.height / 2); }
      assert.equal(await page.isVisible('#abideOverlay'), false);
      assert.equal(await page.isVisible('#abideSit'), false);
      await page.click('#abideBtn');
      await page.click('[data-abide-pick="4"]');
      await page.click('[data-abide="sit"]');
      await run(500);
      assert.equal(await page.isVisible('#abideSit'), true);
      assert.equal(await text('#abideClock'), '');
      assert.equal(await page.isVisible('#abideHold'), false);
      assert.equal(await page.isVisible('.abide-lit'), true); // 看蓮花就只有蓮花
      assert.equal(await page.isVisible('#abideVerse'), false);
      await page.keyboard.press('Escape');
      assert.equal(await page.isVisible('#abideSit'), false);
      // 白骨：圖載得到，不放經文
      await page.click('#abideBtn');
      await page.click('[data-abide-see="verse"]');
      await page.click('[data-abide="sit"]');
      assert.ok((await text('#abideVerse')).length >= 6);
      assert.equal(await page.isVisible('#abideVerse'), true);
      await page.keyboard.press('Escape');
      await page.click('#abideBtn');
      await page.click('[data-abide-see="bones"]');
      await page.click('[data-abide="sit"]');
      await page.waitForFunction(() => { const i = document.querySelector('.abide-bones'); return i && i.naturalWidth > 1000; });
      assert.equal(await page.isVisible('#abideVerse'), false);
      await page.keyboard.press('Escape');
      assert.deepEqual(h.errs, []);
    } finally { await h.ctx.close(); }
  });
});
