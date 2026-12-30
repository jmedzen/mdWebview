/**
 * @file tests/helpers/frontend-src.js
 * 前端主程式的原始碼：app.js 加上從它拆出去的獨立檔案（ARCHITECTURE.md §0.1.1）。
 * 用字串比對檢查前端程式的測試，改讀這個，程式搬到哪個檔案都找得到。
 * 新拆出一個檔案時，加進 SPLIT_FILES。
 */
'use strict';
const fs = require('fs');
const path = require('path');

const ROOT = path.resolve(__dirname, '..', '..');
const SPLIT_FILES = [
  'lazy-scripts.js', 'toast.js', 'wikilinks.js', 'update-watcher.js', 'page-search.js',
  'media-lightbox.js', 'admin-tts.js', 'admin-listen.js', 'admin-accounts.js',
  'admin-overview.js', 'admin-monitor.js', 'admin-analytics.js', 'admin-search.js', 'admin-settings.js', 'admin-seo.js', 'admin-errors.js', 'admin-feedback.js', 'admin-sutra-names.js', 'admin-internal.js', 'admin-announce.js',
  'pwa-install.js', 'home-page.js', 'home-lotus.js', 'home-share.js', 'search-view.js', 'library-sync-client.js',
  'folder-view.js', 'file-tree.js', 'lazy-admin-shell.js', 'reader-footer.js', 'listen-view.js', 'prefs-backup.js',
  'suggest-list.js', 'library-lists.js', 'panel-resize.js', 'row-heights.js', 'virtual-toc.js', 'keyboard-avoid.js', 'ui-icons.js', 'shortcuts-help.js', 'feedback-ui.js', 'settings-tabs.js', 'global-keys.js', 'a11y-extra.js', 'footnote-peek.js', 'reading-font.js', 'notes-export.js', 'cite-copy.js', 'mobile-tab-bar.js', 'abide.js', 'title-card.js', 'split-menu.js', 'split-search.js', 'split-side.js', 'reading-spot.js', 'split-view.js', 'internal-library.js', 'internal-notes.js', 'internal-notes-all.js', 'html-page.js', 'page-marks.js', 'selection-popup.js', 'text-anchor.js', 'numbered-outline.js', 'block-ids.js', 'para-no.js',
  'highlight-ui.js', 'notes-panel.js', 'tts-player.js', 'account-ui.js', 'review-cards.js', 'search-input-clear.js', 'mindmap-explain.js', 'related-sites.js', 'section-label.js', 'read-map.js', 'read-map-sync.js', 'bone-link.js', 'term-card.js', 'reading-paths.js', 'user-guide.js', 'sutra-names.js', 'simple-mode.js', 'first-choice.js', 'search-dict.js'
];

function readFrontendSrc() {
  // 拆出的檔案放前面：測試常用 indexOf('function xxx(') 擷取函式本體，要先找到真正的實作，
  // 而不是 app.js 裡同名的一行轉接。
  return [...SPLIT_FILES, 'app.js'].map(f => fs.readFileSync(path.join(ROOT, f), 'utf8')).join('\n');
}

module.exports = { readFrontendSrc, SPLIT_FILES };
