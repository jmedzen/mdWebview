/* ================================================================
   mdWebview — 標題列的經名與本篇小卡（title-card.js）

   2026-12-22 方案 B「兩行標題＋小卡」：
   - 桌機、平板：標題列中間第一行是所在目錄、第二行是經名，一直看得到。
   - 手機（≤600）：經名排成兩行，太長時省略中間、保留卷次；目錄在小卡裡。
   - 點經名打開「本篇小卡」：完整經名、讀到幾成、每一層目錄、同目錄上下篇、
     大綱／書籤／對讀／分享。桌機在經名下面展開，手機從底部升起。
   - 標題列底邊一條細線＝這一篇讀到哪裡。
   原 app.js 的 updateActiveFileUI()、syncActivePillRole()、openTocFromPill() 一併搬來。
   首頁、資料夾總覽、聽經、全文搜尋仍由各自的檔案寫 #headerActiveFile（單行、不能點）；
   它們都先經過 goHome() → updateActiveFileUI(null)，所以 .is-doc 會先拿掉。
   拆檔規則見 ARCHITECTURE.md §0.1.1。需要的 app.js 工具由 app.js 以 create(host) 傳進來。
   ================================================================ */
(function (root) {
  'use strict';

  /**
   * 經名拆成「可以省略的前段」與「一定留著的後段」。
   * 後段優先取卷次（第1卷…、卷十五、07_慈明寺），沒有就留最後五個字；短經名不拆。
   * @returns {{ head: string, tail: string }} head + tail 一定等於原字串
   */
  function splitTitle(title) {
    const chars = Array.from(String(title || ''));
    if (chars.length <= 8) return { head: chars.join(''), tail: '' };
    const num = '[\\d一二三四五六七八九十百○〇]+';
    const m = chars.join('').match(new RegExp(`(?:[(（]?第${num}卷.*|[-—－]*卷第?${num}.*|\\d+_[^_]+)$`));
    let n = m ? Array.from(m[0]).length : 5;
    if (n > 12) n = 6;
    if (n >= chars.length) n = 5;
    return { head: chars.slice(0, -n).join(''), tail: chars.slice(-n).join('') };
  }

  /** 檔案路徑 → 每一層目錄 { name, path }，由外到內。 */
  function folderLevels(filePath) {
    const parts = String(filePath || '').replace(/^(?:dict|internal):/, '').split('/').slice(0, -1);
    return parts.map((name, i) => ({ name, path: parts.slice(0, i + 1).join('/') }));
  }

  /** 最多 max 個字放得下時，找出「前段…後段」最長的寫法。fits(text) 由呼叫端量。 */
  function fitMiddle(title, fits) {
    if (fits(title)) return title;
    const { head, tail } = splitTitle(title);
    const h = Array.from(head);
    let lo = 1, hi = h.length;
    while (lo < hi) {
      const mid = (lo + hi + 1) >> 1;
      if (fits(h.slice(0, mid).join('') + '…' + tail)) lo = mid; else hi = mid - 1;
    }
    return h.slice(0, lo).join('') + '…' + tail;
  }

  const BYLINE_RE = /^[\u3400-\u9fff\s　（）()・、]{2,40}(?:譯|撰|述|造|集|著|註|疏|編|說)$/;
  const DYNASTY_RE = /^(?:大唐|大宋|大秦|後漢|東漢|曹魏|姚秦|後秦|前秦|苻秦|西秦|乞伏秦|北涼|元魏|北魏|後魏|西晉|東晉|劉宋|蕭齊|北齊|北周|高齊|宇文周|吳|晉|宋|齊|梁|陳|隋|唐|元|明|清|秦|魏)(?=[\u3400-\u9fff]{3,})/;
  /**
   * 經文開頭幾行裡的譯者、作者，縮成標題列放得下的長度：
   * 「姚秦天竺三藏鳩摩羅什譯」→「鳩摩羅什譯」「後秦釋僧肇撰」→「釋僧肇撰」。找不到回空字串。
   */
  function bylineOf(lines) {
    const line = (lines || []).slice(0, 14).map(s => String(s).trim()).find(s => BYLINE_RE.test(s) && !/[。，「」]/.test(s));
    if (!line) return '';
    let s = line.replace(/奉[\s　]*[詔制敕勅][\s　]*/, '').split(/[\s　]+/).reduceRight((acc, p) => (acc.length > 1 ? acc : p + acc), '');
    s = s.replace(/^.*(?:三藏法師|三藏|法師|沙門|優婆塞|居士|比丘)(?=.{2,})/, '').replace(DYNASTY_RE, '');
    return Array.from(s).length > 1 && Array.from(s).length <= 14 ? s : '';
  }

  /** 標題列的小字：同名的經靠它分辨。「T0235・鳩摩羅什譯」「講記・玅境長老」；都沒有就用所在目錄。 */
  function subLabel({ tag, byline, meta, folder }) {
    const author = meta && meta.author ? String(meta.author).trim() : '';
    if (tag || byline) return [tag, byline || author].filter(Boolean).join('・');
    if (author) return (meta.form || meta.series ? '講記・' : '') + author;
    return folder || '';
  }

  const ICON = {
    down: '<path d="M6 9l6 6 6-6"/>',
    right: '<path d="M9 6l6 6-6 6"/>',
    folder: '<path d="M3 7h6l2 2h10v10H3z"/>',
    close: '<path d="M6 6l12 12M18 6L6 18"/>',
    list: '<path d="M8 6h12M8 12h12M8 18h12M4 6h.01M4 12h.01M4 18h.01"/>',
    mark: '<path d="M19 21l-7-5-7 5V5a2 2 0 0 1 2-2h10a2 2 0 0 1 2 2z"/>',
    split: '<rect x="3" y="4" width="18" height="16" rx="2"/><path d="M12 4v16"/>',
    share: '<path d="M12 3v12M7 8l5-5 5 5"/><path d="M5 13v7h14v-7"/>',
    link: '<path d="M10 13a5 5 0 0 0 7.54.54l3-3a5 5 0 0 0-7.07-7.07l-1.72 1.71"/><path d="M14 11a5 5 0 0 0-7.54-.54l-3 3a5 5 0 0 0 7.07 7.07l1.71-1.71"/>'
  };
  const ico = (k, cls) => `<svg class="tc-ico${cls ? ' ' + cls : ''}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true" focusable="false">${ICON[k]}</svg>`;

  function create(host) {
    const { $, docTitleParts, escHtml, hideSelectionPopup, htmlPagePct, isHtmlPage, isNarrowView, isPhoneOrTablet, onActiveFileChange, onSubChange, openFile, openFolderView, openSidebarTab, openSplitPicker, readerFooterModel, readerFooterShare, revealInFileTree, splitOn, state, toggleBookmark } = host;

    const rt = { path: '', title: '', tag: '', bmTitle: '', open: false, raf: 0, meta: null, sub: '', stale: null, subMo: null, subTimer: 0 };
    const bylines = new Map(); // 檔案 → 譯者那一行（找過沒有的是空字串）
    const baseName = (p) => String(p || '').split('/').pop().replace(/(?:\.md|\.page\.html)$/i, '');
    const phoneMq = root.matchMedia ? root.matchMedia('(max-width: 600px)') : null;
    const isPhoneLayout = () => (phoneMq ? phoneMq.matches : root.innerWidth <= 600);

    // ── 標題列的經名 ──────────────────────────────────────────

    /** 開著經文時，經名是一顆按鈕（打開本篇小卡）；其他頁面只是文字。 */
    function syncActivePillRole(indicator, hasFile) {
      indicator.classList.toggle('is-doc', !!hasFile);
      if (hasFile) {
        const dirs = folderLevels(rt.path).map(d => d.name).join('、');
        indicator.setAttribute('role', 'button');
        indicator.tabIndex = 0;
        indicator.setAttribute('aria-haspopup', 'dialog');
        indicator.setAttribute('aria-expanded', rt.open ? 'true' : 'false');
        indicator.setAttribute('aria-label', `本篇資訊：${rt.title}${dirs ? `，在 ${dirs}` : ''}`);
      } else {
        for (const a of ['role', 'tabindex', 'aria-haspopup', 'aria-expanded', 'aria-label']) indicator.removeAttribute(a);
      }
    }

    function updateActiveFileUI(filePath, meta) {
      const indicator = $('headerActiveFile');
      if (!indicator) return;
      if (rt.open && filePath !== rt.path) closeTitleCard({ restoreFocus: false });

      if (!filePath) {
        rt.path = rt.sub = '';
        indicator.innerHTML = '<span class="active-file-icon">🏠</span><span class="active-file-title">首頁</span>';
        indicator.title = `首頁 (${state.siteName || 'mdWebview'})`;
      } else {
        // Dictionary files are namespaced `dict:…`; strip the prefix for display.
        const isDict = filePath.startsWith('dict:');
        const inner = filePath.startsWith('internal:');
        const displayPath = filePath.replace(/^(?:dict|internal):/, '');
        const t = docTitleParts(meta && meta.title, baseName(displayPath));
        if (filePath !== rt.path) { rt.sub = ''; rt.stale = $('markdownBody') && $('markdownBody').firstElementChild; } // 上一篇的內文還在畫面上，別認成這一篇的
        Object.assign(rt, { path: filePath, title: t.title, tag: t.tag, bmTitle: (meta && meta.title) || '', meta: meta || null });
        const { head, tail } = splitTitle(t.title);
        const dirs = folderLevels(filePath).map(d => d.name);
        if (isDict && !dirs.length) dirs.push('辭典');
        if (inner) dirs.unshift('內部測試');
        indicator.innerHTML = '<span class="active-file-lines">'
          + (dirs.length ? `<span class="active-file-path">${dirs.map(n => `<span>${escHtml(n)}</span>`).join('<i>›</i>')}</span>` : '')
          + `<span class="active-file-title"><span class="aft-head">${escHtml(head)}</span>${tail ? `<span class="aft-tail">${escHtml(tail)}</span>` : ''}</span>`
          + `<span class="active-file-two">${escHtml(t.title)}</span><span class="active-file-sub">${escHtml(rt.sub)}</span></span>`
          + ico('down', 'active-file-more');
        indicator.title = `當前${isDict ? '辭典' : '經論'}: ${displayPath}`;
      }
      syncActivePillRole(indicator, !!filePath);
      fitPhoneTitle();
      scheduleProgress();
      onActiveFileChange(!!filePath);
      refreshSub();
    }

    // ── 對讀時的小字：編號・譯者 ──────────────────────────────

    /** 經文開頭幾段的文字，一行一筆；還沒畫出來、或大檔沒載入開頭時回 null。 */
    function openingLines(box) {
      const first = box && (box.querySelector('section.chunk') ? box.querySelector('section.chunk[data-from="0"]') : box);
      if (!first || !first.textContent.trim()) return null;
      const out = [];
      for (const el of first.querySelectorAll('p, h1, h2, h3')) {
        if (el.closest('.doc-meta')) continue;
        const copy = el.cloneNode(true);
        for (const br of copy.querySelectorAll('br')) br.replaceWith('\n');
        out.push(...copy.textContent.split('\n').map(s => s.trim()).filter(s => s && !s.startsWith('//')));
        if (out.length > 14) break;
      }
      return out;
    }

    function setSub() {
      const folder = folderLevels(rt.path).map(d => d.name).pop() || '';
      const sub = rt.path ? subLabel({ tag: rt.tag, byline: bylines.get(rt.path) || '', meta: rt.meta, folder }) : '';
      const el = document.querySelector('#headerActiveFile .active-file-sub');
      if (el) el.textContent = sub;
      if (sub === rt.sub) return;
      rt.sub = sub;
      onSubChange();
    }

    /** 只在對讀時做：先寫編號，經文畫出來後補上譯者。 */
    function refreshSub() {
      if (rt.subMo) { rt.subMo.disconnect(); rt.subMo = null; }
      clearTimeout(rt.subTimer);
      if (!splitOn() || !rt.path) return;
      setSub();
      const path = rt.path;
      if (bylines.has(path) || /^(?:dict|internal):/.test(path) || isHtmlPage(path)) return;
      const body = $('markdownBody');
      const take = (lines) => {
        if (rt.subMo) { rt.subMo.disconnect(); rt.subMo = null; }
        clearTimeout(rt.subTimer);
        bylines.set(path, bylineOf(lines));
        if (rt.path === path) setSub();
      };
      const look = () => { const l = state.currentFile === path && rt.meta && body.firstElementChild !== rt.stale ? openingLines(body) : null; if (l) take(l); return !!l; };
      if (!body || look()) return;
      rt.subMo = new root.MutationObserver(look);
      rt.subMo.observe(body, { childList: true, subtree: true });
      // 大檔從中間打開時沒有載入開頭：另外要第一段
      rt.subTimer = setTimeout(async () => {
        if (rt.path !== path || !body.querySelector('section.chunk')) return;
        try {
          const res = await root.fetch(`/api/render-chunk?path=${encodeURIComponent(path)}&from=0&to=0`);
          if (!res.ok) return;
          const doc = new root.DOMParser().parseFromString(await res.text(), 'text/html');
          if (rt.path === path && !bylines.has(path)) take(openingLines(doc.body) || []);
        } catch (_) { /* 斷線就只顯示編號 */ }
      }, 2500);
    }

    /** 手機兩行經名：放不下就省略中間，卷次留著。CSS 只會從尾巴截，所以要量。 */
    function fitPhoneTitle() {
      const el = document.querySelector('#headerActiveFile .active-file-two');
      if (!el || !rt.path || !el.clientWidth) return;
      const max = parseFloat(root.getComputedStyle(el).lineHeight) * 2 + 2;
      const text = fitMiddle(rt.title, (s) => { el.textContent = s; return el.scrollHeight <= max; });
      el.textContent = text;
    }

    // ── 讀到幾成 ──────────────────────────────────────────────

    /** 和歷程記錄同一個算法（app.js saveReadProgress）：捲動位置佔全篇的比例。 */
    function readPct() {
      if (state.loadError && state.loadError === rt.path) return 0; // 沒讀到內容，畫面上是錯誤說明
      const inPage = htmlPagePct(); // 互動網頁在內嵌頁裡自己捲動
      if (inPage !== null) return inPage;
      const c = $('content');
      if (!c) return 0;
      const max = c.scrollHeight - c.clientHeight;
      return max > 0 ? Math.round(Math.min(1, Math.max(0, c.scrollTop / max)) * 100) : 100;
    }
    function scheduleProgress() {
      if (rt.raf) return;
      rt.raf = root.requestAnimationFrame(() => {
        rt.raf = 0;
        const pct = rt.path && state.currentFile ? readPct() : 0;
        // 只設在用到的兩個元素上；設在 <html> 會讓整篇經文每次捲動都重算樣式
        for (const el of [$('appHeader'), $('splitBarA'), rt.open && $('titleCard')]) if (el) el.style.setProperty('--read-pct', pct + '%');
        const label = rt.open && document.querySelector('#titleCard .tc-pct');
        if (label) label.textContent = `讀到 ${pct}%`;
      });
    }

    // ── 本篇小卡 ──────────────────────────────────────────────

    // 科判系列的側欄沒有「大綱」分頁，改開「科判」（kepan-sidebar.js setTabMode）
    const hasKepan = () => document.body.classList.contains('has-kepan');
    const isBookmarked = () => (state.bookmarks || []).some(b => b.filePath === rt.path);

    function cardHtml() {
      const inner = rt.path.startsWith('internal:'); // 內部測試文章：不在檔案樹裡，也沒有書籤與對讀
      const isDict = inner || rt.path.startsWith('dict:');
      const levels = folderLevels(rt.path);
      const model = isDict ? null : readerFooterModel(rt.path);
      const nb = (path, label) => path
        ? `<button type="button" class="tc-nb" data-tc-open="${escHtml(path)}"><small>${label}</small><span>${escHtml(baseName(path))}</span></button>`
        : `<button type="button" class="tc-nb" disabled><small>${label}</small><span>沒有了</span></button>`;
      const share = isPhoneOrTablet() && !!(root.navigator && root.navigator.share);
      const on = isBookmarked();
      const span = hasKepan() && root.MdwKepan && root.MdwKepan.spanText ? root.MdwKepan.spanText() : ''; // 本篇從哪一科講到哪一科
      return '<button type="button" class="tc-grab" data-tc="close" aria-label="收起"><span></span></button>'
        + `<div class="tc-head"><h2 class="tc-title" id="titleCardName">${escHtml(rt.title)}${rt.tag ? ` <small>${escHtml(rt.tag)}</small>` : ''}</h2>`
        + `<button type="button" class="tc-close" data-tc="close" aria-label="關閉">${ico('close')}</button></div>`
        + `<div class="tc-prog"><i aria-hidden="true"></i><span class="tc-pct">讀到 ${readPct()}%</span></div>`
        + (span ? `<p class="tc-span">${escHtml(span)}</p>` : '')
        + (levels.length ? '<h3 class="tc-h">所在目錄</h3><ul class="tc-levels">'
          + levels.map((d, i) => `<li style="--d:${Math.min(i, 5)}">` + (isDict
            ? `<span class="tc-level">${ico('folder')}<span>${escHtml(d.name)}</span></span>`
            : `<button type="button" class="tc-level" data-tc-folder="${escHtml(d.path)}" title="打開「${escHtml(d.name)}」資料夾總覽">${ico('folder')}<span>${escHtml(d.name)}</span>${ico('right', 'tc-go')}</button>`) + '</li>').join('')
          // 電腦版頁頂不再放路徑，「在檔案樹中定位」改在這裡
          + (isDict || isNarrowView() ? '' : `<li style="--d:${Math.min(levels.length, 5)}"><button type="button" class="tc-level" data-tc="locate">${ico('list')}<span>在檔案樹中找到這一篇</span></button></li>`) + '</ul>' : '')
        + (model && !model.isIndex ? `<h3 class="tc-h">同一目錄，第 ${model.index + 1}／${model.total} 篇</h3><div class="tc-nbs">${nb(model.prev, '上一篇')}${nb(model.next, '下一篇')}</div>` : '')
        + '<div class="tc-acts">'
        + (isHtmlPage(rt.path) ? '' : `<button type="button" data-tc="toc">${ico('list')}<span>${hasKepan() ? '科判' : '本頁大綱'}</span></button>`)
        + (inner ? '' : `<button type="button" data-tc="mark" aria-pressed="${on}">${ico('mark')}<span>${on ? '已加書籤' : '加書籤'}</span></button>`
        + `<button type="button" data-tc="split">${ico('split')}<span>${splitOn() ? '換一篇' : '對讀'}</span></button>`)
        + `<button type="button" data-tc="share">${ico(share ? 'share' : 'link')}<span>${share ? '分享' : '複製連結'}</span></button></div>`;
    }

    /** 桌機：小卡對齊經名正中，左右不超出視窗。手機由 CSS 貼底。 */
    function placeCard() {
      const pill = $('headerActiveFile'), card = $('titleCard');
      if (!pill || !card) return;
      const r = pill.getBoundingClientRect();
      const w = card.offsetWidth, vw = document.documentElement.clientWidth;
      card.style.setProperty('--tc-left', Math.round(Math.max(12, Math.min(vw - w - 12, r.left + r.width / 2 - w / 2))) + 'px');
      card.style.setProperty('--tc-top', Math.round(r.bottom + 6) + 'px');
    }

    function openTitleCard() {
      const overlay = $('titleCardOverlay'), card = $('titleCard'), pill = $('headerActiveFile');
      if (!overlay || !card || !rt.path || !state.currentFile) return;
      // 選字小選單會蓋在小卡上面：先取消選取，再收起它
      const sel = root.getSelection && root.getSelection();
      if (sel) sel.removeAllRanges();
      hideSelectionPopup();
      card.innerHTML = cardHtml();
      rt.open = true;
      overlay.hidden = false;
      if (pill) pill.setAttribute('aria-expanded', 'true');
      if (!isPhoneLayout()) placeCard();
      card.scrollTop = 0;
      scheduleProgress();
      // 等 app.js 的對話框管理記下「從哪裡打開」再移焦點，關掉時才回得到經名
      setTimeout(() => { if (rt.open) card.focus({ preventScroll: true }); }, 0);
    }

    function closeTitleCard({ restoreFocus = true } = {}) {
      const overlay = $('titleCardOverlay'), pill = $('headerActiveFile');
      if (!rt.open || !overlay) return;
      rt.open = false;
      overlay.hidden = true;
      if (pill && pill.hasAttribute('aria-expanded')) pill.setAttribute('aria-expanded', 'false');
      if (restoreFocus && pill) pill.focus({ preventScroll: true });
    }

    /** 和頁頂路徑一樣：打開資料夾總覽，並在檔案樹定位；手機不主動打開側欄。 */
    async function openFolder(path) {
      closeTitleCard({ restoreFocus: false });
      await openFolderView(path);
      revealInFileTree(path, { openSidebar: !isNarrowView() });
    }

    function onCardClick(e) {
      const folder = e.target.closest('[data-tc-folder]');
      if (folder) { openFolder(folder.getAttribute('data-tc-folder')); return; }
      const doc = e.target.closest('[data-tc-open]');
      if (doc) { closeTitleCard({ restoreFocus: false }); openFile(doc.getAttribute('data-tc-open')); return; }
      const btn = e.target.closest('[data-tc]');
      if (!btn) return;
      const act = btn.getAttribute('data-tc');
      if (act === 'close') closeTitleCard();
      else if (act === 'toc') { closeTitleCard({ restoreFocus: false }); openSidebarTab(hasKepan() ? 'kepan' : 'toc'); }
      else if (act === 'locate') { closeTitleCard({ restoreFocus: false }); revealInFileTree(rt.path); }
      else if (act === 'split') { closeTitleCard(); openSplitPicker(); }
      else if (act === 'share') readerFooterShare(rt.path);
      else if (act === 'mark') {
        toggleBookmark(rt.path, rt.bmTitle || baseName(rt.path));
        const on = isBookmarked();
        btn.setAttribute('aria-pressed', on ? 'true' : 'false');
        btn.querySelector('span').textContent = on ? '已加書籤' : '加書籤';
      }
    }

    function setupTitleCard() {
      const pill = $('headerActiveFile'), overlay = $('titleCardOverlay'), card = $('titleCard'), content = $('content');
      if (!pill || !overlay || !card) return;
      pill.addEventListener('click', openTitleCard);
      pill.addEventListener('keydown', (e) => {
        if (e.target === pill && rt.path && (e.key === 'Enter' || e.key === ' ')) { e.preventDefault(); openTitleCard(); }
      });
      // 點小卡以外（含標題列）就收起
      overlay.addEventListener('click', (e) => { if (e.target === overlay) closeTitleCard(); });
      card.addEventListener('click', onCardClick);
      document.addEventListener('keydown', (e) => {
        if (!rt.open || e.key !== 'Escape' || e.defaultPrevented || e.isComposing || e.keyCode === 229) return;
        e.preventDefault();
        closeTitleCard();
      });
      // 手機：從拉把或經名往下滑收起（和偏好設定的底部面板一樣）
      let startY = null;
      card.addEventListener('touchstart', (e) => {
        startY = e.target.closest('.tc-grab, .tc-head') && e.touches.length === 1 ? e.touches[0].clientY : null;
      }, { passive: true });
      card.addEventListener('touchend', (e) => {
        const t = e.changedTouches && e.changedTouches[0];
        if (startY !== null && t && t.clientY - startY > 60 && isPhoneLayout()) closeTitleCard();
        startY = null;
      }, { passive: true });

      if (content) content.addEventListener('scroll', scheduleProgress, { passive: true });
      root.addEventListener('resize', () => { fitPhoneTitle(); if (rt.open && !isPhoneLayout()) placeCard(); scheduleProgress(); });
      // 標題列寬度變了（按鈕出現、消失）或字型載好，重新量兩行經名；內文變長變短，重算讀到幾成
      if (typeof root.ResizeObserver === 'function') {
        new root.ResizeObserver(() => fitPhoneTitle()).observe(pill);
        const wrapper = $('contentWrapper');
        if (wrapper) new root.ResizeObserver(scheduleProgress).observe(wrapper);
      }
      if (document.fonts && document.fonts.ready) document.fonts.ready.then(fitPhoneTitle);
    }

    /** 對讀的選單、側欄要寫的經名與小字。 */
    const info = () => ({ title: rt.path ? rt.title : '', sub: rt.sub });

    return { info, refreshSub, updateActiveFileUI, syncActivePillRole, openTitleCard, closeTitleCard, setupTitleCard, refreshProgress: scheduleProgress };
  }

  const api = { create, splitTitle, folderLevels, fitMiddle, bylineOf, subLabel };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.MdwTitleCard = api;
})(typeof window !== 'undefined' ? window : globalThis);
