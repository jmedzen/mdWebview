/**
 * @file tests/test-frontend-split.test.js
 * 從 app.js 拆出去的獨立檔案（ARCHITECTURE.md §0.1.1）都要四處登記：
 * index.html 在 app.js 之前載入（後台檔 admin-*.js 例外：列在 app.js ADMIN_SCRIPTS，打開後台才載入）、
 * sw.js 預快取、Dockerfile 打包、app.js 檔頭清單。
 * 也檢查 app.js 留下的轉接函式名稱都還在，呼叫端不用改。
 */
'use strict';
const { test, describe } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const { SPLIT_FILES } = require('./helpers/frontend-src');

const ROOT = path.resolve(__dirname, '..');
const read = (f) => fs.readFileSync(path.join(ROOT, f), 'utf8');
const html = read('index.html');
const sw = read('sw.js');
const docker = read('Dockerfile');
const app = read('app.js');
const adminScripts = (app.match(/const ADMIN_SCRIPTS = \[([\s\S]*?)\];/) || [])[1] || '';

describe('拆出去的前端檔案都有登記', () => {
  const appTag = html.indexOf('<script src="app.js?v=__APP_VERSION__" defer></script>');
  for (const f of SPLIT_FILES) {
    test(f, () => {
      assert.ok(fs.existsSync(path.join(ROOT, f)), `${f} 不存在`);
      // home-lotus.js 例外：放在首頁蓮花後面 async 載入（蓮花圖早點開始下載）
      const tag = f === 'home-lotus.js'
        ? html.indexOf(`<script src="${f}?v=__APP_VERSION__" async></script>`)
        // 延後載入的（lazy-scripts.js）寫成 type="text/lazy"，其餘 defer
        : Math.max(html.indexOf(`<script src="${f}?v=__APP_VERSION__" defer></script>`), html.indexOf(`<script type="text/lazy" src="${f}?v=__APP_VERSION__"></script>`));
      if (f.startsWith('admin-')) {
        // 後台檔按需載入：不在 index.html，要在 app.js 的 ADMIN_SCRIPTS 清單
        assert.equal(tag, -1, `${f} 是後台檔，不要放進 index.html（由 loadAdminScripts 按需載入）`);
        assert.ok(adminScripts.includes(`'${f}'`), `app.js ADMIN_SCRIPTS 要列 ${f}`);
        assert.ok(!sw.includes(`'/${f}',`), `${f} 是後台檔，讀者用不到，不要放進 sw.js SHELL_ASSETS（全部讀者都會預抓）`);
      } else {
        assert.ok(tag !== -1 && tag < appTag, `index.html 要在 app.js 之前 defer 載入 ${f}`);
        assert.ok(sw.includes(`'/${f}',`), `sw.js SHELL_ASSETS 要有 /${f}`);
      }
      assert.ok(docker.includes(` ${f} `), `Dockerfile COPY 要有 ${f}`);
      assert.ok(app.slice(0, app.indexOf("'use strict'")).includes(f), `app.js 檔頭「拆出去的獨立檔案」要列 ${f}`);
    });
  }
});

describe('app.js 留下的轉接', () => {
  const wrappers = {
    'toast.js': ['showToast', 'layoutToastStack'],
    'wikilinks.js': ['buildWikilinkIndex', 'convertWikilinks', 'handleWikilinkClick', 'scrollToHeadingByText'],
    'update-watcher.js': ['activateWaitingWorker', 'checkForNewVersion', 'initUpdateWatcher'],
    'page-search.js': ['openPageSearch', 'closePageSearch', 'dismissHeaderSearchFor', 'doPageSearch', 'navigatePageSearch'],
    'media-lightbox.js': ['openMediaLightbox', 'initMediaLightboxEvents'],
    'admin-tts.js': ['loadAdminTtsPane', 'refreshTtsAdminLight', 'ttsAdminApi', 'ttsJobProgress'],
    'admin-listen.js': ['loadAdminListenPane', 'updateListenCatalogLight'],
    'admin-overview.js': ['loadAdminOverview', 'preloadAdminLights', 'updateHardwarePageLight'],
    'admin-monitor.js': ['loadHardwareStats', 'renderInteractiveChart', 'setupHardwareLoadCard'],
    'admin-analytics.js': ['loadAdminAnalytics', 'fetchAdminLogs', 'renderAdminLogs', 'hasAdminLogs'],
    'admin-search.js': ['openAdminSearch', 'setupAdminSearch'],
    'admin-settings.js': ['loadSuggestSettings', 'setupArticlePicker', 'updateOgLivePreview'],
    'admin-seo.js': ['loadSeoSettings', 'fetchSeoStats'],
    'admin-accounts.js': ['loadAdminUsersTab', 'loadAdminAccountSystemTab', 'loadAdminReportsTab', 'setupAdminAccountEvents', 'refreshAdminConfigLights'],
    'pwa-install.js': ['isIOSDevice', 'isStandaloneMode', 'maybeShowInstallCard', 'setupInstallPrompt'],
    'home-page.js': ['renderHome', 'renderHomeVerse', 'renderHomeContinue', 'homeAllFiles', 'openRandomScripture', 'renderHomeNotice', 'openAnnouncementArticle', 'setupHome'],
    'home-share.js': ['homeVerseUrl', 'quoteCardLength', 'makeQuoteCard', 'copyShareText', 'isPhoneOrTablet', 'setupShareCard', 'takePendingQuoteCard'],
    'search-view.js': ['setSearchSort', 'openSearchView', 'closeSearchView', 'setupSearchView', 'srpResort', 'highlightSearchTerm', 'highlightLooseSnippet'],
    'library-sync-client.js': ['syncMeta', 'persistLibrary', 'renderSyncStatus', 'onLibraryAccountChange', 'finishLibrarySyncBeforeLogout', 'setupLibrarySync'],
    'folder-view.js': ['folderIndexName', 'folderDisplayName', 'openFolderView', 'closeFolderView', 'setupFolderView'],
    'file-tree.js': ['renderTreeNodes', 'renderFileTree', 'collapseAllFolders', 'expandTreeAncestors', 'findTreeRow'],
    'reader-footer.js': ['markManualDocNav', 'refreshReaderFooter', 'renderReaderFooter', 'updateReaderFooterFav', 'setupReaderFooter'],
    'listen-view.js': ['listenLoad', 'listenPlay', 'renderListenView', 'openListenView', 'closeListenView', 'setupListen'],
    'prefs-backup.js': ['exportUserPreferences', 'exportLibraryMarkdown', 'importUserPreferences'],
    'suggest-list.js': ['fetchSuggestList', 'resolveSuggestPath'],
    'library-lists.js': ['addRecentFile', 'updateRecentProgress', 'renderRecentFilesList', 'toggleBookmark', 'updateBookmarkButtonUI', 'renderBookmarksList'],
    'panel-resize.js': ['setupResizeHandle', 'setupDictResizeHandle', 'setupNotesResizeHandle', 'syncFooterToggleInputs'],
    'virtual-toc.js': ['buildVirtualTocNodes', 'buildVirtualTocItems', 'renderTocWindow', 'centerTocOnNode'],
    'keyboard-avoid.js': ['setupKeyboardAvoidance'],
    'ui-icons.js': ['setupEmojiIconSwap'],
    'shortcuts-help.js': ['setupShortcutsHelp'],
    'feedback-ui.js': ['setupFeedback'],
    'settings-tabs.js': ['setupSettingsTabs', 'openUserSettingsOverlay'],
    'global-keys.js': ['setupGlobalKeys'],
    'footnote-peek.js': ['handleFootnoteClick', 'setupFootnotePeek'],
    'reading-font.js': ['applyReadingFont', 'setupReadingFont'],
    'para-no.js': ['setupParaNo'],
    'notes-export.js': ['noteFilterOk', 'setupNotesExport'],
    'mobile-tab-bar.js': ['setupMobileTabBar'],
    'title-card.js': ['updateActiveFileUI', 'setupTitleCard'],
    'split-view.js': ['openFromSidebar'],
    'highlight-ui.js': ['setupHighlights', 'setHlShowEditPopup', 'openNoteEditor', 'paintedRangeOf'],
    'notes-panel.js': ['setupNotesPanel', 'toggleNotesPanel', 'renderLibrary', 'isLibraryDrawerOpen'],
    'tts-player.js': ['ttsEnabled', 'ttsStartFromLine', 'renderHomeResume'],
    'account-ui.js': ['initAccounts', 'setupUserMenu', 'updateUserMenu', 'accountApi'],
    'review-cards.js': ['renderHomeReview', 'closeReviewFocus']
  };
  for (const [f, names] of Object.entries(wrappers)) {
    test(f, () => {
      const mod = read(f);
      for (const n of names) {
        assert.match(app, new RegExp(`function ${n}\\(`), `app.js 要留 ${n}() 轉接`);
        assert.match(mod, new RegExp(`function ${n}\\(`), `${f} 要有 ${n}()`);
      }
    });
  }
});

describe('後台檔案按需載入', () => {
  test('每個 admin-*.js 都在 ADMIN_SCRIPTS，且打開後台前先載入', () => {
    const files = fs.readdirSync(ROOT).filter((f) => /^admin-[\w-]+\.js$/.test(f));
    assert.ok(files.length >= 10);
    for (const f of files) assert.ok(adminScripts.includes(`'${f}'`), `ADMIN_SCRIPTS 少了 ${f}`);
    const open = app.indexOf('async function openSettingsOverlay() {');
    assert.ok(open > 0);
    assert.ok(app.slice(open, open + 400).includes('await loadAdminScripts();'), 'openSettingsOverlay 一開始要 await loadAdminScripts()');
  });

  test('一般讀者會碰到的轉接不會強迫載入後台搜尋', () => {
    assert.match(app, /function isAdminSearchOpen\(\.\.\.args\) \{ return _adminSearch \? /);
    assert.match(app, /function closeAdminSearch\(\.\.\.args\) \{ return _adminSearch \? /);
  });
});
