/* ================================================================
   mdWebview — 全站鍵盤快捷鍵（global-keys.js）

   原 app.js §20 setupEventListeners 裡「Keyboard shortcuts」一段（2026-12 搬出）：
   Esc 逐層關閉、Ctrl/⌘ F 頁內搜尋、Ctrl/⌘ ＋／−／0 字級、後台 Ctrl/⌘ K、Ctrl/⌘ S。
   拆檔規則見 ARCHITECTURE.md §0.1.1。需要的 app.js 工具由 app.js 以 create(host) 傳進來。

   另外提供兩個不需要 app.js 的小工具，其他檔案也用（window.MdwGlobalKeys）：
   - isImeKey(e)：中文輸入法選字中的按鍵（Enter 選字、Esc 取消選字）。Safari 在
     compositionend 之後才送 keydown，isComposing 已是 false，只能靠 keyCode 229 判斷。
   - anyDialogOpen()：有對話框（aria-modal）開著。全站單鍵快捷鍵（? / M [ ] Alt N Alt Z）
     在對話框開著時不作用，免得在對話框後面開東西。

   Esc 的約定（2026-12 鍵盤審計）：一次只關最上層。關掉東西的處理要 preventDefault()，
   其他 Esc 處理先看 e.defaultPrevented，已經有人處理就不再關。
   ================================================================ */
(function (root) {
  'use strict';

  function isImeKey(e) {
    return !!(e && (e.isComposing || e.keyCode === 229));
  }

  function anyDialogOpen() {
    if (typeof document === 'undefined') return false;
    const list = document.querySelectorAll('[aria-modal="true"]');
    for (const el of list) {
      if (!el.hidden && el.getClientRects().length) return true;
    }
    return false;
  }

  function create(host) {
    const {
      $, state, isMobileBrowser,
      isAdminSearchOpen, openAdminSearch, closeAdminSearch,
      isUserMenuOpen, closeUserMenu, isLibraryOpen, closeLibrary,
      closeAdminModal, closeUserSettingsModal,
      openPageSearch, closePageSearch, toggleDictSidebar, closeMobileSidebars,
      applyFontSize, saveAdminCurrentPage,
    } = host;

    const shown = (el) => !!el && el.style.display !== 'none' && el.style.display !== '';

    /** Esc：由上而下找最上層的東西關掉；關了一層就 preventDefault，後面的處理不會再關。 */
    function onEscape(e) {
      if (e.defaultPrevented || isImeKey(e)) return;
      const done = () => { e.preventDefault(); };
      if (isAdminSearchOpen()) { closeAdminSearch(); return done(); }
      if (isUserMenuOpen()) { closeUserMenu(true); return done(); }
      if (isLibraryOpen()) { closeLibrary(); return done(); }
      const adminOverlay = $('adminSettingsOverlay');
      if (shown(adminOverlay)) { closeAdminModal(); return done(); }
      const userOverlay = $('userSettingsOverlay');
      if (shown(userOverlay)) { closeUserSettingsModal(); return done(); }
      const setupOverlay = $('adminSetupOverlay');
      if (shown(setupOverlay)) { setupOverlay.style.display = 'none'; return done(); }
      // 其他對話框（登入、分享、燈箱、心智圖…）各自處理 Esc，這裡不去關它們後面的東西
      if (anyDialogOpen()) return;
      const pageSearch = $('pageSearchBar');
      if (pageSearch && pageSearch.classList.contains('visible')) { closePageSearch(); return done(); }
      if (state.dictSidebarOpen) { toggleDictSidebar(false); return done(); }
      if ((isMobileBrowser() || window.innerWidth <= 768) && !$('sidebar')?.classList.contains('collapsed')) {
        closeMobileSidebars();
        return done();
      }
    }

    function setupGlobalKeys() {
      document.addEventListener('keydown', (e) => {
        const mod = e.metaKey || e.ctrlKey;
        // ⌘K／Ctrl+K：後台開著時打開後台搜尋
        if ((e.metaKey || e.ctrlKey) && !e.altKey && (e.key === 'k' || e.key === 'K')) {
          if (shown($('adminSettingsOverlay'))) {
            e.preventDefault();
            if (isAdminSearchOpen()) closeAdminSearch(); else openAdminSearch();
            return;
          }
        }
        if (e.key === 'Escape') { onEscape(e); return; }
        if (!mod || e.defaultPrevented) return;

        // Ctrl/⌘ F → 頁內搜尋（大寫鎖定時 e.key 是 'F'，也要認）
        if (!e.altKey && !e.shiftKey && (e.key === 'f' || e.key === 'F')) {
          if (state.currentFile) {
            e.preventDefault();
            openPageSearch();
          }
          return;
        }
        // Ctrl/⌘ ＋／＝ 放大、− 縮小、0 回到預設字級
        if (e.key === '+' || e.key === '=') { e.preventDefault(); applyFontSize(state.fontSize + 1); return; }
        if (e.key === '-') { e.preventDefault(); applyFontSize(state.fontSize - 1); return; }
        if (e.key === '0' && !e.altKey) { e.preventDefault(); applyFontSize(state.defaultFontSize || 16); return; }

        // Ctrl/⌘ S → 後台：儲存目前頁面
        if (e.key === 's' || e.key === 'S') {
          if (shown($('adminSettingsOverlay'))) {
            e.preventDefault();
            saveAdminCurrentPage();
          }
        }
      });
    }

    return { setupGlobalKeys };
  }

  const api = { create, isImeKey, anyDialogOpen };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.MdwGlobalKeys = api;
})(typeof window !== 'undefined' ? window : globalThis);
