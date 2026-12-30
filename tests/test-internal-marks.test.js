/**
 * @file tests/test-internal-marks.test.js
 * 內部測試文章的個人劃線與筆記、附出處複製、內部搜尋（2026-12-30）：
 * 劃線只有自己看得到；移出內測或功能關閉後，伺服器不再給、裝置上也收掉，重新加入就回來；
 * 檔名與選取的字不送到公開的 API。
 */
'use strict';
const fs = require('fs');
const os = require('os');
const path = require('path');

const TMP = fs.mkdtempSync(path.join(os.tmpdir(), 'mdw-internal-marks-'));
const VAULT = path.join(TMP, 'vault');
const INNER = path.join(TMP, 'internal');
const html = (title, body) => `<!DOCTYPE html><html><head><meta charset="utf-8"><title>${title}</title><style>body{margin:0;font:18px/1.9 serif}main{padding:60px 16px}</style></head><body><main><h1>${title}</h1>${body}</main></body></html>`;
fs.mkdirSync(path.join(VAULT, '經'), { recursive: true });
fs.mkdirSync(path.join(INNER, '批'), { recursive: true });
fs.writeFileSync(path.join(VAULT, '經', '密稿.md'), '# 密稿\n\n公開的同名檔案。\n');
fs.writeFileSync(path.join(VAULT, '經', '公開頁.page.html'), html('公開頁《對照》', '<h2>甲段</h2><p>觀自在菩薩行深般若。</p>'));
fs.writeFileSync(path.join(INNER, '批', '密稿.md'), '# 密稿\n\n## 第一節\n\n前面的字，照見五蘊皆空，後面的字。\n');
fs.writeFileSync(path.join(INNER, '批', '密頁.page.html'), html('密頁對照', '<h2>乙段</h2><p>前面的字，色即是空空即是色，後面的字。</p>'));

process.env.CONFIG_PATH = path.join(TMP, 'config.json');
process.env.INDEX_DIR = path.join(TMP, 'index');
process.env.PUBLIC_BASE_URL = 'https://reader.example';
process.env.MAIL_PROVIDER = 'log';
delete process.env.INTERNAL_DIR;
fs.writeFileSync(process.env.CONFIG_PATH, JSON.stringify({ admin: { username: 'old', passwordHash: 'x' }, settings: { mdRoot: VAULT, siteName: '測試站' } }));

const { test, describe, before, after } = require('node:test');
const assert = require('node:assert/strict');

const MD = 'internal:批/密稿.md';
const PG = 'internal:批/密頁.page.html';

describe('附出處：互動網頁與內部測試文章', () => {
  const C = require('../cite-copy.js');
  test('內部的標明「內部測試稿」；沒有行號的只寫篇名與標題', () => {
    assert.equal(C.titleOfFile(PG), '密頁');
    assert.equal(C.titleOfFile(MD), '密稿');
    assert.equal(C.buildCitation({ text: '照見\n五蘊', fileTitle: '密稿', heading: '第一節', line: 5, draft: true, url: 'https://x/#internal=a' }),
      '《密稿》〈第一節〉：「照見五蘊」(內部測試稿，第 5 行)\nhttps://x/#internal=a');
    assert.equal(C.buildCitation({ text: '觀自在', fileTitle: '對照', heading: '甲段', line: null, page: true }), '《對照》〈甲段〉：「觀自在」');
  });
  test('匯出的劃線：內部文章的連結把檔名放在 # 後面', () => {
    const md = require('../highlights.js').buildLibraryMarkdown({ bookmarks: [{ filePath: MD, fileName: '密稿' }], baseUrl: 'https://x/', docs: new Map(), dateText: '',
      highlights: [{ id: 'a', filePath: MD, line: 5, off: 5, q: '照見五蘊', pre: '', suf: '', c: 'r', ts: 1 }] });
    assert.ok(md.includes('https://x/#internal=') && !md.includes('?file='), md);
    assert.ok(md.includes('內部測試文章，以下是'));
  });
});

describe('內部測試文章的個人劃線', () => {
  let srv, base, db, tester;
  const cookies = {};
  const account = (email, extra) => {
    const u = db.createUser(Object.assign({ email, emailVerifiedAt: Date.now(), displayName: email.split('@')[0] }, extra));
    const token = require('crypto').randomBytes(16).toString('hex');
    db.createSession(u.id, token, { ttlMs: 3600e3 });
    cookies[email.split('@')[0]] = token;
    return u;
  };
  const free = () => require('../lib/auth.js').apiRateLimits.clear();
  const call = async (who, body, url = '/api/me/sync') => {
    free();
    const r = await fetch(base + url, { method: body ? 'POST' : 'GET', headers: { Cookie: `mdw_sid=${cookies[who]}`, 'Content-Type': 'application/json', Origin: base }, body: body && JSON.stringify(body) });
    return r.json();
  };
  before(async () => {
    srv = require('../server.js');
    db = require('../lib/db.js');
    await new Promise(r => srv.server.listen(0, '127.0.0.1', r));
    base = `http://127.0.0.1:${srv.server.address().port}`;
    account('boss@example.org', { role: 'admin' });
    account('wire@example.org', { isTester: true });
    tester = account('tester@example.org', { isTester: true });
  });
  after(async () => {
    srv.resetTreeWatcher(); srv.resetDictWatcher(); srv.resetConfigWatcher();
    await srv.terminateWorkerPools();
    srv.server.closeAllConnections();
    await new Promise(r => srv.server.close(r));
    db.close();
    fs.rmSync(TMP, { recursive: true, force: true });
  });

  test('同步：移出內測或功能關閉就不回傳、不匯出；資料留著，加回來就有', async () => {
    const now = Date.now();
    const first = await call('wire', { cursor: 0,
      bookmarks: [{ path: MD, title: '密稿', updatedAt: now }, { path: '經/密稿.md', title: '密稿', updatedAt: now }],
      highlights: [{ id: 'hlinner0001', path: MD, line: 5, off: 5, q: '照見五蘊', pre: '', suf: '', c: 'r', updatedAt: now, n: '密註', nAt: now }] });
    assert.deepEqual([first.inner, first.bookmarks.length, first.highlights.length], [true, 2, 1]);
    const u = db.getUserByEmail('wire@example.org');
    const cfg = require('../lib/config.js').config.settings;
    const hidden = async () => {
      const r = await call('wire', { cursor: 0 });
      assert.deepEqual([r.inner, r.bookmarks.map(b => b.path), r.highlights.length], [false, ['經/密稿.md'], 0]);
      const out = JSON.stringify(await call('wire', null, '/api/me/export'));
      assert.ok(out.includes('經/密稿.md') && !out.includes('internal:') && !out.includes('密註'));
    };
    db.updateUser(u.id, { isTester: 0 });
    await hidden();
    db.updateUser(u.id, { isTester: 1 });
    cfg.internalEnabled = false;
    await hidden();
    delete cfg.internalEnabled;
    const back = await call('wire', { cursor: 0 });
    assert.deepEqual([back.inner, back.bookmarks.length, back.highlights[0].n], [true, 2, '密註']);
    assert.ok(JSON.stringify(await call('wire', null, '/api/me/export')).includes('密註'));
    // 別的內測人員與管理員拿不到
    assert.equal((await call('boss', { cursor: 0 })).highlights.length, 0);
  });

  let playwright = null;
  try { playwright = require('playwright'); } catch (_) {}
  test('瀏覽器：劃線、筆記、附出處、內部搜尋；移出內測後收掉，加回來就回來', { skip: !playwright, timeout: 120000 }, async () => {
    const browser = await playwright.chromium.launch();
    try {
      const M = require('../internal-library.js');
      const ctx = await browser.newContext({ viewport: { width: 1280, height: 820 }, serviceWorkers: 'block' });
      await ctx.addCookies([{ name: 'mdw_sid', value: cookies.tester, url: base }]);
      await ctx.addInitScript(() => { try { localStorage.setItem('mdWebview-user-firstchoice', 'full'); } catch (_) {} });
      free();
      const page = await ctx.newPage();
      page.setDefaultTimeout(8000);
      const errors = [], sent = [];
      page.on('pageerror', e => { if (!/serviceWorker/.test(String(e))) errors.push(String(e)); });
      page.on('request', r => sent.push([r.url(), r.postData() || '']));
      const drag = async (fr, box, word) => {
        await fr.evaluate(() => getSelection().removeAllRanges()); // 從選取的字上按下去會變成拖曳文字
        const r = await fr.evaluate((w) => {
          const tw = document.createTreeWalker(document.getElementById('markdownBody') || document.body, NodeFilter.SHOW_TEXT);
          for (let t = tw.nextNode(); t; t = tw.nextNode()) {
            const i = t.data.indexOf(w);
            if (i < 0) continue;
            const g = document.createRange(); g.setStart(t, i); g.setEnd(t, i + w.length);
            const b = g.getBoundingClientRect();
            return [b.left + 1, b.right - 1, b.top + b.height / 2];
          }
          return null;
        }, word);
        const at = [box.x + r[0], box.x + r[1], box.y + r[2]];
        await page.mouse.move(at[0], at[2]);
        await page.mouse.down();
        await page.mouse.move(at[1], at[2], { steps: 6 });
        await page.mouse.up();
        await page.waitForSelector('#selectionSharePopup.visible').catch(async e => { await page.screenshot({ path: '/tmp/fail.png' }); throw e; });
        return at;
      };
      const cite = async () => {
        await page.click('#selectionMoreBtn');
        for (const id of ['selectionOfflineBtn', 'selectionCardBtn', 'selectionFindBtn']) assert.equal(await page.isVisible('#' + id), false, id);
        assert.equal(await page.isVisible('#selectionHlNoteNewBtn'), !page.url().includes('#internal='));
        await page.click('#selectionCiteBtn');
        const t = await page.textContent('#citePreview');
        await page.click('#citeOverlay [data-cite-close]');
        return t;
      };
      const marks = () => page.evaluate(() => JSON.parse(localStorage.getItem('mdWebview-user-highlights') || '[]'));

      // ── Markdown ──
      await page.goto(base + '/' + M.hashFor(MD));
      await page.waitForFunction(() => document.getElementById('markdownBody').textContent.includes('照見五蘊'));
      await page.waitForSelector('#internalNotesBtn', { state: 'visible' });
      const zero = { x: 0, y: 0 };
      await drag(page, zero, '照見五蘊皆空');
      let c = await cite();
      assert.match(c, /^《密稿》〈第一節〉：「.*五蘊.*」\(內部測試稿，第 \d+ 行\)\nhttp.*#internal=/);
      await drag(page, zero, '照見五蘊皆空');
      await page.click('.hl-swatch[data-hl-color="g"]');
      // 劃線後打開的是同一個筆記面板：新筆記預設公開，改選「自己的」
      await page.waitForSelector('#internalNotes .annot-text');
      assert.equal(await page.isChecked('input[name="annot-pub"][value="1"]'), true, '預設公開');
      assert.equal(await page.textContent('.annot-save'), '公開');
      assert.equal(await page.isVisible('.annot-name-label'), true);
      await page.check('input[name="annot-pub"][value="0"]');
      assert.equal(await page.textContent('.annot-who-hint'), '只有你看得到');
      assert.equal(await page.isVisible('.annot-name-label'), false);
      await page.fill('#internalNotes .annot-text', '自己看的筆記');
      await page.click('.annot-save');
      await page.waitForFunction(() => (localStorage.getItem('mdWebview-user-highlights') || '').includes('自己看的筆記'));
      assert.match(await page.textContent('.annot-item.own'), /自己看的筆記[\s\S]*自己的/);
      assert.equal(await page.textContent('#internalNotesBtn .copy-link-label'), '筆記 1');
      const pubs = async () => (await call('boss', null, '/api/internal/notes?path=' + encodeURIComponent(MD))).notes.map(n => n.body);
      assert.deepEqual(await pubs(), [], '自己的沒有送出去');
      // 改成公開，再改回自己的：只會在其中一邊
      await page.click('.annot-item.own [data-act="edit"]');
      assert.equal(await page.isChecked('input[name="annot-pub"][value="0"]'), true, '原有的個人筆記維持自己的');
      await page.check('input[name="annot-pub"][value="1"]');
      await page.fill('#internalNotes .annot-name', '測試甲');
      page.once('dialog', d => { assert.match(d.message(), /公開/); d.accept(); }); // 自己的改成公開要再確認
      await page.click('.annot-save');
      await page.waitForSelector('.annot-item .annot-tag.pub');
      assert.deepEqual(await pubs(), ['自己看的筆記']);
      assert.ok(!(await marks()).some(h => h.n), '自己的那份拿掉了');
      assert.equal((await marks()).length, 1, '劃線留著');
      // 點劃線：小選單也列出公開筆記，點了打開面板
      await page.click('#internalNotes .annot-close');
      const spot = await page.evaluate(() => { for (const h of CSS.highlights.get('mdw-annot')) { const b = h.getBoundingClientRect(); return [b.left + b.width / 2, b.top + b.height / 2]; } });
      await page.mouse.click(...spot);
      await page.waitForSelector('#selectionSharePopup.hl-edit #selectionHlPublicBtn', { state: 'visible' });
      await page.click('#selectionHlPublicBtn');
      await page.click('.annot-item.on [data-act="edit"]');
      await page.check('input[name="annot-pub"][value="0"]');
      await page.click('.annot-save');
      await page.waitForSelector('.annot-item.own');
      assert.deepEqual(await pubs(), []);
      assert.deepEqual((await marks()).map(h => [h.c, h.n]), [['g', '自己看的筆記']], '回到原來那處劃線');
      await page.click('#internalNotes .annot-close');

      // 右側一次只有一欄：側欄「本篇筆記」連到筆記面板，關掉後側欄放回來
      await page.click('#notesPanelBtn');
      await page.click('#internalNotesBtn');
      assert.equal(await page.evaluate(() => document.getElementById('notesPanel').classList.contains('collapsed')), true);
      await page.click('#internalNotes .annot-close');
      assert.equal(await page.evaluate(() => document.getElementById('notesPanel').classList.contains('collapsed')), false);
      await page.click('#notesPanelBtn');

      // 選詞做「內部搜尋」
      await drag(page, zero, '後面的字');
      await page.click('#selectionInnerSearchBtn');
      await page.waitForSelector('#internalLibrary .internal-hit mark');
      assert.equal(await page.inputValue('#internalLibrary .internal-filter'), '後面的字');
      assert.ok((await page.textContent('#internalLibrary .internal-find')).includes('2 篇'));

      // ── 互動網頁：個人劃線與共用註解並存，互不合併 ──
      await page.click(`#internalLibrary .internal-hit[data-file="${PG}"]`);
      await page.waitForSelector('.html-page-frame');
      const frame = () => page.frames().find(x => x.url().includes('/html-page?'));
      await page.frameLocator('.html-page-frame').locator('h2').waitFor();
      await page.waitForTimeout(400);
      const box = await page.locator('.html-page-frame').boundingBox();
      await drag(frame(), box, '色即是空空即是色');
      await page.click('#selectionAnnotBtn');
      await page.fill('#internalNotes .annot-text', '大家看的筆記');
      await page.click('#internalNotes .annot-save');
      await page.waitForSelector('#internalNotes article.annot-item');
      await page.click('#internalNotes .annot-close');
      await frame().waitForFunction(() => CSS.highlights.has('mdview-n'));
      const at = await drag(frame(), box, '空空即');
      c = await cite();
      assert.match(c, /^《密頁對照》〈乙段〉：「[^」]+」\(內部測試稿\)\nhttp.*#internal=/);
      await drag(frame(), box, '空空即');
      await page.click('.hl-swatch[data-hl-color="b"]');
      await frame().waitForFunction(() => CSS.highlights.has('mdview-b') && CSS.highlights.has('mdview-n'));
      await page.click('#internalNotes .annot-close');
      const pgMark = (await marks()).find(h => h.filePath === PG);
      assert.ok(pgMark && pgMark.q.length <= 3, '沒有和共用註解併成一處');
      // 點自己的劃線＝小選單（也列出公開筆記）；點旁邊只有公開筆記的字＝打開面板
      await page.waitForTimeout(500);
      await page.mouse.click((at[0] + at[1]) / 2, at[2]);
      await page.waitForSelector('#selectionSharePopup.visible.hl-edit');
      assert.match(await page.textContent('#selectionHlPublicBtn'), /測試甲：大家看的筆記/);
      await page.keyboard.press('Escape');
      await page.mouse.click(at[0] - 25, at[2]);
      await page.waitForSelector('#internalNotes article.annot-item.on');
      await page.click('#internalNotes .annot-close');

      // 公開的互動網頁：附出處沒有「內部測試稿」，也沒有註解與內部搜尋
      await page.goto(base + '/?file=' + encodeURIComponent('經/公開頁.page.html'));
      await page.frameLocator('.html-page-frame').locator('h2').waitFor();
      await page.waitForTimeout(400);
      await drag(frame(), await page.locator('.html-page-frame').boundingBox(), '菩薩行深');
      for (const id of ['selectionAnnotBtn', 'selectionInnerSearchBtn']) assert.equal(await page.isVisible('#' + id), false, id);
      c = await cite();
      assert.match(c, /^《對照》〈甲段〉：「[^」]+」\nhttp[^#]+$/);

      // 送出去的只有同步與內部 API
      for (let i = 0; i < 60; i++) {
        if ((await call('tester', { cursor: 0 })).highlights.filter(h => !h.deleted).length === 2) break;
        await new Promise(r => setTimeout(r, 200));
      }
      const leak = sent.filter(([u, b]) => /internal:|密頁|密稿|五蘊|空空即/.test(decodeURIComponent(u).split('#')[0] + b) && !/\/api\/(internal\/|me\/sync|term-card)/.test(u));
      assert.deepEqual(leak, []);

      // ── 移出內測：重新打開後裝置上什麼都不留，帳號上還在 ──
      db.updateUser(tester.id, { isTester: 0 });
      free();
      await page.reload();
      await page.waitForFunction(() => !JSON.stringify({ ...localStorage }).includes('internal:'));
      const stored = await page.evaluate(() => JSON.stringify({ ...localStorage }));
      assert.ok(!/密頁|自己看的筆記|五蘊|第一節|乙段/.test(stored), stored);
      const rows = () => db.getDb().prepare('SELECT COUNT(*) AS n FROM highlights WHERE user_id = ? AND deleted_at IS NULL').get(tester.id).n;
      assert.equal(rows(), 2, '沒有被當成刪除');
      // 加回來：劃線與筆記都回來
      db.updateUser(tester.id, { isTester: 1 });
      free();
      await page.reload();
      await page.waitForFunction(() => (localStorage.getItem('mdWebview-user-highlights') || '').includes('自己看的筆記'));
      const back = await marks();
      assert.deepEqual(back.map(h => h.filePath).sort(), [MD, PG].sort(), '沒有被搬到同名的公開檔');
      assert.equal(rows(), 2);
      assert.deepEqual(errors, []);
    } finally { await browser.close(); }
  });
});
