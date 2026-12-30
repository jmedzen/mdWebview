/* ================================================================
   mdWebview — 選字小選單（selection-popup.js）

   原 app.js §22 一段：選取經文時跳出的小選單（劃線色點、複製、辭典、搜尋、分享、朗讀、更多），
   點已劃線處時同一個小選單換成「改色／筆記／複製／取消劃線」。
   拆檔規則見 ARCHITECTURE.md §0.1.1。需要的 app.js 工具由 app.js 以 create(host) 傳進來。
   ================================================================ */
(function (root) {
  'use strict';

  function create(host) {
    const { $, annotate, publicNotesOver, openPublicNote, searchInternal, isInternal, pageTitle, HL, QUOTE_CARD_MAX, a11yAnnounce, accountsEnabled, activateSearchPanel, askLoginForNotes, canWriteNotes, citeCopyMod, copyHighlightText, createHighlightFromRange, doPageSearch, ensureDictHeadwords, fallbackCopy, fileShareQuery, findHighlight, hasNote, isHansDisplay, isImeKey, lineAnchors, lookupDictWord, makeQuoteCard, openNoteEditor, openPageSearch, paintedRangeOf, quoteCardLength, recolorHighlight, removeHighlight, revealDictLookupRange, scrollToLine, setDictLookupHighlight, setHlShowEditPopup, shareFileUrl, showToast, state, syncDictToggleVisibility, toggleDictSidebar, ttsPassageFromRange, ttsSetStartMode, ttsStartFromSelection } = host;

  // 選字彈窗的圖示（線條風格，隨文字色）
  const SEL_ICON = (d) => `<svg class="sel-ico" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.4" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${d}</svg>`;
  const SEL_ICONS = {
    copy: SEL_ICON('<rect x="5" y="5" width="8.5" height="8.5" rx="1.5"/><path d="M3 10.5V3.5a1 1 0 011-1h6.5"/>'),
    remove: SEL_ICON('<path d="M3 4.5h10M6.5 4.5V3h3v1.5M4.5 4.5l.7 9h5.6l.7-9"/>'),
    dict: SEL_ICON('<path d="M3 2.5h8.5a1 1 0 011 1V13a.5.5 0 01-.5.5H4.5A1.5 1.5 0 013 12V2.5z"/><path d="M3 12a1.5 1.5 0 011.5-1.5h8"/><path d="M5.5 5h4.5M5.5 7.3h3"/>'),
    search: SEL_ICON('<circle cx="7" cy="7" r="4.3"/><path d="M10.2 10.2l3.3 3.3"/>'),
    share: SEL_ICON('<path d="M8 10V2.5M5 5.3L8 2.3l3 3"/><path d="M4.5 7.5H3.5v6h9v-6h-1"/>'),
    more: SEL_ICON('<circle cx="3.5" cy="8" r="1.1" fill="currentColor" stroke="none"/><circle cx="8" cy="8" r="1.1" fill="currentColor" stroke="none"/><circle cx="12.5" cy="8" r="1.1" fill="currentColor" stroke="none"/>'),
    card: SEL_ICON('<rect x="2.5" y="2.5" width="11" height="11" rx="1.5"/><circle cx="6" cy="6" r="1.2"/><path d="M13.5 10.5 10 7.5l-6 6"/>'),
    cite: SEL_ICON('<path d="M3 4h10M3 7h10M3 10h6"/><path d="M11 10.5c1 0 1.8.6 1.8 1.6S12 14 11 14"/>'),
    note: SEL_ICON('<path d="M10.8 2.7l2.5 2.5L6 12.5l-3 .5.5-3z"/><path d="M9.3 4.2l2.5 2.5"/>'),
    find: SEL_ICON('<path d="M3.5 2.5h6l3 3v8h-9z"/><circle cx="7.5" cy="9" r="2"/><path d="M9 10.5l1.5 1.5"/>'),
    speak: SEL_ICON('<path d="M2.5 6.2v3.6h2.4L8.2 12.6V3.4L4.9 6.2z"/><path d="M10.4 5.8a3.2 3.2 0 010 4.4M12.2 4a5.8 5.8 0 010 8"/>'),
    offline: SEL_ICON('<path d="M3 10V8a5 5 0 0110 0v2"/><rect x="2.5" y="9.5" width="2.6" height="4" rx="1"/><rect x="10.9" y="9.5" width="2.6" height="4" rx="1"/><path d="M8 4.8v4.4M6.4 7.7L8 9.3l1.6-1.6"/>'),
  };

  /** 收起選字小選單；setupSelectionPopup() 建好後換成真的。 */
  let hideSelectionPopup = () => {};
  // 互動網頁裡選的字、按的鍵（page-marks.js）；同樣在 setupSelectionPopup() 建好後換成真的
  let showPageSelection = () => {};
  let showEditPopup = () => {};
  let pageKey = () => {};

  function setupSelectionPopup() {
    let popup = $('selectionSharePopup');
    if (!popup) {
      popup = document.createElement('div');
      popup.id = 'selectionSharePopup';
      popup.className = 'selection-share-popup';
      popup.innerHTML = `
        <button type="button" class="sel-hl-note" id="selectionHlNotePreview" hidden data-no-t2s title="編輯筆記"><span class="sel-hl-note-ico" aria-hidden="true">✎</span><span class="sel-hl-note-text"></span></button>
        <button type="button" class="sel-hl-note sel-hl-public" id="selectionHlPublicBtn" hidden data-no-t2s title="看公開筆記"><span class="annot-tag pub">公開</span><span class="sel-hl-note-text"></span></button>
        <div class="sel-hl">
          <div class="hl-swatches" role="group" aria-label="劃重點">
            <button type="button" class="hl-swatch" data-hl-color="r" title="朱色劃線" aria-label="朱色劃線"><i></i></button>
            <button type="button" class="hl-swatch" data-hl-color="y" title="黃色劃線" aria-label="黃色劃線"><i></i></button>
            <button type="button" class="hl-swatch" data-hl-color="g" title="綠色劃線" aria-label="綠色劃線"><i></i></button>
            <button type="button" class="hl-swatch" data-hl-color="b" title="藍色劃線" aria-label="藍色劃線"><i></i></button>
          </div>
          <span class="sel-hl-label" aria-hidden="true">劃線</span>
        </div>
        <div class="popup-divider hl-divider"></div>
        <div class="sel-actions">
          <button type="button" id="selectionHlNoteBtn" class="hl-edit-only hl-note-btn" title="寫筆記">
            ${SEL_ICONS.note}<span id="selectionHlNoteLabel">筆記</span>
          </button>
          <button type="button" id="selectionHlCopyBtn" class="hl-edit-only" title="複製劃線文字">
            ${SEL_ICONS.copy}<span>複製</span>
          </button>
          <button type="button" id="selectionHlOfflineBtn" class="hl-edit-only" title="把這處劃線存成離線朗讀">
            ${SEL_ICONS.offline}<span>離線</span>
          </button>
          <button type="button" id="selectionHlRemoveBtn" class="hl-edit-only" title="取消這處劃線">
            ${SEL_ICONS.remove}<span>取消劃線</span>
          </button>
          <button type="button" id="selectionAnnotBtn" class="sel-main annot-only" title="寫筆記，可以選公開或只有自己看">
            ${SEL_ICONS.note}<span>筆記</span>
          </button>
          <button type="button" id="selectionCopyBtn" class="sel-main" title="複製選取的文字">
            ${SEL_ICONS.copy}<span>複製</span>
          </button>
          <button type="button" id="selectionDictBtn" class="sel-main" title="在辭典中查詢此詞條">
            ${SEL_ICONS.dict}<span>辭典</span>
          </button>
          <button type="button" id="selectionSearchBtn" class="sel-main" title="在全文庫中搜尋此文字">
            ${SEL_ICONS.search}<span>搜尋</span>
          </button>
          <button type="button" id="selectionInnerSearchBtn" class="sel-main annot-only" title="只在內部測試文章中搜尋此文字">
            ${SEL_ICONS.search}<span>內部搜尋</span>
          </button>
          <button type="button" id="selectionShareBtn" class="sel-main" title="複製帶行號的分享連結">
            ${SEL_ICONS.share}<span id="selectionShareLabel">分享</span>
          </button>
          <button type="button" id="selectionReadBtn" class="sel-main" title="朗讀選取的文字">
            ${SEL_ICONS.speak}<span>朗讀</span>
          </button>
          <div class="popup-divider sel-more-divider"></div>
          <button type="button" id="selectionMoreBtn" class="sel-main" title="更多動作" aria-haspopup="menu" aria-expanded="false" aria-controls="selectionMoreMenu">
            ${SEL_ICONS.more}<span>更多</span>
          </button>
        </div>
        <div class="sel-more-menu" id="selectionMoreMenu" role="menu" hidden>
          <button type="button" role="menuitem" id="selectionHlNoteNewBtn">${SEL_ICONS.note}<span>劃線並寫筆記</span><small class="sel-more-hint" id="selectionHlNoteNewHint" hidden></small></button>
          <button type="button" role="menuitem" id="selectionOfflineBtn">${SEL_ICONS.offline}<span>存成離線朗讀</span></button>
          <div class="sel-more-sep" id="selectionHlNoteSep"></div>
          <button type="button" role="menuitem" id="selectionCardBtn">${SEL_ICONS.card}<span>製作早安圖</span><small class="sel-more-hint" id="selectionCardHint" hidden></small></button>
          <div class="sel-more-sep" id="selectionCardSep"></div>
          <button type="button" role="menuitem" id="selectionCiteBtn">${SEL_ICONS.cite}<span>複製（附出處）</span></button>
          <div class="sel-more-sep" id="selectionFindSep"></div>
          <button type="button" role="menuitem" id="selectionFindBtn">${SEL_ICONS.find}<span>在本篇中尋找</span></button>
        </div>
      `;
      document.body.appendChild(popup);
    }

    const searchBtn = $('selectionSearchBtn');
    const dictBtn = $('selectionDictBtn');
    const shareBtn = $('selectionShareBtn');
    const moreBtn = $('selectionMoreBtn');
    const moreMenu = $('selectionMoreMenu');
    let currentShareUrl = '';
    let currentRange = null;     // 選取範圍（劃線用）
    let editHighlightId = null;  // 點已劃線處叫出彈窗時，那一處的 id
    let currentLineNum = null;
    // 簡體顯示時盡量還原成繁體原文，搜尋框與網址顯示的就是經文原字；
    // 無法還原時保留畫面上的簡體字，由字組比對涵蓋。
    let currentSelectedText = '';
    let currentDisplayText = '';  // 畫面上看到的字（複製用）

    // 觸發來源：桌機滑鼠放開走 mouseup；手機長按選字、拖曳選取把手時頁面
    // 收不到可靠的 mouseup（iOS 拖把手連 touch 事件都沒有），改由 selectionchange
    // 去抖觸發，touchend 為備援。三者共用同一個計時器，不會重複計算。
    const SELECTION_MOUSE_DELAY = 50;
    const SELECTION_CHANGE_DELAY = 300;
    const SELECTION_TOUCH_DELAY = 400;
    let selectionTimer = null;
    let mouseSelecting = false;      // 滑鼠按住拖曳中，交給 mouseup 處理
    let lastInputWasTouch = false;   // 觸控時彈窗放在選取下方，避開系統選單
    let popupTouchGuardUntil = 0;    // 點彈窗按鈕時選取可能先被清掉，暫緩隱藏
    // 手指／滑鼠一碰到彈窗就「釘住」：之後系統才清掉選取（iOS 點選單外會收掉
    // 選取，時間點不一定，可能晚於上面的暫緩時間），也不因此收起彈窗或「更多」。
    // 點彈窗以外、按 Esc、或執行動作時才解除。
    let popupPinned = false;

    function setMoreOpen(open) {
      moreMenu.hidden = !open;
      moreBtn.classList.toggle('active', open);
      moreBtn.setAttribute('aria-expanded', open ? 'true' : 'false');
      if (!open) return;
      updateCardMenuItem();
      {
        const hint = $('selectionHlNoteNewHint');
        hint.textContent = canWriteNotes() ? '' : '登入後可用';
        hint.hidden = canWriteNotes();
      }
      // 「更多」預設往上展開（桌機）／往下展開（觸控），空間不夠就換邊
      moreMenu.classList.remove('up', 'down');
      const pr = popup.getBoundingClientRect();
      const mh = moreMenu.offsetHeight;
      const vv = window.visualViewport;
      const viewTop = vv ? vv.offsetTop : 0;
      const viewBottom = viewTop + (vv ? vv.height : window.innerHeight);
      const roomAbove = pr.top - viewTop - 8;
      const roomBelow = viewBottom - pr.bottom - 8;
      let up = !lastInputWasTouch;
      if (up && roomAbove < mh && roomBelow > roomAbove) up = false;
      if (!up && roomBelow < mh && roomAbove > roomBelow) up = true;
      moreMenu.classList.add(up ? 'up' : 'down');
    }
    const hidePopup = () => {
      popupPinned = false;
      popup.classList.remove('visible');
      setMoreOpen(false);
      if (window.MdwTermCard) window.MdwTermCard.clear(popup);
    };
    hideSelectionPopup = hidePopup;

    // 彈窗放在 range 旁：觸控放下方（避開系統選單），滑鼠放上方
    function placePopupNear(range) {
      const popupWidth = popup.offsetWidth || 280;
      const popupHeight = popup.offsetHeight || 34;
      const rect = range.getBoundingClientRect();
      const rects = range.getClientRects();
      const firstRect = rects.length ? rects[0] : rect;
      const lastRect = rects.length ? rects[rects.length - 1] : rect;

      // 可見範圍以 visualViewport 為準（手機雙指放大時 innerWidth 不等於可見寬度）
      const vv = window.visualViewport;
      const viewLeft = vv ? vv.offsetLeft : 0;
      const viewTop = vv ? vv.offsetTop : 0;
      const viewWidth = vv ? vv.width : window.innerWidth;
      const viewHeight = vv ? vv.height : window.innerHeight;

      let top;
      let left;
      if (lastInputWasTouch) {
        // iOS／Android 的原生選單都在選取上方，彈窗放在最後一行下方，
        // 並留出選取把手的高度；下方不夠時才放到第一行上方。
        const HANDLE_GAP = 28;
        top = lastRect.bottom + HANDLE_GAP;
        left = lastRect.left + lastRect.width / 2 - popupWidth / 2;
        if (top + popupHeight > viewTop + viewHeight - 8) {
          top = firstRect.top - popupHeight - HANDLE_GAP;
        }
      } else {
        // Right above the selection; flip below when there is no room
        top = rect.top - popupHeight - 8;
        left = rect.left + rect.width / 2 - popupWidth / 2;
        if (top < viewTop + 8) top = rect.bottom + 8;
      }

      if (left < viewLeft + 10) left = viewLeft + 10;
      if (left + popupWidth > viewLeft + viewWidth - 10) {
        left = Math.max(viewLeft + 10, viewLeft + viewWidth - popupWidth - 10);
      }
      top = Math.max(viewTop + 4, Math.min(top, viewTop + viewHeight - popupHeight - 4));

      popup.style.top = `${Math.max(0, top + window.scrollY)}px`;
      popup.style.left = `${Math.max(0, left + window.scrollX)}px`;
    }

    function setPopupMode(editId, color) {
      editHighlightId = editId;
      setMoreOpen(false);
      popup.classList.toggle('hl-edit', !!editId);
      // 筆記：已有筆記時在彈窗上方顯示前兩行，點一下就編輯
      const h = editId ? findHighlight(editId) : null;
      const pv = $('selectionHlNotePreview');
      const withNote = hasNote(h);
      // 內部測試文章：這處劃線上別人（或自己）的公開筆記也列出來
      const pubs = h ? publicNotesOver(h) : [];
      const pb = $('selectionHlPublicBtn');
      pb.hidden = !pubs.length;
      pb.dataset.id = pubs.length ? pubs[0].id : '';
      pb.querySelector('.sel-hl-note-text').textContent = pubs.length ? `${pubs[0].author || '已刪除的帳號'}：${pubs[0].body}${pubs.length > 1 ? `\n共 ${pubs.length} 則，點這裡看全部` : ''}` : '';
      popup.classList.toggle('has-note', withNote || pubs.length > 0);
      pv.hidden = !withNote;
      pv.querySelector('.sel-hl-note-text').textContent = withNote ? h.n : '';
      $('selectionHlNoteLabel').textContent = withNote ? '編輯筆記' : '筆記';
      $('selectionHlNoteBtn').title = withNote ? '編輯筆記' : (canWriteNotes() ? '寫筆記' : '登入後可寫筆記');
      popup.querySelectorAll('.hl-swatch').forEach(b => {
        const on = !!editId && b.getAttribute('data-hl-color') === color;
        b.classList.toggle('current', on);
        b.setAttribute('aria-pressed', on ? 'true' : 'false');
      });
    }

    // 點已劃線處：同一個彈窗換成「改色／複製／取消劃線」
    const hlShowEditPopup = (h, range) => {
      popup.classList.toggle('in-page', !!range.page);
      clearTimeout(selectionTimer);
      selectionTimer = null;
      currentRange = null;
      if (window.MdwTermCard) window.MdwTermCard.clear(popup);
      setPopupMode(h.id, h.c);
      popup.classList.toggle('touch', lastInputWasTouch);
      popup.classList.add('visible');
      popupTouchGuardUntil = Date.now() + 700;
      placePopupNear(range);
    };
    setHlShowEditPopup(hlShowEditPopup);
    showEditPopup = (h, range, isTouch) => { lastInputWasTouch = isTouch; hlShowEditPopup(h, range); };
    const scheduleSelectionCheck = (delay) => {
      clearTimeout(selectionTimer);
      selectionTimer = setTimeout(updateSelectionPopup, delay);
    };

    function updateSelectionPopup() {
      selectionTimer = null;
      const selection = window.getSelection();
      const text = selection ? selection.toString().trim() : '';

      if (!text || !state.currentFile || selection.rangeCount === 0) {
        if (!popupPinned && Date.now() >= popupTouchGuardUntil) hidePopup();
        return;
      }

      // Check if the selection is inside markdownBody
      const range = selection.getRangeAt(0);
      const container = $('markdownBody');
      if (!container || !container.contains(range.commonAncestorContainer)) {
        hidePopup();
        return;
      }

      // Get the line number of the start of selection
      const lineNum = getSelectionLineNumber(selection);
      if (!lineNum) {
        hidePopup();
        return;
      }

      currentSelectedText = text;
      currentDisplayText = text;
      const ds = window.mdDisplayScript;
      if (isHansDisplay() && ds && ds.isActive()) {
        const orig = ds.originalTextOfRange(range);
        if (orig && orig.trim()) currentSelectedText = orig.trim();
      }
      currentLineNum = lineNum;
      currentRange = range.cloneRange();

      // 分享連結：經文用英數短連結 /F<碼>L<行>（任何聊天軟體都不會斷）；辭典退回純 ASCII 長連結
      const baseUrl = window.location.origin + window.location.pathname;
      currentShareUrl = shareFileUrl(baseUrl, state.currentFile, lineNum);
      openForSelection(range);
    }

    /**
     * 互動網頁裡選了字（page-marks.js）：同一個小選單，沒有分享行號、朗讀、
     * 離線、早安圖、本篇尋找（都要有經文的行，互動網頁沒有）。sel 為 null＝選取收掉了。
     */
    showPageSelection = (sel) => {
      if (!sel) {
        if (!popup.classList.contains('hl-edit') && !popupPinned && Date.now() >= popupTouchGuardUntil) hidePopup();
        return;
      }
      if (popupPinned && popup.classList.contains('visible') && sel.text === currentDisplayText) return;
      lastInputWasTouch = sel.touch;
      currentSelectedText = currentDisplayText = sel.text;
      currentLineNum = null;
      currentShareUrl = '';
      currentRange = sel.range;
      openForSelection(sel.range);
    };

    /** 在頁面裡按了鍵，外面收不到：小選單開著時才理會。 */
    pageKey = (key) => {
      if (!popup.classList.contains('visible')) return;
      document.dispatchEvent(new KeyboardEvent('keydown', { key: key === 'Escape' ? 'Escape' : 'ContextMenu', bubbles: true, cancelable: true }));
    };

    /** currentRange、currentSelectedText 已設好：把小選單放到選取旁邊。 */
    function openForSelection(range) {
      const text = currentDisplayText;
      setPopupMode(null);
      popup.classList.toggle('in-page', !!range.page);
      popup.classList.toggle('touch', lastInputWasTouch);
      popup.classList.add('visible');
      placePopupNear(range);
      // 選的是一個詞：小選單上方顯示辭典釋義開頭與讀音（term-card.js，UI/UX 報告第 6 項）
      if (window.MdwTermCard) {
        window.MdwTermCard.update(popup, currentSelectedText, {
          openDict: () => dictBtn.click(),
          reposition: () => { if (currentRange && popup.classList.contains('visible')) placePopupNear(currentRange); },
        });
      }
      {
        const brief = text.length > 12 ? text.slice(0, 12) + '…' : text;
        a11yAnnounce(lastInputWasTouch
          ? `已選取「${brief}」，可劃線、分享或查辭典，選單在頁面最後`
          : `已選取「${brief}」，按 Alt+M 開啟劃線、分享、辭典選單`);
      }
    }

    document.addEventListener('pointerdown', (e) => {
      if (popup.contains(e.target)) {
        if (popup.classList.contains('visible')) popupPinned = true;
        return;
      }
      popupPinned = false;
      lastInputWasTouch = e.pointerType === 'touch' || e.pointerType === 'pen';
      mouseSelecting = e.pointerType === 'mouse' && e.button === 0;
    }, true);

    document.addEventListener('mouseup', (e) => {
      mouseSelecting = false;
      // 點彈窗裡的按鈕（例如「更多」）不重新計算選取，否則選單會被收起
      if (popup.contains(e.target)) return;
      // Small timeout to let selection clear/update
      scheduleSelectionCheck(lastInputWasTouch ? SELECTION_TOUCH_DELAY : SELECTION_MOUSE_DELAY);
    });

    document.addEventListener('touchend', (e) => {
      if (popup.contains(e.target)) return;
      lastInputWasTouch = true;
      mouseSelecting = false;
      scheduleSelectionCheck(SELECTION_TOUCH_DELAY);
    }, { passive: true });

    document.addEventListener('selectionchange', () => {
      const selection = window.getSelection();
      if (!selection || selection.isCollapsed) {
        clearTimeout(selectionTimer);
        selectionTimer = null;
        if (!popupPinned && Date.now() >= popupTouchGuardUntil) hidePopup();
        return;
      }
      if (mouseSelecting) return;
      // 已釘住且選取文字沒變（系統只是重整選取）：不重畫，免得「更多」被收起
      if (popupPinned && selection.toString().trim() === currentDisplayText) return;
      // 選取仍在變動（拖曳把手中）：先藏起來，停手後再依新位置顯示
      hidePopup();
      scheduleSelectionCheck(SELECTION_CHANGE_DELAY);
    });

    // 觸碰彈窗按鈕時，系統可能在 click 前先清掉選取；暫緩隱藏讓 click 能送達
    popup.addEventListener('touchstart', () => {
      if (popup.classList.contains('visible')) popupPinned = true;
      popupTouchGuardUntil = Date.now() + 800;
    }, { passive: true });

    // Prevent selection from clearing when clicking the popup button
    popup.addEventListener('mousedown', (e) => {
      e.preventDefault();
      e.stopPropagation();
    });

    // 0. 劃重點：選字時點色點＝劃線；點已劃線處時點色點＝改色
    popup.querySelectorAll('.hl-swatch').forEach(btn => {
      btn.addEventListener('click', () => {
        const color = btn.getAttribute('data-hl-color');
        if (editHighlightId) {
          recolorHighlight(editHighlightId, color);
          setPopupMode(editHighlightId, color);
          return;
        }
        const range = currentRange;
        hidePopup();
        if (!range) return;
        const id = createHighlightFromRange(range, color, { quiet: canWriteNotes() });
        if (id) {
          const sel = window.getSelection();
          if (sel) sel.removeAllRanges();
        }
        currentRange = null;
        // 劃完直接打開筆記輸入框（手機下方編輯框、桌機小卡），2026-12-03 使用者指定。
        // 不想寫：Esc、取消或點別處關掉，劃線照留。訪客不能寫筆記：改顯示這處劃線的彈窗（改色／筆記／複製／取消）。
        const h = id ? findHighlight(id) : null;
        const painted = id ? paintedRangeOf(id) : null;
        if (!h) return;
        if (canWriteNotes()) openNoteEditor(id, painted);
        else if (painted && hlShowEditPopup) hlShowEditPopup(h, painted);
      });
    });
    $('selectionHlPublicBtn').addEventListener('click', (e) => {
      const id = Number(e.currentTarget.dataset.id);
      hidePopup();
      if (id) openPublicNote(id);
    });
    // 內部測試文章的筆記（internal-notes.js）；其他文章看不到這個鈕
    $('selectionAnnotBtn').addEventListener('click', () => {
      const range = currentRange;
      hidePopup();
      const sel = window.getSelection();
      if (sel) sel.removeAllRanges();
      currentRange = null;
      if (range) annotate(range);
    });
    const openNoteFromPopup = () => {
      const id = editHighlightId;
      hidePopup();
      if (id) openNoteEditor(id, paintedRangeOf(id));
    };
    $('selectionHlNoteBtn').addEventListener('click', openNoteFromPopup);
    $('selectionHlNotePreview').addEventListener('click', openNoteFromPopup);
    $('selectionHlNoteNewBtn').addEventListener('click', () => {
      if (!canWriteNotes()) { hidePopup(); askLoginForNotes(); return; }
      const range = currentRange;
      hidePopup();
      if (!range) return;
      const id = createHighlightFromRange(range, HL.COLORS[0]);
      const sel = window.getSelection();
      if (sel) sel.removeAllRanges();
      currentRange = null;
      if (id) openNoteEditor(id, paintedRangeOf(id));
    });
    $('selectionHlCopyBtn').addEventListener('click', () => {
      if (editHighlightId) copyHighlightText(editHighlightId);
      hidePopup();
    });
    // 存成離線朗讀：選取的這段，或點到的這處劃線
    $('selectionOfflineBtn').addEventListener('click', () => {
      const r = currentRange;
      hidePopup();
      if (r) ttsPassageFromRange(r);
    });
    $('selectionHlOfflineBtn').addEventListener('click', () => {
      const id = editHighlightId;
      hidePopup();
      const r = id ? paintedRangeOf(id) : null;
      if (r) ttsPassageFromRange(r);
    });
    $('selectionHlRemoveBtn').addEventListener('click', () => {
      if (editHighlightId) removeHighlight(editHighlightId);
      setPopupMode(null);
      hidePopup();
    });

    // 內部測試文章：只搜尋內部文章（internal-library.js）
    $('selectionInnerSearchBtn').addEventListener('click', () => {
      const q = stripEdgePunct(currentSelectedText);
      if (!q) return;
      hidePopup();
      const sel = window.getSelection();
      if (sel) sel.removeAllRanges();
      searchInternal(q);
    });

    // 1. 全文庫搜尋按鈕
    searchBtn.addEventListener('click', () => {
      if (!currentSelectedText) return;
      hidePopup();

      let rawSelected = (currentSelectedText || '').trim();
      rawSelected = rawSelected.replace(/^[「『（("“'‘【《〈`*=_~#\s]+|[」』）)"”'’】》〉`*=_~#\s，、。；：！？!?.,;:]+$/g, '').trim();
      const searchInput = $('globalSearchInput');
      if (searchInput) searchInput.focus();
      activateSearchPanel(rawSelected);
    });

    // 2. 辭典查詢按鈕
    dictBtn.addEventListener('click', async () => {
      if (!currentSelectedText) return;
      const selectedText = currentSelectedText; // capture before popup hides
      // 先記下選取範圍：彈窗收起、系統清掉選取後，經文中的詞仍要保持標示
      let lookupRange = null;
      try {
        const sel = window.getSelection();
        if (sel && sel.rangeCount && !sel.isCollapsed) lookupRange = sel.getRangeAt(0).cloneRange();
      } catch (_) { /* ignore */ }
      if (!lookupRange && currentRange && !currentRange.page) lookupRange = currentRange.cloneRange ? currentRange.cloneRange() : currentRange;
      hidePopup();

      // Enable dictionary and open right sidebar
      if (!state.dictionaryEnabled) {
        state.dictionaryEnabled = true;
        syncDictToggleVisibility();
      }
      toggleDictSidebar(true);

      // Ensure dict headwords are loaded before searching
      await ensureDictHeadwords();

      let rawSelected = (selectedText || '').trim();
      rawSelected = rawSelected.replace(/^[「『（("“'‘【《〈`*=_~#\s]+|[」』）)"”'’】》〉`*=_~#\s，、。；：！？!?.,;:]+$/g, '').trim();
      setDictLookupHighlight(lookupRange);
      // 不把焦點移到搜尋框：手機會跳出鍵盤蓋住釋義，桌機則會讓 Esc／點框邏輯誤判
      try { window.getSelection()?.removeAllRanges(); } catch (_) { /* ignore */ }
      await lookupDictWord(rawSelected);
      // 等抽屜滑上來再判斷被查的詞有沒有被擋住
      if (lookupRange) setTimeout(() => revealDictLookupRange(lookupRange), 320);
    });

    // 3. 複製／附出處複製／分享／本行連結／本篇尋找
    const stripEdgePunct = (t) => (t || '').trim()
      .replace(/^[「『（("“'‘【《〈`*=_~#\s]+|[」』）)"”'’】》〉`*=_~#\s，、。；：！？!?.,;:]+$/g, '').trim();

    function writeClipboard(text, okMsg) {
      const ok = () => showToast(okMsg, 'success');
      const fail = () => showToast('❌ 複製失敗', 'error');
      if (navigator.clipboard && navigator.clipboard.writeText) {
        navigator.clipboard.writeText(text).then(ok).catch(() => { if (fallbackCopy(text)) ok(); else fail(); });
      } else if (fallbackCopy(text)) ok();
      else fail();
    }

    $('selectionCopyBtn').addEventListener('click', () => {
      if (!currentDisplayText) return;
      const text = currentDisplayText;
      hidePopup();
      writeClipboard(text, '已複製');
    });

    // 製作早安圖：只在有帳號系統的網站顯示；沒登入標「登入後可用」，太長標字數
    function updateCardMenuItem() {
      const btn = $('selectionCardBtn');
      const hint = $('selectionCardHint');
      const sep = $('selectionCardSep');
      if (!btn) return;
      const show = accountsEnabled() && !editHighlightId;
      btn.hidden = !show;
      if (sep) sep.hidden = !show;
      if (!show) return;
      const len = quoteCardLength(currentSelectedText);
      const tooLong = len > QUOTE_CARD_MAX;
      btn.disabled = tooLong;
      btn.setAttribute('aria-disabled', tooLong ? 'true' : 'false');
      const text = tooLong ? `選取太長（${len}／${QUOTE_CARD_MAX} 字）` : (state.account.user ? '' : '登入後可用');
      hint.textContent = text;
      hint.hidden = !text;
    }

    $('selectionCardBtn').addEventListener('click', () => {
      const text = currentSelectedText;
      if (!text || !state.currentFile) return;
      if (quoteCardLength(text) > QUOTE_CARD_MAX) return;
      const sel = { path: state.currentFile, line: currentLineNum || null, text };
      hidePopup();
      const s = window.getSelection();
      if (s) s.removeAllRanges();
      makeQuoteCard(sel);
    });

    // 附出處：打開「引用複製」面板 → cite-copy.js
    $('selectionCiteBtn').addEventListener('click', () => {
      if (!currentDisplayText || !currentRange) return;
      const ds = window.mdDisplayScript;
      const hans = !currentRange.page && isHansDisplay() && ds && ds.isActive();
      const inner = isInternal(state.currentFile);
      if (inner || currentRange.page) {
        // 互動網頁與內部測試文章：不查 CBETA，篇名與標題都是畫面上現成的
        const sel = currentRange.sel;
        const baseUrl = window.location.origin + window.location.pathname;
        const heading = currentRange.page ? (sel && sel.where) || '' : (window.MdwSectionLabel ? window.MdwSectionLabel.at(currentLineNum) : '');
        const c = { file: state.currentFile, line: currentLineNum, text: currentDisplayText, original: currentSelectedText, url: currentShareUrl || shareFileUrl(baseUrl, state.currentFile), convert: hans ? t => ds.toContent(t) : null,
          local: { title: currentRange.page ? pageTitle() : '', heading, draft: inner, page: !!currentRange.page } };
        hidePopup();
        citeCopyMod().openCite(c);
        return;
      }
      const pre = window.MdwCiteCopy.textBefore(currentRange, $('markdownBody'), r => (hans && ds.originalTextOfRange(r)) || r.toString());
      const sel = { file: state.currentFile, line: currentLineNum, text: currentDisplayText, original: currentSelectedText, pre, url: currentShareUrl, convert: hans ? t => ds.toContent(t) : null };
      hidePopup();
      citeCopyMod().openCite(sel);
    });

    // 分享：直接複製帶行號的連結（不叫系統分享面板），並把網址列與畫面定位到那一行
    shareBtn.addEventListener('click', () => {
      if (!currentShareUrl) return;
      // 不能再 decode：decode 會把 %20、%26、%23 還原，貼到聊天軟體就被截斷或解析錯誤
      const shareUrl = currentShareUrl;
      // Capture now: the async clipboard path below runs after the user may have
      // selected another line, and the toast must name the line actually copied.
      const shareLineNum = currentLineNum;
      hidePopup();

      // Update address bar with the line number
      if (state.currentFile && shareLineNum) {
        history.pushState(null, '', window.location.pathname + fileShareQuery(state.currentFile, shareLineNum));
        scrollToLine(shareLineNum);
      }
      writeClipboard(shareUrl, `✓ 已複製第 ${shareLineNum} 行分享連結`);
    });

    // 朗讀選取的文字（在點擊的同步呼叫內解鎖 audio：iOS 的要求）
    $('selectionReadBtn').addEventListener('click', () => {
      const r = currentRange;
      hidePopup();
      if (r) { ttsSetStartMode('selection'); ttsStartFromSelection(r); }
    });

    $('selectionFindBtn').addEventListener('click', () => {
      const q = stripEdgePunct(currentSelectedText);
      if (!q) return;
      hidePopup();
      const sel = window.getSelection();
      if (sel) sel.removeAllRanges();
      openPageSearch();
      const input = $('pageSearchInput');
      if (input) input.value = q;
      doPageSearch(q);
    });

    moreBtn.addEventListener('click', () => {
      popupTouchGuardUntil = Date.now() + 800;
      setMoreOpen(moreMenu.hidden);
    });

    // 選字彈窗的鍵盤與 VoiceOver：Alt+M（或選單鍵）把焦點移進彈窗；在彈窗裡按 Esc 收起並回到選取處
    popup.setAttribute('role', 'toolbar');
    popup.setAttribute('aria-label', '選取文字的動作');
    let selectionReturnEl = null;
    document.addEventListener('keydown', (e) => {
      const visible = popup.classList.contains('visible');
      if (visible && ((e.altKey && e.code === 'KeyM') || e.key === 'ContextMenu') && !popup.contains(document.activeElement)) {
        const first = [...popup.querySelectorAll('button')].find(b => b.getClientRects().length);
        if (first) {
          e.preventDefault();
          popupPinned = true; // 焦點移入後選取可能被瀏覽器收掉，彈窗仍要留著
          const r = currentRange;
          const node = r && r.startContainer && (r.startContainer.nodeType === 1 ? r.startContainer : r.startContainer.parentElement);
          selectionReturnEl = node && node.closest && node.closest('p, li, h1, h2, h3, h4, h5, h6, blockquote, td, th, dd, dt');
          first.focus();
        }
        return;
      }
      if (e.key === 'Escape' && visible && !isImeKey(e)) {
        const hadFocus = popup.contains(document.activeElement);
        e.preventDefault(); // 一次只收選字工具列，不連帶關掉其他面板
        hidePopup();
        if (hadFocus && selectionReturnEl && selectionReturnEl.isConnected) {
          if (!selectionReturnEl.hasAttribute('tabindex')) selectionReturnEl.setAttribute('tabindex', '-1');
          selectionReturnEl.focus({ preventScroll: true });
        } else if (hadFocus && currentRange && currentRange.page) currentRange.focusBack();
      }
    }, true); // capture：選字工具列浮在最上層，Esc 要比全站的 Esc 處理早一步

    // Close popup on mousedown anywhere else
    document.addEventListener('mousedown', (e) => {
      if (!popup.contains(e.target)) {
        hidePopup();
      }
    });
  }

  function getSelectionLineNumber(selection) {
    if (!selection || selection.rangeCount === 0) return null;
    const range = selection.getRangeAt(0);
    const startContainer = range.startContainer;
    
    const cachedLineAnchors = lineAnchors();
    if (cachedLineAnchors.length === 0) return null;
    
    let low = 0;
    let high = cachedLineAnchors.length - 1;
    let bestAnchor = null;

    // Binary search to find the closest preceding or containing anchor in O(log N) comparisons
    while (low <= high) {
      const mid = (low + high) >> 1;
      const anchor = cachedLineAnchors[mid];
      const rel = anchor.compareDocumentPosition(startContainer);
      
      if (anchor === startContainer || 
          (rel & Node.DOCUMENT_POSITION_CONTAINED_BY) || 
          (rel & Node.DOCUMENT_POSITION_FOLLOWING)) {
        bestAnchor = anchor;
        low = mid + 1; // Look for a closer preceding anchor
      } else {
        high = mid - 1; // Anchor is after the selection start point
      }
    }
    
    return bestAnchor ? parseInt(bestAnchor.getAttribute('data-line')) : null;
  }

    return { setupSelectionPopup, hideSelectionPopup: () => hideSelectionPopup(), showPageSelection: (s) => showPageSelection(s), showEditPopup: (h, r, t) => showEditPopup(h, r, t), pageKey: (k) => pageKey(k) };
  }

  const api = { create };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.MdwSelectionPopup = api;
})(typeof window !== 'undefined' ? window : globalThis);
