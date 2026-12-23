/* ================================================================
   mdWebview — 少用的程式延後載入（lazy-scripts.js，2026-12-23 性能審計第 8 項）

   心智圖、早安圖、離線音檔接檔平常用不到，不必在畫面出現前下載。index.html 裡寫成
     <script type="text/lazy" src="xxx.js?v=__APP_VERSION__"></script>
   瀏覽器不會下載；這裡在經文（或首頁）顯示後、閒置時依序載入，之後和一般程式一樣。
   等不及的（按了按鈕、網址要求直接打開心智圖）用 ensure() 立刻載入。
   要加新的延後檔：index.html 的 type 改成 text/lazy，並確認用到它的地方先 ensure()。
   ================================================================ */
(function (root) {
  'use strict';

  function create(win) {
    const doc = win.document;
    const bootSearch = win.location.search; // 打開頁面時的網址參數；app.js 開經時會改寫網址
    const jobs = new Map(); // 檔名 → Promise
    const tags = () => Array.from(doc.querySelectorAll('script[type="text/lazy"]'));
    const nameOf = (s) => (s.getAttribute('src') || '').split('?')[0];

    /** 載入一支；已載入就直接完成。失敗可再試。 */
    function ensure(name) {
      if (jobs.has(name)) return jobs.get(name);
      const tag = tags().find(s => nameOf(s) === name);
      if (!tag) return Promise.reject(new Error('沒有這支延後載入的程式：' + name));
      const p = new Promise((resolve, reject) => {
        const s = doc.createElement('script');
        s.src = tag.getAttribute('src');
        s.async = false; // 依加入的順序執行
        s.onload = () => resolve();
        s.onerror = () => { jobs.delete(name); s.remove(); reject(new Error('程式載入失敗：' + name)); };
        doc.head.appendChild(s);
      });
      jobs.set(name, p);
      return p;
    }

    const loadAll = () => Promise.all(tags().map(s => ensure(nameOf(s)).catch(() => {})));
    const MINDMAP = ['mindmap-explain.js', 'kepan-mindmap.js'];
    const mindmap = () => Promise.all(MINDMAP.map(ensure));

    function start() {
      // 分享連結直接打開心智圖：和經文一起載，不等閒置
      if (/[?&]mm=[12]\b/.test(bootSearch)) mindmap().catch(() => {});
      // 心智圖還沒載好就按了入口：載完替讀者再按一次
      doc.addEventListener('click', (e) => {
        const b = !root.MdwMindmap && e.target.closest && e.target.closest('[data-mm-open]');
        if (!b) return;
        e.preventDefault();
        mindmap().then(() => b.click(), () => {});
      });
      const idle = () => { if (win.requestIdleCallback) win.requestIdleCallback(loadAll, { timeout: 3000 }); else win.setTimeout(loadAll, 300); };
      const later = () => { if (root.MdwBootDoc) root.MdwBootDoc.onShown(idle); else idle(); };
      if (doc.readyState === 'complete') later(); else win.addEventListener('load', later, { once: true });
    }

    return { ensure, loadAll, start, bootSearch };
  }

  const api = { create };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else { root.MdwLazy = create(root); root.MdwLazy.start(); }
})(typeof window !== 'undefined' ? window : globalThis);
