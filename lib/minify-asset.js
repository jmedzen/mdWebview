/**
 * @file lib/minify-asset.js — 送出前把前端 JS／CSS 去掉註解與空白（2026-12-20 性能報告第 1 項）
 *
 * 原始碼照舊保留完整的中文註解（repo、測試、git 都看原檔），只有「送給瀏覽器的那一份」先用 esbuild
 * 壓縮再做 brotli／gzip。實測首頁 53 支腳本 brotli 498 KB → 292 KB、style.css 98 KB → 62 KB。
 *
 * - 只壓網站自己的檔：根目錄與 i18n/ 的 .js、.css；vendor/ 與 *.min.js 本來就壓過，不動。
 *   sw.js 不走這裡（lib/static-cache.js 另外現讀現換佔位符）。
 * - 頂層名稱不改（esbuild 不指定 format 時不改頂層），各檔之間互相呼叫的全域函式照常可用。
 * - ETag 與資源指紋仍以原始檔內容計算（lib/static-cache.js），壓縮只改送出的位元組。
 * - 壓縮失敗、沒有 esbuild、或環境變數 MDW_MINIFY=0（除錯時要看原始行號）→ 送原檔。
 */
'use strict';

const path = require('path');

let esbuild = null;
let loadTried = false;
function loadEsbuild() {
  if (!loadTried) {
    loadTried = true;
    try { esbuild = require('esbuild'); } catch (_) { esbuild = null; }
  }
  return esbuild;
}

function enabled(env = process.env) {
  return String(env.MDW_MINIFY || '').trim() !== '0';
}

/**
 * 這個檔要不要壓。relPath 是相對網站根目錄的路徑（/ 或 \ 分隔都可）。
 * @param {string} relPath
 * @returns {'js'|'css'|null}
 */
function minifyLoaderFor(relPath) {
  const rel = String(relPath || '').split(path.sep).join('/').replace(/^\/+/, '');
  if (!rel || rel.startsWith('vendor/') || /\.min\.(js|css)$/i.test(rel)) return null;
  if (rel === 'sw.js') return null;
  const parts = rel.split('/');
  if (parts.length > 2 || (parts.length === 2 && parts[0] !== 'i18n')) return null;
  if (/\.js$/i.test(rel)) return 'js';
  if (/\.css$/i.test(rel)) return 'css';
  return null;
}

/**
 * 非同步壓縮。callback(data)：成功給壓好的 Buffer，否則給原本的 data。
 * @param {string} relPath
 * @param {Buffer} data
 * @param {(out: Buffer) => void} callback
 */
function minifyAsset(relPath, data, callback) {
  const loader = minifyLoaderFor(relPath);
  const es = loader && enabled() ? loadEsbuild() : null;
  if (!es) { callback(data); return; }
  es.transform(data.toString('utf8'), {
    loader,
    minify: true,
    charset: 'utf8',
    legalComments: 'none',
    logLevel: 'silent'
  }).then((r) => {
    const out = Buffer.from(r.code, 'utf8');
    callback(out.length > 0 && out.length < data.length ? out : data);
  }, () => callback(data));
}

module.exports = { minifyAsset, minifyLoaderFor, enabled };
