/**
 * @file tests/test-search-context-hover.test.js
 *
 * 全文搜尋結果頁的上下文（2026-12-06 使用者：「上下文有點太短，總體增加三倍；滑鼠移上去動態顯示更多」）：
 * - 伺服器另給 ctx（命中前 120、後 400 字，可跨行）；側欄仍用原本的 snippet（前後 60 字）
 * - 結果頁片段預設六行（原本兩行），被截掉的底部淡出（.clip）
 * - 桌機滑鼠停上去平滑展開成整段，移開收回；觸控裝置按住 0.3 秒就地展開（滑動也計時）、輕點打開經文（2026-12-23）
 */
const { test, describe, before, after } = require('node:test');
const assert = require('node:assert/strict');
const { spawn } = require('node:child_process');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const ROOT_DIR = path.resolve(__dirname, '..');
const text = require('../lib/text');
const CSS = fs.readFileSync(path.join(ROOT_DIR, 'style.css'), 'utf8');

describe('長上下文 ctx：scanText', () => {
  const body = '甲'.repeat(500) + '\n' + '丙'.repeat(200) + '般若' + '乙'.repeat(200) + '\n' + '丁'.repeat(500);
  test('不要求時不附 ctx，snippet 不變', () => {
    const [m] = text.scanText(body, ['般若'], 150, false, false);
    assert.equal(m.ctx, undefined);
    assert.equal(m.snippet, '…' + '丙'.repeat(60) + '般若' + '乙'.repeat(60) + '…');
  });
  test('嚴格、寬鬆、多詞都附 ctx：前 120、後 320 字，可跨行', () => {
    for (const [terms, loose] of [[['般若'], false], [['般若'], true], [['般若', '乙乙'], false]]) {
      const [m] = text.scanText(body, terms, 150, loose, false, true);
      assert.ok(m.ctx, JSON.stringify(terms));
      assert.equal(m.ctx.indexOf('般若'), 1 + text.CTX_BEFORE, '前面 120 字（加開頭的…）');
      assert.equal(m.ctxAt, 1 + text.CTX_BEFORE, 'ctxAt 指向這一處');
      assert.ok(m.ctx.includes('丁'), '後文跨到下一行');
    }
  });
  test('同一段好幾處：每處的 ctxAt 各自對準自己', () => {
    const t2 = '甲'.repeat(300) + '般若' + '乙'.repeat(30) + '般若' + '丙'.repeat(300);
    const ms = text.scanText(t2, ['般若'], 150, false, false, true);
    assert.equal(ms.length, 2);
    for (const m of ms) assert.equal(m.ctx.slice(m.ctxAt, m.ctxAt + 2), '般若');
    assert.ok(ms[1].ctx.slice(ms[1].ctxAt - 5, ms[1].ctxAt).includes('乙'), '第二處前面是乙');
  });
  test('Markdown 記號去掉後 ctxAt 仍對準', () => {
    const t3 = '# 標題\n\n> **前文**' + '甲'.repeat(150) + '般若' + '乙'.repeat(20);
    const [m] = text.scanText(t3, ['般若'], 150, true, false, true);
    assert.equal(m.ctx.slice(m.ctxAt, m.ctxAt + 2), '般若');
  });
  test('CSS：預設六行、桌機滑鼠停上去才展開、觸控沒有', () => {
    assert.match(CSS, /\.srp-tx \{[^}]*max-height: calc\(1\.75em \* 6\)/);
    assert.match(CSS, /@media \(hover: hover\) and \(pointer: fine\) \{\s*\.srp-hit:hover \.srp-tx\.clip/);
    assert.match(CSS, /prefers-reduced-motion: reduce\) \{ \.srp-tx \{ transition: none; \} \}/);
  });
});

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

const LONG = '如是我聞，一時佛在舍衛國祇樹給孤獨園，與大比丘眾千二百五十人俱。爾時世尊食時著衣持鉢，入舍衛大城乞食，於其城中次第乞已，還至本處，飯食訖，收衣鉢，洗足已，敷座而坐。';

function writeVault(dir) {
  fs.mkdirSync(path.join(dir, '甲部'), { recursive: true });
  fs.writeFileSync(path.join(dir, '甲部', '長經.md'), `---\ntitle: "長經"\n---\n# 長經\n\n${LONG.repeat(3)}時長老須菩提在大眾中即從座起。${LONG.repeat(4)}\n`);
  fs.writeFileSync(path.join(dir, '甲部', '短經.md'), '---\ntitle: "短經"\n---\n# 短經\n\n須菩提白佛言。\n');
}

describe('長上下文：瀏覽器實測', () => {
  const pw = loadPlaywright();
  const skip = !pw ? '未安裝 playwright' : false;
  let child = null, port = 0, tmp = '', browser = null;

  before(async () => {
    if (skip) return;
    try { browser = await pw.chromium.launch(); } catch (_) { browser = null; return; }
    tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'mdw-srpctx-'));
    const mdRoot = path.join(tmp, 'vault');
    writeVault(mdRoot);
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

  async function openResults(t, opts) {
    if (!browser) { t.skip('無法啟動 Chromium'); return null; }
    const ctx = await browser.newContext({ serviceWorkers: 'block', ...opts });
    const page = await ctx.newPage();
    const errors = [];
    page.on('pageerror', e => { if (!/serviceWorker/.test(e.message)) errors.push(e.message); });
    await page.goto(`http://127.0.0.1:${port}/?search=${encodeURIComponent('須菩提')}`);
    await page.waitForSelector('#searchView:not([hidden]) .srp-group', { timeout: 20000 });
    await page.waitForTimeout(300);
    return { ctx, page, errors };
  }

  const txInfo = (page, file) => page.$eval(`#srpList .srp-hit[data-file="${file}"] .srp-tx`, el => {
    const lh = parseFloat(getComputedStyle(el).lineHeight);
    return { h: el.getBoundingClientRect().height, lines: Math.round(el.getBoundingClientRect().height / lh), full: el.scrollHeight, clip: el.classList.contains('clip'), text: el.textContent };
  });

  test('桌機：預設六行，滑鼠停上去平滑展開成整段，移開收回', { skip }, async (t) => {
    const h = await openResults(t, { viewport: { width: 1280, height: 860 } }); if (!h) return;
    const { page, errors } = h;
    try {
      const a = await txInfo(page, '甲部/長經.md');
      assert.equal(a.lines, 6, `預設六行（${a.lines}）`);
      assert.equal(a.clip, true);
      assert.ok(a.full > a.h + 20, '還有被截掉的下文');
      assert.ok(a.text.length > 200, `片段比原本長（${a.text.length} 字）`);
      const short = await txInfo(page, '甲部/短經.md');
      assert.equal(await page.isVisible('.srp-peek'), false, '有滑鼠不顯示「展開」鈕');
      assert.equal(await page.isVisible('#srpHoldTip'), false, '有滑鼠不顯示按住的提示');
      assert.equal(short.clip, false, '短的不淡出');

      await page.hover('#srpList .srp-hit[data-file="甲部/長經.md"]');
      await page.waitForTimeout(120);
      const mid = await txInfo(page, '甲部/長經.md');
      await page.waitForTimeout(700);
      const b = await txInfo(page, '甲部/長經.md');
      assert.ok(Math.abs(b.h - b.full) < 2, `展開成整段（${b.h} vs ${b.full}）`);
      assert.ok(mid.h < b.h, '有過渡，不是一下跳開');

      await page.mouse.move(5, 5);
      await page.waitForTimeout(700);
      const c = await txInfo(page, '甲部/長經.md');
      assert.equal(c.lines, 6, '移開收回六行');
      assert.deepEqual(errors, []);
    } finally { await h.ctx.close(); }
  });

  test('手機（觸控）：六行，按住 0.3 秒就地看整段、滑動也計時，輕點打開經文', { skip }, async (t) => {
    const h = await openResults(t, { viewport: { width: 375, height: 760 }, hasTouch: true, isMobile: true, deviceScaleFactor: 1 }); if (!h) return;
    const { page, errors } = h;
    try {
      const a = await txInfo(page, '甲部/長經.md');
      assert.equal(a.lines, 6);
      const peek = '#srpList .srp-hit[data-file="甲部/長經.md"] + .srp-peek';
      const sel = '#srpList .srp-hit[data-file="甲部/長經.md"]';
      const cdp = await h.ctx.newCDPSession(page);
      // 真的觸控事件：按下、分幾步移動（每步 25ms，會真的捲動）、停 ms、放開
      const touch = (type, pts) => cdp.send('Input.dispatchTouchEvent', { type, touchPoints: pts });
      const press = async (ms, { dx = 0, dy = 0 } = {}) => {
        await page.$eval(sel, el => el.scrollIntoView({ block: 'center' }));
        const r = await page.$eval(sel + ' .srp-tx', el => { const q = el.getBoundingClientRect(); return { x: q.x + 60, y: q.y + q.height / 2 }; });
        const from = await page.$eval('#content', el => el.scrollTop);
        await touch('touchStart', [r]);
        if (dx || dy) for (let i = 1; i <= 6; i++) { await touch('touchMove', [{ x: r.x + dx * i / 6, y: r.y + dy * i / 6 }]); await page.waitForTimeout(25); }
        await page.waitForTimeout(ms);
        await touch('touchEnd', []);
        await page.waitForTimeout(600);
        return (await page.$eval('#content', el => el.scrollTop)) - from; // 捲了多少
      };
      const isOpen = async () => (await page.getAttribute(peek, 'aria-expanded')) === 'true';
      assert.equal(await page.$$eval('.srp-peek', els => els.length), 1, '短的沒有');
      assert.ok(await page.isVisible('#srpHoldTip'), '第一次有提示');
      await press(500, { dy: 330 }); // 頁面已在頂端捲不動，手指滑出這一段
      assert.equal(await isOpen(), false, '滑出這一段就不展開');
      await press(500);
      const b = await txInfo(page, '甲部/長經.md');
      assert.ok(Math.abs(b.h - b.full) < 2, `展開成整段（${b.h} vs ${b.full}）`);
      assert.equal(await page.getAttribute(peek, 'aria-expanded'), 'true');
      assert.ok(await page.isVisible('#searchView'), '放開手指不會離開結果頁');
      assert.equal(await page.$('#srpHoldTip'), null, '用過就不再提示');
      // 網址列收放造成的 resize 不會把展開的收回去
      await page.setViewportSize({ width: 375, height: 700 });
      await page.waitForTimeout(400);
      assert.equal(await page.getAttribute(peek, 'aria-expanded'), 'true');
      // 打開經文再回來，展開的還在
      await page.tap('#srpList .srp-hit[data-file="甲部/長經.md"] .srp-meta');
      await page.waitForSelector('#srpNav:not([hidden]) [data-srp-back]');
      await page.tap('#srpNav [data-srp-back]');
      await page.waitForSelector(peek);
      assert.equal(await page.getAttribute(peek, 'aria-expanded'), 'true');
      await page.tap(peek);
      await page.waitForTimeout(600);
      assert.equal((await txInfo(page, '甲部/長經.md')).lines, 6, '收合回六行');
      const moved = await press(400, { dy: -60 });
      assert.ok(await isOpen(), '上下滑動時也計時');
      assert.ok(await page.isVisible('#searchView'));
      assert.ok(moved > 20, `頁面真的在捲（${moved}）`);
      await press(700);
      assert.ok(await isOpen(), '已展開的再按住不會收掉');
      assert.ok(await page.isVisible('#searchView'), '停著讀再放開，不會跳進經文');
      assert.deepEqual(errors, []);
    } finally { await h.ctx.close(); }
  });
});
