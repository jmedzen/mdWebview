/* ================================================================
   mdWebview — 這段的動作（paragraph-actions.js）

   2026-12-18 VoiceOver 審計第三批（M2、L6）：
   選字彈窗要先選字、再按 Alt+M；iPhone 的 VoiceOver 沒有 Alt 鍵，選字也很難，
   所以盲人讀者在手機上沒辦法劃線、寫筆記、查辭典。這裡提供不必選字的入口：

   - 「⋯」按鈕：偏好設定「段落動作按鈕」打開後，每一段經文後面放一個「這段的動作」。
     預設關閉（一般讀者看不到、VoiceOver 也不會每段多滑一下）；正文最前面有一個平常
     看不到的開關（#paraActToggle），螢幕閱讀器與鍵盤直接就能打開。
   - 對話框（原生 <dialog>：焦點鎖在裡面、背後不能操作、Esc 關閉）：先選範圍（整段或其中
     一句），再朗讀、劃線、寫筆記、查辭典、複製、分享；這段已有的劃線與筆記也列在裡面。
     查辭典列出「這段裡辭典有的詞」，按一下就查，不必打字。
   - 筆記提示：有筆記的段落後面一律有「這段有 N 則筆記」按鈕（只給螢幕閱讀器與鍵盤，
     聚焦才看得到）。頁邊的 ✎ 記號留給滑鼠與觸控，不再讓螢幕閱讀器在正文前先念一串。

   放進正文的按鈕都沒有文字節點（圖示是 CSS 畫的、名稱是 aria-label），所以劃線位置、
   頁內搜尋、朗讀、繁簡轉換都不受影響。大檔虛擬捲動重畫後，由 highlight-ui.js 的
   renderNoteMarks 呼叫 refresh() 補回。
   純函式（splitSentences、findDictWords）可在 Node 測試直接 require。
   ================================================================ */
(function (root) {
  'use strict';

  const DICT_WORD_MAX = 8;    // 一個詞最多幾個字
  const DICT_WORDS_SHOWN = 24;
  const BRIEF = 10;

  /** 把一段文字切成句子，回傳 [{ s, e }]（在原字串裡的位置，不含頭尾空白）。換行也算分句（偈頌一行一句）。 */
  function splitSentences(text) {
    const out = [];
    const re = /[^。！？；!?\n]*(?:[。！？；!?]+[」』”’）)】》]*|\n|$)/g;
    let m;
    while ((m = re.exec(text))) {
      if (!m[0]) { if (re.lastIndex >= text.length) break; re.lastIndex++; continue; }
      let s = m.index;
      let e = m.index + m[0].length;
      while (s < e && /\s/.test(text[s])) s++;
      while (e > s && /\s/.test(text[e - 1])) e--;
      if (/[\p{L}\p{N}]/u.test(text.slice(s, e))) out.push({ s, e });
    }
    return out;
  }

  /** 詞頭清單（依 hw 由小到大排好）裡有沒有這個詞。 */
  function hasHeadword(sorted, word) {
    let lo = 0;
    let hi = sorted.length - 1;
    while (lo <= hi) {
      const mid = (lo + hi) >> 1;
      const hw = sorted[mid].hw;
      if (hw === word) return true;
      if (hw < word) lo = mid + 1; else hi = mid - 1;
    }
    return false;
  }

  /** 這段文字裡辭典有的詞：每個位置取最長的（2–8 字），依出現順序、不重複。 */
  function findDictWords(text, sorted, limit = DICT_WORDS_SHOWN) {
    const out = [];
    if (!sorted || !sorted.length) return out;
    for (const run of text.match(/\p{Script=Han}+/gu) || []) {
      const chars = Array.from(run);
      for (let i = 0; i < chars.length && out.length < limit;) {
        let n = Math.min(DICT_WORD_MAX, chars.length - i);
        while (n > 1 && !hasHeadword(sorted, chars.slice(i, i + n).join(''))) n--;
        if (n > 1) {
          const w = chars.slice(i, i + n).join('');
          if (!out.includes(w)) out.push(w);
          i += n;
        } else i++;
      }
    }
    return out;
  }

  function create(host) {
    const { $, HL, a11yAnnounce, askLoginForNotes, buildHighlightTextIndex, canWriteNotes, createHighlightFromRange,
      ensureDictHeadwords, escHtml, fallbackCopy, findHighlight, hasNote, hlOffsetOf, hlRangeOf, hlRt, lookupDictWord,
      openNoteEditor, paintedRangeOf, removeHighlight, setDictReturnFocus, shareFileUrl, showToast, state, storage,
      STORAGE_KEYS, toggleDictSidebar, ttsEnabled, ttsFocusPlayer, ttsSetStartMode, ttsStartFromLine, ttsStartFromSelection } = host;

    const KEY = STORAGE_KEYS.PARA_ACTIONS;
    let on = storage.get(KEY) === 'true';
    const actBtns = new WeakMap();   // 段落 → 「⋯」按鈕
    const noteBtns = new Map();      // 段落 → 筆記提示按鈕
    const unitOfBtn = new WeakMap(); // 按鈕 → 段落
    let dlg = null;
    let cur = null;                  // 對話框目前的段落：{ unit, line, idx, s, e, text, sentences }

    const brief = (t, n = BRIEF) => {
      const chars = Array.from(String(t || '').replace(/\s+/g, ' ').trim());
      return chars.length > n ? `${chars.slice(0, n).join('')}…` : chars.join('');
    };
    const later = (msg) => setTimeout(() => a11yAnnounce(msg), 350); // 等焦點移動念完

    // ── 段落 ──
    /** li 底下另有清單或段落時，只算它自己的文字：回傳第一個巢狀區塊 */
    const nestedBlock = (el) => [...el.children].find(c => /^(UL|OL|P|BLOCKQUOTE|TABLE|PRE|DIV)$/.test(c.tagName)) || null;
    const lineOf = (el) => {
      const a = el.querySelector('.line-anchor[data-line]');
      return a ? parseInt(a.getAttribute('data-line'), 10) : 0;
    };

    function ownText(el) {
      const nested = nestedBlock(el);
      if (!nested) return el.textContent || '';
      let t = '';
      for (let n = el.firstChild; n && n !== nested; n = n.nextSibling) t += n.textContent || '';
      return t;
    }

    function rangeOfUnit(el) {
      const r = document.createRange();
      r.selectNodeContents(el);
      const nested = nestedBlock(el);
      if (nested) r.setEndBefore(nested);
      return r;
    }

    /** 放在段落文字的後面（巢狀清單的前面） */
    function placeAtEnd(el, btn) {
      const nested = nestedBlock(el);
      if (nested) el.insertBefore(btn, nested); else el.appendChild(btn);
    }

    function makeButton(cls, unit) {
      const b = document.createElement('button');
      b.type = 'button';
      b.className = cls;
      unitOfBtn.set(b, unit);
      return b;
    }

    function decorateActions(body) {
      if (!on) {
        for (const b of body.querySelectorAll('.para-act-btn')) b.remove();
        return;
      }
      for (const el of body.querySelectorAll('p, li, dd')) {
        const had = actBtns.get(el);
        if (had && had.parentNode === el) continue;
        if (!lineOf(el)) continue;
        const text = ownText(el);
        if (!/[\p{L}\p{N}]/u.test(text)) continue;
        const b = makeButton('para-act-btn', el);
        b.title = '這段的動作';
        b.setAttribute('aria-label', `這段的動作：${brief(text)}`);
        b.setAttribute('aria-haspopup', 'dialog');
        placeAtEnd(el, b);
        actBtns.set(el, b);
      }
    }

    /** 劃線所在的段落；標題、表格格子也可能有筆記 */
    function unitAt(range) {
      const n = range.startContainer;
      const el = n.nodeType === 1 ? n : n.parentElement;
      return el ? el.closest('p, li, dd, dt, td, th, h1, h2, h3, h4, h5, h6, blockquote, pre') : null;
    }

    function decorateNotes(body) {
      const byUnit = new Map();
      for (const p of hlRt.painted) {
        const h = findHighlight(p.id);
        const unit = hasNote(h) ? unitAt(p.range) : null;
        if (!unit || !body.contains(unit)) continue;
        if (!byUnit.has(unit)) byUnit.set(unit, []);
        byUnit.get(unit).push(h);
      }
      for (const [unit, b] of noteBtns) {
        if (byUnit.has(unit) && b.isConnected) continue;
        const focused = document.activeElement === b;
        b.remove();
        noteBtns.delete(unit);
        if (focused) focusUnit(unit);
      }
      // 手機的 ✎ 記號貼在劃線尾端：讓「⋯」往右讓開，兩個才不會疊在一起按錯
      for (const b of body.querySelectorAll('.para-act-btn')) b.classList.toggle('beside-note', byUnit.has(unitOfBtn.get(b)));
      for (const [unit, list] of byUnit) {
        let b = noteBtns.get(unit);
        if (!b) {
          b = makeButton('para-note-hint', unit);
          // 放在標題裡會混進標題的名稱，所以標題的提示放在前面（在「朗讀本節」鈕之前，它要緊鄰標題）
          if (/^H[1-6]$/.test(unit.tagName)) {
            const prev = unit.previousElementSibling;
            (prev && prev.classList.contains('tts-head-btn') ? prev : unit).before(b);
          } else placeAtEnd(unit, b);
          noteBtns.set(unit, b);
        }
        const label = list.length > 1
          ? `這段有 ${list.length} 則筆記`
          : `這段有筆記：${brief(list[0].n, 30)}`;
        if (b.getAttribute('aria-label') !== label) b.setAttribute('aria-label', label);
        b.setAttribute('data-notes', list.map(h => h.id).join(' '));
      }
    }

    /** 正文重畫、劃線或筆記改變之後呼叫（highlight-ui.js renderNoteMarks） */
    function refresh() {
      const body = $('markdownBody');
      if (!body) return;
      decorateActions(body);
      decorateNotes(body);
    }

    /** 動作做完，焦點回到這一段（按鈕還在就回按鈕，不在就回段落本身） */
    function focusUnit(unit) {
      if (!unit || !unit.isConnected) return;
      const act = actBtns.get(unit);
      const target = [act, noteBtns.get(unit)].find(b => b && b.isConnected) || unit;
      if (target === unit && !unit.hasAttribute('tabindex')) unit.setAttribute('tabindex', '-1');
      target.focus({ preventScroll: true });
    }

    // ── 開關 ──
    function setEnabled(value, opts) {
      on = !!value;
      if (!(opts && opts.fromStorage)) storage.set(KEY, on ? 'true' : 'false');
      syncToggles();
      refresh();
    }

    function syncToggles() {
      const t = $('paraActToggle');
      if (t) t.setAttribute('aria-pressed', on ? 'true' : 'false');
      const c = $('settingParaActions');
      if (c) c.checked = on;
    }

    // ── 對話框 ──
    function ensureDialog() {
      if (dlg) return dlg;
      dlg = document.createElement('dialog');
      dlg.id = 'paraActDialog';
      dlg.className = 'para-act-dialog';
      dlg.setAttribute('aria-labelledby', 'paraActTitle');
      dlg.innerHTML = `
        <div class="para-act-head">
          <h2 id="paraActTitle" tabindex="-1">這段的動作</h2>
          <button type="button" class="para-act-close" data-act="close">關閉</button>
        </div>
        <p class="para-act-quote" id="paraActQuote"></p>
        <div class="para-act-main">
          <label class="para-act-field" for="paraActScope">範圍<select id="paraActScope"></select></label>
          <p class="para-act-msg" id="paraActMsg" role="status"></p>
          <div class="para-act-list">
            <button type="button" data-act="read"></button>
            <button type="button" data-act="mark">劃線</button>
            <button type="button" data-act="note"></button>
            <button type="button" data-act="dict">查辭典</button>
            <button type="button" data-act="copy">複製文字</button>
            <button type="button" data-act="share">複製這一段的分享連結</button>
          </div>
          <div class="para-act-marks" id="paraActMarks" role="group" aria-label="這段已有的劃線" hidden></div>
        </div>
        <div class="para-act-dict" id="paraActDict" hidden>
          <h3 id="paraActDictTitle" tabindex="-1">查辭典</h3>
          <p class="para-act-msg" id="paraActDictMsg" role="status"></p>
          <div class="para-act-words" id="paraActWords" role="group" aria-label="這段裡辭典有的詞"></div>
          <form class="para-act-form" id="paraActForm">
            <label class="para-act-field" for="paraActWord">其他的詞<input type="text" id="paraActWord" autocomplete="off" enterkeyhint="search"></label>
            <button type="submit">查詢</button>
          </form>
          <button type="button" data-act="back">返回</button>
        </div>`;
      document.body.appendChild(dlg);
      dlg.addEventListener('click', (e) => {
        if (e.target === dlg) { close(); return; } // 點對話框外面的背景
        const b = e.target.closest('button');
        if (!b) return;
        if (b.dataset.act) run(b.dataset.act);
        else if (b.dataset.word) lookup(b.dataset.word);
        else if (b.dataset.noteOpen) openNote(b.dataset.noteOpen);
        else if (b.dataset.unmark) unmark(b.dataset.unmark);
      });
      dlg.addEventListener('cancel', (e) => { e.preventDefault(); if (!$('paraActDict').hidden) showDict(false); else close(); });
      dlg.addEventListener('keydown', (e) => { if (e.key === 'Escape') e.stopPropagation(); }); // 不連帶觸發全站的 Esc
      $('paraActScope').addEventListener('change', () => { $('paraActMsg').textContent = ''; syncActions(); });
      $('paraActForm').addEventListener('submit', (e) => {
        e.preventDefault();
        const w = $('paraActWord').value.trim();
        if (w) lookup(w); else $('paraActWord').focus();
      });
      return dlg;
    }

    function open(unit) {
      const body = $('markdownBody');
      if (!unit || !body || !body.contains(unit) || !state.currentFile) return;
      const idx = buildHighlightTextIndex(body);
      const r = rangeOfUnit(unit);
      const s0 = hlOffsetOf(idx, r.startContainer, r.startOffset);
      const e0 = hlOffsetOf(idx, r.endContainer, r.endOffset);
      const t = s0 == null || e0 == null ? null : HL.trimRange(idx.text, s0, e0);
      if (!t) { showToast('這一段沒有文字', 'info'); return; }
      const text = idx.text.slice(t.s, t.e);
      cur = { unit, line: lineOf(unit), idx, s: t.s, e: t.e, text, sentences: splitSentences(text) };
      ensureDialog();
      const shown = r.toString().trim(); // 簡體顯示時念簡體
      $('paraActQuote').textContent = brief(shown, 60);
      const sel = $('paraActScope');
      const count = Array.from(text.replace(/\s/g, '')).length;
      sel.innerHTML = `<option value="all">整段，${count} 字</option>`
        + (cur.sentences.length > 1
          ? cur.sentences.map((x, i) => {
            const sr = hlRangeOf(idx, cur.s + x.s, cur.s + x.e);
            return `<option value="${i}">第 ${i + 1} 句：${escHtml(brief(sr ? sr.toString() : text.slice(x.s, x.e), 24))}</option>`;
          }).join('')
          : '');
      sel.closest('label').hidden = cur.sentences.length < 2;
      $('paraActMsg').textContent = '';
      $('paraActWord').value = '';
      showDict(false, true);
      syncActions();
      if (!dlg.open) dlg.showModal();
      $('paraActTitle').focus({ preventScroll: true });
      dlg.scrollTop = 0;
    }

    /** 收起；keepFocus：接下來的動作自己安排焦點 */
    function close(keepFocus) {
      if (!dlg || !dlg.open) return;
      const unit = cur && cur.unit;
      dlg.close();
      if (!keepFocus) focusUnit(unit);
    }

    const scopeIndex = () => { const v = $('paraActScope').value; return v === 'all' ? -1 : parseInt(v, 10); };
    function scopeSpan() {
      const x = cur.sentences[scopeIndex()];
      return x ? { s: cur.s + x.s, e: cur.s + x.e } : { s: cur.s, e: cur.e };
    }
    /** 對話框開著時正文可能重畫過（同步、虛擬捲動）：動手前重新對位 */
    function scopeRange() {
      const { s, e } = scopeSpan();
      const r = hlRangeOf(cur.idx, s, e);
      return r && r.startContainer.isConnected && r.endContainer.isConnected ? r : null;
    }

    /** 與 [s, e) 重疊的既有劃線 */
    function marksIn(span) {
      const out = [];
      for (const p of hlRt.painted) {
        const h = findHighlight(p.id);
        if (!h) continue;
        const s = hlOffsetOf(cur.idx, p.range.startContainer, p.range.startOffset);
        const e = hlOffsetOf(cur.idx, p.range.endContainer, p.range.endOffset);
        if (s != null && e != null && s < span.e && e > span.s) out.push({ h, s, e });
      }
      return out;
    }

    function syncActions() {
      const btn = (act) => dlg.querySelector(`[data-act="${act}"]`);
      const span = scopeSpan();
      const marks = marksIn(span);
      const covered = marks.find(m => m.s <= span.s && m.e >= span.e);
      const one = scopeIndex() >= 0;
      btn('read').hidden = !ttsEnabled();
      btn('read').textContent = one ? '從這一句開始朗讀' : '從這一段開始朗讀';
      btn('mark').hidden = !!covered;
      btn('note').hidden = marks.some(m => hasNote(m.h)); // 已有筆記：在下面「編輯筆記」
      btn('note').textContent = canWriteNotes() ? (covered ? '寫筆記' : '劃線並寫筆記') : '寫筆記（登入後可用）';
      const all = marksIn({ s: cur.s, e: cur.e });
      const box = $('paraActMarks');
      box.hidden = !all.length;
      box.innerHTML = all.map(({ h }) => {
        const noted = hasNote(h);
        return `<div class="para-act-mark"><p>劃線：「${escHtml(brief(h.q, 24))}」</p>`
          + (noted ? `<p class="para-act-note" data-no-t2s>筆記：${escHtml(h.n)}</p>` : '')
          + (noted && canWriteNotes() ? `<button type="button" data-note-open="${escHtml(h.id)}">編輯筆記</button>` : '')
          + `<button type="button" data-unmark="${escHtml(h.id)}" aria-label="${noted ? '取消劃線，筆記一起刪除' : '取消劃線'}：${escHtml(brief(h.q))}">取消劃線${noted ? '（筆記一起刪除）' : ''}</button></div>`;
      }).join('');
    }

    function openNote(id) {
      const unit = cur && cur.unit;
      close(true);
      openNoteEditor(id, paintedRangeOf(id), { onClose: () => setTimeout(() => focusUnit(unit), 0) });
    }

    function unmark(id) {
      close();
      removeHighlight(id); // 自己會提示「已刪除劃線」並可復原
    }

    /** 劃線；太長時留在對話框裡說明。回傳劃線 id。 */
    function mark() {
      const span = scopeSpan();
      if (span.e - span.s > HL.LIMITS.maxQuote) {
        $('paraActMsg').textContent = `一次最多劃 ${HL.LIMITS.maxQuote} 個字，請先在「範圍」選其中一句`;
        if (cur.sentences.length > 1) $('paraActScope').focus();
        return '';
      }
      const r = scopeRange();
      if (!r) { stale(); return ''; }
      return createHighlightFromRange(r, HL.COLORS[0], { quiet: true }) || '';
    }

    function stale() {
      close();
      showToast('內文剛更新過，請再按一次「這段的動作」', 'info');
    }

    async function copy(text, okMsg) {
      let ok = false;
      try { await navigator.clipboard.writeText(text); ok = true; } catch (_) { ok = fallbackCopy(text); }
      showToast(ok ? okMsg : '複製失敗', ok ? 'success' : 'error');
    }

    function run(act) {
      if (act === 'close') { close(); return; }
      if (act === 'back') { showDict(false); return; }
      if (act === 'dict') { showDict(true); return; }
      if (act === 'share') {
        const url = shareFileUrl(window.location.origin + window.location.pathname, state.currentFile, cur.line);
        close();
        copy(url, `已複製第 ${cur.line} 行分享連結`);
        return;
      }
      if (act === 'mark') {
        const text = cur.text;
        const one = cur.sentences[scopeIndex()];
        if (!mark()) return;
        close();
        later(`已劃線：${brief(one ? text.slice(one.s, one.e) : text)}`);
        return;
      }
      if (act === 'note') {
        if (!canWriteNotes()) { close(true); askLoginForNotes(); return; }
        const span = scopeSpan();
        const covered = marksIn(span).find(m => m.s <= span.s && m.e >= span.e);
        const id = covered ? covered.h.id : mark();
        if (id) openNote(id);
        return;
      }
      const r = scopeRange();
      if (!r) { stale(); return; }
      if (act === 'copy') { close(); copy(r.toString().trim(), '已複製'); return; }
      if (act === 'read') {
        // 要在點擊的同步呼叫內開始：iOS 才准出聲
        const one = scopeIndex() >= 0;
        close(true);
        ttsSetStartMode(one ? 'selection' : 'here');
        const p = one ? ttsStartFromSelection(r) : ttsStartFromLine(cur.line);
        Promise.resolve(p).then(() => ttsFocusPlayer(true));
      }
    }

    // ── 查辭典 ──
    function showDict(show, quiet) {
      $('paraActDict').hidden = !show;
      dlg.querySelector('.para-act-main').hidden = show;
      if (!show) { if (!quiet) dlg.querySelector('[data-act="dict"]').focus(); return; }
      const mine = cur;
      const words = $('paraActWords');
      words.innerHTML = '';
      $('paraActDictMsg').textContent = '正在找這段裡辭典有的詞…';
      $('paraActDictTitle').focus();
      const { s, e } = scopeSpan();
      const text = cur.idx.text.slice(s, e);
      Promise.resolve(ensureDictHeadwords()).then(() => {
        if (cur !== mine || $('paraActDict').hidden) return;
        const list = findDictWords(text, state.dictIndex && state.dictIndex.sorted);
        $('paraActDictMsg').textContent = list.length ? `這段裡有 ${list.length} 個詞可以查` : '沒有找到辭典有的詞，請自己輸入';
        words.innerHTML = list.map(w => `<button type="button" data-word="${escHtml(w)}">${escHtml(w)}</button>`).join('');
      });
    }

    async function lookup(word) {
      const unit = cur && cur.unit;
      close(true);
      state.dictionaryEnabled = true;
      setDictReturnFocus(() => focusUnit(unit)); // 關掉辭典時回到這一段
      toggleDictSidebar(true);
      await ensureDictHeadwords();
      await lookupDictWord(word);
      const items = document.querySelectorAll('#dictResults .dict-result-item');
      const target = items[0] || $('dictSearchInput');
      if (target) target.focus({ preventScroll: true });
      later(items.length ? `「${word}」找到 ${items.length} 個詞條` : `辭典沒有「${word}」`);
    }

    function setup() {
      const body = $('markdownBody');
      if (!body) return;
      body.addEventListener('click', (e) => {
        const b = e.target.closest('.para-act-btn, .para-note-hint');
        if (!b) return;
        e.preventDefault();
        e.stopPropagation();
        const unit = unitOfBtn.get(b);
        const ids = (b.getAttribute('data-notes') || '').split(' ').filter(Boolean);
        if (ids.length === 1 && canWriteNotes()) { cur = { unit }; openNote(ids[0]); } else open(unit);
      });
      const t = $('paraActToggle');
      if (t) {
        t.addEventListener('click', () => {
          setEnabled(!on);
          a11yAnnounce(on ? '已打開，每一段後面都有「這段的動作」按鈕' : '已關閉「這段的動作」按鈕');
        });
      }
      const c = $('settingParaActions');
      if (c) c.addEventListener('change', () => setEnabled(c.checked));
      window.addEventListener('storage', (e) => { if (e.key === KEY) setEnabled(e.newValue === 'true', { fromStorage: true }); });
      syncToggles();
      refresh();
    }

    return { setup, refresh, setEnabled, isEnabled: () => on };
  }

  const api = { create, splitSentences, findDictWords };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.MdwParagraphActions = api;
})(typeof window !== 'undefined' ? window : globalThis);
