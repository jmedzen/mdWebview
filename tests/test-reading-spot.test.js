/**
 * 讀到哪一行（reading-spot.js）：停在長段落中間時，記的是正在讀的那一段，重開後回到同一行。
 * 2026-12-27 使用者在 iPhone／iPad 上重開對讀，位置跳到下一段，沒讀完的那一段被跳過。
 */
'use strict';
const { test, describe, before, after } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawn } = require('child_process');
const R = require('../reading-spot.js');

const ROOT = path.join(__dirname, '..');

test('挑頂端那一段：最後一個開頭在線以上的；都在下面就是第一段', () => {
  const tops = [-900, -300, 40, 200];
  assert.equal(R.lastAbove(4, i => tops[i], 30), 1, '下一段開頭在 40，仍算正在讀的那一段');
  assert.equal(R.lastAbove(4, i => tops[i], 40), 2);
  assert.equal(R.lastAbove(4, i => tops[i], -1000), 0);
  assert.equal(R.lastAbove(4, i => tops[i], 999), 3);
});

test('段內位置：存下再反算回來是同一處；開頭還在畫面上就是 0', () => {
  for (const top of [-10, -333, -1200]) {
    const off = R.offsetIn(top, 1500, 22);
    assert.ok(Math.abs((22 - off * 1500) - top) < 0.2, `${top} → ${off}`);
  }
  assert.equal(R.offsetIn(22, 1500, 22), 0);
  assert.equal(R.offsetIn(-50, 0, 22), 0, '沒有高度');
  assert.ok(R.offsetIn(-5000, 100, 22) < 1);
});

test('段內位置只給同一篇、同一行用；最多記 100 篇，先丟最舊的', () => {
  let m = R.put({}, 'a.md', 9, 0.4, 1);
  assert.equal(R.offOf(m, 'a.md', 9), 0.4);
  assert.equal(R.offOf(m, 'a.md', 11), 0, '別台裝置讀到別行');
  assert.equal(R.offOf(m, 'b.md', 9), 0);
  for (const bad of [null, 'x', { 'a.md': null }, { 'a.md': { l: 9, o: 'x' } }, { 'a.md': { l: 9, o: 5 } }]) assert.equal(R.offOf(bad, 'a.md', 9), 0);
  for (let i = 0; i < R.MAX_FILES; i++) m = R.put(m, `f${i}.md`, 1, 0, 10 + i);
  assert.equal(Object.keys(m).length, R.MAX_FILES);
  assert.equal(m['a.md'], undefined);
});

// ── 真的瀏覽器 ─────────────────────────────────────────────

function loadPlaywright() {
  for (const m of ['playwright', '/opt/node22/lib/node_modules/playwright']) { try { return require(m); } catch (_) {} }
  return null;
}

describe('瀏覽器實測', () => {
  const A = '甲經.md', B = '乙經.md', BIG = '大部.md';
  let child, base, tmp, browser, why = '';

  before(async () => {
    const pw = loadPlaywright();
    if (!pw) { why = '未安裝 playwright'; return; }
    try { browser = await pw.chromium.launch(); } catch (_) { why = '這台機器沒有瀏覽器'; return; }
    tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'mdw-spot-'));
    const md = path.join(tmp, 'md'), data = path.join(tmp, 'data');
    fs.mkdirSync(md); fs.mkdirSync(data);
    const doc = (t, n) => `# ${t}\n\n` + Array.from({ length: n }, (_, i) => `${i % 40 === 20 ? `## ${t}品${i}\n\n` : ''}${t}第 ${i + 1} 段。${'如是我聞一時佛在舍衛國。'.repeat(30)}`).join('\n\n') + '\n';
    fs.writeFileSync(path.join(md, A), doc('甲', 40));
    fs.writeFileSync(path.join(md, B), doc('乙', 40));
    fs.writeFileSync(path.join(md, BIG), doc('大', 2500));
    fs.writeFileSync(path.join(data, 'config.json'), JSON.stringify({ settings: { mdRoot: md } }));
    child = spawn(process.execPath, ['server.js'], { cwd: ROOT, env: { ...process.env, PORT: '0', MDW_USER_DATA: data, MDW_DEPLOY_TARGET: 'linux-app' }, stdio: ['ignore', 'pipe', 'pipe'] });
    const port = await new Promise((resolve, reject) => {
      let out = '';
      const timer = setTimeout(() => reject(new Error(`server not ready:\n${out}`)), 60000);
      const on = (c) => { out += c; const m = /MDWEBVIEW_READY port=(\d+)/.exec(out); if (m) { clearTimeout(timer); resolve(m[1]); } };
      child.stdout.on('data', on); child.stderr.on('data', on);
    });
    base = `http://127.0.0.1:${port}`;
  });
  after(async () => {
    if (browser) await browser.close();
    if (child && child.exitCode === null) await new Promise((r) => { child.once('exit', r); child.kill('SIGTERM'); setTimeout(() => child.kill('SIGKILL'), 8000).unref(); });
    if (tmp) fs.rmSync(tmp, { recursive: true, force: true });
  });

  /** 畫面頂端的那一段：行號，和段落開頭離頂端多遠。 */
  const top = (f) => f.evaluate(() => {
    const c = document.getElementById('content').getBoundingClientRect();
    const a = [...document.querySelectorAll('#markdownBody .line-anchor')].filter(e => e.getBoundingClientRect().top <= c.top + 30).pop();
    return a ? { line: Number(a.dataset.line), y: Math.round(a.getBoundingClientRect().top - c.top) } : null;
  });
  const frames = (p) => [p.mainFrame(), ...p.frames().filter(x => x.parentFrame() === p.mainFrame())];
  const near = (got, want, msg) => assert.ok(got && got.line === want.line && Math.abs(got.y - want.y) <= 4, `${msg}：${JSON.stringify(got)} 應該是 ${JSON.stringify(want)}`);
  const ready = async (p, n) => {
    for (let i = 0; i < 100 && frames(p).length < n; i++) await p.waitForTimeout(100);
    for (const f of frames(p)) await f.waitForFunction(() => document.querySelectorAll('#markdownBody .line-anchor').length > 5);
    await p.waitForTimeout(3500); // 大檔跳行後會再對齊幾秒
  };
  /** 捲到某一行那一段開頭以下 into px。 */
  const scrollInto = (f, line, into) => f.evaluate(([n, d]) => {
    const c = document.getElementById('content'), a = document.querySelector(`#markdownBody .line-anchor[data-line="${n}"]`);
    c.scrollTop += a.getBoundingClientRect().top - c.getBoundingClientRect().top + d;
  }, [line, into]);

  for (const [name, second, device] of [
    ['手機，兩篇', B, { viewport: { width: 390, height: 760 }, hasTouch: true, isMobile: true, userAgent: 'Mozilla/5.0 (iPhone; CPU iPhone OS 27_0 like Mac OS X) AppleWebKit/605.1.15 Mobile/15E148 Safari/604.1' }],
    ['電腦，第二篇是分段載入的大檔', BIG, { viewport: { width: 1280, height: 800 } }]
  ]) {
    test(`${name}：停在長段落中間，重開兩次都回到同一行`, async (t) => {
      if (why) { t.skip(why); return; }
      const ctx = await browser.newContext({ ...device, serviceWorkers: 'block', locale: 'zh-TW' });
      let p = await ctx.newPage();
      const at = second === BIG ? '&withline=1501' : '';
      await p.goto(`${base}/?file=${encodeURIComponent(A)}&with=${encodeURIComponent(second)}${at}&split=tb`);
      await ready(p, 2);
      const [a, b] = frames(p);
      assert.equal(await b.evaluate(() => !!document.querySelector('#markdownBody .chunk')), second === BIG, '是不是分段載入');
      await scrollInto(a, 13, 150);
      await scrollInto(b, second === BIG ? 1501 : 17, 120);
      await p.waitForTimeout(1200);
      const want = [await top(a), await top(b)];
      assert.equal(want[0].line, 13);
      assert.ok(want.every(w => w.y < -100), `停在段落中間 ${JSON.stringify(want)}`);
      const saved = await p.evaluate(() => JSON.parse(localStorage.getItem('mdWebview-last-read-progress')).line);
      assert.equal(saved, 13, '記的是正在讀的那一段，不是下一段');
      const map = await p.evaluate(() => JSON.parse(localStorage.getItem('mdw-read-map-v1')));
      assert.equal(map[second].l, want[1].line, '第二篇記的行號也對');
      for (const n of [1, 2]) {
        await p.close();
        p = await ctx.newPage();
        await p.goto(base + '/');
        await ready(p, 2);
        for (const [i, f] of frames(p).entries()) near(await top(f), want[i], `第 ${n} 次重開，第 ${i + 1} 篇`);
      }
      await ctx.close();
    });
  }
});
