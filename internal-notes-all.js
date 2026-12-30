/* ================================================================
   mdWebview — 內部測試文章的「全部筆記」（internal-notes-all.js，2026-12）

   把所有內部文章的公開筆記列在一起：依處理狀態、文章、作者篩選，只看新的，點一則就打開文章跳到那裡。
   資料每次打開時從 /api/internal/notes/all 讀，不存在這台裝置；篩選在瀏覽器裡做。
   管理員另外可以：匯出成 Markdown（照目前的篩選），替找不到文章的筆記（改名又改過內容）指定現在是哪一篇。
   寫、回覆、改處理狀態都在文章裡的面板（internal-notes.js）。
   ================================================================ */
(function (root) {
  'use strict';

  const N = root.MdwInternalNotes || (typeof require === 'function' ? require('./internal-notes.js') : null);
  const VIEWS = [['todo', '還沒處理完'], ['open', '未處理'], ['accepted', '採納'], ['done', '已修改'], ['declined', '不採納'], ['all', '全部']];
  const SHOW_STEP = 200;

  const nameOf = (p) => String(p || '').replace(/^internal:/, '').replace(/(?:\.page\.html|\.md)$/i, '');
  const inView = (n, view) => view === 'all' || (view === 'todo' ? n.status === 'open' || n.status === 'accepted' : n.status === view);
  const isFresh = (n) => !!n.isNew || n.replies.some((r) => r.isNew);

  /** f：{ view, file, author, fresh, lost } */
  function pick(notes, f) {
    return notes.filter((n) => inView(n, f.view) && (!f.file || n.path === f.file) && (!f.author || [n, ...n.replies].some((x) => x.author === f.author)) && (!f.fresh || isFresh(n)) && (!f.lost || n.lost));
  }

  /** 匯出：依文章分段，照行號排。 */
  function toMarkdown(notes, when) {
    const files = new Map();
    for (const n of notes) files.set(n.path, (files.get(n.path) || []).concat(n));
    const indent = (s) => String(s).split('\n').join('\n  ');
    const who = (n) => `${n.author || '已刪除的帳號'}${n.admin ? '（管理員）' : ''}，${N.timeText(n.updatedAt)}`;
    let out = `# 內部測試文章的公開筆記\n\n${when}匯出，共 ${notes.length} 則。內部文稿，請勿外傳。\n`;
    for (const [p, list] of [...files].sort((a, b) => a[0].localeCompare(b[0], 'zh-Hant', { numeric: true }))) {
      out += `\n## ${nameOf(p)}\n`;
      for (const n of list.sort((a, b) => a.line - b.line || a.off - b.off)) {
        out += `\n- 【${N.STATUS[n.status]}】第 ${n.line} 行「${n.q.replace(/\s+/g, ' ')}」\n\n  ${n.gone ? '（這則筆記已經刪除）' : `${indent(n.body)}\n\n  ${who(n)}`}\n`;
        for (const r of n.replies) out += `\n  - 回覆：${indent(indent(r.body))}\n\n    ${who(r)}\n`;
      }
    }
    return out;
  }

  function create(host) {
    const { accountApi, escHtml, state } = host;
    const rt = { notes: [], more: false, now: 0, loading: false, error: false, f: { view: 'todo', file: '', author: '', fresh: false, lost: false }, max: SHOW_STEP };
    let dlg = null;
    const $$ = (sel) => dlg.querySelector(sel);
    const isAdmin = () => !!state.account.user && state.account.user.role === 'admin';

    function ensure() {
      if (dlg) return;
      dlg = document.createElement('dialog');
      dlg.className = 'notes-all';
      dlg.setAttribute('aria-labelledby', 'notesAllTitle');
      dlg.innerHTML = `<div class="annot-head"><h2 id="notesAllTitle">全部筆記</h2><button type="button" class="annot-close" data-act="close" aria-label="關閉全部筆記">✕</button></div>
        <p class="annot-who">所有內部文章的公開筆記，不含你「自己的」。</p>
        <div class="notes-all-bar"><div class="notes-all-chips" role="group" aria-label="處理狀態"></div>
          <select data-f="file" aria-label="文章"></select><select data-f="author" aria-label="誰寫的"></select>
          <div class="notes-all-tools"><button type="button" data-act="seen">全部標成看過</button><button type="button" data-act="export">匯出</button></div></div>
        <p class="notes-all-msg" role="status"></p>
        <div class="notes-all-list"></div>
        <label class="notes-all-mail" hidden><input type="checkbox" data-act="mail"> 有新的筆記時寄 Email 提醒我（每天最多一封）</label>`;
      document.body.appendChild(dlg);
      dlg.addEventListener('click', onClick);
      dlg.addEventListener('change', (e) => {
        if (e.target.dataset.f) { rt.f[e.target.dataset.f] = e.target.value; rt.max = SHOW_STEP; render(); }
      });
    }

    function open() {
      ensure();
      host.closeSide();
      if (!dlg.open) dlg.showModal();
      say('');
      Object.assign(rt.f, { fresh: false, lost: false });
      rt.max = SHOW_STEP;
      load();
    }
    const say = (msg) => { $$('.notes-all-msg').textContent = msg; };

    async function load() {
      rt.loading = !rt.notes.length;
      rt.error = false;
      render();
      const r = await accountApi('/api/internal/notes/all');
      rt.loading = false;
      if (r.ok) {
        Object.assign(rt, { notes: r.data.notes, more: r.data.more, now: r.data.now });
        showMail(r.data.digest);
      }
      else { rt.error = true; rt.notes = []; }
      render();
    }

    function showMail(d) {
      $$('.notes-all-mail').hidden = !d.available;
      $$('[data-act="mail"]').checked = d.on;
    }
    async function setMail(on) {
      const r = await accountApi('/api/internal/notes/digest', { method: 'POST', body: { on } });
      if (r.ok) showMail(r.data.digest); else $$('[data-act="mail"]').checked = !on;
      say(r.ok ? (on ? '有新的筆記時會寄 Email 提醒你' : '不再寄 Email 提醒') : '沒有存起來，請再試一次');
    }

    const options = (list, value, all) => `<option value="">${all}</option>` + list.map(([v, name]) => `<option value="${escHtml(v)}"${v === value ? ' selected' : ''}>${escHtml(name)}</option>`).join('');

    function render() {
      const f = rt.f;
      const files = [...new Set(rt.notes.map((n) => n.path))].sort((a, b) => a.localeCompare(b, 'zh-Hant', { numeric: true }));
      const authors = [...new Set(rt.notes.flatMap((n) => [n, ...n.replies]).map((n) => n.author).filter(Boolean))].sort((a, b) => a.localeCompare(b, 'zh-Hant'));
      if (!files.includes(f.file)) f.file = '';
      if (!authors.includes(f.author)) f.author = '';
      const fresh = rt.notes.filter(isFresh).length;
      const lost = rt.notes.filter((n) => n.lost).length;
      if (!fresh) f.fresh = false;
      if (!lost) f.lost = false;
      const chip = (act, v, name, on, n) => `<button type="button" data-act="${act}" data-v="${v}" aria-pressed="${on}">${name} ${n}</button>`;
      $$('.notes-all-chips').innerHTML = VIEWS.map(([v, name]) => chip('view', v, name, f.view === v, pick(rt.notes, Object.assign({}, f, { view: v })).length)).join('')
        + (fresh ? chip('fresh', '', '只看新的', f.fresh, fresh) : '') + (lost ? chip('lost', '', '找不到文章的', f.lost, lost) : '');
      $$('[data-f="file"]').innerHTML = options(files.map((p) => [p, nameOf(p)]), f.file, '所有文章');
      $$('[data-f="author"]').innerHTML = options(authors.map((a) => [a, a]), f.author, '所有人');
      $$('[data-act="seen"]').hidden = !fresh;
      const shown = pick(rt.notes, f);
      $$('[data-act="export"]').hidden = !isAdmin() || !shown.length;
      const list = $$('.notes-all-list');
      if (rt.loading) list.innerHTML = '<p class="annot-empty">載入中…</p>';
      else if (rt.error) list.innerHTML = '<p class="annot-empty">載入失敗。<button type="button" data-act="reload">再試一次</button></p>';
      else if (!rt.notes.length) list.innerHTML = '<p class="annot-empty">還沒有公開的筆記。打開一篇內部文章，選取文字，再按「筆記」就能寫。</p>';
      else if (!shown.length) list.innerHTML = '<p class="annot-empty">沒有符合的筆記。</p>';
      else {
        list.innerHTML = shown.slice(0, rt.max).map(rowHtml).join('')
          + (shown.length > rt.max ? `<p class="annot-empty"><button type="button" data-act="more">再列出 ${Math.min(SHOW_STEP, shown.length - rt.max)} 則</button></p>` : '')
          + (rt.more ? '<p class="annot-empty">筆記太多，只列出最近有動靜的。</p>' : '');
      }
    }

    function rowHtml(n) {
      const last = n.replies[n.replies.length - 1];
      const inner = `<span class="notes-all-file">${isFresh(n) ? '<span class="annot-new">新</span> ' : ''}${escHtml(nameOf(n.path))}</span>
        <span class="annot-quote">${escHtml(n.q)}</span>
        <span class="annot-body">${n.gone ? '（這則筆記已經刪除，回覆留著）' : escHtml(n.body)}</span>
        <span class="annot-meta"><span>${n.gone ? '' : `<b>${escHtml(n.author || '已刪除的帳號')}</b>${n.admin ? ' <span class="annot-role">管理員</span>' : ''} · ${N.timeText(n.updatedAt)}`}${last ? ` · ${n.replies.length} 則回覆，最近 ${escHtml(last.author || '已刪除的帳號')}` : ''}</span><span class="annot-status s-${n.status}">${N.STATUS[n.status]}</span></span>`;
      if (!n.lost) return `<button type="button" class="notes-all-row" data-act="go" data-id="${n.id}">${inner}</button>`;
      return `<div class="notes-all-row" data-id="${n.id}">${inner}<span class="annot-lost">找不到這篇文章，可能改了名字又改過內容。${isAdmin() ? '' : '管理員可以指定現在是哪一篇。'}</span>
        ${isAdmin() ? `<span class="notes-all-move"><select aria-label="現在是哪一篇"><option value="">選現在是哪一篇…</option>${host.files().map((p) => `<option value="${escHtml(p)}">${escHtml(nameOf(p))}</option>`).join('')}</select><button type="button" data-act="move">整篇的筆記接過去</button></span>` : ''}</div>`;
    }

    async function onClick(e) {
      if (e.target === dlg) { dlg.close(); return; } // 點外面
      const btn = e.target.closest('[data-act]');
      if (!btn) return;
      const act = btn.dataset.act;
      const row = btn.closest('[data-id]');
      const n = row && rt.notes.find((x) => x.id === Number(row.dataset.id));
      if (act === 'close') dlg.close();
      else if (act === 'reload') load();
      else if (act === 'mail') setMail(btn.checked);
      else if (act === 'more') { rt.max += SHOW_STEP; render(); }
      else if (act === 'view' || act === 'fresh' || act === 'lost') {
        if (act === 'view') rt.f.view = btn.dataset.v;
        else { rt.f[act] = !rt.f[act]; if (rt.f[act]) rt.f.view = 'all'; }
        rt.max = SHOW_STEP;
        render();
        const again = $$(`[data-act="${act}"][data-v="${btn.dataset.v}"]`);
        if (again) again.focus();
      } else if (act === 'go' && n) { dlg.close(); host.openNote(n.path, n.id); }
      else if (act === 'seen') {
        const r = await accountApi('/api/internal/notes/seen', { method: 'POST', body: { all: true, at: rt.now } });
        if (!r.ok) { say('沒有存起來，請再試一次'); return; }
        host.counts(r.data);
        load();
      } else if (act === 'export') download();
      else if (act === 'move' && n) move(n, row.querySelector('select').value);
    }

    async function move(n, to) {
      if (!to) { say('請先選現在是哪一篇'); return; }
      const count = rt.notes.filter((x) => x.path === n.path).length;
      if (!root.confirm(`把「${nameOf(n.path)}」的 ${count} 則筆記接到「${nameOf(to)}」？接過去後不能分開。`)) return;
      const r = await accountApi('/api/internal/notes/move', { method: 'POST', body: { from: n.path, to } });
      say(r.ok ? `已把 ${count} 則筆記接到「${nameOf(to)}」` : (r.data && r.data.error) || '沒有存起來，請再試一次');
      if (r.ok) { host.refresh(); load(); }
    }

    function download() {
      const d = new Date();
      const p = (x) => String(x).padStart(2, '0');
      const day = `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`;
      const a = document.createElement('a');
      a.href = URL.createObjectURL(new Blob([toMarkdown(pick(rt.notes, rt.f), day)], { type: 'text/markdown;charset=utf-8' }));
      a.download = `內部文章筆記-${day}.md`;
      a.click();
      setTimeout(() => URL.revokeObjectURL(a.href), 10000);
    }

    /** 登出或移出群組：關掉並清掉內容。 */
    function forget() {
      rt.notes = [];
      if (dlg) { if (dlg.open) dlg.close(); dlg.remove(); dlg = null; }
    }

    return { open, forget };
  }

  const out = { create, pick, toMarkdown };
  if (typeof module !== 'undefined' && module.exports) module.exports = out;
  root.MdwInternalNotesAll = out;
})(typeof window !== 'undefined' ? window : globalThis);
