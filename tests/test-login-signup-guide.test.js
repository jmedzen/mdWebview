/**
 * @file tests/test-login-signup-guide.test.js
 *
 * 沒註冊就想登入的人，要被帶去註冊：
 *   - 帳密登入回「帳號或密碼錯誤」：伺服器刻意不說是哪個錯（防止有人拿登入框試出誰有帳號），
 *     前端在錯誤下方多一個說明框：「第一次來嗎？要先註冊…」＋「註冊新帳號」按鈕，
 *     按下去切到註冊、帶著剛填的 Email 與密碼。暫停註冊時不給註冊按鈕。
 *   - Google 等第三方：開放註冊時本來就會自動建帳號，現在會說「已用 Google 註冊新帳號」；
 *     邀請制／暫停註冊時回來的網址帶 provider，前端打開註冊卡片（或登入卡片）說明原因，
 *     註冊卡片上的第三方按鈕變成「使用 Google 註冊」並帶上邀請碼。
 *
 * 靜態檢查一定跑；真瀏覽器（Playwright）只在本機裝得起來時跑，否則略過。
 */

const { test, describe, before, after } = require('node:test');
const assert = require('node:assert/strict');
const { spawn } = require('node:child_process');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const net = require('node:net');

const ROOT_DIR = path.resolve(__dirname, '..');
const APP_JS = fs.readFileSync(path.join(ROOT_DIR, 'app.js'), 'utf8');
const CSS = fs.readFileSync(path.join(ROOT_DIR, 'style.css'), 'utf8');
const HTML = fs.readFileSync(path.join(ROOT_DIR, 'index.html'), 'utf8');

describe('註冊引導：靜態檢查', () => {
  test('登入卡片有「還沒有帳號嗎？」說明框與兩個按鈕', () => {
    assert.match(HTML, /id="accountNoAccount" class="account-noaccount" hidden/);
    assert.match(HTML, /id="accountNoAccountRegister">註冊新帳號</);
    assert.match(HTML, /id="accountNoAccountForgot">忘記密碼？</);
    assert.match(CSS, /\.account-noaccount\[hidden\]\s*\{\s*display:\s*none/);
  });

  test('第三方回來的 provider／created 參數會從網址清掉', () => {
    assert.match(APP_JS, /ACCOUNT_URL_PARAMS = \[[^\]]*'provider'[^\]]*'created'/);
  });

  test('切換卡片時收起說明框，避免帶到別的畫面', () => {
    assert.match(APP_JS, /view === 'register'\);\n\s*showNoAccountHint\(null\);/);
  });
});

function loadPlaywright() {
  try { return require('playwright'); } catch (_) { return null; }
}

function freePort() {
  return new Promise((resolve, reject) => {
    const s = net.createServer();
    s.listen(0, '127.0.0.1', () => { const p = s.address().port; s.close(() => resolve(p)); });
    s.on('error', reject);
  });
}

function startServer(env, { timeoutMs = 60000 } = {}) {
  return new Promise((resolve, reject) => {
    const child = spawn(process.execPath, ['server.js'], {
      cwd: ROOT_DIR,
      env: { ...process.env, ...env },
      stdio: ['ignore', 'pipe', 'pipe']
    });
    let out = '';
    const timer = setTimeout(() => {
      child.kill('SIGKILL');
      reject(new Error(`server did not become ready in time. Output:\n${out}`));
    }, timeoutMs);
    const onData = (chunk) => {
      out += chunk.toString();
      if (/MDWEBVIEW_READY port=(\d+)/.test(out)) { clearTimeout(timer); resolve({ child }); }
    };
    child.stdout.on('data', onData);
    child.stderr.on('data', onData);
    child.once('error', (err) => { clearTimeout(timer); reject(err); });
    child.once('exit', (code) => { clearTimeout(timer); reject(new Error(`server exited early with code ${code}. Output:\n${out}`)); });
  });
}

function stopServer(child) {
  return new Promise((resolve) => {
    if (!child || child.exitCode !== null) return resolve();
    child.once('exit', () => resolve());
    child.kill('SIGTERM');
    setTimeout(() => { if (child.exitCode === null) child.kill('SIGKILL'); resolve(); }, 8000).unref();
  });
}

describe('註冊引導：瀏覽器實測', () => {
  const pw = loadPlaywright();
  const skip = !pw ? '未安裝 playwright' : false;
  let child = null;
  let port = 0;
  let userData = '';
  let browser = null;
  let regMode = 'open';

  before(async () => {
    if (skip) return;
    try { browser = await pw.chromium.launch(); } catch (_) { browser = null; return; }
    userData = fs.mkdtempSync(path.join(os.tmpdir(), 'mdw-signup-guide-'));
    const mdRoot = path.join(userData, 'md');
    fs.mkdirSync(mdRoot);
    fs.writeFileSync(path.join(mdRoot, 'a.md'), '# 測試\n\n內文。\n');
    // 已設定好的站（有管理員），首次設定視窗才不會擋住畫面
    fs.writeFileSync(path.join(userData, 'config.json'), JSON.stringify({
      admin: { username: 'ci-admin', passwordHash: '0'.repeat(64), salt: 'ci-test-salt' },
      settings: { siteName: 'mdWebview CI' }
    }));
    port = await freePort();
    const started = await startServer({
      MDW_DEPLOY_TARGET: 'docker',
      PORT: String(port),
      HOST: '127.0.0.1',
      MDW_USER_DATA: userData,
      CONFIG_PATH: path.join(userData, 'config.json'),
      USERS_DB_PATH: path.join(userData, 'users.db'),
      LOG_DIR: path.join(userData, 'logs'),
      MD_ROOT: mdRoot,
      DICTIONARY_PATH: path.join(userData, 'dicts'),
      DICTIONARY_ENABLED: 'false',
      PUBLIC_BASE_URL: `http://127.0.0.1:${port}`,
      GOOGLE_CLIENT_ID: 'g-client',
      GOOGLE_CLIENT_SECRET: 'g-secret',
      MAIL_PROVIDER: 'log',
      MDW_RENDER_POOL_SIZE: '1',
      MDW_INDEX_POOL_SIZE: '1'
    });
    child = started.child;
  });

  after(async () => {
    if (browser) await browser.close().catch(() => {});
    await stopServer(child);
    if (userData) { try { fs.rmSync(userData, { recursive: true, force: true }); } catch (_) {} }
  });

  async function open(t, pathAndQuery = '/', ctxOpts = {}) {
    if (!browser) { t.skip('無法啟動 Chromium'); return null; }
    const ctx = await browser.newContext({ viewport: { width: 1280, height: 800 }, serviceWorkers: 'block', ...ctxOpts });
    // 註冊模式由測試決定：改寫 /api/auth/config 的 registrationMode（伺服器端行為另有 HTTP 測試）
    await ctx.route('**/api/auth/config', async (route) => {
      const res = await route.fetch();
      const data = await res.json();
      data.registrationMode = regMode;
      await route.fulfill({ response: res, json: data });
    });
    const page = await ctx.newPage();
    await page.goto(`http://127.0.0.1:${port}${pathAndQuery}`, { waitUntil: 'networkidle' });
    return { ctx, page };
  }

  async function openLogin(page) {
    await page.click('#userMenuBtn');
    await page.click('#userMenuLoginBtn');
    await page.waitForSelector('#accountAuthOverlay', { state: 'visible' });
  }

  /** 只填 Email 按「繼續」。 */
  async function emailStep(page, identifier) {
    await openLogin(page);
    assert.equal(await page.textContent('#accountAuthSubmit'), '繼續');
    assert.equal(await page.isVisible('#accountPassword'), true, '密碼欄仍在頁面上（只是收起）讓瀏覽器自動填入');
    assert.ok(await page.$eval('#accountPassword', el => el.closest('.form-group').classList.contains('is-collapsed')));
    await page.fill('#accountEmail', identifier);
    await page.click('#accountAuthSubmit');
  }

  test('只填 Email、本站沒有：直接切到註冊，Email 帶過去，游標在密碼', { skip }, async (t) => {
    regMode = 'open';
    const h = await open(t); if (!h) return;
    try {
      await emailStep(h.page, 'newcomer@example.org');
      await h.page.waitForSelector('#accountAuthOverlay .account-card[data-view="register"]', { timeout: 5000 });
      assert.match(await h.page.textContent('#accountAuthSuccess'), /這個 Email 還沒註冊，已為你切到註冊/);
      assert.equal(await h.page.inputValue('#accountEmail'), 'newcomer@example.org');
      await h.page.waitForFunction(() => document.activeElement && document.activeElement.id === 'accountPassword', null, { timeout: 2000 });
      assert.equal(await h.page.$eval('#accountPassword', el => el.closest('.form-group').classList.contains('is-collapsed')), false);
      assert.match(await h.page.textContent('#accountProviders'), /使用 Google 註冊/);
    } finally { await h.ctx.close(); }
  });

  test('瀏覽器自動填好 Email 與密碼直接送出：本站沒有就切到註冊，密碼也帶過去', { skip }, async (t) => {
    regMode = 'open';
    const h = await open(t); if (!h) return;
    try {
      await openLogin(h.page);
      await h.page.fill('#accountEmail', 'autofill@example.org');
      await h.page.fill('#accountPassword', 'autofill-pass-1');
      await h.page.click('#accountAuthSubmit');
      await h.page.waitForSelector('#accountAuthOverlay .account-card[data-view="register"]', { timeout: 5000 });
      assert.equal(await h.page.inputValue('#accountPassword'), 'autofill-pass-1');
    } finally { await h.ctx.close(); }
  });

  test('只填 Gmail、本站沒有：直接帶去 Google，並預選這個帳號', { skip }, async (t) => {
    regMode = 'open';
    const h = await open(t); if (!h) return;
    try {
      await h.ctx.route('**/api/auth/google?**', route => route.fulfill({ status: 204, body: '' }));
      const [req] = await Promise.all([
        h.page.waitForRequest(r => r.url().includes('/api/auth/google?'), { timeout: 6000 }),
        (async () => {
          await emailStep(h.page, 'Newbie@gmail.com');
          await h.page.waitForSelector('#accountAuthSuccess', { state: 'visible' });
          assert.match(await h.page.textContent('#accountAuthSuccess'), /這個 Gmail 還沒有在本站註冊，正在帶你用 Google 註冊/);
        })()
      ]);
      const u = new URL(req.url());
      assert.deepEqual([u.searchParams.get('mode'), u.searchParams.get('hint')], ['login', 'newbie@gmail.com']);
    } finally { await h.ctx.close(); }
  });

  test('有這個帳號：才出現密碼欄、按鈕變「登入」；密碼錯只說密碼不對；改 Email 回到第一步', { skip }, async (t) => {
    regMode = 'open';
    const h = await open(t); if (!h) return;
    try {
      await emailStep(h.page, 'ci-admin');
      await h.page.waitForFunction(() => document.getElementById('accountAuthSubmit').textContent === '登入', null, { timeout: 5000 });
      assert.equal(await h.page.$eval('#accountPassword', el => el.closest('.form-group').classList.contains('is-collapsed')), false);
      await h.page.waitForFunction(() => document.activeElement && document.activeElement.id === 'accountPassword', null, { timeout: 2000 });
      await h.page.fill('#accountPassword', 'wrong-pass');
      await h.page.click('#accountAuthSubmit');
      await h.page.waitForSelector('#accountAuthError', { state: 'visible' });
      assert.match(await h.page.textContent('#accountAuthError'), /密碼不對/);
      assert.equal(await h.page.getAttribute('#accountAuthOverlay .account-card', 'data-view'), 'login');
      await h.page.fill('#accountEmail', 'ci-admin2');
      assert.equal(await h.page.textContent('#accountAuthSubmit'), '繼續');
    } finally { await h.ctx.close(); }
  });

  test('帳號名稱找不到：說找不到，請改填 Email', { skip }, async (t) => {
    regMode = 'open';
    const h = await open(t); if (!h) return;
    try {
      await emailStep(h.page, 'someone');
      await h.page.waitForSelector('#accountAuthError', { state: 'visible' });
      assert.match(await h.page.textContent('#accountAuthError'), /找不到這個帳號名稱/);
      assert.equal(await h.page.textContent('#accountAuthSubmit'), '繼續');
    } finally { await h.ctx.close(); }
  });

  test('Google 帳號未註冊（邀請制）：打開註冊卡片說明，沒填邀請碼不讓按「使用 Google 註冊」', { skip }, async (t) => {
    regMode = 'invite';
    const h = await open(t, '/?auth=oauth&status=error&mode=login&code=INVITE_REQUIRED&provider=google'); if (!h) return;
    try {
      await h.page.waitForSelector('#accountAuthOverlay', { state: 'visible' });
      assert.equal(await h.page.getAttribute('#accountAuthOverlay .account-card', 'data-view'), 'register');
      assert.match(await h.page.textContent('#accountAuthError'), /這個 Google 帳號還沒有註冊.*邀請制/);
      assert.equal(new URL(h.page.url()).search, '', '網址上的 auth 參數已清掉');
      const btn = h.page.locator('#accountProviders a', { hasText: '使用 Google 註冊' });
      await btn.click();
      assert.equal(new URL(h.page.url()).pathname, '/', '沒填邀請碼不離開本站');
      assert.match(await h.page.textContent('#accountInviteCode-err'), /請先填入邀請碼/);
      await h.page.fill('#accountInviteCode', 'ABC123');
      const [req] = await Promise.all([
        h.page.waitForRequest(r => r.url().includes('/api/auth/google?'), { timeout: 5000 }),
        btn.click()
      ]);
      const u = new URL(req.url());
      assert.equal(u.searchParams.get('invite'), 'ABC123');
      assert.equal(u.searchParams.get('mode'), 'login');
    } finally { await h.ctx.close(); regMode = 'open'; }
  });

  test('Google 帳號未註冊（暫停註冊）：打開登入卡片說明原因，不給註冊按鈕', { skip }, async (t) => {
    regMode = 'closed';
    const h = await open(t, '/?auth=oauth&status=error&mode=login&code=REGISTRATION_CLOSED&provider=google'); if (!h) return;
    try {
      await h.page.waitForSelector('#accountNoAccount', { state: 'visible' });
      assert.equal(await h.page.getAttribute('#accountAuthOverlay .account-card', 'data-view'), 'login');
      assert.match(await h.page.textContent('#accountNoAccountText'), /這個 Google 帳號還沒有在本站註冊.*暫停開放註冊/);
      assert.equal(await h.page.isVisible('#accountNoAccountRegister'), false);
    } finally { await h.ctx.close(); regMode = 'open'; }
  });
});
