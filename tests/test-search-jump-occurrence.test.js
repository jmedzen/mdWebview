/**
 * @file tests/test-search-jump-occurrence.test.js
 *
 * 2026-12-13 回報：在《長老-本地分TQA卷11-20》搜尋「《金剛經》」，點結果、本頁搜尋上一個／下一個
 * 都停在錯的行。三個原因：
 *
 *  1. 講記逐字稿用 %% 代表聽不清的字。渲染時把兩個 %% 之間當 Obsidian 註解整段拿掉
 *     （第 2569 行的 %% 配到第 2707 行的 %%），138 行連同換行一起消失，之後每個 line-anchor
 *     都比原檔少 138：伺服器給的行號是原檔行號，畫面上同號的錨點卻是別段。
 *     → 只認「整行」的 %% 為註解，藏起來的區塊保留換行；行中的 %% 照原文顯示。
 *  2. 寬鬆模式的反白視窗往前納入兩個兄弟區塊，前一段也有同一個詞時，閃示與置中都落在前一段。
 *     → highlightLineKeyword 回傳 focusMark：要求行（錨點之後）的那一處。
 *  3. 同一行（長段落）有好幾處時，第 2、3…處都停在第一處；段落比畫面高時置中整段也看不到那一處。
 *     → 搜尋結果、結果頁逐處導覽、本頁搜尋傳「該行第幾處」，置中對準那一處並加 .search-keyword-current。
 *
 * 結構斷言一定跑；真瀏覽器（Playwright）只在裝得起來時跑，否則略過。
 */
const { test, describe, before, after } = require('node:test');
const assert = require('node:assert/strict');
const { spawn } = require('node:child_process');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const http = require('node:http');

const ROOT_DIR = path.resolve(__dirname, '..');
const read = (f) => fs.readFileSync(path.join(ROOT_DIR, f), 'utf8');
const APP_JS = read('app.js');

function fnBody(src, sig) {
  const start = src.indexOf(sig);
  if (start < 0) return '';
  let depth = 0;
  for (let i = src.indexOf('{', start); i < src.length; i++) {
    if (src[i] === '{') depth++;
    else if (src[i] === '}' && --depth === 0) return src.slice(start, i + 1);
  }
  return '';
}

describe('搜尋跳行停在對的那一處：結構', () => {
  test('三份渲染器都不再把行中的 %%…%% 當註解吞掉', () => {
    for (const f of ['app.js', 'render-worker.js', 'md-worker.js']) {
      const body = fnBody(read(f), 'function preprocessObsidianFormatting(');
      assert.ok(body.length > 100, f);
      assert.doesNotMatch(body, /text\.replace\(\/%%\[\\s\\S\]\*\?%%\/g, ''\)/, `${f} 不可再用 /%%[\\s\\S]*?%%/g 整段刪除`);
      assert.match(body, /m\.replace\(\/\[\^\\n\]\/g, ''\)/, `${f} 藏起來的區塊要保留換行`);
    }
  });

  test('定位與閃示用 focusMark（要求行裡的那一處），不用 firstMark', () => {
    const hl = fnBody(APP_JS, 'function highlightLineKeyword(');
    assert.match(hl, /compareDocumentPosition/, '要挑錨點之後的命中');
    assert.match(hl, /search-keyword-current/);
    for (const sig of ['function scrollToLine(', 'async function scrollToLineVirtual(']) {
      const b = fnBody(APP_JS, sig);
      assert.match(b, /consumeJumpOccurrence\(lineNum\)/, sig);
      assert.match(b, /hlRes\.focusMark \|\| hlRes\.hitBlock/, sig);
    }
  });

  test('結果清單、結果頁導覽、本頁搜尋都傳「該行第幾處」', () => {
    assert.match(APP_JS, /setJumpOccurrence\(line, occurrenceInLine\(same, at,/);
    assert.match(read('search-view.js'), /setJumpOccurrence\(line, occurrenceInLine\(nav\.lines, nav\.idx/);
    assert.match(read('page-search.js'), /setJumpOccurrence\(m\.line, occurrenceInLine\(matches, state\.pageSearchIndex/);
  });

  test('頁內搜尋查別的字時，不沿用上次全文搜尋拆好的詞反白', () => {
    const hl = fnBody(APP_JS, 'function highlightLineKeyword(');
    assert.match(hl, /String\(state\.lastSearchData\.query \|\| ''\)\.trim\(\) === query\.trim\(\)/);
  });
});

// ───────────── 真瀏覽器 ─────────────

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

function getText(url) {
  return new Promise((resolve, reject) => {
    http.get(url, (r) => { let d = ''; r.setEncoding('utf8'); r.on('data', c => { d += c; }); r.on('end', () => resolve(d)); }).on('error', reject);
  });
}

const CH = '修行的時候你靜坐的時候當然是無有少法可得心無所住但是我們要觀察一切法無生無滅';
const KW = '《金剛經》';

/**
 * 仿講記逐字稿：「**學生：**」「**妙老：**」一行一段、段間空行，超過 1 MB 走虛擬捲動。
 * 前段有一處行中 %%（聽不清）配到 140 行後的 %%；後段放三段相鄰都提到《金剛經》的問答，
 * 其中目標段很長、提到三次。回傳 { qLine, tLine, lastLine }。
 */
function writeTranscript(dir) {
  fs.mkdirSync(dir, { recursive: true });
  let seed = 4242;
  const rnd = () => { seed = (seed * 1103515245 + 12345) & 0x7fffffff; return seed / 0x7fffffff; };
  const para = (n) => { let t = ''; for (let i = 0; i < n; i++) t += CH[Math.floor(rnd() * CH.length)]; return t + '。'; };
  const L = ['---', 'title: "問答"', '---', '', '# 卷十一', ''];
  let n = 0;
  const qa = (who, text) => { L.push(`**${who}：**${text}`, '', ''); };
  for (; n < 30; n++) { L.push(`## T${n} 答疑`, ''); for (let k = 0; k < 20; k++) qa(k % 2 ? '妙老' : '學生', para(200 + Math.floor(rnd() * 300))); }
  // 行中 %%：跨 140 行
  qa('學生', para(80) + '它是跟%%相應' + para(40));
  for (let k = 0; k < 46; k++) qa(k % 2 ? '妙老' : '學生', para(200));
  qa('學生', para(60) + '可能就變成%%。' + para(60));
  for (; Buffer.byteLength(L.join('\n')) < 1.4 * 1024 * 1024; n++) {
    L.push(`## T${n} 答疑`, '');
    for (let k = 0; k < 20; k++) qa(k % 2 ? '妙老' : '學生', para(200 + Math.floor(rnd() * 300)));
  }
  L.push(`## T${n} 答疑`, '');
  qa('學生', para(200) + `六祖他曾經學過${KW}開悟` + para(100));
  const qLine = L.length - 2;
  qa('妙老', `對，${KW}上哪個地方有這個話呢？` + para(1400) + `講${KW}` + para(1400) + `${KW}上說` + para(300));
  const tLine = L.length - 2;
  for (let k = 0; k < 30; k++) qa(k % 2 ? '妙老' : '學生', para(200));
  fs.writeFileSync(path.join(dir, '長老-問答卷11.md'), L.join('\n') + '\n');
  fs.writeFileSync(path.join(dir, '小檔.md'), ['# 小檔', '', '甲段跟%%相應', '', '乙段', '', '丙段變成%%。', '', '丁段在這裡', ''].join('\n'));
  return { qLine, tLine };
}

describe('搜尋跳行停在對的那一處：瀏覽器實測', () => {
  const pw = loadPlaywright();
  const skip = !pw ? '未安裝 playwright' : false;
  let child = null, port = 0, tmp = '', browser = null, lines = null;
  const FILE = '論/講記/長老-問答卷11.md';

  before(async () => {
    if (skip) return;
    try { browser = await pw.chromium.launch(); } catch (_) { browser = null; return; }
    tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'mdw-jump-occ-'));
    const mdRoot = path.join(tmp, 'vault');
    lines = writeTranscript(path.join(mdRoot, '論', '講記'));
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

  test('小檔：行中 %% 照原文顯示，後面的行號對得上', { skip }, async (t) => {
    if (!browser) return t.skip('無法啟動 Chromium');
    const raw = await getText(`http://127.0.0.1:${port}/api/render?path=${encodeURIComponent('論/講記/小檔.md')}`);
    let html = raw;
    try { const j = JSON.parse(raw); html = j.html || raw; } catch (_) {}
    assert.match(html, /跟%%相應/);
    assert.match(html, /乙段/, '兩個 %% 之間的段落不可被藏起來');
    assert.match(html, /id="L9"[^>]*><\/span>丁段在這裡/, '丁段是原檔第 9 行');
  });

  async function openPage(t) {
    if (!browser) { t.skip('無法啟動 Chromium'); return null; }
    const ctx = await browser.newContext({ viewport: { width: 1280, height: 850 }, serviceWorkers: 'block' });
    const page = await ctx.newPage();
    await page.goto(`http://127.0.0.1:${port}/`);
    await page.waitForSelector('#searchResults', { state: 'attached' });
    await page.waitForTimeout(800);
    return { ctx, page };
  }

  /** 走結果清單的點選路徑：插入同一檔的幾筆結果（同一行重複＝該行第幾處），點第 pick 筆 */
  const clickResult = (page, items, pick) => page.evaluate(({ file, items, pick }) => {
    const sr = document.getElementById('searchResults');
    sr.querySelectorAll('.fake-hit').forEach(e => e.remove());
    items.forEach((line, i) => sr.insertAdjacentHTML('beforeend', `<div class="search-result-item fake-hit" data-i="${i}" data-file="${file}" data-line="${line}">x</div>`));
    document.getElementById('globalSearchInput').value = '《金剛經》';
    sr.querySelector(`.fake-hit[data-i="${pick}"]`).click();
  }, { file: FILE, items, pick });

  /** 目前停的那一處：所在段落的行號、是該段第幾個 mark、是否在畫面內 */
  const current = (page) => page.evaluate(() => {
    const cur = document.querySelector('mark.search-keyword-current');
    if (!cur) return null;
    const blk = cur.closest('p, li, blockquote');
    const a = blk && blk.querySelector('.line-anchor');
    const c = document.getElementById('content').getBoundingClientRect();
    const r = cur.getBoundingClientRect();
    return {
      line: a ? Number(a.dataset.line) : null,
      nth: blk ? Array.from(blk.querySelectorAll('mark.search-keyword-highlight')).indexOf(cur) : -1,
      inView: r.top >= c.top && r.bottom <= c.bottom,
    };
  });

  test('大檔：%% 之後的錨點對得上原檔，點相鄰兩段停在點的那一段、那一處', { skip }, async (t) => {
    const h = await openPage(t); if (!h) return;
    try {
      const { qLine, tLine } = lines;
      const items = [qLine, tLine, tLine, tLine];
      // 原檔第 tLine 行的內容就在 L{tLine}
      for (const pick of [1, 2, 3, 0]) {
        await clickResult(h.page, items, pick);
        await h.page.waitForFunction(() => document.querySelector('mark.search-keyword-current'), null, { timeout: 20000 });
        await h.page.waitForTimeout(700);
        const cur = await current(h.page);
        const want = items[pick];
        const nth = pick === 0 ? 0 : pick - 1;
        assert.ok(cur, '應有目前這一處');
        assert.equal(cur.line, want, `點第 ${pick + 1} 筆應停在第 ${want} 行（實際 ${cur.line}）`);
        assert.equal(cur.nth, nth, `應是該段第 ${nth + 1} 處（實際 ${cur.nth + 1}）`);
        assert.ok(cur.inView, '那一處要在畫面內');
      }
      const txt = await h.page.evaluate((l) => {
        const a = document.getElementById('L' + l);
        return a ? a.closest('p').textContent : '';
      }, lines.tLine);
      assert.match(txt, /^妙老：對，《金剛經》上哪個地方有這個話呢/);
    } finally { await h.ctx.close(); }
  });
});
