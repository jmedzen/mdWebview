/* ================================================================
   mdWebview — 互動網頁的劃線與筆記（page-marks.js）

   .page.html 放在隔離的內嵌頁裡，閱讀器碰不到裡面的文字，所以分兩半：
   - 頁面裡（lib/html-page-marks.js）：選了哪些字、把劃線畫出來、點到哪一處、捲過去。
   - 這裡：劃線資料照舊存在 state.highlights（隨帳號同步），用原本的選字小選單、筆記框、本篇筆記側欄。
   頁面傳來的訊息一律當成不可信的資料：逐項檢查，而且只能「報告」選字與位置；
   新增、改色、刪除、寫筆記都要讀者按閱讀器自己的按鈕。筆記內容不送進頁面。
   內部測試文章（internal:）的頁面另外多畫公開筆記，資料由 internal-notes.js 給（host.shared()）；和個人劃線互不合併。
   說明見 ARCHITECTURE.md §29.5。需要的 app.js 工具由 app.js 以 create(host) 傳進來。
   ================================================================ */
(function (root) {
  'use strict';

  const MAX_TEXT = 200000;      // 選取的文字（複製用）
  const MAX_WHERE = 80;
  const MAX_COORD = 1e7;

  const str = (v, max) => (typeof v === 'string' ? v.slice(0, max) : '');

  /** [第一行, 最後一行, 整段]，各是 [左, 上, 右, 下]；不合格回 null。 */
  function cleanRects(v) {
    if (!Array.isArray(v) || v.length !== 3) return null;
    const ok = v.every(r => Array.isArray(r) && r.length === 4 && r.every(n => typeof n === 'number' && Math.abs(n) <= MAX_COORD) && r[2] >= r[0] && r[3] >= r[1]);
    return ok ? v.map(r => r.slice()) : null;
  }

  /** 頁面算好的定位資料；格式不對回 null。q 的長度與欄位規則同 HL.normalizeWire。 */
  function cleanAnchor(a, limits) {
    if (!a || typeof a !== 'object' || typeof a.q !== 'string') return null;
    if (!a.q.trim() || a.q.length > limits.maxQuote) return null;
    const int = (n, min) => (Number.isInteger(n) && n >= min && n < 1e9 ? n : min);
    return { line: int(a.line, 1), off: int(a.off, 0), q: a.q, pre: str(a.pre, limits.context * 2), suf: str(a.suf, limits.context * 2) };
  }

  /** 選字的訊息；沒有選字回 null。anchor 為 null：超過一次能劃的字數（仍可複製、查辭典）。rawMax：公開筆記一次能選的字數。 */
  function cleanSelection(m, limits, rawMax) {
    const text = str(m && m.text, MAX_TEXT).trim();
    const rects = cleanRects(m && m.rects);
    if (!text || !rects) return null;
    const anchor = cleanAnchor(m.anchor, limits);
    const over = Array.isArray(m.over) ? m.over.filter(x => typeof x === 'string').slice(0, 200) : [];
    const raw = rawMax ? cleanAnchor(m.raw, { maxQuote: rawMax, context: limits.context }) : null;
    return { text, rects, anchor, raw, over, where: str(m.where, MAX_WHERE), touch: m.touch === true };
  }

  /**
   * 新劃線要併掉哪些舊的：頁面說重疊、是這一頁的，而且舊的那段字真的整段在新的裡面。
   * 最後一條是防頁面亂報：不然讀者劃一次線，別處的劃線就不見了。
   */
  function mergeable(anchor, over, list) {
    return list.filter(h => over.includes(h.id) && anchor.q.includes(h.q)).map(h => h.id);
  }

  function create(host) {
    const { HL, state, hlRt, canWriteNotes, hasNote, highlightsOf, isHtmlPage, notesChanged, openNoteEditor, pageKey, sectionLabel, showEditPopup, showPageSelection, showToast, syncNotesHere, shared } = host;

    const rt = { frame: null, path: '', ready: false, sent: '', where: {}, away: {}, sig: '', wantGo: null, wantFind: null };
    const AWAY_TEXT = '這處劃線目前沒有顯示在頁面上，可能要先在頁面裡打開那一段';

    const post = (msg) => { if (rt.frame && rt.frame.contentWindow) rt.frame.contentWindow.postMessage(Object.assign({ mdview: 1 }, msg), '*'); };

    /** 換了一頁（frame 為 null＝關掉）。 */
    function attach(frame, path) {
      if (frame && rt.wantGo && rt.wantGo.path !== path) rt.wantGo = null; // 要跳的那一頁沒開成，改開了別頁
      if (frame && rt.wantFind && rt.wantFind.path !== path) rt.wantFind = null;
      Object.assign(rt, { frame, path: frame ? path : '', ready: false, sent: '', where: {}, away: {}, sig: '' });
      if (sectionLabel()) sectionLabel().setPage(frame ? rt.where : null);
    }

    /**
     * 頁面裡的一段字，做成像 Range 的東西：小選單、筆記框、側欄只用到位置，不必知道它在內嵌頁裡。
     * 座標加上內嵌頁現在的位置，頁面搬動（側欄開合）後仍然對得上。
     */
    function rangeLike(rects, sel) {
      const frame = rt.frame;
      const move = (r) => {
        const f = frame.getBoundingClientRect();
        return new root.DOMRect(r[0] + f.left, r[1] + f.top, r[2] - r[0], r[3] - r[1]);
      };
      const self = {
        page: true, collapsed: false, sel: sel || null,
        getClientRects: () => (rects ? [move(rects[0]), move(rects[1])] : []),
        getBoundingClientRect: () => (rects ? move(rects[2]) : new root.DOMRect(0, 0, 0, 0)),
        cloneRange: () => self,
        focusBack: () => { if (frame.isConnected) frame.focus({ preventScroll: true }); }
      };
      return self;
    }

    function setPainted(id, rects) {
      const range = rangeLike(rects);
      const at = hlRt.painted.findIndex(p => p.id === id);
      if (at < 0) hlRt.painted.push({ id, range }); else hlRt.painted[at] = { id, range };
      return range;
    }

    /** 這一頁是內部測試文章時的公開筆記；其他頁回 null。 */
    const notes = () => (rt.path && shared ? shared(rt.path) : null);

    const mine = (id) => highlightsOf(rt.path).find(h => h.id === id) || null;

    // ── 交給頁面畫 ────────────────────────────────────────────
    function look() {
      const css = root.getComputedStyle(root.document.documentElement);
      const pick = (suffix) => Object.fromEntries(HL.COLORS.map(c => [c, css.getPropertyValue(`--hl-${c}${suffix}`).trim()]));
      const accent = css.getPropertyValue('--accent').trim() || '#8a5a2b';
      return { shared: { line: css.getPropertyValue('--text-secondary').trim() || accent, fill: `color-mix(in srgb, ${accent} 18%, transparent)` }, fill: state.hlStyle === 'fill', colors: pick(''), fills: pick('-fill'), flash: css.getPropertyValue('--search-active').trim() || 'rgba(240,196,40,.5)' };
    }

    /** 劃線、筆記或外觀變了：把這一頁的劃線（不含筆記內容）交給頁面。沒變就不送。 */
    function paint() {
      if (!rt.frame) { if (isHtmlPage(state.currentFile)) hlRt.painted = []; return; }
      const sh = notes();
      const list = highlightsOf(rt.path);
      const have = new Set(list.map(h => h.id));
      hlRt.painted = hlRt.painted.filter(p => p.range.page && have.has(p.id));
      if (!rt.ready) return;
      const msg = { type: 'marks', look: look(), list: list.map(h => ({ id: h.id, line: h.line, off: h.off, q: h.q, pre: h.pre, suf: h.suf, c: h.c, note: hasNote(h) ? 1 : 0 })) };
      if (sh) { msg.list = msg.list.concat(sh.marks()); msg.raw = sh.quote(); }
      send(msg);
      jump();
    }
    function send(msg) {
      const sig = JSON.stringify(msg);
      if (sig !== rt.sent) { rt.sent = sig; post(msg); }
    }
    /** 頁面載好以前就要跳的地方；畫面上還是上一頁時先不動。 */
    function jump() {
      if (rt.wantGo && rt.wantGo.path === rt.path) { const w = rt.wantGo; rt.wantGo = null; go(w.id, w.edit); }
      if (rt.wantFind && rt.wantFind.path === rt.path) { const w = rt.wantFind; rt.wantFind = null; post({ type: 'find', a: w.a }); }
    }

    // ── 頁面傳來的訊息（html-page.js 已確認是自己那個內嵌頁送的）──
    function onMessage(m) {
      if (!HL || !rt.frame) return;
      if (m.type === 'ready') { rt.ready = true; paint(); }
      else if (m.type === 'hits') onHits(m.hits);
      else if (m.type === 'select') onSelect(m);
      else if (m.type === 'mark' || m.type === 'at') onMark(m);
      else if (m.type === 'gone') onGone(m);
      else if (m.type === 'key') pageKey(m.key === 'Escape' ? 'Escape' : 'menu');
    }

    function onHits(hits) {
      if (!Array.isArray(hits)) return;
      if (notes()) notes().seen(hits.filter(h => h && cleanRects(h.rects)).map(h => String(h.id)));
      const list = highlightsOf(rt.path);
      const known = new Set(list.map(h => h.id));
      const seen = new Map();
      for (const h of hits) {
        if (h && known.has(h.id)) seen.set(h.id, { rects: cleanRects(h.rects), where: str(h.where, MAX_WHERE) });
      }
      hlRt.painted = [];
      rt.away = {};
      for (const h of list) {
        const s = seen.get(h.id);
        if (s && s.where) rt.where[h.id] = s.where;
        if (s && s.rects) setPainted(h.id, s.rects);
        else rt.away[h.id] = 1; // 頁面目前沒有顯示（例如換看別的譯本）：不是遺失
      }
      const SL = sectionLabel();
      if (SL) SL.rememberAll(list);
      const sig = JSON.stringify([rt.where, rt.away]);
      if (sig !== rt.sig) { rt.sig = sig; notesChanged(); } else syncNotesHere();
    }

    function onSelect(m) {
      const sh = notes();
      const s = cleanSelection(m, HL.LIMITS, sh ? sh.quote() : 0);
      showPageSelection(s ? { text: s.text, touch: s.touch, range: rangeLike(s.rects, s) } : null);
    }

    function onMark(m) {
      const h = mine(m.id);
      if (!h && notes()) { if (m.type === 'mark') notes().open(String(m.id)); return; }
      const rects = cleanRects(m.rects);
      if (!h || !rects) return;
      const range = setPainted(h.id, rects);
      if (m.type === 'at') { if (m.edit === true) openNoteEditor(h.id, range); return; }
      if (m.note === 1 && canWriteNotes()) openNoteEditor(h.id, range);
      else showEditPopup(h, range, m.touch === true);
    }

    function onGone(m) {
      if (m.id === '') { showToast('這一處目前沒有顯示在頁面上，可能要先在頁面裡打開那一段', 'info', 4000); return; }
      const h = mine(m.id);
      if (!h && notes()) { showToast('這則筆記的原文目前沒有顯示在頁面上', 'info', 4000); return; }
      if (!h) return;
      if (m.edit === true) openNoteEditor(h.id, null); else showToast(AWAY_TEXT, 'info', 4000);
    }

    // ── 給劃線程式（highlight-ui.js）用 ─────────────────────────
    /** 選取的字 → { a 定位資料, merged 要併掉的舊劃線 }；不能劃時提示並回 null。 */
    function fromSelection(range) {
      const s = range && range.sel;
      if (!s || !rt.frame) return null;
      if (!s.anchor) { showToast(`一次最多劃 ${HL.LIMITS.maxQuote} 個字，請分段劃線`, 'warning'); return null; }
      return { a: s.anchor, merged: mergeable(s.anchor, s.over, highlightsOf(rt.path)) };
    }

    /** 新劃線存好了：先用選取的位置當它的位置（筆記框馬上要用），頁面裡的選取收掉。 */
    function created(id, range) {
      if (range.sel && range.sel.where) rt.where[id] = range.sel.where;
      setPainted(id, range.sel && range.sel.rects);
      post({ type: 'unselect' });
    }

    /** 跳到一處劃線並閃一下；edit＝接著打開筆記。頁面還沒載好就先記著。 */
    function go(id, edit, path) {
      if (rt.frame && rt.ready && (!path || path === rt.path)) post({ type: 'go', id, edit: !!edit });
      else rt.wantGo = { id, edit: !!edit, path: path || rt.path };
    }

    /** 打開 path 之後（或已經開著），捲到搜尋結果的那一處。a：{ q, pre, suf }。 */
    function findIn(path, a) {
      if (rt.frame && rt.ready && path === rt.path) post({ type: 'find', a });
      else rt.wantFind = { path, a };
    }

    return { findIn, unselect: () => post({ type: 'unselect' }), attach, onMessage, paint, go, fromSelection, created, isPage: isHtmlPage, title: () => (rt.frame ? rt.frame.title : ''), isAway: (id) => !!rt.away[id], hasTarget: (path) => [rt.wantGo, rt.wantFind].some(w => w && w.path === path), active: () => isHtmlPage(state.currentFile) };
  }

  const api = { create, cleanRects, cleanAnchor, cleanSelection, mergeable };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.MdwPageMarks = api;
})(typeof window !== 'undefined' ? window : globalThis);
