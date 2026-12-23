'use strict';
/**
 * @file tests/test-visual-usability-2026-12-23.test.js
 * 整站視覺與可用性審查的十項改進：用真瀏覽器量版面，免得之後改壞。
 */
const { test, describe, before, after } = require('node:test');
const assert = require('node:assert/strict');
const { spawn } = require('node:child_process');
const fs = require('fs');
const os = require('os');
const path = require('path');

const ROOT = path.resolve(__dirname, '..');
function loadPlaywright() {
  try { return require('playwright'); } catch (_) { return null; }
}

function startServer(env) {
  return new Promise((resolve, reject) => {
    const child = spawn(process.execPath, ['server.js'], { cwd: ROOT, env: { ...process.env, ...env }, stdio: ['ignore', 'pipe', 'pipe'] });
    let out = '';
    const timer = setTimeout(() => { child.kill('SIGKILL'); reject(new Error(`server not ready:\n${out}`)); }, 60000);
    const onData = (chunk) => {
      out += chunk;
      const m = out.match(/MDWEBVIEW_READY port=(\d+)/);
      if (m) { clearTimeout(timer); resolve({ child, port: Number(m[1]) }); }
    };
    child.stdout.on('data', onData);
    child.stderr.on('data', onData);
    child.once('exit', (code) => { clearTimeout(timer); reject(new Error(`server exited ${code}:\n${out}`)); });
  });
}

describe('視覺與可用性十項：瀏覽器實測', () => {
  const pw = loadPlaywright();
  const skip = !pw ? '未安裝 playwright' : false;
  const A = '03般若部類/T0235《金剛般若波羅蜜經》.md';
  const B = '03般若部類/T0236《金剛般若波羅蜜經》.md';
  let child = null, port = 0, tmp = '', browser = null;

  before(async () => {
    if (skip) return;
    try { browser = await pw.chromium.launch(); } catch (_) { return; }
    tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'mdw-vis-'));
    const md = path.join(tmp, 'md', '03般若部類');
    fs.mkdirSync(md, { recursive: true });
    for (const n of ['T0235', 'T0236']) {
      fs.writeFileSync(path.join(md, `${n}《金剛般若波羅蜜經》.md`), '# 金剛般若波羅蜜經\n\n如是我聞：\n\n' + '一時，佛在舍衛國祇樹給孤獨園。\n\n'.repeat(60));
    }
    ({ child, port } = await startServer({
      MDW_DEPLOY_TARGET: 'win-app', PORT: '0', HOST: '127.0.0.1',
      MDW_USER_DATA: tmp, CONFIG_PATH: path.join(tmp, 'config.json'), LOG_DIR: path.join(tmp, 'logs'),
      MD_ROOT: path.join(tmp, 'md'), DICTIONARY_PATH: path.join(tmp, 'dicts'), DICTIONARY_ENABLED: 'false',
      MDW_RENDER_POOL_SIZE: '1', MDW_INDEX_POOL_SIZE: '1'
    }));
  });

  after(async () => {
    if (browser) await browser.close().catch(() => {});
    if (child && child.exitCode === null) await new Promise((r) => { child.once('exit', r); child.kill('SIGTERM'); setTimeout(() => child.kill('SIGKILL'), 8000).unref(); });
    if (tmp) fs.rmSync(tmp, { recursive: true, force: true });
  });

  const PHONE = { viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true };
  const DESK = { viewport: { width: 1440, height: 900 } };

  /** 開一頁、執行 fn、收掉；頁面有未攔截的錯誤就算失敗。 */
  async function withPage(t, opts, url, fn) {
    if (!browser) { t.skip('無法啟動 Chromium'); return; }
    const ctx = await browser.newContext({ serviceWorkers: 'block', ...opts });
    try {
      const page = await ctx.newPage();
      const errs = [];
      page.on('pageerror', (e) => errs.push(e.message));
      await page.goto(`http://127.0.0.1:${port}${url}`, { waitUntil: 'networkidle' });
      await fn(page);
      assert.deepEqual(errs, []);
    } finally { await ctx.close(); }
  }
  const fileUrl = (f) => '/?file=' + encodeURIComponent(f);

  test('第 3 項：打不開的篇不進「最近讀過」', { skip }, (t) => withPage(t, DESK, fileUrl('nope.md'), async (page) => {
    await page.waitForSelector('.state-card');
    const recent = () => page.evaluate(() => Object.keys(localStorage).filter((k) => /recent/i.test(k)).map((k) => localStorage[k]).join());
    assert.doesNotMatch(await recent(), /nope/);
    assert.equal(await page.locator('.state-card-icon svg').count(), 1, '第 10 項：錯誤卡用線條圖示');
    await page.goto(`http://127.0.0.1:${port}${fileUrl(A)}`, { waitUntil: 'networkidle' });
    await page.waitForFunction(() => document.body.innerText.includes('如是我聞'));
    assert.match(await recent(), /T0235/, '打得開的篇照常記錄');
  }));

  test('第 5 項：電腦版頁頂不重複路徑，按鈕留著，經文第一句在畫面上半', { skip }, (t) => withPage(t, DESK, fileUrl(A), async (page) => {
    await page.waitForSelector('#contentHeader .bookmark-btn');
    assert.equal(await page.locator('#contentHeader .file-path').isVisible(), false);
    assert.equal(await page.locator('#copyLinkBtn').isVisible(), true);
    const y = await page.evaluate(() => [...document.querySelectorAll('.markdown-body p')].find((p) => p.textContent.includes('如是我聞')).getBoundingClientRect().top);
    assert.ok(y < 330, `第一句在 ${y}px`);
  }));

  test('第 6 項：對讀兩格的經文從同一條線開始', { skip }, (t) => withPage(t, DESK, `${fileUrl(A)}&with=${encodeURIComponent(B)}&split=lr`, async (page) => {
    await page.waitForFunction(() => document.body.classList.contains('split-on'));
    await page.waitForFunction(() => [...document.querySelectorAll('iframe')].some((f) => f.contentDocument && /如是我聞/.test(f.contentDocument.body.textContent)));
    await page.waitForTimeout(500);
    const [a, b] = await page.evaluate(() => {
      const y = (doc) => [...doc.querySelectorAll('.markdown-body p')].find((p) => p.textContent.includes('如是我聞')).getBoundingClientRect().top;
      const f = [...document.querySelectorAll('iframe')].find((x) => x.contentDocument && /如是我聞/.test(x.contentDocument.body.textContent));
      return [y(document), y(f.contentDocument) + f.getBoundingClientRect().top];
    });
    assert.ok(Math.abs(a - b) <= 2, `左 ${a}px、右 ${b}px`);
  }));

  test('第 9 項：手機首頁先今日推薦、後每日一詞；電腦次序不變', { skip }, async (t) => {
    const recFirst = (page) => page.evaluate(() => !!(document.getElementById('suggestListContainer').compareDocumentPosition(document.getElementById('homeWord')) & Node.DOCUMENT_POSITION_FOLLOWING));
    await withPage(t, PHONE, '/', async (page) => assert.equal(await recFirst(page), true));
    await withPage(t, DESK, '/', async (page) => assert.equal(await recFirst(page), false));
  });

  for (const [name, viewport] of [['手機直放', PHONE.viewport], ['手機橫放', { width: 844, height: 390 }], ['小手機橫放', { width: 667, height: 375 }]]) {
    test(`第 2、7 項：白骨觀${name}，標題與控制列都看得到，秒數不被切`, { skip }, (t) => withPage(t, { ...PHONE, viewport }, '/bones?step=8', async (page) => {
      await page.waitForSelector('#nx');
      const r = await page.evaluate(() => {
        const bar = document.querySelector('header').getBoundingClientRect().bottom;
        const out = [...document.querySelectorAll('#say h2, #say .ctl button, #say .ctl select')].filter((e) => e.offsetParent).filter((e) => {
          const q = e.getBoundingClientRect();
          return q.top < bar || q.bottom > innerHeight || q.right > innerWidth;
        }).map((e) => e.id || e.tagName);
        // 按鈕的字不可超出按鈕，也不可壓到旁邊
        for (const b of document.querySelectorAll('#say .ctl button')) if (b.offsetParent && b.scrollWidth > b.clientWidth + 1) out.push(b.id + ' 字超出');
        if (document.querySelector('#pl').getBoundingClientRect().right > document.querySelector('.auto select').getBoundingClientRect().left + 1) out.push('自動壓到秒數');
        // 選單實際寬度要放得下它自己的內容
        const sel = document.querySelector('.auto select'), copy = sel.cloneNode(true);
        copy.style.cssText = 'position:absolute;width:max-content;flex:none';
        sel.parentNode.append(copy);
        const need = copy.offsetWidth; copy.remove();
        return { out, need, have: sel.offsetWidth, wide: document.documentElement.scrollWidth - innerWidth };
      });
      assert.deepEqual(r.out, []);
      assert.ok(r.have >= r.need - 1, `秒數選單 ${r.have}px，內容要 ${r.need}px`);
      assert.ok(r.wide <= 0, '不可左右捲');
      assert.equal(await page.locator('#turn').isVisible(), false);
      await page.click('#more');
      assert.equal(await page.locator('#turn').isVisible(), true);
    }));
  }
});

describe('視覺與可用性十項：接線', () => {
  const read = (f) => fs.readFileSync(path.join(ROOT, f), 'utf8');
  test('第 1 項：不在全部筆記範圍時，先收起第二排篩選再提早返回', () => {
    const src = read('notes-panel.js');
    assert.match(src, /noteBar\.hidden = !isBm;\s*if \(isOffline\) \{/);
  });
  test('第 4 項：總目錄頁不自動換到科判分頁、不顯示膠囊', () => {
    assert.match(read('kepan-sidebar.js'), /index = on && S\.fileIndex < 0/);
  });
  test('第 8 項：膠囊字級有上限，手機往下讀時收著', () => {
    assert.match(read('style.css'), /\.kepan-nav-btn \{ font-size: min\(var\(--sidebar-font-size\), 17px\); \}/);
    assert.match(read('kepan-sidebar.js'), /reading && narrowMq\.matches && !atEnd && !headingInView\(\)/);
  });
});
