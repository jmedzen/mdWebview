// 卷終頁尾（2026-12-03 頁尾審計方案 B 第一期，app.js §17f）。
// 每篇讀到最後：卷終＋回向偈、「接著讀」下一篇（同資料夾、依目錄樹、不含總目錄）、上一篇／本部目錄、動作列。
// 作者手寫的「[[…|前一篇]] · [[…|目錄]] · [[…|後一篇]]」收起、改用它指定的目標；最後一篇的「後一篇」若繞回第一篇不採用。
const { test, describe, before, after } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const os = require('node:os');
const { spawn } = require('node:child_process');

const ROOT_DIR = path.resolve(__dirname, '..');
const read = (f) => fs.readFileSync(path.join(ROOT_DIR, f), 'utf8');

describe('卷終頁尾：設定與結構', () => {
  test('index.html 有頁尾容器，且放在 #markdownBody 之後（不進分段捲動的內文）', () => {
    const html = read('index.html');
    const body = html.indexOf('id="markdownBody"');
    const foot = html.indexOf('id="readerFooter"');
    assert.ok(body > 0 && foot > body, '#readerFooter 必須緊接在 #markdownBody 之後');
    assert.match(html, /id="settingsReaderFooterVerse"/, '後台要有卷終回向偈欄位');
  });
  test('回向偈：預設空白、公開設定白名單、後台存檔都有這個欄位', () => {
    assert.match(read('lib/config.js'), /readerFooterVerse:\s*''/);
    const server = read('server.js');
    assert.match(server.match(/PUBLIC_STATUS_SETTINGS = Object\.freeze\(\[([\s\S]*?)\]\)/)[1], /'readerFooterVerse'/);
    assert.match(server, /config\.settings\.readerFooterVerse = /);
    assert.match(read('app.js'), /announcementMessage, readerFooterVerse,/);
  });
  test('頁尾在畫面上時，浮動「回到頂部」讓位', () => {
    assert.match(read('style.css'), /\.back-to-top\.visible\.footer-in-view \{[^}]*opacity: 0/);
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

const DIR = '10-測試/某部';
const VERSE = '願以此功德　普及於一切';
function makeCorpus(md) {
  const d = path.join(md, DIR); fs.mkdirSync(d, { recursive: true });
  const long = '這是講記的內文。'.repeat(400);
  const nav = (p, n) => `\n\n---\n\n[[${p}|前一篇]] · [[0某部_總目錄|目錄]] · [[${n}|後一篇]]\n`;
  fs.writeFileSync(path.join(d, '0某部_總目錄.md'), '# 某部總目錄\n\n- [[講記01]]\n- [[講記02]]\n- [[講記03]]\n');
  fs.writeFileSync(path.join(d, '講記01.md'), `# 講記01\n\n${long}${nav('講記03', '講記02')}`);
  fs.writeFileSync(path.join(d, '講記02.md'), `# 講記02\n\n${long}\n`);
  // 最後一篇：作者把「後一篇」寫成繞回第一篇
  fs.writeFileSync(path.join(d, '講記03.md'), `# 講記03\n\n${long}${nav('講記02', '講記01')}`);
}

describe('卷終頁尾：實際開經', () => {
  const pw = loadPlaywright();
  const skip = !pw ? '未安裝 playwright' : false;
  let child = null; let port = 0; let tmp = ''; let browser = null;

  before(async () => {
    if (skip) return;
    try { browser = await pw.chromium.launch(); } catch (_) { browser = null; return; }
    tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'mdw-reader-footer-'));
    const md = path.join(tmp, 'md'); makeCorpus(md);
    fs.writeFileSync(path.join(tmp, 'config.json'), JSON.stringify({ settings: { readerFooterVerse: VERSE } }));
    const s = await startServer({
      MDW_DEPLOY_TARGET: 'win-app', PORT: '0', HOST: '127.0.0.1',
      MDW_USER_DATA: tmp, CONFIG_PATH: path.join(tmp, 'config.json'), LOG_DIR: path.join(tmp, 'logs'),
      MD_ROOT: md, DICTIONARY_PATH: path.join(tmp, 'dicts'), DICTIONARY_ENABLED: 'false',
      MDW_RENDER_POOL_SIZE: '1', MDW_INDEX_POOL_SIZE: '1'
    });
    child = s.child; port = s.port;
  });
  after(async () => {
    if (browser) await browser.close().catch(() => {});
    await stopServer(child);
    if (tmp) { try { fs.rmSync(tmp, { recursive: true, force: true }); } catch (_) {} }
  });

  async function openAt(file, viewport = { width: 1280, height: 800 }) {
    const ctx = await browser.newContext({ viewport });
    await ctx.addInitScript(() => { try { localStorage.setItem('mdWebview-tts-hint-seen', '1'); } catch (_) {} });
    const page = await ctx.newPage();
    await page.goto(`http://127.0.0.1:${port}/?file=${encodeURIComponent(`${DIR}/${file}.md`)}`);
    await page.waitForSelector('#readerFooter:not([hidden]) .rf-colophon', { timeout: 20000 });
    await page.evaluate(() => { const c = document.getElementById('content'); c.scrollTop = c.scrollHeight; });
    await page.waitForTimeout(400);
    return { ctx, page };
  }
  const footText = (page) => page.evaluate(() => document.getElementById('readerFooter').innerText.replace(/\s+/g, ' '));

  test('中間一篇：卷終、回向偈、接著讀下一篇；手寫導覽收起；回到頂部讓位；點了打開下一篇', { skip }, async (t) => {
    if (!browser) return t.skip('chromium 無法啟動');
    const { ctx, page } = await openAt('講記01');
    try {
      const txt = await footText(page);
      assert.match(txt, /卷終/);
      assert.ok(txt.includes(VERSE.replace(/\s+/g, ' ')), `應有回向偈：${txt}`);
      assert.match(txt, /接著讀 講記02 某部 第 2／3 篇/);
      assert.match(txt, /上一篇 本部目錄/);
      const manual = await page.evaluate(() => [...document.querySelectorAll('.doc-manual-nav')].map(e => getComputedStyle(e).display));
      assert.deepEqual(manual, ['none', 'none'], '手寫導覽（含上方分隔線）應收起');
      // 第一篇：手寫的「前一篇」繞到最後一篇，不採用，上一篇停用
      assert.equal(await page.evaluate(() => document.querySelector('#readerFooter .rf-row2 .rf-btn').disabled), true, '第一篇沒有上一篇');
      assert.equal(await page.evaluate(() => document.querySelector('#readerFooter .rf-next').getAttribute('data-rf-go')), `${DIR}/講記02.md`);
      await page.waitForFunction(() => document.getElementById('backToTop').classList.contains('footer-in-view'));
      await page.click('.rf-next');
      await page.waitForFunction(() => decodeURIComponent(location.href).includes('講記02'));
      await page.waitForFunction(() => document.querySelector('#readerFooter .rf-next-n') && document.querySelector('#readerFooter .rf-next-n').textContent === '講記03');
    } finally { await ctx.close(); }
  });

  test('最後一篇：手寫的「後一篇」繞回第一篇不採用，改給上一層總覽與隨手翻一卷（手機）', { skip }, async (t) => {
    if (!browser) return t.skip('chromium 無法啟動');
    const { ctx, page } = await openAt('講記03', { width: 390, height: 844 });
    try {
      const txt = await footText(page);
      assert.match(txt, /某部・3 篇已讀到最後一篇/);
      assert.match(txt, /上一層總覽 隨手翻一卷/);
      assert.equal(await page.$('.rf-next'), null);
      const w = await page.evaluate(() => document.documentElement.scrollWidth);
      assert.ok(w <= 390, `手機不應橫向溢出（${w}）`);
    } finally { await ctx.close(); }
  });

  test('總目錄：從第一篇讀起', { skip }, async (t) => {
    if (!browser) return t.skip('chromium 無法啟動');
    const { ctx, page } = await openAt('0某部_總目錄');
    try {
      assert.match(await footText(page), /從第一篇讀起 講記01 某部 第 1／3 篇/);
    } finally { await ctx.close(); }
  });
});
