// 整篇離線收聽統一放進「離線」分頁（2026-12-08 使用者：整篇下載不知道存到哪裡、不好管理）。
// 離線分頁上方「把本篇整篇存成離線」→ 同款確認面板 → 分頁裡看得到進度、可取消 → 完成後列在分頁裡；
// 存段落的面板多一個「改存整篇」。
const { test, describe, before, after } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const http = require('http');
const { spawn } = require('node:child_process');

const ROOT_DIR = path.resolve(__dirname, '..');
const read = (f) => fs.readFileSync(path.join(ROOT_DIR, f), 'utf8');
const SHOT_DIR = process.env.MDW_SHOT_DIR || '';
const shot = (page, name) => SHOT_DIR ? page.screenshot({ path: path.join(SHOT_DIR, name) }) : null;

describe('整篇離線放進離線分頁：結構', () => {
  const app = require('./helpers/frontend-src').readFrontendSrc();
  test('離線分頁上方：下載中顯示進度＋取消，否則「把本篇整篇存成離線」', () => {
    assert.match(app, /data-offl="cancel-whole">取消<\/button>/);
    assert.match(app, /data-offl="add-whole">\$\{OFFL_DL\}把本篇整篇存成離線<\/button>/);
    assert.match(app, /if \(act === 'add-whole'\) \{ if \(state\.currentFile\) ttsDownloadOffline\(state\.currentFile\); return; \}/);
  });
  test('整篇下載改用同款確認面板（不再是瀏覽器的 confirm），完成的 toast 有「查看」', () => {
    const fn = app.slice(app.indexOf('async function ttsDownloadOffline'), app.indexOf('async function ttsEnsureFor'));
    assert.doesNotMatch(fn, /confirm\(/);
    assert.match(fn, /title: '整篇存成離線朗讀'/);
    assert.match(fn, /'已下載整篇，沒有網路也能收聽'[^\n]*openLibrary\('offline'\)/);
  });
  test('存段落的面板有「改存整篇」', () => {
    assert.match(app, /alt: cur\.hasWhole \? '' : '改存整篇'/);
    assert.match(app, /ttsDownloadOffline\(path, cur\.voice\.id\)/); // 改存整篇用面板選的音色
    assert.match(app, /if \(!ok && passRt\.sheetChoice === 'alt'\) \{[^\n]*ttsDownloadOffline\(path, cur\.voice\.id\); return; \}/);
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

describe('整篇離線放進離線分頁：瀏覽器', () => {
  const pw = loadPlaywright();
  const skip = !pw ? '未安裝 playwright' : false;
  let child = null; let port = 0; let tmp = ''; let browser = null; let fake = null;

  before(async () => {
    if (skip) return;
    try { browser = await pw.chromium.launch(); } catch (_) { browser = null; return; }
    fake = await startFakeAudio();
    tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'mdw-offline-whole-'));
    const md = path.join(tmp, 'md');
    fs.mkdirSync(path.join(md, '經'), { recursive: true });
    const paras = Array.from({ length: 8 }, (_, i) => `第${i + 1}段。一時，佛在舍衛國祇樹給孤獨園。`).join('\n\n');
    fs.writeFileSync(path.join(md, FILE), `# 測試經\n\n如是我聞：\n\n## 第二品\n\n${paras}\n`);
    fs.writeFileSync(path.join(tmp, 'config.json'), JSON.stringify({ settings: { tts: {
      enabled: true, baseUrl: `http://127.0.0.1:${fake.address().port}`, model: 'drama3', defaultVoice: 'v1', seed: 1,
      guestGenerate: true, warmup: false, keepWarm: false, builtinLexicon: false,
      voices: [{ id: 'v1', voice: 'demo_3_woman', name: '慧音', tags: [], rate: 1, enabled: true }]
    } } }));
    const s = await startServer({
      MDW_DEPLOY_TARGET: 'win-app', PORT: '0', HOST: '127.0.0.1',
      MDW_USER_DATA: tmp, CONFIG_PATH: path.join(tmp, 'config.json'), LOG_DIR: path.join(tmp, 'logs'),
      MD_ROOT: md, DICTIONARY_PATH: path.join(tmp, 'dicts'), DICTIONARY_ENABLED: 'false',
      TTS_FFMPEG: 'off', TTS_EDGE_TTS: 'off', TTS_CACHE_DIR: path.join(tmp, 'tts-cache'), TTS_LEXICON_PATH: path.join(tmp, 'lex.txt'),
      MDW_RENDER_POOL_SIZE: '1', MDW_INDEX_POOL_SIZE: '1'
    });
    child = s.child; port = s.port;
  });
  after(async () => {
    if (browser) await browser.close().catch(() => {});
    await stopServer(child);
    if (fake) { if (fake.closeAllConnections) fake.closeAllConnections(); await new Promise((r) => fake.close(r)); }
    if (tmp) { try { fs.rmSync(tmp, { recursive: true, force: true }); } catch (_) {} }
  });


  async function open(t, viewport) {
    if (!browser) { t.skip('chromium 無法啟動'); return null; }
    const ctx = await browser.newContext({ viewport });
    await ctx.addInitScript(() => { try { localStorage.setItem('mdWebview-tts-hint-seen', '1'); } catch (_) {} });
    const page = await ctx.newPage();
    const errors = []; page.on('pageerror', (e) => errors.push(String(e)));
    await page.goto(`http://127.0.0.1:${port}/?file=${encodeURIComponent(FILE)}`);
    await page.waitForSelector('#markdownBody p');
    await page.waitForFunction(() => document.body.classList.contains('tts-enabled'), null, { timeout: 15000 });
    return { ctx, page, errors };
  }

  test('桌機：側欄「離線」分頁 → 把本篇整篇存成離線 → 進度 → 完成後列在分頁裡', { skip, timeout: 150000 }, async (t) => {
    const h = await open(t, { width: 1280, height: 800 }); if (!h) return;
    const { ctx, page, errors } = h;
    try {
      await page.click('#notesPanelBtn');
      await page.click('#spTabOffline');
      await page.waitForSelector('#notesPanelOffline:not([hidden]) [data-offl="add-whole"]', { timeout: 8000 });
      assert.match(await page.textContent('#notesPanelOffline'), /還沒有離線朗讀/);
      await shot(page, 'whole-desk-1-empty.png');
      await page.click('#notesPanelOffline [data-offl="add-whole"]');
      await page.waitForSelector('.tts-psheet-wrap:not([hidden]) [data-ps="ok"]', { timeout: 20000 });
      const sheet = await page.evaluate(() => document.querySelector('.tts-psheet').innerText);
      assert.match(sheet, /整篇存成離線朗讀/); assert.match(sheet, /全篇 \d+ 句/); assert.match(sheet, /「離線」分頁/);
      await page.waitForTimeout(400);
      await shot(page, 'whole-desk-2-sheet.png');
      await page.click('.tts-psheet [data-ps="ok"]');
      await page.waitForSelector('#notesPanelOffline .offl-job', { timeout: 5000 });
      await page.waitForFunction(() => /已下載 [1-9]\d*／/.test((document.querySelector('#notesPanelOffline .offl-job') || {}).textContent || ''), null, { timeout: 60000 });
      await shot(page, 'whole-desk-3-progress.png');
      await page.waitForFunction(() => Object.keys(JSON.parse(localStorage.getItem('mdWebview-tts-offline') || '{}')).length === 1 && !document.querySelector('#notesPanelOffline .offl-job'), null, { timeout: 120000 });
      await page.waitForTimeout(600);
      const pane = await page.textContent('#notesPanelOffline');
      assert.match(pane, /整篇/); assert.match(pane, /測試經/);
      assert.equal(await page.$('#notesPanelOffline [data-offl="add-whole"]'), null, '已存整篇就不再顯示加入按鈕');
      await shot(page, 'whole-desk-4-done.png');
      assert.deepEqual(errors, []);
    } finally { await ctx.close(); }
  });

  test('下載中在離線分頁按「取消」：停止、不留整篇紀錄', { skip, timeout: 120000 }, async (t) => {
    const h = await open(t, { width: 1280, height: 800 }); if (!h) return;
    const { ctx, page } = h;
    try {
      await page.evaluate(() => localStorage.removeItem('mdWebview-tts-offline'));
      await page.reload(); await page.waitForSelector('#markdownBody p');
      if (!(await page.isVisible('#spTabOffline'))) await page.click('#notesPanelBtn');
      await page.click('#spTabOffline');
      await page.waitForSelector('#notesPanelOffline [data-offl="add-whole"]', { timeout: 15000 });
      await page.click('#notesPanelOffline [data-offl="add-whole"]');
      await page.waitForSelector('.tts-psheet-wrap:not([hidden]) [data-ps="ok"]', { timeout: 20000 });
      await page.click('.tts-psheet [data-ps="ok"]');
      await page.waitForSelector('#notesPanelOffline .offl-job [data-offl="cancel-whole"]', { timeout: 5000 });
      await page.click('#notesPanelOffline [data-offl="cancel-whole"]');
      await page.waitForTimeout(1500);
      assert.equal(await page.$('#notesPanelOffline .offl-job'), null);
      assert.ok(await page.$('#notesPanelOffline [data-offl="add-whole"]'));
      assert.equal(Object.keys(JSON.parse(await page.evaluate(() => localStorage.getItem('mdWebview-tts-offline') || '{}'))).length, 0);
    } finally { await ctx.close(); }
  });

  test('手機：選一段 →「改存整篇」→ 書籤抽屜「離線」分頁看到整篇', { skip, timeout: 150000 }, async (t) => {
    const h = await open(t, { width: 375, height: 812 }); if (!h) return;
    const { ctx, page } = h;
    try {
      await page.evaluate(() => {
        const ps = [...document.querySelectorAll('#markdownBody p')].filter(p => /^第\d段/.test(p.textContent));
        const tn = (p) => { const w = document.createTreeWalker(p, NodeFilter.SHOW_TEXT); let n; while ((n = w.nextNode())) if (n.data.trim()) return n; return null; };
        const a = tn(ps[2]); const b = tn(ps[3]);
        const r = document.createRange(); r.setStart(a, 4); r.setEnd(b, 6);
        const sel = getSelection(); sel.removeAllRanges(); sel.addRange(r);
        const rect = r.getBoundingClientRect();
        document.dispatchEvent(new MouseEvent('mouseup', { bubbles: true, clientX: rect.left + 5, clientY: rect.top + 5 }));
      });
      await page.waitForSelector('#selectionSharePopup.visible', { timeout: 5000 });
      await page.click('#selectionMoreBtn');
      await page.click('#selectionOfflineBtn');
      await page.waitForSelector('.tts-psheet-wrap:not([hidden]) [data-ps="alt"]:not([hidden])', { timeout: 10000 });
      assert.equal((await page.textContent('.tts-psheet [data-ps="alt"]')).trim(), '改存整篇');
      await page.waitForTimeout(400);
      await shot(page, 'whole-phone375-1-passage-sheet.png');
      await page.click('.tts-psheet [data-ps="alt"]');
      await page.waitForSelector('.tts-psheet-wrap:not([hidden]) .tts-psheet-title', { timeout: 20000 });
      await page.waitForFunction(() => /整篇存成離線朗讀/.test(document.querySelector('.tts-psheet-title').textContent), null, { timeout: 20000 });
      await page.click('.tts-psheet [data-ps="ok"]');
      await page.waitForFunction(() => Object.keys(JSON.parse(localStorage.getItem('mdWebview-tts-offline') || '{}')).length === 1, null, { timeout: 120000 });
      assert.equal(JSON.parse(await page.evaluate(() => localStorage.getItem('mdWebview-tts-passages') || '[]')).length, 0, '沒有另存段落');
      await page.waitForTimeout(800);
      await page.click('#userMenuBtn'); await page.click('#userMenuLibraryBtn'); await page.click('#libraryTabOffline');
      await page.waitForSelector('#libraryOfflinePane:not([hidden]) .offl-row', { timeout: 5000 });
      assert.match(await page.textContent('#libraryOfflinePane'), /整篇/);
      await page.waitForTimeout(300);
      await shot(page, 'whole-phone375-2-pane.png');
    } finally { await ctx.close(); }
  });
});
