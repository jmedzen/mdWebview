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
 *   - 頁內搜尋（2026-12-29）：輸入段號、只打段的號碼（055、55）或打到一半（36-0）都找得到那一段（parseNo、noRank；numbers：號碼畫在哪一行）；
 *     其他字只找內文，不找記號裡的數字（mask：記號換成空白，字位不變）。見 page-search.js、index-worker.js。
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
  const TYPED_NO_RE = /^(?:\d+-|(?:\d+-)?\d+(?:[a-z]\d*)?)$/;
  const PARTS_RE = /^(?:(\d+)-)?(\d*)([a-z]\d*)?$/;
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
  function strip(text) {
    const w = walk(text);
    return w ? w.out.join('\n') : String(text || '');
  }

  /** 閱讀畫面用：同 strip，另外在有段號的那一段開頭放一個空的標記，由樣式畫出號碼。 */
  function mark(text) {
    const w = walk(text);
    if (!w) return String(text || '');
    for (const p of places(w)) w.out[p.at] = `${p.lead}<span class="para-no" data-no="${p.no}"></span>${p.rest}`;
    return w.out.join('\n');
  }

  /** 頁內搜尋用：同 strip，但記號換成一樣長的空白，每個字的位置都不變。 */
  function mask(text) {
    const w = walk(text);
    if (!w) return String(text || '');
    return w.src.map((line, i) => w.out[i] + ' '.repeat(line.length - w.out[i].length)).join('\n');
  }

  /** 頁內搜尋用：畫面上有哪些段號、畫在第幾行（從 1 起算）。與 mark 放標記的地方一致。 */
  function numbers(text) {
    const w = walk(text);
    return w ? places(w).map(p => ({ line: p.at + 1, no: p.no })) : [];
  }

  /**
   * 使用者輸入的是不是段號（2026-12-29）。不是就回空字串。
   *   - 只打段的號碼：「055」「55」「55b」。讀者多半這樣找。
   *   - 卷-段，段可以只打到一半：「04-055」「4-55」「04-05」「04-」「^36-296b1」。全形數字也可以。
   */
  function parseNo(q) {
    const s = String(q || '').normalize('NFKC').trim().replace(/^\^/, '').replace(/[\u2010-\u2015\u2212]/g, '-').toLowerCase();
    return TYPED_NO_RE.test(s) ? s : '';
  }

  /**
   * 段號 no 合不合輸入的 typed（parseNo 的結果）：0 就是這一段（排最前）、1 這樣開頭、-1 不符。
   *   - 只打段的號碼：整個號碼相同才算，前面的 0 不計（55 找到 04-055、04-055b，不找 155）；幾卷都有就都是 0。
   *   - 有卷：卷的 0 不計。段從頭對起（04-05 → 04-050…04-059）；段沒有打前面的 0 時，也對號碼（4-55 → 04-055）。
   */
  function noRank(no, typed) {
    const n = PARTS_RE.exec(no || ''), t = PARTS_RE.exec(typed || '');
    if (!n || !t || !typed) return -1;
    const [, nVol, nSeg, nCut = ''] = n, [, tVol, tSeg, tCut = ''] = t;
    if (tVol === undefined) return Number(nSeg) === Number(tSeg) && nCut.startsWith(tCut) ? 0 : -1;
    if (Number(nVol) !== Number(tVol)) return -1;
    const same = nSeg === tSeg || (/^[1-9]/.test(tSeg) && Number(nSeg) === Number(tSeg));
    if (same && nCut.startsWith(tCut)) return nCut === tCut ? 0 : 1;
    return !tCut && nSeg.startsWith(tSeg) ? 1 : -1;
  }

  /** 逐行去掉記號：src 原文各行、out 去掉後各行（都是原行的開頭一段）、ids 段號在第幾行末尾。沒有記號回 null。 */
  function walk(text) {
    const raw = String(text || '');
    if (raw.indexOf('^') === -1 || !ANY_RE.test(raw)) return null;
    let fence = '', math = false;
    const ids = [];
    const src = raw.split('\n');
    const out = src.map((line, i) => {
      const f = /^\s*(```|~~~)/.exec(line);
      if (f && (!fence || fence === f[1])) { fence = fence ? '' : f[1]; return line; }
      if (fence) return line;
      const inMath = math;
      if (line.indexOf('$$') !== -1 && (line.split('$$').length - 1) % 2) math = !math;
      if (inMath || math) return line;
      const t = stripLine(line);
      if (t !== line) {
        const m = NO_RE.exec(line);
        if (m) ids.push([i, m[1]]);
      }
      return t;
    });
    return { src, out, ids };
  }

  /** 每個段號畫在哪一段的開頭。 */
  function places({ out, ids }) {
    const list = [];
    for (let k = 0; k < ids.length; k++) {
      const [end, no] = ids[k];
      const min = k ? ids[k - 1][0] + 1 : 0;   // 清單裡一項一號：不越過上一個記號
      let at = end;
      while (at > min && out[at - 1].trim() && !LIST_RE.test(out[at]) && !STOP_RE.test(out[at - 1])) at--;
      const lead = LEAD_RE.exec(out[at])[0];
      const rest = out[at].slice(lead.length);
      if (!rest.trim() || HTML_RE.test(rest)) continue; // 記號自成一行、或整塊 HTML：只藏記號
      list.push({ at, no, lead, rest });
    }
    return list;
  }

  return { strip, stripLine, mark, mask, numbers, parseNo, noRank };
});
