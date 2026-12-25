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

   - singleKeysEnabled()：偏好設定「單鍵快捷鍵」開著（預設開）。關掉後不按 Ctrl／Alt 的
     單鍵（? / M [ ] J K N P）都不作用，免得誤觸（WCAG 2.1.4）。

   另外處理（2026-12 鍵盤審計建議 10）：Alt D 辭典面板、Alt B 左側欄、
   Alt PageUp／PageDown 上一篇／下一篇、閱讀頁按 / 跳到側欄全文搜尋。
   Alt 鍵一律看 e.code，Mac 的 Option 會把 e.key 變成特殊符號。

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

  // 單鍵快捷鍵總開關：只存在這台裝置；關掉時存 'off'，沒存過就是開著
  const SINGLE_KEYS_STORAGE = 'mdWebview-single-key-shortcuts';
  function singleKeysEnabled() {
    try { return !root.localStorage || root.localStorage.getItem(SINGLE_KEYS_STORAGE) !== 'off'; } catch (_) { return true; }
  }
  function setSingleKeysEnabled(on) {
    try {
      if (!root.localStorage) return;
      if (on) root.localStorage.removeItem(SINGLE_KEYS_STORAGE);
      else root.localStorage.setItem(SINGLE_KEYS_STORAGE, 'off');
    } catch (_) { /* 無痕模式存不了就算了 */ }
  }

  /** 焦點在打字的地方（輸入框、下拉選單、可編輯區）：單鍵與 Alt 快捷鍵都讓給它 */
  function isTypingTarget(t) {
    return !!t && (t.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(t.tagName || ''));
  }

  function create(host) {
    const {
      $, state, isMobileBrowser,
      isAdminSearchOpen, openAdminSearch, closeAdminSearch,
      isUserMenuOpen, closeUserMenu, isLibraryOpen, closeLibrary,
      closeAdminModal, closeUserSettingsModal,
      openPageSearch, closePageSearch, toggleDictSidebar, closeMobileSidebars,
      applyFontSize, stepFontSize, saveAdminCurrentPage,
      openSidebarTab, goAdjacentDoc,
    } = host;

    const shown = (el) => !!el && el.style.display !== 'none' && el.style.display !== '';
    const visible = (el) => !!el && !el.hidden && el.getClientRects().length > 0;

    /** 不按 Ctrl／⌘ 的按鍵：Alt D／B／PageUp／PageDown，以及閱讀頁的 /。 */
    function onAltOrPlainKey(e) {
      if (e.defaultPrevented || isImeKey(e) || isTypingTarget(e.target) || anyDialogOpen()) return;
      if (e.altKey && !e.shiftKey) {
        // Alt D：辭典面板開／關（按鈕的處理會在用滑鼠的裝置把游標放進辭典搜尋框）
        if (e.code === 'KeyD') {
          const btn = $('dictToggleBtn');
          if (visible(btn)) { e.preventDefault(); btn.click(); }
          return;
        }
        // Alt B：左側欄（檔案樹）開／關，和 Alt N 開右側欄成一對
        if (e.code === 'KeyB') {
          const btn = $('sidebarToggle');
          if (visible(btn)) { e.preventDefault(); btn.click(); }
          return;
        }
        // Alt PageUp／PageDown：同一資料夾的上一篇／下一篇（和卷終頁尾的按鈕同一個目標）
        if (e.code === 'PageUp' || e.code === 'PageDown' || e.key === 'PageUp' || e.key === 'PageDown') {
          if (!state.currentFile) return;
          e.preventDefault();
          goAdjacentDoc((e.code || e.key) === 'PageUp' ? -1 : 1);
        }
        return;
      }
      // 閱讀頁按 /：打開側欄的全文搜尋並把游標放進搜尋框（首頁的 / 由 home-page.js 處理）
      if (e.key === '/' && state.currentFile && singleKeysEnabled()) {
        const input = $('globalSearchInput');
        if (!input) return;
        e.preventDefault();
        openSidebarTab('search');
        input.focus({ preventScroll: true });
        if (input.select) input.select();
      }
    }

    /** 偏好設定裡的「單鍵快捷鍵」開關 */
    function setupSingleKeysToggle() {
      const chk = $('settingSingleKeysCheck');
      if (!chk) return;
      chk.checked = singleKeysEnabled();
      chk.addEventListener('change', () => setSingleKeysEnabled(chk.checked));
    }

    /** Esc：由上而下找最上層的東西關掉；關了一層就 preventDefault，後面的處理不會再關。 */
    function onEscape(e) {
      if (e.defaultPrevented || isImeKey(e)) return;
      const done = () => { e.preventDefault(); };
      if (isAdminSearchOpen()) { closeAdminSearch(); return done(); }
      if (isUserMenuOpen()) { closeUserMenu(true); return done(); }
      if (isLibraryOpen()) { closeLibrary(); return done(); }
      // 重新驗證、登入、同意條款疊在偏好設定或後台上面：Esc 只關它們（account-ui.js），不關底下的
      if (['reauthOverlay', 'accountAuthOverlay', 'consentOverlay'].some(id => shown($(id)))) return;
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
      setupSingleKeysToggle();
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
        if (!mod) { onAltOrPlainKey(e); return; }
        if (e.defaultPrevented) return;

        // Ctrl/⌘ F → 頁內搜尋（大寫鎖定時 e.key 是 'F'，也要認）
        if (!e.altKey && !e.shiftKey && (e.key === 'f' || e.key === 'F')) {
          // 互動網頁在內嵌頁裡，本站的頁內搜尋讀不到；交給瀏覽器自己的尋找
          if (state.currentFile && !(root.MdwHtmlPage && root.MdwHtmlPage.isPage(state.currentFile))) {
            e.preventDefault();
            openPageSearch();
          }
          return;
        }
        // Ctrl/⌘ ＋／＝ 放大、− 縮小、0 回到預設字級
        if (e.key === '+' || e.key === '=') { e.preventDefault(); stepFontSize(1); return; }
        if (e.key === '-') { e.preventDefault(); stepFontSize(-1); return; }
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

  const api = { create, isImeKey, anyDialogOpen, singleKeysEnabled, setSingleKeysEnabled, isTypingTarget, SINGLE_KEYS_STORAGE };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.MdwGlobalKeys = api;
})(typeof window !== 'undefined' ? window : globalThis);
