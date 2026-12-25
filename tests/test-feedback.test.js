/**
 * 意見回饋（2026-12-20 使用者要求：右上角使用者選單加「建議與 bug 回報」，只有註冊使用者能用）。
 *   - lib/feedback.js：檢查內容、頻率限制、後台清單／標記已處理／刪除
 *   - 伺服器：沒登入 401、登入 200、一般使用者進不了後台、跨站 403
 *   - 前端：選單項目、登入後直接打開表單、表單送出、後台「讀者回饋」頁
 */
const { test, describe, before, after } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawn, execFileSync } = require('node:child_process');

const ROOT_DIR = path.resolve(__dirname, '..');
const read = (f) => fs.readFileSync(path.join(ROOT_DIR, f), 'utf8');
const feedback = require('../lib/feedback.js');
const FeedbackUi = require('../feedback-ui.js');
const AdminFeedback = require('../admin-feedback.js');

describe('lib/feedback.js validate', () => {
  test('類型只收 idea／bug', () => {
    assert.equal(feedback.validate({ kind: 'spam', message: '好好好好好' }).code, 'BAD_KIND');
    assert.equal(feedback.validate(null).code, 'BAD_JSON');
    assert.equal(feedback.validate([]).code, 'BAD_JSON');
  });
  test('內文 5–2000 字（中文一字算一個），去掉控制字元', () => {
    assert.equal(feedback.validate({ kind: 'idea', message: '太短了' }).code, 'TOO_SHORT');
    assert.equal(feedback.validate({ kind: 'idea', message: '經'.repeat(2001) }).code, 'TOO_LONG');
    const ok = feedback.validate({ kind: 'bug', message: '  經'.concat('\u0007文\r\n第二行很好  ') });
    assert.equal(ok.value.message, '經文\n第二行很好');
    assert.equal(feedback.validate({ kind: 'idea', message: '經'.repeat(2000) }).value.message.length, 2000);
  });
  test('頁面只留站內路徑；版本、瀏覽器限長', () => {
    assert.equal(feedback.cleanPage('https://evil.example/?file=a.md#L3'), '/?file=a.md#L3');
    assert.equal(feedback.cleanPage('javascript:alert(1)'), '');
    assert.equal(feedback.cleanPage('//evil.example/x'), '');
    assert.equal(feedback.cleanPage('/' + 'a'.repeat(900)).length, 500);
    const v = feedback.validate({ kind: 'idea', message: '加一個夜間模式', version: 'h-1234"<x>', page: '/?file=a.md' }, { ua: 'U'.repeat(900) });
    assert.equal(v.value.version, 'h-1234x');
    assert.equal(v.value.ua.length, 300);
    assert.equal(v.value.page, '/?file=a.md');
  });
});

describe('lib/feedback.js 資料庫', () => {
  const db = require('../lib/db.js');
  let u1; let u2; let admin;
  before(() => {
    db.open({ path: ':memory:', backupDir: null, force: true });
    u1 = db.createUser({ email: 'fb1@example.org', emailVerifiedAt: Date.now(), displayName: '甲' });
    u2 = db.createUser({ email: 'fb2@example.org', emailVerifiedAt: Date.now(), displayName: '乙' });
    admin = db.createUser({ email: 'fbadmin@example.org', emailVerifiedAt: Date.now(), displayName: '站長', role: 'admin' });
  });
  after(() => db.close());
  const v = (kind, message) => feedback.validate({ kind, message, page: '/?file=a.md' }).value;

  test('每位使用者每小時 5 則，其他人不受影響；過了一小時可以再送', () => {
    const t0 = Date.now();
    for (let i = 0; i < 5; i++) {
      assert.equal(feedback.retryAfter(u1.id, t0 + i), 0);
      feedback.insert(u1.id, v('idea', `第 ${i} 則建議內容`), t0 + i);
    }
    const wait = feedback.retryAfter(u1.id, t0 + 10);
    assert.ok(wait > 3500 && wait <= 3600, `要等約一小時，實際 ${wait}`);
    assert.equal(feedback.retryAfter(u2.id, t0 + 10), 0);
    assert.equal(feedback.retryAfter(u1.id, t0 + 3600 * 1000 + 10), 0);
  });

  test('清單、標記已處理、刪除', () => {
    const id = feedback.insert(u2.id, v('bug', '下一篇按鈕沒反應'));
    let l = feedback.list({ status: 'open' });
    assert.equal(l.counts.open, 6);
    assert.equal(l.counts.openBugs, 1);
    const it = l.items.find(x => x.id === id);
    assert.equal(it.kind, 'bug');
    assert.equal(it.user.name, '乙');
    assert.equal(it.user.email, 'fb2@example.org');
    assert.ok(feedback.setHandled(id, true, admin.id));
    l = feedback.list({ status: 'handled' });
    assert.equal(l.items.length, 1);
    assert.equal(l.items[0].handledBy, '站長');
    assert.equal(l.counts.openBugs, 0);
    assert.ok(feedback.setHandled(id, false, admin.id));
    assert.equal(feedback.list({ status: 'handled' }).items.length, 0);
    assert.ok(feedback.remove(id));
    assert.equal(feedback.remove(id), false);
    assert.equal(feedback.list({ status: 'all' }).counts.total, 5);
  });

  test('匯出個人資料含回饋；帳號刪除時一併刪除', () => {
    assert.equal(feedback.exportFor(u1.id).length, 5);
    db.deleteUser(u1.id);
    assert.equal(feedback.list({ status: 'all' }).counts.total, 0);
  });
});

describe('前端純函式', () => {
  test('頁面路徑不送網域、登入 token、後台雜湊', () => {
    assert.equal(FeedbackUi.currentPagePath({ pathname: '/', search: '?file=a.md&token=abc', hash: '#L3' }), '/?file=a.md#L3');
    assert.equal(FeedbackUi.currentPagePath({ pathname: '/', search: '', hash: '#admin/users' }), '/');
    assert.equal(FeedbackUi.charCount(' 經文 '), 2);
  });
  test('後台燈號：有未處理就黃燈', () => {
    assert.equal(AdminFeedback.lightFor(null).level, 'warn');
    assert.deepEqual(AdminFeedback.lightFor({ counts: { open: 0, total: 0 } }), { level: 'ok', text: '還沒有讀者回饋' });
    assert.equal(AdminFeedback.lightFor({ counts: { open: 2, openBugs: 1, total: 3 } }).text, '2 則未處理（問題回報 1）');
    assert.equal(AdminFeedback.shortUa('Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) Version/18.0 Mobile Safari/604.1'), 'Safari · iPhone');
  });
});

describe('結構', () => {
  const html = read('index.html');
  test('「我的帳號」「意見回饋」是偏好設定的分頁，選單裡沒有獨立項目；分頁鈕預設隱藏', () => {
    const menu = html.slice(html.indexOf('id="userMenuPanel"'), html.indexOf('</header>'));
    assert.doesNotMatch(menu, /<span>(我的帳號|意見回饋)<\/span>/);
    assert.match(menu, /id="userMenuSettingsSub"/);
    for (const t of ['account', 'feedback']) {
      assert.match(html, new RegExp(`data-tab="${t}" id="settingsTab-${t}" role="tab" aria-controls="pane-${t}" hidden>`));
      assert.match(html, new RegExp(`id="pane-${t}" role="tabpanel" aria-labelledby="settingsTab-${t}"`));
    }
    assert.doesNotMatch(html, /accountSettingsOverlay/);
  });
  test('account-ui：有帳號功能才顯示分頁，沒登入時分頁裡是登入鈕；登入後 afterLogin feedback 回到分頁', () => {
    const src = read('account-ui.js');
    assert.match(src, /\['settingsTab-account', 'settingsTab-feedback'\]\) if \(\$\(id\)\) \$\(id\)\.hidden = !showAccountTabs;/);
    assert.match(src, /authUi\.afterLogin === 'feedback'[\s\S]{0,120}mdw:open-feedback/);
  });
  test('後台：導覽「讀者回饋」、admin-feedback.js 在 ADMIN_SCRIPTS、帳號路由登記', () => {
    assert.match(html, /data-page="feedback" data-pane="feedback"/);
    assert.match(html, /id="adminPaneFeedback"/);
    assert.match(read('app.js'), /const ADMIN_SCRIPTS = \[[\s\S]*?'admin-feedback\.js'[\s\S]*?\];/);
    assert.doesNotMatch(html, /src="admin-feedback\.js/);
    const acc = read('lib/accounts.js');
    assert.match(acc, /'\/api\/admin\/feedback'\n\];/);
    assert.match(acc, /pathname === '\/api\/me\/feedback' && method === 'POST'/);
  });
});

// ── 伺服器與瀏覽器 ────────────────────────────────────────────
function loadPlaywright() { try { return require('playwright'); } catch (_) { return null; } }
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

describe('伺服器與瀏覽器：意見回饋', () => {
  let child = null; let port = 0; let tmp = '';
  const base = () => `http://127.0.0.1:${port}`;
  const FILE = '經/測試經.md';

  before(async () => {
    tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'mdw-feedback-'));
    const md = path.join(tmp, 'md');
    fs.mkdirSync(path.join(md, '經'), { recursive: true });
    fs.writeFileSync(path.join(md, FILE), '# 測試經\n\n如是我聞：一時，佛在舍衛國。\n');
    fs.writeFileSync(path.join(tmp, 'config.json'), JSON.stringify({ admin: { username: 'ci-admin', passwordHash: '0'.repeat(64), salt: 'ci-test-salt' }, settings: { siteName: 'mdWebview CI' } }));
    const env = {
      MDW_DEPLOY_TARGET: 'docker', PORT: '0', HOST: '127.0.0.1', SCRYPT_LN: '10',
      MDW_USER_DATA: tmp, CONFIG_PATH: path.join(tmp, 'config.json'), USERS_DB_PATH: path.join(tmp, 'users.db'),
      LOG_DIR: path.join(tmp, 'logs'), MD_ROOT: md, DICTIONARY_PATH: path.join(tmp, 'dicts'), DICTIONARY_ENABLED: 'false',
      MAIL_PROVIDER: 'log', TTS_FFMPEG: 'off', TTS_EDGE_TTS: 'off', MDW_RENDER_POOL_SIZE: '1', MDW_INDEX_POOL_SIZE: '1'
    };
    execFileSync(process.execPath, ['-e', `
      const db = require('./lib/db.js'); db.open(); const pw = require('./lib/password.js');
      Promise.all([pw.hashPassword('reader-pass-1'), pw.hashPassword('reader-pass-2'), pw.hashPassword('admin-pass-12')]).then(([a, b, c]) => {
        db.createUser({ email: 'reader@example.org', emailVerifiedAt: Date.now(), displayName: '讀者', passwordHash: a });
        db.createUser({ email: 'reader2@example.org', emailVerifiedAt: Date.now(), displayName: '讀者二', passwordHash: b });
        db.createUser({ email: 'admin@example.org', emailVerifiedAt: Date.now(), displayName: '站長', passwordHash: c, role: 'admin' });
        process.exit(0);
      });
    `], { cwd: ROOT_DIR, env: { ...process.env, ...env } });
    ({ child, port } = await startServer({ ...env, PUBLIC_BASE_URL: 'http://127.0.0.1' }));
  });
  after(async () => {
    await stopServer(child);
    if (tmp) { try { fs.rmSync(tmp, { recursive: true, force: true }); } catch (_) {} }
  });

  const jsonHeaders = (extra = {}) => ({ 'Content-Type': 'application/json', Origin: base(), ...extra });
  async function login(email, password) {
    const r = await fetch(`${base()}/api/auth/login`, { method: 'POST', headers: jsonHeaders(), body: JSON.stringify({ identifier: email, password }) });
    assert.equal(r.status, 200, `login ${email}`);
    return (r.headers.getSetCookie ? r.headers.getSetCookie() : [r.headers.get('set-cookie')]).map(c => c.split(';')[0]).join('; ');
  }
  const send = (cookie, body, headers = {}) => fetch(`${base()}/api/me/feedback`, { method: 'POST', headers: jsonHeaders({ Cookie: cookie || '', ...headers }), body: JSON.stringify(body) });

  test('API：沒登入 401、跨站 403、內容不對 400、登入 200；一般使用者看不到後台清單；第 6 則 429', async () => {
    assert.equal((await send('', { kind: 'idea', message: '加一個夜間模式' })).status, 401);
    const cookie = await login('reader2@example.org', 'reader-pass-2');
    assert.equal((await send(cookie, { kind: 'idea', message: '加一個夜間模式' }, { Origin: 'https://evil.example' })).status, 403);
    const bad = await send(cookie, { kind: 'idea', message: '短' });
    assert.equal(bad.status, 400);
    assert.equal((await bad.json()).code, 'TOO_SHORT');
    const ok = await send(cookie, { kind: 'idea', message: '加一個夜間模式', page: '/?file=a.md', version: 'h-1' });
    assert.equal(ok.status, 200);
    assert.ok((await ok.json()).id > 0);
    assert.equal((await fetch(`${base()}/api/admin/feedback`, { headers: { Cookie: cookie } })).status, 401);
    for (let i = 0; i < 4; i++) assert.equal((await send(cookie, { kind: 'bug', message: `第 ${i} 個問題回報` })).status, 200);
    const limited = await send(cookie, { kind: 'bug', message: '第六個問題回報' });
    assert.equal(limited.status, 429);
    assert.ok(Number(limited.headers.get('retry-after')) > 0);

    const adminCookie = await login('admin@example.org', 'admin-pass-12');
    const l = await (await fetch(`${base()}/api/admin/feedback?status=open`, { headers: { Cookie: adminCookie } })).json();
    assert.equal(l.counts.open, 5);
    const first = l.items.find(x => x.message === '加一個夜間模式');
    assert.equal(first.page, '/?file=a.md');
    assert.equal(first.user.email, 'reader2@example.org');
    assert.match(first.ua, /node|undici/i);
    // 清掉，後面的瀏覽器測試從乾淨的清單開始
    for (const it of l.items) {
      const r = await fetch(`${base()}/api/admin/feedback/${it.id}`, { method: 'DELETE', headers: { Cookie: adminCookie, Origin: base() } });
      assert.equal(r.status, 200);
    }
  });

  test('瀏覽器：沒登入按選單 → 登入卡片 → 登入後直接打開表單 → 送出 → 後台看得到並標記已處理', async (t) => {
    const pw = loadPlaywright();
    if (!pw) { t.skip('未安裝 playwright'); return; }
    let browser;
    try { browser = await pw.chromium.launch(); } catch (_) { t.skip('無法啟動 Chromium'); return; }
    try {
      const ctx = await browser.newContext({ viewport: { width: 375, height: 812 }, serviceWorkers: 'block' });
      const page = await ctx.newPage();
      await page.goto(`${base()}/?file=${encodeURIComponent(FILE)}`, { waitUntil: 'networkidle' });
      await page.click('#userMenuBtn');
      await page.click('#userMenuSettingsBtn');
      await page.click('#settingsTab-feedback');
      assert.equal(await page.locator('#feedbackForm').count(), 0, '沒登入不畫表單');
      // 兩個新分頁在 375 寬都整顆看得到、不橫捲
      const nav = await page.evaluate(() => { const n = document.getElementById('userSettingsTabsNav'); return [n.scrollWidth, n.clientWidth]; });
      assert.ok(nav[0] <= nav[1] + 1, `分頁列橫捲：${nav}`);
      await page.click('#feedbackPaneLoginBtn');
      await page.waitForSelector('#accountAuthOverlay', { state: 'visible' });
      assert.match(await page.locator('#accountAuthDesc').innerText(), /意見回饋需要登入/);
      await page.fill('#accountEmail', 'reader@example.org');
      await page.click('#accountAuthSubmit');
      await page.locator('#accountPassword').waitFor({ state: 'visible' });
      await page.fill('#accountPassword', 'reader-pass-1');
      await page.click('#accountAuthSubmit');
      await page.waitForSelector('#pane-feedback #feedbackForm', { state: 'visible', timeout: 10000 });
      await page.waitForFunction(() => document.activeElement && document.activeElement.id === 'feedbackMessage', null, { timeout: 3000 });
      assert.match(await page.locator('#feedbackPagePreview').innerText(), /測試經/);
      // 底部「完成」收起，免得寫完按到它以為已經送出
      assert.ok(!(await page.locator('#userSettingsDoneBtn').isVisible()));
      // 太短：顯示錯誤、不送
      await page.fill('#feedbackMessage', '短');
      await page.click('#feedbackSubmit');
      assert.match(await page.locator('#feedbackError').innerText(), /至少/);
      // 選「問題回報」（鍵盤右鍵切換）
      await page.focus('[data-fb-kind="idea"]');
      await page.keyboard.press('ArrowRight');
      assert.equal(await page.getAttribute('[data-fb-kind="bug"]', 'aria-checked'), 'true');
      await page.fill('#feedbackMessage', '手機上點下一篇要按兩次');
      const resp = page.waitForResponse(r => r.url().endsWith('/api/me/feedback'));
      await page.click('#feedbackSubmit');
      assert.equal((await resp).status(), 200);
      await page.waitForSelector('#userSettingsOverlay', { state: 'hidden' });
      // 我的帳號分頁：資料與裝置清單；重新驗證疊在上面時 Esc 只關它
      await page.click('#userMenuBtn');
      await page.click('#userMenuSettingsBtn');
      await page.click('#settingsTab-account');
      await page.waitForSelector('#accountSessionList .account-badge');
      assert.match(await page.locator('#accountMeEmail').innerText(), /reader@example\.org/);
      await page.evaluate(() => { document.getElementById('reauthOverlay').style.display = 'flex'; });
      await page.keyboard.press('Escape');
      await page.waitForSelector('#reauthOverlay', { state: 'hidden' });
      assert.ok(await page.locator('#pane-account').isVisible(), '底下的偏好設定還開著');
      await page.keyboard.press('Escape');
      await page.waitForSelector('#userSettingsOverlay', { state: 'hidden' });
      // 再打開仍停在同一頁；登出後視窗收起，分頁變成登入鈕
      await page.click('#userMenuBtn');
      await page.click('#userMenuSettingsBtn');
      await page.click('#accountLogoutBtn');
      await page.waitForSelector('#userSettingsOverlay', { state: 'hidden' });
      await page.click('#userMenuBtn');
      await page.click('#userMenuSettingsBtn');
      await page.waitForSelector('#accountPaneLoginBtn', { state: 'visible' });
      assert.ok(!(await page.locator('#accountPaneUser').isVisible()));
      await ctx.close();

      const actx = await browser.newContext({ viewport: { width: 1280, height: 860 }, serviceWorkers: 'block' });
      const ap = await actx.newPage();
      await ap.goto(`${base()}/`, { waitUntil: 'networkidle' });
      const st = await ap.evaluate(async () => (await fetch('/api/auth/login', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ identifier: 'admin@example.org', password: 'admin-pass-12' }) })).status);
      assert.equal(st, 200);
      // 同一頁只改 #hash 不會重新開機：另開一頁直接進後台
      await ap.close();
      const ap2 = await actx.newPage();
      await ap2.goto(`${base()}/#admin/feedback`, { waitUntil: 'networkidle' });
      await ap2.waitForSelector('#adminFeedbackList .admin-fb-item', { timeout: 15000 });
      const text = await ap2.locator('#adminFeedbackList').innerText();
      assert.match(text, /問題回報/);
      assert.match(text, /手機上點下一篇要按兩次/);
      assert.match(text, /reader@example\.org/);
      await ap2.waitForTimeout(1100); // 後台剛打開時請求很多，避開每秒 30 次的 API 限速
      await ap2.click('#adminFeedbackList [data-fb-act="handle"]');
      await ap2.waitForSelector('#adminFeedbackList .admin-errors-empty');
      assert.match(await ap2.locator('#adminFeedbackList').innerText(), /沒有未處理的回饋/);
      await ap2.click('#adminFeedbackCats [data-status="handled"]');
      await ap2.waitForSelector('#adminFeedbackList .admin-fb-item.is-handled');
      assert.match(await ap2.locator('#adminFeedbackList').innerText(), /已處理（站長）/);
      await actx.close();
    } finally {
      await browser.close();
    }
  });
});
