/**
 * 三個慢路由的快取（/api/listen/catalog、/api/suggest-list、/api/tree）：
 *   1. sendJSONCached：ETag、If-None-Match → 304、gzip 結果重用
 *   2. 聽經目錄：檔案簽章沒變就沿用解析結果，不再 loadDoc（重新斷句）；簽章變了才重讀
 *   3. 斷句快取上限只會調大，至少放得下整個目錄
 *   4. 熱門閱讀改用 analyticsStore.daily，不再逐行重讀原始 log；同一時間只重算一次
 */
const { test, describe } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const zlib = require('zlib');

const Seg = require('../tts-segment.js');
const { config } = require('../lib/config.js');
const lc = require('../lib/listen-catalog.js');
const { sendJSONCached } = require('../lib/static-cache.js');

const ROOT = path.resolve(__dirname, '..');

function fakeRes() {
  const r = { headers: {}, getHeader(k) { return this.headers[k.toLowerCase()]; }, setHeader(k, v) { this.headers[k.toLowerCase()] = v; } };
  r.done = new Promise((resolve) => {
    r.writeHead = (code, h) => { r.code = code; r.head = h; };
    r.end = (b) => { r.body = b; resolve(r); };
  });
  return r;
}

describe('sendJSONCached', () => {
  test('附 ETag 與 no-cache；If-None-Match 相同時回 304、不送內容', async () => {
    const data = { items: Array.from({ length: 200 }, (_, i) => ({ i, name: '經名' + i })) };
    const a = fakeRes();
    sendJSONCached({ headers: {} }, a, data);
    await a.done;
    assert.equal(a.code, 200);
    assert.ok(a.head.ETag);
    assert.equal(a.head['Cache-Control'], 'no-cache');
    assert.deepEqual(JSON.parse(a.body), data);

    const b = fakeRes();
    sendJSONCached({ headers: { 'if-none-match': a.head.ETag } }, b, data);
    await b.done;
    assert.equal(b.code, 304);
    assert.equal(b.body, undefined);

    // 內容相同的另一個物件：ETag 相同
    const c = fakeRes();
    sendJSONCached({ headers: { 'if-none-match': 'W/' + a.head.ETag } }, c, JSON.parse(JSON.stringify(data)));
    await c.done;
    assert.equal(c.code, 304);
  });

  test('gzip 結果依 ETag 重用', async () => {
    const data = { tree: Array.from({ length: 300 }, (_, i) => ({ name: 'n' + i, path: 'p/' + i })) };
    const a = fakeRes();
    sendJSONCached({ headers: { 'accept-encoding': 'gzip' } }, a, data);
    await a.done;
    assert.equal(a.head['Content-Encoding'], 'gzip');
    assert.deepEqual(JSON.parse(zlib.gunzipSync(a.body)), data);
    const b = fakeRes();
    sendJSONCached({ headers: { 'accept-encoding': 'gzip' } }, b, data);
    await b.done;
    assert.equal(b.body, a.body, '同一份資料不再重新壓縮');
  });
});

describe('聽經目錄：檔案沒變就不重新斷句', () => {
  const text = ['', '妙法蓮華經', '', '姚秦三藏法師鳩摩羅什譯', '', '## 序品第一', '', '如是我聞，一時佛住王舍城。', '', '## 方便品第二', '', '爾時世尊從三昧安詳而起。', ''].join('\n');

  test('簽章相同時只 stat、不 loadDoc；簽章改變才重讀', async () => {
    let loads = 0; let sig = 's1'; let cap = 0;
    const entry = () => { const d = Seg.segmentDoc(text, {}); return { relPath: 'k/a.md', sig, units: d.units, title: 'a' }; };
    lc.init({
      loadDoc: async () => { loads++; return entry(); },
      docSignature: async (p) => (p === 'k/a.md' ? { relPath: 'k/a.md', sig } : null),
      ensureDocCacheCapacity: (n) => { cap = n; }
    });
    lc._internals.resolvedCache.clear();
    config.settings.listenCatalog = lc.sanitizeCatalog({
      categories: [{ id: 'f', name: '法華' }],
      items: [{ id: 'a', name: '妙法蓮華經', path: 'k/a.md', cat: 'f' }, { id: 'x', name: '不存在', path: 'k/none.md', cat: 'f' }]
    });
    const d1 = await lc.publicCatalog();
    assert.deepEqual(d1.items.map(i => i.id), ['a']);
    assert.equal(loads, 1);
    assert.ok(cap >= 2 + 12, '斷句快取上限至少是目錄部數＋12');
    const d2 = await lc.publicCatalog();
    await lc.publicCatalog();
    assert.equal(loads, 1, '檔案沒變不必重新斷句');
    assert.deepEqual(d2, d1);
    sig = 's2';
    await lc.publicCatalog();
    assert.equal(loads, 2, '檔案（或字典版本）變了要重讀');
    lc.init({ docSignature: null, ensureDocCacheCapacity: null });
  });

  test('/api/listen/catalog 帶 ETag，第二次回 304', async () => {
    lc.init({ loadDoc: async () => null, docSignature: null });
    config.settings.listenCatalog = lc.sanitizeCatalog({ categories: [{ id: 'f', name: '法華' }], items: [] });
    const a = fakeRes();
    await lc.handle({ method: 'GET', headers: {} }, a, '/api/listen/catalog', {});
    await a.done;
    assert.equal(a.code, 200);
    const b = fakeRes();
    await lc.handle({ method: 'GET', headers: { 'if-none-match': a.head.ETag } }, b, '/api/listen/catalog', {});
    await b.done;
    assert.equal(b.code, 304);
  });
});

describe('原始碼契約', () => {
  const server = fs.readFileSync(path.join(ROOT, 'server.js'), 'utf8');
  const tts = fs.readFileSync(path.join(ROOT, 'lib/tts.js'), 'utf8');

  test('熱門閱讀不再逐行讀 access log，且同一時間只重算一次', () => {
    const body = server.slice(server.indexOf('async function computeHotList'), server.indexOf('// ── §18 Daily Words'));
    assert.ok(body.includes('store.daily'));
    assert.ok(!/createReadStream|readline|readdir/.test(body), '不可再掃描原始 log');
    assert.match(server, /if \(hotListPending && hotListPendingKey === cacheKey\) return hotListPending;/);
  });

  test('目錄樹重掃只跑一次，回應走 sendJSONCached', () => {
    const body = server.slice(server.indexOf('async function handleTree'), server.indexOf('// ── §7 SEO'));
    assert.ok(body.includes('scanTreeOnce()'));
    assert.ok(body.includes('sendJSONCached(req, res, shape(cachedTree))'), '精簡版與完整版都走 sendJSONCached');
  });

  test('斷句快取預設上限大於預設聽經目錄的部數', () => {
    const m = /let DOC_CACHE_MAX = (\d+);/.exec(tts);
    const files = new Set(lc._internals.defaultCatalog().items.map(i => i.path)).size;
    assert.ok(Number(m[1]) > files, `DOC_CACHE_MAX ${m[1]} 要大於 ${files}`);
  });
});
