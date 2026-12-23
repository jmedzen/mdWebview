'use strict';

/**
 * 把磁碟上的檔案串流到 HTTP 回應（標頭由呼叫端先送出）。
 *
 * `fs.createReadStream(f).pipe(res)` 在讀者中途離開時不會關檔：pipe 停在背壓，檔案描述元一直開著，
 * 累積到系統上限後伺服器連經文都打不開（審計 2026-12-23 #1）。這裡在回應關閉時一定銷毀讀取串流。
 *
 * @param {string} file
 * @param {import('http').ServerResponse} res
 * @returns {import('fs').ReadStream|null} 連線早已關閉時回 null，不開檔
 */
const fs = require('fs');

function pipeFile(file, res) {
  if (res.destroyed || res.closed) return null;
  const stream = fs.createReadStream(file);
  stream.on('error', () => res.destroy());
  res.once('close', () => stream.destroy());
  stream.pipe(res);
  return stream;
}

module.exports = { pipeFile };
