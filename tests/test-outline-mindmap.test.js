/**
 * 大綱心智圖（kepan-mindmap.js，沒有科判的文章用大綱標題畫心智圖）：
 *   - outlineNodes：標題層級 → 樹（跳級、行號補齊、空標題略過）
 *   - hereFromLine：讀到第幾行 → 所在標題
 *   - 分享：短連結結尾 O／長連結 mm=2，與科判的 M／mm=1 分開
 *   - /F碼L行O 轉到 &mm=2；/api/kepan/sutra 對一般標題取第一段
 *   - 接線（靜態檢查）：大綱分頁的心智圖鈕、app.js 的 mdwOutline 與事件、讀過標記分開存
 *
 * 必須在 require('../server.js') 之前設定環境變數。
 */
const { test, describe, before, after } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const http = require('http');

const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'mdweb-outline-mm-'));
const tmpVault = path.join(tmpRoot, 'vault');
const tmpLogs = path.join(tmpRoot, 'logs');
const tmpConfig = path.join(tmpRoot, 'config.json');
fs.mkdirSync(tmpVault, { recursive: true });
fs.mkdirSync(tmpLogs, { recursive: true });
fs.writeFileSync(tmpConfig, JSON.stringify({ settings: { mdRoot: tmpVault } }), 'utf-8');
process.env.LOG_DIR = tmpLogs;
process.env.INDEX_DIR = tmpLogs;
process.env.CONFIG_PATH = tmpConfig;
process.env.MD_ROOT = tmpVault;

const ROOT = path.join(__dirname, '..');
const MM = require('../kepan-mindmap.js');
const shareLink = require('../lib/share-link.js');
const read = f => fs.readFileSync(path.join(ROOT, f), 'utf8');

describe('outlineNodes：大綱標題 → 樹', () => {
  test('依 # 數巢狀，id 依文件順序，根是篇名', () => {
    const N = MM.outlineNodes([
      { level: 1, text: '緒論', line: 3 },
      { level: 2, text: '一、緣起', line: 5 },
      { level: 2, text: '二、宗旨', line: 9 },
      { level: 3, text: '（一）總說', line: 11 },
      { level: 1, text: '正論', line: 20 },
    ], '測試文章');
    assert.equal(N[0].t, '測試文章');
    assert.equal(N[0].d, -1);
    assert.deepEqual(N[0].k, [1, 5]);
    assert.deepEqual(N[1].k, [2, 3]);
    assert.deepEqual(N[3].k, [4]);
    assert.equal(N[4].d, 2);
    assert.equal(N[4].p, 3);
    assert.deepEqual(N.map(n => n.l), [0, 3, 5, 9, 11, 20]);
    for (const n of N.slice(1)) { assert.equal(n.m, ''); assert.equal(n.f, 0); }
  });

  test('跳級（h2 直接接 h4）掛在 h2 下；比第一個標題更淺的標題回到根', () => {
    const N = MM.outlineNodes([
      { level: 2, text: 'A', line: 1 },
      { level: 4, text: 'A-1', line: 2 },
      { level: 3, text: 'A-2', line: 3 },
      { level: 1, text: 'B', line: 4 },
    ], 't');
    assert.equal(N[2].p, 1);
    assert.equal(N[3].p, 1, 'h3 接在 h4 之後：仍是 h2 的子節點（與 h4 同層）');
    assert.equal(N[4].p, 0);
  });

  test('開頭唯一的最高層標題（# 篇名）當作根，不多畫一層', () => {
    const N = MM.outlineNodes([
      { level: 1, text: '修學次第', line: 5 },
      { level: 2, text: '一、緣起', line: 9 },
      { level: 3, text: '（一）發心', line: 11 },
      { level: 2, text: '二、正修', line: 20 },
    ], '');
    assert.equal(N[0].t, '修學次第', '沒有篇名就用那個標題');
    assert.deepEqual(N[0].k, [1, 3]);
    assert.equal(N[1].t, '一、緣起');
    assert.equal(N[1].d, 0);
    const two = MM.outlineNodes([{ level: 1, text: 'A', line: 1 }, { level: 2, text: 'a', line: 2 }, { level: 1, text: 'B', line: 3 }], 't');
    assert.deepEqual(two[0].k, [1, 3], '有兩個最高層標題就照原樣');
  });

  test('空標題略過；沒有行號的沿用前一個（保持遞增）', () => {
    const N = MM.outlineNodes([
      { level: 1, text: 'A', line: 10 },
      { level: 2, text: '  ', line: 12 },
      { level: 2, text: 'B', line: 0 },
      { level: 2, text: 'C', line: 30 },
      { level: 1, text: 'Z', line: 40 },
    ], 't');
    assert.equal(N.length, 5);
    assert.deepEqual(N.map(n => n.l), [0, 10, 10, 30, 40]);
  });

  test('hereFromLine：所在標題（第一個標題之前回 0）', () => {
    const N = MM.outlineNodes([
      { level: 1, text: 'A', line: 10 },
      { level: 2, text: 'B', line: 20 },
      { level: 2, text: 'C', line: 30 },
      { level: 1, text: 'Z', line: 40 },
    ], 't');
    assert.equal(MM.hereFromLine(N, 5), 0);
    assert.equal(MM.hereFromLine(N, 10), 1);
    assert.equal(MM.hereFromLine(N, 29), 2);
    assert.equal(MM.hereFromLine(N, 39), 3);
    assert.equal(MM.hereFromLine(N, 9999), 4);
  });

  test('大綱節點可直接用在版面、讀過統計（與科判共用）', () => {
    const N = MM.outlineNodes([
      { level: 1, text: 'A', line: 1 }, { level: 2, text: 'A1', line: 2 }, { level: 2, text: 'A2', line: 3 },
      { level: 1, text: 'B', line: 4 },
    ], 't');
    const all = id => N[id].k.length > 0;
    const ids = MM.visibleIds(N, 0, all).ids;
    const L = MM.layout(N, 0, ids, () => ({ w: 50, h: 20 }), all, {});
    assert.equal(L.pos.size, 5);
    assert.deepEqual(MM.speakRange(N, 1), { id: 1, f: 0, line: 1, stopLine: 4 }, '朗讀 A：讀到 B 之前');
    assert.deepEqual(MM.speakRange(N, 3), { id: 3, f: 0, line: 3, stopLine: 4 });
    assert.deepEqual(MM.speakRange(N, 4), { id: 4, f: 0, line: 4, stopLine: 0 });
    assert.equal(MM.speakNodeAt(N, 0, 2), 2);
  });
});

describe('分享：大綱 O／mm=2 與科判 M／mm=1 分開', () => {
  test('mindmapShareUrl 依來源加不同結尾', () => {
    assert.equal(MM.mindmapShareUrl('https://x.org/F0cc8f84595a4c9L12', 'outline'), 'https://x.org/F0cc8f84595a4c9L12O');
    assert.equal(MM.mindmapShareUrl('https://x.org/F0cc8f84595a4c9L12', 'kepan'), 'https://x.org/F0cc8f84595a4c9L12M');
    assert.equal(MM.mindmapShareUrl('https://x.org/F0cc8f84595a4c9L12'), 'https://x.org/F0cc8f84595a4c9L12M', '沒指定＝科判（舊行為）');
    assert.equal(MM.mindmapShareUrl('https://x.org/?file=a.md&line=3', 'outline'), 'https://x.org/?file=a.md&line=3&mm=2');
  });

  test('parsePath 認得 O，不會當成 M', () => {
    assert.deepEqual(shareLink.parsePath('/F0cc8f84595a4c9L738O'), { code: '0cc8f84595a4c9', line: 738, outlineMap: true });
    assert.deepEqual(shareLink.parsePath('/F0cc8f84595a4c9o'), { code: '0cc8f84595a4c9', line: null, outlineMap: true });
    assert.deepEqual(shareLink.parsePath('/F0cc8f84595a4c9L738M'), { code: '0cc8f84595a4c9', line: 738, mindmap: true });
    assert.equal(shareLink.parsePath('/F0cc8f84595a4c9L738MO'), null);
  });
});

describe('接線（靜態檢查）', () => {
  test('大綱分頁有心智圖鈕（data-mm-open data-mm-src="outline"，預設隱藏）', () => {
    const html = read('index.html');
    assert.match(html, /id="tocMindmapBtn"[^>]*data-mm-open data-mm-src="outline"[^>]*hidden/);
    assert.match(read('style.css'), /\.toc-mm-btn\[hidden\] \{ display: none; \}/, 'panel-action-btn 是 flex，hidden 要另外蓋掉');
  });

  test('app.js 提供 mdwOutline、發出 mdw:outline-ready／mdw:outline-here', () => {
    const src = require('./helpers/frontend-src').readFrontendSrc();
    assert.match(src, /window\.mdwOutline = \(\) =>/);
    assert.match(src, /new CustomEvent\('mdw:outline-ready'\)/);
    assert.match(src, /new CustomEvent\('mdw:outline-here', \{ detail: \{ file: state\.currentFile, line \} \}\)/);
    assert.match(src, /v\._outlineItems = null;/, '段落索引更新時清掉大綱快取');
  });

  test('kepan-mindmap.js：讀過標記已移除並清掉舊資料、mm=2 開大綱、M 鍵在沒有科判時開大綱', () => {
    const src = read('kepan-mindmap.js');
    assert.match(src, /localStorage\.removeItem\('mdw-kepan-read-v1'\); localStorage\.removeItem\('mdw-outline-read-v1'\)/);
    assert.doesNotMatch(src, /mmMark|readKey|leafCounts|標為已讀/);
    assert.match(src, /mm=2\\b/);
    assert.match(src, /addEventListener\('mdw:outline-ready', \(\) => \{ openFromUrl\('outline'\);/);
    assert.match(src, /if \(!pickSource\(''\)\) return;/);
    assert.match(src, /outline: \{ title: '大綱心智圖'/);
  });

  test('朗讀接線：app.js 提供 mdwTts 與 mdw:tts-state，心智圖有朗讀此科與暫停／停止，統計認得 mindmap', () => {
    const app = require('./helpers/frontend-src').readFrontendSrc(), mm = read('kepan-mindmap.js');
    assert.match(app, /window\.mdwTts = \{/);
    assert.match(app, /new CustomEvent\('mdw:tts-state', \{ detail: d \}\)/);
    assert.match(app, /ttsUnlock\(\); \/\/ 要在點擊當下解鎖音訊/);
    assert.match(mm, /id="mmSpeak"/);
    assert.match(mm, /id="mmTtsPlay"/);
    assert.match(mm, /addEventListener\('mdw:tts-state'/);
    assert.match(read('lib/tts.js'), /'tap', 'mindmap'\]/);
  });
});

describe('/F…O 與一般標題的第一段（端對端）', () => {
  let server, terminateWorkerPools, resetTreeWatcher, resetDictWatcher, resetConfigWatcher;
  let baseUrl = '';
  function request(pathname, query) {
    const url = new URL(pathname, baseUrl);
    for (const [k, v] of Object.entries(query || {})) url.searchParams.set(k, v);
    return new Promise((resolve, reject) => {
      const req = http.request(url, { agent: false, headers: { Connection: 'close' } }, (res) => {
        let body = '';
        res.on('data', (c) => { body += c; });
        res.on('end', () => resolve({ statusCode: res.statusCode, headers: res.headers, body }));
      });
      req.on('error', reject);
      req.end();
    });
  }

  before(async () => {
    fs.mkdirSync(path.join(tmpVault, '文集'), { recursive: true });
    fs.writeFileSync(path.join(tmpVault, '文集', '文章.md'),
      '# 緒論\n\n## 一、緣起\n\n這是緣起的第一段。\n第二行。\n\n第二段不取。\n\n## 二、宗旨\n\n## 三、結語\n> 引言一句\n');
    ({ server, terminateWorkerPools, resetTreeWatcher, resetDictWatcher, resetConfigWatcher } = require('../server.js'));
    await new Promise((resolve) => server.listen(0, '127.0.0.1', () => {
      baseUrl = `http://127.0.0.1:${server.address().port}`;
      resolve();
    }));
  });

  after(async () => {
    if (typeof resetTreeWatcher === 'function') resetTreeWatcher();
    if (typeof resetDictWatcher === 'function') resetDictWatcher();
    if (typeof resetConfigWatcher === 'function') resetConfigWatcher();
    if (typeof terminateWorkerPools === 'function') await terminateWorkerPools();
    if (typeof server.closeAllConnections === 'function') server.closeAllConnections();
    await new Promise((resolve) => server.close(resolve));
    try { fs.rmSync(tmpRoot, { recursive: true, force: true }); } catch (_) {}
  });

  test('/api/kepan/sutra 對一般 # 標題取標題下第一段', async () => {
    const r = await request('/api/kepan/sutra', { path: '文集/文章.md', lines: '3,10,12' });
    assert.equal(r.statusCode, 200);
    const { texts } = JSON.parse(r.body);
    assert.equal(texts[3], '這是緣起的第一段。\n第二行。');
    assert.equal(texts[10], '', '標題下直接接標題：沒有內文');
    assert.equal(texts[12], '引言一句');
  });

  test('/F碼L行O 轉到帶 mm=2 的網址', async () => {
    const code = shareLink.pathCode('文集/文章.md');
    const a = await request(`/F${code}L3O`);
    assert.equal(a.statusCode, 302);
    assert.match(a.headers.location, /line=3&mm=2$/);
    const b = await request(`/F${code}L3M`);
    assert.match(b.headers.location, /line=3&mm=1$/);
  });
});
