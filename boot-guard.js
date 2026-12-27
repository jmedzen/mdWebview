/* ================================================================
   mdWebview — 開機檢查（boot-guard.js，2026-12-27）

   網站由五十多支程式組成，下載時網路斷一下、或剛好碰到網站更新重啟，就可能：
   - 其中一支沒載到：app.js init() 跑到一半用到它就出錯，整頁按鈕都沒反應
     （後台回報：window.MdwAbide 是 undefined，reading 'create'）。
   - app.js 沒載到，舊的 Service Worker 拿好幾版以前的 app.js 充數，和新的 index.html 對不上
     （後台回報：v3.10 的 app.js 找不到 #adminSettingsBtn，reading 'addEventListener'）。

   作法：在 <head> 同步執行，比 app.js 早掛 DOMContentLoaded。開機前發現上面兩種情形，就先不讓
   app.js 開機，等網站連得上再重新載入（同一分頁最多 MAX_RELOADS 次）。重新載入也沒用、連不上或離線時，
   照常開機（少的可能是不要緊的程式），並在畫面下方提示讀者重新載入。
   不刪任何快取：離線音檔、離線經文都不受影響。
   ================================================================ */
(function (root) {
  'use strict';

  const MAX_RELOADS = 2;
  const DELAYS_MS = [800, 2500];
  const PING_TIMEOUT_MS = 8000;

  const baseName = (src) => String(src || '').split(/[?#]/)[0].split('/').pop();

  /**
   * 開機前該怎麼做。
   * @param {{failed: string[], appLoaded: boolean, appSyntaxError: boolean, online: boolean, tries: number}} s
   * @returns {'ok'|'reload'|'giveup'}
   */
  function decide(s) {
    // app.js 檔頭會設 window.__mdwAppLoaded；沒設又不是語法錯誤（太舊的瀏覽器），就是拿到舊版 app.js
    const stale = !s.appLoaded && !s.appSyntaxError;
    if (!s.failed.length && !stale) return 'ok';
    return s.online && s.tries < MAX_RELOADS ? 'reload' : 'giveup';
  }

  function create(win) {
    const doc = win.document;
    // 對讀的內嵌頁與主頁共用 sessionStorage，次數分開記
    const KEY = 'mdWebview-boot-reloads' + (win.parent === win ? '' : '-pane');
    const failed = [];
    let appSyntaxError = false;
    let recovering = false;
    let settled = false; // 已決定照常開機

    function getTries() { try { return parseInt(win.sessionStorage.getItem(KEY), 10) || 0; } catch (_) { return MAX_RELOADS; } }
    /** 記不住次數就不能自動重新載入，免得一直刷新。 */
    function setTries(n) {
      try {
        if (n) win.sessionStorage.setItem(KEY, String(n)); else win.sessionStorage.removeItem(KEY);
        return true;
      } catch (_) { return false; }
    }

    function onError(e) {
      if (settled) return;
      const t = e.target;
      // 只管開機一定要有的 defer 腳本；延後載入與 async 的自己處理
      if (t && t.tagName === 'SCRIPT') { if (t.defer) failed.push(baseName(t.src)); return; }
      if (baseName(e.filename) === 'app.js' && /SyntaxError/.test(e.message || '')) appSyntaxError = true;
    }

    function notice() {
      const host = doc.getElementById('toastActions') || doc.body;
      if (!host) return;
      const bar = doc.createElement('div');
      bar.className = 'update-banner';
      bar.id = 'bootGuardNotice';
      bar.setAttribute('role', 'status');
      const text = doc.createElement('span');
      text.className = 'update-banner-text';
      text.textContent = '網站沒有完整載入，部分功能可能無法使用';
      const actions = doc.createElement('span');
      actions.className = 'update-banner-actions';
      const button = (cls, label, fn) => {
        const b = doc.createElement('button');
        b.type = 'button';
        b.className = 'update-banner-btn ' + cls;
        b.textContent = label;
        b.addEventListener('click', fn);
        actions.append(b);
      };
      button('update-banner-later', '關閉', () => bar.remove());
      button('update-banner-reload', '重新載入', () => win.location.reload());
      bar.append(text, actions);
      host.appendChild(bar);
    }

    function giveUp() {
      settled = true;
      recovering = false;
      notice();
      if (win.mdwReportError) {
        win.mdwReportError(new Error(failed.length ? '程式載入失敗：' + failed.join('、') : 'app.js 是舊版，與頁面不符'));
      }
    }

    /** 網站連得上才重新載入：連不上時重新載入，讀者會只剩瀏覽器的錯誤頁。 */
    async function reachable() {
      const ctl = new win.AbortController();
      const timer = win.setTimeout(() => ctl.abort(), PING_TIMEOUT_MS);
      try {
        return (await win.fetch('/api/version', { cache: 'no-store', signal: ctl.signal })).ok;
      } catch (_) { return false; } finally { win.clearTimeout(timer); }
    }

    async function recover(tries) {
      await new Promise(r => win.setTimeout(r, DELAYS_MS[tries] || 0));
      if (await reachable() && setTries(tries + 1)) { win.location.reload(); return; }
      giveUp();
      // 剛才攔下的開機通知補發一次，各程式照常開機
      doc.dispatchEvent(new win.Event('DOMContentLoaded', { bubbles: true }));
    }

    function onReady(e) {
      if (settled) return;
      const tries = getTries();
      const what = decide({ failed, appLoaded: !!win.__mdwAppLoaded, appSyntaxError, online: win.navigator.onLine !== false, tries });
      if (what === 'ok') { settled = true; setTries(0); return; }
      if (what === 'giveup') { giveUp(); return; }
      e.stopImmediatePropagation();
      recovering = true;
      console.warn('[boot-guard] 網站沒有完整載入，重新載入一次：', failed.join('、') || '舊版 app.js');
      recover(tries);
    }

    win.addEventListener('error', onError, true);
    doc.addEventListener('DOMContentLoaded', onReady);

    return {
      /** 有程式沒載到、還在自動恢復：這時的錯誤是連帶的，error-report.js 不送。 */
      isBroken: () => !settled && (recovering || failed.length > 0)
    };
  }

  const api = { create, decide, MAX_RELOADS };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.MdwBootGuard = create(root);
})(typeof window !== 'undefined' ? window : globalThis);
