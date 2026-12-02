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

describe('前端接線', () => {
  test('工具列「解釋」開關、預設關、科判與大綱各記各的', () => {
    assert.match(SRC, /id="mmExplain" aria-pressed="false"/);
    assert.match(SRC, /M\.explain = M\.src === 'outline' \? p\.oexp === true : p\.exp === true;/);
    assert.match(SRC, /p\.otext = M\.sutra; p\.oexp = M\.explain; \} else \{ p\.sutra = M\.sutra; p\.exp = M\.explain; \}/);
    assert.match(SRC, /text: '經文', exp: '解釋'/);
    assert.match(SRC, /text: '內文', exp: '整節'/);
  });
  test('打開才抓、帶下一科行號；換資料清掉；抓到後重新置中', () => {
    assert.match(SRC, /if \(M\.explain && !M\.xtexts\.has\(key\)\) needX\.push\(id\);/);
    assert.match(SRC, /&explain=1&ends=\$\{part\.map\(l => M\.nextLine\.get/);
    assert.match(SRC, /M\.xtexts\.clear\(\); M\.xpending\.clear\(\);/);
    assert.match(SRC, /    M\.nextLine = nextLines\(M\.N\);/);
    assert.match(SRC, /else if \(!M\.pending\.size && !M\.xpending\.size\) reaim\(\);/);
  });
  test('樣式：同一個文字區、折疊時只留經文、都關時收窄', () => {
    assert.match(CSS, /\.mm-explain \.mm-x:not\(:empty\) \{ display: block; \}/);
    assert.match(CSS, /\.mm-explain:not\(\.mm-nosut\) \.mm-leaf\.is-folded \.mm-s:not\(:empty\) \+ \.mm-x \{ display: none; \}/);
    assert.match(CSS, /\.mm-notext \.mm-leaf \{ max-width: 15em; \}/);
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
});
