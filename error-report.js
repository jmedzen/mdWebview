/* ================================================================
   mdWebview — 讀者端錯誤回報（error-report.js）

   在 <head> 最早載入（不 defer），之後任何腳本丟出的錯誤或沒接住的
   Promise 失敗，都送一份到 POST /api/client-error，後台「近期錯誤」看得到。

   - 同一頁同一種錯誤只送一次，一頁最多送 5 筆，不會灌爆伺服器。
   - 只送錯誤訊息、檔名行號、堆疊與頁面路徑；不送搜尋字、選取文字或帳號資料。
   - 圖片、字型等資源載入失敗、擴充套件、App 內建瀏覽器注入的腳本（iabjs://）
     與跨網域腳本（"Script error."）不送。
   - 離線時不送（送不出去，也多半是網路問題而不是程式錯誤）。

   也給 app.js 用：window.mdwReportError(err, info) 可以主動回報接住的錯誤。
   ================================================================ */
(function () {
  'use strict';
  if (typeof window === 'undefined' || window.mdwReportError) return;

  var MAX_PER_PAGE = 5;
  var sent = 0;
  var seen = {};
  var script = document.currentScript;
  var version = '';
  try { version = (new URL(script.src, location.href)).searchParams.get('v') || ''; } catch (_) { /* 舊瀏覽器 */ }

  function clip(s, n) {
    s = String(s == null ? '' : s);
    return s.length > n ? s.slice(0, n) : s;
  }

  function send(payload) {
    if (sent >= MAX_PER_PAGE) return;
    // 有程式沒載到、boot-guard.js 正要重新載入：這時的錯誤是連帶的，不送（救不回來時它會自己回報一筆）
    if (window.MdwBootGuard && window.MdwBootGuard.isBroken()) return;
    if (navigator.onLine === false) return;
    var key = payload.kind + '|' + payload.message + '|' + payload.source + ':' + payload.line;
    if (seen[key]) return;
    seen[key] = true;
    sent++;
    payload.page = location.pathname + location.search;
    payload.version = version;
    try {
      fetch('/api/client-error', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
        keepalive: true,
        credentials: 'same-origin'
      }).catch(function () { /* 回報失敗就算了，不能再丟錯 */ });
    } catch (_) { /* 同上 */ }
  }

  /**
   * Android App 內建瀏覽器注入的腳本（網址 iabjs://，例如 navigation_performance_logger_android 的
   * 「Java object is gone」）不是我們的程式，不送。看來源網址，或堆疊裡第一個有網址的那一行。
   */
  function isInjected(source, stack) {
    if (/^iabjs:/i.test(source || '')) return true;
    var lines = String(stack || '').split('\n');
    for (var i = 0; i < lines.length; i++) {
      if (/[a-z][\w+.-]*:\/\//i.test(lines[i])) return /(^|[\s(@])iabjs:\/\//i.test(lines[i]);
    }
    return false;
  }

  function fromError(err, kind, extra) {
    extra = extra || {};
    var message = err && err.message ? err.message : String(err == null ? '' : err);
    if (err && err.name && err.name !== 'Error' && message.indexOf(err.name) !== 0) message = err.name + ': ' + message;
    return {
      kind: kind,
      message: clip(message, 300),
      source: clip(extra.source || '', 300),
      line: extra.line || 0,
      col: extra.col || 0,
      stack: clip(err && err.stack ? err.stack : '', 1500)
    };
  }

  window.addEventListener('error', function (e) {
    // 資源載入失敗（img、script、link）的 error 事件 target 是元素，不是程式錯誤
    if (e.target && e.target !== window && e.target.nodeType === 1) return;
    var msg = e.message || '';
    if (!msg || msg === 'Script error.' || msg === 'Script error') return;
    if (/^(chrome|moz|safari|safari-web)-extension:/.test(e.filename || '')) return;
    if (/ResizeObserver loop/.test(msg)) return;
    if (isInjected(e.filename, e.error && e.error.stack)) return;
    send(fromError(e.error || { message: msg }, 'error', { source: e.filename, line: e.lineno, col: e.colno }));
  }, true);

  window.addEventListener('unhandledrejection', function (e) {
    var r = e.reason;
    // 使用者取消（AbortController）不是錯誤
    if (r && r.name === 'AbortError') return;
    if (isInjected('', r && r.stack)) return;
    send(fromError(r, 'rejection'));
  });

  /** 主動回報已經接住、但不該發生的錯誤。 */
  window.mdwReportError = function (err, info) {
    send(fromError(err, 'error', info));
  };
})();
