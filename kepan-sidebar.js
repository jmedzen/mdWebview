/**
 * 科判側欄（v4.20.0）。講記資料夾是科判系列時（伺服器 /api/kepan 判定），
 * 側欄的「大綱」換成「科判」：整部論的科判樹，閱讀時自動標出目前所在的科。
 *
 * 設計重點是「不迷路」：
 *   - 樹不會在閱讀時換根。一次只看一「地」（丙層），跨到下一地才換範圍，並短暫提示。
 *   - 只沿著目前閱讀位置那一條主幹展開；離開的分支自動收起（使用者自己打開的不收）。
 *   - 前 5 層正常縮排，更深的每層只縮 3px，四十層也放得進側欄寬度。
 *   - 可展開的科是帶框的 ＋／− 按鈕；末端科是書頁圖示，點了就讀。
 *   - 下拉選單下方有快速搜尋（v4.21.0）：輸入科判字或科名，結果暫時取代樹，點選即前往。
 *   - 閱讀框頂端有地標列（卷、層數、在整棵樹的位置）與從根到末端科的完整路徑；
 *     底部有前一科／後一科（沿用辭典前一條／後一條的浮動膠囊，按鈕上寫前後科科名），跨卷時自動換檔。
 *
 * 多講輪（v4.25.0）：同一部經論講過多次時，伺服器每輪給一棵樹（payload.rounds 列出各輪）。
 * 側欄上方有講輪切換鈕；前後科、搜尋都只在本輪。兩輪相同的科（payload.alt）在地標列顯示「另講」，
 * 點了跳到另一輪的同一科。章節式標題（第一章／第一節…）的樹以章為範圍（payload.scopeDepth）。
 *
 * 上半部是純函式（Node 測試直接 require），下半部是瀏覽器接線，由 app.js 在文件渲染後呼叫
 * window.MdwKepan.onDocumentRendered(filePath)。
 */
(function (root, factory) {
  const model = factory();
  if (typeof module === 'object' && module.exports) module.exports = model;
  else root.MdwKepan = model;
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';

  const ALL_LABEL = '全文（不分組）';   // 範圍選單第一項：整棵樹
  const SCOPE_DEPTH = 2;       // 以「丙」層（十七地）為一個範圍
  const FULL_LEVELS = 5;       // 前 5 層正常縮排
  const INDENT = 14;
  const DEEP_INDENT = 3;
  // 觸控裝置每列 44px（點擊範圍至少 44×44，style.css §T 同步）
  const ROW_HEIGHT = (typeof window !== 'undefined' && window.matchMedia && window.matchMedia('(pointer: coarse)').matches) ? 44 : 28;
  const JUMP_GAP = 12;         // 跳到某科時，標題頂端與黏性地標列底緣的間距（同 app.js 跳行）
  const NAV_QUIET_MS = 600;    // 前一科／後一科膠囊：停止捲動多久後再出現
  const COMPACT_TOP_PX = 160;  // 手機：捲過這麼多才把地標列收成一行
  const USER_SCROLL_MS = 200;  // 手指或滾輪動過、之後捲動事件沒有間斷超過這麼久，都算讀者自己在捲
  const COMPACT_LOCK_MS = 160; // 收合／展開時補捲動位置，這段時間的捲動事件不算讀者在捲

  // ───────────── 純函式 ─────────────

  /**
   * 把伺服器的精簡格式展開成節點陣列。nodes[0] 是虛擬根。
   * @param {{ title: string, files: string[], heads: Object, nodes: Array }} payload
   * @returns {{ id, p, d, m, t, pg, f, l, k: number[] }[]}
   */
  function expandNodes(payload) {
    const N = [{ id: 0, p: -1, d: -1, m: '', t: payload.title || '', pg: 0, f: -1, l: 0, k: [] }];
    payload.nodes.forEach(([p, m, t, pg, f, l], i) => {
      const id = i + 1;
      N.push({ id, p, d: N[p].d + 1, m, t, pg, f, l, k: [] });
      N[p].k.push(id);
    });
    return N;
  }

  /** 從根（不含虛擬根）到 id 的上層，不含自己。 */
  function ancestors(N, id) {
    const a = [];
    for (let p = N[id].p; p > 0; p = N[p].p) a.unshift(p);
    return a;
  }

  /** 某科所屬的範圍（丙層那一科）；比丙層淺的科屬於全論（0）。 */
  function scopeOf(N, id, depth) {
    const sd = depth === undefined ? SCOPE_DEPTH : depth;
    if (!id || N[id].d < sd) return 0;
    return ancestors(N, id).concat(id).find(x => N[x].d === sd) || 0;
  }

  /**
   * 目前這科在其他講輪的同一科（v4.25.0）。本科沒有對照時往上找最近有對照的上層科。
   * @returns {{ id: number, hits: Array<[number, string, number, number]> }|null}
   *   id 是有對照的那一科（本科或上層），hits 為 [輪次, 檔名, 行號, 該輪科 id]
   */
  function altFor(payload, N, id) {
    const alt = payload && payload.alt;
    if (!alt || !id) return null;
    for (let x = id; x > 0; x = N[x].p) if (alt[x] && alt[x].length) return { id: x, hits: alt[x] };
    return null;
  }

  /**
   * 切換到第 ri 輪時要去的位置：目前這科（或上層）在該輪有對照就去那一科，否則到該輪開頭。
   * @returns {{ file: string, line: number, id: number }}
   */
  function roundTarget(payload, N, hereId, ri) {
    const a = altFor(payload, N, hereId);
    const hit = a && a.hits.find(h => h[0] === ri);
    if (hit) return { file: hit[1], line: hit[2], id: hit[3] };
    const r = payload.rounds[ri];
    return { file: r.file, line: 0, id: 0 };
  }

  /** 第 level 層（範圍內相對層級）的縮排像素。 */
  function indentFor(level) {
    return level <= FULL_LEVELS ? level * INDENT : FULL_LEVELS * INDENT + (level - FULL_LEVELS) * DEEP_INDENT;
  }

  /** 展開的科 = 使用者打開的 ＋ 目前閱讀路徑上的（使用者手動收起的除外）。 */
  function computeExpanded(N, userOpen, userClosed, hereId) {
    const out = new Set(userOpen);
    if (hereId) for (const a of ancestors(N, hereId)) if (!userClosed.has(a)) out.add(a);
    return out;
  }

  /** 範圍 rootId 之下目前看得到的列（依閱讀順序）。rootId 為 0 時是全論。 */
  function visibleRows(N, rootId, expanded) {
    const rows = [];
    const walk = id => {
      rows.push(id);
      if (expanded.has(id)) for (const k of N[id].k) walk(k);
    };
    if (rootId) walk(rootId); else for (const k of N[0].k) walk(k);
    return rows;
  }

  /**
   * 依閱讀位置的行號找出目前的科：該檔中行號 ≤ line 的最後一個科判標題。
   * 在第一個科判標題之前，仍屬上一卷最後的科。
   */
  function hereFromLine(payload, fileIndex, line) {
    const hs = payload.heads[fileIndex] || [];
    let lo = 0, hi = hs.length - 1, best = -1;
    while (lo <= hi) {
      const mid = (lo + hi) >> 1;
      if (hs[mid][0] <= line) { best = mid; lo = mid + 1; } else hi = mid - 1;
    }
    if (best >= 0) return hs[best][1];
    for (let f = fileIndex - 1; f >= 0; f--) {
      const prev = payload.heads[f];
      if (prev && prev.length) return prev[prev.length - 1][1];
    }
    return hs.length ? hs[0][1] : 0;
  }

  /** 一行科判標題拆成段落，供閱讀框改繪成由淺到深的階梯。 */
  function headingSegments(text) {
    const NUM = '[一二三四五六七八九十]+';
    // 層級字與伺服器（lib/kepan.js 的 LV）一致：以前用 \S，科名裡「說 法一 事」的空白＋字＋數字會被誤切（v4.27.17）
    const LV = '[甲乙丙丁戊己庚辛壬癸子丑寅卯辰巳午未申酉戌亥天地玄黃宇宙洪荒日月盈昃宿列張寒來暑往秋收冬藏已]';
    return String(text).replace(/ /g, ' ').trim()
      // 不用 lookbehind（反向預查）：iOS Safari 16.4 以前不支援，整個檔會 SyntaxError。
      // 先在「科）」「；」後面插一個 \u0000 當切點，再一起切。
      .replace(new RegExp(`(科）)(?=${LV}${NUM}、)|([；;])(?=${LV}${NUM}、?)`, 'g'), '$1$2\u0000')
      .split(new RegExp(`[\\s\\u3000]+(?=${LV}${NUM}、?)|\\u0000`))
      .map(s => s.replace(/[；;]+$/, ''))
      .map(s => {
        const m = s.match(new RegExp(`^(${LV})(${NUM})、?(.*?)(?:（(分${NUM}科)）)?$`));
        return m ? { mark: m[1] + m[2], title: m[3], split: m[4] || '' } : { mark: '', title: s, split: '' };
      })
      .filter(seg => seg.mark || seg.title);
  }

  /** 從檔名或標題取出卷數（「卷九」→「九」）。 */
  function juanOf(title) {
    const m = String(title || '').match(/卷([〇零一二三四五六七八九十百]+)/);
    return m ? m[1] : '';
  }

  /** 讓標題頂端落在黏性列下方 gap 像素處的 scrollTop。 */
  function jumpScrollTop(headingTop, contentTop, scrollTop, barH, gap) {
    return Math.max(0, headingTop - contentTop + scrollTop - barH - (gap === undefined ? JUMP_GAP : gap));
  }

  /** 捲動定位的判定線：標題要越過黏性列底下才算讀到（取本篇最高列高，避免列高變動來回跳）。 */
  function spyLine(scrollTop, barMax) {
    return scrollTop + Math.max(80, barMax + JUMP_GAP + 16);
  }

  /** 搜尋用的正規化：去空白與標點、英文小寫，「五識 身」「五識身」都找得到。 */
  function normalizeQuery(s) {
    return String(s || '').toLowerCase()
      .replace(/[\s\u3000、，。；：！？「」『』（）()《》〈〉【】．·・,.;:!?'"\-—…／/]+/g, '');
  }

  /**
   * 快速搜尋科名（v4.21.0）：在整個科判系列裡找科判字（丙一）或科名含有關鍵字的科。
   * 以空白分開的多個關鍵字須全部符合。目前範圍（rootId 那一地）裡的結果排前面，
   * 其餘依閱讀順序。
   * @param {Array} N expandNodes 的結果
   * @param {string} query
   * @param {{ rootId?: number, limit?: number, hay?: string[] }} [opts] hay 為快取的正規化字串
   * @returns {{ ids: number[], total: number, inScope: number }}
   */
  function searchNodes(N, query, opts) {
    const o = opts || {};
    const terms = String(query || '').split(/[\s\u3000]+/).map(normalizeQuery).filter(Boolean);
    if (!terms.length) return { ids: [], total: 0, inScope: 0 };
    const limit = o.limit || 200, rootId = o.rootId || 0, hay = o.hay || [];
    const near = [], far = [];
    for (let id = 1; id < N.length; id++) {
      const h = hay[id] !== undefined ? hay[id] : (hay[id] = normalizeQuery(N[id].m + N[id].t));
      if (!terms.every(t => h.includes(t))) continue;
      (rootId && scopeOf(N, id, o.scopeDepth) === rootId ? near : far).push(id);
    }
    // 科判字完全相同（輸入「丙一」）的科排在最前
    const exact = normalizeQuery(query);
    const all = near.concat(far);
    const head = all.filter(id => normalizeQuery(N[id].m) === exact);
    const ids = head.length ? head.concat(all.filter(id => normalizeQuery(N[id].m) !== exact)) : all;
    return { ids: ids.slice(0, limit), total: ids.length, inScope: near.length };
  }

  /** 地標列的位置字樣：「第 126／1,804 科」（2026-12-02 起取代百分比，免得被看成讀完幾成） */
  function posLabel(id, total) {
    const f = x => Number(x).toLocaleString('en-US');
    return `第 ${f(id)}／${f(total)} 科`;
  }

  /**
   * 搜尋篇名（2026-12-02）：讀者常打品名（「譬喻品」），但品名是檔名不是科名。
   * 檔名（去掉「長老-」之類前綴不影響，正規化後比對）含有全部關鍵字的篇，回傳該篇第一科。
   * @returns {{ f: number, id: number, name: string }[]}
   */
  function searchFiles(payload, N, query) {
    const terms = String(query || '').split(/[\s\u3000]+/).map(normalizeQuery).filter(Boolean);
    const files = (payload && payload.files) || [];
    if (!terms.length || files.length < 2) return [];
    const first = new Map();
    for (let id = 1; id < N.length; id++) if (N[id].f >= 0 && !first.has(N[id].f)) first.set(N[id].f, id);
    const out = [];
    files.forEach((name, f) => {
      const h = normalizeQuery(name);
      if (first.has(f) && terms.every(t => h.includes(t))) out.push({ f, id: first.get(f), name });
    });
    return out;
  }

  /**
   * 一篇講記涵蓋的科：第一科、最後一科、科數（地標列換篇時的「本篇從 X 講到 Y」）。
   * @returns {{ first: number, last: number, count: number } | null}
   */
  function fileSpan(N, f) {
    let first = 0, last = 0, count = 0;
    for (let x = 1; x < N.length; x++) if (N[x].f === f) { if (!first) first = x; last = x; count++; }
    return count ? { first, last, count } : null;
  }

  /** 前後科和目前這一科的關係：前一科常是上層、後一科常是子科，按鈕上要寫出來，免得兩邊同名分不出 */
  function navRel(N, id, t) {
    if (!t || !N[id]) return '';
    if (N[id].p === t) return '上層';
    if (N[t] && N[t].p === id) return '子科';
    return '';
  }

  // 前後科（文件順序）：首科沒有前一科、末科沒有後一科，回傳 0
  function navTargets(N, id) {
    return { prev: id > 1 && N[id - 1] ? id - 1 : 0, next: N[id + 1] ? id + 1 : 0 };
  }
  // 前後科按鈕上的字：寫該科的科判字與科名；沒有（首末科）時寫 edge
  function navLabel(n, edge) {
    return n ? `${n.m || ''} ${shortTitle(n.t, (n.k || []).length)}`.trim() : edge;
  }

  /**
   * 顯示用的科名：拿掉「(分四科)」「（分二科）」這類科數註記（v4.27.9）。
   * 樹上已有「分N」小字，路徑、膠囊、選單只需要科名；完整原文仍在滑過提示裡。
   */
  const CNUM = { '〇': 0, '零': 0, '一': 1, '二': 2, '三': 3, '四': 4, '五': 5, '六': 6, '七': 7, '八': 8, '九': 9 };
  function cnNum(x) {
    let total = 0, cur = 0;
    for (const c of x) {
      if (c === '百') { total += (cur || 1) * 100; cur = 0; } else if (c === '十') { total += (cur || 1) * 10; cur = 0; } else cur = CNUM[c] ?? 0;
    }
    return /[十百]/.test(x) ? total + cur : Number([...x].map(c => CNUM[c] ?? '').join(''));
  }
  function shortTitle(t, kids) {
    let s = String(t || '').replace(/[（(]分[〇零一二三四五六七八九十百\d]+科[）)]/g, '').trim();
    // 原文常把子科數直接接在科名後（「總標綱要二」「略辨地名2」）：數字剛好等於實際子科數才去掉（v4.27.21）
    const m = kids > 0 && s.match(/^(.*?[^〇零一二三四五六七八九十百\d])([〇零一二三四五六七八九十百]+|\d+)$/);
    if (m && m[1].trim() && (/^\d+$/.test(m[2]) ? Number(m[2]) : cnNum(m[2])) === kids) s = m[1].trim();
    return s || String(t || '');
  }

  /**
   * 單擊／雙擊分流（v4.26.0；2026-12-02 起側欄不再使用，留給測試與日後需要）：有子科的列，單擊跳到該科、雙擊展開／收合。
   * 第一下先等 delay 毫秒；期間同一列再點一下就算雙擊（不跳轉、只切換），
   * 否則時間到才當單擊。點了別列時，前一列待決的單擊立即生效。
   * 不靠瀏覽器的 dblclick 事件：手機上的雙點也走同一條路。
   * @param {number} delay
   * @param {{ set: Function, clear: Function }} [timers] 測試時注入
   */
  function makeTapGate(delay, timers) {
    const T = timers || { set: (f, ms) => setTimeout(f, ms), clear: h => clearTimeout(h) };
    let pending = null;
    function flush() {
      if (!pending) return;
      const p = pending;
      pending = null;
      T.clear(p.h);
      p.single(p.key);
    }
    return {
      tap(key, single, double) {
        if (pending && pending.key === key) {
          T.clear(pending.h);
          pending = null;
          double(key);
          return 'double';
        }
        flush();
        const p = { key, single };
        p.h = T.set(() => { if (pending === p) { pending = null; single(key); } }, delay);
        pending = p;
        return 'pending';
      },
      flush,
      cancel() { if (pending) { T.clear(pending.h); pending = null; } },
      get pendingKey() { return pending ? pending.key : null; },
    };
  }

  /**
   * 講次選單的一行說明：只顯示 frontmatter round_note 手寫的說明（v4.27.1 起不再自動摘要內容）。
   * @param {object} r - payload.rounds 的一項
   * @returns {string}
   */
  function roundDetail(r) {
    return (r && r.note) || '';
  }

  /**
   * 講次選單的分組。伺服器有 roundGroups 就照用；舊快取沒有時每輪自成一組、以年份地點為題。
   * @returns {{ topic: string, rounds: number[] }[]}
   */
  function roundGroups(payload) {
    const rounds = (payload && payload.rounds) || [];
    if (payload && Array.isArray(payload.roundGroups) && payload.roundGroups.length) return payload.roundGroups;
    return rounds.map((r, i) => ({ topic: r.topic || r.label, rounds: [i] }));
  }

  /**
   * 範圍選單的選項：範圍那一層的科，依上層分組。只有一個上層（或範圍就在最上層）時不分組。
   * @returns {{ parent: number, items: object[] }[]} parent 為 0 表示不加分組標題
   */
  function scopeOptions(N, depth) {
    const groups = [], byParent = new Map();
    for (const n of N) {
      if (n.id === 0 || n.d !== depth) continue;
      const p = n.p > 0 ? n.p : 0;
      let g = byParent.get(p);
      if (!g) { g = { parent: p, items: [] }; byParent.set(p, g); groups.push(g); }
      g.items.push(n);
    }
    if (groups.length <= 1) return groups.map(g => ({ parent: 0, items: g.items }));
    return groups;
  }

  /** 地標列路徑收合時保留幾層（含目前科）：手機 2 層、桌機 3 層。 */
  function pathKeep(width) {
    return width <= 768 ? 2 : 3;
  }

  /**
   * 講次按鈕上的字（v4.27.8）。
   * @returns {{ content: string, round: string, count: string, title: string }}
   *   content：分好幾段內容時才有（目前這一段的內容名），round：目前講次，count：同一內容共幾講
   */
  function roundPickerLabel(payload) {
    const rounds = (payload && payload.rounds) || [];
    const groups = roundGroups(payload);
    const cur = payload ? payload.roundIndex : -1, cr = rounds[cur] || {};
    const cg = groups.find(g => g.rounds.includes(cur)) || { topic: cr.label || '', rounds: [cur] };
    const multi = groups.length > 1;
    return {
      content: multi ? cg.topic : '',
      round: cr.label || '',
      count: cg.rounds.length > 1 ? `共 ${cg.rounds.length} 講` : '',
      title: multi
        ? `這部經論有 ${groups.length} 段內容、共講過 ${rounds.length} 次；點此換內容或講次`
        : `這部經論講過 ${rounds.length} 次；點此換講次`,
    };
  }

  const DOUBLE_TAP_MS = 260;

  const api = {
    DOUBLE_TAP_MS, makeTapGate,
    SCOPE_DEPTH, FULL_LEVELS, INDENT, DEEP_INDENT, JUMP_GAP,
    expandNodes, ancestors, scopeOf, altFor, roundTarget, indentFor, computeExpanded, visibleRows,
    hereFromLine, headingSegments, juanOf, jumpScrollTop, spyLine, normalizeQuery, searchNodes,
    navTargets, navLabel, navRel, posLabel, fileSpan, searchFiles, roundDetail, roundGroups, scopeOptions, pathKeep, roundPickerLabel, shortTitle,
  };
  if (typeof document === 'undefined') return api;

  // ───────────── 瀏覽器接線 ─────────────

  const $ = id => document.getElementById(id);
  const esc = s => String(s).replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
  const LEAF_ICON = '<svg viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.6" aria-hidden="true"><path d="M4 1.8h5.5L12.5 5v9.2H4z"/><path d="M6.3 8h4M6.3 10.8h4"/></svg>';
  const MM_ICON = '<svg viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.5" aria-hidden="true"><rect x="1.5" y="6" width="4" height="4" rx="1"/><rect x="10.5" y="1.5" width="4" height="3" rx="1"/><rect x="10.5" y="6.5" width="4" height="3" rx="1"/><rect x="10.5" y="11.5" width="4" height="3" rx="1"/><path d="M5.5 8h2.5M8 3v10M8 3h2.5M8 8h2.5M8 13h2.5"/></svg>';
  const SPEAK_ICON = '<svg width="14" height="14" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.4" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M2.5 6.2v3.6h2.4L8.2 12.6V3.4L4.9 6.2z"/><path d="M10.4 5.8a3.2 3.2 0 010 4.4M12.2 4a5.8 5.8 0 010 8"/></svg>';
  const STORE = 'mdw-kepan-v1';
  const PATH_STORE = 'mdw-kepan-path-open';

  const S = {
    payload: null, N: null, dir: '', file: '', fileIndex: -1,
    rootId: 0, scopeAll: true, scopePick: '', hereId: 0,
    userOpen: new Set(), userClosed: new Set(), expanded: new Set(),
    rows: [], rowIndex: new Map(), focusId: null,
    anchors: [], anchorsDirty: true, barMax: 0, barFile: -2, intro: 0,
    loadToken: 0, busyInTree: false, busyTimer: null,
    hay: [], found: [], active: -1, composing: false,
    scopeDepth: SCOPE_DEPTH, pendingAlt: null, virtual: false,
    pathOpen: (() => { try { return localStorage.getItem('mdw-kepan-path-open') === '1'; } catch (_) { return false; } })(),
  };
  // 資料夾 → { list: payload[], none: Set<檔名>, wait: Map<檔名, Promise> }。
  // 同一資料夾可能有好幾棵樹（每輪一棵、合輯每篇一棵），依檔名找所屬的那棵。
  const payloadCache = new Map();

  function loadPrefs(dir) {
    try { const all = JSON.parse(localStorage.getItem(STORE)) || {}; return all[dir] || {}; } catch (_) { return {}; }
  }
  function savePrefs() {
    try {
      const all = JSON.parse(localStorage.getItem(STORE)) || {};
      // pick：讀者自己在範圍選單選過才記（'all' 全文／'part' 某一段）；沒選過就照預設「全文（不分組）」
      all[S.dir] = { open: [...S.userOpen].slice(-300), pick: S.scopePick || undefined };
      localStorage.setItem(STORE, JSON.stringify(all));
    } catch (_) { /* 私密模式等：不記也能用 */ }
  }

  async function fetchPayload(filePath) {
    const parts = filePath.split('/');
    const name = parts.pop().replace(/\.md$/i, '');
    const dir = parts.join('/');
    let c = payloadCache.get(dir);
    if (!c) payloadCache.set(dir, (c = { list: [], none: new Set(), near: new Map(), wait: new Map() }));
    const known = c.list.find(p => p.files.includes(name) || p.toc === name);
    if (known) return known;
    if (c.none.has(name)) return null;
    if (c.wait.has(name)) return c.wait.get(name);
    // 網路斷線、伺服器 5xx／429 是暫時的：只這一次當作沒有科判，不記進 none，下次開篇會再問
    // （以前一次失敗就整個工作階段都沒有科判，v4.27.17）
    const p = fetch('/api/kepan?path=' + encodeURIComponent(filePath))
      .then(r => (r.ok ? r.json() : { kepan: null, failed: true }))
      .then(j => { if (j.nearby) c.near.set(name, j.nearby); return j; })
      .catch(() => ({ kepan: null, failed: true }))
      .then(j => {
        const v = j.kepan || null;
        c.wait.delete(name);
        if (!v) { if (!j.failed) c.none.add(name); return null; }
        // 同一棵樹已經有了（例：從總目錄進來）就沿用同一份，避免側欄重設
        const same = c.list.find(x => (x.key || x.dir) === (v.key || v.dir));
        if (same) { if (!same.files.includes(name)) same.toc = name; return same; }
        if (!v.files.includes(name)) v.toc = name;
        c.list.push(v);
        return v;
      });
    c.wait.set(name, p);
    return p;
  }

  // ── 側欄分頁：科判系列時以「科判」取代「大綱」 ──
  // mode：true 科判系列；false 不是；'none' 本篇沒有科判標題、但同一部經的其他講次有（v4.27.8：
  // 科判與大綱兩個分頁都留著，科判分頁裡說明並列出可去的講次）
  function setTabMode(mode) {
    const on = mode === true, none = mode === 'none';
    // 總目錄頁（不在這棵樹的講次裡）：全書科判樹照樣可用，但讀者是來選講次的，
    // 不自動換到科判分頁，也不浮出「尚未進入科判」的前後科按鈕
    const index = on && S.fileIndex < 0;
    const kTab = document.querySelector('.sidebar-tab[data-tab="kepan"]');
    const tTab = document.querySelector('.sidebar-tab[data-tab="toc"]');
    if (!kTab || !tTab) return;
    const active = document.querySelector('.sidebar-tab.active');
    kTab.hidden = !on && !none;
    tTab.hidden = on;
    if (on && active === tTab) kTab.click();
    // 第一次讀到某部科判系列：從「檔案」自動換到「科判」分頁，讓人知道有科判樹（每部只一次；
    // 正在看搜尋結果時不搶走，v4.27.9）
    else if (on && !index && active && active.dataset.tab === 'files' && S.dir && !seenBook(S.dir)) kTab.click();
    if (on && !index && S.dir) markSeen(S.dir);
    if (!on && !none && active === kTab) tTab.click();
    $('kepanBar').hidden = !on;
    $('kepanNav').hidden = !on || index;
    document.body.classList.toggle('has-kepan', on);
    const panel = $('panelKepan');
    if (panel) panel.classList.toggle('is-none', none);
    if ($('kepanNone')) $('kepanNone').hidden = !none;
  }

  const SEEN_STORE = 'mdw-kepan-seen';
  function seenBook(dir) {
    try { return (JSON.parse(localStorage.getItem(SEEN_STORE)) || []).includes(dir); } catch (_) { return true; }
  }
  function markSeen(dir) {
    try {
      const all = JSON.parse(localStorage.getItem(SEEN_STORE)) || [];
      if (!all.includes(dir)) { all.push(dir); localStorage.setItem(SEEN_STORE, JSON.stringify(all.slice(-200))); }
    } catch (_) { /* 私密模式：每次都換也無妨 */ }
  }

  // 操作說明（v4.27.13）：原本樹頂有一條要按「知道了」才收的提示（v4.27.9），在私密瀏覽、
  // localStorage 被擋或舊快取時每次都冒出來、關不掉。改成搜尋框旁的「?」小鈕：
  // 說明只在按了才出現，點別處／Esc／再按一次就收；從沒看過的人鈕上有個小點，看過一次就不再有。
  // 記不住（私密模式）也只是多一個小點，不擋樹。
  const HINT_STORE = 'mdw-kepan-hint-done';
  function hintSeen() {
    try { return localStorage.getItem(HINT_STORE) === '1'; } catch (_) { return false; }
  }
  function helpHtml(touch) {
    const rows = [
      ['點科名', '跳到那一科閱讀，並展開子科'],
      ['點 ＋／−', '只展開、收合子科'],
      ['搜尋框', '打科名、科判字（如 丙一）或品名'],
      ['範圍選單', '只看其中一段，或全文'],
    ];
    rows.push(['樹狀圖小鈕', '打開整頁心智圖']);
    if (!touch) rows.push(['鍵盤 ↑↓←→、Enter', '在科判樹裡移動、展開、前往'], ['鍵盤 [ ／ ]', '前一科／後一科'], ['鍵盤 M', '整頁心智圖']);
    return '<div class="kepan-help-head"><span>科判樹怎麼用</span>'
      + '<button type="button" class="kepan-help-close" data-help-close aria-label="關閉說明">✕</button></div>'
      + '<dl class="kepan-help-list">' + rows.map(([k, v]) => `<dt>${esc(k)}</dt><dd>${esc(v)}</dd>`).join('') + '</dl>'
      // 三種看法的關係（2026-12-02 審計 #13，心智圖的「?」講同一件事）
      + '<p class="kepan-help-rel"><b>三種看法，同一份科判</b>：側欄科判樹邊讀邊看自己在哪裡；心智圖看整部的骨架；心智圖裡的「科判列表」一行一行讀。</p>';
  }
  function renderHint() {
    const btn = $('kepanHelpBtn');
    if (btn) btn.classList.toggle('is-new', !hintSeen());
  }
  function setHelp(open) {
    const btn = $('kepanHelpBtn'), box = $('kepanHelp');
    if (!btn || !box) return;
    if (open) {
      const touch = typeof matchMedia === 'function' && matchMedia('(hover: none)').matches;
      box.innerHTML = helpHtml(touch);
      try { localStorage.setItem(HINT_STORE, '1'); } catch (_) { /* 記不住也無妨 */ }
      btn.classList.remove('is-new');
    }
    box.hidden = !open;
    btn.setAttribute('aria-expanded', open ? 'true' : 'false');
  }
  function initHelp() {
    const btn = $('kepanHelpBtn'), box = $('kepanHelp');
    if (!btn || !box) return;
    renderHint();
    btn.addEventListener('click', e => { e.stopPropagation(); setHelp(box.hidden); });
    box.addEventListener('click', e => { if (e.target.closest('[data-help-close]')) { setHelp(false); btn.focus(); } });
    document.addEventListener('click', e => {
      if (!box.hidden && !box.contains(e.target) && e.target !== btn) setHelp(false);
    }, true);
    document.addEventListener('keydown', e => {
      if (e.key === 'Escape' && !box.hidden && !e.defaultPrevented) { e.preventDefault(); setHelp(false); btn.focus(); }
    });
  }

  /** 本篇沒有科判：說明，並列出本經有科判的講次（點了開那一講的第一篇） */
  function renderNone(near) {
    const box = $('kepanNone');
    if (!box) return;
    const list = (near.others || []).map(o =>
      `<button type="button" class="kepan-none-item" data-none-file="${esc(o.file)}">`
      + `<span class="kni-label">${esc(o.label)}</span>`
      + (o.topic && o.topic !== o.label ? `<span class="kni-topic">${esc(o.topic)}</span>` : '')
      + `<span class="kni-n">${o.n} 科</span></button>`).join('');
    box.innerHTML = `<p class="kepan-none-msg">本篇沒有科判標題。</p>`
      + `<p class="kepan-none-sub">《${esc(near.title)}》以下講次有科判，可以切過去看：</p>`
      + `<div class="kepan-none-list">${list}</div>`
      + `<p class="kepan-none-tip">本篇的段落請看「大綱」分頁。</p>`;
    box.dataset.dir = near.dir || '';
  }

  // ── 側欄樹 ──
  function rebuild() {
    const { N } = S;
    S.expanded = computeExpanded(N, S.userOpen, S.userClosed, S.hereId);
    S.rows = visibleRows(N, S.rootId, S.expanded);
    S.rowIndex = new Map(S.rows.map((id, i) => [id, i]));
    S.offs = null;
    renderRows();
  }

  // ── 列高：科名自動換行，每列高度不同（row-heights.js 估、畫出來後量實際高度更正）──
  const Rows = () => window.MdwRowHeights;
  const LINE = 1.4, PAD_Y = 8;   // 與 style.css .kepan-row 的 line-height、上下 padding 一致
  const rowTop = i => (S.offs ? S.offs[i] : i * ROW_HEIGHT);
  const rowH = i => (S.offs ? S.offs[i + 1] - S.offs[i] : ROW_HEIGHT);

  function setOffsets() {
    S.offs = Rows().offsets(S.rows.map(id => S.heights.get(id) || ROW_HEIGHT));
    $('kepanSpacer').style.height = S.offs[S.rows.length] + 'px';
  }

  /** 展開收合、換範圍、側欄寬度或字級變了：算好每一列的高度。只是版面變時，最上面那一列停在原處。 */
  function syncHeights() {
    const tree = $('kepanTree'), { N } = S;
    const width = tree.clientWidth, cs = getComputedStyle($('kepanSpacer')), tts = document.body.classList.contains('tts-enabled');
    const row = $('kepanSpacer').querySelector('.kepan-row');
    const style = row ? getComputedStyle(row) : cs, size = parseFloat(style.fontSize) || 14;
    const key = `${width}|${size}|${S.rootId}|${tts}`;
    if (!S.heights || S.heightKey !== key) {
      const keep = S.offs && S.heightKey && tree.scrollTop > 0;
      const at = keep ? Rows().indexAt(S.offs, tree.scrollTop) : 0, into = keep ? tree.scrollTop - S.offs[at] : 0;
      S.heights = new Map();
      S.heightKey = key;
      S.offs = null;
      estimate(width, size, `${style.fontWeight} ${size}px ${style.fontFamily}`, N);
      setOffsets();
      if (keep) tree.scrollTop = S.offs[at] + Math.min(into, rowH(at));
    } else if (!S.offs) {
      estimate(width, size, `${style.fontWeight} ${size}px ${style.fontFamily}`, N);
      setOffsets();
    }
  }
  function estimate(width, size, font, N) {
    if (width < 80) return;   // 分頁沒開、側欄收起：先當一行
    const base = S.rootId ? N[S.rootId].d : 0;
    for (const id of S.rows) {
      if (S.heights.has(id)) continue;
      const n = N[id], kids = n.k.length;
      // 縮排＋＋／−鈕＋科判字＋右側留白，各隔 6px；收合的科右邊還有「分N」
      const used = indentFor(n.d - base) + 8 + 18 + 6 + String(n.m).length * size + 6 + 10 + (kids && !S.expanded.has(id) ? 36 : 0);
      S.heights.set(id, Math.max(ROW_HEIGHT, Rows().lineCount(shortTitle(n.t, kids), width - used, size, font) * size * LINE + PAD_Y));
    }
  }
  /** 估的和實際不同就更正，並把畫面上的列移到對的位置；最上面看到的那一列不動。 */
  function settleHeights() {
    const tree = $('kepanTree');
    if (tree.clientWidth < 80) return;
    const at = Rows().indexAt(S.offs, tree.scrollTop);
    const els = $('kepanSpacer').querySelectorAll('.kepan-row');
    let above = 0, changed = false;
    const hs = Array.from(els, el => el.getBoundingClientRect().height);
    els.forEach((el, k) => {
      const id = +el.dataset.id, i = S.rowIndex.get(id), d = hs[k] - rowH(i);
      if (!hs[k] || Math.abs(d) < 0.5) return;
      if (i < at) above += d;
      S.heights.set(id, hs[k]);
      changed = true;
    });
    if (!changed) return;
    setOffsets();
    els.forEach(el => { el.style.top = rowTop(S.rowIndex.get(+el.dataset.id)) + 'px'; });
    if (Math.abs(above) >= 1) tree.scrollTop += above;
  }

  function renderRows() {
    const tree = $('kepanTree'), { N } = S;
    if (!tree || !N) return;
    syncHeights();
    const top = tree.scrollTop, h = tree.clientHeight || 600;
    const from = Math.max(0, Rows().indexAt(S.offs, top) - 6);
    const to = Math.min(S.rows.length, Rows().indexAt(S.offs, top + h) + 7);
    const onPath = new Set(S.hereId ? ancestors(N, S.hereId) : []);
    const base = S.rootId ? N[S.rootId].d : 0;
    const alt = S.payload && S.payload.rounds ? S.payload.alt : null;
    // 鍵盤（2026-12-02）：整棵樹只有一個 Tab 停點（roving tabindex）。焦點列不在畫出來的範圍時，
    // 停點給目前所在的科，再不然給畫面上第一列，Tab 一定進得來
    const shown = S.rows.slice(from, to);
    const tabId = shown.includes(S.focusId) ? S.focusId : shown.includes(S.hereId) ? S.hereId : shown[0];
    const active = document.activeElement;
    const hadFocus = !!(active && active.classList && active.classList.contains('kepan-row') && tree.contains(active));
    // 朗讀此科（2026-12-02，與大綱的「朗讀本節」、心智圖的「朗讀此科」一致）
    const canSpeak = !!(window.mdwTts && window.mdwTts.enabled() && window.MdwMindmap && window.MdwMindmap.speakRange);
    let html = '';
    for (let i = from; i < to; i++) {
      const id = S.rows[i], n = N[id], kids = n.k.length, open = S.expanded.has(id);
      const sib = n.p >= 0 && N[n.p] ? N[n.p].k : [id];
      const lv = n.d - base;
      let guides = '';
      // 深層只畫最近的一條線，避免一整排細線
      for (let a = 0; a < lv; a++) if (a < FULL_LEVELS || a === lv - 1) guides += `<i class="kepan-guide" style="left:${indentFor(a) + 15}px"></i>`;
      const cls = (kids ? 'is-branch' : 'is-leaf') + (id === S.hereId ? ' is-here' : onPath.has(id) ? ' is-onpath' : '');
      const toggle = kids
        ? `<button type="button" class="kepan-toggle" data-toggle tabindex="-1" title="${open ? '收合' : '展開'}（分${kids}科）" aria-label="${open ? '收合' : '展開'} ${esc(n.m + ' ' + shortTitle(n.t, (n.k || []).length))}（分${kids}科）" aria-expanded="${open}">${open ? '−' : '+'}</button>`
        : `<span class="kepan-leaf" title="末端科，點選閱讀">${LEAF_ICON}</span>`;
      html += `<div class="kepan-row ${cls}" data-id="${id}" role="treeitem" tabindex="${id === tabId ? 0 : -1}" aria-label="${esc(n.m + ' ' + shortTitle(n.t, kids))}${kids ? `，分 ${kids} 科` : ''}" aria-level="${n.d + 1}" aria-setsize="${sib.length}" aria-posinset="${sib.indexOf(id) + 1}"${kids ? ` aria-expanded="${open}"` : ''}${id === S.hereId ? ' aria-current="location"' : ''} style="top:${rowTop(i)}px;padding-left:${indentFor(lv) + 8}px" title="${esc(n.m + '、' + n.t)}（第 ${n.d + 1} 層）">`
        + guides + toggle + `<span class="kepan-mark">${esc(n.m)}</span><span class="kepan-title">${esc(shortTitle(n.t, (n.k || []).length))}</span>`
        + (alt && alt[id] && alt[id].length ? `<span class="kepan-alt-dot" title="其他講次也講到這一科：${esc(alt[id].map(h => (S.payload.rounds[h[0]] || {}).label).join('、'))}"></span>` : '')
        + (kids && !open ? `<span class="kepan-count">分${kids}</span>` : '')
        + (canSpeak ? `<button type="button" class="kepan-tts-btn" data-speak tabindex="-1" title="朗讀此科（讀到下一科之前）" aria-label="朗讀此科：${esc(n.m + ' ' + shortTitle(n.t, kids))}">${SPEAK_ICON}</button>` : '')
        + '</div>';
    }
    $('kepanSpacer').innerHTML = html;
    // 重畫會換掉列元素：原本焦點在樹裡，就還給同一科
    if (hadFocus && S.focusId != null) {
      const el = $('kepanSpacer').querySelector(`.kepan-row[data-id="${S.focusId}"]`);
      if (el) el.focus({ preventScroll: true });
    }
    settleHeights();
  }

  /** 鍵盤移到某一列：捲到看得見、重畫、給焦點 */
  function focusRow(id) {
    const tree = $('kepanTree'), i = S.rowIndex.get(id);
    if (i === undefined) return;
    S.focusId = id;
    const y = rowTop(i), h = rowH(i);
    if (y < tree.scrollTop) tree.scrollTop = y;
    else if (y + h > tree.scrollTop + tree.clientHeight) tree.scrollTop = y + h - tree.clientHeight;
    renderRows();
    const el = $('kepanSpacer').querySelector(`.kepan-row[data-id="${id}"]`);
    if (el) el.focus({ preventScroll: true });
  }

  /** 樹狀鍵盤：↑↓ 移動、→ 展開／進子科、← 收起／回上層、Home／End、Enter 或空白鍵前往（與檔案樹、大綱相同） */
  function treeKey(e) {
    const row = e.target.closest && e.target.closest('.kepan-row');
    if (!row || e.target !== row || e.altKey || e.ctrlKey || e.metaKey || !S.N) return;
    const id = +row.dataset.id, i = S.rowIndex.get(id), n = S.N[id];
    if (i === undefined) return;
    const open = S.expanded.has(id);
    switch (e.key) {
      case 'ArrowDown': focusRow(S.rows[Math.min(S.rows.length - 1, i + 1)]); break;
      case 'ArrowUp': focusRow(S.rows[Math.max(0, i - 1)]); break;
      case 'Home': focusRow(S.rows[0]); break;
      case 'End': focusRow(S.rows[S.rows.length - 1]); break;
      case 'ArrowRight':
        if (n.k.length && !open) { toggle(id); focusRow(id); } else if (n.k.length) focusRow(n.k[0]);
        break;
      case 'ArrowLeft':
        if (n.k.length && open) { toggle(id); focusRow(id); } else if (S.rowIndex.has(n.p)) focusRow(n.p);
        break;
      case 'Enter': case ' ': activate(id); break;
      default: return;
    }
    e.preventDefault();
  }

  // 講次選單（v4.27.0；v4.27.1 改稱講次、拿掉自動摘要）：以「講的內容」為主分組，同一內容才列出年份地點來選；只有一輪時不顯示
  function renderRounds() {
    const box = $('kepanRounds'), P = S.payload;
    if (!box) return;
    const rounds = P.rounds || [];
    box.hidden = rounds.length < 2;
    if (rounds.length < 2) { box.innerHTML = ''; return; }
    const groups = roundGroups(P);
    const cur = P.roundIndex;
    let menu = '';
    for (const g of groups) {
      const multi = g.rounds.length > 1;
      menu += `<div class="krm-group${multi ? ' is-multi' : ''}" role="group" aria-label="${esc(g.topic)}">`
        + `<div class="krm-topic"><span>${esc(g.topic)}</span>${multi ? `<span class="krm-badge">同一內容 ${g.rounds.length} 講</span>` : ''}</div>`;
      for (const i of g.rounds) {
        const r = rounds[i], on = i === cur;
        const size = `${r.n} 科` + (r.k > 1 ? `・${r.k} 篇` : '');
        const detail = roundDetail(r);
        menu += `<button type="button" class="krm-item${on ? ' is-current' : ''}" data-round="${i}" role="menuitemradio" aria-checked="${on}">`
          + `<span class="krm-line"><span class="krm-label">${esc(r.label)}</span><span class="krm-n">${size}</span></span>`
          + (detail ? `<span class="krm-detail">${esc(detail)}</span>` : '') + '</button>';
      }
      menu += '</div>';
    }
    // 按鈕（v4.27.8）：只有一段內容時一行「講次 2002–2003・共 2 講」；
    // 分好幾段內容（摩訶般若各品）時兩行，分別標「內容」與「講次」，不再寫「1／5 段」
    const pl = roundPickerLabel(P);
    box.innerHTML = `<button type="button" class="kepan-round-pick${pl.content ? '' : ' is-compact'}" id="kepanRoundPick" aria-haspopup="menu" aria-expanded="false" aria-controls="kepanRoundMenu" title="${esc(pl.title)}">`
      + (pl.content ? `<span class="krp-row"><span class="krp-k">內容</span><span class="krp-topic">${esc(pl.content)}</span></span>` : '')
      + `<span class="krp-row"><span class="krp-k">講次</span><span class="krp-value">${esc(pl.round)}</span>`
      + (pl.count ? `<span class="krp-meta">${esc(pl.count)}</span>` : '') + '</span>'
      + `<span class="krp-caret" aria-hidden="true">⌄</span></button>`
      + `<div class="kepan-round-menu" id="kepanRoundMenu" role="menu" aria-label="選擇講次" hidden>${menu}</div>`;
  }

  function setRoundMenu(open) {
    const pick = $('kepanRoundPick'), menu = $('kepanRoundMenu');
    if (!pick || !menu) return;
    menu.hidden = !open;
    pick.setAttribute('aria-expanded', String(open));
    if (open) {
      const cur = menu.querySelector('.krm-item.is-current') || menu.querySelector('.krm-item');
      if (cur) { cur.scrollIntoView({ block: 'nearest' }); cur.focus({ preventScroll: true }); }
    }
  }

  // 跳到另一輪：有對照的科就到那一科，否則到該輪第一篇
  function goRound(ri, viaAlt) {
    const P = S.payload;
    if (!P || !P.rounds || !P.rounds[ri] || ri === P.roundIndex) return;
    const t = viaAlt || roundTarget(P, S.N, S.hereId, ri);
    const file = (P.dir ? P.dir + '/' : '') + t.file + '.md';
    S.pendingAlt = t.id ? { key: P.dir + '#' + P.rounds[ri].label, id: t.id, line: t.line } : null;
    S.pendingHere = 0;
    if (typeof window.mdwOpenFile === 'function') {
      S.lockSpyUntil = Date.now() + 5000;
      window.mdwOpenFile(file, t.line || undefined);
    }
    if (window.innerWidth <= 768 && typeof window.mdwCloseMobileSidebars === 'function') window.mdwCloseMobileSidebars();
  }

  function renderScopeSelect() {
    const { N } = S, sel = $('kepanScope');
    // 第一項是整棵樹、不分組（v4.27.5 起固定寫「全文（不分組）」；書名已在側欄標題與地標列）
    // 範圍分屬不同上層時依上層分組（v4.27.7）：否則會出現兩個「乙一」分不出來
    let html = `<option value="0">${ALL_LABEL}</option>`;
    for (const g of scopeOptions(N, S.scopeDepth)) {
      const items = g.items.map(n => `<option value="${n.id}">${esc(n.m + ' ' + shortTitle(n.t, (n.k || []).length))}</option>`).join('');
      html += g.parent ? `<optgroup label="${esc(N[g.parent].m + ' ' + shortTitle(N[g.parent].t, (N[g.parent].k || []).length))}">${items}</optgroup>` : items;
    }
    sel.innerHTML = html;
    sel.value = String(S.rootId);
  }

  function setScope(id, announce) {
    if (S.rootId === id) return;
    S.rootId = id;
    $('kepanScope').value = String(id);
    $('kepanTree').scrollTop = 0;
    if (announce && id && Date.now() > (S.quietUntil || 0)) {
      const t = $('kepanToast');
      t.textContent = `已進入 ${S.N[id].m} ${S.N[id].t}`;
      t.hidden = false;
      clearTimeout(t._timer);
      t._timer = setTimeout(() => { t.hidden = true; }, 2500);
    }
  }

  function keepVisible(id) {
    const tree = $('kepanTree'), i = S.rowIndex.get(id);
    if (i === undefined || !tree.clientHeight) return;
    const y = rowTop(i);
    if (y < tree.scrollTop || y + rowH(i) > tree.scrollTop + tree.clientHeight) tree.scrollTop = y - tree.clientHeight * 0.35;
  }

  function setHere(id, fromScroll) {
    if (!id || id === S.hereId) return;
    const tree = $('kepanTree');
    const anchor = S.hereId && S.rowIndex.has(S.hereId) ? rowTop(S.rowIndex.get(S.hereId)) - tree.scrollTop : null;
    const sc = scopeOf(S.N, id, S.scopeDepth);
    const crossed = !S.scopeAll && sc !== S.rootId;
    if (crossed) setScope(sc, S.hereId !== 0);
    S.hereId = id;
    rebuild();
    // 沿主幹往下讀時，目前所在的列停在原來的高度附近，不跳
    if (anchor !== null && !crossed && S.rowIndex.has(id)) tree.scrollTop = rowTop(S.rowIndex.get(id)) - anchor;
    renderRows();
    if (!fromScroll || !S.busyInTree) keepVisible(id);
    renderBar();
    // 心智圖（kepan-mindmap.js）跟著目前閱讀位置走，末端科停留夠久記為讀過
    document.dispatchEvent(new CustomEvent('mdw:kepan-here', { detail: { id } }));
  }

  function toggle(id) {
    const tree = $('kepanTree');
    const before = rowTop(S.rowIndex.get(id)) - tree.scrollTop;
    if (S.expanded.has(id)) { S.userOpen.delete(id); S.userClosed.add(id); }
    else { S.userOpen.add(id); S.userClosed.delete(id); }
    rebuild();
    if (S.rowIndex.has(id)) tree.scrollTop = rowTop(S.rowIndex.get(id)) - before;   // 被點的那一列不動
    renderRows();
    savePrefs();
  }

  // ── 閱讀框：地標列、完整路徑、前後科 ──
  function renderBar() {
    const { N } = S, id = S.payload ? S.hereId : 0;   // 沒有科判資料時一律當作「尚未進入科判」
    if (!id) {
      // 還沒進入任何一科（總目錄、第一個科判標題之前的篇）：不留上一篇的地標列與路徑；
      // 前後科按鈕仍可用，「後一科」帶讀者進到第一科（v4.27.17）
      const bar = $('kepanBar');
      if (bar) bar.hidden = true;
      S.barMax = 0;
      const t0 = N && S.payload ? navTargets(N, 0) : { prev: 0, next: 0 };
      setNavBtn($('kepanPrev'), null, '前一科', '尚未進入科判');
      setNavBtn($('kepanNext'), t0.next ? N[t0.next] : null, '後一科', '本篇沒有科判');
      return;
    }
    const kb = $('kepanBar');
    if (kb && kb.hidden && document.body.classList.contains('has-kepan')) kb.hidden = false;
    const juan = juanOf(document.title);
    const pct = Math.round(id / (N.length - 1) * 100);
    const P = S.payload;
    const a = altFor(P, N, id);
    const alt = a ? `<span class="kepan-alt" title="${esc(a.id === id ? '同一科在其他講次也講過，點講次名稱過去' : `上層「${N[a.id].m} ${shortTitle(N[a.id].t, (N[a.id].k || []).length)}」在其他講次也講過`)}">其他講次：`
      + a.hits.map(h => `<a href="#" data-alt-round="${h[0]}" data-alt-id="${h[3]}" data-alt-file="${esc(h[1])}" data-alt-line="${h[2]}">${esc(P.rounds[h[0]].label)}</a>`).join('')
      + '</span>' : '';
    $('kepanLandmark').innerHTML =
      (juan ? `<span>卷${esc(juan)}</span>` : '')
      + (N[id].pg ? `<span>《披尋記》p.${N[id].pg}</span>` : '')
      + `<span>第 ${N[id].d + 1} 層</span>`
      + `<button type="button" class="kepan-mm-btn" data-mm-open title="整頁心智圖（鍵盤 M）" aria-label="打開整頁心智圖">${MM_ICON}<span>心智圖</span></button>`
      + `<span class="kepan-progress" title="目前這一科在「${esc(P.title)}」全部 ${N.length - 1} 科中的位置（不是讀完的比例）"><i style="width:${pct}%"></i></span><span class="kepan-pos">${posLabel(id, N.length - 1)}</span>`
      + alt;
    // 路徑預設只留最後幾層（目前科一定看得到），前面收成「⋯ 上 N 層」，點了展開完整路徑（v4.27.7）
    const chain = ancestors(N, id).concat(id);
    const keep = pathKeep(window.innerWidth);
    const hidden = S.pathOpen ? 0 : Math.max(0, chain.length - keep);
    const links = chain.slice(hidden).map(x => {
      const n = N[x], sib = N[n.p].k;
      const pos = sib.length > 1 ? `<small>${sib.indexOf(x) + 1}/${sib.length}</small>` : '';
      return `<a href="#" data-go="${x}"${x === id ? ' class="is-current" aria-current="location"' : ''} title="${esc(n.m + '、' + n.t)}">${esc(n.m)} ${esc(shortTitle(n.t, (n.k || []).length))}${pos}</a>`;
    }).join('<span class="kepan-sep">›</span>');
    const more = hidden
      ? `<button type="button" class="kepan-path-more" data-path-toggle aria-expanded="false" title="顯示完整路徑：${esc(chain.slice(0, hidden).map(x => N[x].m + ' ' + shortTitle(N[x].t, (N[x].k || []).length)).join(' › '))}">⋯ 上 ${hidden} 層</button><span class="kepan-sep">›</span>`
      : '';
    const less = S.pathOpen && chain.length > keep
      ? `<button type="button" class="kepan-path-more is-open" data-path-toggle aria-expanded="true" title="只顯示最後幾層">收起</button>` : '';
    const path = $('kepanPath');
    path.innerHTML = more + links + less;
    // 剛換到另一篇、還在第一科：手機先收起路徑那一行，經文早一點出來（.is-intro）；
    // 「本篇從 X 講到 Y」放在滑過說明與本篇小卡（title-card.js），不佔版面
    const f = S.fileIndex;   // 目前打開的這一篇（開頭還在上一篇最後一科時，N[id].f 是上一篇）
    if (f !== S.barFile) { S.barFile = f; S.intro = f >= 0 ? id : 0; }
    else if (S.intro && S.intro !== id) S.intro = 0;
    kb.classList.toggle('is-intro', !!S.intro && !S.pathOpen);
    $('kepanLandmark').title = spanText();
    if (S.pathOpen) path.scrollTop = path.scrollHeight;   // 展開後若仍在列內捲動，停在目前科
    const t = navTargets(N, id), nx = t.next ? N[t.next] : null, pv = t.prev ? N[t.prev] : null;
    setNavBtn($('kepanPrev'), pv, '前一科', '已是第一科', navRel(N, id, t.prev));
    setNavBtn($('kepanNext'), nx, '後一科', '已是最後一科', navRel(N, id, t.next));
  }

  /** 「本篇從 甲一 序分 講到 己二 …，共 55 科」；不是科判系列、或本篇只有一科時回空字串。 */
  function spanText() {
    const { N, payload } = S;
    const span = N && payload && S.fileIndex >= 0 ? fileSpan(N, S.fileIndex) : null;
    if (!span || span.last === span.first) return '';
    const name = x => `${N[x].m} ${shortTitle(N[x].t, N[x].k.length)}`;
    return `本篇從 ${name(span.first)} 講到 ${name(span.last)}，共 ${span.count.toLocaleString('en-US')} 科`;
  }

  // 前後科按鈕：按鈕上寫該科科名（不寫目前科名）；首末科停用
  function setNavBtn(btn, n, kind, edge, rel) {
    if (!btn) return;
    const name = navLabel(n, edge);
    btn.disabled = !n;
    const span = btn.querySelector('.kepan-nav-name');
    if (span) {
      span.textContent = name;
      // 「子科・」「上層・」另放一個小標，名字本身保持乾淨（截斷、測試都只看名字）
      let tag = btn.querySelector('.kepan-nav-rel');
      if (!tag) { tag = document.createElement('span'); tag.className = 'kepan-nav-rel'; span.before(tag); }
      tag.textContent = rel && n ? rel + '・' : '';
      tag.hidden = !(rel && n);
    } else btn.textContent = (rel && n ? rel + '・' : '') + name;
    btn.title = n ? `${kind}：${n.m}、${n.t}（鍵盤 ${kind === '前一科' ? '[' : ']'}）` : edge;
    // 名稱要包含按鈕上看得到的字（語音控制說「上層・甲一…」才點得到，axe label-content-name-mismatch）
    btn.setAttribute('aria-label', n ? `${kind}：${rel ? rel + '・' : ''}${name}` : edge);
  }

  // 點側欄或路徑上的科：打開所在講記並捲到該科標題
  function goTo(id) {
    const { N, payload } = S;
    let target = id;
    while (!N[target].l && N[target].k.length) target = N[target].k[0];
    const n = N[target];
    if (n.f < 0) return;
    const file = (payload.dir ? payload.dir + '/' : '') + payload.files[n.f] + '.md';
    S.pendingHere = id;
    S.pendingLine = n.l;
    if (file === S.file) {
      // 先把地標列換成目標科（路徑長短會改變列高），再依新的列高捲動
      setHere(id);
      scrollToLine(n.l);
    } else if (typeof window.mdwOpenFile === 'function') {
      // 換檔期間舊文件的捲動事件不算數；先把側欄標到目標科
      S.lockSpyUntil = Date.now() + 5000;
      setHere(id);
      window.mdwOpenFile(file, n.l);
    }
    if (window.innerWidth <= 768 && typeof window.mdwCloseMobileSidebars === 'function') window.mdwCloseMobileSidebars();
  }

  /** 閱讀框頂端黏性地標列目前的高度（會換行、手機上更高，隨所在的科而變）。 */
  function barHeight() {
    const bar = $('kepanBar');
    const h = bar && !bar.hidden ? bar.getBoundingClientRect().height || 0 : 0;
    if (h > S.barMax) S.barMax = h;
    return h;
  }

  function scrollToLine(line) {
    if (S.virtual) {
      // 大檔：目標段落可能還沒掛上，交給 app.js 的虛擬捲動（它也會讓開地標列）
      S.lockSpyUntil = Date.now() + 1500;
      if (typeof window.mdwScrollToLine === 'function') {
        Promise.resolve(window.mdwScrollToLine(line)).then(() => { S.lockSpyUntil = Date.now() + 300; });
      }
      return;
    }
    const content = $('content'), el = document.getElementById('L' + line);
    if (!content || !el) return;
    const target = el.closest('h1, h2, h3, h4, h5, h6') || el;
    const top = jumpScrollTop(target.getBoundingClientRect().top, content.getBoundingClientRect().top, content.scrollTop, barHeight());
    S.lockSpyUntil = Date.now() + 400;
    content.scrollTop = top;
  }

  // ── 捲動定位 ──
  function collectAnchors() {
    const content = $('content'), hs = S.payload.heads[S.fileIndex] || [];
    const cTop = content.getBoundingClientRect().top - content.scrollTop;
    S.anchors = [];
    for (const [line] of hs) {
      const el = document.getElementById('L' + line);
      if (!el) continue;
      const h = el.closest('h1, h2, h3, h4, h5, h6') || el;
      S.anchors.push([h.getBoundingClientRect().top - cTop, line]);
    }
    S.anchorsDirty = false;
  }

  function spy() {
    if (!S.payload || S.fileIndex < 0) return;
    if (S.lockSpyUntil && Date.now() < S.lockSpyUntil) return;
    let line = 0;
    if (S.virtual) line = virtualSpyLine();
    else {
      if (S.anchorsDirty) collectAnchors();
      const y = spyLine($('content').scrollTop, S.barMax);
      for (const [top, l] of S.anchors) { if (top <= y) line = l; else break; }
    }
    const id = hereFromLine(S.payload, S.fileIndex, line);
    if (!id) {
      // 本篇與它之前的篇都沒有科判標題：清掉上一篇留下的目前科（否則地標列、前後科會指著別篇）
      S.pendingHere = 0;
      if (S.hereId) { S.hereId = 0; rebuild(); renderBar(); }
      return;
    }
    // 剛點選的上層科與子科共用同一行標題時，保留點選的那一層
    // 同一行並列的多個終端科（共用一段文）也算：點了「辛一」不要被改回同行最後的「辛二」
    const sameLine = S.pendingHere && S.N[id] && S.N[S.pendingHere] && S.N[id].f === S.N[S.pendingHere].f && S.N[id].l === S.N[S.pendingHere].l;
    if (S.pendingHere && (id === S.pendingHere || sameLine || ancestors(S.N, id).includes(S.pendingHere))) {
      if (S.N[S.pendingHere].l === line || !line) return setHere(S.pendingHere, true);
    }
    S.pendingHere = 0;
    setHere(id, true);
  }

  /**
   * 大檔（虛擬捲動）的閱讀位置：只有附近幾段掛在畫面上，不能事先量好所有標題。
   * 以畫面頂端那一行為底，再看已掛上的科判標題有沒有已經捲進地標列下緣。
   */
  function virtualSpyLine() {
    const top = typeof window.mdwVirtualTopLine === 'function' ? window.mdwVirtualTopLine() : -1;
    let line = top > 0 ? top : 0;
    const content = $('content'), hs = S.payload.heads[S.fileIndex] || [];
    const y = content.getBoundingClientRect().top + S.barMax + JUMP_GAP + 4;
    for (const [l] of hs) {
      if (l <= line) continue;
      const el = document.getElementById('L' + l);
      if (!el) continue;
      const h = el.closest('h1, h2, h3, h4, h5, h6') || el;
      if (h.getBoundingClientRect().top <= y) line = l; else break;
    }
    return line;
  }

  // 一行多層的科判標題，改繪成由淺到深的階梯；保留行號錨點與標題 id
  function restyleHeadings() {
    if (S.payload.chapters) return;   // 章節式標題本來就一行一層，不必改繪
    const hs = S.payload.heads[S.fileIndex] || [];
    for (const [line] of hs) {
      const el = document.getElementById('L' + line);
      const h = el && el.closest('h1, h2, h3, h4, h5, h6, p');   // 純文字科判行渲染成 <p>
      if (!h || h.classList.contains('kepan-heading')) continue;
      const segs = headingSegments(h.textContent);
      if (!segs.length) continue;
      // 行號錨點原封不動搬回去：app.js 的行號快取與「跳到某行」都指向這些節點
      const anchors = Array.from(h.querySelectorAll('.line-anchor'));
      h.classList.add('kepan-heading');
      h.textContent = '';
      anchors.forEach(a => h.appendChild(a));
      h.insertAdjacentHTML('beforeend', segs.map(s =>
        `<span class="kepan-seg">${s.mark ? `<span class="kepan-mark">${esc(s.mark)}</span>` : ''}${esc(s.title)}${s.split ? `<small>${esc(s.split)}</small>` : ''}</span>`).join(''));
    }
  }

  // ── 快速搜尋科名（v4.21.0）：下拉選單下方的搜尋框，結果暫時取代樹 ──
  const RESULT_LIMIT = 200;

  function markHit(text, query) {
    const lower = text.toLowerCase(), on = new Array(text.length).fill(false);
    for (const t of String(query).toLowerCase().split(/[\s\u3000]+/).filter(Boolean)) {
      const i = lower.indexOf(t);
      if (i >= 0) for (let j = i; j < i + t.length; j++) on[j] = true;
    }
    let html = '', open = false;
    for (let j = 0; j < text.length; j++) {
      if (on[j] !== open) { html += on[j] ? '<mark>' : '</mark>'; open = on[j]; }
      html += esc(text[j]);
    }
    return html + (open ? '</mark>' : '');
  }

  function runSearch() {
    const input = $('kepanSearch'), box = $('kepanResults');
    if (!input || !S.N) return;
    const q = input.value.trim();
    $('kepanSearchClear').hidden = !input.value;
    if (!q) { showResults(false); return; }
    const r = searchNodes(S.N, q, { rootId: S.rootId, limit: RESULT_LIMIT, hay: S.hay, scopeDepth: S.scopeDepth });
    const { total, inScope } = r;
    const files = searchFiles(S.payload, S.N, q);
    const ids = files.map(x => x.id).concat(r.ids);
    S.found = ids;
    S.active = ids.length ? 0 : -1;
    const { N } = S;
    const head = [files.length ? `找到 ${files.length} 篇` : '',
      total ? `${total} 科${S.rootId && inScope && inScope < total ? `（目前範圍內 ${inScope}）` : ''}${total > r.ids.length ? `，先列 ${r.ids.length} 科` : ''}` : ''].filter(Boolean);
    let html = `<div class="kepan-results-head" role="presentation">`
      + (head.length ? (files.length ? '' : '找到 ') + head.join('、') : '沒有符合的科名或篇名')
      + `<span class="kepan-results-keys">Enter 前往・Esc 清除</span></div>`;
    files.forEach((x, i) => {
      const n = N[x.id];
      html += `<div class="kepan-hit is-file${i === S.active ? ' is-active' : ''}" id="kepanHit${i}" role="option" aria-selected="${i === S.active}" data-hit="${x.id}" title="${esc(x.name)}">`
        + `<div class="kepan-hit-title"><span class="kepan-mark">篇</span>${markHit(x.name, q)}</div>`
        + `<div class="kepan-hit-where">從 ${esc(n.m + ' ' + shortTitle(n.t, (n.k || []).length))} 開始</div></div>`;
    });
    r.ids.forEach((id, j) => {
      const i = j + files.length;
      const n = N[id], sc = scopeOf(N, id, S.scopeDepth), par = n.p > 0 ? N[n.p] : null;
      const where = [sc && sc !== id ? N[sc].m + ' ' + shortTitle(N[sc].t, (N[sc].k || []).length) : '', par && par.id !== sc ? par.m + ' ' + shortTitle(par.t, (par.k || []).length) : '']
        .filter(Boolean).join(' › ');
      html += `<div class="kepan-hit${i === S.active ? ' is-active' : ''}" id="kepanHit${i}" role="option" aria-selected="${i === S.active}" data-hit="${id}" title="${esc(n.m + '、' + n.t)}">`
        + `<div class="kepan-hit-title"><span class="kepan-mark">${markHit(n.m, q)}</span>${markHit(n.t, q)}</div>`
        + `<div class="kepan-hit-where">${esc(where)}<small class="kepan-hit-level">第 ${n.d + 1} 層</small></div></div>`;
    });
    box.innerHTML = html;
    box.scrollTop = 0;
    showResults(true);
  }

  function showResults(on) {
    const input = $('kepanSearch'), box = $('kepanResults');
    if (!box) return;
    box.hidden = !on;
    $('kepanTree').hidden = on;
    input.setAttribute('aria-expanded', String(on));
    if (on && S.active >= 0) input.setAttribute('aria-activedescendant', 'kepanHit' + S.active);
    else input.removeAttribute('aria-activedescendant');
    if (!on) { S.found = []; S.active = -1; box.innerHTML = ''; requestAnimationFrame(renderRows); }
  }

  function clearSearch() {
    const input = $('kepanSearch');
    if (!input) return;
    input.value = '';
    $('kepanSearchClear').hidden = true;
    showResults(false);
  }

  function setActive(i) {
    if (!S.found.length) return;
    const n = S.found.length;
    S.active = (i + n) % n;
    const box = $('kepanResults');
    box.querySelectorAll('.kepan-hit.is-active').forEach(el => { el.classList.remove('is-active'); el.setAttribute('aria-selected', 'false'); });
    const el = $('kepanHit' + S.active);
    if (el) {
      el.classList.add('is-active');
      el.setAttribute('aria-selected', 'true');
      el.scrollIntoView({ block: 'nearest' });
    }
    $('kepanSearch').setAttribute('aria-activedescendant', 'kepanHit' + S.active);
  }

  // 選了一個結果：清掉搜尋、回到樹並把該科攤開在畫面上，同時打開所在講記捲到那裡
  function chooseHit(id) {
    if (!id || !S.N[id]) return;
    clearSearch();
    for (const a of ancestors(S.N, id)) S.userClosed.delete(a);
    S.busyInTree = false;
    if (!S.scopeAll) setScope(scopeOf(S.N, id, S.scopeDepth), false);
    if (id === S.hereId) { rebuild(); keepVisible(id); }
    goTo(id);
    requestAnimationFrame(() => { renderRows(); keepVisible(id); });
  }

  function initSearch() {
    const input = $('kepanSearch');
    if (!input) return;
    input.addEventListener('compositionstart', () => { S.composing = true; });
    input.addEventListener('compositionend', () => { S.composing = false; runSearch(); });
    input.addEventListener('input', e => {
      // 注音、倉頡等輸入法選字時不搜尋，選定後（compositionend）再搜
      if (S.composing || e.isComposing) return;
      runSearch();
    });
    input.addEventListener('keydown', e => {
      if (e.isComposing || S.composing || e.keyCode === 229) return;
      if (e.key === 'ArrowDown') { e.preventDefault(); setActive(S.active + 1); }
      else if (e.key === 'ArrowUp') { e.preventDefault(); setActive(S.active - 1); }
      else if (e.key === 'Enter') {
        e.preventDefault();
        if (!S.found.length && input.value.trim()) runSearch();
        if (S.found.length) chooseHit(S.found[Math.max(0, S.active)]);
      } else if (e.key === 'Escape') {
        if (input.value) { e.preventDefault(); e.stopPropagation(); clearSearch(); }
        else input.blur();
      }
    });
    $('kepanSearchClear').addEventListener('click', () => { clearSearch(); input.focus(); });
    $('kepanResults').addEventListener('mousedown', e => { if (e.target.closest('[data-hit]')) e.preventDefault(); });
    $('kepanResults').addEventListener('click', e => {
      const hit = e.target.closest('[data-hit]');
      if (hit) chooseHit(+hit.dataset.hit);
    });
  }

  // ── 對外：由 app.js 呼叫 ──
  async function onDocumentRendered(filePath) {
    const token = ++S.loadToken;
    if (!filePath || /^(?:dict|internal):/.test(filePath)) { setTabMode(false); return; }
    const payload = await fetchPayload(filePath);
    if (token !== S.loadToken) return;
    if (!payload) {
      const parts = filePath.split('/'), nm = parts.pop().replace(/\.md$/i, '');
      const c = payloadCache.get(parts.join('/'));
      const near = c && c.near.get(nm);
      S.payload = null;
      S.hereId = 0;   // 換到沒有科判的篇（例：kepan: false 的總目錄）：不留上一篇的所在科，否則 resize 會拿 null 畫地標列
      if (near) { renderNone(near); setTabMode('none'); } else setTabMode(false);
      return;
    }
    const name = filePath.split('/').pop().replace(/\.md$/i, '');
    if (S.payload !== payload) {
      S.payload = payload;
      S.N = expandNodes(payload);
      S.barFile = -2; S.intro = 0;
      S.dir = payload.key || payload.dir;
      S.scopeDepth = payload.scopeDepth === undefined ? SCOPE_DEPTH : payload.scopeDepth;
      S.hereId = 0;
      // 從另一輪的「另講」或講輪鈕過來：換成這棵樹裡的那一科
      const pa = S.pendingAlt;
      S.pendingAlt = null;
      if (pa && pa.key === S.dir && S.N[pa.id]) { S.pendingHere = pa.id; S.pendingLine = S.N[pa.id].l || pa.line; }
      else S.pendingHere = 0;
      const prefs = loadPrefs(S.dir);
      S.userOpen = new Set(prefs.open || []);
      S.userClosed = new Set();
      // v4.27.12 起預設「全文（不分組）」；只有讀者自己選過某一段才跟著讀到的段落換範圍。
      // 舊版存的 all:false 分不出是選過還是只展開過，一律當沒選過
      S.scopePick = prefs.pick === 'part' || prefs.pick === 'all' ? prefs.pick : '';
      S.scopeAll = S.scopePick !== 'part';
      S.rootId = -1;
      S.hay = [];
      clearSearch();
      renderScopeSelect();
      renderRounds();
      renderHint();
    }
    // 開檔後第一次定位不提示「已進入…」（讀者沒有跨範圍，只是剛打開）
    if (S.file !== filePath) S.quietUntil = Date.now() + 2500;
    S.file = filePath;
    S.fileIndex = payload.files.indexOf(name);
    S.virtual = typeof window.mdwIsVirtual === 'function' && !!window.mdwIsVirtual();
    setTabMode(true);
    S.barMax = 0;
    restyleHeadings();
    S.anchorsDirty = true;
    if (S.rootId === -1) { S.rootId = 0; $('kepanScope').value = '0'; }   // 選單初始在整棵樹，不留空白
    const want = S.pendingHere;
    if (want && S.N[want]) {
      // 從側欄或前後科換檔過來：openFile 稍後才捲到該行，等它捲完再恢復依捲動定位
      // 標題改繪會改變高度，所以由這裡再捲一次到目標行（app.js 的捲動可能早於改繪）
      const line = S.pendingLine;
      S.hereId = 0;
      setHere(want);
      if (S.virtual) {
        // 大檔：openFile 已用虛擬捲動到該行，不再重捲，只等它定位完
        S.lockSpyUntil = Date.now() + 1500;
        setTimeout(() => { if (token === S.loadToken) { S.lockSpyUntil = 0; spy(); } }, 1600);
      } else {
        scrollToLine(line);
        S.lockSpyUntil = Date.now() + 900;
        setTimeout(() => { if (token === S.loadToken) scrollToLine(line); }, 250);
        setTimeout(() => { if (token === S.loadToken) { S.lockSpyUntil = 0; spy(); } }, 950);
      }
    } else {
      S.lockSpyUntil = 0;
      spy();
    }
    if (!S.hereId) { rebuild(); renderBar(); }
    document.dispatchEvent(new CustomEvent('mdw:kepan-ready'));
  }

  /** 大檔虛擬捲動新掛上一段（app.js 呼叫）：改繪其中的科判標題 */
  function onChunkMounted() {
    if (!S.payload || !S.virtual || S.fileIndex < 0) return;
    restyleHeadings();
  }

  function onDocumentClosed() {
    S.loadToken++;
    S.file = ''; S.fileIndex = -1;
    setTabMode(false);
  }

  /** 朗讀這一科：從這一科讀到下一科之前（範圍與心智圖相同，kepan-mindmap.js speakRange） */
  function speak(id) {
    const r = window.MdwMindmap && window.MdwMindmap.speakRange(S.N, id), tts = window.mdwTts;
    if (!r || !tts) return;
    const P = S.payload;
    tts.read((P.dir ? P.dir + '/' : '') + P.files[r.f] + '.md', r.line, r.stopLine);
  }

  /**
   * 點選或 Enter 一科（2026-12-02 使用者決定）：單擊＝閱讀＋展開，不再分單擊／雙擊、不等 0.26 秒。
   * 已展開的科再點只前往、不收起；收起用 ＋／− 鈕（或 ←）。
   */
  function activate(id) {
    if (!S.N || !S.N[id]) return;
    if (S.N[id].k.length && !S.expanded.has(id)) {
      S.userOpen.add(id); S.userClosed.delete(id);
      savePrefs();
    }
    goTo(id);
  }

  function init() {
    if (!$('kepanTree')) return;
    $('kepanTree').addEventListener('keydown', treeKey);
    $('kepanSpacer').addEventListener('focusin', e => {
      const row = e.target.closest('.kepan-row');
      if (row) S.focusId = +row.dataset.id;
    });
    // 單擊科名＝閱讀＋展開（2026-12-02 起拿掉雙擊）；＋／− 鈕只展開、收合
    $('kepanSpacer').addEventListener('click', e => {
      const row = e.target.closest('.kepan-row');
      if (!row) return;
      const id = +row.dataset.id;
      S.focusId = id;
      if (e.target.closest('[data-toggle]')) { toggle(id); return; }
      if (e.target.closest('[data-speak]')) { speak(id); return; }
      activate(id);
    });
    $('kepanTree').addEventListener('scroll', () => {
      S.busyInTree = true;
      clearTimeout(S.busyTimer);
      S.busyTimer = setTimeout(() => { S.busyInTree = false; }, 1500);
      requestAnimationFrame(renderRows);
    }, { passive: true });
    // 側欄拉寬、改字級、打開科判分頁：列高跟著變
    if (typeof ResizeObserver === 'function') {
      new ResizeObserver(() => { if (S.payload && S.N && S.rows) renderRows(); }).observe($('kepanTree'));
      let size = '';
      new MutationObserver(() => {
        const now = getComputedStyle($('kepanTree')).fontSize;
        if (now === size) return;
        size = now;
        if (S.payload && S.N && S.rows) requestAnimationFrame(renderRows);
      })
        .observe(document.documentElement, { attributes: true, attributeFilter: ['style'] });
    }
    $('kepanScope').addEventListener('change', e => {
      const id = +e.target.value;
      S.scopeAll = id === 0;
      S.scopePick = id === 0 ? 'all' : 'part';
      setScope(id, false);
      rebuild();
      keepVisible(S.hereId);
      savePrefs();
      if ($('kepanSearch') && $('kepanSearch').value.trim()) runSearch();   // 換地後「本地」排序跟著變
    });
    initSearch();
    initHelp();
    // 鍵盤 [ ／ ]：前一科／後一科（v4.27.9；不在輸入框、不帶修飾鍵時）
    document.addEventListener('keydown', e => {
      if (e.key !== '[' && e.key !== ']') return;
      if (e.metaKey || e.ctrlKey || e.altKey || e.isComposing || e.defaultPrevented) return;
      if (window.MdwGlobalKeys && !window.MdwGlobalKeys.singleKeysEnabled()) return; // 偏好設定關了單鍵快捷鍵
      if (!document.body.classList.contains('has-kepan')) return;
      const t = e.target;
      if (t && (t.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(t.tagName))) return;
      if ((window.MdwGlobalKeys && window.MdwGlobalKeys.anyDialogOpen())) return;   // 心智圖或其他對話框開著時不作用
      e.preventDefault();
      step(e.key === '[' ? 'prev' : 'next');
    });
    if ($('kepanNone')) {
      $('kepanNone').addEventListener('click', e => {
        const b = e.target.closest('[data-none-file]');
        if (!b || typeof window.mdwOpenFile !== 'function') return;
        const dir = $('kepanNone').dataset.dir;
        window.mdwOpenFile((dir ? dir + '/' : '') + b.dataset.noneFile + '.md');
        if (window.innerWidth <= 768 && typeof window.mdwCloseMobileSidebars === 'function') window.mdwCloseMobileSidebars();
      });
    }
    if ($('kepanRounds')) {
      const box = $('kepanRounds');
      box.addEventListener('click', e => {
        if (e.target.closest('#kepanRoundPick')) { setRoundMenu($('kepanRoundMenu').hidden); return; }
        const b = e.target.closest('[data-round]');
        if (!b) return;
        setRoundMenu(false);
        goRound(+b.dataset.round);
      });
      box.addEventListener('keydown', e => {
        const menu = $('kepanRoundMenu');
        if (!menu || menu.hidden) return;
        if (e.key === 'Escape') { e.preventDefault(); setRoundMenu(false); $('kepanRoundPick').focus(); return; }
        if (e.key !== 'ArrowDown' && e.key !== 'ArrowUp') return;
        e.preventDefault();
        const items = [...menu.querySelectorAll('.krm-item')];
        const i = items.indexOf(document.activeElement);
        const next = items[(i + (e.key === 'ArrowDown' ? 1 : -1) + items.length) % items.length];
        if (next) next.focus();
      });
      document.addEventListener('click', e => {
        if (!e.target.closest('#kepanRounds')) setRoundMenu(false);
      });
    }
    $('kepanLandmark').addEventListener('click', e => {
      const a = e.target.closest('[data-alt-round]');
      if (!a) return;
      e.preventDefault();
      goRound(+a.dataset.altRound, { file: a.dataset.altFile, line: +a.dataset.altLine, id: +a.dataset.altId });
    });
    $('kepanPath').addEventListener('click', e => {
      if (e.target.closest('[data-path-toggle]')) {
        S.pathOpen = !S.pathOpen;
        try { localStorage.setItem(PATH_STORE, S.pathOpen ? '1' : '0'); } catch (_) { /* 不記也能用 */ }
        renderBar();
        return;
      }
      const a = e.target.closest('[data-go]');
      if (!a) return;
      e.preventDefault();
      goTo(+a.dataset.go);
    });
    const step = key => { if (!S.N) return; const id = navTargets(S.N, S.hereId || 0)[key]; if (id) goTo(id); };
    $('kepanPrev').addEventListener('click', () => step('prev'));
    $('kepanNext').addEventListener('click', () => step('next'));
    const content = $('content');
    if (content) {
      let raf = 0;
      // 前一科／後一科膠囊：捲動時淡出、停下約 0.6 秒再出現，免得讀的時候壓在正文上
      let quietTimer = 0;
      const nav = $('kepanNav');
      // 手機膠囊幾乎滿寬：讀者往下讀時一直收著，往回捲、到了頁頂頁尾、或畫面裡有科名時才再出現
      let reading = false;
      const headingInView = () => {
        if (!S.payload || S.fileIndex < 0) return false;
        const r = content.getBoundingClientRect();
        for (const [line] of S.payload.heads[S.fileIndex] || []) {
          const el = document.getElementById('L' + line);
          const y = el ? (el.closest('h1, h2, h3, h4, h5, h6, p') || el).getBoundingClientRect().top : -1;
          if (y > r.top && y < r.bottom) return true;
        }
        return false;
      };
      const quiet = () => {
        if (!nav || nav.hidden || nav.contains(document.activeElement)) return;
        nav.classList.add('is-quiet');
        clearTimeout(quietTimer);
        quietTimer = setTimeout(() => {
          const atEnd = content.scrollTop + content.clientHeight > content.scrollHeight - 120;
          if (reading && narrowMq.matches && !atEnd && !headingInView()) return;
          nav.classList.remove('is-quiet');
        }, NAV_QUIET_MS);
      };
      // 手機往下讀時地標列收成一行（目前的科＋位置），往上捲、回到頁頂或點一下再展開（UI/UX 報告第 1 項）
      const narrowMq = window.matchMedia ? window.matchMedia('(max-width: 768px)') : { matches: false };
      let lastTop = content.scrollTop, compactAt = 0;
      const bar = $('kepanBar');
      const setCompact = on => {
        if (!bar || bar.hidden || bar.classList.contains('is-compact') === on) return;
        const stuck = bar.getBoundingClientRect().top <= content.getBoundingClientRect().top + 1;
        const before = bar.offsetHeight;
        bar.classList.toggle('is-compact', on);
        bar.title = on ? '點一下展開科判路徑' : '';
        // 地標列在版面裡（sticky）：高度一變，下面的正文跟著上下移；黏在頂端時把捲動位置補回來，字不跳
        const d = bar.offsetHeight - before;
        if (d && stuck) { compactAt = Date.now(); content.scrollTop += d; }
        lastTop = content.scrollTop;
      };
      if (bar) {
        bar.addEventListener('click', e => {
          if (!bar.classList.contains('is-compact')) return;
          e.preventDefault(); e.stopPropagation();
          setCompact(false);
        }, true);
      }
      // 只跟著讀者自己的捲動收合／展開。點科名、前後科、搜尋結果跳轉是平滑捲動：
      // 中途收合要補寫 scrollTop，會把捲動打斷，停在半路（2026-12-22 修）
      let userAt = 0, idleTimer = 0;
      const byUser = () => { userAt = Date.now(); };
      for (const ev of ['touchmove', 'wheel']) content.addEventListener(ev, byUser, { passive: true });
      content.addEventListener('scroll', () => {
        quiet();
        const top = content.scrollTop, dy = top - lastTop;
        lastTop = top;
        const user = Date.now() - userAt < USER_SCROLL_MS;
        if (!user || top < COMPACT_TOP_PX || dy < -6) reading = false;
        else if (dy > 6) reading = true;
        if (user) userAt = Date.now(); // 手指放開後的慣性捲動也算
        clearTimeout(idleTimer);
        if (narrowMq.matches && !user) {
          idleTimer = setTimeout(() => { if (content.scrollTop < COMPACT_TOP_PX) setCompact(false); }, USER_SCROLL_MS);
        } else if (narrowMq.matches && Date.now() - compactAt > COMPACT_LOCK_MS) {
          if (top < COMPACT_TOP_PX) setCompact(false);
          else if (dy > 6) setCompact(true);
          else if (dy < -24) setCompact(false);
        } else if (!narrowMq.matches && bar && bar.classList.contains('is-compact')) setCompact(false);
        if (raf) return;
        raf = requestAnimationFrame(() => { raf = 0; spy(); });
      }, { passive: true });
      if (nav) nav.addEventListener('focusin', () => { clearTimeout(quietTimer); nav.classList.remove('is-quiet'); });
    }
    // 圖片載入、字級調整等會改變標題位置
    if (typeof ResizeObserver === 'function' && $('markdownBody')) {
      new ResizeObserver(() => { S.anchorsDirty = true; }).observe($('markdownBody'));
    }
    // 地標列在正文之前、佔版面：它變高變矮時，所有標題的位置都跟著移動
    if (typeof ResizeObserver === 'function' && $('kepanBar')) {
      new ResizeObserver(() => { S.anchorsDirty = true; barHeight(); }).observe($('kepanBar'));
    }
    document.addEventListener('mdw:mindmap-loaded', () => { if (S.payload && S.N) renderRows(); }); // 「朗讀此科」鈕要用到心智圖那支（延後載入）
    window.addEventListener('resize', () => { S.anchorsDirty = true; renderRows(); if (S.payload && S.N && S.hereId) renderBar(); });
    document.addEventListener('click', e => {
      if (e.target.closest('.sidebar-tab[data-tab="kepan"]')) requestAnimationFrame(() => { renderRows(); keepVisible(S.hereId); });
    });
  }

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', init);
  else init();

  // payloadFor：筆記匯出依科判分組時借用同一份快取（notes-export.js）
  return Object.assign(api, { onDocumentRendered, onDocumentClosed, onChunkMounted, goTo, spanText, _state: S, payloadFor: fetchPayload });
});
