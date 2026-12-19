/**
 * @file lib/dyn-compress.js — 動態回應（JSON、經文 HTML）的壓縮：瀏覽器支援就用 Brotli，否則 gzip。
 *
 * 2026-12 性能審計第 4 項：過去動態回應一律 gzip 最快等級。實測全庫搜尋「如來」2.8 MB JSON：
 * gzip-1 393 KB／11 ms，Brotli 3 級 292 KB／15 ms，5 級 257 KB／35 ms。小回應用 5 級、大回應用 3 級，
 * CPU 與 gzip 同一量級，手機少下載 25～35%。
 * 靜態檔另有預先壓好的 Brotli 11 級（lib/static-cache.js precompress），不走這裡。
 */
'use strict';

const zlib = require('zlib');

const BR_SMALL_MAX = 256 * 1024;

/** 依 Accept-Encoding 選編碼：'br' | 'gzip' | ''（不壓）。 */
function pickEncoding(acceptEncoding) {
  const ae = String(acceptEncoding || '').toLowerCase();
  if (/(^|[\s,])br(\s*;\s*q=(?!0(\.0+)?\s*(,|$))[\d.]+)?\s*(,|$)/.test(ae)) return 'br';
  if (ae.includes('gzip')) return 'gzip';
  return '';
}

/**
 * 非同步壓縮。callback(err, { encoding, body })；encoding 為 '' 時 body 就是原資料。
 * @param {string} acceptEncoding
 * @param {Buffer} data
 * @param {(err: Error|null, out: { encoding: string, body: Buffer }) => void} callback
 */
function compressFor(acceptEncoding, data, callback) {
  const enc = pickEncoding(acceptEncoding);
  if (enc === 'br') {
    const quality = data.length <= BR_SMALL_MAX ? 5 : 3;
    zlib.brotliCompress(data, { params: {
      [zlib.constants.BROTLI_PARAM_QUALITY]: quality,
      [zlib.constants.BROTLI_PARAM_SIZE_HINT]: data.length
    } }, (err, body) => callback(err, { encoding: err ? '' : 'br', body: err ? data : body }));
    return;
  }
  if (enc === 'gzip') {
    zlib.gzip(data, { level: zlib.constants.Z_BEST_SPEED }, (err, body) => callback(err, { encoding: err ? '' : 'gzip', body: err ? data : body }));
    return;
  }
  callback(null, { encoding: '', body: data });
}

module.exports = { pickEncoding, compressFor };
