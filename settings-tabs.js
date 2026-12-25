/* ================================================================
   mdWebview — 偏好設定視窗：開啟與分頁切換（settings-tabs.js）

   原 app.js §20「Setting Menu Tab Navigation」與 §21 openUserSettingsOverlay()，2026-12 搬出。
   分頁：視覺排版、朗讀、推薦經論、備份與管理、我的帳號、意見回饋。後兩頁原本是右上角選單
   開的獨立視窗，2026-12 併進來；沒有帳號功能（單機模式）時分頁鈕隱藏（account-ui.js updateUserMenu）。

   需要的 app.js 工具由 app.js 第一次用到時以 create(host) 傳進來（ARCHITECTURE.md §0.1.1）：
     host.onShow   { 分頁名: fn }，切到那一頁（或在那一頁打開視窗）時呼叫
   ================================================================ */
(function (root) {
  'use strict';

  function create(host) {
    const { $, $$, state, cancelLeave, smoothBehavior, renderMaxWidthControl, updateSearchModeUI, updateDisplayScriptUI, onShow } = host;

    const tabButtons = () => $$('.settings-tab-btn', $('userSettingsTabsNav'));

    function activeTab() {
      const on = Array.from(tabButtons()).find(b => b.classList.contains('active') && !b.hidden);
      return on ? on.getAttribute('data-tab') : 'appearance';
    }

    /** 切到某一頁（appearance／tts／recommended／system／account／feedback）。 */
    function showTab(tab) {
      tabButtons().forEach(b => {
        const on = b.getAttribute('data-tab') === tab;
        b.classList.toggle('active', on);
        if (on) b.scrollIntoView({ behavior: smoothBehavior(), inline: 'center', block: 'nearest' });
      });
      $$('.settings-tab-pane', $('userSettingsOverlay')).forEach(pane => {
        pane.style.display = pane.id === `pane-${tab}` ? 'flex' : 'none';
      });
      $('userSettingsOverlay').querySelector('.user-settings-card').dataset.tab = tab;
      if (onShow[tab]) onShow[tab]();
    }

    function setupSettingsTabs() {
      tabButtons().forEach(btn => btn.addEventListener('click', () => {
        showTab(btn.getAttribute('data-tab'));
        // 換頁從頂端看起，不停在上一頁捲到的地方
        const body = $('userSettingsOverlay').querySelector('.settings-menu-body');
        if (body) body.scrollTop = 0;
      }));
    }

    function openUserSettingsOverlay(tab) {
      renderMaxWidthControl();

      const s2tChk = $('settingAutoS2TCheck');
      if (s2tChk) s2tChk.checked = !!state.autoS2T;
      updateSearchModeUI();
      updateDisplayScriptUI();
      const autoProgressChk = $('settingAutoReadProgressCheck');
      if (autoProgressChk) autoProgressChk.checked = !!state.autoReadProgress;

      const appVer = (window.__APP_CONFIG__ && window.__APP_CONFIG__.appVersion) ? String(window.__APP_CONFIG__.appVersion).trim() : 'unknown';
      const cleanVer = appVer.startsWith('v') ? appVer : ('v' + appVer);
      const footerVer = $('userSettingsFooterVersion');
      const systemVer = $('systemTabVersion');
      if (footerVer) footerVer.textContent = '版本 ' + cleanVer;
      if (systemVer) systemVer.textContent = cleanVer;

      const statusText = $('adminStatusText');
      const loginBtn = $('menuOpenAdminLoginBtn');
      const vaultBtn = $('menuOpenVaultSettingsBtn');

      if (state.isSingleUser) {
        // No account exists to log into; the local user is already authorised.
        if (statusText) statusText.textContent = '單機模式：本機免登入，可直接使用系統維護功能';
        if (loginBtn) loginBtn.style.display = 'none';
        // In single-user mode the maintenance panel lives in this very tab, so the
        // "open admin settings" shortcut is redundant and stays hidden.
        if (vaultBtn) vaultBtn.style.display = 'none';
      } else if (state.account.user) {
        const u = state.account.user;
        const who = u.displayName || u.email || u.username;
        if (statusText) statusText.textContent = `目前登入：${who}${state.isAdmin ? '（管理員）' : ''}`;
        if (loginBtn) loginBtn.style.display = 'none';
        if (vaultBtn) vaultBtn.style.display = state.isAdmin ? 'inline-block' : 'none';
      } else if (state.isAdmin) {
        if (statusText) statusText.textContent = '登入狀態：管理員 ✅';
        if (loginBtn) loginBtn.style.display = 'none';
        if (vaultBtn) vaultBtn.style.display = 'inline-block';
      } else {
        if (statusText) statusText.textContent = '登入狀態：尚未登入';
        if (loginBtn) loginBtn.style.display = 'inline-block';
        if (vaultBtn) vaultBtn.style.display = 'none';
      }

      cancelLeave($('userSettingsOverlay'));
      $('userSettingsOverlay').style.display = 'flex';
      document.body.classList.add('modal-open');
      // 指定分頁就切過去；沒指定就停在上次那一頁，內容重新整理
      showTab(tab || activeTab());
    }

    return { setupSettingsTabs, openUserSettingsOverlay, showTab };
  }

  const api = { create };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.MdwSettingsTabs = api;
})(typeof window !== 'undefined' ? window : globalThis);
