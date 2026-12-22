/**
 * @file tests/test-split-view.test.js
 * 對讀：左右或上下同時開兩篇（split-view.js，2026-12-22）。
 * 純函式、接線、標頭直接測；版面與操作在真的瀏覽器測（這台機器開不了瀏覽器就略過）。
 */
'use strict';
const { test, describe, before, after } = require('node:test');
const { spawn } = require('node:child_process');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const V = require('../split-view.js');
const C = require('../sutra-names.js');
const { SECURITY_HEADERS } = require('../lib/constants');

const ROOT = path.resolve(__dirname, '..');
const read = (f) => fs.readFileSync(path.join(ROOT, f), 'utf8');
const src = read('split-view.js');
const app = read('app.js');
const css = read('style.css');
const html = read('index.html');

const A = '01-大正藏/T0235《金剛經》.md';
const B = '01-大正藏/T0237《金剛經》.md';

describe('網址', () => {
  test('讀出第二篇、行號與方向；沒有 with 就不是對讀', () => {
    assert.deepEqual(V.parseSplit(`?file=${encodeURIComponent(A)}&with=${encodeURIComponent(B)}&withline=12&split=tb`), { file: B, line: 12, dir: 'tb' });
    assert.deepEqual(V.parseSplit('?file=a.md&with=b.md&withline=x&split=斜'), { file: 'b.md', line: null, dir: null });
    for (const s of ['', '?file=a.md', '?file=a.md&with=', '?file=a.md&with=%20', '?split=lr']) assert.equal(V.parseSplit(s), null, s);
  });

  test('寫進網址再讀回來一樣；重複寫不會疊加；拿掉就回到單篇的網址', () => {
    const one = '/?file=01-大正藏/T0235《金剛經》.md&line=3#kp=2';
    const two = V.splitUrl(one, { file: B, line: 7 }, 'lr');
    assert.ok(two.endsWith('#kp=2'));
    assert.deepEqual(V.parseSplit(two.slice(1).split('#')[0]), { file: B, line: 7, dir: 'lr' });
    assert.equal(V.splitUrl(two, { file: B, line: 7 }, 'lr'), two);
    assert.equal(V.splitUrl(two, null, ''), one);
  });

  test('只有讀經與資料夾總覽的網址帶第二篇，首頁、搜尋、聽經不帶', () => {
    assert.match(V.splitUrl('/?dir=01', { file: B }, 'tb'), /&with=.*&split=tb$/);
    for (const u of ['/', '/?listen', '/?search=x', '/?verse=0123456789']) assert.equal(V.splitUrl(u, { file: B }, 'lr'), u);
  });

  test('經名裡的 &、?、# 不會弄壞網址', () => {
    const odd = '甲&乙?丙#丁/戊=己.md';
    const u = V.splitUrl('/?file=a.md', { file: odd }, 'lr');
    assert.equal(V.parseSplit(u.slice(1)).file, odd);
  });

  test('同一頁的兩種寫法算同一個網址（不多記一筆上一頁）', () => {
    assert.ok(V.sameUrl('http://x/?file=a%2Fb.md', 'http://x/?file=a/b.md'));
    assert.ok(V.sameUrl('http://x/?file=%E7%B6%93', 'http://x/?file=經'));
    assert.ok(!V.sameUrl('http://x/?file=a', 'http://x/?file=b'));
    assert.ok(!V.sameUrl('http://x/?q=%', 'http://x/?q=%25'));
  });
});

test('偏好：寬螢幕預設左右、窄螢幕預設上下，各記各的；壞資料用預設；比例夾在 20–80', () => {
  assert.deepEqual(V.normalizePrefs(null), { wide: 'lr', narrow: 'tb', lr: 50, tb: 50 });
  assert.deepEqual(V.normalizePrefs({ wide: 'tb', narrow: 'x', lr: 5, tb: '66.4' }), { wide: 'tb', narrow: 'tb', lr: 20, tb: 66 });
  assert.equal(V.clampPct(99), 80);
  assert.equal(V.clampPct(NaN), 50);
});

test('兩邊的叫法跟著方向', () => {
  assert.deepEqual(['a', 'b'].map(s => V.sideName(s, 'lr')), ['左邊', '右邊']);
  assert.deepEqual(['a', 'b'].map(s => V.sideName(s, 'tb')), ['上面', '下面']);
});

test('只有主頁放的那個內嵌頁才當第二篇；別的網站內嵌、讀不到上層都不算', () => {
  const parent = { mdwSplit: {} };
  assert.equal(V.detectPane({ parent, frameElement: { id: 'splitFrame' } }), true);
  assert.equal(V.detectPane({ parent, frameElement: { id: 'other' } }), false);
  assert.equal(V.detectPane({ parent: {}, frameElement: { id: 'splitFrame' } }), false);
  const top = { frameElement: null }; top.parent = top;
  assert.equal(V.detectPane(top), false);
  assert.equal(V.detectPane({ get parent() { throw new Error('cross-origin'); } }), false);
});

test('標頭：可以內嵌自己，別的網站仍不能內嵌本站', () => {
  const csp = SECURITY_HEADERS['Content-Security-Policy'];
  assert.match(csp, /frame-src 'self' https:\/\/challenges\.cloudflare\.com;/);
  assert.match(csp, /frame-ancestors 'self';/);
  assert.equal(SECURITY_HEADERS['X-Frame-Options'], 'SAMEORIGIN');
});

test('相關經論：經文有「對讀」鈕，整個資料夾沒有；名稱有跳脫', () => {
  const esc = (s) => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/"/g, '&quot;');
  const rel = { main: [{ path: 'a/甲"<', name: '甲"<' }], lectures: [{ folder: 'b', name: '乙', count: 3 }] };
  const out = C.relatedHtml(rel, esc, '', true);
  assert.equal(out.match(/data-rt-split=/g).length, 1);
  assert.ok(out.includes('data-rt-split="a/甲&quot;&lt;"'));
  assert.ok(!C.relatedHtml(rel, esc, '').includes('data-rt-split'));
});

describe('接線', () => {
  test('沒在對讀時，外層兩格不影響版面，對讀用的元件都藏著', () => {
    assert.match(css, /\.reader-split, \.split-a \{ display: contents; \}/);
    assert.match(css, /\.split-bar, \.split-divider, \.split-b, \.split-tools, \.split-target \{ display: none; \}/);
    for (const id of ['splitBarA', 'splitDivider', 'splitB', 'splitTools', 'splitTarget', 'splitPickerOverlay']) {
      assert.match(html, new RegExp(`<[^>]*id="${id}"[^>]*hidden`), `${id} 一開始要 hidden`);
    }
  });

  test('第二篇等主頁指定，不恢復上次閱讀、不記成「上次讀到哪裡」、不帶 ?file= 進站', () => {
    const init = app.slice(app.indexOf('async function init()'));
    assert.ok(init.indexOf('splitMod().paneBoot(); return;') < init.indexOf('takeThemeReloadSpot()'), '要在恢復閱讀位置之前就返回');
    assert.match(app, /if \(!splitMod\(\)\.isPane\) storage\.setJson\(STORAGE_KEYS\.LAST_READ_PROGRESS/);
    assert.match(src, /f\.src = '\/\?pane=1'/);
  });

  test('檔案樹與搜尋結果經過 openFromSidebar，對讀時可以開在另一邊', () => {
    assert.match(app, /MdwFileTree\.create\(\{[^}]*openFile: openFromSidebar/);
    assert.match(app, /openFromSidebar\(file, line/);
  });

  test('朗讀一次只有一邊出聲；手機抽屜打開時第二篇也不能操作', () => {
    assert.match(read('tts-player.js'), /if \(ttsRt\.playing && window\.mdwSplit\) window\.mdwSplit\.onTtsPlay\(\);/);
    assert.match(read('a11y-extra.js'), /second\.inert = open/);
  });

  test('分隔線可以用鍵盤，選經文的視窗由對話框管理看著', () => {
    assert.match(html, /id="splitDivider" role="separator" tabindex="0"[^>]*aria-valuenow="50"/);
    assert.match(html, /class="split-picker" role="dialog" aria-modal="true" aria-labelledby="splitPickerTitle"/);
    assert.match(app, /const MODAL_IDS = \[[^\]]*'splitPickerOverlay'/);
  });
});

// ── 真的瀏覽器 ─────────────────────────────────────────────

function loadPlaywright() {
  for (const m of ['playwright', '/opt/node22/lib/node_modules/playwright']) { try { return require(m); } catch (_) {} }
  return null;
}

function startServer(env, timeoutMs = 60000) {
  return new Promise((resolve, reject) => {
    const child = spawn(process.execPath, ['server.js'], { cwd: ROOT, env: { ...process.env, ...env }, stdio: ['ignore', 'pipe', 'pipe'] });
    let out = '';
    const timer = setTimeout(() => { child.kill('SIGKILL'); reject(new Error(`server not ready:\n${out}`)); }, timeoutMs);
    const onData = (chunk) => {
      out += chunk.toString();
      const m = out.match(/MDWEBVIEW_READY port=(\d+)/);
      if (m) { clearTimeout(timer); resolve({ child, port: Number(m[1]) }); }
    };
    child.stdout.on('data', onData);
    child.stderr.on('data', onData);
    child.once('exit', (code) => { clearTimeout(timer); reject(new Error(`server exited ${code}:\n${out}`)); });
  });
}

describe('瀏覽器實測', () => {
  let child, base, tmp, browser, why = '';
  const url = (split) => `${base}/?file=${encodeURIComponent(A)}&with=${encodeURIComponent(B)}&split=${split}`;

  before(async () => {
    const pw = loadPlaywright();
    if (!pw) { why = '未安裝 playwright'; return; }
    try { browser = await pw.chromium.launch(); } catch (_) { why = '這台機器沒有瀏覽器'; return; }
    tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'mdw-split-'));
    const md = path.join(tmp, 'md'), data = path.join(tmp, 'data');
    for (const [f, t] of [[A, '羅什譯'], [B, '流支譯']]) {
      fs.mkdirSync(path.dirname(path.join(md, f)), { recursive: true });
      fs.writeFileSync(path.join(md, f), `# ${t}\n\n` + Array.from({ length: 80 }, (_, i) => `${t}第 ${i + 1} 段。${'如是我聞。'.repeat(20)}`).join('\n\n') + '\n');
    }
    fs.mkdirSync(data, { recursive: true });
    fs.writeFileSync(path.join(data, 'config.json'), JSON.stringify({ settings: { mdRoot: md } }));
    const srv = await startServer({ PORT: '0', MDW_USER_DATA: data, MDW_DEPLOY_TARGET: 'linux-app' });
    child = srv.child; base = `http://127.0.0.1:${srv.port}`;
  });
  after(async () => {
    if (browser) await browser.close();
    if (child && child.exitCode === null) await new Promise((r) => { child.once('exit', r); child.kill('SIGTERM'); setTimeout(() => child.kill('SIGKILL'), 8000).unref(); });
    if (tmp) fs.rmSync(tmp, { recursive: true, force: true });
  });

  const open = async (split, viewport) => {
    const ctx = await browser.newContext({ viewport, serviceWorkers: 'block', locale: 'zh-TW' });
    const page = await ctx.newPage();
    page.errors = [];
    page.on('pageerror', (e) => page.errors.push(String(e)));
    await page.goto(url(split));
    await page.waitForFunction(() => /羅什譯/.test(document.getElementById('markdownBody').textContent));
    await page.frameLocator('#splitFrame').locator('#markdownBody', { hasText: '流支譯' }).waitFor();
    return page;
  };
  const boxes = (p) => p.evaluate(() => ['splitA', 'splitB', 'splitDivider'].map(id => { const r = document.getElementById(id).getBoundingClientRect(); return { x: r.left, y: r.top, w: r.width, h: r.height }; }));

  test('桌機左右：兩格並排、各自捲動，拖分隔線改大小', async (t) => {
    if (why) { t.skip(why); return; }
    const p = await open('lr', { width: 1280, height: 800 });
    const [a, b, d] = await boxes(p);
    assert.ok(Math.abs(a.w - b.w) < 3 && Math.abs(a.y - b.y) < 1 && b.x >= a.x + a.w, '左右各半');
    await p.evaluate(() => { document.getElementById('content').scrollTop = 900; });
    assert.equal(await p.frameLocator('#splitFrame').locator('#content').evaluate(e => e.scrollTop), 0);
    await p.mouse.move(d.x + d.w / 2, d.y + d.h / 2);
    await p.mouse.down();
    await p.mouse.move(d.x + d.w / 2 + 150, d.y + d.h / 2, { steps: 5 });
    await p.mouse.up();
    const [a2] = await boxes(p);
    assert.ok(a2.w > a.w + 120, '第一篇變寬');
    assert.deepEqual(p.errors, []);
    await p.context().close();
  });

  test('手機上下：兩格疊放、沒有東西超出畫面，標題列各有經名', async (t) => {
    if (why) { t.skip(why); return; }
    const p = await open('tb', { width: 390, height: 844 });
    const [a, b] = await boxes(p);
    assert.ok(b.y >= a.y + a.h && Math.abs(a.w - 390) < 1 && Math.abs(b.w - 390) < 1);
    assert.ok(a.h > 250 && b.h > 250, '每一格都讀得到幾行');
    assert.equal(await p.evaluate(() => document.documentElement.scrollWidth <= innerWidth && document.getElementById('appHeader').scrollWidth <= innerWidth), true);
    assert.ok(await p.locator('#splitBarA #headerActiveFile').isVisible());
    assert.ok(await p.frameLocator('#splitFrame').locator('#headerActiveFile').isVisible());
    await p.context().close();
  });
});
