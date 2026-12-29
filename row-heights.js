/* ================================================================
   mdWebview — 高度不一的長清單（row-heights.js）

   2026-12-29 新功能。側欄大綱（大檔）與科判樹一次只畫看得到的幾十列，要先知道每一列多高。
   標題改成自動換行後列高不再固定，這裡負責：
   - lineCount：不碰畫面，估一段標題在某個寬度會排成幾行（幾萬條標題也只要幾十毫秒）。
   - offsets／indexAt：每列的上緣位置，以及某個捲動位置落在哪一列。
   估的只是起點；畫出來之後 virtual-toc.js、kepan-sidebar.js 會量實際高度更正。
   ================================================================ */
(function (root) {
  'use strict';

  const NO_START = /[，。、；：？！）》」』】〉〕…—,.;:?!)\]}”’]/;     // 不會排在行首的標點
  const NO_END = /[（《「『【〈〔(\[{“‘]/;                               // 不會排在行尾的標點
  const WORD = /[A-Za-z0-9\u00c0-\u024f\u1e00-\u1eff'._\/-]/;            // 連在一起、不從中間斷開的字

  const widths = new Map();   // font → Map(字 → 寬)
  let ctx = null;

  /** 一個字多寬（px）。沒有 canvas 的環境（測試）：全形字 1 em、半形 0.55 em。 */
  function charWidth(ch, font, size) {
    let m = widths.get(font);
    if (!m) {
      if (widths.size > 12) widths.clear();
      widths.set(font, m = new Map());
    }
    let w = m.get(ch);
    if (w !== undefined) return w;
    if (!ctx && root.document) { try { ctx = root.document.createElement('canvas').getContext('2d'); } catch (_) { ctx = null; } }
    if (ctx) { ctx.font = font; w = ctx.measureText(ch).width; }
    else w = ch.charCodeAt(0) < 0x2000 ? size * 0.55 : size;
    m.set(ch, w);
    return w;
  }

  /** text 在 width 寬度內排成幾行。size 是字級 px，font 是 CSS font 字串。 */
  function lineCount(text, width, size, font) {
    const s = String(text || '');
    if (!s || !(width > 0) || s.length * size <= width) return 1;
    const chars = Array.from(s);
    let lines = 1, used = 0;
    for (let i = 0; i < chars.length;) {
      // 一個不能拆開的單位：一串英數字，或一個字連同前後黏著的標點
      let j = i + 1;
      if (WORD.test(chars[i])) { while (j < chars.length && WORD.test(chars[j])) j++; }
      else if (NO_END.test(chars[i])) { while (j < chars.length && NO_END.test(chars[j])) j++; if (j < chars.length) j++; }
      while (j < chars.length && NO_START.test(chars[j])) j++;
      let w = 0;
      for (let k = i; k < j; k++) w += charWidth(chars[k], font, size);
      if (used + w <= width) used += w;
      else if (w <= width) { if (used > 0 && !/\s/.test(chars[i])) { lines++; used = w; } }
      else {
        // 單位本身就比一行寬：逐字斷
        for (let k = i; k < j; k++) {
          const c = charWidth(chars[k], font, size);
          if (used + c > width && used > 0) { lines++; used = 0; }
          used += c;
        }
      }
      i = j;
    }
    return lines;
  }

  /** 每一列的上緣；多一格放總高。 */
  function offsets(heights) {
    const out = new Array(heights.length + 1);
    out[0] = 0;
    for (let i = 0; i < heights.length; i++) out[i + 1] = out[i] + heights[i];
    return out;
  }

  /** 捲到 y 時，最上面看得到的是第幾列。 */
  function indexAt(offs, y) {
    let lo = 0, hi = Math.max(0, offs.length - 1);
    while (lo < hi) {
      const mid = (lo + hi) >> 1;
      if (offs[mid] <= y) lo = mid + 1; else hi = mid;
    }
    return Math.max(0, lo - 1);
  }

  const api = { lineCount, offsets, indexAt };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.MdwRowHeights = api;
})(typeof window !== 'undefined' ? window : globalThis);
