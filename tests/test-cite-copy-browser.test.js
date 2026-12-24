/**
 * @file tests/test-cite-copy-browser.test.js
 * 引用複製面板（cite-copy.js）瀏覽器實測：選字 → 更多 → 複製（附出處）→ 改選項 → 複製到剪貼簿。
 * CBETA 用 tests/helpers/mock-cbeta.js 代替。CITE_SHOTS=目錄 時存截圖。
 */
'use strict';
const { test, describe, before, after } = require('node:test');
const assert = require('node:assert');
const { spawn } = require('child_process');
const fs = require('fs');
const os = require('os');
const path = require('path');
let pw = null; try { pw = require('playwright'); } catch (_) { /* 沒裝就略過 */ }
const ROOT = path.resolve(__dirname, '..');
const SHOTS = process.env.CITE_SHOTS || '';

function start(env) {
  return new Promise((resolve, reject) => {
    const child = spawn(process.execPath, ['--require', path.join(__dirname, 'helpers', 'mock-cbeta.js'), 'server.js'], { cwd: ROOT, env: { ...process.env, ...env }, stdio: ['ignore', 'pipe', 'pipe'] });
    let out = '';
    const timer = setTimeout(() => { child.kill('SIGKILL'); reject(new Error('伺服器沒有啟動：' + out.slice(-800))); }, 30000);
    const on = d => {
      out += d;
      const m = /https?:\/\/(?:127\.0\.0\.1|localhost):(\d+)/.exec(out);
      if (m) { clearTimeout(timer); resolve({ child, port: Number(m[1]) }); }
    };
    child.stdout.on('data', on); child.stderr.on('data', on);
  });
}

describe('引用複製面板（瀏覽器實測）', () => {
  const skip = !pw ? '未安裝 playwright' : false;
  let srv = null, tmp = '', browser = null;
  before(async () => {
    if (skip) return;
    try { browser = await pw.chromium.launch(); } catch (_) { return; }
    tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'mdw-citeb-'));
    const md = path.join(tmp, 'vault'); fs.mkdirSync(md, { recursive: true });
    fs.writeFileSync(path.join(md, 'T0262《妙法蓮華經》.md'), '//【經文資訊】大正新脩大藏經 第 9 冊 No. 262 妙法蓮華經\n\n## 妙法蓮華經卷第一\n\n## 序品第一\n\n如是我聞：\n\n一時，佛住王舍城耆闍崛山中，與大比丘眾萬二千人俱，皆是阿羅漢，諸漏已盡，無復煩惱。\n\n爾時佛放眉間白毫相光，照東方萬八千世界，靡不周遍。\n');
    fs.writeFileSync(path.join(md, '講記.md'), '# 講記\n\n## 序分\n\n世尊食時，著衣持鉢，入舍衛大城乞食。\n');
    srv = await start({ MOCK_CBETA: 'up', MDW_DEPLOY_TARGET: 'win-app', PORT: '0', HOST: '127.0.0.1', MDW_USER_DATA: tmp, CONFIG_PATH: path.join(tmp, 'config.json'),
      LOG_DIR: path.join(tmp, 'logs'), INDEX_DIR: path.join(tmp, 'index'), MD_ROOT: md, MDW_RENDER_POOL_SIZE: '1', MDW_INDEX_POOL_SIZE: '1' });
  });
  after(async () => {
    if (browser) await browser.close().catch(() => {});
    if (srv) { srv.child.kill('SIGTERM'); await new Promise(r => { srv.child.once('exit', r); setTimeout(r, 4000); }); }
    if (tmp) fs.rmSync(tmp, { recursive: true, force: true });
  });

  async function pick(page, file, starts, a, b) {
    await page.goto(`http://127.0.0.1:${srv.port}/?file=${encodeURIComponent(file)}`, { waitUntil: 'networkidle' });
    await page.addStyleTag({ content: '#adminSetupOverlay,#installGuideOverlay{display:none!important}' });
    await page.waitForFunction(s => [...document.querySelectorAll('#markdownBody p')].some(p => p.textContent.includes(s)), starts);
    await page.evaluate(([s, a, b]) => {
      const p = [...document.querySelectorAll('#markdownBody p')].find(x => x.textContent.includes(s));
      const w = document.createTreeWalker(p, NodeFilter.SHOW_TEXT); let n; while ((n = w.nextNode()) && !n.data.includes(s));
      const i = n.data.indexOf(s), r = document.createRange();
      r.setStart(n, i + a); r.setEnd(n, i + b);
      getSelection().removeAllRanges(); getSelection().addRange(r);
    }, [starts, a, b]);
    await page.waitForSelector('#selectionSharePopup.visible');
    await page.click('#selectionMoreBtn');
    await page.click('#selectionCiteBtn');
    await page.waitForFunction(() => { const x = document.getElementById('citeCopyBtn'); return x && !x.disabled; });
  }

  for (const [name, vp, touch, scheme] of [['桌機', { width: 1280, height: 800 }, false, 'light'], ['手機', { width: 375, height: 760 }, true, 'light'], ['手機深色', { width: 375, height: 760 }, true, 'dark']]) {
    test(name, { skip }, async (t) => {
      if (!browser) return t.skip('無法啟動 Chromium');
      const ctx = await browser.newContext({ viewport: vp, hasTouch: touch, isMobile: touch, colorScheme: scheme, serviceWorkers: 'block', deviceScaleFactor: SHOTS ? 2 : 1, permissions: ['clipboard-read', 'clipboard-write'] });
      if (scheme === 'dark') await ctx.addInitScript(() => localStorage.setItem('mdWebview-theme', 'obsidian-dark'));
      const page = await ctx.newPage(); const errs = [];
      page.on('pageerror', e => errs.push(e.message));
      try {
        await pick(page, 'T0262《妙法蓮華經》.md', '爾時佛放', 0, 22);
        const prev = () => page.textContent('#citePreview');
        const base = '《妙法蓮華經》卷1〈1 序品〉：「爾時佛放眉間白[56]毫相光，照東方萬八千世界，靡不」(CBETA 2026.R3, T09, no. 262, p. 2b16-17)';
        assert.ok((await prev()).startsWith(base + '[56] 毫【大】下同，豪【博】下同\nhttp'), await prev());
        if (SHOTS) await page.screenshot({ path: path.join(SHOTS, `${name}.png`) });
        const box = await page.evaluate(() => { const c = document.querySelector('.cite-card').getBoundingClientRect(), b = document.getElementById('citeCopyBtn').getBoundingClientRect(); return { ok: c.left >= 0 && c.right <= innerWidth && c.top >= 0 && b.bottom <= innerHeight && b.bottom <= c.bottom, sw: document.querySelector('.cite-card').scrollWidth <= document.querySelector('.cite-card').clientWidth }; });
        assert.deepEqual(box, { ok: true, sw: true });
        await page.click('[data-cite="noteLayout"][value="lines"]');
        await page.click('[data-cite="link"]');
        assert.equal(await prev(), base + '\n[56] 毫【大】下同，豪【博】下同');
        await page.click('[data-cite="notes"]');
        assert.equal(await page.isVisible('[data-cite="noteLayout"]'), false);
        await page.click('[data-cite="punc"]');
        await page.click('[data-cite="loc"][value="line"]');
        await page.click('[data-cite="title"][value="after"]');
        const want = '「爾時佛放眉間白毫相光照東方萬八千世界靡不」《妙法蓮華經》卷1〈1 序品〉(T09n0262_p0002b16 ~ T09n0262_p0002b17)';
        assert.equal(await prev(), want);
        await page.click('#citeCopyBtn');
        await page.waitForFunction(() => document.getElementById('citeOverlay').style.display === 'none');
        assert.equal(await page.evaluate(() => navigator.clipboard.readText()), want);

        // 選項記住；不是 CBETA 的檔案收起用不到的選項
        await pick(page, '講記.md', '世尊食時', 0, 9);
        assert.equal(await prev(), '「世尊食時著衣持鉢」《講記》〈序分〉(第 5 行)');
        for (const k of ['notes', 'loc', 'noteLayout']) assert.equal(await page.isVisible(`[data-cite="${k}"]`), false, k);
        if (SHOTS) await page.screenshot({ path: path.join(SHOTS, `${name}-講記.png`) });
        await page.keyboard.press('Escape');
        assert.equal(await page.isVisible('#citeOverlay'), false);
        assert.deepEqual(errs, []);
      } finally { await ctx.close(); }
    });
  }
});
