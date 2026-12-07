/**
 * @file tests/helpers/frontend-src.js
 * 前端主程式的原始碼：app.js 加上從它拆出去的獨立檔案（ARCHITECTURE.md §0.1.1）。
 * 用字串比對檢查前端程式的測試，改讀這個，程式搬到哪個檔案都找得到。
 * 新拆出一個檔案時，加進 SPLIT_FILES。
 */
'use strict';
const fs = require('fs');
const path = require('path');

const ROOT = path.resolve(__dirname, '..', '..');
const SPLIT_FILES = [
  'toast.js', 'wikilinks.js', 'update-watcher.js', 'page-search.js',
  'media-lightbox.js', 'admin-errors.js'
];

function readFrontendSrc() {
  return ['app.js', ...SPLIT_FILES].map(f => fs.readFileSync(path.join(ROOT, f), 'utf8')).join('\n');
}

module.exports = { readFrontendSrc, SPLIT_FILES };
