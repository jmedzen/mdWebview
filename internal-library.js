/* ================================================================
   mdWebview — 內部測試文章（internal-library.js，2026-12）

   內測人員與管理員在側欄「檔案」分頁上方多一塊「內部測試」：自己的目錄、自己的篩選，
   不混進經目（state.treeData）、也不混進全文搜尋，所以經名搜尋、隨手翻一卷、上一篇／下一篇都碰不到內部文章。

   內部文章的路徑以 `internal:` 開頭，內容只從 /api/internal/* 讀（lib/internal-library.js 每次查身分）。
   網址寫成 /#internal=夾/檔.md：井號後面的字不會送到伺服器，檔名不會進存取日誌與閱讀統計。
   內部文章不做的事（各處用 MdwInternal.is(path) 判斷）：朗讀、離線下載、對讀、早安圖、最近閱讀與閱讀進度。
   個人劃線與筆記可以：隨帳號同步，不能再讀內部文章時伺服器不再給、這台裝置也收掉（library-sync-client.js）。
   拆檔規則見 ARCHITECTURE.md §0.1.1。
   ================================================================ */
(function (root) {
  'use strict';

  const PREFIX = 'internal:';
  const OPEN_KEY = 'mdw_internal_open';
  const ALL_HASH = '#internal-notes'; // 提醒信的連結：打開「全部筆記」
  const COUNTS_MS = 2 * 60 * 1000; // 回到畫面時，數字超過這麼久才重讀

  const is = (p) => String(p || '').startsWith(PREFIX);
  const strip = (p) => (is(p) ? String(p).slice(PREFIX.length) : String(p || ''));
  /** 閱讀用的 API：內部文章走要登入的那一組。name：render、section-index、render-chunk、search-file */
  const api = (name, path) => (is(path) ? '/api/internal/' : '/api/') + name;
  /** 內部文章的網址（只有井號後面那一段）。 */
  function hashFor(path, line) {
    return `#internal=${encodeURIComponent(strip(path)).replace(/%2F/g, '/')}${line ? `&line=${line}` : ''}`;
  }
  function parseHash(hash) {
    const m = /^#internal=([^&]+)(?:&line=(\d+))?/.exec(String(hash || ''));
    if (!m) return null;
    try { return { file: PREFIX + decodeURIComponent(m[1]), line: m[2] ? parseInt(m[2], 10) : null }; } catch (_) { return null; }
  }
  const canRead = (user) => !!user && (user.role === 'admin' || !!user.isTester);

  function create(host) {
    const { $, accountApi, escHtml, openFile, goHome, openAccountAuth, showToast, state, storage } = host;
    const rt = { tree: null, notes: {}, unread: {}, countsAt: 0, files: new Map(), filter: '', loading: null, error: '', off: false, userId: null, find: null, findTimer: 0, findSeq: 0 }; // find：內文搜尋的結果 { q, loading, error, data }

    const countFiles = (nodes) => nodes.reduce((n, x) => n + (x.type === 'file' ? 1 : countFiles(x.children || [])), 0);

    function indexFiles(nodes) {
      for (const n of nodes) {
        if (n.type === 'directory') indexFiles(n.children || []);
        else {
          rt.files.set(n.path, n);
          state.fileSizes.set(n.path, n.size || 0); // 大檔判斷用
        }
      }
    }

    function forget() {
      for (const p of rt.files.keys()) state.fileSizes.delete(p);
      rt.files.clear();
      rt.tree = null;
    }

    async function load() {
      const r = await accountApi('/api/internal/tree');
      rt.error = r.ok ? '' : '內部文章的目錄載入失敗';
      forget();
      rt.off = r.ok && r.data.enabled === false; // 管理員在後台關掉了：整塊收起來
      if (rt.off) {
        const el = $('internalLibrary');
        if (el) el.remove();
        host.dropCached(is);
        if (!is(state.currentFile)) return;
        if (state.loadError === state.currentFile) explainMissing(state.currentFile, { status: 404 });
        else { goHome(); showToast('內部測試文章目前關閉', 'info'); }
        return;
      }
      if (r.ok && Array.isArray(r.data.tree)) { rt.tree = r.data.tree; rt.notes = r.data.notes || {}; rt.unread = r.data.unread || {}; rt.countsAt = Date.now(); indexFiles(rt.tree); }
      render();
    }

    // ── 每篇幾則筆記、幾則新的 ──
    const badge = (p) => (rt.notes[p] ? `<small class="internal-notes-n" title="${rt.notes[p]} 則還沒處理完的公開筆記">${rt.notes[p]} 筆記</small>` : '')
      + (rt.unread[p] ? `<small class="internal-new" title="你還沒看過的筆記或回覆">${rt.unread[p]} 新</small>` : '');
    const unreadTotal = () => Object.keys(rt.unread).reduce((n, p) => n + (rt.files.has(p) ? rt.unread[p] : 0), 0);

    function showUnread() {
      const el = $('internalLibrary');
      if (!el || !rt.tree) return;
      const n = unreadTotal();
      el.querySelector('.internal-count').textContent = `${rt.files.size} 篇${n ? `・${n} 則新的` : ''}`;
      el.querySelector('.internal-all').textContent = n ? `全部筆記（${n} 則新的）` : '全部筆記';
    }

    /** 換掉數字，不重畫目錄（打開的資料夾才不會收起來）。 */
    function counts(data) {
      const el = $('internalLibrary');
      if (!el || !rt.tree) return;
      Object.assign(rt, { notes: data.notes || {}, unread: data.unread || {}, countsAt: Date.now() });
      el.querySelectorAll('.tree-file').forEach((row) => { row.querySelector('.internal-badges').innerHTML = badge(row.dataset.path); });
      showUnread();
    }
    document.addEventListener('visibilitychange', async () => {
      if (document.visibilityState !== 'visible' || !rt.tree || Date.now() - rt.countsAt < COUNTS_MS) return;
      rt.countsAt = Date.now();
      const r = await accountApi('/api/internal/notes/counts');
      if (r.ok) counts(r.data);
    });

    /** 重新讀目錄；同時間只跑一個。 */
    function refresh() {
      if (!rt.loading) rt.loading = load().finally(() => { rt.loading = null; });
      return rt.loading;
    }

    /** 後台改了開關或資料夾：清掉舊內容重讀。 */
    function reload() {
      if (!canRead(state.account.user) || host.isPane()) return;
      host.dropCached(is);
      if (box()) setOpen(storage.get(OPEN_KEY) !== '0');
      refresh();
    }

    // ── 側欄 ──
    function box() {
      let el = $('internalLibrary');
      if (el) return el;
      const panel = $('panelFiles');
      if (!panel) return null;
      el = document.createElement('section');
      el.id = 'internalLibrary';
      el.className = 'internal-lib';
      el.hidden = true; // 讀到目錄才顯示；功能關閉時不會閃一下
      el.setAttribute('aria-label', '內部測試文章');
      el.innerHTML = `<div class="internal-head">
          <button type="button" class="internal-toggle" aria-controls="internalBody"><span class="tree-chevron" aria-hidden="true">›</span><span class="internal-name">內部測試</span><span class="internal-count"></span></button>
          <button type="button" class="panel-action-btn internal-reload" title="重新讀取目錄" aria-label="重新讀取內部測試文章的目錄"><svg width="13" height="13" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M13.5 8a5.5 5.5 0 1 1-1.6-3.9M13.5 2v3h-3"/></svg></button>
        </div>
        <div class="internal-body" id="internalBody">
          <p class="internal-note">只有內測人員與管理員看得到，請勿外傳。</p>
          <button type="button" class="internal-all">全部筆記</button>
          <input type="search" class="sidebar-filter-input internal-filter" placeholder="搜尋內部文章的篇名與內文…" aria-label="搜尋內部文章的篇名與內文" autocomplete="off" enterkeyhint="search">
          <div class="internal-scroll"><div class="internal-tree"></div><div class="internal-find" role="status"></div></div>
        </div>`;
      panel.querySelector('.panel-header').after(el);
      el.querySelector('.internal-toggle').addEventListener('click', () => {
        const open = !el.classList.contains('open');
        storage.set(OPEN_KEY, open ? '1' : '0');
        setOpen(open);
      });
      el.querySelector('.internal-all').addEventListener('click', () => host.openAllNotes());
      el.querySelector('.internal-reload').addEventListener('click', () => { refresh().then(() => { if (!rt.error) showToast('內部文章的目錄已更新', 'success', 1500); }); });
      el.querySelector('.internal-filter').addEventListener('input', (e) => { rt.filter = e.target.value.trim(); render(); if (!e.isComposing) queueFind(); });
      el.querySelector('.internal-filter').addEventListener('compositionend', () => queueFind());
      el.querySelector('.internal-filter').addEventListener('keydown', (e) => {
        if (e.key === 'Enter' && !e.isComposing) { e.preventDefault(); find(); }
        else if (e.key === 'Escape' && e.target.value) { e.preventDefault(); e.stopPropagation(); e.target.value = ''; rt.filter = ''; render(); find(); }
      });
      el.querySelector('.internal-find').addEventListener('click', (e) => {
        const hit = e.target.closest('[data-line]');
        if (hit && host.isHtmlPage(hit.dataset.file)) openPageAt(hit);
        else if (hit) openFile(hit.dataset.file, Number(hit.dataset.line), rt.find.data.query, rt.find.data.mode);
        else if (e.target.closest('.internal-retry')) find();
      });
      el.querySelector('.internal-tree').addEventListener('click', onTreeClick);
      el.querySelector('.internal-tree').addEventListener('keydown', (e) => {
        if ((e.key === 'Enter' || e.key === ' ') && e.target.closest('[data-path]')) { e.preventDefault(); onTreeClick(e); }
      });
      return el;
    }

    function setOpen(open) {
      const el = box();
      if (!el) return;
      el.classList.toggle('open', open);
      el.querySelector('.internal-toggle').setAttribute('aria-expanded', open ? 'true' : 'false');
      el.querySelector('.tree-chevron').classList.toggle('expanded', open);
    }

    function onTreeClick(e) {
      const row = e.target.closest('[data-path]');
      if (!row) return;
      if (row.classList.contains('tree-folder')) {
        const open = row.getAttribute('aria-expanded') !== 'true';
        row.setAttribute('aria-expanded', open ? 'true' : 'false');
        row.nextElementSibling.classList.toggle('expanded', open);
        row.querySelector('.tree-chevron').classList.toggle('expanded', open);
        return;
      }
      openFile(row.dataset.path);
    }

    /** 互動網頁沒有行號：把找到的字和它的前後文交給頁面，由頁面自己捲過去。 */
    function openPageAt(hit) {
      const mark = hit.querySelector('mark');
      const a = { q: '', pre: '', suf: '' };
      const walk = document.createTreeWalker(hit, NodeFilter.SHOW_TEXT);
      for (let n = walk.nextNode(); n; n = walk.nextNode()) a[mark && mark.contains(n) ? 'q' : a.q ? 'suf' : 'pre'] += n.data;
      const cut = (s) => s.replace(/…|\.{3}/g, '');
      if (a.q) host.findInPage(hit.dataset.file, { q: a.q, pre: cut(a.pre).slice(-24), suf: cut(a.suf).slice(0, 24) });
      openFile(hit.dataset.file);
    }

    // ── 內文搜尋（索引是內部文章自己的一份，lib/internal-search.js） ──
    /** 打字停下來才送；一個字的查詢結果太多，等按 Enter。 */
    function queueFind() {
      clearTimeout(rt.findTimer);
      rt.findSeq++;
      if (Array.from(rt.filter).length < 2) { rt.find = null; renderFind(); return; }
      rt.findTimer = setTimeout(find, 450);
    }

    /** 選字小選單的「內部搜尋」：打開側欄這一塊，直接搜這段字。 */
    function searchFor(text) {
      const el = $('internalLibrary');
      const q = String(text || '').replace(/\s+/g, ' ').trim();
      if (!el || !q) return;
      host.openSidebarTab('files');
      setOpen(true);
      storage.set(OPEN_KEY, '1');
      el.querySelector('.internal-filter').value = q;
      rt.filter = q;
      render();
      find();
      el.querySelector('.internal-scroll').scrollTop = 0;
      el.scrollIntoView({ block: 'nearest' });
    }

    async function find() {
      clearTimeout(rt.findTimer);
      const seq = ++rt.findSeq;
      const q = rt.filter;
      if (!q) { rt.find = null; renderFind(); return; }
      rt.find = { q, loading: true };
      renderFind();
      const r = await accountApi(`/api/internal/search?q=${encodeURIComponent(q)}&mode=${host.searchMode()}&variants=${host.variantsParam()}`);
      if (seq !== rt.findSeq || !$('internalLibrary')) return;
      rt.find = r.ok ? { q, data: r.data } : { q, error: (r.status === 400 && r.data && r.data.error) || '搜尋失敗，請再試一次' };
      renderFind();
    }

    function renderFind() {
      const el = $('internalLibrary');
      if (!el) return;
      const box2 = el.querySelector('.internal-find');
      const f = rt.find;
      if (!f) { box2.innerHTML = ''; return; }
      if (f.loading) { box2.innerHTML = '<p class="internal-empty">搜尋內文中…</p>'; return; }
      if (f.error) { box2.innerHTML = `<p class="internal-empty">${escHtml(f.error)} <button type="button" class="internal-retry">再試一次</button></p>`; return; }
      const d = f.data;
      if (!d.total) { box2.innerHTML = `<p class="internal-empty">內文裡沒有「${escHtml(f.q)}」。</p>`; return; }
      box2.innerHTML = `<div class="internal-find-head">內文 ${d.total}${d.capped ? '+' : ''} 處，${d.results.length} 篇</div>` + d.results.map((g) => `<div class="internal-find-file">${escHtml(g.name)}<small>${g.matches.length}${g.more ? '+' : ''} 處</small></div>`
        + g.matches.map((m) => `<button type="button" class="internal-hit" data-file="${escHtml(g.path)}" data-line="${m.line}">${host.markTerms(m.snippet, d)}</button>`).join('')).join('');
    }

    const norm = (s) => String(s || '').toLowerCase();
    function filtered(nodes, q) {
      if (!q) return nodes;
      const out = [];
      for (const n of nodes) {
        if (norm(n.name).includes(q)) out.push(n);
        else if (n.type === 'directory') {
          const kids = filtered(n.children || [], q);
          if (kids.length) out.push(Object.assign({}, n, { children: kids }));
        }
      }
      return out;
    }

    function rows(nodes, level, open) {
      return nodes.map((n) => {
        const pad = `style="padding-left:${8 + level * 16 + (n.type === 'file' ? 16 : 0)}px"`;
        if (n.type === 'directory') {
          return `<div class="tree-item"><div class="tree-item-row tree-folder" role="button" tabindex="0" aria-expanded="${open}" ${pad} data-path="${escHtml(n.path)}"><span class="tree-chevron${open ? ' expanded' : ''}" aria-hidden="true">›</span><span class="tree-name">${escHtml(n.name)}</span></div><div class="tree-children${open ? ' expanded' : ''}">${rows(n.children || [], level + 1, open)}</div></div>`;
        }
        const on = n.path === state.currentFile;
        return `<div class="tree-item"><div class="tree-item-row tree-file${on ? ' active' : ''}" role="button" tabindex="0"${on ? ' aria-current="page"' : ''} ${pad} data-path="${escHtml(n.path)}"><span class="tree-name">${escHtml(n.name)}${n.page ? '<span class="tree-page-tag">互動</span>' : ''}</span><span class="internal-badges">${badge(n.path)}</span></div></div>`;
      }).join('');
    }

    function render() {
      const el = box();
      if (!el) return;
      el.hidden = false;
      const tree = rt.tree || [];
      const n = countFiles(tree);
      if (rt.tree) showUnread(); else el.querySelector('.internal-count').textContent = '';
      el.querySelector('.internal-all').hidden = !rt.tree;
      el.querySelector('.internal-filter').hidden = !n;
      const q = norm(rt.filter);
      const shown = filtered(tree, q);
      const list = el.querySelector('.internal-tree');
      if (rt.error) list.innerHTML = `<p class="internal-empty">${escHtml(rt.error)}，請按右上角重新讀取。</p>`;
      else if (!n) list.innerHTML = '<p class="internal-empty">還沒有內部文章。</p>';
      else if (!shown.length) list.innerHTML = ''; // 篇名沒有符合：下面還有內文的結果;
      else list.innerHTML = rows(shown, 0, !!q || n <= 20);
    }

    /** 登入、登出、移出群組：該看到才出現；看不到時連畫面上開著的那篇也收掉。 */
    function onAccount(user) {
      const ok = canRead(user) && !host.isPane();
      if (ok) {
        const el = box();
        if (!el) return;
        if (root.location.hash === ALL_HASH) { root.history.replaceState(root.history.state, '', root.location.pathname + root.location.search); host.openAllNotes(); }
        host.syncNotes(state.currentFile); // 重新整理時文章比身分先到
        if (rt.userId === user.id && rt.tree) return;
        rt.userId = user.id;
        setOpen(storage.get(OPEN_KEY) !== '0');
        refresh().then(() => { if (is(state.currentFile) && state.loadError === state.currentFile) openFile(state.currentFile); });
        return;
      }
      // 從提醒信的連結進來還沒登入：請他登入，登入後就會打開
      if (!user && root.location.hash === ALL_HASH && !rt.asked && !host.isPane()) { rt.asked = true; openAccountAuth('login', { desc: '登入後就會打開內部測試文章的「全部筆記」。' }); }
      rt.userId = null;
      clearTimeout(rt.findTimer);
      rt.findSeq++;
      rt.filter = '';
      rt.find = null;
      const had = !!rt.tree;
      forget();
      if (had) host.forgetAllNotes();
      const el = $('internalLibrary');
      if (el) el.remove();
      if (had) {
        host.dropCached(is);
        if (is(state.currentFile)) { goHome(); showToast('已離開內部測試文章', 'info'); }
      } else if (state.loadError && state.loadError === state.currentFile) explainMissing(state.currentFile, { status: 404 });
    }

    /** 換篇時：標出目前這一篇，並讓樣式知道現在是內部文章。 */
    function syncActive(path) {
      document.body.classList.toggle('doc-internal', is(path));
      host.syncNotes(path);
      const el = $('internalLibrary');
      if (!el) return;
      el.querySelectorAll('.tree-file').forEach((row) => {
        const on = row.dataset.path === path;
        row.classList.toggle('active', on);
        if (on) {
          row.setAttribute('aria-current', 'page');
          for (let p = row.parentElement; p && p !== el; p = p.parentElement) {
            if (!p.classList.contains('tree-children') || p.classList.contains('expanded')) continue;
            p.classList.add('expanded');
            const head = p.previousElementSibling;
            if (head) { head.setAttribute('aria-expanded', 'true'); head.querySelector('.tree-chevron').classList.add('expanded'); }
          }
        } else row.removeAttribute('aria-current');
      });
    }

    /** 內部文章裡的 [[檔名]]：先找內部文章（同名時同一個資料夾的優先，.md 又優先於互動網頁）；沒有再由呼叫端找經論資料庫。 */
    function resolveLink(name, from) {
      const bare = (s) => String(s || '').replace(/(?:\.md|\.page\.html)$/i, '');
      const want = norm(bare(name).trim());
      if (!want) return null;
      const dir = strip(from).split('/').slice(0, -1).join('/');
      let hit = null;
      const paths = [...rt.files.keys()];
      const pages = paths.filter(host.isHtmlPage);
      for (const p of /\.page\.html$/i.test(name) ? pages : paths.filter((x) => !host.isHtmlPage(x)).concat(pages)) {
        const full = bare(strip(p));
        if (norm(full) === want) return p;
        if (norm(full.split('/').pop()) !== want) continue;
        if (full.split('/').slice(0, -1).join('/') === dir) return p;
        hit = hit || p;
      }
      return hit;
    }

    /** 互動網頁裡的連結（已經換算成從最上層算起的路徑）指到的內部文章；沒有回 null。 */
    function findPath(raw) {
      const p = strip(raw).replace(/^\/+/, '');
      return [p, p.normalize('NFC'), `${p}.md`, `${p.normalize('NFC')}.md`].map((x) => PREFIX + x).find((x) => rt.files.has(x)) || null;
    }

    /** 互動網頁蓋滿閱讀區，沒有一般文章的頁頂：上方留一條放「內部測試」與「筆記」。 */
    function pageBar() {
      const el = document.createElement('div');
      el.className = 'internal-page-bar';
      el.innerHTML = '<span class="internal-badge">內部測試</span><button type="button" class="annot-btn" id="internalNotesBtn" title="本篇筆記：公開的與自己的" aria-expanded="false" hidden><span class="copy-link-label">筆記</span></button>';
      return el;
    }

    /** 打不開時：沒登入就請他登入，而不是只說找不到。 */
    function explainMissing(filePath, err) {
      if (!is(filePath) || !err || err.status !== 404 || (canRead(state.account.user) && !rt.off)) return false;
      const body = $('markdownBody');
      if (body && rt.off && canRead(state.account.user)) {
        body.innerHTML = host.stateCardHtml({ icon: '🔒', title: '內部測試文章目前關閉', body: '管理員把這個功能關掉了。', actions: [{ act: 'home', label: '回首頁', primary: true }] });
      } else if (body) {
        body.innerHTML = host.stateCardHtml({
          icon: '🔒', title: '這一篇只給內測人員讀',
          body: state.account.user ? '你登入的帳號不在內測人員裡，請聯絡管理員。' : '請用內測人員的帳號登入，登入後會自動打開。',
          actions: state.account.user ? [{ act: 'home', label: '回首頁', primary: true }] : [{ act: 'login', label: '登入', primary: true }, { act: 'home', label: '回首頁' }]
        });
      }
      return true;
    }

    // ── 邀請連結 /#invite=碼 ──
    /** 從網址拿出邀請碼並清掉；沒有回空字串。 */
    function takeInvite() {
      const m = /^#invite=([A-Za-z0-9_-]{6,100})$/.exec(root.location.hash || '');
      if (!m) return '';
      root.history.replaceState(root.history.state, '', root.location.pathname + root.location.search);
      return m[1];
    }

    function openInvite(code) {
      if (!code) return;
      if (state.account.user) {
        showToast(canRead(state.account.user) ? '你已經可以讀內部測試文章，不需要再用邀請碼' : '邀請碼只能在註冊新帳號時使用。你已經有帳號，請管理員把你加入內測人員就可以了', 'info', 7000);
        return;
      }
      openAccountAuth('register', { invite: code });
    }

    return { onAccount, syncActive, resolveLink, findPath, pageBar, searchFor, missing: (p) => !!rt.tree && !rt.files.has(p), refresh, reload, counts, files: () => [...rt.files.keys()], explainMissing, takeInvite, openInvite, has: (p) => rt.files.has(p) };
  }

  const out = { PREFIX, is, strip, api, hashFor, parseHash, canRead, create };
  if (typeof module !== 'undefined' && module.exports) module.exports = out;
  else root.MdwInternal = out;
})(typeof window !== 'undefined' ? window : globalThis);
