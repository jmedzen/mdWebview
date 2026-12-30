/* ================================================================
   mdWebview — 內部測試文章的共用註解（internal-notes.js，2026-12）

   內測人員與管理員在內部文章上選字 →「註解」，寫的內容所有內測人員與管理員都看得到。
   資料只放伺服器（lib/internal-notes.js），不存這台裝置、不進個人筆記與書籤。
   打開文章時讀一次，之後畫面看得見時每 30 秒更新一次。

   內文用 CSS Custom Highlight 畫虛線（不改動 DOM），點虛線或頁頂「註解」打開右側（手機下方）的清單。
   文章改過後用「行號＋原文＋前後文」找回原處（text-anchor.js）；找不到的仍留在清單，標「原文已改」。
   互動網頁（.page.html）的字在隔離的內嵌頁裡：選字、畫線、捲動都交給 page-marks.js，這裡給它註解清單（pageNotes）。
   拆檔規則見 ARCHITECTURE.md §0.1.1。
   ================================================================ */
(function (root) {
  'use strict';

  const POLL_MS = 30000;
  const PAINT_DELAY_MS = 200;
  const HL_NAME = 'mdw-annot';
  const HL_ON = 'mdw-annot-on';

  /** 顯示用的時間：今天只寫時分，今年不寫年。 */
  function timeText(ms, now = new Date()) {
    const d = new Date(ms);
    const p = (n) => String(n).padStart(2, '0');
    const hm = `${p(d.getHours())}:${p(d.getMinutes())}`;
    if (d.toDateString() === now.toDateString()) return `今天 ${hm}`;
    return `${d.getFullYear() === now.getFullYear() ? '' : `${d.getFullYear()} 年 `}${d.getMonth() + 1} 月 ${d.getDate()} 日 ${hm}`;
  }

  function create(host) {
    const { $, accountApi, canRead, escHtml, isHtmlPage, isInternal, isVirtualMode, openAccountAuth, scrollToLine, showToast, state, storage, text } = host;
    const TA = root.MdwTextAnchor;
    const NAME_OK = 'mdw_annot_name_ok';
    const rt = { file: null, notes: [], limits: { body: 2000, quote: 1000 }, loaded: false, error: false, painted: [], lost: new Set(), draft: null, focusId: null, timer: 0, paintTimer: 0, observer: null, seq: 0, returnTo: null };

    const supported = () => !!(root.CSS && root.CSS.highlights && typeof root.Highlight === 'function');
    const active = () => !!rt.file && rt.file === state.currentFile;
    const onPage = () => !!rt.file && isHtmlPage(rt.file); // 這一篇是互動網頁
    const panel = () => $('internalNotes');
    const isOpen = () => { const el = panel(); return !!el && !el.hidden; };

    // ── 讀取 ──
    /** 換篇、登入、登出時呼叫。 */
    function sync(path) {
      const file = isInternal(path) && canRead(state.account.user) ? path : null;
      if (file === rt.file) { updateButton(); return; }
      if (rt.draft && rt.draft.text.trim() && rt.file) keepDraft();
      clearTimeout(rt.timer);
      Object.assign(rt, { file, notes: [], loaded: false, error: false, painted: [], lost: new Set(), draft: null, focusId: null });
      rt.seq++;
      close();
      paint();
      if (file) load();
    }

    async function load() {
      const file = rt.file;
      if (!file) return;
      clearTimeout(rt.timer);
      const seq = ++rt.seq;
      const r = await accountApi(`/api/internal/notes?path=${encodeURIComponent(file)}`);
      if (seq !== rt.seq || rt.file !== file) return;
      if (r.ok) {
        const changed = !rt.loaded || rt.error || JSON.stringify(r.data.notes) !== JSON.stringify(rt.notes);
        Object.assign(rt, { notes: r.data.notes, limits: r.data.limits, loaded: true, error: false });
        if (changed) { paint(); renderList(); }
      } else if (!rt.loaded) { rt.error = true; renderList(); }
      if (r.status === 401 || r.status === 404) return; // 已登出、移出群組或檔案不在了：不再更新
      rt.timer = setTimeout(poll, POLL_MS);
    }
    function poll() {
      if (document.visibilityState === 'visible') load();
      else rt.timer = setTimeout(poll, POLL_MS);
    }

    // ── 畫在內文上 ──
    const marks = {};
    function setMarks(name, ranges) {
      if (!supported()) return;
      const h = marks[name] || (marks[name] = new root.Highlight());
      h.clear();
      for (const r of ranges) h.add(r);
      if (ranges.length) root.CSS.highlights.set(name, h); else root.CSS.highlights.delete(name);
      host.nudge();
    }

    function watch(body) {
      if (rt.observer || typeof MutationObserver !== 'function') return;
      // 大檔捲動載入新段落、繁簡轉換改寫文字後，要重新定位
      rt.observer = new MutationObserver(() => { if (rt.notes.length || rt.draft) schedulePaint(); });
      rt.observer.observe(body, { childList: true, subtree: true, characterData: true });
    }
    function schedulePaint() {
      clearTimeout(rt.paintTimer);
      rt.paintTimer = setTimeout(paint, PAINT_DELAY_MS);
    }

    function paint() {
      clearTimeout(rt.paintTimer);
      updateButton();
      if (onPage()) {
        rt.painted = [];
        setMarks(HL_NAME, []); setMarks(HL_ON, []);
        host.page.paint(); // 畫好後頁面回報找到哪幾則（seen）
        return;
      }
      const body = $('markdownBody');
      if (!body) return;
      watch(body);
      if (!active() || (!rt.notes.length && !rt.draft)) { rt.painted = []; setMarks(HL_NAME, []); setMarks(HL_ON, []); return; }
      const idx = text.index(body);
      if (!idx.text) return;
      const ls = idx.lineStarts;
      const inView = (a) => !isVirtualMode() || (ls.length && a.line >= ls[0].line && a.line <= ls[ls.length - 1].line);
      const painted = [];
      const lost = new Set();
      for (const n of rt.notes) {
        if (!inView(n)) continue;
        const at = TA.locate(idx.text, n, ls);
        const range = at && text.range(idx, at.s, at.e);
        if (range) painted.push({ id: n.id, range, len: n.q.length });
        else if (!idx.conv) lost.add(n.id);
      }
      const lostChanged = lost.size !== rt.lost.size || [...lost].some((x) => !rt.lost.has(x));
      Object.assign(rt, { painted, lost });
      setMarks(HL_NAME, painted.map((p) => p.range));
      const on = rt.draft && !rt.draft.id ? TA.locate(idx.text, rt.draft.anchor, ls) : null;
      setMarks(HL_ON, on ? [text.range(idx, on.s, on.e)].filter(Boolean) : painted.filter((p) => p.id === rt.focusId).map((p) => p.range));
      if (lostChanged) renderList();
    }

    /** 點到的那一則 { id, len }；疊在一起時取最短的。 */
    function noteAt(x, y) {
      if (!active()) return null;
      return rt.painted.filter((p) => [...p.range.getClientRects()].some((r) => x >= r.left - 1 && x <= r.right + 1 && y >= r.top - 1 && y <= r.bottom + 6))
        .map((p) => ({ id: p.id, len: p.len })).sort((a, b) => a.len - b.len)[0] || null;
    }

    // ── 互動網頁：交給 page-marks.js 的部分 ──
    const DRAFT = 'draft';
    const wire = (id, a, on) => ({ id, line: a.line, off: a.off, q: a.q, pre: a.pre, suf: a.suf, c: on ? 'on' : 'n' });
    const pageNotes = {
      /** 要畫的位置；註解的內容與作者不送進頁面。 */
      marks: () => rt.notes.map((n) => wire(`n${n.id}`, n, n.id === rt.focusId && !(rt.draft && !rt.draft.id)))
        .concat(rt.draft && !rt.draft.id ? [wire(DRAFT, rt.draft.anchor, true)] : []),
      quote: () => rt.limits.quote,
      /** 頁面上找得到的那幾則。 */
      seen(ids) {
        const have = new Set(ids);
        const lost = new Set(rt.notes.filter((n) => !have.has(`n${n.id}`)).map((n) => n.id));
        const changed = lost.size !== rt.lost.size || [...lost].some((x) => !rt.lost.has(x));
        rt.lost = lost;
        if (changed) renderList();
      },
      open(id) {
        const n = rt.notes.find((x) => `n${x.id}` === id);
        if (n) open(n.id);
      }
    };

    // ── 頁頂按鈕 ──
    function updateButton() {
      const b = $('internalNotesBtn');
      if (!b) return;
      b.hidden = !active();
      const n = rt.notes.length;
      b.querySelector('.copy-link-label').textContent = n ? `註解 ${n}` : '註解';
      b.setAttribute('aria-label', n ? `共用註解，${n} 則` : '共用註解');
      b.setAttribute('aria-expanded', isOpen() ? 'true' : 'false');
    }

    // ── 清單面板 ──
    function ensurePanel() {
      let el = panel();
      if (el) return el;
      el = document.createElement('aside');
      el.id = 'internalNotes';
      el.className = 'annot-panel';
      el.hidden = true;
      el.tabIndex = -1;
      el.setAttribute('role', 'dialog');
      el.setAttribute('aria-labelledby', 'internalNotesTitle');
      el.innerHTML = `<div class="annot-head"><h2 id="internalNotesTitle">註解</h2><button type="button" class="annot-close" aria-label="關閉註解">✕</button></div>
        <p class="annot-who">所有內測人員與管理員都看得到。</p>
        <div class="annot-list" id="internalNotesList"></div>`;
      document.body.appendChild(el);
      el.querySelector('.annot-close').addEventListener('click', () => close(true));
      el.addEventListener('keydown', (e) => {
        if (e.key === 'Escape' && !e.isComposing) { e.preventDefault(); e.stopPropagation(); if (rt.draft) cancelDraft(); else close(true); }
        if (e.key === 'Enter' && (e.metaKey || e.ctrlKey) && e.target.matches('.annot-text')) { e.preventDefault(); save(); }
      });
      el.addEventListener('input', (e) => {
        if (!rt.draft) return;
        if (e.target.matches('.annot-text')) { rt.draft.text = e.target.value; updateCount(); }
        if (e.target.matches('.annot-name')) rt.draft.name = e.target.value;
      });
      el.addEventListener('click', onClick);
      const vv = root.visualViewport;
      if (vv) {
        // iPhone 鍵盤彈出時，面板底部貼齊鍵盤上緣
        const fit = () => el.style.setProperty('--annot-kb', `${Math.max(0, Math.round(root.innerHeight - vv.height - vv.offsetTop))}px`);
        vv.addEventListener('resize', fit);
        vv.addEventListener('scroll', fit);
      }
      return el;
    }

    function open(id) {
      if (!active()) return;
      const el = ensurePanel();
      if (el.hidden) rt.returnTo = document.activeElement;
      el.hidden = false;
      document.body.classList.add('annot-open');
      rt.focusId = id || null;
      renderList();
      paint();
      const item = id && el.querySelector(`[data-note="${id}"]`);
      if (item) item.scrollIntoView({ block: 'nearest' });
      if (!rt.draft) el.focus({ preventScroll: true });
    }

    function close(focusBack) {
      const el = panel();
      if (!el || el.hidden) return;
      if (focusBack && !leaveDraft()) return;
      el.hidden = true;
      document.body.classList.remove('annot-open');
      rt.draft = null;
      rt.focusId = null;
      paint();
      if (focusBack && rt.returnTo && rt.returnTo.isConnected) rt.returnTo.focus({ preventScroll: true });
    }

    /** 換頁時還有沒存的字：留在這個分頁裡，回到同一篇再接著寫。 */
    const drafts = new Map();
    function keepDraft() { if (!rt.draft.id) drafts.set(rt.file, rt.draft); }
    /** 有還沒存的字時先問；可以離開回 true。 */
    function leaveDraft() {
      const d = rt.draft;
      return !d || d.text.trim() === (d.before || '') || root.confirm('註解還沒儲存，確定不要了嗎？');
    }

    function itemHtml(n) {
      if (rt.draft && rt.draft.id === n.id) return editorHtml(n);
      return `<article class="annot-item${n.id === rt.focusId ? ' on' : ''}" data-note="${n.id}">
        <button type="button" class="annot-quote" data-act="jump" title="跳到原文">${escHtml(n.q)}</button>
        ${rt.lost.has(n.id) ? `<p class="annot-lost">${onPage() ? '原文目前沒有顯示在頁面上' : '原文已改，找不到原處'}</p>` : ''}
        <div class="annot-body">${escHtml(n.body)}</div>
        <div class="annot-meta"><span><b>${escHtml(n.author || '已刪除的帳號')}</b> · ${timeText(n.updatedAt)}${n.edited ? '（改過）' : ''}</span>
          <span class="annot-acts">${n.mine ? '<button type="button" data-act="edit">修改</button>' : ''}${n.canDelete ? '<button type="button" data-act="delete">刪除</button>' : ''}</span></div>
      </article>`;
    }

    function editorHtml(n) {
      const d = rt.draft;
      const askName = !d.id && !storage.get(NAME_OK);
      return `<form class="annot-item annot-editor" data-note="${n ? n.id : 'new'}">
        <div class="annot-quote">${escHtml(d.anchor ? d.anchor.q : n.q)}</div>
        ${askName ? `<label class="annot-name-label">你的名字（大家會看到）<input type="text" class="annot-name" maxlength="60" autocomplete="name" value="${escHtml(d.name)}"></label>` : ''}
        <textarea class="annot-text" rows="4" placeholder="寫下註解…" aria-label="註解內容">${escHtml(d.text)}</textarea>
        <p class="annot-err" role="alert" hidden></p>
        <div class="annot-meta"><span class="annot-count"></span><span class="annot-acts"><button type="button" data-act="cancel">取消</button><button type="button" class="annot-save" data-act="save">儲存</button></span></div>
      </form>`;
    }

    function renderList() {
      const list = $('internalNotesList');
      if (!list || !isOpen()) return;
      const typing = list.contains(document.activeElement) && document.activeElement.matches('.annot-text, .annot-name') ? document.activeElement : null;
      const sel = typing && [typing.className, typing.selectionStart, typing.selectionEnd];
      $('internalNotesTitle').textContent = rt.notes.length ? `註解 ${rt.notes.length} 則` : '註解';
      let html = rt.draft && !rt.draft.id ? editorHtml(null) : '';
      if (rt.error) html += '<p class="annot-empty">註解載入失敗。<button type="button" data-act="reload">再試一次</button></p>';
      else if (!rt.loaded) html += '<p class="annot-empty">載入中…</p>';
      else if (!rt.notes.length && !rt.draft) html += '<p class="annot-empty">這一篇還沒有註解。選取文字，再按「註解」就能寫。</p>';
      list.innerHTML = html + rt.notes.map(itemHtml).join('');
      updateCount();
      if (sel) {
        const t = list.querySelector(`.${sel[0]}`);
        if (t) { t.focus({ preventScroll: true }); try { t.setSelectionRange(sel[1], sel[2]); } catch (_) {} }
      }
    }

    function updateCount() {
      const el = panel() && panel().querySelector('.annot-count');
      if (!el || !rt.draft) return;
      const n = Array.from(rt.draft.text).length;
      el.textContent = n > rt.limits.body * 0.8 ? `${n}／${rt.limits.body} 字` : '';
      el.classList.toggle('over', n > rt.limits.body);
    }

    // ── 寫、改、刪 ──
    function anchorOf(range) {
      const body = $('markdownBody');
      if (!body.contains(range.commonAncestorContainer)) return null;
      const idx = text.index(body);
      const s = text.offset(idx, range.startContainer, range.startOffset);
      const e = text.offset(idx, range.endContainer, range.endOffset);
      return s == null || e == null ? null : TA.makeAnchor(idx.text, s, e, idx.lineStarts);
    }

    /** 選字小選單的「註解」。 */
    function startFromRange(range) {
      if (!active()) { if (!state.account.user) openAccountAuth('login'); return; }
      if (!range) return;
      const anchor = range.page ? range.sel && range.sel.raw : anchorOf(range);
      if (!anchor && !range.page) return;
      if (!anchor || anchor.q.length > rt.limits.quote) { showToast(`一次最多選 ${rt.limits.quote} 個字，請分段註解`, 'warning'); return; }
      if (!leaveDraft()) return;
      const kept = drafts.get(rt.file);
      drafts.delete(rt.file);
      rt.draft = { id: null, anchor, text: kept ? kept.text : '', before: '', name: (state.account.user && state.account.user.displayName) || '' };
      if (range.page) host.page.unselect();
      open();
      const ta = panel().querySelector('.annot-text');
      ta.focus({ preventScroll: true });
      panel().querySelector('.annot-editor').scrollIntoView({ block: 'nearest' });
    }

    function cancelDraft() {
      if (!leaveDraft()) return;
      rt.draft = null;
      renderList();
      paint();
      panel().focus({ preventScroll: true });
    }

    function fail(msg) {
      const el = panel().querySelector('.annot-err');
      if (el) { el.textContent = msg; el.hidden = false; }
    }

    async function save() {
      const d = rt.draft;
      if (!d || d.busy) return;
      if (!d.text.trim()) { fail('請先寫註解的內容'); return; }
      if (Array.from(d.text.trim()).length > rt.limits.body) { fail(`註解太長，最多 ${rt.limits.body} 字`); return; }
      const file = rt.file;
      d.busy = true;
      const btn = panel().querySelector('.annot-save');
      btn.disabled = true;
      const stop = (msg) => { d.busy = false; const b = panel().querySelector('.annot-save'); if (b) b.disabled = false; if (rt.draft === d) fail(msg); };
      if (!d.id && !storage.get(NAME_OK)) {
        const name = d.name.trim();
        if (!name) { stop('請填你的名字'); return; }
        if (name !== state.account.user.displayName) {
          const r = await accountApi('/api/me', { method: 'PATCH', body: { displayName: name } });
          if (!r.ok) { stop((r.data && r.data.error) || '名字沒有存起來，請再試一次'); return; }
          if (r.data.user) state.account.user = r.data.user;
        }
        storage.set(NAME_OK, '1');
      }
      const r = d.id ? await accountApi('/api/internal/notes/edit', { method: 'POST', body: { id: d.id, body: d.text } })
        : await accountApi('/api/internal/notes', { method: 'POST', body: Object.assign({ path: file, body: d.text }, d.anchor) });
      if (!r.ok) { stop((r.data && r.data.error) || '沒有存起來，請檢查網路後再試一次'); return; }
      if (rt.file !== file) return;
      rt.seq++; // 正在路上的舊清單不要蓋掉剛存的
      rt.notes = rt.notes.filter((n) => n.id !== r.data.note.id).concat(r.data.note).sort((a, b) => a.line - b.line || a.off - b.off || a.id - b.id);
      rt.draft = null;
      rt.focusId = r.data.note.id;
      paint();
      renderList();
      showToast('註解已儲存', 'success', 1500);
      load();
    }

    async function remove(n) {
      if (!root.confirm(n.mine ? '確定刪除這則註解？刪除後無法復原。' : `這是「${n.author || '已刪除的帳號'}」寫的。確定刪除？刪除後無法復原。`)) return;
      const r = await accountApi('/api/internal/notes/delete', { method: 'POST', body: { id: n.id } });
      if (!r.ok) { showToast((r.data && r.data.error) || '刪除失敗，請再試一次', 'error'); return; }
      rt.seq++;
      rt.notes = rt.notes.filter((x) => x.id !== n.id);
      paint();
      renderList();
      showToast('已刪除註解', 'success', 1500);
      load();
    }

    function onClick(e) {
      const btn = e.target.closest('[data-act]');
      if (!btn) return;
      const act = btn.dataset.act;
      if (act === 'save') { save(); return; }
      if (act === 'cancel') { cancelDraft(); return; }
      if (act === 'reload') { load(); return; }
      const item = btn.closest('[data-note]');
      const n = item && rt.notes.find((x) => x.id === Number(item.dataset.note));
      if (!n) return;
      if (act === 'delete') remove(n);
      else if (act === 'edit') {
        if (!leaveDraft()) return;
        rt.draft = { id: n.id, anchor: null, text: n.body, before: n.body, name: '' };
        renderList();
        panel().querySelector('.annot-text').focus();
      } else if (act === 'jump') {
        rt.focusId = n.id;
        renderList();
        paint();
        if (onPage()) { host.page.go(`n${n.id}`); return; }
        const hit = rt.painted.find((p) => p.id === n.id);
        if (hit) {
          const el = hit.range.startContainer.parentElement;
          if (el) el.scrollIntoView({ block: 'center' });
        } else scrollToLine(n.line);
      }
    }

    function setup() {
      document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible' && rt.file && rt.loaded) load(); });
      document.addEventListener('click', (e) => {
        if (e.target.closest && e.target.closest('#internalNotesBtn')) { if (isOpen()) close(true); else open(); }
      });
      const body = $('markdownBody');
      if (body) body.addEventListener('click', (e) => {
        if (!rt.painted.length || !active() || e.target.closest('a, button, input, textarea, .line-anchor')) return;
        const sel = root.getSelection();
        if (sel && !sel.isCollapsed && sel.toString().trim()) return;
        const hit = noteAt(e.clientX, e.clientY);
        // 和自己的劃線疊在一起：短的那一處先（一樣長就是自己的劃線，由 highlight-ui.js 處理）
        if (hit && !(host.markLenAt(e.clientX, e.clientY) <= hit.len)) open(hit.id);
      });
      root.addEventListener('beforeunload', (e) => { if (rt.draft && rt.draft.text.trim() !== (rt.draft.before || '')) e.preventDefault(); });
    }
    setup();

    return { pageNotes, noteAt, sync, startFromRange, open, close, refresh: load };
  }

  const out = { create, timeText };
  if (typeof module !== 'undefined' && module.exports) module.exports = out;
  root.MdwInternalNotes = out;
})(typeof window !== 'undefined' ? window : globalThis);
