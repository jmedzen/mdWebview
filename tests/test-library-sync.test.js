/**
 * 書籤／歷程跨裝置同步：合併規則（library-sync.js）、伺服器儲存與 API（POST /api/me/sync）、
 * 以及 app.js 內與瀏覽器相容性有關的程式碼結構。
 */
process.env.PUBLIC_BASE_URL = process.env.PUBLIC_BASE_URL || 'https://reader.example';
process.env.MAIL_PROVIDER = 'log';
process.env.SCRYPT_LN = process.env.SCRYPT_LN || '10';

const { test, describe, before, after, beforeEach } = require('node:test');
const { readFrontendSrc } = require('./helpers/frontend-src');
const assert = require('node:assert/strict');
const http = require('http');
const fs = require('fs');
const path = require('path');

const ROOT = path.join(__dirname, '..');
const sync = require('../library-sync.js');

const NOW = 1_800_000_000_000;

describe('library-sync merge rules', () => {
  const make = w => ({ filePath: w.path, fileName: w.title, ts: w.updatedAt });

  test('normalizeWireItem validates and clamps', () => {
    assert.equal(sync.normalizeWireItem(null, 'bookmark', NOW), null);
    assert.equal(sync.normalizeWireItem({ path: '', updatedAt: 1 }, 'bookmark', NOW), null);
    assert.equal(sync.normalizeWireItem({ path: 'a.md' }, 'bookmark', NOW), null, 'timestamp required');
    assert.equal(sync.normalizeWireItem({ path: 'x'.repeat(501), updatedAt: 1 }, 'bookmark', NOW), null);
    assert.equal(sync.normalizeWireItem({ path: 'a\0b', updatedAt: 1 }, 'bookmark', NOW), null);
    const future = sync.normalizeWireItem({ path: 'a.md', updatedAt: NOW + 10 * 3600e3, title: 'T'.repeat(300) }, 'bookmark', NOW);
    assert.equal(future.updatedAt, NOW + sync.LIMITS.maxClockSkewMs, 'future timestamps are clamped');
    assert.equal(future.title.length, sync.LIMITS.maxTitleLength);
    const h = sync.normalizeWireItem({ path: 'a.md', updatedAt: 5, pct: 250, line: -3 }, 'history', NOW);
    assert.equal(h.pct, 100);
    assert.equal(h.line, null);
  });

  test('newer remote wins, older remote loses, ties keep local', () => {
    const local = [{ filePath: 'a.md', fileName: 'local', ts: 100 }];
    let r = sync.mergeRemote(local, {}, [{ path: 'a.md', title: 'remote', updatedAt: 200 }], { make });
    assert.equal(r.list[0].fileName, 'remote');
    r = sync.mergeRemote(local, {}, [{ path: 'a.md', title: 'remote', updatedAt: 50 }], { make });
    assert.equal(r.list[0].fileName, 'local');
    assert.equal(r.changed, false);
    r = sync.mergeRemote(local, {}, [{ path: 'a.md', title: 'remote', updatedAt: 100 }], { make });
    assert.equal(r.list[0].fileName, 'local');
  });

  test('tombstones beat older items and are beaten by newer ones', () => {
    const local = [{ filePath: 'a.md', fileName: 'a', ts: 100 }];
    let r = sync.mergeRemote(local, {}, [{ path: 'a.md', updatedAt: 150, deleted: true }], { make });
    assert.equal(r.list.length, 0);
    assert.equal(r.tombs['a.md'], 150);
    // 刪除之後，較舊的「新增」不能復活
    r = sync.mergeRemote(r.list, r.tombs, [{ path: 'a.md', title: 'a', updatedAt: 120 }], { make });
    assert.equal(r.list.length, 0);
    // 較新的新增可以
    r = sync.mergeRemote(r.list, r.tombs, [{ path: 'a.md', title: 'a', updatedAt: 300 }], { make });
    assert.equal(r.list.length, 1);
    assert.equal(r.tombs['a.md'], undefined);
  });

  test('merge is idempotent and order independent', () => {
    const ops = [
      { path: 'a.md', title: 'v1', updatedAt: 10 },
      { path: 'a.md', updatedAt: 20, deleted: true },
      { path: 'a.md', title: 'v3', updatedAt: 30 },
      { path: 'b.md', title: 'b', updatedAt: 15 },
      { path: 'b.md', updatedAt: 14, deleted: true }
    ];
    const run = (order) => {
      let list = [], tombs = {};
      for (const i of order) ({ list, tombs } = sync.mergeRemote(list, tombs, [ops[i]], { make }));
      return JSON.stringify(list.map(x => [x.filePath, x.fileName, x.ts]));
    };
    const base = run([0, 1, 2, 3, 4]);
    for (const order of [[4, 3, 2, 1, 0], [2, 0, 1, 4, 3], [0, 1, 2, 3, 4, 0, 1, 2, 3, 4]]) {
      assert.equal(run(order), base);
    }
  });

  test('cap keeps the newest entries', () => {
    const remote = Array.from({ length: 30 }, (_, i) => ({ path: `f${i}.md`, title: `f${i}`, updatedAt: 1000 + i }));
    const r = sync.mergeRemote([], {}, remote, { make, cap: 20 });
    assert.equal(r.list.length, 20);
    assert.equal(r.list[0].filePath, 'f29.md');
  });

  test('pruneTombs drops tombstones older than the TTL', () => {
    const t = sync.pruneTombs({ old: NOW - sync.LIMITS.tombstoneTtlMs - 1, fresh: NOW - 1000 }, NOW);
    assert.deepEqual(Object.keys(t), ['fresh']);
  });
});

describe('library sync over HTTP', () => {
  let srv, baseUrl = '', accounts, db, mailer;
  const human = { elapsedMs: 5000, website: '' };

  function request(pathName, { method = 'GET', body, headers = {}, cookie } = {}) {
    return new Promise((resolve, reject) => {
      const data = body === undefined ? null : (typeof body === 'string' ? body : JSON.stringify(body));
      const h = Object.assign({ Connection: 'close' }, headers);
      if (data !== null && !h['Content-Type']) h['Content-Type'] = 'application/json';
      if (data !== null) h['Content-Length'] = Buffer.byteLength(data);
      if (method !== 'GET' && !('Origin' in h)) h.Origin = baseUrl;
      if (h.Origin === null) delete h.Origin;
      if (cookie) h.Cookie = cookie;
      const req = http.request(`${baseUrl}${pathName}`, { method, agent: false, headers: h }, res => {
        let buf = '';
        res.on('data', c => { buf += c; });
        res.on('end', () => {
          let json = null;
          try { json = JSON.parse(buf); } catch (_) {}
          resolve({ status: res.statusCode, headers: res.headers, body: buf, json });
        });
      });
      req.on('error', reject);
      if (data !== null) req.write(data);
      req.end();
    });
  }

  function sessionCookie(res) {
    const c = (res.headers['set-cookie'] || []).find(v => /^(?:__Host-)?mdw_sid=[^;]+/.test(v) && !/Max-Age=0/.test(v));
    return c ? c.split(';')[0] : null;
  }

  async function signup(email) {
    const reg = await request('/api/auth/register', { method: 'POST', body: Object.assign({ email, password: 'reader-pass-1', agree: true }, human) });
    assert.equal(reg.status, 200, reg.body);
    const mails = mailer.getOutbox(email);
    const token = decodeURIComponent(mails[mails.length - 1].text.match(/auth=verify&token=([^\s&]+)/)[1]);
    const v = await request('/api/auth/verify', { method: 'POST', body: { token, password: 'reader-pass-1' } });
    assert.equal(v.status, 200, v.body);
    return sessionCookie(v);
  }

  const push = (cookie, body, extra) => request('/api/me/sync', Object.assign({ method: 'POST', body, cookie }, extra));

  before(async () => {
    srv = require('../server.js');
    accounts = require('../lib/accounts.js');
    db = require('../lib/db.js');
    mailer = require('../lib/mailer.js');
    await new Promise(r => srv.server.listen(0, '127.0.0.1', () => {
      baseUrl = `http://127.0.0.1:${srv.server.address().port}`;
      r();
    }));
  });

  beforeEach(() => {
    accounts.accountAttempts.clear();
    accounts.syncRate.clear();
    require('../lib/auth.js').apiRateLimits.clear();
    for (const c of Object.values(accounts._counters)) c.clear();
    mailer.clearOutbox();
  });

  after(async () => {
    srv.resetTreeWatcher(); srv.resetDictWatcher(); srv.resetConfigWatcher();
    await srv.terminateWorkerPools();
    if (srv.server.closeAllConnections) srv.server.closeAllConnections();
    await new Promise(r => srv.server.close(r));
  });

  test('requires login, same origin and JSON', async () => {
    assert.equal((await push(null, {})).status, 401);
    const cookie = await signup('sync-guard@example.org');
    assert.equal((await push(cookie, {}, { headers: { Origin: 'https://evil.example' } })).status, 403);
    assert.equal((await push(cookie, 'x=1', { headers: { 'Content-Type': 'text/plain' } })).status, 415);
    assert.equal((await push(cookie, {})).status, 200);
  });

  test('bookmark progress syncs to another device', async () => {
    const a = await signup('sync-bmprog@example.org');
    const login = await request('/api/auth/login', { method: 'POST', body: { identifier: 'sync-bmprog@example.org', password: 'reader-pass-1' } });
    const b = sessionCookie(login);
    const t = Date.now();
    assert.equal((await push(a, { bookmarks: [{ path: 'sutra/p.md', title: 'P', updatedAt: t, pct: 55, line: 321 }] })).status, 200);
    const pull = await push(b, { cursor: 0 });
    assert.equal(pull.json.bookmarks[0].pct, 55);
    assert.equal(pull.json.bookmarks[0].line, 321);
  });

  test('bookmark reading anchor syncs to another device and is dropped on delete', async () => {
    const a = await signup('sync-bmanchor@example.org');
    const login = await request('/api/auth/login', { method: 'POST', body: { identifier: 'sync-bmanchor@example.org', password: 'reader-pass-1' } });
    const b = sessionCookie(login);
    const t = Date.now();
    const anchor = { off: 0, q: '觀自在菩薩行深', pre: '般若波羅蜜多心經', suf: '般若波羅蜜多時' };
    assert.equal((await push(a, { bookmarks: [{ path: 'sutra/q.md', title: 'Q', updatedAt: t, pct: 5, line: 7, a: anchor }] })).status, 200);
    const pull = await push(b, { cursor: 0 });
    assert.deepEqual(pull.json.bookmarks[0].a, anchor);
    assert.equal((await push(a, { bookmarks: [{ path: 'sutra/q.md', title: 'Q', updatedAt: t + 10, pct: 6, line: 8 }] })).status, 200);
    const pull2 = await push(b, { cursor: pull.json.cursor });
    assert.equal(pull2.json.bookmarks[0].a, undefined);
  });

  test('two devices converge: add, update, delete (tombstone), pull by cursor', async () => {
    const a = await signup('sync-two@example.org');
    const login = await request('/api/auth/login', { method: 'POST', body: { identifier: 'sync-two@example.org', password: 'reader-pass-1' } });
    const b = sessionCookie(login);
    assert.notEqual(a, b);

    const t = Date.now();
    const r1 = await push(a, {
      cursor: 0,
      bookmarks: [{ path: 'sutra/a.md', title: '甲經', updatedAt: t }, { path: 'sutra/b.md', title: '乙經', updatedAt: t }],
      history: [{ path: 'sutra/a.md', title: '甲經', updatedAt: t, pct: 42, line: 99 }]
    });
    assert.equal(r1.status, 200, r1.body);
    assert.ok(r1.json.cursor >= 3);

    const pullB = await push(b, { cursor: 0 });
    assert.deepEqual(pullB.json.bookmarks.map(x => x.path).sort(), ['sutra/a.md', 'sutra/b.md']);
    assert.equal(pullB.json.history[0].pct, 42);
    assert.equal(pullB.json.history[0].line, 99);

    // B 刪掉 a.md，並把 b.md 改名
    const r2 = await push(b, { cursor: pullB.json.cursor, bookmarks: [{ path: 'sutra/a.md', updatedAt: t + 10, deleted: true }, { path: 'sutra/b.md', title: '乙經（新）', updatedAt: t + 20 }] });
    assert.equal(r2.status, 200);

    const pullA = await push(a, { cursor: r1.json.cursor });
    const byPath = Object.fromEntries(pullA.json.bookmarks.map(x => [x.path, x]));
    assert.equal(byPath['sutra/a.md'].deleted, true);
    assert.equal(byPath['sutra/b.md'].title, '乙經（新）');

    // 增量：沒有新異動就是空的
    const none = await push(a, { cursor: pullA.json.cursor });
    assert.deepEqual(none.json.bookmarks, []);
    assert.deepEqual(none.json.history, []);
  });

  test('older writes never override newer ones, and replays are harmless', async () => {
    const c = await signup('sync-lww@example.org');
    const t = Date.now();
    await push(c, { bookmarks: [{ path: 'x.md', title: 'new', updatedAt: t }] });
    const stale = await push(c, { cursor: 0, bookmarks: [{ path: 'x.md', title: 'stale', updatedAt: t - 5000 }, { path: 'x.md', updatedAt: t - 1, deleted: true }] });
    assert.equal(stale.json.bookmarks.length, 1);
    assert.equal(stale.json.bookmarks[0].title, 'new');
    assert.equal(!!stale.json.bookmarks[0].deleted, false);
    const again = await push(c, { cursor: 0, bookmarks: [{ path: 'x.md', title: 'new', updatedAt: t }] });
    assert.equal(again.json.bookmarks[0].title, 'new');
  });

  test('an old tombstone cannot resurrect nor erase a re-added bookmark', async () => {
    const c = await signup('sync-readd@example.org');
    const t = Date.now();
    await push(c, { bookmarks: [{ path: 'y.md', title: 'y', updatedAt: t }] });
    await push(c, { bookmarks: [{ path: 'y.md', updatedAt: t + 1, deleted: true }] });
    const readd = await push(c, { bookmarks: [{ path: 'y.md', title: 'y2', updatedAt: t + 2 }] });
    const row = readd.json.bookmarks.find(x => x.path === 'y.md');
    assert.equal(row.title, 'y2');
    assert.equal(!!row.deleted, false);
  });

  test('each account only sees its own data', async () => {
    const u1 = await signup('sync-own1@example.org');
    const u2 = await signup('sync-own2@example.org');
    await push(u1, { bookmarks: [{ path: 'private.md', title: 'mine', updatedAt: Date.now() }] });
    const other = await push(u2, { cursor: 0 });
    assert.deepEqual(other.json.bookmarks, []);
  });

  test('invalid items are skipped, future timestamps clamped, history capped', async () => {
    const c = await signup('sync-caps@example.org');
    const farFuture = Date.now() + 365 * 86400e3;
    const r = await push(c, {
      bookmarks: [null, 5, { path: '', updatedAt: 1 }, { path: 'ok.md', title: 'ok', updatedAt: farFuture }],
      history: Array.from({ length: 300 }, (_, i) => ({ path: `h${i}.md`, title: `h${i}`, updatedAt: Date.now() - i * 1000, pct: i % 101 }))
    });
    assert.equal(r.status, 200);
    assert.equal(r.json.bookmarks.length, 1);
    assert.ok(r.json.bookmarks[0].updatedAt <= Date.now() + sync.LIMITS.maxClockSkewMs + 1000);
    // 單次請求最多收 500 筆；伺服器只保留最近 200 筆歷程
    const pulled = await push(c, { cursor: 0 });
    assert.equal(pulled.json.history.length, sync.LIMITS.maxHistory);
    const paths = new Set(pulled.json.history.map(h => h.path));
    assert.ok(paths.has('h0.md'), 'newest kept');
    assert.ok(!paths.has('h299.md'), 'oldest dropped');
  });

  test('per-request item cap and per-account bookmark cap', async () => {
    const c = await signup('sync-limit@example.org');
    const t = Date.now();
    const many = Array.from({ length: sync.LIMITS.maxItemsPerRequest + 50 }, (_, i) => ({ path: `m${i}.md`, title: 'm', updatedAt: t }));
    const r = await push(c, { bookmarks: many });
    assert.equal(r.json.bookmarks.length, sync.LIMITS.maxItemsPerRequest);

    // 灌到帳號上限
    const d = db.getDb();
    const uid = db.getUserByEmail('sync-limit@example.org').id;
    const ins = d.prepare('INSERT OR IGNORE INTO bookmarks (user_id, path, title, updated_at, seq) VALUES (?, ?, ?, ?, 0)');
    for (let i = 0; i < sync.LIMITS.maxBookmarks; i++) ins.run(uid, `fill${i}.md`, 'f', t);
    const over = await push(c, { cursor: 1e9, bookmarks: [{ path: 'one-too-many.md', title: 'x', updatedAt: t + 1 }] });
    assert.equal(over.status, 200);
    assert.equal(over.json.rejected, 1);
    const row = d.prepare('SELECT 1 FROM bookmarks WHERE user_id = ? AND path = ?').get(uid, 'one-too-many.md');
    assert.equal(row, undefined);
  });

  test('tombstones cannot be used to grow the tables without limit', async () => {
    const c = await signup('sync-tomb@example.org');
    const d = db.getDb();
    const uid = db.getUserByEmail('sync-tomb@example.org').id;
    const t = Date.now();
    const insB = d.prepare('INSERT OR IGNORE INTO bookmarks (user_id, path, title, updated_at, deleted_at, seq) VALUES (?, ?, ?, ?, ?, 0)');
    for (let i = 0; i < sync.LIMITS.maxBookmarkRows; i++) insB.run(uid, `tomb${i}.md`, '', t - 1000, t - 500);
    const r = await push(c, { cursor: 1e9, bookmarks: [{ path: 'new-tomb.md', updatedAt: t, deleted: true }, { path: 'new-live.md', title: 'x', updatedAt: t }] });
    assert.equal(r.json.rejected, 2, 'new rows beyond the row cap are refused, deleted or not');
    // 已存在的列仍可更新（復活或再刪除）
    const again = await push(c, { cursor: 1e9, bookmarks: [{ path: 'tomb0.md', title: 'back', updatedAt: t + 5 }] });
    assert.equal(again.json.rejected, 0);

    const insH = d.prepare('INSERT OR IGNORE INTO read_progress (user_id, path, position, title, updated_at, deleted_at, seq) VALUES (?, ?, 0, \'\', ?, ?, 0)');
    for (let i = 0; i < sync.LIMITS.maxHistoryRows; i++) insH.run(uid, `h${i}.md`, t - 1000, t - 500);
    const h = await push(c, { cursor: 1e9, history: [{ path: 'h-new-tomb.md', updatedAt: t, deleted: true }, { path: 'h-new-live.md', pct: 5, updatedAt: t }] });
    assert.equal(h.json.rejected, 1, 'only the new tombstone is refused; real reading history is still kept');
    assert.ok(d.prepare('SELECT 1 FROM read_progress WHERE user_id = ? AND path = ?').get(uid, 'h-new-live.md'));
  });

  test('highlight tombstones cannot grow the table without limit either', async () => {
    const hl = require('../highlights.js');
    const c = await signup('sync-hl-tomb@example.org');
    const d = db.getDb();
    const uid = db.getUserByEmail('sync-hl-tomb@example.org').id;
    const t = Date.now();
    const ins = d.prepare('INSERT OR IGNORE INTO highlights (user_id, id, path, data, updated_at, deleted_at, seq) VALUES (?, ?, ?, NULL, ?, ?, 0)');
    d.exec('BEGIN');
    for (let i = 0; i < hl.LIMITS.maxHighlightRows; i++) ins.run(uid, `t${i}`, 'a.md', t - 1000, t - 500);
    d.exec('COMMIT');
    const r = await push(c, { cursor: 1e9, highlights: [
      { id: 'newtomb', path: 'a.md', updatedAt: t, deleted: true },
      { id: 'newlive', path: 'a.md', updatedAt: t, line: 1, off: 0, q: '如是我聞', c: 'r' }
    ] });
    assert.equal(r.json.rejected, 2, 'new ids beyond the row cap are refused, deleted or not');
    const again = await push(c, { cursor: 1e9, highlights: [{ id: 't0', path: 'a.md', updatedAt: t + 5, line: 1, off: 0, q: '如是我聞', c: 'y' }] });
    assert.equal(again.json.rejected, 0, 'existing rows can still be revived');
  });

  test('pull is paged: at most maxPullRows changes per response, more:true until done', async () => {
    const c = await signup('sync-page@example.org');
    const t = Date.now();
    // 120 bookmarks + 150 highlights + 30 history = 300 changes; page size 100 for the test
    const bookmarks = Array.from({ length: 120 }, (_, i) => ({ path: `p/b${i}.md`, title: `b${i}`, updatedAt: t + i }));
    const history = Array.from({ length: 30 }, (_, i) => ({ path: `p/h${i}.md`, title: `h${i}`, pct: 1, updatedAt: t + i }));
    const highlights = Array.from({ length: 150 }, (_, i) => ({ id: `pg${i}`, path: 'p/b0.md', updatedAt: t + i, line: 1, off: i, q: '如是我聞', c: 'g' }));
    const w = await push(c, { cursor: 1e9, bookmarks, history, highlights: highlights.slice(0, 100) });
    assert.equal(w.json.rejected, 0);
    await push(c, { cursor: 1e9, highlights: highlights.slice(100) });

    let cursor = 0, pages = 0;
    const seen = { b: new Set(), h: new Set(), l: new Set() };
    for (;;) {
      const r = await push(c, { cursor, pageSize: 100 });
      assert.equal(r.status, 200, r.body);
      const n = r.json.bookmarks.length + r.json.history.length + r.json.highlights.length;
      assert.ok(n <= 100, `page ${pages} has ${n} rows`);
      r.json.bookmarks.forEach(x => seen.b.add(x.path));
      r.json.history.forEach(x => seen.h.add(x.path));
      r.json.highlights.forEach(x => seen.l.add(x.id));
      assert.ok(r.json.cursor > cursor || !r.json.more, 'cursor advances');
      cursor = r.json.cursor;
      pages++;
      if (!r.json.more) break;
      assert.ok(pages < 10, 'terminates');
    }
    assert.equal(pages, 3);
    assert.equal(seen.b.size, 120);
    assert.equal(seen.h.size, 30);
    assert.equal(seen.l.size, 150);
    // 已拉完：再要一次是空的，沒有 more
    const done = await push(c, { cursor });
    assert.equal(done.json.more, undefined);
    assert.equal(done.json.bookmarks.length + done.json.history.length + done.json.highlights.length, 0);
    // 沒指定 pageSize：預設 maxPullRows，一頁就拿完
    const all = await push(c, { cursor: 0 });
    assert.equal(all.json.more, undefined);
    assert.equal(all.json.bookmarks.length, 120);
    assert.equal(all.json.highlights.length, 150);
  });

  test('highlight notes: sync, keep when absent, clear with empty string, delete with the highlight', async () => {
    const a = await signup('sync-note-a@example.org');
    const t = Date.now() - 60000;
    const base = { id: 'n1', path: 'a.md', line: 1, off: 0, q: '如是我聞', c: 'r' };
    let r = await push(a, { cursor: 0, highlights: [Object.assign({}, base, { updatedAt: t, n: '第一則\n第二行', nAt: t })] });
    assert.equal(r.json.rejected, 0);
    let got = r.json.highlights.find(x => x.id === 'n1');
    assert.equal(got.n, '第一則\n第二行');
    assert.equal(got.nAt, t);
    // 舊版前端：沒帶 n 的改色不會清掉筆記
    r = await push(a, { cursor: 0, highlights: [Object.assign({}, base, { updatedAt: t + 1, c: 'y' })] });
    got = r.json.highlights.find(x => x.id === 'n1');
    assert.equal(got.c, 'y');
    assert.equal(got.n, '第一則\n第二行');
    // n:'' 刪除筆記（墓碑留在 note_at）
    r = await push(a, { cursor: 0, highlights: [Object.assign({}, base, { updatedAt: t + 2, c: 'y', n: '', nAt: t + 2 })] });
    got = r.json.highlights.find(x => x.id === 'n1');
    assert.equal(got.n, '');
    assert.equal(got.nAt, t + 2);
    // 刪除劃線：筆記一起刪
    await push(a, { cursor: 0, highlights: [Object.assign({}, base, { updatedAt: t + 3, n: '再寫', nAt: t + 3 })] });
    r = await push(a, { cursor: 0, highlights: [{ id: 'n1', path: 'a.md', updatedAt: t + 4, deleted: true }] });
    const row = db.getDb().prepare('SELECT note, note_at, deleted_at FROM highlights WHERE id = ?').get('n1');
    assert.ok(row.deleted_at);
    assert.equal(row.note, null);
    // 筆記太長：伺服器截到 maxNote 字
    const hl = require('../highlights.js');
    r = await push(a, { cursor: 0, highlights: [Object.assign({}, base, { id: 'n2', updatedAt: t + 5, n: '字'.repeat(hl.LIMITS.maxNote + 50), nAt: t + 5 })] });
    assert.equal(r.json.highlights.find(x => x.id === 'n2').n.length, hl.LIMITS.maxNote);
  });

  test('highlight review schedule (今日複習): sync, keep when absent, newer schedule wins, delete with the highlight', async () => {
    const a = await signup('sync-review-a@example.org');
    const t = Date.now() - 60000;
    const base = { id: 'rv1', path: 'a.md', line: 1, off: 0, q: '應無所住而生其心', c: 'r' };
    let r = await push(a, { cursor: 0, highlights: [Object.assign({}, base, { updatedAt: t, rv: { d: '2026-12-11', s: 1 }, rvAt: t })] });
    assert.equal(r.json.rejected, 0);
    let got = r.json.highlights.find(x => x.id === 'rv1');
    assert.deepEqual(got.rv, { d: '2026-12-11', s: 1 });
    assert.equal(got.rvAt, t);
    // 舊版前端：沒帶 rv 的改色不會清掉排程
    r = await push(a, { cursor: 0, highlights: [Object.assign({}, base, { updatedAt: t + 1, c: 'y' })] });
    got = r.json.highlights.find(x => x.id === 'rv1');
    assert.equal(got.c, 'y');
    assert.deepEqual(got.rv, { d: '2026-12-11', s: 1 });
    // 劃線本身較舊、排程較新（複習不動劃線時間戳）：只更新排程，顏色不被蓋回去
    r = await push(a, { cursor: 0, highlights: [Object.assign({}, base, { updatedAt: t, c: 'r', rv: { d: '2026-12-14', s: 2 }, rvAt: t + 5 })] });
    got = r.json.highlights.find(x => x.id === 'rv1');
    assert.equal(got.c, 'y');
    assert.deepEqual(got.rv, { d: '2026-12-14', s: 2 });
    // 較舊的排程不收
    r = await push(a, { cursor: 0, highlights: [Object.assign({}, base, { updatedAt: t, rv: { d: '2026-12-10', s: 0 }, rvAt: t + 2 })] });
    got = r.json.highlights.find(x => x.id === 'rv1');
    assert.deepEqual(got.rv, { d: '2026-12-14', s: 2 });
    // 不再複習
    r = await push(a, { cursor: 0, highlights: [Object.assign({}, base, { updatedAt: t + 1, c: 'y', rv: { d: '2026-12-14', s: 2, x: 1 }, rvAt: t + 6 })] });
    assert.equal(r.json.highlights.find(x => x.id === 'rv1').rv.x, 1);
    // 壞資料：日期格式不對就當沒帶
    r = await push(a, { cursor: 0, highlights: [Object.assign({}, base, { updatedAt: t + 1, c: 'y', rv: { d: 'tomorrow', s: 3 }, rvAt: t + 9 })] });
    assert.equal(r.json.highlights.find(x => x.id === 'rv1').rv.x, 1);
    // 刪除劃線：排程一起清掉
    await push(a, { cursor: 0, highlights: [{ id: 'rv1', path: 'a.md', updatedAt: t + 10, deleted: true }] });
    const row = db.getDb().prepare('SELECT review, review_at, deleted_at FROM highlights WHERE id = ?').get('rv1');
    assert.ok(row.deleted_at);
    assert.equal(row.review, null);
    assert.equal(row.review_at, null);
  });

  test('highlight notes merge field by field: recolor elsewhere never drops a newer note', async () => {
    const a = await signup('sync-note-merge@example.org');
    const t = Date.now() - 60000;
    const base = { id: 'm1', path: 'a.md', line: 1, off: 0, q: '凡所有相', c: 'r' };
    await push(a, { cursor: 0, highlights: [Object.assign({}, base, { updatedAt: t, n: '舊筆記', nAt: t })] });
    // 手機寫了新筆記（t+10）
    await push(a, { cursor: 0, highlights: [Object.assign({}, base, { updatedAt: t + 10, n: '手機的新筆記', nAt: t + 10 })] });
    // iPad 離線時改色（t+20），帶著它所知道的舊筆記（nAt=t）：顏色要更新，筆記不能被舊的蓋掉
    let r = await push(a, { cursor: 0, highlights: [Object.assign({}, base, { updatedAt: t + 20, c: 'b', n: '舊筆記', nAt: t })] });
    let got = r.json.highlights.find(x => x.id === 'm1');
    assert.equal(got.c, 'b');
    assert.equal(got.n, '手機的新筆記');
    // 反過來：劃線本身較舊（t+15 < t+20），但帶了更新的筆記（t+30）→ 只收筆記
    r = await push(a, { cursor: 0, highlights: [Object.assign({}, base, { updatedAt: t + 15, c: 'g', n: '最新的筆記', nAt: t + 30 })] });
    got = r.json.highlights.find(x => x.id === 'm1');
    assert.equal(got.c, 'b', 'older highlight data is ignored');
    assert.equal(got.n, '最新的筆記', 'newer note is taken');
    // 另一台裝置以 cursor 拉到這筆筆記異動
    assert.ok(r.json.cursor > 0);
  });

  test('highlight notes: per-account total cap', async () => {
    const hl = require('../highlights.js');
    const a = await signup('sync-note-cap@example.org');
    const d = db.getDb();
    const uid = db.getUserByEmail('sync-note-cap@example.org').id;
    const t = Date.now() - 60000;
    const big = '經'.repeat(hl.LIMITS.maxNote);
    const ins = d.prepare("INSERT INTO highlights (user_id, id, path, data, updated_at, deleted_at, seq, note, note_at) VALUES (?, ?, 'a.md', ?, ?, NULL, 0, ?, ?)");
    const data = JSON.stringify({ line: 1, off: 0, q: '如是', pre: '', suf: '', c: 'r' });
    const full = Math.floor(hl.LIMITS.maxNotesTotal / hl.LIMITS.maxNote);
    d.exec('BEGIN');
    for (let i = 0; i < full; i++) ins.run(uid, `c${i}`, data, t, big, t);
    d.exec('COMMIT');
    const r = await push(a, { cursor: 1e9, highlights: [
      { id: 'c-new', path: 'a.md', updatedAt: t + 1, line: 1, off: 0, q: '如是', c: 'r', n: '再多一則', nAt: t + 1 },
      { id: 'c0', path: 'a.md', updatedAt: t + 1, line: 1, off: 0, q: '如是', c: 'r', n: '縮短', nAt: t + 1 }
    ] });
    assert.equal(r.json.rejected, 1, 'a note that would exceed the total is refused');
    const rows = Object.fromEntries(d.prepare("SELECT id, note FROM highlights WHERE user_id = ? AND id IN ('c-new', 'c0')").all(uid).map(x => [x.id, x.note]));
    assert.equal(rows['c-new'], null, 'the highlight itself is kept, without the note');
    assert.equal(rows.c0, '縮短', 'shrinking a note is always allowed');
  });

  test('account export includes highlight notes and anchors', async () => {
    const a = await signup('sync-note-export@example.org');
    const t = Date.now() - 60000;
    await push(a, { cursor: 0, highlights: [{ id: 'e1', path: 'a.md', line: 2, off: 3, q: '如是我聞', pre: '前', suf: '後', c: 'g', updatedAt: t, n: '我的心得', nAt: t }] });
    const exRes = await request('/api/me/export', { cookie: a });
    assert.equal(exRes.status, 200);
    const ex = exRes.json;
    const h = ex.highlights.find(x => x.text === '如是我聞');
    assert.equal(h.note, '我的心得');
    assert.equal(h.offset, 3);
    assert.equal(h.before, '前');
    assert.equal(h.after, '後');
  });

  test('oversized body is rejected with 413, bad JSON with 400', async () => {
    const c = await signup('sync-big@example.org');
    const big = JSON.stringify({ bookmarks: [{ path: 'a.md', title: 'x'.repeat(1100 * 1024), updatedAt: 1 }] });
    // 超過上限時伺服器會中斷連線；client 可能先收到 413，也可能直接收到連線重設
    const res = await push(c, big).catch(e => ({ status: e.code }));
    assert.ok(res.status === 413 || res.status === 'ECONNRESET' || res.status === 'EPIPE', String(res.status));
    assert.equal((await push(c, '{not json')).status, 400);
    assert.equal((await push(c, '[1,2]')).status, 400);
  });

  test('rate limit: 60 per minute per account, with Retry-After', async () => {
    const c = await signup('sync-rate@example.org');
    for (let i = 0; i < 60; i++) {
      const r = await push(c, { cursor: 0 });
      assert.equal(r.status, 200, `request ${i}`);
      require('../lib/auth.js').apiRateLimits.clear();
    }
    const blocked = await push(c, { cursor: 0 });
    assert.equal(blocked.status, 429);
    assert.ok(Number(blocked.headers['retry-after']) > 0);
    assert.equal(blocked.json.code, 'RATE_LIMITED');
  });

  test('sendBeacon-style request (Blob application/json, no custom headers) is accepted', async () => {
    const c = await signup('sync-beacon@example.org');
    const r = await push(c, JSON.stringify({ bookmarks: [{ path: 'beacon.md', title: 'b', updatedAt: Date.now() }] }), { headers: { 'Content-Type': 'application/json' } });
    assert.equal(r.status, 200);
    const pulled = await push(c, { cursor: 0 });
    assert.equal(pulled.json.bookmarks[0].path, 'beacon.md');
  });

  test('account export includes synced data but not deleted bookmarks or history', async () => {
    const c = await signup('sync-export@example.org');
    const t = Date.now();
    await push(c, {
      bookmarks: [{ path: 'keep.md', title: 'k', updatedAt: t }, { path: 'gone.md', title: 'g', updatedAt: t }],
      history: [{ path: 'keep.md', title: 'k', updatedAt: t, pct: 10 }, { path: 'gone.md', title: 'g', updatedAt: t, pct: 5 }]
    });
    await push(c, { bookmarks: [{ path: 'gone.md', updatedAt: t + 1, deleted: true }], history: [{ path: 'gone.md', updatedAt: t + 1, deleted: true }] });
    const ex = await request('/api/me/export', { cookie: c });
    assert.deepEqual(ex.json.bookmarks.map(b => b.path), ['keep.md']);
    assert.deepEqual(ex.json.readProgress.map(b => b.path), ['keep.md']);
  });

  test('deleting an account removes its synced rows', async () => {
    const c = await signup('sync-del@example.org');
    await push(c, { bookmarks: [{ path: 'z.md', title: 'z', updatedAt: Date.now() }] });
    const uid = db.getUserByEmail('sync-del@example.org').id;
    db.getDb().prepare('DELETE FROM users WHERE id = ?').run(uid);
    assert.equal(db.getDb().prepare('SELECT COUNT(*) AS n FROM bookmarks WHERE user_id = ?').get(uid).n, 0);
  });
});

describe('client wiring (static checks)', () => {
  const app = readFrontendSrc();
  const html = fs.readFileSync(path.join(ROOT, 'index.html'), 'utf8');
  const sw = fs.readFileSync(path.join(ROOT, 'sw.js'), 'utf8');
  const dockerfile = fs.readFileSync(path.join(ROOT, 'Dockerfile'), 'utf8');

  test('library-sync.js ships: script tag before app.js, precached, copied into the image', () => {
    const li = html.indexOf('library-sync.js');
    const ai = html.indexOf('app.js?v=');
    assert.ok(li > 0 && li < ai);
    assert.match(sw, /'\/library-sync\.js'/);
    assert.match(dockerfile, /COPY[^\n]*library-sync\.js/);
  });

  test('every local bookmark/history mutation goes through persistLibrary', () => {
    // 直接寫 BOOKMARKS／RECENT_FILES 的地方只允許：遠端合併後與登入初始化（各兩處）；其餘都走 persistLibrary
    const direct = app.match(/storage\.setJson\(STORAGE_KEYS\.(BOOKMARKS|RECENT_FILES)/g) || [];
    assert.equal(direct.length, 4, 'unexpected direct writes');
    assert.equal(app.includes("storage.remove(STORAGE_KEYS.BOOKMARKS);\n          renderBookmarksList"), false);
    assert.ok((app.match(/persistLibrary\('[bh]'\)/g) || []).length >= 9);
  });

  test('flush on hide uses sendBeacon with a JSON Blob, falls back to keepalive fetch, covers pagehide and visibilitychange', () => {
    assert.match(app, /navigator\.sendBeacon\(SYNC_URL, new Blob\(\[payload\], \{ type: 'application\/json' \}\)\)/);
    assert.match(app, /keepalive: true/);
    assert.match(app, /addEventListener\('pagehide', flushLibrarySyncOnHide\)/);
    assert.match(app, /visibilityState === 'hidden'\) flushLibrarySyncOnHide/);
  });

  test('multi-tab: storage event reloads lists; logout clears local data only after a successful flush', () => {
    assert.match(app, /addEventListener\('storage'/);
    const fn = app.slice(app.indexOf('async function finishLibrarySyncBeforeLogout'), app.indexOf('function setupLibrarySync'));
    assert.match(fn, /if \(ok\) clearLocalLibrary\(\)/);
  });

  test('switching accounts on one browser never merges the previous account\'s local data', () => {
    const fn = app.slice(app.indexOf('function onLibraryAccountChange'), app.indexOf('function clearLocalLibrary'));
    assert.match(fn, /m\.uid && m\.uid !== syncRt\.user\.id/);
    assert.match(fn, /clearLocalLibrary\(\)/);
  });

  test('push is split by size and paging/partial pushes continue quickly', () => {
    const app = readFrontendSrc();
    assert.match(app, /const budget = LibSync\.LIMITS\.maxPushBytes/);
    assert.match(app, /if \(r\.data\.more \|\| partial \|\| inner\.again\) scheduleLibrarySync\(SYNC_MORE_DELAY_MS\);/);
    assert.match(app, /const SYNC_MORE_DELAY_MS = 1500;/);
    assert.ok(sync.LIMITS.maxPushBytes < 1024 * 1024, 'push budget stays under the server body limit');
  });

  test('storage access is guarded (Safari private mode / blocked storage)', () => {
    const fn = app.slice(app.indexOf('function syncMeta()'), app.indexOf('function rebuildLibrarySnap'));
    assert.match(fn, /syncMetaMemory/);
  });
});

describe('bookmark reading progress', () => {
  test('keeps pct/line on bookmarks and treats missing progress as null', () => {
    const b = sync.normalizeWireItem({ path: 'a.md', updatedAt: 5, pct: 37.4, line: 120 }, 'bookmark', NOW);
    assert.equal(b.pct, 37);
    assert.equal(b.line, 120);
    const none = sync.normalizeWireItem({ path: 'a.md', updatedAt: 5, pct: null }, 'bookmark', NOW);
    assert.equal(none.pct, null);
    assert.equal(none.line, null);
  });
});
