/* ================================================================
   mdWebview — 「使用說明」入口（user-guide.js）

   UI/UX 審計第 5 項（2026-12-21）：使用者指南本來只能在檔案樹裡自己發現。
   經藏最上層有指南檔（0-使用者教學、0-使用者指南、0-使用說明…）時，右上角選單與首頁頁尾
   顯示「使用說明」，點了直接打開那一篇；沒有這個檔的站台兩處都不顯示。
   經目載入後由 app.js loadTree 呼叫 refresh()。

   純函式 findGuide 不碰 DOM，Node 測試可直接 require。
   ================================================================ */
(function (root) {
  'use strict';

  const GUIDE_RE = /^(?:0+[-_－\s]*)?(?:大覺藏集)?\s*(?:使用者?(?:教學|指南|說明|手冊)|操作說明)$/;

  /** 經目最上層的指南檔路徑；沒有就回傳空字串。nodes：/api/tree 的最上層節點。 */
  function findGuide(nodes) {
    for (const n of Array.isArray(nodes) ? nodes : []) {
      if (!n || n.type !== 'file' || !n.path) continue;
      const name = String(n.name || n.path.split('/').pop()).replace(/\.md$/i, '').trim();
      if (GUIDE_RE.test(name)) return n.path;
    }
    return '';
  }

  /** host：{ $, treeData(), openFile(path), userMenuAction(fn) } */
  function create(host) {
    const { $, treeData, openFile, userMenuAction } = host;
    let path = '';

    function refresh() {
      path = findGuide(treeData());
      const btn = $('userMenuGuideBtn');
      if (btn) btn.hidden = !path;
      const row = $('welcomeGuide');
      if (row) row.hidden = !path;
      const link = $('welcomeGuideLink');
      if (link && path) link.setAttribute('href', `/?file=${encodeURIComponent(path)}`);
    }

    function setup() {
      const btn = $('userMenuGuideBtn');
      if (btn) btn.addEventListener('click', userMenuAction(() => { if (path) openFile(path); }));
      const link = $('welcomeGuideLink');
      if (link) link.addEventListener('click', (e) => {
        if (!path || e.ctrlKey || e.metaKey || e.shiftKey || e.button) return; // 另開分頁照瀏覽器原本的行為
        e.preventDefault();
        openFile(path);
      });
      refresh();
    }

    return { setup, refresh };
  }

  const api = { create, findGuide };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.MdwUserGuide = api;
})(typeof window !== 'undefined' ? window : globalThis);
