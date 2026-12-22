/* ================================================================
   mdWebview — 後台：⌘K 搜尋（admin-search.js）

   原 app.js §21.6：後台 ⌘K 搜尋（頁面、卡片標題、欄位名稱；公開網站可轉到使用者搜尋）。
   拆檔規則見 ARCHITECTURE.md §0.1.1。需要的 app.js 工具由 app.js 第一次用到時
   以 create(host) 傳進來（host 列在下方 const {...} = host）。
   ================================================================ */
(function (root) {
  'use strict';

  function create(host) {
    const { ADMIN_PANES, adminNavItems, escHtml, isAdminNavAvailable, setAdminCardCollapsed, showAdminPage, smoothBehavior, state } = host;
    const $ = (id) => document.getElementById(id);
    const $$ = (sel, r) => (r || document).querySelectorAll(sel);


  // ── ⌘K 搜尋 ──
  // 索引每次打開時從畫面現場建立：頁面（導覽）、卡片標題、欄位名稱。單機模式
  // 藏起的頁面不列。查詢以空白分詞，每個詞都要出現在名稱或所在位置裡。
  // 公開網站另外提供「在使用者中搜尋」，把字串帶進使用者頁的搜尋欄。
  const ADMIN_SEARCH_LIMIT = 40;
  let adminSearchIndex = [];
  let adminSearchResults = [];
  let adminSearchActive = 0;
  let adminSearchReturnFocus = null;

  function adminSearchText(el) {
    return el ? el.textContent.replace(/\s+/g, ' ').trim() : '';
  }

  function buildAdminSearchIndex() {
    const items = [];
    const seen = new Set();
    const add = item => {
      const key = `${item.page}|${item.text}`;
      if (!item.text || seen.has(key)) return;
      seen.add(key);
      item.hay = `${item.text} ${item.sub || ''} ${item.keywords || ''}`.toLowerCase();
      items.push(item);
    };
    adminNavItems().forEach(btn => {
      if (!isAdminNavAvailable(btn)) return;
      const page = btn.dataset.page;
      const label = adminSearchText(btn.querySelector('.admin-nav-label'));
      const group = adminSearchText((btn.closest('.admin-nav-group') || btn).querySelector('.admin-nav-group-title'));
      const navIcon = btn.querySelector('.admin-nav-icon');
      // 選單圖示已換成 SVG（ui-icons.js），原本的 emoji 留在 data-emoji；清單畫出來時會再換成同一個 SVG
      add({ kind: 'page', icon: (navIcon && navIcon.dataset.emoji) || adminSearchText(navIcon), text: label, sub: group || '後台', page });
      const pane = $(ADMIN_PANES[btn.dataset.pane]);
      if (!pane || page === 'overview') return;
      const keys = (btn.dataset.cards || '').split(',').filter(Boolean);
      pane.querySelectorAll('.config-card, .hardware-card, .analytics-section, .suggest-section').forEach(card => {
        if (card.dataset.card && keys.length && !keys.includes(card.dataset.card)) return;
        if (state.isSingleUser && card.closest('[data-web-only]')) return;
        const title = adminSearchText(card.querySelector('.config-card-title, .card-title, .analytics-section-title, .suggest-section-title'));
        if (title && title !== label) add({ kind: 'card', icon: '▤', text: title, sub: label, page, el: card });
        card.querySelectorAll('label, .toggle-switch-title').forEach(l => {
          if (state.isSingleUser && l.closest('[data-web-only]')) return;
          const t = adminSearchText(l);
          if (!t || t.length > 40) return;
          const field = (l.htmlFor && $(l.htmlFor)) || l.querySelector('input, select, textarea') ||
            (l.closest('.form-group, .toggle-row') || l).querySelector('input, select, textarea');
          add({ kind: 'field', icon: '•', text: t, sub: title ? `${label} › ${title}` : label, page, el: field || l, card });
        });
      });
    });
    return items;
  }

  function searchAdmin(q) {
    const terms = q.toLowerCase().split(/\s+/).filter(Boolean);
    if (!terms.length) return adminSearchIndex.filter(i => i.kind === 'page');
    const rank = { page: 0, card: 1, field: 2 };
    const scored = [];
    adminSearchIndex.forEach(item => {
      if (!terms.every(t => item.hay.includes(t))) return;
      const text = item.text.toLowerCase();
      const first = terms[0];
      const score = (text.startsWith(first) ? 0 : text.includes(first) ? 10 : 20) + rank[item.kind];
      scored.push([score, item]);
    });
    scored.sort((a, b) => a[0] - b[0]);
    const out = scored.slice(0, ADMIN_SEARCH_LIMIT).map(x => x[1]);
    if (!state.isSingleUser && q.trim().length >= 2) {
      out.push({ kind: 'user', icon: '👥', text: `在使用者中搜尋「${q.trim()}」`, sub: '依 Email、名稱或帳號名稱', page: 'users', query: q.trim() });
    }
    return out;
  }

  function renderAdminSearch() {
    const list = $('adminPaletteList');
    const q = $('adminPaletteInput').value;
    adminSearchResults = searchAdmin(q);
    if (adminSearchActive >= adminSearchResults.length) adminSearchActive = 0;
    if (!adminSearchResults.length) {
      list.innerHTML = `<li class="admin-palette-empty">找不到「${escHtml(q.trim())}」</li>`;
      return;
    }
    list.innerHTML = adminSearchResults.map((r, i) => `
      <li class="admin-palette-item${i === adminSearchActive ? ' active' : ''}" role="option" id="adminPaletteOpt${i}" data-i="${i}" aria-selected="${i === adminSearchActive}">
        <span class="admin-palette-icon" aria-hidden="true">${escHtml(r.icon || '')}</span>
        <span class="admin-palette-text">${escHtml(r.text)}</span>
        <span class="admin-palette-sub">${escHtml(r.sub || '')}</span>
      </li>`).join('');
    $('adminPaletteInput').setAttribute('aria-activedescendant', `adminPaletteOpt${adminSearchActive}`);
    const act = list.querySelector('.active');
    if (act) act.scrollIntoView({ block: 'nearest' });
  }

  function openAdminSearch() {
    const pal = $('adminPalette');
    if (!pal || !pal.hidden) return;
    adminSearchReturnFocus = document.activeElement;
    adminSearchIndex = buildAdminSearchIndex();
    adminSearchActive = 0;
    $('adminPaletteInput').value = '';
    pal.hidden = false;
    renderAdminSearch();
    $('adminPaletteInput').focus();
  }

  function closeAdminSearch(restoreFocus = true) {
    const pal = $('adminPalette');
    if (!pal || pal.hidden) return;
    pal.hidden = true;
    if (restoreFocus && adminSearchReturnFocus && adminSearchReturnFocus.focus) adminSearchReturnFocus.focus({ preventScroll: true });
  }

  function isAdminSearchOpen() {
    const pal = $('adminPalette');
    return !!pal && !pal.hidden;
  }

  /** 前往搜尋結果：切頁、展開卡片、捲過去、短暫標亮，欄位則直接游標放進去。 */
  function goToAdminSearchResult(r) {
    if (!r) return;
    closeAdminSearch(false);
    showAdminPage(r.page, { focus: true });
    if (r.kind === 'user') {
      const box = $('adminUsersSearch');
      if (box) {
        box.value = r.query;
        box.dispatchEvent(new Event('input', { bubbles: true }));
        box.focus();
      }
      return;
    }
    const card = r.card || (r.kind === 'card' ? r.el : null);
    if (card && card.classList.contains('collapsed') && card.dataset.card) setAdminCardCollapsed(card, false, true);
    const target = r.el;
    if (!target) return;
    requestAnimationFrame(() => {
      const flash = target.closest('.form-group, .toggle-row, .setup-form') || target;
      flash.scrollIntoView({ behavior: smoothBehavior(), block: 'center' });
      flash.classList.remove('admin-search-flash');
      void flash.offsetWidth;
      flash.classList.add('admin-search-flash');
      setTimeout(() => flash.classList.remove('admin-search-flash'), 1800);
      if (target.matches && target.matches('input, select, textarea') && !target.disabled) target.focus({ preventScroll: true });
    });
  }

  function setupAdminSearch() {
    const input = $('adminPaletteInput');
    if (!input || input._adminSearchReady) return;
    input._adminSearchReady = true;
    const kbd = $('adminSearchKbd');
    if (kbd && !/Mac|iPhone|iPad/.test(navigator.platform || navigator.userAgent)) kbd.textContent = 'Ctrl K';
    $('adminSearchBtn').addEventListener('click', openAdminSearch);
    input.addEventListener('input', () => { adminSearchActive = 0; renderAdminSearch(); });
    input.addEventListener('keydown', (e) => {
      if (e.isComposing || e.keyCode === 229) return; // Safari 選字確認時 isComposing 已是 false
      if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
        e.preventDefault();
        const n = adminSearchResults.length;
        if (!n) return;
        adminSearchActive = (adminSearchActive + (e.key === 'ArrowDown' ? 1 : n - 1)) % n;
        renderAdminSearch();
      } else if (e.key === 'Enter') {
        e.preventDefault();
        goToAdminSearchResult(adminSearchResults[adminSearchActive]);
      } else if (e.key === 'Escape') {
        e.preventDefault();
        e.stopPropagation();
        closeAdminSearch();
      }
    });
    $('adminPaletteList').addEventListener('click', (e) => {
      const li = e.target.closest('[data-i]');
      if (li) goToAdminSearchResult(adminSearchResults[Number(li.dataset.i)]);
    });
    $('adminPalette').addEventListener('click', (e) => {
      if (e.target.id === 'adminPalette') closeAdminSearch();
    });
  }

    return { closeAdminSearch, isAdminSearchOpen, openAdminSearch, setupAdminSearch };
  }

  const api = { create };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.MdwAdminSearch = api;
})(typeof window !== 'undefined' ? window : globalThis);
