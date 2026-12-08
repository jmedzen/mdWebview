// 離線段落（2026-12-07）：選一段經文「存成離線朗讀」，不必下載整篇。
// 入口在選字彈窗「更多」與劃線彈窗；音檔與整篇共用（一句一檔）；頁邊耳機記號；書籤抽屜／側欄「離線」分頁管理；
// 播放只念這段就停，可連續播放全部段落。只存這台裝置，不跟帳號同步。
const { test, describe, before, after } = require('node:test');
const { readFrontendSrc } = require('./helpers/frontend-src');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const http = require('http');
const { spawn } = require('node:child_process');

const ROOT_DIR = path.resolve(__dirname, '..');
const read = (f) => fs.readFileSync(path.join(ROOT_DIR, f), 'utf8');

describe('離線段落：結構', () => {
  const app = readFrontendSrc();
  const html = read('index.html');
  const css = read('style.css');

  test('入口：選字「更多」與劃線彈窗；網站沒開朗讀時藏起來', () => {
    assert.match(app, /id="selectionOfflineBtn">\$\{SEL_ICONS\.offline\}<span>存成離線朗讀<\/span>/);
    assert.match(app, /id="selectionHlOfflineBtn" class="hl-edit-only"/);
    assert.match(css, /#selectionOfflineBtn, #selectionHlOfflineBtn, \.tts-offline-tab \{ display: none; \}/);
    assert.match(css, /body\.tts-enabled #selectionOfflineBtn \{ display: flex; \}/);
  });

  test('存的是完整句子（exact:false），一段最多 200 句，太長改建議下載整篇', () => {
    assert.match(app, /const TTS_PASSAGE_MAX = 200;/);
    assert.match(app, /ttsApi\('\/api\/tts\/resolve', \{ path, voice: voice\.id, start: a, end: b, exact: false \}\)/);
    assert.match(app, /ok: '下載整篇' \}\);\s*if \(go\) ttsDownloadOffline\(path\);/);
  });

  test('整篇與段落共用音檔：移除任何一邊都保留另一邊還要用的句子與經文', () => {
    assert.match(app, /function ttsOfflineInUse\(skipWhole, skipPassage\)/);
    assert.match(app, /const use = ttsOfflineInUse\(key, null\);/);
    assert.match(app, /const use = ttsOfflineInUse\(null, id\);/);
  });

  test('「離線」分頁：側欄與書籤抽屜都有；聽經頁有「我的離線」入口；設定可關掉頁邊記號', () => {
    assert.match(html, /id="spTabOffline" data-sp-tab="offline"/);
    assert.match(html, /id="libraryTabOffline" data-tab="offline"/);
    assert.match(html, /id="notesPanelOffline"/);
    assert.match(html, /id="libraryOfflinePane"/);
    assert.match(html, /id="settingTtsPassageMarks"/);
    assert.match(app, /const SIDE_TABS = \['notes', 'bookmarks', 'recent', 'offline'\];/);
    assert.match(app, /data-listen-act="offline"/);
    assert.match(app, /passageMarks: p\.passageMarks !== false/);
  });

  test('播放段落：只念這段就停（endIndex＋selOnly），有排隊就接下一段', () => {
    assert.match(app, /ttsRt\.endIndex = ttsRt\.items\.length - 1; \/\/ 只念這段就停/);
    assert.match(app, /if \(ttsRt\.passage && !why && !msg\) msg = ttsPassageFinished\(\);/);
  });
});

// ── 實際下載後斷網 ─────────────────────────────────────────────────────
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

describe('離線段落：選一段存下來、斷網播放', () => {
  const pw = loadPlaywright();
  const skip = !pw ? '未安裝 playwright' : false;
  let child = null; let port = 0; let tmp = ''; let browser = null; let fake = null;

  before(async () => {
    if (skip) return;
    try { browser = await pw.chromium.launch(); } catch (_) { browser = null; return; }
    fake = await startFakeAudio();
    tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'mdw-offline-passage-'));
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

  test('選第 3–4 段存成離線朗讀 → 頁邊記號、離線分頁 → 斷網重新整理後點記號播放，念完 2 句就停；移除後快取清空', { skip, timeout: 150000 }, async (t) => {
    if (!browser) return t.skip('chromium 無法啟動');
    const ctx = await browser.newContext({ viewport: { width: 390, height: 844 } });
    await ctx.addInitScript(() => { try { localStorage.setItem('mdWebview-tts-hint-seen', '1'); } catch (_) {} });
    const page = await ctx.newPage();
    const errors = [];
    page.on('pageerror', (e) => errors.push(String(e)));
    page.on('dialog', (d) => d.accept());
    try {
      await page.goto(`http://127.0.0.1:${port}/?file=${encodeURIComponent(FILE)}`);
      await page.waitForSelector('#markdownBody p');
      await page.waitForFunction(() => navigator.serviceWorker && navigator.serviceWorker.controller, null, { timeout: 20000 });
      await page.waitForFunction(() => document.body.classList.contains('tts-enabled'), null, { timeout: 15000 });

      // 選取第 3 段中間到第 4 段中間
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
      await page.waitForSelector('.tts-psheet-wrap:not([hidden]) [data-ps="ok"]', { timeout: 10000 });
      const sheet = await page.evaluate(() => document.querySelector('.tts-psheet').innerText);
      assert.match(sheet, /存成離線朗讀/);
      assert.match(sheet, /2 句/, sheet);
      assert.match(sheet, /第二品/, '範圍要寫出所在的品');
      await page.click('.tts-psheet [data-ps="ok"]');
      await page.waitForFunction(() => { const l = JSON.parse(localStorage.getItem('mdWebview-tts-passages') || '[]'); return l.length === 1 && l[0].state === 'ready'; }, null, { timeout: 90000 });
      const rec = await page.evaluate(() => JSON.parse(localStorage.getItem('mdWebview-tts-passages'))[0]);
      assert.equal(rec.n, 2);
      assert.equal(rec.shas.length, 2);
      assert.ok(rec.docKeys.some(k => k.startsWith('/api/render?')), `應存經文：${rec.docKeys}`);
      assert.ok(rec.docKeys.some(k => k.startsWith('/offline/tts-passage?')), '應存段落的斷句');
      assert.equal(await page.evaluate(() => localStorage.getItem('mdWebview-tts-offline')), null, '不應變成整篇下載');
      await page.waitForSelector('.tts-pmark.ready', { timeout: 5000 });

      // 離線分頁（手機在書籤抽屜）
      await page.click('#userMenuBtn');
      await page.click('#userMenuLibraryBtn');
      await page.click('#libraryTabOffline');
      await page.waitForSelector('#libraryOfflinePane:not([hidden]) .offl-row', { timeout: 5000 });
      const pane = await page.evaluate(() => document.getElementById('libraryOfflinePane').innerText);
      assert.match(pane, /段落 1 段/);
      assert.match(pane, /第3段/);
      await page.click('#libraryCloseBtn');
      await page.waitForTimeout(400);

      await ctx.setOffline(true);
      await page.reload();
      await page.waitForSelector('#markdownBody p', { timeout: 20000 });
      await page.waitForFunction(() => document.body.classList.contains('tts-enabled'), null, { timeout: 10000 });
      await page.waitForSelector('.tts-pmark.ready', { timeout: 8000 });
      await page.click('.tts-pmark');
      await page.click('.tts-pmenu [data-pm="play"]');
      await page.waitForFunction(() => { const t = (document.getElementById('ttsBar') || {}).innerText || ''; return /第 2／2 句/.test(t); }, null, { timeout: 40000 });
      await page.waitForFunction(() => /播完/.test(document.getElementById('ttsLive') ? document.getElementById('ttsLive').textContent : '') || !document.querySelector('#ttsBar.is-playing'), null, { timeout: 20000 }).catch(() => {});
      const st = await page.evaluate(() => ({ title: document.getElementById('ttsBar').innerText }));
      assert.doesNotMatch(st.title, /網路中斷|連不上|失敗/);
      assert.match(st.title, /離線段落/);

      await ctx.setOffline(false);
      // 再下載整篇：段落改顯示「含在整篇」；移除整篇後段落的音檔還在
      await page.evaluate(() => document.querySelector('[data-tts-act="panel"]') && document.querySelector('[data-tts-act="panel"]').click());
      await page.evaluate(() => { const b = document.getElementById('ttsOfflineBtn'); b.hidden = false; b.click(); });
      await page.waitForSelector('.tts-psheet-wrap:not([hidden]) [data-ps="ok"]', { timeout: 20000 }); // 整篇也用同款確認面板
      assert.match(await page.evaluate(() => document.querySelector('.tts-psheet').innerText), /整篇存成離線朗讀/);
      await page.click('.tts-psheet [data-ps="ok"]');
      await page.waitForFunction(() => Object.keys(JSON.parse(localStorage.getItem('mdWebview-tts-offline') || '{}')).length === 1 && /離線可聽/.test(document.getElementById('ttsOfflineInfo').textContent), null, { timeout: 90000 });
      assert.match(await page.evaluate(() => document.getElementById('ttsOfflineParts').textContent), /本篇另有 1 段離線段落/);
      await page.evaluate(() => { const b = document.getElementById('ttsOfflineRemove'); b.hidden = false; b.click(); });
      await page.waitForFunction(() => Object.keys(JSON.parse(localStorage.getItem('mdWebview-tts-offline') || '{}')).length === 0, null, { timeout: 10000 });
      const kept = await page.evaluate(async () => { const c = await caches.open('mdwebview-tts-offline-v1'); const l = JSON.parse(localStorage.getItem('mdWebview-tts-passages')); const out = []; for (const sha of l[0].shas) out.push(!!(await c.match(`/api/tts/audio/${sha}`))); for (const k of l[0].docKeys) out.push(!!(await c.match(k))); return out; });
      assert.ok(kept.every(Boolean), `移除整篇後段落的音檔與經文要留著：${kept}`);
      await page.evaluate(() => { const c = document.querySelector('[data-tts-act="close"]') || document.getElementById('ttsClose'); if (c) c.click(); });
      await page.click('.tts-pmark');
      await page.click('.tts-pmenu [data-pm="del"]');
      await page.waitForFunction(async () => (await (await caches.open('mdwebview-tts-offline-v1')).keys()).length === 0, null, { timeout: 10000 });
      assert.deepEqual(errors, []);
    } finally { await ctx.close(); }
  });
});
