/* ================================================================
   mdWebview — 大檔大綱（virtual-toc.js）

   原 app.js 的一段：大檔（分塊載入）的大綱可能有幾萬條，只畫看得到的幾十列。
   拆檔規則見 ARCHITECTURE.md §0.1.1。需要的 app.js 工具由 app.js 第一次用到時
   以 create(host) 傳進來（host 列在下方 const {...} = host）。
   ================================================================ */
(function (root) {
  'use strict';

  function create(host) {
    const { $, state, TOC_ROW_H, TOC_WINDOW_BUFFER, escHtml, cleanHeadingText, parseSidebarFilterTerms, matchesSidebarFilter, findVisibleAncestorNode, syncTocCollapseBtnState, updateVirtualScrollSpy, estimateLineFromScrollTop, decorateNoteToc, jumpToEntry, jumpToTocLine } = host;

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

    return { buildVirtualTocNodes, buildVirtualTocItems, renderTocWindow, centerTocOnNode };
  }

  const api = { create };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.MdwVirtualToc = api;
})(typeof window !== 'undefined' ? window : globalThis);
