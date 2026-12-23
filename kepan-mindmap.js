/**
 * 科判心智圖（v5.3.x）。科判系列的講記可以打開一張整頁的科判心智圖：
 *
 *   - 資料就是科判側欄那棵樹（kepan-sidebar.js 已載入的 /api/kepan），不另外存檔、不改講記。
 *   - 預設顯示 3 層（手機 2 層）＋目前閱讀位置那一條路；沒展開的科旁邊寫底下還有幾科。
 *   - 末端科（沒有子科）附上該科經文（/api/kepan/sutra 依需要才取），預設全文，框內折疊鈕可收成前三行。
 *   - 點一下選取（下方出現「閱讀此科／聚焦此科／朗讀此科／分享」）；有子科的雙擊（雙點）展開或收起，
 *     末端科雙擊直接閱讀。展開或收起後，這一科連同剛展開的子科整塊置中。
 *   - 橫排（由左往右長）或直排（由上往下長、同層第一科在最右、文字直書，像直排書）。
 *   - 滑過或鍵盤移到某科：突顯從根到這一科的路徑，其他科淡化（不放大，避免蓋住鄰科）。
 *   - 朗讀（v5.3.x，取代原本的讀過標記）：選一科按「朗讀此科」，從這一科讀到下一科之前；
 *     正在讀的那一科標出來並跟著置中（讀者自己拖動後 8 秒內不搶畫面），工具列有暫停／停止。
 *   - 導覽：「上一科／下一科」（或 [ ]）依閱讀順序一科一科走，每一步自動置中。
 *   - 解釋（2026-12-02；2026-12-13 改成解釋欄，使用者選方案 C）：框裡只放經文，末端科框下掛「解釋」標籤
 *     （/api/kepan/sutra?explain=count&ends=…，ends＝同篇下一科的行號）；點標籤、動作列「解釋」或 E 打開解釋欄
 *     （mindmap-explain.js：桌機右欄、手機底部抽屜）讀全文。標籤（大綱叫「整節」）一律顯示（2026-12-14 拿掉工具列開關）；
 *    科判列表只放科判與經文論文，不接解釋（2026-12-14 使用者要求）；大綱列表仍在內文下接 600 字整節（explain=1，lib/kepan.js explainAt）。
 *   - 顏色：每一層都分色（colorIndex：父色＋兄弟序號，第一個子科沿用父色）；文字不超過三行就不顯示折疊鈕。
 *   - 框內選字（2026-12-02）：在末端科的經文／解釋裡選到字，底部動作列換成「辭典、複製（附出處）、到原文」。
 *     辭典面板疊在心智圖上（body.mm-dict）；附出處的行號由 /api/kepan/sutra?find= 比對原檔；到原文交給 app.js mdwRevealText。
 *   - Esc：先收說明卡／從圖上開的辭典／選取的字／⋯ 選單／搜尋字，否則離開心智圖（焦點不在圖裡也可以）。
 *   - 縮放：右側 ＋／− 鈕（中間的比例按一下回到 100%）、鍵盤 + − 0，以畫面中心縮放；也可 Ctrl＋滾輪、雙指。
 *     空白處雙擊（手機雙點）以點的位置為中心放大兩格（約 ×1.56），Shift＋雙擊縮小；拖曳後放開、捏合不算。
 *   - 預設直排（2026-12-02 起）；讀者按成橫排才記住。
 *   - 縮圖：圖比畫面大時，右下角有小地圖，可點、可拖。
 *   - 分享某一科：短連結結尾加 M（/F…L行M），打開後直接顯示心智圖並選取那一科。
 *   - 科判列表／大綱列表（2026-12-02 前叫「文字大綱」，和側欄「大綱」分頁撞名而改）：同一份資料的巢狀清單，給螢幕閱讀器與想用清單看的人。
 *   - 大綱心智圖（v5.3.x）：沒有科判的文章，用「大綱」分頁的標題（h1–h6）畫同一張圖。
 *     末端標題附標題下第一段（預設收成前三行）；偏好、分享連結結尾（O、&mm=2）都和科判分開。
 *
 * 上半部是純函式（Node 測試直接 require），下半部是瀏覽器接線。
 */
(function (root, factory) {
  const model = factory();
  if (typeof module === 'object' && module.exports) module.exports = model;
  else root.MdwMindmap = model;
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';

  const MAX_VISIBLE = 800;        // 一次最多畫幾科；超過請讀者少開幾層或「聚焦此科」
  const BIG_TREE = 3000;          // 超過這麼多科的樹，打開時先只看目前所在的那一段
  const FOLLOW_IDLE_MS = 8000;     // 朗讀跟隨置中：讀者拖動、縮放後這段時間內不搶畫面
  const AIM_WAIT_MS = 700;         // 展開後等末端科經文抓回來再置中，最多等這麼久
  const SUTRA_BATCH = 120;        // 一次向伺服器要幾科的經文

  // ───────────── 純函式 ─────────────

  /** id 是否在 rootId 之下（含自己）。 */
  function isUnder(N, id, rootId) {
    for (let x = id; x >= 0; x = N[x].p) if (x === rootId) return true;
    return false;
  }

  /**
   * 是否展開：讀者手動收起的不展開；手動打開的、在預設層數內的、目前閱讀路徑上的、搜尋結果的上層都展開。
   * @param {{ rootId, levels, open:Set, closed:Set, path:Set, hitPath:Set }} st
   */
  function isOpen(N, id, st) {
    if (!N[id] || !N[id].k.length) return false;
    if (st.closed.has(id)) return false;
    if (st.open.has(id) || st.path.has(id) || st.hitPath.has(id)) return true;
    const rd = N[id].d - (st.rootId ? N[st.rootId].d : -1);
    return rd < st.levels;
  }

  /** 從 rootId 起依閱讀順序列出看得到的科（rootId 為 0 時含虛擬根）；超過 max 就截斷。 */
  function visibleIds(N, rootId, openFn, max) {
    const out = [];
    const lim = max || MAX_VISIBLE;
    const stack = [rootId];
    while (stack.length) {
      const id = stack.pop();
      out.push(id);
      if (out.length >= lim) return { ids: out, truncated: true };
      if (openFn(id)) for (let i = N[id].k.length - 1; i >= 0; i--) stack.push(N[id].k[i]);
    }
    return { ids: out, truncated: false };
  }

  /**
   * 版面：橫排由左往右長（同層由上往下排）；直排由上往下長（同層由右往左排，第一科在最右）。
   * @param {number[]} ids - visibleIds 的結果
   * @param {Function} size - id → { w, h }
   * @param {Function} openFn
   * @param {{ vert?: boolean, gapA?: number, gapB?: number }} o - gapA 層與層的距離、gapB 同層兩科的距離
   * @returns {{ pos: Map<number,{x,y}>, w: number, h: number }}
   */
  function layout(N, rootId, ids, size, openFn, o) {
    const opt = o || {};
    const V = !!opt.vert, gapA = opt.gapA ?? 56, gapB = opt.gapB ?? 10;
    const vis = new Set(ids);
    const base = N[rootId].d;
    const A = id => (V ? size(id).h : size(id).w);   // 沿層前進方向
    const B = id => (V ? size(id).w : size(id).h);   // 同層排列方向
    const col = [];
    for (const id of ids) { const r = N[id].d - base; col[r] = Math.max(col[r] || 0, A(id)); }
    const colA = [0];
    for (let i = 1; i < col.length; i++) colA[i] = colA[i - 1] + col[i - 1] + gapA;
    const raw = new Map();
    let cursor = 0;
    // 不用遞迴：四十層的樹也不會爆堆疊
    const post = [];
    const stack = [[rootId, false]];
    while (stack.length) {
      const [id, done] = stack.pop();
      const kids = openFn(id) ? N[id].k.filter(k => vis.has(k)) : [];
      if (done || !kids.length) {
        const r = N[id].d - base;
        if (!kids.length) {
          raw.set(id, { a: colA[r], b: cursor, mid: cursor + B(id) / 2 });
          cursor += B(id) + gapB;
        } else {
          const first = raw.get(kids[0]), last = raw.get(kids[kids.length - 1]);
          const mid = (first.mid + last.mid) / 2;
          const top = Math.max(mid - B(id) / 2, 0);
          raw.set(id, { a: colA[r], b: top, mid: top + B(id) / 2 });
          // 父科比子科群高（直排時是寬）：往後挪，避免和下一群重疊
          cursor = Math.max(cursor, top + B(id) + gapB);
        }
        post.push(id);
        continue;
      }
      stack.push([id, true]);
      for (let i = kids.length - 1; i >= 0; i--) stack.push([kids[i], false]);
    }
    const total = Math.max(0, cursor - gapB);
    const depthLen = colA.length ? colA[colA.length - 1] + col[col.length - 1] : 0;
    const pos = new Map();
    for (const [id, q] of raw) {
      pos.set(id, V ? { x: total - q.b - size(id).w, y: q.a } : { x: q.a, y: q.b });
    }
    return { pos, w: V ? total : depthLen, h: V ? depthLen : total };
  }

  /**
   * 朗讀某一科的範圍：從這一科（沒有行號就用第一個有行號的子科）讀到閱讀順序上這一科整枝之後的下一科之前。
   * 下一科在別的檔案（或沒有下一科）時 stopLine 為 0：讀到本篇結尾。
   * @returns {{ id: number, f: number, line: number, stopLine: number } | null}
   */
  function speakRange(N, id) {
    if (!N[id] || id === 0) return null;
    let t = id;
    while (!N[t].l && N[t].k.length) t = N[t].k[0];
    if (!N[t].l || N[t].f < 0) return null;
    let e = id;
    while (N[e].k.length) e = N[e].k[N[e].k.length - 1];
    let j = e + 1;
    while (N[j] && N[j].alias) j++;      // 併掉的重述科（mergeRepeats）不算下一科：讀到真正的下一科
    const nx = N[j];
    const stopLine = nx && nx.f === N[t].f && nx.l > N[t].l ? nx.l : 0;
    return { id: t, f: N[t].f, line: N[t].l, stopLine };
  }

  /** 正在朗讀第 line 行（第 f 個檔）時所在的科：該檔行號不大於 line 的最後一科；沒有回 0。 */
  function speakNodeAt(N, f, line) {
    let best = 0, bl = -1;
    for (let id = 1; id < N.length; id++) {
      const n = N[id];
      if (n.f === f && n.l > 0 && n.l <= line && n.l >= bl) { best = id; bl = n.l; }
    }
    return canonId(N, best);
  }

  /** 底下共有幾科（不只末端）。 */
  function descCount(N) {
    const c = new Int32Array(N.length);
    for (let id = N.length - 1; id > 0; id--) { const p = N[id].p; if (p >= 0) c[p] += c[id] + 1; }
    return c;
  }

  /** 打開時的範圍：小樹看全部；大樹只看目前所在的那一段（scopeDepth 那一層），還沒進入任何一科就看全部。 */
  function initialRoot(N, hereId, scopeDepth) {
    if (N.length - 1 <= BIG_TREE || !hereId) return 0;
    const chain = [];
    for (let x = hereId; x > 0; x = N[x].p) chain.unshift(x);
    const want = Math.max(0, Math.min(scopeDepth || 0, chain.length - 1));
    return chain[want] || 0;
  }

  /**
   * 分享連結：一般短連結（…F碼L行）結尾加 M（科判）或 O（大綱）；長連結（?file=）加 &mm=1 或 &mm=2。
   * 兩種分開，打開時不會把大綱的連結當成科判（或反過來）。
   */
  function mindmapShareUrl(lineUrl, kind) {
    const u = String(lineUrl || '');
    if (!u) return '';
    const ol = kind === 'outline';
    return /\/F[0-9a-f]{14}(L\d+)?$/i.test(u) ? u + (ol ? 'O' : 'M') : u + (u.includes('?') ? '&' : '?') + (ol ? 'mm=2' : 'mm=1');
  }

  /**
   * 跨講重述的同一科只畫一次（2026-12-13 回報）。講記一講講不完，下一講開頭會把上層科判重念一遍，
   * 例如第 17 講講到「辛二、顯勝勢用 → 壬一、能得勝果」，第 18 講開頭又是「辛二、顯勝勢用 → 壬一、能得勝果」。
   * 科判樹（lib/kepan.js）會認出重述的上層（辛二），但再下一層（壬一）被建成另一個同名兄弟科，
   * 心智圖就出現兩張一模一樣的框。側欄的動態科判照閱讀順序顯示兩次沒關係，所以只在心智圖這裡合併：
   *   - 同一個上層底下，科判字與科名都和已有的兄弟科相同（同一層的編號不會重複），視為重述，併進先出現的那一科；
   *     它底下的子科接到那一科底下，再依同樣規則比對（有時下一講把整段重講一遍，整棵子樹都會重複）。
   *   - 被併掉的科留在陣列裡（id 不變，和側欄共用 id），但不在任何科的子科裡：p = -1、alias = 併入的科。
   * 沒有重述時回傳原陣列；有的話回傳新陣列（不改動傳入的節點）。
   * @param {Array<{ id:number, p:number, d:number, m:string, t:string, k:number[] }>} N
   */
  function mergeRepeats(N) {
    if (!N || N.length < 3) return N;
    const alias = new Int32Array(N.length);
    const kids = N.map(() => []);
    let any = false;
    for (let id = 1; id < N.length; id++) {
      const n = N[id];
      const p = alias[n.p] || n.p;
      const k = kids[p];
      if (!k) continue;
      const same = n.m ? k.find(x => N[x].m === n.m && N[x].t === n.t) : 0;
      if (same) { alias[id] = same; any = true; continue; }
      k.push(id);
    }
    if (!any) return N;
    return N.map((n, id) => {
      const o = Object.assign({}, n, { k: kids[id] });
      if (alias[id]) Object.assign(o, { alias: alias[id], p: -1, k: [] });
      else if (id > 0) o.p = alias[n.p] || n.p;
      return o;
    }).map((o, id, out) => { if (id > 0 && !o.alias) o.d = out[o.p].d + 1; return o; });
  }
  /** 被 mergeRepeats 併掉的科換成它併入的科；其他原樣 */
  function canonId(N, id) { return (N && N[id] && N[id].alias) || id; }

  /**
   * 大綱（標題清單）→ 與科判相同形狀的節點陣列（nodes[0] 是虛擬根，id 依文件順序）。
   * 層級依標題的 # 數巢狀：較深的標題掛在前面最近一個較淺的標題下；跳級（h2 直接接 h4）也掛在 h2 下。
   * 沒有行號的標題沿用前一個標題的行號，讓行號保持遞增（hereFromLine 用二分搜尋）。
   * 整篇只有開頭一個最高層標題（# 篇名）時，那個標題當作根，不另畫一層。
   * @param {{ level: number, text: string, line: number }[]} items
   * @param {string} title - 根節點顯示的篇名
   */
  function outlineNodes(items, title) {
    const list = (items || []).filter(it => it && String(it.text || '').trim());
    const N = [{ id: 0, p: -1, d: -1, m: '', t: String(title || ''), pg: 0, f: -1, l: 0, k: [] }];
    // 整篇只有開頭一個最高層標題（通常就是篇名，如 # 文章名）：它就是根，不再多畫一層
    // 不設上限：數字科號的科可以深過六層（numbered-outline.js）
    const lvOf = it => Math.max(1, Number(it.level) || 1);
    const minLv = list.reduce((m, it) => Math.min(m, lvOf(it)), Infinity);
    if (list.length > 1 && lvOf(list[0]) === minLv && list.filter(it => lvOf(it) === minLv).length === 1) {
      const top = list.shift();
      if (!N[0].t) N[0].t = String(top.text).trim();
    }
    const stack = [{ id: 0, lv: 0 }];
    let prevLine = 0;
    for (const it of list) {
      const t = String((it && it.text) || '').trim();
      if (!t) continue;
      const lv = lvOf(it);
      while (stack.length > 1 && stack[stack.length - 1].lv >= lv) stack.pop();
      const p = stack[stack.length - 1].id, id = N.length;
      prevLine = Math.max(Number(it.line) || 0, prevLine);
      N.push({ id, p, d: N[p].d + 1, m: '', t, pg: 0, f: 0, l: prevLine, k: [] });
      N[p].k.push(id);
      stack.push({ id, lv });
    }
    return N;
  }

  /** 讀到第幾行時所在的標題：行號不大於 line 的最後一個標題；還沒到第一個標題回 0。 */
  function hereFromLine(N, line) {
    let lo = 1, hi = N.length - 1, ans = 0;
    const L = Number(line) || 0;
    while (lo <= hi) {
      const mid = (lo + hi) >> 1;
      if (N[mid].l <= L) { ans = mid; lo = mid + 1; } else hi = mid - 1;
    }
    return ans;
  }

  const ZOOM_MIN = 0.2, ZOOM_MAX = 2.5, ZOOM_STEP = 1.25;
  /**
   * 工具列 ＋／− 的下一個縮放比例：每次 ×1.25 或 ÷1.25，經過 100% 時停在 100%，不超出上下限。
   * @param {number} s - 目前比例
   * @param {number} dir - 1 放大、-1 縮小
   */
  function zoomStep(s, dir) {
    const cur = Math.max(ZOOM_MIN, Math.min(ZOOM_MAX, Number(s) || 1));
    let next = dir > 0 ? cur * ZOOM_STEP : cur / ZOOM_STEP;
    if ((cur < 0.99 && next > 1.01) || (cur > 1.01 && next < 0.99)) next = 1;   // 跨過 100% 就停在 100%
    return Math.round(Math.max(ZOOM_MIN, Math.min(ZOOM_MAX, next)) * 1000) / 1000;
  }

  const TAP2_MS = 350, TAP2_PX = 24;
  /**
   * 空白處的第二下是不是「雙擊／雙點」：和上一下相隔 350ms 內、位置差 24px 內，而且兩下都不是拖曳後放開。
   * @param {{t:number,x:number,y:number}|null} prev - 上一下空白處的點擊
   * @param {{t:number,x:number,y:number}} cur - 這一下
   */
  function isEmptyDoubleTap(prev, cur) {
    if (!prev || !cur) return false;
    const dt = cur.t - prev.t;
    return dt >= 0 && dt < TAP2_MS && Math.hypot(cur.x - prev.x, cur.y - prev.y) <= TAP2_PX;
  }
  /** 空白處雙擊的下一個比例：一次走兩格 ＋／−（約 ×1.56），一樣經過 100% 停一下、不超出上下限 */
  function tapZoom(s, dir) {
    return zoomStep(zoomStep(s, dir), dir);
  }

  /**
   * 節點的顏色（--mm-c0…5 其中之一，高彩度用）。
   * 2026-12-02：每一層都分色，更深的科＝父色＋兄弟序號（第一個子科沿用父色，看得出一路下來），六色循環。
   * 2026-12-06 修正（使用者回報）：同一層「前一科的最後一個子科」和「下一科的第一個子科」常常同色
   * （例：父科有兩個子科時，最後一個是父色＋1，剛好等於下一個父科的顏色）。
   * 現在同一層由前到後一起排：每個子科照「父色＋序號」取色，若和同一層緊鄰的前一科同色就往後跳一色，
   * 所以同一層相鄰兩科一定不同色、兄弟之間（六個以內）各不相同，第一個子科仍盡量沿用父色。
   * 同一層的「相鄰」以整棵樹（聚焦的根以下）為準，展開／收起不會讓顏色跳動。
   * 整棵算一次 O(N)，依 (N, rootId) 快取。配色本身已過 AA（淺色深字、深色淺字兩組）。
   * @param {{p:number,k:number[]}[]} N
   * @param {number} rootId - 目前聚焦的根
   * @param {number} id
   * @returns {number} 0–5
   */
  const colorCache = new WeakMap();
  function colorTable(N, rootId) {
    let byRoot = colorCache.get(N);
    if (!byRoot) colorCache.set(N, byRoot = new Map());
    let t = byRoot.get(rootId);
    if (t) return t;
    t = new Int8Array(N.length).fill(-1);
    t[rootId] = 0;
    let level = [rootId], first = true;
    while (level.length) {
      const next = [];
      let prev = -1;
      for (const par of level) {
        const ks = (N[par] && N[par].k) || [];
        let c = first ? 0 : t[par];
        for (let j = 0; j < ks.length; j++) {
          if (c === prev) c = (c + 1) % 6;
          t[ks[j]] = c; prev = c; next.push(ks[j]);
          c = (c + 1) % 6;
        }
      }
      level = next; first = false;
    }
    if (byRoot.size > 8) byRoot.clear();
    byRoot.set(rootId, t);
    return t;
  }
  function colorIndex(N, rootId, id) {
    const c = colorTable(N, rootId)[id];
    return c >= 0 ? c : 0;
  }

  /** 中彩度：每一層一個顏色（聚焦的根下第一層 0、第二層 1…，六色循環） */
  function levelColor(N, rootId, id) {
    let d = 0;
    for (let x = id; x !== rootId && x >= 0 && N[x]; x = N[x].p) d++;
    return Math.max(0, d - 1) % 6;
  }

  /** 彩度三段：高（每科分色）→ 中（每層一色）→ 低（不分色，單一中性色）→ 高 */
  const TONES = ['hi', 'mid', 'lo'];
  const TONE_LABEL = { hi: '高彩度', mid: '中彩度', lo: '低彩度' };
  function nextTone(t) { return TONES[(TONES.indexOf(t) + 1) % TONES.length]; }

  /**
   * 劃線筆記掛到科上（第二期）：每則筆記屬於「該檔行號不大於筆記行號的最後一科」（同 speakNodeAt），
   * 再往上加總。notes：[{ f, line, ... }]（f＝第幾個檔）。
   * @returns {{ count: Int32Array, own: Map<number, object[]> }} count＝這一科（含底下）幾則；own＝直接落在這一科的筆記
   */
  function noteNodes(N, notes) {
    const count = new Int32Array(N.length);
    const own = new Map();
    if (!notes || !notes.length) return { count, own };
    const byFile = new Map();
    for (let id = 1; id < N.length; id++) {
      const n = N[id];
      if (!(n.l > 0) || n.f < 0) continue;
      let a = byFile.get(n.f);
      if (!a) byFile.set(n.f, a = []);
      a.push(id);
    }
    for (const a of byFile.values()) a.sort((x, y) => (N[x].l - N[y].l) || (x - y));
    for (const nt of notes) {
      const a = byFile.get(nt.f);
      let best = 0;
      if (a) {
        let lo = 0, hi = a.length - 1;
        while (lo <= hi) { const m = (lo + hi) >> 1; if (N[a[m]].l <= nt.line) { best = a[m]; lo = m + 1; } else hi = m - 1; }
      }
      best = canonId(N, best);
      if (!own.has(best)) own.set(best, []);
      own.get(best).push(nt);
      for (let x = best; x >= 0 && N[x]; x = N[x].p) { count[x]++; if (x === 0) break; }
    }
    return { count, own };
  }

  const api = {
    MAX_VISIBLE, BIG_TREE, FOLLOW_IDLE_MS, ZOOM_MIN, ZOOM_MAX, zoomStep, colorIndex, levelColor, nextTone, TONES, TAP2_MS, TAP2_PX, isEmptyDoubleTap, tapZoom,
    isUnder, isOpen, visibleIds, layout, speakRange, speakNodeAt, descCount, initialRoot, mindmapShareUrl,
    outlineNodes, hereFromLine, noteNodes, mergeRepeats, canonId,
  };
  if (typeof document === 'undefined') return api;

  // ───────────── 瀏覽器接線 ─────────────

  const K = () => window.MdwKepan;
  const KS = () => (K() && K()._state) || {};
  const esc = s => String(s).replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
  const PREFS = 'mdw-mindmap-v1';
  // 舊版（#378）的讀過標記已改成朗讀：清掉這台裝置留下的資料
  try { localStorage.removeItem('mdw-kepan-read-v1'); localStorage.removeItem('mdw-outline-read-v1'); } catch (_) { /* 私密模式 */ }
  const touch = () => window.matchMedia && window.matchMedia('(pointer: coarse)').matches;
  const narrow = () => window.innerWidth <= 600;
  const reduceMotion = () => window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  // 網址帶 mm=1（科判）或 mm=2（大綱）的分享連結：等樹載入、定位好後直接打開。app.js 之後可能改寫網址，所以這裡先記下
  // （本檔延後載入，執行時網址可能已被改寫，所以用 lazy-scripts.js 一開始記下的）
  const searchOnLoad = window.MdwLazy ? window.MdwLazy.bootSearch : location.search;
  const wantOnLoad = /[?&]mm=1\b/.test(searchOnLoad) ? 'kepan' : /[?&]mm=2\b/.test(searchOnLoad) ? 'outline' : '';
  const lineOnLoad = (() => { const m = /[?&]line=(\d+)/.exec(searchOnLoad); return m ? Number(m[1]) : 0; })();
  // 兩種來源的用語
  const WORDS = {
    kepan: { title: '科判心智圖', u: '科', search: '搜尋科名、科判字或品名', text: '經文', exp: '解釋', list: '科判列表' },
    outline: { title: '大綱心智圖', u: '節', search: '搜尋標題', text: '內文', exp: '整節', list: '大綱列表' },
  };
  const W = () => WORDS[M.src] || WORDS.kepan;

  // ── 大綱來源（app.js 的 window.mdwOutline 提供本篇標題；同一篇同一份節點，不重算） ──
  const O = { sig: '', file: '', N: null, payload: null, hereFile: '', hereLine: 0 };
  function outlineState() {
    const o = typeof window.mdwOutline === 'function' ? window.mdwOutline() : null;
    if (!o || !o.file || !o.items || o.items.length < 2) return null;
    const last = o.items[o.items.length - 1];
    const sig = `${o.file}|${o.items.length}|${last.line}|${o.title}|${o.full ? 1 : 0}`;
    if (O.sig !== sig) {
      const parts = o.file.split('/'), name = parts.pop();
      O.sig = sig; O.file = o.file;
      O.N = outlineNodes(o.items, o.title);
      O.payload = { kind: 'outline', title: o.title, dir: parts.join('/'), files: [name.replace(/\.md$/i, '')], path: o.file, full: !!o.full };
    }
    const hereId = O.hereFile === O.file && O.hereLine ? hereFromLine(O.N, O.hereLine) : 0;
    return { N: O.N, payload: O.payload, dir: O.file, hereId, scopeDepth: 0 };
  }
  /** 目前心智圖來源的狀態（科判：kepan-sidebar.js；大綱：本檔 O） */
  function S() { return M.src === 'outline' ? (outlineState() || {}) : KS(); }
  const fileOf = (payload, f) => payload.path || ((payload.dir ? payload.dir + '/' : '') + payload.files[f] + '.md');

  const M = {
    el: null, opener: null, on: false,
    src: 'kepan', N: null, payload: null, dir: '',
    rootId: 0, levels: 3, open: new Set(), closed: new Set(), path: new Set(), hitPath: new Set(),
    sel: 0, selText: '', selId: 0, selMode: false, selPinUntil: 0, autoFit: false, hits: [], hitIdx: -1, trace: null, folded: new Set(),
    vert: true, sutra: true, tone: 'hi', explain: false, outline: false, kbd: false,
    scale: 1, tx: 0, ty: 0, w: 0, h: 0,
    els: new Map(), pos: new Map(), desc: null,
    texts: new Map(), pending: new Set(), xtexts: new Map(), xpending: new Set(), xcounts: new Map(), xcpending: new Set(), nextLine: new Map(), insetB: 0,
    tts: { active: false, playing: false, ended: false, file: '', line: 0 }, speak: 0, userMoveAt: 0, aim: null, aimTimer: 0,
  };

  // 直排兩邊共用，預設直排（2026-12-02 起）：只有讀者自己按成橫排才記 hz，舊版留下的 vert 不再看；
  // 「經文／內文」開關各記各的（大綱的 otext）
  function readPrefs() { try { return JSON.parse(localStorage.getItem(PREFS)) || {}; } catch (_) { return {}; } }
  function loadPrefs() {
    const p = readPrefs();
    M.vert = p.hz !== true;
    M.tone = TONES.includes(p.tone) ? p.tone : 'hi';
    M.sutra = M.src === 'outline' ? p.otext !== false : p.sutra !== false;
    // 「解釋」標籤（2026-12-14 使用者要求）：工具列不再有開關，一律顯示；舊的 xb／oxb／exp／oexp 不再看
    M.explain = true;
  }
  function savePrefs() {
    const p = readPrefs();
    delete p.vert;
    if (M.vert) delete p.hz; else p.hz = true;
    if (M.tone === 'hi') delete p.tone; else p.tone = M.tone;
    delete p.exp; delete p.oexp; delete p.xb; delete p.oxb;
    if (M.src === 'outline') p.otext = M.sutra; else p.sutra = M.sutra;
    try { localStorage.setItem(PREFS, JSON.stringify(p)); } catch (_) { /* 不記也能用 */ }
  }
  // ── 每部書記住自己的檢視（2026-12-02 審計 #10）：層數、展開／收起、縮放比例。只記在這台裝置，最多 40 部 ──
  const BOOKS = 'mdw-mindmap-books-v1', BOOKS_MAX = 40, BOOK_IDS_MAX = 400;
  function bookKey() {
    const p = M.payload || {};
    return M.src === 'outline' ? 'o:' + (p.path || '') : 'k:' + (p.dir || '') + '|' + (p.title || '');
  }
  function readBooks() { try { return JSON.parse(localStorage.getItem(BOOKS)) || {}; } catch (_) { return {}; } }
  function writeBooks(all) { try { localStorage.setItem(BOOKS, JSON.stringify(all)); } catch (_) { /* 記不住也能用 */ } }
  /** 讀回這部書上次的檢視；資料改過（科數變了）的 id 不在範圍內就丟掉 */
  function bookView() {
    const r = readBooks()[bookKey()];
    if (!r || typeof r !== 'object') return null;
    // 科數和上次不同（改過檔，或數字科號補進了深層的科）：編號對不上，展開／收起不沿用，免得收錯科
    const same = r.n ? r.n === M.N.length : !(M.payload && M.payload.full);
    const ok = id => same && Number.isInteger(id) && id >= 0 && id < M.N.length;
    return {
      lv: Math.min(12, Math.max(1, Number(r.lv) || 0)) || 0,
      o: (Array.isArray(r.o) ? r.o : []).filter(ok),
      c: (Array.isArray(r.c) ? r.c : []).filter(ok),
      z: Math.min(ZOOM_MAX, Math.max(ZOOM_MIN, Number(r.z) || 1)),
    };
  }
  function rememberBook() {
    if (!M.N || !M.payload) return;
    const all = readBooks();
    all[bookKey()] = { n: M.N.length, lv: M.levels, o: [...M.open].slice(-BOOK_IDS_MAX), c: [...M.closed].slice(-BOOK_IDS_MAX), z: Math.round(M.scale * 100) / 100, t: Date.now() };
    const keys = Object.keys(all);
    if (keys.length > BOOKS_MAX) keys.sort((a, b) => (all[a].t || 0) - (all[b].t || 0)).slice(0, keys.length - BOOKS_MAX).forEach(k => delete all[k]);
    writeBooks(all);
  }
  function forgetBook() { const all = readBooks(); delete all[bookKey()]; writeBooks(all); }
  const defaultLevels = () => narrow() ? 2 : 3;

  /** 科判樹 → 心智圖用的樹（跨講重述的同一科併成一科），同一棵樹只算一次 */
  const mergedCache = new WeakMap();
  function merged(N) {
    if (!N || typeof N !== 'object') return N;
    if (!mergedCache.has(N)) mergedCache.set(N, mergeRepeats(N));
    return mergedCache.get(N);
  }
  /**
   * 目前閱讀所在的科（側欄的 id；落在被併掉的重述科時換成併入的科）。
   * 心智圖開著時換到另一篇，checkStale 要等一下才關掉舊圖；這段時間側欄的 hereId 是新一篇的，
   * 不能拿來查舊圖的樹（v5.12.0 後台回報 render 讀 N[x].p 出錯），資料不是同一份或 id 不在樹裡就當作沒有。
   */
  function hereOf() {
    const s = S();
    if (!M.N || s.payload !== M.payload) return 0;
    const id = canonId(M.N, s.hereId || 0);
    return M.N[id] ? id : 0;
  }

  /** 換成另一份資料（另一部科判或另一篇的大綱）：經文快取、折疊都跟著換 */
  function adopt(src, s) {
    M.src = src;
    M.payload = s.payload; M.N = src === 'kepan' ? merged(s.N) : s.N; M.dir = s.dir;
    M.desc = descCount(M.N);
    M.texts.clear(); M.pending.clear(); M.folded.clear();
    M.xtexts.clear(); M.xpending.clear(); M.xcounts.clear(); M.xcpending.clear();
    if (xp) xp.reset();
    // 畫好的節點是依 id 快取的（M.els）：換資料後同一個 id 是另一科／另一節，舊的框（科判的經文框、展開圓點）
    // 不能沿用，否則從科判講記換到只有大綱的文章會留著上一部的圖，甚至 render 中途出錯（2026-12-02 回報 v5.4.1 仍重現）
    for (const e of M.els.values()) { e.d.remove(); if (e.tg) e.tg.remove(); }
    M.els.clear(); M.pos = new Map(); M.size = null;
    M.sel = 0; M.trace = null; M.aim = null; M.hits = []; M.hitIdx = -1; M.speak = 0;
    clearTimeout(M.aimTimer);
    const edges = $('mmEdges'); if (edges) edges.innerHTML = '';
    const act = $('mmAct'); if (act) act.hidden = true;
    M.nextLine = nextLines(M.N);
  }
  /** 每一科在同一篇裡的下一科行號（解釋讀到那一行之前）；最後一科是 0（到檔尾） */
  function nextLines(N) {
    const byFile = new Map(), out = new Map();
    N.forEach(n => { if (n && n.f >= 0 && n.l > 0) { if (!byFile.has(n.f)) byFile.set(n.f, new Set()); byFile.get(n.f).add(n.l); } });
    for (const [f, set] of byFile) {
      const ls = [...set].sort((a, b) => a - b);
      ls.forEach((l, i) => out.set(`${f}:${l}`, ls[i + 1] || 0));
    }
    return out;
  }
  // 末端節點的文字：大綱預設收成前三行（講解段落通常很長），科判預設全文（用數字科號寫的科判 payload.full 也是）；M.folded 記的是「和預設相反」的節點
  const isFolded = id => (M.src === 'outline' && !(M.payload && M.payload.full)) !== M.folded.has(id);
  /** 依來源改寫外框上的字 */
  function relabel() {
    const w = W(), u = w.u;
    $('mmTitle').textContent = w.title;
    $('mmSearch').placeholder = w.search;
    $('mmPrev').textContent = `‹ 上一${u}`; $('mmPrev').title = `上一${u}（依閱讀順序，鍵盤 [）`; $('mmPrev').setAttribute('aria-label', `上一${u}`);
    $('mmNext').textContent = `下一${u} ›`; $('mmNext').title = `下一${u}（依閱讀順序，鍵盤 ]）`; $('mmNext').setAttribute('aria-label', `下一${u}`);
    $('mmHere').title = `回到目前閱讀的${u}`;
    $('mmSutra').textContent = w.text;
    $('mmOutline').textContent = w.list;
    $('mmSutra').title = M.src === 'outline' ? '在末端標題下顯示該節的第一段內文' : '在末端科下顯示該科經文';
    $('mmXpBtn').textContent = w.exp;
    $('mmXpBtn').title = `打開${w.exp}欄讀全文（E）`;
    $('mmWorld').setAttribute('aria-label', w.title);
    $('mmRead').textContent = `閱讀此${u}`;
    $('mmFocus').textContent = `聚焦此${u}`;
    M.el.querySelector('.mm-hint').textContent = `拖曳移動 · 雙擊空白處放大（Shift 縮小）· 雙擊${u}展開／收起 · [ ] 上一${u}／下一${u}`;
    M.el.classList.toggle('mm-src-outline', M.src === 'outline');
  }

  // ── 外框 ──
  function build() {
    const el = document.createElement('div');
    el.className = 'mm';
    el.id = 'kepanMindmap';
    el.hidden = true;
    el.setAttribute('role', 'dialog');
    el.setAttribute('aria-modal', 'true');
    el.setAttribute('aria-labelledby', 'mmTitle');
    el.innerHTML = `
      <div class="mm-bar">
        <h2 class="mm-title" id="mmTitle">科判心智圖</h2>
        <input type="search" class="mm-search" id="mmSearch" placeholder="搜尋科名或科判字（如 丙三）" aria-label="在心智圖中搜尋" enterkeyhint="search" autocomplete="off" spellcheck="false">
        <span class="mm-grp mm-hitnav" id="mmHitNav" role="group" aria-label="搜尋結果" hidden>
          <button type="button" class="mm-btn" id="mmHitPrev" aria-label="上一個搜尋結果" title="上一個（Shift＋Enter）">‹</button><span class="mm-hitpos" id="mmHitPos" aria-live="polite"></span><button type="button" class="mm-btn" id="mmHitNext" aria-label="下一個搜尋結果" title="下一個（Enter）">›</button>
        </span>
        <span class="mm-grp" role="group" aria-label="顯示層數">
          <button type="button" class="mm-btn" id="mmLess" aria-label="少顯示一層">−</button><span class="mm-lv" id="mmLv" aria-live="polite"></span><button type="button" class="mm-btn" id="mmMore" aria-label="多顯示一層">＋</button>
        </span>
        <span class="mm-grp mm-fold-phone" role="group" aria-label="導覽">
          <button type="button" class="mm-btn" id="mmPrev" title="上一科（依閱讀順序，鍵盤 [）" aria-label="上一科">‹ 上一科</button><button type="button" class="mm-btn" id="mmNext" title="下一科（依閱讀順序，鍵盤 ]）" aria-label="下一科">下一科 ›</button>
        </span>
        <button type="button" class="mm-btn mm-fold-phone" id="mmHere" title="回到目前閱讀的科">目前位置</button>
        <button type="button" class="mm-btn mm-fold-phone" id="mmFit" title="縮放到整張圖">全圖</button>
        <button type="button" class="mm-btn mm-fold-phone mm-fold-desk" id="mmVert" aria-pressed="false" title="直排：由上往下長、同層由右往左，像直排書">直排</button>
        <button type="button" class="mm-btn mm-fold-phone mm-fold-desk" id="mmTone" data-tone="hi" title="彩度：高（每科分色）、中（每層一色）、低（不分色），按一下換下一種"><span class="mm-tone-ic" aria-hidden="true"><i></i><i></i><i></i></span><span class="mm-tone-t">高彩度</span></button>
        <button type="button" class="mm-btn mm-fold-phone mm-fold-desk" id="mmSutra" aria-pressed="true" title="在末端科下顯示該科經文">經文</button>
        <button type="button" class="mm-btn mm-fold-phone mm-fold-desk" id="mmReset" title="回到預設檢視：層數、展開、縮放（這部書記住的檢視會清掉）">重設</button>
        <button type="button" class="mm-btn mm-fold-phone mm-fold-desk" id="mmOutline" aria-pressed="false" title="改用列表檢視（螢幕閱讀器、列印適用）">科判列表</button>
        <span class="mm-grp mm-tts" id="mmTts" role="group" aria-label="朗讀" hidden>
          <span class="mm-tts-lbl" id="mmTtsLbl" aria-live="polite"></span><button type="button" class="mm-btn" id="mmTtsPlay">暫停</button><button type="button" class="mm-btn" id="mmTtsStop" aria-label="停止朗讀">停止</button>
        </span>
        <button type="button" class="mm-btn mm-more-btn" id="mmMoreBtn" aria-expanded="false" aria-label="顯示選項：直排、彩度、經文、解釋、重設、列表（手機另含目前位置、全圖、上一／下一、說明）" title="顯示選項">⋯</button>
        <span class="mm-sp"></span>
        <button type="button" class="mm-btn mm-help-btn mm-fold-phone" id="mmHelpBtn" aria-expanded="false" aria-controls="mmIntro" title="怎麼用心智圖" aria-label="怎麼用心智圖">?</button>
        <button type="button" class="mm-btn mm-close" id="mmClose" aria-label="關閉心智圖" title="關閉（Esc）">✕</button>
      </div>
      <nav class="mm-crumb" id="mmCrumb" aria-label="聚焦路徑" hidden></nav>
      <div class="mm-main" id="mmMain">
      <div class="mm-stage" id="mmStage" aria-label="心智圖：拖曳移動；雙擊空白處放大、Shift＋雙擊縮小；Ctrl＋滾輪或雙指縮放">
        <div class="mm-world" id="mmWorld" role="tree" aria-label="科判心智圖" aria-describedby="mmKeysHelp"><svg class="mm-edges" id="mmEdges" width="1" height="1" aria-hidden="true"></svg></div>
        <div class="mm-grp mm-zoom" id="mmZoom" role="group" aria-label="縮放">
          <button type="button" class="mm-btn" id="mmZoomIn" aria-label="放大" title="放大（＋）">＋</button><button type="button" class="mm-btn mm-zpct" id="mmZoomPct" aria-label="縮放比例，按一下回到 100%" title="回到 100%">100%</button><button type="button" class="mm-btn" id="mmZoomOut" aria-label="縮小" title="縮小（−）">−</button>
        </div>
        <canvas class="mm-mini" id="mmMini" width="168" height="112" aria-hidden="true" hidden></canvas>
        <div class="mm-act" id="mmAct" hidden>
          <span class="mm-act-lbl" id="mmActLbl"></span>
          <button type="button" class="mm-btn mm-pri" id="mmRead">閱讀此科</button>
          <button type="button" class="mm-btn" id="mmFocus">聚焦此科</button>
          <button type="button" class="mm-btn" id="mmXpBtn" aria-controls="mmXp">解釋</button>
          <button type="button" class="mm-btn" id="mmSpeak">朗讀此科</button>
          <button type="button" class="mm-btn" id="mmShare">分享</button>
          <span class="mm-act-lbl mm-sel-only" id="mmSelLbl" aria-live="polite"></span>
          <button type="button" class="mm-btn mm-sel-only" id="mmSelDict" title="在辭典中查詢選取的字">辭典</button>
          <button type="button" class="mm-btn mm-pri mm-sel-only" id="mmSelCite" title="複製選取的字，附上篇名、行號與連結">複製（附出處）</button>
          <button type="button" class="mm-btn mm-sel-only" id="mmSelOrig" title="離開心智圖，到原文這段字，並把它選起來">到原文</button>
        </div>
        <p class="sr-only" id="mmKeysHelp">上下鍵移到同層的上一科、下一科，右鍵展開或進入下一層，左鍵收起或回上一層，Enter 閱讀此科，E 打開解釋，左右方括號依閱讀順序跳科，Esc 關閉。工具列的「列表」可改用文字清單閱讀。</p>
        <div class="mm-hint" aria-hidden="true">拖曳移動 · 雙擊空白處放大（Shift 縮小）· 雙擊科展開／收起 · [ ] 上一科／下一科</div>
      </div>
      </div>
      <div class="mm-outline" id="mmOutlineBox" hidden></div>
      <section class="mm-intro" id="mmIntro" role="region" aria-labelledby="mmIntroHead" hidden></section>
      <div class="mm-toast" id="mmToast" role="status" aria-live="polite"></div>`;
    document.body.appendChild(el);
    M.el = el;
    xp = makeXp();
    wire();
  }
  const $ = id => document.getElementById(id);

  // ── 開關 ──
  /** 這篇要開哪一種：有科判開科判，否則有大綱（至少兩個標題）開大綱，都沒有回 '' */
  function pickSource(want) {
    const ks = KS();
    const hasK = !!(ks.N && ks.payload && document.body.classList.contains('has-kepan'));
    if (want === 'kepan') return hasK ? 'kepan' : '';
    if (want === 'outline') return outlineState() ? 'outline' : '';
    return hasK ? 'kepan' : outlineState() ? 'outline' : '';
  }
  function open(opts) {
    const o = opts || {};
    const src = pickSource(o.src);
    if (!src) return;
    const s = src === 'outline' ? outlineState() : KS();
    if (!M.el) build();
    if (M.payload !== s.payload || M.src !== src) adopt(src, s);
    loadPrefs();
    relabel();
    M.levels = defaultLevels();
    M.open.clear(); M.closed.clear(); M.hits = []; M.hitIdx = -1; M.hitPath = new Set();
    $('mmHitNav').hidden = true;
    // 這部書上次怎麼看（層數、展開、縮放），回來時照舊；「重設」鈕清掉
    const mem = bookView();
    if (mem) {
      if (mem.lv) M.levels = mem.lv;
      mem.o.forEach(id => M.open.add(id)); mem.c.forEach(id => M.closed.add(id));
    }
    const here = canonId(M.N, s.hereId || 0);
    const at = o.line && src === 'outline' ? hereFromLine(M.N, o.line) : 0;
    M.rootId = initialRoot(M.N, at || here, s.scopeDepth);
    if (at) reveal(at);
    M.speak = speakId();
    M.sel = canonId(M.N, o.id) || at || M.speak || here || 0;
    M.opener = document.activeElement;
    M.kbd = false;
    M.el.hidden = false;
    M.on = true;
    document.documentElement.classList.add('mm-open');
    $('mmSearch').value = '';
    $('mmVert').setAttribute('aria-pressed', M.vert);
    toneBtn();
    $('mmSutra').setAttribute('aria-pressed', M.sutra);
    M.el.classList.toggle('mm-vert', M.vert);
    textClasses();
    setOutline(false);
    $('mmTts').hidden = true;
    render();
    if (M.tts.active) { M.speak = -1; syncSpeak(); }   // 工具列的暫停／停止與「朗讀中」
    M.autoFit = !M.sel;
    M.aim = null;
    // 沒有選取時也要把下方那列收起：否則留著上一次（例如上一部科判）的「丑五 結／閱讀此科」，點了沒反應（2026-12-02 回報）
    showAct(M.sel);
    if (M.sel) center(M.sel, mem ? mem.z : 1); else fit();
    // 上次離開時解釋欄開著：桌機再打開（手機的抽屜會蓋住半張圖，等讀者自己點）
    if (xp && M.sel && xp.wantOpen() && !window.matchMedia('(max-width: 768px), (pointer: coarse) and (orientation: portrait)').matches) openXp(M.sel);
    focusSel();
    maybeIntro();
  }

  function close() {
    if (!M.on) return;
    M.on = false;
    rememberBook();
    if (xp) { xp.hideTip(); if (xp.isOpen()) xp.close({ keepPref: true, focus: false }); }
    showIntro(false);
    M.el.hidden = true;
    document.documentElement.classList.remove('mm-open');
    document.body.classList.remove('mm-dict');
    M.selMode = false;
    if (M.el) $('mmAct').classList.remove('is-selmode');
    if (M.opener && M.opener.focus && document.contains(M.opener)) M.opener.focus();
  }

  // ── 繪製 ──
  function st() { return { rootId: M.rootId, levels: M.levels, open: M.open, closed: M.closed, path: M.path, hitPath: M.hitPath }; }
  const openFn = id => isOpen(M.N, id, st());
  function colorOf(id) {
    if (id === M.rootId) return M.tone === 'lo' ? 'var(--mm-mono)' : 'var(--accent)';
    if (M.tone === 'lo') return 'var(--mm-mono)';
    return `var(--mm-c${M.tone === 'mid' ? levelColor(M.N, M.rootId, id) : colorIndex(M.N, M.rootId, id)})`;
  }
  function toneBtn() {
    const b = $('mmTone');
    b.dataset.tone = M.tone;
    b.querySelector('.mm-tone-t').textContent = TONE_LABEL[M.tone];
    b.title = `彩度：${TONE_LABEL[M.tone]}（高＝每科分色、中＝每層一色、低＝不分色），按一下換成${TONE_LABEL[nextTone(M.tone)]}`;
    b.setAttribute('aria-label', `彩度：${TONE_LABEL[M.tone]}，按一下換成${TONE_LABEL[nextTone(M.tone)]}`);
  }
  function label(n) { return M.src === 'outline' ? n.t : K().shortTitle(n.t, n.k.length); }

  function nodeEl(id) {
    let e = M.els.get(id);
    if (e) return e;
    const n = M.N[id];
    const d = document.createElement('div');
    d.className = 'mm-node';
    d.dataset.id = id;
    d.setAttribute('role', 'treeitem');
    d.tabIndex = -1;
    const head = `${n.m ? `<span class="mm-m">${esc(n.m)}</span>` : ''}<span class="mm-t">${esc(id === 0 ? M.payload.title : label(n))}</span><span class="mm-prog"></span><span class="mm-note-n" hidden></span>`;
    d.innerHTML = n.k.length || id === 0 ? head
      : `<div class="mm-hd">${head}<button type="button" class="mm-fold" aria-expanded="true">▴</button></div><div class="mm-sut"><div class="mm-s"></div></div><div class="mm-note" data-no-t2s hidden></div><button type="button" class="mm-xb" tabindex="-1" hidden></button>`;
    d.title = id === 0 ? M.payload.title : `${n.m}、${n.t}`;
    let tg = null;
    if (n.k.length) {
      tg = document.createElement('button');
      tg.type = 'button';
      tg.className = 'mm-tog';
      tg.dataset.tog = id;
      tg.tabIndex = -1;
      tg.setAttribute('aria-hidden', 'true');   // 鍵盤／螢幕閱讀器用 →／← 或空白鍵展開收起；放在 tree 底下的按鈕不合 ARIA（axe aria-required-children）
      $('mmWorld').appendChild(tg);
    }
    $('mmWorld').appendChild(d);
    e = { d, tg };
    M.els.set(id, e);
    return e;
  }

  // ── 劃線筆記（第二期）：app.js 的 window.mdwNotes 給本機的筆記；同一份資料、同一批筆記不重算 ──
  function noteInfo() {
    const P = M.payload, api2 = window.mdwNotes;
    const empty = { count: new Int32Array(0), own: new Map() };
    if (!P || !M.N || !api2 || typeof api2.all !== 'function') return empty;
    const all = api2.all();
    const key = `${M.src}|${P.path || P.dir || ''}|${M.N.length}|${all.map(x => `${x.id}:${x.file}:${x.line}:${x.at}`).join(',')}`;
    if (M.noteKey === key && M.noteInfo) return M.noteInfo;
    const notes = [];
    for (const x of all) {
      const f = fileIndexOf(x.file);
      if (f >= 0) notes.push(Object.assign({ f }, x));
    }
    notes.sort((a, b) => (a.f - b.f) || (a.line - b.line));
    M.noteKey = key;
    M.noteInfo = noteNodes(M.N, notes);
    return M.noteInfo;
  }
  /** 這一科（含底下）的筆記，依經文順序 */
  function noteList(NT, id) {
    const out = [];
    const walk = x => { const o = NT.own.get(x); if (o) out.push(...o); for (const k of M.N[x].k) if (NT.count[k]) walk(k); };
    walk(id);
    return out;
  }
  function brief(t, n) { const s = String(t || '').replace(/\s+/g, ' ').trim(); return s.length > n ? s.slice(0, n) + '…' : s; }

  function render(keepView) {
    const N = M.N;
    const hereId = hereOf();
    M.path = new Set();
    for (let x = hereId; x > 0; x = N[x].p) if (x !== hereId) M.path.add(x);
    const speak = M.speak;
    const speakPath = new Set();
    if (speak > 0 && N[speak]) for (let x = N[speak].p; x > 0; x = N[x].p) speakPath.add(x);
    const { ids, truncated } = visibleIds(N, M.rootId, openFn, MAX_VISIBLE);
    const NT = noteInfo();
    const vs = new Set(ids);
    for (const [id, e] of M.els) if (!vs.has(id)) { e.d.remove(); if (e.tg) e.tg.remove(); M.els.delete(id); }
    const onPath = new Set(M.path); if (hereId) onPath.add(hereId);
    const hitSet = new Set(M.hits);
    const needText = [], needX = [], needC = [];
    for (const id of ids) {
      const { d, tg } = nodeEl(id);
      const n = N[id], rd = n.d - N[M.rootId].d, leaf = !n.k.length && id !== 0;
      d.className = 'mm-node ' + (rd === 0 ? 'mm-d0' : rd === 1 ? 'mm-d1' : rd === 2 ? 'mm-d2' : 'mm-dn')
        + (leaf ? ' mm-leaf' : '') + (id === hereId ? ' is-here' : '') + (onPath.has(id) ? ' on-path' : '')
        + (id === M.sel ? ' is-sel' : '') + (hitSet.has(id) ? ' is-hit' : '')
        + (speak && id === speak ? ' is-speak' : speakPath.has(id) ? ' speak-path' : '')
        + (leaf && isFolded(id) ? ' is-folded' : '');
      d.style.setProperty('--c', colorOf(id));
      d.setAttribute('aria-level', rd + 1);
      d.setAttribute('aria-selected', id === M.sel ? 'true' : 'false');
      if (id === hereId) d.setAttribute('aria-current', 'location'); else d.removeAttribute('aria-current');
      const prog = d.querySelector('.mm-prog');
      const sp = !!speak && id === speak;
      prog.textContent = sp ? (M.tts.playing ? '🔊' : M.tts.ended ? '' : '⏸') : '';
      prog.title = sp ? (M.tts.playing ? '正在朗讀' : M.tts.ended ? '' : '朗讀暫停') : '';
      // 劃線筆記（第二期）：科名後「✎ 幾則」（含底下各科）；末端科在經文下附自己的筆記
      const nb = d.querySelector('.mm-note-n'), nc = NT.count[id] || 0;
      nb.hidden = !nc;
      if (nc) {
        nb.textContent = `✎${nc}`;
        const mine = noteList(NT, id);
        nb.title = `${nc} 則筆記` + (mine.length ? '：\n' + mine.slice(0, 3).map(x => '・' + brief(x.n, 40)).join('\n') : '');
        nb.setAttribute('aria-label', `${nc} 則筆記`);
      }
      if (leaf) {
        const nd = d.querySelector('.mm-note'), own = NT.own.get(id) || [];
        nd.hidden = !own.length;
        const txt = own.map(x => brief(x.n, 80)).join('\n');
        if (nd.textContent !== txt) nd.textContent = txt;
        d.classList.toggle('has-note', !!own.length);
      }
      if (tg) {
        const o = openFn(id), c = M.desc[id];
        tg.className = 'mm-tog' + (o ? ' is-open' : '');
        tg.style.setProperty('--c', colorOf(id));
        tg.textContent = o ? '−' : (c > 999 ? '999+' : String(c));
        tg.setAttribute('aria-label', `${o ? '收起' : '展開'}「${n.m} ${label(n)}」，底下 ${c} ${W().u}`);
        d.setAttribute('aria-expanded', o ? 'true' : 'false');
      }
      if (leaf) {
        const sb = d.querySelector('.mm-s');
        const key = textKey(n);
        const t = M.texts.get(key) || '';
        if (sb.textContent !== t) sb.textContent = t;
        if (M.sutra && !M.texts.has(key)) needText.push(id);
        // 大綱列表（M.outline）才在內文下接 600 字整節；科判列表只放科判與經文（2026-12-14），圖上只掛標籤
        if (listExplain() && M.outline && !M.xtexts.has(key)) needX.push(id);
        if (M.explain && !M.xcounts.has(key)) needC.push(id);
        badge(id, d);
        // 框裡看得到的字只有經文（開著）；沒有就收起文字區與折疊鈕
        d.classList.toggle('no-sut', !(M.sutra && t));
        const fb = d.querySelector('.mm-fold');
        const f = isFolded(id), tx = W().text;
        fb.textContent = f ? '▾' : '▴';
        fb.setAttribute('aria-expanded', f ? 'false' : 'true');
        fb.setAttribute('aria-label', f ? `展開全部${tx}` : `折疊${tx}，只顯示前三行`);
        fb.title = f ? `展開全部${tx}` : `折疊${tx}`;
      }
    }
    // 文字不超過三行就不需要折疊鈕（2026-12-02 使用者要求）：先一起量、再一起改 class，避免反覆排版。
    const shortOf = [];
    for (const id of ids) {
      const n = N[id];
      if (n.k.length || id === 0) continue;
      const { d } = M.els.get(id);
      if (d.classList.contains('no-sut')) continue;
      const box = d.querySelector('.mm-sut');
      const lh = parseFloat(getComputedStyle(box).lineHeight) || 22;
      const full = M.vert ? box.scrollWidth : box.scrollHeight;
      shortOf.push([d, full <= lh * 3 + 12]);
    }
    for (const [d, short] of shortOf) d.classList.toggle('is-short', short);
    // 量尺寸、排版
    const size = new Map();
    for (const id of ids) { const { d } = M.els.get(id); size.set(id, { w: d.offsetWidth, h: d.offsetHeight }); }
    const gapA = narrow() ? 40 : 56, gapB = narrow() ? 8 : 10;
    const L = layout(N, M.rootId, ids, id => size.get(id), openFn, { vert: M.vert, gapA, gapB });
    M.pos = L.pos; M.w = L.w; M.h = L.h; M.size = size;
    const segs = [];
    for (const id of ids) {
      const p = L.pos.get(id), sz = size.get(id), { d, tg } = M.els.get(id);
      d.style.transform = `translate(${p.x}px,${p.y}px)`;
      const o = openFn(id);
      if (tg) {
        tg.style.transform = M.vert ? `translate(${p.x + sz.w / 2}px,${p.y + sz.h + 14}px)` : `translate(${p.x + sz.w + 14}px,${p.y + sz.h / 2}px)`;
      }
      if (id !== M.rootId && vs.has(N[id].p)) {
        const pid = N[id].p, q = L.pos.get(pid), qs = size.get(pid), gap = M.els.get(pid).tg ? 28 : 0;
        let path;
        if (M.vert) {
          const sx = q.x + qs.w / 2, sy = q.y + qs.h + gap, tx = p.x + sz.w / 2, ty = p.y, my = (sy + ty) / 2;
          path = `M${sx},${sy} C${sx},${my} ${tx},${my} ${tx},${ty}`;
        } else {
          const sx = q.x + qs.w + gap, sy = q.y + qs.h / 2, tx = p.x, ty = p.y + sz.h / 2, mx = (sx + tx) / 2;
          path = `M${sx},${sy} C${mx},${sy} ${mx},${ty} ${tx},${ty}`;
        }
        segs.push(`<path data-id="${id}" d="${path}" stroke="${colorOf(id)}" stroke-width="${N[id].d - N[M.rootId].d <= 1 ? 2.4 : 1.5}" fill="none"/>`);
      }
      void o;
    }
    $('mmEdges').innerHTML = segs.join('');
    $('mmLv').textContent = `${M.levels} 層`;
    $('mmLess').disabled = M.levels <= 1;
    $('mmMore').disabled = M.levels >= 12;
    crumb();
    if (M.trace != null) trace(M.els.has(M.trace) ? M.trace : null);
    if (!keepView) fit(); else apply();
    if (truncated) toast(`這一層以下超過 ${MAX_VISIBLE} ${W().u}，只畫了前面一部分；請少開一層或「聚焦此${W().u}」`);
    if (needText.length) fetchTexts(needText);
    if (needX.length) fetchTexts(needX, true);
    if (needC.length) fetchCounts(needC);
    if (M.outline) renderOutline();
  }

  function textKey(n) { return `${n.f}:${n.l}`; }

  // 經文（explain：解釋）依需要才取；同一科只問一次
  function fetchTexts(ids, explain) {
    const texts = explain ? M.xtexts : M.texts, pending = explain ? M.xpending : M.pending;
    const byFile = new Map();
    for (const id of ids) {
      const n = M.N[id];
      const key = textKey(n);
      if (n.f < 0 || !n.l || pending.has(key) || texts.has(key)) continue;
      pending.add(key);
      if (!byFile.has(n.f)) byFile.set(n.f, []);
      byFile.get(n.f).push(n.l);
    }
    const payload = M.payload;
    for (const [f, lines] of byFile) {
      const file = fileOf(payload, f);
      for (let i = 0; i < lines.length; i += SUTRA_BATCH) {
        const part = lines.slice(i, i + SUTRA_BATCH);
        const ends = explain ? `&explain=1&ends=${part.map(l => M.nextLine.get(`${f}:${l}`) || 0).join(',')}` : '';
        fetch(`/api/kepan/sutra?path=${encodeURIComponent(file)}&lines=${part.join(',')}${ends}`)
          .then(r => (r.ok ? r.json() : { texts: {}, failed: true }))
          .catch(() => ({ texts: {}, failed: true }))
          .then(j => {
            if (payload !== M.payload) return;
            if (j.failed && M.on) toast('有些經文讀取失敗，關掉心智圖再打開可以重試');
            for (const l of part) { const k = `${f}:${l}`; pending.delete(k); texts.set(k, (j.texts && j.texts[l]) || ''); }
            if (!M.on) return;
            render(true);
            if (!explain && xp) xp.refreshSutra();
            if (M.autoFit) fit();   // 剛打開還沒動過：文字到了框變高，重新放進畫面
            else if (!M.pending.size && !M.xpending.size) reaim();   // 置中過的科：經文到了框變大、版面跟著移動，用最後的大小再置中一次
          });
      }
    }
  }
  /** 末端科的解釋字數與開頭（框下「解釋」標籤、滑鼠停留預覽）：不改框的大小，到了只更新標籤 */
  function fetchCounts(ids) {
    const byFile = new Map();
    for (const id of ids) {
      const n = M.N[id], key = textKey(n);
      if (n.f < 0 || !n.l || M.xcpending.has(key) || M.xcounts.has(key)) continue;
      M.xcpending.add(key);
      if (!byFile.has(n.f)) byFile.set(n.f, []);
      byFile.get(n.f).push(n.l);
    }
    const payload = M.payload;
    for (const [f, lines] of byFile) {
      for (let i = 0; i < lines.length; i += SUTRA_BATCH) {
        const part = lines.slice(i, i + SUTRA_BATCH);
        const ends = part.map(l => M.nextLine.get(`${f}:${l}`) || 0).join(',');
        fetch(`/api/kepan/sutra?path=${encodeURIComponent(fileOf(payload, f))}&lines=${part.join(',')}&explain=count&ends=${ends}`)
          .then(r => (r.ok ? r.json() : {})).catch(() => ({}))
          .then(j => {
            if (payload !== M.payload) return;
            const c = (j && j.counts) || {}, h = (j && j.heads) || {};
            for (const l of part) { const k = `${f}:${l}`; M.xcpending.delete(k); M.xcounts.set(k, { n: c[l] || 0, head: h[l] || '' }); }
            if (M.on) for (const [id, e] of M.els) badge(id, e.d);
          });
      }
    }
  }
  /** 框下的「解釋」：工具列開關開著、這一科有講解才出現；解釋欄正開著這一科就亮起來 */
  function badge(id, d) {
    const b = d.querySelector('.mm-xb');
    if (!b) return;
    const c = M.xcounts.get(textKey(M.N[id]));
    const on = !!(M.explain && c && c.n);
    b.hidden = !on;
    if (!on) return;
    // 標籤只寫「解釋」（大綱是「整節」），不寫字數（2026-12-13 使用者要求，避免窄框相鄰標籤疊在一起）；
    // 字數留在讀螢幕的說明、停留預覽與解釋欄標題
    const txt = W().exp;
    if (b.textContent !== txt) b.textContent = txt;
    const cur = !!xp && xp.currentId() === id;
    b.classList.toggle('is-on', cur);
    b.setAttribute('aria-expanded', cur ? 'true' : 'false');
    b.setAttribute('aria-label', `${window.MdwMindmapExplain.badgeText(W().exp, c.n)}，打開${W().exp}欄`);
  }
  // ── 解釋欄（mindmap-explain.js）──
  let xp = null;
  function makeXp() {
    const X = window.MdwMindmapExplain;
    if (!X) return null;
    return X.create({
      main: $('mmMain'), root: M.el,
      node: id => M.N && M.N[id],
      file: f => fileOf(M.payload, f),
      endOf: id => M.nextLine.get(textKey(M.N[id])) || 0,
      title: id => ({ m: M.N[id].m || '', t: id === 0 ? M.payload.title : label(M.N[id]) }),
      color: id => colorOf(id),
      words: () => W(),
      zoom: () => M.scale,
      sutra: id => { const n = M.N[id], k = textKey(n); if (n.f < 0 || !n.l) return ''; if (!M.texts.has(k)) { fetchTexts([id]); return undefined; } return M.texts.get(k); },
      needSutra: id => fetchTexts([id]),
      payload: () => M.payload,
      step: dir => step(dir),
      read: id => read(id),
      speak: id => speak(id),
      canSpeak: id => !!(window.mdwTts && window.mdwTts.enabled() && speakRange(M.N, id)),
      layout: xpLayout,
      focusNode: () => focusSel()
    });
  }
  /** 解釋欄開關、改大小：畫布寬（側欄）或可見高度（抽屜）變了，把選取的科放回看得到的地方 */
  function xpLayout(o) {
    M.insetB = o.open && o.sheet ? o.h : 0;
    if (!M.on || M.outline) return;
    for (const [id, e] of M.els) badge(id, e.d);
    showAct(M.sel);
    if (M.sel && M.pos.has(M.sel)) center(M.sel); else apply();
  }
  function openXp(id, opts) {
    if (!xp || !id || !M.N[id] || M.N[id].f < 0) return;
    xp.open(id, opts);
    for (const [k, e] of M.els) badge(k, e.d);
  }

  /** 外框上的文字開關：mm-nosut 藏經文（末端科收窄，mm-notext）、mm-explain 顯示「解釋」標籤 */
  function textClasses() {
    M.el.classList.toggle('mm-nosut', !M.sutra);
    M.el.classList.toggle('mm-explain', M.explain);
    M.el.classList.toggle('mm-notext', !M.sutra);
  }
  function apply() {
    $('mmWorld').style.transform = `translate(${M.tx}px,${M.ty}px) scale(${M.scale})`;
    zoomUi();
    drawMini();
  }
  /** ＋／− 中間的比例；到上下限時那一顆停用 */
  function zoomUi() {
    const pct = $('mmZoomPct');
    if (!pct) return;
    pct.textContent = Math.round(M.scale * 100) + '%';
    $('mmZoomIn').disabled = M.scale >= ZOOM_MAX - 0.001;
    $('mmZoomOut').disabled = M.scale <= ZOOM_MIN + 0.001;
  }
  /** ＋／− 鈕、鍵盤 + - 0：以畫面中心縮放（dir 0＝回到 100%） */
  function zoomBy(dir) {
    if (M.outline) return;
    M.autoFit = false; M.userMoveAt = Date.now();
    const r = $('mmStage').getBoundingClientRect();
    glide();
    zoomAt(dir ? zoomStep(M.scale, dir) : 1, r.left + r.width / 2, r.top + r.height / 2);
  }
  /** 空白處雙擊（雙點）：以點的位置為中心放大，Shift＋雙擊縮小；已到上下限就提示 */
  function tapZoomAt(dir, cx, cy) {
    if (M.outline) return;
    const s = tapZoom(M.scale, dir);
    if (Math.abs(s - M.scale) < 0.001) { toast(dir > 0 ? '已放到最大' : '已縮到最小'); return; }
    M.autoFit = false; M.userMoveAt = Date.now();
    glide();
    zoomAt(s, cx, cy);
  }
  function glide() {
    if (reduceMotion()) return;
    const w = $('mmWorld');
    w.classList.add('is-glide');
    clearTimeout(glide.t);
    glide.t = setTimeout(() => w.classList.remove('is-glide'), 320);
  }
  function fit() {
    M.aim = null;
    const st0 = $('mmStage'), sw = st0.clientWidth, sh = st0.clientHeight;
    M.scale = Math.min(1.1, Math.max(0.25, Math.min((sw - 48) / Math.max(1, M.w), (sh - 48) / Math.max(1, M.h))));
    M.tx = (sw - M.w * M.scale) / 2;
    M.ty = Math.max(16, (sh - M.h * M.scale) / 2);
    apply();
  }
  /**
   * 置中目標（M.aim）：記住最後一次是「置中某科」還是「置中某科＋子科整塊」。
   * 末端科的經文是展開後才去抓的，抓到後框變大、整張圖重排，原本算好的置中就歪了；
   * 經文全文／折疊三行、經文開關也會改變大小。所以大小一變就用新的大小再對一次，
   * 直到讀者自己拖曳、縮放（M.userMoveAt 晚於 aim.at）為止。
   */
  function aimValid() { return !!(M.aim && M.userMoveAt <= M.aim.at && M.pos.has(M.aim.id)); }
  function reaim() {
    clearTimeout(M.aimTimer);
    if (!aimValid()) return false;
    const a = M.aim;
    if (a.kind === 'block') placeBlock(a.id); else placeNode(a.id, a.z);
    return true;
  }
  /** 這一科連同看得到的子科，還有沒抓到經文的末端科 */
  function blockPending(id) {
    if (!(M.sutra && M.pending.size)) return false;
    const stack = [id];
    while (stack.length) {
      const x = stack.pop(), n = M.N[x];
      if (!M.pos.has(x)) continue;
      if (!n.k.length && M.sutra && M.pending.has(textKey(n))) return true;
      if (openFn(x)) stack.push(...n.k);
    }
    return false;
  }
  function center(id, z) {
    if (!M.pos.get(id) || !(M.size && M.size.get(id))) return;
    M.aim = { kind: 'node', id, z: z || 0, at: Date.now() };
    placeNode(id, z);
  }
  function placeNode(id, z) {
    const p = M.pos.get(id), sz = M.size && M.size.get(id);
    if (!p || !sz) return;
    if (z) M.scale = z;
    const st0 = $('mmStage');
    M.tx = st0.clientWidth / 2 - (p.x + sz.w / 2) * M.scale;
    M.ty = (st0.clientHeight - M.insetB) / 2 - (p.y + sz.h / 2) * M.scale;   // 底部抽屜開著：放在抽屜上方
    glide();
    apply();
  }
  /**
   * 展開／收起後：這一科連同看得到的子科整塊置中；放得下就放大到 100%，放不下才縮小（最小 50%）。
   * 剛展開的末端科經文還在抓：先等一下（最多 AIM_WAIT_MS），用經文放進去後的大小置中，不要置中兩次。
   */
  function recenter(id) {
    M.aim = { kind: 'block', id, at: Date.now() };
    clearTimeout(M.aimTimer);
    if (blockPending(id)) { M.aimTimer = setTimeout(reaim, AIM_WAIT_MS); return; }
    placeBlock(id);
  }
  function placeBlock(id) {
    let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
    const stack = [id];
    while (stack.length) {
      const x = stack.pop(), p = M.pos.get(x), sz = M.size.get(x);
      if (!p) continue;
      x0 = Math.min(x0, p.x); y0 = Math.min(y0, p.y); x1 = Math.max(x1, p.x + sz.w); y1 = Math.max(y1, p.y + sz.h);
      if (openFn(x)) stack.push(...M.N[x].k);
    }
    if (!isFinite(x0)) return;
    const st0 = $('mmStage'), sw = st0.clientWidth, sh = st0.clientHeight - M.insetB, pad = 40;
    const fitS = Math.min((sw - pad * 2) / (x1 - x0), (sh - pad * 2) / (y1 - y0));
    M.scale = Math.max(0.5, Math.min(fitS, 1));
    M.tx = sw / 2 - (x0 + x1) / 2 * M.scale;
    M.ty = sh / 2 - (y0 + y1) / 2 * M.scale;
    glide();
    apply();
  }
  function zoomAt(s, cx, cy) {
    const r = $('mmStage').getBoundingClientRect();
    cx -= r.left; cy -= r.top;
    s = Math.max(ZOOM_MIN, Math.min(ZOOM_MAX, s));
    M.tx = cx - (cx - M.tx) * s / M.scale;
    M.ty = cy - (cy - M.ty) * s / M.scale;
    M.scale = s;
    apply();
  }

  // ── 縮圖 ──
  function drawMini() {
    const c = $('mmMini');
    if (!c) return;
    const st0 = $('mmStage'), sw = st0.clientWidth, sh = st0.clientHeight;
    const big = M.w * M.scale > sw * 1.05 || M.h * M.scale > sh * 1.05;
    c.hidden = !big || M.outline;
    if (c.hidden) return;
    const W = c.width, H = c.height, k = Math.min(W / Math.max(1, M.w), H / Math.max(1, M.h));
    const ox = (W - M.w * k) / 2, oy = (H - M.h * k) / 2;
    M.mini = { k, ox, oy };
    const g = c.getContext('2d');
    const cs = getComputedStyle(M.el);
    g.clearRect(0, 0, W, H);
    g.fillStyle = cs.getPropertyValue('--text-muted').trim() || '#888';
    g.globalAlpha = 0.45;
    const here = hereOf();
    for (const [id, p] of M.pos) {
      const sz = M.size.get(id);
      g.fillRect(ox + p.x * k, oy + p.y * k, Math.max(1, sz.w * k), Math.max(1, sz.h * k));
    }
    g.globalAlpha = 1;
    const hp = M.pos.get(here);
    if (hp) { g.fillStyle = cs.getPropertyValue('--accent').trim() || '#a63a2b'; const sz = M.size.get(here); g.fillRect(ox + hp.x * k - 1, oy + hp.y * k - 1, sz.w * k + 2, sz.h * k + 2); }
    g.strokeStyle = cs.getPropertyValue('--accent').trim() || '#a63a2b';
    g.lineWidth = 1.5;
    g.strokeRect(ox + (-M.tx / M.scale) * k, oy + (-M.ty / M.scale) * k, (sw / M.scale) * k, (sh / M.scale) * k);
  }
  function miniPan(e) {
    const c = $('mmMini'), r = c.getBoundingClientRect(), m = M.mini;
    if (!m) return;
    const wx = (e.clientX - r.left - m.ox) / m.k, wy = (e.clientY - r.top - m.oy) / m.k;
    const st0 = $('mmStage');
    M.tx = st0.clientWidth / 2 - wx * M.scale;
    M.ty = st0.clientHeight / 2 - wy * M.scale;
    apply();
  }

  // ── 互動 ──
  function toggle(id) {
    M.autoFit = false;
    if (openFn(id)) { M.open.delete(id); M.closed.add(id); } else { M.closed.delete(id); M.open.add(id); }
    render(true);
    recenter(id);
  }
  function select(id, opts) {
    M.sel = id;
    M.autoFit = false;
    render(true);
    showAct(id);
    if (!opts || opts.focus !== false) focusSel();
  }
  function focusSel() {
    for (const [id, e] of M.els) e.d.tabIndex = id === M.sel ? 0 : -1;
    const e = M.els.get(M.sel);
    if (e) e.d.focus({ preventScroll: true });
  }
  function showAct(id) {
    const n = M.N && M.N[id];
    const box = $('mmAct');
    if ((!id || !n) && xp && xp.isOpen()) xp.close({ focus: false });   // 點空白處取消選取：解釋欄跟著收
    if (!id || !n) { box.hidden = !M.selMode; return; }
    box.hidden = false;
    $('mmActLbl').textContent = n.m ? `${n.m} ${label(n)}` : label(n);
    $('mmFocus').hidden = !n.k.length || id === M.rootId;
    const tts = window.mdwTts, r = speakRange(M.N, id);
    $('mmSpeak').hidden = !(tts && tts.enabled() && r);
    $('mmSpeak').textContent = `朗讀此${W().u}`;
    $('mmShare').hidden = typeof window.mdwShareFileUrl !== 'function' || n.f < 0;
    const xb = $('mmXpBtn');
    xb.hidden = !xp || n.f < 0 || !n.l;
    xb.setAttribute('aria-expanded', xp && xp.isOpen() ? 'true' : 'false');
    // 解釋欄開著：內容跟著選取換；手機抽屜開著時，抽屜底部已有朗讀／閱讀，動作列先收起
    if (xp && xp.isOpen()) { if (n.f >= 0) xp.show(id); if (xp.isSheet() && !M.selMode) box.hidden = true; }
  }
  // ── 框內選字（2026-12-02）：底部動作列換成「辭典、複製（附出處）、到原文」 ──
  /** 目前選取若在某個框的經文／解釋裡，傳回 { id, text }（跨到別的框只取第一個框裡的部分） */
  function selInNode() {
    const s = window.getSelection();
    if (!s || !s.rangeCount || s.isCollapsed || !M.el) return null;
    const r = s.getRangeAt(0);
    const startEl = r.startContainer.nodeType === 1 ? r.startContainer : r.startContainer.parentElement;
    const sut = startEl && startEl.closest && startEl.closest('.mm-sut, .mm-xp-sut, .mm-xp-x');
    const nd = sut && sut.closest('.mm-node, .mm-xp');
    if (!nd || !M.el.contains(nd)) return null;   // 解釋欄（.mm-xp）的 data-id 是它正顯示的那一科
    let rr = r;
    if (!sut.contains(r.endContainer)) { rr = r.cloneRange(); rr.setEnd(sut, sut.childNodes.length); }
    const text = rr.toString().trim();
    return text ? { id: +nd.dataset.id, text } : null;
  }
  const charCount = t => (t.match(/[^\s　]/g) || []).length;
  function syncSel() {
    if (!M.on) return;
    const x = selInNode();
    if (x && M.N && M.N[x.id]) {
      M.selText = x.text; M.selId = x.id;
      const brief = x.text.replace(/\s+/g, '');
      $('mmSelLbl').textContent = `已選 ${charCount(x.text)} 字「${brief.length > 10 ? brief.slice(0, 10) + '…' : brief}」`;
      if (!M.selMode) { M.selMode = true; $('mmAct').classList.add('is-selmode'); }
      $('mmSelDict').hidden = !(window.mdwDict && window.mdwDict.available());
      $('mmSelOrig').hidden = M.N[x.id].f < 0;
      $('mmAct').hidden = false;
      return;
    }
    if (Date.now() < M.selPinUntil) return;   // 剛按了動作列（觸控時系統可能先收掉選取）
    exitSel();
  }
  function exitSel() {
    if (!M.selMode) return;
    M.selMode = false;
    $('mmAct').classList.remove('is-selmode');
    showAct(M.sel);
  }
  function clearSel() {
    const s = window.getSelection();
    if (s) s.removeAllRanges();
    M.selPinUntil = 0;
    exitSel();
  }
  function selSource() {
    const n = M.N && M.N[M.selId];
    if (!n || !M.selText || n.f < 0) return null;
    return { n, file: fileOf(M.payload, n.f), text: M.selText };
  }
  /** 選的字從原檔第幾行開始（伺服器比對）；找不到就用該科的行號 */
  function locateSel(src) {
    return fetch(`/api/kepan/sutra?path=${encodeURIComponent(src.file)}&lines=${src.n.l}&find=${encodeURIComponent(src.text.slice(0, 200))}`)
      .then(r => (r.ok ? r.json() : {})).then(d => (d && d.line > 0 ? d.line : src.n.l), () => src.n.l);
  }
  /** 「世尊食時」——《金剛經講記》第 12 行（丙二 別序）＋連結；格式同正文的「複製（附出處）」 */
  function citeText(src, line) {
    const name = src.file.split('/').pop().replace(/\.md$/i, '');
    const n = src.n, head = (n.m ? n.m + ' ' : '') + label(n);
    const url = typeof window.mdwShareFileUrl === 'function' ? window.mdwShareFileUrl(src.file, line) : '';
    return [`「${src.text}」`, `——《${name}》第 ${line} 行（${head}）`, url].filter(Boolean).join('\n');
  }
  function copyCite() {
    const src = selSource();
    if (!src) return;
    const p = locateSel(src).then(line => citeText(src, line));
    const ok = () => toast('已複製選取的字與出處');
    const fallback = t => {
      const ta = document.createElement('textarea');
      ta.value = t; ta.setAttribute('readonly', ''); ta.style.cssText = 'position:fixed;top:0;left:0;opacity:0';
      M.el.appendChild(ta); ta.select();
      let done = false;
      try { done = document.execCommand('copy'); } catch (_) { /* ignore */ }
      ta.remove();
      if (done) ok(); else prompt('複製這段文字', t);
    };
    const plain = () => p.then(t => (navigator.clipboard && navigator.clipboard.writeText ? navigator.clipboard.writeText(t).then(ok, () => fallback(t)) : fallback(t)));
    // 先要行號再寫剪貼簿：Safari 要在點擊當下開始寫，所以把等待交給 ClipboardItem
    if (window.ClipboardItem && navigator.clipboard && navigator.clipboard.write) {
      let item;
      try { item = new ClipboardItem({ 'text/plain': p.then(t => new Blob([t], { type: 'text/plain' })) }); } catch (_) { item = null; }
      if (item) { navigator.clipboard.write([item]).then(ok, plain); return; }
    }
    plain();
  }
  function selDict() {
    if (!M.selText || !window.mdwDict) return;
    window.mdwDict.lookup(M.selText, { overMindmap: true });
  }
  function selOrig() {
    const src = selSource();
    if (!src || typeof window.mdwRevealText !== 'function') return;
    close();
    window.mdwRevealText(src.file, src.n.l, src.text);
  }

  function read(id) {
    if (!id) return;
    close();
    if (M.src !== 'outline') { K().goTo(id); return; }
    const n = M.N[id];
    O.hereFile = O.file; O.hereLine = n.l;
    if (typeof window.mdwScrollToLine === 'function') window.mdwScrollToLine(n.l);
    if (window.innerWidth <= 768 && typeof window.mdwCloseMobileSidebars === 'function') window.mdwCloseMobileSidebars();
  }
  function focusOn(id) {
    M.rootId = id;
    M.open.clear(); M.closed.clear();
    render();
    if (M.sel && M.els.has(M.sel)) showAct(M.sel); else { M.sel = id; showAct(id); }
    focusSel();
  }
  /** 把某一科拉進畫面：不在目前範圍就退回全部（大樹退到它所在的那一段），並展開它的上層。 */
  function reveal(id) {
    if (!isUnder(M.N, id, M.rootId)) { M.rootId = initialRoot(M.N, id, S().scopeDepth); M.open.clear(); M.closed.clear(); }
    for (let x = M.N[id].p; x >= 0 && x !== M.rootId; x = M.N[x].p) { M.open.add(x); M.closed.delete(x); }
    M.closed.delete(M.rootId);
  }
  function step(dir) {
    const cur = M.sel || hereOf();
    let id = dir < 0 ? cur - 1 : cur + 1;
    while (M.N[id] && M.N[id].alias) id += dir < 0 ? -1 : 1;   // 跳過併掉的重述科
    if (id < 1 || id >= M.N.length) { toast(dir < 0 ? `已是第一${W().u}` : `已是最後一${W().u}`); return; }
    reveal(id);
    M.sel = id;
    render(true);
    showAct(id);
    center(id, Math.max(M.scale, 0.9));
    focusSel();
  }
  function crumb() {
    const c = $('mmCrumb');
    if (!M.rootId) { c.hidden = true; c.innerHTML = ''; return; }
    c.hidden = false;
    const chain = [];
    for (let x = M.N[M.rootId].p; x >= 0; x = x === 0 ? -1 : M.N[x].p) chain.unshift(x);
    c.innerHTML = chain.map(a => `<button type="button" data-root="${a}">${a === 0 ? '全部' : esc(M.N[a].m + ' ' + label(M.N[a]))}</button><span aria-hidden="true">›</span>`).join('')
      + `<b aria-current="true">${esc(M.N[M.rootId].m + ' ' + label(M.N[M.rootId]))}</b>`;
  }
  function trace(id) {
    M.trace = id;
    const stage = $('mmStage');
    stage.classList.toggle('is-tracing', id != null);
    for (const x of stage.querySelectorAll('.is-trace')) x.classList.remove('is-trace');
    if (id == null) return;
    const ids = [id];
    for (let x = M.N[id].p; x >= 0 && M.els.has(x); x = x === M.rootId ? -1 : M.N[x].p) ids.push(x);
    if (openFn(id)) ids.push(...M.N[id].k);
    for (const x of ids) {
      const e = M.els.get(x);
      if (e) e.d.classList.add('is-trace');
      const p = stage.querySelector(`path[data-id="${x}"]`);
      if (p && x !== M.rootId) p.classList.add('is-trace');
    }
  }
  function search(q) {
    const r = K().searchNodes(M.N, q, { limit: 60 });
    // 科判也比對篇名（品名）：選中該篇第一科（2026-12-02）
    const files = M.src === 'kepan' && K().searchFiles ? K().searchFiles(M.payload, M.N, q) : [];
    const fileIds = [...new Set(files.map(x => canonId(M.N, x.id)))];
    M.hits = fileIds.concat(r.ids.filter(id => !M.N[id].alias && !fileIds.includes(id)));
    r.total += files.length - r.ids.filter(id => M.N[id].alias).length;
    M.hitIdx = M.hits.length ? 0 : -1;
    M.hitPath = new Set();
    for (const h of M.hits) for (let x = M.N[h].p; x > 0; x = M.N[x].p) M.hitPath.add(x);
    if (M.hits.length && !M.hits.every(h => isUnder(M.N, h, M.rootId))) { M.rootId = 0; }
    render(true);
    if (M.hits.length) { M.sel = M.hits[0]; showAct(M.sel); center(M.sel, Math.max(M.scale, 0.8)); render(true); }
    const u = W().u;
    if (q.trim()) toast(M.hits.length ? `找到 ${r.total} ${u}${r.total > M.hits.length ? `（標出前 ${M.hits.length} ${u}）` : ''}，Enter 跳下一個` : `找不到符合的${u}`);
    hitNav(q);
  }
  /** 搜尋框旁的「‹ 3／12 ›」（2026-12-13 使用者要求）：有結果才出現 */
  function hitNav(q) {
    const nav = $('mmHitNav'), on = M.hits.length > 0 && String(q == null ? $('mmSearch').value : q).trim() !== '';
    nav.hidden = !on;
    if (!on) return;
    $('mmHitPos').textContent = `${M.hitIdx + 1}／${M.hits.length}`;
    $('mmHitPos').setAttribute('aria-label', `第 ${M.hitIdx + 1} 個，共 ${M.hits.length} 個`);
    $('mmHitPrev').disabled = $('mmHitNext').disabled = M.hits.length < 2;
  }
  /** 下一個（dir 1）／上一個（dir -1）搜尋結果，頭尾相接 */
  function nextHit(dir) {
    if (!M.hits.length) return;
    const d = dir < 0 ? -1 : 1;
    M.hitIdx = (M.hitIdx + d + M.hits.length) % M.hits.length;
    M.sel = M.hits[M.hitIdx];
    render(true);
    showAct(M.sel);
    center(M.sel);
    hitNav();
  }
  function share(id) {
    const n = M.N[id];
    const file = fileOf(M.payload, n.f);
    const url = mindmapShareUrl(window.mdwShareFileUrl(file, n.l), M.src);
    const text = `${M.payload.title}｜${n.m ? n.m + ' ' : ''}${label(n)}（${W().title}）`;
    if (touch() && navigator.share) {
      navigator.share({ title: text, url }).catch(err => { if (!err || err.name !== 'AbortError') prompt('複製這個連結', url); });
      return;
    }
    const done = () => toast(`已複製這一${W().u}的心智圖連結`);
    if (navigator.clipboard && navigator.clipboard.writeText) navigator.clipboard.writeText(url).then(done, () => prompt('複製這個連結', url));
    else prompt('複製這個連結', url);
  }
  // ── 朗讀 ──
  function speak(id) {
    const r = speakRange(M.N, id), tts = window.mdwTts;
    if (!r || !tts) return;
    M.userMoveAt = 0;
    tts.read(fileOf(M.payload, r.f), r.line, r.stopLine);
    toast(`朗讀「${label(M.N[id])}」${r.stopLine ? '' : '，讀到本篇結尾'}`);
  }
  /** 朗讀中的檔案是這份資料的第幾個檔（不是回 -1） */
  function fileIndexOf(file) {
    const P = M.payload;
    if (!P || !file) return -1;
    if (M.src === 'outline') return file === P.path ? 0 : -1;
    const parts = file.split('/'), name = parts.pop().replace(/\.md$/i, '');
    return parts.join('/') === (P.dir || '') ? P.files.indexOf(name) : -1;
  }
  function speakId() {
    const t = M.tts;
    if (!t.active || t.ended || !t.line || !M.N) return 0;
    const f = fileIndexOf(t.file);
    return f >= 0 ? speakNodeAt(M.N, f, t.line) : 0;
  }
  /** 朗讀狀態更新（app.js 的 mdw:tts-state）：標出正在讀的科、跟著置中、更新工具列的暫停／停止 */
  function syncSpeak() {
    const t = M.tts;
    const id = speakId();
    const changed = id !== M.speak, prev = M.speak;
    M.speak = id;
    if (xp) xp.onTts(Object.assign({}, t, { fileIndex: fileIndexOf(t.file) }), id, prev);
    if (!M.on) return;
    $('mmTts').hidden = !t.active;
    const st = t.playing ? '朗讀中' : t.ended ? '已讀完' : '已暫停';
    $('mmTtsPlay').hidden = !!t.ended;
    $('mmTtsPlay').textContent = t.playing ? '暫停' : '繼續';
    $('mmTtsPlay').setAttribute('aria-label', t.playing ? '暫停朗讀' : '繼續朗讀');
    $('mmTtsStop').textContent = t.ended ? '關閉' : '停止';
    $('mmTtsLbl').textContent = id ? `${st}：${label(M.N[id])}` : (t.active ? st : '');
    if (changed && id) {
      reveal(id);
      render(true);
      if (Date.now() - M.userMoveAt > FOLLOW_IDLE_MS) center(id, Math.max(M.scale, 0.8));
    } else render(true);
  }
  function setOutline(on) {
    M.outline = on;
    $('mmOutline').setAttribute('aria-pressed', on ? 'true' : 'false');
    $('mmOutlineBox').hidden = !on;
    $('mmStage').hidden = on;
    $('mmMain').hidden = on;
    if (on && xp && xp.isOpen()) xp.close({ focus: false });
    if (on) {
      renderOutline();
      // 大綱列表在內文下接 600 字整節（圖上只有標籤，所以切過來才抓）；科判列表不接解釋
      if (listExplain()) fetchTexts(visibleIds(M.N, M.rootId, openFn, MAX_VISIBLE).ids.filter(id => id !== 0 && !M.N[id].k.length), true);
    }
  }
  // 列表裡要不要接解釋：科判列表只放科判與經文論文（使用者 2026-12-14），大綱列表照舊接「整節」
  function listExplain() { return M.explain && M.src === 'outline'; }
  function renderOutline() {
    const N = M.N, box = $('mmOutlineBox');
    const item = (id, depth) => {
      const n = N[id], o = openFn(id), leaf = !n.k.length && id !== 0;
      const t = leaf && M.sutra ? M.texts.get(textKey(n)) : '';
      const x = leaf && listExplain() ? M.xtexts.get(textKey(n)) : '';
      // 普通巢狀清單（不是 role=tree）：VoiceOver 會念「清單，第 N 層」，用一般的上下滑／Tab 就能讀（VoiceOver 審計 2026-12-18 S3）
      const name = (n.m ? n.m + ' ' : '') + (id === 0 ? M.payload.title : label(n));
      let h = `<li><div class="mm-ol-row" style="--c:${colorOf(id)}">`
        + (n.k.length ? `<button type="button" class="mm-ol-x" data-ol-tog="${id}" aria-expanded="${o}" aria-label="${o ? '收起' : '展開'} ${esc(name)}（底下 ${n.k.length} ${W().u}）">${o ? '▾' : '▸'}</button>` : '<span class="mm-ol-pad"></span>')
        + (n.m ? `<span class="mm-m" aria-hidden="true">${esc(n.m)}</span>` : '')
        + `<a href="#" data-ol-read="${id}" aria-label="${esc(name)}，第 ${depth + 1} 層${id === M.sel ? '，目前選取' : ''}">${esc(id === 0 ? M.payload.title : label(n))}</a>${M.speak && id === M.speak ? '<span class="mm-ol-read">朗讀中</span>' : ''}</div>`
        + (t ? `<p class="mm-ol-sut">${esc(t)}</p>` : '') + (x ? `<p class="mm-ol-sut mm-ol-exp">${esc(x)}</p>` : '');
      if (n.k.length && o) h += '<ul>' + n.k.map(k => item(k, depth + 1)).join('') + '</ul>';
      return h + '</li>';
    };
    box.innerHTML = `<ul aria-label="${W().list}">${item(M.rootId, 0)}</ul>`;
  }

  let toastT = 0;
  function toast(s) {
    const t = $('mmToast');
    t.textContent = s;
    t.classList.add('is-on');
    clearTimeout(toastT);
    toastT = setTimeout(() => t.classList.remove('is-on'), 2600);
  }

  // ── 第一次打開的三步說明（2026-12-02 審計 #13）：每台裝置只自動出現一次，之後在工具列「?」 ──
  const INTRO = 'mdw-mindmap-intro-v1';
  function introHtml() {
    const w = W(), u = w.u, list = w.list;
    const side = M.src === 'outline' ? '側欄「大綱」' : '側欄「科判」';
    // 手機：只留三條操作，其餘收進「更多說明」，鍵盤那段不顯示（2026-12-21 UI/UX 審計第 8 項）
    const phone = narrow();
    return `<h3 class="mm-intro-head" id="mmIntroHead">心智圖怎麼用</h3>`
      + '<ol class="mm-intro-steps">'
      + `<li><b>點一下${u}名</b>：選取，下方出現「閱讀此${u}」</li>`
      + `<li><b>點圓點或雙擊</b>：展開、收起下一層</li>`
      + `<li><b>閱讀此${u}</b>：回到正文的這一${u}</li>`
      + '</ol>'
      + (phone ? '<details class="mm-intro-more"><summary>更多說明</summary>' : '')
      + `<p class="mm-intro-zoom"><b>${w.exp}</b>：${u}框下的「${w.exp}」標籤，點一下在${narrow() ? '下方' : '右邊'}打開${w.exp}欄讀全文${phone ? '' : '（鍵盤 E）'}，換${u}時跟著換；搜尋結果用搜尋框旁的 ‹ › 前後跳。</p>`
      + (phone ? '' : `<p class="mm-intro-zoom"><b>鍵盤</b>：↑↓ 同層上一${u}／下一${u}、→ 展開或進下層、← 收起或回上層、Enter 閱讀此${u}、E ${w.exp}、[ ] 依閱讀順序跳${u}、Esc 關閉。</p>`)
      + (phone ? '<p class="mm-intro-zoom"><b>放大縮小</b>：雙指，或在空白處點兩下；也可用右側 ＋／−。</p>'
        : '<p class="mm-intro-zoom"><b>放大縮小</b>：在空白處雙擊（手機雙點）就以那裡為中心放大，Shift＋雙擊縮小；也可用右側 ＋／−、雙指或 Ctrl＋滾輪。</p>')
      + '<p class="mm-intro-rel"><b>三種看法，同一份大綱</b><br>'
      + `${side}：邊讀邊看自己在哪裡<br>心智圖：看整部的骨架<br>${list}：一行一行讀（螢幕閱讀器、列印）</p>`
      + '<p class="mm-intro-note">這部書的展開與縮放會記在這台裝置，按「重設」回到預設。</p>'
      + (phone ? '</details>' : '')
      + '<button type="button" class="mm-btn mm-pri" data-intro-ok>知道了</button>';
  }
  function showIntro(on) {
    const box = $('mmIntro');
    if (!box) return;
    if (on) box.innerHTML = introHtml();
    box.hidden = !on;
    M.el.classList.toggle('mm-intro-on', !!on);   // 說明卡蓋在「閱讀此科」那列的位置上，開著時先藏起那列
    $('mmHelpBtn').setAttribute('aria-expanded', String(!!on));
  }
  function maybeIntro() {
    let seen = false;
    try { seen = localStorage.getItem(INTRO) === '1'; localStorage.setItem(INTRO, '1'); } catch (_) { seen = true; /* 記不住就不每次跳 */ }
    if (!seen) showIntro(true);
  }

  function wire() {
    const stage = $('mmStage'), world = $('mmWorld');
    $('mmClose').addEventListener('click', close);
    // 手機：工具列放不下，「目前位置、全圖、直排、經文、列表、上一科／下一科」收進 ⋯（2026-12-02）
    $('mmMoreBtn').addEventListener('click', () => {
      const bar = M.el.querySelector('.mm-bar'), on = !bar.classList.contains('is-more');
      bar.classList.toggle('is-more', on);
      $('mmMoreBtn').setAttribute('aria-expanded', String(on));
    });
    $('mmLess').addEventListener('click', () => { M.levels = Math.max(1, M.levels - 1); M.open.clear(); M.closed.clear(); render(); });
    $('mmMore').addEventListener('click', () => { M.levels = Math.min(12, M.levels + 1); M.open.clear(); M.closed.clear(); render(); });
    $('mmFit').addEventListener('click', () => { glide(); fit(); });
    $('mmReset').addEventListener('click', () => {
      forgetBook();
      M.levels = defaultLevels(); M.open.clear(); M.closed.clear();
      if (M.sel) reveal(M.sel);
      render();
      glide();
      if (M.sel && M.pos.has(M.sel)) center(M.sel, 1); else fit();
      toast('已回到預設檢視');
    });
    $('mmHelpBtn').addEventListener('click', () => showIntro($('mmIntro').hidden));
    $('mmIntro').addEventListener('click', e => { if (e.target.closest('[data-intro-ok]')) { showIntro(false); focusSel(); } });
    // 第一次的說明卡：在圖上一動手（拖曳、點選）就收起，不擋操作
    stage.addEventListener('pointerdown', () => { if (!$('mmIntro').hidden) showIntro(false); if (xp) xp.hideTip(); });
    stage.addEventListener('wheel', () => { if (xp) xp.hideTip(); }, { passive: true });
    $('mmZoomIn').addEventListener('click', () => zoomBy(1));
    $('mmZoomOut').addEventListener('click', () => zoomBy(-1));
    $('mmZoomPct').addEventListener('click', () => zoomBy(0));
    $('mmHere').addEventListener('click', () => {
      const h = hereOf();
      if (!h) { toast(`還沒進入任何一${W().u}`); return; }
      reveal(h); M.sel = h; render(true); showAct(h); center(h, 1); focusSel();
    });
    $('mmPrev').addEventListener('click', () => step(-1));
    $('mmNext').addEventListener('click', () => step(1));
    $('mmVert').addEventListener('click', () => {
      M.vert = !M.vert; savePrefs();
      $('mmVert').setAttribute('aria-pressed', M.vert);
      M.el.classList.toggle('mm-vert', M.vert);
      render();
      if (M.sel) center(M.sel);
    });
    $('mmTone').addEventListener('click', () => {
      M.tone = nextTone(M.tone); savePrefs();
      toneBtn();
      render(true);
      toast(TONE_LABEL[M.tone]);
    });
    $('mmSutra').addEventListener('click', () => {
      M.sutra = !M.sutra; savePrefs();
      $('mmSutra').setAttribute('aria-pressed', M.sutra);
      textClasses();
      render(true);
      // 經文開關讓所有末端科變大變小：照原本的置中目標再對一次；沒有就把選取的科留在中間
      if (!reaim() && M.sel && M.pos.has(M.sel)) center(M.sel);
    });
    $('mmOutline').addEventListener('click', () => {
      setOutline(!M.outline);
      // 切換後焦點不能留在被藏起來的地方（以前會掉到 body）：列表 → 選取的那一科（沒有就第一項）；圖 → 選取的科
      if (M.outline) {
        const box = $('mmOutlineBox');
        const a = box.querySelector(`[data-ol-read="${M.sel}"]`) || box.querySelector('[data-ol-read]');
        if (a) a.focus({ preventScroll: false });
      } else focusSel();
    });
    $('mmRead').addEventListener('click', () => read(M.sel));
    $('mmFocus').addEventListener('click', () => focusOn(M.sel));
    $('mmSpeak').addEventListener('click', () => speak(M.sel));
    $('mmXpBtn').addEventListener('click', () => { if (xp && xp.isOpen()) xp.close(); else openXp(M.sel, { focus: true }); });
    $('mmHitPrev').addEventListener('click', () => nextHit(-1));
    $('mmHitNext').addEventListener('click', () => nextHit(1));
    $('mmTtsPlay').addEventListener('click', () => { if (window.mdwTts) window.mdwTts.toggle(); });
    $('mmTtsStop').addEventListener('click', () => { if (window.mdwTts) window.mdwTts.stop(); });
    $('mmShare').addEventListener('click', () => share(M.sel));
    $('mmSelDict').addEventListener('click', selDict);
    $('mmSelCite').addEventListener('click', copyCite);
    $('mmSelOrig').addEventListener('click', selOrig);
    // 按動作列不要把選取清掉：滑鼠擋掉 mousedown 的預設；觸控時系統可能先收選取，暫留選字模式
    const act = $('mmAct');
    act.addEventListener('mousedown', e => { if (M.selMode) e.preventDefault(); });
    act.addEventListener('pointerdown', () => { if (M.selMode) M.selPinUntil = Date.now() + 900; });
    let selT = 0;
    document.addEventListener('selectionchange', () => { if (!M.on) return; clearTimeout(selT); selT = setTimeout(syncSel, 180); });
    $('mmCrumb').addEventListener('click', e => { const b = e.target.closest('[data-root]'); if (b) focusOn(+b.dataset.root); });
    const sIn = $('mmSearch');
    let sT = 0;
    sIn.addEventListener('input', () => { clearTimeout(sT); sT = setTimeout(() => search(sIn.value), 200); });
    sIn.addEventListener('keydown', e => { if (e.key === 'Enter' && !e.isComposing && e.keyCode !== 229) { e.preventDefault(); nextHit(e.shiftKey ? -1 : 1); } });

    // 點科：單擊選取；兩下（350ms 內）有子科就展開／收起，末端科就閱讀。手機雙點走同一條路
    let lastTap = { id: -1, t: 0 };
    world.addEventListener('click', e => {
      const tg = e.target.closest('.mm-tog');
      if (tg) { e.stopPropagation(); toggle(+tg.dataset.tog); return; }
      const fb = e.target.closest('.mm-fold');
      const nd = e.target.closest('.mm-node');
      if (!nd) return;
      e.stopPropagation();
      const id = +nd.dataset.id;
      // 框下「解釋」：選取並打開（已開著這一科就關掉）解釋欄；不算進雙擊
      if (e.target.closest('.mm-xb')) {
        lastTap = { id: -1, t: 0 };
        if (xp && xp.isOpen() && xp.currentId() === id) { xp.close(); return; }
        M.sel = id; render(true); showAct(id); openXp(id); focusSel();
        return;
      }
      if (fb) { if (M.folded.has(id)) M.folded.delete(id); else M.folded.add(id); render(true); reaim(); return; }   // 與預設相反的才記；框變大小後重新置中
      const now = Date.now();
      if (lastTap.id === id && now - lastTap.t < 350) {
        lastTap = { id: -1, t: 0 };
        if (M.N[id].k.length) toggle(id); else read(id);
        return;
      }
      lastTap = { id, t: now };
      select(id);
    });
    world.addEventListener('mousedown', e => { if (e.detail > 1 && e.target.closest('.mm-node')) e.preventDefault(); });
    world.addEventListener('pointerover', e => {
      if (e.pointerType !== 'mouse') return;
      const nd = e.target.closest('.mm-node');
      if (nd) trace(+nd.dataset.id);
      // 滑鼠停在末端科上 0.6 秒：浮出解釋開頭（拖曳中不算）
      if (nd && xp && M.explain && !stage.classList.contains('is-drag') && !nd.contains(e.relatedTarget)) {
        const id = +nd.dataset.id, n = M.N[id];
        if (!n.k.length && id !== 0) xp.hoverStart(id, () => nd.getBoundingClientRect(), M.xcounts.get(textKey(n)));
      }
    });
    world.addEventListener('pointerout', e => {
      if (e.pointerType !== 'mouse') return;
      const nd = e.target.closest('.mm-node');
      if (nd && !nd.contains(e.relatedTarget)) { trace(null); if (xp) xp.hideTip(); }
    });
    // 只有鍵盤移動焦點時才突顯（打開時程式把焦點放到選取的科，不該讓整張圖淡掉）
    world.addEventListener('focusin', e => { const nd = e.target.closest('.mm-node'); if (nd && M.kbd) trace(+nd.dataset.id); });
    M.el.addEventListener('keydown', () => { M.kbd = true; }, true);
    M.el.addEventListener('pointerdown', () => { M.kbd = false; }, true);
    world.addEventListener('focusout', () => trace(null));

    // 拖曳、縮放（滑鼠滾輪＝移動，Ctrl／觸控板捏合＝縮放，雙指＝縮放）
    // 空白處雙擊（手機雙點）＝以那一點為中心放大，Shift＋雙擊縮小。拖曳後放開、雙指捏合都不算一下。
    // 畫布 touch-action: none，瀏覽器不會自己把整頁放大。
    const pts = new Map();
    let pinch = null, moved = false, multi = false, lastEmpty = null;
    stage.addEventListener('pointerdown', e => {
      if (e.target.closest('.mm-node, .mm-tog, .mm-act, .mm-mini, .mm-zoom')) return;
      M.autoFit = false; M.userMoveAt = Date.now();
      stage.setPointerCapture(e.pointerId);
      if (!pts.size) { moved = false; multi = false; }
      pts.set(e.pointerId, { x: e.clientX, y: e.clientY });
      if (pts.size > 1) multi = true;
      stage.classList.add('is-drag');
      if (pts.size === 2) { const [a, b] = [...pts.values()]; pinch = { d: Math.hypot(a.x - b.x, a.y - b.y), s: M.scale }; }
    });
    stage.addEventListener('pointermove', e => {
      if (!pts.has(e.pointerId)) return;
      const p = pts.get(e.pointerId), dx = e.clientX - p.x, dy = e.clientY - p.y;
      pts.set(e.pointerId, { x: e.clientX, y: e.clientY });
      if (Math.abs(dx) + Math.abs(dy) > 2) moved = true;
      if (pts.size === 2 && pinch) { const [a, b] = [...pts.values()]; zoomAt(pinch.s * Math.hypot(a.x - b.x, a.y - b.y) / pinch.d, (a.x + b.x) / 2, (a.y + b.y) / 2); }
      else { M.tx += dx; M.ty += dy; apply(); }
    });
    const up = e => { pts.delete(e.pointerId); if (pts.size < 2) pinch = null; if (!pts.size) stage.classList.remove('is-drag'); };
    stage.addEventListener('pointerup', up);
    stage.addEventListener('pointercancel', up);
    stage.addEventListener('click', e => {
      if (e.target.closest('.mm-node, .mm-tog, .mm-act, .mm-mini, .mm-zoom')) return;
      if (moved || multi) { lastEmpty = null; return; }
      const cur = { t: Date.now(), x: e.clientX, y: e.clientY };
      if (isEmptyDoubleTap(lastEmpty, cur)) { lastEmpty = null; tapZoomAt(e.shiftKey ? -1 : 1, cur.x, cur.y); return; }
      lastEmpty = cur;
      M.sel = 0; $('mmAct').hidden = true; render(true);
    });
    // 空白處雙擊不要選到字（反白）
    stage.addEventListener('mousedown', e => { if (e.detail > 1 && !e.target.closest('.mm-node, .mm-act, .mm-zoom, input')) e.preventDefault(); });
    stage.addEventListener('wheel', e => {
      e.preventDefault();
      M.autoFit = false; M.userMoveAt = Date.now();
      if (e.ctrlKey || e.metaKey) zoomAt(M.scale * Math.exp(-e.deltaY * 0.01), e.clientX, e.clientY);
      else { M.tx -= e.deltaX; M.ty -= e.deltaY; apply(); }
    }, { passive: false });
    const mini = $('mmMini');
    mini.addEventListener('pointerdown', e => { mini.setPointerCapture(e.pointerId); miniPan(e); mini.dataset.drag = '1'; });
    mini.addEventListener('pointermove', e => { if (mini.dataset.drag) miniPan(e); });
    mini.addEventListener('pointerup', () => { delete mini.dataset.drag; });

    // 科判列表／大綱列表
    $('mmOutlineBox').addEventListener('click', e => {
      const t = e.target.closest('[data-ol-tog]');
      if (t) { const id = +t.dataset.olTog; if (openFn(id)) { M.open.delete(id); M.closed.add(id); } else { M.closed.delete(id); M.open.add(id); } render(true); const b = $('mmOutlineBox').querySelector(`[data-ol-tog="${id}"]`); if (b) b.focus(); return; }
      const a = e.target.closest('[data-ol-read]');
      if (a) { e.preventDefault(); read(+a.dataset.olRead); }
    });

    // 鍵盤：↑↓ 同層、← 收起或回上層、→ 展開或進下層、Enter 閱讀、空白鍵 展開收起、[ ] 上一科／下一科、Esc 關閉
    M.el.addEventListener('keydown', e => {
      if (e.key === 'Escape') {
        if (e.isComposing || e.keyCode === 229) return;   // 搜尋框選字中的 Esc 是取消選字
        e.preventDefault(); e.stopPropagation(); escape(); return;
      }
      const t = e.target;
      if (t && /^(INPUT|TEXTAREA|SELECT)$/.test(t.tagName)) return;
      // stopPropagation：不讓 kepan-sidebar.js 全站的 [ ] 也收到，免得後面的閱讀區跟著跳一科
      if ((e.key === '[' || e.key === ']') && !(window.MdwGlobalKeys && !window.MdwGlobalKeys.singleKeysEnabled())) { e.preventDefault(); e.stopPropagation(); step(e.key === '[' ? -1 : 1); return; }
      if (!e.ctrlKey && !e.metaKey && !e.altKey && !M.outline) {
        // E：打開／關閉解釋欄（選取的科）
        if ((e.key === 'e' || e.key === 'E') && !e.shiftKey && xp && M.sel && !(window.MdwGlobalKeys && !window.MdwGlobalKeys.singleKeysEnabled())) {
          e.preventDefault();
          if (xp.isOpen()) xp.close(); else openXp(M.sel, { focus: true });
          return;
        }
        if (e.key === '+' || e.key === '=') { e.preventDefault(); zoomBy(1); return; }
        if (e.key === '-' || e.key === '_') { e.preventDefault(); zoomBy(-1); return; }
        if (e.key === '0') { e.preventDefault(); zoomBy(0); return; }
      }
      if (!t || !t.closest('.mm-node')) return;
      const id = M.sel, n = M.N[id];
      if (!n) return;
      const sib = n.p >= 0 ? M.N[n.p].k : [], i = sib.indexOf(id);
      // 一律用標準樹狀鍵（↑↓ 同層、→ 展開／進下層、← 收起／回上層），不跟著直排轉向：
      // 螢幕閱讀器使用者看不到版面是直排還是橫排（VoiceOver 審計 2026-12-18 S4）
      const prevKey = 'ArrowUp', nextKey = 'ArrowDown', inKey = 'ArrowRight', outKey = 'ArrowLeft';
      let to = null;
      if (e.key === nextKey) to = sib[i + 1];
      else if (e.key === prevKey) to = sib[i - 1];
      else if (e.key === outKey) { if (openFn(id) && n.k.length) { e.preventDefault(); toggle(id); focusSel(); return; } to = id === M.rootId ? null : n.p; }
      else if (e.key === inKey) { if (n.k.length && !openFn(id)) { e.preventDefault(); toggle(id); focusSel(); return; } to = n.k[0]; }
      else if (e.key === 'Enter') { e.preventDefault(); read(id); return; }
      else if (e.key === ' ') { e.preventDefault(); if (n.k.length) { toggle(id); focusSel(); } return; }
      else return;
      e.preventDefault();
      if (to != null && to >= 0 && M.els.has(to)) { select(to); center(to); }
    });
    // 焦點留在對話框裡：Tab／Shift+Tab 在對話框內循環（以前從最後一顆按 Tab 會掉到 body、再跑到背後的頁首，VoiceOver 審計 2026-12-18 S2）
    M.el.addEventListener('keydown', e => {
      if (e.key !== 'Tab' || e.defaultPrevented || e.altKey || e.ctrlKey || e.metaKey) return;
      const f = tabbables();
      if (!f.length) return;
      const i = f.indexOf(document.activeElement);
      if (e.shiftKey && i <= 0) { e.preventDefault(); f[f.length - 1].focus(); }
      else if (!e.shiftKey && (i === f.length - 1 || i < 0)) { e.preventDefault(); f[0].focus(); }
    });
    M.el.addEventListener('focusout', e => {
      if (M.on && e.relatedTarget && !M.el.contains(e.relatedTarget) && !e.relatedTarget.closest('#dictSidebar')) setTimeout(() => { if (M.on) $('mmClose').focus(); }, 0);
    });
    window.addEventListener('resize', () => { if (M.on && !M.outline) render(true); });
  }

  const TABBABLE = 'a[href], button:not([disabled]), input:not([disabled]):not([type="hidden"]), select:not([disabled]), textarea:not([disabled]), [tabindex]';
  /** 心智圖裡目前看得見、Tab 走得到的元素（依文件順序） */
  function tabbables() {
    return [...M.el.querySelectorAll(TABBABLE)].filter(x => x.tabIndex >= 0 && !x.closest('[hidden],[inert],[aria-hidden="true"]') && x.getClientRects().length && getComputedStyle(x).visibility !== 'hidden');
  }

  /**
   * Esc：先收說明卡（焦點回「?」）；手機的「⋯」選單開著先收選單；搜尋框有字先清掉；否則離開心智圖，焦點回到打開前的位置。
   * 焦點不在心智圖裡（例如點過空白畫布，焦點落在 body）也一樣，由 document 的 keydown 接住（2026-12-02 使用者要求）。
   */
  function escape() {
    if (!$('mmIntro').hidden) { showIntro(false); $('mmHelpBtn').focus(); return; }
    if (dictOver()) { window.mdwDict.close(); focusSel(); return; }
    if (M.selMode) { clearSel(); return; }
    if (xp && xp.isOpen()) { xp.close(); return; }
    const more = $('mmMoreBtn'), bar = M.el.querySelector('.mm-bar');
    if (more && bar && bar.classList.contains('is-more')) { more.click(); more.focus(); return; }
    const q = $('mmSearch');
    if (document.activeElement === q && q.value) { q.value = ''; search(''); return; }
    close();
  }
  const dictOver = () => document.body.classList.contains('mm-dict') && window.mdwDict && window.mdwDict.isOpen();
  // 從心智圖開的辭典：焦點不在辭典裡時 Esc 先關辭典（比 app.js 的 Esc 早一步，免得一次關掉兩層）
  window.addEventListener('keydown', e => {
    if (!M.on || e.key !== 'Escape' || e.isComposing || !dictOver()) return;
    if (e.target && e.target.closest && e.target.closest('#dictSidebar')) return;
    e.preventDefault(); e.stopPropagation();
    window.mdwDict.close(); focusSel();
  }, true);
  document.addEventListener('keydown', e => {
    if (!M.on || e.key !== 'Escape' || e.defaultPrevented || e.isComposing) return;
    if (e.target && e.target.closest && e.target.closest('#dictSidebar')) return;   // 辭典自己處理
    if (M.el && M.el.contains(e.target)) return;   // 心智圖裡的由上面那一個處理
    e.preventDefault();
    escape();
  });

  // 劃線筆記改了：心智圖開著就重畫記號
  document.addEventListener('mdw:notes-changed', () => { if (M.on && M.N) render(true); });
  // ── 與朗讀同步 ──
  document.addEventListener('mdw:tts-state', e => {
    M.tts = Object.assign({ active: false, playing: false, ended: false, file: '', line: 0 }, e.detail || {});
    if (M.payload) syncSpeak();
  });
  // 大綱：app.js 的捲動定位換到另一個標題時通知（detail.line 是該標題的行號），「目前位置」用
  document.addEventListener('mdw:outline-here', e => {
    const d = e.detail || {};
    O.hereFile = d.file || ''; O.hereLine = Number(d.line) || 0;
  });
  // 分享連結打開：網址的 mm 用過就拿掉，重新整理不會一直跳出來
  function openFromUrl(src) {
    if (wantOnLoad !== src || api._openedFromUrl) return;
    api._openedFromUrl = true;
    try {
      const u = new URL(location.href);
      if (u.searchParams.has('mm')) { u.searchParams.delete('mm'); history.replaceState(history.state, '', u.pathname + u.search + u.hash); }
    } catch (_) { /* 不影響打開 */ }
    setTimeout(() => open(src === 'outline' ? { src, line: lineOnLoad } : { src }), 400);
  }
  document.addEventListener('mdw:kepan-ready', () => { openFromUrl('kepan'); checkStale(); });
  document.addEventListener('mdw:outline-ready', () => { openFromUrl('outline'); checkStale(); });
  // 這支延後載入（lazy-scripts.js）：載入前科判、大綱可能已經好了
  if (KS().N) openFromUrl('kepan');
  if (outlineState()) openFromUrl('outline');
  document.dispatchEvent(new CustomEvent('mdw:mindmap-loaded'));
  /**
   * 心智圖開著時換到另一篇（上一頁、分享連結、搜尋結果…）：這一篇的資料若不是圖上那一份
   * （例如從科判講記換到只有大綱的文章），圖已經過時，關掉，讀者再按就會打開這一篇的（2026-12-02 回報）。
   * 同一部科判跨卷（前後科換檔）資料不變，照常留著。科判是非同步載入，稍等一下再判斷。
   */
  let staleT = 0;
  function checkStale() {
    if (!M.on) return;
    clearTimeout(staleT);
    staleT = setTimeout(() => {
      if (!M.on) return;
      const cur = pickSource('');
      const same = cur === M.src && (cur === 'outline' ? outlineState() : KS()).payload === M.payload;
      if (!same) close();
    }, 700);
  }
  // 入口：側欄科判搜尋框旁的鈕、地標列的鈕、大綱分頁的「心智圖」鈕（data-mm-open，可帶 data-mm-src），鍵盤 M
  document.addEventListener('click', e => {
    const b = e.target.closest('[data-mm-open]');
    if (!b) return;
    e.preventDefault();
    open({ src: b.dataset.mmSrc || '' });
  });
  window.addEventListener('pagehide', () => { if (M.on) rememberBook(); });
  document.addEventListener('keydown', e => {
    if (e.key !== 'm' && e.key !== 'M') return;
    if (e.metaKey || e.ctrlKey || e.altKey || e.isComposing || M.on || e.defaultPrevented) return;
    if (window.MdwGlobalKeys && !window.MdwGlobalKeys.singleKeysEnabled()) return; // 偏好設定關了單鍵快捷鍵
    const t = e.target;
    if (t && (t.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(t.tagName))) return;
    if ((window.MdwGlobalKeys && window.MdwGlobalKeys.anyDialogOpen())) return;   // 有對話框開著時不在後面開心智圖
    if (!pickSource('')) return;
    e.preventDefault();
    open();
  });

  return Object.assign(api, { open, close, _state: M, _zoomAt: (s, cx, cy) => zoomAt(s, cx, cy) });
});
