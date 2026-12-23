/* ================================================================
   mdWebview — 每一篇讀到哪裡（read-map.js）

   UI/UX 報告第 5 項（2026-12-20）：資料夾總覽本來會列每部「讀到幾 %」，但講記資料夾
   都有手作總目錄，點資料夾直接開總目錄，那張表格看不到進度；歷程又只留最近 20 篇，
   本地分 504 講讀過哪幾講就沒有紀錄。

   這裡另存一份「每一篇讀到幾 %」（localStorage mdw-read-map-v1，最多 MAX_ENTRIES 篇，
   登入後隨帳號同步，見 read-map-sync.js），並在打開總目錄時：
     ‧ 每個連到經文的 wikilink 後面加小標「讀完」「40%」，最近讀的那篇寫「上次讀到 40%」；
     ‧ 篇名下方加一行「這部已讀完 N 講・讀了一部分 M 講」，附「繼續讀」。
   只改畫面，不動總目錄原文。純函式（summarize、badgeText、join、normalizeWire）不碰 DOM，
   Node 測試與伺服器（lib/read-map-store.js）可直接 require。
   每筆 { p 百分比, l 行號, t 毫秒時間, d 還沒送上帳號 }。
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

  /**
   * 同一篇的兩份紀錄合成一份：位置以較新的為準；任一份讀完就算讀完，不因另一台裝置回頭翻而變回 30%。
   * 與先後順序、重送次數無關。
   */
  function join(a, b) {
    if (!a) return b;
    if (!b) return a;
    const newer = b.t !== a.t ? (b.t > a.t ? b : a)
      : b.l !== a.l ? (b.l > a.l ? b : a)
        : (b.p > a.p ? b : a);
    const p = Math.max(a.p, b.p) >= DONE_PCT ? Math.max(a.p, b.p) : newer.p;
    return { p, l: newer.l, t: newer.t };
  }
  const same = (a, b) => !!a && !!b && a.p === b.p && a.l === b.l && a.t === b.t;

  /** 整理一筆外來資料 { path, p, l, t }；無效回 null。未來的時間最多算到現在 +60 秒（同 library-sync.js）。 */
  function normalizeWire(raw, now) {
    if (!raw || typeof raw !== 'object' || typeof raw.path !== 'string') return null;
    const path = raw.path.trim();
    if (!path || path.length > 500 || path.includes('\0') || path.startsWith('dict:')) return null;
    const p = typeof raw.p === 'number' ? raw.p : NaN, l = Number(raw.l), t = Number(raw.t);
    if (!Number.isFinite(p) || !Number.isFinite(t) || t <= 0) return null;
    return {
      path,
      p: Math.max(0, Math.min(100, Math.round(p))),
      l: Number.isFinite(l) && l > 0 ? Math.min(Math.floor(l), 1e9) : 0,
      t: Math.min(Math.floor(t), now + 60000)
    };
  }

  if (typeof document === 'undefined') {
    if (typeof module !== 'undefined' && module.exports) module.exports = { badgeText, summarize, join, same, normalizeWire, DONE_PCT, MAX_ENTRIES };
    return;
  }

  let mem = null;
  function parse(text) {
    let v = null;
    try { v = JSON.parse(text); } catch (_) { /* 壞資料當作沒有 */ }
    const out = {};
    if (v && typeof v === 'object') {
      for (const k of Object.keys(v)) {
        const e = v[k];
        if (!e || typeof e.p !== 'number') continue;
        out[k] = { p: e.p, l: e.l || 0, t: e.t || 0 };
        if (e.d) out[k].d = 1;
      }
    }
    return out;
  }
  function readStore() {
    try { return parse(localStorage.getItem(STORE)); } catch (_) { return {}; }
  }
  function load() {
    if (!mem) mem = readStore();
    return mem;
  }
  /** 併入同一個瀏覽器其他分頁寫的紀錄。內容相同時，其中一邊已送上帳號就算送過了。 */
  function absorb(other) {
    const m = load();
    for (const k of Object.keys(other)) {
      const a = m[k], b = other[k];
      if (!a) { m[k] = b; continue; }
      const d = same(a, b) ? a.d && b.d : a.d || b.d;
      m[k] = join({ p: a.p, l: a.l, t: a.t }, { p: b.p, l: b.l, t: b.t });
      if (d) m[k].d = 1;
    }
  }
  let saveTimer = 0;
  function saveNow() {
    clearTimeout(saveTimer);
    saveTimer = 0;
    absorb(readStore()); // 別的分頁可能剛寫過，不要用這一頁的舊資料蓋掉
    const m = load();
    const keys = Object.keys(m);
    if (keys.length > MAX_ENTRIES) {
      keys.sort((a, b) => m[a].t - m[b].t);
      for (const k of keys.slice(0, keys.length - MAX_ENTRIES)) delete m[k];
    }
    try { localStorage.setItem(STORE, JSON.stringify(m)); } catch (_) { /* 私密模式或滿了：不記 */ }
  }
  function saveSoon() {
    clearTimeout(saveTimer);
    saveTimer = setTimeout(saveNow, 400);
  }
  window.addEventListener('pagehide', () => { if (saveTimer) saveNow(); });
  window.addEventListener('storage', (e) => {
    if (e.key !== null && e.key !== STORE) return;
    if (e.key === null || e.newValue === null) mem = {}; // 別的分頁登出，紀錄清掉了
    else absorb(parse(e.newValue));
  });

  // ── 給 read-map-sync.js 用 ─────────────────────────────
  let onRecord = null;
  const syncApi = {
    onRecord(fn) { onRecord = fn; },
    /** 還沒送上帳號的，新的在前，最多 max 筆。 */
    dirty(max) {
      const m = load();
      return Object.keys(m).filter(k => m[k].d).sort((a, b) => m[b].t - m[a].t).slice(0, max)
        .map(k => ({ path: k, p: m[k].p, l: m[k].l, t: m[k].t }));
    },
    hasDirty() { const m = load(); return Object.keys(m).some(k => m[k].d); },
    markAllDirty() { const m = load(); for (const k of Object.keys(m)) m[k].d = 1; saveNow(); },
    /** 伺服器收下了 sent、回傳 items：清掉待送出記號（送出期間又讀過的保留），併入其他裝置的紀錄。回傳畫面要不要更新。 */
    settle(sent, items) {
      const m = load();
      for (const w of sent) if (same(m[w.path], w)) delete m[w.path].d;
      let changed = false;
      for (const raw of items || []) {
        const w = normalizeWire(raw, Date.now() + 86400000); // 時間已由伺服器截過
        if (!w) continue;
        const a = m[w.path];
        const j = join(a && { p: a.p, l: a.l, t: a.t }, { p: w.p, l: w.l, t: w.t });
        if (same(a, j)) continue;
        if (a && a.d && !same(j, w)) j.d = 1;
        m[w.path] = j;
        changed = true;
      }
      if (sent.length || changed) saveNow();
      return changed;
    },
    clear() {
      clearTimeout(saveTimer);
      saveTimer = 0;
      mem = {};
      try { localStorage.removeItem(STORE); } catch (_) { /* 沒得清 */ }
    }
  };

  /** 記下某一篇讀到幾 %（捲動存進度時呼叫）。只往前記：讀完的不會因為回頭翻而變回 30%。 */
  function record(path, pct, line) {
    if (!path || String(path).startsWith('dict:') || typeof pct !== 'number' || !Number.isFinite(pct)) return;
    const m = load();
    const prev = m[path];
    const p = Math.max(0, Math.min(100, Math.round(pct)));
    const best = prev && typeof prev.p === 'number' && prev.p >= DONE_PCT ? prev.p : p;
    m[path] = { p: best, l: line || 0, t: Date.now(), d: 1 };
    saveSoon();
    if (onRecord) onRecord();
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

  root.MdwReadMap = { record, get, annotate, sync: syncApi, badgeText, summarize, DONE_PCT };
})(typeof window !== 'undefined' ? window : globalThis);
