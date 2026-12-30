/* ================================================================
   mdWebview — 頁內搜尋（Ctrl+F）（page-search.js）

   原 app.js §11：在目前這篇裡找字、反白、上一個／下一個；大檔虛擬捲動時改問伺服器。
   段號（36-091，block-ids.js）畫在段首、不是內文的字：輸入段號時另外比對 .para-no 標記（2026-12-29），
   只打段的號碼（055、55）或打到一半（36-0）也算，規則在 block-ids.js 的 noRank；標亮用 .para-no-hit。
   拆檔規則見 ARCHITECTURE.md §0.1.1。需要的 app.js 工具由 app.js 第一次用到時
   以 create(host) 傳進來（host 列在下方 const {...} = host）。
   ================================================================ */
(function (root) {
  'use strict';

  function create(host) {
    const { centerNextJump, isNarrowView, isVirtualMode, occurrenceInLine, s2tQueryEnabled, safeScrollToElement, scrollToLineVirtual, setJumpOccurrence, showToast, state, updateSidebarBackdrop, variantsParam } = host;
    const $ = (id) => document.getElementById(id);
    const $$ = (sel, r) => (r || document).querySelectorAll(sel);


  let pageSearchAbortController = null;

  function openPageSearch() {
    const bar = $('pageSearchBar');
    bar.classList.add('visible');
    const input = $('pageSearchInput');
    input.focus();
    input.select();
  }

  function closePageSearch() {
    if (pageSearchAbortController) {
      pageSearchAbortController.abort();
      pageSearchAbortController = null;
    }
    const bar = $('pageSearchBar');
    const hadFocus = bar.contains(document.activeElement);
    bar.classList.remove('visible');
    // 焦點原本在搜尋框裡：送回頁內搜尋按鈕，免得鍵盤與 VoiceOver 的位置掉回頁首
    if (hadFocus) $('headerPageSearchBtn')?.focus({ preventScroll: true });
    clearPageHighlights();
    $('pageSearchCount').textContent = '';
    $('pageSearchInput').value = '';
    state.pageSearchMatches = [];
    state.pageSearchIndex = -1;
  }

  /**
   * 使用者點了 ctl（搜尋框以外的按鈕）：收起右上角的搜尋框。
   * 頁內搜尋列：ctl 不在搜尋列、放大鏡、閱讀區裡就關。
   * 手機／iPad 的搜尋抽屜：ctl 不在側欄、放大鏡、漢堡鈕上就收起抽屜（漢堡鈕自己會切換）。
   */
  function dismissHeaderSearchFor(ctl) {
    if (!ctl || !ctl.closest) return;
    if (ctl.closest('#pageSearchBar, #headerPageSearchBtn')) return;
    const bar = $('pageSearchBar');
    if (bar && bar.classList.contains('visible') && !ctl.closest('#content')) {
      closePageSearch();
    }
    const sidebar = $('sidebar');
    if (isNarrowView() && sidebar && !sidebar.classList.contains('collapsed') &&
        state.sidebarTab === 'search' && !ctl.closest('#sidebar, #sidebarToggle')) {
      sidebar.classList.add('collapsed');
      state.sidebarCollapsed = true;
      updateSidebarBackdrop();
    }
  }

  async function doPageSearch(query, quiet = false) {
    clearPageHighlights();
    state.pageSearchMatches = [];
    state.pageSearchIndex = -1;
    state.pageSearchQuery = null;

    const q = (query || '').trim();

    if (!q || q.length === 0) {
      if (pageSearchAbortController) {
        pageSearchAbortController.abort();
        pageSearchAbortController = null;
      }
      $('pageSearchCount').textContent = '';
      return;
    }

    if (isVirtualMode()) {
      await doPageSearchVirtual(q, quiet);
      return;
    }

    const body = $('markdownBody');
    if (!body || !body.textContent) return;

    // 字組比對：畫面上的簡體字與輸入的繁／簡字都屬同一字組
    // 輸入的是段號：就是那個號碼的段排第一，接著是這樣開頭的各段，內文裡有這些數字的地方排在後面
    const matches = [...paraNoHits(body, window.MdwBlockIds.parseNo(q)), ...highlightTextNodes(body, q, s2tQueryEnabled())];
    state.pageSearchMatches = matches;

    if (matches.length > 0) {
      state.pageSearchIndex = 0;
      matches[0].classList.add('active');
      safeScrollToElement(matches[0], $('content'), 'center');
    } else if (!quiet) {
      showToast(`未找到符合「${q}」的內容`, 'warning');
    }

    $('pageSearchCount').textContent = matches.length > 0 ? `1/${matches.length}` : '0/0';
  }

  // Server-side in-page search for virtualized files: covers the whole document
  // (not just the ~7 mounted chunks). Returns matches [{ line, entryIndex, headword, snippet, no? }]
  // (no: the hit is the paragraph number drawn at the start of that line, not text).
  async function doPageSearchVirtual(query, quiet) {
    const v = state.virtual;
    if (!v) return;
    state.pageSearchQuery = query;
    if (pageSearchAbortController) {
      pageSearchAbortController.abort();
    }
    pageSearchAbortController = new AbortController();
    const signal = pageSearchAbortController.signal;
    try {
      const res = await fetch(`${root.MdwInternal ? root.MdwInternal.api('search-file', v.filePath) : '/api/search-file'}?path=${encodeURIComponent(v.filePath)}&q=${encodeURIComponent(query)}&variants=${variantsParam()}`, { signal });
      if (!res.ok) {
        const info = await res.json().catch(() => null); // 字句太長時伺服器會說明原因
        throw new Error((info && info.code === 'QUERY_TOO_LONG' && info.error) || 'HTTP ' + res.status);
      }
      const data = await res.json();
      if (signal.aborted) return;
      const matches = Array.isArray(data.matches) ? data.matches : [];
      state.pageSearchMatches = matches;
      state.pageSearchIndex = -1;
      if (matches.length > 0) {
        state.pageSearchIndex = 0;
        const m = matches[0];
        await jumpToVirtualMatch(m, query);
        if (signal.aborted) return;
        $('pageSearchCount').textContent = `1/${matches.length}`;
      } else {
        if (!quiet) showToast(`未找到符合「${query}」的內容`, 'warning');
        $('pageSearchCount').textContent = '0/0';
      }
    } catch (err) {
      if (err.name === 'AbortError') return;
      state.pageSearchMatches = [];
      showToast('本頁搜尋失敗：' + err.message, 'error');
      $('pageSearchCount').textContent = '';
    }
  }

  /** 大檔：跳到這一筆。段號沒有字可以反白，跳到那一行（置中）後標亮號碼。 */
  async function jumpToVirtualMatch(m, query) {
    clearParaNoHits();
    if (!m.no) return scrollToLineVirtual(m.line, query);
    centerNextJump();
    await scrollToLineVirtual(m.line, null);
    if (state.pageSearchMatches[state.pageSearchIndex] !== m) return; // 等載入時已換字、換下一處或關掉搜尋
    const body = $('markdownBody');
    const hits = (body ? paraNoHits(body, window.MdwBlockIds.parseNo(query)) : []).filter(el => el.getAttribute('data-no') === m.no);
    const anchor = document.getElementById('L' + m.line);
    const here = (anchor && hits.find(el => anchor.compareDocumentPosition(el) & Node.DOCUMENT_POSITION_FOLLOWING)) || hits[0];
    if (here) here.classList.add('active');
  }

  /** 標亮畫面上符合的段號標記（只加樣式，不動內文），回傳標記，就是那個號碼的在前；typed 空字串時回空陣列。 */
  function paraNoHits(body, typed) {
    if (!typed) return [];
    const rank = el => window.MdwBlockIds.noRank(el.getAttribute('data-no'), typed);
    const hits = [...$$('.para-no', body)].filter(el => rank(el) >= 0);
    hits.forEach(el => el.classList.add('para-no-hit'));
    return hits.sort((a, b) => rank(a) - rank(b));
  }

  function clearParaNoHits() {
    const body = $('markdownBody');
    if (body) $$('.para-no-hit', body).forEach(el => el.classList.remove('para-no-hit', 'active'));
  }

  function navigatePageSearch(direction) {
    const matches = state.pageSearchMatches;
    if (matches.length === 0) return;

    if (isVirtualMode()) {
      state.pageSearchIndex += direction;
      if (state.pageSearchIndex >= matches.length) {
        state.pageSearchIndex = 0;
        showToast('ℹ️ 已搜尋至文末，回到第 1 筆結果', 'info');
      }
      if (state.pageSearchIndex < 0) state.pageSearchIndex = matches.length - 1;
      const m = matches[state.pageSearchIndex];
      // 同一行（長段落）裡的第幾處：伺服器每處給一筆，同一行會連續好幾筆（段號不是內文的字，不算在內）
      if (!m.no) setJumpOccurrence(m.line, occurrenceInLine(matches, state.pageSearchIndex, x => (x.no ? 0 : x.line)));
      jumpToVirtualMatch(m, state.pageSearchQuery || null);
      $('pageSearchCount').textContent = `${state.pageSearchIndex + 1}/${matches.length}`;
      return;
    }

    // Remove current active
    if (state.pageSearchIndex >= 0 && state.pageSearchIndex < matches.length) {
      matches[state.pageSearchIndex].classList.remove('active');
    }

    // Move index
    state.pageSearchIndex += direction;
    if (state.pageSearchIndex >= matches.length) {
      state.pageSearchIndex = 0;
      showToast('ℹ️ 已搜尋至文末，回到第 1 筆結果', 'info');
    }
    if (state.pageSearchIndex < 0) state.pageSearchIndex = matches.length - 1;

    // Set new active
    matches[state.pageSearchIndex].classList.add('active');
    safeScrollToElement(matches[state.pageSearchIndex], $('content'), 'center');

    $('pageSearchCount').textContent = `${state.pageSearchIndex + 1}/${matches.length}`;
  }

  // ── 對讀用（split-search.js）：找哪幾篇、合計與提示由它管 ──
  /** 找字並跳到第一處，不出提示；回傳幾處。 */
  async function findQuiet(q) {
    await doPageSearch(q, true);
    return state.pageSearchMatches.length;
  }
  /** 跳到第 i 處（0 起算）。 */
  function goToMatch(i) {
    const n = state.pageSearchMatches.length;
    if (i < 0 || i >= n) return;
    if (!isVirtualMode() && state.pageSearchIndex >= 0) state.pageSearchMatches[state.pageSearchIndex].classList.remove('active');
    state.pageSearchIndex = i - 1;
    navigatePageSearch(1);
  }
  function clearFind() {
    if (pageSearchAbortController) { pageSearchAbortController.abort(); pageSearchAbortController = null; }
    clearPageHighlights();
  }

  function highlightTextNodes(root, query, variants) {
    const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT, null);
    const textNodes = [];
    while (walker.nextNode()) {
      textNodes.push(walker.currentNode);
    }

    const matches = [];
    // 字組比對：兩邊都換成字組代表字（fold 不改變長度，位置可直接對應原文）
    const sv = variants ? window.mdSearchVariants : null;
    const norm = (s) => (sv ? sv.fold(s.toLowerCase()) : s.toLowerCase());
    const lowerQuery = norm(query);

    for (const textNode of textNodes) {
      const text = textNode.textContent;
      const lowerText = norm(text);

      // Find all match positions
      const positions = [];
      let searchStart = 0;
      while (true) {
        const idx = lowerText.indexOf(lowerQuery, searchStart);
        if (idx === -1) break;
        positions.push(idx);
        searchStart = idx + lowerQuery.length;
      }

      if (positions.length === 0) continue;

      // Build fragments
      const fragment = document.createDocumentFragment();
      let lastEnd = 0;

      for (const pos of positions) {
        // Text before match
        if (pos > lastEnd) {
          fragment.appendChild(document.createTextNode(text.substring(lastEnd, pos)));
        }
        // Match
        const mark = document.createElement('mark');
        mark.className = 'search-highlight';
        mark.textContent = text.substring(pos, pos + query.length);
        matches.push(mark);
        fragment.appendChild(mark);
        lastEnd = pos + query.length;
      }

      // Remaining text
      if (lastEnd < text.length) {
        fragment.appendChild(document.createTextNode(text.substring(lastEnd)));
      }

      textNode.parentNode.replaceChild(fragment, textNode);
    }

    return matches;
  }

  function clearPageHighlights() {
    state.pageSearchMatches = [];
    state.pageSearchIndex = -1;
    const body = $('markdownBody');
    if (!body) return;
    clearParaNoHits();
    const marks = $$('.search-highlight', body);
    const uniqueParents = new Set();
    marks.forEach((mark) => {
      const parent = mark.parentNode;
      if (parent) {
        parent.replaceChild(document.createTextNode(mark.textContent), mark);
        uniqueParents.add(parent);
      }
    });
    uniqueParents.forEach(parent => {
      parent.normalize();
    });
  }

    return { openPageSearch, closePageSearch, dismissHeaderSearchFor, doPageSearch, navigatePageSearch, findQuiet, goToMatch, clearFind };
  }

  const api = { create };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.MdwPageSearch = api;
})(typeof window !== 'undefined' ? window : globalThis);
