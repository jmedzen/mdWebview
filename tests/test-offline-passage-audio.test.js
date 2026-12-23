// 離線段落「下載音檔」（2026-12-08）：一段的多句朗讀接成一個檔下載。
// audio-join.js 把 m4a 的 AAC 幀直接重包裝（不重新編碼），句間塞靜音幀；格式不合時改解碼寫 WAV。
// 只用已存的音檔，不會叫伺服器重新生成；斷網也能下載。
const { test, describe, before, after } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const http = require('http');
const { spawn, spawnSync } = require('node:child_process');

const ROOT_DIR = path.resolve(__dirname, '..');
const read = (f) => fs.readFileSync(path.join(ROOT_DIR, f), 'utf8');
const AJ = require('../audio-join.js');

const HAS_FFMPEG = spawnSync('ffmpeg', ['-hide_banner', '-encoders'], { encoding: 'utf8' }).status === 0
  && spawnSync('ffprobe', ['-version']).status === 0;

/** 跟伺服器同一組參數做的 m4a（AAC-LC 64k 單聲道 44.1kHz）。 */
function makeM4a(dir, name, freq, sec) {
  const f = path.join(dir, `${name}.m4a`);
  const r = spawnSync('ffmpeg', ['-hide_banner', '-loglevel', 'error', '-y', '-f', 'lavfi', '-i', `sine=frequency=${freq}:duration=${sec}`,
    '-ar', '44100', '-ac', '1', '-c:a', 'aac', '-b:a', '64k', '-movflags', '+faststart', '-f', 'ipod', f]);
  assert.equal(r.status, 0, String(r.stderr));
  return fs.readFileSync(f);
}
function probe(file) {
  const r = spawnSync('ffprobe', ['-v', 'error', '-show_entries', 'format=duration:format_tags=title,album:stream=codec_name,sample_rate,channels', '-of', 'json', file], { encoding: 'utf8' });
  return JSON.parse(r.stdout);
}
function decodesClean(file) {
  const r = spawnSync('ffmpeg', ['-v', 'error', '-i', file, '-f', 'null', '-'], { encoding: 'utf8' });
  return r.status === 0 && !r.stderr.trim();
}
function silences(file) {
  const r = spawnSync('ffmpeg', ['-i', file, '-af', 'silencedetect=n=-50dB:d=0.1', '-f', 'null', '-'], { encoding: 'utf8' });
  return [...r.stderr.matchAll(/silence_duration: ([\d.]+)/g)].map(m => Number(m[1]));
}

describe('audio-join.js：接檔', () => {
  test('檔名：去掉不合法字元、限制長度', () => {
    assert.equal(AJ.safeFileName('金剛經・如是我聞：一時/佛在*舍衛國?'), '金剛經・如是我聞：一時 佛在 舍衛國');
    assert.equal(AJ.safeFileName('一'.repeat(80), 50), '一'.repeat(50) + '…');
    assert.equal(AJ.safeFileName('   '), '朗讀');
  });

  test('不是 m4a 就回傳 null（呼叫端改走 WAV）', () => {
    const wav = AJ.encodeWav(new Float32Array(100), 8000);
    assert.equal(AJ.joinM4a([wav]), null);
    assert.equal(AJ.joinM4a([]), null);
  });

  test('joinPcm：句間停頓、WAV 標頭', () => {
    const r = AJ.joinPcm([new Float32Array(1000).fill(0.5), new Float32Array(1000).fill(-0.5)], 1000, [500]);
    assert.equal(r.ext, 'wav');
    assert.equal(r.ms, 2500);
    const b = Buffer.from(r.bytes);
    assert.equal(b.toString('latin1', 0, 4), 'RIFF');
    assert.equal(b.readUInt32LE(24), 1000);
    assert.equal(b.readUInt32LE(40), 2500 * 2);
    assert.equal(b.readInt16LE(44 + 1200 * 2), 0, '停頓是靜音');
  });

  test('三個 m4a 接成一個：可正常解碼、長度＝各句＋停頓、句間有停頓、標籤寫進去', { skip: !HAS_FFMPEG && '沒有 ffmpeg' }, () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'mdw-aj-'));
    try {
      const clips = [makeM4a(dir, 'a', 440, 1.3), makeM4a(dir, 'b', 660, 0.8), makeM4a(dir, 'c', 880, 2.1)];
      const r = AJ.joinM4a(clips, [220, 480], { title: '測試段落', album: '測試經' });
      assert.ok(r, '應接成功');
      assert.equal(r.ext, 'm4a');
      const out = path.join(dir, 'out.m4a'); fs.writeFileSync(out, r.bytes);
      assert.ok(decodesClean(out), 'ffmpeg 解碼不應有錯誤');
      const p = probe(out);
      assert.equal(p.streams[0].codec_name, 'aac');
      assert.equal(Number(p.streams[0].sample_rate), 44100);
      assert.equal(p.format.tags.title, '測試段落');
      assert.equal(p.format.tags.album, '測試經');
      const dur = Number(p.format.duration);
      const parts = clips.map((c, i) => { const f = path.join(dir, `${'abc'[i]}.m4a`); return Number(probe(f).format.duration); });
      const want = parts.reduce((x, y) => x + y, 0) + 0.7;
      assert.ok(Math.abs(dur - want) < 0.12, `長度 ${dur} 應約 ${want}`);
      assert.ok(Math.abs(r.ms / 1000 - dur) < 0.05, `回報長度 ${r.ms} 要跟實際一致`);
      const sil = silences(out);
      assert.equal(sil.length, 2, `兩個停頓：${sil}`);
      assert.ok(sil[0] > 0.18 && sil[0] < 0.3 && sil[1] > 0.42 && sil[1] < 0.58, `停頓長度 ${sil}`);
      // 沒有 moov 在後（可邊下載邊播）：ftyp → moov → mdat
      const b = Buffer.from(r.bytes);
      assert.equal(b.toString('latin1', 4, 8), 'ftyp');
      assert.equal(b.toString('latin1', b.readUInt32BE(0) + 4, b.readUInt32BE(0) + 8), 'moov');
    } finally { fs.rmSync(dir, { recursive: true, force: true }); }
  });

  test('200 句也很快（不重新編碼）', { skip: !HAS_FFMPEG && '沒有 ffmpeg' }, () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'mdw-aj-'));
    try {
      const one = makeM4a(dir, 'x', 500, 4);
      const t0 = Date.now();
      const r = AJ.joinM4a(Array(200).fill(one), Array(199).fill(220));
      assert.ok(r && Date.now() - t0 < 3000, `花了 ${Date.now() - t0}ms`);
      const out = path.join(dir, 'big.m4a'); fs.writeFileSync(out, r.bytes);
      assert.ok(decodesClean(out));
    } finally { fs.rmSync(dir, { recursive: true, force: true }); }
  });

  test('取樣率不同的 m4a 不硬接（回傳 null）', { skip: !HAS_FFMPEG && '沒有 ffmpeg' }, () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'mdw-aj-'));
    try {
      const a = makeM4a(dir, 'a', 440, 1);
      const f = path.join(dir, 'b.m4a');
      spawnSync('ffmpeg', ['-v', 'error', '-y', '-f', 'lavfi', '-i', 'sine=duration=1', '-ar', '22050', '-ac', '1', '-c:a', 'aac', '-f', 'ipod', f]);
      assert.equal(AJ.joinM4a([a, fs.readFileSync(f)]), null);
    } finally { fs.rmSync(dir, { recursive: true, force: true }); }
  });
});

describe('離線段落「下載音檔」：結構', () => {
  const app = require('./helpers/frontend-src').readFrontendSrc();
  test('離線清單與頁邊記號選單都有「下載音檔」，只在存好的段落出現', () => {
    assert.match(app, /\(st === 'ready' \? `<button type="button" data-offl="save-audio"/);
    assert.match(app, /\(st === 'ready' \? '<button type="button" role="menuitem" data-pm="save-audio">下載音檔<\/button>' : ''\)/);
    assert.match(app, /if \(act === 'save-audio' && p\) return ttsPassageSaveAudio\(p\);/);
  });
  test('只用已存的音檔：先找離線快取，不呼叫生成 API', () => {
    const body = app.slice(app.indexOf('async function ttsPassageBuildAudio('), app.indexOf('async function ttsJoinDecoded('));
    assert.match(body, /await cache\.match\(url\)/);
    assert.doesNotMatch(body, /ttsEnsureFor|\/api\/tts\/(resolve|speak|synth|generate)/);
  });
  test('audio-join.js 在 app.js 之前載入、預快取、打包進映像', () => {
    const html = read('index.html');
    const aj = html.indexOf('<script type="text/lazy" src="audio-join.js?v=__APP_VERSION__"></script>');
    assert.ok(aj !== -1 && aj < html.indexOf('<script src="app.js?v=__APP_VERSION__" defer></script>'));
    assert.match(read('sw.js'), /'\/audio-join\.js',/);
    assert.match(read('Dockerfile'), / audio-join\.js /);
  });
});

// ── 瀏覽器實測 ─────────────────────────────────────────────────────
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
        srv.speechCalls = (srv.speechCalls || 0) + 1;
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

/** 把離線快取裡的句子換成正式站格式的 m4a（AAC-LC 64k 單聲道 44.1kHz），長短不一。 */
async function useM4aClips(page, shas, dir) {
  const clips = shas.map((_, i) => makeM4a(dir, `clip${i}`, 300 + i * 150, 1 + i * 0.4).toString('base64'));
  await page.evaluate(async ({ shas, clips }) => {
    const c = await caches.open('mdwebview-tts-offline-v1');
    for (let i = 0; i < shas.length; i++) {
      const bin = Uint8Array.from(atob(clips[i]), ch => ch.charCodeAt(0));
      await c.put(`/api/tts/audio/${shas[i]}`, new Response(bin, { headers: { 'Content-Type': 'audio/mp4', 'Content-Length': String(bin.length) } }));
    }
  }, { shas, clips });
}
const SHOTS = process.env.MDW_SHOTS_DIR || '';

for (const mode of ['m4a', 'wav']) {
  describe(`離線段落「下載音檔」：瀏覽器（${mode}）`, () => {
    const pw = loadPlaywright();
    const skip = !pw ? '未安裝 playwright' : (mode === 'm4a' && !HAS_FFMPEG ? '沒有 ffmpeg' : false);
    let child = null; let port = 0; let tmp = ''; let browser = null; let fake = null;

    before(async () => {
      if (skip) return;
      try { browser = await pw.chromium.launch({ env: { ...process.env, LANG: 'C.UTF-8' } }); } catch (_) { browser = null; return; } // 沒有 UTF-8 locale 時 Chromium 會把中文檔名換成 download
      fake = await startFakeAudio();
      tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'mdw-passage-audio-'));
      const md = path.join(tmp, 'md');
      fs.mkdirSync(path.join(md, '經'), { recursive: true });
      const paras = Array.from({ length: 6 }, (_, i) => `第${i + 1}段。一時，佛在舍衛國祇樹給孤獨園。`).join('\n\n');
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
        TTS_FFMPEG: 'off', // 雲端沙箱的 ffmpeg loudnorm 極慢；m4a 模式改在瀏覽器快取換成 ffmpeg 做好的 m4a（同正式站參數） TTS_EDGE_TTS: 'off', TTS_CACHE_DIR: path.join(tmp, 'tts-cache'), TTS_LEXICON_PATH: path.join(tmp, 'lex.txt'),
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

    test('存 3 句 → 斷網 → 離線分頁按「下載音檔」→ 得到一個檔，長度＝3 句＋停頓，沒有再叫生成', { skip, timeout: 150000 }, async (t) => {
      if (!browser) return t.skip('chromium 無法啟動');
      const ctx = await browser.newContext({ viewport: { width: 1280, height: 860 }, acceptDownloads: true });
      await ctx.addInitScript(() => { try { localStorage.setItem('mdWebview-tts-hint-seen', '1'); } catch (_) {} });
      const page = await ctx.newPage();
      const errors = [];
      page.on('pageerror', (e) => errors.push(String(e)));
      try {
        await page.goto(`http://127.0.0.1:${port}/?file=${encodeURIComponent(FILE)}`);
        await page.waitForSelector('#markdownBody p');
        await page.waitForFunction(() => navigator.serviceWorker && navigator.serviceWorker.controller, null, { timeout: 20000 });
        await page.waitForFunction(() => document.body.classList.contains('tts-enabled'), null, { timeout: 15000 });
        await page.evaluate(() => {
          const ps = [...document.querySelectorAll('#markdownBody p')].filter(p => /^第\d段/.test(p.textContent));
          const tn = (p) => { const w = document.createTreeWalker(p, NodeFilter.SHOW_TEXT); let n; while ((n = w.nextNode())) if (n.data.trim()) return n; return null; };
          const r = document.createRange(); r.setStart(tn(ps[1]), 4); r.setEnd(tn(ps[3]), 6);
          const sel = getSelection(); sel.removeAllRanges(); sel.addRange(r);
          const rect = r.getBoundingClientRect();
          document.dispatchEvent(new MouseEvent('mouseup', { bubbles: true, clientX: rect.left + 5, clientY: rect.top + 5 }));
        });
        await page.waitForSelector('#selectionSharePopup.visible', { timeout: 5000 });
        await page.click('#selectionMoreBtn');
        await page.click('#selectionOfflineBtn');
        await page.waitForSelector('.tts-psheet-wrap:not([hidden]) [data-ps="ok"]', { timeout: 10000 });
        await page.click('.tts-psheet [data-ps="ok"]');
        await page.waitForFunction(() => { const l = JSON.parse(localStorage.getItem('mdWebview-tts-passages') || '[]'); return l.length === 1 && l[0].state === 'ready'; }, null, { timeout: 90000 })
          .catch(async (e) => { throw new Error(`${e.message}\n${await page.evaluate(() => localStorage.getItem('mdWebview-tts-passages') + ' | ' + [...document.querySelectorAll('.toast-notification')].map(t => t.innerText).join('|'))}`); });
        const rec = await page.evaluate(() => JSON.parse(localStorage.getItem('mdWebview-tts-passages'))[0]);
        assert.equal(rec.n, 3);
        const calls = fake.speechCalls;
        if (mode === 'm4a') await useM4aClips(page, rec.shas, tmp);

        await ctx.setOffline(true);
        await page.evaluate(() => document.querySelectorAll('.toast-notification').forEach(t => t.remove()));
        // 桌機：右側欄「離線」分頁
        if (!(await page.isVisible('#spTabOffline'))) await page.click('#notesPanelBtn');
        await page.click('#spTabOffline');
        const host = '#notesPanelOffline';
        await page.waitForSelector(`${host} .offl-row .offl-more`);
        await page.click(`${host} .offl-row .offl-more`);
        await page.waitForSelector(`${host} [data-offl="save-audio"]`);
        if (SHOTS && mode === 'm4a') await page.screenshot({ path: path.join(SHOTS, 'desk-offline-pane.png') });
        const [dl] = await Promise.all([page.waitForEvent('download', { timeout: 20000 }), page.click(`${host} [data-offl="save-audio"]`)]);
        const name = dl.suggestedFilename();
        assert.match(name, new RegExp(`^測試經・.+\\.${mode}$`), name);
        const out = path.join(tmp, `dl.${mode}`); await dl.saveAs(out);
        assert.equal(fake.speechCalls, calls, '下載音檔不應再叫 TTS 生成');
        if (HAS_FFMPEG) {
          assert.ok(decodesClean(out), '下載的檔要能正常解碼');
          const p = probe(out);
          const dur = Number(p.format.duration);
          // 每句音長：第 2 段後半＋第 3 段＋第 4 段前半；這裡只檢查有 2 個停頓、長度合理
          assert.ok(dur > 3, `長度 ${dur}`);
          const sil = silences(out);
          assert.ok(sil.length >= 2, `句間停頓：${sil}`);
          if (mode === 'm4a') assert.equal(p.streams[0].codec_name, 'aac');
          else assert.equal(Number(p.streams[0].sample_rate), 24000);
        }
        await page.waitForSelector('.toast-notification.toast-success', { timeout: 5000 });
        assert.match(await page.evaluate(() => [...document.querySelectorAll('.toast-notification')].map(t => t.innerText).join('|')), /已下載音檔/);
        assert.deepEqual(errors, []);
      } finally { await ctx.close(); }
    });

    test('手機（能分享檔案）：合併後跳出「儲存／分享」面板，按下去把檔案交給系統分享', { skip: skip || (mode !== 'm4a' && 'm4a 跑一次就好'), timeout: 120000 }, async (t) => {
      if (!browser) return t.skip('chromium 無法啟動');
      const ctx = await browser.newContext({ viewport: { width: 375, height: 760 }, isMobile: true, hasTouch: true, deviceScaleFactor: 2, acceptDownloads: true,
        userAgent: 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.0 Mobile/15E148 Safari/604.1' });
      await ctx.addInitScript(() => {
        try { localStorage.setItem('mdWebview-tts-hint-seen', '1'); } catch (_) {}
        window.__toasts = [];
        new MutationObserver((ms) => { for (const m of ms) for (const n of m.addedNodes) if (n.classList && n.classList.contains('toast-notification')) window.__toasts.push(n.innerText || n.textContent); })
          .observe(document, { childList: true, subtree: true });
        navigator.canShare = (d) => !!(d && d.files && d.files.length);
        navigator.share = (d) => { window.__shared = d.files.map(f => ({ name: f.name, type: f.type, size: f.size })); return Promise.resolve(); };
      });
      const page = await ctx.newPage();
      const errors = [];
      page.on('pageerror', (e) => errors.push(String(e)));
      const logs = []; page.on('console', (m) => logs.push(m.text().slice(0, 200)));
      try {
        await page.goto(`http://127.0.0.1:${port}/?file=${encodeURIComponent(FILE)}`);
        await page.waitForSelector('#markdownBody p');
        await page.waitForFunction(() => { const l = JSON.parse(localStorage.getItem('mdWebview-tts-passages') || '[]'); return true; });
        // 上一個測試的 context 已關：重新存一段（同一台伺服器，音檔已在伺服器快取）
        await page.waitForFunction(() => document.body.classList.contains('tts-enabled'), null, { timeout: 15000 });
        await page.evaluate(() => {
          const ps = [...document.querySelectorAll('#markdownBody p')].filter(p => /^第\d段/.test(p.textContent));
          const tn = (p) => { const w = document.createTreeWalker(p, NodeFilter.SHOW_TEXT); let n; while ((n = w.nextNode())) if (n.data.trim()) return n; return null; };
          const r = document.createRange(); r.setStart(tn(ps[1]), 4); r.setEnd(tn(ps[3]), 6);
          const sel = getSelection(); sel.removeAllRanges(); sel.addRange(r);
          const rect = r.getBoundingClientRect();
          document.dispatchEvent(new MouseEvent('mouseup', { bubbles: true, clientX: rect.left + 5, clientY: rect.top + 5 }));
        });
        await page.waitForSelector('#selectionSharePopup.visible', { timeout: 5000 });
        await page.click('#selectionMoreBtn');
        await page.click('#selectionOfflineBtn');
        await page.waitForSelector('.tts-psheet-wrap:not([hidden]) [data-ps="ok"]', { timeout: 10000 });
        await page.click('.tts-psheet [data-ps="ok"]');
        await page.waitForFunction(() => { const l = JSON.parse(localStorage.getItem('mdWebview-tts-passages') || '[]'); return l.length === 1 && l[0].state === 'ready'; }, null, { timeout: 60000 });
        await useM4aClips(page, (await page.evaluate(() => JSON.parse(localStorage.getItem('mdWebview-tts-passages'))[0].shas)), tmp);
        await page.evaluate(() => document.querySelectorAll('.toast-notification').forEach(t => t.remove()));
        await page.click('#userMenuBtn'); await page.click('#userMenuLibraryBtn'); await page.click('#libraryTabOffline');
        await page.waitForSelector('#libraryOfflinePane:not([hidden]) .offl-row .offl-more');
        await page.click('#libraryOfflinePane .offl-row .offl-more');
        await page.waitForSelector('#libraryOfflinePane [data-offl="save-audio"]');
        if (SHOTS) await page.screenshot({ path: path.join(SHOTS, 'phone375-offline-pane.png') });
        await page.click('#libraryOfflinePane [data-offl="save-audio"]');
        await page.waitForFunction(() => /音檔準備好了/.test((document.querySelector('.tts-psheet-wrap:not([hidden]) .tts-psheet') || {}).innerText || ''), null, { timeout: 15000 })
          .catch(async (e) => { throw new Error(`${e.message}\n${await page.evaluate(() => [...document.querySelectorAll('.toast-notification')].map(t => t.innerText).join('|') )} errors=${errors.join('|')} toasts=${await page.evaluate(() => window.__toasts.join('|'))}`); });
        const sheet = await page.evaluate(() => document.querySelector('.tts-psheet').innerText);
        assert.match(sheet, /音檔準備好了/);
        assert.match(sheet, /\.m4a/);
        assert.match(sheet, /3 句/);
        await page.waitForTimeout(400);
        if (SHOTS) await page.screenshot({ path: path.join(SHOTS, 'phone375-share-sheet.png') });
        await page.click('.tts-psheet [data-ps="ok"]');
        await page.waitForFunction(() => window.__shared, null, { timeout: 5000 });
        const shared = await page.evaluate(() => window.__shared);
        assert.equal(shared.length, 1);
        assert.match(shared[0].name, /^測試經・.+\.m4a$/);
        assert.equal(shared[0].type, 'audio/mp4');
        assert.ok(shared[0].size > 1000);
        assert.deepEqual(errors, []);
      } finally { await ctx.close(); }
    });
  });
}
