'use strict';
/**
 * @file lib/media-lookup.js — 經文引用的圖片／PDF 要到哪些位置找（GET /api/media）
 *
 * 從文件所在的資料夾往上一層一層找到經文庫根目錄；每一層依序試：原路徑、只用檔名、
 * z-附件／attachments／media 子資料夾。原本在 server.js 的 handleMedia()，2026-12 搬出並加上限：
 *   - 路徑最長 MAX_PATH_CHARS 字元，超過就不找（呼叫端回 400）；
 *   - 只往上找最近的 MAX_LEVELS 層，最後一定會試根目錄；
 *   - 用 generator 一個一個給，找到就停，不先把全部位置算出來。
 */
const path = require('path');

/** 可以送出的附件類型；其他檔案（.md、.json、.zip…）不是媒體。 */
const MEDIA_MIME_TYPES = Object.freeze({
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.gif': 'image/gif',
  '.svg': 'image/svg+xml',
  '.webp': 'image/webp',
  '.ico': 'image/x-icon',
  '.bmp': 'image/bmp',
  '.pdf': 'application/pdf'
});

const MAX_PATH_CHARS = 1000;
const MAX_LEVELS = 20;
const ATTACHMENT_DIRS = ['z-附件', 'attachments', 'media'];

/** 副檔名對應的 Content-Type；不是媒體回空字串。 */
function mimeOf(p) {
  const ext = path.extname(String(p || '')).toLowerCase();
  return Object.prototype.hasOwnProperty.call(MEDIA_MIME_TYPES, ext) ? MEDIA_MIME_TYPES[ext] : '';
}

/** 圖片路徑或文件路徑太長。 */
function tooLong(rawPath, docPath) {
  return String(rawPath || '').length > MAX_PATH_CHARS || String(docPath || '').length > MAX_PATH_CHARS;
}

/**
 * 依優先順序給出要試的完整路徑。只組路徑，不碰磁碟；是否在經文庫內由呼叫端檢查。
 * @param {string} mdRoot
 * @param {string} rawPath 引用的路徑（已解碼、斜線已統一）
 * @param {string} docPath 引用它的文件（相對於經文庫）
 */
function* candidatePaths(mdRoot, rawPath, docPath) {
  if (tooLong(rawPath, docPath)) return;
  const baseName = path.basename(rawPath);
  const folders = String(docPath || '').replace(/\\/g, '/').split('/').slice(0, -1).filter(s => s && s !== '.');
  const last = Math.max(1, folders.length - MAX_LEVELS + 1);
  const levels = [];
  for (let n = folders.length; n >= last; n--) levels.push(folders.slice(0, n).join('/'));
  levels.push('');
  for (const folder of levels) {
    const base = path.join(mdRoot, folder);
    yield path.join(base, rawPath);
    if (baseName !== rawPath) yield path.join(base, baseName);
    for (const dir of ATTACHMENT_DIRS) yield path.join(base, dir, baseName);
  }
}

module.exports = { MEDIA_MIME_TYPES, MAX_PATH_CHARS, MAX_LEVELS, mimeOf, tooLong, candidatePaths };
