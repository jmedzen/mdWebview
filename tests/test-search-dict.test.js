/**
 * @file tests/test-search-dict.test.js
 * 全文搜尋結果頁的「辭典詞條」（2026-12-23）：lib/dict-hits.js、/api/dict-hits、search-dict.js。
 */
const { test, describe, before, after } = require('node:test');
const assert = require('node:assert/strict');
const { spawn } = require('node:child_process');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const ROOT_DIR = path.resolve(__dirname, '..');
const { cleanQuery, MAX_QUERY } = require('../lib/dict-hits');
const { pickDicts, sectionHtml } = require('../search-dict.js');

describe('純函式', () => {
  test('cleanQuery：去頭尾標點，太長不查', () => {
    assert.equal(cleanQuery(' 《般若》，'), '般若');
    assert.equal(cleanQuery('一'.repeat(MAX_QUERY + 1)), '');
    assert.equal(cleanQuery('，。'), '');
  });
  test('釋義摘要：字元實體還原成字，&lt; 不還原', () => {
    const { excerptFromMarkdown } = require('../lib/home.js');
    assert.equal(excerptFromMarkdown('梵語 praj&ntilde;ā&hellip;caf&eacute; &lt;b&gt;'), '梵語 prajñā…café &lt;b&gt;');
  });
  test('pickDicts：照面板的勾選與排序；沒存過勾選就全部', () => {
    const data = { dicts: [{ path: 'a' }, { path: 'b' }, { path: 'c' }] };
    assert.deepEqual(pickDicts(data, null, ['c']).map(d => d.path), ['c', 'a', 'b']);
    assert.deepEqual(pickDicts(data, ['b', 'a'], ['b']).map(d => d.path), ['b', 'a']);
    assert.deepEqual(pickDicts(data, [], []), []);
  });
  test('sectionHtml：沒有詞條不顯示；會跳脫 HTML', () => {
    assert.equal(sectionHtml([]), '');
    const h = sectionHtml([{ path: 'dict:x.md', name: '<甲>', total: 1, items: [{ headword: '"<b>', ei: 0, line: 1, exact: true, excerpt: '<i>' }] }]);
    assert.doesNotMatch(h, /<甲>|<i>|"<b>"/);
    assert.match(h, /&lt;甲&gt;/);
  });
});

function startServer(env) {
  return new Promise((resolve, reject) => {
    const child = spawn(process.execPath, ['server.js'], { cwd: ROOT_DIR, env: { ...process.env, ...env }, stdio: ['ignore', 'pipe', 'pipe'] });
    let out = '';
    const timer = setTimeout(() => { child.kill('SIGKILL'); reject(new Error(`server not ready:\n${out}`)); }, 60000);
    const onData = (chunk) => {
      out += chunk;
      const m = out.match(/MDWEBVIEW_READY port=(\d+)/);
      if (m) { clearTimeout(timer); resolve({ child, port: Number(m[1]) }); }
    };
    child.stdout.on('data', onData);
    child.stderr.on('data', onData);
    child.once('exit', (code) => { clearTimeout(timer); reject(new Error(`server exited ${code}:\n${out}`)); });
  });
}

describe('API 與結果頁', () => {
  let child, port, tmp, browser = null;
  before(async () => {
    tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'mdw-searchdict-'));
    const put = (rel, body) => { const p = path.join(tmp, rel); fs.mkdirSync(path.dirname(p), { recursive: true }); fs.writeFileSync(p, body); };
    put('vault/經部/心經.md', '# 心經\n\n觀自在菩薩，行深般若波羅蜜多時。\n');
    const dict = words => words.map(w => `### 【${w}】\n\n${w}的釋義，說明如下。\n`).join('\n');
    // 七條含「般若」：每部只列五條，完全相同 → 開頭相同（短的先）→ 中間含有
    put('dicts/甲辭典.md', dict(['一切般若', '般若波羅蜜', '般若經', '摩訶般若', '般若', '般若燈論', '文字般若', '頭髮']));
    put('dicts/乙辭典.md', dict(['實相般若', '菩提']));
    ({ child, port } = await startServer({
      MDW_DEPLOY_TARGET: 'win-app', PORT: '0', HOST: '127.0.0.1',
      MDW_USER_DATA: tmp, CONFIG_PATH: path.join(tmp, 'config.json'),
      LOG_DIR: path.join(tmp, 'logs'), INDEX_DIR: path.join(tmp, 'index'),
      MD_ROOT: path.join(tmp, 'vault'), DICTIONARY_PATH: path.join(tmp, 'dicts'), DICTIONARY_ENABLED: 'true',
      MDW_RENDER_POOL_SIZE: '1', MDW_INDEX_POOL_SIZE: '2'
    }));
    try { browser = await require('playwright').chromium.launch(); } catch (_) { browser = null; }
  });
  after(async () => {
    if (browser) await browser.close().catch(() => {});
    if (child && child.exitCode === null) {
      const gone = new Promise(r => child.once('exit', r));
      child.kill('SIGTERM');
      const t = setTimeout(() => child.kill('SIGKILL'), 8000);
      await gone; clearTimeout(t);
    }
    if (tmp) fs.rmSync(tmp, { recursive: true, force: true });
  });

  const api = async (q, v = 1) => (await fetch(`http://127.0.0.1:${port}/api/dict-hits?q=${encodeURIComponent(q)}&variants=${v}`)).json();

  test('每部最多五條，次序與總數正確，完全相同的附釋義', async () => {
    const j = await api('「般若」');
    assert.equal(j.q, '般若');
    assert.equal(j.total, 8);
    const jia = j.dicts.find(d => d.name === '甲辭典');
    assert.equal(jia.path, 'dict:甲辭典.md');
    assert.equal(jia.total, 7);
    assert.deepEqual(jia.items.map(i => i.headword), ['般若', '般若經', '般若燈論', '般若波羅蜜', '一切般若']);
    assert.match(jia.items[0].excerpt, /般若的釋義/);
    assert.ok(!('excerpt' in jia.items[1]));
    assert.equal(j.dicts.find(d => d.name === '乙辭典').total, 1);
  });
  test('字組比對：簡體查繁體詞條；關掉就查不到；沒有符合回空清單', async () => {
    assert.equal((await api('头发')).total, 1);
    assert.equal((await api('头发', 0)).total, 0);
    assert.deepEqual((await api('善男子')).dicts, []);
  });

  test('結果頁：列在經文上方，點詞條開釋義、結果頁不關；看全部是模糊清單；收合會記住', async (t) => {
    if (!browser) return t.skip('沒有 Playwright／Chromium');
    const page = await browser.newPage({ viewport: { width: 1280, height: 900 } });
    try {
      const url = `http://127.0.0.1:${port}/?search=${encodeURIComponent('般若')}`;
      await page.goto(url);
      await page.waitForSelector('#srpDict .srp-dict-g');
      assert.match(await page.textContent('#srpStat'), /1\s*處/, '詞條不算進經文處數');
      assert.ok(await page.evaluate(() => !!(document.getElementById('srpDict').compareDocumentPosition(document.getElementById('srpList')) & Node.DOCUMENT_POSITION_FOLLOWING)));
      assert.equal(await page.$$eval('#srpDict [data-file="dict:甲辭典.md"]', els => els.length), 5);

      await page.click('#srpDict [data-headword="般若經"]');
      await page.waitForFunction(() => /般若經的釋義/.test(document.getElementById('dictEntryBody').textContent));
      assert.ok(await page.isVisible('#srpList .srp-hit'));
      await page.click('#dictEntryBack');
      assert.equal(await page.$$eval('#dictResults .dict-result-item', els => els.length), 8);

      await page.click('#srpDict [data-srp-dict-all]');
      assert.equal(await page.getAttribute('#dictTabs .dict-tab[data-mode="fuzzy"]', 'aria-pressed'), 'true');

      await page.click('#srpDict [data-srp-dict-toggle]');
      assert.ok(!(await page.isVisible('#srpDictBody')));
      await page.goto(url);
      await page.waitForSelector('#srpDict .srp-dict-h');
      assert.ok(!(await page.isVisible('#srpDictBody')), '重新整理後仍收合');
    } finally { await page.close(); }
  });

  test('結果頁：沒有符合的詞條時整段不出現', async (t) => {
    if (!browser) return t.skip('沒有 Playwright／Chromium');
    const page = await browser.newPage();
    try {
      const done = page.waitForResponse(r => r.url().includes('/api/dict-hits'));
      await page.goto(`http://127.0.0.1:${port}/?search=${encodeURIComponent('觀自在菩薩')}`);
      await done;
      await page.waitForSelector('#srpList .srp-hit');
      assert.ok(await page.$eval('#srpDict', el => el.hidden));
    } finally { await page.close(); }
  });
});
