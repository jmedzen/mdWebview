/**
 * 今日複習（首頁複習卡）：每天從使用者自己劃過的句子挑幾則，先遮住一部分，想一想再看全句與筆記，
 * 然後選「記得」或「再看」。記得的隔久一點再出現（1、3、7、14、30、60 天）。
 *
 * 排程存在劃線上（h.rv = { d: 下次日期, s: 已記得幾次, x?: 1 不再複習 }，h.rvAt＝修改時間），
 * 跟筆記一樣與劃線各自比新舊同步（見 highlights.js cleanReview／mergeReview、lib/library-store.js）。
 * 複習不動劃線的時間戳 ts，免得蓋掉別台裝置同時改的顏色。
 * 「今天這一輪」挑了哪幾則、做到哪裡只存本機（STORAGE_KEYS.REVIEW_TODAY）。
 *
 * 桌機與 iPad 橫向：首頁卡片裡直接一則一則看。手機與 iPad 直向：卡片只顯示還有幾則，
 * 按「開始」進全螢幕。鍵盤：空白鍵／Enter 看全句、1 再看、2 記得、P 聽這句、Esc 離開。
 *
 * 純函式（排程、挑句、遮字）不碰 DOM，Node 測試可直接 require。
 */
(function (root) {
  'use strict';

  const INTERVALS = [1, 3, 7, 14, 30, 60];
  const DAILY_LIMIT = 5;
  const SHORT_CHARS = 8; // 這個字數以內整段挖空，露出前後文

  function pad2(n) { return (n < 10 ? '0' : '') + n; }

  /** 本地日期 YYYY-MM-DD（不是 UTC：台灣早上八點前還算前一天會很怪）。 */
  function localDate(d) {
    const t = d instanceof Date ? d : new Date(d);
    return `${t.getFullYear()}-${pad2(t.getMonth() + 1)}-${pad2(t.getDate())}`;
  }

  function addDays(iso, n) {
    const [y, m, d] = String(iso).split('-').map(Number);
    return localDate(new Date(y, m - 1, d + n));
  }

  /** 劃線建立的時間：id 開頭是 Date.now() 的 36 進位（highlights.js newId），讀不出來就用 ts。 */
  function createdAt(h) {
    const t = parseInt(String((h && h.id) || '').slice(0, 8), 36);
    return Number.isFinite(t) && t > 1e12 && t < 4e12 ? t : ((h && h.ts) || 0);
  }

  /** 這處劃線今天能不能出題：辭典上的不算；不再複習的不算；新劃的第二天才進來。 */
  function isDue(h, today) {
    if (!h || typeof h.q !== 'string' || !h.q.trim()) return false;
    if (String(h.filePath || '').startsWith('dict:')) return false;
    if (h.rv) return !h.rv.x && h.rv.d <= today;
    return localDate(createdAt(h)) < today;
  }

  /**
   * 今天要複習的劃線 id：到期的先（日期早的先，再看過的、有筆記的優先），再來是還沒複習過的（舊的先）。
   */
  function pickToday(list, today, limit) {
    const c = (list || []).filter(h => isDue(h, today));
    c.sort((a, b) => {
      const sa = a.rv ? 0 : 1, sb = b.rv ? 0 : 1;
      if (sa !== sb) return sa - sb;
      if (a.rv && b.rv) {
        if (a.rv.d !== b.rv.d) return a.rv.d < b.rv.d ? -1 : 1;
        const ra = a.rv.s === 0 ? 0 : 1, rb = b.rv.s === 0 ? 0 : 1;
        if (ra !== rb) return ra - rb;
      }
      const na = a.n ? 0 : 1, nb = b.n ? 0 : 1;
      if (na !== nb) return na - nb;
      return createdAt(a) - createdAt(b);
    });
    return c.slice(0, limit === undefined ? DAILY_LIMIT : limit).map(h => h.id);
  }

  /** 按「記得」之後隔幾天。 */
  function nextDays(h) {
    const s = h && h.rv ? h.rv.s : 0;
    return INTERVALS[Math.min(s, INTERVALS.length - 1)];
  }

  /** 自評之後的新排程。ok＝記得：排到下一個間隔；否則回到第一級（明天）。 */
  function grade(h, ok, today) {
    const s = h && h.rv ? h.rv.s : 0;
    return ok ? { d: addDays(today, nextDays(h)), s: Math.min(s + 1, 9) } : { d: addDays(today, 1), s: 0 };
  }

  /**
   * 遮字：短句（SHORT_CHARS 字以內）整段挖空，露出前後文；長句露出前約一半，停在最近的標點後面。
   * 回傳 { kind: 'cloze', hidden } 或 { kind: 'tail', head, hidden }（hidden＝遮了幾字）。
   */
  function maskParts(q) {
    const chars = Array.from(String(q || ''));
    if (chars.length <= SHORT_CHARS) return { kind: 'cloze', hidden: chars.length };
    const cut = Math.max(4, Math.ceil(chars.length * 0.45));
    let k = cut;
    for (let i = cut; i < Math.min(chars.length - 3, cut + 6); i++) {
      if (/[，；、。：！？,;:]/.test(chars[i])) { k = i + 1; break; }
    }
    return { kind: 'tail', head: chars.slice(0, k).join(''), hidden: chars.length - k };
  }

  const SPEAK_SVG = '<svg viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.4" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M2.5 6.2v3.6h2.4L8.2 12.6V3.4L4.9 6.2z"/><path d="M10.4 5.8a3.2 3.2 0 010 4.4M12.2 4a5.8 5.8 0 010 8"/></svg>';
  const OPEN_SVG = '<svg viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.4" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M3.5 2.5h6l3 3v8h-9z"/><path d="M6 9h4M8.5 7.5L10 9l-1.5 1.5"/></svg>';

  function create(host) {
    const { $, STORAGE_KEYS, TOAST_ACTION_MIN_MS, a11yAnnounce, escHtml, hlRt, libraryTitleOf, listenHighlight,
      openAccountAuth, openHighlightInReader, persistHighlightReview, showToast, state, storage, ttsEnabled } = host;

    const rt = { revealed: false, menu: false, focus: false, flash: '', keysBound: false };

    const compactMq = typeof window !== 'undefined' && window.matchMedia
      ? window.matchMedia('(max-width: 768px), (pointer: coarse) and (orientation: portrait)') : null;
    const isCompact = () => !!(compactMq && compactMq.matches);
    const today = () => localDate(new Date());
    const findH = (id) => (state.highlights || []).find(x => x.id === id);

    /** 今天這一輪：{ date, ids, queue, pos, again, ok, retry, skip, stopped }。換日就重挑。 */
    function session() {
      const d = today();
      let s = storage.getJson(STORAGE_KEYS.REVIEW_TODAY, null);
      if (!s || s.date !== d || !Array.isArray(s.queue)) {
        const ids = pickToday(state.highlights, d);
        s = { date: d, ids, queue: ids.slice(), pos: 0, again: [], ok: 0, retry: 0, skip: 0, stopped: false };
        if (ids.length) storage.setJson(STORAGE_KEYS.REVIEW_TODAY, s);
      }
      // 別台裝置刪掉的劃線、或今天已經在別台複習過的：略過
      while (s.pos < s.queue.length) {
        const h = findH(s.queue[s.pos]);
        if (h && !(h.rv && h.rv.x)) break;
        s.pos++;
      }
      return s;
    }
    function saveSession(s) { storage.setJson(STORAGE_KEYS.REVIEW_TODAY, s); }

    function hasAnyHighlight() {
      return (state.highlights || []).some(h => !String(h.filePath || '').startsWith('dict:'));
    }

    function titleOf(h) {
      // 書籤、歷程記的是篇名（打開時從 frontmatter 的 title 記下，UI/UX 報告第 3 項），比檔名好認
      const b = (state.bookmarks || []).find(x => x.filePath === h.filePath)
        || (state.recentFiles || []).find(x => x.filePath === h.filePath);
      return libraryTitleOf(b || { filePath: h.filePath });
    }
    /** 這處劃線在哪一科或小標題（section-label.js 記在本機）；沒記到就寫行號。 */
    function whereOf(h) {
      const SL = root.MdwSectionLabel;
      const w = SL ? SL.lookup(h.id) : '';
      return w || root.MdwHighlights.placeText(h.filePath, Number(h.line) || 1);
    }

    function sentenceHtml(h, revealed) {
      const col = `var(--hl-${escHtml(h.c || 'r')})`;
      const pre = h.pre ? `<span class="rv-ctx">${escHtml(h.pre)}</span>` : '';
      const suf = h.suf ? `<span class="rv-ctx">${escHtml(h.suf)}</span>` : '';
      if (revealed) return `${pre}<span class="rv-hl" style="text-decoration-color:${col}">${escHtml(h.q)}</span>${suf}`;
      const m = maskParts(h.q);
      const mask = (n, label) => `<span class="rv-mask" style="width:${Math.min(n, 12)}em" role="img" aria-label="${label} ${n} 字"></span>`;
      if (m.kind === 'cloze') return `${pre}${mask(m.hidden, '挖空')}${suf}`;
      return `<span class="rv-hl" style="text-decoration-color:${col}">${escHtml(m.head)}</span>${mask(m.hidden, '遮住')}`;
    }

    function guestHtml() {
      if (state.account && state.account.user) return '';
      if (!host.accountsEnabled || !host.accountsEnabled()) return '';
      return '<div class="rv-guest">複習進度只存在這台裝置。<button type="button" data-rv="login">登入</button>後各裝置同步。</div>';
    }

    function tomorrowCount() {
      return pickToday(state.highlights, addDays(today(), 1)).length;
    }

    function doneHtml(s) {
      const parts = [`記得 ${s.ok} 則`];
      if (s.retry) parts.push(`再看 ${s.retry} 則`);
      if (s.skip) parts.push(`不再複習 ${s.skip} 則`);
      const tm = tomorrowCount();
      return `<div class="rv-done" role="status"><span class="rv-done-big">今天的 ${s.ids.length} 則都看完了</span>`
        + `<span class="rv-done-sub">${parts.join('、')}。${tm ? `明天有 ${tm} 則。` : ''}</span></div>`;
    }

    function cardHtml(s, inFocus) {
      const h = findH(s.queue[s.pos]);
      if (!h) return '';
      const n = Math.min(s.pos + 1, s.queue.length);
      const tot = s.queue.length;
      const step = h.rv ? h.rv.s : 0;
      const dots = `<span class="rv-steps" title="已記得 ${step} 次" aria-hidden="true">${INTERVALS.map((_, i) => `<i${i < step ? ' class="on"' : ''}></i>`).join('')}</span>`;
      const lost = hlRt && hlRt.lost && hlRt.lost[h.id] ? '<span class="rv-lost">原文已更動</span>' : '';
      const canSpeak = typeof ttsEnabled === 'function' && ttsEnabled() && !/^internal:|\.page\.html$/i.test(h.filePath || ''); // 互動網頁與內部測試文章不能朗讀
      const tools = (canSpeak ? `<button type="button" class="rv-btn" data-rv="speak" title="打開原文，朗讀這一句（P）">${SPEAK_SVG}<span>聽這句</span></button>` : '')
        + `<button type="button" class="rv-btn" data-rv="open" title="打開原文，跳到這處劃線">${OPEN_SVG}<span>回原處</span></button>`;
      const days = nextDays(h);
      const judge = `<span class="rv-judge"><button type="button" class="rv-btn rv-big" data-rv="again">再看<small>明天</small></button>`
        + `<button type="button" class="rv-btn rv-big rv-primary" data-rv="ok">記得<small>${days === 1 ? '明天' : `${days} 天後`}</small></button></span>`;
      const kbd = inFocus || !isCompact()
        ? `<div class="rv-keys" aria-hidden="true">${rt.revealed ? '<kbd>1</kbd> 再看　<kbd>2</kbd> 記得　' : '<kbd>空白鍵</kbd> 看全句　'}${canSpeak ? '<kbd>P</kbd> 聽這句　' : ''}${inFocus ? '<kbd>Esc</kbd> 離開' : ''}</div>`
        : '';
      const menu = rt.menu
        ? '<div class="rv-menu" role="menu"><button type="button" role="menuitem" data-rv="skip">這則不再複習</button>'
          + '<button type="button" role="menuitem" data-rv="later">今天先到這裡</button></div>'
        : '';
      const body = rt.revealed
        ? (h.n ? `<div class="rv-note"><b>我的筆記</b>${escHtml(h.n)}</div>` : '')
          + `<div class="rv-actions">${tools}<span class="rv-grow"></span>${judge}</div>`
        : `<div class="rv-hint">${isCompact() ? '點句子看全句' : '點句子或按空白鍵看全句'}</div>`
          + `<div class="rv-actions">${tools}<span class="rv-grow"></span><button type="button" class="rv-btn rv-big rv-primary" data-rv="reveal">看全句</button></div>`;
      return `<div class="rv-card" role="group" aria-label="今日複習，第 ${n} 則，共 ${tot} 則">`
        + `<div class="rv-top">${inFocus ? '<button type="button" class="rv-close" data-rv="close" aria-label="結束複習">×</button>' : ''}`
        + `<span class="rv-count">${n} / ${tot}</span><span class="rv-bar" aria-hidden="true"><i style="width:${((n - 1) / tot) * 100}%"></i></span>`
        + `<button type="button" class="rv-menu-btn" data-rv="menu" aria-label="更多" aria-haspopup="menu" aria-expanded="${rt.menu}">⋯</button></div>`
        + menu
        + `<div class="rv-src"><span class="rv-dot" style="background:var(--hl-${escHtml(h.c || 'r')})"></span>${escHtml(titleOf(h))} · <span title="${root.MdwHighlights.placeText(h.filePath, Number(h.line) || 1)}">${escHtml(whereOf(h))}</span>${dots}${lost}</div>`
        // 不用 aria-label：它會蓋掉句子本身，VoiceOver 只念「全句，按鈕」（VoiceOver 審計 2026-12-18 M1）
        + `<div class="rv-text" data-rv="reveal" tabindex="0"${rt.revealed ? '' : ' role="button"'}>${sentenceHtml(h, rt.revealed)}${rt.revealed ? '' : '<span class="sr-only">，點一下看全句</span>'}</div>`
        + body
        + kbd
        + `<div class="rv-flash" aria-live="polite">${escHtml(rt.flash)}</div>`
        + (inFocus ? '' : guestHtml())
        + '</div>';
    }

    function previewHtml(s) {
      const h = findH(s.queue[s.pos]);
      const left = s.queue.length - s.pos;
      const head = h ? Array.from(h.q).slice(0, 10).join('') : '';
      return '<div class="rv-card"><div class="rv-preview">'
        + `<span class="rv-preview-n" aria-hidden="true">${left}</span>`
        + `<span class="rv-preview-t"><span>今天還有 ${left} 則</span>${h ? `<span>${escHtml(titleOf(h))}：${escHtml(head)}…</span>` : ''}</span>`
        + `<button type="button" class="rv-btn rv-big rv-primary" data-rv="start">${s.pos ? '繼續' : '開始'}</button>`
        + `</div>${guestHtml()}</div>`;
    }

    function emptyHtml() {
      return '<div class="rv-card"><div class="rv-empty">在經文上選一段字、點顏色劃線。第二天起，這裡每天挑幾句你劃過的話讓你複習，記得的隔久一點再出現。</div>'
        + `${guestHtml()}</div>`;
    }

    /**
     * 還沒劃過線的人看不到自己的句子，只有一段說明：排到首頁最後，讓「入門次第」在前
     * （2026-12-21 UI/UX 審計第 4 項）。有劃線之後回到「我的書架」下面。
     */
    function placeHomeReview(box, last) {
      const place = last ? 'last' : 'top';
      if (box.dataset.place === place) return;
      const ref = $(last ? 'homeColumns' : 'homePaths');
      if (!ref || !ref.parentNode) return;
      ref.parentNode.insertBefore(box, last ? ref.nextSibling : ref);
      box.dataset.place = place;
    }

    /** 首頁卡片。在首頁沒顯示時也可以呼叫（只更新隱藏的節點）。 */
    function renderHomeReview() {
      const box = $('homeReview');
      if (!box) return;
      bindOnce(box);
      placeHomeReview(box, !hasAnyHighlight());
      const s = session();
      const done = s.pos >= s.queue.length;
      let body = '';
      let sub = '你劃過的句子';
      if (!hasAnyHighlight()) {
        body = emptyHtml();
        sub = '從你的劃線挑句子';
      } else if (!s.queue.length) {
        box.hidden = true; box.innerHTML = ''; closeReviewFocus(); return;
      } else if (done) {
        body = `<div class="rv-card rv-card-line">${doneHtml(s)}</div>`;
      } else if (s.stopped) {
        body = `<div class="rv-card rv-card-line"><div class="rv-done"><span class="rv-done-sub">今天先到這裡，還有 ${s.queue.length - s.pos} 則。</span>`
          + '<button type="button" class="rv-btn" data-rv="resume">繼續複習</button></div></div>';
      } else if (isCompact()) {
        body = previewHtml(s);
      } else {
        body = cardHtml(s, false);
      }
      const mins = !done && !s.stopped && s.queue.length ? Math.max(1, Math.round((s.queue.length - s.pos) * 0.4)) : 0;
      box.innerHTML = `<h2 class="home-sec-title" id="homeReviewLabel">今日複習<small>${sub}</small>${mins ? `<small class="rv-mins">約 ${mins} 分鐘</small>` : ''}</h2>${body}`;
      box.hidden = false;
      if (rt.focus) renderFocus();
    }

    // ── 手機與 iPad 直向：全螢幕複習 ──────────────────────────
    function focusEl() {
      let el = $('reviewFocus');
      if (!el) {
        el = document.createElement('div');
        el.id = 'reviewFocus';
        el.className = 'rv-focus';
        el.setAttribute('role', 'dialog');
        el.setAttribute('aria-modal', 'true');
        el.setAttribute('aria-label', '今日複習');
        el.hidden = true;
        document.body.appendChild(el);
        el.addEventListener('click', onClick);
        el.addEventListener('keydown', onKey);
      }
      return el;
    }

    function renderFocus() {
      const el = focusEl();
      const s = session();
      if (s.pos >= s.queue.length) {
        el.innerHTML = `<div class="rv-card">${doneHtml(s)}<div class="rv-actions rv-center"><button type="button" class="rv-btn rv-big rv-primary" data-rv="close">回首頁</button></div></div>`;
      } else {
        el.innerHTML = cardHtml(s, true);
      }
    }

    function openFocus() {
      rt.focus = true;
      rt.menu = false;
      const el = focusEl();
      renderFocus();
      el.hidden = false;
      document.documentElement.classList.add('rv-focus-open');
      const t = el.querySelector('.rv-text, [data-rv="close"]');
      if (t) t.focus({ preventScroll: true });
    }

    function closeReviewFocus() {
      if (!rt.focus) return;
      rt.focus = false;
      rt.menu = false;
      const el = $('reviewFocus');
      if (el) { el.hidden = true; el.innerHTML = ''; }
      document.documentElement.classList.remove('rv-focus-open');
    }

    function rerender(focusSel) {
      if (rt.focus) renderFocus();
      renderHomeReview();
      const scope = rt.focus ? $('reviewFocus') : $('homeReview');
      const t = focusSel && scope && scope.querySelector(focusSel);
      if (t) t.focus({ preventScroll: true });
    }

    function setReview(h, rv) {
      h.rv = rv;
      h.rvAt = Math.max(Date.now(), (h.rvAt || 0) + 1);
      persistHighlightReview(h.id);
    }

    function advance(s, msg) {
      s.pos++;
      saveSession(s);
      rt.revealed = false;
      rt.menu = false;
      rt.flash = msg;
      if (a11yAnnounce) a11yAnnounce(msg);
      rerender(s.pos < s.queue.length ? '.rv-text' : '[data-rv="close"]');
    }

    function act(a) {
      const s = session();
      const h = findH(s.queue[s.pos]);
      switch (a) {
        case 'reveal':
          if (h && !rt.revealed) { rt.revealed = true; rt.flash = ''; rerender('.rv-text'); }
          return;
        case 'ok': {
          if (!h || !rt.revealed) return;
          const days = nextDays(h);
          setReview(h, grade(h, true, s.date));
          s.ok++;
          advance(s, days === 1 ? '記得，明天再見' : `記得，${days} 天後再見`);
          return;
        }
        case 'again': {
          if (!h || !rt.revealed) return;
          setReview(h, grade(h, false, s.date));
          s.retry++;
          // 今天最後再出一次（每則只多出一次）
          if (s.again.indexOf(h.id) < 0) { s.again.push(h.id); s.queue.push(h.id); }
          advance(s, '明天再出現，今天最後也會再看一次');
          return;
        }
        case 'skip': {
          if (!h) return;
          const prev = h.rv ? Object.assign({}, h.rv) : null;
          setReview(h, Object.assign({}, h.rv || { d: s.date, s: 0 }, { x: 1 }));
          s.skip++;
          advance(s, '這則不再複習，劃線還在');
          showToast('這則不再複習，劃線還在', 'info', TOAST_ACTION_MIN_MS || 5000, {
            action: { label: '復原', onClick: () => {
              const x = findH(h.id);
              if (!x) return;
              setReview(x, prev || { d: s.date, s: 0 });
              const s2 = session();
              s2.skip = Math.max(0, s2.skip - 1);
              s2.queue.splice(s2.pos, 0, x.id);
              saveSession(s2);
              rt.flash = '';
              rerender('.rv-text');
            } }
          });
          return;
        }
        case 'later':
          s.stopped = true; saveSession(s);
          rt.menu = false; rt.revealed = false; rt.flash = '';
          closeReviewFocus(); renderHomeReview();
          showToast('今天先到這裡，剩下的明天一起', 'info');
          return;
        case 'resume':
          s.stopped = false; saveSession(s);
          if (isCompact()) openFocus(); else rerender('.rv-text');
          return;
        case 'menu':
          rt.menu = !rt.menu; rerender(rt.menu ? '.rv-menu [role="menuitem"]' : '[data-rv="menu"]');
          return;
        case 'start':
          openFocus();
          return;
        case 'close':
          closeReviewFocus(); renderHomeReview();
          return;
        case 'login':
          closeReviewFocus();
          if (openAccountAuth) openAccountAuth('login');
          return;
        case 'speak':
          if (!h) return;
          closeReviewFocus();
          if (listenHighlight) listenHighlight(h);
          return;
        case 'open':
          if (!h) return;
          closeReviewFocus();
          openHighlightInReader(h.id);
          return;
      }
    }

    function onClick(e) {
      const t = e.target.closest('[data-rv]');
      if (!t) {
        if (rt.menu && !e.target.closest('.rv-menu')) { rt.menu = false; rerender(); }
        return;
      }
      e.preventDefault();
      act(t.dataset.rv);
    }

    function onKey(e) {
      if (e.isComposing || e.ctrlKey || e.metaKey || e.altKey) return;
      const tag = e.target && e.target.tagName;
      if (tag === 'INPUT' || tag === 'TEXTAREA') return;
      const s = session();
      const inCard = s.pos < s.queue.length && !s.stopped && (rt.focus || !isCompact());
      let a = '';
      if (e.key === 'Escape') {
        if (rt.menu) a = 'menu';
        else if (rt.focus) a = 'close';
      } else if (inCard) {
        const onButton = tag === 'BUTTON' && !(e.target.classList && e.target.classList.contains('rv-text'));
        if ((e.key === ' ' || e.key === 'Enter') && !rt.revealed && !onButton) a = 'reveal';
        else if (rt.revealed && e.key === '1') a = 'again';
        else if (rt.revealed && e.key === '2') a = 'ok';
        else if ((e.key === 'p' || e.key === 'P') && ttsEnabled && ttsEnabled()) a = 'speak';
      }
      if (!a) return;
      e.preventDefault();
      e.stopPropagation(); // 不要再被全站的單鍵快捷鍵接走
      act(a);
    }

    function bindOnce(box) {
      if (box.dataset.rvBound) return;
      box.dataset.rvBound = '1';
      box.addEventListener('click', onClick);
      box.addEventListener('keydown', onKey);
      if (compactMq && compactMq.addEventListener) {
        compactMq.addEventListener('change', () => { if (!isCompact()) closeReviewFocus(); renderHomeReview(); });
      }
    }

    return { renderHomeReview, closeReviewFocus };
  }

  const api = { create, INTERVALS, DAILY_LIMIT, localDate, addDays, createdAt, isDue, pickToday, nextDays, grade, maskParts };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.MdwReviewCards = api;
})(typeof window !== 'undefined' ? window : globalThis);
