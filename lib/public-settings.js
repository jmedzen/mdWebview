'use strict';
/**
 * @file lib/public-settings.js — 後台設定裡可以給所有人看的欄位（白名單）
 *
 * 首頁的 window.__APP_CONFIG__ 與匿名 GET /api/admin/status 共用這一份。
 * 新增設定預設不公開；前端真的需要時才加進來。不要放：伺服器路徑、朗讀伺服器位址（tts）、
 * 推薦清單的管理資料（suggestList）、聽經目錄與經名對照的後台資料（各有自己的公開 API）。
 */
const PUBLIC_SETTINGS = Object.freeze([
  'defaultFontSize', 'defaultTheme', 'defaultSearchMode', 'siteName', 'siteUrl',
  'enableVersion', 'version', 'enableDownload', 'downloadUrl', 'dictionaryEnabled',
  'enableAnnouncement', 'announcementMessage', 'announcementUpdatedAt', 'announcementCollapsedCount',
  'suggestListUpdatedAt', 'maxProximityDistance', 'timezone',
  'seoSiteDescription', 'seoKeywords', 'seoOgImage', 'seoRobotsIndex', 'seoBlockAiBots', 'seoDisallowPaths',
  'googleSiteVerification', 'bingSiteVerification', 'baiduSiteVerification', 'seoEnableSearchBox', 'seoHomepageSummary',
  'readerFooterVerse', 'relatedSites'
]);

/** 從完整設定挑出公開欄位（新物件，不改原本的）。 */
function pickPublic(settings) {
  const out = {};
  for (const k of PUBLIC_SETTINGS) {
    if (settings && Object.prototype.hasOwnProperty.call(settings, k)) out[k] = settings[k];
  }
  return out;
}

module.exports = { PUBLIC_SETTINGS, pickPublic };
