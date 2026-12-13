/**
 * @file tests/test-search-results-controls.test.js
 *
 * 全文搜尋結果頁控制項重新安排（2026-12-07 使用者在審計報告選定）：
 * - 搜尋框（保留搜尋鈕）→ 資料夾藥丸 → 黏在頂端的工具列（處數・範圍・寬鬆｜精確・排序・完整｜精簡・全部收合）
 * - 窄版工具列收成「篩選・排序」底部面板
 * - 經名列黏在工具列下面、可收合；「打開本經」開到這部的第一處（文件裡最前面那一處）
 * - 每處上方顯示品名／卷（伺服器依 Markdown 標題算出 sec），沒有才顯示行數
 * - 結果頁開著時側欄當結果目錄（依資料夾分組），範圍、排序收起來；搜尋框保留（2026-12-13 使用者要求），
 *   帶上目前關鍵字，可就地修改後按 Enter 重搜
 */
const { test, describe, before, after } = require('node:test');
const assert = require('node:assert/strict');
const { spawn } = require('node:child_process');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const ROOT_DIR = path.resolve(__dirname, '..');
const text = require('../lib/text');
const CSS = fs.readFileSync(path.join(ROOT_DIR, 'style.css'), 'utf8');
const HTML = fs.readFileSync(path.join(ROOT_DIR, 'index.html'), 'utf8');

describe('品名／卷：sectionLabel', () => {
  const doc = '# 《妙法蓮華經玄贊》疏文斷句\n\n## 編輯\n\nx\n# **妙法蓮華經玄贊卷第一本 **\n\n## （序品）\n\naaa\n# 妙法蓮華經玄贊卷第一末\r\nbbb\n';
  const heads = text.headingIndex(doc);
  test('找出標題與行號（去掉 ** 與 #）', () => {
    assert.deepEqual(heads.map(h => [h.line, h.level, h.text]), [
      [1, 1, '《妙法蓮華經玄贊》疏文斷句'], [3, 2, '編輯'], [6, 1, '妙法蓮華經玄贊卷第一本'], [8, 2, '（序品）'], [11, 1, '妙法蓮華經玄贊卷第一末'],
    ]);
  });
  test('最近的標題加上一層；經名（第一個標題）不算；「某某卷第一本」截成「卷第一本」', () => {
    assert.equal(text.sectionLabel(heads, 1), '');
    assert.equal(text.sectionLabel(heads, 10), '卷第一本 › （序品）');
    assert.equal(text.sectionLabel(heads, 12), '卷第一末');
  });
  test('只讀檔案中間一段（大檔分段）時，第一個標題就是這一段的標題', () => {
    const h2 = text.headingIndex('## 譬喻品第三\n\n須菩提\n');
    assert.equal(text.sectionLabel(h2, 3, false), '譬喻品第三');
    assert.equal(text.sectionLabel(h2, 3, true), '');
  });
  test('沒有標題：空字串（前端改顯示行數）', () => {
    assert.equal(text.sectionLabel(text.headingIndex('沒有標題'), 1), '');
  });
});

describe('結構', () => {
  test('側欄排序改用跟結果頁一樣的名稱', () => {
    assert.match(HTML, /data-sort="relevance">相關度</);
    assert.match(HTML, /data-sort="file-asc">經名</);
    assert.match(HTML, /data-sort="count-desc">處數多的在前</);
    assert.ok(!/命中數|檔名 A→Z/.test(HTML));
  });
  test('結果頁開著時側欄收起重複的控制項，但搜尋框保留', () => {
    const rule = CSS.match(/((?:body\.search-view-open #panelSearch [^{]+,\s*)+body\.search-view-open #panelSearch [^{]+)\{ display: none !important; \}/);
    assert.ok(rule, '找到收起規則');
    assert.match(rule[1], /\.panel-actions/);
    assert.match(rule[1], /\.search-folder-wrapper/);
    assert.ok(!/search-input-wrapper/.test(rule[1]), '搜尋框不收起');
  });
  test('工具列黏頂、經名列黏在工具列下面、窄版用容器查詢切換', () => {
    assert.match(CSS, /\.srp-bar \{ position: sticky; top: 0;/);
    assert.match(CSS, /\.srp-gh \{ position: sticky; top: var\(--srp-bar-h, 56px\);/);
    assert.match(CSS, /@container \(max-width: 700px\) \{\s*\.srp-wide \{ display: none !important; \}/);
    assert.match(CSS, /\.srp-brief \.srp-tx \{ max-height: calc\(1\.75em \* 2\); \}/);
  });
});

function loadPlaywright() { try { return require('playwright'); } catch (_) { return null; } }

function startServer(env, { timeoutMs = 60000 } = {}) {
  return new Promise((resolve, reject) => {
    const child = spawn(process.execPath, ['server.js'], { cwd: ROOT_DIR, env: { ...process.env, ...env }, stdio: ['ignore', 'pipe', 'pipe'] });
    let out = '';
    const timer = setTimeout(() => { child.kill('SIGKILL'); reject(new Error(`server not ready:\n${out}`)); }, timeoutMs);
    const onData = (chunk) => {
      out += chunk.toString();
      const m = out.match(/MDWEBVIEW_READY port=(\d+)/);
      if (m) { clearTimeout(timer); resolve({ child, port: Number(m[1]) }); }
    };
    child.stdout.on('data', onData);
    child.stderr.on('data', onData);
    child.once('error', (err) => { clearTimeout(timer); reject(err); });
    child.once('exit', (code) => { clearTimeout(timer); reject(new Error(`server exited ${code}:\n${out}`)); });
  });
}

function stopServer(child) {
  return new Promise((resolve) => {
    if (!child || child.exitCode !== null) return resolve();
    child.once('exit', () => resolve());
    child.kill('SIGTERM');
    setTimeout(() => { if (child.exitCode === null) child.kill('SIGKILL'); resolve(); }, 8000).unref();
  });
}

const P = '如是我聞，一時佛在舍衛國祇樹給孤獨園，與大比丘眾千二百五十人俱。爾時世尊食時著衣持鉢，入舍衛大城乞食。';
function writeVault(dir) {
  const put = (rel, body) => { fs.mkdirSync(path.dirname(path.join(dir, rel)), { recursive: true }); fs.writeFileSync(path.join(dir, rel), body); };
  // 長經：卷／品標題，須菩提出現在三個品
  put('甲部/長經.md', `# 長經\n\n## 長經卷第一\n\n### 序品第一\n\n${P.repeat(3)}\n\n${P}時須菩提在大眾中。\n\n### 方便品第二\n\n${P.repeat(3)}\n\n${P}須菩提白佛言。\n\n## 長經卷第二\n\n### 譬喻品第三\n\n${P.repeat(3)}\n\n${P}長老須菩提。\n`);
  // 沒有標題的短經：顯示行數
  put('甲部/短經.md', `${P}\n\n須菩提言。\n`);
  put('乙部/別經.md', `# 別經\n\n須菩提。\n`);
}

describe('瀏覽器實測', () => {
  const pw = loadPlaywright();
  const skip = !pw ? '未安裝 playwright' : false;
  let child = null, port = 0, tmp = '', browser = null;

  before(async () => {
    if (skip) return;
    try { browser = await pw.chromium.launch(); } catch (_) { browser = null; return; }
    tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'mdw-srpctl-'));
    const mdRoot = path.join(tmp, 'vault');
    writeVault(mdRoot);
    ({ child, port } = await startServer({
      MDW_DEPLOY_TARGET: 'win-app', PORT: '0', HOST: '127.0.0.1',
      MDW_USER_DATA: tmp, CONFIG_PATH: path.join(tmp, 'config.json'),
      LOG_DIR: path.join(tmp, 'logs'), INDEX_DIR: path.join(tmp, 'index'),
      MD_ROOT: mdRoot, DICTIONARY_PATH: path.join(tmp, 'dicts'), DICTIONARY_ENABLED: 'false',
      MDW_RENDER_POOL_SIZE: '1', MDW_INDEX_POOL_SIZE: '1'
    }));
  });

  after(async () => {
    if (browser) await browser.close().catch(() => {});
    await stopServer(child);
    if (tmp) { try { fs.rmSync(tmp, { recursive: true, force: true }); } catch (_) {} }
  });

  async function open(t, opts) {
    if (!browser) { t.skip('無法啟動 Chromium'); return null; }
    const ctx = await browser.newContext({ serviceWorkers: 'block', ...opts });
    const page = await ctx.newPage();
    const errors = [];
    page.on('pageerror', e => { if (!/serviceWorker/.test(e.message)) errors.push(e.message); });
    await page.goto(`http://127.0.0.1:${port}/?search=${encodeURIComponent('須菩提')}`);
    await page.waitForSelector('#searchView:not([hidden]) .srp-group', { timeout: 20000 });
    await page.waitForTimeout(300);
    return { ctx, page, errors };
  }

  const metas = (page, file) => page.$$eval(`#srpList .srp-group[data-file="${file}"] .srp-meta`, els => els.map(e => e.textContent));

  test('桌機：工具列、品名、收合、打開本經、精簡、側欄只剩目錄', { skip }, async (t) => {
    const h = await open(t, { viewport: { width: 1280, height: 800 } }); if (!h) return;
    const { page, errors } = h;
    try {
      // 搜尋鈕保留；大標題只給報讀
      assert.ok(await page.isVisible('#srpForm .srp-go'));
      assert.ok(await page.isVisible('#srpBar #srpScope'));
      assert.ok(!(await page.isVisible('#srpBar [data-srp-sheet]')), '寬版不顯示「篩選・排序」');
      assert.equal(await page.$eval('#srpTitle', el => el.getBoundingClientRect().width <= 1), true);
      // 側欄：搜尋框保留並帶上關鍵字；範圍、排序收起來，目錄依資料夾分組
      assert.ok(await page.isVisible('#globalSearchInput'));
      assert.equal(await page.inputValue('#globalSearchInput'), '須菩提');
      assert.ok(!(await page.isVisible('#searchFolderSelect')));
      assert.deepEqual((await page.$$eval('#searchResults .srp-toc-h', els => els.map(e => e.textContent))).sort(), ['乙部', '甲部']);
      // 品名／卷；沒有標題的顯示行數
      const m = await metas(page, '甲部/長經.md');
      assert.deepEqual(m, ['卷第一 › 序品第一', '卷第一 › 方便品第二', '卷第二 › 譬喻品第三']);
      assert.match((await metas(page, '甲部/短經.md'))[0], /^第 \d+ 行$/);
      // 工具列黏頂：捲下去還在，並帶上搜尋字
      await page.evaluate(() => { const c = document.getElementById('content'); c.scrollTop = c.scrollHeight; });
      await page.waitForTimeout(300);
      const bar = await page.$eval('#srpBar', el => ({ top: el.getBoundingClientRect().top - document.getElementById('content').getBoundingClientRect().top, stuck: el.classList.contains('stuck') }));
      assert.ok(Math.abs(bar.top) < 2, `工具列黏在頂端（${bar.top}）`);
      await page.evaluate(() => { document.getElementById('content').scrollTop = 0; });
      // 收合一部
      const sel = '#srpList .srp-group[data-file="甲部/長經.md"]';
      await page.click(`${sel} .srp-gtog`);
      assert.equal(await page.$eval(`${sel} .srp-gb`, el => el.hidden), true);
      assert.equal(await page.getAttribute(`${sel} .srp-gtog`, 'aria-expanded'), 'false');
      await page.click(`${sel} .srp-gt`);
      assert.equal(await page.$eval(`${sel} .srp-gb`, el => el.hidden), false, '點經名再展開');
      // 全部收合／展開
      await page.click('[data-srp-collapse-all]');
      assert.equal(await page.$$eval('#srpList .srp-gb', els => els.every(e => e.hidden)), true);
      assert.equal(await page.getAttribute('[data-srp-collapse-all]', 'aria-label'), '全部展開');
      await page.click('[data-srp-collapse-all]');
      assert.equal(await page.$$eval('#srpList .srp-gb', els => els.every(e => !e.hidden)), true);
      // 精簡兩行，記住設定
      await page.click('#srpBar [data-srp-density="brief"]');
      assert.ok(await page.$('.srp-page.srp-brief'));
      const lines = await page.$eval(`${sel} .srp-tx`, el => Math.round(el.getBoundingClientRect().height / parseFloat(getComputedStyle(el).lineHeight)));
      assert.equal(lines, 2);
      assert.equal(await page.evaluate(() => localStorage.getItem('mdWebview-srp-density')), 'brief');
      await page.click('#srpBar [data-srp-density="full"]');
      // 比對方式：分段按鈕標出目前狀態
      const loose = await page.getAttribute('#srpBar [data-srp-mode="loose"]', 'aria-pressed');
      const strict = await page.getAttribute('#srpBar [data-srp-mode="strict"]', 'aria-pressed');
      assert.notEqual(loose, strict);
      // 打開本經：到文件裡最前面那一處
      const first = await page.$$eval(`${sel} .srp-hit`, els => Math.min(...els.map(e => Number(e.dataset.line))));
      await page.click(`${sel} .srp-gopen`);
      await page.waitForSelector('#srpNav:not([hidden])', { timeout: 15000 });
      assert.match(await page.textContent('#srpNav .srp-nav-pos'), /^第 \d+／3 處$/);
      assert.match(page.url(), new RegExp(`[?&]line=${first}\\b|L${first}\\b|:${first}\\b|${first}`));
      assert.deepEqual(errors, []);
    } finally { await h.ctx.close(); }
  });

  test('手機：「篩選・排序」面板（範圍、比對、排序、片段長度、全部收合）', { skip }, async (t) => {
    const h = await open(t, { viewport: { width: 375, height: 740 }, hasTouch: true, isMobile: true, deviceScaleFactor: 1 }); if (!h) return;
    const { page, errors } = h;
    try {
      assert.ok(await page.isVisible('#srpBar [data-srp-sheet]'));
      assert.ok(!(await page.isVisible('#srpBar #srpScope')), '窄版不顯示範圍下拉');
      await page.tap('#srpBar [data-srp-sheet]');
      await page.waitForSelector('#srpSheet .srp-sheet[role="dialog"]');
      const labels = await page.$$eval('#srpSheet .srp-opt span:first-of-type', els => els.map(e => e.textContent));
      assert.equal(labels[0], '全部資料夾');
      assert.deepEqual(labels.slice(1, 3).sort(), ['乙部', '甲部']);
      assert.equal(labels[labels.length - 1], '只比對經名');
      // 換片段長度：面板不關、焦點留在按鈕上
      await page.tap('#srpSheet [data-srp-density="brief"]');
      assert.equal(await page.$eval('#srpSheet', el => el.hidden), false);
      assert.equal(await page.evaluate(() => document.activeElement && document.activeElement.getAttribute('data-srp-density')), 'brief');
      assert.ok(await page.$('.srp-page.srp-brief'));
      // 全部收合
      await page.tap('#srpSheet [data-srp-all="shut"]');
      assert.equal(await page.$$eval('#srpList .srp-gb', els => els.every(e => e.hidden)), true);
      // 範圍：選乙部 → 重新搜尋只剩一部
      await page.check('#srpSheet input[value="乙部"]');
      await page.waitForFunction(() => document.querySelectorAll('#srpList .srp-group').length === 1, null, { timeout: 15000 });
      assert.equal(await page.evaluate(() => document.activeElement && document.activeElement.value), '乙部', '重新搜尋後焦點留在面板裡');
      // Esc／完成關閉
      await page.tap('#srpSheet .srp-done');
      assert.equal(await page.$eval('#srpSheet', el => el.hidden), true);
      assert.deepEqual(errors, []);
    } finally { await h.ctx.close(); }
  });

  test('側欄搜尋框：結果頁開著時就地改關鍵字，按 Enter 重搜並更新結果頁（桌機）', { skip }, async (t) => {
    const h = await open(t, { viewport: { width: 1280, height: 800 } }); if (!h) return;
    const { page, errors } = h;
    try {
      await page.fill('#globalSearchInput', '長老須菩提');
      await page.press('#globalSearchInput', 'Enter');
      await page.waitForFunction(() => document.getElementById('srpInput') && document.getElementById('srpInput').value === '長老須菩提'
        && document.querySelectorAll('#srpList .srp-group').length === 1, null, { timeout: 15000 });
      assert.ok(await page.isVisible('#searchView'));
      assert.ok(await page.isVisible('#globalSearchInput'), '重搜後側欄搜尋框還在');
      assert.match(decodeURIComponent(page.url()), /search=長老須菩提/);
      // 反過來：在結果頁的搜尋框改字，側欄搜尋框跟著同步
      await page.fill('#srpInput', '須菩提言');
      await page.press('#srpInput', 'Enter');
      await page.waitForFunction(() => document.getElementById('globalSearchInput').value === '須菩提言'
        && document.querySelectorAll('#srpList .srp-group').length === 1, null, { timeout: 15000 });
      assert.deepEqual(errors, []);
    } finally { await h.ctx.close(); }
  });

  test('側欄搜尋框：手機 375 打開抽屜也看得到，按 Enter 重搜', { skip }, async (t) => {
    const h = await open(t, { viewport: { width: 375, height: 740 }, hasTouch: true, isMobile: true, deviceScaleFactor: 1 }); if (!h) return;
    const { page, errors } = h;
    try {
      await page.tap('#sidebarToggle');
      await page.waitForTimeout(400);
      assert.ok(await page.isVisible('#globalSearchInput'));
      assert.equal(await page.inputValue('#globalSearchInput'), '須菩提');
      await page.fill('#globalSearchInput', '長老須菩提');
      await page.press('#globalSearchInput', 'Enter');
      await page.waitForFunction(() => document.getElementById('srpInput') && document.getElementById('srpInput').value === '長老須菩提'
        && document.querySelectorAll('#srpList .srp-group').length === 1, null, { timeout: 15000 });
      assert.deepEqual(errors, []);
    } finally { await h.ctx.close(); }
  });
});
