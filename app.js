/* ================================================================
   mdWebview — Application Logic (app.js)
   Tree · Viewer · Search · Theme · Dict · Admin

   ── 段落索引（Section Map）─────────────────────────────────────
   §0  Globals & State           LRU cache, Web Worker, state{}
   §1  Init & Boot Hooks         loadSettings, initUI, URL params
   §2  Site Name & Footer        updateSiteNameUI, updateWelcomeFooter
   §3  Suggest List              fetchSuggestList, renderSuggestList
   §4  Home                      renderHome：問候與節氣、每日經文、繼續閱讀、首頁公告、每日一詞、今日推薦
   §5  File Tree                 buildTree, renderTree, sortTree
   §6  Markdown Viewer           openFile, virtualized rendering, footnotes
   §6.5 Media Lightbox           → media-lightbox.js（獨立檔案；這裡只留轉接）
   §7  Wikilink Resolver         → wikilinks.js
   §8  Table of Contents         buildToc, renderToc, scrollSpy
   §9  Global Search             doSearch, renderSearchResults
   §10 Dictionary Sidebar        dictPanel, prefix/fulltext lookup
   §11 In-Page Search (Ctrl+F)   → page-search.js
   §12 Theme                     applyTheme, persistTheme
   §13 Font Size                 changeFontSize, persistFontSize
   §14 Text/Layout Preferences   textAlign, lineHeight, maxWidth, readProgress
   §15 Recent Files              recentFiles (localStorage, max 20)
   §16 Toast Notifications       → toast.js
   §16.5 PWA Install Prompt      install card, iOS guide modal, settings entry
   §17 Bookmarks                 bookmarks (localStorage)
   §17f Reader Footer            卷終頁尾：接著讀下一篇、上一篇、本部目錄、聽、筆記、分享
   §18 Read Progress             autoSaveProgress, restoreProgress
   §18.5 Preferences Backup      export / import user preferences JSON
   §19 Sidebar Resize            drag-to-resize sidebar width
   §20 Event Listeners           setupEventListeners — keyboard, click, popstate wiring
   §20a Keyboard Avoidance       iOS 螢幕鍵盤：html.kb-open + 焦點欄位捲到鍵盤上方
   §21 Admin Panel               settings UI, analytics, logs
       §21.1 面板開關與髒值追蹤      closeAdminModal, setAdminDirty
       §21.2 帳號與設定維護          password, backup/restore, diagnostics
       §21.3 流量趨勢圖繪製          computeNiceScale, monotonePath
       §21.4 硬體監控儀表板          loadHardwareStats, renderHardwareDashboard
       §21.5 日誌與流量報表          fetchAdminLogs, renderAdminAnalytics
       §21.6 設定表單與 SEO          setupAdminTabEvents, loadSeoSettings
       §21.7 使用者帳號              initAccounts, 登入／註冊、我的帳號、後台使用者與帳號系統
       §21.8 朗讀（TTS）後台         → admin-tts.js
   §22 Utilities                 escHtml, formatDate, helpers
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
   error-report.js     讀者端錯誤回報（<head> 最先載入）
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
    // 朗讀偏好：{ voice, rate, follow, shortcuts, exact }
    TTS_PREFS: 'mdWebview-tts-prefs',
    // 下載以離線收聽的經文：{ '<音色>|<路徑>': { shas, bytes, at } }
    TTS_OFFLINE: 'mdWebview-tts-offline',
    // 存成離線朗讀的段落（選一段經文；只存在這台裝置）：[{ id, path, voice, a, b, line, endLine, n, shas, bytes, … }]
    TTS_PASSAGES: 'mdWebview-tts-passages',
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
    error: (msg, ...args) => console.error(`%c[mdWebview]%c ${msg}`, 'color:#dc2626;font-weight:bold', 'color:inherit', ...args)
  };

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
    currentTheme: userTheme || appConfig.defaultTheme || 'obsidian-dark',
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

  // Files at/above this byte size use virtualized rendering (must match server LARGE_FILE_MIN_BYTES).
  const LARGE_FILE_MIN_BYTES = 1048576;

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
            const rule = /^\$(?!\s)([^$\n]+?)(?<!\s)\$/;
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
    applyTheme(state.currentTheme, false);
    applyFontSize(state.fontSize, false);
    applyTextAlign(state.textAlign, false);
    applyHighlightStyle(state.hlStyle, false);
    applyLineHeight(state.lineHeight, false);
    applyMaxWidth(state.maxWidth, false);
    applyAutoReadProgress(state.autoReadProgress, false);
    applyAutoS2T(state.autoS2T, false);

    // Ensure initial user preferences are saved in localStorage so subsequent changes
    // to defaultTheme or defaultFontSize by the administrator do not override existing users.
    if (!storage.get(STORAGE_KEYS.THEME) && state.currentTheme) {
      storage.set(STORAGE_KEYS.THEME, state.currentTheme);
    }
    if (!storage.get(STORAGE_KEYS.FONT_SIZE) && state.fontSize) {
      storage.set(STORAGE_KEYS.FONT_SIZE, state.fontSize);
    }

    renderHome();
    updateWelcomeFooter(appConfig);
    setupEventListeners();
    setupKeyboardAvoidance();
    // 帳號：不等網路，避免拖慢第一次開啟經文。
    initAccounts().catch(err => console.error('Account init failed:', err));
    if (isMobileBrowser() || window.innerWidth <= 768) {
      const sidebar = $('sidebar');
      if (sidebar) sidebar.classList.add('collapsed');
      state.sidebarCollapsed = true;
    }
    // 上面幾步（setupEventListeners 等）可能在側欄尚未收合時就把遮罩打開；
    // 收合後一定要同步一次，否則手機首頁會被一層看不見點不穿的遮罩蓋住，
    // 第一下點按鈕只會被遮罩吃掉（「瀏覽全部經目」「在經藏中搜尋」看似沒反應）。
    updateSidebarBackdrop();
    await loadTree();
    fetchSuggestList(); // 首頁的每日經文、公告、每日一詞與推薦（不再開站彈窗）

    // Open file from URL query or hash on first load; if home/frontpage specified, show welcome screen; if none, attempt restoring last read progress
    const urlInfo = getFileFromURL();
    const themeReloadSpot = takeThemeReloadSpot();
    if (themeReloadSpot) {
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
    } else {
      restoreReadProgress();
    }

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
      // `init()` 由 DOMContentLoaded 觸發，且在抵達這裡之前已有多個 await
      // （checkAdminStatus、loadTree、可能還有 openFile）。在 localhost 或
      // 快取命中的情況下，這些 await 會讓 window 的 `load` 事件在監聽器掛上
      // 之前就發生，於是 `addEventListener('load', …)` 永遠不會被呼叫——
      // Service Worker 從未註冊，離線閱讀形同無效（實測：load 於 2468ms 觸發，
      // 監聽器 2575ms 才掛上）。因此若文件已載入完成就直接註冊，否則才等 load。
      const registerSw = () => {
        // updateViaCache:'none'：檢查新版時 sw.js 一律問伺服器，不讓 HTTP 快取擋住（iOS 尤其需要）。
        navigator.serviceWorker.register('/sw.js', { updateViaCache: 'none' })
          .then(reg => {
            _swRegistration = reg;
            try { reg.update(); } catch (_) {}
            // 上次已裝好、還在等待的新版：這頁載完就請它接手
            if (reg.waiting && navigator.serviceWorker.controller) activateWaitingWorker(reg);
            reg.addEventListener('updatefound', () => {
              const newWorker = reg.installing;
              if (newWorker) {
                newWorker.addEventListener('statechange', () => {
                  if (newWorker.state === 'installed' && navigator.serviceWorker.controller) {
                    // 不在這裡立刻 SKIP_WAITING：頁面可能還在載入，此時換手會卡住（見 sw.js install）。
                    activateWaitingWorker(reg);
                    // 新 SW 裝好不代表這頁是舊的（重新整理後頁面本來就是新的，只是舊 SW 還在控制），
                    // 所以改問伺服器，與「此頁載入時的指紋」比對後才決定。
                    checkForNewVersion(true);
                  }
                });
              }
            });
          })
          .catch(err => {
            console.warn('[PWA] Service Worker registration failed:', err);
          });
      };

      if (document.readyState === 'complete') {
        registerSw();
      } else {
        window.addEventListener('load', registerSw, { once: true });
      }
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
  /** Service Worker 註冊物件（註冊成功時設定）；update-watcher.js 透過 getSwRegistration() 讀。 */
  let _swRegistration = null;
  function getSwRegistration() { return _swRegistration; }
  let _updateWatcher = null;
  function updateWatcher() {
    if (!_updateWatcher) _updateWatcher = window.MdwUpdateWatcher.create({ getSwRegistration, layoutToastStack, state, topVisibleLine, ttsRt });
    return _updateWatcher;
  }
  function activateWaitingWorker(...args) { return updateWatcher().activateWaitingWorker(...args); }
  function checkForNewVersion(...args) { return updateWatcher().checkForNewVersion(...args); }
  function initUpdateWatcher(...args) { return updateWatcher().initUpdateWatcher(...args); }


  // ═══════════════════════════════════════════════════════════
  // §16.5 PWA 安裝引導
  // ═══════════════════════════════════════════════════════════
  //
  // 目標：讓使用者把站台加到手機桌面。這件事在技術上早就可行，但沒有任何
  // 引導，於是幾乎沒有人知道要做——功能做完卻無人使用，等於沒做。
  //
  // 幾個刻意的設計決定：
  //
  // 1. 不在第一次造訪就提。那時使用者連這是什麼都不知道，此刻談安裝只會被
  //    關掉，而且會被記住「這站很煩」。改為等使用者讀過東西（見
  //    shouldOfferInstall）之後才出現。
  //
  // 2. 被拒絕後靜默 3 天。但「以後再說」不寫入永久紀錄，偏好設定裡永遠
  //    保留一個入口——使用者改變主意時找得到路。
  //
  // 3. iOS 沒有 beforeinstallprompt，無法用程式觸發安裝。硬要做只會變成
  //    一個按了沒反應的按鈕，所以改走圖文教學（showInstallGuide）。
  //
  // 4. 文案避開「PWA」「安裝應用程式」等詞。目標讀者要的是「把經書帶在
  //    身上」，不是「部署一個 Web App」。

  /**
   * 「以後再說」之後的靜默天數。
   *
   * 3 天而非更長：這個數字要在「不再騷擾」與「還來得及被想起」之間取捨。
   * 30 天對多數讀者而言等於「永遠不會再看到」，安裝率被壓得過低；3 天大致
   * 涵蓋一次連續閱讀的節奏，過了就換個時機再提一次。若使用者真的不需要，
   * 第二次婉拒後通常也已建立起明確態度，此時再拉長也無意義。
   */
  const INSTALL_SNOOZE_DAYS = 3;

  /** beforeinstallprompt 事件的暫存（只能呼叫一次，用完即失效） */
  let _deferredInstallPrompt = null;
  /** 已安裝的旗標：避免同一分頁內重複顯示引導 */
  let _installDone = false;

  /**
   * 是否為 iOS（含 iPadOS）。
   *
   * iPadOS 13 以後的 Safari 使用者代理偽裝成 macOS，只看 UA 會漏掉所有 iPad，
   * 因此額外用「Mac 平台 + 多點觸控」判定。這個判斷只影響要走哪一種引導，
   * 誤判最壞情況是顯示 iOS 教學，不會造成功能錯誤。
   *
   * @returns {boolean}
   */
  function isIOSDevice() {
    const ua = navigator.userAgent || '';
    if (/iphone|ipad|ipod/i.test(ua)) return true;
    return navigator.platform === 'MacIntel' && (navigator.maxTouchPoints || 0) > 1;
  }

  /**
   * 是否已以「安裝後」的形式執行（standalone 視窗）。
   *
   * iOS Safari 不支援 display-mode 媒體查詢，另有專屬的 navigator.standalone，
   * 兩者都要檢查。已經裝好的人不該再看到任何安裝引導。
   *
   * @returns {boolean}
   */
  function isStandaloneMode() {
    try {
      if (window.matchMedia && window.matchMedia('(display-mode: standalone)').matches) return true;
    } catch (_) {}
    return navigator.standalone === true;
  }

  /**
   * 這個瀏覽器「有沒有能力」安裝。
   *
   * iOS 一律視為可引導（走教學），因為 Safari 不會發出 beforeinstallprompt，
   * 不能用事件判斷。其餘瀏覽器則必須真的收到過該事件才算數，否則會出現
   * 「引導了但按下去沒反應」的窘境。
   *
   * @returns {boolean}
   */
  function canOfferInstall() {
    if (isStandaloneMode() || _installDone) return false;
    if (storage.get(STORAGE_KEYS.INSTALL_INSTALLED) === '1') return false;
    if (isIOSDevice()) return true;
    return !!_deferredInstallPrompt;
  }

  /**
   * 使用者是否已投入足夠心力，值得談安裝。
   *
   * 判定依據是「真實使用痕跡」而非時間或次數：
   *   - 讀過 2 篇以上（recentFiles）
   *   - 有續讀紀錄（LAST_READ_PROGRESS）→ 回頭客
   * 任一成立即可。這兩個訊號都來自既有資料，不需要新增埋點。
   *
   * @returns {boolean}
   */
  function shouldOfferInstall() {
    if (!canOfferInstall()) return false;
    if (state.recentFiles && state.recentFiles.length >= 2) return true;
    const progress = storage.getJson(STORAGE_KEYS.LAST_READ_PROGRESS);
    return !!(progress && progress.filePath);
  }

  /**
   * 是否仍在「被拒絕後」的靜默期內（3 天）。
   *
   * 靜默期長度集中定義在 INSTALL_SNOOZE_DAYS，避免天數散落在多處而失去同步。
   *
   * @returns {boolean} true 表示仍在靜默期，不應主動顯示引導
   */
  function isInstallSnoozed() {
    const raw = storage.get(STORAGE_KEYS.INSTALL_DISMISSED);
    if (!raw) return false;
    const ts = parseInt(raw, 10);
    if (!Number.isFinite(ts)) return false;
    return (Date.now() - ts) < INSTALL_SNOOZE_DAYS * 24 * 60 * 60 * 1000;
  }

  /**
   * 首頁安裝卡片的文案。iOS 與其他平台走不同的說明：
   * iOS 只能教學，因此描述「怎麼加」；其餘平台描述「加了有什麼好處」。
   */
  function applyInstallCardCopy() {
    const title = $('installCardTitle');
    const desc = $('installCardDesc');
    const accept = $('installCardAccept');
    if (!title || !desc || !accept) return;

    if (isIOSDevice()) {
      title.textContent = '把經書放到手機桌面';
      desc.textContent = 'iPhone 需要手動加入：點下方分享鈕，選「加入主畫面」，再按「新增」。點一下就能讀，沒網路也能看。';
      accept.textContent = '看怎麼加入';
    } else {
      title.textContent = '把經書放到手機桌面';
      desc.textContent = '加入桌面後不必再開瀏覽器，點一下就能讀，已讀過的經文沒有網路也能看。';
      accept.textContent = '好，加到桌面';
    }
  }

  /**
   * 依當前狀態決定是否顯示首頁安裝卡片。
   *
   * @param {boolean} [force=false] - true 時略過時機與靜默期判斷（供設定頁手動開啟）
   */
  function maybeShowInstallCard(force = false) {
    const card = $('installCard');
    if (!card) return;

    if (_installDone || isStandaloneMode()) {
      card.hidden = true;
      return;
    }
    if (!force && (isInstallSnoozed() || !shouldOfferInstall())) {
      card.hidden = true;
      return;
    }
    applyInstallCardCopy();
    card.hidden = false;
  }

  /** 隱藏首頁安裝卡片 */
  function hideInstallCard() {
    const card = $('installCard');
    if (card) card.hidden = true;
  }

  /**
   * 顯示 iOS 圖文教學 Modal。
   *
   * 非 iOS 平台不顯示：那裡的安裝由原生對話框完成，教學反而多餘。
   */
  function showInstallGuide() {
    if (!isIOSDevice()) return false;
    const overlay = $('installGuideOverlay');
    if (!overlay) return false;
    overlay.style.display = 'flex';
    overlay.setAttribute('aria-hidden', 'false');
    const done = $('installGuideDoneBtn');
    if (done) {
      try { done.focus(); } catch (_) {}
    }
    return true;
  }

  /** 關閉 iOS 圖文教學 Modal */
  function closeInstallGuide() {
    const overlay = $('installGuideOverlay');
    if (!overlay) return;
    overlay.style.display = 'none';
    overlay.setAttribute('aria-hidden', 'true');
    // 看完教學即視為「已處理」，進入靜默期，避免每次回首頁都再問一次。
    storage.set(STORAGE_KEYS.INSTALL_DISMISSED, String(Date.now()));
    hideInstallCard();
  }

  /**
   * 觸發安裝流程。
   *
   * iOS 走圖文教學；其餘平台呼叫原生 prompt。若 prompt 不存在（例如已經
   * 用過一次），退回顯示提示，而不是靜默失敗——按鈕沒反應是最糟的體驗。
   */
  async function triggerInstall() {
    if (isStandaloneMode() || _installDone) {
      showToast('✅ 已經加入桌面了', 'info', 2500);
      return;
    }

    if (isIOSDevice()) {
      showInstallGuide();
      return;
    }

    if (!_deferredInstallPrompt) {
      showToast('請從瀏覽器選單選擇「安裝應用程式」或「加到主畫面」', 'info', 4500);
      return;
    }

    const promptEvent = _deferredInstallPrompt;
    _deferredInstallPrompt = null;
    try {
      promptEvent.prompt();
      const choice = await promptEvent.userChoice;
      if (choice && choice.outcome === 'accepted') {
        markInstalled();
      } else {
        storage.set(STORAGE_KEYS.INSTALL_DISMISSED, String(Date.now()));
        hideInstallCard();
      }
    } catch (err) {
      console.warn('[PWA] install prompt failed:', err);
      showToast('安裝未完成，可從瀏覽器選單手動加入', 'warning', 4000);
    }
  }

  /** 記錄「已安裝」狀態並收起所有引導 */
  function markInstalled() {
    _installDone = true;
    storage.set(STORAGE_KEYS.INSTALL_INSTALLED, '1');
    hideInstallCard();
    updateInstallSettingsVisibility();
    showToast('✅ 已加入桌面，點圖示就能開始閱讀', 'success', 4000);
  }

  /**
   * 更新設定頁「加到桌面」區塊的可見性。
   *
   * 已安裝或瀏覽器無安裝能力時整段隱藏——對已經裝好的人來說那只是雜訊。
   * 但 iOS 例外：Safari 不發事件，只能靠裝置判斷，故 iOS 一律顯示。
   */
  function updateInstallSettingsVisibility() {
    const section = $('installSettingsSection');
    if (!section) return;
    const available = !isStandaloneMode() && !_installDone
      && storage.get(STORAGE_KEYS.INSTALL_INSTALLED) !== '1'
      && (isIOSDevice() || !!_deferredInstallPrompt);
    section.style.display = available ? '' : 'none';
  }

  /**
   * 綁定安裝引導相關事件。於 init() 尾端呼叫一次。
   */
  function setupInstallPrompt() {
    // 瀏覽器認為可安裝時才拿得到這個事件。必須 preventDefault，否則部分
    // 平台會自行跳出小橫幅，與我們自己的引導互相干擾。
    window.addEventListener('beforeinstallprompt', e => {
      try { e.preventDefault(); } catch (_) {}
      _deferredInstallPrompt = e;
      updateInstallSettingsVisibility();
      maybeShowInstallCard();
    });

    // 使用者從瀏覽器選單自行安裝時也會觸發，一併記錄。
    window.addEventListener('appinstalled', () => {
      markInstalled();
    });

    const accept = $('installCardAccept');
    if (accept) accept.addEventListener('click', triggerInstall);

    const later = $('installCardLater');
    if (later) {
      later.addEventListener('click', () => {
        storage.set(STORAGE_KEYS.INSTALL_DISMISSED, String(Date.now()));
        hideInstallCard();
      });
    }

    const settingsBtn = $('btnInstallPwa');
    if (settingsBtn) settingsBtn.addEventListener('click', triggerInstall);

    const guideDone = $('installGuideDoneBtn');
    if (guideDone) guideDone.addEventListener('click', closeInstallGuide);

    const guideClose = $('installGuideCloseBtn');
    if (guideClose) guideClose.addEventListener('click', closeInstallGuide);

    const guideOverlay = $('installGuideOverlay');
    if (guideOverlay) {
      // 點背景關閉，與其他 Modal 的行為一致。
      guideOverlay.addEventListener('click', e => {
        if (e.target === guideOverlay) closeInstallGuide();
      });
    }

    // Esc 關閉教學（它是 Modal，理應支援鍵盤退出）。
    document.addEventListener('keydown', e => {
      if (e.key !== 'Escape') return;
      const overlay = $('installGuideOverlay');
      if (overlay && overlay.style.display === 'flex') closeInstallGuide();
    });

    // 已安裝（standalone）者直接顯示「已安裝」而非引導。
    if (isStandaloneMode()) {
      _installDone = true;
      hideInstallCard();
    }

    updateInstallSettingsVisibility();
    maybeShowInstallCard();
  }

  /**
   * 解析網址列參數為應用可用的路由資訊（純函式，可獨立測試）。
   *
   * 支援的入口：
   *   ?file=<path>&line=<n>&q=<kw>  — 開啟指定經文（q 會在文內閃示關鍵字）
   *   ?search=<kw>                  — 直接執行全庫搜尋（可分享／加書籤／設為
   *                                   瀏覽器搜尋引擎）
   *   ?home=1 / ?frontpage=1        — 回首頁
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

  function highlightLineKeyword(anchorEl, query, searchMode) {
    if (!anchorEl || !query || typeof query !== 'string') return { matched: false, hitBlock: null, firstMark: null };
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

      return { matched: !!firstMark, hitBlock: hitBlock || anchorEl.parentElement, firstMark };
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

    const rawTerms = (state.lastSearchData && Array.isArray(state.lastSearchData.terms) && state.lastSearchData.terms.length > 0)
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
          matchedRanges.push({ start, end: idx });
          pos = idx > start ? idx : start + 1;
        } else {
          pos = start + 1;
        }
      }
    }

    if (matchedRanges.length === 0) {
      return { matched: false, hitBlock: null, firstMark: null };
    }

    let firstItem = null;
    for (const range of matchedRanges) {
      for (let i = range.start; i < range.end; i++) {
        if (seq[i].node) {
          firstItem = seq[i];
          break;
        }
      }
      if (firstItem) break;
    }
    const hitBlock = firstItem
      ? (firstItem.block || firstItem.node.parentElement?.closest('p, h1, h2, h3, h4, h5, h6, li, blockquote, tr, pre, table, .obsidian-callout') || startBlock)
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
        lastIdx = end;
      }
      if (lastIdx < val.length) {
        frag.appendChild(document.createTextNode(val.substring(lastIdx)));
      }
      if (textNode.parentNode) {
        textNode.parentNode.replaceChild(frag, textNode);
      }
    }

    return { matched: true, hitBlock, firstMark };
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
      if (highlightQuery) {
        hlRes = highlightLineKeyword(target, highlightQuery, mode);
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
      if (blockPos === 'center' && hlRes && hlRes.matched && hlRes.hitBlock) scrollTarget = hlRes.hitBlock;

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
        const ov = $('adminSettingsOverlay');
        if (ov && ov.style.display !== 'flex') openSettingsOverlay();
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
        if (data.settings.announcementMessage !== undefined) {
          appConfig.announcementMessage = data.settings.announcementMessage;
          if (!appConfig.announcement) appConfig.announcement = {};
          appConfig.announcement.message = data.settings.announcementMessage;
        }
        if (data.settings.announcementUpdatedAt !== undefined) {
          appConfig.announcementUpdatedAt = data.settings.announcementUpdatedAt;
          if (!appConfig.announcement) appConfig.announcement = {};
          appConfig.announcement.updatedAt = data.settings.announcementUpdatedAt;
        }

        if (data.settings.readerFooterVerse !== undefined) { appConfig.readerFooterVerse = data.settings.readerFooterVerse; refreshReaderFooter(); }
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
    $$('.logo-text').forEach(el => el.textContent = state.siteName);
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
  }
  /** 首頁捲回最上方（#content 是閱讀器與首頁共用的捲動容器）。 */
  function resetHomeScroll() {
    const content = $('content');
    if (!content) return;
    content.scrollTop = 0;
    // 部分瀏覽器（iOS Safari）在 display 切換的同一幀寫入會被版面重算蓋掉，下一幀再補一次。
    requestAnimationFrame(() => {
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
    const loading = $('contentLoading');
    const wrapper = $('contentWrapper');
    clearContentLoadingTimers();
    if (loading) { loading.style.display = 'none'; loading.classList.remove('is-slow', 'over-stale'); setContentLoadingSlow(loading, false); }
    if (!wrapper) return;
    wrapper.classList.remove('is-stale');
    wrapper.removeAttribute('aria-busy');
    wrapper.style.display = 'block';
    wrapper.classList.remove('is-entering');
    void wrapper.offsetWidth; // 重新觸發淡入
    wrapper.classList.add('is-entering');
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
      + (icon ? `<div class="state-card-icon" aria-hidden="true">${icon}</div>` : '')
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
    const name = String(filePath || '').replace(/^dict:/, '').split('/').pop().replace(/\.md$/i, '');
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

  function goHome(clearUrl = true) {
    // Invalidate every pending open, including operations that cannot be aborted
    // (for example response-body decoding), before changing the visible screen.
    state._openToken++;
    if (state._openFileAbort) {
      state._openFileAbort.abort();
      state._openFileAbort = null;
    }
    state.currentFile = null;
    ttsScheduleRepaint(); // 朗讀：收起右上角的朗讀鍵、清掉跟讀高亮（音檔繼續播，播放列可回到朗讀位置）
    try { renderHomeResume(); } catch (_) {} // 首頁的「繼續聽」（啟動時朗讀區塊可能還沒初始化）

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
      tocList.innerHTML = '<div class="panel-placeholder"><span class="panel-placeholder-icon">📑</span><span>開啟檔案後顯示大綱</span></div>';
    }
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
  // §3 SUGGEST LIST (Homepage Recommend & Hot)
  // ═══════════════════════════════════════════════════════════

  /**
   * 從 /api/suggest-list 取得首頁資料（推薦、每日一詞、每日經文、公告），更新首頁與設定頁的推薦清單。
   * 失敗時保留上一次的內容，首頁只是少了這幾塊，不影響閱讀。
   */
  async function fetchSuggestList() {
    try {
      const res = await fetch('/api/suggest-list');
      if (!res.ok) return;
      const data = await res.json();
      const items = data.items || [];
      state._homeData = data;
      if (data.suggestListUpdatedAt) {
        appConfig.suggestListUpdatedAt = data.suggestListUpdatedAt;
      }
      if (data.announcement) {
        appConfig.announcement = data.announcement;
        appConfig.enableAnnouncement = !!data.announcement.enabled;
        appConfig.announcementMessage = data.announcement.message || '';
        appConfig.announcementUpdatedAt = data.announcement.updatedAt || 0;
      }
      renderSuggestList(items, data.enabled !== false);
      renderHome();
    } catch (_) {}
  }

  function resolveSuggestPath(rawPath) {
    if (!rawPath) return '';
    if (rawPath.startsWith('dict:')) return rawPath;
    // Normalize slashes and trim spaces around path segments
    const cleanPath = rawPath
      .replace(/\\/g, '/')
      .split('/')
      .map(s => s.trim())
      .filter(Boolean)
      .join('/');

    if (!cleanPath) return '';

    const cleanNoExt = cleanPath.replace(/\.md$/i, '').trim();
    const baseName = cleanNoExt.split('/').pop().trim();

    // Try lookup in wikilinkIndex
    const resolved =
      wikilinkIndex.get(cleanPath) ||
      wikilinkIndex.get(cleanPath.toLowerCase()) ||
      wikilinkIndex.get(cleanNoExt) ||
      wikilinkIndex.get(cleanNoExt.toLowerCase()) ||
      wikilinkIndex.get(baseName) ||
      wikilinkIndex.get(baseName.toLowerCase());

    if (resolved) return resolved;

    // Fallback: append .md if missing
    return cleanPath.endsWith('.md') ? cleanPath : cleanPath + '.md';
  }

  function renderSuggestList(items, showOnHomepage = true) {
    state._cachedSuggestItems = items || [];
    state._suggestOnHome = showOnHomepage;
    // 首頁的「今日推薦」與「每日一詞」由 renderHome 分開畫；這裡只負責設定頁的完整清單
    renderSuggestListToElement($('menuSuggestList'), items, true);
  }

  function renderSuggestListToElement(list, items, closeOverlayOnClick = false) {
    if (!list) return;
    if (!items || items.length === 0) {
      list.innerHTML = '<div class="list-empty-hint">尚無推薦或熱門經論</div>';
      return;
    }
    const frag = document.createDocumentFragment();
    for (const item of items) {
      const li = document.createElement('li');
      li.className = 'suggest-item';
      const targetPath = resolveSuggestPath(item.path);
      li.title = targetPath || item.path || '';

      const isDict = item.type === 'dict';
      const isHot = item.type === 'hot';

      const icon = document.createElement('span');
      icon.className = 'suggest-item-icon';
      icon.textContent = isDict ? '📖' : (isHot ? '✨' : '🪷');

      const name = document.createElement('span');
      name.className = 'suggest-item-name';
      if (isDict) {
        name.innerHTML = `<span class="suggest-dict-word">${escHtml(item.fileName)}</span>` +
          (item.dictName ? ` <span class="suggest-dict-source">(${escHtml(item.dictName)})</span>` : '');
      } else {
        name.textContent = item.fileName || item.path;
      }

      const badge = document.createElement('span');
      badge.className = 'suggest-item-badge ' + (isDict ? 'suggest-badge-dict' : (isHot ? 'suggest-badge-hot' : 'suggest-badge-admin'));
      badge.textContent = isDict ? '單詞' : (isHot ? '熱門' : '推薦');

      li.appendChild(icon);
      li.appendChild(name);
      li.appendChild(badge);

      li.addEventListener('click', () => {
        const pathToOpen = resolveSuggestPath(item.path);
        if (pathToOpen) {
          openFile(pathToOpen, item.line || null);
          if (closeOverlayOnClick) {
            const overlay = $('userSettingsOverlay');
            if (overlay) overlay.style.display = 'none';
          }
        }
      });
      frag.appendChild(li);
    }
    list.innerHTML = '';
    list.appendChild(frag);
  }

  // ═══════════════════════════════════════════════════════════
  // §4 HOME（首頁）
  //   由上而下：問候語與節氣 → 每日經文 → 繼續閱讀 → 首頁公告 → 每日一詞＋今日推薦。
  //   取代舊的開站彈窗：公告不再打斷閱讀，也不再跟著推薦清單的輪替一直重跳。
  // ═══════════════════════════════════════════════════════════

  /**
   * 首頁公告收起紀錄（只記在首頁按 ✕ 的那一則）。
   * 不沿用舊彈窗的「知曉」紀錄：那是在彈窗裡按的，讀者並沒有選擇「不在首頁看到」，
   * 沿用會讓已讀過彈窗的人在首頁完全看不到公告。
   */
  const HOME_NOTICE_KEY = STORAGE_KEYS.HOME_NOTICE_DISMISSED;

  const CN_DIGITS = ['〇', '一', '二', '三', '四', '五', '六', '七', '八', '九'];
  const CN_WEEKDAYS = ['日', '一', '二', '三', '四', '五', '六'];

  /** 1–31 轉中文數字（一、十、十一、二十、三十一）。 */
  function cnNumber(n) {
    n = Math.floor(Number(n) || 0);
    if (n < 10) return CN_DIGITS[n];
    const tens = Math.floor(n / 10);
    const ones = n % 10;
    return (tens === 1 ? '' : CN_DIGITS[tens]) + '十' + (ones ? CN_DIGITS[ones] : '');
  }

  /** 依當地時間的小時給問候語。 */
  function homeGreeting(hour) {
    if (hour >= 5 && hour < 11) return '早安';
    if (hour >= 11 && hour < 18) return '午安';
    return '晚安';
  }

  /**
   * 二十四節氣（21 世紀通式）：日 = floor(Y × 0.2422 + C) − L，Y 為年份末兩位；
   * 一、二月的節氣 L = floor((Y − 1) / 4)，其餘 L = floor(Y / 4)。
   * 個別年份可能差一天，對首頁「現在是什麼節氣」已足夠。
   */
  const SOLAR_TERMS = [
    ['小寒', 1, 5.4055], ['大寒', 1, 20.12], ['立春', 2, 3.87], ['雨水', 2, 18.73],
    ['驚蟄', 3, 5.63], ['春分', 3, 20.646], ['清明', 4, 4.81], ['穀雨', 4, 20.1],
    ['立夏', 5, 5.52], ['小滿', 5, 21.04], ['芒種', 6, 5.678], ['夏至', 6, 21.37],
    ['小暑', 7, 7.108], ['大暑', 7, 22.83], ['立秋', 8, 7.5], ['處暑', 8, 23.13],
    ['白露', 9, 7.646], ['秋分', 9, 23.042], ['寒露', 10, 8.318], ['霜降', 10, 23.438],
    ['立冬', 11, 7.438], ['小雪', 11, 22.36], ['大雪', 12, 7.18], ['冬至', 12, 21.94]
  ];

  function solarTermDay(year, idx) {
    const y = ((year % 100) + 100) % 100;
    const [, month, c] = SOLAR_TERMS[idx];
    const leap = month <= 2 ? Math.floor((y - 1) / 4) : Math.floor(y / 4);
    return Math.floor(y * 0.2422 + c) - leap;
  }

  /** 傳回某日所在的節氣名（該節氣當天起算，到下一個節氣前一天）。 */
  function currentSolarTerm(date) {
    const year = date.getFullYear();
    const m = date.getMonth() + 1;
    const d = date.getDate();
    for (let i = SOLAR_TERMS.length - 1; i >= 0; i--) {
      const tm = SOLAR_TERMS[i][1];
      if (tm < m || (tm === m && solarTermDay(year, i) <= d)) return SOLAR_TERMS[i][0];
    }
    return '冬至'; // 一月初、小寒之前，仍在上一年的冬至
  }

  /** 「十一月一日 星期日 · 霜降」 */
  function homeDateLine(date) {
    return `${cnNumber(date.getMonth() + 1)}月${cnNumber(date.getDate())}日 星期${CN_WEEKDAYS[date.getDay()]} · ${currentSolarTerm(date)}`;
  }

  /** 當地日期的日序號：同一天任何時刻都相同，換日才變。 */
  function localDayIndex(date) {
    return Math.floor(Date.UTC(date.getFullYear(), date.getMonth(), date.getDate()) / 86400000);
  }

  /** 依讀者當地日期從清單挑一句；清單空的就回 null。 */
  function pickDailyVerse(verses, date) {
    if (!Array.isArray(verses) || !verses.length) return null;
    const n = verses.length;
    return verses[((localDayIndex(date) % n) + n) % n] || null;
  }

  /**
   * 時段到了（verseNextAt）就重抓首頁資料換下一句。頁面一直開著也會換；
   * 加一點隨機延遲，避免所有讀者在同一秒打 API。
   */
  let homeVerseTimer = null;
  function scheduleHomeVerseRefresh(nextAt) {
    clearTimeout(homeVerseTimer);
    homeVerseTimer = null;
    const t = Number(nextAt);
    if (!Number.isFinite(t) || t <= 0) return;
    const wait = Math.max(5000, t - Date.now() + 2000 + Math.floor(Math.random() * 30000));
    if (wait > 7 * 24 * 3600 * 1000) return;
    homeVerseTimer = setTimeout(() => { homeVerseTimer = null; fetchSuggestList(); }, wait);
  }

  /**
   * 經句分成兩行，像對聯一樣在中間的標點處斷開（左右字數最接近的那個分句邊界）。
   * 只有一個分句或很短（10 字內）的經句就一行。
   */
  function verseLines(text) {
    const t = String(text || '').trim();
    const clauses = t.match(/[^，。；：、！？]+[，。；：、！？]*/g) || [t];
    if (clauses.length < 2 || Array.from(t).length <= 10) return [t];
    const total = Array.from(t).length;
    let best = 1, bestDiff = Infinity, acc = 0;
    for (let k = 1; k < clauses.length; k++) {
      acc += Array.from(clauses[k - 1]).length;
      const diff = Math.abs(total - 2 * acc);
      if (diff < bestDiff) { bestDiff = diff; best = k; }
    }
    return [clauses.slice(0, best).join(''), clauses.slice(best).join('')];
  }

  /** 經句轉成搜尋字串：去掉標點與空白，太長就截前 20 字（全文搜尋以二字詞為單位，夠用了）。 */
  function verseSearchText(text) {
    return Array.from(String(text || '').replace(/[\s，。、；：？！「」『』（）《》〈〉,.;:?!"'()]/g, '')).slice(0, 20).join('');
  }

  /** 「剛剛／12 分鐘前／3 小時前／昨天／5 天前／10月3日」 */
  function homeAgo(ts) {
    if (typeof ts !== 'number' || !Number.isFinite(ts)) return '';
    const diff = Date.now() - ts;
    if (diff < 60 * 1000) return '剛剛';
    if (diff < 3600 * 1000) return `${Math.floor(diff / 60000)} 分鐘前`;
    const now = new Date();
    const then = new Date(ts);
    const days = localDayIndex(now) - localDayIndex(then);
    if (days <= 0) return `${Math.floor(diff / 3600000)} 小時前`;
    if (days === 1) return '昨天';
    if (days < 7) return `${days} 天前`;
    return `${then.getMonth() + 1}月${then.getDate()}日`;
  }

  /** 公告目前的內容（開機時來自 __APP_CONFIG__，之後由 /api/suggest-list 更新）。 */
  function homeAnnouncement() {
    const ann = (appConfig && appConfig.announcement) || {};
    const enabled = ann.enabled !== undefined ? !!ann.enabled : !!(appConfig && (appConfig.enableAnnouncement === true || appConfig.enableAnnouncement === 'true'));
    const message = String((ann.message !== undefined ? ann.message : (appConfig && appConfig.announcementMessage)) || '').trim();
    const updatedAt = Number(ann.updatedAt || (appConfig && appConfig.announcementUpdatedAt) || 0);
    const c = parseInt(ann.collapsed, 10);
    const collapsed = Number.isFinite(c) && c >= 0 ? c : HOME_NOTICE_COLLAPSED;
    const links = ann.links && typeof ann.links === 'object' ? ann.links : {};
    return { enabled, message, updatedAt, collapsed, links };
  }

  function isHomeNoticeDismissed(ann) {
    const ack = storage.getJson(HOME_NOTICE_KEY);
    if (!ack) return false;
    return (ack.announcement || '') === ann.message && Number(ack.announcementUpdatedAt || 0) >= ann.updatedAt;
  }

  /** 重畫整個首頁。在首頁沒顯示時也可以呼叫（只是更新隱藏的節點）。 */
  function renderHome() {
    renderHomeGreeting();
    renderHomeVerse();
    renderHomeContinue();
    renderHomeNotice();
    renderHomeSuggest();
    renderHomeCue();
  }

  function renderHomeGreeting() {
    const el = $('homeGreet');
    if (!el) return;
    const now = new Date();
    el.innerHTML = `<b>${homeGreeting(now.getHours())}</b>${escHtml(homeDateLine(now))}`;
  }

  function renderHomeVerse() {
    const box = $('homeVerse');
    if (!box) return;
    const data = state._homeData || {};
    // 新版伺服器直接給這個時段的那一句（data.verse，可能是 null）；舊格式才自己依日期挑
    // 「換一句」或分享連結（/?verse=…）指定的那一句優先；否則用伺服器這個時段挑的
    const verse = state._homeVerseOverride || ('verse' in data ? data.verse : pickDailyVerse(data.verses, new Date()));
    state._homeVerseCurrent = verse || null;
    scheduleHomeVerseRefresh(data.verseNextAt);
    const subtitle = $('homeSubtitle');
    const hero = box.closest('.home-hero');
    if (!verse) {
      box.hidden = true;
      if (subtitle) subtitle.hidden = false;
      if (hero) hero.classList.remove('has-verse');
      return;
    }
    const textEl = $('homeVerseText');
    textEl.textContent = '';
    for (const line of verseLines(verse.text)) {
      const span = document.createElement('span');
      span.className = 'home-verse-line';
      span.textContent = line;
      textEl.appendChild(span);
    }
    $('homeVerseSource').textContent = verse.source ? `《${verse.source}》` : '';
    const btn = $('homeVerseOpen');
    btn.textContent = verse.path ? '讀這一段 →' : '在經藏中搜尋 →';
    btn.dataset.path = verse.path || '';
    btn.dataset.query = verseSearchText(verse.text);
    box.hidden = false;
    // 有經文時，站名下的「佛典經論閱讀器」讓位，免得兩行小字擠在一起
    if (subtitle) subtitle.hidden = true;
    if (hero) hero.classList.add('has-verse');
  }

  /** 最近讀過的經文（略過辭典條目，那不算「讀到哪」）。 */
  function homeRecentReads() {
    return (state.recentFiles || []).filter(r => r && r.filePath && !String(r.filePath).startsWith('dict:'));
  }

  /**
   * 書簽（題簽）上的短經名：「T0251《般若波羅蜜多心經》」→「般若波羅蜜多心經」。
   * 沒有書名號時去掉開頭的經號（T0251、X1234a…），但只在後面還有經名（含漢字）時才去；
   * 檔名本身就是編號（「80-01」「T0251」）時整段保留，不然會只剩「01」。
   */
  function bookSlipTitle(title) {
    const t = String(title || '').trim();
    const m = t.match(/《([^》]+)》/);
    if (m) return m[1];
    const rest = t.replace(/^[A-Za-z]{0,3}\d+[a-z]?[\s_\-‧·.]*/, '');
    return /[\u3400-\u9fff]/.test(rest) ? rest : t;
  }

  /** 依路徑固定給一個封面色（0–4），同一部經每次都是同一個顏色。 */
  function bookTone(path) {
    let h = 0;
    for (const ch of String(path || '')) h = (h * 31 + ch.codePointAt(0)) >>> 0;
    return h % 5;
  }

  /** 書脊尺寸（0–4）：依路徑固定，書架上才會高矮厚薄不一。 */
  function bookSize(path) {
    let h = 7;
    for (const ch of String(path || '')) h = (h * 131 + ch.codePointAt(0)) >>> 0;
    return h % 5;
  }

  let _homeShelfItems = [];

  /** 書架右側的說明：指到哪一本就顯示哪一本，預設是最近讀的那本。 */
  function renderHomeShelfInfo(idx) {
    const info = $('homeShelfInfo');
    const item = _homeShelfItems[idx];
    if (!info || !item) return;
    const pct = libraryProgressPct(item);
    const latest = idx === 0;
    const done = pct !== null && pct >= 99;
    const label = latest ? (done ? '剛讀完' : '上次讀到') : `最近讀過${homeAgo(item.ts) ? ' · ' + homeAgo(item.ts) : ''}`;
    const sub = [libraryFolderOf(item.filePath)];
    if (latest && homeAgo(item.ts)) sub.push(homeAgo(item.ts));
    info.innerHTML = `<div class="home-label">${escHtml(label)}</div>`
      + `<div class="home-continue-title">${escHtml(libraryTitleOf(item))}</div>`
      + `<div class="home-continue-sub">${escHtml(sub.filter(Boolean).join(' · '))}</div>`
      + homeBookProgress(pct)
      + `<button type="button" class="home-continue-btn" data-file="${escHtml(item.filePath)}"${item.line ? ` data-line="${Number(item.line) || ''}"` : ''}${latest ? ' data-continue="1"' : ''}>${done ? '再讀一次' : (latest ? '繼續讀' : '打開')} →</button>`;
    $('homeShelf').querySelectorAll('.home-spine').forEach((el, i) => el.classList.toggle('is-current', i === idx));
  }

  function homeBookProgress(pct) {
    if (pct === null) return '';
    const w = Math.max(0, Math.min(100, pct));
    return `<span class="home-book-pct"><i><b style="width:${w}%"></b></i><em>${pct >= 99 ? '讀完' : `${pct}%`}</em></span>`;
  }

  /**
   * 我的書架：最近讀過的經立在書架上（書脊直書經名，高矮厚薄依經名固定，最後一本斜靠），
   * 最近讀的那本插著一條書籤絲帶。指到哪本，右側就說明哪本；點書脊直接打開。
   */
  function renderHomeContinue() {
    const box = $('homeContinue');
    const shelf = $('homeShelf');
    if (!box || !shelf) return;
    const list = homeRecentReads().slice(0, 8);
    _homeShelfItems = list;
    if (!list.length) { box.hidden = true; shelf.innerHTML = ''; renderHomeCue(); return; }

    const spines = list.map((r, i) => {
      const pct = libraryProgressPct(r);
      const cls = [`home-spine`, `tone-${bookTone(r.filePath)}`, `size-${bookSize(r.filePath)}`];
      if (i === 0) cls.push('is-latest');
      if (i === list.length - 1 && list.length >= 4) cls.push('is-leaning');
      const read = pct === null ? '' : `<span class="home-spine-read" style="height:${Math.max(0, Math.min(100, pct))}%"></span>`;
      return `<button type="button" class="${cls.join(' ')}" role="listitem" data-idx="${i}" data-file="${escHtml(r.filePath)}"${r.line ? ` data-line="${Number(r.line) || ''}"` : ''}${i === 0 ? ' data-continue="1"' : ''} title="${escHtml(libraryTitleOf(r))}" aria-label="${escHtml(libraryTitleOf(r))}${pct === null ? '' : `，讀到 ${pct}%`}">`
        + read
        + `<span class="home-spine-title">${escHtml(bookSlipTitle(libraryTitleOf(r)))}</span>`
        + (i === 0 ? '<i class="home-spine-ribbon" aria-hidden="true"></i>' : '')
        + `</button>`;
    }).join('');
    // 手機：不畫書架，一列一部經的大按鈕清單（手指好點）；桌機用上面的書架
    const rows = list.map((r, i) => {
      const pct = libraryProgressPct(r);
      const folder = String(libraryFolderOf(r.filePath) || '').split('/').pop().trim().replace(/^[0-9]+/, '');
      const sub = [i === 0 ? '上次讀到' : '', folder, homeAgo(r.ts)].filter(Boolean).join(' · ');
      const end = i === 0
        ? '<b class="home-item-go">' + (pct !== null && pct >= 99 ? '再讀一次' : '繼續讀') + '</b>'
        : (pct === null ? '' : `<em>${pct >= 99 ? '讀完' : pct + '%'}</em>`) + '<u aria-hidden="true">›</u>';
      return `<button type="button" class="home-item${i === 0 ? ' is-latest' : ''}" role="listitem" data-file="${escHtml(r.filePath)}"${r.line ? ` data-line="${Number(r.line) || ''}"` : ''}${i === 0 ? ' data-continue="1"' : ''}>`
        + `<span class="home-cover tone-${bookTone(r.filePath)}" aria-hidden="true"></span>`
        + `<span class="home-item-main"><span class="home-item-title">${escHtml(bookSlipTitle(libraryTitleOf(r)))}</span>`
        + `<span class="home-item-sub">${escHtml(sub)}</span>`
        + (pct === null ? '' : `<span class="home-item-bar"><i style="width:${Math.max(0, Math.min(100, pct))}%"></i></span>`)
        + `</span><span class="home-item-end">${end}</span></button>`;
    }).join('');
    shelf.innerHTML = `<div class="home-shelf-stage"><div class="home-shelf-books" role="list">${spines}</div><div class="home-shelf-plank" aria-hidden="true"></div></div>`
      + `<div class="home-shelf-info" id="homeShelfInfo" aria-live="polite"></div>`
      + `<div class="home-shelf-list" role="list">${rows}</div>`;
    renderHomeShelfInfo(0);
    box.hidden = false;
    renderHomeCue();
  }

  /** 第一屏底下的「向下」提示：下面沒有書架、公告、今日內容時就不顯示。 */
  function homeBelowTarget() {
    for (const id of ['homeContinue', 'homeNotice', 'homeColumns']) {
      const el = $(id);
      if (el && !el.hidden) return el;
    }
    return null;
  }

  function renderHomeCue() {
    const cue = $('homeScrollCue');
    if (cue) cue.hidden = !homeBelowTarget();
  }

  // ── 首頁搜尋 ─────────────────────────────────────────────
  let _homeFilesSrc = null;
  let _homeFiles = [];

  /** 檔案樹攤平成 [{path, name, folder, key}]，樹沒變就沿用。 */
  function homeAllFiles() {
    if (state.treeData === _homeFilesSrc) return _homeFiles;
    const out = [];
    (function walk(nodes, folder) {
      if (!Array.isArray(nodes)) return;
      for (const n of nodes) {
        if (n.type === 'file' && n.path && !String(n.path).startsWith('dict:')) {
          const name = n.name || String(n.path).split('/').pop().replace(/\.md$/i, '');
          out.push({ path: n.path, name, folder, key: homeSearchKey(name + ' ' + folder) });
        }
        if (n.children) walk(n.children, n.name || '');
      }
    })(state.treeData, '');
    _homeFilesSrc = state.treeData;
    _homeFiles = out;
    return out;
  }

  /** 全形英數字（Ａ－Ｚ、ａ－ｚ、０－９）轉半形；中文標點不動，經文裡的「！」照樣比對得到。 */
  function halfwidthAlnum(s) {
    return String(s || '').replace(/[\uFF10-\uFF19\uFF21-\uFF3A\uFF41-\uFF5A]/g, (c) => String.fromCharCode(c.charCodeAt(0) - 0xFEE0)).replace(/\u3000/g, ' ');
  }

  /** 比對用：全形英數轉半形，去掉書名號、空白、標點，英數轉小寫。 */
  function homeSearchKey(s) {
    return halfwidthAlnum(s).toLowerCase().replace(/[《》〈〉「」『』（）()\[\]\s，。、；：·‧_\-]/g, '');
  }

  /**
   * 簡稱比對：詞裡的字依序出現在經名裡（金剛經 → 金剛般若波羅蜜經）。
   * 至少 3 個字、第一個字要對上，且中間跳過的字不超過 8 個，避免「如是我」之類亂配。
   */
  function homeSubsequenceSpan(hay, term) {
    if (term.length < 3) return -1;
    let best = -1;
    for (let start = hay.indexOf(term[0]); start >= 0; start = hay.indexOf(term[0], start + 1)) {
      let pos = start;
      let ok = true;
      for (let i = 1; i < term.length; i++) {
        pos = hay.indexOf(term[i], pos + 1);
        if (pos < 0) { ok = false; break; }
      }
      if (!ok) break;
      const span = pos - start + 1;
      if (span - term.length <= 8 && (best < 0 || span < best)) best = span;
    }
    return best;
  }

  /** 經名比對：每個詞都要出現（或依序出現，排後面）；經名開頭相符、名稱較短的排前面。 */
  function homeTitleMatches(files, query, limit = 6) {
    const terms = String(query || '').trim().split(/\s+/).map(homeSearchKey).filter(Boolean);
    if (!terms.length) return [];
    const scored = [];
    for (const f of files) {
      const nameKey = homeSearchKey(f.name);
      let loose = 0;
      const ok = terms.every((t) => {
        if (f.key.includes(t)) return true;
        const span = homeSubsequenceSpan(nameKey, t);
        if (span < 0) return false;
        loose += 2000 + span;
        return true;
      });
      if (!ok) continue;
      const titleKey = homeSearchKey(bookSlipTitle(f.name));
      let score = nameKey.length + loose;
      if (titleKey.startsWith(terms[0])) score -= 1000;
      else if (nameKey.includes(terms[0])) score -= 500;
      scored.push([score, f]);
    }
    scored.sort((a, b) => a[0] - b[0]);
    return scored.slice(0, limit).map(x => x[1]);
  }

  function renderHomeSearchResults() {
    const input = $('homeSearchInput');
    const ul = $('homeSearchResults');
    if (!input || !ul) return;
    const q = input.value.trim();
    if (!q) { closeHomeSearchResults(); return; }
    const hits = homeTitleMatches(homeAllFiles(), q);
    ul.innerHTML = hits.map((f, i) =>
      `<li role="option" id="homeSearchOpt${i}" class="home-search-opt" data-path="${escHtml(f.path)}">`
      + `<span class="home-search-name">${escHtml(f.name)}</span>`
      + `<span class="home-search-folder">${escHtml(f.folder)}</span></li>`).join('')
      + `<li role="option" id="homeSearchOpt${hits.length}" class="home-search-opt is-fulltext" data-query="${escHtml(q)}">`
      + `<span class="home-search-name">在全文中搜尋「${escHtml(q)}」</span><span class="home-search-folder">Enter</span></li>`;
    ul.hidden = false;
    input.setAttribute('aria-expanded', 'true');
    setHomeSearchActive(-1);
  }

  function closeHomeSearchResults() {
    const ul = $('homeSearchResults');
    const input = $('homeSearchInput');
    if (ul) { ul.hidden = true; ul.innerHTML = ''; }
    if (input) { input.setAttribute('aria-expanded', 'false'); input.removeAttribute('aria-activedescendant'); }
  }

  function setHomeSearchActive(idx) {
    const ul = $('homeSearchResults');
    const input = $('homeSearchInput');
    if (!ul || !input) return;
    const opts = Array.from(ul.children);
    opts.forEach((li, i) => li.classList.toggle('active', i === idx));
    ul.dataset.active = String(idx);
    if (idx >= 0 && opts[idx]) input.setAttribute('aria-activedescendant', opts[idx].id);
    else input.removeAttribute('aria-activedescendant');
  }

  function chooseHomeSearchOption(li) {
    const input = $('homeSearchInput');
    if (!li) return;
    if (li.dataset.path) openFile(li.dataset.path);
    else if (li.dataset.query) activateSearchPanel(li.dataset.query);
    closeHomeSearchResults();
    if (input) { input.value = ''; input.blur(); }
  }

  /** 隨手翻一卷：從全部經文裡隨機挑一部打開。 */
  function openRandomScripture() {
    const files = homeAllFiles();
    if (!files.length) return;
    const pick = files[Math.floor(Math.random() * files.length)];
    openFile(pick.path);
  }

  /** 瀏覽全部經目：打開最上層的資料夾總覽（各藏一張卡，一路往下點）。 */
  function openHomeBrowse() {
    if (state.treeData && state.treeData.length) { openFolderView(''); return; }
    openHomeBrowseSidebar();
  }

  /** 檔案樹還沒載入時的退路：打開左側欄的檔案瀏覽器。 */
  function openHomeBrowseSidebar() {
    const sidebar = $('sidebar');
    if (sidebar && sidebar.classList.contains('collapsed')) {
      sidebar.classList.remove('collapsed');
      state.sidebarCollapsed = false;
    }
    if ((isMobileBrowser() || window.innerWidth <= 768) && state.dictSidebarOpen) toggleDictSidebar(false);
    updateSidebarBackdrop();
    const filesTab = document.querySelector('.sidebar-tab[data-tab="files"]');
    if (filesTab && !filesTab.classList.contains('active')) filesTab.click();
    const filter = $('fileTreeFilterInput');
    if (filter && window.innerWidth > 768) filter.focus();
  }

  function renderHomeNotice() {
    const box = $('homeNotice');
    if (!box) return;
    const ann = homeAnnouncement();
    const reopen = $('homeNoticeReopen');
    const hasNotice = ann.enabled && !!ann.message;
    const dismissed = hasNotice && isHomeNoticeDismissed(ann);
    // 收起後留一個小小的「公告」連結，想再看隨時點得回來
    if (reopen) reopen.hidden = !dismissed;
    if (!hasNotice || dismissed) {
      box.hidden = true;
      renderHomeCue();
      return;
    }
    const text = $('homeNoticeText');
    const more = $('homeNoticeMore');
    // 一行一則；行首的「* 」「- 」「• 」是站長手打的項目符號，改由樣式畫
    const items = ann.message.split(/\r?\n/).map(l => l.replace(/^\s*(?:[*\-•·]|\d+[.、)])\s+/, '').trim()).filter(Boolean);
    // 有說明文章的那一則整行可以點，打開文章（後台「公告說明文章」連結；比對規則同 lib/announcement-articles.js normLine）
    const links = ann.links || {};
    text.replaceChildren(...items.map(t => {
      const li = document.createElement('li');
      li.className = 'home-notice-item';
      const link = links[t.replace(/\s+/g, ' ')];
      if (link && link.id) {
        const btn = document.createElement('button');
        btn.type = 'button';
        btn.className = 'home-notice-link';
        btn.dataset.article = link.id;
        btn.setAttribute('aria-label', `${t}（看說明：${link.title || ''}）`);
        const label = document.createElement('span');
        label.className = 'home-notice-link-text';
        label.textContent = t;
        const more = document.createElement('span');
        more.className = 'home-notice-link-more';
        more.setAttribute('aria-hidden', 'true');
        more.textContent = '看說明 ›';
        btn.append(label, more);
        li.classList.add('has-article');
        li.appendChild(btn);
      } else {
        li.textContent = t;
      }
      return li;
    }));
    box.classList.toggle('single', items.length === 1);
    box.dataset.count = String(items.length);
    const date = $('homeNoticeDate');
    if (date) {
      const d = ann.updatedAt ? new Date(ann.updatedAt) : null;
      date.textContent = d && !isNaN(d) ? `${d.getMonth() + 1}月${d.getDate()}日更新` : '';
    }
    // 預設先列幾則由後台決定（0 = 全部）；超過的標上 is-extra，收合時由 CSS 隱藏
    const limit = ann.collapsed > 0 ? ann.collapsed : items.length;
    Array.from(text.children).forEach((li, i) => li.classList.toggle('is-extra', i >= limit));
    box.classList.remove('expanded');
    more.textContent = noticeMoreLabel(items.length, false);
    more.hidden = items.length <= limit;
    box.hidden = false;
    renderHomeCue();
  }

  const HOME_NOTICE_COLLAPSED = 3; // 後台沒設定時的預設

  // ── 公告說明文章（首頁公告點進去的文章；資料來自 /api/announcement-articles，存在經論資料庫以外） ──
  const annArticle = { open: false, id: '', token: 0 };

  function announcementArticleUrl(id) {
    return `${window.location.origin}${window.location.pathname}?news=${encodeURIComponent(id)}`;
  }

  /** 文章裡連到經文的站內連結（/?file=…）直接在這個頁面打開，不整頁重新載入。 */
  function annArticleInternalTarget(a) {
    const href = a.getAttribute('href') || '';
    if (!href || /^[a-z]+:/i.test(href) && !href.startsWith(window.location.origin)) return null;
    let u;
    try { u = new URL(href, window.location.href); } catch (_) { return null; }
    if (u.origin !== window.location.origin) return null;
    const file = u.searchParams.get('file');
    if (file) return { file, line: parseInt(u.searchParams.get('line'), 10) || null };
    const news = u.searchParams.get('news');
    if (news) return { news };
    return null;
  }

  async function openAnnouncementArticle(id) {
    const ov = $('annArticleOverlay');
    if (!ov || !id) return;
    const token = ++annArticle.token;
    annArticle.open = true;
    annArticle.id = id;
    const title = $('annArticleTitle');
    const meta = $('annArticleMeta');
    const body = $('annArticleBody');
    const others = $('annArticleOthers');
    title.textContent = '載入中…';
    meta.textContent = '';
    body.replaceChildren();
    body.classList.add('is-loading');
    others.hidden = true;
    $('annArticleCopy').hidden = true;
    cancelLeave(ov);
    if (ov.style.display !== 'flex') {
      ov.style.display = 'flex';
      document.body.classList.add('modal-open');
    }
    const card = ov.querySelector('.ann-article-card');
    if (card) card.scrollTop = 0;
    let data = null;
    let failed = '';
    try {
      const r = await fetch(`/api/announcement-articles/${encodeURIComponent(id)}`);
      if (r.ok) data = await r.json();
      else failed = r.status === 404 ? 'gone' : 'error';
    } catch (_) { failed = navigator.onLine === false ? 'offline' : 'error'; }
    if (token !== annArticle.token || !annArticle.open) return;
    body.classList.remove('is-loading');
    if (!data) {
      title.textContent = failed === 'gone' ? '這篇說明已經移除' : '暫時打不開這篇說明';
      const p = document.createElement('p');
      p.className = 'ann-article-empty';
      p.textContent = failed === 'gone' ? '公告的說明文章可能已被站方更新或刪除，請回首頁看最新公告。'
        : failed === 'offline' ? '目前沒有網路，連上網路後再試一次。' : '請稍後再試一次。';
      body.appendChild(p);
      return;
    }
    title.textContent = data.title || '公告說明';
    const d = data.updatedAt ? new Date(data.updatedAt) : null;
    meta.textContent = [d && !isNaN(d) ? `${d.getFullYear()}年${d.getMonth() + 1}月${d.getDate()}日更新` : '', data.draft ? '草稿（只有管理員看得到）' : ''].filter(Boolean).join('　');
    // html 由伺服器產生：原始 HTML 一律轉成文字、危險網址已去掉（lib/announcement-articles.js renderHtml）
    body.innerHTML = data.html || '';
    body.querySelectorAll('a[href]').forEach(a => {
      if (!annArticleInternalTarget(a) && /^https?:/i.test(a.getAttribute('href') || '')) { a.target = '_blank'; a.rel = 'noopener noreferrer'; }
    });
    if (data.announcement) {
      const q = document.createElement('p');
      q.className = 'ann-article-quote';
      q.textContent = data.announcement;
      body.prepend(q);
    }
    const list = Array.isArray(data.others) ? data.others : [];
    if (list.length) {
      const ul = others.querySelector('ul');
      ul.replaceChildren(...list.map(o => {
        const li = document.createElement('li');
        const b = document.createElement('button');
        b.type = 'button';
        b.className = 'ann-article-other';
        b.dataset.article = o.id;
        b.textContent = o.title;
        li.appendChild(b);
        return li;
      }));
      others.hidden = false;
    }
    $('annArticleCopy').hidden = !!data.draft;
  }

  function closeAnnouncementArticle() {
    if (!annArticle.open) return;
    annArticle.open = false;
    annArticle.token++;
    const ov = $('annArticleOverlay');
    animateOut(ov, () => {
      ov.style.display = 'none';
      document.body.classList.remove('modal-open');
    });
    // 從 ?news= 連結進來的：關掉後網址回到首頁
    const params = new URLSearchParams(window.location.search);
    if (params.has('news')) {
      params.delete('news');
      const qs = params.toString();
      history.replaceState(history.state, '', window.location.pathname + (qs ? `?${qs}` : '') + window.location.hash);
    }
  }

  function setupAnnouncementArticle() {
    const ov = $('annArticleOverlay');
    if (!ov || ov._annSetup) return;
    ov._annSetup = true;
    $('annArticleClose').addEventListener('click', closeAnnouncementArticle);
    $('annArticleDone').addEventListener('click', closeAnnouncementArticle);
    ov.addEventListener('click', (e) => {
      if (e.target === ov) { closeAnnouncementArticle(); return; }
      const other = e.target.closest('[data-article]');
      if (other) { openAnnouncementArticle(other.dataset.article); return; }
      // 說明文章裡的截圖：點一下全螢幕放大（可縮放、拖曳）
      const img = e.target.closest('#annArticleBody img');
      if (img && !img.closest('a[href]')) {
        openMediaLightbox(img.currentSrc || img.src, img.getAttribute('alt') || '');
        return;
      }
      const a = e.target.closest('#annArticleBody a[href]');
      if (!a) return;
      const t = annArticleInternalTarget(a);
      if (!t) return;
      e.preventDefault();
      if (t.news) { openAnnouncementArticle(t.news); return; }
      closeAnnouncementArticle();
      openFile(t.file, t.line);
    });
    ov.addEventListener('keydown', (e) => {
      if (e.key === 'Escape') {
        if (window.mediaLightboxState && window.mediaLightboxState.isOpen) return; // 先關放大的圖
        e.stopPropagation(); closeAnnouncementArticle();
      }
    });
    $('annArticleCopy').addEventListener('click', () => {
      if (annArticle.id) copyShareText(`${$('annArticleTitle').textContent}\n${announcementArticleUrl(annArticle.id)}`, '已複製連結');
    });
    // 分享出去的 /?news=<代號>
    const news = new URLSearchParams(window.location.search).get('news');
    if (news && /^[a-z0-9][a-z0-9-]{0,63}$/.test(news)) openAnnouncementArticle(news);
  }

  function noticeMoreLabel(count, open) {
    return open ? '收起' : `展開全部 ${count} 則`;
  }

  /** 熱門來源（7d／30d／90d）轉成讀者看得懂的字。 */
  function homeHotLabel(source) {
    if (source === '7d') return '本週熱門';
    if (source === '30d') return '本月熱門';
    if (source === '90d') return '近三月熱門';
    return '熱門';
  }

  function renderHomeSuggest() {
    const items = state._cachedSuggestItems || [];
    const onHome = state._suggestOnHome !== false;
    const words = onHome ? items.filter(i => i.type === 'dict') : [];
    const reads = onHome ? items.filter(i => i.type !== 'dict') : [];

    // 每日一詞：第一個詞附釋義，其餘列成「換一個」
    const wordBox = $('homeWord');
    if (wordBox) {
      const w = words[0];
      if (w) {
        const head = $('homeWordOpen');
        head.textContent = w.fileName;
        head.dataset.path = w.path || '';
        head.dataset.line = w.line ? String(w.line) : '';
        $('homeWordDict').textContent = w.dictName || '';
        const def = $('homeWordDef');
        def.textContent = w.excerpt || '';
        def.hidden = !w.excerpt;
        const more = $('homeWordMore');
        const others = words.slice(1);
        // 詞條標題本身就能點開，下面只放「換一個」
        more.innerHTML = others.length ? `<span class="home-word-others"><span class="home-word-others-label">換一個</span><span class="home-word-chips">${others.map(o => `<button type="button" class="home-word-alt" data-path="${escHtml(o.path || '')}" data-line="${Number(o.line) || ''}">${escHtml(o.fileName)}</button>`).join('')}</span></span>` : '';
        more.hidden = !others.length;
        wordBox.hidden = false;
      } else {
        wordBox.hidden = true;
      }
    }

    // 今日推薦：站長推薦與熱門（辭典詞條已移到每日一詞）
    const list = $('suggestList');
    const container = $('suggestListContainer');
    if (list && container) {
      if (reads.length) {
        list.innerHTML = reads.map(item => {
          const isHot = item.type === 'hot';
          const target = resolveSuggestPath(item.path);
          return `<li class="suggest-item" data-path="${escHtml(item.path || '')}"${item.line ? ` data-line="${Number(item.line) || ''}"` : ''} title="${escHtml(target || item.path || '')}" tabindex="0" role="link">`
            + `<span class="suggest-item-icon" aria-hidden="true">${isHot ? '✨' : '🪷'}</span>`
            + `<span class="suggest-item-name">${escHtml(item.fileName || item.path)}</span>`
            + `<span class="home-rec-meta">${isHot ? homeHotLabel(item.source) : '站長推薦'}</span>`
            + `</li>`;
        }).join('');
        container.style.display = 'block';
      } else {
        list.innerHTML = '';
        container.style.display = 'none';
      }
    }

    const cols = $('homeColumns');
    if (cols) {
      const shown = (words.length ? 1 : 0) + (reads.length ? 1 : 0);
      cols.hidden = shown === 0;
      cols.classList.toggle('single', shown === 1);
    }
  }

  function openHomeTarget(path, line) {
    const target = resolveSuggestPath(path);
    if (target) openFile(target, Number(line) || null);
  }

  // ── 每日經句：換一句、分享早安圖 ──────────────────────────────────
  // 卡片由伺服器畫（/api/share-card.jpg，og:image 也用同一支）；伺服器沒有畫圖引擎時
  // 回 503，這裡改用 share-card.js 在瀏覽器畫。卡片永遠是畫面上正在顯示的那一句。
  // 面板裡 8 個版型只載小預覽（size=preview，幾十 KB 一張），選中的那張先載；
  // 全尺寸（size=portrait）只預先準備「選中的那一張」，傳到 LINE／存圖片／複製圖片都用全尺寸。

  const SHARE_LAYOUT_KEY = 'mdWebview-share-card-layout';
  const SHARE_QR_KEY = 'mdWebview-share-card-qr';   // '1' = 卡片附 QR 碼（預設不附）
  const SHARE_BASE_KEY = 'mdWebview-share-card-base';   // 底色（ShareCard.BASE_IDS，預設 cream）
  const shareRt = {
    open: false, layout: 'A', base: 'cream', mode: 'image', verse: null, date: '', greeting: '早安', greetingMode: 'time', qr: false,
    blobs: new Map(),      // `${layout}|${size}` → Promise<Blob>
    urls: [],              // 要回收的 blob: 網址
    meta: null, serverOk: true
  };

  /**
   * 早安圖動作回報（後台「流量統計」的早安圖區塊與報表信用）。不等回應、失敗不提示。
   * 只送事件種類、經句代號、版型與日期；背景圖由伺服器自己算。事件定義見 lib/share-stats.js。
   */
  function sendShareEvent(ev, extra = {}) {
    const v = extra.verse || shareRt.verse;
    const isQuote = !!(v && v.kind === 'quote');
    const body = {
      ev,
      verse: (!isQuote && v && v.id) || '',
      ...(isQuote ? { quote: v.id } : {}),
      layout: extra.layout || shareRt.layout || '',
      d: shareRt.date || localYmd(),
      ...(extra.stage ? { stage: extra.stage } : {})
    };
    try {
      fetch('/api/share-card/event', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(body),
        keepalive: true
      }).catch(() => {});
    } catch (_) {}
  }

  function localYmd(d = new Date()) {
    return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
  }

  async function shuffleHomeVerse() {
    const btn = $('homeVerseShuffle');
    const cur = state._homeVerseCurrent;
    if (btn) btn.disabled = true;
    try {
      const r = await fetch(`/api/daily-verse/random?not=${encodeURIComponent((cur && cur.id) || '')}`, { cache: 'no-store' });
      const data = r.ok ? await r.json() : null;
      if (!data || !data.verse) { showToast('目前沒有其他經句可以換', 'info'); return; }
      if (data.total <= 1) showToast('經句清單只有這一句', 'info');
      state._homeVerseOverride = data.verse;
      sendShareEvent('shuffle', { verse: data.verse });
      const box = $('homeVerseText');
      if (box) { box.classList.remove('home-verse-swap'); void box.offsetWidth; box.classList.add('home-verse-swap'); }
      renderHomeVerse();
      syncHomeVerseUrl();
    } catch (_) {
      sendShareEvent('error', { verse: cur, stage: 'shuffle' });
      showToast('換一句失敗，請稍後再試', 'error');
    } finally {
      if (btn) btn.disabled = false;
    }
  }

  /**
   * 首頁網址：換過一句（或從分享連結進來）就是 /?verse=<代號>，否則就是 /。
   * 網址列永遠對應畫面上那一句：重新整理不會跳回別句，直接複製網址列分享也是這一句。
   */
  function homeVerseUrl() {
    const v = state._homeVerseOverride;
    return window.location.pathname + (v && v.id ? `?verse=${encodeURIComponent(v.id)}` : '');
  }

  /** 在首頁時把網址列換成 homeVerseUrl()（不新增上一頁紀錄）。 */
  function syncHomeVerseUrl() {
    if (state.currentFile) return;
    const params = new URLSearchParams(window.location.search);
    if (params.get('file') || params.get('search')) return;
    const want = homeVerseUrl();
    if (window.location.pathname + window.location.search !== want) {
      history.replaceState(history.state, '', want + window.location.hash);
    }
  }

  /** 分享連結 /?verse=<id>&l=A：首頁顯示那一句，分享面板預設那個版型；d/g/l 讀完清掉，verse 留著。 */
  async function applyVerseLinkFromUrl() {
    const params = new URLSearchParams(window.location.search);
    const id = params.get('verse');
    if (!id) return;
    const l = params.get('l');
    if (l && window.ShareCard) storage.set(SHARE_LAYOUT_KEY, window.ShareCard.normalizeLayout(l));
    const b = params.get('b');
    if (b && window.ShareCard && window.ShareCard.normalizeBase) storage.set(SHARE_BASE_KEY, window.ShareCard.normalizeBase(b));
    for (const k of ['d', 'g', 'l', 'b']) params.delete(k);
    const qs = params.toString();
    history.replaceState(history.state, '', window.location.pathname + (qs ? `?${qs}` : '') + window.location.hash);
    try {
      const r = await fetch(`/api/daily-verse?id=${encodeURIComponent(id)}`);
      const data = r.ok ? await r.json() : null;
      if (data && data.verse) { state._homeVerseOverride = data.verse; renderHomeVerse(); }
    } catch (_) {}
    // 找不到那一句（後台刪了）就把 ?verse= 拿掉，免得網址列和畫面不一致
    syncHomeVerseUrl();
  }

  function shareCardQuery(layout, size) {
    const v = shareRt.verse;
    const key = v.kind === 'quote' ? 'q' : 'id';
    const qr = shareRt.qr && size !== 'og' ? '&qr=1' : '';
    return `${key}=${encodeURIComponent(v.id)}&layout=${layout}${shareBaseParam('base')}&size=${size}&d=${shareRt.date}&g=${encodeURIComponent(shareRt.greeting)}${qr}`;
  }

  /** 網址上的底色：奶油（預設）不帶，和以前的網址一樣。 */
  function shareBaseParam(key) {
    return shareRt.base && shareRt.base !== 'cream' ? `&${key}=${shareRt.base}` : '';
  }

  /** 連結帶的問候：只有不分時間的（法安／自在／吉祥）才帶；「時間問候」不帶，預覽圖用「吉祥」，
   *  因為收件人可能在別的時區（傳的人是早上，收的人可能是晚上）。 */
  function shareLinkGreeting() {
    return shareRt.greetingMode && shareRt.greetingMode !== 'time' ? `&g=${encodeURIComponent(shareRt.greeting)}` : '';
  }

  function shareLinkUrl() {
    const v = shareRt.verse;
    if (v.kind === 'quote') {
      // 選句：朋友點開直接到那一篇的那一行；quote= 讓預覽圖換成這張早安圖
      return `${window.location.origin}/?file=${encodeURIComponent(v.path)}${v.line ? `&line=${v.line}` : ''}` +
        `&quote=${encodeURIComponent(v.id)}&d=${shareRt.date}${shareLinkGreeting()}&l=${shareRt.layout}${shareBaseParam('b')}`;
    }
    return `${window.location.origin}/?verse=${encodeURIComponent(v.id)}&d=${shareRt.date}${shareLinkGreeting()}&l=${shareRt.layout}${shareBaseParam('b')}`;
  }

  /** QR 產生器（vendor/qrcode，MIT）只有瀏覽器自己畫、又要附 QR 時才載入。 */
  let qrLibLoading = null;
  function loadQrLib() {
    if (window.qrcode) return Promise.resolve(true);
    if (!qrLibLoading) {
      qrLibLoading = new Promise(resolve => {
        const s = document.createElement('script');
        s.src = '/vendor/qrcode/qrcode.js?v=' + encodeURIComponent((window.__APP_CONFIG__ && window.__APP_CONFIG__.appVersion) || 'x');
        s.onload = () => resolve(!!window.qrcode);
        s.onerror = () => { qrLibLoading = null; resolve(false); };
        document.head.appendChild(s);
      });
    }
    return qrLibLoading;
  }

  /** 瀏覽器自己畫（伺服器沒有畫圖引擎時）。 */
  async function renderShareCardLocally(layout, size) {
    const SC = window.ShareCard;
    if (!SC) throw new Error('share-card.js not loaded');
    if (!shareRt.meta) {
      const r = await fetch(`/api/share-card/meta?${shareCardQuery(layout, size)}`);
      if (!r.ok) throw new Error('meta failed');
      shareRt.meta = await r.json();
    }
    const meta = shareRt.meta;
    let img = null;
    if (meta.pic) {
      img = await new Promise(resolve => {
        const im = new Image();
        im.onload = () => resolve(im);
        im.onerror = () => resolve(null);
        im.src = meta.pic;
      });
    }
    if (document.fonts && document.fonts.load) {
      const sample = `${shareRt.greeting}${meta.verse.text}${meta.verse.source || ''}${meta.siteName}星期一二三四五六日〇十月年`;
      await Promise.all([500, 700].map(w => document.fonts.load(`${w} 40px "Noto Serif TC"`, sample).catch(() => {})));
      // 罕見字（例如 𤦲）在 mdRare 的哪一塊，要先載好，canvas 才畫得出來
      await document.fonts.load('40px "mdRare"', sample).catch(() => {});
    }
    const preview = size === 'preview';
    const drawSize = preview ? 'portrait' : size;
    const withQr = shareRt.qr && drawSize === 'portrait' && meta.qrUrl && await loadQrLib();
    const [w, h] = preview && SC.PREVIEW_PIXELS ? SC.PREVIEW_PIXELS : (SC.PIXEL_SIZES || SC.SIZES)[drawSize];
    const canvas = document.createElement('canvas');
    canvas.width = w;
    canvas.height = h;
    SC.draw(canvas.getContext('2d'), {
      layout, base: shareRt.base, size: drawSize, image: img, verse: meta.verse, greeting: shareRt.greeting,
      date: shareRt.date, siteName: meta.siteName || state.siteName, host: meta.host || window.location.host,
      label: meta.label, qr: withQr ? meta.qrUrl : ''
    });
    return new Promise((resolve, reject) => canvas.toBlob(b => (b ? resolve(b) : reject(new Error('toBlob failed'))), 'image/jpeg', preview ? 0.8 : 0.92));
  }

  /** 取得某版型、某尺寸（preview｜portrait｜og）的卡片（Blob），同一次開面板內快取。 */
  function getShareCardBlob(layout, size) {
    const key = `${layout}|${shareRt.base}|${size}|${shareRt.greeting}|${shareRt.qr && size !== 'og' ? 'qr' : ''}`;
    if (shareRt.blobs.has(key)) return shareRt.blobs.get(key);
    const job = (async () => {
      if (shareRt.serverOk) {
        const src = `/api/share-card.jpg?${shareCardQuery(layout, size)}`;
        const r = await fetch(src);
        if (r.ok) {
          const b = await r.blob();
          // 記下這張圖的一般網址：手機「存圖片」大圖用它，不用 blob:（華為瀏覽器、微信等長按存不了 blob:）
          try { b.srcUrl = new URL(src, window.location.href).href; } catch (_) {}
          return b;
        }
        if (r.status !== 503) throw new Error(`HTTP ${r.status}`);
        shareRt.serverOk = false;
      }
      return renderShareCardLocally(layout, size);
    })();
    job.catch(() => shareRt.blobs.delete(key));
    shareRt.blobs.set(key, job);
    return job;
  }

  function shareCardFileName() {
    const site = String(state.siteName || 'mdWebview').replace(/[\\/:*?"<>|\s]+/g, '');
    return `${site}-${shareRt.greeting}圖-${shareRt.date}-${shareRt.layout}${shareRt.base !== 'cream' ? `-${shareRt.base}` : ''}.jpg`;
  }

  // 問候語開關：時間問候（依傳送者本機時間，預設）／法安／自在／吉祥（後三者不分時間，適合跨時區）
  const SHARE_GREETING_KEY = 'mdWebview-share-card-greeting';
  const SHARE_GREETING_MODES = ['time', '法安', '自在', '吉祥'];

  function shareGreetingFor(mode, now = new Date()) {
    return mode === 'time' ? window.ShareCard.greetingForHour(now.getHours()) : mode;
  }

  /** 問候語：一個下拉（時間問候／法安／自在／吉祥），和「附 QR 碼」同一排。 */
  function renderShareGreetings() {
    const wrap = $('shareCardGreetings');
    if (!wrap || !window.ShareCard) return;
    let sel = $('shareCardGreetingSel');
    if (!sel) {
      wrap.textContent = '';
      sel = document.createElement('select');
      sel.id = 'shareCardGreetingSel';
      sel.setAttribute('aria-label', '問候語');
      sel.className = 'share-card-select';
      sel.title = '時間問候：依你現在的時間（早安／午安／晚安）；法安、自在、吉祥不分時間，適合跨時區';
      for (const mode of SHARE_GREETING_MODES) {
        const o = document.createElement('option');
        o.value = mode;
        o.textContent = mode === 'time' ? '時間問候' : mode;
        sel.appendChild(o);
      }
      sel.addEventListener('change', () => selectShareGreeting(sel.value));
      wrap.appendChild(sel);
    }
    sel.value = shareRt.greetingMode;
  }

  function selectShareGreeting(mode) {
    if (!shareRt.open || mode === shareRt.greetingMode) return;
    shareRt.greetingMode = mode;
    storage.set(SHARE_GREETING_KEY, mode);
    shareRt.greeting = shareGreetingFor(mode);
    shareRt.blobs = new Map();
    for (const u of shareRt.urls) URL.revokeObjectURL(u);
    shareRt.urls = [];
    const verse = shareRt.verse;
    $('shareCardTitle').textContent = verse && verse.kind === 'quote' ? `用這段經文做${shareRt.greeting}圖` : `分享${shareRt.greeting}圖`;
    renderShareGreetings();
    renderShareSlides();   // 選中那張的預覽出來後會自己預取全尺寸
  }

  // 底色選擇：一排色票（只影響紙底版型；B/C 滿版圖不變）。記在本機，和版型一樣。
  function renderShareBases() {
    const wrap = $('shareCardBases');
    const SC = window.ShareCard;
    if (!wrap || !SC || !SC.BASE_IDS) return;
    wrap.textContent = '';
    for (const id of SC.BASE_IDS) {
      const t = SC.BASES[id];
      const b = document.createElement('button');
      b.type = 'button';
      const on = id === shareRt.base;
      b.className = 'share-card-base' + (on ? ' is-selected' : '');
      b.dataset.base = id;
      b.setAttribute('role', 'radio');
      b.setAttribute('aria-checked', on ? 'true' : 'false');
      const own = SC.layoutsFor(id).filter(l => !['A', 'B', 'C', 'I', 'J', 'N', 'P', 'Q'].includes(l));
      b.title = `${t.name}底${own.length ? `（專屬版型：${own.map(l => SC.LAYOUT_NAMES[l]).join('、')}）` : id === 'cream' ? '（可用全部版型）' : '（共用版型）'}`;
      b.setAttribute('aria-label', b.title);
      const sw = document.createElement('span');
      sw.className = 'share-card-base-swatch';
      sw.style.background = `linear-gradient(${t.top}, ${t.bottom})`;
      sw.style.color = t.ink;
      sw.textContent = '字';
      sw.setAttribute('aria-hidden', 'true');
      b.append(sw);
      b.addEventListener('click', () => selectShareBase(id));
      wrap.appendChild(b);
    }
  }

  /** 目前底色可用的版型（B 只有奶油；月白／竹青／素紙各多一個專屬版型）。 */
  function shareLayouts() {
    const SC = window.ShareCard;
    return SC.layoutsFor ? SC.layoutsFor(shareRt.base) : SC.LAYOUTS;
  }

  function selectShareBase(id) {
    const base = window.ShareCard.normalizeBase(id);
    storage.set(SHARE_BASE_KEY, base);
    if (!shareRt.open || base === shareRt.base) return;
    shareRt.base = base;
    const before = shareRt.layout;
    let notice = '';
    if (!shareLayouts().includes(shareRt.layout)) {   // 這個底色沒有原本的版型
      shareRt.layout = 'A';
      const SCx = window.ShareCard;
      const owner = SCx.BASE_IDS.find(b => SCx.layoutsFor(b).includes(before));
      notice = `「${SCx.LAYOUT_NAMES[before]}」只有${owner ? SCx.BASE_NAMES[owner] : '別的'}底，已換成「${SCx.LAYOUT_NAMES.A}」`;
    }
    for (const u of shareRt.urls) URL.revokeObjectURL(u);
    shareRt.urls = [];
    renderShareBases();
    if (notice) showToast(notice, 'info', 3200);
    renderShareSlides();   // 選中那張的預覽出來後會自己預取全尺寸
  }

  function renderShareSlides() {
    const SC = window.ShareCard;
    const wrap = $('shareCardSlides');
    if (!wrap || !SC) return;
    const size = 'preview';
    const slideImgs = new Map();
    wrap.textContent = '';
    const layouts = shareLayouts();
    for (const layout of layouts) {
      const fig = document.createElement('button');
      fig.type = 'button';
      fig.className = 'share-card-slide';
      fig.dataset.layout = layout;
      fig.setAttribute('role', 'radio');
      fig.setAttribute('aria-label', `${layout} ${SC.LAYOUT_NAMES[layout]}`);
      const frame = document.createElement('span');
      frame.className = 'share-card-frame is-loading';
      const img = document.createElement('img');
      img.alt = `${SC.LAYOUT_NAMES[layout]}版型預覽`;
      img.decoding = 'async';
      frame.appendChild(img);
      const cap = document.createElement('span');
      cap.className = 'share-card-slide-name';
      cap.textContent = SC.LAYOUT_NAMES[layout];
      fig.append(frame, cap);
      wrap.appendChild(fig);
      slideImgs.set(layout, { img, frame });
    }
    selectShareLayout(shareRt.layout, true);
    // 載入順序：選中的那張 → 它的左右鄰居 → 再外面；同時最多 SHARE_PREVIEW_PARALLEL 張，
    // 免得選中的那張排在瀏覽器的連線佇列後面
    const sel = layouts.indexOf(shareRt.layout);
    const order = layouts.slice().sort((a, b) => Math.abs(layouts.indexOf(a) - sel) - Math.abs(layouts.indexOf(b) - sel));
    const gen = ++sharePreviewGen;
    const loadOne = layout => {
      const { img, frame } = slideImgs.get(layout);
      return getShareCardBlob(layout, size).then(blob => {
        if (!shareRt.open || gen !== sharePreviewGen) return;
        const url = URL.createObjectURL(blob);
        shareRt.urls.push(url);
        img.src = url;
        frame.classList.remove('is-loading');
      }).catch(() => {
        if (gen !== sharePreviewGen) return;
        frame.classList.remove('is-loading');
        frame.classList.add('is-error');
        frame.title = '這張圖畫不出來';
        if (shareRt.open) sendShareEvent('error', { layout, stage: 'preview' });
      });
    };
    sharePreviewQueue = order;
    const worker = async () => {
      while (shareRt.open && gen === sharePreviewGen && sharePreviewQueue.length) {
        await loadOne(sharePreviewQueue.shift());
      }
    };
    // 先等選中那張出來，再開其餘的（和選中那張的全尺寸預取）並行
    const first = sharePreviewQueue.shift();
    loadOne(first).then(() => {
      if (gen !== sharePreviewGen) return;
      prefetchShareBlob();
      for (let i = 0; i < SHARE_PREVIEW_PARALLEL; i++) worker();
    });
  }

  const SHARE_PREVIEW_PARALLEL = 3;
  let sharePreviewGen = 0;
  let sharePreviewQueue = [];

  /** 使用者換到還沒載好的版型：把它的預覽排到佇列最前面。 */
  function bumpSharePreview(layout) {
    const i = sharePreviewQueue.indexOf(layout);
    if (i > 0) { sharePreviewQueue.splice(i, 1); sharePreviewQueue.unshift(layout); }
  }

  function selectShareLayout(layout, scroll) {
    shareRt.layout = layout;
    bumpSharePreview(layout);
    storage.set(SHARE_LAYOUT_KEY, layout);
    const wrap = $('shareCardSlides');
    if (!wrap) return;
    for (const el of wrap.querySelectorAll('.share-card-slide')) {
      const on = el.dataset.layout === layout;
      el.classList.toggle('is-selected', on);
      el.setAttribute('aria-checked', on ? 'true' : 'false');
      if (on && scroll) {
        const left = el.offsetLeft - (wrap.clientWidth - el.offsetWidth) / 2;
        wrap.scrollTo({ left, behavior: 'auto' });
      }
    }
    const L = window.ShareCard ? shareLayouts() : [];
    const i = L.indexOf(layout);
    const prev = $('shareCardPrev'), next = $('shareCardNext');
    if (prev) prev.disabled = i <= 0;
    if (next) next.disabled = i < 0 || i >= L.length - 1;
  }

  /** 選上一個／下一個版型（鍵盤左右鍵、桌機兩側箭頭）。 */
  function stepShareLayout(delta) {
    const L = shareLayouts();
    const i = L.indexOf(shareRt.layout) + delta;
    if (i >= 0 && i < L.length) { selectShareLayout(L[i], true); prefetchShareBlob(); }
  }

  /** 先把要傳的那張準備好：手機分享要在按下的當下就有檔案。 */
  function prefetchShareBlob() {
    getShareCardBlob(shareRt.layout, 'portrait').catch(() => {});
  }

  // ── 選字製作早安圖（登入的讀者；伺服器核對原文後給選句代號） ──────────
  const QUOTE_CARD_MAX = 60;
  let pendingQuoteCard = null;   // 未登入時先記住選取，登入後接著做

  /** 卡片字數（不含空白），與伺服器 lib/share-quotes.js cardLength 相同算法。 */
  function quoteCardLength(text) {
    return Array.from(String(text || '').replace(/\s+/g, '')).length;
  }

  /** sel = { path, line, text }：向伺服器建立選句，成功就打開早安圖面板。 */
  async function makeQuoteCard(sel) {
    if (!sel || !sel.path || !sel.text) return;
    if (!state.account.user) {
      pendingQuoteCard = sel;
      showToast('登入後就能用選取的經文製作早安圖', 'info', 3000);
      openAccountAuth('login', { afterLogin: 'quoteCard' });
      return;
    }
    let r;
    try {
      r = await accountApi('/api/share-card/quote', { method: 'POST', body: sel });
    } catch (_) {
      r = { ok: false, data: {} };
    }
    if (r.ok && r.data && r.data.quote) {
      openShareCard(r.data.quote);
      return;
    }
    const data = (r && r.data) || {};
    if (data.code === 'LOGIN_REQUIRED') {
      pendingQuoteCard = sel;
      openAccountAuth('login', { afterLogin: 'quoteCard' });
      return;
    }
    if (data.code !== 'TOO_LONG' && data.code !== 'NOT_IN_SOURCE' && data.code !== 'TOO_SHORT') {
      sendShareEvent('error', { verse: { id: '' }, stage: 'quote' });
    }
    showToast(data.error || '製作失敗，請稍後再試', 'error', 3500);
  }

  /**
   * 打開早安圖面板。subject 省略 = 首頁正在顯示的每日經句；
   * 選字製作時傳入選句 { kind: 'quote', id, text, source, path, line }。
   */
  function openShareCard(subject) {
    const verse = subject && subject.kind === 'quote' ? subject : state._homeVerseCurrent;
    if (!verse || !verse.id || !window.ShareCard) { showToast('這一句還不能分享，請重新整理後再試', 'error'); return; }
    const now = new Date();
    shareRt.open = true;
    shareRt.verse = verse;
    { const lb = $('shareCardLineLabel'); if (lb) lb.textContent = isPhoneOrTablet() && !canShareFiles() ? '傳到 LINE（兩步）' : '傳到 LINE'; }
    shareRt.date = localYmd(now);
    {
      const saved = storage.get(SHARE_GREETING_KEY, 'time');
      shareRt.greetingMode = SHARE_GREETING_MODES.includes(saved) ? saved : 'time';
      shareRt.greeting = shareGreetingFor(shareRt.greetingMode, now);
    }
    shareRt.layout = window.ShareCard.normalizeLayout(storage.get(SHARE_LAYOUT_KEY, 'A'));
    shareRt.base = window.ShareCard.normalizeBase ? window.ShareCard.normalizeBase(storage.get(SHARE_BASE_KEY, 'cream')) : 'cream';
    if (window.ShareCard.layoutFor) shareRt.layout = window.ShareCard.layoutFor(shareRt.layout, shareRt.base);
    shareRt.qr = storage.get(SHARE_QR_KEY, '1') === '1';   // 預設附 QR 碼
    syncShareQrPill();
    shareRt.blobs = new Map();
    shareRt.meta = null;
    shareRt.serverOk = true;
    $('shareCardTitle').textContent = verse.kind === 'quote' ? `用這段經文做${shareRt.greeting}圖` : `分享${shareRt.greeting}圖`;
    const ov = $('shareCardOverlay');
    ov.style.display = 'flex';
    document.body.classList.add('modal-open');
    $('shareCardCopyImg').hidden = !(window.ClipboardItem && navigator.clipboard && navigator.clipboard.write);
    renderShareGreetings();
    renderShareBases();
    renderShareSlides();   // 選中那張的預覽出來後會自己預取全尺寸
    sendShareEvent('open');
    const card = ov.querySelector('.share-card-card');
    if (card) { card.tabIndex = -1; card.focus({ preventScroll: true }); }
  }

  /** QR 膠囊：亮 = 附 QR 碼、暗 = 不附。 */
  function syncShareQrPill() {
    const pill = $('shareCardQr');
    if (!pill) return;
    pill.classList.toggle('is-on', shareRt.qr);
    pill.setAttribute('aria-checked', shareRt.qr ? 'true' : 'false');
  }

  /** 「附 QR 碼」開關：記在本機，換了就重畫面板上的預覽。 */
  function setShareQr(on) {
    shareRt.qr = !!on;
    syncShareQrPill();
    storage.set(SHARE_QR_KEY, shareRt.qr ? '1' : '0');
    if (!shareRt.open) return;
    for (const u of shareRt.urls) URL.revokeObjectURL(u);
    shareRt.urls = [];
    renderShareSlides();   // 選中那張的預覽出來後會自己預取全尺寸
  }

  function closeShareCard() {
    if (!shareRt.open) return;
    shareRt.open = false;
    $('shareCardOverlay').style.display = 'none';
    document.body.classList.remove('modal-open');
    for (const u of shareRt.urls) URL.revokeObjectURL(u);
    shareRt.urls = [];
    const btn = $('homeVerseShare');
    if (btn) btn.focus({ preventScroll: true });
  }

  function copyShareText(text, okMsg) {
    const ok = () => showToast(okMsg, 'success');
    if (navigator.clipboard && navigator.clipboard.writeText) {
      navigator.clipboard.writeText(text).then(ok).catch(() => { if (fallbackCopy(text)) ok(); else showToast('❌ 複製失敗', 'error'); });
    } else if (fallbackCopy(text)) ok();
    else showToast('❌ 複製失敗', 'error');
  }

  function shareLineText() {
    const SC = window.ShareCard;
    const first = SC.packLines(shareRt.verse.text, 99)[0] || shareRt.verse.text;
    return `${shareRt.greeting}！${first}`;
  }

  /**
   * 這個瀏覽器能不能用系統分享選單「傳檔案」？
   * Firefox Android 有 navigator.share 但不收檔案（canShare({files}) 為 false），
   * 以前就掉到「存檔」那條路，變成下載。用一個小的假檔案先問，不必先畫圖。
   */
  function canShareFiles() {
    try {
      if (!navigator.canShare || typeof File !== 'function') return false;
      return !!navigator.canShare({ files: [new File([new Uint8Array(1)], 'x.jpg', { type: 'image/jpeg' })] });
    } catch (_) { return false; }
  }

  /** LINE 官方的「傳文字」網址：手機上會打開 LINE App 選聊天室；連結的預覽圖就是這張早安圖（og:image）。 */
  function lineMsgUrl(text) {
    return `https://line.me/R/msg/text/?${encodeURIComponent(text)}`;
  }

  /**
   * 手機不能分享檔案（Firefox Android 等）：改傳「問候＋分享連結」。
   * 有 navigator.share 就叫系統分享選單（使用者選 LINE）；沒有就直接開 LINE 的傳訊網址。
   * 不先 await 任何東西，免得 Firefox 認為已經不是使用者點的（失去 user activation）。
   */
  function shareLinkToLine() {
    const url = shareLinkUrl();
    const text = shareLineText();
    if (navigator.share) {
      navigator.share({ text, url }).then(() => sendShareEvent('lineLink')).catch(err => {
        if (err && err.name === 'AbortError') return; // 使用者自己關掉
        window.location.href = lineMsgUrl(`${text}\n${url}`);
        sendShareEvent('lineLink');
      });
      return;
    }
    window.location.href = lineMsgUrl(`${text}\n${url}`);
    sendShareEvent('lineLink');
  }

  /**
   * 手機瀏覽器不能把圖片檔交給 LINE（Firefox Android 的 Web Share 只收文字／連結，canShare({files}) 為 false，
   * 網頁也沒有任何辦法直接推圖片進 LINE）。最好的做法：顯示大圖，教兩步——
   * ① 長按圖片「複製／下載」 ② 按「開啟 LINE」貼上或選取圖片；另附「改傳連結」。
   */
  async function lineManualImage() {
    let blob;
    try { blob = await getShareCardBlob(shareRt.layout, 'portrait'); } catch (_) {
      sendShareEvent('error', { stage: 'line' });
      showToast('圖片畫不出來，請稍後再試', 'error');
      return;
    }
    showSaveImageOverlay(blob, '這個瀏覽器不能直接把圖片傳給 LINE。\n① 長按下方圖片，選「複製圖片」或「下載圖片」\n② 按「開啟 LINE」，到聊天室貼上或選取那張圖', [
      { label: '② 開啟 LINE', primary: true, onClick: () => { window.location.href = 'https://line.me/R/'; } },
      { label: '改傳連結（預覽圖）', onClick: () => shareLinkToLine() }
    ]);
    sendShareEvent('lineManual');
  }

  async function shareToLine() {
    if (isPhoneOrTablet() && !canShareFiles()) { lineManualImage(); return; }
    let blob;
    try { blob = await getShareCardBlob(shareRt.layout, 'portrait'); } catch (_) {
      sendShareEvent('error', { stage: 'line' });
      showToast('圖片畫不出來，請稍後再試', 'error');
      return;
    }
    const file = new File([blob], shareCardFileName(), { type: 'image/jpeg' });
    if (navigator.canShare && navigator.canShare({ files: [file] })) {
      try {
        await navigator.share({ files: [file] });
        sendShareEvent('line');
      } catch (err) {
        if (err && err.name === 'NotAllowedError') showToast('圖片準備好了，請再按一次「傳到 LINE」', 'info', 3200);
        // AbortError = 使用者關掉了分享選單，不用提示
      }
      return;
    }
    if (isPhoneOrTablet()) { lineManualImage(); return; }
    // 電腦版瀏覽器多半不能直接把檔案交給 LINE：先存下來
    downloadBlob(blob, file.name);
    sendShareEvent('lineFile');
    showToast('已存下圖片，可以直接拖進 LINE 電腦版的聊天室', 'success', 4200);
  }

  // 手機：網頁不能直接寫進相簿。「存圖片」顯示大圖，請使用者長按選「加入照片／儲存到相簿」，
  // 跟「傳到 LINE」（系統分享選單）做出區別。電腦版維持下載檔案。
  function isPhoneOrTablet() {
    // 純血鴻蒙（HarmonyOS NEXT）的華為瀏覽器 UA 沒有 Android，只有 OpenHarmony／ArkWeb
    return /Android|iPhone|iPad|iPod|OpenHarmony|HarmonyOS|ArkWeb/i.test(navigator.userAgent || '') ||
      (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
  }

  function blobToDataUrl(blob) {
    return new Promise((resolve, reject) => {
      const fr = new FileReader();
      fr.onload = () => resolve(fr.result);
      fr.onerror = () => reject(fr.error || new Error('read'));
      fr.readAsDataURL(blob);
    });
  }

  /**
   * 手機上把圖片直接下載成檔案（「存圖片」大圖的備援按鈕）。
   * 伺服器畫的圖用一般網址加 dl=1（伺服器回 Content-Disposition: attachment），
   * 交給瀏覽器自己的下載管理員；華為瀏覽器等不收 blob: 下載的也能存。
   */
  function downloadShareImage(blob) {
    const name = shareCardFileName();
    if (blob && blob.srcUrl) {
      const a = document.createElement('a');
      a.href = `${blob.srcUrl}&dl=1`;
      a.download = name;
      a.rel = 'noopener';
      document.body.appendChild(a);
      a.click();
      a.remove();
      return;
    }
    downloadBlob(blob, name);
  }

  /**
   * 顯示全尺寸大圖讓使用者長按存下。圖片網址的選擇（重要）：
   * 華為瀏覽器、微信、QQ／UC 等的長按「保存圖片」會交給系統下載器重新抓網址，
   * blob: 網址抓不到，就出現「保存圖片到手機失敗」。所以伺服器畫的圖用一般 https 網址
   * （剛抓過，瀏覽器有快取，顯示不會變慢）；瀏覽器自己畫的才用 data: 網址，最後才退回 blob:。
   */
  function showSaveImageOverlay(blob, tip, actions) {
    const old = document.getElementById('shareSaveOverlay');
    if (old) old.remove();
    let objUrl = '';
    const ov = document.createElement('div');
    ov.id = 'shareSaveOverlay';
    ov.className = 'share-save-overlay';
    ov.innerHTML = '<p class="share-save-tip">長按下方圖片，選「加入照片」（iPhone）或「下載圖片／儲存到相簿」（Android）。長按存不下來時，請按「直接下載」</p><img alt="早安圖"><button type="button" class="share-save-close">完成</button>';
    if (tip) ov.querySelector('.share-save-tip').textContent = tip;
    const img = ov.querySelector('img');
    const useObjUrl = () => { if (!objUrl) objUrl = URL.createObjectURL(blob); img.src = objUrl; };
    if (blob && blob.srcUrl) {
      img.onerror = () => { img.onerror = null; useObjUrl(); };   // 網址突然抓不到（離線）：至少還看得到
      img.src = blob.srcUrl;
    } else {
      blobToDataUrl(blob).then(d => { img.src = d; }).catch(useObjUrl);
    }
    const close = () => { ov.remove(); if (objUrl) URL.revokeObjectURL(objUrl); };
    const doneBtn = ov.querySelector('.share-save-close');
    for (const a of actions || []) {
      const b = document.createElement('button');
      b.type = 'button';
      b.className = 'share-save-act' + (a.primary ? ' is-primary' : '');
      b.textContent = a.label;
      b.addEventListener('click', e => { e.stopPropagation(); a.onClick(); });
      ov.insertBefore(b, doneBtn);
    }
    doneBtn.addEventListener('click', close);
    ov.addEventListener('click', e => { if (e.target === ov) close(); });
    document.body.appendChild(ov);
  }

  async function saveShareImage() {
    try {
      const blob = await getShareCardBlob(shareRt.layout, 'portrait');
      if (isPhoneOrTablet()) {
        showSaveImageOverlay(blob, '', [{ label: '直接下載', onClick: () => downloadShareImage(blob) }]);
        sendShareEvent('save');
        return;
      }
      downloadBlob(blob, shareCardFileName());
      sendShareEvent('save');
    } catch (_) {
      sendShareEvent('error', { stage: 'save' });
      showToast('圖片畫不出來，請稍後再試', 'error');
    }
  }

  /** 這個瀏覽器能不能把 PNG 放進剪貼簿？Firefox（尤其 Android）常常不行。 */
  function canCopyImage() {
    if (!navigator.clipboard || !navigator.clipboard.write || typeof ClipboardItem !== 'function') return false;
    if (typeof ClipboardItem.supports === 'function') {
      try { return ClipboardItem.supports('image/png'); } catch (_) { return false; }
    }
    return true;
  }

  function shareCardPng() {
    // 剪貼簿只收 PNG：把 JPEG 轉一次
    return getShareCardBlob(shareRt.layout, 'portrait').then(blob => new Promise((resolve, reject) => {
      const url = URL.createObjectURL(blob);
      const im = new Image();
      im.onload = () => {
        const c = document.createElement('canvas');
        c.width = im.naturalWidth;
        c.height = im.naturalHeight;
        c.getContext('2d').drawImage(im, 0, 0);
        URL.revokeObjectURL(url);
        c.toBlob(b => (b ? resolve(b) : reject(new Error('png'))), 'image/png');
      };
      im.onerror = () => { URL.revokeObjectURL(url); reject(new Error('img')); };
      im.src = url;
    }));
  }

  /** 不能直接複製時：顯示大圖，請使用者長按自己複製或存下來（Firefox 手機的長按選單有「複製圖片」）。 */
  async function copyImageByHand() {
    try {
      const blob = await getShareCardBlob(shareRt.layout, 'portrait');
      if (isPhoneOrTablet()) {
        showSaveImageOverlay(blob, '這個瀏覽器不能直接複製圖片。請長按下方圖片，選「複製圖片」；或選「下載圖片」再到 LINE 傳送');
        sendShareEvent('copyImage');
        return;
      }
      downloadBlob(blob, shareCardFileName());
      sendShareEvent('save');
      showToast('這個瀏覽器不能複製圖片，已改成存檔，可以拖進 LINE', 'info', 4200);
    } catch (_) {
      sendShareEvent('error', { stage: 'copyImage' });
      showToast('圖片畫不出來，請稍後再試', 'error');
    }
  }

  async function copyShareImage() {
    if (!canCopyImage()) { copyImageByHand(); return; }
    // 用 Promise 交給 ClipboardItem，Safari 才不會說沒有使用者手勢
    const png = shareCardPng();
    try {
      try {
        await navigator.clipboard.write([new ClipboardItem({ 'image/png': png })]);
      } catch (err) {
        // 有些瀏覽器（舊版 Firefox）的 ClipboardItem 不收 Promise：等圖好了再試一次
        await navigator.clipboard.write([new ClipboardItem({ 'image/png': await png })]);
      }
      sendShareEvent('copyImage');
      showToast('已複製圖片，可以貼到 LINE', 'success');
    } catch (_) {
      copyImageByHand();
    }
  }

  function setupShareCard() {
    const shuffle = $('homeVerseShuffle');
    if (shuffle) shuffle.addEventListener('click', shuffleHomeVerse);
    const share = $('homeVerseShare');
    if (share) share.addEventListener('click', () => openShareCard());
    const ov = $('shareCardOverlay');
    if (!ov) return;
    $('shareCardCloseBtn').addEventListener('click', closeShareCard);
    const qrBox = $('shareCardQr');
    if (qrBox) qrBox.addEventListener('click', () => setShareQr(!shareRt.qr));
    ov.addEventListener('click', e => { if (e.target === ov) closeShareCard(); });
    document.addEventListener('keydown', e => {
      if (!shareRt.open) return;
      if (e.key === 'Escape') { e.preventDefault(); closeShareCard(); }
      else if ((e.key === 'ArrowRight' || e.key === 'ArrowLeft') && !e.target.closest('input, textarea, select')) {
        stepShareLayout(e.key === 'ArrowRight' ? 1 : -1);
      }
    });
    const slides = $('shareCardSlides');
    $('shareCardPrev').addEventListener('click', () => stepShareLayout(-1));
    $('shareCardNext').addEventListener('click', () => stepShareLayout(1));
    // 桌機滑鼠滾輪：往下滾＝下一個版型，往上＝上一個（累積到一格才換，避免一滾跳好幾張）
    let wheelAcc = 0, wheelLast = 0, wheelStep = 0;
    slides.addEventListener('wheel', e => {
      if (Math.abs(e.deltaY) <= Math.abs(e.deltaX)) return;
      e.preventDefault();
      const now = Date.now();
      if (now - wheelLast > 300) wheelAcc = 0;
      wheelLast = now;
      wheelAcc += e.deltaMode === 1 ? e.deltaY * 30 : e.deltaY;
      if (Math.abs(wheelAcc) >= 60 && now - wheelStep > 220) {
        stepShareLayout(wheelAcc > 0 ? 1 : -1);
        wheelAcc = 0;
        wheelStep = now;
      }
    }, { passive: false });
    slides.addEventListener('click', e => {
      if (Date.now() - slideLongPressAt < 700) return;   // 長按開了存圖畫面，放開時的 click 不要再處理
      const sl = e.target.closest('.share-card-slide');
      if (sl) { selectShareLayout(sl.dataset.layout, true); prefetchShareBlob(); }
    });
    // 手機長按預覽圖：預覽只有 540×675 的小圖，系統選單「加入照片／下載圖片」會存到低畫質。
    // 改成打開「存圖片」的全尺寸大圖（1620×2025），讓使用者在那裡長按存下高畫質。
    // iOS 的長按選單由 CSS -webkit-touch-callout: none 關掉；Android 擋 contextmenu。
    let slideLongPressAt = 0, slidePress = null;
    const openFullFromSlide = sl => {
      slideLongPressAt = Date.now();
      if (sl.dataset.layout !== shareRt.layout) selectShareLayout(sl.dataset.layout, true);
      saveShareImage();
    };
    const cancelSlidePress = () => { if (slidePress) { clearTimeout(slidePress.timer); slidePress = null; } };
    slides.addEventListener('touchstart', e => {
      cancelSlidePress();
      const sl = e.target.closest('.share-card-slide');
      if (!sl || e.touches.length !== 1) return;
      const t = e.touches[0];
      slidePress = { x: t.clientX, y: t.clientY, timer: setTimeout(() => { slidePress = null; openFullFromSlide(sl); }, 550) };
    }, { passive: true });
    slides.addEventListener('touchmove', e => {
      if (!slidePress) return;
      const t = e.touches[0];
      if (Math.abs(t.clientX - slidePress.x) > 10 || Math.abs(t.clientY - slidePress.y) > 10) cancelSlidePress();
    }, { passive: true });
    slides.addEventListener('touchend', cancelSlidePress, { passive: true });
    slides.addEventListener('touchcancel', cancelSlidePress, { passive: true });
    slides.addEventListener('scroll', cancelSlidePress, { passive: true });
    slides.addEventListener('contextmenu', e => {
      const sl = e.target.closest('.share-card-slide');
      if (!sl || !isPhoneOrTablet()) return;   // 桌機右鍵維持瀏覽器原本的選單；桌機請用「存圖片」按鈕
      e.preventDefault();
      if (Date.now() - slideLongPressAt < 700) return;   // 觸控長按已經打開了
      cancelSlidePress();
      openFullFromSlide(sl);
    });
    // 手機左右滑：停在哪張就選哪張
    let scrollTimer = null;
    slides.addEventListener('scroll', () => {
      // 只有手機（一次一張）才「停在哪張選哪張」；桌機三張並排，捲到最右時中間那張不是選的那張
      if (!window.matchMedia('(max-width: 768px)').matches) return;
      clearTimeout(scrollTimer);
      scrollTimer = setTimeout(() => {
        const mid = slides.scrollLeft + slides.clientWidth / 2;
        let best = null, bestD = Infinity;
        for (const el of slides.querySelectorAll('.share-card-slide')) {
          const d = Math.abs(el.offsetLeft + el.offsetWidth / 2 - mid);
          if (d < bestD) { bestD = d; best = el; }
        }
        if (best && best.dataset.layout !== shareRt.layout) { selectShareLayout(best.dataset.layout, false); prefetchShareBlob(); }
      }, 90);
    }, { passive: true });
    $('shareCardLine').addEventListener('click', shareToLine);
    $('shareCardSave').addEventListener('click', saveShareImage);
    $('shareCardCopyImg').addEventListener('click', copyShareImage);
    $('shareCardCopyLink').addEventListener('click', () => {
      copyShareText(`${shareLineText()}\n${shareLinkUrl()}`, '已複製連結');
      sendShareEvent('copyLink');
    });
    applyVerseLinkFromUrl();
  }

  function setupHome() {
    setupShareCard();
    const verseBtn = $('homeVerseOpen');
    if (verseBtn) verseBtn.addEventListener('click', () => {
      if (verseBtn.dataset.path) openHomeTarget(verseBtn.dataset.path, null);
      else if (verseBtn.dataset.query) activateSearchPanel(verseBtn.dataset.query);
    });

    const shelf = $('homeShelf');
    if (shelf) {
      // 指到（或 Tab 到）哪本書，右側就說明哪本；離開書架回到最近讀的那本
      const preview = (e) => {
        const sp = e.target.closest('.home-spine');
        if (sp) renderHomeShelfInfo(Number(sp.dataset.idx) || 0);
      };
      shelf.addEventListener('mouseover', preview);
      shelf.addEventListener('focusin', preview);
      shelf.addEventListener('mouseleave', () => renderHomeShelfInfo(0));
    }
    if (shelf) shelf.addEventListener('click', (e) => {
      const b = e.target.closest('[data-file]');
      if (!b) return;
      const file = b.dataset.file;
      if (b.dataset.continue) {
        // 上次閱讀位置存的就是這一篇時，用它還原（含捲動位置），比行號更準
        const saved = storage.getJson(STORAGE_KEYS.LAST_READ_PROGRESS);
        if (saved && saved.filePath === file) { restoreReadProgress(true, saved); return; }
      }
      openFile(file, Number(b.dataset.line) || undefined);
    });

    const form = $('homeSearch');
    const input = $('homeSearchInput');
    const results = $('homeSearchResults');
    if (form && input && results) {
      input.addEventListener('input', renderHomeSearchResults);
      input.addEventListener('focus', () => { if (input.value.trim()) renderHomeSearchResults(); });
      input.addEventListener('keydown', (e) => {
        const n = results.children.length;
        const cur = Number(results.dataset.active || -1);
        if (e.key === 'ArrowDown' && n) { e.preventDefault(); setHomeSearchActive((cur + 1) % n); }
        else if (e.key === 'ArrowUp' && n) { e.preventDefault(); setHomeSearchActive(cur <= 0 ? n - 1 : cur - 1); }
        else if (e.key === 'Escape') { closeHomeSearchResults(); input.blur(); }
      });
      form.addEventListener('submit', (e) => {
        e.preventDefault();
        const q = input.value.trim();
        if (!q) return;
        const cur = Number(results.dataset.active || -1);
        const li = !results.hidden && cur >= 0 ? results.children[cur] : null;
        if (li) chooseHomeSearchOption(li);
        else { closeHomeSearchResults(); input.value = ''; input.blur(); activateSearchPanel(q); }
      });
      // mousedown（而非 click）才不會被 input 的 blur 搶先關掉清單
      results.addEventListener('mousedown', (e) => {
        const li = e.target.closest('.home-search-opt');
        if (!li) return;
        e.preventDefault();
        chooseHomeSearchOption(li);
      });
      input.addEventListener('blur', () => setTimeout(closeHomeSearchResults, 120));
      // 首頁上按「/」直接到搜尋框
      document.addEventListener('keydown', (e) => {
        if (e.key !== '/' || e.ctrlKey || e.metaKey || e.altKey || state.currentFile) return;
        const t = e.target;
        if (t && (t.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(t.tagName))) return;
        const welcome = $('welcomeScreen');
        if (!welcome || welcome.offsetParent === null) return;
        e.preventDefault();
        input.focus();
      });
    }
    const cue = $('homeScrollCue');
    if (cue) cue.addEventListener('click', () => {
      const t = homeBelowTarget();
      if (t) t.scrollIntoView({ block: 'start', behavior: smoothBehavior() });
    });
    const randomBtn = $('homeRandom');
    if (randomBtn) randomBtn.addEventListener('click', openRandomScripture);
    const browseBtn = $('homeBrowse');
    if (browseBtn) browseBtn.addEventListener('click', openHomeBrowse);

    const noticeMore = $('homeNoticeMore');
    if (noticeMore) noticeMore.addEventListener('click', () => {
      const box = $('homeNotice');
      const open = box.classList.toggle('expanded');
      noticeMore.textContent = noticeMoreLabel(Number(box.dataset.count) || 0, open);
      noticeMore.setAttribute('aria-expanded', open ? 'true' : 'false');
    });
    const noticeClose = $('homeNoticeClose');
    if (noticeClose) noticeClose.addEventListener('click', () => {
      const ann = homeAnnouncement();
      storage.setJson(HOME_NOTICE_KEY, { announcement: ann.message, announcementUpdatedAt: ann.updatedAt });
      renderHomeNotice();
    });
    const noticeReopen = $('homeNoticeReopen');
    if (noticeReopen) noticeReopen.addEventListener('click', () => {
      storage.remove(HOME_NOTICE_KEY);
      renderHomeNotice();
    });
    const noticeText = $('homeNoticeText');
    if (noticeText) noticeText.addEventListener('click', (e) => {
      const b = e.target.closest('[data-article]');
      if (b) openAnnouncementArticle(b.dataset.article);
    });
    setupAnnouncementArticle();

    const wordBox = $('homeWord');
    if (wordBox) wordBox.addEventListener('click', (e) => {
      const b = e.target.closest('[data-path]');
      if (b && b.dataset.path) openHomeTarget(b.dataset.path, b.dataset.line);
    });

    const list = $('suggestList');
    if (list) {
      const go = (li) => li && openHomeTarget(li.getAttribute('data-path'), li.getAttribute('data-line'));
      list.addEventListener('click', (e) => go(e.target.closest('.suggest-item')));
      list.addEventListener('keydown', (e) => {
        if (e.key !== 'Enter' && e.key !== ' ') return;
        const li = e.target.closest('.suggest-item');
        if (!li) return;
        e.preventDefault();
        go(li);
      });
    }

    // 首頁開著過了午夜或換了時段，回到分頁時更新問候語與今日經文
    document.addEventListener('visibilitychange', () => {
      if (document.visibilityState === 'visible' && !state.currentFile) {
        renderHomeGreeting();
        renderHomeVerse();
      }
    });
  }

  // ═══════════════════════════════════════════════════════════
  // §5 TREE VIEW (File Browser)
  // ═══════════════════════════════════════════════════════════

  async function loadTree() {
    const container = $('fileTree');
    try {
      const res = await fetch('/api/tree');
      if (!res.ok) throw await httpError(res, '目錄讀取失敗');
      state.treeData = await res.json();
      buildWikilinkIndex(state.treeData);
      buildFileSizeMap(state.treeData);
      populateSearchFolderSelect(state.treeData);
      renderFileTree();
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

  function renderTreeNodes(nodes, container, level, expandAll = false) {
    if (!Array.isArray(nodes) || !container) return;
    const frag = document.createDocumentFragment();
    nodes.forEach((node) => {
      const item = document.createElement('div');
      item.className = 'tree-item';

      if (node.type === 'directory') {
        const expClass = expandAll ? ' expanded' : '';
        const iconChar = expandAll ? '📂' : '📁';
        item.innerHTML = `
          <div class="tree-item-row tree-folder" style="padding-left:${8 + level * 16}px" data-path="${escHtml(node.path)}">
            <span class="tree-chevron${expClass}">›</span>
            <span class="tree-icon">${iconChar}</span>
            <span class="tree-name">${escHtml(node.name)}</span>
            <button type="button" class="tree-overview-btn" tabindex="-1" data-count="${countFiles(node)}" title="總覽" aria-label="打開「${escHtml(node.name)}」資料夾總覽"><svg class="tree-overview-icon" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true" focusable="false"><path d="M1.75 4.25a1 1 0 0 1 1-1h3.1l1.4 1.5h6a1 1 0 0 1 1 1v6.75a1 1 0 0 1-1 1H2.75a1 1 0 0 1-1-1z"/><path d="M5 8h6M5 10.75h4"/></svg></button>
          </div>
          <div class="tree-children${expClass}"></div>
        `;
        const childrenEl = item.querySelector('.tree-children');
        if (Array.isArray(node.children)) {
          renderTreeNodes(node.children, childrenEl, level + 1, expandAll);
        }

        const row = item.querySelector('.tree-item-row');
        // 總覽鈕（SVG 資料夾＋清單圖示）：打開資料夾總覽（不展開／收合這一列）
        row.querySelector('.tree-overview-btn').addEventListener('click', (e) => {
          e.stopPropagation();
          openFolderView(node.path);
        });
        row.addEventListener('click', () => {
          const chevron = row.querySelector('.tree-chevron');
          chevron.classList.toggle('expanded');
          childrenEl.classList.toggle('expanded');
          row.querySelector('.tree-icon').textContent = childrenEl.classList.contains('expanded') ? '📂' : '📁';
        });
      } else {
        item.innerHTML = `
          <div class="tree-item-row tree-file" style="padding-left:${8 + level * 16 + 16}px" data-path="${escHtml(node.path)}">
            <span class="tree-icon">📄</span>
            <span class="tree-name">${escHtml(node.name)}</span>
          </div>
        `;
        const row = item.querySelector('.tree-item-row');
        row.addEventListener('click', () => openFile(node.path));
      }

      frag.appendChild(item);
    });
    container.appendChild(frag);
  }

  function renderFileTree() {
    const container = $('fileTree');
    if (!container || !Array.isArray(state.treeData)) return;
    // 目錄樹逐列進場動畫只在第一次顯示時播：之後重畫（展開資料夾、篩選、開關選單或
    // 抽屜時切換面板）不再每列重新滑入，免得整棵樹看起來在抖（style.css .tree-settled）
    if (container.dataset.rendered) container.classList.add('tree-settled');
    else {
      container.dataset.rendered = '1';
      setTimeout(() => container.classList.add('tree-settled'), 400);
    }
    const sorted = sortTreeNodes(state.treeData, state.fileSort);
    const terms = parseSidebarFilterTerms(state.fileTreeFilter);
    const isFiltering = terms.length > 0;
    const visibleNodes = isFiltering ? filterTreeNodes(sorted, terms) : sorted;
    state._lastFileTreeFilterMatches = isFiltering
      ? visibleNodes.reduce((sum, n) => sum + countFiles(n), 0)
      : 0;

    container.innerHTML = '';
    if (visibleNodes.length === 0) {
      if (isFiltering) {
        container.innerHTML = `<div class="panel-placeholder"><span class="placeholder-icon">📂</span><span>沒有符合「${escHtml(state.fileTreeFilter.trim())}」的檔案</span></div>`;
      } else {
        container.innerHTML = `<div class="panel-placeholder"><span class="placeholder-icon">📂</span><span>目錄內尚無經文檔案</span></div>`;
      }
      updateCollapseBtnUI($('fileCollapseAllBtn'), false);
      return;
    }

    renderTreeNodes(visibleNodes, container, 0, isFiltering);
    updateCollapseBtnUI($('fileCollapseAllBtn'), isFiltering);

    if (state.currentFile && !String(state.currentFile).startsWith('dict:')) {
      const target = container.querySelector(`.tree-file[data-path="${CSS.escape(state.currentFile)}"]`);
      if (target) {
        target.classList.add('active');
        if (!isFiltering) expandTreeAncestors(target);
      }
    }
  }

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

  function collapseAllFolders() {
    const btn = $('fileCollapseAllBtn');
    const allFolders = $$('.tree-children', $('fileTree'));
    const anyExpanded = Array.from(allFolders).some(el => el.classList.contains('expanded'));

    if (anyExpanded) {
      // Collapse all
      allFolders.forEach(el => {
        el.classList.remove('expanded');
        const row = el.previousElementSibling;
        if (row) {
          const chevron = row.querySelector('.tree-chevron');
          if (chevron) chevron.classList.remove('expanded');
          const icon = row.querySelector('.tree-icon');
          if (icon) icon.textContent = '📁';
        }
      });
      updateCollapseBtnUI(btn, false);
    } else {
      // Expand all
      allFolders.forEach(el => {
        el.classList.add('expanded');
        const row = el.previousElementSibling;
        if (row) {
          const chevron = row.querySelector('.tree-chevron');
          if (chevron) chevron.classList.add('expanded');
          const icon = row.querySelector('.tree-icon');
          if (icon) icon.textContent = '📂';
        }
      });
      updateCollapseBtnUI(btn, true);
    }
  }

  // 手機上開著經文時，標題膠囊可點（打開本頁大綱）：給它按鈕角色與名稱。
  function syncActivePillRole(indicator, hasFile) {
    const on = hasFile && isNarrowView();
    if (on) {
      indicator.setAttribute('role', 'button');
      indicator.tabIndex = 0;
      indicator.setAttribute('aria-label', `本頁大綱：${indicator.textContent.trim()}`);
    } else {
      indicator.removeAttribute('role');
      indicator.removeAttribute('tabindex');
      indicator.removeAttribute('aria-label');
    }
    indicator.classList.toggle('is-toc-trigger', on);
  }

  function updateActiveFileUI(filePath, meta) {
    const indicator = $('headerActiveFile');
    if (!indicator) return;

    if (!filePath) {
      indicator.innerHTML = `<span class="active-file-icon">🏠</span><span class="active-file-title">首頁</span>`;
      indicator.title = `首頁 (${escHtml(state.siteName || 'mdWebview')})`;
    } else {
      // Dictionary files are namespaced `dict:…`; strip the prefix for display.
      const isDict = filePath.startsWith('dict:');
      const displayPath = isDict ? filePath.slice(5) : filePath;
      const parts = displayPath.split('/');
      const fileName = parts.pop().replace(/\.md$/, '');
      const folderName = parts.length > 0 ? parts[parts.length - 1] : '';
      const displayTitle = (meta && meta.title) ? meta.title : fileName;

      let html = `<span class="active-file-icon">${isDict ? '📖' : '📄'}</span><span class="active-file-title">${escHtml(displayTitle)}</span>`;
      if (folderName) {
        html += `<span class="active-file-folder">[${escHtml(folderName)}]</span>`;
      }

      indicator.innerHTML = html;
      indicator.title = `當前${isDict ? '辭典' : '經論'}: ${displayPath}`;
    }
    syncActivePillRole(indicator, !!filePath);
    // 回到首頁（沒有開著經文）時，「只搜本頁」自動關掉，範圍回到原本的。
    const sel = $('searchFolderSelect');
    if (!filePath && sel && sel.value === '__CURRENT_FILE__') {
      sel.value = state.searchScopeBeforeThisPage || '';
      state.searchScopeBeforeThisPage = '';
    }
    syncSearchThisPageBtn(!!filePath);
  }

  /** 「只搜本頁」藥丸：只在開著經文時顯示；範圍是本頁時呈按下狀態，搜尋框提示也跟著改。 */
  function syncSearchThisPageBtn(hasFile = !!state.currentFile) {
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
      const name = state.currentFile ? String(state.currentFile).split('/').pop().replace(/\.md$/i, '') : '';
      opt.textContent = name ? `📄 本頁：${name}` : '📄 只搜本頁';
    }
  }

  /** 展開某個樹節點列的所有上層資料夾，讓它在檔案樹中可見。 */
  function expandTreeAncestors(rowEl) {
    let parent = rowEl.closest('.tree-children');
    while (parent) {
      parent.classList.add('expanded');
      const row = parent.previousElementSibling;
      if (row) {
        const chevron = row.querySelector('.tree-chevron');
        if (chevron) chevron.classList.add('expanded');
        const icon = row.querySelector('.tree-icon');
        if (icon) icon.textContent = '📂';
      }
      const grandparent = parent.parentElement;
      parent = grandparent ? grandparent.closest('.tree-children') : null;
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

    let row = document.querySelector(`.tree-item-row[data-path="${CSS.escape(treePath)}"]`);
    if (!row && state.fileTreeFilter) {
      applyFileTreeFilter('');
      row = document.querySelector(`.tree-item-row[data-path="${CSS.escape(treePath)}"]`);
    }
    if (!row) return;
    expandTreeAncestors(row);
    if (row.classList.contains('tree-folder')) {
      const childrenEl = row.nextElementSibling;
      if (childrenEl && childrenEl.classList.contains('tree-children')) {
        childrenEl.classList.add('expanded');
        const chevron = row.querySelector('.tree-chevron');
        if (chevron) chevron.classList.add('expanded');
        const icon = row.querySelector('.tree-icon');
        if (icon) icon.textContent = '📂';
      }
    }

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

    const target = document.querySelector(`.tree-file[data-path="${CSS.escape(path)}"]`);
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
    if (highlightQuery) {
      hlRes = highlightLineKeyword(target, highlightQuery, mode);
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
    if (centerJump && hlRes && hlRes.matched && hlRes.hitBlock) scrollTarget = hlRes.hitBlock;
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
      nodes.push({ kind: 'entry', entryIndex: i, h: e.h || '', level: e.level || 1, ls: e.ls || 1 });
    }
    while (gi < groups.length) pushGroup(groups[gi++]);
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

    addRecentFile(filePath);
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
    beginContentLoading();

    // Close page search and reset heading O(1) map for new file
    closePageSearch();
    headingTextMap.clear();

    highlightActiveFile(filePath);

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
    updateActiveFileUI(filePath, fm);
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

    let html = `<div class="file-path-row">`;
    html += `<div class="file-path">${crumbHtml}</div>`;
    // 連結／加書籤：同一套線條圖示（與標題列一致），狀態只靠 class 切換圖示，不重畫按鈕
    const ico = (cls, d) => `<svg class="${cls}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true" focusable="false">${d}</svg>`;
    html += `<button type="button" class="copy-link-btn" id="copyLinkBtn" title="複製連結">`;
    html += ico('hdr-btn-icon icon-link', '<path d="M10 13a5 5 0 0 0 7.54.54l3-3a5 5 0 0 0-7.07-7.07l-1.72 1.71"/><path d="M14 11a5 5 0 0 0-7.54-.54l-3 3a5 5 0 0 0 7.07 7.07l1.71-1.71"/>');
    html += ico('hdr-btn-icon icon-check', '<path d="M20 6 9 17l-5-5"/>');
    html += `<span class="copy-link-label" id="copyLinkLabel" aria-live="polite">連結</span></button>`;
    html += `<button type="button" class="bookmark-btn" id="bookmarkBtn" title="加入/取消書籤" aria-pressed="false">`;
    html += ico('hdr-btn-icon bookmark-icon', '<path d="M19 21l-7-5-7 5V5a2 2 0 0 1 2-2h10a2 2 0 0 1 2 2z"/>');
    html += `<span class="bookmark-label" id="bookmarkLabel">加書籤</span></button>`;
    html += `</div>`;

    if (fm.title) {
      html += `<div class="file-title">${escHtml(fm.title)}</div>`;
    }
    if (fm.date || fm.query_range) {
      const meta = [];
      if (fm.date) meta.push(fm.date);
      if (fm.query_range) meta.push(fm.query_range);
      html += `<div class="file-meta">${escHtml(meta.join(' · '))}</div>`;
    }
    header.innerHTML = html;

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
    // 1. Strip Obsidian comments: %% comment %% (single line & multi-line)
    if (text.includes('%%')) {
      text = text.replace(/%%[\s\S]*?%%/g, '');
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

  function postProcessMarkdownDOM(container) {
    if (!container) return;
    markManualDocNav(container);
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
    const validItems = [];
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

    // 大綱心智圖（kepan-mindmap.js）用：本篇標題與所在行號
    state._outlineItems = validItems.map(({ h, text, level }) => {
      const a = h.querySelector('.line-anchor');
      return { level, text, line: a ? parseInt(a.dataset.line || '0', 10) || 0 : 0 };
    });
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
    return { file, title: outlineTitle(), items: outlineItems() };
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

    if (data.results.length === 0) {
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
    const parts = [`<div class="search-status"><span class="search-status-t">${inThisPage ? '本頁' : ''}找到 ${data.total}${hasMore ? '+' : ''} 個結果${capTxt}</span></div>`];
    if (!inThisPage) parts.push(`<button type="button" class="search-open-page" data-srp-open>${SRP_ICON.expand}<span>在主畫面看全部結果</span></button>`);
    parts.push(myNotesSearchHtml(data.query || ($('globalSearchInput') ? $('globalSearchInput').value : '')));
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
  // §8b 全文搜尋結果頁（主閱讀區；2026-12-06 使用者選 A「經卷式」）
  //
  // 側欄搜尋框按 Enter／搜尋鈕、網址 ?search=、右鍵「搜尋」都打開這一頁；側欄「只搜本頁」仍只列在側欄。
  // 版面：搜尋框＋筆數 → 資料夾篩選（附處數）→ 依經分組，每部先列 3 處（手機 2 處），
  // 「顯示這部其餘 N 處」就地展開；一次畫 20 部，捲到底自動再載入。
  // 結果頁開著時，側欄搜尋分頁改成「結果目錄」（每部經＋處數），點了主畫面捲到那一部。
  // 點一處打開經文，頁頂出現「第 N／M 處 ↑ ↓ 回結果」細條（#srpNav）；
  // 返回鍵或「回結果」回到結果頁，不重新搜尋，捲動位置與展開狀態都保留。
  // 鍵盤：↑↓ 或 j k 換一處、Enter 打開、n p 下／上一部、Esc 回剛才讀的經文。
  //
  // 2026-12-07 控制項重新安排（使用者在審計報告選定）：搜尋框（保留搜尋鈕）→ 資料夾藥丸 →
  // 黏在頂端的工具列（處數・範圍・寬鬆｜精確・排序・完整｜精簡・全部收合；窄版收成「篩選・排序」底部面板）；
  // 每部經的標題列黏在工具列下面、可收合、「打開本經」開到這部的第一處；每處上方顯示品名／卷（伺服器給 sec），沒有才顯示行數；
  // 結果頁開著時側欄只當結果目錄（依資料夾分組），重複的搜尋框、範圍、排序都收起來。
  // ═══════════════════════════════════════════════════════════
  const SRP_GROUP_BATCH = 20;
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
  const SRP_DENSITY_KEY = 'mdWebview-srp-density';
  /** 排序：結果頁與側欄共用的名稱（側欄按鈕上用短的）。 */
  const SEARCH_SORTS = [
    ['relevance', '相關度', '相關度'],
    ['file-asc', '經名', '經名↑'],
    ['file-desc', '經名倒序', '經名↓'],
    ['count-desc', '處數多的在前', '處數↓'],
  ];
  function searchSortShort(sort) { const r = SEARCH_SORTS.find(x => x[0] === sort); return r ? r[2] : '相關度'; }
  /** 換排序：記下來，同步側欄的排序選單，結果頁開著就重排。 */
  function setSearchSort(sort) {
    if (!SEARCH_SORTS.some(x => x[0] === sort)) return;
    state.searchSort = sort;
    const dd = searchListPart('searchSortDropdown');
    if (dd) $$('.sort-option', dd).forEach(o => o.classList.toggle('active', o.getAttribute('data-sort') === sort));
    const lbl = searchListPart('searchSortLabel'); if (lbl) lbl.textContent = searchSortShort(sort);
    if (srp.visible) srpResort();
  }
  const srp = {
    visible: false, data: null, folder: '', groups: [], rendered: 0, expanded: new Set(),
    collapseAll: false, toggled: new Set(), cur: -1, stuckIo: null, barRo: null, sheetOpen: false, sheetReturn: null,
    scrollTop: 0, io: null, spy: null, returnTo: null, nav: null, navOpening: false,
  };

  /** 依搜尋結果做出「片段 → 標亮 HTML」的函式（寬鬆比對與一般比對兩種）。 */
  function searchHiliter(data) {
    const rawQuery = (data && data.query) || '';
    const isLoose = data && data.mode === 'loose';
    const terms = (isLoose && Array.isArray(data.terms) && data.terms.length > 0)
      ? data.terms
      : rawQuery.trim().split(/\s+/).filter(Boolean);
    const variants = !!(data && data.variants);
    if (isLoose) return (snip) => highlightLooseSnippet(snip, terms, variants);
    const src = terms.filter(Boolean).map(t => termRegexSource(t, variants));
    const re = src.length ? new RegExp(`(${src.join('|')})`, 'gi') : null;
    return (snip) => highlightSearchTerm(snip, re);
  }

  function srpHitsPerGroup() { return isNarrowView() ? 2 : 3; }
  function srpBrief() { return storage.get(SRP_DENSITY_KEY, 'full') === 'brief'; }
  /** 這一部經目前是不是收合的（「全部收合」之後個別再打開的記在 toggled）。 */
  function srpIsCollapsed(file) { return srp.collapseAll !== srp.toggled.has(file); }

  /** 依檔案分組（保留伺服器的相關度順序），再套用側欄同一個排序設定。 */
  function srpGroupResults(data) {
    const map = new Map();
    for (const r of (data && data.results) || []) {
      let g = map.get(r.file);
      if (!g) { g = { file: r.file, fileName: r.fileName, items: [] }; map.set(r.file, g); }
      g.items.push(r);
    }
    const groups = Array.from(map.values());
    const byName = (a, b) => a.fileName.localeCompare(b.fileName, 'zh-TW', { numeric: true });
    if (state.searchSort === 'file-asc') groups.sort(byName);
    else if (state.searchSort === 'file-desc') groups.sort((a, b) => byName(b, a));
    else if (state.searchSort === 'count-desc') groups.sort((a, b) => b.items.length - a.items.length);
    return groups;
  }

  /** 範圍（下拉選單的值）→ 顯示用文字。 */
  function srpScopeLabel(folder) {
    if (!folder) return '全部資料夾';
    if (folder === '__FILENAME_ONLY__') return '只比對經名';
    return folder.split('/').map(folderDisplayName).join(' › ');
  }

  /** 資料夾篩選：目前範圍底下一層各有幾處（只算這次列出的結果）。 */
  function srpFolderChips(data, folder) {
    if (folder === '__FILENAME_ONLY__') return [];
    const base = folder ? folder.replace(/\/+$/, '') + '/' : '';
    const counts = new Map();
    for (const r of data.results) {
      if (base && !r.file.startsWith(base)) continue;
      const rest = r.file.slice(base.length);
      const i = rest.indexOf('/');
      if (i < 0) continue; // 直接放在這一層的經，不另成一類
      const seg = base + rest.slice(0, i);
      counts.set(seg, (counts.get(seg) || 0) + 1);
    }
    const sel = $('searchFolderSelect');
    const has = (v) => !sel || Array.from(sel.options).some(o => o.value === v);
    return Array.from(counts.entries()).filter(([p]) => has(p)).sort((a, b) => b[1] - a[1]);
  }

  function srpSetHeaderPill(q) {
    const pill = $('headerActiveFile');
    if (!pill) return;
    pill.innerHTML = `<span class="active-file-icon">🔍</span><span class="active-file-title">${escHtml(q)}</span>`;
    pill.title = `全文搜尋：${q}`;
  }

  function srpPushUrl(q) {
    const desired = `?search=${encodeURIComponent(q)}`;
    if (safeDecodeURIComponent(window.location.search) !== safeDecodeURIComponent(desired)) {
      history.pushState(null, '', window.location.pathname + desired);
    }
  }

  /**
   * 打開（或回到）結果頁。opts.restore＝true：同一份結果，保留捲動位置與展開狀態。
   * @param {Object} data /api/search 的回應
   * @param {{folder?:string, restore?:boolean}} [opts]
   */
  function openSearchView(data, opts = {}) {
    const root = $('searchView');
    if (!root || !data) return;
    if (!srp.visible) srp.returnTo = state.currentFile || null;
    const restore = !!opts.restore && srp.data === data;
    srp.reopening = true; // 重新搜尋（換範圍、比對方式）時，篩選面板保持開著
    try { goHome(false); } finally { srp.reopening = false; } // 收起經文、首頁之外的其他頁（會呼叫 closeSearchView）
    const welcome = $('welcomeScreen');
    if (welcome) welcome.style.display = 'none';
    root.hidden = false;
    srp.visible = true;
    document.body.classList.add('search-view-open');
    if (!restore) {
      srp.data = data;
      srp.folder = opts.folder !== undefined ? opts.folder : ($('searchFolderSelect') ? $('searchFolderSelect').value : '');
      srp.groups = srpGroupResults(data);
      srp.expanded = new Set();
      srp.toggled = new Set();
      srp.collapseAll = false;
      srp.cur = -1;
      srp.rendered = 0;
      srp.scrollTop = 0;
      srp.pages = 1;
      srp.loadingMore = false;
      srp.loadMoreError = '';
    }
    state.lastSearchData = data;
    const q = data.query || '';
    document.title = `搜尋「${q}」— ${state.siteName}`;
    srpSetHeaderPill(q);
    srpPushUrl(q);
    closeMobileSidebars();
    renderSearchView();
    srpRenderSidebarToc();
    const content = $('content');
    if (content) content.scrollTop = restore ? srp.scrollTop : 0;
    if (restore && srp.lastFocus) {
      const el = root.querySelector(`.srp-hit[data-file="${CSS.escape(srp.lastFocus.file)}"][data-line="${srp.lastFocus.line}"]`);
      if (el) el.focus({ preventScroll: true });
    } else if (!srp.sheetOpen) {
      const h = $('srpTitle'); if (h) h.focus({ preventScroll: true });
    }
    if (!restore) {
      a11yAnnounce(data.results.length
        ? `找到 ${data.total} 處，在 ${srp.groups.length} 部經${srpHasMore(data) ? '，還有更多，頁底可以載入更多' : ''}`
        : '沒有找到結果');
    }
  }

  function closeSearchView() {
    const wasVisible = srp.visible;
    const root = $('searchView');
    if (root) { root.hidden = true; root.innerHTML = ''; }
    srp.visible = false;
    document.body.classList.remove('search-view-open');
    if (srp.io) { srp.io.disconnect(); srp.io = null; }
    if (srp.spy) { srp.spy.disconnect(); srp.spy = null; }
    if (srp.stuckIo) { srp.stuckIo.disconnect(); srp.stuckIo = null; }
    if (srp.barRo) { srp.barRo.disconnect(); srp.barRo = null; }
    if (!srp.reopening) srpCloseSheet();
    // 側欄換回一般結果清單（閱讀時照舊可以一筆一筆點）
    if (wasVisible && state.lastSearchData && state.lastSearchData.results && state.lastSearchData.results.length) {
      state.searchRenderLimit = SEARCH_RENDER_BATCH;
      renderSearchResultsPortion($('searchResults'), state.lastSearchData);
    }
  }

  /** 結果頁正在重搜（換範圍、換比對方式）時，清單處先顯示「搜尋中」。 */
  function srpShowLoading(q) {
    const list = srp.visible && $('srpList');
    if (!list) return;
    const input = $('srpInput'); if (input && document.activeElement !== input) input.value = q;
    list.innerHTML = '<div class="search-loading" role="status"><div class="spinner"></div><span>搜尋中…</span></div>';
    const more = $('srpMore'); if (more) more.innerHTML = '';
  }

  function srpShowError(err, q) {
    const list = $('srpList');
    if (list) list.innerHTML = loadErrorHtml(err, { what: '搜尋', retryAct: 'retry-search', retryArg: q, compact: true });
  }

  /** 範圍下拉選單：跟側欄的範圍選單同一份清單（「只搜本頁」除外）。 */
  function srpScopeOptions(folder) {
    const sel = $('searchFolderSelect');
    const opts = sel ? Array.from(sel.options).filter(o => o.value !== '__CURRENT_FILE__') : [];
    if (!opts.length) return `<option value="">全部資料夾</option>`;
    return opts.map(o => {
      const label = o.value === '' ? '全部資料夾' : o.value === '__FILENAME_ONLY__' ? '只比對經名' : o.textContent.replace(/^[\s📁🏷️📂]+/u, '').trim();
      return `<option value="${escHtml(o.value)}"${o.value === folder ? ' selected' : ''}>${escHtml(label)}</option>`;
    }).join('');
  }

  /** 篩選面板（窄版）的範圍選項：全部、上一層、目前、下一層各資料夾（附處數）、只比對經名。 */
  function srpScopeChoices(d, folder) {
    const out = [{ v: '', label: '全部資料夾', n: folder ? 0 : d.results.length }];
    if (folder && folder !== '__FILENAME_ONLY__') {
      const parent = folder.split('/').slice(0, -1).join('/');
      if (parent) out.push({ v: parent, label: '‹ ' + folderDisplayName(parent.split('/').pop()) });
      out.push({ v: folder, label: srpScopeLabel(folder), n: d.results.length });
    }
    for (const [p, n] of srpFolderChips(d, folder)) out.push({ v: p, label: folderDisplayName(p.split('/').pop()), n });
    out.push({ v: '__FILENAME_ONLY__', label: '只比對經名', n: folder === '__FILENAME_ONLY__' ? d.results.length : 0 });
    return out;
  }

  function srpSegHtml(attr, cur, items, label) {
    return `<span class="srp-seg" role="group" aria-label="${label}">${items.map(([v, l]) =>
      `<button type="button" ${attr}="${v}" aria-pressed="${v === cur ? 'true' : 'false'}">${l}</button>`).join('')}</span>`;
  }

  function renderSearchView() {
    const root = $('searchView');
    const d = srp.data;
    if (!root || !d) return;
    const q = d.query || '';
    const total = d.results.length;
    const chips = srpFolderChips(d, srp.folder);
    const more = srpHasMore(d);
    const plus = more ? '+' : '';
    const stat = total
      ? `<b>${total.toLocaleString()}${plus}</b> 處 · <b>${srp.groups.length.toLocaleString()}</b> 部`
      : '沒有找到';
    const capNote = more
      ? `<p class="srp-cap" role="note">已列出前 ${total.toLocaleString()} 處，還有更多。到頁底按「載入更多」接著列${chips.length ? '，或點下方資料夾縮小範圍' : '，或換一個資料夾、多打幾個字縮小範圍'}。</p>` : '';
    const sortOpts = SEARCH_SORTS.map(([v, l]) => `<option value="${v}"${state.searchSort === v ? ' selected' : ''}>${l}</option>`).join('');
    let chipHtml = '';
    if (chips.length || srp.folder) {
      const parent = srp.folder && srp.folder !== '__FILENAME_ONLY__' ? srp.folder.split('/').slice(0, -1).join('/') : '';
      const btns = [];
      btns.push(`<button type="button" class="srp-chip${!srp.folder ? ' on' : ''}" data-srp-folder=""${!srp.folder ? ' aria-pressed="true"' : ' aria-pressed="false"'}>全部</button>`);
      if (srp.folder && parent) btns.push(`<button type="button" class="srp-chip" data-srp-folder="${escHtml(parent)}" aria-pressed="false">‹ ${escHtml(folderDisplayName(parent.split('/').pop()))}</button>`);
      if (srp.folder) btns.push(`<button type="button" class="srp-chip on" data-srp-folder="${escHtml(srp.folder)}" aria-pressed="true">${escHtml(srp.folder === '__FILENAME_ONLY__' ? '只比對經名' : folderDisplayName(srp.folder.split('/').pop()))}</button>`);
      for (const [p, n] of chips) {
        btns.push(`<button type="button" class="srp-chip" data-srp-folder="${escHtml(p)}" aria-pressed="false">${escHtml(folderDisplayName(p.split('/').pop()))}<span class="srp-chip-n">${n.toLocaleString()}${plus}</span></button>`);
      }
      chipHtml = `<div class="srp-chips" role="group" aria-label="依資料夾篩選">${btns.join('')}</div>`;
    }
    const brief = srpBrief();
    const mode = d.mode === 'loose' ? 'loose' : 'strict';
    root.innerHTML = `<div class="srp-page${brief ? ' srp-brief' : ''}">
      <h1 class="srp-title" id="srpTitle" tabindex="-1">搜尋「${escHtml(q)}」</h1>
      <form class="srp-form" id="srpForm" role="search">
        <span class="srp-qbox">${SRP_ICON.search}<input type="search" id="srpInput" class="srp-input" value="${escHtml(q)}" enterkeyhint="search" autocomplete="off" aria-label="搜尋經藏"></span>
        <button type="submit" class="srp-go">搜尋</button>
        <button type="button" class="srp-close" data-srp-close title="關閉結果頁（Esc）">關閉</button>
      </form>
      ${chipHtml}
      ${capNote}
      <div class="srp-bar" id="srpBar">
        <span class="srp-stat" id="srpStat" role="status"><span class="srp-bar-q">「${escHtml(q)}」</span>${stat}</span>
        <label class="srp-ctl srp-wide"><span class="srp-ctl-l">範圍</span><select id="srpScope" aria-label="搜尋範圍">${srpScopeOptions(srp.folder)}</select></label>
        <span class="srp-wide">${srpSegHtml('data-srp-mode', mode, [['loose', '寬鬆'], ['strict', '精確']], '比對方式：寬鬆會忽略標點、空白與換行')}</span>
        <label class="srp-ctl srp-wide"><span class="srp-ctl-l">排序</span><select id="srpSort" aria-label="排序">${sortOpts}</select></label>
        <span class="srp-wide">${srpSegHtml('data-srp-density', brief ? 'brief' : 'full', [['full', '完整'], ['brief', '精簡']], '片段長度：完整六行、精簡兩行')}</span>
        ${total ? `<button type="button" class="srp-ctl srp-wide srp-allbtn" data-srp-collapse-all aria-pressed="${srp.collapseAll ? 'true' : 'false'}" aria-label="${srp.collapseAll ? '全部展開' : '全部收合'}" title="${srp.collapseAll ? '全部展開' : '全部收合'}">${SRP_ICON.foldAll}</button>` : ''}
        <button type="button" class="srp-ctl srp-narrow" data-srp-sheet aria-haspopup="dialog">${SRP_ICON.sliders}<span>篩選・排序</span></button>
      </div>
      ${myNotesSearchHtml(q)}
      <div class="srp-list" id="srpList"></div>
      <div class="srp-more-sentinel" id="srpMore" aria-live="off"></div>
    </div>`;
    srpWatchBar();
    if (srp.sheetOpen) srpRenderSheet();
    const list = $('srpList');
    if (!total) {
      list.innerHTML = searchNoResultsHtml(d);
      return;
    }
    const want = Math.max(SRP_GROUP_BATCH, srp.rendered);
    srp.rendered = 0;
    srpRenderMore(want);
  }

  /** 工具列：量高度給經名列黏在它下面；搜尋框捲出畫面後，工具列帶上搜尋字。 */
  function srpWatchBar() {
    const bar = $('srpBar'), page = bar && bar.parentElement, content = $('content');
    if (!bar || !content) return;
    if (srp.barRo) srp.barRo.disconnect();
    if (srp.stuckIo) srp.stuckIo.disconnect();
    const setH = () => page.style.setProperty('--srp-bar-h', Math.round(bar.getBoundingClientRect().height) + 'px');
    setH();
    if ('ResizeObserver' in window) { srp.barRo = new ResizeObserver(setH); srp.barRo.observe(bar); }
    const form = $('srpForm');
    if (form && 'IntersectionObserver' in window) {
      srp.stuckIo = new IntersectionObserver((es) => {
        for (const e of es) bar.classList.toggle('stuck', !e.isIntersecting && e.boundingClientRect.top < (e.rootBounds ? e.rootBounds.top : 0) + 1);
      }, { root: content });
      srp.stuckIo.observe(form);
    }
  }

  /** 第一處：文件裡最前面的那一處（「打開本經」開到這裡）。 */
  function srpFirstLine(g) {
    let min = Infinity;
    for (const it of g.items) { const n = Number(it.line); if (n < min) min = n; }
    return Number.isFinite(min) ? min : Number(g.items[0] && g.items[0].line);
  }

  function srpGroupHtml(g, idx, hil) {
    const k = srp.expanded.has(g.file) ? g.items.length : srpHitsPerGroup();
    const dir = g.file.includes('/') ? g.file.slice(0, g.file.lastIndexOf('/')).split('/').map(folderDisplayName).join(' › ') : '';
    const hits = g.items.slice(0, k).map((it, i) => {
      // 每處上方：品名／卷（伺服器依標題算出），辭典條目用詞目，都沒有才顯示行數
      const where = it.sec || it.headword || `第 ${it.line} 行`;
      return `<button type="button" class="srp-hit" data-file="${escHtml(g.file)}" data-line="${escHtml(it.line)}" data-g="${idx}" data-i="${i}"><span class="srp-meta" title="第 ${escHtml(it.line)} 行">${escHtml(where)}</span><span class="srp-tx">${hil(srpTrimSnippet(it.ctx || it.snippet, it.ctx ? it.ctxAt : undefined))}</span></button>`;
    }).join('');
    const rest = g.items.length - k;
    const shut = srpIsCollapsed(g.file);
    const name = escHtml(g.fileName);
    // 這部經處數超過每經上限（250）：伺服器只給了前面幾處，標出來並可就地載入本經全部
    const cut = srpFileCut(g.file);
    const cutNote = cut && (rest <= 0 || srp.expanded.has(g.file))
      ? `<div class="srp-cut" role="note"><span>這部經處數很多，只列出前 ${g.items.length.toLocaleString()} 處。</span><button type="button" class="srp-cut-btn" data-srp-file-all="${idx}" aria-label="載入《${name}》全部各處">載入本經全部</button></div>` : '';
    return `<section class="srp-group${shut ? ' shut' : ''}" data-g="${idx}" data-file="${escHtml(g.file)}" aria-labelledby="srpG${idx}">
      <header class="srp-gh">
        <button type="button" class="srp-gtog" data-srp-toggle="${idx}" aria-expanded="${shut ? 'false' : 'true'}" aria-controls="srpGb${idx}" aria-label="${shut ? '展開' : '收合'}《${name}》">${SRP_ICON.caret}</button>
        <h2 class="srp-gt" id="srpG${idx}">${name}</h2>
        <span class="srp-gc">${g.items.length.toLocaleString()}${cut ? '+' : ''} 處</span>
        ${dir ? `<span class="srp-gp">${escHtml(dir)}</span>` : ''}
        <button type="button" class="srp-gopen" data-srp-open-file="${idx}" aria-label="打開《${name}》，到第一處">打開本經 ›</button>
      </header>
      <div class="srp-gb" id="srpGb${idx}"${shut ? ' hidden' : ''}>
      ${hits}
      ${rest > 0 ? `<button type="button" class="srp-expand" data-srp-expand="${idx}" aria-label="顯示《${name}》其餘 ${rest} 處">顯示這部其餘 ${rest.toLocaleString()}${cut ? '+' : ''} 處 ▾</button>` : ''}
      ${cutNote}
      </div>
    </section>`;
  }

  /** 收合／展開一部經。 */
  function srpToggleGroup(i, open) {
    const g = srp.groups[i];
    const sec = document.querySelector(`#srpList .srp-group[data-g="${i}"]`);
    if (!g || !sec) return;
    const shut = open === undefined ? !srpIsCollapsed(g.file) : !open;
    if (shut === srpIsCollapsed(g.file)) return;
    if (srp.toggled.has(g.file)) srp.toggled.delete(g.file); else srp.toggled.add(g.file);
    sec.classList.toggle('shut', shut);
    const body = sec.querySelector('.srp-gb'); if (body) body.hidden = shut;
    const btn = sec.querySelector('.srp-gtog');
    if (btn) { btn.setAttribute('aria-expanded', shut ? 'false' : 'true'); btn.setAttribute('aria-label', `${shut ? '展開' : '收合'}《${g.fileName}》`); }
    if (!shut) srpMarkClip(sec);
    // 收合時標題列若黏在上面，把這一部捲回眼前，不要整頁跳走
    if (shut) {
      const content = $('content');
      const top = sec.getBoundingClientRect().top - (content ? content.getBoundingClientRect().top : 0);
      if (top < 0) sec.scrollIntoView({ block: 'start' });
    }
  }

  function srpSetCollapseAll(on) {
    srp.collapseAll = !!on;
    srp.toggled.clear();
    $$('#srpList .srp-group').forEach(sec => {
      sec.classList.toggle('shut', srp.collapseAll);
      const body = sec.querySelector('.srp-gb'); if (body) body.hidden = srp.collapseAll;
      const btn = sec.querySelector('.srp-gtog');
      const g = srp.groups[Number(sec.getAttribute('data-g'))];
      if (btn && g) { btn.setAttribute('aria-expanded', srp.collapseAll ? 'false' : 'true'); btn.setAttribute('aria-label', `${srp.collapseAll ? '展開' : '收合'}《${g.fileName}》`); }
    });
    const b = document.querySelector('#srpBar [data-srp-collapse-all]');
    if (b) { const l = srp.collapseAll ? '全部展開' : '全部收合'; b.setAttribute('aria-label', l); b.title = l; b.setAttribute('aria-pressed', srp.collapseAll ? 'true' : 'false'); }
    if (!srp.collapseAll) srpMarkClip($('srpList'));
    const list = $('srpList');
    if (list) { const content = $('content'); const top = list.getBoundingClientRect().top - (content ? content.getBoundingClientRect().top : 0); if (top < 0) list.scrollIntoView({ block: 'start' }); }
    if (srp.sheetOpen) srpRenderSheet();
    a11yAnnounce(srp.collapseAll ? '已收合每一部經' : '已展開每一部經');
  }

  /** 換片段長度（完整六行／精簡兩行）：重畫清單，停在原本那一部。 */
  function srpSetDensity(v) {
    if ((v === 'brief') === srpBrief()) return;
    storage.set(SRP_DENSITY_KEY, v === 'brief' ? 'brief' : 'full');
    const at = srp.cur;
    renderSearchView();
    if (at > 0) {
      const sec = document.querySelector(`#srpList .srp-group[data-g="${at}"]`);
      if (sec) sec.scrollIntoView({ block: 'start' });
    }
  }

  // ── 窄版「篩選・排序」底部面板 ──
  function srpRenderSheet() {
    const d = srp.data; if (!d) return;
    let wrap = $('srpSheet');
    if (!wrap) {
      wrap = document.createElement('div');
      wrap.id = 'srpSheet';
      wrap.className = 'srp-sheet-wrap';
      document.body.appendChild(wrap);
      wrap.addEventListener('click', srpSheetClick);
      wrap.addEventListener('change', (e) => {
        if (e.target.name === 'srpScopeR') srpRunSearch(srp.data && srp.data.query, e.target.value);
      });
      wrap.addEventListener('keydown', (e) => {
        if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); srpCloseSheet(); return; }
        if (e.key !== 'Tab') return;
        const f = Array.from(wrap.querySelectorAll('button, input')).filter(el => !el.disabled && el.offsetParent);
        if (!f.length) return;
        if (e.shiftKey && document.activeElement === f[0]) { e.preventDefault(); f[f.length - 1].focus(); }
        else if (!e.shiftKey && document.activeElement === f[f.length - 1]) { e.preventDefault(); f[0].focus(); }
      });
    }
    // 重畫面板時保住焦點（換了選項後焦點留在同一顆按鈕上）
    let keep = null;
    const act = document.activeElement;
    if (act && wrap.contains(act)) {
      if (act.name === 'srpScopeR') keep = `input[name="srpScopeR"][value="${CSS.escape(act.value)}"]`;
      else for (const a of ['data-srp-mode', 'data-srp-sortv', 'data-srp-density', 'data-srp-all']) {
        if (act.hasAttribute(a)) { keep = `[${a}="${CSS.escape(act.getAttribute(a))}"]`; break; }
      }
      if (!keep && act.hasAttribute('data-srp-sheet-close')) keep = '.srp-done';
    }
    const mode = d.mode === 'loose' ? 'loose' : 'strict';
    const choices = srpScopeChoices(d, srp.folder);
    const radios = choices.map((c, i) => `<label class="srp-opt"><input type="radio" name="srpScopeR" value="${escHtml(c.v)}"${c.v === srp.folder ? ' checked' : ''}><span>${escHtml(c.label)}</span>${c.n ? `<span class="srp-opt-n">${c.n.toLocaleString()}</span>` : ''}</label>`).join('');
    wrap.innerHTML = `<div class="srp-sheet-bg" data-srp-sheet-close></div>
      <div class="srp-sheet" role="dialog" aria-modal="true" aria-labelledby="srpSheetT">
        <div class="srp-grip" aria-hidden="true"></div>
        <h2 class="srp-sheet-t" id="srpSheetT">篩選・排序</h2>
        <div class="srp-sheet-body">
          <fieldset class="srp-sec"><legend>範圍</legend>${radios}</fieldset>
          <div class="srp-sec"><div class="srp-sec-l">比對方式</div>${srpSegHtml('data-srp-mode', mode, [['loose', '寬鬆（忽略標點）'], ['strict', '精確']], '比對方式')}</div>
          <div class="srp-sec"><div class="srp-sec-l">排序</div>${srpSegHtml('data-srp-sortv', state.searchSort, [['relevance', '相關度'], ['file-asc', '經名'], ['count-desc', '處數多']], '排序')}</div>
          <div class="srp-sec"><div class="srp-sec-l">片段長度</div>${srpSegHtml('data-srp-density', srpBrief() ? 'brief' : 'full', [['full', '完整 6 行'], ['brief', '精簡 2 行']], '片段長度')}</div>
          <div class="srp-sec"><div class="srp-sec-l">每部經</div>${srpSegHtml('data-srp-all', srp.collapseAll ? 'shut' : 'open', [['open', '全部展開'], ['shut', '全部收合']], '每部經')}</div>
        </div>
        <button type="button" class="srp-done" data-srp-sheet-close>完成</button>
      </div>`;
    wrap.hidden = false;
    if (keep) { const el = wrap.querySelector(keep); if (el) el.focus({ preventScroll: true }); }
  }

  function srpOpenSheet(from) {
    srp.sheetOpen = true;
    srp.sheetReturn = from || document.activeElement;
    srpRenderSheet();
    document.body.classList.add('srp-sheet-on');
    const first = document.querySelector('#srpSheet input:checked') || document.querySelector('#srpSheet button');
    if (first) first.focus();
  }

  function srpCloseSheet() {
    if (!srp.sheetOpen) return;
    srp.sheetOpen = false;
    const wrap = $('srpSheet');
    if (wrap) { wrap.hidden = true; wrap.innerHTML = ''; }
    document.body.classList.remove('srp-sheet-on');
    const back = (srp.sheetReturn && document.contains(srp.sheetReturn)) ? srp.sheetReturn : document.querySelector('#srpBar [data-srp-sheet]');
    srp.sheetReturn = null;
    if (back) back.focus({ preventScroll: true });
  }

  function srpSheetClick(e) {
    const t = e.target.closest && e.target.closest('[data-srp-sheet-close],[data-srp-mode],[data-srp-sortv],[data-srp-density],[data-srp-all]');
    if (!t) return;
    if (t.hasAttribute('data-srp-sheet-close')) { srpCloseSheet(); return; }
    if (t.hasAttribute('data-srp-mode')) { setSearchMode(t.getAttribute('data-srp-mode')); srpRenderSheet(); return; }
    if (t.hasAttribute('data-srp-sortv')) { setSearchSort(t.getAttribute('data-srp-sortv')); srpRenderSheet(); return; }
    if (t.hasAttribute('data-srp-density')) { srpSetDensity(t.getAttribute('data-srp-density')); srpRenderSheet(); return; }
    if (t.hasAttribute('data-srp-all')) { srpSetCollapseAll(t.getAttribute('data-srp-all') === 'shut'); }
  }

  /**
   * 片段預設顯示六行（伺服器給的 ctx：命中前 120、後 400 字；hitAt＝這一處在 ctx 的起點）：前面太長時從前面截掉，
   * 讓關鍵字落在看得到的地方（手機前面留約 42 字、桌機約 108 字）。
   * 桌機滑鼠停在一處上時，片段平滑展開到整段 ctx（見 srpMarkClip、style.css .srp-tx）。
   */
  function srpTrimSnippet(raw, hitAt) {
    const text = String(raw || '');
    // 前面留多少字：完整六行時手機約 42、桌機約 108 字；精簡兩行時只留半行，讓關鍵字落在第一行
    const keep = srpBrief() ? (isNarrowView() ? 8 : 24) : (isNarrowView() ? 42 : 108);
    if (Number.isInteger(hitAt) && hitAt >= 0 && hitAt <= text.length) {
      return hitAt <= keep ? text : '…' + text.slice(hitAt - keep).replace(/^…/, '');
    }
    const d = srp.data || {};
    const terms = (Array.isArray(d.terms) && d.terms.length ? d.terms : String(d.query || '').split(/\s+/)).filter(Boolean);
    if (!terms.length) return text;
    let at = -1;
    for (const t of terms) {
      let i = text.indexOf(t);
      if (i < 0) { const c = Array.from(t)[0]; i = c ? text.indexOf(c) : -1; }
      if (i >= 0 && (at < 0 || i < at)) at = i;
    }
    if (at <= keep) return text;
    return '…' + text.slice(at - keep).replace(/^…/, '');
  }

  /** 標出被截掉下文的片段（.clip：底部淡出，桌機滑鼠停上去可展開）。 */
  function srpMarkClip(scope) {
    if (!scope) return;
    const els = Array.from(scope.querySelectorAll('.srp-tx:not([data-ck])'));
    // 先一次量完再一次改，避免逐個量、改造成反覆重排；還沒顯示（高度 0）的留到下次
    const st = els.map(el => (el.clientHeight ? el.scrollHeight > el.clientHeight + 2 : null));
    els.forEach((el, i) => {
      if (st[i] === null) return;
      el.setAttribute('data-ck', '1');
      el.classList.toggle('clip', st[i]);
    });
  }

  /** 滑鼠停上去：把展開高度設成這段實際高度，max-height 才能平滑過渡。 */
  function srpPrepExpand(hit) {
    const tx = hit && hit.querySelector('.srp-tx.clip');
    if (tx) tx.style.setProperty('--srp-full', tx.scrollHeight + 'px');
  }

  /** 把分組畫到第 upto 部（一次加一批，不重畫已畫好的）。 */
  function srpRenderMore(upto) {
    const list = $('srpList');
    if (!list || !srp.data) return;
    const end = Math.min(srp.groups.length, upto);
    if (end > srp.rendered) {
      const hil = searchHiliter(srp.data);
      const html = [];
      for (let i = srp.rendered; i < end; i++) html.push(srpGroupHtml(srp.groups[i], i, hil));
      list.insertAdjacentHTML('beforeend', html.join(''));
      srp.rendered = end;
      srpMarkClip(list);
    }
    const more = $('srpMore');
    if (more) more.innerHTML = srpFooterHtml();
    srpWatch();
  }

  /** 伺服器還有沒列出的結果（全庫一次最多約 1,500 處，「載入更多」接著列下一批）。 */
  function srpHasMore(d) { return !!d && d.nextStart !== null && d.nextStart !== undefined; }
  /** 這部經是不是被每經上限截掉（只列出前 250 處）。 */
  function srpFileCut(file) { const d = srp.data; return !!(d && Array.isArray(d.truncatedFiles) && d.truncatedFiles.includes(file)); }

  /** 頁底：還沒畫完的分組往下捲自動畫；全部畫完了、伺服器還有，就給「載入更多」鈕。 */
  function srpFooterHtml() {
    const d = srp.data;
    if (!d) return '';
    if (srp.rendered < srp.groups.length) return `已顯示 ${srp.rendered.toLocaleString()}／${srp.groups.length.toLocaleString()} 部，往下捲會再載入`;
    if (srp.loadingMore) return '<span class="srp-more-busy" role="status"><span class="spinner"></span>正在載入更多…</span>';
    if (srpHasMore(d)) {
      return `<p class="srp-more-note">已列出前 ${d.results.length.toLocaleString()} 處（${srp.groups.length.toLocaleString()} 部），還有更多</p>`
        + (srp.loadMoreError ? `<p class="srp-more-err" role="alert">${escHtml(srp.loadMoreError)}</p>` : '')
        + `<button type="button" class="srp-loadmore" data-srp-load-more>${srp.loadMoreError ? '重試載入更多' : '載入更多'}</button>`;
    }
    return srp.groups.length > SRP_GROUP_BATCH || d.start > 0 || srp.pages > 1 ? `已列出全部 ${d.results.length.toLocaleString()} 處（${srp.groups.length.toLocaleString()} 部）` : '';
  }

  /** 同一個搜尋接著要下一批（start＝上一批的 nextStart；可帶 folder／ctx 覆寫）。 */
  function srpSearchUrl(d, extra = {}) {
    const folder = extra.folder !== undefined ? extra.folder : (srp.folder || '');
    let u = `/api/search?q=${encodeURIComponent(d.query || '')}&folder=${encodeURIComponent(folder)}&variants=${d.variants ? 1 : 0}&mode=${d.mode === 'loose' ? 'loose' : 'strict'}`;
    if (extra.start) u += `&start=${encodeURIComponent(extra.start)}`;
    if (extra.ctx) u += '&ctx=1';
    return u;
  }

  /** 「載入更多」：向伺服器要下一批（約 1,500 處），接在後面；已畫好的不動，停在原處。 */
  async function srpLoadMore() {
    const d = srp.data;
    if (!d || !srpHasMore(d) || srp.loadingMore) return;
    srp.loadingMore = true;
    srp.loadMoreError = '';
    const more = $('srpMore'); if (more) more.innerHTML = srpFooterHtml();
    const before = srp.groups.length;
    try {
      const res = await fetch(srpSearchUrl(d, { start: d.nextStart }));
      if (!res.ok) throw await httpError(res, '載入更多失敗');
      const next = await res.json();
      if (srp.data !== d) return; // 等的時候換了搜尋
      const known = new Set(d.results.map(r => r.file));
      const add = (next.results || []).filter(r => !known.has(r.file));
      d.results.push(...add);
      d.total = d.results.length;
      d.nextStart = next.nextStart === undefined ? null : next.nextStart;
      d.capped = srpHasMore(d);
      d.truncatedFiles = Array.from(new Set([...(d.truncatedFiles || []), ...(next.truncatedFiles || [])]));
      srp.pages = (srp.pages || 1) + 1;
      srp.loadingMore = false;
      const content = $('content');
      const keep = content ? content.scrollTop : 0;
      srp.groups = srpGroupResults(d);
      if (srp.io) { srp.io.disconnect(); srp.io = null; }
      if (srp.spy) { srp.spy.disconnect(); srp.spy = null; }
      renderSearchView();
      srpRenderSidebarToc();
      if (content) content.scrollTop = keep;
      // 相關度排序：新的接在後面，焦點移到新來的第一部（排序過的就留在原處）
      if (state.searchSort === 'relevance' && srp.groups.length > before) {
        srpRenderMore(before + SRP_GROUP_BATCH);
        const sec = document.querySelector(`#srpList .srp-group[data-g="${before}"]`);
        const el = sec && (sec.querySelector('.srp-hit') || sec.querySelector('.srp-gtog'));
        if (el) el.focus({ preventScroll: true });
      }
      a11yAnnounce(`又載入 ${add.length.toLocaleString()} 處，共 ${d.results.length.toLocaleString()} 處、${srp.groups.length.toLocaleString()} 部${srpHasMore(d) ? '，還有更多' : '，已全部列出'}`);
    } catch (err) {
      srp.loadingMore = false;
      srp.loadMoreError = classifyLoadError(err) === 'offline' ? '目前沒有網路，連上後再試一次。' : '載入失敗：' + (err.message || err);
      const m = $('srpMore'); if (m) m.innerHTML = srpFooterHtml();
    }
  }

  /** 「載入本經全部」：這部經超過每經上限時，單獨搜這一部（單檔上限 5,000 處），就地換上全部各處。 */
  async function srpLoadFileAll(i) {
    const d = srp.data, g = srp.groups[i];
    if (!d || !g) return;
    const btn = document.querySelector(`#srpList [data-srp-file-all="${i}"]`);
    if (btn) { btn.disabled = true; btn.textContent = '載入中…'; }
    try {
      const res = await fetch(srpSearchUrl(d, { folder: g.file, ctx: true }));
      if (!res.ok) throw await httpError(res, '載入失敗');
      const one = await res.json();
      if (srp.data !== d) return;
      const items = (one.results || []).filter(r => r.file === g.file);
      if (!items.length) throw new Error('沒有拿到結果');
      // 換掉這部經原本的各處，位置不變（相關度順序靠的是第一次出現的位置）
      const at = d.results.findIndex(r => r.file === g.file);
      const rest = d.results.filter(r => r.file !== g.file);
      rest.splice(at < 0 ? rest.length : at, 0, ...items);
      d.results = rest;
      d.total = d.results.length;
      if (!one.capped) d.truncatedFiles = (d.truncatedFiles || []).filter(f => f !== g.file);
      g.items = items;
      srp.expanded.add(g.file);
      const sec = document.querySelector(`#srpList .srp-group[data-g="${i}"]`);
      if (sec) {
        sec.outerHTML = srpGroupHtml(g, i, searchHiliter(d));
        const fresh = document.querySelector(`#srpList .srp-group[data-g="${i}"]`);
        if (fresh) { srpMarkClip(fresh); if (srp.spy) { fresh.setAttribute('data-spy', '1'); srp.spy.observe(fresh); } }
      }
      const stat = $('srpStat');
      if (stat) { const b = stat.querySelector('b'); if (b) b.textContent = d.results.length.toLocaleString() + (srpHasMore(d) ? '+' : ''); }
      srpRenderSidebarToc();
      a11yAnnounce(`《${g.fileName}》已列出全部 ${items.length.toLocaleString()} 處${one.capped ? '（單部上限）' : ''}`);
    } catch (err) {
      if (btn) { btn.disabled = false; btn.textContent = '重試載入本經全部'; }
      showToast('載入失敗：' + (err.message || err), 'error');
    }
  }

  /** 捲到底自動載入下一批；同時讓側欄結果目錄跟著亮起目前這一部。 */
  function srpWatch() {
    const content = $('content');
    if (!('IntersectionObserver' in window) || !content) return;
    if (!srp.io) {
      srp.io = new IntersectionObserver((entries) => {
        if (entries.some(e => e.isIntersecting) && srp.visible && srp.rendered < srp.groups.length) srpRenderMore(srp.rendered + SRP_GROUP_BATCH);
      }, { root: content, rootMargin: '0px 0px 800px 0px' });
      const s = $('srpMore'); if (s) srp.io.observe(s);
    }
    if (!srp.spy) {
      srp.spy = new IntersectionObserver((entries) => {
        for (const e of entries) if (e.isIntersecting) srpMarkToc(Number(e.target.getAttribute('data-g')));
      }, { root: content, rootMargin: '0px 0px -70% 0px' });
    }
    $$('#srpList .srp-group:not([data-spy])').forEach(el => { el.setAttribute('data-spy', '1'); srp.spy.observe(el); });
  }

  function srpMarkToc(i) {
    srp.cur = i;
    const box = $('searchResults'); if (!box) return;
    const prev = box.querySelector('.srp-toc-item.on');
    const cur = box.querySelector(`.srp-toc-item[data-srp-jump="${i}"]`);
    if (prev === cur) return;
    if (prev) { prev.classList.remove('on'); prev.removeAttribute('aria-current'); }
    if (cur) {
      cur.classList.add('on'); cur.setAttribute('aria-current', 'true');
      const r = cur.getBoundingClientRect(), br = box.getBoundingClientRect();
      if (r.top < br.top || r.bottom > br.bottom) cur.scrollIntoView({ block: 'nearest' });
    }
  }

  /** 側欄搜尋分頁：結果頁開著時改成「結果目錄」。 */
  function srpRenderSidebarToc() {
    const box = $('searchResults');
    if (!box || !srp.data) return;
    const d = srp.data;
    if (!d.results.length) { box.innerHTML = '<div class="search-status">沒有找到結果</div>'; return; }
    const LIMIT = 400;
    // 依範圍底下第一層資料夾分組（直接放在這一層的經不另立一組）
    const base = srp.folder && srp.folder !== '__FILENAME_ONLY__' ? srp.folder.replace(/\/+$/, '') + '/' : '';
    const order = [];
    const byDir = new Map();
    srp.groups.slice(0, LIMIT).forEach((g, i) => {
      const rest = base && g.file.startsWith(base) ? g.file.slice(base.length) : g.file;
      const k = rest.includes('/') ? rest.slice(0, rest.indexOf('/')) : '';
      if (!byDir.has(k)) { byDir.set(k, []); order.push(k); }
      byDir.get(k).push([g, i]);
    });
    const many = order.length > 1 || (order.length === 1 && order[0] !== '');
    const items = order.map(k => {
      const rows = byDir.get(k).map(([g, i]) =>
        `<button type="button" class="srp-toc-item" data-srp-jump="${i}"><span class="srp-toc-t">${escHtml(g.fileName)}</span><span class="srp-toc-n">${g.items.length.toLocaleString()}${srpFileCut(g.file) ? '+' : ''}</span></button>`).join('');
      return (many && k ? `<div class="srp-toc-h">${escHtml(folderDisplayName(k))}</div>` : '') + rows;
    }).join('');
    box.innerHTML = `<div class="search-status">結果目錄：${srp.groups.length.toLocaleString()} 部、${d.results.length.toLocaleString()}${srpHasMore(d) ? '+' : ''} 處${srpHasMore(d) ? '，還有更多' : ''}</div>
      <div class="srp-toc" role="list">${items}</div>
      ${srp.groups.length > LIMIT ? `<p class="srp-toc-tip">其餘 ${(srp.groups.length - LIMIT).toLocaleString()} 部請在主畫面往下捲</p>` : ''}`;
  }

  /** 捲到第 i 部。opts.open：收合的先展開（側欄目錄點進來時）；不展開時焦點放在經名列的收合鈕。 */
  function srpJumpToGroup(i, opts = {}) {
    if (!(i >= 0 && i < srp.groups.length)) return;
    if (i >= srp.rendered) srpRenderMore(Math.ceil((i + 1) / SRP_GROUP_BATCH) * SRP_GROUP_BATCH);
    const sec = document.querySelector(`#srpList .srp-group[data-g="${i}"]`);
    if (!sec) return;
    closeMobileSidebars();
    if (opts.open) srpToggleGroup(i, true);
    sec.scrollIntoView({ block: 'start', behavior: smoothBehavior() });
    const hit = sec.classList.contains('shut') ? sec.querySelector('.srp-gtog') : sec.querySelector('.srp-hit');
    if (hit) hit.focus({ preventScroll: true });
    srpMarkToc(i);
  }

  function srpExpandGroup(i) {
    const sec = document.querySelector(`#srpList .srp-group[data-g="${i}"]`);
    const g = srp.groups[i];
    if (!sec || !g) return;
    const k = srpHitsPerGroup();
    srp.expanded.add(g.file);
    sec.outerHTML = srpGroupHtml(g, i, searchHiliter(srp.data));
    const fresh = document.querySelector(`#srpList .srp-group[data-g="${i}"]`);
    if (fresh) {
      srpMarkClip(fresh);
      if (srp.spy) { fresh.setAttribute('data-spy', '1'); srp.spy.observe(fresh); }
      const next = fresh.querySelectorAll('.srp-hit')[k];
      if (next) next.focus({ preventScroll: true });
    }
    a11yAnnounce(`已展開《${g.fileName}》全部 ${g.items.length} 處`);
  }

  /** 從結果頁打開一處：記下位置（回來時還原），並在經文頁頂顯示逐處導覽。 */
  function srpOpenHit(file, line) {
    const content = $('content');
    srp.scrollTop = content ? content.scrollTop : 0;
    srp.lastFocus = { file, line: Number(line) };
    const g = srp.groups.find(x => x.file === file);
    const lines = g ? g.items.map(it => Number(it.line)) : [Number(line)];
    srp.nav = { file, lines, idx: Math.max(0, lines.indexOf(Number(line))), query: srp.data.query || '', mode: srp.data.mode || state.searchMode || 'loose' };
    srpNavOpen(Number(line));
  }

  async function srpNavOpen(line) {
    const nav = srp.nav; if (!nav) return;
    srp.navOpening = true;
    try {
      if (state.currentFile === nav.file && !srp.visible) {
        if (state.virtual && state.virtual.filePath === nav.file) await scrollToLineVirtual(line, nav.query, nav.mode);
        else scrollToLine(line, nav.query, nav.mode);
        history.replaceState(null, '', window.location.pathname + fileShareQuery(nav.file, line));
      } else {
        await openFile(nav.file, line, nav.query, nav.mode);
      }
    } finally {
      srp.navOpening = false;
    }
    if (state.currentFile === nav.file) srpRenderNav();
  }

  function srpRenderNav() {
    const bar = $('srpNav'); const nav = srp.nav;
    if (!bar || !nav) return;
    const n = nav.lines.length;
    bar.innerHTML = `<span class="srp-nav-q">「${escHtml(nav.query)}」</span>
      <span class="srp-nav-pos" aria-live="polite">第 ${nav.idx + 1}／${n} 處</span>
      <button type="button" class="srp-nav-btn" data-srp-nav="-1" aria-label="上一處"${nav.idx <= 0 ? ' disabled' : ''}>${SRP_ICON.up}</button>
      <button type="button" class="srp-nav-btn" data-srp-nav="1" aria-label="下一處"${nav.idx >= n - 1 ? ' disabled' : ''}>${SRP_ICON.down}</button>
      <button type="button" class="srp-nav-back" data-srp-back>回結果</button>
      <button type="button" class="srp-nav-btn" data-srp-nav-close aria-label="關閉這條導覽">${SRP_ICON.close}</button>`;
    bar.hidden = false;
    document.body.classList.add('srp-nav-on');
  }

  function srpHideNav() {
    const bar = $('srpNav');
    if (bar) { bar.hidden = true; bar.innerHTML = ''; }
    document.body.classList.remove('srp-nav-on');
  }

  /** 回到結果頁（不重新搜尋）。 */
  function srpBackToResults() {
    if (!srp.data) return;
    const sel = $('searchFolderSelect');
    if (sel && sel.value !== srp.folder) { sel.value = srp.folder; syncSearchThisPageBtn(); }
    const input = $('globalSearchInput'); if (input) input.value = srp.data.query || '';
    openSearchView(srp.data, { restore: true });
  }

  /** Esc：回剛才讀的經文；沒有就回首頁。 */
  function srpEscape() {
    const back = srp.returnTo;
    if (back) openFile(back);
    else goHome();
  }

  function srpRunSearch(q, folder) {
    q = String(q || '').trim();
    if (!q) return;
    const input = $('globalSearchInput'); if (input) input.value = q;
    const sel = $('searchFolderSelect');
    if (sel && folder !== undefined) {
      sel.value = folder;
      if (sel.value !== folder) sel.value = '';
      state.searchScopeBeforeThisPage = '';
      syncSearchThisPageBtn();
    }
    if (sel && sel.value === '__CURRENT_FILE__') { sel.value = ''; syncSearchThisPageBtn(); }
    srpPushUrl(q);
    performGlobalSearch(q, { page: true });
  }

  function setupSearchView() {
    const root = $('searchView');
    if (root) {
      // 桌機滑鼠停在一處上（或用鍵盤移到上面）：先量好整段高度，CSS 再平滑展開
      root.addEventListener('pointerover', (e) => {
        if (e.pointerType && e.pointerType !== 'mouse') return;
        const hit = e.target.closest && e.target.closest('.srp-hit');
        if (hit && !hit.contains(e.relatedTarget)) srpPrepExpand(hit);
      });
      root.addEventListener('focusin', (e) => {
        if (e.target.classList && e.target.classList.contains('srp-hit')) srpPrepExpand(e.target);
      });
      // 視窗寬度或字級改了，哪幾段被截掉也會變：重新量
      let clipTimer = 0;
      window.addEventListener('resize', () => {
        clearTimeout(clipTimer);
        clipTimer = setTimeout(() => {
          if (!srp.visible) return;
          const list = $('srpList');
          if (!list) return;
          list.querySelectorAll('.srp-tx[data-ck]').forEach(el => { el.removeAttribute('data-ck'); el.classList.remove('clip'); });
          srpMarkClip(list);
        }, 200);
      });
      root.addEventListener('click', (e) => {
        const t = e.target.closest && e.target.closest('.srp-hit,[data-srp-expand],[data-srp-load-more],[data-srp-file-all],[data-srp-folder],[data-srp-close],[data-srp-mode],[data-srp-density],[data-srp-collapse-all],[data-srp-sheet],[data-srp-toggle],[data-srp-open-file],.srp-gh');
        if (!t) return;
        if (t.classList.contains('srp-hit')) { srpOpenHit(t.getAttribute('data-file'), t.getAttribute('data-line')); return; }
        if (t.hasAttribute('data-srp-expand')) { srpExpandGroup(Number(t.getAttribute('data-srp-expand'))); return; }
        if (t.hasAttribute('data-srp-load-more')) { srpLoadMore(); return; }
        if (t.hasAttribute('data-srp-file-all')) { srpLoadFileAll(Number(t.getAttribute('data-srp-file-all'))); return; }
        if (t.hasAttribute('data-srp-folder')) { srpRunSearch(srp.data && srp.data.query, t.getAttribute('data-srp-folder')); return; }
        if (t.hasAttribute('data-srp-close')) { srpEscape(); return; }
        if (t.hasAttribute('data-srp-mode')) { setSearchMode(t.getAttribute('data-srp-mode')); return; }
        if (t.hasAttribute('data-srp-density')) { srpSetDensity(t.getAttribute('data-srp-density')); return; }
        if (t.hasAttribute('data-srp-collapse-all')) { srpSetCollapseAll(!srp.collapseAll); return; }
        if (t.hasAttribute('data-srp-sheet')) { srpOpenSheet(t); return; }
        if (t.hasAttribute('data-srp-open-file')) {
          const g = srp.groups[Number(t.getAttribute('data-srp-open-file'))];
          if (g) srpOpenHit(g.file, srpFirstLine(g));
          return;
        }
        if (t.hasAttribute('data-srp-toggle')) { srpToggleGroup(Number(t.getAttribute('data-srp-toggle'))); return; }
        // 點經名列的空白處或經名，也收合／展開這一部
        if (t.classList.contains('srp-gh')) {
          const sec = t.closest('.srp-group');
          if (sec) srpToggleGroup(Number(sec.getAttribute('data-g')));
        }
      });
      root.addEventListener('submit', (e) => {
        if (e.target.id !== 'srpForm') return;
        e.preventDefault();
        srpRunSearch($('srpInput') && $('srpInput').value);
      });
      root.addEventListener('change', (e) => {
        if (e.target.id === 'srpSort') { setSearchSort(e.target.value); return; }
        if (e.target.id === 'srpScope') srpRunSearch(srp.data && srp.data.query, e.target.value);
      });
      root.addEventListener('keydown', (e) => {
        const tag = (e.target.tagName || '').toLowerCase();
        const typing = tag === 'input' || tag === 'select' || tag === 'textarea';
        if (e.key === 'Escape') {
          if (typing && e.target.value && tag === 'input') return;
          e.preventDefault(); e.stopPropagation(); srpEscape(); return;
        }
        if (typing || e.metaKey || e.ctrlKey || e.altKey) return;
        const hits = Array.from(root.querySelectorAll('.srp-hit')).filter(el => el.offsetParent); // 收合的經不算
        const at = hits.indexOf(document.activeElement);
        const k = e.key;
        if (k === 'ArrowDown' || k === 'j' || k === 'ArrowUp' || k === 'k') {
          if (!hits.length) return;
          e.preventDefault();
          const dir = (k === 'ArrowDown' || k === 'j') ? 1 : -1;
          let next = at < 0 ? 0 : at + dir;
          if (next >= hits.length && srp.rendered < srp.groups.length) {
            srpRenderMore(srp.rendered + SRP_GROUP_BATCH);
            const more = Array.from(root.querySelectorAll('.srp-hit')).filter(el => el.offsetParent);
            if (more[next]) { more[next].focus(); more[next].scrollIntoView({ block: 'nearest' }); }
            return;
          }
          next = Math.max(0, Math.min(hits.length - 1, next));
          hits[next].focus();
          hits[next].scrollIntoView({ block: 'nearest' });
          return;
        }
        if (k === 'n' || k === 'p') {
          e.preventDefault();
          const curSec = document.activeElement && document.activeElement.closest && document.activeElement.closest('.srp-group');
          const cur = curSec ? Number(curSec.getAttribute('data-g')) : -1;
          srpJumpToGroup(Math.max(0, cur + (k === 'n' ? 1 : -1)));
        }
      });
    }
    const box = $('searchResults');
    if (box) {
      box.addEventListener('click', (e) => {
        const j = e.target.closest && e.target.closest('[data-srp-jump]');
        if (j) { srpJumpToGroup(Number(j.getAttribute('data-srp-jump')), { open: true }); return; }
        const o = e.target.closest && e.target.closest('[data-srp-open]');
        if (o && state.lastSearchData) {
          const sel = $('searchFolderSelect');
          if (srp.data === state.lastSearchData) { srpBackToResults(); return; }
          openSearchView(state.lastSearchData, { folder: sel ? sel.value : '' });
        }
      });
    }
    const bar = $('srpNav');
    if (bar) {
      bar.addEventListener('click', (e) => {
        const t = e.target.closest && e.target.closest('[data-srp-nav],[data-srp-back],[data-srp-nav-close]');
        if (!t || !srp.nav) return;
        if (t.hasAttribute('data-srp-back')) { srpBackToResults(); return; }
        if (t.hasAttribute('data-srp-nav-close')) { srp.nav = null; srpHideNav(); return; }
        const step = Number(t.getAttribute('data-srp-nav'));
        const n = srp.nav.idx + step;
        if (n < 0 || n >= srp.nav.lines.length) return;
        srp.nav.idx = n;
        srp.lastFocus = { file: srp.nav.file, line: srp.nav.lines[n] };
        srpNavOpen(srp.nav.lines[n]);
      });
    }
  }

  /** 換排序：重新分組、重畫（保留展開狀態）。 */
  function srpResort() {
    if (!srp.visible || !srp.data) return;
    srp.groups = srpGroupResults(srp.data);
    srp.rendered = 0;
    if (srp.io) { srp.io.disconnect(); srp.io = null; }
    if (srp.spy) { srp.spy.disconnect(); srp.spy = null; }
    renderSearchView();
    srpRenderSidebarToc();
    const content = $('content'); if (content) content.scrollTop = 0;
  }

  function highlightSearchTerm(text, compiledRegexOrQuery, variants) {
    const raw = text == null ? '' : String(text);
    if (!compiledRegexOrQuery) return escHtml(raw);

    let regex;
    if (compiledRegexOrQuery instanceof RegExp) {
      regex = compiledRegexOrQuery;
    } else {
      regex = new RegExp(`(${termRegexSource(String(compiledRegexOrQuery), variants)})`, 'gi');
    }
    // Split the raw text on the (single capturing group) regex: odd indices are
    // matches. Each segment is escaped on its own, so a match can never land
    // inside an HTML entity produced by escaping.
    const parts = raw.split(regex);
    let out = '';
    for (let i = 0; i < parts.length; i++) {
      if (!parts[i]) continue;
      out += (i % 2 === 1) ? `<mark>${escHtml(parts[i])}</mark>` : escHtml(parts[i]);
    }
    return out;
  }


  // 前端透明集合鏡像：定義於上方 LOOSE_TRANSPARENT_RE，與 lib/text.js 透明集合 T 保持一致
  function highlightLooseSnippet(rawSnippet, terms, variants) {
    if (!rawSnippet) return '';
    if (!terms || terms.length === 0) return escHtml(rawSnippet);

    const sv = window.mdSearchVariants;
    const spans = [];
    for (const term of terms) {
      if (!term) continue;
      const cleanTerm = Array.from(term).filter(c => !LOOSE_TRANSPARENT_RE.test(c)).join('');
      const chars = Array.from(cleanTerm);
      if (chars.length === 0) continue;
      if (variants && sv) {
        // 字組比對：字與字之間可夾標點，每個字比對整個簡繁字組
        const re = new RegExp(sv.termPattern(cleanTerm, true), 'gu');
        let m;
        while ((m = re.exec(rawSnippet)) !== null) {
          if (m[0].length === 0) { re.lastIndex++; continue; }
          spans.push({ start: m.index, end: m.index + m[0].length });
        }
        continue;
      }
      const firstChar = chars[0];
      const firstLen = firstChar.length;
      let pos = 0;
      const textLen = rawSnippet.length;

      while (pos < textLen) {
        const start = rawSnippet.indexOf(firstChar, pos);
        if (start === -1) break;

        let idx = start + firstLen;
        let k = 1;
        while (idx < textLen && k < chars.length) {
          const cp = rawSnippet.codePointAt(idx);
          const ch = cp > 0xFFFF ? String.fromCodePoint(cp) : rawSnippet[idx];
          const chLen = ch.length;
          if (LOOSE_TRANSPARENT_RE.test(ch)) {
            idx += chLen;
            continue;
          }
          if (ch === chars[k]) {
            k++;
            idx += chLen;
          } else {
            break;
          }
        }

        if (k === chars.length) {
          spans.push({ start, end: idx });
          pos = idx > start ? idx : start + 1;
        } else {
          pos = start + 1;
        }
      }
    }

    if (spans.length === 0) return escHtml(rawSnippet);

    spans.sort((a, b) => a.start - b.start || a.end - b.end);
    const merged = [];
    for (const s of spans) {
      if (merged.length === 0) {
        merged.push({ start: s.start, end: s.end });
      } else {
        const prev = merged[merged.length - 1];
        if (s.start <= prev.end) {
          prev.end = Math.max(prev.end, s.end);
        } else {
          merged.push({ start: s.start, end: s.end });
        }
      }
    }

    let html = '';
    let lastIdx = 0;
    for (const { start, end } of merged) {
      if (start > lastIdx) {
        html += escHtml(rawSnippet.substring(lastIdx, start));
      }
      html += '<mark>' + escHtml(rawSnippet.substring(start, end)) + '</mark>';
      lastIdx = end;
    }
    if (lastIdx < rawSnippet.length) {
      html += escHtml(rawSnippet.substring(lastIdx));
    }
    return html;
  }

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

  /** 打開側欄（手機為抽屜）並切到指定分頁：files／search／toc… */
  function openSidebarTab(name) {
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
    return fetch(url, opts).then(res => {
      if (!res.ok) throw new Error('HTTP ' + res.status);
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
      if (e.key !== 'Escape' || !state.dictSidebarOpen || state.dictView !== 'entry') return;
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
    if (!_pageSearch) _pageSearch = window.MdwPageSearch.create({ isNarrowView, isVirtualMode, s2tQueryEnabled, safeScrollToElement, scrollToLineVirtual, showToast, state, updateSidebarBackdrop, variantsParam });
    return _pageSearch;
  }
  function openPageSearch(...args) { return pageSearch().openPageSearch(...args); }
  function closePageSearch(...args) { return pageSearch().closePageSearch(...args); }
  function dismissHeaderSearchFor(...args) { return pageSearch().dismissHeaderSearchFor(...args); }
  function doPageSearch(...args) { return pageSearch().doPageSearch(...args); }
  function navigatePageSearch(...args) { return pageSearch().navigatePageSearch(...args); }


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
  function applyTheme(theme, saveToLocalStorage = true, notify = false) {
    document.documentElement.setAttribute('data-theme', theme);
    const select = $('themeSelect');
    if (select) select.value = theme;
    const settingSelect = $('settingThemeSelect');
    if (settingSelect) settingSelect.value = theme;
    updateUserMenuTheme(theme);

    if (saveToLocalStorage) {
      storage.set(STORAGE_KEYS.THEME, theme);
    }
    state.currentTheme = theme;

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
      const themeMap = { 'obsidian-dark': '🌌 夜藍 Night', 'obsidian-light': '🌫️ 霧灰 Mist', 'paper': '📜 素紙 Paper', 'moon': '🌕 月白 Moon', 'bamboo': '🎋 竹青 Bamboo', 'solarized': '🌿 苔夜 Moss', 'zen': '🍵 禪風 Zen', 'gruvbox': '🍂 Gruvbox' };
      showToast(`🎨 已切換閱讀主題為「${themeMap[theme] || theme}」`, 'info');
    }
  }

  // ═══════════════════════════════════════════════════════════
  // §13 FONT SIZE
  // ═══════════════════════════════════════════════════════════

  function applyFontSize(size, saveToLocalStorage = true) {
    size = Math.max(12, Math.min(32, size));
    state.fontSize = size;

    // Capture the reader's top line BEFORE the reflow; the font change rewrites
    // rendered line height, which invalidates the virtual-scroll px-per-line
    // calibration and would otherwise drift to the wrong heading.
    const topAnchor = isVirtualMode() ? captureTopAnchor() : null;

    document.documentElement.style.setProperty('--content-font-size', size + 'px');

    // Default base is configured by admin in settings (default 16px)
    const defaultBase = state.defaultFontSize || 16;
    const delta = size - defaultBase;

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
      .catch(err => log.warn('重新渲染失敗', err));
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
  // §14b LIBRARY SYNC（書籤與歷程跨裝置同步）
  //
  // 本機 localStorage 永遠是第一手資料（離線可用）。登入後，異動以「路徑 + 時間戳」
  // 逐筆送到伺服器，並拉回其他裝置的異動；規則見 library-sync.js（時間戳大者勝，刪除留墓碑）。
  // 中繼資料（meta）：uid 這份本機資料屬於誰、cursor 上次拉到的伺服器序號、
  // tb/th 書籤／歷程的墓碑、db/dh 尚未送出的路徑；劃重點以 id 為 key，墓碑 tl、待送出 dl。
  // ═══════════════════════════════════════════════════════════
  const SYNC_URL = '/api/me/sync';
  const SYNC_PUSH_DELAY_MS = 4000;
  // 分頁或分批同步時，下一次請求的間隔（伺服器每人每分鐘最多 60 次）
  const SYNC_MORE_DELAY_MS = 1500;
  // 只是閱讀進度（捲動）造成的異動不急著送：捲動中每次 persist 都會觸發，4 秒一次太頻繁。
  // 頁面隱藏／關閉時 flushLibrarySyncOnHide 會立刻補送，所以拉長不會遺失進度。
  const SYNC_PROGRESS_DELAY_MS = 60000;
  const SYNC_PULL_MIN_GAP_MS = 20000;
  const SYNC_POLL_MS = 90000;
  const SYNC_BEACON_MAX_BYTES = 60000;
  const LibSync = window.MdwLibrarySync;

  const librarySnap = { b: new Map(), h: new Map(), l: new Map() };
  let syncMetaMemory = null; // localStorage 不能用（Safari 私密模式等）時的後備
  const syncRt = { timer: null, inflight: null, lastPullAt: 0, timerDue: 0, user: null, status: 'local', retryAt: 0 };

  function syncMeta() {
    let m = storage.getJson(STORAGE_KEYS.SYNC_META, null) || syncMetaMemory;
    if (!m || typeof m !== 'object') m = {};
    m.tb = m.tb || {}; m.th = m.th || {}; m.db = m.db || {}; m.dh = m.dh || {};
    m.tl = m.tl || {}; m.dl = m.dl || {};
    m.cursor = Number(m.cursor) || 0;
    m.uid = m.uid || null;
    return m;
  }

  function saveSyncMeta(m) {
    syncMetaMemory = m;
    storage.setJson(STORAGE_KEYS.SYNC_META, m);
  }

  function rebuildLibrarySnap() {
    librarySnap.b = new Map((state.bookmarks || []).map(i => [i.filePath, i.ts]));
    librarySnap.h = new Map((state.recentFiles || []).map(i => [i.filePath, i.ts]));
    librarySnap.l = new Map((state.highlights || []).map(i => [i.id, i.ts]));
  }

  const LIBRARY_KINDS = {
    b: { list: () => state.bookmarks, key: 'filePath', storageKey: () => STORAGE_KEYS.BOOKMARKS, tombs: 'tb', dirty: 'db' },
    h: { list: () => state.recentFiles, key: 'filePath', storageKey: () => STORAGE_KEYS.RECENT_FILES, tombs: 'th', dirty: 'dh' },
    l: { list: () => state.highlights, key: 'id', storageKey: () => STORAGE_KEYS.HIGHLIGHTS, tombs: 'tl', dirty: 'dl' }
  };

  /**
   * 把 state.bookmarks（'b'）或 state.recentFiles（'h'）寫回 localStorage，並與上次的快照比對：
   * 新增或時間戳變動的記為待送出，消失的記為墓碑。所有本機異動都經過這裡。
   */
  function persistLibrary(kind, opts) {
    const K = LIBRARY_KINDS[kind];
    const list = K.list() || [];
    const snap = librarySnap[kind];
    const m = syncMeta();
    const tombs = m[K.tombs];
    const dirty = m[K.dirty];
    const now = Date.now();
    const seen = new Set();
    for (const it of list) {
      if (!it.ts) it.ts = now;
      const key = it[K.key];
      seen.add(key);
      if (snap.get(key) !== it.ts) {
        dirty[key] = 1;
        delete tombs[key];
      }
      snap.set(key, it.ts);
    }
    for (const p of Array.from(snap.keys())) {
      if (seen.has(p)) continue;
      snap.delete(p);
      tombs[p] = Math.max(now, (tombs[p] || 0) + 1);
      dirty[p] = 1;
    }
    storage.setJson(K.storageKey(), list);
    saveSyncMeta(m);
    scheduleLibrarySync(opts && opts.progressOnly ? SYNC_PROGRESS_DELAY_MS : SYNC_PUSH_DELAY_MS);
  }

  function wireFromLocal(kind, path, m) {
    if (kind === 'l') return highlightWireFromLocal(path, m);
    const isB = kind === 'b';
    const list = (isB ? state.bookmarks : state.recentFiles) || [];
    const it = list.find(i => i.filePath === path);
    const tomb = (isB ? m.tb : m.th)[path] || 0;
    if (it && (it.ts || 0) >= tomb) {
      const w = { path, title: it.fileName || '', updatedAt: it.ts };
      w.pct = typeof it.pct === 'number' ? it.pct : null;
      w.line = it.line || null;
      if (isB && it.a) w.a = it.a;
      return w;
    }
    if (tomb) return { path, title: '', updatedAt: tomb, deleted: true };
    return null;
  }

  function highlightWireFromLocal(id, m) {
    const it = (state.highlights || []).find(i => i.id === id);
    const tomb = m.tl[id] || 0;
    if (it && (it.ts || 0) >= tomb) {
      const w = { id, path: it.filePath, updatedAt: it.ts, line: it.line, off: it.off, q: it.q, pre: it.pre || '', suf: it.suf || '', c: it.c };
      if (typeof it.n === 'string' && it.nAt) { w.n = it.n; w.nAt = it.nAt; }
      return w;
    }
    if (tomb) return { id, path: (it && it.filePath) || '-', updatedAt: tomb, deleted: true };
    return null;
  }

  function buildSyncBody(m) {
    const b = [], h = [], l = [];
    for (const p of Object.keys(m.db)) { const w = wireFromLocal('b', p, m); if (w) b.push(w); }
    for (const p of Object.keys(m.dh)) { const w = wireFromLocal('h', p, m); if (w) h.push(w); }
    for (const p of Object.keys(m.dl)) { const w = wireFromLocal('l', p, m); if (w) l.push(w); }
    const cap = LibSync.LIMITS.maxItemsPerRequest;
    const hlCap = window.MdwHighlights ? window.MdwHighlights.LIMITS.maxPerRequest : 200;
    // 依大小分批：三種輪流放，總長超過 maxPushBytes 就停，其餘留待下一批（仍是待送出）
    const budget = LibSync.LIMITS.maxPushBytes || 600 * 1024;
    const out = { cursor: m.cursor, bookmarks: [], history: [], highlights: [] };
    const queues = [[b, out.bookmarks, cap], [h, out.history, cap], [l, out.highlights, hlCap]];
    let bytes = 64;
    let full = false;
    for (let i = 0; !full; i++) {
      let any = false;
      for (const [src, dst, max] of queues) {
        if (i >= src.length || dst.length >= max) continue;
        any = true;
        const size = JSON.stringify(src[i]).length * 3 + 1; // 中文在 UTF-8 最多 3 bytes
        if (bytes + size > budget && (out.bookmarks.length + out.history.length + out.highlights.length) > 0) { full = true; break; }
        bytes += size;
        dst.push(src[i]);
      }
      if (!any) break;
    }
    if (out.bookmarks.length < b.length || out.history.length < h.length || out.highlights.length < l.length) out.partial = true;
    return out;
  }

  function hasPendingSync() {
    const m = syncMeta();
    return Object.keys(m.db).length > 0 || Object.keys(m.dh).length > 0 || Object.keys(m.dl).length > 0;
  }

  function scheduleLibrarySync(delay = SYNC_PUSH_DELAY_MS) {
    if (!syncRt.user) return;
    const wait = Math.max(delay, syncRt.retryAt - Date.now());
    const due = Date.now() + wait;
    if (syncRt.timer) {
      // 已排程且不會更晚：沿用；若這次需要更早送（例如進度排了 60 秒，之後新增書籤），改排較早的
      if (syncRt.timerDue <= due) return;
      clearTimeout(syncRt.timer);
    }
    syncRt.timerDue = due;
    syncRt.timer = setTimeout(() => { syncRt.timer = null; runLibrarySync('push'); }, wait);
  }

  function setSyncStatus(status) {
    syncRt.status = status;
    renderSyncStatus();
  }

  function renderSyncStatus() {
    const el = $('librarySyncStatus');
    if (!el) return;
    const map = {
      local: ['', false],
      syncing: ['同步中…', true],
      ok: ['已同步到你的帳號', true],
      pending: ['離線中，連線後會自動同步', true],
      error: ['同步暫時失敗，稍後會再試', true]
    };
    const [text, show] = map[syncRt.status] || ['', false];
    el.hidden = !show;
    el.textContent = text;
    el.setAttribute('data-status', syncRt.status);
  }

  function libraryItemFromWire(kind, w) {
    const isB = kind === 'b';
    const fallback = w.path.replace(/^dict:/, '').split('/').pop().replace(/\.md$/i, '');
    const base = { filePath: w.path, fileName: w.title || fallback, ts: w.updatedAt };
    if (isB) {
      base.time = new Date(w.updatedAt).toLocaleDateString(activeLocale());
      if (typeof w.pct === 'number') { base.pct = w.pct; base.line = w.line || null; }
      if (w.a) base.a = w.a;
    } else {
      base.time = new Date(w.updatedAt).toLocaleString(activeLocale(), { month: 'numeric', day: 'numeric', hour: '2-digit', minute: '2-digit' });
      if (typeof w.pct === 'number') { base.pct = w.pct; base.line = w.line || null; }
    }
    return base;
  }

  /** 把伺服器回傳的異動併入本機；回傳是否有變動。 */
  function applyRemoteLibrary(res, m) {
    // 「讀到哪一科」只記在本機：同一個位置從線上更新回來時沿用本機記的字
    const keepWhere = (list, it) => { const old = (list || []).find(i => i.filePath === it.filePath); if (old && old.where && old.line === it.line) it.where = old.where; return it; };
    const mb = LibSync.mergeRemote(state.bookmarks, m.tb, res.bookmarks, { make: w => keepWhere(state.bookmarks, libraryItemFromWire('b', w)) });
    const mh = LibSync.mergeRemote(state.recentFiles, m.th, res.history, { make: w => keepWhere(state.recentFiles, libraryItemFromWire('h', w)), cap: 20 });
    // 劃線的筆記與劃線本身各自比新舊：遠端劃線勝出時，若本機筆記較新就帶上本機的筆記
    const localL = new Map((state.highlights || []).map(h => [h.id, h]));
    const remoteL = (res.highlights || []).map(w => {
      const lh = !w.deleted && localL.get(w.id);
      const nn = lh && HL && HL.mergeNote ? HL.mergeNote(lh, w) : null;
      return nn ? Object.assign({}, w, nn) : w;
    });
    const ml = LibSync.mergeRemote(state.highlights, m.tl, remoteL, { make: highlightFromWire, localKey: 'id', wireKey: 'id' });
    if (mb.changed) { state.bookmarks = mb.list; m.tb = mb.tombs; }
    if (mh.changed) { state.recentFiles = mh.list; m.th = mh.tombs; }
    if (ml.changed) { state.highlights = ml.list; m.tl = ml.tombs; }
    // 劃線本身沒被取代（本機較新或一樣），但遠端的筆記較新：只更新筆記
    let notes = false;
    const byId = new Map((state.highlights || []).map(h => [h.id, h]));
    for (const w of remoteL) {
      if (w.deleted || typeof w.n !== 'string') continue;
      const h = byId.get(w.id);
      if (h && (w.nAt || 0) > (h.nAt || 0)) { h.n = w.n; h.nAt = w.nAt; notes = true; }
    }
    return mb.changed || mh.changed || ml.changed || notes;
  }

  /** 跨裝置的「繼續閱讀」：其他裝置讀得比較新時，以歷程第一筆為準（沒有捲動位置，用行號）。 */
  function adoptNewestHistoryAsResume() {
    const top = (state.recentFiles || [])[0];
    if (!top) return;
    const last = storage.getJson(STORAGE_KEYS.LAST_READ_PROGRESS, null);
    if (last && last.filePath === top.filePath) return;
    if (last && (last.timestamp || 0) >= (top.ts || 0)) return;
    storage.setJson(STORAGE_KEYS.LAST_READ_PROGRESS, { filePath: top.filePath, line: top.line || null, timestamp: top.ts || Date.now() });
  }

  function refreshLibraryUi() {
    rebuildLibrarySnap();
    ensureBookmarksForHighlights();
    renderBookmarksList();
    renderRecentFilesList();
    if (state.currentFile) updateBookmarkButtonUI(state.currentFile);
    scheduleHighlightPaint();
  }

  function runLibrarySync(reason) {
    if (!syncRt.user) return Promise.resolve(false);
    if (syncRt.inflight) return syncRt.inflight;
    syncRt.inflight = (async () => {
      try {
        const m0 = syncMeta();
        const body = buildSyncBody(m0);
        const partial = !!body.partial;
        delete body.partial;
        const sent = {
          b: Object.fromEntries(body.bookmarks.map(w => [w.path, w.updatedAt])),
          h: Object.fromEntries(body.history.map(w => [w.path, w.updatedAt])),
          l: Object.fromEntries(body.highlights.map(w => [w.id, w.updatedAt]))
        };
        setSyncStatus('syncing');
        const r = await accountApi(SYNC_URL, { method: 'POST', body });
        if (r.status === 401) { syncRt.user = null; setSyncStatus('local'); return false; }
        if (r.status === 429) {
          syncRt.retryAt = Date.now() + (Number(r.data.retryAfter) || 30) * 1000;
          setSyncStatus('error');
          scheduleLibrarySync(30000);
          return false;
        }
        if (!r.ok) {
          setSyncStatus(r.status === 0 ? 'pending' : 'error');
          if (hasPendingSync()) scheduleLibrarySync(30000);
          return false;
        }
        syncRt.retryAt = 0;
        const m = syncMeta();
        // 送出期間若又改過同一筆，保留待送出狀態
        for (const [kind, dirty, tombs] of [['b', m.db, m.tb], ['h', m.dh, m.th], ['l', m.dl, m.tl]]) {
          for (const p of Object.keys(sent[kind])) {
            const cur = Math.max(librarySnap[kind].get(p) || 0, tombs[p] || 0);
            if (cur === sent[kind][p]) delete dirty[p];
          }
        }
        const changed = applyRemoteLibrary(r.data, m);
        m.cursor = r.data.cursor;
        m.uid = syncRt.user.id;
        m.tb = LibSync.pruneTombs(m.tb, Date.now());
        m.th = LibSync.pruneTombs(m.th, Date.now());
        m.tl = LibSync.pruneTombs(m.tl, Date.now());
        if (changed) {
          storage.setJson(STORAGE_KEYS.BOOKMARKS, state.bookmarks);
          storage.setJson(STORAGE_KEYS.RECENT_FILES, state.recentFiles);
          storage.setJson(STORAGE_KEYS.HIGHLIGHTS, state.highlights);
          adoptNewestHistoryAsResume();
        }
        saveSyncMeta(m);
        if (changed) refreshLibraryUi();
        syncRt.lastPullAt = Date.now();
        setSyncStatus('ok');
        // 伺服器還有下一頁、或這次只送了一部分：稍後接著同步；否則照常（進度類異動等久一點再送）
        if (r.data.more || partial) scheduleLibrarySync(SYNC_MORE_DELAY_MS);
        else if (hasPendingSync()) scheduleLibrarySync(SYNC_PROGRESS_DELAY_MS);
        return true;
      } catch (err) {
        log.warn('library sync failed', err);
        setSyncStatus('error');
        return false;
      } finally {
        syncRt.inflight = null;
      }
    })();
    return syncRt.inflight;
  }

  /** 頁面要被隱藏或關閉：用 sendBeacon（不行就 keepalive fetch）把待送出的異動送出去。 */
  function flushLibrarySyncOnHide() {
    if (!syncRt.user || !hasPendingSync()) return;
    const pb = buildSyncBody(syncMeta());
    delete pb.partial;
    const payload = JSON.stringify(pb);
    try {
      if (navigator.sendBeacon && payload.length < SYNC_BEACON_MAX_BYTES) {
        if (navigator.sendBeacon(SYNC_URL, new Blob([payload], { type: 'application/json' }))) return;
      }
    } catch (_) { /* 退回 fetch */ }
    try {
      if (payload.length < SYNC_BEACON_MAX_BYTES) {
        fetch(SYNC_URL, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: payload, credentials: 'same-origin', keepalive: true }).catch(() => {});
      }
    } catch (_) { /* 放棄；下次開啟會再送 */ }
  }

  function pullLibraryIfStale() {
    if (!syncRt.user || document.visibilityState === 'hidden') return;
    if (Date.now() - syncRt.lastPullAt < SYNC_PULL_MIN_GAP_MS) return;
    runLibrarySync('pull');
  }

  /** 登入狀態改變時由 setAccountUser 呼叫。 */
  function onLibraryAccountChange(user) {
    if (!LibSync) return;
    const prev = syncRt.user;
    syncRt.user = user && !state.isSingleUser ? user : null;
    if (!syncRt.user) { setSyncStatus('local'); return; }
    if (prev && prev.id === syncRt.user.id) return;
    const m = syncMeta();
    if (m.uid && m.uid !== syncRt.user.id) {
      // 這份本機資料屬於別人（同一台電腦換帳號登入）：不可併進新帳號，直接清掉
      clearLocalLibrary();
    }
    const m2 = syncMeta();
    if (!m2.uid) {
      // 第一次登入：把這台裝置原有的書籤與歷程全部標記為待送出，與帳號上的資料合併
      m2.cursor = 0;
      for (const i of state.bookmarks || []) { if (!i.ts) i.ts = Date.now(); m2.db[i.filePath] = 1; }
      for (const i of state.recentFiles || []) { if (!i.ts) i.ts = Date.now(); m2.dh[i.filePath] = 1; }
      for (const i of state.highlights || []) { if (!i.ts) i.ts = Date.now(); m2.dl[i.id] = 1; }
      storage.setJson(STORAGE_KEYS.BOOKMARKS, state.bookmarks);
      storage.setJson(STORAGE_KEYS.RECENT_FILES, state.recentFiles);
      storage.setJson(STORAGE_KEYS.HIGHLIGHTS, state.highlights);
    }
    m2.uid = syncRt.user.id;
    saveSyncMeta(m2);
    rebuildLibrarySnap();
    runLibrarySync('login');
  }

  function clearLocalLibrary() {
    state.bookmarks = [];
    state.recentFiles = [];
    state.highlights = [];
    storage.remove(STORAGE_KEYS.BOOKMARKS);
    storage.remove(STORAGE_KEYS.RECENT_FILES);
    storage.remove(STORAGE_KEYS.HIGHLIGHTS);
    storage.remove(STORAGE_KEYS.HIGHLIGHTS_LOST);
    storage.remove(STORAGE_KEYS.LAST_READ_PROGRESS);
    storage.remove(STORAGE_KEYS.SYNC_META);
    syncMetaMemory = null;
    refreshLibraryUi();
  }

  /**
   * 登出前：先把異動送上伺服器。成功才清掉本機的書籤與歷程（資料已安全在帳號上）；
   * 送不出去就保留本機資料，不會遺失。回傳是否已清除。
   */
  async function finishLibrarySyncBeforeLogout() {
    if (!syncRt.user) return false;
    if (syncRt.timer) { clearTimeout(syncRt.timer); syncRt.timer = null; }
    if (syncRt.inflight) await syncRt.inflight;
    let ok = true;
    if (hasPendingSync()) ok = await runLibrarySync('logout');
    if (ok && hasPendingSync()) ok = false;
    if (ok) clearLocalLibrary();
    return ok;
  }

  function setupLibrarySync() {
    rebuildLibrarySnap();
    document.addEventListener('visibilitychange', () => {
      if (document.visibilityState === 'hidden') flushLibrarySyncOnHide();
      else pullLibraryIfStale();
    });
    window.addEventListener('pagehide', flushLibrarySyncOnHide);
    window.addEventListener('online', () => runLibrarySync('online'));
    window.addEventListener('offline', () => { if (syncRt.user && hasPendingSync()) setSyncStatus('pending'); });
    setInterval(pullLibraryIfStale, SYNC_POLL_MS);
    // 同一個瀏覽器的其他分頁改了資料：重新讀取並重畫（storage 事件只在「其他」分頁觸發）
    window.addEventListener('storage', (e) => {
      if (e.key !== null && ![STORAGE_KEYS.BOOKMARKS, STORAGE_KEYS.RECENT_FILES, STORAGE_KEYS.HIGHLIGHTS, STORAGE_KEYS.SYNC_META].includes(e.key)) return;
      state.bookmarks = safeJsonParse(STORAGE_KEYS.BOOKMARKS, []);
      state.recentFiles = safeJsonParse(STORAGE_KEYS.RECENT_FILES, []);
      state.highlights = safeJsonParse(STORAGE_KEYS.HIGHLIGHTS, []);
      refreshLibraryUi();
    });
  }

  // ═══════════════════════════════════════════════════════════
  // §15 RECENT FILES (Top 20)
  // ═══════════════════════════════════════════════════════════
  function addRecentFile(filePath, title) {
    if (!filePath) return;
    const cleanPath = filePath.startsWith('dict:') ? filePath.slice(5) : filePath;
    const fileName = title || cleanPath.split('/').pop().replace(/\.md$/, '');
    let list = state.recentFiles || [];
    const prev = list.find(item => item.filePath === filePath);
    list = list.filter(item => item.filePath !== filePath);
    const entry = {
      filePath,
      fileName,
      time: new Date().toLocaleString(activeLocale(), { month: 'numeric', day: 'numeric', hour: '2-digit', minute: '2-digit' }),
      ts: Date.now()
    };
    // 沿用上次讀到的位置，直到這次捲動後由 saveReadProgress 更新
    if (prev && typeof prev.pct === 'number') { entry.pct = prev.pct; entry.line = prev.line || null; }
    list.unshift(entry);
    if (list.length > 20) {
      // 超過 20 筆被擠掉的舊紀錄不算「刪除」，不要同步成墓碑
      for (const dropped of list.slice(20)) librarySnap.h.delete(dropped.filePath);
      list = list.slice(0, 20);
    }
    state.recentFiles = list;
    persistLibrary('h');
    renderRecentFilesList();
  }

  /** 目前開著的這一篇、第 line 行的閱讀位置定位資料；大檔（分段載入）或取不到時回傳 null。 */
  function readingAnchorForLine(filePath, line) {
    if (!HL || !line || filePath !== state.currentFile || isVirtualMode()) return null;
    const body = $('markdownBody');
    if (!body) return null;
    const idx = buildHighlightTextIndex(body);
    // 簡體顯示時文字節點可能被切開，不記
    if (idx.conv || !idx.text) return null;
    return HL.makeReadingAnchor(idx.text, idx.lineStarts, line);
  }

  /**
   * 開啟檔案前要跳到 line 時：若這個行號正是某本書籤記的位置、且帶有定位文字，
   * 就用文字在目前的經文裡重新找，經文改過行數或標點時仍回到原處。找不到沿用原行號。
   */
  function resolveBookmarkLine(filePath, line) {
    try {
      if (!HL || !line) return line;
      const bm = (state.bookmarks || []).find(b => b.filePath === filePath);
      if (!bm || !bm.a || bm.line !== line || isVirtualMode()) return line;
      const body = $('markdownBody');
      if (!body) return line;
      const idx = buildHighlightTextIndex(body);
      if (idx.conv || !idx.text) return line;
      const found = HL.resolveReadingLine(idx.text, idx.lineStarts, bm, bm.a);
      if (found && found !== line) log.info(`書籤位置已依文字重新定位：第 ${line} 行 → 第 ${found} 行`);
      return found || line;
    } catch (_) { return line; }
  }

  /**
   * 目前讀到哪一科／哪一節（2026-12-02 審計 #15）：書籤與歷程上寫「讀到 丙二 跡門正說」，比百分比好認。
   * 有科判用科判，沒有就用畫面頂端之前最近的標題；都沒有回傳空字串。只記在本機（不隨帳號同步）。
   */
  function readingSectionLabel() {
    try {
      const K = window.MdwKepan && window.MdwKepan._state;
      if (K && K.N && K.hereId && K.N[K.hereId] && document.body.classList.contains('has-kepan')) {
        const n = K.N[K.hereId];
        return `${n.m} ${String(n.t || '').replace(/[（(〔【［\[]分[^）)〕】］\]]*[）)〕】］\]]\s*$/, '')}`.slice(0, 40);
      }
      const content = $('content'), body = $('markdownBody');
      if (!content || !body) return '';
      const top = content.getBoundingClientRect().top + 8;
      let best = '';
      for (const h of body.querySelectorAll('h1, h2, h3, h4, h5, h6')) {
        if (h.getBoundingClientRect().top > top) break;
        best = h.textContent.trim();
      }
      return best.slice(0, 40);
    } catch (_) { return ''; }
  }

  /** 把目前讀到的位置（百分比、行號）記在最近閱讀那一筆上，給「書籤與歷程」顯示與跳回。 */
  function updateRecentProgress(filePath, pct, line) {
    const where = readingSectionLabel();
    const bm = (state.bookmarks || []).find(i => i.filePath === filePath);
    if (bm && where && bm.where !== where) {
      bm.where = where;
      if (bm.pct === pct && bm.line === (line || null)) { persistLibrary('b', { progressOnly: true }); if (isLibraryOpen() && libraryUi.tab === 'bookmarks') renderLibrary(); }
    }
    if (bm && !(bm.pct === pct && bm.line === (line || null))) {
      bm.pct = pct;
      bm.line = line || null;
      // 記下這一行開頭的字，經文日後修改（含改標點）時用來找回位置
      const a = readingAnchorForLine(filePath, line);
      if (a) bm.a = a; else delete bm.a;
      bm.ts = Date.now();
      persistLibrary('b', { progressOnly: true });
      if (isLibraryOpen() && libraryUi.tab === 'bookmarks') renderLibrary();
    }
    const item = (state.recentFiles || []).find(i => i.filePath === filePath);
    if (!item) return;
    if (where && item.where !== where) {
      item.where = where;
      if (item.pct === pct && item.line === line) { persistLibrary('h', { progressOnly: true }); if (isLibraryOpen() && libraryUi.tab === 'recent') renderLibrary(); }
    }
    if (item.pct === pct && item.line === line) return;
    item.pct = pct;
    item.line = line || null;
    item.ts = Date.now();
    persistLibrary('h', { progressOnly: true });
    if (isLibraryOpen() && libraryUi.tab === 'recent') renderLibrary();
  }

  /** 歷程有變動時，若「書籤與歷程」抽屜開著就重畫。 */
  function renderRecentFilesList() {
    if (isLibraryOpen()) renderLibrary();
    // 首頁開著時（例如登入後同步回來），「繼續閱讀」跟著更新
    if (!state.currentFile) renderHomeContinue();
  }

  // ═══════════════════════════════════════════════════════════
  // §16 TOAST NOTIFICATIONS → 已搬到 toast.js（2026-12）
  // ═══════════════════════════════════════════════════════════
  // 這裡只留轉接，全站呼叫 showToast() 的地方不用改。
  const TOAST_ACTION_MIN_MS = window.MdwToast.TOAST_ACTION_MIN_MS;
  function showToast(msg, type, duration, opts) { return window.MdwToast.showToast(msg, type, duration, opts); }
  function layoutToastStack() { return window.MdwToast.layoutToastStack(); }


  // ═══════════════════════════════════════════════════════════
  // §17 BOOKMARKS (localStorage)
  // ═══════════════════════════════════════════════════════════
  function toggleBookmark(filePath, title) {
    if (!filePath) {
      showToast('⚠️ 請先開啟一本經文檔案', 'warning');
      return false;
    }
    const fileName = title || filePath.split('/').pop().replace(/\.md$/, '');
    let list = state.bookmarks || [];
    const idx = list.findIndex(item => item.filePath === filePath);
    let isBookmarked = false;

    if (idx >= 0) {
      if (!confirmRemoveBookmarkHighlights([filePath])) return true;
      list.splice(idx, 1);
      removeHighlightsOfFiles([filePath]);
      isBookmarked = false;
      showToast('🗑️ 已從書籤移除', 'success');
    } else {
      const seen = (state.recentFiles || []).find(r => r.filePath === filePath);
      const entry = {
        filePath,
        fileName,
        time: new Date().toLocaleDateString(activeLocale()),
        ts: Date.now()
      };
      // 加書籤時帶入目前已讀的位置
      if (seen && typeof seen.pct === 'number') { entry.pct = seen.pct; entry.line = seen.line || null; }
      list.unshift(entry);
      isBookmarked = true;
      showToast('已新增至書籤', 'success');
    }

    state.bookmarks = list;
    persistLibrary('b');
    renderBookmarksList();
    updateBookmarkButtonUI(filePath);
    return isBookmarked;
  }

  function updateBookmarkButtonUI(filePath) {
    if (filePath === state.currentFile) updateReaderFooterFav(filePath);
    const btn = $('bookmarkBtn');
    const lbl = $('bookmarkLabel');
    if (!btn) return;

    const list = state.bookmarks || [];
    const isBookmarked = list.some(item => item.filePath === filePath);

    if (isBookmarked) {
      btn.classList.add('bookmarked');
      btn.setAttribute('aria-pressed', 'true');
      if (lbl) lbl.textContent = '已加書籤';
      btn.title = '取消書籤';
    } else {
      btn.classList.remove('bookmarked');
      btn.setAttribute('aria-pressed', 'false');
      if (lbl) lbl.textContent = '加書籤';
      btn.title = '加入書籤與最愛';
    }
  }

  /** 書籤有變動時更新選單上的書籤數，抽屜開著就重畫。 */
  function renderBookmarksList() {
    if (isLibraryOpen()) renderLibrary();
    updateLibraryCount();
  }

  // ═══════════════════════════════════════════════════════════
  // §17b HIGHLIGHTS（劃重點：朱筆底線，隸屬書籤）
  //
  // 選取經文 → 選字彈窗的色點 → 在字下畫一條有色細線。每處劃線一筆，存在
  // state.highlights（localStorage，登入後隨書籤同步，見 §14b 的 'l'），並一定掛在
  // 一個書籤下：劃線時檔案還不是書籤就自動加入；移除書籤會一併刪掉劃線。
  //
  // 畫線用 CSS Custom Highlight API（CSS.highlights + ::highlight()），不改動 DOM，
  // 所以不影響繁簡轉換、虛擬捲動與頁內搜尋。位置由 highlights.js 依「行號＋原文＋
  // 前後文」找回；經文改版後找到新位置就悄悄更新，找不到就標「找不到原處」，不刪資料。
  // ═══════════════════════════════════════════════════════════
  const HL = window.MdwHighlights;
  const HL_COLOR_NAMES = { r: '朱', y: '黃', g: '綠', b: '藍' };
  const HL_PAINT_DELAY_MS = 150;
  const HL_FLASH_MS = 1600;
  const hlRt = {
    painted: [],          // [{ id, range }] 目前畫在畫面上的劃線
    timer: null,
    observer: null,
    observed: null,
    flashId: null,
    lost: safeJsonParse(STORAGE_KEYS.HIGHLIGHTS_LOST, {}) || {}
  };
  // 點已劃線處時叫出的彈窗；由 setupSelectionPopup 提供（共用選字彈窗）
  let hlShowEditPopup = null;

  function hlSupported() {
    return !!(window.CSS && CSS.highlights && typeof window.Highlight === 'function');
  }

  function highlightFromWire(w) {
    const h = { id: w.id, filePath: w.path, line: w.line, off: w.off, q: w.q, pre: w.pre || '', suf: w.suf || '', c: w.c, ts: w.updatedAt };
    if (typeof w.n === 'string') { h.n = w.n; h.nAt = w.nAt || w.updatedAt; }
    return h;
  }

  function highlightsOf(filePath) {
    return (state.highlights || []).filter(h => h.filePath === filePath)
      .sort((a, b) => (a.line - b.line) || ((a.off || 0) - (b.off || 0)));
  }

  function isHighlightLost(id) {
    return !!hlRt.lost[id];
  }

  function saveHighlightLost() {
    storage.setJson(STORAGE_KEYS.HIGHLIGHTS_LOST, hlRt.lost);
  }

  /** 主樹已載入、且檔案不在其中（辭典條目不判斷）。 */
  function isLibraryFileMissing(filePath) {
    if (!filePath || filePath.startsWith('dict:')) return false;
    const set = state.treeFileSet;
    return !!(set && set.size && !set.has(filePath));
  }

  function makeBookmarkEntry(filePath, title) {
    const fileName = title || filePath.replace(/^dict:/, '').split('/').pop().replace(/\.md$/i, '');
    const entry = { filePath, fileName, time: new Date().toLocaleDateString(activeLocale()), ts: Date.now() };
    const seen = (state.recentFiles || []).find(r => r.filePath === filePath);
    if (seen && typeof seen.pct === 'number') { entry.pct = seen.pct; entry.line = seen.line || null; }
    return entry;
  }

  /** 劃線一定掛在書籤下：有劃線、卻沒有書籤的檔案補上書籤（例如另一台裝置同步過來）。 */
  function ensureBookmarksForHighlights() {
    const have = new Set((state.bookmarks || []).map(b => b.filePath));
    const tombs = syncMeta().tb;
    const newest = new Map();
    for (const h of state.highlights || []) {
      newest.set(h.filePath, Math.max(newest.get(h.filePath) || 0, h.ts || 0));
    }
    let added = false;
    for (const [fp, ts] of newest) {
      if (have.has(fp)) continue;
      // 書籤是在這些劃線之後才刪的：劃線的刪除也會跟著同步過來，不要把書籤救回來
      if ((tombs[fp] || 0) > ts) continue;
      state.bookmarks = state.bookmarks || [];
      state.bookmarks.unshift(makeBookmarkEntry(fp));
      added = true;
    }
    if (added) persistLibrary('b');
    return added;
  }

  function confirmRemoveBookmarkHighlights(filePaths) {
    const set = new Set(filePaths);
    const n = (state.highlights || []).filter(h => set.has(h.filePath)).length;
    if (!n) return true;
    return confirm(`這個書籤下有 ${n} 處劃線，移除書籤會一併刪除。確定要移除嗎？`);
  }

  function removeHighlightsOfFiles(filePaths) {
    const set = new Set(filePaths);
    const before = (state.highlights || []).length;
    state.highlights = (state.highlights || []).filter(h => {
      if (!set.has(h.filePath)) return true;
      delete hlRt.lost[h.id];
      return false;
    });
    if (state.highlights.length !== before) {
      persistLibrary('l');
      saveHighlightLost();
      scheduleHighlightPaint();
    }
  }

  /**
   * 書籤指向的檔案不在文庫了：用同檔名或同經號找到唯一的新位置就搬過去（劃線一起搬）；
   * 找不到就保留原樣，抽屜裡標「此文件已不在文庫」。
   */
  function reconcileMovedLibraryFiles() {
    if (!HL || !state.treeFileSet || !state.treeFileSet.size) return;
    const files = Array.from(state.treeFileSet);
    const now = Date.now();
    let changedB = false;
    let changedL = false;
    const paths = new Set((state.bookmarks || []).map(b => b.filePath).concat((state.highlights || []).map(h => h.filePath)));
    for (const oldPath of paths) {
      if (!isLibraryFileMissing(oldPath)) continue;
      const target = HL.findMovedFile(oldPath, files);
      if (!target) continue;
      const bm = (state.bookmarks || []).find(b => b.filePath === oldPath);
      const already = (state.bookmarks || []).some(b => b.filePath === target);
      if (bm) {
        if (already) state.bookmarks = state.bookmarks.filter(b => b !== bm);
        else { bm.filePath = target; bm.ts = now; }
        changedB = true;
      }
      for (const h of state.highlights || []) {
        if (h.filePath === oldPath) { h.filePath = target; h.ts = now; changedL = true; }
      }
      log.info(`書籤檔案已搬移：${oldPath} → ${target}`);
    }
    if (changedB) persistLibrary('b');
    if (changedL) persistLibrary('l');
    if (changedB || changedL || isLibraryOpen()) renderBookmarksList();
  }

  // ── 內文的文字索引：所有文字節點依序接起來（原文），並記下每一行的起點 ──
  function buildHighlightTextIndex(body) {
    const ds = window.mdDisplayScript;
    const conv = !!(ds && ds.isActive());
    const nodes = [];
    const nodeIndex = new Map();
    const lineStarts = [];
    let text = '';
    let lastLine = 0;
    const walker = document.createTreeWalker(body, NodeFilter.SHOW_ELEMENT | NodeFilter.SHOW_TEXT, {
      acceptNode(n) {
        if (n.nodeType === 3) return NodeFilter.FILTER_ACCEPT;
        const tag = n.tagName;
        if (tag === 'SCRIPT' || tag === 'STYLE' || tag === 'svg' || tag === 'SVG') return NodeFilter.FILTER_REJECT;
        if (n.classList.contains('mermaid-container') || n.classList.contains('katex-mathml')) return NodeFilter.FILTER_REJECT;
        return n.classList.contains('line-anchor') ? NodeFilter.FILTER_ACCEPT : NodeFilter.FILTER_SKIP;
      }
    });
    let n;
    while ((n = walker.nextNode())) {
      if (n.nodeType === 1) {
        const line = parseInt(n.getAttribute('data-line'), 10);
        if (line > lastLine) { lineStarts.push({ line, pos: text.length }); lastLine = line; }
        continue;
      }
      const orig = conv ? ds.originalText(n) : n.data;
      if (!orig.length) continue;
      nodeIndex.set(n, nodes.length);
      nodes.push({ n, pos: text.length, len: orig.length, dlen: n.data.length });
      text += orig;
    }
    return { text, nodes, nodeIndex, lineStarts, conv };
  }

  function hlNodeAt(idx, pos) {
    let lo = 0, hi = idx.nodes.length - 1, ans = -1;
    while (lo <= hi) {
      const mid = (lo + hi) >> 1;
      if (idx.nodes[mid].pos <= pos) { ans = mid; lo = mid + 1; } else hi = mid - 1;
    }
    return ans;
  }

  function hlScale(off, from, to) {
    return from === to ? off : Math.round(off * to / Math.max(1, from));
  }

  /** 文字索引的 [s, e) 轉成 DOM Range。 */
  function hlRangeOf(idx, s, e) {
    if (e <= s || !idx.nodes.length) return null;
    const i = hlNodeAt(idx, s);
    const j = hlNodeAt(idx, e - 1);
    if (i < 0 || j < 0) return null;
    const a = idx.nodes[i];
    const b = idx.nodes[j];
    try {
      const r = document.createRange();
      r.setStart(a.n, Math.min(a.dlen, hlScale(s - a.pos, a.len, a.dlen)));
      r.setEnd(b.n, Math.min(b.dlen, hlScale(e - b.pos, b.len, b.dlen)));
      return r;
    } catch (_) {
      return null;
    }
  }

  /** DOM 上的一點（Range 的端點）在文字索引裡的位置。 */
  function hlOffsetOf(idx, container, offset) {
    if (container && container.nodeType === 3 && idx.nodeIndex.has(container)) {
      const nd = idx.nodes[idx.nodeIndex.get(container)];
      return nd.pos + Math.min(nd.len, hlScale(offset, nd.dlen, nd.len));
    }
    // 端點在元素上：取該點之後第一個文字節點的起點
    const probe = document.createRange();
    try { probe.setStart(container, offset); } catch (_) { return null; }
    probe.collapse(true);
    let lo = 0, hi = idx.nodes.length - 1, ans = idx.nodes.length;
    while (lo <= hi) {
      const mid = (lo + hi) >> 1;
      let cmp;
      try { cmp = probe.comparePoint(idx.nodes[mid].n, 0); } catch (_) { cmp = 1; }
      if (cmp >= 0) { ans = mid; hi = mid - 1; } else lo = mid + 1;
    }
    return ans < idx.nodes.length ? idx.nodes[ans].pos : idx.text.length;
  }

  function clearHighlightPaint() {
    hlRt.painted = [];
    renderNoteMarks();
    decorateNoteToc();
    notesChanged();
    if (!hlSupported()) return;
    for (const c of HL.COLORS) setHighlightRanges(c, []);
    nudgeHighlightRepaint();
  }

  // 每個顏色常駐一個 Highlight 物件，更新時 clear()＋add()，而不是每次換一個新物件。
  // 換物件在部分瀏覽器（Safari）只有第一次建立會重畫，之後改色、再劃、刪除都不動。
  const hlObjects = {};
  function setHighlightRanges(color, ranges) {
    if (!hlSupported()) return;
    const name = `mdw-hl-${color}`;
    let h = hlObjects[color];
    if (!h) { h = hlObjects[color] = new Highlight(); }
    h.clear();
    for (const r of ranges) h.add(r);
    if (ranges.length) { if (CSS.highlights.get(name) !== h) CSS.highlights.set(name, h); }
    else CSS.highlights.delete(name);
  }

  // Safari／Firefox 改了 Highlight 內容後不一定重畫：下一個畫面輕推一下內文的圖層，強迫重繪。
  // Chromium 會自己重畫，不需要。
  const HL_NEEDS_NUDGE = typeof navigator !== 'undefined' && !/Chrome\/|Chromium\/|Edg\//.test(navigator.userAgent || '');
  let hlNudgeRaf = 0;
  function nudgeHighlightRepaint() {
    if (!HL_NEEDS_NUDGE || hlNudgeRaf) return;
    hlNudgeRaf = requestAnimationFrame(() => {
      hlNudgeRaf = 0;
      const body = $('markdownBody');
      if (!body) return;
      body.style.opacity = '0.999';
      requestAnimationFrame(() => { body.style.opacity = ''; });
    });
  }

  function ensureHighlightObserver(body) {
    if (!body || hlRt.observed === body || typeof MutationObserver !== 'function') return;
    if (hlRt.observer) hlRt.observer.disconnect();
    // 內文重畫、虛擬捲動載入新段落、繁簡轉換改寫文字，都要重新定位劃線
    hlRt.observer = new MutationObserver(() => { scheduleHighlightPaint(); ttsScheduleRepaint(); });
    hlRt.observer.observe(body, { childList: true, subtree: true, characterData: true });
    hlRt.observed = body;
  }

  function scheduleHighlightPaint(delay = HL_PAINT_DELAY_MS) {
    if (!HL) return;
    if (hlRt.timer) clearTimeout(hlRt.timer);
    hlRt.timer = setTimeout(paintHighlights, delay);
  }

  function paintHighlights() {
    hlRt.timer = null;
    const body = $('markdownBody');
    if (!HL || !body) return;
    ensureHighlightObserver(body);
    const fp = state.currentFile;
    const list = fp ? highlightsOf(fp) : [];
    if (!list.length) {
      clearHighlightPaint();
      updateHighlightLostBar();
      return;
    }
    const idx = buildHighlightTextIndex(body);
    const ls = idx.lineStarts;
    const virtual = isVirtualMode();
    const minLine = ls.length ? ls[0].line : 0;
    const maxLine = ls.length ? ls[ls.length - 1].line : 0;
    // 簡體顯示時，被切開的文字節點可能只剩簡體字，比對結果不足以改寫資料或判定遺失
    const trustworthy = !idx.conv;
    const byColor = {};
    for (const c of HL.COLORS) byColor[c] = [];
    const painted = [];
    let changed = false;
    let lostChanged = false;
    const now = Date.now();
    for (const h of list) {
      // 大檔只載入了一部分：這處劃線所在的段落還沒載入，先不判斷
      if (virtual && (h.line < minLine || h.line > maxLine)) continue;
      const loc = idx.text ? HL.locate(idx.text, h, ls) : null;
      if (!loc) {
        if (trustworthy && idx.text && !hlRt.lost[h.id]) { hlRt.lost[h.id] = 1; lostChanged = true; }
        continue;
      }
      if (hlRt.lost[h.id]) { delete hlRt.lost[h.id]; lostChanged = true; }
      if (trustworthy) {
        const a = HL.makeAnchor(idx.text, loc.s, loc.e, ls);
        if (a && (a.line !== h.line || a.off !== h.off || a.q !== h.q)) {
          Object.assign(h, a, { ts: Math.max(now, (h.ts || 0) + 1) });
          changed = true;
        }
      }
      const range = hlRangeOf(idx, loc.s, loc.e);
      if (!range) continue;
      (byColor[h.c] || byColor[HL.COLORS[0]]).push(range);
      painted.push({ id: h.id, range });
    }
    hlRt.painted = painted;
    for (const c of HL.COLORS) setHighlightRanges(c, byColor[c]);
    nudgeHighlightRepaint();
    if (changed) persistLibrary('l');
    if (lostChanged) { saveHighlightLost(); renderBookmarksList(); }
    updateHighlightLostBar();
    renderNoteMarks();
    decorateNoteToc();
    notesChanged();
    if (hlRt.flashId) flashHighlight(hlRt.flashId);
  }

  function flashHighlight(id) {
    const p = hlRt.painted.find(x => x.id === id);
    if (!p) return;
    hlRt.flashId = null;
    const rect = p.range.getBoundingClientRect();
    const scroller = $('content');
    if (scroller && rect.height && (rect.top < 60 || rect.bottom > window.innerHeight - 40)) {
      scroller.scrollTop += rect.top - window.innerHeight / 3;
    }
    if (!hlSupported()) return;
    CSS.highlights.set('mdw-hl-flash', new Highlight(p.range));
    setTimeout(() => CSS.highlights.delete('mdw-hl-flash'), HL_FLASH_MS);
  }

  /** 這一篇有劃線找不到原處時，在內文上方提示。 */
  function updateHighlightLostBar() {
    const body = $('markdownBody');
    if (!body || !body.parentNode) return;
    let bar = $('hlLostBar');
    const fp = state.currentFile;
    const n = fp ? highlightsOf(fp).filter(h => hlRt.lost[h.id]).length : 0;
    if (!n) { if (bar) bar.hidden = true; return; }
    if (!bar) {
      bar = document.createElement('div');
      bar.id = 'hlLostBar';
      bar.className = 'hl-lost-bar';
      bar.setAttribute('role', 'status');
      bar.innerHTML = '<span class="hl-lost-text"></span><button type="button" class="hl-lost-view">查看</button>';
      bar.querySelector('.hl-lost-view').addEventListener('click', () => {
        if (!state.currentFile) return;
        libraryUi.hlOpen[state.currentFile] = true;
        saveLibraryPrefs();
        openLibrary('bookmarks');
      });
    }
    if (bar.nextSibling !== body) body.parentNode.insertBefore(bar, body);
    bar.querySelector('.hl-lost-text').textContent = `這一篇有 ${n} 處劃線在目前的經文裡找不到原處（經文可能已修改），劃線內容仍保留在書籤裡。`;
    bar.hidden = false;
  }

  /**
   * 以選取的範圍新增一處劃線。與既有劃線重疊時合併成一處（顏色用這次選的）。
   * @returns {string|false} 新劃線的 id；沒有新增時回傳 false
   */
  function createHighlightFromRange(range, color, opts) {
    const fp = state.currentFile;
    const body = $('markdownBody');
    if (!HL || !fp || !body || !range || !body.contains(range.commonAncestorContainer)) return false;
    const idx = buildHighlightTextIndex(body);
    const s0 = hlOffsetOf(idx, range.startContainer, range.startOffset);
    const e0 = hlOffsetOf(idx, range.endContainer, range.endOffset);
    if (s0 == null || e0 == null) return false;
    let t = HL.trimRange(idx.text, s0, e0);
    if (!t) return false;
    // 與這一篇既有的劃線重疊：併成一處
    const merged = [];
    for (const h of highlightsOf(fp)) {
      const loc = HL.locate(idx.text, h, idx.lineStarts);
      if (loc && loc.s < t.e && loc.e > t.s) {
        merged.push(h.id);
        t = { s: Math.min(t.s, loc.s), e: Math.max(t.e, loc.e) };
      }
    }
    if (t.e - t.s > HL.LIMITS.maxQuote) {
      showToast(`一次最多劃 ${HL.LIMITS.maxQuote} 個字，請分段劃線`, 'warning');
      return false;
    }
    const a = HL.makeAnchor(idx.text, t.s, t.e, idx.lineStarts);
    if (!a) return false;
    const c = HL.COLORS.includes(color) ? color : HL.COLORS[0];
    // 被併掉的劃線若有筆記，筆記接到新的這一處（依位置先後，空一行隔開）
    const mergedNotes = (state.highlights || []).filter(h => merged.includes(h.id) && hasNote(h))
      .sort((x, y) => (x.line - y.line) || ((x.off || 0) - (y.off || 0))).map(h => h.n.trim());
    state.highlights = (state.highlights || []).filter(h => !merged.includes(h.id));
    const item = Object.assign({ id: HL.newId(), filePath: fp }, a, { c, ts: Date.now() });
    if (mergedNotes.length) { item.n = HL.cleanNote(mergedNotes.join('\n\n')); item.nAt = item.ts; }
    state.highlights.push(item);
    persistLibrary('l');

    let addedBookmark = false;
    if (!(state.bookmarks || []).some(b => b.filePath === fp)) {
      const titleEl = document.querySelector('#contentHeader .file-title');
      state.bookmarks = state.bookmarks || [];
      state.bookmarks.unshift(makeBookmarkEntry(fp, titleEl ? titleEl.textContent : ''));
      persistLibrary('b');
      updateBookmarkButtonUI(fp);
      addedBookmark = true;
    }
    renderBookmarksList();
    paintHighlights();
    if (!hlSupported()) showToast('已劃線並存入書籤；這個瀏覽器版本無法顯示底線，請更新瀏覽器', 'warning', 4000);
    // 接著直接開筆記框時不跳這則提示（手機上會蓋住編輯框的按鈕；頁首的書籤鈕已變成「已加書籤」）
    else if (addedBookmark && !(opts && opts.quiet)) showToast('已劃線，並把這一篇加入書籤', 'success');
    return item.id;
  }

  function recolorHighlight(id, color) {
    const h = (state.highlights || []).find(x => x.id === id);
    if (!h || !HL.COLORS.includes(color) || h.c === color) return;
    h.c = color;
    h.ts = Math.max(Date.now(), (h.ts || 0) + 1);
    persistLibrary('l');
    renderBookmarksList();
    paintHighlights();
  }

  function removeHighlight(id) {
    const list = state.highlights || [];
    const idx = list.findIndex(h => h.id === id);
    if (idx < 0) return;
    const removed = list[idx];
    state.highlights = list.filter(h => h.id !== id);
    delete hlRt.lost[id];
    saveHighlightLost();
    persistLibrary('l');
    renderBookmarksList();
    paintHighlights();
    // 劃線刪了沒有確認框，所以給一次反悔的機會。
    showToast('已刪除劃線', 'success', TOAST_ACTION_MIN_MS, { action: { label: '復原', onClick: () => {
      if ((state.highlights || []).some(h => h.id === removed.id)) return;
      const next = (state.highlights || []).slice();
      next.splice(Math.min(idx, next.length), 0, removed);
      state.highlights = next;
      persistLibrary('l');
      renderBookmarksList();
      paintHighlights();
      showToast('已復原劃線', 'success');
    } } });
  }

  function copyHighlightText(id) {
    const h = (state.highlights || []).find(x => x.id === id);
    if (!h) return;
    const ds = window.mdDisplayScript;
    const text = isHansDisplay() && ds && ds.isLoaded() ? ds.toContent(h.q) : h.q;
    const ok = () => showToast('已複製劃線文字', 'success');
    if (navigator.clipboard && navigator.clipboard.writeText) {
      navigator.clipboard.writeText(text).then(ok).catch(() => { if (fallbackCopy(text)) ok(); else showToast('❌ 複製失敗', 'error'); });
    } else if (fallbackCopy(text)) ok();
    else showToast('❌ 複製失敗', 'error');
  }

  /** 點在哪一處劃線上（以底線所在的行框判斷，含下方一點空間）。 */
  function highlightAtPoint(x, y) {
    for (const p of hlRt.painted) {
      const rects = p.range.getClientRects();
      for (const r of rects) {
        if (x >= r.left - 1 && x <= r.right + 1 && y >= r.top - 1 && y <= r.bottom + 6) return p;
      }
    }
    return null;
  }

  function openHighlightInReader(id) {
    const h = (state.highlights || []).find(x => x.id === id);
    if (!h) return;
    if (isLibraryFileMissing(h.filePath)) { showToast('此文件已不在文庫', 'warning'); return; }
    closeLibrary(false);
    hlRt.flashId = id;
    if (state.currentFile === h.filePath) {
      scrollToLine(h.line);
      scheduleHighlightPaint(60);
    } else {
      openFile(h.filePath, h.line);
    }
  }

  /** 書籤下的劃線清單（抽屜用）。 */
  function libraryHighlightsHtml(filePath, q) {
    const list = highlightsOf(filePath);
    if (!list.length) return '';
    const matchQ = !!q && list.some(h => highlightMatches(h, q));
    const open = !!libraryUi.hlOpen[filePath] || matchQ;
    const lost = list.filter(h => hlRt.lost[h.id]).length;
    const notes = list.filter(hasNote).length;
    let html = `<button type="button" class="library-hl-toggle" data-hl-toggle="${escHtml(filePath)}" aria-expanded="${open}">`
      + `<span class="library-chevron" aria-hidden="true">${open ? '▾' : '▸'}</span>`
      + `<span>${list.length} 處劃線${notes ? `・${notes} 則筆記` : ''}</span>`
      + (lost ? `<span class="library-hl-lost">${lost} 處找不到原處</span>` : '')
      + `</button>`;
    if (!open) return html;
    html += '<ul class="library-hl-list">';
    for (const h of list) {
      const isLost = !!hlRt.lost[h.id];
      const quote = h.q.length > 80 ? `${h.q.slice(0, 80)}…` : h.q;
      html += `<li class="library-hl-item${isLost ? ' lost' : ''}" data-color="${escHtml(h.c)}">`
        + `<button type="button" class="library-hl-open" data-hl-open="${escHtml(h.id)}" title="${isLost ? '找不到原處：經文可能已修改' : `第 ${h.line} 行`}">`
        + `<span class="library-hl-mark" aria-label="${HL_COLOR_NAMES[h.c] || ''}色"></span>`
        + `<span class="library-hl-quote">${escHtml(quote)}</span>`
        + (isLost ? '<span class="library-hl-lost">找不到原處</span>' : '')
        + `</button>`
        + `<button type="button" class="library-hl-act" data-hl-copy="${escHtml(h.id)}" title="複製劃線文字" aria-label="複製劃線文字">⧉</button>`
        + `<button type="button" class="library-hl-act" data-del-hl="${escHtml(h.id)}" title="刪除這處劃線" aria-label="刪除這處劃線">✕</button>`
        + (hasNote(h)
          ? `<button type="button" class="library-hl-note" data-hl-open="${escHtml(h.id)}" data-no-t2s title="打開這處劃線">`
            + `<span class="library-hl-note-ico" aria-hidden="true">✎</span><span class="library-hl-note-text">${escHtml(h.n.length > 160 ? `${h.n.slice(0, 160)}…` : h.n)}</span></button>`
          : '')
        + `</li>`;
    }
    return html + '</ul>';
  }

  /** 抽屜裡與劃線有關的點擊；處理了就回傳 true。 */
  function handleHighlightLibraryClick(e) {
    const toggle = e.target.closest('[data-hl-toggle]');
    if (toggle) {
      const fp = toggle.getAttribute('data-hl-toggle');
      if (libraryUi.hlOpen[fp]) delete libraryUi.hlOpen[fp];
      else libraryUi.hlOpen[fp] = true;
      saveLibraryPrefs();
      renderLibrary();
      return true;
    }
    const copy = e.target.closest('[data-hl-copy]');
    if (copy) { copyHighlightText(copy.getAttribute('data-hl-copy')); return true; }
    const del = e.target.closest('[data-del-hl]');
    if (del) { removeHighlight(del.getAttribute('data-del-hl')); return true; }
    const open = e.target.closest('[data-hl-open]');
    if (open) { openHighlightInReader(open.getAttribute('data-hl-open')); return true; }
    const missing = e.target.closest('[data-missing-file]');
    if (missing) {
      const fp = missing.getAttribute('data-missing-file');
      if (highlightsOf(fp).length) {
        libraryUi.hlOpen[fp] = true;
        saveLibraryPrefs();
        renderLibrary();
      } else {
        showToast('此文件已不在文庫', 'warning');
      }
      return true;
    }
    return false;
  }

  // ── 個人筆記（掛在劃線上，2026-12-03）──────────────────────────
  // 一處劃線一則筆記：h.n（純文字）、h.nAt（筆記最後修改時間）。隨劃線存在 localStorage、
  // 登入後隨劃線同步；筆記與劃線各自比新舊（HL.mergeNote）。訪客不能寫（有帳號系統的網站）。
  // 畫面：點劃線的彈窗「筆記」→ 手機下方編輯框、桌機就地小卡；有筆記的劃線在頁邊（或劃線尾端）
  // 有一個小圓點；書籤抽屜與大綱也標出筆記。
  const NOTE_MAX = HL ? HL.LIMITS.maxNote : 1000;
  const NOTE_TOTAL_MAX = HL ? HL.LIMITS.maxNotesTotal : 500000;
  const NOTE_TIP_DELAY_MS = 250;
  const NOTE_AUTOSAVE_MS = 800;   // 打字停手多久自動儲存
  const noteUi = { el: null, id: null, mode: 'card', drafts: new Map(), tip: null, tipTimer: null, ro: null, layoutTimer: null, tocKey: '' };

  function hasNote(h) {
    return !!(h && typeof h.n === 'string' && h.n.trim());
  }

  /** 篩選比對：劃線原文或筆記（小寫比對）。 */
  function highlightMatches(h, q) {
    return h.q.toLowerCase().includes(q) || (hasNote(h) && h.n.toLowerCase().includes(q));
  }

  /** 有帳號系統的網站要登入才能寫；單機版（沒有帳號）一律可寫，只存在本機。 */
  function canWriteNotes() {
    return !!state.account.user || !accountsEnabled();
  }

  function askLoginForNotes() {
    showToast('登入後可寫筆記，筆記會同步到你的每一台裝置', 'info', 3500);
    openAccountAuth('login', {});
  }

  function findHighlight(id) {
    return (state.highlights || []).find(x => x.id === id) || null;
  }

  /** 手機與直向平板用下方編輯框；桌機與橫向平板用貼在劃線旁的小卡。 */
  function noteUseSheet() {
    return window.matchMedia('(max-width: 768px), (pointer: coarse) and (orientation: portrait)').matches;
  }

  /**
   * 存一則筆記（空字串＝刪除筆記）。回傳是否成功。
   * 合計字數超過上限時不存（縮短或刪除一律可以）。
   */
  function saveHighlightNote(id, text, opts) {
    const quiet = !!(opts && opts.quiet);
    const h = findHighlight(id);
    if (!h || !HL) return false;
    const n = HL.cleanNote(text);
    const old = typeof h.n === 'string' ? h.n : '';
    if (n === old.trim()) return true;
    if (!n && !hasNote(h)) return true;
    const total = HL.notesTotal(state.highlights) - HL.noteLength(old) + HL.noteLength(n);
    if (HL.noteLength(n) > HL.noteLength(old) && total > NOTE_TOTAL_MAX) {
      if (quiet && noteUi.capWarned === id) return false;
      noteUi.capWarned = id;
      showToast(`筆記合計已達上限 ${NOTE_TOTAL_MAX.toLocaleString()} 字，請先整理舊的筆記`, 'warning', 5000);
      return false;
    }
    const now = Date.now();
    h.n = n;
    h.nAt = Math.max(now, (h.nAt || 0) + 1);
    h.ts = Math.max(now, (h.ts || 0) + 1);
    persistLibrary('l');
    renderBookmarksList();
    renderNoteMarks();
    decorateNoteToc();
    notesChanged();
    if (quiet) {
      if (n && total > NOTE_TOTAL_MAX * 0.8 && noteUi.nearWarned !== id) {
        noteUi.nearWarned = id;
        showToast(`筆記合計已用 ${Math.round(total / NOTE_TOTAL_MAX * 100)}%（上限 ${NOTE_TOTAL_MAX.toLocaleString()} 字）`, 'info', 4500);
      }
    } else if (n && total > NOTE_TOTAL_MAX * 0.8) {
      showToast(`已儲存筆記。筆記合計已用 ${Math.round(total / NOTE_TOTAL_MAX * 100)}%（上限 ${NOTE_TOTAL_MAX.toLocaleString()} 字）`, 'info', 4500);
    } else {
      showToast(n ? '已儲存筆記' : '已刪除筆記', 'success');
    }
    return true;
  }

  function ensureNoteEditor() {
    if (noteUi.el) return noteUi.el;
    const el = document.createElement('div');
    el.id = 'hlNoteEditor';
    el.className = 'hl-note-editor';
    el.hidden = true;
    el.setAttribute('role', 'dialog');
    el.setAttribute('aria-labelledby', 'hlNoteTitle');
    const mod = /Mac|iPhone|iPad/.test(navigator.platform || navigator.userAgent || '') ? '⌘' : 'Ctrl';
    el.innerHTML = `
      <div class="hl-note-grab" aria-hidden="true"></div>
      <div class="hl-note-head"><span class="hl-note-title" id="hlNoteTitle">筆記</span><span class="hl-note-where"></span></div>
      <div class="hl-note-quote"></div>
      <textarea class="hl-note-text" id="hlNoteText" rows="4" placeholder="寫下這段的心得…（自動儲存；不寫直接關閉，劃線會保留）" aria-label="筆記內容" aria-describedby="hlNoteCount hlNoteStatus"></textarea>
      <div class="hl-note-foot">
        <span class="hl-note-count" id="hlNoteCount" title="每則筆記最多 ${NOTE_MAX.toLocaleString()} 字，超過的字不會輸入"></span>
        <button type="button" class="hl-note-del">刪除筆記</button>
        <span class="hl-note-status" id="hlNoteStatus" role="status" aria-live="polite"></span>
        <span class="hl-note-keys" aria-hidden="true">Esc 或 ${mod}＋Enter 關閉</span>
        <button type="button" class="hl-note-save">完成</button>
      </div>`;
    document.body.appendChild(el);
    noteUi.el = el;
    const ta = el.querySelector('.hl-note-text');
    ta.addEventListener('input', () => {
      // 以「字」計（罕見字的代理對算一個字），超過就截掉
      const chars = Array.from(ta.value);
      if (chars.length > NOTE_MAX) {
        const pos = ta.selectionStart;
        ta.value = chars.slice(0, NOTE_MAX).join('');
        try { ta.setSelectionRange(Math.min(pos, ta.value.length), Math.min(pos, ta.value.length)); } catch (_) {}
        showToast(`每則筆記最多 ${NOTE_MAX.toLocaleString()} 字`, 'warning');
      }
      updateNoteCount();
      if (noteUi.id) noteUi.drafts.set(noteUi.id, ta.value);
      // 打字中自動儲存：停手一下就存（不跳提示，框內顯示「已自動儲存」）
      setNoteStatus('自動儲存中…');
      clearTimeout(noteUi.saveTimer);
      noteUi.saveTimer = setTimeout(() => flushNoteEditor(), NOTE_AUTOSAVE_MS);
    });
    // 離開輸入框（點別處、切到別的 App）也存
    ta.addEventListener('blur', () => flushNoteEditor());
    ta.addEventListener('keydown', (e) => {
      if (e.key === 'Enter' && (e.metaKey || e.ctrlKey)) { e.preventDefault(); closeNoteEditor(); }
    });
    el.addEventListener('keydown', (e) => {
      if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); closeNoteEditor(); }
    });
    el.querySelector('.hl-note-save').addEventListener('click', () => closeNoteEditor());
    el.querySelector('.hl-note-del').addEventListener('click', () => {
      const id = noteUi.id;
      if (!id) return;
      const h = findHighlight(id);
      const before = noteUi.openText || (h ? h.n : '') || '';
      el.querySelector('.hl-note-text').value = '';
      noteUi.drafts.delete(id);
      closeNoteEditor({ silent: true });
      if (before) {
        showToast('已刪除筆記', 'success', TOAST_ACTION_MIN_MS, { action: { label: '復原', onClick: () => saveHighlightNote(id, before) } });
      }
    });
    // 點編輯框以外：自動儲存並收起
    document.addEventListener('pointerdown', (e) => {
      if (!noteUi.id || el.hidden || el.contains(e.target)) return;
      if (e.target.closest && e.target.closest('.hl-note-mark, #selectionSharePopup')) return;
      closeNoteEditor();
    }, true);
    // 換頁、關分頁、App 切到背景：先存
    window.addEventListener('pagehide', () => flushNoteEditor());
    document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'hidden') flushNoteEditor(); });
    const vv = window.visualViewport;
    if (vv) {
      const fit = () => { if (!el.hidden && noteUi.mode === 'sheet') placeNoteSheet(); };
      vv.addEventListener('resize', fit);
      vv.addEventListener('scroll', fit);
    }
    return el;
  }

  function updateNoteCount() {
    const el = noteUi.el;
    if (!el) return;
    const n = Array.from(el.querySelector('.hl-note-text').value).length;
    const c = el.querySelector('.hl-note-count');
    c.textContent = `${n.toLocaleString()}／${NOTE_MAX.toLocaleString()}`;
    c.classList.toggle('near', n >= NOTE_MAX * 0.9);
  }

  /** 下方編輯框：貼齊可見範圍的底部（iOS 鍵盤彈出時 visualViewport 會變矮）。 */
  function placeNoteSheet() {
    const el = noteUi.el;
    const vv = window.visualViewport;
    const bottom = vv ? Math.max(0, window.innerHeight - (vv.height + vv.offsetTop)) : 0;
    el.style.left = '';
    el.style.top = '';
    el.style.bottom = `${bottom}px`;
    el.style.maxHeight = `${Math.max(180, (vv ? vv.height : window.innerHeight) - 16)}px`;
  }

  /** 小卡：放在劃線最後一行下方，下方不夠就放第一行上方；位置以文件座標（跟著內文捲動）。 */
  function placeNoteCard(range) {
    const el = noteUi.el;
    el.style.bottom = '';
    el.style.maxHeight = '';
    const vw = window.innerWidth;
    const vh = window.innerHeight;
    const w = Math.min(460, vw - 20);
    el.style.width = `${w}px`;
    const rects = range ? range.getClientRects() : [];
    const first = rects.length ? rects[0] : null;
    const last = rects.length ? rects[rects.length - 1] : null;
    const h = el.offsetHeight || 220;
    let top, left;
    if (last) {
      top = last.bottom + 10;
      if (top + h > vh - 8 && first && first.top - h - 10 > 8) top = first.top - h - 10;
      left = Math.min(Math.max(10, last.left - 24), vw - w - 10);
    } else {
      top = Math.max(10, (vh - h) / 2);
      left = (vw - w) / 2;
    }
    el.style.top = `${Math.max(4, top) + window.scrollY}px`;
    el.style.left = `${left + window.scrollX}px`;
  }

  function paintedRangeOf(id) {
    const p = hlRt.painted.find(x => x.id === id);
    return p ? p.range : null;
  }

  /** 打開筆記編輯：訪客先請登入。range 是劃線在畫面上的位置（小卡用）。 */
  function openNoteEditor(id, range) {
    if (!canWriteNotes()) { askLoginForNotes(); return; }
    const h = findHighlight(id);
    if (!h) return;
    // 正開著別處的筆記：先存好再換
    if (noteUi.id && noteUi.id !== id) closeNoteEditor();
    const el = ensureNoteEditor();
    noteUi.id = id;
    noteUi.openText = h.n || '';
    noteUi.capWarned = null;
    setNoteStatus('自動儲存');
    noteUi.mode = noteUseSheet() ? 'sheet' : 'card';
    el.className = `hl-note-editor ${noteUi.mode}`;
    el.setAttribute('data-color', h.c);
    el.setAttribute('aria-modal', noteUi.mode === 'sheet' ? 'true' : 'false');
    el.querySelector('.hl-note-title').textContent = hasNote(h) ? '編輯筆記' : '寫筆記';
    el.querySelector('.hl-note-where').textContent = `第 ${h.line} 行・${HL_COLOR_NAMES[h.c] || ''}色`;
    const quote = h.q.length > 120 ? `${h.q.slice(0, 120)}…` : h.q;
    el.querySelector('.hl-note-quote').textContent = quote;
    const ta = el.querySelector('.hl-note-text');
    ta.value = noteUi.drafts.has(id) ? noteUi.drafts.get(id) : (h.n || '');
    el.querySelector('.hl-note-del').hidden = !hasNote(h);
    updateNoteCount();
    el.hidden = false;
    if (noteUi.mode === 'sheet') placeNoteSheet();
    else placeNoteCard(range || paintedRangeOf(id));
    try { ta.focus({ preventScroll: true }); } catch (_) { ta.focus(); }
    try { ta.setSelectionRange(ta.value.length, ta.value.length); } catch (_) {}
    a11yAnnounce(hasNote(h) ? '編輯筆記' : '寫筆記');
  }

  function setNoteStatus(text) {
    const st = noteUi.el && noteUi.el.querySelector('.hl-note-status');
    if (st && st.textContent !== text) st.textContent = text;
  }

  /**
   * 自動儲存（打字停手、離開輸入框、換頁時）：存目前輸入框的字，不收起、不跳提示。
   * 合計超過上限存不進去時，字留在草稿，提示一次。
   */
  function flushNoteEditor() {
    clearTimeout(noteUi.saveTimer);
    noteUi.saveTimer = 0;
    const el = noteUi.el;
    const id = noteUi.id;
    if (!el || el.hidden || !id) return true;
    const ta = el.querySelector('.hl-note-text');
    const h = findHighlight(id);
    if (!h) return true;
    if (HL.cleanNote(ta.value) === (h.n || '').trim()) {
      noteUi.drafts.delete(id);
      if (h.n && noteUi.el.querySelector('.hl-note-status').textContent === '自動儲存中…') setNoteStatus('已自動儲存');
      return true;
    }
    const ok = saveHighlightNote(id, ta.value, { quiet: true });
    if (ok) {
      noteUi.drafts.delete(id);
      setNoteStatus(HL.cleanNote(ta.value) ? '已自動儲存' : '自動儲存');
      el.querySelector('.hl-note-del').hidden = !hasNote(findHighlight(id));
    } else {
      noteUi.drafts.set(id, ta.value);
      setNoteStatus('未儲存：筆記合計已達上限');
    }
    return ok;
  }

  /**
   * 收起編輯框，一律先自動儲存（Esc、點別處、完成、⌘／Ctrl＋Enter 都一樣，2026-12-03 使用者指定：不再要讀者確認）。
   * 清空內容＝刪除筆記（可復原）。opts.silent：不跳提示（刪除筆記鈕自己跳）。
   */
  function closeNoteEditor(opts) {
    const el = noteUi.el;
    if (!el || el.hidden) return;
    const id = noteUi.id;
    const silent = !!(opts && opts.silent);
    let saved = true;
    let msg = '';
    if (id) {
      const before = noteUi.openText || '';
      saved = flushNoteEditor();
      const h = findHighlight(id);
      const now = h && hasNote(h) ? h.n : '';
      if (saved && now !== before) {
        if (!now && before) msg = 'deleted';
        else msg = 'saved';
      }
      if (saved && !silent && msg === 'deleted') {
        showToast('已刪除筆記', 'success', TOAST_ACTION_MIN_MS, { action: { label: '復原', onClick: () => saveHighlightNote(id, before) } });
      } else if (saved && !silent && msg === 'saved') {
        showToast('已自動儲存筆記', 'success');
      } else if (!saved && !silent) {
        showToast('筆記合計已達上限，這次的修改沒有存；字留著，下次打開會接著寫', 'warning', 5000);
      }
    }
    el.hidden = true;
    noteUi.id = null;
    noteUi.openText = '';
  }

  // ── 頁邊記號：有筆記的劃線旁一個小圓點（在內文之外的一層，不改動經文 DOM）──
  function ensureNoteMarkLayer(body) {
    let layer = $('hlNoteMarks');
    if (!layer) {
      layer = document.createElement('div');
      layer.id = 'hlNoteMarks';
      layer.className = 'hl-note-marks';
      layer.setAttribute('data-no-t2s', '');
      layer.addEventListener('click', (e) => {
        const b = e.target.closest('.hl-note-mark');
        if (!b) return;
        e.preventDefault();
        hideNoteTip();
        const id = b.getAttribute('data-hl-note');
        const h = findHighlight(id);
        if (!h) return;
        if (canWriteNotes()) openNoteEditor(id, paintedRangeOf(id));
        else if (hlShowEditPopup) hlShowEditPopup(h, paintedRangeOf(id) || b);
      });
      layer.addEventListener('mouseover', (e) => {
        const b = e.target.closest('.hl-note-mark');
        if (b) scheduleNoteTip(b);
      });
      layer.addEventListener('mouseout', (e) => {
        if (e.target.closest('.hl-note-mark')) hideNoteTip();
      });
      layer.addEventListener('focusin', (e) => {
        const b = e.target.closest('.hl-note-mark');
        if (b) scheduleNoteTip(b, 0);
      });
      layer.addEventListener('focusout', hideNoteTip);
    }
    if (layer.parentNode !== body.parentNode) body.parentNode.insertBefore(layer, body);
    if (!noteUi.ro && window.ResizeObserver) {
      noteUi.ro = new ResizeObserver(() => scheduleNoteMarks());
      noteUi.ro.observe(body);
      window.addEventListener('resize', () => scheduleNoteMarks());
    }
    return layer;
  }

  function scheduleNoteMarks() {
    clearTimeout(noteUi.layoutTimer);
    noteUi.layoutTimer = setTimeout(renderNoteMarks, 120);
  }

  function renderNoteMarks() {
    schedulePassageMarks(); // 離線段落的頁邊耳機（同一時機重排）
    const body = $('markdownBody');
    if (!body || !body.parentNode) return;
    const layer = $('hlNoteMarks');
    const items = [];
    for (const p of hlRt.painted) {
      const h = findHighlight(p.id);
      if (hasNote(h)) items.push({ p, h });
    }
    if (!items.length) { if (layer) layer.textContent = ''; return; }
    const lay = ensureNoteMarkLayer(body);
    const origin = lay.getBoundingClientRect();
    const br = body.getBoundingClientRect();
    const area = ($('content') || body.parentNode).getBoundingClientRect();
    const gutter = area.right - br.right >= 34;
    const used = [];
    let html = '';
    for (const { p, h } of items) {
      const rects = p.range.getClientRects();
      if (!rects.length) continue;
      const first = rects[0];
      const last = rects[rects.length - 1];
      let x, y;
      if (gutter) {
        x = br.right - origin.left + 10;
        y = first.top - origin.top + (first.height - 18) / 2;
        // 同一行有兩則筆記：往右排開
        while (used.some(u => Math.abs(u.y - y) < 14 && Math.abs(u.x - x) < 16)) x += 20;
      } else {
        x = last.right - origin.left - 2;
        y = last.top - origin.top - 10;
      }
      used.push({ x, y });
      const brief = h.n.replace(/\s+/g, ' ').slice(0, 40);
      html += `<button type="button" class="hl-note-mark${gutter ? ' gutter' : ''}" data-hl-note="${escHtml(h.id)}" data-color="${escHtml(h.c)}"`
        + ` style="left:${Math.round(x)}px;top:${Math.round(y)}px" aria-label="${escHtml(`筆記：${brief}`)}">✎</button>`;
    }
    lay.innerHTML = html;
  }

  function scheduleNoteTip(btn, delay = NOTE_TIP_DELAY_MS) {
    clearTimeout(noteUi.tipTimer);
    noteUi.tipTimer = setTimeout(() => showNoteTip(btn), delay);
  }

  function showNoteTip(btn) {
    const h = findHighlight(btn.getAttribute('data-hl-note'));
    if (!hasNote(h)) return;
    let tip = noteUi.tip;
    if (!tip) {
      tip = noteUi.tip = document.createElement('div');
      tip.className = 'hl-note-tip';
      tip.setAttribute('role', 'tooltip');
      tip.setAttribute('data-no-t2s', '');
      document.body.appendChild(tip);
    }
    tip.textContent = h.n;
    tip.hidden = false;
    const r = btn.getBoundingClientRect();
    const w = Math.min(260, window.innerWidth - 20);
    tip.style.width = `${w}px`;
    let left = r.right + 8;
    if (left + w > window.innerWidth - 10) left = Math.max(10, r.left - w - 8);
    tip.style.left = `${left + window.scrollX}px`;
    tip.style.top = `${Math.max(4, r.top - 4) + window.scrollY}px`;
  }

  function hideNoteTip() {
    clearTimeout(noteUi.tipTimer);
    if (noteUi.tip) noteUi.tip.hidden = true;
  }

  // ── 大綱：有筆記的段落在標題後面標數字（含子段落）──
  /** heads：[{ line, level }]（依行號）；回傳每一段（到下一個同級或更高級標題之前）的筆記數。 */
  function sectionNoteCounts(heads, noteLines) {
    const out = new Array(heads.length).fill(0);
    if (!noteLines.length) return out;
    const end = new Array(heads.length).fill(Infinity);
    const stack = [];
    for (let i = heads.length - 1; i >= 0; i--) {
      while (stack.length && heads[stack[stack.length - 1]].level > heads[i].level) stack.pop();
      if (stack.length) end[i] = heads[stack[stack.length - 1]].line;
      stack.push(i);
    }
    const lower = (v) => { let lo = 0, hi = noteLines.length; while (lo < hi) { const m = (lo + hi) >> 1; if (noteLines[m] < v) lo = m + 1; else hi = m; } return lo; };
    for (let i = 0; i < heads.length; i++) {
      if (!heads[i].line) continue;
      out[i] = lower(end[i]) - lower(heads[i].line);
    }
    return out;
  }

  function setTocNoteCount(row, n) {
    let b = row.querySelector('.toc-note-count');
    if (!n) { if (b) b.remove(); return; }
    if (!b) {
      b = document.createElement('span');
      b.className = 'toc-note-count';
      b.setAttribute('data-no-t2s', '');
      const label = row.querySelector('.toc-item-label');
      if (label && label.nextSibling) row.insertBefore(b, label.nextSibling);
      else row.appendChild(b);
    }
    b.textContent = String(n);
    b.title = `這一段有 ${n} 則筆記`;
    b.setAttribute('aria-label', `${n} 則筆記`);
  }

  function decorateNoteToc() {
    const fp = state.currentFile;
    const noteLines = fp ? highlightsOf(fp).filter(hasNote).map(h => h.line).sort((a, b) => a - b) : [];
    const v = state.virtual;
    if (v && v._tocNodes && v._tocRowEls) {
      const key = `${fp}|${noteLines.join(',')}|${v._tocNodes.length}`;
      if (noteUi.tocKey !== key || !v._tocNoteCounts) {
        noteUi.tocKey = key;
        v._tocNoteCounts = sectionNoteCounts(v._tocNodes.map(n => ({ line: n.ls || 0, level: n.level || 1 })), noteLines);
      }
      for (const [idx, row] of v._tocRowEls) setTocNoteCount(row, v._tocNoteCounts[idx] || 0);
      return;
    }
    const rows = Array.from(document.querySelectorAll('#tocList .toc-item-row[data-target]'));
    if (!rows.length) return;
    const heads = rows.map(row => {
      const hEl = document.getElementById(row.dataset.target);
      const a = hEl && hEl.querySelector('.line-anchor');
      return { line: a ? parseInt(a.dataset.line || '0', 10) || 0 : 0, level: parseInt(row.dataset.level || '1', 10) || 1 };
    });
    const counts = sectionNoteCounts(heads, noteLines);
    rows.forEach((row, i) => setTocNoteCount(row, counts[i]));
  }

  // ── 全文搜尋：「我的筆記」──
  function myNotesSearchHtml(query) {
    const q = String(query || '').trim().toLowerCase();
    if (!q) return '';
    const hits = (state.highlights || []).filter(h => hasNote(h) && highlightMatches(h, q));
    if (!hits.length) return '';
    hits.sort((a, b) => (b.nAt || 0) - (a.nAt || 0));
    const shown = hits.slice(0, 5);
    const titleOf = fp => fp.replace(/^dict:/, '').split('/').pop().replace(/\.md$/i, '');
    let html = `<div class="search-notes" role="group" aria-label="我的筆記"><div class="search-notes-head">我的筆記 ${hits.length} 則</div>`;
    for (const h of shown) {
      html += `<button type="button" class="search-note-item" data-note-open="${escHtml(h.id)}">`
        + `<span class="search-note-quote" data-color="${escHtml(h.c)}">${escHtml(h.q.length > 40 ? `${h.q.slice(0, 40)}…` : h.q)}</span>`
        + `<span class="search-note-text" data-no-t2s>${escHtml(h.n.length > 90 ? `${h.n.slice(0, 90)}…` : h.n)}</span>`
        + `<span class="search-note-file">${escHtml(titleOf(h.filePath))}・第 ${h.line} 行</span></button>`;
    }
    if (hits.length > shown.length) html += `<div class="search-notes-more">其餘 ${hits.length - shown.length} 則可在「書籤與歷程」用篩選框找</div>`;
    return html + '</div>';
  }

  // ── 本篇筆記側欄（第二期，方案 B）：寬螢幕（桌機、iPad 橫向）右側列出本篇所有劃線與筆記 ──
  // 依經文順序；點卡片跳到那處劃線；捲動經文時目前讀到的那一張亮起。手機與直向平板不顯示（用書庫抽屜）。
  // 2026-12：右上角整合，書籤與歷程也併進這個側欄（三個分頁：notes／bookmarks／recent），同一顆按鈕。
  const notesPanel = { open: false, wantOpen: false, tab: 'notes', q: '', onlyNotes: false, raf: 0, scrollRaf: 0, here: null, key: '' };
  const SIDE_TABS = ['notes', 'bookmarks', 'recent', 'offline'];
  try { const t = localStorage.getItem('mdw-side-tab-v1'); if (SIDE_TABS.includes(t)) notesPanel.tab = t; } catch (_) { /* 私密模式 */ }

  /** 夠寬才有側欄：和筆記小卡同一個判斷（手機、直向平板用下方編輯框）。 */
  function notesPanelAllowed() {
    return !noteUseSheet() && window.innerWidth > 768;
  }

  /** 筆記或劃線改了：記號、大綱、側欄、心智圖都更新（同一個畫面只做一次）。 */
  function notesChanged() {
    if (notesPanel.raf) return;
    notesPanel.raf = requestAnimationFrame(() => {
      notesPanel.raf = 0;
      syncNotesPanelBtn();
      if (notesPaneShown()) renderNotesPanel();
      document.dispatchEvent(new CustomEvent('mdw:notes-changed', { detail: { file: state.currentFile } }));
    });
  }

  function syncNotesPanelBtn() {
    const btn = $('notesPanelBtn');
    // 寬螢幕一律有側欄鈕（書籤、歷程不必開著經文）；本篇筆記分頁沒開經文時顯示提示
    const ok = !!HL && notesPanelAllowed();
    placeLibraryBody(ok);
    placeNotesBody(!!HL && !ok);
    // 書籤與歷程在寬螢幕改由側欄進入，選單不重複列；手機、直向平板仍從選單開抽屜
    const libBtn = $('userMenuLibraryBtn');
    if (libBtn) libBtn.hidden = ok;
    const n = HL && state.currentFile ? highlightsOf(state.currentFile).filter(hasNote).length : 0;
    if (btn) {
      btn.hidden = !ok;
      btn.classList.toggle('active', ok && notesPanel.open);
      btn.setAttribute('aria-expanded', ok && notesPanel.open ? 'true' : 'false');
      const badge = btn.querySelector('.notes-btn-count');
      if (badge) { badge.textContent = ok && n ? String(n > 99 ? '99+' : n) : ''; badge.hidden = !(ok && n); }
    }
    syncSidePanelCounts(n);
    if (!ok && notesPanel.open) toggleNotesPanel(false, true);
    else if (ok && notesPanel.open && notesPanel.tab === 'notes') renderNotesPanel();
    else if (ok && !notesPanel.open && notesPanel.wantOpen && state.currentFile && !state.dictSidebarOpen) toggleNotesPanel(true, true);
  }

  function syncSidePanelCounts(noteN) {
    const set = (id, v) => { const el = $(id); if (el) el.textContent = v ? String(v) : ''; };
    set('spCountNotes', noteN);
    set('libraryCountNotes', noteN);
    set('spCountBookmarks', (state.bookmarks || []).length);
    set('spCountRecent', (state.recentFiles || []).length);
  }

  // 書籤與歷程的內容（篩選、繼續閱讀、列表、清除）只有一份 DOM：寬螢幕搬進側欄，窄螢幕搬回抽屜。
  // 元素連同事件一起搬，renderLibrary() 不必知道自己在哪裡。
  let libraryBodyNodes = null;
  let libraryBodyInPanel = false;
  function placeLibraryBody(inPanel) {
    const drawer = $('libraryDrawer');
    const pane = $('notesPanelLib');
    if (!drawer || !pane || inPanel === libraryBodyInPanel) return;
    if (!libraryBodyNodes) {
      libraryBodyNodes = [drawer.querySelector('.library-tools'), $('libraryResumeBtn'), $('librarySyncStatus'), $('libraryList'), drawer.querySelector('.library-foot')].filter(Boolean);
    }
    if (inPanel && isLibraryDrawerOpen()) closeLibrary(false);
    const host = inPanel ? pane : drawer;
    for (const el of libraryBodyNodes) host.appendChild(el);
    const list = $('libraryList');
    if (list) {
      if (inPanel) list.removeAttribute('role');
      else list.setAttribute('role', 'tabpanel');
    }
    libraryBodyInPanel = inPanel;
  }

  // 手機、直向平板沒有右側欄：本篇筆記（搜尋、只看筆記、卡片列表）搬進書籤抽屜，當第一個分頁。
  // 同樣只有一份 DOM，連同事件一起搬；寬螢幕搬回側欄。
  let notesBodyNodes = null;
  let notesBodyInDrawer = false;
  function placeNotesBody(inDrawer) {
    const pane = $('libraryNotesPane');
    const home = $('notesPanelNotes');
    const tab = $('libraryTabNotes');
    if (!pane || !home || inDrawer === notesBodyInDrawer) return;
    if (!notesBodyNodes) notesBodyNodes = Array.from(home.children);
    const host = inDrawer ? pane : home;
    for (const el of notesBodyNodes) host.appendChild(el);
    if (tab) tab.hidden = !inDrawer;
    notesBodyInDrawer = inDrawer;
    notesPanel.key = '';
    if (isLibraryDrawerOpen()) renderLibrary();
  }

  /** 本篇筆記列表此刻看得到（寬螢幕側欄的筆記分頁，或手機抽屜的筆記分頁）。 */
  function notesPaneShown() {
    if (notesBodyInDrawer) return isLibraryDrawerOpen() && libraryUi.tab === 'notes';
    return notesPanel.open && notesPanel.tab === 'notes';
  }

  /** 切換側欄分頁；focusTab：鍵盤操作時把焦點留在分頁上。 */
  function setSidePanelTab(tab, focusTab) {
    if (!SIDE_TABS.includes(tab)) return;
    notesPanel.tab = tab;
    try { localStorage.setItem('mdw-side-tab-v1', tab); } catch (_) { /* 私密模式 */ }
    if (tab !== 'notes' && libraryUi.tab !== tab) { libraryUi.tab = tab; saveLibraryPrefs(); }
    renderSidePanel();
    if (focusTab) {
      const t = $({ notes: 'spTabNotes', bookmarks: 'spTabBookmarks', recent: 'spTabRecent', offline: 'spTabOffline' }[tab]);
      if (t) t.focus();
    }
  }

  function renderSidePanel() {
    const tab = notesPanel.tab;
    for (const [id, t] of [['spTabNotes', 'notes'], ['spTabBookmarks', 'bookmarks'], ['spTabRecent', 'recent'], ['spTabOffline', 'offline']]) {
      const el = $(id);
      if (!el) continue;
      el.setAttribute('aria-selected', tab === t ? 'true' : 'false');
      el.tabIndex = tab === t ? 0 : -1;
    }
    const notesPane = $('notesPanelNotes');
    const libPane = $('notesPanelLib');
    if (notesPane) notesPane.hidden = tab !== 'notes';
    const offPane = $('notesPanelOffline');
    if (offPane) offPane.hidden = tab !== 'offline';
    if (libPane) {
      libPane.hidden = tab === 'notes' || tab === 'offline';
      libPane.setAttribute('aria-labelledby', tab === 'recent' ? 'spTabRecent' : 'spTabBookmarks');
    }
    if (!notesPanel.open) return;
    if (tab === 'notes') { notesPanel.key = ''; renderNotesPanel(); }
    else if (tab === 'offline') renderOfflinePane(offPane);
    else {
      if (libraryUi.tab !== tab) libraryUi.tab = tab;
      renderLibrary();
    }
  }

  /** 從別處（選單、「查看找不到原處的劃線」）直接打開側欄某一頁。 */
  function openSidePanel(tab) {
    if (tab) setSidePanelTab(tab);
    toggleNotesPanel(true);
  }

  /** auto：版面或換篇自動開關，不改讀者的偏好。 */
  function toggleNotesPanel(force, auto) {
    const panel = $('notesPanel');
    if (!panel) return;
    const want = typeof force === 'boolean' ? force : !notesPanel.open;
    const open = want && notesPanelAllowed();
    notesPanel.open = open;
    panel.classList.toggle('collapsed', !open);
    panel.setAttribute('aria-hidden', open ? 'false' : 'true');
    if (open) {
      // 和辭典共用右側：一次只開一個
      if (state.dictSidebarOpen) toggleDictSidebar(false);
      const left = $('sidebar');
      if (left && !left.classList.contains('collapsed') &&
          window.innerWidth - left.getBoundingClientRect().width - 340 < 520) {
        left.classList.add('collapsed');
        state.sidebarCollapsed = true;
      }
      renderSidePanel();
    }
    if (!auto) {
      notesPanel.wantOpen = open;
      try { localStorage.setItem('mdw-notes-panel-v1', open ? '1' : '0'); } catch (_) { /* 私密模式 */ }
    }
    if (!auto) syncNotesPanelBtn();
    else {
      const btn = $('notesPanelBtn');
      if (btn) { btn.classList.toggle('active', open); btn.setAttribute('aria-expanded', open ? 'true' : 'false'); }
    }
  }

  function notesPanelCardHtml(h, lost) {
    const note = hasNote(h);
    return `<li class="np-card${note ? ' has-note' : ''}${lost ? ' is-lost' : ''}" data-np-id="${escHtml(h.id)}" data-color="${escHtml(h.c)}">`
      + `<button type="button" class="np-go" data-np-go="${escHtml(h.id)}" title="${lost ? '找不到原處' : '到這處劃線'}">`
      + `<span class="np-line" data-no-t2s>第 ${h.line} 行${lost ? '・找不到原處' : ''}</span>`
      + `<span class="np-quote">${escHtml(h.q)}</span></button>`
      + (note ? `<div class="np-note" data-no-t2s>${escHtml(h.n)}</div>` : '')
      + `<div class="np-acts"><button type="button" class="np-edit" data-np-edit="${escHtml(h.id)}">${note ? '編輯筆記' : '寫筆記'}</button></div>`
      + '</li>';
  }

  /** force：手機抽屜剛要打開（還沒加上 .open）時也要先畫好。 */
  function renderNotesPanel(force) {
    const panel = $('notesPanel');
    if (!panel || (!force && !notesPaneShown())) return;
    const fp = state.currentFile;
    const all = fp ? highlightsOf(fp) : [];
    const q = notesPanel.q.trim().toLowerCase();
    const list = all.filter(h => (!notesPanel.onlyNotes || hasNote(h)) && (!q || highlightMatches(h, q)));
    const key = `${fp}|${q}|${notesPanel.onlyNotes}|${all.map(h => `${h.id}:${h.c}:${h.line}:${h.ts}:${h.nAt || 0}:${hlRt.lost[h.id] ? 1 : 0}`).join(',')}`;
    const noteN = all.filter(hasNote).length;
    $('notesPanelCount').textContent = all.length ? `${all.length} 處劃線・${noteN} 則筆記` : '';
    if (key === notesPanel.key) { syncNotesPanelHere(); return; }
    notesPanel.key = key;
    const box = $('notesPanelList');
    if (!fp) {
      box.innerHTML = '<div class="np-empty">開啟一篇經文後，這裡會列出本篇的劃線與筆記。<br>書籤與閱讀歷程在上方分頁。</div>';
      return;
    }
    if (!all.length) {
      box.innerHTML = '<div class="np-empty">這一篇還沒有劃線。<br>選字後點色點即可劃線，點已劃線處可寫筆記。</div>';
      return;
    }
    if (!list.length) {
      box.innerHTML = `<div class="np-empty">${notesPanel.onlyNotes && !q ? '這一篇還沒有筆記。點已劃線處的「筆記」即可寫。' : '沒有符合的劃線或筆記。'}</div>`;
      return;
    }
    const found = list.filter(h => !hlRt.lost[h.id]);
    const lost = list.filter(h => hlRt.lost[h.id]);
    let html = `<ol class="np-list">${found.map(h => notesPanelCardHtml(h, false)).join('')}</ol>`;
    if (lost.length) html += `<div class="np-lost-head">找不到原處（${lost.length}）</div><ol class="np-list">${lost.map(h => notesPanelCardHtml(h, true)).join('')}</ol>`;
    box.innerHTML = html;
    notesPanel.here = null;
    syncNotesPanelHere();
  }

  /** 捲動經文時：目前讀到的那一處（畫面上方三分之一處以上最後一處）亮起，必要時把卡片捲進側欄。 */
  function syncNotesPanelHere() {
    if (!notesPanel.open && !notesBodyInDrawer) return;
    const box = $('notesPanelList');
    if (!box) return;
    const mark = window.innerHeight / 3;
    let here = null, firstBelow = null;
    for (const p of hlRt.painted) {
      const r = p.range.getBoundingClientRect();
      if (!r.height && !r.width) continue;
      if (r.top <= mark) { if (!here || r.top >= here.top) here = { id: p.id, top: r.top }; }
      else if (!firstBelow || r.top < firstBelow.top) firstBelow = { id: p.id, top: r.top };
    }
    if (Date.now() < (notesPanel.pinUntil || 0) && notesPanel.here) { markNotesPanelHere(notesPanel.here); return; }
    markNotesPanelHere((here || firstBelow || {}).id || null);
  }

  function markNotesPanelHere(id) {
    const box = $('notesPanelList');
    if (!box) return;
    if (id === notesPanel.here && box.querySelector('.np-card.is-here')) return;
    notesPanel.here = id;
    box.querySelectorAll('.np-card.is-here').forEach(el => el.classList.remove('is-here'));
    if (!id) return;
    const card = box.querySelector(`.np-card[data-np-id="${CSS.escape(id)}"]`);
    if (!card) return;
    card.classList.add('is-here');
    const cr = card.getBoundingClientRect(), br = box.getBoundingClientRect();
    if (cr.top < br.top || cr.bottom > br.bottom) box.scrollTop += cr.top - br.top - 12;
  }

  /** 側欄裡點卡片：跳到劃線並閃一下；edit=true 時接著打開筆記小卡。 */
  function notesPanelGo(id, edit) {
    const h = findHighlight(id);
    if (!h) return;
    if (hlRt.lost[id]) {
      if (edit) openNoteEditor(id, null);
      else showToast('這處劃線在目前的經文裡找不到原處', 'warning');
      return;
    }
    // 點了哪一張就亮哪一張；捲動跟著亮的判斷暫停一下，免得短文章（捲不動）又跳回別張
    notesPanel.pinUntil = Date.now() + 1200;
    markNotesPanelHere(id);
    const range = paintedRangeOf(id);
    if (range) {
      const r = range.getBoundingClientRect();
      const scroller = $('content');
      if (scroller && (r.top < 60 || r.bottom > window.innerHeight - 40)) scroller.scrollTop += r.top - window.innerHeight / 3;
      flashHighlight(id);
      if (edit) requestAnimationFrame(() => openNoteEditor(id, paintedRangeOf(id)));
      return;
    }
    // 大檔還沒載入那一段：先捲過去，畫好劃線後再閃／開小卡
    hlRt.flashId = id;
    const go = window.mdwScrollToLine ? window.mdwScrollToLine(h.line) : scrollToLine(h.line);
    scheduleHighlightPaint(60);
    if (edit) Promise.resolve(go).then(() => setTimeout(() => openNoteEditor(id, paintedRangeOf(id)), 200));
  }

  function setupNotesPanel() {
    const panel = $('notesPanel');
    const btn = $('notesPanelBtn');
    if (!panel || !btn || !HL) return;
    btn.addEventListener('click', () => toggleNotesPanel());
    $('notesPanelClose').addEventListener('click', () => { toggleNotesPanel(false); btn.focus({ preventScroll: true }); });
    // 分頁：點選或左右方向鍵切換（WAI-ARIA tabs）
    $$('[data-sp-tab]', panel).forEach(t => {
      t.addEventListener('click', () => setSidePanelTab(t.getAttribute('data-sp-tab')));
      t.addEventListener('keydown', (e) => {
        if (e.key !== 'ArrowLeft' && e.key !== 'ArrowRight' && e.key !== 'Home' && e.key !== 'End') return;
        e.preventDefault();
        const i = SIDE_TABS.indexOf(notesPanel.tab);
        const j = e.key === 'Home' ? 0 : e.key === 'End' ? SIDE_TABS.length - 1
          : (i + (e.key === 'ArrowRight' ? 1 : SIDE_TABS.length - 1)) % SIDE_TABS.length;
        setSidePanelTab(SIDE_TABS[j], true);
      });
    });
    // Alt N：開關側欄（輸入框裡不攔）
    document.addEventListener('keydown', (e) => {
      if (!e.altKey || e.ctrlKey || e.metaKey || e.shiftKey || e.code !== 'KeyN') return;
      if (btn.hidden || isTtsTypingTarget(e.target)) return;
      e.preventDefault();
      toggleNotesPanel();
      if (notesPanel.open) {
        const t = panel.querySelector('[role="tab"][aria-selected="true"]');
        if (t) t.focus({ preventScroll: true });
      } else btn.focus({ preventScroll: true });
    });
    const input = $('notesPanelSearch');
    input.addEventListener('input', () => { notesPanel.q = input.value; renderNotesPanel(); });
    const only = $('notesPanelOnly');
    only.addEventListener('click', () => {
      notesPanel.onlyNotes = !notesPanel.onlyNotes;
      only.setAttribute('aria-pressed', notesPanel.onlyNotes ? 'true' : 'false');
      only.classList.toggle('active', notesPanel.onlyNotes);
      renderNotesPanel();
    });
    $('notesPanelList').addEventListener('click', (e) => {
      const ed = e.target.closest('[data-np-edit]');
      const go = !ed && e.target.closest('[data-np-go]');
      if (!ed && !go) return;
      // 手機抽屜是滿版的：先收起來，才看得到跳到的經文、打開的筆記框
      if (notesBodyInDrawer && isLibraryDrawerOpen()) closeLibrary(false);
      if (ed) notesPanelGo(ed.getAttribute('data-np-edit'), true);
      else notesPanelGo(go.getAttribute('data-np-go'), false);
    });
    panel.addEventListener('keydown', (e) => {
      if (e.key === 'Escape' && !e.defaultPrevented && !(noteUi.el && !noteUi.el.hidden)) { e.preventDefault(); toggleNotesPanel(false); btn.focus(); }
    });
    const content = $('content');
    if (content) {
      content.addEventListener('scroll', () => {
        if (!notesPanel.open || notesPanel.scrollRaf) return;
        notesPanel.scrollRaf = requestAnimationFrame(() => { notesPanel.scrollRaf = 0; syncNotesPanelHere(); });
      }, { passive: true });
    }
    let rt = 0;
    window.addEventListener('resize', () => { clearTimeout(rt); rt = setTimeout(syncNotesPanelBtn, 150); });
    // 心智圖要本篇筆記：依行號給（第二期，心智圖節點記號）
    window.mdwNotes = {
      forFile(file) {
        return highlightsOf(file).filter(hasNote).map(h => ({ id: h.id, line: h.line, n: h.n, q: h.q, c: h.c }));
      },
      all() {
        return (state.highlights || []).filter(hasNote).map(h => ({ id: h.id, file: h.filePath, line: h.line, n: h.n, at: h.nAt || h.ts || 0 }));
      },
      open(file, id) { openHighlightInReader(id); }
    };
    try { notesPanel.wantOpen = localStorage.getItem('mdw-notes-panel-v1') === '1'; } catch (_) { /* 私密模式 */ }
    syncNotesPanelBtn();
  }

  function setupHighlights() {
    if (!HL) return;
    ensureBookmarksForHighlights();
    ensureHighlightObserver($('markdownBody'));
    document.addEventListener('mdw:outline-ready', () => decorateNoteToc());
    setupNotesPanel();
    const sr = $('searchResults');
    if (sr) {
      sr.addEventListener('click', (e) => {
        const b = e.target.closest('[data-note-open]');
        if (!b) return;
        e.preventDefault();
        e.stopPropagation();
        if (isMobileBrowser() || window.innerWidth <= 768) closeMobileSidebars();
        openHighlightInReader(b.getAttribute('data-note-open'));
      }, true);
    }
    const body = $('markdownBody');
    if (!body) return;
    // 點一下已劃線的地方：叫出改色／複製／取消的彈窗
    body.addEventListener('click', (e) => {
      if (!hlRt.painted.length) return;
      const sel = window.getSelection();
      if (sel && !sel.isCollapsed && sel.toString().trim()) return;
      if (e.target.closest('a, button, input, textarea, .line-anchor')) return;
      const hit = highlightAtPoint(e.clientX, e.clientY);
      if (!hit) return;
      const h = (state.highlights || []).find(x => x.id === hit.id);
      if (h && hlShowEditPopup) hlShowEditPopup(h, hit.range);
    });
  }

  // ═══════════════════════════════════════════════════════════
  // §17c READ ALOUD（朗讀：TTS 播放器）
  //
  // 音檔由伺服器代理 audio.cpp 逐句生成（lib/tts.js，ARCHITECTURE §24）。前端只傳
  // 「路徑、位置、音色代號、句子序號」，拿回句子清單後逐句播放：
  //   - 只用一個重複使用的 <audio>（iOS 要在使用者手勢內解鎖一次，之後換 src 才不會被擋）；
  //     不用 Web Audio API（切到背景會被暫停）。
  //   - 播到第 k 句時，把後面 2–3 句先送去生成並抓進瀏覽器快取。
  //   - 跟讀高亮用 CSS Custom Highlight API（mdw-tts-current），不改 DOM、不移動
  //     VoiceOver 焦點；播放中不用 aria-live 報讀每一句，只在使用者操作後播報一次狀態。
  // 盲人讀者本來就有 VoiceOver：這裡的原則是不和它搶話、所有功能都能不看螢幕完成。
  // ═══════════════════════════════════════════════════════════
  const TTS_PREFETCH = 3;              // 預取後面幾句
  const TTS_GAP_MS = 220;              // 句間停頓（頁面可見時才插入；背景時計時器會被凍結）
  const TTS_GAP_BLOCK_MS = 480;        // 標題前後、偈頌之後的停頓
  const TTS_RATES = [0.7, 0.8, 0.85, 0.9, 1, 1.1, 1.2, 1.25, 1.3, 1.5, 1.7, 2]; // 只是播放時的 playbackRate，不影響生成與快取
  const TTS_USER_SCROLL_MS = 4000;     // 使用者自己捲動後，這麼久內不自動跟讀
  const TTS_SLOW_WAIT_MS = 8000;       // 第一句等超過這麼久，就提示「朗讀服務暖機中」
  const TTS_RETRY_MS = [5000, 15000, 35000]; // 一句失敗時自動重試的間隔（伺服器 30 秒內不重試同一句）
  const TTS_BG_AHEAD_MS = 120000;      // 切到背景／鎖屏時，先備好約這麼久的音檔（背景計時器凍結，來不及臨時生成）
  const TTS_BG_AHEAD_MAX = 24;         // 背景預取最多幾句
  const TTS_MS_PER_CHAR_EST = 250;     // 還沒生成的句子估算長度：每字約 0.25 秒（ARCHITECTURE §24.3）
  const TTS_RESUME_MAX = 60;           // 「從上次位置繼續」最多記幾篇
  // 0.1 秒的靜音：第一句還在生成時先播它，佔住 iOS 的播放權（data: URI 會被 CSP 擋下，所以由伺服器提供）
  const TTS_SILENCE = '/api/tts/silence.wav';
  const TTS_ICON = {
    play: '<svg width="20" height="20" viewBox="0 0 16 16" fill="currentColor" aria-hidden="true"><path d="M4.5 2.6v10.8a.6.6 0 00.92.5l8.3-5.4a.6.6 0 000-1L5.42 2.1a.6.6 0 00-.92.5z"/></svg>',
    pause: '<svg width="20" height="20" viewBox="0 0 16 16" fill="currentColor" aria-hidden="true"><rect x="3.5" y="2.5" width="3.2" height="11" rx="1"/><rect x="9.3" y="2.5" width="3.2" height="11" rx="1"/></svg>',
    speak: '<svg width="14" height="14" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.4" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M2.5 6.2v3.6h2.4L8.2 12.6V3.4L4.9 6.2z"/><path d="M10.4 5.8a3.2 3.2 0 010 4.4M12.2 4a5.8 5.8 0 010 8"/></svg>',
    // 標題旁的喇叭：viewBox 裁到圖形本身（含線寬），框的中心就是圖形的視覺中心
    speakTight: '<svg viewBox="1.8 1.65 12.7 12.7" fill="none" stroke="currentColor" stroke-width="1.4" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M2.5 6.2v3.6h2.4L8.2 12.6V3.4L4.9 6.2z"/><path d="M10.4 5.8a3.2 3.2 0 010 4.4M12.2 4a5.8 5.8 0 010 8"/></svg>'
  };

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

  function ttsPrefs() {
    if (!ttsRt.prefs) {
      const p = storage.getJson(STORAGE_KEYS.TTS_PREFS, null) || {};
      ttsRt.prefs = {
        voice: typeof p.voice === 'string' ? p.voice : '',
        rate: TTS_RATES.includes(Number(p.rate)) ? Number(p.rate) : 0,   // 0＝用音色的預設語速
        follow: p.follow !== false,
        shortcuts: p.shortcuts !== false,
        exact: p.exact === true,
        continueNext: p.continueNext === true, // 讀完這一篇接著讀同資料夾的下一篇
        selContinue: p.selContinue !== false,  // 朗讀選取的文字之後，接著往下讀到整篇結束（預設開）
        focusFollow: p.focusFollow === true,   // 朗讀時讓螢幕閱讀器的焦點跟著目前的句子（預設關）
        passageMarks: p.passageMarks !== false, // 經文頁邊顯示離線段落的小耳機（預設開）
        sleepDefault: ['15', '30', '60', 'section'].includes(String(p.sleepDefault)) ? String(p.sleepDefault) : '',
        byPath: p.byPath && typeof p.byPath === 'object' && !Array.isArray(p.byPath) ? p.byPath : {} // 「這部經固定用這個音色」
      };
    }
    return ttsRt.prefs;
  }

  function saveTtsPrefs() { storage.setJson(STORAGE_KEYS.TTS_PREFS, ttsRt.prefs); }

  function ttsVoices() { return (ttsRt.status && ttsRt.status.voices) || []; }

  function ttsVoice() {
    const list = ttsVoices(); const p = ttsPrefs();
    const fixed = p.byPath[ttsRt.path || state.currentFile || ''];
    return list.find(v => v.id === fixed) || list.find(v => v.id === p.voice) || list.find(v => v.id === (ttsRt.status && ttsRt.status.defaultVoice)) || list[0] || null;
  }

  function ttsRate() {
    const p = ttsPrefs(); const v = ttsVoice();
    return p.rate || (v && v.rate) || 1;
  }

  /** 只在使用者操作之後播報一次簡短狀態；播放中不逐句報讀。 */
  function ttsAnnounce(msg) {
    const live = $('ttsLive');
    if (!live) return;
    live.textContent = '';
    setTimeout(() => { live.textContent = msg; }, 30);
  }

  async function ttsApi(url, body, signal) {
    let res;
    try {
      res = await fetch(url, body ? { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body), signal } : (signal ? { signal } : undefined));
    } catch (err) {
      // 斷網（或伺服器連不上）：「下載整篇」過的經，斷句與選取範圍改由存在手機裡的資料回答
      if (!(err && err.name === 'AbortError')) { const off = await ttsOfflineApi(url, body); if (off) return off; }
      throw err;
    }
    let data = null;
    try { data = await res.json(); } catch (_) {}
    if (!res.ok) {
      if (data && data.offline) { const off = await ttsOfflineApi(url, body); if (off) return off; }
      throw Object.assign(new Error((data && data.error) || `HTTP ${res.status}`), { status: res.status, data });
    }
    return data;
  }

  /** 向伺服器問朗讀是否可用（60 秒內不重問）；據此顯示或隱藏所有入口。 */
  /**
   * 後台沒填中文名時，顯示名就是 audio.cpp 的檔名（如 Ref-Audio-male-都A1）。
   * 給讀者看時去掉「Ref-Audio-」「RA-」「male-」這類前綴，以及所有音色共同的前綴；去完是空的就保留原名。
   */
  function tidyTtsVoiceName(name) {
    const t = String(name || '').replace(/^(?:ref[-_ ]*audio|ra)[-_ ]+/i, '').replace(/^(?:male|female|man|woman|voice)[-_ ]+/i, '');
    return trimTtsVoiceName(t.trim() || String(name || ''));
  }

  /** 音色中文名：去掉前後的非中文字（RA-m-米陸 → 米陸），結尾數字保留（芙蓉2）；沒有中文就原樣。與 lib/tts.js trimVoiceName 同規則。 */
  function trimTtsVoiceName(name) {
    const s = String(name || '');
    const t = s.replace(/^[^\p{Script=Han}]+/u, '').replace(/[^\p{Script=Han}\p{N}]+$/u, '');
    return /\p{Script=Han}/u.test(t) ? t : s;
  }
  function tidyTtsVoiceNames(list) {
    if (!Array.isArray(list) || !list.length) return;
    for (const v of list) v.name = tidyTtsVoiceName(v.name);
    if (list.length < 2) return;
    let pre = list[0].name;
    for (const v of list) while (pre && !v.name.startsWith(pre)) pre = pre.slice(0, -1);
    const cut = pre.search(/[-_][^-_]*$/); // 只在檔名式的分隔符號（- _）處切；中文名（男聲・都）不動
    if (cut >= 2 && list.every(v => v.name.length > cut + 1 && !/^\d/.test(v.name.slice(cut + 1)))) for (const v of list) v.name = v.name.slice(cut + 1);
  }

  async function refreshTtsStatus(force) {
    if (!force && ttsRt.status && Date.now() - ttsRt.statusAt < 60000) return ttsRt.status;
    try {
      ttsRt.status = await ttsApi('/api/tts/status');
      if (ttsRt.status && ttsRt.status.offline === undefined) storage.setJson(STORAGE_KEYS.TTS_STATUS_LAST, ttsRt.status);
      tidyTtsVoiceNames(ttsRt.status.voices);
    } catch (_) {
      // 連不上：沿用這一頁已有的，或上次存的（只當作「朗讀開放、有這些音色」；服務本身算不可用，只能播已下載的）
      if (!ttsRt.status) {
        const last = storage.getJson(STORAGE_KEYS.TTS_STATUS_LAST, null);
        if (last && last.enabled && Array.isArray(last.voices)) { ttsRt.status = Object.assign({}, last, { available: false, offline: true }); tidyTtsVoiceNames(ttsRt.status.voices); }
      }
      ttsRt.status = ttsRt.status || { enabled: false, available: false, voices: [] };
    }
    ttsRt.statusAt = Date.now();
    document.body.classList.toggle('tts-enabled', !!(ttsRt.status.enabled && ttsVoices().length));
    renderTtsVoiceOptions();
    syncTtsSettings();
    return ttsRt.status;
  }

  function ttsEnabled() { return !!(ttsRt.status && ttsRt.status.enabled && ttsVoices().length); }

  /** 聽經目錄：經文中間插入的序（ttsRt.skipLines＝[[起行, 止行), …]）不讀，也不算進句數與剩餘時間。 */
  function ttsInSkip(it) { const sk = ttsRt.skipLines; return !!(sk && sk.length && sk.some(([a, b]) => it.line >= a && it.line < b)); }
  function ttsPlayable(it) { return !!it && it.kind !== 'skip' && !ttsInSkip(it); }

  function ttsNextPlayable(from, dir) {
    let k = from;
    while (k >= 0 && k < ttsRt.items.length) {
      if (ttsPlayable(ttsRt.items[k]) && (ttsRt.endIndex < 0 || k <= ttsRt.endIndex)) return k;
      k += dir;
    }
    return -1;
  }

  function ensureTtsAudio() {
    if (ttsRt.audio) return ttsRt.audio;
    const a = new Audio();
    a.preload = 'auto';
    a.setAttribute('playsinline', '');
    a.addEventListener('ended', onTtsEnded);
    a.addEventListener('error', () => { if (a.dataset.ttsSha) onTtsAudioError(); });
    // 解鎖用的靜音檔（沒有 ttsSha）播放時不算「開始念了」：第一句還在生成，等待提示要留著
    a.addEventListener('playing', () => { if (!a.dataset.ttsSha) return; ttsRt.waiting = false; ttsRt.slowWait = false; renderTtsBar(); });
    ttsRt.audio = a;
    return a;
  }

  /** 必須在使用者手勢的同步呼叫內執行：之後換 src 播放才不會被 iOS 擋下。 */
  function ttsUnlock() {
    const a = ensureTtsAudio();
    if (ttsRt.unlocked) return;
    ttsRt.unlocked = true;
    try {
      a.dataset.ttsSha = '';
      a.src = TTS_SILENCE;
      const p = a.play();
      if (p && p.catch) p.catch(() => { ttsRt.unlocked = false; });
    } catch (_) { ttsRt.unlocked = false; }
  }

  // ── 取得句子 ──
  function ttsDocUrl(path, extra) {
    const v = ttsVoice();
    return `/api/tts/doc?path=${encodeURIComponent(path)}${v ? `&voice=${encodeURIComponent(v.id)}` : ''}${extra}`;
  }

  /** 把後面的句子接上來（同一章的下一批，或下一章）。沒有更多時回傳 false。 */
  async function ttsLoadMore() {
    const c = ttsRt.chapter;
    if (!c || ttsRt.endIndex >= 0) return false;
    if (ttsRt.loadingMore) return ttsRt.loadingMore;
    const token = ttsRt.token;
    let extra;
    if (c.more) extra = `&chapter=${c.i}&offset=${c.nextOffset}`;
    else if (c.i + 1 < c.count) extra = `&chapter=${c.i + 1}`;
    else return false;
    ttsRt.loadingMore = ttsApi(ttsDocUrl(ttsRt.path, extra)).then((d) => {
      if (token !== ttsRt.token) return false;
      for (const s of d.sentences) ttsRt.items.push(s);
      ttsRt.chapter = { i: d.chapter.i, count: d.chapter.count, more: d.more, nextOffset: d.to - d.chapter.from, title: d.chapter.title };
      return d.sentences.length > 0;
    }).catch(() => false).finally(() => { ttsRt.loadingMore = null; });
    return ttsRt.loadingMore;
  }

  // 播放列與鎖屏的標題：去掉藏經編號（T0412、X1234_、0001-）與書名號，只留經名；去完是空的就用原名
  // 迷你列音色鈕只放主名（「慧音（女聲・柔和）」→「慧音」），完整名稱在 aria-label 與 title
  function ttsVoiceShortName(name) {
    const t = String(name || '').replace(/\s*[（(].*$/, '').trim();
    return t || String(name || '');
  }

  function ttsCleanTitle(name) {
    const raw = String(name || '');
    const t = raw.replace(/^[A-Za-z]{0,3}\d{2,}[a-z]?(?:[_\-.\s]+|(?=[《〈「]))/, '').replace(/[《》〈〉]/g, '').trim();
    return t || raw;
  }

  function ttsListenerId(prefix) {
    const b = new Uint8Array(9);
    try { crypto.getRandomValues(b); } catch (_) { for (let i = 0; i < b.length; i++) b[i] = Math.floor(Math.random() * 256); }
    return prefix + Array.from(b, x => x.toString(16).padStart(2, '0')).join('');
  }
  function ttsListener() { if (!ttsRt.listener) ttsRt.listener = ttsListenerId('r'); return ttsRt.listener; }
  function ttsSignal() { if (!ttsRt.ctl) ttsRt.ctl = new AbortController(); return ttsRt.ctl.signal; }

  /** 告訴伺服器：這位讀者 gen 比這個舊的句子都不要了（還在排隊的就不會再送到 audio.cpp）。 */
  function ttsCancelServer(listener, gen) {
    if (!listener) return;
    try { fetch('/api/tts/cancel', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ listener, gen }), keepalive: true }).catch(() => {}); } catch (_) {}
  }

  /**
   * 作廢目前這段朗讀的所有非同步工作：token 加一（過期的回應會被丟掉）、中斷還在等的 /api/tts/speak，
   * 並請伺服器把舊 token 還在排隊的句子（例如舊音色的預取）移出佇列。已經在生成的那一句會生成完、留在快取。
   */
  function ttsBumpToken() {
    ttsRt.token++;
    if (ttsRt.ctl) { try { ttsRt.ctl.abort(); } catch (_) {} ttsRt.ctl = null; }
    if (ttsRt.listenerUsed) ttsCancelServer(ttsRt.listener, ttsRt.token);
    return ttsRt.token;
  }

  function ttsResetSession(path) {
    ttsBumpToken();
    clearTimeout(ttsRt.gapTimer);
    ttsRt.path = path;
    ttsRt.title = ttsCleanTitle(path.replace(/^dict:/, '').split('/').pop().replace(/\.md$/i, ''));
    ttsRt.items = []; ttsRt.pos = -1; ttsRt.endIndex = -1; ttsRt.stopLevel = null; ttsRt.chapter = null; ttsRt.chapters = null;
    ttsRt.selFrom = -1; ttsRt.selTo = -1; ttsRt.flags = null; ttsRt.error = null; ttsRt.waiting = false; ttsRt.selOnly = false;
    ttsRt.userScrollAt = 0; ttsRt.stopAtUnit = undefined; ttsRt.sectionStart = undefined; ttsRt.sectionStartUnit = undefined; ttsRt.lastRange = null;
    ttsRt.stopLine = 0; // 聽經目錄：讀到這一行（不含）就停；0＝不限
    ttsRt.skipLines = null; // 聽經目錄：中間不讀的行號區間
    ttsRt.listen = ttsRt.nextListen || null; ttsRt.nextListen = null; // 聽經目錄的經與品（播放列標題、收聽進度）
    ttsRt.afterListen = null; // 讀誦圓滿後的「接著聽」（listenNextAfter）
    if (ttsRt.listen) ttsRt.title = ttsRt.listen.name;
    ttsRt.passage = ttsRt.nextPassage || null; ttsRt.nextPassage = null; // 離線段落：播完就停，有排隊就接下一段
    if (ttsRt.passage) ttsRt.title = `離線段落・${ttsRt.passage.heading || ttsRt.title}`; // 手機播放列很窄：先寫「離線段落」
    return ttsRt.token;
  }

  /**
   * 換一段新的朗讀（選字、朗讀本節、從目前位置）：馬上停掉正在播的那句、作廢還在等的生成與換句計時。
   * 不停的話，新句還在生成時舊句會繼續念完，念完的 ended 還會把新的第一句跳過。
   * 只暫停、不清 src：iOS 已解鎖的 <audio> 保持可用。
   */
  function ttsHaltCurrent() {
    ttsBumpToken();
    clearTimeout(ttsRt.gapTimer);
    const a = ttsRt.audio;
    if (a && a.dataset.ttsSha) {
      a.dataset.ttsSha = ''; // ended／error 事件看到空 sha 就不理
      try { a.pause(); } catch (_) {}
    }
  }

  // ── 匿名使用統計：只送事件種類與白名單內的值（數據分析用）──
  function ttsTrack(type, data) {
    try {
      const body = JSON.stringify(Object.assign({ type }, data || {}));
      fetch('/api/tts/event', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body, keepalive: true, credentials: 'same-origin' }).catch(() => {});
    } catch (_) {}
  }
  /** 收聽時間與句數先累積，每分鐘或停止、切到背景時送一次。 */
  function ttsTrackListen(ms) {
    const st = ttsRt.listenStat || (ttsRt.listenStat = { ms: 0, n: 0, at: Date.now() });
    st.ms += Math.max(0, ms || 0); st.n++;
    if (Date.now() - st.at > 60000) ttsFlushListen();
  }
  function ttsFlushListen() {
    const st = ttsRt.listenStat;
    if (!st || (!st.ms && !st.n)) return;
    const v = ttsVoice();
    ttsTrack('listen', { ms: Math.round(st.ms), n: st.n, voice: v ? v.id : '' });
    ttsRt.listenStat = { ms: 0, n: 0, at: Date.now() };
  }
  /** 下一次開始朗讀算哪一種啟動方式（呼叫各個 ttsStart… 之前設定）。 */
  function ttsSetStartMode(mode) { ttsRt.nextMode = mode; }

  // ── 心智圖（kepan-mindmap.js）朗讀：從某一科／某一節讀到下一科（stopLine，不含） ──
  // 心智圖蓋住播放列，所以朗讀狀態（正在讀哪一行、播放或暫停）以 mdw:tts-state 通知，心智圖自己畫控制鈕與「正在讀」的科
  let lastTtsState = '';
  function notifyTtsState() {
    const it = ttsRt.active && ttsRt.pos >= 0 ? ttsRt.items[ttsRt.pos] : null;
    const d = { active: !!ttsRt.active, playing: !!ttsRt.playing, ended: !!(ttsRt.active && ttsRt.ended), file: ttsRt.active ? ttsRt.path : '', line: it ? it.line : 0 };
    const key = `${d.active}|${d.playing}|${d.ended}|${d.file}|${d.line}`;
    if (key === lastTtsState) return;
    lastTtsState = key;
    document.dispatchEvent(new CustomEvent('mdw:tts-state', { detail: d }));
  }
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
    stop: () => ttsStop(),
  };

  async function ttsBegin(loader) {
    if (!state.currentFile) return;
    const mode = ttsRt.nextMode; ttsRt.nextMode = '';
    ttsHaltCurrent();
    ttsUnlock(); // 先解鎖再做任何 await
    const status = await refreshTtsStatus(false);
    if (!ttsEnabled()) { showToast('這個網站沒有啟用朗讀', 'info'); return; }
    const token = ttsResetSession(state.currentFile);
    ttsRt.active = true; ttsRt.playing = true; ttsRt.waiting = true;
    // 章節表（只有章名與字數）：用來估算「約剩幾分鐘」；不等它
    ttsApi(ttsDocUrl(ttsRt.path, '')).then((d) => { if (token === ttsRt.token && d && Array.isArray(d.chapters)) { ttsRt.chapters = d.chapters; renderTtsBar(); } }).catch(() => {});
    document.body.classList.add('tts-active');
    if (ttsPrefs().sleepDefault && !ttsRt.sleep) { const v = ttsPrefs().sleepDefault; setTimeout(() => { if (ttsRt.active && !ttsRt.sleep) ttsSetSleep(v); }, 0); }
    renderTtsBar();
    try {
      const start = await loader(token);
      if (token !== ttsRt.token) return;
      if (start < 0) { ttsStop(); showToast('這裡沒有可朗讀的文字', 'info'); return; }
      if (!status.available && !ttsRt.items.some(it => it.cached)) showToast('朗讀服務暫時無法使用', 'warning', 4000);
      { const v = ttsVoice(); ttsTrack('start', { mode: mode || 'here', voice: v ? v.id : '', path: ttsRt.path }); }
      ttsPlayAt(start);
    } catch (err) {
      if (token !== ttsRt.token) return;
      ttsStop();
      showToast(`無法開始朗讀：${err.message}`, 'error');
    }
  }

  /** 從某一行開始。stopLevel：null 讀到底；數字＝讀到下一個同級或更高級的標題為止（朗讀本節）。 */
  function ttsStartFromLine(line, section, opts) {
    return ttsBegin(async (token) => {
      const d = await ttsApi(ttsDocUrl(state.currentFile, `&line=${line}`));
      if (token !== ttsRt.token) return -1;
      ttsRt.items = d.sentences.slice();
      ttsRt.chapter = { i: d.chapter.i, count: d.chapter.count, more: d.more, nextOffset: d.to - d.chapter.from, title: d.chapter.title };
      let k = ttsRt.items.findIndex(it => it.endLine >= line);
      if (k < 0) k = 0;
      const first = ttsNextPlayable(k, 1);
      if (opts && opts.one && first >= 0) ttsRt.endIndex = first; // 朗讀本句：只到這一句
      if (opts && Array.isArray(opts.skip) && opts.skip.length) ttsRt.skipLines = opts.skip;
      if (opts && opts.stopLine > line) { ttsRt.stopLine = opts.stopLine; ttsFillToLine(token); } // 聽經目錄：只讀這一品／節錄的範圍
      if (section && first >= 0) {
        const head = ttsRt.items[first];
        ttsRt.stopLevel = head.kind === 'heading' ? (head.level || 7) : 7;
        ttsRt.sectionStart = first; ttsRt.sectionStartUnit = head.i;
        ttsFillSection(token); // 本節可能跨好幾章：在背景接上來，「第 N／M 句」才算得出本節的總句數
      }
      return first;
    });
  }

  /** 聽經目錄的停止行：在背景把句子接到那一行，「第 N／M 句」才算得出總數（最多 20 批）。 */
  async function ttsFillToLine(token) {
    for (let n = 0; n < 20 && token === ttsRt.token && ttsRt.stopLine; n++) {
      const last = ttsRt.items[ttsRt.items.length - 1];
      if (last && last.line >= ttsRt.stopLine) break;
      if (!(await ttsLoadMore())) break;
    }
    if (token === ttsRt.token) renderTtsBar();
  }

  /** 朗讀本節：一直接下一批句子，直到出現結束本節的標題或全篇結束（最多 20 批）。 */
  async function ttsFillSection(token) {
    for (let n = 0; n < 20 && token === ttsRt.token && ttsRt.stopLevel !== null; n++) {
      const start = ttsRt.sectionStart !== undefined ? ttsRt.sectionStart + 1 : 0;
      if (ttsRt.items.slice(start).some(o => o.kind === 'heading' && (o.level || 7) <= ttsRt.stopLevel)) break;
      if (!(await ttsLoadMore())) break;
    }
    if (token === ttsRt.token) renderTtsBar();
  }

  /** 朗讀選取的文字：伺服器把範圍吸附到完整句（或依「只讀我選的字」照實切）。 */
  function ttsStartFromSelection(range, opts) {
    const body = $('markdownBody');
    if (!body || !range) return;
    const idx = buildHighlightTextIndex(body);
    const s = hlOffsetOf(idx, range.startContainer, range.startOffset);
    const e = hlOffsetOf(idx, range.endContainer, range.endOffset);
    const a = ttsDomPos(idx, s); const b = ttsDomPos(idx, e);
    const selChars = (idx.text.slice(s, e).match(/[^\s\u3000]/g) || []).length;
    if (!a || !b) { showToast('這裡沒有可朗讀的文字', 'info'); return; }
    return ttsBegin(async (token) => {
      const v = ttsVoice();
      const d = await ttsApi('/api/tts/resolve', { path: state.currentFile, voice: v && v.id, start: a, end: b, exact: ttsPrefs().exact });
      if (token !== ttsRt.token || d.empty || !d.sentences.length) return -1;
      ttsRt.items = d.sentences.slice();
      ttsRt.endIndex = ttsRt.items.length - 1;
      ttsRt.selFrom = d.selFrom; ttsRt.selTo = d.selTo;
      ttsRt.selOnly = !!(opts && opts.only); // 朗讀本句：讀完選的就停，不接後面
      ttsRt.flags = Object.assign({}, d.flags || {});
      // 選到半句也算延伸（伺服器的 extended 只看有沒有多出整句）
      const played = d.sentences.reduce((n, x) => n + (x.kind === 'skip' ? 0 : (x.text.match(/[^\s\u3000]/g) || []).length), 0);
      if (!ttsPrefs().exact && played > selChars) ttsRt.flags.extended = true;
      if (d.truncatedAt !== null && d.truncatedAt !== undefined) { // 很長的選取：之後沿著句子序號繼續要
        ttsRt.endIndex = -1; ttsRt.stopAtUnit = d.to;
        ttsRt.chapter = null;
      }
      if (ttsRt.flags.extended) ttsAnnounce(ttsRt.flags.padded ? '已補讀前後文' : '朗讀範圍已延伸至完整句');
      else if (ttsRt.flags.incomplete) ttsAnnounce('引文太長，只朗讀所選的句子');
      return ttsNextPlayable(0, 1);
    });
  }

  /** 文字索引的位置 → { line, n }：n 是該行中這個點之前的非空白字數。 */
  function ttsDomPos(idx, pos) {
    if (pos === null || pos === undefined) return null;
    const ls = idx.lineStarts;
    let lo = 0, hi = ls.length - 1, at = -1;
    while (lo <= hi) { const mid = (lo + hi) >> 1; if (ls[mid].pos <= pos) { at = mid; lo = mid + 1; } else hi = mid - 1; }
    if (at < 0) return ls.length ? { line: ls[0].line, n: 0 } : null;
    const seg = idx.text.slice(ls[at].pos, pos);
    return { line: ls[at].line, n: (seg.match(/[^\s　]/g) || []).length };
  }

  // ── 播放 ──
  function ttsSetSrc(sha, bust) {
    const a = ensureTtsAudio();
    a.dataset.ttsSha = sha;
    // bust：管理員剛重新生成這一句，網址帶 ?r= 讓瀏覽器與 Service Worker 不用舊的快取
    a.src = `/api/tts/audio/${sha}${bust ? `?r=${encodeURIComponent(bust)}` : ''}`;
    a.playbackRate = ttsRate();
    try { a.preservesPitch = true; a.webkitPreservesPitch = true; } catch (_) {}
    const p = a.play();
    if (p && p.catch) p.catch((err) => {
      if (a.dataset.ttsSha !== sha) return;
      if (err && err.name === 'NotAllowedError') { ttsRt.playing = false; ttsRt.waiting = false; renderTtsBar(); ttsAnnounce('請按播放鍵開始朗讀'); }
    });
    a.playbackRate = ttsRate(); // iOS 換 src 後會把速率重設
  }

  async function ttsPlayAt(k) {
    const token = ttsRt.token;
    clearTimeout(ttsRt.gapTimer);
    if (k < 0 || k >= ttsRt.items.length) return ttsFinish();
    const it = ttsRt.items[k];
    ttsRt.pos = k; ttsRt.error = null; ttsRt.ended = false;
    if (ttsRt.listen) listenOnPlay(it); else ttsSaveResume(it);
    ttsPaintCurrent(true);
    updateTtsMediaSession();
    ttsPrefetch(k);
    if (!ttsRt.playing) { renderTtsBar(); return; }
    clearTimeout(ttsRt.retryTimer); ttsRt.retryNote = '';
    if (it.cached && it.sha) { ttsRt.waiting = false; ttsRt.slowWait = false; renderTtsBar(); ttsSetSrc(it.sha); return; }
    ttsRt.waiting = true; renderTtsBar();
    // 等超過 8 秒多半是 audio.cpp 冷啟動（實測 35–45 秒）：明白告訴讀者要等多久，免得以為壞了
    clearTimeout(ttsRt.slowTimer); ttsRt.slowWait = false;
    ttsRt.slowTimer = setTimeout(() => { if (token === ttsRt.token && ttsRt.pos === k && ttsRt.waiting && ttsRt.playing) { ttsRt.slowWait = true; renderTtsBar(); } }, TTS_SLOW_WAIT_MS);
    try {
      const got = await ttsEnsure([it], 'now');
      if (token !== ttsRt.token || ttsRt.pos !== k) return;
      clearTimeout(ttsRt.slowTimer); ttsRt.slowWait = false;
      const st = got.get(it);
      if (st === 'ready') { ttsRt.failStreak = 0; if (ttsRt.playing) ttsSetSrc(it.sha); else { ttsRt.waiting = false; renderTtsBar(); } return; }
      if (st === 'login') { showToast('這一段還沒有朗讀音檔，登入後就能繼續聽', 'info', 5000); return ttsFail('這一段還沒有朗讀音檔，登入後就能繼續聽', 'login'); }
      if (st === 'quota') return ttsFail('這一小時的朗讀額度用完了，稍後再試', 'quota');
      ttsRecover(k, st === 'unavailable' ? 'unavailable' : 'failed');
    } catch (err) {
      if (token !== ttsRt.token || ttsRt.pos !== k) return;
      clearTimeout(ttsRt.slowTimer); ttsRt.slowWait = false;
      ttsRecover(k, navigator.onLine === false ? 'offline' : 'failed');
    }
  }

  function ttsFail(msg, kind) {
    clearTimeout(ttsRt.retryTimer); clearTimeout(ttsRt.slowTimer);
    ttsRt.waiting = false; ttsRt.slowWait = false; ttsRt.retryNote = ''; ttsRt.error = { msg, kind };
    ttsRt.playing = false;
    renderTtsBar();
    updateTtsMediaSession(); // 鎖屏的播放鍵變成「播放」，按一下就重試
    ttsAnnounce(msg);
  }

  /**
   * 一句生成或播放失敗：先自動重試（5、15、35 秒；伺服器 30 秒內不重試同一句，所以最後一次要等過 30 秒），
   * 仍然失敗就略過這一句接著讀；連續 3 句都失敗、服務連不上或網路中斷才停下來。
   * 鎖屏聽經時讀者看不到畫面，不能一失敗就停。
   */
  function ttsRecover(k, why) {
    const it = ttsRt.items[k];
    if (!it || !ttsRt.active) return;
    const token = ttsRt.token;
    const n = it.autoTries || 0;
    // 前一句已經重試到放棄：服務多半有狀況，後面的句子只再試一次就略過，不要每句都等將近一分鐘
    const maxTries = ttsRt.failStreak > 0 ? 1 : TTS_RETRY_MS.length;
    if (n < maxTries) {
      it.autoTries = n + 1;
      const sec = Math.round(TTS_RETRY_MS[n] / 1000);
      ttsRt.waiting = true; ttsRt.slowWait = false; ttsRt.error = null;
      ttsRt.retryNote = why === 'unavailable' || why === 'offline' ? `朗讀服務暫時連不上，${sec} 秒後重試…` : `這一句生成失敗，${sec} 秒後重試…`;
      renderTtsBar();
      if (n === 0) ttsAnnounce(ttsRt.retryNote);
      clearTimeout(ttsRt.retryTimer);
      ttsRt.retryTimer = setTimeout(() => { if (token === ttsRt.token && ttsRt.pos === k && ttsRt.playing) ttsPlayAt(k); }, TTS_RETRY_MS[n]);
      return;
    }
    it.autoTries = 0;
    if (why === 'offline') return ttsFail('網路中斷，連上網路後按播放繼續', 'failed');
    if (why === 'unavailable') return ttsFail('朗讀服務暫時連不上，已生成的部分仍可聽', 'unavailable');
    ttsRt.failStreak = (ttsRt.failStreak || 0) + 1;
    const next = ttsNextPlayable(k + 1, 1);
    if (ttsRt.failStreak >= 3 || next < 0) {
      ttsRt.failStreak = 0;
      return ttsFail(next < 0 ? '最後一句生成失敗' : '連續幾句都生成失敗，朗讀服務可能暫時連不上', 'failed');
    }
    ttsRt.retryNote = '';
    ttsAnnounce('這一句無法生成，已略過');
    ttsPlayAt(next);
  }

  /**
   * 確保這些句子有音檔：未快取的送去生成，pending 就再問（伺服器每次最多等 25 秒）。
   * @returns {Promise<Map>} item → 'ready' | 'failed' | 'login' | 'quota' | 'unavailable' | 'gone'
   */
  async function ttsEnsure(list, priority) {
    const token = ttsRt.token; const path = ttsRt.path; const v = ttsVoice();
    const out = new Map();
    let todo = list.filter(it => ttsPlayable(it) && !it.cached);
    for (const it of list) if (it.cached) out.set(it, 'ready');
    for (let round = 0; todo.length && round < 12; round++) {
      ttsRt.listenerUsed = true;
      const d = await ttsApi('/api/tts/speak', { path, voice: v && v.id, ids: todo.map(it => it.id || it.i), priority, listener: ttsListener(), gen: token }, ttsSignal());
      if (token !== ttsRt.token) return out;
      const next = [];
      d.items.forEach((r, n) => {
        const it = todo[n];
        if (!it) return;
        if (r.state === 'ready') { it.cached = true; it.sha = r.sha; it.ms = r.ms; out.set(it, 'ready'); }
        else if (r.state === 'pending' || r.state === 'cancelled') next.push(it); // cancelled：被較新的請求撤掉，token 沒變就再要一次
        else out.set(it, r.state);
      });
      todo = next;
    }
    for (const it of todo) out.set(it, 'failed');
    return out;
  }

  /** 把後面幾句先生成並抓進瀏覽器快取（Service Worker 的 mdwebview-tts 快取）。 */
  function ttsPrefetch(k) {
    const token = ttsRt.token;
    const ahead = [];
    // 頁面在前景：後 3 句就夠。背景／鎖屏：計時器會被凍結、下一句只能在前一句結束時才去要，
    // 所以先備好約 2 分鐘的音檔（最多 24 句），生成慢一點也不會斷。
    const bg = document.visibilityState === 'hidden';
    const want = bg ? TTS_BG_AHEAD_MAX : TTS_PREFETCH;
    let estMs = 0;
    for (let j = k + 1; j < ttsRt.items.length && ahead.length < want; j++) {
      if (ttsRt.endIndex >= 0 && j > ttsRt.endIndex) break;
      const it = ttsRt.items[j];
      if (!ttsPlayable(it)) continue;
      ahead.push(it);
      estMs += it.ms || ttsItemChars(it) * TTS_MS_PER_CHAR_EST;
      if (bg && ahead.length >= TTS_PREFETCH && estMs >= TTS_BG_AHEAD_MS) break;
    }
    if (ahead.length < want && ttsRt.items.length - k <= want + 2) {
      const more = ttsLoadMore();
      // 背景時下一章接上來之後，再補足 2 分鐘的預取
      if (bg && more && more.then) more.then((ok) => { if (ok && token === ttsRt.token && ttsRt.pos === k) ttsPrefetch(k); });
    }
    const warm = (it) => { if (it.cached && it.sha && !it.warmed) { it.warmed = true; fetch(`/api/tts/audio/${it.sha}`).catch(() => {}); } };
    ahead.forEach(warm);
    const need = ahead.filter(it => !it.cached && !it.asked);
    if (!need.length) return;
    need.forEach(it => { it.asked = true; });
    // 伺服器一次最多收 8 句：分批依序要，近的先
    (async () => {
      for (let i = 0; i < need.length && token === ttsRt.token; i += 8) {
        const part = need.slice(i, i + 8);
        try { await ttsEnsure(part, 'prefetch'); } catch (_) {}
        if (token === ttsRt.token) part.forEach(warm);
      }
    })().finally(() => need.forEach(it => { it.asked = false; }));
  }

  function ttsItemChars(it) { return it && it.text ? (it.text.match(/[^\s\u3000]/g) || []).length : 0; }

  function onTtsAudioError() {
    if (!ttsRt.active) return;
    const it = ttsRt.items[ttsRt.pos];
    if (it && it.cached && !it.retried) { // 快取的檔被清掉了：重新生成一次
      it.retried = true; it.cached = false;
      ttsPlayAt(ttsRt.pos);
      return;
    }
    ttsRecover(ttsRt.pos, navigator.onLine === false ? 'offline' : 'failed');
  }

  /**
   * 選取的句子讀完了：接著從下一句往下讀（「朗讀選取後繼續往下讀」）。
   * 用最後一句的行號向伺服器要那一章的句子，只接上序號比它大的；之後照一般朗讀接下一批／下一章。
   */
  async function ttsContinueAfterSelection(token) {
    const last = ttsRt.items[ttsRt.endIndex >= 0 ? ttsRt.endIndex : ttsRt.items.length - 1];
    if (!last || !ttsRt.path) return false;
    try {
      const d = await ttsApi(ttsDocUrl(ttsRt.path, `&line=${last.endLine || last.line}`));
      if (token !== ttsRt.token) return false;
      const rest = d.sentences.filter(x => x.i > last.i);
      ttsRt.items.length = ttsRt.endIndex >= 0 ? ttsRt.endIndex + 1 : ttsRt.items.length;
      for (const x of rest) ttsRt.items.push(x);
      ttsRt.endIndex = -1; ttsRt.stopAtUnit = undefined;
      ttsRt.chapter = { i: d.chapter.i, count: d.chapter.count, more: d.more, nextOffset: d.to - d.chapter.from, title: d.chapter.title };
      if (!rest.length) return ttsLoadMore();
      return true;
    } catch (_) { return false; }
  }

  async function onTtsEnded() {
    const a = ttsRt.audio;
    if (!a || !a.dataset.ttsSha || !ttsRt.active) return; // 解鎖用的靜音檔
    ttsTrackListen(Number.isFinite(a.duration) ? a.duration * 1000 / (a.playbackRate || 1) : 0);
    const token = ttsRt.token;
    const cur = ttsRt.items[ttsRt.pos];
    let k = ttsNextPlayable(ttsRt.pos + 1, 1);
    if (k < 0 && ttsRt.endIndex < 0) {
      if (await ttsLoadMore()) { if (token !== ttsRt.token) return; k = ttsNextPlayable(ttsRt.pos + 1, 1); }
    }
    // 朗讀選取：讀完選的句子後接著往下讀（可在設定關掉）
    const selDone = ttsRt.selFrom >= 0 && !ttsRt.selOnly && ttsPrefs().selContinue && (k < 0 || (ttsRt.stopAtUnit !== undefined && ttsRt.items[k] && ttsRt.items[k].i > ttsRt.stopAtUnit));
    if (selDone && await ttsContinueAfterSelection(token)) {
      if (token !== ttsRt.token) return;
      ttsRt.selFrom = -1; ttsRt.selTo = -1; ttsRt.flags = null;
      k = ttsNextPlayable(ttsRt.pos + 1, 1);
    }
    if (token !== ttsRt.token) return;
    if (ttsRt.sleep && (ttsRt.sleep.due || ttsSleepCheck(false))) { ttsRt.sleep = null; ttsFinish('睡眠計時到了，已停止', 'sleep'); return; }
    if (k < 0) { if (await ttsContinueNextDoc()) return; return ttsFinish(); }
    const nx = ttsRt.items[k];
    if (ttsRt.sleep && ttsRt.sleep.section && nx.kind === 'heading') { ttsRt.sleep = null; ttsFinish('本節讀完，已停止', 'sleep'); return; }
    // 朗讀本節：遇到同級或更高級的標題就結束
    if (ttsRt.stopLevel !== null && nx.kind === 'heading' && k !== ttsRt.sectionStart && (nx.level || 7) <= ttsRt.stopLevel) return ttsFinish();
    if (ttsRt.stopAtUnit !== undefined && nx.i > ttsRt.stopAtUnit) return ttsFinish();
    if (ttsRt.stopLine && nx.line >= ttsRt.stopLine) return ttsFinish();
    const block = nx.kind === 'heading' || (cur && (cur.kind === 'heading' || (cur.g && cur.g !== nx.g)));
    const gap = document.visibilityState === 'visible' ? (block ? TTS_GAP_BLOCK_MS : TTS_GAP_MS) : 0;
    if (gap) ttsRt.gapTimer = setTimeout(() => { if (token === ttsRt.token) ttsPlayAt(k); }, gap);
    else ttsPlayAt(k);
  }

  // ── 從上次位置繼續：每篇記住最後念到的那一句（行號），讀完整篇就清掉 ──
  function ttsResumeAll() { return storage.getJson(STORAGE_KEYS.TTS_RESUME, {}) || {}; }
  function ttsResumeOf(path) { const r = ttsResumeAll()[path]; return r && r.line ? r : null; }
  function ttsSaveResume(it) {
    if (!ttsRt.path || !it || ttsRt.listen) return; // 聽經目錄有自己的進度
    const all = ttsResumeAll();
    const prev = all[ttsRt.path];
    if (prev && prev.line === it.line && Date.now() - (prev.at || 0) < 30000) return;
    all[ttsRt.path] = { line: it.line, at: Date.now(), title: ttsRt.title, text: String(it.text || '').slice(0, 24) };
    const keys = Object.keys(all);
    if (keys.length > TTS_RESUME_MAX) { keys.sort((a, b) => (all[a].at || 0) - (all[b].at || 0)); for (const k of keys.slice(0, keys.length - TTS_RESUME_MAX)) delete all[k]; }
    storage.setJson(STORAGE_KEYS.TTS_RESUME, all);
  }
  function ttsClearResume(path) {
    const all = ttsResumeAll();
    if (all[path]) { delete all[path]; storage.setJson(STORAGE_KEYS.TTS_RESUME, all); }
  }
  /** 最近一次沒聽完的經（首頁「繼續聽」用）。 */
  function ttsLatestResume() {
    const all = ttsResumeAll(); let best = null;
    for (const [path, r] of Object.entries(all)) if (r && r.line && (!best || r.at > best.r.at)) best = { path, r };
    return best;
  }
  function ttsStartResume() {
    const r = state.currentFile && ttsResumeOf(state.currentFile);
    if (!r) return ttsStartFromVisible();
    ttsSetStartMode('resume');
    return ttsStartFromLine(r.line, false);
  }
  /** 首頁「繼續聽」：在點擊內先解鎖，再開經文、從上次那一句讀。 */
  async function ttsResumeFromHome() {
    const last = ttsLatestResume();
    if (!last) return;
    ttsUnlock();
    try { if (state.currentFile !== last.path) await openFile(last.path, last.r.line); } catch (_) { return; }
    if (state.currentFile !== last.path) return;
    ttsSetStartMode('resume');
    await ttsStartFromLine(last.r.line, false);
  }
  function renderHomeResume() {
    const chip = $('homeResume'); if (!chip) return;
    const last = ttsEnabled() ? ttsLatestResume() : null;
    chip.hidden = !last;
    if (last) {
      const name = String(last.r.title || last.path.split('/').pop().replace(/\.md$/i, '')).replace(/^[A-Z]\d{3,4}[a-z]?\s*/, '').replace(/^《(.+)》$/, '$1');
      $('homeResumeText').textContent = `繼續聽：${name}`;
      chip.setAttribute('aria-label', `繼續聽 ${name}，從「${last.r.text || ''}」開始`);
    }
  }

  function ttsFinish(msg, why) {
    if (ttsRt.playing) { ttsFlushListen(); ttsTrack('end', { key: why || 'finished' }); }
    if (ttsRt.listen && !why && !msg) {
      listenOnFinish();
      msg = `${ttsRt.listen.name}${ttsRt.listen.only ? ` ${ttsRt.listen.partTitle || ''}` : ''}讀誦圓滿`;
      // 成功之後指出下一步：接著聽下一品／下一部、回聽經目錄（不自動播放，10 種畫面狀態第 10 項）
      ttsRt.afterListen = listenNextAfter(ttsRt.listen);
      if (ttsRt.afterListen) msg += `。可以接著聽${ttsRt.afterListen.label}`;
    }
    if (ttsRt.passage && !why && !msg) msg = ttsPassageFinished();
    // 整篇讀完（不是選取、本節、睡眠計時）才清掉「上次位置」
    if (!why && !msg && ttsRt.path && ttsRt.endIndex < 0 && ttsRt.stopLevel === null && !ttsRt.stopLine) ttsClearResume(ttsRt.path);
    ttsRt.playing = false; ttsRt.waiting = false; ttsRt.ended = true;
    clearTimeout(ttsRt.sleepTimer);
    renderTtsBar();
    updateTtsMediaSession();
    ttsAnnounce(msg || '朗讀結束');
  }

  function ttsTogglePlay() {
    if (!ttsRt.active) return ttsStartFromVisible();
    const a = ensureTtsAudio();
    if (ttsRt.playing) {
      ttsRt.playing = false; clearTimeout(ttsRt.gapTimer);
      try { a.pause(); } catch (_) {}
      ttsRt.waiting = false;
      renderTtsBar(); updateTtsMediaSession();
      ttsAnnounce('已暫停');
      return;
    }
    ttsUnlock();
    ttsRt.playing = true; ttsRt.error = null;
    const it = ttsRt.items[ttsRt.pos];
    const atEnd = ttsNextPlayable(ttsRt.pos + 1, 1) < 0 && a.ended;
    if (it && a.dataset.ttsSha === it.sha && a.src && !a.ended && a.currentTime > 0) {
      a.playbackRate = ttsRate();
      a.play().catch(() => {});
      renderTtsBar(); updateTtsMediaSession();
    } else ttsPlayAt(atEnd ? ttsNextPlayable(ttsRt.endIndex >= 0 ? 0 : ttsRt.pos, 1) : Math.max(0, ttsRt.pos));
  }

  /**
   * 上一句／下一句：一律從那一句開始播（暫停中或已讀完也是），否則只會悄悄移動位置，
   * 使用者以為按鈕沒有作用。解鎖要在第一個 await 之前（仍在點擊的同步呼叫內）。
   */
  async function ttsStep(dir) {
    if (!ttsRt.active) return;
    ttsUnlock();
    let k = ttsNextPlayable(ttsRt.pos + dir, dir);
    if (k < 0 && dir > 0 && await ttsLoadMore()) k = ttsNextPlayable(ttsRt.pos + 1, 1);
    if (k < 0) {
      const msg = dir > 0 ? '已經是最後一句' : '已經是第一句';
      ttsAnnounce(msg); showToast(msg, 'info', 1500);
      return;
    }
    ttsRt.userScrollAt = 0;
    ttsRt.playing = true; ttsRt.error = null;
    try { ttsRt.audio && ttsRt.audio.pause(); } catch (_) {}
    ttsPlayAt(k);
  }

  function ttsStop() {
    if (ttsRt.active) { ttsFlushListen(); if (ttsRt.playing) ttsTrack('end', { key: 'stopped' }); }
    ttsBumpToken();
    clearTimeout(ttsRt.gapTimer);
    if (ttsRt.audio) { try { ttsRt.audio.pause(); ttsRt.audio.dataset.ttsSha = ''; ttsRt.audio.removeAttribute('src'); ttsRt.audio.load(); } catch (_) {} }
    ttsRt.unlocked = false;
    ttsRt.active = false; ttsRt.playing = false; ttsRt.waiting = false; ttsRt.items = []; ttsRt.pos = -1;
    closeTtsChant();
    ttsRt.sleep = null; clearTimeout(ttsRt.sleepTimer);
    document.body.classList.remove('tts-active');
    setTtsPanelOpen(false);
    ttsClearPaint();
    renderTtsBar();
    if ('mediaSession' in navigator) { try { navigator.mediaSession.metadata = null; navigator.mediaSession.playbackState = 'none'; } catch (_) {} }
  }

  /** 從「登入後繼續」登入成功：重新取得朗讀權限，從停下的那一句接著讀。 */
  async function ttsResumeAfterLogin() {
    await refreshTtsStatus(true);
    if (!ttsRt.active || !ttsRt.error || ttsRt.error.kind !== 'login') return;
    ttsRt.error = null; ttsRt.playing = true;
    ttsPlayAt(Math.max(0, ttsRt.pos));
  }

  function ttsSetRate(rate) {
    const p = ttsPrefs();
    p.rate = TTS_RATES.includes(rate) ? rate : 1;
    saveTtsPrefs();
    if (ttsRt.audio) ttsRt.audio.playbackRate = ttsRate();
    renderTtsBar();
    ttsAnnounce(`語速 ${ttsRate()} 倍`);
  }

  function ttsNudgeRate(dir) {
    const cur = ttsRate();
    let i = TTS_RATES.findIndex(r => r >= cur - 0.001);
    if (i < 0) i = TTS_RATES.indexOf(1);
    ttsSetRate(TTS_RATES[Math.max(0, Math.min(TTS_RATES.length - 1, i + dir))]);
  }

  /** 換音色：已播到的位置不變，從目前這一句用新音色接著讀。 */
  async function ttsSetVoice(id) {
    const p = ttsPrefs();
    if (!ttsVoices().some(v => v.id === id)) return;
    if (ttsRt.active && p.voice !== id) ttsTrack('feature', { key: 'voice-switch' });
    p.voice = id;
    const path = ttsRt.path || state.currentFile;
    if (path && p.byPath[path]) p.byPath[path] = id; // 這部經固定音色時，換音色就是換固定的那一個
    saveTtsPrefs();
    const v = ttsVoice();
    ttsAnnounce(`${v.name}，${ttsRate()} 倍`);
    renderTtsBar();
    if (!ttsRt.active || ttsRt.pos < 0) return;
    const token = ttsBumpToken(); // 丟掉舊音色還在路上的回應，伺服器也撤掉舊音色排隊中的預取
    clearTimeout(ttsRt.gapTimer);
    try { ttsRt.audio && ttsRt.audio.pause(); } catch (_) {}
    const cur = ttsRt.items[ttsRt.pos];
    try {
      // 句子的 sha 與快取狀態跟著音色走：依目前的範圍重新要一次
      if (ttsRt.endIndex >= 0) { for (const it of ttsRt.items) { it.cached = false; delete it.sha; delete it.warmed; } }
      else {
        const d = await ttsApi(ttsDocUrl(ttsRt.path, `&line=${cur.line}`));
        if (token !== ttsRt.token) return;
        ttsRt.items = d.sentences.slice();
        ttsRt.chapter = { i: d.chapter.i, count: d.chapter.count, more: d.more, nextOffset: d.to - d.chapter.from, title: d.chapter.title };
        const k = ttsRt.items.findIndex(it => it.i === cur.i);
        ttsRt.pos = k >= 0 ? k : Math.max(0, ttsNextPlayable(0, 1));
        if (ttsRt.sectionStart !== undefined) ttsRt.sectionStart = ttsRt.items.findIndex(it => it.i === ttsRt.sectionStartUnit);
      }
      if (ttsRt.endIndex >= 0) { // 選取朗讀：重新向伺服器問各句在新音色下的 sha
        const got = await ttsEnsure([ttsRt.items[ttsRt.pos]], 'now');
        if (token !== ttsRt.token) return;
        if (got.get(ttsRt.items[ttsRt.pos]) !== 'ready') return ttsFail('這一句生成失敗', 'failed');
      }
      ttsPlayAt(ttsRt.pos);
    } catch (err) { if (token === ttsRt.token) ttsFail(`無法切換音色：${err.message}`, 'failed'); }
  }

  // ── 入口 ──
  /** 沒有選取時：從畫面上第一個可見的行開始（盲人最常用的入口）。 */
  /** 畫面上第一個看得到的行號。 */
  function ttsVisibleLine() {
    const body = $('markdownBody'); const scroller = $('content');
    if (!body) return 1;
    const top = scroller ? scroller.getBoundingClientRect().top + 4 : 0;
    for (const el of body.querySelectorAll('.line-anchor[data-line]')) {
      const r = (el.parentElement || el).getBoundingClientRect();
      if (r.bottom > top) return parseInt(el.getAttribute('data-line'), 10) || 1;
    }
    return 1;
  }

  function ttsStartFromVisible() {
    if (!$('markdownBody') || !state.currentFile) return;
    return ttsStartFromLine(ttsVisibleLine(), false);
  }

  /** 朗讀本節（從選單）：畫面上第一行所在的那一節，從它的標題讀到下一個同級標題。沒有標題就從目前位置讀。 */
  function ttsStartSectionHere() {
    const body = $('markdownBody');
    if (!body || !state.currentFile) return;
    const line = ttsVisibleLine();
    let head = 0;
    for (const h of body.querySelectorAll('h1, h2, h3, h4, h5, h6')) {
      const l = ttsHeadingLine(h);
      if (l && l <= line) head = l; else if (l > line) break;
    }
    return head ? ttsStartFromLine(head, true) : ttsStartFromLine(line, false);
  }

  /** 朗讀本句：有選取就只讀選取的句子；沒有就讀畫面上第一句。讀完就停，不往下接。 */
  function ttsStartOneSentence(range) {
    if (range) return ttsStartFromSelection(range, { only: true });
    if (!$('markdownBody') || !state.currentFile) return;
    return ttsStartFromLine(ttsVisibleLine(), false, { one: true });
  }

  // ── 右上角的朗讀選單（menu button）──
  // 開選單時先把內文裡的選取存起來：點選單時有些瀏覽器會清掉選取，「朗讀本句」要用。
  function ttsSelectionRangeInBody() {
    const sel = window.getSelection(); const body = $('markdownBody');
    if (!sel || sel.isCollapsed || !sel.rangeCount || !body) return null;
    const r = sel.getRangeAt(0);
    return body.contains(r.commonAncestorContainer) && sel.toString().trim() ? r.cloneRange() : null;
  }

  // 收起的「更多…」裡的項目不算（方向鍵只在看得到的項目間移動）
  function ttsMenuItems() { return [...$('ttsStartMenu').querySelectorAll('.tts-menu-item:not([hidden])')].filter(it => !it.closest('.tts-menu-more[hidden]')); }

  /** 朗讀選單第一層只留常用的三種讀法，其餘收在「更多…」（UX 第 10 項）。 */
  function setTtsMenuMore(open, focusFirst) {
    const more = $('ttsMenuMore');
    const btn = $('ttsStartMenu')?.querySelector('[data-tts-act="more"]');
    if (!more || !btn) return;
    more.hidden = !open;
    btn.setAttribute('aria-expanded', open ? 'true' : 'false');
    if (open && focusFirst) {
      const first = [...more.querySelectorAll('.tts-menu-item:not([hidden])')][0];
      if (first) first.focus();
    }
  }

  function openTtsStartMenu(focusLast) {
    const menu = $('ttsStartMenu'); const btn = $('ttsStartBtn');
    if (!menu || !btn) return;
    ttsRt.menuRange = ttsSelectionRangeInBody();
    const toggle = menu.querySelector('[data-tts-act="toggle"]');
    toggle.hidden = !ttsRt.active;
    $('ttsMenuToggleText').textContent = ttsRt.playing ? '暫停朗讀' : '繼續朗讀';
    $('ttsMenuNext').setAttribute('aria-checked', ttsPrefs().continueNext ? 'true' : 'false');
    syncTtsMenuSleep();
    $('ttsMenuSentenceSub').textContent = ttsRt.menuRange ? '只讀選取的句子，讀完就停' : '只讀畫面上第一句，讀完就停';
    // 有選取文字時「朗讀本句」是要讀選取的那句：直接展開「更多…」讓它看得到
    setTtsMenuMore(!!ttsRt.menuRange, false);
    const rs = menu.querySelector('[data-tts-act="resume"]');
    const rr = !ttsRt.active && state.currentFile ? ttsResumeOf(state.currentFile) : null;
    rs.hidden = !rr;
    if (rr) $('ttsMenuResumeSub').textContent = `從「${rr.text || ''}」開始・${ttsAgo(rr.at)}`;
    cancelLeave(menu);
    menu.hidden = false;
    btn.setAttribute('aria-expanded', 'true');
    const r = btn.getBoundingClientRect();
    const w = menu.offsetWidth;
    menu.style.top = `${Math.round(r.bottom + 6)}px`;
    menu.style.left = `${Math.round(Math.max(8, Math.min(window.innerWidth - w - 8, r.right - w)))}px`;
    const items = ttsMenuItems();
    (focusLast ? items[items.length - 1] : items[0]).focus();
  }

  function ttsAgo(at) {
    const m = Math.round((Date.now() - (at || 0)) / 60000);
    if (m < 1) return '剛才'; if (m < 60) return `${m} 分鐘前`;
    const h = Math.round(m / 60); if (h < 24) return `${h} 小時前`;
    return `${Math.round(h / 24)} 天前`;
  }

  function ttsSleepValue() {
    if (!ttsRt.sleep) return '';
    if (ttsRt.sleep.section) return 'section';
    const sl = $('ttsSleep'); return sl && sl.value ? sl.value : '';
  }
  function syncTtsMenuSleep() {
    const v = ttsSleepValue();
    $('ttsStartMenu').querySelectorAll('[data-tts-act="sleep"]').forEach(b => b.setAttribute('aria-checked', b.dataset.sleep === v ? 'true' : 'false'));
  }

  function closeTtsStartMenu(refocus) {
    const menu = $('ttsStartMenu'); const btn = $('ttsStartBtn');
    if (!menu || menu.hidden || isLeaving(menu)) return;
    animateOut(menu, () => { menu.hidden = true; });
    btn.setAttribute('aria-expanded', 'false');
    if (refocus) btn.focus();
  }

  async function runTtsMenuAction(act, item) {
    // 勾選類的項目：改設定、選單不關（像系統選單的勾選項）
    if (act === 'next') {
      const p = ttsPrefs(); p.continueNext = !p.continueNext; saveTtsPrefs();
      if (p.continueNext) ttsTrack('feature', { key: 'continue-next' });
      item.setAttribute('aria-checked', p.continueNext ? 'true' : 'false');
      const c = $('settingTtsContinue'); if (c) c.checked = p.continueNext;
      ttsAnnounce(p.continueNext ? '讀完會接著讀下一篇' : '讀完這一篇就停');
      return;
    }
    if (act === 'more') {
      setTtsMenuMore($('ttsMenuMore').hidden, true);
      return;
    }
    if (act === 'sleep') {
      const v = item.dataset.sleep;
      const sl = $('ttsSleep'); if (sl) sl.value = v;
      ttsSetSleep(v); syncTtsMenuSleep();
      return;
    }
    const range = ttsRt.menuRange; ttsRt.menuRange = null;
    closeTtsStartMenu(act === 'toggle');
    if (act === 'toggle') return ttsTogglePlay();
    if (['here', 'section', 'sentence', 'top'].includes(act)) ttsSetStartMode(act);
    if (act === 'here') return ttsStartFromVisible();
    if (act === 'section') return ttsStartSectionHere();
    if (act === 'sentence') return ttsStartOneSentence(range);
    if (act === 'top') return ttsStartFromLine(1, false);
    if (act === 'resume') return ttsStartResume();
    if (act === 'listen') return openListenView(true);
    if (act === 'chant') { if (!ttsRt.active) { ttsSetStartMode('chant'); await ttsStartFromVisible(); } return openTtsChant(); }
    if (act === 'panel') {
      if (!ttsRt.active) { const p = ttsStartFromVisible(); ttsTogglePlayAfter(p); }
      setTtsPanelOpen(true);
      const b = $('ttsExpandBtn'); if (b) b.focus();
    }
  }

  /** 「播放面板與設定」在還沒開始朗讀時：開播放列但先不出聲（使用者在面板裡調好再按播放）。 */
  function ttsTogglePlayAfter(p) {
    Promise.resolve(p).then(() => { if (ttsRt.active && ttsRt.playing) ttsTogglePlay(); });
  }

  function setupTtsStartMenu() {
    const btn = $('ttsStartBtn'); const menu = $('ttsStartMenu');
    if (!btn || !menu) return;
    btn.addEventListener('pointerdown', () => { ttsRt.menuRange = ttsSelectionRangeInBody(); });
    btn.addEventListener('click', () => { hideTtsHint(true); if (menu.hidden || isLeaving(menu)) { const keep = ttsRt.menuRange; openTtsStartMenu(false); ttsRt.menuRange = ttsRt.menuRange || keep; } else closeTtsStartMenu(true); });
    btn.addEventListener('keydown', (e) => {
      if (e.key === 'ArrowDown' || e.key === 'ArrowUp') { e.preventDefault(); openTtsStartMenu(e.key === 'ArrowUp'); }
    });
    menu.addEventListener('click', (e) => { const it = e.target.closest('.tts-menu-item'); if (it) runTtsMenuAction(it.dataset.ttsAct, it); });
    menu.addEventListener('keydown', (e) => {
      const items = ttsMenuItems(); const i = items.indexOf(document.activeElement);
      if (e.key === 'ArrowDown') { e.preventDefault(); items[(i + 1) % items.length].focus(); }
      else if (e.key === 'ArrowUp') { e.preventDefault(); items[(i - 1 + items.length) % items.length].focus(); }
      else if (e.key === 'Home') { e.preventDefault(); items[0].focus(); }
      else if (e.key === 'End') { e.preventDefault(); items[items.length - 1].focus(); }
      else if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); closeTtsStartMenu(true); }
      else if (e.key === 'Tab') closeTtsStartMenu(false);
    });
    document.addEventListener('pointerdown', (e) => { if (!menu.hidden && !isLeaving(menu) && !menu.contains(e.target) && !btn.contains(e.target)) closeTtsStartMenu(false); }, true);
    window.addEventListener('resize', () => closeTtsStartMenu(false));
  }

  function ttsHeadingLine(h) {
    if (!h || !h.querySelector) return 0;
    const a = h.querySelector('.line-anchor[data-line]');
    return a ? parseInt(a.getAttribute('data-line'), 10) : 0;
  }

  /**
   * 每個標題放一顆可聚焦的「朗讀本節」按鈕（只有圖示，沒有文字節點：不影響劃線與大綱）。
   * 按鈕放在標題「前面」當兄弟元素、浮動靠右對齊標題第一行：
   *   - 不另佔一行（標題文字繞著它排）；
   *   - 不在標題裡面，VoiceOver 標題轉盤的名稱保持乾淨；往前滑一下就是「朗讀本節：標題」。
   */
  function decorateTtsHeadings() {
    const body = $('markdownBody');
    if (!body || !ttsEnabled()) return;
    for (const h of body.querySelectorAll('h1, h2, h3, h4, h5, h6')) {
      const prev = h.previousElementSibling;
      if ((prev && prev.classList.contains('tts-head-btn')) || !ttsHeadingLine(h)) continue;
      const b = document.createElement('button');
      b.type = 'button'; b.className = 'tts-head-btn';
      const name = (h.textContent || '').replace(/\s+/g, ' ').trim().slice(0, 60);
      b.setAttribute('aria-label', `朗讀本節：${name}`);
      b.title = '朗讀本節';
      b.innerHTML = TTS_ICON.speakTight;
      h.before(b);
    }
    alignTtsHeadButtons();
  }

  /** 浮動按鈕的上緣對齊標題第一行的中線（標題的上邊距、字級、行高都會影響，所以用量的）。 */
  function alignTtsHeadButtons() {
    const body = $('markdownBody');
    if (!body) return;
    for (const b of body.querySelectorAll('.tts-head-btn')) {
      const h = b.nextElementSibling;
      if (!h || !/^H[1-6]$/.test(h.tagName)) { b.remove(); continue; }
      const br = b.getBoundingClientRect();
      if (!br.height) continue; // 沒顯示（未啟用、列印、隱藏分頁）
      const cs = getComputedStyle(h);
      const fs = parseFloat(cs.fontSize) || 16;
      const lh = parseFloat(cs.lineHeight) || fs * 1.4;
      const firstLineMid = h.getBoundingClientRect().top + (parseFloat(cs.paddingTop) || 0) + (parseFloat(cs.borderTopWidth) || 0) + lh / 2;
      const cur = parseFloat(b.style.marginTop) || 0;
      const want = Math.round(cur + firstLineMid - (br.top + br.height / 2));
      if (Math.abs(want - cur) >= 1) b.style.marginTop = `${want}px`;
    }
  }

  // ── 跟讀高亮與捲動 ──
  function ttsLineSpan(idx, line, endLine) {
    const ls = idx.lineStarts;
    let lo = 0, hi = ls.length - 1, at = -1;
    while (lo <= hi) { const mid = (lo + hi) >> 1; if (ls[mid].line >= line) { at = mid; hi = mid - 1; } else lo = mid + 1; }
    if (at < 0 || ls[at].line > endLine) return null;
    let e = at;
    while (e + 1 < ls.length && ls[e + 1].line <= endLine) e++;
    return [ls[at].pos, e + 1 < ls.length ? ls[e + 1].pos : idx.text.length, ls[at].line === line];
  }

  /** 句子在畫面文字裡的位置 [s, e)。以「去掉空白後的字」比對，找不到就退回整行。 */
  function ttsLocate(idx, it) {
    const span = ttsLineSpan(idx, it.line, it.endLine);
    if (!span) return null;
    const seg = idx.text.slice(span[0], span[1]);
    const chars = []; const at = [];
    for (let i = 0; i < seg.length; i++) { const c = seg[i]; if (!/[\s　]/.test(c)) { chars.push(c); at.push(i); } }
    const hay = chars.join('');
    const needle = it.text.replace(/[\s　]/g, '');
    if (needle) {
      let best = -1; let from = 0; let hit;
      while ((hit = hay.indexOf(needle, from)) >= 0) { // 同一行有重複的句子時取最接近預期位置的
        if (best < 0 || Math.abs(hit - it.a) < Math.abs(best - it.a)) best = hit;
        from = hit + 1;
      }
      if (best >= 0) return [span[0] + at[best], span[0] + at[best + needle.length - 1] + 1];
    }
    let s = 0, e = seg.length;
    while (s < e && /[\s　]/.test(seg[s])) s++;
    while (e > s && /[\s　]/.test(seg[e - 1])) e--;
    return e > s ? [span[0] + s, span[0] + e] : null;
  }

  const ttsHl = {};
  function ttsSetHighlight(name, ranges) {
    if (!hlSupported()) return;
    let h = ttsHl[name];
    if (!h) { h = ttsHl[name] = new Highlight(); h.priority = 1; }
    h.clear();
    for (const r of ranges) h.add(r);
    if (ranges.length) { if (CSS.highlights.get(name) !== h) CSS.highlights.set(name, h); }
    else CSS.highlights.delete(name);
  }

  function ttsClearPaint() {
    ttsRt.lastRange = null;
    ttsSetHighlight('mdw-tts-current', []); ttsSetHighlight('mdw-tts-padded', []);
    document.querySelectorAll('.tts-line-current').forEach(el => el.classList.remove('tts-line-current'));
    nudgeHighlightRepaint();
  }

  /** 右上角的朗讀鍵只在開著經文時出現；經文區塊標上語言，讓 VoiceOver 選對中文語音。 */
  function syncTtsEntry() {
    document.body.classList.toggle('tts-has-file', !!state.currentFile);
    const lang = isHansDisplay() ? 'zh-Hans' : 'zh-Hant';
    const body = $('markdownBody'); if (body && body.lang !== lang) body.lang = lang;
    const chant = $('ttsChantCurrent'); if (chant && chant.lang !== lang) chant.lang = lang;
    if (ttsRt.active) renderTtsBar(); else syncTtsStartBtn();
    if (state.currentFile && ttsEnabled()) setTimeout(maybeShowTtsHint, 1200);
  }

  function ttsScheduleRepaint() {
    syncTtsEntry();
    if (!ttsEnabled()) return;
    clearTimeout(ttsRt.paintTimer);
    ttsRt.paintTimer = setTimeout(() => { decorateTtsHeadings(); decorateTtsToc(); if (ttsRt.active) ttsPaintCurrent(false); }, 160);
  }

  /** 畫出目前句（與補讀範圍）的高亮；follow＝換句時視情況捲到那裡。 */
  function ttsPaintCurrent(follow) {
    const body = $('markdownBody');
    const it = ttsRt.items[ttsRt.pos];
    if (!body || !it || state.currentFile !== ttsRt.path) { ttsClearPaint(); renderTtsBar(); return; }
    const idx = buildHighlightTextIndex(body);
    const loc = ttsLocate(idx, it);
    const range = loc ? hlRangeOf(idx, loc[0], loc[1]) : null;
    document.querySelectorAll('.tts-line-current').forEach(el => el.classList.remove('tts-line-current'));
    if (!range) {
      ttsRt.lastRange = null; ttsSetHighlight('mdw-tts-current', []);
      // 大檔只載入了一部分：跟讀時把那一段捲進來（載入後由 MutationObserver 重畫）
      if (follow && ttsShouldFollow() && typeof scrollToLine === 'function') scrollToLine(it.line);
      renderTtsBar();
      return;
    }
    ttsRt.lastRange = range;
    if (hlSupported()) {
      ttsSetHighlight('mdw-tts-current', [range]);
      // 選取朗讀時，補讀的句子用較淡的底色，讓讀者看得出哪些不是自己選的
      const padded = [];
      if (ttsRt.endIndex >= 0 && ttsRt.selFrom >= 0) {
        for (const o of ttsRt.items) {
          if (o === it || !ttsPlayable(o) || (o.i >= ttsRt.selFrom && o.i <= ttsRt.selTo)) continue;
          const l2 = ttsLocate(idx, o); const r2 = l2 ? hlRangeOf(idx, l2[0], l2[1]) : null;
          if (r2) padded.push(r2);
        }
      }
      ttsSetHighlight('mdw-tts-padded', padded);
      nudgeHighlightRepaint();
    } else { // 不支援 Custom Highlight：在那一行的區塊加 class
      const el = range.startContainer.nodeType === 1 ? range.startContainer : range.startContainer.parentElement;
      const block = el && el.closest('p, li, h1, h2, h3, h4, h5, h6, blockquote, td, th, pre');
      if (block) block.classList.add('tts-line-current');
    }
    if (follow && ttsShouldFollow()) ttsScrollToRange(range);
    if (follow && ttsPrefs().focusFollow && !ttsChantOpen()) ttsMoveFocusTo(range);
    renderTtsBar();
  }

  /** 偏好開啟時：把焦點移到目前句子所在的段落（不捲動；捲動交給跟讀捲動）。 */
  function ttsMoveFocusTo(range) {
    const el = range.startContainer.nodeType === 1 ? range.startContainer : range.startContainer.parentElement;
    const block = el && el.closest('p, li, h1, h2, h3, h4, h5, h6, blockquote, td, th, pre');
    if (!block || document.activeElement === block) return;
    if (!block.hasAttribute('tabindex')) { block.setAttribute('tabindex', '-1'); block.classList.add('tts-focus-target'); }
    try { block.focus({ preventScroll: true }); } catch (_) {}
  }

  function ttsShouldFollow() {
    return ttsPrefs().follow && Date.now() - ttsRt.userScrollAt > TTS_USER_SCROLL_MS;
  }

  function ttsRangeVisible(range) {
    const scroller = $('content');
    if (!scroller || !range) return true;
    const r = range.getBoundingClientRect(); const c = scroller.getBoundingClientRect();
    const bar = $('ttsBar'); const barH = bar && !bar.hidden ? bar.offsetHeight : 0;
    return r.top >= c.top + 8 && r.bottom <= c.bottom - barH - 8;
  }

  function ttsScrollToRange(range) {
    const scroller = $('content');
    if (!scroller || !range) return;
    const r = range.getBoundingClientRect(); const c = scroller.getBoundingClientRect();
    if (!r.height) return;
    const bar = $('ttsBar'); const barH = bar && !bar.hidden ? bar.offsetHeight : 0;
    const viewH = c.height - barH;
    // 還在視窗中段就不動，免得每一句都捲
    if (r.top >= c.top + viewH * 0.12 && r.bottom <= c.top + viewH * 0.72) return;
    const reduce = window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    ttsRt.autoScrollAt = Date.now();
    scroller.scrollTo({ top: scroller.scrollTop + (r.top - c.top) - viewH * 0.3, behavior: reduce ? 'auto' : 'smooth' });
  }

  /** 回到朗讀位置：不在同一篇就先開那一篇。 */
  function ttsBackToPosition() {
    const it = ttsRt.items[ttsRt.pos];
    if (!it) return;
    ttsRt.userScrollAt = 0;
    if (state.currentFile !== ttsRt.path) { openFile(ttsRt.path, it.line); return; }
    if (ttsRt.lastRange) ttsScrollToRange(ttsRt.lastRange);
    else if (typeof scrollToLine === 'function') scrollToLine(it.line);
    renderTtsBar();
  }

  // ── Media Session：鎖定畫面、控制中心、耳機、媒體鍵 ──
  function updateTtsMediaSession() {
    if (!('mediaSession' in navigator) || !ttsRt.active) return;
    const ms = navigator.mediaSession;
    const it = ttsRt.items[ttsRt.pos];
    try {
      if (typeof MediaMetadata === 'function') {
        const v = ttsVoice();
        ms.metadata = new MediaMetadata({
          title: ttsRt.title,
          artist: (ttsRt.chapter && ttsRt.chapter.title) || (it ? it.text.slice(0, 40) : ''),
          album: `${state.siteName || 'mdWebview'}${v ? ` · ${v.name}` : ''}`,
          artwork: [{ src: '/icon-192.png', sizes: '192x192', type: 'image/png' }, { src: '/icon-512.png', sizes: '512x512', type: 'image/png' }]
        });
      }
      ms.playbackState = ttsRt.playing ? 'playing' : 'paused';
      if (!ttsRt.msBound) {
        ttsRt.msBound = true;
        const bind = (name, fn) => { try { ms.setActionHandler(name, fn); } catch (_) {} };
        bind('play', () => { if (!ttsRt.playing) ttsTogglePlay(); });
        bind('pause', () => { if (ttsRt.playing) ttsTogglePlay(); });
        bind('previoustrack', () => ttsStep(-1));
        bind('nexttrack', () => ttsStep(1));
        bind('stop', () => ttsStop());
      }
    } catch (_) {}
  }

  // ── 播放列 ──
  /**
   * 估算剩下多久：已載入的句子用實際字數（已生成的用實際長度），還沒載入的章用章節表的字數。
   * 有終點（選取、本節、聽經的品）時只算到終點。回傳毫秒（已除以語速），算不出來回傳 0。
   */
  function ttsRemainingMs() {
    const pos = Math.max(0, ttsRt.pos);
    let last = ttsRt.endIndex >= 0 ? ttsRt.endIndex : ttsRt.items.length - 1;
    const bounded = ttsRt.endIndex >= 0 || ttsRt.stopLevel !== null || !!ttsRt.stopLine;
    let ms = 0; let loadedInChapter = 0;
    const curCh = ttsRt.chapter ? ttsRt.chapter.i : -1;
    for (let k = 0; k <= last; k++) {
      const o = ttsRt.items[k];
      if (!ttsPlayable(o)) continue;
      if (ttsRt.stopLevel !== null && ttsRt.sectionStart !== undefined && k > ttsRt.sectionStart && o.kind === 'heading' && (o.level || 7) <= ttsRt.stopLevel) break;
      if (ttsRt.stopLine && o.line >= ttsRt.stopLine) break;
      const c = ttsItemChars(o);
      if (k >= pos) ms += o.ms || c * TTS_MS_PER_CHAR_EST;
      if (ttsRt.chapters && ttsRt.chapters[curCh] && o.line >= ttsRt.chapters[curCh].line) loadedInChapter += c;
    }
    if (!bounded && ttsRt.chapters && curCh >= 0) {
      const chs = ttsRt.chapters;
      if (ttsRt.chapter.more && chs[curCh]) ms += Math.max(0, chs[curCh].chars - loadedInChapter) * TTS_MS_PER_CHAR_EST;
      for (let i = curCh + 1; i < chs.length; i++) ms += (chs[i].chars || 0) * TTS_MS_PER_CHAR_EST;
    } else if (!bounded && ttsCounts().open) return 0;
    return ms / (ttsRate() || 1);
  }
  function ttsFmtRemain(ms) {
    if (!ms) return '';
    const m = Math.round(ms / 60000);
    if (m < 1) return '不到 1 分鐘';
    if (m < 60) return `約剩 ${m} 分鐘`;
    return `約剩 ${Math.floor(m / 60)} 小時${m % 60 ? ` ${m % 60} 分` : ''}`;
  }

  function ttsCounts() {
    let n = 0, m = 0;
    let last = ttsRt.endIndex >= 0 ? ttsRt.endIndex : ttsRt.items.length - 1;
    let sectionEnded = false;
    if (ttsRt.stopLevel !== null && ttsRt.sectionStart !== undefined) { // 朗讀本節：只算到下一個同級或更高級的標題
      for (let k = ttsRt.sectionStart + 1; k <= last; k++) {
        const o = ttsRt.items[k];
        if (o.kind === 'heading' && (o.level || 7) <= ttsRt.stopLevel) { last = k - 1; sectionEnded = true; break; }
      }
    }
    if (ttsRt.stopLine) { // 聽經目錄：只算到停止的那一行之前
      for (let k = 0; k <= last; k++) if (ttsRt.items[k].line >= ttsRt.stopLine) { last = k - 1; sectionEnded = true; break; }
    }
    for (let k = 0; k <= last; k++) {
      if (!ttsPlayable(ttsRt.items[k])) continue;
      m++; if (k <= ttsRt.pos) n++;
    }
    return { n, m, open: !sectionEnded && ttsRt.endIndex < 0 && !!ttsRt.chapter && (ttsRt.chapter.more || ttsRt.chapter.i + 1 < ttsRt.chapter.count) };
  }

  /** 音色卡片：原生 radio（VoiceOver 讀得出「第 2 個，共 3 個」），有試聽檔的另附試聽鈕。 */
  function renderTtsVoiceOptions() {
    const box = $('ttsVoiceCards');
    if (!box) return;
    const list = ttsVoices(); const cur = ttsVoice();
    box.innerHTML = list.map(v => `
      <div class="tts-voice-card">
        <label title="${escHtml(v.name)}"><input type="radio" name="ttsVoice" value="${escHtml(v.id)}" ${cur && cur.id === v.id ? 'checked' : ''}>
          <span class="tts-voice-dot" aria-hidden="true"></span><span class="tts-voice-text"><span class="tts-voice-name">${escHtml(v.name)}</span>${v.tags && v.tags.length ? `<span class="tts-voice-tags">${escHtml(v.tags.join('・'))}</span>` : ''}</span></label>
        ${v.sample ? `<button type="button" class="tts-voice-sample" data-sample="${escHtml(v.sample)}" aria-label="試聽${escHtml(v.name)}">${TTS_ICON.play}</button>` : ''}
      </div>`).join('');
  }

  function syncTtsVoiceCards() {
    const cur = ttsVoice();
    document.querySelectorAll('#ttsVoiceCards input[name="ttsVoice"]').forEach(r => { r.checked = !!cur && r.value === cur.id; });
    const pin = $('ttsPinVoice'); const path = ttsRt.path || state.currentFile;
    if (pin) { pin.checked = !!(path && ttsPrefs().byPath[path]); pin.disabled = !path; }
  }

  /** 試聽音色：另用一個 Audio，播完不影響朗讀；朗讀中會先暫停。 */
  function ttsPlaySample(url) {
    if (ttsRt.playing) ttsTogglePlay();
    if (!ttsRt.sampleAudio) ttsRt.sampleAudio = new Audio();
    ttsRt.sampleAudio.src = url;
    ttsRt.sampleAudio.play().catch(() => {});
  }

  function renderTtsBar() {
    notifyTtsState();
    const bar = $('ttsBar');
    if (!bar) return;
    const skip = $('ttsSkipLink');
    bar.hidden = !ttsRt.active;
    if (skip) skip.hidden = !ttsRt.active;
    syncTtsStartBtn();
    if (!ttsRt.active) return;
    const it = ttsRt.items[ttsRt.pos]; const { n, m, open } = ttsCounts();
    const playBtn = $('ttsPlayBtn');
    playBtn.innerHTML = ttsRt.playing ? TTS_ICON.pause : TTS_ICON.play;
    playBtn.setAttribute('aria-label', ttsRt.playing ? '暫停' : '播放');
    playBtn.title = ttsKeyLabel(ttsRt.playing ? '暫停（Alt+R）' : '播放（Alt+R）');
    bar.classList.toggle('is-waiting', !!ttsRt.waiting && ttsRt.playing);
    bar.classList.toggle('is-error', !!ttsRt.error);
    $('ttsTitle').textContent = ttsRt.title;
    const pos = $('ttsPos');
    if (ttsRt.error) pos.textContent = ttsRt.error.msg;
    else if (ttsRt.retryNote && ttsRt.playing) pos.textContent = ttsRt.retryNote;
    else if (ttsRt.waiting && ttsRt.playing) pos.textContent = ttsRt.slowWait ? '朗讀服務暖機或忙碌中，請稍候（第一次約需 40 秒）…' : `第 ${n || 1} 句　生成中…`;
    else {
      const remain = ttsFmtRemain(ttsRemainingMs());
      // 總句數還沒算完（「57+」）時不顯示總數，改顯示剩下的時間
      pos.textContent = n ? `第 ${n}${open && remain ? '' : `／${m}${open ? '+' : ''}`} 句${remain ? `・${remain}` : ''}${ttsRt.sleep ? `　${ttsSleepText()}` : ''}` : '';
    }
    $('ttsProgressFill').style.width = m ? `${Math.round(n / m * 100)}%` : '0%';
    const regenBtn = $('ttsRegenBtn');
    if (regenBtn) {
      regenBtn.hidden = !ttsCanRegen(it);
      const busy = !!ttsRt.regenBusy;
      regenBtn.disabled = busy; regenBtn.setAttribute('aria-busy', busy ? 'true' : 'false');
      regenBtn.querySelector('span').textContent = busy ? '生成中…' : '重新生成';
    }
    const retry = $('ttsRetryBtn'); const skipBtn = $('ttsSkipBtn');
    const needLogin = !!ttsRt.error && ttsRt.error.kind === 'login';
    retry.hidden = !ttsRt.error || needLogin; skipBtn.hidden = !ttsRt.error || ttsRt.error.kind !== 'failed';
    $('ttsLoginBtn').hidden = !needLogin;
    // 讀誦圓滿：接著聽下一品／下一部、回聽經目錄
    const nx = !ttsRt.playing && ttsRt.ended ? ttsRt.afterListen : null;
    const nextBtn = $('ttsListenNextBtn'); const catBtn = $('ttsListenCatBtn');
    if (nextBtn) {
      nextBtn.hidden = !nx || !!nx.last;
      if (nx && !nx.last) { nextBtn.textContent = `接著聽${nx.label.replace(/^下一(品|部)：/, '')}`; nextBtn.setAttribute('aria-label', `接著聽${nx.label}`); nextBtn.title = nx.label; }
    }
    if (catBtn) catBtn.hidden = !nx;
    bar.classList.toggle('is-done-next', !!nx);
    const rate = ttsRate(); const v = ttsVoice();
    const rateBtn = $('ttsRateBtn');
    rateBtn.textContent = `${rate} 倍`; rateBtn.setAttribute('aria-label', `語速 ${rate} 倍，按一下調整`);
    const voiceBtn = $('ttsVoiceBtn');
    voiceBtn.textContent = v ? ttsVoiceShortName(v.name) : '音色'; voiceBtn.title = v ? v.name : ''; voiceBtn.setAttribute('aria-label', `音色：${v ? v.name : '未選擇'}，按一下更換`);
    const away = state.currentFile !== ttsRt.path || (!!ttsRt.lastRange && !ttsRangeVisible(ttsRt.lastRange)) || (!ttsRt.lastRange && !!it);
    $('ttsBackBtn').hidden = !away;
    // 面板
    const seek = $('ttsSeek');
    seek.max = String(Math.max(1, m)); seek.value = String(Math.max(1, n));
    const remainTxt = ttsFmtRemain(ttsRemainingMs());
    seek.setAttribute('aria-valuetext', `第 ${n} 句，共 ${m}${open ? ' 句以上' : ' 句'}${remainTxt ? `，${remainTxt}` : ''}`);
    seek.style.setProperty('--fill', m > 1 ? `${Math.round((Math.max(1, n) - 1) / (m - 1) * 100)}%` : '0%');
    $('ttsSeekNow').textContent = n ? `第 ${n} 句` : ''; // 剩餘時間只在播放列顯示，面板不重複
    const rs = $('ttsRate');
    rs.max = String(TTS_RATES.length - 1); rs.value = String(Math.max(0, TTS_RATES.findIndex(r => r >= rate - 0.001)));
    rs.setAttribute('aria-valuetext', `${rate} 倍`);
    rs.style.setProperty('--fill', `${Math.round(Number(rs.value) / Math.max(1, Number(rs.max)) * 100)}%`);
    $('ttsRateOut').textContent = `${rate} 倍`;
    document.querySelectorAll('#ttsRatePresets [data-rate]').forEach(b => b.setAttribute('aria-pressed', Math.abs(Number(b.dataset.rate) - rate) < 0.001 ? 'true' : 'false'));
    const sl = $('ttsSleep'); if (sl && document.activeElement !== sl) sl.value = !ttsRt.sleep ? '' : ttsRt.sleep.section ? 'section' : sl.value || '';
    if (!$('ttsPanel').hidden && !ttsRt.offlineBusy) renderTtsOffline();
    renderTtsChant();
    syncTtsVoiceCards();
    const notice = $('ttsNotice'); const f = ttsRt.flags;
    let msg = '';
    if (ttsRt.endIndex >= 0 && f) msg = f.incomplete ? '引文太長，只朗讀所選的句子（未完整補全）。' : f.padded ? '選取太短，已補讀前後文。' : f.extended ? '已延伸至完整句：較淡底色的是補讀的部分。' : '';
    notice.textContent = msg; notice.hidden = !msg;
  }

  function setTtsPanelOpen(open) {
    const panel = $('ttsPanel'); const btn = $('ttsExpandBtn');
    if (!panel || !btn) return;
    if (open && panel.hidden) ttsTrack('feature', { key: 'panel' });
    panel.hidden = !open;
    btn.setAttribute('aria-expanded', open ? 'true' : 'false');
    btn.setAttribute('aria-label', open ? '收合朗讀設定' : '展開朗讀設定');
    const bar = $('ttsBar'); if (bar) bar.classList.toggle('is-open', open);
    if (open) requestAnimationFrame(ttsKeepCurrentAboveBar);
  }

  /** 面板展開後如果蓋住正在念的句子，把內文往上捲到播放列上方。 */
  function ttsKeepCurrentAboveBar() {
    const r = ttsRt.lastRange; const bar = $('ttsBar'); const scroller = $('content');
    if (!r || !bar || !scroller || bar.hidden || state.currentFile !== ttsRt.path) return;
    let rect; try { rect = r.getBoundingClientRect(); } catch (_) { return; }
    const top = bar.getBoundingClientRect().top;
    if (rect.bottom > top - 16) scroller.scrollBy({ top: rect.bottom - top + Math.min(120, top / 3), behavior: smoothBehavior() });
  }

  // ── 右上角：喇叭一按就開朗讀選單（第一項＝從這裡讀；朗讀中＝暫停／繼續）；Alt+R 仍可直接開始／暫停 ──
  const TTS_HINT_KEY = 'mdWebview-tts-hint-seen';
  function syncTtsStartBtn() {
    const b = $('ttsStartBtn'); if (!b) return;
    const st = !ttsRt.active ? '' : ttsRt.playing ? '（朗讀中）' : '（已暫停）';
    const label = `朗讀選單${st}`;
    if (b.getAttribute('aria-label') !== label) {
      b.setAttribute('aria-label', label);
      b.title = ttsKeyLabel(`朗讀${st}・Alt+R 直接${ttsRt.active ? (ttsRt.playing ? '暫停' : '繼續') : '從這裡讀'}`);
    }
    b.classList.toggle('is-playing', !!ttsRt.active && !!ttsRt.playing);
  }
  function setupTtsQuickEntry() {
    const hc = $('ttsHintClose'); if (hc) hc.addEventListener('click', () => hideTtsHint(true));
    // 播放中點一下內文的某一段：旁邊出現「從這段讀」
    const pill = $('ttsJumpPill');
    document.addEventListener('click', (e) => {
      if (!pill) return;
      if (e.target === pill) return;
      if (!pill.hidden) { pill.hidden = true; clearTimeout(ttsRt.jumpTimer); }
      if (!ttsRt.active || state.currentFile !== ttsRt.path) return;
      const body = $('markdownBody');
      if (!body || !body.contains(e.target) || e.target.closest('a, button, input, select, textarea, label, summary, sup, .tts-head-btn')) return;
      const sel = window.getSelection(); if (sel && !sel.isCollapsed) return;
      const block = e.target.closest('p, li, blockquote, h1, h2, h3, h4, h5, h6, td, dd, pre');
      if (!block || !body.contains(block)) return;
      const line = /^H[1-6]$/.test(block.tagName) ? ttsHeadingLine(block) : (() => { const a = block.querySelector('.line-anchor[data-line]'); return a ? parseInt(a.getAttribute('data-line'), 10) : 0; })();
      if (!line) return;
      pill.dataset.line = String(line);
      pill.hidden = false;
      const w = pill.offsetWidth || 90; const h = pill.offsetHeight || 36;
      // 寬螢幕：放在段落左邊的空白、對齊點的那一行，不蓋住經文；放不下（手機）才浮在點的位置上方
      const br = block.getBoundingClientRect(); const cont = $('content'); const minLeft = (cont ? cont.getBoundingClientRect().left : 0) + 8;
      if (br.left - w - 12 >= minLeft) {
        pill.style.left = `${Math.round(br.left - w - 12)}px`;
        pill.style.top = `${Math.round(Math.max(56, e.clientY - h / 2))}px`;
      } else {
        pill.style.left = `${Math.round(Math.max(8, Math.min(window.innerWidth - w - 8, e.clientX - w / 2)))}px`;
        pill.style.top = `${Math.round(Math.max(56, e.clientY - h - 14))}px`;
      }
      clearTimeout(ttsRt.jumpTimer);
      ttsRt.jumpTimer = setTimeout(() => { pill.hidden = true; }, 4000);
    });
    if (pill) pill.addEventListener('click', () => {
      pill.hidden = true; clearTimeout(ttsRt.jumpTimer);
      const line = parseInt(pill.dataset.line, 10);
      if (!line || !state.currentFile) return;
      ttsSetStartMode('tap');
      ttsStartFromLine(line, false);
    });
  }
  /** 第一次看到朗讀入口時，提示一次喇叭與 ▾ 的差別（看過或按過就不再出現）。 */
  function maybeShowTtsHint() {
    const hint = $('ttsHint'); const q = $('ttsStartBtn');
    if (!hint || !q || !hint.hidden || ttsRt.active || !state.currentFile || !ttsEnabled()) return;
    if (storage.get(TTS_HINT_KEY)) return;
    const r = q.getBoundingClientRect();
    if (!r.width) return;
    hint.hidden = false;
    const w = hint.offsetWidth;
    hint.style.top = `${Math.round(r.bottom + 8)}px`;
    hint.style.left = `${Math.round(Math.max(8, Math.min(window.innerWidth - w - 8, r.right - w + 24)))}px`;
    clearTimeout(ttsRt.hintTimer);
    ttsRt.hintTimer = setTimeout(() => hideTtsHint(false), 12000);
  }
  function hideTtsHint(seen) {
    const hint = $('ttsHint'); if (!hint) return;
    if (seen) storage.set(TTS_HINT_KEY, '1');
    if (!hint.hidden) { hint.hidden = true; clearTimeout(ttsRt.hintTimer); storage.set(TTS_HINT_KEY, '1'); }
  }

  // ── 管理員「重新生成這一句」：換一個 seed 再生成，換掉快取裡這句的音檔並立刻播新版 ──
  function ttsCanRegen(it) {
    return !!(state.isAdmin || state.isSingleUser) && !!it && !!ttsRt.path && ttsPlayable(it) && (Number.isInteger(it.i) || typeof it.id === 'string');
  }
  /**
   * 把瀏覽器裡這句的舊音檔從一般播放快取拿掉（舊版 Service Worker 不認得 ?r= 也不會再播舊檔）。
   * 離線下載那份不刪：新版 Service Worker 看到 ?r= 會用新檔蓋掉，離線時仍有得聽。
   */
  async function ttsForgetCachedAudio(sha) {
    if (!('caches' in window)) return;
    await caches.open('mdwebview-tts-v1').then(c => c.delete(`/api/tts/audio/${sha}`)).catch(() => {});
  }
  async function ttsRegenCurrent() {
    if (ttsRt.regenBusy) return;
    const k = ttsRt.pos; const it = ttsRt.items[k];
    if (!ttsCanRegen(it)) return;
    const token = ttsRt.token; const v = ttsVoice();
    // 先停在這一句：不然等生成的這段時間已經讀到下一句，新版就沒機會馬上聽
    ttsRt.playing = false; clearTimeout(ttsRt.gapTimer); clearTimeout(ttsRt.retryTimer);
    try { if (ttsRt.audio) ttsRt.audio.pause(); } catch (_) {}
    ttsRt.waiting = false;
    ttsRt.regenBusy = true; renderTtsBar(); updateTtsMediaSession();
    ttsAnnounce('重新生成這一句…');
    try {
      const body = { path: ttsRt.path, voice: v && v.id };
      if (typeof it.id === 'string') body.id = it.id; else body.i = it.i;
      await loadAdminScripts(); // ttsAdminApi 在 admin-tts.js（按需載入）
      const r = await ttsAdminApi('/api/admin/tts/regen', { method: 'POST', body });
      if (!r.ok) {
        const msg = r.status === 401 ? '管理員登入已過期，請重新登入' : ((r.data && r.data.error) || `無法重新生成（HTTP ${r.status}）`);
        showToast(`${msg}。按播放鍵繼續`, 'error', 6000); ttsAnnounce(msg);
        return;
      }
      const d = r.data;
      it.cached = true; it.sha = d.sha; it.ms = d.ms; it.warmed = false; it.retried = false;
      await ttsForgetCachedAudio(d.sha);
      if (token !== ttsRt.token || ttsRt.pos !== k) { showToast('已重新生成那一句', 'success'); return; }
      const bust = (String(d.url || '').match(/[?&]r=([0-9a-f]+)/) || [])[1] || String(Date.now());
      clearTimeout(ttsRt.retryTimer); clearTimeout(ttsRt.slowTimer);
      ttsRt.error = null; ttsRt.waiting = false; ttsRt.slowWait = false; ttsRt.retryNote = ''; ttsRt.ended = false;
      ttsRt.playing = true;
      ttsSetSrc(d.sha, bust);
      showToast(d.pinned ? '已重新生成並播放新版（釘選保留）' : '已重新生成並播放新版', 'success', 3500);
      ttsAnnounce('已重新生成，播放新版');
    } catch (err) {
      showToast(`無法重新生成：${err.message || err}`, 'error');
    } finally {
      ttsRt.regenBusy = false; renderTtsBar();
    }
  }

  // ── 讀者回報「這句念錯了」：只送這篇的第幾句，文字由伺服器從原檔取 ──
  function setupTtsReport() {
    const btn = $('ttsReportBtn'); const form = $('ttsReportForm');
    if (!btn || !form) return;
    btn.addEventListener('click', () => {
      const open = form.hidden;
      form.hidden = !open; btn.setAttribute('aria-expanded', open ? 'true' : 'false');
      if (open) $('ttsReportNote').focus();
    });
    form.addEventListener('submit', async (e) => {
      e.preventDefault();
      const it = ttsRt.items[ttsRt.pos];
      if (!it || !Number.isInteger(it.i) || !ttsRt.path) { showToast('這一句無法回報', 'info'); return; }
      const v = ttsVoice();
      try {
        await ttsApi('/api/tts/report', { path: ttsRt.path, i: it.i, voice: v && v.id, note: $('ttsReportNote').value.trim() });
        $('ttsReportNote').value = ''; form.hidden = true; btn.setAttribute('aria-expanded', 'false');
        showToast('已回報，謝謝！管理員會校正這句的讀音', 'success', 3500);
        ttsAnnounce('已回報這一句');
      } catch (err) { showToast(err.status === 429 ? '回報太頻繁，請稍後再試' : `無法回報：${err.message}`, 'error'); }
    });
  }

  // ── 第五階段：睡眠計時、讀完接下一篇、誦經模式、離線下載整篇 ──
  const TTS_OFFLINE_CACHE = 'mdwebview-tts-offline-v1';
  const TTS_BYTES_PER_MS = 8.3;     // AAC 64 kbps ≈ 8.3 KB／秒
  const TTS_MS_PER_CHAR = 260;      // 還沒生成的句子：每字約 0.26 秒（實測）

  /** 睡眠計時：{ until: 時間戳 } 或 { section: true }（讀到下一個標題前停）；null＝關閉。 */
  function ttsSetSleep(v) {
    clearTimeout(ttsRt.sleepTimer);
    if (v) ttsTrack('feature', { key: 'sleep' });
    if (v === 'section') ttsRt.sleep = { section: true };
    else if (Number(v) > 0) {
      ttsRt.sleep = { until: Date.now() + Number(v) * 60000 };
      // 前景時準時停；背景時計時器會被凍結，改由換句時檢查
      ttsRt.sleepTimer = setTimeout(() => ttsSleepCheck(true), Number(v) * 60000 + 500);
    } else ttsRt.sleep = null;
    renderTtsBar();
    ttsAnnounce(!ttsRt.sleep ? '已關閉睡眠計時' : ttsRt.sleep.section ? '讀完本節後停止' : `${v} 分鐘後停止`);
  }

  /** 時間到了就停（midSentence＝計時器觸發時：讓這一句讀完再停）。回傳是否該停。 */
  function ttsSleepCheck(midSentence) {
    const s = ttsRt.sleep;
    if (!s || !s.until || Date.now() < s.until) return false;
    if (midSentence) { s.due = true; return true; } // 等這一句播完（onTtsEnded 會看到 due）
    ttsRt.sleep = null;
    return true;
  }

  function ttsSleepText() {
    const s = ttsRt.sleep;
    if (!s) return '';
    if (s.section) return '讀完本節停止';
    const min = Math.max(0, Math.ceil((s.until - Date.now()) / 60000));
    return `${min} 分後停止`;
  }

  /** 經文庫中同一個資料夾的下一篇（依目錄樹順序）；沒有則 null。 */
  function ttsNextDocPath(path) {
    if (!path || path.startsWith('dict:') || !Array.isArray(state.treeData)) return null;
    let found = null;
    (function walk(nodes) {
      if (!Array.isArray(nodes) || found !== null) return;
      const files = nodes.filter(n => n.type === 'file');
      const k = files.findIndex(n => n.path === path);
      if (k >= 0) { found = files[k + 1] ? files[k + 1].path : ''; return; }
      for (const n of nodes) if (n.children) walk(n.children);
    })(state.treeData);
    return found || null;
  }

  /** 整篇讀完：設定了「讀完接著讀下一篇」就開下一篇從頭讀。回傳是否接上了。 */
  async function ttsContinueNextDoc() {
    if (!ttsPrefs().continueNext || ttsRt.endIndex >= 0 || ttsRt.stopLevel !== null || ttsRt.stopLine || ttsRt.listen) return false; // 聽經目錄的經讀完就停
    const next = ttsNextDocPath(ttsRt.path);
    if (!next) return false;
    const token = ttsRt.token;
    try { await openFile(next); } catch (_) { return false; }
    if (token !== ttsRt.token || state.currentFile !== next) return false;
    ttsAnnounce(`接著朗讀：${next.split('/').pop().replace(/\.md$/i, '')}`);
    ttsSetStartMode('next-doc');
    await ttsStartFromLine(1, false);
    return true;
  }

  // ── 誦經模式（B 方案）：全螢幕大字跟讀 ──
  function ttsChantOpen() { const d = $('ttsChant'); return !!d && !d.hidden; }

  function openTtsChant() {
    const d = $('ttsChant');
    if (!d || !ttsRt.active) return;
    ttsTrack('feature', { key: 'chant' });
    ttsRt.chantReturn = document.activeElement;
    d.hidden = false;
    document.body.classList.add('tts-chant-open');
    for (const id of ['ttsBar']) { const el = $(id); if (el) el.inert = true; }
    const app = document.querySelector('.app'); if (app) app.inert = true;
    renderTtsChant(true);
    setTtsPanelOpen(false);
    $('ttsChantPlay').focus();
    ttsAnnounce('誦經模式');
  }

  function closeTtsChant() {
    const d = $('ttsChant');
    if (!d || d.hidden) return;
    d.hidden = true;
    document.body.classList.remove('tts-chant-open');
    for (const id of ['ttsBar']) { const el = $(id); if (el) el.inert = false; }
    const app = document.querySelector('.app'); if (app) app.inert = false;
    const back = ttsRt.chantReturn;
    const target = back && document.contains(back) && !back.closest('[hidden]') ? back : $('ttsPlayBtn');
    target.focus();
    setTimeout(() => { if (document.activeElement === document.body) target.focus(); }, 0); // 其他 Esc 處理器可能把焦點移走
    ttsBackToPosition();
  }

  function renderTtsChant(force) {
    if (!ttsChantOpen()) return;
    const k = ttsRt.pos; const it = ttsRt.items[k];
    const prev = ttsNextPlayable(k - 1, -1), next = ttsNextPlayable(k + 1, 1);
    const cur = $('ttsChantCurrent');
    const text = it ? it.text : '';
    if (force || cur.dataset.k !== String(k)) {
      cur.dataset.k = String(k);
      cur.textContent = text;
      cur.classList.toggle('is-verse', !!it && it.kind === 'verse');
      cur.classList.toggle('is-heading', !!it && it.kind === 'heading');
      cur.classList.remove('tts-fade'); void cur.offsetWidth; cur.classList.add('tts-fade');
      $('ttsChantPrev').textContent = prev >= 0 ? ttsRt.items[prev].text : '';
      $('ttsChantNext').textContent = next >= 0 ? ttsRt.items[next].text : '';
    }
    const { n, m, open } = ttsCounts(); const v = ttsVoice();
    $('ttsChantTitle').textContent = ttsRt.title;
    const remain = ttsFmtRemain(ttsRemainingMs());
    // 與播放列一致：總句數還沒算完（「57+」）時改顯示剩下的時間
    $('ttsChantMeta').textContent = `第 ${n}${open && remain ? '' : `／${m}${open ? '+' : ''}`} 句${remain ? `・${remain}` : ''}${v ? `　${v.name}` : ''}${ttsRt.sleep ? `　${ttsSleepText()}` : ''}${ttsRt.waiting && ttsRt.playing ? '　生成中…' : ''}${ttsRt.error ? `　${ttsRt.error.msg}` : ''}`;
    const play = $('ttsChantPlay');
    play.innerHTML = ttsRt.playing ? TTS_ICON.pause : TTS_ICON.play;
    play.setAttribute('aria-label', ttsRt.playing ? '暫停' : '播放');
  }

  // ── 離線下載整篇 ──
  //
  // 「下載整篇」存的不只是音檔：斷網後要聽，還需要經文本身（/api/render，大檔是 section-index＋各段）、
  // 科判，以及朗讀的斷句（/api/tts/doc）。以前只存音檔，結果手機下載完、關掉網路，
  // 一開經就是「目前沒有網路」，朗讀鈕也不見了（朗讀狀態、斷句都要連網）。
  // 現在全部存進同一個不自動清理的快取（TTS_OFFLINE_CACHE）；Service Worker 斷網時從這裡回答經文，
  // 斷句與選取範圍則由 ttsOfflineApi 用存下來的斷句表照伺服器的規則算出來。
  function ttsOfflineMap() { return storage.getJson(STORAGE_KEYS.TTS_OFFLINE, {}) || {}; }
  function ttsOfflineKey(path, voiceId) { return `${voiceId}|${path}`; }
  /** 與 sw.js 的 offlineKey 同一套規則：路徑＋排序過的查詢參數（去掉只給前端捲動用的 line）。 */
  function offlineCacheKey(href) {
    const u = new URL(href, location.origin);
    u.searchParams.delete('line');
    u.searchParams.sort();
    const q = u.searchParams.toString();
    return u.pathname + (q ? `?${q}` : '');
  }
  /** 斷句表存在快取裡的鍵（不是真的 API，只是快取裡的名字）。 */
  function ttsOfflineDocKey(path, voiceId) { return offlineCacheKey(`/offline/tts-doc?path=${encodeURIComponent(path)}&voice=${encodeURIComponent(voiceId || '')}`); }

  /** 讀出某篇下載時存的斷句表；這個音色沒下載過就用同一篇其他已下載的音色。 */
  async function ttsOfflineManifest(path, voiceId) {
    if (!path || !window.caches) return null;
    const map = ttsOfflineMap();
    const voices = [voiceId, ...Object.keys(map).filter(k => k.endsWith(`|${path}`)).map(k => k.slice(0, k.indexOf('|')))];
    if (!ttsRt.offlineDocs) ttsRt.offlineDocs = new Map();
    for (const v of voices) {
      if (!v || !map[ttsOfflineKey(path, v)]) continue;
      const key = ttsOfflineDocKey(path, v);
      if (ttsRt.offlineDocs.has(key)) return ttsRt.offlineDocs.get(key);
      try {
        const res = await (await caches.open(TTS_OFFLINE_CACHE)).match(key);
        if (!res) continue;
        const m = await res.json();
        if (m && Array.isArray(m.chapters)) { ttsRt.offlineDocs.set(key, m); return m; }
      } catch (_) { /* 快取讀不到：當作沒下載 */ }
    }
    return null;
  }

  /** 斷網時代替 /api/tts/doc 與 /api/tts/resolve（規則與 lib/tts.js handleDoc／handleResolve 相同，只是一次給整章）。 */
  async function ttsOfflineApi(url, body) {
    try {
      const u = new URL(url, location.origin);
      if (u.pathname === '/api/tts/doc' && !body) {
        const m = await ttsOfflineManifest(u.searchParams.get('path'), u.searchParams.get('voice'));
        return m ? ttsOfflineDocSlice(m, u.searchParams) : null;
      }
      if (u.pathname === '/api/tts/resolve' && body && body.start && body.end) {
        const m = await ttsOfflineManifest(body.path, body.voice);
        if (!m) return null;
        const a = Number(body.start.line) || 1; const b = Number(body.end.line) || a;
        const all = [].concat(...m.chapters.map((c, i) => m.sentences[i] || []));
        const picked = all.filter(x => (x.endLine || x.line) >= a && x.line <= b).map(x => Object.assign({}, x));
        if (!picked.length) return { empty: true, sentences: [] };
        const lastI = picked[picked.length - 1].i;
        return { sentences: picked, selFrom: picked[0].i, selTo: lastI, from: picked[0].i, to: lastI + 1, truncatedAt: null, flags: {}, offline: true };
      }
    } catch (_) {}
    return null;
  }

  function ttsOfflineDocSlice(m, q) {
    const chs = m.chapters || [];
    const base = { path: m.path, title: m.title, layer: m.layer, guessed: m.guessed, total: m.total, voice: m.voice, offline: true };
    const clamp = (v, lo, hi) => { const n = Math.floor(Number(v)); return Number.isFinite(n) ? Math.min(hi, Math.max(lo, n)) : lo; };
    let ci = -1;
    if (q.has('chapter')) ci = clamp(q.get('chapter'), 0, Math.max(0, chs.length - 1));
    else if (q.has('line')) {
      const line = clamp(q.get('line'), 1, 1e9);
      ci = 0;
      for (let k = 0; k < chs.length; k++) if (chs[k].line <= line) ci = k; else break;
    }
    if (ci < 0 || !chs.length) return Object.assign(base, { chapters: chs.map(c => Object.assign({}, c)) });
    const c = chs[ci];
    const offset = clamp(q.get('offset') || 0, 0, Math.max(0, c.to - c.from - 1));
    const from = c.from + offset;
    const sentences = (m.sentences[ci] || []).filter(x => x.i >= from).map(x => Object.assign({}, x));
    return Object.assign(base, { chapter: Object.assign({}, c, { i: ci, count: chs.length }), from, to: c.to, more: false, sentences });
  }

  /** 這一篇在目前音色下的全部句子（逐章、逐批向伺服器要）。manifest 有給就順便記下斷句表（離線用）。 */
  async function ttsAllSentences(path, token, manifest) {
    const out = [];
    const first = await ttsApi(ttsDocUrl(path, ''));
    const count = (first.chapters || []).length;
    if (manifest) Object.assign(manifest, { v: 1, path: first.path, title: first.title, layer: first.layer, guessed: first.guessed, total: first.total, voice: first.voice, chapters: first.chapters || [], sentences: [] });
    for (let c = 0; c < count; c++) {
      let offset = 0;
      if (manifest) manifest.sentences[c] = [];
      for (;;) {
        if (token !== ttsRt.offlineToken) return null;
        const d = await ttsApi(ttsDocUrl(path, `&chapter=${c}&offset=${offset}`));
        if (manifest) manifest.sentences[c].push(...d.sentences); // 同一批物件：之後生成好的 sha 也會記進去
        for (const s of d.sentences) if (s.kind !== 'skip' && s.sha) out.push(s);
        if (!d.more) break;
        offset = d.to - d.chapter.from;
      }
    }
    return out;
  }

  /** API 每秒限 30 次：整篇下載一下子送出幾十個請求，撞到 429 就等一下再試。 */
  async function fetchRetry429(url) {
    let res = null;
    for (let n = 0; n < 4; n++) {
      res = await fetch(url);
      if (res.status !== 429) break;
      await new Promise(r => setTimeout(r, 1100 + n * 600));
    }
    return res;
  }

  /**
   * 把這一篇離線要用的其他東西存進離線快取：斷句表、經文（小檔 /api/render；大檔 section-index＋每一段）、科判。
   * 回傳存了哪些鍵（移除時用）。經文存不到就丟錯（不能算下載完成）。
   */
  async function ttsSaveOfflineDoc(path, voiceId, manifest, cache) {
    const keys = [];
    const mk = ttsOfflineDocKey(path, voiceId);
    await cache.put(mk, new Response(JSON.stringify(manifest), { headers: { 'Content-Type': 'application/json; charset=utf-8' } }));
    keys.push(mk);
    if (ttsRt.offlineDocs) ttsRt.offlineDocs.delete(mk);
    const enc = encodeURIComponent(path);
    const save = async (href, optional) => {
      const res = await fetchRetry429(href);
      if (!res || !res.ok) { if (optional) return null; throw new Error(`經文存檔失敗（HTTP ${res ? res.status : '—'}）`); }
      const key = offlineCacheKey(href);
      await cache.put(key, res.clone());
      keys.push(key);
      return res;
    };
    if (isVirtualizedFile(path)) {
      const si = await (await save(`/api/section-index?path=${enc}`)).json();
      for (const c of (si && si.chunks) || []) await save(`/api/render-chunk?path=${enc}&from=${c.from}&to=${c.to}`);
    } else {
      await save(`/api/render?path=${enc}`);
    }
    await save(`/api/kepan?path=${enc}`, true).catch(() => null); // 科判沒有也不影響閱讀
    return keys;
  }

  function renderTtsOffline(msg) {
    const box = $('ttsOffline'); if (!box) return;
    const path = ttsRt.path || state.currentFile; const v = ttsVoice();
    const rec = path && v ? ttsOfflineMap()[ttsOfflineKey(path, v.id)] : null;
    const busy = !!ttsRt.offlineBusy;
    // 舊版的下載只存了音檔、沒存經文與斷句，斷網後還是打不開：顯示「下載」讓使用者補存（已存的音檔不會重抓）
    const partial = !!rec && !Array.isArray(rec.docKeys);
    $('ttsOfflineBtn').hidden = busy || (!!rec && !partial);
    $('ttsOfflineCancel').hidden = !busy;
    $('ttsOfflineRemove').hidden = busy || !rec;
    if (msg !== undefined) ttsRt.offlineMsg = msg;
    else if (!busy) ttsRt.offlineMsg = '';
    const parts = path ? ttsPassages().filter(p => p.path === path).length : 0;
    const pl = $('ttsOfflineParts');
    if (pl) { pl.hidden = !parts; pl.textContent = parts ? `本篇另有 ${parts} 段離線段落 ›` : ''; }
    $('ttsOfflineInfo').textContent = ttsRt.offlineMsg || (partial ? '之前只下載了音檔，按「下載」補存經文，斷網才打得開' : rec ? `已下載 ${fmtTtsSize(rec.bytes)}・${rec.shas.length} 句，離線可聽` : '下載整篇（目前音色），沒有網路也能聽');
  }

  function fmtTtsSize(bytes) { return bytes >= 1048576 ? `${(bytes / 1048576).toFixed(1)} MB` : `${Math.max(1, Math.round(bytes / 1024))} KB`; }

  async function ttsDownloadOffline(forPath) {
    const path = (typeof forPath === 'string' && forPath) || ttsRt.path || state.currentFile; const v = ttsVoice();
    if (!path || !v || ttsRt.offlineBusy) return;
    ttsTrack('feature', { key: 'offline' });
    if (!window.caches) { renderTtsOffline('這個瀏覽器不支援離線儲存。'); return; }
    const token = ttsRt.offlineToken = (ttsRt.offlineToken || 0) + 1;
    if (!ttsRt.offlineListener) ttsRt.offlineListener = ttsListenerId('o'); // 跟播放分開：換音色不影響下載
    ttsRt.offlineCtl = new AbortController();
    ttsRt.offlineBusy = true; renderTtsOffline('正在整理這一篇的句子…');
    try {
      const manifest = {};
      const all = await ttsAllSentences(path, token, manifest);
      if (!all) return;
      if (!all.length) { renderTtsOffline('這一篇沒有可朗讀的文字。'); return; }
      const est = all.reduce((n, s) => n + (s.cached ? (s.ms || 3000) : s.text.length * TTS_MS_PER_CHAR) * TTS_BYTES_PER_MS, 0);
      const missing = all.filter(s => !s.cached).length;
      if (!confirm(`下載「${ttsDocTitleOf(path)}」共 ${all.length} 句，約 ${fmtTtsSize(est)}。${missing ? `其中 ${missing} 句還沒生成，要先生成，可能需要一段時間。` : ''}要開始嗎？`)) return;
      const cache = await caches.open(TTS_OFFLINE_CACHE);
      let done = 0, bytes = 0, failed = 0;
      for (let i = 0; i < all.length; i += 8) {
        if (token !== ttsRt.offlineToken) return;
        const batch = all.slice(i, i + 8);
        const need = batch.filter(s => !s.cached);
        if (need.length) {
          const got = await ttsEnsureFor(path, v.id, need, token);
          if (token !== ttsRt.offlineToken) return;
          for (const s of need) if (got.get(s) !== 'ready') failed++;
          if (need.some(s => ['login', 'quota', 'unavailable'].includes(got.get(s)))) {
            const st = need.map(s => got.get(s)).find(x => ['login', 'quota', 'unavailable'].includes(x));
            renderTtsOffline(st === 'login' ? '有些句子還沒生成，登入後才能下載整篇。' : st === 'quota' ? '這一小時的生成額度用完了，稍後再繼續。' : '朗讀服務暫時無法使用，稍後再試。');
            return;
          }
        }
        for (const s of batch) {
          if (!s.cached || !s.sha) continue;
          const url = `/api/tts/audio/${s.sha}`;
          try {
            if (!(await cache.match(url))) {
              const res = await fetchRetry429(url);
              if (res && res.ok) { bytes += Number(res.headers.get('content-length')) || 0; await cache.put(url, res); } else failed++;
            }
            else bytes += Number((await cache.match(url)).headers.get('content-length')) || 0;
          } catch (_) { failed++; }
          done++;
        }
        renderTtsOffline(`已下載 ${done}／${all.length} 句（${fmtTtsSize(bytes)}）…`);
      }
      // 經文、科判、斷句表：斷網後要打開這一篇、照斷句朗讀都靠它們
      let docKeys = null;
      if (!failed) {
        renderTtsOffline('正在存經文…');
        try { docKeys = await ttsSaveOfflineDoc(path, v.id, manifest, cache); } catch (err) { failed++; log.warn('離線存經文失敗', err); }
        // 經過 Service Worker 再要一次朗讀狀態與聽經目錄，讓它們的「最後一份」存進離線快取
        for (const u of ['/api/tts/status', '/api/listen/catalog', '/api/tree', '/api/tts/silence.wav']) await fetchRetry429(u).catch(() => null);
        if (token !== ttsRt.offlineToken) return;
      }
      const map = ttsOfflineMap();
      map[ttsOfflineKey(path, v.id)] = { shas: all.filter(s => s.cached).map(s => s.sha), bytes, at: Date.now(), docKeys: docKeys || [] };
      storage.setJson(STORAGE_KEYS.TTS_OFFLINE, map);
      if (failed) { delete map[ttsOfflineKey(path, v.id)]; storage.setJson(STORAGE_KEYS.TTS_OFFLINE, map); }
      ttsRt.offlineBusy = false;
      renderTtsOffline(failed ? `下載完成，但有 ${failed} 句失敗（${fmtTtsSize(bytes)}）。可以再按一次補下載。` : '');
      // 下載要好幾分鐘，面板可能早就關了：用 toast（同時會被螢幕閱讀器念出）告知結果。
      showToast(failed ? `離線下載未完成：${failed} 句失敗，可以再按一次補下載` : '已下載整篇，沒有網路也能收聽', failed ? 'warning' : 'success', failed ? 5000 : 3500);
      ttsPassagesChanged(); // 離線清單、段落「含在整篇」
    } catch (err) {
      if (token !== ttsRt.offlineToken) return; // 使用者按了取消：中斷的請求不算失敗
      renderTtsOffline(`下載失敗：${err.message}`);
    } finally {
      if (token === ttsRt.offlineToken && ttsRt.offlineBusy) { ttsRt.offlineBusy = false; renderTtsOffline(ttsRt.offlineMsg); }
    }
  }

  /** 和 ttsEnsure 相同，但不綁目前的朗讀（下載的是面板上這一篇，不一定正在播）。 */
  async function ttsEnsureFor(path, voiceId, list, token) {
    const out = new Map(); let todo = list.slice();
    for (let round = 0; todo.length && round < 12; round++) {
      if (token !== undefined && token !== ttsRt.offlineToken) break;
      const d = await ttsApi('/api/tts/speak', { path, voice: voiceId, ids: todo.map(s => s.i), priority: 'prefetch', listener: ttsRt.offlineListener, gen: token || 0 }, ttsRt.offlineCtl && ttsRt.offlineCtl.signal);
      const next = [];
      d.items.forEach((r, n) => {
        const s = todo[n]; if (!s) return;
        if (r.state === 'ready') { s.cached = true; s.sha = r.sha; s.ms = r.ms; out.set(s, 'ready'); }
        else if (r.state === 'pending' || r.state === 'cancelled') next.push(s); else out.set(s, r.state);
      });
      todo = next;
    }
    for (const s of todo) out.set(s, 'failed');
    return out;
  }

  /** 移除某篇（某音色）的整篇離線檔；沒給就是朗讀面板上這一篇、目前音色。段落還要用的句子與經文保留。 */
  async function ttsRemoveOffline(forPath, forVoice, quiet) {
    const path = (typeof forPath === 'string' && forPath) || ttsRt.path || state.currentFile;
    const voiceId = forVoice || (ttsVoice() || {}).id;
    if (!path || !voiceId) return;
    const map = ttsOfflineMap(); const key = ttsOfflineKey(path, voiceId); const rec = map[key];
    if (!rec) return;
    const use = ttsOfflineInUse(key, null); // 同一篇別的音色、離線段落還要用的音檔與經文
    delete map[key];
    storage.setJson(STORAGE_KEYS.TTS_OFFLINE, map);
    try {
      const cache = await caches.open(TTS_OFFLINE_CACHE);
      for (const s of rec.shas) if (!use.shas.has(s)) await cache.delete(`/api/tts/audio/${s}`);
      for (const k of rec.docKeys || []) if (!use.docs.has(k)) await cache.delete(k);
    } catch (_) {}
    if (ttsRt.offlineDocs) ttsRt.offlineDocs.clear();
    renderTtsOffline();
    if (!quiet) { showToast('已移除這一篇的離線檔', 'success'); ttsPassagesChanged(); }
  }

  // ── 離線段落：選一段經文存成離線朗讀（2026-12，使用者選定設計報告的建議） ──
  //
  // 入口：選字彈窗「更多」→ 存成離線朗讀；點已劃線處的彈窗「離線」。
  // 選取補成完整的句子（即使開了「只讀我選的字」），這樣音檔和整篇下載是同一批（以句子雜湊為名），不會重複佔空間。
  // 記錄（只存這台裝置，不跟帳號同步）在 localStorage TTS_PASSAGES；音檔、斷句、經文都放 TTS_OFFLINE_CACHE。
  // 經文：小檔存整篇 /api/render；大檔只存段落所在的區塊（加第一塊，打開時要用）。
  // 播放：打開那部經、跳到段落開頭，只念這段就停；「連續播放全部段落」一段接一段。
  const TTS_PASSAGE_MAX = 200;       // 一段最多 200 句（約 15 分鐘）；再長就請讀者下載整篇
  const passRt = { busy: new Map(), sheet: null, menu: null, ro: null, timer: null };

  function ttsPassages() { const a = storage.getJson(STORAGE_KEYS.TTS_PASSAGES, []); return Array.isArray(a) ? a.filter(p => p && p.id && p.path) : []; }
  function ttsSavePassages(list) { storage.setJson(STORAGE_KEYS.TTS_PASSAGES, list); ttsPassagesChanged(); }
  function ttsPassageKey(id) { return `/offline/tts-passage?id=${encodeURIComponent(id)}`; }
  function ttsPassageName(p) { return p.name || p.text || '離線段落'; }
  function ttsDocTitleOf(path) { return ttsCleanTitle(String(path || '').replace(/^dict:/, '').split('/').pop().replace(/\.md$/i, '')); }

  function ttsPassagesChanged() {
    schedulePassageMarks();
    renderOfflinePanes();
    updateOfflineCounts();
    if ($('ttsPanel') && !$('ttsPanel').hidden && !ttsRt.offlineBusy) renderTtsOffline();
  }

  /** 這部經（這個音色）整篇已下載、而且經文也存好了。 */
  function ttsWholeRec(path, voiceId) {
    const r = ttsOfflineMap()[ttsOfflineKey(path, voiceId)];
    return r && Array.isArray(r.docKeys) ? r : null;
  }

  /** 還有誰要用的音檔與經文鍵（移除時不能刪）。skipWhole／skipPassage：正在移除的那一筆。 */
  function ttsOfflineInUse(skipWhole, skipPassage) {
    const shas = new Set(); const docs = new Set();
    for (const [k, r] of Object.entries(ttsOfflineMap())) {
      if (k === skipWhole) continue;
      for (const s of r.shas || []) shas.add(s);
      for (const d of r.docKeys || []) docs.add(d);
    }
    for (const p of ttsPassages()) {
      if (p.id === skipPassage) continue;
      for (const s of p.shas || []) shas.add(s);
      for (const d of p.docKeys || []) docs.add(d);
    }
    return { shas, docs };
  }

  /** 段落在這台裝置實際多佔的空間：和整篇下載共用的句子不算。 */
  function ttsPassageOwnBytes(p) {
    const whole = ttsWholeRec(p.path, p.voice);
    if (!whole) return p.bytes || 0;
    const inWhole = new Set(whole.shas || []);
    let n = 0;
    (p.shas || []).forEach((s, i) => { if (!inWhole.has(s)) n += (p.sz && p.sz[i]) || 0; });
    return n;
  }

  function ttsPassageState(p) {
    if (passRt.busy.has(p.id)) return 'loading';
    return p.state === 'ready' ? 'ready' : 'partial';
  }

  // ── 確認面板（手機在下方、桌機置中） ──
  function passageSheet(o) {
    return new Promise((resolve) => {
      let el = passRt.sheet;
      if (!el) {
        el = passRt.sheet = document.createElement('div');
        el.className = 'tts-psheet-wrap';
        el.innerHTML = `<div class="tts-psheet-scrim"></div>
          <div class="tts-psheet" role="dialog" aria-modal="true" aria-labelledby="ttsPsheetTitle">
            <div class="tts-psheet-grab" aria-hidden="true"></div>
            <h2 class="tts-psheet-title" id="ttsPsheetTitle"></h2>
            <blockquote class="tts-psheet-quote"></blockquote>
            <dl class="tts-psheet-kv"></dl>
            <p class="tts-psheet-note" role="note"></p>
            <div class="tts-psheet-btns"><button type="button" class="tts-psheet-btn" data-ps="no">取消</button><button type="button" class="tts-psheet-btn primary" data-ps="ok"></button></div>
          </div>`;
        document.body.appendChild(el);
      }
      const ret = document.activeElement;
      el.querySelector('.tts-psheet-title').textContent = o.title || '存成離線朗讀';
      const q = el.querySelector('.tts-psheet-quote'); q.textContent = o.quote || ''; q.hidden = !o.quote;
      el.querySelector('.tts-psheet-kv').innerHTML = (o.rows || []).map(([k, v]) => `<dt>${escHtml(k)}</dt><dd>${escHtml(v)}</dd>`).join('');
      const note = el.querySelector('.tts-psheet-note'); note.textContent = o.note || ''; note.hidden = !o.note;
      const ok = el.querySelector('[data-ps="ok"]'); ok.textContent = o.ok || '存下來'; ok.hidden = o.ok === null;
      el.querySelector('[data-ps="no"]').textContent = o.cancel || '取消';
      el.hidden = false;
      requestAnimationFrame(() => el.classList.add('open'));
      const done = (v) => {
        el.classList.remove('open'); el.hidden = true;
        el.removeEventListener('click', onClick); document.removeEventListener('keydown', onKey, true);
        if (ret && ret.focus && document.contains(ret)) { try { ret.focus({ preventScroll: true }); } catch (_) {} }
        resolve(v);
      };
      const onClick = (e) => {
        if (e.target.classList.contains('tts-psheet-scrim')) return done(false);
        const b = e.target.closest('[data-ps]'); if (b) done(b.dataset.ps === 'ok');
      };
      const onKey = (e) => {
        if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); done(false); }
        else if (e.key === 'Tab') { // 焦點只在面板裡
          const f = Array.from(el.querySelectorAll('button')).filter(b => !b.hidden);
          const i = f.indexOf(document.activeElement);
          if (e.shiftKey && i <= 0) { e.preventDefault(); f[f.length - 1].focus(); }
          else if (!e.shiftKey && i === f.length - 1) { e.preventDefault(); f[0].focus(); }
        }
      };
      el.addEventListener('click', onClick); document.addEventListener('keydown', onKey, true);
      setTimeout(() => (ok.hidden ? el.querySelector('[data-ps="no"]') : ok).focus({ preventScroll: true }), 30);
    });
  }

  /** 選取範圍最前面的那個小標題（品名、分節），當段落的位置說明。 */
  function passageHeadingAt(range) {
    const body = $('markdownBody'); if (!body || !range) return '';
    let best = '';
    for (const h of body.querySelectorAll('h2, h3, h4, h5, h6')) {
      if (h.contains(range.startContainer) || (h.compareDocumentPosition(range.startContainer) & Node.DOCUMENT_POSITION_FOLLOWING)) best = h.textContent;
      else break;
    }
    return best.replace(/\s+/g, ' ').trim().slice(0, 30);
  }

  /** 從選取（或劃線）存成離線段落：算出句子 → 確認 → 背景下載。 */
  async function ttsPassageFromRange(range) {
    const body = $('markdownBody'); const path = state.currentFile;
    if (!body || !range || !path) return;
    if (!window.caches) { showToast('這個瀏覽器不支援離線儲存', 'warning'); return; }
    const idx = buildHighlightTextIndex(body);
    const a = ttsDomPos(idx, hlOffsetOf(idx, range.startContainer, range.startOffset));
    const b = ttsDomPos(idx, hlOffsetOf(idx, range.endContainer, range.endOffset));
    if (!a || !b) { showToast('這裡沒有可朗讀的文字', 'info'); return; }
    const heading = passageHeadingAt(range);
    await refreshTtsStatus(false);
    if (!ttsEnabled()) { showToast('這個網站沒有啟用朗讀', 'info'); return; }
    const v = ttsVoice(); if (!v) return;
    let d;
    try { d = await ttsApi('/api/tts/resolve', { path, voice: v.id, start: a, end: b, exact: false }); }
    catch (err) { showToast(navigator.onLine === false ? '目前沒有網路，連上網路後才能存' : `無法存成離線朗讀：${err.message}`, 'warning', 4000); return; }
    const sents = (d && d.sentences) || [];
    const play = sents.filter(s => s.kind !== 'skip' && s.sha);
    if (!play.length) { showToast('這裡沒有可朗讀的文字', 'info'); return; }
    const title = ttsDocTitleOf(path);
    const text = play.map(s => s.text).join('').replace(/\s+/g, '');
    // 太長：其實就是整篇了
    if (play.length > TTS_PASSAGE_MAX || (d.truncatedAt !== null && d.truncatedAt !== undefined)) {
      const go = await passageSheet({ title: '這段太長了', quote: text.slice(0, 60) + '…', note: `一段最多 ${TTS_PASSAGE_MAX} 句（約 15 分鐘）。要聽這麼長，建議下載整篇。`, ok: '下載整篇' });
      if (go) ttsDownloadOffline(path);
      return;
    }
    const whole = ttsWholeRec(path, v.id);
    const wholeSet = new Set(whole ? whole.shas : []);
    const allIn = !!whole && play.every(s => wholeSet.has(s.sha));
    const missing = play.filter(s => !s.cached).length;
    const ms = play.reduce((n, s) => n + (s.cached ? (s.ms || 3000) : s.text.length * TTS_MS_PER_CHAR), 0);
    const where = heading ? `${title}・${heading}` : title;
    if (!allIn) {
      const ok = await passageSheet({
        quote: text.length > 70 ? `${text.slice(0, 34)}……${text.slice(-30)}` : text,
        rows: [['範圍', `${where}・${play.length} 句${d.flags && d.flags.extended ? '（已補成完整句子）' : ''}`], ['音色', v.name], ['大小', `約 ${fmtTtsSize(ms * TTS_BYTES_PER_MS)}・約 ${fmtTtsSecs(ms)}`]]
          .concat(missing ? [['生成', `${missing} 句還沒生成，要先生成（約 ${fmtTtsSecs(missing * 9000)}）`]] : []),
        note: '存在這台裝置，沒有網路也能聽。換音色請先在朗讀面板換。'
      });
      if (!ok) return;
    }
    const sel = window.getSelection(); if (sel) sel.removeAllRanges();
    const rec = {
      id: `p${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`,
      path, title, heading, voice: v.id, voiceName: v.name, a, b,
      line: play[0].line, endLine: play[play.length - 1].endLine || play[play.length - 1].line,
      first: ttsPassageAnchor(play[0]), last: ttsPassageAnchor(play[play.length - 1]),
      n: play.length, ms, text: text.slice(0, 60), shas: play.map(s => s.sha), sz: [], bytes: 0, docKeys: [], at: Date.now(), state: 'loading'
    };
    ttsTrack('feature', { key: 'offline-passage' });
    const list = ttsPassages(); list.push(rec); ttsSavePassages(list);
    ttsPassageDownload(rec, play, allIn);
  }

  /** 頁邊記號定位用：句子的行號與位移（ttsLocate 用得到的欄位）。 */
  function ttsPassageAnchor(s) { return { i: s.i, line: s.line, endLine: s.endLine, a: s.a, b: s.b, text: s.text, kind: s.kind }; }

  function fmtTtsSecs(ms) {
    const s = Math.max(1, Math.round(ms / 1000));
    return s < 60 ? `${s} 秒` : `${Math.round(s / 60)} 分鐘`;
  }

  function ttsPassageUpdate(id, patch) {
    const list = ttsPassages(); const p = list.find(x => x.id === id);
    if (!p) return null;
    Object.assign(p, patch); ttsSavePassages(list);
    return p;
  }

  /** 下載（或補下載）一段：生成 → 音檔 → 斷句 → 經文。sents：這段的句子（有 i、sha、text…）。 */
  async function ttsPassageDownload(rec, sents, quiet) {
    if (passRt.busy.has(rec.id)) return;
    passRt.busy.set(rec.id, { done: 0, total: sents.length });
    ttsPassagesChanged();
    if (!ttsRt.offlineListener) ttsRt.offlineListener = ttsListenerId('o');
    let failed = 0; let stop = '';
    const shas = []; const sz = []; let bytes = 0;
    try {
      const cache = await caches.open(TTS_OFFLINE_CACHE);
      for (let i = 0; i < sents.length && !stop; i += 8) {
        if (!ttsPassages().some(x => x.id === rec.id)) return; // 下載中被移除
        const batch = sents.slice(i, i + 8);
        const need = batch.filter(s => !s.cached);
        if (need.length) {
          const got = await ttsEnsureFor(rec.path, rec.voice, need);
          const bad = need.map(s => got.get(s)).find(x => ['login', 'quota', 'unavailable'].includes(x));
          if (bad) { stop = bad; break; }
          for (const s of need) if (got.get(s) !== 'ready') failed++;
        }
        for (const s of batch) {
          if (!s.cached || !s.sha) continue;
          const url = `/api/tts/audio/${s.sha}`;
          let n = 0;
          try {
            const hit = await cache.match(url);
            if (hit) n = Number(hit.headers.get('content-length')) || 0;
            else {
              const res = await fetchRetry429(url);
              if (res && res.ok) { n = Number(res.headers.get('content-length')) || 0; await cache.put(url, res); } else { failed++; continue; }
            }
          } catch (_) { failed++; continue; }
          shas.push(s.sha); sz.push(n); bytes += n;
        }
        passRt.busy.set(rec.id, { done: Math.min(sents.length, i + batch.length), total: sents.length });
        schedulePassageMarks(); renderOfflinePanes();
      }
      let docKeys = [];
      if (!stop && !failed) {
        try { docKeys = await ttsSavePassageDoc(rec, sents, cache); } catch (err) { failed++; log.warn('離線段落存經文失敗', err); }
        for (const u of ['/api/tts/status', '/api/tree', '/api/tts/silence.wav']) await fetchRetry429(u).catch(() => null);
      }
      const ok = !stop && !failed;
      const p = ttsPassageUpdate(rec.id, { shas: shas.length ? shas : rec.shas, sz, bytes, docKeys: docKeys.length ? docKeys : (rec.docKeys || []), state: ok ? 'ready' : 'partial' });
      if (!p) return;
      if (ok) {
        if (!quiet || !ttsWholeRec(rec.path, rec.voice)) showToast(`已存成離線朗讀・${p.n} 句 ${fmtTtsSize(ttsPassageOwnBytes(p) || bytes)}`, 'success', TOAST_ACTION_MIN_MS, { action: { label: '查看', onClick: () => openLibrary('offline') } });
        else showToast('已存成離線朗讀（已含在整篇下載，不另佔空間）', 'success', TOAST_ACTION_MIN_MS, { action: { label: '查看', onClick: () => openLibrary('offline') } });
      } else {
        const why = stop === 'login' ? '有些句子還沒生成，登入後才能存' : stop === 'quota' ? '這一小時的生成額度用完了，稍後再補' : stop === 'unavailable' ? '朗讀服務暫時無法使用，稍後再補' : `${failed} 句沒存到，連上網路後可以補下載`;
        showToast(`離線段落未完成：${why}`, 'warning', 6000, stop === 'login' ? { action: { label: '登入', onClick: () => openAccountAuth('login') } } : { action: { label: '查看', onClick: () => openLibrary('offline') } });
      }
    } catch (err) {
      ttsPassageUpdate(rec.id, { state: 'partial' });
      showToast(`離線段落下載失敗：${err.message}`, 'warning', 5000);
    } finally {
      passRt.busy.delete(rec.id);
      ttsPassagesChanged();
    }
  }

  /** 段落的斷句（給播放用）與經文（打開那部經用）存進離線快取，回傳存了哪些鍵。 */
  async function ttsSavePassageDoc(rec, sents, cache) {
    const keys = [];
    const pk = ttsPassageKey(rec.id);
    const meta = { v: 1, id: rec.id, path: rec.path, voice: rec.voice, sentences: sents.map(s => Object.assign({}, s, { cached: true })) };
    await cache.put(pk, new Response(JSON.stringify(meta), { headers: { 'Content-Type': 'application/json; charset=utf-8' } }));
    keys.push(pk);
    const enc = encodeURIComponent(rec.path);
    const save = async (href, optional) => {
      const key = offlineCacheKey(href);
      if (await cache.match(key)) { keys.push(key); return cache.match(key); } // 整篇或別段已經存過
      const res = await fetchRetry429(href);
      if (!res || !res.ok) { if (optional) return null; throw new Error(`經文存檔失敗（HTTP ${res ? res.status : '—'}）`); }
      await cache.put(key, res.clone());
      keys.push(key);
      return res;
    };
    if (isVirtualizedFile(rec.path)) {
      const si = await (await save(`/api/section-index?path=${enc}`)).json();
      const chunks = (si && si.chunks) || [];
      chunks.forEach((c, i) => {
        const next = chunks[i + 1] ? chunks[i + 1].lineStart : Infinity;
        c.keep = i === 0 || (c.lineStart <= rec.endLine && next > rec.line); // 第一塊＋段落所在的區塊
      });
      for (const c of chunks) if (c.keep) await save(`/api/render-chunk?path=${enc}&from=${c.from}&to=${c.to}`);
    } else {
      await save(`/api/render?path=${enc}`);
    }
    await save(`/api/kepan?path=${enc}`, true).catch(() => null);
    return keys;
  }

  async function ttsPassageSentences(p) {
    try {
      const res = await (await caches.open(TTS_OFFLINE_CACHE)).match(ttsPassageKey(p.id));
      if (!res) return null;
      const m = await res.json();
      return m && Array.isArray(m.sentences) && m.sentences.length ? m.sentences : null;
    } catch (_) { return null; }
  }

  /** 補下載（之前沒存完的段落）。 */
  async function ttsPassageRetry(id) {
    const p = ttsPassages().find(x => x.id === id); if (!p) return;
    let sents = null;
    try {
      const d = await ttsApi('/api/tts/resolve', { path: p.path, voice: p.voice, start: p.a, end: p.b, exact: false });
      sents = ((d && d.sentences) || []).filter(s => s.kind !== 'skip' && s.sha);
    } catch (err) { showToast(navigator.onLine === false ? '目前沒有網路，連上網路後再補下載' : `補下載失敗：${err.message}`, 'warning'); return; }
    if (!sents.length) { showToast('找不到這段經文了，可能已經改版', 'warning'); return; }
    ttsPassageUpdate(id, { state: 'loading', n: sents.length, shas: sents.map(s => s.sha), first: ttsPassageAnchor(sents[0]), last: ttsPassageAnchor(sents[sents.length - 1]) });
    ttsPassageDownload(Object.assign({}, p, { n: sents.length }), sents, true);
  }

  async function ttsRemovePassage(id, quiet) {
    const list = ttsPassages(); const p = list.find(x => x.id === id);
    if (!p) return;
    passRt.busy.delete(id);
    const use = ttsOfflineInUse(null, id);
    ttsSavePassages(list.filter(x => x.id !== id));
    try {
      const cache = await caches.open(TTS_OFFLINE_CACHE);
      for (const s of p.shas || []) if (!use.shas.has(s)) await cache.delete(`/api/tts/audio/${s}`);
      for (const k of p.docKeys || []) if (!use.docs.has(k)) await cache.delete(k);
      await cache.delete(ttsPassageKey(id));
    } catch (_) {}
    if (ttsRt.offlineDocs) ttsRt.offlineDocs.clear();
    if (!quiet) showToast('已移除這段離線朗讀', 'success');
  }

  // ── 播放 ──
  async function ttsPlayPassage(p, queue) {
    ttsUnlock(); // 在使用者手勢內先解鎖 iOS 的 <audio>
    const sents = await ttsPassageSentences(p);
    if (!sents) { showToast(ttsPassageState(p) === 'loading' ? '這段還在下載，稍等一下' : '這段的離線資料不完整，請在離線清單補下載', 'warning', 4000); return; }
    try { if (state.currentFile !== p.path) await openFile(p.path, p.line); else if (window.mdwScrollToLine) window.mdwScrollToLine(p.line); else scrollToLine(p.line); } catch (_) { return; }
    if (state.currentFile !== p.path) return;
    ttsRt.nextPassage = { id: p.id, name: ttsPassageName(p), heading: p.heading || '', queue: queue || null };
    ttsSetStartMode('passage');
    await ttsBegin(async (token) => {
      if (token !== ttsRt.token) return -1;
      ttsRt.items = sents.map(s => Object.assign({}, s, { cached: true }));
      ttsRt.endIndex = ttsRt.items.length - 1; // 只念這段就停
      ttsRt.selFrom = ttsRt.items[0].i; ttsRt.selTo = ttsRt.items[ttsRt.items.length - 1].i;
      ttsRt.selOnly = true; ttsRt.flags = {};
      return ttsNextPlayable(0, 1);
    });
    ttsRt.nextPassage = null;
    ttsAnnounce(`播放離線段落${p.heading ? ` ${p.heading}` : ''}，${p.n} 句，播完停止`);
  }

  /** 依清單順序（經名、行號）一段接一段播。 */
  function ttsPassageQueueAll() {
    const list = ttsPassageSorted().filter(p => ttsPassageState(p) === 'ready');
    if (!list.length) { showToast('還沒有存好的離線段落', 'info'); return; }
    ttsPlayPassage(list[0], list.slice(1).map(p => p.id));
  }

  function ttsPassageSorted() {
    const cur = state.currentFile;
    return ttsPassages().sort((x, y) => (x.path === cur ? 0 : 1) - (y.path === cur ? 0 : 1) || ttsDocTitleOf(x.path).localeCompare(ttsDocTitleOf(y.path), 'zh-Hant') || x.path.localeCompare(y.path) || x.line - y.line);
  }

  /** ttsFinish 呼叫：段落播完的訊息，有排隊就接下一段。 */
  function ttsPassageFinished() {
    const P = ttsRt.passage; if (!P) return '';
    let msg = `離線段落播完了${P.heading ? `（${P.heading}）` : ''}`;
    const q = (P.queue || []).slice();
    while (q.length) {
      const next = ttsPassages().find(x => x.id === q[0] && ttsPassageState(x) === 'ready');
      q.shift();
      if (next) { msg += '，接著播下一段'; setTimeout(() => ttsPlayPassage(next, q), 900); break; }
    }
    return msg;
  }

  // ── 經文頁邊記號：段落開頭一個小耳機＋細線標到段落結尾 ──
  function schedulePassageMarks() {
    clearTimeout(passRt.timer);
    passRt.timer = setTimeout(renderPassageMarks, 140);
  }

  function ensurePassageLayer(body) {
    let layer = $('ttsPassageMarks');
    if (!layer) {
      layer = document.createElement('div');
      layer.id = 'ttsPassageMarks';
      layer.className = 'tts-pmarks';
      layer.setAttribute('data-no-t2s', '');
      layer.addEventListener('click', (e) => {
        const b = e.target.closest('.tts-pmark'); if (!b) return;
        e.preventDefault(); e.stopPropagation();
        showPassageMenu(b);
      });
    }
    if (layer.parentNode !== body.parentNode) body.parentNode.insertBefore(layer, body);
    if (!passRt.ro && window.ResizeObserver) {
      passRt.ro = new ResizeObserver(() => schedulePassageMarks());
      passRt.ro.observe(body);
      window.addEventListener('resize', schedulePassageMarks);
    }
    return layer;
  }

  function renderPassageMarks() {
    const body = $('markdownBody');
    const layer = $('ttsPassageMarks');
    const path = state.currentFile;
    const list = path && ttsPrefs().passageMarks && document.body.classList.contains('tts-enabled') ? ttsPassages().filter(p => p.path === path) : [];
    if (!body || !body.parentNode || !list.length || !body.offsetParent) { if (layer) layer.textContent = ''; return; }
    const lay = ensurePassageLayer(body);
    const idx = buildHighlightTextIndex(body);
    const origin = lay.getBoundingClientRect();
    const br = body.getBoundingClientRect();
    const areaLeft = (($('content') || body.parentNode).getBoundingClientRect()).left;
    let html = '';
    for (const p of list) {
      const l1 = p.first ? ttsLocate(idx, p.first) : null;
      if (!l1) continue; // 那一段不在畫面上（大檔還沒載入）
      const l2 = (p.last && ttsLocate(idx, p.last)) || l1;
      const r = hlRangeOf(idx, l1[0], Math.max(l1[1], l2[1])); if (!r) continue;
      const rects = Array.from(r.getClientRects()).filter(x => x.height > 0);
      if (!rects.length) continue;
      const top = rects[0].top - origin.top;
      const bottom = Math.max(...rects.map(x => x.bottom)) - origin.top;
      const x = Math.max(areaLeft - origin.left + 2, br.left - origin.left - 24);
      const st = ttsPassageState(p); const prog = passRt.busy.get(p.id);
      const label = `離線段落：${ttsPassageName(p)}，${p.n} 句${st === 'loading' ? `，下載中${prog ? ` ${prog.done}／${prog.total}` : ''}` : st === 'partial' ? '，還沒存完' : ''}`;
      html += `<button type="button" class="tts-pmark ${st}" data-pmark="${escHtml(p.id)}" style="left:${Math.round(x)}px;top:${Math.round(top)}px;height:${Math.max(22, Math.round(bottom - top))}px" aria-label="${escHtml(label)}" title="${escHtml(label)}">`
        + `<svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" aria-hidden="true"><path d="M4 15v-3a8 8 0 0116 0v3"/><rect x="3" y="14" width="4" height="6.5" rx="1.5"/><rect x="17" y="14" width="4" height="6.5" rx="1.5"/></svg><i aria-hidden="true"></i></button>`;
    }
    lay.innerHTML = html;
  }

  function hidePassageMenu() { if (passRt.menu) passRt.menu.hidden = true; }

  function showPassageMenu(btn) {
    const p = ttsPassages().find(x => x.id === btn.getAttribute('data-pmark')); if (!p) return;
    let m = passRt.menu;
    if (!m) {
      m = passRt.menu = document.createElement('div');
      m.className = 'tts-pmenu'; m.setAttribute('role', 'menu'); m.hidden = true;
      document.body.appendChild(m);
      m.addEventListener('click', (e) => {
        const b = e.target.closest('[data-pm]'); if (!b) return;
        const q = ttsPassages().find(x => x.id === m.dataset.id);
        hidePassageMenu();
        if (!q) return;
        if (b.dataset.pm === 'play') ttsPlayPassage(q);
        else if (b.dataset.pm === 'retry') ttsPassageRetry(q.id);
        else if (b.dataset.pm === 'list') openLibrary('offline');
        else if (b.dataset.pm === 'del') ttsRemovePassage(q.id);
      });
      document.addEventListener('pointerdown', (e) => { if (!m.hidden && !m.contains(e.target) && !e.target.closest('.tts-pmark')) hidePassageMenu(); }, true);
      document.addEventListener('keydown', (e) => { if (e.key === 'Escape' && !m.hidden) hidePassageMenu(); });
    }
    const st = ttsPassageState(p);
    m.dataset.id = p.id;
    m.innerHTML = `<div class="tts-pmenu-head">${escHtml(p.heading || ttsDocTitleOf(p.path))}・${p.n} 句${st === 'loading' ? '・下載中' : ''}</div>`
      + (st === 'partial' ? '<button type="button" role="menuitem" data-pm="retry">補下載</button>' : `<button type="button" role="menuitem" data-pm="play"${st === 'loading' ? ' disabled' : ''}>▶ 播放這段</button>`)
      + '<button type="button" role="menuitem" data-pm="list">離線清單</button><button type="button" role="menuitem" data-pm="del">移除離線檔</button>';
    m.hidden = false;
    const r = btn.getBoundingClientRect();
    const w = m.offsetWidth; const h = m.offsetHeight;
    m.style.left = `${Math.max(8, Math.min(window.innerWidth - w - 8, r.left))}px`;
    m.style.top = `${Math.max(8, Math.min(window.innerHeight - h - 8, r.top + 24))}px`;
    const first = m.querySelector('button:not([disabled])'); if (first) first.focus({ preventScroll: true });
  }

  // ── 「離線」分頁：整篇與段落、空間用量 ──
  function offlineEntries() {
    const groups = new Map();
    const add = (path) => { if (!groups.has(path)) groups.set(path, { path, title: ttsDocTitleOf(path), whole: [], parts: [] }); return groups.get(path); };
    const voiceName = (id) => { const v = ttsVoices().find(x => x.id === id); return v ? v.name : id; };
    for (const [k, r] of Object.entries(ttsOfflineMap())) {
      const i = k.indexOf('|'); if (i < 0) continue;
      add(k.slice(i + 1)).whole.push({ key: k, voice: k.slice(0, i), voiceName: voiceName(k.slice(0, i)), r });
    }
    for (const p of ttsPassageSorted()) add(p.path).parts.push(p);
    const cur = state.currentFile;
    return [...groups.values()].sort((x, y) => (x.path === cur ? 0 : 1) - (y.path === cur ? 0 : 1) || x.title.localeCompare(y.title, 'zh-Hant'));
  }

  function offlineCount() { return Object.keys(ttsOfflineMap()).length + ttsPassages().length; }

  function updateOfflineCounts() {
    const n = offlineCount();
    for (const id of ['spCountOffline', 'libraryCountOffline']) { const el = $(id); if (el) el.textContent = n ? String(n) : ''; }
  }

  function offlinePaneHosts() {
    const out = [];
    const sp = $('notesPanelOffline'); if (sp && !sp.hidden) out.push(sp);
    const dr = $('libraryOfflinePane'); if (dr && !dr.hidden) out.push(dr);
    return out;
  }

  function renderOfflinePanes() { for (const h of offlinePaneHosts()) renderOfflinePane(h); }

  const OFFL_PLAY = '<svg width="14" height="14" viewBox="0 0 16 16" fill="currentColor" aria-hidden="true"><path d="M4 2.8v10.4a.6.6 0 00.9.52l8.6-5.2a.6.6 0 000-1.04L4.9 2.28A.6.6 0 004 2.8z"/></svg>';

  function renderOfflinePane(host) {
    const groups = offlineEntries();
    const open = host.dataset.open || '';
    let wholeBytes = 0; let partBytes = 0; let nWhole = 0; let nPart = 0;
    for (const g of groups) {
      for (const w of g.whole) { wholeBytes += w.r.bytes || 0; nWhole++; }
      for (const p of g.parts) { partBytes += ttsPassageOwnBytes(p); nPart++; }
    }
    if (!groups.length) {
      host.innerHTML = `<div class="offl-empty"><p>還沒有離線朗讀。</p><p>選一段經文，在選字彈窗的「更多」按「存成離線朗讀」；或在朗讀面板「離線收聽」下載整篇。存好的內容沒有網路也能聽。</p></div>`;
      return;
    }
    const total = wholeBytes + partBytes;
    const pct = (n) => total ? Math.max(n ? 2 : 0, Math.round(n / total * 100)) : 0;
    let html = `<div class="offl-store"><div class="offl-store-top"><span>已用 <b>${fmtTtsSize(total || 1)}</b></span><small id="offlQuota-${host.id}"></small></div>`
      + `<div class="offl-meter" aria-hidden="true"><b class="w" style="width:${pct(wholeBytes)}%"></b><b class="p" style="width:${pct(partBytes)}%"></b></div>`
      + `<div class="offl-legend">${nWhole ? `<span><i class="w"></i>整篇 ${nWhole} 部・${fmtTtsSize(wholeBytes || 1)}</span>` : ''}${nPart ? `<span><i class="p"></i>段落 ${nPart} 段・${partBytes ? fmtTtsSize(partBytes) : '含在整篇'}</span>` : ''}</div></div>`;
    for (const g of groups) {
      const sub = [g.whole.length ? '整篇' : '', g.parts.length ? `${g.parts.length} 段` : ''].filter(Boolean).join('＋');
      html += `<div class="offl-group"><h3 class="offl-gt" title="${escHtml(g.path)}">${escHtml(g.title)}${g.path === state.currentFile ? '<span class="offl-here">本篇</span>' : ''}</h3><small>${escHtml(sub)}</small></div>`;
      for (const w of g.whole) {
        const rid = `w:${w.key}`; const isOpen = open === rid;
        const partial = !Array.isArray(w.r.docKeys);
        html += `<div class="offl-row${isOpen ? ' open' : ''}"><button type="button" class="offl-play" data-offl="play-whole" data-k="${escHtml(w.key)}" aria-label="從頭播放 ${escHtml(g.title)}（整篇）">${OFFL_PLAY}</button>`
          + `<button type="button" class="offl-main" data-offl="more" data-k="${escHtml(rid)}" aria-expanded="${isOpen}"><span class="offl-q"><span class="offl-badge">整篇</span>${escHtml(g.title)}</span>`
          + `<span class="offl-m">${(w.r.shas || []).length} 句・${escHtml(w.voiceName)}・${fmtTtsSize(w.r.bytes || 1)}${partial ? '・經文沒存' : ''}</span></button>`
          + `<button type="button" class="offl-more" data-offl="more" data-k="${escHtml(rid)}" aria-expanded="${isOpen}" aria-label="更多：${escHtml(g.title)} 整篇">⋯</button>`
          + (isOpen ? `<div class="offl-acts"><button type="button" data-offl="open" data-path="${escHtml(g.path)}">到經文</button><button type="button" data-offl="del-whole" data-k="${escHtml(w.key)}" class="danger">移除整篇</button></div>` : '')
          + '</div>';
      }
      for (const p of g.parts) {
        const rid = `p:${p.id}`; const isOpen = open === rid;
        const st = ttsPassageState(p); const prog = passRt.busy.get(p.id);
        const own = ttsPassageOwnBytes(p);
        const inWhole = st === 'ready' && !!ttsWholeRec(p.path, p.voice) && own === 0;
        const vn = p.voiceName || p.voice;
        const meta = [p.heading, `${p.n} 句`, vn,
          st === 'loading' ? `下載中 ${prog ? `${prog.done}／${prog.total}` : ''}` : st === 'partial' ? '還沒存完' : (inWhole ? '含在整篇' : fmtTtsSize(own || 1))].filter(Boolean).join('・');
        html += `<div class="offl-row ${st}${isOpen ? ' open' : ''}"><button type="button" class="offl-play" data-offl="${st === 'partial' ? 'retry' : 'play'}" data-id="${escHtml(p.id)}"${st === 'loading' ? ' disabled' : ''} aria-label="${st === 'partial' ? '補下載' : '播放'}：${escHtml(ttsPassageName(p))}">${st === 'partial' ? '↻' : OFFL_PLAY}</button>`
          + `<button type="button" class="offl-main" data-offl="more" data-k="${escHtml(rid)}" aria-expanded="${isOpen}"><span class="offl-q">${escHtml(ttsPassageName(p))}</span><span class="offl-m">${escHtml(meta)}</span></button>`
          + `<button type="button" class="offl-more" data-offl="more" data-k="${escHtml(rid)}" aria-expanded="${isOpen}" aria-label="更多：${escHtml(ttsPassageName(p))}">⋯</button>`
          + (isOpen ? `<div class="offl-acts"><button type="button" data-offl="goto" data-id="${escHtml(p.id)}">到經文</button><button type="button" data-offl="rename" data-id="${escHtml(p.id)}">改名</button>`
            + (ttsWholeRec(p.path, p.voice) ? '' : `<button type="button" data-offl="whole" data-path="${escHtml(p.path)}">改存整篇</button>`)
            + (st === 'partial' ? `<button type="button" data-offl="retry" data-id="${escHtml(p.id)}">補下載</button>` : '')
            + `<button type="button" data-offl="del" data-id="${escHtml(p.id)}" class="danger">移除</button></div>` : '')
          + '</div>';
      }
    }
    html += `<div class="offl-foot">${nPart > 1 ? `<button type="button" class="offl-btn primary" data-offl="queue">${OFFL_PLAY}連續播放全部段落</button>` : ''}<button type="button" class="offl-btn" data-offl="clear">全部移除</button></div>`;
    host.innerHTML = html;
    if (navigator.storage && navigator.storage.estimate) {
      navigator.storage.estimate().then((est) => {
        const el = document.getElementById(`offlQuota-${host.id}`);
        if (el && est && est.quota) el.textContent = `裝置可用約 ${fmtTtsSize(Math.max(0, est.quota - (est.usage || 0)))}`;
      }).catch(() => {});
    }
  }

  async function onOfflinePaneClick(e) {
    const host = e.currentTarget;
    const b = e.target.closest('[data-offl]'); if (!b || b.disabled) return;
    const act = b.dataset.offl; const id = b.dataset.id;
    const p = id ? ttsPassages().find(x => x.id === id) : null;
    const leave = () => { if (isLibraryDrawerOpen()) closeLibrary(false); };
    if (act === 'more') {
      host.dataset.open = host.dataset.open === b.dataset.k ? '' : b.dataset.k;
      renderOfflinePane(host);
      const nb = host.querySelector(`.offl-more[data-k="${CSS.escape(b.dataset.k)}"]`); if (nb) nb.focus({ preventScroll: true });
      return;
    }
    if (act === 'play' && p) { leave(); return ttsPlayPassage(p); }
    if (act === 'retry' && p) return ttsPassageRetry(p.id);
    if (act === 'goto' && p) { leave(); return openFile(p.path, p.line); }
    if (act === 'open') { leave(); return openFile(b.dataset.path); }
    if (act === 'play-whole') {
      const k = b.dataset.k; const path = k.slice(k.indexOf('|') + 1);
      leave(); ttsUnlock();
      try { if (state.currentFile !== path) await openFile(path); } catch (_) { return; }
      if (state.currentFile === path) { ttsSetStartMode('offline'); ttsStartFromLine(1); }
      return;
    }
    if (act === 'rename' && p) {
      const name = prompt('段落名稱（清單上顯示的文字）', ttsPassageName(p));
      if (name === null) return;
      ttsPassageUpdate(p.id, { name: name.trim().slice(0, 60) });
      return;
    }
    if (act === 'whole') {
      const path = b.dataset.path; leave();
      try { if (state.currentFile !== path) await openFile(path); } catch (_) { return; }
      if (state.currentFile === path) ttsDownloadOffline(path);
      return;
    }
    if (act === 'del' && p) { host.dataset.open = ''; return ttsRemovePassage(p.id); }
    if (act === 'del-whole') {
      const k = b.dataset.k; const i = k.indexOf('|');
      host.dataset.open = '';
      await ttsRemoveOffline(k.slice(i + 1), k.slice(0, i));
      ttsPassagesChanged();
      return;
    }
    if (act === 'queue') { leave(); return ttsPassageQueueAll(); }
    if (act === 'clear') {
      const n = offlineCount();
      if (!confirm(`確定要移除這台裝置上全部 ${n} 項離線朗讀？之後要聽需要網路。`)) return;
      for (const q of ttsPassages()) await ttsRemovePassage(q.id, true);
      for (const k of Object.keys(ttsOfflineMap())) { const i = k.indexOf('|'); await ttsRemoveOffline(k.slice(i + 1), k.slice(0, i), true); }
      ttsPassagesChanged();
      showToast('已移除全部離線朗讀', 'success');
    }
  }

  function setupOfflinePassages() {
    for (const id of ['notesPanelOffline', 'libraryOfflinePane']) { const el = $(id); if (el) el.addEventListener('click', onOfflinePaneClick); }
    updateOfflineCounts();
    // 另一個分頁存了或移除了段落
    window.addEventListener('storage', (e) => { if (e.key === STORAGE_KEYS.TTS_PASSAGES || e.key === STORAGE_KEYS.TTS_OFFLINE) ttsPassagesChanged(); });
    // 重新整理時還在「下載中」的段落：其實已經停了，改成「還沒存完」
    const list = ttsPassages();
    if (list.some(p => p.state === 'loading')) { list.forEach(p => { if (p.state === 'loading') p.state = 'partial'; }); storage.setJson(STORAGE_KEYS.TTS_PASSAGES, list); }
  }

  function syncTtsSettings() {
    const sel = $('settingTtsVoice');
    if (!sel) return;
    const p = ttsPrefs(); const list = ttsVoices();
    sel.innerHTML = list.map(v => `<option value="${escHtml(v.id)}">${escHtml(v.name)}</option>`).join('');
    const def = list.find(v => v.id === p.voice) || list.find(v => v.id === (ttsRt.status && ttsRt.status.defaultVoice)) || list[0];
    if (def) sel.value = def.id;
    $('settingTtsRate').value = String(p.rate || 0);
    $('settingTtsSleep').value = p.sleepDefault || '';
    $('settingTtsFollow').checked = p.follow; $('settingTtsFocusFollow').checked = p.focusFollow;
    $('settingTtsContinue').checked = p.continueNext; $('settingTtsShortcuts').checked = p.shortcuts;
    $('settingTtsSelContinue').checked = p.selContinue; $('settingTtsExact').checked = p.exact;
    if ($('settingTtsPassageMarks')) $('settingTtsPassageMarks').checked = p.passageMarks;
  }

  /** 大綱每一列加「朗讀本節」（hover／focus 才明顯；觸控一直可見）。 */
  function decorateTtsToc() {
    if (!ttsEnabled()) return;
    document.querySelectorAll('#tocList .toc-item-row[data-target]').forEach(row => {
      if (row.querySelector('.toc-tts-btn')) return;
      const h = document.getElementById(row.dataset.target);
      if (!h || !ttsHeadingLine(h)) return;
      const b = document.createElement('button');
      b.type = 'button'; b.className = 'toc-tts-btn';
      const lab = row.querySelector('.toc-item-label');
      const name = ((lab || row).textContent || '').replace(/\s+/g, ' ').trim().slice(0, 60);
      b.setAttribute('aria-label', `朗讀本節：${name}`); b.title = '朗讀本節';
      b.innerHTML = TTS_ICON.speak;
      b.addEventListener('click', (e) => { e.stopPropagation(); ttsSetStartMode('toc'); ttsStartFromLine(ttsHeadingLine(h), true); });
      row.appendChild(b);
    });
  }

  function setupTtsPhase5() {
    const on = (id, ev, fn) => { const el = $(id); if (el) el.addEventListener(ev, fn); };
    on('ttsSleep', 'change', (e) => ttsSetSleep(e.target.value));
    // 面板只放音色、語速、聆聽方式；其他朗讀偏好集中在偏好設定的「朗讀」分頁
    on('ttsMoreBtn', 'click', () => { const b = $('userMenuSettingsBtn'); if (b) b.click(); const t = $('settingsTab-tts'); if (t) { t.click(); t.focus(); } });
    on('ttsChantBtn', 'click', () => openTtsChant());
    // 偏好設定視窗的朗讀區（與面板同步）
    const prefSel = (id, key, cast) => on(id, 'change', (e) => { ttsPrefs()[key] = cast(e.target.value); saveTtsPrefs(); syncTtsSettings(); renderTtsBar(); });
    prefSel('settingTtsVoice', 'voice', String);
    prefSel('settingTtsRate', 'rate', Number);
    prefSel('settingTtsSleep', 'sleepDefault', String);
    const prefChk = (id, key) => on(id, 'change', (e) => { ttsPrefs()[key] = e.target.checked; saveTtsPrefs(); renderTtsBar(); });
    prefChk('settingTtsFollow', 'follow'); prefChk('settingTtsFocusFollow', 'focusFollow');
    prefChk('settingTtsContinue', 'continueNext'); prefChk('settingTtsShortcuts', 'shortcuts');
    prefChk('settingTtsSelContinue', 'selContinue'); prefChk('settingTtsExact', 'exact');
    prefChk('settingTtsPassageMarks', 'passageMarks');
    on('settingTtsPassageMarks', 'change', () => renderPassageMarks());
    on('settingTtsContinue', 'change', (e) => { if (e.target.checked) ttsTrack('feature', { key: 'continue-next' }); });
    on('settingTtsFollow', 'change', (e) => { if (e.target.checked) ttsBackToPosition(); });
    on('ttsChantClose', 'click', () => closeTtsChant());
    on('ttsChantPlay', 'click', () => { ttsTogglePlay(); renderTtsChant(); });
    on('ttsChantPrevBtn', 'click', () => ttsStep(-1));
    on('ttsChantNextBtn', 'click', () => ttsStep(1));
    on('ttsOfflineBtn', 'click', () => ttsDownloadOffline());
    on('ttsOfflineParts', 'click', () => openLibrary('offline'));
    on('ttsOfflineCancel', 'click', () => {
      ttsRt.offlineToken = (ttsRt.offlineToken || 0) + 1; ttsRt.offlineBusy = false;
      if (ttsRt.offlineCtl) { try { ttsRt.offlineCtl.abort(); } catch (_) {} ttsRt.offlineCtl = null; }
      ttsCancelServer(ttsRt.offlineListener, ttsRt.offlineToken); // 還沒生成的句子不再排在 audio.cpp 前面
      renderTtsOffline('已取消下載。');
    });
    on('ttsOfflineRemove', 'click', () => ttsRemoveOffline());
    const chant = $('ttsChant');
    if (chant) chant.addEventListener('keydown', (e) => {
      if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); closeTtsChant(); return; }
      if (e.key !== 'Tab') return; // 焦點留在對話框裡
      const f = [...chant.querySelectorAll('button:not([disabled])')];
      if (!f.length) return;
      const i = f.indexOf(document.activeElement);
      if (e.shiftKey && i <= 0) { e.preventDefault(); f[f.length - 1].focus(); }
      else if (!e.shiftKey && i === f.length - 1) { e.preventDefault(); f[0].focus(); }
    });
  }

  // 只有「打字用」的欄位才讓出快捷鍵。勾選框、滑桿、按鈕不算：剛按完面板裡的
  // 「鍵盤快捷鍵」勾選框，焦點還留在那個勾選框上，快捷鍵也要能用。
  const TTS_TEXT_INPUT = /^(?:text|search|email|url|tel|password|number|date|datetime-local|month|time|week)$/i;
  function isTtsTypingTarget(t) {
    if (!t || !t.tagName) return false;
    if (t.isContentEditable || t.tagName === 'TEXTAREA') return true;
    if (t.tagName === 'INPUT') return TTS_TEXT_INPUT.test(t.type || 'text');
    return false;
  }

  /** Mac 與 iPad 的鍵盤上沒有 Alt，寫成 ⌥ Option。 */
  const TTS_IS_APPLE = /mac|iphone|ipad|ipod/i.test((navigator.userAgentData && navigator.userAgentData.platform) || navigator.platform || navigator.userAgent || '');
  function ttsKeyLabel(text) { return TTS_IS_APPLE ? String(text).replace(/Alt（Option）\+|Alt\+/g, '⌥') : text; }
  function localizeTtsShortcutLabels() {
    if (!TTS_IS_APPLE) return;
    for (const id of ['ttsStartBtn', 'ttsPrevBtn', 'ttsNextBtn']) { const el = $(id); if (el && el.title) el.title = ttsKeyLabel(el.title); }
    for (const sel of ['#ttsSettings .setting-desc']) {
      document.querySelectorAll(sel).forEach(el => { if (/Alt/.test(el.textContent)) el.textContent = ttsKeyLabel(el.textContent); });
    }
  }

  function setupTts() {
    const bar = $('ttsBar');
    if (!bar) return;
    const on = (id, ev, fn) => { const el = $(id); if (el) el.addEventListener(ev, fn); };
    on('ttsPlayBtn', 'click', () => ttsTogglePlay());
    on('ttsPrevBtn', 'click', () => ttsStep(-1));
    on('ttsNextBtn', 'click', () => ttsStep(1));
    const stopAndRefocus = () => { ttsStop(); const b = $('ttsStartBtn'); if (b) b.focus(); };
    on('ttsCloseBtn', 'click', stopAndRefocus);
    on('ttsBackBtn', 'click', () => ttsBackToPosition());
    on('ttsRetryBtn', 'click', () => { ttsUnlock(); ttsRt.playing = true; ttsRt.failStreak = 0; const it = ttsRt.items[ttsRt.pos]; if (it) { it.retried = false; it.autoTries = 0; } ttsPlayAt(ttsRt.pos); });
    on('ttsLoginBtn', 'click', () => { ttsUnlock(); openAccountAuth('login', { afterLogin: 'tts' }); });
    on('ttsListenNextBtn', 'click', () => {
      const nx = ttsRt.afterListen; if (!nx || nx.last) return;
      ttsRt.afterListen = null;
      listenPlay(nx.item, nx.part, nx.only ? { only: true } : {});
    });
    on('ttsListenCatBtn', 'click', () => { ttsRt.afterListen = null; renderTtsBar(); openListenView(); });
    on('ttsSkipBtn', 'click', () => { ttsUnlock(); ttsRt.playing = true; ttsStep(1); });
    on('ttsExpandBtn', 'click', () => setTtsPanelOpen($('ttsPanel').hidden));
    setupTtsQuickEntry();
    setupTtsReport();
    const regenBtn = $('ttsRegenBtn');
    if (regenBtn) regenBtn.addEventListener('click', () => ttsRegenCurrent());
    localizeTtsShortcutLabels();
    setupTtsPhase5();
    on('ttsRateBtn', 'click', () => { setTtsPanelOpen(true); $('ttsRate').focus(); });
    on('ttsVoiceBtn', 'click', () => { setTtsPanelOpen(true); const r = document.querySelector('#ttsVoiceCards input:checked') || document.querySelector('#ttsVoiceCards input'); if (r) r.focus(); });
    on('ttsVoiceCards', 'change', (e) => { if (e.target.name === 'ttsVoice') ttsSetVoice(e.target.value); });
    on('ttsVoiceCards', 'click', (e) => { const b = e.target.closest && e.target.closest('.tts-voice-sample'); if (b) ttsPlaySample(b.dataset.sample); });
    on('ttsPinVoice', 'change', (e) => {
      if (e.target.checked) ttsTrack('feature', { key: 'pin-voice' });
      const p = ttsPrefs(); const path = ttsRt.path || state.currentFile; const v = ttsVoice();
      if (!path) return;
      if (e.target.checked && v) p.byPath[path] = v.id; else delete p.byPath[path];
      const keys = Object.keys(p.byPath); if (keys.length > 300) delete p.byPath[keys[0]];
      saveTtsPrefs();
      ttsAnnounce(e.target.checked ? `這部經固定用${v ? v.name : ''}` : '這部經不再固定音色');
    });
    on('ttsSeek', 'input', (e) => { const r = e.target; r.style.setProperty('--fill', `${Math.round((Number(r.value) - 1) / Math.max(1, Number(r.max) - 1) * 100)}%`); });
    on('ttsRate', 'input', (e) => ttsSetRate(TTS_RATES[Number(e.target.value)] || 1));
    on('ttsRatePresets', 'click', (e) => { const b = e.target.closest && e.target.closest('[data-rate]'); if (b) ttsSetRate(Number(b.dataset.rate)); });
    on('ttsSeek', 'change', (e) => { // 第 N 句（只算可朗讀的）
      let want = Number(e.target.value), k = -1;
      for (let j = 0; j < ttsRt.items.length && want > 0; j++) if (ttsPlayable(ttsRt.items[j])) { want--; k = j; }
      if (k >= 0) { ttsUnlock(); ttsRt.userScrollAt = 0; try { ttsRt.audio.pause(); } catch (_) {} ttsPlayAt(k); }
    });
    setupTtsStartMenu();
    window.addEventListener('pagehide', () => ttsFlushListen());

    // 標題旁的「朗讀本節」
    const body = $('markdownBody');
    // 字級、行寬、主題改變都會讓標題換行位置變：重新對齊浮動按鈕
    if (body && typeof ResizeObserver === 'function') {
      let alignRaf = 0;
      new ResizeObserver(() => {
        if (alignRaf || !ttsEnabled()) return;
        alignRaf = requestAnimationFrame(() => { alignRaf = 0; alignTtsHeadButtons(); });
      }).observe(body);
    }
    if (body) body.addEventListener('click', (e) => {
      const b = e.target.closest && e.target.closest('.tts-head-btn');
      if (!b) return;
      e.preventDefault(); e.stopPropagation();
      const line = ttsHeadingLine(b.nextElementSibling);
      if (line) { ttsSetStartMode('heading'); ttsStartFromLine(line, true); }
    });

    // 使用者自己捲動：暫停跟讀，播放列出現「回到朗讀位置」
    const scroller = $('content');
    const userScroll = () => { if (ttsRt.active && Date.now() - (ttsRt.autoScrollAt || 0) > 900) { ttsRt.userScrollAt = Date.now(); renderTtsBar(); } };
    if (scroller) {
      scroller.addEventListener('wheel', userScroll, { passive: true });
      scroller.addEventListener('touchmove', userScroll, { passive: true });
      scroller.addEventListener('scroll', () => { if (ttsRt.active) { clearTimeout(ttsRt.scrollTimer); ttsRt.scrollTimer = setTimeout(renderTtsBar, 200); } }, { passive: true });
    }

    // 快捷鍵：Alt+R 開始／暫停、Alt+←→ 上下句、Alt+↑↓ 語速、Esc 收合面板或停止。
    // 用 e.code（Mac 的 Option+R 會打出 ®）；不碰 Ctrl+Option（VoiceOver 的修飾鍵）；輸入框內不生效。
    document.addEventListener('keydown', (e) => {
      if (!ttsEnabled()) return;
      if (e.key === 'Escape' && ttsChantOpen()) { e.preventDefault(); closeTtsChant(); return; }
      if (e.key === 'Escape' && ttsRt.active && !e.defaultPrevented) {
        if (!$('ttsPanel').hidden) { setTtsPanelOpen(false); $('ttsExpandBtn').focus(); e.preventDefault(); }
        else if (bar.contains(document.activeElement)) { ttsStop(); e.preventDefault(); }
        return;
      }
      if (!e.altKey || e.ctrlKey || e.metaKey || e.shiftKey || !ttsPrefs().shortcuts || isTtsTypingTarget(e.target)) return;
      if (e.code === 'KeyR') { e.preventDefault(); if (state.currentFile || ttsRt.active) ttsTogglePlay(); }
      else if (!ttsRt.active) return;
      else if (e.code === 'ArrowRight') { e.preventDefault(); ttsStep(1); }
      else if (e.code === 'ArrowLeft') { e.preventDefault(); ttsStep(-1); }
      else if (e.code === 'ArrowUp') { e.preventDefault(); ttsNudgeRate(1); }
      else if (e.code === 'ArrowDown') { e.preventDefault(); ttsNudgeRate(-1); }
    });

    document.addEventListener('visibilitychange', () => {
      if (document.visibilityState === 'visible' && ttsRt.active) ttsPaintCurrent(false);
      if (document.visibilityState === 'hidden') ttsFlushListen(); // 切到背景：把累積的收聽時間送出去
      // 切到背景或鎖屏的那一刻，把預取擴大到約 2 分鐘
      if (document.visibilityState === 'hidden' && ttsRt.active && ttsRt.playing && ttsRt.pos >= 0) ttsPrefetch(ttsRt.pos);
    });
    refreshTtsStatus(true).then(() => ttsScheduleRepaint());
    setupListen();
    setupStateCards();
    setupFolderView();
  }

  // ═══════════════════════════════════════════════════════════
  // §17e FOLDER OVERVIEW（資料夾總覽：沒有手作總目錄的資料夾，列出整個資料夾的經目）
  //
  // 網址 /?dir=<資料夾>，頁面在 #content 的 #folderView（與聽經目錄同一套做法）。
  // 版面（2026-12-02 使用者選的版本 5）：左邊經目清單＋篩選，右邊預覽（譯者、卷數、前幾個標題、開頭一段，
  // 來自 /api/file-brief），按「開始閱讀」或「朗讀」；手機（≤768px）點經目從下方滑出預覽。
  // 有子資料夾的先列子資料夾卡片。資料夾裡有手作總目錄（folderIndexName）時，入口直接打開那份總目錄。
  // 入口：檔案樹每個資料夾右邊的總覽鈕（SVG 圖示）（取代原本的檔案數）、經文上方路徑列的資料夾名、首頁「瀏覽全部經目」。
  // 分享整個資料夾：短連結 /D<14 碼>（與 /F 同一套雜湊，lib/folder-overview.js），
  // 連結預覽圖與目錄卡片由伺服器畫（/api/folder-card.jpg），另有純文字目錄。
  // 無障礙：經目是 listbox（上下鍵移動、Enter 開啟），篩選結果與預覽用 #a11yLive 播報一次。
  // ═══════════════════════════════════════════════════════════
  const folderRt = { visible: false, dir: '', q: '', sel: '', briefs: new Map(), briefReq: 0 };

  /** 檔名（不含 .md）→ { code, title }。須與 lib/folder-overview.js parseName() 逐字相同。 */
  function folderParseName(name) {
    const n = String(name || '').replace(/\.md$/i, '').trim();
    let m = /^([A-Za-z]*\d+[A-Za-z]?)\s*《(.+?)》(.*)$/.exec(n);
    if (m) return { code: m[1], title: (m[2] + m[3]).trim() };
    m = /^(\d+)[.\s]\s*(.+)$/.exec(n);
    if (m) return { code: m[1], title: m[2].trim() };
    return { code: '', title: n };
  }


  /** 這個檔名是不是手作的資料夾總目錄。須與 lib/folder-overview.js isIndexName() 逐字相同。 */
  function folderIndexName(name) {
    const n = String(name || '').replace(/\.md$/i, '').normalize('NFC').trim();
    if (!n) return false;
    const outside = n.replace(/《[^》]*》/g, ''); // 書名號裡的是經名（B0194《中華大藏經總目錄》是一部經）
    if (/總目錄/.test(outside)) return true;
    if (/0+(筆記)?目錄$/.test(outside)) return true;
    return /^[^《》0-9A-Za-z][^《》]*目錄$/.test(n);
  }

  /** 資料夾顯示名：去掉排序用的前綴（01-大正藏 → 大正藏、01阿含部類 → 阿含部類）。 */
  function folderDisplayName(name) {
    const s = String(name || '');
    return s.replace(/^[0-9A-Z]+-?(?=\S)/, '') || s;
  }

  /** 樹裡找資料夾節點；'' 是最上層。找不到回 null。 */
  function folderNode(dir) {
    const tree = state.treeData || [];
    if (!dir) return { name: '經藏', path: '', type: 'directory', children: tree };
    let nodes = tree;
    let node = null;
    let acc = '';
    for (const seg of dir.split('/')) {
      acc = acc ? `${acc}/${seg}` : seg;
      node = (nodes || []).find(n => n.type === 'directory' && (n.path === acc || n.name === seg));
      if (!node) return null;
      nodes = node.children;
    }
    return node;
  }

  /** 節點底下（含子資料夾）的所有經文。 */
  function folderAllFiles(node) {
    const out = [];
    (function walk(list) { for (const n of list || []) { if (n.type === 'file') out.push(n); else walk(n.children); } })(node && node.children);
    return out;
  }

  /** 資料夾裡（只看這一層）的手作總目錄；沒有回 null。 */
  function folderIndexFile(node) {
    return (node && node.children || []).find(n => n.type === 'file' && folderIndexName(n.name)) || null;
  }

  /** 閱讀進度：歷程（最多 20 筆）優先，其次書籤。 */
  function folderProgress() {
    const map = new Map();
    for (const b of state.bookmarks || []) if (b && b.filePath && typeof b.pct === 'number') map.set(b.filePath, { pct: libraryProgressPct(b), line: b.line || 0, ts: b.ts || 0 });
    for (const r of state.recentFiles || []) if (r && r.filePath) map.set(r.filePath, { pct: typeof r.pct === 'number' ? libraryProgressPct(r) : null, line: r.line || 0, ts: r.ts || 0 });
    return map;
  }

  const folderChars = (bytes) => Math.round((bytes || 0) / 3); // UTF-8 漢字約 3 位元組
  function folderFmtChars(bytes) {
    const c = folderChars(bytes);
    if (c >= 10000) return `${(c / 10000).toFixed(c >= 100000 ? 0 : 1)} 萬字`;
    return `${c.toLocaleString()} 字`;
  }
  function folderFmtTime(bytes) {
    const m = Math.max(1, Math.round(folderChars(bytes) / 350)); // 默讀約每分鐘 350 字
    return m >= 60 ? `約 ${Math.round(m / 60)} 小時` : `約 ${m} 分鐘`;
  }

  /** 分享整個資料夾的短連結：<網站>/D<14 碼>。 */
  function folderShareUrl(dir) {
    return `${location.origin}/D${sharePathCode(String(dir || '').replace(/\/+$/, ''))}`;
  }

  const FOLDER_ICON = {
    share: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true" focusable="false"><path d="M12 3v12M7 8l5-5 5 5M5 14v5a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2v-5"/></svg>',
    book: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true" focusable="false"><path d="M2 5h6a4 4 0 0 1 4 4v11a3 3 0 0 0-3-3H2z"/><path d="M22 5h-6a4 4 0 0 0-4 4v11a3 3 0 0 1 3-3h7z"/></svg>',
    play: '<svg viewBox="0 0 24 24" fill="currentColor" aria-hidden="true" focusable="false"><path d="M7 4v16l13-8z"/></svg>',
    search: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" aria-hidden="true" focusable="false"><circle cx="11" cy="11" r="7"/><path d="M20 20l-4-4"/></svg>',
    close: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" aria-hidden="true" focusable="false"><path d="M6 6l12 12M18 6L6 18"/></svg>'
  };

  /**
   * 打開資料夾總覽。資料夾有手作總目錄時直接開那份（opts.auto＝true 時不轉，給「看自動清單」用）。
   * @param {string} dir 資料夾路徑（'' = 最上層）
   * @param {{push?:boolean, auto?:boolean}} [opts]
   */
  async function openFolderView(dir, opts) {
    const o = Object.assign({ push: true, auto: false }, opts);
    const d = String(dir || '').split('/').filter(Boolean).join('/');
    const node = folderNode(d);
    if (!node) {
      showToast('找不到這個資料夾，可能已改名或移除', 'error');
      if (!folderRt.visible && !state.currentFile) goHome(false);
      return;
    }
    const idx = !o.auto && folderIndexFile(node);
    if (idx) {
      closeMobileSidebars();
      await openFile(idx.path);
      return;
    }
    goHome(false);
    const welcome = $('welcomeScreen'); const root = $('folderView');
    if (!root) return;
    if (welcome) welcome.style.display = 'none';
    root.hidden = false; folderRt.visible = true;
    document.body.classList.add('folder-open');
    if (folderRt.dir !== d) { folderRt.q = ''; folderRt.sel = ''; }
    folderRt.dir = d;
    const url = d ? `/?dir=${encodeURIComponent(d)}` : '/?dir=';
    if (o.push && location.pathname + location.search !== url) history.pushState(null, '', url);
    const name = d ? folderDisplayName(node.name) : '經藏';
    document.title = `${name} — ${state.siteName}`;
    const pill = $('headerActiveFile');
    if (pill) {
      pill.innerHTML = `<span class="active-file-icon">📂</span><span class="active-file-title">${escHtml(name)}</span>`;
      pill.title = `資料夾總覽：${d || '經藏'}`;
    }
    $$('.tree-item-row.active').forEach(el => el.classList.remove('active'));
    const row = d && document.querySelector(`.tree-folder[data-path="${CSS.escape(d)}"]`);
    if (row) { row.classList.add('active'); expandTreeAncestors(row); }
    closeMobileSidebars();
    renderFolderView();
    const content = $('content'); if (content) content.scrollTop = 0;
    folderScrollSelIntoList();
    const h = $('folderTitle'); if (h) h.focus({ preventScroll: true });
    const files = folderAllFiles(node);
    a11yAnnounce(`${name}，共 ${files.length} 部`);
  }

  /** 選取的經目（上次讀的）捲到清單可見處；只捲清單本身，不動整頁。 */
  function folderScrollSelIntoList() {
    const list = $('folderList'); if (!list) return;
    const el = list.querySelector('.folder-item[aria-selected="true"]'); if (!el) return;
    const top = el.offsetTop, bottom = top + el.offsetHeight; // .folder-list 是 position:relative
    if (top < list.scrollTop || bottom > list.scrollTop + list.clientHeight) {
      list.scrollTop = Math.max(0, top - (list.clientHeight - el.offsetHeight) / 2);
    }
  }

  function closeFolderView() {
    const root = $('folderView');
    if (root) { root.hidden = true; root.innerHTML = ''; }
    folderRt.visible = false;
    document.body.classList.remove('folder-open');
    closeFolderSheet();
  }

  /** 篩選後的經目（依目錄樹順序）。 */
  function folderFiltered(files) {
    const q = folderRt.q.trim().toLowerCase();
    if (!q) return files;
    return files.filter(f => `${f.name}`.toLowerCase().includes(q));
  }

  function renderFolderView() {
    const root = $('folderView'); if (!root) return;
    const node = folderNode(folderRt.dir);
    if (!node) { root.innerHTML = '<div class="folder-page"><p class="folder-empty">找不到這個資料夾。</p></div>'; return; }
    const d = folderRt.dir;
    const name = d ? folderDisplayName(node.name) : '經藏';
    const subs = (node.children || []).filter(n => n.type === 'directory');
    const files = (node.children || []).filter(n => n.type === 'file');
    const all = folderAllFiles(node);
    const prog = folderProgress();
    const totalBytes = all.reduce((a, f) => a + (f.size || 0), 0);
    const done = all.filter(f => { const p = prog.get(f.path); return p && p.pct === 100; }).length;
    const half = all.filter(f => { const p = prog.get(f.path); return p && typeof p.pct === 'number' && p.pct < 100; }).length;

    // 路徑：經藏 › 01-大正藏 › 01阿含部類（最後一層是自己，不是按鈕）
    const segs = d ? d.split('/') : [];
    let acc = '';
    const crumbs = [`<button type="button" class="folder-crumb" data-folder-go="">經藏</button>`];
    segs.forEach((s, i) => {
      acc = acc ? `${acc}/${s}` : s;
      crumbs.push('<span class="folder-crumb-sep" aria-hidden="true">›</span>' + (i === segs.length - 1
        ? `<span class="folder-crumb-cur" aria-current="page">${escHtml(s)}</span>`
        : `<button type="button" class="folder-crumb" data-folder-go="${escHtml(acc)}">${escHtml(s)}</button>`));
    });

    let html = `<div class="folder-page">
      ${d ? `<nav class="folder-crumbs" aria-label="資料夾路徑">${crumbs.join('')}</nav>` : ''}
      <header class="folder-head"><h1 id="folderTitle" tabindex="-1">${escHtml(name)}</h1>
        ${d ? `<button type="button" class="folder-btn" id="folderShareBtn" aria-label="分享整個「${escHtml(name)}」資料夾">${FOLDER_ICON.share}<span class="folder-btn-label">分享資料夾</span></button>` : ''}</header>
      <p class="folder-sub">${subs.length ? `${subs.length} 個子資料夾 · ` : ''}共 ${all.length.toLocaleString()} 部 · 約 ${Math.max(1, Math.round(folderChars(totalBytes) / 10000)).toLocaleString()} 萬字${done || half ? ` · 讀完 ${done} 部、讀到一半 ${half} 部` : ''}</p>`;

    // 這個資料夾裡上次讀到的（還沒讀完的、最近的一部）
    let last = null;
    for (const f of all) { const p = prog.get(f.path); if (p && typeof p.pct === 'number' && p.pct < 100 && (!last || p.ts > last.p.ts)) last = { f, p }; }
    if (last) {
      const ln = folderParseName(last.f.name);
      html += `<section class="folder-resume" aria-label="上次讀到"><span class="folder-resume-icon" aria-hidden="true">${FOLDER_ICON.book}</span>
        <div class="folder-resume-text"><span class="folder-k">在這個資料夾上次讀到</span><b>${escHtml(ln.title)}</b><span class="folder-k">${ln.code ? `${escHtml(ln.code)} · ` : ''}讀到 ${last.p.pct}%</span></div>
        <button type="button" class="folder-btn primary" data-folder-open="${escHtml(last.f.path)}" data-folder-line="${last.p.line || ''}" aria-label="繼續讀 ${escHtml(ln.title)}">繼續讀</button></section>`;
    }

    if (subs.length) {
      html += `<section class="folder-subs-sec" aria-labelledby="folderSubsH"><h2 id="folderSubsH" class="folder-h2">子資料夾</h2><ul class="folder-subs">${subs.map(s => {
        const fs = folderAllFiles(s);
        const first = fs.slice(0, 3).map(f => folderParseName(f.name).title).join('、');
        const code0 = fs[0] ? folderParseName(fs[0].name).code : '';
        const rd = fs.filter(f => { const p = prog.get(f.path); return p && p.pct === 100; }).length;
        return `<li><button type="button" class="folder-sub-card" data-folder-go="${escHtml(s.path)}">
          <span class="folder-sub-name">${escHtml(folderDisplayName(s.name))}</span>
          <span class="folder-k">${fs.length.toLocaleString()} 部${code0 ? ` · ${escHtml(code0)} 起` : ''}${rd ? ` · 讀完 ${rd}` : ''}</span>
          ${first ? `<span class="folder-sub-first">${escHtml(first)}${fs.length > 3 ? '……' : ''}</span>` : ''}</button></li>`;
      }).join('')}</ul></section>`;
    }

    if (files.length) {
      const list = folderFiltered(files);
      if (!list.find(f => f.path === folderRt.sel)) folderRt.sel = (last && list.find(f => f.path === last.f.path) ? last.f.path : (list[0] ? list[0].path : ''));
      html += `<section class="folder-files" aria-labelledby="folderFilesH"><h2 id="folderFilesH" class="folder-h2">${subs.length ? '這一層的經' : '經目'}</h2>
        <div class="folder-tool"><label class="folder-search">${FOLDER_ICON.search}<input type="search" id="folderFilter" value="${escHtml(folderRt.q)}" placeholder="在「${escHtml(name)}」裡篩選經名或編號" aria-label="篩選經名或編號" autocomplete="off" enterkeyhint="search"></label></div>
        <p class="folder-count" id="folderCount">${list.length === files.length ? `${files.length} 部` : `找到 ${list.length} 部（共 ${files.length} 部）`}</p>
        ${list.length ? `<div class="folder-split"><div class="folder-list" id="folderList" role="listbox" aria-label="經目" aria-activedescendant="">${list.map((f, i) => {
          const n = folderParseName(f.name); const p = prog.get(f.path);
          const st = p && typeof p.pct === 'number' ? (p.pct === 100 ? '✓ 讀完' : `${p.pct}%`) : '';
          return `<div class="folder-item" role="option" id="folderOpt${i}" data-path="${escHtml(f.path)}" aria-selected="${f.path === folderRt.sel}" tabindex="${f.path === folderRt.sel ? 0 : -1}">
            <span class="folder-item-code">${escHtml(n.code)}${st ? `<span class="folder-item-st">${n.code ? ' · ' : ''}${st}</span>` : ''}</span><span class="folder-item-title">${escHtml(n.title)}</span></div>`;
        }).join('')}</div><div class="folder-preview" id="folderPreview" aria-live="off"></div></div>`
        : '<p class="folder-empty">沒有符合的經。換個字試試，或清除篩選。</p>'}
      </section>`;
    } else if (!subs.length) {
      html += '<p class="folder-empty">這個資料夾裡沒有經文。</p>';
    }
    html += '</div>';
    root.innerHTML = html;
    folderRenderPreview();
  }

  function folderSelFile() {
    const node = folderNode(folderRt.dir);
    return node && (node.children || []).find(n => n.type === 'file' && n.path === folderRt.sel) || null;
  }

  /** 預覽內容（右欄與手機的下方面板共用）。 */
  function folderPreviewHtml(f, brief) {
    const n = folderParseName(f.name);
    const p = folderProgress().get(f.path);
    const pct = p && typeof p.pct === 'number' ? p.pct : null;
    const meta = [];
    if (brief && brief.byline) meta.push(escHtml(brief.byline));
    if (brief && brief.juan > 1) meta.push(`${brief.partial ? '至少 ' : ''}${brief.juan} 卷`);
    meta.push(folderFmtChars(f.size), folderFmtTime(f.size));
    if (pct !== null) meta.push(pct === 100 ? '已讀完' : `讀到 ${pct}%`);
    const ttsOk = typeof ttsEnabled === 'function' && ttsEnabled();
    let body;
    if (!brief) body = '<div class="folder-pv-loading" aria-hidden="true"><i></i><i></i><i></i></div>';
    else if (brief.error) body = '<p class="folder-k">讀不到這部經的內容摘要。</p>';
    else {
      body = '';
      if (brief.headings && brief.headings.length) {
        body += `<ol class="folder-pv-toc" aria-label="篇章">${brief.headings.map(h => `<li><button type="button" data-folder-open="${escHtml(f.path)}" data-folder-line="${h.line || ''}">${escHtml(h.t)}</button></li>`).join('')}</ol>`;
        if (brief.headingCount > brief.headings.length) body += `<p class="folder-k">…… 共 ${brief.headingCount} 個標題</p>`;
      }
      if (brief.excerpt) body += `<p class="folder-pv-excerpt">${escHtml(brief.excerpt)}</p>`;
    }
    return `<div class="folder-pv">
      ${n.code ? `<span class="folder-item-code">${escHtml(n.code)}</span>` : ''}
      <h2 class="folder-pv-title" id="folderPvTitle">${escHtml(n.title)}</h2>
      <p class="folder-pv-meta">${meta.join(' · ')}</p>
      <div class="folder-pv-acts">
        <button type="button" class="folder-btn primary" data-folder-open="${escHtml(f.path)}" data-folder-line="${pct !== null && pct < 100 && p.line ? p.line : ''}">${FOLDER_ICON.book}${pct !== null && pct < 100 ? '繼續讀' : '開始閱讀'}</button>
        ${ttsOk ? `<button type="button" class="folder-btn" data-folder-tts="${escHtml(f.path)}">${FOLDER_ICON.play}朗讀</button>` : ''}
        <button type="button" class="folder-btn icon" data-folder-sharefile="${escHtml(f.path)}" aria-label="複製這部經的連結">${FOLDER_ICON.share}</button>
      </div>${body}</div>`;
  }

  /** 讀預覽摘要（同一部經只問一次）。 */
  async function folderLoadBrief(path) {
    if (folderRt.briefs.has(path)) return folderRt.briefs.get(path);
    try {
      const r = await fetch(`/api/file-brief?path=${encodeURIComponent(path)}`, { credentials: 'same-origin' });
      const b = r.ok ? await r.json() : { error: true };
      if (folderRt.briefs.size > 200) folderRt.briefs.delete(folderRt.briefs.keys().next().value);
      folderRt.briefs.set(path, b);
      return b;
    } catch (_) {
      return { error: true };
    }
  }

  async function folderRenderPreview() {
    const pv = $('folderPreview');
    const f = folderSelFile();
    if (!pv || !f) return;
    const isNarrow = window.innerWidth <= 768;
    if (!isNarrow) pv.innerHTML = folderPreviewHtml(f, folderRt.briefs.get(f.path) || null);
    const req = ++folderRt.briefReq;
    const b = await folderLoadBrief(f.path);
    if (req !== folderRt.briefReq || folderRt.sel !== f.path) return;
    if (!isNarrow && $('folderPreview')) $('folderPreview').innerHTML = folderPreviewHtml(f, b);
    const sheet = $('folderSheet');
    if (sheet && sheet.open && sheet.dataset.path === f.path) sheet.querySelector('.folder-sheet-body').innerHTML = folderPreviewHtml(f, b);
  }

  /** 選一部經（上下鍵、點一下）。手機上 open＝true 時從下方滑出預覽。 */
  function folderSelect(path, opts) {
    const o = opts || {};
    folderRt.sel = path;
    const list = $('folderList');
    if (list) {
      list.querySelectorAll('.folder-item').forEach(el => {
        const on = el.dataset.path === path;
        el.setAttribute('aria-selected', on ? 'true' : 'false');
        el.tabIndex = on ? 0 : -1;
        if (on) {
          list.setAttribute('aria-activedescendant', el.id);
          if (o.focus) el.focus({ preventScroll: true });
          el.scrollIntoView({ block: 'nearest' });
        }
      });
    }
    if (window.innerWidth <= 768) { if (o.open) openFolderSheet(path); }
    else folderRenderPreview();
  }

  function openFolderSheet(path) {
    const f = folderSelFile(); if (!f) return;
    let dlg = $('folderSheet');
    if (!dlg) {
      dlg = document.createElement('dialog');
      dlg.id = 'folderSheet';
      dlg.className = 'folder-sheet';
      dlg.setAttribute('aria-labelledby', 'folderPvTitle');
      document.body.appendChild(dlg);
      dlg.addEventListener('click', (e) => { if (e.target === dlg) closeFolderSheet(); });
      dlg.addEventListener('close', () => { const el = document.querySelector(`#folderList [data-path="${CSS.escape(dlg.dataset.path || '')}"]`); if (el) el.focus({ preventScroll: true }); });
    }
    dlg.dataset.path = path;
    dlg.innerHTML = `<div class="folder-sheet-grab" aria-hidden="true"></div><button type="button" class="folder-sheet-close" data-folder-sheet-close aria-label="關閉">${FOLDER_ICON.close}</button><div class="folder-sheet-body">${folderPreviewHtml(f, folderRt.briefs.get(path) || null)}</div>`;
    if (!dlg.open) dlg.showModal();
    folderRenderPreview();
  }
  function closeFolderSheet() {
    const dlg = $('folderSheet');
    if (dlg && dlg.open) dlg.close();
  }

  async function folderOpenFile(path, line) {
    closeFolderSheet();
    closeFolderView();
    await openFile(path, line ? Number(line) : undefined);
  }

  async function folderStartTts(path) {
    if (typeof ttsUnlock === 'function') ttsUnlock(); // 在使用者手勢內先解鎖 iOS 的 <audio>
    await folderOpenFile(path);
    if (state.currentFile !== path) return;
    ttsSetStartMode('top');
    await ttsStartFromLine(1, false);
  }

  // ── 分享整個資料夾 ──
  function folderShareText(dir) {
    const node = folderNode(dir); if (!node) return '';
    const all = folderAllFiles(node);
    const name = folderDisplayName(node.name);
    const base = `${location.origin}/`;
    return `${name}（共 ${all.length} 部）\n${folderShareUrl(dir)}\n\n` + all.map(f => {
      const n = folderParseName(f.name);
      return `${n.code ? `${n.code} ` : ''}${n.title}  ${shareFileUrl(base, f.path)}`;
    }).join('\n');
  }

  function openFolderShare(dir) {
    const node = folderNode(dir); if (!node) return;
    const name = folderDisplayName(node.name);
    const url = folderShareUrl(dir);
    const img = (size) => `/api/folder-card.jpg?dir=${encodeURIComponent(dir)}&size=${size}`;
    let dlg = $('folderShareDlg');
    if (!dlg) {
      dlg = document.createElement('dialog');
      dlg.id = 'folderShareDlg';
      dlg.className = 'folder-share';
      dlg.setAttribute('aria-labelledby', 'folderShareTitle');
      document.body.appendChild(dlg);
      dlg.addEventListener('click', (e) => { if (e.target === dlg) dlg.close(); });
      dlg.addEventListener('close', () => { const b = $('folderShareBtn'); if (b) b.focus({ preventScroll: true }); });
      dlg.addEventListener('click', folderShareClick);
    }
    dlg.dataset.dir = dir;
    dlg.innerHTML = `<div class="folder-share-in">
      <div class="folder-share-head"><h2 id="folderShareTitle">分享「${escHtml(name)}」整個資料夾</h2><button type="button" class="folder-sheet-close" data-fs-close aria-label="關閉">${FOLDER_ICON.close}</button></div>
      <p class="folder-k">收到的人點開會看到這個資料夾的總覽，可以一部一部點開來讀。</p>
      <div class="folder-share-url"><input type="text" readonly value="${escHtml(url)}" aria-label="資料夾連結" id="folderShareUrl"><button type="button" class="folder-btn primary" data-fs-copy>複製連結</button></div>
      <div class="folder-share-tabs" role="tablist" aria-label="分享方式">
        <button type="button" role="tab" id="fsTab-og" aria-controls="fsPane-og" aria-selected="true" data-fs-tab="og">連結預覽</button>
        <button type="button" role="tab" id="fsTab-card" aria-controls="fsPane-card" aria-selected="false" tabindex="-1" data-fs-tab="card">目錄卡片</button>
        <button type="button" role="tab" id="fsTab-text" aria-controls="fsPane-text" aria-selected="false" tabindex="-1" data-fs-tab="text">純文字目錄</button>
      </div>
      <div class="folder-share-pane" role="tabpanel" id="fsPane-og" aria-labelledby="fsTab-og">
        <img src="${img('og')}" alt="連結預覽圖：${escHtml(name)}" width="1200" height="630" loading="lazy" data-fs-img>
        <p class="folder-k">貼到 LINE、Google Chat 會自動出現這張預覽圖。</p></div>
      <div class="folder-share-pane" role="tabpanel" id="fsPane-card" aria-labelledby="fsTab-card" hidden>
        <img src="${img('portrait')}" alt="目錄卡片：${escHtml(name)}" width="1080" height="1350" loading="lazy" data-fs-img class="portrait">
        <p class="folder-k">存成圖片，附 QR code，適合傳到群組或印出來。</p>
        <div class="folder-pv-acts"><button type="button" class="folder-btn primary" data-fs-card>${navigator.canShare ? '分享卡片圖片' : '下載卡片'}</button></div></div>
      <div class="folder-share-pane" role="tabpanel" id="fsPane-text" aria-labelledby="fsTab-text" hidden>
        <textarea readonly rows="8" aria-label="純文字目錄" id="folderShareText"></textarea>
        <p class="folder-k">每部經一行，各附自己的短連結。</p>
        <div class="folder-pv-acts"><button type="button" class="folder-btn primary" data-fs-copytext>複製純文字目錄</button></div></div>
    </div>`;
    $('folderShareText').value = folderShareText(dir);
    dlg.querySelectorAll('[data-fs-img]').forEach(im => im.addEventListener('error', () => {
      im.replaceWith(Object.assign(document.createElement('p'), { className: 'folder-k', textContent: '這個網站的伺服器不能畫圖，貼連結時會用網站預設的預覽圖。' }));
      const cb = dlg.querySelector('[data-fs-card]'); if (cb) cb.hidden = true;
    }, { once: true }));
    if (!dlg.open) dlg.showModal();
    const cp = dlg.querySelector('[data-fs-copy]'); if (cp) cp.focus();
  }

  async function folderCopy(text, okMsg) {
    let ok = false;
    try { await navigator.clipboard.writeText(text); ok = true; } catch (_) { ok = fallbackCopy(text); }
    showToast(ok ? okMsg : '複製失敗，請長按文字自行複製', ok ? 'success' : 'error');
  }

  async function folderShareClick(e) {
    const dlg = $('folderShareDlg'); if (!dlg) return;
    const t = e.target.closest && e.target.closest('button');
    if (!t) return;
    const dir = dlg.dataset.dir || '';
    if (t.hasAttribute('data-fs-close')) { dlg.close(); return; }
    if (t.hasAttribute('data-fs-copy')) { folderCopy(folderShareUrl(dir), '已複製資料夾連結'); return; }
    if (t.hasAttribute('data-fs-copytext')) { folderCopy(folderShareText(dir), '已複製純文字目錄'); return; }
    if (t.dataset.fsTab) {
      dlg.querySelectorAll('[data-fs-tab]').forEach(b => { const on = b === t; b.setAttribute('aria-selected', on ? 'true' : 'false'); b.tabIndex = on ? 0 : -1; });
      dlg.querySelectorAll('.folder-share-pane').forEach(p => { p.hidden = p.id !== `fsPane-${t.dataset.fsTab}`; });
      return;
    }
    if (t.hasAttribute('data-fs-card')) {
      const node = folderNode(dir);
      const fname = `${folderDisplayName(node ? node.name : 'folder')}-目錄卡片.jpg`;
      try {
        const r = await fetch(`/api/folder-card.jpg?dir=${encodeURIComponent(dir)}&size=portrait`);
        if (!r.ok) throw new Error(String(r.status));
        const blob = await r.blob();
        const file = new File([blob], fname, { type: 'image/jpeg' });
        if (navigator.canShare && navigator.canShare({ files: [file] })) {
          try { await navigator.share({ files: [file], text: folderShareUrl(dir) }); } catch (_) {}
          return;
        }
        const a = document.createElement('a');
        a.href = URL.createObjectURL(blob); a.download = fname;
        document.body.appendChild(a); a.click(); a.remove();
        setTimeout(() => URL.revokeObjectURL(a.href), 4000);
      } catch (_) {
        showToast('卡片圖片做不出來，請改用連結分享', 'error');
      }
    }
  }

  function setupFolderView() {
    const root = $('folderView');
    if (!root) return;
    root.addEventListener('click', (e) => {
      const t = e.target.closest && e.target.closest('[data-folder-go],[data-folder-open],[data-folder-tts],[data-folder-sharefile],#folderShareBtn,.folder-item');
      if (!t) return;
      if (t.dataset.folderGo !== undefined) { openFolderView(t.dataset.folderGo); return; }
      if (t.dataset.folderOpen) { folderOpenFile(t.dataset.folderOpen, t.dataset.folderLine); return; }
      if (t.dataset.folderTts) { folderStartTts(t.dataset.folderTts); return; }
      if (t.dataset.folderSharefile) { folderCopy(shareFileUrl(`${location.origin}/`, t.dataset.folderSharefile), '已複製這部經的連結'); return; }
      if (t.id === 'folderShareBtn') { openFolderShare(folderRt.dir); return; }
      if (t.classList.contains('folder-item')) { folderSelect(t.dataset.path, { open: true }); return; } // 手機：從下方滑出預覽
    });
    root.addEventListener('dblclick', (e) => {
      const t = e.target.closest && e.target.closest('.folder-item');
      if (t && window.innerWidth > 768) folderOpenFile(t.dataset.path);
    });
    root.addEventListener('keydown', (e) => {
      const it = e.target.closest && e.target.closest('.folder-item');
      if (!it) return;
      const items = Array.from(root.querySelectorAll('.folder-item'));
      const i = items.indexOf(it);
      let next = -1;
      if (e.key === 'ArrowDown') next = Math.min(items.length - 1, i + 1);
      else if (e.key === 'ArrowUp') next = Math.max(0, i - 1);
      else if (e.key === 'Home') next = 0;
      else if (e.key === 'End') next = items.length - 1;
      else if (e.key === 'Enter') { e.preventDefault(); if (window.innerWidth <= 768) folderSelect(it.dataset.path, { open: true }); else folderOpenFile(it.dataset.path); return; }
      else if (e.key === ' ') { e.preventDefault(); folderSelect(it.dataset.path, { open: true }); return; }
      if (next < 0) return;
      e.preventDefault();
      folderSelect(items[next].dataset.path, { focus: true });
    });
    let qt = 0;
    root.addEventListener('input', (e) => {
      if (e.target.id !== 'folderFilter') return;
      folderRt.q = e.target.value;
      clearTimeout(qt);
      qt = setTimeout(() => {
        const pos = e.target.selectionStart;
        renderFolderView();
        const q = $('folderFilter');
        if (q) { q.focus({ preventScroll: true }); try { q.setSelectionRange(pos, pos); } catch (_) {} }
        const c = $('folderCount'); if (c) a11yAnnounce(c.textContent);
      }, 150);
    });
    document.addEventListener('click', (e) => {
      const t = e.target.closest && e.target.closest('[data-folder-sheet-close]');
      if (t) { closeFolderSheet(); return; }
      const s = e.target.closest && e.target.closest('#folderSheet [data-folder-open],#folderSheet [data-folder-tts],#folderSheet [data-folder-sharefile]');
      if (!s) return;
      if (s.dataset.folderOpen) folderOpenFile(s.dataset.folderOpen, s.dataset.folderLine);
      else if (s.dataset.folderTts) folderStartTts(s.dataset.folderTts);
      else folderCopy(shareFileUrl(`${location.origin}/`, s.dataset.folderSharefile), '已複製這部經的連結');
    });
    let wasNarrow = window.innerWidth <= 768;
    window.addEventListener('resize', () => {
      const n = window.innerWidth <= 768;
      if (n !== wasNarrow && folderRt.visible) { wasNarrow = n; closeFolderSheet(); folderRenderPreview(); }
      wasNarrow = n;
    });
  }
  // ═══════════════════════════════════════════════════════════
  // §17f 卷終頁尾（2026-12 頁尾審計方案 B 第一期）
  // ═══════════════════════════════════════════════════════════
  // 每篇經文讀到最後：卷終尾題、站長設定的回向偈、「接著讀」下一篇大卡、上一篇／本部目錄、
  // 一排動作（聽這篇、我的筆記、分享、回頂部）。下一篇＝同一資料夾、依目錄樹順序（不含總目錄），
  // 本部最後一篇改給「上一層總覽」與「隨手翻一卷」。辭典條目不顯示。
  // 作者在檔尾手寫的「[[…|前一篇]] · [[…|目錄]] · [[…|後一篇]]」：收起那一行，改用它指定的目標。

  const readerFooterRt = { path: '', manual: null, io: null };
  const MANUAL_NAV_LABELS = { '前一篇': 'prev', '上一篇': 'prev', '後一篇': 'next', '下一篇': 'next', '目錄': 'toc', '總目錄': 'toc' };

  const RF_ICON = {
    l: '<path d="M15 6l-6 6 6 6"/>',
    r: '<path d="M9 6l6 6-6 6"/>',
    list: '<path d="M8 6h12M8 12h12M8 18h12M4 6h.01M4 12h.01M4 18h.01"/>',
    play: '<path d="M8 5v14l11-7z"/>',
    note: '<path d="M5 4h10l4 4v12H5z"/><path d="M8 11h8M8 15h6"/>',
    share: '<path d="M12 3v12M7 8l5-5 5 5"/><path d="M5 13v7h14v-7"/>',
    up: '<path d="M12 19V5M6 11l6-6 6 6"/>',
    folder: '<path d="M3 7h6l2 2h10v10H3z"/>',
    dice: '<rect x="4" y="4" width="16" height="16" rx="3"/><path d="M9 9h.01M15 15h.01M15 9h.01M9 15h.01"/>',
    fav: '<path d="M7 3.5h10v17l-5-4-5 4z"/>'
  };
  const rfIcon = (k) => `<svg class="rf-ico" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true" focusable="false">${RF_ICON[k]}</svg>`;
  const rfName = (p) => String(p || '').split('/').pop().replace(/\.md$/i, '');

  /**
   * 檔尾手寫導覽：最後幾個段落裡，只由「前一篇／目錄／後一篇」wikilink 與分隔符組成的那一段。
   * 找到就加 class（有頁尾時 CSS 收起），連同緊接在前的分隔線；目標記在 readerFooterRt.manual。
   */
  function markManualDocNav(container) {
    try {
      if (!container || !state.currentFile || state.currentFile.startsWith('dict:')) return;
      const kids = Array.from(container.children).filter(el => !/^(SCRIPT|STYLE)$/.test(el.tagName) && !el.classList.contains('chunk-spacer'));
      const tail = kids.slice(-3);
      let found = null;
      for (const p of tail) {
        if (p.tagName !== 'P') continue;
        const links = Array.from(p.querySelectorAll('a.wikilink'));
        if (!links.length || links.some(a => !MANUAL_NAV_LABELS[a.textContent.trim()])) continue;
        let rest = p.textContent;
        for (const a of links) rest = rest.replace(a.textContent, '');
        if (/[^\s·・|｜、,，]/.test(rest)) continue;
        const nav = {};
        for (const a of links) {
          const f = (a.getAttribute('data-wikilink-file') || '').trim().replace(/\.md$/i, '');
          const path = f && (wikilinkIndex.get(f) || wikilinkIndex.get(f.toLowerCase()));
          if (path) nav[MANUAL_NAV_LABELS[a.textContent.trim()]] = path;
        }
        p.classList.add('doc-manual-nav');
        const prevEl = p.previousElementSibling;
        if (prevEl && prevEl.tagName === 'HR') prevEl.classList.add('doc-manual-nav');
        found = nav;
      }
      if (!found) return;
      readerFooterRt.manual = Object.assign({ path: state.currentFile }, found);
      renderReaderFooter(state.currentFile);
    } catch (err) {
      log.warn('檔尾手寫導覽判讀失敗', err);
    }
  }

  /** 這一篇所在資料夾（只看這一層）的經文，不含手作總目錄。 */
  function readerFooterSiblings(filePath) {
    if (!filePath || filePath.startsWith('dict:') || !Array.isArray(state.treeData)) return null;
    const dir = filePath.split('/').slice(0, -1).join('/');
    const node = folderNode(dir);
    if (!node) return null;
    const files = (node.children || []).filter(n => n.type === 'file' && !folderIndexName(n.name));
    return { dir, node, files, i: files.findIndex(n => n.path === filePath) };
  }

  /** 頁尾要用的資料：上一篇、下一篇（路徑）、本部目錄、這是第幾篇。取不到回傳 null。 */
  function readerFooterModel(filePath) {
    const sib = readerFooterSiblings(filePath);
    if (!sib) return null;
    const isIndex = folderIndexName(rfName(filePath));
    if (sib.i < 0 && !isIndex) return null;
    const m = readerFooterRt.manual && readerFooterRt.manual.path === filePath ? readerFooterRt.manual : null;
    const known = (p) => p && state.fileSizes.has(p) ? p : null;
    // 手寫的目標若在同一資料夾、卻繞回前面（最後一篇的「後一篇」寫成第一篇），不採用
    const pos = (p) => sib.files.findIndex(n => n.path === p);
    if (m && m.next && sib.i >= 0 && pos(m.next) >= 0 && pos(m.next) <= sib.i) m.next = null;
    if (m && m.prev && sib.i >= 0 && pos(m.prev) >= sib.i) m.prev = null;
    const prev = known(m && m.prev) || (sib.i > 0 ? sib.files[sib.i - 1].path : null);
    // 總目錄讀完：從第一篇讀起
    const next = known(m && m.next) || (isIndex ? (sib.files[0] && sib.files[0].path) : (sib.files[sib.i + 1] && sib.files[sib.i + 1].path)) || null;
    const nextIdx = next ? sib.files.findIndex(n => n.path === next) : -1;
    return { dir: sib.dir, node: sib.node, total: sib.files.length, prev, next, nextIdx, toc: known(m && m.toc), isIndex };
  }

  function refreshReaderFooter() {
    if (state.currentFile) renderReaderFooter(state.currentFile);
  }

  function renderReaderFooter(filePath) {
    const el = $('readerFooter');
    const wrapper = $('contentWrapper');
    if (!el) return;
    if (readerFooterRt.manual && readerFooterRt.manual.path !== filePath) readerFooterRt.manual = null;
    readerFooterRt.path = filePath;
    // 經文沒載入成功（閱讀區是錯誤卡）就不顯示「卷終」，免得看起來像讀完了
    const failed = !!document.querySelector('#markdownBody > .state-card');
    const model = failed ? null : readerFooterModel(filePath);
    if (!model) {
      el.hidden = true;
      el.innerHTML = '';
      if (wrapper) wrapper.classList.remove('has-reader-footer');
      return;
    }
    const name = rfName(filePath);
    const verse = String(appConfig.readerFooterVerse || '').split('\n').map(l => l.trim()).filter(Boolean);
    const folderName = folderDisplayName(model.node.name || '');
    let html = `<div class="rf-colophon" aria-hidden="true">卷終</div>`
      + `<h2 class="rf-title">${escHtml(name)}</h2>`
      + (verse.length ? `<p class="rf-verse">${verse.map(escHtml).join('<br>')}</p>` : '');
    if (model.next) {
      const size = state.fileSizes.get(model.next) || 0;
      const meta = [];
      if (model.nextIdx >= 0) meta.push(`${escHtml(folderName)} 第 ${model.nextIdx + 1}／${model.total} 篇`);
      if (size) meta.push(folderFmtTime(size));
      html += `<button type="button" class="rf-next" data-rf-go="${escHtml(model.next)}">`
        + `<span class="rf-next-k"><span>${model.isIndex ? '從第一篇讀起' : '接著讀'}</span>${rfIcon('r')}</span>`
        + `<span class="rf-next-n">${escHtml(rfName(model.next))}</span>`
        + (meta.length ? `<span class="rf-next-s">${meta.join('・')}</span>` : '')
        + `</button>`;
    } else {
      html += `<div class="rf-end"><p>${escHtml(folderName)}・${model.total} 篇已讀到最後一篇</p>`
        + `<div class="rf-row2"><button type="button" class="rf-btn" data-rf-act="up">${rfIcon('folder')}<span>上一層總覽</span></button>`
        + `<button type="button" class="rf-btn" data-rf-act="random">${rfIcon('dice')}<span>隨手翻一卷</span></button></div></div>`;
    }
    html += `<div class="rf-row2">`
      + (model.prev
        ? `<button type="button" class="rf-btn" data-rf-go="${escHtml(model.prev)}" title="${escHtml(rfName(model.prev))}">${rfIcon('l')}<span>上一篇</span></button>`
        : `<button type="button" class="rf-btn" disabled>${rfIcon('l')}<span>上一篇</span></button>`)
      + `<button type="button" class="rf-btn" data-rf-act="toc">${rfIcon('list')}<span>本部目錄</span></button></div>`;
    const acts = [];
    acts.push(['listen', 'play', '聽這篇']); // 朗讀沒開時由 CSS（body:not(.tts-enabled)）藏起
    const hlN = HL ? highlightsOf(filePath).length : 0;
    if (hlN) acts.push(['notes', 'note', '我的筆記', hlN > 99 ? '99+' : String(hlN)]);
    // 收藏＝書籤（與麵包屑旁「加書籤」同一份資料、同步）；2026-12 頁尾新按鈕
    acts.push(['fav', 'fav', '收藏']);
    acts.push(['share', 'share', '分享'], ['top', 'up', '回頂部']);
    html += `<div class="rf-acts">`
      // 一列五顆：數字改成圖示右上角的小圓點，字只剩兩到四個字，手機也排得下
      + acts.map(([a, i, l, n]) => `<button type="button" class="rf-act" data-rf-act="${a}"${n ? ` aria-label="${l}（${n} 處）"` : ''}>`
        + `<i class="rf-act-ico">${rfIcon(i)}${n ? `<em aria-hidden="true">${n}</em>` : ''}</i><span>${l}</span></button>`).join('')
      + `</div>`;
    el.innerHTML = html;
    el.hidden = false;
    if (wrapper) wrapper.classList.add('has-reader-footer');
    updateReaderFooterFav(filePath);
  }

  /** 分享本篇：手機、平板用系統分享；桌機複製短連結。 */
  function readerFooterShare(filePath) {
    const url = currentPageShareUrl({ origin: location.origin, pathname: location.pathname, search: '' }, filePath);
    const title = `${rfName(filePath)} — ${state.siteName}`;
    if (isPhoneOrTablet() && navigator.share) {
      navigator.share({ title, url }).catch(() => {});
      return;
    }
    const done = () => showToast('🔗 已複製經文連結至剪貼簿', 'success');
    if (navigator.clipboard && navigator.clipboard.writeText) {
      navigator.clipboard.writeText(url).then(done).catch(() => { if (fallbackCopy(url)) done(); else showToast('❌ 複製失敗', 'error'); });
    } else if (fallbackCopy(url)) done();
    else showToast('❌ 複製失敗', 'error');
  }

  /** 頁尾「收藏」的狀態跟著書籤：已收藏時圖示實心、字改「已收藏」。 */
  function updateReaderFooterFav(filePath) {
    const btn = document.querySelector('#readerFooter .rf-act[data-rf-act="fav"]');
    if (!btn) return;
    const on = !!filePath && (state.bookmarks || []).some(item => item.filePath === filePath);
    btn.classList.toggle('is-on', on);
    btn.setAttribute('aria-pressed', on ? 'true' : 'false');
    btn.title = on ? '取消收藏（從書籤移除）' : '收藏到書籤';
    const sp = btn.querySelector('span');
    if (sp) sp.textContent = on ? '已收藏' : '收藏';
  }

  function readerFooterAction(act) {
    const fp = state.currentFile;
    if (!fp) return;
    if (act === 'fav') {
      const t = document.querySelector('#contentHeader .file-title, .content-header .file-title');
      toggleBookmark(fp, (t && t.textContent.trim()) || rfName(fp));
      return;
    }
    const content = $('content');
    if (act === 'top') { if (content) content.scrollTo({ top: 0, behavior: smoothBehavior() }); return; }
    if (act === 'listen') { ttsSetStartMode('top'); ttsStartFromLine(1, false); return; }
    if (act === 'share') { readerFooterShare(fp); return; }
    if (act === 'random') { openRandomScripture(); return; }
    const model = readerFooterModel(fp);
    if (act === 'toc') {
      if (model && model.toc) openFile(model.toc);
      else openFolderView(model ? model.dir : fp.split('/').slice(0, -1).join('/'));
      return;
    }
    if (act === 'up') {
      const dir = model ? model.dir : fp.split('/').slice(0, -1).join('/');
      openFolderView(dir.split('/').slice(0, -1).join('/'), { auto: true });
      return;
    }
    if (act === 'notes') {
      if (notesPanelAllowed()) { openSidePanel('notes'); return; }
      libraryUi.hlOpen[fp] = true;
      saveLibraryPrefs();
      openLibrary('bookmarks');
    }
  }

  /** 綁定頁尾點擊；頁尾在畫面上時藏起浮動的「回到頂部」，免得兩顆、也不壓字。 */
  function setupReaderFooter(contentEl, backToTop) {
    const el = $('readerFooter');
    if (!el) return;
    el.addEventListener('click', (e) => {
      const go = e.target.closest('[data-rf-go]');
      if (go && !go.disabled) { openFile(go.getAttribute('data-rf-go')); return; }
      const a = e.target.closest('[data-rf-act]');
      if (a && !a.disabled) readerFooterAction(a.getAttribute('data-rf-act'));
    });
    document.addEventListener('mdw:notes-changed', refreshReaderFooter);
    if ('IntersectionObserver' in window && backToTop) {
      readerFooterRt.io = new IntersectionObserver((entries) => {
        for (const en of entries) backToTop.classList.toggle('footer-in-view', en.isIntersecting && !el.hidden);
      }, { root: contentEl, threshold: 0 });
      readerFooterRt.io.observe(el);
    }
  }



  // ═══════════════════════════════════════════════════════════
  // §17d LISTEN CATALOG（聽經目錄：精選經目 → 品／卷 → 朗讀）
  //
  // 資料由 /api/listen/catalog 提供（lib/listen-catalog.js，ARCHITECTURE §25）。頁面在 #content
  // 裡、網址 /?listen。點一品＝開啟那部經、用現有朗讀從該品第一行開始（ttsStartFromLine），
  // 「只讀這品」或節錄（例如普門品）用 stopLine 停在下一段之前。
  // 無障礙（WAI-ARIA 標準做法）：h1 → 分類 h2 → 每部經 h3；品卷是揭露按鈕（aria-expanded）
  // 加有序清單，不用樹狀角色（每列有多個動作）；篩選膠囊是 aria-pressed；狀態只用 #a11yLive
  // 播報一次，播放時不搶 VoiceOver 的話。
  // ═══════════════════════════════════════════════════════════
  const LISTEN_CHARS_PER_SEC = 4.2; // 估算長度用（實際依音色與語速而定，畫面上一律標「約」）
  const listenRt = { data: null, error: null, at: 0, loading: null, filter: 'all', open: new Set(), visible: false, lastSave: 0, ready: null, readyKey: '' };

  /**
   * 不能生成新音檔（訪客）時，向伺服器問每部經已生成幾成，在目錄上標「可直接聽」或「登入後可聽」。
   * 能生成時不問（多花一次查詢，也沒有要提醒的）。
   */
  async function listenLoadReady() {
    const st = ttsRt.status;
    if (!st || !st.enabled || st.canGenerate !== false) { listenRt.ready = null; return null; }
    const v = ttsVoice(); const key = v ? v.id : '';
    if (listenRt.ready && listenRt.readyKey === key) return listenRt.ready;
    try {
      const r = await fetch(`/api/listen/ready?voice=${encodeURIComponent(key)}`, { credentials: 'same-origin' });
      const d = r.ok ? await r.json() : null;
      listenRt.ready = d && d.available ? (d.items || {}) : null; listenRt.readyKey = key;
    } catch (_) { listenRt.ready = null; }
    return listenRt.ready;
  }
  function listenReadyBadge(item) {
    const map = listenRt.ready;
    if (!map) return '';
    const pct = map[item.id] || 0;
    if (pct >= 100) return '<span class="listen-ready ok">可直接聽</span>';
    const login = ttsRt.status && ttsRt.status.generateBlocked === 'login';
    if (pct > 0) return `<span class="listen-ready part">已備好 ${pct}%${login ? '，其餘登入後可聽' : ''}</span>`;
    return login ? '<span class="listen-ready none">登入後可聽</span>' : '';
  }

  function listenMinutes(chars) {
    const r = ttsRate ? (ttsRate() || 1) : 1;
    return Math.max(1, Math.round(chars / LISTEN_CHARS_PER_SEC / r / 60));
  }
  function listenDuration(chars) {
    const m = listenMinutes(chars);
    if (m < 60) return `約 ${m} 分鐘`;
    return `約 ${Math.floor(m / 60)} 小時${m % 60 ? ` ${m % 60} 分` : ''}`;
  }
  function listenPrefs() {
    const p = storage.getJson(STORAGE_KEYS.LISTEN_PREFS, {}) || {};
    return { only: p.only === true };
  }
  function listenProgressAll() { return storage.getJson(STORAGE_KEYS.LISTEN_PROGRESS, {}) || {}; }
  function listenProgress(id) { return listenProgressAll()[id] || null; }
  function listenSaveProgress(id, patch) {
    const all = listenProgressAll();
    const cur = Object.assign({ done: [], times: 0 }, all[id] || {}, patch, { at: Date.now() });
    all[id] = cur;
    const keys = Object.keys(all);
    if (keys.length > 200) { keys.sort((a, b) => (all[a].at || 0) - (all[b].at || 0)); delete all[keys[0]]; }
    storage.setJson(STORAGE_KEYS.LISTEN_PROGRESS, all);
    return cur;
  }

  async function listenLoad(force) {
    if (!force && listenRt.data && Date.now() - listenRt.at < 5 * 60 * 1000) return listenRt.data;
    if (listenRt.loading) return listenRt.loading;
    listenRt.loading = fetch('/api/listen/catalog', { credentials: 'same-origin' })
      .then(async r => { if (!r.ok) throw await httpError(r, '聽經目錄讀取失敗'); return r.json(); })
      .then(d => { if (d && Array.isArray(d.items)) { listenRt.data = d; listenRt.at = Date.now(); listenRt.error = null; } return listenRt.data; })
      .catch(err => { listenRt.error = err; return listenRt.data; })
      .finally(() => { listenRt.loading = null; });
    return listenRt.loading;
  }

  /** 目前這一句屬於第幾品（parts 依行號排序；-1＝在第一品之前）。 */
  function listenPartAt(item, line) {
    let k = -1;
    for (let i = 0; i < item.parts.length; i++) if (item.parts[i].line <= line) k = i; else break;
    return k;
  }

  /** 由朗讀播放器呼叫：每換一句記下聽到哪裡、更新播放列標題。 */
  function listenOnPlay(it) {
    const L = ttsRt.listen; if (!L || !it || it.kind === 'skip') return;
    const item = listenRt.data && listenRt.data.items.find(x => x.id === L.id);
    if (!item) return;
    const k = listenPartAt(item, it.line);
    const title = k >= 0 ? `${item.name} · ${item.parts[k].t}` : item.name;
    if (ttsRt.title !== title) { ttsRt.title = title; L.partTitle = k >= 0 ? item.parts[k].t : ''; }
    const p = listenProgress(item.id) || { done: [] };
    const done = Array.isArray(p.done) ? p.done.slice() : [];
    if (L.part >= 0 && k > L.part && !done.includes(L.part)) done.push(L.part); // 前一品讀完了
    L.part = k;
    const span = Math.max(1, (item.endLine || item.lastLine + 1 || it.line + 1) - item.line);
    const pct = Math.max(0, Math.min(99, Math.round((it.line - item.line) / span * 100)));
    // 每換一品或至少每 5 秒存一次（換句很頻繁）
    if (k !== p.part || Date.now() - listenRt.lastSave > 5000) {
      listenRt.lastSave = Date.now();
      listenSaveProgress(item.id, { part: k, line: it.line, pct, done, finished: false });
    }
  }

  function listenOnFinish() {
    const L = ttsRt.listen; if (!L) return;
    const item = listenRt.data && listenRt.data.items.find(x => x.id === L.id);
    if (!item) return;
    const p = listenProgress(item.id) || { done: [] };
    const done = Array.isArray(p.done) ? p.done.slice() : [];
    if (L.part >= 0 && !done.includes(L.part)) done.push(L.part);
    const whole = !L.only && (!item.parts.length || done.length >= item.parts.length || L.part === item.parts.length - 1);
    listenSaveProgress(item.id, whole ? { part: -1, line: 0, pct: 0, done: [], finished: true, times: (p.times || 0) + 1 } : { done });
    if (listenRt.visible) renderListenView();
  }

  /**
   * 讀誦圓滿後的下一步：只聽一品時是同一部的下一品（同樣只讀那一品），否則是目錄上的下一部（依分類順序）。
   * 回傳 { item, part, only, label }；已是最後一部回傳 { last: true, label: '' }（仍可回聽經目錄）。
   */
  function listenNextAfter(L) {
    const d = listenRt.data; if (!d || !L) return null;
    const item = d.items.find(x => x.id === L.id); if (!item) return null;
    if (L.only && L.part >= 0 && L.part + 1 < item.parts.length) {
      return { item, part: L.part + 1, only: true, label: `下一品：${item.parts[L.part + 1].t}` };
    }
    const order = d.categories.flatMap(c => d.items.filter(i => i.cat === c.id));
    const at = order.findIndex(x => x.id === item.id);
    const next = at >= 0 ? order[at + 1] : null;
    return next ? { item: next, part: -1, only: false, label: `下一部：${next.name}` } : { last: true, label: '' };
  }

  /**
   * 開始讀誦。partIdx＝-1 從頭；only＝只讀這一品。
   * 先開啟經文（跟讀高亮與「回到朗讀位置」都要經文在畫面上），再從該行開始朗讀。
   */
  async function listenPlay(item, partIdx, opts) {
    const o = opts || {};
    const part = partIdx >= 0 ? item.parts[partIdx] : null;
    const only = !!(part && o.only);
    const line = o.line || (part ? part.line : item.line);
    const stopLine = only ? part.endLine : item.endLine;
    ttsUnlock(); // 在使用者手勢內先解鎖 iOS 的 <audio>
    try { if (state.currentFile !== item.path) await openFile(item.path); } catch (_) { return; }
    if (state.currentFile !== item.path) return;
    ttsRt.nextListen = { id: item.id, name: item.name, part: listenPartAt(item, line), partTitle: part ? part.t : '', only };
    ttsSetStartMode('listen');
    ttsAnnounce(`開始讀誦 ${item.name}${part ? ` ${part.t}` : ''}`);
    const ro = {};
    if (stopLine) ro.stopLine = stopLine;
    if (item.skip && item.skip.length) ro.skip = item.skip;
    await ttsStartFromLine(line, false, Object.keys(ro).length ? ro : undefined);
    ttsRt.nextListen = null; // 沒開始成功（例如網站沒開朗讀）時不要留給下一次朗讀
  }

  function listenResumeTarget() {
    const d = listenRt.data; if (!d) return null;
    const all = listenProgressAll();
    let best = null;
    for (const item of d.items) {
      const p = all[item.id];
      if (!p || p.finished || !p.line || !p.at) continue;
      if (!best || p.at > best.p.at) best = { item, p };
    }
    return best;
  }

  const LISTEN_ICON = {
    play: '<svg width="14" height="14" viewBox="0 0 16 16" fill="currentColor" aria-hidden="true"><path d="M4 2.8v10.4a.6.6 0 00.9.52l8.6-5.2a.6.6 0 000-1.04L4.9 2.28A.6.6 0 004 2.8z"/></svg>',
    playS: '<svg width="10" height="10" viewBox="0 0 16 16" fill="currentColor" aria-hidden="true"><path d="M4 2.8v10.4a.6.6 0 00.9.52l8.6-5.2a.6.6 0 000-1.04L4.9 2.28A.6.6 0 004 2.8z"/></svg>',
    now: '<svg width="12" height="12" viewBox="0 0 16 16" fill="currentColor" aria-hidden="true"><rect x="2" y="5" width="2.6" height="8" rx="1"/><rect x="6.7" y="2" width="2.6" height="11" rx="1"/><rect x="11.4" y="7" width="2.6" height="6" rx="1"/></svg>',
    done: '<svg width="12" height="12" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="2" aria-hidden="true"><path d="M3 8.5l3 3 7-7"/></svg>',
    chev: '<svg class="listen-chev" width="12" height="12" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.8" aria-hidden="true"><path d="M3.5 6l4.5 4.5L12.5 6"/></svg>',
    phones: '<svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" aria-hidden="true"><path d="M4 15v-3a8 8 0 0116 0v3"/><rect x="3" y="14" width="4" height="7" rx="1.5"/><rect x="17" y="14" width="4" height="7" rx="1.5"/></svg>'
  };

  function listenItemHtml(item, all) {
    const p = all[item.id] || null;
    const unit = item.unit || '品';
    const n = item.parts.length;
    const open = n > 0 && listenRt.open.has(item.id);
    const pid = `listenParts-${item.id}`;
    let status = '';
    if (p && !p.finished && p.line) status = p.part >= 0 && item.parts[p.part] ? `上次聽到 ${item.parts[p.part].t}` : `已聽 ${p.pct || 0}%`;
    else if (p && p.times) status = p.times > 1 ? `已聽完 ${p.times} 次` : '已聽完';
    const meta = [item.sub, listenDuration(item.chars), n ? `${n} ${unit}` : ''].filter(Boolean).map(escHtml).join(' · ');
    let parts = '';
    if (open) {
      const done = new Set(p && Array.isArray(p.done) ? p.done : []);
      const nowIdx = p && !p.finished && p.line ? p.part : -1;
      const only = listenPrefs().only;
      const groups = [];
      item.parts.forEach((pt, i) => {
        const g = groups[groups.length - 1];
        if (!g || g.juan !== pt.juan) groups.push({ juan: pt.juan, list: [[pt, i]] }); else g.list.push([pt, i]);
      });
      parts = `<div class="listen-parts" id="${pid}">
        <fieldset class="listen-scope"><legend>點一${escHtml(unit)}：</legend>
          <label class="${only ? '' : 'on'}"><input type="radio" name="listenScope-${escHtml(item.id)}" value="all" ${only ? '' : 'checked'}> 讀到經末</label>
          <label class="${only ? 'on' : ''}"><input type="radio" name="listenScope-${escHtml(item.id)}" value="only" ${only ? 'checked' : ''}> 只讀這${escHtml(unit)}</label>
        </fieldset>
        ${groups.map(g => `${g.juan ? `<h4 class="listen-juan">${escHtml(g.juan)}</h4>` : ''}<ol class="listen-plist">${g.list.map(([pt, i]) => {
          const cls = i === nowIdx ? 'now' : (done.has(i) ? 'done' : '');
          const extra = cls === 'now' ? '，上次聽到這裡' : (cls === 'done' ? '，已聽完' : '');
          const ic = cls === 'now' ? LISTEN_ICON.now : (cls === 'done' ? LISTEN_ICON.done : LISTEN_ICON.playS);
          return `<li><button type="button" class="listen-part ${cls}" data-listen-part="${i}" aria-label="從${escHtml(pt.t)}開始讀誦，${listenDuration(pt.chars)}${extra}"><span class="listen-pi">${ic}</span><span class="listen-pn">${escHtml(pt.t)}</span><span class="listen-pm" aria-hidden="true">${cls === 'now' ? '上次聽到 · ' : ''}${listenMinutes(pt.chars)} 分</span></button></li>`;
        }).join('')}</ol>`).join('')}
      </div>`;
    }
    return `<li class="listen-item${open ? ' open' : ''}" data-listen-id="${escHtml(item.id)}">
      <div class="listen-item-head"><h3 id="listenH-${escHtml(item.id)}">${escHtml(item.name)}</h3>
        <p class="listen-meta">${meta}${status ? ` · <b>${escHtml(status)}</b>` : ''}${listenReadyBadge(item)}</p></div>
      <div class="listen-actions">
        <button type="button" class="listen-btn primary" data-listen-act="play" aria-label="從頭讀誦 ${escHtml(item.name)}">${LISTEN_ICON.play}從頭讀誦</button>
        ${n ? `<button type="button" class="listen-btn" data-listen-act="toggle" aria-expanded="${open}" aria-controls="${pid}">${open ? '收起' : '選擇'}${escHtml(unit)}（${n}）${LISTEN_ICON.chev}</button>` : ''}
        <button type="button" class="listen-btn ghost" data-listen-act="open" aria-label="看經文 ${escHtml(item.name)}">看經文</button>
      </div>${parts}</li>`;
  }

  function renderListenView() {
    const root = $('listenView'); if (!root) return;
    const d = listenRt.data;
    if (!d) {
      // 讀不到就說原因＋再試一次，不再永遠停在「讀取中…」（離線時以前就是這樣）
      root.innerHTML = listenRt.error && !listenRt.loading
        ? `<div class="listen-page">${loadErrorHtml(listenRt.error, { what: '聽經目錄', retryAct: 'retry-listen', extra: [{ act: 'home', label: '回首頁' }] })}</div>`
        : '<div class="listen-page"><div class="search-loading" role="status"><div class="spinner"></div><span>讀取聽經目錄…</span></div></div>';
      return;
    }
    const all = listenProgressAll();
    const cats = d.categories;
    if (listenRt.filter !== 'all' && !cats.some(c => c.id === listenRt.filter)) listenRt.filter = 'all';
    const resume = listenResumeTarget();
    const ttsOk = ttsEnabled();
    let resumeHtml = '';
    if (resume) {
      const pt = resume.p.part >= 0 ? resume.item.parts[resume.p.part] : null;
      resumeHtml = `<section class="listen-resume" aria-labelledby="listenResumeLabel">
        <span class="listen-resume-icon" aria-hidden="true">${LISTEN_ICON.phones}</span>
        <div class="listen-resume-text"><div class="listen-resume-k" id="listenResumeLabel">繼續收聽</div>
          <div class="listen-resume-t">${escHtml(resume.item.name)}${pt ? ` · ${escHtml(pt.t)}` : ''}</div>
          <div class="listen-resume-s">已聽 ${resume.p.pct || 0}%</div></div>
        <button type="button" class="listen-btn primary" data-listen-act="resume" data-listen-id="${escHtml(resume.item.id)}" aria-label="繼續收聽 ${escHtml(resume.item.name)}${pt ? ` ${escHtml(pt.t)}` : ''}">${LISTEN_ICON.play}繼續</button>
      </section>`;
    }
    const shown = cats.filter(c => listenRt.filter === 'all' || c.id === listenRt.filter);
    root.innerHTML = `<div class="listen-page">
      <header class="listen-head"><h1 id="listenTitle" tabindex="-1">聽經</h1>
        <p>選一部經按「從頭讀誦」，或展開後從某一品、某一卷開始。可以關掉螢幕，在背景繼續聽。</p>
        ${ttsOk ? '' : '<p class="listen-warn" role="note">這個網站目前沒有開啟朗讀，只能看經文。</p>'}</header>
      ${resumeHtml}
      ${ttsOk && offlineCount() ? `<button type="button" class="listen-offline-link" data-listen-act="offline"><span aria-hidden="true">${LISTEN_ICON.phones}</span>我的離線（${offlineCount()}）<span aria-hidden="true">›</span></button>` : ''}
      ${cats.length > 1 ? `<div class="listen-filter" role="group" aria-label="依分類篩選">
        <button type="button" data-listen-filter="all" aria-pressed="${listenRt.filter === 'all'}">全部</button>
        ${cats.map(c => `<button type="button" data-listen-filter="${escHtml(c.id)}" aria-pressed="${listenRt.filter === c.id}">${escHtml(c.name)}</button>`).join('')}
      </div>` : ''}
      ${d.items.length ? shown.map(c => {
        const items = d.items.filter(i => i.cat === c.id);
        return `<section class="listen-cat" aria-labelledby="listenCat-${escHtml(c.id)}"><h2 id="listenCat-${escHtml(c.id)}"><span class="listen-cat-name">${escHtml(c.name)}</span>${c.note ? `<small>${escHtml(c.note)}</small>` : ''}</h2>
          <ul class="listen-list">${items.map(i => listenItemHtml(i, all)).join('')}</ul></section>`;
      }).join('') : '<p class="listen-empty">目錄還是空的。管理員可以在後台「聽經目錄」加入經典。</p>'}
    </div>`;
    root.classList.toggle('no-tts', !ttsOk);
  }

  /** 顯示聽經頁（網址 /?listen）。push＝false 用於上一頁／重新整理。 */
  async function openListenView(push = true) {
    goHome(false);
    const welcome = $('welcomeScreen'); const root = $('listenView');
    if (!root) return;
    if (welcome) welcome.style.display = 'none';
    root.hidden = false; listenRt.visible = true;
    document.body.classList.add('listen-open');
    if (push && !/[?&]listen\b/.test(location.search)) history.pushState(null, '', '/?listen');
    document.title = `聽經 — ${state.siteName}`;
    // 標題膠囊顯示「聽經」，不再寫「首頁」（UX 第 13 項）
    const pill = $('headerActiveFile');
    if (pill) {
      pill.innerHTML = '<span class="active-file-icon">🎧</span><span class="active-file-title">聽經</span>';
      pill.title = '聽經目錄';
    }
    renderListenView();
    const content = $('content'); if (content) content.scrollTop = 0;
    const d = await listenLoad(false);
    if (!listenRt.visible) return;
    await refreshTtsStatus(false); await listenLoadReady();
    if (!listenRt.visible) return;
    renderListenView();
    const h = $('listenTitle'); if (h) h.focus({ preventScroll: true });
    if (d) a11yAnnounce(`聽經目錄，${d.items.length} 部經`);
  }

  function closeListenView() {
    const root = $('listenView');
    if (root) root.hidden = true;
    listenRt.visible = false;
    document.body.classList.remove('listen-open');
  }

  function setupListen() {
    const root = $('listenView');
    if (!root) return;
    root.addEventListener('click', async (e) => {
      const t = e.target.closest && e.target.closest('button');
      if (!t || !listenRt.data) return;
      if (t.dataset.listenFilter) {
        listenRt.filter = t.dataset.listenFilter;
        renderListenView();
        const b = root.querySelector(`[data-listen-filter="${CSS.escape(listenRt.filter)}"]`); if (b) b.focus();
        const cat = listenRt.data.categories.find(c => c.id === listenRt.filter);
        const n = cat ? listenRt.data.items.filter(i => i.cat === cat.id).length : listenRt.data.items.length;
        a11yAnnounce(`${cat ? cat.name : '全部'}，${n} 部經`);
        return;
      }
      if (t.dataset.listenAct === 'offline') { openLibrary('offline'); return; }
      const li = t.closest('[data-listen-id]');
      const id = (t.dataset.listenId) || (li && li.dataset.listenId);
      const item = id && listenRt.data.items.find(x => x.id === id);
      if (!item) return;
      const act = t.dataset.listenAct;
      if (act === 'toggle') {
        if (listenRt.open.has(id)) listenRt.open.delete(id); else listenRt.open.add(id);
        renderListenView();
        const nb = root.querySelector(`[data-listen-id="${CSS.escape(id)}"] [data-listen-act="toggle"]`); if (nb) nb.focus();
        return;
      }
      if (act === 'open') { closeListenView(); openFile(item.path); return; }
      if (act === 'play') { closeListenView(); return listenPlay(item, -1); }
      if (act === 'resume') {
        const p = listenProgress(item.id);
        closeListenView();
        return listenPlay(item, p && p.part >= 0 ? p.part : -1, { line: p && p.line });
      }
      if (t.dataset.listenPart !== undefined) {
        closeListenView();
        return listenPlay(item, Number(t.dataset.listenPart), { only: listenPrefs().only });
      }
    });
    root.addEventListener('change', (e) => {
      const r = e.target;
      if (!r || r.type !== 'radio' || !/^listenScope-/.test(r.name)) return;
      storage.setJson(STORAGE_KEYS.LISTEN_PREFS, { only: r.value === 'only' });
      root.querySelectorAll('.listen-scope label').forEach(l => { const i = l.querySelector('input'); l.classList.toggle('on', !!i && i.value === r.value); if (i) i.checked = i.value === r.value; });
      a11yAnnounce(r.value === 'only' ? '點一品只讀這一品' : '點一品會接著讀到經末');
    });
    // Esc：焦點在品卷清單裡時收起，焦點回到展開鈕
    root.addEventListener('keydown', (e) => {
      if (e.key !== 'Escape') return;
      const li = e.target.closest && e.target.closest('.listen-item.open');
      if (!li || !li.querySelector('.listen-parts').contains(e.target)) return;
      e.preventDefault();
      listenRt.open.delete(li.dataset.listenId);
      renderListenView();
      const nb = root.querySelector(`[data-listen-id="${CSS.escape(li.dataset.listenId)}"] [data-listen-act="toggle"]`); if (nb) nb.focus();
    });
    const chip = $('homeListen');
    if (chip) chip.addEventListener('click', () => openListenView(true));
    const rchip = $('homeResume');
    if (rchip) rchip.addEventListener('click', () => ttsResumeFromHome());
    // 首頁的入口：有開朗讀、目錄有經才顯示
    Promise.all([listenLoad(false), refreshTtsStatus(false).catch(() => null)]).then(([d]) => {
      if (chip) chip.hidden = !(d && d.items.length && ttsEnabled());
      renderHomeResume();
      const mi = document.querySelector('#ttsStartMenu [data-tts-act="listen"]');
      if (mi) mi.hidden = !(d && d.items.length);
    });
  }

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
    if (!filePath || !state.autoReadProgress) return;
    if (_saveProgressTimer) clearTimeout(_saveProgressTimer);
    _saveProgressTimer = setTimeout(() => {
      const content = $('content');
      if (!content) return;

      const currentLine = topVisibleLine(content);

      const progress = {
        filePath,
        scrollTop: content.scrollTop,
        line: currentLine,
        timestamp: Date.now()
      };
      storage.setJson(STORAGE_KEYS.LAST_READ_PROGRESS, progress);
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
  // §18.5 USER PREFERENCES BACKUP (EXPORT & IMPORT)
  // ═══════════════════════════════════════════════════════════

  /** 個人匯出檔名：「網站站名-使用者名稱-標籤-日期」（未登入或單機模式不加使用者名稱）。 */
  function personalExportFileName(label, ext) {
    const u = !state.isSingleUser && state.account && state.account.user;
    const userName = u ? (u.displayName || u.username || u.email || '') : '';
    const date = getTodayDateIso();
    if (HL && typeof HL.exportFileName === 'function') {
      return HL.exportFileName({ siteName: state.siteName, userName, label, date, ext });
    }
    return `mdWebview-${label}-${date}.${ext}`;
  }

  /**
   * 匯出並下載當前使用者的個人偏好設定、閱讀進度、書籤與歷史紀錄 (JSON 格式)
   */
  function exportUserPreferences() {
    try {
      const appVer = (window.__APP_CONFIG__ && window.__APP_CONFIG__.appVersion) ? String(window.__APP_CONFIG__.appVersion).trim() : 'unknown';
      const cleanVer = appVer.replace(/^v/, '');

      const backupData = {
        app: 'mdWebview',
        version: cleanVer,
        exportDate: new Date().toISOString(),
        type: 'mdWebview-user-preferences',
        preferences: {
          theme: state.currentTheme || storage.get(STORAGE_KEYS.THEME) || 'obsidian-dark',
          fontSize: state.fontSize || parseInt(storage.get(STORAGE_KEYS.FONT_SIZE), 10) || 16,
          textAlign: state.textAlign || storage.get(STORAGE_KEYS.TEXT_ALIGN) || 'justify',
          lineHeight: state.lineHeight || storage.get(STORAGE_KEYS.LINE_HEIGHT) || '1.8',
          hlStyle: state.hlStyle === 'fill' ? 'fill' : 'line',
          // maxWidth：手機的百分比（或舊版 px 值），維持舊格式相容；maxWidthDesktop：桌面每行字數段位
          maxWidth: isMobileBrowser()
            ? (state.maxWidth || storage.get(STORAGE_KEYS.MAX_WIDTH) || '95%')
            : (storage.get(STORAGE_KEYS.MAX_WIDTH) || legacyMaxWidthValue(state.maxWidth)),
          maxWidthDesktop: isMobileBrowser()
            ? normalizeDesktopMaxWidth(storage.get(STORAGE_KEYS.MAX_WIDTH_DESKTOP) || storage.get(STORAGE_KEYS.MAX_WIDTH))
            : normalizeDesktopMaxWidth(state.maxWidth),
          autoS2T: state.autoS2T !== undefined ? state.autoS2T : (storage.get(STORAGE_KEYS.AUTO_S2T) === 'true'),
          displayScript: normalizeDisplayScript(state.displayScript) || normalizeDisplayScript(storage.get(STORAGE_KEYS.DISPLAY_SCRIPT)) || 'hant',
          autoReadProgress: state.autoReadProgress !== undefined ? state.autoReadProgress : (storage.get(STORAGE_KEYS.READ_PROGRESS_ENABLED) !== 'false'),
          searchMode: state.searchMode,
          // 朗讀：音色、語速、跟讀捲動、快捷鍵、只讀我選的字
          tts: Object.assign({}, ttsPrefs())
        },
        readProgress: storage.getJson(STORAGE_KEYS.LAST_READ_PROGRESS, null),
        recentFiles: state.recentFiles || [],
        bookmarks: state.bookmarks || [],
        highlights: state.highlights || [],
        dictionary: {
          fileOrder: state.dictFileOrder || [],
          fileSelected: loadDictFileSelect() || []
        }
      };

      const jsonStr = JSON.stringify(backupData, null, 2);
      const blob = new Blob([jsonStr], { type: 'application/json' });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = personalExportFileName('個人偏好備份', 'json');
      document.body.appendChild(a);
      a.click();
      document.body.removeChild(a);
      URL.revokeObjectURL(url);
      showToast('📥 個人自訂偏好備份已成功下載', 'success');
    } catch (err) {
      console.error('[ExportUserPreferences] 匯出失敗:', err);
      showToast('❌ 下載備份失敗：' + (err.message || '未知錯誤'), 'error');
    }
  }

  /**
   * 下載「書籤與劃線」Markdown：每份文件一節，劃線附上原文上下文；同一段裡靠近的
   * 劃線合成一段上下文（規則見 highlights.js 的 buildExcerpts）。原文向伺服器取
   * /api/file；取不到（辭典條目、已不在文庫、離線）就用劃線當時記下的前後文。
   */
  let exportingLibraryMarkdown = false;
  async function exportLibraryMarkdown() {
    if (exportingLibraryMarkdown) return;
    if (!HL || typeof HL.buildLibraryMarkdown !== 'function') {
      showToast('❌ 匯出功能尚未載入，請重新整理頁面', 'error');
      return;
    }
    const bookmarks = (state.bookmarks || []).slice();
    const highlights = (state.highlights || []).slice();
    if (!bookmarks.length && !highlights.length) {
      showToast('目前沒有書籤或劃線可以匯出', 'info');
      return;
    }
    exportingLibraryMarkdown = true;
    const btn = $('btnExportLibraryMarkdown');
    if (btn) btn.disabled = true;
    try {
      const paths = Array.from(new Set(highlights.map(h => h.filePath)))
        .filter(fp => fp && !fp.startsWith('dict:') && !isLibraryFileMissing(fp));
      if (paths.length) showToast(`⏳ 正在整理 ${paths.length} 份文件的劃線…`, 'info');
      const docs = new Map();
      let next = 0;
      const worker = async () => {
        while (next < paths.length) {
          const fp = paths[next++];
          try {
            const res = await fetch(`/api/file?path=${encodeURIComponent(fp)}`, { credentials: 'same-origin' });
            const data = res.ok ? await res.json() : null;
            docs.set(fp, data && typeof data.content === 'string' ? HL.plainTextOfMarkdown(data.content) : null);
          } catch (_) {
            docs.set(fp, null);
          }
        }
      };
      await Promise.all(Array.from({ length: Math.min(4, paths.length) }, worker));

      const md = HL.buildLibraryMarkdown({
        bookmarks,
        highlights,
        docs,
        baseUrl: window.location.origin + window.location.pathname,
        dateText: new Date().toLocaleString(activeLocale()),
        colorNames: HL_COLOR_NAMES
      });
      const blob = new Blob([md], { type: 'text/markdown;charset=utf-8' });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      const noteN = highlights.filter(hasNote).length;
      a.download = personalExportFileName(noteN ? '書籤劃線與筆記' : '書籤與劃線', 'md');
      document.body.appendChild(a);
      a.click();
      a.remove();
      setTimeout(() => URL.revokeObjectURL(url), 1000);
      showToast(`📝 已下載書籤 ${bookmarks.length} 個、劃線 ${highlights.length} 處${noteN ? `、筆記 ${noteN} 則` : ''}`, 'success');
    } catch (err) {
      console.error('[ExportLibraryMarkdown] 匯出失敗:', err);
      showToast('❌ 下載失敗：' + (err.message || '未知錯誤'), 'error');
    } finally {
      exportingLibraryMarkdown = false;
      if (btn) btn.disabled = false;
    }
  }

  /**
   * 從使用者上傳的 JSON 備份檔中還原個人偏好與閱讀紀錄
   * @param {File} file
   */
  function importUserPreferences(file) {
    if (!file) return;
    const reader = new FileReader();
    reader.onload = function(e) {
      try {
        const text = e.target.result;
        let data;
        try {
          data = JSON.parse(text);
        } catch (jsonErr) {
          throw new Error('檔案非有效 JSON 格式');
        }

        if (!data || typeof data !== 'object') {
          throw new Error('備份檔案資料格式不正確');
        }

        // 識別標記校驗
        if (data.type && data.type !== 'mdWebview-user-preferences') {
          throw new Error('此檔案不是 mdWebview 個人偏好備份檔');
        }

        // 1. 還原外觀與排版設定
        const pref = data.preferences || {};
        if (pref.theme && typeof pref.theme === 'string') {
          applyTheme(pref.theme, true, false);
        }
        if (pref.fontSize && typeof pref.fontSize === 'number' && !isNaN(pref.fontSize)) {
          applyFontSize(pref.fontSize, true);
        }
        if (pref.textAlign && typeof pref.textAlign === 'string') {
          applyTextAlign(pref.textAlign, true);
        }
        if (pref.hlStyle === 'line' || pref.hlStyle === 'fill') {
          applyHighlightStyle(pref.hlStyle, true);
        }
        if (pref.lineHeight && (typeof pref.lineHeight === 'string' || typeof pref.lineHeight === 'number')) {
          applyLineHeight(String(pref.lineHeight), true);
        }
        if (isMobileBrowser()) {
          if (pref.maxWidth && typeof pref.maxWidth === 'string') {
            applyMaxWidth(pref.maxWidth, true);
          }
          if (pref.maxWidthDesktop && typeof pref.maxWidthDesktop === 'string') {
            storage.set(STORAGE_KEYS.MAX_WIDTH_DESKTOP, normalizeDesktopMaxWidth(pref.maxWidthDesktop));
          }
        } else {
          const desktopVal = (typeof pref.maxWidthDesktop === 'string' && pref.maxWidthDesktop)
            || (typeof pref.maxWidth === 'string' && pref.maxWidth) || '';
          if (desktopVal) applyDesktopMaxWidth(desktopVal, true);
          // 舊格式 maxWidth 照舊寫回手機用的鍵，手機行為不變
          if (pref.maxWidth && typeof pref.maxWidth === 'string') {
            storage.set(STORAGE_KEYS.MAX_WIDTH, pref.maxWidth);
          }
        }
        if (typeof pref.autoS2T === 'boolean') {
          applyAutoS2T(pref.autoS2T, true);
        }
        // 舊版備份沒有 displayScript：保留目前設定，不回退成繁體
        if (normalizeDisplayScript(pref.displayScript) && pref.displayScript !== state.displayScript) {
          applyDisplayScript(pref.displayScript, true);
        }
        if (pref.tts && typeof pref.tts === 'object') {
          storage.setJson(STORAGE_KEYS.TTS_PREFS, pref.tts);
          ttsRt.prefs = null; ttsPrefs(); renderTtsBar();
        }
        if (typeof pref.autoReadProgress === 'boolean') {
          applyAutoReadProgress(pref.autoReadProgress, true);
        }
        if (pref.searchMode === 'loose' || pref.searchMode === 'strict') {
          setSearchMode(pref.searchMode, { rerun: false });
        }

        // 2. 還原書籤最愛（與其下的劃重點）
        if (Array.isArray(data.highlights)) {
          state.highlights = data.highlights.filter(h => h && typeof h.id === 'string' && typeof h.filePath === 'string' && typeof h.q === 'string')
            .map(h => {
              if (typeof h.n !== 'string') { delete h.n; delete h.nAt; return h; }
              h.n = HL ? HL.cleanNote(h.n) : h.n;
              h.nAt = Number(h.nAt) > 0 ? Number(h.nAt) : (h.ts || Date.now());
              return h;
            });
          persistLibrary('l');
        }
        if (Array.isArray(data.bookmarks)) {
          state.bookmarks = data.bookmarks;
          persistLibrary('b');
        }
        if (Array.isArray(data.bookmarks) || Array.isArray(data.highlights)) {
          ensureBookmarksForHighlights();
          renderBookmarksList();
          if (state.currentFile) updateBookmarkButtonUI(state.currentFile);
          scheduleHighlightPaint();
        }

        // 3. 還原最近開啟檔案紀錄
        if (Array.isArray(data.recentFiles)) {
          state.recentFiles = data.recentFiles;
          persistLibrary('h');
          renderRecentFilesList();
        }

        // 4. 還原上次閱讀進度
        if (data.readProgress && typeof data.readProgress === 'object') {
          storage.setJson(STORAGE_KEYS.LAST_READ_PROGRESS, data.readProgress);
        }

        // 5. 還原辭典自訂項目
        if (data.dictionary && typeof data.dictionary === 'object') {
          if (Array.isArray(data.dictionary.fileOrder)) {
            state.dictFileOrder = data.dictionary.fileOrder;
            saveDictFileOrder();
          }
          if (Array.isArray(data.dictionary.fileSelected)) {
            saveDictFileSelect(data.dictionary.fileSelected);
          }
        }

        // 重新同步偏好面板控制元件狀態
        renderMaxWidthControl();
        showToast('✅ 已成功還原個人偏好與閱讀紀錄！', 'success');
      } catch (err) {
        console.error('[ImportUserPreferences] 還原失敗:', err);
        showToast('❌ 還原備份失敗：' + (err.message || '檔案格式無效'), 'error');
      }
    };
    reader.onerror = function() {
      showToast('❌ 讀取備份檔案失敗', 'error');
    };
    reader.readAsText(file, 'utf-8');
  }

  // ═══════════════════════════════════════════════════════════
  // §19 SIDEBAR RESIZE
  // ═══════════════════════════════════════════════════════════

  function setupResizeHandle() {
    const handle = $('resizeHandle');
    const sidebar = $('sidebar');
    let isResizing = false;
    let startX, startWidth;

    handle.addEventListener('mousedown', (e) => {
      isResizing = true;
      startX = e.clientX;
      startWidth = sidebar.offsetWidth;
      handle.classList.add('active');
      document.body.style.cursor = 'col-resize';
      document.body.style.userSelect = 'none';
      e.preventDefault();
    });

    document.addEventListener('mousemove', (e) => {
      if (!isResizing) return;
      const dx = e.clientX - startX;
      const newWidth = Math.max(220, Math.min(500, startWidth + dx));
      sidebar.style.width = newWidth + 'px';
    });

    document.addEventListener('mouseup', () => {
      if (!isResizing) return;
      isResizing = false;
      handle.classList.remove('active');
      document.body.style.cursor = '';
      document.body.style.userSelect = '';
    });
  }

  function setupDictResizeHandle() {
    const handle = $('dictResizeHandle');
    const sidebar = $('dictSidebar');
    if (!handle || !sidebar) return;
    let isResizing = false;
    let startX, startWidth;

    handle.addEventListener('mousedown', (e) => {
      if (sidebar.classList.contains('collapsed')) return;
      isResizing = true;
      startX = e.clientX;
      startWidth = sidebar.offsetWidth;
      handle.classList.add('active');
      document.body.style.cursor = 'col-resize';
      document.body.style.userSelect = 'none';
      e.preventDefault();
    });

    document.addEventListener('mousemove', (e) => {
      if (!isResizing) return;
      // Right-side panel: dragging left widens it, so invert dx.
      const dx = startX - e.clientX;
      const newWidth = Math.max(240, Math.min(560, startWidth + dx));
      sidebar.style.width = newWidth + 'px';
      state.dictSidebarWidth = newWidth;
    });

    document.addEventListener('mouseup', () => {
      if (!isResizing) return;
      isResizing = false;
      handle.classList.remove('active');
      document.body.style.cursor = '';
      document.body.style.userSelect = '';
    });
  }

  // ── Settings Form Toggle Interactions ──
  function syncFooterToggleInputs() {
    const versionToggle = $('settingsEnableVersion');
    const versionInput = $('settingsVersion');
    if (versionToggle && versionInput) {
      versionInput.disabled = !versionToggle.checked;
    }
    const downloadToggle = $('settingsEnableDownload');
    const downloadInput = $('settingsDownloadUrl');
    if (downloadToggle && downloadInput) {
      downloadInput.disabled = !downloadToggle.checked;
    }
    const dictToggle = $('settingsEnableDictionary');
    const dictInput = $('settingsDictionaryPath');
    if (dictToggle && dictInput) {
      dictInput.disabled = !dictToggle.checked;
    }
    const announcementToggle = $('settingsEnableAnnouncement');
    const announcementInput = $('settingsAnnouncementMessage');
    const announcementCount = $('settingsAnnouncementCollapsed');
    if (announcementToggle && announcementInput) {
      announcementInput.disabled = !announcementToggle.checked;
      if (announcementCount) announcementCount.disabled = !announcementToggle.checked;
    }
  }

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
  // §20a 螢幕鍵盤避讓（iPad／iPhone）
  //
  // iOS Safari 跳出螢幕鍵盤時不縮小版面（innerHeight、100dvh 都不變），
  // 只縮小 visualViewport。後台與各種對話框都是 position: fixed 滿版、
  // 裡面再自己捲動，Safari 自動捲動找不到該捲哪一層，於是鍵盤直接蓋住
  // 正在輸入的欄位（例如讀音校正的自訂字典）。
  //
  // 做法：鍵盤打開時在 <html> 加上 .kb-open，並把可見範圍寫進
  // --kb-vv-top／--kb-vv-height；CSS 讓後台與對話框只佔可見範圍
  // （style.css §20a）。接著把焦點欄位捲進每一層可捲動容器的可見區。
  // Android Chrome 預設會縮小版面，innerHeight 跟著變小，不會觸發這裡。
  // ═══════════════════════════════════════════════════════════

  const KB_MIN_HEIGHT = 120; // 比這小的差距當成網址列／預測列，不算鍵盤
  const KB_REVEAL_MARGIN = 16;
  const NON_TEXT_INPUT_RE = /^(checkbox|radio|range|button|submit|reset|file|color|image|hidden)$/i;

  /** 會叫出螢幕鍵盤的欄位（select 在 iPad 是彈出選單，不算）。 */
  function isKeyboardField(el) {
    if (!el || el === document.body) return false;
    if (el.isContentEditable) return true;
    if (el.tagName === 'TEXTAREA') return !el.readOnly && !el.disabled;
    if (el.tagName === 'INPUT') return !NON_TEXT_INPUT_RE.test(el.type) && !el.readOnly && !el.disabled;
    return false;
  }

  function isScrollableY(el) {
    if (el.scrollHeight <= el.clientHeight + 1) return false;
    const oy = getComputedStyle(el).overflowY;
    return oy === 'auto' || oy === 'scroll';
  }

  /** 把欄位捲進每一層捲動容器、且在鍵盤上方的可見區。 */
  function revealKeyboardField(el) {
    const vv = window.visualViewport;
    if (!vv || !el || !el.isConnected) return;
    const viewTop = vv.offsetTop;
    const viewBottom = vv.offsetTop + vv.height;
    for (let box = el.parentElement; box && box !== document.documentElement; box = box.parentElement) {
      if (!isScrollableY(box)) continue;
      const br = box.getBoundingClientRect();
      const top = Math.max(br.top, viewTop) + KB_REVEAL_MARGIN;
      const bottom = Math.min(br.bottom, viewBottom) - KB_REVEAL_MARGIN;
      if (bottom - top < 40) continue;
      const r = el.getBoundingClientRect();
      let delta = 0;
      if (r.height > bottom - top) {
        // 比可見區還高的 textarea：頂端對齊，游標那一行由 Safari 在框內自己捲
        delta = r.top - top;
      } else if (r.bottom > bottom) {
        delta = r.bottom - bottom;
      } else if (r.top < top) {
        delta = r.top - top;
      }
      if (Math.abs(delta) >= 1) box.scrollTop += delta;
    }
  }

  function setupKeyboardAvoidance() {
    const vv = window.visualViewport;
    if (!vv) return;
    const root = document.documentElement;
    let open = false;
    let lastHeight = 0;
    let frame = 0;
    let revealTimer = 0;

    const scheduleReveal = (delay) => {
      clearTimeout(revealTimer);
      revealTimer = setTimeout(() => {
        if (open && isKeyboardField(document.activeElement)) revealKeyboardField(document.activeElement);
      }, delay);
    };

    const update = () => {
      frame = 0;
      const active = document.activeElement;
      const kbHeight = window.innerHeight - vv.height;
      const zoomed = Math.abs((vv.scale || 1) - 1) > 0.05; // 雙指放大也會縮小 visualViewport
      const nowOpen = !zoomed && kbHeight > KB_MIN_HEIGHT && isKeyboardField(active);
      if (nowOpen) {
        root.style.setProperty('--kb-vv-top', `${Math.round(vv.offsetTop)}px`);
        root.style.setProperty('--kb-vv-height', `${Math.round(vv.height)}px`);
      }
      if (nowOpen !== open) {
        open = nowOpen;
        root.classList.toggle('kb-open', open);
        if (!open) {
          root.style.removeProperty('--kb-vv-top');
          root.style.removeProperty('--kb-vv-height');
        }
      }
      // 鍵盤剛打開，或高度明顯改變（切換輸入法、收起預測列）才重新對位，
      // 避免使用者自己捲動時被拉回去
      if (open && Math.abs(vv.height - lastHeight) > 40) scheduleReveal(60);
      lastHeight = open ? vv.height : 0;
    };
    const queue = () => { if (!frame) frame = requestAnimationFrame(update); };

    vv.addEventListener('resize', queue);
    vv.addEventListener('scroll', queue);
    document.addEventListener('focusin', (e) => {
      queue();
      // 鍵盤已經開著時換到下一個欄位，版面不會再變，要自己捲過去
      if (open && isKeyboardField(e.target)) scheduleReveal(60);
    });
    document.addEventListener('focusout', () => setTimeout(queue, 0));
  }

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
    const ogImg = $('ogPreviewImg') || document.getElementById('ogPreviewImg');
    if (ogImg) ogImg.addEventListener('error', () => { ogImg.src = '/icon-512.png'; }, { once: true });

    // ── Sidebar toggle ──
    $('sidebarToggle').addEventListener('click', () => {
      const sidebar = $('sidebar');
      const isNarrow = isMobileBrowser() || window.innerWidth <= 768;
      const willOpen = sidebar.classList.contains('collapsed');
      sidebar.classList.toggle('collapsed');
      state.sidebarCollapsed = sidebar.classList.contains('collapsed');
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

      const refLink = e.target.closest('.footnote-ref');
      if (refLink) {
        e.preventDefault();
        const targetId = refLink.getAttribute('href').substring(1);
        const targetEl = document.getElementById(targetId);
        if (targetEl) {
          safeScrollToElement(targetEl, $('content'), 'center');
          // 讓 VoiceOver 與鍵盤的焦點跟著跳到註腳，否則只有畫面捲過去、讀到的仍是原處
          if (!targetEl.hasAttribute('tabindex')) targetEl.setAttribute('tabindex', '-1');
          targetEl.focus({ preventScroll: true });
          targetEl.classList.add('highlight-flash');
          setTimeout(() => {
            targetEl.classList.remove('highlight-flash');
          }, 2000);
        }
        return;
      }

      const backLink = e.target.closest('.footnote-backlink');
      if (backLink) {
        e.preventDefault();
        const targetId = backLink.getAttribute('href').substring(1);
        const targetEl = document.getElementById(targetId);
        if (targetEl) {
          safeScrollToElement(targetEl, $('content'), 'center');
          targetEl.focus({ preventScroll: true }); // 回到正文的註號（本身是連結，可聚焦）
          targetEl.classList.add('highlight-flash');
          setTimeout(() => {
            targetEl.classList.remove('highlight-flash');
          }, 2000);
        }
        return;
      }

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
    if (fontDec) fontDec.addEventListener('click', () => applyFontSize(state.fontSize - 1));
    const fontInc = $('fontIncrease');
    if (fontInc) fontInc.addEventListener('click', () => applyFontSize(state.fontSize + 1));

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
        if (e.key === 'Enter') {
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
          openFile(file, line ? parseInt(line, 10) : null, query, searchMode);
        }
      });
    }

    // ── Page search ──
    const debouncedPageSearch = debounce(doPageSearch, 200);
    $('pageSearchInput').addEventListener('input', (e) => {
      debouncedPageSearch(e.target.value);
    });
    $('pageSearchInput').addEventListener('keydown', (e) => {
      if (e.key === 'Enter') {
        e.preventDefault();
        if (e.shiftKey) {
          navigatePageSearch(-1);
        } else {
          navigatePageSearch(1);
        }
      }
      if (e.key === 'Escape') {
        closePageSearch();
      }
    });
    $('pageSearchPrev').addEventListener('click', () => navigatePageSearch(-1));
    $('pageSearchNext').addEventListener('click', () => navigatePageSearch(1));
    $('pageSearchClose').addEventListener('click', closePageSearch);

    // ── Header Page Search Button ──
    // 手機（≤768）：標題列放大鏡打開全文搜尋，搜尋框下方「只搜本頁」再切回頁內搜尋；
    // 桌機側欄的搜尋分頁一直在，放大鏡維持頁內搜尋。Ctrl+F 永遠是頁內搜尋。
    const headerSearchBtn = $('headerPageSearchBtn');
    const syncHeaderSearchLabel = () => {
      if (!headerSearchBtn) return;
      const label = isNarrowView() ? '全文搜尋' : '頁內搜尋';
      headerSearchBtn.title = isNarrowView() ? label : `${label} (Cmd+F / Ctrl+F)`;
      headerSearchBtn.setAttribute('aria-label', label);
      const pill = $('headerActiveFile');
      if (pill) syncActivePillRole(pill, !!state.currentFile);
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
        if (bar && bar.classList.contains('visible')) {
          closePageSearch();
        } else {
          openPageSearch();
        }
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

    // 手機：點標題膠囊（經名）直接打開本頁大綱，少按一次 ☰ → 大綱。
    const activePillEl = $('headerActiveFile');
    if (activePillEl) {
      const openTocFromPill = () => {
        if (!isNarrowView() || !state.currentFile) return;
        const tocOpen = !$('sidebar')?.classList.contains('collapsed') && state.sidebarTab === 'toc';
        if (tocOpen) closeMobileSidebars();
        else openSidebarTab('toc');
      };
      activePillEl.addEventListener('click', openTocFromPill);
      activePillEl.addEventListener('keydown', (e) => {
        if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); openTocFromPill(); }
      });
    }

    // ── 專注模式：隱藏標題列與側邊欄，只留內文；按 Esc 或點右上角 pill 離開 ──
    const focusModeBtn = $('focusModeBtn');
    if (focusModeBtn) {
      // 所有離開專注模式的路徑（Esc、pill、視窗變窄）都走這裡，狀態一致。
      // restoreFocus：pill 消失後鍵盤焦點會掉到 body，改放回專注模式按鈕。
      const exitFocusMode = ({ restoreFocus = false } = {}) => {
        if (!document.body.classList.contains('focus-mode')) return;
        document.body.classList.remove('focus-mode');
        // 專注模式鈕在選單裡（收起時看不到），焦點回到選單鈕
        if (restoreFocus && document.activeElement === $('focusModeExit')) {
          try { ($('userMenuBtn') || focusModeBtn).focus({ preventScroll: true }); } catch (_) {}
        }
      };
      // 手機寬度隱藏按鈕（見 style.css）。若在桌機進入專注模式後視窗縮到手機寬度
      // （例如平板轉直），就自動離開，免得沒有 Esc 可按而卡住。
      const focusModeNarrowMq = window.matchMedia('(max-width: 768px)');
      const exitFocusModeIfNarrow = () => {
        if (focusModeNarrowMq.matches) exitFocusMode();
      };
      focusModeNarrowMq.addEventListener('change', exitFocusModeIfNarrow);
      const enterFocusMode = () => {
        if (focusModeNarrowMq.matches) return;
        closeUserMenu();
        document.body.classList.add('focus-mode');
        focusModeBtn.blur();
      };
      focusModeBtn.addEventListener('click', (e) => { e.preventDefault(); enterFocusMode(); });
      // Alt Z：進入／離開專注模式（輸入框裡不攔）
      document.addEventListener('keydown', (e) => {
        if (!e.altKey || e.ctrlKey || e.metaKey || e.shiftKey || e.code !== 'KeyZ') return;
        if (focusModeNarrowMq.matches || isTtsTypingTarget(e.target)) return;
        e.preventDefault();
        if (document.body.classList.contains('focus-mode')) exitFocusMode();
        else enterFocusMode();
      });
      // 右上角的 pill 是真正的 <button>：滑鼠點、觸控點、Enter／空白鍵都能離開
      const focusModeExit = $('focusModeExit');
      if (focusModeExit) {
        focusModeExit.addEventListener('click', () => {
          exitFocusMode({ restoreFocus: true });
        });
      }
      document.addEventListener('keydown', (e) => {
        if (e.key !== 'Escape' || e.defaultPrevented) return;
        if (!document.body.classList.contains('focus-mode')) return;
        exitFocusMode({ restoreFocus: true });
        e.preventDefault();
      });
    }

    // ── Dictionary Lookup Panel ──
    const dictToggleBtn = $('dictToggleBtn');
    if (dictToggleBtn) {
      dictToggleBtn.addEventListener('click', () => toggleDictSidebar());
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
        if (e.key === 'ArrowDown' && !e.isComposing) {
          const first = dictKeyNavItems()[0];
          if (first) { e.preventDefault(); first.focus(); first.scrollIntoView({ block: 'nearest' }); }
          return;
        }
        if (e.key !== 'Enter' || e.isComposing) return;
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
            const title = titleEl ? titleEl.textContent : '';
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

    // ── Keyboard shortcuts ──
    document.addEventListener('keydown', (e) => {
      // ⌘K／Ctrl+K：後台開著時打開後台搜尋
      if ((e.metaKey || e.ctrlKey) && !e.altKey && (e.key === 'k' || e.key === 'K')) {
        const ov = $('adminSettingsOverlay');
        if (ov && ov.style.display === 'flex') {
          e.preventDefault();
          if (isAdminSearchOpen()) closeAdminSearch(); else openAdminSearch();
          return;
        }
      }
      // ESC key → Exit open modals / settings overlays / search bar
      if (e.key === 'Escape') {
        if (isAdminSearchOpen()) {
          closeAdminSearch();
          return;
        }
        if (isUserMenuOpen()) {
          closeUserMenu(true);
          return;
        }
        if (isLibraryOpen()) {
          closeLibrary();
          return;
        }
        const adminOverlay = $('adminSettingsOverlay');
        if (adminOverlay && adminOverlay.style.display !== 'none' && adminOverlay.style.display !== '') {
          closeAdminModal();
          return;
        }
        const userOverlay = $('userSettingsOverlay');
        if (userOverlay && userOverlay.style.display !== 'none' && userOverlay.style.display !== '') {
          closeUserSettingsModal();
          return;
        }
        const setupOverlay = $('adminSetupOverlay');
        if (setupOverlay && setupOverlay.style.display !== 'none' && setupOverlay.style.display !== '') {
          setupOverlay.style.display = 'none';
          return;
        }
        const pageSearch = $('pageSearchBar');
        if (pageSearch && pageSearch.classList.contains('visible')) {
          closePageSearch();
          return;
        }
        if (state.dictSidebarOpen) {
          toggleDictSidebar(false);
          return;
        }
        if ((isMobileBrowser() || window.innerWidth <= 768) && !$('sidebar')?.classList.contains('collapsed')) {
          closeMobileSidebars();
          return;
        }
      }

      // Ctrl/Cmd + F → page search
      if ((e.ctrlKey || e.metaKey) && e.key === 'f') {
        if (state.currentFile) {
          e.preventDefault();
          openPageSearch();
        }
      }
      // Ctrl/Cmd + +/= → increase font
      if ((e.ctrlKey || e.metaKey) && (e.key === '+' || e.key === '=')) {
        e.preventDefault();
        applyFontSize(state.fontSize + 1);
      }
      // Ctrl/Cmd + - → decrease font
      if ((e.ctrlKey || e.metaKey) && e.key === '-') {
        e.preventDefault();
        applyFontSize(state.fontSize - 1);
      }

      // Ctrl/Cmd + S → Quick save in Admin Settings Modal
      if ((e.ctrlKey || e.metaKey) && (e.key === 's' || e.key === 'S')) {
        const adminOverlay = $('adminSettingsOverlay');
        if (adminOverlay && adminOverlay.style.display !== 'none' && adminOverlay.style.display !== '') {
          e.preventDefault();
          saveAdminCurrentPage();
        }
      }
    });

    // Modal backdrop click exit listener
    ['userSettingsOverlay', 'adminSettingsOverlay', 'adminSetupOverlay'].forEach(id => {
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
    });

    // ── Back to top ──
    const backToTop = $('backToTop');
    const contentEl = $('content');
    let scrollRafPending = false;
    contentEl.addEventListener('scroll', () => {
      if (state.currentFile) {
        saveReadProgress(state.currentFile);
      }
      if (scrollRafPending) return;
      scrollRafPending = true;
      requestAnimationFrame(() => {
        backToTop.classList.toggle('visible', contentEl.scrollTop > 400);
        scrollRafPending = false;
      });
    });
    backToTop.addEventListener('click', () => {
      contentEl.scrollTo({ top: 0, behavior: smoothBehavior() });
    });
    setupReaderFooter(contentEl, backToTop);

    // ── 浮動膠囊（前一科／後一科、前一條／後一條）對齊閱讀區正中 ──
    syncFloatingNavCenter(contentEl);

    // ── Sidebar resize ──
    setupResizeHandle();
    setupDictResizeHandle();
    setupSelectionPopup();
    setupA11yBridges();
    setupA11yTrees();
    setupA11yTabs();
    setupTts();
    setupHighlights();

    // ── 右上角整合選單 ──
    setupUserMenu();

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
    const settingThemeSel = $('settingThemeSelect');
    if (settingThemeSel) {
      settingThemeSel.addEventListener('change', (e) => chooseTheme(e.target.value));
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
      const announcementMessage = ($('settingsAnnouncementMessage') || {}).value;
      const announcementCollapsedCount = parseInt(($('settingsAnnouncementCollapsed') || {}).value, 10);
      const maxProximityDistance = parseInt(($('settingsMaxProximityDistance') || {}).value) || 150;
      const defaultSearchMode = ($('settingsDefaultSearchMode') || {}).value || 'loose';
      const timezone = ($('settingsTimezone') || {}).value || 'auto';
      const verseEl = $('settingsReaderFooterVerse');
      const readerFooterVerse = verseEl ? verseEl.value : undefined;
      storage.set(STORAGE_KEYS.ADMIN_TZ, timezone);
      const errorEl = $('settingsErrorMsg');
      const successEl = $('settingsSuccessMsg');

      try {
        const res = await fetch('/api/admin/settings', {
          method: 'POST',
          headers: { 
            'Content-Type': 'application/json'
          },
          body: JSON.stringify({
            settings: {
              siteName, siteUrl, mdRoot, defaultFontSize, defaultTheme, createIfNotExists,
              enableVersion, version, enableDownload, downloadUrl, dictionaryEnabled, dictionaryPath, maxProximityDistance, defaultSearchMode, timezone,
              enableAnnouncement, announcementMessage, readerFooterVerse,
              announcementCollapsedCount: Number.isFinite(announcementCollapsedCount) ? announcementCollapsedCount : undefined
            }
          })
        });
        const data = await res.json();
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
          renderAdminAnnounceArticles(); // 公告存好後「目前的公告」的已連結狀態跟著更新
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
          if (data.settings.announcementMessage !== undefined) {
            appConfig.announcementMessage = data.settings.announcementMessage;
          }
          if (data.settings.announcementUpdatedAt !== undefined) {
            appConfig.announcementUpdatedAt = data.settings.announcementUpdatedAt;
          }
          if (!appConfig.announcement) appConfig.announcement = {};
          appConfig.announcement.enabled = !!data.settings.enableAnnouncement;
          appConfig.announcement.message = data.settings.announcementMessage || '';
          appConfig.announcement.updatedAt = data.settings.announcementUpdatedAt || 0;
          if (data.settings.readerFooterVerse !== undefined) { appConfig.readerFooterVerse = data.settings.readerFooterVerse; refreshReaderFooter(); }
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
    'admin-announce.js'
  ];
  let adminScriptsPromise = null;
  /** 載入全部後台檔案（只載一次）；回傳的 Promise 在全部載完後完成。 */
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
    adminScriptsPromise = Promise.all(ADMIN_SCRIPTS.map(one)).catch((err) => {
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

          const res = await fetch('/api/admin/settings', {
            method: 'POST',
            headers: {
              'Content-Type': 'application/json'
            },
            body: JSON.stringify({ settings: settingsToRestore })
          });
          const data = await res.json();
          if (!res.ok) throw new Error(data.error || '還原設定失敗');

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
      const announceMsgEl = $('settingsAnnouncementMessage');
      if (announceMsgEl) announceMsgEl.value = data.settings.announcementMessage || '';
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
    errors: 'adminPaneErrors'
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
        fetchAdminLogs();
        showToast('🔄 系統日誌與狀態已更新', 'info');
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
    if (!_adminAnnounce) _adminAnnounce = window.MdwAdminAnnounce.create({ a11yAnnounce, escHtml, getLastAdminSettings, openAnnouncementArticle, showToast, smoothBehavior });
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
  // §21.7 使用者帳號（登入、註冊、我的帳號、後台「使用者」與「帳號系統」分頁）
  //
  // Session 放在 HttpOnly cookie，前端不保存任何 token；state.account.user
  // 只是畫面用的快照（/api/me）。單機模式沒有帳號，整段功能隱藏。
  // ═══════════════════════════════════════════════════════════
  const PROVIDER_LABELS = { google: 'Google', facebook: 'Facebook', apple: 'Apple' };
  const ACCOUNT_URL_PARAMS = ['auth', 'token', 'status', 'mode', 'code'];
  const authUi = { view: 'login', openedAt: 0, resetToken: '', turnstileWidget: null, turnstileToken: '', needTurnstile: false, pendingReauth: null, afterLogin: '' };

  /** JSON 請求；回傳 { ok, status, data }，不丟出例外（網路錯誤時 status 為 0）。 */
  async function accountApi(url, { method = 'GET', body } = {}) {
    const opts = { method, headers: {}, credentials: 'same-origin' };
    if (body !== undefined) {
      opts.headers['Content-Type'] = 'application/json';
      opts.body = JSON.stringify(body);
    }
    for (let n = 0; ; n++) {
      try {
        const res = await fetch(url, opts);
        let data = {};
        try { data = await res.json(); } catch (_) {}
        // 全站 API 限速（每秒 30 次）擋下的讀取：等一秒再讀。打開後台時各頁同時預載，
        // 以前這些請求被擋掉後燈號就缺了（寄信、登入方式、條款等顯示成灰燈）。
        // 只重試 GET，登入等動作自己的限速（另有錯誤碼）不在此列。
        if (res.status === 429 && method === 'GET' && n < 2 && data && data.error === 'Too Many Requests') {
          await new Promise(r => setTimeout(r, 1100 + n * 400));
          continue;
        }
        return { ok: res.ok, status: res.status, data };
      } catch (_) {
        return { ok: false, status: 0, data: { error: '網路連線失敗，請稍後再試' } };
      }
    }
  }

  /** 需要「10 分鐘內重新驗證」的操作：遇到 REAUTH_REQUIRED 就先請使用者驗證，再重試一次。 */
  async function withReauth(run) {
    const first = await run();
    if (first.status !== 403 || !first.data || first.data.code !== 'REAUTH_REQUIRED') return first;
    const passed = await openReauthOverlay();
    if (!passed) return { ok: false, status: 403, data: { error: '已取消', code: 'REAUTH_CANCELLED' } };
    return run();
  }

  function fmtDateTime(ms) {
    if (!ms) return '—';
    const d = new Date(ms);
    const pad = (n) => String(n).padStart(2, '0');
    return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}`;
  }

  function describeUserAgent(ua) {
    const s = String(ua || '');
    const browser = /Edg\//.test(s) ? 'Edge' : /Chrome\//.test(s) ? 'Chrome' : /Firefox\//.test(s) ? 'Firefox' : /Safari\//.test(s) ? 'Safari' : '瀏覽器';
    const os = /iPhone|iPad/.test(s) ? 'iOS' : /Android/.test(s) ? 'Android' : /Mac OS X/.test(s) ? 'macOS' : /Windows/.test(s) ? 'Windows' : /Linux/.test(s) ? 'Linux' : '';
    return os ? `${browser} · ${os}` : browser;
  }

  function showBox(el, text) {
    if (!el) return;
    el.textContent = text || '';
    el.style.display = text ? 'block' : 'none';
  }

  // ── 右上角整合選單：帳號狀態、繁簡、主題、偏好設定、我的帳號、後台、登出 ──
  function accountsEnabled() {
    return !state.isSingleUser && !!(state.account.config && state.account.config.accountsEnabled);
  }

  /** 依登入狀態與部署模式更新按鈕外觀與選單項目；任何時候呼叫都安全。 */
  function updateUserMenu() {
    const btn = $('userMenuBtn');
    if (!btn) return;
    const user = state.account.user;
    const accounts = accountsEnabled();
    const name = user ? String(user.displayName || user.email || user.username || '?') : '';
    const initial = name ? Array.from(name)[0].toUpperCase() : '';

    btn.classList.toggle('signed-in', !!user);
    btn.classList.toggle('no-accounts', !accounts && !user);
    const label = user ? `選單（${name}）：帳號、繁簡、主題與設定` : '選單：帳號、繁簡、主題與設定';
    btn.title = label;
    btn.setAttribute('aria-label', label);
    if ($('userMenuInitial')) $('userMenuInitial').textContent = initial;

    const accountBox = $('userMenuAccount');
    if (accountBox) accountBox.hidden = !accounts && !user;
    const avatar = $('userMenuAvatar');
    if (avatar) {
      avatar.textContent = initial || '👤';
      avatar.classList.toggle('signed-out', !user);
    }
    if ($('userMenuName')) $('userMenuName').textContent = user ? name : '尚未登入';
    if ($('userMenuRole')) $('userMenuRole').hidden = !(user && user.role === 'admin');
    const sub = $('userMenuSub');
    if (sub) {
      const detail = user ? (user.email && user.email !== name ? user.email : (user.username && user.username !== name ? user.username : '')) : '登入後可同步書籤與閱讀進度';
      sub.textContent = detail;
      sub.hidden = !detail;
    }
    if ($('userMenuAuthRow')) $('userMenuAuthRow').hidden = !!user;
    const cfg = state.account.config || {};
    if ($('userMenuRegisterBtn')) $('userMenuRegisterBtn').hidden = cfg.registrationMode === 'closed';

    if ($('userMenuAccountBtn')) $('userMenuAccountBtn').hidden = !user;
    const showAdmin = state.isSingleUser || state.isAdmin;
    if ($('userMenuAdminBtn')) $('userMenuAdminBtn').hidden = !showAdmin;
    if ($('userMenuAdminLabel')) $('userMenuAdminLabel').textContent = state.isSingleUser ? '系統設定' : '後台系統設定';
    if ($('userMenuLogoutBtn')) $('userMenuLogoutBtn').hidden = !user;
    if ($('userMenuLogoutSep')) $('userMenuLogoutSep').hidden = !user;
    if ($('userMenuFontSize') && state.fontSize) $('userMenuFontSize').textContent = state.fontSize;
    updateLibraryCount();
  }

  function updateUserMenuScript() {
    $$('#userMenuScriptGroup .user-menu-seg-btn').forEach(b => {
      const on = b.getAttribute('data-value') === state.displayScript;
      b.classList.toggle('active', on);
      b.setAttribute('aria-pressed', on ? 'true' : 'false');
    });
  }

  function updateUserMenuTheme(theme) {
    $$('#userMenuThemeGroup .user-menu-theme').forEach(b => {
      const on = b.getAttribute('data-value') === theme;
      b.classList.toggle('active', on);
      b.setAttribute('aria-pressed', on ? 'true' : 'false');
    });
  }

  function isUserMenuOpen() {
    const panel = $('userMenuPanel');
    return !!panel && !panel.hidden && !isLeaving(panel);
  }

  function userMenuItems() {
    return Array.from($$('#userMenuPanel button')).filter(b => !b.hidden && b.offsetParent !== null);
  }

  function openUserMenu() {
    const panel = $('userMenuPanel');
    if (!panel) return;
    dismissDisplayScriptNotice();
    updateUserMenu();
    updateUserMenuScript();
    updateUserMenuTheme(state.currentTheme || document.documentElement.getAttribute('data-theme'));
    cancelLeave(panel);
    panel.hidden = false;
    $('userMenuBtn').setAttribute('aria-expanded', 'true');
    const items = userMenuItems();
    const first = items.find(b => b.classList.contains('active')) || items[0];
    if (first) first.focus({ preventScroll: true });
  }

  function closeUserMenu(returnFocus = false) {
    const panel = $('userMenuPanel');
    if (!panel || panel.hidden || isLeaving(panel)) return;
    animateOut(panel, () => { panel.hidden = true; });
    $('userMenuBtn').setAttribute('aria-expanded', 'false');
    if (returnFocus) $('userMenuBtn').focus({ preventScroll: true });
  }

  /** 點選單項目：先關選單再做事，避免選單蓋在開出來的視窗上。 */
  function userMenuAction(fn) {
    return (e) => {
      e.preventDefault();
      closeUserMenu();
      fn();
    };
  }

  function setupUserMenu() {
    const btn = $('userMenuBtn');
    const panel = $('userMenuPanel');
    if (!btn || !panel) return;

    btn.addEventListener('click', (e) => {
      e.stopPropagation();
      if (isUserMenuOpen()) closeUserMenu();
      else openUserMenu();
    });
    document.addEventListener('click', (e) => {
      if (isUserMenuOpen() && !e.target.closest('#userMenu')) closeUserMenu();
    });
    panel.addEventListener('keydown', (e) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        e.stopPropagation();
        closeUserMenu(true);
        return;
      }
      if (e.key === 'ArrowDown' || e.key === 'ArrowUp' || e.key === 'Home' || e.key === 'End') {
        const items = userMenuItems();
        if (!items.length) return;
        e.preventDefault();
        const i = items.indexOf(document.activeElement);
        let next;
        if (e.key === 'Home') next = 0;
        else if (e.key === 'End') next = items.length - 1;
        else if (e.key === 'ArrowDown') next = i < 0 ? 0 : (i + 1) % items.length;
        else next = i <= 0 ? items.length - 1 : i - 1;
        items[next].focus();
      }
    });
    panel.addEventListener('focusout', (e) => {
      if (e.relatedTarget && !e.relatedTarget.closest('#userMenu')) closeUserMenu();
    });

    // 繁簡與主題：在選單內直接切換，選單保持開著，看得到切換結果
    $$('#userMenuScriptGroup .user-menu-seg-btn').forEach(b => {
      b.addEventListener('click', () => {
        const v = normalizeDisplayScript(b.getAttribute('data-value'));
        if (v && v !== state.displayScript) {
          dismissDisplayScriptNotice();
          applyDisplayScript(v, true, { announce: true });
        }
      });
    });
    $$('#userMenuThemeGroup .user-menu-theme').forEach(b => {
      b.addEventListener('click', () => {
        const theme = b.getAttribute('data-value');
        if (theme && theme !== state.currentTheme) chooseTheme(theme);
      });
    });

    // 字級：選單保持開著，看得到字變大變小
    $('userMenuFontDec').addEventListener('click', () => applyFontSize(state.fontSize - 1));
    $('userMenuFontInc').addEventListener('click', () => applyFontSize(state.fontSize + 1));
    $('userMenuLibraryBtn').addEventListener('click', userMenuAction(() => openLibrary()));
    setupLibrary();
    setupOfflinePassages();

    $('userMenuLoginBtn').addEventListener('click', userMenuAction(() => openAccountAuth('login')));
    $('userMenuRegisterBtn').addEventListener('click', userMenuAction(() => openAccountAuth('register')));
    $('userMenuSettingsBtn').addEventListener('click', userMenuAction(() => openUserSettingsOverlay()));
    $('userMenuAccountBtn').addEventListener('click', userMenuAction(() => openAccountSettings()));
    $('userMenuAdminBtn').addEventListener('click', userMenuAction(() => openSettingsOverlay()));
    $('userMenuLogoutBtn').addEventListener('click', userMenuAction(() => accountLogout()));

    updateUserMenu();
    updateUserMenuScript();
    updateUserMenuTheme(state.currentTheme || document.documentElement.getAttribute('data-theme'));
  }

  // ── 書籤與歷程：右側抽屜 ──
  // 書籤依資料夾分組（可收合），可篩選、依加入順序或名稱排序；歷程依日期分組，
  // 顯示上次讀到的位置。分頁、排序、收合狀態只是個人便利，存在 localStorage。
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
  let libraryCloseTimer = null;

  function saveLibraryPrefs() {
    storage.setJson(STORAGE_KEYS.LIBRARY_PREFS, { tab: libraryUi.tab, sort: libraryUi.sort, collapsed: libraryUi.collapsed, hlOpen: libraryUi.hlOpen });
  }

  function isLibraryDrawerOpen() {
    const d = $('libraryDrawer');
    return !!d && d.classList.contains('open');
  }

  /** 書籤或歷程正顯示在畫面上（抽屜，或寬螢幕側欄的書籤／歷程分頁）。 */
  function isLibraryOpen() {
    return (isLibraryDrawerOpen() && !(notesBodyInDrawer && libraryUi.tab === 'notes')) || (libraryBodyInPanel && notesPanel.open && notesPanel.tab !== 'notes');
  }

  function updateLibraryCount() {
    const el = $('userMenuLibraryCount');
    if (!el) return;
    const n = (state.bookmarks || []).length;
    el.textContent = n ? `${n} 書籤` : '';
  }

  /** 書籤所在資料夾：辭典條目歸到「辭典」，主樹檔案取上層路徑。 */
  function libraryFolderOf(filePath) {
    if (!filePath) return '';
    if (filePath.startsWith('dict:')) return '辭典';
    const parts = filePath.split('/');
    parts.pop();
    return parts.length ? parts.join(' / ') : '根目錄';
  }

  function libraryTitleOf(item) {
    if (item.fileName) return item.fileName;
    const clean = (item.filePath || '').replace(/^dict:/, '');
    return clean.split('/').pop().replace(/\.md$/i, '');
  }

  function libraryDayGroup(ts) {
    if (typeof ts !== 'number') return 2;
    const d = new Date(ts);
    const today = new Date();
    today.setHours(0, 0, 0, 0);
    const start = today.getTime();
    if (d.getTime() >= start) return 0;
    if (d.getTime() >= start - 86400000) return 1;
    return 2;
  }

  function libraryMatches(item, q) {
    if (!q) return true;
    const hay = `${libraryTitleOf(item)} ${item.filePath || ''} ${item.where || ''}`.toLowerCase();
    return hay.includes(q);
  }

  /**
   * 正規化閱讀進度百分比：夾在 0–100 並四捨五入。
   *
   * 進度會經由 library-sync 跨裝置同步，伺服器端只做粗粒度驗證，回來的值仍可能
   * 越界（例如 130）或帶小數（37.4）。直接塞進 style 的 width 會讓進度條畫出容器
   * 之外，百分比文字也會變成「37.4%」。這裡一次收斂成整數。
   *
   * @param {{pct?: number}|null} item 書籤或歷程條目
   * @returns {number|null} 0–100 的整數；該條目沒有進度時回 null
   */
  function libraryProgressPct(item) {
    if (!item || typeof item.pct !== 'number' || !Number.isFinite(item.pct)) return null;
    return Math.max(0, Math.min(100, Math.round(item.pct)));
  }

  /**
   * 進度條標記。書籤與歷程共用同一份，兩邊視覺才不會各說各話。
   * @param {number|null} pct 已正規化的百分比
   * @returns {string} HTML 片段；沒有進度時回空字串
   */
  function libraryProgressBarHtml(pct) {
    if (typeof pct !== 'number') return '';
    return `<span class="library-bar" aria-hidden="true"><i style="width:${pct}%"></i></span>`;
  }

  function renderLibrary() {
    const listEl = $('libraryList');
    if (!listEl) return;
    renderSyncStatus();
    const bookmarks = state.bookmarks || [];
    const recent = state.recentFiles || [];
    // 本篇筆記分頁只在手機抽屜裡有（寬螢幕由側欄自己的分頁管）
    const isNotes = notesBodyInDrawer && libraryUi.tab === 'notes';
    const isOffline = libraryUi.tab === 'offline';
    const isBm = !isNotes && !isOffline && libraryUi.tab !== 'recent';
    $('libraryCountBookmarks').textContent = bookmarks.length;
    $('libraryCountRecent').textContent = recent.length;
    if ($('spCountBookmarks')) $('spCountBookmarks').textContent = bookmarks.length || '';
    if ($('spCountRecent')) $('spCountRecent').textContent = recent.length || '';
    for (const [id, on] of [['libraryTabNotes', isNotes], ['libraryTabBookmarks', isBm], ['libraryTabRecent', !isNotes && !isBm && !isOffline], ['libraryTabOffline', isOffline]]) {
      const t = $(id);
      if (!t) continue;
      t.setAttribute('aria-selected', on ? 'true' : 'false');
      t.tabIndex = on ? 0 : -1;
    }
    const drawerEl = $('libraryDrawer');
    if (drawerEl) { drawerEl.classList.toggle('is-notes', isNotes); drawerEl.classList.toggle('is-offline', isOffline); }
    const notesPane = $('libraryNotesPane');
    if (notesPane) notesPane.hidden = !isNotes;
    const offPane = $('libraryOfflinePane');
    if (offPane) offPane.hidden = !isOffline || libraryBodyInPanel;
    if (isOffline) {
      // 寬螢幕：側欄有自己的離線分頁，抽屜這份不畫
      if (!libraryBodyInPanel) renderOfflinePane(offPane);
      else if (notesPanel.open && notesPanel.tab === 'offline') renderOfflinePanes();
      return;
    }
    if (isNotes) {
      notesPanel.key = '';
      renderNotesPanel(true);
      return;
    }
    listEl.setAttribute('aria-labelledby', isBm ? 'libraryTabBookmarks' : 'libraryTabRecent');

    const sortBtn = $('librarySortBtn');
    sortBtn.hidden = !isBm;
    sortBtn.textContent = libraryUi.sort === 'name' ? '名稱 A→Z' : '最新優先';

    // 繼續閱讀：上次讀到的檔案與位置
    const resume = $('libraryResumeBtn');
    const last = storage.getJson(STORAGE_KEYS.LAST_READ_PROGRESS, null);
    const showResume = !isBm && !!(last && last.filePath);
    resume.hidden = !showResume;
    if (showResume) {
      const r = recent.find(i => i.filePath === last.filePath);
      $('libraryResumeTitle').textContent = r ? libraryTitleOf(r) : libraryTitleOf({ filePath: last.filePath });
      $('libraryResumePct').textContent = r && typeof r.pct === 'number' ? `上次讀到 ${r.pct}%` : '';
    }

    const q = libraryUi.q.trim().toLowerCase();
    let html = '';
    if (isBm) {
      const items = bookmarks.map((b, i) => ({ b, i }))
        .filter(x => libraryMatches(x.b, q) || (q && highlightsOf(x.b.filePath).some(h => highlightMatches(h, q))));
      if (libraryUi.sort === 'name') {
        items.sort((x, y) => libraryTitleOf(x.b).localeCompare(libraryTitleOf(y.b), 'zh-Hant'));
      }
      if (!items.length) {
        html = bookmarks.length
          ? `<div class="library-empty">沒有符合「${escHtml(libraryUi.q.trim())}」的書籤</div>`
          : `<div class="library-empty">還沒有書籤。開啟經文後，點標題旁的 🔖 加書籤。</div>`;
      } else {
        const groups = new Map();
        for (const x of items) {
          const f = libraryFolderOf(x.b.filePath);
          if (!groups.has(f)) groups.set(f, []);
          groups.get(f).push(x.b);
        }
        for (const [folder, list] of groups) {
          const open = !!q || !libraryUi.collapsed[folder];
          html += `<button type="button" class="library-group" data-folder="${escHtml(folder)}" aria-expanded="${open}">`
            + `<span class="library-chevron" aria-hidden="true">${open ? '▾' : '▸'}</span><span class="library-group-name">${escHtml(folder)}</span>`
            + `<span class="library-group-count">${list.length}</span></button>`;
          if (!open) continue;
          for (const b of list) {
            const current = b.filePath === state.currentFile ? ' current' : '';
            // 書籤自己記閱讀進度（隨帳號同步）；舊書籤還沒有時，借用歷程裡的進度
            const prog = typeof b.pct === 'number' ? b : recent.find(r => r.filePath === b.filePath);
            const progLine = prog && prog.line ? Number(prog.line) || 0 : 0;
            // 與「歷程」一致的進度呈現：細進度條 + 右側百分比。
            // 進度沿用同一組 .library-bar / .library-pct 樣式，兩邊視覺才不會各說各話。
            const pct = libraryProgressPct(prog);
            // 檔案已不在文庫：不能開啟，但書籤與其下的劃線都保留
            const missing = isLibraryFileMissing(b.filePath);
            const openAttr = missing ? `data-missing-file="${escHtml(b.filePath)}"` : `data-file="${escHtml(b.filePath)}"${progLine ? ` data-line="${progLine}"` : ''}`;
            html += `<div class="library-item${current}${missing ? ' missing' : ''}">`
              + `<button type="button" class="library-open" ${openAttr} title="${escHtml(b.filePath || '')}">`
              + `<span class="library-item-title">${escHtml(libraryTitleOf(b))}</span>`
              + (missing
                ? '<span class="library-item-sub library-missing">此文件已不在文庫</span>'
                : (b.where || b.time ? `<span class="library-item-sub">${b.where ? `讀到 ${escHtml(b.where)}` : ''}${b.where && b.time ? ' · ' : ''}${b.time ? `加入於 ${escHtml(b.time)}` : ''}</span>` : ''))
              + (missing ? '' : libraryProgressBarHtml(pct))
              + `</button>`
              + (pct !== null && !missing ? `<span class="library-pct" title="上次讀到的位置">${pct}%</span>` : '')
              + `<button type="button" class="library-del" data-del-bookmark="${escHtml(b.filePath)}" title="移除書籤" aria-label="移除書籤：${escHtml(libraryTitleOf(b))}">✕</button>`
              + `</div>`
              + libraryHighlightsHtml(b.filePath, q);
          }
        }
      }
    } else {
      const items = recent.filter(r => libraryMatches(r, q));
      if (!items.length) {
        html = recent.length
          ? `<div class="library-empty">沒有符合「${escHtml(libraryUi.q.trim())}」的紀錄</div>`
          : `<div class="library-empty">還沒有閱讀紀錄。開啟過的經文會出現在這裡（最多 20 筆）。</div>`;
      } else {
        const labels = ['今天', '昨天', '更早'];
        [0, 1, 2].forEach(g => {
          const list = items.filter(r => libraryDayGroup(r.ts) === g);
          if (!list.length) return;
          html += `<div class="library-group static"><span class="library-group-name">${labels[g]}</span><span class="library-group-count">${list.length}</span></div>`;
          for (const r of list) {
            // 百分比一律夾在 0–100：跨裝置同步回來的值可能越界，會把進度條畫出容器外。
            const pct = libraryProgressPct(r);
            const current = r.filePath === state.currentFile ? ' current' : '';
            html += `<div class="library-item${current}">`
              + `<button type="button" class="library-open" data-file="${escHtml(r.filePath)}"${r.line ? ` data-line="${Number(r.line) || ''}"` : ''} title="${escHtml(r.filePath || '')}">`
              + `<span class="library-item-title">${escHtml(libraryTitleOf(r))}</span>`
              + `<span class="library-item-sub">${escHtml(libraryFolderOf(r.filePath))}${r.where ? ` · 讀到 ${escHtml(r.where)}` : ''}${r.time ? ` · ${escHtml(r.time)}` : ''}</span>`
              + libraryProgressBarHtml(pct)
              + `</button>`
              + (pct !== null ? `<span class="library-pct" title="上次讀到的位置">${pct}%</span>` : '')
              + `<button type="button" class="library-del" data-del-recent="${escHtml(r.filePath)}" title="移除紀錄" aria-label="移除紀錄：${escHtml(libraryTitleOf(r))}">✕</button>`
              + `</div>`;
          }
        });
      }
    }
    listEl.innerHTML = html;

    const clearBtn = $('libraryClearBtn');
    clearBtn.hidden = isBm ? !bookmarks.length : !recent.length;
    clearBtn.textContent = isBm ? '清除全部書籤' : '清除全部歷程';
  }

  function openLibrary(tab) {
    // 寬螢幕：書籤與歷程在右側欄
    if (libraryBodyInPanel && notesPanelAllowed()) {
      openSidePanel(tab || libraryUi.tab || 'bookmarks');
      if (notesPanel.tab === 'offline') setTimeout(() => { const t = $('spTabOffline'); if (t) t.focus({ preventScroll: true }); }, 30);
      else if (!isMobileBrowser()) setTimeout(() => { const f = $('libraryFilter'); if (f) f.focus({ preventScroll: true }); }, 30);
      return;
    }
    const drawer = $('libraryDrawer');
    const scrim = $('libraryScrim');
    if (!drawer) return;
    if (tab) libraryUi.tab = tab;
    // 記住的是本篇筆記，但沒開經文（首頁）：這次先看書籤，不改掉記住的分頁
    else if (libraryUi.tab === 'notes' && (!notesBodyInDrawer || !state.currentFile)) libraryUi.tab = 'bookmarks';
    if (libraryCloseTimer) { clearTimeout(libraryCloseTimer); libraryCloseTimer = null; }
    drawer.hidden = false;
    scrim.hidden = false;
    renderLibrary();
    requestAnimationFrame(() => {
      drawer.classList.add('open');
      scrim.classList.add('open');
      // 本篇筆記：讀到的那一處亮起並捲進畫面
      if (libraryUi.tab === 'notes') { notesPanel.here = null; syncNotesPanelHere(); }
    });
    // 觸控裝置不自動聚焦篩選框，免得一打開就跳出鍵盤
    const tabId = { notes: 'libraryTabNotes', bookmarks: 'libraryTabBookmarks', recent: 'libraryTabRecent', offline: 'libraryTabOffline' }[libraryUi.tab] || 'libraryTabBookmarks';
    const target = isMobileBrowser() || libraryUi.tab === 'notes' || libraryUi.tab === 'offline' ? $(tabId) : $('libraryFilter');
    setTimeout(() => target && target.focus({ preventScroll: true }), 30);
  }

  function closeLibrary(returnFocus = true) {
    const drawer = $('libraryDrawer');
    const scrim = $('libraryScrim');
    if (!drawer || drawer.hidden) return;
    drawer.classList.remove('open');
    scrim.classList.remove('open');
    libraryCloseTimer = setTimeout(() => {
      drawer.hidden = true;
      scrim.hidden = true;
      libraryCloseTimer = null;
    }, 220);
    if (returnFocus && $('userMenuBtn')) $('userMenuBtn').focus({ preventScroll: true });
  }

  function setLibraryTab(tab) {
    if (libraryUi.tab === tab) return;
    libraryUi.tab = tab;
    saveLibraryPrefs();
    renderLibrary();
  }

  function setupLibrary() {
    const drawer = $('libraryDrawer');
    if (!drawer) return;
    $('libraryCloseBtn').addEventListener('click', () => closeLibrary());
    $('libraryScrim').addEventListener('click', () => closeLibrary());
    $$('.library-tab', drawer).forEach(t => {
      t.addEventListener('click', () => setLibraryTab(t.getAttribute('data-tab')));
      t.addEventListener('keydown', (e) => {
        if (e.key !== 'ArrowLeft' && e.key !== 'ArrowRight' && e.key !== 'Home' && e.key !== 'End') return;
        e.preventDefault();
        const tabs = Array.from(drawer.querySelectorAll('.library-tab')).filter(el => !el.hidden);
        const i = Math.max(0, tabs.findIndex(el => el.getAttribute('aria-selected') === 'true'));
        const j = e.key === 'Home' ? 0 : e.key === 'End' ? tabs.length - 1
          : (i + (e.key === 'ArrowRight' ? 1 : tabs.length - 1)) % tabs.length;
        setLibraryTab(tabs[j].getAttribute('data-tab'));
        tabs[j].focus();
      });
    });
    $('libraryFilter').addEventListener('input', (e) => {
      libraryUi.q = e.target.value;
      renderLibrary();
    });
    $('librarySortBtn').addEventListener('click', () => {
      libraryUi.sort = libraryUi.sort === 'name' ? 'new' : 'name';
      saveLibraryPrefs();
      renderLibrary();
    });
    $('libraryResumeBtn').addEventListener('click', () => {
      closeLibrary(false);
      if (!restoreReadProgress(true)) showToast('沒有可以繼續的閱讀紀錄', 'info');
    });
    $('libraryClearBtn').addEventListener('click', () => {
      if (libraryUi.tab === 'bookmarks') {
        const nHl = (state.highlights || []).length;
        if (!confirm(nHl ? `確定要清除所有書籤？其下的 ${nHl} 處劃線也會一併刪除。` : '確定要清除所有書籤？')) return;
        removeHighlightsOfFiles((state.bookmarks || []).map(b => b.filePath).concat((state.highlights || []).map(h => h.filePath)));
        state.bookmarks = [];
        persistLibrary('b');
        renderBookmarksList();
        if (state.currentFile) updateBookmarkButtonUI(state.currentFile);
        showToast('🗑️ 已清除所有書籤', 'success');
      } else {
        if (!confirm('確定要清除所有閱讀歷程？')) return;
        state.recentFiles = [];
        persistLibrary('h');
        renderRecentFilesList();
        showToast('🗑️ 已成功清除所有閱讀紀錄', 'success');
      }
    });
    $('libraryList').addEventListener('click', (e) => {
      const delRecent = e.target.closest('[data-del-recent]');
      if (delRecent) {
        const file = delRecent.getAttribute('data-del-recent');
        const prevRecent = (state.recentFiles || []).slice();
        state.recentFiles = prevRecent.filter(i => i.filePath !== file);
        persistLibrary('h');
        renderRecentFilesList();
        showToast('已移除這筆閱讀紀錄', 'success', TOAST_ACTION_MIN_MS, { action: { label: '復原', onClick: () => {
          const item = prevRecent.find(i => i.filePath === file);
          if (!item || (state.recentFiles || []).some(i => i.filePath === file)) return;
          const at = prevRecent.indexOf(item);
          const next = (state.recentFiles || []).slice();
          next.splice(Math.min(at, next.length), 0, item);
          state.recentFiles = next;
          persistLibrary('h');
          renderRecentFilesList();
        } } });
        return;
      }
      if (handleHighlightLibraryClick(e)) return;
      const del = e.target.closest('[data-del-bookmark]');
      if (del) {
        const file = del.getAttribute('data-del-bookmark');
        if (!confirmRemoveBookmarkHighlights([file])) return;
        removeHighlightsOfFiles([file]);
        state.bookmarks = (state.bookmarks || []).filter(i => i.filePath !== file);
        persistLibrary('b');
        renderBookmarksList();
        if (state.currentFile === file) updateBookmarkButtonUI(file);
        showToast('🗑️ 已從書籤移除', 'success');
        return;
      }
      const group = e.target.closest('[data-folder]');
      if (group) {
        if (libraryUi.q.trim()) return;
        const f = group.getAttribute('data-folder');
        if (libraryUi.collapsed[f]) delete libraryUi.collapsed[f];
        else libraryUi.collapsed[f] = true;
        saveLibraryPrefs();
        renderLibrary();
        return;
      }
      const open = e.target.closest('[data-file]');
      if (open) {
        const file = open.getAttribute('data-file');
        const line = parseInt(open.getAttribute('data-line'), 10) || undefined;
        closeLibrary(false);
        openFile(file, line);
      }
    });
    // 抽屜開著時，Tab 鍵只在抽屜裡循環
    drawer.addEventListener('keydown', (e) => {
      if (e.key !== 'Tab') return;
      const f = Array.from(drawer.querySelectorAll('button, input')).filter(el => !el.hidden && el.offsetParent !== null && el.tabIndex !== -1);
      if (!f.length) return;
      const first = f[0];
      const last = f[f.length - 1];
      if (e.shiftKey && document.activeElement === first) { e.preventDefault(); last.focus(); }
      else if (!e.shiftKey && document.activeElement === last) { e.preventDefault(); first.focus(); }
    });
    updateLibraryCount();
  }

  // ── 啟動：讀設定、目前登入者、處理信件連結與第三方登入回來的網址 ──
  async function initAccounts() {
    // 先把網址上的 auth 參數拿下來並清掉，避免 token 留在瀏覽紀錄或被分享出去。
    const params = new URLSearchParams(window.location.search);
    const authAction = params.get('auth');
    const authParams = {};
    if (authAction) {
      for (const k of ACCOUNT_URL_PARAMS) {
        if (params.has(k)) authParams[k] = params.get(k);
        params.delete(k);
      }
      const qs = params.toString();
      history.replaceState(history.state, '', window.location.pathname + (qs ? `?${qs}` : '') + window.location.hash);
    }
    if (state.isSingleUser) return;

    const cfg = await accountApi('/api/auth/config');
    if (!cfg.ok || !cfg.data.accountsEnabled) {
      state.account.config = cfg.ok ? cfg.data : null;
      return;
    }
    state.account.config = cfg.data;
    updateUserMenu();
    updateLegalLinks();
    setupLibrarySync();
    setupAccountEvents();
    await refreshAccountMe();
    if (authAction) await handleAuthLink(authAction, authParams);
    else explainAdminHashDenied();
  }

  function updateLegalLinks() {
    const legal = (state.account.config && state.account.config.legal) || {};
    const any = !!(legal.privacy || legal.terms);
    const wrap = $('welcomeLegalLinks');
    if (wrap) wrap.hidden = !any;
    if ($('welcomePrivacyLink')) $('welcomePrivacyLink').hidden = !legal.privacy;
    if ($('welcomeTermsLink')) $('welcomeTermsLink').hidden = !legal.terms;
    if ($('accountLegalLinks')) $('accountLegalLinks').hidden = !any;
  }

  // ── 沒有權限、登入過期（10 種畫面狀態：7、8） ──
  //
  // 以前：訪客打開 /#admin/… 什麼都不發生；後台存檔時登入剛好過期，只在表單下方出現英文「Unauthorized」；
  // 書籤同步遇到過期就默默改成「只存本機」。現在：說清楚原因、給回去的路，而且不丟掉手上的東西
  // （後台表單原封不動留著，登入框疊在上面；書籤筆記本來就先存本機，重新登入後自動同步）。

  /** 網址帶 #admin 但不是管理員：訪客請他登入（登入後直接進後台），一般帳號說明沒有權限。 */
  function explainAdminHashDenied() {
    if (state.isSingleUser || state.isAdmin || adminPageFromHash() === null) return;
    history.replaceState(history.state, '', window.location.pathname + window.location.search);
    if (state.account.user) {
      showToast('後台只有管理員能進入，這個帳號沒有管理權限', 'warning', 5000);
    } else {
      openAccountAuth('login', { afterLogin: 'admin', desc: '後台只有管理員能進入。請用管理員帳號登入，登入後會直接打開後台；不是管理員可以按右上角 ✕ 回到經文。' });
    }
  }

  const sessionRt = { handling: false, lastAt: 0 };

  /** 管理端或帳號端回 401：問伺服器現在是誰，分出「登入過期」與「沒有權限」。 */
  async function onApiUnauthorized() {
    if (state.isSingleUser || sessionRt.handling) return;
    if (!state.account.user && !state.isAdmin) return; // 本來就沒登入：不是「過期」
    if (Date.now() - sessionRt.lastAt < 4000) return;
    sessionRt.handling = true;
    try {
      const r = await accountApi('/api/me');
      const user = r.ok ? r.data.user : undefined;
      if (user === undefined) return; // 連不上：交給各自的錯誤訊息
      sessionRt.lastAt = Date.now();
      const adminOpen = ($('adminSettingsOverlay') || {}).style && $('adminSettingsOverlay').style.display === 'flex';
      if (user) {
        // 還登入著，只是不是管理員（例如在別處被降級）
        setAccountUser(user);
        if (user.role !== 'admin') {
          state.isAdmin = false;
          showToast('這個帳號已經沒有管理權限，後台的變更無法儲存', 'warning', 6000);
        }
        return;
      }
      // 登入過期：先不要把人踢出後台，表單內容都還在；登入框疊在上面
      state.account.user = null;
      updateUserMenu();
      if (adminOpen) {
        openAccountAuth('login', { afterLogin: 'resume', desc: '登入已過期（閒置太久，或在別處登出了）。後台裡填的內容都還在，重新登入後再按一次「儲存」即可。' });
      } else {
        showToast('登入已過期。書籤與筆記先存在這台裝置，重新登入後會自動同步。', 'warning', 8000, { action: { label: '重新登入', onClick: () => openAccountAuth('login') } });
      }
    } finally {
      sessionRt.handling = false;
    }
  }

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

  async function refreshAccountMe() {
    if (state.isSingleUser) return null;
    const r = await accountApi('/api/me');
    setAccountUser(r.ok ? r.data.user : null);
    return state.account.user;
  }

  function setAccountUser(user) {
    state.account.user = user || null;
    if (user && user.role === 'admin') state.isAdmin = true;
    if (!user) state.isAdmin = false;
    updateUserMenu();
    if (user && user.needsConsent) openOverlay('consentOverlay');
    onLibraryAccountChange(user);
    if (ttsRt.status) refreshTtsStatus(true); // 登入／登出會改變能不能生成新的朗讀音檔
  }

  function openOverlay(id) {
    const el = $(id);
    if (!el) return;
    cancelLeave(el);
    el.style.display = 'flex';
    document.body.classList.add('modal-open');
  }

  function closeOverlay(id) {
    const el = $(id);
    if (!el) return;
    animateOut(el, () => {
      el.style.display = 'none';
      const anyOpen = Array.from(document.querySelectorAll('.modal-overlay')).some(o => o.style.display === 'flex');
      if (!anyOpen) document.body.classList.remove('modal-open');
    });
  }

  const OAUTH_ERRORS = {
    DENIED: '你取消了第三方登入',
    OAUTH_FAILED: '第三方登入失敗，請再試一次',
    NO_BASE_URL: '網站尚未設定對外網址，暫時無法使用第三方登入',
    LOGIN_REQUIRED: '請先登入',
    REAUTH_REQUIRED: '請先重新驗證身分，再試一次綁定',
    IDENTITY_MISMATCH: '這不是你綁定的帳號',
    IDENTITY_IN_USE: '這個第三方帳號已經綁定在別的帳號上',
    ALREADY_LINKED: '你已經綁定了這家的另一個帳號',
    EMAIL_IN_USE: '這個 Email 已有帳號。請先用密碼登入，再到「我的帳號」綁定',
    REGISTRATION_CLOSED: '目前暫停開放註冊',
    INVITE_REQUIRED: '目前採邀請制，請用邀請碼以 Email 註冊',
    RATE_LIMITED: '註冊人數過多，請稍後再試',
    DISPOSABLE_EMAIL: '不接受這個信箱網域',
    ACCOUNT_DISABLED: '這個帳號已被停用'
  };

  async function handleAuthLink(action, p) {
    if (action === 'verify' || action === 'email') {
      const url = action === 'verify' ? '/api/auth/verify' : '/api/auth/confirm-email';
      const r = await accountApi(url, { method: 'POST', body: { token: p.token || '' } });
      if (r.ok) {
        if (r.data.user) setAccountUser(r.data.user);
        else await refreshAccountMe();
        showToast(`✅ ${r.data.message || '已完成'}`, 'success', 3500);
      } else {
        showToast(`❌ ${r.data.error || '連結無效或已過期'}`, 'error', 4000);
      }
    } else if (action === 'reset') {
      authUi.resetToken = p.token || '';
      openAccountAuth('reset');
    } else if (action === 'login') {
      if (!state.account.user) openAccountAuth('login');
    } else if (action === 'oauth') {
      if (p.status === 'ok') {
        await refreshAccountMe();
        if (p.mode === 'link') {
          showToast('✅ 已綁定登入方式', 'success');
          openAccountSettings();
        } else if (p.mode === 'reauth') {
          showToast('✅ 已重新驗證身分，請再執行一次剛才的操作', 'success', 4000);
          openAccountSettings();
        } else {
          showToast('✅ 已登入', 'success');
        }
      } else {
        showToast(`❌ ${OAUTH_ERRORS[p.code] || '第三方登入失敗'}`, 'error', 4500);
      }
    }
  }

  // ── 登入／註冊卡片 ──
  const AUTH_VIEWS = {
    login: { title: '登入', submit: '登入' },
    register: { title: '註冊', submit: '建立帳號' },
    forgot: { title: '忘記密碼', submit: '寄送重設連結' },
    resend: { title: '重寄驗證信', submit: '重寄驗證信' },
    reset: { title: '設定新密碼', submit: '更新密碼並登入' }
  };

  function openAccountAuth(view = 'login', opts = {}) {
    authUi.afterLogin = opts.afterLogin || '';
    setAuthView(view);
    if (opts.desc) $('accountAuthDesc').textContent = opts.desc;
    openOverlay('accountAuthOverlay');
    const first = view === 'reset' ? $('accountPassword') : $('accountEmail');
    if (first) setTimeout(() => first.focus(), 50);
  }

  function setAuthView(view) {
    const cfg = state.account.config || {};
    authUi.view = view;
    authUi.openedAt = Date.now();
    authUi.needTurnstile = false;
    const card = document.querySelector('#accountAuthOverlay .account-card');
    if (card) { card.setAttribute('data-view', view); card.classList.remove('is-done'); }
    $('accountAuthDone').hidden = true;
    $$('#accountAuthOverlay [data-views]').forEach(el => {
      el.hidden = !el.getAttribute('data-views').split(' ').includes(view);
    });
    $('accountAuthTitle').textContent = AUTH_VIEWS[view].title;
    $('accountAuthSubmit').textContent = AUTH_VIEWS[view].submit;
    $('accountEmailLabel').textContent = view === 'login' ? 'Email 或帳號名稱' : 'Email';
    $('accountEmail').type = view === 'login' ? 'text' : 'email';
    const pw = $('accountPassword');
    pw.value = '';
    pw.autocomplete = view === 'login' ? 'current-password' : 'new-password';
    $('accountPasswordLabel').textContent = view === 'login' ? '密碼' : '新密碼';
    pw.placeholder = view === 'login' ? '' : `至少 ${cfg.passwordMinLength || 8} 個字元`;

    const descs = {
      login: '登入後，管理員可以進入後台；之後的版本會在這裡同步你的書籤與閱讀進度。',
      register: cfg.registrationPaused ? '註冊功能尚未設定完成，請稍後再來。' : '用 Email 註冊，我們會寄一封驗證信給你。',
      forgot: '輸入註冊時的 Email，我們會寄一封重設密碼的連結（1 小時內有效）。',
      resend: '輸入註冊時的 Email，我們會再寄一次驗證信。',
      reset: '請設定新的密碼。更新後，其他裝置都會登出。'
    };
    $('accountAuthDesc').textContent = descs[view];
    clearAuthFieldErrors();

    const legal = cfg.legal || {};
    const consentRow = $('accountConsentRow');
    if (consentRow) consentRow.hidden = view !== 'register' || !(legal.privacy || legal.terms);
    const invite = $('accountInviteGroup');
    if (invite) invite.hidden = view !== 'register' || cfg.registrationMode !== 'invite';
    const gotoRegister = $('accountGotoRegister');
    if (gotoRegister && view === 'login') gotoRegister.hidden = cfg.registrationMode === 'closed';

    renderProviderButtons($('accountProviders'), 'login', view === 'login' || view === 'register');
    $('accountProvidersDivider').hidden = $('accountProviders').hidden;
    showBox($('accountAuthError'), '');
    showBox($('accountAuthSuccess'), '');
    $('accountAuthSubmit').disabled = view === 'register' && (cfg.registrationPaused || cfg.registrationMode === 'closed');
    updateTurnstile();
  }

  function renderProviderButtons(container, mode, visible = true) {
    if (!container) return;
    const providers = ((state.account.config && state.account.config.providers) || []);
    container.innerHTML = '';
    container.hidden = !visible || providers.length === 0;
    for (const id of providers) {
      const a = document.createElement('a');
      a.className = `modal-btn secondary-btn provider-btn provider-${id}`;
      a.href = `/api/auth/${id}?mode=${mode}`;
      a.textContent = mode === 'reauth' ? `用 ${PROVIDER_LABELS[id] || id} 驗證` : `使用 ${PROVIDER_LABELS[id] || id} 繼續`;
      container.appendChild(a);
    }
  }

  // Turnstile：註冊、忘記密碼、重寄驗證信一定要；登入只在伺服器要求時（連續失敗後）才出現。
  let turnstileLoading = null;
  function loadTurnstile() {
    if (window.turnstile) return Promise.resolve(window.turnstile);
    if (turnstileLoading) return turnstileLoading;
    turnstileLoading = new Promise((resolve, reject) => {
      const s = document.createElement('script');
      s.src = 'https://challenges.cloudflare.com/turnstile/v0/api.js?render=explicit';
      s.async = true;
      s.onload = () => resolve(window.turnstile);
      s.onerror = () => { turnstileLoading = null; reject(new Error('Turnstile load failed')); };
      document.head.appendChild(s);
    });
    return turnstileLoading;
  }

  function mountTurnstile(container, action, onToken) {
    const siteKey = state.account.config && state.account.config.turnstileSiteKey;
    if (!container || !siteKey) return Promise.resolve(null);
    container.hidden = false;
    container.innerHTML = '';
    return loadTurnstile().then(ts => ts.render(container, {
      sitekey: siteKey,
      action,
      theme: LIGHT_THEMES.has(document.documentElement.getAttribute('data-theme')) ? 'light' : 'auto',
      callback: (t) => onToken(t),
      'expired-callback': () => onToken(''),
      'error-callback': () => onToken('')
    })).catch(() => {
      container.textContent = '人機驗證載入失敗，請檢查網路後重新整理頁面。';
      return null;
    });
  }

  function updateTurnstile() {
    const box = $('accountTurnstile');
    const cfg = state.account.config || {};
    const need = !!cfg.turnstileSiteKey && (['register', 'forgot', 'resend'].includes(authUi.view) || (authUi.view === 'login' && authUi.needTurnstile));
    authUi.turnstileToken = '';
    if (authUi.turnstileWidget !== null && window.turnstile) {
      try { window.turnstile.remove(authUi.turnstileWidget); } catch (_) {}
    }
    authUi.turnstileWidget = null;
    if (!need) {
      if (box) { box.hidden = true; box.innerHTML = ''; }
      return;
    }
    mountTurnstile(box, authUi.view, (t) => { authUi.turnstileToken = t; })
      .then(id => { authUi.turnstileWidget = id; });
  }

  function resetTurnstile() {
    authUi.turnstileToken = '';
    if (authUi.turnstileWidget !== null && window.turnstile) {
      try { window.turnstile.reset(authUi.turnstileWidget); } catch (_) {}
    }
  }

  // 寄出信件後，把整張卡片換成一份完整說明：信寄到哪、接下來怎麼做、沒收到怎麼辦。
  // 伺服器的回覆刻意不透露信箱是否已註冊，所以標題只說「已送出」。
  const AUTH_DONE = {
    register: {
      title: '註冊申請已送出',
      steps: ['打開信箱，找一封來自本站的驗證信', '點信裡的驗證連結（24 小時內有效）', '驗證完成後，回到這裡登入'],
      resend: true
    },
    resend: {
      title: '驗證信已重新寄出',
      steps: ['打開信箱，找最新的那一封驗證信', '點信裡的驗證連結（24 小時內有效）', '驗證完成後，回到這裡登入'],
      resend: false
    },
    forgot: {
      title: '重設密碼信已寄出',
      steps: ['打開信箱，找一封重設密碼的信', '點信裡的連結（1 小時內有效）', '設定新密碼後就會自動登入'],
      resend: false
    }
  };

  function showAuthDone(view, email, message) {
    const info = AUTH_DONE[view];
    if (!info) return;
    const card = document.querySelector('#accountAuthOverlay .account-card');
    if (card) card.classList.add('is-done');
    $('accountAuthDoneTitle').textContent = info.title;
    const emailEl = $('accountAuthDoneEmail');
    emailEl.textContent = email ? `寄到：${email}` : '';
    emailEl.hidden = !email;
    const steps = $('accountAuthDoneSteps');
    steps.innerHTML = '';
    for (const text of info.steps) {
      const li = document.createElement('li');
      li.textContent = text;
      steps.appendChild(li);
    }
    const note = message || '如果這個信箱可以使用，我們已寄出信件，請查收。';
    $('accountAuthDoneNote').textContent = /垃圾郵件/.test(note) ? note : `${note}（也請看看垃圾郵件匣）`;
    $('accountAuthDoneResend').hidden = !info.resend;
    $('accountAuthDone').hidden = false;
    setTimeout(() => $('accountAuthDoneOk').focus(), 30);
  }

  // ── 表單即時檢查（10 種畫面狀態：9）：錯在哪一格，就在那一格下面說 ──
  // 以前登入／註冊只在送出後於表單最下方出現一句伺服器訊息（例如「請輸入帳號與密碼」），看不出是哪一格。
  const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

  /** 在欄位下方顯示（msg 為空則清除）錯誤；設 aria-invalid 與 aria-describedby 讓讀屏念出來。 */
  function setFieldError(input, msg) {
    if (!input) return;
    const host = input.closest('.form-group, .account-consent') || input.parentElement;
    const id = `${input.id}-err`;
    let el = document.getElementById(id);
    if (!msg) {
      input.removeAttribute('aria-invalid');
      if (el) el.remove();
      return;
    }
    input.setAttribute('aria-invalid', 'true');
    if (!el) {
      el = document.createElement('div');
      el.id = id;
      el.className = 'field-error';
      el.setAttribute('role', 'alert');
      host.appendChild(el);
    }
    el.textContent = msg;
    input.setAttribute('aria-describedby', id);
  }

  /** 檢查一個欄位，回傳錯誤訊息（'' 表示沒問題）。onlyIfFilled：離開欄位時，空的先不唸。 */
  function authFieldProblem(input, view, onlyIfFilled) {
    if (!input || input.closest('[hidden]')) return '';
    const cfg = state.account.config || {};
    const min = cfg.passwordMinLength || 8;
    const v = input.type === 'checkbox' ? input.checked : String(input.value || '');
    switch (input.id) {
      case 'accountEmail': {
        const t = v.trim();
        if (!t) return onlyIfFilled ? '' : (view === 'login' ? '請輸入 Email 或帳號名稱' : '請輸入 Email');
        if (view !== 'login' && !EMAIL_RE.test(t)) return 'Email 格式不太對，例如 name@example.com';
        return '';
      }
      case 'accountPassword':
        if (!v) return onlyIfFilled ? '' : '請輸入密碼';
        if (view !== 'login' && v.length < min) return `密碼至少要 ${min} 個字元（目前 ${v.length} 個）`;
        return '';
      case 'accountInviteCode':
        return !v.trim() && !onlyIfFilled ? '請輸入邀請碼' : '';
      case 'accountAgree':
        return !v && !onlyIfFilled ? '請先勾選同意隱私權政策與使用條款' : '';
      default: return '';
    }
  }

  const AUTH_FIELD_IDS = ['accountEmail', 'accountPassword', 'accountInviteCode', 'accountAgree'];

  /** 送出前整張表檢查；有錯就把每一格的問題標出來，游標移到第一個錯的格子。 */
  function validateAuthForm(view) {
    let first = null;
    for (const id of AUTH_FIELD_IDS) {
      const input = $(id);
      const msg = authFieldProblem(input, view, false);
      setFieldError(input, msg);
      if (msg && !first) first = input;
    }
    if (first) first.focus();
    return !first;
  }

  function clearAuthFieldErrors() {
    for (const id of AUTH_FIELD_IDS) setFieldError($(id), '');
  }

  function setupAuthFieldValidation() {
    for (const id of AUTH_FIELD_IDS) {
      const input = $(id);
      if (!input) continue;
      // 離開欄位時檢查（空的不唸）；改到正確就立刻收掉紅字
      input.addEventListener('blur', () => setFieldError(input, authFieldProblem(input, authUi.view, true)));
      input.addEventListener(input.type === 'checkbox' ? 'change' : 'input', () => {
        if (input.getAttribute('aria-invalid') === 'true') setFieldError(input, authFieldProblem(input, authUi.view, false));
      });
    }
  }

  async function submitAccountAuth() {
    const view = authUi.view;
    const errorEl = $('accountAuthError');
    const okEl = $('accountAuthSuccess');
    showBox(errorEl, '');
    showBox(okEl, '');
    if (!validateAuthForm(view)) return;
    const email = $('accountEmail').value.trim();
    const password = $('accountPassword').value;
    const antiBot = {
      website: $('accountWebsite').value,
      elapsedMs: Date.now() - authUi.openedAt,
      turnstileToken: authUi.turnstileToken
    };
    const btn = $('accountAuthSubmit');
    btn.disabled = true;
    let r;
    try {
      if (view === 'login') {
        r = await accountApi('/api/auth/login', { method: 'POST', body: { identifier: email, password, turnstileToken: authUi.turnstileToken } });
        if (r.ok) {
          closeOverlay('accountAuthOverlay');
          setAccountUser(r.data.user);
          showToast(`✅ 歡迎回來${r.data.user && r.data.user.displayName ? `，${r.data.user.displayName}` : ''}`, 'success');
          if (authUi.afterLogin === 'admin') {
            authUi.afterLogin = '';
            if (state.isAdmin) await openSettingsOverlay();
            else showToast('已登入，但這個帳號沒有管理權限', 'info', 3500);
          } else if (authUi.afterLogin === 'resume') {
            // 登入過期後重新登入：後台還開著、表單都在，請他再存一次
            authUi.afterLogin = '';
            showToast(state.isAdmin ? '已重新登入，後台的內容都還在，請再按一次「儲存」' : '已登入，但這個帳號沒有管理權限', state.isAdmin ? 'success' : 'warning', 5000);
          } else if (authUi.afterLogin === 'tts') {
            authUi.afterLogin = '';
            ttsResumeAfterLogin();
          } else if (authUi.afterLogin === 'quoteCard') {
            authUi.afterLogin = '';
            const pending = pendingQuoteCard;
            pendingQuoteCard = null;
            if (pending) makeQuoteCard(pending);
          }
          return;
        }
        if (r.data.code === 'TURNSTILE_REQUIRED') {
          authUi.needTurnstile = true;
          updateTurnstile();
        }
      } else if (view === 'register') {
        r = await accountApi('/api/auth/register', {
          method: 'POST',
          body: Object.assign({
            email, password,
            displayName: $('accountDisplayName').value.trim(),
            inviteCode: $('accountInviteCode').value.trim(),
            agree: $('accountAgree').checked
          }, antiBot)
        });
      } else if (view === 'forgot') {
        r = await accountApi('/api/auth/reset-request', { method: 'POST', body: Object.assign({ email }, antiBot) });
      } else if (view === 'resend') {
        r = await accountApi('/api/auth/resend-verification', { method: 'POST', body: Object.assign({ email }, antiBot) });
      } else if (view === 'reset') {
        r = await accountApi('/api/auth/reset', { method: 'POST', body: { token: authUi.resetToken, password } });
        if (r.ok) {
          authUi.resetToken = '';
          closeOverlay('accountAuthOverlay');
          setAccountUser(r.data.user);
          showToast(`✅ ${r.data.message || '密碼已更新'}`, 'success', 3500);
          return;
        }
      }
      if (r.ok) {
        $('accountPassword').value = '';
        showAuthDone(view, email, r.data.message);
      } else {
        showBox(errorEl, r.data.error || '發生錯誤，請稍後再試');
      }
    } finally {
      btn.disabled = false;
      resetTurnstile();
    }
  }

  // ── 我的帳號 ──
  async function openAccountSettings() {
    const user = await refreshAccountMe();
    if (!user) {
      openAccountAuth('login');
      return;
    }
    showBox($('accountSettingsMsg'), '');
    showBox($('accountSettingsError'), '');
    renderAccountSettings(user);
    openOverlay('accountSettingsOverlay');
    loadMySessions();
  }

  function renderAccountSettings(user) {
    $('accountMeEmail').textContent = user.email ? `${user.email}${user.emailVerified ? '' : '（尚未驗證）'}` : '尚未設定';
    $('accountMeUsernameRow').hidden = !user.username;
    $('accountMeUsername').textContent = user.username || '';
    $('accountMeName').value = user.displayName || '';
    $('accountNewEmail').value = '';
    $('accountCurrentPassword').value = '';
    $('accountNewPassword').value = '';
    $('accountCurrentPasswordRow').hidden = !user.hasPassword;
    $('accountPasswordTitle').textContent = user.hasPassword ? '密碼' : '設定密碼（目前只用第三方登入）';
    $('accountAdminBtn').hidden = user.role !== 'admin';

    const providers = (state.account.config && state.account.config.providers) || [];
    const linked = new Map((user.identities || []).map(i => [i.provider, i]));
    const section = $('accountProvidersSection');
    section.hidden = providers.length === 0 && linked.size === 0;
    const list = $('accountIdentityList');
    list.innerHTML = '';
    const ids = Array.from(new Set(providers.concat(Array.from(linked.keys()))));
    for (const id of ids) {
      const row = document.createElement('div');
      row.className = 'account-list-row';
      const info = linked.get(id);
      row.innerHTML = `<span><strong>${escHtml(PROVIDER_LABELS[id] || id)}</strong> <span class="field-hint">${info ? `已綁定${info.email ? `（${escHtml(info.email)}）` : ''}` : '未綁定'}</span></span>`;
      if (info) {
        const b = document.createElement('button');
        b.type = 'button';
        b.className = 'modal-btn secondary-btn small-btn';
        b.textContent = '解除綁定';
        b.addEventListener('click', async () => {
          if (!confirm(`確定要解除 ${PROVIDER_LABELS[id] || id} 登入嗎？`)) return;
          const r = await withReauth(() => accountApi(`/api/me/identities/${id}`, { method: 'DELETE' }));
          if (r.ok) { setAccountUser(r.data.user); renderAccountSettings(r.data.user); showBox($('accountSettingsMsg'), '已解除綁定'); }
          else showBox($('accountSettingsError'), r.data.error || '解除失敗');
        });
        row.appendChild(b);
      } else if (providers.includes(id)) {
        const a = document.createElement('a');
        a.className = 'modal-btn secondary-btn small-btn';
        a.href = `/api/auth/${id}?mode=link`;
        a.textContent = '綁定';
        // 綁定前要先重新驗證：已驗證過就直接前往，否則先跳出驗證視窗。
        a.addEventListener('click', async (ev) => {
          ev.preventDefault();
          const st = await accountApi('/api/me/reauth');
          if (!(st.ok && st.data && st.data.recent)) {
            const passed = await openReauthOverlay();
            if (!passed) return;
          }
          window.location.href = a.href;
        });
        row.appendChild(a);
      }
      list.appendChild(row);
    }
  }

  async function loadMySessions() {
    const list = $('accountSessionList');
    list.innerHTML = '<div class="field-hint">載入中…</div>';
    const r = await accountApi('/api/me/sessions');
    if (!r.ok) { list.innerHTML = `<div class="field-hint">${escHtml(r.data.error || '載入失敗')}</div>`; return; }
    list.innerHTML = '';
    for (const s of r.data.sessions) {
      const row = document.createElement('div');
      row.className = 'account-list-row';
      row.innerHTML = `<span>${escHtml(describeUserAgent(s.userAgent))}${s.current ? ' <span class="account-badge">這台裝置</span>' : ''}<br><span class="field-hint">${escHtml(s.ip || '')} · 最近使用 ${escHtml(fmtDateTime(s.lastSeenAt))}</span></span>`;
      if (!s.current) {
        const b = document.createElement('button');
        b.type = 'button';
        b.className = 'modal-btn secondary-btn small-btn';
        b.textContent = '登出';
        b.addEventListener('click', async () => {
          const d = await accountApi(`/api/me/sessions/${s.id}`, { method: 'DELETE' });
          if (d.ok) loadMySessions();
          else showBox($('accountSettingsError'), d.data.error || '登出失敗');
        });
        row.appendChild(b);
      }
      list.appendChild(row);
    }
  }

  async function accountLogout() {
    // 先把書籤與歷程送上帳號，成功才清掉這台裝置上的本機資料
    const cleared = await finishLibrarySyncBeforeLogout();
    const hadLocal = (state.bookmarks || []).length || (state.recentFiles || []).length;
    await accountApi('/api/auth/logout', { method: 'POST', body: {} });
    setAccountUser(null);
    if (!cleared && hadLocal) showToast('目前無法同步，書籤與歷程先保留在這台裝置，下次登入時會同步', 'info', 4500);
    closeOverlay('accountSettingsOverlay');
    closeOverlay('consentOverlay');
    showToast('👋 已登出', 'info');
  }

  // 重新驗證：有密碼的人輸入密碼；只用第三方登入的人跳去該家驗證（回來後要再按一次）。
  function openReauthOverlay() {
    const user = state.account.user;
    if (!user) return Promise.resolve(false);
    $('reauthPassword').value = '';
    $('reauthPasswordGroup').hidden = !user.hasPassword;
    $('reauthSubmitBtn').hidden = !user.hasPassword;
    const providers = (user.providers || []).filter(p => ((state.account.config && state.account.config.providers) || []).includes(p));
    const box = $('reauthProviders');
    box.innerHTML = '';
    box.hidden = providers.length === 0;
    for (const id of providers) {
      const a = document.createElement('a');
      a.className = `modal-btn secondary-btn provider-btn provider-${id}`;
      a.href = `/api/auth/${id}?mode=reauth`;
      a.textContent = `用 ${PROVIDER_LABELS[id] || id} 驗證`;
      box.appendChild(a);
    }
    showBox($('reauthError'), '');
    openOverlay('reauthOverlay');
    if (user.hasPassword) setTimeout(() => $('reauthPassword').focus(), 50);
    return new Promise(resolve => { authUi.pendingReauth = resolve; });
  }

  function finishReauth(ok) {
    closeOverlay('reauthOverlay');
    const resolve = authUi.pendingReauth;
    authUi.pendingReauth = null;
    if (resolve) resolve(ok);
  }

  let accountEventsReady = false;
  function setupAccountEvents() {
    if (accountEventsReady) return;
    accountEventsReady = true;

    $('accountAuthCloseBtn').addEventListener('click', () => closeOverlay('accountAuthOverlay'));
    $('accountAuthForm').addEventListener('submit', (e) => { e.preventDefault(); submitAccountAuth(); });
    setupAuthFieldValidation();
    $$('#accountAuthOverlay [data-goto]').forEach(b => b.addEventListener('click', () => setAuthView(b.getAttribute('data-goto'))));
    $('accountAuthDoneOk').addEventListener('click', () => closeOverlay('accountAuthOverlay'));
    $('accountAuthDoneLogin').addEventListener('click', () => setAuthView('login'));
    $('accountAuthDoneResend').addEventListener('click', () => setAuthView('resend'));

    $('accountSettingsCloseBtn').addEventListener('click', () => closeOverlay('accountSettingsOverlay'));
    $('accountLogoutBtn').addEventListener('click', accountLogout);
    $('accountAdminBtn').addEventListener('click', async () => {
      closeOverlay('accountSettingsOverlay');
      state.isAdmin = true;
      await openSettingsOverlay();
    });
    $('accountSaveNameBtn').addEventListener('click', async () => {
      const r = await accountApi('/api/me', { method: 'PATCH', body: { displayName: $('accountMeName').value } });
      if (r.ok) { setAccountUser(r.data.user); showBox($('accountSettingsError'), ''); showBox($('accountSettingsMsg'), '名稱已儲存'); }
      else showBox($('accountSettingsError'), r.data.error || '儲存失敗');
    });

    let emailTurnstileToken = '';
    let emailTurnstileShown = false;
    let emailTurnstileWidget = null;
    $('accountChangeEmailBtn').addEventListener('click', async () => {
      const cfg = state.account.config || {};
      if (cfg.turnstileSiteKey && !emailTurnstileToken) {
        if (!emailTurnstileShown) {
          emailTurnstileShown = true;
          mountTurnstile($('accountEmailTurnstile'), 'change_email', (t) => { emailTurnstileToken = t; })
            .then(id => { emailTurnstileWidget = id; });
        }
        showBox($('accountSettingsError'), '請先完成下方的人機驗證，再按一次「變更 Email」');
        return;
      }
      const r = await withReauth(() => accountApi('/api/me/email', { method: 'POST', body: { newEmail: $('accountNewEmail').value.trim(), turnstileToken: emailTurnstileToken } }));
      emailTurnstileToken = '';
      if (window.turnstile && emailTurnstileWidget !== null) { try { window.turnstile.reset(emailTurnstileWidget); } catch (_) {} }
      if (r.ok) { showBox($('accountSettingsError'), ''); showBox($('accountSettingsMsg'), r.data.message); $('accountNewEmail').value = ''; }
      else showBox($('accountSettingsError'), r.data.error || '變更失敗');
    });

    $('accountChangePasswordBtn').addEventListener('click', async () => {
      const body = { currentPassword: $('accountCurrentPassword').value, newPassword: $('accountNewPassword').value };
      const r = await withReauth(() => accountApi('/api/auth/password', { method: 'POST', body }));
      if (r.ok) {
        showBox($('accountSettingsError'), '');
        showBox($('accountSettingsMsg'), r.data.message || '密碼已更新');
        await refreshAccountMe();
        renderAccountSettings(state.account.user);
        loadMySessions();
      } else if (r.data.code !== 'REAUTH_CANCELLED') {
        showBox($('accountSettingsError'), r.data.error || '更新失敗');
      }
    });

    $('accountLogoutOthersBtn').addEventListener('click', async () => {
      const r = await accountApi('/api/me/sessions', { method: 'DELETE' });
      if (r.ok) { showBox($('accountSettingsMsg'), `已登出 ${r.data.removed} 個其他裝置`); loadMySessions(); }
      else showBox($('accountSettingsError'), r.data.error || '登出失敗');
    });

    $('reauthCancelBtn').addEventListener('click', () => finishReauth(false));
    $('reauthForm').addEventListener('submit', async (e) => {
      e.preventDefault();
      const r = await accountApi('/api/auth/reauth', { method: 'POST', body: { password: $('reauthPassword').value } });
      if (r.ok) finishReauth(true);
      else showBox($('reauthError'), r.data.error || '驗證失敗');
    });

    $('consentAcceptBtn').addEventListener('click', async () => {
      const r = await accountApi('/api/auth/accept-terms', { method: 'POST', body: {} });
      closeOverlay('consentOverlay');
      if (r.ok) setAccountUser(r.data.user);
    });
    $('consentLogoutBtn').addEventListener('click', accountLogout);
  }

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
      'mediaLightboxOverlay', 'annArticleOverlay'];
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
    for (const id of MODAL_IDS) {
      const el = $(id);
      if (!el) continue;
      new MutationObserver(() => onChange(el)).observe(el, { attributes: true, attributeFilter: ['style', 'hidden', 'class'] });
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
    };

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
    hlShowEditPopup = (h, range) => {
      clearTimeout(selectionTimer);
      selectionTimer = null;
      currentRange = null;
      setPopupMode(h.id, h.c);
      popup.classList.toggle('touch', lastInputWasTouch);
      popup.classList.add('visible');
      popupTouchGuardUntil = Date.now() + 700;
      placePopupNear(range);
    };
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

    // 出處：「經文」——T0235《金剛般若波羅蜜經》第 13 行
    function citationParts() {
      let name = (state.currentFile || '').split('/').pop().replace(/\.md$/i, '');
      const ds = window.mdDisplayScript;
      if (name && isHansDisplay() && ds && ds.isLoaded()) name = ds.toContent(name);
      if (name && !/[《〈]/.test(name)) name = `《${name}》`;
      const quote = `「${(currentDisplayText || '').trim()}」`;
      const source = `——${name}${currentLineNum ? `第 ${currentLineNum} 行` : ''}`;
      return { name, quote, source, url: currentShareUrl || '' };
    }
    const citationText = () => {
      const c = citationParts();
      return [c.quote, c.source, c.url].filter(Boolean).join('\n');
    };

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

    $('selectionCiteBtn').addEventListener('click', () => {
      if (!currentDisplayText) return;
      const text = citationText();
      hidePopup();
      writeClipboard(text, '已複製經文與出處');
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
      if (e.key === 'Escape' && visible) {
        const hadFocus = popup.contains(document.activeElement);
        hidePopup();
        if (hadFocus && selectionReturnEl && selectionReturnEl.isConnected) {
          if (!selectionReturnEl.hasAttribute('tabindex')) selectionReturnEl.setAttribute('tabindex', '-1');
          selectionReturnEl.focus({ preventScroll: true });
        }
      }
    });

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
