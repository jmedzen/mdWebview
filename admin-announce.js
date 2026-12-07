/* ================================================================
   mdWebview — 後台：公告說明文章（admin-announce.js）

   後台「首頁頁尾與公告」頁的「公告說明文章」卡片：撰寫、修改、刪除說明文章，
   並把文章連到某一則公告（讀者在首頁點那一則就打開文章）。
   伺服器端在 lib/announcement-articles.js；文章存在經論資料庫以外的資料夾
   （預設 config.json 旁的 announcement-articles/，可用 ANNOUNCEMENT_ARTICLE_DIR 改）。
   每篇文章各自按「儲存文章」就寫入，不走後台下方的儲存列（欄位都標 data-no-dirty）。
   拆檔規則見 ARCHITECTURE.md §0.1.1；需要的 app.js 工具由 create(host) 傳進來。
   ================================================================ */
(function (root) {
  'use strict';

  /** 公告的一行 → 比對用文字（同 lib/announcement-articles.js normLine）。 */
  function normLine(line) {
    return String(line || '').replace(/^\s*(?:[*\-•·]|\d+[.、)])\s+/, '').replace(/\s+/g, ' ').trim();
  }
  function splitLines(message) {
    return String(message || '').split(/\r?\n/).map(normLine).filter(Boolean);
  }

  function create(host) {
    const { a11yAnnounce, escHtml, getLastAdminSettings, openAnnouncementArticle, showToast, smoothBehavior } = host;
    const $ = (id) => document.getElementById(id);

    const st = { articles: [], dir: null, editing: null, loaded: false, wired: false, busy: false, saved: '' };

    function currentLines() {
      const ta = $('settingsAnnouncementMessage');
      return splitLines(ta ? ta.value : '');
    }
    function savedLines() {
      const s = getLastAdminSettings && getLastAdminSettings();
      return splitLines(s ? s.announcementMessage : '');
    }
    function articleFor(line) {
      // 已依修改時間新→舊排好，草稿不算（和伺服器 linksFor 相同）
      return st.articles.find(a => !a.draft && a.announcement === line) || null;
    }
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
        list.innerHTML = `<li class="ann-admin-empty is-error">讀不到說明文章：${escHtml(err.message)}　<button type="button" class="home-link" id="annAdminRetry">再試一次</button></li>`;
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

    function renderLines() {
      const ul = $('annAdminLines');
      if (!ul) return;
      const lines = currentLines();
      const saved = savedLines();
      const unsaved = $('annAdminUnsaved');
      if (unsaved) unsaved.hidden = lines.join('\n') === saved.join('\n');
      if (!lines.length) {
        ul.innerHTML = '<li class="ann-admin-empty">上方「公告內容」還沒有公告。</li>';
        return;
      }
      ul.innerHTML = lines.map((line, i) => {
        const a = articleFor(line);
        const draft = !a && st.articles.find(x => x.draft && x.announcement === line);
        const status = a
          ? `<span class="ann-admin-badge is-linked">已連到</span><span class="ann-admin-linked">${escHtml(a.title)}</span>`
          : draft ? `<span class="ann-admin-badge is-draft">草稿</span><span class="ann-admin-linked">${escHtml(draft.title)}</span>`
          : '<span class="ann-admin-badge">沒有說明</span>';
        const btn = a || draft
          ? `<button type="button" class="home-link" data-ann-edit="${escHtml((a || draft).id)}">編輯</button>`
          : `<button type="button" class="home-link" data-ann-write="${i}">＋ 寫說明</button>`;
        return `<li class="ann-admin-line"><div class="ann-admin-line-text">${escHtml(line)}</div><div class="ann-admin-line-status">${status}${btn}</div></li>`;
      }).join('');
    }

    function renderList() {
      const ul = $('annAdminList');
      if (!ul) return;
      if (!st.articles.length) {
        ul.innerHTML = '<li class="ann-admin-empty">還沒有說明文章。按「＋ 新增文章」或在上面某一則公告旁按「＋ 寫說明」。</li>';
        return;
      }
      const lines = new Set(currentLines());
      ul.innerHTML = st.articles.map(a => {
        let tag;
        if (a.draft) tag = '<span class="ann-admin-badge is-draft">草稿</span>';
        else if (a.announcement && lines.has(a.announcement) && articleFor(a.announcement) === a) tag = '<span class="ann-admin-badge is-linked">已連到公告</span>';
        else if (a.announcement && lines.has(a.announcement)) tag = '<span class="ann-admin-badge">同一則有較新的文章</span>';
        else if (a.announcement) tag = '<span class="ann-admin-badge is-warn">公告已改，沒有連上</span>';
        else tag = '<span class="ann-admin-badge">沒有連到公告</span>';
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
      renderLines();
      renderList();
    }

    function fillLinkSelect(selected) {
      const sel = $('annAdminLink');
      const lines = currentLines();
      const opts = ['<option value="">（不連到公告）</option>'];
      for (const l of lines) opts.push(`<option value="${escHtml(l)}">${escHtml(l)}</option>`);
      if (selected && !lines.includes(selected)) {
        opts.push(`<option value="${escHtml(selected)}">（原本的公告，現在已改掉）${escHtml(selected)}</option>`);
      }
      sel.innerHTML = opts.join('');
      sel.value = selected || '';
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
      return JSON.stringify([$('annAdminTitle').value, $('annAdminLink').value, $('annAdminBody').value, $('annAdminDraft').checked]);
    }

    function openEditor(article, presetLine) {
      if (st.editing && editorSnapshot() !== st.saved && !confirm('目前編輯中的文章還沒儲存，要放棄嗎？')) return;
      const a = article || { id: '', title: '', announcement: presetLine || '', body: '', draft: false };
      st.editing = a;
      $('annAdminEditorTitle').textContent = a.id ? `編輯：${a.title}` : '新增文章';
      $('annAdminTitle').value = a.title || '';
      fillLinkSelect(a.announcement || '');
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
          announcement: $('annAdminLink').value,
          body: $('annAdminBody').value,
          draft: $('annAdminDraft').checked
        });
        const a = d.article;
        st.articles = [a].concat(st.articles.filter(x => x.id !== a.id));
        st.editing = a;
        $('annAdminEditorTitle').textContent = `編輯：${a.title}`;
        $('annAdminView').hidden = false;
        st.saved = editorSnapshot();
        render();
        const linkedLive = !a.draft && a.announcement && savedLines().includes(a.announcement);
        const msg = a.draft ? '已存成草稿（讀者看不到）'
          : linkedLive ? '✅ 已儲存，首頁那一則公告現在可以點開這篇'
          : a.announcement ? '✅ 已儲存；公告內容按下方「儲存」後，首頁就會連過來' : '✅ 已儲存（還沒連到公告）';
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
      if (!confirm(`刪除說明文章「${a.title}」？\n首頁公告不會被刪，只是那一則不能再點開。\n（檔案會改名保留在資料夾裡，需要時可以救回）`)) return;
      try {
        await api('/api/admin/announcement-articles/delete', { id });
        st.articles = st.articles.filter(x => x.id !== id);
        if (st.editing && st.editing.id === id) closeEditor(true);
        render();
        showToast('已刪除說明文章', 'success');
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
        else if (t.dataset.annWrite !== undefined) openEditor(null, currentLines()[Number(t.dataset.annWrite)] || '');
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
      // 公告內容邊打邊更新「目前的公告」與下拉選單
      const ta = $('settingsAnnouncementMessage');
      if (ta) ta.addEventListener('input', () => {
        renderLines();
        renderList();
        if (st.editing) fillLinkSelect($('annAdminLink').value);
      });
    }

    return { load, render, normLine, splitLines };
  }

  const api = { create, normLine, splitLines };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.MdwAdminAnnounce = api;
})(typeof window !== 'undefined' ? window : globalThis);
