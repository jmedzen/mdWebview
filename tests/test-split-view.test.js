/**
 * @file tests/test-split-view.test.js
 * 對讀：左右或上下同時開兩篇或三篇（split-view.js，2026-12-22）。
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
const M = require('../split-menu.js');
const F = require('../split-search.js');
const T = require('../title-card.js');
const { SECURITY_HEADERS } = require('../lib/constants');

const ROOT = path.resolve(__dirname, '..');
const read = (f) => fs.readFileSync(path.join(ROOT, f), 'utf8');
const src = read('split-view.js');
const app = read('app.js');
const css = read('style.css');
const html = read('index.html');

const A = '01-大正藏/T0235《金剛經》.md';
const B = '01-大正藏/T0237《金剛經》.md';
const D = '01-大正藏/T0251《心經》.md';

describe('網址', () => {
  test('讀出第二篇、行號與方向；沒有 with 就不是對讀', () => {
    assert.deepEqual(V.parseSplit(`?file=${encodeURIComponent(A)}&with=${encodeURIComponent(B)}&withline=12&split=tb`), { files: [{ file: B, line: 12 }], dir: 'tb' });
    assert.deepEqual(V.parseSplit('?file=a.md&with=b.md&withline=x&split=斜'), { files: [{ file: 'b.md', line: null }], dir: null });
    for (const s of ['', '?file=a.md', '?file=a.md&with=', '?file=a.md&with=%20', '?split=lr']) assert.equal(V.parseSplit(s), null, s);
  });

  test('寫進網址再讀回來一樣；重複寫不會疊加；拿掉就回到單篇的網址', () => {
    const one = '/?file=01-大正藏/T0235《金剛經》.md&line=3#kp=2';
    const two = V.splitUrl(one, [{ file: B, line: 7 }], 'lr');
    assert.ok(two.endsWith('#kp=2'));
    assert.deepEqual(V.parseSplit(two.slice(1).split('#')[0]), { files: [{ file: B, line: 7 }], dir: 'lr' });
    assert.equal(V.splitUrl(two, [{ file: B, line: 7 }], 'lr'), two);
    assert.equal(V.splitUrl(two, null, ''), one);
  });

  test('只有讀經與資料夾總覽的網址帶第二篇，首頁、搜尋、聽經不帶', () => {
    assert.match(V.splitUrl('/?dir=01', [{ file: B }], 'tb'), /&with=.*&split=tb$/);
    for (const u of ['/', '/?listen', '/?search=x', '/?verse=0123456789']) assert.equal(V.splitUrl(u, [{ file: B }], 'lr'), u);
  });

  test('經名裡的 &、?、# 不會弄壞網址', () => {
    const odd = '甲&乙?丙#丁/戊=己.md';
    const u = V.splitUrl('/?file=a.md', [{ file: odd }, { file: odd }], 'lr');
    assert.deepEqual(V.parseSplit(u.slice(1)).files.map(x => x.file), [odd, odd]);
  });

  test('第三篇用 with2；少了第二篇就往前補；改回兩篇時 with2 要拿掉；多的不理', () => {
    const three = V.splitUrl('/?file=a.md', [{ file: B }, { file: D, line: 5 }], 'lr');
    assert.match(decodeURIComponent(three), /&with=[^&]+&with2=[^&]+&with2line=5&split=lr$/);
    assert.deepEqual(V.parseSplit(three.slice(1)), { files: [{ file: B, line: null }, { file: D, line: 5 }], dir: 'lr' });
    assert.ok(!V.splitUrl(three, [{ file: B }], 'lr').includes('with2'));
    assert.equal(V.splitUrl(three, null, ''), '/?file=a.md');
    assert.deepEqual(V.parseSplit('?file=a.md&with2=c.md').files, [{ file: 'c.md', line: null }]);
    assert.equal(V.parseSplit('?with=b&with2=c&with3=d').files.length, 2);
  });

  test('同一頁的兩種寫法算同一個網址（不多記一筆上一頁）', () => {
    assert.ok(V.sameUrl('http://x/?file=a%2Fb.md', 'http://x/?file=a/b.md'));
    assert.ok(V.sameUrl('http://x/?file=%E7%B6%93', 'http://x/?file=經'));
    assert.ok(!V.sameUrl('http://x/?file=a', 'http://x/?file=b'));
    assert.ok(!V.sameUrl('http://x/?q=%', 'http://x/?q=%25'));
  });
});

test('偏好：寬螢幕預設左右、窄螢幕預設上下，各記各的；壞資料用預設；比例夾在 20–80', () => {
  const three = { wide3: null, mid3: null, lr3: [34, 33, 33], tb3: [34, 33, 33] };
  assert.deepEqual(V.normalizePrefs(null), { wide: 'lr', narrow: 'tb', lr: 50, tb: 50, ...three });
  assert.deepEqual(V.normalizePrefs({ wide: 'tb', narrow: 'x', lr: 5, tb: '66.4' }), { wide: 'tb', narrow: 'tb', lr: 20, tb: 66, ...three });
  assert.equal(V.clampPct(99), 80);
  assert.equal(V.clampPct(NaN), 50);
});

test('每一格的叫法跟著方向與篇數', () => {
  assert.deepEqual([0, 1].map(s => V.sideName(s, 2, 'lr')), ['左邊', '右邊']);
  assert.deepEqual([0, 1].map(s => V.sideName(s, 2, 'tb')), ['上面', '下面']);
  assert.deepEqual([0, 1, 2].map(s => V.sideName(s, 3, 'lr')), ['左邊', '中間', '右邊']);
  assert.deepEqual([0, 1, 2].map(s => V.sideName(s, 3, 'tb')), ['上面', '中間', '下面']);
});

test('三格的比例：加起來 100；一條分隔線只動它兩旁的兩格；太小或壞資料就平均', () => {
  assert.deepEqual(V.evenSizes(2), [50, 50]);
  assert.deepEqual(V.evenSizes(3), [34, 33, 33]);
  assert.deepEqual(V.normalizeSizes([40, 40, 20], 3), [40, 40, 20]);
  for (const bad of [null, [50, 50], [70, 20, 10], [40, 40, 40], [33.3, 33.3, 33.4], 'x']) assert.deepEqual(V.normalizeSizes(bad, 3), [34, 33, 33]);
  assert.deepEqual(V.moveDivider([34, 33, 33], 1, 40), [34, 40, 26]);
  assert.deepEqual(V.moveDivider([34, 33, 33], 1, 999), [34, 46, 20]);
  assert.deepEqual(V.moveDivider([34, 33, 33], 0, -5), [20, 47, 33]);
  assert.deepEqual(V.moveDivider([50, 50], 0, 95), [80, 20]);
});

test('手機最多兩篇：認得手機，也認得自稱 Mac 的 iPad 與要求電腦版網站的手機', () => {
  const MAC = 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 Version/18.0 Safari/605.1.15';
  const phone = [
    ['iPhone', { ua: 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) Mobile/15E148', touch: 5, screenMin: 393 }],
    ['iPhone 要求電腦版網站', { ua: MAC, touch: 5, screenMin: 440 }],
    ['Android 手機', { ua: 'Mozilla/5.0 (Linux; Android 15; Pixel 9) Chrome/140.0 Mobile Safari/537.36', touch: 5, screenMin: 412 }],
    ['Android 手機要求電腦版網站', { ua: 'Mozilla/5.0 (X11; Linux x86_64) Chrome/140.0 Safari/537.36', touch: 5, screenMin: 412 }]
  ];
  const big = [
    ['iPad 自稱 Mac', { ua: MAC, touch: 5, screenMin: 820 }],
    ['iPad mini', { ua: 'Mozilla/5.0 (iPad; CPU OS 18_0 like Mac OS X) Mobile/15E148', touch: 5, screenMin: 744 }],
    ['Android 平板', { ua: 'Mozilla/5.0 (Linux; Android 15; SM-X710) Chrome/140.0 Safari/537.36', touch: 5, screenMin: 800 }],
    ['Mac', { ua: MAC, touch: 0, screenMin: 900 }],
    ['觸控筆電', { ua: 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) Chrome/140.0 Safari/537.36', touch: 10, screenMin: 768 }],
    ['讀不到資料', {}]
  ];
  for (const [n, d] of phone) assert.equal(V.isPhoneDevice(d), true, n);
  for (const [n, d] of big) assert.equal(V.isPhoneDevice(d), false, n);
});

test('上次讀到哪裡：幾處紀錄取最新、而且有行號的那一筆', () => {
  assert.equal(V.lastReadLine([{ line: 10, ts: 5 }, undefined, { line: 40, ts: 9 }]), 40);
  assert.equal(V.lastReadLine([{ line: 10, ts: 5 }, { line: null, ts: 9 }, { line: 0, ts: 10 }, null]), 10);
  assert.equal(V.lastReadLine([null, undefined]), null);
});

test('重開時要接回的對讀：第一篇對得上才算；壞資料、沒有第二篇都不算；最多三篇', () => {
  const raw = (o) => JSON.stringify({ a: A, files: [B, D], dir: 'tb', room: '000', busy: false, ...o });
  assert.deepEqual(V.parseLast(raw(), A), { files: [{ file: B, line: null }, { file: D, line: null }], dir: 'tb', room: '000', busy: false });
  assert.equal(V.parseLast(raw(), B), null);
  for (const bad of [null, '', '{', 'null', '[]', raw({ files: [] }), raw({ files: 'x' }), raw({ files: [null, 3] })]) assert.equal(V.parseLast(bad, A), null);
  assert.equal(V.parseLast(raw({ files: [B, D, A] }), A).files.length, 2);
  assert.equal(V.parseLast(raw({ dir: '斜' }), A).dir, null);
});

test('只有主頁放的內嵌頁才當對讀的一篇；別的網站內嵌、讀不到上層都不算', () => {
  const parent = { mdwSplit: {} };
  const frame = (c) => ({ classList: { contains: (x) => x === c } });
  assert.equal(V.detectPane({ parent, frameElement: frame('split-frame') }), true);
  assert.equal(V.detectPane({ parent, frameElement: frame('other') }), false);
  assert.equal(V.detectPane({ parent: {}, frameElement: frame('split-frame') }), false);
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

describe('兩篇的同一品', () => {
  test('從標題認出品名；一般句子不算', () => {
    const want = { '佛國品第一': '佛國品', '維摩詰經 問疾品第五（筆錄）': '問疾品', '維摩詰所說經弟子品第三': '弟子品', '持經功德品': '持經功德品', '明此品來意': '', '明此品及下四品來意': '', '卷上': '' };
    for (const [h, name] of Object.entries(want)) assert.equal(M.pinName(h), name, h);
  });
  test('讀到哪一品往回找；另一篇品名不同就沒有', () => {
    const a = [{ h: '卷上', line: 5 }, { h: '佛國品第一', line: 10 }, { h: '弟子品第三', line: 50 }];
    assert.equal(M.pinAt(a, 49).name, '佛國品');
    assert.equal(M.pinAt(a, 50).name, '弟子品');
    assert.equal(M.pinAt(a, 1).name, '佛國品', '還在開頭：算第一品');
    assert.equal(M.pinAt([{ h: '序', line: 1 }], 9), null);
    assert.equal(M.findPin([{ h: '維摩詰經弟子品第三', line: 70 }], '弟子品'), 70);
    assert.equal(M.findPin([{ h: '善權品第二', line: 30 }], '方便品'), 0);
  });
});

test('兩篇一起搜尋：走完一篇走下一篇，最後繞回；數字寫明各有幾處', () => {
  assert.deepEqual(F.step([2, 3], 0, 1, 1), { at: 1, i: 0, wrapped: false });
  assert.deepEqual(F.step([2, 0, 1], 0, 1, 1), { at: 2, i: 0, wrapped: false });
  assert.deepEqual(F.step([2, 3], 1, 2, 1), { at: 0, i: 0, wrapped: true });
  assert.deepEqual(F.step([2, 3], 0, 0, -1), { at: 1, i: 2, wrapped: false });
  assert.equal(F.step([0, 0], 0, 0, 1), null);
  assert.equal(F.label(['左邊', '右邊'], [7, 3], 0, 1), '左邊 2/7・右邊 3');
  assert.equal(F.label(['左邊'], [7], 0, 1), '2/7');
  assert.equal(F.label(['左邊'], [0], 0, 0), '0/0');
});

test('標題列的小字：編號與譯者，同名的經分得出來', () => {
  const want = { '姚秦天竺三藏鳩摩羅什譯': '鳩摩羅什譯', '元魏天竺三藏菩提流支譯': '菩提流支譯', '吳月氏優婆塞支謙譯': '支謙譯', '後秦釋僧肇撰': '釋僧肇撰', '大唐三藏法師玄奘奉　詔譯': '玄奘譯', '彌勒菩薩說　三藏法師玄奘奉　詔譯': '玄奘譯', '龍樹菩薩造　梵志青目釋　姚秦三藏鳩摩羅什譯': '鳩摩羅什譯' };
  for (const [l, name] of Object.entries(want)) assert.equal(T.bylineOf(['No. 1', '某經', l, '如是我聞：']), name);
  assert.equal(T.bylineOf(['某經', '佛告須菩提：如是，如來說。']), '');
  assert.equal(T.subLabel({ tag: 'T0235', byline: '鳩摩羅什譯' }), 'T0235・鳩摩羅什譯');
  assert.equal(T.subLabel({ tag: '', byline: '', meta: { author: '玅境長老', form: '筆錄' }, folder: '維摩詰經' }), '講記・玅境長老');
  assert.equal(T.subLabel({ tag: '', byline: '', meta: {}, folder: '維摩詰經' }), '維摩詰經');
});

describe('接線', () => {
  test('沒在對讀時，外層兩格不影響版面，對讀用的元件都藏著', () => {
    assert.match(css, /\.reader-split, \.split-a \{ display: contents; \}/);
    assert.match(css, /\.split-bar, \.split-divider, \.split-b, \.split-tools, \.split-target \{ display: none; \}/);
    for (const id of ['splitBarA', 'splitTools', 'splitAdd', 'splitTarget', 'splitPickerOverlay']) {
      assert.match(html, new RegExp(`<[^>]*id="${id}"[^>]*hidden`), `${id} 一開始要 hidden`);
    }
    assert.ok(!/class="split-(?:b|divider)"/.test(html), '第二篇起的格子與分隔線對讀時才建立');
  });

  test('第二篇等主頁指定，不恢復上次閱讀、不記成「上次讀到哪裡」、不帶 ?file= 進站', () => {
    const init = app.slice(app.indexOf('async function init()'));
    assert.ok(init.indexOf('splitMod().paneBoot(); return;') < init.indexOf('restoreReadProgress('), '要在恢復閱讀位置之前就返回');
    assert.match(init, /splitMod\(\)\.isPane \? null : takeThemeReloadSpot\(\)/, '內嵌頁不取走主頁換主題時記的位置');
    assert.match(app, /if \(!splitMod\(\)\.isPane\) storage\.setJson\(STORAGE_KEYS\.LAST_READ_PROGRESS/);
    assert.match(src, /f\.src = '\/\?pane=1'/);
  });

  test('檔案樹與搜尋結果經過 openFromSidebar，對讀時可以開在另一邊', () => {
    assert.match(app, /MdwFileTree\.create\(\{[^}]*openFile: openFromSidebar/);
    assert.match(app, /openFromSidebar\(file, line/);
  });

  test('朗讀一次只有一篇出聲；手機抽屜打開時其他篇也不能操作', () => {
    assert.match(read('tts-player.js'), /if \(ttsRt\.playing && window\.mdwSplit\) window\.mdwSplit\.onTtsPlay\(\);/);
    assert.match(read('a11y-extra.js'), /querySelectorAll\('\.split-b'\)\) el\.inert = open/);
  });

  // 2026-12-22 使用者回報：滑到分隔線上沒有動態。原本亮起的規則優先度輸給平常的樣子，灰色把手反而變成底色、看不見
  test('分隔線滑過去、拖拉、鍵盤焦點時，和側邊欄把手一樣亮起整條強調色線；左右、上下都有', () => {
    const sec = css.slice(css.indexOf('/* 分隔線：看起來細'), css.indexOf('body.split-dragging { user-select'));
    const side = css.slice(css.indexOf('/* ── §10 Resize Handle'), css.indexOf('/* ── §11 Content Area'));
    const motion = /transition: (opacity [^;]+);/;
    assert.equal(motion.exec(sec)[1], motion.exec(side)[1], '動態和側邊欄把手相同');
    assert.match(sec, /\.split-divider::after \{[^}]*background: var\(--accent\); opacity: 0;/);
    assert.match(sec, /body\.split-on \.split-divider:is\(:hover, :focus-visible, \.active\)::after \{ opacity: 1; box-shadow: 0 0 10px var\(--accent-dim\); \}/);
    assert.match(sec, /body\.split-lr \.split-divider:is\(:hover, :focus-visible, \.active\)::after \{ transform: translateX\(-50%\) scaleY\(1\); \}/);
    assert.match(sec, /body\.split-tb \.split-divider:is\(:hover, :focus-visible, \.active\)::after \{ transform: translateY\(-50%\) scaleX\(1\); \}/);
    const states = [...sec.replace(/\/\*[\s\S]*?\*\//g, '').matchAll(/^.*:(?:hover|focus-visible).*\{/gm)].map(m => m[0]);
    assert.ok(states.length >= 3);
    for (const r of states) assert.match(r, /^body\.split-(on|lr|tb) /, `優先度會輸給平常的樣子：${r}`);
  });

  test('分隔線可以用鍵盤，選經文的視窗由對話框管理看著', () => {
    assert.match(src, /div\.tabIndex = 0;[\s\S]{0,120}setAttribute\('role', 'separator'\)/);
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
  const url = (split, third) => `${base}/?file=${encodeURIComponent(A)}&with=${encodeURIComponent(B)}${third ? `&with2=${encodeURIComponent(D)}` : ''}&split=${split}`;

  before(async () => {
    const pw = loadPlaywright();
    if (!pw) { why = '未安裝 playwright'; return; }
    try { browser = await pw.chromium.launch(); } catch (_) { why = '這台機器沒有瀏覽器'; return; }
    tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'mdw-split-'));
    const md = path.join(tmp, 'md'), data = path.join(tmp, 'data');
    for (const [f, t] of [[A, '羅什譯'], [B, '流支譯'], [D, '玄奘譯']]) {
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

  const open = async (split, viewport, { third = false, ...device } = {}) => {
    const ctx = await browser.newContext({ viewport, ...device, serviceWorkers: 'block', locale: 'zh-TW' });
    const page = await ctx.newPage();
    page.errors = [];
    page.on('pageerror', (e) => page.errors.push(String(e)));
    await page.goto(url(split, third));
    await page.waitForFunction(() => /羅什譯/.test(document.getElementById('markdownBody').textContent));
    await page.frameLocator('.split-frame >> nth=0').locator('#markdownBody', { hasText: '流支譯' }).waitFor();
    return page;
  };
  const boxes = (p) => p.evaluate(() => ['#splitA', '.split-b', '.split-divider'].map(s => { const r = document.querySelector(s).getBoundingClientRect(); return { x: r.left, y: r.top, w: r.width, h: r.height }; }));

  test('桌機左右：兩格並排、各自捲動，拖分隔線改大小', async (t) => {
    if (why) { t.skip(why); return; }
    const p = await open('lr', { width: 1280, height: 800 });
    const [a, b, d] = await boxes(p);
    assert.ok(Math.abs(a.w - b.w) < 3 && Math.abs(a.y - b.y) < 1 && b.x >= a.x + a.w, '左右各半');
    await p.evaluate(() => { document.getElementById('content').scrollTop = 900; });
    assert.equal(await p.frameLocator('.split-frame >> nth=0').locator('#content').evaluate(e => e.scrollTop), 0);
    await p.mouse.move(d.x + d.w / 2, d.y + d.h / 2);
    await p.mouse.down();
    await p.mouse.move(d.x + d.w / 2 + 150, d.y + d.h / 2, { steps: 5 });
    await p.mouse.up();
    const [a2] = await boxes(p);
    assert.ok(a2.w > a.w + 120, '第一篇變寬');
    assert.deepEqual(p.errors, []);
    await p.context().close();
  });

  test('打開對讀的經文，回到上次讀到的地方：選一篇、對讀網址、換第一篇；指定行號或關掉記住進度就不回', async (t) => {
    if (why) { t.skip(why); return; }
    // 第 n 段在第 2n+1 行
    const newCtx = async (extra = {}) => {
      const ctx = await browser.newContext({ viewport: { width: 1280, height: 800 }, serviceWorkers: 'block', locale: 'zh-TW' });
      const list = [[A, 61], [B, 81], [D, 41]].map(([f, line]) => ({ filePath: f, fileName: f.split('/').pop(), pct: 50, line, ts: Date.now() - 60000 }));
      await ctx.addInitScript((items) => {
        if (localStorage.getItem('seeded')) return;
        for (const k of Object.keys(items)) localStorage.setItem(k, items[k]);
      }, { seeded: '1', 'mdWebview-user-recentfiles': JSON.stringify(list), ...extra });
      return ctx;
    };
    // 畫面最上面看得到的是第幾段
    const topPara = (f) => f.evaluate(() => {
      const c = document.getElementById('content'), y = c.getBoundingClientRect().top;
      const p = [...document.querySelectorAll('#markdownBody p')].find(e => e.getBoundingClientRect().top >= y - 2);
      return Number((/第 (\d+) 段/.exec(p ? p.textContent : '') || [])[1]);
    });
    const settle = async (f, want, msg) => {
      let got;
      for (let i = 0; i < 40; i++) { got = await topPara(f).catch(() => null); if (got === want) break; await new Promise(r => setTimeout(r, 150)); }
      await new Promise(r => setTimeout(r, 900)); // 之後補算版面、記進度，都不能再把它帶走
      assert.equal(await topPara(f), want, msg);
    };
    const paneOf = async (p, text) => {
      await p.frameLocator('.split-frame >> nth=0').locator('#markdownBody', { hasText: text }).waitFor();
      return p.frames().find(f => f !== p.mainFrame() && f.parentFrame() === p.mainFrame());
    };

    let ctx = await newCtx();
    let p = await ctx.newPage();
    await p.goto(url('lr'));
    await settle(await paneOf(p, '流支譯'), 40, '對讀網址：第二篇');
    await settle(p.mainFrame(), 30, '對讀網址：第一篇');
    // 第二格換一篇
    const pick = async (slot, name) => {
      if (slot) await p.frameLocator('.split-frame').locator('.header-right [data-split-act="menu"]').click();
      else await p.click('#splitBarA [data-split-act="menu"]');
      await p.click('[data-split-menu="pick"]');
      await p.locator(`#splitPickerList [data-split-pick="${name}"]`).first().click();
    };
    await pick(1, D);
    await settle(await paneOf(p, '玄奘譯'), 20, '換第二篇');
    await pick(0, B);
    await settle(p.mainFrame(), 40, '換第一篇');
    await p.close();

    // 沒有往下讀，再打開還在同一段，不會一次比一次往後
    await new Promise(r => setTimeout(r, 1000));
    p = await ctx.newPage();
    await p.goto(url('lr'));
    await settle(await paneOf(p, '流支譯'), 40, '再開一次：第二篇');
    await settle(p.mainFrame(), 30, '再開一次：第一篇');
    await ctx.close();

    await new Promise(r => setTimeout(r, 1000));
    ctx = await newCtx();
    p = await ctx.newPage();
    await p.goto(url('lr').replace('&split', '&withline=21&split'));
    await settle(await paneOf(p, '流支譯'), 10, '指定行號照指定的');
    await ctx.close();

    await new Promise(r => setTimeout(r, 1000));
    ctx = await newCtx({ 'mdWebview-user-readprogress': 'false' });
    p = await ctx.newPage();
    await p.goto(url('lr'));
    await settle(await paneOf(p, '流支譯'), 1, '關掉記住進度：第二篇從頭');
    await settle(p.mainFrame(), 1, '關掉記住進度：第一篇從頭');
    await ctx.close();
  });

  test('關掉重開、開新分頁：兩篇、三篇對讀都接回來，各在原來的位置；結束對讀後不再接回；三篇被中斷過先開兩篇', async (t) => {
    if (why) { t.skip(why); return; }
    const wait = (ms) => new Promise(r => setTimeout(r, ms));
    const topPara = (f) => f.evaluate(() => {
      const c = document.getElementById('content'), y = c.getBoundingClientRect().top;
      const p = [...document.querySelectorAll('#markdownBody p')].find(e => e.getBoundingClientRect().top >= y - 2);
      return p ? p.textContent.slice(0, 12).split(' 段')[0] : '';
    }).catch(() => '');
    const texts = async (p) => { const out = []; for (const f of [p.mainFrame(), ...p.frames().filter(x => x.parentFrame() === p.mainFrame())]) out.push(await topPara(f)); return out; };
    const settle = async (p, want, msg) => {
      for (let i = 0; i < 60 && String(await texts(p)) !== String(want); i++) await wait(150);
      await wait(900);
      assert.deepEqual(await texts(p), want, msg);
    };
    // 無畫面的瀏覽器換分頁、關掉都不會切到背景，自己補上這個通知
    const hide = (p) => p.evaluate(() => { Object.defineProperty(document, 'visibilityState', { value: 'hidden', configurable: true }); document.dispatchEvent(new Event('visibilitychange')); });
    const phone = { viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true, screen: { width: 390, height: 844 } };
    const ipad = { viewport: { width: 1180, height: 820 }, hasTouch: true, screen: { width: 1180, height: 820 } };
    for (const [name, dev, third] of [['手機兩篇', phone, false], ['電腦兩篇', { viewport: { width: 1280, height: 800 } }, false], ['iPad 三篇', ipad, true]]) {
      const ctx = await browser.newContext({ ...dev, serviceWorkers: 'block', locale: 'zh-TW' });
      let p = await ctx.newPage();
      await p.goto(url('lr', third));
      const names = ['羅什譯', '流支譯', '玄奘譯'].slice(0, third ? 3 : 2);
      await settle(p, names.map(n => `${n}第 1`), `${name}：第一次`);
      const frames = [p.mainFrame(), ...p.frames().filter(x => x.parentFrame() === p.mainFrame())];
      for (const [i, f] of frames.entries()) await f.evaluate((n) => {
        const c = document.getElementById('content'), el = document.querySelectorAll('#markdownBody p')[n];
        c.scrollTop += el.getBoundingClientRect().top - c.getBoundingClientRect().top - 30;
      }, 20 + i * 10);
      await wait(1500);
      const read = await texts(p);
      assert.ok(read.every(x => !/第 1$/.test(x)), `${name}：都往下讀了 ${read}`);
      // 開新分頁（舊的還開著），再全部關掉重開
      await hide(p);
      let q = await ctx.newPage();
      await q.goto(base + '/');
      await settle(q, read, `${name}：新分頁`);
      assert.match(q.url(), third ? /&with=.*&with2=.*&split=/ : /&with=.*&split=/);
      await hide(q);
      await p.close(); await q.close();
      await wait(1000);
      p = await ctx.newPage();
      p.errors = []; p.on('pageerror', (e) => p.errors.push(String(e)));
      await p.goto(base + '/');
      await settle(p, read, `${name}：重開`);
      assert.deepEqual(p.errors, []);
      if (third) {
        // 上次開著三篇時被系統中斷：記號還在，先開兩篇
        const kept = await p.evaluate(() => localStorage.getItem('mdw-split-last'));
        assert.equal(JSON.parse(kept).busy, true);
        await p.close();
        q = await ctx.newPage();
        await q.goto(base + '/user-guide.js');
        await q.evaluate((v) => localStorage.setItem('mdw-split-last', v), kept);
        await wait(1000);
        await q.goto(base + '/');
        await settle(q, read.slice(0, 2), `${name}：中斷過`);
        p = q;
      }
      // 自己結束對讀：之後只開一篇
      await p.evaluate(() => window.mdwSplit.closeSplit());
      await wait(800);
      await p.close();
      p = await ctx.newPage();
      await p.goto(base + '/');
      await p.waitForFunction(() => /羅什譯/.test(document.getElementById('markdownBody').textContent));
      await wait(500);
      assert.equal(await p.locator('.split-b').count(), 0, `${name}：結束後不接回`);
      await ctx.close();
      await wait(1000);
    }
  });

  test('側邊欄開著、收起，兩篇、三篇，左右、上下：滑到分隔線上都亮起整條線', async (t) => {
    if (why) { t.skip(why); return; }
    for (const split of ['lr', 'tb']) {
      const p = await open(split, { width: 1440, height: 900 }, { third: true });
      await p.locator('.split-divider').nth(1).waitFor();
      for (const collapsed of [false, true]) {
        if (await p.evaluate(() => document.getElementById('sidebar').classList.contains('collapsed')) !== collapsed) await p.click('#sidebarToggle');
        await p.waitForTimeout(400);
        for (const i of [0, 1]) {
          await p.mouse.move(5, 5);
          await p.locator('.split-divider').nth(i).hover();
          await p.waitForTimeout(400);
          const [opacity, len, full] = await p.locator('.split-divider').nth(i).evaluate((e, lr) => {
            const c = getComputedStyle(e, '::after'), r = e.getBoundingClientRect();
            return [c.opacity, parseFloat(lr ? c.height : c.width), lr ? r.height : r.width];
          }, split === 'lr');
          assert.equal(opacity, '1', `${split} 第 ${i + 1} 條，側邊欄${collapsed ? '收起' : '開著'}`);
          assert.ok(Math.abs(len - full) < 1);
        }
      }
      await p.context().close();
    }
  });

  // 最上面看得到的那一行，和它離頂端多遠
  const spot = (f) => f.evaluate(() => {
    const c = document.getElementById('content').getBoundingClientRect();
    const a = [...document.querySelectorAll('#markdownBody .line-anchor')].find(e => e.getBoundingClientRect().bottom > c.top + 2);
    return `${document.querySelector('#headerActiveFile .active-file-sub').textContent} ${a.dataset.line}@${Math.round(a.getBoundingClientRect().top - c.top)}`;
  });
  const spots = async (p) => { const r = [await spot(p.mainFrame())]; for (const h of await p.$$('.split-frame')) r.push(await spot(await h.contentFrame())); return r; };
  const until = async (fn, want, msg) => { let got; for (let i = 0; i < 50; i++) { got = await fn().catch((e) => String(e)); if (JSON.stringify(got) === JSON.stringify(want)) break; await new Promise(r => setTimeout(r, 150)); } assert.deepEqual(got, want, msg); };

  test('對調、放大再回來、關閉再復原：每一篇都停在原來那一行', async (t) => {
    if (why) { t.skip(why); return; }
    const p = await open('lr', { width: 1280, height: 800 });
    const pane = await (await p.$('.split-frame')).contentFrame();
    await p.evaluate(() => { document.getElementById('content').scrollTop = 2030; });
    await pane.evaluate(() => { document.getElementById('content').scrollTop = 3110; });
    await p.waitForTimeout(500);
    const was = await spots(p), other = was.slice().reverse();
    await p.click('.split-swap');
    await until(() => spots(p), other, '對調一次');
    await p.waitForTimeout(1700);
    assert.deepEqual(await spots(p), other, '之後也沒跑掉');
    await p.click('.split-swap');
    await until(() => spots(p), was, '對調兩次');
    await p.waitForTimeout(1700);
    await p.click('#splitBarA [data-split-act="menu"]');
    await p.click('[data-split-menu="zoom"]');
    assert.equal(await p.locator('.split-b').evaluate(e => getComputedStyle(e).visibility), 'hidden');
    await p.waitForTimeout(700);
    await p.click('#splitBarA [data-split-act="unzoom"]');
    await until(() => spots(p), was, '放大再回來');
    // 關第一篇：第二篇補上來；復原後兩篇都回來
    await p.click('#splitBarA [data-split-act="close"]');
    await until(() => p.evaluate(() => document.body.classList.contains('split-on')), false);
    await p.click('.toast-action-btn');
    await until(() => spots(p), was, '復原');
    assert.deepEqual(p.errors, []);
    await p.context().close();
  });

  test('電腦：每一格的留白與行寬一樣，內嵌頁沒有自己的 ☰、放大鏡、蓮花；側欄寫明是哪一篇', async (t) => {
    if (why) { t.skip(why); return; }
    const p = await open('tb', { width: 1600, height: 900 });
    const pane = await (await p.$('.split-frame')).contentFrame();
    const w = (f) => f.evaluate(() => { const r = document.querySelector('#markdownBody p').getBoundingClientRect(); return [Math.round(r.width), Math.round((r.left + r.right) / 2 - document.getElementById('content').clientWidth / 2 - document.getElementById('content').getBoundingClientRect().left)]; });
    assert.deepEqual(await w(p), await w(pane));
    assert.equal((await w(p))[0], 680);
    for (const id of ['sidebarToggle', 'headerPageSearchBtn', 'abideBtn', 'sidebar']) assert.equal(await pane.locator(`#${id}`).isVisible(), false, id);
    await pane.click('#content', { position: { x: 300, y: 200 } });
    await until(() => p.textContent('#splitWhichName'), '下面：金剛經・T0237・流支譯');
    await p.click('#sidebarTab-toc');
    await until(() => p.locator('#splitMirror .toc-item-row').allInnerTexts().then(x => x.map(s => s.trim())), ['流支譯'], '大綱是正在讀的那一篇');
    await p.click('#content', { position: { x: 300, y: 200 } });
    await until(() => p.locator('#panelToc .toc-item-row').allInnerTexts().then(x => x.map(s => s.trim())), ['羅什譯'], '點回第一篇，大綱也回來');
    // 兩篇一起找
    await pane.click('#content', { position: { x: 300, y: 200 } });
    await p.keyboard.press('Control+f');
    await p.fill('#pageSearchInput', '第 7 段');
    await until(() => p.textContent('#pageSearchCount'), '1/1');
    await p.click('#pageSearchBoth');
    await until(() => p.textContent('#pageSearchCount'), '上面 1/1・下面 1');
    assert.deepEqual(p.errors, []);
    await p.context().close();
  });

  test('手機：直拿只有上下排；分隔線只有中間的把手拖得動，貼著它滑經文是捲動', async (t) => {
    if (why) { t.skip(why); return; }
    const p = await open('lr', { width: 390, height: 700 }, { hasTouch: true, isMobile: true, screen: { width: 390, height: 700 } });
    assert.ok(await p.evaluate(() => document.body.classList.contains('split-tb')));
    const cdp = await p.context().newCDPSession(p);
    const swipe = async (x, y, dy) => {
      await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x, y }] });
      for (let i = 1; i <= 8; i++) await cdp.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: [{ x, y: y + dy * i / 8 }] });
      await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
      await p.waitForTimeout(400);
    };
    const st = () => p.evaluate(() => [document.querySelector('.split-divider').getBoundingClientRect().top, document.getElementById('content').scrollTop]);
    const [y, top] = await st();
    await swipe(60, y - 12, -150);
    const [y1, top1] = await st();
    assert.equal(y1, y, '分隔線沒動');
    assert.ok(top1 > top + 50, '經文往下捲');
    await swipe(195, y - 8, -70);
    assert.ok((await st())[0] < y - 40, '把手拖得動');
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
    assert.ok(await p.frameLocator('.split-frame >> nth=0').locator('#headerActiveFile').isVisible());
    await p.context().close();
  });

  test('手機：頁頂三顆按鈕、對讀時的標題列，按鈕都不重疊', async (t) => {
    if (why) { t.skip(why); return; }
    const overlaps = (p, sel) => p.evaluate((q) => {
      const r = [...document.querySelectorAll(q)].filter(e => e.offsetParent || e.getClientRects().length).map(e => [e.id || e.title, e.getBoundingClientRect()]);
      return r.flatMap(([n, a], i) => r.slice(i + 1).filter(([, b]) => a.left < b.right - 0.5 && b.left < a.right - 0.5 && a.top < b.bottom - 0.5 && b.top < a.bottom - 0.5).map(([m]) => `${n}×${m}`));
    }, sel);
    for (const width of [320, 375, 430]) {
      const ctx = await browser.newContext({ viewport: { width, height: 800 }, hasTouch: true, isMobile: true, serviceWorkers: 'block' });
      const p = await ctx.newPage();
      await p.goto(`${base}/?file=${encodeURIComponent(A)}`);
      await p.locator('#contentHeader .split-open-btn').waitFor();
      assert.deepEqual(await overlaps(p, '#contentHeader button'), [], `單篇 ${width}`);
      for (const split of ['tb', 'lr']) {
        await p.waitForTimeout(1000); // 全站 API 每秒 30 次限速：連著開頁，經文請求會被擋成 429
        await p.goto(url(split));
        await p.frameLocator('.split-frame').locator('#markdownBody', { hasText: '流支譯' }).waitFor();
        assert.deepEqual(await overlaps(p, '.app-header button, #splitBarA button'), [], `對讀 ${split} ${width}`);
      }
      await ctx.close();
      await new Promise(r => setTimeout(r, 1000));
    }
  });

  test('電腦三篇：三格並排、都打開；手機開同一個連結只有兩篇', async (t) => {
    if (why) { t.skip(why); return; }
    const p = await open('lr', { width: 1440, height: 900 }, { third: true });
    await p.frameLocator('.split-frame >> nth=1').locator('#markdownBody', { hasText: '玄奘譯' }).waitFor();
    const w = await p.evaluate(() => ['#splitA', '.split-b', '.split-b:last-child'].map(s => document.querySelector(s).getBoundingClientRect().width));
    assert.ok(Math.max(...w) - Math.min(...w) < 20, `三格差不多寬：${w}`);
    assert.equal(await p.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true);
    assert.deepEqual(p.errors, []);
    await p.context().close();
    const m = await open('tb', { width: 390, height: 844 }, { third: true, hasTouch: true, isMobile: true, screen: { width: 390, height: 844 } });
    assert.equal(await m.locator('.split-b').count(), 1);
    assert.ok(!m.url().includes('with2'));
    await m.context().close();
  });
});
