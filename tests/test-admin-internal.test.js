/**
 * @file tests/test-admin-internal.test.js
 * 後台「網站與經文庫 › 內部測試文章」：開關、資料夾路徑、檢測路徑
 * （lib/internal-library.js 的 planSettings／prepareDir／diagnose、admin-internal.js）。
 */
'use strict';
const fs = require('fs');
const os = require('os');
const path = require('path');
const http = require('http');

const TMP = fs.mkdtempSync(path.join(os.tmpdir(), 'mdw-admin-internal-'));
const VAULT = path.join(TMP, 'vault');
const DICTS = path.join(TMP, 'dicts');
const INNER = path.join(TMP, 'internal');
const OTHER = path.join(TMP, '新位置', '內部稿');
for (const d of [VAULT, DICTS, path.join(INNER, '圖')]) fs.mkdirSync(d, { recursive: true });
fs.writeFileSync(path.join(VAULT, '公開經.md'), '# 公開經\n\n如是我聞。\n');
fs.writeFileSync(path.join(INNER, '舊稿.md'), '# 舊稿\n\n舊資料夾的內容。\n');
fs.writeFileSync(path.join(INNER, '圖', 'a.png'), 'x');
fs.writeFileSync(path.join(INNER, '.隱藏.md'), 'x');
fs.symlinkSync(path.join(VAULT, '公開經.md'), path.join(INNER, '捷徑.md'));

process.env.CONFIG_PATH = path.join(TMP, 'config.json');
process.env.INDEX_DIR = path.join(TMP, 'index');
process.env.PUBLIC_BASE_URL = 'https://reader.example';
process.env.MAIL_PROVIDER = 'log';
process.env.SCRYPT_LN = '10';
delete process.env.INTERNAL_DIR;
fs.writeFileSync(process.env.CONFIG_PATH, JSON.stringify({ admin: { username: 'old', passwordHash: 'x' }, settings: { mdRoot: VAULT, dictionaryPath: DICTS, siteName: '測試站', siteUrl: 'https://reader.example' } }));

const { test, describe, before, after } = require('node:test');
const assert = require('node:assert/strict');
const enc = encodeURIComponent;
const SHOTS = process.env.SHOTS_DIR || '';

describe('後台：內部測試文章的開關與路徑', () => {
  let srv, base, db, lib, cfg;
  const cookies = {};

  function request(p, { method = 'GET', body, cookie } = {}) {
    require('../lib/auth.js').apiRateLimits.clear();
    return new Promise((resolve, reject) => {
      const data = body === undefined ? null : JSON.stringify(body);
      const headers = { Connection: 'close' };
      if (data !== null) { headers['Content-Type'] = 'application/json'; headers['Content-Length'] = Buffer.byteLength(data); }
      if (method !== 'GET') headers.Origin = base;
      if (cookie) headers.Cookie = cookie;
      const req = http.request(base + p, { method, agent: false, headers }, res => {
        const chunks = [];
        res.on('data', c => chunks.push(c));
        res.on('end', () => {
          const text = Buffer.concat(chunks).toString('utf8');
          let json = null;
          try { json = JSON.parse(text); } catch (_) {}
          resolve({ status: res.statusCode, text, json });
        });
      });
      req.on('error', reject);
      if (data !== null) req.write(data);
      req.end();
    });
  }
  const get = (p, who) => request(p, { cookie: cookies[who] });
  const post = (p, body, who) => request(p, { method: 'POST', body, cookie: cookies[who] });
  const save = (settings) => post('/api/admin/settings', { settings }, 'admin');
  const check = async (targetPath) => (await post('/api/admin/diagnose-path', { type: 'internal', targetPath }, 'admin')).json;
  const reauth = (at = Date.now()) => db.getDb().prepare('UPDATE sessions SET reauth_at = ?').run(at);
  const saved = () => JSON.parse(fs.readFileSync(process.env.CONFIG_PATH, 'utf8')).settings;

  before(async () => {
    srv = require('../server.js');
    db = require('../lib/db.js');
    lib = require('../lib/internal-library.js');
    cfg = require('../lib/config.js').config;
    await new Promise(r => srv.server.listen(0, '127.0.0.1', r));
    base = `http://127.0.0.1:${srv.server.address().port}`;
    for (const [who, extra] of [['admin', { role: 'admin' }], ['tester', { isTester: true }], ['reader', {}]]) {
      const u = db.createUser(Object.assign({ email: `${who}@example.org`, emailVerifiedAt: Date.now(), displayName: who }, extra));
      const token = require('crypto').randomBytes(16).toString('hex');
      db.createSession(u.id, token, { ttlMs: 3600e3 });
      cookies[who] = `mdw_sid=${token}`;
    }
  });
  after(async () => {
    srv.resetTreeWatcher(); srv.resetDictWatcher(); srv.resetConfigWatcher();
    await srv.terminateWorkerPools();
    srv.server.closeAllConnections();
    await new Promise(r => srv.server.close(r));
    db.close();
    fs.rmSync(TMP, { recursive: true, force: true });
  });

  test('沒設定過：開啟、用預設資料夾；路徑只給管理員看', async () => {
    const r = await get('/api/admin/settings', 'admin');
    assert.deepEqual(r.json.internal, { enabled: true, dir: INNER, defaultDir: INNER });
    assert.equal((await get('/api/admin/settings', 'tester')).status >= 400, true);
    assert.equal((await post('/api/admin/diagnose-path', { type: 'internal', targetPath: INNER }, 'tester')).status >= 400, true);
    for (const p of ['/', '/api/admin/status']) assert.ok(!/internalDir|internalEnabled/.test((await get(p)).text), p);
  });

  test('檢測：篇數、圖片、捷徑；不存在、檔案、不能用的位置', async () => {
    const ok = await check(INNER);
    assert.deepEqual([ok.exists, ok.isDir, ok.readable, ok.count, ok.images, ok.links, ok.problem], [true, true, true, 1, 1, 1, '']);
    assert.deepEqual(ok.sampleNames, ['舊稿.md']);
    assert.equal((await check('')).path, INNER, '空白 = 預設位置');
    assert.equal((await check(OTHER)).exists, false);
    const file = await check(path.join(INNER, '舊稿.md'));
    assert.deepEqual([file.exists, file.isDir], [true, false]);
    for (const p of [VAULT, path.join(VAULT, '裡面'), DICTS, TMP, '/', '/etc', path.resolve(__dirname, '..')]) {
      const r = await check(p);
      assert.ok(r.problem, p);
      assert.deepEqual([r.count, r.sampleNames], [0, []], '不能用的位置不列檔名');
    }
  });

  test('關閉：目錄說已關閉，其他路由都 404，資料不動；再打開就恢復', async () => {
    const read = `/api/internal/render?path=${enc('internal:舊稿.md')}`;
    assert.equal((await get(read, 'tester')).status, 200);
    assert.equal((await save({ internalEnabled: 'no' })).status, 400);
    const off = await save({ internalEnabled: false });
    assert.equal(off.status, 200);
    assert.equal(off.json.internal.enabled, false);
    assert.equal(saved().internalEnabled, false);
    for (const who of ['tester', 'admin']) {
      assert.deepEqual((await get('/api/internal/tree', who)).json, { enabled: false, tree: [], notes: {} });
      for (const p of [read, `/api/internal/search?q=${enc('舊資料夾')}`, `/api/internal/notes?path=${enc('internal:舊稿.md')}`]) assert.equal((await get(p, who)).status, 404, p);
    }
    assert.equal((await get('/api/internal/tree', 'reader')).status, 404, '一般使用者看不出有這個功能');
    assert.equal((await get('/api/internal/status', 'admin')).json.enabled, false);
    // 關著時仍不能把內部資料夾變成公開的經文庫，也不會當網站檔案送出
    reauth();
    assert.equal((await save({ mdRoot: INNER })).json.code, 'FORBIDDEN_ROOT');
    assert.ok(lib.isInternalFile(path.join(INNER, 'a.png')));
    assert.equal((await save({ internalEnabled: true })).status, 200);
    assert.equal((await get(read, 'tester')).status, 200);
  });

  test('改路徑：要重新驗證身分、擋掉不安全的位置、不存在時先問再建立', async () => {
    reauth(1);
    const no = await save({ internalDir: OTHER });
    assert.deepEqual([no.status, no.json.code, no.json.fields], [403, 'REAUTH_REQUIRED', ['internalDir']]);
    assert.equal((await save({ internalDir: INNER, internalEnabled: true, siteName: '測試站' })).status, 200, '沒有改就不必驗證');
    reauth();
    for (const p of [VAULT, DICTS, TMP, '/etc']) assert.deepEqual([(await save({ internalDir: p })).json.code, cfg.settings.internalDir || ''], ['FORBIDDEN_ROOT', ''], p);
    assert.equal((await save({ internalDir: 5 })).status, 400);
    assert.equal((await save({ internalDir: path.join(INNER, '舊稿.md') })).json.code, 'NOT_DIRECTORY');
    const ask = await save({ internalDir: OTHER, siteName: '不可以先改' });
    assert.deepEqual([ask.status, ask.json.code, ask.json.path, ask.json.field], [404, 'DIR_NOT_FOUND', OTHER, 'internalDir']);
    assert.equal(cfg.settings.siteName, '測試站', '沒存成就什麼都不改');
    assert.equal((await save({ internalDir: OTHER, createIfNotExists: true })).status, 200);
    assert.ok(fs.statSync(OTHER).isDirectory());
    fs.writeFileSync(path.join(OTHER, '新稿.md'), '# 新稿\n\n新資料夾。\n');
    const flat = JSON.stringify((await get('/api/internal/tree', 'tester')).json);
    assert.ok(!flat.includes('舊稿'));
    assert.equal((await get(`/api/internal/render?path=${enc('internal:新稿.md')}`, 'tester')).status, 200);
    assert.ok([INNER, OTHER].every(d => lib.isInternalFile(path.join(d, 'a.md'))), '新舊資料夾都不當網站檔案送出');
    // 同一次儲存把經文庫設到新的內部資料夾也擋
    assert.equal((await save({ mdRoot: path.join(OTHER, 'x') })).json.code, 'FORBIDDEN_ROOT');
    // 清空 = 回預設，設定檔存空白
    assert.equal((await save({ internalDir: '' })).json.internal.dir, INNER);
    assert.equal(saved().internalDir, '');
  });

  test('環境變數是預設值，後台填的優先', () => {
    process.env.INTERNAL_DIR = 'env-internal';
    try {
      assert.equal(lib.internalDir(), path.join(TMP, 'env-internal'));
      cfg.settings.internalDir = OTHER;
      assert.equal(lib.internalDir(), OTHER);
    } finally { delete process.env.INTERNAL_DIR; cfg.settings.internalDir = ''; }
  });

  test('檢測結果與燈號的文字', () => {
    const M = require('../admin-internal.js');
    const good = { exists: true, isDir: true, readable: true, count: 3, images: 2, links: 1, unreadable: 0, sampleNames: ['甲.md'], problem: '' };
    assert.deepEqual(M.describe(good).title, '可以使用，3 篇文章、2 張圖片');
    assert.equal(M.describe({ ...good, unreadable: 1 }).ok, false);
    assert.equal(M.describe({ ...good, problem: '重疊' }).ok, false);
    assert.equal(M.describe({ ...good, exists: false }).ok, false);
    assert.deepEqual([M.lightFor(false, null).level, M.lightFor(true, null).level, M.lightFor(true, { problem: 'x' }).level, M.lightFor(true, { exists: true, files: 2 }).level], ['off', 'warn', 'bad', 'ok']);
  });

  let playwright = null;
  try { playwright = require('playwright'); } catch (_) {}
  test('瀏覽器：檢測、改路徑、關閉後側欄收起、再打開', { skip: !playwright, timeout: 120000 }, async () => {
    const limits = setInterval(() => require('../lib/auth.js').apiRateLimits.clear(), 200);
    const browser = await playwright.chromium.launch();
    try {
      reauth();
      const open = async (who, url, viewport, theme) => {
        const ctx = await browser.newContext({ viewport, serviceWorkers: 'block', deviceScaleFactor: SHOTS ? 2 : 1 });
        const [name, value] = cookies[who].split('=');
        await ctx.addCookies([{ name, value, url: base }]);
        await ctx.addInitScript((t) => { localStorage.setItem('mdWebview-user-firstchoice', 'full'); if (t) localStorage.setItem('mdWebview-theme', t); }, theme);
        const page = await ctx.newPage();
        page.errors = [];
        page.on('pageerror', e => { if (!/sandboxed/.test(String(e))) page.errors.push(String(e)); }); // 後台的分享預覽是 sandbox iframe
        await page.goto(base + url);
        return page;
      };
      const page = await open('admin', '/#admin/site', { width: 1280, height: 900 });
      const shot = async (pg, name) => { if (SHOTS) { await pg.locator('[data-card="internal"]').scrollIntoViewIfNeeded(); await pg.waitForTimeout(400); await pg.screenshot({ path: path.join(SHOTS, name) }); } };
      const saveBar = async () => { await page.click('#adminSaveBarSave'); };
      const isSaved = () => page.waitForFunction(() => !document.querySelector('#adminSaveBar') || document.getElementById('adminSaveBar').hidden || getComputedStyle(document.getElementById('adminSaveBar')).display === 'none');
      await page.waitForFunction((d) => (document.getElementById('settingsInternalDir') || {}).value === d, INNER);
      assert.equal(await page.isChecked('#settingsInternalEnabled'), true);
      await page.waitForSelector('#internalLibrary .tree-file', { state: 'attached' });
      await page.click('#btnDiagnoseInternal');
      await page.waitForSelector('#diagnoseInternalResult.success');
      assert.match(await page.textContent('#diagnoseInternalResult'), /1 篇文章、1 張圖片/);
      await shot(page, 'desk-ok.png');
      await page.fill('#settingsInternalDir', path.join(VAULT, 'x'));
      assert.equal(await page.isVisible('#diagnoseInternalResult'), false, '改了路徑，舊結果收起來');
      await page.click('#btnDiagnoseInternal');
      await page.waitForSelector('#diagnoseInternalResult.error');
      await shot(page, 'desk-bad.png');
      // 換到還不存在的資料夾：問一次，建立後生效
      const fresh = path.join(TMP, '瀏覽器建的');
      const asked = [];
      page.on('dialog', d => { asked.push(d.message()); d.accept(); });
      await page.fill('#settingsInternalDir', fresh);
      await saveBar();
      await page.waitForFunction(() => /還沒有內部文章/.test((document.querySelector('#internalLibrary .internal-tree') || {}).textContent || ''));
      assert.ok(asked.length === 1 && asked[0].includes('內部文章目錄') && fs.existsSync(fresh));
      await isSaved();
      // 清空回預設
      await page.fill('#settingsInternalDir', '');
      await saveBar();
      await page.waitForFunction((d) => document.getElementById('settingsInternalDir').value === d, INNER);
      await page.waitForSelector('#internalLibrary .tree-file', { state: 'attached' });
      await isSaved();
      // 關閉
      await page.click('label.toggle-switch-label[for="settingsInternalEnabled"]');
      await saveBar();
      await page.waitForFunction(() => !document.getElementById('internalLibrary'));
      await isSaved();
      await shot(page, 'desk-off.png');
      assert.equal(cfg.settings.internalEnabled, false);
      const tester = await open('tester', '/#internal=' + enc('舊稿.md'), { width: 390, height: 844 });
      await tester.waitForFunction(() => document.getElementById('markdownBody').textContent.includes('內部測試文章目前關閉'));
      assert.equal(await tester.$('#internalLibrary'), null);
      // 再打開
      await page.click('label.toggle-switch-label[for="settingsInternalEnabled"]');
      await saveBar();
      await page.waitForSelector('#internalLibrary .tree-file', { state: 'attached' });
      await tester.reload();
      await tester.waitForFunction(() => document.getElementById('markdownBody').textContent.includes('舊資料夾的內容'));
      assert.deepEqual([page.errors, tester.errors], [[], []]);
      // 手機：不超出畫面
      const phone = await open('admin', '/#admin/site', { width: 375, height: 812 }, 'obsidian-dark');
      await phone.waitForFunction((d) => (document.getElementById('settingsInternalDir') || {}).value === d, INNER);
      await phone.click('#btnDiagnoseInternal');
      await phone.waitForSelector('#diagnoseInternalResult.success');
      const box = await phone.locator('[data-card="internal"]').boundingBox();
      assert.ok(box.x >= 0 && box.x + box.width <= 375, JSON.stringify(box));
      await shot(phone, 'phone-dark.png');
      assert.deepEqual(phone.errors, []);
    } finally { clearInterval(limits); await browser.close(); }
  });
});
