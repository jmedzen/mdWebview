/**
 * @file tests/test-internal-notes-safety.test.js
 * 公開筆記的資料保護（2026-12-30 協作平台審計第一批）：不接到別篇、刪除可復原、不互相覆蓋、
 * 名字不能冒用、移出內測後匯出不帶內部原文。
 */
'use strict';
const fs = require('fs');
const os = require('os');
const path = require('path');

const TMP = fs.mkdtempSync(path.join(os.tmpdir(), 'mdw-notes-safe-'));
const VAULT = path.join(TMP, 'vault');
const INNER = path.join(TMP, 'internal');
fs.mkdirSync(VAULT);
const put = (rel, text) => { fs.mkdirSync(path.dirname(path.join(INNER, rel)), { recursive: true }); fs.writeFileSync(path.join(INNER, rel), text); };
fs.writeFileSync(path.join(VAULT, 'a.md'), '# a\n');
put('甲書/序.md', '# 序\n\n甲書的序，談的是照見五蘊皆空的道理。\n');
put('乙書/序.md', '# 序\n\n乙書完全不同的內容。\n');
put('稿.md', '# 稿\n\n前面的字，照見五蘊皆空，後面的字。\n');

process.env.CONFIG_PATH = path.join(TMP, 'config.json');
process.env.INDEX_DIR = path.join(TMP, 'index');
process.env.PUBLIC_BASE_URL = 'https://reader.example';
process.env.MAIL_PROVIDER = 'log';
delete process.env.INTERNAL_DIR;
fs.writeFileSync(process.env.CONFIG_PATH, JSON.stringify({ admin: { username: 'old', passwordHash: 'x' }, settings: { mdRoot: VAULT, siteName: '測試站' } }));

const { test, describe, before, after, beforeEach } = require('node:test');
const assert = require('node:assert/strict');
const enc = encodeURIComponent;
const P = rel => `internal:${rel}`;

describe('公開筆記的資料保護', () => {
  let srv, base, db, N;
  const cookies = {}, users = {};
  const account = (name, extra) => {
    const u = db.createUser(Object.assign({ email: `${name}@example.org`, emailVerifiedAt: Date.now(), displayName: name }, extra));
    const token = require('crypto').randomBytes(16).toString('hex');
    db.createSession(u.id, token, { ttlMs: 3600e3 });
    cookies[name] = token; users[name] = u;
    return u;
  };
  const free = () => require('../lib/auth.js').apiRateLimits.clear();
  const call = async (who, url, body, method) => {
    free();
    const r = await fetch(base + url, { method: method || (body ? 'POST' : 'GET'), headers: { Cookie: `mdw_sid=${cookies[who]}`, 'Content-Type': 'application/json', Origin: base }, body: body && JSON.stringify(body) });
    return { status: r.status, json: await r.json() };
  };
  const write = async (who, rel, body, extra) => (await call(who, '/api/internal/notes', Object.assign({ path: P(rel), body, line: 3, off: 5, q: '照見五蘊皆空', pre: '前面的字，', suf: '，後面的字。' }, extra))).json.note;
  const read = async (who, rel) => (await call(who, `/api/internal/notes?path=${enc(P(rel))}`)).json;
  const files = () => { const out = []; const walk = d => { for (const e of fs.readdirSync(d, { withFileTypes: true })) { const f = path.join(d, e.name); if (e.isDirectory()) walk(f); else { const st = fs.statSync(f); out.push({ relPath: P(path.relative(INNER, f)), fullPath: f, size: st.size, mtime: st.mtimeMs }); } } }; walk(INNER); return out; };

  before(async () => {
    srv = require('../server.js');
    db = require('../lib/db.js');
    N = require('../lib/internal-notes.js');
    await new Promise(r => srv.server.listen(0, '127.0.0.1', r));
    base = `http://127.0.0.1:${srv.server.address().port}`;
    account('boss', { role: 'admin' });
    account('amy', { isTester: true });
    account('bob', { isTester: true });
  });
  beforeEach(() => { db.getDb().exec('DELETE FROM internal_notes; DELETE FROM internal_note_files'); });
  after(async () => {
    srv.resetTreeWatcher(); srv.resetDictWatcher(); srv.resetConfigWatcher();
    await srv.terminateWorkerPools();
    srv.server.closeAllConnections();
    await new Promise(r => srv.server.close(r));
    db.close();
    fs.rmSync(TMP, { recursive: true, force: true });
  });

  test('刪掉「甲書/序」，筆記不會跑到內容不同的「乙書/序」；放回來就還在', async () => {
    await write('amy', '甲書/序.md', '甲的筆記', { q: '甲書的序', pre: '', suf: '，談的是' });
    const text = fs.readFileSync(path.join(INNER, '甲書/序.md'), 'utf8');
    fs.unlinkSync(path.join(INNER, '甲書/序.md'));
    await N.followMoves(files());
    assert.deepEqual(N.counts(), { [P('甲書/序.md')]: 1 });
    assert.equal((await read('bob', '乙書/序.md')).notes.length, 0);
    put('甲書/序.md', text);
    await N.followMoves(files());
    assert.equal((await read('bob', '甲書/序.md')).notes.length, 1);
  });

  test('改檔名、換資料夾：內容相同就跟過去；換資料夾又改過內容，引用的原文還在也跟過去', async () => {
    await write('amy', '稿.md', '意見');
    fs.renameSync(path.join(INNER, '稿.md'), path.join(INNER, '二稿.md'));
    await N.followMoves(files());
    assert.deepEqual(N.counts(), { [P('二稿.md')]: 1 }, '改檔名');
    await N.followMoves(files());
    const old = fs.readFileSync(path.join(INNER, '二稿.md'), 'utf8');
    fs.unlinkSync(path.join(INNER, '二稿.md'));
    put('新夾/二稿.md', old.replace('# 稿', '# 稿（修訂）\n\n新加一段。'));
    await N.followMoves(files());
    assert.deepEqual(N.counts(), { [P('新夾/二稿.md')]: 1 }, '搬家又改過');
    // 內容相同的有兩個：不猜
    await N.followMoves(files());
    const now = fs.readFileSync(path.join(INNER, '新夾/二稿.md'));
    fs.unlinkSync(path.join(INNER, '新夾/二稿.md'));
    put('丙.md', now); put('丁.md', now);
    await N.followMoves(files());
    assert.deepEqual(N.counts(), { [P('新夾/二稿.md')]: 1 });
    fs.unlinkSync(path.join(INNER, '丙.md')); fs.unlinkSync(path.join(INNER, '丁.md'));
    put('稿.md', old);
  });

  test('自己刪的只有自己看得到、可以復原；管理員刪的，寫的人看得到，只有管理員能復原，並記進稽核紀錄', async () => {
    const n = await write('amy', '稿.md', '意見');
    await call('amy', '/api/internal/notes/delete', { id: n.id });
    assert.deepEqual([(await read('amy', '稿.md')).notes.length, (await read('amy', '稿.md')).deleted.map(x => [x.body, x.canRestore, x.byAdmin])], [0, [['意見', true, false]]]);
    for (const who of ['bob', 'boss']) assert.deepEqual((await read(who, '稿.md')).deleted, [], who);
    for (const who of ['bob', 'boss']) assert.equal((await call(who, '/api/internal/notes/restore', { id: n.id })).status, 404);
    assert.equal((await call('amy', '/api/internal/notes/restore', { id: n.id })).json.note.body, '意見');

    await call('boss', '/api/internal/notes/delete', { id: n.id });
    assert.deepEqual((await read('amy', '稿.md')).deleted.map(x => [x.byAdmin, x.canRestore]), [[true, false]]);
    assert.deepEqual((await read('bob', '稿.md')).deleted, []);
    assert.equal((await call('amy', '/api/internal/notes/restore', { id: n.id })).json.code, 'BY_ADMIN');
    assert.equal((await call('boss', '/api/internal/notes/restore', { id: n.id })).status, 200);
    assert.equal((await read('amy', '稿.md')).notes.length, 1);
    const ev = db.listEvents({ event: 'admin_note', limit: 5 });
    assert.deepEqual(ev.map(e => [e.event, e.user_id, e.actor_id]), [['admin_note_restore', users.amy.id, users.boss.id], ['admin_note_delete', users.amy.id, users.boss.id]]);
    assert.ok(!JSON.stringify(ev).includes('意見') && !JSON.stringify(ev).includes('稿'));

    // 30 天後清掉；改成「自己的」則馬上清掉
    await call('amy', '/api/internal/notes/delete', { id: n.id });
    N.purge(db.getDb(), Date.now() + N.KEEP_DELETED_MS - 60000);
    assert.equal((await read('amy', '稿.md')).deleted.length, 1);
    N.purge(db.getDb(), Date.now() + N.KEEP_DELETED_MS + 60000);
    assert.equal((await read('amy', '稿.md')).deleted.length, 0);
    const m = await write('amy', '稿.md', '收回');
    assert.equal((await call('boss', '/api/internal/notes/delete', { id: m.id, withdraw: true, rev: m.rev })).status, 403);
    await call('amy', '/api/internal/notes/delete', { id: m.id, withdraw: true, rev: m.rev });
    assert.equal(db.getDb().prepare('SELECT COUNT(*) AS n FROM internal_notes').get().n, 0);
  });

  test('兩台裝置改同一則：後存的不會蓋掉先存的，舊內容看得到', async () => {
    const n = await write('amy', '稿.md', '第一版');
    assert.equal((await call('amy', '/api/internal/notes/edit', { id: n.id, rev: n.rev, body: '手機改的' })).json.note.rev, n.rev + 1);
    const late = await call('amy', '/api/internal/notes/edit', { id: n.id, rev: n.rev, body: '電腦改的' });
    assert.deepEqual([late.status, late.json.code, late.json.note.body], [409, 'CONFLICT', '手機改的']);
    assert.equal((await call('amy', '/api/internal/notes/edit', { id: n.id, body: '沒帶版本' })).status, 409);
    assert.equal((await call('amy', '/api/internal/notes/delete', { id: n.id, withdraw: true, rev: n.rev })).status, 409);
    await call('amy', '/api/internal/notes/edit', { id: n.id, rev: late.json.note.rev, body: '合起來' });
    const h = `/api/internal/notes/history?id=${n.id}`;
    for (const who of ['amy', 'boss']) assert.deepEqual((await call(who, h)).json.versions.map(v => v.body), ['手機改的', '第一版']);
    assert.equal((await call('bob', h)).status, 403);
  });

  test('名字：不能冒用管理員，內測人員之間不能同名；管理員由系統標示', async () => {
    const rename = (who, displayName) => call(who, '/api/me', { displayName }, 'PATCH');
    for (const x of ['管理員', '本站 管 理 員', '站長', 'ＡＤＭＩＮ', '系统', '管\u200b理員']) assert.equal((await rename('bob', x)).json.code, 'NAME_RESERVED', x);
    for (const x of ['boss', 'Amy ', 'ａｍｙ', 'a.m.y']) assert.equal((await rename('bob', x)).json.code, 'NAME_TAKEN', x);
    assert.equal((await rename('bob', '小明')).status, 200);
    assert.equal((await rename('boss', '站長')).status, 200, '管理員可以');
    await write('boss', '稿.md', '一'); await write('bob', '稿.md', '二');
    assert.deepEqual((await read('amy', '稿.md')).notes.map(n => [n.author, n.admin]), [['站長', true], ['小明', false]]);
    // 以前就叫這個名字的人：寫的時候請他換
    db.updateUser(users.bob.id, { displayName: 'amy' });
    const r = await call('bob', '/api/internal/notes', { path: P('稿.md'), body: 'x', line: 3, off: 5, q: '照見' });
    assert.deepEqual([r.status, r.json.code], [409, 'NAME_TAKEN']);
    db.updateUser(users.bob.id, { displayName: 'bob' });
  });

  test('移出內測後匯出：自己寫的字還在，不帶檔名與引用的原文；刪除帳號時自己刪的一起清掉', async () => {
    const n = await write('amy', '稿.md', '我的意見');
    await write('amy', '稿.md', '要刪的').then(x => call('amy', '/api/internal/notes/delete', { id: x.id }));
    assert.equal((await call('amy', '/api/me/export')).json.internalNotes[0].quote, '照見五蘊皆空');
    db.updateUser(users.amy.id, { isTester: 0 });
    const out = (await call('amy', '/api/me/export')).json.internalNotes;
    assert.deepEqual([out.length, out[0].body], [1, '我的意見']);
    assert.ok(!JSON.stringify(out).includes('五蘊') && !JSON.stringify(out).includes('稿.md'));
    db.deleteUser(users.amy.id);
    assert.deepEqual(db.getDb().prepare('SELECT id FROM internal_notes').all().map(r => r.id), [n.id]);
    account('amy2', { isTester: true });
  });

  let playwright = null;
  try { playwright = require('playwright'); } catch (_) {}
  test('瀏覽器：同時修改會列出另一份、刪除可復原、看得到改過的內容、同名會請他換', { skip: !playwright, timeout: 90000 }, async () => {
    db.getDb().exec('DELETE FROM internal_notes');
    const n = await write('amy2', '稿.md', '原來的');
    const browser = await playwright.chromium.launch();
    try {
      const open = async (who, opts) => {
        const ctx = await browser.newContext(Object.assign({ viewport: { width: 1280, height: 820 }, serviceWorkers: 'block' }, opts));
        await ctx.addCookies([{ name: 'mdw_sid', value: cookies[who], url: base }]);
        await ctx.addInitScript(() => localStorage.setItem('mdWebview-user-firstchoice', 'full'));
        free();
        const page = await ctx.newPage();
        page.setDefaultTimeout(8000);
        page.errors = [];
        page.on('pageerror', e => page.errors.push(String(e)));
        await page.goto(`${base}/${require('../internal-library.js').hashFor(P('稿.md'))}`);
        await page.waitForFunction(() => window.CSS.highlights.has('mdw-annot'));
        await page.click('#internalNotesBtn');
        return page;
      };
      const page = await open('amy2');
      const shot = f => (process.env.SHOT_DIR ? page.screenshot({ path: path.join(process.env.SHOT_DIR, f) }) : null);
      await page.click('[data-note] [data-act="edit"]');
      await call('amy2', '/api/internal/notes/edit', { id: n.id, rev: n.rev, body: '手機先改了' });
      await page.fill('.annot-text', '電腦後改的');
      await page.click('.annot-save');
      await page.waitForSelector('.annot-other');
      assert.ok((await page.textContent('.annot-other')).includes('手機先改了'));
      assert.equal(await page.inputValue('.annot-text'), '電腦後改的', '寫的字還在');
      await shot('conflict.png');
      await page.click('.annot-save');
      await page.waitForFunction(() => document.querySelector('#internalNotes article .annot-body')?.textContent === '電腦後改的');
      await page.click('[data-act="history"]');
      await page.waitForSelector('.annot-old');
      assert.match(await page.textContent('.annot-old'), /手機先改了[\s\S]*原來的/);
      await shot('history.png');
      await page.click('[data-note] [data-act="delete"]');
      await page.waitForSelector('.annot-deleted');
      await page.click('.annot-deleted summary');
      await shot('deleted.png');
      await page.click('[data-act="restore"]');
      await page.waitForSelector('#internalNotes article[data-note]');
      assert.deepEqual(page.errors, []);
    } finally { await browser.close(); }
  });
});
