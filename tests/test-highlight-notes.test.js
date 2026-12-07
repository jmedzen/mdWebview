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
    assert.match(APP, /if \(canWriteNotes\(\)\) openNoteEditor\(id, painted\);\n\s+else if \(painted && hlShowEditPopup\) hlShowEditPopup\(h, painted\);/, '劃線後：能寫就開筆記框，訪客改顯示劃線彈窗');
    assert.match(APP, /id="selectionHlNoteNewBtn">\$\{SEL_ICONS\.note\}<span>劃線並寫筆記<\/span>/);
  });
  test('記號、大綱節數、搜尋我的筆記都有接上', () => {
    for (const fn of ['renderNoteMarks', 'decorateNoteToc', 'myNotesSearchHtml', 'saveHighlightNote', 'openNoteEditor']) {
      assert.match(APP, new RegExp(`function ${fn}\\(`), fn);
    }
    for (const cls of ['.hl-note-mark', '.toc-note-count', '.hl-note-text']) assert.ok(CSS.includes(cls), cls);
  });
});


describe('第二期：心智圖筆記記號（純函式）', () => {
  const MM = require('../kepan-mindmap.js');
  test('noteNodes：筆記掛到行號不大於它的最後一科，往上加總', () => {
    const N = [{ p: -1, k: [1, 2], l: 0, f: -1 }, { p: 0, k: [3], l: 5, f: 0 }, { p: 0, k: [], l: 20, f: 0 }, { p: 1, k: [], l: 8, f: 0 }];
    const r = MM.noteNodes(N, [{ f: 0, line: 9 }, { f: 0, line: 6 }, { f: 0, line: 25 }, { f: 0, line: 2 }]);
    assert.deepEqual(Array.from(r.count), [4, 2, 1, 1]);
    assert.equal(r.own.get(3).length, 1);
    assert.equal(r.own.get(0).length, 1, '第一科之前的筆記算在根');
  });
  test('別的檔的筆記不會算進來', () => {
    const N = [{ p: -1, k: [1], l: 0, f: -1 }, { p: 0, k: [], l: 1, f: 0 }];
    assert.deepEqual(Array.from(MM.noteNodes(N, [{ f: 1, line: 3 }]).count), [1, 0]);
  });
});

describe('第二期：本篇筆記側欄（結構）', () => {
  const HTML = fs.readFileSync(path.join(ROOT_DIR, 'index.html'), 'utf8');
  test('側欄、按鈕、只看筆記、搜尋都在', () => {
    for (const id of ['notesPanel', 'notesPanelBtn', 'notesPanelSearch', 'notesPanelOnly', 'notesPanelList', 'notesPanelClose']) assert.ok(HTML.includes(`id="${id}"`), id);
  });
  test('只在寬螢幕；和辭典一次只開一個；心智圖拿得到筆記', () => {
    assert.match(APP, /return !noteUseSheet\(\) && window\.innerWidth > 768;/);
    assert.match(APP, /if \(shouldOpen && notesPanel\.open\) toggleNotesPanel\(false\);/);
    assert.match(APP, /if \(state\.dictSidebarOpen\) toggleDictSidebar\(false\);/);
    assert.match(APP, /window\.mdwNotes = \{/);
    assert.match(CSS, /@media \(max-width: 768px\) \{ \.notes-panel \{ display: none; \} \}/);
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
  test('選字點色點劃線後，直接打開筆記輸入框；Esc 關掉時劃線照留', async (t) => {
    if (!browser) { t.skip('無法啟動 Chromium'); return; }
    const ctx = await browser.newContext({ viewport: { width: 1280, height: 800 }, serviceWorkers: 'block' });
    const page = await ctx.newPage();
    await page.goto(`http://127.0.0.1:${port}/?file=${encodeURIComponent(FILE)}`, { waitUntil: 'networkidle' });
    await page.waitForFunction(() => document.querySelector('#markdownBody') && document.querySelector('#markdownBody').textContent.includes('凡所有相'));
    const box = await page.evaluate(() => {
      const w = document.createTreeWalker(document.getElementById('markdownBody'), NodeFilter.SHOW_TEXT);
      let n;
      while ((n = w.nextNode())) {
        const k = n.textContent.indexOf('凡所有相');
        if (k >= 0) { const r = document.createRange(); r.setStart(n, k); r.setEnd(n, k + 4); const a = r.getClientRects()[0]; return { x1: a.left + 1, x2: a.right - 1, y: a.top + a.height / 2 }; }
      }
      return null;
    });
    await page.mouse.move(box.x1, box.y);
    await page.mouse.down();
    await page.mouse.move(box.x2, box.y, { steps: 5 });
    await page.mouse.up();
    await page.waitForFunction(() => { const b = document.querySelector('.hl-swatch[data-hl-color="y"]'); return b && b.offsetParent !== null; });
    await page.click('.hl-swatch[data-hl-color="y"]');
    await page.waitForSelector('#hlNoteEditor textarea', { state: 'visible', timeout: 3000 });
    await page.waitForTimeout(400);
    assert.equal(await page.evaluate(() => document.activeElement && document.activeElement.id), 'hlNoteText', '游標直接在輸入框');
    assert.equal(await page.isVisible('#hlNoteEditor'), true, '開了之後不會馬上被關掉');
    await page.keyboard.press('Escape');
    await page.waitForTimeout(300);
    assert.equal(await page.isVisible('#hlNoteEditor'), false);
    const data = await page.evaluate(() => JSON.parse(localStorage.getItem('mdWebview-user-highlights') || '[]'));
    assert.equal(data.length, 1, '劃線照留');
    assert.equal(data[0].c, 'y');
    assert.ok(!data[0].n);
    await ctx.close();
  });
  test('本篇筆記側欄：寬螢幕可開、依經文順序列出、點卡片跳到劃線；手機沒有這顆鈕', async (t) => {
    if (!browser) { t.skip('無法啟動 Chromium'); return; }
    const now = Date.now();
    const hl = [
      { id: 'p2', filePath: FILE, line: 7, off: 0, q: '凡所有相', pre: '', suf: '，皆是', c: 'g', ts: now, n: '無相', nAt: now },
      { id: 'p1', filePath: FILE, line: 5, off: 0, q: '爾時，世尊食時', pre: '', suf: '，著衣', c: 'r', ts: now }
    ];
    const ctx = await browser.newContext({ viewport: { width: 1280, height: 800 }, serviceWorkers: 'block' });
    await ctx.addInitScript((h) => { if (!sessionStorage.getItem('s')) { sessionStorage.setItem('s', '1'); localStorage.setItem('mdWebview-user-highlights', JSON.stringify(h)); } }, hl);
    const page = await ctx.newPage();
    const errs = [];
    page.on('pageerror', e => { if (!/sandboxed/.test(e.message)) errs.push(e.message); });
    await page.goto(`http://127.0.0.1:${port}/?file=${encodeURIComponent(FILE)}`, { waitUntil: 'networkidle' });
    await page.waitForFunction(() => { const b = document.getElementById('notesPanelBtn'); return b && !b.hidden; });
    await page.click('#notesPanelBtn');
    await page.waitForSelector('#notesPanel:not(.collapsed) .np-card');
    assert.deepEqual(await page.evaluate(() => [...document.querySelectorAll('.np-card')].map(c => c.dataset.npId)), ['p1', 'p2']);
    assert.equal(await page.textContent('#notesPanelCount'), '2 處劃線・1 則筆記');
    await page.click('#notesPanelOnly');
    assert.deepEqual(await page.evaluate(() => [...document.querySelectorAll('.np-card')].map(c => c.dataset.npId)), ['p2']);
    await page.click('[data-np-go="p2"]');
    assert.equal(await page.evaluate(() => document.querySelector('.np-card.is-here').dataset.npId), 'p2');
    await page.reload({ waitUntil: 'networkidle' });
    await page.waitForSelector('#notesPanel:not(.collapsed)', { timeout: 5000 });
    assert.deepEqual(errs, []);
    await ctx.close();
    const phone = await browser.newContext({ viewport: { width: 375, height: 740 }, hasTouch: true, isMobile: true, serviceWorkers: 'block' });
    const pp = await phone.newPage();
    await pp.goto(`http://127.0.0.1:${port}/?file=${encodeURIComponent(FILE)}`, { waitUntil: 'networkidle' });
    await pp.waitForTimeout(500);
    assert.equal(await pp.evaluate(() => document.getElementById('notesPanelBtn').hidden), true);
    await phone.close();
  });
  test('桌機點有筆記的劃線：色點和動作在同一列、不出現沒作用的朗讀鈕（網站開朗讀時）', async (t) => {
    if (!browser) { t.skip('無法啟動 Chromium'); return; }
    const now = Date.now();
    const hl = [{ id: 'k1', filePath: FILE, line: 7, off: 0, q: '凡所有相', pre: '', suf: '，皆是', c: 'b', ts: now, n: 'okko', nAt: now }];
    const ctx = await browser.newContext({ viewport: { width: 1280, height: 800 }, serviceWorkers: 'block' });
    await ctx.addInitScript((h) => { if (!sessionStorage.getItem('s')) { sessionStorage.setItem('s', '1'); localStorage.setItem('mdWebview-user-highlights', JSON.stringify(h)); } }, hl);
    const page = await ctx.newPage();
    await page.goto(`http://127.0.0.1:${port}/?file=${encodeURIComponent(FILE)}`, { waitUntil: 'networkidle' });
    await page.waitForFunction(() => document.querySelector('#markdownBody') && document.querySelector('#markdownBody').textContent.includes('凡所有相'));
    await page.evaluate(() => document.body.classList.add('tts-enabled'));
    await page.waitForTimeout(400);
    const pt = await page.evaluate(() => {
      const w = document.createTreeWalker(document.getElementById('markdownBody'), NodeFilter.SHOW_TEXT);
      let n;
      while ((n = w.nextNode())) {
        const k = n.textContent.indexOf('所有');
        if (k >= 0) { const r = document.createRange(); r.setStart(n, k); r.setEnd(n, k + 1); const a = r.getBoundingClientRect(); return { x: a.left + a.width / 2, y: a.top + a.height / 2 }; }
      }
      return null;
    });
    await page.mouse.click(pt.x, pt.y);
    await page.waitForFunction(() => { const b = document.getElementById('selectionHlNoteBtn'); return b && b.offsetParent !== null; });
    const m = await page.evaluate(() => {
      const pp = document.getElementById('selectionSharePopup');
      const mid = el => { const r = el.getBoundingClientRect(); return r.top + r.height / 2; };
      const sw = pp.querySelector('.hl-swatches');
      const acts = [...pp.querySelectorAll('.sel-actions button')].filter(e => e.offsetParent);
      return {
        read: !!document.getElementById('selectionReadBtn').offsetParent,
        acts: acts.map(e => e.textContent.trim()),
        sameRow: acts.every(e => Math.abs(mid(e) - mid(pp.querySelector('.sel-hl'))) < 12),
        swatchRow: new Set([...sw.querySelectorAll('.hl-swatch')].map(e => Math.round(e.getBoundingClientRect().top))).size,
        preview: !!pp.querySelector('.sel-hl-note').offsetParent
      };
    });
    assert.equal(m.read, false, '點已劃線處沒有選字，朗讀鈕不顯示');
    // 「離線」：把這處劃線存成離線朗讀（2026-12-07）
    assert.deepEqual(m.acts, ['編輯筆記', '複製', '離線', '取消劃線']);
    assert.equal(m.preview, true);
    assert.equal(m.swatchRow, 1);
    assert.equal(m.sameRow, true, '色點和動作在同一列');
    await ctx.close();
  });
  test('筆記自動儲存：打字停手就存、Esc 與點別處關掉都存、清空＝刪除筆記', async (t) => {
    if (!browser) { t.skip('無法啟動 Chromium'); return; }
    const now = Date.now();
    const hl = [
      { id: 'as1', filePath: FILE, line: 5, off: 0, q: '爾時，世尊食時', pre: '', suf: '，著衣', c: 'r', ts: now },
      { id: 'as2', filePath: FILE, line: 7, off: 0, q: '凡所有相', pre: '', suf: '，皆是', c: 'g', ts: now, n: '舊筆記', nAt: now }
    ];
    const ctx = await browser.newContext({ viewport: { width: 1280, height: 800 }, serviceWorkers: 'block' });
    await ctx.addInitScript((h) => { if (!sessionStorage.getItem('s')) { sessionStorage.setItem('s', '1'); localStorage.setItem('mdWebview-user-highlights', JSON.stringify(h)); } }, hl);
    const page = await ctx.newPage();
    const errs = [];
    page.on('pageerror', e => { if (!/sandboxed/.test(e.message)) errs.push(e.message); });
    await page.goto(`http://127.0.0.1:${port}/?file=${encodeURIComponent(FILE)}`, { waitUntil: 'networkidle' });
    await page.waitForFunction(() => document.querySelector('#markdownBody') && document.querySelector('#markdownBody').textContent.includes('凡所有相'));
    await page.waitForTimeout(400);
    const noteOf = id => page.evaluate((i) => (JSON.parse(localStorage.getItem('mdWebview-user-highlights')).find(h => h.id === i) || {}).n || '', id);
    const tap = async (s) => {
      const pt = await page.evaluate((q) => {
        const w = document.createTreeWalker(document.getElementById('markdownBody'), NodeFilter.SHOW_TEXT);
        let n;
        while ((n = w.nextNode())) { const k = n.textContent.indexOf(q); if (k >= 0) { const r = document.createRange(); r.setStart(n, k); r.setEnd(n, k + 1); const a = r.getBoundingClientRect(); return { x: a.left + a.width / 2, y: a.top + a.height / 2 }; } }
        return null;
      }, s);
      await page.mouse.click(pt.x, pt.y);
      await page.waitForFunction(() => { const b = document.getElementById('selectionHlNoteBtn'); return b && b.offsetParent !== null; });
      await page.click('#selectionHlNoteBtn');
      await page.waitForSelector('#hlNoteEditor textarea', { state: 'visible' });
    };
    // 1. 打字停手：框還開著就已經存了
    await tap('世尊');
    assert.equal(await page.locator('#hlNoteEditor .hl-note-cancel').count(), 0, '沒有取消鈕');
    await page.keyboard.type('自動');
    await page.waitForTimeout(1300);
    assert.equal(await noteOf('as1'), '自動');
    assert.equal(await page.textContent('#hlNoteStatus'), '已自動儲存');
    // 2. Esc 關掉也存
    await page.keyboard.type('儲存');
    await page.keyboard.press('Escape');
    await page.waitForTimeout(200);
    assert.equal(await page.isVisible('#hlNoteEditor'), false);
    assert.equal(await noteOf('as1'), '自動儲存');
    // 3. 點別處關掉也存
    await tap('世尊');
    await page.keyboard.type('！');
    await page.mouse.click(30, 760);
    await page.waitForTimeout(200);
    assert.equal(await page.isVisible('#hlNoteEditor'), false);
    assert.equal(await noteOf('as1'), '自動儲存！');
    // 4. 清空後關掉＝刪除筆記，劃線照留
    await tap('所有');
    await page.fill('#hlNoteEditor textarea', '');
    await page.keyboard.press('Escape');
    await page.waitForTimeout(200);
    assert.equal(await noteOf('as2'), '');
    assert.equal(await page.evaluate(() => JSON.parse(localStorage.getItem('mdWebview-user-highlights')).length), 2);
    assert.deepEqual(errs, []);
    await ctx.close();
  });
});
