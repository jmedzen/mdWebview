/**
 * @file tests/test-simple-mode.test.js
 * 字級的級距（上限 56）與簡易模式（simple-mode.js）：純函式、登記處、真瀏覽器流程。
 */
'use strict';
const { test, describe, before, after } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawn } = require('node:child_process');
const S = require('../simple-mode.js');

const ROOT = path.resolve(__dirname, '..');
const read = f => fs.readFileSync(path.join(ROOT, f), 'utf8');

describe('字級的級距', () => {
  const walk = (from, dir, simple, n) => { const out = []; let v = from; for (let i = 0; i < n; i++) { v = S.stepFont(v, dir, simple); out.push(v); } return out; };
  test('32 以前一次 1，之後 40、48、56 並停在 56', () => assert.deepEqual(walk(30, 1, false, 6), [31, 32, 40, 48, 56, 56]));
  test('縮小走同樣的級，32 以下一次 1，不小於 12', () => {
    assert.deepEqual(walk(56, -1, false, 4), [48, 40, 32, 31]);
    assert.deepEqual(walk(13, -1, false, 2), [12, 12]);
  });
  test('簡易模式只有五級', () => {
    assert.deepEqual(walk(16, 1, true, 6), [24, 32, 40, 48, 56, 56]);
    assert.deepEqual(walk(56, -1, true, 5), [48, 40, 32, 24, 24]);
  });
  test('後台與伺服器的上限一致', () => {
    assert.match(read('index.html'), /id="settingsFontSize" min="12" max="56"/);
    assert.match(read('server.js'), /Math\.min\(56, parseInt\(defaultFontSize\)\)/);
  });
});

describe('讀經清單', () => {
  const items = ['佛說觀無量壽佛經', '佛說阿彌陀經', '摩訶般若波羅蜜經', '金剛般若波羅蜜經', '般若波羅蜜多心經', '妙法蓮華經', '觀世音菩薩普門品', '地藏菩薩本願經', '藥師琉璃光如來本願功德經'].map((name, i) => ({ name, path: `${name}.md`, line: i + 1 }));
  test('常讀的六部排前面，其餘在「更多」', () => {
    const r = S.featuredSutras(items);
    assert.deepEqual(r.first.map(x => x.label), ['般若心經', '阿彌陀經', '金剛經', '普門品', '藥師經', '地藏經']);
    assert.equal(r.first[0].path, '般若波羅蜜多心經.md');
    assert.deepEqual(r.more.map(x => x.label), ['佛說觀無量壽佛經', '摩訶般若波羅蜜經', '妙法蓮華經']);
  });
  test('都對不上時列整個目錄；沒有資料不出錯', () => {
    assert.deepEqual(S.featuredSutras([{ name: '甲經', path: 'a.md' }]).first.map(x => x.label), ['甲經']);
    assert.deepEqual(S.featuredSutras(null), { first: [], more: [] });
  });
  test('按鈕上的短經名', () => assert.equal(S.shortTitle('T0251《般若波羅蜜多心經》.md'), '般若波羅蜜多心經'));
});

test('選單入口在專注模式的下一項', () => {
  const ids = [...read('index.html').matchAll(/<button type="button" class="user-menu-item[^"]*" id="(\w+)"/g)].map(m => m[1]);
  assert.equal(ids[ids.indexOf('focusModeBtn') + 1], 'simpleModeBtn');
});

let playwright = null;
try { playwright = require('playwright'); } catch (_) { /* 沒裝就跳過 */ }

describe('真瀏覽器', { skip: playwright ? false : '沒有 playwright' }, () => {
  const HEART = '01-大正藏/03般若部類/T0251《般若波羅蜜多心經》.md';
  let dir, child, base, browser, fake;
  /** 假的朗讀服務：每句回一段兩秒的 WAV。 */
  const wav = (() => {
    const n = 16000, h = Buffer.alloc(44), d = Buffer.alloc(n * 2);
    for (let i = 0; i < n; i++) d.writeInt16LE(Math.round(8000 * Math.sin(i / 5)), i * 2);
    h.write('RIFF', 0); h.writeUInt32LE(36 + d.length, 4); h.write('WAVEfmt ', 8); h.writeUInt32LE(16, 16); h.writeUInt16LE(1, 20); h.writeUInt16LE(1, 22);
    h.writeUInt32LE(8000, 24); h.writeUInt32LE(16000, 28); h.writeUInt16LE(2, 32); h.writeUInt16LE(16, 34); h.write('data', 36); h.writeUInt32LE(d.length, 40);
    return Buffer.concat([h, d]);
  })();
  const startFake = () => new Promise(resolve => {
    fake = require('node:http').createServer((req, res) => {
      const json = o => { res.writeHead(200, { 'Content-Type': 'application/json' }); res.end(JSON.stringify(o)); };
      const p = req.url.split('?')[0];
      if (p === '/health') return json({ status: 'ok' });
      if (p === '/v1/models') return json({ object: 'list', data: [{ id: 'drama3', task: 'tts', mode: 'offline', loaded: true }] });
      if (p === '/v1/audio/voices') return json({ voices: ['demo_3_woman'] });
      req.resume();
      req.on('end', () => { res.writeHead(200, { 'Content-Type': 'audio/wav', 'Content-Length': wav.length }); res.end(wav); });
    }).listen(0, '127.0.0.1', resolve);
  });
  before(async () => {
    dir = fs.mkdtempSync(path.join(os.tmpdir(), 'mdw-simple-'));
    await startFake();
    const put = (rel, body) => { const p = path.join(dir, 'md', rel); fs.mkdirSync(path.dirname(p), { recursive: true }); fs.writeFileSync(p, body); };
    const para = '\n\n觀自在菩薩，行深般若波羅蜜多時，照見五蘊皆空，度一切苦厄。';
    put(HEART, `# 般若波羅蜜多心經${para.repeat(20)}\n`);
    put('01-大正藏/16淨土宗部類/T0366《佛說阿彌陀經》.md', `# 佛說阿彌陀經${para.repeat(5)}\n`);
    put('01-大正藏/16淨土宗部類/T0360《佛說無量壽經》.md', `# 佛說無量壽經${para.repeat(5)}\n`);
    fs.mkdirSync(path.join(dir, 'user'));
    fs.writeFileSync(path.join(dir, 'user', 'config.json'), JSON.stringify({ settings: { mdRoot: path.join(dir, 'md'), siteName: '測試藏經', tts: {
      enabled: true, baseUrl: `http://127.0.0.1:${fake.address().port}`, model: 'drama3', defaultVoice: 'v1', seed: 1, guestGenerate: true, warmup: false, keepWarm: false, builtinLexicon: false,
      voices: [{ id: 'v1', voice: 'demo_3_woman', name: '慧音', tags: [], rate: 1, enabled: true }] } } }));
    base = await new Promise((resolve, reject) => {
      child = spawn(process.execPath, ['server.js'], { cwd: ROOT, stdio: ['ignore', 'pipe', 'pipe'], env: { ...process.env, PORT: '0', HOST: '127.0.0.1', MDW_DEPLOY_TARGET: 'linux-app', MDW_USER_DATA: path.join(dir, 'user'), CONFIG_PATH: path.join(dir, 'user', 'config.json'), MD_ROOT: path.join(dir, 'md'), LOG_DIR: path.join(dir, 'logs'), INDEX_DIR: path.join(dir, 'index'), TTS_FFMPEG: 'off', TTS_EDGE_TTS: 'off', TTS_CACHE_DIR: path.join(dir, 'tts-cache'), TTS_LEXICON_PATH: path.join(dir, 'lex.txt') } });
      let out = '';
      const timer = setTimeout(() => reject(new Error('server not ready:\n' + out)), 60000);
      const on = c => { out += c; const m = out.match(/MDWEBVIEW_READY port=(\d+)/); if (m) { clearTimeout(timer); resolve(`http://127.0.0.1:${m[1]}`); } };
      child.stdout.on('data', on); child.stderr.on('data', on);
    });
    browser = await playwright.chromium.launch({ args: ['--autoplay-policy=no-user-gesture-required'] });
  });
  after(async () => {
    if (browser) await browser.close();
    if (child) { child.kill('SIGKILL'); }
    if (fake) fake.close();
    if (dir) fs.rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
  });

  async function open(opts, prefs = {}, url = '/?home=1') {
    const ctx = await browser.newContext({ serviceWorkers: 'block', ...opts });
    await ctx.addInitScript(p => { if (sessionStorage.seeded) return; sessionStorage.seeded = '1'; for (const k of Object.keys(p)) localStorage.setItem(k, p[k]); }, prefs);
    const page = await ctx.newPage();
    const errors = [];
    page.on('pageerror', e => errors.push(String(e)));
    await page.goto(base + url);
    await page.waitForFunction(() => document.querySelectorAll('#fileTree .tree-item-row').length > 0);
    return { ctx, page, errors };
  }
  const font = page => page.evaluate(() => localStorage.getItem('mdWebview-user-fontsize'));
  const PHONE = { viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true };

  for (const [name, opts] of [['手機', PHONE], ['桌面', { viewport: { width: 1280, height: 800 } }]]) {
    test(`${name}：開啟、讀經、字大、回首頁、重新整理仍在、回到完整版`, async () => {
      const { ctx, page, errors } = await open(opts, { 'mdWebview-user-fontsize': '18' });
      assert.equal(await page.locator('#simpleHome').isVisible(), false);
      await page.click('#userMenuBtn');
      await page.click('#simpleModeBtn');
      await page.waitForSelector('#simpleRead', { state: 'visible' });
      assert.equal(await page.evaluate(() => localStorage.getItem('mdWebview-user-simplemode')), '1');
      assert.equal(await font(page), '40');
      assert.equal(await page.locator('#simpleResume').isVisible(), false, '沒讀過就沒有接著讀');
      assert.equal(await page.locator('#appHeader').isVisible(), false);
      assert.equal(await page.locator('.simple-site').textContent(), '測試藏經');

      await page.click('#simpleRead');
      await page.click('#simpleList button:has-text("般若心經")');
      await page.waitForSelector('#markdownBody p');
      await page.click('#simpleTop [data-simple-font="1"]');
      await page.click('#simpleTop [data-simple-font="1"]');
      assert.equal(await font(page), '56');
      assert.equal(await page.locator('#simpleTop [data-simple-font="1"]').isDisabled(), true);
      const m = await page.evaluate(() => ({ p: getComputedStyle(document.querySelector('#markdownBody p')).fontSize, ui: getComputedStyle(document.documentElement).getPropertyValue('--ui-font-scale'), over: document.documentElement.scrollWidth - innerWidth }));
      assert.equal(m.p, '56px');
      assert.ok(Number(m.ui) <= 1.5, `介面放大倍率 ${m.ui}`);
      assert.ok(m.over <= 0, '沒有左右捲動');

      await page.click('#simpleHomeBtn');
      await page.waitForSelector('#simpleResume', { state: 'visible' });
      assert.equal(await page.locator('#simpleResumeName').textContent(), '般若波羅蜜多心經');

      await page.goto(base + '/');
      await page.waitForSelector('#simpleResume', { state: 'visible' });
      assert.equal(await page.locator('#markdownBody').isVisible(), false, '開站先到簡易首頁');
      await page.click('#simpleResume');
      await page.waitForSelector('#markdownBody p');
      await page.goBack();
      await page.waitForSelector('#simpleRead', { state: 'visible' });

      await page.click('#simpleLeave');
      await page.waitForSelector('#homeSearchInput', { state: 'visible' });
      assert.equal(await font(page), '18', '完整版字級照舊');
      assert.equal(await page.evaluate(() => localStorage.getItem('mdWebview-user-simplemode')), null);
      assert.deepEqual(errors, []);
      await ctx.close();
    });
  }

  test('找經：打常用名稱找得到；手機返回鍵回到簡易首頁', async () => {
    const { ctx, page } = await open(PHONE, { 'mdWebview-user-simplemode': '1' });
    await page.click('#simpleFind');
    await page.fill('#simpleFindInput', '阿彌陀');
    await page.waitForSelector('#simpleFindResults button:has-text("佛說阿彌陀經")');
    assert.equal(await page.evaluate(() => getComputedStyle(document.getElementById('simpleFindInput')).fontSize), '32px');
    await page.fill('#simpleFindInput', '不存在的經');
    assert.match(await page.locator('#simpleFindResults').textContent(), /找不到/);
    await page.goBack();
    await page.waitForSelector('#simpleRead', { state: 'visible' });
    await ctx.close();
  });
  /** 進簡易模式打開心經。 */
  async function openHeart(opts) {
    const r = await open(opts, { 'mdWebview-user-simplemode': '1' });
    await r.page.click('#simpleRead');
    await r.page.click('#simpleList button:has-text("般若心經")');
    await r.page.waitForSelector('#markdownBody p');
    return r;
  }
  for (const [name, opts] of [['手機', PHONE], ['桌面', { viewport: { width: 1280, height: 800 } }]]) {
    test(`${name}：念給我聽用完整的播放器，不顯示正在念的句子；停止後按鈕回來`, async () => {
      const { ctx, page, errors } = await openHeart(opts);
      assert.equal(await page.locator('#ttsBar').isVisible(), false);
      await page.click('#simplePlay');
      await page.waitForSelector('#ttsBar', { state: 'visible' });
      await page.waitForFunction(() => document.getElementById('ttsSubtitle').textContent, null, { timeout: 15000 });
      assert.equal(await page.locator('#ttsSubtitle').isVisible(), false);
      assert.equal(await page.locator('#simpleBar').isVisible(), false, '下面只有一排');
      await page.click('#ttsExpandBtn');
      assert.equal(await page.locator('#ttsPanel').isVisible() || await page.locator('#ttsSeek').isVisible(), true);
      assert.equal(await page.locator('#ttsSubtitle').isVisible(), false, '展開也不顯示');
      await page.locator('#ttsCloseBtn').click();
      await page.waitForSelector('#simplePlay', { state: 'visible' });
      assert.equal(await page.locator('#ttsBar').isVisible(), false);
      assert.deepEqual(errors, []);
      await ctx.close();
    });
  }
  test('書籤：閱讀時加，首頁的書籤打得開，再按一次移除', async () => {
    const { ctx, page, errors } = await openHeart(PHONE);
    await page.click('#simpleMark');
    assert.equal(await page.locator('#simpleMarkText').textContent(), '已加書籤');
    await page.click('#simpleHomeBtn');
    await page.click('#simpleBookmarks');
    await page.click('#simpleBookmarkList button:has-text("般若波羅蜜多心經")');
    await page.waitForSelector('#markdownBody p');
    await page.click('#simpleMark');
    assert.equal(await page.locator('#simpleMarkText').textContent(), '加書籤');
    await page.goBack();
    await page.waitForSelector('#simpleBookmarkList .simple-note', { state: 'visible' });
    assert.deepEqual(errors, []);
    await ctx.close();
  });
  test('離線朗讀：從清單存整部，斷網後按一下就念', async () => {
    const { ctx, page, errors } = await openHeart(PHONE);
    await page.click('#simpleHomeBtn');
    await page.click('#simpleOffline');
    assert.match(await page.locator('#simpleOfflineList').textContent(), /還沒有存好的經/);
    await page.click('#simpleOfflineList [data-offl="whole"]');
    await page.click('.tts-psheet [data-ps="ok"]');
    await page.waitForFunction(() => Object.keys(JSON.parse(localStorage.getItem('mdWebview-tts-offline') || '{}')).length === 1, null, { timeout: 60000 });
    await page.click('#toastStack button:has-text("查看")');
    await page.waitForSelector('#simpleOfflineList [data-offl="play-whole"]', { state: 'visible' });
    await ctx.setOffline(true);
    await page.click('#simpleOfflineList [data-offl="play-whole"]');
    await page.waitForSelector('#ttsBar', { state: 'visible' });
    await page.waitForFunction(() => document.body.classList.contains('tts-active') && !document.getElementById('ttsBar').classList.contains('is-error') && document.getElementById('ttsSubtitle').textContent, null, { timeout: 15000 });
    assert.deepEqual(errors, []);
    await ctx.close();
  });
  test('分享網址：第一次打開就是簡易模式並記住；離開後網址不再帶參數', async () => {
    const { ctx, page, errors } = await open({ ...PHONE, userAgent: playwright.devices['iPhone 13'].userAgent }, { 'mdWebview-user-fontsize': '18' }, '/?simple=1');
    await page.waitForSelector('#simpleRead', { state: 'visible' });
    assert.equal(await font(page), '40');
    assert.match(await (await page.request.get(base + '/?simple=1')).text(), /og:title" content="測試藏經（大字簡易版）"/);
    await page.goto(base + '/');
    await page.waitForSelector('#simpleRead', { state: 'visible' });
    assert.equal(new URL(page.url()).search, '?simple=1', '網址列可以直接複製');
    await page.click('#simpleRead');
    await page.click('#simpleList button:has-text("般若心經")');
    await page.waitForSelector('#markdownBody p');
    await page.click('#simpleHomeBtn');
    assert.equal(new URL(page.url()).search, '?simple=1');
    await page.evaluate(() => { navigator.share = d => { window.shared = d; return Promise.resolve(); }; });
    await page.click('#simpleShare');
    assert.equal(await page.evaluate(() => window.shared.url), base + '/?simple=1');
    await page.click('#simpleLeave');
    await page.waitForSelector('#homeSearchInput', { state: 'visible' });
    assert.equal(new URL(page.url()).search, '');
    assert.equal(await font(page), '18');
    await page.reload();
    await page.waitForSelector('#appHeader', { state: 'visible' }); // 重新整理仍是完整版
    assert.deepEqual(errors, []);
    await ctx.close();
  });
  test('分享網址加 file：直接用簡易模式開那部經', async () => {
    const { ctx, page } = await open(PHONE, {}, '/?simple=1&file=' + encodeURIComponent(HEART));
    await page.waitForSelector('#markdownBody p');
    assert.equal(await page.locator('#simpleHomeBtn').isVisible(), true);
    await ctx.close();
  });
  test('更多的經可以展開', async () => {
    const { ctx, page } = await open(PHONE, { 'mdWebview-user-simplemode': '1' });
    await page.click('#simpleRead');
    await page.click('#simpleMore');
    assert.equal(await page.locator('#simpleMoreList button:has-text("佛說無量壽經")').isVisible(), true);
    await ctx.close();
  });
  test('完整版字級 56：選單與側欄不超過 32 時的大小', async () => {
    const at = async (size) => {
      const { ctx, page } = await open({ viewport: { width: 1280, height: 800 } }, { 'mdWebview-user-fontsize': size }, '/?file=' + encodeURIComponent(HEART));
      await page.waitForSelector('#markdownBody p');
      await page.click('#userMenuBtn');
      const r = await page.evaluate(() => ['#simpleModeBtn', '#fileTree .tree-item-row', '#markdownBody p'].map(s => getComputedStyle(document.querySelector(s)).fontSize));
      await ctx.close();
      return r;
    };
    const a = await at('32'), b = await at('56');
    assert.deepEqual(b.slice(0, 2), a.slice(0, 2));
    assert.equal(b[2], '56px');
  });
});
