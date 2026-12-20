/**
 * 2026-12-20 性能報告第 1、2 項：
 *   第 1 項 送給瀏覽器的前端 JS／CSS 先去註解壓縮（lib/minify-asset.js），原始碼與 ETag／指紋不變。
 *   第 2 項 Service Worker 對網址即內容的檔（?v= 指紋、檔名帶雜湊的字型塊）快取有就直接用，不再背景重抓。
 */
const { test, describe, before, after } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const http = require('http');
const vm = require('vm');

const ROOT = path.resolve(__dirname, '..');
const { minifyAsset, minifyLoaderFor, enabled } = require('../lib/minify-asset.js');

const minify = (rel, buf) => new Promise(resolve => minifyAsset(rel, buf, resolve));

describe('第 1 項：哪些檔要壓', () => {
  test('只壓網站自己的 JS／CSS（根目錄與 i18n/）', () => {
    assert.equal(minifyLoaderFor('app.js'), 'js');
    assert.equal(minifyLoaderFor('/tts-player.js'), 'js');
    assert.equal(minifyLoaderFor('style.css'), 'css');
    assert.equal(minifyLoaderFor('i18n/boot.js'), 'js');
    assert.equal(minifyLoaderFor(path.join('i18n', 'zh-TW.js')), 'js');
  });

  test('vendor/、*.min.js、sw.js、其他資料夾與非 JS／CSS 不動', () => {
    for (const f of ['vendor/opencc/t2cn.js', 'vendor/fonts/serif/serif-font.css', 'marked.min.js', 'sw.js',
      'assets/x.js', 'lib/tts.js', 'index.html', 'manifest.json', 'favicon.svg']) {
      assert.equal(minifyLoaderFor(f), null, f);
    }
  });

  test('MDW_MINIFY=0 可關掉（除錯看原始行號）', () => {
    assert.equal(enabled({}), true);
    assert.equal(enabled({ MDW_MINIFY: '1' }), true);
    assert.equal(enabled({ MDW_MINIFY: '0' }), false);
  });
});

describe('第 1 項：壓出來的內容', () => {
  test('app.js 變小、仍是合法腳本、頂層名稱不改、中文字照原樣', async () => {
    const src = fs.readFileSync(path.join(ROOT, 'app.js'));
    const out = await minify('app.js', src);
    assert.ok(out.length < src.length * 0.6, `應明顯變小（${src.length} → ${out.length}）`);
    const code = out.toString('utf8');
    assert.doesNotThrow(() => new vm.Script(code), '壓縮後必須能解析');
    assert.ok(!/\\u[0-9a-f]{4}/i.test(code.slice(0, 2000)) || /[\u4e00-\u9fff]/.test(code), '中文不轉成 \\u 跳脫');
  });

  test('各檔互相呼叫的頂層函式名稱保留', async () => {
    const src = Buffer.from('function mdwSharedHelper(longArgumentName) { const localValue = longArgumentName * 2; return localValue; }\nlet mdwSharedState = 1;\n', 'utf8');
    const out = (await minify('x.js', src)).toString('utf8');
    assert.match(out, /function mdwSharedHelper\(/);
    assert.match(out, /mdwSharedState/);
    assert.ok(!out.includes('longArgumentName'), '區域名稱可以縮短');
  });

  test('首頁的每支腳本與 style.css 壓縮後都能解析', async () => {
    const html = fs.readFileSync(path.join(ROOT, 'index.html'), 'utf8');
    const files = [...html.matchAll(/<script[^>]*src="([^"?]+)\?v=__APP_VERSION__"/g)].map(m => m[1]);
    assert.ok(files.length > 20);
    for (const f of files) {
      const src = fs.readFileSync(path.join(ROOT, f));
      const out = await minify(f, src);
      if (minifyLoaderFor(f)) assert.doesNotThrow(() => new vm.Script(out.toString('utf8'), { filename: f }), f);
      else assert.equal(out, src, `${f} 不該被改`);
    }
    const css = fs.readFileSync(path.join(ROOT, 'style.css'));
    const cssOut = await minify('style.css', css);
    assert.ok(cssOut.length < css.length, 'style.css 應變小');
  });

  test('壓壞了就送原檔', async () => {
    const bad = Buffer.from('function ( {', 'utf8');
    assert.equal(await minify('broken.js', bad), bad);
  });
});

describe('第 1 項：伺服器送出壓縮版，ETag 仍是原始檔的內容雜湊', () => {
  const { server, terminateWorkerPools, resetTreeWatcher, resetDictWatcher, resetConfigWatcher } = require('../server.js');
  const { contentEtag } = require('../lib/static-cache.js');
  const { getAssetFileVersion } = require('../lib/asset-version.js');
  let baseUrl = '';
  const request = (p) => new Promise((resolve, reject) => {
    const req = http.request(new URL(p, baseUrl), { agent: false, headers: { Connection: 'close' } }, (res) => {
      const chunks = [];
      res.on('data', c => chunks.push(c));
      res.on('end', () => resolve({ statusCode: res.statusCode, headers: res.headers, body: Buffer.concat(chunks) }));
    });
    req.on('error', reject);
    req.end();
  });

  before(async () => {
    await new Promise(resolve => server.listen(0, '127.0.0.1', () => { baseUrl = `http://127.0.0.1:${server.address().port}`; resolve(); }));
  });
  after(async () => {
    if (typeof resetTreeWatcher === 'function') resetTreeWatcher();
    if (typeof resetDictWatcher === 'function') resetDictWatcher();
    if (typeof resetConfigWatcher === 'function') resetConfigWatcher();
    if (typeof terminateWorkerPools === 'function') await terminateWorkerPools();
    if (typeof server.closeAllConnections === 'function') server.closeAllConnections();
    await new Promise(resolve => server.close(resolve));
  });

  test('GET /app.js?v=<指紋>：內容是壓縮版、可解析；ETag 與指紋都對得上原始檔', async () => {
    const src = fs.readFileSync(path.join(ROOT, 'app.js'));
    const fv = getAssetFileVersion('app.js');
    const res = await request(`/app.js?v=${fv}`);
    assert.equal(res.statusCode, 200);
    assert.ok(res.body.length < src.length * 0.6, '送出的應是壓縮版');
    assert.equal(Number(res.headers['content-length']), res.body.length);
    assert.doesNotThrow(() => new vm.Script(res.body.toString('utf8')));
    assert.equal(res.headers.etag, contentEtag(src), 'ETag 以原始檔計算');
    assert.match(res.headers['cache-control'], /immutable/, '指紋相符仍是 immutable');
  });

  test('vendor 與 sw.js 照原樣送', async () => {
    const t2cn = fs.readFileSync(path.join(ROOT, 'vendor/opencc/t2cn.js'));
    const res = await request('/vendor/opencc/t2cn.js');
    assert.equal(res.body.length, t2cn.length);
    const sw = await request('/sw.js');
    assert.match(sw.body.toString('utf8'), /const ASSET_FILE_VERSIONS = \{/, 'sw.js 的佔位符照常代換');
  });
});

describe('第 2 項：Service Worker 不再背景重抓網址即內容的檔', () => {
  const sw = fs.readFileSync(path.join(ROOT, 'sw.js'), 'utf8');

  test('?v= 相符或檔名帶雜湊的字型塊：快取有就直接回傳', () => {
    assert.match(sw, /const immutable = !!reqVersion \|\| HASHED_ASSET_RE\.test\(url\.pathname\);/);
    assert.match(sw, /if \(cached && immutable\) return cached;/);
    const re = /^\/vendor\/fonts\/.+-[0-9a-f]{10}\.woff2$/;
    assert.ok(re.test('/vendor/fonts/serif/serif-400-02-ca4cd4fdcb.woff2'));
    assert.ok(re.test('/vendor/fonts/rare/kai-06-5867d9b6d7.woff2'));
    assert.ok(!re.test('/vendor/fonts/serif/serif-font.css'));
    assert.match(sw, /const HASHED_ASSET_RE = \/\^\\\/vendor\\\/fonts\\\/\.\+-\[0-9a-f\]\{10\}\\\.woff2\$\/;/);
  });

  test('?v= 與指紋不同時仍走網路優先（在快取直用之前就分流）', () => {
    const mismatch = sw.indexOf('reqVersion !== assetVersionFor(url.pathname)');
    const direct = sw.indexOf('if (cached && immutable) return cached;');
    assert.ok(mismatch > 0 && direct > mismatch);
  });
});
