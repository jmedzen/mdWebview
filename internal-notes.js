/* ================================================================
   mdWebview — 內部測試文章的筆記（internal-notes.js，2026-12）

   內部文章只有一種「筆記」，每則是「公開」（內測人員與管理員都看得到，新筆記預設）或「自己的」。
   寫、改、看都在同一個面板。資料仍分開放：公開的只放伺服器（lib/internal-notes.js），不存這台裝置；
   自己的就是個人劃線的筆記（highlight-ui.js，host.own）。改成另一種＝存到那邊、從這邊拿掉。
   打開文章時讀一次，之後畫面看得見時每 30 秒更新一次。

   內文用 CSS Custom Highlight 畫虛線（不改動 DOM），點虛線或頁頂「筆記」打開右側（手機下方）的清單。
   公開筆記可以回覆（一層），管理員標處理狀態；結案的（已修改、不採納）收進「已處理」，內文不再畫線。
   所有文章的筆記總表在 internal-notes-all.js。
   文章改過後用「行號＋原文＋前後文」找回原處（text-anchor.js）；找不到的仍留在清單，標「原文已改」。
   互動網頁（.page.html）的字在隔離的內嵌頁裡：選字、畫線、捲動都交給 page-marks.js，這裡給它公開筆記的清單（pageNotes）。
   拆檔規則見 ARCHITECTURE.md §0.1.1。
   ================================================================ */
(function (root) {
  'use strict';

  const POLL_MS = 30000;
  const PAINT_DELAY_MS = 200;
  const HL_NAME = 'mdw-annot';
  const HL_ON = 'mdw-annot-on';

  const STATUS = { open: '未處理', accepted: '採納', done: '已修改', declined: '不採納' };
  const closed = (n) => n.status === 'done' || n.status === 'declined';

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
    const rt = { file: null, notes: [], deleted: [], limits: { body: 2000, quote: 1000 }, loaded: false, error: false, painted: [], lost: new Set(), draft: null, focusId: null, timer: 0, paintTimer: 0, observer: null, seq: 0, returnTo: null, now: 0, fresh: new Set(), pending: null };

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
      Object.assign(rt, { file, notes: [], deleted: [], loaded: false, error: false, painted: [], lost: new Set(), draft: null, focusId: null, now: 0, fresh: new Set() });
      if (rt.pending && rt.pending.file !== path) rt.pending = null;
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
        const changed = !rt.loaded || rt.error || JSON.stringify([r.data.notes, r.data.deleted]) !== JSON.stringify([rt.notes, rt.deleted]);
        Object.assign(rt, { notes: r.data.notes, deleted: r.data.deleted || [], limits: r.data.limits, loaded: true, error: false, now: r.data.now });
        for (const n of all()) if (n.isNew) rt.fresh.add(n.id);
        if (changed) { paint(); renderList(); }
        if (rt.pending && rt.pending.file === file) { const { id } = rt.pending; rt.pending = null; open(id); jump(rt.notes.find((n) => n.id === id)); }
        markSeen();
      } else if (!rt.loaded) { rt.error = true; renderList(); }
      if (r.status === 401 || r.status === 404) return; // 已登出、移出群組或檔案不在了：不再更新
      rt.timer = setTimeout(poll, POLL_MS);
    }
    function poll() {
      if (document.visibilityState === 'visible') load();
      else rt.timer = setTimeout(poll, POLL_MS);
    }

    /** 主筆記與回覆攤平。 */
    const all = () => rt.notes.flatMap((n) => [n, ...n.replies]);
    const find = (id) => all().find((n) => n.id === id);
    /** 內文上要畫線的：還沒結案的，加上正在看的那一則。 */
    const drawn = () => rt.notes.filter((n) => !closed(n) || n.id === rt.focusId);
    const live = () => rt.notes.filter((n) => !closed(n) && !n.gone);

    /** 面板開著、畫面看得見時，記下這一篇看過了。這次打開期間「新」的標記留著，關掉才收。 */
    async function markSeen() {
      if (!active() || !isOpen() || document.visibilityState !== 'visible' || !all().some((n) => n.isNew)) return;
      const file = rt.file;
      const r = await accountApi('/api/internal/notes/seen', { method: 'POST', body: { path: file, at: rt.now } });
      if (!r.ok) return;
      host.counts(r.data);
      if (rt.file === file) { all().forEach((n) => { delete n.isNew; }); updateButton(); }
    }

    /** 從總表打開某一則：文章還沒開好就等讀到筆記再打開。 */
    function openIn(file, id) {
      if (rt.file === file && rt.loaded && active()) { open(id); jump(rt.notes.find((n) => n.id === id)); return; }
      rt.pending = { file, id };
      host.openFile(file);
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
      for (const n of drawn()) {
        if (!inView(n)) continue;
        const at = TA.locate(idx.text, n, ls);
        const range = at && text.range(idx, at.s, at.e);
        if (range) painted.push({ id: n.id, range, len: n.q.length });
        else if (!idx.conv) lost.add(n.id);
      }
      const lostChanged = lost.size !== rt.lost.size || [...lost].some((x) => !rt.lost.has(x));
      Object.assign(rt, { painted, lost });
      setMarks(HL_NAME, painted.map((p) => p.range));
      const on = rt.draft && rt.draft.anchor ? TA.locate(idx.text, rt.draft.anchor, ls) : null;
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
      /** 要畫的位置；筆記的內容與作者不送進頁面。 */
      marks: () => drawn().map((n) => wire(`n${n.id}`, n, n.id === rt.focusId && !(rt.draft && rt.draft.anchor)))
        .concat(rt.draft && rt.draft.anchor ? [wire(DRAFT, rt.draft.anchor, true)] : []),
      quote: () => rt.limits.quote,
      /** 頁面上找得到的那幾則。 */
      seen(ids) {
        const have = new Set(ids);
        const lost = new Set(drawn().filter((n) => !have.has(`n${n.id}`)).map((n) => n.id));
        const changed = lost.size !== rt.lost.size || [...lost].some((x) => !rt.lost.has(x));
        rt.lost = lost;
        if (changed) renderList();
      },
      open(id) {
        const n = rt.notes.find((x) => `n${x.id}` === id);
        if (n) open(n.id);
      }
    };

    const ownNotes = () => (active() ? host.own.list(rt.file) : []);
    /** 和這處劃線重疊的公開筆記。 */
    function over(h) {
      if (!active()) return [];
      const end = (x) => (x.off || 0) + x.q.length;
      return live().filter((n) => (n.line === h.line && n.off < end(h) && (h.off || 0) < end(n)) || n.q.includes(h.q) || h.q.includes(n.q));
    }

    // ── 頁頂按鈕 ──
    function updateButton() {
      const b = $('internalNotesBtn');
      if (!b) return;
      b.hidden = !active();
      const n = live().length + ownNotes().length;
      const fresh = all().filter((x) => x.isNew).length;
      b.querySelector('.copy-link-label').textContent = (n ? `筆記 ${n}` : '筆記') + (fresh ? `・${fresh} 新` : '');
      b.setAttribute('aria-label', (n ? `本篇筆記，${n} 則` : '本篇筆記') + (fresh ? `，${fresh} 則新的` : ''));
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
      el.innerHTML = `<div class="annot-head"><h2 id="internalNotesTitle">筆記</h2><button type="button" class="annot-close" aria-label="關閉筆記">✕</button></div>
        <p class="annot-who">「公開」的內測人員與管理員都看得到，「自己的」只有你看得到。</p>
        <div class="annot-list" id="internalNotesList"></div>`;
      document.body.appendChild(el);
      el.querySelector('.annot-close').addEventListener('click', () => close(true));
      el.addEventListener('keydown', (e) => {
        if (e.key === 'Escape' && !e.isComposing) { e.preventDefault(); e.stopPropagation(); if (rt.draft) cancelDraft(); else close(true); }
        if (e.key === 'Enter' && (e.metaKey || e.ctrlKey) && e.target.matches('.annot-text')) { e.preventDefault(); save(); }
      });
      el.addEventListener('input', (e) => {
        if (!rt.draft) return;
        if (e.target.matches('.annot-text')) { rt.draft.text = e.target.value; updateCount(); const err = el.querySelector('.annot-err'); if (err) err.hidden = true; }
        if (e.target.matches('.annot-name')) rt.draft.name = e.target.value;
        if (e.target.matches('[name="annot-pub"]')) { rt.draft.pub = e.target.value === '1'; showWho(); }
      });
      el.addEventListener('click', onClick);
      el.addEventListener('change', (e) => { if (e.target.matches('.annot-status-pick')) pickStatus(e.target); });
      el.addEventListener('toggle', (e) => { if (e.target.matches('.annot-deleted')) rt.showDeleted = e.target.open; if (e.target.matches('.annot-closed')) rt.showClosed = e.target.open; }, true);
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
      if (el.hidden) { rt.returnTo = document.activeElement; rt.sideWas = host.hideSide(); }
      el.hidden = false;
      document.body.classList.add('annot-open');
      rt.focusId = id || null;
      renderList();
      paint();
      const item = id && el.querySelector(`[data-note="${id}"], [data-own="${id}"]`);
      if (item) item.scrollIntoView({ block: 'nearest' });
      if (!rt.draft) el.focus({ preventScroll: true });
      markSeen();
    }

    function close(focusBack) {
      const el = panel();
      if (!el || el.hidden) return;
      if (focusBack && !leaveDraft()) return;
      el.hidden = true;
      if (rt.sideWas) { rt.sideWas = false; host.showSide(); }
      document.body.classList.remove('annot-open');
      rt.draft = null;
      rt.focusId = null;
      rt.fresh = new Set(all().filter((n) => n.isNew).map((n) => n.id));
      paint();
      if (focusBack && rt.returnTo && rt.returnTo.isConnected) rt.returnTo.focus({ preventScroll: true });
    }

    /** 換頁時還有沒存的字：留在這個分頁裡，回到同一篇再接著寫。 */
    const drafts = new Map();
    function keepDraft() { if (!rt.draft.id && !rt.draft.own && !rt.draft.reply) drafts.set(rt.file, rt.draft); }
    /** 有還沒存的字時先問；可以離開回 true。 */
    function leaveDraft() {
      const d = rt.draft;
      return !d || d.text.trim() === (d.before || '') || root.confirm('筆記還沒儲存，確定不要了嗎？');
    }

    const isAdmin = () => !!state.account.user && state.account.user.role === 'admin';
    const freshHtml = (n) => (rt.fresh.has(n.id) ? '<span class="annot-new">新</span> ' : '');
    const actsHtml = (n) => `${n.mine ? '<button type="button" data-act="edit">修改</button>' : ''}${n.canDelete ? '<button type="button" data-act="delete">刪除</button>' : ''}`;

    /** 處理狀態：管理員用選單改；別人只看到結果，寫的人可以把結案的重新提出。 */
    function statusHtml(n) {
      const when = n.statusAt && n.status !== 'open' ? `<small>${n.statusBy ? `${escHtml(n.statusBy)} · ` : ''}${timeText(n.statusAt)}</small>` : '';
      if (isAdmin()) return `<div class="annot-status-row"><label>處理 <select class="annot-status-pick">${Object.keys(STATUS).map((k) => `<option value="${k}"${k === n.status ? ' selected' : ''}>${STATUS[k]}</option>`).join('')}</select></label>${when}</div>`;
      if (n.status === 'open') return '';
      return `<div class="annot-status-row"><span class="annot-status s-${n.status}">${STATUS[n.status]}</span>${when}${n.mine && closed(n) ? '<span class="annot-acts"><button type="button" data-act="reopen">重新提出</button></span>' : ''}</div>`;
    }

    function itemHtml(n) {
      if (rt.draft && rt.draft.id === n.id) return editorHtml(n);
      if (n.gone) return `<article class="annot-item gone" data-note="${n.id}"><button type="button" class="annot-quote" data-act="jump" title="跳到原文">${escHtml(n.q)}</button><p class="annot-lost">這則筆記已經刪除，回覆留著。</p>${repliesHtml(n)}</article>`;
      return `<article class="annot-item${n.id === rt.focusId ? ' on' : ''}" data-note="${n.id}">
        <button type="button" class="annot-quote" data-act="jump" title="跳到原文">${escHtml(n.q)}</button>
        ${rt.lost.has(n.id) ? `<p class="annot-lost">${onPage() ? '原文目前沒有顯示在頁面上' : '原文已改，找不到原處'}</p>` : ''}
        <div class="annot-body">${escHtml(n.body)}</div>
        <div class="annot-meta"><span>${freshHtml(n)}<span class="annot-tag pub">公開</span> ${whoHtml(n)} · ${timeText(n.updatedAt)}${editedHtml(n)}</span>
          <span class="annot-acts">${replying(n) ? '' : '<button type="button" data-act="reply">回覆</button>'}${actsHtml(n)}</span></div>
        ${statusHtml(n)}${repliesHtml(n)}
      </article>`;
    }

    const replying = (n) => rt.draft && !rt.draft.id && rt.draft.reply === n.id;
    function repliesHtml(n) {
      const items = n.replies.map((x) => (rt.draft && rt.draft.id === x.id ? replyFormHtml() : `<div class="annot-reply" data-note="${x.id}">
          <div class="annot-body">${escHtml(x.body)}</div>
          <div class="annot-meta"><span>${freshHtml(x)}${whoHtml(x)} · ${timeText(x.updatedAt)}${editedHtml(x)}</span><span class="annot-acts">${actsHtml(x)}</span></div></div>`)).join('');
      const form = replying(n) ? replyFormHtml() : '';
      return items || form ? `<div class="annot-replies">${items}${form}</div>` : '';
    }

    /** 回覆、改回覆、寫不採納的原因共用。 */
    function replyFormHtml() {
      const d = rt.draft;
      return `<form class="annot-reply annot-reply-form">${nameHtml(d)}${otherHtml(d)}
        ${d.decline ? '<p class="annot-who-hint">原因會存成一則回覆，大家都看得到。</p>' : ''}
        <textarea class="annot-text" rows="3" placeholder="${d.decline ? '寫不採納的原因…' : '寫下回覆…'}" aria-label="${d.decline ? '不採納的原因' : '回覆內容'}">${escHtml(d.text)}</textarea>
        <p class="annot-err" role="alert" hidden></p>
        <div class="annot-meta"><span class="annot-count"></span><span class="annot-acts"><button type="button" data-act="cancel">取消</button><button type="button" class="annot-save" data-act="save">${d.decline ? '不採納' : d.id ? '儲存' : '回覆'}</button></span></div></form>`;
    }

    /** 第一次公開寫字：確認名字，並說清楚誰看得到。 */
    const nameHtml = (d) => (!d.id && !storage.get(NAME_OK) ? `<label class="annot-name-label">你的名字（大家會看到）<input type="text" class="annot-name" maxlength="60" autocomplete="name" value="${escHtml(d.name)}"></label><p class="annot-pact">公開的筆記，內測人員與管理員都看得到。你離開內測後，寫過的仍會留著。內部文稿請勿外傳。</p>` : '');
    const otherHtml = (d) => (d.other ? `<div class="annot-other" role="alert"><p>這則在別的地方改過了，現在的內容是：</p><div class="annot-body">${escHtml(d.other)}</div><button type="button" data-act="use-other">用這一份</button><p>要用下面你寫的，再按一次儲存。</p></div>` : '');

    /** 作者名字；「管理員」由伺服器標示，名字本身不能用這幾個字。 */
    const whoHtml = (n) => `<b>${escHtml(n.author || '已刪除的帳號')}</b>${n.admin ? ' <span class="annot-role">管理員</span>' : ''}`;
    const canHistory = (n) => n.edited && (n.mine || isAdmin());
    const editedHtml = (n) => (!n.edited ? '' : canHistory(n) ? ' <button type="button" class="annot-old-btn" data-act="history">改過</button>' : '（改過）');

    /** 最近刪除：自己刪的可以復原；管理員刪的，寫的人看得到是誰刪的。 */
    function deletedHtml() {
      if (!rt.deleted.length) return '';
      return `<details class="annot-deleted"${rt.showDeleted ? ' open' : ''}><summary>最近刪除 ${rt.deleted.length} 則</summary><p class="annot-empty">保留 30 天，之後自動清掉。</p>${rt.deleted.map((n) => `<article class="annot-item" data-gone="${n.id}">
        <div class="annot-quote">${escHtml(n.q)}</div><div class="annot-body">${n.parent ? '<small>回覆：</small>' : ''}${escHtml(n.body)}</div>
        <div class="annot-meta"><span>${whoHtml(n)} · ${timeText(n.deletedAt)}${n.byAdmin ? '由管理員刪除' : '刪除'}</span><span class="annot-acts">${n.canRestore ? '<button type="button" data-act="restore">復原</button>' : ''}</span></div>
      </article>`).join('')}</details>`;
    }

    /** 自己的筆記（個人劃線上的筆記）。 */
    function ownHtml(h) {
      if (rt.draft && rt.draft.own === h.id) return editorHtml();
      return `<article class="annot-item own${h.id === rt.focusId ? ' on' : ''}" data-own="${escHtml(h.id)}" data-color="${escHtml(h.c)}">
        <button type="button" class="annot-quote" data-act="jump" title="跳到原文">${escHtml(h.q)}</button>
        <div class="annot-body" data-no-t2s>${escHtml(h.n)}</div>
        <div class="annot-meta"><span><span class="annot-tag">自己的</span>${h.nAt ? ` ${timeText(h.nAt)}` : ''}</span>
          <span class="annot-acts"><button type="button" data-act="edit">修改</button><button type="button" data-act="delete">刪除</button></span></div>
      </article>`;
    }

    function editorHtml(n) {
      const d = rt.draft;
      const who = (v, name) => `<label><input type="radio" name="annot-pub" value="${v}"${d.pub === !!v ? ' checked' : ''}><span>${name}</span></label>`;
      return `<form class="annot-item annot-editor" data-note="${n ? n.id : 'new'}">
        <div class="annot-quote">${escHtml(d.anchor ? d.anchor.q : n.q)}</div>
        <div class="annot-who-pick" role="radiogroup" aria-label="誰看得到這則筆記">${who(1, '公開')}${who(0, '自己的')}</div>
        <p class="annot-who-hint" role="status"></p>
        ${nameHtml(d)}${otherHtml(d)}
        <textarea class="annot-text" rows="4" placeholder="寫下筆記…" aria-label="筆記內容">${escHtml(d.text)}</textarea>
        <p class="annot-err" role="alert" hidden></p>
        <div class="annot-meta"><span class="annot-count"></span><span class="annot-acts"><button type="button" data-act="cancel">取消</button><button type="button" class="annot-save" data-act="save">儲存</button></span></div>
      </form>`;
    }

    /** 結案的收在一起；正在看的那一則在裡面時打開。 */
    function closedHtml(list) {
      if (!list.length) return '';
      const on = rt.showClosed || list.some((n) => n.id === rt.focusId || (rt.draft && [rt.draft.id, rt.draft.reply].includes(n.id)) || rt.fresh.has(n.id) || n.replies.some((x) => rt.fresh.has(x.id)));
      return `<details class="annot-closed"${on ? ' open' : ''}><summary>已處理 ${list.length} 則</summary>${list.map(itemHtml).join('')}</details>`;
    }

    function renderList() {
      const list = $('internalNotesList');
      if (!list || !isOpen()) return;
      const own = ownNotes();
      rt.ownSig = sigOf(own);
      const total = live().length + own.length;
      const done = rt.notes.filter(closed);
      const typing = list.contains(document.activeElement) && document.activeElement.matches('.annot-text, .annot-name') ? document.activeElement : null;
      const sel = typing && [typing.className, typing.selectionStart, typing.selectionEnd];
      $('internalNotesTitle').textContent = total ? `筆記 ${total} 則` : '筆記';
      let html = rt.draft && !rt.draft.id && !rt.draft.reply && !own.some((h) => h.id === rt.draft.own) ? editorHtml(null) : '';
      if (rt.error) html += '<p class="annot-empty">公開的筆記載入失敗。<button type="button" data-act="reload">再試一次</button></p>';
      else if (!rt.loaded) html += '<p class="annot-empty">載入中…</p>';
      else if (!total && !rt.draft && !rt.notes.length) html += '<p class="annot-empty">這一篇還沒有筆記。選取文字，再按「筆記」就能寫。</p>';
      list.innerHTML = html + rt.notes.filter((n) => !closed(n)).map((n) => [n, itemHtml]).concat(own.map((h) => [h, ownHtml])).sort(([a], [b]) => a.line - b.line || (a.off || 0) - (b.off || 0)).map(([x, f]) => f(x)).join('') + closedHtml(done) + deletedHtml();
      showWho();
      if (sel) {
        const t = list.querySelector(`.${sel[0]}`);
        if (t) { t.focus({ preventScroll: true }); try { t.setSelectionRange(sel[1], sel[2]); } catch (_) {} }
      }
    }

    const maxBody = (d) => (d.pub ? rt.limits.body : host.own.max);
    function updateCount() {
      const el = panel() && panel().querySelector('.annot-count');
      if (!el || !rt.draft) return;
      const n = Array.from(rt.draft.text).length;
      const max = maxBody(rt.draft);
      el.textContent = n > max * 0.8 ? `${n}／${max} 字` : '';
      el.classList.toggle('over', n > max);
    }

    /** 編輯框依「公開／自己的」換說明、按鈕與要不要填名字。 */
    function showWho() {
      const form = panel() && panel().querySelector('.annot-editor');
      const d = rt.draft;
      if (!form || !d) { updateCount(); return; }
      form.classList.toggle('own', !d.pub);
      form.querySelector('.annot-who-hint').textContent = d.pub ? '內測人員與管理員都看得到' : '只有你看得到';
      form.querySelector('.annot-save').textContent = d.pub ? '公開' : '儲存';
      const name = form.querySelector('.annot-name-label');
      if (name) name.hidden = form.querySelector('.annot-pact').hidden = !d.pub;
      updateCount();
    }
    const sigOf = (list) => list.map((h) => `${h.id}:${h.c}:${h.nAt || 0}`).join();

    // ── 寫、改、刪 ──
    function anchorOf(range) {
      const body = $('markdownBody');
      if (!body.contains(range.commonAncestorContainer)) return null;
      const idx = text.index(body);
      const s = text.offset(idx, range.startContainer, range.startOffset);
      const e = text.offset(idx, range.endContainer, range.endOffset);
      return s == null || e == null ? null : TA.makeAnchor(idx.text, s, e, idx.lineStarts);
    }

    /**
     * 打開個人劃線的筆記（劃線後、點 ✎、「編輯筆記」，由 highlight-ui.js 的 openNoteEditor 轉來）。
     * 已經寫過的是自己的，照舊；還沒寫的是新筆記，預設公開。不是目前這一篇回 false。
     */
    function openOwn(h) {
      if (!active() || h.filePath !== rt.file) return false;
      if (!leaveDraft()) return true;
      const old = (h.n || '').trim();
      rt.draft = { id: null, own: h.id, anchor: { line: h.line, off: h.off || 0, q: h.q, pre: h.pre || '', suf: h.suf || '' }, text: old, before: old, pub: !old, name: myName() };
      startWriting(h.id);
      return true;
    }
    const myName = () => (state.account.user && state.account.user.displayName) || '';
    function startWriting(focusId) {
      open(focusId);
      panel().querySelector('.annot-text').focus({ preventScroll: true });
      panel().querySelector('.annot-editor').scrollIntoView({ block: 'nearest' });
    }

    /** 選字小選單的「筆記」。 */
    function startFromRange(range) {
      if (!active()) { if (!state.account.user) openAccountAuth('login'); return; }
      if (!range) return;
      const anchor = range.page ? range.sel && range.sel.raw : anchorOf(range);
      if (!anchor && !range.page) return;
      if (!anchor || anchor.q.length > rt.limits.quote) { showToast(`一次最多選 ${rt.limits.quote} 個字，請分段寫`, 'warning'); return; }
      if (!leaveDraft()) return;
      const kept = drafts.get(rt.file);
      drafts.delete(rt.file);
      // at：改成「自己的」時要存成劃線的位置（和舊劃線重疊會合併），先算好，免得之後選取的範圍變了
      const at = anchor.q.length <= host.own.maxQuote ? host.own.anchor(range) : null;
      rt.draft = { id: null, own: null, anchor, at, text: kept ? kept.text : '', before: '', pub: kept ? kept.pub : true, name: myName() };
      if (range.page) host.page.unselect();
      startWriting();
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
      if (!d.text.trim()) { fail(d.decline ? '請寫不採納的原因' : d.reply ? '請先寫回覆的內容' : '請先寫筆記的內容'); return; }
      if (Array.from(d.text.trim()).length > maxBody(d)) { fail(`${d.reply ? '回覆' : d.pub ? '公開筆記' : '自己的筆記'}最多 ${maxBody(d)} 字`); return; }
      if (!d.pub) { saveOwn(d); return; }
      if (d.own && d.before && !root.confirm('要把這則自己的筆記公開嗎？內測人員與管理員都會看到。')) return;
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
      const r = d.id ? await accountApi('/api/internal/notes/edit', { method: 'POST', body: { id: d.id, body: d.text, rev: d.rev } })
        : d.decline ? await accountApi('/api/internal/notes/status', { method: 'POST', body: { id: d.reply, status: 'declined', from: d.from, reason: d.text } })
        : d.reply ? await accountApi('/api/internal/notes/reply', { method: 'POST', body: { id: d.reply, body: d.text } })
        : await accountApi('/api/internal/notes', { method: 'POST', body: Object.assign({ path: file, body: d.text }, d.anchor) });
      if (r.data && r.data.code === 'CONFLICT') { stop(''); showConflict(d, r.data.note); return; }
      if (r.data && /^NAME_|^INVALID_NAME$/.test(r.data.code || '')) { // 名字要換：把名字欄叫出來
        storage.remove(NAME_OK);
        d.busy = false;
        if (rt.draft === d) { renderList(); fail(r.data.error); panel().querySelector('.annot-name').focus(); }
        return;
      }
      if (!r.ok) { stop((r.data && r.data.error) || '沒有存起來，請檢查網路後再試一次'); return; }
      if (d.own) host.own.save(d.own, ''); // 原本是自己的：已經公開，自己的那份拿掉（劃線留著）
      if (rt.file !== file) return;
      rt.seq++; // 正在路上的舊清單不要蓋掉剛存的
      if (d.reply) { // 回覆、不採納：重讀這一篇
        rt.draft = null;
        rt.focusId = d.reply;
        await load();
        renderList();
        paint();
        showToast(d.id ? '已儲存' : d.decline ? '已標成不採納' : '已回覆', 'success', 1500);
        return;
      }
      const was = rt.notes.find((n) => n.id === r.data.note.id);
      const now = Object.assign({}, was, r.data.note); // 修改的回應不含回覆
      delete now.isNew;
      rt.notes = rt.notes.filter((n) => n.id !== now.id).concat(now).sort((a, b) => a.line - b.line || a.off - b.off || a.id - b.id);
      rt.draft = null;
      rt.focusId = r.data.note.id;
      paint();
      renderList();
      showToast(d.id ? '已儲存' : '筆記已公開', 'success', 1500);
      load();
    }

    /** 別的裝置先改過：把那一版列出來，由寫的人決定用哪一份。 */
    function showConflict(d, note) {
      if (rt.draft !== d) return;
      d.rev = note.rev;
      d.before = note.body;
      d.other = note.body;
      Object.assign(find(note.id) || {}, note);
      renderList();
    }

    /** 存成自己的。原本公開的那一則先從伺服器刪掉，成功才存到自己這邊。 */
    async function saveOwn(d) {
      const text = d.text.trim();
      const note = d.id && rt.notes.find((n) => n.id === d.id);
      if (!d.own && !note && !d.at) { fail(`自己的筆記一次最多選 ${host.own.maxQuote} 個字`); return; }
      const at = note ? { a: { line: note.line, off: note.off, q: note.q, pre: note.pre, suf: note.suf }, merged: [] } : d.at;
      if (note && note.q.length > host.own.maxQuote) { fail(`原文超過 ${host.own.maxQuote} 個字，不能改成自己的`); return; }
      const problem = host.own.check(d.own, at, text);
      if (problem) { fail(problem); return; }
      if (note) {
        d.busy = true;
        const file = rt.file;
        const r = await accountApi('/api/internal/notes/delete', { method: 'POST', body: { id: note.id, withdraw: true, rev: d.rev } });
        d.busy = false;
        if (r.data && r.data.code === 'CONFLICT') { showConflict(d, r.data.note); return; }
        if (!r.ok) { fail((r.data && r.data.error) || '沒有存起來，請檢查網路後再試一次'); return; }
        rt.focusId = host.own.create(file, at, text);
        if (rt.file !== file) return;
        rt.seq++;
        rt.notes = rt.notes.filter((n) => n.id !== note.id);
        load();
      } else if (d.own) { host.own.save(d.own, text); rt.focusId = d.own; }
      else rt.focusId = host.own.create(rt.file, at, text);
      if (rt.draft === d) rt.draft = null;
      paint();
      renderList();
      showToast(note ? '已改成自己的筆記。之前可能有人看過' : '已儲存，只有你看得到', 'success', note ? 3000 : 1500);
    }

    async function remove(n) {
      if (!n.mine && !root.confirm(`這是「${n.author || '已刪除的帳號'}」寫的。確定刪除？對方會看到是管理員刪除的，30 天內可以復原。`)) return;
      const r = await accountApi('/api/internal/notes/delete', { method: 'POST', body: { id: n.id } });
      if (!r.ok) { showToast((r.data && r.data.error) || '刪除失敗，請再試一次', 'error'); return; }
      rt.seq++;
      if (n.parent) for (const x of rt.notes) x.replies = x.replies.filter((y) => y.id !== n.id);
      else rt.notes = rt.notes.filter((x) => x.id !== n.id);
      paint();
      renderList();
      showToast(n.parent ? '已刪除回覆' : '已刪除筆記', 'success', 6000, { action: { label: '復原', onClick: () => restore(n.id) } });
      load();
    }

    async function restore(id) {
      const file = rt.file;
      const r = await accountApi('/api/internal/notes/restore', { method: 'POST', body: { id } });
      if (!r.ok) { showToast((r.data && r.data.error) || '復原失敗，請再試一次', 'error'); return; }
      showToast('已復原筆記', 'success', 1500);
      if (rt.file === file) load();
    }

    /** 管理員換處理狀態；不採納先寫原因，按下去才算。 */
    async function pickStatus(el) {
      const n = find(Number(el.closest('[data-note]').dataset.note));
      if (!n) return;
      if (el.value === 'declined') {
        el.value = n.status;
        if (leaveDraft()) writeReply({ id: null, reply: n.id, decline: true, from: n.status, text: '', before: '' });
        return;
      }
      await setStatus(n, el.value);
    }
    async function setStatus(n, status) {
      const r = await accountApi('/api/internal/notes/status', { method: 'POST', body: { id: n.id, status, from: n.status } });
      if (r.ok) showToast(status === 'open' && !isAdmin() ? '已重新提出' : `已標成「${STATUS[status]}」`, 'success', 1500);
      else showToast((r.data && r.data.error) || '沒有存起來，請再試一次', 'error');
      if (r.ok) rt.focusId = closed({ status }) ? null : n.id;
      await load();
      renderList();
      paint();
    }

    function writeReply(d) {
      rt.draft = Object.assign({ own: null, anchor: null, pub: true, name: myName() }, d);
      renderList();
      const t = panel().querySelector('.annot-reply-form .annot-text');
      if (!t) return;
      t.focus({ preventScroll: true });
      t.closest('form').scrollIntoView({ block: 'nearest' });
    }

    /** 改過的舊內容，列在那一則下面；再按一次收起。 */
    async function toggleHistory(n, item) {
      const old = item.querySelector('.annot-old');
      if (old) { old.remove(); return; }
      const r = await accountApi(`/api/internal/notes/history?id=${n.id}`);
      if (!r.ok) { showToast((r.data && r.data.error) || '載入失敗，請再試一次', 'error'); return; }
      if (!item.isConnected || item.querySelector('.annot-old')) return;
      const el = document.createElement('div');
      el.className = 'annot-old';
      el.innerHTML = r.data.versions.map((v) => `<p><small>${timeText(v.at)} 的內容</small>${escHtml(v.body)}</p>`).join('');
      item.appendChild(el);
    }

    function onClick(e) {
      const btn = e.target.closest('[data-act]');
      if (!btn) return;
      const act = btn.dataset.act;
      if (act === 'save') { save(); return; }
      if (act === 'cancel') { cancelDraft(); return; }
      if (act === 'reload') { load(); return; }
      if (act === 'restore') { restore(Number(btn.closest('[data-gone]').dataset.gone)); return; }
      if (act === 'use-other') { rt.draft = null; renderList(); paint(); return; }
      const mine = btn.closest('[data-own]');
      if (mine) {
        const h = ownNotes().find((x) => x.id === mine.dataset.own);
        if (!h) return;
        if (act === 'edit') openOwn(h);
        else if (act === 'delete') { if (root.confirm('確定刪除這則筆記？劃線會留著。')) host.own.save(h.id, ''); }
        else if (act === 'jump') { rt.focusId = h.id; renderList(); paint(); host.own.go(h.id); }
        return;
      }
      const item = btn.closest('[data-note]');
      const n = item && find(Number(item.dataset.note));
      if (!n) return;
      if (act === 'delete') remove(n);
      else if (act === 'history') toggleHistory(n, item);
      else if (act === 'reply') { if (leaveDraft()) writeReply({ id: null, reply: n.id, text: '', before: '' }); }
      else if (act === 'reopen') setStatus(n, 'open');
      else if (act === 'edit') {
        if (!leaveDraft()) return;
        if (n.parent) { writeReply({ id: n.id, rev: n.rev, reply: n.parent, text: n.body, before: n.body }); return; }
        rt.draft = { id: n.id, rev: n.rev, own: null, anchor: null, text: n.body, before: n.body, pub: true, name: myName() };
        renderList();
        panel().querySelector('.annot-text').focus();
      } else if (act === 'jump') jump(n);
    }

    /** 捲到原文。 */
    function jump(n) {
      if (!n) return;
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

    function setup() {
      document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible' && rt.file && rt.loaded) load(); });
      document.addEventListener('click', (e) => {
        if (e.target.closest && e.target.closest('#internalNotesBtn')) { if (isOpen()) close(true); else open(); }
        if (e.target.closest && e.target.closest('[data-np-public]')) open();
      });
      document.addEventListener('mdw:notes-changed', () => {
        if (!active()) return;
        updateButton();
        if (isOpen() && sigOf(ownNotes()) !== rt.ownSig) renderList();
      });
      // 手機：劃完線不想寫，點面板外面就收起來（和一般文章的筆記框一樣）；寫了字就不收
      document.addEventListener('pointerdown', (e) => {
        const el = panel();
        if (!isOpen() || !rt.draft || rt.draft.id || rt.draft.text.trim() !== rt.draft.before || el.contains(e.target)) return;
        if (root.matchMedia('(max-width: 768px)').matches && !e.target.closest('#internalNotesBtn, #selectionSharePopup')) close();
      }, true);
      // App 切到背景：自己的筆記先存；公開的要按了才送出
      document.addEventListener('visibilitychange', () => {
        const d = rt.draft;
        if (document.visibilityState !== 'hidden' || !d || d.pub || !d.own || !d.text.trim() || d.text.trim() === d.before) return;
        if (!host.own.check(d.own, null, d.text.trim())) { host.own.save(d.own, d.text.trim()); d.before = d.text.trim(); }
      });
      const body = $('markdownBody');
      if (body) body.addEventListener('click', (e) => {
        if (!rt.painted.length || !active() || e.target.closest('a, button, input, textarea, .line-anchor')) return;
        const sel = root.getSelection();
        if (sel && !sel.isCollapsed && sel.toString().trim()) return;
        const hit = noteAt(e.clientX, e.clientY);
        // 和自己的劃線疊在一起：由 highlight-ui.js 開小選單，裡面也列出公開筆記（over）
        if (hit && !host.hasMarkAt(e.clientX, e.clientY)) open(hit.id);
      });
      root.addEventListener('beforeunload', (e) => { if (rt.draft && rt.draft.text.trim() !== (rt.draft.before || '')) e.preventDefault(); });
    }
    setup();

    return { pageNotes, noteAt, over, openIn, openOwn, count: () => (active() ? live().length : 0), sync, startFromRange, open, close, refresh: load };
  }

  const out = { create, timeText, STATUS, closed };
  if (typeof module !== 'undefined' && module.exports) module.exports = out;
  root.MdwInternalNotes = out;
})(typeof window !== 'undefined' ? window : globalThis);
