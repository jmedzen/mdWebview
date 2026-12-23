/* ================================================================
   mdWebview — 全文搜尋結果頁（search-view.js）

   原 app.js §8b：主閱讀區的全文搜尋結果頁（經卷式）、資料夾篩選、排序、收合、
   打開一處之後的「第 N／M 處」導覽條。
   拆檔規則見 ARCHITECTURE.md §0.1.1。需要的 app.js 工具由 app.js 第一次用到時
   以 create(host) 傳進來（host 列在下方 const {...} = host）。
   ================================================================ */
(function (root) {
  'use strict';

  function create(host) {
    const { $, $$, LOOSE_TRANSPARENT_RE, SEARCH_RENDER_BATCH, SRP_ICON, a11yAnnounce, classifyLoadError, closeMobileSidebars, escHtml, fileShareQuery, fillSearchDict, folderDisplayName, goHome, httpError, isNarrowView, loadErrorHtml, myNotesSearchHtml, openFile, performGlobalSearch, renderSearchResultsPortion, occurrenceInLine, safeDecodeURIComponent, scrollToLine, scrollToLineVirtual, searchListPart, searchNoResultsHtml, setJumpOccurrence, setSearchMode, showToast, smoothBehavior, srp, state, storage, syncSearchThisPageBtn, termRegexSource } = host;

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
    // 經名相符的經：排在最前面（相關度排序時）；經文裡沒有找到的也列出來（items 是空的）
    const named = [];
    for (const h of searchNameHits(data)) {
      let g = map.get(h.file);
      if (g) map.delete(h.file);
      else g = { file: h.file, fileName: h.fileName, items: [] };
      g.nameHit = true;
      if (h.main) g.main = true;
      named.push(g);
    }
    const groups = named.concat(Array.from(map.values()));
    const byName = (a, b) => a.fileName.localeCompare(b.fileName, 'zh-TW', { numeric: true });
    if (state.searchSort === 'file-asc') groups.sort(byName);
    else if (state.searchSort === 'file-desc') groups.sort((a, b) => byName(b, a));
    else if (state.searchSort === 'count-desc') groups.sort((a, b) => b.items.length - a.items.length);
    return groups;
  }

  // ── 經名相符（2026-12-13 使用者要求：全文搜尋也比對檔名）──
  // 伺服器 /api/search 第一頁另給 nameHits（[{file, fileName}]，最多 50 部）與 nameHitsTotal（全部幾部）。
  // 結果頁：這些經排在最前面、經名列標「經名相符」並標亮關鍵字；經文裡沒找到的也列出（一列「打開本經」）。
  // 處數只算經文裡的處數，經名相符另外計「經名相符 K 部」。
  /** 這次搜尋的經名相符清單（沒有就是空陣列）。 */
  function searchNameHits(data) { return (data && Array.isArray(data.nameHits)) ? data.nameHits : []; }
  /** 有沒有任何結果（經文處數或經名相符）。 */
  function searchHasAny(data) { return !!data && ((data.results && data.results.length > 0) || searchNameHits(data).length > 0); }
  /** 經名相符總數（含超過上限沒列出的）。 */
  function searchNameTotal(data) { return Math.max(searchNameHits(data).length, Number(data && data.nameHitsTotal) || 0); }
  /** 「經名相符」小標籤；常用經名對照表指到的本經標「本經」（後台「經名對照」）。 */
  function nameHitBadge(main) { if (main) return '<span class="srp-namehit-badge is-main" title="這部經常用您搜尋的名稱">本經</span>'; return '<span class="srp-namehit-badge" title="經名含有搜尋的字">經名相符</span>'; }
  /** 經名相符超過上限：提示改用「只比對經名」看全部。 */
  function nameHitsMoreHtml(data) {
    const all = searchNameTotal(data), shown = searchNameHits(data).length;
    if (all <= shown) return '';
    return `<p class="srp-namehit-more" role="note">經名相符的共 ${all.toLocaleString()} 部，只列出前 ${shown.toLocaleString()} 部。<button type="button" class="srp-namehit-all" data-state-act="find-name" data-state-arg="${escHtml((data && data.query) || '')}">只比對經名，看全部</button></p>`;
  }
  /**
   * 側欄結果清單最上面的「經名相符」一段（app.js renderSearchResultsPortion 呼叫）。
   * 每部一列，點了打開那部經（data-file／data-line="1"，沿用側欄結果的點擊處理）。
   */
  function nameHitsSidebarHtml(data) {
    const list = searchNameHits(data);
    if (!list.length) return '';
    const hil = searchHiliter(data);
    const rows = list.map(h => {
      const dir = h.file.includes('/') ? h.file.slice(0, h.file.lastIndexOf('/')).split('/').map(folderDisplayName).join(' › ') : '';
      return `<div class="search-result-item search-namehit-item" data-file="${escHtml(h.file)}" data-line="1" data-namehit="1">
            <span class="search-namehit-name">${h.main ? '<span class="main-badge">本經</span>' : ''}${hil(h.fileName)}</span>
            ${dir ? `<span class="search-namehit-dir">${escHtml(dir)}</span>` : ''}
          </div>`;
    }).join('');
    const all = searchNameTotal(data);
    return `<div class="search-result-group search-namehits">
      <div class="search-namehits-h">${nameHitBadge()}<span class="search-result-count">${all.toLocaleString()}</span></div>
      <div class="search-result-group-body">${rows}</div>
      ${nameHitsMoreHtml(data)}
    </div>`;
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
      srpNoteOrder(data, data.results, 0);
      srp.groups = srpGroupResults(data);
      srp.expanded = new Set();
      srp.openTx = new Set();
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
    // 側欄搜尋框保留在結果頁旁邊：帶上目前的關鍵字，使用者可就地修改再按 Enter
    const side = $('globalSearchInput');
    if (side && document.activeElement !== side) side.value = q;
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
      const nm = searchNameTotal(data);
      a11yAnnounce(searchHasAny(data)
        ? `找到 ${data.total} 處，在 ${srp.groups.length} 部經${nm ? `，經名相符 ${nm} 部` : ''}${srpHasMore(data) ? '，還有更多，頁底可以載入更多' : ''}`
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
    const nmTot = searchNameTotal(d);
    const any = total > 0 || nmTot > 0;
    const stat = any
      ? `<b>${total.toLocaleString()}${plus}</b> 處 · <b>${srp.groups.length.toLocaleString()}</b> 部${nmTot ? ` · 經名相符 <b>${nmTot.toLocaleString()}</b> 部` : ''}`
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
      ${nameHitsMoreHtml(d)}
      <div class="srp-bar" id="srpBar">
        <span class="srp-stat" id="srpStat" role="status"><span class="srp-bar-q">「${escHtml(q)}」</span>${stat}</span>
        <label class="srp-ctl srp-wide"><span class="srp-ctl-l">範圍</span><select id="srpScope" aria-label="搜尋範圍">${srpScopeOptions(srp.folder)}</select></label>
        <span class="srp-wide">${srpSegHtml('data-srp-mode', mode, [['loose', '寬鬆'], ['strict', '精確']], '比對方式：寬鬆會忽略標點、空白與換行')}</span>
        <label class="srp-ctl srp-wide"><span class="srp-ctl-l">排序</span><select id="srpSort" aria-label="排序">${sortOpts}</select></label>
        <span class="srp-wide">${srpSegHtml('data-srp-density', brief ? 'brief' : 'full', [['full', '完整'], ['brief', '精簡']], '片段長度：完整六行、精簡兩行')}</span>
        ${any ? `<button type="button" class="srp-ctl srp-wide srp-allbtn" data-srp-collapse-all aria-pressed="${srp.collapseAll ? 'true' : 'false'}" aria-label="${srp.collapseAll ? '全部展開' : '全部收合'}" title="${srp.collapseAll ? '全部展開' : '全部收合'}">${SRP_ICON.foldAll}</button>` : ''}
        <button type="button" class="srp-ctl srp-narrow" data-srp-sheet aria-haspopup="dialog">${SRP_ICON.sliders}<span>篩選・排序</span></button>
      </div>
      ${myNotesSearchHtml(q)}
      <section class="srp-dict" id="srpDict" hidden></section>
      <div class="srp-list" id="srpList"></div>
      <div class="srp-more-sentinel" id="srpMore" aria-live="off"></div>
    </div>`;
    srpWatchBar();
    if (srp.sheetOpen) srpRenderSheet();
    if (srp.folder !== '__FILENAME_ONLY__') fillSearchDict($('srpDict'), d, searchHiliter(d)); // 辭典詞條（search-dict.js）
    const list = $('srpList');
    if (!any) {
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
    if (!g.items.length) return 1; // 只有經名相符：從頭打開
    let min = Infinity;
    for (const it of g.items) { const n = Number(it.line); if (n < min) min = n; }
    return Number.isFinite(min) ? min : Number(g.items[0] && g.items[0].line);
  }

  /** 經名加書名號；檔名本身已有《》（如 T0251《般若波羅蜜多心經》）就不再包一層，免得念成雙書名號 */
  function srpBook(fileName, raw) {
    const n = String(fileName || '');
    const t = n.includes('《') ? n : `《${n}》`;
    return raw ? t : escHtml(t);
  }

  function srpGroupHtml(g, idx, hil) {
    const k = srp.expanded.has(g.file) ? g.items.length : srpHitsPerGroup();
    const dir = g.file.includes('/') ? g.file.slice(0, g.file.lastIndexOf('/')).split('/').map(folderDisplayName).join(' › ') : '';
    const hits = g.items.slice(0, k).map((it, i) => {
      // 每處上方：品名／卷（伺服器依標題算出），辭典條目用詞目，都沒有才顯示行數
      const where = it.sec || it.headword || `第 ${it.line} 行`;
      // 名稱只放「哪裡」，整段片段當描述：VoiceOver 逐處瀏覽時不必每處都聽完六行（VoiceOver 審計 2026-12-18 M5）
      return `<button type="button" class="srp-hit" data-file="${escHtml(g.file)}" data-line="${escHtml(it.line)}" data-g="${idx}" data-i="${i}" aria-label="${escHtml(where)}" aria-describedby="srpH${idx}_${i}"><span class="srp-meta" title="第 ${escHtml(it.line)} 行">${escHtml(where)}</span><span class="srp-tx" id="srpH${idx}_${i}">${hil(srpTrimSnippet(it.ctx || it.snippet, it.ctx ? it.ctxAt : undefined))}</span></button>`;
    }).join('');
    const rest = g.items.length - k;
    const shut = srpIsCollapsed(g.file);
    const name = escHtml(g.fileName);
    const bk = srpBook(g.fileName);
    // 這部經處數超過每經上限（250）：伺服器只給了前面幾處，標出來並可就地載入本經全部
    const cut = srpFileCut(g.file);
    const cutNote = cut && (rest <= 0 || srp.expanded.has(g.file))
      ? `<div class="srp-cut" role="note"><span>這部經處數很多，只列出前 ${g.items.length.toLocaleString()} 處。</span><button type="button" class="srp-cut-btn" data-srp-file-all="${idx}" aria-label="載入${bk}全部各處">載入本經全部</button></div>` : '';
    // 不給 section 名稱：有名稱就成了地標，結果一多 VoiceOver 地標轉盤會爆量；每部經用 h2 標題分隔即可
    return `<section class="srp-group${shut ? ' shut' : ''}" data-g="${idx}" data-file="${escHtml(g.file)}">
      <header class="srp-gh">
        <button type="button" class="srp-gtog" data-srp-toggle="${idx}" aria-expanded="${shut ? 'false' : 'true'}" aria-controls="srpGb${idx}" aria-label="${shut ? '展開' : '收合'}${bk}">${SRP_ICON.caret}</button>
        <h2 class="srp-gt" id="srpG${idx}">${g.nameHit ? hil(g.fileName) : name}</h2>
        ${g.nameHit ? nameHitBadge(g.main) : ''}
        ${g.items.length ? `<span class="srp-gc">${g.items.length.toLocaleString()}${cut ? '+' : ''} 處</span>` : ''}
        ${dir ? `<span class="srp-gp">${escHtml(dir)}</span>` : ''}
        <button type="button" class="srp-gopen" data-srp-open-file="${idx}" aria-label="打開${bk}，到第一處">打開本經 ›</button>
      </header>
      <div class="srp-gb" id="srpGb${idx}"${shut ? ' hidden' : ''}>
      ${hits}
      ${g.items.length ? '' : `<button type="button" class="srp-hit srp-namehit-row" data-file="${escHtml(g.file)}" data-line="1" data-g="${idx}" data-i="0" data-namehit="1"><span class="srp-tx">${srpHasMore(srp.data) ? '目前列出的經文結果裡沒有這部，' : '經文裡沒有這個詞，'}按這裡打開本經 ›</span></button>`}
      ${rest > 0 ? `<button type="button" class="srp-expand" data-srp-expand="${idx}" aria-label="顯示${bk}其餘 ${rest} 處">顯示這部其餘 ${rest.toLocaleString()}${cut ? '+' : ''} 處 ▾</button>` : ''}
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
    if (btn) { btn.setAttribute('aria-expanded', shut ? 'false' : 'true'); btn.setAttribute('aria-label', `${shut ? '展開' : '收合'}${srpBook(g.fileName, true)}`); }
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
      if (btn && g) { btn.setAttribute('aria-expanded', srp.collapseAll ? 'false' : 'true'); btn.setAttribute('aria-label', `${srp.collapseAll ? '展開' : '收合'}${srpBook(g.fileName, true)}`); }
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
      if (st[i]) srpAddPeek(el);
    });
  }

  // ── 觸控裝置看整段（2026-12-23 使用者要求：手機沒有滑鼠停留）──
  // 手指停在被截掉的片段上滿 0.3 秒，就地展開成和桌機滑鼠停留一樣的整段；上下滑動時照樣計時，
  // 只要時間到的那一刻手指還在同一段裡（2026-12-23 使用者指定）。收回按下面的「收合」：
  // 滑動也算按住，若再按住就收回，讀到一半一滑就會收掉。輕點直接打開經文。
  // 用 touch 事件不用 pointer 事件：瀏覽器一開始捲動就送 pointercancel，touchmove 則會繼續來。
  // 沒用過的人在第一段上方看到一行提示（SRP_HOLD_KEY）。
  // 還沒展開時「展開」鈕只給讀屏軟體（VoiceOver 不方便按住）。展開狀態記在 srp.openTx，回結果頁時還在。
  const SRP_HOLD_MS = 300;
  const SRP_REST_MS = 500; // 已展開的段落：手指停這麼久再放開，當成在讀，不打開經文
  const SRP_HOLD_KEY = 'mdWebview-srp-hold-used';
  let srpHold = null;       // 按住中：{ hit, x, y, timer }
  let srpHeld = false;      // 剛由按住展開：放開手指時的 click 不要打開經文
  function srpHoldStart(e) {
    srpHoldEnd();
    srpHeld = false;
    if (e.touches.length !== 1) return; // 兩指縮放不算
    const hit = e.target.closest && e.target.closest('.srp-hit');
    const tx = hit && hit.querySelector('.srp-tx.clip');
    if (!tx) return;
    const p = e.touches[0];
    const open = tx.classList.contains('open');
    if (!open) hit.classList.add('holding');
    srpHold = { hit, x: p.clientX, y: p.clientY, timer: setTimeout(() => {
      const { x, y } = srpHold;
      srpHoldEnd();
      if (open) { srpHeld = true; return; }
      const at = document.elementFromPoint(x, y);
      if (!at || !hit.contains(at) || !hit.nextElementSibling) return; // 手指已滑出這一段
      srpHeld = true;
      storage.set(SRP_HOLD_KEY, '1');
      const tip = $('srpHoldTip'); if (tip) tip.remove();
      srpTogglePeek(hit.nextElementSibling);
    }, open ? SRP_REST_MS : SRP_HOLD_MS) };
  }
  function srpHoldMove(e) {
    if (!srpHold) return;
    if (e.touches.length !== 1) { srpHoldEnd(); return; }
    srpHold.x = e.touches[0].clientX; srpHold.y = e.touches[0].clientY;
  }
  function srpHoldEnd(e) {
    if (e && srpHeld) setTimeout(() => { srpHeld = false; }, 250);
    if (!srpHold) return;
    clearTimeout(srpHold.timer);
    srpHold.hit.classList.remove('holding');
    srpHold = null;
  }
  function srpHoldTip(hit) {
    if ($('srpHoldTip') || storage.get(SRP_HOLD_KEY, '') === '1') return;
    const sec = hit.closest('.srp-gb');
    if (sec) sec.insertAdjacentHTML('afterbegin', '<p class="srp-hold-tip" id="srpHoldTip" aria-hidden="true">手指停在一段經文上，可就地看更多；輕點直接打開</p>');
  }
  function srpPeekKey(hit) { return `${hit.getAttribute('data-file')}|${hit.getAttribute('data-i')}`; }
  function srpAddPeek(tx) {
    const hit = tx.closest('.srp-hit');
    if (!hit || (hit.nextElementSibling && hit.nextElementSibling.classList.contains('srp-peek'))) return;
    hit.insertAdjacentHTML('afterend', `<button type="button" class="srp-peek" data-srp-peek aria-controls="${tx.id}"><span></span>${SRP_ICON.caret}</button>`);
    srpSetPeek(hit, !!srp.openTx && srp.openTx.has(srpPeekKey(hit)), true);
    srpHoldTip(hit);
  }
  /** instant：重畫時直接回到展開的樣子，不播動畫（捲動位置才對得上）。 */
  function srpSetPeek(hit, open, instant) {
    const tx = hit.querySelector('.srp-tx');
    const btn = hit.nextElementSibling;
    if (open) srpPrepExpand(hit);
    if (instant) tx.style.transition = 'none';
    tx.classList.toggle('open', open);
    if (instant) { void tx.offsetHeight; tx.style.transition = ''; }
    btn.setAttribute('aria-expanded', open ? 'true' : 'false');
    btn.setAttribute('aria-label', `${open ? '收合' : '展開'}上下文，${hit.getAttribute('aria-label') || ''}`);
    btn.firstElementChild.textContent = open ? '收合' : '展開';
  }
  function srpTogglePeek(btn) {
    const hit = btn.previousElementSibling;
    const open = btn.getAttribute('aria-expanded') !== 'true';
    if (!srp.openTx) srp.openTx = new Set();
    if (open) srp.openTx.add(srpPeekKey(hit)); else srp.openTx.delete(srpPeekKey(hit));
    // 收合時這一處的開頭若已捲出上緣，先捲回來，才不會收合後掉到別的地方
    const bar = $('srpBar');
    const gone = !open && bar && hit.getBoundingClientRect().top < bar.getBoundingClientRect().bottom;
    srpSetPeek(hit, open, gone);
    if (gone) hit.scrollIntoView({ block: 'start' });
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
    srpFillBatchCtx();
  }

  /** 記下每部經在伺服器回應裡的位置（第幾頁的 start、那一頁的第幾部），補長上下文時用。 */
  function srpNoteOrder(d, results, start) {
    if (!d.ctxOrder) d.ctxOrder = new Map();
    Array.from(new Set((results || []).map(r => r.file))).forEach((file, at) => {
      if (!d.ctxOrder.has(file)) d.ctxOrder.set(file, { start: start || 0, at });
    });
  }

  /**
   * 伺服器只給前 30 部經長上下文（lib/search-ctx.js）。畫到後面的經時，一次要一批補上再重畫；
   * 拿不到就沿用短片段，捲到下一批時再試。
   */
  async function srpFillBatchCtx() {
    const d = srp.data;
    if (!d || !d.ctxOrder || d.ctxBusy) return;
    const k = srpHitsPerGroup();
    const lacks = (g) => !g.ctxTried && d.ctxOrder.has(g.file) && g.items.slice(0, k).some(it => it.ctx === undefined);
    const first = srp.groups.slice(0, srp.rendered).find(lacks);
    if (!first) return;
    const { start, at } = d.ctxOrder.get(first.file);
    const n = state.searchSort === 'relevance' ? 40 : 1500; // 依經名、處數排時次序打散，一次拿完
    d.ctxBusy = true;
    let ok = false;
    try {
      const res = await fetch(`${srpSearchUrl(d, { start })}&ctxfrom=${at}&ctxn=${n}`);
      if (!res.ok) return;
      const part = (await res.json()).ctx || {};
      if (srp.data !== d) return;
      ok = true;
      first.ctxTried = true; // 伺服器那邊也沒有（檔案剛改過）：不再重要
      srp.groups.forEach((g, i) => {
        const list = part[g.file];
        if (!list) return;
        g.ctxTried = true;
        let changed = false;
        list.forEach(([line, ctx, ctxAt], j) => {
          const it = g.items[j];
          if (it && it.ctx === undefined && Number(it.line) === Number(line)) { it.ctx = ctx; it.ctxAt = ctxAt; changed = true; }
        });
        if (changed && i < srp.rendered) srpRedrawGroup(i);
      });
    } catch (_) {
      // 沿用短片段
    } finally {
      d.ctxBusy = false;
    }
    if (ok) srpFillBatchCtx();
  }

  /** 就地重畫一部經（資料補齊後），焦點留在原來那一處。 */
  function srpRedrawGroup(i) {
    const sec = document.querySelector(`#srpList .srp-group[data-g="${i}"]`);
    if (!sec) return;
    const hadFocus = sec.contains(document.activeElement) ? Array.from(sec.querySelectorAll('.srp-hit')).indexOf(document.activeElement) : -1;
    sec.outerHTML = srpGroupHtml(srp.groups[i], i, searchHiliter(srp.data));
    const fresh = document.querySelector(`#srpList .srp-group[data-g="${i}"]`);
    if (!fresh) return;
    srpMarkClip(fresh);
    if (srp.spy) { fresh.setAttribute('data-spy', '1'); srp.spy.observe(fresh); }
    if (hadFocus >= 0) { const el = fresh.querySelectorAll('.srp-hit')[hadFocus]; if (el) el.focus({ preventScroll: true }); }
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

  /** 側欄結果目錄「還有更多」旁的「載入更多」鈕（跟頁底那顆同一個動作，不用捲到頁底）。 */
  function srpSidebarMoreHtml(d) {
    if (srp.loadingMore) return '<span class="srp-toc-more-busy" role="status"><span class="spinner"></span>正在載入更多…</span>';
    if (!srpHasMore(d)) return '';
    return (srp.loadMoreError ? `<span class="srp-toc-more-err" role="alert">${escHtml(srp.loadMoreError)}</span>` : '')
      + `<button type="button" class="srp-toc-more" data-srp-load-more>${srp.loadMoreError ? '重試載入更多' : '載入更多'}</button>`;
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
    srpRenderSidebarToc();
    const before = srp.groups.length;
    try {
      const start = d.nextStart;
      const res = await fetch(srpSearchUrl(d, { start }));
      if (!res.ok) throw await httpError(res, '載入更多失敗');
      const next = await res.json();
      if (srp.data !== d) return; // 等的時候換了搜尋
      const known = new Set(d.results.map(r => r.file));
      const add = (next.results || []).filter(r => !known.has(r.file));
      srpNoteOrder(d, next.results, start);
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
      srpRenderSidebarToc();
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
      a11yAnnounce(`${srpBook(g.fileName, true)}已列出全部 ${items.length.toLocaleString()} 處${one.capped ? '（單部上限）' : ''}`);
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
    if (!searchHasAny(d)) { box.innerHTML = '<div class="search-status">沒有找到結果</div>'; return; }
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
        `<button type="button" class="srp-toc-item" data-srp-jump="${i}"><span class="srp-toc-t">${escHtml(g.fileName)}</span>${g.items.length ? `<span class="srp-toc-n">${g.items.length.toLocaleString()}${srpFileCut(g.file) ? '+' : ''}</span>` : ''}${g.nameHit ? '<span class="srp-toc-name" title="經名相符">名</span>' : ''}</button>`).join('');
      return (many && k ? `<div class="srp-toc-h">${escHtml(folderDisplayName(k))}</div>` : '') + rows;
    }).join('');
    const nmTot = searchNameTotal(d);
    box.innerHTML = `<div class="search-status">結果目錄：${srp.groups.length.toLocaleString()} 部、${d.results.length.toLocaleString()}${srpHasMore(d) ? '+' : ''} 處${nmTot ? `（經名相符 ${nmTot.toLocaleString()} 部）` : ''}${srpHasMore(d) ? '，還有更多' : ''}${srpSidebarMoreHtml(d)}</div>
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
    a11yAnnounce(`已展開${srpBook(g.fileName, true)}全部 ${g.items.length} 處`);
    srpFillGroupCtx(i);
  }

  /**
   * 全庫搜尋回應裡每部經只有前 3 處帶長上下文 ctx（伺服器瘦身，2026-12 性能審計第 4 項）。
   * 展開某部經時，向伺服器要這部經的各處（帶 ctx），依行號補上，再重畫這一組；拿不到就沿用短片段。
   */
  async function srpFillGroupCtx(i) {
    const d = srp.data;
    const g = srp.groups[i];
    if (!d || !g || !g.items.some(it => it.ctx === undefined)) return;
    if (g._ctxLoading) return;
    g._ctxLoading = true;
    try {
      const res = await fetch(srpSearchUrl(d, { folder: g.file, ctx: true }));
      if (!res.ok) return;
      const one = await res.json();
      if (srp.data !== d || srp.groups[i] !== g) return;
      const byLine = new Map();
      for (const r of (one.results || [])) {
        if (r.file !== g.file || r.ctx === undefined) continue;
        const list = byLine.get(Number(r.line)) || [];
        list.push(r);
        byLine.set(Number(r.line), list);
      }
      let changed = false;
      for (const it of g.items) {
        if (it.ctx !== undefined) continue;
        const list = byLine.get(Number(it.line));
        const hit = list && (list.find(r => r.snippet === it.snippet) || list[0]);
        if (hit) { it.ctx = hit.ctx; it.ctxAt = hit.ctxAt; changed = true; }
      }
      if (!changed || !srp.expanded.has(g.file)) return;
      srpRedrawGroup(i);
    } catch (_) {
      // 沿用短片段
    } finally {
      g._ctxLoading = false;
    }
  }

  /** 從結果頁打開一處：記下位置（回來時還原），並在經文頁頂顯示逐處導覽。 */
  function srpOpenHit(file, line, itemIdx) {
    const content = $('content');
    srp.scrollTop = content ? content.scrollTop : 0;
    srp.lastFocus = { file, line: Number(line) };
    const g = srp.groups.find(x => x.file === file);
    const nameOnly = !!(g && g.nameHit && !g.items.length);
    const lines = g && g.items.length ? g.items.map(it => Number(it.line)) : [Number(line)];
    // 同一行可能有好幾處（長段落）：用點的那一筆的序號，不是該行第一筆
    const i = Number(itemIdx);
    const idx = (Number.isInteger(i) && lines[i] === Number(line)) ? i : Math.max(0, lines.indexOf(Number(line)));
    srp.nav = { file, lines, nameOnly, idx, query: srp.data.query || '', mode: srp.data.mode || state.searchMode || 'loose' };
    srpNavOpen(Number(line));
  }

  async function srpNavOpen(line) {
    const nav = srp.nav; if (!nav) return;
    srp.navOpening = true;
    if (nav.lines[nav.idx] === Number(line)) setJumpOccurrence(line, occurrenceInLine(nav.lines, nav.idx, x => x));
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
      ${nav.nameOnly ? '<span class="srp-nav-pos" aria-live="polite">經名相符</span>' : `<span class="srp-nav-pos" aria-live="polite">第 ${nav.idx + 1}／${n} 處</span>
      <button type="button" class="srp-nav-btn" data-srp-nav="-1" aria-label="上一處"${nav.idx <= 0 ? ' disabled' : ''}>${SRP_ICON.up}</button>
      <button type="button" class="srp-nav-btn" data-srp-nav="1" aria-label="下一處"${nav.idx >= n - 1 ? ' disabled' : ''}>${SRP_ICON.down}</button>`}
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
      // 觸控：手指停在一段上 0.3 秒展開，滑動中也算（srpHoldStart）
      root.addEventListener('touchstart', srpHoldStart, { passive: true });
      root.addEventListener('touchmove', srpHoldMove, { passive: true });
      root.addEventListener('touchend', srpHoldEnd, { passive: true });
      root.addEventListener('touchcancel', srpHoldEnd, { passive: true });
      root.addEventListener('contextmenu', (e) => {
        // Android 按住約半秒會跳選單，把展開打斷
        if (srpHold || srpHeld) e.preventDefault();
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
          list.querySelectorAll('.srp-tx.open').forEach(el => srpPrepExpand(el.closest('.srp-hit'))); // 展開中的不收，只重量高度
          list.querySelectorAll('.srp-tx[data-ck]:not(.open)').forEach(el => { el.removeAttribute('data-ck'); el.classList.remove('clip'); const pk = el.closest('.srp-hit').nextElementSibling; if (pk && pk.classList.contains('srp-peek')) pk.remove(); });
          srpMarkClip(list);
        }, 200);
      });
      root.addEventListener('click', (e) => {
        if (srpHeld) { srpHeld = false; e.preventDefault(); e.stopPropagation(); }
      }, true);
      root.addEventListener('click', (e) => {
        const t = e.target.closest && e.target.closest('.srp-hit,[data-srp-peek],[data-srp-expand],[data-srp-load-more],[data-srp-file-all],[data-srp-folder],[data-srp-close],[data-srp-mode],[data-srp-density],[data-srp-collapse-all],[data-srp-sheet],[data-srp-toggle],[data-srp-open-file],.srp-gh');
        if (!t) return;
        if (t.classList.contains('srp-hit')) { srpOpenHit(t.getAttribute('data-file'), t.getAttribute('data-line'), t.getAttribute('data-i')); return; }
        if (t.hasAttribute('data-srp-peek')) { srpTogglePeek(t); return; }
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
        // J K N P 是單鍵快捷鍵，偏好設定關掉時不作用；↑ ↓ 照常
        if ((k === 'j' || k === 'k' || k === 'n' || k === 'p') && window.MdwGlobalKeys && !window.MdwGlobalKeys.singleKeysEnabled()) return;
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
        if (e.target.closest && e.target.closest('[data-srp-load-more]')) { srpLoadMore(); return; }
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

    return { setSearchSort, srpPushUrl, openSearchView, closeSearchView, srpShowLoading, srpShowError, srpHideNav, setupSearchView, srpResort, highlightSearchTerm, highlightLooseSnippet, nameHitsSidebarHtml, searchHasAny };
  }

  const api = { create };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.MdwSearchView = api;
})(typeof window !== 'undefined' ? window : globalThis);
