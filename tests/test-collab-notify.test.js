/**
 * @file tests/test-collab-notify.test.js
 * 內部筆記的 Email 提醒、加入內測人員的通知信、意見回饋的站長回覆（2026-12-30 協作平台審計第二批）。
 */
'use strict';
const { test, describe, before, after, beforeEach } = require('node:test');
const assert = require('node:assert/strict');
const site = require('./helpers/internal-site.js').make({ '密件.md': '# 密件\n\n前面的字，照見五蘊皆空，後面的字。\n', '乙.md': '# 乙\n\n別的內容。\n' });
const { P, call, users } = site;
const API = '/api/internal/notes';
const HOUR = 3600e3;

describe('協作通知與回覆', () => {
  let db, mailer, digest;
  before(async () => {
    await site.start();
    db = site.db;
    mailer = require('../lib/mailer.js');
    digest = require('../lib/internal-digest.js');
    site.account('boss', { role: 'admin', displayName: '站長' });
    site.account('amy', { isTester: true });
    site.account('bob', { isTester: true });
    site.account('cat');
  });
  beforeEach(() => { mailer.clearOutbox(); db.getDb().exec("DELETE FROM internal_notes; DELETE FROM internal_reads; DELETE FROM internal_members; DELETE FROM feedback; DELETE FROM app_settings WHERE key = 'internal.digest.lastDay'"); });
  after(() => site.stop());

  const write = async (who, rel = '密件.md') => (await call(who, API, { path: P(rel), body: '私下的意見', line: 3, off: 5, q: '照見五蘊皆空' })).json.note;
  const files = async () => [{ relPath: P('密件.md') }];
  // 臺北時間某天的幾點
  const day0 = Math.ceil(Date.now() / (24 * HOUR)) * 24 * HOUR;
  const at = (day, h) => day0 + day * 24 * HOUR + (h - 8) * HOUR;

  test('提醒信：早上 8 點後、一天一次、有新的才寄；只有則數，不含檔名、作者、內容', async () => {
    for (const who of ['boss', 'amy', 'bob']) await call(who, `${API}/counts`);
    await new Promise(r => setTimeout(r, 3));
    await write('amy');
    await write('amy', '乙.md'); // files() 裡沒有這一篇：當作找不到，不算
    assert.equal(await digest.tick(files, at(1, 7)), 0, '還沒到時間');
    assert.equal(await digest.tick(files, at(1, 8.1)), 2, '站長與 bob；自己寫的不寄給自己');
    assert.equal(await digest.tick(files, at(1, 9)), 0, '一天一次');
    const mail = mailer.getOutbox('bob@example.org')[0];
    assert.match(mail.subject, /內部測試文章有 1 則新的筆記/);
    assert.match(mail.text, /https:\/\/reader\.example\/#internal-notes/);
    for (const secret of ['密件', '私下', '照見', 'amy']) assert.ok(!mail.text.includes(secret), secret);
    assert.equal(await digest.tick(files, at(2, 8.1)), 0, '寄過的不再寄');
  });

  test('關掉提醒、看過、移出內測、信箱沒確認：都不寄', async () => {
    for (const who of ['boss', 'amy', 'bob']) await call(who, `${API}/counts`);
    await new Promise(r => setTimeout(r, 3));
    await write('amy');
    assert.deepEqual((await call('boss', `${API}/all`)).json.digest, { available: true, on: true });
    assert.deepEqual((await call('boss', `${API}/digest`, { on: false })).json.digest, { available: true, on: false });
    await call('bob', `${API}/seen`, { all: true, at: Date.now() + 5 });
    assert.equal(await digest.tick(files, at(3, 8.1)), 0);
    await write('amy');
    db.updateUser(users.bob.id, { isTester: 0 });
    assert.equal(await digest.tick(files, at(4, 8.1)), 0);
    db.updateUser(users.bob.id, { isTester: 1, emailVerifiedAt: null });
    assert.equal(await digest.tick(files, at(5, 8.1)), 0);
    db.updateUser(users.bob.id, { emailVerifiedAt: Date.now() });
    assert.equal(await digest.tick(files, at(6, 8.1)), 1);
  });

  test('管理員把已有帳號的人加入內測：寄一封信；移出不寄', async () => {
    const url = `/api/admin/users/${users.cat.id}/tester`;
    assert.equal((await call('boss', url, { tester: true })).json.mailed, true);
    await new Promise(r => setTimeout(r, 50));
    assert.match(mailer.getOutbox('cat@example.org')[0].subject, /你已加入內測人員/);
    assert.equal((await call('boss', url, { tester: true })).json.mailed, false, '本來就是');
    assert.equal((await call('boss', url, { tester: false })).json.mailed, false);
    assert.equal(mailer.getOutbox('cat@example.org').length, 1);
  });

  test('意見回饋：站長回覆就算已處理；只有本人看得到；看過就不再提示', async () => {
    const { id } = (await call('cat', '/api/me/feedback', { kind: 'idea', message: '想要多一點說明' })).json;
    const url = `/api/admin/feedback/${id}`;
    assert.equal((await call('amy', url, { reply: 'x' })).status, 401);
    assert.equal((await call('boss', url, { reply: 'x'.repeat(2001) })).status, 400);
    assert.equal((await call('boss', url, { reply: '下一版會加' })).status, 200);
    const mine = async who => (await call(who, '/api/me/feedback')).json.items;
    assert.deepEqual((await mine('cat')).map(x => [x.reply, x.handled, x.isNew]), [['下一版會加', true, true]]);
    assert.deepEqual(await mine('amy'), []);
    const n = async () => (await call('cat', '/api/me')).json.user.feedbackReplies;
    assert.equal(await n(), 1);
    await call('cat', '/api/me/feedback/seen', {});
    assert.equal(await n(), 0);
    await call('boss', url, { reply: '已經加了' });
    assert.equal(await n(), 1, '改過再提示');
    await call('boss', url, { reply: '' });
    assert.deepEqual([(await mine('cat'))[0].reply, await n()], ['', 0]);
    assert.equal((await call('boss', '/api/admin/feedback/99999', { reply: 'x' })).status, 404);
  });

  let playwright = null;
  try { playwright = require('playwright'); } catch (_) {}
  test('瀏覽器：後台回覆、讀者看到；提醒信的連結打開全部筆記；切換提醒', { skip: !playwright, timeout: 120000 }, async () => {
    await call('cat', '/api/me/feedback', { kind: 'bug', message: '手機上按鈕太小' });
    await write('amy');
    const browser = await playwright.chromium.launch();
    try {
      const boss = await site.open(browser, 'boss', null);
      await boss.goto('about:blank');
      await boss.goto(`${site.base}/#admin/feedback`);
      await boss.waitForSelector('[data-fb-act="reply"]');
      await boss.click('[data-fb-act="reply"]');
      await boss.fill('.admin-fb-reply-form textarea', '謝謝，已經放大了。');
      await site.shot(boss, 'admin-reply.png');
      await boss.click('.admin-fb-reply-form [type="submit"]');
      await boss.getByText('沒有未處理的回饋').waitFor();
      await boss.click('#adminFeedbackCats [data-status="handled"]');
      await boss.waitForSelector('.admin-fb-reply');
      assert.deepEqual(boss.errors, []);

      const cat = await site.open(browser, 'cat', null, { viewport: { width: 390, height: 780 }, hasTouch: true, isMobile: true });
      await cat.getByText('看回覆').click();
      await cat.waitForSelector('.feedback-reply');
      await cat.locator('.feedback-reply').scrollIntoViewIfNeeded();
      await site.shot(cat, 'phone-reply.png');
      await cat.waitForFunction(() => !document.querySelector('#settingsTab-feedback .annot-new'));
      assert.deepEqual(cat.errors, []);

      const bob = await site.open(browser, 'bob', null);
      await bob.goto('about:blank');
      await bob.goto(`${site.base}/#internal-notes`);
      await bob.waitForSelector('.notes-all[open] .notes-all-row');
      assert.equal(await bob.evaluate(() => location.hash), '');
      await bob.uncheck('.notes-all-mail input');
      await bob.waitForFunction(() => /不再寄/.test(document.querySelector('.notes-all-msg').textContent));
      await site.shot(bob, 'mail-toggle.png');
      assert.equal(digest.setting(db.getUserById(users.bob.id)).on, false);
      assert.deepEqual(bob.errors, []);

      const guest = await browser.newPage();
      await guest.addInitScript(() => localStorage.setItem('mdWebview-user-firstchoice', 'full'));
      await guest.goto(`${site.base}/#internal-notes`);
      await guest.getByText('登入後就會打開內部測試文章').waitFor({ timeout: 8000 });
    } finally { await browser.close(); }
  });
});
