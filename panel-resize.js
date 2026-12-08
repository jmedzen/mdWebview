/* ================================================================
   mdWebview — 側欄拖拉寬度（panel-resize.js）

   原 app.js §19：三個側欄（檔案／辭典／本篇筆記）共用的拖拉把手、鍵盤調整與記住寬度。
   拆檔規則見 ARCHITECTURE.md §0.1.1。需要的 app.js 工具由 app.js 第一次用到時
   以 create(host) 傳進來（host 列在下方 const {...} = host）。
   ================================================================ */
(function (root) {
  'use strict';

  function create(host) {
    const { $, state } = host;

  // ═══════════════════════════════════════════════════════════
  // §19 SIDEBAR RESIZE
  // 三個側欄（左：檔案／搜尋／大綱；右：辭典；右：本篇筆記・書籤・歷程）共用一套拖拉把手：
  //   - Pointer Events：滑鼠、觸控（iPad）、觸控筆都能拖；setPointerCapture 拖出把手也跟得上
  //   - 鍵盤：把手是 role="separator"，Tab 得到，←／→ 每次 16px、Shift 加大、Home／End 到最窄／最寬
  //   - 雙擊回到預設寬度
  //   - 寬度記在 localStorage（mdw-panel-widths-v1），重開網頁沿用；手機（≤768）不套用
  // ═══════════════════════════════════════════════════════════

  const PANEL_WIDTHS_KEY = 'mdw-panel-widths-v1';
  const PANEL_RESIZE = {
    left:  { min: 220, max: 500, def: 300 },
    dict:  { min: 240, max: 560, def: 380 },
    notes: { min: 260, max: 560, def: 340 }
  };

  function loadPanelWidths() {
    try {
      const o = JSON.parse(localStorage.getItem(PANEL_WIDTHS_KEY) || '{}');
      return (o && typeof o === 'object') ? o : {};
    } catch (_) { return {}; }
  }

  /** 已存的寬度（夾在範圍內）；沒存過回傳 null。 */
  function savedPanelWidth(name) {
    const lim = PANEL_RESIZE[name];
    const w = Number(loadPanelWidths()[name]);
    return (lim && Number.isFinite(w) && w > 0) ? Math.round(Math.max(lim.min, Math.min(lim.max, w))) : null;
  }

  function savePanelWidth(name, w) {
    const o = loadPanelWidths();
    if (w == null) delete o[name]; else o[name] = Math.round(w);
    try { localStorage.setItem(PANEL_WIDTHS_KEY, JSON.stringify(o)); } catch (_) { /* 私密模式 */ }
  }

  /** 右側欄（本篇筆記・書籤・歷程）的寬度：記住的寬度或預設 340。 */
  function notesPanelWidth() {
    return savedPanelWidth('notes') || PANEL_RESIZE.notes.def;
  }

  /** 套用記住的寬度（窄螢幕不套用，交給手機版 CSS）。 */
  function applySavedPanelWidths() {
    const narrow = window.innerWidth <= 768;
    const left = $('sidebar');
    const lw = savedPanelWidth('left');
    if (left) left.style.width = (!narrow && lw) ? lw + 'px' : '';
    const nw = savedPanelWidth('notes');
    const np = $('notesPanel');
    if (np) np.style.setProperty('--np-width', (nw || PANEL_RESIZE.notes.def) + 'px');
    const dw = savedPanelWidth('dict');
    if (dw) state.dictSidebarWidth = dw;
  }

  /**
   * 把一個把手接到一個側欄。
   * @param {object} o
   * @param {string} o.name        PANEL_RESIZE 的 key，也是存檔用的名字
   * @param {HTMLElement} o.handle
   * @param {HTMLElement} o.panel
   * @param {number} o.dir         1＝往右拖變寬（左側欄），-1＝往左拖變寬（右側欄）
   * @param {Function} o.apply     (w|null) => void，套用寬度；null＝回預設
   * @param {Function} [o.enabled] () => boolean，側欄收起時不能拖
   */
  function attachPanelResize(o) {
    const { name, handle, panel, dir, apply } = o;
    const lim = PANEL_RESIZE[name];
    if (!handle || !panel || !lim) return;
    const enabled = o.enabled || (() => !panel.classList.contains('collapsed'));
    handle.setAttribute('role', 'separator');
    handle.setAttribute('aria-orientation', 'vertical');
    handle.setAttribute('aria-valuemin', String(lim.min));
    handle.setAttribute('aria-valuemax', String(lim.max));
    if (!handle.hasAttribute('tabindex')) handle.tabIndex = 0;
    if (!handle.title) handle.title = '拖拉調整寬度（雙擊回到預設）';
    const clamp = (w) => Math.round(Math.max(lim.min, Math.min(lim.max, w)));
    const syncAria = () => {
      const w = Math.round(panel.getBoundingClientRect().width) || savedPanelWidth(name) || lim.def;
      handle.setAttribute('aria-valuenow', String(w));
      handle.setAttribute('aria-valuetext', `${w} 像素`);
    };
    const set = (w, persist) => {
      const v = w == null ? null : clamp(w);
      apply(v);
      if (persist) savePanelWidth(name, v);
      syncAria();
    };
    let drag = null;
    const end = (e) => {
      if (!drag) return;
      try { handle.releasePointerCapture(e.pointerId); } catch (_) {}
      savePanelWidth(name, drag.last);
      drag = null;
      handle.classList.remove('active');
      document.body.classList.remove('panel-resizing');
      syncAria();
    };
    handle.addEventListener('pointerdown', (e) => {
      if (!enabled() || (e.pointerType === 'mouse' && e.button !== 0)) return;
      drag = { x: e.clientX, w: panel.getBoundingClientRect().width, last: null };
      try { handle.setPointerCapture(e.pointerId); } catch (_) {}
      handle.classList.add('active');
      document.body.classList.add('panel-resizing');
      e.preventDefault();
    });
    handle.addEventListener('pointermove', (e) => {
      if (!drag) return;
      drag.last = clamp(drag.w + (e.clientX - drag.x) * dir);
      apply(drag.last);
    });
    handle.addEventListener('pointerup', end);
    handle.addEventListener('pointercancel', end);
    handle.addEventListener('lostpointercapture', end);
    handle.addEventListener('dblclick', () => { if (enabled()) set(null, true); });
    handle.addEventListener('keydown', (e) => {
      if (!enabled()) return;
      const cur = panel.getBoundingClientRect().width;
      const step = e.shiftKey ? 64 : 16;
      let w = null;
      // 方向鍵照把手移動的方向：→ 把手往右
      if (e.key === 'ArrowRight') w = cur + step * dir;
      else if (e.key === 'ArrowLeft') w = cur - step * dir;
      else if (e.key === 'Home') w = lim.min;
      else if (e.key === 'End') w = lim.max;
      else if (e.key === 'Enter') { e.preventDefault(); set(null, true); return; }
      else return;
      e.preventDefault();
      set(w, true);
    });
    handle.addEventListener('focus', syncAria);
    syncAria();
  }

  function setupResizeHandle() {
    applySavedPanelWidths();
    const sidebar = $('sidebar');
    attachPanelResize({
      name: 'left', handle: $('resizeHandle'), panel: sidebar, dir: 1,
      apply: (w) => { sidebar.style.width = w ? w + 'px' : ''; }
    });
    handleLabel('resizeHandle', '調整左側欄寬度');
  }

  function setupDictResizeHandle() {
    const sidebar = $('dictSidebar');
    attachPanelResize({
      name: 'dict', handle: $('dictResizeHandle'), panel: sidebar, dir: -1,
      apply: (w) => { state.dictSidebarWidth = w; sidebar.style.width = w ? w + 'px' : ''; }
    });
    handleLabel('dictResizeHandle', '調整辭典寬度');
  }

  function setupNotesResizeHandle() {
    const panel = $('notesPanel');
    attachPanelResize({
      name: 'notes', handle: $('notesResizeHandle'), panel, dir: -1,
      apply: (w) => { panel.style.setProperty('--np-width', (w || PANEL_RESIZE.notes.def) + 'px'); }
    });
    handleLabel('notesResizeHandle', '調整書籤與歷程側欄寬度');
  }

  function handleLabel(id, label) {
    const h = $(id);
    if (h && !h.hasAttribute('aria-label')) h.setAttribute('aria-label', label);
  }

  // ── Settings Form Toggle Interactions ──
  function syncFooterToggleInputs() {
    const versionToggle = $('settingsEnableVersion');
    const versionInput = $('settingsVersion');
    if (versionToggle && versionInput) {
      versionInput.disabled = !versionToggle.checked;
    }
    const downloadToggle = $('settingsEnableDownload');
    const downloadInput = $('settingsDownloadUrl');
    if (downloadToggle && downloadInput) {
      downloadInput.disabled = !downloadToggle.checked;
    }
    const dictToggle = $('settingsEnableDictionary');
    const dictInput = $('settingsDictionaryPath');
    if (dictToggle && dictInput) {
      dictInput.disabled = !dictToggle.checked;
    }
    const announcementToggle = $('settingsEnableAnnouncement');
    const announcementInput = $('settingsAnnouncementMessage');
    const announcementCount = $('settingsAnnouncementCollapsed');
    if (announcementToggle && announcementInput) {
      announcementInput.disabled = !announcementToggle.checked;
      if (announcementCount) announcementCount.disabled = !announcementToggle.checked;
    }
  }

    return { notesPanelWidth, setupResizeHandle, setupDictResizeHandle, setupNotesResizeHandle, syncFooterToggleInputs };
  }

  const api = { create };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.MdwPanelResize = api;
})(typeof window !== 'undefined' ? window : globalThis);
