/**
 * 科判整頁心智圖（kepan-mindmap.js）：
 *   - lib/kepan.js sutraAt：末端科經文的抽取規則（引言、粗體、第一段、遇標題停）
 *   - /api/kepan/sutra：端對端（行號檢查、路徑檢查、抽取結果）
 *   - 短連結結尾 M：/F碼L行M 轉到 ?file=…&line=…&mm=1
 *   - kepan-mindmap.js 純函式：展開規則、可見科、版面（橫排／直排）、讀過統計、大樹初始範圍、分享網址
 *   - index.html／kepan-sidebar.js／app.js／sw.js／Dockerfile／style.css 接線（靜態檢查）
 *
 * 必須在 require('../server.js') 之前設定環境變數。
 */
const { test, describe, before, after } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const http = require('http');

const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'mdweb-mindmap-'));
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
const K = require('../lib/kepan.js');
const UI = require('../kepan-sidebar.js');
const MM = require('../kepan-mindmap.js');
const shareLink = require('../lib/share-link.js');
const read = f => fs.readFileSync(path.join(ROOT, f), 'utf8');

describe('lib/kepan.js sutraAt：末端科經文', () => {
  const at = (src, n) => K.sutraAt(src.split('\n'), n);

  test('沒有引言、粗體：取標題下第一段，空行跳過、段落結束就停（保留原文換行）', () => {
    const s = '## 甲一、序分\n\n如是我聞，一時佛住王舍城\n耆闍崛山中。\n\n這是講解，不該取。';
    assert.equal(at(s, 1), '如是我聞，一時佛住王舍城\n耆闍崛山中。');
  });

  test('有 > 引言：只取引言', () => {
    const s = '### 丙一、標宗\n> 爾時世尊\n> 從三昧安詳而起\n\n講解';
    assert.equal(at(s, 1), '爾時世尊\n從三昧安詳而起');
  });

  test('有粗體：取連續的粗體行，去掉 **', () => {
    const s = '### 丙二、釋\n**諸法實相，**\n**唯佛與佛乃能究盡。**\n講解一般文字';
    assert.equal(at(s, 1), '諸法實相，\n唯佛與佛乃能究盡。');
  });

  test('標題下直接接標題（不是末端科的經文）回空字串', () => {
    assert.equal(at('## 乙一、總\n### 丙一、別\n經文', 1), '');
    assert.equal(at('## 乙一、總\n\n丙一、別\n經文', 1), '', '純文字干支科判行也算標題');
  });

  test('連結留字、註腳與 HTML 拿掉', () => {
    const s = '### 丁一、引\n見[法華經](a.md)<sup>1</sup>所說[^3]。';
    assert.equal(at(s, 1), '見法華經所說。');
  });

  test('太長就截斷加 …', () => {
    const s = '### 丁一、長\n' + '字'.repeat(K.SUTRA_MAX + 50);
    const t = at(s, 1);
    assert.equal(t.length, K.SUTRA_MAX + 1);
    assert.ok(t.endsWith('…'));
  });

  test('行號超出檔尾不丟錯', () => {
    assert.equal(at('## 甲一、只有標題', 1), '');
    assert.equal(at('## 甲一、只有標題', 9), '');
  });
});

describe('短連結結尾 M（打開心智圖）', () => {
  test('parsePath 認得 M；沒有 M 時不多帶欄位', () => {
    assert.deepEqual(shareLink.parsePath('/F0cc8f84595a4c9L738M'), { code: '0cc8f84595a4c9', line: 738, mindmap: true });
    assert.deepEqual(shareLink.parsePath('/F0cc8f84595a4c9m'), { code: '0cc8f84595a4c9', line: null, mindmap: true });
    assert.deepEqual(shareLink.parsePath('/F0cc8f84595a4c9L738'), { code: '0cc8f84595a4c9', line: 738 });
    assert.equal(shareLink.parsePath('/F0cc8f84595a4c9L738MM'), null);
  });

  test('mindmapShareUrl：短連結加 M，長連結加 mm=1', () => {
    assert.equal(MM.mindmapShareUrl('https://x.org/F0cc8f84595a4c9L12'), 'https://x.org/F0cc8f84595a4c9L12M');
    assert.equal(MM.mindmapShareUrl('https://x.org/?file=a.md&line=3'), 'https://x.org/?file=a.md&line=3&mm=1');
    assert.equal(MM.mindmapShareUrl('https://x.org/?file=a.md'), 'https://x.org/?file=a.md&mm=1');
    assert.equal(MM.mindmapShareUrl(''), '');
  });
});

/** 小樹：甲一（乙一（丙一、丙二）、乙二（丙三（丁一））） */
function tree() {
  const payload = {
    title: '測試', files: ['T1', 'T2'],
    nodes: [
      [0, '甲一', '總', 0, 0, 5],
      [1, '乙一', '序', 0, 0, 6],
      [2, '丙一', '甲', 0, 0, 7],
      [2, '丙二', '乙', 0, 0, 9],
      [1, '乙二', '正', 0, 1, 5],
      [5, '丙三', '丙', 0, 1, 6],
      [6, '丁一', '丁', 0, 1, 8],
    ],
  };
  return { payload, N: UI.expandNodes(payload) };
}
const st = (o) => Object.assign({ rootId: 0, levels: 3, open: new Set(), closed: new Set(), path: new Set(), hitPath: new Set() }, o);

describe('kepan-mindmap.js 純函式', () => {
  test('isOpen：預設層數、手動收起優先、閱讀路徑與搜尋結果的上層一定展開', () => {
    const { N } = tree();
    assert.equal(MM.isOpen(N, 0, st({ levels: 1 })), true, '虛擬根算第 0 層');
    assert.equal(MM.isOpen(N, 1, st({ levels: 1 })), false);
    assert.equal(MM.isOpen(N, 1, st({ levels: 2 })), true);
    assert.equal(MM.isOpen(N, 1, st({ levels: 3, closed: new Set([1]) })), false);
    assert.equal(MM.isOpen(N, 6, st({ levels: 1, path: new Set([6]) })), true);
    assert.equal(MM.isOpen(N, 6, st({ levels: 1, hitPath: new Set([6]) })), true);
    assert.equal(MM.isOpen(N, 3, st({ levels: 9 })), false, '末端科沒有可展開的');
    // 聚焦某科時層數從那一科算
    assert.equal(MM.isOpen(N, 6, st({ rootId: 5, levels: 2 })), true);
    assert.equal(MM.isOpen(N, 6, st({ rootId: 5, levels: 1 })), false);
  });

  test('visibleIds：依閱讀順序、超過上限就截斷', () => {
    const { N } = tree();
    const all = id => N[id].k.length > 0;
    assert.deepEqual(MM.visibleIds(N, 0, all).ids, [0, 1, 2, 3, 4, 5, 6, 7]);
    const r = MM.visibleIds(N, 0, all, 3);
    assert.equal(r.truncated, true);
    assert.equal(r.ids.length, 3);
    assert.deepEqual(MM.visibleIds(N, 5, all).ids, [5, 6, 7]);
  });

  test('layout 橫排：往右一層一欄、同層由上往下、父科在子科群中間、不重疊', () => {
    const { N } = tree();
    const all = id => N[id].k.length > 0;
    const ids = MM.visibleIds(N, 0, all).ids;
    const size = () => ({ w: 100, h: 20 });
    const L = MM.layout(N, 0, ids, size, all, { gapA: 50, gapB: 10 });
    assert.equal(L.pos.get(1).x, 150);
    assert.equal(L.pos.get(2).x, 300);
    assert.ok(L.pos.get(3).y < L.pos.get(4).y);
    const mid = (L.pos.get(3).y + L.pos.get(4).y) / 2;
    assert.equal(L.pos.get(2).y, mid);
    const leaves = [3, 4, 7].map(i => L.pos.get(i).y).sort((a, b) => a - b);
    for (let i = 1; i < leaves.length; i++) assert.ok(leaves[i] - leaves[i - 1] >= 30);
    assert.equal(L.w, 4 * 100 + 4 * 50 + 100);
  });

  test('layout 直排：往下一層一列、同層第一科在最右', () => {
    const { N } = tree();
    const all = id => N[id].k.length > 0;
    const ids = MM.visibleIds(N, 0, all).ids;
    const size = () => ({ w: 30, h: 100 });
    const L = MM.layout(N, 0, ids, size, all, { vert: true, gapA: 40, gapB: 10 });
    assert.equal(L.pos.get(1).y, 140);
    assert.ok(L.pos.get(3).x > L.pos.get(4).x, '丙一在丙二右邊');
    assert.ok(L.pos.get(2).x > L.pos.get(5).x, '乙一在乙二右邊');
    for (const p of L.pos.values()) { assert.ok(p.x >= 0 && p.x <= L.w); assert.ok(p.y >= 0 && p.y <= L.h); }
  });

  test('layout 四十層深的鏈不會爆堆疊', () => {
    const nodes = [];
    for (let i = 0; i < 5000; i++) nodes.push([i, '甲' + i, 'x', 0, 0, i + 5]);
    const N = UI.expandNodes({ title: 'deep', files: ['a'], nodes });
    const all = id => N[id].k.length > 0;
    const ids = MM.visibleIds(N, 0, all, 1e9).ids;
    const L = MM.layout(N, 0, ids, () => ({ w: 10, h: 10 }), all, {});
    assert.equal(L.pos.size, 5001);
  });

  test('descCount；speakRange：朗讀這一科到下一科之前（下一科在別檔就讀到本篇結尾）', () => {
    const { N } = tree();
    assert.deepEqual([...MM.descCount(N)].slice(0, 3), [7, 6, 2]);
    assert.deepEqual(MM.speakRange(N, 3), { id: 3, f: 0, line: 7, stopLine: 9 });
    assert.deepEqual(MM.speakRange(N, 2), { id: 2, f: 0, line: 6, stopLine: 0 }, '乙一之後的乙二在 T2');
    assert.deepEqual(MM.speakRange(N, 6), { id: 6, f: 1, line: 6, stopLine: 0 }, '最後一枝');
    assert.equal(MM.speakRange(N, 0), null, '虛擬根不朗讀');
    // 沒有行號的科：從第一個有行號的子科開始
    const M2 = UI.expandNodes({ title: 't', files: ['a'], nodes: [[0, '甲一', 'x', 0, 0, 0], [1, '乙一', 'y', 0, 0, 3], [1, '乙二', 'z', 0, 0, 8], [0, '甲二', 'w', 0, 0, 12]] });
    assert.deepEqual(MM.speakRange(M2, 1), { id: 2, f: 0, line: 3, stopLine: 12 });
  });

  test('speakNodeAt：朗讀到第幾行時所在的科（同一檔、行號不大於該行的最後一科）', () => {
    const { N } = tree();
    assert.equal(MM.speakNodeAt(N, 0, 8), 3);
    assert.equal(MM.speakNodeAt(N, 0, 9), 4);
    assert.equal(MM.speakNodeAt(N, 0, 400), 4);
    assert.equal(MM.speakNodeAt(N, 1, 7), 6);
    assert.equal(MM.speakNodeAt(N, 1, 5), 5);
    assert.equal(MM.speakNodeAt(N, 0, 4), 0, '第一科之前');
    assert.equal(MM.speakNodeAt(N, 3, 4), 0, '別的檔');
  });

  test('initialRoot：小樹看全部；大樹只看目前所在那一段', () => {
    const { N } = tree();
    assert.equal(MM.initialRoot(N, 7, 2), 0);
    const nodes = [[0, '甲一', 'a', 0, 0, 1]];
    for (let i = 0; i < MM.BIG_TREE + 5; i++) nodes.push([1, '乙' + i, 'b', 0, 0, i + 2]);
    nodes.push([2, '丙一', 'c', 0, 0, 99999]);
    const B = UI.expandNodes({ title: 'big', files: ['a'], nodes });
    const last = B.length - 1;
    assert.equal(MM.initialRoot(B, last, 1), 2, 'scopeDepth 1：乙層那一科');
    assert.equal(MM.initialRoot(B, last, 0), 1);
    assert.equal(MM.initialRoot(B, 0, 1), 0, '還沒進入任何一科就看全部');
  });
});

describe('縮放 ＋／−', () => {
  test('zoomStep：每次 ×1.25／÷1.25，跨過 100% 停在 100%，不超出上下限', () => {
    assert.equal(MM.zoomStep(1, 1), 1.25);
    assert.equal(MM.zoomStep(1, -1), 0.8);
    assert.equal(MM.zoomStep(0.9, 1), 1, '0.9 放大一次先停在 100%');
    assert.equal(MM.zoomStep(1.1, -1), 1, '1.1 縮小一次先停在 100%');
    assert.equal(MM.zoomStep(MM.ZOOM_MAX, 1), MM.ZOOM_MAX);
    assert.equal(MM.zoomStep(MM.ZOOM_MIN, -1), MM.ZOOM_MIN);
    assert.equal(MM.zoomStep(2.4, 1), MM.ZOOM_MAX);
    assert.equal(MM.zoomStep(0.22, -1), MM.ZOOM_MIN);
    assert.equal(MM.zoomStep(NaN, 1), 1.25, '壞值當 100%');
    let z = 1;
    for (let i = 0; i < 20; i++) z = MM.zoomStep(z, -1);
    assert.equal(z, MM.ZOOM_MIN, '一直縮小停在下限');
    for (let i = 0; i < 20; i++) z = MM.zoomStep(z, 1);
    assert.equal(z, MM.ZOOM_MAX, '一直放大停在上限');
  });

  test('畫面上有 ＋／比例／− 鈕（無障礙名稱）、鍵盤 + − 0、按鈕不觸發拖曳；列印隱藏', () => {
    const src = read('kepan-mindmap.js');
    assert.match(src, /class="mm-grp mm-zoom" id="mmZoom" role="group" aria-label="縮放"/);
    assert.match(src, /id="mmZoomIn" aria-label="放大"/);
    assert.match(src, /id="mmZoomOut" aria-label="縮小"/);
    assert.match(src, /id="mmZoomPct" aria-label="縮放比例，按一下回到 100%"/);
    assert.match(src, /e\.key === '\+' \|\| e\.key === '='\) \{ e\.preventDefault\(\); zoomBy\(1\)/);
    assert.match(src, /e\.key === '-' \|\| e\.key === '_'\) \{ e\.preventDefault\(\); zoomBy\(-1\)/);
    assert.equal((src.match(/\.mm-node, \.mm-tog, \.mm-act, \.mm-mini, \.mm-zoom/g) || []).length, 2, '按 ＋／− 不算拖曳、不取消選取');
    const css = read('style.css');
    assert.match(css, /\.mm-bar, \.mm-crumb, \.mm-act, \.mm-mini, \.mm-zoom, \.mm-hint, \.mm-toast, \.mm-intro \{ display: none !important; \}/);
    assert.match(css, /@media \(pointer: coarse\) \{[^}]*\}\s*\.mm-zoom \.mm-btn \{ width: 44px; min-width: 44px; \}/);
  });

  test('直排預設開啟：沒記過偏好就直排，只有按成橫排才記 hz', () => {
    const src = read('kepan-mindmap.js');
    assert.match(src, /vert: true, sutra: true/);
    assert.match(src, /M\.vert = p\.hz !== true;/);
    assert.match(src, /if \(M\.vert\) delete p\.hz; else p\.hz = true;/);
  });
});

describe('接線（靜態檢查）', () => {
  test('index.html 載入 kepan-mindmap.js（帶版本指紋、在 app.js 之前），側欄有心智圖鈕', () => {
    const html = read('index.html');
    const a = html.indexOf('kepan-sidebar.js?v=__APP_VERSION__');
    const b = html.indexOf('<script type="text/lazy" src="kepan-mindmap.js?v=__APP_VERSION__"></script>');
    const c = html.indexOf('<script src="app.js');
    assert.ok(a > 0 && b > a && c > b);
    assert.match(html, /id="kepanMindmapBtn"[^>]*data-mm-open/);
  });

  test('kepan-sidebar.js 匯出 goTo、發出 mdw:kepan-here／mdw:kepan-ready、地標列有心智圖鈕', () => {
    const src = read('kepan-sidebar.js');
    assert.match(src, /onChunkMounted, goTo, spanText, _state: S/);
    assert.match(src, /new CustomEvent\('mdw:kepan-here'/);
    assert.match(src, /new CustomEvent\('mdw:kepan-ready'\)/);
    assert.match(src, /class="kepan-mm-btn" data-mm-open/);
  });

  test('app.js 提供 mdwShareFileUrl；sw.js、Dockerfile 帶上新檔', () => {
    assert.match(read('app.js'), /window\.mdwShareFileUrl = \(filePath, line\) => shareFileUrl\(/);
    assert.match(read('sw.js'), /'\/kepan-mindmap\.js',/);
    assert.match(read('Dockerfile'), /kepan-sidebar\.js kepan-mindmap\.js /);
  });

  test('style.css：觸控 44px、減少動態、文字不小於 12px', () => {
    const css = read('style.css');
    const start = css.indexOf('/* ── 科判整頁心智圖');
    assert.ok(start > 0);
    const sec = css.slice(start);
    assert.match(sec, /@media \(pointer: coarse\) \{\s*\.mm-btn, \.mm-search, \.mm-crumb button \{ min-height: 44px; min-width: 44px; \}/);
    assert.match(sec, /\.mm-tog::after \{ content: ''; position: absolute; inset: -10px; \}/, '24px 展開鈕往外擴到 44px');
    assert.match(sec, /\.mm-fold::after \{ content: ''; position: absolute; inset: -10px; \}/);
    assert.match(sec, /@media \(prefers-reduced-motion: reduce\)/);
    for (const m of sec.matchAll(/font(?:-size)?:[^;]*?(\d+)px/g)) assert.ok(+m[1] >= 12, `字太小：${m[0]}`);
  });
});

/** 產生一個有 n 篇講記、每篇 m 個末端科的科判資料夾；末端科下面是經文 */
function writeSeries(dir, n, m) {
  fs.mkdirSync(dir, { recursive: true });
  const CN = ['', '一', '二', '三', '四', '五', '六', '七', '八', '九', '十'];
  for (let i = 1; i <= n; i++) {
    const lines = [];
    if (i === 1) lines.push('## 甲一、總科（分' + CN[n] + '科）');
    lines.push(`## 乙${CN[i]}、第${i}篇（分${CN[m]}科）`);
    for (let j = 1; j <= m; j++) lines.push(`### 丙${CN[j]}、第${i}之${j}`, `> 第${i}篇第${j}科的經文`, '', '講解。', '');
    fs.writeFileSync(path.join(dir, `講記T${i}.md`), '---\ntitle: "測試"\n---\n' + lines.join('\n') + '\n');
  }
}

describe('/api/kepan/sutra 與 /F…M 端對端', () => {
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
    writeSeries(path.join(tmpVault, '論', '講記'), 5, 8);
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

  test('用 /api/kepan 的行號取回末端科經文', async () => {
    const k = JSON.parse((await request('/api/kepan', { path: '論/講記/講記T2.md' })).body).kepan;
    assert.ok(k, '應是科判系列');
    const N = UI.expandNodes(k);
    const fi = k.files.indexOf('講記T2');
    const leaves = N.filter(n => n.f === fi && !n.k.length);
    assert.equal(leaves.length, 8);
    const r = await request('/api/kepan/sutra', { path: '論/講記/講記T2.md', lines: leaves.map(n => n.l).join(',') });
    assert.equal(r.statusCode, 200);
    const { texts } = JSON.parse(r.body);
    leaves.forEach((n, j) => assert.equal(texts[n.l], `第2篇第${j + 1}科的經文`));
    const parent = N.find(n => n.f === fi && n.k.length && n.m === '乙二');
    const r2 = JSON.parse((await request('/api/kepan/sutra', { path: '論/講記/講記T2.md', lines: String(parent.l) })).body);
    assert.equal(r2.texts[parent.l], '', '有子科的科下面直接是標題：沒有經文');
  });

  test('行號不合法或太多回 400；檔案不存在 404；逃出根目錄 404/403', async () => {
    assert.equal((await request('/api/kepan/sutra', { path: '論/講記/講記T2.md', lines: 'abc' })).statusCode, 400);
    assert.equal((await request('/api/kepan/sutra', { path: '論/講記/講記T2.md' })).statusCode, 400);
    const many = Array.from({ length: 301 }, (_, i) => i + 1).join(',');
    assert.equal((await request('/api/kepan/sutra', { path: '論/講記/講記T2.md', lines: many })).statusCode, 400);
    assert.equal((await request('/api/kepan/sutra', { path: '論/講記/沒有.md', lines: '5' })).statusCode, 404);
    const esc = await request('/api/kepan/sutra', { path: '../config.json', lines: '1' });
    assert.ok([403, 404].includes(esc.statusCode));
  });

  test('/F碼L行M 轉到帶 mm=1 的網址；沒有 M 的不帶', async () => {
    const code = shareLink.pathCode('論/講記/講記T2.md');
    const a = await request(`/F${code}L9M`);
    assert.equal(a.statusCode, 302);
    assert.match(a.headers.location, /line=9&mm=1$/);
    const b = await request(`/F${code}L9`);
    assert.equal(b.statusCode, 302);
    assert.doesNotMatch(b.headers.location, /mm=1/);
  });
});
