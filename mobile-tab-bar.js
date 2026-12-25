/* ================================================================
   mdWebview — 手機底部分頁列（mobile-tab-bar.js）

   原 app.js §22 的一段：手機底部分頁列（經藏／搜尋／安住／聽經／我的）與它的顯示規則。
   拆檔規則見 ARCHITECTURE.md §0.1.1。需要的 app.js 工具由 app.js 第一次用到時
   以 create(host) 傳進來（host 列在下方 const {...} = host）。
   ================================================================ */
(function (root) {
  'use strict';

  function create(host) {
    const { $, closeMobileSidebars, openAbide, openLibrary, openListenView, openSidebarTab, state } = host;

  // 手機底部分頁列：經藏／搜尋／安住／聽經／我的（「安住」計時中寫剩幾分，由 abide.js 更新）。
  // 顯示規則：≤768；不在朗讀中、鍵盤沒開、沒在對讀（畫面要留給兩篇經文）、沒在專注讀經；閱讀區往下捲收起、往上捲或接近頂端出現。
  function setupMobileTabBar() {
    const bar = $('mobileTabBar');
    const content = $('content');
    if (!bar || !content) return;
    bar.hidden = false;
    const mq = window.matchMedia ? window.matchMedia('(max-width: 768px)') : null;
    let shown = true;
    let lastY = content.scrollTop;
    const sync = () => {
      const narrow = mq ? mq.matches : window.innerWidth <= 768;
      const blocked = document.body.classList.contains('tts-active') || document.documentElement.classList.contains('kb-open')
        || document.body.classList.contains('split-on') || document.body.classList.contains('is-pane')
        || document.body.classList.contains('focus-mode') || document.body.classList.contains('abide-done-on');
      document.body.classList.toggle('tabbar-on', narrow && !blocked && shown);
      syncActive();
    };
    const syncActive = () => {
      const sidebar = $('sidebar');
      const drawerOpen = sidebar && !sidebar.classList.contains('collapsed');
      const lib = $('libraryDrawer');
      let cur = '';
      if (drawerOpen && state.sidebarTab === 'search') cur = 'search';
      else if (drawerOpen) cur = 'files';
      else if (lib && !lib.hidden && lib.classList.contains('open')) cur = 'library';
      else if (document.body.classList.contains('listen-open')) cur = 'listen';
      else if (document.body.classList.contains('srp-open') || ($('searchView') && !$('searchView').hidden)) cur = 'search';
      bar.querySelectorAll('.mobile-tab').forEach(b => {
        if (b.getAttribute('data-mtab') === cur) b.setAttribute('aria-current', 'page');
        else b.removeAttribute('aria-current');
      });
    };
    content.addEventListener('scroll', () => {
      const y = content.scrollTop;
      const dy = y - lastY;
      if (y < 60) shown = true;
      else if (dy > 8) shown = false;
      else if (dy < -8) shown = true;
      if (Math.abs(dy) > 8 || y < 60) lastY = y;
      sync();
    }, { passive: true });
    bar.addEventListener('click', (e) => {
      const b = e.target.closest('.mobile-tab');
      if (!b) return;
      const tab = b.getAttribute('data-mtab');
      const active = b.getAttribute('aria-current') === 'page';
      if (active && (tab === 'files' || tab === 'search')) { closeMobileSidebars(); setTimeout(sync, 0); return; }
      if (tab === 'files') openSidebarTab('files');
      else if (tab === 'search') openSidebarTab('search');
      else if (tab === 'listen') { closeMobileSidebars(); openListenView(); }
      else if (tab === 'library') { closeMobileSidebars(); openLibrary(); }
      else if (tab === 'abide') openAbide();
      setTimeout(sync, 50);
    });
    // 其他地方開關抽屜、朗讀、鍵盤、換頁時跟著更新
    const mo = new MutationObserver(() => sync());
    mo.observe(document.body, { attributes: true, attributeFilter: ['class'] });
    mo.observe(document.documentElement, { attributes: true, attributeFilter: ['class'] });
    const sb = $('sidebar');
    if (sb) mo.observe(sb, { attributes: true, attributeFilter: ['class'] });
    const lib = $('libraryDrawer');
    if (lib) mo.observe(lib, { attributes: true, attributeFilter: ['class', 'hidden'] });
    if (mq && mq.addEventListener) mq.addEventListener('change', sync);
    sync();
  }

    return { setupMobileTabBar };
  }

  const api = { create };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.MdwMobileTabBar = api;
})(typeof window !== 'undefined' ? window : globalThis);
