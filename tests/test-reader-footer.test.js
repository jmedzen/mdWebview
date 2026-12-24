// 卷終頁尾（2026-12-03 頁尾審計方案 B 第一期，app.js §17f）。
// 每篇讀到最後：卷終＋回向偈、「接著讀」下一篇（同資料夾、依目錄樹、不含總目錄）、上一篇／本部目錄、動作列。
// 作者手寫的「[[…|前一篇]] · [[…|目錄]] · [[…|後一篇]]」收起、改用它指定的目標；最後一篇的「後一篇」若繞回第一篇不採用。
const { test, describe, before, after } = require('node:test');
const { readFrontendSrc } = require('./helpers/frontend-src');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const os = require('node:os');
const { spawn } = require('node:child_process');

const ROOT_DIR = path.resolve(__dirname, '..');
const read = (f) => fs.readFileSync(path.join(ROOT_DIR, f), 'utf8');

describe('卷終頁尾：設定與結構', () => {
  test('index.html 有頁尾容器，且放在 #markdownBody 之後（不進分段捲動的內文）', () => {
    const html = read('index.html');
    const body = html.indexOf('id="markdownBody"');
    const foot = html.indexOf('id="readerFooter"');
    assert.ok(body > 0 && foot > body, '#readerFooter 必須緊接在 #markdownBody 之後');
    assert.match(html, /id="settingsReaderFooterVerse"/, '後台要有卷終回向偈欄位');
  });
  test('回向偈：預設空白、公開設定白名單、後台存檔都有這個欄位', () => {
    assert.match(read('lib/config.js'), /readerFooterVerse:\s*''/);
    const server = read('server.js');
    assert.ok(require('../lib/public-settings').PUBLIC_SETTINGS.includes('readerFooterVerse'));
    assert.match(server, /config\.settings\.readerFooterVerse = /);
    assert.match(readFrontendSrc(), /announcementMessage, readerFooterVerse,/);
  });
  test('頁尾字級跟著閱讀字級（--content-font-size），不寫死 px', () => {
    const css = read('style.css');
    const seg = css.slice(css.indexOf('/* ── 卷終頁尾'), css.indexOf('@media (prefers-reduced-motion: reduce) {\n  .rf-next { transition: none; }'));
    assert.match(seg, /\.reader-footer \{[^}]*--rf-fs: min\(var\(--content-font-size, 16px\), 32px\)[^}]*font-size: var\(--rf-fs\)/);
    const px = [...seg.matchAll(/font-size:\s*([^;]+);/g)].map(m => m[1]).filter(v => /\d+px/.test(v));
    assert.deepEqual(px, [], `頁尾的 font-size 不可寫死 px：${px.join(', ')}`);
  });
  test('頁尾字型跟著閱讀字型（--cjk-serif，明體／黑體／楷體），整段不寫死字型', () => {
    const css = read('style.css');
    const seg = css.slice(css.indexOf('/* ── 卷終頁尾'), css.indexOf('@media (prefers-reduced-motion: reduce) {\n  .rf-next { transition: none; }'));
    const fams = [...seg.matchAll(/font-family:\s*([^;]+);/g)].map(m => m[1]);
    assert.match(seg, /\.reader-footer \{[^}]*font-family: var\(--cjk-serif\), serif;/);
    assert.deepEqual(fams.filter(v => v !== 'var(--cjk-serif), serif'), []);
  });
  test('卷終兩側線：原 120px／22vw 加長 70%', () => {
    assert.match(read('style.css'), /\.rf-colophon::after \{[^}]*width: min\(calc\(var\(--rf-fs\) \* 12\.75\), 37\.4vw\)/);
  });
  test('動作列：有「收藏」（＝書籤）、一列平分不折行、筆記數字是圖示角標', () => {
    const app = readFrontendSrc(); const css = read('style.css');
    assert.match(app, /acts\.push\(\['fav', 'fav', '收藏'\]\)/);
    assert.match(app, /if \(act === 'fav'\) \{[\s\S]{0,200}toggleBookmark\(fp,/);
    assert.match(app, /function updateBookmarkButtonUI\(filePath\) \{\n    if \(filePath === state\.currentFile\) updateReaderFooterFav\(filePath\);/, '書籤從別處改變時，頁尾收藏也要跟著變');
    assert.match(css, /\.rf-acts \{ display: flex; gap: 4px;/);
    assert.match(css, /\.rf-act \{\n  flex: 1 1 0;/);
  });
  test('頁尾在畫面上時，浮動「回到頂部」讓位', () => {
    assert.match(read('style.css'), /\.back-to-top\.visible\.footer-in-view \{[^}]*opacity: 0/);
  });
});

function loadPlaywright() { try { return require('playwright'); } catch (_) { return null; } }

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

const DIR = '10-測試/某部';
const HL_SEED = [{ id: 'hl-test-1', filePath: '10-測試/某部/講記01.md', line: 3, off: 0, q: '這是講記', pre: '', suf: '的內文', c: 'r', ts: 1 }];
const VERSE = '願以此功德　普及於一切';
function makeCorpus(md) {
  const d = path.join(md, DIR); fs.mkdirSync(d, { recursive: true });
  const long = '這是講記的內文。'.repeat(400);
  const nav = (p, n) => `\n\n---\n\n[[${p}|前一篇]] · [[0某部_總目錄|目錄]] · [[${n}|後一篇]]\n`;
  fs.writeFileSync(path.join(d, '0某部_總目錄.md'), '# 某部總目錄\n\n- [[講記01]]\n- [[講記02]]\n- [[講記03]]\n');
  fs.writeFileSync(path.join(d, '講記01.md'), `# 講記01\n\n${long}${nav('講記03', '講記02')}`);
  fs.writeFileSync(path.join(d, '講記02.md'), `# 講記02\n\n${long}\n`);
  // 最後一篇：作者把「後一篇」寫成繞回第一篇
  fs.writeFileSync(path.join(d, '講記03.md'), `# 講記03\n\n${long}${nav('講記02', '講記01')}`);
}

describe('卷終頁尾：實際開經', () => {
  const pw = loadPlaywright();
  const skip = !pw ? '未安裝 playwright' : false;
  let child = null; let port = 0; let tmp = ''; let browser = null;

  before(async () => {
    if (skip) return;
    try { browser = await pw.chromium.launch(); } catch (_) { browser = null; return; }
    tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'mdw-reader-footer-'));
    const md = path.join(tmp, 'md'); makeCorpus(md);
    fs.writeFileSync(path.join(tmp, 'config.json'), JSON.stringify({ settings: { readerFooterVerse: VERSE } }));
    const s = await startServer({
      MDW_DEPLOY_TARGET: 'win-app', PORT: '0', HOST: '127.0.0.1',
      MDW_USER_DATA: tmp, CONFIG_PATH: path.join(tmp, 'config.json'), LOG_DIR: path.join(tmp, 'logs'),
      MD_ROOT: md, DICTIONARY_PATH: path.join(tmp, 'dicts'), DICTIONARY_ENABLED: 'false',
      MDW_RENDER_POOL_SIZE: '1', MDW_INDEX_POOL_SIZE: '1'
    });
    child = s.child; port = s.port;
  });
  after(async () => {
    if (browser) await browser.close().catch(() => {});
    await stopServer(child);
    if (tmp) { try { fs.rmSync(tmp, { recursive: true, force: true }); } catch (_) {} }
  });

  async function openAt(file, viewport = { width: 1280, height: 800 }, fontSize = 0, opts = {}) {
    const ctx = await browser.newContext({ viewport });
    await ctx.addInitScript(([fs, hl]) => {
      try {
        localStorage.setItem('mdWebview-tts-hint-seen', '1');
        if (fs) localStorage.setItem('mdWebview-user-fontsize', String(fs));
        if (hl && !localStorage.getItem('mdWebview-user-highlights')) localStorage.setItem('mdWebview-user-highlights', JSON.stringify(hl));
      } catch (_) {}
    }, [fontSize, opts.highlights || null]);
    const page = await ctx.newPage();
    await page.goto(`http://127.0.0.1:${port}/?file=${encodeURIComponent(`${DIR}/${file}.md`)}`);
    await page.waitForSelector('#readerFooter:not([hidden]) .rf-colophon', { timeout: 20000 });
    await page.evaluate(() => { const c = document.getElementById('content'); c.scrollTop = c.scrollHeight; });
    await page.waitForTimeout(400);
    return { ctx, page };
  }
  const footText = (page) => page.evaluate(() => document.getElementById('readerFooter').innerText.replace(/\s+/g, ' '));

  test('中間一篇：卷終、回向偈、接著讀下一篇；手寫導覽收起；回到頂部讓位；點了打開下一篇', { skip }, async (t) => {
    if (!browser) return t.skip('chromium 無法啟動');
    const { ctx, page } = await openAt('講記01');
    try {
      const txt = await footText(page);
      assert.match(txt, /卷終/);
      assert.ok(txt.includes(VERSE.replace(/\s+/g, ' ')), `應有回向偈：${txt}`);
      assert.match(txt, /接著讀 講記02 某部 第 2／3 篇/);
      assert.match(txt, /上一篇 本部目錄/);
      const manual = await page.evaluate(() => [...document.querySelectorAll('.doc-manual-nav')].map(e => getComputedStyle(e).display));
      assert.deepEqual(manual, ['none', 'none'], '手寫導覽（含上方分隔線）應收起');
      // 第一篇：手寫的「前一篇」繞到最後一篇，不採用，上一篇停用
      assert.equal(await page.evaluate(() => document.querySelector('#readerFooter .rf-row2 .rf-btn').disabled), true, '第一篇沒有上一篇');
      assert.equal(await page.evaluate(() => document.querySelector('#readerFooter .rf-next').getAttribute('data-rf-go')), `${DIR}/講記02.md`);
      await page.waitForFunction(() => document.getElementById('backToTop').classList.contains('footer-in-view'));
      await page.click('.rf-next');
      await page.waitForFunction(() => decodeURIComponent(location.href).includes('講記02'));
      await page.waitForFunction(() => document.querySelector('#readerFooter .rf-next-n') && document.querySelector('#readerFooter .rf-next-n').textContent === '講記03');
    } finally { await ctx.close(); }
  });

  test('最後一篇：手寫的「後一篇」繞回第一篇不採用，改給上一層總覽與隨手翻一卷（手機）', { skip }, async (t) => {
    if (!browser) return t.skip('chromium 無法啟動');
    const { ctx, page } = await openAt('講記03', { width: 390, height: 844 });
    try {
      const txt = await footText(page);
      assert.match(txt, /某部・3 篇已讀到最後一篇/);
      assert.match(txt, /上一層總覽 隨手翻一卷/);
      assert.equal(await page.$('.rf-next'), null);
      const w = await page.evaluate(() => document.documentElement.scrollWidth);
      assert.ok(w <= 390, `手機不應橫向溢出（${w}）`);
    } finally { await ctx.close(); }
  });

  for (const [label, vp] of [['桌機', { width: 1280, height: 800 }], ['手機', { width: 375, height: 812 }]]) {
    test(`使用者字級：頁尾跟著內文放大縮小（${label}）`, { skip }, async (t) => {
      if (!browser) return t.skip('chromium 無法啟動');
      for (const fs of [12, 16, 24, 32]) {
        const { ctx, page } = await openAt('講記01', vp, fs, { highlights: HL_SEED });
        try {
          // 五顆全出現：朗讀開（測試站預設沒開朗讀，直接加 class）＋有劃線（我的筆記）
          await page.evaluate(() => document.body.classList.add('tts-enabled'));
          const m = await page.evaluate(() => {
            const px = (sel) => parseFloat(getComputedStyle(document.querySelector(sel)).fontSize);
            const line = document.querySelector('#readerFooter .rf-colophon');
            return {
              body: px('#markdownBody'), title: px('#readerFooter .rf-title'), next: px('#readerFooter .rf-next-n'),
              btn: px('#readerFooter .rf-btn'), act: px('#readerFooter .rf-act'), colophon: px('#readerFooter .rf-colophon'),
              line: parseFloat(getComputedStyle(line, '::before').width),
              colophonH: line.getBoundingClientRect().height,
              btnClipped: [...document.querySelectorAll('#readerFooter .rf-btn span')].some(e => e.scrollWidth > e.clientWidth + 1),
              scrollW: document.documentElement.scrollWidth,
              acts: [...document.querySelectorAll('#readerFooter .rf-act')].filter(e => e.offsetParent).map(e => { const r = e.getBoundingClientRect(); const sp = e.querySelector('span').getBoundingClientRect(); return sp.width <= r.width + 1; }),
              actTops: [...document.querySelectorAll('#readerFooter .rf-act')].filter(e => e.offsetParent).map(e => Math.round(e.getBoundingClientRect().top))
            };
          });
          assert.equal(m.body, fs, `內文應為 ${fs}px`);
          assert.equal(m.title, fs, `頁尾篇名應與內文同大（${fs}）`);
          assert.equal(m.colophon, fs);
          assert.equal(m.btn, fs * 0.875);
          assert.equal(m.act, fs * 0.75);
          assert.ok(Math.abs(m.next - fs * (vp.width <= 600 ? 1.0625 : 1.1875)) < 0.01, `接著讀篇名 ${m.next}`);
          if (vp.width > 600 && fs <= 24) assert.ok(Math.abs(m.line - fs * 12.75) < 1, `卷終線長 ${m.line}`); // 再大時線可縮短以容納寬度
          assert.ok(m.colophonH < fs * 2.2, `「卷終」應在同一行（高 ${m.colophonH}）`);
          assert.equal(m.btnClipped, false, `上一篇／本部目錄不應被截字（${fs}px）`);
          assert.ok(m.scrollW <= vp.width, `不應橫向溢出（${m.scrollW}）`);
          assert.ok(m.acts.every(Boolean), `動作列文字不應超出按鈕（${fs}px）`);
          assert.equal(m.actTops.length, 5, `五顆都要出現（${m.actTops.length}）`);
          assert.equal(new Set(m.actTops).size, 1, `五顆要在同一列（${fs}px：${m.actTops.join(',')}）`);
        } finally { await ctx.close(); }
      }
    });
  }

  test('收藏：頁尾按一下加入書籤、麵包屑「加書籤」同步變；再按取消', { skip }, async (t) => {
    if (!browser) return t.skip('chromium 無法啟動');
    const { ctx, page } = await openAt('講記02', { width: 390, height: 844 });
    try {
      const fav = '#readerFooter .rf-act[data-rf-act="fav"]';
      assert.equal(await page.$eval(fav, e => e.textContent.trim() + '|' + e.getAttribute('aria-pressed')), '收藏|false');
      await page.click(fav);
      await page.waitForFunction((s) => document.querySelector(s).getAttribute('aria-pressed') === 'true', fav);
      assert.equal(await page.$eval(fav, e => e.textContent.trim()), '已收藏');
      assert.equal(await page.$eval('#bookmarkBtn', e => e.getAttribute('aria-pressed')), 'true', '麵包屑的加書籤也要變成已加');
      const saved = await page.evaluate(() => JSON.parse(localStorage.getItem('mdWebview-user-bookmarks') || '[]').map(b => b.filePath));
      assert.ok(saved.some(p => p.endsWith('講記02.md')), `書籤裡要有這篇：${saved}`);
      // 從麵包屑取消，頁尾也跟著變回「收藏」
      await page.click('#bookmarkBtn');
      await page.waitForFunction((s) => document.querySelector(s).getAttribute('aria-pressed') === 'false', fav);
      assert.equal(await page.$eval(fav, e => e.textContent.trim()), '收藏');
    } finally { await ctx.close(); }
  });

  test('總目錄：從第一篇讀起', { skip }, async (t) => {
    if (!browser) return t.skip('chromium 無法啟動');
    const { ctx, page } = await openAt('0某部_總目錄');
    try {
      assert.match(await footText(page), /從第一篇讀起 講記01 某部 第 1／3 篇/);
    } finally { await ctx.close(); }
  });
});
