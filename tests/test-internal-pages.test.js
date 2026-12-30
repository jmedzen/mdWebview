/**
 * @file tests/test-internal-pages.test.js
 * 內部測試文章裡的互動網頁（.page.html，2026-12-30）：誰讀得到、隔離沒有放寬、公開 API 不洩漏、
 * 全文搜尋、共用註解、頁面之間的連結；檔名不留在日誌與裝置上。
 */
'use strict';
const fs = require('fs');
const os = require('os');
const path = require('path');
const http = require('http');

const TMP = fs.mkdtempSync(path.join(os.tmpdir(), 'mdw-internal-pages-'));
const VAULT = path.join(TMP, 'vault');
const INNER = path.join(TMP, 'internal');
const SECRET = '內頁獨門暗語';
const html = (title, body, script = '') => `<!DOCTYPE html><html><head><meta charset="utf-8"><title>${title}</title><style>body{margin:0;font:18px/1.9 serif}main{padding:16px}</style></head><body><main><h1>${title}</h1>${body}</main><script>${script}</script></body></html>`;
fs.mkdirSync(path.join(VAULT, '經'), { recursive: true });
fs.mkdirSync(path.join(INNER, '對照'), { recursive: true });
fs.writeFileSync(path.join(VAULT, '經', '公開經.md'), '# 公開經\n\n如是我聞。\n');
fs.writeFileSync(path.join(VAULT, '經', '公開頁.page.html'), html('公開頁', '<p>公開。</p>'));
const filler = Array.from({ length: 40 }, (_, i) => `<p>第${i}段的隔開文字。</p>`).join('\n');
fs.writeFileSync(path.join(INNER, '對照', '三譯.page.html'), html('三譯對照', `
  <p>${SECRET}在<b>這裡</b>。</p><button id="b">選</button>
  <p><a id="rel" href="說明.md">說明</a> <a id="top" href="../首頁.page.html">首頁</a> <a id="pub" href="/?file=${encodeURIComponent('經/公開經.md')}">公開經</a></p>
  ${filler}<h2>末分</h2><p>前面的字，凡所有相皆是虛妄，後面的字。</p>`,
  `document.getElementById('b').onclick=function(){localStorage.setItem('pick','甲');this.textContent=localStorage.getItem('pick')};
   if(localStorage.getItem('pick'))document.getElementById('b').textContent=localStorage.getItem('pick');
   var got=[];addEventListener('message',function(e){got.push(JSON.stringify(e.data))});var word='程式裡的字';`));
fs.writeFileSync(path.join(INNER, '對照', '說明.md'), '# 說明\n\n見 [[三譯]]。\n');
fs.writeFileSync(path.join(INNER, '首頁.page.html'), html('內部首頁', '<p><a id="down" href="對照/三譯.page.html">三譯</a></p>'));
fs.writeFileSync(path.join(INNER, '另存的.html'), html('另存', SECRET));
fs.writeFileSync(path.join(TMP, '外面.page.html'), html('外面', SECRET));
fs.symlinkSync(path.join(TMP, '外面.page.html'), path.join(INNER, '捷徑.page.html'));
fs.writeFileSync(path.join(INNER, '太大.page.html'), Buffer.alloc(8 * 1024 * 1024 + 1, 32));

process.env.CONFIG_PATH = path.join(TMP, 'config.json');
process.env.INDEX_DIR = path.join(TMP, 'index');
process.env.PUBLIC_BASE_URL = 'https://reader.example';
process.env.MAIL_PROVIDER = 'log';
delete process.env.INTERNAL_DIR;
fs.writeFileSync(process.env.CONFIG_PATH, JSON.stringify({ admin: { username: 'old', passwordHash: 'x' }, settings: { mdRoot: VAULT, siteName: '測試站' } }));

const { test, describe, before, after } = require('node:test');
const assert = require('node:assert/strict');

const PG = 'internal:對照/三譯.page.html';
const TOP = 'internal:首頁.page.html';
const enc = encodeURIComponent;

describe('內部測試文章的互動網頁', () => {
  let srv, base, db;
  const cookies = {};
  const get = (p, who, headers = {}) => {
    require('../lib/auth.js').apiRateLimits.clear();
    return new Promise((resolve, reject) => {
      const h = Object.assign({ Connection: 'close' }, headers);
      if (cookies[who]) h.Cookie = cookies[who];
      http.get(base + p, { agent: false, headers: h }, res => {
        const chunks = [];
        res.on('data', c => chunks.push(c));
        res.on('end', () => {
          const text = Buffer.concat(chunks).toString('utf8');
          let json = null;
          try { json = JSON.parse(text); } catch (_) {}
          resolve({ status: res.statusCode, headers: res.headers, text, json });
        });
      }).on('error', reject);
    });
  };
  const account = (email, extra) => {
    const u = db.createUser(Object.assign({ email, emailVerifiedAt: Date.now(), displayName: email.split('@')[0] }, extra));
    const token = require('crypto').randomBytes(16).toString('hex');
    db.createSession(u.id, token, { ttlMs: 3600e3 });
    return `mdw_sid=${token}`;
  };

  before(async () => {
    srv = require('../server.js');
    db = require('../lib/db.js');
    await new Promise(r => srv.server.listen(0, '127.0.0.1', r));
    base = `http://127.0.0.1:${srv.server.address().port}`;
    cookies.admin = account('boss@example.org', { role: 'admin' });
    cookies.tester = account('tester@example.org', { isTester: true });
    cookies.reader = account('reader@example.org');
  });
  after(async () => {
    srv.resetTreeWatcher(); srv.resetDictWatcher(); srv.resetConfigWatcher();
    await srv.terminateWorkerPools();
    srv.server.closeAllConnections();
    await new Promise(r => srv.server.close(r));
    db.close();
    fs.rmSync(TMP, { recursive: true, force: true });
  });

  test('訪客與一般使用者一律同樣的 404；內測人員與管理員讀得到，隔離標頭和公開的互動網頁一樣', async () => {
    for (const p of [`/api/internal/html-page?path=${enc(PG)}`, `/api/internal/html-page/info?path=${enc(PG)}`]) for (const who of [undefined, 'reader']) {
      for (const dest of ['iframe', 'document']) {
        const r = await get(p, who, { 'Sec-Fetch-Dest': dest });
        assert.deepEqual([r.status, r.json, r.headers['cache-control']], [404, { error: 'Not found' }, 'private, no-store']);
      }
    }
    const pub = await get(`/api/html-page?path=${enc('經/公開頁.page.html')}`);
    for (const who of ['tester', 'admin']) {
      const flat = JSON.stringify((await get('/api/internal/tree', who)).json.tree);
      assert.ok(flat.includes(`"name":"三譯","path":"${PG}"`) && flat.includes('"page":1'));
      assert.ok(!flat.includes('另存的') && !flat.includes('捷徑'), '一般 .html 與捷徑不列');
      const info = await get(`/api/internal/html-page/info?path=${enc(PG)}`, who);
      assert.deepEqual([info.status, info.json.title], [200, '三譯對照']);
      const r = await get(`/api/internal/html-page?path=${enc(PG)}`, who, { 'Sec-Fetch-Dest': 'iframe' });
      assert.ok(r.status === 200 && r.text.includes(SECRET));
      assert.equal(r.headers['content-security-policy'], pub.headers['content-security-policy']);
      assert.ok(!/allow-same-origin/.test(r.headers['content-security-policy']));
      assert.equal(r.headers['cache-control'], 'private, no-store');
    }
    // 直接打開檔案網址：回閱讀器，檔名在 # 後面
    const direct = await get(`/api/internal/html-page?path=${enc(PG)}`, 'tester', { 'Sec-Fetch-Dest': 'document' });
    assert.equal(direct.status, 302);
    assert.equal(decodeURIComponent(direct.headers.location), '/#internal=對照/三譯.page.html');
    assert.equal((await get('/api/internal/html-page/info?path=' + enc('internal:太大.page.html'), 'tester')).status, 413);
    assert.equal((await get('/api/internal/status', 'admin')).json.files, 4);
  });

  test('跳不出內部資料夾；互動網頁不會被當成 Markdown 送出，.md 也不會當成網頁', async () => {
    for (const p of ['internal:捷徑.page.html', 'internal:../外面.page.html', 'internal:另存的.html', 'internal:對照/說明.md', '經/公開頁.page.html', 'internal:.page.html', 'internal:']) {
      for (const r of ['html-page', 'html-page/info']) assert.equal((await get(`/api/internal/${r}?path=${enc(p)}`, 'tester')).status, 404, `${r} ${p}`);
    }
    for (const r of ['render', 'section-index', 'render-chunk', 'search-file']) {
      const x = await get(`/api/internal/${r}?path=${enc(PG)}&from=0&to=0&q=${enc(SECRET)}`, 'tester');
      assert.ok(x.status >= 400 && !x.text.includes(SECRET), r);
    }
  });

  test('公開 API 讀不到，經論搜尋與網站地圖沒有；日誌不留檔名', async () => {
    const { systemLogBuffer } = require('../lib/logger.js');
    systemLogBuffer.length = 0;
    await get(`/api/internal/html-page/info?path=${enc(PG)}`, 'tester');
    await get(`/api/internal/html-page?path=${enc(PG)}`, 'tester');
    await get(`/api/internal/search?q=${enc(SECRET)}`, 'tester');
    const all = JSON.stringify(systemLogBuffer);
    assert.ok(!all.includes('三譯') && !all.includes(enc('三譯')) && !all.includes(SECRET));
    for (const p of [PG, TOP]) for (const who of [undefined, 'tester']) {
      for (const r of ['render', 'section-index', 'file', 'file-brief', 'html-page', 'html-page/info', 'tts/doc', 'related-texts', 'kepan']) {
        const x = await get(`/api/${r}?path=${enc(p)}&file=${enc(p)}`, who);
        assert.ok(!x.text.includes(SECRET) && !x.text.includes('三譯對照'), r);
      }
      const bot = await get(`/?file=${enc(p)}`, who, { 'User-Agent': 'Googlebot/2.1' });
      assert.ok(!bot.text.includes(SECRET) && !bot.text.includes('三譯對照'));
    }
    for (const u of ['/api/tree', '/api/tree-lite', '/sitemap.xml', `/api/search?q=${enc(SECRET)}`, `/api/search?q=${enc('三譯')}&folder=__FILENAME_ONLY__`]) {
      const x = await get(u, 'tester');
      assert.ok(!x.text.includes('三譯.page') && !x.text.includes('internal:'), u);
    }
  });

  test('全文搜尋：搜得到頁面的字，跨標籤也算；搜不到程式與樣式；改檔後舊的純文字會清掉', async () => {
    const find = async q => (await get(`/api/internal/search?q=${enc(q)}`, 'tester')).json;
    const ready = async () => {
      for (let i = 0; i < 100; i++) {
        const st = (await get('/api/internal/status', 'admin')).json.index;
        if (st.ready && !st.building) return;
        await new Promise(r => setTimeout(r, 50));
      }
      throw new Error('索引沒有建好');
    };
    const check = async () => {
      assert.deepEqual((await find(`${SECRET}在這裡`)).results.map(r => [r.path, r.name]), [[PG, '三譯']]);
      for (const q of ['程式裡的字', 'localStorage', 'serif']) assert.equal((await find(q)).total, 0, q);
    };
    await check();
    await ready();
    await check();
    const pages = path.join(process.env.INDEX_DIR, 'internal', 'pages');
    const n = fs.readdirSync(pages).length;
    assert.equal(n, 3);
    const extra = path.join(INNER, '新頁.page.html');
    fs.writeFileSync(extra, html('新頁', '<p>剛剛放進來的字句。</p>'));
    await new Promise(r => setTimeout(r, 5100));
    assert.equal((await find('剛剛放進來的字句')).total, 1);
    await ready();
    fs.unlinkSync(extra);
    await new Promise(r => setTimeout(r, 5100));
    assert.equal((await find('剛剛放進來的字句')).total, 0);
    await ready();
    assert.equal(fs.readdirSync(pages).length, n);
  });

  test('後台檢測路徑把互動網頁算進去', async () => {
    const d = await require('../lib/internal-library.js').diagnose(INNER, { mdRoot: VAULT, dictionaryPath: null });
    assert.deepEqual([d.count, d.links], [4, 1]);
  });

  let playwright = null;
  try { playwright = require('playwright'); } catch (_) {}
  test('瀏覽器：閱讀、連結、共用註解、搜尋跳到原處、不留痕跡', { skip: !playwright, timeout: 90000 }, async () => {
    const browser = await playwright.chromium.launch();
    try {
      const open = async (who, url = '/') => {
        const ctx = await browser.newContext({ viewport: { width: 1280, height: 820 }, serviceWorkers: 'block' });
        const [name, value] = cookies[who].split('=');
        await ctx.addCookies([{ name, value, url: base }]);
        await ctx.addInitScript(() => { try { localStorage.setItem('mdWebview-user-firstchoice', 'full'); } catch (_) {} });
        require('../lib/auth.js').apiRateLimits.clear();
        const page = await ctx.newPage();
        page.setDefaultTimeout(8000);
        page.errors = []; page.seen = [];
        page.on('pageerror', e => { if (!/serviceWorker/.test(String(e))) page.errors.push(String(e)); }); // 測試工具停用 service worker 的程式在隔離區裡會出這個錯
        page.on('request', r => page.seen.push(r.url()));
        await page.goto(base + url);
        return page;
      };
      const inside = async (page, sel) => {
        const f = page.frameLocator('.html-page-frame');
        await f.locator(sel).waitFor();
        return page.frames().find(x => x.url().includes('/html-page?'));
      };
      const M = require('../internal-library.js');
      const page = await open('tester', '/' + M.hashFor(TOP));
      // 最上層的頁面連到資料夾裡的頁面
      await (await inside(page, '#down')).click('#down');
      let f = await inside(page, '#b');
      assert.ok(decodeURIComponent(page.url()).endsWith('/#internal=對照/三譯.page.html'));
      assert.ok((await page.textContent('.internal-page-bar')).includes('內部測試'));
      assert.ok((await page.textContent('#internalLibrary .tree-file.active')).includes('三譯'));
      await f.click('#b');
      // 相對連結開 .md；[[ ]] 再連回互動網頁；記得剛才的選擇
      await f.click('#rel');
      await page.waitForSelector('#markdownBody a.wikilink');
      await page.click('#markdownBody a.wikilink');
      f = await inside(page, '#b');
      await f.waitForFunction(() => document.getElementById('b').textContent === '甲');

      // 選字寫註解
      const pick = (fr, word) => fr.evaluate((w) => {
        const tw = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
        for (let t = tw.nextNode(); t; t = tw.nextNode()) {
          const i = t.data.indexOf(w);
          if (i < 0) continue;
          t.parentElement.scrollIntoView({ block: 'center' });
          const r = document.createRange(); r.setStart(t, i); r.setEnd(t, i + w.length);
          const b = r.getBoundingClientRect();
          return { r: [b.left + 2, b.right - 2, b.top + b.height / 2] };
        }
        return null;
      }, word);
      const box = await page.locator('.html-page-frame').boundingBox();
      const { r } = await pick(f, '凡所有相皆是虛妄');
      await page.mouse.move(box.x + r[0], box.y + r[2]);
      await page.mouse.down();
      await page.mouse.move(box.x + r[1], box.y + r[2], { steps: 5 });
      await page.mouse.up();
      await page.waitForSelector('#selectionAnnotBtn', { state: 'visible' });
      assert.equal(await page.isVisible('#selectionSharePopup .sel-hl'), false, '沒有個人劃線');
      await page.click('#selectionAnnotBtn');
      await page.fill('#internalNotes .annot-name', '測試甲');
      await page.fill('#internalNotes .annot-text', '這一句要查證');
      await page.click('#internalNotes .annot-save');
      await page.waitForSelector('#internalNotes article.annot-item');
      const quote = await page.textContent('#internalNotes article .annot-quote');
      assert.ok(quote.length >= 6 && '凡所有相皆是虛妄'.includes(quote), quote);
      assert.equal(await page.textContent('#internalNotesBtn .copy-link-label'), '註解 1');
      await f.waitForFunction(() => CSS.highlights.has('mdview-on') || CSS.highlights.has('mdview-n'));
      assert.equal(await page.$('#internalNotes .annot-lost'), null);
      assert.ok(!(await f.evaluate(() => got.join(''))).match(/要查證|測試甲/), '註解內容不送進頁面');

      // 管理員打開：看得到虛線，從清單跳過去，點虛線打開清單
      const boss = await open('admin', '/' + M.hashFor(PG));
      const bf = await inside(boss, '#b');
      await bf.waitForFunction(() => CSS.highlights.has('mdview-n'));
      await boss.click('#internalNotesBtn');
      await boss.click('#internalNotes .annot-quote');
      await bf.waitForFunction(() => scrollY > 300);
      await boss.click('#internalNotes .annot-close');
      const bb = await boss.locator('.html-page-frame').boundingBox();
      const spot = (await pick(bf, '所有相皆')).r;
      await boss.mouse.click(bb.x + (spot[0] + spot[1]) / 2, bb.y + spot[2]);
      await boss.waitForSelector('#internalNotes article.annot-item.on');
      assert.ok((await boss.textContent('#internalNotes article')).includes('這一句要查證'));

      // 搜尋內文：點結果，頁面捲到那一處
      await boss.click('#internalNotes .annot-close');
      await boss.click(`#internalLibrary [data-path="${TOP}"]`);
      await inside(boss, '#down');
      await boss.fill('#internalLibrary .internal-filter', '相皆是虛妄');
      await boss.waitForSelector('#internalLibrary .internal-hit mark');
      await boss.click('#internalLibrary .internal-hit');
      const sf = await inside(boss, '#b');
      await sf.waitForFunction(() => scrollY > 300 && CSS.highlights.has('mdview-flash'));
      // 連到經論資料庫的經：內部的那一條與註解都收起來
      await sf.evaluate(() => document.getElementById('pub').click());
      await boss.waitForFunction(() => document.getElementById('markdownBody').textContent.includes('如是我聞'));
      assert.equal(await boss.$('.internal-page-bar'), null);
      assert.deepEqual(boss.errors, []);

      const leaked = page.seen.concat(boss.seen).map(u => decodeURIComponent(u)).filter(u => /internal:|三譯|首頁\.page/.test(u) && !u.includes('/api/internal/') && !u.includes('#'));
      assert.deepEqual(leaked, []);
      for (const p of [page, boss]) {
        const stored = await p.evaluate(() => JSON.stringify([{ ...localStorage }, { ...sessionStorage }]));
        assert.ok(!/internal:|三譯|要查證|內部首頁/.test(stored), stored);
      }
      // 移出群組：重新整理就讀不到
      const u = db.getUserByEmail('tester@example.org');
      db.updateUser(u.id, { isTester: 0 });
      require('../lib/auth.js').apiRateLimits.clear();
      await page.reload();
      await page.waitForFunction(() => document.getElementById('markdownBody').textContent.includes('只給內測人員讀'));
      assert.equal(await page.$('.html-page-frame'), null);
      assert.deepEqual(page.errors, []);
    } finally { await browser.close(); }
  });
});
