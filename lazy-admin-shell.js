/* ================================================================
   lazy-admin-shell.js — 後台畫面（HTML）延遲載入（2026-12 性能審計第 8 項）

   index.html 原本有一半是後台的 HTML（約 150 KB、2 千多個節點），每位讀者開站都要下載、
   解析，但只有管理員會打開。伺服器送首頁時把 <!--ADMIN-SHELL-START--> 到 END 之間抽掉，
   留下 <div id="adminShellMount" hidden>；打開後台時才抓 /admin-shell.html 放回原位。

   create(host)：host = { assetVersion() }
   回傳：
     ensure()     → Promise，後台 HTML 已在頁面上時 resolve（重複呼叫共用同一個請求）
     isMounted()  → 是否已放回
     onReady(fn)  → 已放回就立刻執行，否則放回後執行（給開站時就要綁事件的程式用）
   ================================================================ */
(function (root) {
  'use strict';

  function create(host) {
    const readyFns = [];
    let pending = null;
    let mounted = !document.getElementById('adminShellMount');

    function runReady() {
      while (readyFns.length) {
        const fn = readyFns.shift();
        try { fn(); } catch (err) { console.error('[lazy-admin-shell]', err); }
      }
    }

    function mount(html) {
      const slot = document.getElementById('adminShellMount');
      if (slot) {
        const tpl = document.createElement('template');
        tpl.innerHTML = html;
        slot.replaceWith(tpl.content);
      }
      mounted = true;
      runReady();
    }

    function ensure() {
      if (mounted) return Promise.resolve();
      if (!pending) {
        const v = (host && host.assetVersion && host.assetVersion()) || '';
        pending = fetch('/admin-shell.html' + (v ? '?v=' + encodeURIComponent(v) : ''), { credentials: 'same-origin' })
          .then((res) => {
            if (!res.ok) throw new Error('後台畫面載入失敗（' + res.status + '）');
            return res.text();
          })
          .then(mount)
          .catch((err) => { pending = null; throw err; });
      }
      return pending;
    }

    function onReady(fn) {
      if (mounted) { fn(); return; }
      readyFns.push(fn);
    }

    return { ensure, isMounted: () => mounted, onReady };
  }

  const api = { create };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.MdwAdminDom = api;
})(typeof window !== 'undefined' ? window : globalThis);
