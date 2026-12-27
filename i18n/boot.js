/**
 * 繁簡顯示的開機前置（在 <head> 同步執行，必須輕量）
 *
 * 簡體顯示要等 OpenCC 載入、轉換完成後才能呈現，否則畫面會先閃一下繁體。
 * 這支腳本在 body 解析前判斷「這次會不會是簡體」：
 *   - localStorage 已存 'hans'，或
 *   - 尚未存過偏好、且瀏覽器主要語言為簡體中文（與 app.js 的
 *     isSimplifiedChineseLocale 規則相同：zh-CN／zh-Hans／zh-SG）
 * 是的話就提前下載 OpenCC，並在 <html> 加上 data-display-script="hans"，
 * 讓 style.css 先隱藏 body；app.js 轉換完成後加上 data-t2s-ready 再顯示。
 * 4 秒後無論如何都會顯示，避免腳本出錯時整頁空白。
 *
 * 真正的偏好判定與寫入仍由 app.js 負責，這裡不寫入 localStorage。
 */
// 介面字型 Inter（webFontsCss，2026-12-20 起自架）的樣式表以 media="print" 載入（不擋住第一次繪製），載完再套用到畫面。
// CSP 不允許 inline onload，所以在這支同步腳本裡切換。
// 自架的思源宋體（serifFontCss）、罕見字補字 mdRare（rareFontCss，2026-12-20 性能報告第 12 項）同樣處理。
['webFontsCss', 'serifFontCss', 'rareFontCss'].forEach(function (id) {
  var l = null;
  try { l = document.getElementById(id); } catch (_) { /* 非瀏覽器環境 */ }
  if (!l) return;
  var on = function () { l.media = 'all'; };
  var go = function () { if (l.sheet) on(); else { l.addEventListener('load', on); } };
  // 從連結開經（boot-doc.js）：先用本機字型顯示經文，字型等經文出現後再載（2026-12-23 性能審計第 6 項）
  if (typeof window !== 'undefined' && window.MdwBootDoc) window.MdwBootDoc.onShown(go); else go();
});

// 字型（明體／黑體／楷體，reading-font.js）：在 body 解析前掛上 data-reading-font，
// 避免先用預設的明體畫一次再換字型。值不合法（含舊版的 song 宋體）就不掛（＝明體）。
(function () {
  var v = null;
  try { v = localStorage.getItem('mdWebview-reading-font'); } catch (_) { /* 無痕模式等 */ }
  if (v !== 'kai' && v !== 'hei' && v !== 'ming') return;
  try { document.documentElement.setAttribute('data-reading-font', v); } catch (_) { /* 非瀏覽器環境 */ }
})();

// 段號小字（para-no.js）關掉時，開機前先掛上，避免先閃一下號碼
(function () {
  try { if (localStorage.getItem('mdWebview-para-no') === 'off') document.documentElement.setAttribute('data-para-no', 'off'); } catch (_) { /* 無痕模式等 */ }
})();

(function () {
  'use strict';
  var KEY = 'mdWebview-display-script';
  var stored = null;
  try { stored = localStorage.getItem(KEY); } catch (_) { /* 無痕模式等 */ }

  var hans = stored === 'hans';
  if (stored !== 'hans' && stored !== 'hant') {
    var tag = '';
    try { tag = String(navigator.language || '').toLowerCase().replace(/_/g, '-'); } catch (_) {}
    hans = /^zh\b/.test(tag) && /-(hans|cn|sg)\b/.test(tag);
  }
  if (!hans) return;

  var html = document.documentElement;
  html.setAttribute('data-display-script', 'hans');
  html.setAttribute('lang', 'zh-Hans');

  var current = document.currentScript;
  var ver = '';
  if (current && current.src) {
    var m = current.src.match(/[?&]v=([^&]+)/);
    if (m) ver = '?v=' + m[1];
  }
  var s = document.createElement('script');
  s.id = 'mdwOpenccScript';
  // index.html 在 data-opencc-src 給了 t2cn.js 自己的指紋網址；沒有時沿用 boot.js 的 ?v=
  var ocSrc = current && current.getAttribute ? current.getAttribute('data-opencc-src') : null;
  s.src = ocSrc || ('vendor/opencc/t2cn.js' + ver);
  s.async = true;
  document.head.appendChild(s);

  setTimeout(function () { html.setAttribute('data-t2s-ready', '1'); }, 4000);
})();
