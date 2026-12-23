/* ================================================================
   mdWebview — 首頁（home-page.js）

   原 app.js §4：問候與節氣、每日經文、繼續閱讀、首頁搜尋、首頁公告與公告說明文章、今日推薦、setupHome。
   每日經句的分享與早安圖在 home-share.js。
   拆檔規則見 ARCHITECTURE.md §0.1.1。需要的 app.js 工具由 app.js 第一次用到時
   以 create(host) 傳進來（host 列在下方 const {...} = host）。
   ================================================================ */
(function (root) {
  'use strict';

  function create(host) {
    const { $, HOME_NOTICE_COLLAPSED, STORAGE_KEYS, activateSearchPanel, animateOut, appConfig, cancelLeave, copyShareText, escHtml, fetchSuggestList, isMobileBrowser, libraryFolderOf, libraryProgressPct, libraryTitleOf, openFile, openFolderView, openMediaLightbox, renderHomeReview, resolveSuggestPath, restoreReadProgress, setupShareCard, smoothBehavior, state, storage, toggleDictSidebar, updateSidebarBackdrop, pinHomeHits } = host;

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
    renderHomePaths();
    renderHomeNotice();
    renderHomeSuggest();
    renderHomeCue();
  }

  /** 入門次第：站長排的讀經路線（reading-paths.js，UI/UX 報告第 13 項）。 */
  function renderHomePaths() {
    const box = $('homePaths');
    if (!box || !root.MdwReadingPaths) return;
    const data = state._homeData || {};
    const local = new Map();
    for (const b of state.bookmarks || []) if (b && b.filePath && typeof b.pct === 'number') local.set(b.filePath, { pct: libraryProgressPct(b), line: b.line || 0 });
    for (const r of state.recentFiles || []) if (r && r.filePath && typeof r.pct === 'number') local.set(r.filePath, { pct: libraryProgressPct(r), line: r.line || 0 });
    root.MdwReadingPaths.render(box, data.readingPaths, {
      escHtml,
      resolve: p => resolveSuggestPath(p),
      progressOf: p => {
        const a = local.get(p);
        const b = root.MdwReadMap && root.MdwReadMap.get(p);
        if (a && b) return (b.pct || 0) > (a.pct || 0) ? b : a;
        return a || b || null;
      },
      open: (p, line) => openFile(p, line),
    });
  }

  function renderHomeGreeting() {
    const el = $('homeGreet');
    if (!el) return;
    const now = new Date();
    el.innerHTML = `<b>${homeGreeting(now.getHours())}</b>${escHtml(homeDateLine(now))}`;
    // 蓮花每天三色跟著日期走（home-lotus.js）；過了午夜重畫問候時一起換
    if (window.HomeLotus) window.HomeLotus.render(now);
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
    // 今日複習卡在書架下面，跟著書架一起更新（劃線或同步變了都會走到這裡）
    if (typeof renderHomeReview === 'function') {
      try { renderHomeReview(); } catch (err) { console.warn('[home] 今日複習', err); }
    }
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
        + `<span class="home-item-main"><span class="home-item-title">${escHtml(libraryTitleOf(r))}</span>`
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
    // 還沒劃過線時，複習卡排在最後（review-cards.js placeHomeReview），這裡照實際的先後找
    for (const id of reviewIsLast() ? ['homeContinue', 'homePaths', 'homeNotice', 'homeColumns', 'homeReview']
      : ['homeContinue', 'homeReview', 'homePaths', 'homeNotice', 'homeColumns']) {
      const el = $(id);
      if (el && !el.hidden) return el;
    }
    return null;
  }

  function reviewIsLast() {
    const box = $('homeReview');
    return !!box && box.dataset.place === 'last';
  }

  /** 捲動提示寫「向下 · 下面第一個區塊的名稱」（2026-12-21 UI/UX 審計第 4 項：新讀者沒有書架）。 */
  function homeCueText(el) {
    const names = { homeContinue: '我的書架', homeReview: '今日複習', homePaths: '入門次第', homeNotice: '公告' };
    let name = names[el.id];
    if (!name) name = $('homeWord') && !$('homeWord').hidden ? '每日一詞' : '今日推薦';
    return `向下 · ${name}`;
  }

  function renderHomeCue() {
    const cue = $('homeScrollCue');
    if (!cue) return;
    const target = homeBelowTarget();
    cue.hidden = !target;
    if (target) cue.textContent = homeCueText(target);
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
          const name = n.name || String(n.path).split('/').pop().replace(/(?:\.md|\.page\.html)$/i, '');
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
    const files = homeAllFiles();
    const hits = pinHomeHits(homeTitleMatches(files, q), q, files, 6); // 常用經名：本經排第一（sutra-names.js）
    ul.innerHTML = hits.map((f, i) =>
      `<li role="option" id="homeSearchOpt${i}" class="home-search-opt" data-path="${escHtml(f.path)}">`
      + `<span class="home-search-name">${f.main ? '<span class="main-badge">本經</span>' : ''}${escHtml(f.name)}</span>`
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

  /** 每日一詞目前的候選詞、它們的識別鍵，與正在首頁顯示的是第幾個（點「換一個」就在首頁換詞，不跳到辭典）。 */
  let homeWords = [];
  let homeWordsKey = '';
  let homeWordPick = 0;

  function renderHomeWord() {
    const wordBox = $('homeWord');
    if (!wordBox) return;
    const words = homeWords;
    if (homeWordPick >= words.length) homeWordPick = 0;
    const w = words[homeWordPick];
    if (!w) {
      wordBox.hidden = true;
      return;
    }
    const head = $('homeWordOpen');
    head.textContent = w.fileName;
    // 字數給 CSS 算字級，長詞自動縮小、維持一行
    head.style.setProperty('--word-len', String(Math.max(1, Array.from(String(w.fileName || '')).length)));
    head.dataset.path = w.path || '';
    head.dataset.line = w.line ? String(w.line) : '';
    $('homeWordDict').textContent = w.dictName || '';
    // 釋義最後一行若是「頁碼：…」（辭典條目的出處），拆到下面排成一行淡色小字；文字不改
    const lines = String(w.excerpt || '').split('\n');
    const metaLine = lines.length > 1 && /^\s*頁碼[:：]/.test(lines[lines.length - 1]) ? lines.pop().trim() : '';
    const defText = metaLine ? lines.join('\n').replace(/\s+$/, '') : (w.excerpt || '');
    const def = $('homeWordDef');
    def.textContent = defText;
    def.hidden = !defText;
    const meta = $('homeWordMeta');
    if (meta) {
      meta.textContent = metaLine;
      meta.hidden = !metaLine;
    }
    const more = $('homeWordMore');
    const others = words.map((o, i) => ({ o, i })).filter(x => x.i !== homeWordPick);
    // 詞條標題本身就能點開辭典；「換一個」只在首頁換詞
    more.innerHTML = others.length ? `<span class="home-word-others"><span class="home-word-others-label">換一個</span><span class="home-word-chips">${others.map(({ o, i }) => `<button type="button" class="home-word-alt" data-word-idx="${i}">${escHtml(o.fileName)}</button>`).join('')}</span></span>` : '';
    more.hidden = !others.length;
    wordBox.hidden = false;
  }

  function renderHomeSuggest() {
    const items = state._cachedSuggestItems || [];
    const onHome = state._suggestOnHome !== false;
    const words = onHome ? items.filter(i => i.type === 'dict') : [];
    const reads = onHome ? items.filter(i => i.type !== 'dict') : [];

    // 每日一詞：顯示目前選的那一詞（預設第一個）附釋義，其餘列成「換一個」
    homeWords = words;
    const key = words.map(w => `${w.path || ''}#${w.line || ''}`).join('|');
    if (key !== homeWordsKey) { homeWordsKey = key; homeWordPick = 0; }
    renderHomeWord();

    // 今日推薦：站長推薦與熱門（辭典詞條已移到每日一詞）
    // 排成書前目錄：圓點、經名、點線、類型（2026-12 首頁下方改版 D；12-14 使用者要求序號改成簡單圓點）
    const list = $('suggestList');
    const container = $('suggestListContainer');
    if (list && container) {
      if (reads.length) {
        list.innerHTML = reads.map(item => {
          const isHot = item.type === 'hot';
          const target = resolveSuggestPath(item.path);
          return `<li class="suggest-item" data-kind="${isHot ? 'hot' : 'admin'}" data-path="${escHtml(item.path || '')}"${item.line ? ` data-line="${Number(item.line) || ''}"` : ''} title="${escHtml(target || item.path || '')}" tabindex="0" role="link">`
            + `<span class="home-rec-no" aria-hidden="true"></span>`
            + `<span class="suggest-item-icon" aria-hidden="true">${isHot ? '✨' : '🪷'}</span>`
            + `<span class="suggest-item-name">${escHtml(item.fileName || item.path)}</span>`
            + `<span class="home-rec-dots" aria-hidden="true"></span>`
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

  function setupHome() {
    setupShareCard();
    // 手機是單欄，每日一詞的全文可以長到兩個畫面：先放今日推薦。搬 DOM 而不是只換外觀，讀屏與 Tab 的次序才一致
    const cols = $('homeColumns'), rec = $('suggestListContainer'), word = $('homeWord');
    if (cols && rec && word && window.matchMedia) {
      const single = window.matchMedia('(max-width: 768px)');
      const order = () => { if (single.matches) cols.insertBefore(rec, word); else cols.insertBefore(word, rec); };
      order();
      if (single.addEventListener) single.addEventListener('change', order);
    }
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
        else if (e.key === 'Escape' && !e.isComposing && e.keyCode !== 229) { e.preventDefault(); closeHomeSearchResults(); input.blur(); }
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
        if (window.MdwGlobalKeys && !window.MdwGlobalKeys.singleKeysEnabled()) return; // 偏好設定關了單鍵快捷鍵
        const t = e.target;
        if (t && (t.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(t.tagName))) return;
        const welcome = $('welcomeScreen');
        if (!welcome || welcome.offsetParent === null) return;
        if (e.defaultPrevented || (window.MdwGlobalKeys && window.MdwGlobalKeys.anyDialogOpen())) return;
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
      // 「換一個」：在首頁直接換成那個詞與釋義，焦點移到新詞的標題
      const alt = e.target.closest('[data-word-idx]');
      if (alt) {
        const idx = Number(alt.dataset.wordIdx);
        if (Number.isInteger(idx) && homeWords[idx]) {
          homeWordPick = idx;
          renderHomeWord();
          const head = $('homeWordOpen');
          if (head) head.focus({ preventScroll: true });
        }
        return;
      }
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

    return { renderHome, renderHomePaths, renderHomeVerse, renderHomeContinue, homeAllFiles, halfwidthAlnum, homeSearchKey, homeTitleMatches, openRandomScripture, renderHomeNotice, openAnnouncementArticle, setupHome };
  }

  const api = { create };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.MdwHomePage = api;
})(typeof window !== 'undefined' ? window : globalThis);
