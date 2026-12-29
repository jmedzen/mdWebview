/* ================================================================
   mdWebview — 心智圖解釋欄（mindmap-explain.js，2026-12-13 新功能）

   使用者選方案 C：心智圖平時框裡只放經文，框下掛「解釋 N 字」標籤；
   想看講解時打開「解釋欄」讀全文（以前是每框塞 600 字，超過「…」）。
   - 桌機、橫向平板：右側欄（可拖左緣調寬度，記在這台裝置）。圖面跟著變窄，不重排。
   - 手機、直向平板：底部抽屜（約半個畫面；拖把手可拉高到全螢幕，往下拉到底就關）。
     打開時把選中的科移到抽屜上方；抽屜底部有「朗讀此科／閱讀此科」，取代原本的動作列。
   - 打開方式：點標籤、動作列「解釋」、鍵盤 E。欄開著時，點別的科、按 [ ] 或方向鍵換科，
     內容跟著換；朗讀時跟著朗讀的科換，並標出正在念的那一段。Esc 關閉，焦點回到那一科。
   - 桌機滑鼠停在末端科上 0.6 秒：先浮出解釋開頭（同註腳預覽），點了才開欄。
     直排心智圖的預覽也直寫，放在該科左邊（左邊放不下才放右邊）。
   - 欄裡選字：心智圖的選字動作列（辭典、複製附出處、到原文）照樣可用（kepan-mindmap.js selInNode）。
   全文來自 /api/kepan/sutra?explain=full（lib/kepan.js explainFull，最多 2 萬字，分段帶行號）；
   字數與開頭來自 explain=count。開關狀態存 localStorage mdw-mindmap-xp-v1。

   由 kepan-mindmap.js 以 create(host) 建立（拆檔規則見 ARCHITECTURE.md §0.1.1）。
   ================================================================ */
(function (root, factory) {
  const api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  else root.MdwMindmapExplain = api;
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';

  const PREFS = 'mdw-mindmap-xp-v1';
  const TIP_DELAY_MS = 600;            // 滑鼠停留多久浮出開頭
  const FOLLOW_IDLE_MS = 8000;         // 讀者自己捲過解釋欄，這段時間內朗讀不搶捲動
  const W_MIN = 300, W_MAX = 760, W_DEF = 420;

  /** 3343 → 「3,343」 */
  function fmtCount(n) { return String(Math.max(0, Math.round(n || 0))).replace(/\B(?=(\d{3})+(?!\d))/g, ','); }
  /** 框下標籤的字：「解釋 3,343 字」（大綱心智圖是「整節」） */
  function badgeText(word, n) { return `${word} ${fmtCount(n)} 字`; }
  /** 朗讀到第 line 行時，解釋欄裡正在念的那一段（paras 依行號排好；不在範圍內回 -1） */
  function paraAt(paras, line) {
    if (!paras || !paras.length || !(line >= paras[0].l)) return -1;
    let k = -1;
    for (let i = 0; i < paras.length; i++) { if (paras[i].l <= line) k = i; else break; }
    return k;
  }
  /** 朗讀正念到第一段經文（at＝起訖行號）：經文前面有講解時，不要把那段講解標成正在念 */
  function inSutra(at, line) { return !!at && line >= at[0] && line <= at[1]; }
  /** 抽屜高度（佔畫布的比例）：拖到太低就關，最高 0.92 */
  /**
   * 停留預覽的位置。橫排：放節點右邊，放不下才放左邊。
   * 直排（2026-12-14 使用者要求）：預覽也直寫，放節點左邊；左邊放不下改右邊，再不行就貼視窗邊。
   * @param {{left:number,right:number,top:number}} r 節點框
   * @returns {{x:number,y:number}}
   */
  function tipPos(r, tw, th, vw, vh, vert) {
    const M = 8, G = 10;
    let x, y = r.top;
    if (vert) {
      x = r.left - tw - G;
      if (x < M) x = r.right + G;
      if (x + tw > vw - M) x = Math.max(M, vw - tw - M);
    } else {
      x = r.right + G;
      if (x + tw > vw - M) x = Math.max(M, r.left - tw - G);
    }
    if (y + th > vh - M) y = Math.max(M, vh - th - M);
    return { x, y };
  }
  /**
   * 停留預覽跟著心智圖縮放（2026-12-14 使用者要求：經文放大了預覽卻還是小小的）。
   * 預覽的字以 100% 時為準，乘上縮放比例；太小看不清、太大蓋滿畫面，夾在 TIP_K_MIN–TIP_K_MAX。
   */
  const TIP_K_MIN = 0.85, TIP_K_MAX = 2;
  function tipScale(z) {
    const k = Number(z) > 0 ? Number(z) : 1;
    return Math.round(Math.min(TIP_K_MAX, Math.max(TIP_K_MIN, k)) * 100) / 100;
  }
  function sheetFrac(h, total) {
    const f = total > 0 ? h / total : 0.56;
    if (f < 0.2) return 0;
    return Math.min(0.92, Math.max(0.3, f));
  }
  const esc = s => String(s == null ? '' : s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

  function readPrefs() { try { return JSON.parse(localStorage.getItem(PREFS)) || {}; } catch (_) { return {}; } }
  function savePrefs(p) { try { localStorage.setItem(PREFS, JSON.stringify(Object.assign(readPrefs(), p))); } catch (_) { /* 記不住也能用 */ } }

  /**
   * @param {Object} host  kepan-mindmap.js 傳進來的工具
   * @param {HTMLElement} host.main      畫布外層（.mm-main），欄放在它裡面
   * @param {HTMLElement} host.root      心智圖對話框（.mm）
   * @param {Function} host.node         id => 科（N[id]）
   * @param {Function} host.file         f => 檔案路徑
   * @param {Function} host.endOf        id => 下一科行號（0＝檔尾）
   * @param {Function} host.title        id => { m, t }（科判字、科名）
   * @param {Function} host.words        () => { u: '科'|'節', text: '經文'|'內文', exp: '解釋'|'整節' }
   * @param {Function} host.sutra        id => 經文（還沒抓到回 undefined）
   * @param {Function} host.needSutra    id => void，抓經文（抓到後會再呼叫 refresh）
   * @param {Function} host.payload      () => 目前資料（換篇時丟掉舊的回應）
   * @param {Function} host.step         dir => void，上一科／下一科
   * @param {Function} host.read         id => void，閱讀此科（離開心智圖）
   * @param {Function} host.speak        id => void；host.canSpeak id => boolean
   * @param {Function} host.layout       ({ open, sheet, h }) => void，欄開關或大小變了：重新放置畫面
   * @param {Function} host.focusNode    () => void，焦點回到選取的科
   */
  function create(host) {
    const S = { open: false, id: 0, sheet: false, data: new Map(), pending: new Map(), tts: null, userScrollAt: 0, hl: -1 };
    const el = document.createElement('aside');
    el.className = 'mm-xp';
    el.id = 'mmXp';
    el.hidden = true;
    el.setAttribute('role', 'complementary');
    el.setAttribute('aria-labelledby', 'mmXpT');
    el.innerHTML = `
      <div class="mm-xp-edge" id="mmXpEdge" aria-hidden="true"></div>
      <div class="mm-xp-grab" id="mmXpGrab" aria-hidden="true"><i></i></div>
      <div class="mm-xp-hd">
        <span class="mm-m" id="mmXpM"></span><h3 class="mm-xp-t" id="mmXpT"></h3><span class="mm-xp-n" id="mmXpN"></span>
        <span class="mm-xp-nav">
          <button type="button" class="mm-btn" id="mmXpPrev" aria-label="上一科" title="上一科（[）">‹</button><button type="button" class="mm-btn" id="mmXpNext" aria-label="下一科" title="下一科（]）">›</button><button type="button" class="mm-btn" id="mmXpClose" aria-label="關閉解釋欄" title="關閉（Esc）">✕</button>
        </span>
      </div>
      <div class="mm-xp-body" id="mmXpBody" tabindex="0" role="region">
        <p class="mm-xp-lab" id="mmXpSutLab">經文</p>
        <p class="mm-xp-note" id="mmXpNote" hidden></p>
        <div class="mm-xp-sut" id="mmXpSut"></div>
        <p class="mm-xp-lab" id="mmXpXLab">解釋</p>
        <div class="mm-xp-x" id="mmXpX"></div>
        <p class="mm-xp-more" id="mmXpMore" hidden></p>
      </div>
      <div class="mm-xp-ft">
        <button type="button" class="mm-btn" id="mmXpSpeak">朗讀此科</button>
        <button type="button" class="mm-btn mm-pri" id="mmXpRead">閱讀此科</button>
      </div>`;
    host.main.appendChild(el);
    const tip = document.createElement('div');
    tip.className = 'mm-xtip';
    tip.id = 'mmXtip';
    tip.setAttribute('role', 'tooltip');
    tip.hidden = true;
    host.root.appendChild(tip);
    const $ = id => el.querySelector('#' + id);

    const useSheet = () => window.matchMedia('(max-width: 768px), (pointer: coarse) and (orientation: portrait)').matches;
    const key = id => { const n = host.node(id); return n ? `${n.f}:${n.l}` : ''; };

    function width() { const w = readPrefs().w; return w >= W_MIN && w <= W_MAX ? w : W_DEF; }
    function sheetH() { return Math.round(host.main.clientHeight * (readPrefs().h || 0.56)); }
    function applySize() {
      if (S.sheet) { el.style.width = ''; el.style.height = sheetH() + 'px'; }
      else { el.style.height = ''; el.style.width = width() + 'px'; }
      host.root.style.setProperty('--mm-xp-h', S.open && S.sheet ? el.offsetHeight + 'px' : '0px');
    }
    function notifyLayout() { host.layout({ open: S.open, sheet: S.sheet, h: S.open && S.sheet ? el.offsetHeight : 0 }); }

    /** 解釋全文：同一科只抓一次 */
    function load(id) {
      const n = host.node(id), k = key(id);
      if (!n || n.f < 0 || !n.l) return Promise.resolve(null);
      if (S.data.has(k)) return Promise.resolve(S.data.get(k));
      if (S.pending.has(k)) return S.pending.get(k);
      const payload = host.payload();
      const p = fetch(`/api/kepan/sutra?path=${encodeURIComponent(host.file(n.f))}&lines=${n.l}&explain=full&ends=${host.endOf(id) || 0}`)
        .then(r => (r.ok ? r.json() : null)).catch(() => null)
        .then(j => {
          S.pending.delete(k);
          if (payload !== host.payload()) return null;
          const d = j && Array.isArray(j.paras) ? { paras: j.paras, n: j.n || 0, cut: !!j.cut, first: typeof j.first === 'string' ? j.first : undefined, note: j.note || '', at: j.at } : null;
          if (d) S.data.set(k, d);
          return d;
        });
      S.pending.set(k, p);
      return p;
    }

    function paintSutra() {
      // 解釋欄照原文順序：上方「經文」放第一段（緊接著的幾段都在內），後面被講解隔開的經文段夾在解釋中間（.mm-xp-q）
      // 經文前面的括號附註（「（『當知是人』下）」）用小字放在經文上面，不算經文也不算解釋（.mm-xp-note）
      const d = S.data.get(key(S.id));
      const t = d && d.first !== undefined ? d.first : host.sutra(S.id), w = host.words();
      const box = $('mmXpSut');
      $('mmXpSutLab').textContent = w.text;
      $('mmXpNote').textContent = (d && d.note) || '';
      $('mmXpNote').hidden = !(d && d.note);
      if (t === undefined) { host.needSutra(S.id); box.textContent = '…'; return; }
      box.textContent = t;
      box.hidden = $('mmXpSutLab').hidden = !t;
    }
    function paint() {
      const id = S.id, n = host.node(id);
      if (!n) return;
      const w = host.words(), h = host.title(id);
      el.dataset.id = String(id);
      el.style.setProperty('--c', host.color(id));
      $('mmXpM').textContent = h.m || '';
      $('mmXpM').hidden = !h.m;
      $('mmXpT').textContent = h.t;
      $('mmXpPrev').setAttribute('aria-label', `上一${w.u}`); $('mmXpPrev').title = `上一${w.u}（[）`;
      $('mmXpNext').setAttribute('aria-label', `下一${w.u}`); $('mmXpNext').title = `下一${w.u}（]）`;
      $('mmXpClose').setAttribute('aria-label', `關閉${w.exp}欄`);
      el.setAttribute('aria-label', `${w.exp}：${h.m ? h.m + ' ' : ''}${h.t}`);
      $('mmXpBody').setAttribute('aria-label', `${w.exp}全文：${h.m ? h.m + ' ' : ''}${h.t}`);
      $('mmXpRead').textContent = `閱讀此${w.u}`;
      $('mmXpSpeak').textContent = `朗讀此${w.u}`;
      $('mmXpSpeak').hidden = !host.canSpeak(id);
      $('mmXpXLab').textContent = w.exp;
      paintSutra();
      const k = key(id), d = S.data.get(k);
      const x = $('mmXpX'), more = $('mmXpMore');
      S.hl = -1;
      if (!d) {
        $('mmXpN').textContent = '';
        x.innerHTML = '<p class="mm-xp-wait">載入中…</p>';
        more.hidden = true;
        load(id).then(r => { if (S.open && S.id === id) { if (r) paint(); else x.innerHTML = '<p class="mm-xp-wait">讀取失敗，請稍後再試</p>'; } });
        return;
      }
      $('mmXpN').textContent = d.n ? badgeText(w.exp, d.n) : '';
      x.innerHTML = d.paras.length
        ? d.paras.map((p, i) => `<p${p.q ? ' class="mm-xp-q"' : ''} data-l="${p.l}" data-i="${i}">${esc(p.t)}</p>`).join('')
        : `<p class="mm-xp-wait">這一${w.u}沒有${w.exp}</p>`;
      more.hidden = !d.cut;
      if (d.cut) more.innerHTML = `以下還有 ${fmtCount(d.n - d.paras.reduce((a, p) => a + (p.q ? 0 : (p.t.match(/[^\s　]/g) || []).length), 0))} 字，請按「<a href="#" data-xp-read>閱讀此${w.u}</a>」看全文`;
      syncTts(true);
    }

    /**
     * 換科時只播報科名與字數，不把整段解釋放進 aria-live（以前每換一科 VoiceOver 就自動念完幾百字，VoiceOver 審計 2026-12-18 S5）。
     * 全文讓使用者自己進解釋欄讀（按 E 或「解釋」鈕會把焦點移進去）。
     */
    function announce(id) {
      const live = document.getElementById('a11yLive');
      if (!live) return;
      const w = host.words(), h = host.title(id), d = S.data.get(key(id));
      const msg = `${w.exp}：${h.m ? h.m + ' ' : ''}${h.t}${d && d.n ? `，約 ${fmtCount(d.n)} 字` : ''}`;
      live.textContent = '';
      setTimeout(() => { live.textContent = msg; }, 30);
    }
    function show(id, opts) {
      if (!id || !host.node(id)) return;
      const changed = id !== S.id;
      S.id = id;
      if (!S.open) return;
      paint();
      if (changed && !(opts && opts.quiet)) announce(id);
      if (changed && !(opts && opts.keepScroll)) $('mmXpBody').scrollTop = 0;
    }
    function open(id, opts) {
      hideTip();
      const wasOpen = S.open;
      S.sheet = useSheet();
      S.open = true;
      el.classList.toggle('is-sheet', S.sheet);
      host.root.classList.toggle('mm-xp-on', true);
      host.root.classList.toggle('mm-xp-sheet', S.sheet);
      el.hidden = false;
      applySize();
      savePrefs({ open: true });
      S.id = 0;
      show(id);
      if (!wasOpen) notifyLayout();
      if (opts && opts.focus) $('mmXpBody').focus({ preventScroll: true });
    }
    function close(opts) {
      if (!S.open) return;
      S.open = false;
      el.hidden = true;
      host.root.classList.remove('mm-xp-on', 'mm-xp-sheet');
      host.root.style.setProperty('--mm-xp-h', '0px');
      if (!(opts && opts.keepPref)) savePrefs({ open: false });
      notifyLayout();
      if (!opts || opts.focus !== false) host.focusNode();
    }
    function toggle(id) { if (S.open && S.id === id) close(); else open(id); }

    // ── 朗讀：跟著正在念的科換內容，標出正在念的那一段 ──
    function syncTts(fromPaint) {
      const t = S.tts;
      if (!S.open) return;
      const n = host.node(S.id), d = S.data.get(key(S.id));
      const box = $('mmXpX');
      const prev = box.querySelector('.is-reading');
      let k = -1;
      if (t && t.active && !t.ended && n && d && t.fileIndex === n.f && !inSutra(d.at, t.line)) k = paraAt(d.paras, t.line);
      if (k === S.hl && !fromPaint) return;
      S.hl = k;
      if (prev) prev.classList.remove('is-reading');
      const p = k >= 0 ? box.querySelector(`p[data-i="${k}"]`) : null;
      if (!p) return;
      p.classList.add('is-reading');
      if (Date.now() - S.userScrollAt > FOLLOW_IDLE_MS) {
        const body = $('mmXpBody'), top = p.offsetTop - body.offsetTop;
        S.autoScroll = Date.now();
        body.scrollTo({ top: Math.max(0, top - body.clientHeight / 3), behavior: matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth' });
      }
    }
    /**
     * @param {{active:boolean, playing:boolean, ended:boolean, fileIndex:number, line:number}} t
     * @param {number} speakId 正在念的科；prevId 上一次念的科
     * 欄裡正顯示剛念完的那一科，就跟著換到下一科；讀者自己換去看別科時不搶
     */
    function onTts(t, speakId, prevId) {
      S.tts = t;
      if (!S.open) return;
      if (speakId && speakId !== S.id && prevId && prevId === S.id) { S.id = speakId; paint(); $('mmXpBody').scrollTop = 0; return; }
      syncTts(false);
    }

    // ── 滑鼠停留預覽（桌機）──
    let tipT = 0;
    function hoverStart(id, rect, count) {
      clearTimeout(tipT);
      if (!count || !count.n || (S.open && S.id === id)) { hideTip(); return; }
      tipT = setTimeout(() => {
        const w = host.words(), vert = host.root.classList.contains('mm-vert');
        // 直排：字數橫躺看不清，短的（≤4 字元）縱中橫，長的逐字直立
        const num = fmtCount(count.n), nc = !vert ? '' : num.length <= 4 ? ' class="tcy"' : ' class="up"';
        tip.innerHTML = `<b>${esc(w.exp)} <i${nc}>${num}</i> 字</b><span>${esc(count.head || '')}</span><em>點一下「${esc(w.exp)}」標籤看全文</em>`;
        tip.classList.toggle('is-vert', vert);
        // 跟著縮放；視窗放不下就逐步縮小，最小到 TIP_K_MIN
        let k = tipScale(host.zoom ? host.zoom() : 1);
        tip.style.setProperty('--xk', k);
        tip.hidden = false;
        const r = rect(), sp = tip.querySelector('span');
        // 節點旁邊（直排看左右、橫排看左右）放得下的最大寬度；放不下就縮小，免得蓋到這一科
        const side = Math.max(r.left, window.innerWidth - r.right) - 18;
        const tooBig = () => tip.offsetWidth > side || sp.scrollHeight > sp.clientHeight + 1 || sp.scrollWidth > sp.clientWidth + 1
          || tip.scrollHeight > tip.clientHeight + 1 || tip.scrollWidth > tip.clientWidth + 1;
        for (let i = 0; i < 8 && k > TIP_K_MIN && tooBig(); i++) {
          k = Math.max(TIP_K_MIN, Math.round(k * 0.88 * 100) / 100);
          tip.style.setProperty('--xk', k);
        }
        const p = tipPos(r, tip.offsetWidth, tip.offsetHeight, window.innerWidth, window.innerHeight, vert);
        tip.style.left = p.x + 'px'; tip.style.top = p.y + 'px';
      }, TIP_DELAY_MS);
    }
    function hideTip() { clearTimeout(tipT); tip.hidden = true; }

    // ── 事件 ──
    $('mmXpClose').addEventListener('click', () => close());
    $('mmXpPrev').addEventListener('click', () => host.step(-1));
    $('mmXpNext').addEventListener('click', () => host.step(1));
    $('mmXpRead').addEventListener('click', () => host.read(S.id));
    $('mmXpSpeak').addEventListener('click', () => host.speak(S.id));
    $('mmXpMore').addEventListener('click', e => { if (e.target.closest('[data-xp-read]')) { e.preventDefault(); host.read(S.id); } });
    $('mmXpBody').addEventListener('scroll', () => { if (Date.now() - (S.autoScroll || 0) > 900) S.userScrollAt = Date.now(); }, { passive: true });
    // 桌機：拖左緣調寬度（雙擊回預設）；懸停／拖拉時亮一條強調色線，同首頁側欄 §10（2026-12-14 使用者要求）
    const edge = $('mmXpEdge');
    let drag = null;
    edge.addEventListener('pointerdown', e => {
      if (S.sheet) return;
      e.preventDefault();
      edge.setPointerCapture(e.pointerId);
      drag = { x: e.clientX, w: el.offsetWidth };
      edge.classList.add('active'); document.body.classList.add('panel-resizing');
    });
    edge.addEventListener('pointermove', e => {
      if (!drag) return;
      const w = Math.max(W_MIN, Math.min(W_MAX, drag.w + (drag.x - e.clientX)));
      el.style.width = w + 'px';
      drag.last = w;
      notifyLayout();
    });
    const endDrag = () => {
      if (drag && drag.last) savePrefs({ w: Math.round(drag.last) });
      drag = null;
      edge.classList.remove('active'); document.body.classList.remove('panel-resizing');
    };
    edge.addEventListener('pointerup', endDrag);
    edge.addEventListener('pointercancel', endDrag);
    edge.addEventListener('dblclick', () => { savePrefs({ w: W_DEF }); applySize(); notifyLayout(); });
    // 手機：拖把手調高度，拉到底關掉
    const grab = $('mmXpGrab');
    let sdrag = null;
    grab.addEventListener('pointerdown', e => {
      if (!S.sheet) return;
      e.preventDefault();
      grab.setPointerCapture(e.pointerId);
      sdrag = { y: e.clientY, h: el.offsetHeight };
    });
    grab.addEventListener('pointermove', e => {
      if (!sdrag) return;
      const h = Math.max(40, Math.min(host.main.clientHeight, sdrag.h + (sdrag.y - e.clientY)));
      el.style.height = h + 'px';
      sdrag.last = h;
    });
    const endSheet = () => {
      if (!sdrag) return;
      const f = sheetFrac(sdrag.last || sdrag.h, host.main.clientHeight);
      sdrag = null;
      if (!f) { el.style.height = ''; close({ keepPref: false }); return; }
      savePrefs({ h: f });
      applySize();
      notifyLayout();
    };
    grab.addEventListener('pointerup', endSheet);
    grab.addEventListener('pointercancel', endSheet);
    // 轉向、視窗大小改變：側欄／抽屜重新判斷
    window.addEventListener('resize', () => {
      if (!S.open) return;
      const sh = useSheet();
      if (sh !== S.sheet) { S.sheet = sh; el.classList.toggle('is-sheet', sh); host.root.classList.toggle('mm-xp-sheet', sh); }
      applySize();
      notifyLayout();
    });

    return {
      el,
      open, close, toggle, show, onTts, hoverStart, hideTip,
      isOpen: () => S.open,
      currentId: () => (S.open ? S.id : 0),
      isSheet: () => S.open && S.sheet,
      wantOpen: () => readPrefs().open === true,
      refreshSutra: () => { if (S.open) paintSutra(); },
      reset: () => { S.data.clear(); S.pending.clear(); hideTip(); }
    };
  }

  return { create, fmtCount, badgeText, paraAt, inSutra, sheetFrac, tipPos, tipScale, TIP_K_MIN, TIP_K_MAX, TIP_DELAY_MS };
});
