/* ================================================================
   mdWebview — 劃重點與筆記（閱讀畫面）（highlight-ui.js）

   原 app.js §17b：在經文上劃線、改色、取消；個人筆記的編輯框與小卡；頁邊記號；大綱的筆記數；
   全文搜尋「我的筆記」；setupHighlights。資料格式與合併規則在 highlights.js（MdwHighlights）。
   本篇筆記側欄與書籤抽屜在 notes-panel.js。
   拆檔規則見 ARCHITECTURE.md §0.1.1。需要的 app.js 工具由 app.js 第一次用到時
   以 create(host) 傳進來（host 列在下方 const {...} = host）。
   ================================================================ */
(function (root) {
  'use strict';

  function create(host) {
    const { $, HL, HL_COLOR_NAMES, STORAGE_KEYS, TOAST_ACTION_MIN_MS, a11yAnnounce, accountsEnabled, activeLocale, closeLibrary, closeMobileSidebars, escHtml, fallbackCopy, hlRt, isHansDisplay, isLibraryOpen, isMobileBrowser, isVirtualMode, libraryUi, log, noteFilterActive, noteFilterOk, noteUi, notesChanged, openAccountAuth, openFile, openLibrary, pageMarks, persistLibrary, renderBookmarksList, renderLibrary, saveLibraryPrefs, schedulePassageMarks, scrollToLine, setupNotesPanel, showToast, state, storage, syncMeta, ttsScheduleRepaint, updateBookmarkButtonUI } = host;

  // ═══════════════════════════════════════════════════════════
  // §17b HIGHLIGHTS（劃重點：朱筆底線，隸屬書籤）
  //
  // 選取經文 → 選字彈窗的色點 → 在字下畫一條有色細線。每處劃線一筆，存在
  // state.highlights（localStorage，登入後隨書籤同步，見 §14b 的 'l'），並一定掛在
  // 一個書籤下：劃線時檔案還不是書籤就自動加入；移除書籤會一併刪掉劃線。
  //
  // 畫線用 CSS Custom Highlight API（CSS.highlights + ::highlight()），不改動 DOM，
  // 所以不影響繁簡轉換、虛擬捲動與頁內搜尋。位置由 highlights.js 依「行號＋原文＋
  // 前後文」找回；經文改版後找到新位置就悄悄更新，找不到就標「找不到原處」，不刪資料。
  // ═══════════════════════════════════════════════════════════
  const HL_PAINT_DELAY_MS = 150;
  const HL_FLASH_MS = 1600;
  // 點已劃線處時叫出的彈窗；由 setupSelectionPopup 提供（共用選字彈窗）
  let hlShowEditPopup = null;

  function hlSupported() {
    return !!(window.CSS && CSS.highlights && typeof window.Highlight === 'function');
  }

  function highlightFromWire(w) {
    const h = { id: w.id, filePath: w.path, line: w.line, off: w.off, q: w.q, pre: w.pre || '', suf: w.suf || '', c: w.c, ts: w.updatedAt };
    if (typeof w.n === 'string') { h.n = w.n; h.nAt = w.nAt || w.updatedAt; }
    if (w.rv) { h.rv = w.rv; h.rvAt = w.rvAt || w.updatedAt; }
    return h;
  }

  function highlightsOf(filePath) {
    return (state.highlights || []).filter(h => h.filePath === filePath)
      .sort((a, b) => (a.line - b.line) || ((a.off || 0) - (b.off || 0)));
  }

  function isHighlightLost(id) {
    return !!hlRt.lost[id];
  }

  function saveHighlightLost() {
    storage.setJson(STORAGE_KEYS.HIGHLIGHTS_LOST, hlRt.lost);
  }

  const isInner = (fp) => !!root.MdwInternal && root.MdwInternal.is(fp);

  /** 主樹已載入、且檔案不在其中（辭典條目不判斷）。 */
  function isLibraryFileMissing(filePath) {
    if (!filePath || filePath.startsWith('dict:')) return false;
    if (isInner(filePath)) return host.internalMissing(filePath);
    const set = state.treeFileSet;
    return !!(set && set.size && !set.has(filePath));
  }

  function makeBookmarkEntry(filePath, title) {
    const fileName = title || filePath.replace(/^(?:dict|internal):/, '').split('/').pop().replace(/(?:\.md|\.page\.html)$/i, '');
    const entry = { filePath, fileName, time: new Date().toLocaleDateString(activeLocale()), ts: Date.now() };
    const seen = (state.recentFiles || []).find(r => r.filePath === filePath);
    if (seen && typeof seen.pct === 'number') { entry.pct = seen.pct; entry.line = seen.line || null; }
    return entry;
  }

  /** 劃線一定掛在書籤下：有劃線、卻沒有書籤的檔案補上書籤（例如另一台裝置同步過來）。 */
  function ensureBookmarksForHighlights() {
    const have = new Set((state.bookmarks || []).map(b => b.filePath));
    const tombs = syncMeta().tb;
    const newest = new Map();
    for (const h of state.highlights || []) {
      newest.set(h.filePath, Math.max(newest.get(h.filePath) || 0, h.ts || 0));
    }
    let added = false;
    for (const [fp, ts] of newest) {
      if (have.has(fp)) continue;
      // 書籤是在這些劃線之後才刪的：劃線的刪除也會跟著同步過來，不要把書籤救回來
      if ((tombs[fp] || 0) > ts) continue;
      state.bookmarks = state.bookmarks || [];
      state.bookmarks.unshift(makeBookmarkEntry(fp));
      added = true;
    }
    if (added) persistLibrary('b');
    return added;
  }

  function confirmRemoveBookmarkHighlights(filePaths) {
    const set = new Set(filePaths);
    const n = (state.highlights || []).filter(h => set.has(h.filePath)).length;
    if (!n) return true;
    return confirm(`這個書籤下有 ${n} 處劃線，移除書籤會一併刪除。確定要移除嗎？`);
  }

  function removeHighlightsOfFiles(filePaths) {
    const set = new Set(filePaths);
    const before = (state.highlights || []).length;
    state.highlights = (state.highlights || []).filter(h => {
      if (!set.has(h.filePath)) return true;
      delete hlRt.lost[h.id];
      return false;
    });
    if (state.highlights.length !== before) {
      persistLibrary('l');
      saveHighlightLost();
      scheduleHighlightPaint();
    }
  }

  /**
   * 書籤指向的檔案不在文庫了：用同檔名或同經號找到唯一的新位置就搬過去（劃線一起搬）；
   * 找不到就保留原樣，抽屜裡標「此文件已不在文庫」。
   */
  function reconcileMovedLibraryFiles() {
    if (!HL || !state.treeFileSet || !state.treeFileSet.size) return;
    const files = Array.from(state.treeFileSet);
    const now = Date.now();
    let changedB = false;
    let changedL = false;
    const paths = new Set((state.bookmarks || []).map(b => b.filePath).concat((state.highlights || []).map(h => h.filePath)));
    for (const oldPath of paths) {
      if (isInner(oldPath) || !isLibraryFileMissing(oldPath)) continue; // 內部測試文章不能搬到同檔名的公開經文
      const target = HL.findMovedFile(oldPath, files);
      if (!target) continue;
      const bm = (state.bookmarks || []).find(b => b.filePath === oldPath);
      const already = (state.bookmarks || []).some(b => b.filePath === target);
      if (bm) {
        if (already) state.bookmarks = state.bookmarks.filter(b => b !== bm);
        else { bm.filePath = target; bm.ts = now; }
        changedB = true;
      }
      for (const h of state.highlights || []) {
        if (h.filePath === oldPath) { h.filePath = target; h.ts = now; changedL = true; }
      }
      log.info(`書籤檔案已搬移：${oldPath} → ${target}`);
    }
    if (changedB) persistLibrary('b');
    if (changedL) persistLibrary('l');
    if (changedB || changedL || isLibraryOpen()) renderBookmarksList();
  }

  // ── 內文的文字索引：所有文字節點依序接起來（原文），並記下每一行的起點 ──
  function buildHighlightTextIndex(body) {
    const ds = window.mdDisplayScript;
    const conv = !!(ds && ds.isActive());
    const nodes = [];
    const nodeIndex = new Map();
    const lineStarts = [];
    let text = '';
    let lastLine = 0;
    const walker = document.createTreeWalker(body, NodeFilter.SHOW_ELEMENT | NodeFilter.SHOW_TEXT, {
      acceptNode(n) {
        if (n.nodeType === 3) return NodeFilter.FILTER_ACCEPT;
        const tag = n.tagName;
        if (tag === 'SCRIPT' || tag === 'STYLE' || tag === 'svg' || tag === 'SVG') return NodeFilter.FILTER_REJECT;
        if (n.classList.contains('mermaid-container') || n.classList.contains('katex-mathml')) return NodeFilter.FILTER_REJECT;
        return n.classList.contains('line-anchor') ? NodeFilter.FILTER_ACCEPT : NodeFilter.FILTER_SKIP;
      }
    });
    let n;
    while ((n = walker.nextNode())) {
      if (n.nodeType === 1) {
        const line = parseInt(n.getAttribute('data-line'), 10);
        if (line > lastLine) { lineStarts.push({ line, pos: text.length }); lastLine = line; }
        continue;
      }
      const orig = conv ? ds.originalText(n) : n.data;
      if (!orig.length) continue;
      nodeIndex.set(n, nodes.length);
      nodes.push({ n, pos: text.length, len: orig.length, dlen: n.data.length });
      text += orig;
    }
    return { text, nodes, nodeIndex, lineStarts, conv };
  }

  function hlNodeAt(idx, pos) {
    let lo = 0, hi = idx.nodes.length - 1, ans = -1;
    while (lo <= hi) {
      const mid = (lo + hi) >> 1;
      if (idx.nodes[mid].pos <= pos) { ans = mid; lo = mid + 1; } else hi = mid - 1;
    }
    return ans;
  }

  function hlScale(off, from, to) {
    return from === to ? off : Math.round(off * to / Math.max(1, from));
  }

  /** 文字索引的 [s, e) 轉成 DOM Range。 */
  function hlRangeOf(idx, s, e) {
    if (e <= s || !idx.nodes.length) return null;
    const i = hlNodeAt(idx, s);
    const j = hlNodeAt(idx, e - 1);
    if (i < 0 || j < 0) return null;
    const a = idx.nodes[i];
    const b = idx.nodes[j];
    try {
      const r = document.createRange();
      r.setStart(a.n, Math.min(a.dlen, hlScale(s - a.pos, a.len, a.dlen)));
      r.setEnd(b.n, Math.min(b.dlen, hlScale(e - b.pos, b.len, b.dlen)));
      return r;
    } catch (_) {
      return null;
    }
  }

  /** DOM 上的一點（Range 的端點）在文字索引裡的位置。 */
  function hlOffsetOf(idx, container, offset) {
    if (container && container.nodeType === 3 && idx.nodeIndex.has(container)) {
      const nd = idx.nodes[idx.nodeIndex.get(container)];
      return nd.pos + Math.min(nd.len, hlScale(offset, nd.dlen, nd.len));
    }
    // 端點在元素上：取該點之後第一個文字節點的起點
    const probe = document.createRange();
    try { probe.setStart(container, offset); } catch (_) { return null; }
    probe.collapse(true);
    let lo = 0, hi = idx.nodes.length - 1, ans = idx.nodes.length;
    while (lo <= hi) {
      const mid = (lo + hi) >> 1;
      let cmp;
      try { cmp = probe.comparePoint(idx.nodes[mid].n, 0); } catch (_) { cmp = 1; }
      if (cmp >= 0) { ans = mid; hi = mid - 1; } else lo = mid + 1;
    }
    return ans < idx.nodes.length ? idx.nodes[ans].pos : idx.text.length;
  }

  function clearHighlightPaint() {
    hlRt.painted = [];
    renderNoteMarks();
    decorateNoteToc();
    notesChanged();
    if (!hlSupported()) return;
    for (const c of HL.COLORS) setHighlightRanges(c, []);
    nudgeHighlightRepaint();
  }

  // 每個顏色常駐一個 Highlight 物件，更新時 clear()＋add()，而不是每次換一個新物件。
  // 換物件在部分瀏覽器（Safari）只有第一次建立會重畫，之後改色、再劃、刪除都不動。
  const hlObjects = {};
  function setHighlightRanges(color, ranges) {
    if (!hlSupported()) return;
    const name = `mdw-hl-${color}`;
    let h = hlObjects[color];
    if (!h) { h = hlObjects[color] = new Highlight(); }
    h.clear();
    for (const r of ranges) h.add(r);
    if (ranges.length) { if (CSS.highlights.get(name) !== h) CSS.highlights.set(name, h); }
    else CSS.highlights.delete(name);
  }

  // Safari／Firefox 改了 Highlight 內容後不一定重畫：下一個畫面輕推一下內文的圖層，強迫重繪。
  // Chromium 會自己重畫，不需要。
  const HL_NEEDS_NUDGE = typeof navigator !== 'undefined' && !/Chrome\/|Chromium\/|Edg\//.test(navigator.userAgent || '');
  let hlNudgeRaf = 0;
  function nudgeHighlightRepaint() {
    if (!HL_NEEDS_NUDGE || hlNudgeRaf) return;
    hlNudgeRaf = requestAnimationFrame(() => {
      hlNudgeRaf = 0;
      const body = $('markdownBody');
      if (!body) return;
      body.style.opacity = '0.999';
      requestAnimationFrame(() => { body.style.opacity = ''; });
    });
  }

  function ensureHighlightObserver(body) {
    if (!body || hlRt.observed === body || typeof MutationObserver !== 'function') return;
    if (hlRt.observer) hlRt.observer.disconnect();
    // 內文重畫、虛擬捲動載入新段落、繁簡轉換改寫文字，都要重新定位劃線
    hlRt.observer = new MutationObserver(() => { scheduleHighlightPaint(); ttsScheduleRepaint(); });
    hlRt.observer.observe(body, { childList: true, subtree: true, characterData: true });
    hlRt.observed = body;
  }

  function scheduleHighlightPaint(delay = HL_PAINT_DELAY_MS) {
    if (!HL) return;
    if (hlRt.timer) clearTimeout(hlRt.timer);
    hlRt.timer = setTimeout(paintHighlights, delay);
  }

  function paintHighlights() {
    hlRt.timer = null;
    const body = $('markdownBody');
    if (!HL || !body) return;
    ensureHighlightObserver(body);
    const fp = state.currentFile;
    const list = fp ? highlightsOf(fp) : [];
    // 互動網頁：字在隔離的內嵌頁裡，交給 page-marks.js 請頁面自己畫，位置由頁面回報
    if (pageMarks().active()) {
      if (hlSupported()) for (const c of HL.COLORS) setHighlightRanges(c, []);
      pageMarks().paint();
      updateHighlightLostBar();
      renderNoteMarks();
      notesChanged();
      return;
    }
    if (!list.length) {
      clearHighlightPaint();
      updateHighlightLostBar();
      return;
    }
    // 記下每處劃線所在的科／小標題，今日複習卡用（section-label.js，只記本機）
    if (window.MdwSectionLabel) window.MdwSectionLabel.rememberAll(list);
    const idx = buildHighlightTextIndex(body);
    const ls = idx.lineStarts;
    const virtual = isVirtualMode();
    const minLine = ls.length ? ls[0].line : 0;
    const maxLine = ls.length ? ls[ls.length - 1].line : 0;
    // 簡體顯示時，被切開的文字節點可能只剩簡體字，比對結果不足以改寫資料或判定遺失
    const trustworthy = !idx.conv;
    const byColor = {};
    for (const c of HL.COLORS) byColor[c] = [];
    const painted = [];
    let changed = false;
    let lostChanged = false;
    const now = Date.now();
    for (const h of list) {
      // 大檔只載入了一部分：這處劃線所在的段落還沒載入，先不判斷
      if (virtual && (h.line < minLine || h.line > maxLine)) continue;
      const loc = idx.text ? HL.locate(idx.text, h, ls) : null;
      if (!loc) {
        if (trustworthy && idx.text && !hlRt.lost[h.id]) { hlRt.lost[h.id] = 1; lostChanged = true; }
        continue;
      }
      if (hlRt.lost[h.id]) { delete hlRt.lost[h.id]; lostChanged = true; }
      if (trustworthy) {
        const a = HL.makeAnchor(idx.text, loc.s, loc.e, ls);
        if (a && (a.line !== h.line || a.off !== h.off || a.q !== h.q)) {
          Object.assign(h, a, { ts: Math.max(now, (h.ts || 0) + 1) });
          changed = true;
        }
      }
      const range = hlRangeOf(idx, loc.s, loc.e);
      if (!range) continue;
      (byColor[h.c] || byColor[HL.COLORS[0]]).push(range);
      painted.push({ id: h.id, range });
    }
    hlRt.painted = painted;
    for (const c of HL.COLORS) setHighlightRanges(c, byColor[c]);
    nudgeHighlightRepaint();
    if (changed) persistLibrary('l');
    if (lostChanged) { saveHighlightLost(); renderBookmarksList(); }
    updateHighlightLostBar();
    renderNoteMarks();
    decorateNoteToc();
    notesChanged();
    if (hlRt.flashId) flashHighlight(hlRt.flashId);
  }

  function flashHighlight(id) {
    const p = hlRt.painted.find(x => x.id === id);
    if (!p) return;
    hlRt.flashId = null;
    const rect = p.range.getBoundingClientRect();
    const scroller = $('content');
    if (scroller && rect.height && (rect.top < 60 || rect.bottom > window.innerHeight - 40)) {
      scroller.scrollTop += rect.top - window.innerHeight / 3;
    }
    if (!hlSupported()) return;
    CSS.highlights.set('mdw-hl-flash', new Highlight(p.range));
    setTimeout(() => CSS.highlights.delete('mdw-hl-flash'), HL_FLASH_MS);
  }

  /** 這一篇有劃線找不到原處時，在內文上方提示。 */
  function updateHighlightLostBar() {
    const body = $('markdownBody');
    if (!body || !body.parentNode) return;
    let bar = $('hlLostBar');
    const fp = state.currentFile;
    const n = fp ? highlightsOf(fp).filter(h => hlRt.lost[h.id]).length : 0;
    if (!n) { if (bar) bar.hidden = true; return; }
    if (!bar) {
      bar = document.createElement('div');
      bar.id = 'hlLostBar';
      bar.className = 'hl-lost-bar';
      bar.setAttribute('role', 'status');
      bar.innerHTML = '<span class="hl-lost-text"></span><button type="button" class="hl-lost-view">查看</button>';
      bar.querySelector('.hl-lost-view').addEventListener('click', () => {
        if (!state.currentFile) return;
        libraryUi.hlOpen[state.currentFile] = true;
        saveLibraryPrefs();
        openLibrary('bookmarks');
      });
    }
    if (bar.nextSibling !== body) body.parentNode.insertBefore(bar, body);
    bar.querySelector('.hl-lost-text').textContent = `這一篇有 ${n} 處劃線在目前的經文裡找不到原處（經文可能已修改），劃線內容仍保留在書籤裡。`;
    bar.hidden = false;
  }

  /**
   * 以選取的範圍新增一處劃線。與既有劃線重疊時合併成一處（顏色用這次選的）。
   * @returns {string|false} 新劃線的 id；沒有新增時回傳 false
   */
  function createHighlightFromRange(range, color, opts) {
    const fp = state.currentFile;
    if (!HL || !fp || !range) return false;
    const at = range.page ? pageMarks().fromSelection(range) : anchorInBody(range, fp);
    if (!at) return false;
    const id = addHighlight(fp, at.a, at.merged, color);
    if (range.page) pageMarks().created(id, range);
    const addedBookmark = bookmarkForHighlight(fp);
    renderBookmarksList();
    paintHighlights();
    if (!hlSupported()) showToast('已劃線並存入書籤；這個瀏覽器版本無法顯示底線，請更新瀏覽器', 'warning', 4000);
    // 接著直接開筆記框時不跳這則提示（手機上會蓋住編輯框的按鈕；頁首的書籤鈕已變成「已加書籤」）
    else if (addedBookmark && !(opts && opts.quiet)) showToast('已劃線，並把這一篇加入書籤', 'success');
    return id;
  }

  /** 經文裡選取的範圍 → { a 定位資料, merged 重疊而要併掉的舊劃線 id }；不能劃時回 null。 */
  function anchorInBody(range, fp) {
    const body = $('markdownBody');
    if (!body || !body.contains(range.commonAncestorContainer)) return null;
    const idx = buildHighlightTextIndex(body);
    const s0 = hlOffsetOf(idx, range.startContainer, range.startOffset);
    const e0 = hlOffsetOf(idx, range.endContainer, range.endOffset);
    if (s0 == null || e0 == null) return null;
    let t = HL.trimRange(idx.text, s0, e0);
    if (!t) return null;
    // 與這一篇既有的劃線重疊：併成一處
    const merged = [];
    for (const h of highlightsOf(fp)) {
      const loc = HL.locate(idx.text, h, idx.lineStarts);
      if (loc && loc.s < t.e && loc.e > t.s) {
        merged.push(h.id);
        t = { s: Math.min(t.s, loc.s), e: Math.max(t.e, loc.e) };
      }
    }
    if (t.e - t.s > HL.LIMITS.maxQuote) {
      showToast(`一次最多劃 ${HL.LIMITS.maxQuote} 個字，請分段劃線`, 'warning');
      return null;
    }
    const a = HL.makeAnchor(idx.text, t.s, t.e, idx.lineStarts);
    return a && { a, merged };
  }

  /** 存一處新劃線，併掉 merged 那幾處；回傳新的 id。 */
  function addHighlight(fp, a, merged, color) {
    const c = HL.COLORS.includes(color) ? color : HL.COLORS[0];
    // 被併掉的劃線若有筆記，筆記接到新的這一處（依位置先後，空一行隔開）
    const mergedNotes = (state.highlights || []).filter(h => merged.includes(h.id) && hasNote(h))
      .sort((x, y) => (x.line - y.line) || ((x.off || 0) - (y.off || 0))).map(h => h.n.trim());
    state.highlights = (state.highlights || []).filter(h => !merged.includes(h.id));
    const item = Object.assign({ id: HL.newId(), filePath: fp }, a, { c, ts: Date.now() });
    if (mergedNotes.length) { item.n = HL.cleanNote(mergedNotes.join('\n\n')); item.nAt = item.ts; }
    state.highlights.push(item);
    persistLibrary('l');
    return item.id;
  }

  /** 劃線一定掛在書籤下：這一篇還不是書籤就加入。回傳是不是剛加的。 */
  function bookmarkForHighlight(fp) {
    if (!(state.bookmarks || []).some(b => b.filePath === fp)) {
      const titleEl = document.querySelector('#contentHeader .file-title');
      state.bookmarks = state.bookmarks || [];
      state.bookmarks.unshift(makeBookmarkEntry(fp, titleEl ? (titleEl.dataset.bmTitle ?? titleEl.textContent) : (pageMarks().active() ? pageMarks().title() : '')));
      persistLibrary('b');
      updateBookmarkButtonUI(fp);
      return true;
    }
    return false;
  }

  function recolorHighlight(id, color) {
    const h = (state.highlights || []).find(x => x.id === id);
    if (!h || !HL.COLORS.includes(color) || h.c === color) return;
    h.c = color;
    h.ts = Math.max(Date.now(), (h.ts || 0) + 1);
    persistLibrary('l');
    renderBookmarksList();
    paintHighlights();
  }

  function removeHighlight(id) {
    const list = state.highlights || [];
    const idx = list.findIndex(h => h.id === id);
    if (idx < 0) return;
    const removed = list[idx];
    state.highlights = list.filter(h => h.id !== id);
    delete hlRt.lost[id];
    saveHighlightLost();
    persistLibrary('l');
    renderBookmarksList();
    paintHighlights();
    // 劃線刪了沒有確認框，所以給一次反悔的機會。
    showToast('已刪除劃線', 'success', TOAST_ACTION_MIN_MS, { action: { label: '復原', onClick: () => {
      if ((state.highlights || []).some(h => h.id === removed.id)) return;
      const next = (state.highlights || []).slice();
      next.splice(Math.min(idx, next.length), 0, removed);
      state.highlights = next;
      persistLibrary('l');
      renderBookmarksList();
      paintHighlights();
      showToast('已復原劃線', 'success');
    } } });
  }

  function copyHighlightText(id) {
    const h = (state.highlights || []).find(x => x.id === id);
    if (!h) return;
    const ds = window.mdDisplayScript;
    const text = isHansDisplay() && ds && ds.isLoaded() ? ds.toContent(h.q) : h.q;
    const ok = () => showToast('已複製劃線文字', 'success');
    if (navigator.clipboard && navigator.clipboard.writeText) {
      navigator.clipboard.writeText(text).then(ok).catch(() => { if (fallbackCopy(text)) ok(); else showToast('❌ 複製失敗', 'error'); });
    } else if (fallbackCopy(text)) ok();
    else showToast('❌ 複製失敗', 'error');
  }

  /** 點在哪一處劃線上（以底線所在的行框判斷，含下方一點空間）。 */
  function highlightAtPoint(x, y) {
    for (const p of hlRt.painted) {
      const rects = p.range.getClientRects();
      for (const r of rects) {
        if (x >= r.left - 1 && x <= r.right + 1 && y >= r.top - 1 && y <= r.bottom + 6) return p;
      }
    }
    return null;
  }

  function openHighlightInReader(id) {
    const h = (state.highlights || []).find(x => x.id === id);
    if (!h) return;
    if (isLibraryFileMissing(h.filePath)) { showToast('此文件已不在文庫', 'warning'); return; }
    closeLibrary(false);
    if (pageMarks().isPage(h.filePath)) {
      pageMarks().go(id, false, h.filePath);
      if (state.currentFile !== h.filePath) openFile(h.filePath);
      return;
    }
    hlRt.flashId = id;
    if (state.currentFile === h.filePath) {
      scrollToLine(h.line);
      scheduleHighlightPaint(60);
    } else {
      openFile(h.filePath, h.line);
    }
  }

  /** 書籤下的劃線清單（抽屜用）。 */
  function libraryHighlightsHtml(filePath, q) {
    // 劃線篩選（顏色、有筆記、日期，notes-export.js）：只列符合的，並自動展開
    const filtered = noteFilterActive();
    const list = highlightsOf(filePath).filter(noteFilterOk);
    if (!list.length) return '';
    const matchQ = !!q && list.some(h => highlightMatches(h, q));
    const open = !!libraryUi.hlOpen[filePath] || matchQ || filtered;
    const lost = list.filter(h => hlRt.lost[h.id]).length;
    const notes = list.filter(hasNote).length;
    let html = `<button type="button" class="library-hl-toggle" data-hl-toggle="${escHtml(filePath)}" aria-expanded="${open}">`
      + `<span class="library-chevron" aria-hidden="true">${open ? '▾' : '▸'}</span>`
      + `<span>${list.length} 處劃線${notes ? `・${notes} 則筆記` : ''}</span>`
      + (lost ? `<span class="library-hl-lost">${lost} 處找不到原處</span>` : '')
      + `</button>`;
    if (!open) return html;
    html += '<ul class="library-hl-list">';
    for (const h of list) {
      const isLost = !!hlRt.lost[h.id];
      const quote = h.q.length > 80 ? `${h.q.slice(0, 80)}…` : h.q;
      html += `<li class="library-hl-item${isLost ? ' lost' : ''}" data-color="${escHtml(h.c)}">`
        + `<button type="button" class="library-hl-open" data-hl-open="${escHtml(h.id)}" title="${isLost ? '找不到原處：經文可能已修改' : HL.placeText(h.filePath, h.line)}">`
        + `<span class="library-hl-mark" aria-label="${HL_COLOR_NAMES[h.c] || ''}色"></span>`
        + `<span class="library-hl-quote">${escHtml(quote)}</span>`
        + (isLost ? '<span class="library-hl-lost">找不到原處</span>' : '')
        + `</button>`
        + `<button type="button" class="library-hl-act" data-hl-copy="${escHtml(h.id)}" title="複製劃線文字" aria-label="複製劃線文字">⧉</button>`
        + `<button type="button" class="library-hl-act" data-del-hl="${escHtml(h.id)}" title="刪除這處劃線" aria-label="刪除這處劃線">✕</button>`
        + (hasNote(h)
          ? `<button type="button" class="library-hl-note" data-hl-open="${escHtml(h.id)}" data-no-t2s title="打開這處劃線">`
            + `<span class="library-hl-note-ico" aria-hidden="true">✎</span><span class="library-hl-note-text">${escHtml(h.n.length > 160 ? `${h.n.slice(0, 160)}…` : h.n)}</span></button>`
          : '')
        + `</li>`;
    }
    return html + '</ul>';
  }

  /** 抽屜裡與劃線有關的點擊；處理了就回傳 true。 */
  function handleHighlightLibraryClick(e) {
    const toggle = e.target.closest('[data-hl-toggle]');
    if (toggle) {
      const fp = toggle.getAttribute('data-hl-toggle');
      if (libraryUi.hlOpen[fp]) delete libraryUi.hlOpen[fp];
      else libraryUi.hlOpen[fp] = true;
      saveLibraryPrefs();
      renderLibrary();
      return true;
    }
    const copy = e.target.closest('[data-hl-copy]');
    if (copy) { copyHighlightText(copy.getAttribute('data-hl-copy')); return true; }
    const del = e.target.closest('[data-del-hl]');
    if (del) { removeHighlight(del.getAttribute('data-del-hl')); return true; }
    const open = e.target.closest('[data-hl-open]');
    if (open) { openHighlightInReader(open.getAttribute('data-hl-open')); return true; }
    const missing = e.target.closest('[data-missing-file]');
    if (missing) {
      const fp = missing.getAttribute('data-missing-file');
      if (highlightsOf(fp).length) {
        libraryUi.hlOpen[fp] = true;
        saveLibraryPrefs();
        renderLibrary();
      } else {
        showToast('此文件已不在文庫', 'warning');
      }
      return true;
    }
    return false;
  }

  // ── 個人筆記（掛在劃線上，2026-12-03）──────────────────────────
  // 一處劃線一則筆記：h.n（純文字）、h.nAt（筆記最後修改時間）。隨劃線存在 localStorage、
  // 登入後隨劃線同步；筆記與劃線各自比新舊（HL.mergeNote）。訪客不能寫（有帳號系統的網站）。
  // 畫面：點劃線的彈窗「筆記」→ 手機下方編輯框、桌機就地小卡；有筆記的劃線在頁邊（或劃線尾端）
  // 有一個小圓點；書籤抽屜與大綱也標出筆記。
  const NOTE_MAX = HL ? HL.LIMITS.maxNote : 1000;
  const NOTE_TOTAL_MAX = HL ? HL.LIMITS.maxNotesTotal : 500000;
  const NOTE_TIP_DELAY_MS = 250;
  const NOTE_AUTOSAVE_MS = 800;   // 打字停手多久自動儲存

  function hasNote(h) {
    return !!(h && typeof h.n === 'string' && h.n.trim());
  }

  /** 篩選比對：劃線原文或筆記（小寫比對）。 */
  function highlightMatches(h, q) {
    return h.q.toLowerCase().includes(q) || (hasNote(h) && h.n.toLowerCase().includes(q));
  }

  /** 有帳號系統的網站要登入才能寫；單機版（沒有帳號）一律可寫，只存在本機。 */
  function canWriteNotes() {
    return !!state.account.user || !accountsEnabled();
  }

  function askLoginForNotes() {
    showToast('登入後可寫筆記，筆記會同步到你的每一台裝置', 'info', 3500);
    openAccountAuth('login', {});
  }

  function findHighlight(id) {
    return (state.highlights || []).find(x => x.id === id) || null;
  }

  /** 手機與直向平板用下方編輯框；桌機與橫向平板用貼在劃線旁的小卡。 */
  function noteUseSheet() {
    return window.matchMedia('(max-width: 768px), (pointer: coarse) and (orientation: portrait)').matches;
  }

  /**
   * 存一則筆記（空字串＝刪除筆記）。回傳是否成功。
   * 合計字數超過上限時不存（縮短或刪除一律可以）。
   */
  function saveHighlightNote(id, text, opts) {
    const quiet = !!(opts && opts.quiet);
    const h = findHighlight(id);
    if (!h || !HL) return false;
    const n = HL.cleanNote(text);
    const old = typeof h.n === 'string' ? h.n : '';
    if (n === old.trim()) return true;
    if (!n && !hasNote(h)) return true;
    const total = HL.notesTotal(state.highlights) - HL.noteLength(old) + HL.noteLength(n);
    if (HL.noteLength(n) > HL.noteLength(old) && total > NOTE_TOTAL_MAX) {
      if (quiet && noteUi.capWarned === id) return false;
      noteUi.capWarned = id;
      showToast(`筆記合計已達上限 ${NOTE_TOTAL_MAX.toLocaleString()} 字，請先整理舊的筆記`, 'warning', 5000);
      return false;
    }
    const now = Date.now();
    h.n = n;
    h.nAt = Math.max(now, (h.nAt || 0) + 1);
    h.ts = Math.max(now, (h.ts || 0) + 1);
    persistLibrary('l');
    renderBookmarksList();
    renderNoteMarks();
    decorateNoteToc();
    notesChanged();
    if (quiet) {
      if (n && total > NOTE_TOTAL_MAX * 0.8 && noteUi.nearWarned !== id) {
        noteUi.nearWarned = id;
        showToast(`筆記合計已用 ${Math.round(total / NOTE_TOTAL_MAX * 100)}%（上限 ${NOTE_TOTAL_MAX.toLocaleString()} 字）`, 'info', 4500);
      }
    } else if (n && total > NOTE_TOTAL_MAX * 0.8) {
      showToast(`已儲存筆記。筆記合計已用 ${Math.round(total / NOTE_TOTAL_MAX * 100)}%（上限 ${NOTE_TOTAL_MAX.toLocaleString()} 字）`, 'info', 4500);
    } else {
      showToast(n ? '已儲存筆記' : '已刪除筆記', 'success');
    }
    return true;
  }

  function ensureNoteEditor() {
    if (noteUi.el) return noteUi.el;
    const el = document.createElement('div');
    el.id = 'hlNoteEditor';
    el.className = 'hl-note-editor';
    el.hidden = true;
    el.setAttribute('role', 'dialog');
    el.setAttribute('aria-labelledby', 'hlNoteTitle');
    const mod = /Mac|iPhone|iPad/.test(navigator.platform || navigator.userAgent || '') ? '⌘' : 'Ctrl';
    el.innerHTML = `
      <div class="hl-note-grab" aria-hidden="true"></div>
      <div class="hl-note-head"><span class="hl-note-title" id="hlNoteTitle">筆記</span><span class="hl-note-where"></span></div>
      <div class="hl-note-quote"></div>
      <textarea class="hl-note-text" id="hlNoteText" rows="4" placeholder="寫下這段的心得…（自動儲存；不寫直接關閉，劃線會保留）" aria-label="筆記內容" aria-describedby="hlNoteCount hlNoteStatus"></textarea>
      <div class="hl-note-foot">
        <span class="hl-note-count" id="hlNoteCount" title="每則筆記最多 ${NOTE_MAX.toLocaleString()} 字，超過的字不會輸入"></span>
        <button type="button" class="hl-note-del">刪除筆記</button>
        <span class="hl-note-status" id="hlNoteStatus" role="status" aria-live="polite"></span>
        <span class="hl-note-keys" aria-hidden="true">Esc 或 ${mod}＋Enter 關閉</span>
        <button type="button" class="hl-note-save">完成</button>
      </div>`;
    document.body.appendChild(el);
    noteUi.el = el;
    const ta = el.querySelector('.hl-note-text');
    ta.addEventListener('input', () => {
      // 以「字」計（罕見字的代理對算一個字），超過就截掉
      const chars = Array.from(ta.value);
      if (chars.length > NOTE_MAX) {
        const pos = ta.selectionStart;
        ta.value = chars.slice(0, NOTE_MAX).join('');
        try { ta.setSelectionRange(Math.min(pos, ta.value.length), Math.min(pos, ta.value.length)); } catch (_) {}
        showToast(`每則筆記最多 ${NOTE_MAX.toLocaleString()} 字`, 'warning');
      }
      updateNoteCount();
      if (noteUi.id) noteUi.drafts.set(noteUi.id, ta.value);
      // 打字中自動儲存：停手一下就存（不跳提示，框內顯示「已自動儲存」）
      setNoteStatus('自動儲存中…');
      clearTimeout(noteUi.saveTimer);
      noteUi.saveTimer = setTimeout(() => flushNoteEditor(), NOTE_AUTOSAVE_MS);
    });
    // 離開輸入框（點別處、切到別的 App）也存
    ta.addEventListener('blur', () => flushNoteEditor());
    ta.addEventListener('keydown', (e) => {
      if (e.key === 'Enter' && (e.metaKey || e.ctrlKey)) { e.preventDefault(); closeNoteEditor(); }
    });
    el.addEventListener('keydown', (e) => {
      if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); closeNoteEditor(); }
    });
    el.querySelector('.hl-note-save').addEventListener('click', () => closeNoteEditor());
    el.querySelector('.hl-note-del').addEventListener('click', () => {
      const id = noteUi.id;
      if (!id) return;
      const h = findHighlight(id);
      const before = noteUi.openText || (h ? h.n : '') || '';
      el.querySelector('.hl-note-text').value = '';
      noteUi.drafts.delete(id);
      closeNoteEditor({ silent: true });
      if (before) {
        showToast('已刪除筆記', 'success', TOAST_ACTION_MIN_MS, { action: { label: '復原', onClick: () => saveHighlightNote(id, before) } });
      }
    });
    // 點編輯框以外：自動儲存並收起
    document.addEventListener('pointerdown', (e) => {
      if (!noteUi.id || el.hidden || el.contains(e.target)) return;
      if (e.target.closest && e.target.closest('.hl-note-mark, #selectionSharePopup')) return;
      closeNoteEditor();
    }, true);
    // 換頁、關分頁、App 切到背景：先存
    window.addEventListener('pagehide', () => flushNoteEditor());
    document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'hidden') flushNoteEditor(); });
    const vv = window.visualViewport;
    if (vv) {
      const fit = () => { if (!el.hidden && noteUi.mode === 'sheet') placeNoteSheet(); };
      vv.addEventListener('resize', fit);
      vv.addEventListener('scroll', fit);
    }
    return el;
  }

  function updateNoteCount() {
    const el = noteUi.el;
    if (!el) return;
    const n = Array.from(el.querySelector('.hl-note-text').value).length;
    const c = el.querySelector('.hl-note-count');
    c.textContent = `${n.toLocaleString()}／${NOTE_MAX.toLocaleString()}`;
    c.classList.toggle('near', n >= NOTE_MAX * 0.9);
  }

  /** 下方編輯框：貼齊可見範圍的底部（iOS 鍵盤彈出時 visualViewport 會變矮）。 */
  function placeNoteSheet() {
    const el = noteUi.el;
    const vv = window.visualViewport;
    const bottom = vv ? Math.max(0, window.innerHeight - (vv.height + vv.offsetTop)) : 0;
    el.style.left = '';
    el.style.top = '';
    el.style.bottom = `${bottom}px`;
    el.style.maxHeight = `${Math.max(180, (vv ? vv.height : window.innerHeight) - 16)}px`;
  }

  /** 小卡：放在劃線最後一行下方，下方不夠就放第一行上方；位置以文件座標（跟著內文捲動）。 */
  function placeNoteCard(range) {
    const el = noteUi.el;
    el.style.bottom = '';
    el.style.maxHeight = '';
    const vw = window.innerWidth;
    const vh = window.innerHeight;
    const w = Math.min(460, vw - 20);
    el.style.width = `${w}px`;
    const rects = range ? range.getClientRects() : [];
    const first = rects.length ? rects[0] : null;
    const last = rects.length ? rects[rects.length - 1] : null;
    const h = el.offsetHeight || 220;
    let top, left;
    if (last) {
      top = last.bottom + 10;
      if (top + h > vh - 8 && first && first.top - h - 10 > 8) top = first.top - h - 10;
      left = Math.min(Math.max(10, last.left - 24), vw - w - 10);
    } else {
      top = Math.max(10, (vh - h) / 2);
      left = (vw - w) / 2;
    }
    el.style.top = `${Math.max(4, top) + window.scrollY}px`;
    el.style.left = `${left + window.scrollX}px`;
  }

  function paintedRangeOf(id) {
    const p = hlRt.painted.find(x => x.id === id);
    return p ? p.range : null;
  }

  /** 打開筆記編輯：訪客先請登入。range 是劃線在畫面上的位置（小卡用）。 */
  function openNoteEditor(id, range) {
    if (!canWriteNotes()) { askLoginForNotes(); return; }
    const h = findHighlight(id);
    if (!h) return;
    if (isInner(h.filePath) && host.openInnerNote(h)) return; // 內部測試文章：公開與自己的寫在同一個面板
    // 正開著別處的筆記：先存好再換
    if (noteUi.id && noteUi.id !== id) closeNoteEditor();
    const el = ensureNoteEditor();
    noteUi.id = id;
    noteUi.openText = h.n || '';
    noteUi.capWarned = null;
    setNoteStatus('自動儲存');
    noteUi.mode = noteUseSheet() ? 'sheet' : 'card';
    el.className = `hl-note-editor ${noteUi.mode}`;
    el.setAttribute('data-color', h.c);
    el.setAttribute('aria-modal', noteUi.mode === 'sheet' ? 'true' : 'false');
    el.querySelector('.hl-note-title').textContent = hasNote(h) ? '編輯筆記' : '寫筆記';
    el.querySelector('.hl-note-where').textContent = `${(pageMarks().active() && window.MdwSectionLabel.of(h)) || HL.placeText(h.filePath, h.line)}・${HL_COLOR_NAMES[h.c] || ''}色`;
    const quote = h.q.length > 120 ? `${h.q.slice(0, 120)}…` : h.q;
    el.querySelector('.hl-note-quote').textContent = quote;
    const ta = el.querySelector('.hl-note-text');
    ta.value = noteUi.drafts.has(id) ? noteUi.drafts.get(id) : (h.n || '');
    el.querySelector('.hl-note-del').hidden = !hasNote(h);
    updateNoteCount();
    el.hidden = false;
    if (noteUi.mode === 'sheet') placeNoteSheet();
    else placeNoteCard(range || paintedRangeOf(id));
    try { ta.focus({ preventScroll: true }); } catch (_) { ta.focus(); }
    try { ta.setSelectionRange(ta.value.length, ta.value.length); } catch (_) {}
    a11yAnnounce(hasNote(h) ? '編輯筆記' : '寫筆記');
  }

  function setNoteStatus(text) {
    const st = noteUi.el && noteUi.el.querySelector('.hl-note-status');
    if (st && st.textContent !== text) st.textContent = text;
  }

  /**
   * 自動儲存（打字停手、離開輸入框、換頁時）：存目前輸入框的字，不收起、不跳提示。
   * 合計超過上限存不進去時，字留在草稿，提示一次。
   */
  function flushNoteEditor() {
    clearTimeout(noteUi.saveTimer);
    noteUi.saveTimer = 0;
    const el = noteUi.el;
    const id = noteUi.id;
    if (!el || el.hidden || !id) return true;
    const ta = el.querySelector('.hl-note-text');
    const h = findHighlight(id);
    if (!h) return true;
    if (HL.cleanNote(ta.value) === (h.n || '').trim()) {
      noteUi.drafts.delete(id);
      if (h.n && noteUi.el.querySelector('.hl-note-status').textContent === '自動儲存中…') setNoteStatus('已自動儲存');
      return true;
    }
    const ok = saveHighlightNote(id, ta.value, { quiet: true });
    if (ok) {
      noteUi.drafts.delete(id);
      setNoteStatus(HL.cleanNote(ta.value) ? '已自動儲存' : '自動儲存');
      el.querySelector('.hl-note-del').hidden = !hasNote(findHighlight(id));
    } else {
      noteUi.drafts.set(id, ta.value);
      setNoteStatus('未儲存：筆記合計已達上限');
    }
    return ok;
  }

  /**
   * 收起編輯框，一律先自動儲存（Esc、點別處、完成、⌘／Ctrl＋Enter 都一樣，2026-12-03 使用者指定：不再要讀者確認）。
   * 清空內容＝刪除筆記（可復原）。opts.silent：不跳提示（刪除筆記鈕自己跳）。
   */
  function closeNoteEditor(opts) {
    const el = noteUi.el;
    if (!el || el.hidden) return;
    const id = noteUi.id;
    const silent = !!(opts && opts.silent);
    let saved = true;
    let msg = '';
    if (id) {
      const before = noteUi.openText || '';
      saved = flushNoteEditor();
      const h = findHighlight(id);
      const now = h && hasNote(h) ? h.n : '';
      if (saved && now !== before) {
        if (!now && before) msg = 'deleted';
        else msg = 'saved';
      }
      if (saved && !silent && msg === 'deleted') {
        showToast('已刪除筆記', 'success', TOAST_ACTION_MIN_MS, { action: { label: '復原', onClick: () => saveHighlightNote(id, before) } });
      } else if (saved && !silent && msg === 'saved') {
        showToast('已自動儲存筆記', 'success');
      } else if (!saved && !silent) {
        showToast('筆記合計已達上限，這次的修改沒有存；字留著，下次打開會接著寫', 'warning', 5000);
      }
    }
    el.hidden = true;
    noteUi.id = null;
    noteUi.openText = '';
  }

  // ── 頁邊記號：有筆記的劃線旁一個小圓點（在內文之外的一層，不改動經文 DOM）──
  function ensureNoteMarkLayer(body) {
    let layer = $('hlNoteMarks');
    if (!layer) {
      layer = document.createElement('div');
      layer.id = 'hlNoteMarks';
      layer.className = 'hl-note-marks';
      layer.setAttribute('data-no-t2s', '');
      layer.addEventListener('click', (e) => {
        const b = e.target.closest('.hl-note-mark');
        if (!b) return;
        e.preventDefault();
        hideNoteTip();
        const id = b.getAttribute('data-hl-note');
        const h = findHighlight(id);
        if (!h) return;
        if (canWriteNotes()) openNoteEditor(id, paintedRangeOf(id));
        else if (hlShowEditPopup) hlShowEditPopup(h, paintedRangeOf(id) || b);
      });
      layer.addEventListener('mouseover', (e) => {
        const b = e.target.closest('.hl-note-mark');
        if (b) scheduleNoteTip(b);
      });
      layer.addEventListener('mouseout', (e) => {
        if (e.target.closest('.hl-note-mark')) hideNoteTip();
      });
      layer.addEventListener('focusin', (e) => {
        const b = e.target.closest('.hl-note-mark');
        if (b) scheduleNoteTip(b, 0);
      });
      layer.addEventListener('focusout', hideNoteTip);
    }
    if (layer.parentNode !== body.parentNode) body.parentNode.insertBefore(layer, body);
    if (!noteUi.ro && window.ResizeObserver) {
      noteUi.ro = new ResizeObserver(() => scheduleNoteMarks());
      noteUi.ro.observe(body);
      window.addEventListener('resize', () => scheduleNoteMarks());
    }
    return layer;
  }

  function scheduleNoteMarks() {
    clearTimeout(noteUi.layoutTimer);
    noteUi.layoutTimer = setTimeout(renderNoteMarks, 120);
  }

  function renderNoteMarks() {
    schedulePassageMarks(); // 離線段落的頁邊耳機（同一時機重排）
    const body = $('markdownBody');
    if (!body || !body.parentNode) return;
    const layer = $('hlNoteMarks');
    if (pageMarks().active()) { if (layer) layer.textContent = ''; return; } // 記號畫在內嵌頁裡面
    const items = [];
    for (const p of hlRt.painted) {
      const h = findHighlight(p.id);
      if (hasNote(h)) items.push({ p, h });
    }
    if (!items.length) { if (layer) layer.textContent = ''; return; }
    const lay = ensureNoteMarkLayer(body);
    const origin = lay.getBoundingClientRect();
    const br = body.getBoundingClientRect();
    const area = ($('content') || body.parentNode).getBoundingClientRect();
    const gutter = area.right - br.right >= 34;
    const used = [];
    let html = '';
    for (const { p, h } of items) {
      const rects = p.range.getClientRects();
      if (!rects.length) continue;
      const first = rects[0];
      const last = rects[rects.length - 1];
      let x, y;
      if (gutter) {
        x = br.right - origin.left + 10;
        y = first.top - origin.top + (first.height - 18) / 2;
        // 同一行有兩則筆記：往右排開
        while (used.some(u => Math.abs(u.y - y) < 14 && Math.abs(u.x - x) < 16)) x += 20;
      } else {
        x = last.right - origin.left - 2;
        y = last.top - origin.top - 10;
      }
      used.push({ x, y });
      const brief = h.n.replace(/\s+/g, ' ').slice(0, 40);
      html += `<button type="button" class="hl-note-mark${gutter ? ' gutter' : ''}" data-hl-note="${escHtml(h.id)}" data-color="${escHtml(h.c)}"`
        + ` style="left:${Math.round(x)}px;top:${Math.round(y)}px" aria-label="${escHtml(`筆記：${brief}`)}">✎</button>`;
    }
    lay.innerHTML = html;
  }

  function scheduleNoteTip(btn, delay = NOTE_TIP_DELAY_MS) {
    clearTimeout(noteUi.tipTimer);
    noteUi.tipTimer = setTimeout(() => showNoteTip(btn), delay);
  }

  function showNoteTip(btn) {
    const h = findHighlight(btn.getAttribute('data-hl-note'));
    if (!hasNote(h)) return;
    let tip = noteUi.tip;
    if (!tip) {
      tip = noteUi.tip = document.createElement('div');
      tip.className = 'hl-note-tip';
      tip.setAttribute('role', 'tooltip');
      tip.setAttribute('data-no-t2s', '');
      document.body.appendChild(tip);
    }
    tip.textContent = h.n;
    tip.hidden = false;
    const r = btn.getBoundingClientRect();
    const w = Math.min(260, window.innerWidth - 20);
    tip.style.width = `${w}px`;
    let left = r.right + 8;
    if (left + w > window.innerWidth - 10) left = Math.max(10, r.left - w - 8);
    tip.style.left = `${left + window.scrollX}px`;
    tip.style.top = `${Math.max(4, r.top - 4) + window.scrollY}px`;
  }

  function hideNoteTip() {
    clearTimeout(noteUi.tipTimer);
    if (noteUi.tip) noteUi.tip.hidden = true;
  }

  // ── 大綱：有筆記的段落在標題後面標數字（含子段落）──
  /** heads：[{ line, level }]（依行號）；回傳每一段（到下一個同級或更高級標題之前）的筆記數。 */
  function sectionNoteCounts(heads, noteLines) {
    const out = new Array(heads.length).fill(0);
    if (!noteLines.length) return out;
    const end = new Array(heads.length).fill(Infinity);
    const stack = [];
    for (let i = heads.length - 1; i >= 0; i--) {
      while (stack.length && heads[stack[stack.length - 1]].level > heads[i].level) stack.pop();
      if (stack.length) end[i] = heads[stack[stack.length - 1]].line;
      stack.push(i);
    }
    const lower = (v) => { let lo = 0, hi = noteLines.length; while (lo < hi) { const m = (lo + hi) >> 1; if (noteLines[m] < v) lo = m + 1; else hi = m; } return lo; };
    for (let i = 0; i < heads.length; i++) {
      if (!heads[i].line) continue;
      out[i] = lower(end[i]) - lower(heads[i].line);
    }
    return out;
  }

  function setTocNoteCount(row, n) {
    let b = row.querySelector('.toc-note-count');
    if (!n) { if (b) b.remove(); return; }
    if (!b) {
      b = document.createElement('span');
      b.className = 'toc-note-count';
      b.setAttribute('data-no-t2s', '');
      const label = row.querySelector('.toc-item-label');
      if (label && label.nextSibling) row.insertBefore(b, label.nextSibling);
      else row.appendChild(b);
    }
    b.textContent = String(n);
    b.title = `這一段有 ${n} 則筆記`;
    b.setAttribute('aria-label', `${n} 則筆記`);
  }

  function decorateNoteToc() {
    const fp = state.currentFile;
    const noteLines = fp ? highlightsOf(fp).filter(hasNote).map(h => h.line).sort((a, b) => a - b) : [];
    const v = state.virtual;
    if (v && v._tocNodes && v._tocRowEls) {
      const key = `${fp}|${noteLines.join(',')}|${v._tocNodes.length}`;
      if (noteUi.tocKey !== key || !v._tocNoteCounts) {
        noteUi.tocKey = key;
        v._tocNoteCounts = sectionNoteCounts(v._tocNodes.map(n => ({ line: n.ls || 0, level: n.level || 1 })), noteLines);
      }
      for (const [idx, row] of v._tocRowEls) setTocNoteCount(row, v._tocNoteCounts[idx] || 0);
      return;
    }
    const rows = Array.from(document.querySelectorAll('#tocList .toc-item-row[data-target]'));
    if (!rows.length) return;
    const heads = rows.map(row => {
      const hEl = document.getElementById(row.dataset.target);
      const a = hEl && hEl.querySelector('.line-anchor');
      return { line: a ? parseInt(a.dataset.line || '0', 10) || 0 : 0, level: parseInt(row.dataset.level || '1', 10) || 1 };
    });
    const counts = sectionNoteCounts(heads, noteLines);
    rows.forEach((row, i) => setTocNoteCount(row, counts[i]));
  }

  // ── 全文搜尋：「我的筆記」──
  function myNotesSearchHtml(query) {
    const q = String(query || '').trim().toLowerCase();
    if (!q) return '';
    const hits = (state.highlights || []).filter(h => hasNote(h) && highlightMatches(h, q));
    if (!hits.length) return '';
    hits.sort((a, b) => (b.nAt || 0) - (a.nAt || 0));
    const shown = hits.slice(0, 5);
    const titleOf = fp => fp.replace(/^(?:dict|internal):/, '').split('/').pop().replace(/(?:\.md|\.page\.html)$/i, '');
    let html = `<div class="search-notes" role="group" aria-label="我的筆記"><div class="search-notes-head">我的筆記 ${hits.length} 則</div>`;
    for (const h of shown) {
      html += `<button type="button" class="search-note-item" data-note-open="${escHtml(h.id)}">`
        + `<span class="search-note-quote" data-color="${escHtml(h.c)}">${escHtml(h.q.length > 40 ? `${h.q.slice(0, 40)}…` : h.q)}</span>`
        + `<span class="search-note-text" data-no-t2s>${escHtml(h.n.length > 90 ? `${h.n.slice(0, 90)}…` : h.n)}</span>`
        + `<span class="search-note-file">${escHtml(titleOf(h.filePath))}・${escHtml((window.MdwSectionLabel && window.MdwSectionLabel.lookup(h.id)) || HL.placeText(h.filePath, h.line))}</span></button>`;
    }
    if (hits.length > shown.length) html += `<div class="search-notes-more">其餘 ${hits.length - shown.length} 則可在「書籤與歷程」用篩選框找</div>`;
    return html + '</div>';
  }

  function setupHighlights() {
    if (!HL) return;
    ensureBookmarksForHighlights();
    ensureHighlightObserver($('markdownBody'));
    document.addEventListener('mdw:outline-ready', () => decorateNoteToc());
    setupNotesPanel();
    const sr = $('searchResults');
    if (sr) {
      sr.addEventListener('click', (e) => {
        const b = e.target.closest('[data-note-open]');
        if (!b) return;
        e.preventDefault();
        e.stopPropagation();
        if (isMobileBrowser() || window.innerWidth <= 768) closeMobileSidebars();
        openHighlightInReader(b.getAttribute('data-note-open'));
      }, true);
    }
    const body = $('markdownBody');
    if (!body) return;
    // 點一下已劃線的地方：叫出改色／複製／取消的彈窗
    body.addEventListener('click', (e) => {
      if (!hlRt.painted.length) return;
      const sel = window.getSelection();
      if (sel && !sel.isCollapsed && sel.toString().trim()) return;
      if (e.target.closest('a, button, input, textarea, .line-anchor')) return;
      const hit = highlightAtPoint(e.clientX, e.clientY);
      if (!hit) return;
      const h = (state.highlights || []).find(x => x.id === hit.id);
      if (h && hlShowEditPopup) hlShowEditPopup(h, hit.range);
    });
  }

  // ── 內部測試文章「自己的」筆記（internal-notes.js 用；畫面在那邊，資料就是個人劃線的筆記）──
  /** 存在哪一處：指定的劃線，或位置完全一樣的舊劃線。 */
  function ownTarget(id, at, fp) {
    return findHighlight(id) || (at && highlightsOf(fp).find(h => h.line === at.a.line && h.off === at.a.off && h.q === at.a.q)) || null;
  }
  /** 要併進來的舊筆記（位置一樣的，或重疊而合併的）接在前面。 */
  function ownText(target, at, text) {
    const olds = target ? [target] : highlightsOf(state.currentFile).filter(h => at.merged.includes(h.id));
    return olds.filter(hasNote).map(h => h.n.trim()).concat(text).join('\n\n');
  }
  const ownNotes = {
    max: NOTE_MAX,
    maxQuote: HL ? HL.LIMITS.maxQuote : 500,
    list: (fp) => highlightsOf(fp).filter(hasNote),
    anchor: (range) => (range.page ? pageMarks().fromSelection(range) : anchorInBody(range, state.currentFile)),
    /** 存得下回空字串，否則回原因。 */
    check(id, at, text) {
      const h = findHighlight(id);
      const full = h ? text : ownText(ownTarget(null, at, state.currentFile), at, text);
      if (HL.noteLength(full) > NOTE_MAX) return h ? `自己的筆記最多 ${NOTE_MAX} 字` : `這裡已經有自己的筆記，合起來超過 ${NOTE_MAX} 字`;
      const grow = HL.noteLength(text) - (h ? HL.noteLength(h.n || '') : 0);
      return grow > 0 && HL.notesTotal(state.highlights) + grow > NOTE_TOTAL_MAX ? `筆記合計已達上限 ${NOTE_TOTAL_MAX.toLocaleString()} 字，請先整理舊的筆記` : '';
    },
    save: (id, text) => saveHighlightNote(id, text, { quiet: true }),
    create(fp, at, text) {
      const same = ownTarget(null, at, fp);
      const full = ownText(same, at, text);
      const id = same ? same.id : addHighlight(fp, at.a, at.merged, HL.COLORS[0]);
      if (fp === state.currentFile) bookmarkForHighlight(fp);
      saveHighlightNote(id, full, { quiet: true });
      paintHighlights();
      return id;
    },
    go: (id) => openHighlightInReader(id)
  };

    // 點已劃線處時叫出的彈窗由 setupSelectionPopup（app.js §22）提供
    function setHlShowEditPopup(fn) { hlShowEditPopup = fn; }

    return { ownNotes, highlightAtPoint, hlSupported, highlightFromWire, highlightsOf, isLibraryFileMissing, ensureBookmarksForHighlights, confirmRemoveBookmarkHighlights, removeHighlightsOfFiles, reconcileMovedLibraryFiles, buildHighlightTextIndex, hlRangeOf, hlOffsetOf, nudgeHighlightRepaint, scheduleHighlightPaint, flashHighlight, createHighlightFromRange, recolorHighlight, removeHighlight, copyHighlightText, openHighlightInReader, libraryHighlightsHtml, handleHighlightLibraryClick, hasNote, highlightMatches, canWriteNotes, askLoginForNotes, findHighlight, noteUseSheet, paintedRangeOf, openNoteEditor, decorateNoteToc, myNotesSearchHtml, setupHighlights, setHlShowEditPopup };
  }

  const api = { create };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.MdwHighlightUi = api;
})(typeof window !== 'undefined' ? window : globalThis);
