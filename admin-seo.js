/* ================================================================
   mdWebview — 後台：SEO 設定（admin-seo.js）

   原 app.js §21.6 尾段：後台「SEO」分頁（網站描述、Sitemap、搜尋引擎驗證）。
   拆檔規則見 ARCHITECTURE.md §0.1.1。需要的 app.js 工具由 app.js 第一次用到時
   以 create(host) 傳進來（host 列在下方 const {...} = host）。
   ================================================================ */
(function (root) {
  'use strict';

  function create(host) {
    const { closeAdminModal, getLastAdminSettings, markAdminSaved, setLastAdminSettings, showToast, updateOgLivePreview } = host;
    const $ = (id) => document.getElementById(id);
    const $$ = (sel, r) => (r || document).querySelectorAll(sel);


  // ── SEO Settings Tab ──
  async function loadSeoSettings(passedSettings = null) {
    try {
      let settings = passedSettings || getLastAdminSettings();
      if (!settings) {
        try {
          const res = await fetch('/api/admin/settings', {
            headers: {}
          });
          if (res.ok) {
            const data = await res.json();
            settings = data.settings || {};
            setLastAdminSettings(settings);
          }
        } catch (err) {
          console.warn('[Admin] Failed to fetch settings for SEO:', err);
        }
      }

      if (settings) {
        const descEl = $('seoSiteDescription');
        const kwEl = $('seoKeywords');
        const ogImgEl = $('seoOgImage');
        const robIdxEl = $('seoRobotsIndex');
        const blockAiEl = $('seoBlockAiBots');
        const disallowEl = $('seoDisallowPaths');
        const gVerEl = $('googleSiteVerification');
        const bingVerEl = $('bingSiteVerification');
        const baiduVerEl = $('baiduSiteVerification');
        const searchBoxEl = $('seoEnableSearchBox');
        const summaryEl = $('seoHomepageSummary');

        if (descEl) descEl.value = settings.seoSiteDescription || '';
        if (kwEl) kwEl.value = settings.seoKeywords || '';
        if (ogImgEl) ogImgEl.value = settings.seoOgImage || '/og-preview.png';
        if (robIdxEl) robIdxEl.checked = settings.seoRobotsIndex === true;
        if (blockAiEl) blockAiEl.checked = settings.seoBlockAiBots !== false;
        if (disallowEl) disallowEl.value = settings.seoDisallowPaths || '/api/\n/vendor/';
        if (gVerEl) gVerEl.value = settings.googleSiteVerification || '';
        if (bingVerEl) bingVerEl.value = settings.bingSiteVerification || '';
        if (baiduVerEl) baiduVerEl.value = settings.baiduSiteVerification || '';
        if (searchBoxEl) searchBoxEl.checked = settings.seoEnableSearchBox === true;
        if (summaryEl) summaryEl.value = settings.seoHomepageSummary || '';
      }

      await fetchSeoStats();
      updateOgLivePreview();
    } catch (err) {
      console.error('[Admin] Error loading SEO settings:', err);
    }
  }

  function formatSitemapDateTime(ts) {
    if (!ts || ts <= 0) return '尚未建立';
    try {
      const d = new Date(ts);
      if (isNaN(d.getTime())) return '尚未建立';
      const pad = n => String(n).padStart(2, '0');
      const yyyy = d.getFullYear();
      const mm = pad(d.getMonth() + 1);
      const dd = pad(d.getDate());
      const hh = pad(d.getHours());
      const min = pad(d.getMinutes());
      const ss = pad(d.getSeconds());
      return `${yyyy}/${mm}/${dd} ${hh}:${min}:${ss}`;
    } catch (_) {
      return '尚未建立';
    }
  }

  async function fetchSeoStats() {
    try {
      const res = await fetch('/api/admin/seo-stats', {
        headers: {}
      });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const data = await res.json();

      const totalFilesEl = $('seoStatTotalFiles');
      const sitemapStatusEl = $('seoStatSitemapStatus');
      const sitemapTimeEl = $('seoStatSitemapTime');
      const baseUrlEl = $('seoStatBaseUrl');
      const robotsLink = $('seoRobotsLink');
      const sitemapLink = $('seoSitemapLink');

      if (totalFilesEl) totalFilesEl.textContent = (data.totalMarkdownFiles || 0).toLocaleString() + ' 部';
      if (sitemapStatusEl) sitemapStatusEl.textContent = data.sitemapCached ? '已就緒 (快取中)' : '就緒 (即時生成)';
      if (sitemapTimeEl) sitemapTimeEl.textContent = formatSitemapDateTime(data.sitemapBuiltAt);
      if (baseUrlEl) baseUrlEl.textContent = data.effectiveBaseUrl || window.location.origin;
      if (robotsLink && data.robotsUrl) robotsLink.href = data.robotsUrl;
      if (sitemapLink && data.sitemapUrl) sitemapLink.href = data.sitemapUrl;
    } catch (err) {
      console.warn('[Admin] Failed to fetch SEO stats:', err);
    }
  }

  function setupAdminSeoEvents() {
    const seoForm = $('adminSeoForm');
    const cancelBtn = $('seoCancelBtn');
    const successMsg = $('seoSuccessMsg');
    const errorMsg = $('seoErrorMsg');

    if (cancelBtn) {
      cancelBtn.addEventListener('click', () => {
        closeAdminModal();
      });
    }

    ['seoSiteDescription', 'seoOgImage'].forEach(id => {
      const el = $(id);
      if (el && !el._hasOgListener) {
        el._hasOgListener = true;
        el.addEventListener('input', () => updateOgLivePreview());
      }
    });
    const siteNameEl = $('settingsSiteName');
    if (siteNameEl && !siteNameEl._hasOgListener) {
      siteNameEl._hasOgListener = true;
      siteNameEl.addEventListener('input', () => updateOgLivePreview());
    }

    if (seoForm) {
      seoForm.addEventListener('submit', async (e) => {
        e.preventDefault();
        if (successMsg) successMsg.style.display = 'none';
        if (errorMsg) errorMsg.style.display = 'none';

        const submitBtn = $('seoSubmitBtn');
        if (submitBtn) submitBtn.disabled = true;

        try {
          const payload = {
            seoSiteDescription: ($('seoSiteDescription') || {}).value || '',
            seoKeywords: ($('seoKeywords') || {}).value || '',
            seoOgImage: ($('seoOgImage') || {}).value || '',
            seoRobotsIndex: ($('seoRobotsIndex') || {}).checked,
            seoBlockAiBots: ($('seoBlockAiBots') || {}).checked,
            seoDisallowPaths: ($('seoDisallowPaths') || {}).value || '',
            googleSiteVerification: ($('googleSiteVerification') || {}).value || '',
            bingSiteVerification: ($('bingSiteVerification') || {}).value || '',
            baiduSiteVerification: ($('baiduSiteVerification') || {}).value || '',
            seoEnableSearchBox: ($('seoEnableSearchBox') || {}).checked,
            seoHomepageSummary: ($('seoHomepageSummary') || {}).value || ''
          };

          const res = await fetch('/api/admin/settings', {
            method: 'POST',
            headers: {
              'Content-Type': 'application/json'
            },
            body: JSON.stringify({ settings: payload })
          });

          const data = await res.json();
          if (!res.ok) throw new Error(data.error || '儲存 SEO 設定失敗');

          if (data.settings) setLastAdminSettings(data.settings);
          markAdminSaved('seo');
          updateOgLivePreview();
          showToast('✅ 搜尋引擎優化 (SEO) 設定已成功儲存並生效', 'success');
          if (successMsg) {
            successMsg.textContent = '✅ 設定已成功更新';
            successMsg.style.display = 'inline';
            setTimeout(() => { successMsg.style.display = 'none'; }, 3000);
          }
          await fetchSeoStats();
        } catch (err) {
          showToast('❌ 儲存失敗：' + err.message, 'error');
          if (errorMsg) {
            errorMsg.textContent = '❌ ' + err.message;
            errorMsg.style.display = 'inline';
          }
        } finally {
          if (submitBtn) submitBtn.disabled = false;
        }
      });
    }
  }

    return { fetchSeoStats, formatSitemapDateTime, loadSeoSettings, setupAdminSeoEvents };
  }

  const api = { create };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.MdwAdminSeo = api;
})(typeof window !== 'undefined' ? window : globalThis);
