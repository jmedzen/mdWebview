/**
 * @file tests/test-internal-notes-threads.test.js
 * 公開筆記的回覆、處理狀態、「新」標記與「全部筆記」（2026-12-30 協作平台審計第二批）。
 */
'use strict';
const fs = require('fs');
const path = require('path');
const { test, describe, before, after, beforeEach } = require('node:test');
const assert = require('node:assert/strict');
const site = require('./helpers/internal-site.js').make({
  '甲/稿.md': '# 稿\n\n前面的字，照見五蘊皆空，後面的字。\n\n第二段，度一切苦厄。\n',
  '乙.md': '# 乙\n\n別的內容。\n'
});
const { P, call, users } = site;
const API = '/api/internal/notes';
const wait = () => new Promise(r => setTimeout(r, 3));

describe('公開筆記：回覆、處理狀態、新的、總表', () => {
  let N, db;
  before(async () => {
    await site.start();
    N = require('../lib/internal-notes.js');
    db = site.db;
    site.account('boss', { role: 'admin', displayName: '站長' });
    site.account('amy', { isTester: true });
    site.account('bob', { isTester: true });
    site.account('out');
  });
  beforeEach(() => db.getDb().exec("DELETE FROM internal_notes; DELETE FROM internal_reads; DELETE FROM internal_members; UPDATE users SET is_tester = 1 WHERE display_name IN ('amy', 'bob')"));
  after(() => site.stop());

  const write = async (who, body = '意見', rel = '甲/稿.md') => { await wait(); return (await call(who, API, { path: P(rel), body, line: 3, off: 5, q: '照見五蘊皆空', pre: '前面的字，', suf: '，後面的字。' })).json.note; };
  const reply = async (who, id, body = '回覆') => { await wait(); return (await call(who, `${API}/reply`, { id, body })).json.note; };
  const read = async (who, rel = '甲/稿.md') => (await call(who, `${API}?path=${encodeURIComponent(P(rel))}`)).json;
  const status = async (who, id, from, to, reason) => { await wait(); return call(who, `${API}/status`, { id, from, status: to, reason }); };
  const unread = async who => (await call(who, `${API}/counts`)).json.unread;

  test('不是內測人員：新的路由也是一樣的 404', async () => {
    for (const p of ['/counts', '/all', '/history?id=1']) assert.deepEqual(await call('out', API + p), { status: 404, json: { error: 'Not found' } });
    for (const p of ['/reply', '/status', '/seen', '/move']) assert.deepEqual(await call('out', API + p, { id: 1 }), { status: 404, json: { error: 'Not found' } });
  });

  test('回覆只有一層；主筆記刪掉，別人的回覆留著、自己的一起收；清掉過期的也留得住回覆', async () => {
    const n = await write('amy');
    const r1 = await reply('bob', n.id);
    await reply('amy', n.id, '謝謝');
    assert.equal((await call('bob', `${API}/reply`, { id: r1.id, body: 'x' })).status, 404, '不能回覆回覆');
    let got = (await read('boss')).notes;
    assert.deepEqual(got.map(x => [x.body, x.replies.map(r => [r.author, r.body])]), [['意見', [['bob', '回覆'], ['amy', '謝謝']]]]);
    assert.equal((await call('amy', `${API}/edit`, { id: r1.id, rev: 1, body: 'x' })).status, 403);
    assert.equal((await call('amy', `${API}/delete`, { id: n.id, withdraw: true, rev: n.rev })).json.code, 'HAS_REPLIES');

    await call('amy', `${API}/delete`, { id: n.id });
    const after1 = await read('bob');
    assert.deepEqual(after1.notes.map(x => [x.gone, x.body, x.author, x.replies.length]), [[true, '', '', 2]]);
    assert.ok(!JSON.stringify(after1).includes('意見'));
    assert.equal((await call('bob', `${API}/reply`, { id: n.id, body: 'x' })).status, 404);
    N.purge(db.getDb(), Date.now() + N.KEEP_DELETED_MS + 60000);
    assert.equal((await read('amy')).notes[0].replies.length, 2);
    assert.equal((await read('amy')).deleted.length, 0);
    assert.equal((await call('amy', `${API}/restore`, { id: n.id })).status, 404);
    // 別人的回覆也刪掉：整串不再列出，下次清理時清掉
    await call('bob', `${API}/delete`, { id: r1.id });
    assert.equal((await read('boss')).notes.length, 0);
    N.purge(db.getDb(), Date.now() + N.KEEP_DELETED_MS + 60000);
    assert.equal(db.getDb().prepare('SELECT COUNT(*) AS n FROM internal_notes').get().n, 0);
  });

  test('刪除帳號：別人回覆過的，內容清掉、回覆留著', async () => {
    const u = site.account('cat', { isTester: true });
    const n = await write('cat', '私話');
    await reply('bob', n.id);
    await call('cat', `${API}/delete`, { id: n.id });
    db.deleteUser(u.id);
    const got = await read('boss');
    assert.deepEqual([got.notes.length, got.notes[0].replies.length, got.deleted.length], [1, 1, 0]);
    assert.ok(!JSON.stringify(db.getDb().prepare('SELECT body FROM internal_notes').all()).includes('私話'));
  });

  test('處理狀態：管理員定；不採納要寫原因；寫的人只能把結案的重新提出；別人先改過會擋', async () => {
    const n = await write('amy');
    for (const who of ['amy', 'bob']) assert.equal((await status(who, n.id, 'open', 'accepted')).json.code, 'NOT_ADMIN');
    assert.equal((await status('boss', n.id, 'open', 'accepted')).status, 200);
    assert.equal((await status('boss', n.id, 'open', 'done')).json.code, 'STATUS_CHANGED');
    assert.equal((await status('amy', n.id, 'accepted', 'open')).status, 403, '還沒結案不能自己改');
    assert.equal((await status('boss', n.id, 'accepted', 'declined', ' ')).json.error, '請寫不採納的原因');
    assert.equal((await status('boss', n.id, 'accepted', 'declined', '底本如此')).status, 200);
    let w = (await read('amy')).notes[0];
    assert.deepEqual([w.status, w.statusBy, w.replies.map(r => [r.author, r.admin, r.body])], ['declined', '站長', [['站長', true, '底本如此']]]);
    assert.deepEqual(N.counts(), {}, '結案的不算在目錄的數字裡');
    assert.equal((await status('bob', n.id, 'declined', 'open')).status, 403);
    assert.equal((await status('amy', n.id, 'declined', 'open')).status, 200);
    assert.deepEqual(N.counts(), { [P('甲/稿.md')]: 1 });
    assert.equal((await status('boss', n.id, 'open', '亂寫')).status, 400);
    const r = await reply('bob', n.id);
    assert.equal((await status('boss', r.id, 'open', 'done')).status, 404, '回覆沒有狀態');
  });

  test('新的：第一次進來前就有的不算；別人寫的、回覆、處理結果才算；看過就沒了', async () => {
    const f = P('甲/稿.md');
    await write('amy', '舊的');
    await wait();
    assert.deepEqual(await unread('bob'), {}, '第一次進來');
    assert.deepEqual(await unread('amy'), {});
    const n = await write('amy', '新寫的');
    assert.deepEqual(await unread('bob'), { [f]: 1 });
    assert.deepEqual(await unread('amy'), {}, '自己寫的不算');
    const got = await read('bob');
    assert.deepEqual(got.notes.map(x => !!x.isNew), [false, true]);
    const late = await reply('boss', n.id, '拿到清單之後才寫的');
    await call('bob', `${API}/seen`, { path: f, at: got.now });
    assert.deepEqual(await unread('bob'), { [f]: 1 }, '還沒看到的那則仍是新的');
    assert.equal((await read('bob')).notes[1].replies[0].id, late.id);
    assert.deepEqual((await call('bob', `${API}/seen`, { all: true, at: Date.now() + 1e9 })).json.unread, {});
    assert.deepEqual(await unread('amy'), { [f]: 1 });
    await call('amy', `${API}/seen`, { path: f, at: Date.now() });
    await status('boss', n.id, 'open', 'done');
    assert.deepEqual([await unread('amy'), await unread('bob')], [{ [f]: 1 }, {}], '處理結果只通知寫的人');
    // 主筆記刪掉、沒有別人回覆：不留下看不到的「新」
    const m = await write('amy', '會刪掉');
    await reply('amy', m.id);
    await call('amy', `${API}/delete`, { id: m.id });
    assert.deepEqual(await unread('bob'), {});
  });

  test('全部筆記：每篇都有、最近的在前；找不到文章的由管理員指定，看過的紀錄跟著走', async () => {
    await read('bob');
    const a = await write('amy', '甲的');
    const b = await write('bob', '乙的', '乙.md');
    await reply('boss', a.id);
    const got = (await call('bob', `${API}/all`)).json;
    assert.deepEqual(got.notes.map(n => [n.path, n.body, n.replies.length, !!n.lost]), [[P('甲/稿.md'), '甲的', 1, false], [P('乙.md'), '乙的', 0, false]]);
    assert.equal(b.status, 'open');
    assert.equal((await call('boss', `${API}/move`, { from: P('乙.md'), to: P('甲/稿.md') })).json.code, 'NOT_LOST');
    const old = path.join(site.INNER, '乙.md');
    const text = fs.readFileSync(old);
    fs.unlinkSync(old);
    site.put('丙.md', '# 丙\n\n整篇改寫。\n');
    db.getDb().exec('DELETE FROM internal_note_files');
    await new Promise(r => setTimeout(r, 5100)); // 目錄清單會記 5 秒
    assert.equal((await call('boss', `${API}/all`)).json.notes.find(n => n.id === b.id).lost, true);
    assert.equal((await call('bob', `${API}/move`, { from: P('乙.md'), to: P('丙.md') })).status, 403);
    assert.equal((await call('boss', `${API}/move`, { from: P('乙.md'), to: P('沒有.md') })).status, 404);
    assert.deepEqual((await call('boss', `${API}/move`, { from: P('乙.md'), to: P('丙.md') })).json, { moved: 1 });
    assert.equal((await read('bob', '丙.md')).notes[0].body, '乙的');
    assert.equal(db.listEvents({ event: 'admin_note_move', limit: 1 })[0].actor_id, users.boss.id);
    fs.unlinkSync(path.join(site.INNER, '丙.md'));
    fs.writeFileSync(old, text);
  });

  test('總表的篩選與匯出', async () => {
    const A = require('../internal-notes-all.js');
    const at = new Date(2026, 0, 2, 3, 4).getTime();
    const mk = (id, o) => Object.assign({ id, path: P('甲/稿.md'), line: id, off: 0, q: '引文', body: `第${id}則`, author: 'amy', status: 'open', updatedAt: at, replies: [] }, o);
    const notes = [mk(2, { status: 'declined', replies: [{ body: '兩行\n原因', author: '站長', admin: true, updatedAt: at, isNew: true }] }), mk(1), mk(3, { path: P('乙.md'), status: 'accepted', lost: true })];
    const ids = f => A.pick(notes, Object.assign({ view: 'all' }, f)).map(n => n.id);
    assert.deepEqual([ids({}), ids({ view: 'todo' }), ids({ view: 'declined' }), ids({ fresh: true }), ids({ lost: true }), ids({ author: '站長' }), ids({ file: P('乙.md') })], [[2, 1, 3], [1, 3], [2], [2], [3], [2], [3]]);
    const md = A.toMarkdown(notes, '2026-01-02');
    assert.ok(md.indexOf('第1則') < md.indexOf('第2則'));
    assert.match(md, /## 甲\/稿\n\n- 【未處理】第 1 行「引文」/);
    assert.match(md, /  - 回覆：兩行\n {4}原因\n\n {4}站長（管理員）/);
  });

  let playwright = null;
  try { playwright = require('playwright'); } catch (_) {}
  test('瀏覽器：回覆、不採納、重新提出、新的標記、總表打開到那一則', { skip: !playwright, timeout: 120000 }, async () => {
    await unread('amy'); await unread('boss');
    const n = await write('amy', '「照見」要不要加注？');
    const browser = await playwright.chromium.launch();
    try {
      const boss = await site.open(browser, 'boss', null);
      await boss.waitForSelector('.internal-new');
      assert.match(await boss.textContent('.internal-count'), /1 則新的/);
      await boss.click('.internal-all');
      await boss.waitForSelector('.notes-all-row');
      await site.shot(boss, 'all.png');
      await boss.click('.notes-all-row');
      await boss.waitForSelector(`#internalNotes article.on[data-note="${n.id}"]`);
      await boss.waitForSelector('#internalNotes .annot-new');
      await boss.waitForFunction(() => !document.querySelector('.internal-new'));
      await boss.click('[data-act="reply"]');
      await boss.evaluate(() => localStorage.removeItem('mdw_annot_name_ok'));
      await boss.fill('.annot-reply-form .annot-text', '好，下一版加。');
      await boss.click('.annot-save');
      await boss.waitForSelector('.annot-reply[data-note]');
      await boss.selectOption('.annot-status-pick', 'accepted');
      await boss.waitForFunction(() => document.querySelector('.annot-status-row small'));
      await site.shot(boss, 'thread.png');
      await boss.selectOption('.annot-status-pick', 'declined');
      await boss.click('.annot-save');
      assert.equal(await boss.textContent('.annot-err'), '請寫不採納的原因');
      await boss.fill('.annot-reply-form .annot-text', '底本沒有。');
      await site.shot(boss, 'decline.png');
      await boss.click('.annot-save');
      await boss.waitForSelector('.annot-closed[open]');
      assert.deepEqual(boss.errors, []);

      const amy = await site.open(browser, 'amy', '甲/稿.md', { viewport: { width: 390, height: 780 }, hasTouch: true, isMobile: true });
      await amy.waitForFunction(() => /新/.test(document.querySelector('#internalNotesBtn')?.textContent || ''));
      assert.equal(await amy.evaluate(() => CSS.highlights.has('mdw-annot')), false, '結案的不畫線');
      await amy.click('#internalNotesBtn');
      await amy.waitForSelector('.annot-status.s-declined');
      assert.match(await amy.textContent('.annot-closed'), /底本沒有。/);
      await site.shot(amy, 'phone-closed.png');
      await amy.click('[data-act="reopen"]');
      await amy.waitForFunction(() => CSS.highlights.has('mdw-annot'));
      await amy.click('.annot-close');
      await amy.click('#internalNotesBtn');
      assert.equal(await amy.locator('.annot-new').count(), 0, '看過了');
      assert.deepEqual(amy.errors, []);
      const over = await amy.evaluate(() => document.documentElement.scrollWidth - innerWidth);
      assert.ok(over <= 0);
      await amy.evaluate(() => document.querySelector('.internal-all').click());
      await amy.waitForSelector('.notes-all-row');
      await site.shot(amy, 'phone-all.png');
    } finally { await browser.close(); }
  });
});
