/**
 * @file tests/test-html-page.test.js
 * 互動網頁：經文資料夾裡的 .page.html 放進隔離的內嵌頁原樣打開（html-page.js、lib/html-page.js，2026-12-22）。
 * 重點是隔離：頁面的程式碰不到網站的登入與資料；一般 .html 不會被列出或打開；.md 的行為不變。
 */
'use strict';
const { test, describe, before, after } = require('node:test');
const { spawn } = require('node:child_process');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const vm = require('node:vm');
const S = require('../lib/html-page');
const F = require('../html-page.js');
const { expandLite } = require('../file-tree.js');
const { toLite } = require('../lib/tree-lite');
const { parseName } = require('../lib/folder-overview');
const { matchFileNames } = require('../lib/name-match');

const ROOT = path.resolve(__dirname, '..');
const read = (f) => fs.readFileSync(path.join(ROOT, f), 'utf8');

describe('哪些檔案算互動網頁', () => {
  test('只認結尾 .page.html；一般 .html、經文、只有副檔名的都不算', () => {
    for (const ok of ['甲.page.html', 'a/b/金剛經三譯對照.page.html', 'x.PAGE.HTML']) assert.equal(S.isPagePath(ok), true, ok);
    for (const no of ['甲.html', '甲.md', '甲.page.html.md', '甲.page.htm', '.page.html', 'a/.page.html', '', null]) assert.equal(S.isPagePath(no), false, String(no));
    assert.equal(F.isPage('dict:甲.page.html'), false);
  });

  test('名稱去掉副檔名；資料夾總覽、經名比對用同一個名稱', () => {
    assert.equal(S.stripDocExt('a/T0235《金剛經》.md'), 'a/T0235《金剛經》');
    assert.equal(S.stripDocExt('三譯對照.page.html'), '三譯對照');
    assert.deepEqual(parseName('T0235《金剛經》三譯.page.html'), { code: 'T0235', title: '金剛經三譯' });
    assert.deepEqual(matchFileNames([{ relPath: 'a/三譯對照.page.html', name: '三譯對照.page.html' }], ['對照']).hits, [{ file: 'a/三譯對照.page.html', fileName: '三譯對照' }]);
  });

  test('精簡版經目補回路徑：互動網頁是 .page.html，經文照舊 .md', () => {
    const tree = [{ name: '甲', path: '甲', type: 'directory', children: [
      { name: '對照', path: '甲/對照.page.html', type: 'file', size: 9, mtime: null, page: 1 },
      { name: '經', path: '甲/經.md', type: 'file', size: 9, mtime: null }] }];
    assert.deepEqual(expandLite(JSON.parse(JSON.stringify(toLite(tree)))), tree);
  });
});

describe('隔離', () => {
  const csp = Object.fromEntries(S.PAGE_CSP.split('; ').map(d => { const [k, ...v] = d.split(' '); return [k, v.join(' ')]; }));

  test('CSP 一定有 sandbox，而且不給同源、不給換掉外層、不給下載與彈窗', () => {
    assert.ok(csp.sandbox.includes('allow-scripts'));
    assert.doesNotMatch(S.PAGE_CSP, /allow-same-origin|allow-top-navigation|allow-downloads|allow-modals/);
    assert.doesNotMatch(F.SANDBOX, /allow-same-origin|allow-top-navigation/);
  });

  test('不能連線、送表單、內嵌、載入外部程式；別的網站不能內嵌它', () => {
    for (const k of ['default-src', 'connect-src', 'form-action', 'frame-src', 'base-uri', 'object-src']) assert.equal(csp[k], "'none'", k);
    assert.equal(csp['script-src'], "'unsafe-inline'");
    assert.equal(csp['frame-ancestors'], "'self'");
    assert.doesNotMatch(csp['img-src'], /'self'|http/);
  });

  test('內嵌頁的 sandbox 屬性和伺服器標頭同一份', () => assert.equal(F.SANDBOX, S.SANDBOX));

  test('網站自己的 CSP 沒有因此放寬', () => {
    const site = require('../lib/constants').SECURITY_HEADERS['Content-Security-Policy'];
    assert.match(site, /script-src 'self' https:\/\/challenges\.cloudflare\.com;/);
    assert.match(site, /frame-src 'self' https:\/\/challenges\.cloudflare\.com;/);
  });
});

describe('放進小幫手', () => {
  test('在頁面所有程式之前：<head>、<html>、<!doctype> 之後，都沒有就最前面；<header> 不算 <head>', () => {
    const at = (html) => S.injectBridge(html).split('<script>')[0];
    assert.equal(at('<!DOCTYPE html><html lang="zh"><head data-x="1"><script>a</script></head>'), '<!DOCTYPE html><html lang="zh"><head data-x="1">');
    assert.equal(at('<html><header>x</header></html>'), '<html>');
    assert.equal(at('<!doctype html><p>x'), '<!doctype html>');
    assert.equal(at('\uFEFF<p>x'), '');
    assert.ok(S.injectBridge('<head></head><p>$& $1').endsWith('</script></head><p>$& $1'), '內文的 $ 不能被當成代換符號');
  });

  test('小幫手裡沒有會提早結束 script 的字串', () => assert.doesNotMatch(read('lib/html-page-bridge.js'), /<\/script|<!--/i));
});

describe('標題、簡介、給搜尋引擎的文字', () => {
  test('取 <title> 與 description；程式、樣式、註解不混進來，特殊字元重新跳脫', () => {
    const d = S.describe('<head><title>三譯 &amp; 對照</title><meta content="簡介" name="description"></head><body><!-- 註解 --><style>p{}</style><h2 id="a">如是<br>我聞</h2><p>一 &lt;b&gt; 二</p><script>var x="秘密"</script></body>', '檔名');
    assert.equal(d.title, '三譯 & 對照');
    assert.equal(d.description, '簡介');
    assert.equal(d.bodyHtml, '<h2>如是</h2>\n<p>我聞</p>\n<p>一 &lt;b&gt; 二</p>');
  });

  test('沒有標題用檔名；沒有簡介取前面的文字；頁面標籤一個都不留', () => {
    const d = S.describe('<p onclick="x()">三個譯本逐節對照，號碼用無著科判。</p><img src=x onerror=alert(1)>', '檔名');
    assert.equal(d.title, '檔名');
    assert.equal(d.description, '三個譯本逐節對照，號碼用無著科判。');
    assert.doesNotMatch(d.bodyHtml, /onclick|onerror|<img/);
  });
});

describe('代存的資料', () => {
  test('只收字串，超過 64 KB 或怪東西整份不收', () => {
    assert.deepEqual(F.cleanStore({ a: '1' }), { a: '1' });
    for (const bad of [null, [], 'x', { a: 1 }, { a: {} }, { a: 'x'.repeat(F.STORE_MAX) }, JSON.parse('{"__proto__":"x"}')]) assert.equal(F.cleanStore(bad), null);
  });

  test('最多記 30 頁，丟最久沒開的；同一頁的選擇與位置各改各的', () => {
    let all = {};
    for (let i = 0; i < F.STORE_PAGES + 2; i++) all = F.putRecord(all, `p${i}`, { at: 0.1 }, i + 1);
    assert.equal(Object.keys(all).length, F.STORE_PAGES);
    assert.ok(!all.p0 && !all.p1 && all.p2);
    all = F.putRecord(all, 'p5', { s: { v: 'ls' } }, 99);
    assert.deepEqual(all.p5, { at: 0.1, s: { v: 'ls' }, t: 99 });
    assert.deepEqual(F.putRecord([], 'a', {}, 1), { a: { t: 1 } });
  });

  test('深色主題清單和 style.css 一致', () => {
    const m = /((?::root\[data-theme="[\w-]+"\],?\s*)+)\{ color-scheme: dark; \}/.exec(read('style.css'));
    assert.deepEqual([...m[1].matchAll(/"([\w-]+)"/g)].map(x => x[1]).sort(), [...F.DARK_THEMES].sort());
  });
});

// ── 小幫手在頁面裡的行為（假的 window，不需要瀏覽器） ──────────────────
function runBridge(init, { embedded = true } = {}) {
  const sent = [], on = {}, attrs = {};
  const parent = { postMessage: (m) => sent.push(JSON.parse(JSON.stringify(m))) };
  const win = {
    name: init === undefined ? '' : JSON.stringify({ mdview: init }),
    addEventListener: (t, f) => { (on[t] = on[t] || []).push(f); }, innerHeight: 100, scrollY: 0, scrollTo: (x, y) => { win.scrollY = y; }
  };
  win.parent = embedded ? parent : win;
  const doc = {
    documentElement: { style: {}, setAttribute: (k, v) => { attrs[k] = v; }, getAttribute: (k) => (k in attrs ? attrs[k] : null), removeAttribute: (k) => { delete attrs[k]; } }, scrollingElement: { scrollHeight: 1100 },
    baseURI: 'https://x.test/api/html-page?path=a', dispatchEvent: () => true, querySelectorAll: () => [], addEventListener: (t, f) => { (on['doc:' + t] = on['doc:' + t] || []).push(f); }
  };
  const ctx = vm.createContext(Object.assign(win, { window: win, document: doc, location: { origin: 'https://x.test', hash: '' }, URL, Promise, Proxy, DOMException, CustomEvent, setTimeout }));
  vm.runInContext(read('lib/html-page-bridge.js'), ctx);
  const click = (href, over = {}) => {
    const a = { attrs: {}, getAttribute: () => href, setAttribute(k, v) { this.attrs[k] = v; } };
    const e = Object.assign({ defaultPrevented: false, target: { closest: () => a }, preventDefault() { this.defaultPrevented = true; } }, over);
    on.click.forEach(f => f(e));
    return { a, e };
  };
  return { win, sent, on, attrs, doc, parent, click, run: (code) => vm.runInContext(code, ctx) };
}

describe('小幫手', () => {
  test('一開始就套上深淺色、字級，之後跟著閱讀器換；別人送的訊息不理', () => {
    const b = runBridge({ theme: 'dark', zoom: 1.25 });
    assert.equal(b.attrs['data-theme'], 'dark');
    assert.equal(b.doc.documentElement.style.zoom, '1.25');
    const msg = (source) => b.on.message.forEach(f => f({ source, data: { mdview: 1, type: 'look', theme: 'light', zoom: 1 } }));
    msg({});
    assert.equal(b.attrs['data-theme'], 'dark');
    msg(b.parent);
    assert.equal(b.attrs['data-theme'], 'light');
    assert.equal(b.doc.documentElement.style.zoom, '');
  });

  test('localStorage 照平常寫：讀得到上次的、改了請閱讀器代存、滿了丟錯且不弄丟舊值', async () => {
    const b = runBridge({ store: { v: 'ls,lz' } });
    assert.equal(b.run('localStorage.getItem("v")'), 'ls,lz');
    assert.equal(b.run('localStorage.getItem("無")'), null);
    b.run('localStorage.setItem("v", "xz"); localStorage.n = 3; localStorage.setItem("v", "xz")');
    await null; await null;
    assert.deepEqual(b.sent, [{ mdview: 1, type: 'store', data: { v: 'xz', n: '3' } }]);
    assert.throws(() => b.run('localStorage.setItem("v", "x".repeat(70000))'), /已滿/);
    assert.equal(b.run('localStorage.v + localStorage.length + ("n" in localStorage)'), 'xz2true');
    b.run('delete localStorage.n; sessionStorage.setItem("s", 1)');
    await null; await null;
    assert.deepEqual(b.sent.at(-1).data, { v: 'xz' });
  });

  test('連結：站內經文與旁邊的檔案交給閱讀器，外部開新分頁，# 與頁面自己處理過的不動', () => {
    const b = runBridge({ path: '甲/乙/頁.page.html' });
    const opened = (href) => { b.sent.length = 0; const r = b.click(href); return r.e.defaultPrevented ? b.sent[0] : null; };
    assert.deepEqual(opened('/?file=甲/T0235.md&line=12'), { mdview: 1, type: 'open', file: '甲/T0235.md', line: 12 });
    assert.deepEqual(opened('?file=%E7%94%B2/T1.md'), { mdview: 1, type: 'open', file: '甲/T1.md', line: 0 });
    assert.deepEqual(opened('/?dir=甲'), { mdview: 1, type: 'open', dir: '甲' });
    assert.equal(opened('T0235.md').file, '甲/乙/T0235.md');
    assert.equal(opened('../丙/%E4%B8%81.page.html#n3').file, '甲/丙/丁.page.html');
    assert.equal(opened('../../../../x.md').file, 'x.md');
    for (const href of ['https://cbeta.org/', 'https://evil.test/?file=a.md', '/sitemap.xml']) {
      const { a, e } = b.click(href);
      assert.equal(e.defaultPrevented, false, href);
      assert.deepEqual(a.attrs, { target: '_blank', rel: 'noopener noreferrer' }, href);
    }
    for (const [href, over] of [['#n1', {}], ['mailto:a@b.c', {}], ['https://cbeta.org/', { defaultPrevented: true }]]) assert.deepEqual(b.click(href, over).a.attrs, {}, href);
  });

  test('回到上次的位置；讀者已經自己捲動就不拉回去；回報讀到幾成', () => {
    const b = runBridge({ at: 0.5 });
    b.on['doc:DOMContentLoaded'].forEach(f => f());
    assert.equal(b.win.scrollY, 500);
    b.on.load.forEach(f => f());
    assert.deepEqual(b.sent.at(-1), { mdview: 1, type: 'scroll', at: 0.5 });
    const c = runBridge({ at: 0.5 });
    c.on.wheel.forEach(f => f());
    c.on.load.forEach(f => f());
    assert.equal(c.win.scrollY, 0);
  });

  test('單獨打開（不在閱讀器裡）不送訊息、不出錯，localStorage 只在這次有效', async () => {
    const b = runBridge(undefined, { embedded: false });
    b.run('localStorage.setItem("a", "1")');
    await null; await null;
    assert.equal(b.run('localStorage.getItem("a")'), '1');
    assert.equal(b.sent.length, 0);
  });
});

describe('和網站同名的主題', () => {
  const { pageThemes, SITE_THEMES } = require('../lib/html-page-theme');
  const css = (c, rest = '') => pageThemes(`<html><head><style>${c}</style></head>${rest}`);

  test('主題清單和網站的主題選單一致', () => {
    const menu = /<option value="auto">自動（跟隨系統[\s\S]*?<\/select>/.exec(read('index.html'))[0];
    assert.deepEqual([...menu.matchAll(/value="([\w-]+)"/g)].map(m => m[1]).filter(v => v !== 'auto').sort(), Object.keys(SITE_THEMES).sort());
  });

  test('認得屬性、class、標籤上的預設主題，也認得介面上的名稱', () => {
    assert.deepEqual(css(':root[data-theme="paper"]{} [data-theme=zen] h1{} body[data-skin=\'moon\']{}'), {
      paper: { attr: 'data-theme', value: 'paper', body: false },
      zen: { attr: 'data-theme', value: 'zen', body: false },
      moon: { attr: 'data-skin', value: 'moon', body: true }
    });
    assert.deepEqual(css('.theme-bamboo{} body.gruvbox p{}'), {
      bamboo: { attr: 'class', value: 'theme-bamboo', body: false }, gruvbox: { attr: 'class', value: 'gruvbox', body: true } });
    assert.equal(css('[data-theme="Night"]{}')['obsidian-dark'].value, 'Night');
    assert.equal(css('[data-theme="night"]{} [data-theme="obsidian-dark"]{}')['obsidian-dark'].value, 'obsidian-dark');
    assert.equal(pageThemes('<html lang="zh" data-theme="paper"><body>').paper.attr, 'data-theme');
  });

  test('屬性名看不出是主題（data-t）：寫了三種以上同名主題才算', () => {
    const t = css(':root,[data-t=paper],[data-t=night]{} [data-t=mist]{} [data-t=moss]{} #th i:not([data-t]){}', '<body><i data-t="1-2"></i>');
    assert.deepEqual(Object.fromEntries(Object.entries(t).map(([k, v]) => [k, `${v.attr}=${v.value}`])),
      { paper: 'data-t=paper', 'obsidian-dark': 'data-t=night', 'obsidian-light': 'data-t=mist', solarized: 'data-t=moss' });
    assert.deepEqual(css('[data-t=paper]{} [data-t=moon]{}'), {});
  });

  test('頁面選單上的色塊、一般的 class、註解、深淺色都不算', () => {
    assert.deepEqual(css('.sw[data-theme="paper"]{} button[data-theme=zen]{} .paper{} .card.moon{} /* [data-theme="moon"] */ [data-theme="dark"]{} [data-tab="zen"]{}'), {});
    assert.deepEqual(pageThemes('<p>[data-theme="paper"]</p>'), {});
    assert.deepEqual(pageThemes(null), {});
  });

  const T = { paper: { attr: 'data-theme', value: 'paper', body: false } };
  test('打開就套同名主題；網站換到頁面沒有的主題時退回深淺色；只換字級不動頁面裡自己選的', () => {
    const b = runBridge({ theme: 'light', name: 'paper', zoom: 1, themes: T });
    assert.equal(b.attrs['data-theme'], 'paper');
    const look = (o) => b.on.message.forEach(f => f({ source: b.parent, data: Object.assign({ mdview: 1, type: 'look' }, o) }));
    look({ theme: 'dark', name: 'gruvbox', zoom: 1 });
    assert.equal(b.attrs['data-theme'], 'dark');
    look({ theme: 'light', name: 'paper', zoom: 1 });
    assert.equal(b.attrs['data-theme'], 'paper');
    b.attrs['data-theme'] = 'sepia';
    look({ theme: 'light', name: 'paper', zoom: 1.5 });
    assert.equal(b.attrs['data-theme'], 'sepia');
    assert.equal(runBridge({ theme: 'light', name: 'constructor', themes: T }).attrs['data-theme'], 'light');
  });

  test('頁面的程式啟動時換成自己的預設，跑完再套回來；讀者已經操作就不改', async () => {
    for (const [touched, want] of [[false, 'paper'], [true, 'zen']]) {
      const b = runBridge({ theme: 'light', name: 'paper', themes: T });
      b.attrs['data-theme'] = 'zen';
      if (touched) b.on.pointerdown.forEach(f => f());
      b.on['doc:DOMContentLoaded'].forEach(f => f());
      await new Promise(r => setTimeout(r, 5));
      assert.equal(b.attrs['data-theme'], want);
    }
  });
});

describe('接線', () => {
  const app = read('app.js');
  test('打開互動網頁不走 Markdown 路徑，打開別的會先收掉內嵌頁，回首頁也收掉', () => {
    assert.match(app, /if \(htmlPage\) return htmlPageMod\(\)\.open\(filePath, \{ signal: abortCtrl\.signal, isCurrent: \(\) => token === state\._openToken \}\);/);
    assert.match(app, /if \(!htmlPage\) htmlPageMod\(\)\.close\(\);/);
    const home = app.slice(app.indexOf('function goHome('), app.indexOf('// ── Platform Detection'));
    assert.match(home, /htmlPageMod\(\)\.close\(\);/);
  });
  test('只收自己那個內嵌頁送來的訊息', () => {
    assert.match(read('html-page.js'), /if \(!rt\.frame \|\| !m \|\| m\.mdview !== 1 \|\| e\.source !== rt\.frame\.contentWindow\) return;/);
  });
});

// ── 真的伺服器 ─────────────────────────────────────────────
describe('伺服器', () => {
  let child, base, tmp, md;
  const PAGE = '06-對照/金剛經三譯對照.page.html';
  const MD = '06-對照/T0235《金剛經》.md';
  const get = (p, headers = {}) => fetch(base + p, { headers, redirect: 'manual' });
  const page = (p, headers) => get(`/api/html-page?path=${encodeURIComponent(p)}`, headers);

  before(async () => {
    tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'mdw-page-'));
    md = path.join(tmp, 'md');
    const data = path.join(tmp, 'data');
    fs.mkdirSync(path.join(md, '06-對照'), { recursive: true });
    fs.mkdirSync(path.join(md, '.obsidian'), { recursive: true });
    fs.mkdirSync(data, { recursive: true });
    fs.writeFileSync(path.join(md, MD), '# 金剛經\n\n如是我聞。\n');
    fs.writeFileSync(path.join(md, PAGE), '<!DOCTYPE html><html><head><title>金剛經三譯對照</title></head><body><p>獨特詞甲乙丙在網頁裡。</p><script>1</script></body></html>');
    fs.writeFileSync(path.join(md, '06-對照/另存.html'), '<title>x</title>');
    fs.writeFileSync(path.join(md, '.obsidian/藏.page.html'), 'x');
    fs.writeFileSync(path.join(tmp, '外面.page.html'), 'secret');
    fs.symlinkSync(path.join(tmp, '外面.page.html'), path.join(md, '06-對照/連出去.page.html'));
    fs.writeFileSync(path.join(data, 'config.json'), JSON.stringify({ settings: { mdRoot: md, seoRobotsIndex: true } }));
    child = spawn(process.execPath, ['server.js'], { cwd: ROOT, env: { ...process.env, PORT: '0', HOST: '127.0.0.1', CONFIG_PATH: path.join(data, 'config.json'), MDW_USER_DATA: data, INDEX_DIR: path.join(data, 'index'), LOG_DIR: path.join(data, 'logs'), MD_ROOT: md }, stdio: ['ignore', 'pipe', 'pipe'] });
    base = await new Promise((resolve, reject) => {
      let out = '';
      const timer = setTimeout(() => reject(new Error('server not ready:\n' + out)), 60000);
      const onData = (c) => { out += c; const m = /MDWEBVIEW_READY port=(\d+)/.exec(out); if (m) { clearTimeout(timer); resolve(`http://127.0.0.1:${m[1]}`); } };
      child.stdout.on('data', onData); child.stderr.on('data', onData);
      child.once('exit', (code) => { clearTimeout(timer); reject(new Error(`server exited ${code}:\n${out}`)); });
    });
  });
  after(async () => {
    if (child && child.exitCode === null) await new Promise((r) => { child.once('exit', r); child.kill('SIGTERM'); setTimeout(() => child.kill('SIGKILL'), 8000).unref(); });
    if (tmp) fs.rmSync(tmp, { recursive: true, force: true });
  });

  test('目錄列出互動網頁，一般 .html 不列', async () => {
    const tree = await (await get('/api/tree')).json();
    const names = tree.find(n => n.name === '06-對照').children.map(n => [n.name, n.path, n.page]);
    assert.ok(names.some(([n, p, f]) => n === '金剛經三譯對照' && p === PAGE && f === 1));
    assert.ok(names.some(([, p, f]) => p === MD && f === undefined));
    assert.ok(!JSON.stringify(tree).includes('另存'));
  });

  test('頁面帶隔離標頭與小幫手，不給搜尋引擎收這個網址；沒改過回 304，仍帶隔離標頭', async () => {
    const r = await page(PAGE, { 'Sec-Fetch-Dest': 'iframe' });
    assert.equal(r.status, 200);
    assert.equal(r.headers.get('content-security-policy'), S.PAGE_CSP);
    assert.equal(r.headers.get('x-robots-tag'), 'noindex');
    const html = await r.text();
    assert.ok(html.indexOf('mdview') < html.indexOf('<title>'));
    const again = await page(PAGE, { 'If-None-Match': r.headers.get('etag') });
    assert.equal(again.status, 304);
    assert.equal(again.headers.get('content-security-policy'), S.PAGE_CSP);
  });

  test('直接在分頁打開檔案網址：轉回閱讀器', async () => {
    const r = await page(PAGE, { 'Sec-Fetch-Dest': 'document' });
    assert.equal(r.status, 302);
    assert.equal(r.headers.get('location'), `/?file=${encodeURIComponent(PAGE)}`);
  });

  test('拿不到：一般 .html、經文、隱藏資料夾、庫外、連到庫外的捷徑；Markdown 的 API 也不讀互動網頁', async () => {
    for (const p of ['06-對照/另存.html', MD, '.obsidian/藏.page.html', '../外面.page.html', '06-對照/../../外面.page.html', '沒有.page.html', '']) {
      assert.equal((await page(p)).status, 404, p);
    }
    assert.equal((await page('06-對照/連出去.page.html')).status, 403);
    assert.equal((await get(`/api/render?path=${encodeURIComponent(PAGE)}`)).status, 403);
    assert.equal((await get(`/api/render?path=${encodeURIComponent(MD)}`)).status, 200);
  });

  test('超過 8 MB 不送', async () => {
    const big = path.join(md, '大.page.html');
    fs.writeFileSync(big, Buffer.alloc(S.MAX_PAGE_BYTES + 1, 97));
    assert.equal((await page('大.page.html')).status, 413);
    fs.rmSync(big);
  });

  test('搜尋：經名找得到、內文不進索引；搜尋引擎拿到標題與文字，sitemap 有它', async () => {
    const s = async (q, extra = '') => (await get(`/api/search?q=${encodeURIComponent(q)}${extra}`)).json();
    assert.deepEqual((await s('三譯對照')).nameHits.map(h => h.file), [PAGE]);
    assert.deepEqual((await s('三譯對照', '&folder=__FILENAME_ONLY__')).results.map(h => h.file), [PAGE]);
    assert.equal((await s('獨特詞甲乙丙')).results.length, 0);
    const bot = await (await get(`/?file=${encodeURIComponent(PAGE)}`, { 'User-Agent': 'Googlebot' })).text();
    assert.match(bot, /<title>金剛經三譯對照 — /);
    assert.match(bot, /<p>獨特詞甲乙丙在網頁裡。<\/p>/);
    assert.ok((await (await get('/sitemap.xml')).text()).includes(encodeURIComponent(PAGE)));
  });
});
