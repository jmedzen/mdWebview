/**
 * 文字定位（text-anchor.js；瀏覽器、伺服器共用，純函式，無 I/O）。
 *
 * 一段選取的文字怎麼記（makeAnchor）、經文改過之後怎麼找回來（locate），規則說明見 highlights.js 檔頭。
 * 2026-12 從 highlights.js 搬出：互動網頁（.page.html）的內嵌頁也要用同一套規則找劃線，
 * lib/html-page.js 會把這個檔案原樣放進頁面，所以不能用 Node 的東西，也不能出現會提早結束 script 的字串。
 */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.MdwTextAnchor = factory();
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';

  const ANCHOR = {
    context: 24,            // 前後文各記幾個字
    fuzzyWindow: 2500       // 近似比對在原位置前後找多遠（字）
  };
  const WS_RE = /\s/;

  /** text 中第 pos 個字屬於哪一行、在行內第幾個字。 */
  function lineAt(lineStarts, pos) {
    let lo = 0, hi = (lineStarts || []).length - 1, ans = -1;
    while (lo <= hi) {
      const mid = (lo + hi) >> 1;
      if (lineStarts[mid].pos <= pos) { ans = mid; lo = mid + 1; } else hi = mid - 1;
    }
    if (ans < 0) return { line: 1, off: pos };
    return { line: lineStarts[ans].line, off: pos - lineStarts[ans].pos };
  }

  /** 第 line 行的起點；該行不在 text 裡（例如大檔只載入一部分）時回傳 null。 */
  function lineStart(lineStarts, line) {
    let lo = 0, hi = (lineStarts || []).length - 1;
    while (lo <= hi) {
      const mid = (lo + hi) >> 1;
      const l = lineStarts[mid].line;
      if (l === line) return lineStarts[mid].pos;
      if (l < line) lo = mid + 1; else hi = mid - 1;
    }
    return null;
  }

  /** 去掉選取頭尾的空白；回傳 null 表示沒有字。 */
  function trimRange(text, s, e) {
    while (s < e && WS_RE.test(text[s])) s++;
    while (e > s && WS_RE.test(text[e - 1])) e--;
    return e > s ? { s, e } : null;
  }

  /** 由 text 的 [s, e) 建立一處劃線的定位資料。 */
  function makeAnchor(text, s, e, lineStarts) {
    const t = trimRange(text, s, e);
    if (!t) return null;
    const at = lineAt(lineStarts, t.s);
    return {
      line: at.line,
      off: at.off,
      q: text.slice(t.s, t.e),
      pre: text.slice(Math.max(0, t.s - ANCHOR.context), t.s),
      suf: text.slice(t.e, t.e + ANCHOR.context)
    };
  }

  function commonSuffixLen(a, b) {
    let n = 0;
    while (n < a.length && n < b.length && a[a.length - 1 - n] === b[b.length - 1 - n]) n++;
    return n;
  }

  function commonPrefixLen(a, b) {
    let n = 0;
    while (n < a.length && n < b.length && a[n] === b[n]) n++;
    return n;
  }

  /** 前後文吻合幾個字。 */
  function contextScore(text, s, e, a) {
    const pre = a.pre || '';
    const suf = a.suf || '';
    return commonSuffixLen(text.slice(Math.max(0, s - pre.length), s), pre)
      + commonPrefixLen(text.slice(e, e + suf.length), suf);
  }

  /**
   * 近似子字串比對（Sellers）：在 text 中找與 pattern 編輯距離最小的一段。
   * 回傳 { s, e, cost }；pattern 或 text 為空時回傳 null。
   */
  function approxSearch(pattern, text) {
    const m = pattern.length;
    if (!m || !text.length) return null;
    const endBest = approxEnd(pattern, text);
    if (!endBest) return null;
    // 由結尾往回找起點：把字串反過來，在結尾之前的那段裡再比一次
    const revP = pattern.split('').reverse().join('');
    const head = text.slice(Math.max(0, endBest.e - m * 2 - 2), endBest.e);
    const revT = head.split('').reverse().join('');
    const back = approxEnd(revP, revT);
    if (!back) return null;
    const s = endBest.e - back.e;
    return { s, e: endBest.e, cost: endBest.cost };
  }

  function approxEnd(pattern, text) {
    const m = pattern.length;
    let col = new Array(m + 1);
    for (let i = 0; i <= m; i++) col[i] = i;
    let best = { e: 0, cost: m };
    for (let j = 0; j < text.length; j++) {
      const next = new Array(m + 1);
      next[0] = 0;
      const ch = text[j];
      for (let i = 1; i <= m; i++) {
        const sub = col[i - 1] + (pattern[i - 1] === ch ? 0 : 1);
        next[i] = Math.min(sub, col[i] + 1, next[i - 1] + 1);
      }
      col = next;
      if (col[m] < best.cost) best = { e: j + 1, cost: col[m] };
    }
    return best.cost < m ? best : null;
  }

  function allIndexes(text, q, cap) {
    const out = [];
    let i = text.indexOf(q);
    while (i >= 0 && out.length < cap) {
      out.push(i);
      i = text.indexOf(q, i + 1);
    }
    return out;
  }

  /**
   * 在 text 中找出這處劃線現在的位置。
   * @returns {{s:number, e:number, exact:boolean}|null}
   */
  function locate(text, a, lineStarts) {
    if (!a || !a.q || !text) return null;
    const q = a.q;
    const ls = lineStart(lineStarts, a.line);
    const expected = ls == null ? null : ls + (a.off || 0);

    // 1. 完全相同
    const hits = allIndexes(text, q, 400);
    if (hits.length) {
      let best = null;
      for (const s of hits) {
        const ctx = contextScore(text, s, s + q.length, a);
        const dist = expected == null ? 0 : Math.abs(s - expected);
        const score = ctx * 1000 - dist;
        if (!best || score > best.score) best = { s, score };
      }
      return { s: best.s, e: best.s + q.length, exact: true };
    }

    // 2. 原位置附近，容許少數字不同
    const maxCost = Math.max(1, Math.floor(q.length / 4));
    if (expected != null && q.length >= 2) {
      const w0 = Math.max(0, expected - ANCHOR.fuzzyWindow);
      const w1 = Math.min(text.length, expected + q.length + ANCHOR.fuzzyWindow);
      const r = approxSearch(q, text.slice(w0, w1));
      if (r && r.cost <= maxCost) {
        const s = w0 + r.s, e = w0 + r.e;
        // 很短的劃線容易誤認：只差一個字時，要前後文也對得上
        if (q.length > 4 || contextScore(text, s, e, a) >= 4) {
          const t = trimRange(text, s, e);
          if (t) return { s: t.s, e: t.e, exact: false };
        }
      }
    }

    // 3. 前後文夾出中間那段
    const pre = (a.pre || '').slice(-12);
    const suf = (a.suf || '').slice(0, 12);
    if (pre.length >= 4 && suf.length >= 4) {
      const maxLen = Math.ceil(q.length * 1.5) + 10;
      let best = null;
      for (const p of allIndexes(text, pre, 200)) {
        const s = p + pre.length;
        const k = text.indexOf(suf, s);
        if (k < 0 || k - s > maxLen || k - s < 1) continue;
        const dist = expected == null ? 0 : Math.abs(s - expected);
        if (!best || dist < best.dist) best = { s, e: k, dist };
      }
      if (best) {
        const t = trimRange(text, best.s, best.e);
        if (t) return { s: t.s, e: t.e, exact: false };
      }
    }
    return null;
  }

  return { ANCHOR, lineAt, lineStart, trimRange, makeAnchor, contextScore, approxSearch, allIndexes, locate };
});
