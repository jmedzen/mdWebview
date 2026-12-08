// 離線段落・訪客（2026-12-08）：後台沒開放訪客生成時，選到還沒生成的句子，
// 確認面板一開始就說要註冊或登入，按下去開登入視窗，不存半成品。
const { test, describe, before, after } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const http = require('http');
const { spawn } = require('node:child_process');

const ROOT_DIR = path.resolve(__dirname, '..');
const read = (f) => fs.readFileSync(path.join(ROOT_DIR, f), 'utf8');

describe('離線段落・訪客：結構', () => {
  const app = require('./helpers/frontend-src').readFrontendSrc();
  test('有還沒生成的句子、且訪客不能生成：先提示註冊或登入，不開始下載', () => {
    assert.match(app, /if \(ttsRt\.status && ttsRt\.status\.generateBlocked === 'login'\) await refreshTtsStatus\(true\);/);
    assert.match(app, /const blocked = \(\) => !!cur\.missing && !cur\.allIn && !!ttsRt\.status && ttsRt\.status\.generateBlocked === 'login';/);
    assert.match(app, /title: `需要\$\{join\}才能存這段`/);
    assert.match(app, /if \(blocked\(\)\) \{ openAccountAuth\('login', \{ desc: '登入後再選一次那段經文，就能存成離線朗讀。' \}\); return; \}/);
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
    if (req.method === 'POST') srv.calls = (srv.calls || 0) + 1;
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

describe('離線段落・訪客：瀏覽器', () => {
  const pw = loadPlaywright();
  const skip = !pw ? '未安裝 playwright' : false;
  let child = null; let port = 0; let tmp = ''; let browser = null; let fake = null;

  before(async () => {
    if (skip) return;
    try { browser = await pw.chromium.launch(); } catch (_) { browser = null; return; }
    fake = await startFakeAudio();
    tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'mdw-offline-guest-'));
    const md = path.join(tmp, 'md');
    fs.mkdirSync(path.join(md, '經'), { recursive: true });
    const paras = Array.from({ length: 4 }, (_, i) => `第${i + 1}段。一時，佛在舍衛國祇樹給孤獨園。`).join('\n\n');
    fs.writeFileSync(path.join(md, FILE), `# 測試經\n\n如是我聞：\n\n## 第二品\n\n${paras}\n`);
    fs.writeFileSync(path.join(tmp, 'config.json'), JSON.stringify({ admin: { username: 'admin', passwordHash: 'x' }, settings: { tts: {
      enabled: true, baseUrl: `http://127.0.0.1:${fake.address().port}`, model: 'drama3', defaultVoice: 'v1', seed: 1,
      guestGenerate: false, warmup: false, keepWarm: false, builtinLexicon: false,
      voices: [{ id: 'v1', voice: 'demo_3_woman', name: '慧音', tags: [], rate: 1, enabled: true }]
    } } }));
    const s = await startServer({
      MDW_DEPLOY_TARGET: 'web', PORT: '0', HOST: '127.0.0.1',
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

  test('訪客選還沒生成的段落 → 面板寫「需要註冊或登入」→ 按下去開登入視窗，清單裡沒有半成品', { skip, timeout: 90000 }, async (t) => {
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
      await page.waitForFunction(() => document.body.classList.contains('tts-enabled'), null, { timeout: 15000 });
      await page.evaluate(() => {
        const ps = [...document.querySelectorAll('#markdownBody p')].filter(p => /^第\d段/.test(p.textContent));
        const tn = (p) => { const w = document.createTreeWalker(p, NodeFilter.SHOW_TEXT); let n; while ((n = w.nextNode())) if (n.data.trim()) return n; return null; };
        const a = tn(ps[1]); const b = tn(ps[2]);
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
      assert.match(sheet, /需要註冊或登入才能存這段/, sheet);
      assert.match(sheet, /2 句還沒有朗讀音檔，要註冊會員並登入後才能生成/, sheet);
      assert.equal(await page.evaluate(() => document.querySelector('.tts-psheet [data-ps="ok"]').textContent), '註冊或登入');
      if (process.env.SHOT_DIR) await page.waitForTimeout(600);
      if (process.env.SHOT_DIR) await page.screenshot({ path: path.join(process.env.SHOT_DIR, 'guest-sheet-phone375.png') });
      await page.click('.tts-psheet [data-ps="ok"]');
      await page.waitForFunction(() => { const d = document.getElementById('accountAuthDesc'); return d && d.offsetParent !== null && /再選一次那段經文/.test(d.textContent); }, null, { timeout: 5000 });
      if (process.env.SHOT_DIR) await page.waitForTimeout(600);
      if (process.env.SHOT_DIR) await page.screenshot({ path: path.join(process.env.SHOT_DIR, 'guest-login-phone375.png') });
      assert.equal(await page.evaluate(() => JSON.parse(localStorage.getItem('mdWebview-tts-passages') || '[]').length), 0, '不應留下未完成的段落');
      assert.equal(fake.calls || 0, 0, "訪客不應叫朗讀伺服器生成");
      assert.deepEqual(errors, []);
    } finally { await ctx.close(); }
  });
});
