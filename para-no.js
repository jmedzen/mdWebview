/* ================================================================
   mdWebview — 段號小字的開關（para-no.js）

   經文每段末尾寫了 Obsidian 段落記號「^36-091」的檔，閱讀時在段首用灰色小字顯示
   36-091（記號的認法與標記見 block-ids.js，樣式在 style.css 檔尾「段號」一段）。
   偏好設定「外觀」分頁的「顯示段號」可以關掉，預設開。

   只存在這台裝置（localStorage，關掉時存 'off'）。開機前由 i18n/boot.js 先把
   data-para-no="off" 掛到 <html>，避免先閃一下號碼；偏好設定匯出／匯入會帶這一項（prefs-backup.js）。
   對讀的每一篇是同站內嵌頁，靠 storage 事件一起切換。
   ================================================================ */
(function (root) {
  'use strict';

  const STORAGE_KEY = 'mdWebview-para-no';

  function paraNoShown() {
    try { return !root.localStorage || root.localStorage.getItem(STORAGE_KEY) !== 'off'; } catch (_) { return true; }
  }

  function paint(on) {
    const html = root.document && root.document.documentElement;
    if (!html) return;
    if (on) html.removeAttribute('data-para-no'); else html.setAttribute('data-para-no', 'off');
    const chk = root.document.getElementById('settingParaNoCheck');
    if (chk) chk.checked = on;
  }

  function create(host) {
    const { $, captureTopAnchor, isVirtualMode, recalibrateVirtualGeometry } = host;

    /** 號碼佔行寬，開關時會重排：讀到的那一行留在原位（同字型切換的做法）。 */
    function applyParaNo(on) {
      const anchor = isVirtualMode() ? captureTopAnchor() : null;
      paint(on);
      recalibrateVirtualGeometry(anchor);
    }

    function setupParaNo() {
      paint(paraNoShown());
      const chk = $('settingParaNoCheck');
      if (chk) chk.addEventListener('change', () => setParaNoShown(chk.checked));
      root.addEventListener('storage', e => { if (e.key === STORAGE_KEY) applyParaNo(paraNoShown()); });
    }

    instance = { applyParaNo, setupParaNo };
    return instance;
  }

  let instance = null;

  function setParaNoShown(on) {
    try {
      if (on) root.localStorage.removeItem(STORAGE_KEY); else root.localStorage.setItem(STORAGE_KEY, 'off');
    } catch (_) { /* 無痕模式存不了就算了 */ }
    if (instance) instance.applyParaNo(!!on); else paint(!!on);
  }

  root.MdwParaNo = { create, paraNoShown, setParaNoShown, STORAGE_KEY };
})(typeof window !== 'undefined' ? window : globalThis);
