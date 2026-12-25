/* ═══════════════════════════════════════════════════════════
   mdWebview — 第一次開站先選版本（first-choice.js）

   要不要問，由 lib/static-cache.js 的行內腳本在畫面出現前決定（<html class="first-choice">），
   這裡只負責記住選擇。畫面是 index.html 的 #firstChoice，樣式在 style.css「第一次開站先選版本」。
   ═══════════════════════════════════════════════════════════ */
(function (root) {
  'use strict';

  const STORAGE_KEY = 'mdWebview-user-firstchoice'; // 'ask'：問了還沒選；'simple'／'full'：選好了

  function setup({ $, enterSimple, showToast, storage }) {
    const html = document.documentElement;
    const box = $('firstChoice');
    if (!box || !html.classList.contains('first-choice')) return;
    // 開站時會存下主題與字級；先記 'ask'，還沒選就重新整理才會再問
    storage.set(STORAGE_KEY, 'ask');
    box.addEventListener('click', (e) => {
      const btn = e.target.closest('[data-first-choice]');
      if (!btn) return;
      const choice = btn.dataset.firstChoice;
      storage.set(STORAGE_KEY, choice);
      html.classList.remove('first-choice');
      if (choice === 'simple') { enterSimple(); return; }
      const menu = $('userMenuBtn');
      if (menu) menu.focus({ preventScroll: true });
      showToast('想換大字：右上角選單 →「簡易模式」', 'info', 7000);
    });
    $('firstChoiceTitle').focus({ preventScroll: true });
  }

  root.MdwFirstChoice = { setup, STORAGE_KEY };
})(typeof window !== 'undefined' ? window : globalThis);
