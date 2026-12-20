/**
 * @file lib/render-cache.js — /api/render 的經文 HTML 快取（2026-12 性能審計第 12 項）
 *
 * 過去每個讀者第一次打開同一篇經，伺服器都重新渲染一次（830 KB 的檔 155 ms、977 KB 85 ms，
 * 佔渲染執行緒）再現壓一次。這裡以「檔案路徑＋大小＋修改時間」為鍵，留渲染結果與壓好的
 * Brotli／gzip，總量超過上限就丟最久沒用的。檔案一改，大小或修改時間就變，自然不會拿到舊的。
 */
'use strict';

const zlib = require('zlib');
const { compressFor, pickEncoding } = require('./dyn-compress');

// 第一次送出用 brotli 5 級（快）；留在快取裡的，閒時在背景改壓 11 級再換上（2026-12-20 性能報告第 11 項：
// 抽樣 40 篇再少約 10%，每篇只多花一次約 60 ms CPU）。一次只壓一篇，不佔滿 libuv 執行緒池。
const BR_UPGRADE_MAX_BYTES = 512 * 1024;

function createRenderCache({ maxBytes = 64 * 1024 * 1024, upgradeBrotli = true } = {}) {
  const map = new Map(); // key → { html: Buffer, meta, enc: { br?: Buffer, gzip?: Buffer }, bytes }
  let total = 0;

  function sizeOf(e) {
    return e.html.length + (e.enc.br ? e.enc.br.length : 0) + (e.enc.gzip ? e.enc.gzip.length : 0);
  }
  function trim() {
    while (total > maxBytes && map.size) {
      const [k, e] = map.entries().next().value;
      map.delete(k);
      total -= e.bytes;
    }
  }
  function touch(key, e) { map.delete(key); map.set(key, e); }

  function get(key) {
    const e = map.get(key);
    if (e) touch(key, e);
    return e || null;
  }

  function set(key, html, meta) {
    const old = map.get(key);
    if (old) { total -= old.bytes; map.delete(key); }
    const e = { html: Buffer.isBuffer(html) ? html : Buffer.from(String(html), 'utf-8'), meta, enc: {}, bytes: 0 };
    e.bytes = sizeOf(e);
    if (e.bytes > maxBytes / 4) return e; // 太大的不留（不讓一篇擠掉全部）
    map.set(key, e);
    total += e.bytes;
    trim();
    return e;
  }

  /** 取這筆的壓縮版（沒有就壓一次並記住）。callback(err, { encoding, body }) */
  function compressed(key, e, acceptEncoding, callback) {
    const want = pickEncoding(acceptEncoding);
    if (!want) return callback(null, { encoding: '', body: e.html });
    if (e.enc[want]) return callback(null, { encoding: want, body: e.enc[want] });
    compressFor(acceptEncoding, e.html, (err, out) => {
      if (!err && out.encoding && map.get(key) === e) {
        e.enc[out.encoding] = out.body;
        total -= e.bytes;
        e.bytes = sizeOf(e);
        total += e.bytes;
        trim();
        if (out.encoding === 'br') queueUpgrade(key, e);
      }
      callback(err, out);
    });
  }

  // ── 背景改壓 brotli 11 級 ──
  const upgradeQueue = [];
  let upgrading = false;
  function queueUpgrade(key, e) {
    if (!upgradeBrotli || e.brMax || e.html.length > BR_UPGRADE_MAX_BYTES) return;
    upgradeQueue.push([key, e]);
    runUpgrade();
  }
  function runUpgrade() {
    if (upgrading) return;
    const next = upgradeQueue.shift();
    if (!next) return;
    const [key, e] = next;
    if (map.get(key) !== e || !e.enc.br) { runUpgrade(); return; }
    upgrading = true;
    zlib.brotliCompress(e.html, { params: {
      [zlib.constants.BROTLI_PARAM_QUALITY]: 11,
      [zlib.constants.BROTLI_PARAM_SIZE_HINT]: e.html.length
    } }, (err, body) => {
      upgrading = false;
      e.brMax = true;
      if (!err && map.get(key) === e && e.enc.br && body.length < e.enc.br.length) {
        e.enc.br = body;
        total -= e.bytes;
        e.bytes = sizeOf(e);
        total += e.bytes;
      }
      setImmediate(runUpgrade);
    });
  }
  /** 測試用：背景改壓全部做完時 resolve。 */
  function idle() {
    return new Promise((resolve) => {
      const check = () => (!upgrading && upgradeQueue.length === 0 ? resolve() : setTimeout(check, 10));
      check();
    });
  }

  function clear() { map.clear(); total = 0; upgradeQueue.length = 0; }
  function stats() { return { entries: map.size, bytes: total }; }

  return { get, set, compressed, clear, stats, idle };
}

module.exports = { createRenderCache };
