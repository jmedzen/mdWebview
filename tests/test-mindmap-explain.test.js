/**
 * @file tests/test-mindmap-explain.test.js
 *
 * 心智圖「解釋」開關（2026-12-02 使用者要求）：長老講記的心智圖只看得到經文，看不到解釋。
 * 工具列加「解釋」（大綱心智圖叫「整節」），打開後末端科在經文下面接著顯示該科講解，到下一科為止。
 */
const { test, describe, before, after } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const http = require('node:http');

const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'mdw-mm-explain-'));
const tmpVault = path.join(tmpRoot, 'vault');
fs.mkdirSync(tmpVault, { recursive: true });
process.env.MD_ROOT = tmpVault;
process.env.CONFIG_PATH = path.join(tmpRoot, 'config.json');
process.env.MDW_USER_DATA = tmpRoot;
process.env.LOG_DIR = path.join(tmpRoot, 'logs');
process.env.INDEX_DIR = path.join(tmpRoot, 'index');
process.env.DICTIONARY_ENABLED = 'false';
process.env.MDW_RENDER_POOL_SIZE = '1';
process.env.MDW_INDEX_POOL_SIZE = '1';

const K = require('../lib/kepan.js');
const ROOT = path.resolve(__dirname, '..');
const SRC = fs.readFileSync(path.join(ROOT, 'kepan-mindmap.js'), 'utf8');
const CSS = fs.readFileSync(path.join(ROOT, 'style.css'), 'utf8');

describe('lib/kepan.js explainAt：解釋', () => {
  const at = (src, n, end) => K.explainAt(src.split('\n'), n, end);
  // 長老講記（法華經）的寫法：經文是標題下第一段，講解接在後面；中間夾「第 N 講」
  const LECT = [
    '##### 庚一、舉類明數', '', '如是我聞，一時佛住王舍城。', '', '我們看這個科文。', '', '第二段講解。',
    '## 第4講 · 1993年6月9日', '', '接著上一講的講解。', '##### 庚二、明位歎德', '', '皆是阿羅漢。', '', '庚二的講解。'
  ].join('\n');

  test('跳過經文、讀到下一科為止，略過「第 N 講」標題', () => {
    assert.equal(at(LECT, 1, 11), '我們看這個科文。\n第二段講解。\n接著上一講的講解。');
    assert.equal(at(LECT, 11, 0), '庚二的講解。', '最後一科讀到檔尾');
  });

  test('沒給下一科：遇到「第 N 講」不停（只有科判標題才停，靠 ends 決定）', () => {
    assert.match(at(LECT, 1), /接著上一講的講解/);
  });

  test('引言、粗體經文也會跳過', () => {
    assert.equal(at('### 丙一\n> 經文一\n> 經文二\n\n講解一', 1, 0), '講解一');
    assert.equal(at('### 丙一\n**經文**\n講解緊接', 1, 0), '講解緊接');
  });

  test('標題下直接是講解以外的東西：表格、程式碼框、分隔線、註腳定義略過', () => {
    const s = '### 丙一\n經文\n\n講解\n| a | b |\n```\ncode\n```\n---\n[^1]: 註\n結尾';
    assert.equal(at(s, 1, 0), '講解\n結尾');
  });

  test('最多 EXPLAIN_MAX 字，超過加「…」；Markdown 記號拿掉', () => {
    const long = '### 丙一\n經文\n\n' + '長'.repeat(K.EXPLAIN_MAX + 50);
    const t = at(long, 1, 0);
    assert.equal(t.length, K.EXPLAIN_MAX + 1);
    assert.ok(t.endsWith('…'));
    assert.equal(at('### 丙一\n經文\n\n**重點**與[連結](x)<sup>1</sup>', 1, 0), '重點與連結');
  });

  test('ends 不合理（不在後面）就讀到檔尾', () => {
    assert.equal(at(LECT, 11, 3), '庚二的講解。');
  });
});

describe('前端接線（2026-12-13 改成解釋欄）', () => {
  test('工具列沒有「解釋」開關（2026-12-14）：標籤一律顯示，舊的 xb／oxb／exp／oexp 不再看也清掉', () => {
    assert.doesNotMatch(SRC, /id="mmExplain"/);
    assert.match(SRC, /M\.explain = true;/);
    assert.match(SRC, /delete p\.exp; delete p\.oexp; delete p\.xb; delete p\.oxb;/);
    assert.match(SRC, /text: '經文', exp: '解釋'/);
    assert.match(SRC, /text: '內文', exp: '整節'/);
  });
  test('圖上不再放 600 字：框裡只有經文，末端科掛標籤、抓字數；只有大綱列表抓 600 字整節', () => {
    assert.doesNotMatch(SRC, /class="mm-x"/);
    assert.match(SRC, /<button type="button" class="mm-xb" tabindex="-1" hidden><\/button>/);
    assert.match(SRC, /if \(listExplain\(\) && M\.outline && !M\.xtexts\.has\(key\)\) needX\.push\(id\);/);
    assert.match(SRC, /if \(M\.explain && !M\.xcounts\.has\(key\)\) needC\.push\(id\);/);
    assert.match(SRC, /&explain=count&ends=\$\{ends\}/);
    assert.match(SRC, /M\.xtexts\.clear\(\); M\.xpending\.clear\(\); M\.xcounts\.clear\(\); M\.xcpending\.clear\(\);/);
    assert.match(SRC, /    M\.nextLine = nextLines\(M\.N\);/);
  });
  test('科判列表只放科判與經文論文，不接解釋（2026-12-14）；大綱列表照舊接整節', () => {
    assert.match(SRC, /function listExplain\(\) \{ return M\.explain && M\.src === 'outline'; \}/);
    assert.match(SRC, /if \(listExplain\(\)\) fetchTexts\(visibleIds/);
    assert.match(SRC, /const x = leaf && listExplain\(\) \? M\.xtexts\.get/);
    assert.doesNotMatch(SRC, /M\.explain && M\.outline/);
    assert.doesNotMatch(SRC, /if \(M\.explain\) fetchTexts\(/);
  });
  test('樣式：沒有 .mm-x、標籤不在開關關掉時出現、經文關掉時收窄', () => {
    assert.doesNotMatch(CSS, /\.mm-x \{/);
    assert.match(CSS, /\.mm-xb\[hidden\], \.mm:not\(\.mm-explain\) \.mm-xb \{ display: none; \}/);
    assert.match(CSS, /\.mm-notext \.mm-leaf \{ max-width: 15em; \}/);
    assert.match(SRC, /M\.el\.classList\.toggle\('mm-notext', !M\.sutra\);/);
  });
});

describe('lib/kepan.js explainCount／explainFull：解釋欄', () => {
  const L = ['##### 庚一、甲', '', '> 經文', '', '第一段講解。', '第一段第二行。', '', '## 第4講', '', '第二段**講解**。', '##### 庚二、乙', '', '> 乙經文', '', '乙講解'];
  test('字數不設上限、不含空白；開頭最多 135 字（2026-12-14 由 90 多給五成）', () => {
    assert.deepEqual(K.explainCount(L, 1, 11), { n: 19, head: '第一段講解。 第一段第二行。 第二段講解。' });
    const big = ['### 丙一', '經文', '', '長'.repeat(5000)];
    const c = K.explainCount(big, 1, 0);
    assert.equal(c.n, 5000);
    assert.equal(c.head.length, 136);
  });
  test('依原文段落分段、帶行號（從 1 起算），跨過「第 N 講」', () => {
    const f = K.explainFull(L, 1, 11);
    assert.deepEqual(f, { paras: [{ l: 5, t: '第一段講解。\n第一段第二行。' }, { l: 10, t: '第二段講解。' }], n: 19, cut: false, first: '經文' });
  });
  test('超過上限就截斷、cut＝true，n 仍是全科字數', () => {
    const big = ['### 丙一', '經文', '', '甲'.repeat(30), '', '乙'.repeat(30)];
    const f = K.explainFull(big, 1, 0, 40);
    assert.equal(f.n, 60);
    assert.equal(f.cut, true);
    assert.deepEqual(f.paras.map(p => p.t.length), [30, 10]);
    assert.equal(K.EXPLAIN_FULL_MAX, 20000);
  });
  test('explainAt 照舊（600 字）', () => {
    assert.equal(K.explainAt(L, 1, 11), '第一段講解。\n第一段第二行。\n第二段講解。');
  });
});

describe('/api/kepan/sutra?explain=1 端對端', () => {
  let server, terminateWorkerPools, resetTreeWatcher, resetDictWatcher, resetConfigWatcher, baseUrl = '';
  const get = (q) => new Promise((resolve, reject) => {
    const url = new URL('/api/kepan/sutra', baseUrl);
    for (const [k, v] of Object.entries(q)) url.searchParams.set(k, v);
    http.get(url, { agent: false }, res => { let b = ''; res.on('data', c => { b += c; }); res.on('end', () => resolve({ status: res.statusCode, body: b })); }).on('error', reject);
  });
  before(async () => {
    fs.mkdirSync(path.join(tmpVault, '講記'), { recursive: true });
    fs.writeFileSync(path.join(tmpVault, '講記', 'a.md'), '---\ntitle: "t"\n---\n## 甲一、序\n\n> 經文甲\n\n甲的講解。\n\n## 甲二、正\n\n> 經文乙\n\n乙的講解。\n');
    ({ server, terminateWorkerPools, resetTreeWatcher, resetDictWatcher, resetConfigWatcher } = require('../server.js'));
    await new Promise(r => server.listen(0, '127.0.0.1', () => { baseUrl = `http://127.0.0.1:${server.address().port}`; r(); }));
  });
  after(async () => {
    for (const f of [resetTreeWatcher, resetDictWatcher, resetConfigWatcher]) if (typeof f === 'function') f();
    if (typeof terminateWorkerPools === 'function') await terminateWorkerPools();
    if (typeof server.closeAllConnections === 'function') server.closeAllConnections();
    await new Promise(r => server.close(r));
    try { fs.rmSync(tmpRoot, { recursive: true, force: true }); } catch (_) {}
  });
  test('lines 與 ends 一一對應；不帶 explain 仍回經文', async () => {
    const r = await get({ path: '講記/a.md', lines: '4,10', explain: '1', ends: '10,0' });
    assert.equal(r.status, 200);
    assert.deepEqual(JSON.parse(r.body).texts, { 4: '甲的講解。', 10: '乙的講解。' });
    const s = await get({ path: '講記/a.md', lines: '4,10' });
    assert.deepEqual(JSON.parse(s.body).texts, { 4: '經文甲', 10: '經文乙' });
  });
  test('explain=count：每科字數與開頭；explain=full：第一科的分段全文', async () => {
    const c = await get({ path: '講記/a.md', lines: '4,10', explain: 'count', ends: '10,0' });
    assert.deepEqual(JSON.parse(c.body), { counts: { 4: 5, 10: 5 }, heads: { 4: '甲的講解。', 10: '乙的講解。' } });
    const f = await get({ path: '講記/a.md', lines: '10', explain: 'full', ends: '0' });
    assert.deepEqual(JSON.parse(f.body), { paras: [{ l: 14, t: '乙的講解。' }], n: 5, cut: false, first: '經文乙' });
  });
});
