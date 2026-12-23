/* ================================================================
   mdWebview — 經文先行（boot-doc.js，2026-12-23 性能審計第 1、6 項）

   從連結（/?file=…）打開一部經時，先抓、先顯示經文，其他的往後排：
   - 首頁不顯示，也不下載蓮花圖（style.css 檔尾「經文先行」段，<html class="boot-doc">）。
   - app.js init() 先開經文，再載目錄樹與首頁資料。
   - 網頁字型（i18n/boot.js）與少用的程式（lazy-scripts.js）等經文出現後才下載。

   在 <head> 同步執行，要輕。只有伺服器在這一頁放了同一部經的預先下載標籤
   （lib/index-preload.js）才算數：那代表檔案確實存在，也看得出是不是大檔。離線時 Service Worker
   給的首頁殼可能是別部經存下來的，標籤對不上，就照原本的順序開。
   ================================================================ */
(function (root) {
  'use strict';

  const GIVE_UP_MS = 20000; // 程式沒跑起來也不能一直藏著首頁、不載字型

  /** 網址要開的經（只有單純開經的網址才算）；其他入口回空字串。 */
  function fileFromSearch(search) {
    let p;
    try { p = new URLSearchParams(search); } catch (_) { return ''; }
    for (const k of ['search', 'listen', 'dir', 'home']) if (p.has(k)) return '';
    const raw = p.get('file') || '';
    try { return decodeURIComponent(raw); } catch (_) { return raw; }
  }

  /** 從預先下載的網址看出是哪一部經、是不是大檔；不是經文回 null。 */
  function parseHint(href) {
    const m = /\/api\/(render|section-index)\?path=([^&]+)/.exec(String(href || ''));
    if (!m) return null;
    try { return { file: decodeURIComponent(m[2]), large: m[1] === 'section-index' }; } catch (_) { return null; }
  }

  function create(win) {
    const doc = win.document;
    const want = win.parent === win ? fileFromSearch(win.location.search) : ''; // 對讀的內嵌頁由主頁決定開哪篇
    let hint = null;
    if (want) {
      for (const l of doc.querySelectorAll('link[rel="preload"][as="fetch"]')) {
        const h = parseHint(l.getAttribute('href'));
        if (h && h.file === want) { hint = h; break; }
      }
    }
    let waiting = [];
    let done = !hint;
    /** 經文已顯示（或載入失敗、離開了）：放行其他下載。可重複呼叫。 */
    function shown() {
      if (done) return;
      done = true;
      doc.documentElement.classList.remove('boot-doc');
      const run = () => { const fns = waiting; waiting = []; fns.forEach(fn => fn()); };
      // 等這一格畫出來再開始，不和經文搶
      if (win.requestAnimationFrame && !doc.hidden) win.requestAnimationFrame(() => win.setTimeout(run, 0)); else run();
    }
    if (hint) {
      doc.documentElement.classList.add('boot-doc');
      win.setTimeout(shown, GIVE_UP_MS);
    }
    return {
      active: !!hint,
      file: hint ? hint.file : '',
      large: !!(hint && hint.large),
      shown,
      /** 經文顯示後執行；不是從連結開經（或已經顯示）就立刻執行。 */
      onShown(fn) { if (done) fn(); else waiting.push(fn); }
    };
  }

  const api = { create, fileFromSearch, parseHint };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.MdwBootDoc = create(root);
})(typeof window !== 'undefined' ? window : globalThis);
