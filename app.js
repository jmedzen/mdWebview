/* ================================================================
   mdWebview — Application Logic (app.js)
   Tree · Viewer · Search · Theme · Dict · Admin

   ── 段落索引（Section Map）─────────────────────────────────────
   §0  Globals & State           LRU cache, Web Worker, state{}
   §1  Init & Boot Hooks         loadSettings, initUI, URL params
   §2  Site Name & Footer        updateSiteNameUI, updateWelcomeFooter
   §3  Suggest List              → suggest-list.js
   §4  Home                      → home-page.js（首頁）、home-share.js（每日經句分享、早安圖）
   §5  File Tree                 loadTree, sortTree, filter（畫樹 → file-tree.js）
   §6  Markdown Viewer           openFile, virtualized rendering, footnotes
   §6.5 Media Lightbox           → media-lightbox.js（獨立檔案；這裡只留轉接）
   §7  Wikilink Resolver         → wikilinks.js
   §8  Table of Contents         buildToc, renderToc, scrollSpy
   §9  Global Search             doSearch, renderSearchResults
   §8b Search Results Page       → search-view.js（主閱讀區的全文搜尋結果頁）
   §10 Dictionary Sidebar        dictPanel, prefix/fulltext lookup
   §11 In-Page Search (Ctrl+F)   → page-search.js
   §12 Theme                     applyTheme, persistTheme
   §13 Font Size                 changeFontSize, persistFontSize
   §14 Text/Layout Preferences   textAlign, lineHeight, maxWidth, readProgress
   §14b Library Sync             → library-sync-client.js（書籤與歷程跨裝置同步）
   §15 Recent Files              → library-lists.js（最近閱讀列表）
   §16 Toast Notifications       → toast.js
   §16.5 PWA Install Prompt      → pwa-install.js
   §17 Bookmarks                 → library-lists.js（加入書籤、書籤列表）
   §17d Listen Catalog           → listen-view.js（聽經目錄）
   §17e Folder Overview          → folder-view.js（資料夾總覽）
   §17f Reader Footer            → reader-footer.js（卷終頁尾）
   §18 Read Progress             autoSaveProgress, restoreProgress
   §18.5 Preferences Backup      → prefs-backup.js
   §19 Sidebar Resize            → panel-resize.js
   §20 Event Listeners           setupEventListeners — click, popstate wiring（全站快捷鍵 → global-keys.js）
   §20a Keyboard Avoidance       → keyboard-avoid.js（iOS 螢幕鍵盤避讓）
   §21 Admin Panel               settings UI, analytics, logs
       §21.1 面板開關與髒值追蹤      closeAdminModal, setAdminDirty
       §21.2 帳號與設定維護          password, backup/restore, diagnostics
       §21.3 流量趨勢圖繪製          computeNiceScale, monotonePath
       §21.4 硬體監控儀表板          loadHardwareStats, renderHardwareDashboard
       §21.5 日誌與流量報表          fetchAdminLogs, renderAdminAnalytics
       §21.6 設定表單與 SEO          setupAdminTabEvents, loadSeoSettings
       §21.7 使用者帳號              → account-ui.js（登入／註冊、我的帳號）、notes-panel.js（書籤與歷程抽屜）、admin-accounts.js（後台）
       §21.8 朗讀（TTS）後台         → admin-tts.js
   §22 Utilities                 escHtml, formatDate, helpers（介面圖示、快捷鍵一覽、手機分頁列 → ui-icons.js、shortcuts-help.js、mobile-tab-bar.js）
   §23 Boot Entry                DOMContentLoaded → init()

   ── 拆出去的獨立檔案（index.html 在 app.js 之前載入）──────────────
   toast.js            通知訊息（原 §16）
   wikilinks.js        維基連結 [[ ]]（原 §7）
   update-watcher.js   新版本偵測（原 §16.4）
   page-search.js      頁內搜尋 Ctrl+F（原 §11）
   media-lightbox.js   圖片燈箱（原 §6.5）
   admin-tts.js        後台：朗讀（TTS）與讀音校正（原 §21.8、§21.8b）
   admin-listen.js     後台：聽經目錄（原 §21.9）
   admin-accounts.js   後台：使用者、帳號系統、第三方登入、寄信、報表信（原 §21.7 後半）
   admin-overview.js   後台：總覽、狀態燈預載（原 §21.6）
   admin-monitor.js    後台：SVG 圖表工具、硬體監控、需求熱度（原 §21.3、§21.4）
   admin-analytics.js  後台：記錄、數據分析（原 §21.5）
   admin-search.js     後台：⌘K 搜尋（原 §21.6）
   admin-settings.js   後台：文章挑選、分享預覽、Sitemap、推薦清單、分享卡、每日一句（原 §21.6）
   admin-seo.js        後台：SEO 分頁（原 §21.6）
   admin-errors.js     後台「近期錯誤」頁（app.js 用 adminErrors() 建立）
   admin-announce.js   後台：公告說明文章（首頁公告點進去的文章；app.js 用 adminAnnounce() 建立）
   admin-sutra-names.js 後台「經名對照」頁：常用經名對照表（app.js 用 adminSutraNames() 建立）（新功能）
   admin-feedback.js   後台「讀者回饋」頁：建議／問題回報清單、標記已處理（app.js 用 adminFeedback() 建立）（新功能）
   error-report.js     讀者端錯誤回報（<head> 最先載入）
   pwa-install.js      PWA 安裝引導（原 §16.5）
   home-page.js        首頁（原 §4）
   home-lotus.js       首頁封面：站名大字與每日三色蓮花（新功能）
   home-share.js       每日經句換一句、分享早安圖、選字製作早安圖（原 §4 後半）
   search-view.js      全文搜尋結果頁（原 §8b）
   search-dict.js      全文搜尋結果頁的「辭典詞條」：每部辭典最多五條（/api/dict-hits）（新功能）
   library-sync-client.js  書籤與歷程跨裝置同步（原 §14b；合併規則在 library-sync.js）
   folder-view.js      資料夾總覽（原 §17e）
   file-tree.js        側欄檔案樹的畫樹、展開摺疊、找列（原 §5 一部分；資料夾展開才畫下一層）
   lazy-admin-shell.js        後台畫面（HTML）延遲載入：首頁不送後台 HTML，打開後台才抓 /admin-shell.html
   reader-footer.js    卷終頁尾（原 §17f）
   related-sites.js    相關網站（首頁頁尾、卷終最後一行）
   section-label.js    劃線與紀錄的所在科／小標題（本篇筆記、今日複習；只記本機）
   read-map.js         每一篇讀到幾 %；總目錄頁加每講進度與「繼續讀」
   read-map-sync.js    每一篇的進度跟著帳號走（POST /api/me/read-map）
   reading-paths.js    入門次第：站長排的讀經路線，首頁顯示進度與「下一篇」
   sutra-names.js      常用經名找本經（首頁、側欄）與「相關經論」（卷終、經文資訊）（新功能）
   simple-mode.js      簡易模式（大字、大按鈕首頁與閱讀頁）與字級的級距（新功能）
   first-choice.js     第一次開首頁先選「大字簡易版」或「完整版」（新功能）
   user-guide.js       「使用說明」入口：右上角選單與首頁頁尾，經藏最上層有指南檔時才顯示（新功能）
   bone-link.js        通往白骨觀 3D 骨骼頁 /bones 的入口：《禪祕要法經》經名下、選到骨名時（新功能；頁面本身是 bone-view.js 等，不在這裡載入）
   term-card.js        名相小卡：選一個詞時，選字小選單上方的辭典釋義開頭與讀音（/api/term-card）
   listen-view.js      聽經目錄（原 §17d）
   prefs-backup.js     偏好設定匯出／匯入（原 §18.5）
   suggest-list.js     首頁推薦清單（原 §3）
   library-lists.js    最近閱讀與書籤列表（原 §15、§17）
   panel-resize.js     側欄拖拉寬度（原 §19）
   keyboard-avoid.js   iPad／iPhone 螢幕鍵盤避讓（原 §20a）
   ui-icons.js         介面線條圖示（原 §22 一段）
   shortcuts-help.js   鍵盤快捷鍵一覽（原 §22 一段）
   feedback-ui.js      使用者選單「意見回饋」：登入的使用者送建議／問題回報（新功能）
   footnote-peek.js    註腳就地預覽：點註號開卡片／底部面板、滑過預覽、到篇末（原 §20 註腳點擊一段）
   reading-font.js     字型切換：明體、黑體、楷體（右上角選單第一層；罕見字由 mdRare 補字）（新功能）
   cite-copy.js        選字「複製（附出處）」：引用複製面板，選項與格式同 CBETA 線上閱讀（POST /api/cite）（新功能）
   notes-export.js     筆記篩選與匯出：顏色／有筆記／日期篩選，匯出或列印這一篇、全部，依科判分組（新功能）
   global-keys.js      全站鍵盤快捷鍵：Esc 逐層關閉、Ctrl/⌘ F、字級、後台 ⌘K／⌘S、Alt D／B／PageUp／PageDown、單鍵總開關（原 §20 一段）
   mobile-tab-bar.js   手機底部分頁列（原 §22 一段）
   abide.js            安住一境：讀經、靜坐與計時，含原本的專注模式（新功能；專注模式原 §20 一段）
   title-card.js       經名與小卡
   numbered-outline.js 數字科號的大綱：深過六層、寫成粗體的科也列進大綱與心智圖（新功能，伺服器共用）
   split-view.js       對讀：左右或上下同時開兩篇或三篇，第二篇起是同站內嵌頁（新功能）
   split-menu.js       對讀：每一篇的「⋯」選單、兩篇同一品的比對（新功能）
   split-search.js     對讀：頁內搜尋找一篇或兩篇一起找（新功能）
   split-side.js       對讀：左側欄（大綱、科判、檔案樹）跟著正在讀的那一篇（新功能）
   html-page.js        互動網頁（檔名結尾 .page.html）：放進隔離的內嵌頁原樣打開（新功能）
   a11y-extra.js       螢幕閱讀器補強：「跳到內文」連結、手機左側抽屜開著時背後 inert 與焦點（新功能）
   highlight-ui.js     劃重點與筆記：劃線、筆記編輯、頁邊記號、我的筆記搜尋（原 §17b）
   notes-panel.js      本篇筆記側欄與書籤／歷程抽屜（原 §17b 後段、§21.7 中段）
   tts-player.js       朗讀播放器、離線整篇與段落（原 §17c）
   account-ui.js       登入、註冊、我的帳號、右上角整合選單（原 §21.7 前半）
   review-cards.js     今日複習：首頁複習卡、手機全螢幕複習（排程存在劃線上，隨劃線同步）
   search-input-clear.js  側欄全文搜尋框的 ✕ 清除鈕（新功能）
   boot-doc.js         從連結開經時經文先行（在 <head> 執行；新功能）
   lazy-scripts.js     少用的程式（心智圖、早安圖、接檔）等畫面出現後才載入（新功能）
   mindmap-explain.js  心智圖解釋欄：框下「解釋 N 字」、桌機右欄／手機底部抽屜讀全文（新功能，由 kepan-mindmap.js 建立）
   kepan-sidebar.js、kepan-mindmap.js、highlights.js、share-card.js、library-sync.js
   拆檔規則：ARCHITECTURE.md「前端拆檔」
   ================================================================ */

(function () {
  'use strict';

  // ── Per-document scan gates (O(n²) defense) ──────────────────────────────
  // Mirrors render-worker.js / md-worker.js: marked calls each extension's
  // start(src) on every tokenization step, passing the ENTIRE remaining suffix,
  // so an unconditional indexOf is O(n²) in document length. Gate per document
  // so marker-free documents skip the scan entirely. See render-worker.js for
  // the CPU-profile measurements.
  let _scanEq = false;
  let _scanDollar = false;
  let _scanDollar2 = false;

  function setScanGates(text) {
    _scanEq = text.indexOf('==') !== -1;
    _scanDollar = text.indexOf('$') !== -1;
    _scanDollar2 = text.indexOf('$$') !== -1;
  }

  // ═══════════════════════════════════════════════════════════
  // §0 GLOBALS & STATE (LRU cache, Web Worker, state{})
  // ═══════════════════════════════════════════════════════════

  // ── LocalStorage Key 常數池 (Centralized Storage Keys) ───
  const STORAGE_KEYS = {
    THEME: 'mdWebview-user-theme',
    FONT_SIZE: 'mdWebview-user-fontsize',
    TEXT_ALIGN: 'mdWebview-user-textalign',
    HL_STYLE: 'mdWebview-user-hlstyle',
    LINE_HEIGHT: 'mdWebview-user-lineheight',
    MAX_WIDTH: 'mdWebview-user-maxwidth',
    // 桌面版閱讀寬度（每行字數段位 id，見 DESKTOP_WIDTH_PRESETS）。與手機分開存，
    // 手機仍沿用 MAX_WIDTH 的百分比值，互不影響。
    MAX_WIDTH_DESKTOP: 'mdWebview-user-maxwidth-desktop',
    AUTO_S2T: 'mdWebview-auto-s2t',
    // 繁／簡顯示：'hant'（繁體，預設）或 'hans'（簡體）。i18n/boot.js 也直接讀這個鍵。
    DISPLAY_SCRIPT: 'mdWebview-display-script',
    READ_PROGRESS_ENABLED: 'mdWebview-user-readprogress',
    LAST_READ_PROGRESS: 'mdWebview-last-read-progress',
    RECENT_FILES: 'mdWebview-user-recentfiles',
    BOOKMARKS: 'mdWebview-user-bookmarks',
    LIBRARY_PREFS: 'mdWebview-user-library',
    ADMIN_TOKEN: 'mdWebview-admin-token',
    ADMIN_TZ: 'mdWebview-admin-tz',
    DICT_FILE_ORDER: 'mdWebview-dict-file-order',
    DICT_FILE_SELECT: 'mdWebview-dict-selected',
    DICT_HISTORY: 'mdWebview-dict-history',
    FORCE_FULL: 'mdWebview-force-full',
    SEARCH_MODE: 'mdWebview-search-mode',
    ANNOUNCEMENT_ACK: 'mdWebview-announcement-modal-ack',
    HOME_NOTICE_DISMISSED: 'mdWebview-home-notice-dismissed',
    // 安裝引導狀態。DISMISSED 存「以後再說」的時間戳（用來算靜默期），
    // INSTALLED 存 '1'（一旦安裝就永久不再提）。
    INSTALL_DISMISSED: 'mdWebview-install-dismissed',
    INSTALL_INSTALLED: 'mdWebview-install-done',
    SYNC_META: 'mdWebview-sync-meta',
    // 劃重點（每處一筆，隨書籤同步）與「找不到原處」的標記（只存本機）
    HIGHLIGHTS: 'mdWebview-user-highlights',
    HIGHLIGHTS_LOST: 'mdWebview-highlights-lost',
    // 今日複習：今天這一輪挑了哪幾則、做到哪裡（只存本機；排程本身存在劃線上，隨劃線同步）
    REVIEW_TODAY: 'mdWebview-review-today',
    // 朗讀偏好：{ voice, rate, follow, shortcuts, exact }
    TTS_PREFS: 'mdWebview-tts-prefs',
    // 下載以離線收聽的經文：{ '<音色>|<路徑>': { shas, bytes, at } }
    TTS_OFFLINE: 'mdWebview-tts-offline',
    // 存成離線朗讀的段落（選一段經文；只存在這台裝置）：[{ id, path, voice, a, b, line, endLine, n, shas, bytes, … }]
    TTS_PASSAGES: 'mdWebview-tts-passages',
    // 下載到一半（取消、失敗、關掉分頁）已存進離線快取的音檔：{ '<鍵>': { shas, at } }，留 7 天供補下載沿用，過期由孤兒掃除刪掉
    TTS_OFFLINE_PARTIAL: 'mdWebview-tts-offline-partial',
    // 最後一次拿到的朗讀狀態（音色清單）：斷網開機時朗讀鈕才不會整個消失
    TTS_STATUS_LAST: 'mdWebview-tts-status-last',
    TTS_RESUME: 'mdWebview-tts-resume',          // 朗讀：每篇上次聽到哪一句（「從上次位置繼續」）
    LISTEN_PROGRESS: 'mdWebview-listen-progress', // 聽經目錄：每部經上次聽到哪裡、聽完哪些品
    LISTEN_PREFS: 'mdWebview-listen-prefs'       // 聽經目錄：點一品後讀到經末或只讀這品
  };

  // ── 安全 LocalStorage 存取工具 (Safe Storage Helper) ───────
  const storage = {
    get: (key, fallback = null) => {
      try {
        const val = localStorage.getItem(key);
        return val !== null ? val : fallback;
      } catch (_) {
        return fallback;
      }
    },
    set: (key, val) => {
      try {
        localStorage.setItem(key, String(val));
        return true;
      } catch (_) {
        return false;
      }
    },
    remove: (key) => {
      try {
        localStorage.removeItem(key);
        return true;
      } catch (_) {
        return false;
      }
    },
    getJson: (key, fallback = null) => {
      try {
        const val = localStorage.getItem(key);
        if (!val) return fallback;
        const parsed = JSON.parse(val);
        return parsed !== null && parsed !== undefined ? parsed : fallback;
      } catch (_) {
        return fallback;
      }
    },
    setJson: (key, val) => {
      try {
        localStorage.setItem(key, JSON.stringify(val));
        return true;
      } catch (_) {
        return false;
      }
    }
  };

  const appConfig = window.__APP_CONFIG__ || {};
  const userFont = storage.get(STORAGE_KEYS.FONT_SIZE);
  const userTheme = storage.get(STORAGE_KEYS.THEME);
  const userAlign = storage.get(STORAGE_KEYS.TEXT_ALIGN);
  const userHlStyle = storage.get(STORAGE_KEYS.HL_STYLE);
  const userLineHeight = storage.get(STORAGE_KEYS.LINE_HEIGHT);
  const userMaxWidth = storage.get(STORAGE_KEYS.MAX_WIDTH);
  const userMaxWidthDesktop = storage.get(STORAGE_KEYS.MAX_WIDTH_DESKTOP);

  // ── 桌面版閱讀寬度：以「每行字數」為單位 ───
  // 寬度 = 字數 × 內文字級 + 左右 padding（.content-wrapper 桌面 48px × 2），
  // 因此使用者調整字級時，每行字數維持不變。'full' = 撐滿閱讀區。
  const DESKTOP_WIDTH_PAD_PX = 96;
  const DESKTOP_WIDTH_PRESETS = [
    { id: 'cpl32', chars: 32, label: '窄', legacy: '680px' },
    { id: 'cpl40', chars: 40, label: '標準', legacy: '800px' },
    { id: 'cpl48', chars: 48, label: '寬', legacy: '1000px' },
    { id: 'cpl58', chars: 58, label: '特寬', legacy: '1000px' },
    { id: 'full', chars: 0, label: '全寬', legacy: '100%' }
  ];
  const DESKTOP_WIDTH_DEFAULT = 'cpl40';
  // 舊版桌面 px 段位 → 新段位（依原本的窄/中/寬順序對應）
  // 2026-12：寬 50→48、特寬 64→58 字，已存的舊段位 id 對應到新段位
  const LEGACY_DESKTOP_WIDTH_MAP = {
    '680px': 'cpl32', '800px': 'cpl40', '1000px': 'cpl48', '100%': 'full',
    cpl50: 'cpl48', cpl64: 'cpl58'
  };

  /**
   * 將任何桌面寬度值（新段位 id、舊版 px / 百分比）正規化為段位 id。
   * 非舊版段位的 px 值以 16px 字級換算字數，取最接近的段位；百分比（手機值）一律回到預設。
   */
  function normalizeDesktopMaxWidth(value) {
    if (typeof value !== 'string' || !value) return DESKTOP_WIDTH_DEFAULT;
    const v = value.trim();
    if (DESKTOP_WIDTH_PRESETS.some(p => p.id === v)) return v;
    if (LEGACY_DESKTOP_WIDTH_MAP[v]) return LEGACY_DESKTOP_WIDTH_MAP[v];
    const m = /^(\d+(?:\.\d+)?)px$/.exec(v);
    if (m) {
      const chars = (parseFloat(m[1]) - DESKTOP_WIDTH_PAD_PX) / 16;
      let best = DESKTOP_WIDTH_DEFAULT;
      let bestDiff = Infinity;
      DESKTOP_WIDTH_PRESETS.forEach(p => {
        if (!p.chars) return;
        const diff = Math.abs(p.chars - chars);
        if (diff < bestDiff) { bestDiff = diff; best = p.id; }
      });
      return best;
    }
    return DESKTOP_WIDTH_DEFAULT;
  }

  /** 段位 id → --content-max-width 的 CSS 值 */
  function desktopMaxWidthCss(id) {
    const preset = DESKTOP_WIDTH_PRESETS.find(p => p.id === id)
      || DESKTOP_WIDTH_PRESETS.find(p => p.id === DESKTOP_WIDTH_DEFAULT);
    if (!preset.chars) return '100%';
    return `calc(var(--content-font-size, 16px) * ${preset.chars} + ${DESKTOP_WIDTH_PAD_PX}px)`;
  }
  const userReadProgress = storage.get(STORAGE_KEYS.READ_PROGRESS_ENABLED);

  /**
   * 判斷瀏覽器的主要語言是否為簡體中文。
   *
   * 站台的內文一律是繁體，簡體中文使用者讀起來會有落差，因此對他們預設開啟
   * 「簡繁字形一併比對」是合理的體貼，而不是自作主張——他們仍可在偏好設定裡
   * 隨手關掉。
   *
   * 判定只看主要語言（第一個），理由是一個只把 zh-CN 排在次要順位、主要
   * 語言其實是英文的使用者，預期看到的介面仍是英文語境，不該被套用轉換。
   *
   * 涵蓋的標籤：zh-CN、zh_CN、zh-Hans、zh-Hans-CN、zh-SG 等。zh-Hans 是
   * 「簡體中文」的語法標記，Chrome 在某些平台上會用它而非 zh-CN；zh-SG
   * （新加坡）官方用簡體，故一併視為簡體。
   *
   * @param {string} [lang] - 語言標籤，預設取 navigator.language
   * @returns {boolean}
   */
  function isSimplifiedChineseLocale(lang) {
    let tag = '';
    try {
      tag = String(lang !== undefined ? lang : (navigator.language || '')).toLowerCase();
    } catch (_) {
      return false;
    }
    if (!tag) return false;
    // 正規化分隔符：BCP 47 用 '-'，但部分舊環境或外掛會給 '_'
    tag = tag.replace(/_/g, '-');
    // 必須是中文語系，避免把 'zh' 之外的標籤誤判
    if (!/^zh\b/.test(tag)) return false;
    // 明確的簡體標記
    if (/-hans\b/.test(tag)) return true;
    if (/-cn\b/.test(tag)) return true;
    if (/-sg\b/.test(tag)) return true;
    // 裸 'zh' 不判定：無法區分繁簡，寧可維持站台原本的繁體預設
    return false;
  }

  /**
   * 首次造訪且瀏覽器語言為簡體中文時，自動開啟「簡繁字形一併比對」並寫入 localStorage。
   *
   * 只在「使用者從未表達過偏好」時介入：
   *   - 已有 AUTO_S2T 記錄（不論 true 或 false）→ 完全尊重，不再覆寫。
   *     這一點很重要：使用者若曾手動關掉，下次進站不該又被自動打開。
   *   - 沒有記錄且語言為簡體 → 寫入 'true'。
   *
   * 寫入 localStorage 而非只改記憶體狀態，是為了讓使用者的設定在重新整理、
   * 換分頁、以及之後的偏好備份匯出時都保持一致；否則「自動開啟」會變成每次
   * 載入都重新判斷，使用者手動關閉後仍會被再次開啟。
   *
   * @returns {boolean} 是否因此自動開啟
   */
  function maybeAutoEnableS2TFromLocale() {
    let existing = null;
    try {
      existing = storage.get(STORAGE_KEYS.AUTO_S2T);
    } catch (_) {
      return false;
    }
    // 使用者已經做過選擇，一律不覆寫。
    if (existing === 'true' || existing === 'false') return false;
    if (!isSimplifiedChineseLocale()) return false;
    try {
      storage.set(STORAGE_KEYS.AUTO_S2T, 'true');
    } catch (_) {
      return false;
    }
    return true;
  }

  // 必須在讀取 userAutoS2T 之前執行，否則 state 會沿用舊值。
  maybeAutoEnableS2TFromLocale();
  const userAutoS2T = storage.get(STORAGE_KEYS.AUTO_S2T);

  /**
   * 正規化繁簡顯示值。只接受 'hant'／'hans'，其餘（含舊備份檔的缺值）回傳 null。
   * @param {*} value
   * @returns {'hant'|'hans'|null}
   */
  function normalizeDisplayScript(value) {
    return value === 'hans' || value === 'hant' ? value : null;
  }

  /**
   * 首次造訪且瀏覽器語言為簡體中文時，自動切換為簡體顯示並寫入 localStorage。
   *
   * 與 maybeAutoEnableS2TFromLocale 同一套原則：
   *   - 已有 DISPLAY_SCRIPT 記錄（'hant' 或 'hans'）→ 完全尊重，不再覆寫。
   *     使用者切回繁體後，下次進站不該又被切成簡體。
   *   - 沒有記錄且語言為簡體 → 寫入 'hans'，並回傳 true 讓畫面顯示一次提示。
   *   - 沒有記錄且語言不是簡體 → 不寫入，維持預設繁體。日後瀏覽器語言改成
   *     簡體時仍會在第一次進站時判斷一次。
   *
   * @returns {boolean} 是否因此自動切換為簡體
   */
  function maybeAutoSelectDisplayScriptFromLocale() {
    let existing = null;
    try {
      existing = storage.get(STORAGE_KEYS.DISPLAY_SCRIPT);
    } catch (_) {
      return false;
    }
    if (normalizeDisplayScript(existing)) return false;
    if (!isSimplifiedChineseLocale()) return false;
    try {
      if (!storage.set(STORAGE_KEYS.DISPLAY_SCRIPT, 'hans')) return false;
    } catch (_) {
      return false;
    }
    return true;
  }

  // 必須在讀取 userDisplayScript 之前執行，理由同上。
  const displayScriptAutoSelected = maybeAutoSelectDisplayScriptFromLocale();
  const userDisplayScript = normalizeDisplayScript(storage.get(STORAGE_KEYS.DISPLAY_SCRIPT));

  function safeJsonParse(key, fallback) {
    const parsed = storage.getJson(key, fallback);
    return Array.isArray(parsed) ? parsed : fallback;
  }

  // ── Client Logger Utility ─────────────────────────────────
  const log = {
    info: (msg, ...args) => console.log(`%c[mdWebview]%c ${msg}`, 'color:#8b6b43;font-weight:bold', 'color:inherit', ...args),
    warn: (msg, ...args) => console.warn(`%c[mdWebview]%c ${msg}`, 'color:#d97706;font-weight:bold', 'color:inherit', ...args),
    // 不該發生的錯誤：除了主控台，也送到後台「近期錯誤」。斷網、伺服器回的錯誤（有 status）和使用者取消不送。
    error: (msg, ...args) => {
      console.error(`%c[mdWebview]%c ${msg}`, 'color:#dc2626;font-weight:bold', 'color:inherit', ...args);
      const err = args.find(a => a instanceof Error);
      if (err && window.mdwReportError && isUnexpectedError(err)) window.mdwReportError(err, { source: msg });
    }
  };

  function isUnexpectedError(err) {
    if (err.status || err.offline || err.name === 'AbortError' || err.name === 'NotAllowedError' || err.code === 20) return false;
    return !/Failed to fetch|NetworkError|Load failed|network connection|Internet connection|^HTTP \d/i.test(err.message || '');
  }

  function isMobileBrowser() {
    const ua = navigator.userAgent || '';
    const isMobileUA = /Android|webOS|iPhone|iPad|iPod|BlackBerry|IEMobile|Opera Mini/i.test(ua);
    const isSmallWidth = window.innerWidth <= 768;
    return isMobileUA || isSmallWidth;
  }

  const isMobile = isMobileBrowser();
  const isNarrowScreen = isMobileBrowser;

  function getTodayDateIso() {
    return new Date().toISOString().slice(0, 10);
  }

  // ── State ─────────────────────────────────────────────────
  /**
   * @typedef {Object} AppState
   * @description 前端全域應用狀態。所有 UI 狀態與快取集中於此，
   *              避免散落全域變數。透過直接屬性賦值更新（無 proxy）。
   *
   * ── 核心閱讀狀態 ──────────────────────────────────────────────
   * @property {string|null}  currentFile       - 當前開啟的檔案路徑（null = 首頁歡迎畫面）
   * @property {string}       currentTheme      - 主題 ID ('obsidian-dark'|'obsidian-light'|'solarized'|'zen'|'gruvbox'|'paper'|'moon'|'bamboo')
   * @property {number}       defaultFontSize   - 伺服器設定的預設字體大小（px），作為重置基準
   * @property {number}       fontSize          - 目前閱讀字體大小（px），使用者可調整
   * @property {string}       textAlign         - 文字對齊 ('justify'|'left')
   * @property {string}       hlStyle           - 劃線樣式 ('line' 底線｜'fill' 整字高亮)
   * @property {string}       lineHeight        - 行高倍數字串 ('1.6'|'1.8'|'2.0')
   * @property {string}       maxWidth          - 閱讀區最大寬度：手機為 CSS 百分比 ('85%'…'100%')；
   *                                               桌面為每行字數段位 id ('cpl32'|'cpl40'|'cpl48'|'cpl58'|'full')
   * @property {boolean}      autoReadProgress  - 是否自動記錄與恢復閱讀進度
   * @property {boolean}      autoS2T           - 搜尋時是否簡繁字形一併比對（預設 false；瀏覽器語言為
   *   簡體中文且使用者從未設定過時，首次造訪會自動開啟並寫入 localStorage）
   * @property {string}       displayScript     - 繁簡顯示 ('hant'|'hans'，預設 'hant'；規則同上，
   *   瀏覽器語言為簡體中文且從未設定過時，首次造訪自動切為 'hans' 並提示)
   * @property {boolean}      isMobile          - 是否為行動裝置（UA 或視窗寬度 <= 768px）
   *
   * ── 站台設定 ──────────────────────────────────────────────────
   * @property {string}       siteName          - 站台名稱（來自 config.settings.siteName，預設 'mdWebview'）
   *
   * ── 檔案系統 ──────────────────────────────────────────────────
   * @property {Array|null}   treeData          - 檔案樹資料（null = 尚未載入；由 /api/tree 回傳）
   * @property {string}       fileSort          - 檔案樹排序方式 ('name-asc'|'name-desc'|'modified-asc'|'modified-desc')
   * @property {Map}          fileSizes         - filePath → 檔案大小（bytes）的 Map，用於判斷是否需要虛擬化
   *
   * ── 歷史與書籤 ────────────────────────────────────────────────
   * @property {string[]}     recentFiles       - 最近開啟的檔案路徑列表（最多 20 筆，持久化於 localStorage）
   * @property {Object[]}     bookmarks         - 書籤物件列表（{path, title, line, ts}，持久化於 localStorage）
   *
   * ── 側邊欄 ────────────────────────────────────────────────────
   * @property {string}       sidebarTab        - 目前選中的側邊欄分頁 ('files'|'search'|'toc')
   * @property {boolean}      sidebarCollapsed  - 側邊欄是否已收合
   *
   * ── 頁內搜尋（Ctrl+F）──────────────────────────────────────────
   * @property {Object[]}     pageSearchMatches - 頁內搜尋命中節點列表
   * @property {number}       pageSearchIndex   - 目前高亮的命中項目索引（-1 = 無）
   * @property {string|null}  pageSearchQuery   - 最後一次頁內搜尋的關鍵詞
   *
   * ── 全文搜尋 ──────────────────────────────────────────────────
   * @property {string}       searchSort        - 全文搜尋結果排序 ('relevance'|'file-asc'|'file-desc'|'count-desc')
   * @property {Object|null}  lastSearchData    - 最後一次搜尋回傳資料（用於換頁排序時不重新請求）
   * @property {number}       searchRenderLimit - 已渲染的搜尋結果筆數（分批渲染計數）
   *
   * ── ScrollSpy（閱讀進度 & TOC 追蹤）──────────────────────────
   * @property {IntersectionObserver|null} scrollSpyObserver    - 用於 TOC 高亮的 IntersectionObserver
   * @property {Function|null}             scrollSpyHandler     - scroll 事件 handler 參考（用於移除）
   * @property {Function|null}             scrollSpyResizeHandler - resize 事件 handler 參考
   * @property {number|null}               scrollSpyRaf         - requestAnimationFrame ID
   * @property {Function|null}             refreshScrollSpy     - 重新初始化 ScrollSpy 的函數參考
   *
   * ── 大型檔案虛擬化（> 1MB）────────────────────────────────────
   * @property {Object|null}  virtual           - 虛擬化狀態物件（null = 非虛擬化模式）
   *                                              {si: SectionIndex, chunks: Chunk[], currentChunk: number,
   *                                               totalEntries: number, visibleStart: number, visibleEnd: number}
   * @property {Map}          sectionIndexCache - filePath → {etag, si} 的 section index 快取
   *
   * ── 辭典側邊欄 ────────────────────────────────────────────────
   * @property {boolean}      dictionaryEnabled  - 後台是否啟用辭典功能
   * @property {Object|null}  dictHeadwords      - 辭典詞條索引（由 /api/dict/headwords 載入）
   * @property {Object|null}  dictIndex          - 當前辭典條目詳情
   * @property {string|null}  dictSelected       - 目前查詢的辭典詞條
   * @property {string[]|null} dictFileOrder     - 辭典檔案顯示順序
   * @property {boolean}      dictSidebarOpen    - 辭典側邊欄是否開啟
   * @property {string}       dictMode           - 查詢模式 ('prefix'|'fulltext')
   * @property {AbortController|null} dictAbortController - 用於取消進行中的辭典請求
   * @property {Object|null}  dictFulltextCache  - 辭典全文搜尋的分頁走訪快取
   *   { query, files, pageIndex, pages: [{ after, done, results, total, capped,
   *     hasMore, nextAfter, exhausted, scrollTop }] }
   *   `pages` 是已抓取的分頁陣列（每筆由 normalizeDictFulltextPage 正規化），
   *   `after` 為產生該頁的游標、`nextAfter` 為下一頁游標、`done`/`exhausted`
   *   為累計已走完的辭典清單；`scrollTop` 保存該頁自己的捲動位置。
   *   因整份結果集可能極大，任一時刻只渲染一頁（replace 而非 append），
   *   翻回上一頁時直接重用快取而不重新請求；新查詢／切換模式／變更辭典
   *   選取都會重置為第 0 頁。
   * @property {number}       dictFulltextScrollTop - 目前分頁的滾動位置
   * @property {number|null}  dictSidebarWidth   - 辭典側邊欄寬度（px，使用者可拖拉調整）
   * @property {string|null}  dictHeadwordsETag  - 辭典 headwords 的 ETag（用於 304 Not Modified）
   * @property {number|null}  dictPollTimer      - 辭典輪詢 timer ID（檢查辭典更新）
   *
   * ── 後台管理 ──────────────────────────────────────────────────
   * @property {boolean}      isAdmin            - 目前登入者是否為管理員（session 在 HttpOnly cookie，前端不保存 token）
   * @property {Object}       account            - 帳號狀態：config（/api/auth/config）、user（/api/me）
   *
   * ── 首頁 ──────────────────────────────────────────────────────
   * @property {Object[]|null} _cachedSuggestItems        - 最後一次 /api/suggest-list 回傳的推薦項目快取
   * @property {Object|null}  _homeData                   - 最後一次 /api/suggest-list 回傳的整份資料（經文、公告…）
   */
  const state = {
    currentFile: null,
    currentTheme: userTheme || appConfig.defaultTheme || 'obsidian-dark', // 啟動時是偏好值（可能是 'auto'），applyTheme 後才是實際主題
    themePref: userTheme || appConfig.defaultTheme || 'obsidian-dark',
    defaultFontSize: appConfig.defaultFontSize ? parseInt(appConfig.defaultFontSize) : 16,
    fontSize: userFont ? parseInt(userFont) : (appConfig.defaultFontSize ? parseInt(appConfig.defaultFontSize) : 16),
    textAlign: userAlign || 'justify',
    hlStyle: userHlStyle === 'fill' ? 'fill' : 'line',
    lineHeight: userLineHeight || '1.8',
    maxWidth: isMobile
      ? ((!userMaxWidth || userMaxWidth === '100%') ? '95%' : userMaxWidth)
      : normalizeDesktopMaxWidth(userMaxWidthDesktop || userMaxWidth),
    autoReadProgress: userReadProgress !== 'false',
    autoS2T: userAutoS2T === 'true',
    displayScript: userDisplayScript || 'hant',
    isMobile: isMobile,
    recentFiles: safeJsonParse('mdWebview-user-recentfiles', []),
    bookmarks: safeJsonParse('mdWebview-user-bookmarks', []),
    highlights: safeJsonParse('mdWebview-user-highlights', []),
    sidebarTab: 'files',
    sidebarCollapsed: false,
    treeData: null,
    pageSearchMatches: [],
    pageSearchIndex: -1,
    scrollSpyObserver: null,
    scrollSpyHandler: null,
    scrollSpyResizeHandler: null,
    scrollSpyRaf: null,
    refreshScrollSpy: null,
    isAdmin: false,
    account: { config: null, user: null },
    // Deployment mode, confirmed by /api/admin/status. The injected config gives
    // an initial hint so the very first paint is already correct.
    isSingleUser: appConfig.isSingleUser === true || appConfig.authMode === 'single-user',
    authMode: appConfig.authMode || 'admin',
    deployTarget: appConfig.deployTarget || 'web',
    siteName: appConfig.siteName || 'mdWebview',
    fileSort: 'name-asc',
    fileTreeFilter: '',
    tocFilter: '',
    searchSort: 'relevance',
    searchScopeBeforeThisPage: '', // 「只搜本頁」打開前的搜尋範圍，關掉時還原
    searchMode: (() => {
      const saved = storage.get(STORAGE_KEYS.SEARCH_MODE);
      if (saved === 'loose' || saved === 'strict') return saved;
      const def = appConfig.defaultSearchMode;
      return (def === 'strict' || def === 'loose') ? def : 'loose';
    })(),
    lastSearchData: null,
    searchRenderLimit: 0,
    fileSizes: new Map(),
    dictFileSizePaths: new Set(),
    virtual: null,
    sectionIndexCache: new Map(), // filePath -> { etag, si } for virtual opens
    pageSearchQuery: null,
    dictionaryEnabled: !!appConfig.dictionaryEnabled,
    dictHeadwords: null,
    dictIndex: null,
    dictSelected: null,
    dictFileOrder: null,
    dictSidebarOpen: false,
    dictView: 'results',
    dictEntry: null,
    dictHistory: null,
    dictMode: 'prefix',
    dictAbortController: null,
    // 全文搜尋分頁快取：{ query, files, pageIndex, pages: [...] }。每頁各自保存
    // scrollTop，切頁時先寫回目前頁再還原目標頁，故翻頁不會遺失閱讀位置。
    dictFulltextCache: null,
    dictFulltextScrollTop: 0,
    dictSidebarWidth: null,
    dictHeadwordsETag: null,
    dictPollTimer: null,
    _adminDirty: false,
    _openToken: 0,
    _openFileAbort: null,
  };

  let _lastAdminSettings = null;

  // 這麼大的檔走大檔快速模式（分塊虛擬渲染），要與伺服器 lib/section-index.js VIRTUAL_MIN_BYTES 相同。
  // 2026-12 從 1 MB 降到 256 KB：256 KB～1 MB 全文渲染會讓中低階手機凍住 2～4 秒。
  const LARGE_FILE_MIN_BYTES = 262144;

  // Number of search-result rows rendered in one pass. A single search on a large
  // dictionary can return thousands of matches (up to 5000 for a single file);
  // building them all into the DOM at once froze the main thread. Rendering in
  // batches keeps the search panel responsive; "顯示更多" appends another batch.
  const SEARCH_RENDER_BATCH = 300;

  // 前端透明集合鏡像：此處為 lib/text.js 透明集合 T (TRANSPARENT_RE / isTransparent) 的前端鏡像，任何變更必須兩邊同步保持一致
  const LOOSE_TRANSPARENT_RE = /[\p{P}\s\u0085]/u;

  /**
   * 分享連結的百分比編碼：只留 A-Z a-z 0-9 - _ . ~（RFC 3986 unreserved），其餘一律 %XX；
   * encodeURIComponent 放過的 ! ' ( ) * 也編碼——括號、引號是聊天軟體自動連結最常斷的地方。
   */
  function encodeShareComponent(str) {
    return encodeURIComponent(String(str == null ? '' : str))
      .replace(/[!\x27()*]/g, (c) => `%${c.charCodeAt(0).toString(16).toUpperCase()}`);
  }

  /** 經文路徑 → ?file= 的值：整串純 ASCII，/ 保留為路徑分隔。 */
  function encodeSharePath(filePath) {
    return encodeShareComponent(filePath).replace(/%2F/g, '/');
  }

  /** 檔案（可帶行號）的長連結查詢字串：?file=<path>&line=<n>（純 ASCII） */
  function fileShareQuery(filePath, line) {
    return `?file=${encodeSharePath(filePath)}${line ? `&line=${line}` : ''}`;
  }

  /**
   * cyrb53：53 位元字串雜湊。必須與 lib/share-link.js 的 hash53() 逐字相同，
   * 前端算出的碼才對得上伺服器的反查（tests/test-share-link-short.test.js 會對照兩份）。
   */
  function shareHash53(str) {
    let h1 = 0xdeadbeef;
    let h2 = 0x41c6ce57;
    for (let i = 0; i < str.length; i++) {
      const ch = str.charCodeAt(i);
      h1 = Math.imul(h1 ^ ch, 2654435761);
      h2 = Math.imul(h2 ^ ch, 1597334677);
    }
    h1 = Math.imul(h1 ^ (h1 >>> 16), 2246822507) ^ Math.imul(h2 ^ (h2 >>> 13), 3266489909);
    h2 = Math.imul(h2 ^ (h2 >>> 16), 2246822507) ^ Math.imul(h1 ^ (h1 >>> 13), 3266489909);
    return 4294967296 * (2097151 & h2) + (h1 >>> 0);
  }

  /** 經文路徑 → 14 碼（小寫十六進位，路徑先 NFC 正規化；對應 lib/share-link.js pathCode）。 */
  function sharePathCode(filePath) {
    return shareHash53(String(filePath == null ? '' : filePath).normalize('NFC')).toString(16).padStart(14, '0');
  }

  /**
   * 某一頁（可帶行）的分享連結。
   *   經文：<base>F<14 碼>[L<行>]，整條只有英數字（貼進 LINE、Google Chat 都不會斷，也不會長）；
   *   辭典（dict:）不在經文清單裡，伺服器反查不到，退回純 ASCII 的長連結 <base>?file=…。
   * base 是 origin + pathname（結尾有 /）。
   */
  function shareFileUrl(base, filePath, line) {
    const p = String(filePath || '');
    if (!p || p.startsWith('dict:')) return base + fileShareQuery(p, line);
    return `${base}F${sharePathCode(p)}${line ? `L${line}` : ''}`;
  }

  /**
   * 目前這一頁的分享連結（頁首「連結」鈕複製的內容）。
   * 行號沿用網址列。網址列若還帶有 file、line 以外的參數（例如 q 關鍵字），短連結帶不走，
   * 這時用純 ASCII 的長連結把它們一併保留。
   * 以前直接複製 decodeURIComponent(location.href)：空格、《》會讓聊天軟體截斷連結，
   * 檔名含 % 還會丟 URIError。
   *
   * @param {{origin:string,pathname:string,search:string,href:string}} loc - window.location
   * @param {string} [filePath] - 目前開啟的檔案（缺省時取網址列的 file 參數）
   */
  function currentPageShareUrl(loc, filePath) {
    const params = new URLSearchParams(loc.search || '');
    const file = filePath || params.get('file');
    if (!file) return loc.href;
    const line = parseInt(params.get('line'), 10) || null;
    const base = loc.origin + loc.pathname;
    const extra = [];
    params.forEach((v, k) => {
      if (k !== 'file' && k !== 'line') extra.push(`${encodeShareComponent(k)}=${encodeShareComponent(v)}`);
    });
    if (!extra.length) return shareFileUrl(base, file, line);
    return base + fileShareQuery(file, line) + '&' + extra.join('&');
  }

  function safeDecodeURIComponent(str) {
    if (!str) return '';
    try {
      return decodeURIComponent(str);
    } catch (_) {
      try {
        return decodeURIComponent(String(str).replace(/%(?![0-9a-fA-F]{2})/g, '%25'));
      } catch (_) {
        return String(str);
      }
    }
  }

  // ── LRU Render Cache ─────────────────────────────────────
  // Caches last N rendered HTML results to avoid re-parsing unchanged files.
  const CACHE_MAX = 10;
  const renderCache = new Map(); // path -> html (insertion-order LRU)

  // Cached line anchors for the currently active document (prevents querySelectorAll on every mouseup)
  let cachedLineAnchors = [];
  function updateCachedLineAnchors(container) {
    cachedLineAnchors = Array.from(container.querySelectorAll('.line-anchor'));
  }

  function cacheGet(key) {
    if (!renderCache.has(key)) return null;
    const val = renderCache.get(key);
    // Re-insert to mark as recently used
    renderCache.delete(key);
    renderCache.set(key, val);
    // Sync sub-map insertion order
    if (renderCache.__meta && renderCache.__meta.has(key)) {
      const m = renderCache.__meta.get(key);
      renderCache.__meta.delete(key);
      renderCache.__meta.set(key, m);
    }
    if (renderCache.__etag && renderCache.__etag.has(key)) {
      const e = renderCache.__etag.get(key);
      renderCache.__etag.delete(key);
      renderCache.__etag.set(key, e);
    }
    return val;
  }

  function cacheSet(key, val) {
    if (renderCache.has(key)) renderCache.delete(key);
    renderCache.set(key, val);
    // Evict oldest entry if over limit
    if (renderCache.size > CACHE_MAX) {
      const oldestKey = renderCache.keys().next().value;
      renderCache.delete(oldestKey);
      if (renderCache.__meta) renderCache.__meta.delete(oldestKey);
      if (renderCache.__etag) renderCache.__etag.delete(oldestKey);
    }
  }

  // ── Markdown Web Worker ───────────────────────────────────
  // Spins up a single shared worker, reused across all file opens.
  let _mdWorker = null;
  let _workerCallbacks = {}; // id -> { resolve, reject }
  let _workerIdSeq = 0;

  function getMdWorker() {
    if (_mdWorker) return _mdWorker;
    // ?v=<資源指紋>：沒有版本參數的網址不會被 Service Worker 判定為「頁面比 SW 新」，
    // 升版當下可能拿到舊的 worker 程式碼而與新的 app.js 不相容。
    _mdWorker = new Worker('/md-worker.js' + assetVersionQuery());
    _mdWorker.onmessage = (e) => {
      const { id, ok, html, error } = e.data;
      const cb = _workerCallbacks[id];
      if (!cb) return;
      delete _workerCallbacks[id];
      if (ok) cb.resolve(html);
      else cb.reject(new Error(error));
    };
    _mdWorker.onerror = (err) => {
      // Fallback: terminate worker so next call re-creates it
      console.error('[md-worker] Worker error, will recreate on next call:', err && err.message);
      // Reject any pending callbacks so their Promise + captured body don't leak.
      for (const id of Object.keys(_workerCallbacks)) {
        const cb = _workerCallbacks[id];
        delete _workerCallbacks[id];
        try { cb.reject(new Error('md-worker failed')); } catch (_) {}
      }
      try { _mdWorker.terminate(); } catch (_) {}
      _mdWorker = null;
    };
    return _mdWorker;
  }

  function parseMarkdownInWorker(body) {
    return new Promise((resolve, reject) => {
      const id = ++_workerIdSeq;
      _workerCallbacks[id] = { resolve, reject };
      try {
        getMdWorker().postMessage({ id, body });
      } catch (err) {
        delete _workerCallbacks[id];
        reject(err);
      }
    });
  }

  // ── DOM Helpers ───────────────────────────────────────────
  const $ = (id) => document.getElementById(id);
  const $$ = (sel, root) => (root || document).querySelectorAll(sel);
  /** 平滑捲動要尊重系統「減少動態」：開著就直接跳到位置（'auto'），否則 'smooth'。 */
  const smoothBehavior = () => (window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth');
  /**
   * 退場動畫（UX 檢查第 4 批）：先加 .is-leaving（style.css 150ms 淡出），時間到才執行 hide()，
   * 對話框、選單不再瞬間消失。開著「減少動態」、或元素本來就看不到時立刻 hide()。
   * 退場途中又被打開：打開的地方先呼叫 cancelLeave(el)，排好的 hide() 就不會執行。
   */
  const LEAVE_MS = 150;
  const isLeaving = (el) => !!el && el.classList.contains('is-leaving');
  const cancelLeave = (el) => { if (!el) return; el._leaveToken = (el._leaveToken || 0) + 1; el.classList.remove('is-leaving'); };
  const animateOut = (el, hide) => {
    const reduce = window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    if (!el || reduce || el.hidden || getComputedStyle(el).display === 'none') { cancelLeave(el); hide(); return; }
    const token = (el._leaveToken = (el._leaveToken || 0) + 1);
    el.classList.add('is-leaving');
    setTimeout(() => { if (el._leaveToken !== token) return; el.classList.remove('is-leaving'); hide(); }, LEAVE_MS);
  };
  /**
   * 右上角的選單一律開在自己的按鈕正下方、右邊對齊按鈕，放不下才往回推（離畫面邊至少 8px）。
   * 只寫 --menu-top／--menu-right，位置由 style.css 取用：手機的底部面板可以蓋過去。
   * 先把選單顯示出來再呼叫（要量寬度）；開著時改變視窗大小會重新對齊。
   */
  const MENU_GAP = 12, MENU_EDGE = 8;
  const menuAnchors = new Map();
  const placeUnder = (btn, panel) => {
    menuAnchors.set(panel, btn);
    if (!btn || !btn.getClientRects().length) { panel.style.removeProperty('--menu-top'); panel.style.removeProperty('--menu-right'); return; }
    const r = btn.getBoundingClientRect(), vw = document.documentElement.clientWidth;
    const right = Math.max(MENU_EDGE, Math.min(vw - r.right, vw - panel.offsetWidth - MENU_EDGE));
    panel.style.setProperty('--menu-top', `${Math.round(r.bottom + MENU_GAP)}px`);
    panel.style.setProperty('--menu-right', `${Math.round(right)}px`);
  };
  window.addEventListener('resize', () => { for (const [panel, btn] of menuAnchors) if (panel.getClientRects().length) placeUnder(btn, panel); });

  // ═══════════════════════════════════════════════════════════
  // §1 INIT & BOOT HOOKS (loadSettings, initUI, URL params)
  // ═══════════════════════════════════════════════════════════
  /**
   * 應用程式主要啟動函數，由 DOMContentLoaded 事件觸發。
   * 按序執行：marked 初始化 → 載入使用者設定 → 初始化 UI 元件 →
   * 取得目錄樹 → 取得推薦列表並觸發公告彈窗 → 處理 URL 深連結。
   */
  async function init() {
    // 繁簡顯示最先處理：簡體時 body 由 CSS 隱藏，愈早轉換完成愈早顯示。
    initDisplayScript();

    // Configure marked once at startup (not on every render)
    marked.setOptions({ breaks: true, gfm: true, headerIds: true, mangle: false });
    marked.use({
      tokenizer: {
        del(src) {
          // Standard GFM double tildes strikethrough only (prevent single tildes ~P11~P12~ range syntax from trigger del)
          const cap = /^~~(?=[^\s~])([\s\S]*?[^\s~])~~/.exec(src);
          if (cap) {
            return {
              type: 'del',
              raw: cap[0],
              text: cap[1],
              tokens: this.lexer.inlineTokens(cap[1])
            };
          }
          return undefined;
        }
      },
      extensions: [
        {
          name: 'highlight',
          level: 'inline',
          start(src) { return _scanEq ? src.indexOf('==') : -1; },
          tokenizer(src, tokens) {
            const rule = /^==(?=[^\s=])([\s\S]*?[^\s=])==/;
            const match = rule.exec(src);
            if (match) {
              return {
                type: 'highlight',
                raw: match[0],
                text: match[1],
                tokens: this.lexer.inlineTokens(match[1])
              };
            }
          },
          renderer(token) {
            return `<mark class="obsidian-highlight">${this.parser.parseInline(token.tokens)}</mark>`;
          }
        },
        {
          name: 'mathBlock',
          level: 'block',
          start(src) { return _scanDollar2 ? src.indexOf('$$') : -1; },
          tokenizer(src, tokens) {
            const rule = /^\$\$[\r\n]*([\s\S]*?)[\r\n]*\$\$/;
            const match = rule.exec(src);
            if (match) {
              return {
                type: 'mathBlock',
                raw: match[0],
                text: match[1].trim()
              };
            }
          },
          renderer(token) {
            return `<div class="math-block" data-math="${escHtml(token.text)}">$$${escHtml(token.text)}$$</div>\n`;
          }
        },
        {
          name: 'mathInline',
          level: 'inline',
          start(src) { return _scanDollar ? src.indexOf('$') : -1; },
          tokenizer(src, tokens) {
            const rule = /^\$(?!\s)([^$\n]*?[^$\s])\$/; // 不用 lookbehind（舊版 iOS Safari 不支援）
            const match = rule.exec(src);
            if (match) {
              return {
                type: 'mathInline',
                raw: match[0],
                text: match[1].trim()
              };
            }
          },
          renderer(token) {
            return `<span class="math-inline" data-math="${escHtml(token.text)}">$${escHtml(token.text)}$</span>`;
          }
        }
      ]
    });
    // Pre-warm the Web Worker so first file open has no startup delay
    getMdWorker();

    await checkAdminStatus();
    applyTheme(state.themePref || state.currentTheme, false);
    applyFontSize(state.fontSize, false);
    applyTextAlign(state.textAlign, false);
    applyHighlightStyle(state.hlStyle, false);
    applyLineHeight(state.lineHeight, false);
    applyMaxWidth(state.maxWidth, false);
    applyAutoReadProgress(state.autoReadProgress, false);
    applyAutoS2T(state.autoS2T, false);

    // Ensure initial user preferences are saved in localStorage so subsequent changes
    // to defaultTheme or defaultFontSize by the administrator do not override existing users.
    if (!storage.get(STORAGE_KEYS.THEME) && state.themePref) {
      storage.set(STORAGE_KEYS.THEME, state.themePref);
    }
    if (!storage.get(STORAGE_KEYS.FONT_SIZE) && state.fontSize) {
      storage.set(STORAGE_KEYS.FONT_SIZE, state.fontSize);
    }

    renderHome();
    updateWelcomeFooter(appConfig);
    setupEventListeners();
    splitMod().setupSplit();
    simpleModeMod().setupSimpleMode();
    window.MdwFirstChoice.setup({ $, enterSimple: () => simpleModeMod().enter(), showToast, storage });
    setupKeyboardAvoidance();
    // 帳號：不等網路，避免拖慢第一次開啟經文。
    initAccounts().catch(err => console.error('Account init failed:', err));
    if (isMobileBrowser() || window.innerWidth <= 768 || splitMod().isPane) {
      const sidebar = $('sidebar');
      if (sidebar) sidebar.classList.add('collapsed');
      state.sidebarCollapsed = true;
    } else if (isTabletPortrait() && storage.get(TABLET_SIDEBAR_KEY) !== 'open') {
      // iPad 直放：側欄常駐會把經文擠成一半寬，預設收起；使用者打開過就記住
      const sidebar = $('sidebar');
      if (sidebar) sidebar.classList.add('collapsed');
      state.sidebarCollapsed = true;
    }
    // 上面幾步（setupEventListeners 等）可能在側欄尚未收合時就把遮罩打開；
    // 收合後一定要同步一次，否則手機首頁會被一層看不見點不穿的遮罩蓋住，
    // 第一下點按鈕只會被遮罩吃掉（「瀏覽全部經目」「在經藏中搜尋」看似沒反應）。
    updateSidebarBackdrop();
    const themeReloadSpot = splitMod().isPane ? null : takeThemeReloadSpot();
    // 從連結開經：經文先開，目錄樹與首頁資料等經文出現後再載（boot-doc.js）
    const bootDoc = window.MdwBootDoc;
    const docFirst = !!(bootDoc && bootDoc.active && !themeReloadSpot);
    if (docFirst) {
      const u = getFileFromURL() || {};
      if (bootDoc.large) state.fileSizes.set(bootDoc.file, LARGE_FILE_MIN_BYTES); // 目錄樹還沒到，先照伺服器說的走大檔模式
      try { await openFile(bootDoc.file, u.line, u.query); } catch (err) { console.error('Open from URL failed:', err); }
    }
    if (bootDoc) bootDoc.shown();
    await loadTree();
    if (!splitMod().isPane) fetchSuggestList(); // 首頁的每日經文、公告、每日一詞與推薦（不再開站彈窗）

    // Open file from URL query or hash on first load; if home/frontpage specified, show welcome screen; if none, attempt restoring last read progress
    if (splitMod().isPane) { splitMod().paneBoot(); return; } // 對讀的內嵌頁：開哪一篇由主頁決定
    const urlInfo = getFileFromURL();
    if (docFirst) {
      // 上面已經開好了
    } else if (themeReloadSpot) {
      restoreReadProgress(true, themeReloadSpot);
    } else if (urlInfo && urlInfo.search) {
      // ?search= 為明確的入口意圖，優先於其他參數（此時不會有 file）。
      activateSearchPanel(urlInfo.search);
    } else if (urlInfo && urlInfo.isListen) {
      openListenView(false);
    } else if (urlInfo && urlInfo.dir !== undefined) {
      openFolderView(urlInfo.dir, { push: false });
    } else if (urlInfo && urlInfo.isHome) {
      goHome(false);
    } else if (urlInfo && urlInfo.file) {
      // query 一併傳入，否則 ?file=...&q=... 的關鍵字會被靜默丟棄
      // （highlightQuery 一直是 openFile 的既有參數，只是沒有來源）。
      await openFile(urlInfo.file, urlInfo.line, urlInfo.query);
    } else if (simpleModeMod().isOn()) {
      goHome(false); // 簡易模式一律從大按鈕首頁開始，上次讀的按「接著讀」
    } else {
      // 上次離開時開著對讀：先開第一篇，其他篇由下面的 bootSplit 接著開
      const first = splitMod().resumeLast();
      if (first) await openFile(first); else restoreReadProgress();
    }

    if (!simpleModeMod().isOn()) splitMod().bootSplit(); // 網址帶 ?with=：接著打開其他篇

    // Handle browser back / forward
    const handleUrlChange = async () => {
      const info = getFileFromURL();
      if (info && info.search) {
        // 上一頁／下一頁回到 ?search= 時必須重建面板：期間可能已開啟別的
        // 經文、側欄被收合或分頁被切走。popstate 只在真實的歷史移動時
        // 觸發，故不需去重。
        activateSearchPanel(info.search);
      } else if (info && info.isListen) {
        openListenView(false);
      } else if (info && info.dir !== undefined) {
        openFolderView(info.dir, { push: false, auto: true });
      } else if (info && info.isHome) {
        goHome(false);
      } else if (info && info.file && info.file !== state.currentFile) {
        await openFile(info.file, info.line, info.query);
      } else if (info && info.line) {
        // Same file, different line
        scrollToLine(info.line);
      }
    };
    window.addEventListener('hashchange', handleUrlChange);
    window.addEventListener('popstate', handleUrlChange);

    initPwaServiceWorker();
    setupInstallPrompt();
  }

  function initPwaServiceWorker() {
    initUpdateWatcher();
    if ('serviceWorker' in navigator) {
      // 註冊（含 load 事件時序的說明）與「新版 SW 裝好」的處理在 update-watcher.js（registerServiceWorker）。
      registerServiceWorker();
    }

    // Network status monitoring
    window.addEventListener('offline', () => {
      showToast('📶 目前處於離線狀態，可繼續閱讀已快取經文', 'warning', 4000);
    });
    window.addEventListener('online', () => {
      showToast('🌐 網路連線已恢復', 'success', 3000);
    });
  }

  // ═══════════════════════════════════════════════════════════
  // §16.4 新版本偵測 → 已搬到 update-watcher.js（2026-12）
  // ═══════════════════════════════════════════════════════════
  // 這裡只留轉接：第一次用到才建立，需要的工具從這裡傳進去，呼叫端不用改。
  /** Service Worker 註冊物件；update-watcher.js 註冊成功時用 setSwRegistration() 設定、getSwRegistration() 讀。 */
  let _swRegistration = null;
  function getSwRegistration() { return _swRegistration; }
  function setSwRegistration(reg) { _swRegistration = reg || null; }
  let _updateWatcher = null;
  function updateWatcher() {
    if (!_updateWatcher) _updateWatcher = window.MdwUpdateWatcher.create({ getSwRegistration, setSwRegistration, layoutToastStack, state, topVisibleLine, ttsRt });
    return _updateWatcher;
  }
  function activateWaitingWorker(...args) { return updateWatcher().activateWaitingWorker(...args); }
  function checkForNewVersion(...args) { return updateWatcher().checkForNewVersion(...args); }
  function initUpdateWatcher(...args) { return updateWatcher().initUpdateWatcher(...args); }
  function registerServiceWorker(...args) { return updateWatcher().registerServiceWorker(...args); }


  // ═══════════════════════════════════════════════════════════
  // §16.5 PWA 安裝引導 → 已搬到 pwa-install.js（2026-12）
  // ═══════════════════════════════════════════════════════════
  // 這裡只留轉接：第一次用到才建立，需要的工具從這裡傳進去，呼叫端不用改。
  let _pwaInstallMod = null;
  function pwaInstallMod() {
    if (!_pwaInstallMod) _pwaInstallMod = window.MdwPwaInstall.create({ $, STORAGE_KEYS, showToast, state, storage });
    return _pwaInstallMod;
  }
  function isIOSDevice(...args) { return pwaInstallMod().isIOSDevice(...args); }
  function isStandaloneMode(...args) { return pwaInstallMod().isStandaloneMode(...args); }
  function maybeShowInstallCard(...args) { return pwaInstallMod().maybeShowInstallCard(...args); }
  function setupInstallPrompt(...args) { return pwaInstallMod().setupInstallPrompt(...args); }

  /**
   * 解析網址列參數為應用可用的路由資訊（純函式，可獨立測試）。
   *
   * 支援的入口：
   *   ?file=<path>&line=<n>&q=<kw>  — 開啟指定經文（q 會在文內閃示關鍵字）
   *   ?search=<kw>                  — 直接執行全庫搜尋（可分享／加書籤／設為
   *                                   瀏覽器搜尋引擎）
   *   ?home=1 / ?frontpage=1        — 回首頁
   *   ?simple=1                     — 打開簡易模式（可和 ?file= 併用；由 simple-mode.js 處理）
   *   #file=... / #home             — 舊版雜湊格式，保留回溯相容
   *
   * ?search= 獨立於 ?file= 之外：它是「搜尋」而非「跳行」，因此即使在沒有
   * file 參數的情況下也必須成立。這也是原本 ?q= 失效的原因——它被掛在 file
   * 分支底下，而呼叫端又沒把 query 傳進 openFile，等於整條路徑都沒接上。
   *
   * @param {string} search - location.search（含開頭的 ?）
   * @param {string} hash   - location.hash（含開頭的 #）
   * @returns {{isHome?:boolean,file?:string,line?:number|null,query?:string|null,search?:string}|null}
   */
  function parseUrlParams(search, hash) {
    let searchParams;
    try {
      searchParams = new URLSearchParams(search || '');
    } catch (e) {
      searchParams = new URLSearchParams('');
    }

    // 全庫搜尋入口，優先於其他所有參數（含 file 與 home）。空字串／純空白
    // 視為「沒有參數」，否則 ?search= 會清空結果面板並讓使用者以為功能壞掉。
    //
    // 之所以能安全地擺在最前面：search= 是本次新增的參數，既有網址不可能
    // 帶有它，因此不會改變任何現存書籤的行為；而將它統一置頂可避免
    // ?file=x&search=y 與 ?home=1&search=y 出現不一致的優先順序。
    //
    // 500 字元上限是防禦性邊界（/api/search 本身不截斷，只受 Node 約 16KB 的
    // 請求行上限保護）：避免精心構造的超長網址驅動一次極昂貴的搜尋。真實的
    // 搜尋詞遠短於此，故正常使用不會察覺。
    const rawSearch = searchParams.get('search');
    if (rawSearch !== null && rawSearch.trim()) {
      return { search: rawSearch.trim().slice(0, 500) };
    }

    // 聽經目錄 /?listen
    if (searchParams.has('listen') && !searchParams.get('file')) return { isListen: true };

    // 資料夾總覽 /?dir=<資料夾>（空值＝最上層）
    if (searchParams.has('dir') && !searchParams.get('file')) return { dir: String(searchParams.get('dir') || '').trim() };

    // Check for explicit frontpage / home URL parameters (e.g. ?home=1, ?frontpage=1, ?home, ?frontpage, ?page=home)
    const pageVal = (searchParams.get('page') || '').toLowerCase();
    const hasHomeParam = searchParams.has('home') || searchParams.has('frontpage') || pageVal === 'home' || pageVal === 'frontpage';
    if (hasHomeParam) {
      const homeVal = searchParams.get('home') || searchParams.get('frontpage');
      if (homeVal !== 'false' && homeVal !== '0') {
        return { isHome: true };
      }
    }

    // 每日經句分享連結 /?verse=<代號>：一定是首頁（不能被「自動回到上次閱讀」帶走）
    if (!searchParams.get('file') && /^[0-9a-f]{10}$/.test(searchParams.get('verse') || '')) {
      return { isHome: true };
    }
    // 公告說明文章連結 /?news=<文章代號>：首頁打開那篇說明
    if (!searchParams.get('file') && /^[a-z0-9][a-z0-9-]{0,63}$/.test(searchParams.get('news') || '')) {
      return { isHome: true };
    }

    // 1. Try query parameters first (server readable)
    let searchFile = searchParams.get('file');
    if (!searchFile) {
      const match = (search || '').match(/[?&]file=([^&]+)/);
      if (match) searchFile = match[1];
    }
    if (searchFile) {
      searchFile = safeDecodeURIComponent(searchFile);
      const searchLine = searchParams.get('line') ? parseInt(searchParams.get('line')) : null;
      const searchQuery = searchParams.get('q') || searchParams.get('query') || null;
      return { file: searchFile, line: searchLine, query: searchQuery };
    }

    // 2. Fallback to hash (backwards compatibility)
    if (hash && hash.startsWith('#file=')) {
      try {
        const params = new URLSearchParams(hash.slice(1));
        const file = params.get('file');
        const line = params.get('line') ? parseInt(params.get('line')) : null;
        return file ? { file: safeDecodeURIComponent(file), line } : null;
      } catch (e) {
        return null;
      }
    }
    if (hash === '#home' || hash === '#frontpage') {
      return { isHome: true };
    }

    return null;
  }

  function getFileFromURL() {
    return parseUrlParams(window.location.search, window.location.hash);
  }

  /**
   * Safely scroll an element into view inside an overflow container without
   * causing the outer window/body to scroll up on iOS Safari / Mobile browsers.
   */
  /**
   * 閱讀框頂端黏性列（目前是科判地標列 #kepanBar）的實際高度。它會換行、在手機上
   * 變高，又隨所在的科改變，所以每次跳轉都現量；捲到頂端的目標要讓開這段高度，
   * 否則標題會被它蓋住。
   */
  /**
   * 浮動膠囊（.entry-nav）是 position: fixed，原本以 left: 50% 對齊整個視窗；
   * 桌機左側欄打開時閱讀區往右移，膠囊看起來就偏左。這裡把閱讀區（#content）
   * 的水平中心與寬度寫進 CSS 變數，讓膠囊改對齊閱讀區正中。
   * 側欄開關、拖寬、視窗縮放都會改變 #content 的寬度，以 ResizeObserver 追蹤。
   */
  function syncFloatingNavCenter(contentEl) {
    if (!contentEl) return;
    const root = document.documentElement;
    let raf = 0;
    const apply = () => {
      raf = 0;
      const r = contentEl.getBoundingClientRect();
      if (!r.width) return;
      root.style.setProperty('--reading-center', (r.left + r.width / 2).toFixed(1) + 'px');
      root.style.setProperty('--reading-width', r.width.toFixed(1) + 'px');
    };
    const schedule = () => { if (!raf) raf = requestAnimationFrame(apply); };
    apply();
    if (typeof ResizeObserver === 'function') new ResizeObserver(schedule).observe(contentEl);
    window.addEventListener('resize', schedule);
  }

  function stickyTopInset(containerEl) {
    if (!containerEl) return 0;
    let h = 0;
    // 科判列、結果頁逐處導覽條（#srpNav）都黏在 #content 頂端
    for (const id of ['kepanBar', 'srpNav']) {
      const bar = document.getElementById(id);
      if (bar && !bar.hidden && containerEl.contains(bar)) h += bar.getBoundingClientRect().height || 0;
    }
    return h;
  }

  // 最近一次「跳到某行」的目標。跳轉後黏性列才換內容（例如從搜尋跳進科判系列，
  // 科判列稍後才知道所在的科）而改變高度時，再對齊一次；使用者一動手就作廢。
  let lastLineJump = null;

  // 搜尋結果（辭典前綴／模糊結果沒有關鍵字可傳）點選後，下一次跳行要置中。
  // 旗標只活一小段時間，由 scrollToLine / scrollToLineVirtual 消耗。
  let centerNextJumpUntil = 0;

  // 同一行裡有好幾處命中時（長段落常見），下一次跳到這一行要停在第幾處（0 起算）。
  // 由搜尋結果、頁內搜尋上一個／下一個設定；只給指定的那一行用，跳別行時作廢。
  let pendingJumpOccurrence = null;
  function setJumpOccurrence(lineNum, occurrence) {
    pendingJumpOccurrence = (occurrence > 0) ? { line: Number(lineNum), n: occurrence } : null;
  }
  function consumeJumpOccurrence(lineNum) {
    const p = pendingJumpOccurrence;
    pendingJumpOccurrence = null;
    return (p && p.line === Number(lineNum)) ? p.n : 0;
  }
  /** list 裡第 idx 筆之前，有幾筆和它同一行（getLine 取行號）：就是它在該行的第幾處。 */
  function occurrenceInLine(list, idx, getLine) {
    const line = Number(getLine(list[idx]));
    let n = 0;
    for (let j = 0; j < idx; j++) if (Number(getLine(list[j])) === line) n++;
    return n;
  }
  function consumeCenterJump(highlightQuery) {
    const flagged = Date.now() < centerNextJumpUntil;
    centerNextJumpUntil = 0;
    return !!highlightQuery || flagged;
  }

  function safeScrollToElement(targetEl, containerEl, blockPos = 'start') {
    if (!targetEl) return;
    if (!containerEl) containerEl = $('content');
    if (!containerEl) return;

    const targetRect = targetEl.getBoundingClientRect();
    const containerRect = containerEl.getBoundingClientRect();
    
    let targetScrollTop = containerEl.scrollTop + (targetRect.top - containerRect.top);
    const inset = stickyTopInset(containerEl);

    if (blockPos === 'start') {
      targetScrollTop -= 12 + inset;
    } else if (blockPos === 'center') {
      // 置中於黏性列下方的可見區
      targetScrollTop -= inset + ((containerRect.height - inset) / 2) - (targetRect.height / 2);
    }

    containerEl.scrollTo({
      top: Math.max(0, targetScrollTop),
      behavior: smoothBehavior()
    });

    // iOS Safari Safety Guard: Force window scrollY back to 0 to prevent header shifting
    if (window.scrollY !== 0) {
      window.scrollTo(0, 0);
    }
  }

  // iOS Safari Window Scroll Guard — Keep window.scrollY strictly at 0
  window.addEventListener('scroll', () => {
    if (window.scrollY !== 0) {
      window.scrollTo(0, 0);
    }
  }, { passive: true });

  function clearLineKeywordHighlights() {
    const highlights = document.querySelectorAll('mark.search-keyword-highlight');
    highlights.forEach(mark => {
      const parent = mark.parentNode;
      if (parent) {
        parent.replaceChild(document.createTextNode(mark.textContent), mark);
        parent.normalize();
      }
    });
  }

  /**
   * 閱讀區高亮是否以字組比對（簡繁變體互相命中，見 i18n/search-variants.js）。
   * 簡體顯示時畫面上是 OpenCC 轉換後的字，而轉換結果必定與原字同組，
   * 所以同一套字組比對同時適用於原文與畫面字形。
   */
  function highlightVariants() {
    return s2tQueryEnabled() || !!(state.lastSearchData && state.lastSearchData.variants);
  }

  /** 查詢詞的 RegExp 片段：字組比對時每個字為 [字組]，否則為字面跳脫。 */
  function termRegexSource(term, variants) {
    const sv = variants ? window.mdSearchVariants : null;
    return sv ? sv.termPattern(term, false) : escRegex(term);
  }

  /** 兩字是否視為相同（字組比對時同組即相同）。 */
  function sameSearchChar(a, b, variants) {
    if (a === b) return true;
    const sv = window.mdSearchVariants;
    return !!(variants && sv && sv.same(a, b));
  }

  /**
   * 在要求的那一行反白關鍵字。
   * 回傳 focusMark：這次要停的那一處——要求行（anchorEl 之後）的第 occurrence 處
   * （0 起算，超過就取該行最後一處）；hitBlock 是它所在的區塊。寬鬆模式的反白視窗
   * 會往前納入兩個兄弟區塊，firstMark 因此可能在要求行之前（前一段也有同一個詞時），
   * 不可拿來定位或閃示。
   */
  function highlightLineKeyword(anchorEl, query, searchMode, occurrence) {
    if (!anchorEl || !query || typeof query !== 'string') return { matched: false, hitBlock: null, firstMark: null, focusMark: null };
    const occ = Math.max(0, Number(occurrence) || 0);
    const BLOCK_SEL = 'p, h1, h2, h3, h4, h5, h6, li, blockquote, tr, pre, table, .obsidian-callout';
    const mode = searchMode || (state.lastSearchData && state.lastSearchData.mode) || state.searchMode || 'loose';

    // ── 嚴格模式 (Strict Mode)：保留字面 regex 與單區塊/連續節點走訪行為 ──
    if (mode !== 'loose') {
      const terms = query.trim().split(/\s+/).filter(Boolean);
      if (terms.length === 0) return { matched: false, hitBlock: null, firstMark: null };

      const variants = highlightVariants();
      const regexPattern = terms.map(t => termRegexSource(t, variants)).join('|');
      if (!regexPattern) return { matched: false, hitBlock: null, firstMark: null };
      const regex = new RegExp(`(${regexPattern})`, 'gi');

      const lineTextNodes = [];
      function nextNode(node) {
        if (node.firstChild) return node.firstChild;
        while (node) {
          if (node.nextSibling) return node.nextSibling;
          node = node.parentNode;
        }
        return null;
      }

      let node = nextNode(anchorEl);
      while (node) {
        if (node.nodeType === 1 && node.classList && node.classList.contains('line-anchor')) break;
        if (node.nodeType === 3 && node.nodeValue && node.nodeValue.length > 0) {
          lineTextNodes.push(node);
        }
        node = nextNode(node);
      }

      let firstMark = null;
      let hitBlock = null;
      const lineMarks = [];

      lineTextNodes.forEach(textNode => {
        const val = textNode.nodeValue;
        if (!val || !regex.test(val)) return;

        regex.lastIndex = 0;
        const fragment = document.createDocumentFragment();
        let lastIdx = 0;
        let match;

        while ((match = regex.exec(val)) !== null) {
          const matchStart = match.index;
          const matchText = match[0];

          if (matchStart > lastIdx) {
            fragment.appendChild(document.createTextNode(val.substring(lastIdx, matchStart)));
          }

          const mark = document.createElement('mark');
          mark.className = 'search-keyword-highlight';
          mark.textContent = matchText;
          fragment.appendChild(mark);
          lineMarks.push(mark);
          if (!firstMark) {
            firstMark = mark;
            hitBlock = textNode.parentElement?.closest('p, h1, h2, h3, h4, h5, h6, li, blockquote, tr, pre, table, .obsidian-callout') || textNode.parentElement;
          }

          lastIdx = matchStart + matchText.length;
        }

        if (lastIdx < val.length) {
          fragment.appendChild(document.createTextNode(val.substring(lastIdx)));
        }

        if (textNode.parentNode) {
          textNode.parentNode.replaceChild(fragment, textNode);
        }
      });

      const focusMark = lineMarks.length ? lineMarks[Math.min(occ, lineMarks.length - 1)] : null;
      if (focusMark) {
        focusMark.classList.add('search-keyword-current');
        hitBlock = focusMark.parentElement?.closest(BLOCK_SEL) || hitBlock;
      }
      return { matched: !!firstMark, hitBlock: hitBlock || anchorEl.parentElement, firstMark, focusMark };
    }

    // ── 寬鬆模式 (Loose Mode)：標點、空白與換行透明，有界連續區塊走訪 ──
    const startBlock = anchorEl.closest('p, h1, h2, h3, h4, h5, h6, li, blockquote, tr, pre, table, .obsidian-callout') || anchorEl.parentElement;
    const windowBlocks = [];
    if (startBlock) {
      // 往前擴展至多 2 個兄弟區塊（遇標題或 hr 不跨越）
      let prev = startBlock.previousElementSibling;
      let prevCount = 0;
      while (prev && prevCount < 2) {
        if (/^H[1-6]$/i.test(prev.tagName) || prev.tagName === 'HR') break;
        windowBlocks.unshift(prev);
        prev = prev.previousElementSibling;
        prevCount++;
      }
      windowBlocks.push(startBlock);
      // 往後擴展至多 20 個兄弟區塊（遇下一個標題停止）
      let next = startBlock.nextElementSibling;
      let nextCount = 0;
      while (next && nextCount < 20) {
        if (/^H[1-6]$/i.test(next.tagName) && nextCount > 0) break;
        windowBlocks.push(next);
        if (/^H[1-6]$/i.test(next.tagName)) break;
        next = next.nextElementSibling;
        nextCount++;
      }
    } else if (anchorEl.parentElement) {
      windowBlocks.push(anchorEl.parentElement);
    }

    const textNodeItems = [];
    for (const blk of windowBlocks) {
      const walker = document.createTreeWalker(
        blk,
        NodeFilter.SHOW_TEXT,
        {
          acceptNode(n) {
            if (!n.nodeValue || n.nodeValue.length === 0) return NodeFilter.FILTER_REJECT;
            if (n.parentElement && n.parentElement.closest('.line-anchor')) return NodeFilter.FILTER_REJECT;
            return NodeFilter.FILTER_ACCEPT;
          }
        }
      );
      let cur;
      while ((cur = walker.nextNode())) {
        textNodeItems.push({ node: cur, block: blk });
      }
    }

    // 建立字元序列（跨區塊時插入虛擬換行 \n，在寬鬆模式下為透明字元）
    const seq = [];
    let lastBlk = null;
    for (const { node, block } of textNodeItems) {
      if (lastBlk && block !== lastBlk) {
        seq.push({ ch: '\n', node: null, startIdx: -1, endIdx: -1, block });
      }
      lastBlk = block;

      const val = node.nodeValue;
      let idx = 0;
      while (idx < val.length) {
        const cp = val.codePointAt(idx);
        const ch = cp > 0xFFFF ? String.fromCodePoint(cp) : val[idx];
        seq.push({ ch, node, startIdx: idx, endIdx: idx + ch.length, block });
        idx += ch.length;
      }
    }

    // 上次全文搜尋拆好的詞只在查的是同一句時才用；頁內搜尋查的是別的字，不可拿舊詞反白
    const rawTerms = (state.lastSearchData && Array.isArray(state.lastSearchData.terms) && state.lastSearchData.terms.length > 0 &&
                      String(state.lastSearchData.query || '').trim() === query.trim())
      ? state.lastSearchData.terms
      : query.trim().split(/\s+/).filter(Boolean);

    const terms = rawTerms.filter(Boolean);
    const variants = highlightVariants();

    const matchedRanges = [];
    for (const term of terms) {
      const cleanChars = [];
      let tIdx = 0;
      while (tIdx < term.length) {
        const cp = term.codePointAt(tIdx);
        const ch = cp > 0xFFFF ? String.fromCodePoint(cp) : term[tIdx];
        tIdx += ch.length;
        if (!LOOSE_TRANSPARENT_RE.test(ch)) {
          cleanChars.push(ch);
        }
      }
      if (cleanChars.length === 0) continue;

      const firstChar = cleanChars[0];
      let pos = 0;
      const seqLen = seq.length;

      while (pos < seqLen) {
        let start = -1;
        for (let i = pos; i < seqLen; i++) {
          if (sameSearchChar(seq[i].ch, firstChar, variants)) {
            start = i;
            break;
          }
        }
        if (start === -1) break;

        let idx = start + 1;
        let k = 1;
        while (idx < seqLen && k < cleanChars.length) {
          const item = seq[idx];
          if (LOOSE_TRANSPARENT_RE.test(item.ch)) {
            idx++;
            continue;
          }
          if (sameSearchChar(item.ch, cleanChars[k], variants)) {
            k++;
            idx++;
          } else {
            break;
          }
        }

        if (k === cleanChars.length) {
          matchedRanges.push({ start, end: idx, term: cleanChars.join('') });
          pos = idx > start ? idx : start + 1;
        } else {
          pos = start + 1;
        }
      }
    }

    if (matchedRanges.length === 0) {
      return { matched: false, hitBlock: null, firstMark: null, focusMark: null };
    }

    // 這次要停的那一處：要求行（anchorEl 之後）起算的第 occ 處，以第一個詞為準
    // （伺服器的行號與筆數都以一組命中的起點計）。前面兩個兄弟區塊只陪著反白。
    const firstNodeItem = (range) => {
      for (let i = range.start; i < range.end; i++) if (seq[i].node) return seq[i];
      return null;
    };
    const afterAnchor = (item) => !!item && (anchorEl.compareDocumentPosition(item.node) & Node.DOCUMENT_POSITION_FOLLOWING) !== 0;
    const firstTermClean = (() => {
      const t = terms[0] || '';
      let out = '';
      for (const ch of t) if (!LOOSE_TRANSPARENT_RE.test(ch)) out += ch;
      return out;
    })();
    const byStart = matchedRanges.slice().sort((a, b) => a.start - b.start);
    const inLine = byStart.filter(r => afterAnchor(firstNodeItem(r)));
    const firstTermRanges = inLine.filter(r => r.term === firstTermClean);
    const cands = firstTermRanges.length ? firstTermRanges : inLine;
    const focusRange = cands.length ? cands[Math.min(occ, cands.length - 1)] : byStart[0];
    const focusItem = firstNodeItem(focusRange);
    const hitBlock = focusItem
      ? (focusItem.block || focusItem.node.parentElement?.closest(BLOCK_SEL) || startBlock)
      : startBlock;

    const nodeHighlights = new Map();
    for (const range of matchedRanges) {
      for (let i = range.start; i < range.end; i++) {
        const item = seq[i];
        if (!item.node) continue;
        let list = nodeHighlights.get(item.node);
        if (!list) {
          list = [];
          nodeHighlights.set(item.node, list);
        }
        list.push({ start: item.startIdx, end: item.endIdx });
      }
    }

    let firstMark = null;
    let focusMark = null;
    for (const [textNode, intervals] of nodeHighlights.entries()) {
      intervals.sort((a, b) => a.start - b.start || a.end - b.end);
      const merged = [];
      for (const intv of intervals) {
        if (merged.length === 0) {
          merged.push({ start: intv.start, end: intv.end });
        } else {
          const prev = merged[merged.length - 1];
          if (intv.start <= prev.end) {
            prev.end = Math.max(prev.end, intv.end);
          } else {
            merged.push({ start: intv.start, end: intv.end });
          }
        }
      }

      const val = textNode.nodeValue;
      const frag = document.createDocumentFragment();
      let lastIdx = 0;
      for (const { start, end } of merged) {
        if (start > lastIdx) {
          frag.appendChild(document.createTextNode(val.substring(lastIdx, start)));
        }
        const mark = document.createElement('mark');
        mark.className = 'search-keyword-highlight';
        mark.textContent = val.substring(start, end);
        frag.appendChild(mark);
        if (!firstMark) firstMark = mark;
        if (!focusMark && focusItem && focusItem.node === textNode && focusItem.startIdx >= start && focusItem.startIdx < end) {
          focusMark = mark;
          mark.classList.add('search-keyword-current');
        }
        lastIdx = end;
      }
      if (lastIdx < val.length) {
        frag.appendChild(document.createTextNode(val.substring(lastIdx)));
      }
      if (textNode.parentNode) {
        textNode.parentNode.replaceChild(frag, textNode);
      }
    }

    return { matched: true, hitBlock, firstMark, focusMark };
  }

  /**
   * 捲動至指定行並選擇性閃示關鍵字高亮（非虛擬化路徑；虛擬化則轉交
   * scrollToLineVirtual）。
   *
   * 定位目標一律是「要求的那一行」anchor（`target`），而非 `hlRes.firstMark`：
   * 寬鬆模式的高亮視窗會向前納入兄弟區塊（見 highlightLineKeyword），
   * firstMark 因此可能位在要求行之前，若以它定位游標會停在該 mark 而非使用者
   * 點選的行。關鍵字 mark 僅用於閃示。
   *
   * @param {number} lineNum        - 目標行號（0/null 時直接返回）
   * @param {string} [highlightQuery] - 要閃示的關鍵字（可省略）
   * @param {string} [searchMode]   - 高亮模式（'loose'/'strict'），預設沿用上次搜尋
   */
  function scrollToLine(lineNum, highlightQuery, searchMode) {
    clearLineKeywordHighlights();
    if (!lineNum) return;

    if (isVirtualMode()) {
      scrollToLineVirtual(lineNum, highlightQuery, searchMode);
      return;
    }

    // Try exact line anchor first; fall back to the anchor of the block that
    // contains the line (body continuation lines carry no anchor of their own —
    // see anchorAtOrBefore).
    if (!cachedLineAnchors.length) {
      const mb = $('markdownBody');
      if (mb) updateCachedLineAnchors(mb);
    }
    let target = document.getElementById('L' + lineNum);
    if (!target) target = anchorAtOrBefore(lineNum);
    if (target) {
      const mode = searchMode || (state.lastSearchData && state.lastSearchData.mode) || state.searchMode || 'loose';
      let hlRes = null;
      const occurrence = consumeJumpOccurrence(lineNum);
      if (highlightQuery) {
        hlRes = highlightLineKeyword(target, highlightQuery, mode, occurrence);
      }

      let scrollTarget;
      let flashBlock;

      if (hlRes && hlRes.matched) {
        flashBlock = hlRes.hitBlock;
      } else {
        flashBlock = target.closest('p, h1, h2, h3, h4, h5, h6, li, blockquote, tr, pre, table, .obsidian-callout') || target.nextElementSibling || target.parentElement;
      }
      // 一律以「要求的那一行」anchor 為定位目標，關鍵字 mark 只用於閃示。寬鬆模式
      // 的高亮視窗會向前納入兄弟區塊（見 highlightLineKeyword），firstMark 因此可能
      // 位在要求行之前；若以它定位，游標會停在該 mark 而非使用者點選的行。
      scrollTarget = target;
      // 搜尋結果（有關鍵字）點選後垂直置中；其餘跳行（目錄、分享連結）仍靠上對齊。
      const blockPos = consumeCenterJump(highlightQuery) ? 'center' : 'start';
      // 置中時對準這一處（focusMark，一定在要求行裡）：一段話可能比畫面還高，
      // 置中整段會把這一處推出畫面；同一段裡的下一處也才看得出移動。
      if (blockPos === 'center' && hlRes && hlRes.matched) scrollTarget = hlRes.focusMark || hlRes.hitBlock || target;

      if (flashBlock) {
        flashBlock.classList.add('line-highlight');
        setTimeout(() => flashBlock.classList.remove('line-highlight'), 2500);
      }

      safeScrollToElement(scrollTarget, $('content'), blockPos);
      lastLineJump = { el: scrollTarget, at: Date.now() };

      // 佈局未定時量測與重流修正（Requirement [D]）
      requestAnimationFrame(() => {
        const c = $('content');
        if (!c || !scrollTarget || !scrollTarget.isConnected) return;
        const tr = scrollTarget.getBoundingClientRect();
        const cr = c.getBoundingClientRect();
        const inset = stickyTopInset(c);
        const expectedTop = blockPos === 'center'
          ? cr.top + inset + ((cr.height - inset) / 2) - (tr.height / 2)
          : cr.top + 12 + inset;
        if (Math.abs(tr.top - expectedTop) > 16) {
          safeScrollToElement(scrollTarget, c, blockPos);
        }
      });
    }
  }

  /**
   * Apply deployment-mode differences to the UI.
   *
   * Single-user bundles hide everything that only makes sense for a public,
   * multi-user, crawlable site — the administrator login, the SEO and analytics
   * tabs — and reveal the local maintenance controls that would otherwise sit
   * behind an admin login that does not exist.
   *
   * DOM visibility is driven by `data-single-user-only` / `data-web-only`
   * attributes (styled in style.css) rather than ad-hoc inline styles, so the
   * markup states its own intent and CSS keeps the two modes consistent.
   */
  function applyDeployModeUI() {
    const single = state.isSingleUser === true;
    document.documentElement.setAttribute('data-deploy-target', single ? 'single-user' : 'web');

    const adminLoginBtn = $('menuOpenAdminLoginBtn');
    if (adminLoginBtn) adminLoginBtn.style.display = single ? 'none' : '';
    updateUserMenu();

    // The status line explains how this install is authorised.
    const statusText = $('adminStatusText');
    if (statusText) {
      if (single) {
        statusText.textContent = '單機模式：本機免登入，可直接使用系統維護功能';
      } else if (!statusText.textContent || statusText.textContent.indexOf('檢查中') !== -1) {
        statusText.textContent = '登入狀態：尚未登入';
      }
    }

    // 後台導覽裡只屬於公開網站的頁面由 data-web-only 藏起；若目前正停在
    // 這種頁面，改回第一個看得到的頁面，避免畫面停在空白區塊。
    if (single && adminCurrentPage && !isAdminNavAvailable(adminNavItem(adminCurrentPage))) {
      showAdminPage('');
    }
  }

  // ── Admin Status Checker ──
  async function checkAdminStatus() {
    try {
      const headers = {};
      const res = await fetch('/api/admin/status', { headers });
      if (!res.ok) throw new Error('Status check failed');
      const data = await res.json();
      
      // If admin is not set, force show setup overlay
      // Deployment mode decides whether an administrator account exists at all.
      // Single-user bundles (desktop/mobile) never create one, so the first-run
      // setup modal must never appear: it would demand a public canonical URL
      // that a local installation does not have, blocking the reader entirely.
      state.isSingleUser = data.isSingleUser === true || data.authMode === 'single-user';
      state.authMode = data.authMode || (state.isSingleUser ? 'single-user' : 'admin');
      applyDeployModeUI();

      if (!state.isSingleUser) {
        if (!data.isSetup) {
          $('adminSetupOverlay').style.display = 'flex';
          const setupSiteUrlEl = $('setupSiteUrl');
          if (setupSiteUrlEl && !setupSiteUrlEl.value) {
            setupSiteUrlEl.value = (data.settings && data.settings.siteUrl) ? data.settings.siteUrl : (window.location.origin || '');
          }
        } else {
          $('adminSetupOverlay').style.display = 'none';
        }
      } else {
        // Defensive: a stale stylesheet or an older cached page could still
        // leave the overlay visible, which would lock the user out of the app.
        const setupOverlay = $('adminSetupOverlay');
        if (setupOverlay) setupOverlay.style.display = 'none';
      }

      // If token is invalid according to server, clear it. In single-user mode
      // the server authorises loopback callers directly, so there is no token to
      // hold and nothing to clear.
      state.isAdmin = !state.isSingleUser && !!data.isAuthenticated;
      updateUserMenu();
      // 網址帶著 #admin/<頁面>（例如重新整理後台）就直接打開後台到那一頁
      if ((state.isAdmin || state.isSingleUser) && adminPageFromHash() !== null) {
        const ov = $('adminSettingsOverlay'); // 後台 HTML 延遲載入：還沒放回時是 null，一樣要打開
        if (!ov || ov.style.display !== 'flex') openSettingsOverlay();
      }
      // 舊版把管理員 token 存在 localStorage；改用 cookie 後一律清掉。
      storage.remove(STORAGE_KEYS.ADMIN_TOKEN);

      // Clean legacy contaminated keys from older versions
      storage.remove('mdWebview-fontsize');
      storage.remove('mdWebview-theme');

      // If client doesn't have custom user font size / theme settings saved in localStorage,
      // load default settings configured by the server.
      if (data.settings) {
        if (data.settings.defaultFontSize) {
          state.defaultFontSize = parseInt(data.settings.defaultFontSize);
        }
        const userSavedFont = storage.get(STORAGE_KEYS.FONT_SIZE);
        if (userSavedFont) {
          applyFontSize(parseInt(userSavedFont), true);
        } else if (data.settings.defaultFontSize) {
          applyFontSize(data.settings.defaultFontSize, false);
        }

        const userSavedTheme = storage.get(STORAGE_KEYS.THEME);
        if (userSavedTheme) {
          applyTheme(userSavedTheme, true);
        } else if (data.settings.defaultTheme) {
          applyTheme(data.settings.defaultTheme, false);
        }

        if (data.settings.siteName) {
          state.siteName = data.settings.siteName;
          updateSiteNameUI();
        }

        if (data.settings.enableAnnouncement !== undefined) {
          appConfig.enableAnnouncement = data.settings.enableAnnouncement;
          if (!appConfig.announcement) appConfig.announcement = {};
          appConfig.announcement.enabled = !!data.settings.enableAnnouncement;
        }

        if (data.settings.readerFooterVerse !== undefined) { appConfig.readerFooterVerse = data.settings.readerFooterVerse; refreshReaderFooter(); }
        if (data.settings.relatedSites !== undefined) { appConfig.relatedSites = data.settings.relatedSites; refreshReaderFooter(); }
        updateWelcomeFooter(data.settings);
        renderHomeNotice();
      }
    } catch (err) {
      console.error('Error checking admin status:', err);
      // 斷網開機（離線閱讀）是正常用法：不跳紅色「載入失敗」，網路狀態另有離線提示
      const kind = classifyLoadError(err);
      if (kind !== 'offline' && kind !== 'network') showToast('❌ 後台狀態載入失敗', 'error');
    }
  }

  // ═══════════════════════════════════════════════════════════
  // §2 SITE NAME & FOOTER (updateSiteNameUI, updateWelcomeFooter)
  // ═══════════════════════════════════════════════════════════
  function updateSiteNameUI() {
    $$('.logo-text, .simple-site, .fc-site-name').forEach(el => el.textContent = state.siteName);
    $$('.welcome-title').forEach(el => el.textContent = state.siteName);

    if (!state.currentFile) {
      document.title = `${state.siteName} — 佛典經論閱讀器`;
    }
  }

  function updateWelcomeFooter(settings) {
    const footerEl = $('welcomeFooter');
    if (!footerEl) return;
    if (!settings) settings = window.__APP_CONFIG__ || {};

    const isVersionEnabled = settings.enableVersion === true || settings.enableVersion === 'true';
    const isDownloadEnabled = settings.enableDownload === true || settings.enableDownload === 'true';
    const parts = [];
    if (isVersionEnabled && settings.version && String(settings.version).trim()) {
      parts.push(`<span>版本：${escHtml(String(settings.version).trim())}</span>`);
    }
    if (isDownloadEnabled && settings.downloadUrl && String(settings.downloadUrl).trim()) {
      parts.push(`<span>下載：<a href="${escHtml(String(settings.downloadUrl).trim())}" target="_blank" rel="noopener noreferrer" class="welcome-download-link">離線閱讀完整版</a></span>`);
    }

    if (parts.length > 0) {
      footerEl.innerHTML = parts.join('<span class="welcome-footer-sep">·</span>');
      footerEl.style.display = 'flex';
    } else {
      footerEl.innerHTML = '';
      footerEl.style.display = 'none';
    }
    if (window.MdwRelatedSites) window.MdwRelatedSites.renderWelcome(settings);
  }
  /** 首頁捲回最上方（#content 是閱讀器與首頁共用的捲動容器）。 */
  function resetHomeScroll() {
    const content = $('content');
    if (!content) return;
    content.scrollTop = 0;
    // 部分瀏覽器（iOS Safari）在 display 切換的同一幀寫入會被版面重算蓋掉，下一幀再補一次。
    requestAnimationFrame(() => {
      // 只補首頁：這一幀裡可能已經換成搜尋結果頁並還原了捲動位置，不要蓋掉（2026-12-21 UI/UX 審計第 2 項）
      const welcome = $('welcomeScreen');
      if (!welcome || welcome.style.display === 'none') return;
      if (state.currentFile === null && content.scrollTop !== 0) content.scrollTop = 0;
    });
  }

  // ── Go Home: close reader, return to welcome screen ────────
  // ── 開經文的載入過程（UX 第 6 批）─────────────────────────
  // 快的時候不閃：遮罩延遲 150 毫秒才出現；從一篇換到另一篇時，舊內容先變淡留著，
  // 遮罩不加模糊。慢的時候（超過 1 秒、畫面又是空的）顯示幾行灰色骨架。
  // 新內容到了以 150 毫秒淡入。
  const LOADING_DELAY_MS = 150;
  // 網路慢：骨架之後再等一段還沒好，就改說「網路較慢」並給「重新載入／回首頁」，不讓人對著不動的轉圈
  const SLOW_NETWORK_MS = 8000;
  const SKELETON_DELAY_MS = 1000;
  const contentLoadingRt = { showTimer: 0, skeletonTimer: 0, slowTimer: 0 };

  function clearContentLoadingTimers() {
    clearTimeout(contentLoadingRt.showTimer);
    clearTimeout(contentLoadingRt.skeletonTimer);
    clearTimeout(contentLoadingRt.slowTimer);
    contentLoadingRt.showTimer = 0;
    contentLoadingRt.skeletonTimer = 0;
    contentLoadingRt.slowTimer = 0;
  }

  /** 載入遮罩的文字：一般「載入中…」，網路慢時換成說明＋按鈕。 */
  function setContentLoadingSlow(loading, on) {
    loading.classList.toggle('is-very-slow', on);
    const txt = loading.querySelector('.content-loading-text');
    if (txt) txt.textContent = on ? '網路較慢，還在載入…' : '載入中…';
    const acts = loading.querySelector('.content-loading-actions');
    if (acts) acts.hidden = !on;
  }

  function beginContentLoading() {
    const loading = $('contentLoading');
    const welcome = $('welcomeScreen');
    const wrapper = $('contentWrapper');
    clearContentLoadingTimers();
    const keepOld = !!wrapper && getComputedStyle(wrapper).display !== 'none' && !!$('markdownBody')?.firstElementChild;
    if (welcome) welcome.style.display = 'none';
    if (wrapper) {
      wrapper.classList.remove('is-entering');
      if (keepOld) {
        wrapper.classList.add('is-stale');
        wrapper.setAttribute('aria-busy', 'true');
      } else {
        wrapper.style.display = 'none';
      }
    }
    if (!loading) return;
    loading.style.display = 'none';
    loading.classList.toggle('over-stale', keepOld);
    loading.classList.remove('is-slow');
    setContentLoadingSlow(loading, false);
    contentLoadingRt.showTimer = setTimeout(() => { loading.style.display = 'flex'; }, LOADING_DELAY_MS);
    contentLoadingRt.slowTimer = setTimeout(() => {
      setContentLoadingSlow(loading, true);
      a11yAnnounce('網路較慢，還在載入');
    }, SLOW_NETWORK_MS);
    if (!keepOld) {
      contentLoadingRt.skeletonTimer = setTimeout(() => loading.classList.add('is-slow'), SKELETON_DELAY_MS);
    }
  }

  /** 新內容到了（或載入失敗要顯示訊息）：收遮罩、淡入閱讀區。 */
  function endContentLoading() {
    if (window.MdwBootDoc) window.MdwBootDoc.shown();
    const loading = $('contentLoading');
    const wrapper = $('contentWrapper');
    clearContentLoadingTimers();
    if (loading) { loading.style.display = 'none'; loading.classList.remove('is-slow', 'over-stale'); setContentLoadingSlow(loading, false); }
    if (!wrapper) return;
    wrapper.classList.remove('is-stale');
    wrapper.removeAttribute('aria-busy');
    wrapper.style.display = 'block';
    // 重新觸發淡入。過去一律 void wrapper.offsetWidth 強制重排，經文剛換上時等於把整篇
    // 同步排版一次（830 KB 的經在手機上這一行 0.9 秒，4 倍降速約 3.5 秒）。
    // 有 Web Animations 就直接播，排版留給瀏覽器下一個畫格做；舊瀏覽器才退回 class＋重排。
    wrapper.classList.remove('is-entering');
    if (typeof wrapper.animate === 'function') {
      if (!(window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches)) {
        wrapper.animate([{ opacity: 0.45 }, { opacity: 1 }], { duration: 150, easing: 'cubic-bezier(0.2, 0.8, 0.2, 1)' });
      }
    } else {
      void wrapper.offsetWidth;
      wrapper.classList.add('is-entering');
    }
  }

  /** 回首頁：不留任何載入狀態。 */
  function resetContentLoading() {
    clearContentLoadingTimers();
    const loading = $('contentLoading');
    const wrapper = $('contentWrapper');
    if (loading) { loading.style.display = 'none'; loading.classList.remove('is-slow', 'over-stale'); setContentLoadingSlow(loading, false); }
    if (wrapper) { wrapper.classList.remove('is-stale', 'is-entering'); wrapper.removeAttribute('aria-busy'); }
  }

  // ═══════════════════════════════════════════════════════════
  // §4.6 畫面狀態卡：錯誤、離線、網路慢（10 種畫面狀態檢查，2026-12）
  // ═══════════════════════════════════════════════════════════
  //
  // 以前載入失敗只有一行「載入失敗: File not found」（英文、沒說怎麼辦），離線開沒存過的經
  // 也寫 File not found。這裡統一：先分出是哪一種失敗，再說人話＋給下一步的按鈕。
  // 按鈕用 data-state-act，由 document 上一個委派處理（setupStateCards）。

  /** 由失敗的回應做出帶 status／offline 的錯誤（Service Worker 離線時回 503 + {offline:true}）。 */
  async function httpError(res, fallback) {
    let data = null;
    try { data = await res.clone().json(); } catch (_) { /* 不是 JSON */ }
    const err = new Error((data && data.error) || fallback || `HTTP ${res.status}`);
    err.status = res.status;
    err.offline = !!(data && data.offline);
    err.code = (data && data.code) || '';
    return err;
  }

  /** 失敗的種類：offline／network／missing／login／forbidden／busy／server／unknown */
  function classifyLoadError(err) {
    if (err && err.offline) return 'offline';
    if (typeof navigator !== 'undefined' && navigator.onLine === false) return 'offline';
    const st = err && err.status;
    if (st === 404) return 'missing';
    if (st === 401) return 'login';
    if (st === 403) return 'forbidden';
    if (st === 429) return 'busy';
    if (st >= 500) return 'server';
    if (err && (err.name === 'TypeError' || /Failed to fetch|NetworkError|Load failed/i.test(err.message || ''))) return 'network';
    return 'unknown';
  }

  const LOAD_ERROR_TEXT = {
    offline: { icon: '📶', title: '目前沒有網路', body: '這一篇還沒存到這台裝置，連上網路後再試一次。讀過的經文離線也能看。' },
    network: { icon: '📶', title: '連不上伺服器', body: '可能是網路不穩，或網站正在更新。請稍等一下再試。' },
    missing: { icon: '📄', title: '找不到這一篇', body: '經文可能已改名或移到別的資料夾。可以用經名搜尋看看。' },
    login: { icon: '🔒', title: '需要登入', body: '這個內容要登入後才能看。' },
    forbidden: { icon: '🔒', title: '沒有權限', body: '這個帳號不能看這個內容。' },
    busy: { icon: '⏳', title: '同時讀取的人太多', body: '請等幾秒再試一次。' },
    server: { icon: '🛠️', title: '網站暫時出了問題', body: '不是你的操作造成的。請稍等一下再試；一直不行請告訴管理員。' },
    unknown: { icon: '⚠️', title: '載入失敗', body: '請再試一次。' },
  };

  /**
   * 狀態卡 HTML：圖示、標題、說明、按鈕（{ act, label, primary, arg }）、小字。
   * role=alert 讓讀屏念出來；compact 用在側欄。
   */
  function stateCardHtml({ icon = '', title = '', body = '', actions = [], note = '', compact = false, role = 'alert' }) {
    const btns = actions.map(a => `<button type="button" class="state-card-btn${a.primary ? ' primary' : ''}" data-state-act="${escHtml(a.act)}"${a.arg != null ? ` data-state-arg="${escHtml(a.arg)}"` : ''}>${escHtml(a.label)}</button>`).join('');
    return `<div class="state-card${compact ? ' compact' : ''}" role="${role}">`
      + (icon ? `<div class="state-card-icon" aria-hidden="true">${uiIconsMod().iconHtml(icon, compact ? 26 : 36)}</div>` : '')
      + (title ? `<div class="state-card-title">${escHtml(title)}</div>` : '')
      + (body ? `<p class="state-card-body">${body}</p>` : '')
      + (btns ? `<div class="state-card-actions">${btns}</div>` : '')
      + (note ? `<div class="state-card-note">${escHtml(note)}</div>` : '')
      + '</div>';
  }

  /** 錯誤卡：依失敗種類換說法；retryAct 是「再試一次」要做的事。 */
  function loadErrorHtml(err, { what = '', retryAct = '', retryArg = null, extra = [], compact = false } = {}) {
    const kind = classifyLoadError(err);
    const t = LOAD_ERROR_TEXT[kind] || LOAD_ERROR_TEXT.unknown;
    const actions = [];
    // 找不到（404）再試也一樣：不給「再試一次」，改由下一個按鈕（例如用經名搜尋）當主要動作
    if (retryAct && kind !== 'missing') actions.push({ act: retryAct, arg: retryArg, label: '再試一次', primary: true });
    const more = extra.filter(a => !a.only || a.only.includes(kind)).map(a => Object.assign({}, a));
    if (!actions.length && more.length) more[0].primary = true;
    actions.push(...more);
    const code = err && err.status ? `錯誤代碼 ${err.status}` : '';
    return stateCardHtml({ icon: t.icon, title: what ? `${what}：${t.title}` : t.title, body: escHtml(t.body), actions, note: code, compact });
  }

  /** 經文開不起來：在閱讀區顯示錯誤卡（不再加一個重複的 toast），並收起卷終頁尾。 */
  function showFileLoadError(filePath, err) {
    const body = $('markdownBody');
    state.loadError = filePath; // 錯誤畫面不是經文：不記閱讀位置，標題列的進度歸零
    titleCardMod().refreshProgress();
    const name = String(filePath || '').replace(/^dict:/, '').split('/').pop().replace(/(?:\.md|\.page\.html)$/i, '');
    const extra = [
      { act: 'find-name', arg: name, label: '用經名搜尋', only: ['missing'] },
      { act: 'home', label: '回首頁' },
    ];
    if (body) body.innerHTML = loadErrorHtml(err, { retryAct: 'retry-file', retryArg: filePath, extra });
    const footer = $('readerFooter');
    if (footer) { footer.hidden = true; footer.innerHTML = ''; }
    const wrapper = $('contentWrapper');
    if (wrapper) wrapper.classList.remove('has-reader-footer');
    a11yAnnounce(`${name}：${(LOAD_ERROR_TEXT[classifyLoadError(err)] || LOAD_ERROR_TEXT.unknown).title}`);
  }


  function setupStateCards() {
    document.addEventListener('click', (e) => {
      const b = e.target.closest && e.target.closest('[data-state-act]');
      if (!b) return;
      const act = b.getAttribute('data-state-act');
      const arg = b.getAttribute('data-state-arg') || '';
      switch (act) {
        case 'retry-file': if (arg || state.currentFile) openFile(arg || state.currentFile); break;
        case 'home': goHome(); break;
        case 'find-name': {
          const sel = $('searchFolderSelect');
          if (sel) sel.value = '__FILENAME_ONLY__';
          const input = $('globalSearchInput');
          if (input) input.value = arg;
          openSidebarTab('search');
          performGlobalSearch(arg);
          break;
        }
        case 'retry-tree': loadTree(); break;
        case 'retry-search': {
          const q = ($('globalSearchInput') && $('globalSearchInput').value.trim()) || arg;
          if (q) performGlobalSearch(q);
          break;
        }
        case 'retry-listen': listenLoad(true).then(() => { if (listenRt.visible) renderListenView(); }); renderListenView(); break;
        case 'search-loose': setSearchMode('loose'); break;
        case 'search-all-folders': { const sel = $('searchFolderSelect'); if (sel) sel.value = ''; performGlobalSearch(arg); break; }
        case 'search-term': { const input = $('globalSearchInput'); if (input) input.value = arg; performGlobalSearch(arg); break; }
        case 'search-term-open': {
          const input = $('globalSearchInput'); if (input) input.value = arg;
          const sel = $('searchFolderSelect'); if (sel && sel.value === '__FILENAME_ONLY__') sel.value = '';
          if (isNarrowView() && state.dictSidebarOpen) toggleDictSidebar(false);
          openSidebarTab('search'); performGlobalSearch(arg); break;
        }
        case 'search-dict': { if (!state.dictSidebarOpen) toggleDictSidebar(true); lookupDictWord(arg); break; }
        case 'dict-mode': { const tab = document.querySelector(`#dictTabs .dict-tab[data-mode="${CSS.escape(arg)}"]`); if (tab) tab.click(); break; }
        case 'login': openAccountAuth('login'); break;
        default: break;
      }
    });
    // 連線恢復：畫面上還掛著「沒有網路」的卡就自動重試一次
    window.addEventListener('online', () => {
      const card = document.querySelector('#markdownBody .state-card [data-state-act="retry-file"]');
      if (card && state.currentFile) openFile(state.currentFile);
      if (listenRt.visible && !listenRt.data) listenLoad(true).then(() => { if (listenRt.visible) renderListenView(); });
      if (document.querySelector('#fileTree .state-card')) loadTree();
    });
    // 搜尋分頁一開始就列出最近搜尋（index.html 的靜態提示沒有這一段）
    const sr = $('searchResults');
    if (sr && sr.querySelector('.search-start')) sr.innerHTML = searchStartHtml();
  }

  /** 放掉目前這一篇的虛擬捲動、大綱、科判（回首頁、打開互動網頁時）。tocText：大綱欄改顯示的說明。 */
  function releaseDocument(tocText = '開啟檔案後顯示大綱') {
    // Release any virtualized document and full-render scroll-spy observer so
    // returning home doesn't pin a large file's index, TOC rows, or headings.
    teardownVirtual();
    disconnectScrollSpy();
    if (window.MdwKepan && typeof window.MdwKepan.onDocumentClosed === 'function') window.MdwKepan.onDocumentClosed();
    headingTextMap.clear();
    cachedLineAnchors = [];
    resetTocFilterUI();
    const tocList = $('tocList');
    state._outlineItems = [];
    if ($('tocMindmapBtn')) $('tocMindmapBtn').hidden = true;
    if (tocList) {
      tocList.innerHTML = `<div class="panel-placeholder"><span class="panel-placeholder-icon">📑</span><span>${escHtml(tocText)}</span></div>`;
    }
  }

  function goHome(clearUrl = true) {
    if (clearUrl && splitMod().isPane) { splitMod().closeSelf(); return; } // 對讀的內嵌頁沒有首頁：關掉它
    // Invalidate every pending open, including operations that cannot be aborted
    // (for example response-body decoding), before changing the visible screen.
    if (window.MdwBootDoc) window.MdwBootDoc.shown();
    state._openToken++;
    if (state._openFileAbort) {
      state._openFileAbort.abort();
      state._openFileAbort = null;
    }
    state.currentFile = null;
    ttsScheduleRepaint(); // 朗讀：收起右上角的朗讀鍵、清掉跟讀高亮（音檔繼續播，播放列可回到朗讀位置）
    try { renderHomeResume(); } catch (_) {} // 首頁的「繼續聽」（啟動時朗讀區塊可能還沒初始化）

    releaseDocument('開啟檔案後顯示大綱');
    htmlPageMod().close();
    updateEntryNav();

    closeListenView();
    closeFolderView();
    closeSearchView();
    srpHideNav();
    const welcome = $('welcomeScreen');
    const wrapper = $('contentWrapper');
    const loading = $('contentLoading');

    resetContentLoading();
    if (welcome) welcome.style.display = 'flex';
    if (wrapper) wrapper.style.display = 'none';
    if (loading) loading.style.display = 'none';

    // 「繼續閱讀」與問候語要反映剛剛讀到哪裡、現在幾點
    renderHome();

    // 首頁與閱讀器共用同一個捲動容器 #content。剛讀完的經文捲到多深，
    // scrollTop 就原樣留到首頁，畫面會停在中段（常是公告那一區）。
    // 回首頁一律從最上方的每日經文開始。
    resetHomeScroll();

    // 回到首頁是唯一適合談安裝的時機（閱讀中打擾最不可取）。每次回首頁
    // 重新評估：使用者可能剛讀完第二篇，正好跨過門檻。
    maybeShowInstallCard();

    if (clearUrl) {
      // Clear URL query parameters（換過的經句留著 ?verse=，網址列永遠對應畫面上那一句）
      history.pushState(null, '', homeVerseUrl());
    }

    // Reset document title
    document.title = `${state.siteName} — 佛典經論閱讀器`;

    // Clear active file indicator & tree highlight
    updateActiveFileUI(null);
    $$('.tree-item-row.active').forEach(el => el.classList.remove('active'));

    // Close page search if open
    closePageSearch();
  }

  // ── Platform Detection & Welcome Shortcuts ──────────────────
  function detectPlatform() {
    const ua = navigator.userAgent || '';
    const platform = navigator.platform || '';

    const isiPhone = /iPhone|iPod/i.test(ua);
    const isiPad = /iPad/i.test(ua) || (platform === 'MacIntel' && navigator.maxTouchPoints > 1);
    const isIOS = isiPhone || isiPad;
    const isMac = !isIOS && (/Mac/i.test(platform) || /Macintosh/i.test(ua));
    const isAndroidMobile = /Android|webOS|BlackBerry|IEMobile|Opera Mini/i.test(ua);

    if (isiPhone) return 'iphone';
    if (isIOS) return 'ios';
    if (isMac) return 'mac';
    if (isAndroidMobile) return 'mobile';
    return 'pc';
  }

  // ═══════════════════════════════════════════════════════════
  // §3 SUGGEST LIST (Homepage Recommend & Hot) → 已搬到 suggest-list.js（2026-12）
  // ═══════════════════════════════════════════════════════════
  // 這裡只留轉接：第一次用到才建立，需要的工具從這裡傳進去，呼叫端不用改。
  let _suggestListMod = null;
  function suggestListMod() {
    if (!_suggestListMod) _suggestListMod = window.MdwSuggestList.create({ $, appConfig, escHtml, log, openFile, renderHome, state, wikilinkIndex });
    return _suggestListMod;
  }
  function fetchSuggestList(...args) { return suggestListMod().fetchSuggestList(...args); }
  function resolveSuggestPath(...args) { return suggestListMod().resolveSuggestPath(...args); }

  // ═══════════════════════════════════════════════════════════
  // §4 HOME（首頁） → 已搬到 home-page.js（2026-12）
  // ═══════════════════════════════════════════════════════════
  // 這裡只留轉接：第一次用到才建立，需要的工具從這裡傳進去，呼叫端不用改。
  // HOME_NOTICE_COLLAPSED 後台設定頁也會用，所以留在這裡宣告、傳進去。
  let _homePageMod = null;
  function homePageMod() {
    if (!_homePageMod) _homePageMod = window.MdwHomePage.create({ $, HOME_NOTICE_COLLAPSED, STORAGE_KEYS, activateSearchPanel, animateOut, appConfig, cancelLeave, copyShareText, escHtml, fetchSuggestList, isMobileBrowser, libraryFolderOf, libraryProgressPct, libraryTitleOf, openFile, openFolderView, openMediaLightbox, renderHomeReview, resolveSuggestPath, restoreReadProgress, setupShareCard, smoothBehavior, state, storage, toggleDictSidebar, updateSidebarBackdrop, pinHomeHits: (...a) => sutraNamesMod().pinHomeHits(...a) });
    return _homePageMod;
  }
  function renderHome(...args) { return homePageMod().renderHome(...args); }
  function renderHomeVerse(...args) { return homePageMod().renderHomeVerse(...args); }
  function renderHomeContinue(...args) { return homePageMod().renderHomeContinue(...args); }
  function renderHomePaths(...args) { return homePageMod().renderHomePaths(...args); }
  function homeAllFiles(...args) { return homePageMod().homeAllFiles(...args); }
  function halfwidthAlnum(...args) { return homePageMod().halfwidthAlnum(...args); }
  function homeSearchKey(...args) { return homePageMod().homeSearchKey(...args); }
  function homeTitleMatches(...args) { return homePageMod().homeTitleMatches(...args); }
  function openRandomScripture(...args) { return homePageMod().openRandomScripture(...args); }
  function renderHomeNotice(...args) { return homePageMod().renderHomeNotice(...args); }
  function openAnnouncementArticle(...args) { return homePageMod().openAnnouncementArticle(...args); }
  function setupHome(...args) { return homePageMod().setupHome(...args); }

  const HOME_NOTICE_COLLAPSED = 3; // 後台沒設定時的預設
  // ═══════════════════════════════════════════════════════════
  // §4 首頁：每日經句換一句、分享早安圖、選字製作早安圖 → 已搬到 home-share.js（2026-12）
  // ═══════════════════════════════════════════════════════════
  // 這裡只留轉接：第一次用到才建立，需要的工具從這裡傳進去，呼叫端不用改。
  // QUOTE_CARD_MAX 選字工具列也會用，留在這裡宣告；未登入時記住的選取用 takePendingQuoteCard() 取走。
  let _homeShareMod = null;
  function homeShareMod() {
    if (!_homeShareMod) _homeShareMod = window.MdwHomeShare.create({ $, accountApi, downloadBlob, fallbackCopy, openAccountAuth, renderHomeVerse, showToast, state, storage });
    return _homeShareMod;
  }
  function homeVerseUrl(...args) { return simpleModeMod().isOn() ? simpleModeMod().homeUrl() : homeShareMod().homeVerseUrl(...args); }
  function quoteCardLength(...args) { return homeShareMod().quoteCardLength(...args); }
  function makeQuoteCard(...args) { return homeShareMod().makeQuoteCard(...args); }
  function copyShareText(...args) { return homeShareMod().copyShareText(...args); }
  function isPhoneOrTablet(...args) { return homeShareMod().isPhoneOrTablet(...args); }
  function setupShareCard(...args) { return homeShareMod().setupShareCard(...args); }
  function takePendingQuoteCard(...args) { return homeShareMod().takePendingQuoteCard(...args); }

  const QUOTE_CARD_MAX = 60;
  // ═══════════════════════════════════════════════════════════
  // §5 TREE VIEW (File Browser)
  // ═══════════════════════════════════════════════════════════

  async function loadTree() {
    const container = $('fileTree');
    try {
      // 精簡版經目（不帶重複的 path／type，約小一半），由 file-tree.js 補回成 /api/tree 的結構
      const res = await fetch('/api/tree-lite');
      if (!res.ok) throw await httpError(res, '目錄讀取失敗');
      state.treeData = window.MdwFileTree.expandLite(await res.json());
      buildWikilinkIndex(state.treeData);
      buildFileSizeMap(state.treeData);
      populateSearchFolderSelect(state.treeData);
      renderFileTree();
      userGuideMod().refresh();
      sutraNamesMod().load().then(() => { if (state.fileTreeFilter) renderFileTree(); });
      reconcileMovedLibraryFiles();
      refreshReaderFooter();
    } catch (err) {
      container.innerHTML = loadErrorHtml(err, { what: '經目', retryAct: 'retry-tree', compact: true });
      showToast('檔案目錄載入失敗，請重新整理', 'error');
    }
  }

  // Walk the tree once and record every file's byte size, so openFile can decide
  // whether to take the virtualized path without an extra network round-trip.
  function buildFileSizeMap(nodes) {
    state.fileSizes.clear();
    const files = new Set();
    state.treeFileSet = files;
    (function walk(list) {
      if (!Array.isArray(list)) return;
      for (const n of list) {
        if (n.type === 'file' && n.path) files.add(n.path);
        if (n.type === 'file' && typeof n.size === 'number') {
          state.fileSizes.set(n.path, n.size);
        }
        if (n.children) walk(n.children);
      }
    })(nodes);
  }

  function populateSearchFolderSelect(nodes) {
    const select = $('searchFolderSelect');
    if (!select) return;

    const currentVal = select.value;
    const folders = [];

    function extractFolders(list) {
      if (!Array.isArray(list)) return;
      for (const node of list) {
        if (node.type === 'directory') {
          folders.push({
            path: node.path,
            name: node.name
          });
          if (node.children) {
            extractFolders(node.children);
          }
        }
      }
    }

    extractFolders(nodes);
    folders.sort((a, b) => a.path.localeCompare(b.path, 'zh-TW'));

    // 選單文字精簡（側欄窄、要跟「只搜本頁」擠同一列）；跟結果頁的範圍選單同名
    let html = '<option value="">📁 所有資料夾</option>';
    html += '<option value="__FILENAME_ONLY__">🏷️ 只比對經名</option>';
    html += '<option value="__CURRENT_FILE__">📄 只搜本頁</option>';
    folders.forEach(f => {
      const depth = (f.path.match(/\//g) || []).length;
      const indent = depth > 0 ? '&nbsp;&nbsp;'.repeat(depth) + '└ ' : '';
      html += `<option value="${escHtml(f.path)}">${indent}📁 ${escHtml(f.name)} (${escHtml(f.path)})</option>`;
    });
    select.innerHTML = html;
    if (currentVal) {
      select.value = currentVal;
    }
  }

  /**
   * 側欄即時篩選（檔案瀏覽器與本頁大綱共用）的正規化工具：
   * 轉小寫，並在開啟簡繁字組比對或簡體顯示時將字元折疊為字組代表字。
   */
  /**
   * 側欄篩選（檔案瀏覽器、本頁大綱）比對用：全形英數轉半形（Ｔ０２３５ = T0235）、
   * 英文轉小寫、去掉書名號與引號（《金剛經》 = 金剛經），開啟簡繁字組時再摺疊簡繁。
   */
  function foldSidebarFilterText(str) {
    if (!str) return '';
    const lower = halfwidthAlnum(str).toLowerCase().replace(/[《》〈〉「」『』]/g, '');
    const sv = s2tQueryEnabled() ? window.mdSearchVariants : null;
    return sv ? sv.fold(lower) : lower;
  }

  /**
   * 篩選字串拆成多個關鍵字：中間空一格（半形、全形空白、連續空白都算）就是「且」(AND)，
   * 每個關鍵字都要出現才算命中。頭尾空白忽略；只剩書名號的詞略過。
   */
  function parseSidebarFilterTerms(query) {
    const q = halfwidthAlnum(query || '').trim();
    if (!q) return [];
    return q.split(/\s+/).map(foldSidebarFilterText).filter(Boolean);
  }

  function matchesSidebarFilter(text, foldedTerms) {
    if (!foldedTerms || foldedTerms.length === 0) return true;
    const target = foldSidebarFilterText(text);
    for (let i = 0; i < foldedTerms.length; i++) {
      if (!target.includes(foldedTerms[i])) return false;
    }
    return true;
  }

  /**
   * 依關鍵字遞迴篩選檔案樹：
   * - 若資料夾或上層路徑已命中，保留其下子項目（或有更精確命中時只留命中項）
   * - 若檔案本身（檔名或完整相對路徑）命中全部詞組則保留
   * - 只要子樹中有任何命中檔案，即保留該上層資料夾
   */
  function filterTreeNodes(nodes, foldedTerms) {
    if (!Array.isArray(nodes)) return [];
    if (!foldedTerms || foldedTerms.length === 0) return nodes;
    const out = [];
    for (const node of nodes) {
      if (node.type === 'directory') {
        const selfMatch = matchesSidebarFilter(`${node.path || ''} ${node.name || ''}`, foldedTerms);
        const filteredChildren = filterTreeNodes(node.children || [], foldedTerms);
        if (filteredChildren.length > 0) {
          out.push({ ...node, children: filteredChildren });
        } else if (selfMatch && Array.isArray(node.children) && node.children.length > 0) {
          out.push({ ...node });
        }
      } else {
        if (matchesSidebarFilter(`${node.path || ''} ${node.name || ''}`, foldedTerms)) {
          out.push(node);
        }
      }
    }
    return out;
  }

  // 畫樹（renderTreeNodes／renderFileTree／展開摺疊／找列）→ 已搬到 file-tree.js（2026-12，
  // 資料夾展開才畫下一層）。這裡只留轉接：第一次用到才建立，呼叫端不用改。
  let _fileTreeMod = null;
  function fileTreeMod() {
    if (!_fileTreeMod) _fileTreeMod = window.MdwFileTree.create({ $, $$, state, escHtml, openFile: openFromSidebar, openFolderView, sortTreeNodes, filterTreeNodes, parseSidebarFilterTerms, countFiles, updateCollapseBtnUI, renderTreeMains: (q) => sutraNamesMod().renderTreeMains(q) });
    return _fileTreeMod;
  }
  function renderTreeNodes(...args) { return fileTreeMod().renderTreeNodes(...args); }
  function renderFileTree(...args) { return fileTreeMod().renderFileTree(...args); }
  function collapseAllFolders(...args) { return fileTreeMod().collapseAllFolders(...args); }
  function expandTreeAncestors(...args) { return fileTreeMod().expandTreeAncestors(...args); }
  function findTreeRow(...args) { return fileTreeMod().findTreeRow(...args); }

  // ── 檔案瀏覽器篩選日誌與數據分析（含注音/拼音組字感知與靜止去抖）──────
  // 中文輸入法（注音、拼音）在選字完成前會連續觸發 input 事件，且使用者打一個詞
  // 可能分兩三次選字。因此：
  //   1. compositionstart 期間一律不排程日誌，待 compositionend 才開始計時；
  //   2. 純注音符號（ㄅ–ㄩ 與聲調符號）不送出日誌；
  //   3. 輸入框完全無動作滿 FILE_TREE_FILTER_LOG_DEBOUNCE_MS (1200ms) 後才送出，
  //      且與上一筆已記錄字串相同時不重複送出。
  const FILE_TREE_FILTER_LOG_DEBOUNCE_MS = 1200;
  const BOPOMOFO_ONLY_RE = /^[\u3105-\u312F\u02CA\u02C7\u02CB\u02D9\s]+$/;
  let _fileFilterLogTimer = null;
  let _isFileFilterComposing = false;
  let _lastLoggedFileTreeFilter = '';

  function sendFileTreeFilterEvent(query, matches) {
    const q = String(query || '').trim();
    if (!q) return;
    try {
      fetch('/api/tree-filter-event', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ query: q, matches: Number(matches) || 0 }),
        keepalive: true
      }).catch(() => {});
    } catch (_) {}
  }

  function cancelFileTreeFilterLog() {
    if (_fileFilterLogTimer) {
      clearTimeout(_fileFilterLogTimer);
      _fileFilterLogTimer = null;
    }
  }

  function scheduleFileTreeFilterLog(rawQuery) {
    cancelFileTreeFilterLog();
    if (_isFileFilterComposing) return;
    const q = String(rawQuery == null ? state.fileTreeFilter : rawQuery).trim();
    if (!q || BOPOMOFO_ONLY_RE.test(q)) return;

    _fileFilterLogTimer = setTimeout(() => {
      _fileFilterLogTimer = null;
      if (_isFileFilterComposing) return;
      const finalQ = String(state.fileTreeFilter || '').trim();
      if (!finalQ || BOPOMOFO_ONLY_RE.test(finalQ)) return;
      if (finalQ === _lastLoggedFileTreeFilter) return;
      _lastLoggedFileTreeFilter = finalQ;
      sendFileTreeFilterEvent(finalQ, state._lastFileTreeFilterMatches || 0);
    }, FILE_TREE_FILTER_LOG_DEBOUNCE_MS);
  }

  function applyFileTreeFilter(rawQuery) {
    const val = rawQuery == null ? '' : String(rawQuery);
    state.fileTreeFilter = val;
    const input = $('fileTreeFilterInput');
    if (input && input.value !== val) input.value = val;
    const clearBtn = $('fileTreeFilterClear');
    if (clearBtn) clearBtn.hidden = !val.trim();
    if (!val.trim()) {
      cancelFileTreeFilterLog();
      _lastLoggedFileTreeFilter = '';
    }
    renderFileTree();
  }

  const ICON_COLLAPSE_ALL = `<svg width="13" height="13" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M3 3.5L8 6.5L13 3.5"/><path d="M3 12.5L8 9.5L13 12.5"/></svg>`;
  const ICON_EXPAND_ALL = `<svg width="13" height="13" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M3 6.5L8 3.5L13 6.5"/><path d="M3 9.5L8 12.5L13 9.5"/></svg>`;

  function updateCollapseBtnUI(btn, isExpanded) {
    if (!btn) return;
    if (isExpanded) {
      btn.innerHTML = ICON_COLLAPSE_ALL;
      btn.title = '摺疊全部';
    } else {
      btn.innerHTML = ICON_EXPAND_ALL;
      btn.title = '展開全部';
    }
  }

  function sortTreeNodes(nodes, sortMode) {
    if (!Array.isArray(nodes)) return [];
    // Deep-clone to avoid mutating original data
    const cloned = nodes.map(n => Array.isArray(n.children)
      ? { ...n, children: sortTreeNodes(n.children, sortMode) }
      : { ...n }
    );
    return cloned.sort((a, b) => {
      // Always keep directories before files
      if (a.type !== b.type) return a.type === 'directory' ? -1 : 1;
      switch (sortMode) {
        case 'name-asc':
          return a.name.localeCompare(b.name, 'zh-TW', { numeric: true, sensitivity: 'base' });
        case 'name-desc':
          return b.name.localeCompare(a.name, 'zh-TW', { numeric: true, sensitivity: 'base' });
        case 'modified-desc': {
          const tA = a.mtime ? Date.parse(a.mtime) || 0 : 0;
          const tB = b.mtime ? Date.parse(b.mtime) || 0 : 0;
          if (tA !== tB) return tB - tA;
          return a.name.localeCompare(b.name, 'zh-TW', { numeric: true, sensitivity: 'base' });
        }
        case 'modified-asc': {
          const tA = a.mtime ? Date.parse(a.mtime) || 0 : 0;
          const tB = b.mtime ? Date.parse(b.mtime) || 0 : 0;
          if (tA !== tB) return tA - tB;
          return a.name.localeCompare(b.name, 'zh-TW', { numeric: true, sensitivity: 'base' });
        }
        default:
          return a.name.localeCompare(b.name, 'zh-TW', { numeric: true, sensitivity: 'base' });
      }
    });
  }

  function countFiles(node) {
    if (node.type === 'file') return 1;
    return (node.children || []).reduce((sum, c) => sum + countFiles(c), 0);
  }

  // 標題列的經名（兩行標題）與本篇小卡 → 已搬到 title-card.js（2026-12）
  let _titleCardMod = null;
  function titleCardMod() {
    if (!_titleCardMod) _titleCardMod = window.MdwTitleCard.create({
      $, docTitleParts, escHtml, isNarrowView, isPhoneOrTablet, openFile, openFolderView, openSidebarTab, revealInFileTree, state, toggleBookmark,
      onActiveFileChange: syncSearchScopeForFile,
      isHtmlPage: (p) => window.MdwHtmlPage.isPage(p),
      htmlPagePct: () => htmlPageMod().pct(),
      openSplitPicker: () => splitMod().openPicker(splitMod().isOn() ? 0 : 'new'),
      splitOn: () => splitMod().isOn() || splitMod().isPane,
      onSubChange: () => splitMod().titleChanged(),
      hideSelectionPopup: () => hideSelectionPopup(),
      readerFooterModel: (...a) => readerFooterMod().readerFooterModel(...a),
      readerFooterShare: (...a) => readerFooterMod().readerFooterShare(...a),
    });
    return _titleCardMod;
  }
  function updateActiveFileUI(...args) { titleCardMod().updateActiveFileUI(...args); splitMod().onMainFileChange(!!args[0]); abideMod().sync(); }
  function setupTitleCard(...args) { return titleCardMod().setupTitleCard(...args); }

  // 互動網頁（.page.html，放在隔離的內嵌頁）→ html-page.js（2026-12）
  let _htmlPageMod = null;
  function htmlPageMod() {
    if (!_htmlPageMod) _htmlPageMod = window.MdwHtmlPage.create({
      $, state, addRecentFile, endContentLoading, httpError, openFile, openFolderView, rememberDocTitle, showFileLoadError, showToast, updateActiveFileUI, updateRecentProgress,
      isPane: () => splitMod().isPane,
      onProgress: () => titleCardMod().refreshProgress(),
      onTouched: () => splitMod().pageTouched(),
      // 收起上一篇的內文、頁頂路徑與卷終頁尾，頁內搜尋、朗讀才不會讀到看不見的舊經文
      releaseDocument: (tocText) => {
        releaseDocument(tocText);
        for (const id of ['markdownBody', 'contentHeader', 'readerFooter']) if ($(id)) $(id).innerHTML = '';
        if ($('readerFooter')) $('readerFooter').hidden = true;
        if ($('content')) $('content').scrollTop = 0;
      },
      saveLastRead: (filePath) => {
        if (!splitMod().isPane) storage.setJson(STORAGE_KEYS.LAST_READ_PROGRESS, { filePath, scrollTop: 0, line: null, timestamp: Date.now() });
      },
    });
    return _htmlPageMod;
  }
  const isHtmlPage = (p) => window.MdwHtmlPage.isPage(p);

  // 對讀（左右／上下同時開兩篇或三篇）→ split-view.js（2026-12）
  let _splitMod = null;
  function splitMod() {
    if (!_splitMod) {
      _splitMod = window.MdwSplitView.create({
        $, a11yAnnounce, applyStoredPref, captureTopAnchor, closeMobileSidebars, escHtml, findTreeRow, homeAllFiles, homeTitleMatches, isImeKey, isVirtualMode, openAccountAuth, openFile, recalibrateVirtualGeometry, resolveBookmarkLine, scrollToLineVirtual, showToast, state, topVisibleLine,
        lastReadFile: () => (storage.getJson(STORAGE_KEYS.LAST_READ_PROGRESS) || {}).filePath || null,
        pinHomeHits: (...a) => sutraNamesMod().pinHomeHits(...a),
        readerFooterModel: (...a) => readerFooterMod().readerFooterModel(...a),
        related: (...a) => sutraNamesMod().related(...a),
        openSidebarTab, revealInFileTree,
        titleInfo: () => titleCardMod().info(),
        refreshSub: () => titleCardMod().refreshSub(),
        virtualHeads: () => { const v = state.virtual; return v ? (v._tocNodes || (v._tocNodes = buildVirtualTocNodes(v))).map(n => ({ h: n.h, line: n.ls })) : []; },
        openFindBar: () => pageSearch().openPageSearch(),
        closeFindBar: () => closePageSearch(),
        find: { run: (q) => pageSearch().findQuiet(q), go: (i) => pageSearch().goToMatch(i), clear: () => pageSearch().clearFind() },
        notes: { labels: () => window.MdwSectionLabel, list: () => (state.currentFile ? highlightsOf(state.currentFile) : []), here: () => notesPanelMod().noteHere(), go: (id, edit) => notesPanelMod().notesPanelGo(id, edit), isLost: (id) => !!hlRt.lost[id] },
        refreshNotes: () => notesPanelMod().refreshTarget(),
        syncNotesHere: () => notesPanelMod().syncNotesPanelHere(),
      });
      window.mdwSplit = _splitMod;
    }
    return _splitMod;
  }
  /** 左側欄點選的經文：對讀時開在選定的那一邊，平常就是 openFile。 */
  function openFromSidebar(...args) { return splitMod().openFromSidebar(...args); }

  /** 對讀的另一邊改了偏好（storage 事件）：這邊照著套用，不再存一次。 */
  function applyStoredPref(key, val) {
    switch (key) {
      case STORAGE_KEYS.THEME: applyTheme(val, false); break;
      case STORAGE_KEYS.FONT_SIZE: if (parseInt(val, 10)) applyFontSize(parseInt(val, 10), false); break;
      case STORAGE_KEYS.TEXT_ALIGN: applyTextAlign(val, false); break;
      case STORAGE_KEYS.LINE_HEIGHT: applyLineHeight(val, false); break;
      case STORAGE_KEYS.HL_STYLE: applyHighlightStyle(val, false); nudgeHighlightRepaint(); break;
      case STORAGE_KEYS.MAX_WIDTH: if (isMobileBrowser()) applyMaxWidth(val, false); break;
      case STORAGE_KEYS.MAX_WIDTH_DESKTOP: if (!isMobileBrowser()) applyMaxWidth(val, false); break;
      case STORAGE_KEYS.AUTO_S2T: applyAutoS2T(val === 'true', false); break;
      case STORAGE_KEYS.READ_PROGRESS_ENABLED: applyAutoReadProgress(val === 'true', false); break;
      case STORAGE_KEYS.DISPLAY_SCRIPT: if (val !== state.displayScript) applyDisplayScript(val, false); break;
      case window.MdwReadingFont.STORAGE_KEY: applyReadingFont(val, { save: false }); break;
      default: break;
    }
  }

  /** 開檔、回首頁時：沒有開著經文，「只搜本頁」自動關掉，範圍回到原本的。 */
  function syncSearchScopeForFile(hasFile) {
    if (isHtmlPage(state.currentFile)) hasFile = false; // 互動網頁的內文不在全文索引裡，沒有「只搜本頁」
    const sel = $('searchFolderSelect');
    if (!hasFile && sel && sel.value === '__CURRENT_FILE__') {
      sel.value = state.searchScopeBeforeThisPage || '';
      state.searchScopeBeforeThisPage = '';
    }
    syncSearchThisPageBtn(hasFile);
  }

  /** 「只搜本頁」藥丸：只在開著經文時顯示；範圍是本頁時呈按下狀態，搜尋框提示也跟著改。 */
  function syncSearchThisPageBtn(hasFile = !!state.currentFile && !isHtmlPage(state.currentFile)) {
    const btn = $('searchThisPageBtn');
    const sel = $('searchFolderSelect');
    const on = !!(sel && sel.value === '__CURRENT_FILE__');
    if (btn) {
      btn.hidden = !hasFile;
      btn.setAttribute('aria-pressed', on ? 'true' : 'false');
      btn.classList.toggle('is-on', on);
      btn.title = on ? '正在只搜本頁，點一下改回原本的搜尋範圍' : '只在目前這部經裡搜尋，結果列在下方';
    }
    const input = $('globalSearchInput');
    if (input) input.placeholder = on ? '搜尋本頁…' : '搜尋所有檔案…';
    // 範圍選單跟藥丸在同一列：本頁那一項寫出經名，不要兩邊都只寫「只搜本頁」
    const opt = sel && sel.querySelector('option[value="__CURRENT_FILE__"]');
    if (opt) {
      const name = state.currentFile ? String(state.currentFile).split('/').pop().replace(/(?:\.md|\.page\.html)$/i, '') : '';
      opt.textContent = name ? `📄 本頁：${name}` : '📄 只搜本頁';
    }
  }

  /**
   * 麵包屑點擊：在左側檔案樹中定位某個資料夾或檔案，卷動到該列並閃爍提示。
   *
   * 側欄收合時先展開（行動版同時關閉辭典側欄），並切到「檔案瀏覽器」分頁；
   * 隱藏中的面板無法 scrollIntoView，因此卷動延到下一次版面配置之後。
   * 點的是資料夾時也一併展開它本身，讓使用者直接看到其中的經論。
   *
   * @param {string} treePath - 主樹相對路徑（不含 `dict:` 前綴）
   * @param {{ openSidebar?: boolean }} [opts] - openSidebar=false：側欄收合時不打開（只展開、捲動、閃爍）
   */
  function revealInFileTree(treePath, opts) {
    if (!treePath) return;
    if (splitMod().isPane) { window.parent.mdwSplit.revealTree(treePath, opts); return; } // 對讀時只有主頁有側欄
    const openSidebar = !opts || opts.openSidebar !== false;
    const sidebar = $('sidebar');
    if (openSidebar && sidebar && sidebar.classList.contains('collapsed')) {
      sidebar.classList.remove('collapsed');
      state.sidebarCollapsed = false;
      if ((isMobileBrowser() || window.innerWidth <= 768) && state.dictSidebarOpen) {
        toggleDictSidebar(false);
      }
      updateSidebarBackdrop();
    }
    const filesTab = document.querySelector('.sidebar-tab[data-tab="files"]');
    if (filesTab && !filesTab.classList.contains('active')) filesTab.click();

    let row = findTreeRow(treePath);
    if (!row && state.fileTreeFilter) {
      applyFileTreeFilter('');
      row = findTreeRow(treePath);
    }
    if (!row) return;
    expandTreeAncestors(row);
    if (row.classList.contains('tree-folder')) fileTreeMod().setFolderOpen(row, true);

    requestAnimationFrame(() => {
      row.scrollIntoView({ block: 'center', behavior: smoothBehavior() });
      // 移除後強制 reflow 再加回，連續點同一節點也會重新閃爍
      row.classList.remove('tree-reveal-flash');
      void row.offsetWidth;
      row.classList.add('tree-reveal-flash');
      row.addEventListener('animationend', () => row.classList.remove('tree-reveal-flash'), { once: true });
    });
  }

  function highlightActiveFile(path, meta) {
    updateActiveFileUI(path, meta);

    $$('.tree-item-row.active').forEach((el) => el.classList.remove('active'));
    if (!path) return;

    const target = findTreeRow(path, 'file');
    if (target) {
      target.classList.add('active');
      expandTreeAncestors(target);

      // Auto-scroll active file item into view in sidebar
      setTimeout(() => {
        target.scrollIntoView({ block: 'nearest', behavior: smoothBehavior() });
      }, 100);
    }
  }

  // ═══════════════════════════════════════════════════════════
  // §6 MARKDOWN VIEWER & VIRTUALIZED LARGE-FILE RENDERING
  // ═══════════════════════════════════════════════════════════

  function isVirtualMode() {
    return !!(state.virtual && state.virtual.filePath === state.currentFile);
  }

  /**
   * 判斷某檔案是否以虛擬滾動（分塊）方式呈現。
   *
   * 字典檔（`dict:`）永遠走虛擬路徑，且它們不在主樹的 `state.fileSizes` 對照表中
   * （`/api/tree` 不含 `dict:` 節點），因此單靠檔案大小判斷會漏掉字典檔，讓呼叫端
   * 誤以為一般檔案而補送 scrollTop 還原（破壞剛完成的跳轉定位）。凡需要「這是不是
   * 虛擬檔案」的判斷都應走這裡，而非各自比對檔案大小。
   *
   * @param {string|null} filePath - 檔案路徑（可能為 `dict:` 前綴或主樹相對路徑）
   * @returns {boolean} `dict:` 檔案，或大小 >= LARGE_FILE_MIN_BYTES 的檔案為 true
   */
  function isVirtualizedFile(filePath) {
    if (!filePath) return false;
    if (String(filePath).startsWith('dict:')) return true;
    return (state.fileSizes.get(filePath) || 0) >= LARGE_FILE_MIN_BYTES;
  }

  function chunkIndexForEntry(entryIndex) {
    // Chunk boundaries are byte-bounded and non-uniform (server clamps chunks to
    // CHUNK_MAX_BYTES), so find the range by binary search over the precomputed
    // [from, to] ranges instead of assuming a fixed 100-entry grid.
    const ranges = state.virtual.chunkRanges;
    let lo = 0, hi = ranges.length - 1, ans = 0;
    while (lo <= hi) {
      const mid = (lo + hi) >> 1;
      if (ranges[mid].from <= entryIndex) { ans = mid; lo = mid + 1; }
      else hi = mid - 1;
    }
    return ans;
  }

  function insertChunkSorted(ci, sectionEl) {
    const body = $('markdownBody');
    const siblings = body.querySelectorAll('section.chunk');
    for (const sib of siblings) {
      const c = parseInt(sib.getAttribute('data-chunk'), 10);
      if (c > ci) { body.insertBefore(sectionEl, sib); return; }
    }
    // Insert before the bottom spacer (if present) so it always stays last.
    const v = state.virtual;
    if (v && v.spacerBottom) body.insertBefore(sectionEl, v.spacerBottom);
    else body.appendChild(sectionEl);
  }

  // Load (or return the already-loaded) chunk containing `entryIndex`.
  async function ensureChunk(entryIndex) {
    const v = state.virtual;
    if (!v) return null;
    if (entryIndex < 0) entryIndex = 0;
    if (entryIndex >= v.totalEntries) entryIndex = v.totalEntries - 1;

    const ci = chunkIndexForEntry(entryIndex);
    if (v.chunks.has(ci)) return v.chunks.get(ci).sectionEl;
    // A previously failed chunk left a retry placeholder behind; drop it and
    // re-attempt the load below rather than returning the stale placeholder.
    if (v.errorChunks.has(ci)) {
      const ph = v.errorChunks.get(ci);
      if (ph.parentNode) ph.remove();
      v.errorChunks.delete(ci);
    }
    if (v.inflight.has(ci)) {
      await v.inflight.get(ci);
      const c = v.chunks.get(ci);
      return c ? c.sectionEl : null;
    }

    const range = v.chunkRanges[ci];
    const from = range.from;
    const to = range.to;

    const p = (async () => {
      try {
        const res = await fetch(`/api/render-chunk?path=${encodeURIComponent(v.filePath)}&from=${from}&to=${to}`, {
          signal: v.abortController.signal
        });
        if (!res.ok) throw new Error('chunk load failed: ' + res.status);
        // The user may have switched files while this chunk was in flight; if the
        // virtual document we belong to is no longer current, drop the result so it
        // can't be inserted into the wrong file's body.
        if (state.virtual !== v) return null;
        const html = await res.text();
        // The document may have been torn down while the response body was
        // streaming; never mutate the DOM from a stale chunk after that await.
        if (state.virtual !== v) return null;
        // A newer mount window moved elsewhere while this fetch was in flight.
        if (!chunkKeepsMountedContiguous(v, ci)) return null;
        const sectionEl = document.createElement('section');
        sectionEl.className = 'chunk';
        sectionEl.setAttribute('data-chunk', ci);
        sectionEl.setAttribute('data-from', from);
        sectionEl.setAttribute('data-to', to);
        setSanitizedHTML(sectionEl, html);
        postProcessMarkdownDOM(sectionEl);
        insertChunkSorted(ci, sectionEl);
        // 科判系列的大檔：新掛上的片段也要改繪科判標題、重算定位錨點
        if (window.MdwKepan && typeof window.MdwKepan.onChunkMounted === 'function') window.MdwKepan.onChunkMounted(sectionEl);
        v.chunks.set(ci, { sectionEl, from, to });
        // Measure this chunk and refresh the spacers so `scrollTop` keeps mapping
        // to the absolute position (mounting above/below never shifts the view).
        v.chunkHeights.set(ci, sectionEl.offsetHeight);
        updateAvgPxPerLine();
        refreshSpacers();
        updateCachedLineAnchors($('markdownBody'));
        return sectionEl;
      } catch (err) {
        // Surface the failure instead of leaving a silent gap: drop an inline
        // retry placeholder at this chunk's position and notify once per attempt.
        if (state.virtual === v) {
          const placeholder = buildChunkErrorPlaceholder(ci, from, to);
          insertChunkSorted(ci, placeholder);
          v.errorChunks.set(ci, placeholder);
          showToast('內容片段載入失敗，請重試', 'error');
        }
        return null;
      }
    })();

    v.inflight.set(ci, p);
    try {
      return await p;
    } finally {
      v.inflight.delete(ci);
    }
  }

  // A compact inline "load failed" box with a retry button, mounted at the same
  // position a real chunk would occupy so the reader isn't left with a blank gap.
  function buildChunkErrorPlaceholder(ci, from, to) {
    const sectionEl = document.createElement('section');
    sectionEl.className = 'chunk chunk-error';
    sectionEl.setAttribute('data-chunk', ci);
    sectionEl.setAttribute('data-from', from);
    sectionEl.setAttribute('data-to', to);

    const box = document.createElement('div');
    box.className = 'chunk-error-box';
    const msg = document.createElement('span');
    msg.textContent = '⚠️ 內容片段載入失敗';
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'chunk-retry-btn';
    btn.textContent = '重試';
    btn.addEventListener('click', () => {
      const v = state.virtual;
      if (!v) return;
      const r = v.chunkRanges[ci];
      if (r) ensureChunk(r.from);
    });
    box.appendChild(msg);
    box.appendChild(btn);
    sectionEl.appendChild(box);
    return sectionEl;
  }

  // Drop chunks farther than `windowSize` away from the center to bound memory (~7 mounted).
  function recycleDistantChunks(centerCi, windowSize = 2) {
    const v = state.virtual;
    if (!v) return;
    const keep = new Set();
    for (let c = centerCi - windowSize; c <= centerCi + windowSize; c++) keep.add(c);
    let removed = false;
    for (const [ci, data] of Array.from(v.chunks.entries())) {
      if (!keep.has(ci)) {
        data.sectionEl.remove();
        v.chunks.delete(ci);
        v.chunkHeights.delete(ci);
        removed = true;
      }
    }
    if (v.errorChunks) {
      for (const [ci, placeholderEl] of Array.from(v.errorChunks.entries())) {
        if (!keep.has(ci)) {
          if (placeholderEl && placeholderEl.parentNode) placeholderEl.remove();
          v.errorChunks.delete(ci);
          removed = true;
        }
      }
    }
    if (removed) {
      refreshSpacers();
      updateCachedLineAnchors($('markdownBody'));
    }
  }

  // Binary search: last entry whose lineStart <= line.
  function entryIndexForLine(line) {
    const entries = state.virtual.entries;
    let lo = 0, hi = entries.length - 1, ans = 0;
    while (lo <= hi) {
      const mid = (lo + hi) >> 1;
      if (entries[mid].ls <= line) { ans = mid; lo = mid + 1; }
      else hi = mid - 1;
    }
    return ans;
  }

  // Rough absolute source line at the top of the viewport, from scrollTop and the
  // calibrated px-per-line. Used only to pick which chunks to mount when the
  // viewport is inside a spacer (fast scrollbar jumps); anchors refine it when
  // the viewport overlaps mounted content.
  function estimateLineFromScrollTop() {
    const v = state.virtual;
    const content = $('content');
    if (!v || !content) return 1;
    const avg = v.avgPxPerLine || 40;
    return Math.max(1, Math.floor(content.scrollTop / avg) + 1);
  }

  function updateAvgPxPerLine() {
    const v = state.virtual;
    if (!v) return;
    let px = 0, lines = 0;
    for (const ci of v.chunks.keys()) {
      const data = v.chunks.get(ci);
      if (!data || !data.sectionEl || !data.sectionEl.parentNode) continue;
      // Measure LIVE height, not the cached chunkHeights value. The cache is only
      // written on (re)mount, so after the user changes font size / line height /
      // max width the stored value is stale and `avgPxPerLine` would then map
      // scrollTop to the wrong line — the TOC-click "wrong heading" bug. This runs
      // on chunk mount/recycle, never per scroll frame, so offsetHeight is cheap.
      const h = data.sectionEl.offsetHeight;
      if (h <= 0) continue;
      v.chunkHeights.set(ci, h);
      // Source-line span of this chunk (used only as a proportional weight).
      const firstLs = v.entries[data.from].ls;
      const lastLe = v.entries[data.to].le;
      const lineCount = Math.max(1, lastLe - firstLs + 1);
      px += h; lines += lineCount;
    }
    if (lines > 0) v.avgPxPerLine = px / lines;
  }

  // Recompute the top/bottom spacer heights so the total scrollable height stays
  // equal to the whole document, and mounting/recycling a chunk simply trades
  // spacer height for real content (or vice-versa) without shifting the view.
  // Spacer height is derived from exact source-line counts × calibrated
  // px-per-line (more accurate than a flat per-entry average).
  function refreshSpacers() {
    const v = state.virtual;
    if (!v || !v.spacerTop || !v.spacerBottom) return;
    const cis = Array.from(v.chunks.keys()).filter(ci => v.chunks.get(ci)).sort((a, b) => a - b);
    if (cis.length === 0) {
      v.spacerTop.style.height = '0px';
      v.spacerBottom.style.height = '0px';
      return;
    }
    const firstCi = cis[0];
    const lastCi = cis[cis.length - 1];
    const firstData = v.chunks.get(firstCi);
    const lastData = v.chunks.get(lastCi);
    const firstEntry = v.entries[firstData.from];
    const lastEntry = v.entries[lastData.to];
    // Chunk 0 includes the file preamble (renders from line 1); later chunks
    // start at their first entry's heading line.
    const firstRenderedLine = firstData.from === 0 ? 1 : (firstEntry ? firstEntry.ls : 1);
    const linesAbove = Math.max(0, firstRenderedLine - 1);
    const linesBelow = Math.max(0, v.totalLines - (lastEntry ? lastEntry.le : 0));
    const avg = v.avgPxPerLine || 40;
    v.spacerTop.style.height = (linesAbove * avg) + 'px';
    v.spacerBottom.style.height = (linesBelow * avg) + 'px';
  }

  // Re-measure the mounted chunks and rebuild the spacer geometry after a user
  // setting that changes rendered line height (font size / line height / max
  // width) has been applied. Without this, `avgPxPerLine` and `chunkHeights`
  // stay calibrated to the previous font size, so `estimateLineFromScrollTop()`
  // maps scrollTop to the wrong line and the scroll handler re-mounts chunks
  // around the wrong heading (the "TOC click opens the wrong heading" bug).
  function recalibrateVirtualGeometry(preserve) {
    const v = state.virtual;
    if (!v || !v.spacerTop || !v.spacerBottom) return;
    const content = $('content');
    if (!content) return;

    for (const [ci, data] of Array.from(v.chunks.entries())) {
      if (data && data.sectionEl && data.sectionEl.parentNode) {
        v.chunkHeights.set(ci, data.sectionEl.offsetHeight);
      }
    }
    v.avgPxPerLine = null;
    updateAvgPxPerLine();
    refreshSpacers();
    updateCachedLineAnchors($('markdownBody'));

    // Re-anchor the line the reader was on before the reflow so changing the
    // font doesn't yank their place to a different heading.
    if (preserve && preserve.line > 0) {
      const el = document.getElementById('L' + preserve.line);
      if (el) {
        const r = el.getBoundingClientRect();
        const cr = content.getBoundingClientRect();
        content.scrollTop = Math.max(0, content.scrollTop + (r.top - cr.top) - preserve.top);
      }
    }
  }

  // Capture the line currently at the top of the content viewport (and its pixel
  // offset from the viewport top) using actual anchor rects — NOT the px-per-line
  // estimate, which is precisely what a font-size change is about to invalidate.
  function captureTopAnchor() {
    const v = state.virtual;
    const content = $('content');
    if (!v || !content || !cachedLineAnchors.length) return null;
    const cr = content.getBoundingClientRect();
    for (const a of cachedLineAnchors) {
      const r = a.getBoundingClientRect();
      if (r.bottom >= cr.top) {
        return { line: parseInt(a.dataset.line || '0', 10), top: r.top - cr.top };
      }
    }
    return null;
  }

  // The anchor of the block that *contains* line `lineNum`: the last anchor whose
  // data-line is <= lineNum (cachedLineAnchors is in ascending document order, so a
  // binary search suffices). A search match can land on a body continuation line
  // that carries no anchor of its own — render-worker only emits an anchor at block
  // starts. The numerically-NEAREST anchor is wrong for those: for a match in the
  // middle of a multi-line entry it can be the NEXT entry's heading, which sends
  // the jump one entry too far and makes the forward-walking keyword highlight miss
  // the matched text entirely (the "cmd+f sometimes fails + no highlight" bug). The
  // containing block's anchor is always at-or-before the line, so the jump lands on
  // the right entry and the highlight walk reaches the body text.
  //
  // Footnote-definition anchors ([data-fn]) are left out of the search:
  // the footnote list is rendered after the body, so when definitions sit in
  // the middle of a file their anchors break the ascending order the binary
  // search needs. Every non-blank footnote line has its own anchor, so a hit
  // inside a footnote is found by the exact getElementById lookup first.
  let _bodyAnchorsFor = null;
  let _bodyAnchors = [];
  function bodyLineAnchors() {
    if (_bodyAnchorsFor !== cachedLineAnchors) {
      _bodyAnchorsFor = cachedLineAnchors;
      _bodyAnchors = cachedLineAnchors.filter(a => !a.hasAttribute('data-fn'));
    }
    return _bodyAnchors;
  }
  function anchorAtOrBefore(lineNum) {
    const anchors = bodyLineAnchors();
    if (!anchors.length) return null;
    let lo = 0, hi = anchors.length - 1, ans = 0;
    while (lo <= hi) {
      const mid = (lo + hi) >> 1;
      const n = parseInt(anchors[mid].dataset.line || '0', 10);
      if (n <= lineNum) { ans = mid; lo = mid + 1; }
      else hi = mid - 1;
    }
    return anchors[ans];
  }

  // Mount a single contiguous window of chunks centered on `centerCi`, removing
  // every chunk outside it. Keeps the mounted set contiguous so the spacers only
  // ever represent the "above first chunk" and "below last chunk" regions.
  async function setMountedWindow(centerCi, radius = 1) {
    const v = state.virtual;
    if (!v) return;
    const keep = new Set();
    for (let c = centerCi - radius; c <= centerCi + radius; c++) keep.add(c);
    // The newest window wins. An older call still awaiting its fetches must not
    // touch the geometry afterwards, and chunks it (or a prefetch) lands later
    // must not end up outside this window: spacers assume one contiguous run.
    const gen = (v._mountGen || 0) + 1;
    v._mountGen = gen;
    v._mountKeep = keep;
    for (const [c, data] of Array.from(v.chunks.entries())) {
      if (!keep.has(c)) {
        data.sectionEl.remove();
        v.chunks.delete(c);
        v.chunkHeights.delete(c);
      }
    }
    // Mount the window concurrently (each chunk is an independent fetch) instead
    // of serially, so a result click doesn't pay three sequential round-trips.
    const mounts = [];
    for (let c = centerCi - radius; c <= centerCi + radius; c++) {
      if (c < 0 || c >= v.chunkRanges.length) continue;
      mounts.push(ensureChunk(v.chunkRanges[c].from));
    }
    await Promise.all(mounts);
    if (state.virtual !== v || v._mountGen !== gen) return;
    for (const [c, data] of Array.from(v.chunks.entries())) {
      if (!keep.has(c)) {
        data.sectionEl.remove();
        v.chunks.delete(c);
        v.chunkHeights.delete(c);
      }
    }
    updateAvgPxPerLine();
    refreshSpacers();
    updateCachedLineAnchors($('markdownBody'));
  }

  // True when mounting chunk `ci` keeps the mounted chunks one contiguous run
  // (refreshSpacers derives both spacer heights from the first/last mounted
  // chunk, so a detached chunk would corrupt the whole scroll geometry).
  function chunkKeepsMountedContiguous(v, ci) {
    if (v._mountKeep && v._mountKeep.has(ci)) return true;
    if (v.chunks.size === 0) return true;
    let min = Infinity, max = -Infinity;
    for (const c of v.chunks.keys()) { if (c < min) min = c; if (c > max) max = c; }
    return ci >= min - 1 && ci <= max + 1;
  }

  /**
   * 虛擬滾動版本的深層跳行：掛載目標區塊後，以其實際 rect 精準定位。
   *
   * 與 scrollToLine 相同，定位目標是「要求的那一行」anchor（`target`）而非
   * `hlRes.firstMark`（理由見 scrollToLine）；`target` 只在迴圈外解析一次並重複
   * 使用，修正迴圈中絕不重新呼叫 anchorAtOrBefore() / 重新查詢 DOM——切換檔案後
   * 殘留的影格若對新文件重新解析，可能取到最後一個 anchor 而把畫面甩到文末。
   *
   * 首次定位後會執行有界的自我修正迴圈（最多 4 次）：字體、行高、最大寬度都會
   * 改變實際行高，且 spacer 高度以單一 avgPxPerLine 估算（離已掛載窗越遠誤差越大），
   * 故第一次可能失準。迴圈以 `target.getBoundingClientRect().top -
   * #content.getBoundingClientRect().top - 12` 為誤差，收斂（|d| <= 2）或無進展
   * （|d| 未下降 / 已達捲動邊界）即中止；並以 `state.virtual !== v`（文件已換）、
   * `jumpToken = state._openToken` 快照（期間又開了新檔）與 `target.isConnected`
   * （節點已卸載）三重守衛防止對已失效的文件繼續捲動。RAF 使用 v._lineJumpRaf
   * 專屬欄位，不可重用 v._scrollRaf（那是 setupVirtualScroll 的節流閘門）。
   *
   * @param {number} lineNum          - 目標行號（0/null 時直接返回）
   * @param {string} [highlightQuery] - 要閃示的關鍵字（可省略）
   * @param {string} [searchMode]     - 高亮模式（'loose'/'strict'），預設沿用上次搜尋
   * @returns {Promise<void>}
   */
  // 跳行後的穩定期（毫秒），見 scrollToLineVirtual 的 settle()。
  const VIRTUAL_JUMP_SETTLE_MS = 3000;

  async function scrollToLineVirtual(lineNum, highlightQuery, searchMode) {
    clearLineKeywordHighlights();
    if (!lineNum) return;
    const v = state.virtual;
    if (!v) return;

    const entryIndex = entryIndexForLine(lineNum);
    const ci = chunkIndexForEntry(entryIndex);

    // While a jump is in progress the scroll handler must not manage chunks:
    // mounting, removing and aligning all fire scroll events whose scrollTop is
    // the OLD position (or a half-built geometry), and its remount would tear
    // the target chunk down again — clicking a far heading then landed in the
    // wrong section. The lock is released when the alignment loop settles.
    //
    // A jump ends (and its lock is dropped) when it settles, when a newer jump
    // starts, or as soon as the reader scrolls / taps / presses a key — the
    // reader's own movement always wins over any re-alignment below.
    if (v._jumpLock && v._jumpLock.cleanup) v._jumpLock.cleanup();
    const seq = (v._jumpSeq || 0) + 1;
    v._jumpSeq = seq;
    const lock = { seq, userMoved: false, cleanup: null };
    v._jumpLock = lock;
    const contentEl = $('content');
    const onUserMove = () => { lock.userMoved = true; release(); };
    const USER_MOVE_EVENTS = ['wheel', 'touchstart', 'mousedown'];
    USER_MOVE_EVENTS.forEach(ev => contentEl.addEventListener(ev, onUserMove, { passive: true }));
    window.addEventListener('keydown', onUserMove, true);
    let settleCleanup = null;
    lock.cleanup = () => {
      USER_MOVE_EVENTS.forEach(ev => contentEl.removeEventListener(ev, onUserMove));
      window.removeEventListener('keydown', onUserMove, true);
      if (settleCleanup) { settleCleanup(); settleCleanup = null; }
    };
    function release() {
      if (v._jumpLock !== lock) return;
      lock.cleanup();
      v._jumpLock = null;
      if (state.virtual !== v) return;
      updateVirtualScrollSpy(lineNum);
      updateEntryNav();
    }
    // Still the jump the reader asked for: no newer jump, same document, and the
    // reader hasn't moved on their own since.
    const stillWanted = () => v._jumpSeq === seq && !lock.userMoved && state.virtual === v;

    // Safety net: never leave the scroll handler locked out (e.g. a chunk fetch
    // that hangs). This only unlocks scrolling — it must NOT cancel the jump.
    // On a cold server the first render of a deep chunk can take longer than
    // this, and the jump used to be dropped silently: the first click on a
    // search result then stayed on the wrong part of the file, while the second
    // click (chunk now cached) landed fine.
    const safetyTimer = setTimeout(() => { if (v._jumpLock === lock) release(); }, 4000);

    // Mount a contiguous window around the target, then position by the target
    // element's *actual* rect. Spacers keep the layout stable, so this lands
    // exactly on the requested line (large-file jumps were previously drifting
    // because chunks mounted above the target shifted the document mid-scroll).
    await setMountedWindow(ci, 1);
    clearTimeout(safetyTimer);
    if (!stillWanted()) { release(); return; } // superseded, file switched or reader moved
    if (v._jumpLock !== lock) {
      // The safety net unlocked scrolling while the chunks were still loading.
      // Nobody has moved since, so finish the jump: take the lock back and make
      // sure the target's chunk is still mounted.
      if (v._jumpLock && v._jumpLock.cleanup) v._jumpLock.cleanup();
      v._jumpLock = lock;
      USER_MOVE_EVENTS.forEach(ev => contentEl.addEventListener(ev, onUserMove, { passive: true }));
      window.addEventListener('keydown', onUserMove, true);
      if (!v.chunks.has(ci)) {
        await setMountedWindow(ci, 1);
        if (!stillWanted()) { release(); return; }
      }
    }

    let target = document.getElementById('L' + lineNum);
    if (!target) target = anchorAtOrBefore(lineNum);
    if (!target) {
      release();
      showToast(`⚠️ 找不到第 ${lineNum} 行`, 'warning');
      return;
    }

    const mode = searchMode || (state.lastSearchData && state.lastSearchData.mode) || state.searchMode || 'loose';
    let hlRes = null;
    const occurrence = consumeJumpOccurrence(lineNum);
    if (highlightQuery) {
      hlRes = highlightLineKeyword(target, highlightQuery, mode, occurrence);
    }

    let scrollTarget;
    let flashBlock;

    if (hlRes && hlRes.matched) {
      flashBlock = hlRes.hitBlock;
    } else {
      flashBlock = target.closest('p, h1, h2, h3, h4, h5, h6, li, blockquote, tr, pre, table, .obsidian-callout') || target.nextElementSibling || target.parentElement;
    }
    // 一律以「要求的那一行」anchor 為定位目標（理由同 scrollToLine）。target 僅在迴圈
    // 外解析一次並重複使用；切勿於修正迴圈中重新呼叫 anchorAtOrBefore()，否則切換檔案
    // 後殘留的影格可能對新文件取到最後一個 anchor，把畫面甩到文末。
    scrollTarget = target;
    // 搜尋結果（有關鍵字）垂直置中；其餘仍靠上對齊。
    const centerJump = consumeCenterJump(highlightQuery);
    // 置中對準這一處（focusMark，一定在要求行裡；理由同 scrollToLine）
    if (centerJump && hlRes && hlRes.matched) scrollTarget = hlRes.focusMark || hlRes.hitBlock || target;
    const wantTop = (c, el) => {
      const inset = stickyTopInset(c);
      if (!centerJump) return 12 + inset;
      return inset + ((c.getBoundingClientRect().height - inset) / 2) - (el.getBoundingClientRect().height / 2);
    };

    const content = $('content');
    const targetRect = scrollTarget.getBoundingClientRect();
    const containerRect = content.getBoundingClientRect();
    content.scrollTop = Math.max(0, content.scrollTop + (targetRect.top - containerRect.top) - wantTop(content, scrollTarget));

    // 有界的事後修正：字體大小／行高／最大寬度都會改變實際行高，且 spacer 高度是以單一
    // avgPxPerLine 估算（離已掛載窗越遠誤差越大），因此第一次定位可能失準。以 anchor 的
    // 實際 rect 最多修正 3 次即收斂；任何文件切換、節點卸載或無進展即中止。
    const jumpToken = state._openToken;
    let lastAbs = Infinity;
    // Release one frame later so the scroll event of the last correction is
    // still swallowed by the lock.
    const releaseAfterScroll = () => {
      v._lineJumpRaf = requestAnimationFrame(() => { v._lineJumpRaf = null; release(); });
    };
    // 跳完之後的「穩定期」：版面在定位後才改變高度時，把目標行拉回原位。
    // 第一次開大檔時最常見：科判系列要等 /api/kepan 回來才改繪標題（標題變高）並
    // 顯示黏性地標列，網頁字型（Noto Serif TC 分塊）與圖片也會晚到；這些都發生在
    // 上面的修正迴圈結束之後，目標行就被推到畫面外（第二次點同一筆時這些都已就緒，
    // 所以第二次總是對的）。穩定期內監看內文與地標列的尺寸、字型載入完成，任何變化
    // 都重新對齊；讀者一捲動／點按／按鍵就立即結束（見 onUserMove）。
    const settle = () => {
      if (v._jumpLock !== lock || typeof ResizeObserver !== 'function') return releaseAfterScroll();
      const c = $('content');
      const body = $('markdownBody');
      let raf = 0;
      const realign = () => {
        raf = 0;
        if (v._jumpLock !== lock) return;
        if (state.virtual !== v || state._openToken !== jumpToken || !scrollTarget.isConnected) return release();
        const d = (scrollTarget.getBoundingClientRect().top - c.getBoundingClientRect().top) - wantTop(c, scrollTarget);
        if (Math.abs(d) <= 2) return;
        const next = Math.max(0, c.scrollTop + d);
        if (next !== c.scrollTop) c.scrollTop = next;
      };
      // ResizeObserver 在版面計算後、繪製前回呼：直接對齊，讀者看不到跳動。
      const ro = new ResizeObserver(() => realign());
      if (body) ro.observe(body);
      const bar = document.getElementById('kepanBar');
      if (bar) ro.observe(bar);
      const onFonts = () => { if (!raf) raf = requestAnimationFrame(realign); };
      if (document.fonts && document.fonts.addEventListener) document.fonts.addEventListener('loadingdone', onFonts);
      const timer = setTimeout(() => releaseAfterScroll(), VIRTUAL_JUMP_SETTLE_MS);
      settleCleanup = () => {
        ro.disconnect();
        clearTimeout(timer);
        if (raf) cancelAnimationFrame(raf);
        if (document.fonts && document.fonts.removeEventListener) document.fonts.removeEventListener('loadingdone', onFonts);
      };
    };
    const alignJump = (attempt) => {
      if (v._jumpLock !== lock) return;
      if (state.virtual !== v || state._openToken !== jumpToken) return release();
      const c = $('content');
      if (!scrollTarget.isConnected || !c) return release();
      const d = (scrollTarget.getBoundingClientRect().top - c.getBoundingClientRect().top) - wantTop(c, scrollTarget);
      const abs = Math.abs(d);
      if (abs <= 2 || abs >= lastAbs || attempt >= 3) return settle();
      lastAbs = abs;
      const next = Math.max(0, c.scrollTop + d);
      if (next === c.scrollTop) return settle(); // 已達捲動邊界，視為終止
      c.scrollTop = next;
      // 獨立欄位：不可重用 v._scrollRaf（那是 setupVirtualScroll 的節流閘門）。
      v._lineJumpRaf = requestAnimationFrame(() => { v._lineJumpRaf = null; alignJump(attempt + 1); });
    };
    v._lineJumpRaf = requestAnimationFrame(() => { v._lineJumpRaf = null; alignJump(0); });

    if (flashBlock) {
      flashBlock.classList.add('line-highlight');
      setTimeout(() => flashBlock.classList.remove('line-highlight'), 2500);
    }
    updateVirtualScrollSpy(lineNum);
  }

  async function jumpToEntry(entryIndex) {
    const v = state.virtual;
    if (!v) return;
    const line = v.entries[entryIndex] ? v.entries[entryIndex].ls : 1;
    await jumpToTocLine(line);
  }

  // Jump to a heading line of the virtualized file (used for group headings,
  // which have no entry index of their own).
  async function jumpToTocLine(line) {
    if (!state.virtual) return;
    await scrollToLineVirtual(line || 1, null);
    updateEntryNav();
    if (isMobileBrowser() || window.innerWidth <= 768) {
      closeMobileSidebars();
    }
  }

  // Virtualized TOC geometry. Each mounted row has a FIXED height so the mounted
  // window can be derived from tocList.scrollTop with exact arithmetic; only a
  // small window (~viewport + buffer) is ever in the DOM. Building all 32K rows
  // at once was the source of the sidebar/TOC tab freeze.
  // 觸控裝置每列 44px（點擊範圍至少 44×44，style.css §T 同步）
  const TOC_ROW_H = (window.matchMedia && window.matchMedia('(pointer: coarse)').matches) ? 44 : 34; // px height of a virtualized TOC entry row
  const TOC_GROUP_H = 30;       // px height of a virtualized TOC group header
  const TOC_WINDOW_BUFFER = 12; // extra rows mounted above/below the viewport

  // The entry whose heading is actually at the top of the content viewport,
  // measured from the rendered anchors. The arithmetic px-per-line estimate is
  // accurate enough for chunk management but NOT for the scroll-spy highlight:
  // heading lines are taller than body lines and entries vary in length, so
  // `estimateLineFromScrollTop()` drifts by an entry or two and the TOC would
  // highlight the entry below the one the reader is on.
  function topVisibleEntryIndex() {
    const line = virtualTopLine();
    return line > 0 ? entryIndexForLine(line) : -1;
  }

  // Source line at the top of the content viewport (see topVisibleEntryIndex),
  // or -1 when no anchors are mounted yet. Do not rename to topVisibleLine: §18
  // already declares a function with that name, and the later declaration
  // silently replaces this one (the scroll spy then fell back to the rough
  // scrollTop estimate and highlighted the neighbouring heading).
  function virtualTopLine() {
    const v = state.virtual;
    const content = $('content');
    if (!v || !content || !cachedLineAnchors.length) return -1;

    const rough = estimateLineFromScrollTop();
    const crTop = content.getBoundingClientRect().top;

    // Binary search the cached anchors (document order == line order) for the
    // last anchor at/before the rough line, so the subsequent walk is O(1).
    let lo = 0, hi = cachedLineAnchors.length - 1, idx = 0;
    while (lo <= hi) {
      const mid = (lo + hi) >> 1;
      const ln = parseInt(cachedLineAnchors[mid].dataset.line || '0', 10);
      if (ln <= rough) { idx = mid; lo = mid + 1; }
      else hi = mid - 1;
    }

    // Walk up to the first anchor whose bottom edge is still below the viewport
    // top (i.e. the topmost visible line), then settle on it.
    while (idx > 0 && cachedLineAnchors[idx].getBoundingClientRect().bottom > crTop) idx--;
    while (idx + 1 < cachedLineAnchors.length && cachedLineAnchors[idx].getBoundingClientRect().bottom <= crTop) idx++;

    const topLine = parseInt(cachedLineAnchors[idx].dataset.line || '0', 10);
    return topLine > 0 ? topLine : -1;
  }

  // Nearest ancestor of TOC node `nodeIdx` (itself included) that is currently
  // shown, i.e. not hidden inside a collapsed parent.
  function findVisibleAncestorNode(v, nodeIdx) {
    const nodes = v && v._tocNodes;
    if (nodeIdx < 0 || !nodes || !nodes[nodeIdx]) return nodeIdx;
    if (v._tocNodeItemIndex && v._tocNodeItemIndex.has(nodeIdx)) return nodeIdx;
    let targetLevel = nodes[nodeIdx].level || 1;
    for (let i = nodeIdx - 1; i >= 0; i--) {
      const curLevel = nodes[i].level || 1;
      if (curLevel < targetLevel) {
        targetLevel = curLevel;
        if (v._tocNodeItemIndex && v._tocNodeItemIndex.has(i)) return i;
      }
    }
    return nodeIdx;
  }

  // Last TOC node whose heading line is at/before `line` (binary search; nodes
  // are in document order).
  function tocNodeIndexForLine(v, line) {
    const nodes = v && v._tocNodes;
    if (!nodes || nodes.length === 0) return -1;
    let lo = 0, hi = nodes.length - 1, ans = 0;
    while (lo <= hi) {
      const mid = (lo + hi) >> 1;
      if (nodes[mid].ls <= line) { ans = mid; lo = mid + 1; }
      else hi = mid - 1;
    }
    return ans;
  }

  function updateVirtualScrollSpy(line) {
    const v = state.virtual;
    if (!v || !v._tocItems || v._tocItems.length === 0) return;
    let topLine = virtualTopLine();
    if (topLine < 0) topLine = line; // no anchors mounted yet → fall back

    // Always clear active class on rendered rows first
    if (v._tocRowEls) {
      v._tocRowEls.forEach(el => el.classList.remove('active'));
    }

    const ni = tocNodeIndexForLine(v, topLine);
    v._activeTocNode = ni;
    if (v._tocNodes && v._tocNodes[ni]) notifyOutlineHere(v._tocNodes[ni].ls);
    const visibleNode = findVisibleAncestorNode(v, ni);

    let row = v._tocRowEls.get(visibleNode);
    if (!row && isTocPanelVisible()) {
      centerTocOnNode(visibleNode);
      row = v._tocRowEls.get(visibleNode);
    }
    if (row) {
      row.classList.add('active');
      row.scrollIntoView({ block: 'nearest', behavior: 'auto' });
    }
  }

  function isTocPanelVisible() {
    const panel = $('panelToc');
    return !!(panel && panel.classList.contains('active'));
  }

  function cleanHeadingText(text) {
    if (!text) return '';
    return text
      .replace(/^\*\*+|\*\*+$/g, '')
      .replace(/^__+|__+$/g, '')
      .replace(/^[*_]+|[*_]+$/g, '')
      .replace(/^==+|==+$/g, '')
      .replace(/\[\^[^\]]+\]/g, '')
      .trim();
  }

  // All headings of a virtualized file, in document order. The section index
  // splits them into `entries` (the deepest heading level, which tile the file
  // for chunking) and `groups` (every shallower heading, e.g. 卷/品/章). The
  // outline must show both, otherwise only the deepest level appears.
  // A group precedes the entry at its `first` index; groups after the last
  // entry have first === entries.length.
  function buildVirtualTocNodes(v) {
    const entries = v.entries || [];
    const groups = v.groups || [];
    const nodes = [];
    let gi = 0;
    const pushGroup = (g) => {
      const fallbackLs = entries[g.first] ? entries[g.first].ls : (v.totalLines || 1);
      nodes.push({ kind: 'group', entryIndex: -1, h: g.h || '', level: g.level || 1, ls: g.ls > 0 ? g.ls : fallbackLs });
    };
    for (let i = 0; i < entries.length; i++) {
      while (gi < groups.length && (groups[gi].first ?? 0) <= i) pushGroup(groups[gi++]);
      const e = entries[i];
      if (e.syn) continue; // 伺服器只為分塊而切的段落（lib/chunk-split.js），沒有標題，大綱不列
      nodes.push({ kind: 'entry', entryIndex: i, h: e.h || '', level: e.level || 1, ls: e.ls || 1 });
    }
    while (gi < groups.length) pushGroup(groups[gi++]);
    // 數字科號的粗體科名（伺服器 numberedHeads()）：依行號插進標題之間
    const bold = (v.numbered && v.numbered.heads) || [];
    if (bold.length) {
      const byLine = new Map(nodes.map(n => [n.ls, n]));
      for (const b of bold) {
        const old = byLine.get(b.ls);
        if (old) old.level = b.level;   // 段號標題掛到粗體科底下
        else nodes.push({ kind: 'group', entryIndex: -1, h: b.h, level: b.level, ls: b.ls });
      }
      nodes.sort((a, b) => a.ls - b.ls);
    }
    return nodes;
  }

  // Flat fixed-height item list + prefix offsets. Only ~O(window) rows are
  // mounted; the offsets let renderTocWindow find the visible slice in O(log n).
  // Items, collapse state and row elements are keyed by TOC node index (see
  // buildVirtualTocNodes), not entry index.
  function buildVirtualTocItems(v) {
    if (!v._tocNodes) v._tocNodes = buildVirtualTocNodes(v);
    const nodes = v._tocNodes;
    const items = [];
    const nodeItemIndex = new Map();
    let minLevel = 6;
    if (nodes.length > 0) {
      for (let i = 0; i < nodes.length; i++) {
        const lvl = nodes[i].level || 1;
        if (lvl < minLevel) minLevel = lvl;
        if (minLevel === 1) break;
      }
    } else {
      minLevel = 1;
    }
    v._collapsedNodes = v._collapsedNodes || new Set();
    const filterTerms = parseSidebarFilterTerms(state.tocFilter);
    const isFiltering = filterTerms.length > 0;

    let skipUntilLevel = -1;

    for (let i = 0; i < nodes.length; i++) {
      const n = nodes[i];
      const level = n.level || 1;

      if (!isFiltering && skipUntilLevel > 0) {
        if (level > skipUntilLevel) {
          continue; // Child under a collapsed ancestor
        } else {
          skipUntilLevel = -1; // Exited the collapsed subtree
        }
      }

      const label = cleanHeadingText(n.h || '');
      if (isFiltering && !matchesSidebarFilter(label, filterTerms)) {
        continue;
      }

      const hasChildren = !isFiltering && (i + 1 < nodes.length) && ((nodes[i + 1].level || 1) > level);
      const isCollapsed = !isFiltering && v._collapsedNodes.has(i);
      const depth = Math.max(0, level - minLevel);

      items.push({
        type: n.kind,
        nodeIndex: i,
        entryIndex: n.entryIndex,
        line: n.ls,
        label,
        level,
        depth,
        hasChildren,
        isCollapsed,
        h: TOC_ROW_H
      });
      nodeItemIndex.set(i, items.length - 1);

      if (hasChildren && isCollapsed) {
        skipUntilLevel = level;
      }
    }

    const offsets = new Array(items.length + 1);
    offsets[0] = 0;
    for (let i = 0; i < items.length; i++) offsets[i + 1] = offsets[i] + items[i].h;
    v._tocItems = items;
    v._tocOffsets = offsets;
    v._tocNodeItemIndex = nodeItemIndex;
    v._tocTotalHeight = offsets[offsets.length - 1];
  }

  function renderTocWindow() {
    const v = state.virtual;
    const tocList = $('tocList');
    if (!v || !v._tocItems || !v._tocOffsets || !v._tocWindow) return;
    const items = v._tocItems;
    const offsets = v._tocOffsets;
    if (items.length === 0) {
      v._tocRenderedStart = -1;
      v._tocRenderedEnd = -1;
      v._tocSpacerTop.style.height = '0px';
      v._tocSpacerBottom.style.height = '0px';
      v._tocRowEls.clear();
      const q = (state.tocFilter || '').trim();
      v._tocWindow.innerHTML = q
        ? `<div class="panel-placeholder"><span class="placeholder-icon">📑</span><span>沒有符合「${escHtml(q)}」的標題</span></div>`
        : '<div class="panel-placeholder"><span class="placeholder-icon">📑</span><span>此文件沒有標題</span></div>';
      return;
    }
    const scrollTop = tocList.scrollTop;
    const viewportH = tocList.clientHeight || 400;

    // First item whose top edge is at/below the viewport top (binary search).
    let lo = 0, hi = items.length;
    while (lo < hi) {
      const mid = (lo + hi) >> 1;
      if (offsets[mid] <= scrollTop) lo = mid + 1;
      else hi = mid;
    }
    const first = Math.max(0, lo - 1);
    let last = first;
    const bottom = scrollTop + viewportH;
    while (last < items.length && offsets[last + 1] <= bottom) last++;

    const start = Math.max(0, first - TOC_WINDOW_BUFFER);
    const end = Math.min(items.length - 1, last + TOC_WINDOW_BUFFER);

    // Wheel scrolling usually moves scrollTop a few pixels per frame, which is
    // far smaller than one row (34px), so the mounted [start, end] window rarely
    // changes on adjacent frames. Rebuilding the window (clearing + recreating
    // ~47 rows) every frame regardless was the "大量刷新" churn the user saw.
    // Skip the rebuild when the window is unchanged; the existing rows already
    // carry the correct geometry and active highlight.
    if (start === v._tocRenderedStart && end === v._tocRenderedEnd) return;
    v._tocRenderedStart = start;
    v._tocRenderedEnd = end;

    v._tocSpacerTop.style.height = offsets[start] + 'px';
    const win = v._tocWindow;
    win.textContent = '';
    v._tocRowEls.clear();
    const frag = document.createDocumentFragment();
    for (let i = start; i <= end; i++) {
      const item = items[i];
      const el = document.createElement('div');
      el.className = 'toc-item-row virtual' + (item.isCollapsed ? ' collapsed' : '');
      el.setAttribute('data-entry', item.entryIndex);
      el.setAttribute('data-level', item.level || 1);
      el.setAttribute('data-index', item.nodeIndex);

      const depth = item.depth || 0;
      const indent = depth * 16 + 8;
      el.style.paddingLeft = `${indent}px`;

      if (depth > 0) {
        el.classList.add('is-nested');
        el.style.setProperty('--guide-left', `${indent - 10}px`);
      }

      const chevron = document.createElement('span');
      chevron.className = 'toc-item-chevron' + (item.hasChildren ? '' : ' empty');
      chevron.textContent = '▾';
      if (item.hasChildren) {
        chevron.title = item.isCollapsed ? '展開' : '摺疊';
        chevron.addEventListener('click', (e) => {
          e.stopPropagation();
          if (v._collapsedNodes.has(item.nodeIndex)) {
            v._collapsedNodes.delete(item.nodeIndex);
          } else {
            v._collapsedNodes.add(item.nodeIndex);
          }
          buildVirtualTocItems(v);
          v._tocRenderedStart = -1;
          v._tocRenderedEnd = -1;
          renderTocWindow();
          syncTocCollapseBtnState();
          updateVirtualScrollSpy(estimateLineFromScrollTop());
        });
      }
      el.appendChild(chevron);

      const label = document.createElement('span');
      label.className = 'toc-item-label';
      label.textContent = item.label || '';
      label.title = item.label || '';
      el.appendChild(label);

      el.addEventListener('click', () => {
        // 單擊＝閱讀＋展開（2026-12-02，與科判樹一致）：收合中的節點順便展開
        if (item.hasChildren && item.isCollapsed) chevron.click();
        if (item.entryIndex >= 0) jumpToEntry(item.entryIndex);
        else jumpToTocLine(item.line);
      });
      v._tocRowEls.set(item.nodeIndex, el);
      frag.appendChild(el);
    }
    win.appendChild(frag);
    v._tocSpacerBottom.style.height = (v._tocTotalHeight - offsets[end + 1]) + 'px';
    decorateNoteToc();

    // Re-apply the active highlight if the active entry (or visible ancestor) is mounted.
    if (v._activeTocNode != null) {
      const visibleNode = findVisibleAncestorNode(v, v._activeTocNode);
      const active = v._tocRowEls.get(visibleNode);
      if (active) active.classList.add('active');
    }
  }

  function centerTocOnNode(ni) {
    const v = state.virtual;
    const tocList = $('tocList');
    if (!v || !v._tocOffsets || !v._tocNodeItemIndex) return;
    const visibleNode = findVisibleAncestorNode(v, ni);
    const itemIdx = v._tocNodeItemIndex.get(visibleNode);
    if (itemIdx == null) return;
    const target = v._tocOffsets[itemIdx];
    const viewportH = tocList.clientHeight || 400;
    tocList.scrollTop = Math.max(0, target - Math.floor(viewportH / 2));
    renderTocWindow();
  }

  /**
   * 拆除已虛擬化的（分塊）文件：卸載其滾動 handler、取消所有待處理的 RAF
   * （包含 `v._scrollRaf`、TOC 的 `v._tocRaf`，以及行跳轉事後修正的
   * `v._lineJumpRaf`——後者若未取消，會對已卸載的文件繼續捲動），並釋放
   * 每份文件的大型結構（section index、TOC items/offsets、chunk/heights Map），
   * 使切換檔案或返回首頁時不會把它們釘在記憶體中一整個 session。
   */
  function teardownVirtual() {
    const v = state.virtual;
    if (!v) {
      updateEntryNav();
      return;
    }
    if (v.abortController) v.abortController.abort();
    const content = $('content');
    if (v._scrollHandler && content) content.removeEventListener('scroll', v._scrollHandler);
    if (v._scrollRaf) { cancelAnimationFrame(v._scrollRaf); v._scrollRaf = null; }
    // 取消仍在排隊的「行跳轉事後修正」影格，避免它對已卸載的文件繼續捲動。
    if (v._lineJumpRaf) { cancelAnimationFrame(v._lineJumpRaf); v._lineJumpRaf = null; }
    if (v._jumpLock && v._jumpLock.cleanup) v._jumpLock.cleanup();
    v._jumpLock = null;
    const tocList = $('tocList');
    if (v._tocScrollHandler && tocList) tocList.removeEventListener('scroll', v._tocScrollHandler);
    if (v._tocRaf) { cancelAnimationFrame(v._tocRaf); v._tocRaf = null; }
    if (v.chunks) v.chunks.clear();
    if (v.inflight) v.inflight.clear();
    if (v.errorChunks) v.errorChunks.clear();
    if (v.chunkHeights) v.chunkHeights.clear();
    if (v.headwordMap) v.headwordMap.clear();
    if (v.entryMap) v.entryMap.clear();
    if (v._tocRowEls) v._tocRowEls.clear();
    if (v._collapsedNodes) v._collapsedNodes.clear();
    v._tocNodes = null;
    v._outlineItems = null;
    v._tocItems = null;
    v._tocOffsets = null;
    v._tocNodeItemIndex = null;
    v._tocSpacerTop = null;
    v._tocWindow = null;
    v._tocSpacerBottom = null;
    v.entries = null;
    v.groups = null;
    v.chunkRanges = null;
    state.virtual = null;
    updateEntryNav();
  }

  // Disconnect full-render scroll-spy handlers & observers so they stop
  // observing the previous document's headings.
  function disconnectScrollSpy() {
    if (state.scrollSpyHandler) {
      const content = $('content');
      if (content) content.removeEventListener('scroll', state.scrollSpyHandler);
      state.scrollSpyHandler = null;
    }
    if (state.scrollSpyResizeHandler) {
      window.removeEventListener('resize', state.scrollSpyResizeHandler);
      state.scrollSpyResizeHandler = null;
    }
    if (state.scrollSpyRaf) {
      cancelAnimationFrame(state.scrollSpyRaf);
      state.scrollSpyRaf = null;
    }
    if (state.scrollSpyObserver) {
      state.scrollSpyObserver.disconnect();
      state.scrollSpyObserver = null;
    }
    state.refreshScrollSpy = null;
  }

  // Build the TOC directly from the section index (not from DOM headings). For
  // very large files this can be tens of thousands of rows, so only a small
  // window is mounted (see buildVirtualTocItems / renderTocWindow).
  function renderVirtualTOC() {
    const v = state.virtual;
    const tocList = $('tocList');
    disconnectScrollSpy();
    buildVirtualTocItems(v);

    syncTocMindmapBtn();
    if (!v.entries || v.entries.length === 0) {
      tocList.innerHTML = '<div class="panel-placeholder"><span class="placeholder-icon">📑</span><span>此文件沒有標題</span></div>';
      return;
    }

    tocList.innerHTML = '';
    v._tocSpacerTop = document.createElement('div');
    v._tocSpacerTop.className = 'toc-spacer';
    v._tocWindow = document.createElement('div');
    v._tocWindow.className = 'toc-window';
    v._tocSpacerBottom = document.createElement('div');
    v._tocSpacerBottom.className = 'toc-spacer';
    v._tocRowEls = new Map();
    v._activeTocNode = -1;
    tocList.appendChild(v._tocSpacerTop);
    tocList.appendChild(v._tocWindow);
    tocList.appendChild(v._tocSpacerBottom);

    if (v._tocScrollHandler) tocList.removeEventListener('scroll', v._tocScrollHandler);
    const onTocScroll = () => {
      if (v._tocRaf) return;
      v._tocRaf = requestAnimationFrame(() => {
        v._tocRaf = null;
        if (state.virtual !== v) return;
        renderTocWindow();
      });
    };
    v._tocScrollHandler = onTocScroll;
    tocList.addEventListener('scroll', onTocScroll, { passive: true });

    renderTocWindow();
    syncTocCollapseBtnState();
    updateVirtualScrollSpy(1);
    document.dispatchEvent(new CustomEvent('mdw:outline-ready'));
  }

  function setupVirtualScroll() {
    const v = state.virtual;
    if (!v) return;
    const content = $('content');
    if (v._scrollHandler) content.removeEventListener('scroll', v._scrollHandler);

    const onScroll = () => {
      if (!isVirtualMode()) return;
      if (v._jumpLock) return; // scrollToLineVirtual owns the geometry until it settles
      // Topmost visible line, estimated arithmetically from scrollTop and the
      // calibrated px-per-line. Deliberately no getBoundingClientRect()/
      // offsetHeight here — those force a synchronous layout on every scroll
      // frame and were the source of the mid-read UI freeze. The chunk-mount
      // decision only needs entry-level accuracy (the mounted window already
      // spans ±1 chunk), so an approximate line is sufficient; scroll-spy
      // tolerates ±1 entry near boundaries.
      const topLine = estimateLineFromScrollTop();

      const ci = chunkIndexForEntry(entryIndexForLine(topLine));

      // If the viewport jumped far from the mounted window, rebuild a contiguous
      // window in one collapse-safe step; otherwise prefetch/recycle incrementally.
      let centerFar = true;
      for (const c of v.chunks.keys()) {
        if (c >= ci - 1 && c <= ci + 1) { centerFar = false; break; }
      }
      if (centerFar) {
        setMountedWindow(ci, 2);
      } else {
        const nextCi = ci + 1;
        const prevCi = ci - 1;
        // Prefetch neighbors eagerly; failures already render an inline retry
        // placeholder via ensureChunk, so swallow the rejection to avoid noise.
        if (nextCi < v.chunkRanges.length) ensureChunk(v.chunkRanges[nextCi].from).catch(() => {});
        if (prevCi >= 0) ensureChunk(v.chunkRanges[prevCi].from).catch(() => {});
        recycleDistantChunks(ci);
      }
      updateVirtualScrollSpy(topLine);
      updateEntryNav();
    };

    const throttled = () => {
      if (v._scrollRaf) return;
      v._scrollRaf = requestAnimationFrame(() => { v._scrollRaf = null; onScroll(); });
    };
    v._scrollHandler = throttled;
    content.addEventListener('scroll', throttled, { passive: true });
  }

  // Attempt to open a large file via the virtualized path. Returns true if
  // handled; false means the caller should fall through to the full render.
  async function tryOpenVirtualFile(filePath, scrollToLineNum, highlightQuery, token, signal, searchMode) {
    // Reuse a cached section index when the file is unchanged: send If-None-Match
    // so the server answers 304 and skips the multi-MB payload on re-opens.
    const cachedSi = state.sectionIndexCache.get(filePath);
    const headers = {};
    if (cachedSi) headers['If-None-Match'] = cachedSi.etag;
    const res = await fetch(`/api/section-index?path=${encodeURIComponent(filePath)}`, { headers, signal });
    if (token !== undefined && token !== state._openToken) return false;
    let si;
    if (res.status === 304 && cachedSi) {
      si = cachedSi.si;
    } else if (res.ok) {
      const etag = res.headers.get('ETag');
      si = await res.json();
      if (token !== undefined && token !== state._openToken) return false;
      if (etag) {
        // Bounded LRU so the cache can't grow unboundedly across many large files.
        state.sectionIndexCache.delete(filePath);
        state.sectionIndexCache.set(filePath, { etag, si });
        while (state.sectionIndexCache.size > 12) {
          state.sectionIndexCache.delete(state.sectionIndexCache.keys().next().value);
        }
      }
    } else {
      return false;
    }
    if (!si || !si.large || !Array.isArray(si.entries) || si.entries.length === 0) return false;
    if (!Array.isArray(si.chunks) || si.chunks.length === 0) return false;
    if (token !== undefined && token !== state._openToken) return false;

    const v = {
      filePath,
      abortController: new AbortController(),
      entries: si.entries,       // [{h, ls, le}]
      groups: si.groups || [],
      numbered: si.numbered || null,   // 數字科號：粗體寫的深層科（numbered-outline.js）
      totalLines: si.totalLines,
      totalEntries: si.entries.length,
      chunkRanges: si.chunks,    // [{from, to, lineStart}] — server's actual byte-bounded chunk boundaries
      chunks: new Map(),
      inflight: new Map(),
      errorChunks: new Map(),     // chunkIndex -> failed-load retry placeholder
      chunkHeights: new Map(),   // chunkIndex -> measured pixel height
      avgPxPerLine: null,        // calibrated average rendered pixel height per source line
      spacerTop: null,           // top spacer element (keeps scrollTop → absolute position)
      spacerBottom: null,        // bottom spacer element
      headwordMap: new Map(),
      entryMap: new Map(),
      _tocItems: null,
      _tocOffsets: null,
      _tocNodes: null,
      _tocNodeItemIndex: null,
      _tocTotalHeight: 0,
      _tocRowEls: new Map(),
      _tocSpacerTop: null,
      _tocWindow: null,
      _tocSpacerBottom: null,
      _tocScrollHandler: null,
      _tocRaf: null,
      _tocRenderedStart: -1,
      _tocRenderedEnd: -1,
      _activeTocNode: -1,
      _scrollHandler: null,
      _scrollRaf: null,
    };

    // Tear down any previous virtual document (large→large switch, or a prior
    // failed attempt) so its index, TOC rows and chunk Maps are released.
    teardownVirtual();
    if (token !== undefined && token !== state._openToken) return false;
    state.virtual = v;

    si.entries.forEach((e, i) => {
      if (e.syn) return;
      if (e.h && !v.headwordMap.has(e.h)) v.headwordMap.set(e.h, i);
      const clean = (e.h || '').replace(/^【/, '').replace(/】$/, '').trim();
      if (clean && !v.entryMap.has(clean)) v.entryMap.set(clean, i);
    });

    const vfm = (si.frontmatter && typeof si.frontmatter === 'object') ? si.frontmatter : {};
    renderContentHeader(filePath, vfm);
    const dispName = filePath.startsWith('dict:') ? filePath.slice(5).split('/').pop().replace(/\.md$/, '') : filePath.split('/').pop().replace(/\.md$/, '');
    document.title = `${vfm.title || dispName} — ${state.siteName}`;

    renderVirtualTOC();

    // Spacer-based virtual scroll: a top/bottom spacer holds the pixel height of
    // all unmounted entries, so `content.scrollTop` maps to the absolute line
    // position and mounting/recycling a chunk never shifts already-visible text.
    $('markdownBody').innerHTML = '';
    // Reset the reader's scroll offset before mounting the new document. When
    // switching from a large file scrolled to a deep line, `content.scrollTop`
    // otherwise carries over the previous file's huge offset.
    $('content').scrollTop = 0;
    v.spacerTop = document.createElement('div');
    v.spacerTop.className = 'chunk-spacer';
    v.spacerBottom = document.createElement('div');
    v.spacerBottom.className = 'chunk-spacer';
    $('markdownBody').appendChild(v.spacerTop);
    $('markdownBody').appendChild(v.spacerBottom);

    // Reveal the reader (openFile left the loading spinner up before branching here).
    endContentLoading();

    if (scrollToLineNum) {
      await scrollToLineVirtual(scrollToLineNum, highlightQuery, searchMode);
    } else {
      await ensureChunk(0);
      $('content').scrollTop = 0;
    }
    if (token !== undefined && token !== state._openToken) return false;
    // Attach the scroll handler only AFTER the initial mount/scroll has settled.
    // Attaching it earlier lets a scroll event fired by the transition (scrollTop
    // clamp / spacer growth) invoke onScroll mid-mount, whose
    // `estimateLineFromScrollTop()` then reads a transient scrollTop and re-mounts
    // the window around chunk 0 — racing `scrollToLineVirtual`'s `setMountedWindow`
    // and dropping a "後段" (deep-line) jump at the top of the file instead of on
    // the matched entry.
    setupVirtualScroll();
    updateEntryNav();
    setTimeout(() => saveReadProgress(filePath), 350);
    // 大檔（≥1 MB）也走科判側欄：一般檔是在 generateTOC 裡通知，虛擬捲動不經過那裡（虛擬捲動自 v4.27.7 起）
    if (!filePath.startsWith('dict:') && window.MdwKepan && typeof window.MdwKepan.onDocumentRendered === 'function') {
      window.MdwKepan.onDocumentRendered(filePath);
    }
    return true;
  }

  async function openFile(filePath, scrollToLineNum, highlightQuery, searchMode) {
    // 結果頁的逐處導覽條只跟著「從結果頁打開」的那部經；改開別的就收起
    if (!srp.navOpening) { srp.nav = null; srpHideNav(); }
    if (srp.visible) closeSearchView();
    if (state._openFileAbort) {
      state._openFileAbort.abort();
      state._openFileAbort = null;
    }
    const token = ++state._openToken;
    const abortCtrl = new AbortController();
    state._openFileAbort = abortCtrl;
    cachedLineAnchors = [];

    const isSwitchingFile = state.currentFile !== filePath;
    state.currentFile = filePath;
    ttsScheduleRepaint();
    if (isSwitchingFile) resetTocFilterUI();
    log.info(`Opening file "${filePath}"${scrollToLineNum ? ` (Line: ${scrollToLineNum})` : ''}`);

    state.loadError = '';
    updateBookmarkButtonUI(filePath);
    updateEntryNav();

    // If search selector is set to __CURRENT_FILE__, automatically update search results for newly opened file
    const searchFolderSelect = $('searchFolderSelect');
    if (searchFolderSelect && searchFolderSelect.value === '__CURRENT_FILE__') {
      const searchInput = $('globalSearchInput');
      if (searchInput && searchInput.value.trim()) {
        performGlobalSearch(searchInput.value.trim());
      }
    }

    // Update URL search parameters — preserve line param if provided using unencoded Chinese URL
    const cleanFile = encodeURIComponent(filePath).replace(/%2F/g, '/');
    let newSearch = `?file=${cleanFile}`;
    if (scrollToLineNum) newSearch += `&line=${scrollToLineNum}`;

    if (safeDecodeURIComponent(window.location.search) !== safeDecodeURIComponent(newSearch)) {
      const newUrl = window.location.pathname + newSearch;
      history.pushState(null, '', newUrl);
    }

    // Auto-collapse sidebars on mobile screens when opening a file
    if (isMobileBrowser() || window.innerWidth <= 768) {
      closeMobileSidebars();
    }

    // Large files take the virtualized path (chunked render + lazy TOC) to keep the UI responsive.
    // Dictionary files always take the virtualized path (they can be 20MB+ and are
    // not listed in the main tree's fileSizes map).
    const isDictFile = filePath.startsWith('dict:');
    const forceFull = new URLSearchParams(window.location.search).get('full') === '1'
      || storage.get(STORAGE_KEYS.FORCE_FULL) === '1';

    // Same-file navigation: if this dict/large file is already open in virtual
    // mode, skip the full section-index refetch + teardown and just jump to the
    // requested entry — consecutive dictionary result clicks then feel instant.
    if (state.virtual && state.virtual.filePath === filePath && !forceFull) {
      highlightActiveFile(filePath);
      addRecentFile(filePath);
      await scrollToLineVirtual(scrollToLineNum || 1, highlightQuery, searchMode);
      if (token !== state._openToken) return;
      return;
    }

    const loading = $('contentLoading');
    const welcome = $('welcomeScreen');
    const wrapper = $('contentWrapper');
    const content = $('content');

    closeListenView();
    closeFolderView();
    closeSearchView();
    const htmlPage = isHtmlPage(filePath);
    if (!htmlPage) htmlPageMod().close();
    beginContentLoading();

    // Close page search and reset heading O(1) map for new file
    closePageSearch();
    headingTextMap.clear();

    highlightActiveFile(filePath);

    if (htmlPage) return htmlPageMod().open(filePath, { signal: abortCtrl.signal, isCurrent: () => token === state._openToken });

    const fileSize = state.fileSizes.get(filePath) || 0;
    if ((fileSize >= LARGE_FILE_MIN_BYTES || isDictFile) && !forceFull) {
      try {
        const handled = await tryOpenVirtualFile(filePath, scrollToLineNum, highlightQuery, token, abortCtrl.signal, searchMode);
        if (token !== state._openToken) return;
        if (handled) return;
      } catch (err) {
        if (token !== state._openToken) return;
        if (err && (err.name === 'AbortError' || err.code === 20)) return;
        // 斷網／連不上：全文模式一樣會失敗，直接說清楚，不再先跳「大檔快速模式不可用」
        if (['offline', 'network'].includes(classifyLoadError(err))) {
          endContentLoading();
          showFileLoadError(filePath, err);
          return;
        }
        console.warn('[Virtual] open failed, falling back to full render:', err);
        showToast('ℹ️ 大檔快速模式不可用，已改以全文模式開啟', 'info', 3000);
      }
    }

    // Full-render path: release any lingering virtual document and scroll-spy
    // observer from a previously opened file before rendering the new one.
    teardownVirtual();
    disconnectScrollSpy();

    try {
      // Revalidate cached HTML before returning it. The server's 304 path keeps
      // the warm-cache fast path while ensuring edited files replace stale HTML.
      cacheGet(filePath); // Refresh LRU position while conditional validation runs.

      // Build fetch headers — send ETag for 304 Not Modified support
      const fetchHeaders = {};
      const cachedEtag = renderCache.__etag ? renderCache.__etag.get(filePath) : null;
      if (cachedEtag) fetchHeaders['If-None-Match'] = cachedEtag;

      // SSR endpoint returns raw HTML (text/html) + gzip: avoids JSON.parse overhead
      const res = await fetch(`/api/render?path=${encodeURIComponent(filePath)}&line=${scrollToLineNum || ''}`, {
        headers: fetchHeaders,
        signal: abortCtrl.signal
      });
      if (token !== state._openToken) return;

      if (res.status === 304) {
        // Server says content unchanged — use cached HTML
        const cachedHtml = cacheGet(filePath);
        if (cachedHtml) {
          if (token !== state._openToken) return;
          const el = $('markdownBody');
          setSanitizedHTML(el, cachedHtml);
          postProcessMarkdownDOM(el);
          const cachedMeta = renderCache.__meta ? renderCache.__meta.get(filePath) : {};
          renderContentHeader(filePath, cachedMeta || {});
          
          endContentLoading();
          updateCachedLineAnchors(el);
          if (scrollToLineNum) {
            setTimeout(() => scrollToLine(resolveBookmarkLine(filePath, scrollToLineNum), highlightQuery, searchMode), 80);
          } else {
            content.scrollTop = 0;
          }
          setTimeout(() => saveReadProgress(filePath), 350);
          const dispName = filePath.startsWith('dict:') ? filePath.slice(5).split('/').pop().replace(/\.md$/, '') : filePath.split('/').pop().replace(/\.md$/, '');
          document.title = `${(cachedMeta && cachedMeta.title) || dispName} — ${state.siteName}`;

          // Defer TOC generation & line-anchor indexing to idle time
          const scheduleIdle = window.requestIdleCallback || ((cb) => setTimeout(cb, 10));
          scheduleIdle(() => {
            if (token !== state._openToken) return;
            updateCachedLineAnchors(el);
            const headings = Array.from(el.querySelectorAll('h1, h2, h3, h4, h5, h6'));
            headings.forEach((h, i) => { if (!h.id) h.id = 'heading-' + i; });
            generateTOC(headings);
          });
          return;
        } else {
          // 304 Not Modified received, but item was evicted from LRU cache!
          if (renderCache.__etag) renderCache.__etag.delete(filePath);
          return openFile(filePath, scrollToLineNum, highlightQuery, searchMode);
        }
      }
      if (!res.ok) throw await httpError(res, '找不到這一篇');

      // res.text() is much faster than res.json() for large HTML payloads
      const [html, metaB64, etag] = await Promise.all([
        res.text(),
        Promise.resolve(res.headers.get('X-Document-Meta') || 'e30='),
        Promise.resolve(res.headers.get('ETag') || '')
      ]);
      if (token !== state._openToken) return;

      // Decode frontmatter from base64 header
      let frontmatter = {};
      // atob() decodes as Latin-1, not UTF-8 — use TextDecoder for correct Chinese character handling
      try {
        const bytes = Uint8Array.from(atob(metaB64), c => c.charCodeAt(0));
        frontmatter = JSON.parse(new TextDecoder('utf-8').decode(bytes));
      } catch (_) {}

      // Store metadata for cache restoration
      if (!renderCache.__meta) renderCache.__meta = new Map();
      if (!renderCache.__etag) renderCache.__etag = new Map();
      renderCache.__meta.set(filePath, frontmatter);
      if (etag) renderCache.__etag.set(filePath, etag);

      renderContentHeader(filePath, frontmatter);

      // Insert pre-rendered HTML
      const el = $('markdownBody');
      setSanitizedHTML(el, html);
      postProcessMarkdownDOM(el);

      // Cache for instant re-opens
      cacheSet(filePath, html);

      // Index line anchors immediately so scrollToLine finds them without waiting for idle
      updateCachedLineAnchors(el);

      // Reveal text immediately (FCP First)
      endContentLoading();

      if (scrollToLineNum) {
        setTimeout(() => scrollToLine(resolveBookmarkLine(filePath, scrollToLineNum), highlightQuery, searchMode), 80);
      } else {
        content.scrollTop = 0;
      }
      setTimeout(() => saveReadProgress(filePath), 350);

      const dispName = filePath.startsWith('dict:') ? filePath.slice(5).split('/').pop().replace(/\.md$/, '') : filePath.split('/').pop().replace(/\.md$/, '');
      document.title = `${frontmatter.title || dispName} — ${state.siteName}`;

      // Defer TOC generation & line-anchor indexing to idle time (non-blocking)
      const scheduleIdle = window.requestIdleCallback || ((cb) => setTimeout(cb, 10));
      scheduleIdle(() => {
        if (token !== state._openToken) return;
        updateCachedLineAnchors(el);
        const headings = Array.from(el.querySelectorAll('h1, h2, h3, h4, h5, h6'));
        headings.forEach((h, i) => { if (!h.id) h.id = 'heading-' + i; });
        generateTOC(headings);
      });
    } catch (err) {
      if (err && (err.name === 'AbortError' || err.code === 20)) return;
      if (token !== state._openToken) return;
      headingTextMap.clear();
      cachedLineAnchors = [];
      endContentLoading();
      log.error('開啟經文失敗', err);
      // 錯誤卡就在閱讀區正中間（說原因＋再試一次／回首頁），不再另跳一個內容相同的 toast
      showFileLoadError(filePath, err);
    }
  }

  function parseFrontmatter(raw) {
    if (!raw || typeof raw !== 'string') return { frontmatter: {}, body: '' };
    if (!raw.startsWith('---\n') && !raw.startsWith('---\r\n')) return { frontmatter: {}, body: raw };

    const startOffset = raw.startsWith('---\r\n') ? 5 : 4;
    const endIdx = raw.indexOf('\n---\n', startOffset);
    const endIdxAlt = raw.indexOf('\r\n---\r\n', startOffset);
    const actualEndIdx = endIdx !== -1 ? endIdx : endIdxAlt;

    if (actualEndIdx === -1) return { frontmatter: {}, body: raw };

    const fmRaw = raw.substring(startOffset, actualEndIdx);
    const bodyOffset = endIdx !== -1 ? actualEndIdx + 5 : actualEndIdx + 7;
    const body = raw.substring(bodyOffset);

    const fm = {};
    fmRaw.split('\n').forEach((line) => {
      const idx = line.indexOf(':');
      if (idx > 0) {
        const key = line.substring(0, idx).trim();
        let val = line.substring(idx + 1).trim();
        if ((val.startsWith('"') && val.endsWith('"')) || (val.startsWith("'") && val.endsWith("'"))) {
          val = val.slice(1, -1);
        }
        fm[key] = val;
      }
    });

    return { frontmatter: fm, body };
  }

  function renderContentHeader(filePath, fm) {
    addRecentFile(filePath); // 內容讀到了才記歷程：打不開的篇（404、斷線、429）不記
    updateActiveFileUI(filePath, fm);
    if (fm && fm.title && !filePath.startsWith('dict:')) rememberDocTitle(filePath, fm.title);
    const header = $('contentHeader');
    const displayPath = filePath.startsWith('dict:') ? filePath.slice(5) : filePath;
    const parts = displayPath.split('/');
    const fileName = parts.pop().replace(/\.md$/, '');
    const isDict = filePath.startsWith('dict:');

    // 麵包屑：主樹檔案的每一層都可點擊，在檔案樹中定位該資料夾／檔案（辭典不在主樹內）
    const crumbs = parts.map((name, i) => ({ name, path: parts.slice(0, i + 1).join('/') }));
    crumbs.push({ name: fileName, path: displayPath });
    const sep = '<span class="file-path-sep"> / </span>';
    // 資料夾那幾層點了打開資料夾總覽（同時在檔案樹裡定位）；最後一層（這部經）只定位
    const crumbHtml = crumbs.map((c, i) => isDict
      ? `<span class="file-path-seg">${escHtml(c.name)}</span>`
      : (i < crumbs.length - 1
        ? `<span class="file-path-seg file-path-link file-path-folder" role="link" tabindex="0" data-reveal-path="${escHtml(c.path)}" data-folder-path="${escHtml(c.path)}" title="打開「${escHtml(c.name)}」資料夾總覽">${escHtml(c.name)}</span>`
        : `<span class="file-path-seg file-path-link" role="button" tabindex="0" data-reveal-path="${escHtml(c.path)}" title="在檔案樹中定位">${escHtml(c.name)}</span>`)
    ).join(sep);

    let html = `<div class="file-path-row${isDict ? '' : ' is-doc'}">`;
    html += `<div class="file-path">${crumbHtml}</div>`;
    // 連結／加書籤：同一套線條圖示（與標題列一致），狀態只靠 class 切換圖示，不重畫按鈕
    const ico = (cls, d) => `<svg class="${cls}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true" focusable="false">${d}</svg>`;
    html += `<button type="button" class="copy-link-btn" id="copyLinkBtn" title="複製連結">`;
    html += ico('hdr-btn-icon icon-link', '<path d="M10 13a5 5 0 0 0 7.54.54l3-3a5 5 0 0 0-7.07-7.07l-1.72 1.71"/><path d="M14 11a5 5 0 0 0-7.54-.54l-3 3a5 5 0 0 0 7.07 7.07l1.71-1.71"/>');
    html += ico('hdr-btn-icon icon-check', '<path d="M20 6 9 17l-5-5"/>');
    html += `<span class="copy-link-label" id="copyLinkLabel" aria-live="polite">連結</span></button>`;
    html += `<button type="button" class="copy-link-btn split-open-btn" data-split-act="open" title="對讀：同時打開兩篇" aria-label="對讀：同時打開兩篇">`;
    html += ico('hdr-btn-icon', '<rect x="3" y="4" width="18" height="16" rx="2"/><path d="M12 4v16"/>');
    html += `<span class="copy-link-label">對讀</span></button>`;
    html += `<button type="button" class="bookmark-btn" id="bookmarkBtn" title="加入/取消書籤" aria-pressed="false">`;
    html += ico('hdr-btn-icon bookmark-icon', '<path d="M19 21l-7-5-7 5V5a2 2 0 0 1 2-2h10a2 2 0 0 1 2 2z"/>');
    html += `<span class="bookmark-label" id="bookmarkLabel">加書籤</span></button>`;
    html += `</div>`;

    // 每頁只一個經名大標題：有 frontmatter title 用它，沒有就從檔名取（「T0235《金剛般若波羅蜜經》」→
    // 經名「金剛般若波羅蜜經」＋小字經號）。內文第一個 # 標題若就是經名，postProcess 時收起這個（見 dedupeDocTitle）。
    if (!isDict) {
      const t = docTitleParts(fm.title, fileName);
      html += `<h1 class="file-title" data-derived="${fm.title ? '0' : '1'}" data-bm-title="${escHtml(fm.title || '')}">${escHtml(t.title)}${t.tag ? ` <span class="file-title-tag">${escHtml(t.tag)}</span>` : ''}</h1>`;
    } else if (fm.title) {
      html += `<div class="file-title">${escHtml(fm.title)}</div>`;
    }
    if (fm.date || fm.query_range) {
      const meta = [];
      if (fm.date) meta.push(fm.date);
      if (fm.query_range) meta.push(fm.query_range);
      html += `<div class="file-meta">${escHtml(meta.join(' · '))}</div>`;
    }
    header.innerHTML = html;
    if (window.MdwBoneLink) window.MdwBoneLink.decorateHeader(header, filePath);

    header.querySelectorAll('.file-path-link').forEach((seg) => {
      const folder = seg.getAttribute('data-folder-path');
      // 資料夾段：打開資料夾總覽，同時在檔案樹中置中並閃爍（v5.3.0 前的行為）；
      // 手機的側欄是蓋在內容上的抽屜，不主動打開，只先把樹捲好、打開時就看得到。
      const reveal = folder !== null
        ? async () => {
          await openFolderView(folder);
          const narrow = isMobileBrowser() || window.innerWidth <= 768;
          revealInFileTree(folder, { openSidebar: !narrow });
        }
        : () => revealInFileTree(seg.getAttribute('data-reveal-path'));
      seg.addEventListener('click', reveal);
      seg.addEventListener('keydown', (e) => {
        if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); reveal(); }
      });
    });

    // Update bookmark button initial UI state
    updateBookmarkButtonUI(filePath);
    renderReaderFooter(filePath);
    // 304／快取路徑是先放內文再畫頁頂，這裡補一次；一般路徑之後 postProcess 會再判一次
    dedupeDocTitle($('markdownBody'));
  }

  function fallbackCopy(text) {
    const ta = document.createElement('textarea');
    ta.value = text;
    ta.style.position = 'fixed';
    ta.style.opacity = '0';
    document.body.appendChild(ta);
    ta.select();
    let ok = false;
    try { ok = document.execCommand('copy'); } catch (_) { ok = false; }
    document.body.removeChild(ta);
    return ok;
  }


  async function renderMarkdown(body, cacheKey) {
    const el = $('markdownBody');

    // ── Check cache first: instant re-render for previously visited files ──
    const cached = cacheKey ? cacheGet(cacheKey) : null;
    let html;
    if (cached) {
      html = cached;
    } else {
      // Offload all heavy parsing to the Web Worker so main thread is never blocked.
      // Falls back to inline parsing if Worker fails (e.g., file:// protocol).
      try {
        html = await parseMarkdownInWorker(body);
      } catch (err) {
        console.warn('[renderMarkdown] Worker unavailable, falling back to inline parse:', err.message);
        html = inlineParseMarkdown(body);
      }
      if (cacheKey) cacheSet(cacheKey, html);
    }

    // Insert HTML into DOM
    setSanitizedHTML(el, html);
    postProcessMarkdownDOM(el);

    // Add IDs to headings for scroll spy
    const headings = el.querySelectorAll('h1, h2, h3, h4, h5, h6');
    headings.forEach((h, i) => {
      if (!h.id) h.id = 'heading-' + i;
    });
  }

  function preprocessObsidianFormatting(text) {
    if (!text) return '';
    // 1. Obsidian 註解：只認「整行」的 %%（區塊 %%⏎…⏎%%，或一整行 %% … %%）。
    //    行中的 %% 照原文顯示：講記逐字稿用 %% 代表聽不清的字，兩個 %% 之間可能隔上百行，
    //    整段被當成註解藏掉，之後每一行的行號也跟著錯位（搜尋結果跳錯行）。
    //    藏起來的區塊保留換行，行號（line-anchor）才對得上原檔。
    if (text.includes('%%')) {
      text = text.replace(/^[ \t]*%%[ \t]*\n[\s\S]*?\n[ \t]*%%[ \t]*$/gm, m => m.replace(/[^\n]/g, ''))
        .replace(/^[ \t]*%%[^\n]*?%%[ \t]*$/gm, '');
    }
    // 2. Fix Obsidian bolding with inner spaces/NBSP: ** text ** -> <strong>text</strong>
    if (text.includes('**')) {
      text = text.replace(/\*\*([ \t\u00A0]*[^\*\n]+?[ \t\u00A0]*)\*\*/g, (m, p1) => {
        const trimmed = p1.trim().replace(/^[\s\u00A0]+|[\s\u00A0]+$/g, '');
        return '<strong>' + escHtml(trimmed) + '</strong>';
      });
    }
    // 3. Fix Obsidian double underscore bolding: __ text __ -> <strong>text</strong>
    if (text.includes('__')) {
      text = text.replace(/__([ \t\u00A0]*[^_\n]+?[ \t\u00A0]*)__/g, (m, p1) => {
        const trimmed = p1.trim().replace(/^[\s\u00A0]+|[\s\u00A0]+$/g, '');
        return '<strong>' + escHtml(trimmed) + '</strong>';
      });
    }
    return text;
  }

  // Inline fallback: runs on main thread (same logic as md-worker.js)
  // Client-side mirror of the server's HTML sanitizer. Used only by the legacy
  // inline-markdown fallback (renderMarkdown → inlineParseMarkdown), which is
  // currently unreachable but kept safe in case it is ever wired back up.
  function sanitizeDangerousTags(html) {
    if (!html) return '';
    return html
      // 1. Strip <script> entirely, including a bare/unclosed opening tag (in a
      //    real parser script-data state runs to EOF, so drop everything after it).
      .replace(/<script\b[^>]*>[\s\S]*?(?:<\/script\s*>|$)/gi, '')
      // 2. Strip a broad set of active/unsafe elements (opening + closing tags).
      //    Includes <svg>/<math> (mXSS vectors), <template>/<noscript>/<xmp>
      //    (parser-differential vectors) and <style>/<base>/<meta>/<link>/<form>
      //    which can exfiltrate or hijack the page.
      .replace(/<\/?(?:script|iframe|embed|object|frame|frameset|style|math|form|base|meta|link|svg|video|audio|source|applet|noscript|template|textarea|xmp|plaintext|noembed|noframes|portal|isindex|title)\b[^>]*>/gi, '')
      // 3. Strip inline event handlers regardless of what precedes `on*`. The
      //    original required whitespace, letting `<img/onerror=...>` (where `/`
      //    is a self-closing flag) slip through. `\b` also catches `data-on*`.
      .replace(/\bon[a-z]+\s*=\s*(?:"[^"]*"|'[^']*'|[^\s>]*)/gi, '')
      // 4. srcdoc embeds a whole document; never allow it.
      .replace(/\bsrcdoc\s*=\s*(?:"[^"]*"|'[^']*'|[^\s>]*)/gi, '')
      // 5. Neutralize javascript:/vbscript:/data: pseudo-protocols in every
      //    URL-bearing attribute, decoding entities the way a browser would.
      .replace(/((?:xlink:)?href|src|action|formaction|poster|background|lowsrc|dynsrc|data|cite)\s*=\s*("[^"]*"|'[^']*'|[^\s>]+)/gi, (m, attr, val) => {
        const raw = /^["']/.test(val) ? val.slice(1, -1) : val;
        if (isDangerousUrl(raw, attr)) return attr + '="#"';
        return m;
      });
  }

  // Named character references a browser decodes inside attribute values that
  // matter for spelling a URL scheme. Numeric references are accepted with or
  // without the trailing ';', exactly as HTML parsers do.
  const URL_NAMED_ENTITIES = {
    colon: ':', tab: '\t', newline: '\n', lpar: '(', rpar: ')', sol: '/', bsol: '\\',
    period: '.', comma: ',', semi: ';', excl: '!', quest: '?', num: '#', percnt: '%',
    amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: '\u00a0'
  };

  function decodeUrlEntities(s) {
    return String(s)
      .replace(/&#x([0-9a-f]+);?/gi, (_, h) => { const c = parseInt(h, 16); return c > 0 && c < 0x110000 ? String.fromCodePoint(c) : ''; })
      .replace(/&#([0-9]+);?/g, (_, d) => { const c = parseInt(d, 10); return c > 0 && c < 0x110000 ? String.fromCodePoint(c) : ''; })
      .replace(/&([a-z]+);/gi, (m, name) => {
        const v = URL_NAMED_ENTITIES[name.toLowerCase()];
        return v !== undefined ? v : m;
      });
  }

  function isDangerousUrl(rawValue, attr) {
    // Browsers ignore leading C0 controls/spaces and strip tab/CR/LF anywhere in
    // a URL before reading the scheme, so `\x01java\tscript:` is javascript:.
    const compact = decodeUrlEntities(rawValue).replace(/[\u0000-\u0020\u007f-\u009f\u00a0\u200b-\u200d\u2028\u2029\ufeff]+/g, '').toLowerCase();
    if (/^(?:javascript|vbscript|livescript|mocha):/.test(compact)) return true;
    if (compact.startsWith('data:')) {
      // Inline raster images are fine as <img src>; any other data: URL can
      // carry an HTML/SVG document.
      const a = String(attr).toLowerCase();
      return !(a === 'src' && /^data:image\/(?:png|jpe?g|gif|webp|bmp);/.test(compact));
    }
    return false;
  }

  const CALLOUT_ICONS = {
    quote: '”', cite: '”',
    note: 'ℹ', info: 'ℹ', todo: '☑',
    abstract: '📋', summary: '📋', tldr: '📋',
    tip: '💡', hint: '💡', important: '💡',
    success: '✓', check: '✓', done: '✓',
    question: '?', help: '?', faq: '?',
    warning: '⚠️', caution: '⚠️', attention: '⚠️',
    failure: '✕', fail: '✕', missing: '✕',
    danger: '⚡', error: '⚡',
    bug: '🪲',
    example: '🧪'
  };

  function convertObsidianCallouts(html) {
    if (!html || !html.includes('[!')) return html;

    let prevHtml;
    let iterations = 0;

    do {
      prevHtml = html;
      html = html.replace(/<blockquote>\s*(?:<p>)?\s*(?:(<span[^>]*class="line-anchor"[^>]*><\/span>)\s*)?\[!([a-zA-Z0-9_-]+)\]([+-])?(?:[ \t]+([^\n<]+))?(?:<\/p>)?([\s\S]*?)<\/blockquote>/gi, (match, lineAnchor = '', rawType, foldSign, customTitle, bodyContent) => {
        const type = rawType.toLowerCase();
        const icon = CALLOUT_ICONS[type] || 'ℹ';

        let titleText = customTitle ? customTitle.trim() : (type.charAt(0).toUpperCase() + type.slice(1));
        titleText = titleText.replace(/<\/p>$/i, '').trim();
        titleText = escHtml(titleText);

        let cleanBody = bodyContent ? bodyContent.trim() : '';

        // Strip leading <br> tags, leading/trailing empty <p> tags, and redundant line-anchor wrappers
        cleanBody = cleanBody
          .replace(/^(?:\s*<br\s*\/?>\s*)+/gi, '')
          .replace(/^(?:\s*<p>\s*(?:<span[^>]*class="line-anchor"[^>]*><\/span>|<br\s*\/?>|\s*)*<\/p>\s*)+/gi, (m) => {
            const anchors = m.match(/<span[^>]*class="line-anchor"[^>]*><\/span>/g);
            return anchors ? anchors.join('') : '';
          })
          .replace(/(?:\s*<p>\s*(?:<span[^>]*class="line-anchor"[^>]*><\/span>|<br\s*\/?>|\s*)*<\/p>\s*)+$/gi, (m) => {
            const anchors = m.match(/<span[^>]*class="line-anchor"[^>]*><\/span>/g);
            return anchors ? anchors.join('') : '';
          })
          .replace(/<p>\s*(?:<span[^>]*class="line-anchor"[^>]*><\/span>|\s*)*<\/p>/gi, (m) => {
            const anchors = m.match(/<span[^>]*class="line-anchor"[^>]*><\/span>/g);
            return anchors ? anchors.join('') : '';
          })
          .trim()
          .replace(/^(?:\s*<br\s*\/?>\s*)+/gi, '');

        const isFoldable = foldSign === '+' || foldSign === '-';
        const isExpanded = foldSign === '+';

        if (isFoldable) {
          return `${lineAnchor}<details class="callout" data-callout="${type}"${isExpanded ? ' open' : ''}>
  <summary class="callout-title">
    <span class="callout-icon">${icon}</span>
    <span class="callout-title-inner">${titleText}</span>
    <span class="callout-fold-icon">›</span>
  </summary>
  <div class="callout-content">${cleanBody}</div>
</details>`;
        } else {
          return `${lineAnchor}<div class="callout" data-callout="${type}">
  <div class="callout-title">
    <span class="callout-icon">${icon}</span>
    <span class="callout-title-inner">${titleText}</span>
  </div>
  <div class="callout-content">${cleanBody}</div>
</div>`;
        }
      });
      iterations++;
    } while (html !== prevHtml && iterations < 5 && html.includes('[!'));

    return html;
  }

  // KaTeX（約 275 KB）與 Pele（約 720 KB）只有含數學式／圖表的文章才用得到，
  // 不再隨首頁一起下載：第一次遇到時才載入，載完再補畫同一個容器。
  // Service Worker 的靜態資源快取會在第一次用到時存起來，之後離線也能用。
  const lazyVendorLoads = new Map();
  function loadVendorOnce(key, files) {
    if (lazyVendorLoads.has(key)) return lazyVendorLoads.get(key);
    const p = Promise.all(files.map(src => new Promise(resolve => {
      const isCss = /\.css$/.test(src);
      const el = document.createElement(isCss ? 'link' : 'script');
      if (isCss) { el.rel = 'stylesheet'; el.href = src; } else { el.src = src; }
      el.onload = () => resolve(true);
      el.onerror = () => resolve(false);
      document.head.appendChild(el);
    }))).then(oks => {
      if (oks.some(ok => !ok)) lazyVendorLoads.delete(key); // 失敗下次再試
      return oks.every(Boolean);
    });
    lazyVendorLoads.set(key, p);
    return p;
  }

  function renderMath(container) {
    if (!container) return;
    const blocks = container.querySelectorAll('.math-block, .math-inline');
    if (blocks.length === 0) return;
    if (!window.katex) {
      loadVendorOnce('katex', ['/vendor/katex/katex.min.css', '/vendor/katex/katex.min.js'])
        .then(() => { if (window.katex && container.isConnected) renderMath(container); });
      return;
    }
    if (window.katex) {
      blocks.forEach(el => {
        if (el.dataset.katexRendered) return;
        const tex = el.getAttribute('data-math') || el.textContent.replace(/^\$+|\$+$/g, '').trim();
        const isDisplay = el.classList.contains('math-block');
        try {
          window.katex.render(tex, el, { displayMode: isDisplay, throwOnError: false });
          el.dataset.katexRendered = 'true';
        } catch (err) {
          console.warn('[KaTeX error]', err);
        }
      });
    }
  }

  // Mermaid 語法的圖表由 Pele（vendor/pele）渲染：同步回傳 SVG 字串，輸出不含
  // script / 事件處理器 / HTML 標籤。顏色走 CSS 變數（style.css 對應各主題），
  // 所以切換主題不必重畫。
  const MERMAID_MIN_SCALE = 0.75;

  function renderMermaid(container) {
    if (!container) return;
    const blocks = container.querySelectorAll('pre > code.language-mermaid');
    if (blocks.length === 0) return;
    if (!window.pele) {
      loadVendorOnce('pele', ['/vendor/pele/pele.global.js'])
        .then(() => { if (window.pele && container.isConnected) renderMermaid(container); });
      return;
    }
    blocks.forEach((codeEl, idx) => {
      if (codeEl.dataset.mermaidRendered) return;
      const pre = codeEl.closest('pre');
      if (!pre) return;
      const graphDefinition = codeEl.textContent.trim();
      if (!graphDefinition) return;
      codeEl.dataset.mermaidRendered = 'true';
      try {
        // idPrefix 讓同頁多張圖的 SVG 內部 id（marker、clipPath…）不互相衝突
        const { svg, width } = window.pele.render(graphDefinition, {
          idPrefix: 'pele-' + Date.now() + '-' + idx + '-'
        });
        const containerDiv = document.createElement('div');
        containerDiv.className = 'mermaid-container';
        containerDiv.innerHTML = svg;
        // 寬圖縮到容器寬時字會小到讀不了：最多縮到原寬的 MERMAID_MIN_SCALE，
        // 再寬就交給 .mermaid-container 橫向捲動
        const svgEl = containerDiv.firstElementChild;
        if (svgEl && width) svgEl.style.minWidth = Math.round(width * MERMAID_MIN_SCALE) + 'px';
        if (pre.parentNode) pre.parentNode.replaceChild(containerDiv, pre);
      } catch (err) {
        // 渲染失敗就保留原始程式碼區塊
        console.warn('[Pele render error]', err);
      }
    });
  }

  // 經名：frontmatter title 優先；否則從檔名取。檔名「T0235《金剛般若波羅蜜經》」拆成經名＋經號，
  // 其餘檔名（「長老-八大人覺經」）原樣。
  function docTitleParts(fmTitle, fileName) {
    if (fmTitle) return { title: String(fmTitle), tag: '' };
    const name = String(fileName || '');
    const m = name.match(/^([A-Za-z]{0,3}\d[\w.-]*)\s*《(.+?)》\s*$/);
    if (m) return { title: m[2], tag: m[1] };
    return { title: name, tag: '' };
  }

  const normTitle = (s) => String(s || '').replace(/[\s《》〈〉「」『』_\-–—·・:：]/g, '');

  // CBETA 檔頭（檔首連續以 // 開頭的版本、版權說明）收進可展開的「經文資訊」，預設收起。
  // 內容一字不刪；朗讀本來就跳過 // 行（tts-segment.js）。只處理文件最前面那一段。
  // 文件開頭所在的元素：一般是 #markdownBody；大檔虛擬捲動時是 data-from="0" 的第一個片段。
  function docStartEl(container) {
    if (!container) return null;
    if (container.matches && container.matches('section.chunk')) return container.getAttribute('data-from') === '0' ? container : null;
    if (container.id !== 'markdownBody') return null;
    const sec = container.firstElementChild;
    if (sec && sec.matches('section.chunk')) return sec.getAttribute('data-from') === '0' ? sec : null;
    return container;
  }

  function foldCbetaHeader(container) {
    container = docStartEl(container);
    if (!container) return;
    const first = container.firstElementChild;
    if (!first || first.tagName !== 'P' || first.closest('details')) return;
    const text = (first.textContent || '').trim();
    if (!/^\/\//.test(text) || !/【經文資訊】|\/\/-{6,}/.test(text)) return;
    const det = document.createElement('details');
    det.className = 'doc-meta';
    const sum = document.createElement('summary');
    sum.textContent = '經文資訊';
    det.appendChild(sum);
    container.insertBefore(det, first);
    det.appendChild(first);
    sutraNamesMod().addToDocMeta(det); // 經文資訊裡：相關經論（sutra-names.js）
  }

  // 內文開頭的 # 標題和頁頂經名相同（或頁頂經名是由檔名推來的）就只留內文那個，頁頂收起。
  function dedupeDocTitle(container) {
    container = docStartEl(container);
    if (!container) return;
    const ft = document.querySelector('#contentHeader .file-title');
    if (!ft || ft.tagName !== 'H1') return;
    let h1 = null;
    let n = 0;
    for (const el of container.children) {
      if (el.matches('details.doc-meta')) continue;
      if (/^H[2-6]$/.test(el.tagName) || ++n > 6) break;
      if (el.tagName === 'H1') { h1 = el; break; }
    }
    const derived = ft.getAttribute('data-derived') === '1';
    const titleText = ft.firstChild ? ft.firstChild.textContent : ft.textContent;
    ft.hidden = !!h1 && (derived || normTitle(h1.textContent) === normTitle(titleText));
    if (h1) h1.classList.toggle('is-doc-title', ft.hidden); // 內文標題就是經名：上方留白縮小（style.css 檔尾）
  }

  /** 總目錄頁：每一講後面加讀到幾 %、篇名下加「已讀完 N 篇・繼續讀」（read-map.js，UI/UX 報告第 5 項）。 */
  function annotateTocProgress(container) {
    try {
      const fp = state.currentFile;
      if (!window.MdwReadMap || !container || !fp || fp.startsWith('dict:')) return;
      if (!folderIndexName(fp.split('/').pop())) return;
      const fromLists = path => {
        const r = (state.recentFiles || []).find(x => x.filePath === path) || (state.bookmarks || []).find(x => x.filePath === path);
        return r && typeof r.pct === 'number' ? { pct: r.pct, line: r.line || 0, ts: r.ts || 0 } : null;
      };
      window.MdwReadMap.annotate(container, {
        resolve: f => wikilinkIndex.get(f) || wikilinkIndex.get(f.toLowerCase()) || null,
        progressOf: path => fromLists(path) || window.MdwReadMap.get(path),
        escHtml,
        open: (path, line) => openFile(path, line || undefined),
      });
    } catch (err) { log.error('總目錄進度標示失敗', err); }
  }

  function postProcessMarkdownDOM(container) {
    if (!container) return;
    foldCbetaHeader(container);
    dedupeDocTitle(container);
    markManualDocNav(container);
    annotateTocProgress(container);
    balanceTableColumns(container);
    renderMath(container);
    renderMermaid(container);
  }

  // ── Rendered-Markdown sanitizer (DOM allowlist) ───────────────────────────
  // Every rendered document (server /api/render, chunked render, md-worker,
  // render cache) is inserted through setSanitizedHTML(). The server-side regex
  // filter stays as a first pass, but regexes cannot model how a browser parses
  // HTML (named entities such as `&colon;`, control characters in URLs, odd
  // attribute syntax). Here the browser's own parser builds an inert <template>
  // fragment, which is walked against an allowlist and then MOVED into the page
  // — never re-serialized — so there is no parse/serialize mismatch to exploit.
  const SANITIZE_DROP_TAGS = new Set([
    'script', 'style', 'iframe', 'frame', 'frameset', 'object', 'embed', 'applet',
    'svg', 'math', 'form', 'template', 'noscript', 'link', 'meta', 'base', 'title',
    'textarea', 'select', 'option', 'button', 'portal', 'video', 'audio', 'source',
    'track', 'canvas', 'dialog', 'slot', 'xmp', 'plaintext', 'noembed', 'noframes', 'head'
  ]);
  const SANITIZE_ALLOWED_TAGS = new Set([
    'a', 'abbr', 'b', 'bdi', 'bdo', 'blockquote', 'br', 'caption', 'center', 'cite', 'code',
    'col', 'colgroup', 'dd', 'del', 'details', 'dfn', 'div', 'dl', 'dt', 'em', 'figcaption',
    'figure', 'font', 'h1', 'h2', 'h3', 'h4', 'h5', 'h6', 'hr', 'i', 'img', 'input', 'ins',
    'kbd', 'li', 'mark', 'ol', 'p', 'pre', 'q', 'rp', 'rt', 'ruby', 's', 'samp', 'section',
    'small', 'span', 'strike', 'strong', 'sub', 'summary', 'sup', 'table', 'tbody', 'td',
    'tfoot', 'th', 'thead', 'time', 'tr', 'tt', 'u', 'ul', 'var', 'wbr', 'article', 'aside',
    'header', 'footer', 'nav', 'main', 'hgroup', 'address'
  ]);
  const SANITIZE_GLOBAL_ATTRS = new Set(['id', 'class', 'title', 'lang', 'dir', 'style', 'role', 'align', 'valign']);
  const SANITIZE_TAG_ATTRS = {
    a: new Set(['href', 'target', 'rel']),
    img: new Set(['src', 'alt', 'width', 'height', 'loading']),
    td: new Set(['colspan', 'rowspan', 'width']),
    th: new Set(['colspan', 'rowspan', 'width', 'scope']),
    col: new Set(['span', 'width']),
    colgroup: new Set(['span', 'width']),
    ol: new Set(['start', 'type', 'reversed']),
    li: new Set(['value']),
    details: new Set(['open']),
    input: new Set(['type', 'checked', 'disabled']),
    font: new Set(['color', 'size']),
    time: new Set(['datetime']),
    q: new Set(['cite']),
    blockquote: new Set(['cite'])
  };
  const SANITIZE_SAFE_PROTOCOLS = new Set(['http:', 'https:', 'mailto:']);
  const SANITIZE_DATA_IMAGE_RE = /^data:image\/(?:png|jpe?g|gif|webp|bmp);base64,[a-z0-9+/=\s]+$/i;

  function isSafeUrl(value, attrName) {
    const v = String(value || '').trim();
    if (v === '' || v.startsWith('#')) return true;
    if (attrName === 'src' && SANITIZE_DATA_IMAGE_RE.test(v)) return true;
    let parsed;
    try { parsed = new URL(v, window.location.href); } catch (_) { return false; }
    // Same-origin relative URLs resolve to the page's own scheme.
    return SANITIZE_SAFE_PROTOCOLS.has(parsed.protocol);
  }

  function sanitizeElementAttributes(el, tag) {
    const tagAttrs = SANITIZE_TAG_ATTRS[tag];
    for (const attr of Array.from(el.attributes)) {
      const name = attr.name.toLowerCase();
      const allowed = SANITIZE_GLOBAL_ATTRS.has(name) ||
        (tagAttrs && tagAttrs.has(name)) ||
        (/^data-[a-z0-9_.-]+$/.test(name)) ||
        (/^aria-[a-z]+$/.test(name));
      if (!allowed) { el.removeAttribute(attr.name); continue; }
      if ((name === 'href' || name === 'src' || name === 'cite') && !isSafeUrl(attr.value, name)) {
        el.removeAttribute(attr.name);
        continue;
      }
      if (name === 'style' && /expression\s*\(|url\s*\(|@import|behavior\s*:|-moz-binding/i.test(attr.value)) {
        el.removeAttribute(attr.name);
        continue;
      }
      // DOM clobbering: a document id must never shadow one of the app's own
      // elements (e.g. id="markdownBody"), which the UI looks up by id.
      if (name === 'id') {
        const existing = document.getElementById(attr.value);
        // Allowed only when the existing element is itself earlier rendered
        // document content (strictly inside the reader), never the reader
        // container or any other piece of the app shell.
        const reader = document.getElementById('markdownBody');
        const isPriorContent = existing && reader && existing !== reader && reader.contains(existing);
        if (existing && !isPriorContent) {
          el.removeAttribute(attr.name);
        }
      }
    }
    if (tag === 'input' && (el.getAttribute('type') || '').toLowerCase() !== 'checkbox') {
      return false; // only GFM task-list checkboxes
    }
    if (tag === 'input') el.setAttribute('disabled', '');
    if (tag === 'a' && el.getAttribute('target')) {
      el.setAttribute('rel', 'noopener noreferrer');
    }
    return true;
  }

  function sanitizeNodeTree(root) {
    // Snapshot children first: the loop mutates the tree.
    for (const node of Array.from(root.childNodes)) {
      if (node.nodeType === Node.TEXT_NODE) continue;
      if (node.nodeType !== Node.ELEMENT_NODE) {
        node.remove(); // comments, processing instructions, CDATA
        continue;
      }
      const tag = node.localName;
      if (SANITIZE_DROP_TAGS.has(tag) || node.namespaceURI !== 'http://www.w3.org/1999/xhtml') {
        node.remove();
        continue;
      }
      if (!SANITIZE_ALLOWED_TAGS.has(tag)) {
        // Unknown but harmless wrapper (e.g. <center>-like legacy tags,
        // custom elements): keep its text/children, drop the element itself.
        sanitizeNodeTree(node);
        node.replaceWith(...Array.from(node.childNodes));
        continue;
      }
      if (!sanitizeElementAttributes(node, tag)) {
        node.remove();
        continue;
      }
      sanitizeNodeTree(node);
    }
  }

  /** Parse untrusted HTML inertly and return a sanitized DocumentFragment. */
  function sanitizeRenderedHtml(html) {
    const tpl = document.createElement('template');
    tpl.innerHTML = String(html || '');
    const frag = tpl.content;
    sanitizeNodeTree(frag);
    return frag;
  }

  /** Replace el's content with sanitized HTML (no re-serialization). */
  function setSanitizedHTML(el, html) {
    if (!el) return;
    el.replaceChildren(sanitizeRenderedHtml(html));
  }
  window.__mdwSanitizeRenderedHtml = sanitizeRenderedHtml; // exposed for tests

  /**
   * Footnote definition lines with a line-number anchor in front of each text line,
   * so a search hit inside a footnote (e.g. [^119] of a long juan) has its own
   * `#L<n>` target instead of falling back to the last body line above the
   * footnote list. The anchor goes after any list / quote / heading marker so the
   * block still parses the same, and is left off lines marked would read as an
   * indented code block (4+ spaces after a blank line), where it would show up
   * as literal text.
   * @param {{text:string[], nums:number[]}} fn
   * @param {number} lineOffset
   * @returns {string[]}
   */
  function anchorFootnoteLines(fn, lineOffset) {
    const out = [];
    let prevBlank = false;
    let seenText = false;
    for (let k = 0; k < fn.text.length; k++) {
      const t = fn.text[k];
      if (!t.trim()) { out.push(t); prevBlank = true; continue; }
      const code = seenText && prevBlank && /^(?: {4}|\t)/.test(t);
      prevBlank = false;
      seenText = true;
      if (code || t.trim().startsWith('```')) { out.push(t); continue; }
      const n = lineOffset + fn.nums[k];
      const lead = t.match(/^\s*(?:>\s*)*(?:[-*+]\s+|\d+[.)]\s+|#{1,6}\s+)?/)[0];
      out.push(`${lead}<span id="L${n}" data-line="${n}" class="line-anchor" data-fn="1"></span>${t.slice(lead.length)}`);
    }
    return out;
  }

  function inlineParseMarkdown(body) {
    if (!body) return '';
    body = preprocessObsidianFormatting(body);

    // ── 1. Extract footnote definitions (O(N) single pass) ────────
    const lines = body.split('\n');
    const cleanLines = [];
    // Original (1-based) source line of each cleanLines entry. Footnote definitions
    // are pulled out of the body, so cleanLines' own index drifts from the file's
    // line numbers after the first definition; anchors must use the real ones.
    const cleanNums = [];
    const footnotes = [];
    let currentFootnote = null;

    for (let i = 0; i < lines.length; i++) {
      const line = lines[i];
      const match = line.match(/^\[\^([^\]]+)\]:\s*(.*)$/);
      if (match) {
        const id = match[1];
        const text = match[2];
        currentFootnote = { id, text: [text], nums: [i + 1] };
        footnotes.push(currentFootnote);
      } else if (currentFootnote && (line.startsWith('    ') || line.startsWith('\t'))) {
        currentFootnote.text.push(line);
      currentFootnote.nums.push(i + 1);
      } else if (currentFootnote && line.trim() === '') {
        currentFootnote.text.push(line);
      currentFootnote.nums.push(i + 1);
      } else {
        if (currentFootnote) {
          while (currentFootnote.text.length > 1 && currentFootnote.text[currentFootnote.text.length - 1].trim() === '') {
            currentFootnote.text.pop();
          currentFootnote.nums.pop();
          }
          currentFootnote = null;
        }
        cleanLines.push(line);
      cleanNums.push(i + 1);
      }
    }

    // ── 2. Inject line-number anchors ────────────────────────────
    const annotatedLines = [];
    let inCodeBlock = false;
    let inRawHtmlTable = false;

    for (let i = 0; i < cleanLines.length; i++) {
      const line = cleanLines[i];
      const lineNum = cleanNums[i];
      const trimmed = line.trim();

      // 1. Code blocks: do not inject anchors
      if (trimmed.startsWith('```')) {
        inCodeBlock = !inCodeBlock;
        annotatedLines.push(line);
        continue;
      }
      if (inCodeBlock) {
        annotatedLines.push(line);
        continue;
      }

      // 2. Horizontal rules: leave clean so marked produces <hr>
      if (/^(?:[-*_]\s*){3,}$/.test(trimmed)) {
        annotatedLines.push(line);
        continue;
      }

      // 3. Blockquotes
      const isQuoteLine = /^>/.test(trimmed);
      if (isQuoteLine) {
        const quoteContent = line.replace(/^>\s?/, '');
        annotatedLines.push(`> <span id="L${lineNum}" data-line="${lineNum}" class="line-anchor"></span>${quoteContent}`);
        continue;
      }

      // 4. Heading: insert anchor inside the heading text
      const headingMatch = line.match(/^(#{1,6}\s+)(.*)$/);
      if (headingMatch) {
        annotatedLines.push(`${headingMatch[1]}<span id="L${lineNum}" data-line="${lineNum}" class="line-anchor"></span>${headingMatch[2]}`);
        continue;
      }

      // 5. List item: insert anchor inside the list item text
      const listMatch = line.match(/^(\s*(?:[-*+]|\d+\.)\s+)(.*)$/);
      if (listMatch) {
        annotatedLines.push(`${listMatch[1]}<span id="L${lineNum}" data-line="${lineNum}" class="line-anchor"></span>${listMatch[2]}`);
        continue;
      }

      // 6. GFM Markdown Table rows
      // Delimiter row: e.g. | --- | :---: | ---: | or |---|---|
      if (/^\|(?:\s*:?-+:?\s*\|)+\s*$/.test(trimmed)) {
        annotatedLines.push(line);
        continue;
      }
      // GFM Table row (starts and ends with |)
      if (/^\|(.+)\|$/.test(trimmed)) {
        const tableRowAnnotated = line.replace(/^(\s*\|\s*)(.*)$/, `$1<span id="L${lineNum}" data-line="${lineNum}" class="line-anchor"></span>$2`);
        annotatedLines.push(tableRowAnnotated);
        continue;
      }

      // 7. Raw HTML Tables
      if (/<table\b/i.test(trimmed)) inRawHtmlTable = true;
      if (/<\/table>/i.test(trimmed)) {
        inRawHtmlTable = false;
        annotatedLines.push(line);
        continue;
      }

      if (inRawHtmlTable) {
        // For <td> or <th>, insert anchor inside the cell tag
        if (/<(?:td|th)\b/i.test(line)) {
          const cellAnnotated = line.replace(/(<(?:td|th)\b[^>]*>)/i, `$1<span id="L${lineNum}" data-line="${lineNum}" class="line-anchor"></span>`);
          annotatedLines.push(cellAnnotated);
        } else {
          annotatedLines.push(line);
        }
        continue;
      }

      // 8. Other Raw HTML block tags (<div>, <details>, <section>, etc.)
      if (/^<\/?(?:div|details|summary|section|article|aside|header|footer|figure|figcaption|blockquote|pre|ul|ol|li|hr|p|style|script)\b/i.test(trimmed)) {
        annotatedLines.push(line);
        continue;
      }

      // 9. Regular line / paragraph start
      if (trimmed.length > 0) {
        annotatedLines.push(`<span id="L${lineNum}" data-line="${lineNum}" class="line-anchor"></span>${line}`);
      } else {
        annotatedLines.push(line);
      }
    }

    // ── 3. Parse main markdown body to HTML ─────────────────────
    const annotated = annotatedLines.join('\n');
    setScanGates(annotated); // must gate on the exact string passed to marked.parse
    let html = marked.parse(annotated);
    html = sanitizeDangerousTags(html);

    // ── 4. Convert Obsidian-style [[wikilinks]] on HTML output ────
    if (html.includes('[[')) {
      html = convertWikilinks(html);
    }

    // ── 4.5. Convert Obsidian Callouts ([!NOTE], [!WARNING], etc.) ────
    if (html.includes('[!')) {
      html = convertObsidianCallouts(html);
    }

    // ── 5. Process footnote references ──────────────────────────
    const refCounter = {};
    if (footnotes.length > 0) {
      html = html.replace(/\[\^([^\]]+)\]/g, (match, id) => {
        if (!refCounter[id]) refCounter[id] = 0;
        refCounter[id]++;
        const refId = `fn-ref-${id}-${refCounter[id]}`;
        return `<a href="#fn-def-${id}" id="${refId}" class="footnote-ref" title="註 ${id}">[${id}]</a>`;
      });

      // ── 6. Batch Process Footnotes (Single marked.parse Call) ──
      const FN_DELIM = '\n\n<!--FN_SPLIT_DELIMITER-->\n\n';
      const combinedFnText = footnotes.map(fn => anchorFootnoteLines(fn, 0).join('\n').trim()).join(FN_DELIM);
      setScanGates(combinedFnText); // same gates as the main body parse above
      let combinedFnHtml = marked.parse(combinedFnText).trim();
      combinedFnHtml = sanitizeDangerousTags(combinedFnHtml);
      if (combinedFnHtml.includes('[[')) {
        combinedFnHtml = convertWikilinks(combinedFnHtml);
      }
      if (combinedFnHtml.includes('[!')) {
        combinedFnHtml = convertObsidianCallouts(combinedFnHtml);
      }
      const fnRenderedArray = combinedFnHtml.split(/<!--FN_SPLIT_DELIMITER-->/i);

      let footnotesHtml = '<div class="footnotes"><hr class="footnotes-divider"><ul class="footnotes-list">';

      footnotes.forEach((fn, idx) => {
        const id = fn.id;
        let fnRendered = (fnRenderedArray[idx] || '').trim();

        let backlinksHtml = '';
        const count = refCounter[id] || 0;
        if (count === 1) {
          backlinksHtml = ` <a href="#fn-ref-${id}-1" class="footnote-backlink" title="返回">↩</a>`;
        } else if (count > 1) {
          backlinksHtml = ' ';
          for (let r = 1; r <= count; r++) {
            backlinksHtml += `<a href="#fn-ref-${id}-${r}" class="footnote-backlink" title="返回至第 ${r} 處">↩<sup>${r}</sup></a> `;
          }
        }

        if (fnRendered.includes('</p>')) {
          const lastIdx = fnRendered.lastIndexOf('</p>');
          fnRendered = fnRendered.substring(0, lastIdx) + backlinksHtml + fnRendered.substring(lastIdx);
        } else {
          fnRendered += backlinksHtml;
        }

        footnotesHtml += `<li class="footnote-item" id="fn-def-${id}" data-id="${id}">
            <span class="footnote-label">[${id}]</span>
            <div class="footnote-item-content">${fnRendered}</div>
          </li>`;
      });

      footnotesHtml += '</ul></div>';
      html += footnotesHtml;
    }

    return html;
  }

  // ═══════════════════════════════════════════════════════════
  // §7 OBSIDIAN WIKILINK SUPPORT → 已搬到 wikilinks.js（2026-12）
  // ═══════════════════════════════════════════════════════════
  // 這裡只留轉接：第一次用到才建立，需要的工具從這裡傳進去，呼叫端不用改。
  /** 名稱→路徑索引（樹載入時建一次）與標題文字索引；wikilinks.js 與 app.js 共用。 */
  const wikilinkIndex = new Map();
  const headingTextMap = new Map();
  let _wikilinks = null;
  function wikilinks() {
    if (!_wikilinks) _wikilinks = window.MdwWikilinks.create({ escHtml, headingTextMap, isVirtualMode, jumpToEntry, openFile, safeScrollToElement, showToast, state, wikilinkIndex });
    return _wikilinks;
  }
  function buildWikilinkIndex(...args) { return wikilinks().buildWikilinkIndex(...args); }
  function convertWikilinks(...args) { return wikilinks().convertWikilinks(...args); }
  function handleWikilinkClick(...args) { return wikilinks().handleWikilinkClick(...args); }
  function scrollToHeadingByText(...args) { return wikilinks().scrollToHeadingByText(...args); }


  // ═══════════════════════════════════════════════════════════
  // §8 TABLE OF CONTENTS (TOC & ScrollSpy)
  // ═══════════════════════════════════════════════════════════

  function generateTOC(headings) {
    // 科判系列：側欄以「科判」取代「大綱」（kepan-sidebar.js）
    if (window.MdwKepan && typeof window.MdwKepan.onDocumentRendered === 'function') {
      window.MdwKepan.onDocumentRendered(state.currentFile);
    }
    const tocList = $('tocList');
    headings = headings || $$('h1, h2, h3, h4, h5, h6', $('markdownBody'));

    // Filter valid headings & extract clean text (stripping .line-anchor spans)
    let validItems = [];
    headings.forEach((h, idx) => {
      if (!h.id) h.id = 'heading-' + idx;
      const clone = h.cloneNode(true);
      clone.querySelectorAll('.line-anchor').forEach(el => el.remove());
      const rawText = clone.textContent.trim();
      const text = cleanHeadingText(rawText);
      if (text) {
        validItems.push({ h, text, level: parseInt(h.tagName.charAt(1)) || 1 });
      }
    });

    // 數字科號深過六層的科寫成粗體：補進大綱（numbered-outline.js；其他文章原樣）
    const numbered = window.MdwNumberedOutline.fromDom($('markdownBody'), validItems);
    validItems = numbered.items;
    const lineOf = h => { const a = h.querySelector('.line-anchor'); return a ? parseInt(a.dataset.line || '0', 10) || 0 : 0; };
    // 大綱心智圖（kepan-mindmap.js）用：本篇標題與所在行號
    state._outlineItems = validItems.map(({ h, text, level }) => ({ level, text, line: lineOf(h) }));
    state._outlineItems.full = numbered.full;
    syncTocMindmapBtn();

    if (validItems.length === 0) {
      tocList.innerHTML = '<div class="panel-placeholder"><span class="placeholder-icon">📑</span><span>此文件沒有標題</span></div>';
      return;
    }

    tocList.innerHTML = '';

    let minLevel = 6;
    for (let i = 0; i < validItems.length; i++) {
      if (validItems[i].level < minLevel) {
        minLevel = validItems[i].level;
        if (minLevel === 1) break;
      }
    }
    const fragment = document.createDocumentFragment();
    const rows = [];

    validItems.forEach((itemObj, idx) => {
      const { h, text, level } = itemObj;

      const row = document.createElement('div');
      row.className = 'toc-item-row';
      row.setAttribute('data-level', level);
      row.setAttribute('data-target', h.id);
      if (itemObj.bold) {
        // 粗體科名不是 # 標題，「朗讀本節」認不出哪裡結束：把下一科的行號記在列上（tts-player.js decorateTtsToc）
        const next = validItems.slice(idx + 1).find(x => x.level <= level);
        if (next) row.dataset.stopLine = lineOf(next.h);
      }
      row.setAttribute('data-index', idx);

      // Indent level matching Obsidian (16px per depth)
      const depth = level - minLevel;
      const indent = depth * 16 + 8;
      row.style.paddingLeft = `${indent}px`;

      if (depth > 0) {
        row.classList.add('is-nested');
        row.style.setProperty('--guide-left', `${indent - 10}px`);
      }

      const chevron = document.createElement('span');
      chevron.className = 'toc-item-chevron empty';
      chevron.textContent = '▾';

      const label = document.createElement('span');
      label.className = 'toc-item-label';
      label.textContent = text;
      label.title = text;

      row.appendChild(chevron);
      row.appendChild(label);

      // Dedicated click handler on chevron to prevent mis-clicks triggering page jump
      chevron.addEventListener('click', (e) => {
        e.stopPropagation();
        if (chevron.classList.contains('empty')) return;
        const isCollapsed = row.classList.toggle('collapsed');
        chevron.title = isCollapsed ? '展開' : '摺疊';
        toggleSubtreeVisibility(rows, idx, isCollapsed);
        syncTocCollapseBtnState();
        if (state.refreshScrollSpy) {
          state.refreshScrollSpy(false);
        }
      });

      row.addEventListener('click', () => {
        // 單擊＝閱讀＋展開（2026-12-02，與科判樹一致）：收合中的標題順便展開
        if (row.classList.contains('collapsed')) chevron.click();
        safeScrollToElement(h, $('content'), 'start');
        // Immediate visual active feedback
        rows.forEach(r => r.classList.remove('active'));
        row.classList.add('active');
        if (isMobileBrowser() || window.innerWidth <= 768) {
          closeMobileSidebars();
        }
      });

      fragment.appendChild(row);
      rows.push(row);
    });

    // Determine parent chevrons
    for (let i = 0; i < rows.length; i++) {
      const curLevel = parseInt(rows[i].getAttribute('data-level'));
      const nextRow = rows[i + 1];
      if (nextRow && parseInt(nextRow.getAttribute('data-level')) > curLevel) {
        const chev = rows[i].querySelector('.toc-item-chevron');
        chev.classList.remove('empty');
        chev.title = '摺疊';
      }
    }

    tocList.appendChild(fragment);
    applyStandardTocFilter();
    syncTocCollapseBtnState();
    setupScrollSpy(validItems.map(item => item.h));
    document.dispatchEvent(new CustomEvent('mdw:outline-ready'));
  }

  // ── 大綱心智圖（kepan-mindmap.js）的資料與入口 ──
  // 本篇的標題清單：一般檔取自 generateTOC，大檔取自段落索引（與大綱分頁相同的兩個來源）
  function outlineItems() {
    if (isVirtualMode()) {
      const v = state.virtual;
      if (!v._outlineItems) {
        if (!v._tocNodes) v._tocNodes = buildVirtualTocNodes(v);
        v._outlineItems = v._tocNodes.map(n => ({ level: n.level || 1, text: cleanHeadingText(n.h || ''), line: n.ls || 0 }));
        v._outlineItems.full = !!(v.numbered && v.numbered.full);
      }
      return v._outlineItems;
    }
    return state._outlineItems || [];
  }
  function outlineTitle() {
    const t = document.title || '';
    const i = t.lastIndexOf(' — ');
    return (i > 0 ? t.slice(0, i) : t) || String(state.currentFile || '').split('/').pop().replace(/\.md$/i, '');
  }
  window.mdwOutline = () => {
    const file = state.currentFile;
    if (!file || file.startsWith('dict:')) return null;
    const items = outlineItems();
    return { file, title: outlineTitle(), items, full: !!items.full };   // full：數字科號的科判，末端科預設顯示全部經文
  };
  // 大綱分頁的「心智圖」鈕：至少兩個標題才出現
  function syncTocMindmapBtn() {
    const b = $('tocMindmapBtn');
    if (!b) return;
    const f = state.currentFile;
    b.hidden = !f || f.startsWith('dict:') || outlineItems().filter(x => x.text).length < 2;
  }
  // 捲動定位換到另一個標題：通知心智圖（讀過標記、目前位置）
  let lastOutlineHere = '';
  function notifyOutlineHere(line) {
    const key = `${state.currentFile}|${line}`;
    if (!line || key === lastOutlineHere) return;
    lastOutlineHere = key;
    document.dispatchEvent(new CustomEvent('mdw:outline-here', { detail: { file: state.currentFile, line } }));
  }

  function resetTocFilterUI() {
    state.tocFilter = '';
    const input = $('tocFilterInput');
    if (input && input.value !== '') input.value = '';
    const clearBtn = $('tocFilterClear');
    if (clearBtn) clearBtn.hidden = true;
  }

  function applyStandardTocFilter() {
    const tocList = $('tocList');
    if (!tocList || isVirtualMode()) return;
    const rows = Array.from($$('.toc-item-row', tocList));
    const oldEmpty = $('tocFilterEmpty');
    if (oldEmpty) oldEmpty.remove();
    if (rows.length === 0) return;

    const terms = parseSidebarFilterTerms(state.tocFilter);
    if (terms.length === 0) {
      // 還原依階層收折狀態決定的可見性
      let hideBelowLevel = Infinity;
      for (let i = 0; i < rows.length; i++) {
        const curLevel = parseInt(rows[i].getAttribute('data-level'), 10) || 1;
        if (curLevel > hideBelowLevel) {
          rows[i].classList.add('is-hidden');
        } else {
          rows[i].classList.remove('is-hidden');
          if (rows[i].classList.contains('collapsed')) {
            hideBelowLevel = curLevel;
          } else {
            hideBelowLevel = Infinity;
          }
        }
      }
      return;
    }

    let matchCount = 0;
    const ds = window.mdDisplayScript;
    for (let i = 0; i < rows.length; i++) {
      const labelEl = rows[i].querySelector('.toc-item-label');
      const text = (ds && ds.isActive() && labelEl)
        ? ds.originalTextContent(labelEl)
        : (labelEl ? labelEl.textContent : rows[i].textContent);
      if (matchesSidebarFilter(text || '', terms)) {
        rows[i].classList.remove('is-hidden');
        matchCount++;
      } else {
        rows[i].classList.add('is-hidden');
      }
    }

    if (matchCount === 0) {
      const empty = document.createElement('div');
      empty.id = 'tocFilterEmpty';
      empty.className = 'panel-placeholder';
      empty.innerHTML = `<span class="placeholder-icon">📑</span><span>沒有符合「${escHtml(state.tocFilter.trim())}」的標題</span>`;
      tocList.appendChild(empty);
    }
  }

  function applyTocFilter(rawQuery) {
    const val = rawQuery == null ? '' : String(rawQuery);
    state.tocFilter = val;
    const input = $('tocFilterInput');
    if (input && input.value !== val) input.value = val;
    const clearBtn = $('tocFilterClear');
    if (clearBtn) clearBtn.hidden = !val.trim();

    const tocList = $('tocList');
    if (isVirtualMode() && state.virtual) {
      const v = state.virtual;
      buildVirtualTocItems(v);
      v._tocRenderedStart = -1;
      v._tocRenderedEnd = -1;
      if (tocList) tocList.scrollTop = 0;
      renderTocWindow();
      syncTocCollapseBtnState();
      if (!val.trim()) {
        updateVirtualScrollSpy(estimateLineFromScrollTop());
      }
      return;
    }

    applyStandardTocFilter();
    if (tocList) tocList.scrollTop = 0;
    syncTocCollapseBtnState();
    if (!val.trim() && state.refreshScrollSpy) {
      state.refreshScrollSpy(false);
    }
  }

  function toggleSubtreeVisibility(rows, parentIdx, isCollapsed) {
    const parentLevel = parseInt(rows[parentIdx].getAttribute('data-level'));
    let hideBelowLevel = isCollapsed ? parentLevel : Infinity;

    for (let i = parentIdx + 1; i < rows.length; i++) {
      const curLevel = parseInt(rows[i].getAttribute('data-level'));
      if (curLevel <= parentLevel) break; // Exited the subtree

      if (curLevel > hideBelowLevel) {
        rows[i].classList.add('is-hidden');
      } else {
        rows[i].classList.remove('is-hidden');
        if (rows[i].classList.contains('collapsed')) {
          hideBelowLevel = curLevel;
        } else {
          hideBelowLevel = Infinity;
        }
      }
    }
  }

  function syncTocCollapseBtnState() {
    const btn = $('tocCollapseAllBtn');
    if (!btn) return;
    if (isVirtualMode()) {
      const v = state.virtual;
      const isExpanded = !v || !v._collapsedNodes || v._collapsedNodes.size === 0;
      updateCollapseBtnUI(btn, isExpanded);
    } else {
      const rows = $$('.toc-item-row', $('tocList'));
      const anyCollapsed = Array.from(rows).some(el => el.classList.contains('collapsed'));
      updateCollapseBtnUI(btn, !anyCollapsed);
    }
  }

  function tocCollapseAll() {
    const btn = $('tocCollapseAllBtn');
    if (isVirtualMode()) {
      const v = state.virtual;
      if (!v || !v.entries || v.entries.length === 0) return;
      v._collapsedNodes = v._collapsedNodes || new Set();
      if (v._collapsedNodes.size > 0) {
        // Expand all
        v._collapsedNodes.clear();
      } else {
        // Collapse all parents with children
        if (!v._tocNodes) v._tocNodes = buildVirtualTocNodes(v);
        const nodes = v._tocNodes;
        for (let i = 0; i < nodes.length; i++) {
          const curLevel = nodes[i].level || 1;
          const nextLevel = (i + 1 < nodes.length) ? (nodes[i + 1].level || 1) : 1;
          if (nextLevel > curLevel) {
            v._collapsedNodes.add(i);
          }
        }
      }
      buildVirtualTocItems(v);
      v._tocRenderedStart = -1;
      v._tocRenderedEnd = -1;
      renderTocWindow();
      syncTocCollapseBtnState();
      updateVirtualScrollSpy(estimateLineFromScrollTop());
      return;
    }

    const rows = $$('.toc-item-row', $('tocList'));
    if (rows.length === 0) return;

    const anyCollapsed = Array.from(rows).some(el => el.classList.contains('collapsed'));

    if (anyCollapsed) {
      // Expand all
      rows.forEach(r => {
        r.classList.remove('collapsed');
        r.classList.remove('is-hidden');
        const chev = r.querySelector('.toc-item-chevron');
        if (chev && !chev.classList.contains('empty')) {
          chev.title = '摺疊';
        }
      });
    } else {
      // Collapse all parents while preserving tree hierarchy
      let minLevel = 6;
      rows.forEach(r => {
        const lvl = parseInt(r.getAttribute('data-level'), 10) || 1;
        if (lvl < minLevel) minLevel = lvl;
      });
      rows.forEach((r, i) => {
        const chev = r.querySelector('.toc-item-chevron');
        const hasChildren = chev && !chev.classList.contains('empty');
        if (hasChildren) {
          r.classList.add('collapsed');
          chev.title = '展開';
        }
        const level = parseInt(r.getAttribute('data-level'));
        if (level > minLevel) {
          r.classList.add('is-hidden');
        } else {
          r.classList.remove('is-hidden');
        }
      });
    }
    if (state.tocFilter && state.tocFilter.trim()) {
      applyStandardTocFilter();
    }
    syncTocCollapseBtnState();
    if (state.refreshScrollSpy) {
      state.refreshScrollSpy(false);
    }
  }

  function setupScrollSpy(headings) {
    disconnectScrollSpy();

    const tocList = $('tocList');
    const tocItems = Array.from($$('.toc-item-row', tocList));
    if (tocItems.length === 0) return;

    const content = $('content');
    if (!content) return;

    headings = headings || Array.from($$('h1, h2, h3, h4, h5, h6', $('markdownBody')));
    const validHeadings = headings.filter(h => h && h.isConnected);
    if (validHeadings.length === 0) return;

    const tocMap = new Map();
    tocItems.forEach((item) => {
      const target = item.getAttribute('data-target');
      if (target) tocMap.set(target, item);
    });

    let currentActiveTarget = null;
    let scrollIntoViewTimeout = null;

    function findVisibleRow(row) {
      if (!row || !row.classList.contains('is-hidden')) return row;
      const level = parseInt(row.getAttribute('data-level')) || 1;
      const idx = parseInt(row.getAttribute('data-index')) || 0;
      let targetLevel = level;
      for (let i = idx - 1; i >= 0; i--) {
        const curLevel = parseInt(tocItems[i].getAttribute('data-level')) || 1;
        if (curLevel < targetLevel) {
          targetLevel = curLevel;
          if (!tocItems[i].classList.contains('is-hidden')) {
            return tocItems[i];
          }
        }
      }
      return row;
    }

    function updateActiveHeading(forceScroll = false) {
      if (isVirtualMode()) return;
      if (!headings || validHeadings.length === 0) return;

      const contentRect = content.getBoundingClientRect();
      const contentScrollTop = content.scrollTop;
      const isAtBottom = contentScrollTop + content.clientHeight >= content.scrollHeight - 20;

      let activeH = null;

      if (isAtBottom) {
        // At bottom of page, activate last heading
        activeH = validHeadings[validHeadings.length - 1];
      } else {
        // Find the last heading whose top edge is <= reading offset line (70px below content top)
        const readingLine = 70;
        for (let i = 0; i < validHeadings.length; i++) {
          const h = validHeadings[i];
          const rect = h.getBoundingClientRect();
          const topRel = rect.top - contentRect.top;
          if (topRel <= readingLine) {
            activeH = h;
          } else {
            break;
          }
        }
        // If before the first heading, but near top of document (scrollTop < 120), activate first heading
        if (!activeH && contentScrollTop < 120 && validHeadings.length > 0) {
          activeH = validHeadings[0];
        }
      }

      const activeTargetId = activeH ? activeH.id : null;
      if (!activeTargetId) return;
      const activeAnchor = activeH.querySelector('.line-anchor');
      if (activeAnchor) notifyOutlineHere(parseInt(activeAnchor.dataset.line || '0', 10));

      const targetRow = tocMap.get(activeTargetId);
      if (!targetRow) return;

      const visibleRow = findVisibleRow(targetRow);

      if (currentActiveTarget !== activeTargetId || forceScroll) {
        currentActiveTarget = activeTargetId;

        // Remove active from all rows
        tocItems.forEach(r => r.classList.remove('active'));

        if (visibleRow) {
          visibleRow.classList.add('active');

          if (isTocPanelVisible()) {
            if (scrollIntoViewTimeout) clearTimeout(scrollIntoViewTimeout);
            scrollIntoViewTimeout = setTimeout(() => {
              visibleRow.scrollIntoView({ block: 'nearest', behavior: 'auto' });
            }, forceScroll ? 10 : 50);
          }
        }
      } else if (visibleRow && !visibleRow.classList.contains('active')) {
        tocItems.forEach(r => r.classList.remove('active'));
        visibleRow.classList.add('active');
      }
    }

    let rafPending = false;
    const scrollHandler = () => {
      if (rafPending) return;
      rafPending = true;
      state.scrollSpyRaf = requestAnimationFrame(() => {
        rafPending = false;
        state.scrollSpyRaf = null;
        updateActiveHeading(false);
      });
    };

    content.addEventListener('scroll', scrollHandler, { passive: true });
    window.addEventListener('resize', scrollHandler, { passive: true });
    state.scrollSpyHandler = scrollHandler;
    state.scrollSpyResizeHandler = scrollHandler;
    state.refreshScrollSpy = (forceScroll) => updateActiveHeading(forceScroll);

    // Initial check on load
    updateActiveHeading(false);
  }

  // ═══════════════════════════════════════════════════════════
  // §9 GLOBAL SEARCH (Bigram Full-Text & Filename Search)
  // ═══════════════════════════════════════════════════════════

  /**
   * 切換全文搜尋比對模式（寬鬆／精確）。搜尋面板的 ≈／= 按鈕與偏好設定的
   * 「寬鬆比對」開關都經由這裡，兩邊保持同步。
   * @param {'loose'|'strict'} mode
   * @param {{rerun?: boolean}} [opts] - rerun 預設 true：有上次搜尋時以新模式重搜
   */
  function setSearchMode(mode, opts = {}) {
    if (mode !== 'loose' && mode !== 'strict') return;
    const changed = state.searchMode !== mode;
    state.searchMode = mode;
    storage.set(STORAGE_KEYS.SEARCH_MODE, mode);
    updateSearchModeUI();
    if (!changed || opts.rerun === false || !state.lastSearchData) return;
    const inputVal = $('globalSearchInput') ? $('globalSearchInput').value.trim() : '';
    const q = inputVal || state.lastSearchData.query || '';
    if (q) performGlobalSearch(q);
  }

  function updateSearchModeUI() {
    const isLoose = state.searchMode === 'loose';
    const looseChk = $('settingLooseSearchCheck');
    if (looseChk) looseChk.checked = isLoose;
    const searchModeBtn = $('searchModeBtn');
    if (!searchModeBtn) return;
    searchModeBtn.classList.toggle('active', isLoose);
    searchModeBtn.setAttribute('aria-pressed', isLoose ? 'true' : 'false');
    searchModeBtn.setAttribute('title', isLoose
      ? '寬鬆比對：已忽略標點、空白與換行（點擊切換為精確模式）'
      : '精確比對：完全符合原始文字（點擊切換為寬鬆模式）');
    searchModeBtn.setAttribute('aria-label', isLoose ? '寬鬆搜尋模式（忽略標點、空白與換行）' : '精確搜尋模式（字面完全比對）');
    searchModeBtn.innerHTML = isLoose
      ? `<svg width="13" height="13" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M2.5 6c1.8-2 3.8-2 5.5 0s3.8 2 5.5 0"/><path d="M2.5 10c1.8-2 3.8-2 5.5 0s3.8 2 5.5 0"/></svg>`
      : `<svg width="13" height="13" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M3.5 6h9"/><path d="M3.5 10h9"/></svg>`;
  }

  let searchAbortController = null;

  /**
   * 打開側邊欄的「全文搜尋」分頁、帶入關鍵字並執行搜尋。
   *
   * 抽成函式是因為這個流程有三個入口：網址列的 ?search=、右鍵選單的
   * 「全文庫搜尋」，以及瀏覽器上一頁／下一頁。原本只有右鍵選單那條路徑
   * 手寫了這一整段（展開側邊欄 → 切分頁 → 填入 → 搜尋），重複實作必然
   * 走鐘，故集中於此。
   *
   * @param {string} query 要搜尋的關鍵字
   */
  /**
   * @param {string} query
   */
  function activateSearchPanel(query) {
    const q = (query || '').trim();
    if (!q) return;

    // 桌機展開側欄（結果頁開著時側欄是結果目錄）；手機不開抽屜，結果直接在主畫面，辭典側欄也收起
    const narrow = isMobileBrowser() || window.innerWidth <= 768;
    const sidebar = $('sidebar');
    if (!narrow && sidebar && sidebar.classList.contains('collapsed')) {
      sidebar.classList.remove('collapsed');
      state.sidebarCollapsed = false;
    }
    if (narrow && state.dictSidebarOpen) toggleDictSidebar(false);
    updateSidebarBackdrop();

    // 切到搜尋分頁
    $$('.sidebar-tab').forEach((t) => t.classList.remove('active'));
    const searchTab = document.querySelector('.sidebar-tab[data-tab="search"]');
    if (searchTab) searchTab.classList.add('active');

    $$('.sidebar-panel').forEach((p) => p.classList.remove('active'));
    const searchPanel = document.querySelector('.sidebar-panel[data-panel="search"]');
    if (searchPanel) searchPanel.classList.add('active');
    state.sidebarTab = 'search';

    // 填入原文並執行；簡繁字組比對由伺服器處理，輸入框內容保持不變。
    const searchInput = $('globalSearchInput');
    if (searchInput) searchInput.value = q;
    const sel = $('searchFolderSelect');
    if (sel && sel.value === '__CURRENT_FILE__') { sel.value = ''; syncSearchThisPageBtn(); }

    // 上一頁回到同一個搜尋：直接回結果頁（捲動位置、展開都保留），不重新搜尋
    if (srp.data && srp.data.query === q && (!sel || sel.value === srp.folder)) {
      openSearchView(srp.data, { restore: true });
      return;
    }
    // 同步網址，讓右鍵搜尋的結果也能直接分享或加書籤；已是同一組參數時
    // 不重複推入歷史，避免返回鍵要按兩次才離開。
    // 注意：window.location.search 不含 pathname，故比對時不可混入 "/"。
    const desired = `?search=${encodeURIComponent(q)}`;
    if (safeDecodeURIComponent(window.location.search) !== safeDecodeURIComponent(desired)) {
      history.pushState(null, '', window.location.pathname + desired);
    }
    performGlobalSearch(q, { page: true });
  }

  /**
   * 全文搜尋。opts.page＝true：結果在主閱讀區的結果頁顯示（側欄改成結果目錄）；
   * 沒指定時，結果頁開著就沿用結果頁（換範圍、換比對方式會重搜）。「只搜本頁」永遠只在側欄。
   */
  async function performGlobalSearch(query, opts = {}) {
    if (!query || query.trim().length === 0) {
      if (searchAbortController) {
        searchAbortController.abort();
        searchAbortController = null;
      }
      state.lastSearchData = null;
      $('searchResults').innerHTML = searchStartHtml();
      return;
    }

    let folder = $('searchFolderSelect') ? $('searchFolderSelect').value : '';

    if (folder === '__CURRENT_FILE__') {
      if (!state.currentFile) {
        if (searchAbortController) {
          searchAbortController.abort();
          searchAbortController = null;
        }
        state.lastSearchData = null;
        $('searchResults').innerHTML = '<div class="panel-placeholder"><span class="placeholder-icon">📄</span><span>目前尚未開啟任何經文檔案</span></div>';
        return;
      }
      folder = state.currentFile;
    }
    const scopeVal = $('searchFolderSelect') ? $('searchFolderSelect').value : '';
    const toPage = scopeVal !== '__CURRENT_FILE__' && (opts.page === true || (opts.page !== false && srp.visible));
    if (toPage) srpShowLoading(query);

    if (searchAbortController) searchAbortController.abort();
    searchAbortController = new AbortController();

    $('searchResults').innerHTML = '<div class="search-loading" role="status"><div class="spinner"></div><span>搜尋中…</span></div>';
    // 網路慢：超過 SLOW_NETWORK_MS 還沒回來，改說「網路較慢」並可重試，不讓轉圈一直空轉
    const slowCtrl = searchAbortController;
    const slowTimer = setTimeout(() => {
      if (searchAbortController !== slowCtrl) return;
      const box = $('searchResults');
      const ld = box && box.querySelector('.search-loading');
      if (ld) ld.innerHTML = '<div class="spinner"></div><span>網路較慢，還在搜尋…</span><button type="button" class="state-card-btn" data-state-act="retry-search">重新搜尋</button>';
    }, SLOW_NETWORK_MS);

    try {
      const res = await fetch(`/api/search?q=${encodeURIComponent(query)}&folder=${encodeURIComponent(folder)}&variants=${variantsParam()}&mode=${state.searchMode}`, {
        signal: searchAbortController.signal,
      });
      if (!res.ok) throw await httpError(res, '搜尋失敗');
      const data = await res.json();
      clearTimeout(slowTimer);
      rememberSearchQuery(query);
      if (toPage) openSearchView(data, { folder: scopeVal });
      else renderSearchResults(data);
    } catch (err) {
      clearTimeout(slowTimer);
      if (err.name === 'AbortError') return;
      if (toPage && srp.visible) srpShowError(err, query);
      $('searchResults').innerHTML = loadErrorHtml(err, { what: '搜尋', retryAct: 'retry-search', retryArg: query, compact: true });
      if (classifyLoadError(err) !== 'offline') showToast('搜尋失敗：' + err.message, 'error');
    }
  }

  // ── 搜尋的空狀態與查無結果（10 種畫面狀態：1 空狀態、6 查無結果） ──
  const SEARCH_RECENT_KEY = 'mdWebview-search-recent';

  /** 記下最近搜尋過、有結果的字（只存在這台裝置，最多 8 筆）。 */
  function rememberSearchQuery(q) {
    q = String(q || '').trim();
    if (!q || q.length > 40) return;
    const list = (storage.getJson(SEARCH_RECENT_KEY) || []).filter(x => typeof x === 'string' && x !== q);
    list.unshift(q);
    storage.setJson(SEARCH_RECENT_KEY, list.slice(0, 8));
  }

  /** 還沒輸入時：說能搜什麼，並列出最近搜尋過的字（點了直接再搜）。 */
  function searchStartHtml() {
    const recent = (storage.getJson(SEARCH_RECENT_KEY) || []).filter(x => typeof x === 'string').slice(0, 8);
    let html = '<div class="panel-placeholder search-start"><span class="placeholder-icon">🔍</span>'
      + '<span>輸入經名或經文裡的字句，搜尋整個經藏</span>'
      + '<span class="search-start-tip">預設會忽略標點與空白，打幾個關鍵字即可</span></div>';
    if (recent.length) {
      html += '<div class="search-suggest" role="group" aria-label="最近搜尋"><div class="search-suggest-head">最近搜尋</div><div class="search-suggest-chips">'
        + recent.map(q => `<button type="button" class="search-chip" data-state-act="search-term" data-state-arg="${escHtml(q)}">${escHtml(q)}</button>`).join('')
        + '</div></div>';
    }
    return html;
  }

  /** 查無結果：說可能的原因，並給可以直接按的下一步（不留死路）。 */
  function searchNoResultsHtml(data) {
    const q = String((data && data.query) || ($('globalSearchInput') ? $('globalSearchInput').value : '') || '').trim();
    const folder = $('searchFolderSelect') ? $('searchFolderSelect').value : '';
    const acts = [];
    if (state.searchMode === 'strict') acts.push({ act: 'search-loose', label: '改用寬鬆比對（忽略標點、空白）', primary: true });
    if (folder && folder !== '__FILENAME_ONLY__') acts.push({ act: 'search-all-folders', arg: q, label: '改搜所有資料夾', primary: !acts.length });
    if (folder === '__FILENAME_ONLY__') acts.push({ act: 'search-all-folders', arg: q, label: '改搜經文內容', primary: !acts.length });
    else if (q) acts.push({ act: 'find-name', arg: q, label: '只比對經名' });
    if (state.dictionaryEnabled && q && q.length <= 12) acts.push({ act: 'search-dict', arg: q, label: `在辭典查「${q.length > 8 ? q.slice(0, 8) + '…' : q}」` });
    // 打了好幾個字：多半是其中某幾個字不同版本寫法不一樣，建議搜短一點
    const terms = q.split(/\s+/).filter(Boolean);
    const shorter = terms.length > 1 ? terms.slice(0, 3) : (q.length >= 5 ? [q.slice(0, Math.ceil(q.length / 2)), q.slice(Math.floor(q.length / 2))] : []);
    let html = stateCardHtml({
      icon: '🔍', title: `沒有找到「${q.length > 16 ? q.slice(0, 16) + '…' : q}」`, role: 'status', compact: true,
      body: '可能是用字不同（例如異體字、譯名不同），或範圍太小。可以試試：',
      actions: acts,
    });
    if (shorter.length) {
      html += '<div class="search-suggest" role="group" aria-label="搜短一點"><div class="search-suggest-head">搜短一點</div><div class="search-suggest-chips">'
        + shorter.map(t => `<button type="button" class="search-chip" data-state-act="search-term" data-state-arg="${escHtml(t)}">${escHtml(t)}</button>`).join('')
        + '</div></div>';
    }
    return html;
  }

  function renderSearchResults(data) {
    const container = $('searchResults');
    state.lastSearchData = data;
    state.searchRenderLimit = SEARCH_RENDER_BATCH;
    if (srp.visible && srp.data === data) { srpResort(); return; }

    if (data.mode === 'loose' && Array.isArray(data.terms) && data.terms.length === 0) {
      container.innerHTML = '<div class="panel-placeholder"><span class="placeholder-icon">🔍</span><span>查詢只包含標點符號</span></div>';
      return;
    }

    if (!searchViewMod().searchHasAny(data)) { // 經文與經名都沒有找到
      container.innerHTML = myNotesSearchHtml(data.query || ($('globalSearchInput') ? $('globalSearchInput').value : ''))
        + searchNoResultsHtml(data);
      a11yAnnounce('沒有找到結果');
      return;
    }

    renderSearchResultsPortion(container, data);
  }

  function renderSearchResultsPortion(container, data) {
    const limit = state.searchRenderLimit || SEARCH_RENDER_BATCH;
    // Preserve scroll position across "顯示更多" (innerHTML resets scrollTop; the
    // items above the viewport are identical, so restoring keeps the user in place).
    const prevScrollTop = container.scrollTop;
    const inThisPage = $('searchFolderSelect') && $('searchFolderSelect').value === '__CURRENT_FILE__';
    const hasMore = data.nextStart !== null && data.nextStart !== undefined;
    const capTxt = hasMore ? '，還有更多' : (data.capped ? '（已達上限）' : '');
    const nameN = Number(data.nameHitsTotal) || 0; // 經名相符幾部（另計，不算進結果數）
    const parts = [`<div class="search-status"><span class="search-status-t">${inThisPage ? '本頁' : ''}找到 ${data.total}${hasMore ? '+' : ''} 個結果${capTxt}${nameN ? `、經名相符 ${nameN} 部` : ''}</span></div>`];
    if (!inThisPage) parts.push(`<button type="button" class="search-open-page" data-srp-open>${SRP_ICON.expand}<span>在主畫面看全部結果</span></button>`);
    parts.push(myNotesSearchHtml(data.query || ($('globalSearchInput') ? $('globalSearchInput').value : '')));
    parts.push(searchViewMod().nameHitsSidebarHtml(data)); // 經名相符（search-view.js）
    // 第一次畫出結果時念出筆數（「顯示更多」不重念）
    if (data !== state._a11yAnnouncedSearch) {
      state._a11yAnnouncedSearch = data;
      a11yAnnounce(`找到 ${data.total} 個結果${hasMore ? '，還有更多' : (data.capped ? '，已達上限' : '')}，按向下鍵進入結果`);
    }
    parts.push('<div class="search-result-tree">');

    // Group by file
    const groups = {};
    data.results.forEach((r) => {
      if (!groups[r.file]) groups[r.file] = { fileName: r.fileName, items: [] };
      groups[r.file].items.push(r);
    });

    // Apply sort
    let sortedGroups = Object.entries(groups);
    switch (state.searchSort) {
      case 'file-asc':
        sortedGroups.sort(([, a], [, b]) => a.fileName.localeCompare(b.fileName, 'zh-TW', { numeric: true }));
        break;
      case 'file-desc':
        sortedGroups.sort(([, a], [, b]) => b.fileName.localeCompare(a.fileName, 'zh-TW', { numeric: true }));
        break;
      case 'count-desc':
        sortedGroups.sort(([, a], [, b]) => b.items.length - a.items.length);
        break;
      case 'relevance':
      default:
        // Keep original order (server already sorted by relevance)
        break;
    }

    const rawQuery = data.query || '';
    const isLoose = data.mode === 'loose';
    const terms = (isLoose && Array.isArray(data.terms) && data.terms.length > 0)
      ? data.terms
      : rawQuery.trim().split(/\s+/).filter(Boolean);
    // Match against the RAW snippet (highlightSearchTerm escapes afterwards);
    // matching escaped HTML let terms like "amp" split "&amp;" apart.
    const variants = !!data.variants;
    const escapedTerms = terms.filter(Boolean).map(t => termRegexSource(t, variants));
    const precompiledRegex = (!isLoose && escapedTerms.length > 0) ? new RegExp(`(${escapedTerms.join('|')})`, 'gi') : null;

    let rendered = 0;
    outer:
    for (const [file, group] of sortedGroups) {
      if (rendered >= limit) break;
      parts.push(`<div class="search-result-group">`);
      parts.push(`<div class="search-result-file" data-file-group="${escHtml(file)}">`);
      parts.push(`<span class="search-result-file-chevron expanded">›</span>`);
      parts.push(`<span class="search-result-file-icon">📄</span>${escHtml(group.fileName)}`);
      parts.push(`<span class="search-result-count">${group.items.length}</span></div>`);
      parts.push(`<div class="search-result-group-body">`);
      for (const item of group.items) {
        if (rendered >= limit) {
          parts.push(`</div></div>`);
          break outer;
        }
        const snippet = isLoose
          ? highlightLooseSnippet(item.snippet, terms, variants)
          : highlightSearchTerm(item.snippet, precompiledRegex);
        const headwordTag = item.headword
          ? `<span class="search-result-headword">${escHtml(item.headword)}</span>`
          : '';
        const entryAttr = (item.entryIndex !== undefined && item.entryIndex !== null && item.entryIndex >= 0)
          ? ` data-entry="${escHtml(item.entryIndex)}"` : '';
        parts.push(`
          <div class="search-result-item" data-file="${escHtml(item.file)}" data-line="${escHtml(item.line)}"${entryAttr}>
            <span class="search-result-line">第 ${item.line} 行</span>
            ${headwordTag}
            <span class="search-result-snippet">${snippet}</span>
          </div>`);
        rendered++;
      }
      parts.push(`</div></div>`);
    }

    parts.push('</div>'); // .search-result-tree
    const remaining = data.results.length - rendered;
    if (remaining > 0) {
      parts.push(`<button class="search-load-more" data-action="load-more">顯示更多（還有 ${remaining} 筆）</button>`);
    }

    container.innerHTML = parts.join('');
    // 排序、全部收合只在側欄列出結果時才有用：放進「找到 N 個結果」這一列的右邊
    const tools = searchListToolsEl();
    const st = container.querySelector('.search-status');
    if (tools && st) { tools.hidden = false; st.classList.add('has-tools'); st.appendChild(tools); }
    if (prevScrollTop > 0) container.scrollTop = prevScrollTop;
  }

  /** 側欄結果清單的排序／全部收合（index.html #searchListTools；每次畫清單時搬進狀態列，節點與事件不重建）。 */
  var _searchListTools = null; // var：初始化時就可能用到，不受 let 暫時死區影響
  function searchListToolsEl() {
    if (!_searchListTools) _searchListTools = document.getElementById('searchListTools');
    return _searchListTools;
  }
  /** #searchListTools 裡的元件：側欄換成別的內容時整列會暫時離開文件，用 $() 找不到，從保留的節點找。 */
  function searchListPart(id) {
    const tools = searchListToolsEl();
    return (tools && tools.querySelector('#' + id)) || document.getElementById(id);
  }

  function searchCollapseAll() {
    const btn = searchListPart('searchCollapseAllBtn');
    const bodies = $$('.search-result-group-body', $('searchResults'));
    const anyExpanded = Array.from(bodies).some(el => !el.classList.contains('collapsed'));

    if (anyExpanded) {
      // Collapse all
      bodies.forEach(el => el.classList.add('collapsed'));
      $$('.search-result-file-chevron', $('searchResults')).forEach(el => el.classList.add('collapsed'));
      updateCollapseBtnUI(btn, false);
    } else {
      // Expand all
      bodies.forEach(el => el.classList.remove('collapsed'));
      $$('.search-result-file-chevron', $('searchResults')).forEach(el => el.classList.remove('collapsed'));
      updateCollapseBtnUI(btn, true);
    }
  }

  // ═══════════════════════════════════════════════════════════
  // §8b 全文搜尋結果頁（主閱讀區） → 已搬到 search-view.js（2026-12）
  // ═══════════════════════════════════════════════════════════
  // 這裡只留轉接：第一次用到才建立，需要的工具從這裡傳進去，呼叫端不用改。
  // SRP_ICON 與 srp（結果頁狀態）側欄搜尋也會用，留在這裡宣告、傳進去。
  let _searchViewMod = null;
  function searchViewMod() {
    if (!_searchViewMod) _searchViewMod = window.MdwSearchView.create({ $, $$, LOOSE_TRANSPARENT_RE, SEARCH_RENDER_BATCH, SRP_ICON, a11yAnnounce, classifyLoadError, closeMobileSidebars, escHtml, fileShareQuery, fillSearchDict, folderDisplayName, goHome, httpError, isNarrowView, loadErrorHtml, myNotesSearchHtml, openFile, performGlobalSearch, renderSearchResultsPortion, occurrenceInLine, safeDecodeURIComponent, scrollToLine, scrollToLineVirtual, searchListPart, searchNoResultsHtml, setJumpOccurrence, setSearchMode, showToast, smoothBehavior, srp, state, storage, syncSearchThisPageBtn, termRegexSource });
    return _searchViewMod;
  }
  // 結果頁的「辭典詞條」（search-dict.js）
  let _searchDictMod = null;
  function fillSearchDict(...args) {
    if (!_searchDictMod) _searchDictMod = window.MdwSearchDict.create({ $, state, storage, caret: SRP_ICON.caret, setDictView, toggleDictSidebar, syncDictSearchClear, runDictSearch, openDictResultItem, dictPrefs: () => { loadDictFileOrder(); return { selected: loadDictFileSelect(), order: state.dictFileOrder }; } });
    return _searchDictMod.fill(...args);
  }
  function setSearchSort(...args) { return searchViewMod().setSearchSort(...args); }
  function srpPushUrl(...args) { return searchViewMod().srpPushUrl(...args); }
  function openSearchView(...args) { return searchViewMod().openSearchView(...args); }
  function closeSearchView(...args) { return searchViewMod().closeSearchView(...args); }
  function srpShowLoading(...args) { return searchViewMod().srpShowLoading(...args); }
  function srpShowError(...args) { return searchViewMod().srpShowError(...args); }
  function srpHideNav(...args) { return searchViewMod().srpHideNav(...args); }
  function setupSearchView(...args) { return searchViewMod().setupSearchView(...args); }
  function srpResort(...args) { return searchViewMod().srpResort(...args); }
  function highlightSearchTerm(...args) { return searchViewMod().highlightSearchTerm(...args); }
  function highlightLooseSnippet(...args) { return searchViewMod().highlightLooseSnippet(...args); }

  const SRP_ICON = {
    expand: '<svg viewBox="0 0 24 24" width="15" height="15" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true" focusable="false"><path d="M15 3h6v6M9 21H3v-6M21 3l-7 7M3 21l7-7"/></svg>',
    up: '<svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true" focusable="false"><path d="M6 15l6-6 6 6"/></svg>',
    down: '<svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true" focusable="false"><path d="M6 9l6 6 6-6"/></svg>',
    close: '<svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" aria-hidden="true" focusable="false"><path d="M6 6l12 12M18 6L6 18"/></svg>',
    search: '<svg viewBox="0 0 16 16" width="16" height="16" fill="currentColor" aria-hidden="true" focusable="false"><path fill-rule="evenodd" d="M11.5 7a4.5 4.5 0 11-9 0 4.5 4.5 0 019 0zm-.82 4.74a6 6 0 111.06-1.06l3.04 3.04a.75.75 0 11-1.06 1.06l-3.04-3.04z"/></svg>',
    sliders: '<svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" aria-hidden="true" focusable="false"><path d="M4 6h10M18 6h2M4 12h4M12 12h8M4 18h12M20 18h0"/><circle cx="16" cy="6" r="2"/><circle cx="10" cy="12" r="2"/><circle cx="18" cy="18" r="2"/></svg>',
    foldAll: '<svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true" focusable="false"><path d="M7 4l5 5 5-5M7 20l5-5 5 5"/></svg>',
    caret: '<svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true" focusable="false"><path d="M6 9l6 6 6-6"/></svg>',
  };
  const srp = {
    visible: false, data: null, folder: '', groups: [], rendered: 0, expanded: new Set(),
    collapseAll: false, toggled: new Set(), cur: -1, stuckIo: null, barRo: null, sheetOpen: false, sheetReturn: null,
    scrollTop: 0, io: null, spy: null, returnTo: null, nav: null, navOpening: false,
  };
  // ═══════════════════════════════════════════════════════════
  // §10 DICTIONARY LOOKUP PANEL (Right Hidden Sidebar)
  // ═══════════════════════════════════════════════════════════

  function syncDictToggleVisibility() {
    const btn = $('dictToggleBtn');
    if (btn) btn.style.display = state.dictionaryEnabled ? 'flex' : 'none';
    if (!state.dictionaryEnabled) toggleDictSidebar(false);
  }

  function updateSidebarBackdrop() {
    const backdrop = $('sidebarBackdrop');
    if (!backdrop) return;
    const isNarrow = isMobileBrowser() || window.innerWidth <= 768;
    const leftOpen = !$('sidebar')?.classList.contains('collapsed');
    // 手機上辭典是底部抽屜，上半部的經文仍要能看、能選字，所以不蓋遮罩。
    if (isNarrow && leftOpen) {
      backdrop.classList.add('active');
    } else {
      backdrop.classList.remove('active');
    }
  }

  function isNarrowView() {
    return isMobileBrowser() || window.innerWidth <= 768;
  }

  /** 平板直放（769–1023 寬、高大於寬）：側欄預設收起 */
  const TABLET_SIDEBAR_KEY = 'mdWebview-tablet-sidebar';
  function isTabletPortrait() {
    const w = window.innerWidth;
    return w > 768 && w < 1024 && window.innerHeight > w;
  }

  /** 打開側欄（手機為抽屜）並切到指定分頁：files／search／toc… */
  function openSidebarTab(name) {
    if (splitMod().isPane) { window.parent.mdwSplit.openSide(name); return; } // 對讀時只有主頁有側欄
    if (splitMod().isOn() && name === 'kepan' && $('sidebarTab-kepan').hidden) name = 'toc'; // 分身：科判借用大綱那一格
    else if (splitMod().isOn() && name === 'toc' && $('sidebarTab-toc').hidden) name = 'kepan';
    const sidebar = $('sidebar');
    if (sidebar && sidebar.classList.contains('collapsed')) {
      sidebar.classList.remove('collapsed');
      state.sidebarCollapsed = false;
    }
    if (isNarrowView() && state.dictSidebarOpen) toggleDictSidebar(false);
    updateSidebarBackdrop();
    const tab = $('sidebarTab-' + name);
    if (tab) tab.click();
  }

  function closeMobileSidebars() {
    const isNarrow = isMobileBrowser() || window.innerWidth <= 768;
    if (!isNarrow) return;
    const sidebar = $('sidebar');
    if (sidebar && !sidebar.classList.contains('collapsed')) {
      sidebar.classList.add('collapsed');
      state.sidebarCollapsed = true;
    }
    if (state.dictSidebarOpen) {
      toggleDictSidebar(false);
    }
    updateSidebarBackdrop();
  }

  // 辭典面板的線條圖示（與使用者選單同一套，取代 📖 ⚠️ 🔍 ⏳ emoji）
  const DICT_ICONS = {
    book: '<svg width="28" height="28" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"><path d="M4 5.5A1.5 1.5 0 0 1 5.5 4H11v15H5.5A1.5 1.5 0 0 0 4 20.5z"/><path d="M20 5.5A1.5 1.5 0 0 0 18.5 4H13v15h5.5a1.5 1.5 0 0 1 1.5 1.5z"/></svg>',
    search: '<svg width="28" height="28" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"><circle cx="11" cy="11" r="6.5"/><path d="M16 16l4 4"/></svg>',
    warn: '<svg width="28" height="28" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"><path d="M12 4l9 16H3z"/><path d="M12 10v4.5"/><path d="M12 17.5v.01"/></svg>',
  };
  /** 空狀態／錯誤提示：圖示＋一行字（text 已是安全的 HTML） */
  /** 辭典查無結果：建議換比對方式（詞條→模糊→全文），或到經藏全文搜尋。 */
  function dictNoResultsHtml(q) {
    const mode = state.dictMode;
    const qq = String(q || '').trim();
    const short = qq.length > 8 ? qq.slice(0, 8) + '…' : qq;
    const acts = [];
    if (mode === 'prefix') acts.push({ act: 'dict-mode', arg: 'fuzzy', label: '改用模糊比對', primary: true });
    if (mode !== 'fulltext') acts.push({ act: 'dict-mode', arg: 'fulltext', label: '搜釋義全文', primary: !acts.length });
    if (mode === 'fulltext') acts.push({ act: 'dict-mode', arg: 'fuzzy', label: '改用模糊比對詞條', primary: true });
    if (qq) acts.push({ act: 'search-term-open', arg: qq, label: '在經藏中搜尋' });
    const tip = mode === 'prefix' ? '「詞條」只比對開頭相同的詞條。' : mode === 'fuzzy' ? '模糊比對也沒有相近的詞條。' : '釋義內文也沒有這幾個字。';
    return `<div class="dict-placeholder dict-noresult" role="status"><span class="dict-ph-ic" aria-hidden="true">${DICT_ICONS.search}</span>`
      + `<span>沒有找到「${escHtml(short)}」</span><span class="dict-noresult-tip">${tip}可以試試：</span>`
      + `<span class="state-card-actions">${acts.map(a => `<button type="button" class="state-card-btn${a.primary ? ' primary' : ''}" data-state-act="${a.act}" data-state-arg="${escHtml(a.arg)}">${escHtml(a.label)}</button>`).join('')}</span></div>`;
  }

  function dictPlaceholder(kind, text) {
    return `<div class="dict-placeholder"${kind === 'warn' ? ' role="alert"' : ''}><span class="dict-ph-ic" aria-hidden="true">${DICT_ICONS[kind] || ''}</span><span>${text}</span></div>`;
  }
  // 釋義載入中：骨架（延遲 120ms 才淡入，快的請求不會閃一下）；文字留給讀屏
  const DICT_ENTRY_SKELETON = '<div class="dict-skeleton" role="status"><span class="dict-sr">載入中…</span><i></i><i></i><i></i><i></i></div>';

  function toggleDictSidebar(force) {
    const sidebar = $('dictSidebar');
    if (!sidebar) return;
    const isNarrow = isMobileBrowser() || window.innerWidth <= 768;
    const shouldOpen = typeof force === 'boolean' ? force : !state.dictSidebarOpen;
    // 關閉時焦點若在面板裡，關掉後送回辭典按鈕（不然焦點留在收起的面板裡）
    const hadFocus = !shouldOpen && sidebar.contains(document.activeElement);
    state.dictSidebarOpen = shouldOpen;
    sidebar.classList.toggle('collapsed', !shouldOpen);
    if (shouldOpen && notesPanel.open) toggleNotesPanel(false);
    if (shouldOpen) {
      // Mutual exclusion on mobile: collapse left sidebar
      if (isNarrow) {
        const leftSidebar = $('sidebar');
        if (leftSidebar && !leftSidebar.classList.contains('collapsed')) {
          leftSidebar.classList.add('collapsed');
          state.sidebarCollapsed = true;
        }
      }
      sidebar.style.width = (!isNarrow && state.dictSidebarWidth) ? state.dictSidebarWidth + 'px' : '';
      // 中等寬度（如 iPad 直放）左右兩欄同開時閱讀區會被擠得太窄：收起左側欄
      if (!isNarrow) {
        const leftSidebar = $('sidebar');
        const panelW = state.dictSidebarWidth || 380;
        if (leftSidebar && !leftSidebar.classList.contains('collapsed') &&
            window.innerWidth - leftSidebar.getBoundingClientRect().width - panelW < 520) {
          leftSidebar.classList.add('collapsed');
          state.sidebarCollapsed = true;
        }
      }
    } else {
      document.body.classList.remove('mm-dict');
      sidebar.style.width = '';
      sidebar.classList.remove('sheet-expanded');
      stopDictPolling();
      clearDictLookupHighlight();
      const tb = $('dictToggleBtn');
      if (hadFocus && tb && tb.getClientRects().length) tb.focus({ preventScroll: true });
    }
    const handle = $('dictResizeHandle');
    if (handle) handle.style.display = (shouldOpen && !isNarrow) ? 'block' : 'none';
    const btn = $('dictToggleBtn');
    if (btn) btn.classList.toggle('active', shouldOpen);
    if (shouldOpen) {
      ensureDictHeadwords();
      startDictPolling();
      const inputVal = ($('dictSearchInput')?.value || '').trim();
      const results = $('dictResults');
      if (!inputVal && results && (!results.querySelector('.dict-result-item') && !results.querySelector('.dict-placeholder'))) {
        results.innerHTML = dictPlaceholder('book', '輸入詞條開始查詢');
      }
    }
    updateSidebarBackdrop();
  }

  // 可用方向鍵移動的結果：分組標題＋沒被收合的結果列
  function dictKeyNavItems() {
    const box = $('dictResults');
    if (!box || box.hidden) return [];
    return Array.from(box.querySelectorAll('.dict-result-file, .dict-result-group:not(.collapsed) .dict-result-item'));
  }

  // 搜尋框有字才顯示清除鈕
  function syncDictSearchClear() {
    const btn = $('dictSearchClear');
    if (btn) btn.hidden = !($('dictSearchInput')?.value);
  }

  // Toggles the collapsible "辭典選擇" file-list box with a slide animation.
  // Hidden by default; all dictionaries remain selected when collapsed.
  function toggleDictFileList(force) {
    const list = $('dictFileList');
    const btn = $('dictFileListToggle');
    if (!list || !btn) return;
    const shouldOpen = typeof force === 'boolean' ? force : list.classList.contains('collapsed');
    list.classList.toggle('collapsed', !shouldOpen);
    btn.classList.toggle('open', shouldOpen);
    btn.setAttribute('aria-expanded', shouldOpen ? 'true' : 'false');
  }

  // Fire-and-forget beacon to the dictionary analytics endpoint. Records search-
  // result clicks ('lookup'), which drive both 辭典查詢 (query) and 辭典點閱
  // (headword) — see handleDictEvent in server.js.
  function sendDictEvent(kind, payload = {}) {
    if (!state.dictionaryEnabled) return;
    try {
      fetch('/api/dict-event', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ kind, ...payload }),
        keepalive: true
      }).catch(() => {});
    } catch (_) {}
  }

  // CJK bigram extractor — MUST match extractBigrams() in server.js and
  // extractBigramsFromText() in index-worker.js so prefix/fuzzy matching stays
  // consistent with the server-side full-text bigram index.
  function extractCJKBigrams(text) {
    const set = new Set();
    let prev = '';
    for (let i = 0; i < text.length; i++) {
      const ch = text.charCodeAt(i);
      if ((ch >= 0x4E00 && ch <= 0x9FFF) || (ch >= 0x3400 && ch <= 0x4DBF)) {
        const c = text[i];
        if (prev) set.add(prev + c);
        prev = c;
      } else {
        prev = '';
      }
    }
    return set;
  }

  function cleanDictHeadword(hw) {
    return String(hw || '').replace(/^【/, '').replace(/】$/, '').trim();
  }

  let dictHeadwordsPromise = null;

  async function ensureDictHeadwords() {
    if (state.dictHeadwords) return state.dictHeadwords;
    if (dictHeadwordsPromise) return dictHeadwordsPromise;
    renderDictFileList();
    dictHeadwordsPromise = (async () => {
      try {
        await fetchDictHeadwords();
        return state.dictHeadwords;
      } catch (err) {
        state.dictHeadwords = null;
        state.dictHeadwordsETag = null;
        state.dictIndex = null;
        renderDictFileList();
        showToast('❌ 辭典詞頭載入失敗', 'error');
        return null;
      } finally {
        dictHeadwordsPromise = null;
      }
    })();
    return dictHeadwordsPromise;
  }

  // Fetches the dictionary headword list, revalidating with ETag so unchanged
  // requests cost only a 304. Returns true when the data actually changed.
  async function fetchDictHeadwords() {
    const headers = {};
    if (state.dictHeadwordsETag) headers['If-None-Match'] = state.dictHeadwordsETag;
    const res = await fetch('/api/dict-headwords', { headers });
    if (res.status === 304) return false; // unchanged
    if (!res.ok) throw new Error('HTTP ' + res.status);
    state.dictHeadwordsETag = res.headers.get('ETag') || '';
    const data = await res.json();
    state.dictHeadwords = data;
    buildDictFrontendIndex(data);
    // Reconcile dictionary sizes with the current listing. Preserve main-tree
    // sizes, but remove stale dictionary paths that disappeared from this list.
    const dictFiles = data.files || [];
    const currentDictPaths = new Set(dictFiles.map(f => f.path));
    for (const oldPath of state.dictFileSizePaths) {
      const currentFile = dictFiles.find(f => f.path === oldPath);
      if (!currentFile || !Number.isFinite(currentFile.size)) state.fileSizes.delete(oldPath);
    }
    state.dictFileSizePaths = currentDictPaths;
    dictFiles.forEach(f => {
      if (Number.isFinite(f.size)) state.fileSizes.set(f.path, f.size);
    });
    // Prune selection indices beyond the current file count (files removed), and
    // on first load restore the user's saved selection (by path) — falling back
    // to "all selected" when no preference has ever been saved.
    const n = (data.files || []).length;
    if (state.dictSelected === null) {
      const saved = loadDictFileSelect();
      if (saved !== null) {
        const savedSet = new Set(saved);
        state.dictSelected = new Set();
        (data.files || []).forEach((f, i) => { if (savedSet.has(f.path)) state.dictSelected.add(i); });
      } else {
        state.dictSelected = new Set((data.files || []).map((_, i) => i));
      }
    } else {
      for (const i of Array.from(state.dictSelected)) if (i >= n) state.dictSelected.delete(i);
    }
    renderDictFileList();
    return true;
  }

  function startDictPolling() {
    stopDictPolling();
    state.dictPollTimer = setInterval(async () => {
      if (!state.dictSidebarOpen || !state.dictionaryEnabled) return;
      try {
        const changed = await fetchDictHeadwords();
        if (changed) {
          const q = ($('dictSearchInput')?.value || '').trim();
          if (q) runDictSearch(q);
        }
      } catch (_) { /* ignore transient poll errors */ }
    }, 20000);
  }

  function stopDictPolling() {
    if (state.dictPollTimer) { clearInterval(state.dictPollTimer); state.dictPollTimer = null; }
  }

  function buildDictFrontendIndex(data) {
    const files = data.files || [];
    const raw = data.entries || [];
    const sorted = raw.map(r => ({ hw: r[3], fi: r[0], ei: r[1], line: r[2] }));
    sorted.sort((a, b) => (a.hw < b.hw ? -1 : a.hw > b.hw ? 1 : (a.fi - b.fi || a.ei - b.ei)));
    const bigrams = new Map();
    sorted.forEach((it, idx) => {
      const bs = extractCJKBigrams(it.hw);
      for (const bg of bs) {
        let arr = bigrams.get(bg);
        if (!arr) { arr = []; bigrams.set(bg, arr); }
        arr.push(idx);
      }
    });
    state.dictIndex = { files, sorted, bigrams, count: sorted.length };
  }

  const DICT_FILE_ORDER_KEY = STORAGE_KEYS.DICT_FILE_ORDER;

  // Loads the user's preferred dictionary file order (array of `dict:` paths)
  // from localStorage once; falls back to an empty array (server order).
  function loadDictFileOrder() {
    if (state.dictFileOrder !== null) return;
    const parsed = storage.getJson(STORAGE_KEYS.DICT_FILE_ORDER, []);
    state.dictFileOrder = Array.isArray(parsed) ? parsed.map(String) : [];
  }

  function saveDictFileOrder() {
    storage.setJson(STORAGE_KEYS.DICT_FILE_ORDER, state.dictFileOrder || []);
  }

  const DICT_FILE_SELECT_KEY = STORAGE_KEYS.DICT_FILE_SELECT;

  // Loads the saved dictionary selection (array of `dict:` paths) once. Returns
  // null when no preference was ever saved, so the "all selected" default still
  // applies on first run.
  function loadDictFileSelect() {
    const parsed = storage.getJson(STORAGE_KEYS.DICT_FILE_SELECT, null);
    return Array.isArray(parsed) ? parsed.map(String) : null;
  }

  function saveDictFileSelect(paths) {
    storage.setJson(STORAGE_KEYS.DICT_FILE_SELECT, paths || []);
  }

  // Persists the current checkbox selection as `dict:` paths so reopening the
  // panel restores the user's preferred dictionaries.
  function persistDictSelection() {
    saveDictFileSelect(dictSelectedFiles());
  }

  // Canonical file indices in the user's preferred display order. Unknown paths
  // in the saved order are dropped; newly added files are appended at the end.
  function dictFileOrderIndex() {
    const files = (state.dictHeadwords && state.dictHeadwords.files) || [];
    if (files.length === 0) return [];
    loadDictFileOrder();
    const order = state.dictFileOrder || [];
    const idxByPath = new Map(files.map((f, i) => [f.path, i]));
    const result = [];
    for (const p of order) {
      const i = idxByPath.get(p);
      if (i !== undefined) result.push(i);
    }
    for (let i = 0; i < files.length; i++) {
      if (!result.includes(i)) result.push(i);
    }
    return result;
  }

  // Moves canonical file index `fromFi` before (or after) `toFi` and persists
  // the new order, then re-renders the list and results.
  function reorderDictFiles(fromFi, toFi, before) {
    const files = (state.dictHeadwords && state.dictHeadwords.files) || [];
    const order = dictFileOrderIndex();
    if (order.indexOf(fromFi) < 0 || order.indexOf(toFi) < 0 || fromFi === toFi) return;
    order.splice(order.indexOf(fromFi), 1);
    const targetPos = order.indexOf(toFi);
    order.splice(before ? targetPos : targetPos + 1, 0, fromFi);
    state.dictFileOrder = order.map(i => files[i].path);
    saveDictFileOrder();
    renderDictFileList();
    runDictSearch($('dictSearchInput')?.value || '');
  }

  function renderDictFileList() {
    const container = $('dictFileList');
    if (!container) return;
    if (!state.dictHeadwords) {
      container.innerHTML = state._dictLoading
        ? '<div class="dict-file-empty">載入辭典清單…</div>'
        : '<div class="dict-file-empty">未掃描到辭典檔</div>';
      return;
    }
    const files = state.dictHeadwords.files || [];
    if (files.length === 0) {
      container.innerHTML = '<div class="dict-file-empty">未掃描到辭典檔</div>';
      return;
    }
    const selected = state.dictSelected || new Set(files.map((_, i) => i));
    const allOn = files.every((_, i) => selected.has(i));
    // 沒有全選時，辭典選擇的箭頭旁亮一個小點：收起來也看得出只查了部分辭典
    $('dictFileListToggle')?.classList.toggle('is-filtered', !allOn);
    let html = `<div class="dict-file-list-header"><span>辭典選擇</span><button class="dict-file-all-toggle" data-dict-toggle-all>${allOn ? '全不選' : '全選'}</button></div>`;
    for (const fi of dictFileOrderIndex()) {
      const f = files[fi];
      html += `<label class="dict-file-item" data-dict-drag="${fi}"><span class="dict-file-drag" aria-hidden="true" title="拖曳排序">⠿</span><input type="checkbox" data-dict-file="${fi}" ${selected.has(fi) ? 'checked' : ''}><span class="dict-file-name">${escHtml(f.name)}</span><span class="dict-file-count">${(f.entryCount || 0).toLocaleString()} 筆</span></label>`;
    }
    container.innerHTML = html;
  }

  function dictSelectedFiles() {
    const files = (state.dictIndex && state.dictIndex.files) || [];
    const selected = state.dictSelected;
    if (!selected) return files.map(f => f.path);
    return files.filter((_, i) => selected.has(i)).map(f => f.path);
  }

  function dictSelectedSet() {
    const files = (state.dictIndex && state.dictIndex.files) || [];
    if (!state.dictSelected) return new Set(files.map((_, i) => i));
    return new Set(state.dictSelected);
  }

  function intersectSortedIdx(a, b) {
    const out = [];
    let i = 0, j = 0;
    while (i < a.length && j < b.length) {
      if (a[i] < b[j]) i++;
      else if (a[i] > b[j]) j++;
      else { out.push(a[i]); i++; j++; }
    }
    return out;
  }

  async function runDictSearch(query) {
    syncDictSearchClear();
    let q = (query || '').trim();
    if (!q) {
      state.dictFulltextCache = null;
      state.dictFulltextScrollTop = 0;
      $('dictResults').innerHTML = dictPlaceholder('book', '輸入詞條開始查詢');
      return;
    }
    if (!state.dictHeadwords) {
      await ensureDictHeadwords();
    }
    // Re-check input in case it was updated while loading
    const currentInputVal = ($('dictSearchInput')?.value || '').trim();
    if (currentInputVal && currentInputVal !== q) {
      q = currentInputVal;
    }
    if (!q) return;
    // Invalidate cached fulltext results if query has changed
    if (state.dictFulltextCache && state.dictFulltextCache.query !== q) {
      state.dictFulltextCache = null;
      state.dictFulltextScrollTop = 0;
    }
    // No dictionaries selected → don't run any search (prefix/fuzzy/fulltext).
    const totalFiles = (state.dictIndex && state.dictIndex.files) ? state.dictIndex.files.length : 0;
    if (totalFiles > 0 && dictSelectedSet().size === 0) {
      $('dictResults').innerHTML = dictPlaceholder('warn', '未選取任何辭典，請先在「辭典選擇」勾選至少一個');
      return;
    }
    if (state.dictMode === 'fulltext') {
      dictSearchFulltext(q);
    } else {
      // Switching to a local (prefix/fuzzy) mode — abort any in-flight full-text
      // request so its late response can't overwrite the local results.
      if (state.dictAbortController) { state.dictAbortController.abort(); state.dictAbortController = null; }
      if (state.dictMode === 'fuzzy') dictSearchFuzzy(q);
      else dictSearchPrefix(q);
    }
  }

  /**
   * 字組比對用的詞頭索引：每個詞頭換成字組代表字（fold）後排序，供前綴二分搜尋。
   * 只在第一次以字組比對查詢時建立，之後隨 state.dictIndex 一起失效。
   */
  function dictFoldedIndex(idx) {
    if (idx.folded) return idx.folded;
    const sv = window.mdSearchVariants;
    const folded = idx.sorted.map((it, i) => ({ hw: sv.fold(it.hw), i }));
    folded.sort((a, b) => (a.hw < b.hw ? -1 : a.hw > b.hw ? 1 : a.i - b.i));
    idx.folded = folded;
    return folded;
  }

  /** 查詢字串若含有簡繁變體字，且字組比對開啟，回傳 mdSearchVariants；否則 null。 */
  function dictVariantMatcher(q) {
    const sv = window.mdSearchVariants;
    return (sv && s2tQueryEnabled() && sv.hasVariants(q)) ? sv : null;
  }

  function dictSearchPrefix(q) {
    const idx = state.dictIndex;
    const results = $('dictResults');
    if (!idx || idx.sorted.length === 0) {
      results.innerHTML = dictPlaceholder('book', '無可用詞頭');
      return;
    }
    const sel = dictSelectedSet();
    const sv = dictVariantMatcher(q);
    if (sv) {
      // 字組比對：在 fold 後的詞頭上做同樣的前綴二分搜尋，結果依原排序輸出
      const folded = dictFoldedIndex(idx);
      const fq = sv.fold(q);
      let lo = 0, hi = folded.length;
      while (lo < hi) { const mid = (lo + hi) >> 1; if (folded[mid].hw < fq) lo = mid + 1; else hi = mid; }
      const hits = [];
      for (let i = lo; i < folded.length && folded[i].hw.startsWith(fq); i++) {
        const it = idx.sorted[folded[i].i];
        if (sel.has(it.fi)) hits.push(folded[i].i);
      }
      if (hits.length === 0) return dictSearchFuzzy(q);
      hits.sort((a, b) => a - b);
      renderDictHeadwordResults(hits.map(i => idx.sorted[i]), q);
      return;
    }
    const sorted = idx.sorted;
    // Binary search the sorted array for [q, q + U+FFFF).
    let lo = 0, hi = sorted.length;
    while (lo < hi) { const mid = (lo + hi) >> 1; if (sorted[mid].hw < q) lo = mid + 1; else hi = mid; }
    const start = lo;
    const upper = q + '\uffff';
    lo = start; hi = sorted.length;
    while (lo < hi) { const mid = (lo + hi) >> 1; if (sorted[mid].hw < upper) lo = mid + 1; else hi = mid; }
    const end = lo;
    const matched = [];
    for (let i = start; i < end; i++) {
      const it = sorted[i];
      if (it.hw.startsWith(q) && sel.has(it.fi)) matched.push(it);
    }
    if (matched.length === 0) {
      // If exact prefix match yields no results, automatically fallback to fuzzy substring search
      return dictSearchFuzzy(q);
    }
    renderDictHeadwordResults(matched, q);
  }

  function dictSearchFuzzy(q) {
    const idx = state.dictIndex;
    const results = $('dictResults');
    if (!idx || idx.sorted.length === 0) {
      results.innerHTML = dictPlaceholder('book', '無可用詞頭');
      return;
    }
    const sel = dictSelectedSet();
    const sv = dictVariantMatcher(q);
    // 字組比對：bigram 取所有字組組合的 posting 聯集，比對時兩邊都 fold
    const fq = sv ? sv.fold(q) : q;
    const hwMatches = sv ? (hw) => sv.fold(hw).includes(fq) : (hw) => hw.includes(q);
    const qBigrams = extractCJKBigrams(q);
    let candidateIdx = null;
    if (qBigrams.size > 0) {
      for (const bg of qBigrams) {
        let posting;
        if (sv) {
          const combos = sv.expandBigram(bg);
          if (!combos) continue; // 組合過多：此 bigram 不參與縮小範圍
          const lists = combos.map(c => idx.bigrams.get(c)).filter(Boolean);
          posting = lists.length === 0 ? null
            : lists.length === 1 ? lists[0]
            : Array.from(new Set(lists.flat())).sort((a, b) => a - b);
        } else {
          posting = idx.bigrams.get(bg);
        }
        if (!posting) { candidateIdx = []; break; }
        candidateIdx = (candidateIdx === null) ? posting.slice() : intersectSortedIdx(candidateIdx, posting);
        if (candidateIdx.length === 0) break;
      }
    }
    const matched = [];
    if (candidateIdx && candidateIdx.length > 0) {
      for (const i of candidateIdx) {
        const it = idx.sorted[i];
        if (hwMatches(it.hw) && sel.has(it.fi)) matched.push(it);
      }
    } else if (candidateIdx === null) {
      // No CJK bigrams (e.g. single char / non-CJK) → linear includes scan.
      for (const it of idx.sorted) {
        if (hwMatches(it.hw) && sel.has(it.fi)) matched.push(it);
      }
    }
    renderDictHeadwordResults(matched, q);
  }

  function renderDictHeadwordResults(matched, q) {
    const results = $('dictResults');
    if (matched.length === 0) {
      results.innerHTML = dictNoResultsHtml(q);
      return;
    }
    const files = state.dictIndex.files || [];
    const groups = new Map();
    for (const it of matched) {
      if (!groups.has(it.fi)) groups.set(it.fi, []);
      groups.get(it.fi).push(it);
    }
    let html = `<div class="dict-status">找到 ${matched.length} 筆</div>`;
    for (const fi of dictFileOrderIndex()) {
      const items = groups.get(fi);
      if (!items || items.length === 0) continue;
      const f = files[fi] || { name: '未知', path: '' };
      html += `<div class="dict-result-group"><button type="button" class="dict-result-file" aria-expanded="true"><span class="dict-result-file-name">${escHtml(f.name)}</span><span class="dict-result-file-count">${items.length}</span></button>`;
      for (const it of items) {
        html += `<button type="button" class="dict-result-item" data-file="${escHtml(f.path)}" data-line="${it.line}" data-entry="${it.ei}" data-headword="${escHtml(it.hw)}"><span class="dict-result-headword">${highlightSearchTerm(it.hw, q, s2tQueryEnabled())}</span></button>`;
      }
      html += `</div>`;
    }
    results.innerHTML = html;
  }

  function dictSearchFulltext(q) {
    const filesParam = dictSelectedFiles().map(encodeURIComponent).join(',');
    const results = $('dictResults');
    // If fulltext results for the same query and files are already cached, restore the
    // cached page the user was on. The cache holds the whole page walk (see
    // state.dictFulltextCache), so returning to a query never refetches.
    if (state.dictFulltextCache && state.dictFulltextCache.query === q && state.dictFulltextCache.files === filesParam) {
      if (state.dictAbortController) { state.dictAbortController.abort(); state.dictAbortController = null; }
      const cache = state.dictFulltextCache;
      const page = cache.pages[cache.pageIndex] || cache.pages[0];
      renderDictFulltextResults(page, q, cache.pageIndex, cache.pages.length);
      const scroll = page && typeof page.scrollTop === 'number' ? page.scrollTop : state.dictFulltextScrollTop;
      if (scroll && results) results.scrollTop = scroll;
      return;
    }
    if (state.dictAbortController) state.dictAbortController.abort();
    const controller = new AbortController();
    state.dictAbortController = controller;
    results.innerHTML = '<div class="dict-loading"><div class="spinner"></div><span>搜尋中…</span></div>';
    fetchDictFulltextPage(q, filesParam, null, controller)
      .then(data => {
        // Drop responses from a superseded request (a newer query or mode switch
        // aborted this controller) so a stale result never overwrites the view.
        if (state.dictAbortController !== controller) return;
        state.dictAbortController = null;
        state.dictFulltextCache = {
          query: q,
          files: filesParam,
          pageIndex: 0,
          pages: [normalizeDictFulltextPage(data, null, [])],
        };
        state.dictFulltextScrollTop = 0;
        renderDictFulltextResults(state.dictFulltextCache.pages[0], q, 0, 1);
      })
      .catch(err => {
        if (err.name === 'AbortError') return;
        if (state.dictAbortController !== controller) return;
        state.dictAbortController = null;
        results.innerHTML = dictPlaceholder('warn', `搜尋失敗: ${escHtml(err.message)}`);
        showToast('辭典搜尋失敗', 'error');
      });
  }

  /**
   * 抓取辭典全文搜尋的單一分頁（GET /api/dict-search）。
   *
   * `after` 是上一頁的 nextAfter 游標（第一頁為 null），`done` 是累計已走完的
   * 檔案清單；兩者只在非空時才附帶於查詢字串。中斷與過期判斷由呼叫端透過傳入的
   * controller 自行負責（本函式不含任何 staleness 邏輯）。
   *
   * @param {string} q           - 查詢字串
   * @param {string} filesParam  - 逗號分隔且已 encodeURIComponent 的辭典路徑
   * @param {Object|null} after  - 游標物件（relPath → 已交付命中數），首頁為 null
   * @param {AbortController} [controller] - 用於取消請求（可省略）
   * @param {string[]} [done]    - 已走完的 relPath 清單（可省略）
   * @returns {Promise<Object>} 原始 JSON 分頁資料（未正規化）
   */
  function fetchDictFulltextPage(q, filesParam, after, controller, done) {
    let url = `/api/dict-search?q=${encodeURIComponent(q)}&files=${filesParam}&variants=${variantsParam()}`;
    if (after && Object.keys(after).length > 0) {
      url += `&after=${encodeURIComponent(JSON.stringify(after))}`;
    }
    if (done && done.length > 0) {
      url += `&done=${encodeURIComponent(done.join(','))}`;
    }
    const opts = controller ? { signal: controller.signal } : {};
    return fetch(url, opts).then(async (res) => {
      if (!res.ok) throw await httpError(res);
      return res.json();
    });
  }

  /**
   * 把單頁 API payload 正規化為分頁快取紀錄（state.dictFulltextCache.pages 的元素）。
   *
   * @param {Object} data       - /api/dict-search 的原始回應
   * @param {Object|null} after - 產生此頁的游標（首頁為 null）
   * @param {string[]} [done]   - 請求此頁時送出的累計已走完檔案清單
   * @returns {{after: (Object|null), done: string[], results: Object[], total: number, capped: boolean, hasMore: boolean, nextAfter: (Object|null), exhausted: string[], scrollTop: number}}
   *   `hasMore` 決定「下一頁」是否可用，`exhausted` / `done` 供走訪時累計為下一頁的
   *   `done`；`scrollTop` 為此頁自己的捲動位置（切頁時保存／還原）。
   */
  function normalizeDictFulltextPage(data, after, done) {
    return {
      after: after || null,
      done: done || [],
      results: data.results || [],
      total: data.total || 0,
      capped: !!data.capped,
      hasMore: !!data.hasMore,
      nextAfter: data.nextAfter || null,
      exhausted: Array.isArray(data.exhausted) ? data.exhausted : [],
      scrollTop: 0,
    };
  }

  // pagerIndex / pagerCount drive the page indicator; the result list is rendered from
  // one page record at a time, so page navigation always REPLACES the DOM content.
  function renderDictFulltextResults(data, q, pagerIndex, pagerCount) {
    const results = $('dictResults');
    const list = data.results || [];
    if (list.length === 0) {
      results.innerHTML = dictNoResultsHtml(q);
      return;
    }
    const groups = new Map();
    for (const r of list) {
      if (!groups.has(r.file)) groups.set(r.file, { name: r.fileName, items: [] });
      groups.get(r.file).items.push(r);
    }
    const files = (state.dictIndex && state.dictIndex.files) || [];
    let html = `<div class="dict-status">找到 ${data.total} 筆${data.capped ? '（已達上限）' : ''}</div>`;
    for (const fi of dictFileOrderIndex()) {
      const f = files[fi];
      if (!f) continue;
      const g = groups.get(f.path);
      if (!g || g.items.length === 0) continue;
      html += `<div class="dict-result-group"><button type="button" class="dict-result-file" aria-expanded="true"><span class="dict-result-file-name">${escHtml(g.name)}</span><span class="dict-result-file-count">${g.items.length}</span></button>`;
      for (const r of g.items) {
        const cleanHeadword = cleanDictHeadword(r.headword);
        const headwordTag = cleanHeadword ? `<span class="dict-result-headword">${escHtml(cleanHeadword)}</span>` : '';
        const entryAttr = (r.entryIndex !== undefined && r.entryIndex !== null && r.entryIndex >= 0) ? ` data-entry="${escHtml(r.entryIndex)}"` : '';
        html += `<button type="button" class="dict-result-item" data-file="${escHtml(r.file)}" data-line="${escHtml(r.line)}" data-headword="${escHtml(cleanHeadword)}"${entryAttr}>${headwordTag}<span class="dict-result-snippet">${highlightSearchTerm(r.snippet, q, s2tQueryEnabled())}</span></button>`;
      }
      html += `</div>`;
    }
    html += renderDictFulltextPager(data, pagerIndex, pagerCount);
    results.innerHTML = html;
  }

  /**
   * 顯示快取中已抓取的第 `index` 頁，並還原該頁自己的捲動位置。
   *
   * 結果列表是整份「替換」而非追加，因此無論走訪到第幾頁，DOM 中的結果數都固定在
   * 一頁的量；`index` 會先夾在 [0, pages.length-1]，切頁前把目前頁的 DOM scrollTop
   * 存回快取紀錄，切頁後再套用目標頁保存的值（同時同步 state.dictFulltextScrollTop）。
   *
   * @param {number} index - 目標分頁索引（超界時夾至有效範圍）
   */
  function showDictFulltextPage(index) {
    const cache = state.dictFulltextCache;
    if (!cache || !Array.isArray(cache.pages) || cache.pages.length === 0) return;
    const clamped = Math.max(0, Math.min(index, cache.pages.length - 1));
    const results = $('dictResults');
    const current = cache.pages[cache.pageIndex];
    if (current && results) current.scrollTop = results.scrollTop;
    cache.pageIndex = clamped;
    const page = cache.pages[clamped];
    renderDictFulltextResults(page, cache.query, clamped, cache.pages.length);
    if (results) results.scrollTop = page.scrollTop || 0;
    state.dictFulltextScrollTop = page.scrollTop || 0;
  }

  /**
   * 前往下一頁。只在目前頁 `hasMore` 且帶有 `nextAfter` 時才動作。
   *
   * 已抓取過（使用者曾翻回去再翻過來）則直接由快取顯示，不重新請求；否則以目前頁的
   * `nextAfter` 作為 `after`、並把「目前頁已累計的 done + 本頁回報的 exhausted」取
   * 聯集後作為 `done` 送出，讓已走完的辭典不再被重掃。回應抵達時若 controller 已
   * 被取代、或快取已被重置／查詢或檔案集已變更，則丟棄該回應，避免復活過期結果。
   */
  function dictFulltextNextPage() {
    const cache = state.dictFulltextCache;
    if (!cache || !Array.isArray(cache.pages) || cache.pages.length === 0) return;
    const page = cache.pages[cache.pageIndex];
    if (!page || !page.hasMore || !page.nextAfter) return;
    // Already fetched (user paged back then forward) → reuse, no refetch.
    if (cache.pageIndex + 1 < cache.pages.length) {
      showDictFulltextPage(cache.pageIndex + 1);
      return;
    }
    const results = $('dictResults');
    const current = cache.pages[cache.pageIndex];
    if (current && results) current.scrollTop = results.scrollTop;
    if (state.dictAbortController) state.dictAbortController.abort();
    const controller = new AbortController();
    state.dictAbortController = controller;
    if (results) results.innerHTML = '<div class="dict-loading"><div class="spinner"></div><span>載入下一頁…</span></div>';
    const after = page.nextAfter;
    // Cumulative exhausted list: the pages already walked plus what this page reported
    // (server union). It is passed forward as `done` so finished dictionaries are never
    // rescanned for this query walk.
    const done = Array.from(new Set([].concat(page.done || [], page.exhausted || [])));
    const expectedQuery = cache.query;
    const expectedFiles = cache.files;
    fetchDictFulltextPage(cache.query, cache.files, after, controller, done)
      .then(data => {
        if (state.dictAbortController !== controller) return;
        state.dictAbortController = null;
        // The cache may have been reset (new query / mode or file-set change) while this
        // page was in flight; drop the response rather than resurrect stale results.
        if (state.dictFulltextCache !== cache || cache.query !== expectedQuery || cache.files !== expectedFiles) return;
        cache.pages.push(normalizeDictFulltextPage(data, after, done));
        showDictFulltextPage(cache.pages.length - 1);
      })
      .catch(err => {
        if (err.name === 'AbortError') return;
        if (state.dictAbortController !== controller) return;
        state.dictAbortController = null;
        if (results) results.innerHTML = dictPlaceholder('warn', `搜尋失敗: ${escHtml(err.message)}`);
        showToast('辭典搜尋失敗', 'error');
      });
  }

  /**
   * 返回上一頁：只做本地快取切換（showDictFulltextPage），不重新請求；
   * 第 0 頁時不動作。
   */
  function dictFulltextPrevPage() {
    const cache = state.dictFulltextCache;
    if (!cache || cache.pageIndex <= 0) return;
    showDictFulltextPage(cache.pageIndex - 1);
  }

  /**
   * 產生分頁器（上一頁／下一頁）的 HTML 片段。
   *
   * 結果列表每次換頁都以整份替換（外層 renderDictFulltextResults 直接覆寫
   * innerHTML），所以 DOM 中永遠只有一頁的結果；「下一頁」以 `hasMore` 決定是否
   * 停用、「上一頁」以 `pagerIndex > 0` 決定。整份結果集僅單頁時回傳空字串，
   * 讓小結果集不會出現無意義的分頁器。
   *
   * @param {Object} data       - 目前頁的快取紀錄（讀取 `hasMore`）
   * @param {number} pagerIndex - 目前頁索引（0-based）
   * @param {number} pagerCount - 已抓取的分頁總數
   * @returns {string} 分頁器 HTML；無需分頁時為 ''
   */
  function renderDictFulltextPager(data, pagerIndex, pagerCount) {
    const idx = Math.max(0, pagerIndex | 0);
    const nextDisabled = !data.hasMore;
    const prevDisabled = idx <= 0;
    if (pagerCount <= 1 && !data.hasMore && idx === 0) return '';
    return `<div class="dict-pager">` +
      `<button type="button" class="dict-pager-btn" data-dict-page="prev"${prevDisabled ? ' disabled' : ''}>上一頁</button>` +
      `<span class="dict-pager-info">第 ${idx + 1} 頁</span>` +
      `<button type="button" class="dict-pager-btn" data-dict-page="next"${nextDisabled ? ' disabled' : ''}>下一頁</button>` +
      `</div>`;
  }

  // ── Dictionary entry prev/next navigation (main reader) ──
  let _entryNavEi = -1;
  function updateEntryNav() {
    const nav = $('entryNav');
    if (!nav) return;
    if (!state.currentFile || !state.currentFile.startsWith('dict:') || !isVirtualMode()) {
      nav.style.display = 'none';
      _entryNavEi = -1;
      return;
    }
    const v = state.virtual;
    const ei = topVisibleEntryIndex();
    if (ei < 0) {
      nav.style.display = 'none';
      _entryNavEi = -1;
      return;
    }
    if (ei === _entryNavEi && nav.style.display === 'flex') return;
    _entryNavEi = ei;
    nav.style.display = 'flex';
    const entry = v.entries[ei];
    const clean = entry ? cleanDictHeadword(entry.h) : '';
    $('entryNavLabel').textContent = clean || '';
    $('entryNavPrev').disabled = (ei <= 0);
    $('entryNavNext').disabled = (ei >= v.entries.length - 1);
  }

  function dictNavStep(delta) {
    if (!isVirtualMode()) return;
    const v = state.virtual;
    const ei = topVisibleEntryIndex();
    if (ei < 0) return;
    const target = ei + delta;
    if (target < 0 || target >= v.entries.length) return;
    jumpToEntry(target);
  }

  // ── Dictionary definition view (inside the right panel) ──
  // 點查詢結果時，釋義直接顯示在右側面板（手機為底部抽屜），經文留在主閱讀區不動；
  // 「全文開啟」才走舊路徑，把整部辭典開進主閱讀區。
  const DICT_HISTORY_MAX = 12;
  const DICT_LOOKUP_HL = 'mdw-dict-lookup';
  let dictEntryAbort = null;
  let dictEntrySeq = 0;

  function isDictNarrow() {
    return isMobileBrowser() || window.innerWidth <= 768;
  }

  // 'results'（查詢結果清單）或 'entry'（釋義）
  function setDictView(view) {
    const entry = $('dictEntry');
    const results = $('dictResults');
    if (!entry || !results) return;
    const showEntry = view === 'entry';
    state.dictView = showEntry ? 'entry' : 'results';
    entry.hidden = !showEntry;
    results.hidden = showEntry;
    $('dictSidebar')?.classList.toggle('dict-showing-entry', showEntry);
    if (!showEntry) {
      state.dictEntry = null;
      if (dictEntryAbort) { dictEntryAbort.abort(); dictEntryAbort = null; }
    }
    renderDictHistory();
  }

  // 每部辭典的詞條索引（依 ei 排序），供上一條／下一條與 line → ei 反查。
  function dictEntriesForFile(fi) {
    const idx = state.dictIndex;
    if (!idx) return [];
    if (!idx.byFile) {
      idx.byFile = new Map();
      for (const it of idx.sorted) {
        let arr = idx.byFile.get(it.fi);
        if (!arr) { arr = []; idx.byFile.set(it.fi, arr); }
        arr.push(it);
      }
      for (const arr of idx.byFile.values()) arr.sort((a, b) => a.ei - b.ei);
    }
    return idx.byFile.get(fi) || [];
  }

  function dictFileIndexByPath(filePath) {
    const files = (state.dictIndex && state.dictIndex.files) || [];
    return files.findIndex(f => f && f.path === filePath);
  }

  // 依 ei（或退而用行號）找出詞條在該辭典索引中的位置。
  function dictEntryPos(fi, ei, line) {
    const arr = dictEntriesForFile(fi);
    if (!arr.length) return -1;
    if (Number.isFinite(ei) && ei >= 0) {
      let lo = 0, hi = arr.length - 1;
      while (lo <= hi) {
        const mid = (lo + hi) >> 1;
        if (arr[mid].ei === ei) return mid;
        if (arr[mid].ei < ei) lo = mid + 1; else hi = mid - 1;
      }
    }
    if (Number.isFinite(line) && line > 0) {
      // 最後一個 line <= 目標行的詞條（全文結果的行號可能落在詞條內文中）
      let lo = 0, hi = arr.length - 1, ans = -1;
      while (lo <= hi) {
        const mid = (lo + hi) >> 1;
        if (arr[mid].line <= line) { ans = mid; lo = mid + 1; } else hi = mid - 1;
      }
      return ans;
    }
    return -1;
  }

  // 所有辭典中詞頭完全相同的詞條（依使用者的辭典排序）。
  function dictExactEntries(hw) {
    const idx = state.dictIndex;
    if (!idx || !hw) return [];
    const arr = idx.sorted;
    let lo = 0, hi = arr.length;
    while (lo < hi) {
      const mid = (lo + hi) >> 1;
      if (arr[mid].hw < hw) lo = mid + 1; else hi = mid;
    }
    const out = [];
    for (let i = lo; i < arr.length && arr[i].hw === hw; i++) out.push(arr[i]);
    const order = dictFileOrderIndex();
    const rank = new Map(order.map((fi, i) => [fi, i]));
    out.sort((a, b) => ((rank.has(a.fi) ? rank.get(a.fi) : 1e9) - (rank.has(b.fi) ? rank.get(b.fi) : 1e9)) || (a.ei - b.ei));
    return out;
  }

  async function fetchDictEntryHtml(filePath, ei, signal) {
    const res = await fetch(`/api/render-chunk?path=${encodeURIComponent(filePath)}&from=${ei}&to=${ei}`, { signal });
    if (!res.ok) throw new Error('HTTP ' + res.status);
    return res.text();
  }

  function fillDictEntryBody(el, html, highlight, focus) {
    setSanitizedHTML(el, html);
    if (focus) trimDictEntryToHeadword(el, focus);
    postProcessMarkdownDOM(el);
    // 行號錨點、行內分享按鈕在面板裡沒有意義
    el.querySelectorAll('.line-anchor, .line-share-btn').forEach(n => n.remove());
    // 面板內容不能帶 id：會和主閱讀區的行號錨點（#L123）、標題錨點撞號
    el.querySelectorAll('[id]').forEach(n => n.removeAttribute('id'));
    if (highlight) markDictQueryInEntry(el, highlight);
  }

  /**
   * 只留下這一條釋義。小於 1MB 的辭典 render-chunk 會整部回傳（不分塊），
   * 大辭典的第一條也會帶出檔案開頭的標題行；這裡以詞條標題（行號優先，其次詞頭文字）
   * 為起點，留到下一個同級或更高級標題之前。找不到標題就維持原樣。
   */
  function trimDictEntryToHeadword(root, focus) {
    const heads = Array.from(root.children).filter(n => /^H[1-6]$/.test(n.tagName));
    if (!heads.length) return;
    let start = null;
    if (focus.line > 0) start = heads.find(h => h.querySelector(`.line-anchor[data-line="${focus.line}"]`));
    if (!start && focus.hw) {
      const want = cleanDictHeadword(focus.hw);
      start = heads.find(h => cleanDictHeadword(h.textContent || '') === want);
    }
    if (!start) return;
    const level = +start.tagName[1];
    const keep = [];
    for (let n = start; n; n = n.nextElementSibling) {
      if (n !== start && /^H[1-6]$/.test(n.tagName) && +n.tagName[1] <= level) break;
      keep.push(n);
    }
    if (keep.length === root.children.length) return;
    root.replaceChildren(...keep);
  }

  // 全文查詢開啟的釋義：把查詢字串在釋義中標出來，並捲到第一處。
  function markDictQueryInEntry(root, q) {
    const needle = String(q || '').trim();
    if (!needle) return;
    const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
    const hits = [];
    let n;
    while ((n = walker.nextNode())) {
      if (n.data.indexOf(needle) >= 0) hits.push(n);
    }
    let first = null;
    for (const node of hits) {
      const parts = node.data.split(needle);
      const frag = document.createDocumentFragment();
      parts.forEach((part, i) => {
        if (part) frag.appendChild(document.createTextNode(part));
        if (i < parts.length - 1) {
          const m = document.createElement('mark');
          m.className = 'dict-entry-hit';
          m.textContent = needle;
          frag.appendChild(m);
          if (!first) first = m;
        }
      });
      node.parentNode.replaceChild(frag, node);
    }
    if (first) requestAnimationFrame(() => first.scrollIntoView({ block: 'center' }));
  }

  /**
   * 在面板中顯示一條釋義。
   * @param {number} fi - 辭典檔索引
   * @param {number} pos - 該辭典詞條陣列（dictEntriesForFile）中的位置
   * @param {{highlight?: string}} [opts]
   */
  async function showDictEntry(fi, pos, opts = {}) {
    const files = (state.dictIndex && state.dictIndex.files) || [];
    const f = files[fi];
    const arr = dictEntriesForFile(fi);
    const it = arr[pos];
    if (!f || !it) return;
    state.dictEntry = { fi, pos, ei: it.ei, hw: it.hw, path: f.path, line: it.line, highlight: opts.highlight || null };
    setDictView('entry');
    pushDictHistory(it.hw);

    const resultCount = $('dictResults')?.querySelectorAll('.dict-result-item').length || 0;
    const back = $('dictEntryBack');
    back.textContent = `‹ 查詢結果（${resultCount}）`;
    back.hidden = resultCount <= 1;
    $('dictEntrySource').textContent = f.name;
    const same = dictExactEntries(it.hw);
    const nFiles = new Set(same.map(s => s.fi)).size;
    $('dictEntryCount').textContent = nFiles > 1 ? `${nFiles} 部辭典有此條` : '';
    $('dictEntryPrev').disabled = pos <= 0;
    $('dictEntryNext').disabled = pos >= arr.length - 1;

    const others = $('dictEntryOthers');
    others.innerHTML = '';
    for (const o of same) {
      if (o.fi === fi && o.ei === it.ei) continue;
      const of = files[o.fi];
      if (!of) continue;
      const d = document.createElement('details');
      d.className = 'dict-entry-other';
      d.dataset.fi = String(o.fi);
      d.dataset.ei = String(o.ei);
      const s = document.createElement('summary');
      s.textContent = `${of.name} · ${o.hw}`;
      d.appendChild(s);
      const body = document.createElement('div');
      body.className = 'dict-entry-md';
      d.appendChild(body);
      d.addEventListener('toggle', async () => {
        if (!d.open || d.dataset.loaded) return;
        d.dataset.loaded = '1';
        body.innerHTML = DICT_ENTRY_SKELETON;
        try {
          fillDictEntryBody(body, await fetchDictEntryHtml(of.path, o.ei), null, { line: o.line, hw: o.hw });
        } catch (_) {
          delete d.dataset.loaded;
          body.innerHTML = dictPlaceholder('warn', '載入失敗');
        }
      });
      others.appendChild(d);
    }

    const bodyEl = $('dictEntryBody');
    const entryEl = $('dictEntry');
    if (entryEl) entryEl.scrollTop = 0;
    bodyEl.innerHTML = DICT_ENTRY_SKELETON;
    if (dictEntryAbort) dictEntryAbort.abort();
    const ctrl = new AbortController();
    dictEntryAbort = ctrl;
    const seq = ++dictEntrySeq;
    try {
      const html = await fetchDictEntryHtml(f.path, it.ei, ctrl.signal);
      if (seq !== dictEntrySeq) return;
      fillDictEntryBody(bodyEl, html, opts.highlight, { line: it.line, hw: it.hw });
    } catch (err) {
      if (err && err.name === 'AbortError') return;
      if (seq !== dictEntrySeq) return;
      bodyEl.innerHTML = dictPlaceholder('warn', '釋義載入失敗');
    } finally {
      if (dictEntryAbort === ctrl) dictEntryAbort = null;
    }
  }

  // 由查詢結果清單的一列開啟釋義。
  function openDictResultItem(item) {
    const file = item.getAttribute('data-file');
    if (!file) return false;
    const fi = dictFileIndexByPath(file);
    if (fi < 0) return false;
    const ei = parseInt(item.getAttribute('data-entry'), 10);
    const line = parseInt(item.getAttribute('data-line'), 10);
    const pos = dictEntryPos(fi, ei, line);
    if (pos < 0) return false;
    const query = ($('dictSearchInput')?.value || '').trim();
    sendDictEvent('lookup', { file, headword: item.getAttribute('data-headword') || '', query });
    showDictEntry(fi, pos, { highlight: state.dictMode === 'fulltext' ? query : null });
    return true;
  }

  // 精確命中時直接顯示釋義（清單仍在，按「‹ 查詢結果」回去）。
  function openDictExactMatch(q) {
    const want = cleanDictHeadword(q);
    if (!want) return false;
    const items = Array.from($('dictResults')?.querySelectorAll('.dict-result-item') || []);
    const fold = window.mdSearchVariants && typeof window.mdSearchVariants.fold === 'function'
      ? window.mdSearchVariants.fold : (s) => s;
    const target = items.find(el => el.getAttribute('data-headword') === want) ||
      items.find(el => fold(el.getAttribute('data-headword') || '') === fold(want));
    return target ? openDictResultItem(target) : false;
  }

  // 查詢詞：在面板中以「詞條」模式查。opts.openExact 為真時（點「最近查過」），
  // 精確命中就直接開釋義；選字選單的「辭典」只列出詞條清單，由讀者自己挑。
  async function lookupDictWord(word, opts = {}) {
    const q = String(word || '').trim();
    if (!q) return;
    const input = $('dictSearchInput');
    if (input) input.value = q;
    syncDictSearchClear();
    if (state.dictMode !== 'prefix') {
      state.dictMode = 'prefix';
      state.dictFulltextCache = null;
      $$('.dict-tab', $('dictTabs')).forEach(t => { const on = t.getAttribute('data-mode') === 'prefix'; t.classList.toggle('active', on); t.setAttribute('aria-pressed', String(on)); });
    }
    setDictView('results');
    await runDictSearch(q);
    if (opts.openExact) openDictExactMatch(q);
    else $('dictResults')?.scrollTo?.(0, 0);
  }

  function openDictEntryInReader() {
    const e = state.dictEntry;
    if (!e) return;
    centerNextJumpUntil = Date.now() + 10000;
    openFile(e.path, e.line || null, e.highlight || null);
    if (isDictNarrow()) toggleDictSidebar(false);
  }

  function stepDictEntry(delta) {
    const e = state.dictEntry;
    if (!e) return;
    const arr = dictEntriesForFile(e.fi);
    const next = e.pos + delta;
    if (next < 0 || next >= arr.length) return;
    showDictEntry(e.fi, next);
  }

  // ── 最近查過 ──
  function loadDictHistory() {
    if (Array.isArray(state.dictHistory)) return state.dictHistory;
    const saved = storage.getJson(STORAGE_KEYS.DICT_HISTORY, []);
    state.dictHistory = Array.isArray(saved) ? saved.filter(s => typeof s === 'string' && s).slice(0, DICT_HISTORY_MAX) : [];
    return state.dictHistory;
  }

  function pushDictHistory(hw) {
    const w = cleanDictHeadword(hw);
    if (!w) return;
    const list = loadDictHistory().filter(x => x !== w);
    list.unshift(w);
    state.dictHistory = list.slice(0, DICT_HISTORY_MAX);
    storage.setJson(STORAGE_KEYS.DICT_HISTORY, state.dictHistory);
    renderDictHistory();
  }

  function renderDictHistory() {
    const box = $('dictHistory');
    if (!box) return;
    const list = loadDictHistory();
    if (!list.length) { box.hidden = true; box.innerHTML = ''; return; }
    const active = state.dictView === 'entry' && state.dictEntry ? state.dictEntry.hw : '';
    box.hidden = false;
    box.innerHTML = '<span class="dict-history-label">最近查過</span>' +
      list.map(w => `<button type="button" class="dict-history-chip${w === active ? ' active' : ''}" data-dict-history="${escHtml(w)}">${escHtml(w)}</button>`).join('') +
      '<button type="button" class="dict-history-clear" data-dict-history-clear title="清除查詢紀錄" aria-label="清除查詢紀錄">✕</button>';
  }

  // ── 經文中被查的詞：以 CSS Custom Highlight 標示（不改動 DOM，不影響虛擬捲動與朗讀） ──
  function setDictLookupHighlight(range) {
    if (!(window.CSS && CSS.highlights && typeof window.Highlight === 'function')) return;
    try {
      if (range && !range.collapsed) CSS.highlights.set(DICT_LOOKUP_HL, new Highlight(range.cloneRange()));
      else CSS.highlights.delete(DICT_LOOKUP_HL);
    } catch (_) { /* ignore */ }
  }

  function clearDictLookupHighlight() { setDictLookupHighlight(null); }

  // 手機抽屜蓋住下半部：被查的詞若被擋住，就把經文捲到抽屜上方。
  function revealDictLookupRange(range) {
    if (!range) return;
    const scroller = $('content');
    if (!window.matchMedia('(max-width: 768px)').matches) {
      // 桌機／平板：面板打開後閱讀區變窄、文字重排，被查的詞若跑出畫面就捲回來
      if (!scroller) return;
      const r = range.getBoundingClientRect();
      const c = scroller.getBoundingClientRect();
      if (!r || (!r.width && !r.height)) return;
      if (r.top >= c.top + 8 && r.bottom <= c.bottom - 8) return;
      scroller.scrollBy({ top: r.top - (c.top + c.height * 0.35), behavior: smoothBehavior() });
      return;
    }
    const sheet = $('dictSidebar');
    if (!scroller || !sheet) return;
    const r = range.getBoundingClientRect();
    if (!r || (!r.width && !r.height)) return;
    const headerBottom = $('content').getBoundingClientRect().top;
    const sheetTop = window.innerHeight - (sheet.offsetHeight || window.innerHeight * 0.55);
    if (r.top >= headerBottom + 8 && r.bottom <= sheetTop - 12) return;
    const target = headerBottom + Math.max(24, (sheetTop - headerBottom) * 0.3);
    scroller.scrollBy({ top: r.top - target, behavior: smoothBehavior() });
  }

  function setupDictEntryPanel() {
    const back = $('dictEntryBack');
    if (back) back.addEventListener('click', () => setDictView('results'));
    $('dictEntryPrev')?.addEventListener('click', () => stepDictEntry(-1));
    $('dictEntryNext')?.addEventListener('click', () => stepDictEntry(1));
    $('dictEntryOpen')?.addEventListener('click', openDictEntryInReader);

    const hist = $('dictHistory');
    if (hist) {
      hist.addEventListener('click', (e) => {
        if (e.target.closest('[data-dict-history-clear]')) {
          state.dictHistory = [];
          storage.setJson(STORAGE_KEYS.DICT_HISTORY, []);
          renderDictHistory();
          return;
        }
        const chip = e.target.closest('[data-dict-history]');
        if (chip) lookupDictWord(chip.getAttribute('data-dict-history'), { openExact: true });
      });
    }

    // 釋義中的互見連結（[[佛光辭典#【一切】|一切]]）：留在面板裡查，不把整部辭典開進閱讀區。
    const entry = $('dictEntry');
    if (entry) {
      entry.addEventListener('click', (e) => {
        const link = e.target.closest('.wikilink');
        if (!link) return;
        e.preventDefault();
        const fileName = (link.getAttribute('data-wikilink-file') || '').trim().replace(/\.md$/i, '');
        const anchor = (link.getAttribute('data-wikilink-anchor') || '').replace(/^#/, '');
        const files = (state.dictIndex && state.dictIndex.files) || [];
        const isDictName = !fileName || files.some(f => f && String(f.name).replace(/\.md$/i, '').toLowerCase() === fileName.toLowerCase());
        const word = cleanDictHeadword(anchor || (isDictName ? '' : fileName));
        if (isDictName && word) {
          const hits = dictExactEntries(word);
          const cur = state.dictEntry;
          const pick = hits.find(h => files[h.fi] && String(files[h.fi].name).replace(/\.md$/i, '').toLowerCase() === fileName.toLowerCase()) ||
            hits.find(h => cur && h.fi === cur.fi) || hits[0];
          if (pick) {
            const input = $('dictSearchInput');
            if (input) input.value = word;
            syncDictSearchClear();
            runDictSearch(word).then(() => showDictEntry(pick.fi, dictEntryPos(pick.fi, pick.ei)));
            return;
          }
          lookupDictWord(word);
          return;
        }
        handleWikilinkClick(link);
      });
    }

    // Esc：在釋義畫面先回到查詢結果。
    document.addEventListener('keydown', (e) => {
      if (e.key !== 'Escape' || !state.dictSidebarOpen || state.dictView !== 'entry' || isImeKey(e)) return;
      const ae = document.activeElement;
      const sidebar = $('dictSidebar');
      const inPanel = sidebar && ae && sidebar.contains(ae);
      const idle = !ae || ae === document.body || ae === document.documentElement;
      if (!inPanel && !idle) return;
      // 有對話框開著時，Esc 留給對話框
      if (Array.from(document.querySelectorAll('.modal-overlay')).some(m => getComputedStyle(m).display !== 'none')) return;
      e.preventDefault();
      e.stopPropagation();
      setDictView('results');
      $('dictSearchInput')?.focus({ preventScroll: true });
    }, true);

    // 手機抽屜：點拉把切換半高／全高，往下滑收起或縮回半高。
    const handle = $('dictSheetHandle');
    const sidebar = $('dictSidebar');
    if (handle && sidebar) {
      handle.addEventListener('click', () => sidebar.classList.toggle('sheet-expanded'));
      let startY = null;
      const onStart = (e) => { if (isDictNarrow() && e.touches && e.touches.length === 1) startY = e.touches[0].clientY; };
      const onEnd = (e) => {
        if (startY === null) return;
        const t = e.changedTouches && e.changedTouches[0];
        const dy = t ? t.clientY - startY : 0;
        startY = null;
        if (dy > 60) {
          if (sidebar.classList.contains('sheet-expanded')) sidebar.classList.remove('sheet-expanded');
          else toggleDictSidebar(false);
        } else if (dy < -60) {
          sidebar.classList.add('sheet-expanded');
        }
      };
      [handle, sidebar.querySelector('.dict-sidebar-header')].forEach(el => {
        if (!el) return;
        el.addEventListener('touchstart', onStart, { passive: true });
        el.addEventListener('touchend', onEnd, { passive: true });
      });
    }
    renderDictHistory();
  }

  // ═══════════════════════════════════════════════════════════
  // §11 PAGE SEARCH (In-page Ctrl+F) → 已搬到 page-search.js（2026-12）
  // ═══════════════════════════════════════════════════════════
  // 這裡只留轉接：第一次用到才建立，需要的工具從這裡傳進去，呼叫端不用改。
  let _pageSearch = null;
  function pageSearch() {
    if (!_pageSearch) _pageSearch = window.MdwPageSearch.create({ isNarrowView, isVirtualMode, occurrenceInLine, s2tQueryEnabled, safeScrollToElement, scrollToLineVirtual, setJumpOccurrence, showToast, state, updateSidebarBackdrop, variantsParam });
    return _pageSearch;
  }
  // 對讀時搜尋列只有主頁一條，找哪一篇由 split-search.js 分派
  function openPageSearch(...args) { return splitMod().isOn() || splitMod().isPane ? splitMod().openFind() : pageSearch().openPageSearch(...args); }
  function closePageSearch(...args) { pageSearch().closePageSearch(...args); if (splitMod().isOn()) splitMod().search.clear(); }
  function dismissHeaderSearchFor(...args) { return pageSearch().dismissHeaderSearchFor(...args); }
  function doPageSearch(...args) { return splitMod().isOn() ? splitMod().search.run(...args) : pageSearch().doPageSearch(...args); }
  function navigatePageSearch(...args) { return splitMod().isOn() ? splitMod().search.go(...args) : pageSearch().navigatePageSearch(...args); }


  // ═══════════════════════════════════════════════════════════
  // §12 THEME
  // ═══════════════════════════════════════════════════════════

  const THEME_HEADER_COLORS = {
    'obsidian-dark': '#0f1522',
    'obsidian-light': '#eeeeec',
    'solarized': '#141814',
    'zen': '#efe9de',
    'gruvbox': '#1d2021',
    'paper': '#f3efe6',
    'moon': '#e7ecf4',
    'bamboo': '#e8ecdf'
  };

  /** 淺色主題（Turnstile 等第三方元件要用 light 外觀） */
  const LIGHT_THEMES = new Set(['obsidian-light', 'zen', 'paper', 'moon', 'bamboo']);

  const THEME_RELOAD_KEY = 'mdWebview-theme-reload';

  /**
   * 使用者在介面上換主題。
   *
   * iOS / iPadOS 26 的主畫面 App 只在 App 開啟時讀一次狀態列顏色，之後換主題、改
   * theme-color 或在頂端放色條都不會更新（實機測過）。所以在 iOS 主畫面 App 裡換主題後
   * 重新載入頁面，並把目前閱讀位置記在 sessionStorage，載入後由 takeThemeReloadSpot 接回。
   *
   * @param {string}  theme
   * @param {boolean} [notify=false] - 是否以 Toast 通知（重新載入時看不到，iOS 主畫面 App 不顯示）
   */
  function chooseTheme(theme, notify = false) {
    const reload = isIOSDevice() && isStandaloneMode();
    applyTheme(theme, true, notify && !reload);
    if (!reload) return;
    try {
      const content = $('content');
      if (state.currentFile && content) {
        sessionStorage.setItem(THEME_RELOAD_KEY, JSON.stringify({
          filePath: state.currentFile,
          line: topVisibleLine(content),
          scrollTop: content.scrollTop
        }));
      }
    } catch (_) {}
    setTimeout(() => location.reload(), 50);
  }

  /**
   * 取出（並清掉）換主題重新載入前的閱讀位置；沒有時回傳 null。
   *
   * @returns {{filePath: string, line: ?number, scrollTop: number}|null}
   */
  function takeThemeReloadSpot() {
    try {
      const raw = sessionStorage.getItem(THEME_RELOAD_KEY);
      if (!raw) return null;
      sessionStorage.removeItem(THEME_RELOAD_KEY);
      const spot = JSON.parse(raw);
      return spot && typeof spot.filePath === 'string' ? spot : null;
    } catch (_) {
      return null;
    }
  }

  /**
   * 套用指定主題，更新 data-theme 屬性、所有主題下拉選單、狀態列顏色。
   * 特殊處理：強制移除並重新插入 <meta name="theme-color"> 以觸發 iOS WebKit 狀態列重繪。
   *
   * @param {string}  theme                  - 主題 ID ('obsidian-dark'|'obsidian-light'|'solarized'|'zen'|'gruvbox'|'paper'|'moon'|'bamboo')
   * @param {boolean} [saveToLocalStorage=true] - 是否將選擇持久化至 localStorage
   * @param {boolean} [notify=false]            - 是否以 Toast 通知使用者
   */
  // 「自動」主題：跟隨系統深淺色。淺色用素紙、深色用夜藍（與開機腳本 lib/static-cache.js、
  // 法律頁 lib/accounts.js 同一組）。存的是偏好 'auto'，畫面上的 data-theme 一律是實際主題。
  const AUTO_THEME_LIGHT = 'paper';
  const AUTO_THEME_DARK = 'obsidian-dark';
  const darkSchemeMq = window.matchMedia ? window.matchMedia('(prefers-color-scheme: dark)') : null;
  function resolveTheme(pref) {
    if (pref !== 'auto') return pref;
    return darkSchemeMq && darkSchemeMq.matches ? AUTO_THEME_DARK : AUTO_THEME_LIGHT;
  }
  if (darkSchemeMq) {
    const onSchemeChange = () => { if (state.themePref === 'auto') applyTheme('auto', false); };
    if (darkSchemeMq.addEventListener) darkSchemeMq.addEventListener('change', onSchemeChange);
    else if (darkSchemeMq.addListener) darkSchemeMq.addListener(onSchemeChange);
  }

  function applyTheme(themePref, saveToLocalStorage = true, notify = false) {
    const theme = resolveTheme(themePref);
    document.documentElement.setAttribute('data-theme', theme);
    const select = $('themeSelect');
    if (select) select.value = themePref;
    const settingSelect = $('settingThemeSelect');
    if (settingSelect) settingSelect.value = themePref;
    updateUserMenuTheme(themePref);

    if (saveToLocalStorage) {
      storage.set(STORAGE_KEYS.THEME, themePref);
    }
    state.themePref = themePref;
    state.currentTheme = theme;
    if (_htmlPageMod) _htmlPageMod.pushLook();

    // Dynamically update <meta name="theme-color"> so iOS Safari / PWA status bar matches the active theme
    const themeColor = THEME_HEADER_COLORS[theme] || '#0f1522';
    document.documentElement.style.backgroundColor = themeColor;
    if (document.body) document.body.style.backgroundColor = themeColor;
    const header = $('appHeader');
    if (header) header.style.backgroundColor = themeColor;

    // Dynamically update <meta name="theme-color"> so iOS Safari / PWA status bar matches the active theme
    let metaTheme = document.getElementById('metaThemeColor') || document.querySelector('meta[name="theme-color"]');
    if (!metaTheme) {
      metaTheme = document.createElement('meta');
      metaTheme.name = 'theme-color';
      metaTheme.id = 'metaThemeColor';
      document.head.appendChild(metaTheme);
    }
    metaTheme.content = themeColor;
    const extraMetas = document.querySelectorAll('meta[name="theme-color"]');
    if (extraMetas.length > 1) {
      for (let i = 1; i < extraMetas.length; i++) extraMetas[i].remove();
    }

    // Force Mobile WebKit/Chromium GPU composite layer repaint for active file pill
    const activePill = $('headerActiveFile');
    if (activePill) {
      activePill.classList.add('theme-updating');
      void activePill.offsetWidth; // Force reflow & style recalculation
      setTimeout(() => activePill.classList.remove('theme-updating'), 60);
    }

    if (notify) {
      const themeMap = { 'auto': '自動（跟隨系統）', 'obsidian-dark': '🌌 夜藍 Night', 'obsidian-light': '🌫️ 霧灰 Mist', 'paper': '📜 素紙 Paper', 'moon': '🌕 月白 Moon', 'bamboo': '🎋 竹青 Bamboo', 'solarized': '🌿 苔夜 Moss', 'zen': '🍵 禪風 Zen', 'gruvbox': '🍂 Gruvbox' };
      showToast(`🎨 已切換閱讀主題為「${themeMap[themePref] || themePref}」`, 'info');
    }
  }

  // ═══════════════════════════════════════════════════════════
  // §13 FONT SIZE
  // ═══════════════════════════════════════════════════════════

  function applyFontSize(size, saveToLocalStorage = true) {
    const { FONT_MIN, FONT_MAX } = window.MdwSimpleMode;
    size = Math.max(FONT_MIN, Math.min(FONT_MAX, size));
    state.fontSize = size;
    if (_htmlPageMod) _htmlPageMod.pushLook();

    // Capture the reader's top line BEFORE the reflow; the font change rewrites
    // rendered line height, which invalidates the virtual-scroll px-per-line
    // calibration and would otherwise drift to the wrong heading.
    const topAnchor = isVirtualMode() ? captureTopAnchor() : null;

    document.documentElement.style.setProperty('--content-font-size', size + 'px');

    // Default base is configured by admin in settings (default 16px)
    // 32 以上只放大經文：選單與按鈕再跟著變大會互相重疊（標題、側欄的上限在 style.css）
    const defaultBase = Math.min(32, state.defaultFontSize || 16);
    const delta = Math.min(32, size) - defaultBase;
    document.documentElement.classList.toggle('font-xl', size > 32);

    // UI elements scale by 0.5x ratio relative to defaultBase
    // uiScale = 1 + (delta / (defaultBase * 2))
    const uiScale = 1 + (delta / (defaultBase * 2));
    document.documentElement.style.setProperty('--ui-font-scale', uiScale);

    recalibrateVirtualGeometry(topAnchor);

    const display = $('fontSizeDisplay');
    if (display) display.textContent = size;
    const menuDisplay = $('userMenuFontSize');
    if (menuDisplay) menuDisplay.textContent = size;
    if (saveToLocalStorage) {
      storage.set(STORAGE_KEYS.FONT_SIZE, size);
    }
  }

  // ═══════════════════════════════════════════════════════════
  // §14 TEXT ALIGN, LINE HEIGHT, MAX WIDTH, READ PROGRESS
  // ═══════════════════════════════════════════════════════════

  function applyTextAlign(align, saveToLocalStorage = true) {
    if (!align) align = 'justify';
    state.textAlign = align;
    document.documentElement.style.setProperty('--content-text-align', align);

    const group = $('settingTextAlignGroup');
    if (group) {
      $$('.segment-btn', group).forEach(btn => {
        btn.classList.toggle('active', btn.getAttribute('data-value') === align);
      });
    }

    if (saveToLocalStorage) {
      storage.set(STORAGE_KEYS.TEXT_ALIGN, align);
    }
  }

  /**
   * 劃線樣式：'line' 在字下畫細線（預設）；'fill' 整個字塗淡色。只換 CSS（:root[data-hl-style]），
   * 劃線資料與位置不變。
   */
  function applyHighlightStyle(style, saveToLocalStorage = true) {
    style = style === 'fill' ? 'fill' : 'line';
    state.hlStyle = style;
    document.documentElement.setAttribute('data-hl-style', style);
    const group = $('settingHlStyleGroup');
    if (group) {
      $$('.segment-btn', group).forEach(btn => {
        const on = btn.getAttribute('data-value') === style;
        btn.classList.toggle('active', on);
        btn.setAttribute('aria-pressed', on ? 'true' : 'false');
      });
    }
    if (saveToLocalStorage) {
      storage.set(STORAGE_KEYS.HL_STYLE, style);
      // 使用者切換時：Safari／Firefox 換了 ::highlight 樣式後不一定重畫（啟動時不呼叫，§17b 還沒初始化）
      nudgeHighlightRepaint();
    }
  }

  function applyLineHeight(lh, saveToLocalStorage = true) {
    if (!lh) lh = '1.8';
    state.lineHeight = lh;
    const topAnchor = isVirtualMode() ? captureTopAnchor() : null;
    document.documentElement.style.setProperty('--content-line-height', lh);
    recalibrateVirtualGeometry(topAnchor);

    const group = $('settingLineHeightGroup');
    if (group) {
      $$('.segment-btn', group).forEach(btn => {
        btn.classList.toggle('active', btn.getAttribute('data-value') === lh);
      });
    }

    if (saveToLocalStorage) {
      storage.set(STORAGE_KEYS.LINE_HEIGHT, lh);
    }
  }

  function renderMaxWidthControl() {
    const group = $('settingMaxWidthGroup');
    if (!group) return;

    const isMobile = isMobileBrowser();
    let currentVal = state.maxWidth;
    if (!currentVal) {
      currentVal = isMobile ? '95%' : DESKTOP_WIDTH_DEFAULT;
    }
    if (!isMobile) currentVal = normalizeDesktopMaxWidth(currentVal);

    const options = isMobile ? [
      { label: '85%', value: '85%' },
      { label: '90%', value: '90%' },
      { label: '95%', value: '95%' },
      { label: '100% 全寬', value: '100%' }
    ] : DESKTOP_WIDTH_PRESETS.map(p => ({
      label: p.label,
      value: p.id,
      title: p.chars ? `每行約 ${p.chars} 字（隨字級自動調整）` : '撐滿閱讀區'
    }));

    let html = '';
    options.forEach(opt => {
      const active = (currentVal === opt.value) ? ' active' : '';
      const title = opt.title ? ` title="${opt.title}"` : '';
      html += `<button type="button" class="segment-btn${active}" data-value="${opt.value}"${title}>${opt.label}</button>`;
    });
    group.innerHTML = html;

    const desc = $('settingMaxWidthDesc');
    if (desc) {
      desc.textContent = isMobile
        ? '控制閱讀內文最佳寬度'
        : '以每行字數計算，調整字級時字數不變：窄 32、標準 40、寬 48、特寬 58 字';
    }

    $$('.segment-btn', group).forEach(btn => {
      btn.addEventListener('click', () => {
        applyMaxWidth(btn.getAttribute('data-value'));
      });
    });
  }

  function applyMaxWidth(mw, saveToLocalStorage = true) {
    const isMobile = isMobileBrowser();
    if (!isMobile) {
      applyDesktopMaxWidth(mw, saveToLocalStorage);
      return;
    }
    if (!mw) mw = '95%';
    state.maxWidth = mw;
    const topAnchor = isVirtualMode() ? captureTopAnchor() : null;
    document.documentElement.style.setProperty('--content-max-width', mw);
    recalibrateVirtualGeometry(topAnchor);

    const group = $('settingMaxWidthGroup');
    if (group) {
      $$('.segment-btn', group).forEach(btn => {
        btn.classList.toggle('active', btn.getAttribute('data-value') === mw);
      });
    }

    if (saveToLocalStorage) {
      storage.set(STORAGE_KEYS.MAX_WIDTH, mw);
    }
  }

  /** 桌面版：套用每行字數段位（存在 MAX_WIDTH_DESKTOP，不動手機的 MAX_WIDTH）。 */
  function applyDesktopMaxWidth(value, saveToLocalStorage = true) {
    const id = normalizeDesktopMaxWidth(value);
    state.maxWidth = id;
    const topAnchor = isVirtualMode() ? captureTopAnchor() : null;
    document.documentElement.style.setProperty('--content-max-width', desktopMaxWidthCss(id));
    recalibrateVirtualGeometry(topAnchor);

    const group = $('settingMaxWidthGroup');
    if (group) {
      $$('.segment-btn', group).forEach(btn => {
        btn.classList.toggle('active', btn.getAttribute('data-value') === id);
      });
    }

    if (saveToLocalStorage) {
      storage.set(STORAGE_KEYS.MAX_WIDTH_DESKTOP, id);
    }
  }

  /** 匯出用：桌面段位 id → 舊版相容的 CSS 值（給舊版或手機匯入時使用） */
  function legacyMaxWidthValue(id) {
    const preset = DESKTOP_WIDTH_PRESETS.find(p => p.id === id);
    return preset ? preset.legacy : '800px';
  }

  function applyAutoReadProgress(enabled, saveToLocalStorage = true) {
    state.autoReadProgress = enabled;
    const chk = $('settingAutoReadProgressCheck');
    if (chk) chk.checked = enabled;

    if (saveToLocalStorage) {
      storage.set(STORAGE_KEYS.READ_PROGRESS_ENABLED, enabled ? 'true' : 'false');
    }
  }

  function applyAutoS2T(enabled, saveToLocalStorage = true) {
    state.autoS2T = !!enabled;
    const chk = $('settingAutoS2TCheck');
    if (chk) chk.checked = !!enabled;

    if (saveToLocalStorage) {
      storage.set(STORAGE_KEYS.AUTO_S2T, enabled ? 'true' : 'false');
    }
    if (state.fileTreeFilter && state.fileTreeFilter.trim()) {
      renderFileTree();
    }
    if (state.tocFilter && state.tocFilter.trim()) {
      applyTocFilter(state.tocFilter);
    }
  }

  // ── 繁／簡顯示 (Display Script) ───────────────────────────
  //
  // 經文與介面原文都是繁體；簡體顯示由 i18n/display-script.js 在瀏覽器端
  // 即時轉換畫面文字（保留原文，切回繁體可逐字還原）。這裡負責偏好、
  // 按鈕狀態、首次自動切換提示，以及與搜尋的銜接。

  function isHansDisplay() {
    return state.displayScript === 'hans';
  }

  /** 搜尋 API 的 variants 參數：字組比對開啟時為 '1'。 */
  function variantsParam() {
    return s2tQueryEnabled() ? '1' : '0';
  }

  /**
   * 搜尋是否以簡繁字組比對（i18n/search-variants.js）。簡體顯示時一律開啟：
   * 畫面是簡體，使用者自然會輸入簡體，而經文多為繁體；繁體顯示時由
   * 「簡繁字形一併比對」設定（autoS2T）決定，關閉時為字面比對。
   */
  function s2tQueryEnabled() {
    return !!state.autoS2T || isHansDisplay();
  }

  /** 目前介面語系，用於 i18n 與日期格式。 */
  function activeLocale() {
    return isHansDisplay() ? 'zh-CN' : 'zh-TW';
  }

  function i18nT(key, params) {
    return window.mdI18n ? window.mdI18n.t(key, params) : key;
  }

  // 動態載入的檔案（md-worker、OpenCC）用全站指紋：頁面上各檔的 ?v= 是各自的內容雜湊，
  // 借 app.js 的會對不上。全站指紋伺服器與 Service Worker 都認得。
  function assetVersionQuery() {
    const cfg = window.__APP_CONFIG__ || {};
    if (cfg.assetVersion) return `?v=${encodeURIComponent(cfg.assetVersion)}`;
    const el = document.querySelector('script[src*="app.js"]');
    const m = el && (el.getAttribute('src') || '').match(/[?&]v=([^&]+)/);
    return m ? `?v=${m[1]}` : '';
  }

  function markDisplayScriptReady() {
    document.documentElement.setAttribute('data-t2s-ready', '1');
  }

  function updateDisplayScriptUI() {
    const root = document.documentElement;
    root.setAttribute('lang', isHansDisplay() ? 'zh-Hans' : 'zh-TW');
    root.setAttribute('data-display-script', state.displayScript);
    if (window.mdI18n) {
      window.mdI18n.setLocale(activeLocale());
      window.mdI18n.apply(document);
    }
    const group = $('settingDisplayScriptGroup');
    if (group) {
      $$('.segment-btn', group).forEach(btn => {
        btn.classList.toggle('active', btn.getAttribute('data-value') === state.displayScript);
      });
    }
    updateUserMenuScript();
  }

  /**
   * 內文區是否有「轉換後才產生、沒有原文紀錄」的文字節點。
   *
   * 搜尋高亮會把文字節點切開再組回去，新節點只拿得到簡體字，切回繁體時
   * 無法逐字還原。偵測到這種節點就重新渲染目前檔案，確保繁體與原文一致。
   * 圖表（.mermaid-container 內的 Pele SVG）本來就不轉換，裡面的簡體字是原文，
   * 不算數，否則圖表含簡體字時每次切回繁體都會整篇重渲染。
   */
  function contentHasUnrestorableText() {
    const ds = window.mdDisplayScript;
    const body = $('markdownBody');
    const sv = window.mdSearchVariants;
    if (!ds || !body || !sv) return false;
    const walker = document.createTreeWalker(body, NodeFilter.SHOW_TEXT, null);
    let n;
    while ((n = walker.nextNode())) {
      if (ds.originalText(n) === n.data && sv.hasSimplified(n.data) &&
          !(n.parentElement && n.parentElement.closest('code, pre, .katex, .mermaid, .mermaid-container, .pele'))) {
        return true;
      }
    }
    return false;
  }

  function rerenderCurrentFile() {
    const file = state.currentFile;
    if (!file) return;
    const scroller = $('content');
    const top = scroller ? scroller.scrollTop : 0;
    Promise.resolve(openFile(file))
      .then(() => { if (scroller) scroller.scrollTop = top; })
      .catch(err => log.error('重新渲染失敗', err));
  }

  /**
   * 套用繁簡顯示。
   * @param {'hant'|'hans'} script
   * @param {boolean} [saveToLocalStorage=true]
   * @param {{ announce?: boolean }} [opts] - announce：完成後顯示 Toast
   * @returns {Promise<boolean>} 是否成功套用（簡體元件載入失敗時回傳 false，畫面維持繁體）
   */
  async function applyDisplayScript(script, saveToLocalStorage = true, opts) {
    opts = opts || {};
    const next = normalizeDisplayScript(script) || 'hant';
    const ds = window.mdDisplayScript;
    state.displayScript = next;
    if (saveToLocalStorage) storage.set(STORAGE_KEYS.DISPLAY_SCRIPT, next);

    if (next === 'hans') {
      try {
        if (!ds) throw new Error('display-script.js 未載入');
        await ds.load(`vendor/opencc/t2cn.js${assetVersionQuery()}`);
        // 下載期間使用者又切回繁體
        if (state.displayScript !== 'hans') return false;
        updateDisplayScriptUI();
        if (!ds.isActive()) ds.enable(document.documentElement);
      } catch (err) {
        log.warn('簡體轉換元件載入失敗，暫以繁體顯示', err);
        // 只退回畫面，不改寫偏好：下次進站仍會再試
        state.displayScript = 'hant';
        updateDisplayScriptUI();
        markDisplayScriptReady();
        showToast(i18nT('script.loadFailed', { error: err.message || String(err) }), 'error');
        return false;
      }
    } else {
      let needRerender = false;
      if (ds && ds.isActive()) {
        needRerender = contentHasUnrestorableText();
        ds.disable(document.documentElement);
      }
      updateDisplayScriptUI();
      if (needRerender) rerenderCurrentFile();
    }

    markDisplayScriptReady();
    if (opts.announce) showToast(i18nT('script.switched'), 'success');
    return true;
  }

  function dismissDisplayScriptNotice() {
    const el = document.getElementById('displayScriptNotice');
    const btn = $('userMenuBtn');
    if (btn) btn.classList.remove('pulse');
    if (!el) return;
    if (el._timer) clearTimeout(el._timer);
    el.classList.remove('show');
    setTimeout(() => el.remove(), 220);
  }

  /**
   * 首次依瀏覽器語言自動切換為簡體時，在右上角選單按鈕下方顯示提示，
   * 告訴使用者為何是簡體、以及如何切回。只在自動切換的那一次出現。
   */
  function showDisplayScriptNotice() {
    const btn = $('userMenuBtn');
    if (!btn || document.getElementById('displayScriptNotice')) return;

    const el = document.createElement('div');
    el.id = 'displayScriptNotice';
    el.className = 'display-script-notice';
    el.setAttribute('role', 'status');
    el.setAttribute('aria-live', 'polite');
    // 字串已依語系取自 i18n 表，不需再轉換
    el.setAttribute('data-no-t2s', '');

    const title = document.createElement('div');
    title.className = 'display-script-notice-title';
    title.textContent = i18nT('script.autoNotice.title');
    const body = document.createElement('div');
    body.className = 'display-script-notice-body';
    body.textContent = i18nT('script.autoNotice.body', { label: i18nT('script.toggle.label') });
    const actions = document.createElement('div');
    actions.className = 'display-script-notice-actions';
    const ok = document.createElement('button');
    ok.type = 'button';
    ok.className = 'display-script-notice-dismiss';
    ok.textContent = i18nT('script.autoNotice.dismiss');
    ok.addEventListener('click', dismissDisplayScriptNotice);
    actions.appendChild(ok);
    el.append(title, body, actions);
    document.body.appendChild(el);

    // 對齊按鈕：提示框貼齊視窗右側，箭頭指向按鈕中央
    const r = btn.getBoundingClientRect();
    const right = Math.max(8, Math.round(window.innerWidth - r.right - 4));
    el.style.top = `${Math.round(r.bottom + 10)}px`;
    el.style.right = `${right}px`;
    const arrowRight = Math.round(window.innerWidth - (r.left + r.width / 2) - right - 6);
    el.style.setProperty('--notice-arrow-right', `${Math.max(10, arrowRight)}px`);

    btn.classList.add('pulse');
    requestAnimationFrame(() => el.classList.add('show'));
    el._timer = setTimeout(dismissDisplayScriptNotice, 15000);
  }

  function initDisplayScript() {
    const group = $('settingDisplayScriptGroup');
    if (group) {
      $$('.segment-btn', group).forEach(b => {
        b.addEventListener('click', () => {
          const v = normalizeDisplayScript(b.getAttribute('data-value'));
          if (v && v !== state.displayScript) {
            dismissDisplayScriptNotice();
            applyDisplayScript(v, true, { announce: true });
          }
        });
      });
    }

    updateDisplayScriptUI();
    if (isHansDisplay()) {
      applyDisplayScript('hans', false).then(ok => {
        if (ok && displayScriptAutoSelected) showDisplayScriptNotice();
      });
    } else {
      markDisplayScriptReady();
    }
  }

  // ═══════════════════════════════════════════════════════════
  // §14b LIBRARY SYNC（書籤與歷程跨裝置同步） → 已搬到 library-sync-client.js（2026-12）
  // ═══════════════════════════════════════════════════════════
  // 這裡只留轉接：第一次用到才建立，需要的工具從這裡傳進去，呼叫端不用改。
  // librarySnap 最近閱讀清單也會改，留在這裡宣告、傳進去。
  let _librarySyncClientMod = null;
  function librarySyncClientMod() {
    if (!_librarySyncClientMod) _librarySyncClientMod = window.MdwLibrarySyncClient.create({ $, HL, STORAGE_KEYS, accountApi, activeLocale, ensureBookmarksForHighlights, highlightFromWire, librarySnap, log, renderBookmarksList, renderRecentFilesList, safeJsonParse, scheduleHighlightPaint, showToast, state, storage, updateBookmarkButtonUI });
    return _librarySyncClientMod;
  }
  function syncMeta(...args) { return librarySyncClientMod().syncMeta(...args); }
  function persistLibrary(...args) { return librarySyncClientMod().persistLibrary(...args); }
  function persistHighlightReview(...args) { return librarySyncClientMod().persistHighlightReview(...args); }
  function renderSyncStatus(...args) { return librarySyncClientMod().renderSyncStatus(...args); }
  function onLibraryAccountChange(...args) { splitMod().onAccountChange(args[0]); readMapSyncMod().onAccountChange(args[0]); return librarySyncClientMod().onLibraryAccountChange(...args); }
  async function finishLibrarySyncBeforeLogout(...args) { await readMapSyncMod().finishBeforeLogout(); return librarySyncClientMod().finishLibrarySyncBeforeLogout(...args); }
  function setupLibrarySync(...args) { readMapSyncMod().setup(); return librarySyncClientMod().setupLibrarySync(...args); }
  // 每一篇的進度跟著帳號走 → read-map-sync.js
  let _readMapSyncMod = null;
  function readMapSyncMod() {
    if (!_readMapSyncMod) _readMapSyncMod = window.MdwReadMapSync.create({ accountApi, log, isSingleUser: () => state.isSingleUser, onChange: () => { annotateTocProgress($('markdownBody')); renderHomePaths(); } });
    return _readMapSyncMod;
  }

  const librarySnap = { b: new Map(), h: new Map(), l: new Map() };
  // ═══════════════════════════════════════════════════════════
  // §15 RECENT FILES／§17 BOOKMARKS → 已搬到 library-lists.js（2026-12）
  // ═══════════════════════════════════════════════════════════
  // 這裡只留轉接：第一次用到才建立，需要的工具從這裡傳進去，呼叫端不用改。
  let _libraryListsMod = null;
  function libraryListsMod() {
    if (!_libraryListsMod) _libraryListsMod = window.MdwLibraryLists.create({ $, HL, activeLocale, buildHighlightTextIndex, confirmRemoveBookmarkHighlights, isLibraryOpen, isVirtualMode, librarySnap, libraryUi, log, persistLibrary, removeHighlightsOfFiles, renderHomeContinue, renderLibrary, showToast, state, updateLibraryCount, updateReaderFooterFav });
    return _libraryListsMod;
  }
  function addRecentFile(...args) { return libraryListsMod().addRecentFile(...args); }
  function resolveBookmarkLine(...args) { return libraryListsMod().resolveBookmarkLine(...args); }
  function updateRecentProgress(...args) { return libraryListsMod().updateRecentProgress(...args); }
  function renderRecentFilesList(...args) { return libraryListsMod().renderRecentFilesList(...args); }
  function toggleBookmark(...args) { return libraryListsMod().toggleBookmark(...args); }
  function updateBookmarkButtonUI(...args) { return libraryListsMod().updateBookmarkButtonUI(...args); }
  function renderBookmarksList(...args) { return libraryListsMod().renderBookmarksList(...args); }
  function rememberDocTitle(...args) { return libraryListsMod().rememberDocTitle(...args); }

  // ═══════════════════════════════════════════════════════════
  // §16 TOAST NOTIFICATIONS → 已搬到 toast.js（2026-12）
  // ═══════════════════════════════════════════════════════════
  // 這裡只留轉接，全站呼叫 showToast() 的地方不用改。
  const TOAST_ACTION_MIN_MS = window.MdwToast.TOAST_ACTION_MIN_MS;
  function showToast(msg, type, duration, opts) { return window.MdwToast.showToast(msg, type, duration, opts); }
  function layoutToastStack() { return window.MdwToast.layoutToastStack(); }


  // ═══════════════════════════════════════════════════════════
  // §17b HIGHLIGHTS（劃重點：朱筆底線，隸屬書籤） → 已搬到 highlight-ui.js（2026-12）
  // ═══════════════════════════════════════════════════════════
  // 這裡只留轉接：第一次用到才建立，需要的工具從這裡傳進去，呼叫端不用改。
  // HL、HL_COLOR_NAMES 這裡也會用，留在這裡宣告、傳進去。
  // 點已劃線處叫出的彈窗由 setupSelectionPopup 用 setHlShowEditPopup() 交給它。
  let _highlightUiMod = null;
  function highlightUiMod() {
    if (!_highlightUiMod) _highlightUiMod = window.MdwHighlightUi.create({ $, HL, HL_COLOR_NAMES, STORAGE_KEYS, TOAST_ACTION_MIN_MS, a11yAnnounce, accountsEnabled, activeLocale, closeLibrary, closeMobileSidebars, escHtml, fallbackCopy, hlRt, isHansDisplay, isLibraryOpen, isMobileBrowser, isVirtualMode, libraryUi, log, noteFilterActive, noteFilterOk, noteUi, notesChanged, openAccountAuth, openFile, openLibrary, persistLibrary, renderBookmarksList, renderLibrary, saveLibraryPrefs, schedulePassageMarks, scrollToLine, setupNotesPanel, showToast, state, storage, syncMeta, ttsScheduleRepaint, updateBookmarkButtonUI });
    return _highlightUiMod;
  }
  function hlSupported(...args) { return highlightUiMod().hlSupported(...args); }
  function highlightFromWire(...args) { return highlightUiMod().highlightFromWire(...args); }
  function highlightsOf(...args) { return highlightUiMod().highlightsOf(...args); }
  function isLibraryFileMissing(...args) { return highlightUiMod().isLibraryFileMissing(...args); }
  function ensureBookmarksForHighlights(...args) { return highlightUiMod().ensureBookmarksForHighlights(...args); }
  function confirmRemoveBookmarkHighlights(...args) { return highlightUiMod().confirmRemoveBookmarkHighlights(...args); }
  function removeHighlightsOfFiles(...args) { return highlightUiMod().removeHighlightsOfFiles(...args); }
  function reconcileMovedLibraryFiles(...args) { return highlightUiMod().reconcileMovedLibraryFiles(...args); }
  function buildHighlightTextIndex(...args) { return highlightUiMod().buildHighlightTextIndex(...args); }
  function hlRangeOf(...args) { return highlightUiMod().hlRangeOf(...args); }
  function hlOffsetOf(...args) { return highlightUiMod().hlOffsetOf(...args); }
  function nudgeHighlightRepaint(...args) { return highlightUiMod().nudgeHighlightRepaint(...args); }
  function scheduleHighlightPaint(...args) { return highlightUiMod().scheduleHighlightPaint(...args); }
  function flashHighlight(...args) { return highlightUiMod().flashHighlight(...args); }
  function createHighlightFromRange(...args) { return highlightUiMod().createHighlightFromRange(...args); }
  function recolorHighlight(...args) { return highlightUiMod().recolorHighlight(...args); }
  function removeHighlight(...args) { return highlightUiMod().removeHighlight(...args); }
  function copyHighlightText(...args) { return highlightUiMod().copyHighlightText(...args); }
  function openHighlightInReader(...args) { return highlightUiMod().openHighlightInReader(...args); }
  function libraryHighlightsHtml(...args) { return highlightUiMod().libraryHighlightsHtml(...args); }
  function handleHighlightLibraryClick(...args) { return highlightUiMod().handleHighlightLibraryClick(...args); }
  function hasNote(...args) { return highlightUiMod().hasNote(...args); }
  function highlightMatches(...args) { return highlightUiMod().highlightMatches(...args); }
  function canWriteNotes(...args) { return highlightUiMod().canWriteNotes(...args); }
  function askLoginForNotes(...args) { return highlightUiMod().askLoginForNotes(...args); }
  function findHighlight(...args) { return highlightUiMod().findHighlight(...args); }
  function noteUseSheet(...args) { return highlightUiMod().noteUseSheet(...args); }
  function paintedRangeOf(...args) { return highlightUiMod().paintedRangeOf(...args); }
  function openNoteEditor(...args) { return highlightUiMod().openNoteEditor(...args); }
  function decorateNoteToc(...args) { return highlightUiMod().decorateNoteToc(...args); }
  function myNotesSearchHtml(...args) { return highlightUiMod().myNotesSearchHtml(...args); }
  function setupHighlights(...args) { return highlightUiMod().setupHighlights(...args); }
  function setHlShowEditPopup(...args) { return highlightUiMod().setHlShowEditPopup(...args); }

  const HL = window.MdwHighlights;
  const HL_COLOR_NAMES = { r: '朱', y: '黃', g: '綠', b: '藍' };
  const hlRt = {
    painted: [],          // [{ id, range }] 目前畫在畫面上的劃線
    timer: null,
    observer: null,
    observed: null,
    flashId: null,
    lost: safeJsonParse(STORAGE_KEYS.HIGHLIGHTS_LOST, {}) || {}
  };
  const noteUi = { el: null, id: null, mode: 'card', drafts: new Map(), tip: null, tipTimer: null, ro: null, layoutTimer: null, tocKey: '' };
  // ═══════════════════════════════════════════════════════════
  // §17b 本篇筆記側欄／§21.7 書籤與歷程抽屜 → 已搬到 notes-panel.js（2026-12）
  // ═══════════════════════════════════════════════════════════
  // 這裡只留轉接：第一次用到才建立，需要的工具從這裡傳進去，呼叫端不用改。
  // notesPanel、SIDE_TABS、libraryUi 其他地方也會用，留在這裡宣告（含啟動時讀回上次的分頁），傳進去。
  let _notesPanelMod = null;
  function notesPanelMod() {
    if (!_notesPanelMod) _notesPanelMod = window.MdwNotesPanel.create({ notesTarget: () => splitMod().notesTarget(), notesTitle: () => splitMod().notesTitle(), $, $$, HL, SIDE_TABS, STORAGE_KEYS, TOAST_ACTION_MIN_MS, confirmRemoveBookmarkHighlights, escHtml, findHighlight, flashHighlight, handleHighlightLibraryClick, hasNote, highlightMatches, highlightsOf, hlRt, isLibraryFileMissing, isMobileBrowser, isTtsTypingTarget, libraryHighlightsHtml, libraryUi, noteFilterActive, noteFilterKey, noteFilterNotesOnly, noteFilterOk, noteUi, noteUseSheet, notesPanel, notesPanelWidth, openFile, openHighlightInReader, openNoteEditor, paintedRangeOf, persistLibrary, removeHighlightsOfFiles, renderBookmarksList, renderOfflinePane, renderOfflinePanes, renderRecentFilesList, renderSyncStatus, restoreReadProgress, scheduleHighlightPaint, scrollToLine, showToast, state, storage, toggleDictSidebar, toggleNoteFilterNotes, updateBookmarkButtonUI });
    return _notesPanelMod;
  }
  function notesPanelAllowed(...args) { return notesPanelMod().notesPanelAllowed(...args); }
  function notesChanged(...args) { return notesPanelMod().notesChanged(...args); }
  function setTabCount(...args) { return notesPanelMod().setTabCount(...args); }
  function openSidePanel(...args) { return notesPanelMod().openSidePanel(...args); }
  function toggleNotesPanel(...args) { return notesPanelMod().toggleNotesPanel(...args); }
  function setupNotesPanel(...args) { return notesPanelMod().setupNotesPanel(...args); }
  function saveLibraryPrefs(...args) { return notesPanelMod().saveLibraryPrefs(...args); }
  function isLibraryDrawerOpen(...args) { return notesPanelMod().isLibraryDrawerOpen(...args); }
  function isLibraryOpen(...args) { return notesPanelMod().isLibraryOpen(...args); }
  function updateLibraryCount(...args) { return notesPanelMod().updateLibraryCount(...args); }
  function libraryFolderOf(...args) { return notesPanelMod().libraryFolderOf(...args); }
  function libraryTitleOf(...args) { return notesPanelMod().libraryTitleOf(...args); }
  function libraryProgressPct(...args) { return notesPanelMod().libraryProgressPct(...args); }
  function renderLibrary(...args) { return notesPanelMod().renderLibrary(...args); }
  function renderNotesPanel(...args) { return notesPanelMod().renderNotesPanel(...args); }
  function openLibrary(...args) { return simpleModeMod().isOn() ? simpleModeMod().openView(args[0]) : notesPanelMod().openLibrary(...args); }
  function closeLibrary(...args) { return notesPanelMod().closeLibrary(...args); }
  function setupLibrary(...args) { return notesPanelMod().setupLibrary(...args); }

  const notesPanel = { open: false, wantOpen: false, tab: 'notes', q: '', raf: 0, scrollRaf: 0, here: null, key: '' };
  const SIDE_TABS = ['notes', 'bookmarks', 'recent', 'offline'];
  try { const t = localStorage.getItem('mdw-side-tab-v1'); if (SIDE_TABS.includes(t)) notesPanel.tab = t; } catch (_) { /* 私密模式 */ }
  // ═══════════════════════════════════════════════════════════
  // §17c READ ALOUD（朗讀：TTS 播放器） → 已搬到 tts-player.js（2026-12）
  // ═══════════════════════════════════════════════════════════
  // 這裡只留轉接：第一次用到才建立，需要的工具從這裡傳進去，呼叫端不用改。
  // ttsRt 帳號程式也會用，留在這裡宣告；window.mdwTts（心智圖朗讀用）也留在這裡，載入時就要有。
  let _ttsPlayerMod = null;
  function ttsPlayerMod() {
    if (!_ttsPlayerMod) _ttsPlayerMod = window.MdwTtsPlayer.create({ $, isHtmlPage, STORAGE_KEYS, TOAST_ACTION_MIN_MS, animateOut, buildHighlightTextIndex, cancelLeave, closeLibrary, escHtml, hlOffsetOf, hlRangeOf, hlSupported, isHansDisplay, isLeaving, isLibraryDrawerOpen, isPhoneOrTablet, isVirtualizedFile, createHighlightFromRange, listenNextAfter, listenOnFinish, listenOnPlay, listenPlay, loadAdminScripts, log, nudgeHighlightRepaint, openAccountAuth, openFile, openLibrary, openListenView, placeUnder, scrollToLine, setTabCount, setupFolderView, setupListen, setupStateCards, showToast, smoothBehavior, state, storage, ttsAdminApi, ttsRt });
    return _ttsPlayerMod;
  }
  function ttsPrefs(...args) { return ttsPlayerMod().ttsPrefs(...args); }
  function ttsVoice(...args) { return ttsPlayerMod().ttsVoice(...args); }
  function ttsRate(...args) { return ttsPlayerMod().ttsRate(...args); }
  function ttsAnnounce(...args) { return ttsPlayerMod().ttsAnnounce(...args); }
  function trimTtsVoiceName(...args) { return ttsPlayerMod().trimTtsVoiceName(...args); }
  function refreshTtsStatus(...args) { return ttsPlayerMod().refreshTtsStatus(...args); }
  function ttsEnabled(...args) { return ttsPlayerMod().ttsEnabled(...args); }
  function ttsUnlock(...args) { return ttsPlayerMod().ttsUnlock(...args); }
  function ttsSetStartMode(...args) { return ttsPlayerMod().ttsSetStartMode(...args); }
  function ttsStartFromLine(...args) { return ttsPlayerMod().ttsStartFromLine(...args); }
  function ttsStartFromSelection(...args) { return ttsPlayerMod().ttsStartFromSelection(...args); }
  function ttsResumeFromHome(...args) { return ttsPlayerMod().ttsResumeFromHome(...args); }
  function renderHomeResume(...args) { return ttsPlayerMod().renderHomeResume(...args); }
  function ttsTogglePlay(...args) { return ttsPlayerMod().ttsTogglePlay(...args); }
  function ttsStop(...args) { return ttsPlayerMod().ttsStop(...args); }
  function ttsResumeAfterLogin(...args) { return ttsPlayerMod().ttsResumeAfterLogin(...args); }
  function ttsScheduleRepaint(...args) { return ttsPlayerMod().ttsScheduleRepaint(...args); }
  function renderTtsBar(...args) { return ttsPlayerMod().renderTtsBar(...args); }
  function ttsPassageFromRange(...args) { return ttsPlayerMod().ttsPassageFromRange(...args); }
  function ttsOfflineCounts(...args) { return ttsPlayerMod().ttsOfflineCounts(...args); }
  function ttsClearAllOffline(...args) { return ttsPlayerMod().ttsClearAllOffline(...args); }
  function schedulePassageMarks(...args) { return ttsPlayerMod().schedulePassageMarks(...args); }
  function offlineCount(...args) { return ttsPlayerMod().offlineCount(...args); }
  function renderOfflinePanes(...args) { return ttsPlayerMod().renderOfflinePanes(...args); }
  function renderOfflinePane(...args) { return ttsPlayerMod().renderOfflinePane(...args); }
  function setupOfflinePassages(...args) { return ttsPlayerMod().setupOfflinePassages(...args); }
  function isTtsTypingTarget(...args) { return ttsPlayerMod().isTtsTypingTarget(...args); }
  function setupTts(...args) { return ttsPlayerMod().setupTts(...args); }

  const ttsRt = {
    status: null,          // /api/tts/status 的回應；null＝還沒問過
    statusAt: 0,
    audio: null,
    unlocked: false,
    token: 0,              // 每次開始新的朗讀自增，過期的非同步回應據此丟棄；也是送給伺服器的 gen
    listener: '',          // 這個分頁的隨機 id：伺服器據此知道哪些排隊的句子是誰要的（換音色時撤掉舊的）
    ctl: null,             // 目前 token 的 AbortController：換 token 就中斷還在等的 /api/tts/speak
    active: false,         // 播放器是否開著（含暫停）
    playing: false,        // 使用者要不要它播（暫停＝false）
    path: null, title: '',
    items: [],             // 句子（含 skip），依序；可跨章累加
    pos: -1,               // 目前句在 items 的索引
    endIndex: -1,          // 選取朗讀的最後一句（含）；-1＝沒有固定終點
    stopLevel: null,       // 「朗讀本節」：遇到層級 ≤ 這個值的標題就停；null＝讀到底
    chapter: null,         // { i, count, more, nextOffset }：下一批句子從哪裡要
    loadingMore: null,
    waiting: false,        // 目前句在生成中
    error: null,           // 目前句失敗的訊息
    selFrom: -1, selTo: -1, // 使用者實際選的句子（其餘是補讀的）
    flags: null,
    userScrollAt: 0,
    gapTimer: null,
    lastRange: null,
    paintTimer: null,
    prefs: null
  };
  window.mdwTts = {
    enabled: () => ttsEnabled(),
    async read(file, line, stopLine) {
      if (!ttsEnabled() || !line) return false;
      ttsUnlock(); // 要在點擊當下解鎖音訊（iOS），換檔之前先做
      if (file && file !== state.currentFile) await openFile(file, line);
      ttsSetStartMode('mindmap');
      ttsStartFromLine(line, false, stopLine > line ? { stopLine } : undefined);
      return true;
    },
    toggle: () => ttsTogglePlay(),
    isPlaying: () => !!ttsRt.playing,
    stop: () => ttsStop(),
  };
  // ═══════════════════════════════════════════════════════════
  // §17b2 今日複習（首頁複習卡） → review-cards.js（2026-12）
  // ═══════════════════════════════════════════════════════════
  // 這裡只留轉接：第一次用到才建立。聽這句＝打開原文、朗讀那一句（朗讀要在點擊當下解鎖音訊，換檔之前先做）。
  async function listenHighlight(h) {
    if (!h || !ttsEnabled()) return false;
    ttsUnlock();
    hlRt.flashId = h.id;
    if (h.filePath !== state.currentFile) await openFile(h.filePath, h.line);
    else scrollToLine(h.line);
    ttsSetStartMode('sentence');
    ttsStartFromLine(h.line, false, { one: true });
    return true;
  }
  let _reviewCardsMod = null;
  function reviewCardsMod() {
    if (!_reviewCardsMod) _reviewCardsMod = window.MdwReviewCards.create({ $, STORAGE_KEYS, TOAST_ACTION_MIN_MS, a11yAnnounce, accountsEnabled, escHtml, hlRt, libraryTitleOf, listenHighlight, openAccountAuth, openHighlightInReader, persistHighlightReview, showToast, state, storage, ttsEnabled });
    return _reviewCardsMod;
  }
  function renderHomeReview(...args) { return reviewCardsMod().renderHomeReview(...args); }
  function closeReviewFocus(...args) { return reviewCardsMod().closeReviewFocus(...args); }

  // ═══════════════════════════════════════════════════════════
  // §17e FOLDER OVERVIEW（資料夾總覽） → 已搬到 folder-view.js（2026-12）
  // ═══════════════════════════════════════════════════════════
  // 這裡只留轉接：第一次用到才建立，需要的工具從這裡傳進去，呼叫端不用改。
  let _folderViewMod = null;
  function folderViewMod() {
    if (!_folderViewMod) _folderViewMod = window.MdwFolderView.create({ $, $$, a11yAnnounce, closeMobileSidebars, escHtml, expandTreeAncestors, fallbackCopy, findTreeRow, goHome, libraryProgressPct, openFile, shareFileUrl, sharePathCode, showToast, state, ttsEnabled, ttsSetStartMode, ttsStartFromLine, ttsUnlock });
    return _folderViewMod;
  }
  function folderIndexName(...args) { return folderViewMod().folderIndexName(...args); }
  function folderDisplayName(...args) { return folderViewMod().folderDisplayName(...args); }
  function folderNode(...args) { return folderViewMod().folderNode(...args); }
  function folderFmtTime(...args) { return folderViewMod().folderFmtTime(...args); }
  function openFolderView(...args) { return folderViewMod().openFolderView(...args); }
  function closeFolderView(...args) { return folderViewMod().closeFolderView(...args); }
  function setupFolderView(...args) { return folderViewMod().setupFolderView(...args); }

  // ═══════════════════════════════════════════════════════════
  // §17f 卷終頁尾 → 已搬到 reader-footer.js（2026-12）
  // ═══════════════════════════════════════════════════════════
  // 這裡只留轉接：第一次用到才建立，需要的工具從這裡傳進去，呼叫端不用改。
  // 下面的「表格欄寬平衡」是閱讀區的版面輔助，不屬於頁尾，留在 app.js。
  let _readerFooterMod = null;
  function readerFooterMod() {
    if (!_readerFooterMod) _readerFooterMod = window.MdwReaderFooter.create({ $, HL, appConfig, currentPageShareUrl, escHtml, fallbackCopy, folderDisplayName, folderFmtTime, folderIndexName, folderNode, highlightsOf, isPhoneOrTablet, libraryUi, log, notesPanelAllowed, openFile, openFolderView, openLibrary, openRandomScripture, openSidePanel, saveLibraryPrefs, showToast, smoothBehavior, state, toggleBookmark, ttsSetStartMode, ttsStartFromLine, wikilinkIndex, fillRelated: (...a) => sutraNamesMod().fillRelated(...a) });
    return _readerFooterMod;
  }
  function goAdjacentDoc(...args) { return readerFooterMod().goAdjacentDoc(...args); }
  function markManualDocNav(...args) { return readerFooterMod().markManualDocNav(...args); }
  function refreshReaderFooter(...args) { return readerFooterMod().refreshReaderFooter(...args); }
  function renderReaderFooter(...args) { return readerFooterMod().renderReaderFooter(...args); }
  function updateReaderFooterFav(...args) { return readerFooterMod().updateReaderFooterFav(...args); }
  function setupReaderFooter(...args) { return readerFooterMod().setupReaderFooter(...args); }

  // ── 表格欄寬平衡 ──────────────────────────────────────────────────────────
  // 瀏覽器的自動表格版面按各欄「不換行時的長度」分配寬度。中文可以在任何字之間換行，
  // 所以一欄若有一大段文字（例：「主題要旨」兩百字），其他短欄（篇次、篇名、所依經文）
  // 會被擠到只剩一個字寬、一字一行。這裡量出每欄最長的字數，短欄給一個固定寬度
  // （字數本身，但不超過上限；上限在 CSS 依螢幕寬度決定），長欄拿剩下的寬度。
  // 各欄長短差不多的表格不動。有合併儲存格的表格不動。
  function tableTextEms(text) {
    let ems = 0;
    for (const ch of String(text || '').replace(/\s+/g, ' ').trim()) {
      ems += /[\u0000-\u024f]/.test(ch) ? 0.55 : 1;
    }
    return ems;
  }

  function tableColumnEms(rows) {
    const cols = [];
    for (const cells of rows) {
      cells.forEach((t, i) => { cols[i] = Math.max(cols[i] || 0, tableTextEms(t)); });
    }
    return cols;
  }

  function balanceTableColumns(container) {
    try {
      if (!container || !container.querySelectorAll) return;
      for (const table of container.querySelectorAll('table')) {
        if (table.dataset.colBalanced) continue;
        table.dataset.colBalanced = '1';
        const trs = Array.from(table.rows || []);
        if (!trs.length) continue;
        if (table.querySelector('td[colspan], th[colspan], td[rowspan], th[rowspan]')) continue;
        const rows = trs.map(tr => Array.from(tr.cells).map(c => c.textContent));
        const ems = tableColumnEms(rows);
        if (ems.length < 2) continue;
        const longest = Math.max(...ems);
        // 只有一欄明顯比其他欄長很多時才需要平衡
        if (longest < 24) continue;
        const head = trs[0];
        ems.forEach((em, i) => {
          if (em * 2 > longest) return; // 長欄：拿剩下的寬度
          const cell = head.cells[i];
          if (!cell) return;
          cell.classList.add('col-fit');
          cell.style.setProperty('--col-em', String(Math.max(1.5, Math.ceil(em * 10) / 10 + 0.2)));
        });
      }
    } catch (_) { /* 版面輔助，失敗就維持瀏覽器預設 */ }
  }

  // ═══════════════════════════════════════════════════════════
  // §17d LISTEN CATALOG（聽經目錄） → 已搬到 listen-view.js（2026-12）
  // ═══════════════════════════════════════════════════════════
  // 這裡只留轉接：第一次用到才建立，需要的工具從這裡傳進去，呼叫端不用改。
  // listenRt 首頁與後台也會讀，留在這裡宣告、傳進去。
  let _listenViewMod = null;
  function listenViewMod() {
    if (!_listenViewMod) _listenViewMod = window.MdwListenView.create({ $, STORAGE_KEYS, a11yAnnounce, escHtml, goHome, httpError, listenRt, loadErrorHtml, offlineCount, openFile, openLibrary, refreshTtsStatus, renderHomeResume, state, storage, ttsAnnounce, ttsEnabled, ttsRate, ttsResumeFromHome, ttsRt, ttsSetStartMode, ttsStartFromLine, ttsUnlock, ttsVoice });
    return _listenViewMod;
  }
  function listenMinutes(...args) { return listenViewMod().listenMinutes(...args); }
  function listenDuration(...args) { return listenViewMod().listenDuration(...args); }
  function listenLoad(...args) { return listenViewMod().listenLoad(...args); }
  function listenOnPlay(...args) { return listenViewMod().listenOnPlay(...args); }
  function listenOnFinish(...args) { return listenViewMod().listenOnFinish(...args); }
  function listenNextAfter(...args) { return listenViewMod().listenNextAfter(...args); }
  function listenPlay(...args) { return listenViewMod().listenPlay(...args); }
  function renderListenView(...args) { return listenViewMod().renderListenView(...args); }
  function openListenView(...args) { return listenViewMod().openListenView(...args); }
  function closeListenView(...args) { return listenViewMod().closeListenView(...args); }
  function setupListen(...args) { return listenViewMod().setupListen(...args); }

  const listenRt = { data: null, error: null, at: 0, loading: null, filter: 'all', open: new Set(), visible: false, lastSave: 0, ready: null, readyKey: '' };
  // ═══════════════════════════════════════════════════════════
  // §18 READ PROGRESS AUTO-SAVE / RESTORE
  // ═══════════════════════════════════════════════════════════
  /**
   * 目前畫面頂端那一行的行號（找不到時為 null）。
   *
   * @param {HTMLElement} content - #content 捲動容器
   * @returns {number|null}
   */
  function topVisibleLine(content) {
    // Find top visible line anchor without layout thrashing
    let currentLine = null;
    if (state.virtual && typeof estimateLineFromScrollTop === 'function') {
      currentLine = estimateLineFromScrollTop();
    } else {
      const anchors = (cachedLineAnchors && cachedLineAnchors.length > 0)
        ? cachedLineAnchors
        : Array.from($$('.line-anchor[data-line]', $('markdownBody')));
      if (anchors.length > 0) {
        const targetTop = content.getBoundingClientRect().top + 20;
        let low = 0, high = anchors.length - 1;
        let bestIdx = -1;
        while (low <= high) {
          const mid = (low + high) >> 1;
          const top = anchors[mid].getBoundingClientRect().top;
          if (top >= targetTop) {
            bestIdx = mid;
            high = mid - 1;
          } else {
            low = mid + 1;
          }
        }
        if (bestIdx !== -1) {
          currentLine = parseInt(anchors[bestIdx].getAttribute('data-line'), 10) || null;
        } else {
          currentLine = parseInt(anchors[anchors.length - 1].getAttribute('data-line'), 10) || null;
        }
      }
    }
    return currentLine;
  }

  let _saveProgressTimer = null;
  function saveReadProgress(filePath) {
    if (!filePath || filePath === state.loadError || !state.autoReadProgress || isHtmlPage(filePath)) return; // 互動網頁自己記（html-page.js）
    if (_saveProgressTimer) clearTimeout(_saveProgressTimer);
    _saveProgressTimer = setTimeout(() => {
      const content = $('content');
      if (!content || filePath === state.loadError) return;

      const currentLine = topVisibleLine(content);

      const progress = {
        filePath,
        scrollTop: content.scrollTop,
        line: currentLine,
        timestamp: Date.now()
      };
      // 對讀的第二篇只記進歷程，不當作「上次讀到哪裡」（那是主頁這一篇）
      if (!splitMod().isPane) storage.setJson(STORAGE_KEYS.LAST_READ_PROGRESS, progress);
      const scrollable = content.scrollHeight - content.clientHeight;
      const pct = scrollable > 0 ? Math.round(Math.min(1, Math.max(0, content.scrollTop / scrollable)) * 100) : 100;
      updateRecentProgress(filePath, pct, currentLine);
    }, 250);
  }

  /**
   * 還原上次的閱讀進度（由 localStorage 的 LAST_READ_PROGRESS 讀取）。
   *
   * 虛擬滾動檔案（大型檔與所有 `dict:` 字典檔）直接 early-return：openFile 已用
   * 絕對行號捲動定位，此時 scrollTop 沒有意義，因為區塊高度是延遲載入的；字典檔
   * 不在主樹的 fileSizes 中，故不可只用檔案大小判斷（否則會補送 scrollTo 破壞剛
   * 完成的跳轉定位）。因此一律走 isVirtualizedFile()。
   *
   * 非虛擬檔案會在 150ms / 500ms 兩個延遲點補正 scrollTop。守衛 token 必須在
   * openFile()「之後」才取得：openFile 本身會遞增 state._openToken，之後任何新開檔
   * 都會使其改變；若在呼叫前取得，token 會與 openFile 剛寫入的值不同而使還原永遠
   * 失效。延遲期間只要 token 變動或 currentFile 已非目標檔案即放棄捲動，且每次都
   * 重新查詢 #content（節點可能已被換掉）。
   *
   * @param {boolean} [force=false] - 「繼續閱讀」按鈕：使用者主動要求，不受自動恢復開關限制
   * @param {{filePath: string, line: ?number, scrollTop: number}|null} [saved=null] - 指定要還原的位置（換主題重新載入用），不讀 localStorage
   * @returns {boolean} 是否已排入還原流程（沒有可還原資料或功能關閉時為 false）
   */
  function restoreReadProgress(force = false, saved = null) {
    if (!force && !state.autoReadProgress) return false;
    const data = saved || storage.getJson(STORAGE_KEYS.LAST_READ_PROGRESS);
    if (!data || !data.filePath) return false;
    try {
      // Pass line for server-side rendering hint, but primarily use scrollTop for precise restoration
      openFile(data.filePath, data.line).then(() => {
        // 虛擬滾動檔案（大型檔與所有 dict: 字典檔）以絕對行號還原，openFile 已經捲動
        // 定位；此時 scrollTop 沒有意義，因為區塊高度是延遲載入的。字典檔不在主樹的
        // fileSizes 中，故不可只用檔案大小判斷（否則會在此對字典檔補送 scrollTo，
        // 破壞剛完成的跳轉定位）。
        if (isVirtualizedFile(data.filePath)) return;
        if (isHtmlPage(data.filePath)) return; // 互動網頁自己回到原位（html-page.js）
        // 於 openFile 完成後才取得 token：openFile 本身會遞增 _openToken，之後任何
        // 新開檔都會使其改變。延遲還原期間若使用者已切換檔案，即不再捲動。
        const restoreToken = state._openToken;
        const content = $('content');
        if (!content || typeof data.scrollTop !== 'number') return;
        setTimeout(() => {
          if (state._openToken !== restoreToken || state.currentFile !== data.filePath) return;
          const c = $('content');
          if (c) c.scrollTo({ top: data.scrollTop, behavior: 'instant' });
        }, 150);
        setTimeout(() => {
          if (state._openToken !== restoreToken || state.currentFile !== data.filePath) return;
          const c = $('content');
          if (!c) return;
          c.scrollTo({ top: data.scrollTop, behavior: 'instant' });
          // Re-save after final scroll position is settled
          saveReadProgress(data.filePath);
        }, 500);
      });
      return true;
    } catch (_) {}
    return false;
  }

  // ═══════════════════════════════════════════════════════════
  // §18.5 USER PREFERENCES BACKUP（匯出與匯入偏好） → 已搬到 prefs-backup.js（2026-12）
  // ═══════════════════════════════════════════════════════════
  // 這裡只留轉接：第一次用到才建立，需要的工具從這裡傳進去，呼叫端不用改。
  let _prefsBackupMod = null;
  function prefsBackupMod() {
    if (!_prefsBackupMod) _prefsBackupMod = window.MdwPrefsBackup.create({ $, HL, HL_COLOR_NAMES, STORAGE_KEYS, activeLocale, applyAutoReadProgress, applyAutoS2T, applyDesktopMaxWidth, applyDisplayScript, applyFontSize, applyHighlightStyle, applyLineHeight, applyMaxWidth, applyTextAlign, applyTheme, ensureBookmarksForHighlights, getTodayDateIso, hasNote, isLibraryFileMissing, isMobileBrowser, legacyMaxWidthValue, loadDictFileSelect, normalizeDesktopMaxWidth, normalizeDisplayScript, persistLibrary, renderBookmarksList, renderMaxWidthControl, renderRecentFilesList, renderTtsBar, saveDictFileOrder, saveDictFileSelect, scheduleHighlightPaint, setSearchMode, showToast, state, storage, ttsPrefs, ttsRt, updateBookmarkButtonUI });
    return _prefsBackupMod;
  }
  function exportUserPreferences(...args) { return prefsBackupMod().exportUserPreferences(...args); }
  function exportLibraryMarkdown(...args) { return prefsBackupMod().exportLibraryMarkdown(...args); }
  function importUserPreferences(...args) { return prefsBackupMod().importUserPreferences(...args); }

  // ═══════════════════════════════════════════════════════════
  // §19 SIDEBAR RESIZE → 已搬到 panel-resize.js（2026-12）
  // ═══════════════════════════════════════════════════════════
  // 這裡只留轉接：第一次用到才建立，需要的工具從這裡傳進去，呼叫端不用改。
  let _panelResizeMod = null;
  function panelResizeMod() {
    if (!_panelResizeMod) _panelResizeMod = window.MdwPanelResize.create({ $, state });
    return _panelResizeMod;
  }
  function notesPanelWidth(...args) { return panelResizeMod().notesPanelWidth(...args); }
  function setupResizeHandle(...args) { return panelResizeMod().setupResizeHandle(...args); }
  function setupDictResizeHandle(...args) { return panelResizeMod().setupDictResizeHandle(...args); }
  function setupNotesResizeHandle(...args) { return panelResizeMod().setupNotesResizeHandle(...args); }
  function syncFooterToggleInputs(...args) { return panelResizeMod().syncFooterToggleInputs(...args); }

  // ═══════════════════════════════════════════════════════════
  // §6.5 MEDIA LIGHTBOX → 已搬到 media-lightbox.js（2026-12，拆檔第一步）
  // ═══════════════════════════════════════════════════════════
  // 燈箱本身不需要 app.js 的內部變數；這裡只留兩個轉接，呼叫端（正文圖片點擊委派、開機綁定）不用改。
  function openMediaLightbox(src, altText) { if (window.openMediaLightbox) window.openMediaLightbox(src, altText); }
  function initMediaLightboxEvents() { if (window.initMediaLightboxEvents) window.initMediaLightboxEvents(); }

  // 科判側欄（kepan-sidebar.js）用：開檔並捲到某行、手機關閉側欄
  window.mdwOpenFile = (filePath, line) => openFile(filePath, line);
  // 心智圖（kepan-mindmap.js）的「分享到這一科」：取某檔某行的短連結
  window.mdwShareFileUrl = (filePath, line) => shareFileUrl(window.location.origin + window.location.pathname, filePath, line);
  window.mdwCloseMobileSidebars = () => closeMobileSidebars();
  // 大檔虛擬捲動時，科判側欄靠這些定位：是否虛擬、畫面頂端是第幾行、捲到某行（會先掛上該段）
  window.mdwIsVirtual = () => isVirtualMode();
  window.mdwVirtualTopLine = () => (isVirtualMode() ? virtualTopLine() : -1);
  window.mdwScrollToLine = line => (isVirtualMode() ? scrollToLineVirtual(line) : scrollToLine(line));

  // 心智圖選字（2026-12-02）：「辭典」在心智圖上面開辭典面板（body.mm-dict 把面板疊到心智圖之上），
  // 關掉辭典就回到心智圖；「到原文」打開該篇、捲到那一科，把同樣的字反白成選取，正文的選字彈窗接手。
  window.mdwDict = {
    available: () => !!$('dictSidebar'),
    isOpen: () => !!state.dictSidebarOpen,
    async lookup(word, opts) {
      const w = stripDictEdgePunct(word);
      if (!w || !$('dictSidebar')) return false;
      if (opts && opts.overMindmap) document.body.classList.add('mm-dict');
      if (!state.dictionaryEnabled) { state.dictionaryEnabled = true; syncDictToggleVisibility(); }
      toggleDictSidebar(true);
      await ensureDictHeadwords();
      await lookupDictWord(w);
      return true;
    },
    close: () => toggleDictSidebar(false),
  };
  function stripDictEdgePunct(t) {
    return String(t || '').trim()
      .replace(/^[「『（("“'‘【《〈`*=_~#\s]+|[」』）)"”'’】》〉`*=_~#\s，、。；：！？!?.,;:]+$/g, '').trim();
  }
  /**
   * 在正文第 line 行起找 text（忽略空白、註腳號），找到就設成選取並捲到畫面中間。
   * 簡體顯示時也試轉成畫面上的字形。找不到傳 false（已捲到該行）。
   */
  function selectTextFrom(line, text) {
    const body = $('markdownBody');
    const want = String(text || '').replace(/[\s　]+/g, '');
    if (!body || !want) return false;
    const start = document.getElementById('L' + line) || anchorAtOrBefore(line);
    if (!start || !body.contains(start)) return false;
    const chars = [], nodes = [];
    const walker = document.createTreeWalker(body, NodeFilter.SHOW_TEXT, {
      acceptNode: n => (n.parentElement && n.parentElement.closest('sup, .footnote-ref, script, style')) ? NodeFilter.FILTER_REJECT : NodeFilter.FILTER_ACCEPT,
    });
    walker.currentNode = start;
    let joined = '', n;
    while ((n = walker.nextNode()) && joined.length < 30000) {
      if (!(start.compareDocumentPosition(n) & Node.DOCUMENT_POSITION_FOLLOWING) && !start.contains(n)) continue;
      const t = n.nodeValue;
      for (let i = 0; i < t.length; i++) {
        if (/[\s　]/.test(t[i])) continue;
        joined += t[i]; chars.push(i); nodes.push(n);
      }
    }
    const tries = [want];
    const ds = window.mdDisplayScript;
    if (isHansDisplay() && ds && ds.isLoaded && ds.isLoaded()) { try { const h = ds.toContent(want); if (h && h !== want) tries.push(h); } catch (_) { /* ignore */ } }
    for (const q of tries) {
      const k = joined.indexOf(q);
      if (k < 0) continue;
      const e = k + q.length - 1;
      const r = document.createRange();
      r.setStart(nodes[k], chars[k]);
      r.setEnd(nodes[e], chars[e] + 1);
      const el = nodes[k].parentElement;
      if (el) el.scrollIntoView({ block: 'center' });
      const sel = window.getSelection();
      sel.removeAllRanges();
      sel.addRange(r);
      return true;
    }
    return false;
  }
  window.mdwRevealText = async (file, line, text) => {
    if (!file || !line) return false;
    if (file !== state.currentFile) await openFile(file, line);
    else if (isVirtualMode()) scrollToLineVirtual(line); else scrollToLine(line);
    // 大檔虛擬捲動、剛開的檔：等該段掛上再找
    for (let i = 0; i < 40; i++) {
      if (document.getElementById('L' + line) || (cachedLineAnchors.length && anchorAtOrBefore(line))) break;
      await new Promise(r => setTimeout(r, 50));
    }
    await new Promise(r => requestAnimationFrame(() => requestAnimationFrame(r)));
    if (window.innerWidth <= 768) closeMobileSidebars();
    const ok = selectTextFrom(line, text);
    if (!ok) showToast('已到這一段，但找不到同樣的字句', 'info');
    return ok;
  };

  // ═══════════════════════════════════════════════════════════
  // §20a 螢幕鍵盤避讓（iPad／iPhone） → 已搬到 keyboard-avoid.js（2026-12）
  // ═══════════════════════════════════════════════════════════
  // 這裡只留轉接：第一次用到才建立，需要的工具從這裡傳進去，呼叫端不用改。
  let _keyboardAvoidMod = null;
  function keyboardAvoidMod() {
    if (!_keyboardAvoidMod) _keyboardAvoidMod = window.MdwKeyboardAvoid.create({  });
    return _keyboardAvoidMod;
  }
  function setupKeyboardAvoidance(...args) { return keyboardAvoidMod().setupKeyboardAvoidance(...args); }

  // ═══════════════════════════════════════════════════════════
  // §20 EVENT LISTENERS (全站事件綁定：鍵盤、側邊欄、搜尋、排序、捲動…)
  //
  // 此區塊原本被誤歸在 §6.5 圖片燈箱之下，導致「找事件綁定」的人
  // 會在燈箱章節裡迷路。setupEventListeners() 長達約 1,270 行，是
  // 全檔最大的單一函式，內容涵蓋側邊欄切換、搜尋排序、檔案排序、
  // 捲動監聽、快捷鍵等數十個獨立綁定。與燈箱唯一的關聯只有第一行
  // 的 initMediaLightboxEvents()。
  //
  // 尾端巢狀宣告了 openUserSettingsOverlay()（§21 的入口），
  // 因為它與這裡的偏好設定事件綁定共用同一批元素查詢。
  // ═══════════════════════════════════════════════════════════

  function setupEventListeners() {
    initMediaLightboxEvents();

    // ── 黏性科判列換高度時，剛跳到的那一行重新讓開它 ──
    const stickyBar = $('kepanBar');
    const contentEl0 = $('content');
    if (stickyBar && contentEl0 && typeof ResizeObserver === 'function') {
      let lastInset = -1;
      new ResizeObserver(() => {
        const inset = stickyTopInset(contentEl0);
        if (inset === lastInset) return;
        lastInset = inset;
        const j = lastLineJump;
        if (!j || Date.now() - j.at > 1500 || !j.el.isConnected || isVirtualMode()) return;
        safeScrollToElement(j.el, contentEl0, 'start');
      }).observe(stickyBar);
      const cancelJump = () => { lastLineJump = null; };
      ['wheel', 'touchstart', 'keydown', 'mousedown'].forEach(ev => contentEl0.addEventListener(ev, cancelJump, { passive: true }));
    }

    // ── Social share preview image fallback ──
    // （預覽圖在後台 SEO 頁，後台 HTML 延遲載入：放回頁面後再綁）
    adminDom().onReady(() => {
      const ogImg = $('ogPreviewImg') || document.getElementById('ogPreviewImg');
      if (ogImg) ogImg.addEventListener('error', () => { ogImg.src = '/icon-512.png'; }, { once: true });
    });

    // ── Sidebar toggle ──
    $('sidebarToggle').addEventListener('click', () => {
      const sidebar = $('sidebar');
      const isNarrow = isMobileBrowser() || window.innerWidth <= 768;
      const willOpen = sidebar.classList.contains('collapsed');
      sidebar.classList.toggle('collapsed');
      state.sidebarCollapsed = sidebar.classList.contains('collapsed');
      if (isTabletPortrait()) storage.set(TABLET_SIDEBAR_KEY, state.sidebarCollapsed ? 'closed' : 'open');
      // Mutual exclusion on mobile: if opening left sidebar, close right dictionary
      if (willOpen && isNarrow && state.dictSidebarOpen) {
        toggleDictSidebar(false);
      }
      updateSidebarBackdrop();
    });

    // ── Mobile: Backdrop click to close open sidebars ──
    $('sidebarBackdrop')?.addEventListener('click', () => {
      closeMobileSidebars();
    });

    // ── Logo / site name → go home ──
    document.querySelector('.app-logo')?.addEventListener('click', () => {
      goHome();
    });

    // ── Mobile: Close sidebars when clicking content area ──
    // 用捕獲階段（capture）：先收側欄，再讓按鈕自己的處理器執行。若在冒泡階段收，
    // 首頁「瀏覽全部經目」「在經藏中搜尋」剛打開側欄，事件冒泡上來又立刻被收掉，
    // 手機上看起來就是點了沒反應。
    $('content').addEventListener('click', () => {
      if (isMobileBrowser() || window.innerWidth <= 768) {
        closeMobileSidebars();
      }
    }, true);

    // ── Mobile & Desktop: Window resize / orientation change sync ──
    window.addEventListener('resize', debounce(() => {
      const isNarrow = isMobileBrowser() || window.innerWidth <= 768;
      if (isNarrow) {
        const leftOpen = !$('sidebar')?.classList.contains('collapsed');
        const rightOpen = state.dictSidebarOpen && !$('dictSidebar')?.classList.contains('collapsed');
        if (leftOpen && rightOpen) {
          toggleDictSidebar(false);
        }
      }
      updateSidebarBackdrop();
    }, 150));

    // ── Sidebar tabs ──
    $$('.sidebar-tab').forEach((tab) => {
      tab.addEventListener('click', () => {
        const tabName = tab.getAttribute('data-tab');
        $$('.sidebar-tab').forEach((t) => t.classList.remove('active'));
        tab.classList.add('active');
        $$('.sidebar-panel').forEach((p) => p.classList.remove('active'));
        const panel = document.querySelector(`.sidebar-panel[data-panel="${tabName}"]`);
        if (panel) panel.classList.add('active');
        state.sidebarTab = tabName;

        // Auto-focus search input
        if (tabName === 'search') {
          setTimeout(() => $('globalSearchInput').focus(), 100);
        }

        // When the TOC tab is opened, recenter/refresh on the active heading.
        // While hidden, scrollTop/scrollIntoView writes are no-ops; defer until after layout.
        if (tabName === 'toc') {
          requestAnimationFrame(() => {
            if (isVirtualMode()) {
              const v = state.virtual;
              const ni = (v && v._activeTocNode >= 0) ? v._activeTocNode : 0;
              centerTocOnNode(ni);
            } else if (state.refreshScrollSpy) {
              state.refreshScrollSpy(true);
            }
          });
        }
      });
    });

    // ── File Sort Dropdown ──
    $('fileSortBtn').addEventListener('click', (e) => {
      e.stopPropagation();
      $('fileSortDropdown').classList.toggle('open');
      searchListPart('searchSortDropdown').classList.remove('open');
    });
    $$('.sort-option', $('fileSortDropdown')).forEach(opt => {
      opt.addEventListener('click', () => {
        const sort = opt.getAttribute('data-sort');
        state.fileSort = sort;
        // Update active indicator and label
        $$('.sort-option', $('fileSortDropdown')).forEach(o => o.classList.remove('active'));
        opt.classList.add('active');
        const labels = { 'name-asc': '名稱↑', 'name-desc': '名稱↓', 'modified-desc': '時間↓', 'modified-asc': '時間↑' };
        $('fileSortLabel').textContent = labels[sort] || '名稱';
        $('fileSortDropdown').classList.remove('open');
        // Re-render tree with new sort (preserving active filter)
        renderFileTree();
      });
    });

    // ── File Collapse All ──
    $('fileCollapseAllBtn').addEventListener('click', collapseAllFolders);

    // ── File Tree Quick Filter ──
    const fileTreeFilterInput = $('fileTreeFilterInput');
    const fileTreeFilterClear = $('fileTreeFilterClear');
    if (fileTreeFilterInput) {
      const debouncedFileFilter = debounce((v) => applyFileTreeFilter(v), 60);
      fileTreeFilterInput.addEventListener('compositionstart', () => {
        _isFileFilterComposing = true;
        cancelFileTreeFilterLog();
      });
      fileTreeFilterInput.addEventListener('compositionend', () => {
        _isFileFilterComposing = false;
        const val = fileTreeFilterInput.value;
        if (fileTreeFilterClear) fileTreeFilterClear.hidden = !val.trim();
        applyFileTreeFilter(val);
        scheduleFileTreeFilterLog(val);
      });
      fileTreeFilterInput.addEventListener('input', (e) => {
        const val = e.target.value;
        if (fileTreeFilterClear) fileTreeFilterClear.hidden = !val.trim();
        debouncedFileFilter(val);
        if (e.isComposing || _isFileFilterComposing) {
          cancelFileTreeFilterLog();
        } else {
          scheduleFileTreeFilterLog(val);
        }
      });
      fileTreeFilterInput.addEventListener('keydown', (e) => {
        if (e.key === 'Escape' && fileTreeFilterInput.value) {
          e.preventDefault();
          e.stopPropagation();
          applyFileTreeFilter('');
        }
      });
    }
    if (fileTreeFilterClear) {
      fileTreeFilterClear.addEventListener('click', () => {
        applyFileTreeFilter('');
        if (fileTreeFilterInput) fileTreeFilterInput.focus();
      });
    }

    // ── Search Sort Dropdown ──
    $('searchSortBtn').addEventListener('click', (e) => {
      e.stopPropagation();
      searchListPart('searchSortDropdown').classList.toggle('open');
      $('fileSortDropdown').classList.remove('open');
    });
    $$('.sort-option', searchListPart('searchSortDropdown')).forEach(opt => {
      opt.addEventListener('click', () => {
        const sort = opt.getAttribute('data-sort');
        setSearchSort(sort);
        searchListPart('searchSortDropdown').classList.remove('open');
        // Re-render with new sort (if we have data)
        if (state.lastSearchData) renderSearchResults(state.lastSearchData);
      });
    });

    // ── Search Mode (Loose ≈ / Strict =) ──
    const searchModeBtn = $('searchModeBtn');
    if (searchModeBtn) {
      updateSearchModeUI();
      searchModeBtn.addEventListener('click', () => {
        setSearchMode(state.searchMode === 'loose' ? 'strict' : 'loose');
      });
    }

    // ── Search Collapse All ──
    searchListPart('searchCollapseAllBtn').addEventListener('click', searchCollapseAll);

    // ── TOC Collapse All ──
    $('tocCollapseAllBtn').addEventListener('click', tocCollapseAll);

    // ── TOC Quick Filter ──
    const tocFilterInput = $('tocFilterInput');
    const tocFilterClear = $('tocFilterClear');
    if (tocFilterInput) {
      const debouncedTocFilter = debounce((v) => applyTocFilter(v), 50);
      tocFilterInput.addEventListener('input', (e) => {
        const val = e.target.value;
        if (tocFilterClear) tocFilterClear.hidden = !val.trim();
        debouncedTocFilter(val);
      });
      tocFilterInput.addEventListener('keydown', (e) => {
        if (e.key === 'Escape' && tocFilterInput.value) {
          e.preventDefault();
          e.stopPropagation();
          applyTocFilter('');
        }
      });
    }
    if (tocFilterClear) {
      tocFilterClear.addEventListener('click', () => {
        applyTocFilter('');
        if (tocFilterInput) tocFilterInput.focus();
      });
    }

    // ── Close dropdowns on outside click ──
    document.addEventListener('click', () => {
      $('fileSortDropdown').classList.remove('open');
      searchListPart('searchSortDropdown').classList.remove('open');
    });

    // ── Theme ──
    const themeSel = $('themeSelect');
    if (themeSel) {
      themeSel.addEventListener('change', (e) => {
        chooseTheme(e.target.value, true);
      });
    }

    // ── Footnotes & Line Anchor Click Delegation ──
    $('markdownBody').addEventListener('click', (e) => {
      // ── Media Image Lightbox Click ──
      const imgEl = e.target.closest('img');
      if (imgEl && $('markdownBody').contains(imgEl)) {
        const src = imgEl.currentSrc || imgEl.getAttribute('src') || imgEl.src;
        if (src) {
          e.preventDefault();
          e.stopPropagation();
          openMediaLightbox(src, imgEl.getAttribute('alt') || imgEl.getAttribute('title') || '');
          return;
        }
      }

      // ── Line Anchor / Line Link Click ──
      const lineEl = e.target.closest('.line-anchor, [data-line]');
      if (lineEl && !e.target.closest('a, button, input, select, textarea')) {
        const lineVal = lineEl.getAttribute('data-line') || (lineEl.id && lineEl.id.replace(/^L/, ''));
        const lineNum = lineVal ? parseInt(lineVal, 10) : null;
        if (lineNum && state.currentFile) {
          const lineSearch = fileShareQuery(state.currentFile, lineNum);
          const newUrl = window.location.pathname + lineSearch;
          history.pushState(null, '', newUrl);

          const fullLineUrl = shareFileUrl(window.location.origin + window.location.pathname, state.currentFile, lineNum);
          if (navigator.clipboard && navigator.clipboard.writeText) {
            navigator.clipboard.writeText(fullLineUrl).then(
              () => showToast(`✓ 已複製第 ${lineNum} 行分享連結`, 'success'),
              () => showToast('❌ 複製失敗（剪貼簿權限被拒）', 'error')
            );
          } else {
            if (fallbackCopy(fullLineUrl)) showToast(`✓ 已複製第 ${lineNum} 行分享連結`, 'success');
            else showToast('❌ 複製失敗', 'error');
          }
          scrollToLine(lineNum);
        }
      }

      // ── Wikilink Click Delegation ──
      const wikilink = e.target.closest('.wikilink');
      if (wikilink) {
        e.preventDefault();
        handleWikilinkClick(wikilink);
        return;
      }

      // ── 註腳：點註號開就地預覽卡、↩ 返回正文 → footnote-peek.js ──
      if (handleFootnoteClick(e)) return;

      // ── Standard internal anchor links <a href="#..."> ──
      const anchorLink = e.target.closest('a[href^="#"]');
      if (anchorLink) {
        const href = anchorLink.getAttribute('href');
        if (href && href.length > 1) {
          e.preventDefault();
          scrollToHeadingByText(href.substring(1));
        }
      }
    });

    // ── Media Image Click Capture (Global - Desktop & Mobile) ──
    document.addEventListener('click', (e) => {
      const imgEl = e.target.closest('img');
      if (!imgEl) return;
      if (imgEl.closest('#mediaLightboxOverlay') ||
          imgEl.closest('#appHeader') ||
          imgEl.closest('#sidebarTabs') ||
          imgEl.closest('.modal-header') ||
          imgEl.classList.contains('tab-icon') ||
          imgEl.classList.contains('logo-icon')) {
        return;
      }
      if (imgEl.closest('.markdown-body') ||
          imgEl.closest('#markdownBody') ||
          imgEl.closest('#contentWrapper') ||
          imgEl.closest('.dict-body') ||
          imgEl.closest('#dictResults') ||
          imgEl.classList.contains('markdown-img')) {
        const src = imgEl.currentSrc || imgEl.getAttribute('src') || imgEl.src;
        if (src) {
          e.preventDefault();
          e.stopPropagation();
          openMediaLightbox(src, imgEl.getAttribute('alt') || imgEl.getAttribute('title') || '');
        }
      }
    }, true);

    // ── Font size ──
    const fontDec = $('fontDecrease');
    if (fontDec) fontDec.addEventListener('click', () => stepFontSize(-1));
    const fontInc = $('fontIncrease');
    if (fontInc) fontInc.addEventListener('click', () => stepFontSize(1));

    // ── Global search (Triggers ONLY on Enter key or Search button click) ──
    const searchInput = $('globalSearchInput');
    const searchBtn = $('globalSearchBtn');

    if (searchInput) {
      searchInput.addEventListener('input', (e) => {
        if (!e.target.value.trim()) {
          if (searchAbortController) {
            searchAbortController.abort();
            searchAbortController = null;
          }
          state.lastSearchData = null;
          $('searchResults').innerHTML = searchStartHtml();
        }
      });
      searchInput.addEventListener('keydown', (e) => {
        if (e.key === 'Enter' && !isImeKey(e)) { // 注音選字按 Enter 不送出
          e.preventDefault();
          searchFromSidebar();
        }
      });
    }

    if (searchBtn) {
      searchBtn.addEventListener('click', () => {
        if (searchInput) searchFromSidebar();
      });
    }

    // 側欄搜尋框按 Enter／搜尋鈕：結果在主畫面的結果頁；「只搜本頁」照舊列在側欄
    function searchFromSidebar() {
      const q = (searchInput.value || '').trim();
      const sel = $('searchFolderSelect');
      if (!q || (sel && sel.value === '__CURRENT_FILE__')) { performGlobalSearch(searchInput.value); return; }
      srpPushUrl(q);
      performGlobalSearch(q, { page: true });
    }
    setupSearchView();

    // ── Search results container click event delegation (bound ONCE) ──
    const searchResultsContainer = $('searchResults');
    if (searchResultsContainer) {
      searchResultsContainer.addEventListener('click', (e) => {
        // Load-more button: render another batch of results without re-fetching.
        if (e.target.closest('.search-load-more')) {
          state.searchRenderLimit = (state.searchRenderLimit || SEARCH_RENDER_BATCH) + SEARCH_RENDER_BATCH;
          if (state.lastSearchData) renderSearchResultsPortion($('searchResults'), state.lastSearchData);
          return;
        }

        // Toggle / Expand file header node
        const fileEl = e.target.closest('.search-result-file');
        if (fileEl) {
          const groupEl = fileEl.closest('.search-result-group');
          const body = groupEl ? groupEl.querySelector('.search-result-group-body') : fileEl.nextElementSibling;
          const chevron = fileEl.querySelector('.search-result-file-chevron');
          if (body) {
            const isCollapsed = body.classList.contains('collapsed');
            if (isCollapsed) {
              // Expand sub nodes
              body.classList.remove('collapsed');
              if (chevron) chevron.classList.remove('collapsed');
            } else {
              // Collapse sub nodes
              body.classList.add('collapsed');
              if (chevron) chevron.classList.add('collapsed');
            }
          }
          return;
        }

        // Open-file click on result item — pass line number for auto-scrolling
        const itemEl = e.target.closest('.search-result-item');
        if (itemEl) {
          const file = itemEl.getAttribute('data-file');
          const line = itemEl.getAttribute('data-line');
          const query = (state.lastSearchData && state.lastSearchData.query) || $('globalSearchInput')?.value || '';
          const searchMode = (state.lastSearchData && state.lastSearchData.mode) || state.searchMode || 'loose';
          // 同一行有好幾處（長段落）：停在點的這一處，不是該行第一處
          if (line) {
            const same = Array.from(document.querySelectorAll('#searchResults .search-result-item'))
              .filter(el => el.getAttribute('data-file') === file);
            const at = same.indexOf(itemEl);
            if (at > 0) setJumpOccurrence(line, occurrenceInLine(same, at, el => el.getAttribute('data-line')));
          }
          openFromSidebar(file, line ? parseInt(line, 10) : null, query, searchMode);
        }
      });
    }

    // ── Page search ──
    const debouncedPageSearch = debounce(doPageSearch, 200);
    $('pageSearchInput').addEventListener('input', (e) => {
      debouncedPageSearch(e.target.value);
    });
    $('pageSearchInput').addEventListener('keydown', (e) => {
      if (isImeKey(e)) return; // 選字中的 Enter／Esc 留給輸入法
      if (e.key === 'Enter') {
        e.preventDefault();
        if (e.shiftKey) {
          navigatePageSearch(-1);
        } else {
          navigatePageSearch(1);
        }
      }
      if (e.key === 'Escape' && !e.defaultPrevented) {
        e.preventDefault(); // 一次只關搜尋列，不連帶離開專注模式、關辭典
        closePageSearch();
      }
    });
    $('pageSearchPrev').addEventListener('click', () => navigatePageSearch(-1));
    $('pageSearchNext').addEventListener('click', () => navigatePageSearch(1));
    $('pageSearchClose').addEventListener('click', closePageSearch);

    // ── Header Search Button ──
    // 標題列放大鏡在所有寬度都是「全文搜尋」（同一顆鈕不因螢幕寬窄換功能）：
    // 手機打開側欄搜尋抽屜；桌機／iPad 打開側欄搜尋分頁並聚焦搜尋框。
    // 頁內搜尋：Cmd/Ctrl+F，或搜尋框旁的「只搜本頁」。
    const headerSearchBtn = $('headerPageSearchBtn');
    const syncHeaderSearchLabel = () => {
      if (!headerSearchBtn) return;
      const label = '全文搜尋';
      headerSearchBtn.title = isNarrowView() ? label : `${label}（本頁搜尋：Cmd+F / Ctrl+F）`;
      headerSearchBtn.setAttribute('aria-label', label);
    };
    syncHeaderSearchLabel();
    window.addEventListener('resize', debounce(syncHeaderSearchLabel, 150));
    if (headerSearchBtn) {
      headerSearchBtn.addEventListener('click', () => {
        if (isNarrowView()) {
          const searchOpen = !$('sidebar')?.classList.contains('collapsed') && state.sidebarTab === 'search';
          if (searchOpen) closeMobileSidebars();
          else openSidebarTab('search');
          return;
        }
        const bar = $('pageSearchBar');
        if (bar && bar.classList.contains('visible')) closePageSearch();
        openSidebarTab('search');
        const input = $('globalSearchInput');
        if (input) { input.focus({ preventScroll: true }); input.select(); }
      });
    }

    // 搜尋框開著時去點別的選單（側欄、使用者選單、朗讀、辭典、筆記、偏好設定…），
    // 搜尋框要自己收起，不能一直浮在別的選單上面：
    //   - 頁內搜尋列 #pageSearchBar：點閱讀區以外任何按鈕／連結就關（閱讀區裡點字、劃線不關）。
    //   - 手機／iPad：放大鏡打開的是側欄「搜尋」抽屜，點側欄以外的按鈕就收起抽屜。
    // 用 capture 階段，因為使用者選單按鈕會 stopPropagation。
    document.addEventListener('click', (e) => {
      const ctl = e.target.closest?.('button, a[href], [role="button"], [role="tab"], [role="menuitem"], select, summary, label');
      if (!ctl) return;
      dismissHeaderSearchFor(ctl);
    }, true);

    // 「只搜本頁」藥丸：開／關切換。開著時搜尋範圍＝目前這部經，結果就列在側欄
    // （跟全庫搜尋一樣的清單，點一筆跳到該行）；手機抽屜也不收起。關掉回到原本範圍。
    $('searchThisPageBtn')?.addEventListener('click', () => {
      const sel = $('searchFolderSelect');
      if (!sel) return;
      const on = sel.value !== '__CURRENT_FILE__';
      if (on) {
        state.searchScopeBeforeThisPage = sel.value;
        sel.value = '__CURRENT_FILE__';
      } else {
        sel.value = state.searchScopeBeforeThisPage || '';
        state.searchScopeBeforeThisPage = '';
      }
      syncSearchThisPageBtn();
      const input = $('globalSearchInput');
      const q = (input?.value || '').trim();
      if (q) performGlobalSearch(q);
      else {
        $('searchResults').innerHTML = searchStartHtml();
        input?.focus();
      }
    });
    $('searchFolderSelect')?.addEventListener('change', () => {
      if ($('searchFolderSelect').value !== '__CURRENT_FILE__') state.searchScopeBeforeThisPage = '';
      syncSearchThisPageBtn();
      const q = ($('globalSearchInput')?.value || '').trim();
      if (q) performGlobalSearch(q);
    });

    // 點標題列的經名：打開本篇小卡（title-card.js）
    setupTitleCard();

    // ── 安住一境（原本的專注模式併在裡面）→ abide.js ──
    abideMod().setupAbide();

    // ── Dictionary Lookup Panel ──
    const dictToggleBtn = $('dictToggleBtn');
    if (dictToggleBtn) {
      dictToggleBtn.addEventListener('click', () => {
        toggleDictSidebar();
        // 桌機打開時焦點進搜尋框，可以直接打字（觸控裝置不搶焦點，免得跳出螢幕鍵盤）
        const fine = window.matchMedia && window.matchMedia('(pointer: fine)').matches;
        // 停在釋義畫面時不移焦點：一聚焦搜尋框就會切回查詢結果
        if (state.dictSidebarOpen && state.dictView !== 'entry' && fine && !isMobileBrowser()) $('dictSearchInput')?.focus({ preventScroll: true });
      });
    }
    const dictSidebarClose = $('dictSidebarClose');
    if (dictSidebarClose) {
      dictSidebarClose.addEventListener('click', () => toggleDictSidebar(false));
    }
    const dictFileListToggle = $('dictFileListToggle');
    if (dictFileListToggle) {
      dictFileListToggle.addEventListener('click', () => toggleDictFileList());
    }
    const dictTabs = $('dictTabs');
    if (dictTabs) {
      dictTabs.addEventListener('click', (e) => {
        const tab = e.target.closest('.dict-tab');
        if (!tab) return;
        const newMode = tab.getAttribute('data-mode') || 'prefix';
        if (state.dictMode === newMode) return;
        if (state.dictMode === 'fulltext' && $('dictResults')) {
          state.dictFulltextScrollTop = $('dictResults').scrollTop;
        }
        // A mode switch is a new result context: drop the page walk so the next
        // full-text search starts fresh at page 0.
        state.dictFulltextCache = null;
        state.dictMode = newMode;
        setDictView('results');
        $$('.dict-tab', dictTabs).forEach(t => { t.classList.toggle('active', t === tab); t.setAttribute('aria-pressed', String(t === tab)); });
        runDictSearch($('dictSearchInput')?.value || '');
      });
    }
    const dictSearchInput = $('dictSearchInput');
    if (dictSearchInput) {
      const debouncedDictSearch = debounce((v) => runDictSearch(v), 80);
      dictSearchInput.addEventListener('input', (e) => { setDictView('results'); syncDictSearchClear(); debouncedDictSearch(e.target.value); });
      $('dictSearchClear')?.addEventListener('click', () => {
        dictSearchInput.value = '';
        syncDictSearchClear();
        setDictView('results');
        runDictSearch('');
        dictSearchInput.focus();
      });
      // 點進搜尋框就回到查詢結果（釋義畫面的另一個返回方式）
      dictSearchInput.addEventListener('focus', () => { if (state.dictView === 'entry') setDictView('results'); });
      // Enter：精確命中就直接開釋義
      dictSearchInput.addEventListener('keydown', async (e) => {
        // ↓：從搜尋框移到第一筆結果（之後在清單裡用 ↑↓ 移動，Enter 開啟）
        if (e.key === 'ArrowDown' && !e.isComposing && e.keyCode !== 229) { // 229：Safari 選字結束後的按鍵
          const first = dictKeyNavItems()[0];
          if (first) { e.preventDefault(); first.focus(); first.scrollIntoView({ block: 'nearest' }); }
          return;
        }
        if (e.key !== 'Enter' || isImeKey(e)) return;
        e.preventDefault();
        const q = dictSearchInput.value.trim();
        if (!q) return;
        await runDictSearch(q);
        if (state.dictMode !== 'fulltext') openDictExactMatch(q);
      });
    }
    const dictFileList = $('dictFileList');
    if (dictFileList) {
      dictFileList.addEventListener('change', (e) => {
        const cb = e.target.closest('input[data-dict-file]');
        if (!cb) return;
        const idx = parseInt(cb.getAttribute('data-dict-file'), 10);
        if (state.dictSelected === null) state.dictSelected = new Set();
        if (cb.checked) state.dictSelected.add(idx);
        else state.dictSelected.delete(idx);
        // Changing the selected dictionary set invalidates the page walk (its cursors
        // are keyed by file path), so drop the whole cache and restart at page 0.
        state.dictFulltextCache = null;
        state.dictFulltextScrollTop = 0;
        persistDictSelection();
        renderDictFileList();
        setDictView('results');
        runDictSearch($('dictSearchInput')?.value || '');
      });
      dictFileList.addEventListener('click', (e) => {
        const allBtn = e.target.closest('[data-dict-toggle-all]');
        if (!allBtn) return;
        const files = (state.dictHeadwords && state.dictHeadwords.files) || [];
        const allOn = files.every((_, i) => state.dictSelected && state.dictSelected.has(i));
        state.dictSelected = new Set(allOn ? [] : files.map((_, i) => i));
        state.dictFulltextCache = null;
        state.dictFulltextScrollTop = 0;
        persistDictSelection();
        renderDictFileList();
        runDictSearch($('dictSearchInput')?.value || '');
      });

      // ── Drag-to-reorder dictionary file list ──
      // Driven by Pointer Events instead of HTML5 drag-and-drop, which iOS Safari
      // never fires. The whole item is the grab surface: a quick tap (no movement)
      // falls through to the native label → checkbox toggle, while a drag past a
      // small threshold reorders the item. `.dict-file-item { touch-action: none }`
      // (style.css) lets the gesture register on iOS instead of scrolling the list.
      const DRAG_THRESHOLD = 8; // px of movement before a touch counts as a drag
      let _dictDragFi = -1;
      let _dictDragOverFi = -1;
      let _dictDragBefore = true;
      let _dictDragPointerId = null;
      let _dictDragStartY = 0;
      let _dictDragActive = false;
      let _dictDragSuppressClick = false;
      const clearDictDragMarks = () => {
        $$('.dict-file-item', dictFileList).forEach(el => el.classList.remove('dragging', 'drag-over', 'drag-over-after'));
      };
      const dictItemAtY = (y) => {
        const items = $$('.dict-file-item', dictFileList);
        for (const item of items) {
          const r = item.getBoundingClientRect();
          if (y >= r.top && y <= r.bottom) {
            return { item, fi: parseInt(item.getAttribute('data-dict-drag'), 10), rect: r };
          }
        }
        return null;
      };
      const onDictDragMove = (e) => {
        if (_dictDragFi < 0 || e.pointerId !== _dictDragPointerId) return;
        if (!_dictDragActive) {
          if (Math.abs(e.clientY - _dictDragStartY) < DRAG_THRESHOLD) return;
          _dictDragActive = true;
          _dictDragSuppressClick = true;
          const src = Array.from($$('.dict-file-item', dictFileList))
            .find(el => parseInt(el.getAttribute('data-dict-drag'), 10) === _dictDragFi);
          if (src) src.classList.add('dragging');
        }
        e.preventDefault();
        const over = dictItemAtY(e.clientY);
        if (!over || over.fi === _dictDragFi) { _dictDragOverFi = -1; clearDictDragMarks(); return; }
        _dictDragOverFi = over.fi;
        _dictDragBefore = (e.clientY - over.rect.top) < (over.rect.height / 2);
        $$('.dict-file-item', dictFileList).forEach(el => el.classList.remove('drag-over', 'drag-over-after'));
        over.item.classList.add(_dictDragBefore ? 'drag-over' : 'drag-over-after');
      };
      const onDictDragEnd = () => {
        document.removeEventListener('pointermove', onDictDragMove);
        document.removeEventListener('pointerup', onDictDragEnd);
        document.removeEventListener('pointercancel', onDictDragEnd);
        if (_dictDragActive && _dictDragFi >= 0 && _dictDragOverFi >= 0 && _dictDragOverFi !== _dictDragFi) {
          reorderDictFiles(_dictDragFi, _dictDragOverFi, _dictDragBefore);
        }
        _dictDragFi = -1;
        _dictDragOverFi = -1;
        _dictDragPointerId = null;
        _dictDragStartY = 0;
        _dictDragActive = false;
        clearDictDragMarks();
        // Clear the click-suppression latch after any trailing click has fired.
        setTimeout(() => { _dictDragSuppressClick = false; }, 0);
      };
      dictFileList.addEventListener('pointerdown', (e) => {
        if (e.pointerType === 'mouse' && e.button !== 0) return;
        const item = e.target.closest('.dict-file-item');
        if (!item) return;
        const fi = parseInt(item.getAttribute('data-dict-drag'), 10);
        if (Number.isNaN(fi)) return;
        _dictDragFi = fi;
        _dictDragOverFi = -1;
        _dictDragBefore = true;
        _dictDragPointerId = e.pointerId;
        _dictDragStartY = e.clientY;
        _dictDragActive = false;
        _dictDragSuppressClick = false;
        document.addEventListener('pointermove', onDictDragMove);
        document.addEventListener('pointerup', onDictDragEnd);
        document.addEventListener('pointercancel', onDictDragEnd);
      });
      // After a real drag the browser may still emit a click on the label; swallow
      // it so the checkbox is not toggled unintentionally. Capture phase so it runs
      // before the label's default activation.
      dictFileList.addEventListener('click', (e) => {
        if (!_dictDragSuppressClick) return;
        _dictDragSuppressClick = false;
        e.preventDefault();
        e.stopPropagation();
      }, true);
    }
    const dictResults = $('dictResults');
    if (dictResults) {
      dictResults.addEventListener('click', (e) => {
        // Full-text pager controls. Handled before the group/item delegation so a
        // click on 上一頁 / 下一頁 never falls through to a result open.
        const pageBtn = e.target.closest('[data-dict-page]');
        if (pageBtn) {
          if (pageBtn.disabled) return;
          const dir = pageBtn.getAttribute('data-dict-page');
          if (dir === 'next') dictFulltextNextPage();
          else if (dir === 'prev') dictFulltextPrevPage();
          return;
        }
        // Clicking a dictionary name header collapses/uncollapses that group's results.
        const fileHeader = e.target.closest('.dict-result-file');
        if (fileHeader) {
          const group = fileHeader.closest('.dict-result-group');
          if (group) fileHeader.setAttribute('aria-expanded', group.classList.toggle('collapsed') ? 'false' : 'true');
          return;
        }
        const item = e.target.closest('.dict-result-item');
        if (!item) return;
        // 釋義顯示在面板裡，經文留在主閱讀區；索引對不上時才退回舊路徑（整部辭典開進閱讀區）。
        if (openDictResultItem(item)) return;
        const file = item.getAttribute('data-file');
        const line = item.getAttribute('data-line');
        if (!file) return;
        const query = ($('dictSearchInput')?.value || '').trim();
        sendDictEvent('lookup', { file, headword: item.getAttribute('data-headword') || '', query });
        const highlight = state.dictMode === 'fulltext' ? query : null;
        centerNextJumpUntil = Date.now() + 10000;
        openFile(file, line ? parseInt(line, 10) : null, highlight || null);
        // On touch/narrow screens the right dict panel overlays the reader, so
        // collapse it once a result is opened to reveal the entry.
        if (isMobileBrowser()) toggleDictSidebar(false);
      });
      // 鍵盤：清單內 ↑↓ 在結果（與辭典分組標題）之間移動，第一筆再往上回到搜尋框
      dictResults.addEventListener('keydown', (e) => {
        if (e.key !== 'ArrowDown' && e.key !== 'ArrowUp') return;
        const items = dictKeyNavItems();
        const i = items.indexOf(document.activeElement);
        if (i < 0) return;
        e.preventDefault();
        const next = items[i + (e.key === 'ArrowDown' ? 1 : -1)];
        if (next) { next.focus(); next.scrollIntoView({ block: 'nearest' }); }
        else if (e.key === 'ArrowUp') $('dictSearchInput')?.focus();
      });
      // Per-page scroll memory: record the current page's scroll offset as the user
      // scrolls (also mirrored into state.dictFulltextScrollTop on tab switch).
      dictResults.addEventListener('scroll', () => {
        if (state.dictMode !== 'fulltext') return;
        const cache = state.dictFulltextCache;
        const page = cache && Array.isArray(cache.pages) ? cache.pages[cache.pageIndex] : null;
        if (page) page.scrollTop = dictResults.scrollTop;
        state.dictFulltextScrollTop = dictResults.scrollTop;
      }, { passive: true });
    }
    const entryNavPrev = $('entryNavPrev');
    const entryNavNext = $('entryNavNext');
    if (entryNavPrev) entryNavPrev.addEventListener('click', () => dictNavStep(-1));
    if (entryNavNext) entryNavNext.addEventListener('click', () => dictNavStep(1));
    setupDictEntryPanel();
    syncDictToggleVisibility();

    // ── Content Header Action Delegation (Copy-link & Bookmark) ──
    const contentHeader = $('contentHeader');
    if (contentHeader) {
      contentHeader.addEventListener('click', (e) => {
        const copyBtn = e.target.closest('#copyLinkBtn');
        if (copyBtn) {
          e.preventDefault();
          const lbl = copyBtn.querySelector('#copyLinkLabel');
          const url = currentPageShareUrl(window.location, state.currentFile);
          const doConfirm = () => {
            // 勾勾改由圖示呈現（.copied 時連結圖示換成勾），字仍是「已複製」
            if (lbl) lbl.textContent = '已複製';
            copyBtn.classList.add('copied');
            clearTimeout(copyBtn._copiedTimer);
            showToast('🔗 已複製經文連結至剪貼簿', 'success');
            copyBtn._copiedTimer = setTimeout(() => {
              if (lbl) lbl.textContent = '連結';
              copyBtn.classList.remove('copied');
            }, 2000);
          };
          if (navigator.clipboard && navigator.clipboard.writeText) {
            navigator.clipboard.writeText(url).then(doConfirm).catch(() => {
              if (fallbackCopy(url)) doConfirm(); else showToast('❌ 複製失敗', 'error');
            });
          } else {
            if (fallbackCopy(url)) doConfirm(); else showToast('❌ 複製失敗', 'error');
          }
          return;
        }

        const bkmBtn = e.target.closest('#bookmarkBtn');
        if (bkmBtn) {
          e.preventDefault();
          const currentFile = state.currentFile;
          if (currentFile) {
            const titleEl = contentHeader.querySelector('.file-title');
            const title = titleEl ? (titleEl.dataset.bmTitle ?? titleEl.textContent) : '';
            const was = bkmBtn.classList.contains('bookmarked');
            toggleBookmark(currentFile, title);
            // 剛加入書籤：圖示彈一下（減少動態時 CSS 不播）
            if (!was && bkmBtn.classList.contains('bookmarked')) {
              bkmBtn.classList.remove('just-added');
              void bkmBtn.offsetWidth;
              bkmBtn.classList.add('just-added');
              bkmBtn.addEventListener('animationend', () => bkmBtn.classList.remove('just-added'), { once: true });
            }
          }
        }
      });
    }

    // ── Keyboard shortcuts（Esc 逐層關閉、Ctrl/⌘ F、字級、後台 ⌘K／⌘S）→ global-keys.js ──
    setupGlobalKeys();

    // ── 註腳就地預覽：滑過預覽、偏好設定開關 → footnote-peek.js ──
    setupFootnotePeek();
    // ── 筆記篩選與匯出：顏色／有筆記／日期、匯出選單 → notes-export.js ──
    setupNotesExport();

    // Modal backdrop click exit listener
    ['userSettingsOverlay', 'adminSettingsOverlay', 'adminSetupOverlay'].forEach(id => {
      // 後台 HTML 延遲載入：還不在頁面上時，等放回後再綁
      if (id === 'adminSettingsOverlay' && !$(id)) { adminDom().onReady(() => wireBackdrop(id)); return; }
      wireBackdrop(id);
    });
    function wireBackdrop(id) {
      const el = $(id);
      if (el) {
        el.addEventListener('click', (evt) => {
          if (evt.target === el) {
            if (id === 'adminSettingsOverlay') {
              closeAdminModal();
            } else if (id === 'userSettingsOverlay') {
              closeUserSettingsModal();
            } else {
              el.style.display = 'none';
            }
          }
        });
      }
    }

    // ── 閱讀進度；回到頂部按鈕（顯示／點擊）已搬到 reader-footer.js setupBackToTop ──
    const backToTop = $('backToTop');
    const contentEl = $('content');
    contentEl.addEventListener('scroll', () => {
      if (state.currentFile) {
        saveReadProgress(state.currentFile);
      }
    });
    setupReaderFooter(contentEl, backToTop);

    // ── 浮動膠囊（前一科／後一科、前一條／後一條）對齊閱讀區正中 ──
    syncFloatingNavCenter(contentEl);

    // ── Sidebar resize ──
    setupResizeHandle();
    setupDictResizeHandle();
    setupNotesResizeHandle();
    setupSelectionPopup();
    setupA11yBridges();
    setupDocHeadWatch();
    setupSettingsSheetSwipe();
    setupMobileTabBar();
    setupEmojiIconSwap();
    setupShortcutsHelp();
    userGuideMod().setup();
    setupFeedback();
    setupA11yTrees();
    setupA11yTabs();
    setupTts();
    setupHighlights();

    // ── 右上角整合選單 ──
    setupUserMenu();
    setupReadingFont();

    // ── Setting Menu Tab Navigation ──
    $$('.settings-tab-btn', $('userSettingsTabsNav')).forEach(btn => {
      btn.addEventListener('click', () => {
        const tab = btn.getAttribute('data-tab');
        $$('.settings-tab-btn', $('userSettingsTabsNav')).forEach(b => b.classList.remove('active'));
        btn.classList.add('active');
        btn.scrollIntoView({ behavior: smoothBehavior(), inline: 'center', block: 'nearest' });
        $$('.settings-tab-pane', $('userSettingsOverlay')).forEach(pane => {
          pane.style.display = pane.id === `pane-${tab}` ? 'flex' : 'none';
        });
        if (tab === 'recommended') {
          fetchSuggestList();
        }
      });
    });

    // ── Setting Menu Controls ──
    // 偏好設定的主題：和使用者選單同一組色點（複製同一份按鈕，兩處長相、選項一致）
    const settingThemeGroup = $('settingThemeGroup');
    const menuThemeGroup = $('userMenuThemeGroup');
    if (settingThemeGroup && menuThemeGroup && !settingThemeGroup.children.length) {
      settingThemeGroup.innerHTML = menuThemeGroup.innerHTML;
      $$('.user-menu-theme', settingThemeGroup).forEach(b => {
        b.addEventListener('click', () => {
          const theme = b.getAttribute('data-value');
          if (theme && theme !== state.themePref) chooseTheme(theme);
        });
      });
      updateUserMenuTheme(state.themePref || state.currentTheme);
    }

    const textAlignGroup = $('settingTextAlignGroup');
    if (textAlignGroup) {
      $$('.segment-btn', textAlignGroup).forEach(btn => {
        btn.addEventListener('click', () => applyTextAlign(btn.getAttribute('data-value')));
      });
    }

    const hlStyleGroup = $('settingHlStyleGroup');
    if (hlStyleGroup) {
      $$('.segment-btn', hlStyleGroup).forEach(btn => {
        btn.addEventListener('click', () => applyHighlightStyle(btn.getAttribute('data-value')));
      });
    }

    const lineHeightGroup = $('settingLineHeightGroup');
    if (lineHeightGroup) {
      $$('.segment-btn', lineHeightGroup).forEach(btn => {
        btn.addEventListener('click', () => applyLineHeight(btn.getAttribute('data-value')));
      });
    }

    const maxWidthGroup = $('settingMaxWidthGroup');
    if (maxWidthGroup) {
      $$('.segment-btn', maxWidthGroup).forEach(btn => {
        btn.addEventListener('click', () => applyMaxWidth(btn.getAttribute('data-value')));
      });
    }

    const autoProgressCheck = $('settingAutoReadProgressCheck');
    if (autoProgressCheck) {
      autoProgressCheck.addEventListener('change', (e) => applyAutoReadProgress(e.target.checked));
    }

    const looseSearchCheck = $('settingLooseSearchCheck');
    if (looseSearchCheck) {
      looseSearchCheck.addEventListener('change', (e) => setSearchMode(e.target.checked ? 'loose' : 'strict'));
    }

    const autoS2TCheck = $('settingAutoS2TCheck');
    if (autoS2TCheck) {
      autoS2TCheck.addEventListener('change', (e) => applyAutoS2T(e.target.checked));
    }

    $('userSettingsCloseBtn').addEventListener('click', () => {
      closeUserSettingsModal();
    });
    $('userSettingsDoneBtn').addEventListener('click', () => {
      closeUserSettingsModal();
    });

    // ── User Preferences Backup & Restore ──
    const btnExportPref = $('btnExportUserPreferences');
    if (btnExportPref) {
      btnExportPref.addEventListener('click', () => {
        exportUserPreferences();
      });
    }

    const btnExportLibMd = $('btnExportLibraryMarkdown');
    if (btnExportLibMd) {
      btnExportLibMd.addEventListener('click', () => {
        exportLibraryMarkdown();
      });
    }

    const btnImportPref = $('btnImportUserPreferences');
    const inputImportPref = $('inputImportUserPreferences');
    if (btnImportPref && inputImportPref) {
      btnImportPref.addEventListener('click', () => {
        inputImportPref.click();
      });
      inputImportPref.addEventListener('change', (e) => {
        const file = e.target.files && e.target.files[0];
        if (file) {
          importUserPreferences(file);
        }
        inputImportPref.value = '';
      });
    }

    setupHome();

    // Menu Sub-Modals (登入 / Admin Vault Settings)
    $('menuOpenAdminLoginBtn').addEventListener('click', () => {
      closeUserSettingsModal();
      openAccountAuth('login');
    });

    const vaultBtn = $('menuOpenVaultSettingsBtn');
    if (vaultBtn) {
      vaultBtn.addEventListener('click', async () => {
        $('userSettingsOverlay').style.display = 'none';
        await openSettingsOverlay();
      });
    }

    // ── Single-User Local Maintenance ──
    // A desktop/mobile bundle has no administrator account, so these actions are
    // authorised by the loopback origin instead of a password (lib/auth.js).
    // They send no token: there is none to send.
    const localStatus = $('localMaintenanceStatus');

    function setLocalStatus(message, kind) {
      if (!localStatus) return;
      if (!message) {
        localStatus.style.display = 'none';
        localStatus.textContent = '';
        return;
      }
      localStatus.style.display = 'block';
      localStatus.textContent = message;
      localStatus.classList.toggle('is-busy', kind === 'busy');
      localStatus.classList.toggle('is-error', kind === 'error');
    }

    /**
     * Run one local maintenance action with consistent busy/error reporting.
     * @param {string} label   human-readable action name for messages
     * @param {string} path    /api/admin/... endpoint
     * @param {string} doneMsg message shown on success
     */
    async function runLocalMaintenance(label, path, doneMsg) {
      setLocalStatus(`⏳ ${label}中，請稍候…（大型經論庫可能需要數分鐘）`, 'busy');
      try {
        const res = await fetch(path, { method: 'POST' });
        if (!res.ok) {
          const data = await res.json().catch(() => ({}));
          setLocalStatus(`❌ ${label}失敗：${data.error || `HTTP ${res.status}`}`, 'error');
          showToast(`❌ ${label}失敗`, 'error', 3500);
          return false;
        }
        setLocalStatus(`✅ ${doneMsg}`, 'ok');
        showToast(`✅ ${doneMsg}`, 'success', 3000);
        return true;
      } catch (err) {
        setLocalStatus(`❌ ${label}失敗：${err.message || '網路錯誤'}`, 'error');
        showToast(`❌ ${label}失敗`, 'error', 3500);
        return false;
      }
    }

    const localRebuildBtn = $('btnLocalRebuildIndex');
    if (localRebuildBtn) {
      localRebuildBtn.addEventListener('click', async () => {
        if (!confirm('確定要重建全文索引嗎？\n這將重新掃描經論檔庫並重建 Bigram 倒排索引。')) return;
        await runLocalMaintenance('重建全文索引', '/api/admin/rebuild-index', '全文索引已開始重建，可繼續閱讀');
      });
    }

    const localRebuildDictBtn = $('btnLocalRebuildDictIndex');
    if (localRebuildDictBtn) {
      localRebuildDictBtn.addEventListener('click', async () => {
        if (!confirm('確定要重建辭典索引嗎？')) return;
        await runLocalMaintenance('重建辭典索引', '/api/admin/rebuild-dict-index', '辭典索引已開始重建');
      });
    }

    const localClearCacheBtn = $('btnLocalClearCache');
    if (localClearCacheBtn) {
      localClearCacheBtn.addEventListener('click', async () => {
        if (!confirm('確定要清除快取嗎？\n下次開啟經文時會重新建立快取。')) return;
        await runLocalMaintenance('清除快取', '/api/admin/clear-cache', '快取已清除');
      });
    }

    const localOpenSettingsBtn = $('btnLocalOpenVaultSettings');
    if (localOpenSettingsBtn) {
      localOpenSettingsBtn.addEventListener('click', async () => {
        $('userSettingsOverlay').style.display = 'none';
        await openSettingsOverlay();
      });
    }

    // ── Setup Form Submission ──
    $('adminSetupForm').addEventListener('submit', async (e) => {
      e.preventDefault();
      const username = $('setupUsername').value.trim();
      const email = ($('setupEmail') ? $('setupEmail').value : '').trim();
      const password = $('setupPassword').value;
      const confirm = $('setupPasswordConfirm').value;
      const siteUrl = ($('setupSiteUrl') ? $('setupSiteUrl').value : '').trim();
      const setupToken = ($('setupToken') ? $('setupToken').value : '').trim();
      const errorEl = $('setupErrorMsg');

      if (!username && !email) {
        errorEl.textContent = 'Email 與帳號名稱至少要填一個';
        errorEl.style.display = 'block';
        return;
      }

      if (!setupToken) {
        errorEl.textContent = '請輸入伺服器日誌中的一次性設定碼';
        errorEl.style.display = 'block';
        return;
      }

      if (!siteUrl) {
        errorEl.textContent = '請填寫網站網址';
        errorEl.style.display = 'block';
        return;
      }

      if (!/^https?:\/\//i.test(siteUrl)) {
        errorEl.textContent = '網站網址 格式不正確，必須以 http:// 或 https:// 開頭';
        errorEl.style.display = 'block';
        return;
      }

      if (password !== confirm) {
        errorEl.textContent = '密碼與確認密碼不符';
        errorEl.style.display = 'block';
        return;
      }

      try {
        const res = await fetch('/api/admin/setup', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ username, email, password, siteUrl, setupToken })
        });
        const data = await res.json();
        if (!res.ok) {
          throw new Error(data.error || '設定失敗');
        }
        errorEl.style.display = 'none';
        $('adminSetupOverlay').style.display = 'none';

        // 建立完成即已登入（cookie），直接進後台的「帳號系統」分頁接著做開站設定（寄信、Turnstile）。
        state.isAdmin = true;
        await refreshAccountMe();
        await openSettingsOverlay();
        if (!state.isSingleUser) showAdminPage('setup');
      } catch (err) {
        errorEl.textContent = err.message;
        errorEl.style.display = 'block';
      }
    });

    // 後台 HTML 延遲載入（lazy-admin-shell.js）：放回頁面後才綁設定表單的事件
    adminDom().onReady(() => {
    // ── Settings Form Toggle Interactions ──
    const versionToggleEl = $('settingsEnableVersion');
    if (versionToggleEl) versionToggleEl.addEventListener('change', syncFooterToggleInputs);
    const downloadToggleEl = $('settingsEnableDownload');
    if (downloadToggleEl) downloadToggleEl.addEventListener('change', syncFooterToggleInputs);
    const dictToggleEl = $('settingsEnableDictionary');
    if (dictToggleEl) dictToggleEl.addEventListener('change', syncFooterToggleInputs);
    const announcementToggleEl = $('settingsEnableAnnouncement');
    if (announcementToggleEl) announcementToggleEl.addEventListener('change', syncFooterToggleInputs);

    // ── Settings Form Submission ──
    async function performSaveSettings(createIfNotExists = false, closeAfterSave = false) {
      const siteName = $('settingsSiteName').value;
      const siteUrl = ($('settingsSiteUrl') || {}).value || '';
      const mdRoot = $('settingsMdRoot').value;
      const defaultFontSize = parseInt($('settingsFontSize').value);
      const defaultTheme = $('settingsTheme').value;
      const enableVersion = $('settingsEnableVersion').checked;
      const version = $('settingsVersion').value;
      const enableDownload = $('settingsEnableDownload').checked;
      const downloadUrl = $('settingsDownloadUrl').value;
      const dictionaryEnabled = ($('settingsEnableDictionary') || {}).checked;
      const dictionaryPath = ($('settingsDictionaryPath') || {}).value;
      const enableAnnouncement = ($('settingsEnableAnnouncement') || {}).checked;
      const announcementCollapsedCount = parseInt(($('settingsAnnouncementCollapsed') || {}).value, 10);
      const maxProximityDistance = parseInt(($('settingsMaxProximityDistance') || {}).value) || 150;
      const defaultSearchMode = ($('settingsDefaultSearchMode') || {}).value || 'loose';
      const timezone = ($('settingsTimezone') || {}).value || 'auto';
      const verseEl = $('settingsReaderFooterVerse');
      const readerFooterVerse = verseEl ? verseEl.value : undefined;
      const relatedEl = $('settingsRelatedSites');
      const relatedSites = relatedEl ? relatedEl.value : undefined;
      storage.set(STORAGE_KEYS.ADMIN_TZ, timezone);
      const errorEl = $('settingsErrorMsg');
      const successEl = $('settingsSuccessMsg');

      try {
        // 改網址、經文目錄或辭典目錄時伺服器會要求 10 分鐘內重新驗證身分：withReauth 先請管理員驗證再重送
        const r = await withReauth(() => accountApi('/api/admin/settings', {
          method: 'POST',
          body: {
            settings: {
              siteName, siteUrl, mdRoot, defaultFontSize, defaultTheme, createIfNotExists,
              enableVersion, version, enableDownload, downloadUrl, dictionaryEnabled, dictionaryPath, maxProximityDistance, defaultSearchMode, timezone,
              enableAnnouncement, readerFooterVerse, relatedSites,
              announcementCollapsedCount: Number.isFinite(announcementCollapsedCount) ? announcementCollapsedCount : undefined
            }
          }
        }));
        const res = { ok: r.ok, status: r.status };
        const data = r.data || {};
        if (!res.ok) {
          if (res.status === 404 && data.code === 'DIR_NOT_FOUND') {
            const targetLabel = data.field === 'dictionaryPath' ? '辭典目錄' : '目錄';
            const confirmCreate = window.confirm(`指定的${targetLabel}路徑不存在：\n${data.path || mdRoot || dictionaryPath}\n\n是否要自動創建此目錄？`);
            if (confirmCreate) {
              return await performSaveSettings(true, closeAfterSave);
            }
          }
          throw new Error(data.error || '儲存失敗');
        }
        errorEl.style.display = 'none';

        if (data.settings) {
          _lastAdminSettings = data.settings;
          renderAdminAnnounceArticles(); // 「首頁顯示中」的標示跟著公告開關更新
          if (data.settings.defaultFontSize) {
            state.defaultFontSize = parseInt(data.settings.defaultFontSize);
            const userSavedFont = storage.get(STORAGE_KEYS.FONT_SIZE);
            if (userSavedFont) {
              applyFontSize(parseInt(userSavedFont), true);
            } else {
              applyFontSize(state.defaultFontSize, false);
            }
          }
          if (data.settings.defaultTheme) {
            const userSavedTheme = storage.get(STORAGE_KEYS.THEME);
            if (!userSavedTheme) {
              applyTheme(data.settings.defaultTheme, false);
            }
          }
          if (data.settings.siteName) {
            state.siteName = data.settings.siteName;
            updateSiteNameUI();
          }
          if (data.settings.dictionaryEnabled !== undefined) {
            state.dictionaryEnabled = !!data.settings.dictionaryEnabled;
            syncDictToggleVisibility();
          }
          if (data.settings.enableAnnouncement !== undefined) {
            appConfig.enableAnnouncement = data.settings.enableAnnouncement;
          }
          if (!appConfig.announcement) appConfig.announcement = {};
          appConfig.announcement.enabled = !!data.settings.enableAnnouncement;
          if (Number.isFinite(data.settings.announcementCollapsedCount)) appConfig.announcement.collapsed = data.settings.announcementCollapsedCount;
          if (data.settings.readerFooterVerse !== undefined) { appConfig.readerFooterVerse = data.settings.readerFooterVerse; refreshReaderFooter(); }
          if (data.settings.relatedSites !== undefined) { appConfig.relatedSites = data.settings.relatedSites; refreshReaderFooter(); }
          updateWelcomeFooter(data.settings);
          renderHomeNotice();
        }

        // Reload the file tree and update UI with new paths
        await loadTree();
        showToast('✅ 後台系統設定已成功儲存並生效', 'success');
        markAdminSaved('config');

        if (closeAfterSave) {
          closeAdminModal(true);
        } else {
          successEl.textContent = '設定已成功儲存';
          successEl.style.display = 'block';
          setTimeout(() => {
            successEl.style.display = 'none';
          }, 3000);
        }
        return true;
      } catch (err) {
        successEl.style.display = 'none';
        errorEl.textContent = err.message;
        errorEl.style.display = 'block';
        return false;
      }
    }

    $('adminSettingsForm').addEventListener('submit', async (e) => {
      e.preventDefault();
      await performSaveSettings(false, false);
    });

    const saveAndCloseBtn = $('settingsSaveAndCloseBtn');
    if (saveAndCloseBtn) {
      saveAndCloseBtn.addEventListener('click', async () => {
        await performSaveSettings(false, true);
      });
    }

    $('settingsCancelBtn').addEventListener('click', () => {
      closeAdminModal();
    });

    $('settingsCloseBtn').addEventListener('click', () => {
      closeAdminModal();
    });

    // ── Logout ──
    $('settingsLogoutBtn').addEventListener('click', async () => {
      let ok = true;
      try {
        await fetch('/api/auth/logout', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: '{}'
        });
      } catch (err) {
        console.error('Logout request failed:', err);
        ok = false;
      }
      state.isAdmin = false;
      setAccountUser(null);
      closeAdminModal();
      showToast(ok ? '👋 管理員已順利登出' : '❌ 登出請求失敗，但本機已登出', ok ? 'info' : 'error');
    });
    }); // adminDom().onReady
  }

  function openUserSettingsOverlay() {
    renderMaxWidthControl();
    fetchSuggestList();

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
  }

  // ═══════════════════════════════════════════════════════════
  // §21.0 後台程式碼按需載入
  // 後台的檔案（admin-*.js，約 1 萬行）一般讀者用不到，所以 index.html 不載入，
  // 等第一次打開後台（openSettingsOverlay）或管理員在朗讀列按「重新生成這一句」時
  // 才一次載入。sw.js 仍會預先快取，離線也能開後台。新增後台檔案要加進這張清單。
  // ═══════════════════════════════════════════════════════════
  const ADMIN_SCRIPTS = [
    'admin-overview.js',
    'admin-monitor.js',
    'admin-analytics.js',
    'admin-search.js',
    'admin-settings.js',
    'admin-seo.js',
    'admin-tts.js',
    'admin-listen.js',
    'admin-accounts.js',
    'admin-errors.js',
    'admin-announce.js',
    'admin-feedback.js',
    'admin-sutra-names.js'
  ];
  let adminScriptsPromise = null;
  /** 載入全部後台檔案（只載一次）；回傳的 Promise 在全部載完後完成。 */
  // 後台畫面（HTML）延遲載入 → lazy-admin-shell.js
  let _adminDomMod = null;
  function adminDom() {
    if (!_adminDomMod) _adminDomMod = window.MdwAdminDom.create({ assetVersion: () => (window.__APP_CONFIG__ && window.__APP_CONFIG__.assetVersion) || '' });
    return _adminDomMod;
  }

  function loadAdminScripts() {
    if (adminScriptsPromise) return adminScriptsPromise;
    const appTag = document.querySelector('script[src*="app.js"]');
    const ver = appTag ? (new URL(appTag.src, location.href).searchParams.get('v') || '') : '';
    const one = (file) => new Promise((resolve, reject) => {
      const s = document.createElement('script');
      s.src = file + (ver ? '?v=' + encodeURIComponent(ver) : '');
      s.async = false; // 依清單順序執行
      s.onload = () => resolve();
      s.onerror = () => reject(new Error('後台程式載入失敗：' + file));
      document.head.appendChild(s);
    });
    // 後台 HTML 也是按需載入（lazy-admin-shell.js）：和後台程式一起抓，兩者都到了才算載入完成
    adminScriptsPromise = Promise.all([adminDom().ensure(), ...ADMIN_SCRIPTS.map(one)]).catch((err) => {
      adminScriptsPromise = null; // 下次再試（例如網路恢復後）
      throw err;
    });
    return adminScriptsPromise;
  }

  // ═══════════════════════════════════════════════════════════
  // §21 ADMIN & USER PREFERENCES PANELS
  //
  // 這是全檔最大的區塊（約 2,400 行、44 個函式），內部可再分為六個
  // 子群。原標記只給了一個籠統標題，導致要改其中一個功能時得整段
  // 讀完。以下為子群索引（行號會隨改動位移，以函式名為準）：
  //
  //   §21.1 面板開關與髒值追蹤   closeAdminModal, setAdminDirty,
  //                              setupAdminDirtyTracking
  //   §21.2 帳號與設定維護       setupPathDiagnostics, setupChangePassword,
  //                              setupConfigBackupAndRestore, setupHardwareClearCache
  //   §21.3 流量趨勢圖繪製       computeNiceScale, monotonePath,
  //                              renderAnalyticsTrendChart（純計算 + SVG 路徑）
  //   §21.4 硬體監控儀表板       formatBytes, formatUptime, loadHardwareStats,
  //                              renderHardwareDashboard, setupHardwareIndexRebuild,
  //                              setupHardwareDictIndexRebuild, setupHardwareAutoRefresh
  //   §21.5 日誌與流量報表       openSettingsOverlay, filterLogEntries, fetchAdminLogs,
  //                              renderAdminLogs, loadAdminAnalytics, renderAdminAnalytics
  //   §21.6 設定表單與 SEO       setupAdminTabEvents, setupArticlePicker,
  //                              setupSuggestFormEvents, loadSuggestSettings,
  //                              loadSeoSettings, setupAdminSeoEvents
  // ═══════════════════════════════════════════════════════════
  let hwAutoRefreshTimer = null;
  let indexRebuildPollingTimer = null;
  let dictIndexRebuildPollingTimer = null;
  // Handles for the persistent 'loading' toasts shown while an index rebuild is in
  // flight. They are pointer-events:none with no close button, so every exit path
  // (completion, request error, polling failure, modal close) must dismiss them.
  let indexRebuildToast = null;
  let dictIndexRebuildToast = null;

  // 關閉重建中的持久型 Toast（若存在）。所有結束路徑都必須呼叫，避免卡住無法關閉。
  function dismissIndexRebuildToast() {
    if (indexRebuildToast) { indexRebuildToast.dismiss(); indexRebuildToast = null; }
  }
  function dismissDictIndexRebuildToast() {
    if (dictIndexRebuildToast) { dictIndexRebuildToast.dismiss(); dictIndexRebuildToast = null; }
  }

  function closeUserSettingsModal() {
    const overlay = $('userSettingsOverlay');
    animateOut(overlay, () => {
      if (overlay) overlay.style.display = 'none';
      document.body.classList.remove('modal-open');
    });
  }

  function closeAdminModal(force = false) {
    if (!force && state._adminDirty) {
      const confirmLeave = window.confirm('您有尚未儲存的變更，確定要離開嗎？未儲存的內容將會遺失。');
      if (!confirmLeave) return;
    }
    setAdminDirty(false);

    const overlay = $('adminSettingsOverlay');
    if (overlay) overlay.style.display = 'none';
    setAdminHash(null);
    closeAdminSearch(false);
    const setupOverlay = $('adminSetupOverlay');
    if (setupOverlay) setupOverlay.style.display = 'none';
    document.body.classList.remove('modal-open');
    if (hwAutoRefreshTimer) {
      clearInterval(hwAutoRefreshTimer);
      hwAutoRefreshTimer = null;
    }
    if (indexRebuildPollingTimer) {
      clearInterval(indexRebuildPollingTimer);
      indexRebuildPollingTimer = null;
    }
    if (dictIndexRebuildPollingTimer) {
      clearInterval(dictIndexRebuildPollingTimer);
      dictIndexRebuildPollingTimer = null;
    }
    // 關閉後台面板時一併收掉「重建中」持久型 Toast，否則它永遠不會消失。
    dismissIndexRebuildToast();
    dismissDictIndexRebuildToast();
  }

  /** 關閉後台或整頁重來時清空未儲存紀錄；false 以外的值保留給舊呼叫端。 */
  function setAdminDirty(isDirty) {
    if (!isDirty) adminDirtyFields.clear();
    refreshAdminSaveBar();
  }

  // ── 底部儲存列 ──
  // 設定類頁面（導覽項目帶 data-save）共用一條儲存列：使用者動過的欄位記下
  // 原值，與原值不同的才算「未儲存」；儲存成功由各頁的存檔程式呼叫
  // markAdminSaved(key)。寄信、Turnstile、登入方式是「填金鑰→驗證」流程：
  // 也走這條列（按鈕寫「儲存並檢查」），驗證結果仍顯示在卡片裡。
  // 「寄測試信」「移除金鑰」這類立即動作留在卡片裡，不算未儲存。
  const adminDirtyFields = new Map(); // element → { orig, save }
  const ADMIN_SAVE_LABEL = { legal: '發布', mail: '儲存並檢查', turnstile: '儲存並檢查', sso: '儲存並檢查', tts: '儲存並檢查' };
  const ADMIN_SAVE_FORMS = { config: 'adminSettingsForm', seo: 'adminSeoForm', suggest: 'adminSuggestForm' };
  const ADMIN_SAVE_BUTTONS = {
    registration: 'adminRegSaveBtn', legal: 'adminLegalSaveBtn', reports: 'adminReportsSaveBtn',
    mail: 'adminMailSaveBtn', turnstile: 'adminTurnstileSaveBtn', tts: 'adminTtsSaveBtn'
  };
  // 登入方式一頁有好幾家，各自存檔：只存有改過欄位的那幾家
  const ADMIN_SAVE_ACTIONS = {
    sso: () => {
      const dirty = adminDirtyEntries().map(([el]) => el);
      document.querySelectorAll('#adminProviderList > *').forEach(section => {
        if (dirty.some(el => section.contains(el))) {
          const btn = section.querySelector('.sso-save');
          if (btn && !btn.disabled) btn.click();
        }
      });
    }
  };

  function adminFieldValue(el) {
    return (el.type === 'checkbox' || el.type === 'radio') ? el.checked : el.value;
  }

  function adminCurrentSaveKey() {
    const btn = adminNavItem(adminCurrentPage);
    return btn ? (btn.dataset.save || '') : '';
  }

  function isAdminTrackableField(el) {
    if (!el || !el.matches || !el.matches('input, select, textarea')) return false;
    if (['file', 'button', 'submit', 'hidden'].includes(el.type) || el.hasAttribute('data-no-dirty')) return false;
    if (el.id === 'suggestArticleSearchInput') return false;
    const pane = $(ADMIN_PANES[adminCurrentPane]);
    if (!pane || !pane.contains(el) || el.closest('.admin-page-hidden')) return false;
    return !!adminCurrentSaveKey();
  }

  /** 第一次碰到欄位時記下原值（orig 可由呼叫端給，用於程式改值前）。 */
  function rememberAdminField(el, orig) {
    if (adminDirtyFields.has(el)) return;
    adminDirtyFields.set(el, { orig: orig === undefined ? adminFieldValue(el) : orig, save: adminCurrentSaveKey(), page: adminCurrentPage });
  }

  /** 真的改過（與原值不同）的欄位。 */
  function adminDirtyEntries() {
    return [...adminDirtyFields].filter(([el, v]) => adminFieldValue(el) !== v.orig);
  }

  /** 這個分頁裡有沒有還沒儲存的欄位：有的話切回來時不要重新載入，以免蓋掉使用者打的字。 */
  function adminPaneHasDirty(paneKey) {
    const pane = $(ADMIN_PANES[paneKey]);
    return !!pane && adminDirtyEntries().some(([el]) => pane.contains(el));
  }

  function adminDirtyCount(save) {
    let n = 0;
    adminDirtyFields.forEach((v, el) => {
      if ((!save || v.save === save) && adminFieldValue(el) !== v.orig) n++;
    });
    return n;
  }

  function refreshAdminSaveBar() {
    // 區塊重畫後（例如登入方式存檔成功）舊欄位已不在頁面上，不再算未儲存
    for (const el of [...adminDirtyFields.keys()]) {
      if (!el.isConnected) adminDirtyFields.delete(el);
    }
    state._adminDirty = adminDirtyCount('') > 0;
    const bar = $('adminSaveBar');
    if (!bar) return;
    const save = adminCurrentSaveKey();
    const n = save ? adminDirtyCount(save) : 0;
    const dirty = adminDirtyEntries();
    // 導覽列標出哪些頁面有未儲存的變更
    const dirtyPages = new Set(dirty.map(([, v]) => v.page));
    adminNavItems().forEach(b => b.classList.toggle('has-unsaved', dirtyPages.has(b.dataset.page)));
    const revert = $('adminSaveBarRevert');
    const saveBtn = $('adminSaveBarSave');
    if (n > 0) {
      delete bar.dataset.goto;
      bar.hidden = false;
      revert.hidden = false;
      $('adminSaveBarState').textContent = `有 ${n} 項未儲存`;
      saveBtn.textContent = ADMIN_SAVE_LABEL[save] || '儲存';
      return;
    }
    // 目前這頁沒有，但別頁有：列不要消失，改成提醒並帶回那一頁。
    const other = dirty.find(([, v]) => v.save && v.save !== save);
    if (other) {
      const page = other[1].page;
      const navBtn = adminNavItem(page);
      const label = navBtn && navBtn.querySelector('.admin-nav-label');
      const count = dirty.filter(([, v]) => v.save === other[1].save).length;
      bar.dataset.goto = page;
      bar.hidden = false;
      revert.hidden = true;
      $('adminSaveBarState').textContent = `「${label ? label.textContent : '其他頁面'}」有 ${count} 項未儲存`;
      saveBtn.textContent = '回去儲存';
      return;
    }
    delete bar.dataset.goto;
    bar.hidden = true;
  }

  /** 某一組設定存檔成功：清掉這組的未儲存紀錄。 */
  function markAdminSaved(save) {
    for (const [el, v] of adminDirtyFields) {
      if (v.save === save) adminDirtyFields.delete(el);
    }
    refreshAdminSaveBar();
  }

  function saveAdminCurrentPage() {
    const bar = $('adminSaveBar');
    if (bar && bar.dataset.goto) { showAdminPage(bar.dataset.goto, { focus: true }); return; }
    const save = adminCurrentSaveKey();
    if (!save) return;
    if (ADMIN_SAVE_FORMS[save]) {
      // 直接觸發 submit 處理器，不跑瀏覽器表單驗證：同一張表單的其他欄位
      // 可能在別頁（被藏起來），驗證失敗時會靜靜地什麼都不做。
      const form = $(ADMIN_SAVE_FORMS[save]);
      if (form) form.dispatchEvent(new Event('submit', { cancelable: true, bubbles: true }));
    } else if (ADMIN_SAVE_BUTTONS[save]) {
      const btn = $(ADMIN_SAVE_BUTTONS[save]);
      if (btn) btn.click();
    } else if (ADMIN_SAVE_ACTIONS[save]) {
      ADMIN_SAVE_ACTIONS[save]();
    }
  }

  function revertAdminCurrentPage() {
    const save = adminCurrentSaveKey();
    const entries = [...adminDirtyFields].filter(([, v]) => v.save === save);
    entries.forEach(([el, v]) => {
      if (el.type === 'checkbox' || el.type === 'radio') el.checked = v.orig;
      else el.value = v.orig;
      el.dispatchEvent(new Event('input', { bubbles: true }));
      el.dispatchEvent(new Event('change', { bubbles: true }));
      adminDirtyFields.delete(el);
    });
    refreshAdminSaveBar();
    if (entries.length) showToast('已還原，這一頁回到上次儲存的設定', 'info', 2600);
  }

  function setupAdminDirtyTracking() {
    if (state._adminDirtyTrackingSetup) return;
    state._adminDirtyTrackingSetup = true;
    const shell = $('adminShell');
    if (!shell) return;
    const remember = e => { if (isAdminTrackableField(e.target)) rememberAdminField(e.target); };
    shell.addEventListener('focusin', remember, true);
    shell.addEventListener('pointerdown', remember, true);
    const onEdit = e => {
      if (!isAdminTrackableField(e.target)) return;
      rememberAdminField(e.target);
      refreshAdminSaveBar();
    };
    shell.addEventListener('input', onEdit);
    shell.addEventListener('change', onEdit);
    $('adminSaveBarSave').addEventListener('click', saveAdminCurrentPage);
    $('adminSaveBarRevert').addEventListener('click', revertAdminCurrentPage);
  }

  function setupPathDiagnostics() {
    const btnMdRoot = $('btnDiagnoseMdRoot');
    const btnDict = $('btnDiagnoseDict');
    const resMdRoot = $('diagnoseMdRootResult');
    const resDict = $('diagnoseDictResult');

    async function runDiagnose(targetPath, type, resultEl, btnEl) {
      if (!targetPath) {
        if (resultEl) {
          resultEl.className = 'diagnose-result error';
          resultEl.innerHTML = '⚠️ 請先輸入路徑';
          resultEl.style.display = 'block';
        }
        return;
      }
      const origText = btnEl ? btnEl.textContent : '';
      if (btnEl) {
        btnEl.disabled = true;
        btnEl.textContent = '⏳ 檢測中…';
      }
      if (resultEl) {
        resultEl.className = 'diagnose-result';
        resultEl.innerHTML = '<span style="opacity: 0.7;">🔍 正在檢測伺服器端路徑與檔案結構…</span>';
        resultEl.style.display = 'block';
      }

      try {
        const res = await fetch('/api/admin/diagnose-path', {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json'
          },
          body: JSON.stringify({ targetPath, type })
        });
        const data = await res.json();
        if (!res.ok) throw new Error(data.error || '檢測失敗');

        if (!data.exists) {
          resultEl.className = 'diagnose-result error';
          resultEl.innerHTML = `❌ <b>路徑不存在</b>：<code>${escHtml(data.path)}</code><br><span style="font-size:11px;">${escHtml(data.error || '')}</span>`;
        } else if (!data.isDir) {
          resultEl.className = 'diagnose-result error';
          resultEl.innerHTML = `❌ <b>非目錄結構</b>：<code>${escHtml(data.path)}</code> 為檔案而非目錄。`;
        } else if (!data.readable) {
          resultEl.className = 'diagnose-result error';
          resultEl.innerHTML = `❌ <b>無讀取權限</b>：伺服器行程無法讀取此目錄，請檢查檔案系統權限。`;
        } else {
          resultEl.className = 'diagnose-result success';
          const writeBadge = data.writable ? '、具備寫入權限 ✅' : '（唯讀）';
          if (type === 'dict') {
            const sample = (data.sampleNames && data.sampleNames.length > 0) ? `<br><span style="font-size: 11px; opacity: 0.85;">辭典檔案範例: ${data.sampleNames.map(s => escHtml(s)).join(', ')}</span>` : '';
            resultEl.innerHTML = `✅ <b>路徑有效</b>：共掃描到 <b>${data.count}</b> 個辭典檔案${writeBadge}。${sample}`;
          } else {
            const sample = (data.sampleNames && data.sampleNames.length > 0) ? `<br><span style="font-size: 11px; opacity: 0.85;">經文範例: ${data.sampleNames.map(s => escHtml(s)).join(', ')}</span>` : '';
            resultEl.innerHTML = `✅ <b>路徑有效</b>：共掃描到 <b>${data.count}</b> 部經文檔案 (.md)${writeBadge}。${sample}`;
          }
        }
      } catch (err) {
        if (resultEl) {
          resultEl.className = 'diagnose-result error';
          resultEl.innerHTML = `❌ 檢測失敗: ${escHtml(err.message)}`;
        }
      } finally {
        if (btnEl) {
          btnEl.disabled = false;
          btnEl.textContent = origText;
        }
      }
    }

    if (btnMdRoot && !btnMdRoot._hasDiagnoseHandler) {
      btnMdRoot._hasDiagnoseHandler = true;
      btnMdRoot.addEventListener('click', () => {
        const val = ($('settingsMdRoot') || {}).value || '';
        runDiagnose(val, 'vault', resMdRoot, btnMdRoot);
      });
    }

    if (btnDict && !btnDict._hasDiagnoseHandler) {
      btnDict._hasDiagnoseHandler = true;
      btnDict.addEventListener('click', () => {
        const val = ($('settingsDictionaryPath') || {}).value || '';
        runDiagnose(val, 'dict', resDict, btnDict);
      });
    }
  }

  function setupConfigBackupAndRestore() {
    const exportBtn = $('btnExportConfig');
    const importBtn = $('btnImportConfig');
    const fileInput = $('configImportFileInput');

    if (exportBtn && !exportBtn._hasExportHandler) {
      exportBtn._hasExportHandler = true;
      exportBtn.addEventListener('click', async () => {
        try {
          const res = await fetch('/api/admin/settings', {
            headers: {}
          });
          if (!res.ok) throw new Error('讀取設定失敗');
          const data = await res.json();
          const appVer = (window.__APP_CONFIG__ && window.__APP_CONFIG__.appVersion) ? String(window.__APP_CONFIG__.appVersion).trim() : 'unknown';
          const exportData = {
            exportDate: new Date().toISOString(),
            app: 'mdWebview',
            version: data.settings?.version || appVer.replace(/^v/, ''),
            settings: data.settings || {}
          };
          const blob = new Blob([JSON.stringify(exportData, null, 2)], { type: 'application/json' });
          const url = URL.createObjectURL(blob);
          const a = document.createElement('a');
          a.href = url;
          const dateStr = new Date().toISOString().slice(0, 10);
          a.download = `mdWebview-config-backup-${dateStr}.json`;
          document.body.appendChild(a);
          a.click();
          document.body.removeChild(a);
          URL.revokeObjectURL(url);
          showToast('📥 設定檔備份已成功下載', 'success');
        } catch (err) {
          showToast('❌ 匯出備份失敗：' + err.message, 'error');
        }
      });
    }

    if (importBtn && fileInput && !importBtn._hasImportHandler) {
      importBtn._hasImportHandler = true;
      importBtn.addEventListener('click', () => {
        fileInput.click();
      });

      fileInput.addEventListener('change', async (e) => {
        const file = e.target.files && e.target.files[0];
        if (!file) return;

        try {
          const text = await file.text();
          const json = JSON.parse(text);
          const settingsToRestore = json.settings || json;

          if (!settingsToRestore || typeof settingsToRestore !== 'object') {
            throw new Error('備份檔案格式無效');
          }

          const confirmRestore = window.confirm(
            `確定要還原備份檔案「${file.name}」嗎？\n\n系統將會覆蓋當前網站名稱、外觀、SEO 與推薦閱讀設定。`
          );
          if (!confirmRestore) {
            fileInput.value = '';
            return;
          }

          const r = await withReauth(() => accountApi('/api/admin/settings', { method: 'POST', body: { settings: settingsToRestore } }));
          const data = r.data || {};
          if (!r.ok) throw new Error(data.error || '還原設定失敗');

          showToast('✅ 設定備份已成功還原！', 'success');
          fileInput.value = '';
          await openSettingsOverlay();
        } catch (err) {
          showToast('❌ 還原失敗：' + err.message, 'error');
          fileInput.value = '';
        }
      });
    }
  }

  function setupHardwareClearCache() {
    const btn = $('hwClearCacheBtn');
    if (!btn || btn._hasClearHandler) return;
    btn._hasClearHandler = true;

    btn.addEventListener('click', async () => {
      const orig = btn.textContent;
      btn.disabled = true;
      btn.textContent = '🧹 清理中…';
      try {
        const res = await fetch('/api/admin/clear-cache', {
          method: 'POST',
          headers: {}
        });
        const data = await res.json();
        if (!res.ok) throw new Error(data.error || '清理失敗');
        showToast(`🧹 ${data.message || '快取已成功清空'}`, 'success');
        await loadHardwareStats();
      } catch (err) {
        showToast('❌ 清空快取失敗：' + err.message, 'error');
      } finally {
        btn.disabled = false;
        btn.textContent = orig;
      }
    });
  }

  function formatBytes(bytes) {
    if (!Number.isFinite(bytes) || bytes <= 0) return '0 B';
    const units = ['B', 'KB', 'MB', 'GB', 'TB'];
    const i = Math.floor(Math.log(bytes) / Math.log(1024));
    const val = (bytes / Math.pow(1024, i)).toFixed(i >= 2 ? 1 : 0);
    return `${val} ${units[i]}`;
  }

  function formatUptime(seconds) {
    if (!seconds || seconds <= 0) return '0 秒';
    const days = Math.floor(seconds / 86400);
    const hours = Math.floor((seconds % 86400) / 3600);
    const mins = Math.floor((seconds % 3600) / 60);
    const secs = seconds % 60;
    const parts = [];
    if (days > 0) parts.push(`${days}天`);
    if (hours > 0) parts.push(`${hours}時`);
    if (mins > 0) parts.push(`${mins}分`);
    if (parts.length === 0 || secs > 0) parts.push(`${secs}秒`);
    return parts.join(' ');
  }

  // ═══════════════════════════════════════════════════════════
  // §21.3–§21.4 SVG 圖表工具、硬體監控、網站需求熱度 → 已搬到 admin-monitor.js（2026-12）
  // ═══════════════════════════════════════════════════════════
  // 這裡只留轉接：第一次用到才建立，需要的工具從這裡傳進去，呼叫端不用改。
  // 需求熱度的狀態：重新整理鈕（app.js）也會清 lastChartAt，所以物件留在這裡
  const hwLoad = { range: '1d', lastChartAt: 0, busy: false, bound: false };
  /** 索引重建是否正在輪詢（計時器會換，給函式不給值）。 */
  function isIndexRebuildPolling() { return !!indexRebuildPollingTimer; }
  function isDictIndexRebuildPolling() { return !!dictIndexRebuildPollingTimer; }
  let _adminMonitor = null;
  function adminMonitor() {
    if (!_adminMonitor) _adminMonitor = window.MdwAdminMonitor.create({ escHtml, formatBytes, formatTimestampWithTZ, formatUptime, getEffectiveTimezone, hwLoad, isDictIndexRebuildPolling, isIndexRebuildPolling, refreshTtsAdminLight, shareSlotLabel, showToast, ttsAdmin, updateHardwarePageLight });
    return _adminMonitor;
  }
  function loadHardwareStats(...args) { return adminMonitor().loadHardwareStats(...args); }
  function renderAnalyticsTrendChart(...args) { return adminMonitor().renderAnalyticsTrendChart(...args); }
  function renderHardwareDashboard(...args) { return adminMonitor().renderHardwareDashboard(...args); }
  function renderInteractiveChart(...args) { return adminMonitor().renderInteractiveChart(...args); }
  function setupHardwareLoadCard(...args) { return adminMonitor().setupHardwareLoadCard(...args); }

  // ── 硬體頁：手動重建索引、自動重新整理；登入與偏好設定視窗（仍在 app.js）──
  function setupHardwareIndexRebuild() {
    const rebuildBtn = $('hwRebuildIndexBtn');
    if (!rebuildBtn || rebuildBtn.dataset.bound) return;
    rebuildBtn.dataset.bound = 'true';

    rebuildBtn.onclick = async () => {
      if (rebuildBtn.disabled) return;

      if (!confirm('確定要手動重建全文索引嗎？\n這將重新掃描經文檔庫並重建 Bigram 倒排索引。')) {
        return;
      }

      try {
        rebuildBtn.disabled = true;
        rebuildBtn.textContent = '⏳ 重建中…';

        const res = await fetch('/api/admin/rebuild-index', {
          method: 'POST',
          headers: {}
        });

        if (!res.ok) {
          const errData = await res.json().catch(() => ({}));
          showToast(`❌ 重建索引失敗：${errData.error || `HTTP ${res.status}`}`, 'error', 3500);
          rebuildBtn.disabled = false;
          rebuildBtn.textContent = '⚡ 手動重建索引';
          return;
        }

        // 持久型進度 Toast：真正的完成時間由下方輪詢得知（非固定 3 秒），
        // 因此不使用有限 duration 假裝進度。
        indexRebuildToast = showToast('全文索引重建中…', 'loading', 0);

        await loadHardwareStats();

        if (indexRebuildPollingTimer) clearInterval(indexRebuildPollingTimer);
        indexRebuildPollingTimer = setInterval(async () => {
          try {
            const statsRes = await fetch('/api/admin/hardware', {
              headers: {}
            });
            if (!statsRes.ok) {
              // 輪詢端點失敗：無法再得知完成時間，收掉 Toast 並停止輪詢。
              clearInterval(indexRebuildPollingTimer);
              indexRebuildPollingTimer = null;
              dismissIndexRebuildToast();
              rebuildBtn.disabled = false;
              rebuildBtn.textContent = '⚡ 手動重建索引';
              showToast('全文索引重建狀態查詢失敗', 'error');
              return;
            }
            const data = await statsRes.json();
            renderHardwareDashboard(data);

            if (!data.index.building) {
              clearInterval(indexRebuildPollingTimer);
              indexRebuildPollingTimer = null;
              rebuildBtn.disabled = false;
              rebuildBtn.textContent = '⚡ 手動重建索引';
              dismissIndexRebuildToast();
              showToast('✅ 全文索引重建完成！', 'success', 3000);
            }
          } catch (err) {
            console.error('Error polling hardware stats during rebuild:', err);
            clearInterval(indexRebuildPollingTimer);
            indexRebuildPollingTimer = null;
            dismissIndexRebuildToast();
            rebuildBtn.disabled = false;
            rebuildBtn.textContent = '⚡ 手動重建索引';
            showToast('全文索引重建狀態查詢失敗', 'error');
          }
        }, 1500);

      } catch (err) {
        console.error('Failed to rebuild search index:', err);
        dismissIndexRebuildToast();
        showToast(`❌ 重建索引失敗：${err.message}`, 'error', 3500);
        rebuildBtn.disabled = false;
        rebuildBtn.textContent = '⚡ 手動重建索引';
      }
    };
  }

  function setupHardwareDictIndexRebuild() {
    const rebuildBtn = $('hwRebuildDictIndexBtn');
    if (!rebuildBtn || rebuildBtn.dataset.bound) return;
    rebuildBtn.dataset.bound = 'true';

    rebuildBtn.onclick = async () => {
      if (rebuildBtn.disabled) return;

      if (!confirm('確定要手動重建辭典索引嗎？\n這將重新掃描辭典目錄並重建辭典 Bigram 倒排索引。')) {
        return;
      }

      try {
        rebuildBtn.disabled = true;
        rebuildBtn.textContent = '⏳ 重建中…';

        const res = await fetch('/api/admin/rebuild-dict-index', {
          method: 'POST',
          headers: {}
        });

        if (!res.ok) {
          const errData = await res.json().catch(() => ({}));
          showToast(`❌ 重建辭典索引失敗：${errData.error || `HTTP ${res.status}`}`, 'error', 3500);
          rebuildBtn.disabled = false;
          rebuildBtn.textContent = '📖 重建辭典索引';
          return;
        }

        // 同全文索引：以持久型 Toast 呈現真正的非同步建置狀態。
        dictIndexRebuildToast = showToast('辭典索引重建中…', 'loading', 0);

        await loadHardwareStats();

        if (dictIndexRebuildPollingTimer) clearInterval(dictIndexRebuildPollingTimer);
        dictIndexRebuildPollingTimer = setInterval(async () => {
          try {
            const statsRes = await fetch('/api/admin/hardware', {
              headers: {}
            });
            if (!statsRes.ok) {
              clearInterval(dictIndexRebuildPollingTimer);
              dictIndexRebuildPollingTimer = null;
              dismissDictIndexRebuildToast();
              rebuildBtn.disabled = false;
              rebuildBtn.textContent = '📖 重建辭典索引';
              showToast('辭典索引重建狀態查詢失敗', 'error');
              return;
            }
            const data = await statsRes.json();
            renderHardwareDashboard(data);

            if (!data.dictIndex.building) {
              clearInterval(dictIndexRebuildPollingTimer);
              dictIndexRebuildPollingTimer = null;
              rebuildBtn.disabled = false;
              rebuildBtn.textContent = '📖 重建辭典索引';
              dismissDictIndexRebuildToast();
              showToast('✅ 辭典索引重建完成！', 'success', 3000);
            }
          } catch (err) {
            console.error('Error polling hardware stats during dict index rebuild:', err);
            clearInterval(dictIndexRebuildPollingTimer);
            dictIndexRebuildPollingTimer = null;
            dismissDictIndexRebuildToast();
            rebuildBtn.disabled = false;
            rebuildBtn.textContent = '📖 重建辭典索引';
            showToast('辭典索引重建狀態查詢失敗', 'error');
          }
        }, 1500);

      } catch (err) {
        console.error('Failed to rebuild dictionary index:', err);
        dismissDictIndexRebuildToast();
        showToast(`❌ 重建辭典索引失敗：${err.message}`, 'error', 3500);
        rebuildBtn.disabled = false;
        rebuildBtn.textContent = '📖 重建辭典索引';
      }
    };
  }

  function setupHardwareAutoRefresh() {
    const refreshBtn = $('hwRefreshBtn');
    const select = $('hwAutoRefreshSelect');

    setupHardwareIndexRebuild();
    setupHardwareDictIndexRebuild();
    setupHardwareClearCache();
    setupHardwareLoadCard();

    if (refreshBtn) {
      refreshBtn.onclick = () => { hwLoad.lastChartAt = 0; loadHardwareStats(); };
    }

    if (select) {
      select.onchange = () => {
        if (hwAutoRefreshTimer) clearInterval(hwAutoRefreshTimer);
        const interval = parseInt(select.value, 10);
        if (interval > 0) {
          hwAutoRefreshTimer = setInterval(loadHardwareStats, interval);
        }
      };
      const initialInterval = parseInt(select.value, 10);
      if (initialInterval > 0 && !hwAutoRefreshTimer) {
        hwAutoRefreshTimer = setInterval(loadHardwareStats, initialInterval);
      }
    }
  }

  // 後台需要重新登入（逾期、還原資料庫後）：走同一套帳號登入，管理員登入後直接回到後台。
  function openLoginOverlay() {
    openAccountAuth('login', { afterLogin: 'admin' });
  }

  // ── §21.5 Admin Logs & Analytics Reports ───────────────────────
  // 登入入口、日誌檢視（含時區與篩選）、流量報表與 CSV/JSON 匯出。

  async function openSettingsOverlay() {
    // 先記下網址要的後台頁：等後台檔載入的這段時間，開站流程可能已經改掉網址
    const initialPage = adminPageFromHash();
    try {
      await loadAdminScripts();
    } catch (err) {
      showToast(err.message + '，請檢查網路後再試一次', 'error', 6000);
      return;
    }
    setupAdminTabEvents();
    if (!state.isSingleUser) refreshAdminSetupDot();
    const errorEl = $('settingsErrorMsg');
    const successEl = $('settingsSuccessMsg');
    errorEl.style.display = 'none';
    successEl.style.display = 'none';

    // 後台標題版本徽章：與偏好設定面板一致，一律顯示目前執行中的核心版本。
    const adminHeaderVer = $('adminSettingsHeaderVersion');
    if (adminHeaderVer) {
      const rawVer = (window.__APP_CONFIG__ && window.__APP_CONFIG__.appVersion) ? String(window.__APP_CONFIG__.appVersion).trim() : 'unknown';
      adminHeaderVer.textContent = rawVer.startsWith('v') ? rawVer : ('v' + rawVer);
    }

    try {
      const res = await fetch('/api/admin/settings', {
        headers: {}
      });
      if (!res.ok) {
        // Token invalid/expired. Single-user mode has no login to fall back to,
        // so never send the user to a login overlay that cannot authorise them.
        if (state.isSingleUser) {
          showToast('❌ 系統設定載入失敗', 'error');
          return;
        }
        state.isAdmin = false;
        closeAdminModal();
        openLoginOverlay();
        return;
      }
      const data = await res.json();
      $('settingsSiteName').value = data.settings.siteName || 'mdWebview';
      if ($('settingsSiteUrl')) $('settingsSiteUrl').value = data.settings.siteUrl || '';
      $('settingsMdRoot').value = data.settings.mdRoot;
      $('settingsFontSize').value = data.settings.defaultFontSize;
      $('settingsTheme').value = data.settings.defaultTheme;
      $('settingsEnableVersion').checked = !!data.settings.enableVersion;
      $('settingsVersion').value = data.settings.version || '';
      $('settingsEnableDownload').checked = !!data.settings.enableDownload;
      $('settingsDownloadUrl').value = data.settings.downloadUrl || '';
      { const v = $('settingsReaderFooterVerse'); if (v) v.value = data.settings.readerFooterVerse || ''; }
      { const v = $('settingsRelatedSites'); if (v) v.value = data.settings.relatedSites || ''; }
      const dictEnabledEl = $('settingsEnableDictionary');
      if (dictEnabledEl) dictEnabledEl.checked = !!data.settings.dictionaryEnabled;
      const dictPathEl = $('settingsDictionaryPath');
      if (dictPathEl) dictPathEl.value = data.settings.dictionaryPath || '';
      const proxEl = $('settingsMaxProximityDistance');
      if (proxEl) proxEl.value = data.settings.maxProximityDistance || 150;
      const searchModeEl = $('settingsDefaultSearchMode');
      if (searchModeEl) searchModeEl.value = (data.settings.defaultSearchMode === 'strict') ? 'strict' : 'loose';
      const tzEl = $('settingsTimezone');
      if (tzEl) tzEl.value = data.settings.timezone || storage.get(STORAGE_KEYS.ADMIN_TZ) || 'auto';
      const announceToggleEl = $('settingsEnableAnnouncement');
      if (announceToggleEl) announceToggleEl.checked = !!data.settings.enableAnnouncement;
      const announceCountEl = $('settingsAnnouncementCollapsed');
      if (announceCountEl) {
        const n = data.settings.announcementCollapsedCount;
        announceCountEl.value = String(Number.isFinite(n) ? n : HOME_NOTICE_COLLAPSED);
        if (announceCountEl.value === '') announceCountEl.value = String(HOME_NOTICE_COLLAPSED);
      }
      if (typeof syncFooterToggleInputs === 'function') syncFooterToggleInputs();
      $('adminSettingsOverlay').style.display = 'flex';
      document.body.classList.add('modal-open');
      setAdminDirty(false);
      renderAdminSideUser();
      showInitialAdminPage(initialPage);

      // Preload data for the other admin tabs so they are populated the moment
      // the panel opens. Analytics and SEO reporting only exist for a public
      // site, so a single-user bundle skips those two requests entirely rather
      // than firing fetches that are answered with 404.
      const preloads = [
        loadSuggestSettings(data.settings).catch(() => {}),
        fetchAdminLogs().catch(() => {})
      ];
      if (!state.isSingleUser) {
        preloads.push(loadAdminAnalytics().catch(() => {}));
      }
      Promise.all(preloads);
      enhanceAdminCards();
      wireAdminConfigLights();
      refreshAdminConfigLights();
      preloadAdminLights(data.settings);
    } catch (err) {
      console.error('Error fetching settings:', err);
      showToast('❌ 系統設定載入失敗', 'error');
    }
  }

  // ═══════════════════════════════════════════════════════════
  // §21.5 後台記錄分頁、數據分析（含朗讀、分享） → 已搬到 admin-analytics.js（2026-12）
  // ═══════════════════════════════════════════════════════════
  // 這裡只留轉接：第一次用到才建立，需要的工具從這裡傳進去，呼叫端不用改。
  // 數據分析的期間：app.js 的期間按鈕會改它，所以留在這裡，給 admin-analytics.js 讀取函式
  let stateAnalyticsRange = '1d';
  function getAnalyticsRange() { return stateAnalyticsRange; }
  let _adminAnalytics = null;
  function adminAnalytics() {
    if (!_adminAnalytics) _adminAnalytics = window.MdwAdminAnalytics.create({ STORAGE_KEYS, accountApi, activateSearchPanel, activeLocale, closeAdminModal, escHtml, fmtTtsDuration, getAnalyticsRange, openFile, renderAnalyticsTrendChart, renderInteractiveChart, runDictSearch, showToast, storage, toggleDictSidebar, updateLogsPageLight });
    return _adminAnalytics;
  }
  function fetchAdminLogs(...args) { return adminAnalytics().fetchAdminLogs(...args); }
  function formatTimestampWithTZ(...args) { return adminAnalytics().formatTimestampWithTZ(...args); }
  function getEffectiveTimezone(...args) { return adminAnalytics().getEffectiveTimezone(...args); }
  function hasAdminLogs(...args) { return adminAnalytics().hasAdminLogs(...args); }
  function loadAdminAnalytics(...args) { return adminAnalytics().loadAdminAnalytics(...args); }
  function renderAdminLogs(...args) { return adminAnalytics().renderAdminLogs(...args); }
  function setupAdminLogControls(...args) { return adminAnalytics().setupAdminLogControls(...args); }
  function setupAnalyticsTableFilter(...args) { return adminAnalytics().setupAnalyticsTableFilter(...args); }
  function shareSlotLabel(...args) { return adminAnalytics().shareSlotLabel(...args); }

  // ── §21.6 Settings Forms, Article Picker, Suggest & SEO ────────
  // 分頁切換與表單綁定、文章挑選器、推薦清單設定、Sitemap 與 SEO 工具。

  // ── 後台頁面導覽 ──
  // 每個導覽項目（index.html .admin-nav-item）宣告它屬於哪個內部分頁（data-pane）
  // 以及要顯示哪幾張卡片（data-cards，空白＝整個分頁）。同一個分頁裡切頁面
  // 只是換顯示的卡片，不重新載入資料；換到別的分頁才執行該分頁的載入。
  // 目前頁面記在網址 #admin/<頁面>（重新整理後留在原處）與 localStorage。
  const ADMIN_PANES = {
    config: 'adminPaneConfig', seo: 'adminPaneSeo', hardware: 'adminPaneHardware',
    logs: 'adminPaneLogs', analytics: 'adminPaneAnalytics', suggest: 'adminPaneSuggest',
    users: 'adminPaneUsers', accountsys: 'adminPaneAccountSystem', reports: 'adminPaneReports',
    backup: 'adminPaneBackup', overview: 'adminPaneOverview', tts: 'adminPaneTts', listen: 'adminPaneListen',
    errors: 'adminPaneErrors', feedback: 'adminPaneFeedback',
    sutranames: 'adminPaneSutraNames'
  };
  const ADMIN_HASH_PREFIX = '#admin';
  let adminCurrentPane = null;
  let adminCurrentPage = null;

  function adminNavItems() {
    return Array.from($$('.admin-nav-item', $('adminNav')));
  }

  function adminNavItem(page) {
    return page ? document.querySelector(`.admin-nav-item[data-page="${page}"]`) : null;
  }

  /** 單機模式藏起的頁面（data-web-only）不能進入。 */
  function isAdminNavAvailable(btn) {
    if (!btn) return false;
    if (state.isSingleUser === true && btn.closest('[data-web-only]')) return false;
    return true;
  }

  function isAdminNarrow() {
    return window.matchMedia('(max-width: 768px)').matches;
  }

  /** 網址上的 #admin/<頁面>；沒有則回傳 null。 */
  function adminPageFromHash() {
    const h = window.location.hash || '';
    if (h !== ADMIN_HASH_PREFIX && !h.startsWith(ADMIN_HASH_PREFIX + '/')) return null;
    return decodeURIComponent(h.slice(ADMIN_HASH_PREFIX.length + 1));
  }

  function setAdminHash(page) {
    const h = window.location.hash || '';
    // 只動屬於後台的雜湊，閱讀用的 #file= 等舊格式不碰
    if (h && h !== ADMIN_HASH_PREFIX && !h.startsWith(ADMIN_HASH_PREFIX + '/')) return;
    const next = page === null ? '' : (page ? `${ADMIN_HASH_PREFIX}/${encodeURIComponent(page)}` : ADMIN_HASH_PREFIX);
    if (h === next) return;
    history.replaceState(history.state, '', window.location.pathname + window.location.search + next);
  }

  function runAdminPaneLoader(paneKey) {
    switch (paneKey) {
      case 'seo': loadSeoSettings(); updateOgLivePreview(); break;
      case 'hardware': loadHardwareStats(); setupHardwareAutoRefresh(); break;
      case 'logs': fetchAdminLogs(); break;
      case 'analytics': loadAdminAnalytics(); break;
      case 'suggest': loadSuggestSettings(); break;
      case 'users': setupAdminAccountEvents(); loadAdminUsersTab(); break;
      case 'reports': setupAdminReportsEvents(); loadAdminReportsTab(); break;
      case 'accountsys': setupAdminAccountEvents(); loadAdminAccountSystemTab(); break;
      case 'backup': setupAdminAccountEvents(); loadAdminBackupPane(); break;
      case 'overview': loadAdminOverview(); break;
      case 'tts': loadAdminTtsPane(); break;
      case 'listen': loadAdminListenPane(); break;
      case 'errors': adminErrors().load(); break;
      case 'feedback': adminFeedback().load(); break;
      case 'sutranames': adminSutraNames().load(); break;
      default: break;
    }
  }

  function hideAdminPanes() {
    if (hwAutoRefreshTimer) {
      clearInterval(hwAutoRefreshTimer);
      hwAutoRefreshTimer = null;
    }
    Object.values(ADMIN_PANES).forEach(id => {
      const p = $(id);
      if (p) { p.style.display = 'none'; p.classList.remove('active'); }
    });
  }

  /**
   * 切到某個後台頁面。page 找不到或在此模式看不到時，改用第一個看得到的頁面。
   * opts.reload：同一個分頁也重新載入資料（例如從外部連進來）。
   */
  function showAdminPage(page, opts = {}) {
    let btn = adminNavItem(page);
    if (!isAdminNavAvailable(btn)) btn = adminNavItems().find(isAdminNavAvailable);
    if (!btn) return;
    page = btn.dataset.page;
    const paneKey = btn.dataset.pane;
    const pane = $(ADMIN_PANES[paneKey]);
    if (!pane) return;
    const paneChanged = paneKey !== adminCurrentPane;
    if (paneChanged) {
      hideAdminPanes();
      pane.style.display = 'block';
      pane.classList.add('active');
      adminCurrentPane = paneKey;
    }
    const keys = (btn.dataset.cards || '').split(',').filter(Boolean);
    pane.querySelectorAll('.config-card[data-card]').forEach(card => {
      card.classList.toggle('admin-page-hidden', keys.length > 0 && !keys.includes(card.dataset.card));
    });
    pane.querySelectorAll('[data-admin-pages]').forEach(el => {
      el.classList.toggle('admin-page-hidden', !el.dataset.adminPages.split(',').includes(page));
    });
    adminNavItems().forEach(b => {
      const on = b === btn;
      b.classList.toggle('active', on);
      if (on) b.setAttribute('aria-current', 'page');
      else b.removeAttribute('aria-current');
    });
    const label = btn.querySelector('.admin-nav-label');
    const group = btn.closest('.admin-nav-group');
    const groupTitle = group && group.querySelector('.admin-nav-group-title');
    $('adminPageTitle').textContent = label ? label.textContent : '後台';
    $('adminPageCrumb').textContent = groupTitle ? `後台 › ${groupTitle.textContent}` : '後台';
    $('adminShell').dataset.view = 'page';
    if (page !== adminCurrentPage || paneChanged) pane.scrollTop = 0;
    adminCurrentPage = page;
    setAdminHash(page);
    refreshAdminSaveBar();
    // 分頁裡還有沒儲存的欄位時不重新載入，否則伺服器的舊值會蓋掉使用者剛改的內容。
    if ((paneChanged || opts.reload) && !adminPaneHasDirty(paneKey)) runAdminPaneLoader(paneKey);
    if (page === 'homepage') loadAdminAnnounceArticles();
    if (opts.focus && isAdminNarrow()) {
      // 手機進到分頁：焦點放在頁面標題，螢幕閱讀器先讀頁名；返回鈕就在它前面一格
      const title = $('adminPageTitle');
      if (title) title.focus({ preventScroll: true });
    }
  }

  /** 手機：回到後台的分組清單。 */
  function showAdminNavList() {
    $('adminShell').dataset.view = 'list';
    setAdminHash('');
    const cur = adminNavItem(adminCurrentPage);
    if (cur) cur.focus({ preventScroll: true });
  }

  /** 打開後台時決定先看哪一頁：網址帶的頁面，否則是總覽（手機則停在分組清單）。 */
  function showInitialAdminPage(pageHint) {
    const fromHash = pageHint !== undefined ? pageHint : adminPageFromHash();
    showAdminPage(fromHash || 'overview', { reload: true });
    if (!fromHash && isAdminNarrow()) showAdminNavList();
  }

  /** 讓某張卡片所在的頁面出現（開站設定的「前往」用）。 */
  function showAdminPageForCard(cardKey) {
    const btn = adminNavItems().find(b => (b.dataset.cards || '').split(',').includes(cardKey));
    if (btn) showAdminPage(btn.dataset.page);
  }

  /**
   * 沒有卡片燈號的頁面（系統狀態、日誌、數據分析、推薦閱讀…）由這裡回報整頁的燈。
   * 和卡片燈號一起比較，取最嚴重的那個。
   */
  const adminPageLights = {};
  function setAdminPageLight(page, level, text) {
    adminPageLights[page] = { level, text: text || '' };
    updateAdminNavLights();
  }

  /** 導覽上的燈號：取該頁所有卡片裡最嚴重的燈。 */
  let adminNavLightsQueued = false;
  function updateAdminNavLights() {
    if (adminNavLightsQueued) return;
    adminNavLightsQueued = true;
    requestAnimationFrame(() => {
      adminNavLightsQueued = false;
      adminNavItems().forEach(btn => {
        const pane = $(ADMIN_PANES[btn.dataset.pane]);
        const dot = btn.querySelector('.admin-nav-light');
        if (!pane || !dot) return;
        const keys = (btn.dataset.cards || '').split(',').filter(Boolean);
        let worst = 'off';
        let worstText = '';
        pane.querySelectorAll('.config-card[data-card]').forEach(card => {
          if (keys.length && !keys.includes(card.dataset.card)) return;
          const light = card.querySelector('.status-light');
          if (!light) return;
          const lv = ['bad', 'warn', 'ok'].find(x => light.classList.contains(x)) || 'off';
          if (ADMIN_LIGHT_RANK[lv] > ADMIN_LIGHT_RANK[worst]) {
            worst = lv;
            worstText = lv === 'off' ? '' : (card.querySelector('.status-light-text') || {}).textContent || '';
          }
        });
        if (btn.dataset.page === 'overview') return; // 總覽的燈號由待辦決定
        const pageLight = adminPageLights[btn.dataset.page];
        if (pageLight && (ADMIN_LIGHT_RANK[pageLight.level] > ADMIN_LIGHT_RANK[worst] || (worst === 'off' && !worstText))) {
          worst = pageLight.level;
          worstText = pageLight.text;
        }
        // 灰色空心燈＝沒有需要注意的事、或這項功能沒有啟用；讀取完之前也先顯示灰燈
        dot.className = `admin-nav-light ${worst}`;
        dot.title = worstText || ADMIN_LIGHT_LABEL[worst] || '';
        btn.dataset.light = worst;
        btn.dataset.lightText = worstText;
      });
      renderAdminOverviewStatus();
    });
  }

  // ═══════════════════════════════════════════════════════════
  // §21.6 後台總覽（待辦、趨勢、健康狀態、朗讀預先生成、狀態燈預載） → 已搬到 admin-overview.js（2026-12）
  // ═══════════════════════════════════════════════════════════
  // 這裡只留轉接：第一次用到才建立，需要的工具從這裡傳進去，呼叫端不用改。
  /** 目前的後台分頁（會變，所以給函式不給值）。 */
  function getAdminCurrentPane() { return adminCurrentPane; }
  let _adminOverview = null;
  function adminOverview() {
    if (!_adminOverview) _adminOverview = window.MdwAdminOverview.create({ ADMIN_LIGHT_LABEL, ADMIN_LIGHT_RANK, ADMIN_PANES, TTS_JOB_STATE, accountApi, adminNavItem, adminNavItems, closeAdminModal, escHtml, formatBytes, formatUptime, getAdminCurrentPage, getAdminCurrentPane, getEffectiveTimezone, isAdminNavAvailable, loadAdminAccountSystemTab, loadAdminReportsTab, loadAdminUsersTab, loadSeoSettings, openAccountSettings, preloadAdminPageLights, refreshAdminConfigLights, refreshTtsAdminLight, setAdminPageLight, setupAdminAccountEvents, setupAdminReportsEvents, showAdminPage, showToast, smoothBehavior, state, ttsAdmin, ttsAdminApi, ttsJobProgress, updateAnalyticsPageLight });
    return _adminOverview;
  }
  function loadAdminOverview(...args) { return adminOverview().loadAdminOverview(...args); }
  function preloadAdminLights(...args) { return adminOverview().preloadAdminLights(...args); }
  function renderAdminOverviewStatus(...args) { return adminOverview().renderAdminOverviewStatus(...args); }
  function updateHardwarePageLight(...args) { return adminOverview().updateHardwarePageLight(...args); }

  // 近期錯誤頁（admin-errors.js）：第一次用到才建立，需要的 app.js 工具由這裡傳進去
  let adminErrorsInst = null;
  function adminErrors() {
    if (!adminErrorsInst) {
      const mod = window.MdwAdminErrors;
      adminErrorsInst = mod ? mod.create({
        escHtml, showToast, setAdminPageLight, timezone: getEffectiveTimezone
      }) : { load() {}, refreshLight() {}, updateLight() {} };
    }
    return adminErrorsInst;
  }

  // 經名對照頁（admin-sutra-names.js）：第一次用到才建立
  let adminSutraNamesInst = null;
  function adminSutraNames() {
    if (!adminSutraNamesInst) {
      adminSutraNamesInst = window.MdwAdminSutraNames.create({
        escHtml, showToast, setAdminPageLight, reloadNames: () => sutraNamesMod().load(true)
      });
    }
    return adminSutraNamesInst;
  }

  // 讀者回饋頁（admin-feedback.js）：第一次用到才建立
  let adminFeedbackInst = null;
  function adminFeedback() {
    if (!adminFeedbackInst) {
      const mod = window.MdwAdminFeedback;
      adminFeedbackInst = mod ? mod.create({
        escHtml, showToast, setAdminPageLight, timezone: getEffectiveTimezone
      }) : { load() {}, updateLight() {} };
    }
    return adminFeedbackInst;
  }

  /** 日誌頁的燈：近 24 小時有錯誤就亮黃燈。 */
  function updateLogsPageLight(data) {
    if (!data) { setAdminPageLight('logs', 'warn', '無法讀取系統日誌'); return; }
    const since = Date.now() - 24 * 3600 * 1000;
    const errs = (Array.isArray(data.logs) ? data.logs : []).filter(l => l && l.level === 'ERROR' && Date.parse(l.timestamp) >= since).length;
    setAdminPageLight('logs', errs ? 'warn' : 'ok', errs ? `近 24 小時有 ${errs} 筆錯誤` : '近 24 小時沒有錯誤');
  }

  /** 數據分析頁的燈：讀得到今天的數據就是綠燈。 */
  /** week：range=7d 的結果；最後一格是後台時區的今天。 */
  function updateAnalyticsPageLight(week) {
    if (!week || !week.summary) { setAdminPageLight('analytics', 'warn', '無法讀取數據分析'); return; }
    const trend = week.dailyTrend || [];
    const t = trend[trend.length - 1] || {};
    setAdminPageLight('analytics', 'ok', `今日 ${(t.views || 0).toLocaleString()} 次閱讀`);
  }

  function updateReadingPageLight() {
    const theme = $('settingsTheme');
    const font = $('settingsFontSize');
    const themeName = theme && theme.selectedOptions[0] ? theme.selectedOptions[0].textContent.trim() : '';
    setAdminCardLight('reading', 'ok', `預設${themeName ? `主題 ${themeName}` : '主題'}${font && font.value ? `・字級 ${font.value}` : ''}`);
  }

  /**
   * 沒有卡片燈號的頁面：打開後台時在背後各讀一次，導覽的紅綠燈才會一開始就齊全
   * （系統狀態、日誌、數據分析、推薦閱讀、聽經目錄、朗讀、讀音校正）。
   */
  async function preloadAdminPageLights() {
    const wait = (ms) => new Promise(res => setTimeout(res, ms));
    const get = async (url) => {
      for (let n = 0; n < 3; n++) {
        try {
          const r = await fetch(url);
          if (r.status === 429) { await wait(1100); continue; }
          return r.ok ? await r.json() : null;
        } catch (_) { return null; }
      }
      return null;
    };
    const steps = [];
    if (adminCurrentPane !== 'hardware' && adminCurrentPane !== 'overview') steps.push(() => get('/api/admin/hardware').then(updateHardwarePageLight));
    if (adminCurrentPane !== 'logs') steps.push(() => get('/api/admin/logs').then(updateLogsPageLight));
    if (adminCurrentPane !== 'errors') steps.push(() => get('/api/admin/errors').then(d => adminErrors().updateLight(d)));
    if (!state.isSingleUser && adminCurrentPane !== 'feedback') steps.push(() => get('/api/admin/feedback?status=open&limit=1').then(d => adminFeedback().updateLight(d)));
    if (!state.isSingleUser && adminCurrentPane !== 'overview' && adminCurrentPane !== 'analytics') {
      steps.push(() => get(`/api/admin/analytics?range=7d&tz=${encodeURIComponent(getEffectiveTimezone())}`).then(updateAnalyticsPageLight));
    }
    if (adminCurrentPane !== 'suggest') steps.push(() => loadDailyVerseStatus());
    if (adminCurrentPane !== 'listen') {
      steps.push(() => ttsAdminApi('/api/admin/listen/catalog').then(r => {
        if (r.ok) updateListenCatalogLight(r.data);
        else setAdminCardLight('listenlist', 'bad', r.data.error || '無法載入');
      }));
    }
    if (adminCurrentPane !== 'tts') {
      if (adminCurrentPane !== 'overview') steps.push(() => refreshTtsAdminLight());
      steps.push(() => refreshTtsReportsLight());
    }
    // 打開後台的第一秒已經有幾十個請求：先等過這一秒，之後每項間隔一下，避免撞到每秒 30 次的限速
    await wait(1100);
    for (const step of steps) {
      try { await step(); } catch (_) { /* 單一頁讀不到不影響其他頁 */ }
      await wait(120);
    }
  }


  /** 左欄底部顯示目前登入的管理員；單機模式沒有登入，也就沒有登出。 */
  function renderAdminSideUser() {
    const u = state.account && state.account.user;
    const name = state.isSingleUser ? '單機模式' : (u && (u.displayName || u.username || u.email)) || '管理員';
    $('adminSideUser').textContent = name;
    $('adminSideAvatar').textContent = (name || 'A').trim().charAt(0).toUpperCase();
    $('adminSideLogoutBtn').hidden = !!state.isSingleUser;
  }
  // ═══════════════════════════════════════════════════════════
  // §21.6 後台 ⌘K 搜尋 → 已搬到 admin-search.js（2026-12）
  // ═══════════════════════════════════════════════════════════
  // 這裡只留轉接：第一次用到才建立，需要的工具從這裡傳進去，呼叫端不用改。
  let _adminSearch = null;
  function adminSearch() {
    if (!_adminSearch) _adminSearch = window.MdwAdminSearch.create({ ADMIN_PANES, adminNavItems, escHtml, isAdminNavAvailable, setAdminCardCollapsed, showAdminPage, smoothBehavior, state });
    return _adminSearch;
  }
  // 全站鍵盤處理（Esc）與關閉後台都會問：後台搜尋還沒建立就不必載入
  function closeAdminSearch(...args) { return _adminSearch ? _adminSearch.closeAdminSearch(...args) : undefined; }
  // 全站鍵盤處理（Esc）與關閉後台都會問：後台搜尋還沒建立就不必載入
  function isAdminSearchOpen(...args) { return _adminSearch ? _adminSearch.isAdminSearchOpen(...args) : false; }
  function openAdminSearch(...args) { return adminSearch().openAdminSearch(...args); }
  function setupAdminSearch(...args) { return adminSearch().setupAdminSearch(...args); }

  /** 「備份與還原」頁：網站設定 JSON 不需載入；帳號資料庫狀態與備份清單只在公開網站有。 */
  async function loadAdminBackupPane() {
    enhanceAdminCards();
    if (state.isSingleUser) return;
    const ov = await accountApi('/api/admin/accounts-overview');
    if (ov.ok) renderAdminDbStatus(ov.data.database);
    await loadAdminBackups();
  }

  function setupAdminTabEvents() {
    if (state._adminTabEventsSetup) return;
    state._adminTabEventsSetup = true;

    const refreshBtn = $('adminLogRefreshBtn');
    const searchInput = $('adminLogSearchInput');
    const settingsTzSelect = $('settingsTimezone');

    adminNavItems().forEach(btn => {
      btn.addEventListener('click', () => showAdminPage(btn.dataset.page, { focus: true }));
    });
    const backBtn = $('adminBackBtn');
    if (backBtn) backBtn.addEventListener('click', showAdminNavList);
    const mainClose = $('adminMainCloseBtn');
    if (mainClose) mainClose.addEventListener('click', () => closeAdminModal());
    $('adminSideLogoutBtn').addEventListener('click', () => $('settingsLogoutBtn').click());
    setupAdminSearch();
    $('adminShell').addEventListener('click', (e) => {
      const go = e.target.closest('[data-goto-page]');
      if (go) { e.preventDefault(); showAdminPage(go.dataset.gotoPage, { focus: true }); }
    });
    setupAdminDirtyTracking();

    if (settingsTzSelect) {
      settingsTzSelect.addEventListener('change', () => {
        const val = settingsTzSelect.value;
        storage.set(STORAGE_KEYS.ADMIN_TZ, val);
        if (hasAdminLogs()) renderAdminLogs();
        if ($('adminPaneAnalytics') && $('adminPaneAnalytics').style.display !== 'none') {
          loadAdminAnalytics();
        }
      });
    }

    const rangeNav = $('analyticsRangeNav');
    if (rangeNav) {
      rangeNav.querySelectorAll('.analytics-range-btn').forEach(btn => {
        btn.addEventListener('click', (e) => {
          rangeNav.querySelectorAll('.analytics-range-btn').forEach(b => b.classList.remove('active'));
          e.currentTarget.classList.add('active');
          stateAnalyticsRange = e.currentTarget.getAttribute('data-range') || '7d';
          loadAdminAnalytics();
        });
      });
    }

    const csvExportBtn = $('analyticsExportCsvBtn');
    const jsonExportBtn = $('analyticsExportJsonBtn');

    const exportAnalytics = async (format) => {
      const tz = getEffectiveTimezone();
      const params = new URLSearchParams({ range: stateAnalyticsRange, format, tz });
      try {
        const response = await fetch(`/api/admin/analytics/export?${params}`, {
          headers: {}
        });
        if (!response.ok) throw new Error(`HTTP ${response.status}`);
        const blob = await response.blob();
        const url = URL.createObjectURL(blob);
        const link = document.createElement('a');
        link.href = url;
        link.download = `analytics-report-${stateAnalyticsRange}.${format}`;
        document.body.appendChild(link);
        link.click();
        link.remove();
        setTimeout(() => URL.revokeObjectURL(url), 1000);
        showToast(`📥 已匯出分析數據報告 (${format.toUpperCase()})`, 'success');
      } catch (err) {
        console.warn('[Analytics] Export failed:', err);
        showToast('❌ 分析數據報告匯出失敗', 'error');
      }
    };

    if (csvExportBtn) csvExportBtn.addEventListener('click', () => exportAnalytics('csv'));
    if (jsonExportBtn) jsonExportBtn.addEventListener('click', () => exportAnalytics('json'));

    if (refreshBtn) {
      refreshBtn.addEventListener('click', () => {
        fetchAdminLogs().then(ok => showToast(ok ? '系統日誌與狀態已更新' : '系統日誌讀取失敗，請稍後再試', ok ? 'success' : 'error'));
      });
    }

    if (searchInput) {
      searchInput.addEventListener('input', debounce(() => renderAdminLogs(), 200));
    }

    // Initialize all admin enhancement handlers
    setupPathDiagnostics();
    setupConfigBackupAndRestore();
    setupHardwareClearCache();
    setupArticlePicker();
    setupSeoSitemapActions();
    setupAdminLogControls();
    setupAnalyticsTableFilter();
    setupAdminDirtyTracking();

    // Suggest form events (only once)
    setupSuggestFormEvents();
  }

  // ═══════════════════════════════════════════════════════════
  // §21.6 後台設定表單：文章挑選器、分享預覽、Sitemap、推薦清單、分享卡圖庫、每日一句 → 已搬到 admin-settings.js（2026-12）
  // ═══════════════════════════════════════════════════════════
  // 這裡只留轉接：第一次用到才建立，需要的工具從這裡傳進去，呼叫端不用改。
  // 最近一次讀到的後台設定：app.js 與拆出的後台檔都會更新，所以讀寫都經過函式
  function getLastAdminSettings() { return _lastAdminSettings; }
  function setLastAdminSettings(v) { _lastAdminSettings = v; }
  let _adminSettings = null;
  function adminSettings() {
    if (!_adminSettings) _adminSettings = window.MdwAdminSettings.create({ ADMIN_LIGHT_LABEL, closeAdminModal, escHtml, fetchSeoStats, fetchSuggestList, formatBytes, formatSitemapDateTime, getLastAdminSettings, markAdminSaved, refreshAdminSaveBar, rememberAdminField, setAdminPageLight, setLastAdminSettings, setupAdminSeoEvents, showToast, state });
    return _adminSettings;
  }
  function loadDailyVerseStatus(...args) { return adminSettings().loadDailyVerseStatus(...args); }
  function loadSuggestSettings(...args) { return adminSettings().loadSuggestSettings(...args); }
  function setupArticlePicker(...args) { return adminSettings().setupArticlePicker(...args); }
  function setupSeoSitemapActions(...args) { return adminSettings().setupSeoSitemapActions(...args); }
  function setupSuggestFormEvents(...args) { return adminSettings().setupSuggestFormEvents(...args); }
  function updateOgLivePreview(...args) { return adminSettings().updateOgLivePreview(...args); }

  // ═══════════════════════════════════════════════════════════
  // §21.6b 後台「公告說明文章」卡片 → admin-announce.js（2026-12）
  // ═══════════════════════════════════════════════════════════
  let _adminAnnounce = null;
  function adminAnnounce() {
    if (!_adminAnnounce) _adminAnnounce = window.MdwAdminAnnounce.create({ a11yAnnounce, escHtml, fetchSuggestList, getLastAdminSettings, openAnnouncementArticle, showToast, smoothBehavior });
    return _adminAnnounce;
  }
  function loadAdminAnnounceArticles() { if (window.MdwAdminAnnounce) adminAnnounce().load(); }
  function renderAdminAnnounceArticles() { if (_adminAnnounce) _adminAnnounce.render(); }

  // ═══════════════════════════════════════════════════════════
  // §21.6 後台 SEO 設定分頁 → 已搬到 admin-seo.js（2026-12）
  // ═══════════════════════════════════════════════════════════
  // 這裡只留轉接：第一次用到才建立，需要的工具從這裡傳進去，呼叫端不用改。
  let _adminSeo = null;
  function adminSeo() {
    if (!_adminSeo) _adminSeo = window.MdwAdminSeo.create({ closeAdminModal, getLastAdminSettings, markAdminSaved, setLastAdminSettings, showToast, updateOgLivePreview });
    return _adminSeo;
  }
  function fetchSeoStats(...args) { return adminSeo().fetchSeoStats(...args); }
  function formatSitemapDateTime(...args) { return adminSeo().formatSitemapDateTime(...args); }
  function loadSeoSettings(...args) { return adminSeo().loadSeoSettings(...args); }
  function setupAdminSeoEvents(...args) { return adminSeo().setupAdminSeoEvents(...args); }


  // ═══════════════════════════════════════════════════════════
  // §21.8 朗讀（TTS）後台 → 已搬到 admin-tts.js（2026-12）
  // ═══════════════════════════════════════════════════════════
  // 這裡只留轉接：第一次用到才建立，需要的工具從這裡傳進去，呼叫端不用改。
  // 朗讀後台的狀態與工作狀態名稱：admin-tts.js 與 app.js（總覽、聽經目錄後台）共用
  const ttsAdmin = { data: null, probe: null, wired: false, jobsTimer: null, previewAudio: null };
  const TTS_JOB_STATE = { queued: '排隊中', running: '生成中', paused: '已暫停', done: '完成', cancelled: '已取消' };
  /** 目前的後台頁面（會變，所以給函式不給值）。 */
  function getAdminCurrentPage() { return adminCurrentPage; }
  let _adminTts = null;
  function adminTts() {
    if (!_adminTts) _adminTts = window.MdwAdminTts.create({ TTS_JOB_STATE, a11yAnnounce, accountApi, adminDirtyEntries, escHtml, formatBytes, getAdminCurrentPage, homeAllFiles, homeSearchKey, homeTitleMatches, markAdminSaved, refreshAdminSaveBar, refreshTtsStatus, rememberAdminField, setAdminCardLight, showToast, state, trimTtsVoiceName, ttsAdmin, ttsScheduleRepaint });
    return _adminTts;
  }
  function fmtTtsDuration(...args) { return adminTts().fmtTtsDuration(...args); }
  function loadAdminTtsPane(...args) { return adminTts().loadAdminTtsPane(...args); }
  function refreshTtsAdminLight(...args) { return adminTts().refreshTtsAdminLight(...args); }
  function refreshTtsReportsLight(...args) { return adminTts().refreshTtsReportsLight(...args); }
  function renderTtsLcEstimate(...args) { return adminTts().renderTtsLcEstimate(...args); }
  function ttsAdminApi(...args) { return adminTts().ttsAdminApi(...args); }
  function ttsAdminPregenVoices(...args) { return adminTts().ttsAdminPregenVoices(...args); }
  function ttsJobProgress(...args) { return adminTts().ttsJobProgress(...args); }


  // ═══════════════════════════════════════════════════════════
  // §21.9 聽經目錄後台 → 已搬到 admin-listen.js（2026-12）
  // ═══════════════════════════════════════════════════════════
  // 這裡只留轉接：第一次用到才建立，需要的工具從這裡傳進去，呼叫端不用改。
  let _adminListen = null;
  function adminListen() {
    if (!_adminListen) _adminListen = window.MdwAdminListen.create({ a11yAnnounce, escHtml, homeAllFiles, isAdminNarrow, listenDuration, listenMinutes, listenRt, renderTtsLcEstimate, setAdminCardLight, showToast, ttsAdmin, ttsAdminApi, ttsAdminPregenVoices });
    return _adminListen;
  }
  function loadAdminListenPane(...args) { return adminListen().loadAdminListenPane(...args); }
  function updateListenCatalogLight(...args) { return adminListen().updateListenCatalogLight(...args); }


  // ═══════════════════════════════════════════════════════════
  // §21.7 使用者帳號（登入、註冊、我的帳號） → 已搬到 account-ui.js（2026-12）
  // ═══════════════════════════════════════════════════════════
  // 這裡只留轉接：第一次用到才建立，需要的工具從這裡傳進去，呼叫端不用改。
  // PROVIDER_LABELS 這裡也會用，留在這裡宣告；watchApiUnauthorized 載入時就要包住 fetch，留在這裡。
  let _accountUiMod = null;
  function accountUiMod() {
    if (!_accountUiMod) _accountUiMod = window.MdwAccountUi.create({ $, $$, LIGHT_THEMES, PROVIDER_LABELS, adminPageFromHash, animateOut, applyDisplayScript, stepFontSize, cancelLeave, chooseTheme, dismissDisplayScriptNotice, escHtml, finishLibrarySyncBeforeLogout, isLeaving, makeQuoteCard, normalizeDisplayScript, onLibraryAccountChange, openLibrary, openSettingsOverlay, openUserSettingsOverlay, placeUnder, refreshTtsStatus, setupLibrary, setupLibrarySync, setupOfflinePassages, showToast, state, takePendingQuoteCard, ttsClearAllOffline, ttsOfflineCounts, ttsResumeAfterLogin, ttsRt, updateLibraryCount });
    return _accountUiMod;
  }
  function accountApi(...args) { return accountUiMod().accountApi(...args); }
  function withReauth(...args) { return accountUiMod().withReauth(...args); }
  function fmtDateTime(...args) { return accountUiMod().fmtDateTime(...args); }
  function showBox(...args) { return accountUiMod().showBox(...args); }
  function accountsEnabled(...args) { return accountUiMod().accountsEnabled(...args); }
  function updateUserMenu(...args) { return accountUiMod().updateUserMenu(...args); }
  function updateUserMenuScript(...args) { return accountUiMod().updateUserMenuScript(...args); }
  function updateUserMenuTheme(...args) { return accountUiMod().updateUserMenuTheme(...args); }
  function isUserMenuOpen(...args) { return accountUiMod().isUserMenuOpen(...args); }
  function closeUserMenu(...args) { return accountUiMod().closeUserMenu(...args); }
  function userMenuAction(...args) { return accountUiMod().userMenuAction(...args); }
  function setupUserMenu(...args) { return accountUiMod().setupUserMenu(...args); }
  function initAccounts(...args) { return accountUiMod().initAccounts(...args); }
  function updateLegalLinks(...args) { return accountUiMod().updateLegalLinks(...args); }
  function onApiUnauthorized(...args) { return accountUiMod().onApiUnauthorized(...args); }
  function refreshAccountMe(...args) { return accountUiMod().refreshAccountMe(...args); }
  function setAccountUser(...args) { return accountUiMod().setAccountUser(...args); }
  // 對讀的第二篇要登入時，用主頁的登入視窗（第三方登入要整頁跳轉，內嵌頁做不到）
  function openAccountAuth(...args) { return splitMod().isPane ? window.parent.mdwSplit.login(...args) : accountUiMod().openAccountAuth(...args); }
  function loadTurnstile(...args) { return accountUiMod().loadTurnstile(...args); }
  function openAccountSettings(...args) { return accountUiMod().openAccountSettings(...args); }

  const PROVIDER_LABELS = { google: 'Google', facebook: 'Facebook', apple: 'Apple' };
  const libraryUi = (() => {
    const saved = storage.getJson(STORAGE_KEYS.LIBRARY_PREFS, null) || {};
    return {
      // 手機抽屜的本篇筆記排第一；第一次打開（沒存過分頁）就從筆記開始
      tab: saved.tab === 'recent' || saved.tab === 'bookmarks' || saved.tab === 'offline' ? saved.tab : 'notes',
      sort: saved.sort === 'name' ? 'name' : 'new',
      collapsed: (saved.collapsed && typeof saved.collapsed === 'object') ? saved.collapsed : {},
      // 書籤下的劃重點清單哪些是展開的（以檔案路徑為 key）
      hlOpen: (saved.hlOpen && typeof saved.hlOpen === 'object') ? saved.hlOpen : {},
      q: ''
    };
  })();
  /** 看住所有 /api/admin/… 與 /api/me/… 的回應：401 就交給 onApiUnauthorized。 */
  (function watchApiUnauthorized() {
    if (typeof window.fetch !== 'function' || window.fetch.__mdwWatched) return;
    const orig = window.fetch.bind(window);
    const watched = function (input, init) {
      return orig(input, init).then((res) => {
        try {
          if (res && res.status === 401) {
            const url = typeof input === 'string' ? input : (input && input.url) || '';
            const p = url.replace(/^https?:\/\/[^/]+/, '');
            if (/^\/api\/(admin\/|me[/?]|me$)/.test(p)) onApiUnauthorized();
          }
        } catch (_) { /* 不影響原本的請求 */ }
        return res;
      });
    };
    watched.__mdwWatched = true;
    window.fetch = watched;
  })();
  // ═══════════════════════════════════════════════════════════
  // §21.7（後半）後台：使用者、活躍帳號、帳號系統、第三方登入、寄信、報表信 → 已搬到 admin-accounts.js（2026-12）
  // ═══════════════════════════════════════════════════════════
  // 這裡只留轉接：第一次用到才建立，需要的工具從這裡傳進去，呼叫端不用改。
  // 狀態燈的文字與輕重：admin-accounts.js 與 app.js（總覽、其他後台頁）共用
  const ADMIN_LIGHT_LABEL = { ok: '正常', warn: '注意', bad: '異常', off: '未啟用' };
  const ADMIN_LIGHT_RANK = { off: 0, ok: 1, warn: 2, bad: 3 };
  let _adminAccounts = null;
  function adminAccounts() {
    if (!_adminAccounts) _adminAccounts = window.MdwAdminAccounts.create({ ADMIN_LIGHT_LABEL, ADMIN_LIGHT_RANK, PROVIDER_LABELS, accountApi, closeAdminModal, debounce, downloadBlob, escHtml, fmtDateTime, formatBytes, loadTurnstile, markAdminSaved, openLoginOverlay, refreshAdminSaveBar, rememberAdminField, setAccountUser, showAdminPage, showAdminPageForCard, showBox, showToast, smoothBehavior, state, updateAdminNavLights, updateLegalLinks, updateReadingPageLight, withReauth });
    return _adminAccounts;
  }

  function enhanceAdminCards(...args) { return adminAccounts().enhanceAdminCards(...args); }
  function loadAdminAccountSystemTab(...args) { return adminAccounts().loadAdminAccountSystemTab(...args); }
  function loadAdminBackups(...args) { return adminAccounts().loadAdminBackups(...args); }
  function loadAdminReportsTab(...args) { return adminAccounts().loadAdminReportsTab(...args); }
  function loadAdminUsersTab(...args) { return adminAccounts().loadAdminUsersTab(...args); }
  function refreshAdminConfigLights(...args) { return adminAccounts().refreshAdminConfigLights(...args); }
  function refreshAdminSetupDot(...args) { return adminAccounts().refreshAdminSetupDot(...args); }
  function renderAdminDbStatus(...args) { return adminAccounts().renderAdminDbStatus(...args); }
  function setAdminCardCollapsed(...args) { return adminAccounts().setAdminCardCollapsed(...args); }
  function setAdminCardLight(...args) { return adminAccounts().setAdminCardLight(...args); }
  function setupAdminAccountEvents(...args) { return adminAccounts().setupAdminAccountEvents(...args); }
  function setupAdminReportsEvents(...args) { return adminAccounts().setupAdminReportsEvents(...args); }
  function wireAdminConfigLights(...args) { return adminAccounts().wireAdminConfigLights(...args); }


  // ═══════════════════════════════════════════════════════════
  // §22 UTILITIES (escHtml, formatDate, debounce, helpers)
  // ═══════════════════════════════════════════════════════════

  /** 把 Blob 存成檔案（分享圖、後台備份下載共用）。 */
  function downloadBlob(blob, filename) {
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = filename;
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  }

  function debounce(fn, delay) {
    let timer;
    return function (...args) {
      clearTimeout(timer);
      timer = setTimeout(() => fn.apply(this, args), delay);
    };
  }

  function escHtml(str) {
    if (str == null) return '';
    return String(str)
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#39;');
  }

  function escRegex(str) {
    return str.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  }

  // 選字彈窗的圖示（線條風格，隨文字色）
  const SEL_ICON = (d) => `<svg class="sel-ico" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.4" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${d}</svg>`;
  const SEL_ICONS = {
    copy: SEL_ICON('<rect x="5" y="5" width="8.5" height="8.5" rx="1.5"/><path d="M3 10.5V3.5a1 1 0 011-1h6.5"/>'),
    remove: SEL_ICON('<path d="M3 4.5h10M6.5 4.5V3h3v1.5M4.5 4.5l.7 9h5.6l.7-9"/>'),
    dict: SEL_ICON('<path d="M3 2.5h8.5a1 1 0 011 1V13a.5.5 0 01-.5.5H4.5A1.5 1.5 0 013 12V2.5z"/><path d="M3 12a1.5 1.5 0 011.5-1.5h8"/><path d="M5.5 5h4.5M5.5 7.3h3"/>'),
    search: SEL_ICON('<circle cx="7" cy="7" r="4.3"/><path d="M10.2 10.2l3.3 3.3"/>'),
    share: SEL_ICON('<path d="M8 10V2.5M5 5.3L8 2.3l3 3"/><path d="M4.5 7.5H3.5v6h9v-6h-1"/>'),
    more: SEL_ICON('<circle cx="3.5" cy="8" r="1.1" fill="currentColor" stroke="none"/><circle cx="8" cy="8" r="1.1" fill="currentColor" stroke="none"/><circle cx="12.5" cy="8" r="1.1" fill="currentColor" stroke="none"/>'),
    card: SEL_ICON('<rect x="2.5" y="2.5" width="11" height="11" rx="1.5"/><circle cx="6" cy="6" r="1.2"/><path d="M13.5 10.5 10 7.5l-6 6"/>'),
    cite: SEL_ICON('<path d="M3 4h10M3 7h10M3 10h6"/><path d="M11 10.5c1 0 1.8.6 1.8 1.6S12 14 11 14"/>'),
    note: SEL_ICON('<path d="M10.8 2.7l2.5 2.5L6 12.5l-3 .5.5-3z"/><path d="M9.3 4.2l2.5 2.5"/>'),
    find: SEL_ICON('<path d="M3.5 2.5h6l3 3v8h-9z"/><circle cx="7.5" cy="9" r="2"/><path d="M9 10.5l1.5 1.5"/>'),
    speak: SEL_ICON('<path d="M2.5 6.2v3.6h2.4L8.2 12.6V3.4L4.9 6.2z"/><path d="M10.4 5.8a3.2 3.2 0 010 4.4M12.2 4a5.8 5.8 0 010 8"/>'),
    offline: SEL_ICON('<path d="M3 10V8a5 5 0 0110 0v2"/><rect x="2.5" y="9.5" width="2.6" height="4" rx="1"/><rect x="10.9" y="9.5" width="2.6" height="4" rx="1"/><path d="M8 4.8v4.4M6.4 7.7L8 9.3l1.6-1.6"/>'),
  };

  /**
   * 螢幕閱讀器（VoiceOver）的共用補強，不改變任何視覺行為：
   *   1. 左側欄展開／收起時同步 #sidebarToggle 的 aria-expanded。
   *   2. 模態視窗（偏好設定、後台、早安圖、登入…）打開時把焦點移進去、Tab 不會跑到背後，
   *      關閉後焦點回到打開它的按鈕。已自行管理焦點的（書籤抽屜、誦經模式）不在名單內；
   *      打開時焦點若已在視窗裡（該視窗自己聚焦了某欄位）就不搶。
   */
  // 手機：頁頂（麵包屑＋經名）還在畫面上時，標題列的經名膠囊先藏起來，捲過頁頂才出現，
  // 避免一屏同時出現兩三次經名。只在有打開經文時作用（首頁、資料夾總覽等不受影響）。
  // ═══════════════════════════════════════════════════════════
  // §22 介面圖示（emoji 換成線條圖示） → 已搬到 ui-icons.js（2026-12）
  // ═══════════════════════════════════════════════════════════
  // 這裡只留轉接：第一次用到才建立，需要的工具從這裡傳進去，呼叫端不用改。
  let _uiIconsMod = null;
  function uiIconsMod() {
    if (!_uiIconsMod) _uiIconsMod = window.MdwUiIcons.create({ $ });
    return _uiIconsMod;
  }
  function setupEmojiIconSwap(...args) { return uiIconsMod().setupEmojiIconSwap(...args); }

  // ═══════════════════════════════════════════════════════════
  // §22 鍵盤快捷鍵一覽 → 已搬到 shortcuts-help.js（2026-12）
  // ═══════════════════════════════════════════════════════════
  // 這裡只留轉接：第一次用到才建立，需要的工具從這裡傳進去，呼叫端不用改。
  let _shortcutsHelpMod = null;
  function shortcutsHelpMod() {
    if (!_shortcutsHelpMod) _shortcutsHelpMod = window.MdwShortcutsHelp.create({ $, escHtml, userMenuAction });
    return _shortcutsHelpMod;
  }
  // 常用經名找本經、相關經論 → sutra-names.js
  let _sutraNamesMod = null;
  function sutraNamesMod() {
    if (!_sutraNamesMod) _sutraNamesMod = window.MdwSutraNames.create({ $, escHtml, log, openFile, openFolderView, openFromSidebar, state, openBeside: (p) => splitMod().openBeside(p) });
    return _sutraNamesMod;
  }

  // 簡易模式、字級的級距 → simple-mode.js
  let _simpleModeMod = null;
  function simpleModeMod() {
    if (!_simpleModeMod) _simpleModeMod = window.MdwSimpleMode.create({ $, STORAGE_KEYS, a11yAnnounce, applyFontSize, closeMobileSidebars, copyShareText, endAbide: () => abideMod().stop(), escHtml, getFileFromURL, goHome, homeAllFiles, homeTitleMatches, isPane: () => splitMod().isPane, isPhoneOrTablet, libraryTitleOf, listenLoad, offline: () => ttsPlayerMod(), openFile, openListenView, pinHomeHits: (...a) => sutraNamesMod().pinHomeHits(...a), restoreReadProgress, state, storage, toggleBookmark, ttsRt, ttsStop, ttsTogglePlay, userMenuAction });
    return _simpleModeMod;
  }
  function stepFontSize(...args) { return simpleModeMod().stepFontSize(...args); }

  // 「使用說明」入口 → user-guide.js
  let _userGuideMod = null;
  function userGuideMod() {
    if (!_userGuideMod) _userGuideMod = window.MdwUserGuide.create({ $, treeData: () => state.treeData, openFile, userMenuAction });
    return _userGuideMod;
  }
  function setupShortcutsHelp(...args) { return shortcutsHelpMod().setupShortcutsHelp(...args); }

  // 使用者選單「意見回饋」→ feedback-ui.js（新功能）
  let _feedbackUiMod = null;
  function feedbackUiMod() {
    if (!_feedbackUiMod) _feedbackUiMod = window.MdwFeedbackUi.create({ $, escHtml, showToast, state, userMenuAction, openAccountAuth });
    return _feedbackUiMod;
  }
  function setupFeedback(...args) { return feedbackUiMod().setupFeedback(...args); }

  // 選字「複製（附出處）」的引用複製面板 → cite-copy.js（新功能）
  let _citeCopyMod = null;
  function citeCopyMod() {
    if (!_citeCopyMod) _citeCopyMod = window.MdwCiteCopy.create({ $, showToast, fallbackCopy });
    return _citeCopyMod;
  }

  // 全站鍵盤快捷鍵 → 已搬到 global-keys.js（2026-12）
  let _globalKeysMod = null;
  function globalKeysMod() {
    if (!_globalKeysMod) _globalKeysMod = window.MdwGlobalKeys.create({
      $, state, isMobileBrowser, isAdminSearchOpen, openAdminSearch, closeAdminSearch,
      isUserMenuOpen, closeUserMenu, isLibraryOpen, closeLibrary, closeAdminModal, closeUserSettingsModal,
      openPageSearch, closePageSearch, toggleDictSidebar, closeMobileSidebars, applyFontSize, stepFontSize, saveAdminCurrentPage,
      openSidebarTab, goAdjacentDoc,
    });
    return _globalKeysMod;
  }
  function setupGlobalKeys(...args) { return globalKeysMod().setupGlobalKeys(...args); }

  // 註腳就地預覽 → footnote-peek.js（2026-12，原 §20 註腳點擊處理也搬過去）
  let _footnotePeekMod = null;
  function footnotePeekMod() {
    if (!_footnotePeekMod) _footnotePeekMod = window.MdwFootnotePeek.create({ $, a11yAnnounce, handleWikilinkClick, safeScrollToElement, smoothBehavior });
    return _footnotePeekMod;
  }
  function handleFootnoteClick(...args) { return footnotePeekMod().handleFootnoteClick(...args); }
  function setupFootnotePeek(...args) { return footnotePeekMod().setupFootnotePeek(...args); }

  // 字型切換（明體／黑體／楷體）→ reading-font.js（2026-12）
  let _readingFontMod = null;
  function readingFontMod() {
    if (!_readingFontMod) _readingFontMod = window.MdwReadingFont.create({ $$, a11yAnnounce, captureTopAnchor, isVirtualMode, recalibrateVirtualGeometry });
    return _readingFontMod;
  }
  function applyReadingFont(...args) { return readingFontMod().applyReadingFont(...args); }
  function setupReadingFont(...args) { return readingFontMod().setupReadingFont(...args); }

  // 筆記篩選與匯出 → notes-export.js（2026-12）
  let _notesExportMod = null;
  function notesExportMod() {
    if (!_notesExportMod) _notesExportMod = window.MdwNotesExport.create({ $, HL_COLOR_NAMES, exportLibraryMarkdown, highlightsOf, renderLibrary, renderNotesPanel, showToast, state });
    return _notesExportMod;
  }
  function noteFilterActive(...args) { return notesExportMod().noteFilterActive(...args); }
  function noteFilterOk(...args) { return notesExportMod().noteFilterOk(...args); }
  function noteFilterKey(...args) { return notesExportMod().noteFilterKey(...args); }
  function noteFilterNotesOnly(...args) { return notesExportMod().noteFilterNotesOnly(...args); }
  function toggleNoteFilterNotes(...args) { return notesExportMod().toggleNoteFilterNotes(...args); }
  function setupNotesExport(...args) { return notesExportMod().setupNotesExport(...args); }
  /** 中文輸入法選字中的按鍵（global-keys.js） */
  function isImeKey(e) { return window.MdwGlobalKeys.isImeKey(e); }
  /** 有 aria-modal 對話框開著（global-keys.js） */
  function anyDialogOpen() { return window.MdwGlobalKeys.anyDialogOpen(); }

  // ═══════════════════════════════════════════════════════════
  // §22 手機底部分頁列 → 已搬到 mobile-tab-bar.js（2026-12）
  // ═══════════════════════════════════════════════════════════
  // 這裡只留轉接：第一次用到才建立，需要的工具從這裡傳進去，呼叫端不用改。
  let _mobileTabBarMod = null;
  function mobileTabBarMod() {
    if (!_mobileTabBarMod) _mobileTabBarMod = window.MdwMobileTabBar.create({ $, closeMobileSidebars, openAbide: () => abideMod().open(), openLibrary, openListenView, openSidebarTab, state });
    return _mobileTabBarMod;
  }

  // 安住一境 → abide.js
  let _abideMod = null;
  function abideMod() {
    if (!_abideMod) _abideMod = window.MdwAbide.create({
      $, a11yAnnounce, anyDialogOpen, closeMobileSidebars, closeUserMenu, escHtml, isIOSDevice, isImeKey, openFile, placeUnder, showToast, state, storage, ttsRt, ttsTogglePlay,
      findSutra: () => { const f = pinHomeSutra('般若波羅蜜多心經'); return f ? f.path : ''; },
      isPane: () => splitMod().isPane,
      isTypingTarget: isTtsTypingTarget,
      lastRead: () => simpleModeMod().lastRead(),
      resumeRead: () => simpleModeMod().resume(),
      shortTitle: window.MdwSimpleMode.shortTitle,
    });
    return _abideMod;
  }
  function pinHomeSutra(name) {
    const files = homeAllFiles();
    return sutraNamesMod().pinHomeHits(homeTitleMatches(files, name, 1), name, files, 1)[0];
  }
  function setupMobileTabBar(...args) { return mobileTabBarMod().setupMobileTabBar(...args); }

  // 手機偏好設定底部面板：點拉把或從拉把／標題列往下滑就收起
  function setupSettingsSheetSwipe() {
    const grab = $('userSettingsGrabber');
    const card = grab && grab.closest('.user-settings-card');
    if (!grab || !card) return;
    grab.addEventListener('click', () => closeUserSettingsModal());
    let startY = null;
    const onStart = (e) => { if (e.touches && e.touches.length === 1) startY = e.touches[0].clientY; };
    const onEnd = (e) => {
      if (startY === null) return;
      const t = e.changedTouches && e.changedTouches[0];
      const dy = t ? t.clientY - startY : 0;
      startY = null;
      if (dy > 60) closeUserSettingsModal();
    };
    [grab, card.querySelector('.modal-header')].forEach(el => {
      if (!el) return;
      el.addEventListener('touchstart', onStart, { passive: true });
      el.addEventListener('touchend', onEnd, { passive: true });
    });
  }

  function setupDocHeadWatch() {
    const head = $('contentHeader');
    const root = $('content');
    if (!head || !root || typeof IntersectionObserver !== 'function') return;
    const io = new IntersectionObserver((entries) => {
      const e = entries[entries.length - 1];
      const on = !!(e && e.isIntersecting && state.currentFile && head.offsetHeight > 0 && head.querySelector('.file-path-row.is-doc'));
      document.body.classList.toggle('doc-head-onscreen', on);
    }, { root, threshold: 0 });
    io.observe(head);
  }

  function setupA11yBridges() {
    const sidebar = $('sidebar');
    const toggle = $('sidebarToggle');
    if (sidebar && toggle) {
      const sync = () => toggle.setAttribute('aria-expanded', sidebar.classList.contains('collapsed') ? 'false' : 'true');
      sync();
      new MutationObserver(sync).observe(sidebar, { attributes: true, attributeFilter: ['class'] });
    }

    const MODAL_IDS = ['userSettingsOverlay', 'adminSettingsOverlay', 'adminSetupOverlay', 'shareCardOverlay',
      'installGuideOverlay', 'accountAuthOverlay', 'accountSettingsOverlay', 'reauthOverlay', 'consentOverlay',
      'mediaLightboxOverlay', 'annArticleOverlay', 'splitPickerOverlay', 'abideOverlay', 'abideSit', 'titleCardOverlay'];
    const FOCUSABLE = 'a[href], button:not([disabled]), input:not([disabled]):not([type="hidden"]), select:not([disabled]), textarea:not([disabled]), summary, [tabindex]:not([tabindex="-1"])';
    const stack = []; // { el, opener }，最後打開的在最上面
    let lastFocused = null;
    document.addEventListener('focusin', (e) => { if (e.target !== document.body) lastFocused = e.target; });
    const isOpen = el => !el.hidden && getComputedStyle(el).display !== 'none';
    const focusables = el => [...el.querySelectorAll(FOCUSABLE)].filter(n => n.getClientRects().length && getComputedStyle(n).visibility !== 'hidden');

    const onChange = (el) => {
      const idx = stack.findIndex(m => m.el === el);
      if (isOpen(el)) {
        if (idx >= 0) return;
        // 選單項目按下後選單先收起、焦點會掉到 body，所以退而用最後一個有焦點的元素
        let opener = document.activeElement && document.activeElement !== document.body ? document.activeElement : lastFocused;
        // 從右上角選單打開的：選單會收起，關閉後改回到選單按鈕
        if (opener && opener.closest('#userMenuPanel')) opener = $('userMenuBtn');
        stack.push({ el, opener });
        // 等打開它的程式把內容與焦點準備好，再判斷要不要接手
        setTimeout(() => {
          if (!isOpen(el) || el.contains(document.activeElement)) return;
          // 後台：焦點放在頁面標題（讀出「總覽」等），不要一打開就把關閉鈕框起來（UX 第 7 批）
          const titleTarget = el.id === 'adminSettingsOverlay' ? $('adminPageTitle') : null;
          if (titleTarget && titleTarget.getClientRects().length) { titleTarget.focus({ preventScroll: true }); return; }
          const first = focusables(el)[0];
          if (first) first.focus({ preventScroll: true });
          else { if (!el.hasAttribute('tabindex')) el.setAttribute('tabindex', '-1'); el.focus({ preventScroll: true }); }
        }, 60);
      } else if (idx >= 0) {
        const { opener } = stack.splice(idx, 1)[0];
        const active = document.activeElement;
        // 只有焦點掉在 body 或還留在剛關掉的視窗裡時才送回去，不打斷關閉後程式自己安排的焦點
        if (opener && opener.isConnected && (!active || active === document.body || el.contains(active))) {
          setTimeout(() => {
            const now = document.activeElement;
            if (!now || now === document.body || el.contains(now)) opener.focus({ preventScroll: true });
          }, 0);
        }
      }
    };
    const watchModal = (id) => {
      const el = $(id);
      if (!el) return false;
      new MutationObserver(() => onChange(el)).observe(el, { attributes: true, attributeFilter: ['style', 'hidden', 'class'] });
      return true;
    };
    for (const id of MODAL_IDS) {
      // 後台 HTML 延遲載入（lazy-admin-shell.js）：放回頁面後再開始盯
      if (!watchModal(id) && id === 'adminSettingsOverlay') adminDom().onReady(() => watchModal(id));
    }

    document.addEventListener('keydown', (e) => {
      if (e.key !== 'Tab' || !stack.length) return;
      const top = stack[stack.length - 1].el;
      if (!isOpen(top)) return;
      const list = focusables(top);
      if (!list.length) { e.preventDefault(); return; }
      const first = list[0], last = list[list.length - 1];
      const active = document.activeElement;
      if (!top.contains(active)) { e.preventDefault(); (e.shiftKey ? last : first).focus(); }
      else if (e.shiftKey && active === first) { e.preventDefault(); last.focus(); }
      else if (!e.shiftKey && active === last) { e.preventDefault(); first.focus(); }
    });
  }

  /**
   * 側欄（檔案／搜尋／大綱／科判）與偏好設定的分頁：依 .active 同步 aria-selected，
   * 只有選中的分頁在 Tab 順序裡，←→／Home／End 在分頁間移動，Enter／空白鍵切換。
   */
  function setupA11yTabs() {
    for (const id of ['sidebarTabs', 'userSettingsTabsNav']) {
      const list = $(id);
      if (!list) continue;
      const tabs = () => [...list.querySelectorAll('[role="tab"]')];
      const sync = () => {
        const all = tabs();
        const anyActive = all.some(t => t.classList.contains('active'));
        all.forEach((t, i) => {
          const on = t.classList.contains('active') || (!anyActive && i === 0);
          t.setAttribute('aria-selected', on ? 'true' : 'false');
          t.tabIndex = on ? 0 : -1;
        });
      };
      sync();
      new MutationObserver(sync).observe(list, { subtree: true, attributes: true, attributeFilter: ['class', 'hidden'] });
      list.addEventListener('keydown', (e) => {
        const cur = e.target.closest('[role="tab"]');
        if (!cur) return;
        const vis = tabs().filter(t => !t.hidden && t.getClientRects().length);
        const i = vis.indexOf(cur);
        let next = null;
        if (e.key === 'ArrowRight' || e.key === 'ArrowDown') next = vis[(i + 1) % vis.length];
        else if (e.key === 'ArrowLeft' || e.key === 'ArrowUp') next = vis[(i - 1 + vis.length) % vis.length];
        else if (e.key === 'Home') next = vis[0];
        else if (e.key === 'End') next = vis[vis.length - 1];
        if (!next) return;
        e.preventDefault();
        // 手動啟用：方向鍵只移動焦點，Enter／空白鍵才切換（切到搜尋分頁會把焦點移進搜尋框）
        tabs().forEach(t => { t.tabIndex = t === next ? 0 : -1; });
        next.focus();
      });
    }
  }

  /** 給螢幕閱讀器的一次性播報（共用的 #a11yLive）。 */
  function a11yAnnounce(msg) {
    const live = $('a11yLive');
    if (!live || !msg) return;
    live.textContent = '';
    setTimeout(() => { live.textContent = msg; }, 50);
  }

  /**
   * 側欄的檔案樹、本頁大綱、全文搜尋結果原本都是 div＋click，鍵盤到不了、VoiceOver 只當一般文字念。
   * 這裡不動原本的渲染與點擊邏輯，只在畫好之後補上 ARIA 樹狀結構（tree／treeitem、層級、展開狀態），
   * 並提供標準的樹狀鍵盤操作：↑↓ 移動、→ 展開或進入下一層、← 收合或回上一層、Home／End、Enter 開啟。
   * 只有一列在 Tab 順序裡（roving tabindex），Tab 一次就能跳過整棵樹。
   * 大綱在大檔案時是虛擬捲動（列會重畫），靠 key() 在重畫後把焦點放回同一列。
   */
  function setupA11yTrees() {
    const trees = [
      {
        container: $('fileTree'), label: '檔案瀏覽器', rowSel: '.tree-item-row',
        wrapperSel: '.tree-item, .tree-children',
        key: r => r.dataset.path,
        isBranch: r => r.classList.contains('tree-folder'),
        isExpanded: r => !!(r.nextElementSibling && r.nextElementSibling.classList.contains('expanded')),
        toggle: r => r.click(),
        level: (r, c) => { let n = 1; for (let el = r.parentElement; el && el !== c; el = el.parentElement) if (el.classList.contains('tree-children')) n++; return n; },
        name: r => {
          const nm = r.querySelector('.tree-name')?.textContent || '';
          const cnt = r.querySelector('.tree-overview-btn')?.dataset.count;
          return r.classList.contains('tree-folder') && cnt ? `${nm}，${cnt} 部，Enter 打開總覽` : nm;
        },
      },
      {
        container: $('tocList'), label: '本頁大綱', rowSel: '.toc-item-row',
        wrapperSel: ':scope > div:not(.toc-item-row):not(.panel-placeholder), :scope > div > div:not(.toc-item-row)',
        key: r => r.dataset.index,
        isBranch: r => { const c = r.querySelector('.toc-item-chevron'); return !!c && !c.classList.contains('empty'); },
        isExpanded: r => !r.classList.contains('collapsed'),
        toggle: r => r.querySelector('.toc-item-chevron')?.click(),
        level: r => {
          const pad = parseInt(r.style.paddingLeft, 10);
          return Number.isFinite(pad) ? Math.max(1, Math.round((pad - 8) / 16) + 1) : (parseInt(r.dataset.level, 10) || 1);
        },
        name: r => r.querySelector('.toc-item-label')?.textContent || r.textContent.trim(),
      },
      {
        container: $('searchResults'), label: '搜尋結果', rowSel: '.search-result-file, .search-result-item',
        root: c => c.querySelector('.search-result-tree'),
        wrapperSel: '.search-result-group, .search-result-group-body',
        key: r => r.dataset.fileGroup ? 'g:' + r.dataset.fileGroup : 'i:' + r.dataset.file + ':' + r.dataset.line + ':' + (r.dataset.entry || ''),
        isBranch: r => r.classList.contains('search-result-file'),
        isExpanded: r => { const b = r.nextElementSibling; return !(b && b.classList.contains('collapsed')); },
        toggle: r => r.click(),
        level: r => r.classList.contains('search-result-file') ? 1 : 2,
        name: r => {
          if (r.classList.contains('search-result-file')) {
            const cnt = r.querySelector('.search-result-count')?.textContent || '';
            const nm = [...r.childNodes].filter(n => n.nodeType === 3).map(n => n.textContent).join('').trim();
            return `${nm}，${cnt} 筆`;
          }
          return null; // 命中列直接用畫面上的文字（第 N 行＋片段）當名稱
        },
      },
    ].filter(t => t.container);

    const visibleRows = t => [...t.container.querySelectorAll(t.rowSel)].filter(r => r.getClientRects().length);

    function enhance(t) {
      const c = (t.root && t.root(t.container)) || t.container;
      const rows = [...c.querySelectorAll(t.rowSel)];
      if (!rows.length) { c.removeAttribute('role'); c.removeAttribute('aria-label'); return; }
      c.setAttribute('role', 'tree');
      c.setAttribute('aria-label', t.label);
      c.querySelectorAll(t.wrapperSel).forEach(w => { if (!w.matches(t.rowSel)) w.setAttribute('role', 'none'); });
      let hasTabStop = false;
      const levels = rows.map(r => t.level(r, c));
      rows.forEach((r, i) => {
        if (r.getAttribute('role') !== 'treeitem') r.setAttribute('role', 'treeitem');
        r.setAttribute('aria-level', String(levels[i]));
        const nm = t.name(r);
        if (nm == null) r.removeAttribute('aria-label');
        else if (r.getAttribute('aria-label') !== nm) r.setAttribute('aria-label', nm);
        if (t.isBranch(r)) r.setAttribute('aria-expanded', t.isExpanded(r) ? 'true' : 'false');
        else r.removeAttribute('aria-expanded');
        r.setAttribute('aria-selected', r.classList.contains('active') ? 'true' : 'false');
        if (r.tabIndex === 0) { if (hasTabStop) r.tabIndex = -1; else hasTabStop = true; }
        else if (r.getAttribute('tabindex') === null) r.tabIndex = -1;
      });
      // 同層的序號（「第 2 項，共 5 項」）
      const stack = [];
      const counts = new Map();
      rows.forEach((r, i) => {
        const lv = levels[i];
        while (stack.length && stack[stack.length - 1].lv > lv) stack.pop();
        let group = stack.length && stack[stack.length - 1].lv === lv ? stack[stack.length - 1] : null;
        if (!group) { group = { lv, items: [] }; stack.push(group); }
        group.items.push(r);
        counts.set(r, group);
      });
      counts.forEach((g, r) => { r.setAttribute('aria-setsize', String(g.items.length)); r.setAttribute('aria-posinset', String(g.items.indexOf(r) + 1)); });
      // Tab 停駐的那一列若被收合藏起來，Tab 會整個跳過樹，改選一列看得到的
      const stop = hasTabStop && rows.find(r => r.tabIndex === 0);
      if (stop && !stop.getClientRects().length && document.activeElement !== stop) { stop.tabIndex = -1; hasTabStop = false; }
      if (!hasTabStop) {
        const pick = (t.pendingKey && rows.find(r => t.key(r) === t.pendingKey)) || rows.find(r => r.classList.contains('active') && r.getClientRects().length) || visibleRows(t)[0];
        if (pick) pick.tabIndex = 0;
      }
      // 虛擬捲動重畫後，把焦點放回原本那一列
      if (t.pendingKey && (document.activeElement === document.body || !document.activeElement)) {
        const back = rows.find(r => t.key(r) === t.pendingKey);
        if (back) { rows.forEach(r => { r.tabIndex = r === back ? 0 : -1; }); back.focus({ preventScroll: true }); }
      }
    }

    function focusRow(t, row) {
      if (!row) return;
      t.container.querySelectorAll(t.rowSel).forEach(r => { r.tabIndex = r === row ? 0 : -1; });
      t.pendingKey = t.key(row);
      row.focus({ preventScroll: true });
      row.scrollIntoView({ block: 'nearest' });
    }

    for (const t of trees) {
      let raf = 0;
      const schedule = () => { if (!raf) raf = requestAnimationFrame(() => { raf = 0; enhance(t); }); };
      new MutationObserver(schedule).observe(t.container, { childList: true, subtree: true, attributes: true, attributeFilter: ['class'] });
      enhance(t);

      t.container.addEventListener('focusin', (e) => {
        const row = e.target.closest(t.rowSel);
        if (row && t.container.contains(row)) { t.pendingKey = t.key(row); }
      });
      t.container.addEventListener('focusout', (e) => {
        // 焦點離開樹（而不是列被重畫掉）時，不再試圖搶回焦點
        if (e.relatedTarget && !t.container.contains(e.relatedTarget)) t.pendingKey = null;
      });

      t.container.addEventListener('keydown', (e) => {
        const row = e.target.closest && e.target.closest(t.rowSel);
        if (!row || e.target !== row || e.altKey || e.ctrlKey || e.metaKey) return;
        const rows = visibleRows(t);
        const i = rows.indexOf(row);
        const lv = t.level(row, t.container);
        let handled = true;
        switch (e.key) {
          case 'ArrowDown': focusRow(t, rows[i + 1]); break;
          case 'ArrowUp': focusRow(t, rows[i - 1]); break;
          case 'Home': focusRow(t, rows[0]); break;
          case 'End': focusRow(t, rows[rows.length - 1]); break;
          case 'ArrowRight':
            if (t.isBranch(row)) {
              if (!t.isExpanded(row)) t.toggle(row);
              else if (rows[i + 1] && t.level(rows[i + 1], t.container) > lv) focusRow(t, rows[i + 1]);
            }
            break;
          case 'ArrowLeft':
            if (t.isBranch(row) && t.isExpanded(row)) t.toggle(row);
            else { for (let j = i - 1; j >= 0; j--) if (t.level(rows[j], t.container) < lv) { focusRow(t, rows[j]); break; } }
            break;
          case 'Enter': {
            // 檔案樹的資料夾：Enter 打開資料夾總覽（展開／收合用 →←、空白鍵）
            const ov = row.querySelector('.tree-overview-btn');
            if (ov) ov.click(); else row.click();
            break;
          }
          case ' ': row.click(); break;
          default: handled = false;
        }
        if (handled) { e.preventDefault(); enhance(t); } // 展開狀態立即更新，不等下一幀
      });
    }

    // 點大綱（含 VoiceOver 點兩下）跳到標題後，焦點也跟到那個標題，接著往下念的就是該段經文
    const tocList = $('tocList');
    if (tocList) {
      tocList.addEventListener('click', (e) => {
        const row = e.target.closest('.toc-item-row');
        if (!row || e.target.closest('.toc-item-chevron')) return;
        const label = row.querySelector('.toc-item-label')?.textContent.trim();
        setTimeout(() => {
          const body = $('markdownBody');
          if (!body) return;
          let h = row.dataset.target && document.getElementById(row.dataset.target);
          if (!h && label) {
            // 大檔案（虛擬捲動）沒有固定 id：找捲到畫面附近、文字相同的標題
            const top = $('content').getBoundingClientRect().top;
            h = [...body.querySelectorAll('h1, h2, h3, h4, h5, h6')]
              .filter(x => x.textContent.trim() === label)
              .sort((a, b) => Math.abs(a.getBoundingClientRect().top - top) - Math.abs(b.getBoundingClientRect().top - top))[0];
          }
          if (!h) return;
          if (!h.hasAttribute('tabindex')) h.setAttribute('tabindex', '-1');
          h.focus({ preventScroll: true });
        }, 600);
      });
    }

    // 篩選框、搜尋框按 ↓ 直接跳進結果
    const jumpIn = (inputId, t) => {
      const input = $(inputId);
      if (!input || !t) return;
      input.addEventListener('keydown', (e) => {
        if (e.key !== 'ArrowDown' || e.isComposing) return;
        const first = visibleRows(t)[0];
        if (!first) return;
        e.preventDefault();
        focusRow(t, first);
      });
    };
    jumpIn('fileTreeFilterInput', trees.find(t => t.label === '檔案瀏覽器'));
    jumpIn('tocFilterInput', trees.find(t => t.label === '本頁大綱'));
    jumpIn('globalSearchInput', trees.find(t => t.label === '搜尋結果'));

    // 篩選後念出找到幾筆（停止打字後再念，避免每打一個字就播報）
    const fileFilter = $('fileTreeFilterInput');
    if (fileFilter) {
      let timer = 0;
      fileFilter.addEventListener('input', () => {
        clearTimeout(timer);
        timer = setTimeout(() => {
          const q = fileFilter.value.trim();
          if (!q) return;
          const n = state._lastFileTreeFilterMatches || 0;
          a11yAnnounce(n ? `找到 ${n} 部，按向下鍵進入清單` : `沒有符合「${q}」的檔案`);
        }, 800);
      });
    }

    // 開經之後把焦點移到經名（有指定行號時移到那一行），VoiceOver 會念出開了什麼。
    // 只在使用者從檔案樹、搜尋結果、經文連結、首頁或書籤抽屜開經時才移，不影響開站時的自動恢復閱讀。
    const body = $('markdownBody');
    if (body) {
      let intentAt = 0;
      const OPEN_SOURCES = '#fileTree .tree-file, #searchResults .search-result-item, #searchView .srp-hit, .wikilink, #welcomeScreen, #libraryDrawer';
      const markIntent = (e) => {
        if (e.type === 'keydown' && e.key !== 'Enter' && e.key !== ' ') return;
        if (e.target.closest && e.target.closest(OPEN_SOURCES)) intentAt = Date.now();
      };
      document.addEventListener('click', markIntent, true);
      document.addEventListener('keydown', markIntent, true);
      let timer = 0;
      new MutationObserver(() => {
        if (!intentAt || Date.now() - intentAt > 8000) return;
        clearTimeout(timer);
        timer = setTimeout(() => {
          if (!intentAt) return;
          intentAt = 0;
          const line = new URLSearchParams(location.search).get('line');
          const anchor = line && document.getElementById('L' + line);
          let target = anchor ? (anchor.closest('p, li, h1, h2, h3, h4, h5, h6, blockquote, td, th, dd, dt') || anchor) : body.querySelector('h1, h2, h3, h4, h5, h6');
          if (!target) target = body;
          if (!target.hasAttribute('tabindex')) target.setAttribute('tabindex', '-1');
          target.focus({ preventScroll: true });
        }, 350);
      }).observe(body, { childList: true, subtree: true });
    }
  }

  /** 收起選字小選單（打開本篇小卡前用）；setupSelectionPopup() 建好後換成真的。 */
  let hideSelectionPopup = () => {};

  function setupSelectionPopup() {
    let popup = $('selectionSharePopup');
    if (!popup) {
      popup = document.createElement('div');
      popup.id = 'selectionSharePopup';
      popup.className = 'selection-share-popup';
      popup.innerHTML = `
        <button type="button" class="sel-hl-note" id="selectionHlNotePreview" hidden data-no-t2s title="編輯筆記"><span class="sel-hl-note-ico" aria-hidden="true">✎</span><span class="sel-hl-note-text"></span></button>
        <div class="sel-hl">
          <div class="hl-swatches" role="group" aria-label="劃重點">
            <button type="button" class="hl-swatch" data-hl-color="r" title="朱色劃線" aria-label="朱色劃線"><i></i></button>
            <button type="button" class="hl-swatch" data-hl-color="y" title="黃色劃線" aria-label="黃色劃線"><i></i></button>
            <button type="button" class="hl-swatch" data-hl-color="g" title="綠色劃線" aria-label="綠色劃線"><i></i></button>
            <button type="button" class="hl-swatch" data-hl-color="b" title="藍色劃線" aria-label="藍色劃線"><i></i></button>
          </div>
          <span class="sel-hl-label" aria-hidden="true">劃線</span>
        </div>
        <div class="popup-divider hl-divider"></div>
        <div class="sel-actions">
          <button type="button" id="selectionHlNoteBtn" class="hl-edit-only hl-note-btn" title="寫筆記">
            ${SEL_ICONS.note}<span id="selectionHlNoteLabel">筆記</span>
          </button>
          <button type="button" id="selectionHlCopyBtn" class="hl-edit-only" title="複製劃線文字">
            ${SEL_ICONS.copy}<span>複製</span>
          </button>
          <button type="button" id="selectionHlOfflineBtn" class="hl-edit-only" title="把這處劃線存成離線朗讀">
            ${SEL_ICONS.offline}<span>離線</span>
          </button>
          <button type="button" id="selectionHlRemoveBtn" class="hl-edit-only" title="取消這處劃線">
            ${SEL_ICONS.remove}<span>取消劃線</span>
          </button>
          <button type="button" id="selectionCopyBtn" class="sel-main" title="複製選取的文字">
            ${SEL_ICONS.copy}<span>複製</span>
          </button>
          <button type="button" id="selectionDictBtn" class="sel-main" title="在辭典中查詢此詞條">
            ${SEL_ICONS.dict}<span>辭典</span>
          </button>
          <button type="button" id="selectionSearchBtn" class="sel-main" title="在全文庫中搜尋此文字">
            ${SEL_ICONS.search}<span>搜尋</span>
          </button>
          <button type="button" id="selectionShareBtn" class="sel-main" title="複製帶行號的分享連結">
            ${SEL_ICONS.share}<span id="selectionShareLabel">分享</span>
          </button>
          <button type="button" id="selectionReadBtn" class="sel-main" title="朗讀選取的文字">
            ${SEL_ICONS.speak}<span>朗讀</span>
          </button>
          <div class="popup-divider sel-more-divider"></div>
          <button type="button" id="selectionMoreBtn" class="sel-main" title="更多動作" aria-haspopup="menu" aria-expanded="false" aria-controls="selectionMoreMenu">
            ${SEL_ICONS.more}<span>更多</span>
          </button>
        </div>
        <div class="sel-more-menu" id="selectionMoreMenu" role="menu" hidden>
          <button type="button" role="menuitem" id="selectionHlNoteNewBtn">${SEL_ICONS.note}<span>劃線並寫筆記</span><small class="sel-more-hint" id="selectionHlNoteNewHint" hidden></small></button>
          <button type="button" role="menuitem" id="selectionOfflineBtn">${SEL_ICONS.offline}<span>存成離線朗讀</span></button>
          <div class="sel-more-sep"></div>
          <button type="button" role="menuitem" id="selectionCardBtn">${SEL_ICONS.card}<span>製作早安圖</span><small class="sel-more-hint" id="selectionCardHint" hidden></small></button>
          <div class="sel-more-sep" id="selectionCardSep"></div>
          <button type="button" role="menuitem" id="selectionCiteBtn">${SEL_ICONS.cite}<span>複製（附出處）</span></button>
          <div class="sel-more-sep"></div>
          <button type="button" role="menuitem" id="selectionFindBtn">${SEL_ICONS.find}<span>在本篇中尋找</span></button>
        </div>
      `;
      document.body.appendChild(popup);
    }

    const searchBtn = $('selectionSearchBtn');
    const dictBtn = $('selectionDictBtn');
    const shareBtn = $('selectionShareBtn');
    const moreBtn = $('selectionMoreBtn');
    const moreMenu = $('selectionMoreMenu');
    let currentShareUrl = '';
    let currentRange = null;     // 選取範圍（劃線用）
    let editHighlightId = null;  // 點已劃線處叫出彈窗時，那一處的 id
    let currentLineNum = null;
    // 簡體顯示時盡量還原成繁體原文，搜尋框與網址顯示的就是經文原字；
    // 無法還原時保留畫面上的簡體字，由字組比對涵蓋。
    let currentSelectedText = '';
    let currentDisplayText = '';  // 畫面上看到的字（複製用）

    // 觸發來源：桌機滑鼠放開走 mouseup；手機長按選字、拖曳選取把手時頁面
    // 收不到可靠的 mouseup（iOS 拖把手連 touch 事件都沒有），改由 selectionchange
    // 去抖觸發，touchend 為備援。三者共用同一個計時器，不會重複計算。
    const SELECTION_MOUSE_DELAY = 50;
    const SELECTION_CHANGE_DELAY = 300;
    const SELECTION_TOUCH_DELAY = 400;
    let selectionTimer = null;
    let mouseSelecting = false;      // 滑鼠按住拖曳中，交給 mouseup 處理
    let lastInputWasTouch = false;   // 觸控時彈窗放在選取下方，避開系統選單
    let popupTouchGuardUntil = 0;    // 點彈窗按鈕時選取可能先被清掉，暫緩隱藏
    // 手指／滑鼠一碰到彈窗就「釘住」：之後系統才清掉選取（iOS 點選單外會收掉
    // 選取，時間點不一定，可能晚於上面的暫緩時間），也不因此收起彈窗或「更多」。
    // 點彈窗以外、按 Esc、或執行動作時才解除。
    let popupPinned = false;

    function setMoreOpen(open) {
      moreMenu.hidden = !open;
      moreBtn.classList.toggle('active', open);
      moreBtn.setAttribute('aria-expanded', open ? 'true' : 'false');
      if (!open) return;
      updateCardMenuItem();
      {
        const hint = $('selectionHlNoteNewHint');
        hint.textContent = canWriteNotes() ? '' : '登入後可用';
        hint.hidden = canWriteNotes();
      }
      // 「更多」預設往上展開（桌機）／往下展開（觸控），空間不夠就換邊
      moreMenu.classList.remove('up', 'down');
      const pr = popup.getBoundingClientRect();
      const mh = moreMenu.offsetHeight;
      const vv = window.visualViewport;
      const viewTop = vv ? vv.offsetTop : 0;
      const viewBottom = viewTop + (vv ? vv.height : window.innerHeight);
      const roomAbove = pr.top - viewTop - 8;
      const roomBelow = viewBottom - pr.bottom - 8;
      let up = !lastInputWasTouch;
      if (up && roomAbove < mh && roomBelow > roomAbove) up = false;
      if (!up && roomBelow < mh && roomAbove > roomBelow) up = true;
      moreMenu.classList.add(up ? 'up' : 'down');
    }
    const hidePopup = () => {
      popupPinned = false;
      popup.classList.remove('visible');
      setMoreOpen(false);
      if (window.MdwTermCard) window.MdwTermCard.clear(popup);
    };
    hideSelectionPopup = hidePopup;

    // 彈窗放在 range 旁：觸控放下方（避開系統選單），滑鼠放上方
    function placePopupNear(range) {
      const popupWidth = popup.offsetWidth || 280;
      const popupHeight = popup.offsetHeight || 34;
      const rect = range.getBoundingClientRect();
      const rects = range.getClientRects();
      const firstRect = rects.length ? rects[0] : rect;
      const lastRect = rects.length ? rects[rects.length - 1] : rect;

      // 可見範圍以 visualViewport 為準（手機雙指放大時 innerWidth 不等於可見寬度）
      const vv = window.visualViewport;
      const viewLeft = vv ? vv.offsetLeft : 0;
      const viewTop = vv ? vv.offsetTop : 0;
      const viewWidth = vv ? vv.width : window.innerWidth;
      const viewHeight = vv ? vv.height : window.innerHeight;

      let top;
      let left;
      if (lastInputWasTouch) {
        // iOS／Android 的原生選單都在選取上方，彈窗放在最後一行下方，
        // 並留出選取把手的高度；下方不夠時才放到第一行上方。
        const HANDLE_GAP = 28;
        top = lastRect.bottom + HANDLE_GAP;
        left = lastRect.left + lastRect.width / 2 - popupWidth / 2;
        if (top + popupHeight > viewTop + viewHeight - 8) {
          top = firstRect.top - popupHeight - HANDLE_GAP;
        }
      } else {
        // Right above the selection; flip below when there is no room
        top = rect.top - popupHeight - 8;
        left = rect.left + rect.width / 2 - popupWidth / 2;
        if (top < viewTop + 8) top = rect.bottom + 8;
      }

      if (left < viewLeft + 10) left = viewLeft + 10;
      if (left + popupWidth > viewLeft + viewWidth - 10) {
        left = Math.max(viewLeft + 10, viewLeft + viewWidth - popupWidth - 10);
      }
      top = Math.max(viewTop + 4, Math.min(top, viewTop + viewHeight - popupHeight - 4));

      popup.style.top = `${Math.max(0, top + window.scrollY)}px`;
      popup.style.left = `${Math.max(0, left + window.scrollX)}px`;
    }

    function setPopupMode(editId, color) {
      editHighlightId = editId;
      setMoreOpen(false);
      popup.classList.toggle('hl-edit', !!editId);
      // 筆記：已有筆記時在彈窗上方顯示前兩行，點一下就編輯
      const h = editId ? findHighlight(editId) : null;
      const pv = $('selectionHlNotePreview');
      const withNote = hasNote(h);
      popup.classList.toggle('has-note', withNote);
      pv.hidden = !withNote;
      pv.querySelector('.sel-hl-note-text').textContent = withNote ? h.n : '';
      $('selectionHlNoteLabel').textContent = withNote ? '編輯筆記' : '筆記';
      $('selectionHlNoteBtn').title = withNote ? '編輯筆記' : (canWriteNotes() ? '寫筆記' : '登入後可寫筆記');
      popup.querySelectorAll('.hl-swatch').forEach(b => {
        const on = !!editId && b.getAttribute('data-hl-color') === color;
        b.classList.toggle('current', on);
        b.setAttribute('aria-pressed', on ? 'true' : 'false');
      });
    }

    // 點已劃線處：同一個彈窗換成「改色／複製／取消劃線」
    const hlShowEditPopup = (h, range) => {
      clearTimeout(selectionTimer);
      selectionTimer = null;
      currentRange = null;
      if (window.MdwTermCard) window.MdwTermCard.clear(popup);
      setPopupMode(h.id, h.c);
      popup.classList.toggle('touch', lastInputWasTouch);
      popup.classList.add('visible');
      popupTouchGuardUntil = Date.now() + 700;
      placePopupNear(range);
    };
    setHlShowEditPopup(hlShowEditPopup);
    const scheduleSelectionCheck = (delay) => {
      clearTimeout(selectionTimer);
      selectionTimer = setTimeout(updateSelectionPopup, delay);
    };

    function updateSelectionPopup() {
      selectionTimer = null;
      const selection = window.getSelection();
      const text = selection ? selection.toString().trim() : '';

      if (!text || !state.currentFile || selection.rangeCount === 0) {
        if (!popupPinned && Date.now() >= popupTouchGuardUntil) hidePopup();
        return;
      }

      // Check if the selection is inside markdownBody
      const range = selection.getRangeAt(0);
      const container = $('markdownBody');
      if (!container || !container.contains(range.commonAncestorContainer)) {
        hidePopup();
        return;
      }

      // Get the line number of the start of selection
      const lineNum = getSelectionLineNumber(selection);
      if (!lineNum) {
        hidePopup();
        return;
      }

      currentSelectedText = text;
      currentDisplayText = text;
      const ds = window.mdDisplayScript;
      if (isHansDisplay() && ds && ds.isActive()) {
        const orig = ds.originalTextOfRange(range);
        if (orig && orig.trim()) currentSelectedText = orig.trim();
      }
      currentLineNum = lineNum;
      currentRange = range.cloneRange();

      // Show popup
      setPopupMode(null);
      popup.classList.toggle('touch', lastInputWasTouch);
      popup.classList.add('visible');
      placePopupNear(range);
      // 選的是一個詞：小選單上方顯示辭典釋義開頭與讀音（term-card.js，UI/UX 報告第 6 項）
      if (window.MdwTermCard) {
        window.MdwTermCard.update(popup, currentSelectedText, {
          openDict: () => dictBtn.click(),
          reposition: () => { if (currentRange && popup.classList.contains('visible')) placePopupNear(currentRange); },
        });
      }
      {
        const brief = text.length > 12 ? text.slice(0, 12) + '…' : text;
        a11yAnnounce(lastInputWasTouch
          ? `已選取「${brief}」，可劃線、分享或查辭典，選單在頁面最後`
          : `已選取「${brief}」，按 Alt+M 開啟劃線、分享、辭典選單`);
      }

      // 分享連結：經文用英數短連結 /F<碼>L<行>（任何聊天軟體都不會斷）；辭典退回純 ASCII 長連結
      const baseUrl = window.location.origin + window.location.pathname;
      currentShareUrl = shareFileUrl(baseUrl, state.currentFile, lineNum);

    }

    document.addEventListener('pointerdown', (e) => {
      if (popup.contains(e.target)) {
        if (popup.classList.contains('visible')) popupPinned = true;
        return;
      }
      popupPinned = false;
      lastInputWasTouch = e.pointerType === 'touch' || e.pointerType === 'pen';
      mouseSelecting = e.pointerType === 'mouse' && e.button === 0;
    }, true);

    document.addEventListener('mouseup', (e) => {
      mouseSelecting = false;
      // 點彈窗裡的按鈕（例如「更多」）不重新計算選取，否則選單會被收起
      if (popup.contains(e.target)) return;
      // Small timeout to let selection clear/update
      scheduleSelectionCheck(lastInputWasTouch ? SELECTION_TOUCH_DELAY : SELECTION_MOUSE_DELAY);
    });

    document.addEventListener('touchend', (e) => {
      if (popup.contains(e.target)) return;
      lastInputWasTouch = true;
      mouseSelecting = false;
      scheduleSelectionCheck(SELECTION_TOUCH_DELAY);
    }, { passive: true });

    document.addEventListener('selectionchange', () => {
      const selection = window.getSelection();
      if (!selection || selection.isCollapsed) {
        clearTimeout(selectionTimer);
        selectionTimer = null;
        if (!popupPinned && Date.now() >= popupTouchGuardUntil) hidePopup();
        return;
      }
      if (mouseSelecting) return;
      // 已釘住且選取文字沒變（系統只是重整選取）：不重畫，免得「更多」被收起
      if (popupPinned && selection.toString().trim() === currentDisplayText) return;
      // 選取仍在變動（拖曳把手中）：先藏起來，停手後再依新位置顯示
      hidePopup();
      scheduleSelectionCheck(SELECTION_CHANGE_DELAY);
    });

    // 觸碰彈窗按鈕時，系統可能在 click 前先清掉選取；暫緩隱藏讓 click 能送達
    popup.addEventListener('touchstart', () => {
      if (popup.classList.contains('visible')) popupPinned = true;
      popupTouchGuardUntil = Date.now() + 800;
    }, { passive: true });

    // Prevent selection from clearing when clicking the popup button
    popup.addEventListener('mousedown', (e) => {
      e.preventDefault();
      e.stopPropagation();
    });

    // 0. 劃重點：選字時點色點＝劃線；點已劃線處時點色點＝改色
    popup.querySelectorAll('.hl-swatch').forEach(btn => {
      btn.addEventListener('click', () => {
        const color = btn.getAttribute('data-hl-color');
        if (editHighlightId) {
          recolorHighlight(editHighlightId, color);
          setPopupMode(editHighlightId, color);
          return;
        }
        const range = currentRange;
        hidePopup();
        if (!range) return;
        const id = createHighlightFromRange(range, color, { quiet: canWriteNotes() });
        if (id) {
          const sel = window.getSelection();
          if (sel) sel.removeAllRanges();
        }
        currentRange = null;
        // 劃完直接打開筆記輸入框（手機下方編輯框、桌機小卡），2026-12-03 使用者指定。
        // 不想寫：Esc、取消或點別處關掉，劃線照留。訪客不能寫筆記：改顯示這處劃線的彈窗（改色／筆記／複製／取消）。
        const h = id ? findHighlight(id) : null;
        const painted = id ? paintedRangeOf(id) : null;
        if (!h) return;
        if (canWriteNotes()) openNoteEditor(id, painted);
        else if (painted && hlShowEditPopup) hlShowEditPopup(h, painted);
      });
    });
    const openNoteFromPopup = () => {
      const id = editHighlightId;
      hidePopup();
      if (id) openNoteEditor(id, paintedRangeOf(id));
    };
    $('selectionHlNoteBtn').addEventListener('click', openNoteFromPopup);
    $('selectionHlNotePreview').addEventListener('click', openNoteFromPopup);
    $('selectionHlNoteNewBtn').addEventListener('click', () => {
      if (!canWriteNotes()) { hidePopup(); askLoginForNotes(); return; }
      const range = currentRange;
      hidePopup();
      if (!range) return;
      const id = createHighlightFromRange(range, HL.COLORS[0]);
      const sel = window.getSelection();
      if (sel) sel.removeAllRanges();
      currentRange = null;
      if (id) openNoteEditor(id, paintedRangeOf(id));
    });
    $('selectionHlCopyBtn').addEventListener('click', () => {
      if (editHighlightId) copyHighlightText(editHighlightId);
      hidePopup();
    });
    // 存成離線朗讀：選取的這段，或點到的這處劃線
    $('selectionOfflineBtn').addEventListener('click', () => {
      const r = currentRange;
      hidePopup();
      if (r) ttsPassageFromRange(r);
    });
    $('selectionHlOfflineBtn').addEventListener('click', () => {
      const id = editHighlightId;
      hidePopup();
      const r = id ? paintedRangeOf(id) : null;
      if (r) ttsPassageFromRange(r);
    });
    $('selectionHlRemoveBtn').addEventListener('click', () => {
      if (editHighlightId) removeHighlight(editHighlightId);
      setPopupMode(null);
      hidePopup();
    });

    // 1. 全文庫搜尋按鈕
    searchBtn.addEventListener('click', () => {
      if (!currentSelectedText) return;
      hidePopup();

      let rawSelected = (currentSelectedText || '').trim();
      rawSelected = rawSelected.replace(/^[「『（("“'‘【《〈`*=_~#\s]+|[」』）)"”'’】》〉`*=_~#\s，、。；：！？!?.,;:]+$/g, '').trim();
      const searchInput = $('globalSearchInput');
      if (searchInput) searchInput.focus();
      activateSearchPanel(rawSelected);
    });

    // 2. 辭典查詢按鈕
    dictBtn.addEventListener('click', async () => {
      if (!currentSelectedText) return;
      const selectedText = currentSelectedText; // capture before popup hides
      // 先記下選取範圍：彈窗收起、系統清掉選取後，經文中的詞仍要保持標示
      let lookupRange = null;
      try {
        const sel = window.getSelection();
        if (sel && sel.rangeCount && !sel.isCollapsed) lookupRange = sel.getRangeAt(0).cloneRange();
      } catch (_) { /* ignore */ }
      if (!lookupRange && currentRange) lookupRange = currentRange.cloneRange ? currentRange.cloneRange() : currentRange;
      hidePopup();

      // Enable dictionary and open right sidebar
      if (!state.dictionaryEnabled) {
        state.dictionaryEnabled = true;
        syncDictToggleVisibility();
      }
      toggleDictSidebar(true);

      // Ensure dict headwords are loaded before searching
      await ensureDictHeadwords();

      let rawSelected = (selectedText || '').trim();
      rawSelected = rawSelected.replace(/^[「『（("“'‘【《〈`*=_~#\s]+|[」』）)"”'’】》〉`*=_~#\s，、。；：！？!?.,;:]+$/g, '').trim();
      setDictLookupHighlight(lookupRange);
      // 不把焦點移到搜尋框：手機會跳出鍵盤蓋住釋義，桌機則會讓 Esc／點框邏輯誤判
      try { window.getSelection()?.removeAllRanges(); } catch (_) { /* ignore */ }
      await lookupDictWord(rawSelected);
      // 等抽屜滑上來再判斷被查的詞有沒有被擋住
      if (lookupRange) setTimeout(() => revealDictLookupRange(lookupRange), 320);
    });

    // 3. 複製／附出處複製／分享／本行連結／本篇尋找
    const stripEdgePunct = (t) => (t || '').trim()
      .replace(/^[「『（("“'‘【《〈`*=_~#\s]+|[」』）)"”'’】》〉`*=_~#\s，、。；：！？!?.,;:]+$/g, '').trim();

    function writeClipboard(text, okMsg) {
      const ok = () => showToast(okMsg, 'success');
      const fail = () => showToast('❌ 複製失敗', 'error');
      if (navigator.clipboard && navigator.clipboard.writeText) {
        navigator.clipboard.writeText(text).then(ok).catch(() => { if (fallbackCopy(text)) ok(); else fail(); });
      } else if (fallbackCopy(text)) ok();
      else fail();
    }

    $('selectionCopyBtn').addEventListener('click', () => {
      if (!currentDisplayText) return;
      const text = currentDisplayText;
      hidePopup();
      writeClipboard(text, '已複製');
    });

    // 製作早安圖：只在有帳號系統的網站顯示；沒登入標「登入後可用」，太長標字數
    function updateCardMenuItem() {
      const btn = $('selectionCardBtn');
      const hint = $('selectionCardHint');
      const sep = $('selectionCardSep');
      if (!btn) return;
      const show = accountsEnabled() && !editHighlightId;
      btn.hidden = !show;
      if (sep) sep.hidden = !show;
      if (!show) return;
      const len = quoteCardLength(currentSelectedText);
      const tooLong = len > QUOTE_CARD_MAX;
      btn.disabled = tooLong;
      btn.setAttribute('aria-disabled', tooLong ? 'true' : 'false');
      const text = tooLong ? `選取太長（${len}／${QUOTE_CARD_MAX} 字）` : (state.account.user ? '' : '登入後可用');
      hint.textContent = text;
      hint.hidden = !text;
    }

    $('selectionCardBtn').addEventListener('click', () => {
      const text = currentSelectedText;
      if (!text || !state.currentFile) return;
      if (quoteCardLength(text) > QUOTE_CARD_MAX) return;
      const sel = { path: state.currentFile, line: currentLineNum || null, text };
      hidePopup();
      const s = window.getSelection();
      if (s) s.removeAllRanges();
      makeQuoteCard(sel);
    });

    // 附出處：打開「引用複製」面板 → cite-copy.js
    $('selectionCiteBtn').addEventListener('click', () => {
      if (!currentDisplayText || !currentRange) return;
      const ds = window.mdDisplayScript;
      const hans = isHansDisplay() && ds && ds.isActive();
      const pre = window.MdwCiteCopy.textBefore(currentRange, $('markdownBody'), r => (hans && ds.originalTextOfRange(r)) || r.toString());
      const sel = { file: state.currentFile, line: currentLineNum, text: currentDisplayText, original: currentSelectedText, pre, url: currentShareUrl, convert: hans ? t => ds.toContent(t) : null };
      hidePopup();
      citeCopyMod().openCite(sel);
    });

    // 分享：直接複製帶行號的連結（不叫系統分享面板），並把網址列與畫面定位到那一行
    shareBtn.addEventListener('click', () => {
      if (!currentShareUrl) return;
      // 不能再 decode：decode 會把 %20、%26、%23 還原，貼到聊天軟體就被截斷或解析錯誤
      const shareUrl = currentShareUrl;
      // Capture now: the async clipboard path below runs after the user may have
      // selected another line, and the toast must name the line actually copied.
      const shareLineNum = currentLineNum;
      hidePopup();

      // Update address bar with the line number
      if (state.currentFile && shareLineNum) {
        history.pushState(null, '', window.location.pathname + fileShareQuery(state.currentFile, shareLineNum));
        scrollToLine(shareLineNum);
      }
      writeClipboard(shareUrl, `✓ 已複製第 ${shareLineNum} 行分享連結`);
    });

    // 朗讀選取的文字（在點擊的同步呼叫內解鎖 audio：iOS 的要求）
    $('selectionReadBtn').addEventListener('click', () => {
      const r = currentRange;
      hidePopup();
      if (r) { ttsSetStartMode('selection'); ttsStartFromSelection(r); }
    });

    $('selectionFindBtn').addEventListener('click', () => {
      const q = stripEdgePunct(currentSelectedText);
      if (!q) return;
      hidePopup();
      const sel = window.getSelection();
      if (sel) sel.removeAllRanges();
      openPageSearch();
      const input = $('pageSearchInput');
      if (input) input.value = q;
      doPageSearch(q);
    });

    moreBtn.addEventListener('click', () => {
      popupTouchGuardUntil = Date.now() + 800;
      setMoreOpen(moreMenu.hidden);
    });

    // 選字彈窗的鍵盤與 VoiceOver：Alt+M（或選單鍵）把焦點移進彈窗；在彈窗裡按 Esc 收起並回到選取處
    popup.setAttribute('role', 'toolbar');
    popup.setAttribute('aria-label', '選取文字的動作');
    let selectionReturnEl = null;
    document.addEventListener('keydown', (e) => {
      const visible = popup.classList.contains('visible');
      if (visible && ((e.altKey && e.code === 'KeyM') || e.key === 'ContextMenu') && !popup.contains(document.activeElement)) {
        const first = [...popup.querySelectorAll('button')].find(b => b.getClientRects().length);
        if (first) {
          e.preventDefault();
          popupPinned = true; // 焦點移入後選取可能被瀏覽器收掉，彈窗仍要留著
          const r = currentRange;
          const node = r && (r.startContainer.nodeType === 1 ? r.startContainer : r.startContainer.parentElement);
          selectionReturnEl = node && node.closest && node.closest('p, li, h1, h2, h3, h4, h5, h6, blockquote, td, th, dd, dt');
          first.focus();
        }
        return;
      }
      if (e.key === 'Escape' && visible && !isImeKey(e)) {
        const hadFocus = popup.contains(document.activeElement);
        e.preventDefault(); // 一次只收選字工具列，不連帶關掉其他面板
        hidePopup();
        if (hadFocus && selectionReturnEl && selectionReturnEl.isConnected) {
          if (!selectionReturnEl.hasAttribute('tabindex')) selectionReturnEl.setAttribute('tabindex', '-1');
          selectionReturnEl.focus({ preventScroll: true });
        }
      }
    }, true); // capture：選字工具列浮在最上層，Esc 要比全站的 Esc 處理早一步

    // Close popup on mousedown anywhere else
    document.addEventListener('mousedown', (e) => {
      if (!popup.contains(e.target)) {
        hidePopup();
      }
    });
  }

  function getSelectionLineNumber(selection) {
    if (!selection || selection.rangeCount === 0) return null;
    const range = selection.getRangeAt(0);
    const startContainer = range.startContainer;
    
    if (cachedLineAnchors.length === 0) return null;
    
    let low = 0;
    let high = cachedLineAnchors.length - 1;
    let bestAnchor = null;

    // Binary search to find the closest preceding or containing anchor in O(log N) comparisons
    while (low <= high) {
      const mid = (low + high) >> 1;
      const anchor = cachedLineAnchors[mid];
      const rel = anchor.compareDocumentPosition(startContainer);
      
      if (anchor === startContainer || 
          (rel & Node.DOCUMENT_POSITION_CONTAINED_BY) || 
          (rel & Node.DOCUMENT_POSITION_FOLLOWING)) {
        bestAnchor = anchor;
        low = mid + 1; // Look for a closer preceding anchor
      } else {
        high = mid - 1; // Anchor is after the selection start point
      }
    }
    
    return bestAnchor ? parseInt(bestAnchor.getAttribute('data-line')) : null;
  }

  // ═══════════════════════════════════════════════════════════
  // §23 BOOT ENTRY (DOMContentLoaded → init)
  // ═══════════════════════════════════════════════════════════
  document.addEventListener('DOMContentLoaded', init);
})();
