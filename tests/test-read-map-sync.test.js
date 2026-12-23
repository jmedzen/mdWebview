/**
 * @file tests/test-read-map-sync.test.js
 * 每一篇的進度跟著帳號走：合併規則（read-map.js）、伺服器（lib/read-map-store.js、POST /api/me/read-map）、
 * 以及用真的 read-map.js／read-map-sync.js 模擬兩台裝置。
 */
process.env.PUBLIC_BASE_URL = process.env.PUBLIC_BASE_URL || 'https://reader.example';
process.env.MAIL_PROVIDER = 'log';
process.env.SCRYPT_LN = process.env.SCRYPT_LN || '10';

const { test, describe, before, after, beforeEach } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const vm = require('vm');
const RM = require('../read-map.js');

const ROOT = path.join(__dirname, '..');

describe('合併規則', () => {
  test('位置以較新的為準；讀完的不倒退；順序無關、可重送', () => {
    const old = { p: 80, l: 800, t: 1 }, back = { p: 20, l: 200, t: 2 }, done = { p: 100, l: 990, t: 1 };
    assert.deepEqual(RM.join(old, back), back);
    assert.deepEqual(RM.join(done, back), { p: 100, l: 200, t: 2 });
    const all = [old, back, done, { p: 98, l: 5, t: 2 }, { p: 20, l: 201, t: 2 }];
    const run = list => list.reduce((a, b) => RM.join(a, b), undefined);
    const base = run(all);
    for (let i = 0; i < all.length; i++) assert.deepEqual(run([...all.slice(i), ...all.slice(0, i), ...all]), base);
    assert.deepEqual(run([...all].reverse()), base);
  });
  test('normalizeWire：擋掉壞資料與辭典，截掉越界與未來時間', () => {
    const now = 1e12;
    for (const bad of [null, {}, { path: 'a', p: null, t: 1 }, { path: 'a', p: 1 }, { path: 'dict:x', p: 1, t: 1 }, { path: 'x'.repeat(501), p: 1, t: 1 }, { path: 'a\0b', p: 1, t: 1 }]) assert.equal(RM.normalizeWire(bad, now), null);
    assert.deepEqual(RM.normalizeWire({ path: 'a.md', p: 250, l: -3, t: now * 2 }, now), { path: 'a.md', p: 100, l: 0, t: now + 60000 });
  });
});

describe('伺服器與兩台裝置', () => {
  let srv, accounts, db, store, base;
  let n = 0;

  /** 建帳號與登入 session，回傳 { id, cookie }。 */
  function account() {
    const u = db.createUser({ email: `rm${++n}@example.org`, emailVerifiedAt: Date.now() });
    const id = u.id || u;
    return { id, cookie: cookieFor(id) };
  }
  function cookieFor(id) {
    const token = `rm-token-${++n}`;
    db.getDb().prepare('INSERT INTO sessions (token_hash, user_id, created_at, last_seen_at, expires_at) VALUES (?, ?, ?, ?, ?)')
      .run(require('crypto').createHash('sha256').update(token).digest('hex'), id, Date.now(), Date.now(), Date.now() + 86400000);
    return `mdw_sid=${token}`;
  }
  async function api(cookie, body, origin = base) {
    const res = await fetch(`${base}/api/me/read-map`, { method: 'POST', headers: { 'Content-Type': 'application/json', Origin: origin, ...(cookie ? { Cookie: cookie } : {}) }, body: JSON.stringify(body) });
    return { ok: res.ok, status: res.status, data: await res.json().catch(() => ({})) };
  }

  before(async () => {
    srv = require('../server.js');
    accounts = require('../lib/accounts.js');
    db = require('../lib/db.js');
    store = require('../lib/read-map-store.js');
    await new Promise(r => srv.server.listen(0, '127.0.0.1', r));
    base = `http://127.0.0.1:${srv.server.address().port}`;
  });
  beforeEach(() => { accounts.readMapRate.clear(); accounts.syncRate.clear(); require('../lib/auth.js').apiRateLimits.clear(); });
  after(async () => {
    srv.resetTreeWatcher(); srv.resetDictWatcher(); srv.resetConfigWatcher();
    await srv.terminateWorkerPools();
    if (srv.server.closeAllConnections) srv.server.closeAllConnections();
    await new Promise(r => srv.server.close(r));
  });

  test('要登入、要同源；別人的進度看不到', async () => {
    const a = account(), b = account();
    assert.equal((await api(null, {})).status, 401);
    assert.equal((await api(a.cookie, {}, 'https://evil.example')).status, 403);
    assert.equal((await api(a.cookie, { items: [{ path: 'a.md', p: 40, l: 9, t: 5 }] })).status, 200);
    assert.deepEqual((await api(b.cookie, { cursor: 0 })).data.items, []);
    const mine = await (await fetch(`${base}/api/me/export`, { headers: { Cookie: a.cookie } })).json();
    assert.deepEqual(mine.readMap, [{ path: 'a.md', pct: 40, line: 9, updated_at: 5 }]);
  });

  test('重送同一份不會再寫入，也不推進游標', () => {
    const a = account();
    const items = [{ path: 'a.md', p: 40, l: 9, t: 5 }];
    const c = store.syncReadMap(a.id, { items }).cursor;
    const again = store.syncReadMap(a.id, { cursor: c, items });
    assert.equal(again.cursor, c);
    assert.deepEqual(again.items, []);
  });

  test('超過上限刪最舊的；刪掉之後序號不重複，別的裝置不漏拉', () => {
    const a = account();
    const keep = store.LIMITS.maxEntries;
    try {
      store.LIMITS.maxEntries = 3;
      const c = store.syncReadMap(a.id, { items: [5, 4, 3, 2].map(t => ({ path: `${t}.md`, p: 10, l: 1, t })) }).cursor;
      assert.deepEqual(store.exportFor(a.id).map(r => r.path), ['5.md', '4.md', '3.md']);
      store.syncReadMap(a.id, { items: [{ path: 'new.md', p: 1, l: 1, t: 9 }] });
      assert.deepEqual(store.syncReadMap(a.id, { cursor: c }).items.map(r => r.path), ['new.md']);
    } finally { store.LIMITS.maxEntries = keep; }
  });

  test('分頁拉取拿得到全部；刪除帳號一併刪除', () => {
    const a = account();
    for (let i = 0; i < 5; i++) store.syncReadMap(a.id, { items: Array.from({ length: 500 }, (_, k) => ({ path: `${i}-${k}.md`, p: 1, l: 1, t: 1 + k })) });
    const seen = new Set();
    let cursor = 0, r;
    do { r = store.syncReadMap(a.id, { cursor }); r.items.forEach(x => seen.add(x.path)); cursor = r.cursor; } while (r.more);
    assert.equal(seen.size, 2500);
    db.deleteUser(a.id);
    assert.equal(store.exportFor(a.id).length, 0);
    assert.equal(db.getDb().prepare('SELECT COUNT(*) AS n FROM read_map_state WHERE user_id = ?').get(a.id).n, 0);
  });

  /** 一台裝置（或同一瀏覽器的一個分頁，共用 disk）：在 vm 裡跑真的前端檔案。 */
  function device(disk = new Map()) {
    const on = {};
    const dev = { online: true, calls: 0, changes: 0, beacons: [], disk, cookie: null };
    const localStorage = { getItem: k => (disk.has(k) ? disk.get(k) : null), setItem: (k, v) => disk.set(k, String(v)), removeItem: k => disk.delete(k) };
    const listen = (k, f) => { (on[k] = on[k] || []).push(f); };
    const win = {
      localStorage, console, Blob, URL, Promise, setInterval: () => 0, clearTimeout,
      setTimeout: (f, ms) => { const t = setTimeout(f, ms); t.unref(); return t; },
      addEventListener: listen, document: { visibilityState: 'visible', addEventListener: listen },
      navigator: { sendBeacon: (u, b) => { dev.beacons.push(b); return true; } }
    };
    win.window = win;
    vm.createContext(win);
    for (const f of ['read-map.js', 'read-map-sync.js']) vm.runInContext(fs.readFileSync(path.join(ROOT, f), 'utf8'), win);
    dev.map = win.MdwReadMap;
    dev.fire = (k, e) => (on[k] || []).forEach(f => f(e || {}));
    dev.sync = win.MdwReadMapSync.create({
      log: { warn() {}, error(...a) { throw new Error(a.join(' ')); } }, isSingleUser: () => false, onChange: () => { dev.changes++; },
      accountApi: async (u, o) => { dev.calls++; return dev.online ? api(dev.cookie, o.body) : { ok: false, status: 0, data: {} }; }
    });
    dev.sync.setup();
    dev.login = acc => { dev.cookie = acc.cookie; dev.sync.onAccountChange({ id: acc.id }); return dev.settle(); };
    dev.settle = async () => { for (let i = 0; i < 40; i++) await new Promise(r => setTimeout(r, 5)); };
    dev.pull = () => { dev.fire('online'); return dev.settle(); };
    return dev;
  }

  test('登入前讀的進度送上帳號，另一台看得到；接著讀再同步回來', async () => {
    const acc = account();
    const phone = device(), mac = device();
    phone.map.record('卷一.md', 45, 450);
    await phone.login(acc);
    await mac.login({ id: acc.id, cookie: cookieFor(acc.id) });
    assert.equal(mac.map.get('卷一.md').pct, 45);
    assert.equal(mac.map.get('卷一.md').line, 450);
    assert.equal(mac.changes, 1, '拉到新進度要重畫');
    await new Promise(r => setTimeout(r, 5));
    mac.map.record('卷一.md', 100, 999);
    await mac.pull();
    assert.equal(mac.changes, 1, '自己送出的回音不重畫');
    await phone.pull();
    assert.equal(phone.map.get('卷一.md').pct, 100);
  });

  test('連續捲動不會每次都送；沒變動就沒有待送出', async () => {
    const acc = account(), d = device();
    await d.login(acc);
    const calls = d.calls;
    for (let i = 1; i <= 50; i++) d.map.record('a.md', i, i);
    await d.settle();
    assert.equal(d.calls, calls, '60 秒內不送');
    d.fire('pagehide');
    assert.equal(d.beacons.length, 1);
    const body = JSON.parse(await d.beacons[0].text());
    assert.equal(body.items.length, 1);
    assert.equal(body.items[0].p, 50);
    await d.pull();
    d.fire('pagehide');
    assert.equal(d.beacons.length, 1, '送過了就不再補送');
  });

  test('離線時保留，連線後送出；登出送完才清掉本機', async () => {
    const acc = account(), d = device();
    await d.login(acc);
    d.online = false;
    d.map.record('a.md', 30, 3);
    assert.equal(await d.sync.finishBeforeLogout(), false);
    assert.equal(d.map.get('a.md').pct, 30, '送不出去就留著');
    d.online = true;
    assert.equal(await d.sync.finishBeforeLogout(), true);
    assert.equal(d.map.get('a.md'), null);
    assert.equal(d.disk.size, 0);
    assert.equal(store.exportFor(acc.id).length, 1);
  });

  test('同一台換帳號：上一位的進度不會併進來', async () => {
    const a = account(), b = account(), d = device();
    await d.login(a);
    d.online = false;
    d.map.record('甲的.md', 30, 3);
    d.sync.onAccountChange(null);
    d.online = true;
    await d.login(b);
    assert.equal(d.map.get('甲的.md'), null);
    assert.equal(store.exportFor(b.id).length, 0);
  });

  test('同一瀏覽器兩個分頁：互不蓋掉，登出時另一頁也清掉', async () => {
    const disk = new Map();
    const one = device(disk), two = device(disk);
    one.map.get('x'); two.map.get('x');
    one.map.record('a.md', 10, 1);
    await new Promise(r => setTimeout(r, 450));
    two.map.record('b.md', 20, 2); // 沒收到 storage 事件也不能蓋掉 a.md
    await new Promise(r => setTimeout(r, 450));
    assert.deepEqual(Object.keys(JSON.parse(disk.get('mdw-read-map-v1'))).sort(), ['a.md', 'b.md']);
    two.fire('storage', { key: 'mdw-read-map-v1', newValue: null });
    assert.equal(two.map.get('a.md'), null);
  });
});
