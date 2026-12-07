/* ================================================================
   mdWebview — 通知訊息 toast（toast.js）

   原 app.js §16，2026-12 原封不動搬出（拆檔規則見 ARCHITECTURE.md §0.1.1）。
   不依賴 app.js 的任何東西，載入就掛到 window.MdwToast：
     showToast(msg, type, duration, opts)  顯示一則通知，回傳 { el, dismiss }
     layoutToastStack()                    量底部障礙物，把整疊 toast 抬上去
     TOAST_ACTION_MIN_MS                   帶按鈕的 toast 最短停留時間
   app.js 保留同名的轉接函式，呼叫端不用改。
   ================================================================ */
(function () {
  'use strict';
  if (typeof window === 'undefined') return;
  const $ = (id) => document.getElementById(id);

  // Stacked, queue-aware toasts. `type` picks a border color and, when the
  // message doesn't already carry an emoji, a matching icon. `type: 'loading'`
  // (or duration 0/Infinity) yields a persistent toast; dismiss it via the
  // returned handle's .dismiss(). Rapid successive events stack instead of
  // clobbering each other.
  //
  // 位置（§30）：#toastStack 固定在畫面底部，手機滿寬（左右留 12px 與安全區），
  // 桌機置中；layoutToastStack() 量出底部會擋住的東西（朗讀列、前後科膠囊、
  // 後台儲存列、iOS 螢幕鍵盤），把整疊 toast 抬到它們上面。
  // 堆疊規則：一般 toast 最多 3 則，新的在下；需要按的提示（新版本）放在
  // #toastActions、永遠在最下面且位置不動，不會被一般 toast 擠走或淘汰。

  /** 會擋住底部 toast 的固定元件；只算真的看得到、而且在畫面下半部的。 */
  const TOAST_OBSTACLES = '.tts-bar, #kepanNav, #entryNav, .admin-savebar';
  let _toastStackWatching = false;

  function layoutToastStack() {
    const stack = document.getElementById('toastStack');
    if (!stack) return;
    const vh = window.innerHeight || document.documentElement.clientHeight || 0;
    if (!vh) return;
    let floor = vh;
    // iOS 鍵盤：版面高度不變、只有 visualViewport 變矮，fixed 的 bottom 會落在鍵盤後面。
    const vv = window.visualViewport;
    if (vv && vv.height < vh - 80) floor = Math.min(floor, vv.offsetTop + vv.height);
    document.querySelectorAll(TOAST_OBSTACLES).forEach(el => {
      const r = el.getBoundingClientRect();
      if (!r.width || !r.height || r.top < vh * 0.5 || r.top >= floor) return;
      const cs = getComputedStyle(el);
      if (cs.display === 'none' || cs.visibility === 'hidden') return;
      floor = Math.min(floor, r.top);
    });
    stack.style.setProperty('--toast-lift', `${Math.max(0, Math.round(vh - floor))}px`);
    if (!_toastStackWatching) {
      _toastStackWatching = true;
      const relayout = () => { if (stack.childElementCount && (stack.textContent || '').trim()) layoutToastStack(); };
      window.addEventListener('resize', relayout);
      if (vv) { vv.addEventListener('resize', relayout); vv.addEventListener('scroll', relayout); }
      // 朗讀列打開／收起、科判膠囊出現時 body 的 class 會變。
      try { new MutationObserver(relayout).observe(document.body, { attributes: true, attributeFilter: ['class'] }); } catch (_) {}
    }
  }

  const TOAST_ICONS = { info: 'ℹ️', success: '✅', warning: '⚠️', error: '❌', loading: '⏳' };
  /** 呼叫端偶爾寫成 warn／ok；統一成正式型別，邊框顏色才對得上。 */
  const TOAST_TYPE_ALIASES = { warn: 'warning', ok: 'success', danger: 'error', fail: 'error' };
  const TOAST_MAX_VISIBLE = 3;
  const TOAST_HIDE_MS = 300; // keep in sync with .toast-notification transition
  // Error messages interpolate `${err.message}` (sometimes 38+ CJK chars), so the
  // 2200 ms default is too short to actually read one. 4000 ms is the floor,
  // not an override: callers passing a longer duration keep it.
  const TOAST_ERROR_MIN_MS = 4000;
  /** 帶按鈕（例如「復原」）的 toast 至少停 6 秒，來得及看完再按。 */
  const TOAST_ACTION_MIN_MS = 6000;
  // Emoji + the check/cross dingbats (✓ ✔ ✕ ✖ ✗ ✘) callers already prepend.
  const TOAST_HAS_ICON_RE = /^(?:\p{Extended_Pictographic}|[✓-✘])/u;

  function dismissToast(el, immediate = false) {
    if (!el || !el.parentNode) return;
    if (el._toastTimer) { clearTimeout(el._toastTimer); el._toastTimer = null; }
    el.classList.remove('show');
    if (immediate) { el.remove(); return; }
    el.classList.add('hide');
    setTimeout(() => el.remove(), TOAST_HIDE_MS);
  }

  /**
   * 顯示一個堆疊式 Toast 通知。
   * type 決定邊框顏色，若訊息未含 emoji 則自動在前方插入對應圖示。
   * duration 為 0 或 Infinity 時為持久型 Toast（需手動呼叫 dismiss()）。
   * error 型別擁有 4000ms 的最短顯示時間（僅墊高，不縮短呼叫端指定的較長值）。
   * 相同 type + 文字且仍在畫面上的 Toast 不會重複堆疊，只會重置其計時器。
   * type === 'error' 的節點帶 role="alert" 以讓螢幕閱讀器即時朗讀（容器本身
   * 為 role="status" aria-live="polite"）。
   * opts.action = { label, onClick }：附一顆按鈕（例如「復原」），按了執行並收起；
   * 這種 toast 可以點（其他 toast 不擋點擊），至少停 6 秒。
   *
   * @param {string}  msg             - 通知文字
   * @param {'info'|'success'|'warning'|'error'|'loading'} [type='info'] - 類型
   * @param {number}  [duration=2200] - 顯示毫秒數（0 = 持久）
   * @param {{ action?: { label: string, onClick: Function } }} [opts]
   * @returns {{ el: HTMLElement, dismiss: Function }} - 可手動關閉的 handle
   */
  function showToast(msg, type = 'info', duration = 2200, opts) {
    const container = $('toastContainer');
    if (!container) return { dismiss() {} };
    type = TOAST_TYPE_ALIASES[type] || type;
    if (!TOAST_ICONS[type]) type = 'info';
    const action = opts && opts.action && opts.action.label ? opts.action : null;

    const icon = TOAST_ICONS[type];
    const text = TOAST_HAS_ICON_RE.test(String(msg).trim())
      ? msg : `${icon} ${msg}`;

    // Error toasts interpolate server messages and are the highest-value ones to
    // read, so enforce a floor without touching other types' duration semantics.
    if (type === 'error' && duration !== 0 && duration !== Infinity) {
      duration = Math.max(duration, TOAST_ERROR_MIN_MS);
    }
    if (action && duration !== 0 && duration !== Infinity) {
      duration = Math.max(duration, TOAST_ACTION_MIN_MS);
    }

    if (typeof layoutToastStack === 'function') layoutToastStack();

    // Message-level dedup: a mounted window can reject several chunks at once and
    // emit the same failure N times. Reuse the live node (same type + resolved
    // text) instead of stacking duplicates, refreshing its timer.
    const existing = action ? null : Array.from(container.querySelectorAll('.toast-notification'))
      .find(n => !n.classList.contains('hide') && n._toastType === type && n._toastText === text && !n._toastAction);
    if (existing) {
      if (existing._toastTimer) { clearTimeout(existing._toastTimer); existing._toastTimer = null; }
      const persistentExisting = type === 'loading' || duration === 0 || duration === Infinity;
      if (!persistentExisting) {
        existing._toastTimer = setTimeout(() => dismissToast(existing), duration);
      }
      return { el: existing, dismiss() { dismissToast(existing); } };
    }

    const el = document.createElement('div');
    // Every type carries its own class (including info) so the CSS rules are the
    // single source of truth for the border colour rather than the base default.
    el.className = 'toast-notification toast-' + type;
    if (action) {
      el.classList.add('toast-has-action');
      el._toastAction = true;
      const span = document.createElement('span');
      span.className = 'toast-text';
      span.textContent = text;
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'toast-action-btn';
      btn.textContent = action.label;
      btn.addEventListener('click', () => {
        dismissToast(el);
        try { action.onClick(); } catch (err) { console.error('[Toast] action failed:', err); }
      });
      el.appendChild(span);
      el.appendChild(btn);
    } else {
      el.textContent = text;
    }
    el._toastType = type;
    el._toastText = text;
    // The container is role="status" (polite); errors must interrupt, so mark the
    // individual node as an assertive alert.
    if (type === 'error') el.setAttribute('role', 'alert');
    container.appendChild(el);

    // Stack cap: evict oldest toasts past the limit so a burst never fills the screen.
    const active = Array.from(container.querySelectorAll('.toast-notification'));
    for (let i = 0; i < active.length - TOAST_MAX_VISIBLE; i++) {
      dismissToast(active[i], true);
    }

    requestAnimationFrame(() => el.classList.add('show'));

    const persistent = type === 'loading' || duration === 0 || duration === Infinity;
    if (!persistent) {
      el._toastTimer = setTimeout(() => dismissToast(el), duration);
    }

    return { el, dismiss() { dismissToast(el); } };
  }

  window.MdwToast = { showToast, layoutToastStack, dismissToast, TOAST_ACTION_MIN_MS };
})();
