/* ================================================================
   mdWebview — 入門次第（reading-paths.js）

   UI/UX 報告第 13 項（2026-12-20）：首頁的入口原本是搜尋、隨手翻一卷、瀏覽全部經目，
   想有系統學習的新讀者不知道從哪裡開始。站長在後台「推薦閱讀」排幾條讀經路線
   （lib/reading-paths.js 解析，/api/suggest-list 的 readingPaths），首頁顯示前兩條，
   其餘收在「其他路線」。每條路線有「已讀 N／M 篇」、每一篇的進度，和「下一篇」按鈕。

   進度用讀者本機的紀錄（歷程、書籤、read-map.js 的每篇進度），不隨帳號同步。
   home-page.js 的 renderHome 呼叫 render()；純函式（summarize、stepLabel、toText）
   不碰 DOM，Node 測試可直接 require。
   ================================================================ */
(function (root) {
  'use strict';

  const DONE_PCT = 98;     // 與 read-map.js 一致
  const SHOWN_PATHS = 2;   // 首頁直接顯示幾條，其餘收在「其他路線」
  const STEP_WINDOW = 5;   // 一條路線先列幾篇（從上一篇讀完的開始），其餘按「看全部」

  /**
   * 一條路線的進度。progressOf(step) → { pct, line } 或 null。
   * 回傳 { total, done, next }：next 是第一篇還沒讀完的 { index, pct, line }；全部讀完時 next 為 null。
   */
  function summarize(steps, progressOf) {
    let done = 0, next = null;
    steps.forEach((s, i) => {
      const g = progressOf(s);
      const pct = g && typeof g.pct === 'number' ? g.pct : null;
      if (pct !== null && pct >= DONE_PCT) done++;
      else if (!next) next = { index: i, pct, line: (g && g.line) || 0 };
    });
    return { total: steps.length, done, next };
  }

  /** 一篇右邊的小字：讀完／N%／空字串（沒讀過）。 */
  function stepLabel(pct) {
    if (typeof pct !== 'number' || !Number.isFinite(pct)) return '';
    return pct >= DONE_PCT ? '讀完' : `${Math.max(1, Math.round(pct))}%`;
  }

  /** 篇名：站長寫的名稱，沒寫就用檔名（去資料夾與 .md）。 */
  function stepName(step) {
    if (step && step.name) return step.name;
    return String((step && step.path) || '').split('/').pop().replace(/\.md$/i, '');
  }

  /** 路線陣列 → 後台文字框（與 lib/reading-paths.js 的 toText 相同格式）。 */
  function toText(paths) {
    return (Array.isArray(paths) ? paths : []).map(r =>
      [`# ${r.title}${r.desc ? `｜${r.desc}` : ''}`, ...(r.steps || []).map(s => `${s.path}${s.name ? `｜${s.name}` : ''}`)].join('\n')
    ).join('\n\n');
  }

  const api = { summarize, stepLabel, stepName, toText, DONE_PCT, SHOWN_PATHS, STEP_WINDOW };

  if (typeof document === 'undefined') {
    if (typeof module !== 'undefined' && module.exports) module.exports = api;
    return;
  }

  /**
   * host：{ escHtml, resolve(path) → 實際路徑, progressOf(實際路徑) → { pct, line } | null, open(實際路徑, line) }
   */
  function cardHtml(r, ri, host) {
    const esc = host.escHtml;
    const steps = r.steps.map(s => ({ ...s, real: host.resolve(s.path) || s.path }));
    const prog = s => host.progressOf(s.real);
    const sum = summarize(steps, prog);
    const pct = sum.total ? Math.round(sum.done / sum.total * 100) : 0;
    const start = Math.max(0, Math.min(sum.next ? sum.next.index - 1 : sum.total - STEP_WINDOW, sum.total - STEP_WINDOW));
    const items = steps.map((s, i) => {
      const g = prog(s);
      const p = g && typeof g.pct === 'number' ? g.pct : null;
      const isDone = p !== null && p >= DONE_PCT;
      const isNext = sum.next && sum.next.index === i;
      const far = i < start || i >= start + STEP_WINDOW;
      const line = !isDone && g && g.line ? ` data-line="${Number(g.line) || ''}"` : '';
      return `<li class="rp-step${isDone ? ' is-done' : ''}${isNext ? ' is-next' : ''}${far ? ' rp-far' : ''}">`
        + `<button type="button" class="rp-open" data-path="${esc(s.real)}"${line}>`
        + `<span class="rp-mark" aria-hidden="true">${isDone ? '✓' : i + 1}</span>`
        + `<span class="rp-name">${esc(stepName(s))}</span>`
        + `<span class="rp-st">${isDone ? '讀完' : (isNext && p === null ? '下一篇' : esc(stepLabel(p)))}</span>`
        + `</button></li>`;
    }).join('');
    const more = sum.total > STEP_WINDOW
      ? `<button type="button" class="home-link rp-all" aria-expanded="false" data-n="${sum.total}">看全部 ${sum.total} 篇</button>` : '';
    let go;
    if (sum.next) {
      const s = steps[sum.next.index];
      const label = sum.next.pct !== null ? `接著讀：${stepName(s)}` : (sum.done ? `下一篇：${stepName(s)}` : `從第一篇開始：${stepName(s)}`);
      go = `<button type="button" class="rp-next rp-open" data-path="${esc(s.real)}"${sum.next.line ? ` data-line="${Number(sum.next.line) || ''}"` : ''}>${esc(label)} →</button>`;
    } else {
      go = `<p class="rp-finished">這條路線都讀完了。<button type="button" class="home-link rp-open" data-path="${esc(steps[0].real)}">從頭再讀</button></p>`;
    }
    return `<article class="rp-card" aria-labelledby="rpTitle${ri}">`
      + `<h3 class="rp-title" id="rpTitle${ri}">${esc(r.title)}</h3>`
      + (r.desc ? `<p class="rp-desc">${esc(r.desc)}</p>` : '')
      + `<div class="rp-prog"><span class="rp-bar" aria-hidden="true"><i style="width:${pct}%"></i></span><span class="rp-count">已讀 ${sum.done}／${sum.total} 篇</span></div>`
      + `<ol class="rp-steps">${items}</ol>${more}${go}</article>`;
  }

  /** 畫首頁的「入門次第」。paths 是 /api/suggest-list 的 readingPaths；沒有路線就藏起來。 */
  function render(box, paths, host) {
    if (!box) return;
    const list = Array.isArray(paths) ? paths.filter(r => r && r.title && Array.isArray(r.steps) && r.steps.length) : [];
    if (!list.length) { box.hidden = true; box.innerHTML = ''; return; }
    const shown = list.slice(0, SHOWN_PATHS).map((r, i) => cardHtml(r, i, host)).join('');
    const rest = list.slice(SHOWN_PATHS).map((r, i) => cardHtml(r, i + SHOWN_PATHS, host)).join('');
    box.innerHTML = `<h2 class="home-sec-title" id="homePathsLabel">入門次第<small>照順序讀，一步一步來</small></h2>`
      + `<div class="rp-grid${list.length === 1 ? ' single' : ''}">${shown}</div>`
      + (rest ? `<details class="rp-more"><summary>其他路線（${list.length - SHOWN_PATHS}）</summary><div class="rp-grid">${rest}</div></details>` : '');
    box.hidden = false;
    if (!box.dataset.rpBound) {
      box.dataset.rpBound = '1';
      box.addEventListener('click', (e) => {
        const all = e.target.closest('.rp-all');
        if (all) {
          const card = all.closest('.rp-card');
          const open = card.classList.toggle('is-all');
          all.setAttribute('aria-expanded', open ? 'true' : 'false');
          all.textContent = open ? '收起' : `看全部 ${all.dataset.n} 篇`;
          return;
        }
        const b = e.target.closest('.rp-open');
        if (b && b.dataset.path && box._rpHost) box._rpHost.open(b.dataset.path, Number(b.dataset.line) || undefined);
      });
    }
    box._rpHost = host;
  }

  root.MdwReadingPaths = { ...api, render };
})(typeof window !== 'undefined' ? window : globalThis);
