/* ================================================================
   mdWebview — Obsidian 維基連結 [[ ]]（wikilinks.js）

   原 app.js §7：[[檔名#標題|顯示文字]] 轉成連結、點了開檔或捲到標題、標題文字索引。
   兩個索引 Map（wikilinkIndex、headingTextMap）留在 app.js，別處也會清空或查詢。
   拆檔規則見 ARCHITECTURE.md §0.1.1。需要的 app.js 工具由 app.js 第一次用到時
   以 create(host) 傳進來（host 列在下方 const {...} = host）。
   ================================================================ */
(function (root) {
  'use strict';

  function create(host) {
    const { escHtml, headingTextMap, isVirtualMode, jumpToEntry, openFile, resolveInternal, safeScrollToElement, showToast, state, wikilinkIndex } = host;
    const $ = (id) => document.getElementById(id);
    const $$ = (sel, r) => (r || document).querySelectorAll(sel);


  /**
   * Name→path index for resolving wikilinks.
   * Built once on tree load; O(1) per link resolution.
   */

  function buildWikilinkIndex(treeNodes) {
    wikilinkIndex.clear();
    (function walk(nodes) {
      for (const node of nodes) {
        if (node.type === 'directory' && node.children) {
          walk(node.children);
        } else if (node.type === 'file') {
          // Bare file name (e.g. "大智度論釋記_卷21")
          // 互動網頁和經文同名時，[[ ]] 一律指經文
          const put = (key) => { if (!node.page || !wikilinkIndex.has(key)) wikilinkIndex.set(key, node.path); };
          const nameNoExt = node.name.replace(/(?:\.md|\.page\.html)$/i, '').trim();
          put(nameNoExt);
          put(nameNoExt.toLowerCase());

          // Full relative path without .md
          const pathNoExt = node.path.replace(/(?:\.md|\.page\.html)$/i, '').trim();
          put(pathNoExt);
          put(pathNoExt.toLowerCase());

          // Basename without .md
          const baseName = node.path.split('/').pop().replace(/(?:\.md|\.page\.html)$/i, '').trim();
          put(baseName);
          put(baseName.toLowerCase());
        }
      }
    })(treeNodes);
  }

  /**
   * Convert Obsidian [[wikilinks]] in HTML output to <a> tags.
   * Fast exit if no [[ found. Skips matches inside <code>...</code> or <pre>...</pre> tags.
   */
  function convertWikilinks(html) {
    if (!html || !html.includes('[[')) return html;
    return html.replace(/(<code[\s\S]*?<\/code>|<pre[\s\S]*?<\/pre>)|(`?)\[\[([^\]\n]+?)\]\]/gi, (match, codeBlock, tick, inner) => {
      // 不用 lookbehind（反向預查）：iOS Safari 16.4 以前不支援，整個檔會 SyntaxError。
      // 前面是反引號就不轉，從第二個 [ 起再試一次（同 lookbehind 的行為）。
      if (tick) return '`[' + convertWikilinks(match.slice(2));
      if (codeBlock) return codeBlock;
      if (!inner) return match;

      const pipeIdx = inner.indexOf('|');
      let target, display;
      if (pipeIdx !== -1) {
        target = inner.substring(0, pipeIdx).trim();
        display = inner.substring(pipeIdx + 1).trim();
      } else {
        target = inner.trim();
        display = target;
      }

      const hashIdx = target.indexOf('#');
      let file = target;
      let anchor = '';
      if (hashIdx !== -1) {
        file = target.substring(0, hashIdx).trim();
        anchor = target.substring(hashIdx).trim();
        if (pipeIdx === -1 && file === '' && display.startsWith('#')) {
          display = display.substring(1).trim();
        }
      }

      return `<a class="wikilink" data-wikilink-file="${escHtml(file)}" data-wikilink-anchor="${escHtml(anchor)}" href="#" title="${escHtml(target)}">${escHtml(display)}</a>`;
    });
  }

  /**
   * Handle click on a rendered wikilink: resolve file name → tree path, then openFile.
   */
  function handleWikilinkClick(linkEl) {
    let fileName = linkEl.getAttribute('data-wikilink-file') || '';
    const anchor = linkEl.getAttribute('data-wikilink-anchor') || '';

    fileName = fileName.trim().replace(/\.md$/i, '');

    // Case 1: Pure anchor link within current file (e.g. [[#heading]])
    if (!fileName && anchor) {
      scrollToHeadingByText(anchor.substring(1));
      return;
    }

    // Case 1b: dict-mode self-reference. Dictionary files link their own entries
    // as [[佛光辭典#【一切】|【一切】]], so while reading a `dict:` file resolve
    // those in-place via the virtual entry index instead of the vault tree —
    // which would resolve to nothing and drop the reader out of dict mode.
    if (state.currentFile && state.currentFile.startsWith('dict:')) {
      const currentDictName = state.currentFile.replace(/^dict:/, '').split('/').pop().replace(/\.md$/i, '');
      if (!fileName || fileName.toLowerCase() === currentDictName.toLowerCase()) {
        const target = anchor ? anchor.substring(1) : fileName;
        if (target) scrollToHeadingByText(target);
        return;
      }
    }

    // Resolve file name to tree path
    const filePath = (resolveInternal && fileName && resolveInternal(fileName)) || wikilinkIndex.get(fileName) || wikilinkIndex.get(fileName.toLowerCase());

    // Case 2: Target file is the currently open document — do NOT reload the file!
    const isSameFile = (filePath && state.currentFile && (filePath === state.currentFile || filePath.endsWith('/' + state.currentFile))) ||
      (state.currentFile && fileName && fileName.toLowerCase() === state.currentFile.split('/').pop().replace(/\.md$/i, '').toLowerCase());

    if (isSameFile) {
      if (anchor) {
        scrollToHeadingByText(anchor.substring(1));
      }
      return;
    }

    if (!filePath) {
      console.warn(`[Wikilink] Could not resolve "${fileName}" — file not found in tree.`);
      showToast(`⚠️ 找不到目標檔案「${fileName}」`, 'warning');
      return;
    }

    // Case 3: Target is a DIFFERENT file
    openFile(filePath).then(() => {
      if (anchor) {
        setTimeout(() => scrollToHeadingByText(anchor.substring(1)), 150);
      }
    });
  }

  // ── O(1) Heading Text Map for Instant Link Navigation ──

  function buildHeadingMap(body) {
    headingTextMap.clear();
    if (!body) return;
    const headings = body.querySelectorAll('h1, h2, h3, h4, h5, h6');
    for (let i = 0; i < headings.length; i++) {
      const h = headings[i];
      if (!h.id) h.id = 'heading-' + i;

      // 以原文建表：wikilink 的錨點文字來自繁體原文，簡體顯示下 DOM 已是簡體
      const ds = window.mdDisplayScript;
      let rawText;
      if (ds && ds.isActive()) {
        rawText = ds.originalTextContent(h, el => el.classList && el.classList.contains('line-anchor')).trim();
      } else {
        const clone = h.cloneNode(true);
        clone.querySelectorAll('.line-anchor').forEach(el => el.remove());
        rawText = clone.textContent.trim();
      }
      const cleanText = rawText.replace(/^【/, '').replace(/】$/, '').trim();

      if (rawText && !headingTextMap.has(rawText)) {
        headingTextMap.set(rawText, h);
      }
      if (cleanText && !headingTextMap.has(cleanText)) {
        headingTextMap.set(cleanText, h);
      }
      if (h.id && !headingTextMap.has(h.id)) {
        headingTextMap.set(h.id, h);
      }
    }
  }

  /**
   * Scroll to a heading whose ID or text matches the anchor text.
   * O(1) Instant Map Lookup replacing expensive N-node DOM scans.
   */
  function scrollToHeadingByText(text) {
    if (!text) return;
    const targetText = decodeURIComponent(text).trim();
    if (!targetText) return;

    if (isVirtualMode()) {
      const v = state.virtual;
      const cleanText = targetText.replace(/^【/, '').replace(/】$/, '').trim();
      let ei = v.headwordMap.get(targetText);
      if (ei == null) ei = v.entryMap.get(cleanText);
      if (ei == null) {
        for (const [key, idx] of v.entryMap) {
          if (key.includes(cleanText) || (cleanText.length > 1 && cleanText.includes(key))) {
            ei = idx; break;
          }
        }
      }
      if (ei != null) {
        jumpToEntry(ei);
      } else {
        console.warn(`[Wikilink] Heading "${targetText}" not found in virtual index.`);
        showToast(`⚠️ 找不到章節「${targetText}」`, 'warning');
      }
      return;
    }

    const body = $('markdownBody');
    if (!body) return;

    // Populate O(1) Map index if empty
    if (headingTextMap.size === 0) {
      buildHeadingMap(body);
    }

    const cleanText = targetText.replace(/^【/, '').replace(/】$/, '').trim();

    // 1. O(1) Instant Map & ID Lookup
    let targetEl = headingTextMap.get(targetText) ||
                   headingTextMap.get(cleanText) ||
                   document.getElementById(targetText) ||
                   document.getElementById(encodeURIComponent(targetText));

    // 2. Fallback to fuzzy substring match if exact key missed
    if (!targetEl) {
      for (const [key, el] of headingTextMap.entries()) {
        if (key.includes(cleanText) || (cleanText.length > 1 && cleanText.includes(key))) {
          targetEl = el;
          break;
        }
      }
    }

    if (targetEl) {
      safeScrollToElement(targetEl, $('content'), 'start');
      targetEl.classList.add('highlight-flash');
      setTimeout(() => targetEl.classList.remove('highlight-flash'), 2000);
    } else {
      console.warn(`[Wikilink] Heading "${targetText}" not found in document.`);
      showToast(`⚠️ 找不到章節「${targetText}」`, 'warning');
    }
  }

    return { buildWikilinkIndex, convertWikilinks, handleWikilinkClick, scrollToHeadingByText };
  }

  const api = { create };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.MdwWikilinks = api;
})(typeof window !== 'undefined' ? window : globalThis);
