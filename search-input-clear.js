/* ================================================================
   mdWebview — 側欄全文搜尋框的 ✕ 清除鈕（search-input-clear.js）

   新功能（2026-12-13）：#globalSearchInput 有字時，框內右側出現 ✕，
   點下去清空搜尋字、送出 input 事件（app.js 的監聽會中止搜尋、側欄回到起始畫面，
   跟手動刪光一樣），再把游標放回搜尋框，可以直接打新的字。

   ✕ 出現與否只靠 CSS（.search-input:placeholder-shown ~ .search-input-clear 隱藏），
   程式直接改 value（點熱門搜尋詞、網址帶入搜尋字）也會跟著對，不用另外同步。
   不需要 app.js 的工具，自己在載入時接上。拆檔規則見 ARCHITECTURE.md §0.1.1。
   ================================================================ */
(function (root) {
  'use strict';

  function setupSearchInputClear(doc) {
    doc = doc || root.document;
    if (!doc) return false;
    const input = doc.getElementById('globalSearchInput');
    const btn = doc.getElementById('globalSearchClear');
    if (!input || !btn || btn.dataset.wired) return false;
    btn.dataset.wired = '1';
    // 按下時不讓搜尋框失焦：手機上螢幕鍵盤不會先收起再彈出
    btn.addEventListener('mousedown', (e) => e.preventDefault());
    btn.addEventListener('click', () => {
      input.value = '';
      input.dispatchEvent(new Event('input', { bubbles: true }));
      input.focus();
    });
    return true;
  }

  root.MdwSearchInputClear = { setupSearchInputClear };
  if (root.document) {
    if (root.document.readyState === 'loading') {
      root.document.addEventListener('DOMContentLoaded', () => setupSearchInputClear());
    } else {
      setupSearchInputClear();
    }
  }
})(typeof window !== 'undefined' ? window : globalThis);
