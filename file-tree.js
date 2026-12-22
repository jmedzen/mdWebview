/* ================================================================
   mdWebview — 側欄檔案樹（file-tree.js）

   原 app.js §5 的畫樹部分（renderTreeNodes、renderFileTree、展開／摺疊、找列）。
   拆檔規則見 ARCHITECTURE.md §0.1.1。需要的 app.js 工具由 app.js 第一次用到時
   以 create(host) 傳進來（host 列在下方 const {...} = host）。

   效能（2026-12 性能審計第 2 項）：
   全庫 8,500 多篇時，過去一載入就把每一列都畫出來（約 3.5 萬個節點、1.7 萬個監聽器），
   手機抽屜沒打開也畫，中低階手機多卡 1.4 秒。現在：
   - 資料夾第一次展開才畫它的下一層（篩選時、「展開全部」時才整棵畫）。
   - 點擊改用 #fileTree 上的一個監聽器（事件委派），不再每列綁。
   - 要找某一列（目前開著的經、麵包屑定位、資料夾總覽）用 findTreeRow(path)，
     它會先把路徑上的資料夾畫出來。
   ================================================================ */
(function (root) {
  'use strict';

  function create(host) {
    const { $, $$, state, escHtml, openFile, openFolderView, sortTreeNodes, filterTreeNodes,
      parseSidebarFilterTerms, countFiles, updateCollapseBtnUI, renderTreeMains } = host;

    // 還沒畫的子層：.tree-children 元素 → { nodes, level }
    const pendingChildren = new WeakMap();

    function renderTreeNodes(nodes, container, level, expandAll = false) {
      if (!Array.isArray(nodes) || !container) return;
      let html = '';
      const dirs = [];
      nodes.forEach((node) => {
        if (node.type === 'directory') {
          const expClass = expandAll ? ' expanded' : '';
          const iconChar = expandAll ? '📂' : '📁';
          dirs.push(node);
          html += `<div class="tree-item">
          <div class="tree-item-row tree-folder" style="padding-left:${8 + level * 16}px" data-path="${escHtml(node.path)}">
            <span class="tree-chevron${expClass}">›</span>
            <span class="tree-icon">${iconChar}</span>
            <span class="tree-name">${escHtml(node.name)}</span>
            <button type="button" class="tree-overview-btn" tabindex="-1" data-count="${countFiles(node)}" title="總覽" aria-label="打開「${escHtml(node.name)}」資料夾總覽"><svg class="tree-overview-icon" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true" focusable="false"><path d="M1.75 4.25a1 1 0 0 1 1-1h3.1l1.4 1.5h6a1 1 0 0 1 1 1v6.75a1 1 0 0 1-1 1H2.75a1 1 0 0 1-1-1z"/><path d="M5 8h6M5 10.75h4"/></svg></button>
          </div>
          <div class="tree-children${expClass}"></div>
        </div>`;
        } else {
          html += `<div class="tree-item">
          <div class="tree-item-row tree-file${node.page ? ' tree-page' : ''}" style="padding-left:${8 + level * 16 + 16}px" data-path="${escHtml(node.path)}">
            <span class="tree-icon">${node.page ? '🌐' : '📄'}</span>
            <span class="tree-name">${escHtml(node.name)}${node.page ? '<span class="tree-page-tag">互動</span>' : ''}</span>
          </div>
        </div>`;
        }
      });
      const tpl = document.createElement('template');
      tpl.innerHTML = html;
      // 子層：展開全部時直接畫，否則記下來等第一次展開
      const childEls = Array.from(tpl.content.children)
        .map((item) => item.lastElementChild)
        .filter((el) => el && el.classList.contains('tree-children'));
      childEls.forEach((el, i) => {
        const kids = dirs[i] && dirs[i].children;
        if (!Array.isArray(kids) || !kids.length) return;
        if (expandAll) renderTreeNodes(kids, el, level + 1, true);
        else pendingChildren.set(el, { nodes: kids, level: level + 1 });
      });
      container.appendChild(tpl.content);
    }

    /** 這個 .tree-children 還沒畫就現在畫。 */
    function ensureChildren(childrenEl) {
      const p = childrenEl && pendingChildren.get(childrenEl);
      if (!p) return;
      pendingChildren.delete(childrenEl);
      renderTreeNodes(p.nodes, childrenEl, p.level, false);
    }

    /** 把整棵樹還沒畫的部分全畫出來（「展開全部」用）。 */
    function ensureAllChildren(container) {
      let pending = Array.from(container.querySelectorAll('.tree-children')).filter((el) => pendingChildren.has(el));
      while (pending.length) {
        pending.forEach(ensureChildren);
        pending = Array.from(container.querySelectorAll('.tree-children')).filter((el) => pendingChildren.has(el));
      }
    }

    function setFolderOpen(row, open) {
      const childrenEl = row.nextElementSibling;
      if (!childrenEl || !childrenEl.classList.contains('tree-children')) return;
      if (open) ensureChildren(childrenEl);
      childrenEl.classList.toggle('expanded', open);
      const chevron = row.querySelector('.tree-chevron');
      if (chevron) chevron.classList.toggle('expanded', open);
      const icon = row.querySelector('.tree-icon');
      if (icon) icon.textContent = open ? '📂' : '📁';
    }

    /**
     * 找檔案樹中某個路徑的列；路徑上的資料夾若還沒畫，先畫出來（不展開）。
     * @param {string} treePath 主樹相對路徑
     * @param {'file'|'folder'|''} [kind] 只找檔案或資料夾列
     */
    function findTreeRow(treePath, kind = '') {
      const container = $('fileTree');
      if (!container || !treePath) return null;
      const sel = kind === 'file' ? '.tree-file' : kind === 'folder' ? '.tree-folder' : '.tree-item-row';
      const q = () => container.querySelector(`${sel}[data-path="${CSS.escape(treePath)}"]`);
      let row = q();
      if (row) return row;
      const parts = String(treePath).split('/');
      let prefix = '';
      for (let i = 0; i < parts.length - 1; i++) {
        prefix = prefix ? `${prefix}/${parts[i]}` : parts[i];
        const dirRow = container.querySelector(`.tree-folder[data-path="${CSS.escape(prefix)}"]`);
        if (!dirRow) return null;
        ensureChildren(dirRow.nextElementSibling);
      }
      return q();
    }

    function onTreeClick(e) {
      const container = e.currentTarget;
      const btn = e.target.closest('.tree-overview-btn');
      if (btn && container.contains(btn)) {
        e.stopPropagation();
        const row = btn.closest('.tree-folder');
        if (row) openFolderView(row.dataset.path);
        return;
      }
      const row = e.target.closest('.tree-item-row');
      if (!row || !container.contains(row)) return;
      if (row.classList.contains('tree-folder')) {
        const childrenEl = row.nextElementSibling;
        setFolderOpen(row, !(childrenEl && childrenEl.classList.contains('expanded')));
      } else if (row.dataset.path) {
        openFile(row.dataset.path);
      }
    }

    function renderFileTree() {
      const container = $('fileTree');
      if (!container || !Array.isArray(state.treeData)) return;
      if (!container.dataset.treeClick) {
        container.dataset.treeClick = '1';
        container.addEventListener('click', onTreeClick);
      }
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
      const mains = renderTreeMains(isFiltering ? state.fileTreeFilter : ''); // 常用經名：樹上方先列本經

      container.innerHTML = '';
      if (visibleNodes.length === 0) {
        if (mains) {
          state._lastFileTreeFilterMatches = mains;
        } else if (isFiltering) {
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
        const target = findTreeRow(state.currentFile, 'file');
        if (target) {
          target.classList.add('active');
          if (!isFiltering) expandTreeAncestors(target);
        }
      }
    }

    function collapseAllFolders() {
      const btn = $('fileCollapseAllBtn');
      const container = $('fileTree');
      if (!container) return;
      const anyExpanded = Array.from($$('.tree-children', container)).some(el => el.classList.contains('expanded'));
      if (!anyExpanded) ensureAllChildren(container);
      $$('.tree-children', container).forEach(el => {
        const row = el.previousElementSibling;
        if (row) setFolderOpen(row, !anyExpanded);
      });
      updateCollapseBtnUI(btn, !anyExpanded);
    }

    /** 展開某個樹節點列的所有上層資料夾，讓它在檔案樹中可見。 */
    function expandTreeAncestors(rowEl) {
      let parent = rowEl.closest('.tree-children');
      while (parent) {
        const row = parent.previousElementSibling;
        if (row) setFolderOpen(row, true);
        else parent.classList.add('expanded');
        const grandparent = parent.parentElement;
        parent = grandparent ? grandparent.closest('.tree-children') : null;
      }
    }

    return { renderTreeNodes, renderFileTree, collapseAllFolders, expandTreeAncestors, findTreeRow, setFolderOpen };
  }

  /**
   * 把 /api/tree-lite 的精簡經目補回 /api/tree 的結構：
   * 資料夾 { name, children } → 加 path、type:'directory'；
   * 檔案 { name, size, mtime } → 加 path（名稱＋.md，互動網頁是 .page.html）、type:'file'。
   */
  function expandLite(nodes, parentPath) {
    if (!Array.isArray(nodes)) return [];
    const base = parentPath ? parentPath + '/' : '';
    for (const n of nodes) {
      if (!n || typeof n !== 'object') continue;
      if (Array.isArray(n.children)) {
        n.path = base + n.name;
        n.type = 'directory';
        expandLite(n.children, n.path);
      } else {
        n.path = base + n.name + (n.page ? '.page.html' : '.md'); // page：互動網頁（html-page.js）
        n.type = 'file';
        if (n.mtime === undefined) n.mtime = null;
      }
    }
    return nodes;
  }

  const api = { create, expandLite };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.MdwFileTree = api;
})(typeof window !== 'undefined' ? window : globalThis);
