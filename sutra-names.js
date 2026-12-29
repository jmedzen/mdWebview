/* ================================================================
   mdWebview — 常用經名與相關經論（sutra-names.js）

   UI/UX 審計第二批（2026-12-22）第 1 項、第 A 項。對照表在後台「經名對照」編輯
   （lib/sutra-names.js 解析）。這裡做三件事：
     1. 首頁搜尋：打到常用名稱（金剛經、心經），本經排第一並標「本經」
     2. 側欄篩選：檔案樹上方先列本經
     3. 「相關經論」：卷終頁尾與「經文資訊」列出本經、講記、註疏、異譯
   全文搜尋由伺服器排（nameHits 的 main），標籤在 search-view.js。
   拆檔規則見 ARCHITECTURE.md §0.1.1；app.js 以 create(host) 建立。
   純函式（nameKey、findMains、pinHome、relatedHtml）不碰 DOM，Node 測試可直接 require。
   ================================================================ */
(function (root) {
  'use strict';

  const PREFIX_MAX = 3;   // 名稱還沒打完時，最多先列幾部本經
  const SHOWN = 6;        // 相關經論每組先列幾項，其餘收起來
  const CACHE_MAX = 30;

  const strip = (p) => String(p || '').replace(/\.md$/i, '');
  const baseName = (p) => strip(p).split('/').pop();

  /** 比對用：去掉書名號、標點、空白，英數轉小寫，再換成簡繁異體代表字（與 lib/sutra-names.js 相同）。 */
  function nameKey(s, fold) {
    const k = String(s || '').normalize('NFKC').toLowerCase().replace(/[^\p{L}\p{N}]/gu, '');
    return typeof fold === 'function' ? fold(k) : k;
  }

  /** 查詢字串 → 本經路徑。正好是常用名稱就用它；還沒打完（至少兩個字）先給開頭相符的前幾部。 */
  function findMains(table, q, fold) {
    const k = nameKey(q, fold);
    if (!k) return [];
    const exact = [], prefix = [];
    for (const row of table || []) {
      if (row.keys.includes(k)) exact.push(row.path);
      else if (k.length >= 2 && row.keys.some(x => x.startsWith(k))) prefix.push(row.path);
    }
    return exact.length ? exact : prefix.slice(0, PREFIX_MAX);
  }

  /** 首頁搜尋結果：本經排最前（main: true），其餘照原順序，總數不超過 limit。 */
  function pinHome(hits, mains, files, limit) {
    const byPath = new Map(files.map(f => [strip(f.path), f]));
    const pinned = mains.map(p => byPath.get(p)).filter(Boolean);
    const set = new Set(pinned);
    return [...pinned.map(f => Object.assign({}, f, { main: true })), ...hits.filter(f => !set.has(f))].slice(0, limit);
  }

  const GROUPS = [['main', '本經'], ['lectures', '講記'], ['commentaries', '註疏'], ['alts', '異譯、別本']];

  /**
   * 相關經論的 HTML；沒有任何一項就回空字串。
   * 標題用 role="heading" 而不是 h2：「經文資訊」在內文裡，真的 h2 會混進本頁大綱與章節連結。
   */
  function relatedHtml(rel, esc, cls, withSplit) {
    if (!rel) return '';
    const item = (x) => `<li><button type="button" class="rt-item" ${x.folder ? `data-rt-folder="${esc(x.folder)}"` : `data-rt-path="${esc(x.path)}"`}>`
      + `<span class="rt-name">${esc(x.name)}</span>`
      + `<span class="rt-from">${[x.from ? esc(x.from) : '', x.count ? `${x.count} 篇` : ''].filter(Boolean).join('・')}</span></button>`
      + (withSplit && x.path ? `<button type="button" class="rt-split" data-rt-split="${esc(x.path)}" aria-label="和「${esc(x.name)}」對讀">對讀</button>` : '') + '</li>';
    const body = GROUPS.map(([key, label]) => {
      const list = rel[key] || [];
      if (!list.length) return '';
      const rest = list.slice(SHOWN);
      return `<div class="rt-group"><div class="rt-label" role="heading" aria-level="3">${label}${list.length > 1 ? `<span class="rt-n">${list.length}</span>` : ''}</div>`
        + `<ul class="rt-list">${list.slice(0, SHOWN).map(item).join('')}</ul>`
        + (rest.length ? `<details class="rt-more"><summary>其餘 ${rest.length} 種${label}</summary><ul class="rt-list">${rest.map(item).join('')}</ul></details>` : '')
        + `</div>`;
    }).join('');
    return body ? `<section class="rt ${cls || ''}" aria-label="相關經論"><div class="rt-title" role="heading" aria-level="2">相關經論</div>${body}</section>` : '';
  }

  function create(host) {
    const { $, escHtml, log, openBeside, openFile, openFolderView, openFromSidebar, state } = host;
    const fold = (s) => (root.mdSearchVariants ? root.mdSearchVariants.fold(s) : s);
    let table = [];
    let loading = null;
    const relCache = new Map(); // 路徑 → Promise<related|null>

    /** 抓對照表。後台存檔後以 force 重抓。 */
    function load(force) {
      if (loading && !force) return loading;
      relCache.clear();
      loading = fetch('/api/sutra-names').then(r => (r.ok ? r.json() : Promise.reject(new Error(`HTTP ${r.status}`)))).then(d => {
        table = (d.names || []).map(([path, ...names]) => ({ path, keys: names.map(n => nameKey(n, fold)).filter(Boolean) }));
      }).catch(err => { loading = null; log.warn('經名對照表載入失敗', err); });
      return loading;
    }

    const mainsFor = (q) => findMains(table, q, fold);

    /** 首頁搜尋：把本經放到結果最前面。 */
    function pinHomeHits(hits, q, files, limit) {
      const mains = mainsFor(q);
      return mains.length ? pinHome(hits, mains, files, limit) : hits;
    }

    /** 側欄篩選：檔案樹上方的「本經」列（放在 #fileTree 外面，不影響樹的方向鍵）。回傳幾部。 */
    function renderTreeMains(q) {
      const tree = $('fileTree');
      if (!tree) return 0;
      let box = $('treeMains');
      const mains = String(q || '').trim() ? mainsFor(q) : [];
      if (!mains.length) { if (box) box.remove(); return 0; }
      if (!box) {
        box = document.createElement('div');
        box.id = 'treeMains';
        box.className = 'tree-mains';
        tree.before(box);
      }
      box.innerHTML = mains.map(p => `<button type="button" class="tree-main" data-rt-path="${escHtml(p)}" title="${escHtml(p)}">`
        + `<span class="main-badge">本經</span><span class="tree-main-name">${escHtml(baseName(p))}</span></button>`).join('');
      return mains.length;
    }

    function related(path) {
      const key = strip(path);
      if (relCache.has(key)) return relCache.get(key);
      const p = fetch('/api/related-texts?file=' + encodeURIComponent(key))
        .then(r => (r.ok ? r.json() : Promise.reject(new Error(`HTTP ${r.status}`)))).then(d => d.related || null)
        .catch(err => { relCache.delete(key); log.warn('相關經論載入失敗', err); return null; });
      relCache.set(key, p);
      if (relCache.size > CACHE_MAX) relCache.delete(relCache.keys().next().value);
      return p;
    }

    /** 把這一篇的相關經論放進 box（卷終頁尾的空位、「經文資訊」裡）；換篇後才回來的就不放。 */
    function fillRelated(box, path, cls) {
      if (!box || !path || /^(?:dict|internal):/.test(String(path))) return;
      related(path).then(rel => {
        if (!box.isConnected || strip(state.currentFile) !== strip(path)) return;
        box.innerHTML = relatedHtml(rel, escHtml, cls, true);
      });
    }

    /** 「經文資訊」展開後先看到相關經論，下面才是版本說明。 */
    function addToDocMeta(details) {
      if (!details || details.querySelector('.rt-slot')) return;
      const slot = document.createElement('div');
      slot.className = 'rt-slot';
      details.querySelector('summary').after(slot);
      // 展開才填：沒展開時內文裡不多出文字，不影響頁內搜尋與劃線的位置
      details.addEventListener('toggle', () => { if (details.open && !slot.firstChild) fillRelated(slot, state.currentFile, 'rt-meta'); });
    }

    document.addEventListener('click', (e) => {
      const btn = e.target.closest && e.target.closest('[data-rt-path], [data-rt-folder], [data-rt-split]');
      if (!btn) return;
      if (btn.dataset.rtSplit) openBeside(btn.dataset.rtSplit + '.md');
      else if (btn.dataset.rtFolder) openFolderView(btn.dataset.rtFolder);
      else if (btn.classList.contains('tree-main')) openFromSidebar(btn.dataset.rtPath + '.md');
      else openFile(btn.dataset.rtPath + '.md');
    });

    return { load, mainsFor, pinHomeHits, related, renderTreeMains, fillRelated, addToDocMeta };
  }

  const api = { create, nameKey, findMains, pinHome, relatedHtml };
  root.MdwSutraNames = api;
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
})(typeof window !== 'undefined' ? window : globalThis);
