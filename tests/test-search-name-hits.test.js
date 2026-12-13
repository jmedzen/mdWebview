/**
 * @file tests/test-search-name-hits.test.js
 *
 * 全文搜尋也比對經名（檔名）（2026-12-13 使用者要求）：
 * - lib/name-match.js：只比對檔名（不比對資料夾名），寬鬆比對去標點、字組比對（繁簡）、多詞都要有、排序與上限。
 * - /api/search 第一頁另給 nameHits／nameHitsTotal；「載入更多」（start>0）、單檔範圍、只比對經名不給。
 * - 結果頁：經名相符的經排最前、標「經名相符」並標亮經名；經文裡沒找到的也列出，點了打開本經（導覽條顯示「經名相符」）。
 * - 側欄結果清單：最上面一段「經名相符」。
 */
const { test, describe, before, after } = require('node:test');
const assert = require('node:assert/strict');
const { spawn } = require('node:child_process');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const ROOT_DIR = path.resolve(__dirname, '..');
const { matchFileNames } = require('../lib/name-match');
const { normalizeLooseTerm } = require('../lib/text');
const searchVariants = require('../i18n/search-variants');

describe('lib/name-match', () => {
  const files = [
    { relPath: '經部/金剛經講記.md', name: '金剛經講記.md' },
    { relPath: '經部/金剛般若波羅蜜經.md', name: '金剛般若波羅蜜經.md' },
    { relPath: '金剛/雜錄.md', name: '雜錄.md' },
    { relPath: '經部/金剛.md', name: '金剛.md' },
    { relPath: '論部/大智度論.md', name: '大智度論.md' },
    { relPath: '英文/Diamond Sutra.md', name: 'Diamond Sutra.md' },
  ];
  const opt = (o = {}) => ({ normalize: normalizeLooseTerm, fold: searchVariants.fold, ...o });

  test('只比對檔名、不比對資料夾名；正好相等的排第一，短的在前', () => {
    const r = matchFileNames(files, ['金剛'], opt());
    assert.deepEqual(r.hits.map(h => h.file), ['經部/金剛.md', '經部/金剛經講記.md', '經部/金剛般若波羅蜜經.md']);
    assert.equal(r.total, 3);
    assert.equal(r.hits[0].fileName, '金剛');
  });
  test('字組比對：簡體查繁體經名', () => {
    assert.equal(matchFileNames(files, ['金刚经'], opt()).total, 1);
    assert.equal(matchFileNames(files, ['金刚经'], opt({ fold: null })).total, 0);
  });
  test('寬鬆比對忽略標點；精確比對不忽略', () => {
    assert.equal(matchFileNames(files, [normalizeLooseTerm('金剛，般若')], opt({ loose: true })).total, 1);
    assert.equal(matchFileNames(files, ['金剛，般若'], opt()).total, 0);
  });
  test('多個關鍵字都要出現；英文不分大小寫', () => {
    assert.deepEqual(matchFileNames(files, ['金剛', '講記'], opt()).hits.map(h => h.file), ['經部/金剛經講記.md']);
    assert.equal(matchFileNames(files, ['diamond'], opt()).total, 1);
  });
  test('上限：hits 最多 limit 筆，total 是全部', () => {
    const r = matchFileNames(files, ['金剛'], opt({ limit: 1 }));
    assert.equal(r.hits.length, 1);
    assert.equal(r.total, 3);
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

function writeVault(dir) {
  const put = (rel, body) => { fs.mkdirSync(path.dirname(path.join(dir, rel)), { recursive: true }); fs.writeFileSync(path.join(dir, rel), body); };
  // 經名與經文都有「金剛」
  put('經部/金剛般若波羅蜜經.md', '# 金剛般若波羅蜜經\n\n如是我聞，一時佛在舍衛國。\n\n佛告須菩提：是經名為金剛般若波羅蜜。\n');
  // 只有經名有（經文沒有「金剛」）
  put('經部/金剛經講記.md', '# 釋義\n\n須菩提！於意云何？如來有所說法不？\n');
  // 只有經文有
  put('論部/大智度論.md', '# 大智度論\n\n菩薩心如金剛，不可破壞。\n');
  // 資料夾名有、檔名沒有：不算經名相符
  put('金剛/雜錄.md', '# 雜錄\n\n無關的內容。\n');
}

describe('經名相符：API 與畫面', () => {
  let child = null, port = 0, tmp = '', browser = null;
  const pw = loadPlaywright();

  before(async () => {
    tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'mdw-namehits-'));
    const mdRoot = path.join(tmp, 'vault');
    writeVault(mdRoot);
    ({ child, port } = await startServer({
      MDW_DEPLOY_TARGET: 'win-app', PORT: '0', HOST: '127.0.0.1',
      MDW_USER_DATA: tmp, CONFIG_PATH: path.join(tmp, 'config.json'),
      LOG_DIR: path.join(tmp, 'logs'), INDEX_DIR: path.join(tmp, 'index'),
      MD_ROOT: mdRoot, DICTIONARY_PATH: path.join(tmp, 'dicts'), DICTIONARY_ENABLED: 'false',
      MDW_RENDER_POOL_SIZE: '1', MDW_INDEX_POOL_SIZE: '2'
    }));
    if (pw) { try { browser = await pw.chromium.launch(); } catch (_) { browser = null; } }
  });

  after(async () => {
    if (browser) await browser.close().catch(() => {});
    await stopServer(child);
    if (tmp) { try { fs.rmSync(tmp, { recursive: true, force: true }); } catch (_) {} }
  });

  const api = async (q, qs) => (await fetch(`http://127.0.0.1:${port}/api/search?q=${encodeURIComponent(q)}&${qs || ''}`)).json();

  test('API：第一頁給 nameHits；經文處數不含經名', async () => {
    const j = await api('金剛', 'mode=loose');
    assert.deepEqual(j.nameHits.map(h => h.file), ['經部/金剛經講記.md', '經部/金剛般若波羅蜜經.md']);
    assert.equal(j.nameHitsTotal, 2);
    const files = new Set(j.results.map(r => r.file));
    assert.ok(files.has('論部/大智度論.md'));
    assert.ok(!files.has('經部/金剛經講記.md'), '講記的經文沒有「金剛」');
    assert.ok(!j.nameHits.some(h => h.file.startsWith('金剛/')), '資料夾名不算經名相符');
  });

  test('API：簡體關鍵字也比對繁體經名；精確比對、寬鬆比對都有', async () => {
    assert.equal((await api('金刚经', 'mode=loose')).nameHitsTotal, 1);
    assert.equal((await api('金刚经', 'mode=strict')).nameHitsTotal, 1);
    assert.equal((await api('金刚经', 'mode=strict&variants=0')).nameHitsTotal, 0);
  });

  test('API：範圍限資料夾時只比對資料夾內；載入更多、單檔、只比對經名不給 nameHits', async () => {
    assert.equal((await api('金剛', `folder=${encodeURIComponent('論部')}`)).nameHitsTotal, 0);
    assert.equal((await api('金剛', `folder=${encodeURIComponent('經部')}`)).nameHitsTotal, 2);
    assert.equal((await api('金剛', 'start=1')).nameHits.length, 0);
    assert.equal((await api('金剛', `folder=${encodeURIComponent('經部/金剛經講記.md')}`)).nameHits.length, 0);
    assert.equal((await api('金剛', 'folder=__FILENAME_ONLY__')).nameHits.length, 0);
  });

  test('API：只有經名相符、經文沒有，也回傳', async () => {
    const j = await api('講記', 'mode=loose');
    assert.equal(j.results.length, 0);
    assert.deepEqual(j.nameHits.map(h => h.file), ['經部/金剛經講記.md']);
  });

  test('結果頁：經名相符排最前、標籤與標亮；經文沒找到的也列出並可打開', async (t) => {
    if (!browser) return t.skip('沒有 Playwright／Chromium');
    const page = await browser.newPage({ viewport: { width: 1280, height: 900 } });
    try {
      await page.goto(`http://127.0.0.1:${port}/?search=${encodeURIComponent('金剛')}`);
      await page.waitForSelector('#srpList .srp-group');
      const groups = await page.$$eval('#srpList .srp-group', els => els.map(el => ({
        name: el.querySelector('.srp-gt').textContent,
        badge: !!el.querySelector('.srp-namehit-badge'),
        mark: el.querySelector('.srp-gt mark') ? el.querySelector('.srp-gt mark').textContent : '',
        count: el.querySelector('.srp-gc') ? el.querySelector('.srp-gc').textContent : '',
        row: !!el.querySelector('.srp-namehit-row'),
      })));
      assert.equal(groups[0].name, '金剛經講記');
      assert.equal(groups[1].name, '金剛般若波羅蜜經');
      assert.ok(groups[0].badge && groups[1].badge);
      assert.equal(groups[0].mark, '金剛');
      assert.equal(groups[0].count, '', '只有經名相符的不顯示 0 處');
      assert.ok(groups[0].row);
      assert.match(groups[1].count, /處/);
      assert.ok(!groups[1].row);
      const later = groups.slice(2);
      assert.ok(later.some(g => g.name === '大智度論' && !g.badge));
      assert.match(await page.textContent('#srpStat'), /經名相符\s*2\s*部/);
      // 側欄結果目錄標「名」
      assert.ok(await page.$('#searchResults .srp-toc-name'));
      // 點只有經名相符的那一列：打開本經，導覽條顯示「經名相符」而不是「第 1／0 處」
      await page.click('#srpList .srp-namehit-row');
      await page.waitForFunction(() => { const b = document.getElementById('srpNav'); return b && !b.hidden; });
      const navTxt = await page.textContent('#srpNav');
      assert.match(navTxt, /經名相符/);
      assert.ok(!/第 \d+／0 處/.test(navTxt));
    } finally { await page.close(); }
  });

  test('結果頁：只有經名相符時不顯示「沒有找到」', async (t) => {
    if (!browser) return t.skip('沒有 Playwright／Chromium');
    const page = await browser.newPage({ viewport: { width: 375, height: 760 } });
    try {
      await page.goto(`http://127.0.0.1:${port}/?search=${encodeURIComponent('講記')}`);
      await page.waitForSelector('#srpList .srp-group');
      assert.equal(await page.$$eval('#srpList .srp-group', els => els.length), 1);
      assert.ok(!/沒有找到「/.test(await page.textContent('#srpList')));
    } finally { await page.close(); }
  });

  test('側欄結果清單：最上面一段經名相符，點了打開那部經', async (t) => {
    if (!browser) return t.skip('沒有 Playwright／Chromium');
    const page = await browser.newPage({ viewport: { width: 1280, height: 900 } });
    try {
      // 關掉結果頁時，側欄換回一般結果清單
      await page.goto(`http://127.0.0.1:${port}/?search=${encodeURIComponent('金剛')}`);
      await page.waitForSelector('#srpList .srp-group');
      await page.click('#searchView [data-srp-close]');
      await page.waitForSelector('#searchResults .search-namehits');
      const names = await page.$$eval('#searchResults .search-namehit-item', els => els.map(e => e.getAttribute('data-file')));
      assert.deepEqual(names, ['經部/金剛經講記.md', '經部/金剛般若波羅蜜經.md']);
      assert.match(await page.textContent('#searchResults .search-status'), /經名相符 2 部/);
      await page.click('#searchResults .search-namehit-item[data-file="經部/金剛經講記.md"]');
      await page.waitForFunction(() => /講記/.test(document.querySelector('#content') ? document.querySelector('#content').textContent : ''));
    } finally { await page.close(); }
  });
});
