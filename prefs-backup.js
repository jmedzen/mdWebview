/* ================================================================
   mdWebview — 偏好設定備份（prefs-backup.js）

   原 app.js §18.5：匯出／匯入偏好設定 JSON、把書籤與筆記匯出成 Markdown。
   拆檔規則見 ARCHITECTURE.md §0.1.1。需要的 app.js 工具由 app.js 第一次用到時
   以 create(host) 傳進來（host 列在下方 const {...} = host）。
   ================================================================ */
(function (root) {
  'use strict';

  function create(host) {
    const { $, HL, HL_COLOR_NAMES, STORAGE_KEYS, activeLocale, applyAutoReadProgress, applyAutoS2T, applyDesktopMaxWidth, applyDisplayScript, applyFontSize, applyHighlightStyle, applyLineHeight, applyMaxWidth, applyTextAlign, applyTheme, ensureBookmarksForHighlights, getTodayDateIso, hasNote, isLibraryFileMissing, isMobileBrowser, legacyMaxWidthValue, loadDictFileSelect, normalizeDesktopMaxWidth, normalizeDisplayScript, persistLibrary, renderBookmarksList, renderMaxWidthControl, renderRecentFilesList, renderTtsBar, saveDictFileOrder, saveDictFileSelect, scheduleHighlightPaint, setSearchMode, showToast, state, storage, ttsPrefs, ttsRt, updateBookmarkButtonUI } = host;

  // ═══════════════════════════════════════════════════════════
  // §18.5 USER PREFERENCES BACKUP (EXPORT & IMPORT)
  // ═══════════════════════════════════════════════════════════

  /** 個人匯出檔名：「網站站名-使用者名稱-標籤-日期」（未登入或單機模式不加使用者名稱）。 */
  function personalExportFileName(label, ext) {
    const u = !state.isSingleUser && state.account && state.account.user;
    const userName = u ? (u.displayName || u.username || u.email || '') : '';
    const date = getTodayDateIso();
    if (HL && typeof HL.exportFileName === 'function') {
      return HL.exportFileName({ siteName: state.siteName, userName, label, date, ext });
    }
    return `mdWebview-${label}-${date}.${ext}`;
  }

  /**
   * 匯出並下載當前使用者的個人偏好設定、閱讀進度、書籤與歷史紀錄 (JSON 格式)
   */
  function exportUserPreferences() {
    try {
      const appVer = (window.__APP_CONFIG__ && window.__APP_CONFIG__.appVersion) ? String(window.__APP_CONFIG__.appVersion).trim() : 'unknown';
      const cleanVer = appVer.replace(/^v/, '');

      const backupData = {
        app: 'mdWebview',
        version: cleanVer,
        exportDate: new Date().toISOString(),
        type: 'mdWebview-user-preferences',
        preferences: {
          theme: state.themePref || state.currentTheme || storage.get(STORAGE_KEYS.THEME) || 'obsidian-dark',
          fontSize: state.fontSize || parseInt(storage.get(STORAGE_KEYS.FONT_SIZE), 10) || 16,
          textAlign: state.textAlign || storage.get(STORAGE_KEYS.TEXT_ALIGN) || 'justify',
          lineHeight: state.lineHeight || storage.get(STORAGE_KEYS.LINE_HEIGHT) || '1.8',
          hlStyle: state.hlStyle === 'fill' ? 'fill' : 'line',
          // maxWidth：手機的百分比（或舊版 px 值），維持舊格式相容；maxWidthDesktop：桌面每行字數段位
          maxWidth: isMobileBrowser()
            ? (state.maxWidth || storage.get(STORAGE_KEYS.MAX_WIDTH) || '95%')
            : (storage.get(STORAGE_KEYS.MAX_WIDTH) || legacyMaxWidthValue(state.maxWidth)),
          maxWidthDesktop: isMobileBrowser()
            ? normalizeDesktopMaxWidth(storage.get(STORAGE_KEYS.MAX_WIDTH_DESKTOP) || storage.get(STORAGE_KEYS.MAX_WIDTH))
            : normalizeDesktopMaxWidth(state.maxWidth),
          autoS2T: state.autoS2T !== undefined ? state.autoS2T : (storage.get(STORAGE_KEYS.AUTO_S2T) === 'true'),
          displayScript: normalizeDisplayScript(state.displayScript) || normalizeDisplayScript(storage.get(STORAGE_KEYS.DISPLAY_SCRIPT)) || 'hant',
          autoReadProgress: state.autoReadProgress !== undefined ? state.autoReadProgress : (storage.get(STORAGE_KEYS.READ_PROGRESS_ENABLED) !== 'false'),
          searchMode: state.searchMode,
          // 單鍵快捷鍵總開關（global-keys.js）
          singleKeys: !window.MdwGlobalKeys || window.MdwGlobalKeys.singleKeysEnabled(),
          // 字型：明體 ming／黑體 hei／楷體 kai（reading-font.js）
          readingFont: window.MdwReadingFont ? window.MdwReadingFont.currentReadingFont() : 'ming',
          // 顯示段號（para-no.js）
          paraNo: !window.MdwParaNo || window.MdwParaNo.paraNoShown(),
          // 點註腳直接跳到篇末（footnote-peek.js）
          footnoteJump: !!(window.MdwFootnotePeek && window.MdwFootnotePeek.jumpPreferred()),
          // 朗讀：音色、語速、跟讀捲動、快捷鍵、只讀我選的字
          tts: Object.assign({}, ttsPrefs())
        },
        readProgress: storage.getJson(STORAGE_KEYS.LAST_READ_PROGRESS, null),
        recentFiles: state.recentFiles || [],
        bookmarks: state.bookmarks || [],
        highlights: state.highlights || [],
        dictionary: {
          fileOrder: state.dictFileOrder || [],
          fileSelected: loadDictFileSelect() || []
        }
      };

      const jsonStr = JSON.stringify(backupData, null, 2);
      const blob = new Blob([jsonStr], { type: 'application/json' });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = personalExportFileName('個人偏好備份', 'json');
      document.body.appendChild(a);
      a.click();
      document.body.removeChild(a);
      URL.revokeObjectURL(url);
      showToast('📥 個人自訂偏好備份已成功下載', 'success');
    } catch (err) {
      console.error('[ExportUserPreferences] 匯出失敗:', err);
      showToast('❌ 下載備份失敗：' + (err.message || '未知錯誤'), 'error');
    }
  }

  /**
   * 下載「書籤與劃線」Markdown：每份文件一節，劃線附上原文上下文；同一段裡靠近的
   * 劃線合成一段上下文（規則見 highlights.js 的 buildExcerpts）。原文向伺服器取
   * /api/file；取不到（辭典條目、已不在文庫、離線）就用劃線當時記下的前後文。
   */
  let exportingLibraryMarkdown = false;
  /**
   * 下載書籤與劃線（Markdown）。沒有參數＝設定「備份與管理」的全部匯出（行為不變）。
   * 筆記側欄的匯出與列印（notes-export.js，2026-12）也走這裡：
   * @param {Object} [opts]
   * @param {Array}  [opts.bookmarks]   只匯出這些書籤（預設全部）
   * @param {Array}  [opts.highlights]  只匯出這些劃線（預設全部；篩選後的清單）
   * @param {string} [opts.label]       檔名標籤
   * @param {string} [opts.title]       Markdown 標題
   * @param {boolean} [opts.onlyWithHighlights] 不列沒有劃線的書籤
   * @param {Function} [opts.kepanOf]   (filePath, line) → 科判路徑；先呼叫 opts.prepare(paths) 準備好
   * @param {Function} [opts.prepare]   async (paths) → 匯出前的準備（例如取科判樹）
   * @param {Function} [opts.deliver]   (md) → 自行處理結果（列印）；沒給就下載檔案
   */
  async function exportLibraryMarkdown(opts) {
    if (exportingLibraryMarkdown) return;
    if (!HL || typeof HL.buildLibraryMarkdown !== 'function') {
      showToast('❌ 匯出功能尚未載入，請重新整理頁面', 'error');
      return;
    }
    const o = opts || {};
    const bookmarks = (o.bookmarks || state.bookmarks || []).slice();
    const highlights = (o.highlights || state.highlights || []).slice();
    if (!bookmarks.length && !highlights.length) {
      showToast(o.highlights ? '沒有符合的劃線可以匯出' : '目前沒有書籤或劃線可以匯出', 'info');
      return;
    }
    exportingLibraryMarkdown = true;
    const btn = $('btnExportLibraryMarkdown');
    if (btn) btn.disabled = true;
    try {
      const paths = Array.from(new Set(highlights.map(h => h.filePath)))
        .filter(fp => fp && !/^(?:dict|internal):/.test(fp) && !/\.page\.html$/i.test(fp) && // 互動網頁沒有 Markdown 原文，用劃線記下的前後文
          !isLibraryFileMissing(fp));
      if (paths.length) showToast(`⏳ 正在整理 ${paths.length} 份文件的劃線…`, 'info');
      const docs = new Map();
      let unread = 0;
      let next = 0;
      const worker = async () => {
        while (next < paths.length) {
          const fp = paths[next++];
          try {
            const res = await fetch(`/api/file?path=${encodeURIComponent(fp)}`, { credentials: 'same-origin' });
            const data = res.ok ? await res.json() : null;
            docs.set(fp, data && typeof data.content === 'string' ? HL.plainTextOfMarkdown(data.content) : null);
          } catch (_) {
            docs.set(fp, null);
          }
        }
      };
      await Promise.all(Array.from({ length: Math.min(4, paths.length) }, worker));
      for (const fp of paths) if (!docs.get(fp)) unread++;
      if (unread) showToast(`${unread} 份經文讀不到，這幾份的劃線不會有上下文`, 'warning', 5000);
      if (typeof o.prepare === 'function') { try { await o.prepare(paths); } catch (_) { /* 科判取不到就照舊用標題分組 */ } }

      const md = HL.buildLibraryMarkdown({
        bookmarks,
        highlights,
        docs,
        baseUrl: window.location.origin + window.location.pathname,
        dateText: new Date().toLocaleString(activeLocale()),
        colorNames: HL_COLOR_NAMES,
        title: o.title,
        kepanOf: o.kepanOf,
        onlyWithHighlights: !!o.onlyWithHighlights
      });
      const noteN = highlights.filter(hasNote).length;
      if (typeof o.deliver === 'function') {
        o.deliver(md);
        return;
      }
      const blob = new Blob([md], { type: 'text/markdown;charset=utf-8' });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = personalExportFileName(o.label || (noteN ? '書籤劃線與筆記' : '書籤與劃線'), 'md');
      document.body.appendChild(a);
      a.click();
      a.remove();
      setTimeout(() => URL.revokeObjectURL(url), 1000);
      showToast(o.highlights
        ? `📝 已下載劃線 ${highlights.length} 處${noteN ? `、筆記 ${noteN} 則` : ''}`
        : `📝 已下載書籤 ${bookmarks.length} 個、劃線 ${highlights.length} 處${noteN ? `、筆記 ${noteN} 則` : ''}`, 'success');
    } catch (err) {
      console.error('[ExportLibraryMarkdown] 匯出失敗:', err);
      showToast('❌ 下載失敗：' + (err.message || '未知錯誤'), 'error');
    } finally {
      exportingLibraryMarkdown = false;
      if (btn) btn.disabled = false;
    }
  }

  /**
   * 從使用者上傳的 JSON 備份檔中還原個人偏好與閱讀紀錄
   * @param {File} file
   */
  function importUserPreferences(file) {
    if (!file) return;
    const reader = new FileReader();
    reader.onload = function(e) {
      try {
        const text = e.target.result;
        let data;
        try {
          data = JSON.parse(text);
        } catch (jsonErr) {
          throw new Error('檔案非有效 JSON 格式');
        }

        if (!data || typeof data !== 'object') {
          throw new Error('備份檔案資料格式不正確');
        }

        // 識別標記校驗
        if (data.type && data.type !== 'mdWebview-user-preferences') {
          throw new Error('此檔案不是 mdWebview 個人偏好備份檔');
        }

        // 1. 還原外觀與排版設定
        const pref = data.preferences || {};
        if (pref.theme && typeof pref.theme === 'string') {
          applyTheme(pref.theme, true, false);
        }
        if (pref.fontSize && typeof pref.fontSize === 'number' && !isNaN(pref.fontSize)) {
          applyFontSize(pref.fontSize, true);
        }
        if (pref.textAlign && typeof pref.textAlign === 'string') {
          applyTextAlign(pref.textAlign, true);
        }
        if (pref.hlStyle === 'line' || pref.hlStyle === 'fill') {
          applyHighlightStyle(pref.hlStyle, true);
        }
        if (pref.lineHeight && (typeof pref.lineHeight === 'string' || typeof pref.lineHeight === 'number')) {
          applyLineHeight(String(pref.lineHeight), true);
        }
        if (isMobileBrowser()) {
          if (pref.maxWidth && typeof pref.maxWidth === 'string') {
            applyMaxWidth(pref.maxWidth, true);
          }
          if (pref.maxWidthDesktop && typeof pref.maxWidthDesktop === 'string') {
            storage.set(STORAGE_KEYS.MAX_WIDTH_DESKTOP, normalizeDesktopMaxWidth(pref.maxWidthDesktop));
          }
        } else {
          const desktopVal = (typeof pref.maxWidthDesktop === 'string' && pref.maxWidthDesktop)
            || (typeof pref.maxWidth === 'string' && pref.maxWidth) || '';
          if (desktopVal) applyDesktopMaxWidth(desktopVal, true);
          // 舊格式 maxWidth 照舊寫回手機用的鍵，手機行為不變
          if (pref.maxWidth && typeof pref.maxWidth === 'string') {
            storage.set(STORAGE_KEYS.MAX_WIDTH, pref.maxWidth);
          }
        }
        if (typeof pref.autoS2T === 'boolean') {
          applyAutoS2T(pref.autoS2T, true);
        }
        // 舊版備份沒有 displayScript：保留目前設定，不回退成繁體
        if (normalizeDisplayScript(pref.displayScript) && pref.displayScript !== state.displayScript) {
          applyDisplayScript(pref.displayScript, true);
        }
        // 舊版備份沒有 readingFont：保留目前字型
        if (typeof pref.readingFont === 'string' && window.MdwReadingFont) {
          window.MdwReadingFont.setReadingFont(pref.readingFont);
        }
        if (typeof pref.paraNo === 'boolean' && window.MdwParaNo) window.MdwParaNo.setParaNoShown(pref.paraNo);
        if (pref.tts && typeof pref.tts === 'object') {
          storage.setJson(STORAGE_KEYS.TTS_PREFS, pref.tts);
          ttsRt.prefs = null; ttsPrefs(); renderTtsBar();
        }
        if (typeof pref.autoReadProgress === 'boolean') {
          applyAutoReadProgress(pref.autoReadProgress, true);
        }
        if (typeof pref.singleKeys === 'boolean' && window.MdwGlobalKeys) {
          window.MdwGlobalKeys.setSingleKeysEnabled(pref.singleKeys);
          const chk = document.getElementById('settingSingleKeysCheck');
          if (chk) chk.checked = pref.singleKeys;
        }
        if (typeof pref.footnoteJump === 'boolean' && window.MdwFootnotePeek) {
          window.MdwFootnotePeek.setJumpPreferred(pref.footnoteJump);
          const chk = document.getElementById('settingFootnoteJumpCheck');
          if (chk) chk.checked = pref.footnoteJump;
        }
        if (pref.searchMode === 'loose' || pref.searchMode === 'strict') {
          setSearchMode(pref.searchMode, { rerun: false });
        }

        // 2. 還原書籤最愛（與其下的劃重點）
        if (Array.isArray(data.highlights)) {
          state.highlights = data.highlights.filter(h => h && typeof h.id === 'string' && typeof h.filePath === 'string' && typeof h.q === 'string')
            .map(h => {
              const rv = HL && HL.cleanReview ? HL.cleanReview(h.rv) : null;
              if (rv) { h.rv = rv; h.rvAt = Number(h.rvAt) > 0 ? Number(h.rvAt) : (h.ts || Date.now()); } else { delete h.rv; delete h.rvAt; }
              if (typeof h.n !== 'string') { delete h.n; delete h.nAt; return h; }
              h.n = HL ? HL.cleanNote(h.n) : h.n;
              h.nAt = Number(h.nAt) > 0 ? Number(h.nAt) : (h.ts || Date.now());
              return h;
            });
          persistLibrary('l');
        }
        if (Array.isArray(data.bookmarks)) {
          state.bookmarks = data.bookmarks;
          persistLibrary('b');
        }
        if (Array.isArray(data.bookmarks) || Array.isArray(data.highlights)) {
          ensureBookmarksForHighlights();
          renderBookmarksList();
          if (state.currentFile) updateBookmarkButtonUI(state.currentFile);
          scheduleHighlightPaint();
        }

        // 3. 還原最近開啟檔案紀錄
        if (Array.isArray(data.recentFiles)) {
          state.recentFiles = data.recentFiles;
          persistLibrary('h');
          renderRecentFilesList();
        }

        // 4. 還原上次閱讀進度
        if (data.readProgress && typeof data.readProgress === 'object') {
          storage.setJson(STORAGE_KEYS.LAST_READ_PROGRESS, data.readProgress);
        }

        // 5. 還原辭典自訂項目
        if (data.dictionary && typeof data.dictionary === 'object') {
          if (Array.isArray(data.dictionary.fileOrder)) {
            state.dictFileOrder = data.dictionary.fileOrder;
            saveDictFileOrder();
          }
          if (Array.isArray(data.dictionary.fileSelected)) {
            saveDictFileSelect(data.dictionary.fileSelected);
          }
        }

        // 重新同步偏好面板控制元件狀態
        renderMaxWidthControl();
        showToast('✅ 已成功還原個人偏好與閱讀紀錄！', 'success');
      } catch (err) {
        console.error('[ImportUserPreferences] 還原失敗:', err);
        showToast('❌ 還原備份失敗：' + (err.message || '檔案格式無效'), 'error');
      }
    };
    reader.onerror = function() {
      showToast('❌ 讀取備份檔案失敗', 'error');
    };
    reader.readAsText(file, 'utf-8');
  }

    return { exportUserPreferences, exportLibraryMarkdown, importUserPreferences };
  }

  const api = { create };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.MdwPrefsBackup = api;
})(typeof window !== 'undefined' ? window : globalThis);
