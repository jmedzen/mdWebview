/* ================================================================
   mdWebview — 螢幕閱讀器補強（a11y-extra.js）

   2026-12-18 VoiceOver 審計第二批，不需要 app.js 的工具，自己掛事件：
   - 「跳到內文」連結（index.html 的 #skipToContent，body 第一個元素）：
     焦點移到目前畫面的主標題（閱讀頁的經名、搜尋結果頁、資料夾總覽、聽經目錄的 h1），
     找不到就給 <main id="content">。鍵盤要按十幾下 Tab 才進得了正文（審計 L5）。
   - 手機左側抽屜（≤768px 或手機瀏覽器，app.js 給 #sidebarBackdrop 加 .active）：
     打開時背後的 <main> 設 inert，VoiceOver 往右滑不會滑進被蓋住的經文；
     從漢堡鈕打開時焦點移進抽屜（目前分頁）；收起時焦點若還在抽屜裡或掉到 body，
     就還給漢堡鈕（審計 M3）。
   - 左上角蓮花站名可用鍵盤回首頁（審計 L2）。
   不改任何外觀與滑鼠操作。
   ================================================================ */
(function () {
  'use strict';

  const $ = (id) => document.getElementById(id);
  const visible = (el) => !!(el && el.getClientRects().length && getComputedStyle(el).visibility !== 'hidden' && !el.closest('[hidden]'));

  function focusEl(el) {
    if (!el) return;
    if (!el.matches('a[href], button, input, select, textarea, [tabindex]')) el.setAttribute('tabindex', '-1');
    try { el.focus({ preventScroll: false }); } catch (_) { el.focus(); }
  }

  /** 目前畫面的主標題：主閱讀區裡第一個看得見的 h1 */
  function mainHeading() {
    const main = $('content');
    if (!main) return null;
    for (const h of main.querySelectorAll('h1')) if (visible(h)) return h;
    return main;
  }

  function setupSkipToContent() {
    const a = $('skipToContent');
    if (!a) return;
    a.addEventListener('click', (e) => {
      e.preventDefault();
      focusEl(mainHeading());
    });
  }

  function setupMobileDrawer() {
    const backdrop = $('sidebarBackdrop'); const sidebar = $('sidebar'); const main = $('content'); const toggle = $('sidebarToggle');
    if (!backdrop || !sidebar || !main) return;
    let wasOpen = false;
    const sync = () => {
      const open = backdrop.classList.contains('active');
      if (open === wasOpen) return;
      wasOpen = open;
      main.inert = open;
      for (const el of document.querySelectorAll('.split-b')) el.inert = open; // 對讀的其他篇也被抽屜蓋住
      if (open) {
        // 從漢堡鈕打開：焦點進抽屜（目前分頁）；其他入口（例如首頁「瀏覽全部經目」）已自己給焦點就不搶
        if (document.activeElement === toggle) {
          setTimeout(() => {
            if (document.activeElement !== toggle) return;
            const tab = sidebar.querySelector('[role="tab"][aria-selected="true"]') || sidebar.querySelector('[role="tab"]');
            if (tab && visible(tab)) focusEl(tab);
          }, 60);
        }
      } else {
        setTimeout(() => {
          const ae = document.activeElement;
          if ((!ae || ae === document.body || sidebar.contains(ae)) && toggle && visible(toggle)) focusEl(toggle);
        }, 0);
      }
    };
    new MutationObserver(sync).observe(backdrop, { attributes: true, attributeFilter: ['class'] });
    // 視窗變寬（轉成平板／桌機版面）時 .active 會被拿掉，sync 會解除 inert
    sync();
  }

  /** 左上角蓮花＋站名（div，點了回首頁）：鍵盤 Enter／空白鍵也能用（index.html 已給 role=link、tabindex） */
  function setupLogoKey() {
    const logo = document.querySelector('.app-logo');
    if (!logo) return;
    logo.addEventListener('keydown', (e) => {
      if ((e.key === 'Enter' || e.key === ' ') && !e.altKey && !e.ctrlKey && !e.metaKey) { e.preventDefault(); logo.click(); }
    });
  }

  function initA11yExtra() {
    setupSkipToContent();
    setupLogoKey();
    setupMobileDrawer();
  }
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', initA11yExtra);
  else initA11yExtra();
})();
