/**
 * @file block-ids.js — Obsidian 段落記號「^36-091」（瀏覽器＋Node 共用，window.MdwBlockIds）
 *
 * Obsidian 的段落記號（block identifier）寫在一段的最後一行末尾：空格、^、英數字與連字號。
 * 例：「云何真實義？謂略有二種。 ^36-091」。它是給別的檔案指到這一段用的，不是內文
 * （2026-12-27，《瑜伽師地論》一百卷編段號）。
 *   - 摘錄、搜尋摘要、朗讀、匯出：去掉（strip、stripLine）。
 *   - 閱讀畫面（mark）：去掉段末的記號；「數字-數字」這種段號在段首用小字顯示 36-091，其他記號不顯示。
 *     小字畫在空的 <span class="para-no" data-no="36-091"> 的 ::before 裡（style.css 檔尾），不在內文的
 *     文字裡，所以劃線、搜尋、複製、朗讀的字位都不受影響。開關在 para-no.js。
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

  // 段號：卷-段，日後切開的加 a、b（36-296b、36-296b1）。Obsidian 自動產生的 ^a1b2c3 不顯示
  const NO_RE = /\^(\d+-\d+(?:[a-z]\d*)?)[ \t\r]*$/;
  const LIST_RE = /^\s*(?:[-*+]|\d+[.)])\s+/;
  const LEAD_RE = /^[ \t]*(?:>\s?)*(?:(?:[-*+]|\d+[.)])[ \t]+)?/;
  const STOP_RE = /^\s*(?:```|~~~)|^\s{0,3}#{1,6}\s/;
  const HTML_RE = /^<\/?(?!span\b|b\b|strong\b|i\b|em\b|mark\b|font\b|u\b|a\b|sup\b|sub\b)[a-z]/i;

  /** 一行：去掉行末的段落記號（連同它前面的空白）。 */
  function stripLine(line) {
    const s = String(line || '');
    if (s.indexOf('^') === -1 || KEEP_RE.test(s)) return s;
    const m = TAIL_RE.exec(s);
    return m ? s.slice(0, m.index).replace(/[ \t\u00A0]+$/, '') : s;
  }

  /** 整篇：逐行去掉段落記號，跳過程式碼區塊與 $$ 公式。沒有記號的文章原樣傳回。 */
  function strip(text) { return walk(text, null); }

  /** 閱讀畫面用：同 strip，另外在有段號的那一段開頭放一個空的標記，由樣式畫出號碼。 */
  function mark(text) { return walk(text, NO_RE); }

  function walk(text, show) {
    const src = String(text || '');
    if (src.indexOf('^') === -1 || !ANY_RE.test(src)) return src;
    let fence = '', math = false;
    const ids = [];
    const out = src.split('\n').map((line, i) => {
      const f = /^\s*(```|~~~)/.exec(line);
      if (f && (!fence || fence === f[1])) { fence = fence ? '' : f[1]; return line; }
      if (fence) return line;
      const inMath = math;
      if (line.indexOf('$$') !== -1 && (line.split('$$').length - 1) % 2) math = !math;
      if (inMath || math) return line;
      const t = stripLine(line);
      if (show && t !== line) {
        const m = show.exec(line);
        if (m) ids.push([i, m[1]]);
      }
      return t;
    });
    for (let k = 0; k < ids.length; k++) {
      const [end, no] = ids[k];
      const min = k ? ids[k - 1][0] + 1 : 0;   // 清單裡一項一號：不越過上一個記號
      let at = end;
      while (at > min && out[at - 1].trim() && !LIST_RE.test(out[at]) && !STOP_RE.test(out[at - 1])) at--;
      const lead = LEAD_RE.exec(out[at])[0];
      const rest = out[at].slice(lead.length);
      if (!rest.trim() || HTML_RE.test(rest)) continue; // 記號自成一行、或整塊 HTML：只藏記號
      out[at] = `${lead}<span class="para-no" data-no="${no}"></span>${rest}`;
    }
    return out.join('\n');
  }

  return { strip, stripLine, mark };
});
