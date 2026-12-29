/**
 * 筆記篩選與匯出（2026-12）。在既有的「本篇筆記」側欄與書籤清單上加：
 *   - 篩選：依顏色（朱黃綠藍）、有筆記、日期（7 天／30 天／一年內），與原本的文字搜尋並用。
 *     「只看筆記」按鈕與書籤清單的「有筆記」是同一個條件；篩選條件記在 localStorage。
 *   - 匯出選單：匯出這一篇／全部（Markdown），列印這一篇／全部。沿用設定「備份與管理」的
 *     exportLibraryMarkdown（prefs-backup.js），有篩選時只匯出符合的劃線；全在瀏覽器裡產生。
 *   - 有科判的講記，匯出時該處依科判分組（科判路徑），沒有科判照舊用所在標題。
 *
 * 上半部是純函式（Node 測試直接 require），下半部是瀏覽器接線，由 app.js 以 create(host) 建立。
 */
(function (root, factory) {
  const api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  else root.MdwNotesExport = api;
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';

  const COLORS = ['r', 'y', 'g', 'b'];
  const DAY_OPTIONS = [0, 7, 30, 365];
  const DAY_MS = 86400000;
  const STORAGE = 'mdWebview-notes-filter';
  const KEPAN_LEVELS = 3;      // 科判路徑只列最後幾層，前面以「…」代替

  // ───────────── 純函式 ─────────────

  /** 篩選條件整理成固定形狀：{ colors: string[], notesOnly: boolean, days: number }。 */
  function normalizeFilter(f) {
    const src = f && typeof f === 'object' ? f : {};
    const colors = Array.isArray(src.colors) ? COLORS.filter(c => src.colors.includes(c)) : [];
    const days = DAY_OPTIONS.includes(Number(src.days)) ? Number(src.days) : 0;
    return { colors, notesOnly: !!src.notesOnly, days };
  }

  /** 有沒有任何篩選（四色全選等於沒選）。 */
  function filterActive(f) {
    const n = normalizeFilter(f);
    return (n.colors.length > 0 && n.colors.length < COLORS.length) || n.notesOnly || n.days > 0;
  }

  function hasNoteText(h) {
    return !!h && typeof h.n === 'string' && !!h.n.trim();
  }

  /** 劃線 h 符合篩選嗎。日期看劃線或筆記最後一次更動的時間。 */
  function matchesFilter(h, f, now) {
    if (!h) return false;
    const n = normalizeFilter(f);
    if (n.colors.length && n.colors.length < COLORS.length && !n.colors.includes(h.c)) return false;
    if (n.notesOnly && !hasNoteText(h)) return false;
    if (n.days > 0) {
      const t = Math.max(Number(h.ts) || 0, Number(h.nAt) || 0);
      const at = typeof now === 'number' ? now : Date.now();
      if (!t || t < at - n.days * DAY_MS) return false;
    }
    return true;
  }

  /** 篩選條件的短字串（側欄快取鍵用）。 */
  function filterKey(f) {
    const n = normalizeFilter(f);
    return `${n.colors.join('')}|${n.notesOnly ? 1 : 0}|${n.days}`;
  }

  /** 篩選條件的說明文字，例：「朱、黃・有筆記・30 天內」；沒篩選時是空字串。 */
  function filterLabel(f, colorNames) {
    const n = normalizeFilter(f);
    if (!filterActive(n)) return '';
    const parts = [];
    if (n.colors.length && n.colors.length < COLORS.length) parts.push(n.colors.map(c => (colorNames && colorNames[c]) || c).join('、'));
    if (n.notesOnly) parts.push('有筆記');
    if (n.days === 365) parts.push('一年內');
    else if (n.days) parts.push(`${n.days} 天內`);
    return parts.join('・');
  }

  /** 檔案路徑 → 科判 payload 裡的檔名（不含 .md）。 */
  function fileNameOf(filePath) {
    return String(filePath || '').split('/').pop().replace(/(?:\.md|\.page\.html)$/i, '');
  }

  const expandedCache = typeof WeakMap === 'function' ? new WeakMap() : null;

  /**
   * 某檔某行所在的科判路徑，例：「… › 乙二 正說 › 丙一 初地 › 丁三 結」。沒有科判時是空字串。
   * @param {object} model  window.MdwKepan（或 require('./kepan-sidebar.js')）
   * @param {object} payload /api/kepan 的 kepan
   * @param {string} fileName 檔名（不含 .md）
   * @param {number} line
   * @param {number} [maxLevels]
   */
  function kepanPathOf(model, payload, fileName, line, maxLevels) {
    if (!model || !payload || !Array.isArray(payload.nodes) || !Array.isArray(payload.files) || !payload.heads) return '';
    const fi = payload.files.indexOf(fileName);
    if (fi < 0) return '';
    let N = expandedCache && expandedCache.get(payload);
    if (!N) {
      N = model.expandNodes(payload);
      if (expandedCache) expandedCache.set(payload, N);
    }
    const id = model.hereFromLine(payload, fi, Number(line) || 0);
    if (!id || !N[id]) return '';
    const chain = model.ancestors(N, id).concat(id);
    const max = maxLevels > 0 ? maxLevels : KEPAN_LEVELS;
    const show = chain.slice(-max);
    const label = x => [N[x].m, N[x].t].map(s => String(s || '').trim()).filter(Boolean).join(' ');
    return (chain.length > show.length ? '… › ' : '') + show.map(label).filter(Boolean).join(' › ');
  }

  /** Markdown 的 ==螢光== 換成 <mark>（列印用；文字裡的 = 已被跳脫成 \=，不會誤配）。 */
  function markToHtml(md) {
    return String(md || '').replace(/==((?:\\.|[^=\\\n])+?)==/g, '<mark>$1</mark>');
  }

  const api = {
    COLORS, DAY_OPTIONS, STORAGE, KEPAN_LEVELS,
    normalizeFilter, filterActive, matchesFilter, filterKey, filterLabel, fileNameOf, kepanPathOf, markToHtml, hasNoteText,
  };
  if (typeof document === 'undefined') return api;

  // ───────────── 瀏覽器接線 ─────────────

  const PRINT_CSS = [
    '@page { margin: 18mm 16mm; }',
    'html { color: #000; background: #fff; }',
    'body { font-family: "Noto Serif TC", "Source Han Serif TC", "PMingLiU", serif; font-size: 12pt; line-height: 1.7; margin: 0 auto; max-width: 46em; }',
    'h1 { font-size: 18pt; margin: 0 0 4pt; }',
    'h2 { font-size: 14pt; margin: 18pt 0 4pt; break-after: avoid; page-break-after: avoid; }',
    'h3 { font-size: 11pt; margin: 12pt 0 4pt; color: #333; break-after: avoid; page-break-after: avoid; }',
    'hr { display: none; }',
    'p { margin: 4pt 0; }',
    'blockquote { margin: 6pt 0 2pt; padding: 0 0 0 10pt; border-left: 2pt solid #888; break-inside: avoid; page-break-inside: avoid; }',
    'mark { background: #fff0a6; color: inherit; padding: 0 1pt; }',
    'sub { vertical-align: baseline; font-size: 9pt; color: #555; }',
    'a { color: inherit; text-decoration: none; }',
    'code { font-size: 9pt; color: #555; }',
    '@media print { mark { -webkit-print-color-adjust: exact; print-color-adjust: exact; } }',
  ].join('\n');

  function create(host) {
    const { $, HL_COLOR_NAMES, exportLibraryMarkdown, highlightsOf, renderLibrary, renderNotesPanel, showToast, state } = host;

    let filter = load();
    let openMenu = null;

    function load() {
      try { return normalizeFilter(JSON.parse(localStorage.getItem(STORAGE))); } catch (_) { return normalizeFilter(null); }
    }
    function save() {
      try { localStorage.setItem(STORAGE, JSON.stringify(filter)); } catch (_) { /* 私密模式：不記也能用 */ }
    }

    function noteFilterActive() { return filterActive(filter); }
    function noteFilterOk(h) { return !filterActive(filter) || matchesFilter(h, filter, Date.now()); }
    function noteFilterKey() { return filterKey(filter); }
    function noteFilterNotesOnly() { return filter.notesOnly; }

    function setFilter(next) {
      filter = normalizeFilter(next);
      save();
      syncBars();
      if (typeof renderNotesPanel === 'function') renderNotesPanel();
      if (typeof renderLibrary === 'function') renderLibrary();
    }
    function toggleNoteFilterNotes() { setFilter(Object.assign({}, filter, { notesOnly: !filter.notesOnly })); }

    function bars() { return Array.from(document.querySelectorAll('.nx-bar')); }

    /** 每個篩選列的按鈕狀態跟著條件走；「只看筆記」按鈕也一起。 */
    function syncBars() {
      const on = filterActive(filter);
      for (const bar of bars()) {
        for (const b of bar.querySelectorAll('[data-nx-color]')) {
          const pressed = filter.colors.includes(b.dataset.nxColor);
          b.setAttribute('aria-pressed', pressed ? 'true' : 'false');
        }
        for (const b of bar.querySelectorAll('[data-nx-notes]')) b.setAttribute('aria-pressed', filter.notesOnly ? 'true' : 'false');
        const sel = bar.querySelector('[data-nx-days]');
        if (sel) sel.value = String(filter.days);
        const clr = bar.querySelector('[data-nx-clear]');
        if (clr) clr.hidden = !on;
        bar.classList.toggle('is-filtered', on);
      }
      const only = $('notesPanelOnly');
      if (only) {
        only.setAttribute('aria-pressed', filter.notesOnly ? 'true' : 'false');
        only.classList.toggle('active', filter.notesOnly);
      }
    }

    // ── 匯出選單 ──
    function menuItems(menu) { return Array.from(menu.querySelectorAll('[role="menuitem"]')).filter(b => !b.disabled); }

    function closeMenu(focusButton) {
      if (!openMenu) return;
      const { btn, menu } = openMenu;
      menu.hidden = true;
      btn.setAttribute('aria-expanded', 'false');
      openMenu = null;
      document.removeEventListener('pointerdown', onOutside, true);
      if (focusButton) btn.focus({ preventScroll: true });
    }
    function onOutside(e) {
      if (openMenu && !openMenu.wrap.contains(e.target)) closeMenu(false);
    }
    function showMenu(wrap, focusFirst) {
      const btn = wrap.querySelector('[data-nx-menu]');
      const menu = wrap.querySelector('[role="menu"]');
      if (!btn || !menu) return;
      if (openMenu && openMenu.menu === menu) { closeMenu(true); return; }
      closeMenu(false);
      const fp = state.currentFile;
      for (const b of menu.querySelectorAll('[data-nx-scope="one"]')) b.disabled = !fp;
      const note = menu.querySelector('.nx-menu-note');
      if (note) {
        const label = filterLabel(filter, HL_COLOR_NAMES);
        note.textContent = label ? `只匯出符合篩選（${label}）的劃線。` : '匯出全部劃線與筆記；設了篩選就只匯出符合的。';
      }
      menu.hidden = false;
      btn.setAttribute('aria-expanded', 'true');
      openMenu = { wrap, btn, menu };
      document.addEventListener('pointerdown', onOutside, true);
      if (focusFirst) { const it = menuItems(menu)[0]; if (it) it.focus({ preventScroll: true }); }
    }

    function onMenuKey(e) {
      if (!openMenu || !openMenu.wrap.contains(e.target)) return;
      if (e.isComposing || e.keyCode === 229) return;
      const items = menuItems(openMenu.menu);
      const i = items.indexOf(document.activeElement);
      if (e.key === 'Escape') { e.preventDefault(); closeMenu(true); return; }
      if (e.key === 'Tab') { closeMenu(false); return; }
      if (!items.length) return;
      if (e.key === 'ArrowDown') { e.preventDefault(); items[(i + 1) % items.length].focus(); }
      else if (e.key === 'ArrowUp') { e.preventDefault(); items[(i - 1 + items.length) % items.length].focus(); }
      else if (e.key === 'Home') { e.preventDefault(); items[0].focus(); }
      else if (e.key === 'End') { e.preventDefault(); items[items.length - 1].focus(); }
    }

    // ── 匯出／列印 ──
    function chosen(scope) {
      const fp = state.currentFile;
      const all = scope === 'one' ? (fp ? highlightsOf(fp) : []) : (state.highlights || []);
      const list = all.filter(noteFilterOk);
      const bookmarks = scope === 'one'
        ? (state.bookmarks || []).filter(b => b.filePath === fp)
        : (state.bookmarks || []);
      return { fp, list, bookmarks };
    }

    function kepanHelpers() {
      const payloads = new Map();
      const K = window.MdwKepan;
      return {
        async prepare(paths) {
          if (!K || typeof K.payloadFor !== 'function') return;
          let next = 0;
          const worker = async () => {
            while (next < paths.length) {
              const fp = paths[next++];
              try { payloads.set(fp, await K.payloadFor(fp)); } catch (_) { payloads.set(fp, null); }
            }
          };
          await Promise.all(Array.from({ length: Math.min(3, paths.length) }, worker));
        },
        kepanOf(fp, line) {
          const p = payloads.get(fp);
          return p ? kepanPathOf(K, p, fileNameOf(fp), line) : '';
        },
      };
    }

    function run(scope, mode) {
      const { fp, list, bookmarks } = chosen(scope);
      if (scope === 'one' && !fp) { showToast('請先開啟一篇經文', 'info'); return; }
      if (!list.length) {
        showToast(filterActive(filter) ? '沒有符合篩選的劃線' : (scope === 'one' ? '這一篇還沒有劃線' : '目前沒有劃線'), 'info');
        return;
      }
      const label = filterLabel(filter, HL_COLOR_NAMES);
      const name = scope === 'one' ? fileNameOf(fp).replace(/^dict:/, '') : '';
      const title = (scope === 'one' ? `${name}・劃線與筆記` : '我的劃線與筆記') + (label ? `（${label}）` : '');
      const k = kepanHelpers();
      return exportLibraryMarkdown({
        bookmarks,
        highlights: list,
        title,
        label: scope === 'one' ? `${name}-劃線與筆記` : (label ? '劃線與筆記-篩選' : '書籤劃線與筆記'),
        onlyWithHighlights: scope === 'one' || filterActive(filter),
        prepare: k.prepare,
        kepanOf: k.kepanOf,
        deliver: mode === 'print' ? (md => printMarkdown(md, title)) : undefined,
      });
    }

    /** 匯出的 Markdown 轉成排好的頁面，放進看不見的 iframe 列印（不開新分頁、不上傳）。 */
    function printMarkdown(md, title) {
      const sanitize = window.__mdwSanitizeRenderedHtml;
      if (typeof sanitize !== 'function' || !window.marked) { showToast('❌ 列印功能尚未載入，請重新整理頁面', 'error'); return; }
      let html;
      try { html = window.marked.parse(markToHtml(md)); } catch (_) { showToast('❌ 列印版面整理失敗', 'error'); return; }
      const frag = sanitize(html);
      const old = document.getElementById('nxPrintFrame');
      if (old) old.remove();
      const ifr = document.createElement('iframe');
      ifr.id = 'nxPrintFrame';
      ifr.className = 'nx-print-frame';
      ifr.title = '列印';
      ifr.setAttribute('aria-hidden', 'true');
      ifr.tabIndex = -1;
      document.body.appendChild(ifr);
      const d = ifr.contentDocument;
      d.open();
      d.write('<!doctype html><html lang="zh-Hant"><head><meta charset="utf-8"><title></title></head><body></body></html>');
      d.close();
      d.title = title || '劃線與筆記';
      const st = d.createElement('style');
      st.textContent = PRINT_CSS;
      d.head.appendChild(st);
      d.body.appendChild(d.importNode(frag, true));
      for (const a of d.querySelectorAll('a')) a.removeAttribute('href');
      const w = ifr.contentWindow;
      const cleanup = () => setTimeout(() => ifr.remove(), 500);
      w.addEventListener('afterprint', cleanup, { once: true });
      setTimeout(() => {
        try { w.focus(); w.print(); } catch (_) { showToast('❌ 這個瀏覽器無法列印，請改用「匯出」下載 Markdown', 'error'); ifr.remove(); }
      }, 50);
      setTimeout(() => { if (ifr.isConnected) ifr.remove(); }, 10 * 60 * 1000);
    }

    function onBarClick(e) {
      const bar = e.currentTarget;
      const color = e.target.closest('[data-nx-color]');
      if (color) {
        const c = color.dataset.nxColor;
        const colors = filter.colors.includes(c) ? filter.colors.filter(x => x !== c) : filter.colors.concat(c);
        setFilter(Object.assign({}, filter, { colors }));
        return;
      }
      if (e.target.closest('[data-nx-notes]')) { toggleNoteFilterNotes(); return; }
      if (e.target.closest('[data-nx-clear]')) { setFilter(null); return; }
      const menuBtn = e.target.closest('[data-nx-menu]');
      if (menuBtn) { showMenu(menuBtn.closest('.nx-menu-wrap'), e.detail === 0); return; }
      const act = e.target.closest('[data-nx-act]');
      if (act && bar.contains(act)) {
        const [scope, mode] = act.dataset.nxAct.split(':');
        closeMenu(false);
        run(scope, mode);
      }
    }

    function setupNotesExport() {
      for (const bar of bars()) {
        if (bar.dataset.nxReady) continue;
        bar.dataset.nxReady = '1';
        bar.addEventListener('click', onBarClick);
        bar.addEventListener('keydown', onMenuKey);
        const sel = bar.querySelector('[data-nx-days]');
        if (sel) sel.addEventListener('change', () => setFilter(Object.assign({}, filter, { days: Number(sel.value) })));
      }
      syncBars();
    }

    return { noteFilterActive, noteFilterOk, noteFilterKey, noteFilterNotesOnly, toggleNoteFilterNotes, setupNotesExport, printMarkdown };
  }

  api.create = create;
  return api;
});
