/**
 * @file tests/test-kepan-toc-null-payload.test.js
 *
 * 回歸（v5.7.2 近期錯誤）：讀過一篇有科判的講記，再打開沒有科判的「總目錄」，
 * 手機上網址列收合會觸發 resize → renderBar() 讀 S.payload.title，S.payload 已是 null：
 *   TypeError: null is not an object (evaluating 'P.title')  kepan-sidebar.js renderBar
 * 修正：換到沒有科判資料的篇時清掉目前所在科；resize 與 renderBar 都不在沒有資料時畫地標列。
 */
const { test, describe, before, after } = require('node:test');
const assert = require('node:assert/strict');
const { spawn } = require('node:child_process');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const ROOT_DIR = path.resolve(__dirname, '..');
const KEPAN_JS = fs.readFileSync(path.join(ROOT_DIR, 'kepan-sidebar.js'), 'utf8');

test('結構：沒有科判資料時清掉 hereId；resize 只在有資料時重畫地標列', () => {
  assert.match(KEPAN_JS, /S\.payload = null;\s*S\.hereId = 0;/, '換到沒有科判的篇要清掉目前所在科');
  assert.match(KEPAN_JS, /if \(S\.payload && S\.N && S\.hereId\) renderBar\(\)/, 'resize 要先確認有科判資料');
  assert.match(KEPAN_JS, /function renderBar\(\) \{\s*const \{ N \} = S, id = S\.payload \? S\.hereId : 0;/, 'renderBar 沒有資料時走「尚未進入科判」分支');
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

const CN = ['', '一', '二', '三'];
function writeSeries(dir) {
  fs.mkdirSync(dir, { recursive: true });
  const FM = '---\ntitle: "測試講記"\n---\n';
  const para = '這一段是用來撐開版面的正文，讓文件夠長可以捲動。'.repeat(8);
  for (let i = 1; i <= 3; i++) {
    const L = [];
    if (i === 1) L.push('## 甲一、總科（分三科）', '', para, '');
    L.push(`## 乙${CN[i]}、第${i}篇（分二科）`, '', para, '');
    for (let j = 1; j <= 2; j++) L.push(`### 丙${CN[j]}、第${i}之${j}`, '', para, '', para, '');
    fs.writeFileSync(path.join(dir, `講記T${i}.md`), FM + L.join('\n') + '\n');
  }
  fs.writeFileSync(path.join(dir, '0總目錄.md'), '---\nkepan: true\n---\n' + [1, 2, 3].map(i => `- [[講記T${i}]]`).join('\n') + '\n');
}

describe('總目錄：沒有科判資料時 resize 不報錯（瀏覽器實測）', () => {
  const pw = loadPlaywright();
  const skip = !pw ? '未安裝 playwright' : false;
  let child = null, port = 0, tmp = '', browser = null;

  before(async () => {
    if (skip) return;
    try { browser = await pw.chromium.launch(); } catch (_) { browser = null; return; }
    tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'mdw-kepan-toc-'));
    const mdRoot = path.join(tmp, 'vault');
    writeSeries(path.join(mdRoot, '論', '講記'));
    // 沒有科判的書（同「好自端嚴」：總目錄 kepan: false，各篇只有一個 # 標題）
    const other = path.join(mdRoot, '開示', '好自端嚴');
    fs.mkdirSync(other, { recursive: true });
    fs.writeFileSync(path.join(other, '0好自端嚴_總目錄.md'), '---\ntitle: "好自端嚴 總目錄"\nkepan: false\n---\n\n# 好自端嚴 總目錄\n\n- [[長老-好自端嚴]]\n');
    fs.writeFileSync(path.join(other, '長老-好自端嚴.md'), '---\ntitle: "好自端嚴"\n---\n\n# 好自端嚴\n\n' + '開示內文。'.repeat(200) + '\n');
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

  for (const [name, viewport] of [['桌機', { width: 1280, height: 800 }], ['手機寬', { width: 390, height: 844 }]]) {
    test(`${name}：講記捲到某一科 → 打開總目錄 → resize，不拋錯、地標列收起`, { skip }, async (t) => {
      if (!browser) { t.skip('無法啟動 Chromium'); return; }
      const ctx = await browser.newContext({ viewport, serviceWorkers: 'block' });
      const page = await ctx.newPage();
      const errors = [];
      page.on('pageerror', e => { const s = String(e && e.stack || e); if (!/serviceWorker/.test(s)) errors.push(s); });   // serviceWorkers: 'block' 本身會丟 SecurityError，與本題無關
      try {
        await page.goto(`http://127.0.0.1:${port}/?file=${encodeURIComponent('論/講記/講記T2.md')}`, { waitUntil: 'networkidle' });
        await page.waitForFunction(() => {
          const S = window.MdwKepan && window.MdwKepan._state;
          return S && S.payload && S.hereId > 0;
        }, null, { timeout: 15000 });
        await page.evaluate(() => window.mdwOpenFile('開示/好自端嚴/0好自端嚴_總目錄.md'));
        await page.waitForFunction(() => {
          const S = window.MdwKepan._state;
          return S.payload === null && /好自端嚴/.test(document.title + location.search);
        }, null, { timeout: 15000 });
        await page.waitForTimeout(800);
        const st = await page.evaluate(() => ({ payload: !!window.MdwKepan._state.payload, here: window.MdwKepan._state.hereId }));
        assert.equal(st.payload, false, '總目錄沒有科判資料');
        await page.setViewportSize({ width: viewport.width, height: viewport.height - 60 });
        await page.evaluate(() => window.dispatchEvent(new Event('resize')));
        await page.waitForTimeout(300);
        assert.deepEqual(errors, [], '不應有頁面錯誤');
        assert.equal(await page.evaluate(() => window.MdwKepan._state.hereId), 0, '沒有科判的篇不留上一篇的所在科');
        // 再回到講記，科判照常運作
        await page.evaluate(() => window.mdwOpenFile('論/講記/講記T3.md'));
        await page.waitForFunction(() => {
          const S = window.MdwKepan._state;
          return S.payload && /講記T3/.test(S.file) && S.hereId > 0;
        }, null, { timeout: 15000 });
        assert.deepEqual(errors, []);
      } finally { await ctx.close(); }
    });
  }
});
