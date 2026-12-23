'use strict';
/**
 * 2026-12-23 性能審計第 1、6、8 項：從連結開經時經文先行、字型延後、少用的程式延後載入。
 */
const { test, describe, before, after } = require('node:test');
const assert = require('node:assert/strict');
const { spawn } = require('node:child_process');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const ROOT = path.resolve(__dirname, '..');
const read = (f) => fs.readFileSync(path.join(ROOT, f), 'utf8');
const { fileFromSearch, parseHint } = require('../boot-doc.js');

describe('boot-doc.js 純函式', () => {
  test('只有單純開經的網址才先行', () => {
    assert.equal(fileFromSearch('?file=' + encodeURIComponent('甲/經.md') + '&line=3'), '甲/經.md');
    for (const s of ['', '?listen', '?search=x&file=a.md', '?dir=a&file=a.md', '?verse=1']) assert.equal(fileFromSearch(s), '', s);
  });
  test('從預先下載的網址看出檔名與大檔', () => {
    assert.deepEqual(parseHint('/api/render?path=' + encodeURIComponent('甲.md') + '&line='), { file: '甲.md', large: false });
    assert.deepEqual(parseHint('/api/section-index?path=a.md'), { file: 'a.md', large: true });
    assert.equal(parseHint('/api/admin/status'), null);
  });
});

test('登記：boot-doc.js 在字型切換之前同步執行；延後的程式都有預快取', () => {
  const html = read('index.html'), sw = read('sw.js'), docker = read('Dockerfile');
  const boot = html.indexOf('<script src="boot-doc.js?v=__APP_VERSION__"></script>');
  assert.ok(boot > 0 && boot < html.indexOf('<script src="i18n/boot.js'));
  const lazy = [...html.matchAll(/<script type="text\/lazy" src="([^?"]+)\?v=__APP_VERSION__"><\/script>/g)].map(m => m[1]);
  assert.deepEqual(lazy.sort(), ['audio-join.js', 'kepan-mindmap.js', 'mindmap-explain.js', 'share-card.js']);
  for (const f of ['boot-doc.js', 'lazy-scripts.js', ...lazy]) {
    assert.ok(sw.includes(`'/${f}',`), f);
    assert.ok(docker.includes(` ${f} `), f);
  }
});

function loadPlaywright() { try { return require('playwright'); } catch (_) { return null; } }
function startServer(env) {
  return new Promise((resolve, reject) => {
    const child = spawn(process.execPath, ['server.js'], { cwd: ROOT, env: { ...process.env, ...env }, stdio: ['ignore', 'pipe', 'pipe'] });
    let out = '';
    const timer = setTimeout(() => { child.kill('SIGKILL'); reject(new Error(out)); }, 60000);
    const on = (c) => { out += c; const m = out.match(/MDWEBVIEW_READY port=(\d+)/); if (m) { clearTimeout(timer); resolve({ child, port: Number(m[1]) }); } };
    child.stdout.on('data', on); child.stderr.on('data', on);
  });
}

describe('瀏覽器實測', () => {
  let child, port, tmp, browser = null;
  const pw = loadPlaywright();
  before(async () => {
    tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'mdw-bootdoc-'));
    const root = path.join(tmp, 'vault', '甲部');
    fs.mkdirSync(root, { recursive: true });
    const secs = (n, k) => Array.from({ length: n }, (_, i) => `## 第${i + 1}品\n\n` + '如是我聞，一時佛在舍衛國。\n\n'.repeat(k)).join('\n');
    fs.writeFileSync(path.join(root, '小經.md'), `# 小經\n\n${secs(6, 12)}`);
    fs.writeFileSync(path.join(root, '大經.md'), `# 大經\n\n${secs(120, 80)}`);
    ({ child, port } = await startServer({
      MDW_DEPLOY_TARGET: 'win-app', PORT: '0', HOST: '127.0.0.1', MDW_USER_DATA: tmp, CONFIG_PATH: path.join(tmp, 'config.json'),
      LOG_DIR: path.join(tmp, 'logs'), INDEX_DIR: path.join(tmp, 'index'), MD_ROOT: path.join(tmp, 'vault'),
      DICTIONARY_PATH: path.join(tmp, 'dicts'), DICTIONARY_ENABLED: 'false', MDW_RENDER_POOL_SIZE: '1', MDW_INDEX_POOL_SIZE: '1'
    }));
    if (pw) { try { browser = await pw.chromium.launch(); } catch (_) { browser = null; } }
  });
  after(async () => {
    if (browser) await browser.close().catch(() => {});
    if (child) { const gone = new Promise(r => child.once('exit', r)); child.kill('SIGKILL'); await gone; }
    fs.rmSync(tmp, { recursive: true, force: true });
  });
  const open = async (t, qs, setup) => {
    if (!browser) { t.skip('無法啟動 Chromium'); return null; }
    const ctx = await browser.newContext({ serviceWorkers: 'block', viewport: { width: 1280, height: 800 } });
    t.after(() => ctx.close());
    const page = await ctx.newPage();
    page.errs = []; page.reqs = [];
    page.on('pageerror', e => { if (!/serviceWorker|sandboxed/.test(e.message)) page.errs.push(e.message); });
    page.on('request', r => page.reqs.push(decodeURIComponent(r.url())));
    if (setup) await setup(page);
    await page.goto(`http://127.0.0.1:${port}/${qs}`);
    return page;
  };
  const f = (name) => encodeURIComponent(`甲部/${name}.md`);

  for (const [name, api] of [['小經', '/api/render?'], ['大經', '/api/section-index?']]) {
    test(`${name}：目錄樹還沒回來就看得到經文；之後目錄標出本經`, async (t) => {
      let release; const gate = new Promise(r => { release = r; });
      const page = await open(t, `?file=${f(name)}`, p => p.route('**/api/tree-lite', async r => { await gate; await r.continue(); }));
      if (!page) return;
      await page.waitForFunction(() => /如是我聞/.test(document.getElementById('markdownBody').textContent), null, { timeout: 15000 });
      assert.ok(await page.isVisible('#contentWrapper'));
      assert.ok(!(await page.isVisible('#contentLoading')));
      assert.ok(!(await page.isVisible('#welcomeScreen')));
      release();
      await page.waitForSelector('#fileTree .tree-item-row.active', { state: 'attached', timeout: 10000 });
      assert.equal(page.reqs.filter(u => u.includes(api)).length >= 1, true);
      assert.ok(!page.reqs.some(u => u.includes('/assets/lotus/')), '沒有下載首頁蓮花圖');
      assert.deepEqual(page.errs, []);
      // 回首頁：首頁正常，蓮花才下載
      await page.click('.app-logo');
      await page.waitForSelector('#welcomeScreen', { state: 'visible' });
      await page.waitForFunction(() => { const i = document.querySelector('#homeLotus img'); return i && i.complete && i.naturalWidth > 0; }, null, { timeout: 10000 });
      await page.goBack();
      await page.waitForFunction(() => /如是我聞/.test(document.getElementById('markdownBody').textContent), null, { timeout: 10000 });
      assert.deepEqual(page.errs, []);
    });
  }

  test('帶行號的連結停在那一行；字型在經文出現後才載', async (t) => {
    let release; const gate = new Promise(r => { release = r; });
    const page = await open(t, `?file=${f('小經')}&line=100`, p => p.route('**/api/render?*', async r => { await gate; await r.continue(); }));
    if (!page) return;
    await page.waitForFunction(() => window.MdwLazy, null, { timeout: 10000 });
    await page.waitForTimeout(400);
    assert.equal(await page.getAttribute('#serifFontCss', 'media'), 'print');
    assert.ok(await page.isVisible('#contentLoading'), '等經文時顯示載入中');
    release();
    await page.waitForFunction(() => document.getElementById('serifFontCss').media === 'all', null, { timeout: 10000 });
    await page.waitForFunction(() => document.getElementById('content').scrollTop > 300, null, { timeout: 10000 });
  });

  test('檔案不存在：照舊顯示讀不到，不會卡在載入中', async (t) => {
    const page = await open(t, `?file=${f('沒有這部')}`);
    if (!page) return;
    await page.waitForFunction(() => !document.documentElement.classList.contains('boot-doc') && getComputedStyle(document.getElementById('contentLoading')).display === 'none' && document.getElementById('contentWrapper').style.display === 'block', null, { timeout: 15000 });
  });

  test('延後的程式會自動載好；還沒載好就按心智圖，載完會打開', async (t) => {
    let release; const gate = new Promise(r => { release = r; });
    const page = await open(t, `?file=${f('小經')}`, p => p.route('**/kepan-mindmap.js*', async r => { await gate; await r.continue(); }));
    if (!page) return;
    await page.waitForFunction(() => { const b = document.getElementById('tocMindmapBtn'); return b && !b.hidden; }, null, { timeout: 15000 });
    await page.evaluate(() => document.getElementById('tocMindmapBtn').click());
    assert.equal(await page.evaluate(() => !!window.MdwMindmap), false);
    release();
    await page.waitForSelector('.mm-node', { timeout: 10000 });
    await page.waitForFunction(() => window.ShareCard && window.AudioJoin && window.MdwMindmapExplain, null, { timeout: 10000 });
    assert.deepEqual(page.errs, []);
  });

  test('分享的心智圖連結（mm=2）直接打開', async (t) => {
    // 心智圖程式比經文晚到（網址已被 app.js 改寫）也要打開
    const page = await open(t, `?file=${f('小經')}&mm=2`, p => p.route('**/kepan-mindmap.js*', async r => { await p.waitForFunction(() => !location.search.includes('mm=')); await r.continue(); }));
    if (!page) return;
    await page.waitForSelector('.mm-node', { timeout: 10000 });
  });
});
