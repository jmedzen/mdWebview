/**
 * @file tests/test-highlight-notes.test.js
 *
 * 劃線個人筆記（第一期，方案 A）：
 *   - 筆記掛在劃線上（n / nAt），每則 1,000 字、每帳號合計 50 萬字。
 *   - 有帳號系統的網站要登入才能寫；單機版可寫、只存本機。
 *   - 內文旁的筆記記號、大綱節數、搜尋「我的筆記」、書庫抽屜與 Markdown 匯出。
 */
const { test, describe, before, after } = require('node:test');
const assert = require('node:assert/strict');
const { spawn } = require('node:child_process');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const ROOT_DIR = path.resolve(__dirname, '..');
const APP = fs.readFileSync(path.join(ROOT_DIR, 'app.js'), 'utf8');
const CSS = fs.readFileSync(path.join(ROOT_DIR, 'style.css'), 'utf8');
const HL = require('../highlights.js');

describe('筆記：純函式', () => {
  test('上限：每則 1,000 字、合計 50 萬字', () => {
    assert.equal(HL.LIMITS.maxNote, 1000);
    assert.equal(HL.LIMITS.maxNotesTotal, 500000);
  });
  test('cleanNote 截字、去頭尾空白；字數以字元計（罕見字算一字）', () => {
    assert.equal(HL.cleanNote('  心得  '), '心得');
    assert.equal(HL.cleanNote('字'.repeat(1200)).length, 1000);
    assert.equal(HL.noteLength('𠀀𠀁'), 2);
  });
  test('mergeNote：較新的筆記勝出', () => {
    const a = { n: '舊', nAt: 1 }, b = { n: '新', nAt: 2 };
    assert.equal(HL.mergeNote(a, b).n, '新');
    assert.equal(HL.mergeNote(b, a).n, '新');
  });
  test('Markdown 匯出帶筆記', () => {
    const md = HL.buildLibraryMarkdown({ bookmarks: [], highlights: [{ id: 'x', filePath: 'a.md', line: 1, off: 0, q: '如是我聞', c: 'r', ts: 1, n: '第一行\n第二行', nAt: 1 }] });
    assert.match(md, /我的書籤、劃線與筆記/);
    assert.match(md, /\*\*筆記\*\*：/);
    assert.match(md, /第一行/);
    assert.match(md, /第二行/);
  });
});

describe('筆記：結構', () => {
  test('訪客（有帳號系統）不能寫，按鈕仍在、點了請登入', () => {
    assert.match(APP, /return !!state\.account\.user \|\| !accountsEnabled\(\);/);
    assert.match(APP, /if \(!canWriteNotes\(\)\) \{ hidePopup\(\); askLoginForNotes\(\); return; \}/);
    assert.match(APP, /id="selectionHlNoteNewBtn">\$\{SEL_ICONS\.note\}<span>劃線並寫筆記<\/span>/);
  });
  test('記號、大綱節數、搜尋我的筆記都有接上', () => {
    for (const fn of ['renderNoteMarks', 'decorateNoteToc', 'myNotesSearchHtml', 'saveHighlightNote', 'openNoteEditor']) {
      assert.match(APP, new RegExp(`function ${fn}\\(`), fn);
    }
    for (const cls of ['.hl-note-mark', '.toc-note-count', '.hl-note-text']) assert.ok(CSS.includes(cls), cls);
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

describe('筆記：瀏覽器實測（單機版）', () => {
  const pw = loadPlaywright();
  let child = null, port = 0, tmp = '', browser = null;
  const FILE = '經/金剛經.md';
  before(async () => {
    if (!pw) return;
    try { browser = await pw.chromium.launch(); } catch (_) { browser = null; return; }
    tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'mdw-hl-notes-'));
    const mdRoot = path.join(tmp, 'vault');
    fs.mkdirSync(path.join(mdRoot, '經'), { recursive: true });
    fs.writeFileSync(path.join(mdRoot, FILE), '# 金剛經\n\n## 法會因由分\n\n爾時，世尊食時，著衣持鉢，入舍衛大城乞食。\n\n凡所有相，皆是虛妄。\n');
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

  test('點劃線 → 筆記 → 寫入儲存；出現記號；刪除筆記保留劃線', async (t) => {
    if (!browser) { t.skip('無法啟動 Chromium'); return; }
    const ctx = await browser.newContext({ viewport: { width: 1280, height: 800 }, serviceWorkers: 'block' });
    const hl = [{ id: 'h1', filePath: FILE, line: 5, off: 0, q: '爾時，世尊食時', pre: '', suf: '，著衣持鉢', c: 'r', ts: Date.now() }];
    await ctx.addInitScript((h) => { if (!localStorage.getItem('mdWebview-user-highlights')) localStorage.setItem('mdWebview-user-highlights', JSON.stringify(h)); }, hl);
    const page = await ctx.newPage();
    const errs = [];
    page.on('pageerror', e => { if (!/sandboxed/.test(e.message)) errs.push(e.message); });
    await page.goto(`http://127.0.0.1:${port}/?file=${encodeURIComponent(FILE)}`, { waitUntil: 'networkidle' });
    await page.waitForFunction(() => document.querySelector('#markdownBody') && document.querySelector('#markdownBody').textContent.includes('爾時'));
    await page.waitForTimeout(500);
    assert.equal(await page.locator('.hl-note-mark').count(), 0, '沒有筆記就沒有記號');

    const pt = await page.evaluate(() => {
      const w = document.createTreeWalker(document.getElementById('markdownBody'), NodeFilter.SHOW_TEXT);
      let n;
      while ((n = w.nextNode())) {
        const k = n.textContent.indexOf('世尊');
        if (k >= 0) { const r = document.createRange(); r.setStart(n, k); r.setEnd(n, k + 1); const rc = r.getBoundingClientRect(); return { x: rc.left + rc.width / 2, y: rc.top + rc.height / 2 }; }
      }
      return null;
    });
    assert.ok(pt);
    await page.mouse.click(pt.x, pt.y);
    await page.waitForFunction(() => { const b = document.getElementById('selectionHlNoteBtn'); return b && b.offsetParent !== null; });
    await page.click('#selectionHlNoteBtn');
    await page.waitForSelector('#hlNoteEditor textarea', { state: 'visible' });
    await page.fill('#hlNoteEditor textarea', '平常中見道');
    await page.click('#hlNoteEditor .hl-note-save');
    await page.waitForTimeout(300);
    let data = await page.evaluate(() => JSON.parse(localStorage.getItem('mdWebview-user-highlights')));
    assert.equal(data[0].n, '平常中見道');
    assert.ok(data[0].nAt > 0);
    await page.waitForSelector('.hl-note-mark');

    // 再開編輯框 → 刪除筆記：劃線仍在
    await page.click('.hl-note-mark');
    await page.waitForSelector('#hlNoteEditor textarea', { state: 'visible' });
    assert.equal(await page.inputValue('#hlNoteEditor textarea'), '平常中見道');
    await page.click('#hlNoteEditor .hl-note-del');
    await page.waitForTimeout(300);
    data = await page.evaluate(() => JSON.parse(localStorage.getItem('mdWebview-user-highlights')));
    assert.equal(data.length, 1);
    assert.equal(data[0].n || '', '');
    assert.equal(await page.locator('.hl-note-mark').count(), 0);
    assert.deepEqual(errs, []);
    await ctx.close();
  });
});
