/* ================================================================
   mdWebview — 後台：公告文章（admin-announce.js）

   後台「首頁頁尾與公告」頁的「公告文章」卡片：撰寫、修改、刪除文章。
   已發布文章的標題就是首頁公告，一篇一則，讀者點了打開文章。
   伺服器端在 lib/announcement-articles.js；文章存在經論資料庫以外的資料夾
   （預設 config.json 旁的 articles/，可用 ANNOUNCEMENT_ARTICLE_DIR 改）。
   每篇文章各自按「儲存文章」就寫入，不走後台下方的儲存列（欄位都標 data-no-dirty）。
   拆檔規則見 ARCHITECTURE.md §0.1.1；需要的 app.js 工具由 create(host) 傳進來。
   ================================================================ */
(function (root) {
  'use strict';

  function create(host) {
    const { a11yAnnounce, escHtml, fetchSuggestList, getLastAdminSettings, openAnnouncementArticle, showToast, smoothBehavior } = host;
    const $ = (id) => document.getElementById(id);

    const st = { articles: [], dir: null, editing: null, loaded: false, wired: false, busy: false, saved: '' };

    function fmtDate(ms) {
      const d = ms ? new Date(ms) : null;
      return d && !isNaN(d) ? `${d.getFullYear()}/${d.getMonth() + 1}/${d.getDate()}` : '';
    }

    async function api(path, body) {
      const opt = body === undefined ? {} : { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) };
      const r = await fetch(path, opt);
      let data = {};
      try { data = await r.json(); } catch (_) { data = {}; }
      if (!r.ok) throw new Error(data.error || `HTTP ${r.status}`);
      return data;
    }

    async function load() {
      wire();
      const list = $('annAdminList');
      if (!list) return;
      if (!st.loaded) list.innerHTML = '<li class="ann-admin-empty">載入中…</li>';
      try {
        const data = await api('/api/admin/announcement-articles');
        st.articles = Array.isArray(data.articles) ? data.articles : [];
        st.dir = data;
        st.loaded = true;
      } catch (err) {
        list.innerHTML = `<li class="ann-admin-empty is-error">讀不到公告文章：${escHtml(err.message)}　<button type="button" class="home-link" id="annAdminRetry">再試一次</button></li>`;
        const retry = $('annAdminRetry');
        if (retry) retry.addEventListener('click', load);
        return;
      }
      render();
    }

    function renderDir() {
      const el = $('annAdminDir');
      if (!el || !st.dir) return;
      const d = st.dir;
      if (d.error) {
        el.className = 'ann-admin-dir is-error';
        el.innerHTML = `⚠️ ${escHtml(d.error)}<br><span class="field-hint">請用環境變數 <code>${escHtml(d.envVar)}</code> 指定經論資料庫以外的資料夾。</span>`;
        return;
      }
      el.className = 'ann-admin-dir';
      el.innerHTML = `存放位置：<code>${escHtml(d.dir)}</code>${d.exists ? '' : '（第一次儲存時建立）'}<br><span class="field-hint">和經論資料庫分開，不會出現在檔案樹、搜尋與索引裡。要換位置請設環境變數 <code>${escHtml(d.envVar)}</code>。</span>`;
    }

    function renderList() {
      const ul = $('annAdminList');
      if (!ul) return;
      if (!st.articles.length) {
        ul.innerHTML = '<li class="ann-admin-empty">還沒有文章。按「＋ 新增文章」寫第一篇，發布後標題就是首頁公告。</li>';
        return;
      }
      const s = getLastAdminSettings && getLastAdminSettings();
      const on = !s || !!s.enableAnnouncement;
      ul.innerHTML = st.articles.map(a => {
        const tag = a.draft ? '<span class="ann-admin-badge is-draft">草稿</span>'
          : on ? '<span class="ann-admin-badge is-linked">首頁顯示中</span>'
          : '<span class="ann-admin-badge">已發布，首頁公告未開啟</span>';
        return `<li class="ann-admin-item${st.editing && st.editing.id === a.id ? ' is-editing' : ''}">
          <div class="ann-admin-item-main"><div class="ann-admin-item-title">${escHtml(a.title)}</div>
          <div class="ann-admin-item-meta">${tag}<span>${escHtml(fmtDate(a.updatedAt))} 更新</span><span class="ann-admin-id">${escHtml(a.id)}</span></div></div>
          <div class="ann-admin-item-acts">
            <button type="button" class="home-link" data-ann-view="${escHtml(a.id)}">看看</button>
            <button type="button" class="home-link" data-ann-edit="${escHtml(a.id)}">編輯</button>
            <button type="button" class="home-link ann-admin-del" data-ann-del="${escHtml(a.id)}">刪除</button>
          </div></li>`;
      }).join('');
    }

    function render() {
      renderDir();
      renderList();
    }

    function setTab(preview) {
      $('annAdminTabEdit').classList.toggle('active', !preview);
      $('annAdminTabEdit').setAttribute('aria-selected', preview ? 'false' : 'true');
      $('annAdminTabPreview').classList.toggle('active', preview);
      $('annAdminTabPreview').setAttribute('aria-selected', preview ? 'true' : 'false');
      $('annAdminBody').hidden = preview;
      $('annAdminPreview').hidden = !preview;
      if (preview) renderPreview();
    }

    async function renderPreview() {
      const box = $('annAdminPreview');
      const body = $('annAdminBody').value;
      if (!body.trim()) { box.innerHTML = '<p class="ann-admin-empty">還沒有內容。</p>'; return; }
      box.innerHTML = '<p class="ann-admin-empty">預覽中…</p>';
      try {
        const d = await api('/api/admin/announcement-articles/preview', { body });
        box.innerHTML = d.html || '';
      } catch (err) {
        box.innerHTML = `<p class="ann-admin-empty is-error">預覽失敗：${escHtml(err.message)}</p>`;
      }
    }

    function editorSnapshot() {
      return JSON.stringify([$('annAdminTitle').value, $('annAdminBody').value, $('annAdminDraft').checked]);
    }

    function openEditor(article) {
      if (st.editing && editorSnapshot() !== st.saved && !confirm('目前編輯中的文章還沒儲存，要放棄嗎？')) return;
      const a = article || { id: '', title: '', body: '', draft: false };
      st.editing = a;
      $('annAdminEditorTitle').textContent = a.id ? `編輯：${a.title}` : '新增文章';
      $('annAdminTitle').value = a.title || '';
      $('annAdminBody').value = a.body || '';
      $('annAdminDraft').checked = !!a.draft;
      $('annAdminView').hidden = !a.id;
      setTab(false);
      st.saved = editorSnapshot();
      const ed = $('annAdminEditor');
      ed.hidden = false;
      renderList();
      ed.scrollIntoView({ block: 'start', behavior: smoothBehavior() });
      setTimeout(() => $('annAdminTitle').focus({ preventScroll: true }), 250);
    }

    function closeEditor(force) {
      if (!force && st.editing && editorSnapshot() !== st.saved && !confirm('文章還沒儲存，要放棄修改嗎？')) return;
      st.editing = null;
      $('annAdminEditor').hidden = true;
      renderList();
    }

    async function save() {
      if (st.busy || !st.editing) return;
      const title = $('annAdminTitle').value.trim();
      if (!title) { showToast('請先輸入標題', 'warning'); $('annAdminTitle').focus(); return; }
      st.busy = true;
      const btn = $('annAdminSave');
      btn.disabled = true;
      btn.textContent = '儲存中…';
      try {
        const d = await api('/api/admin/announcement-articles', {
          id: st.editing.id || undefined,
          title,
          body: $('annAdminBody').value,
          draft: $('annAdminDraft').checked
        });
        const a = d.article;
        st.editing = a;
        $('annAdminEditorTitle').textContent = `編輯：${a.title}`;
        $('annAdminView').hidden = false;
        st.saved = editorSnapshot();
        await load(); // 順序由伺服器決定
        fetchSuggestList(); // 首頁公告跟著更新
        const msg = a.draft ? '已存成草稿（讀者看不到）' : '✅ 已儲存，標題會顯示在首頁公告';
        showToast(msg, 'success');
        a11yAnnounce(msg);
      } catch (err) {
        showToast(`❌ 儲存失敗：${err.message}`, 'error');
      } finally {
        st.busy = false;
        btn.disabled = false;
        btn.textContent = '儲存文章';
      }
    }

    async function remove(id) {
      const a = st.articles.find(x => x.id === id);
      if (!a) return;
      if (!confirm(`刪除文章「${a.title}」？\n首頁公告的這一則也會一起拿掉。\n（檔案會改名保留在資料夾裡，需要時可以救回）`)) return;
      try {
        await api('/api/admin/announcement-articles/delete', { id });
        st.articles = st.articles.filter(x => x.id !== id);
        if (st.editing && st.editing.id === id) closeEditor(true);
        render();
        fetchSuggestList();
        showToast('已刪除文章', 'success');
      } catch (err) {
        showToast(`❌ 刪除失敗：${err.message}`, 'error');
      }
    }

    function wire() {
      if (st.wired) return;
      const card = $('annAdminCard');
      if (!card) return;
      st.wired = true;
      card.addEventListener('click', (e) => {
        const t = e.target.closest('button');
        if (!t) return;
        if (t.dataset.annEdit) openEditor(st.articles.find(a => a.id === t.dataset.annEdit));
        else if (t.dataset.annDel) remove(t.dataset.annDel);
        else if (t.dataset.annView) openAnnouncementArticle(t.dataset.annView);
      });
      $('annAdminNew').addEventListener('click', () => openEditor(null));
      $('annAdminCancel').addEventListener('click', () => closeEditor(false));
      $('annAdminSave').addEventListener('click', save);
      $('annAdminView').addEventListener('click', () => { if (st.editing && st.editing.id) openAnnouncementArticle(st.editing.id); });
      $('annAdminTabEdit').addEventListener('click', () => setTab(false));
      $('annAdminTabPreview').addEventListener('click', () => setTab(true));
      $('annAdminBody').addEventListener('keydown', (e) => {
        if ((e.metaKey || e.ctrlKey) && e.key === 's') { e.preventDefault(); save(); }
      });
    }

    return { load, render };
  }

  const api = { create };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.MdwAdminAnnounce = api;
})(typeof window !== 'undefined' ? window : globalThis);
