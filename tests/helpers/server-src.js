/**
 * @file tests/helpers/server-src.js
 * 後端主程式的原始碼：server.js 加上從它拆到 lib/ 的模組。
 * 用字串比對檢查後端程式的測試，改讀這個，程式搬到哪個檔案都找得到。
 * 新從 server.js 拆出一個 lib 模組時，加進 SPLIT_FILES。
 */
'use strict';
const fs = require('fs');
const path = require('path');

const ROOT = path.resolve(__dirname, '..', '..');
const SPLIT_FILES = [
  'lib/section-index.js', 'lib/dict-index.js', 'lib/share-card-api.js', 'lib/folder-api.js'
];

function readServerSrc() {
  // 拆出的模組放前面：測試常用 indexOf('function xxx(') 擷取函式本體，要先找到真正的實作，
  // 而不是 server.js 裡同名的一行轉接。
  return [...SPLIT_FILES, 'server.js'].map(f => fs.readFileSync(path.join(ROOT, f), 'utf8')).join('\n');
}

module.exports = { readServerSrc, SPLIT_FILES };
