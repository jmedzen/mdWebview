/* ================================================================
   mdWebview — 字型切換：明體、黑體、楷體（reading-font.js）

   右上角整合選單第一層的「字型」列。改的是 --cjk-serif（正文、標題、側欄等所有
   用到經文字型的地方），樣式在 style.css 檔尾「字型切換」一段。
   - 明體（預設）：Noto Serif TC（思源宋體台灣版，教育部標準字形），就是原本的字型。
   - 黑體：Noto Sans TC（思源黑體台灣版，SIL OFL，Google Fonts）；載入前先用系統的
     蘋方、微軟正黑體。
   - 楷體：LXGW WenKai TC（霞鶩文楷 TC，SIL OFL，Google Fonts），最貼近經本；載入前先用
     系統的楷體（標楷體、楷體-繁）。
   - 黑體、楷體的網頁字型選了才載入樣式表。
   - 簡體顯示另有各自的系統字型順序（黑体：苹方-简、微软雅黑；楷体：楷体-简、KaiTi）。
   - 舊版曾有「宋體」（song）：存過的值一律當成明體（台灣的明體就是大陸說的宋體）。

   罕見字：三種字型的順序都是「網頁字型 → mdRare → 其他後備」。mdRare 是本站
   從字雲 Jigmo 取的罕見字子集（vendor/fonts/rare/，以 unicode-range 分塊），
   只補前面字型沒有的字，所以切到哪一種都不會變成豆腐字；罕見字一律是 mdRare
   的明體字形（黑體時也是），與原本一樣由我們自己的字形表定義。

   偏好只存在這台裝置（localStorage）。開機前由 i18n/boot.js 先把 data-reading-font
   掛到 <html>，避免先閃一下明體；偏好設定匯出／匯入會帶這一項（prefs-backup.js）。
   拆檔規則見 ARCHITECTURE.md §0.1.1。需要的 app.js 工具由 app.js 以 create(host) 傳進來。
   ================================================================ */
(function (root) {
  'use strict';

  const STORAGE_KEY = 'mdWebview-reading-font';
  const DEFAULT_FONT = 'ming';
  const FONTS = {
    ming: { label: '明體', css: '' }, // Noto Serif TC 已由 index.html 的 webFontsCss 載入
    hei: { label: '黑體', css: 'https://fonts.googleapis.com/css2?family=Noto+Sans+TC:wght@400;700&display=swap' },
    kai: { label: '楷體', css: 'https://fonts.googleapis.com/css2?family=LXGW+WenKai+TC:wght@400;700&display=swap' }
  };

  function normalizeReadingFont(v) {
    return Object.prototype.hasOwnProperty.call(FONTS, v) ? v : '';
  }

  function storedReadingFont() {
    try { return normalizeReadingFont(root.localStorage && root.localStorage.getItem(STORAGE_KEY)) || DEFAULT_FONT; } catch (_) { return DEFAULT_FONT; }
  }

  function currentReadingFont() {
    const doc = root.document;
    const v = doc ? normalizeReadingFont(doc.documentElement.getAttribute('data-reading-font')) : '';
    return v || storedReadingFont();
  }

  /** 選了黑體或楷體才載入那套網頁字型的樣式表（Google Fonts 已依 unicode-range 分塊，只下載頁面用到的塊） */
  function ensureFontCss(v) {
    const doc = root.document;
    const css = FONTS[v] && FONTS[v].css;
    if (!doc || !css) return;
    const id = 'readingFontCss-' + v;
    if (doc.getElementById(id)) return;
    const link = doc.createElement('link');
    link.id = id;
    link.rel = 'stylesheet';
    link.href = css;
    doc.head.appendChild(link);
  }

  function create(host) {
    const { $$, a11yAnnounce, captureTopAnchor, isVirtualMode, recalibrateVirtualGeometry } = host;
    let fontWait = null;

    function updateReadingFontButtons() {
      const v = currentReadingFont();
      $$('#userMenuReadingFontGroup .user-menu-seg-btn').forEach(b => {
        const on = b.getAttribute('data-value') === v;
        b.classList.toggle('active', on);
        b.setAttribute('aria-pressed', on ? 'true' : 'false');
      });
    }

    /**
     * 套用字型。字形寬度改變會讓行重排，虛擬捲動的行高估計要重算；網頁字型晚到時
     * 再重算一次，讀者停留的那一行保持在原位（同 applyFontSize 的做法）。
     */
    function applyReadingFont(v, { save = true, announce = false } = {}) {
      v = normalizeReadingFont(v) || DEFAULT_FONT;
      const html = root.document.documentElement;
      const prev = currentReadingFont();
      const anchor = isVirtualMode() ? captureTopAnchor() : null;

      ensureFontCss(v);
      html.setAttribute('data-reading-font', v);
      if (save) {
        try { root.localStorage.setItem(STORAGE_KEY, v); } catch (_) { /* 無痕模式存不了就算了 */ }
      }
      updateReadingFontButtons();
      if (v === prev) return;

      recalibrateVirtualGeometry(anchor);
      const fonts = root.document.fonts;
      if (fonts && fonts.addEventListener) {
        if (fontWait) fontWait();
        const onDone = () => recalibrateVirtualGeometry(anchor);
        fonts.addEventListener('loadingdone', onDone);
        const t = setTimeout(() => { if (fontWait) fontWait(); }, 8000);
        fontWait = () => { fonts.removeEventListener('loadingdone', onDone); clearTimeout(t); fontWait = null; };
      }
      if (announce) a11yAnnounce('字型：' + FONTS[v].label);
    }

    function setupReadingFont() {
      // 開機時 boot.js 已掛好 data-reading-font；這裡補載網頁字型並同步按鈕
      const v = currentReadingFont();
      ensureFontCss(v);
      root.document.documentElement.setAttribute('data-reading-font', v);
      $$('#userMenuReadingFontGroup .user-menu-seg-btn').forEach(b => {
        // 選單保持開著，看得到切換結果（同繁簡、主題）
        b.addEventListener('click', () => {
          const next = normalizeReadingFont(b.getAttribute('data-value'));
          if (next && next !== currentReadingFont()) applyReadingFont(next, { announce: true });
        });
      });
      updateReadingFontButtons();
    }

    const api = { applyReadingFont, setupReadingFont, updateReadingFontButtons };
    instance = api;
    return api;
  }

  let instance = null;

  /** 偏好設定匯入用：app.js 還沒建立模組時只寫入並掛屬性 */
  function setReadingFont(v) {
    v = normalizeReadingFont(v);
    if (!v) return false;
    if (instance) { instance.applyReadingFont(v); return true; }
    try { root.localStorage.setItem(STORAGE_KEY, v); } catch (_) {}
    ensureFontCss(v);
    if (root.document) root.document.documentElement.setAttribute('data-reading-font', v);
    return true;
  }

  // 開機就開始載入選定字型的樣式表（不必等 app.js 初始化）
  try { if (root.document && root.document.head) ensureFontCss(currentReadingFont()); } catch (_) {}

  root.MdwReadingFont = {
    create, normalizeReadingFont, currentReadingFont, setReadingFont,
    STORAGE_KEY, DEFAULT_FONT, FONTS
  };
})(typeof window !== 'undefined' ? window : globalThis);
