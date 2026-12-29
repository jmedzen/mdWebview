/* ================================================================
   mdWebview — 卷終頁尾（reader-footer.js）

   原 app.js §17f：每篇經文讀到最後的卷終尾題、回向偈、「接著讀」下一篇、上一篇／本部目錄、
   聽這篇、我的筆記、分享、回頂部；收起作者在檔尾手寫的前一篇／目錄／後一篇。
   拆檔規則見 ARCHITECTURE.md §0.1.1。需要的 app.js 工具由 app.js 第一次用到時
   以 create(host) 傳進來（host 列在下方 const {...} = host）。
   ================================================================ */
(function (root) {
  'use strict';

  function create(host) {
    const { $, HL, appConfig, currentPageShareUrl, escHtml, fallbackCopy, folderDisplayName, folderFmtTime, folderIndexName, folderNode, highlightsOf, isPhoneOrTablet, libraryUi, log, notesPanelAllowed, openFile, openFolderView, openLibrary, openRandomScripture, openSidePanel, saveLibraryPrefs, showToast, smoothBehavior, state, toggleBookmark, ttsSetStartMode, ttsStartFromLine, wikilinkIndex, fillRelated } = host;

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
  const rfName = (p) => String(p || '').split('/').pop().replace(/(?:\.md|\.page\.html)$/i, '');

  /** wikilink 的導覽字：去掉箭頭與空白（講記常寫「← 前一篇」「後一篇 →」）。 */
  function manualNavLabel(a) {
    return MANUAL_NAV_LABELS[String(a.textContent || '').replace(/[←→‹›«»<>\s]/g, '')] || '';
  }

  /** 這一段是否只由「前一篇／目錄／後一篇」wikilink 與分隔符（·、｜、—）組成。 */
  function isManualNavPara(p) {
    const links = Array.from(p.querySelectorAll('a.wikilink'));
    if (!links.length || links.some(a => !manualNavLabel(a))) return false;
    let rest = p.textContent;
    for (const a of links) rest = rest.replace(a.textContent, '');
    return !/[^\s·・|｜、,，—–-]/.test(rest);
  }

  /**
   * 檔尾手寫導覽：最後幾個段落裡，只由「前一篇／目錄／後一篇」wikilink 與分隔符組成的那一段。
   * 找到就加 class（有頁尾時 CSS 收起），連同緊接在前的分隔線；目標記在 readerFooterRt.manual。
   */
  function markManualDocNav(container) {
    try {
      if (!container || !state.currentFile || /^(?:dict|internal):/.test(state.currentFile)) return;
      const kids = Array.from(container.children).filter(el => !/^(SCRIPT|STYLE)$/.test(el.tagName) && !el.classList.contains('chunk-spacer'));
      const tail = kids.slice(-3);
      // 檔首也常有同樣一行（UI/UX 報告第 1 項）：手機上收起，讓正文早一點出來（桌機照舊顯示）
      for (const p of kids.slice(0, 2)) if (p.tagName === 'P' && isManualNavPara(p)) p.classList.add('doc-manual-nav-head');
      let found = null;
      for (const p of tail) {
        if (p.tagName !== 'P' || !isManualNavPara(p)) continue;
        const nav = {};
        for (const a of p.querySelectorAll('a.wikilink')) {
          const f = (a.getAttribute('data-wikilink-file') || '').trim().replace(/\.md$/i, '');
          const path = f && (wikilinkIndex.get(f) || wikilinkIndex.get(f.toLowerCase()));
          if (path) nav[manualNavLabel(a)] = path;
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
      log.error('檔尾手寫導覽判讀失敗', err);
    }
  }

  /** 這一篇所在資料夾（只看這一層）的經文，不含手作總目錄。 */
  function readerFooterSiblings(filePath) {
    if (!filePath || /^(?:dict|internal):/.test(filePath) || !Array.isArray(state.treeData)) return null;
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
    return { dir: sib.dir, node: sib.node, total: sib.files.length, index: sib.i, prev, next, nextIdx, toc: known(m && m.toc), isIndex };
  }

  /** 鍵盤 Alt PageUp／PageDown：開上一篇／下一篇（和頁尾按鈕同一個目標）。沒有就提示。 */
  function goAdjacentDoc(step) {
    if (!state.currentFile) return false;
    const model = readerFooterModel(state.currentFile);
    const target = model && (step < 0 ? model.prev : model.next);
    if (!target) {
      showToast(step < 0 ? '這已經是第一篇' : '這已經是最後一篇', 'info');
      return false;
    }
    openFile(target);
    return true;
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
      if (root.MdwHtmlPage && root.MdwHtmlPage.isPage(model.next)) meta.push('互動網頁');
      else if (size) meta.push(folderFmtTime(size));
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
    // 相關經論：本經、講記、註疏、異譯（sutra-names.js；資料回來才填）
    html += '<div class="rf-texts"></div>';
    // 最後一行：相關網站（related-sites.js；與首頁頁尾同一份後台設定）
    if (root.MdwRelatedSites) html += root.MdwRelatedSites.html(appConfig.relatedSites, 'rf-related');
    el.innerHTML = html;
    el.hidden = false;
    if (wrapper) wrapper.classList.add('has-reader-footer');
    updateReaderFooterFav(filePath);
    fillRelated(el.querySelector('.rf-texts'), filePath, 'rt-footer');
  }

  /** 分享本篇：手機、平板用系統分享；桌機複製短連結。 */
  function readerFooterShare(filePath) {
    const url = currentPageShareUrl({ origin: location.origin, pathname: location.pathname, search: '' }, filePath);
    const title = `${rfName(filePath)} — ${state.siteName}`;
    const done = () => showToast('🔗 已複製經文連結至剪貼簿', 'success');
    if (isPhoneOrTablet() && navigator.share) {
      navigator.share({ title, url }).catch(err => {
        if (err && err.name === 'AbortError') return; // 使用者自己關掉
        if (fallbackCopy(url)) done(); else showToast('分享沒有成功，請再試一次', 'error');
      });
      return;
    }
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
      toggleBookmark(fp, (t && (t.dataset.bmTitle ?? t.textContent).trim()) || rfName(fp));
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

  /**
   * 浮動的「回到頂部」（原 app.js 的 Back to top，2026-12 搬來）：#content 往下捲超過 400px 才出現。
   * 按鈕不放在 #contentWrapper 裡（index.html），所以經文和全文搜尋結果頁（/?search=）共用同一顆；
   * 首頁、聽經目錄、資料夾總覽不顯示（和以前一樣）。
   */
  function backToTopApplies() {
    if (document.body.classList.contains('search-view-open')) return true;
    const wrapper = $('contentWrapper');
    return !!wrapper && wrapper.style.display !== 'none';
  }
  function setupBackToTop(contentEl, backToTop) {
    if (!contentEl || !backToTop) return;
    let rafPending = false;
    contentEl.addEventListener('scroll', () => {
      if (rafPending) return;
      rafPending = true;
      requestAnimationFrame(() => {
        backToTop.classList.toggle('visible', contentEl.scrollTop > 400 && backToTopApplies());
        rafPending = false;
      });
    });
    backToTop.addEventListener('click', () => {
      contentEl.scrollTo({ top: 0, behavior: smoothBehavior() });
    });
  }

  /** 綁定頁尾點擊與回到頂部；頁尾在畫面上時藏起浮動的「回到頂部」，免得兩顆、也不壓字。 */
  function setupReaderFooter(contentEl, backToTop) {
    setupBackToTop(contentEl, backToTop);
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

    return { goAdjacentDoc, readerFooterModel, readerFooterShare, markManualDocNav, refreshReaderFooter, renderReaderFooter, updateReaderFooterFav, setupReaderFooter };
  }

  const api = { create };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.MdwReaderFooter = api;
})(typeof window !== 'undefined' ? window : globalThis);
