/* ================================================================
   mdWebview — 互動網頁（html-page.js）

   經文資料夾裡檔名結尾是 .page.html 的檔案，原樣打開：版面、樣式、按鈕都照頁面自己的。
   頁面放在隔離的內嵌頁（sandbox，沒有 allow-same-origin），碰不到網站的登入、書籤與後台；
   伺服器那一邊的標頭與放進頁面的小幫手在 lib/html-page.js、lib/html-page-bridge.js，說明見 ARCHITECTURE.md §29。
   這裡負責：建立內嵌頁、把深淺色與字級交給頁面、代存讀者在頁面裡的選擇、
   頁面裡的站內連結、讀到幾成。劃線與筆記在 page-marks.js。頁面傳來的訊息一律當成不可信的資料檢查。
   內部測試文章（internal:）的頁面走要登入的那一組 API，檔名與選擇都不存進這台裝置，只在這個分頁裡記著。
   拆檔規則見 ARCHITECTURE.md §0.1.1。需要的 app.js 工具由 app.js 以 create(host) 傳進來。
   ================================================================ */
(function (root) {
  'use strict';

  const PAGE_RE = /\.page\.html$/i;
  const SANDBOX = 'allow-scripts allow-forms allow-popups allow-popups-to-escape-sandbox'; // 和 lib/html-page.js 的 CSP 同一份
  const STORE_KEY = 'mdWebview-html-pages';  // { "<路徑>": { s: {頁面存的值}, at: 讀到哪裡 0–1, t: 時間 } }，只存這台裝置
  const STORE_MAX = 64 * 1024;               // 一頁最多代存多少字元
  const STORE_PAGES = 30;                    // 最多記幾頁，超過就丟最久沒開的
  const DARK_THEMES = ['obsidian-dark', 'solarized', 'gruvbox']; // 和 style.css 的 color-scheme: dark 一致
  const LOAD_WAIT_MS = 10000;

  const isPage = (p) => PAGE_RE.test(String(p || '')) && !String(p).startsWith('dict:');

  /** 頁面要存的資料：只收「字串 → 字串」，總長不超過上限；不合格回 null。 */
  function cleanStore(data) {
    if (!data || typeof data !== 'object' || Array.isArray(data)) return null;
    const out = {};
    let size = 0;
    for (const k of Object.keys(data)) {
      if (typeof data[k] !== 'string' || k === '__proto__') return null;
      size += k.length + data[k].length;
      if (size > STORE_MAX) return null;
      out[k] = data[k];
    }
    return out;
  }

  const clamp01 = (n) => (typeof n === 'number' && Number.isFinite(n) ? Math.min(1, Math.max(0, n)) : null);

  /** 全部頁面的紀錄裡改一筆；超過頁數上限時丟掉最久沒開的。回傳新的物件。 */
  function putRecord(all, path, change, now) {
    const src = all && typeof all === 'object' && !Array.isArray(all) ? all : {};
    const next = Object.assign({}, src, { [path]: Object.assign({}, src[path], change, { t: now }) });
    const keys = Object.keys(next);
    if (keys.length > STORE_PAGES) {
      keys.sort((a, b) => (next[b].t || 0) - (next[a].t || 0));
      for (const k of keys.slice(STORE_PAGES)) delete next[k];
    }
    return next;
  }

  function create(host) {
    const { $, state, addRecentFile, endContentLoading, httpError, inner, isPane, marks, onProgress, onTouched, openFile, openFolderView, releaseDocument,
      saveLastRead, showFileLoadError, showToast, updateActiveFileUI, rememberDocTitle, updateRecentProgress } = host;

    const rt = { path: '', frame: null, at: null, timer: 0, saveTimer: 0 };
    let here = {}; // 內部測試文章的頁面紀錄：只留在記憶體

    // ── 代存：讀者在頁面裡的選擇、讀到哪裡 ────────────────────
    function loadAll() {
      try { return JSON.parse(root.localStorage.getItem(STORE_KEY) || '{}') || {}; } catch (_) { return {}; }
    }
    function record(path) {
      const r = (inner.is(path) ? here : loadAll())[path];
      return r && typeof r === 'object' ? r : {};
    }
    function save(path, change) {
      if (inner.is(path)) { here = putRecord(here, path, change, Date.now()); return; }
      try { root.localStorage.setItem(STORE_KEY, JSON.stringify(putRecord(loadAll(), path, change, Date.now()))); } catch (_) { /* 無痕模式或空間滿了：這次照用，只是記不住 */ }
    }

    // ── 主題、深淺色、字級：頁面有和網站同名的主題就套那一個（lib/html-page-theme.js），沒有就只給深淺色 ──────────────────────────────────────────
    function look() {
      const zoom = Math.round(((state.fontSize || 16) / (state.defaultFontSize || 16)) * 100) / 100;
      return { theme: DARK_THEMES.includes(state.currentTheme) ? 'dark' : 'light', name: String(state.currentTheme || ''), zoom };
    }
    /** 換主題、換字級時通知開著的頁面。 */
    function pushLook() {
      if (rt.frame && rt.frame.contentWindow) rt.frame.contentWindow.postMessage(Object.assign({ mdview: 1, type: 'look' }, look()), '*');
      marks.paint(); // 劃線的顏色跟著主題
    }

    // ── 頁面傳來的訊息 ────────────────────────────────────────
    function onMessage(e) {
      const m = e.data;
      if (!rt.frame || !m || m.mdview !== 1 || e.source !== rt.frame.contentWindow) return;
      if (m.type === 'ready') { loaded(); marks.onMessage(m); }
      else if (m.type === 'store') { const s = cleanStore(m.data); if (s) save(rt.path, { s }); }
      else if (m.type === 'scroll') onScroll(clamp01(m.at));
      else if (m.type === 'press') onPress();
      else if (m.type === 'open') openLink(m);
      else marks.onMessage(m); // 劃線與筆記：page-marks.js
    }

    function onScroll(at) {
      if (at === null) return;
      rt.at = at;
      onProgress();
      clearTimeout(rt.saveTimer);
      const path = rt.path;
      rt.saveTimer = setTimeout(() => {
        if (rt.path !== path || !state.autoReadProgress) return;
        save(path, { at: Math.round(at * 10000) / 10000 });
        if (inner.is(path)) return;
        saveLastRead(path);
        updateRecentProgress(path, Math.round(at * 100), null);
      }, 250);
    }

    /** 在頁面裡按一下，外面收不到：代發一次，開著的選單才會收起來，對讀也知道正在用哪一邊。 */
    function onPress() {
      const view = $('htmlPageView');
      if (!view) return;
      for (const type of ['pointerdown', 'mousedown', 'click']) view.dispatchEvent(new root.MouseEvent(type, { bubbles: true }));
      onTouched();
    }

    /** 頁面裡的站內連結：只開目錄裡真的有的檔案。 */
    function openLink(m) {
      const own = inner.is(rt.path) && typeof m.file === 'string' && inner.find(m.file.slice(0, 1000)); // 內部文章之間的連結
      if (own) { openFile(own); return; }
      if (typeof m.dir === 'string' && m.dir) { openFolderView(m.dir.slice(0, 1000)); return; }
      const raw = typeof m.file === 'string' ? m.file.slice(0, 1000) : '';
      const has = (p) => state.treeFileSet && state.treeFileSet.has(p);
      const file = [raw, raw.normalize('NFC'), raw + '.md', raw.normalize('NFC') + '.md'].find(has);
      if (!file) { showToast('找不到這個連結指的經文，可能已改名或移除', 'error'); return; }
      openFile(file, Number.isInteger(m.line) && m.line > 0 ? m.line : undefined);
    }

    // ── 打開、關閉 ────────────────────────────────────────────
    function loaded() {
      if (!rt.timer) return;
      clearTimeout(rt.timer);
      rt.timer = 0;
      endContentLoading();
    }

    /**
     * 打開一頁。openFile() 已經換好網址、標題列與載入畫面，這裡接手內容。
     * @param {() => boolean} isCurrent 這段時間裡使用者有沒有又開別的
     */
    async function open(filePath, { signal, isCurrent }) {
      if (rt.path === filePath && rt.frame) { updateActiveFileUI(filePath, { title: rt.frame.title }); endContentLoading(); return; } // 已經開著：留在原位，不重新載入
      try {
        const res = await fetch(`${inner.api('html-page/info', filePath)}?path=${encodeURIComponent(filePath)}`, { signal });
        if (!isCurrent()) return;
        if (!res.ok) throw await httpError(res, '找不到這一頁');
        const info = await res.json();
        if (!isCurrent()) return;
        show(filePath, info);
      } catch (err) {
        if ((err && (err.name === 'AbortError' || err.code === 20)) || !isCurrent()) return;
        close();
        releaseDocument();
        endContentLoading();
        showFileLoadError(filePath, err);
      }
    }

    function show(filePath, info) {
      const view = $('htmlPageView');
      if (!view) return;
      close();
      releaseDocument('這一頁是互動網頁，沒有大綱');
      const title = String((info && info.title) || '') || filePath.split('/').pop().replace(PAGE_RE, '');
      const saved = record(filePath);
      const at = marks.hasTarget(filePath) ? 0 : clamp01(saved.at) || 0; // 從書籤點某一處劃線進來：不先回到上次的位置
      const frame = document.createElement('iframe');
      frame.className = 'html-page-frame';
      frame.title = title;
      frame.setAttribute('sandbox', SANDBOX);
      frame.setAttribute('allow', 'clipboard-write');
      // 頁面一開始就要知道深淺色與上次的選擇，才不會先閃一下別的樣子：放在 name 裡，載入前就讀得到
      frame.name = JSON.stringify({ mdview: Object.assign({ path: inner.strip(filePath), store: cleanStore(saved.s) || {}, at, themes: (info && info.themes) || {} }, look()) });
      frame.src = `${inner.api('html-page', filePath)}?path=${encodeURIComponent(filePath)}`;
      Object.assign(rt, { path: filePath, frame, at });
      frame.addEventListener('load', loaded);
      rt.timer = setTimeout(loaded, LOAD_WAIT_MS);
      view.replaceChildren(...(inner.is(filePath) ? [inner.bar(filePath)] : []), frame);
      view.hidden = false;
      marks.attach(frame, filePath);
      document.body.classList.add('html-page-open');
      updateActiveFileUI(filePath, { title });
      if (inner.is(filePath)) inner.shown(filePath);
      else { addRecentFile(filePath); rememberDocTitle(filePath, title); }
      document.title = `${title} — ${state.siteName}`;
      if (!isPane()) save(filePath, {}); // 記下最近開過，滿了才知道丟哪一頁
    }

    function close() {
      const view = $('htmlPageView');
      clearTimeout(rt.timer);
      clearTimeout(rt.saveTimer);
      Object.assign(rt, { path: '', frame: null, at: null, timer: 0, saveTimer: 0 });
      marks.attach(null);
      if (view && !view.hidden) { view.hidden = true; view.replaceChildren(); }
      document.body.classList.remove('html-page-open');
    }

    /** 讀到幾成（0–100）；沒開著互動網頁時回 null。 */
    const pct = () => (rt.frame && rt.at !== null ? Math.round(rt.at * 100) : null);

    root.addEventListener('message', onMessage);

    return { open, close, pct, pushLook, forgetInner: () => { here = {}; }, isOpen: () => !!rt.frame };
  }

  const api = { create, isPage, cleanStore, putRecord, clamp01, SANDBOX, STORE_KEY, STORE_MAX, STORE_PAGES, DARK_THEMES };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.MdwHtmlPage = api;
})(typeof window !== 'undefined' ? window : globalThis);
