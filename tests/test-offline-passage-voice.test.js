// 離線段落・音色與語速（2026-12-08）：「存成離線朗讀」的確認面板可以選音色與語速，
// 預設是目前的朗讀設定。選的音色就是生成、存進快取、記在段落裡的音色；播放與「下載音檔」都用它。
// 語速只是播放時的 playbackRate（不影響生成與快取），存在段落裡，播這段時用它。
const { test, describe, before, after } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const http = require('http');
const { spawn } = require('node:child_process');

const ROOT_DIR = path.resolve(__dirname, '..');
const read = (f) => fs.readFileSync(path.join(ROOT_DIR, f), 'utf8');

describe('離線段落・音色與語速：結構', () => {
  const app = require('./helpers/frontend-src').readFrontendSrc();
  const css = read('style.css');
  test('確認面板放音色膠囊（只列讀者可用的音色）與語速鍵，預設是目前設定', () => {
    assert.match(app, /pick: passagePickHtml\(voices, v\.id, rate\),/);
    assert.match(app, /const voices = ttsVoices\(\);\s*const v = ttsPrefVoice\(\); if \(!v\) return;/);
    assert.match(app, /let rate = prefRate \|\| v\.rate \|\| 1;/);
    assert.match(app, /name="ttsPsVoice"/);
    assert.match(css, /\.tts-psheet-voices \{ flex-wrap: wrap;/);
  });
  test('換音色重新向伺服器問句子（sha 跟著音色），段落記下所選音色與語速', () => {
    assert.match(app, /resolved\.set\(voice\.id, await ttsApi\('\/api\/tts\/resolve', \{ path, voice: voice\.id, start: a, end: b, exact: false \}\)\)/);
    assert.match(app, /voice: cur\.voice\.id, voiceName: cur\.voice\.name, rate: TTS_RATES\.includes\(rate\) \? rate : 1,/);
  });
  test('播段落時用段落的音色與語速；播放中改語速只改這段', () => {
    assert.match(app, /if \(P && TTS_RATES\.includes\(P\.rate\)\) return P\.rate;/);
    assert.match(app, /voice: p\.voice, rate: TTS_RATES\.includes\(p\.rate\) \? p\.rate : 0 \};/);
    assert.match(app, /ttsPassageUpdate\(P\.id, \{ rate: P\.rate \}\);/);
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
    if (u.pathname === '/v1/audio/voices') return json(200, { voices: ['demo_3_woman', 'demo_4_man'] });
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

describe('離線段落・音色與語速：瀏覽器', () => {
  const pw = loadPlaywright();
  const skip = !pw ? '未安裝 playwright' : false;
  let child = null; let port = 0; let tmp = ''; let browser = null; let fake = null;

  before(async () => {
    if (skip) return;
    try { browser = await pw.chromium.launch(); } catch (_) { browser = null; return; }
    fake = await startFakeAudio();
    tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'mdw-offline-voice-'));
    const md = path.join(tmp, 'md');
    fs.mkdirSync(path.join(md, '經'), { recursive: true });
    const paras = Array.from({ length: 6 }, (_, i) => `第${i + 1}段。一時，佛在舍衛國祇樹給孤獨園。`).join('\n\n');
    fs.writeFileSync(path.join(md, FILE), `# 測試經\n\n如是我聞：\n\n## 第二品\n\n${paras}\n`);
    fs.writeFileSync(path.join(tmp, 'config.json'), JSON.stringify({ settings: { tts: {
      enabled: true, baseUrl: `http://127.0.0.1:${fake.address().port}`, model: 'drama3', defaultVoice: 'v1', seed: 1,
      guestGenerate: true, warmup: false, keepWarm: false, builtinLexicon: false,
      voices: [
        { id: 'v1', voice: 'demo_3_woman', name: '慧音', tags: ['女聲'], rate: 1, enabled: true },
        { id: 'v2', voice: 'demo_4_man', name: '明月', tags: ['男聲'], rate: 1.1, enabled: true },
        { id: 'v3', voice: 'demo_4_man', name: '停用音色', tags: [], rate: 1, enabled: false }
      ]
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

  async function openSheet(page, from, to) {
    await page.goto(`http://127.0.0.1:${port}/?file=${encodeURIComponent(FILE)}`);
    await page.waitForSelector('#markdownBody p');
    await page.waitForFunction(() => document.body.classList.contains('tts-enabled'), null, { timeout: 15000 });
    await page.evaluate(([from, to]) => {
      const ps = [...document.querySelectorAll('#markdownBody p')].filter(p => /^第\d段/.test(p.textContent));
      const tn = (p) => { const w = document.createTreeWalker(p, NodeFilter.SHOW_TEXT); let n; while ((n = w.nextNode())) if (n.data.trim()) return n; return null; };
      const r = document.createRange(); r.setStart(tn(ps[from]), 4); r.setEnd(tn(ps[to]), 6);
      const sel = getSelection(); sel.removeAllRanges(); sel.addRange(r);
      const rect = r.getBoundingClientRect();
      document.dispatchEvent(new MouseEvent('mouseup', { bubbles: true, clientX: rect.left + 5, clientY: rect.top + 5 }));
    }, [from, to]);
    await page.waitForSelector('#selectionSharePopup.visible', { timeout: 5000 });
    await page.click('#selectionMoreBtn');
    await page.click('#selectionOfflineBtn');
    await page.waitForSelector('.tts-psheet-wrap:not([hidden]) [data-ps="ok"]', { timeout: 10000 });
  }
  const sheetState = (page) => page.evaluate(() => ({
    text: document.querySelector('.tts-psheet').innerText,
    voices: [...document.querySelectorAll('.tts-psheet input[name="ttsPsVoice"]')].map(r => r.value + (r.checked ? '*' : '')),
    rate: (document.querySelector('.tts-psheet [data-psr][aria-pressed="true"]') || {}).dataset.psr,
    okDisabled: document.querySelector('.tts-psheet [data-ps="ok"]').disabled
  }));

  test('桌機：面板預設目前音色與語速 → 換「明月」1.25 倍存下 → 段落用明月的音檔，播放用 1.25 倍；一般朗讀設定不變', { skip, timeout: 150000 }, async (t) => {
    if (!browser) return t.skip('chromium 無法啟動');
    const ctx = await browser.newContext({ viewport: { width: 1280, height: 800 } });
    await ctx.addInitScript(() => { try { localStorage.setItem('mdWebview-tts-hint-seen', '1'); } catch (_) {} });
    const page = await ctx.newPage();
    const errors = [];
    page.on('pageerror', (e) => errors.push(String(e)));
    page.on('dialog', (d) => d.accept());
    try {
      await openSheet(page, 2, 3);
      let st = await sheetState(page);
      assert.deepEqual(st.voices, ['v1*', 'v2'], '只列讀者可用的音色（停用的不列），預設目前音色');
      assert.equal(st.rate, '1');
      assert.match(st.text, /音色/); assert.match(st.text, /語速/);
      assert.match(st.text, /語速只影響播放/);
      if (process.env.SHOT_DIR) { await page.waitForTimeout(500); await page.screenshot({ path: path.join(process.env.SHOT_DIR, 'desk-1-default.png') }); }

      await page.click('.tts-psheet .tts-voice-card:has(input[value="v2"]) label');
      await page.waitForFunction(() => !document.querySelector('.tts-psheet [data-ps="ok"]').disabled && /大小/.test(document.querySelector('.tts-psheet-kv').innerText) && !/計算中/.test(document.querySelector('.tts-psheet-kv').innerText), null, { timeout: 10000 });
      st = await sheetState(page);
      assert.deepEqual(st.voices, ['v1', 'v2*']);
      assert.equal(st.rate, '1.1', '沒自己選語速時跟著音色的預設語速');
      await page.click('.tts-psheet [data-psr="1.25"]');
      st = await sheetState(page);
      assert.equal(st.rate, '1.25');
      if (process.env.SHOT_DIR) { await page.waitForTimeout(300); await page.screenshot({ path: path.join(process.env.SHOT_DIR, 'desk-2-picked.png') }); }
      await page.click('.tts-psheet [data-ps="ok"]');
      await page.waitForFunction(() => { const l = JSON.parse(localStorage.getItem('mdWebview-tts-passages') || '[]'); return l.length === 1 && l[0].state === 'ready'; }, null, { timeout: 90000 });
      const rec = await page.evaluate(() => JSON.parse(localStorage.getItem('mdWebview-tts-passages'))[0]);
      assert.equal(rec.voice, 'v2'); assert.equal(rec.voiceName, '明月'); assert.equal(rec.rate, 1.25);
      assert.equal(rec.n, 2);
      // 段落的 sha 是明月的；慧音的同一段 sha 不同
      const shas = await page.evaluate(async (r) => {
        const q = async (voice) => (await (await fetch('/api/tts/resolve', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ path: r.path, voice, start: r.a, end: r.b, exact: false }) })).json()).sentences.filter(s => s.kind !== 'skip' && s.sha).map(s => s.sha);
        return { v1: await q('v1'), v2: await q('v2') };
      }, rec);
      assert.deepEqual(rec.shas, shas.v2, '存的是明月的音檔');
      assert.notDeepEqual(shas.v1, shas.v2);
      const cached = await page.evaluate(async (r) => { const c = await caches.open('mdwebview-tts-offline-v1'); const out = []; for (const s of r.shas) out.push(!!(await c.match(`/api/tts/audio/${s}`))); return out; }, rec);
      assert.ok(cached.every(Boolean), '明月的音檔都在離線快取');
      const prefs = await page.evaluate(() => JSON.parse(localStorage.getItem('mdWebview-tts-prefs') || '{}'));
      assert.notEqual(prefs.voice, 'v2', '一般朗讀的音色不跟著改');
      assert.ok(!prefs.rate, '一般朗讀的語速不跟著改');

      // 播放：用段落的音色與語速
      await page.waitForSelector('.tts-pmark.ready', { timeout: 8000 });
      await page.click('.tts-pmark');
      await page.click('.tts-pmenu [data-pm="play"]');
      await page.waitForFunction(() => /第 \d／2 句/.test((document.getElementById('ttsBar') || {}).innerText || ''), null, { timeout: 40000 });
      const play = await page.evaluate(() => ({ rate: document.getElementById('ttsRateOut').textContent, voice: document.getElementById('ttsVoiceBtn').textContent }));
      assert.equal(play.rate, '1.25 倍');
      assert.match(play.voice, /明月/);
      if (process.env.SHOT_DIR) { await page.waitForTimeout(300); await page.screenshot({ path: path.join(process.env.SHOT_DIR, 'desk-3-playing.png') }); }
      // 離線清單寫出音色與語速
      await page.evaluate(() => document.querySelector('[data-tts-act="close"]') && document.querySelector('[data-tts-act="close"]').click());
      const meta = await page.evaluate(() => { const m = document.querySelector('.offl-row .offl-m'); return m ? m.textContent : ''; });
      if (meta) assert.match(meta, /明月 1\.25×/);
      assert.deepEqual(errors, []);
    } finally { await ctx.close(); }
  });

  test('手機 375：面板在下方，音色與語速放得下（不橫向捲動）；取消不存', { skip, timeout: 60000 }, async (t) => {
    if (!browser) return t.skip('chromium 無法啟動');
    const ctx = await browser.newContext({ viewport: { width: 375, height: 812 }, isMobile: true, hasTouch: true, userAgent: 'Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.0 Mobile/15E148 Safari/604.1' });
    await ctx.addInitScript(() => { try { localStorage.setItem('mdWebview-tts-hint-seen', '1'); } catch (_) {} });
    const page = await ctx.newPage();
    const errors = [];
    page.on('pageerror', (e) => errors.push(String(e)));
    try {
      await openSheet(page, 0, 1);
      await page.waitForTimeout(400); // 等面板滑上來
      const box = await page.evaluate(() => { const s = document.querySelector('.tts-psheet'); const r = s.getBoundingClientRect(); return { left: r.left, right: r.right, bottom: r.bottom, sw: s.scrollWidth, cw: s.clientWidth, h: innerHeight }; });
      assert.ok(box.left >= 0 && box.right <= 375.5, JSON.stringify(box));
      assert.ok(box.sw <= box.cw + 1, `面板內不應橫向捲動：${JSON.stringify(box)}`);
      assert.ok(Math.abs(box.bottom - box.h) < 2, '手機面板貼在底部');
      const st = await sheetState(page);
      assert.deepEqual(st.voices, ['v1*', 'v2']);
      if (process.env.SHOT_DIR) { await page.waitForTimeout(500); await page.screenshot({ path: path.join(process.env.SHOT_DIR, 'phone375-1-default.png') }); }
      await page.click('.tts-psheet .tts-voice-card:has(input[value="v2"]) label');
      await page.waitForFunction(() => !document.querySelector('.tts-psheet [data-ps="ok"]').disabled && !/計算中/.test(document.querySelector('.tts-psheet-kv').innerText), null, { timeout: 10000 });
      await page.click('.tts-psheet [data-psr="0.9"]');
      if (process.env.SHOT_DIR) { await page.waitForTimeout(300); await page.screenshot({ path: path.join(process.env.SHOT_DIR, 'phone375-2-picked.png') }); }
      await page.click('.tts-psheet [data-ps="no"]');
      assert.equal(await page.evaluate(() => JSON.parse(localStorage.getItem('mdWebview-tts-passages') || '[]').length), 0);
      assert.deepEqual(errors, []);
    } finally { await ctx.close(); }
  });
});
