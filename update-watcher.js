/* ================================================================
   mdWebview — 新版本偵測（update-watcher.js）

   原 app.js §16.4：長時間開著的分頁、手機 PWA 回到前景時問 /api/version，
   有新版就提示或在閒置時重新載入；並請等待中的新版 Service Worker 接手。
   Service Worker 也在這裡註冊（registerServiceWorker）；註冊物件仍由 app.js 保管（_swRegistration），
   這裡用 setSwRegistration() 設定、getSwRegistration() 讀。
   拆檔規則見 ARCHITECTURE.md §0.1.1。需要的 app.js 工具由 app.js 第一次用到時
   以 create(host) 傳進來（host 列在下方 const {...} = host）。
   ================================================================ */
(function (root) {
  'use strict';

  function create(host) {
    const { getSwRegistration, setSwRegistration, layoutToastStack, state, topVisibleLine, ttsRt } = host;
    const $ = (id) => document.getElementById(id);
    const $$ = (sel, r) => (r || document).querySelectorAll(sel);

  //
  // 新頁面載入時，瀏覽器會重新向伺服器要 index.html，並依其中帶內容指紋的
  // ?v= 抓新的 JS／CSS（見 lib/asset-version.js），所以「重新整理」一定拿到新版。
  // 問題在「沒有重新整理」的人：手機 PWA、整天不關的閱讀分頁、從背景切回來的 App。
  // 他們手上的 app.js 是幾小時甚至幾天前的，新功能與修正對他們不存在。
  //
  // 作法：頁面載入當下的資源指紋由伺服器寫進 __APP_CONFIG__.assetVersion；
  // 分頁回到前景、網路恢復、從 bfcache 還原、以及每隔一陣子，就問 /api/version，
  // 指紋不同就顯示常駐橫幅，由使用者決定何時重新載入。不自動重新整理——
  // 讀到一半的經文被突然刷新，比用舊版更糟。

  /** 兩次檢查之間至少相隔多久（切換分頁很頻繁，不能每次都打 API）。 */
  const UPDATE_CHECK_MIN_GAP_MS = 60 * 1000;
  /** 回到前景時，若在背景待過這麼久，視為「重新打開 App」：有新版就直接重新載入（閒置時）。 */
  const UPDATE_AUTO_RELOAD_AFTER_HIDDEN_MS = 30 * 1000;
  /** 剛開啟的這段時間內發現新版，也直接重新載入（使用者還沒開始讀）。 */
  const UPDATE_AUTO_RELOAD_FRESH_MS = 8 * 1000;

  let _swUpdateLastAt = 0;
  let _hiddenAt = 0;
  let _resumedAt = Date.now();
  /** 發現新版但使用者正忙（朗讀中、正在輸入）：記下那一版，等 App 下次退到背景時再重新載入。 */
  let _reloadWhenHidden = false;
  let _reloading = false;

  /**
   * 請「已裝好、在等待」的新版 Service Worker 接手。等頁面載入完成、主執行緒閒下來才送，
   * 不在頁面載入中途換手（會卡住，見 sw.js install 的說明）。
   */
  function activateWaitingWorker(reg) {
    const send = () => {
      const w = reg && reg.waiting;
      if (!w) return;
      try { w.postMessage({ type: 'SKIP_WAITING' }); } catch (_) {}
    };
    const idle = () => {
      if (typeof window.requestIdleCallback === 'function') window.requestIdleCallback(send, { timeout: 3000 });
      else setTimeout(send, 500);
    };
    if (document.readyState === 'complete') setTimeout(idle, 300);
    else window.addEventListener('load', () => setTimeout(idle, 300), { once: true });
  }

  /** 叫瀏覽器去伺服器看 sw.js 有沒有變（iOS PWA 回到前景時不會自己檢查）。 */
  function checkServiceWorkerUpdate(force = false) {
    const reg = getSwRegistration();
    if (!reg || typeof reg.update !== 'function') return;
    const now = Date.now();
    if (!force && now - _swUpdateLastAt < UPDATE_CHECK_MIN_GAP_MS) return;
    _swUpdateLastAt = now;
    safeSwUpdate(reg);
  }

  /**
   * reg.update() 會回傳 Promise；註冊已被移除或還沒就緒時會 reject
   * （Safari：「Cannot update a null/nonexistent service worker registration」）。
   * 檢查新版只是順手做的事，失敗就算了，不能變成未處理的 rejection 被當錯誤回報。
   */
  function safeSwUpdate(reg) {
    if (!reg || typeof reg.update !== 'function') return;
    try { const p = reg.update(); if (p && typeof p.catch === 'function') p.catch(() => {}); } catch (_) {}
  }

  /**
   * 註冊 Service Worker（原 app.js initPwaServiceWorker 裡的 registerSw）。
   *
   * `init()` 由 DOMContentLoaded 觸發，且在抵達這裡之前已有多個 await
   * （checkAdminStatus、loadTree、可能還有 openFile）。在 localhost 或
   * 快取命中的情況下，這些 await 會讓 window 的 `load` 事件在監聽器掛上
   * 之前就發生，於是 `addEventListener('load', …)` 永遠不會被呼叫——
   * Service Worker 從未註冊，離線閱讀形同無效（實測：load 於 2468ms 觸發，
   * 監聽器 2575ms 才掛上）。因此若文件已載入完成就直接註冊，否則才等 load。
   */
  function registerServiceWorker() {
    if (!('serviceWorker' in navigator)) return;
    const registerSw = () => {
      // updateViaCache:'none'：檢查新版時 sw.js 一律問伺服器，不讓 HTTP 快取擋住（iOS 尤其需要）。
      navigator.serviceWorker.register('/sw.js', { updateViaCache: 'none' })
        .then(reg => {
          setSwRegistration(reg);
          safeSwUpdate(reg);
          // 上次已裝好、還在等待的新版：這頁載完就請它接手
          if (reg.waiting && navigator.serviceWorker.controller) activateWaitingWorker(reg);
          reg.addEventListener('updatefound', () => {
            const newWorker = reg.installing;
            if (newWorker) {
              newWorker.addEventListener('statechange', () => {
                if (newWorker.state === 'installed' && navigator.serviceWorker.controller) {
                  // 不在這裡立刻 SKIP_WAITING：頁面可能還在載入，此時換手會卡住（見 sw.js install）。
                  activateWaitingWorker(reg);
                  // 新 SW 裝好不代表這頁是舊的（重新整理後頁面本來就是新的，只是舊 SW 還在控制），
                  // 所以改問伺服器，與「此頁載入時的指紋」比對後才決定。
                  checkForNewVersion(true);
                }
              });
            }
          });
        })
        .catch(err => {
          console.warn('[PWA] Service Worker registration failed:', err);
        });
    };
    if (document.readyState === 'complete') registerSw();
    else window.addEventListener('load', registerSw, { once: true });
  }

  /**
   * 現在重新載入會不會打斷使用者：朗讀中（含背景播放）、正在輸入（搜尋框、筆記）、正在選字。
   * 讀經本身不算——重新載入會回到同一篇同一行（見 reloadForNewVersion）。
   */
  function updateReloadWouldInterrupt() {
    try { if (typeof ttsRt !== 'undefined' && ttsRt && ttsRt.active && !ttsRt.ended) return true; } catch (_) {}
    const el = document.activeElement;
    if (el && (el.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(el.tagName || ''))) return true;
    try {
      const sel = window.getSelection && window.getSelection();
      if (sel && !sel.isCollapsed && String(sel).trim()) return true;
    } catch (_) {}
    return false;
  }
  /** 分頁一直停在前景時的輪詢間隔。 */
  const UPDATE_CHECK_INTERVAL_MS = 15 * 60 * 1000;

  let _updateLastCheckAt = 0;
  let _updateBanner = null;
  /** 使用者按「稍後」時記下的伺服器指紋；同一版不再煩他，更新一版才再提示。 */
  let _updateDismissedFor = null;

  /** 此頁面載入時伺服器給的資源指紋（舊伺服器沒有則為空字串，整個功能停用）。 */
  function loadedAssetVersion() {
    const cfg = window.__APP_CONFIG__ || {};
    return cfg.assetVersion ? String(cfg.assetVersion) : '';
  }

  /** 重新載入後要回到的網址：正在讀的經文帶上目前畫面最上面那一行，回來時停在同一處。 */
  function reloadTargetUrl() {
    try {
      const u = new URL(window.location.href);
      const file = u.searchParams.get('file');
      const content = $('content');
      if (file && content && state.currentFile && typeof topVisibleLine === 'function') {
        const line = topVisibleLine(content);
        if (line && line > 1) u.searchParams.set('line', String(line));
      }
      return u.toString();
    } catch (_) {
      return window.location.href;
    }
  }

  async function reloadForNewVersion() {
    if (_reloading) return;
    _reloading = true;
    // 導覽請求由 sw.js 走 network-first、index.html 為 no-cache，
    // 重新載入會拿到新的 HTML 與新的 ?v= 資源網址。
    // 若新版 SW 已裝好在等待，先請它接手（最多等 2 秒），離線時才會用到新版的快取。
    try {
      const reg = getSwRegistration();
      if (reg && reg.waiting && navigator.serviceWorker && navigator.serviceWorker.controller) {
        await new Promise(resolve => {
          const t = setTimeout(resolve, 2000);
          navigator.serviceWorker.addEventListener('controllerchange', () => { clearTimeout(t); resolve(); }, { once: true });
          try { reg.waiting.postMessage({ type: 'SKIP_WAITING' }); } catch (_) { clearTimeout(t); resolve(); }
        });
      }
    } catch (_) {}
    const target = reloadTargetUrl();
    if (target === window.location.href) window.location.reload();
    else window.location.replace(target);
  }

  /**
   * 發現伺服器上有新版時怎麼做：
   *   - App 剛從背景回來（或剛打開）、使用者沒在朗讀或輸入 → 直接重新載入，停在同一行；
   *   - 使用者正在讀、正在朗讀或輸入 → 顯示橫幅讓他決定，並在 App 下次退到背景時自動重新載入。
   * @param {string} serverVersion
   * @param {boolean} resumed 這次檢查是不是「回到前景／剛開啟」觸發的
   */
  function handleNewVersion(serverVersion, resumed) {
    // 防重新載入迴圈：同一個新版只自動重新載入一次。若載入後仍不是新版（中間有快取擋著、斷線退回舊殼），
    // 就改成顯示橫幅，不再自己一直刷新。
    let tried = '';
    try { tried = sessionStorage.getItem('mdWebview-auto-reload-for') || ''; } catch (_) {}
    if (resumed && tried !== serverVersion && !updateReloadWouldInterrupt()) {
      try { sessionStorage.setItem('mdWebview-auto-reload-for', serverVersion); } catch (_) {}
      reloadForNewVersion();
      return;
    }
    _reloadWhenHidden = tried !== serverVersion ? serverVersion : false;
    announceNewVersion(serverVersion);
  }

  function dismissUpdateBanner() {
    if (_updateBanner && _updateBanner.parentNode) _updateBanner.parentNode.removeChild(_updateBanner);
    _updateBanner = null;
  }

  /**
   * 顯示「有新版本」橫幅。可重複呼叫：已在畫面上就不會疊第二個。
   * @param {string} serverVersion 伺服器目前的資源指紋（用來記住使用者按過「稍後」的是哪一版）
   */
  function announceNewVersion(serverVersion) {
    if (_updateBanner) return;
    if (_updateDismissedFor !== null && _updateDismissedFor === serverVersion) return;

    // 樣式與一般 toast 同一套（§30），放在 toast 堆疊最下面的 #toastActions：
    // 位置固定、不被短暫的 toast 擠動，也跟著堆疊避開朗讀列、前後科與鍵盤。
    // 手機上文字一行、按鈕自成一行靠右（44px 觸控高度），不再擠成一字一行。
    const bar = document.createElement('div');
    bar.className = 'update-banner';
    bar.setAttribute('role', 'status');

    const text = document.createElement('span');
    text.className = 'update-banner-text';
    text.textContent = '🎉 有新版本，重新載入即可使用最新功能';

    const actions = document.createElement('span');
    actions.className = 'update-banner-actions';

    const later = document.createElement('button');
    later.type = 'button';
    later.className = 'update-banner-btn update-banner-later';
    later.textContent = '稍後';
    later.addEventListener('click', () => {
      _updateDismissedFor = serverVersion;
      dismissUpdateBanner();
    });

    const reload = document.createElement('button');
    reload.type = 'button';
    reload.className = 'update-banner-btn update-banner-reload';
    reload.textContent = '重新載入';
    reload.addEventListener('click', reloadForNewVersion);

    actions.append(later, reload);
    bar.append(text, actions);
    const host = (typeof document.getElementById === 'function' && document.getElementById('toastActions')) || document.body;
    host.appendChild(bar);
    _updateBanner = bar;
    if (typeof layoutToastStack === 'function') layoutToastStack();
  }

  /**
   * 問伺服器目前的資源指紋，與此頁載入時的比對；不同就顯示橫幅。
   * 離線、伺服器較舊（沒有 /api/version）或任何錯誤都靜默略過——這只是提示，不能影響閱讀。
   *
   * @param {boolean} [force=false] 略過最短間隔（網路剛恢復時）
   * @returns {Promise<boolean>} 是否發現新版本
   */
  async function checkForNewVersion(force = false, resumed = false) {
    const loaded = loadedAssetVersion();
    if (!loaded) return false;
    // 剛開啟的幾秒內（例如新版 SW 剛裝好時觸發的檢查）也算「還沒開始讀」
    if (Date.now() - _resumedAt < UPDATE_AUTO_RELOAD_FRESH_MS) resumed = true;
    if (typeof navigator !== 'undefined' && navigator.onLine === false) return false;
    const now = Date.now();
    if (!force && now - _updateLastCheckAt < UPDATE_CHECK_MIN_GAP_MS) return false;
    _updateLastCheckAt = now;
    try {
      const res = await fetch('/api/version', { cache: 'no-store', credentials: 'same-origin' });
      if (!res.ok) return false;
      const data = await res.json();
      if (data && typeof data.assetVersion === 'string' && data.assetVersion && data.assetVersion !== loaded) {
        handleNewVersion(data.assetVersion, resumed);
        return true;
      }
    } catch (_) { /* 離線或暫時性錯誤：下次再問 */ }
    return false;
  }

  function initUpdateWatcher() {
    if (!loadedAssetVersion()) return;
    // 手機／iPad 的 PWA 很少真的被關掉：按 Home 鍵只是退到背景，再點圖示是「回到前景」，
    // 不會重新載入頁面，瀏覽器也不會去檢查 sw.js。所以回到前景時自己問：
    // 在背景待過一陣子（視同重新打開 App）就強制檢查，有新版且沒在朗讀／輸入就直接重新載入。
    document.addEventListener('visibilitychange', () => {
      if (document.visibilityState === 'hidden') {
        _hiddenAt = Date.now();
        // 先前發現新版但使用者正忙：趁退到背景時換新，回來就是新版（朗讀中不換，背景播放要繼續）
        if (_reloadWhenHidden && !updateReloadWouldInterrupt()) {
          try { sessionStorage.setItem('mdWebview-auto-reload-for', _reloadWhenHidden); } catch (_) {}
          reloadForNewVersion();
        }
        return;
      }
      const away = _hiddenAt ? Date.now() - _hiddenAt : 0;
      const resumed = away >= UPDATE_AUTO_RELOAD_AFTER_HIDDEN_MS;
      if (resumed) _resumedAt = Date.now();
      checkServiceWorkerUpdate(resumed);
      checkForNewVersion(resumed, resumed);
    });
    window.addEventListener('online', () => { checkServiceWorkerUpdate(true); checkForNewVersion(true); });
    // 從上一頁／背景還原（bfcache）時頁面不會重新載入，程式碼還是舊的。
    window.addEventListener('pageshow', (e) => {
      if (e && e.persisted) { _resumedAt = Date.now(); checkServiceWorkerUpdate(true); checkForNewVersion(true, true); }
    });
    setInterval(() => {
      if (document.visibilityState === 'visible') { checkServiceWorkerUpdate(false); checkForNewVersion(false); }
    }, UPDATE_CHECK_INTERVAL_MS);
  }

    return { activateWaitingWorker, checkForNewVersion, initUpdateWatcher, registerServiceWorker, safeSwUpdate };
  }

  const api = { create };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.MdwUpdateWatcher = api;
})(typeof window !== 'undefined' ? window : globalThis);
