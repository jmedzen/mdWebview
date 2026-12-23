// 登出清除離線朗讀（2026-12-08 使用者回報：登出後離線讀經的內容還在）。
// 明確按「登出」時：這台裝置有離線段落或整篇下載 → 先問一聲 → 清掉清單與離線快取；
// 主題、字級等偏好不動；取消就不登出、不清除；沒有離線內容就不多問。
const { test, describe, before, after } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const http = require('http');
const { spawn, execFileSync } = require('node:child_process');

const ROOT_DIR = path.resolve(__dirname, '..');
const read = (f) => fs.readFileSync(path.join(ROOT_DIR, f), 'utf8');
const SHOT_DIR = process.env.MDW_SHOT_DIR || '';

describe('登出清除離線朗讀：結構', () => {
  const app = require('./helpers/frontend-src').readFrontendSrc();
  test('登出前有離線內容才確認；確認後清掉段落、整篇紀錄與離線快取', () => {
    assert.match(app, /const ask = logoutOfflineConfirmText\(ttsOfflineCounts\(\)\);\s*if \(ask && !confirm\(ask\)\) return;/);
    assert.match(app, /setAccountUser\(null\);\s*const offlineCleared = ask \? await ttsClearAllOffline\(\) !== false : true;/);
    const fn = app.slice(app.indexOf('async function ttsClearAllOffline'), app.indexOf('async function ttsRemovePassage'));
    assert.match(fn, /storage\.remove\(STORAGE_KEYS\.TTS_PASSAGES\)/);
    assert.match(fn, /storage\.remove\(STORAGE_KEYS\.TTS_OFFLINE\)/);
    assert.match(fn, /caches\.delete\(TTS_OFFLINE_CACHE\)/);
    assert.match(fn, /ttsCancelOfflineDownload\(\)/);
    assert.doesNotMatch(fn, /THEME|FONT_SIZE|TTS_PREFS/);
  });
  test('存離線（整篇、段落）時請瀏覽器持久保存，長期沒網路、空間吃緊也不被自動清掉', () => {
    assert.match(app, /navigator\.storage\.persisted\(\)\.then\(ok => ok \|\| navigator\.storage\.persist\(\)\)/);
    assert.match(app, /ttsRequestPersistentStorage\(\);\s*ttsRt\.offlineJob\.total = all\.length;[\s\S]{0,400}const cache = await caches\.open\(TTS_OFFLINE_CACHE\);\s*let done = 0/);
    assert.match(app, /if \(passRt\.busy\.has\(rec\.id\)\) return;\s*ttsRequestPersistentStorage\(\);/);
  });
  test('只有明確登出才清：登入過期（onApiUnauthorized）不清', () => {
    const fn = app.slice(app.indexOf('async function onApiUnauthorized'), app.indexOf('async function onApiUnauthorized') + 2500);
    assert.doesNotMatch(fn, /ttsClearAllOffline/);
  });
});

function loadPlaywright() { try { return require('playwright'); } catch (_) { return null; } }

function makeWav(ms) {
  const rate = 8000; const n = Math.round(rate * ms / 1000); const data = Buffer.alloc(n * 2);
  for (let i = 0; i < n; i++) data.writeInt16LE(Math.round(8000 * Math.sin(i / 5)), i * 2);
  const h = Buffer.alloc(44);
  h.write('RIFF', 0); h.writeUInt32LE(36 + data.length, 4); h.write('WAVE', 8); h.write('fmt ', 12);
  h.writeUInt32LE(16, 16); h.writeUInt16LE(1, 20); h.writeUInt16LE(1, 22); h.writeUInt32LE(rate, 24);
  h.writeUInt32LE(rate * 2, 28); h.writeUInt16LE(2, 32); h.writeUInt16LE(16, 34); h.write('data', 36); h.writeUInt32LE(data.length, 40);
  return Buffer.concat([h, data]);
}

/** 假的 audio.cpp：每字 0.2 秒（太短會被當成生成失敗）。 */
function startFakeAudio() {
  const srv = http.createServer((req, res) => {
    if (req.method === 'POST') srv.calls = (srv.calls || 0) + 1;
    const u = new URL(req.url, 'http://x');
    const json = (c, o) => { res.writeHead(c, { 'Content-Type': 'application/json' }); res.end(JSON.stringify(o)); };
    if (u.pathname === '/health') return json(200, { status: 'ok' });
    if (u.pathname === '/v1/models') return json(200, { object: 'list', data: [{ id: 'drama3', task: 'tts', loaded: true }] });
    if (u.pathname === '/v1/audio/voices') return json(200, { voices: ['demo_3_woman'] });
    if (u.pathname === '/v1/audio/speech') {
      const ch = []; req.on('data', (c) => ch.push(c));
      req.on('end', () => {
        const b = JSON.parse(Buffer.concat(ch).toString('utf8'));
        const wav = makeWav(Array.from(String(b.input)).length * 200);
        res.writeHead(200, { 'Content-Type': 'audio/wav', 'Content-Length': wav.length }); res.end(wav);
      });
      return;
    }
    json(404, {});
  });
  return new Promise((r) => srv.listen(0, '127.0.0.1', () => r(srv)));
}

function startServer(env, { timeoutMs = 60000 } = {}) {
  return new Promise((resolve, reject) => {
    const child = spawn(process.execPath, ['server.js'], { cwd: ROOT_DIR, env: { ...process.env, ...env }, stdio: ['ignore', 'pipe', 'pipe'] });
    let out = '';
    const timer = setTimeout(() => { child.kill('SIGKILL'); reject(new Error(`server not ready:\n${out}`)); }, timeoutMs);
    const onData = (c) => { out += c.toString(); const m = out.match(/MDWEBVIEW_READY port=(\d+)/); if (m) { clearTimeout(timer); resolve({ child, port: Number(m[1]) }); } };
    child.stdout.on('data', onData); child.stderr.on('data', onData);
    child.once('error', (e) => { clearTimeout(timer); reject(e); });
    child.once('exit', (code) => { clearTimeout(timer); reject(new Error(`server exited ${code}:\n${out}`)); });
  });
}
function stopServer(child) {
  return new Promise((resolve) => {
    if (!child || child.exitCode !== null) return resolve();
    child.once('exit', () => resolve()); child.kill('SIGTERM');
    setTimeout(() => { if (child.exitCode === null) child.kill('SIGKILL'); resolve(); }, 8000).unref();
  });
}



const FILE = '經/測試經.md';
const EMAIL = 'reader@example.org';
const PASSWORD = 'reader-pass-1';

describe('登出清除離線朗讀：瀏覽器', () => {
  const pw = loadPlaywright();
  const skip = !pw ? '未安裝 playwright' : false;
  let child = null; let port = 0; let tmp = ''; let browser = null; let fake = null;

  before(async () => {
    if (skip) return;
    try { browser = await pw.chromium.launch(); } catch (_) { browser = null; return; }
    fake = await startFakeAudio();
    tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'mdw-logout-offline-'));
    const md = path.join(tmp, 'md');
    fs.mkdirSync(path.join(md, '經'), { recursive: true });
    fs.writeFileSync(path.join(md, FILE), '# 測試經\n\n如是我聞：一時，佛在舍衛國祇樹給孤獨園。\n');
    fs.writeFileSync(path.join(tmp, 'config.json'), JSON.stringify({ admin: { username: 'ci-admin', passwordHash: '0'.repeat(64), salt: 'ci-test-salt' }, settings: { siteName: 'mdWebview CI', tts: {
      enabled: true, baseUrl: `http://127.0.0.1:${fake.address().port}`, model: 'drama3', defaultVoice: 'v1', seed: 1,
      guestGenerate: false, warmup: false, keepWarm: false, builtinLexicon: false,
      voices: [{ id: 'v1', voice: 'demo_3_woman', name: '慧音', tags: [], rate: 1, enabled: true }]
    } } }));
    const env = {
      ...process.env, MDW_DEPLOY_TARGET: 'docker', PORT: '0', HOST: '127.0.0.1', SCRYPT_LN: '10',
      MDW_USER_DATA: tmp, CONFIG_PATH: path.join(tmp, 'config.json'), USERS_DB_PATH: path.join(tmp, 'users.db'),
      LOG_DIR: path.join(tmp, 'logs'), MD_ROOT: md, DICTIONARY_PATH: path.join(tmp, 'dicts'), DICTIONARY_ENABLED: 'false',
      MAIL_PROVIDER: 'log', TTS_FFMPEG: 'off', TTS_EDGE_TTS: 'off', TTS_CACHE_DIR: path.join(tmp, 'tts-cache'), TTS_LEXICON_PATH: path.join(tmp, 'lex.txt'),
      MDW_RENDER_POOL_SIZE: '1', MDW_INDEX_POOL_SIZE: '1'
    };
    // 先建好一個已驗證 Email 的讀者帳號
    execFileSync(process.execPath, ['-e', `
      const db = require('./lib/db.js'); db.open(); const pw = require('./lib/password.js');
      pw.hashPassword(${JSON.stringify(PASSWORD)}).then(h => { db.createUser({ email: ${JSON.stringify(EMAIL)}, emailVerifiedAt: Date.now(), displayName: '讀者', passwordHash: h }); process.exit(0); });
    `], { cwd: ROOT_DIR, env });
    const s = await startServer({ ...env, PUBLIC_BASE_URL: 'http://127.0.0.1' });
    child = s.child; port = s.port;
  });
  after(async () => {
    if (browser) await browser.close().catch(() => {});
    await stopServer(child);
    if (fake) { if (fake.closeAllConnections) fake.closeAllConnections(); await new Promise((r) => fake.close(r)); }
    if (tmp) { try { fs.rmSync(tmp, { recursive: true, force: true }); } catch (_) {} }
  });

  /** 登入、放好一段離線段落＋一篇整篇下載（紀錄和快取都有），再重新載入。 */
  async function setup(t, { offline = true, viewport = { width: 1280, height: 800 } } = {}) {
    if (!browser) { t.skip('chromium 無法啟動'); return null; }
    const ctx = await browser.newContext({ viewport, serviceWorkers: 'block' });
    await ctx.addInitScript(() => { try { localStorage.setItem('mdWebview-tts-hint-seen', '1'); } catch (_) {} });
    const page = await ctx.newPage();
    const errors = []; page.on('pageerror', (e) => { if (!/serviceWorker/.test(String(e))) errors.push(String(e)); });
    await page.goto(`http://127.0.0.1:${port}/?file=${encodeURIComponent(FILE)}`);
    await page.waitForSelector('#markdownBody p');
    let login = 0;
    for (let n = 0; n < 4; n++) { // 全站 API 每秒 30 次限速：剛載入頁面時可能被擋，等一下再試
      login = await page.evaluate(async ([identifier, password]) => {
        const r = await fetch('/api/auth/login', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ identifier, password }) });
        return r.status;
      }, [EMAIL, PASSWORD]);
      if (login !== 429) break;
      await page.waitForTimeout(1200);
    }
    assert.equal(login, 200);
    await page.evaluate(async (offline) => {
      localStorage.setItem('mdWebview-user-theme', 'obsidian-dark');
      localStorage.setItem('mdWebview-user-fontsize', '22');
      if (!offline) return;
      const now = Date.now();
      localStorage.setItem('mdWebview-tts-passages', JSON.stringify([{ id: 'p1', path: '經/測試經.md', voice: 'v1', line: 3, endLine: 3, n: 2, text: '如是我聞：一時，佛在舍衛國', heading: '測試經', shas: ['a1', 'a2'], sz: [1000, 1000], bytes: 2000, docKeys: ['/offline/tts-passage-doc-test'], state: 'ready', at: now }]));
      localStorage.setItem('mdWebview-tts-offline', JSON.stringify({ 'v1|經/測試經.md': { shas: ['a1', 'a2', 'a3'], bytes: 3000, at: now, docKeys: ['/offline/tts-doc?path=x&voice=v1'] } }));
      const c = await caches.open('mdwebview-tts-offline-v1');
      for (const s of ['a1', 'a2', 'a3']) await c.put(`/api/tts/audio/${s}`, new Response(new Uint8Array(1000), { headers: { 'Content-Type': 'audio/mp4', 'Content-Length': '1000' } }));
      await c.put('/offline/tts-passage?id=p1', new Response('{}'));
    }, offline);
    await page.reload();
    await page.waitForSelector('#markdownBody p');
    await page.waitForFunction(() => !document.getElementById('userMenuLogoutBtn').hidden || document.body.dataset.user, null, { timeout: 10000 }).catch(() => {});
    return { ctx, page, errors };
  }

  const leftovers = (page) => page.evaluate(async () => ({
    passages: localStorage.getItem('mdWebview-tts-passages'),
    whole: localStorage.getItem('mdWebview-tts-offline'),
    cache: await caches.has('mdwebview-tts-offline-v1'),
    theme: localStorage.getItem('mdWebview-user-theme'),
    font: localStorage.getItem('mdWebview-user-fontsize'),
    me: await fetch('/api/me').then(r => r.json()).then(d => d.user ? d.user.email : null)
  }));

  async function clickLogout(page) {
    await page.click('#userMenuBtn');
    await page.waitForSelector('#userMenuLogoutBtn:not([hidden])', { timeout: 5000 });
    await page.click('#userMenuLogoutBtn');
  }

  test('有離線內容：先問一聲，確定後登出並清掉，主題與字級不動', { skip, timeout: 90000 }, async (t) => {
    const h = await setup(t); if (!h) return;
    const { page, ctx, errors } = h;
    try {
      if (SHOT_DIR) {
        await page.click('#userMenuBtn'); await page.waitForTimeout(300);
        await page.screenshot({ path: path.join(SHOT_DIR, 'desk-1-before-menu.png') });
        await page.keyboard.press('Escape');
      }
      let msg = '';
      page.once('dialog', (d) => { msg = d.message(); d.accept(); });
      await clickLogout(page);
      await page.waitForFunction(() => [...document.querySelectorAll('#toastStack *')].some(n => /已登出/.test(n.textContent)), null, { timeout: 10000 });
      assert.match(msg, /離線朗讀內容（1 段離線段落、1 篇整篇下載）也會一併清除/);
      const left = await leftovers(page);
      assert.deepEqual(left, { passages: null, whole: null, cache: false, theme: 'obsidian-dark', font: '22', me: null });
      assert.ok(await page.evaluate(() => [...document.querySelectorAll('#toastStack *')].some(n => /離線朗讀也已清除/.test(n.textContent))));
      if (SHOT_DIR) { await page.waitForTimeout(700); await page.screenshot({ path: path.join(SHOT_DIR, 'desk-2-after-toast.png') }); }
      assert.deepEqual(errors, []);
    } finally { await ctx.close(); }
  });

  test('登入過期（長時間沒網路、沒按登出）：離線內容都還在', { skip, timeout: 90000 }, async (t) => {
    const h = await setup(t); if (!h) return;
    const { page, ctx } = h;
    try {
      await ctx.clearCookies(); // 跟伺服器的登入狀態沒了（過期）
      await ctx.setOffline(true);
      await page.waitForTimeout(500);
      await ctx.setOffline(false);
      await page.reload();
      await page.waitForSelector('#markdownBody p');
      await page.waitForTimeout(1500);
      const left = await leftovers(page);
      assert.equal(left.me, null);
      assert.ok(left.passages && left.whole && left.cache, JSON.stringify(left));
      assert.equal(await page.evaluate(async () => !!(await (await caches.open('mdwebview-tts-offline-v1')).match('/api/tts/audio/a1'))), true);
    } finally { await ctx.close(); }
  });

  test('按取消：不登出、離線內容都還在', { skip, timeout: 90000 }, async (t) => {
    const h = await setup(t); if (!h) return;
    const { page, ctx } = h;
    try {
      page.once('dialog', (d) => d.dismiss());
      await clickLogout(page);
      await page.waitForTimeout(800);
      const left = await leftovers(page);
      assert.ok(left.passages && left.whole && left.cache, JSON.stringify(left));
      assert.equal(left.me, 'reader@example.org');
    } finally { await ctx.close(); }
  });

  test('沒有離線內容：直接登出，不多問', { skip, timeout: 90000 }, async (t) => {
    const h = await setup(t, { offline: false }); if (!h) return;
    const { page, ctx } = h;
    try {
      let asked = false;
      page.on('dialog', (d) => { asked = true; d.accept(); });
      await clickLogout(page);
      await page.waitForFunction(() => [...document.querySelectorAll('#toastStack *')].some(n => /已登出/.test(n.textContent)), null, { timeout: 10000 });
      assert.equal(asked, false);
      assert.equal((await leftovers(page)).me, null);
    } finally { await ctx.close(); }
  });

  test('伺服器沒收到登出（斷線）：提醒可能仍是登入狀態，不說「已登出」', { skip, timeout: 90000 }, async (t) => {
    const h = await setup(t, { offline: false }); if (!h) return;
    const { page, ctx, errors } = h;
    try {
      await page.route('**/api/auth/logout', (r) => r.abort());
      await clickLogout(page);
      await page.waitForFunction(() => /伺服器沒有收到登出/.test(document.getElementById('toastStack').textContent), null, { timeout: 10000 });
      const shown = await page.evaluate(() => document.getElementById('toastStack').textContent);
      assert.doesNotMatch(shown, /👋 已登出/);
      if (SHOT_DIR) { await page.waitForTimeout(700); await page.screenshot({ path: path.join(SHOT_DIR, 'desk-3-logout-not-received.png') }); }
      assert.deepEqual(errors, []);
    } finally { await ctx.close(); }
  });

  test('儲存空間滿了：加書籤時提醒這台裝置存不下', { skip, timeout: 90000 }, async (t) => {
    const h = await setup(t, { offline: false }); if (!h) return;
    const { page, ctx, errors } = h;
    try {
      await page.evaluate(() => { Storage.prototype.setItem = () => { throw new DOMException('full', 'QuotaExceededError'); }; });
      await page.evaluate(() => document.getElementById('bookmarkBtn').click());
      await page.waitForFunction(() => /存不下/.test(document.getElementById('toastStack').textContent), null, { timeout: 10000 });
      if (SHOT_DIR) { await page.waitForTimeout(700); await page.screenshot({ path: path.join(SHOT_DIR, 'desk-4-storage-full.png') }); }
      assert.deepEqual(errors, []);
    } finally { await ctx.close(); }
  });

  test('手機：書籤抽屜「離線」分頁登出前有內容、登出後清空', { skip, timeout: 90000 }, async (t) => {
    const h = await setup(t, { viewport: { width: 375, height: 812 } }); if (!h) return;
    const { page, ctx } = h;
    const openOffline = async () => {
      await page.click('#userMenuBtn');
      await page.click('#userMenuLibraryBtn');
      await page.click('#libraryTabOffline');
      await page.waitForSelector('#libraryOfflinePane:not([hidden])', { timeout: 5000 });
      await page.waitForTimeout(400);
    };
    const closeDrawer = () => page.evaluate(() => { const s = document.getElementById('libraryScrim'); if (s) s.click(); });
    try {
      await openOffline();
      assert.match(await page.textContent('#libraryOfflinePane'), /如是我聞/);
      assert.equal((await page.textContent('#libraryCountOffline')).trim(), '2');
      if (SHOT_DIR) await page.screenshot({ path: path.join(SHOT_DIR, 'phone375-1-before.png') });
      await closeDrawer(); await page.waitForTimeout(400);
      page.once('dialog', (d) => d.accept());
      await clickLogout(page);
      await page.waitForFunction(() => [...document.querySelectorAll('#toastStack *')].some(n => /已登出/.test(n.textContent)), null, { timeout: 10000 });
      if (SHOT_DIR) await page.screenshot({ path: path.join(SHOT_DIR, 'phone375-2-toast.png') });
      const left = await leftovers(page);
      assert.equal(left.passages, null); assert.equal(left.whole, null); assert.equal(left.cache, false);
      await page.waitForTimeout(1500);
      await openOffline();
      assert.doesNotMatch(await page.textContent('#libraryOfflinePane'), /如是我聞/);
      assert.equal((await page.textContent('#libraryCountOffline')).trim(), '');
      if (SHOT_DIR) await page.screenshot({ path: path.join(SHOT_DIR, 'phone375-3-after.png') });
    } finally { await ctx.close(); }
  });
});
