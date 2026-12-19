/**
 * @file tests/test-mindmap-stale-render.test.js
 *
 * 後台近期錯誤（v5.12.0，2026-12-18）：
 *   TypeError: Cannot read properties of undefined (reading 'p') at render (kepan-mindmap.js)
 *   ← mdw:notes-changed（notes-panel.js 的 notesChanged）
 *
 * 心智圖開著時換到另一篇：checkStale 要等 700 ms 才關掉舊圖，這段時間裡筆記側欄送出 mdw:notes-changed，
 * render() 用「舊圖的樹 M.N」配「新一篇的目前位置 hereId」，hereId 超出舊樹 → N[x] 是 undefined。
 * 修正：hereOf() 只在資料仍是圖上那一份、而且 id 在樹裡時才回傳；朗讀中的科也一樣檢查。
 */
'use strict';

const { test, describe, before, after } = require('node:test');
const assert = require('node:assert/strict');
const { spawn } = require('node:child_process');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const ROOT_DIR = path.resolve(__dirname, '..');
const read = (f) => fs.readFileSync(path.join(ROOT_DIR, f), 'utf8');

describe('心智圖換篇時的重畫：原始碼', () => {
  const src = read('kepan-mindmap.js');
  test('hereOf 檢查資料是否仍是圖上那一份，id 要在樹裡', () => {
    const m = src.match(/function hereOf\(\)[\s\S]*?\n  \}/);
    assert.ok(m, '找得到 hereOf');
    assert.match(m[0], /payload !== M\.payload/);
    assert.match(m[0], /M\.N\[id\]/);
  });
  test('朗讀中的科不在樹裡時不往上走', () => {
    assert.match(src, /if \(speak > 0 && N\[speak\]\) for \(let x = N\[speak\]\.p/);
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
function writeCorpus(root) {
  const o = path.join(root, '經');
  fs.mkdirSync(o, { recursive: true });
  for (const [name, n] of [['甲經', 2], ['乙經', 8]]) {
    const L = [`# ${name}`, ''];
    for (let i = 1; i <= n; i++) L.push(`## ${name}第${i}品`, '', `${name}第${i}品的內文。`, '');
    fs.writeFileSync(path.join(o, `${name}.md`), L.join('\n') + '\n');
  }
}

describe('心智圖換篇時的重畫：瀏覽器實測', () => {
  const pw = loadPlaywright();
  const skip = !pw ? '未安裝 playwright' : false;
  let child = null, port = 0, tmp = '', browser = null;
  before(async () => {
    if (skip) return;
    try { browser = await pw.chromium.launch(); } catch (_) { browser = null; return; }
    tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'mdw-mm-stale-'));
    const mdRoot = path.join(tmp, 'vault');
    writeCorpus(mdRoot);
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

  /** 這一篇的大綱已經換好（檔名與標題數都對，標題數 = 品數 + 篇名） */
  const ready = (page, f, n) => page.waitForFunction(([file, len]) => {
    const o = window.mdwOutline && window.mdwOutline();
    return !!o && o.file === file && o.items && o.items.length === len;
  }, [f, n], { timeout: 15000 });

  test('開著心智圖換到較長的一篇，舊圖關掉前收到 mdw:notes-changed 不出錯', { skip }, async (t) => {
    if (!browser) { t.skip('無法啟動 Chromium'); return; }
    const ctx = await browser.newContext({ viewport: { width: 1280, height: 800 }, serviceWorkers: 'block' });
    await ctx.addInitScript(() => localStorage.setItem('mdw-mindmap-intro-v1', '1'));
    const page = await ctx.newPage();
    const errs = [];
    page.on('pageerror', e => { if (!/sandboxed/.test(e.message)) errs.push(e.message); });
    try {
      const A = '經/甲經.md', B = '經/乙經.md';
      await page.goto(`http://127.0.0.1:${port}/?file=${encodeURIComponent(A)}`, { waitUntil: 'networkidle' });
      await page.addStyleTag({ content: '#adminSetupOverlay{display:none!important}' });
      await ready(page, A, 3);
      await page.evaluate(() => window.MdwMindmap.open({ src: 'outline' }));
      await page.waitForTimeout(600);
      assert.equal(await page.evaluate(() => window.MdwMindmap._state.on), true);
      await page.evaluate(f => window.mdwOpenFile(f), B);
      await ready(page, B, 9);
      // 新一篇讀到最後一品（id 超出舊圖的樹），舊圖還沒被 checkStale 關掉時，筆記側欄通知重畫
      const r = await page.evaluate(f => {
        const o = window.mdwOutline();
        const last = o.items[o.items.length - 1];
        document.dispatchEvent(new CustomEvent('mdw:outline-here', { detail: { file: f, line: last.line } }));
        const M = window.MdwMindmap._state;
        // 監聽器丟出的錯不會從 dispatchEvent 傳出來，會同步交給 window 的 error 事件
        let err = '';
        const onErr = e => { err = e.message || String(e.error); };
        window.addEventListener('error', onErr);
        document.dispatchEvent(new CustomEvent('mdw:notes-changed', { detail: { file: f } }));
        window.removeEventListener('error', onErr);
        return { on: M.on, oldLen: M.N.length, newLen: o.items.length, err };
      }, B);
      assert.ok(r.newLen > r.oldLen, `新一篇比舊圖長（${r.newLen} > ${r.oldLen}）`);
      assert.equal(r.on, true, '舊圖還開著（測的是 checkStale 關掉之前）');
      assert.equal(r.err, '');
      await page.waitForTimeout(1200);
      assert.equal(await page.evaluate(() => window.MdwMindmap._state.on), false, '換篇後舊圖照常關掉');
      assert.deepEqual(errs, []);
    } finally { await ctx.close(); }
  });
});
