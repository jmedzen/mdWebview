'use strict';
/**
 * lib/renderer-tag.js — 渲染程式（render-worker.js，連同它用的 block-ids.js）的指紋，接在 /api/render、
 * /api/render-chunk 的 ETag 後面。
 *
 * 這兩支的 ETag 原本只看檔案大小與修改時間，渲染規則改了（例如「[字](反切)」不再做成
 * 連結）檔案卻沒動，瀏覽器帶舊 ETag 來會拿到 304，繼續顯示舊的 HTML。
 * 指紋取這兩個檔內容的雜湊：改了渲染程式、重新部署後，舊的快取自然失效。
 */
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

let tag = 'r0';
try {
  const hash = crypto.createHash('sha1');
  for (const f of ['render-worker.js', 'block-ids.js']) hash.update(fs.readFileSync(path.join(__dirname, '..', f)));
  tag = 'r' + hash.digest('hex').slice(0, 8);
} catch (_) { /* 讀不到就用固定值，ETag 仍可用 */ }

module.exports = { RENDERER_TAG: tag };
