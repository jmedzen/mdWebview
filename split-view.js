/* ================================================================
   mdWebview — 對讀：同時打開兩篇或三篇（split-view.js）

   2026-12-22 新功能。左右或上下並排讀兩篇經文，隨時切換、拖拉分隔線調整比例。
   同日加第三篇：只在 iPad 與電腦、視窗夠寬時提供；手機最多兩篇。

   做法：第一篇就是原本的閱讀器（#content），一行都不改；其餘每一篇是同一個網站的內嵌頁
   （<iframe class="split-frame">），跑同一份程式。閱讀器是「一頁一篇」的設計
   （虛擬捲動、大綱、科判、劃線、朗讀、辭典各有一份狀態），內嵌頁讓每一篇直接有全部功能，
   窄的那一格也自動用手機版面；關掉對讀就移除內嵌頁，單篇閱讀完全不受影響。

   位置（slot）從 0 起算：0 是第一篇（主頁自己），1、2 是 rt.panes[0]、rt.panes[1]。
   內嵌頁一搬動就會重新載入，所以對調是兩邊互換經文，不搬元素。

   兩邊怎麼溝通（同源，直接呼叫，不用 postMessage；內嵌頁用自己的 frameElement 表明身分）：
   - 主頁：window.mdwSplit（create() 的回傳值），內嵌頁呼叫 paneReady、paneChanged…
   - 內嵌頁：window.mdwPane（paneBoot() 建立），主頁呼叫 open、info、pauseTts…
   劃線、書籤、歷程、排版偏好存在 localStorage，各邊用 storage 事件互相更新。

   網址：?file=<第一篇>&with=<第二篇>&with2=<第三篇>&split=lr|tb（可帶 withline=、with2line=）。
   只有主頁寫網址與上一頁紀錄。
   拆檔規則見 ARCHITECTURE.md §0.1.1；說明見 §28。純函式供 Node 測試。
   ================================================================ */
(function (root) {
  'use strict';

  const PARAM_RE = /^(?:with\d?|with\d?line|split)$/;
  const FRAME_CLASS = 'split-frame';
  const STORE_KEY = 'mdw-split-v1';
  const SPOT_KEY = 'mdw-split-spot';
  const HEAVY_KEY = 'mdw-split-heavy';
  const MAX_TEXTS = 3;                       // 連第一篇在內
  const MIN_PCT = 20;                        // 一格最小佔幾 %
  const NARROW_MQ = '(max-width: 699px)';    // 放不下三篇；兩篇時預設上下
  const MID_MQ = '(max-width: 899px)';       // 三篇左右排太擠（iPad 直放），預設上下
  const PHONE_SCREEN = 600;
  const READY_MS = 20000;
  const PICK_MAX = 40;

  // 第 i 篇內嵌頁（0 起算）在網址上的參數名：with、with2、with3…
  const paramOf = (i) => (i ? 'with' + (i + 1) : 'with');

  /** 網址參數 → { files: [{ file, line }], dir }；沒有對讀時回 null。 */
  function parseSplit(search) {
    const p = new URLSearchParams(search || '');
    const files = [];
    for (let i = 0; i < MAX_TEXTS - 1; i++) {
      const file = (p.get(paramOf(i)) || '').trim();
      if (!file) continue;
      const line = parseInt(p.get(paramOf(i) + 'line'), 10);
      files.push({ file, line: line > 0 ? line : null });
    }
    const dir = p.get('split');
    return files.length ? { files, dir: dir === 'lr' || dir === 'tb' ? dir : null } : null;
  }

  /** 把對讀的參數寫進網址（list 空的就拿掉）。只有讀經與資料夾總覽的網址帶得上。 */
  function splitUrl(url, list, dir) {
    const m = /^([^?#]*)(\?[^#]*)?(#[\s\S]*)?$/.exec(String(url));
    const parts = (m[2] || '').slice(1).split('&').filter(s => s && !PARAM_RE.test(s.split('=')[0]));
    if (list && list.length && parts.some(s => /^(file|dir)=/.test(s))) {
      list.forEach((o, i) => {
        parts.push(paramOf(i) + '=' + encodeURIComponent(o.file).replace(/%2F/g, '/'));
        if (o.line) parts.push(paramOf(i) + 'line=' + o.line);
      });
      parts.push('split=' + dir);
    }
    return m[1] + (parts.length ? '?' + parts.join('&') : '') + (m[3] || '');
  }

  /** 兩個網址是不是同一頁：有人把 / 寫成 %2F、中文有沒有編碼，都算一樣。 */
  function sameUrl(a, b) {
    if (a === b) return true;
    try { return decodeURIComponent(a) === decodeURIComponent(b); } catch (_) { return false; }
  }

  const clampPct = (n) => { const v = Number(n); return Number.isFinite(v) ? Math.max(MIN_PCT, Math.min(100 - MIN_PCT, Math.round(v))) : 50; };

  /** 平均分成 n 格的百分比，加起來正好 100。 */
  const evenSizes = (n) => Array.from({ length: n }, (_, i) => Math.floor(100 / n) + (i < 100 % n ? 1 : 0));

  /** 存的 n 格比例；不完整、有一格太小或加起來不是 100 就平均分。 */
  function normalizeSizes(v, n) {
    const ok = Array.isArray(v) && v.length === n && v.every(x => Number.isInteger(x) && x >= MIN_PCT) && v.reduce((a, b) => a + b, 0) === 100;
    return ok ? v.slice() : evenSizes(n);
  }

  /** 移動第 i 條分隔線：只動它兩旁的兩格，其他格不變。 */
  function moveDivider(sizes, i, value) {
    const sum = sizes[i] + sizes[i + 1];
    const v = Math.max(MIN_PCT, Math.min(sum - MIN_PCT, Math.round(Number(value) || 0)));
    const out = sizes.slice();
    out[i] = v; out[i + 1] = sum - v;
    return out;
  }

  /**
   * 存的偏好 → 完整的一份；壞資料用預設值。
   * 兩篇：寬螢幕預設左右、窄螢幕預設上下，各記各的。三篇另外記（wide3、mid3 沒選過是 null）。
   */
  function normalizePrefs(o) {
    const v = o && typeof o === 'object' ? o : {};
    const dir = (x, def) => (x === 'lr' || x === 'tb' ? x : def);
    return {
      wide: dir(v.wide, 'lr'), narrow: dir(v.narrow, 'tb'), wide3: dir(v.wide3, null), mid3: dir(v.mid3, null),
      lr: clampPct(v.lr === undefined ? 50 : v.lr), tb: clampPct(v.tb === undefined ? 50 : v.tb),
      lr3: normalizeSizes(v.lr3, 3), tb3: normalizeSizes(v.tb3, 3)
    };
  }

  /** 每一格的叫法：左右排叫左邊／右邊（三篇多一個中間），上下排叫上面／下面。 */
  function sideName(slot, n, dir) {
    const names = dir === 'tb' ? ['上面', '下面'] : ['左邊', '右邊'];
    return slot === 0 ? names[0] : slot === n - 1 ? names[1] : '中間';
  }

  /**
   * 是不是手機（手機最多兩篇）。iPad 的瀏覽器會自稱是 Mac，手機要求「電腦版網站」時也會，
   * 所以自稱認不出來的，再看有沒有觸控與螢幕短邊：iPad 短邊至少 744，手機都不到 600。
   */
  function isPhoneDevice({ ua = '', touch = 0, screenMin = 0 } = {}) {
    if (/iPhone|iPod/.test(ua) || (/Android/.test(ua) && /Mobile/.test(ua))) return true;
    return touch > 0 && screenMin > 0 && screenMin < PHONE_SCREEN;
  }

  const ICON = {
    lr: '<rect x="3" y="4" width="18" height="16" rx="2"/><path d="M12 4v16"/>',
    tb: '<rect x="3" y="4" width="18" height="16" rx="2"/><path d="M3 12h18"/>',
    swap: '<path d="M7 4L3 8l4 4M3 8h14M17 12l4 4-4 4M21 16H7"/>',
    add: '<rect x="3" y="4" width="18" height="16" rx="2"/><path d="M12 8.5v7M8.5 12h7"/>',
    pick: '<path d="M4 19V6a2 2 0 0 1 2-2h12v16H6a2 2 0 0 1-2-2zM9 9h5M9 13h5"/>',
    close: '<path d="M6 6l12 12M18 6L6 18"/>'
  };
  const ico = (k) => `<svg class="split-ico" viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true" focusable="false">${ICON[k]}</svg>`;

  /** 幾筆進度紀錄（歷程、書籤、每篇進度）裡最新的那一筆記的行號；都沒有行號回 null。 */
  function lastReadLine(entries) {
    let best = null;
    for (const e of entries || []) if (e && e.line > 0 && (!best || (e.ts || 0) > (best.ts || 0))) best = e;
    return best ? best.line : null;
  }

  /** 自己是不是對讀的內嵌頁：是主頁放的內嵌頁、而且上層真的是開著對讀功能的同一個網站。 */
  function detectPane(win) {
    try { return win.parent !== win && !!win.frameElement && win.frameElement.classList.contains(FRAME_CLASS) && !!win.parent.mdwSplit; } catch (_) { return false; }
  }

  function create(host) {
    const { $, a11yAnnounce, applyStoredPref, captureTopAnchor, closeMobileSidebars, escHtml, homeAllFiles, homeTitleMatches, isImeKey, isVirtualMode, openFile, pinHomeHits, readerFooterModel, recalibrateVirtualGeometry, related, resolveBookmarkLine, scrollToLineVirtual, showToast, state, topVisibleLine } = host;

    const isPane = detectPane(root);
    const parentApi = isPane ? root.parent.mdwSplit : null;
    const html = document.documentElement;
    const narrowMq = root.matchMedia ? root.matchMedia(NARROW_MQ) : null;
    const midMq = root.matchMedia ? root.matchMedia(MID_MQ) : null;
    const isNarrow = () => (narrowMq ? narrowMq.matches : root.innerWidth < 700);
    const isMid = () => (midMq ? midMq.matches : root.innerWidth < 900);
    const nav = root.navigator || {};
    const phone = isPhoneDevice({ ua: nav.userAgent, touch: nav.maxTouchPoints, screenMin: root.screen ? Math.min(root.screen.width, root.screen.height) : 0 });
    /** 現在最多能同時開幾篇：手機兩篇；iPad、電腦在視窗夠寬時三篇。 */
    const maxTexts = () => (phone || isNarrow() ? 2 : MAX_TEXTS);
    const baseName = (p) => String(p || '').split('/').pop().replace(/(?:\.md|\.page\.html)$/i, '');

    // panes：第二篇起，每一篇 { file, line, want, api, frame, timer, el, div }
    // parked：視窗變窄放不下、先收起來的 [{ file, line, spot }]，變寬就放回來
    const rt = {
      on: false, dir: 'lr', panes: [], parked: [], active: 0, dirKey: '', dir2: null, uid: 0,
      keepOnce: false, spot: null, pillHome: null, pickSlot: 'new', pickFrom: null, user: undefined, boot: null, bootSpot: null
    };
    const count = () => rt.panes.length + 1;
    const side = (slot) => sideName(slot, count(), rt.dir);
    const slotOfFrame = (frame) => rt.panes.findIndex(p => p.frame === frame) + 1;
    /** 網址上要寫的第二篇起：畫面上的，加上暫時收起來的。 */
    const listAll = () => (rt.boot ? rt.boot.files : [...rt.panes, ...rt.parked]);

    // ── 偏好：方向（寬、窄螢幕各記一份，三篇另外記）與各格的比例，只存在這台裝置 ──
    function loadPrefs() {
      try { return normalizePrefs(JSON.parse(root.localStorage.getItem(STORE_KEY) || '{}')); } catch (_) { return normalizePrefs(null); }
    }
    function savePrefs(change) {
      try { root.localStorage.setItem(STORE_KEY, JSON.stringify(Object.assign(loadPrefs(), change))); } catch (_) { /* 無痕模式存不了就算了 */ }
    }

    const dirKeyFor = (n) => (n > 2 ? (isMid() ? 'mid3' : 'wide3') : (isNarrow() ? 'narrow' : 'wide'));
    /** 這個寬度、這個篇數記得的方向。三篇沒選過：直放的 iPad 上下排，更寬就和兩篇一樣。 */
    const prefDir = (n) => { const p = loadPrefs(); return p[dirKeyFor(n)] || (isMid() ? 'tb' : p.wide); };
    function sizes() {
      const p = loadPrefs();
      return count() > 2 ? normalizeSizes(p[rt.dir + '3'], count()) : [p[rt.dir], 100 - p[rt.dir]];
    }
    const saveSizes = (arr) => savePrefs(arr.length > 2 ? { [rt.dir + '3']: arr } : { [rt.dir]: arr[0] });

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
      // 要比 topVisibleLine 的 20px 門檻低一點，否則存進度時會算成下一段，每開一次就往後跑一段
      if (el) c.scrollTop += el.getBoundingClientRect().top - c.getBoundingClientRect().top - 22;
    }

    /** 這一篇上次讀到的位置；沒讀過，或關掉「記住閱讀進度」時回 null。 */
    function savedSpot(file) {
      if (!file || !state.autoReadProgress) return null;
      const mine = (x) => x && x.filePath === file;
      const line = lastReadLine([(state.recentFiles || []).find(mine), (state.bookmarks || []).find(mine), root.MdwReadMap && root.MdwReadMap.get(file)]);
      return line ? { file, line } : null;
    }

    /**
     * 對讀時打開一篇：有指定位置（spot）、行號或搜尋詞就照指定的，都沒有就回到上次讀到的地方。
     * 上次的位置要在開檔之前取：開檔後不久就會把頁首記成新的進度。
     */
    async function openResume({ file, line, query, mode, spot }) {
      const at = spot || (line || query ? null : savedSpot(file));
      await openFile(file, line, query, mode);
      goSpot(at && !spot && state.currentFile === file ? { file, line: resolveBookmarkLine(file, at.line) } : at);
    }

    // ── 網址與上一頁：對讀開著時，主頁寫的每個網址都帶著其他篇 ──────────

    const nativeHistory = (kind, url, st) => root.History.prototype[kind].call(root.history, st === undefined ? null : st, '', url);
    const here = () => root.location.pathname + root.location.search + root.location.hash;

    function patchHistory(on) {
      for (const kind of ['pushState', 'replaceState']) {
        if (!on) { delete root.history[kind]; continue; }
        root.history[kind] = (st, _title, url) => {
          if (url === undefined || url === null) { root.History.prototype[kind].call(root.history, st, ''); return; }
          const next = splitUrl(url, listAll(), rt.dir);
          // 同一個網址不重複記一筆，免得按上一頁沒有反應
          if (kind === 'pushState' && sameUrl(new URL(next, root.location.href).href, root.location.href)) return;
          nativeHistory(kind, next, st);
        };
      }
    }
    const writeUrl = (kind) => root.history[kind](null, '', here());

    // ── 畫面 ──────────────────────────────────────────────────

    function barButtonsHtml() {
      return `<button type="button" class="control-btn split-btn" data-split-act="pick" title="換一篇" aria-label="換一篇">${ico('pick')}</button>`
        + `<button type="button" class="control-btn split-btn" data-split-act="close" title="關閉這一篇" aria-label="關閉這一篇">${ico('close')}</button>`;
    }

    const ORDINAL = ['一', '二', '三', '四'];

    function syncUi() {
      const body = document.body, n = count();
      body.classList.toggle('split-on', rt.on);
      body.classList.toggle('split-lr', rt.on && rt.dir === 'lr');
      body.classList.toggle('split-tb', rt.on && rt.dir === 'tb');
      body.classList.toggle('split-many', rt.on && n > 2);
      for (const id of ['splitBarA', 'splitTools', 'splitTarget']) { const el = $(id); if (el) el.hidden = !rt.on; }
      markHeavy();
      if (!rt.on) return;
      rt.dirKey = dirKeyFor(n);
      applySizes(sizes());
      for (const b of document.querySelectorAll('[data-split-dir]')) b.setAttribute('aria-pressed', b.dataset.splitDir === rt.dir ? 'true' : 'false');
      const add = $('splitAdd');
      if (add) add.hidden = n >= maxTexts();
      rt.panes.forEach((p, i) => {
        p.div.setAttribute('aria-orientation', rt.dir === 'lr' ? 'vertical' : 'horizontal');
        p.div.setAttribute('aria-controls', i ? rt.panes[i - 1].el.id : 'splitA');
        p.div.setAttribute('aria-label', n > 2 ? `調整${side(i)}和${side(i + 1)}的大小` : '調整兩篇的大小');
        nameFrame(p);
      });
      const box = $('splitTarget');
      if (box) {
        const btns = box.querySelectorAll('[data-split-target]');
        btns.forEach((b, i) => { b.hidden = i >= n; if (i < n) b.textContent = side(i); });
      }
      setActive(Math.min(rt.active, n - 1));
      syncBox();
    }

    function nameFrame(p, title) {
      if (title) p.title = title;
      if (p.frame) p.frame.title = `對讀的第${ORDINAL[rt.panes.indexOf(p) + 1]}篇${p.title ? `：${p.title}` : ''}`;
    }

    function applySizes(arr) {
      const a = $('splitA');
      if (a) a.style.setProperty('--split-size', arr[0]);
      rt.panes.forEach((p, i) => {
        p.el.style.setProperty('--split-size', arr[i + 1]);
        p.div.setAttribute('aria-valuemin', String(MIN_PCT));
        p.div.setAttribute('aria-valuemax', String(arr[i] + arr[i + 1] - MIN_PCT));
        p.div.setAttribute('aria-valuenow', String(arr[i]));
        p.div.setAttribute('aria-valuetext', `${side(i)}佔 ${arr[i]}%` + (arr.length > 2 ? `，${side(i + 1)}佔 ${arr[i + 1]}%` : ''));
      });
    }

    /** 第一篇那一格的邊界寫進 CSS 變數：朗讀列、回到頂部、前後條、頁內搜尋貼著它，不蓋到別篇。 */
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

    /** 對調哪兩格：正在讀的那一格和它後面那一格；已經是最後一格就和前面那一格。 */
    const swapPair = () => { const i = rt.active; return i + 1 < count() ? [i, i + 1] : [i - 1, i]; };

    /** 正在讀的那一格：標題列加重，左側欄點選的經文開在這一格。 */
    function setActive(slot) {
      rt.active = slot > 0 && slot < count() ? slot : 0;
      const a = $('splitA'), box = $('splitTarget'), swapBtn = document.querySelector('[data-split-act="swap"]');
      if (a) a.classList.toggle('is-active', rt.active === 0);
      rt.panes.forEach((p, i) => {
        p.el.classList.toggle('is-active', rt.active === i + 1);
        if (p.api) p.api.setActive(rt.active === i + 1);
      });
      if (box) for (const x of box.querySelectorAll('[data-split-target]')) x.setAttribute('aria-pressed', Number(x.dataset.splitTarget) === rt.active ? 'true' : 'false');
      if (swapBtn && rt.on) {
        const [i, j] = swapPair(), label = count() > 2 ? `${side(i)}和${side(j)}對調` : '兩篇對調';
        swapBtn.title = label;
        swapBtn.setAttribute('aria-label', label);
      }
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

    // ── 內嵌頁 ────────────────────────────────────────────────

    function paneState(p, kind) {
      const el = p.el.querySelector('.split-state'), nth = `第${ORDINAL[rt.panes.indexOf(p) + 1]}篇`;
      el.hidden = !kind;
      el.classList.toggle('is-error', kind === 'error');
      if (kind === 'loading') el.innerHTML = `<div class="spinner large" aria-hidden="true"></div><p role="status">正在打開${nth}…</p>`;
      else if (kind === 'error') {
        el.innerHTML = `<p role="alert">${nth}打不開。可能是網路不穩，或網站的設定不允許內嵌頁。</p><div class="split-state-acts">`
          + '<button type="button" class="state-card-btn primary" data-split-act="retry">再試一次</button>'
          + `<button type="button" class="state-card-btn" data-split-act="close">${count() > 2 ? '關閉這一篇' : '結束對讀'}</button></div>`;
      } else el.innerHTML = '';
    }

    /** 一次只啟動一個內嵌頁：前一個好了才開下一個，免得 iPad 一下子載入三份閱讀器。 */
    function mountNext() {
      if (rt.panes.some(p => p.frame && !p.api)) return;
      const p = rt.panes.find(x => !x.frame && !x.failed);
      if (!p) return;
      const f = document.createElement('iframe');
      f.className = FRAME_CLASS;
      // 不帶 ?file=：開哪一篇由主頁決定，不算一次「從分享連結進站」
      f.src = '/?pane=1';
      p.frame = f;
      nameFrame(p);
      p.el.appendChild(f);
      p.timer = setTimeout(() => {
        if (p.frame !== f || p.api) return;
        unmountFrame(p);
        p.failed = true;
        paneState(p, 'error');
        mountNext();
      }, READY_MS);
    }
    function unmountFrame(p) {
      clearTimeout(p.timer);
      p.api = null;
      if (p.frame) p.frame.remove();
      p.frame = null;
    }
    function remount(p, want) {
      unmountFrame(p);
      p.failed = false;
      p.want = want;
      paneState(p, 'loading');
      mountNext();
    }

    /** 在最後面加一格（分隔線＋內嵌頁）。網址、方向、焦點由呼叫的人處理。 */
    function addPane(o) {
      const box = $('readerSplit');
      const div = document.createElement('div'), el = document.createElement('div');
      div.className = 'split-divider';
      div.tabIndex = 0;
      div.title = '拖拉調整大小（雙擊回到平均）';
      div.setAttribute('role', 'separator');
      el.className = 'split-b';
      el.id = 'splitPane' + (++rt.uid);
      el.innerHTML = '<div class="split-state" hidden></div>';
      const p = { file: o.file, line: o.line || null, want: o, api: null, frame: null, timer: 0, failed: false, title: '', el, div };
      setupDivider(p);
      rt.panes.push(p);
      box.append(div, el);
      paneState(p, 'loading');
      mountNext();
    }
    function removePane(p) {
      document.body.classList.remove('split-dragging'); // 拖到一半剛好被收起來
      unmountFrame(p);
      p.div.remove();
      p.el.remove();
      rt.panes.splice(rt.panes.indexOf(p), 1);
      mountNext(); // 它可能正擋著下一個啟動
    }

    /** 內嵌頁啟動好了（第一次，或它自己重新載入之後）。 */
    function paneReady(frame, api) {
      const p = rt.panes.find(x => x.frame === frame);
      if (!rt.on || !p) return;
      clearTimeout(p.timer);
      p.api = api;
      paneState(p, '');
      const o = p.want || { file: p.file, line: p.line };
      p.want = null;
      if (o.focus) frame.focus();
      api.open(o);
      api.setActive(rt.panes[rt.active - 1] === p);
      mountNext();
    }

    /** 內嵌頁換了一篇（裡面的連結、上一篇下一篇、它自己的檔案樹）。 */
    function paneChanged(frame, d) {
      const p = rt.panes.find(x => x.frame === frame);
      if (!rt.on || !p || !d || !d.file) return;
      nameFrame(p, d.title || baseName(d.file));
      if (p.file === d.file) return;
      p.file = d.file; p.line = null;
      writeUrl('pushState');
    }

    /** 在第 slot 格（1 起算）打開一篇。 */
    function showIn(slot, o, { url = 'pushState' } = {}) {
      const p = rt.panes[slot - 1];
      if (!p) return;
      p.file = o.file; p.line = o.line || null;
      if (url) writeUrl(url);
      if (p.api) { if (o.focus && p.frame) p.frame.focus(); p.api.open(o); }
      else if (p.failed) remount(p, o);
      else p.want = o;
    }

    /** 這一格現在讀到哪裡；內嵌頁還沒好就用要開的那一篇。 */
    function infoOf(slot) {
      if (!slot) return info();
      const p = rt.panes[slot - 1], d = p && p.api && p.api.info();
      return d && d.file ? d : p && { file: p.file, line: p.line, scrollTop: 0 };
    }

    /**
     * 三篇很吃記憶體。畫面上開著三篇時留個記號，正常離開、切到背景就擦掉；
     * 下次進站記號還在，表示上次是被瀏覽器中斷的，就先只開兩篇，不會一直重來。
     */
    function markHeavy() {
      try {
        if (rt.on && count() > 2 && document.visibilityState !== 'hidden') root.sessionStorage.setItem(HEAVY_KEY, '1');
        else root.sessionStorage.removeItem(HEAVY_KEY);
      } catch (_) { /* 無痕模式存不了就算了 */ }
    }

    // ── 開、關、換方向、對調 ──────────────────────────────────

    /** 要開的幾篇，現在放得下哪些；手機放不下的就不開，視窗太窄的先收著。 */
    function fit(files) {
      const room = maxTexts() - 1;
      return { show: files.slice(0, room), rest: phone ? [] : files.slice(room), dropped: phone && files.length > room };
    }

    /**
     * 開始對讀。
     * @param {{ files: { file: string, line?: ?number, query?: ?string, mode?: string, spot?: object, focus?: boolean }[], dir?: ?string }} o 第二篇起
     * @param {{ url?: ''|'pushState'|'replaceState' }} [opt]
     */
    function openSplit(o, { url = 'pushState' } = {}) {
      if (rt.on || !o || !o.files || !o.files.length) return;
      const { show, rest, dropped } = fit(o.files);
      rt.spot = captureSpot();
      rt.on = true;
      rt.active = 0;
      rt.dir2 = null;
      rt.dir = o.dir || prefDir(show.length + 1);
      rt.parked = rest;
      patchHistory(true);
      movePill(true);
      for (const f of show) addPane(f);
      syncUi();
      if (url) writeUrl(url);
      a11yAnnounce(`已開始對讀，${show.map((f, i) => `${side(i + 1)}是${baseName(f.file)}`).join('，')}`);
      if (dropped) showToast('手機一次最多對讀兩篇，第三篇沒有打開', 'info', 5000);
      else if (rest.length) sayParked();
    }
    const sayParked = () => showToast('視窗太窄，第三篇先收起來，放寬後會回來', 'info', 5000);

    /** 加一篇（iPad、電腦、視窗夠寬時）。左右排在直放的 iPad 上太擠，沒選過方向就改成上下。 */
    function addText(o) {
      if (!rt.on) return;
      if (count() >= maxTexts()) { showToast(`這個視窗一次最多對讀${maxTexts() === 2 ? '兩' : '三'}篇`, 'info'); return; }
      const n = count() + 1, was = rt.dir;
      const next = loadPrefs()[dirKeyFor(n)] || (isMid() && was === 'lr' ? 'tb' : was);
      rt.spot = captureSpot();
      rt.dir = next;
      rt.dir2 = next !== was ? was : null;
      rt.active = n - 1;
      addPane(o);
      syncUi();
      writeUrl('pushState');
      if (next !== was) showToast(next === 'tb' ? '三篇改成上下排，每一篇比較寬' : '三篇改成左右排', 'info', 3000);
      a11yAnnounce(`已加開第${ORDINAL[n - 1]}篇，${side(n - 1)}是${baseName(o.file)}`);
    }

    /** 少一篇之後：剛才因為加第三篇而改的方向，改回來。 */
    function backToTwo() {
      if (count() === 2 && rt.dir2) { rt.dir = rt.dir2; }
      rt.dir2 = null;
    }

    /** 結束對讀；keep=1 時留下第二篇，在原本的閱讀區接著讀。 */
    async function closeSplit({ keep = 0, url = 'replaceState' } = {}) {
      if (!rt.on) return;
      const target = keep ? infoOf(keep) : null;
      const ae = document.activeElement;
      const focusLost = !!(ae && ae.closest && ae.closest('#splitBarA, .split-b, #splitTools, .split-divider'));
      rt.spot = captureSpot();
      rt.keepOnce = true;
      rt.on = false;
      for (const p of rt.panes.splice(0)) { unmountFrame(p); p.div.remove(); p.el.remove(); }
      rt.parked = [];
      patchHistory(false);
      movePill(false);
      syncUi();
      if (url) nativeHistory(url, splitUrl(here(), null, ''));
      a11yAnnounce('已結束對讀');
      if (target) { await openFile(target.file); goSpot(target); }
      const pill = $('headerActiveFile');
      if (focusLost && pill && pill.tabIndex === 0) pill.focus({ preventScroll: true });
    }

    function setDir(dir, { save = true, url = 'replaceState' } = {}) {
      if (!rt.on || (dir !== 'lr' && dir !== 'tb')) return;
      if (save) { savePrefs({ [dirKeyFor(count())]: dir }); rt.dir2 = null; }
      if (dir === rt.dir) return;
      rt.spot = captureSpot();
      rt.dir = dir;
      if (save) a11yAnnounce(dir === 'lr' ? '改成左右對讀' : '改成上下對讀');
      syncUi();
      if (url) writeUrl(url);
    }

    /** 換到主頁的閱讀區：開那一篇、捲到剛才的位置。 */
    const openMainAt = (d) => Promise.resolve(openFile(d.file)).then(() => goSpot(d));

    function swap() {
      if (!rt.on) return;
      const [i, j] = swapPair(), a = infoOf(i), b = infoOf(j);
      if (!a || !b || !a.file || !b.file || !rt.panes[j - 1].api || (i && !rt.panes[i - 1].api)) { showToast('兩邊都打開經文後才能對調', 'info'); return; }
      showIn(j, { file: a.file, spot: a }, { url: '' });
      if (i) { showIn(i, { file: b.file, spot: b }, { url: '' }); writeUrl('pushState'); }
      else { openMainAt(b); writeUrl('replaceState'); }
      a11yAnnounce(`${side(i)}和${side(j)}已對調`);
    }

    /** 關掉其中一格，留下其他篇；收起來的那一篇會補上。只剩一篇就結束對讀。 */
    function closeSlot(slot) {
      if (!rt.on || slot < 0 || slot >= count()) return;
      if (count() === 2 && !rt.parked.length) { closeSplit({ keep: slot ? 0 : 1 }); return; }
      const name = side(slot), first = slot ? null : infoOf(1);
      const active = rt.active > slot ? rt.active - 1 : rt.active === slot ? 0 : rt.active;
      rt.spot = captureSpot();
      const next = rt.parked.shift();
      if (next) {
        // 只有兩格：剩下那一格改放收起來的那一篇
        showIn(1, next.spot ? { file: next.file, spot: next.spot } : next, { url: '' });
      } else {
        removePane(rt.panes[slot ? slot - 1 : 0]);
        backToTwo();
      }
      rt.active = active;
      syncUi();
      if (first) openMainAt(first);
      else writeUrl('replaceState');
      a11yAnnounce(`已關閉${name}那一篇`);
      const pill = $('headerActiveFile');
      if (document.activeElement === document.body && pill && pill.tabIndex === 0) pill.focus({ preventScroll: true });
    }

    /** 視窗變寬、變窄、轉向：放不下的第三篇收起來，放得下就放回來；方向用這個寬度記得的那個。 */
    function onRoomChange() {
      if (!rt.on) return;
      const room = maxTexts() - 1;
      let changed = false;
      if (rt.panes.length > room) {
        rt.spot = captureSpot();
        while (rt.panes.length > room) {
          const p = rt.panes[rt.panes.length - 1], spot = p.api && p.api.info();
          rt.parked.unshift({ file: p.file, line: p.line, spot: spot && spot.file === p.file ? spot : null });
          removePane(p);
        }
        backToTwo();
        changed = true;
        sayParked();
      } else if (rt.parked.length && rt.panes.length < room) {
        rt.spot = captureSpot();
        while (rt.parked.length && rt.panes.length < room) {
          const o = rt.parked.shift();
          addPane(o.spot ? { file: o.file, spot: o.spot } : o);
        }
        changed = true;
      }
      const key = dirKeyFor(count());
      if (key !== rt.dirKey) {
        const dir = prefDir(count());
        if (dir !== rt.dir) {
          if (!changed) rt.spot = captureSpot();
          if (count() > 2) rt.dir2 = rt.dir2 || rt.dir;
          rt.dir = dir;
          changed = true;
        }
      }
      syncUi();
      if (changed) writeUrl('replaceState');
    }

    /** 上一頁、下一頁：畫面跟著網址走。 */
    function onPop() {
      const want = parseSplit(root.location.search);
      if (!want) { closeSplit({ url: '' }); return; }
      if (!rt.on) { openSplit(want, { url: '' }); return; }
      const { show, rest } = fit(want.files);
      rt.spot = captureSpot();
      rt.parked = rest;
      while (rt.panes.length > show.length) removePane(rt.panes[rt.panes.length - 1]);
      show.forEach((f, i) => {
        if (!rt.panes[i]) addPane(f);
        else if (rt.panes[i].file !== f.file) showIn(i + 1, f, { url: '' });
      });
      if (want.dir) rt.dir = want.dir;
      syncUi();
    }

    /** 相關經論的「對讀」：開在這一篇的旁邊。在內嵌頁按的，就開到第一篇那一格。 */
    function openBeside(file) {
      if (isPane) parentApi.openMain(file);
      else if (rt.on) showIn(rt.active || 1, { file, focus: true });
      else if (state.currentFile) openSplit({ files: [{ file, focus: true }] });
      else openFile(file);
    }

    /** 左側欄（檔案樹、本經、搜尋結果）點選的經文：對讀時開在選定的那一格。 */
    function openFromSidebar(file, line, query, mode) {
      if (!rt.on) return openFile(file, line, query, mode);
      if (!rt.active) return openResume({ file, line, query, mode });
      closeMobileSidebars();
      showIn(rt.active, { file, line, query, mode, focus: true });
      return Promise.resolve();
    }

    /** app.js 換篇、回首頁時通知（updateActiveFileUI）。 */
    function onMainFileChange(hasFile) {
      if (isPane) {
        if (hasFile) parentApi.paneChanged(root.frameElement, { file: state.currentFile, title: baseName(state.currentFile) });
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

    function setupDivider(p) {
      const div = p.div, box = $('readerSplit');
      let drag = null, raf = 0;
      const index = () => rt.panes.indexOf(p);
      const show = (arr) => { applySizes(arr); syncBox(); };
      const commit = (arr) => { saveSizes(arr); show(arr); };
      const end = (e) => {
        if (!drag) return;
        cancelAnimationFrame(raf); raf = 0;
        try { div.releasePointerCapture(e.pointerId); } catch (_) {}
        const arr = drag.arr;
        drag = null;
        document.body.classList.remove('split-dragging');
        div.classList.remove('active');
        if (arr) commit(arr);
      };
      div.addEventListener('pointerdown', (e) => {
        if (e.pointerType === 'mouse' && e.button !== 0) return;
        drag = { arr: null, from: sizes() };
        try { div.setPointerCapture(e.pointerId); } catch (_) {}
        // 內嵌頁會吃掉指標事件：拖拉時先讓它不接
        document.body.classList.add('split-dragging');
        div.classList.add('active');
        e.preventDefault();
      });
      div.addEventListener('pointermove', (e) => {
        if (!drag) return;
        const r = box.getBoundingClientRect(), i = index();
        const at = rt.dir === 'lr' ? (e.clientX - r.left) / r.width * 100 : (e.clientY - r.top) / r.height * 100;
        drag.arr = moveDivider(drag.from, i, at - drag.from.slice(0, i).reduce((a, b) => a + b, 0));
        if (!raf) raf = requestAnimationFrame(() => { raf = 0; if (drag && drag.arr) show(drag.arr); });
      });
      for (const t of ['pointerup', 'pointercancel', 'lostpointercapture']) div.addEventListener(t, end);
      div.addEventListener('dblclick', () => commit(evenSizes(count())));
      div.addEventListener('keydown', (e) => {
        if (e.altKey || e.ctrlKey || e.metaKey) return;
        const arr = sizes(), i = index(), step = e.shiftKey ? 10 : 2;
        const back = rt.dir === 'lr' ? 'ArrowLeft' : 'ArrowUp', fwd = rt.dir === 'lr' ? 'ArrowRight' : 'ArrowDown';
        const next = e.key === 'Enter' ? evenSizes(count()) : e.key === fwd ? moveDivider(arr, i, arr[i] + step) : e.key === back ? moveDivider(arr, i, arr[i] - step)
          : e.key === 'Home' ? moveDivider(arr, i, 0) : e.key === 'End' ? moveDivider(arr, i, 100) : null;
        if (!next) return;
        e.preventDefault();
        commit(next);
      });
    }

    // ── 選一篇 ────────────────────────────────────────────────

    const pickerOpen = () => { const o = $('splitPickerOverlay'); return !!o && !o.hidden; };

    /** 選一篇。slot：第幾格換成選的這一篇；'new'：加在最後面。from：從哪一篇出發（列它的相關經論）。 */
    function openPicker(slot, from) {
      if (isPane) { parentApi.openPickerFor(root.frameElement, state.currentFile); return; }
      const o = $('splitPickerOverlay'), input = $('splitPickerInput'), title = $('splitPickerTitle');
      if (!o || !input || !title) return;
      rt.pickSlot = slot;
      rt.pickFrom = from || state.currentFile;
      title.textContent = slot === 'new' ? `選第${ORDINAL[count()]}篇來對讀` : `換${side(slot)}這一篇`;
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
      if (!rt.on) openSplit({ files: [{ file: path, focus: true }] });
      else if (slot === 'new') addText({ file: path, focus: true });
      else if (slot) showIn(slot, { file: path, focus: true });
      else openResume({ file: path });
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

    /** 只有一篇出聲：這裡開始朗讀，其他篇就暫停（tts-player.js 呼叫）。 */
    function onTtsPlay() {
      if (isPane) parentApi.pauseOthers(root.frameElement);
      else pauseOthers(null);
    }
    function pauseOthers(frame) {
      if (frame) pauseTts();
      for (const p of rt.panes) if (p.api && p.frame !== frame) p.api.pauseTts();
    }
    const pauseTts = () => { if (root.mdwTts && root.mdwTts.isPlaying && root.mdwTts.isPlaying()) root.mdwTts.toggle(); };

    /** 登入、登出後，內嵌頁重新載入才拿得到新的身分；位置照舊。 */
    function onAccountChange(user) {
      const id = user ? String(user.id || user.email || user.username || 'user') : '';
      const changed = rt.user !== undefined && rt.user !== id;
      rt.user = id;
      if (isPane || !changed || !rt.on) return;
      for (const p of rt.panes.filter(x => x.api)) {
        const spot = p.api.info();
        remount(p, spot.file ? { file: spot.file, spot } : null);
      }
    }

    function onAct(e) {
      const el = e.target.closest && e.target.closest('[data-split-act], [data-split-dir], [data-split-target]');
      if (!el) return;
      const { splitAct: act, splitDir: dir, splitTarget: target } = el.dataset;
      const box = el.closest('.split-b');
      const slot = box ? rt.panes.findIndex(p => p.el === box) + 1 : 0; // 不在內嵌頁那幾格裡的，就是第一篇自己的標題列
      if (dir) setDir(dir);
      else if (target) setActive(Number(target));
      else if (act === 'open' || act === 'add') openPicker('new');
      else if (act === 'pick') openPicker(slot);
      else if (act === 'swap') swap();
      else if (act === 'retry' && slot) { const p = rt.panes[slot - 1]; remount(p, p.want || { file: p.file, line: p.line }); }
      else if (act === 'close') { if (isPane) closeSelf(); else closeSlot(slot); }
    }

    /** 在互動網頁裡按了一下（html-page.js）：外面收不到真正的點擊，由它通知是哪一格。 */
    function pageTouched() {
      if (isPane) { parentApi.paneTouched(root.frameElement); return; }
      if (rt.on) setActive(0);
      for (const p of rt.panes) if (p.api) p.api.closeMenus();
    }

    /** 內嵌頁關掉自己（標題列的 ✕、裡面的「回首頁」）。 */
    const closeSelf = () => parentApi.closeFrame(root.frameElement);

    // ── 啟動 ──────────────────────────────────────────────────

    function setupPane() {
      document.body.classList.add('is-pane');
      // 上一頁紀錄由主頁管：這裡換篇只改自己的網址，不多記一筆
      root.history.pushState = function (st, t, url) { root.history.replaceState(st, t, url); };
      const right = document.querySelector('.app-header .header-right');
      if (right) right.insertAdjacentHTML('beforeend', barButtonsHtml());
      document.addEventListener('pointerdown', (e) => { if (e.isTrusted) parentApi.paneTouched(root.frameElement); }, true);
      document.addEventListener('focusin', () => parentApi.paneFocused(root.frameElement));
    }

    function setupMain() {
      // 網址帶著其他篇：開第一篇的時候就要留著這些參數，不能被 openFile 寫掉
      const want = parseSplit(root.location.search);
      if (want) {
        rt.boot = want;
        // 第一篇上次讀到的位置要現在取：等其他篇要開時，進度已經被剛打開的頁首蓋掉
        const q = new URLSearchParams(root.location.search);
        if (!q.get('line') && !q.get('q') && !q.get('query')) rt.bootSpot = savedSpot(q.get('file'));
        rt.dir = want.dir || prefDir(fit(want.files).show.length + 1);
        patchHistory(true);
        nativeHistory('replaceState', splitUrl(here(), want.files, rt.dir), root.history.state);
      }
      const bar = $('splitBarA');
      if (bar) bar.insertAdjacentHTML('beforeend', `<div class="split-bar-btns">${barButtonsHtml()}</div>`);
      const a = $('splitA');
      const touched = (e) => { if (rt.on && e.isTrusted) setActive(0); };
      if (a) for (const t of ['pointerdown', 'focusin']) a.addEventListener(t, touched, true);
      document.addEventListener('pointerdown', (e) => { if (e.isTrusted) for (const p of rt.panes) if (p.api) p.api.closeMenus(); }, true);
      setupPicker();
      root.addEventListener('resize', syncBox);
      if (a && typeof root.ResizeObserver === 'function') new root.ResizeObserver(syncBox).observe($('content') || a);
      // 轉向、拖拉視窗：等停下來再決定
      let room = 0;
      for (const mq of [narrowMq, midMq]) if (mq && mq.addEventListener) mq.addEventListener('change', () => { clearTimeout(room); room = setTimeout(onRoomChange, 200); });
      root.addEventListener('popstate', onPop);
      document.addEventListener('visibilitychange', markHeavy);
      // 重新整理後接回每一篇讀到的位置（只在這個分頁）
      root.addEventListener('pagehide', () => {
        try { root.sessionStorage.removeItem(HEAVY_KEY); } catch (_) {}
        if (!rt.on) return;
        const panes = [...rt.panes.map((_, i) => infoOf(i + 1)), ...rt.parked.map(o => o.spot).filter(Boolean)];
        try { root.sessionStorage.setItem(SPOT_KEY, JSON.stringify({ a: info(), panes })); } catch (_) {}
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
          openResume(o).then(() => {
            // 使用者自己選來開的：焦點跟到經名，螢幕閱讀器念得出開了什麼（和單篇開經一樣）
            const h = o.focus && o.file === state.currentFile && document.querySelector('#content h1:not([hidden])');
            if (h) { h.setAttribute('tabindex', '-1'); h.focus({ preventScroll: true }); }
          });
        },
        info, closeMenus, pauseTts,
        setActive: (on) => document.body.classList.toggle('is-active-pane', on)
      };
      parentApi.paneReady(root.frameElement, root.mdwPane);
    }

    /** 主頁：網址帶 ?with= 就接著打開其他篇。重新整理的話，回到每一篇剛才讀的位置。 */
    function bootSplit() {
      const want = rt.boot, last = rt.bootSpot;
      rt.boot = rt.bootSpot = null;
      let spot = null, broken = false;
      try {
        spot = JSON.parse(root.sessionStorage.getItem(SPOT_KEY) || 'null');
        broken = !!root.sessionStorage.getItem(HEAVY_KEY);
        root.sessionStorage.removeItem(SPOT_KEY);
      } catch (_) {}
      if (!want) return;
      if (!state.currentFile && !document.body.classList.contains('folder-open')) { patchHistory(false); return; }
      const nav = root.performance && root.performance.getEntriesByType ? root.performance.getEntriesByType('navigation')[0] : null;
      if (!spot || !nav || nav.type !== 'reload') spot = null;
      const files = want.files.map((f, i) => {
        const at = spot && spot.panes && spot.panes[i];
        return at && at.file === f.file ? { file: f.file, spot: at } : f;
      });
      // 複製分頁也會把記號帶過去，那不算中斷
      const retreat = broken && files.length > 1 && !(nav && nav.type === 'back_forward');
      openSplit({ files: retreat ? files.slice(0, 1) : files, dir: want.dir }, { url: '' });
      if (retreat || phone) writeUrl('replaceState');
      if (retreat) showToast('上次開三篇時頁面中斷了，這次先開兩篇', 'info', 6000);
      // 重新整理：回到剛才的位置。其他情形：回到上次讀到的地方，讀者已經捲動過就不動
      const at = spot && spot.a;
      if (!at && !last) return;
      requestAnimationFrame(() => {
        const c = $('content');
        if (at) goSpot(at);
        else if (c && c.scrollTop < 4 && last.file === state.currentFile) goSpot({ file: last.file, line: resolveBookmarkLine(last.file, last.line) });
        // 開始對讀時記的位置是頁首；不更新的話，寬度變化的補正會把它捲回去
        rt.spot = captureSpot();
      });
    }

    return {
      isPane, setupSplit, paneBoot, bootSplit, openSplit, addText, openPicker, openBeside, openFromSidebar, onMainFileChange, onAccountChange, onRoomChange, onTtsPlay, closeSplit, closeSlot, closeSelf, pageTouched, setDir, setActive, swap,
      isOn: () => rt.on, maxTexts,
      // 給內嵌頁呼叫的
      paneReady, paneChanged, pauseOthers,
      paneFocused: (frame) => { const i = slotOfFrame(frame); if (i) setActive(i); },
      paneTouched: (frame) => {
        const i = slotOfFrame(frame);
        if (!i) return;
        setActive(i);
        closeMenus();
        for (const p of rt.panes) if (p.api && p.frame !== frame) p.api.closeMenus();
      },
      closeFrame: (frame) => { const i = slotOfFrame(frame); if (i) closeSlot(i); },
      openPickerFor: (frame, from) => { const i = slotOfFrame(frame); if (i) openPicker(i, from); },
      openMain: (file) => { setActive(0); openResume({ file }); },
      login: host.openAccountAuth
    };
  }

  const api = { create, parseSplit, splitUrl, sameUrl, normalizePrefs, normalizeSizes, evenSizes, moveDivider, clampPct, sideName, isPhoneDevice, lastReadLine, detectPane };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.MdwSplitView = api;
})(typeof window !== 'undefined' ? window : globalThis);
