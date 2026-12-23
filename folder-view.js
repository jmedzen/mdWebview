/* ================================================================
   mdWebview — 資料夾總覽（folder-view.js）

   原 app.js §17e：沒有手作總目錄的資料夾，列出整個資料夾的經目；分享整個資料夾。
   拆檔規則見 ARCHITECTURE.md §0.1.1。需要的 app.js 工具由 app.js 第一次用到時
   以 create(host) 傳進來（host 列在下方 const {...} = host）。
   ================================================================ */
(function (root) {
  'use strict';

  function create(host) {
    const { $, $$, a11yAnnounce, closeMobileSidebars, escHtml, expandTreeAncestors, fallbackCopy, findTreeRow, goHome, libraryProgressPct, openFile, shareFileUrl, sharePathCode, showToast, state, ttsEnabled, ttsSetStartMode, ttsStartFromLine, ttsUnlock } = host;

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
    const n = String(name || '').replace(/(?:\.md|\.page\.html)$/i, '').trim();
    let m = /^([A-Za-z]*\d+[A-Za-z]?)\s*《(.+?)》(.*)$/.exec(n);
    if (m) return { code: m[1], title: (m[2] + m[3]).trim() };
    m = /^(\d+)[.\s]\s*(.+)$/.exec(n);
    if (m) return { code: m[1], title: m[2].trim() };
    return { code: '', title: n };
  }


  /** 這個檔名是不是手作的資料夾總目錄。須與 lib/folder-overview.js isIndexName() 逐字相同。 */
  function folderIndexName(name) {
    const n = String(name || '').replace(/(?:\.md|\.page\.html)$/i, '').normalize('NFC').trim();
    if (!n) return false;
    const outside = n.replace(/《[^》]*》/g, ''); // 書名號裡的是經名（B0194《中華大藏經總目錄》是一部經）
    if (/總目錄/.test(outside)) return true;
    if (/0+(筆記)?目錄$/.test(outside)) return true;
    return /^[^《》0-9A-Za-z][^《》]*目錄$/.test(n);
  }

  /** 資料夾顯示名：去掉排序用的編號與藏經代號（01-大正藏 → 大正藏、01阿含部類 → 阿含部類、ZW藏外… → 藏外…）。
   *  其他英文名、編號範圍（NLM、057-166《…》）照原名。lib/folder-api.js 的 strip 用同一條規則。 */
  function folderDisplayName(name) {
    return String(name || '').replace(/^(?:\d+-(?=[^\d\s-])|(?:[A-Z]|CC|GA|GB|JB|LC|TX|YP|ZS|ZW)?\d*-?(?=[^\x00-\x7F]))/, '');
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

  /** 閱讀進度：歷程（最多 20 筆）優先，其次書籤，再其次 read-map.js 另存的每篇進度。 */
  function folderProgress() {
    const map = new Map();
    for (const b of state.bookmarks || []) if (b && b.filePath && typeof b.pct === 'number') map.set(b.filePath, { pct: libraryProgressPct(b), line: b.line || 0, ts: b.ts || 0 });
    for (const r of state.recentFiles || []) if (r && r.filePath) map.set(r.filePath, { pct: typeof r.pct === 'number' ? libraryProgressPct(r) : null, line: r.line || 0, ts: r.ts || 0 });
    return { get: path => folderProgressOf(map, path) };
  }

  /** 某一篇讀到哪裡：歷程、書籤優先，其次 read-map.js 另存的每篇進度（歷程只留 20 篇）。 */
  function folderProgressOf(map, path) {
    const p = map.get(path);
    if (p && typeof p.pct === 'number') return p;
    const g = root.MdwReadMap && root.MdwReadMap.get(path);
    return g || p || null;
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
    const row = d && findTreeRow(d, 'folder');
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
    const totalBytes = all.reduce((a, f) => a + (f.page ? 0 : f.size || 0), 0); // 互動網頁的大小多半是程式與樣式，不算字數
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
        ${d ? `<button type="button" class="folder-btn" id="folderShareBtn" aria-label="分享資料夾「${escHtml(name)}」">${FOLDER_ICON.share}<span class="folder-btn-label">分享資料夾</span></button>` : ''}</header>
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
    if (f.page) meta.push('互動網頁'); else meta.push(folderFmtChars(f.size), folderFmtTime(f.size));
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
        ${ttsOk && !f.page ? `<button type="button" class="folder-btn" data-folder-tts="${escHtml(f.path)}">${FOLDER_ICON.play}朗讀</button>` : ''}
        <button type="button" class="folder-btn icon" data-folder-sharefile="${escHtml(f.path)}" aria-label="複製這部經的連結">${FOLDER_ICON.share}</button>
      </div>${body}</div>`;
  }

  /** 讀預覽摘要（同一部經只問一次）。 */
  async function folderLoadBrief(path) {
    if (folderRt.briefs.has(path)) return folderRt.briefs.get(path);
    try {
      // 互動網頁沒有譯者、卷數、標題可摘，只取它的簡介（peek：預覽不算一次閱讀）
      const page = root.MdwHtmlPage && root.MdwHtmlPage.isPage(path);
      const r = await fetch(page ? `/api/html-page/info?peek=1&path=${encodeURIComponent(path)}` : `/api/file-brief?path=${encodeURIComponent(path)}`, { credentials: 'same-origin' });
      let b = r.ok ? await r.json() : { error: true };
      if (page && !b.error) b = { excerpt: b.description };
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
          try { await navigator.share({ files: [file], text: folderShareUrl(dir) }); }
          catch (err) {
            if (err && err.name === 'NotAllowedError') showToast('圖片準備好了，請再按一次', 'info', 3200);
            else if (!err || err.name !== 'AbortError') showToast('分享沒有成功，請改用連結分享', 'error');
          }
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

    return { folderIndexName, folderDisplayName, folderNode, folderFmtTime, openFolderView, closeFolderView, setupFolderView };
  }

  const api = { create };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.MdwFolderView = api;
})(typeof window !== 'undefined' ? window : globalThis);
