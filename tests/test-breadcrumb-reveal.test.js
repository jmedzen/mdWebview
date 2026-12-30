const { test, describe } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');

const ROOT_DIR = path.resolve(__dirname, '..');
const app = fs.readFileSync(path.join(ROOT_DIR, 'app.js'), 'utf8');
const css = fs.readFileSync(path.join(ROOT_DIR, 'style.css'), 'utf8');

function extractFunction(src, name) {
  const start = src.indexOf(`function ${name}(`);
  assert.ok(start >= 0, `app.js 應定義 ${name}()`);
  let depth = 0;
  for (let i = src.indexOf('{', start); i < src.length; i++) {
    if (src[i] === '{') depth++;
    else if (src[i] === '}' && --depth === 0) return src.slice(start, i + 1);
  }
  throw new Error(`無法擷取 ${name}()`);
}

describe('閱讀框麵包屑 — 點擊在檔案樹中定位並閃爍', () => {
  const header = extractFunction(app, 'renderContentHeader');
  const reveal = extractFunction(app, 'revealInFileTree');

  test('每一層 parent 與檔名都渲染成可點擊、可鍵盤操作的區段', () => {
    assert.match(header, /parts\.slice\(0, i \+ 1\)\.join\('\/'\)/, '每層資料夾應帶累積路徑');
    assert.match(header, /crumbs\.push\(\{ name: fileName, path: displayPath \}\)/);
    assert.match(header, /class="file-path-seg file-path-link" role="button" tabindex="0" data-reveal-path=/);
    assert.match(header, /e\.key === 'Enter' \|\| e\.key === ' '/);
  });

  test('辭典檔與內部測試文章不在主樹內，麵包屑不可點擊', () => {
    assert.match(header, /isDict \|\| inner\s*\n?\s*\? `<span class="file-path-seg">/);
  });

  test('定位前先展開側欄並切到檔案瀏覽器分頁', () => {
    assert.match(reveal, /sidebar\.classList\.remove\('collapsed'\)/);
    assert.match(reveal, /\.sidebar-tab\[data-tab="files"\]/);
  });

  test('展開所有上層資料夾，資料夾本身也展開', () => {
    assert.match(reveal, /expandTreeAncestors\(row\)/);
    // 資料夾本身也展開（file-tree.js setFolderOpen；還沒畫的下一層這時才畫）
    assert.match(reveal, /setFolderOpen\(row, true\)/);
  });

  test('卷動到中央並重新觸發閃爍動畫', () => {
    assert.match(reveal, /scrollIntoView\(\{ block: 'center'/);
    assert.match(reveal, /classList\.remove\('tree-reveal-flash'\)[\s\S]*offsetWidth[\s\S]*classList\.add\('tree-reveal-flash'\)/);
    assert.match(reveal, /animationend/);
  });

  test('CSS 定義閃爍動畫與可點擊樣式', () => {
    assert.match(css, /@keyframes tree-reveal-flash/);
    assert.match(css, /\.tree-item-row\.tree-reveal-flash\s*\{\s*animation: tree-reveal-flash/);
    assert.match(css, /\.content-header \.file-path-link\s*\{[^}]*cursor: pointer/);
  });
});

describe('資料夾段：打開資料夾總覽，同時在檔案樹中置中閃爍（回復 v5.3.0 前行為）', () => {
  const header = extractFunction(app, 'renderContentHeader');
  const reveal = extractFunction(app, 'revealInFileTree');

  test('資料夾段點擊後先開總覽，再 revealInFileTree 同一路徑', () => {
    assert.match(header, /await openFolderView\(folder\);[\s\S]{0,200}revealInFileTree\(folder, \{ openSidebar: !narrow \}\)/);
  });

  test('revealInFileTree 可選擇不打開收合的側欄（手機抽屜不蓋住總覽）', () => {
    assert.match(reveal, /function revealInFileTree\(treePath, opts\)/);
    assert.match(reveal, /if \(openSidebar && sidebar && sidebar\.classList\.contains\('collapsed'\)\)/);
  });
});

// ── 真瀏覽器：麵包屑點擊後，檔案樹的那一列卷到側欄中央並閃爍 ──
const { before, after } = require('node:test');
const { spawn } = require('node:child_process');
const os = require('node:os');

function loadPlaywright() {
  try { return require('playwright'); } catch (_) { return null; }
}

function startServer(env, { timeoutMs = 60000 } = {}) {
  return new Promise((resolve, reject) => {
    const child = spawn(process.execPath, ['server.js'], {
      cwd: ROOT_DIR, env: { ...process.env, ...env }, stdio: ['ignore', 'pipe', 'pipe']
    });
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

/** 合成語料：40 個資料夾撐出長長的檔案樹，目標經放在中間一個資料夾裡。 */
function makeCorpus(dir) {
  for (let i = 0; i < 40; i++) {
    const n = String(i).padStart(2, '0');
    const sub = path.join(dir, `${n}-部類`, `${n}-子類`);
    fs.mkdirSync(sub, { recursive: true });
    fs.writeFileSync(path.join(sub, `T${n}《經${n}》.md`), `# 經${n}\n\n如是我聞。\n`);
  }
}

describe('麵包屑定位：瀏覽器實測', () => {
  const pw = loadPlaywright();
  const skip = !pw ? '未安裝 playwright' : false;
  const SHOT_DIR = process.env.BREADCRUMB_SHOT_DIR || '';
  let child = null; let port = 0; let tmp = ''; let browser = null;

  before(async () => {
    if (skip) return;
    try { browser = await pw.chromium.launch(); } catch (_) { browser = null; return; }
    tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'mdw-crumb-'));
    const mdRoot = path.join(tmp, 'md');
    makeCorpus(mdRoot);
    const started = await startServer({
      MDW_DEPLOY_TARGET: 'win-app', PORT: '0', HOST: '127.0.0.1',
      MDW_USER_DATA: tmp, CONFIG_PATH: path.join(tmp, 'config.json'), LOG_DIR: path.join(tmp, 'logs'),
      MD_ROOT: mdRoot, DICTIONARY_PATH: path.join(tmp, 'dicts'), DICTIONARY_ENABLED: 'false',
      MDW_RENDER_POOL_SIZE: '1', MDW_INDEX_POOL_SIZE: '1'
    });
    child = started.child; port = started.port;
  });

  after(async () => {
    if (browser) await browser.close().catch(() => {});
    await stopServer(child);
    if (tmp) { try { fs.rmSync(tmp, { recursive: true, force: true }); } catch (_) {} }
  });

  const FILE = '20-部類/20-子類/T20《經20》.md';

  async function openReader(t, ctxOpts) {
    if (!browser) { t.skip('無法啟動 Chromium'); return null; }
    const ctx = await browser.newContext({ viewport: { width: 1280, height: 800 }, serviceWorkers: 'block', ...ctxOpts });
    const page = await ctx.newPage();
    await page.goto(`http://127.0.0.1:${port}/?file=${encodeURIComponent(FILE)}`, { waitUntil: 'networkidle' });
    // 電腦版的路徑在經名小卡裡，頁頂那一份只在手機顯示
    await page.waitForSelector(ctxOpts ? '#contentHeader .file-path-link' : '#headerActiveFile:not([hidden])');
    // 先把檔案樹卷回頂端，確保定位真的有卷動
    await page.evaluate(() => { document.querySelectorAll('#sidebar *').forEach((el) => { if (el.scrollTop) el.scrollTop = 0; }); });
    return { ctx, page };
  }

  /** 該列是否在側欄可見範圍、且離可見區中線不超過一列高。 */
  async function rowState(page, treePath) {
    return page.evaluate((p) => {
      const row = document.querySelector(`.tree-item-row[data-path="${CSS.escape(p)}"]`);
      if (!row) return null;
      let sc = row.parentElement;
      while (sc && !(sc.scrollHeight > sc.clientHeight && /auto|scroll/.test(getComputedStyle(sc).overflowY))) sc = sc.parentElement;
      const r = row.getBoundingClientRect(); const s = sc.getBoundingClientRect();
      return {
        offCenter: Math.abs((r.top + r.height / 2) - (s.top + s.height / 2)),
        rowH: r.height,
        scrolled: sc.scrollTop,
        flashing: row.classList.contains('tree-reveal-flash') || getComputedStyle(row).animationName === 'tree-reveal-flash'
      };
    }, treePath);
  }

  async function waitCentered(page, treePath) {
    let st = null;
    for (let i = 0; i < 30; i++) {
      st = await rowState(page, treePath);
      if (st && st.offCenter <= st.rowH) return st;
      await page.waitForTimeout(100);
    }
    return st;
  }

  test('桌機：經名小卡點資料夾 → 打開資料夾總覽，檔案樹該資料夾置中並閃爍', { skip }, async (t) => {
    const h = await openReader(t); if (!h) return;
    try {
      const folder = '20-部類/20-子類';
      await h.page.click('#headerActiveFile');
      await h.page.click(`#titleCard [data-tc-folder="${folder}"]`);
      await h.page.waitForSelector('#folderView:not([hidden])');
      const st = await waitCentered(h.page, folder);
      assert.ok(st, '檔案樹找不到資料夾列');
      assert.ok(st.scrolled > 0, '檔案樹應卷動');
      assert.ok(st.offCenter <= st.rowH, `應置中（偏離 ${st.offCenter}px）`);
      assert.equal(st.flashing, true, '應閃爍');
      if (SHOT_DIR) await h.page.screenshot({ path: path.join(SHOT_DIR, 'desk-folder.png') });
    } finally { await h.ctx.close(); }
  });

  test('桌機：經名小卡「在檔案樹中找到這一篇」→ 檔案樹該經置中並閃爍', { skip }, async (t) => {
    const h = await openReader(t); if (!h) return;
    try {
      await h.page.click('#headerActiveFile');
      await h.page.click('#titleCard [data-tc="locate"]');
      const st = await waitCentered(h.page, FILE);
      assert.ok(st, '檔案樹找不到經名列');
      assert.ok(st.scrolled > 0, '檔案樹應卷動');
      assert.ok(st.offCenter <= st.rowH, `應置中（偏離 ${st.offCenter}px）`);
      assert.equal(st.flashing, true, '應閃爍');
      if (SHOT_DIR) await h.page.screenshot({ path: path.join(SHOT_DIR, 'desk-file.png') });
    } finally { await h.ctx.close(); }
  });

  test('手機：點資料夾段 → 只開總覽、不蓋上側欄', { skip }, async (t) => {
    const h = await openReader(t, { viewport: { width: 375, height: 760 }, isMobile: true, hasTouch: true });
    if (!h) return;
    try {
      await h.page.click('#contentHeader .file-path-folder[data-folder-path="20-部類"]');
      await h.page.waitForSelector('#folderView:not([hidden])');
      await h.page.waitForTimeout(300);
      assert.equal(await h.page.evaluate(() => document.getElementById('sidebar').classList.contains('collapsed')), true);
      if (SHOT_DIR) await h.page.screenshot({ path: path.join(SHOT_DIR, 'phone-folder.png') });
    } finally { await h.ctx.close(); }
  });
});
