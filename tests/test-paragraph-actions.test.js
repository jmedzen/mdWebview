/**
 * 這段的動作與「這段有筆記」（paragraph-actions.js，2026-12-18 VoiceOver 審計第三批 M2、L6）。
 * 純函式＋Playwright 手機模擬：不選字也能劃線、寫筆記、查辭典、朗讀，焦點都回得來。
 */
const { test, describe, before, after } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const os = require('os');
const { spawn } = require('child_process');

const ROOT = path.resolve(__dirname, '..');
const { splitSentences, findDictWords } = require('../paragraph-actions.js');

describe('這段的動作：純函式', () => {
  const cut = (t) => splitSentences(t).map(({ s, e }) => t.slice(s, e));
  test('分句：標點連同後引號；偈頌一行一句；沒有字的不算', () => {
    assert.deepEqual(cut('如是我聞。佛言：「善哉！善哉！」須菩提問'), ['如是我聞。', '佛言：「善哉！', '善哉！」', '須菩提問']);
    assert.deepEqual(cut('一切有為法\n如夢幻泡影\n\n……。'), ['一切有為法', '如夢幻泡影']);
    assert.deepEqual(cut(''), []);
  });
  test('辭典的詞：每處取最長、依出現順序、不重複、不取單字', () => {
    const sorted = ['佛', '般若', '般若波羅蜜', '波羅蜜', '須菩提'].sort().map(hw => ({ hw }));
    assert.deepEqual(findDictWords('佛告須菩提：般若波羅蜜，即非般若，須菩提！', sorted), ['須菩提', '般若波羅蜜', '般若']);
    assert.deepEqual(findDictWords('般若須菩提', sorted, 1), ['般若']);
    assert.deepEqual(findDictWords('般若', null), []);
  });
});

function loadPlaywright() { try { return require('playwright'); } catch (_) { return null; } }
function startServer(env) {
  return new Promise((resolve, reject) => {
    const child = spawn(process.execPath, ['server.js'], { cwd: ROOT, env: { ...process.env, ...env }, stdio: ['ignore', 'pipe', 'pipe'] });
    let out = '';
    const timer = setTimeout(() => { child.kill('SIGKILL'); reject(new Error(`server not ready:\n${out}`)); }, 60000);
    const onData = (c) => { out += c.toString(); const m = out.match(/MDWEBVIEW_READY port=(\d+)/); if (m) { clearTimeout(timer); resolve({ child, port: Number(m[1]) }); } };
    child.stdout.on('data', onData); child.stderr.on('data', onData);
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

/** 3 秒靜音（8 kHz、8-bit 單聲道） */
function silentWav() {
  const n = 24000; const h = Buffer.alloc(44);
  h.write('RIFF', 0); h.writeUInt32LE(36 + n, 4); h.write('WAVEfmt ', 8); h.writeUInt32LE(16, 16); h.writeUInt16LE(1, 20); h.writeUInt16LE(1, 22);
  h.writeUInt32LE(8000, 24); h.writeUInt32LE(8000, 28); h.writeUInt16LE(1, 32); h.writeUInt16LE(8, 34); h.write('data', 36); h.writeUInt32LE(n, 40);
  return Buffer.concat([h, Buffer.alloc(n, 128)]);
}

const FILE = '經/金剛經.md';
const BIG = '經/大經.md';
const P1 = '須菩提！諸菩薩摩訶薩應如是生清淨心。不應住色生心，應無所住而生其心。';

describe('這段的動作：瀏覽器實測', () => {
  const pw = loadPlaywright();
  let child = null; let port = 0; let tmp = ''; let browser = null;

  before(async () => {
    if (!pw) return;
    try { browser = await pw.chromium.launch(); } catch (_) { browser = null; return; }
    tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'mdw-para-'));
    const md = path.join(tmp, 'vault');
    fs.mkdirSync(path.join(md, '經'), { recursive: true });
    fs.mkdirSync(path.join(tmp, 'dicts'));
    fs.writeFileSync(path.join(md, FILE), `# 金剛經\n\n## 莊嚴淨土分\n\n${P1}\n\n凡所有相，皆是虛妄。\n\n- 外層第一項。\n  - 內層第一項。\n\n${'若人言如來有所說法即為謗佛'.repeat(45)}。\n`);
    let big = '# 大經\n\n';
    for (let i = 0; i < 1500; i++) big += `${i % 50 ? '' : `## 第${i / 50 + 1}品\n\n`}第${i}段，${'如是我聞一時佛在舍衛國祇樹給孤獨園'.repeat(5)}。\n\n`;
    fs.writeFileSync(path.join(md, BIG), big);
    fs.writeFileSync(path.join(tmp, 'dicts', '甲辭典.md'), '# 甲辭典\n\n## 須菩提\n\n佛十大弟子之一，解空第一。\n\n## 清淨心\n\n無疑之信心。\n\n## 菩薩\n\n求道之人。\n');
    ({ child, port } = await startServer({
      MDW_DEPLOY_TARGET: 'win-app', PORT: '0', HOST: '127.0.0.1',
      MDW_USER_DATA: tmp, CONFIG_PATH: path.join(tmp, 'config.json'), LOG_DIR: path.join(tmp, 'logs'), INDEX_DIR: path.join(tmp, 'index'),
      MD_ROOT: md, DICTIONARY_PATH: path.join(tmp, 'dicts'), DICTIONARY_ENABLED: 'true',
      MDW_RENDER_POOL_SIZE: '1', MDW_INDEX_POOL_SIZE: '1'
    }));
  });
  after(async () => {
    if (browser) await browser.close().catch(() => {});
    await stopServer(child);
    if (tmp) { try { fs.rmSync(tmp, { recursive: true, force: true }); } catch (_) {} }
  });

  async function openPage(t, { on = true, file = FILE, highlights = [], device = 'iPhone 13', tts = false } = {}) {
    if (!browser) { t.skip(pw ? '無法啟動 Chromium' : '未安裝 playwright'); return null; }
    const { defaultBrowserType, ...dev } = pw.devices[device] || {};
    const ctx = await browser.newContext({ ...(device ? dev : { viewport: { width: 1280, height: 800 } }), serviceWorkers: 'block' });
    t.after(() => ctx.close());
    await ctx.addInitScript(([o, h]) => {
      if (localStorage.getItem('seeded')) return;
      localStorage.setItem('seeded', '1');
      if (o) localStorage.setItem('mdWebview-user-para-actions', 'true');
      if (h.length) localStorage.setItem('mdWebview-user-highlights', JSON.stringify(h));
    }, [on, highlights]);
    const page = await ctx.newPage();
    page.errs = [];
    page.on('pageerror', e => { if (!/sandboxed/.test(e.message)) page.errs.push(e.message); });
    if (tts) await tts(ctx);
    await page.goto(`http://127.0.0.1:${port}/?file=${encodeURIComponent(file)}`, { waitUntil: 'networkidle' });
    return page;
  }
  const activeLabel = (page) => page.evaluate(() => { const e = document.activeElement; return (e && (e.getAttribute('aria-label') || e.id || e.tagName)) || ''; });
  const saved = (page) => page.evaluate(() => JSON.parse(localStorage.getItem('mdWebview-user-highlights') || '[]').map(h => ({ q: h.q, n: h.n || '', line: h.line })));
  const act = (page, name) => page.click(`#paraActDialog [data-act="${name}"]`);
  const openPara = (page, start) => page.locator(`.para-act-btn[aria-label^="這段的動作：${start}"]`).click();
  const note = (n) => ({ id: 'h1', filePath: FILE, line: 5, off: 4, q: '諸菩薩摩訶薩', pre: '須菩提！', suf: '應如是', c: 'r', ts: Date.now(), n, nAt: Date.now() });

  test('預設關閉；正文前的開關打開後每段都有按鈕，重新開頁仍在；不改正文文字', async (t) => {
    const page = await openPage(t, { on: false }); if (!page) return;
    assert.equal(await page.locator('.para-act-btn').count(), 0);
    const text = await page.evaluate(() => document.getElementById('markdownBody').textContent);
    await page.focus('#paraActToggle');
    await page.keyboard.press('Enter');
    assert.equal(await page.getAttribute('#paraActToggle', 'aria-pressed'), 'true');
    const labels = await page.$$eval('.para-act-btn', bs => bs.map(b => b.getAttribute('aria-label')));
    assert.deepEqual(labels.slice(0, 4), ['這段的動作：須菩提！諸菩薩摩訶薩…', '這段的動作：凡所有相，皆是虛妄。', '這段的動作：外層第一項。', '這段的動作：內層第一項。']);
    assert.equal(await page.evaluate(() => document.getElementById('markdownBody').textContent), text);
    await page.reload({ waitUntil: 'networkidle' });
    await page.waitForSelector('.para-act-btn');
    assert.equal(await page.isChecked('#settingParaActions'), true);
    assert.deepEqual(page.errs, []);
  });

  test('劃線整段、劃其中一句，焦點回到那一段的按鈕', async (t) => {
    const page = await openPage(t); if (!page) return;
    await openPara(page, '凡所有相');
    assert.equal(await page.evaluate(() => document.activeElement.id), 'paraActTitle');
    assert.equal(await page.locator('label[for="paraActScope"]').isHidden(), true, '只有一句就不用選範圍');
    await act(page, 'mark');
    assert.deepEqual(await saved(page), [{ q: '凡所有相，皆是虛妄。', n: '', line: 7 }]);
    await page.waitForFunction(() => /^已劃線：凡所有相/.test(document.getElementById('a11yLive').textContent));
    assert.match(await activeLabel(page), /^這段的動作：凡所有相/);
    await openPara(page, '須菩提');
    await page.selectOption('#paraActScope', '2');
    await act(page, 'mark');
    assert.ok((await saved(page)).some(h => h.q === '不應住色生心，應無所住而生其心。'));
    await openPara(page, '外層');
    await act(page, 'mark');
    assert.ok((await saved(page)).some(h => h.q === '外層第一項。'), '清單只算自己那一層');
    assert.deepEqual(page.errs, []);
  });

  test('整段太長：留在對話框說明，不劃線', async (t) => {
    const page = await openPage(t); if (!page) return;
    await openPara(page, '若人言');
    await act(page, 'mark');
    assert.match(await page.textContent('#paraActMsg'), /一次最多劃 500 個字/);
    assert.deepEqual(await saved(page), []);
  });

  test('寫筆記：按完成後焦點回到那一段，段落後面念得出「這段有筆記」；取消劃線提示就消失', async (t) => {
    const page = await openPage(t); if (!page) return;
    await openPara(page, '凡所有相');
    await act(page, 'note');
    await page.fill('#hlNoteText', '離相');
    await page.click('.hl-note-save');
    await page.waitForFunction(() => /^這段的動作：凡所有相/.test(document.activeElement.getAttribute('aria-label') || ''));
    assert.deepEqual(await saved(page), [{ q: '凡所有相，皆是虛妄。', n: '離相', line: 7 }]);
    assert.equal(await page.locator('.para-note-hint').getAttribute('aria-label'), '這段有筆記：離相');
    await openPara(page, '凡所有相');
    assert.equal(await page.locator('#paraActDialog [data-act="note"]').isHidden(), true);
    assert.match(await page.textContent('#paraActMarks'), /筆記：離相/);
    await page.click('[data-unmark]');
    await page.waitForFunction(() => !document.querySelector('.para-note-hint'));
    assert.deepEqual(await saved(page), []);
    assert.deepEqual(page.errs, []);
  });

  test('筆記提示不必打開按鈕就有；按了打開筆記，Esc 後回到提示；頁邊記號不給螢幕閱讀器', async (t) => {
    const page = await openPage(t, { on: false, highlights: [note('發心')], device: '' }); if (!page) return;
    const hint = page.locator('.para-note-hint');
    await hint.waitFor({ state: 'attached' });
    assert.equal(await hint.getAttribute('aria-label'), '這段有筆記：發心');
    assert.equal(await page.evaluate((s) => document.querySelector('.para-note-hint').parentElement.textContent.trim() === s, P1), true);
    assert.equal(await page.getAttribute('#hlNoteMarks', 'aria-hidden'), 'true');
    assert.equal(await page.getAttribute('.hl-note-mark', 'tabindex'), '-1');
    await hint.focus();
    await page.keyboard.press('Enter');
    assert.equal(await page.inputValue('#hlNoteText'), '發心');
    await page.keyboard.press('Escape');
    await page.waitForFunction(() => document.activeElement.classList.contains('para-note-hint'));
    assert.deepEqual(page.errs, []);
  });

  test('查辭典：列出這段有的詞，按了焦點到結果；關掉辭典回到那一段', async (t) => {
    const page = await openPage(t); if (!page) return;
    await openPara(page, '須菩提');
    await act(page, 'dict');
    await page.waitForSelector('#paraActWords button');
    assert.deepEqual(await page.$$eval('#paraActWords button', bs => bs.map(b => b.textContent)), ['須菩提', '菩薩', '清淨心']);
    await page.keyboard.press('Escape');
    assert.equal(await page.evaluate(() => document.activeElement.dataset.act), 'dict', '第一下 Esc 回上一層');
    await act(page, 'dict');
    await page.click('#paraActWords button:has-text("清淨心")');
    await page.waitForFunction(() => document.activeElement.classList.contains('dict-result-item'));
    assert.equal(await page.evaluate(() => document.activeElement.dataset.headword), '清淨心');
    await page.evaluate(() => { const b = document.querySelector('#dictSidebarClose, #dictCloseBtn, .dict-close-btn'); b.focus(); b.click(); });
    await page.waitForFunction(() => /^這段的動作：須菩提/.test(document.activeElement.getAttribute('aria-label') || ''));
    assert.deepEqual(page.errs, []);
  });

  test('從這一段開始朗讀：焦點到播放列；沒有音色時不顯示朗讀', async (t) => {
    const asked = [];
    const voice = { id: 'v1', name: '托瓦', tags: [], rate: 1, sample: null };
    const page = await openPage(t, { tts: async (ctx) => {
      await ctx.route('**/api/tts/status', r => r.fulfill({ json: { enabled: true, available: true, canGenerate: true, generateBlocked: '', voices: [voice], defaultVoice: 'v1', limits: { maxIds: 8, maxSelectionChars: 3000, maxSentenceChars: 100 }, format: 'wav', sampleText: '應無所住' } }));
      await ctx.route('**/api/tts/speak', r => r.fulfill({ json: { items: (JSON.parse(r.request().postData() || '{}').ids || []).map((_, i) => ({ state: 'ready', sha: 'a'.repeat(63) + (i % 10), ms: 3000 })) } }));
      await ctx.route('**/api/tts/audio/**', r => r.fulfill({ body: silentWav(), contentType: 'audio/wav' }));
      await ctx.route(/\/api\/tts\/doc/, r => { 
        asked.push(r.request().url());
        const text = '凡所有相，皆是虛妄。';
        return r.fulfill({ json: { path: FILE, title: '金剛經', layer: 1, guessed: false, total: 1, voice: 'v1', chapter: { i: 0, title: '', line: 1, from: 0, to: 1, chars: 10, layer: 1, count: 1 }, from: 0, to: 1, more: false, sentences: [{ i: 0, id: 's0', line: 7, endLine: 7, a: 0, b: text.length, kind: 'text', text }] } });
      });
    } }); if (!page) return;
    await openPara(page, '凡所有相');
    assert.equal(await page.textContent('#paraActDialog [data-act="read"]'), '從這一段開始朗讀');
    await act(page, 'read');
    await page.waitForFunction(() => document.activeElement.id === 'ttsPlayBtn', null, { timeout: 10000 });
    assert.ok(asked.some(u => /[?&]line=7\b/.test(u)), asked.join('\n'));
    const quiet = await openPage(t);
    await openPara(quiet, '凡所有相');
    assert.equal(await quiet.locator('#paraActDialog [data-act="read"]').isHidden(), true);
  });

  test('Esc 關閉對話框，焦點回到按鈕；Tab 不會跑到背後', async (t) => {
    const page = await openPage(t, { device: '' }); if (!page) return;
    await page.locator('.para-act-btn').first().focus();
    await page.keyboard.press('Enter');
    for (let i = 0; i < 14; i++) {
      await page.keyboard.press('Tab');
      assert.ok(await page.evaluate(() => document.activeElement === document.body || !!document.activeElement.closest('#paraActDialog')), `第 ${i + 1} 下 Tab`);
    }
    await page.keyboard.press('Escape');
    assert.equal(await page.evaluate(() => document.getElementById('paraActDialog').open), false);
    assert.match(await activeLabel(page), /^這段的動作：須菩提/);
  });

  test('大檔虛擬捲動：捲到新載入的段落也有按鈕', async (t) => {
    const page = await openPage(t, { file: BIG }); if (!page) return;
    await page.waitForSelector('.para-act-btn');
    await page.evaluate(() => { const c = document.getElementById('content'); c.scrollTop = c.scrollHeight * 0.6; });
    await page.waitForFunction(() => {
      const ps = [...document.querySelectorAll('#markdownBody p')].filter(p => { const r = p.getBoundingClientRect(); return r.bottom > 0 && r.top < innerHeight && /^第\d+段/.test(p.textContent.trim()); });
      return ps.length > 0 && parseInt(ps[0].textContent.trim().slice(1), 10) > 400 && ps.every(p => p.querySelector('.para-act-btn'));
    }, null, { timeout: 15000 });
    assert.deepEqual(page.errs, []);
  });
});
