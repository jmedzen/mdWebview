/* ================================================================
   mdWebview — 最近閱讀與書籤列表（library-lists.js）

   原 app.js §15 與 §17：最近閱讀（前 20 筆）、加入／移除書籤、書籤與歷程列表的畫法。
   書籤的跨裝置同步在 library-sync-client.js，劃重點在 app.js §17b。
   拆檔規則見 ARCHITECTURE.md §0.1.1。需要的 app.js 工具由 app.js 第一次用到時
   以 create(host) 傳進來（host 列在下方 const {...} = host）。
   ================================================================ */
(function (root) {
  'use strict';

  function create(host) {
    const { $, HL, activeLocale, buildHighlightTextIndex, confirmRemoveBookmarkHighlights, isLibraryOpen, isVirtualMode, librarySnap, libraryUi, log, persistLibrary, removeHighlightsOfFiles, renderHomeContinue, renderLibrary, showToast, state, updateLibraryCount, updateReaderFooterFav } = host;

  // ═══════════════════════════════════════════════════════════
  // §15 RECENT FILES (Top 20)
  // ═══════════════════════════════════════════════════════════
  function addRecentFile(filePath, title) {
    if (!filePath || (root.MdwInternal && root.MdwInternal.is(filePath))) return;
    const cleanPath = filePath.startsWith('dict:') ? filePath.slice(5) : filePath;
    const fileName = title || cleanPath.split('/').pop().replace(/(?:\.md|\.page\.html)$/i, '');
    let list = state.recentFiles || [];
    const prev = list.find(item => item.filePath === filePath);
    list = list.filter(item => item.filePath !== filePath);
    const entry = {
      filePath,
      fileName,
      time: new Date().toLocaleString(activeLocale(), { month: 'numeric', day: 'numeric', hour: '2-digit', minute: '2-digit' }),
      ts: Date.now()
    };
    // 沿用上次讀到的位置，直到這次捲動後由 saveReadProgress 更新
    if (prev && typeof prev.pct === 'number') { entry.pct = prev.pct; entry.line = prev.line || null; }
    list.unshift(entry);
    if (list.length > 20) {
      // 超過 20 筆被擠掉的舊紀錄不算「刪除」，不要同步成墓碑
      for (const dropped of list.slice(20)) librarySnap.h.delete(dropped.filePath);
      list = list.slice(0, 20);
    }
    state.recentFiles = list;
    persistLibrary('h');
    renderRecentFilesList();
  }

  /** 目前開著的這一篇、第 line 行的閱讀位置定位資料；大檔（分段載入）或取不到時回傳 null。 */
  function readingAnchorForLine(filePath, line) {
    if (!HL || !line || filePath !== state.currentFile || isVirtualMode()) return null;
    const body = $('markdownBody');
    if (!body) return null;
    const idx = buildHighlightTextIndex(body);
    // 簡體顯示時文字節點可能被切開，不記
    if (idx.conv || !idx.text) return null;
    return HL.makeReadingAnchor(idx.text, idx.lineStarts, line);
  }

  /**
   * 開啟檔案前要跳到 line 時：若這個行號正是某本書籤記的位置、且帶有定位文字，
   * 就用文字在目前的經文裡重新找，經文改過行數或標點時仍回到原處。找不到沿用原行號。
   */
  function resolveBookmarkLine(filePath, line) {
    try {
      if (!HL || !line) return line;
      const bm = (state.bookmarks || []).find(b => b.filePath === filePath);
      if (!bm || !bm.a || bm.line !== line || isVirtualMode()) return line;
      const body = $('markdownBody');
      if (!body) return line;
      const idx = buildHighlightTextIndex(body);
      if (idx.conv || !idx.text) return line;
      const found = HL.resolveReadingLine(idx.text, idx.lineStarts, bm, bm.a);
      if (found && found !== line) log.info(`書籤位置已依文字重新定位：第 ${line} 行 → 第 ${found} 行`);
      return found || line;
    } catch (_) { return line; }
  }

  /**
   * 目前讀到哪一科／哪一節（2026-12-02 審計 #15）：書籤與歷程上寫「讀到 丙二 跡門正說」，比百分比好認。
   * 有科判用科判，沒有就用畫面頂端之前最近的標題；都沒有回傳空字串。只記在本機（不隨帳號同步）。
   */
  function readingSectionLabel() {
    try {
      const K = window.MdwKepan && window.MdwKepan._state;
      if (K && K.N && K.hereId && K.N[K.hereId] && document.body.classList.contains('has-kepan')) {
        const n = K.N[K.hereId];
        return `${n.m} ${String(n.t || '').replace(/[（(〔【［\[]分[^）)〕】］\]]*[）)〕】］\]]\s*$/, '')}`.slice(0, 40);
      }
      const content = $('content'), body = $('markdownBody');
      if (!content || !body) return '';
      const top = content.getBoundingClientRect().top + 8;
      let best = '';
      for (const h of body.querySelectorAll('h1, h2, h3, h4, h5, h6')) {
        if (h.getBoundingClientRect().top > top) break;
        best = h.textContent.trim();
      }
      return best.slice(0, 40);
    } catch (_) { return ''; }
  }

  /** 把目前讀到的位置（百分比、行號）記在最近閱讀那一筆上，給「書籤與歷程」顯示與跳回。 */
  function updateRecentProgress(filePath, pct, line) {
    // 每一篇讀到幾 % 另存一份（歷程只留 20 篇；總目錄與資料夾總覽用，read-map.js）
    if (root.MdwReadMap) root.MdwReadMap.record(filePath, pct, line);
    const where = readingSectionLabel();
    const bm = (state.bookmarks || []).find(i => i.filePath === filePath);
    if (bm && where && bm.where !== where) {
      bm.where = where;
      if (bm.pct === pct && bm.line === (line || null)) { persistLibrary('b', { progressOnly: true }); if (isLibraryOpen() && libraryUi.tab === 'bookmarks') renderLibrary(); }
    }
    if (bm && !(bm.pct === pct && bm.line === (line || null))) {
      bm.pct = pct;
      bm.line = line || null;
      // 記下這一行開頭的字，經文日後修改（含改標點）時用來找回位置
      const a = readingAnchorForLine(filePath, line);
      if (a) bm.a = a; else delete bm.a;
      bm.ts = Date.now();
      persistLibrary('b', { progressOnly: true });
      if (isLibraryOpen() && libraryUi.tab === 'bookmarks') renderLibrary();
    }
    const item = (state.recentFiles || []).find(i => i.filePath === filePath);
    if (!item) return;
    if (where && item.where !== where) {
      item.where = where;
      if (item.pct === pct && item.line === line) { persistLibrary('h', { progressOnly: true }); if (isLibraryOpen() && libraryUi.tab === 'recent') renderLibrary(); }
    }
    if (item.pct === pct && item.line === line) return;
    item.pct = pct;
    item.line = line || null;
    item.ts = Date.now();
    persistLibrary('h', { progressOnly: true });
    if (isLibraryOpen() && libraryUi.tab === 'recent') renderLibrary();
  }

  /** 歷程有變動時，若「書籤與歷程」抽屜開著就重畫。 */
  function renderRecentFilesList() {
    if (isLibraryOpen()) renderLibrary();
    // 首頁開著時（例如登入後同步回來），「繼續閱讀」跟著更新
    if (!state.currentFile) renderHomeContinue();
  }

  // ═══════════════════════════════════════════════════════════
  // §17 BOOKMARKS (localStorage)
  // ═══════════════════════════════════════════════════════════
  function toggleBookmark(filePath, title) {
    if (!filePath) {
      showToast('⚠️ 請先開啟一本經文檔案', 'warning');
      return false;
    }
    if (root.MdwInternal && root.MdwInternal.is(filePath) && !(state.bookmarks || []).some(b => b.filePath === filePath)) { showToast('內部測試文章不能單獨加書籤，劃線就會收進書籤', 'info'); return false; }
    const fileName = title || filePath.split('/').pop().replace(/(?:\.md|\.page\.html)$/i, '');
    let list = state.bookmarks || [];
    const idx = list.findIndex(item => item.filePath === filePath);
    let isBookmarked = false;

    if (idx >= 0) {
      if (!confirmRemoveBookmarkHighlights([filePath])) return true;
      list.splice(idx, 1);
      removeHighlightsOfFiles([filePath]);
      isBookmarked = false;
      showToast('🗑️ 已從書籤移除', 'success');
    } else {
      const seen = (state.recentFiles || []).find(r => r.filePath === filePath);
      const entry = {
        filePath,
        fileName,
        time: new Date().toLocaleDateString(activeLocale()),
        ts: Date.now()
      };
      // 加書籤時帶入目前已讀的位置
      if (seen && typeof seen.pct === 'number') { entry.pct = seen.pct; entry.line = seen.line || null; }
      list.unshift(entry);
      isBookmarked = true;
      showToast('已新增至書籤', 'success');
    }

    state.bookmarks = list;
    persistLibrary('b');
    renderBookmarksList();
    updateBookmarkButtonUI(filePath);
    return isBookmarked;
  }

  function updateBookmarkButtonUI(filePath) {
    if (filePath === state.currentFile) updateReaderFooterFav(filePath);
    document.dispatchEvent(new CustomEvent('mdw:bookmarks')); // 簡易模式的「加書籤」
    const btn = $('bookmarkBtn');
    const lbl = $('bookmarkLabel');
    if (!btn) return;

    const list = state.bookmarks || [];
    const isBookmarked = list.some(item => item.filePath === filePath);

    if (isBookmarked) {
      btn.classList.add('bookmarked');
      btn.setAttribute('aria-pressed', 'true');
      if (lbl) lbl.textContent = '已加書籤';
      btn.title = '取消書籤';
    } else {
      btn.classList.remove('bookmarked');
      btn.setAttribute('aria-pressed', 'false');
      if (lbl) lbl.textContent = '加書籤';
      btn.title = '加入書籤與最愛';
    }
  }

  /** 書籤有變動時更新選單上的書籤數，抽屜開著就重畫。 */
  function renderBookmarksList() {
    if (isLibraryOpen()) renderLibrary();
    updateLibraryCount();
  }

    /**
     * 打開一篇時記下它的篇名（frontmatter 的 title，UI/UX 報告第 3 項）：歷程、書籤、書架、今日複習用篇名，
     * 不再是「長老-本地分T10」這類檔名。不動時間戳（不算一次變更），下次有其他變動同步時一起帶上去。
     */
    function rememberDocTitle(filePath, title) {
      const t = String(title || '').replace(/\s+/g, ' ').trim().slice(0, 120);
      if (!filePath || !t) return;
      for (const [kind, list] of [['h', state.recentFiles], ['b', state.bookmarks]]) {
        const it = (list || []).find(x => x.filePath === filePath);
        if (it && it.fileName !== t) { it.fileName = t; persistLibrary(kind, { progressOnly: true }); }
      }
    }

    return { addRecentFile, resolveBookmarkLine, updateRecentProgress, renderRecentFilesList, toggleBookmark, updateBookmarkButtonUI, renderBookmarksList, rememberDocTitle };
  }

  const api = { create };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.MdwLibraryLists = api;
})(typeof window !== 'undefined' ? window : globalThis);
