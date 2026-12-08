/**
 * @file tests/test-hl-style.test.js
 *
 * 劃線樣式（2026-12-03 使用者要求）：偏好設定「視覺排版」加「劃線樣式」，
 * 預設「底線」（原本的樣子），可改「整字高亮」（整個字塗淡色）。
 *   - 只換 CSS：<html data-hl-style="line|fill">，劃線資料不變。
 *   - 存在 localStorage（mdWebview-user-hlstyle），偏好設定備份／匯入一併帶上。
 */
const { test, describe, before, after } = require('node:test');
const { readFrontendSrc } = require('./helpers/frontend-src');
const assert = require('node:assert/strict');
const { spawn } = require('node:child_process');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const ROOT_DIR = path.resolve(__dirname, '..');
const APP = readFrontendSrc();
const CSS = fs.readFileSync(path.join(ROOT_DIR, 'style.css'), 'utf8');
const HTML = fs.readFileSync(path.join(ROOT_DIR, 'index.html'), 'utf8');

describe('結構', () => {
  test('視覺排版分頁有劃線樣式，預設底線', () => {
    const pane = HTML.slice(HTML.indexOf('id="pane-appearance"'));
    const i = pane.indexOf('id="settingHlStyleGroup"');
    assert.ok(i > 0, '劃線樣式在視覺排版分頁');
    assert.ok(i < pane.indexOf('settings-tab-pane', 10) || pane.indexOf('settings-tab-pane', 10) < 0);
    assert.match(HTML, /<button type="button" class="segment-btn active" data-value="line" aria-pressed="true">底線<\/button>/);
    assert.match(HTML, /data-value="fill" aria-pressed="false">整字高亮<\/button>/);
  });
  test('四色各有整字高亮規則，並在強制色彩時退回底線', () => {
    for (const c of ['r', 'y', 'g', 'b']) {
      assert.match(CSS, new RegExp(`:root\\[data-hl-style="fill"\\] ::highlight\\(mdw-hl-${c}\\) \\{ text-decoration: none; background-color: var\\(--hl-${c}-fill\\); \\}`));
    }
    assert.match(CSS, /@media \(forced-colors: active\) \{\s*:root\[data-hl-style="fill"\] ::highlight\(mdw-hl-r\)/);
  });
  test('存本機、啟動時套用、備份與匯入帶上', () => {
    assert.match(APP, /HL_STYLE: 'mdWebview-user-hlstyle'/);
    assert.match(APP, /hlStyle: userHlStyle === 'fill' \? 'fill' : 'line'/);
    assert.match(APP, /applyHighlightStyle\(state\.hlStyle, false\)/);
    assert.match(APP, /hlStyle: state\.hlStyle === 'fill' \? 'fill' : 'line',/);
    assert.match(APP, /if \(pref\.hlStyle === 'line' \|\| pref\.hlStyle === 'fill'\)/);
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

describe('劃線樣式：瀏覽器實測', () => {
  const pw = loadPlaywright();
  let child = null, port = 0, tmp = '', browser = null;
  const FILE = '經/金剛經.md';
  before(async () => {
    if (!pw) return;
    try { browser = await pw.chromium.launch(); } catch (_) { browser = null; return; }
    tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'mdw-hl-style-'));
    const mdRoot = path.join(tmp, 'vault');
    fs.mkdirSync(path.join(mdRoot, '經'), { recursive: true });
    fs.writeFileSync(path.join(mdRoot, FILE), '# 金剛經\n\n爾時，世尊食時，著衣持鉢，入舍衛大城乞食。\n\n凡所有相，皆是虛妄。\n');
    ({ child, port } = await startServer({
      MDW_DEPLOY_TARGET: 'win-app', PORT: '0', HOST: '127.0.0.1',
      MDW_USER_DATA: tmp, CONFIG_PATH: path.join(tmp, 'config.json'),
      LOG_DIR: path.join(tmp, 'logs'), INDEX_DIR: path.join(tmp, 'index'),
      MD_ROOT: mdRoot, MDW_RENDER_POOL_SIZE: '1', MDW_INDEX_POOL_SIZE: '1'
    }));
  });
  after(async () => {
    if (browser) await browser.close().catch(() => {});
    await stopServer(child);
    if (tmp) { try { fs.rmSync(tmp, { recursive: true, force: true }); } catch (_) {} }
  });

  test('預設底線；切成整字高亮後重新整理仍保留；劃線資料不變', async (t) => {
    if (!browser) { t.skip('無法啟動 Chromium'); return; }
    const ctx = await browser.newContext({ viewport: { width: 1200, height: 800 }, serviceWorkers: 'block' });
    const hl = [{ id: 'h1', filePath: FILE, line: 3, off: 0, q: '爾時，世尊食時', pre: '', suf: '，著衣持鉢', c: 'r', ts: Date.now() }];
    await ctx.addInitScript((h) => { if (!localStorage.getItem('mdWebview-user-highlights')) localStorage.setItem('mdWebview-user-highlights', JSON.stringify(h)); }, hl);
    const page = await ctx.newPage();
    const errs = [];
    page.on('pageerror', e => { if (!/sandboxed/.test(e.message)) errs.push(e.message); });
    await page.goto(`http://127.0.0.1:${port}/?file=${encodeURIComponent(FILE)}`, { waitUntil: 'networkidle' });
    await page.waitForFunction(() => document.documentElement.hasAttribute('data-hl-style'));
    assert.equal(await page.evaluate(() => document.documentElement.getAttribute('data-hl-style')), 'line');

    await page.evaluate(() => document.querySelector('#settingHlStyleGroup [data-value="fill"]').click());
    const after1 = await page.evaluate(() => ({
      attr: document.documentElement.getAttribute('data-hl-style'),
      saved: localStorage.getItem('mdWebview-user-hlstyle'),
      pressed: document.querySelector('#settingHlStyleGroup [data-value="fill"]').getAttribute('aria-pressed'),
      active: document.querySelector('#settingHlStyleGroup .active').getAttribute('data-value')
    }));
    assert.deepEqual(after1, { attr: 'fill', saved: 'fill', pressed: 'true', active: 'fill' });

    await page.reload({ waitUntil: 'networkidle' });
    await page.waitForFunction(() => document.documentElement.hasAttribute('data-hl-style'));
    assert.equal(await page.evaluate(() => document.documentElement.getAttribute('data-hl-style')), 'fill');
    const data = await page.evaluate(() => JSON.parse(localStorage.getItem('mdWebview-user-highlights')));
    assert.equal(data.length, 1);
    assert.equal(data[0].q, '爾時，世尊食時');
    assert.deepEqual(errs, []);
    await ctx.close();
  });
});
