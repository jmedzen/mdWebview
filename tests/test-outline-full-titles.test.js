/**
 * @file tests/test-outline-full-titles.test.js
 *
 * 2026-12-29 iPad mini 回報：側欄大綱的標題被「…」截斷。
 *   - 大綱（一般檔、大檔）與科判的標題自動換行，完整顯示；列高依行數，不重疊、捲得到最後一條。
 *   - 小平板直向（600–768）側欄加寬到 420；觸控時朗讀鈕只留在目前這一條。
 * 純函式一定跑；真瀏覽器（Playwright）裝得起來才跑。
 */
const { test, describe, before, after } = require('node:test');
const assert = require('node:assert/strict');
const { spawn } = require('node:child_process');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const ROOT = path.resolve(__dirname, '..');
const Rows = require('../row-heights.js');

describe('row-heights.js', () => {
  const lines = (s, w) => Rows.lineCount(s, w, 10, '10px x');
  test('估行數：放得下一行、換行、標點不排行首、英數字不拆開', () => {
    assert.equal(lines('般若波羅蜜', 50), 1);
    assert.equal(lines('般若波羅蜜多', 50), 2);
    assert.equal(lines('般若波羅蜜，多', 50), 2);
    assert.equal(lines('般若波羅 prajnaparamita', 90), 2);
    assert.equal(lines('', 50), 1);
    assert.equal(lines('般若', 0), 1);
  });
  test('位置與查找：每列上緣、捲動位置落在哪一列', () => {
    const o = Rows.offsets([44, 63, 44]);
    assert.deepEqual(o, [0, 44, 107, 151]);
    assert.deepEqual([0, 43, 44, 106, 107, 150, 999].map(y => Rows.indexAt(o, y)), [0, 0, 1, 1, 2, 2, 2]);
    assert.equal(Rows.indexAt([0], 0), 0);
  });
});

function loadPlaywright() { try { return require('playwright'); } catch (_) { return null; } }

const P = '須菩提，於意云何？可以身相見如來不？不也，世尊。';
const LONG = '釋金剛般若波羅蜜經題中「金剛」二字之能斷義與所斷義，兼引《大智度論》';
function makeVault(root) {
  let s = '# 講記\n\n';
  for (let i = 1; i <= 40; i++) s += `${'#'.repeat(2 + (i % 5))} ${i}、${i % 3 ? LONG : '短題'}\n\n${P}\n\n`;
  fs.writeFileSync(path.join(root, '講記.md'), s + '## 最後一條\n\n' + P + '\n');
  let b = '# 大檔\n\n';
  for (let i = 1; i <= 1400; i++) b += (i % 20 === 1 ? `## 卷第${i} ${LONG}\n\n` : '') + `### 第${i}段 ${i % 4 ? '論曰' : LONG + ' Prajnaparamita sutra（四）'}\n\n${(P + '\n\n').repeat(4)}`;
  fs.writeFileSync(path.join(root, '大檔.md'), b + '### 最後一條\n\n' + P + '\n');
  const dir = path.join(root, '科判講記');
  fs.mkdirSync(dir);
  const num = '一二三四五六七八九十';
  let k = '---\ntitle: "測試"\n---\n';
  for (let a = 0; a < 6; a++) {
    k += `## 甲${num[a]}、${LONG}(分六科)\n\n${P}\n\n`;
    for (let c = 0; c < 6; c++) k += `### 乙${num[c]}、${c % 2 ? '短科' : LONG}\n\n${P}\n\n`;
  }
  fs.writeFileSync(path.join(dir, '講記一.md'), k);
  fs.writeFileSync(path.join(dir, '0總目錄.md'), '---\nkepan: true\n---\n- [[講記一]]\n');
}

describe('側欄標題完整顯示：瀏覽器實測', () => {
  const pw = loadPlaywright();
  const skip = pw ? false : '未安裝 playwright';
  let child, port, tmp, browser;

  before(async () => {
    if (skip) return;
    try { browser = await pw.chromium.launch(); } catch (_) { browser = null; return; }
    tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'mdw-outline-full-'));
    const vault = path.join(tmp, 'vault');
    fs.mkdirSync(vault);
    makeVault(vault);
    fs.writeFileSync(path.join(tmp, 'config.json'), JSON.stringify({ settings: { mdRoot: vault } }));
    child = spawn(process.execPath, ['server.js'], { cwd: ROOT, stdio: ['ignore', 'pipe', 'pipe'], env: { ...process.env,
      MDW_DEPLOY_TARGET: 'win-app', PORT: '0', HOST: '127.0.0.1', MDW_USER_DATA: tmp, CONFIG_PATH: path.join(tmp, 'config.json'),
      LOG_DIR: path.join(tmp, 'logs'), INDEX_DIR: path.join(tmp, 'index'), MD_ROOT: vault, MDW_RENDER_POOL_SIZE: '1', MDW_INDEX_POOL_SIZE: '1' } });
    port = await new Promise((resolve, reject) => {
      let out = '';
      const t = setTimeout(() => reject(new Error('server 沒起來：\n' + out)), 60000);
      const on = d => { out += d; const m = out.match(/MDWEBVIEW_READY port=(\d+)/); if (m) { clearTimeout(t); resolve(Number(m[1])); } };
      child.stdout.on('data', on); child.stderr.on('data', on);
    });
  });
  after(async () => {
    if (browser) await browser.close().catch(() => {});
    if (child && child.exitCode === null) await new Promise(r => { child.once('exit', r); child.kill('SIGTERM'); setTimeout(() => child.kill('SIGKILL'), 8000).unref(); });
    if (tmp) fs.rmSync(tmp, { recursive: true, force: true });
  });

  async function open(file, w, h, tab, touch = true) {
    const ctx = await browser.newContext({ viewport: { width: w, height: h }, hasTouch: touch, isMobile: touch, serviceWorkers: 'block' });
    const page = await ctx.newPage();
    await page.route('**/api/tts/status*', r => r.fulfill({ json: { enabled: true, available: true, voices: [{ id: 'a', name: '測試' }], defaultVoice: 'a' } }));
    await page.goto(`http://127.0.0.1:${port}/?file=${encodeURIComponent(file)}`);
    await page.waitForSelector(tab === 'kepan' ? '.kepan-row' : '#tocList .toc-item-row', { state: 'attached', timeout: 20000 });
    await page.evaluate((t) => {
      if (document.getElementById('sidebar').classList.contains('collapsed')) document.querySelector('.sidebar-toggle').click();
      document.getElementById('sidebarTab-' + t).click();
    }, tab);
    await page.waitForTimeout(700);
    return { ctx, page };
  }
  /** 畫面上的列：沒有字被截掉、上下相接不重疊。 */
  const check = (page, listSel, rowSel, titleSel) => page.evaluate(([l, r, t]) => {
    const rows = [...document.querySelectorAll(`${l} ${r}`)].filter(e => e.offsetHeight).map(e => ({ e, b: e.getBoundingClientRect() })).sort((x, y) => x.b.top - y.b.top);
    const cut = rows.filter(({ e, b }) => { const x = e.querySelector(t), q = x.getBoundingClientRect(); return x.scrollWidth > x.clientWidth + 1 || q.top < b.top - 1 || q.bottom > b.bottom + 1 || getComputedStyle(x).textOverflow === 'ellipsis'; }).length;
    let gap = 0;
    for (let i = 1; i < rows.length; i++) gap = Math.max(gap, Math.abs(rows[i].b.top - rows[i - 1].b.bottom));
    return { n: rows.length, cut, gap, multi: rows.filter(x => x.b.height > 46).length, side: document.getElementById('sidebar').offsetWidth };
  }, [listSel, rowSel, titleSel]);
  const toEnd = (page, sel, rowSel) => page.evaluate(async ([s, r]) => {
    const l = document.querySelector(s);
    for (let i = 0; i < 5; i++) { l.scrollTop = 1e9; await new Promise(f => setTimeout(f, 120)); }
    const last = [...l.querySelectorAll(r)].filter(e => e.offsetHeight).sort((a, b) => a.getBoundingClientRect().top - b.getBoundingClientRect().top).pop();
    return { text: last.textContent, inside: last.getBoundingClientRect().bottom <= l.getBoundingClientRect().bottom + 1 };
  }, [sel, rowSel]);

  test('一般檔：直向側欄 420、標題完整、朗讀鈕只在目前這一條', { skip }, async (t) => {
    if (!browser) return t.skip('無法啟動 Chromium');
    const { ctx, page } = await open('講記.md', 756, 1158, 'toc');
    const r = await check(page, '#tocList', '.toc-item-row', '.toc-item-label');
    assert.equal(r.side, 420);
    assert.equal(r.cut, 0);
    assert.ok(r.multi > 5);
    const shown = await page.$$eval('.toc-tts-btn', els => els.filter(e => e.offsetWidth).length);
    assert.ok(shown <= 1, `朗讀鈕出現 ${shown} 顆`);
    const e = await toEnd(page, '#tocList', '.toc-item-row');
    assert.match(e.text, /最後一條/);
    assert.ok(e.inside);
    await ctx.close();
  });

  for (const [name, w, h, touch] of [['直向', 756, 1158, true], ['橫向', 1158, 756, true], ['手機', 390, 844, true], ['桌機', 1280, 800, false]]) {
    test(`大檔（只畫幾十列）${name}：捲到哪裡都完整、相接，捲得到最後一條`, { skip }, async (t) => {
      if (!browser) return t.skip('無法啟動 Chromium');
      const { ctx, page } = await open('大檔.md', w, h, 'toc', touch);
      for (const y of [0, 3000, 20000, 41234]) {
        await page.evaluate(v => { document.getElementById('tocList').scrollTop = v; }, y);
        await page.waitForTimeout(150);
        const r = await check(page, '#tocList', '.toc-item-row', '.toc-item-label');
        assert.equal(r.cut, 0, `y=${y}`);
        assert.ok(r.gap < 1, `y=${y} 列與列差 ${r.gap}px`);
        assert.ok(r.n < 120);
      }
      const e = await toEnd(page, '#tocList', '.toc-item-row');
      assert.match(e.text, /最後一條/);
      assert.ok(e.inside);
      await ctx.close();
    });
  }

  test('大檔：側欄拉寬、改字級後重算列高，最上面那一條不跑掉', { skip }, async (t) => {
    if (!browser) return t.skip('無法啟動 Chromium');
    const { ctx, page } = await open('大檔.md', 1158, 756, 'toc');
    const topRow = () => page.evaluate(() => {
      const l = document.getElementById('tocList').getBoundingClientRect().top;
      return +[...document.querySelectorAll('#tocList .toc-item-row')].find(e => e.getBoundingClientRect().bottom > l + 8).dataset.index;
    });
    await page.evaluate(() => { document.getElementById('tocList').scrollTop = 20000; });
    await page.waitForTimeout(200);
    const before = await topRow();
    for (const js of ["document.getElementById('sidebar').style.width='480px'", "document.documentElement.style.setProperty('--content-font-size','24px')"]) {
      await page.evaluate(js);
      await page.waitForTimeout(300);
      assert.ok(Math.abs(await topRow() - before) <= 1, `${js}：${before} → ${await topRow()}`);
      const r = await check(page, '#tocList', '.toc-item-row', '.toc-item-label');
      assert.equal(r.cut, 0);
      assert.ok(r.gap < 1);
    }
    await ctx.close();
  });

  for (const [name, w, h] of [['直向', 756, 1158], ['橫向', 1158, 756]]) {
    test(`科判${name}：科名完整、列不重疊，收合與改字級後也是`, { skip }, async (t) => {
      if (!browser) return t.skip('無法啟動 Chromium');
      const { ctx, page } = await open('科判講記/講記一.md', w, h, 'kepan');
      const ok = async (step) => {
        const r = await check(page, '#kepanTree', '.kepan-row', '.kepan-title');
        assert.ok(r.n > 3, step);
        assert.equal(r.cut, 0, step);
        assert.ok(r.gap < 1, `${step}：列與列差 ${r.gap}px`);
        return r;
      };
      assert.ok((await ok('打開')).multi > 0);
      for (let i = 0; i < 4; i++) await page.evaluate(k => { const b = document.querySelectorAll('#kepanTree [data-toggle][aria-expanded="false"]')[k]; if (b) b.click(); }, i % 2);
      await page.waitForTimeout(200);
      await ok('展開');
      await page.evaluate(() => document.documentElement.style.setProperty('--content-font-size', '26px'));
      await page.waitForTimeout(300);
      await ok('字級 26');
      const e = await toEnd(page, '#kepanTree', '.kepan-row');
      assert.ok(e.inside);
      await ok('捲到底');
      await ctx.close();
    });
  }
});
