/**
 * 2026-12-18 VoiceOver 審計第一＋二批修正（報告：VoiceOver 盲人使用審計 dev v5.12.2）。
 * 原始碼檢查＋Playwright 實測：焦點不掉到 body、心智圖 Tab 循環與標準方向鍵、科判列表是普通清單、
 * 解釋欄不整段 aria-live、跳到內文、手機抽屜 inert。
 */
const { test, describe, before, after } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const os = require('os');
const { spawn } = require('child_process');

const ROOT = path.resolve(__dirname, '..');
const read = (f) => fs.readFileSync(path.join(ROOT, f), 'utf8');

describe('VoiceOver 審計 2026-12：原始碼', () => {
  const mm = read('kepan-mindmap.js');
  const xp = read('mindmap-explain.js');
  const tts = read('tts-player.js');
  const html = read('index.html');

  test('S1 朗讀選單開始朗讀後焦點交給播放列', () => {
    assert.match(tts, /function ttsFocusPlayer\(announce\)/);
    assert.match(tts, /if \(act === 'here'\) return ttsFocusPlayerAfter\(ttsStartFromVisible\(\)\)/);
    assert.match(read('listen-view.js'), /getElementById\('ttsPlayBtn'\)[\s\S]{0,200}play\.focus/);
  });

  test('S3 科判列表不是 role=tree', () => {
    const fn = mm.slice(mm.indexOf('function renderOutline('), mm.indexOf('let toastT'));
    assert.doesNotMatch(fn, /role="tree"|role="treeitem"|role="group"/);
    assert.match(fn, /aria-label="\$\{o \? '收起' : '展開'\} \$\{esc\(name\)\}/);
  });

  test('S4 心智圖方向鍵不跟著直排轉', () => {
    assert.match(mm, /const prevKey = 'ArrowUp', nextKey = 'ArrowDown', inKey = 'ArrowRight', outKey = 'ArrowLeft';/);
  });

  test('S5 解釋內文不在 aria-live，換科只播報科名', () => {
    assert.doesNotMatch(xp, /id="mmXpX"[^>]*aria-live/);
    assert.match(xp, /function announce\(id\)/);
  });

  test('M8 心智圖不寫死 lang="zh-Hant"（簡體模式跟著 html 的 zh-Hans）', () => {
    assert.doesNotMatch(mm, /lang="zh-Hant"/);
    assert.doesNotMatch(xp, /lang="zh-Hant"/);
  });

  test('M1 今日複習句子不被 aria-label 蓋掉', () => {
    assert.doesNotMatch(read('review-cards.js'), /aria-label="\$\{rt\.revealed \? '全句'/);
  });

  test('L5／M4 跳到內文、跳到朗讀播放器在 body 最前面', () => {
    const body = html.slice(html.lastIndexOf('<body>'));
    const firstEl = body.indexOf('<', body.indexOf('-->'));
    assert.equal(body.indexOf('<a class="skip-link" id="skipToContent"'), firstEl, '跳到內文應是 body 第一個元素');
    assert.ok(body.indexOf('id="ttsSkipLink"') < body.indexOf('<div'), '跳到播放器要在其他內容之前');
  });
});

function loadPlaywright() { try { return require('playwright'); } catch (_) { return null; } }
function startServer(env) {
  return new Promise((resolve, reject) => {
    const child = spawn(process.execPath, ['server.js'], { cwd: ROOT, env: { ...process.env, ...env }, stdio: ['ignore', 'pipe', 'pipe'] });
    let out = '';
    const timer = setTimeout(() => { child.kill('SIGKILL'); reject(new Error(`server not ready:\n${out}`)); }, 60000);
    const onData = (c) => { out += c.toString(); const m = out.match(/MDWEBVIEW_READY port=(\d+)/); if (m) { clearTimeout(timer); resolve({ child, port: Number(m[1]) }); } };
    child.stdout.on('data', onData); child.stderr.on('data', onData);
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
/** 三講講記，甲乙丙丁四層，共 99 科（科判門檻 30） */
function makeCorpus(mdRoot) {
  const d = path.join(mdRoot, '講記', '本地分講記');
  fs.mkdirSync(d, { recursive: true });
  const n = ['一', '二', '三', '四'];
  for (let f = 1; f <= 3; f++) {
    let s = `# 本地分講記 第${f}講\n\n`;
    for (let a = 0; a < 3; a++) {
      s += `## 甲${n[f - 1]}、第${f}講之${a + 1}（分三科）  乙${n[a]}、略說\n\n`;
      for (let b = 0; b < 3; b++) {
        s += `### 丙${n[b]}、明義${b + 1}\n\n如是我聞，一時佛在舍衛國。\n\n`;
        for (let c = 0; c < 2; c++) s += `#### 丁${n[c]}、細說${c + 1}\n\n云何名為本地分？\n\n`;
      }
    }
    fs.writeFileSync(path.join(d, `第0${f}講.md`), s);
  }
  return '講記/本地分講記/第01講.md';
}

describe('VoiceOver 審計 2026-12：瀏覽器實測', () => {
  const pw = loadPlaywright();
  let child = null; let port = 0; let tmp = ''; let browser = null; let file = '';

  before(async () => {
    if (!pw) return;
    try { browser = await pw.chromium.launch(); } catch (_) { browser = null; return; }
    tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'mdw-vo-'));
    file = makeCorpus(path.join(tmp, 'md'));
    const s = await startServer({
      MDW_DEPLOY_TARGET: 'win-app', PORT: '0', HOST: '127.0.0.1',
      MDW_USER_DATA: tmp, CONFIG_PATH: path.join(tmp, 'config.json'), LOG_DIR: path.join(tmp, 'logs'),
      MD_ROOT: path.join(tmp, 'md'), DICTIONARY_PATH: path.join(tmp, 'dicts'), DICTIONARY_ENABLED: 'false',
      MDW_RENDER_POOL_SIZE: '1', MDW_INDEX_POOL_SIZE: '1'
    });
    child = s.child; port = s.port;
  });
  after(async () => {
    if (browser) await browser.close().catch(() => {});
    await stopServer(child);
    if (tmp) { try { fs.rmSync(tmp, { recursive: true, force: true }); } catch (_) {} }
  });

  async function open(t, opts, url) {
    if (!browser) { t.skip(pw ? '無法啟動 Chromium' : '未安裝 playwright'); return null; }
    const ctx = await browser.newContext({ viewport: { width: 1280, height: 800 }, serviceWorkers: 'block', ...opts });
    const page = await ctx.newPage();
    await page.goto(`http://127.0.0.1:${port}${url || `/?file=${encodeURIComponent(file)}`}`, { waitUntil: 'networkidle' });
    return { ctx, page };
  }
  const active = (page) => page.evaluate(() => { const e = document.activeElement; return e ? (e.id || e.className || e.tagName) : ''; });

  test('第一個 Tab 是「跳到內文」，按下後焦點到經名', async (t) => {
    const o = await open(t); if (!o) return;
    await o.page.waitForSelector('#markdownBody h1');
    await o.page.keyboard.press('Tab');
    assert.equal(await active(o.page), 'skipToContent');
    await o.page.keyboard.press('Enter');
    assert.equal(await o.page.evaluate(() => document.activeElement.tagName), 'H1');
    await o.ctx.close();
  });

  test('心智圖：Tab 不跑出對話框、方向鍵用標準樹狀鍵、切到科判列表焦點不掉', async (t) => {
    const o = await open(t, {}, `/?file=${encodeURIComponent(file)}&mm=1`); if (!o) return;
    const { page } = o;
    await page.waitForSelector('#kepanMindmap:not([hidden]) .mm-node');
    await page.evaluate(() => { const i = document.getElementById('mmIntro'); if (i && !i.hidden) document.getElementById('mmHelpBtn').click(); });
    for (let i = 0; i < 40; i++) {
      await page.keyboard.press('Tab');
      const inside = await page.evaluate(() => document.getElementById('kepanMindmap').contains(document.activeElement));
      assert.ok(inside, `第 ${i + 1} 次 Tab 焦點跑出心智圖：${await active(page)}`);
    }
    // 直排（預設）也一樣：→ 進下一層
    await page.evaluate(() => { const n = document.querySelector('.mm-node[tabindex="0"]') || document.querySelector('.mm-node'); n.focus(); });
    const before = await page.evaluate(() => +document.activeElement.dataset.id);
    const kids = await page.evaluate(() => document.activeElement.getAttribute('aria-expanded'));
    if (kids === 'true') {
      await page.keyboard.press('ArrowRight');
      const lv = await page.evaluate(() => [+document.activeElement.getAttribute('aria-level')]);
      const lv0 = await page.evaluate((id) => +document.querySelector(`.mm-node[data-id="${id}"]`).getAttribute('aria-level'), before);
      assert.equal(lv[0], lv0 + 1, '→ 應進到下一層');
    }
    await page.click('#mmMoreBtn').catch(() => {});
    await page.evaluate(() => document.getElementById('mmOutline').click());
    const ae = await page.evaluate(() => { const e = document.activeElement; return { tag: e.tagName, inList: !!e.closest('#mmOutlineBox') }; });
    assert.deepEqual(ae, { tag: 'A', inList: true });
    assert.equal(await page.locator('#mmOutlineBox [role="tree"], #mmOutlineBox [role="treeitem"]').count(), 0);
    await o.ctx.close();
  });

  test('手機：左側抽屜開著時背後的 main inert，收起後焦點回漢堡鈕', async (t) => {
    const o = await open(t, { viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true }); if (!o) return;
    const { page } = o;
    await page.waitForSelector('#markdownBody h1');
    await page.focus('#sidebarToggle');
    await page.keyboard.press('Enter');
    await page.waitForFunction(() => document.getElementById('content').inert === true);
    await page.waitForTimeout(150);
    assert.ok(await page.evaluate(() => document.getElementById('sidebar').contains(document.activeElement)), '焦點應進抽屜');
    await page.evaluate(() => document.getElementById('sidebarBackdrop').click());
    await page.waitForFunction(() => document.getElementById('content').inert === false);
    await page.waitForTimeout(50);
    assert.equal(await active(page), 'sidebarToggle');
    await o.ctx.close();
  });
});
