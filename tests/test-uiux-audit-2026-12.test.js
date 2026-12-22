/**
 * @file tests/test-uiux-audit-2026-12.test.js
 * UI/UX 審計第一批（2026-12-21）：搜尋返回的捲動位置、摘錄去記號、目錄檔排後、
 * 新讀者首頁順序、使用說明入口、標題靠左、手機心智圖說明卡。
 */
'use strict';
const { test, describe, before, after } = require('node:test');
const { spawn } = require('node:child_process');
const os = require('node:os');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const { stripSnippetMarkdown, scanText } = require('../lib/text');
const R = require('../lib/search-rank');
const { matchFileNames } = require('../lib/name-match');
const { findGuide } = require('../user-guide');

const read = (f) => fs.readFileSync(path.join(__dirname, '..', f), 'utf8');

describe('第 3 項：搜尋摘錄只留文字', () => {
  test('維基連結、Markdown 連結、表格', () => {
    assert.equal(stripSnippetMarkdown('見[[長老-1996金剛經講記|金剛經講記]]與[[心經]]'), '見金剛經講記與心經');
    assert.equal(stripSnippetMarkdown('| 1 | [[a/b\\|第一講]] | 01 |\n|---|:---:|---|').trim(), '1 第一講 01');
    assert.equal(stripSnippetMarkdown('[目錄](./index.md)與[甲](乙)'), '目錄與[甲](乙)');
    assert.equal(stripSnippetMarkdown('前![[圖.png]]後'), '前後');
  });

  const doc = '---\ntitle: "金剛經 總目錄"\ncategory: 目錄\n---\n\n# 金剛經\n\n| 講次 | 檔案 |\n|---|---|\n| 1 | [[長老-1996金剛經講記|1996 年金剛經講記]] |\n';
  for (const loose of [true, false]) {
    test(`檔頭資料不露出來；命中的字都留著、ctxAt 對準（${loose ? '寬鬆' : '嚴格'}）`, () => {
      const ms = scanText(doc, ['金剛經'], 150, loose, false, true);
      assert.equal(ms.length, 4, '處數與行號不變');
      assert.deepEqual(ms.map(m => m.line), [2, 6, 10, 10]);
      assert.equal(ms[0].snippet, '金剛經 總目錄');
      assert.equal(ms[0].ctx, '金剛經 總目錄');
      for (const m of ms) {
        assert.ok(m.snippet.includes('金剛經'));
        assert.equal(m.ctx.slice(m.ctxAt, m.ctxAt + 3), '金剛經');
        for (const s of [m.snippet, m.ctx]) assert.doesNotMatch(s, /---|\[\[|\]\]|\||title:|category:/);
      }
    });
  }

  test('片段切在連結中間：不留半截檔名與括號', () => {
    const pad = '經'.repeat(200);
    const t = `${pad}[[很長的檔名${'甲'.repeat(150)}|顯示]]般若[[另一個檔名${'乙'.repeat(600)}|顯示]]`;
    const [m] = scanText(t, ['般若'], 150, true, false, true);
    assert.doesNotMatch(m.ctx + m.snippet, /\[\[|\]\]|\|/);
    assert.equal(m.ctx.slice(m.ctxAt, m.ctxAt + 2), '般若');
  });

  test('內文開頭的分隔線不當成檔頭資料', () => {
    const [m] = scanText('---\n\n如是我聞\n\n---\n', ['如是'], 150, true);
    assert.match(m.snippet, /如是我聞/);
    assert.equal(m.line, 3);
  });
});

describe('第 3 項：目錄檔排在經文後面', () => {
  test('isCatalogFile', () => {
    for (const f of ['0-索引.md', '0-使用者教學.md', 'a/0金剛經_總目錄.md']) assert.ok(R.isCatalogFile(f), f);
    for (const f of ['01-大正藏/T0262《妙法蓮華經》.md', '03般若部類總目錄.md', 'T2145《出三藏記集》.md', '長老-金剛經講記.md']) assert.ok(!R.isCatalogFile(f), f);
  });
  test('掃描順序、結果頁、經名相符都排最後', () => {
    const task = (file, n) => ({ fullPath: '/x/' + file, units: Array.from({ length: n }, () => ({ file })) });
    assert.deepEqual(R.orderTasks([task('0-索引.md', 9), task('T0262.md', 1)]).map(t => t.units[0].file), ['T0262.md', '0-索引.md']);
    const res = [{ file: '0-索引.md' }, { file: '0-索引.md' }, { file: 'T0262.md' }];
    assert.deepEqual(R.rankResultsByFile(res, ['0-索引.md']).map(r => r.file), ['T0262.md', '0-索引.md', '0-索引.md']);
    const files = ['0金剛經_總目錄', '長老-1996金剛經講記'].map(n => ({ relPath: n + '.md', name: n + '.md' }));
    assert.equal(matchFileNames(files, ['金剛經']).hits[1].fileName, '0金剛經_總目錄');
  });
});

describe('第 5 項：使用說明入口', () => {
  test('只認最上層的指南檔', () => {
    const f = (name, p) => ({ type: 'file', name, path: p || name + '.md' });
    assert.equal(findGuide([f('0-索引'), f('0-使用者教學')]), '0-使用者教學.md');
    assert.equal(findGuide([f('使用說明')]), '使用說明.md');
    assert.equal(findGuide([{ type: 'directory', name: 'a', path: 'a', children: [f('0-使用者教學', 'a/0-使用者教學.md')] }]), '');
    assert.equal(findGuide([f('使用說明的歷史')]), '');
    assert.equal(findGuide(null), '');
  });
});

describe('版面', () => {
  test('第 7 項：標題固定靠左，內文照設定對齊', () => {
    assert.match(read('style.css'), /\.markdown-body :is\(h1, h2, h3, h4, h5, h6\),\n\.content-header \.file-title \{ text-align: start; \}/);
  });
});

// ── 瀏覽器實測 ──
function loadPlaywright() { try { return require('playwright'); } catch (_) { return null; } }

function startServer(env, { timeoutMs = 60000 } = {}) {
  return new Promise((resolve, reject) => {
    const child = spawn(process.execPath, ['server.js'], { cwd: path.join(__dirname, '..'), env: { ...process.env, ...env }, stdio: ['ignore', 'pipe', 'pipe'] });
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

describe('瀏覽器實測', () => {
  const pw = loadPlaywright();
  const skip = !pw ? '未安裝 playwright' : false;
  let child = null, base = '', tmp = '', browser = null;

  before(async () => {
    if (skip) return;
    tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'mdw-uiux-'));
    const md = path.join(tmp, 'md');
    fs.mkdirSync(md, { recursive: true });
    fs.writeFileSync(path.join(md, '0-使用者教學.md'), '# 使用者指南\n\n怎麼讀經。\n');
    for (let i = 1; i <= 12; i++) {
      const paras = Array.from({ length: 40 }, (_, k) => `第${k}段，般若波羅蜜的道理要慢慢學習，${'如是我聞一時佛在舍衛國。'.repeat(8)}`);
      fs.writeFileSync(path.join(md, `經${i}.md`), `# 經${i}\n\n${paras.join('\n\n')}\n`);
    }
    const data = path.join(tmp, 'data');
    fs.mkdirSync(data, { recursive: true });
    const settings = { mdRoot: md, suggestList: { enabled: false, items: [], readingPaths: [{ title: '初學入門', desc: '', steps: [{ path: '經1.md', title: '經一' }] }] } };
    fs.writeFileSync(path.join(data, 'config.json'), JSON.stringify({ settings }));
    const srv = await startServer({ PORT: '0', MDW_USER_DATA: data, MDW_DEPLOY_TARGET: 'linux-app' });
    child = srv.child; base = `http://127.0.0.1:${srv.port}`;
    browser = await pw.chromium.launch();
  });
  after(async () => {
    if (browser) await browser.close();
    await stopServer(child);
    if (tmp) fs.rmSync(tmp, { recursive: true, force: true });
  });

  const open = async (url) => {
    const ctx = await browser.newContext({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true, serviceWorkers: 'block', locale: 'zh-TW' });
    const page = await ctx.newPage();
    await page.goto(base + url);
    return page;
  };
  const top = (p) => p.evaluate(() => document.getElementById('content').scrollTop);

  test('第 2 項：打開一處再回來，停在原本的位置（返回鍵、回結果）', { skip }, async () => {
    const p = await open('/?search=' + encodeURIComponent('般若波羅蜜'));
    await p.waitForSelector('.srp-hit');
    for (const how of ['back', 'button']) {
      await p.evaluate(() => { document.getElementById('content').scrollTop = 1200; });
      await p.waitForTimeout(300);
      const before0 = await top(p);
      assert.ok(before0 > 800, '結果頁要夠長');
      await p.evaluate(() => [...document.querySelectorAll('.srp-hit')].find(e => e.getBoundingClientRect().top > 200).click());
      await p.waitForSelector('#srpNav:not([hidden]) [data-srp-back]');
      await p.waitForTimeout(500);
      if (how === 'back') await p.goBack(); else await p.click('[data-srp-back]');
      await p.waitForSelector('#searchView:not([hidden]) .srp-hit');
      await p.waitForTimeout(500);
      assert.ok(Math.abs(await top(p) - before0) < 60, `${how}：${before0} → ${await top(p)}`);
    }
    await p.context().close();
  });

  test('第 4、5 項：新讀者先看到入門次第，頁尾與選單有使用說明', { skip }, async () => {
    const p = await open('/?home=1');
    await p.waitForSelector('#homePaths:not([hidden])');
    await p.waitForSelector('#welcomeGuide:not([hidden])', { state: 'attached' });
    assert.equal(await p.textContent('#homeScrollCue'), '向下 · 入門次第');
    assert.ok(await p.evaluate(() => !!(document.getElementById('homePaths').compareDocumentPosition(document.getElementById('homeReview')) & Node.DOCUMENT_POSITION_FOLLOWING)));
    await p.click('#userMenuBtn');
    await p.click('#userMenuGuideBtn');
    await p.waitForFunction(() => (document.getElementById('markdownBody') || {}).innerText?.includes('怎麼讀經'));
    await p.context().close();
  });
});
