// 離線聽經（2026-12-06）：手機「下載整篇」音檔之後關掉網路，打開經文仍顯示「目前沒有網路」、朗讀鈕消失。
// 原因：下載只存了音檔；經文（/api/render）、朗讀狀態（/api/tts/status）、斷句（/api/tts/doc）都只走網路，
// 而內容快取每次升版就整個清掉。修法：下載時一起存經文、科判、斷句表到不自動清理的離線快取；
// 目錄、朗讀狀態、聽經目錄等存一份「最後的樣子」在不綁版本的 STATE_CACHE；斷句與選取範圍斷網時由前端照存下來的斷句表算。
const { test, describe, before, after } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const http = require('http');
const { spawn } = require('node:child_process');

const ROOT_DIR = path.resolve(__dirname, '..');
const read = (f) => fs.readFileSync(path.join(ROOT_DIR, f), 'utf8');

describe('離線聽經：結構', () => {
  const sw = read('sw.js');
  const app = require('./helpers/frontend-src').readFrontendSrc();

  test('朗讀狀態、目錄、聽經目錄、解鎖用靜音檔：network-first，最後一份存在不綁版本的快取', () => {
    const list = sw.match(/const STATE_PATHS = \[([\s\S]*?)\];/)[1];
    for (const p of ['/api/tree', '/api/tts/status', '/api/tts/silence.wav', '/api/listen/catalog', '/api/listen/ready']) {
      assert.ok(list.includes(`'${p}'`), `STATE_PATHS 應包含 ${p}`);
    }
    assert.match(sw, /const STATE_CACHE = 'mdwebview-state-v1'/);
    // activate 只清 shell-／content- 開頭的舊快取：STATE_CACHE 與離線下載快取不會因升版被清掉
    assert.doesNotMatch('mdwebview-state-v1', /^mdwebview-(shell|content)-/);
  });

  test('科判可離線；經文離線找不到時，再找「下載整篇」存的那一份', () => {
    assert.match(sw.match(/const CONTENT_PATHS = \[([\s\S]*?)\];/)[1], /'\/api\/kepan'/);
    assert.match(sw, /caches\.open\(OFFLINE_DOCS_CACHE\)\)\.match\(offlineKey\(req\.url\)/);
    assert.match(sw, /const OFFLINE_DOCS_CACHE = 'mdwebview-tts-offline-v1'/);
    assert.match(app, /const TTS_OFFLINE_CACHE = 'mdwebview-tts-offline-v1'/, '前端下載寫入的快取與 SW 讀的要是同一個');
  });

  test('sw.js 與 app.js 的離線快取鍵規則一致（去掉 line、排序參數）', () => {
    const swFn = sw.match(/function offlineKey\(href\) \{([\s\S]*?)\n\}/)[1];
    const appFn = app.match(/function offlineCacheKey\(href\) \{([\s\S]*?)\n  \}/)[1];
    for (const part of ['searchParams.sort()', "u.pathname + (q ? `?${q}` : '')"]) {
      assert.ok(swFn.includes(part) && appFn.includes(part), `兩邊都要有 ${part}`);
    }
    assert.match(sw, /const IGNORED_QUERY_PARAMS = \['line'\]/);
    assert.match(appFn, /searchParams\.delete\('line'\)/);
    // 同一個規則：參數順序與編碼寫法不同也得到同一個鍵
    const key = new Function('IGNORED_QUERY_PARAMS', 'self', `return function offlineKey(href) {${swFn}\n}`)(['line'], { location: { origin: 'http://x' } });
    assert.equal(key('/api/render?path=%E7%B6%93(1).md&line=5'), key('/api/render?path=' + encodeURIComponent('經(1).md')));
    assert.equal(key('/api/render-chunk?to=9&path=a&from=3'), key('/api/render-chunk?path=a&from=3&to=9'));
  });

  test('下載整篇：一起存斷句表、經文（大檔是 section-index＋各段）、科判；移除時一起刪', () => {
    assert.match(app, /docKeys = await ttsSaveOfflineDoc\(path, v\.id, manifest, cache\)/);
    assert.match(app, /if \(isVirtualizedFile\(path\)\) \{[\s\S]{0,200}\/api\/section-index[\s\S]{0,200}\/api\/render-chunk/);
    assert.match(app, /await save\(`\/api\/render\?path=\$\{enc\}`\)/);
    assert.match(app, /for \(const k of rec\.docKeys \|\| \[\]\) if \(!use\.docs\.has\(k\)\) await cache\.delete\(k\)/);
  });

  test('斷網時 /api/tts/doc、/api/tts/resolve 由存下來的斷句表回答；朗讀狀態沿用上次的', () => {
    assert.match(app, /if \(!\(err && err\.name === 'AbortError'\)\) \{ const off = await ttsOfflineApi\(url, body\)/);
    assert.match(app, /u\.pathname === '\/api\/tts\/doc'/);
    assert.match(app, /u\.pathname === '\/api\/tts\/resolve'/);
    assert.match(app, /storage\.getJson\(STORAGE_KEYS\.TTS_STATUS_LAST, null\)/);
  });

  test('斷網開機不跳紅色「後台狀態載入失敗」', () => {
    assert.match(app, /if \(kind !== 'offline' && kind !== 'network'\) showToast\('❌ 後台狀態載入失敗', 'error'\)/);
  });

  test('罕見字型的 @font-face 表每頁都載入，要預先快取', () => {
    assert.match(sw, /'\/vendor\/fonts\/rare\/rare-font\.css',/);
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

describe('離線聽經：下載整篇後斷網', () => {
  const pw = loadPlaywright();
  const skip = !pw ? '未安裝 playwright' : false;
  let child = null; let port = 0; let tmp = ''; let browser = null; let fake = null;

  before(async () => {
    if (skip) return;
    try { browser = await pw.chromium.launch(); } catch (_) { browser = null; return; }
    fake = await startFakeAudio();
    tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'mdw-offline-listen-'));
    const md = path.join(tmp, 'md');
    fs.mkdirSync(path.join(md, '經'), { recursive: true });
    const paras = Array.from({ length: 6 }, (_, i) => `第${i + 1}段。一時，佛在舍衛國祇樹給孤獨園。`).join('\n\n');
    fs.writeFileSync(path.join(md, FILE), `# 測試經\n\n如是我聞：\n\n${paras}\n`);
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

  test('下載完關網路、重新整理：經文打得開、朗讀鈕還在、從頭朗讀會一句一句念下去；移除後離線檔一併刪除', { skip, timeout: 150000 }, async (t) => {
    if (!browser) return t.skip('chromium 無法啟動');
    const ctx = await browser.newContext({ viewport: { width: 390, height: 844 } });
    await ctx.addInitScript(() => { try { localStorage.setItem('mdWebview-tts-hint-seen', '1'); } catch (_) {} });
    const page = await ctx.newPage();
    page.on('dialog', (d) => d.accept()); // 下載前的確認框
    try {
      const url = `http://127.0.0.1:${port}/?file=${encodeURIComponent(FILE)}`;
      await page.goto(url);
      await page.waitForSelector('#markdownBody p');
      await page.waitForFunction(() => navigator.serviceWorker && navigator.serviceWorker.controller, null, { timeout: 20000 });

      await page.click('#ttsStartBtn');
      await page.click('[data-tts-act="more"]');
      await page.click('[data-tts-act="panel"]');
      await page.waitForSelector('#ttsOfflineBtn:not([hidden])', { timeout: 15000 });
      await page.click('#ttsOfflineBtn');
      await page.waitForSelector('.tts-psheet-wrap:not([hidden]) [data-ps="ok"]', { timeout: 20000 }); // 下載前的確認面板
      await page.click('.tts-psheet [data-ps="ok"]');
      await page.waitForFunction(() => /離線可聽/.test(document.getElementById('ttsOfflineInfo').textContent), null, { timeout: 90000 });
      const rec = await page.evaluate(() => Object.values(JSON.parse(localStorage.getItem('mdWebview-tts-offline')))[0]);
      assert.ok(rec.docKeys.some((k) => k.startsWith('/api/render?')), `應存經文：${rec.docKeys}`);
      assert.ok(rec.docKeys.some((k) => k.startsWith('/offline/tts-doc?')), '應存斷句表');
      await page.waitForTimeout(500); // 背景補存的朗讀狀態、目錄

      await ctx.setOffline(true);
      await page.reload();
      await page.waitForSelector('#markdownBody p', { timeout: 20000 });
      const body = await page.evaluate(() => document.getElementById('markdownBody').innerText);
      assert.match(body, /第6段。一時/, '斷網後經文要打得開');
      assert.equal(await page.$('#contentWrapper .state-card'), null, '不應出現「目前沒有網路」錯誤卡');
      await page.waitForFunction(() => document.body.classList.contains('tts-enabled'), null, { timeout: 10000 });
      assert.ok(await page.isVisible('#ttsStartBtn'), '斷網後朗讀鈕要還在');
      const toasts = await page.evaluate(() => document.getElementById('toastStack') ? document.getElementById('toastStack').innerText : '');
      assert.doesNotMatch(toasts, /載入失敗/);

      await page.click('#ttsStartBtn');
      await page.click('[data-tts-act="top"]');
      await page.waitForFunction(() => {
        const t = (document.getElementById('ttsBar') || {}).innerText || '';
        const m = t.match(/第 (\d+)／(\d+) 句/);
        return m && Number(m[1]) >= 3;
      }, null, { timeout: 40000 });
      const bar = await page.evaluate(() => document.getElementById('ttsBar').innerText);
      assert.doesNotMatch(bar, /網路中斷|連不上|失敗/);

      // 回到線上再移除：音檔與經文都要從離線快取刪掉
      await ctx.setOffline(false);
      await page.click('[data-tts-act="panel"]').catch(() => {});
      const keysBefore = await page.evaluate(async () => (await (await caches.open('mdwebview-tts-offline-v1')).keys()).length);
      assert.ok(keysBefore > 3);
      await page.evaluate(() => { const b = document.getElementById('ttsOfflineRemove'); b.hidden = false; b.click(); });
      await page.waitForFunction(async () => (await (await caches.open('mdwebview-tts-offline-v1')).keys()).length === 0, null, { timeout: 10000 });
    } finally { await ctx.close(); }
  });
});
