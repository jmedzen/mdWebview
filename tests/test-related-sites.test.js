// 相關網站（2026-12-14）：首頁頁尾「相關網站」區塊＋每篇經文卷終最後一行。
// 後台「頁尾與功能開關」設定 settings.relatedSites（一行一站「名稱 | 網址」），預設大覺精舍、玅境法軒、行動聽課。
const { test, describe, before, after } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const os = require('node:os');
const vm = require('node:vm');
const { spawn } = require('node:child_process');
const { DEFAULT_RELATED_SITES, parseRelatedSites, normalizeRelatedSites } = require('../lib/related-sites');

const ROOT_DIR = path.resolve(__dirname, '..');
const read = (f) => fs.readFileSync(path.join(ROOT_DIR, f), 'utf8');

function loadFront() {
  const sandbox = { URL, document: { getElementById: () => null } };
  sandbox.window = sandbox;
  vm.runInNewContext(read('related-sites.js'), sandbox);
  return sandbox.MdwRelatedSites;
}

describe('相關網站：設定解析', () => {
  test('預設三站', () => {
    assert.deepEqual(parseRelatedSites(DEFAULT_RELATED_SITES), [
      { name: '大覺精舍', url: 'https://www.mahabodhi.co' },
      { name: '玅境法軒', url: 'https://ui2.mahabodhi.co' },
      { name: '行動聽課', url: 'https://miuking.mahabodhi.co' }
    ]);
  });
  test('接受「名稱 網址」、全形｜、只寫網域；丟掉非 http(s) 與無名稱的行', () => {
    const text = '甲 ui2.mahabodhi.co\n乙｜https://a.example/b/\n壞 javascript:alert(1)\n丙 | ftp://x.example\nhttps://no-name.example\n\n丁 | http://d.example';
    assert.equal(normalizeRelatedSites(text),
      '甲 | https://ui2.mahabodhi.co\n乙 | https://a.example/b/\n丁 | http://d.example');
  });
  test('最多 8 站', () => {
    const text = Array.from({ length: 12 }, (_, i) => `站${i} | https://s${i}.example`).join('\n');
    assert.equal(parseRelatedSites(text).length, 8);
  });
  test('前端解析與後端一致，連結開新分頁、rel=noopener，名稱會跳脫', () => {
    const F = loadFront();
    const text = DEFAULT_RELATED_SITES + '\n<b>x</b> | https://e.example/?a=1&b=2\n壞 javascript:alert(1)';
    assert.deepEqual(JSON.parse(JSON.stringify(F.parse(text).map(s => ({ name: s.name, url: s.url })))), parseRelatedSites(text));
    const html = F.html(text, 'rf-related');
    assert.match(html, /^<nav class="rf-related" aria-label="相關網站">/);
    assert.equal((html.match(/target="_blank" rel="noopener noreferrer"/g) || []).length, 4);
    assert.match(html, /&lt;b&gt;x&lt;\/b&gt;/);
    assert.match(html, /href="https:\/\/e\.example\/\?a=1&amp;b=2"/);
    assert.doesNotMatch(html, /javascript:/);
    assert.equal(F.html('', 'x'), '');
  });
});

describe('相關網站：接線', () => {
  test('預設值、公開設定白名單、後台存檔整理', () => {
    assert.match(read('lib/config.js'), /relatedSites: require\('\.\/related-sites'\)\.DEFAULT_RELATED_SITES/);
    const server = read('server.js');
    assert.match(server.match(/PUBLIC_STATUS_SETTINGS = Object\.freeze\(\[([\s\S]*?)\]\)/)[1], /'relatedSites'/);
    assert.match(server, /config\.settings\.relatedSites = normalizeRelatedSites\(relatedSites\)/);
    assert.match(read('app.js'), /readerFooterVerse, relatedSites,/);
  });
  test('首頁容器、後台欄位、卷終最後一行', () => {
    const html = read('index.html');
    assert.ok(html.indexOf('id="welcomeRelated"') > html.indexOf('id="welcomeFooter"'));
    assert.match(html, /id="settingsRelatedSites"/);
    const rf = read('reader-footer.js');
    assert.ok(rf.indexOf("MdwRelatedSites.html(appConfig.relatedSites, 'rf-related')") > rf.indexOf('class="rf-acts"'), '相關網站要在動作列之後（最後一行）');
  });
});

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

describe('相關網站：實際畫面', () => {
  const pw = loadPlaywright();
  const skip = !pw ? '未安裝 playwright' : false;
  const SHOT_DIR = process.env.RELATED_SITES_SHOT_DIR || '';
  const servers = [];
  let browser = null;

  async function boot(settings) {
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'mdw-related-'));
    const md = path.join(tmp, 'md', '10-測試');
    fs.mkdirSync(md, { recursive: true });
    fs.writeFileSync(path.join(md, '某經.md'), '# 某經\n\n' + '如是我聞。'.repeat(200) + '\n');
    fs.writeFileSync(path.join(tmp, 'config.json'), JSON.stringify({ settings }));
    const s = await startServer({
      MDW_DEPLOY_TARGET: 'win-app', PORT: '0', HOST: '127.0.0.1',
      MDW_USER_DATA: tmp, CONFIG_PATH: path.join(tmp, 'config.json'), LOG_DIR: path.join(tmp, 'logs'),
      MD_ROOT: path.join(tmp, 'md'), DICTIONARY_PATH: path.join(tmp, 'dicts'), DICTIONARY_ENABLED: 'false',
      MDW_RENDER_POOL_SIZE: '1', MDW_INDEX_POOL_SIZE: '1'
    });
    servers.push({ ...s, tmp });
    return s.port;
  }
  before(async () => {
    if (skip) return;
    try { browser = await pw.chromium.launch(); } catch (_) { browser = null; }
  });
  after(async () => {
    if (browser) await browser.close().catch(() => {});
    for (const s of servers) {
      await stopServer(s.child);
      try { fs.rmSync(s.tmp, { recursive: true, force: true }); } catch (_) {}
    }
  });

  const links = (page, sel) => page.$$eval(`${sel} a`, as => as.map(a => ({ text: a.querySelector('b').textContent, href: a.getAttribute('href'), target: a.target, rel: a.rel, small: getComputedStyle(a.querySelector('small')).display })));

  test('預設：首頁頁尾與卷終最後一行都有三站；手機只顯示名稱', { skip }, async (t) => {
    if (!browser) return t.skip('chromium 無法啟動');
    const port = await boot({ enableVersion: true, version: 'v1' });
    for (const [dev, viewport] of [['desk', { width: 1280, height: 800 }], ['phone375', { width: 375, height: 740 }]]) {
      const ctx = await browser.newContext({ viewport, serviceWorkers: 'block' });
      const page = await ctx.newPage();
      try {
        await page.goto(`http://127.0.0.1:${port}/`);
        await page.waitForSelector('#welcomeRelated:not([hidden]) .related-sites');
        const home = await links(page, '#welcomeRelated');
        assert.deepEqual(home.map(l => l.text), ['大覺精舍', '玅境法軒', '行動聽課']);
        assert.deepEqual(home.map(l => l.href), ['https://www.mahabodhi.co', 'https://ui2.mahabodhi.co', 'https://miuking.mahabodhi.co']);
        for (const l of home) { assert.equal(l.target, '_blank'); assert.match(l.rel, /noopener/); }
        assert.equal(home[0].small === 'none', dev !== 'desk', '桌機顯示網域、手機不顯示');
        if (dev === 'phone375') {
          // 三個名稱排在同一行
          const tops = await page.$$eval('#welcomeRelated li', lis => lis.map(li => Math.round(li.getBoundingClientRect().top)));
          assert.equal(new Set(tops).size, 1, `手機三站要同一行：${tops}`);
        }
        if (SHOT_DIR) {
          await page.evaluate(() => { const c = document.getElementById('content'); c.scrollTop = c.scrollHeight; });
          await page.waitForTimeout(300);
          await page.screenshot({ path: path.join(SHOT_DIR, `home-${dev}.png`) });
        }
        await page.goto(`http://127.0.0.1:${port}/?file=${encodeURIComponent('10-測試/某經.md')}`);
        await page.waitForSelector('#readerFooter:not([hidden]) .rf-related');
        const last = await page.$eval('#readerFooter', el => el.lastElementChild.className);
        assert.equal(last, 'rf-related', '相關網站是卷終頁尾最後一行');
        assert.deepEqual((await links(page, '#readerFooter .rf-related')).map(l => l.text), ['大覺精舍', '玅境法軒', '行動聽課']);
        if (SHOT_DIR) {
          await page.evaluate(() => { const c = document.getElementById('content'); c.scrollTop = c.scrollHeight; });
          await page.waitForTimeout(300);
          await page.screenshot({ path: path.join(SHOT_DIR, `reader-${dev}.png`) });
        }
      } finally { await ctx.close(); }
    }
  });

  test('後台清空：首頁與卷終都不顯示', { skip }, async (t) => {
    if (!browser) return t.skip('chromium 無法啟動');
    const port = await boot({ relatedSites: '' });
    const ctx = await browser.newContext({ viewport: { width: 1280, height: 800 }, serviceWorkers: 'block' });
    const page = await ctx.newPage();
    try {
      await page.goto(`http://127.0.0.1:${port}/?file=${encodeURIComponent('10-測試/某經.md')}`);
      await page.waitForSelector('#readerFooter:not([hidden]) .rf-colophon');
      assert.equal(await page.$('#readerFooter .rf-related'), null);
      assert.equal(await page.$eval('#welcomeRelated', el => el.hidden), true);
    } finally { await ctx.close(); }
  });
});
