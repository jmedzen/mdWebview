/**
 * @file tests/test-single-login-entry.test.js
 *
 * 登入只有一個入口：真的 account-ui.js 接真的伺服器，走完「填 Email → 收信 → 設定密碼 → 登入」。
 * 不需要瀏覽器：用 index.html 的登入卡片做一份夠用的假 DOM（只有 id、data-views、hidden、value 等）。
 */
process.env.PUBLIC_BASE_URL = process.env.PUBLIC_BASE_URL || 'https://reader.example';
process.env.MAIL_PROVIDER = 'log';
process.env.SCRYPT_LN = process.env.SCRYPT_LN || '10';

const { test, describe, before, after, beforeEach } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const vm = require('vm');

const ROOT = path.join(__dirname, '..');
const HTML = fs.readFileSync(path.join(ROOT, 'index.html'), 'utf8');
const SRC = fs.readFileSync(path.join(ROOT, 'account-ui.js'), 'utf8');
const VOID = new Set(['input', 'br', 'img', 'path', 'circle', 'link', 'meta', 'hr']);

/** 夠用的元素：屬性、class、事件、樹狀關係。 */
class El {
  constructor(doc, tag, attrs = {}) {
    this.doc = doc; this.tag = tag; this.attrs = attrs; this.children = []; this.parent = null;
    this.text = ''; this.value = attrs.value || ''; this.checked = false; this.disabled = false; this.readOnly = false;
    this.hidden = 'hidden' in attrs; this.style = {}; this.on = {};
    this.id = attrs.id || ''; this.type = attrs.type || ''; this.href = attrs.href || '';
    this.classes = new Set(String(attrs.class || '').split(/\s+/).filter(Boolean));
    this.classList = {
      add: c => this.classes.add(c), remove: c => this.classes.delete(c), contains: c => this.classes.has(c),
      toggle: (c, f) => ((f === undefined ? !this.classes.has(c) : f) ? this.classes.add(c) : this.classes.delete(c))
    };
  }
  set className(v) { this.classes = new Set(v.split(/\s+/)); }
  get textContent() { return this.text + this.children.map(c => c.textContent).join(''); }
  set textContent(v) { this.children = []; this.text = String(v); }
  set innerHTML(v) { if (!v.startsWith('<svg ')) assert.equal(v, ''); this.children = []; this.text = ''; }
  get parentElement() { return this.parent; }
  getAttribute(k) { return k in this.attrs ? this.attrs[k] : null; }
  setAttribute(k, v) { this.attrs[k] = String(v); }
  removeAttribute(k) { delete this.attrs[k]; }
  appendChild(c) { c.parent = this; this.children.push(c); return c; }
  remove() { if (this.parent) this.parent.children = this.parent.children.filter(c => c !== this); }
  addEventListener(t, f) { (this.on[t] = this.on[t] || []).push(f); }
  click() { for (const f of this.on.click || []) f({ preventDefault() {}, stopPropagation() {}, target: this }); }
  focus() { this.doc.activeElement = this; }
  select() {}
  matches(sel) {
    return sel.split(',').some(s => {
      s = s.trim();
      if (s === '[hidden]') return this.hidden;
      if (s.startsWith('.')) return this.classes.has(s.slice(1));
      const m = s.match(/^\[([\w-]+)\]$/);
      return !!m && m[1] in this.attrs;
    });
  }
  closest(sel) { for (let e = this; e; e = e.parent) if (e.matches(sel)) return e; return null; }
  * walk() { yield this; for (const c of this.children) yield* c.walk(); }
  /** 這個元素目前看得到嗎（只看 hidden 與收起的密碼欄）。 */
  get visible() { return !this.closest('[hidden]') && !this.closest('.is-collapsed'); }
}

function buildDocument() {
  const doc = { activeElement: null, body: null, on: {} };
  const root = new El(doc, 'body');
  let cur = root;
  const clean = HTML.slice(HTML.indexOf('<body')).replace(/<!--[\s\S]*?-->/g, '').replace(/<(script|style)\b[\s\S]*?<\/\1>/g, '');
  for (const m of clean.matchAll(/<(\/?)([a-zA-Z][\w-]*)((?:"[^"]*"|'[^']*'|[^>"'])*)>|([^<]+)/g)) {
    if (m[4] !== undefined) { if (m[4].trim()) { const t = new El(doc, '#text'); t.text = m[4]; cur.appendChild(t); } continue; }
    const tag = m[2].toLowerCase();
    if (m[1]) { let e = cur; while (e && e.tag !== tag) e = e.parent; if (e && e.parent) cur = e.parent; continue; }
    const attrs = {};
    for (const a of m[3].matchAll(/([\w:-]+)(?:\s*=\s*"([^"]*)")?/g)) attrs[a[1]] = a[2] === undefined ? '' : a[2];
    const el = cur.appendChild(new El(doc, tag, attrs));
    if (!VOID.has(tag) && !/\/\s*$/.test(m[3])) cur = el;
  }
  doc.body = root;
  doc.documentElement = root;
  doc.getElementById = id => [...root.walk()].find(e => e.id === id) || null;
  doc.createElement = tag => new El(doc, tag);
  doc.addEventListener = (t, f) => { (doc.on[t] = doc.on[t] || []).push(f); };
  // 只支援 account-ui.js 用到的「#id .class」「#id [attr]」「.class」
  doc.querySelectorAll = sel => {
    const parts = sel.split(',')[0].trim().split(/\s+/);
    const last = parts[parts.length - 1];
    const base = parts.length > 1 ? doc.getElementById(parts[0].replace(/^#/, '')) : root;
    return base ? [...base.walk()].filter(e => e.matches(last)) : [];
  };
  doc.querySelector = sel => doc.querySelectorAll(sel)[0] || null;
  return doc;
}

describe('登入只有一個入口：前端接伺服器走完整流程', () => {
  let srv; let base; let accounts; let db; let mailer;

  before(async () => {
    srv = require('../server.js');
    accounts = require('../lib/accounts.js');
    db = require('../lib/db.js');
    mailer = require('../lib/mailer.js');
    await new Promise(r => srv.server.listen(0, '127.0.0.1', r));
    base = `http://127.0.0.1:${srv.server.address().port}`;
  });
  beforeEach(() => {
    delete process.env.GOOGLE_CLIENT_ID; delete process.env.GOOGLE_CLIENT_SECRET;
    require('../lib/auth.js').apiRateLimits.clear();
    accounts.accountAttempts.clear();
    for (const c of Object.values(accounts._counters)) c.clear();
    mailer.clearOutbox();
    db.setSetting('registration.mode', 'open');
  });
  after(async () => {
    delete process.env.GOOGLE_CLIENT_ID; delete process.env.GOOGLE_CLIENT_SECRET;
    srv.resetTreeWatcher(); srv.resetDictWatcher(); srv.resetConfigWatcher();
    await srv.terminateWorkerPools();
    if (srv.server.closeAllConnections) srv.server.closeAllConnections();
    await new Promise(r => srv.server.close(r));
  });

  /** 開一頁：search 是網址參數（信裡的連結）；cfgPatch 改寫 /api/auth/config。 */
  async function openPage({ search = '', cfgPatch = null } = {}) {
    const doc = buildDocument();
    const calls = [];
    const jar = {};
    const location = { search, pathname: '/', hash: '', href: '' };
    let skew = 0; // 快轉時間：等防機器人的 2 秒不必真的等
    class FakeDate extends Date { static now() { return Date.now() + skew; } }
    const ctx = {
      document: doc, console, URLSearchParams, encodeURIComponent, Promise, Set, Map, Object, Array, String, Number, JSON, Error,
      Date: FakeDate, AbortSignal, history: { replaceState() {} }, CustomEvent: class {}, confirm: () => true,
      setTimeout: (f, ms) => setTimeout(() => { if (ms > 200) skew += ms; f(); }, ms > 200 ? 0 : 1),
      fetch: async (url, opts = {}) => {
        const body = opts.body ? JSON.parse(opts.body) : undefined;
        calls.push({ url, body });
        const headers = Object.assign({ Origin: base }, opts.headers);
        if (jar.cookie) headers.Cookie = jar.cookie;
        const res = await fetch(base + url, { method: opts.method, headers, body: opts.body });
        for (const c of res.headers.getSetCookie()) if (/mdw_sid=[^;]+/.test(c)) jar.cookie = c.split(';')[0];
        if (cfgPatch && url === '/api/auth/config') { const j = Object.assign(await res.json(), cfgPatch); return { ok: true, status: 200, json: async () => j }; }
        return res;
      }
    };
    ctx.window = ctx; ctx.location = location;
    vm.createContext(ctx);
    vm.runInContext(SRC, ctx);
    const toasts = [];
    const state = { account: { config: null, user: null }, isSingleUser: false, isAdmin: false };
    const noop = () => {};
    const internal = { takeInvite: () => '', openInvite: noop, onAccount: noop };
    const given = {
      internalLib: () => internal,
      $: id => doc.getElementById(id), $$: sel => doc.querySelectorAll(sel), state, LIGHT_THEMES: new Set(),
      PROVIDER_LABELS: { google: 'Google', facebook: 'Facebook', apple: 'Apple' },
      adminPageFromHash: () => null, animateOut: (el, done) => done(), isLeaving: () => false,
      escHtml: x => String(x), showToast: msg => toasts.push(msg), ttsRt: { status: null }
    };
    const host = new Proxy(given, { get: (t, k) => (k in t ? t[k] : noop) });
    const ui = ctx.MdwAccountUi.create(host);
    await ui.initAccounts();
    const $ = given.$;
    const idle = async (until) => {
      for (let i = 0; i < 400 && !until(); i++) await new Promise(r => setTimeout(r, 5));
      assert.ok(until(), `等不到預期的畫面：view=${$('accountAuthTitle').textContent}，錯誤=${$('accountAuthError').textContent}，成功=${$('accountAuthSuccess').textContent}`);
      await new Promise(r => setTimeout(r, 40));
    };
    const submit = () => { for (const f of $('accountAuthForm').on.submit) f({ preventDefault() {} }); };
    const sent = route => calls.filter(c => c.url === `/api/auth/${route}`);
    return { ui, $, doc, state, toasts, calls, sent, submit, idle, location, title: () => $('accountAuthTitle').textContent };
  }
  const link = (to, kind = 'verify') => {
    const mails = mailer.getOutbox(to);
    assert.ok(mails.length, `應該寄信到 ${to}`);
    const m = mails[mails.length - 1].text.match(new RegExp(`(\\?auth=${kind}&token=[^\\s]+)`));
    assert.ok(m, '信裡有連結');
    return m[1];
  };

  test('第一次使用：只填 Email，收信按連結，設定一次密碼就登入；之後填 Email 才問密碼', async () => {
    const email = 'first-time@example.org';
    const p = await openPage();
    p.ui.openAccountAuth('login');
    assert.equal(p.title(), '登入');
    assert.match(p.$('accountAuthDesc').textContent, /第一次使用會幫你建立帳號/);
    assert.equal(p.$('accountPassword').visible, false, '第一步只有 Email 一格');
    p.$('accountEmail').value = email;
    p.submit();
    await p.idle(() => !p.$('accountAuthDone').hidden);
    assert.equal(p.sent('register').length, 1, '不必再按一次就寄出');
    assert.equal('password' in p.sent('register')[0].body, false, '建立帳號不送密碼');
    assert.ok(p.sent('register')[0].body.elapsedMs >= 2000, '太快送出會被當機器人，要先等滿');
    assert.equal(p.$('accountAuthDoneTitle').textContent, '請到信箱收確認信');
    assert.match(p.$('accountAuthDoneEmail').textContent, /first-time@example\.org/);
    assert.equal(p.$('accountAuthDoneLogin').textContent, 'Email 填錯了？重新填');

    const mail = await openPage({ search: link(email) });
    assert.equal(mail.title(), '設定密碼');
    assert.equal(mail.state.account.user, null, '還沒設定密碼不算登入');
    assert.equal(mail.$('accountEmail').value, email);
    assert.equal(mail.$('accountEmail').readOnly, true);
    assert.equal(mail.$('accountPassword').visible, true);
    mail.$('accountPassword').value = 'only-once-123';
    mail.submit();
    await mail.idle(() => !!mail.state.account.user);
    assert.equal(mail.state.account.user.email, email);

    const later = await openPage();
    later.ui.openAccountAuth('login');
    later.$('accountEmail').value = email;
    later.submit();
    await later.idle(() => later.$('accountPassword').visible);
    assert.equal(later.$('accountAuthSubmit').textContent, '登入');
    later.$('accountPassword').value = 'only-once-123';
    later.submit();
    await later.idle(() => !!later.state.account.user);
  });

  test('寄了確認信還沒按、又回來填同一個 Email：不問密碼，重寄確認信', async () => {
    const email = 'came-back@example.org';
    const p = await openPage();
    p.ui.openAccountAuth('login');
    p.$('accountEmail').value = email;
    p.submit();
    await p.idle(() => !p.$('accountAuthDone').hidden);
    const q = await openPage();
    q.ui.openAccountAuth('login');
    q.$('accountEmail').value = email;
    q.submit();
    await q.idle(() => !q.$('accountAuthDone').hidden);
    assert.equal(q.$('accountAuthDoneTitle').textContent, '確認信已重新寄出');
    assert.equal(q.sent('register').length, 0);
    assert.equal(mailer.getOutbox(email).length, 2);
  });

  test('有發布條款：多一個勾選，沒勾不寄；按住的 Email 改掉會重新查', async () => {
    const p = await openPage({ cfgPatch: { legal: { privacy: true, terms: true, version: 1 } } });
    p.ui.openAccountAuth('login');
    p.$('accountEmail').value = 'terms@example.org';
    p.submit();
    await p.idle(() => p.title() === '建立帳號' && !p.$('accountAuthSubmit').disabled);
    assert.equal(p.sent('register').length, 0);
    assert.equal(p.$('accountEmail').value, 'terms@example.org');
    assert.equal(p.$('accountAgree').visible, true);
    assert.equal(p.$('accountPassword').visible, false);
    assert.equal(p.$('accountInviteCode').visible, false);
    assert.equal(p.doc.activeElement.id, 'accountAgree');
    p.submit();
    assert.match(p.doc.getElementById('accountAgree-err').textContent, /請先勾選/);
    assert.equal(p.sent('register').length, 0);
    p.$('accountAgree').checked = true;
    p.$('accountEmail').value = 'terms-fixed@example.org';
    p.submit();
    await p.idle(() => !p.$('accountAuthDone').hidden);
    assert.equal(p.sent('lookup').length, 2, '換了 Email 重新看該登入還是建立帳號');
    assert.deepEqual([p.sent('register')[0].body.email, p.sent('register')[0].body.agree], ['terms-fixed@example.org', true]);
    p.ui.openAccountAuth('login');
    assert.equal(p.$('accountAgree').checked, false, '重開視窗要重新勾選');
  });

  test('邀請制：只多問邀請碼', async () => {
    db.setSetting('registration.mode', 'invite');
    const p = await openPage();
    p.ui.openAccountAuth('login');
    p.$('accountEmail').value = 'invited@example.org';
    p.submit();
    await p.idle(() => p.title() === '建立帳號');
    assert.equal(p.$('accountInviteCode').visible, true);
    assert.equal(p.doc.activeElement.id, 'accountInviteCode');
    p.$('accountInviteCode').value = 'nope';
    p.submit();
    await p.idle(() => /邀請碼無效/.test(p.$('accountAuthError').textContent));
    assert.equal(db.getUserByEmail('invited@example.org'), null);
  });

  test('Gmail 帶去 Google；暫停註冊時說清楚，不建帳號', async () => {
    process.env.GOOGLE_CLIENT_ID = 'g-client'; process.env.GOOGLE_CLIENT_SECRET = 'g-secret';
    const g = await openPage();
    g.ui.openAccountAuth('login');
    g.$('accountEmail').value = 'Newbie@gmail.com';
    g.submit();
    await g.idle(() => !!g.location.href);
    assert.equal(g.location.href, '/api/auth/google?mode=login&hint=newbie%40gmail.com');
    assert.equal(g.sent('register').length, 0);

    db.setSetting('registration.mode', 'closed');
    const c = await openPage();
    assert.equal(c.$('userMenuAuthHint').hidden, true);
    c.ui.openAccountAuth('login');
    c.$('accountEmail').value = 'nobody@example.org';
    c.submit();
    await c.idle(() => /暫停開放註冊/.test(c.$('accountAuthError').textContent));
    assert.equal(c.title(), '登入');
  });

  test('有設人機驗證：停在建立帳號那一步，按一次才寄', async () => {
    const p = await openPage({ cfgPatch: { turnstileSiteKey: 'site-key' } });
    p.doc.head = { appendChild: s => setTimeout(() => s.onerror(), 0) };
    p.ui.openAccountAuth('login');
    p.$('accountEmail').value = 'human@example.org';
    p.submit();
    await p.idle(() => p.title() === '建立帳號');
    assert.equal(p.sent('register').length, 0);
    assert.match(p.$('accountAuthSuccess').textContent, /按「寄確認信給我」就能建立帳號/);
    assert.equal(p.$('accountTurnstile').hidden, false);
  });
});
