/* ================================================================
   mdWebview — 名相小卡（term-card.js）

   UI/UX 報告第 6 項（2026-12-20）：選一個詞（手機長按、桌機雙擊）時，選字小選單上方直接
   顯示辭典釋義開頭與佛門讀音（/api/term-card，lib/term-card.js），不用打開辭典面板、
   不離開正文；「看全文」才打開辭典。查不到就不顯示，選字小選單照舊。

   app.js 的選字小選單在出現時呼叫 update()，收起或換成「已劃線」模式時呼叫 clear()。
   純函式（shouldLookup、cardHtml）不碰 DOM，Node 測試可直接 require。
   ================================================================ */
(function (root) {
  'use strict';

  const MAX_CHARS = 16;
  const CACHE_MAX = 200;
  const EDGE = /^[「『（("“'‘【《〈`*=_~#\s]+|[」』）)"”'’】》〉`*=_~#\s，、。；：！？!?.,;:]+$/g;

  function esc(s) {
    return String(s == null ? '' : s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  }

  /** 選取的字要不要查：去掉頭尾標點後 1–16 字、含漢字。回傳要查的字串或空字串。 */
  function shouldLookup(text) {
    const t = String(text || '').replace(EDGE, '').trim();
    if (!t || Array.from(t).length > MAX_CHARS || /\s/.test(t)) return '';
    return /[\u3400-\u9fff\u{20000}-\u{3134f}]/u.test(t) ? t : '';
  }

  /** 小卡內容；沒有辭典也沒有讀音時回傳空字串。 */
  function cardHtml(data) {
    if (!data) return '';
    const dict = Array.isArray(data.dict) ? data.dict : [];
    const rd = Array.isArray(data.readings) ? data.readings : [];
    if (!dict.length && !rd.length) return '';
    const d = dict[0];
    let html = '<div class="sel-term-head">';
    if (d) html += `<b class="sel-term-word">${esc(d.headword)}</b>`;
    html += rd.map(r => `<span class="sel-term-rd" title="${esc(r.source ? `讀音依據：${r.source}` : '讀音')}">${d && r.word === d.headword ? '' : `${esc(r.word)} `}<span class="sel-term-zy">${esc(r.reading)}</span></span>`).join('');
    html += '</div>';
    if (d && d.excerpt) html += `<div class="sel-term-def">${esc(d.excerpt)}</div>`;
    if (d) html += `<div class="sel-term-foot"><span class="sel-term-src">${esc(d.dictName)}${dict.length > 1 ? ` 等 ${dict.length} 部` : ''}</span><button type="button" class="sel-term-open">看全文</button></div>`;
    return html;
  }

  if (typeof document === 'undefined') {
    if (typeof module !== 'undefined' && module.exports) module.exports = { shouldLookup, cardHtml, MAX_CHARS };
    return;
  }

  const cache = new Map();
  let ctl = null;
  let seq = 0;

  function slot(popup) {
    let el = popup.querySelector('.sel-term');
    if (!el) {
      el = document.createElement('div');
      el.className = 'sel-term';
      el.setAttribute('role', 'note');
      el.setAttribute('aria-live', 'polite');
      el.hidden = true;
      popup.prepend(el);
    }
    return el;
  }

  function clear(popup) {
    seq++;
    if (ctl) { try { ctl.abort(); } catch (_) {} ctl = null; }
    const el = popup && popup.querySelector('.sel-term');
    if (el) { el.hidden = true; el.innerHTML = ''; }
    if (popup) popup.classList.remove('has-term');
    if (root.MdwBoneLink) root.MdwBoneLink.hide(popup);
  }

  function render(popup, data, opts) {
    const el = slot(popup);
    const html = cardHtml(data);
    el.innerHTML = html;
    el.hidden = !html;
    popup.classList.toggle('has-term', !!html);
    const open = el.querySelector('.sel-term-open');
    if (open) open.addEventListener('click', () => { if (opts && opts.openDict) opts.openDict(); });
    if (html && opts && opts.reposition) opts.reposition();
  }

  /** 選字小選單出現時呼叫。opts：{ openDict(), reposition() }。 */
  function update(popup, text, opts) {
    if (!popup) return;
    const q = shouldLookup(text);
    clear(popup);
    if (!q) return;
    // 選的是骨名：多一顆「在 3D 骨骼上看這塊骨」（bone-link.js），不必等辭典回應
    if (root.MdwBoneLink && root.MdwBoneLink.showFor(popup, q) && opts && opts.reposition) opts.reposition();
    if (cache.has(q)) { render(popup, cache.get(q), opts); return; }
    const my = ++seq;
    ctl = typeof AbortController === 'function' ? new AbortController() : null;
    fetch(`/api/term-card?q=${encodeURIComponent(q)}`, { signal: ctl ? ctl.signal : undefined, credentials: 'same-origin' })
      .then(r => (r.ok ? r.json() : null))
      .then(data => {
        if (!data) return;
        cache.set(q, data);
        if (cache.size > CACHE_MAX) cache.delete(cache.keys().next().value);
        if (my !== seq || !popup.classList.contains('visible')) return;
        render(popup, data, opts);
      })
      .catch(() => { /* 離線或中斷：不顯示小卡 */ });
  }

  root.MdwTermCard = { update, clear, shouldLookup, cardHtml };
})(typeof window !== 'undefined' ? window : globalThis);
