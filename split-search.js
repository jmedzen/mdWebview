/* ================================================================
   mdWebview — 對讀：頁內搜尋（split-search.js）

   2026-12-25 新功能。對讀時 Ctrl/⌘ F 只有一個搜尋列（主頁的 #pageSearchBar），找正在讀的那一篇；
   按「兩篇一起」就每一篇都找，「下一個」先走完一篇再走下一篇。
   每一篇自己的搜尋仍是 page-search.js；這裡只負責分派與合計。
   純函式（第幾處在哪一篇）供 Node 測試。說明見 ARCHITECTURE.md §28.5。
   ================================================================ */
(function (root) {
  'use strict';

  const STORE = 'mdw-split-find-all';

  /** counts：每一篇有幾處。從 (at, i) 往 d 方向走一步，走到底就到下一篇，最後繞回開頭。 */
  function step(counts, at, i, d) {
    const total = counts.reduce((a, b) => a + b, 0);
    if (!total) return null;
    let flat = counts.slice(0, at).reduce((a, b) => a + b, 0) + i + d;
    const wrapped = flat >= total;
    flat = (flat + total) % total;
    let k = 0;
    while (flat >= counts[k]) flat -= counts[k++];
    return { at: k, i: flat, wrapped };
  }

  /** 搜尋列上的數字：一篇「2/7」；幾篇「左邊 2/7・右邊 3」。 */
  function label(names, counts, at, i) {
    if (counts.length === 1) return counts[0] ? `${i + 1}/${counts[0]}` : '0/0';
    return counts.map((n, k) => `${names[k]} ${k === at && n ? `${i + 1}/` : ''}${n}`).join('・');
  }

  /**
   * @param host.isOn    對讀開著
   * @param host.active  正在讀的是第幾格
   * @param host.count   幾格
   * @param host.side    (slot) → 左邊／右邊…
   * @param host.port    (slot) → { run(q) → Promise<幾處>, go(i), clear() }，那一篇還沒好時回 null
   */
  function create(host) {
    const { $, isOn, active, count, side, port, setActive, showToast } = host;
    const rt = { slot: 0, q: '', slots: [], counts: [], at: 0, i: 0, seq: 0, all: false };
    try { rt.all = root.localStorage.getItem(STORE) === '1'; } catch (_) { /* 無痕模式 */ }

    const bar = () => $('pageSearchBar');
    const isOpen = () => !!bar() && bar().classList.contains('visible');

    function syncButton() {
      const b = $('pageSearchBoth');
      if (!b) return;
      b.hidden = !isOn();
      b.textContent = count() > 2 ? '每篇一起' : '兩篇一起';
      b.setAttribute('aria-pressed', rt.all ? 'true' : 'false');
    }

    /** 打開搜尋列：找哪一篇（預設是正在讀的那一篇）。 */
    function open(slot = active()) {
      rt.slot = slot;
      syncButton();
    }

    function clear() {
      rt.seq++;
      for (let s = 0; s < count(); s++) { const p = port(s); if (p) p.clear(); }
      rt.slots = []; rt.counts = []; rt.q = '';
    }

    function show() {
      const c = $('pageSearchCount');
      if (c) c.textContent = rt.slots.length ? label(rt.slots.map(side), rt.counts, rt.at, rt.i) : '';
    }

    async function run(q) {
      q = String(q || '').trim();
      clear();
      if (!q) { show(); return; }
      const seq = rt.seq;
      const slots = (rt.all ? Array.from({ length: count() }, (_, s) => s) : [Math.min(rt.slot, count() - 1)]).filter(s => port(s));
      const counts = await Promise.all(slots.map(s => Promise.resolve(port(s).run(q)).catch(() => 0)));
      if (seq !== rt.seq) return;
      Object.assign(rt, { q, slots, counts, at: Math.max(0, counts.findIndex(n => n > 0)), i: 0 });
      show();
      if (!counts.some(Boolean)) showToast(`未找到符合「${q}」的內容`, 'warning');
    }

    function go(d) {
      const next = step(rt.counts, rt.at, rt.i, d);
      if (!next) return;
      if (next.wrapped && d > 0) showToast('ℹ️ 已搜尋至文末，回到第 1 筆結果', 'info');
      rt.at = next.at; rt.i = next.i;
      const p = port(rt.slots[rt.at]);
      if (p) p.go(rt.i);
      if (rt.slots.length > 1) setActive(rt.slots[rt.at]);
      show();
    }

    function toggleAll() {
      rt.all = !rt.all;
      try { root.localStorage.setItem(STORE, rt.all ? '1' : '0'); } catch (_) { /* 無痕模式 */ }
      syncButton();
      const input = $('pageSearchInput');
      if (input) { run(input.value); input.focus({ preventScroll: true }); }
    }

    /** 某一篇換了經文：搜尋列還開著就重找。 */
    function refresh() { if (isOpen() && rt.q) run(rt.q); }

    return { open, run, go, clear, toggleAll, refresh, isOpen, syncButton, slot: () => rt.slot };
  }

  const api = { create, step, label };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.MdwSplitSearch = api;
})(typeof window !== 'undefined' ? window : globalThis);
