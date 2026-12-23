/* ================================================================
   mdWebview — 介面線條圖示（ui-icons.js）

   原 app.js §22 的一段：把介面「圖示位置」上的 emoji 換成同一套 1.7px 線條 SVG，顏色跟著主題。
   拆檔規則見 ARCHITECTURE.md §0.1.1。需要的 app.js 工具由 app.js 第一次用到時
   以 create(host) 傳進來（host 列在下方 const {...} = host）。
   ================================================================ */
(function (root) {
  'use strict';

  function create(host) {
    const { $ } = host;

  // ── 介面圖示：一套 1.7px 線條 SVG，顏色跟著 currentColor（取代介面上的 emoji 圖示）──
  // emoji 在 Windows／Android／iPhone 長得不同、也不隨主題變色。這裡把「圖示位置」上的 emoji
  // 換成同一套線條圖示；訊息文字（toast 等）裡的 emoji 不動。蓮花是品牌標誌，保留。
  const UI_ICON_PATHS = {
    gear: '<circle cx="12" cy="12" r="3"/><path d="M19.4 15a1.65 1.65 0 0 0 .33 1.82l.06.06a2 2 0 1 1-2.83 2.83l-.06-.06a1.65 1.65 0 0 0-1.82-.33 1.65 1.65 0 0 0-1 1.51V21a2 2 0 1 1-4 0v-.09A1.65 1.65 0 0 0 9 19.4a1.65 1.65 0 0 0-1.82.33l-.06.06a2 2 0 1 1-2.83-2.83l.06-.06A1.65 1.65 0 0 0 4.68 15a1.65 1.65 0 0 0-1.51-1H3a2 2 0 1 1 0-4h.09A1.65 1.65 0 0 0 4.6 9a1.65 1.65 0 0 0-.33-1.82l-.06-.06a2 2 0 1 1 2.83-2.83l.06.06A1.65 1.65 0 0 0 9 4.68a1.65 1.65 0 0 0 1-1.51V3a2 2 0 1 1 4 0v.09a1.65 1.65 0 0 0 1 1.51 1.65 1.65 0 0 0 1.82-.33l.06-.06a2 2 0 1 1 2.83 2.83l-.06.06A1.65 1.65 0 0 0 19.4 9a1.65 1.65 0 0 0 1.51 1H21a2 2 0 1 1 0 4h-.09a1.65 1.65 0 0 0-1.51 1z"/>',
    mail: '<rect x="3" y="5" width="18" height="14" rx="2"/><path d="M3 7l9 6 9-6"/>',
    globe: '<circle cx="12" cy="12" r="9"/><path d="M3 12h18M12 3a14 14 0 0 1 0 18M12 3a14 14 0 0 0 0 18"/>',
    headphones: '<path d="M4 15v-3a8 8 0 0 1 16 0v3"/><rect x="3.5" y="14" width="4" height="6" rx="1.5"/><rect x="16.5" y="14" width="4" height="6" rx="1.5"/>',
    type: '<path d="M4 7V4h16v3M9 20h6M12 4v16"/>',
    home: '<path d="M3 11l9-7 9 7"/><path d="M5 10v10h14V10"/><path d="M10 20v-5h4v5"/>',
    layout: '<rect x="3" y="4" width="18" height="16" rx="2"/><path d="M3 9h18M3 16h18"/>',
    bug: '<rect x="8" y="7" width="8" height="12" rx="4"/><path d="M12 7V5M9 5l1 2M15 5l-1 2M4 11h4M16 11h4M4 17l4-2M20 17l-4-2"/>',
    user: '<circle cx="12" cy="8" r="4"/><path d="M4 21a8 8 0 0 1 16 0"/>',
    users: '<circle cx="9" cy="8" r="3.5"/><path d="M2.5 20a6.5 6.5 0 0 1 13 0"/><path d="M16 4.5a3.5 3.5 0 0 1 0 7M18 14a6.5 6.5 0 0 1 3.5 6"/>',
    database: '<ellipse cx="12" cy="5.5" rx="7.5" ry="2.5"/><path d="M4.5 5.5v13c0 1.4 3.4 2.5 7.5 2.5s7.5-1.1 7.5-2.5v-13"/><path d="M4.5 12c0 1.4 3.4 2.5 7.5 2.5s7.5-1.1 7.5-2.5"/>',
    file: '<path d="M14 3H7a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2V8z"/><path d="M14 3v5h5M9 13h6M9 17h4"/>',
    chart: '<path d="M4 20V10M10 20V4M16 20v-7M3 20h18"/>',
    book: '<path d="M4 5.5A1.5 1.5 0 0 1 5.5 4H11v15H5.5A1.5 1.5 0 0 0 4 20.5z"/><path d="M20 5.5A1.5 1.5 0 0 0 18.5 4H13v15h5.5a1.5 1.5 0 0 1 1.5 1.5z"/>',
    list: '<path d="M8 6h12M8 12h12M8 18h12"/><circle cx="4" cy="6" r=".8"/><circle cx="4" cy="12" r=".8"/><circle cx="4" cy="18" r=".8"/>',
    edit: '<path d="M4 20h4L19 9l-4-4L4 16z"/><path d="M13.5 6.5l4 4"/>',
    inbox: '<path d="M3 13l3-8h12l3 8v6H3z"/><path d="M3 13h5l1 2h6l1-2h5"/>',
    phone: '<rect x="7" y="2.5" width="10" height="19" rx="2"/><path d="M11 18.5h2"/>',
    speaker: '<path d="M11 5L6 9H3v6h3l5 4z"/><path d="M15.5 8.5a5 5 0 0 1 0 7M18.5 5.5a9 9 0 0 1 0 13"/>',
    search: '<circle cx="11" cy="11" r="6.5"/><path d="M16 16l4 4"/>',
    lock: '<rect x="5" y="11" width="14" height="10" rx="2"/><path d="M8 11V7a4 4 0 0 1 8 0v4"/>',
    key: '<circle cx="8" cy="14" r="4"/><path d="M11 11l9-9M16 6l3 3M14 8l2 2"/>',
    monitor: '<rect x="3" y="4" width="18" height="12" rx="2"/><path d="M8 20h8M12 16v4"/>',
    rocket: '<path d="M12 15l-3-3a13 13 0 0 1 9-9c0 4-1.5 7-6 9z"/><path d="M9 12H5l2-4h4M12 15v4l4-2v-4"/><path d="M6 16c-1.5 1-2 3-2 4 1 0 3-.5 4-2"/>',
    alert: '<path d="M12 4l9 16H3z"/><path d="M12 10v4.5M12 17.5v.01"/>',
    shield: '<path d="M12 3l8 3v6c0 5-3.5 8-8 9-4.5-1-8-4-8-9V6z"/>',
    folder: '<path d="M3 6.5A1.5 1.5 0 0 1 4.5 5H9l2 2h8.5A1.5 1.5 0 0 1 21 8.5v9a1.5 1.5 0 0 1-1.5 1.5h-15A1.5 1.5 0 0 1 3 17.5z"/>',
    tag: '<path d="M3 12V4h8l10 10-8 8z"/><circle cx="7.5" cy="8.5" r="1.2"/>',
    pin: '<path d="M9 3h6l-1 6 4 4H6l4-4z"/><path d="M12 13v8"/>',
    trend: '<path d="M3 17l6-6 4 4 8-8"/><path d="M15 7h6v6"/>',
    ban: '<circle cx="12" cy="12" r="9"/><path d="M5.6 5.6l12.8 12.8"/>',
    receipt: '<path d="M6 3h12v18l-3-2-3 2-3-2-3 2z"/><path d="M9 8h6M9 12h6M9 16h3"/>',
    server: '<rect x="3" y="4" width="18" height="7" rx="1.5"/><rect x="3" y="13" width="18" height="7" rx="1.5"/><path d="M7 7.5h.01M7 16.5h.01"/>',
    eye: '<path d="M2 12s3.5-7 10-7 10 7 10 7-3.5 7-10 7S2 12 2 12z"/><circle cx="12" cy="12" r="3"/>',
    pages: '<path d="M8 3h9a2 2 0 0 1 2 2v13"/><rect x="4" y="6" width="12" height="15" rx="2"/>',
    megaphone: '<path d="M3 10v4h3l7 4V6L6 10z"/><path d="M16 9a4 4 0 0 1 0 6"/>',
    map: '<path d="M9 4L3 6v14l6-2 6 2 6-2V4l-6 2z"/><path d="M9 4v14M15 6v14"/>',
    zap: '<path d="M13 2L4 14h7l-1 8 9-12h-7z"/>',
    brain: '<path d="M9 4a3 3 0 0 0-3 3 3 3 0 0 0-2 5 3 3 0 0 0 2 5 3 3 0 0 0 3 3h0a3 3 0 0 0 3-3V7a3 3 0 0 0-3-3z"/><path d="M15 4a3 3 0 0 1 3 3 3 3 0 0 1 2 5 3 3 0 0 1-2 5 3 3 0 0 1-3 3 3 3 0 0 1-3-3"/>',
    ticket: '<path d="M3 8a2 2 0 0 0 2-2h14a2 2 0 0 0 2 2v2a2 2 0 0 0 0 4v2a2 2 0 0 0-2 2H5a2 2 0 0 0-2-2v-2a2 2 0 0 0 0-4z"/><path d="M14 6v12" stroke-dasharray="2 2"/>',
    bot: '<rect x="4" y="8" width="16" height="12" rx="3"/><path d="M12 4v4M9 13h.01M15 13h.01M9 17h6"/>',
    send: '<path d="M21 3L10 14M21 3l-7 18-4-7-7-4z"/>',
    flask: '<path d="M9 3h6M10 3v6l-5 9a2 2 0 0 0 1.7 3h10.6a2 2 0 0 0 1.7-3l-5-9V3"/><path d="M7 15h10"/>',
    mic: '<rect x="9" y="3" width="6" height="11" rx="3"/><path d="M5 11a7 7 0 0 0 14 0M12 18v3"/>',
    ruler: '<path d="M3 17L17 3l4 4L7 21z"/><path d="M7 13l2 2M10 10l2 2M13 7l2 2"/>',
    books: '<path d="M4 4h4v16H4zM10 4h4v16h-4z"/><path d="M16 5l3.5-1 3 15.5-3.5 1z"/>',
    image: '<rect x="3" y="4" width="18" height="16" rx="2"/><circle cx="9" cy="10" r="2"/><path d="M21 16l-5-5-9 9"/>',
    upload: '<path d="M12 15V3M7 8l5-5 5 5"/><path d="M4 15v4a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2v-4"/>',
    link: '<path d="M10 13a5 5 0 0 0 7.5.5l3-3a5 5 0 0 0-7-7l-1.7 1.7"/><path d="M14 11a5 5 0 0 0-7.5-.5l-3 3a5 5 0 0 0 7 7l1.7-1.7"/>',
    flame: '<path d="M12 3c1 4 6 6 6 11a6 6 0 0 1-12 0c0-3 2-4 2-7 2 1 3 3 3 5 1-2 1-6 1-9z"/>',
    sunrise: '<path d="M3 18h18M6 14a6 6 0 0 1 12 0M12 3v4M5 8l1.5 1.5M19 8l-1.5 1.5"/>',
    flag: '<path d="M5 21V4M5 4h12l-2 4 2 4H5"/>',
    compass: '<circle cx="12" cy="12" r="9"/><path d="M15.5 8.5l-2 5-5 2 2-5z"/>',
    chat: '<path d="M5 4h14a2 2 0 0 1 2 2v9a2 2 0 0 1-2 2h-7l-5 4v-4H5a2 2 0 0 1-2-2V6a2 2 0 0 1 2-2z"/><path d="M8 9h8M8 13h5"/>',
    hourglass: '<path d="M6 3h12M6 21h12M7 3v4l5 5 5-5V3M7 21v-4l5-5 5 5v4"/>',
    stopwatch: '<circle cx="12" cy="13.5" r="7.5"/><path d="M12 9.5v4l2.5 2M10 3h4M12 3v3"/>',
    play: '<path d="M7 4.5l12 7.5-12 7.5z"/>',
    target: '<circle cx="12" cy="12" r="9"/><circle cx="12" cy="12" r="5"/><circle cx="12" cy="12" r="1"/>',
    wifiOff: '<path d="M3 3l18 18M5 12.5a10 10 0 0 1 4-2.4M19 12.5a10 10 0 0 0-5-2.7M8.5 16a5 5 0 0 1 7 0M2 9a15 15 0 0 1 4.5-2.8M22 9a15 15 0 0 0-11-4M12 19.5v.01"/>',
    wrench: '<path d="M14.7 6.3a4 4 0 0 0 5 5L11 20a2.8 2.8 0 0 1-4-4z"/><path d="M14.7 6.3L17 4a5 5 0 0 1 3 3l-2.5 2.4"/>',
    download: '<path d="M12 3v12M7 10l5 5 5-5"/><path d="M4 15v4a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2v-4"/>',
    refresh: '<path d="M20 11a8 8 0 0 0-14.5-3.5L3 10M4 13a8 8 0 0 0 14.5 3.5L21 14"/><path d="M3 5v5h5M21 19v-5h-5"/>',
    check: '<circle cx="12" cy="12" r="9"/><path d="M8 12.5l2.7 2.7L16 9.5"/>',
  };
  const EMOJI_TO_ICON = {
    '⚙️': 'gear', '⚙': 'gear', '✉️': 'mail', '🌐': 'globe', '🎧': 'headphones', '🎨': 'type', '🏠': 'home', '🏡': 'layout',
    '🐞': 'bug', '👤': 'user', '👥': 'users', '💾': 'database', '📄': 'file', '📊': 'chart', '📖': 'book', '📜': 'list',
    '📝': 'edit', '📬': 'inbox', '📲': 'phone', '🔊': 'speaker', '🔍': 'search', '🔎': 'search', '🔐': 'lock', '🔑': 'key',
    '🖥️': 'monitor', '🖥': 'monitor', '🚀': 'rocket', '🚨': 'alert', '🛡️': 'shield', '📂': 'folder', '📁': 'folder',
    '🏷️': 'tag', '📌': 'pin', '📈': 'trend', '🚫': 'ban', '🧾': 'receipt', '🗄️': 'server', '👀': 'eye', '👁️': 'eye',
    '📑': 'pages', '📢': 'megaphone', '📱': 'phone', '🗺️': 'map', '⚡': 'zap', '🧠': 'brain', '🎟️': 'ticket', '🤖': 'bot',
    '📨': 'send', '🧪': 'flask', '🎙️': 'mic', '📏': 'ruler', '📚': 'books', '🖼️': 'image', '📤': 'upload', '🔗': 'link',
    '⚠️': 'alert', '🔥': 'flame', '🌅': 'sunrise', '🚩': 'flag', '🧭': 'compass',
    '💬': 'chat', '⏳': 'hourglass', '⌛': 'hourglass', '⏱️': 'stopwatch', '▶️': 'play', '🎯': 'target', '✅': 'check',
    '📶': 'wifiOff', '🔒': 'lock', '🛠️': 'wrench', '📥': 'download', '🔄': 'refresh',
  };
  function uiIconSvg(name, size = 18) {
    const d = UI_ICON_PATHS[name];
    if (!d) return '';
    return `<svg class="ui-icon" width="${size}" height="${size}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true" focusable="false">${d}</svg>`;
  }
  const ICON_SLOT_SEL = '.admin-nav-icon, .config-card-icon, .analytics-card-icon, .card-icon, .suggest-section-icon, .panel-placeholder-icon, .status-icon, .install-card-icon, .modal-icon, .active-file-icon, .placeholder-icon, .search-result-file-icon, .admin-palette-icon, .admin-side-brand > span[aria-hidden], .admin-search-btn > span[aria-hidden]';
  // 按鈕文字開頭的 emoji（「📥 匯出 CSV」「🔄 重新整理」）也換成線條圖示，後面的字不動
  const ICON_BTN_SEL = '.modal-btn, .action-btn';
  const LEAD_EMOJI = /^\s*(\p{Extended_Pictographic}\uFE0F?)\s*(?=\S)/u;
  function swapButtonIcon(btn) {
    const t = btn.firstChild;
    if (!t || t.nodeType !== 3) return;
    const m = LEAD_EMOJI.exec(t.data), name = m && EMOJI_TO_ICON[m[1]];
    if (!name) return;
    t.data = t.data.slice(m[0].length);
    t.before(document.createRange().createContextualFragment(uiIconSvg(name, 16)));
    btn.classList.add('has-lead-icon');
  }
  function swapEmojiIcons(root) {
    if (!root || !root.querySelectorAll) return;
    if (root.matches && root.matches(ICON_BTN_SEL)) swapButtonIcon(root);
    root.querySelectorAll(ICON_BTN_SEL).forEach(swapButtonIcon);
    const slots = root.matches && root.matches(ICON_SLOT_SEL) ? [root] : [];
    root.querySelectorAll(ICON_SLOT_SEL).forEach(el => slots.push(el));
    for (const el of slots) {
      if (el.firstElementChild) continue;
      const emoji = (el.textContent || '').trim();
      const name = EMOJI_TO_ICON[emoji];
      if (!name) continue;
      el.dataset.emoji = emoji; // 換成 SVG 後就沒有文字了；後台搜尋清單要靠它知道是哪個圖示
      const big = el.classList.contains('modal-icon') ? 22 : (el.classList.contains('placeholder-icon') || el.classList.contains('panel-placeholder-icon')) ? 28 : 18;
      el.innerHTML = uiIconSvg(name, big);
      el.classList.add('has-ui-icon');
    }
  }
  function setupEmojiIconSwap() {
    swapEmojiIcons(document.body);
    // 經名膠囊、側欄（搜尋提示、結果）、後台會重畫：只看這幾區新加進來的節點
    const mo = new MutationObserver((recs) => {
      for (const r of recs) r.addedNodes.forEach(n => {
        if (n.nodeType === 1) swapEmojiIcons(n);
        else if (n.nodeType === 3 && r.target.matches(ICON_BTN_SEL)) swapButtonIcon(r.target); // 按鈕換字（「⏳ 重建中…」）
      });
    });
    const watch = (el) => { if (el && !el.dataset.iconWatch) { el.dataset.iconWatch = '1'; mo.observe(el, { childList: true, subtree: true }); } };
    ['headerActiveFile', 'sidebar', 'adminShell', 'userSettingsOverlay'].forEach(id => watch($(id)));
    // 後台 HTML 延遲載入（lazy-admin-shell.js）：放回頁面時換掉圖示，之後也盯著它
    if (!$('adminShell')) {
      new MutationObserver((recs, self) => {
        const shell = $('adminShell');
        if (!shell) return;
        self.disconnect();
        swapEmojiIcons(shell.closest('.modal-overlay') || shell);
        watch(shell);
      }).observe(document.body, { childList: true });
    }
  }

    /** 一個 emoji 對應的線條圖示；沒有對應時照原樣回傳。 */
    const iconHtml = (emoji, size) => uiIconSvg(EMOJI_TO_ICON[emoji], size) || emoji;

    return { setupEmojiIconSwap, swapEmojiIcons, iconHtml, ICON_SLOT_SEL };
  }

  const api = { create };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.MdwUiIcons = api;
})(typeof window !== 'undefined' ? window : globalThis);
