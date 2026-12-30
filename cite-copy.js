/* ================================================================
   mdWebview — 引用複製（cite-copy.js）

   選字小選單「更多 → 複製（附出處）」打開的面板：選項與輸出格式照 CBETA 線上閱讀的「引用複製」。
     基本設定：經名顯示於前／後、顯示校勘、顯示品名、顯示標點、顯示段落
     經文位置：使用書目格式（CBETA 2026.R3, T39, no. 1800, p. 968a7-15）／使用行首資訊（T39n1800_p0968a07 ~ …）
     校勘排列：置於一行／分行羅列
   另加一項「附本站連結」（舊版的複製就有連結）。選項記在 localStorage。

   頁欄行、校勘、品名由 POST /api/cite 查（lib/cbeta-cite.js）。不是 CBETA 收錄的檔案改用本站行號，
   並收起用不到的選項；查不到位置時只寫冊數與經號，不編造頁碼。

   上半部是純函式（Node 測試直接 require），下半部由 app.js 以 create(host) 建立：
     host.$(id)、host.showToast(msg, type)、host.fallbackCopy(text)
   ================================================================ */
(function (root) {
  'use strict';

  const STORAGE = 'mdWebview-cite-options';
  const DEFAULTS = { title: 'before', notes: true, pin: true, punc: true, para: false, loc: 'book', noteLayout: 'one', link: true };
  const CHOICES = { title: ['before', 'after'], loc: ['book', 'line'], noteLayout: ['one', 'lines'] };
  // 「顯示標點」關掉時去掉的符號：CBETA 的清單，加上本站經文會用到的彎引號與破折號。
  // 方括號留著：組字式 [口*睘] 要靠它
  const PUNC = /[()（），。！…⋯、「」『』.,》《：；？?!　─—︰〉〈．－～＼｡“”‘’·]/u;
  const WORD = /[\p{L}\p{N}]/u;
  const TEXT_MAX = 6000;

  // ───────────── 純函式 ─────────────

  function normalizeOptions(o) {
    const src = o && typeof o === 'object' ? o : {};
    const out = {};
    for (const k of Object.keys(DEFAULTS)) {
      if (CHOICES[k]) out[k] = CHOICES[k].includes(src[k]) ? src[k] : DEFAULTS[k];
      else out[k] = typeof src[k] === 'boolean' ? src[k] : DEFAULTS[k];
    }
    return out;
  }

  /** 書名號裡的字；沒有書名號就是整串。 */
  function innerTitle(s) {
    const m = /《(.+)》/.exec(s);
    return (m ? m[1] : s).trim();
  }

  /** 檔名裡的經名：「T1800《請觀音經疏》」→「請觀音經疏」；沒有書名號就是整個檔名。 */
  function titleOfFile(name) {
    const base = String(name || '').replace(/^internal:/, '').split('/').pop().replace(/(?:\.md|\.page\.html)$/i, '');
    return innerTitle(base);
  }

  /** 選取的字依選項整理：插入校勘標記、去標點、併成一行或保留段落。 */
  function formatText(text, opts, notes) {
    const marks = opts.notes && notes ? notes : [];
    let out = '', at = 0, k = 0;
    for (const ch of String(text || '').trim()) {
      if (ch === '\r') continue;
      if (ch === '\n') { if (opts.para) out += ch; continue; }
      if (WORD.test(ch)) {
        while (k < marks.length && marks[k].at <= at) out += marks[k++].mark;
        at += ch.length;
      } else if (!opts.punc && (PUNC.test(ch) || /\s/.test(ch))) continue;
      out += ch;
    }
    while (k < marks.length) out += marks[k++].mark;
    return opts.para ? out.replace(/[ \t]+\n/g, '\n').replace(/\n{2,}/g, '\n') : out;
  }

  /** 括號裡的出處。 */
  function locationText(d, opts) {
    const c = d.cbeta;
    if (!c) return [d.draft ? '內部測試稿' : '', d.line ? `第 ${d.line} 行` : ''].filter(Boolean).join('，');
    if (d.found && opts.loc === 'line') return d.lineHead + (d.altLine || '');
    const head = ['CBETA' + (c.version ? ' ' + c.version : ''), c.vol, 'no. ' + c.no].filter(Boolean).join(', ');
    return d.found ? `${head}, ${d.pages}${d.altBook || ''}` : head;
  }

  /**
   * 整段引用。
   * @param {object} d  { text, fileTitle, line, url, draft（內部測試文章）, cbeta, found, pages, lineHead, pin, heading, notes }
   */
  function buildCitation(d, options) {
    const opts = normalizeOptions(options);
    const c = d.cbeta;
    const title = (c && c.title) || d.fileTitle || '';
    const pin = c ? d.pin : d.heading;
    const source = (title ? `《${title}》` : '') + (c && c.juan ? `卷${c.juan}` : '') + (opts.pin && pin && pin !== title ? `〈${pin}〉` : '');
    const quote = `「${formatText(d.text, opts, d.notes)}」`;
    const loc = locationText(d, opts);
    const list = opts.notes && d.notes ? d.notes.map(n => `${n.label} ${n.text}`.trim()) : [];
    const notes = !list.length ? '' : opts.noteLayout === 'lines' ? '\n' + list.join('\n') : list.join('　');
    return (opts.title === 'after' ? quote + source : (source ? source + '：' : '') + quote)
      + (loc ? `(${loc})` : '') + notes + (opts.link && d.url ? '\n' + d.url : '');
  }

  // ───────────── 面板 ─────────────

  function create(host) {
    const { $, showToast, fallbackCopy } = host;
    let el = null, returnFocus = null, cur = null, seq = 0, abort = null;
    let opts = load();

    function load() { try { return normalizeOptions(JSON.parse(localStorage.getItem(STORAGE))); } catch (_) { return normalizeOptions(null); } }
    function save() { try { localStorage.setItem(STORAGE, JSON.stringify(opts)); } catch (_) { /* 無痕模式 */ } }

    const radio = (key, value, label) => `<label class="cite-opt"><input type="radio" name="cite-${key}" data-cite="${key}" value="${value}"><span>${label}</span></label>`;
    const check = (key, label) => `<label class="cite-opt" data-cite-row="${key}"><input type="checkbox" data-cite="${key}"><span>${label}</span></label>`;

    function build() {
      el = document.createElement('div');
      el.className = 'modal-overlay cite-overlay';
      el.id = 'citeOverlay';
      el.setAttribute('role', 'dialog');
      el.setAttribute('aria-modal', 'true');
      el.setAttribute('aria-labelledby', 'citeTitle');
      el.style.display = 'none';
      el.innerHTML = `<div class="modal-card cite-card">
        <div class="modal-header"><h2 id="citeTitle">引用複製</h2>
          <button type="button" class="modal-close-btn" data-cite-close aria-label="關閉引用複製" title="關閉（Esc）"><svg width="14" height="14" viewBox="0 0 16 16" fill="currentColor" aria-hidden="true"><path d="M3.72 3.72a.75.75 0 011.06 0L8 6.94l3.22-3.22a.75.75 0 111.06 1.06L9.06 8l3.22 3.22a.75.75 0 11-1.06 1.06L8 9.06l-3.22 3.22a.75.75 0 01-1.06-1.06L6.94 8 3.72 4.78a.75.75 0 010-1.06z"/></svg></button>
        </div>
        <div class="cite-preview" id="citePreview" tabindex="0" role="region" aria-label="引用預覽" data-no-t2s></div>
        <p class="cite-status" id="citeStatus" role="status"></p>
        <div class="cite-options">
          <fieldset><legend>基本設定</legend><div class="cite-row">${radio('title', 'before', '經名顯示於前')}${radio('title', 'after', '經名顯示於後')}</div>
            <div class="cite-row">${check('notes', '顯示校勘')}${check('pin', '顯示品名')}${check('punc', '顯示標點')}${check('para', '顯示段落')}${check('link', '附本站連結')}</div></fieldset>
          <fieldset data-cite-row="loc"><legend>經文位置</legend><div class="cite-row">${radio('loc', 'book', '使用書目格式')}${radio('loc', 'line', '使用行首資訊')}</div></fieldset>
          <fieldset data-cite-row="noteLayout"><legend>校勘排列</legend><div class="cite-row">${radio('noteLayout', 'one', '置於一行')}${radio('noteLayout', 'lines', '分行羅列')}</div></fieldset>
        </div>
        <button type="button" class="modal-btn submit-btn cite-copy" id="citeCopyBtn">複製到剪貼簿</button>
      </div>`;
      document.body.appendChild(el);
      el.addEventListener('click', (e) => { if (e.target === el || e.target.closest('[data-cite-close]')) close(); });
      el.addEventListener('change', (e) => {
        const k = e.target.dataset && e.target.dataset.cite;
        if (!k) return;
        opts[k] = e.target.type === 'checkbox' ? e.target.checked : e.target.value;
        save();
        render();
      });
      el.addEventListener('keydown', (e) => {
        if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); close(); return; }
        if (e.key !== 'Tab') return;
        const items = [...el.querySelectorAll('button, input, [tabindex="0"]')].filter(x => !x.disabled && x.getClientRects().length);
        const first = items[0], last = items[items.length - 1];
        if (e.shiftKey && document.activeElement === first) { e.preventDefault(); last.focus(); }
        else if (!e.shiftKey && document.activeElement === last) { e.preventDefault(); first.focus(); }
      });
      $('citeCopyBtn').addEventListener('click', copy);
    }

    function render() {
      if (!cur || !el) return;
      el.querySelectorAll('[data-cite]').forEach(i => {
        if (i.type === 'checkbox') i.checked = opts[i.dataset.cite]; else i.checked = opts[i.dataset.cite] === i.value;
      });
      const d = cur.data;
      const known = !cur.loading;
      const show = (key, on) => { el.querySelector(`[data-cite-row="${key}"]`).hidden = !on; };
      const isCbeta = !known || !!d.cbeta;
      show('notes', isCbeta);
      show('loc', isCbeta);
      show('noteLayout', isCbeta && opts.notes);
      el.querySelector('[data-cite-row="link"]').hidden = !d.url;
      $('citePreview').textContent = cur.loading ? `「${formatText(d.text, opts, null)}」` : buildCitation(d, opts);
      $('citePreview').classList.toggle('is-loading', cur.loading);
      $('citeCopyBtn').disabled = cur.loading;
      $('citeStatus').textContent = cur.loading ? '正在查 CBETA 的頁欄行與校勘……' : cur.status;
    }

    function statusOf(d) {
      if (cur.error) return cur.error;
      if (d.draft) return '這一篇是內部測試文章，出處會註明「內部測試稿」；連結只有內測人員打得開。';
      if (d.page) return '這一篇是互動網頁，沒有行號，出處用篇名與所在的標題。';
      if (!d.cbeta) return '這一篇不是 CBETA 收錄的經文，出處用本站行號。';
      if (d.offline) return '目前連不上 CBETA，出處只有冊數與經號，沒有頁欄行與校勘。稍後再試可補上。';
      if (!d.found) return '在 CBETA 找不到完全對應的經文，出處只有冊數與經號。';
      if (!d.exact) return '選取的字與 CBETA 略有不同，頁欄行請核對一次。';
      return d.notes.length ? '' : '這段經文沒有校勘。';
    }

    /** @param {object} s { file, line, text（畫面上的字）, original（繁體原文）, pre, url, convert(字)：簡體顯示時逐字轉換,
     *   local：{ title, heading, draft, page } 互動網頁與內部測試文章，不問伺服器（檔名與選取的字都不送出去） } */
    async function open(s) {
      if (!el) build();
      const mine = ++seq;
      if (abort) abort.abort();
      abort = new AbortController();
      const conv = s.convert || (x => x);
      returnFocus = document.activeElement;
      const base = { text: s.text, fileTitle: conv(titleOfFile(s.file)), line: s.line, url: s.url, cbeta: null, found: false, notes: [], heading: '' };
      const local = s.local;
      if (local) {
        if (local.title) base.fileTitle = conv(innerTitle(local.title));
        Object.assign(base, { heading: conv(local.heading || ''), draft: !!local.draft, page: !!local.page });
      }
      cur = { loading: true, status: '', error: '', data: base };
      render();
      el.style.display = 'flex';
      setTimeout(() => { if (mine === seq) el.querySelector('[data-cite-close]').focus({ preventScroll: true }); }, 30);
      const timer = setTimeout(() => abort && mine === seq && abort.abort(), 25000);
      let got = null, error = '';
      try {
        if (local) got = {};
        else if (s.original.length > TEXT_MAX) error = `選取超過 ${TEXT_MAX} 字，沒有查頁欄行與校勘。`;
        else {
          const res = await fetch('/api/cite', {
            method: 'POST', credentials: 'same-origin', headers: { 'Content-Type': 'application/json' }, signal: abort.signal,
            body: JSON.stringify({ path: s.file, line: s.line, text: s.original, pre: s.pre || '' })
          });
          if (res.ok) got = await res.json();
          else error = res.status === 429 ? '查詢太頻繁，這次用本站行號；請稍後再試。' : '查不到 CBETA 出處，這次用本站行號。';
        }
      } catch (_) { error = '網路連線失敗，這次用本站行號。'; }
      clearTimeout(timer);
      if (mine !== seq) return;       // 已關掉或又開了另一段
      const d = Object.assign({}, base, got || {});
      if (d.cbeta) d.cbeta = Object.assign({}, d.cbeta, { title: conv(d.cbeta.title || '') });
      d.pin = conv(d.pin || '');
      d.heading = conv(d.heading || '');
      d.notes = (d.notes || []).map(n => Object.assign({}, n, { text: conv(n.text) }));
      cur = { loading: false, error, status: '', data: d };
      cur.status = statusOf(d);
      render();
    }

    function close() {
      if (!el || el.style.display === 'none') return;
      seq++;
      if (abort) abort.abort();
      el.style.display = 'none';
      cur = null;
      if (returnFocus && returnFocus.focus && returnFocus !== document.body && returnFocus.getClientRects().length) returnFocus.focus({ preventScroll: true });
    }

    function copy() {
      if (!cur || cur.loading) return;
      const text = buildCitation(cur.data, opts);
      const ok = () => { close(); showToast('已複製經文與出處', 'success'); };
      const other = () => { if (fallbackCopy(text)) ok(); else showToast('❌ 複製失敗，可在預覽框選字後自行複製', 'error'); };
      if (navigator.clipboard && navigator.clipboard.writeText) navigator.clipboard.writeText(text).then(ok, other);
      else other();
    }

    return { openCite: open, closeCite: close };
  }

  /** 選取處前面的字（約 40 字），讓伺服器分辨同一行裡重複的句子。read(range) 取範圍文字。 */
  function textBefore(range, container, read) {
    const node = range.startContainer.nodeType === 1 ? range.startContainer : range.startContainer.parentElement;
    let block = node;
    while (block && block.parentElement && block.parentElement !== container) block = block.parentElement;
    if (!block || !container.contains(block)) return '';
    for (let i = 0; i < 4 && block.previousElementSibling; i++) block = block.previousElementSibling;
    try {
      const r = document.createRange();
      r.setStart(block, 0);
      r.setEnd(range.startContainer, range.startOffset);
      return read(r).slice(-120);
    } catch (_) { return ''; }
  }

  const api = { create, buildCitation, formatText, locationText, normalizeOptions, titleOfFile, textBefore, DEFAULTS };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.MdwCiteCopy = api;
})(typeof window !== 'undefined' ? window : globalThis);
