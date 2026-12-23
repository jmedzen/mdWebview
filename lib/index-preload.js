/**
 * @file lib/index-preload.js — 讀經網址的經文預先下載（2026-12 性能審計第 5 項）
 *
 * 讀者打開 /?file=<經>&line=<行> 時，前端要等 50 多支 defer 腳本跑完、再等 /api/tree，
 * 才發出 /api/render 或 /api/section-index。這裡算出前端「之後一定會發出」的那個網址，
 * 由 lib/static-cache.js 在 index.html 的 <head> 最前面加 <link rel="preload" as="fetch">，
 * 讓經文跟腳本同時下載。
 *
 * 網址必須與 app.js 完全一致，否則瀏覽器不會拿預先下載的回應：
 *   - 小於 VIRTUAL_MIN_BYTES：`/api/render?path=<encodeURIComponent(file)>&line=<行號或空>`（app.js openFile）
 *   - 大檔或辭典（dict:）：`/api/section-index?path=<encodeURIComponent(file)>`（app.js tryOpenVirtualFile）
 * 參數解析照 app.js parseUrlParams：有 search／listen／dir／home 等入口參數時不預載。
 */
'use strict';

const fs = require('fs');

// app.js init() 開經前一定會等的站台設定（checkAdminStatus）：一起預先下載，少等一趟來回
const STATUS_URL = '/api/admin/status';

function safeDecode(s) {
  try { return decodeURIComponent(s); } catch (_) { return s; }
}

/**
 * @param {{ resolveMdPath: Function, virtualMinBytes: number }} deps
 * @returns {(req: import('http').IncomingMessage) => string[]}
 */
function createIndexPreload({ resolveMdPath, virtualMinBytes }) {
  return function preloadUrlsFor(req) {
    const url = String((req && req.url) || '');
    const q = url.indexOf('?');
    if (q < 0) return [];
    let params;
    try { params = new URLSearchParams(url.slice(q + 1).split('#')[0]); } catch (_) { return []; }
    const rawSearch = params.get('search');
    if (rawSearch !== null && rawSearch.trim()) return [];
    let file = params.get('file');
    if (!file) return [];
    file = safeDecode(file);
    if (!file || file.includes('\0') || file.length > 1024) return [];
    const enc = encodeURIComponent(file);
    if (file.startsWith('dict:')) return [`/api/section-index?path=${enc}`, STATUS_URL];
    let size = 0;
    try {
      const r = resolveMdPath(file);
      if (!r || !r.resolved) return [];
      size = fs.statSync(r.resolved).size;
    } catch (_) { return []; }
    if (size >= virtualMinBytes) return [`/api/section-index?path=${enc}`, STATUS_URL];
    const line = parseInt(params.get('line'), 10);
    return [`/api/render?path=${enc}&line=${line || ''}`, STATUS_URL];
  };
}

module.exports = { createIndexPreload };
