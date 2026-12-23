/* ================================================================
   mdWebview — 推薦清單（suggest-list.js）

   原 app.js §3：從 /api/suggest-list 取首頁資料（推薦、每日一詞、每日經文、公告），更新首頁與設定頁的推薦清單。
   拆檔規則見 ARCHITECTURE.md §0.1.1。需要的 app.js 工具由 app.js 第一次用到時
   以 create(host) 傳進來（host 列在下方 const {...} = host）。
   ================================================================ */
(function (root) {
  'use strict';

  function create(host) {
    const { $, appConfig, escHtml, log, openFile, renderHome, state, wikilinkIndex } = host;

  // ═══════════════════════════════════════════════════════════
  // §3 SUGGEST LIST (Homepage Recommend & Hot)
  // ═══════════════════════════════════════════════════════════

  /**
   * 從 /api/suggest-list 取得首頁資料（推薦、每日一詞、每日經文、公告），更新首頁與設定頁的推薦清單。
   * 失敗時保留上一次的內容，首頁只是少了這幾塊，不影響閱讀。
   */
  async function fetchSuggestList() {
    try {
      const res = await fetch('/api/suggest-list');
      if (!res.ok) { log.warn(`首頁資料讀取失敗（HTTP ${res.status}）`); return; }
      const data = await res.json();
      const items = data.items || [];
      state._homeData = data;
      if (data.suggestListUpdatedAt) {
        appConfig.suggestListUpdatedAt = data.suggestListUpdatedAt;
      }
      if (data.announcement) {
        appConfig.announcement = data.announcement;
        appConfig.enableAnnouncement = !!data.announcement.enabled;
        appConfig.announcementMessage = data.announcement.message || '';
        appConfig.announcementUpdatedAt = data.announcement.updatedAt || 0;
      }
      renderSuggestList(items, data.enabled !== false);
      renderHome();
    } catch (err) { log.error('首頁資料讀取失敗', err); }
  }

  function resolveSuggestPath(rawPath) {
    if (!rawPath) return '';
    if (rawPath.startsWith('dict:')) return rawPath;
    // Normalize slashes and trim spaces around path segments
    const cleanPath = rawPath
      .replace(/\\/g, '/')
      .split('/')
      .map(s => s.trim())
      .filter(Boolean)
      .join('/');

    if (!cleanPath) return '';

    if (root.MdwHtmlPage && root.MdwHtmlPage.isPage(cleanPath)) return cleanPath; // 互動網頁：副檔名是名字的一部分

    const cleanNoExt = cleanPath.replace(/\.md$/i, '').trim();
    const baseName = cleanNoExt.split('/').pop().trim();

    // Try lookup in wikilinkIndex
    const resolved =
      wikilinkIndex.get(cleanPath) ||
      wikilinkIndex.get(cleanPath.toLowerCase()) ||
      wikilinkIndex.get(cleanNoExt) ||
      wikilinkIndex.get(cleanNoExt.toLowerCase()) ||
      wikilinkIndex.get(baseName) ||
      wikilinkIndex.get(baseName.toLowerCase());

    if (resolved) return resolved;

    // Fallback: append .md if missing
    return cleanPath.endsWith('.md') ? cleanPath : cleanPath + '.md';
  }

  function renderSuggestList(items, showOnHomepage = true) {
    state._cachedSuggestItems = items || [];
    state._suggestOnHome = showOnHomepage;
    // 首頁的「今日推薦」與「每日一詞」由 renderHome 分開畫；這裡只負責設定頁的完整清單
    renderSuggestListToElement($('menuSuggestList'), items, true);
  }

  function renderSuggestListToElement(list, items, closeOverlayOnClick = false) {
    if (!list) return;
    if (!items || items.length === 0) {
      list.innerHTML = '<div class="list-empty-hint">尚無推薦或熱門經論</div>';
      return;
    }
    const frag = document.createDocumentFragment();
    for (const item of items) {
      const li = document.createElement('li');
      li.className = 'suggest-item';
      const targetPath = resolveSuggestPath(item.path);
      li.title = targetPath || item.path || '';

      const isDict = item.type === 'dict';
      const isHot = item.type === 'hot';

      const icon = document.createElement('span');
      icon.className = 'suggest-item-icon';
      icon.textContent = isDict ? '📖' : (isHot ? '✨' : '🪷');

      const name = document.createElement('span');
      name.className = 'suggest-item-name';
      if (isDict) {
        name.innerHTML = `<span class="suggest-dict-word">${escHtml(item.fileName)}</span>` +
          (item.dictName ? ` <span class="suggest-dict-source">(${escHtml(item.dictName)})</span>` : '');
      } else {
        name.textContent = item.fileName || item.path;
      }

      const badge = document.createElement('span');
      badge.className = 'suggest-item-badge ' + (isDict ? 'suggest-badge-dict' : (isHot ? 'suggest-badge-hot' : 'suggest-badge-admin'));
      badge.textContent = isDict ? '單詞' : (isHot ? '熱門' : '推薦');

      li.appendChild(icon);
      li.appendChild(name);
      li.appendChild(badge);

      li.addEventListener('click', () => {
        const pathToOpen = resolveSuggestPath(item.path);
        if (pathToOpen) {
          openFile(pathToOpen, item.line || null);
          if (closeOverlayOnClick) {
            const overlay = $('userSettingsOverlay');
            if (overlay) overlay.style.display = 'none';
          }
        }
      });
      frag.appendChild(li);
    }
    list.innerHTML = '';
    list.appendChild(frag);
  }

    return { fetchSuggestList, resolveSuggestPath };
  }

  const api = { create };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.MdwSuggestList = api;
})(typeof window !== 'undefined' ? window : globalThis);
