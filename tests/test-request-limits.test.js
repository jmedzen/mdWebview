/**
 * 請求的大小與次數上限、公開設定白名單（2026-12-22）。
 *   - /api/media：路徑長度、往上找的層數（lib/media-lookup.js）
 *   - 選句找全文：分段執行、次數上限（lib/share-quotes.js）
 *   - 資料夾清單只整理一次（lib/folder-api.js）
 *   - 頁內搜尋、辭典全文搜尋的字數與詞數上限（lib/search-guard.js）
 *   - 首頁設定白名單（lib/public-settings.js）、回饋的頁面路徑、經文資料夾的備用位置
 */
const { test, describe, before, after } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const http = require('http');

const TMP = fs.mkdtempSync(path.join(os.tmpdir(), 'mdw-limits-'));
const VAULT = path.join(TMP, 'md');
const DICTS = path.join(TMP, 'dicts');
fs.mkdirSync(path.join(VAULT, '經', '論'), { recursive: true });
fs.mkdirSync(path.join(VAULT, 'attachments'), { recursive: true });
fs.mkdirSync(DICTS, { recursive: true });
fs.writeFileSync(path.join(VAULT, '經', '論', '甲.md'), '# 甲\n\n如是我聞\n');
fs.writeFileSync(path.join(VAULT, '經', '乙.md'), '# 乙\n');
fs.writeFileSync(path.join(VAULT, 'attachments', 'pic.png'), 'png');
fs.writeFileSync(path.join(DICTS, '辭典.md'), '# 辭典\n\n## 空\n\n無自性。\n');
process.env.CONFIG_PATH = path.join(TMP, 'config.json');
process.env.MD_ROOT = VAULT;
process.env.DICTIONARY_PATH = DICTS;
process.env.DICTIONARY_ENABLED = 'true';

const media = require('../lib/media-lookup.js');
const quotes = require('../lib/share-quotes.js');
const guard = require('../lib/search-guard.js');
const { PUBLIC_SETTINGS, pickPublic } = require('../lib/public-settings.js');

describe('lib/media-lookup.js', () => {
  const list = (raw, doc) => Array.from(media.candidatePaths('/v', raw, doc));
  test('從文件的資料夾往上找到根目錄，近的先找', () => {
    const got = list('img/a.png', '經/論/甲.md');
    assert.equal(got[0], '/v/經/論/img/a.png');
    assert.equal(got[1], '/v/經/論/a.png');
    assert.ok(got.indexOf('/v/經/attachments/a.png') < got.indexOf('/v/img/a.png'));
    assert.equal(got[got.length - 1], '/v/media/a.png');
    assert.deepEqual(list('a.png', ''), ['/v/a.png', '/v/z-附件/a.png', '/v/attachments/a.png', '/v/media/a.png']);
  });
  test('層數有上限，根目錄一定會試；太長的路徑不找', () => {
    const got = list('a.png', 'd/'.repeat(300) + 'x.md');
    assert.equal(got.length, (media.MAX_LEVELS + 1) * 4);
    assert.ok(got.includes('/v/a.png'));
    assert.deepEqual(list('a.png', 'd/'.repeat(5000) + 'x.md'), []);
    assert.equal(media.tooLong('a.png', '經'.repeat(media.MAX_PATH_CHARS)), false);
    assert.equal(media.tooLong('a'.repeat(media.MAX_PATH_CHARS + 1), ''), true);
  });
  test('只認圖片與 PDF', () => {
    assert.equal(media.mimeOf('a.PNG'), 'image/png');
    for (const p of ['a.md', 'a', 'a.constructor', 'config.json']) assert.equal(media.mimeOf(p), '');
  });
});

describe('lib/share-quotes.js 找全文', () => {
  const filler = '如是我聞，一時佛在舍衛國祇樹給孤獨園，與大比丘眾千二百五十人俱。\n';
  const doc = filler.repeat(3000) + '凡所有相，\n皆是虛妄。\n' + filler.repeat(50);
  test('結果和 extractQuote 一樣，不管行號對不對', async () => {
    for (const line of [3001, 1, null, 99999]) {
      const a = quotes.extractQuote(doc, '凡所有相皆是虛妄', line);
      const b = await quotes.extractQuoteAsync(doc, '凡所有相皆是虛妄', line);
      assert.equal(a.ok, true);
      assert.deepEqual([b.ok, b.text, b.line], [true, a.text, a.line], `line ${line}`);
      assert.equal(!!b.scanned, line !== 3001);
    }
    assert.equal((await quotes.extractQuoteAsync(doc, '', 1)).code, 'EMPTY');
    assert.equal((await quotes.extractQuoteAsync(doc, '字'.repeat(500), 1)).code, 'TOO_LONG');
  });
  test('跨段的句子找得到', async () => {
    const parts = [];
    for (let i = 0; i < 4000; i++) parts.push(`第${i}句甲乙丙丁戊己庚辛壬癸`);
    const text = parts.join('\n');
    for (let i = 5; i < 4000; i += 37) {
      const got = await quotes.extractQuoteAsync(text, `第${i}句甲乙丙丁戊己庚辛壬癸第${i + 1}句`, null);
      assert.equal(got.line, i + 1, `sentence ${i}`);
      if (i > 700) i += 400;
    }
  });
  test('找不到時不佔住主執行緒', async () => {
    let ticks = 0;
    const timer = setInterval(() => { ticks++; }, 1);
    const got = await quotes.extractQuoteAsync(doc, '這一句原文裡沒有的文字啊', 1);
    clearInterval(timer);
    assert.deepEqual([got.ok, got.code, got.scanned], [false, 'NOT_IN_SOURCE', true]);
    assert.ok(ticks >= 3, `timer ran ${ticks} times`);
  });
  test('找全文有次數上限；行號附近就找到的會退還；過了時間重新計算', () => {
    const t = 1_000_000;
    for (let i = 0; i < 50; i++) quotes.chargeAttempt('reader-a', t)();
    for (let i = 0; i < quotes.SCAN_MAX; i++) assert.ok(quotes.chargeAttempt('reader-a', t + i));
    assert.equal(quotes.chargeAttempt('reader-a', t + 100), null);
    assert.ok(quotes.chargeAttempt('reader-b', t + 100), '別人不受影響');
    assert.ok(quotes.chargeAttempt('reader-a', t + 11 * 60 * 1000));
  });
});

describe('lib/folder-api.js 資料夾清單', () => {
  test('同一份經文清單只整理一次；不存在的資料夾不用翻清單', async () => {
    let reads = 0;
    const file = p => ({ get relPath() { reads++; return p; } });
    let files = [file('經/乙.md'), file('經/論/甲.md'), file('律/丙.md'), file('根.md')];
    const pages = [];
    const api = require('../lib/folder-api').create({
      Logger: { info() {}, warn() {}, error() {} }, SECURITY_HEADERS: {}, config: { settings: {} }, escapeHtmlString: String,
      getBaseUrl: () => 'https://x.test', isCrawlerRequest: () => true, isRealPathWithinRoot: async () => true,
      listMdFilesForQr: async () => files, resolveMdPath: () => null, sendJSON() {},
      sendIndexWithShareOg: (req, res, og, body) => { pages.push({ og, body }); }
    });
    const open = dir => api.handleDirShareLink({ method: 'GET' }, {}, { dir });
    await open('經');
    assert.match(pages[0].og.title, /共 2 部/);
    assert.match(pages[0].body, /論.*（1 部）/);
    const after1 = reads;
    await open('經');
    await open('沒有這個');
    assert.equal(reads, after1);
    assert.equal(pages[2].og, null);
    files = [file('經/新.md')];
    await open('經');
    assert.match(pages[3].og.title, /共 1 部/, '清單換新就重新整理');
  });
});

describe('公開設定白名單、站內路徑、備用資料夾', () => {
  test('沒列進白名單的設定不會送出去', () => {
    const got = pickPublic({ siteName: 'A', mdRoot: '/m', dictionaryPath: '/d', tts: { baseUrl: 'http://10.0.0.2' }, suggestList: {}, somethingNew: 1 });
    assert.deepEqual(got, { siteName: 'A' });
    for (const k of ['mdRoot', 'dictionaryPath', 'tts', 'suggestList', 'listenCatalog', 'sutraNames']) assert.ok(!PUBLIC_SETTINGS.includes(k), k);
  });
  test('回饋的頁面只收站內路徑', () => {
    const feedback = require('../lib/feedback.js');
    const { isSitePath } = require('../admin-feedback.js');
    for (const p of ['/\\other.example/x', '/\t/other.example', '//other.example', '\\\\other.example']) {
      const kept = feedback.cleanPage(p);
      assert.ok(kept === '' || new URL(kept, 'https://a.test').origin === 'https://a.test', p);
      assert.equal(isSitePath(p), false, p);
    }
    assert.equal(feedback.cleanPage('/?file=經/甲.md#L3'), '/?file=經/甲.md#L3');
    assert.equal(isSitePath('/?file=經/甲.md#L3'), true);
  });
  test('經文資料夾是空的時候，不拿設定資料夾頂替', () => {
    const src = fs.readFileSync(path.join(__dirname, '..', 'lib', 'config.js'), 'utf8');
    const m = src.match(/\[process\.env\.MD_ROOT, ([^\]]*)\]/);
    assert.ok(m && !/'\/data'/.test(m[1]));
  });
  test('朗讀的事件與回報用同一種來源鍵', () => {
    const src = fs.readFileSync(path.join(__dirname, '..', 'lib', 'tts.js'), 'utf8');
    for (const fn of ['eventAllowed', 'reportAllowed']) assert.match(src, new RegExp(`function ${fn}\\(req\\) \\{\\s*const ip = rateLimitKey\\(getClientIP\\(req\\)\\)`));
  });
});

describe('HTTP', () => {
  let srv;
  let base = '';
  const auth = require('../lib/auth.js');
  const get = p => {
    auth.apiRateLimits.clear();
    return new Promise((resolve, reject) => {
      http.get(new URL(p, base), { agent: false }, res => {
        let body = '';
        res.on('data', c => { body += c; });
        res.on('end', () => resolve({ status: res.statusCode, body, headers: res.headers }));
      }).on('error', reject);
    });
  };
  before(async () => {
    srv = require('../server.js');
    await new Promise(r => srv.server.listen(0, '127.0.0.1', r));
    base = `http://127.0.0.1:${srv.server.address().port}`;
  });
  after(async () => {
    await srv.terminateWorkerPools();
    srv.resetTreeWatcher();
    srv.resetDictWatcher();
    srv.resetConfigWatcher();
    srv.server.closeAllConnections();
    await new Promise(r => srv.server.close(r));
    fs.rmSync(TMP, { recursive: true, force: true });
  });

  test('/api/media：一般引用照常找得到，過長的路徑直接回 400', async () => {
    const doc = encodeURIComponent('經/論/甲.md');
    assert.equal((await get(`/api/media?path=pic.png&doc=${doc}`)).status, 200);
    assert.equal((await get(`/api/media?path=none.png&doc=${doc}`)).status, 404);
    assert.equal((await get(`/api/media?path=pic.md&doc=${doc}`)).status, 404);
    const t = Date.now();
    assert.equal((await get('/api/media?path=pic.png&doc=' + 'a/'.repeat(5000) + 'x.md')).status, 400);
    assert.ok(Date.now() - t < 1000);
  });
  test('首頁原始碼不含內部設定', async () => {
    const { config } = require('../lib/config.js');
    const old = config.settings.tts;
    config.settings.tts = { baseUrl: 'http://internal-host.test:8080', voiceDir: '/private/voices' };
    try {
      const r = await get('/');
      assert.equal(r.status, 200);
      assert.ok(r.body.includes('window.__APP_CONFIG__'));
      for (const s of ['internal-host.test', '/private/voices', JSON.stringify(VAULT)]) assert.ok(!r.body.includes(s), s);
    } finally { config.settings.tts = old; }
  });
  test('頁內搜尋與辭典搜尋：太長、詞太多回 400，一般查詢照常', async () => {
    const words = encodeURIComponent(Array.from({ length: guard.MAX_TERMS + 1 }, (_, i) => `詞${i}`).join(' '));
    const long = encodeURIComponent('長'.repeat(guard.MAX_QUERY_CHARS + 1));
    const file = encodeURIComponent('經/論/甲.md');
    for (const q of [words, long]) {
      for (const p of [`/api/search-file?path=${file}&q=${q}`, `/api/dict-search?q=${q}`]) {
        const r = await get(p);
        assert.equal(r.status, 400, p.slice(0, 30));
        assert.equal(JSON.parse(r.body).code, 'QUERY_TOO_LONG');
      }
    }
    assert.equal(JSON.parse((await get(`/api/search-file?path=${file}&q=${encodeURIComponent('如是')}`)).body).total, 1);
    assert.ok(JSON.parse((await get(`/api/dict-search?q=${encodeURIComponent('空')}`)).body).total >= 1);
  });
  test('辭典逐檔掃描的名額滿了回 503，放掉後恢復', async () => {
    const held = [];
    for (let r; (r = guard.tryAcquireDictScan());) held.push(r);
    assert.equal(held.length, guard.MAX_DICT_SCANS);
    const url = `/api/dict-search?q=${encodeURIComponent('空')}`;
    const busy = await get(url);
    assert.equal(busy.status, 503);
    assert.ok(busy.headers['retry-after']);
    held.forEach(r => { r(); r(); });
    assert.equal((await get(url)).status, 200);
    assert.equal(guard._internals.activeDict(), 0, '用完要還');
  });
});
