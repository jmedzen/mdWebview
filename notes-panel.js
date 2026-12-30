/* ================================================================
   mdWebview — 本篇筆記側欄與書籤抽屜（notes-panel.js）

   原 app.js §17b 後段與 §21.7 中段：寬螢幕右側的本篇筆記側欄（筆記／書籤／歷程／離線分頁），
   手機的書籤與歷程抽屜，以及兩邊共用一份 DOM 的搬移（placeLibraryBody、placeNotesBody）。
   拆檔規則見 ARCHITECTURE.md §0.1.1。需要的 app.js 工具由 app.js 第一次用到時
   以 create(host) 傳進來（host 列在下方 const {...} = host）。
   ================================================================ */
(function (root) {
  'use strict';

  function create(host) {
    const { notesTarget, notesTitle, $, $$, HL, SIDE_TABS, STORAGE_KEYS, TOAST_ACTION_MIN_MS, confirmRemoveBookmarkHighlights, escHtml, findHighlight, flashHighlight, handleHighlightLibraryClick, hasNote, highlightMatches, highlightsOf, hlRt, isLibraryFileMissing, isMobileBrowser, isTtsTypingTarget, libraryHighlightsHtml, libraryUi, noteFilterActive, noteFilterKey, noteFilterNotesOnly, noteFilterOk, noteUi, noteUseSheet, notesPanel, notesPanelWidth, openFile, openHighlightInReader, openNoteEditor, pageMarks, paintedRangeOf, persistLibrary, removeHighlightsOfFiles, renderBookmarksList, renderOfflinePane, renderOfflinePanes, renderRecentFilesList, renderSyncStatus, restoreReadProgress, scheduleHighlightPaint, scrollToLine, showToast, state, storage, toggleDictSidebar, toggleNoteFilterNotes, updateBookmarkButtonUI } = host;

  // ── 本篇筆記側欄（第二期，方案 B）：寬螢幕（桌機、iPad 橫向）右側列出本篇所有劃線與筆記 ──
  // 依經文順序；點卡片跳到那處劃線；捲動經文時目前讀到的那一張亮起。手機與直向平板不顯示（用書庫抽屜）。
  // 2026-12：右上角整合，書籤與歷程也併進這個側欄（三個分頁：notes／bookmarks／recent），同一顆按鈕。

  /** 夠寬才有側欄：和筆記小卡同一個判斷（手機、直向平板用下方編輯框）。 */
  function notesPanelAllowed() {
    return !noteUseSheet() && window.innerWidth > 768;
  }

  // 對讀時列正在讀的那一篇（split-view.js notesTarget）：第一篇、沒在對讀時是 null，照原本的做
  const targetFile = () => { const t = notesTarget(); return t ? t.file : state.currentFile; };
  // 劃線向那一篇要，不看這邊的副本：單機模式沒有 storage 同步，剛劃的這邊還不知道
  const targetList = () => { const t = notesTarget(), f = targetFile(); return t && t.notes ? t.notes.list() : f ? highlightsOf(f) : []; };
  // 「在哪一科」要從那一篇畫面上的標題找
  const labels = () => { const t = notesTarget(); return t ? t.notes && t.notes.labels() : window.MdwSectionLabel; };
  const isLost = (id) => { const t = notesTarget(); return t ? !!(t.notes && t.notes.isLost(id)) : !!hlRt.lost[id]; };
  /** 互動網頁：這處劃線的字目前沒有顯示在頁面上（例如正在看別的譯本）。 */
  const isAway = (id) => { const t = notesTarget(); return t ? !!(t.notes && t.notes.isAway(id)) : pageMarks().isAway(id); };
  /** 正在讀的那一篇換了：重畫列表與數字。 */
  function refreshTarget() {
    const el = $('notesPanelWhich'), title = notesTitle();
    if (el) { el.textContent = title; el.hidden = !title; }
    if ($('notesPanel')) notesChanged();
  }

  /** 筆記或劃線改了：記號、大綱、側欄、心智圖都更新（同一個畫面只做一次）。 */
  function notesChanged() {
    if (notesPanel.raf) return;
    notesPanel.raf = requestAnimationFrame(() => {
      notesPanel.raf = 0;
      syncNotesPanelBtn();
      if (notesPaneShown()) renderNotesPanel();
      document.dispatchEvent(new CustomEvent('mdw:notes-changed', { detail: { file: state.currentFile } }));
    });
  }

  function syncNotesPanelBtn() {
    const btn = $('notesPanelBtn');
    // 寬螢幕一律有側欄鈕（書籤、歷程不必開著經文）；本篇筆記分頁沒開經文時顯示提示
    const ok = !!HL && notesPanelAllowed();
    placeLibraryBody(ok);
    placeNotesBody(!!HL && !ok);
    // 書籤與歷程在寬螢幕改由側欄進入，選單不重複列；手機、直向平板仍從選單開抽屜
    const libBtn = $('userMenuLibraryBtn');
    if (libBtn) libBtn.hidden = ok;
    const n = HL ? targetList().filter(hasNote).length : 0;
    if (btn) {
      btn.hidden = !ok;
      btn.classList.toggle('active', ok && notesPanel.open);
      btn.setAttribute('aria-expanded', ok && notesPanel.open ? 'true' : 'false');
      const badge = btn.querySelector('.notes-btn-count');
      if (badge) { badge.textContent = ok && n ? String(n > 99 ? '99+' : n) : ''; badge.hidden = !(ok && n); }
    }
    syncSidePanelCounts(n);
    if (!ok && notesPanel.open) toggleNotesPanel(false, true);
    else if (ok && notesPanel.open && notesPanel.tab === 'notes') renderNotesPanel();
    else if (ok && !notesPanel.open && notesPanel.wantOpen && state.currentFile && !state.dictSidebarOpen) toggleNotesPanel(true, true);
  }

  /**
   * 右側欄與手機書籤抽屜分頁上的數字（本篇筆記／書籤／歷程／離線）一律走這裡：
   * 0 不顯示（空的 <small> 由 CSS 藏起來），超過 99 顯示「99+」，完整數字放在 title。
   * 樣式見 style.css「.library-tab small」。
   */
  function setTabCount(id, n) {
    const el = typeof id === 'string' ? $(id) : id;
    if (!el) return;
    const v = Math.max(0, Number(n) || 0);
    el.textContent = v ? (v > 99 ? '99+' : String(v)) : '';
    if (v > 99) el.title = String(v); else el.removeAttribute('title');
  }

  function syncSidePanelCounts(noteN) {
    const set = setTabCount;
    set('spCountNotes', noteN);
    set('libraryCountNotes', noteN);
    set('spCountBookmarks', (state.bookmarks || []).length);
    set('spCountRecent', (state.recentFiles || []).length);
  }

  // 書籤與歷程的內容（篩選、繼續閱讀、列表、清除）只有一份 DOM：寬螢幕搬進側欄，窄螢幕搬回抽屜。
  // 元素連同事件一起搬，renderLibrary() 不必知道自己在哪裡。
  let libraryBodyNodes = null;
  let libraryBodyInPanel = false;
  function placeLibraryBody(inPanel) {
    const drawer = $('libraryDrawer');
    const pane = $('notesPanelLib');
    if (!drawer || !pane || inPanel === libraryBodyInPanel) return;
    if (!libraryBodyNodes) {
      libraryBodyNodes = [drawer.querySelector('.library-tools'), $('libraryNoteBar'), $('libraryResumeBtn'), $('librarySyncStatus'), $('libraryList'), drawer.querySelector('.library-foot')].filter(Boolean);
    }
    if (inPanel && isLibraryDrawerOpen()) closeLibrary(false);
    const host = inPanel ? pane : drawer;
    for (const el of libraryBodyNodes) host.appendChild(el);
    const list = $('libraryList');
    if (list) {
      if (inPanel) list.removeAttribute('role');
      else list.setAttribute('role', 'tabpanel');
    }
    libraryBodyInPanel = inPanel;
  }

  // 手機、直向平板沒有右側欄：本篇筆記（搜尋、只看筆記、卡片列表）搬進書籤抽屜，當第一個分頁。
  // 同樣只有一份 DOM，連同事件一起搬；寬螢幕搬回側欄。
  let notesBodyNodes = null;
  let notesBodyInDrawer = false;
  function placeNotesBody(inDrawer) {
    const pane = $('libraryNotesPane');
    const home = $('notesPanelNotes');
    const tab = $('libraryTabNotes');
    if (!pane || !home || inDrawer === notesBodyInDrawer) return;
    if (!notesBodyNodes) notesBodyNodes = Array.from(home.children);
    const host = inDrawer ? pane : home;
    for (const el of notesBodyNodes) host.appendChild(el);
    if (tab) tab.hidden = !inDrawer;
    notesBodyInDrawer = inDrawer;
    notesPanel.key = '';
    if (isLibraryDrawerOpen()) renderLibrary();
  }

  /** 本篇筆記列表此刻看得到（寬螢幕側欄的筆記分頁，或手機抽屜的筆記分頁）。 */
  function notesPaneShown() {
    if (notesBodyInDrawer) return isLibraryDrawerOpen() && libraryUi.tab === 'notes';
    return notesPanel.open && notesPanel.tab === 'notes';
  }

  /** 切換側欄分頁；focusTab：鍵盤操作時把焦點留在分頁上。 */
  function setSidePanelTab(tab, focusTab) {
    if (!SIDE_TABS.includes(tab)) return;
    notesPanel.tab = tab;
    try { localStorage.setItem('mdw-side-tab-v1', tab); } catch (_) { /* 私密模式 */ }
    if (tab !== 'notes' && libraryUi.tab !== tab) { libraryUi.tab = tab; saveLibraryPrefs(); }
    renderSidePanel();
    if (focusTab) {
      const t = $({ notes: 'spTabNotes', bookmarks: 'spTabBookmarks', recent: 'spTabRecent', offline: 'spTabOffline' }[tab]);
      if (t) t.focus();
    }
  }

  function renderSidePanel() {
    const tab = notesPanel.tab;
    for (const [id, t] of [['spTabNotes', 'notes'], ['spTabBookmarks', 'bookmarks'], ['spTabRecent', 'recent'], ['spTabOffline', 'offline']]) {
      const el = $(id);
      if (!el) continue;
      el.setAttribute('aria-selected', tab === t ? 'true' : 'false');
      el.tabIndex = tab === t ? 0 : -1;
    }
    const notesPane = $('notesPanelNotes');
    const libPane = $('notesPanelLib');
    if (notesPane) notesPane.hidden = tab !== 'notes';
    const offPane = $('notesPanelOffline');
    if (offPane) offPane.hidden = tab !== 'offline';
    if (libPane) {
      libPane.hidden = tab === 'notes' || tab === 'offline';
      libPane.setAttribute('aria-labelledby', tab === 'recent' ? 'spTabRecent' : 'spTabBookmarks');
    }
    if (!notesPanel.open) return;
    if (tab === 'notes') { notesPanel.key = ''; renderNotesPanel(); }
    else if (tab === 'offline') renderOfflinePane(offPane);
    else {
      if (libraryUi.tab !== tab) libraryUi.tab = tab;
      renderLibrary();
    }
  }

  /** 從別處（選單、「查看找不到原處的劃線」）直接打開側欄某一頁。 */
  function openSidePanel(tab) {
    if (tab) setSidePanelTab(tab);
    toggleNotesPanel(true);
  }

  /** auto：版面或換篇自動開關，不改讀者的偏好。 */
  function toggleNotesPanel(force, auto) {
    const panel = $('notesPanel');
    if (!panel) return;
    const want = typeof force === 'boolean' ? force : !notesPanel.open;
    const open = want && notesPanelAllowed();
    notesPanel.open = open;
    panel.classList.toggle('collapsed', !open);
    panel.setAttribute('aria-hidden', open ? 'false' : 'true');
    if (open) {
      // 和辭典共用右側：一次只開一個
      if (state.dictSidebarOpen) toggleDictSidebar(false);
      const left = $('sidebar');
      if (left && !left.classList.contains('collapsed') &&
          window.innerWidth - left.getBoundingClientRect().width - notesPanelWidth() < 520) {
        left.classList.add('collapsed');
        state.sidebarCollapsed = true;
      }
      renderSidePanel();
    }
    if (!auto) {
      notesPanel.wantOpen = open;
      try { localStorage.setItem('mdw-notes-panel-v1', open ? '1' : '0'); } catch (_) { /* 私密模式 */ }
    }
    if (!auto) syncNotesPanelBtn();
    else {
      const btn = $('notesPanelBtn');
      if (btn) { btn.classList.toggle('active', open); btn.setAttribute('aria-expanded', open ? 'true' : 'false'); }
    }
  }

  /** 劃線在哪一科或哪個小標題底下（UI/UX 報告第 3 項）；找不到時照舊寫行號。 */
  function npWhere(h) {
    const SL = labels();
    const w = SL ? SL.of(h) : '';
    return w || HL.placeText(h.filePath, h.line);
  }

  function notesPanelCardHtml(h, lost) {
    const note = hasNote(h);
    return `<li class="np-card${note ? ' has-note' : ''}${lost ? ' is-lost' : ''}" data-np-id="${escHtml(h.id)}" data-color="${escHtml(h.c)}">`
      + `<button type="button" class="np-go" data-np-go="${escHtml(h.id)}" title="${lost ? '找不到原處' : '到這處劃線'}">`
      + `<span class="np-line" data-no-t2s title="${HL.placeText(h.filePath, h.line)}">${escHtml(npWhere(h))}${lost ? '・找不到原處' : (isAway(h.id) ? '・目前沒有顯示' : '')}</span>`
      + `<span class="np-quote">${escHtml(h.q)}</span></button>`
      + (note ? `<div class="np-note" data-no-t2s>${escHtml(h.n)}</div>` : '')
      + `<div class="np-acts"><button type="button" class="np-edit" data-np-edit="${escHtml(h.id)}">${note ? '編輯筆記' : '寫筆記'}</button></div>`
      + '</li>';
  }

  /** force：手機抽屜剛要打開（還沒加上 .open）時也要先畫好。 */
  function renderNotesPanel(force) {
    const panel = $('notesPanel');
    if (!panel || (!force && !notesPaneShown())) return;
    const fp = targetFile();
    const all = targetList();
    const q = notesPanel.q.trim().toLowerCase();
    // 篩選（顏色、只看筆記、日期）在 notes-export.js；這裡和文字搜尋並用
    const list = all.filter(h => noteFilterOk(h) && (!q || highlightMatches(h, q)));
    const SL = labels();
    if (SL && all.length) SL.rememberAll(all);
    const key = `${fp}|${host.publicNoteCount()}|${q}|${noteFilterKey()}|${SL ? SL.count() : 0}|${all.map(h => `${h.id}:${h.c}:${h.line}:${h.ts}:${h.nAt || 0}:${isLost(h.id) ? 1 : 0}${isAway(h.id) ? 1 : 0}${pageMarks().isPage(fp) ? npWhere(h) : ''}`).join(',')}`;
    const pubN = host.publicNoteCount(); // 內部測試文章的公開筆記：在文章的「筆記」清單裡
    const pubHtml = pubN ? `<button type="button" class="np-public" data-np-public>這一篇還有 ${pubN} 則公開筆記，看全部</button>` : '';
    const noteN = all.filter(hasNote).length;
    const shown = noteFilterActive() && list.length !== all.length ? `顯示 ${list.length}／` : '';
    $('notesPanelCount').textContent = all.length ? `${shown}${all.length} 處劃線・${noteN} 則筆記` : '';
    if (key === notesPanel.key) { syncNotesPanelHere(); return; }
    notesPanel.key = key;
    const box = $('notesPanelList');
    if (!fp) {
      box.innerHTML = '<div class="np-empty">開啟一篇經文後，這裡會列出本篇的劃線與筆記。<br>書籤與閱讀歷程在上方分頁。</div>';
      return;
    }
    if (!all.length) {
      box.innerHTML = pubHtml + '<div class="np-empty">這一篇還沒有劃線。<br>選字後點色點即可劃線，點已劃線處可寫筆記。</div>';
      return;
    }
    if (!list.length) {
      const onlyNotes = noteFilterNotesOnly() && !q && noteN === 0;
      box.innerHTML = `<div class="np-empty">${onlyNotes ? '這一篇還沒有筆記。點已劃線處的「筆記」即可寫。' : (noteFilterActive() && !q ? '沒有符合篩選的劃線。' : '沒有符合的劃線或筆記。')}</div>`;
      return;
    }
    const found = list.filter(h => !isLost(h.id));
    const lost = list.filter(h => isLost(h.id));
    let html = `${pubHtml}<ol class="np-list">${found.map(h => notesPanelCardHtml(h, false)).join('')}</ol>`;
    if (lost.length) html += `<div class="np-lost-head">找不到原處（${lost.length}）</div><ol class="np-list">${lost.map(h => notesPanelCardHtml(h, true)).join('')}</ol>`;
    box.innerHTML = html;
    notesPanel.here = null;
    syncNotesPanelHere();
  }

  /** 捲動經文時：目前讀到的那一處（畫面上方三分之一處以上最後一處）亮起，必要時把卡片捲進側欄。 */
  function syncNotesPanelHere() {
    if (!notesPanel.open && !notesBodyInDrawer) return;
    const box = $('notesPanelList');
    if (!box) return;
    const t = notesTarget(), id = t ? t.notes && t.notes.here() : noteHere();
    if (Date.now() < (notesPanel.pinUntil || 0) && notesPanel.here) { markNotesPanelHere(notesPanel.here); return; }
    markNotesPanelHere(id || null);
  }

  /** 目前讀到的那一處劃線。 */
  function noteHere() {
    const mark = window.innerHeight / 3;
    let here = null, firstBelow = null;
    for (const p of hlRt.painted) {
      const r = p.range.getBoundingClientRect();
      if (!r.height && !r.width) continue;
      if (r.top <= mark) { if (!here || r.top >= here.top) here = { id: p.id, top: r.top }; }
      else if (!firstBelow || r.top < firstBelow.top) firstBelow = { id: p.id, top: r.top };
    }
    return (here || firstBelow || {}).id || null;
  }

  function markNotesPanelHere(id) {
    const box = $('notesPanelList');
    if (!box) return;
    if (id === notesPanel.here && box.querySelector('.np-card.is-here')) return;
    notesPanel.here = id;
    box.querySelectorAll('.np-card.is-here').forEach(el => el.classList.remove('is-here'));
    if (!id) return;
    const card = box.querySelector(`.np-card[data-np-id="${CSS.escape(id)}"]`);
    if (!card) return;
    card.classList.add('is-here');
    const cr = card.getBoundingClientRect(), br = box.getBoundingClientRect();
    if (cr.top < br.top || cr.bottom > br.bottom) box.scrollTop += cr.top - br.top - 12;
  }

  /** 側欄裡點卡片：跳到劃線並閃一下；edit=true 時接著打開筆記小卡。 */
  function notesPanelGo(id, edit) {
    const t = notesTarget();
    if (t) {
      notesPanel.pinUntil = Date.now() + 1200;
      markNotesPanelHere(id);
      if (t.notes) t.notes.go(id, edit);
      return;
    }
    const h = findHighlight(id);
    if (!h) return;
    if (hlRt.lost[id]) {
      if (edit) openNoteEditor(id, null);
      else showToast('這處劃線在目前的經文裡找不到原處', 'warning');
      return;
    }
    // 點了哪一張就亮哪一張；捲動跟著亮的判斷暫停一下，免得短文章（捲不動）又跳回別張
    notesPanel.pinUntil = Date.now() + 1200;
    markNotesPanelHere(id);
    if (pageMarks().isPage(h.filePath)) { pageMarks().go(id, edit, h.filePath); return; }
    const range = paintedRangeOf(id);
    if (range) {
      const r = range.getBoundingClientRect();
      const scroller = $('content');
      if (scroller && (r.top < 60 || r.bottom > window.innerHeight - 40)) scroller.scrollTop += r.top - window.innerHeight / 3;
      flashHighlight(id);
      if (edit) requestAnimationFrame(() => openNoteEditor(id, paintedRangeOf(id)));
      return;
    }
    // 大檔還沒載入那一段：先捲過去，畫好劃線後再閃／開小卡
    hlRt.flashId = id;
    const go = window.mdwScrollToLine ? window.mdwScrollToLine(h.line) : scrollToLine(h.line);
    scheduleHighlightPaint(60);
    if (edit) Promise.resolve(go).then(() => setTimeout(() => openNoteEditor(id, paintedRangeOf(id)), 200));
  }

  function setupNotesPanel() {
    const panel = $('notesPanel');
    const btn = $('notesPanelBtn');
    if (!panel || !btn || !HL) return;
    btn.addEventListener('click', () => toggleNotesPanel());
    $('notesPanelClose').addEventListener('click', () => { toggleNotesPanel(false); btn.focus({ preventScroll: true }); });
    // 分頁：點選或左右方向鍵切換（WAI-ARIA tabs）
    $$('[data-sp-tab]', panel).forEach(t => {
      t.addEventListener('click', () => setSidePanelTab(t.getAttribute('data-sp-tab')));
      t.addEventListener('keydown', (e) => {
        if (e.key !== 'ArrowLeft' && e.key !== 'ArrowRight' && e.key !== 'Home' && e.key !== 'End') return;
        e.preventDefault();
        const i = SIDE_TABS.indexOf(notesPanel.tab);
        const j = e.key === 'Home' ? 0 : e.key === 'End' ? SIDE_TABS.length - 1
          : (i + (e.key === 'ArrowRight' ? 1 : SIDE_TABS.length - 1)) % SIDE_TABS.length;
        setSidePanelTab(SIDE_TABS[j], true);
      });
    });
    // Alt N：開關側欄（輸入框裡不攔）
    document.addEventListener('keydown', (e) => {
      if (!e.altKey || e.ctrlKey || e.metaKey || e.shiftKey || e.code !== 'KeyN') return;
      if (btn.hidden || isTtsTypingTarget(e.target)) return;
      if ((window.MdwGlobalKeys && window.MdwGlobalKeys.anyDialogOpen())) return; // 對話框開著時不作用
      e.preventDefault();
      toggleNotesPanel();
      if (notesPanel.open) {
        const t = panel.querySelector('[role="tab"][aria-selected="true"]');
        if (t) t.focus({ preventScroll: true });
      } else btn.focus({ preventScroll: true });
    });
    const input = $('notesPanelSearch');
    input.addEventListener('input', () => { notesPanel.q = input.value; renderNotesPanel(); });
    const only = $('notesPanelOnly');
    // 「只看筆記」與書籤清單的「有筆記」是同一個篩選條件（notes-export.js 會同步按鈕狀態並重畫）
    only.addEventListener('click', () => toggleNoteFilterNotes());
    $('notesPanelList').addEventListener('click', (e) => {
      const ed = e.target.closest('[data-np-edit]');
      const go = !ed && e.target.closest('[data-np-go]');
      if (!ed && !go) return;
      // 手機抽屜是滿版的：先收起來，才看得到跳到的經文、打開的筆記框
      if (notesBodyInDrawer && isLibraryDrawerOpen()) closeLibrary(false);
      if (ed) notesPanelGo(ed.getAttribute('data-np-edit'), true);
      else notesPanelGo(go.getAttribute('data-np-go'), false);
    });
    panel.addEventListener('keydown', (e) => {
      if (e.key === 'Escape' && !e.defaultPrevented && !(noteUi.el && !noteUi.el.hidden)) { e.preventDefault(); toggleNotesPanel(false); btn.focus(); }
    });
    const content = $('content');
    if (content) {
      content.addEventListener('scroll', () => {
        if (!notesPanel.open || notesPanel.scrollRaf) return;
        notesPanel.scrollRaf = requestAnimationFrame(() => { notesPanel.scrollRaf = 0; syncNotesPanelHere(); });
      }, { passive: true });
    }
    let rt = 0;
    window.addEventListener('resize', () => { clearTimeout(rt); rt = setTimeout(syncNotesPanelBtn, 150); });
    // 心智圖要本篇筆記：依行號給（第二期，心智圖節點記號）
    window.mdwNotes = {
      forFile(file) {
        return highlightsOf(file).filter(hasNote).map(h => ({ id: h.id, line: h.line, n: h.n, q: h.q, c: h.c }));
      },
      all() {
        return (state.highlights || []).filter(hasNote).map(h => ({ id: h.id, file: h.filePath, line: h.line, n: h.n, at: h.nAt || h.ts || 0 }));
      },
      open(file, id) { openHighlightInReader(id); }
    };
    try { notesPanel.wantOpen = localStorage.getItem('mdw-notes-panel-v1') === '1'; } catch (_) { /* 私密模式 */ }
    syncNotesPanelBtn();
  }

  // ── 書籤與歷程：右側抽屜 ──
  // 書籤依資料夾分組（可收合），可篩選、依加入順序或名稱排序；歷程依日期分組，
  // 顯示上次讀到的位置。分頁、排序、收合狀態只是個人便利，存在 localStorage。
  let libraryCloseTimer = null;

  function saveLibraryPrefs() {
    storage.setJson(STORAGE_KEYS.LIBRARY_PREFS, { tab: libraryUi.tab, sort: libraryUi.sort, collapsed: libraryUi.collapsed, hlOpen: libraryUi.hlOpen });
  }

  function isLibraryDrawerOpen() {
    const d = $('libraryDrawer');
    return !!d && d.classList.contains('open');
  }

  /** 書籤或歷程正顯示在畫面上（抽屜，或寬螢幕側欄的書籤／歷程分頁）。 */
  function isLibraryOpen() {
    return (isLibraryDrawerOpen() && !(notesBodyInDrawer && libraryUi.tab === 'notes')) || (libraryBodyInPanel && notesPanel.open && notesPanel.tab !== 'notes');
  }

  function updateLibraryCount() {
    const el = $('userMenuLibraryCount');
    if (!el) return;
    const n = (state.bookmarks || []).length;
    el.textContent = n ? `${n} 書籤` : '';
  }

  /** 書籤所在資料夾：辭典條目歸到「辭典」，主樹檔案取上層路徑。 */
  function libraryFolderOf(filePath) {
    if (!filePath) return '';
    if (filePath.startsWith('dict:')) return '辭典';
    const inner = filePath.startsWith('internal:');
    const parts = filePath.replace(/^internal:/, '').split('/');
    parts.pop();
    if (inner) return ['內部測試'].concat(parts).join(' / ');
    return parts.length ? parts.join(' / ') : '根目錄';
  }

  function libraryTitleOf(item) {
    if (item.fileName) return item.fileName;
    const clean = (item.filePath || '').replace(/^(?:dict|internal):/, '');
    return clean.split('/').pop().replace(/(?:\.md|\.page\.html)$/i, '');
  }

  function libraryDayGroup(ts) {
    if (typeof ts !== 'number') return 2;
    const d = new Date(ts);
    const today = new Date();
    today.setHours(0, 0, 0, 0);
    const start = today.getTime();
    if (d.getTime() >= start) return 0;
    if (d.getTime() >= start - 86400000) return 1;
    return 2;
  }

  function libraryMatches(item, q) {
    if (!q) return true;
    const hay = `${libraryTitleOf(item)} ${item.filePath || ''} ${item.where || ''}`.toLowerCase();
    return hay.includes(q);
  }

  /**
   * 正規化閱讀進度百分比：夾在 0–100 並四捨五入。
   *
   * 進度會經由 library-sync 跨裝置同步，伺服器端只做粗粒度驗證，回來的值仍可能
   * 越界（例如 130）或帶小數（37.4）。直接塞進 style 的 width 會讓進度條畫出容器
   * 之外，百分比文字也會變成「37.4%」。這裡一次收斂成整數。
   *
   * @param {{pct?: number}|null} item 書籤或歷程條目
   * @returns {number|null} 0–100 的整數；該條目沒有進度時回 null
   */
  function libraryProgressPct(item) {
    if (!item || typeof item.pct !== 'number' || !Number.isFinite(item.pct)) return null;
    return Math.max(0, Math.min(100, Math.round(item.pct)));
  }

  /**
   * 進度條標記。書籤與歷程共用同一份，兩邊視覺才不會各說各話。
   * @param {number|null} pct 已正規化的百分比
   * @returns {string} HTML 片段；沒有進度時回空字串
   */
  function libraryProgressBarHtml(pct) {
    if (typeof pct !== 'number') return '';
    return `<span class="library-bar" aria-hidden="true"><i style="width:${pct}%"></i></span>`;
  }

  function renderLibrary() {
    const listEl = $('libraryList');
    if (!listEl) return;
    renderSyncStatus();
    const bookmarks = state.bookmarks || [];
    const recent = state.recentFiles || [];
    // 本篇筆記分頁只在手機抽屜裡有（寬螢幕由側欄自己的分頁管）
    const isNotes = notesBodyInDrawer && libraryUi.tab === 'notes';
    const isOffline = libraryUi.tab === 'offline';
    const isBm = !isNotes && !isOffline && libraryUi.tab !== 'recent';
    // 數字規則同側欄：0 不顯示、超過 99 顯示 99+（以前抽屜會顯示「0」，側欄不會）
    for (const id of ['libraryCountBookmarks', 'spCountBookmarks']) setTabCount(id, bookmarks.length);
    for (const id of ['libraryCountRecent', 'spCountRecent']) setTabCount(id, recent.length);
    for (const [id, on] of [['libraryTabNotes', isNotes], ['libraryTabBookmarks', isBm], ['libraryTabRecent', !isNotes && !isBm && !isOffline], ['libraryTabOffline', isOffline]]) {
      const t = $(id);
      if (!t) continue;
      t.setAttribute('aria-selected', on ? 'true' : 'false');
      t.tabIndex = on ? 0 : -1;
    }
    const drawerEl = $('libraryDrawer');
    if (drawerEl) { drawerEl.classList.toggle('is-notes', isNotes); drawerEl.classList.toggle('is-offline', isOffline); }
    const notesPane = $('libraryNotesPane');
    if (notesPane) notesPane.hidden = !isNotes;
    const offPane = $('libraryOfflinePane');
    if (offPane) offPane.hidden = !isOffline || libraryBodyInPanel;
    // 劃線篩選與匯出列只給書籤分頁（notes-export.js）；本篇筆記自己有一排，要在下面兩個 return 之前收起
    const noteBar = $('libraryNoteBar');
    if (noteBar) noteBar.hidden = !isBm;
    if (isOffline) {
      // 寬螢幕：側欄有自己的離線分頁，抽屜這份不畫
      if (!libraryBodyInPanel) renderOfflinePane(offPane);
      else if (notesPanel.open && notesPanel.tab === 'offline') renderOfflinePanes();
      return;
    }
    if (isNotes) {
      notesPanel.key = '';
      renderNotesPanel(true);
      return;
    }
    listEl.setAttribute('aria-labelledby', isBm ? 'libraryTabBookmarks' : 'libraryTabRecent');

    const sortBtn = $('librarySortBtn');
    sortBtn.hidden = !isBm;
    const filtered = isBm && noteFilterActive();
    sortBtn.textContent = libraryUi.sort === 'name' ? '名稱 A→Z' : '最新優先';

    // 繼續閱讀：上次讀到的檔案與位置
    const resume = $('libraryResumeBtn');
    const last = storage.getJson(STORAGE_KEYS.LAST_READ_PROGRESS, null);
    const showResume = !isBm && !!(last && last.filePath);
    resume.hidden = !showResume;
    if (showResume) {
      const r = recent.find(i => i.filePath === last.filePath);
      $('libraryResumeTitle').textContent = r ? libraryTitleOf(r) : libraryTitleOf({ filePath: last.filePath });
      $('libraryResumePct').textContent = r && typeof r.pct === 'number' ? `上次讀到 ${r.pct}%` : '';
    }

    const q = libraryUi.q.trim().toLowerCase();
    let html = '';
    if (isBm) {
      const items = bookmarks.map((b, i) => ({ b, i }))
        .filter(x => libraryMatches(x.b, q) || (q && highlightsOf(x.b.filePath).some(h => highlightMatches(h, q))))
        // 有劃線篩選時只留有符合劃線的書籤
        .filter(x => !filtered || highlightsOf(x.b.filePath).some(h => noteFilterOk(h) && (!q || libraryMatches(x.b, q) || highlightMatches(h, q))));
      if (libraryUi.sort === 'name') {
        items.sort((x, y) => libraryTitleOf(x.b).localeCompare(libraryTitleOf(y.b), 'zh-Hant'));
      }
      if (!items.length) {
        html = bookmarks.length
          ? (filtered && !q ? '<div class="library-empty">沒有符合篩選的劃線</div>' : `<div class="library-empty">沒有符合「${escHtml(libraryUi.q.trim())}」的書籤</div>`)
          : `<div class="library-empty">還沒有書籤。開啟經文後，點標題旁的 🔖 加書籤。</div>`;
      } else {
        const groups = new Map();
        for (const x of items) {
          const f = libraryFolderOf(x.b.filePath);
          if (!groups.has(f)) groups.set(f, []);
          groups.get(f).push(x.b);
        }
        for (const [folder, list] of groups) {
          const open = !!q || !libraryUi.collapsed[folder];
          html += `<button type="button" class="library-group" data-folder="${escHtml(folder)}" aria-expanded="${open}">`
            + `<span class="library-chevron" aria-hidden="true">${open ? '▾' : '▸'}</span><span class="library-group-name">${escHtml(folder)}</span>`
            + `<span class="library-group-count">${list.length}</span></button>`;
          if (!open) continue;
          for (const b of list) {
            const current = b.filePath === state.currentFile ? ' current' : '';
            // 書籤自己記閱讀進度（隨帳號同步）；舊書籤還沒有時，借用歷程裡的進度
            const prog = typeof b.pct === 'number' ? b : recent.find(r => r.filePath === b.filePath);
            const progLine = prog && prog.line ? Number(prog.line) || 0 : 0;
            // 與「歷程」一致的進度呈現：細進度條 + 右側百分比。
            // 進度沿用同一組 .library-bar / .library-pct 樣式，兩邊視覺才不會各說各話。
            const pct = libraryProgressPct(prog);
            // 檔案已不在文庫：不能開啟，但書籤與其下的劃線都保留
            const missing = isLibraryFileMissing(b.filePath);
            const openAttr = missing ? `data-missing-file="${escHtml(b.filePath)}"` : `data-file="${escHtml(b.filePath)}"${progLine ? ` data-line="${progLine}"` : ''}`;
            html += `<div class="library-item${current}${missing ? ' missing' : ''}">`
              + `<button type="button" class="library-open" ${openAttr} title="${escHtml((b.filePath || '').replace(/^internal:/, '內部測試/'))}">`
              + `<span class="library-item-title">${escHtml(libraryTitleOf(b))}</span>`
              + (missing
                ? '<span class="library-item-sub library-missing">此文件已不在文庫</span>'
                : (b.where || b.time ? `<span class="library-item-sub">${b.where ? `讀到 ${escHtml(b.where)}` : ''}${b.where && b.time ? ' · ' : ''}${b.time ? `加入於 ${escHtml(b.time)}` : ''}</span>` : ''))
              + (missing ? '' : libraryProgressBarHtml(pct))
              + `</button>`
              + (pct !== null && !missing ? `<span class="library-pct" title="上次讀到的位置">${pct}%</span>` : '')
              + `<button type="button" class="library-del" data-del-bookmark="${escHtml(b.filePath)}" title="移除書籤" aria-label="移除書籤：${escHtml(libraryTitleOf(b))}">✕</button>`
              + `</div>`
              + libraryHighlightsHtml(b.filePath, q);
          }
        }
      }
    } else {
      const items = recent.filter(r => libraryMatches(r, q));
      if (!items.length) {
        html = recent.length
          ? `<div class="library-empty">沒有符合「${escHtml(libraryUi.q.trim())}」的紀錄</div>`
          : `<div class="library-empty">還沒有閱讀紀錄。開啟過的經文會出現在這裡（最多 20 筆）。</div>`;
      } else {
        const labels = ['今天', '昨天', '更早'];
        [0, 1, 2].forEach(g => {
          const list = items.filter(r => libraryDayGroup(r.ts) === g);
          if (!list.length) return;
          html += `<div class="library-group static"><span class="library-group-name">${labels[g]}</span><span class="library-group-count">${list.length}</span></div>`;
          for (const r of list) {
            // 百分比一律夾在 0–100：跨裝置同步回來的值可能越界，會把進度條畫出容器外。
            const pct = libraryProgressPct(r);
            const current = r.filePath === state.currentFile ? ' current' : '';
            html += `<div class="library-item${current}">`
              + `<button type="button" class="library-open" data-file="${escHtml(r.filePath)}"${r.line ? ` data-line="${Number(r.line) || ''}"` : ''} title="${escHtml(r.filePath || '')}">`
              + `<span class="library-item-title">${escHtml(libraryTitleOf(r))}</span>`
              + `<span class="library-item-sub">${escHtml(libraryFolderOf(r.filePath))}${r.where ? ` · 讀到 ${escHtml(r.where)}` : ''}${r.time ? ` · ${escHtml(r.time)}` : ''}</span>`
              + libraryProgressBarHtml(pct)
              + `</button>`
              + (pct !== null ? `<span class="library-pct" title="上次讀到的位置">${pct}%</span>` : '')
              + `<button type="button" class="library-del" data-del-recent="${escHtml(r.filePath)}" title="移除紀錄" aria-label="移除紀錄：${escHtml(libraryTitleOf(r))}">✕</button>`
              + `</div>`;
          }
        });
      }
    }
    listEl.innerHTML = html;

    const clearBtn = $('libraryClearBtn');
    clearBtn.hidden = isBm ? !bookmarks.length : !recent.length;
    clearBtn.textContent = isBm ? '清除全部書籤' : '清除全部歷程';
  }

  function openLibrary(tab) {
    // 寬螢幕：書籤與歷程在右側欄
    if (libraryBodyInPanel && notesPanelAllowed()) {
      openSidePanel(tab || libraryUi.tab || 'bookmarks');
      if (notesPanel.tab === 'offline') setTimeout(() => { const t = $('spTabOffline'); if (t) t.focus({ preventScroll: true }); }, 30);
      else if (!isMobileBrowser()) setTimeout(() => { const f = $('libraryFilter'); if (f) f.focus({ preventScroll: true }); }, 30);
      return;
    }
    const drawer = $('libraryDrawer');
    const scrim = $('libraryScrim');
    if (!drawer) return;
    if (tab) libraryUi.tab = tab;
    // 記住的是本篇筆記，但沒開經文（首頁）：這次先看書籤，不改掉記住的分頁
    else if (libraryUi.tab === 'notes' && (!notesBodyInDrawer || !state.currentFile)) libraryUi.tab = 'bookmarks';
    if (libraryCloseTimer) { clearTimeout(libraryCloseTimer); libraryCloseTimer = null; }
    drawer.hidden = false;
    scrim.hidden = false;
    renderLibrary();
    requestAnimationFrame(() => {
      drawer.classList.add('open');
      scrim.classList.add('open');
      // 本篇筆記：讀到的那一處亮起並捲進畫面
      if (libraryUi.tab === 'notes') { notesPanel.here = null; syncNotesPanelHere(); }
    });
    // 觸控裝置不自動聚焦篩選框，免得一打開就跳出鍵盤
    const tabId = { notes: 'libraryTabNotes', bookmarks: 'libraryTabBookmarks', recent: 'libraryTabRecent', offline: 'libraryTabOffline' }[libraryUi.tab] || 'libraryTabBookmarks';
    const target = isMobileBrowser() || libraryUi.tab === 'notes' || libraryUi.tab === 'offline' ? $(tabId) : $('libraryFilter');
    setTimeout(() => target && target.focus({ preventScroll: true }), 30);
  }

  function closeLibrary(returnFocus = true) {
    const drawer = $('libraryDrawer');
    const scrim = $('libraryScrim');
    if (!drawer || drawer.hidden) return;
    drawer.classList.remove('open');
    scrim.classList.remove('open');
    libraryCloseTimer = setTimeout(() => {
      drawer.hidden = true;
      scrim.hidden = true;
      libraryCloseTimer = null;
    }, 220);
    if (returnFocus && $('userMenuBtn')) $('userMenuBtn').focus({ preventScroll: true });
  }

  function setLibraryTab(tab) {
    if (libraryUi.tab === tab) return;
    libraryUi.tab = tab;
    saveLibraryPrefs();
    renderLibrary();
  }

  function setupLibrary() {
    const drawer = $('libraryDrawer');
    if (!drawer) return;
    $('libraryCloseBtn').addEventListener('click', () => closeLibrary());
    $('libraryScrim').addEventListener('click', () => closeLibrary());
    $$('.library-tab', drawer).forEach(t => {
      t.addEventListener('click', () => setLibraryTab(t.getAttribute('data-tab')));
      t.addEventListener('keydown', (e) => {
        if (e.key !== 'ArrowLeft' && e.key !== 'ArrowRight' && e.key !== 'Home' && e.key !== 'End') return;
        e.preventDefault();
        const tabs = Array.from(drawer.querySelectorAll('.library-tab')).filter(el => !el.hidden);
        const i = Math.max(0, tabs.findIndex(el => el.getAttribute('aria-selected') === 'true'));
        const j = e.key === 'Home' ? 0 : e.key === 'End' ? tabs.length - 1
          : (i + (e.key === 'ArrowRight' ? 1 : tabs.length - 1)) % tabs.length;
        setLibraryTab(tabs[j].getAttribute('data-tab'));
        tabs[j].focus();
      });
    });
    $('libraryFilter').addEventListener('input', (e) => {
      libraryUi.q = e.target.value;
      renderLibrary();
    });
    $('librarySortBtn').addEventListener('click', () => {
      libraryUi.sort = libraryUi.sort === 'name' ? 'new' : 'name';
      saveLibraryPrefs();
      renderLibrary();
    });
    $('libraryResumeBtn').addEventListener('click', () => {
      closeLibrary(false);
      if (!restoreReadProgress(true)) showToast('沒有可以繼續的閱讀紀錄', 'info');
    });
    $('libraryClearBtn').addEventListener('click', () => {
      if (libraryUi.tab === 'bookmarks') {
        const nHl = (state.highlights || []).length;
        if (!confirm(nHl ? `確定要清除所有書籤？其下的 ${nHl} 處劃線也會一併刪除。` : '確定要清除所有書籤？')) return;
        removeHighlightsOfFiles((state.bookmarks || []).map(b => b.filePath).concat((state.highlights || []).map(h => h.filePath)));
        state.bookmarks = [];
        persistLibrary('b');
        renderBookmarksList();
        if (state.currentFile) updateBookmarkButtonUI(state.currentFile);
        showToast('🗑️ 已清除所有書籤', 'success');
      } else {
        if (!confirm('確定要清除所有閱讀歷程？')) return;
        state.recentFiles = [];
        persistLibrary('h');
        renderRecentFilesList();
        showToast('🗑️ 已成功清除所有閱讀紀錄', 'success');
      }
    });
    $('libraryList').addEventListener('click', (e) => {
      const delRecent = e.target.closest('[data-del-recent]');
      if (delRecent) {
        const file = delRecent.getAttribute('data-del-recent');
        const prevRecent = (state.recentFiles || []).slice();
        state.recentFiles = prevRecent.filter(i => i.filePath !== file);
        persistLibrary('h');
        renderRecentFilesList();
        showToast('已移除這筆閱讀紀錄', 'success', TOAST_ACTION_MIN_MS, { action: { label: '復原', onClick: () => {
          const item = prevRecent.find(i => i.filePath === file);
          if (!item || (state.recentFiles || []).some(i => i.filePath === file)) return;
          const at = prevRecent.indexOf(item);
          const next = (state.recentFiles || []).slice();
          next.splice(Math.min(at, next.length), 0, item);
          state.recentFiles = next;
          persistLibrary('h');
          renderRecentFilesList();
        } } });
        return;
      }
      if (handleHighlightLibraryClick(e)) return;
      const del = e.target.closest('[data-del-bookmark]');
      if (del) {
        const file = del.getAttribute('data-del-bookmark');
        if (!confirmRemoveBookmarkHighlights([file])) return;
        removeHighlightsOfFiles([file]);
        state.bookmarks = (state.bookmarks || []).filter(i => i.filePath !== file);
        persistLibrary('b');
        renderBookmarksList();
        if (state.currentFile === file) updateBookmarkButtonUI(file);
        showToast('🗑️ 已從書籤移除', 'success');
        return;
      }
      const group = e.target.closest('[data-folder]');
      if (group) {
        if (libraryUi.q.trim()) return;
        const f = group.getAttribute('data-folder');
        if (libraryUi.collapsed[f]) delete libraryUi.collapsed[f];
        else libraryUi.collapsed[f] = true;
        saveLibraryPrefs();
        renderLibrary();
        return;
      }
      const open = e.target.closest('[data-file]');
      if (open) {
        const file = open.getAttribute('data-file');
        const line = parseInt(open.getAttribute('data-line'), 10) || undefined;
        closeLibrary(false);
        openFile(file, line);
      }
    });
    // 抽屜開著時，Tab 鍵只在抽屜裡循環
    drawer.addEventListener('keydown', (e) => {
      if (e.key !== 'Tab') return;
      const f = Array.from(drawer.querySelectorAll('button, input')).filter(el => !el.hidden && el.offsetParent !== null && el.tabIndex !== -1);
      if (!f.length) return;
      const first = f[0];
      const last = f[f.length - 1];
      if (e.shiftKey && document.activeElement === first) { e.preventDefault(); last.focus(); }
      else if (!e.shiftKey && document.activeElement === last) { e.preventDefault(); first.focus(); }
    });
    updateLibraryCount();
  }

    return { syncNotesPanelHere, noteHere, notesPanelGo, refreshTarget, notesPanelAllowed, notesChanged, setTabCount, openSidePanel, toggleNotesPanel, setupNotesPanel, saveLibraryPrefs, isLibraryDrawerOpen, isLibraryOpen, updateLibraryCount, libraryFolderOf, libraryTitleOf, libraryProgressPct, renderLibrary, renderNotesPanel, openLibrary, closeLibrary, setupLibrary };
  }

  const api = { create };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.MdwNotesPanel = api;
})(typeof window !== 'undefined' ? window : globalThis);
