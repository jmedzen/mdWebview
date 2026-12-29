/**
 * @file tests/test-internal-library.test.js
 * 內部測試文章與內測人員（lib/internal-library.js、internal-library.js）：
 * 誰讀得到、公開 API 不洩漏、單次邀請碼、加入與移出群組、瀏覽器裡的側欄與閱讀。
 */
'use strict';
const fs = require('fs');
const os = require('os');
const path = require('path');
const http = require('http');

const TMP = fs.mkdtempSync(path.join(os.tmpdir(), 'mdw-internal-'));
const VAULT = path.join(TMP, 'vault');
const INNER = path.join(TMP, 'internal');
const OUTSIDE = path.join(TMP, 'outside');
const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==', 'base64');
const SECRET = '獨門內測暗語';
fs.mkdirSync(path.join(VAULT, '經'), { recursive: true });
fs.mkdirSync(path.join(INNER, '第一批', 'z-附件'), { recursive: true });
fs.mkdirSync(path.join(INNER, '.trash'), { recursive: true });
fs.mkdirSync(OUTSIDE);
fs.writeFileSync(path.join(VAULT, '經', '公開經.md'), '# 公開經\n\n如是我聞。\n');
fs.writeFileSync(path.join(INNER, '第一批', '試讀稿.md'), `---\ntitle: 試讀稿標題\n---\n# 試讀稿標題\n\n${SECRET}第一段。\n\n![[圖.png]]\n\n![外](圖.png)\n\n見 [[另一篇]]。\n`);
fs.writeFileSync(path.join(INNER, '另一篇.md'), `# 另一篇\n\n${SECRET}第二篇。\n`);
fs.writeFileSync(path.join(INNER, '.trash', '丟掉的.md'), SECRET);
fs.writeFileSync(path.join(INNER, '第一批', 'z-附件', '圖.png'), PNG);
fs.writeFileSync(path.join(OUTSIDE, '外面.md'), SECRET);
fs.writeFileSync(path.join(OUTSIDE, '外面.png'), PNG);
fs.symlinkSync(path.join(OUTSIDE, '外面.md'), path.join(INNER, '捷徑.md'));
fs.symlinkSync(path.join(OUTSIDE, '外面.png'), path.join(INNER, '捷徑.png'));
let big = '# 大稿\n\n';
for (let i = 1; i <= 60; i++) big += `## 第${i}節\n\n${`${SECRET}第${i}節的內容，一二三四五六七八九十。`.repeat(130)}\n\n`;
fs.writeFileSync(path.join(INNER, '大稿.md'), big);

process.env.CONFIG_PATH = path.join(TMP, 'config.json');
process.env.INDEX_DIR = path.join(TMP, 'index');
process.env.PUBLIC_BASE_URL = 'https://reader.example';
process.env.MAIL_PROVIDER = 'log';
process.env.SCRYPT_LN = '10';
delete process.env.INTERNAL_DIR;
fs.writeFileSync(process.env.CONFIG_PATH, JSON.stringify({ admin: { username: 'old', passwordHash: 'x' }, settings: { mdRoot: VAULT, siteName: '測試站' } }));

const { test, describe, before, after, beforeEach } = require('node:test');
const assert = require('node:assert/strict');

const IN = 'internal:第一批/試讀稿.md';
const BIG = 'internal:大稿.md';
const enc = encodeURIComponent;

describe('內部測試文章', () => {
  let srv, base, db, session, mailer, accounts;
  const cookies = {};

  function request(p, { method = 'GET', body, cookie, headers = {} } = {}) {
    require('../lib/auth.js').apiRateLimits.clear();
    if (accounts) for (const c of Object.values(accounts._counters)) c.clear();
    return new Promise((resolve, reject) => {
      const data = body === undefined ? null : JSON.stringify(body);
      const h = Object.assign({ Connection: 'close' }, headers);
      if (data !== null) { h['Content-Type'] = 'application/json'; h['Content-Length'] = Buffer.byteLength(data); }
      if (method !== 'GET') h.Origin = base;
      if (cookie) h.Cookie = cookie;
      const req = http.request(base + p, { method, agent: false, headers: h }, res => {
        const chunks = [];
        res.on('data', c => chunks.push(c));
        res.on('end', () => {
          const text = Buffer.concat(chunks).toString('utf8');
          let json = null;
          try { json = JSON.parse(text); } catch (_) {}
          resolve({ status: res.statusCode, headers: res.headers, text, json });
        });
      });
      req.on('error', reject);
      if (data !== null) req.write(data);
      req.end();
    });
  }
  const get = (p, who, headers) => request(p, { cookie: cookies[who], headers });
  const post = (p, body, who) => request(p, { method: 'POST', body, cookie: cookies[who] });
  const human = { elapsedMs: 5000, website: '', agree: true };

  function login(user) {
    const token = require('crypto').randomBytes(16).toString('hex');
    db.createSession(user.id, token, { ttlMs: 3600e3 });
    return `mdw_sid=${token}`;
  }
  const newUser = (email, extra) => db.createUser(Object.assign({ email, emailVerifiedAt: Date.now(), displayName: email.split('@')[0] }, extra));

  before(async () => {
    srv = require('../server.js');
    db = require('../lib/db.js');
    session = require('../lib/session.js');
    mailer = require('../lib/mailer.js');
    accounts = require('../lib/accounts.js');
    await new Promise(r => srv.server.listen(0, '127.0.0.1', r));
    base = `http://127.0.0.1:${srv.server.address().port}`;
    cookies.admin = login(newUser('boss@example.org', { role: 'admin' }));
    cookies.tester = login(newUser('tester@example.org', { isTester: true }));
    cookies.reader = login(newUser('reader@example.org'));
  });
  beforeEach(() => {
    for (const c of Object.values(accounts._counters)) c.clear();
    mailer.clearOutbox();
    db.setSetting('registration.mode', 'open');
  });
  after(async () => {
    srv.resetTreeWatcher(); srv.resetDictWatcher(); srv.resetConfigWatcher();
    await srv.terminateWorkerPools();
    srv.server.closeAllConnections();
    await new Promise(r => srv.server.close(r));
    db.close();
    fs.rmSync(TMP, { recursive: true, force: true });
  });

  const ROUTES = () => [
    '/api/internal/tree', '/api/internal/status', '/api/internal/nothing',
    `/api/internal/render?path=${enc(IN)}`, `/api/internal/section-index?path=${enc(BIG)}`,
    `/api/internal/render-chunk?path=${enc(BIG)}&from=0&to=5`, `/api/internal/search-file?path=${enc(IN)}&q=${enc(SECRET)}`,
    `/api/internal/media?path=${enc('圖.png')}&doc=${enc(IN)}`, `/api/internal/search?q=${enc(SECRET)}`,
    `/api/internal/notes?path=${enc(IN)}`
  ];

  test('訪客與一般使用者：每一條內部路由都是同樣的 404', async () => {
    for (const p of ROUTES()) for (const who of [undefined, 'reader']) {
      const r = await get(p, who, { 'If-None-Match': '*' });
      assert.equal(r.status, 404, `${who || '訪客'} ${p}`);
      assert.deepEqual(r.json, { error: 'Not found' });
      assert.match(r.headers['cache-control'], /private, no-store/);
    }
  });

  test('內測人員與管理員：目錄、內文、大檔分塊、圖片、頁內搜尋都讀得到，且不准快取', async () => {
    for (const who of ['tester', 'admin']) {
      const tree = await get('/api/internal/tree', who);
      assert.equal(tree.status, 200);
      const flat = JSON.stringify(tree.json.tree);
      assert.ok(flat.includes(IN) && flat.includes('internal:另一篇.md'));
      assert.ok(!flat.includes('捷徑') && !flat.includes('丟掉的'), '捷徑與隱藏資料夾不列');

      const doc = await get(`/api/internal/render?path=${enc(IN)}`, who);
      assert.equal(doc.status, 200);
      assert.ok(doc.text.includes(SECRET));
      assert.ok(!doc.text.includes('"/api/media?'), '圖片不能指向公開的圖片路由');
      assert.equal((doc.text.match(/src="\/api\/internal\/media\?/g) || []).length, 2);
      assert.equal(doc.headers['cache-control'], 'private, no-store');
      const again = await get(`/api/internal/render?path=${enc(IN)}`, who, { 'If-None-Match': doc.headers.etag });
      assert.equal(again.status, 304);

      const src = /src="(\/api\/internal\/media\?[^"]+)"/.exec(doc.text)[1].replace(/&amp;/g, '&');
      const img = await get(src, who);
      assert.deepEqual([img.status, img.headers['content-type'], img.headers['cache-control']], [200, 'image/png', 'private, no-store']);

      const si = await get(`/api/internal/section-index?path=${enc(BIG)}`, who);
      assert.equal(si.json.large, true);
      const c = si.json.chunks[1];
      const chunk = await get(`/api/internal/render-chunk?path=${enc(BIG)}&from=${c.from}&to=${c.to}`, who);
      assert.ok(chunk.status === 200 && chunk.text.includes(SECRET));
      assert.equal((await get(`/api/internal/section-index?path=${enc(IN)}`, who)).json.large, false);

      const find = await get(`/api/internal/search-file?path=${enc(BIG)}&q=${enc('第42節')}`, who);
      assert.ok(find.json.total >= 1);
    }
    assert.equal((await get('/api/internal/status', 'tester')).status, 404, '資料夾位置只給管理員看');
    const st = (await get('/api/internal/status', 'admin')).json;
    assert.deepEqual([st.dir, st.files, st.problem], [INNER, 3, '']);
  });

  test('內測人員也跳不出內部資料夾', async () => {
    const bad = ['經/公開經.md', 'internal:../vault/經/公開經.md', 'internal:..\\outside\\外面.md', 'internal:捷徑.md', 'internal:.trash/丟掉的.md',
      'internal:/etc/passwd', 'internal:', 'internal:第一批', 'internal:第一批/z-附件/圖.png', 'dict:x.md'];
    for (const p of bad) for (const r of ['render', 'section-index', 'render-chunk', 'search-file']) {
      const res = await get(`/api/internal/${r}?path=${enc(p)}&from=0&to=0&q=a`, 'tester');
      assert.ok(res.status >= 400 && !res.text.includes(SECRET), `${r} ${p} → ${res.status}`);
    }
    for (const [p, doc] of [['捷徑.png', 'internal:另一篇.md'], ['../outside/外面.png', 'internal:另一篇.md'], ['圖.png', '經/公開經.md'], ['../config.json', IN]]) {
      const res = await get(`/api/internal/media?path=${enc(p)}&doc=${enc(doc)}`, 'tester');
      assert.ok(res.status >= 400, `${p} ${doc} → ${res.status}`);
    }
  });

  test('公開 API 不認得 internal: 路徑，也不透露內容或檔名', async () => {
    // 先讓內測人員讀過，確定閱讀不會變成公開的統計
    await get(`/api/internal/render?path=${enc(IN)}`, 'tester');
    for (const p of [IN, BIG, 'internal:另一篇.md']) {
      const q = enc(p);
      const urls = ['render', 'section-index', 'file', 'file-brief', 'kepan', 'html-page', 'html-page/info', 'related-texts', 'tts/doc'].map(r => `/api/${r}?path=${q}&file=${q}`)
        .concat([`/api/render-chunk?path=${q}&from=0&to=0`, `/api/search-file?path=${q}&q=${enc(SECRET)}`, `/api/kepan/sutra?path=${q}&lines=1`,
          `/api/media?path=${enc('圖.png')}&doc=${q}`, `/?file=${q}`]);
      for (const u of urls) for (const who of [undefined, 'reader', 'tester']) {
        const r = await get(u, who);
        assert.ok(!r.text.includes(SECRET), `${u} 洩漏內容`);
        if (u.startsWith('/api/media')) assert.equal(r.status, 404);
        if (u.startsWith('/?file=')) assert.ok(!/rel="preload"[^>]*as="fetch"[^>]*internal/.test(r.text), '不能預先下載（會透露檔案存在）');
      }
      const bot = await get(`/?file=${q}`, undefined, { 'User-Agent': 'Googlebot/2.1' });
      assert.ok(!bot.text.includes(SECRET));
      const cite = await request('/api/cite', { method: 'POST', body: { path: p, line: 1, text: 'x' } });
      assert.ok(!cite.text.includes('試讀稿標題'));
    }
    for (const u of ['/api/tree', '/api/tree-lite', '/api/suggest-list', '/sitemap.xml', `/api/search?q=${enc(SECRET)}`, `/api/search?q=${enc('試讀稿')}&folder=__FILENAME_ONLY__`]) {
      const r = await get(u);
      assert.ok(!r.text.includes('試讀稿.md') && !r.text.includes('internal:') && !r.text.includes('第一段。'), `${u} 洩漏檔名`);
    }
  });

  test('閱讀紀錄與存取日誌不留內部檔名與邀請碼', async () => {
    const { systemLogBuffer } = require('../lib/logger.js');
    const logs = () => JSON.stringify(systemLogBuffer);
    systemLogBuffer.length = 0; // 上一個測試故意拿內部檔名去打公開路由
    await get(`/api/internal/render?path=${enc(IN)}`, 'tester');
    await get(`/api/internal/section-index?path=${enc(BIG)}`, 'tester');
    await get(`/?file=${enc(IN)}`);
    await get('/api/auth/google?mode=login&invite=supersecretcode');
    const all = logs();
    assert.ok(all.length > 10, '讀得到日誌');
    assert.ok(!all.includes('試讀稿') && !all.includes(enc('試讀稿')) && !all.includes('大稿') && !all.includes('supersecretcode'));
  });

  test('靜態檔案路由與換經論資料庫都不會把內部資料夾變公開', async () => {
    const lib = require('../lib/internal-library.js');
    assert.ok(lib.isInternalFile(path.join(INNER, 'a.png')) && !lib.isInternalFile(path.join(VAULT, 'a.png')));
    db.getDb().prepare('UPDATE sessions SET reauth_at = ?').run(Date.now());
    for (const dir of [TMP, INNER, path.join(INNER, '第一批')]) {
      const r = await post('/api/admin/settings', { settings: { mdRoot: dir } }, 'admin');
      assert.deepEqual([r.status, r.json.code], [400, 'FORBIDDEN_ROOT'], dir);
      const d = await post('/api/admin/settings', { settings: { dictionaryPath: dir } }, 'admin');
      assert.deepEqual([d.status, d.json.code], [400, 'FORBIDDEN_ROOT'], dir);
    }
    const cfg = require('../lib/config.js');
    const make = root => lib.create({ getMdRoot: () => root, getDictionaryPath: () => null });
    assert.equal(make(VAULT).root(), INNER);
    assert.equal(make(TMP).root(), null, '重疊時整個功能關掉');
    assert.equal(make(TMP).resolve(IN), null);
    assert.ok(cfg);
  });

  test('管理員加入、移出內測人員，下一個請求就生效；一般使用者不能自己改', async () => {
    const u = db.getUserByEmail('reader@example.org');
    assert.equal((await post(`/api/admin/users/${u.id}/tester`, { tester: true }, 'reader')).status, 401);
    assert.equal((await request('/api/me', { method: 'PATCH', body: { isTester: true, is_tester: 1, displayName: 'r' }, cookie: cookies.reader })).json.user.isTester, false);
    const on = await post(`/api/admin/users/${u.id}/tester`, { tester: true }, 'admin');
    assert.equal(on.json.user.isTester, true);
    assert.equal((await get('/api/me', 'reader')).json.user.isTester, true);
    assert.equal((await get('/api/internal/tree', 'reader')).status, 200);
    assert.ok((await get('/api/admin/users?role=tester', 'admin')).json.users.some(x => x.id === u.id));
    await post(`/api/admin/users/${u.id}/tester`, { tester: false }, 'admin');
    assert.equal((await get('/api/internal/tree', 'reader')).status, 404);
  });

  test('內測邀請碼：一定只能用一次，用它註冊就是內測人員，次數等到真的建了帳號才扣', async () => {
    const made = await post('/api/admin/invites', { usesLeft: 50, tester: true, note: '給甲' }, 'admin');
    const { code } = made.json;
    assert.deepEqual([made.json.invites[0].is_tester, made.json.invites[0].uses_left], [1, 1]);
    const reg = (email, inviteCode) => post('/api/auth/register', Object.assign({ email, inviteCode }, human));

    // 已經有帳號的人用了：不扣
    assert.equal((await reg('tester@example.org', code)).status, 200);
    assert.ok(db.peekInvite(code));
    // 開放註冊時碼打錯：直接說，不要悄悄變成一般帳號
    const wrong = await reg('wrong@example.org', 'nope-nope');
    assert.deepEqual([wrong.status, wrong.json.code], [403, 'INVALID_INVITE']);
    assert.equal(db.getUserByEmail('wrong@example.org'), null);

    assert.equal((await reg('newbie@example.org', code)).status, 200);
    assert.equal(db.getUserByEmail('newbie@example.org').is_tester, 1);
    const second = await reg('second@example.org', code);
    assert.deepEqual([second.status, second.json.code], [403, 'INVALID_INVITE']);
    assert.equal(db.getUserByEmail('second@example.org'), null);
    assert.equal(db.listInvites()[0].used_by, 'newbie@example.org');

    // 沒帶碼、或帶一般的碼：不是內測人員
    assert.equal((await reg('plain@example.org')).status, 200);
    const normal = db.createInvite({ usesLeft: 2 });
    assert.equal((await reg('plain2@example.org', normal.code)).status, 200);
    assert.deepEqual([db.getUserByEmail('plain@example.org').is_tester, db.getUserByEmail('plain2@example.org').is_tester], [0, 0]);

    // 先前沒帶碼註冊、還沒確認信箱的人補上碼
    const later = db.createInvite({ tester: true });
    assert.equal((await reg('plain@example.org', later.code)).status, 200);
    assert.equal(db.getUserByEmail('plain@example.org').is_tester, 1);
    assert.equal(db.peekInvite(later.code), null);

    // 作廢、過期、暫停註冊
    const gone = db.createInvite({ tester: true });
    db.revokeInvite(gone.id);
    assert.equal((await reg('x1@example.org', gone.code)).json.code, 'INVALID_INVITE');
    assert.equal((await reg('x2@example.org', db.createInvite({ tester: true, expiresAt: Date.now() - 1 }).code)).json.code, 'INVALID_INVITE');
    db.setSetting('registration.mode', 'closed');
    const kept = db.createInvite({ tester: true });
    assert.equal((await reg('x3@example.org', kept.code)).json.code, 'REGISTRATION_CLOSED');
    assert.ok(db.peekInvite(kept.code));
  });

  test('同一個碼同時送出多次，只有一個人註冊成功', async () => {
    const { code } = db.createInvite({ tester: true });
    const rs = await Promise.all([1, 2, 3, 4, 5].map(i => post('/api/auth/register', Object.assign({ email: `race${i}@example.org`, inviteCode: code }, human))));
    assert.equal(rs.filter(r => r.status === 200).length, 1);
    assert.equal([1, 2, 3, 4, 5].filter(i => db.getUserByEmail(`race${i}@example.org`)).length, 1);
  });

  test('內部文章的章節索引另存一個檔，不進經論資料庫的索引', async () => {
    await get(`/api/internal/section-index?path=${enc(BIG)}`, 'tester');
    const { INDEX_DIR } = require('../lib/constants.js');
    const main = path.join(INDEX_DIR, 'section-index-cache.bin');
    await srv.flushAllSectionIndexSaves();
    const own = path.join(INDEX_DIR, 'internal', 'section-index-cache.bin');
    assert.ok(fs.readFileSync(own).includes(Buffer.from('大稿')));
    if (fs.existsSync(main)) assert.ok(!fs.readFileSync(main).includes(Buffer.from('internal:')));
  });

  test('共用註解：內測人員與管理員都看得到；只有本人能改，本人或管理員能刪；其他人 404', async () => {
    const N = '/api/internal/notes';
    const list = async who => (await get(`${N}?path=${enc(IN)}`, who)).json.notes;
    const anchor = { path: IN, line: 6, off: 0, q: SECRET, pre: '前文', suf: '第一段' };
    for (const who of [undefined, 'reader']) for (const p of [N, `${N}/edit`, `${N}/delete`]) {
      assert.equal((await post(p, { ...anchor, id: 1, body: 'x' }, who)).status, 404);
    }
    const a = await post(N, { ...anchor, body: '  這裡\r\n要查證 <b>  ' }, 'tester');
    assert.equal(a.status, 200);
    assert.equal(a.headers['cache-control'], 'private, no-store');
    const n = a.json.note;
    assert.deepEqual([n.body, n.author, n.mine, n.canDelete, n.edited, n.line, n.q], ['這裡\n要查證 <b>', 'tester', true, true, false, 6, SECRET]);
    assert.ok(!JSON.stringify(a.json).includes('@'), '不送出 Email');

    // 另一位內測人員與管理員都看得到
    cookies.other = login(newUser('other@example.org', { isTester: true, displayName: '乙' }));
    for (const who of ['other', 'admin']) assert.deepEqual((await list(who)).map(x => [x.body, x.mine, x.canDelete]), [[n.body, false, who === 'admin']]);
    assert.equal((await post(`${N}/edit`, { id: n.id, body: '改掉' }, 'other')).status, 403);
    assert.equal((await post(`${N}/edit`, { id: n.id, body: '改掉' }, 'admin')).status, 403, '管理員也不能改別人的字');
    assert.equal((await post(`${N}/delete`, { id: n.id }, 'other')).status, 403);
    const e = await post(`${N}/edit`, { id: n.id, body: '改過了' }, 'tester');
    assert.deepEqual([e.json.note.body, e.json.note.edited], ['改過了', true]);
    assert.equal((await get('/api/internal/tree', 'other')).json.notes[IN], 1);

    // 不合格的內容
    const bad = [{ body: '' }, { body: '字'.repeat(2001) }, { q: '' }, { q: '字'.repeat(1001) }, { line: -1 }, { off: '0' }];
    for (const b of bad) assert.equal((await post(N, { ...anchor, body: 'x', ...b }, 'tester')).status, 400, JSON.stringify(b).slice(0, 40));
    for (const p of ['經/公開經.md', 'internal:沒有這篇.md', 'internal:../vault/經/公開經.md']) assert.equal((await post(N, { ...anchor, path: p, body: 'x' }, 'tester')).status, 404);
    const cross = await request(N, { method: 'POST', body: { ...anchor, body: 'x' }, cookie: cookies.tester, headers: { Referer: 'https://evil.example/' } });
    assert.equal(cross.status, 200, '同源的 Origin 優先');
    await post(`${N}/delete`, { id: cross.json.note.id }, 'tester');
    const evil = await new Promise((resolve, reject) => {
      const q = http.request(base + N, { method: 'POST', agent: false, headers: { Cookie: cookies.tester, Origin: 'https://evil.example', 'Content-Type': 'application/json' } }, r2 => { r2.resume(); resolve(r2.statusCode); });
      q.on('error', reject); q.end(JSON.stringify({ ...anchor, body: 'x' }));
    });
    assert.equal(evil, 403);

    // 不進個人資料同步與別的公開回應；自己匯出時有
    assert.ok(!(await get('/api/me', 'tester')).text.includes('改過了'));
    assert.ok((await get('/api/me/export', 'tester')).text.includes('改過了'));
    assert.ok(!(await get('/api/me/export', 'other')).text.includes('改過了'));

    // 移出群組就讀不到，但寫過的留著；帳號刪除後不顯示名字，只有管理員能刪
    const o = db.getUserByEmail('other@example.org');
    const mine = (await post(N, { ...anchor, body: '乙寫的' }, 'other')).json.note;
    db.updateUser(o.id, { isTester: 0 });
    assert.equal((await get(`${N}?path=${enc(IN)}`, 'other')).status, 404);
    assert.equal((await list('tester')).find(x => x.id === mine.id).author, '乙');
    db.deleteUser(o.id);
    assert.deepEqual((({ author, canDelete }) => [author, canDelete])((await list('tester')).find(x => x.id === mine.id)), ['', false]);
    assert.equal((await post(`${N}/delete`, { id: mine.id }, 'admin')).status, 200);

    // 文章搬到別的資料夾：註解跟著走；有兩個同檔名時不猜
    const notes = require('../lib/internal-notes.js');
    notes.followMoves(['internal:甲/試讀稿.md', 'internal:乙/試讀稿.md']);
    assert.equal(notes.counts()[IN], 1);
    notes.followMoves(['internal:甲/試讀稿.md']);
    assert.deepEqual(notes.counts(), { 'internal:甲/試讀稿.md': 1 });
    notes.followMoves([IN]);

    // 每小時上限
    const u = db.getUserByEmail('tester@example.org');
    for (let i = 1; i < notes.LIMITS.perHour + 2; i++) {
      const rr = notes.add(IN, { ...anchor, body: String(i) }, u);
      if (rr.status === 429) break;
      assert.ok(i <= notes.LIMITS.perHour);
    }
    assert.equal(notes.add(IN, { ...anchor, body: 'z' }, u).status, 429);
    db.getDb().exec('DELETE FROM internal_notes');
    const { systemLogBuffer } = require('../lib/logger.js');
    assert.ok(!JSON.stringify(systemLogBuffer).includes('改過了'));
  });

  test('全文搜尋：索引自成一個檔，和經論資料庫互不相通；改檔、刪檔後馬上正確', async () => {
    const find = async (q, extra = '') => (await get(`/api/internal/search?q=${enc(q)}${extra}`, 'tester')).json;
    const paths = r => r.results.map(x => x.path).sort();
    const own = path.join(process.env.INDEX_DIR, 'internal', 'search-index-cache.bin');
    const ready = async () => {
      for (let i = 0; i < 100; i++) {
        const st = (await get('/api/internal/status', 'admin')).json.index;
        if (st.ready && !st.building) return st;
        await new Promise(r => setTimeout(r, 50));
      }
      throw new Error('索引沒有建好');
    };
    // 索引還沒好也搜得到；建好後答案相同
    const before = await find(SECRET);
    const st = await ready();
    assert.deepEqual([st.file, st.files], [own, 3]);
    const after = await find(SECRET);
    assert.deepEqual(paths(after), [BIG, 'internal:另一篇.md', IN].sort());
    assert.deepEqual(paths(before), paths(after));
    assert.ok(after.capped && after.results[0].path === BIG, '處數多的排前面，每篇有上限');
    // 行號、單字、多詞、簡體、寬鬆
    const one = await find('第42節的內容');
    const line = one.results[0].matches[0].line;
    assert.ok(big.split('\n')[line - 1].includes('第42節的內容'));
    assert.ok((await find('暗')).total > 0);
    assert.deepEqual(paths(await find('試讀稿標題 第一段')), [IN]);
    assert.deepEqual(paths(await find('独门内测暗语第二篇', '&variants=1')), ['internal:另一篇.md']);
    assert.equal((await find('独门内测暗语第二篇', '&variants=0')).total, 0);
    assert.deepEqual(paths(await find('獨門，內測暗語第二篇', '&mode=loose')), ['internal:另一篇.md']);
    assert.equal((await get('/api/internal/search?q=', 'tester')).status, 400);
    assert.equal((await get(`/api/internal/search?q=${enc('字'.repeat(5000))}`, 'tester')).status, 400);

    // 兩邊互不相通
    assert.equal((await find('如是我聞')).total, 0, '搜不到經論資料庫');
    assert.equal((await get(`/api/search?q=${enc(SECRET)}`, 'tester')).json.total, 0, '經論搜尋搜不到內部文章');
    const bin = fs.readFileSync(own);
    assert.ok(bin.includes(Buffer.from('試讀稿')) && !bin.includes(Buffer.from('公開經')));
    for (const f of fs.readdirSync(process.env.INDEX_DIR, { withFileTypes: true })) {
      if (f.isFile()) assert.ok(!fs.readFileSync(path.join(process.env.INDEX_DIR, f.name)).includes(Buffer.from('試讀稿')), f.name);
    }

    // 新增、刪除（目錄清單快取 5 秒）
    const extra = path.join(INNER, '新稿.md');
    fs.writeFileSync(extra, '# 新稿\n\n剛剛放進來的字句。\n');
    await new Promise(r => setTimeout(r, 5100));
    assert.equal((await find('剛剛放進來的字句')).total, 1);
    assert.equal((await ready()).files, 4);
    assert.equal((await find('剛剛放進來的字句')).total, 1);
    fs.unlinkSync(extra);
    await new Promise(r => setTimeout(r, 5100));
    assert.equal((await find('剛剛放進來的字句')).total, 0);
    assert.equal((await ready()).files, 3);

    // 重開後直接讀檔；內容對不上就重建
    const deps = { dir: path.dirname(own), Logger: { info: m => logs.push(m), warn() {}, error: (_, m, e) => { throw e || new Error(m); } }, getSectionIndex: async () => null, largeFileBytes: 1e9, indexCandidates: () => null, normalizeQuery: x => x, normalizeTerm: x => x, runIndexWorkerPool: async () => {}, queryProblem: () => '', maxProximity: () => 150 };
    const logs = [];
    const files = [{ relPath: 'internal:甲.md', name: '甲', fullPath: path.join(INNER, '另一篇.md'), size: 40, mtime: 1 }];
    const S = require('../lib/internal-search.js');
    const tmpDir = path.join(TMP, 'other-index');
    const a = S.create({ ...deps, dir: tmpDir });
    assert.equal(a.ensure(files), null); await a.idle();
    assert.ok(a.ensure(files)); assert.equal(logs.length, 0 + 1);
    const b = S.create({ ...deps, dir: tmpDir });
    b.ensure(files); await b.idle();
    assert.ok(b.ensure(files)); assert.equal(logs.length, 1, '讀檔，不重建');
    b.ensure([]);
    assert.equal(fs.existsSync(path.join(tmpDir, S.FILE_NAME)), false, '資料夾清空後索引檔也刪掉');
  });

  test('前端：網址、API 與連結的規則', () => {
    const M = require('../internal-library.js');
    assert.equal(M.api('render', IN), '/api/internal/render');
    assert.equal(M.api('render', '經/公開經.md'), '/api/render');
    const h = M.hashFor(IN, 12);
    assert.ok(h.startsWith('#internal=') && h.endsWith('&line=12') && !h.includes('?'));
    assert.deepEqual(M.parseHash(h), { file: IN, line: 12 });
    assert.equal(M.parseHash('#file=a.md'), null);
    assert.equal(M.parseHash('#internal=%E0%A4%A'), null);
    assert.deepEqual([M.canRead(null), M.canRead({ role: 'user' }), M.canRead({ role: 'user', isTester: true }), M.canRead({ role: 'admin' })], [false, false, true, true]);
  });

  // ── 瀏覽器 ──
  let playwright = null;
  try { playwright = require('playwright'); } catch (_) {}
  test('瀏覽器：側欄、閱讀、重新整理、登出、邀請連結', { skip: !playwright, timeout: 90000 }, async () => {
    const browser = await playwright.chromium.launch();
    try {
      const open = async (who, url = '/') => {
        const ctx = await browser.newContext({ viewport: { width: 1280, height: 820 }, serviceWorkers: 'block' });
        if (who) { const [name, value] = cookies[who].split('='); await ctx.addCookies([{ name, value, url: base }]); }
        await ctx.addInitScript(() => localStorage.setItem('mdWebview-user-firstchoice', 'full'));
        require('../lib/auth.js').apiRateLimits.clear();
        const page = await ctx.newPage();
        page.errors = [];
        page.seen = [];
        page.on('pageerror', e => page.errors.push(String(e)));
        page.on('request', r => page.seen.push(r.url()));
        await page.goto(base + url);
        return page;
      };
      let page;
      const reload = () => { require('../lib/auth.js').apiRateLimits.clear(); return page.reload(); }; // 連開好幾頁會撞到每分鐘請求上限
      const M = require('../internal-library.js');
      // 訪客與一般使用者看不到這一區
      const guest = await open('reader');
      await guest.waitForSelector('#fileTree .tree-item-row', { state: 'attached' });
      await guest.waitForFunction(() => window.MdwInternal);
      await guest.waitForTimeout(500);
      assert.equal(await guest.$('#internalLibrary'), null);

      page = await open('tester');
      await page.waitForSelector('#internalLibrary .tree-file', { state: 'attached' });
      await page.screenshot({ path: '/tmp/s1.png' });
      assert.ok(!(await page.textContent('#fileTree')).includes('試讀稿'));
      await page.click(`#internalLibrary [data-path="${IN}"]`);
      await page.waitForFunction(s => document.getElementById('markdownBody').textContent.includes(s), SECRET);
      assert.ok(decodeURIComponent(page.url()).endsWith('/#internal=第一批/試讀稿.md'));
      await page.screenshot({ path: '/tmp/s2.png' });
      assert.ok((await page.textContent('#headerTitle, .header-title, header')).includes('內部測試'));
      assert.equal(await page.$('#bookmarkBtn'), null);
      assert.equal(await page.evaluate(() => document.body.classList.contains('tts-has-file')), false);
      await page.waitForFunction(() => [...document.querySelectorAll('#markdownBody img')].every(i => i.complete && i.naturalWidth > 0));
      // 選字寫註解：第一次先確認名字；另一位打開就看得到，畫虛線，點了打開清單
      const pick = (pg, word) => pg.evaluate((w) => {
        const tw = document.createTreeWalker(document.getElementById('markdownBody'), NodeFilter.SHOW_TEXT);
        let t; while ((t = tw.nextNode())) { const i = t.data.indexOf(w); if (i >= 0) { const r = document.createRange(); r.setStart(t, i); r.setEnd(t, i + w.length); const s = getSelection(); s.removeAllRanges(); s.addRange(r); const b = r.getBoundingClientRect(); return [b.left + b.width / 2, b.top + b.height / 2]; } }
        return null;
      }, word);
      await pick(page, SECRET);
      await page.evaluate(() => document.dispatchEvent(new MouseEvent('mouseup', { bubbles: true })));
      await page.waitForSelector('#selectionAnnotBtn', { state: 'visible' });
      assert.equal(await page.isVisible('#selectionSharePopup .sel-hl'), false, '沒有個人劃線');
      await page.click('#selectionAnnotBtn');
      await page.fill('#internalNotes .annot-name', '測試甲');
      await page.fill('#internalNotes .annot-text', '這一句要查證');
      await page.click('#internalNotes .annot-save');
      await page.waitForSelector('#internalNotes article.annot-item');
      assert.ok((await page.textContent('#internalNotes article')).includes('測試甲'));
      assert.equal(await page.textContent('#internalNotesBtn .copy-link-label'), '註解 1');
      assert.equal(await page.evaluate(() => CSS.highlights.has('mdw-annot')), true);
      await page.click('#internalNotes .annot-close');
      const boss = await open('admin', '/' + M.hashFor(IN));
      await boss.waitForFunction(() => window.CSS.highlights.has('mdw-annot'));
      const at = await pick(boss, SECRET);
      await boss.evaluate(() => getSelection().removeAllRanges());
      await boss.mouse.click(at[0], at[1]);
      await boss.waitForSelector('#internalNotes article.annot-item.on');
      assert.ok((await boss.textContent('#internalNotes article')).includes('這一句要查證'));
      assert.equal(await boss.$('#internalNotes [data-act="edit"]'), null);
      assert.deepEqual(boss.errors, []);
      await boss.context().close();
      // 文內連結開到另一篇內部文章，再按上一頁回來
      await page.click('#markdownBody a.wikilink');
      await page.waitForFunction(() => document.getElementById('markdownBody').textContent.includes('第二篇'));
      await page.goBack();
      await page.waitForFunction(() => document.getElementById('markdownBody').textContent.includes('第一段'));
      // 重新整理仍在同一篇；大檔走分塊
      await reload();
      await page.waitForFunction(s => document.getElementById('markdownBody').textContent.includes(s), SECRET);
      await page.click(`#internalLibrary [data-path="${BIG}"]`);
      await page.waitForSelector('#markdownBody section.chunk');
      await page.waitForTimeout(700);
      // 搜尋內文：結果列在目錄下方，點了跳到那一行
      await page.fill('#internalLibrary .internal-filter', '第42節的內容');
      await page.waitForSelector('#internalLibrary .internal-hit mark');
      await page.click('#internalLibrary .internal-hit');
      await page.waitForFunction(() => [...document.querySelectorAll('#markdownBody section.chunk')].some(s => s.textContent.includes('第42節')));
      // 沒有任何送到伺服器的公開網址帶著內部檔名；最近閱讀、進度也沒有
      const leaked = page.seen.map(u => decodeURIComponent(u)).filter(u => /internal:|試讀稿|大稿/.test(u) && !u.includes('/api/internal/') && !u.includes('#'));
      assert.deepEqual(leaked, []);
      const stored = await page.evaluate(() => JSON.stringify({ ...localStorage }));
      assert.ok(!stored.includes('internal:') && !stored.includes('試讀稿') && !stored.includes('要查證'), stored);
      // 移出群組後，再問一次身分就收起來
      const u = db.getUserByEmail('tester@example.org');
      db.updateUser(u.id, { isTester: 0 });
      await reload();
      await page.waitForFunction(() => document.getElementById('markdownBody').textContent.includes('只給內測人員讀'));
      assert.equal(await page.$('#internalLibrary'), null);
      db.updateUser(u.id, { isTester: 1 });
      assert.deepEqual(page.errors, []);

      // 邀請連結：碼填好、網址清掉，沒有送到伺服器
      const inv = await open(null, '/#invite=abcDEF123_-9');
      await inv.waitForSelector('#accountAuthOverlay', { state: 'visible' });
      await inv.waitForSelector('#accountInviteCode', { state: 'visible' });
      assert.equal(await inv.inputValue('#accountInviteCode'), 'abcDEF123_-9');
      assert.ok(!inv.url().includes('invite') && !inv.seen.some(x => x.includes('abcDEF') && !x.includes('#')));
      // 平常開放註冊看不到邀請碼欄，按「我有邀請碼」才出現
      const plain = await open(null);
      await plain.waitForFunction(() => window.MdwInternal && document.querySelector('#fileTree .tree-item-row'));
      await plain.evaluate(() => document.getElementById('userMenuLoginBtn').click());
      await plain.waitForSelector('#accountAuthOverlay', { state: 'visible' });
      assert.equal(await plain.isVisible('#accountInviteCode'), false);
    } finally { await browser.close(); }
  });
});
