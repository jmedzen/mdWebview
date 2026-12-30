/* ================================================================
   mdWebview — 劃線與紀錄的「所在科／小標題」（section-label.js）

   UI/UX 報告第 3 項（2026-12-20）：本篇筆記、今日複習、書籤與歷程原本寫「第 200 行」，
   回頭複習時認不出是哪一段。這裡從畫面上的標題找出某一行所在的科或小標題
   （科判標題取最後一段「辰一 顯色」），並把每處劃線的所在位置記在本機，
   給今日複習卡（可能是別篇的劃線）使用。只記在本機，不隨帳號同步；查不到時照舊寫行號。

   純函式（labelFromText、pickAt）不碰 DOM，Node 測試可直接 require。
   ================================================================ */
(function (root) {
  'use strict';

  const STORE = 'mdw-section-where-v1';
  const MAX_ENTRIES = 3000;
  const MAX_LABEL = 40;

  /** 標題純文字整理成標籤：去掉句尾「（分N科）」「分三科」與多餘空白，最長 MAX_LABEL 字。 */
  function labelFromText(text) {
    let t = String(text || '').replace(/\s+/g, ' ').trim();
    t = t.replace(/\s*[（(〔【［\[]?\s*分[一二三四五六七八九十百\d]+科\s*[）)〕】］\]]?\s*$/, '').trim();
    // 原文的科判標題「辰一、顯色」與改繪後的「辰一 顯色」寫成一樣
    t = t.replace(/^([^\s、，。]{0,3}?[一二三四五六七八九十百]+)、\s*/, '$1 ');
    return t.slice(0, MAX_LABEL);
  }

  /** heads：[[行號, 標籤], …]（依行號由小到大）。回傳行號 ≤ line 的最後一個標籤；沒有就回傳空字串。 */
  function pickAt(heads, line) {
    let lo = 0, hi = (heads || []).length - 1, best = -1;
    const n = Number(line) || 0;
    while (lo <= hi) {
      const mid = (lo + hi) >> 1;
      if (heads[mid][0] <= n) { best = mid; lo = mid + 1; } else hi = mid - 1;
    }
    return best >= 0 ? heads[best][1] : '';
  }

  // ───────────── 瀏覽器 ─────────────
  if (typeof document === 'undefined') {
    if (typeof module !== 'undefined' && module.exports) module.exports = { labelFromText, pickAt, MAX_LABEL };
    return;
  }

  /** 一個標題元素的標籤：科判改繪成階梯的標題取最後一段（科判字＋科名），其他取純文字。 */
  function headingLabel(h) {
    const segs = h.querySelectorAll('.kepan-seg');
    if (segs.length) {
      const s = segs[segs.length - 1];
      const m = s.querySelector('.kepan-mark');
      let t = '';
      for (const n of s.childNodes) if (n.nodeType === 3) t += n.textContent;
      return labelFromText(((m ? m.textContent.trim() + ' ' : '') + t).trim());
    }
    return labelFromText(h.textContent);
  }

  let cache = { body: null, count: -1, heads: [] };
  /** 目前畫面上的標題（不含篇名 h1），[[行號, 標籤], …]。大檔分段載入時只含已畫出的部分。 */
  function headsInView() {
    const body = document.getElementById('markdownBody');
    if (!body) return [];
    const hs = body.querySelectorAll('h2, h3, h4, h5, h6');
    if (cache.body === body && cache.count === hs.length && hs.length) return cache.heads;
    const heads = [];
    for (const h of hs) {
      const a = h.querySelector('.line-anchor[data-line]');
      const line = a ? parseInt(a.getAttribute('data-line'), 10) : NaN;
      if (!Number.isFinite(line)) continue;
      const label = headingLabel(h);
      if (label) heads.push([line, label]);
    }
    heads.sort((x, y) => x[0] - y[0]);
    cache = { body, count: hs.length, heads };
    return heads;
  }

  function load() {
    try { const v = JSON.parse(localStorage.getItem(STORE)); return v && typeof v === 'object' ? v : {}; } catch (_) { return {}; }
  }
  function save(map) {
    try {
      const keys = Object.keys(map);
      if (keys.length > MAX_ENTRIES) for (const k of keys.slice(0, keys.length - MAX_ENTRIES)) delete map[k];
      localStorage.setItem(STORE, JSON.stringify(map));
    } catch (_) { /* 私密模式或滿了：不記 */ }
  }

  /** 目前這一篇第 line 行所在的科或小標題；找不到回傳空字串。 */
  function at(line) { return pickAt(headsInView(), line); }

  // 互動網頁（.page.html）的標題在隔離的內嵌頁裡，這裡讀不到：由 page-marks.js 交來 { 劃線 id: 小標題 }
  let pageWhere = null;
  function setPage(map) { pageWhere = map || null; }
  /** 某一處劃線所在的科或小標題。 */
  function of(h) { return pageWhere ? labelFromText(pageWhere[h.id]) : at(h.line); }

  /** 把目前這一篇的劃線所在位置記下來（今日複習卡用）。list：劃線陣列。 */
  function rememberAll(list) {
    if (!count() || !list || !list.length) return;
    const map = load();
    let changed = false;
    for (const h of list) {
      if (!h || !h.id) continue;
      const w = of(h);
      if (w && map[h.id] !== w) { delete map[h.id]; map[h.id] = w; changed = true; }
    }
    if (changed) save(map);
  }

  /** 記下的所在位置（可能是別篇的劃線）；沒有回傳空字串。 */
  function lookup(id) {
    if (!id) return '';
    const v = load()[id];
    return typeof v === 'string' ? v : '';
  }

  /** 清掉記下的位置：登出、不能再讀內部測試文章時（library-sync-client.js）。 */
  function forget(ids) {
    const map = load();
    let changed = false;
    for (const id of ids || []) if (map[id]) { delete map[id]; changed = true; }
    if (changed) save(map);
  }

  /** 目前畫面上有幾個可用的標題（本篇筆記面板拿來判斷要不要重畫）。 */
  function count() { return pageWhere ? Object.keys(pageWhere).length : headsInView().length; }

  root.MdwSectionLabel = { at, of, setPage, count, rememberAll, forget, lookup, labelFromText, pickAt };
})(typeof window !== 'undefined' ? window : globalThis);
