/* ================================================================
   mdWebview — 對讀：每一篇標題列的「⋯」選單（split-menu.js）

   2026-12-25 新功能。只有主頁建立（內嵌頁按「⋯」時由主頁打開，才不會被那一格的邊界切掉）。
   項目：放大這一篇、另一篇也跳到這一品、找字、朗讀、換一篇、對調；手機在對讀時收起了
   整站標題列，換方向與「其他功能」也放在這裡。
   桌機在按鈕下面展開，手機從底部升起。
   純函式（品名比對、譯者那一行）供 Node 測試。拆檔規則見 ARCHITECTURE.md §0.1.1；說明見 §28.5。
   ================================================================ */
(function (root) {
  'use strict';

  const NUM = '一二三四五六七八九十百';
  const PIN_RE = new RegExp(`([\\u3400-\\u9fff]{1,20}?品)(?:第[${NUM}\\d]+)?(?:之[${NUM}\\d]+|[上中下])?(?=$|[\\s（(・、，。：:])`);

  /**
   * 標題裡的品名：「佛國品第一」「維摩詰經 問疾品第五（筆錄）」→「佛國品」「問疾品」。沒有就回空字串。
   * 「品」前面要有名字；「明此品來意」這種句子不算。
   */
  function pinName(heading) {
    const m = PIN_RE.exec(String(heading || '').replace(/[*_#]/g, '').trim());
    if (!m || /[此本諸各餘下上]品$/.test(m[1])) return '';
    // 有些經的標題前面帶著經名：「維摩詰所說經弟子品第三」
    return m[1].replace(/^.{2,}[經经論论](?=.{1,}品$)/, '');
  }

  /** 標題清單 [{ h, line }] 裡，第 line 行讀到哪一品：往回找最近的一個品名。 */
  function pinAt(heads, line) {
    let hit = null;
    for (const x of heads || []) {
      if (hit && x.line > line) break;
      const name = pinName(x.h);
      if (name && (x.line <= line || !hit)) hit = { name, line: x.line, h: String(x.h).trim() };
    }
    return hit;
  }

  /** 另一篇有沒有同一品：回傳那個標題的行號，沒有回 0。fold 把繁簡、異體字換成同一個寫法。 */
  function findPin(heads, name, fold = (s) => s) {
    const want = fold(name);
    const hit = (heads || []).find(x => { const n = pinName(x.h); return n && fold(n) === want; });
    return hit ? hit.line : 0;
  }

  const ICON = {
    zoom: '<path d="M4 9V4h5M20 9V4h-5M4 15v5h5M20 15v5h-5"/>',
    unzoom: '<path d="M9 4v5H4M15 4v5h5M9 20v-5H4M15 20v-5h5"/>',
    jump: '<path d="M4 5h7M4 10h5M4 19h16M14 5l4 4-4 4M18 9h-5"/>',
    find: '<circle cx="11" cy="11" r="6.5"/><path d="M16 16l4.5 4.5"/>',
    tts: '<path d="M4 9.5v5h3.5L12 18.5v-13L7.5 9.5zM15.5 9a4.5 4.5 0 0 1 0 6M18 6.5a8 8 0 0 1 0 11"/>',
    pick: '<path d="M4 19V6a2 2 0 0 1 2-2h12v16H6a2 2 0 0 1-2-2zM9 9h5M9 13h5"/>',
    swap: '<path d="M7 4L3 8l4 4M3 8h14M17 12l4 4-4 4M21 16H7"/>',
    lr: '<rect x="3" y="4" width="18" height="16" rx="2"/><path d="M12 4v16"/>',
    tb: '<rect x="3" y="4" width="18" height="16" rx="2"/><path d="M3 12h18"/>',
    more: '<path d="M4 7h16M4 12h16M4 17h16"/>'
  };
  const ico = (k) => `<svg class="split-ico" viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true" focusable="false">${ICON[k]}</svg>`;

  /**
   * @param host.items   (slot) → [{ act, icon, label }]，由 split-view.js 決定這時候有哪些項目
   * @param host.titleOf (slot) → 經名
   * @param host.anchor  (slot) → 「⋯」按鈕在主頁座標裡的位置 { left, right, top, bottom }
   * @param host.isSheet () → 要不要從底部升起
   * @param host.run     (slot, act)
   */
  function create(host) {
    const { escHtml, items, titleOf, anchor, isSheet, run, focusBack } = host;
    let overlay = null, slot = -1;

    function build() {
      overlay = document.createElement('div');
      overlay.className = 'split-menu-overlay';
      overlay.id = 'splitMenuOverlay';
      overlay.hidden = true;
      overlay.innerHTML = '<div class="split-menu" id="splitMenu" role="menu" tabindex="-1"></div>';
      document.body.appendChild(overlay);
      overlay.addEventListener('click', (e) => {
        const b = e.target.closest('[data-split-menu]');
        if (b) { const s = slot; close(false); run(s, b.dataset.splitMenu); } else if (e.target === overlay) close();
      });
      overlay.addEventListener('keydown', (e) => {
        const list = [...overlay.querySelectorAll('[data-split-menu]')], i = list.indexOf(document.activeElement);
        const to = { ArrowDown: (i + 1) % list.length, ArrowUp: (i <= 0 ? list.length : i) - 1, Home: 0, End: list.length - 1 }[e.key];
        if (to !== undefined) { e.preventDefault(); list[to].focus(); }
        else if (e.key === 'Escape' || e.key === 'Tab') { e.preventDefault(); e.stopPropagation(); close(); }
      });
      root.addEventListener('resize', () => close(false));
    }

    function open(s) {
      if (!overlay) build();
      slot = s;
      const box = overlay.firstChild, title = titleOf(s);
      box.setAttribute('aria-label', `《${title}》的選單`);
      box.innerHTML = `<p class="split-menu-h" role="presentation">${escHtml(title)}</p>`
        + items(s).map(x => `<button type="button" class="split-menu-item" role="menuitem" data-split-menu="${x.act}">${ico(x.icon)}<span>${escHtml(x.label)}</span></button>`).join('');
      const sheet = isSheet();
      overlay.classList.toggle('is-sheet', sheet);
      overlay.hidden = false;
      if (!sheet) {
        const r = anchor(s), w = box.offsetWidth, vw = document.documentElement.clientWidth, vh = root.innerHeight;
        box.style.left = Math.round(Math.max(8, Math.min(vw - w - 8, r.right - w))) + 'px';
        box.style.top = Math.round(Math.max(8, Math.min(vh - box.offsetHeight - 8, r.bottom + 6))) + 'px';
      } else box.style.left = box.style.top = '';
      const first = overlay.querySelector('[data-split-menu]');
      if (first) first.focus({ preventScroll: true });
    }

    function close(back = true) {
      if (!overlay || overlay.hidden) return;
      overlay.hidden = true;
      if (back) focusBack(slot);
    }

    return { open, close, isOpen: () => !!overlay && !overlay.hidden };
  }

  const api = { create, pinName, pinAt, findPin };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.MdwSplitMenu = api;
})(typeof window !== 'undefined' ? window : globalThis);
