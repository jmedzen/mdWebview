/* ================================================================
   mdWebview — 全文搜尋結果頁的「辭典詞條」（search-dict.js）

   2026-12-23 使用者要求：全文搜尋的結果也列出辭典的模糊結果（詞條名稱裡含有搜尋的字），
   每部辭典最多五條。放在經文結果上方自成一段，不混進經文的處數與排序；可收合（記在本機）。
   資料：/api/dict-hits（lib/dict-hits.js）。獨立載入，經文結果不等它；沒有符合就不出現。
   點一條：右側辭典面板打開釋義，「‹ 查詢結果」是同一個詞的模糊清單；結果頁不關。
   辭典面板裡沒勾選的辭典不列，次序也照面板。

   search-view.js 畫結果頁時呼叫 fill()。純函式 pickDicts、sectionHtml 不碰 DOM，Node 測試可直接 require。
   ================================================================ */
(function (root) {
  'use strict';

  const SHUT_KEY = 'mdWebview-srp-dict-shut';
  const CACHE_MAX = 50;

  function esc(s) {
    return String(s == null ? '' : s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  }

  /** 依辭典面板的勾選（selected：路徑陣列，null＝全部）與排序（order：路徑陣列）挑辭典。 */
  function pickDicts(data, selected, order) {
    const all = (data && Array.isArray(data.dicts)) ? data.dicts : [];
    const list = selected ? all.filter(d => selected.includes(d.path)) : all.slice();
    const rank = p => { const i = (order || []).indexOf(p); return i < 0 ? Infinity : i; };
    return list.map((d, i) => ({ d, i, r: rank(d.path) }))
      .sort((a, b) => (a.r === b.r ? a.i - b.i : a.r - b.r)).map(x => x.d);
  }

  /** 整段 HTML；沒有符合的詞條回傳空字串。hil：把詞條名裡的搜尋字標亮（要回傳已跳脫的 HTML）。 */
  function sectionHtml(dicts, { shut = false, hil = esc, caret = '' } = {}) {
    const total = dicts.reduce((n, d) => n + d.total, 0);
    if (!total) return '';
    const groups = dicts.map(d => {
      const attrs = it => `data-srp-dict-item data-file="${esc(d.path)}" data-entry="${esc(it.ei)}" data-line="${esc(it.line)}" data-headword="${esc(it.headword)}"`;
      const exact = d.items.filter(it => it.exact).map(it =>
        `<button type="button" class="srp-dict-exact" ${attrs(it)}><b>${hil(it.headword)}</b>${it.excerpt ? `<span class="srp-dict-def">${esc(it.excerpt)}</span>` : ''}</button>`).join('');
      const rest = d.items.filter(it => !it.exact).map(it =>
        `<button type="button" class="srp-dict-word" ${attrs(it)}>${hil(it.headword)}</button>`).join('');
      return `<div class="srp-dict-g" role="group" aria-label="${esc(d.name)}，${d.total} 條">
        <div class="srp-dict-name">${esc(d.name)}<span class="srp-dict-n">${d.total.toLocaleString()} 條</span></div>
        <div class="srp-dict-items">${exact}${rest ? `<div class="srp-dict-words">${rest}</div>` : ''}</div>
      </div>`;
    }).join('');
    return `<div class="srp-dict-h">
        <button type="button" class="srp-gtog" data-srp-dict-toggle aria-expanded="${shut ? 'false' : 'true'}" aria-controls="srpDictBody" aria-label="${shut ? '展開' : '收合'}辭典詞條">${caret}</button>
        <h2 class="srp-gt">辭典詞條</h2>
        <span class="srp-dict-n">${total.toLocaleString()} 條</span>
        <button type="button" class="srp-gopen" data-srp-dict-all>在辭典看全部 ›</button>
      </div>
      <div class="srp-dict-body" id="srpDictBody"${shut ? ' hidden' : ''}>${groups}</div>`;
  }

  /**
   * host：{ $, state, storage, caret, setDictView, toggleDictSidebar, syncDictSearchClear, runDictSearch, openDictResultItem, dictPrefs }
   * dictPrefs()：{ selected, order }，辭典面板存的勾選與排序。
   */
  function create(host) {
    const { $, state, storage } = host;
    const cache = new Map();
    let ctl = null;

    function render(el, data, hil) {
      const prefs = host.dictPrefs();
      const shut = storage.get(SHUT_KEY, '0') === '1';
      const html = sectionHtml(pickDicts(data, prefs.selected, prefs.order), { shut, hil, caret: host.caret });
      el.innerHTML = html;
      el.hidden = !html;
      el.classList.toggle('shut', shut);
      el.dataset.q = data.q || '';
    }

    /** 結果頁畫好外框後呼叫。data：/api/search 的回應（用 query、variants）。 */
    function fill(el, data, hil) {
      if (ctl) { ctl.abort(); ctl = null; }
      const q = String((data && data.query) || '').trim();
      if (!el || !q || !state.dictionaryEnabled) return;
      if (!el.dataset.wired) { el.dataset.wired = '1'; el.addEventListener('click', onClick); }
      const key = `${data.variants ? 1 : 0}:${q}`;
      if (cache.has(key)) { render(el, cache.get(key), hil); return; }
      const my = ctl = new AbortController();
      fetch(`/api/dict-hits?q=${encodeURIComponent(q)}&variants=${data.variants ? 1 : 0}`, { signal: my.signal, credentials: 'same-origin' })
        .then(r => { if (!r.ok) throw new Error('HTTP ' + r.status); return r.json(); })
        .then(d => {
          cache.set(key, d);
          if (cache.size > CACHE_MAX) cache.delete(cache.keys().next().value);
          if (my === ctl && el.isConnected) render(el, d, hil);
        })
        .catch(err => { if (err.name !== 'AbortError') console.warn('[search-dict] 辭典詞條載入失敗', err); });
    }

    /** 打開辭典面板，以「模糊」列出 q 的全部詞條。 */
    async function showInPanel(q) {
      const input = $('dictSearchInput');
      if (input) input.value = q;
      host.syncDictSearchClear();
      if (state.dictMode !== 'fuzzy') {
        state.dictMode = 'fuzzy';
        state.dictFulltextCache = null;
        document.querySelectorAll('#dictTabs .dict-tab').forEach(t => {
          const on = t.getAttribute('data-mode') === 'fuzzy';
          t.classList.toggle('active', on);
          t.setAttribute('aria-pressed', String(on));
        });
      }
      if (!state.dictSidebarOpen) host.toggleDictSidebar(true);
      host.setDictView('results');
      await host.runDictSearch(q);
      const box = $('dictResults');
      if (box) box.scrollTop = 0;
    }

    async function onClick(e) {
      const el = e.currentTarget;
      const t = e.target.closest('[data-srp-dict-item],[data-srp-dict-all],[data-srp-dict-toggle]');
      if (!t) return;
      if (t.hasAttribute('data-srp-dict-toggle')) {
        const shut = !el.classList.contains('shut');
        storage.set(SHUT_KEY, shut ? '1' : '0');
        el.classList.toggle('shut', shut);
        t.setAttribute('aria-expanded', String(!shut));
        t.setAttribute('aria-label', `${shut ? '展開' : '收合'}辭典詞條`);
        el.querySelector('.srp-dict-body').hidden = shut;
        return;
      }
      await showInPanel(el.dataset.q);
      if (t.hasAttribute('data-srp-dict-item')) host.openDictResultItem(t);
    }

    return { fill };
  }

  if (typeof module !== 'undefined' && module.exports) module.exports = { pickDicts, sectionHtml };
  if (typeof document !== 'undefined') root.MdwSearchDict = { create, pickDicts, sectionHtml };
})(typeof window !== 'undefined' ? window : globalThis);
