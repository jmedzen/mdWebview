/* ================================================================
   mdWebview — 每一篇讀到哪裡（read-map.js）

   UI/UX 報告第 5 項（2026-12-20）：資料夾總覽本來會列每部「讀到幾 %」，但講記資料夾
   都有手作總目錄，點資料夾直接開總目錄，那張表格看不到進度；歷程又只留最近 20 篇，
   本地分 504 講讀過哪幾講就沒有紀錄。

   這裡另存一份「每一篇讀到幾 %」（localStorage mdw-read-map-v1，最多 MAX_ENTRIES 篇，
   只在本機、不隨帳號同步），並在打開總目錄時：
     ‧ 每個連到經文的 wikilink 後面加小標「讀完」「40%」，最近讀的那篇寫「上次讀到 40%」；
     ‧ 篇名下方加一行「這部已讀完 N 講・讀了一部分 M 講」，附「繼續讀」。
   只改畫面，不動總目錄原文。純函式（summarize、badgeText）不碰 DOM，Node 測試可直接 require。
   ================================================================ */
(function (root) {
  'use strict';

  const STORE = 'mdw-read-map-v1';
  const MAX_ENTRIES = 5000;
  const DONE_PCT = 98; // 讀到這裡就算讀完（最後幾行常是回向、頁尾）

  /** 一篇的小標文字：讀完／N%；沒讀過回傳空字串。 */
  function badgeText(pct) {
    if (typeof pct !== 'number' || !Number.isFinite(pct)) return '';
    return pct >= DONE_PCT ? '讀完' : `${Math.max(1, Math.round(pct))}%`;
  }

  /**
   * paths：總目錄連到的經文（去重）；progressOf(path) → { pct, ts } 或 null。
   * 回傳 { total, done, partial, last }，last 是最近讀、還沒讀完的那篇 { path, pct, ts }。
   */
  function summarize(paths, progressOf) {
    let done = 0, partial = 0, last = null;
    for (const p of paths) {
      const g = progressOf(p);
      if (!g || typeof g.pct !== 'number') continue;
      if (g.pct >= DONE_PCT) done++;
      else {
        partial++;
        if (!last || (g.ts || 0) > (last.ts || 0)) last = { path: p, pct: g.pct, ts: g.ts || 0 };
      }
    }
    return { total: paths.length, done, partial, last };
  }

  if (typeof document === 'undefined') {
    if (typeof module !== 'undefined' && module.exports) module.exports = { badgeText, summarize, DONE_PCT, MAX_ENTRIES };
    return;
  }

  let mem = null;
  function load() {
    if (mem) return mem;
    try { const v = JSON.parse(localStorage.getItem(STORE)); mem = v && typeof v === 'object' ? v : {}; } catch (_) { mem = {}; }
    return mem;
  }
  let saveTimer = 0;
  function saveSoon() {
    clearTimeout(saveTimer);
    saveTimer = setTimeout(() => {
      try {
        const m = load();
        const keys = Object.keys(m);
        if (keys.length > MAX_ENTRIES) {
          keys.sort((a, b) => (m[a].t || 0) - (m[b].t || 0));
          for (const k of keys.slice(0, keys.length - MAX_ENTRIES)) delete m[k];
        }
        localStorage.setItem(STORE, JSON.stringify(m));
      } catch (_) { /* 私密模式或滿了：不記 */ }
    }, 400);
  }

  /** 記下某一篇讀到幾 %（捲動存進度時呼叫）。只往前記：讀完的不會因為回頭翻而變回 30%。 */
  function record(path, pct, line) {
    if (!path || String(path).startsWith('dict:') || typeof pct !== 'number' || !Number.isFinite(pct)) return;
    const m = load();
    const prev = m[path];
    const p = Math.max(0, Math.min(100, Math.round(pct)));
    const best = prev && typeof prev.p === 'number' && prev.p >= DONE_PCT ? prev.p : p;
    m[path] = { p: best, l: line || 0, t: Date.now() };
    saveSoon();
  }

  /** { pct, line, ts } 或 null。 */
  function get(path) {
    const e = load()[path];
    return e ? { pct: e.p, line: e.l || 0, ts: e.t || 0 } : null;
  }

  /**
   * 總目錄加上每一講的進度。ctx：{ resolve(name) → path, progressOf(path) → {pct, ts}, escHtml }。
   * 同一個容器重畫時先清掉舊的小標。
   */
  function annotate(container, ctx) {
    if (!container || !ctx) return;
    container.querySelectorAll('.toc-prog, .toc-summary').forEach(el => el.remove());
    const links = Array.from(container.querySelectorAll('a.wikilink[data-wikilink-file]'))
      .filter(a => !a.closest('.doc-manual-nav, .doc-manual-nav-head'));
    const byPath = new Map();
    for (const a of links) {
      const f = (a.getAttribute('data-wikilink-file') || '').trim().replace(/\.md$/i, '');
      const path = f && ctx.resolve(f);
      if (!path) continue;
      if (!byPath.has(path)) byPath.set(path, []);
      byPath.get(path).push(a);
    }
    if (byPath.size < 2) return;
    const paths = Array.from(byPath.keys());
    const sum = summarize(paths, ctx.progressOf);
    for (const [path, as] of byPath) {
      const g = ctx.progressOf(path);
      const t = g ? badgeText(g.pct) : '';
      if (!t) continue;
      const isLast = sum.last && sum.last.path === path;
      const s = document.createElement('span');
      s.className = 'toc-prog' + (g.pct >= DONE_PCT ? ' is-done' : '') + (isLast ? ' is-last' : '');
      s.textContent = isLast ? `上次讀到 ${t}` : t;
      s.setAttribute('data-no-t2s', '');
      as[0].after(s);
    }
    if (!sum.done && !sum.partial) return;
    const box = document.createElement('div');
    box.className = 'toc-summary';
    box.setAttribute('role', 'status');
    const parts = [`這部共 ${sum.total} 篇：已讀完 ${sum.done} 篇`];
    if (sum.partial) parts.push(`讀了一部分 ${sum.partial} 篇`);
    let html = `<span>${ctx.escHtml(parts.join('・'))}</span>`;
    if (sum.last) {
      const a = byPath.get(sum.last.path)[0];
      html += `<button type="button" class="toc-summary-go" data-toc-continue="${ctx.escHtml(sum.last.path)}">繼續讀：${ctx.escHtml(a.textContent.trim().slice(0, 40))}</button>`;
    }
    box.innerHTML = html;
    const go = box.querySelector('[data-toc-continue]');
    if (go && typeof ctx.open === 'function') go.addEventListener('click', () => ctx.open(sum.last.path, (ctx.progressOf(sum.last.path) || {}).line || 0));
    const h1 = container.querySelector('h1');
    if (h1) h1.after(box); else container.prepend(box);
  }

  root.MdwReadMap = { record, get, annotate, badgeText, summarize, DONE_PCT };
})(typeof window !== 'undefined' ? window : globalThis);
