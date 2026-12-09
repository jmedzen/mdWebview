/* ================================================================
   mdWebview — 註腳就地預覽（footnote-peek.js）

   2026-12 學習增強方案第 1 項（版面 A：卡片／底部面板）：
   - 點正文的 [n] 不再捲到篇末，就在註號旁開一張「註 n」卡：註文全文、第幾則、
     ‹ 上一則／下一則 ›、到篇末、×。手機與直向平板改成底部面板，打開後若註號會被
     面板蓋住，就把那一行捲到面板上方。
   - 桌機（滑鼠）停在註號上 0.4 秒先出三行預覽，點了才開卡。
   - 卡是 role="dialog"：開啟時焦點進卡，Esc 關閉並把焦點還給原來的註號；
     再點同一個註號、點卡片外面也會關閉。
   - 「到篇末」＝原本的行為（捲到篇末那則並閃一下，焦點跟過去）。偏好設定
     「點註腳直接跳到篇末」打開時，點註號就照舊直接跳。
   - 原 app.js §20「Footnotes」點擊處理（跳到篇末、↩ 返回）一併搬到這裡（行為不變）。

   註文從畫面上已排好的篇末註腳複製（虛擬捲動時只在同一區塊裡找），複製時拿掉
   id（行號錨點）與 ↩ 返回鍵，免得畫面上出現重複的 id。
   拆檔規則見 ARCHITECTURE.md §0.1.1。需要的 app.js 工具由 app.js 以 create(host) 傳進來。
   ================================================================ */
(function (root) {
  'use strict';

  // 只存在這台裝置；打開時存 'on'（點註腳直接跳到篇末，舊行為）
  const JUMP_STORAGE = 'mdWebview-footnote-jump';
  const TIP_DELAY_MS = 400;

  function jumpPreferred() {
    try { return !!root.localStorage && root.localStorage.getItem(JUMP_STORAGE) === 'on'; } catch (_) { return false; }
  }
  function setJumpPreferred(on) {
    try {
      if (!root.localStorage) return;
      if (on) root.localStorage.setItem(JUMP_STORAGE, 'on');
      else root.localStorage.removeItem(JUMP_STORAGE);
    } catch (_) { /* 無痕模式存不了就算了 */ }
  }

  /** 註號 href="#fn-def-<id>" 的 id 部分 */
  function footnoteIdOf(ref) {
    const href = (ref && ref.getAttribute('href')) || '';
    return href.indexOf('#fn-def-') === 0 ? href.slice('#fn-def-'.length) : '';
  }

  /** 註號所在的範圍：虛擬捲動時是那一個區塊（每塊各有自己的篇末註腳），否則是整篇。 */
  function scopeOf(ref, body) {
    return (ref && ref.closest && ref.closest('section.chunk')) || body;
  }

  /** 找註文：先在同一範圍找，找不到再找整份文件。 */
  function findDef(ref, body) {
    const id = footnoteIdOf(ref);
    if (!id) return null;
    const scope = scopeOf(ref, body);
    const sel = `li.footnote-item[id="fn-def-${cssEsc(id)}"]`;
    return (scope && scope.querySelector(sel)) || (body && body.querySelector(sel)) || null;
  }

  function cssEsc(s) {
    if (root.CSS && typeof root.CSS.escape === 'function') return root.CSS.escape(s);
    return String(s).replace(/["\\]/g, '\\$&');
  }

  /** 複製註文：拿掉 id、↩ 返回鍵、行號錨點，留下可讀的內容。 */
  function cloneDefContent(def) {
    const src = def.querySelector('.footnote-item-content') || def;
    const frag = src.cloneNode(true);
    frag.querySelectorAll('.footnote-backlink').forEach(n => n.remove());
    frag.querySelectorAll('.line-anchor').forEach(n => n.remove());
    frag.querySelectorAll('[id]').forEach(n => n.removeAttribute('id'));
    if (frag.removeAttribute) frag.removeAttribute('id');
    return frag;
  }

  /** 篇末那則註腳的純文字（預覽用，最多 n 字）。 */
  function defPlainText(def, max) {
    const frag = cloneDefContent(def);
    const t = (frag.textContent || '').replace(/\s+/g, ' ').trim();
    return max && t.length > max ? `${t.slice(0, max)}…` : t;
  }

  function create(host) {
    const { $, a11yAnnounce, handleWikilinkClick, safeScrollToElement, smoothBehavior } = host;

    const ui = { el: null, tip: null, ref: null, mode: 'card', tipTimer: 0, raf: 0, returnFocus: null };

    function useSheet() {
      return root.matchMedia('(max-width: 768px), (pointer: coarse) and (orientation: portrait)').matches;
    }
    function finePointer() {
      return root.matchMedia('(hover: hover) and (pointer: fine)').matches;
    }
    function body() { return $('markdownBody'); }

    // ── 原本的行為：跳到篇末那則註腳／從註腳返回正文（原 app.js §20，行為不變）──
    function flash(el) {
      el.classList.add('highlight-flash');
      setTimeout(() => { el.classList.remove('highlight-flash'); }, 2000);
    }

    function jumpToFootnote(ref) {
      const targetEl = findDef(ref, body()) || document.getElementById((ref.getAttribute('href') || '').substring(1));
      if (!targetEl) return false;
      safeScrollToElement(targetEl, $('content'), 'center');
      // 讓 VoiceOver 與鍵盤的焦點跟著跳到註腳，否則只有畫面捲過去、讀到的仍是原處
      if (!targetEl.hasAttribute('tabindex')) targetEl.setAttribute('tabindex', '-1');
      targetEl.focus({ preventScroll: true });
      flash(targetEl);
      return true;
    }

    function jumpBack(backLink) {
      const targetEl = document.getElementById((backLink.getAttribute('href') || '').substring(1));
      if (!targetEl) return false;
      safeScrollToElement(targetEl, $('content'), 'center');
      targetEl.focus({ preventScroll: true }); // 回到正文的註號（本身是連結，可聚焦）
      flash(targetEl);
      return true;
    }

    // ── 卡片 ──
    function ensureCard() {
      if (ui.el) return ui.el;
      const el = document.createElement('div');
      el.id = 'fnPeek';
      el.className = 'fn-peek card';
      el.hidden = true;
      el.tabIndex = -1;
      el.setAttribute('role', 'dialog');
      el.setAttribute('aria-labelledby', 'fnPeekTitle');
      el.innerHTML = `
        <div class="fn-peek-grab" aria-hidden="true"></div>
        <div class="fn-peek-head">
          <span class="fn-peek-title" id="fnPeekTitle"></span>
          <span class="fn-peek-count"></span>
          <button type="button" class="fn-peek-close" aria-label="關閉註腳" title="關閉（Esc）">×</button>
        </div>
        <div class="fn-peek-body" data-no-t2s></div>
        <div class="fn-peek-foot">
          <button type="button" class="fn-peek-prev" aria-label="上一則註腳">‹ 上一則</button>
          <button type="button" class="fn-peek-next" aria-label="下一則註腳">下一則 ›</button>
          <button type="button" class="fn-peek-end">到篇末</button>
        </div>`;
      document.body.appendChild(el);
      ui.el = el;
      el.querySelector('.fn-peek-close').addEventListener('click', () => closePeek(true));
      el.querySelector('.fn-peek-prev').addEventListener('click', () => step(-1));
      el.querySelector('.fn-peek-next').addEventListener('click', () => step(1));
      el.querySelector('.fn-peek-end').addEventListener('click', () => {
        const ref = ui.ref;
        closePeek(false);
        if (ref) jumpToFootnote(ref);
      });
      el.addEventListener('keydown', (e) => {
        if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); closePeek(true); return; }
        if (e.key === 'ArrowLeft' && !e.altKey && !e.metaKey && !e.ctrlKey && e.target === el) { e.preventDefault(); step(-1); return; }
        if (e.key === 'ArrowRight' && !e.altKey && !e.metaKey && !e.ctrlKey && e.target === el) { e.preventDefault(); step(1); }
      });
      // 卡裡的連結：維基連結照站內跳轉；註文裡的註號換到那一則
      el.querySelector('.fn-peek-body').addEventListener('click', (e) => {
        const wl = e.target.closest('.wikilink');
        if (wl) { e.preventDefault(); closePeek(false); handleWikilinkClick(wl); return; }
        const a = e.target.closest('a[href^="#"]');
        if (a) e.preventDefault();
      });
      // 點卡片外面：關閉（點註號由點擊處理決定開關，這裡不管）
      document.addEventListener('pointerdown', (e) => {
        if (el.hidden || el.contains(e.target)) return;
        if (e.target.closest && e.target.closest('.footnote-ref')) return;
        closePeek(false);
      }, true);
      // 其他層都沒開時，Esc 也能關（焦點不在卡裡，例如滑鼠點開後又點回經文）
      document.addEventListener('keydown', (e) => {
        if (e.key !== 'Escape' || el.hidden || e.defaultPrevented) return;
        if (e.isComposing || e.keyCode === 229) return;
        e.preventDefault();
        closePeek(true);
      }, true);
      const content = $('content');
      if (content) content.addEventListener('scroll', schedulePlace, { passive: true });
      root.addEventListener('resize', schedulePlace);
      const vv = root.visualViewport;
      if (vv) { vv.addEventListener('resize', schedulePlace); vv.addEventListener('scroll', schedulePlace); }
      // 換繁簡顯示、換檔：卡上複製的註文已經過時，直接關掉
      if (root.MutationObserver) {
        new MutationObserver(() => { if (!el.hidden) closePeek(false); })
          .observe(document.documentElement, { attributes: true, attributeFilter: ['data-display-script'] });
      }
      return el;
    }

    /** 同一範圍裡的所有註號（依文件順序）。 */
    function refsAround(ref) {
      const scope = scopeOf(ref, body());
      return scope ? Array.from(scope.querySelectorAll('a.footnote-ref')).filter(r => !r.closest('.footnotes')) : [ref];
    }

    function fill(ref, def) {
      const el = ui.el;
      const id = footnoteIdOf(ref);
      const refs = refsAround(ref);
      const idx = refs.indexOf(ref);
      el.querySelector('.fn-peek-title').textContent = `註 ${id}`;
      el.querySelector('.fn-peek-count').textContent = refs.length > 1 && idx >= 0 ? `${idx + 1} / ${refs.length}` : '';
      const bodyEl = el.querySelector('.fn-peek-body');
      bodyEl.replaceChildren(...Array.from(cloneDefContent(def).childNodes));
      bodyEl.scrollTop = 0;
      el.querySelector('.fn-peek-prev').disabled = idx <= 0;
      el.querySelector('.fn-peek-next').disabled = idx < 0 || idx >= refs.length - 1;
    }

    /**
     * 打開卡片。回傳 false 表示找不到註文（呼叫端改用舊的跳到篇末）。
     * opts.focus：把焦點移進卡片（點擊與鍵盤開啟都要；換上一則／下一則時保持在按鈕上）。
     */
    function openPeek(ref, opts) {
      const def = findDef(ref, body());
      if (!def) return false;
      hideTip();
      const el = ensureCard();
      const wasOpen = !el.hidden;
      if (ui.ref && ui.ref !== ref) ui.ref.classList.remove('fn-peek-on');
      if (!wasOpen) ui.returnFocus = ref;
      ui.ref = ref;
      ref.classList.add('fn-peek-on');
      ref.setAttribute('aria-expanded', 'true');
      // 選字選單與選取：開卡前清掉（選字選單本身會在 mousedown 時收起）
      try { const sel = root.getSelection && root.getSelection(); if (sel && !sel.isCollapsed) sel.removeAllRanges(); } catch (_) {}
      ui.mode = useSheet() ? 'sheet' : 'card';
      el.className = `fn-peek ${ui.mode}`;
      el.setAttribute('aria-modal', ui.mode === 'sheet' ? 'true' : 'false');
      fill(ref, def);
      el.hidden = false;
      place(true);
      if (!opts || opts.focus !== false) {
        try { el.focus({ preventScroll: true }); } catch (_) { el.focus(); }
      }
      if (typeof a11yAnnounce === 'function' && wasOpen) a11yAnnounce(`註 ${footnoteIdOf(ref)}`);
      return true;
    }

    function closePeek(restoreFocus) {
      const el = ui.el;
      if (!el || el.hidden) return;
      el.hidden = true;
      const ref = ui.ref;
      if (ref) { ref.classList.remove('fn-peek-on'); ref.removeAttribute('aria-expanded'); }
      ui.ref = null;
      const back = ui.returnFocus || ref;
      ui.returnFocus = null;
      if (restoreFocus && back && back.isConnected) {
        try { back.focus({ preventScroll: true }); } catch (_) {}
      }
    }

    function isPeekOpen() { return !!(ui.el && !ui.el.hidden); }

    function step(dir) {
      const ref = ui.ref;
      if (!ref) return;
      const refs = refsAround(ref);
      const i = refs.indexOf(ref) + dir;
      if (i < 0 || i >= refs.length) return;
      const next = refs[i];
      // 桌機：把下一則的註號捲進可見處（置中）；手機：place() 會把那一行捲到面板上方
      if (ui.mode === 'card') {
        const r = next.getBoundingClientRect();
        const c = ($('content') || document.documentElement).getBoundingClientRect();
        if (r.top < c.top + 40 || r.bottom > c.bottom - 40) safeScrollToElement(next, $('content'), 'center');
      }
      if (!openPeek(next, { focus: false })) return;
      const btn = ui.el.querySelector(dir < 0 ? '.fn-peek-prev' : '.fn-peek-next');
      if (btn && btn.disabled) { try { ui.el.focus({ preventScroll: true }); } catch (_) {} }
    }

    function schedulePlace() {
      if (!isPeekOpen() || ui.raf) return;
      ui.raf = root.requestAnimationFrame(() => { ui.raf = 0; place(false); });
    }

    /**
     * 卡片：註號下方（下方不夠放上方），跟著內文捲動；註號捲出可見範圍就收起。
     * 面板：貼齊可見範圍底部；剛打開時若註號被蓋住，把那一行捲到面板上方。
     */
    function place(justOpened) {
      const el = ui.el;
      const ref = ui.ref;
      if (!el || el.hidden || !ref) return;
      if (!ref.isConnected) { closePeek(false); return; }
      const vv = root.visualViewport;
      const vh = vv ? vv.height + vv.offsetTop : root.innerHeight;
      const vw = root.innerWidth;
      if (ui.mode === 'sheet') {
        const bottom = vv ? Math.max(0, root.innerHeight - (vv.height + vv.offsetTop)) : 0;
        el.style.left = '';
        el.style.top = '';
        el.style.width = '';
        el.style.bottom = `${bottom}px`;
        if (justOpened) {
          const sheetTop = vh - el.offsetHeight;
          const r = ref.getBoundingClientRect();
          const content = $('content');
          if (content && r.bottom > sheetTop - 12) {
            content.scrollBy({ top: r.bottom - sheetTop + 48, behavior: smoothBehavior() });
          }
        }
        return;
      }
      const r = ref.getBoundingClientRect();
      const area = ($('content') || document.documentElement).getBoundingClientRect();
      if (r.bottom < area.top || r.top > Math.min(area.bottom, vh)) { closePeek(false); return; }
      el.style.bottom = '';
      const w = Math.min(360, vw - 20);
      el.style.width = `${w}px`;
      const h = el.offsetHeight || 200;
      let top = r.bottom + 8;
      if (top + h > vh - 8 && r.top - h - 8 > 8) top = r.top - h - 8;
      top = Math.max(8, Math.min(top, vh - h - 8));
      const left = Math.min(Math.max(10, r.left - 24), vw - w - 10);
      el.style.top = `${Math.round(top)}px`;
      el.style.left = `${Math.round(left)}px`;
    }

    // ── 滑過預覽（只在有滑鼠的裝置）──
    function scheduleTip(ref) {
      clearTimeout(ui.tipTimer);
      if (!finePointer() || isPeekOpen()) return;
      ui.tipTimer = setTimeout(() => showTip(ref), TIP_DELAY_MS);
    }

    function showTip(ref) {
      if (isPeekOpen() || !ref.isConnected) return;
      const def = findDef(ref, body());
      if (!def) return;
      let tip = ui.tip;
      if (!tip) {
        tip = ui.tip = document.createElement('div');
        tip.className = 'hl-note-tip fn-peek-tip';
        tip.setAttribute('role', 'tooltip');
        tip.setAttribute('data-no-t2s', '');
        document.body.appendChild(tip);
      }
      tip.textContent = defPlainText(def, 160);
      tip.hidden = false;
      const r = ref.getBoundingClientRect();
      const w = Math.min(300, root.innerWidth - 20);
      tip.style.width = `${w}px`;
      tip.style.left = `${Math.min(Math.max(10, r.left - 12), root.innerWidth - w - 10)}px`;
      const below = r.bottom + 6;
      tip.style.top = `${below + 90 > root.innerHeight ? Math.max(4, r.top - 96) : below}px`;
    }

    function hideTip() {
      clearTimeout(ui.tipTimer);
      if (ui.tip) ui.tip.hidden = true;
    }

    /**
     * #markdownBody 的點擊委派呼叫：處理註號與 ↩ 返回鍵。回傳 true 表示已處理。
     */
    function handleFootnoteClick(e) {
      const ref = e.target.closest && e.target.closest('.footnote-ref');
      if (ref) {
        e.preventDefault();
        if (ref.closest('.footnotes')) { jumpToFootnote(ref); return true; } // 篇末註文裡的註號：照舊跳
        if (jumpPreferred()) { jumpToFootnote(ref); return true; }
        if (ui.ref === ref && isPeekOpen()) { closePeek(true); return true; } // 再點同一個＝關閉
        if (!openPeek(ref)) jumpToFootnote(ref);
        return true;
      }
      const backLink = e.target.closest && e.target.closest('.footnote-backlink');
      if (backLink) {
        e.preventDefault();
        jumpBack(backLink);
        return true;
      }
      return false;
    }

    /** 掛上滑過預覽與偏好設定開關（app.js 啟動時呼叫一次）。 */
    function setupFootnotePeek() {
      const b = body();
      if (b) {
        b.addEventListener('mouseover', (e) => {
          const ref = e.target.closest && e.target.closest('.footnote-ref');
          if (ref && !ref.closest('.footnotes')) scheduleTip(ref);
        });
        b.addEventListener('mouseout', (e) => {
          if (e.target.closest && e.target.closest('.footnote-ref')) hideTip();
        });
      }
      const chk = $('settingFootnoteJumpCheck');
      if (chk) {
        chk.checked = jumpPreferred();
        chk.addEventListener('change', () => { setJumpPreferred(chk.checked); if (chk.checked) closePeek(false); });
      }
    }

    return { handleFootnoteClick, openPeek, closePeek, isPeekOpen, jumpToFootnote, setupFootnotePeek };
  }

  const api = { create, jumpPreferred, setJumpPreferred, footnoteIdOf, findDef, cloneDefContent, defPlainText, JUMP_STORAGE };
  root.MdwFootnotePeek = api;
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
})(typeof window !== 'undefined' ? window : globalThis);
