/* ================================================================
   mdWebview — 鍵盤快捷鍵一覽（shortcuts-help.js）

   原 app.js §22 的一段：按 ?（不在輸入框時）或從選單打開的快捷鍵一覽。
   拆檔規則見 ARCHITECTURE.md §0.1.1。需要的 app.js 工具由 app.js 第一次用到時
   以 create(host) 傳進來（host 列在下方 const {...} = host）。
   ================================================================ */
(function (root) {
  'use strict';

  function create(host) {
    const { $, escHtml, userMenuAction } = host;

  // 鍵盤快捷鍵一覽：按 ?（不在輸入框時）或從選單打開。內容依目前的實際按鍵整理。
  const SHORTCUT_GROUPS = [
    ['閱讀', [
      ['/', '跳到搜尋框（首頁的搜尋框；閱讀時是側欄的全文搜尋）'],
      ['Ctrl/⌘ F', '在本頁搜尋（Enter 下一個、Shift Enter 上一個）'],
      ['Ctrl/⌘ +／−', '放大／縮小字級'],
      ['Ctrl/⌘ 0', '字級回到預設'],
      ['[ ]', '有科判的篇章：前一科／後一科'],
      ['M', '打開心智圖（有科判或大綱的篇章）'],
      ['Alt B', '左側欄（目錄・檔案）開／關'],
      ['Alt N', '打開右側欄（本篇筆記・書籤・歷程）'],
      ['Alt D', '辭典面板開／關'],
      ['Alt PageUp／PageDown', '上一篇／下一篇（同一資料夾）'],
      ['Alt Z', '專注讀經，只留經文（Esc 離開）'],
      ['Alt M', '選取文字後，進入選取工具列（也可按選單鍵）'],
      ['Ctrl/⌘ Enter', '筆記框：存好並關閉'],
      ['Esc', '關閉最上層的視窗、面板、選單或搜尋列'],
      ['?', '打開這份一覽'],
    ]],
    ['朗讀（可在偏好設定的朗讀分頁關閉）', [
      ['Alt R', '開始／暫停朗讀'],
      ['Alt ← →', '上一句／下一句'],
      ['Alt ↑ ↓', '語速快一點／慢一點'],
      ['Alt H', '把正在念的這句劃線'],
      ['Esc', '收合朗讀面板；焦點在播放列時停止'],
    ]],
    ['心智圖', [
      ['[ ]', '上一科／下一科'],
      ['↑ ↓ ← →', '在科之間移動、收起／展開'],
      ['Enter', '閱讀這一科'],
      ['＋ − 0', '放大／縮小／回到 100%'],
      ['Esc', '關閉心智圖'],
    ]],
    ['全文搜尋結果', [
      ['↑ ↓ 或 J K', '上一筆／下一筆'],
      ['N P', '下一部／上一部經'],
    ]],
    ['看大圖', [
      ['＋ − 0', '放大／縮小／重設'],
      ['Esc', '關閉'],
    ]],
    ['後台', [
      ['Ctrl/⌘ K', '搜尋設定、使用者'],
      ['Ctrl/⌘ S', '儲存目前頁面的設定'],
    ]],
  ];
  // 不按 Ctrl／Alt 的單鍵可以整組關掉（global-keys.js 的總開關）
  const SINGLE_KEYS_NOTE = '不按 Ctrl／Alt 的單鍵（? / M [ ] J K N P）可在偏好設定「視覺排版」分頁的「單鍵快捷鍵」關掉。';
  let shortcutsEl = null;
  let shortcutsReturn = null;
  function openShortcutsHelp() {
    if (!shortcutsEl) {
      const isApple = /Mac|iPhone|iPad/.test(navigator.platform || navigator.userAgent || '');
      const k = (t) => (isApple ? t.replace(/Ctrl\/⌘/g, '⌘').replace(/Alt /g, '⌥ ') : t.replace(/Ctrl\/⌘/g, 'Ctrl'));
      shortcutsEl = document.createElement('div');
      shortcutsEl.className = 'modal-overlay shortcuts-overlay';
      shortcutsEl.setAttribute('role', 'dialog');
      shortcutsEl.setAttribute('aria-modal', 'true');
      shortcutsEl.setAttribute('aria-labelledby', 'shortcutsTitle');
      shortcutsEl.innerHTML = `<div class="modal-card shortcuts-card">
        <div class="modal-header"><h2 id="shortcutsTitle">鍵盤快捷鍵</h2>
          <button type="button" class="modal-close-btn" data-sc-close aria-label="關閉快捷鍵一覽" title="關閉（Esc）"><svg width="14" height="14" viewBox="0 0 16 16" fill="currentColor" aria-hidden="true"><path d="M3.72 3.72a.75.75 0 011.06 0L8 6.94l3.22-3.22a.75.75 0 111.06 1.06L9.06 8l3.22 3.22a.75.75 0 11-1.06 1.06L8 9.06l-3.22 3.22a.75.75 0 01-1.06-1.06L6.94 8 3.72 4.78a.75.75 0 010-1.06z"/></svg></button>
        </div>
        <div class="shortcuts-body">${SHORTCUT_GROUPS.map(([g, rows]) => `<section><h3>${escHtml(g)}</h3><dl>${rows.map(([key, what]) => `<dt><kbd>${escHtml(k(key))}</kbd></dt><dd>${escHtml(what)}</dd>`).join('')}</dl></section>`).join('')}</div>
        <p class="shortcuts-note">${escHtml(SINGLE_KEYS_NOTE)}</p>
      </div>`;
      document.body.appendChild(shortcutsEl);
      shortcutsEl.addEventListener('click', (e) => { if (e.target === shortcutsEl || e.target.closest('[data-sc-close]')) closeShortcutsHelp(); });
      shortcutsEl.addEventListener('keydown', (e) => {
        if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); closeShortcutsHelp(); }
        else if (e.key === 'Tab') { e.preventDefault(); shortcutsEl.querySelector('[data-sc-close]').focus(); }
      });
    }
    shortcutsReturn = document.activeElement;
    shortcutsEl.style.display = 'flex';
    shortcutsEl.querySelector('[data-sc-close]').focus({ preventScroll: true });
  }
  function closeShortcutsHelp() {
    if (!shortcutsEl) return;
    shortcutsEl.style.display = 'none';
    if (shortcutsReturn && shortcutsReturn.focus) shortcutsReturn.focus({ preventScroll: true });
  }
  function setupShortcutsHelp() {
    const btn = $('userMenuShortcutsBtn');
    if (btn) btn.addEventListener('click', userMenuAction(() => openShortcutsHelp()));
    document.addEventListener('keydown', (e) => {
      if (e.key !== '?' || e.ctrlKey || e.metaKey || e.altKey || e.defaultPrevented) return;
      if (window.MdwGlobalKeys && !window.MdwGlobalKeys.singleKeysEnabled()) return; // 偏好設定關了單鍵快捷鍵
      const t = e.target;
      if (t && (t.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(t.tagName))) return;
      if ((window.MdwGlobalKeys && window.MdwGlobalKeys.anyDialogOpen())) return; // 有對話框開著時不在後面再開一個
      e.preventDefault();
      openShortcutsHelp();
    });
  }

    return { setupShortcutsHelp };
  }

  const api = { create };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.MdwShortcutsHelp = api;
})(typeof window !== 'undefined' ? window : globalThis);
