/**
 * @file block-ids.js — Obsidian 段落記號「^36-091」不顯示（瀏覽器＋Node 共用，window.MdwBlockIds）
 *
 * Obsidian 的段落記號（block identifier）寫在一段的最後一行末尾：空格、^、英數字與連字號。
 * 例：「云何真實義？謂略有二種。 ^36-091」。它是給別的檔案指到這一段用的，不是內文，
 * 閱讀、摘錄、朗讀都不該出現（2026-12-27，《瑜伽師地論》一百卷編段號）。
 *
 * 只認行末、前面有空白（或整行只有記號）的，行中的 ^ 照原文。標題與表格列不動，程式碼區塊與 $$ 公式裡的也不動。
 * 只刪行末幾個字，行數不變：行號（line-anchor）、搜尋結果跳行、朗讀的字位都照舊對得上原檔。
 */
(function (root, factory) {
  const api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  else root.MdwBlockIds = api;
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';

  const TAIL_RE = /(^|[ \t\u00A0])[ \t\u00A0]*\^[A-Za-z0-9-]+[ \t\r]*$/;
  const ANY_RE = /(?:^|[ \t\u00A0])\^[A-Za-z0-9-]+[ \t\r]*$/m;
  const KEEP_RE = /^\s{0,3}(?:#{1,6}\s|\|)/;

  /** 一行：去掉行末的段落記號（連同它前面的空白）。 */
  function stripLine(line) {
    const s = String(line || '');
    if (s.indexOf('^') === -1 || KEEP_RE.test(s)) return s;
    const m = TAIL_RE.exec(s);
    return m ? s.slice(0, m.index).replace(/[ \t\u00A0]+$/, '') : s;
  }

  /** 整篇：逐行去掉段落記號，跳過程式碼區塊與 $$ 公式。沒有記號的文章原樣傳回。 */
  function strip(text) {
    const src = String(text || '');
    if (src.indexOf('^') === -1 || !ANY_RE.test(src)) return src;
    let fence = '', math = false;
    return src.split('\n').map(line => {
      const f = /^\s*(```|~~~)/.exec(line);
      if (f && (!fence || fence === f[1])) { fence = fence ? '' : f[1]; return line; }
      if (fence) return line;
      const inMath = math;
      if (line.indexOf('$$') !== -1 && (line.split('$$').length - 1) % 2) math = !math;
      return inMath || math ? line : stripLine(line);
    }).join('\n');
  }

  return { strip, stripLine };
});
