/**
 * @file tests/test-page-marks.test.js
 * 互動網頁（.page.html）的劃線與筆記（page-marks.js、lib/html-page-marks.js，2026-12-29）。
 * 重點：頁面傳來的資料逐項檢查、只能報告不能新增；筆記內容不送進頁面；隔離沒有放寬；
 * 換譯本再換回來、重新打開、跟著主題與字級，劃線都在原處。
 */
'use strict';
const { test, describe, before, after } = require('node:test');
const { spawn } = require('node:child_process');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const P = require('../page-marks.js');
const HL = require('../highlights.js');
const S = require('../lib/html-page');

const ROOT = path.resolve(__dirname, '..');
const read = (f) => fs.readFileSync(path.join(ROOT, f), 'utf8');
const RECTS = [[0, 0, 10, 10], [0, 20, 10, 30], [0, 0, 10, 30]];

describe('頁面傳來的資料', () => {
  test('位置：三個框、每個四個有限數字、左上在右下之前；其他一律不收', () => {
    assert.deepEqual(P.cleanRects(RECTS), RECTS);
    for (const bad of [null, [], RECTS.slice(1), [[0, 0, 1], [0, 0, 1, 1], [0, 0, 1, 1]], [[0, 0, NaN, 1], RECTS[1], RECTS[2]], [[5, 0, 1, 1], RECTS[1], RECTS[2]], [[0, 0, Infinity, 1], RECTS[1], RECTS[2]], [['0', 0, 1, 1], RECTS[1], RECTS[2]]]) assert.equal(P.cleanRects(bad), null);
  });

  test('定位資料：空白、過長、型別不對不收；前後文截短', () => {
    const a = P.cleanAnchor({ line: 3, off: 2, q: '凡所有相', pre: 'x'.repeat(999), suf: 5, c: 'r', n: '塞進來的' }, HL.LIMITS);
    assert.deepEqual(a, { line: 3, off: 2, q: '凡所有相', pre: 'x'.repeat(HL.LIMITS.context * 2), suf: '' });
    for (const bad of [null, {}, { q: ' ' }, { q: 1 }, { q: '字'.repeat(HL.LIMITS.maxQuote + 1) }]) assert.equal(P.cleanAnchor(bad, HL.LIMITS), null);
    assert.equal(P.cleanAnchor({ q: '相', line: -5, off: 1.5 }, HL.LIMITS).line, 1);
  });

  test('選字太長：仍可複製、查辭典，只是不能劃線；沒有位置就當沒選', () => {
    const s = P.cleanSelection({ text: ' 長 ', rects: RECTS, anchor: null, over: ['a', 1], touch: 'yes' }, HL.LIMITS);
    assert.deepEqual([s.text, s.anchor, s.over, s.touch], ['長', null, ['a'], false]);
    assert.equal(P.cleanSelection({ text: 'x' }, HL.LIMITS), null);
    assert.equal(P.cleanSelection({ text: '', rects: RECTS }, HL.LIMITS), null);
  });

  test('併掉舊劃線：要頁面說重疊、而且那段字整段在新的裡面；頁面亂報刪不掉別處的', () => {
    const list = [{ id: 'a', q: '所有' }, { id: 'b', q: '如是我聞' }, { id: 'c', q: '有相' }];
    assert.deepEqual(P.mergeable({ q: '凡所有相' }, ['a', 'b', 'zz'], list), ['a']);
  });
});

describe('接線', () => {
  test('放進頁面的程式：小幫手、文字定位、劃線依序；沒有會提早結束 script 的字串；字數上限和 highlights.js 一致', () => {
    const html = S.injectBridge('<head></head>');
    assert.ok(html.indexOf('頁面小幫手') < html.indexOf('MdwTextAnchor = factory') && html.indexOf('MdwTextAnchor = factory') < html.indexOf('mdview-marks'));
    for (const f of ['lib/html-page-marks.js', 'text-anchor.js']) assert.doesNotMatch(read(f), /<\/script|<!--/i, f);
    assert.equal(Number(/MAX_QUOTE = (\d+)/.exec(read('lib/html-page-marks.js'))[1]), HL.LIMITS.maxQuote);
  });

  test('沒有行的互動網頁寫「第幾段」；匯出說明是互動網頁、標題不帶副檔名', () => {
    assert.equal(HL.placeText('a/甲.page.html', 4), '第 4 段');
    assert.equal(HL.placeText('a/甲.md', 4), '第 4 行');
    const fp = 'a/甲.page.html';
    const md = HL.buildLibraryMarkdown({ bookmarks: [{ filePath: fp }], highlights: [{ filePath: fp, line: 4, off: 0, q: '所有', pre: '凡', suf: '相', c: 'r', n: '心得' }], docs: new Map() });
    assert.match(md, /## 甲\n/);
    assert.match(md, /互動網頁/);
    assert.match(md, /==所有==相/);
    assert.match(md, /第 4 段/);
    assert.match(md, /心得/);
  });
});

// ── 真瀏覽器 ───────────────────────────────────────────────
const PAGE_HTML = `<!DOCTYPE html>
<html><head><meta charset="utf-8"><title>三譯對照</title><style>body{margin:0;font:18px/1.9 serif}main{padding:16px}.hide .a{display:none}</style></head>
<body><button id="hide">收起</button><button id="swap">換譯本</button><main><h1>經</h1><div id="s"></div>
<details><summary>附錄</summary><p>應無所住而生其心。</p></details></main>
<script>
var got = []; addEventListener('message', function (e) { got.push(JSON.stringify(e.data)); });
var T = ['如是我聞：一時，佛在舍衛國。', '爾時，須菩提白佛言。', '凡所有相，皆是虛妄。若見諸相非相，則見如來。'], other = false;
function draw() { document.getElementById('s').innerHTML = [0, 1, 2, 0, 1, 2, 0, 1, 2].map(function (k, i) {
  return '<h2>第' + (i + 1) + '分</h2>\\n  <p class="a">\\n     ' + (other ? '玄奘譯本第' + i + '段' : (i === 5 ? '獨一處：' : '') + T[k]) + '\\n  </p><p style="height:120px">隔開' + i + '</p>'; }).join(''); }
draw();
document.getElementById('hide').onclick = function () { document.body.classList.toggle('hide'); };
document.getElementById('swap').onclick = function () { other = !other; draw(); };
</script></body></html>`;

describe('瀏覽器實測', () => {
  let pw = null;
  try { pw = require('playwright'); } catch (_) { /* 沒有瀏覽器的機器跳過 */ }
  let browser = null, child = null, tmp = '', base = '';
  const FILE = '對照/三譯對照.page.html';
  const url = () => `${base}/?file=${encodeURIComponent(FILE)}`;

  before(async () => {
    if (!pw) return;
    try { browser = await pw.chromium.launch(); } catch (_) { return; }
    tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'mdw-page-marks-'));
    const md = path.join(tmp, 'md');
    fs.mkdirSync(path.join(md, '對照'), { recursive: true });
    fs.writeFileSync(path.join(md, FILE), PAGE_HTML);
    fs.writeFileSync(path.join(md, '對照/經.md'), '# 經\n\n如是我聞。\n');
    fs.writeFileSync(path.join(tmp, 'config.json'), JSON.stringify({ settings: { mdRoot: md } }));
    child = spawn(process.execPath, ['server.js'], { cwd: ROOT, env: { ...process.env, MDW_DEPLOY_TARGET: 'win-app', PORT: '0', HOST: '127.0.0.1', CONFIG_PATH: path.join(tmp, 'config.json'), MDW_USER_DATA: tmp, INDEX_DIR: path.join(tmp, 'index'), LOG_DIR: path.join(tmp, 'logs'), MD_ROOT: md }, stdio: ['ignore', 'pipe', 'pipe'] });
    base = await new Promise((resolve, reject) => {
      let out = '';
      const timer = setTimeout(() => reject(new Error('server not ready:\n' + out)), 60000);
      const onData = (c) => { out += c; const m = /MDWEBVIEW_READY port=(\d+)/.exec(out); if (m) { clearTimeout(timer); resolve(`http://127.0.0.1:${m[1]}`); } };
      child.stdout.on('data', onData); child.stderr.on('data', onData);
    });
  });
  after(async () => {
    if (browser) await browser.close();
    if (child && child.exitCode === null) await new Promise((r) => { child.once('exit', r); child.kill('SIGTERM'); setTimeout(() => child.kill('SIGKILL'), 8000).unref(); });
    if (tmp) fs.rmSync(tmp, { recursive: true, force: true });
  });

  /** 開好這一頁；hl 是事先存著的劃線。 */
  async function open(opts = {}, hl = null, local = {}) {
    const ctx = await browser.newContext({ viewport: { width: 1280, height: 800 }, serviceWorkers: 'block', ...opts });
    await ctx.addInitScript(([h, l]) => {
      try {
        if (window.top !== window || sessionStorage.getItem('s')) return;
        sessionStorage.setItem('s', '1');
        if (h) localStorage.setItem('mdWebview-user-highlights', JSON.stringify(h));
        for (const k of Object.keys(l)) localStorage.setItem(k, l[k]);
      } catch (_) { /* 隔離的內嵌頁 */ }
    }, [hl, local]);
    const page = await ctx.newPage();
    page.setDefaultTimeout(8000);
    await page.goto(url());
    const h = { ctx, page };
    h.frame = async () => {
      const el = await page.waitForSelector('.html-page-frame');
      const f = await el.contentFrame();
      await f.waitForFunction(() => document.readyState === 'complete' && document.querySelectorAll('h2').length === 9);
      return f;
    };
    h.f = await h.frame();
    h.saved = () => page.evaluate(() => JSON.parse(localStorage.getItem('mdWebview-user-highlights') || '[]'));
    /** 頁面裡第 n 個 txt 的頭尾（畫面座標）。 */
    h.at = async (txt, n = 0) => {
      const r = await h.f.evaluate(([t, k]) => {
        const w = document.createTreeWalker(document.querySelector('main'), NodeFilter.SHOW_TEXT);
        for (let x = w.nextNode(); x; x = w.nextNode()) {
          const i = x.data.indexOf(t);
          if (i < 0 || k-- > 0) continue;
          x.parentElement.scrollIntoView({ block: 'center' });
          const g = document.createRange(); g.setStart(x, i); g.setEnd(x, i + t.length);
          const b = g.getBoundingClientRect();
          return { x1: b.left + 1, x2: b.right - 1, y: b.top + b.height / 2 };
        }
        return null;
      }, [txt, n]);
      await page.waitForTimeout(200);
      const o = await (await page.$('.html-page-frame')).boundingBox();
      return { x1: o.x + r.x1, x2: o.x + r.x2, y: o.y + r.y };
    };
    h.select = async (txt, n) => {
      const p = await h.at(txt, n);
      await page.mouse.move(p.x1, p.y); await page.mouse.down();
      await page.mouse.move((p.x1 + p.x2) / 2, p.y, { steps: 3 }); await page.mouse.move(p.x2, p.y, { steps: 3 });
      await page.mouse.up();
      await page.waitForSelector('#selectionSharePopup.visible.in-page:not(.hl-edit)');
    };
    h.painted = () => h.f.evaluate(() => [...CSS.highlights].filter(([k]) => k !== 'mdview-flash').flatMap(([k, v]) => [...v].map(r => [k.slice(-1), r.toString()])));
    return h;
  }
  const mark = (id, q, more = {}) => ({ id, filePath: FILE, line: 1, off: 0, q, pre: '', suf: '', c: 'r', ts: Date.now(), ...more });
  const opts = () => ({ skip: browser ? false : '無法啟動 Chromium' });

  test('選字劃線、寫筆記、點已劃線處；重新打開還在；筆記內容沒有送進頁面', async (t) => {
    if (opts().skip) return t.skip(opts().skip);
    const h = await open();
    await h.select('所有相', 1); // 第二次出現的（第 6 分）
    const shown = await h.page.evaluate(() => [...document.querySelectorAll('#selectionSharePopup button')].filter(b => b.offsetParent).map(b => b.id).filter(Boolean));
    assert.deepEqual(shown, ['selectionCopyBtn', 'selectionDictBtn', 'selectionSearchBtn', 'selectionMoreBtn']);
    await h.page.click('#selectionSharePopup [data-hl-color="y"]');
    await h.page.waitForSelector('#hlNoteEditor:not([hidden])');
    await h.page.keyboard.type('祕密心得');
    await h.page.keyboard.press('Escape');
    let [s] = await h.saved();
    assert.deepEqual([s.q, s.c, s.n, s.filePath], ['所有相', 'y', '祕密心得', FILE]);
    assert.match(s.pre, /獨一處：凡$/);
    assert.ok(!/\s/.test(s.pre + s.suf), '原始碼的縮排與換行不算字');
    await h.page.waitForTimeout(400);
    assert.deepEqual(await h.painted(), [['y', '所有相']]);
    assert.equal(await h.f.evaluate(() => got.join('').includes('祕密')), false);

    // 重新打開：劃在第 6 分那一處，不是前面同樣的字
    await h.page.reload();
    h.f = await h.frame();
    await h.f.waitForFunction(() => CSS.highlights.has('mdview-y'));
    assert.equal(await h.f.evaluate(() => { const r = [...CSS.highlights.get('mdview-y')][0]; return r.startContainer.parentElement.previousElementSibling.textContent; }), '第6分');
    // 點劃線：改色、取消
    const p = await h.at('所有相', 1);
    await h.page.mouse.click((p.x1 + p.x2) / 2, p.y);
    await h.page.waitForSelector('#selectionSharePopup.visible.hl-edit.has-note');
    await h.page.click('#selectionSharePopup [data-hl-color="b"]');
    await h.f.waitForFunction(() => CSS.highlights.has('mdview-b') && !CSS.highlights.has('mdview-y'));
    await h.page.click('#selectionHlRemoveBtn');
    await h.f.waitForFunction(() => !CSS.highlights.has('mdview-b'));
    assert.equal((await h.saved()).length, 0);
    await h.ctx.close();
  });

  test('重疊合成一處並保留筆記；✎ 記號點了打開筆記；Esc 與 Alt+M 在頁面裡也有用', async (t) => {
    if (opts().skip) return t.skip(opts().skip);
    const h = await open({}, [mark('n1', '須菩提', { line: 4, pre: '爾時，', suf: '白佛言。', n: '長老', nAt: 5 })]);
    await h.f.waitForSelector('mdview-marks', { state: 'attached' });
    const p = await h.at('須菩提');
    await h.page.waitForTimeout(300);
    await h.page.mouse.click(p.x2 + 5, p.y - 16); // 記號在最後一個字右上角
    await h.page.waitForSelector('#hlNoteEditor:not([hidden])');
    assert.equal(await h.page.inputValue('#hlNoteText'), '長老');
    await h.page.keyboard.press('Escape');
    await h.select('時，須菩', 0);
    await h.page.keyboard.press('Escape');
    await h.page.waitForFunction(() => !document.getElementById('selectionSharePopup').classList.contains('visible')); // 經過 postMessage，晚一點才收
    await h.f.evaluate(() => getSelection().removeAllRanges()); // 按在已選的字上會變成拖曳文字
    await h.select('時，須菩', 0);
    await h.page.keyboard.press('Alt+m');
    await h.page.waitForFunction(() => document.activeElement.dataset.hlColor === 'r');
    await h.page.click('#selectionSharePopup [data-hl-color="g"]');
    await h.page.keyboard.press('Escape');
    const s = await h.saved();
    assert.deepEqual(s.map(x => [x.q, x.c, x.n]), [['時，須菩提', 'g', '長老']]);
    await h.ctx.close();
  });

  test('換譯本時標「目前沒有顯示」，換回來又在；側欄點了捲過去，收合的附錄會打開', async (t) => {
    if (opts().skip) return t.skip(opts().skip);
    const h = await open({}, [mark('a1', '獨一處：凡所有相', { line: 12 }), mark('a2', '應無所住', { line: 40, c: 'g' })], { 'mdw-notes-panel-v1': '1' });
    const lines = () => h.page.evaluate(() => [...document.querySelectorAll('.np-line')].map(e => e.textContent));
    await h.page.waitForFunction(() => /第6分/.test(document.querySelector('.np-line')?.textContent || ''));
    await h.f.click('#swap');
    await h.page.waitForFunction(() => /第6分・目前沒有顯示/.test(document.querySelector('.np-line').textContent));
    await h.page.click('[data-np-go="a1"]');
    await h.page.waitForFunction(() => /目前沒有顯示在頁面上/.test(document.body.innerText));
    assert.equal(await h.page.evaluate(() => localStorage.getItem('mdWebview-highlights-lost') || '{}'), '{}', '不算遺失');
    await h.f.click('#swap');
    await h.page.waitForFunction(() => document.querySelector('.np-line').textContent === '第6分');
    await h.page.click('[data-np-go="a1"]');
    await h.f.waitForFunction(() => { const r = [...(CSS.highlights.get('mdview-flash') || [])][0]; if (!r) return false; const b = r.getBoundingClientRect(); return b.top > 0 && b.bottom < innerHeight; });
    await h.page.click('[data-np-go="a2"]');
    await h.f.waitForFunction(() => document.querySelector('details').open);
    await h.page.waitForFunction(() => !/沒有顯示/.test([...document.querySelectorAll('.np-line')][1].textContent));
    assert.equal((await lines()).length, 2);
    await h.ctx.close();
  });

  test('字級放大、深色：劃線跟著換，小選單與筆記框貼在字旁邊', async (t) => {
    if (opts().skip) return t.skip(opts().skip);
    const h = await open({}, null, { 'mdWebview-user-fontsize': '24', 'mdWebview-user-theme': 'obsidian-dark' });
    assert.equal(await h.f.evaluate(() => [document.documentElement.dataset.theme, Number(document.documentElement.style.zoom) > 1.2].join()), 'dark,true');
    await h.select('舍衛國', 1);
    const near = async (sel) => {
      const p = await h.at('舍衛國', 1);
      const b = await (await h.page.$(sel)).boundingBox();
      return Math.min(Math.abs(b.y + b.height - p.y), Math.abs(b.y - p.y)) < 60 && b.x < p.x2 && b.x + b.width > p.x1;
    };
    assert.ok(await near('#selectionSharePopup'));
    await h.page.click('#selectionSharePopup [data-hl-color="r"]');
    await h.page.waitForSelector('#hlNoteEditor:not([hidden])');
    assert.ok(await near('#hlNoteEditor'));
    await h.ctx.close();
  });

  test('頁面自己送訊息：不能新增、刪除劃線，也打不開別頁的筆記', async (t) => {
    if (opts().skip) return t.skip(opts().skip);
    const h = await open({}, [mark('m1', '隔開3', { line: 9 }), { ...mark('m2', '別頁'), filePath: '對照/經.md', n: '別頁的筆記', nAt: 5 }]);
    await h.f.waitForFunction(() => CSS.highlights.has('mdview-r'));
    await h.f.evaluate((r) => {
      const send = (m) => parent.postMessage(Object.assign({ mdview: 1 }, m), '*');
      send({ type: 'mark', id: 'm2', rects: r, note: 1 });
      send({ type: 'at', id: 'm2', rects: r, edit: true });
      send({ type: 'hits', hits: [{ id: 'm2', rects: r, where: '<img src=x onerror=alert(1)>' }, null, 5] });
      send({ type: 'select', text: '<b>x</b>', rects: r, anchor: { q: '假的' }, over: ['m1', 'm2'] });
    }, RECTS);
    await h.page.waitForSelector('#selectionSharePopup.visible');
    assert.equal(await h.page.evaluate(() => !!document.querySelector('#hlNoteEditor:not([hidden])')), false);
    await h.page.click('#selectionSharePopup [data-hl-color="r"]'); // 讀者真的按了：只多這一處，別的不少
    assert.deepEqual((await h.saved()).map(x => x.id).slice(0, 2), ['m1', 'm2']);
    assert.equal((await h.saved()).length, 3);
    assert.equal(await h.f.evaluate(() => got.join('').includes('別頁')), false);
    await h.ctx.close();
  });

  test('從書籤點劃線：開到那一頁並捲過去；手機點劃線出現小選單、筆記框在下方；回到經文照常', async (t) => {
    if (opts().skip) return t.skip(opts().skip);
    const h = await open({ viewport: { width: 390, height: 780 }, hasTouch: true, isMobile: true }, [mark('k1', '獨一處：凡所有相', { line: 12 })]);
    await h.page.goto(`${base}/?file=${encodeURIComponent('對照/經.md')}`);
    await h.page.waitForFunction(() => document.getElementById('markdownBody').textContent.includes('如是我聞') && window.mdwNotes);
    await h.page.evaluate(() => window.mdwNotes.open(null, 'k1'));
    h.f = await h.frame();
    await h.f.waitForFunction(() => { const r = [...(CSS.highlights.get('mdview-r') || [])][0]; if (!r) return false; const b = r.getBoundingClientRect(); return b.top > 0 && b.bottom < innerHeight; });
    const p = await h.at('獨一處');
    await h.page.touchscreen.tap((p.x1 + p.x2) / 2, p.y);
    await h.page.waitForSelector('#selectionSharePopup.visible.hl-edit.touch');
    await h.page.click('#selectionHlNoteBtn');
    await h.page.waitForSelector('#hlNoteEditor.sheet:not([hidden])');
    await h.ctx.close();
  });

  test('對讀：開在第二格的互動網頁也能劃線，側欄列得出來、點了會跳', async (t) => {
    if (opts().skip) return t.skip(opts().skip);
    const h = await open({ viewport: { width: 1600, height: 900 } }, [mark('v1', '獨一處：凡所有相', { line: 12 })], { 'mdw-notes-panel-v1': '1' });
    await h.page.goto(`${base}/?file=${encodeURIComponent('對照/經.md')}`);
    await h.page.waitForFunction(() => document.getElementById('markdownBody').textContent.includes('如是我聞') && window.mdwSplit);
    await h.page.evaluate((f) => { window.mdwSplit.openBeside(f); }, FILE);
    const pane = await (await h.page.waitForSelector('.split-frame')).contentFrame();
    const el = await pane.waitForSelector('.html-page-frame');
    h.f = await el.contentFrame();
    await h.f.waitForFunction(() => CSS.highlights.has('mdview-r'));
    const p = await h.f.evaluate(() => { const g = document.createRange(), x = document.querySelector('p.a').firstChild, i = x.data.indexOf('我聞'); g.setStart(x, i); g.setEnd(x, i + 2); const b = g.getBoundingClientRect(); return { x1: b.left + 1, x2: b.right - 1, y: b.top + b.height / 2 }; });
    const o = await el.boundingBox();
    await h.page.mouse.move(o.x + p.x1, o.y + p.y); await h.page.mouse.down();
    await h.page.mouse.move(o.x + p.x2, o.y + p.y, { steps: 4 }); await h.page.mouse.up();
    await pane.waitForSelector('#selectionSharePopup.visible.in-page');
    await pane.click('#selectionSharePopup [data-hl-color="g"]');
    await pane.waitForSelector('#hlNoteEditor:not([hidden])');
    await h.page.keyboard.press('Escape');
    assert.deepEqual((await h.saved()).map(x => x.q).sort(), ['我聞', '獨一處：凡所有相'].sort());
    await h.page.waitForFunction(() => [...document.querySelectorAll('.np-line')].map(e => e.textContent).join() === '第1分,第6分');
    await h.page.click('[data-np-go="v1"]');
    await h.f.waitForFunction(() => CSS.highlights.has('mdview-flash'));
    await h.ctx.close();
  });
});
