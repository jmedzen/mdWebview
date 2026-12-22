/* ================================================================
   mdWebview — 對讀：同時打開兩篇（split-view.js）

   2026-12-22 新功能。左右或上下並排讀兩篇經文，隨時切換、拖拉分隔線調整比例。

   做法：第一篇就是原本的閱讀器（#content），一行都不改；第二篇是同一個網站的內嵌頁
   （<iframe id="splitFrame">），跑同一份程式。閱讀器是「一頁一篇」的設計
   （虛擬捲動、大綱、科判、劃線、朗讀、辭典各有一份狀態），內嵌頁讓第二篇直接有全部功能，
   窄的那一邊也自動用手機版面；關掉對讀就移除內嵌頁，單篇閱讀完全不受影響。

   兩邊怎麼溝通（同源，直接呼叫，不用 postMessage）：
   - 主頁：window.mdwSplit（create() 的回傳值），內嵌頁呼叫 paneReady、paneChanged…
   - 內嵌頁：window.mdwPane（paneBoot() 建立），主頁呼叫 open、info、pauseTts…
   劃線、書籤、歷程、排版偏好存在 localStorage，兩邊用 storage 事件互相更新。

   網址：?file=<第一篇>&with=<第二篇>&split=lr|tb（可帶 withline=）。只有主頁寫網址與上一頁紀錄。
   拆檔規則見 ARCHITECTURE.md §0.1.1；說明見 §28。純函式供 Node 測試。
   ================================================================ */
(function (root) {
  'use strict';

  const PARAMS = ['with', 'withline', 'split'];
  const FRAME_ID = 'splitFrame';
  const STORE_KEY = 'mdw-split-v1';
  const SPOT_KEY = 'mdw-split-spot';
  const MIN_PCT = 20, MAX_PCT = 80;
  const NARROW_MQ = '(max-width: 699px)';
  const READY_MS = 20000;
  const PICK_MAX = 40;

  /** 網址參數 → 第二篇；沒有對讀時回 null。 */
  function parseSplit(search) {
    const p = new URLSearchParams(search || '');
    const file = (p.get('with') || '').trim();
    if (!file) return null;
    const line = parseInt(p.get('withline'), 10);
    const dir = p.get('split');
    return { file, line: line > 0 ? line : null, dir: dir === 'lr' || dir === 'tb' ? dir : null };
  }

  /** 把對讀的參數寫進網址（b 為 null 就拿掉）。只有讀經與資料夾總覽的網址帶得上。 */
  function splitUrl(url, b, dir) {
    const m = /^([^?#]*)(\?[^#]*)?(#[\s\S]*)?$/.exec(String(url));
    const parts = (m[2] || '').slice(1).split('&').filter(s => s && !PARAMS.includes(s.split('=')[0]));
    if (b && b.file && parts.some(s => /^(file|dir)=/.test(s))) {
      parts.push('with=' + encodeURIComponent(b.file).replace(/%2F/g, '/'));
      if (b.line) parts.push('withline=' + b.line);
      parts.push('split=' + dir);
    }
    return m[1] + (parts.length ? '?' + parts.join('&') : '') + (m[3] || '');
  }

  /** 兩個網址是不是同一頁：有人把 / 寫成 %2F、中文有沒有編碼，都算一樣。 */
  function sameUrl(a, b) {
    if (a === b) return true;
    try { return decodeURIComponent(a) === decodeURIComponent(b); } catch (_) { return false; }
  }

  const clampPct = (n) => { const v = Number(n); return Number.isFinite(v) ? Math.max(MIN_PCT, Math.min(MAX_PCT, Math.round(v))) : 50; };

  /** 存的偏好 → 完整的一份；壞資料用預設值。寬螢幕預設左右，窄螢幕預設上下，各記各的。 */
  function normalizePrefs(o) {
    const v = o && typeof o === 'object' ? o : {};
    const dir = (x, def) => (x === 'lr' || x === 'tb' ? x : def);
    return { wide: dir(v.wide, 'lr'), narrow: dir(v.narrow, 'tb'), lr: clampPct(v.lr === undefined ? 50 : v.lr), tb: clampPct(v.tb === undefined ? 50 : v.tb) };
  }

  /** 每一邊的叫法：左右對讀叫左邊／右邊，上下對讀叫上面／下面。 */
  function sideName(slot, dir) {
    return dir === 'tb' ? (slot === 'b' ? '下面' : '上面') : (slot === 'b' ? '右邊' : '左邊');
  }

  const ICON = {
    lr: '<rect x="3" y="4" width="18" height="16" rx="2"/><path d="M12 4v16"/>',
    tb: '<rect x="3" y="4" width="18" height="16" rx="2"/><path d="M3 12h18"/>',
    swap: '<path d="M7 4L3 8l4 4M3 8h14M17 12l4 4-4 4M21 16H7"/>',
    pick: '<path d="M4 19V6a2 2 0 0 1 2-2h12v16H6a2 2 0 0 1-2-2zM9 9h5M9 13h5"/>',
    close: '<path d="M6 6l12 12M18 6L6 18"/>'
  };
  const ico = (k) => `<svg class="split-ico" viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true" focusable="false">${ICON[k]}</svg>`;

  /** 自己是不是對讀的內嵌頁：就是主頁放的那個內嵌頁、而且上層真的是開著對讀功能的同一個網站。 */
  function detectPane(win) {
    try { return win.parent !== win && !!win.frameElement && win.frameElement.id === FRAME_ID && !!win.parent.mdwSplit; } catch (_) { return false; }
  }

  function create(host) {
    const { $, a11yAnnounce, applyStoredPref, captureTopAnchor, closeMobileSidebars, escHtml, homeAllFiles, homeTitleMatches, isImeKey, isVirtualMode, openFile, pinHomeHits, readerFooterModel, recalibrateVirtualGeometry, related, scrollToLineVirtual, showToast, state, topVisibleLine } = host;

    const isPane = detectPane(root);
    const parentApi = isPane ? root.parent.mdwSplit : null;
    const html = document.documentElement;
    const narrowMq = root.matchMedia ? root.matchMedia(NARROW_MQ) : null;
    const isNarrow = () => (narrowMq ? narrowMq.matches : root.innerWidth < 700);
    const baseName = (p) => String(p || '').split('/').pop().replace(/\.md$/i, '');

    const rt = {
      on: false, dir: 'lr', b: null, want: null, pane: null, frame: null, timer: 0,
      active: 'a', keepOnce: false, spot: null, pillHome: null, pickSlot: 'b', pickFrom: null, user: undefined, boot: null
    };

    // ── 偏好：方向（寬、窄螢幕各記一份）與兩種方向的比例，只存在這台裝置 ──
    function loadPrefs() {
      try { return normalizePrefs(JSON.parse(root.localStorage.getItem(STORE_KEY) || '{}')); } catch (_) { return normalizePrefs(null); }
    }
    function savePrefs(change) {
      try { root.localStorage.setItem(STORE_KEY, JSON.stringify(Object.assign(loadPrefs(), change))); } catch (_) { /* 無痕模式存不了就算了 */ }
    }

    // ── 讀到哪裡：寬度一變整篇重排，要讓最上面那一行留在原位 ──────────

    function captureSpot() {
      const c = $('content');
      if (!c || !state.currentFile) return null;
      const file = state.currentFile;
      if (c.scrollTop < 4) return { file, top0: true };
      if (isVirtualMode()) return { file, virtual: captureTopAnchor() };
      const list = document.querySelectorAll('#markdownBody .line-anchor');
      const top = c.getBoundingClientRect().top;
      let lo = 0, hi = list.length - 1, best = -1;
      while (lo <= hi) {
        const mid = (lo + hi) >> 1;
        if (list[mid].getBoundingClientRect().bottom >= top) { best = mid; hi = mid - 1; } else lo = mid + 1;
      }
      return best < 0 ? null : { file, el: list[best], top: list[best].getBoundingClientRect().top - top };
    }

    function restoreSpot(s) {
      const c = $('content');
      if (!c || !s || s.file !== state.currentFile) return;
      if (s.top0) { c.scrollTop = 0; if (isVirtualMode()) recalibrateVirtualGeometry(null); return; }
      if (isVirtualMode()) { recalibrateVirtualGeometry(s.virtual || null); return; }
      if (s.el && s.el.isConnected) c.scrollTop += s.el.getBoundingClientRect().top - c.getBoundingClientRect().top - s.top;
    }

    function setupSpotKeeper() {
      const c = $('content');
      if (!c || typeof root.ResizeObserver !== 'function') return;
      let t = 0, width = 0;
      c.addEventListener('scroll', () => {
        if (!isPane && !rt.on) return;
        clearTimeout(t);
        t = setTimeout(() => { rt.spot = captureSpot(); }, 120);
      }, { passive: true });
      new root.ResizeObserver(() => {
        const w = c.clientWidth;
        if (!w || w === width) { rt.keepOnce = false; return; }
        const first = !width;
        width = w;
        if (!first && (isPane || rt.on || rt.keepOnce)) restoreSpot(rt.spot);
        rt.keepOnce = false;
      }).observe(c);
    }

    /** 這一邊正在讀的位置（對調、留下另一篇、重新整理後接回）。 */
    function info() {
      const c = $('content');
      return { file: state.currentFile, line: c && state.currentFile ? topVisibleLine(c) : null, scrollTop: c ? c.scrollTop : 0 };
    }

    /** 捲到某個位置，不閃示那一行：剛開到頂端的不用捲，大檔用行號，其餘找那一行的錨點。 */
    function goSpot(spot) {
      const c = $('content');
      if (!c || !spot || spot.file !== state.currentFile || spot.scrollTop < 4 || !spot.line) return;
      if (isVirtualMode()) { scrollToLineVirtual(spot.line); return; }
      const el = document.querySelector(`#markdownBody .line-anchor[data-line="${Number(spot.line)}"]`);
      if (el) c.scrollTop += el.getBoundingClientRect().top - c.getBoundingClientRect().top - 12;
    }

    // ── 網址與上一頁：對讀開著時，主頁寫的每個網址都帶著第二篇 ──────────

    const nativeHistory = (kind, url, st) => root.History.prototype[kind].call(root.history, st === undefined ? null : st, '', url);
    const here = () => root.location.pathname + root.location.search + root.location.hash;

    function patchHistory(on) {
      for (const kind of ['pushState', 'replaceState']) {
        if (!on) { delete root.history[kind]; continue; }
        root.history[kind] = (st, _title, url) => {
          if (url === undefined || url === null) { root.History.prototype[kind].call(root.history, st, ''); return; }
          const next = splitUrl(url, rt.b, rt.dir);
          // 同一個網址不重複記一筆，免得按上一頁沒有反應
          if (kind === 'pushState' && sameUrl(new URL(next, root.location.href).href, root.location.href)) return;
          nativeHistory(kind, next, st);
        };
      }
    }
    const writeUrl = (kind) => root.history[kind](null, '', here());

    // ── 畫面 ──────────────────────────────────────────────────

    function barButtonsHtml(slot) {
      return `<button type="button" class="control-btn split-btn" data-split-act="pick" data-split-slot="${slot}" title="換一篇" aria-label="換一篇">${ico('pick')}</button>`
        + `<button type="button" class="control-btn split-btn" data-split-act="close" data-split-slot="${slot}" title="關閉這一篇，留下另一篇" aria-label="關閉這一篇，留下另一篇">${ico('close')}</button>`;
    }

    function syncUi() {
      const body = document.body;
      body.classList.toggle('split-on', rt.on);
      body.classList.toggle('split-lr', rt.on && rt.dir === 'lr');
      body.classList.toggle('split-tb', rt.on && rt.dir === 'tb');
      for (const id of ['splitBarA', 'splitDivider', 'splitB', 'splitTools', 'splitTarget']) { const el = $(id); if (el) el.hidden = !rt.on; }
      if (!rt.on) return;
      const pct = loadPrefs()[rt.dir];
      setPct(pct);
      for (const b of document.querySelectorAll('[data-split-dir]')) b.setAttribute('aria-pressed', b.dataset.splitDir === rt.dir ? 'true' : 'false');
      const div = $('splitDivider');
      if (div) div.setAttribute('aria-orientation', rt.dir === 'lr' ? 'vertical' : 'horizontal');
      const box = $('splitTarget');
      if (box) for (const b of box.querySelectorAll('[data-split-target]')) b.textContent = sideName(b.dataset.splitTarget, rt.dir);
      setActive(rt.active);
      syncBox();
    }

    function setPct(pct) {
      const box = $('readerSplit'), div = $('splitDivider');
      if (box) { box.style.setProperty('--split-a', pct); box.style.setProperty('--split-b', 100 - pct); }
      if (div) {
        div.setAttribute('aria-valuenow', String(pct));
        div.setAttribute('aria-valuetext', `${sideName('a', rt.dir)}佔 ${pct}%`);
      }
    }

    /** 第一篇那一格的邊界寫進 CSS 變數：朗讀列、回到頂部、前後條、頁內搜尋貼著它，不蓋到第二篇。 */
    function syncBox() {
      const a = $('splitA');
      if (!rt.on || !a) return;
      const r = a.getBoundingClientRect();
      if (!r.width) return;
      html.style.setProperty('--split-a-right', Math.max(0, Math.round(root.innerWidth - r.right)) + 'px');
      html.style.setProperty('--split-a-bottom', Math.max(0, Math.round(root.innerHeight - r.bottom)) + 'px');
      html.style.setProperty('--split-a-top', Math.max(0, Math.round(r.top)) + 'px');
      a.classList.toggle('is-narrow', r.width < 620);
    }

    /** 正在讀的那一邊：標題列加重，左側欄點選的經文開在這一邊。 */
    function setActive(slot) {
      rt.active = slot === 'b' ? 'b' : 'a';
      const a = $('splitA'), b = $('splitB'), box = $('splitTarget');
      if (a) a.classList.toggle('is-active', rt.active === 'a');
      if (b) b.classList.toggle('is-active', rt.active === 'b');
      if (rt.pane) rt.pane.setActive(rt.active === 'b');
      if (box) for (const x of box.querySelectorAll('[data-split-target]')) x.setAttribute('aria-pressed', x.dataset.splitTarget === rt.active ? 'true' : 'false');
    }

    /** 經名藥丸：對讀時搬到第一篇的標題列，結束後放回標題列中間。小卡、進度都照原本的程式。 */
    function movePill(toBar) {
      const pill = $('headerActiveFile'), bar = $('splitBarA');
      if (!pill || !bar) return;
      if (toBar) {
        if (!rt.pillHome) rt.pillHome = { parent: pill.parentNode, next: pill.nextSibling };
        bar.insertBefore(pill, bar.firstChild);
      } else if (rt.pillHome) {
        rt.pillHome.parent.insertBefore(pill, rt.pillHome.next);
        rt.pillHome = null;
      }
    }

    // ── 第二篇的內嵌頁 ────────────────────────────────────────

    function paneState(kind) {
      const el = $('splitBState');
      if (!el) return;
      el.hidden = !kind;
      el.className = 'split-state' + (kind === 'error' ? ' is-error' : '');
      if (kind === 'loading') el.innerHTML = '<div class="spinner large" aria-hidden="true"></div><p role="status">正在打開第二篇…</p>';
      else if (kind === 'error') {
        el.innerHTML = '<p role="alert">第二篇打不開。可能是網路不穩，或網站的設定不允許內嵌頁。</p><div class="split-state-acts">'
          + '<button type="button" class="state-card-btn primary" data-split-act="retry">再試一次</button>'
          + '<button type="button" class="state-card-btn" data-split-act="close" data-split-slot="b">結束對讀</button></div>';
      } else el.innerHTML = '';
    }

    function mountFrame() {
      unmountFrame();
      const box = $('splitB');
      if (!box) return;
      paneState('loading');
      const f = document.createElement('iframe');
      f.id = FRAME_ID;
      f.title = '對讀的第二篇';
      // 不帶 ?file=：第二篇是主頁叫它開的，不算一次「從分享連結進站」
      f.src = '/?pane=1';
      box.appendChild(f);
      rt.frame = f;
      rt.timer = setTimeout(() => { if (rt.frame === f && !rt.pane) { unmountFrame(); paneState('error'); } }, READY_MS);
    }
    function unmountFrame() {
      clearTimeout(rt.timer);
      rt.pane = null;
      if (rt.frame) rt.frame.remove();
      rt.frame = null;
    }

    /** 內嵌頁啟動好了（第一次，或它自己重新載入之後）。 */
    function paneReady(api) {
      if (!rt.on || !rt.frame) return;
      clearTimeout(rt.timer);
      rt.pane = api;
      paneState('');
      const o = rt.want || rt.b;
      rt.want = null;
      if (o && o.focus) rt.frame.focus();
      if (o) api.open(o);
      api.setActive(rt.active === 'b');
    }

    /** 內嵌頁換了一篇（裡面的連結、上一篇下一篇、它自己的檔案樹）。 */
    function paneChanged(d) {
      if (!rt.on || !d || !d.file) return;
      if (rt.frame) rt.frame.title = `對讀的第二篇：${d.title || baseName(d.file)}`;
      if (rt.b && rt.b.file === d.file) return;
      rt.b = { file: d.file, line: null };
      writeUrl('pushState');
    }

    function showInB(o, { url = 'pushState' } = {}) {
      rt.b = { file: o.file, line: o.line || null };
      if (url) writeUrl(url);
      if (rt.pane) { if (o.focus && rt.frame) rt.frame.focus(); rt.pane.open(o); }
      else { rt.want = o; if (!rt.frame) mountFrame(); }
    }

    // ── 開、關、換方向、對調 ──────────────────────────────────

    /**
     * 開始對讀。
     * @param {{ file: string, line?: ?number, query?: ?string, mode?: string, dir?: ?string, spot?: object }} o 第二篇
     * @param {{ url?: ''|'pushState'|'replaceState' }} [opt]
     */
    function openSplit(o, { url = 'pushState' } = {}) {
      if (!o || !o.file) return;
      if (rt.on) {
        if (o.dir && o.dir !== rt.dir) setDir(o.dir, { save: false, url: '' });
        showInB(o, { url });
        return;
      }
      rt.spot = captureSpot();
      rt.on = true;
      rt.active = 'a';
      rt.dir = o.dir || loadPrefs()[isNarrow() ? 'narrow' : 'wide'];
      rt.b = { file: o.file, line: o.line || null };
      patchHistory(true);
      movePill(true);
      syncUi();
      rt.want = o;
      if (url) writeUrl(url);
      mountFrame();
      a11yAnnounce(`已開始對讀，${sideName('b', rt.dir)}是${baseName(o.file)}`);
    }

    /** 結束對讀；keep='b' 時留下第二篇，在原本的閱讀區接著讀。 */
    async function closeSplit({ keep = 'a', url = 'replaceState' } = {}) {
      if (!rt.on) return;
      const rest = keep === 'b' ? (rt.pane ? rt.pane.info() : null) || rt.b : null;
      const target = rest && (rest.file ? rest : rt.b);
      const ae = document.activeElement;
      const focusLost = !!(ae && ae.closest && ae.closest('#splitBarA, #splitB, #splitTools, #splitDivider'));
      rt.spot = captureSpot();
      rt.keepOnce = true;
      rt.on = false;
      unmountFrame();
      paneState('');
      patchHistory(false);
      movePill(false);
      rt.b = null; rt.want = null;
      syncUi();
      if (url) nativeHistory(url, splitUrl(here(), null, ''));
      a11yAnnounce('已結束對讀');
      if (target) { await openFile(target.file); goSpot(target); }
      const pill = $('headerActiveFile');
      if (focusLost && pill && pill.tabIndex === 0) pill.focus({ preventScroll: true });
    }

    function setDir(dir, { save = true, url = 'replaceState' } = {}) {
      if (!rt.on || dir === rt.dir || (dir !== 'lr' && dir !== 'tb')) return;
      rt.spot = captureSpot();
      rt.dir = dir;
      if (save) { savePrefs({ [isNarrow() ? 'narrow' : 'wide']: dir }); a11yAnnounce(dir === 'lr' ? '改成左右對讀' : '改成上下對讀'); }
      syncUi();
      if (url) writeUrl(url);
    }

    function swap() {
      const a = info(), b = rt.pane && rt.pane.info();
      if (!rt.on || !a.file || !b || !b.file) { showToast('兩邊都打開經文後才能對調', 'info'); return; }
      showInB({ file: a.file, spot: a }, { url: '' });
      openFile(b.file).then(() => goSpot(b));
      writeUrl('replaceState');
    }

    /** 關掉其中一邊：留下另一篇。內嵌頁按 ✕ 也走這裡。 */
    const closeSlot = (slot) => closeSplit({ keep: slot === 'a' ? 'b' : 'a' });

    /** 相關經論的「對讀」：開在這一篇的旁邊。在第二篇按的，就開到第一篇那一邊。 */
    function openBeside(file) {
      if (isPane) parentApi.openMain(file);
      else if (state.currentFile) openSplit({ file, focus: true });
      else openFile(file);
    }

    /** 左側欄（檔案樹、本經、搜尋結果）點選的經文：對讀時開在選定的那一邊。 */
    function openFromSidebar(file, line, query, mode) {
      if (!rt.on || rt.active !== 'b') return openFile(file, line, query, mode);
      closeMobileSidebars();
      showInB({ file, line, query, mode, focus: true });
      return Promise.resolve();
    }

    /** app.js 換篇、回首頁時通知（updateActiveFileUI）。 */
    function onMainFileChange(hasFile) {
      if (isPane) {
        if (hasFile) parentApi.paneChanged({ file: state.currentFile, title: baseName(state.currentFile) });
        return;
      }
      if (hasFile || !rt.on) return;
      // 資料夾總覽、聽經、搜尋結果也會先經過回首頁；等它們畫好，真的停在首頁才結束對讀
      setTimeout(() => {
        const c = document.body.classList, sv = $('searchView');
        if (rt.on && !state.currentFile && !c.contains('folder-open') && !c.contains('listen-open') && !(sv && !sv.hidden)) closeSplit();
      }, 0);
    }

    // ── 分隔線 ────────────────────────────────────────────────

    function setupDivider() {
      const div = $('splitDivider'), box = $('readerSplit');
      if (!div || !box) return;
      let drag = null, raf = 0;
      const commit = (pct) => { savePrefs({ [rt.dir]: pct }); setPct(pct); syncBox(); };
      const end = (e) => {
        if (!drag) return;
        cancelAnimationFrame(raf); raf = 0;
        try { div.releasePointerCapture(e.pointerId); } catch (_) {}
        const pct = drag.pct;
        drag = null;
        document.body.classList.remove('split-dragging');
        div.classList.remove('active');
        if (pct !== null) commit(pct);
      };
      div.addEventListener('pointerdown', (e) => {
        if (e.pointerType === 'mouse' && e.button !== 0) return;
        drag = { pct: null };
        try { div.setPointerCapture(e.pointerId); } catch (_) {}
        // 內嵌頁會吃掉指標事件：拖拉時先讓它不接
        document.body.classList.add('split-dragging');
        div.classList.add('active');
        e.preventDefault();
      });
      div.addEventListener('pointermove', (e) => {
        if (!drag) return;
        const r = box.getBoundingClientRect();
        drag.pct = clampPct(rt.dir === 'lr' ? (e.clientX - r.left) / r.width * 100 : (e.clientY - r.top) / r.height * 100);
        if (!raf) raf = requestAnimationFrame(() => { raf = 0; if (drag && drag.pct !== null) { setPct(drag.pct); syncBox(); } });
      });
      for (const t of ['pointerup', 'pointercancel', 'lostpointercapture']) div.addEventListener(t, end);
      div.addEventListener('dblclick', () => commit(50));
      div.addEventListener('keydown', (e) => {
        const cur = Number(div.getAttribute('aria-valuenow')) || 50, step = e.shiftKey ? 10 : 2;
        const back = rt.dir === 'lr' ? 'ArrowLeft' : 'ArrowUp', fwd = rt.dir === 'lr' ? 'ArrowRight' : 'ArrowDown';
        const pct = e.key === fwd ? cur + step : e.key === back ? cur - step : e.key === 'Home' ? MIN_PCT : e.key === 'End' ? MAX_PCT : e.key === 'Enter' ? 50 : null;
        if (pct === null || e.altKey || e.ctrlKey || e.metaKey) return;
        e.preventDefault();
        commit(clampPct(pct));
      });
    }

    // ── 選一篇 ────────────────────────────────────────────────

    const pickerOpen = () => { const o = $('splitPickerOverlay'); return !!o && !o.hidden; };

    /** 選一篇開在 slot 那一邊；沒在對讀時就是選第二篇。from：從哪一篇出發（列它的相關經論）。 */
    function openPicker(slot, from) {
      if (isPane) { parentApi.openPicker(slot, state.currentFile); return; }
      const o = $('splitPickerOverlay'), input = $('splitPickerInput'), title = $('splitPickerTitle');
      if (!o || !input || !title) return;
      rt.pickSlot = slot;
      rt.pickFrom = from || state.currentFile;
      title.textContent = rt.on ? `換${sideName(slot, rt.dir)}這一篇` : '選第二篇來對讀';
      input.value = '';
      renderPicker();
      o.hidden = false;
      // 等 app.js 的對話框管理記下「從哪裡打開」再移焦點
      setTimeout(() => { if (pickerOpen()) input.focus({ preventScroll: true }); }, 0);
    }
    function closePicker() { const o = $('splitPickerOverlay'); if (o) o.hidden = true; }

    function pickRow(path, name, note) {
      return `<li><button type="button" class="split-pick" data-split-pick="${escHtml(path)}"><span class="split-pick-name">${escHtml(name || baseName(path))}</span>`
        + `<span class="split-pick-note">${escHtml(note === undefined ? folderOf(path) : note)}</span></button></li>`;
    }
    function folderOf(path) {
      const p = String(path).replace(/^dict:/, '').split('/');
      return p.length > 1 ? p[p.length - 2] : '';
    }
    const pickGroup = (label, rows) => (rows.length ? `<h3 class="split-pick-h">${label}</h3><ul class="split-pick-list">${rows.join('')}</ul>` : '');

    function renderPicker() {
      const list = $('splitPickerList'), input = $('splitPickerInput');
      if (!list || !input) return;
      const q = input.value.trim();
      list.scrollTop = 0;
      if (q) {
        const files = homeAllFiles();
        const hits = pinHomeHits(homeTitleMatches(files, q, PICK_MAX), q, files, PICK_MAX);
        list.innerHTML = hits.length ? `<ul class="split-pick-list">${hits.map(f => pickRow(f.path, f.name, f.folder)).join('')}</ul>`
          : '<p class="split-pick-none" role="status">找不到這個經名，換個寫法試試。</p>';
        return;
      }
      const from = rt.pickFrom || '';
      const model = from && !from.startsWith('dict:') ? readerFooterModel(from) : null;
      const near = model && !model.isIndex ? [[model.prev, '上一篇'], [model.next, '下一篇']].filter(x => x[0]).map(([p, n]) => pickRow(p, '', n)) : [];
      const recent = (state.recentFiles || []).filter(r => r.filePath && r.filePath !== from).slice(0, 8).map(r => pickRow(r.filePath, r.fileName));
      const marks = (state.bookmarks || []).filter(b => b.filePath && b.filePath !== from).slice(0, 8).map(b => pickRow(b.filePath, b.title || b.fileName));
      list.innerHTML = '<div id="splitPickRelated"></div>' + pickGroup('同一目錄', near) + pickGroup('最近讀過', recent) + pickGroup('書籤', marks);
      if (!near.length && !recent.length && !marks.length) list.insertAdjacentHTML('beforeend', '<p class="split-pick-none">在上面輸入經名來找。</p>');
      if (!from || from.startsWith('dict:')) return;
      related(from).then(rel => {
        const box = $('splitPickRelated');
        if (!box || !rel || rt.pickFrom !== from || !pickerOpen()) return;
        const rows = [['main', '本經'], ['alts', '異譯、別本'], ['commentaries', '註疏'], ['lectures', '講記']]
          .flatMap(([k, label]) => (rel[k] || []).filter(x => x.path).slice(0, 6).map(x => pickRow(x.path + '.md', x.name, [label, x.from].filter(Boolean).join('・'))));
        box.innerHTML = pickGroup('相關經論', rows);
      });
    }

    function choosePicked(path) {
      const slot = rt.pickSlot;
      closePicker();
      if (!rt.on) openSplit({ file: path, focus: true });
      else if (slot === 'b') showInB({ file: path, focus: true });
      else openFile(path);
    }

    function setupPicker() {
      const o = $('splitPickerOverlay'), input = $('splitPickerInput'), list = $('splitPickerList');
      if (!o || !input || !list) return;
      let t = 0;
      input.addEventListener('input', () => { clearTimeout(t); t = setTimeout(renderPicker, 120); });
      o.addEventListener('click', (e) => {
        const b = e.target.closest('[data-split-pick]');
        if (b) choosePicked(b.dataset.splitPick);
        else if (e.target === o || e.target.closest('[data-split-picker-close]')) closePicker();
      });
      o.addEventListener('keydown', (e) => {
        if (isImeKey(e)) return;
        const items = [...list.querySelectorAll('.split-pick')], i = items.indexOf(document.activeElement);
        if (e.key === 'Escape') { e.preventDefault(); closePicker(); }
        else if (e.key === 'ArrowDown' && items.length) { e.preventDefault(); items[Math.min(items.length - 1, i + 1)].focus(); }
        else if (e.key === 'ArrowUp' && i >= 0) { e.preventDefault(); (i ? items[i - 1] : input).focus(); }
        else if (e.key === 'Enter' && e.target === input && input.value.trim()) {
          e.preventDefault();
          clearTimeout(t); renderPicker();
          const first = list.querySelector('.split-pick');
          if (first) choosePicked(first.dataset.splitPick);
        }
      });
    }

    // ── 兩邊互相照應 ──────────────────────────────────────────

    /** 點了另一個文件：這邊開著的選單、選字彈窗要像「點到外面」一樣收起來。 */
    function closeMenus() {
      if (!document.body) return;
      for (const t of ['pointerdown', 'mousedown', 'click']) document.body.dispatchEvent(new root.MouseEvent(t, { bubbles: true }));
    }

    /** 只有一邊出聲：這邊開始朗讀，另一邊就暫停（tts-player.js 呼叫）。 */
    function onTtsPlay() {
      if (isPane) parentApi.pauseMainTts();
      else if (rt.pane) rt.pane.pauseTts();
    }
    const pauseTts = () => { if (root.mdwTts && root.mdwTts.isPlaying && root.mdwTts.isPlaying()) root.mdwTts.toggle(); };

    /** 登入、登出後，內嵌頁重新載入才拿得到新的身分；位置照舊。 */
    function onAccountChange(user) {
      const id = user ? String(user.id || user.email || user.username || 'user') : '';
      const changed = rt.user !== undefined && rt.user !== id;
      rt.user = id;
      if (isPane || !changed || !rt.on || !rt.pane) return;
      const spot = rt.pane.info();
      rt.want = spot.file ? { file: spot.file, spot } : null;
      mountFrame();
    }

    function onAct(e) {
      const el = e.target.closest && e.target.closest('[data-split-act], [data-split-dir], [data-split-target]');
      if (!el) return;
      const { splitAct: act, splitDir: dir, splitTarget: target } = el.dataset;
      const slot = el.dataset.splitSlot || 'b';
      if (dir) setDir(dir);
      else if (target) setActive(target);
      else if (act === 'open') openPicker('b');
      else if (act === 'pick') openPicker(slot);
      else if (act === 'swap') swap();
      else if (act === 'retry') { rt.want = rt.want || rt.b; mountFrame(); }
      else if (act === 'close') { if (isPane) parentApi.closeSlot('b'); else closeSlot(slot); }
    }

    // ── 啟動 ──────────────────────────────────────────────────

    function setupPane() {
      document.body.classList.add('is-pane');
      // 上一頁紀錄由主頁管：這裡換篇只改自己的網址，不多記一筆
      root.history.pushState = function (st, t, url) { root.history.replaceState(st, t, url); };
      const right = document.querySelector('.app-header .header-right');
      if (right) right.insertAdjacentHTML('beforeend', barButtonsHtml('b'));
      document.addEventListener('pointerdown', (e) => { if (e.isTrusted) parentApi.paneTouched(); }, true);
      document.addEventListener('focusin', () => parentApi.setActive('b'));
    }

    function setupMain() {
      // 網址帶著第二篇：開第一篇的時候就要留著這些參數，不能被 openFile 寫掉
      const want = parseSplit(root.location.search);
      if (want) {
        rt.boot = want; rt.b = want;
        rt.dir = want.dir || loadPrefs()[isNarrow() ? 'narrow' : 'wide'];
        patchHistory(true);
        nativeHistory('replaceState', splitUrl(here(), want, rt.dir), root.history.state);
      }
      const bar = $('splitBarA');
      if (bar) bar.insertAdjacentHTML('beforeend', `<div class="split-bar-btns">${barButtonsHtml('a')}</div>`);
      const a = $('splitA');
      const touched = (e) => { if (rt.on && e.isTrusted) setActive('a'); };
      if (a) for (const t of ['pointerdown', 'focusin']) a.addEventListener(t, touched, true);
      document.addEventListener('pointerdown', (e) => { if (e.isTrusted && rt.pane) rt.pane.closeMenus(); }, true);
      setupDivider();
      setupPicker();
      root.addEventListener('resize', syncBox);
      if (a && typeof root.ResizeObserver === 'function') new root.ResizeObserver(syncBox).observe($('content') || a);
      // 轉向：寬、窄螢幕各記得自己的方向
      if (narrowMq && narrowMq.addEventListener) narrowMq.addEventListener('change', () => { if (rt.on) setDir(loadPrefs()[isNarrow() ? 'narrow' : 'wide'], { save: false }); });
      root.addEventListener('popstate', () => {
        const want = parseSplit(root.location.search);
        if (!want) { closeSplit({ url: '' }); return; }
        if (!rt.on) { openSplit(want, { url: '' }); return; }
        if (want.dir) setDir(want.dir, { save: false, url: '' });
        if (!rt.b || rt.b.file !== want.file) showInB(want, { url: '' });
      });
      // 重新整理後接回兩邊讀到的位置（只在這個分頁）
      root.addEventListener('pagehide', () => {
        if (!rt.on) return;
        try { root.sessionStorage.setItem(SPOT_KEY, JSON.stringify({ a: info(), b: rt.pane ? rt.pane.info() : null })); } catch (_) {}
      });
    }

    function setupSplit() {
      if (isPane) setupPane(); else setupMain();
      setupSpotKeeper();
      document.addEventListener('click', onAct);
      // 另一邊改了主題、字級、行距、字型、繁簡：這邊跟著換
      root.addEventListener('storage', (e) => { if ((isPane || rt.on) && e.key && e.newValue !== null) applyStoredPref(e.key, e.newValue); });
    }

    /** 內嵌頁：不恢復上次閱讀、不看網址，等主頁告訴它開哪一篇。 */
    function paneBoot() {
      root.mdwPane = {
        open: (o) => {
          Promise.resolve(openFile(o.file, o.line, o.query, o.mode)).then(() => {
            goSpot(o.spot);
            // 使用者自己選來開的：焦點跟到經名，螢幕閱讀器念得出開了什麼（和單篇開經一樣）
            const h = o.focus && o.file === state.currentFile && document.querySelector('#content h1:not([hidden])');
            if (h) { h.setAttribute('tabindex', '-1'); h.focus({ preventScroll: true }); }
          });
        },
        info, closeMenus, pauseTts,
        setActive: (on) => document.body.classList.toggle('is-active-pane', on)
      };
      parentApi.paneReady(root.mdwPane);
    }

    /** 主頁：網址帶 ?with= 就接著打開第二篇。重新整理的話，回到兩邊剛才讀的位置。 */
    function bootSplit() {
      const want = rt.boot;
      rt.boot = null;
      let spot = null;
      try { spot = JSON.parse(root.sessionStorage.getItem(SPOT_KEY) || 'null'); root.sessionStorage.removeItem(SPOT_KEY); } catch (_) {}
      if (!want) return;
      if (!state.currentFile && !document.body.classList.contains('folder-open')) { rt.b = null; patchHistory(false); return; }
      const nav = root.performance && root.performance.getEntriesByType ? root.performance.getEntriesByType('navigation')[0] : null;
      if (!spot || !nav || nav.type !== 'reload') spot = null;
      if (spot && spot.b && spot.b.file === want.file) { want.spot = spot.b; want.line = null; }
      openSplit(want, { url: '' });
      if (spot && spot.a) requestAnimationFrame(() => goSpot(spot.a));
    }

    return {
      isPane, setupSplit, paneBoot, bootSplit, openSplit, openPicker, openBeside, openFromSidebar, onMainFileChange, onAccountChange, onTtsPlay, closeSplit, closeSlot, setDir, swap,
      isOn: () => rt.on,
      // 給內嵌頁呼叫的
      paneReady, paneChanged, setActive,
      paneTouched: () => { setActive('b'); closeMenus(); },
      pauseMainTts: pauseTts,
      openMain: (file) => { setActive('a'); openFile(file); },
      login: host.openAccountAuth
    };
  }

  const api = { create, parseSplit, splitUrl, sameUrl, normalizePrefs, clampPct, sideName, detectPane };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.MdwSplitView = api;
})(typeof window !== 'undefined' ? window : globalThis);
