/**
 * @file tests/helpers/internal-site.js
 * 測內部測試文章用的小站：暫存資料夾、幾個帳號、帶 Cookie 的請求。每個測試檔 require 一次。
 */
'use strict';
const fs = require('fs');
const os = require('os');
const path = require('path');

function make(files) {
  const TMP = fs.mkdtempSync(path.join(os.tmpdir(), 'mdw-inner-'));
  const VAULT = path.join(TMP, 'vault');
  const INNER = path.join(TMP, 'internal');
  fs.mkdirSync(VAULT);
  fs.writeFileSync(path.join(VAULT, 'a.md'), '# a\n');
  const put = (rel, text) => { fs.mkdirSync(path.dirname(path.join(INNER, rel)), { recursive: true }); fs.writeFileSync(path.join(INNER, rel), text); };
  for (const f of Object.keys(files)) put(f, files[f]);
  process.env.CONFIG_PATH = path.join(TMP, 'config.json');
  process.env.INDEX_DIR = path.join(TMP, 'index');
  process.env.PUBLIC_BASE_URL = 'https://reader.example';
  process.env.MAIL_PROVIDER = 'log';
  delete process.env.INTERNAL_DIR;
  fs.writeFileSync(process.env.CONFIG_PATH, JSON.stringify({ admin: { username: 'old', passwordHash: 'x' }, settings: { mdRoot: VAULT, siteName: '測試站' } }));

  const P = rel => `internal:${rel}`;
  const cookies = {}, users = {};
  let srv, base, db;
  const site = {
    TMP, INNER, P, put, cookies, users,
    get base() { return base; },
    get db() { return db; },
    async start() {
      srv = require('../../server.js');
      db = require('../../lib/db.js');
      await new Promise(r => srv.server.listen(0, '127.0.0.1', r));
      base = `http://127.0.0.1:${srv.server.address().port}`;
    },
    async stop() {
      srv.resetTreeWatcher(); srv.resetDictWatcher(); srv.resetConfigWatcher();
      await srv.terminateWorkerPools();
      srv.server.closeAllConnections();
      await new Promise(r => srv.server.close(r));
      db.close();
      fs.rmSync(TMP, { recursive: true, force: true });
    },
    account(name, extra) {
      const u = db.createUser(Object.assign({ email: `${name}@example.org`, emailVerifiedAt: Date.now(), displayName: name }, extra));
      const token = require('crypto').randomBytes(16).toString('hex');
      db.createSession(u.id, token, { ttlMs: 3600e3 });
      cookies[name] = token; users[name] = u;
      return u;
    },
    freeLimits: () => require('../../lib/auth.js').apiRateLimits.clear(),
    async call(who, url, body, method) {
      site.freeLimits();
      const r = await fetch(base + url, { method: method || (body ? 'POST' : 'GET'), headers: { Cookie: `mdw_sid=${cookies[who]}`, 'Content-Type': 'application/json', Origin: base }, body: body && JSON.stringify(body) });
      return { status: r.status, json: await r.json() };
    },
    async open(browser, who, rel, opts) {
      const ctx = await browser.newContext(Object.assign({ viewport: { width: 1280, height: 820 }, serviceWorkers: 'block' }, opts));
      await ctx.addCookies([{ name: 'mdw_sid', value: cookies[who], url: base }]);
      await ctx.addInitScript(() => localStorage.setItem('mdWebview-user-firstchoice', 'full'));
      site.freeLimits();
      const page = await ctx.newPage();
      page.setDefaultTimeout(8000);
      page.errors = [];
      page.on('pageerror', e => { if (!/^SecurityError/.test(String(e))) page.errors.push(String(e)); }); // 沙盒頁與 about:blank 讀不到 localStorage，不是網站的錯
      await page.goto(`${base}/${rel ? require('../../internal-library.js').hashFor(P(rel)) : ''}`);
      return page;
    },
    shot: (page, name) => (process.env.SHOT_DIR ? page.screenshot({ path: path.join(process.env.SHOT_DIR, name) }) : null)
  };
  return site;
}

module.exports = { make };
