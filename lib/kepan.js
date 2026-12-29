/**
 * @file lib/kepan.js — 從講記標題抽取科判樹（v4.20.0）
 *
 * 長老講記把科判寫在標題裡，一行可能含多層：
 *   `## 甲一、本地分（分二科）  乙一、略辨地名（分二科）  丙一、徵`
 * Markdown 的 # 數最多六級，科判卻可深達四十層，所以層級一律依「甲乙…→子丑…→天地玄黃…」
 * 的字序判斷，不看 # 數。同一科常跨卷延續（下一卷開頭重述上一卷最後的科），
 * 因此整個資料夾的講記要依序串起來，建成一棵樹。
 *
 * 字序會重複用字（「辰」既是地支也在「日月盈昃辰宿列張」裡），原文也有誤植（「巳」寫成「己」、
 * 「已」）。pickDepth() 依編號是否能接續上一科來決定層級，接不上時改依編號就近接續，
 * 並把可疑處記在 problems 裡，供校對。
 *
 * 產出的樹只含科名與位置，不含內文；閱讀框照常載入原檔，側欄依行號定位。
 *
 * 多講輪（v4.25.0）：同一部經論講過多次時，各輪的科判各自成樹，不串在一起。
 *   - 講記 frontmatter `round: "1996 法雲寺"`：同一輪寫同一個值，依此分組，每輪一棵樹。
 *   - 總目錄 frontmatter `kepan:`：true 一定當科判系列；false 不顯示科判；
 *     per-file 是多場講學的合輯，每篇各自一棵樹；沒寫就依科數自動判定（≥ MIN_NODES）。
 *   - 單篇 frontmatter `kepan: false`：這篇不算（例：講義原文）。
 *   - 單篇 frontmatter `kepan: true`（v4.27.14）：這一篇一定要有科判，不受
 *     MIN_NODES／MIN_NODES_FORCED 的科數門檻限制（獨立講記、科數不多的短篇）。
 *     只認單篇自己的值，不影響同資料夾其他檔案；總目錄 `kepan: false` 仍優先關閉整個資料夾。
 *   - 兩輪的科判相同處（從根到該科的科判字與科名都一樣）互相連結，閱讀時可跳到另一輪的同一科。
 *   - 章節式標題（第一章／第一節／第一項／甲、／一、）另行解析，例：攝論 1996 年講記。
 */

const fs = require('fs');
const path = require('path');
const { stripFrontmatter } = require('./markdown.js');
const numbered = require('./numbered-passages.js');
const { create: createPassages, NOTE_RE } = require('./kepan-passages.js');
const blockIds = require('../block-ids.js');

/** 科判層級字序：十干、十二支、千字文。索引即層級（0 起算）。 */
const LEVELS = Object.freeze([
  ...'甲乙丙丁戊己庚辛壬癸', ...'子丑寅卯辰巳午未申酉戌亥',
  ...'天地玄黃宇宙洪荒', ...'日月盈昃辰宿列張', ...'寒來暑往秋收冬藏',
]);
/** 常見誤植字 → 正字 */
const ALIAS = Object.freeze({ '已': '巳' });
/** 至少要有這麼多科，才把一個資料夾當成科判系列，避免一般文章的「甲、乙」被誤判。 */
const MIN_NODES = 30;
/** 總目錄寫明 kepan: true／per-file 時，每棵樹只要有這麼多科就顯示。 */
const MIN_NODES_FORCED = 5;
/** 單篇自己寫了 kepan: true 的科判樹：門檻降到 1 科（有標題就成立，不受科數限制）。 */
const MIN_NODES_SINGLE = 1;

const NUM = '[一二三四五六七八九十]+';
const LV = '[' + [...new Set([...LEVELS, ...Object.keys(ALIAS)])].join('') + ']';
const SEG = new RegExp(`^(${LV})(${NUM})、?(.+?)(?:（分(${NUM})科）)?$`);
const SPLIT = new RegExp(`[\\s\\u3000]+(?=${LV}${NUM}、?)|(?<=科）)(?=${LV}${NUM}、)`);
/** 一行多個同層終端科共用一段文：「辛一重舉標簡；辛二、顯成大性」（分號後接下一個干支＋序號）。 */
const SPLIT_SEMI = new RegExp(`${SPLIT.source}|(?<=[；;])(?=${LV}${NUM}、?)`);
const HEADING = /^#{1,6}\s+(.*)$/;
/** 純文字科判行：行首（不縮排、不是清單／引用）就是「干支＋數字」。 */
const PLAIN_START = new RegExp(`^(?:${LV})(?:${NUM})`);

/**
 * 像不像科名（而不是誤用標題格式的講解文字）。
 *   - 短科名（≤30 字）：不含引號、句號、分號、問號。
 *   - 帶引號的短科名（≤16 字，如「別明念佛「三昧」義」）：不含句號、分號、問號、逗號。
 *   - 長科名（≤90 字）：後面常接長長的括號補充（「…（淨名方便託疾興教…）」「…（從〈問疾品〉至〈香積佛品〉共六品）」），
 *     只要整串沒有逗號、句號、分號、問號與引號就算（講解文字幾乎一定有逗號或句號）。
 * 以前一律卡 30 字，長科名整個被丟掉，子科就接錯上層（v4.27.17 起）。
 */
function looksLikeTitle(t) {
  if (/^[^「」『』。；？]{1,30}$/.test(t)) return true;
  if (/^[^。；？，,]{1,16}$/.test(t)) return true;
  return /^[^「」『』。；？，,]{1,90}$/.test(t);
}

const CN = { '〇': 0, '零': 0, '一': 1, '二': 2, '三': 3, '四': 4, '五': 5, '六': 6, '七': 7, '八': 8, '九': 9 };

/**
 * 中文數字轉數字：「十一」=11、「一〇三」=103、「二百一十」=210。
 * @param {string} s
 * @returns {number}
 */
function cnNum(s) {
  if (/^\d+$/.test(s)) return Number(s);
  if (!/[十百]/.test(s)) return Number([...s].map(c => CN[c] ?? '').join('')) || 0;
  let total = 0, cur = 0;
  for (const c of s) {
    if (c === '百') { total += (cur || 1) * 100; cur = 0; }
    else if (c === '十') { total += (cur || 1) * 10; cur = 0; }
    else cur = CN[c] ?? 0;
  }
  return total + cur;
}

const depthsOf = ch => LEVELS.flatMap((c, i) => (c === (ALIAS[ch] || ch) ? [i] : []));

/** 科名後面直接黏著下一層（沒有空白）：「甲一　序分乙一　通序丙一　敘事由」。下一層的干支＋數字後面一定接空白或頓號。 */
const GLUE = new RegExp(`(?<=[^\\s])(?=${LV}${NUM}[\\s、])`);

/**
 * 把黏在一起的多層科判拆開（CBETA 版演培法師、太虛大師全書常見）。
 * 只有拆出的每一段都像科判、且層級一段比一段深（甲→乙→丙…）時才拆，否則原樣保留，
 * 避免把科名裡剛好出現的「子二 」之類誤切。
 * @param {string} piece
 * @returns {string[]}
 */
function splitGlued(piece) {
  const parts = piece.split(GLUE);
  if (parts.length < 2) return [piece];
  let prev = -1;
  const open = t => (t.match(/[（(]/g) || []).length - (t.match(/[）)]/g) || []).length;
  for (const p of parts) {
    if (open(p) !== 0) return [piece];   // 切點落在括號裡（「略辯相（寅三、隨別廣）」是夾註，不拆）
    const m = p.trim().match(SEG);
    if (!m) return [piece];
    const d = depthsOf(m[1]).find(x => x > prev);
    if (d === undefined) return [piece];
    prev = d;
  }
  return parts;
}

/**
 * 把一行標題拆成科判段落。不是科判標題時回傳空陣列。
 * opts.plain（動態科判）：沒有 # 的純文字行也掃——整行必須以「干支＋數字」起頭（甲一、丙二、子三…），
 * 後接科名與選填的「（分N科）」，即 [天干地支][數字][分N]；講解文字一般不會長成這樣。
 * @param {string} line - 原始一行（含 #；opts.plain 時可不含）
 * @param {{ plain?: boolean }} [opts]
 * @returns {{ ch: string, num: number, numText: string, title: string, split: number }[]}
 */
function parseHeadingSegments(line, opts = {}) {
  const norm = String(line).replace(/ /g, ' ');
  const h = norm.match(HEADING) || (opts.plain && PLAIN_START.test(norm) ? [norm, norm] : null);
  if (!h) return [];
  const out = [];
  const plainLine = !HEADING.test(norm);   // 純文字行：科名不能含逗號句號（那是講解文字）
  const text = h[1].trim();
  // 先試著連分號也拆；任何一段不像科判（誤把講解文字當標題）就退回只依空白拆，避免誤切
  let pieces = text.split(SPLIT_SEMI);
  if (pieces.length > 1 && pieces.some(p => !SEG.test(p.trim().replace(/[；;]+$/, '')))) pieces = text.split(SPLIT);
  pieces = pieces.flatMap(splitGlued);
  for (const raw of pieces) {
    const m = raw.trim().replace(/[；;]+$/, '').match(SEG);
    if (!m) continue;
    if (plainLine && /[，。,]/.test(m[3])) continue;
    const title = m[3].replace(/^\s+/, '').replace(/[。．.，、：；\s]+$/, '');
    // 講解文字誤用標題格式（如「巳一、『標』。巳二、…」）：含引號或句號的長句不是科名
    if (!looksLikeTitle(title)) continue;
    out.push({ ch: ALIAS[m[1]] || m[1], num: cnNum(m[2]), numText: m[2], title, split: m[4] ? cnNum(m[4]) : 0 });
  }
  return out;
}

/** 章節式標題的層級：章 → 節 → 項 → 甲、乙、 → 一、二、 */
const CH_RANK = { '章': 0, '節': 1, '項': 2 };
const STEMS = '甲乙丙丁戊己庚辛壬癸';

/**
 * 章節式標題（「第一章、序說」「第二節、攝大乘」「甲、總標」「一、引經」）。不是時回傳 null。
 * @param {string} line - 原始一行（含 #）
 * @returns {{ rank: number, m: string, n: number, t: string }|null}
 */
function parseChapterHeading(line) {
  const h = String(line).replace(/ /g, ' ').match(HEADING);
  if (!h) return null;
  const text = h[1].trim();
  let m = text.match(/^第([〇零一二三四五六七八九十百]+)(章|節|項)[、．.\s\u3000]*(.*)$/);
  let out = null;
  if (m) out = { rank: CH_RANK[m[2]], m: `第${m[1]}${m[2]}`, n: cnNum(m[1]), t: m[3] };
  else if ((m = text.match(new RegExp(`^([${STEMS}])、(.+)$`)))) out = { rank: 3, m: m[1], n: STEMS.indexOf(m[1]) + 1, t: m[2] };
  else if ((m = text.match(/^([一二三四五六七八九十]+)、(.+)$/))) out = { rank: 4, m: m[1], n: cnNum(m[1]), t: m[2] };
  if (!out) return null;
  out.t = out.t.replace(/[。．.，、：；\s]+$/, '');
  if (out.rank > 2 && !looksLikeTitle(out.t)) return null;
  if (out.t.length > 40) return null;
  return out;
}

/** 這組講記用章節式標題（第X章／節／項）而不是甲乙科判字。 */
function usesChapters(docs) {
  let ch = 0, kp = 0;
  for (const d of docs) {
    for (const line of String(d.text || '').split('\n')) {
      if (!line.startsWith('#')) continue;
      const c = parseChapterHeading(line);
      if (c && c.rank <= 2) ch++;
      else if (parseHeadingSegments(line).length) kp++;
    }
  }
  return ch >= 5 && ch > kp;
}

/** 把檔名自然排序：T2 在 T10 之前，T74A 在 T74B 之前。 */
function naturalCompare(a, b) {
  return a.localeCompare(b, 'zh-Hant', { numeric: true });
}

/**
 * 決定講記的閱讀順序：資料夾裡有「總目錄」就依其中 [[連結]] 的先後，否則依檔名自然排序。
 * @param {string[]} names - 不含副檔名的檔名
 * @param {string|null} tocText - 總目錄內文
 * @returns {string[]}
 */
function orderFiles(names, tocText) {
  const set = new Set(names);
  const ordered = [];
  if (tocText) {
    for (const m of tocText.matchAll(/\[\[([^\]|#]+)/g)) {
      const n = m[1].trim().replace(/\\+$/, '').replace(/\.md$/i, '');   // 表格內 [[檔名\|別名]] 的跳脫反斜線
      if (set.has(n) && !ordered.includes(n)) ordered.push(n);
    }
  }
  const rest = names.filter(n => !ordered.includes(n)).sort(naturalCompare);
  return ordered.concat(rest);
}

/**
 * 由依序排好的講記建出科判樹。
 *
 * @param {{ name: string, text: string }[]} docs - 依閱讀順序排列的講記（name 不含副檔名）
 * @param {{ title?: string }} [opts]
 * @returns {{
 *   title: string,
 *   files: string[],
 *   nodes: { id: number, p: number, d: number, m: string, n: number, t: string, k: number[],
 *            s?: number, pg?: number, f?: number, l?: number }[],
 *   heads: Object<number, number[][]>,
 *   problems: string[]
 * }}
 *   nodes[0] 是虛擬根；f/l 是該科第一次出現的檔案索引與原檔行號；
 *   heads[檔案索引] = [[行號, 該行最深的科], …]，供閱讀時把捲動位置對回科目。
 */
function buildKepanTree(docs, opts = {}) {
  if (opts.chapters ?? usesChapters(docs)) return buildChapterTree(docs, opts);
  const nodes = [{ id: 0, p: -1, d: -1, m: '', n: 0, t: opts.title || '', k: [] }];
  const heads = {};
  const problems = [];
  let stack = [];
  let page = 0;

  function pickDepth(ch, num, where) {
    const cands = depthsOf(ch);
    if (!cands.length) return -1;
    if (!stack.length && cands[0] > 0) {
      // 單篇講記常從中間某層講起（如從「丙一」開始）：上面幾層以虛擬根（0）補齊，不算誤植
      stack = new Array(cands[0]).fill(0);
      return cands[0];
    }
    const ok = cands.filter(d => {
      if (d > stack.length) return false;
      if (num === 1) return d === 0 || stack[d - 1] !== undefined;
      const prev = stack[d];
      return prev !== undefined && (prev === 0 || nodes[prev].n === num - 1 || nodes[prev].n === num);
    });
    if (ok.length) return Math.max(...ok);
    // 層級字接不上，多半是誤植（巳寫成己）：改依編號接在最近的同號前一科之後
    for (let d = stack.length - 1; d >= Math.max(0, stack.length - 4); d--) {
      if (num > 1 && stack[d] && nodes[stack[d]].n === num - 1) {
        problems.push(`${where}：「${ch}${num}」層級字與上下文不合，依編號接在「${nodes[stack[d]].m}」之後`);
        return d;
      }
    }
    if (num === 1) {
      problems.push(`${where}：「${ch}${num}」層級字與上下文不合，暫作上一科的子科`);
      return stack.length;
    }
    problems.push(`${where}：「${ch}${num}」找不到可接續的上層，暫依最近層級放置`);
    const fallback = cands.filter(d => d <= stack.length);
    return fallback.length ? Math.max(...fallback) : stack.length;
  }

  docs.forEach((doc, fi) => {
    const text = String(doc.text || '');
    const src = text.match(/^source:\s*"(.*)"/m);
    const sp = src && src[1].match(/披尋記》\s*(?:Page|P|p\.?)?\s*(\d+)/);
    if (sp) page = Number(sp[1]);
    const { body, lineOffset } = stripFrontmatter(text);
    const lines = body.split('\n');
    let fence = '';
    for (let i = 0; i < lines.length; i++) {
      const line = lines[i];
      const fe = line.match(/^\s{0,3}(`{3,}|~{3,})/);
      if (fe) { fence = !fence ? fe[1][0] : (fe[1][0] === fence ? '' : fence); continue; }
      if (fence) continue;      // 程式碼區塊內不掃
      const pm = line.match(/^《披尋記》\s*([〇零一二三四五六七八九十百\d]+)\s*頁/);
      if (pm) { page = cnNum(pm[1]) || page; continue; }
      const segs = parseHeadingSegments(line, { plain: true });
      if (!segs.length) continue;
      const ln = lineOffset + i + 1;
      let deepest = -1;
      for (const seg of segs) {
        const d = pickDepth(seg.ch, seg.num, `${doc.name}:${ln}`);
        if (d < 0) continue;
        const existing = stack[d];
        if (existing && nodes[existing].n === seg.num && nodes[existing].t === seg.title) {
          stack = stack.slice(0, d + 1);      // 跨卷重述同一科
          deepest = existing;
          continue;
        }
        const parent = d === 0 ? 0 : (stack[d - 1] ?? 0);
        const node = { id: nodes.length, p: parent, d: nodes[parent].d + 1, m: seg.ch + seg.numText, n: seg.num, t: seg.title, k: [], f: fi, l: ln };
        if (seg.split) node.s = seg.split;
        if (page) node.pg = page;
        nodes.push(node);
        nodes[parent].k.push(node.id);
        stack = stack.slice(0, d);
        stack[d] = node.id;
        deepest = node.id;
      }
      if (deepest > 0) (heads[fi] ||= []).push([ln, deepest]);
    }
  });

  for (const n of nodes) {
    if (n.s && n.s !== n.k.length) {
      problems.push(`${n.f !== undefined ? docs[n.f].name : ''}：${n.m}、${n.t} 標「分${n.s}科」，實際有 ${n.k.length} 個子科`);
    }
  }
  return { title: opts.title || '', files: docs.map(d => d.name), nodes, heads, problems };
}

/**
 * 章節式標題建樹：依「章 → 節 → 項 → 甲、 → 一、」的位階，較低位階接在最近的較高位階之下。
 * 回傳格式同 buildKepanTree。
 */
function buildChapterTree(docs, opts = {}) {
  const nodes = [{ id: 0, p: -1, d: -1, m: '', n: 0, t: opts.title || '', k: [] }];
  const heads = {};
  let stack = [];   // [{ rank, id }]
  docs.forEach((doc, fi) => {
    const { body, lineOffset } = stripFrontmatter(String(doc.text || ''));
    const lines = body.split('\n');
    for (let i = 0; i < lines.length; i++) {
      const c = parseChapterHeading(lines[i]);
      if (!c) continue;
      const ln = lineOffset + i + 1;
      const same = stack.findIndex(e => e.rank === c.rank && nodes[e.id].m === c.m && nodes[e.id].t === c.t);
      if (same >= 0) {          // 跨卷重述同一章節
        stack = stack.slice(0, same + 1);
        (heads[fi] ||= []).push([ln, stack[same].id]);
        continue;
      }
      while (stack.length && stack[stack.length - 1].rank >= c.rank) stack.pop();
      const parent = stack.length ? stack[stack.length - 1].id : 0;
      const node = { id: nodes.length, p: parent, d: nodes[parent].d + 1, m: c.m, n: c.n, t: c.t, k: [], f: fi, l: ln };
      nodes.push(node);
      nodes[parent].k.push(node.id);
      stack.push({ rank: c.rank, id: node.id });
      (heads[fi] ||= []).push([ln, node.id]);
    }
  });
  return { title: opts.title || '', files: docs.map(d => d.name), nodes, heads, problems: [], chapters: true };
}

/**
 * 側欄下拉選單的範圍層級：最淺而至少有 4 科的一層，最深到丙層（2）。
 * 瑜伽師地論本地分是丙層（十七地）；攝論 1996 是章。
 */
function pickScopeDepth(nodes) {
  const count = [0, 0, 0];
  for (const n of nodes) if (n.d >= 0 && n.d < 3) count[n.d]++;
  for (let d = 0; d < 2; d++) if (count[d] >= 4) return d;
  return 2;
}

/**
 * 給前端的精簡格式：每科一個陣列 [父, 層級字號, 科名, 披尋記頁, 檔案索引, 行號]，
 * 子科與層級由前端依父科重建，傳輸量約為完整物件的一半。
 * @param {ReturnType<typeof buildKepanTree>} tree
 */
function toClientPayload(tree, dirRel) {
  return {
    dir: dirRel,
    title: tree.title,
    files: tree.files,
    heads: tree.heads,
    nodes: tree.nodes.slice(1).map(n => [n.p, n.m, n.t, n.pg || 0, n.f ?? -1, n.l || 0]),
    problems: tree.problems.length,
    scopeDepth: pickScopeDepth(tree.nodes),
    ...(tree.chapters ? { chapters: true } : {}),
  };
}

/** frontmatter 的 kepan 值：true／false／'per-file'；沒寫或看不懂為 undefined。 */
function kepanFlag(v) {
  const s = String(v ?? '').trim().toLowerCase();
  if (s === 'true' || s === 'yes') return true;
  if (s === 'false' || s === 'no') return false;
  if (s === 'per-file' || s === 'perfile' || s === 'file') return 'per-file';
  return undefined;
}

/**
 * 把講記分成各自成樹的組。
 *   per-file：每篇一組（合輯）。
 *   有任何一篇寫了 round：同 round 同一組（依第一次出現的順序），沒寫 round 的各自一組。
 *   都沒寫：整個資料夾一組（舊行為）。
 * @param {string[]} order - 依閱讀順序的檔名
 * @param {Map<string, object>} fm - 檔名 → frontmatter
 * @param {*} mode - kepanFlag(總目錄 kepan)
 * @returns {{ label: string, names: string[], perFile: boolean }[]}
 */
function groupFiles(order, fm, mode) {
  const titleOf = n => (fm.get(n) || {}).title || n;
  if (mode === 'per-file') return order.map(n => ({ label: titleOf(n), names: [n], perFile: true }));
  const roundOf = n => String((fm.get(n) || {}).round || '').trim();
  if (!order.some(roundOf)) return [{ label: '', names: order.slice(), perFile: false }];
  const groups = [], byLabel = new Map();
  for (const n of order) {
    const r = roundOf(n);
    if (!r) { groups.push({ label: titleOf(n), names: [n], perFile: true }); continue; }
    if (!byLabel.has(r)) { const g = { label: r, names: [], perFile: false }; byLabel.set(r, g); groups.push(g); }
    byLabel.get(r).names.push(n);
  }
  return groups;
}

/**
 * CBETA 檔頭「//【經文資訊】演培法師全集 第 1 冊 No. 1 金剛般若波羅密經講記」：全集名＋No. 是哪一部書。
 * 沒有這行時回傳空字串。
 */
function cbetaWorkId(text) {
  const m = String(text || '').slice(0, 3000).match(/【經文資訊】\s*(.*?)\s*第\s*\d+\s*冊\s*No\.\s*([0-9A-Za-z]+)/);
  return m ? m[1].replace(/\s+/g, '') + '#' + m[2] : '';
}

/** 一篇講記裡所有「甲」層（最上層）的科判段落，依出現順序。 */
function topSegments(text) {
  const { body } = stripFrontmatter(String(text || ''));
  const out = [];
  let fence = '';
  for (const line of body.split('\n')) {
    const fe = line.match(/^\s{0,3}(`{3,}|~{3,})/);
    if (fe) { fence = !fence ? fe[1][0] : (fe[1][0] === fence ? '' : fence); continue; }
    if (fence) continue;
    const segs = parseHeadingSegments(line, { plain: true });
    if (!segs.length) continue;
    for (const g of segs) if (g.ch === LEVELS[0]) out.push(g);
  }
  return out;
}

/**
 * 沒有總目錄、也沒有 round 的資料夾，常是一位法師的全集（演培法師、印順法師、太虛法師…）：
 * 每篇是另一部書，各有自己的「甲一」。以前整個資料夾串成一棵樹，第二部書的甲一被接成第一部書的子科，
 * 整棵樹亂掉。這裡把依序的講記切成「作品」，遇到下列情況就另起一部：
 *   1. CBETA 檔頭的全集＋No. 與上一篇不同（不同的書；一篇有檔頭、一篇沒有也算不同）。
 *   2. 這篇第一個最上層科「甲N」，目前這部作品已經有甲N（科名不同）或更後面的甲：科判重新開始。
 *      跨卷重述同一科（甲N、科名相同）或接續下一個甲（甲N+1）仍算同一部。
 * @param {string[]} names - 依閱讀順序的檔名
 * @param {Map<string, string>} texts
 * @returns {string[][]}
 */
function splitWorks(names, texts) {
  const works = [];
  let cur = null, curId = '', tops = new Map();   // tops：甲的編號 → 科名
  for (const n of names) {
    const text = texts.get(n);
    const id = cbetaWorkId(text);
    const ts = topSegments(text);
    let fresh = !cur || id !== curId;
    const top = ts[0];   // 這篇第一個最上層（甲）科
    if (cur && !fresh && top && tops.size) {
      const maxTop = Math.max(...tops.keys());
      const same = tops.get(top.num);
      if ((same !== undefined && same !== top.title) || maxTop > top.num) fresh = true;
    }
    if (fresh) { cur = []; works.push(cur); tops = new Map(); curId = id; }
    cur.push(n);
    for (const g of ts) if (!tops.has(g.num)) tops.set(g.num, g.title);
  }
  return works;
}

/**
 * 對照用的科名：去掉括號內的補充、「分N科」與句尾的科數（「序分(分二科)」「序分二」都是「序分」），
 * 再去空白標點。各輪記錄的寫法不一，科判字也常有誤植，所以只比科名。
 */
const keyText = s => String(s || '')
  .replace(/[（(][^（）()]*[）)]/g, '')
  .replace(/分[一二三四五六七八九十]+科/g, '')
  .replace(/[\s\u3000]*[一二三四五六七八九十]+$/, '')
  .replace(/[\s\u3000、，。；：（）()．.]+/g, '');

/** 每科的對照鍵：從根到該科的科名。兩輪的鍵相同，就是同一科。 */
function nodeKeys(nodes) {
  const keys = [''];
  for (let i = 1; i < nodes.length; i++) {
    const n = nodes[i];
    keys[i] = keys[n.p] + '/' + keyText(n.t);
  }
  return keys;
}

/**
 * 各輪之間的對照（另講）：alt[本輪科 id] = [[輪次, 檔名, 行號, 該輪科 id], …]。
 * @param {{ tree: object }[]} rounds
 */
function linkRounds(rounds) {
  // 主鍵：從根到該科的完整路徑。各輪開頭常不同（序分的分法、從哪一層講起），
  // 所以另用「上一科＋本科」的短鍵：在兩輪裡都只出現一次時，也算同一科。
  const keyMaps = rounds.map(r => {
    const nodes = r.tree.nodes, keys = nodeKeys(nodes), first = new Map();
    keys.forEach((k, id) => { if (id && !first.has(k)) first.set(k, id); });
    const short = [''], count = new Map(), byShort = new Map();
    for (let id = 1; id < nodes.length; id++) {
      const n = nodes[id], par = nodes[n.p];
      short[id] = keyText(par.t) + '/' + keyText(n.t);
      count.set(short[id], (count.get(short[id]) || 0) + 1);
      byShort.set(short[id], id);
    }
    return { keys, first, short, count, byShort };
  });
  const findIn = (oi, ri, id) => {
    const a = keyMaps[ri], b = keyMaps[oi];
    const hit = b.first.get(a.keys[id]);
    if (hit) return hit;
    const k = a.short[id];
    return a.count.get(k) === 1 && b.count.get(k) === 1 ? b.byShort.get(k) : 0;
  };
  return rounds.map((r, ri) => {
    const alt = {};
    const { keys } = keyMaps[ri];
    for (let id = 1; id < keys.length; id++) {
      const hits = [];
      rounds.forEach((o, oi) => {
        if (oi === ri) return;
        const tid = findIn(oi, ri, id);
        if (!tid) return;
        const tn = o.tree.nodes[tid];
        hits.push([oi, o.tree.files[tn.f], tn.l, tid]);
      });
      if (hits.length) alt[id] = hits;
    }
    return alt;
  });
}

/**
 * 從篇名取出「講的是哪一段」：去掉書名前綴（第一個「．・空白」之前）、句尾括號（地點、年份、上下）
 * 與錄音帶編號。「摩訶般若波羅蜜經．舍利品第三十七（上）」→「舍利品第三十七」。
 */
function topicOfTitle(title) {
  let t = String(title || '').trim();
  const m = t.match(/^(?:[^．・·　 （(]|[（(][^（）()]*[）)])+?[．・·　 ]+(.+)$/);
  if (m && m[1].trim()) t = m[1].trim();
  t = t.replace(/^Tape\s*\d+[A-Za-z]?\s*[｜|]\s*/i, '');
  for (let prev = ''; prev !== t;) { prev = t; t = t.replace(/\s*[（(][^（）()]*[）)]\s*$/, ''); }
  return t.trim() || String(title || '').trim();
}

/** 篇名的書名部分：第一個「．・空白」之前，去括號與書名號。「攝大乘論（2002）．Tape01｜…」→「攝大乘論」。 */
function bookOfTitle(title) {
  const t = String(title || '').trim();
  const m = t.match(/^((?:[^．・·　 （(]|[（(][^（）()]*[）)])+?)[．・·　 ]+.+$/);
  const b = (m ? m[1] : t).replace(/[（(][^（）()]*[）)]/g, '').replace(/[《》〈〉]/g, '').trim();
  return b || t;
}

/**
 * 一次講了什麼：一到三篇列出篇名（同篇的「．問答」等附篇不另列）；
 * 四篇以上是整部或大段連講，用書名（v4.27.4 起，原本寫「首篇～末篇」反而難懂）。
 */
function roundTopic(names, fm) {
  const ts = [];
  for (const n of names) {
    const t = topicOfTitle((fm.get(n) || {}).title || n);
    if (t && !ts.some(x => t === x || t.startsWith(x))) ts.push(t);
  }
  if (ts.length <= 3) return ts.join('、');
  return bookOfTitle((fm.get(names[0]) || {}).title || names[0]);
}

/**
 * 講次分組（v4.27.0）：每次講什麼、哪幾次其實是同一段內容（v4.27.1 起不再自動摘要各次內容）。
 *   - topic：篇名的範圍；frontmatter round_note 可手寫一行說明。
 *   - 分組：兩輪對得上的科占小的一輪一半以上（且大小相差不到四倍），或篇名範圍相同（如金剛經各次篇名都是「金剛般若波羅蜜經講記」，科判分法不同仍是同一部經；v4.27.3），
 *     算「同一內容的另講」。
 * @param {{ group: object, tree: object }[]} rounds
 * @param {object[]} alts - linkRounds() 的結果
 * @param {Map<string, object>} fm
 * @returns {{ info: object[], groups: { topic: string, rounds: number[] }[] }}
 */
function describeRounds(rounds, alts, fm) {
  const R = rounds.length;
  const size = rounds.map(r => r.tree.nodes.length - 1);
  // ov[a][b]：a 輪有幾科在 b 輪找得到
  const ov = rounds.map(() => new Array(R).fill(0));
  alts.forEach((alt, a) => {
    for (const hits of Object.values(alt)) for (const h of hits) ov[a][h[0]]++;
  });
  const topics = rounds.map(r => roundTopic(r.group.names, fm));
  const parent = rounds.map((_, i) => i);
  const find = i => (parent[i] === i ? i : (parent[i] = find(parent[i])));
  const join = (a, b) => { const x = find(a), y = find(b); if (x !== y) parent[Math.max(x, y)] = Math.min(x, y); };
  for (let a = 0; a < R; a++) {
    for (let b = a + 1; b < R; b++) {
      const lo = Math.min(size[a], size[b]), hi = Math.max(size[a], size[b]);
      const share = Math.max(ov[a][b] / (size[a] || 1), ov[b][a] / (size[b] || 1));
      if ((share >= 0.5 && lo * 4 >= hi) || topics[a] === topics[b]) join(a, b);
    }
  }
  const groups = [], gOf = [];
  for (let i = 0; i < R; i++) {
    const g = find(i);
    if (gOf[g] === undefined) { gOf[g] = groups.length; groups.push({ topic: '', rounds: [] }); }
    gOf[i] = gOf[g];
    groups[gOf[i]].rounds.push(i);
  }
  for (const g of groups) {
    const ts = [];
    for (const i of g.rounds) if (!ts.includes(topics[i])) ts.push(topics[i]);
    g.topic = ts.join('／');
  }
  const info = rounds.map((r, i) => {
    const out = { topic: topics[i], g: gOf[i], k: r.group.names.length };
    const note = r.group.names.map(n => (fm.get(n) || {}).round_note).find(v => v && String(v).trim());
    if (note) out.note = String(note).trim();
    return out;
  });
  return { info, groups };
}

/**
 * 資料夾 → { sig, byFile: Map<檔名, payload> }。sig 以檔案數與最新修改時間組成，檔案一改就重建。
 * Map 的順序＝最近使用順序，最多留 KEPAN_CACHE_MAX 個資料夾：以前不設上限，爬蟲走遍全站就把
 * 每個資料夾的科判樹都留在記憶體直到重啟（每個資料夾數十到數百 KB；記憶體審計 #2，2026-12）。
 */
const KEPAN_CACHE_MAX = 200;
const cache = new Map();

/**
 * 建出一個資料夾所有的科判樹（每輪一棵、合輯每篇一棵），回傳 檔名 → 該檔所屬的那棵樹。
 * @param {string} dirRel
 * @param {Map<string, string>} texts - 檔名 → 內文
 * @returns {Map<string, object>}
 */
function buildFolder(dirRel, texts) {
  const byFile = new Map();
  const names = [...texts.keys()];
  const fm = new Map(names.map(n => [n, stripFrontmatter(texts.get(n)).frontmatter || {}]));
  const tocName = names.find(n => n.includes('總目錄')) || names.find(n => n.includes('目錄'));
  const mode = tocName ? kepanFlag(fm.get(tocName).kepan) : undefined;
  if (mode === false) return byFile;
  const order = orderFiles(names.filter(n => n !== tocName), tocName ? texts.get(tocName) : null)
    .filter(n => kepanFlag(fm.get(n).kepan) !== false);
  const folder = path.posix.basename(dirRel);
  const min = mode === undefined ? MIN_NODES : MIN_NODES_FORCED;
  const built = [];
  // 沒有總目錄設定的資料夾：沒有 round 的那一組若其實是好幾部書（全集），切開各自成樹
  const groups = [];
  for (const g of groupFiles(order, fm, mode)) {
    if (mode !== undefined || g.perFile || g.label) { groups.push(g); continue; }
    const works = splitWorks(g.names, texts);
    if (works.length < 2) { groups.push(g); continue; }
    for (const w of works) {
      groups.push({ label: (fm.get(w[0]) || {}).title || w[0], names: w, perFile: true, work: true });
    }
  }
  for (const g of groups) {
    const title = g.perFile ? g.label : (g.label ? `${folder}・${g.label}` : folder);
    const tree = buildKepanTree(g.names.map(n => ({ name: n, text: texts.get(n) })), { title });
    // 單篇自己寫了 kepan: true（v4.27.14）：這一棵樹不受科數門檻限制，也不併入別人的科數。
    // 組內任一篇宣告就整棵樹承認：同 round 的講記對讀者而言是同一部講記，科數少不該讓它消失。
    const forced = g.names.some(n => kepanFlag(fm.get(n).kepan) === true);
    // 從全集切出來的單部作品：資料夾已認定是科判書庫，每部只要有 MIN_NODES_FORCED 科就顯示
    const gate = forced ? MIN_NODES_SINGLE : g.work ? MIN_NODES_FORCED : min;
    if (tree.nodes.length - 1 >= gate) built.push({ group: g, tree, forced });
  }
  // 全集切開後，整個資料夾仍要合計有 MIN_NODES 科才算科判書庫（不讓一般文章的幾個「甲一、乙一」各自成樹）
  const workNodes = built.reduce((n, b) => n + (b.group.work ? b.tree.nodes.length - 1 : 0), 0);
  if (workNodes && workNodes < min) {
    for (let i = built.length - 1; i >= 0; i--) if (built[i].group.work && !built[i].forced) built.splice(i, 1);
  }
  // 講輪（同一部經論的幾次宣講）才有切換與對照；合輯的各篇彼此無關
  const rounds = built.filter(b => !b.group.perFile);
  // 組裡第一篇「真的有科判標題」的檔：連結與總目錄要指向它，不是 files[0]（可能是沒有標題的大意／無關書目）
  const firstHeaded = t => t.files[Math.max(0, t.files.findIndex((_, fi) => t.heads[fi] && t.heads[fi].length))];
  // 一組裡只有少數篇有科判標題（如 26 本書只有 1 本有）：其餘篇不是這部書的講記，連「本篇沒有科判」提示也不給
  const unrelated = new Set();
  for (const b of rounds) {
    const headed = b.tree.files.filter((_, fi) => b.tree.heads[fi] && b.tree.heads[fi].length).length;
    if (b.tree.files.length >= 4 && headed / b.tree.files.length < 0.3) {
      b.tree.files.forEach((n, fi) => { if (!(b.tree.heads[fi] && b.tree.heads[fi].length)) unrelated.add(n); });
    }
  }
  const alts = rounds.length > 1 ? linkRounds(rounds) : [];
  const desc = rounds.length > 1 ? describeRounds(rounds, alts, fm) : null;
  const roundList = desc
    ? rounds.map((b, i) => ({ label: b.group.label, file: firstHeaded(b.tree), n: b.tree.nodes.length - 1, ...desc.info[i] }))
    : null;
  for (const b of built) {
    const payload = toClientPayload(b.tree, dirRel);
    payload.key = dirRel + (b.group.perFile ? '#' + b.tree.files[0] : b.group.label ? '#' + b.group.label : '');
    if (!b.group.perFile && b.group.label) payload.round = b.group.label;
    const ri = rounds.indexOf(b);
    if (roundList && ri >= 0) {
      payload.rounds = roundList;
      payload.roundGroups = desc.groups;
      payload.roundIndex = ri;
      payload.alt = alts[ri];
    }
    // 本身 0 個科判標題的篇（講記大意、問答集、無關書目）不拿整棵樹：位置永遠對不上（v4.27.21），
    // 交給下面的「本篇沒有科判」提示。
    b.tree.files.forEach((n, fi) => {
      if (b.group.perFile || (b.tree.heads[fi] && b.tree.heads[fi].length)) byFile.set(n, payload);
    });
  }
  // 總目錄頁也顯示科判（有講輪時顯示第一輪，可從講輪切換）
  const main = rounds[0] || null;
  if (tocName && main && mode !== 'per-file') byFile.set(tocName, byFile.get(firstHeaded(main.tree)));
  // 同一部經裡沒有科判標題的篇（v4.27.8）：不給樹，但列出本經有科判的講次，側欄提示可以去看
  if (rounds.length && mode !== 'per-file') {
    const others = rounds.map(b => ({
      label: b.group.label || b.tree.title, file: firstHeaded(b.tree), n: b.tree.nodes.length - 1,
      ...(desc ? { topic: desc.info[rounds.indexOf(b)].topic } : {}),
    }));
    for (const n of order) {
      if (byFile.has(n) || unrelated.has(n)) continue;
      byFile.set(n, { none: true, dir: dirRel, title: folder, others });
    }
  }
  return byFile;
}

/**
 * 取得某個講記所屬的科判樹；不屬於任何科判樹時回傳 null。
 * 只看同一層的 .md 檔（子資料夾如「卷分QA」不算）。
 *
 * @param {string} mdRoot - 經庫根目錄
 * @param {string} relFile - 講記相對於 mdRoot 的路徑
 * @returns {Promise<object|null>} toClientPayload() 的結果，另加 key、round、rounds、roundIndex、alt
 */
async function getKepanForFile(mdRoot, relFile) {
  const relPosix = relFile.split(path.sep).join('/');
  const dirRel = path.posix.dirname(relPosix);
  const name = path.posix.basename(relPosix).replace(/\.md$/i, '');
  const dirAbs = path.join(mdRoot, dirRel);
  let entries;
  try {
    entries = await fs.promises.readdir(dirAbs, { withFileTypes: true });
  } catch (_) {
    return null;
  }
  const mdFiles = entries.filter(e => e.isFile() && /\.md$/i.test(e.name) && !e.name.startsWith('.'));
  const stats = await Promise.all(mdFiles.map(e => fs.promises.stat(path.join(dirAbs, e.name)).catch(() => null)));
  const sig = mdFiles.length + ':' + Math.max(0, ...stats.map(s => (s ? s.mtimeMs : 0)));
  const hit = cache.get(dirAbs);
  if (hit && hit.sig === sig) {
    cache.delete(dirAbs); cache.set(dirAbs, hit); // 移到最近使用
    return hit.byFile.get(name) || null;
  }

  const names = mdFiles.map(e => e.name.replace(/\.md$/i, ''));
  const texts = new Map();
  await Promise.all(names.map(async n => {
    texts.set(n, await fs.promises.readFile(path.join(dirAbs, n + '.md'), 'utf8').catch(() => ''));
  }));
  const byFile = buildFolder(dirRel, new Map(names.map(n => [n, texts.get(n)])));
  cache.delete(dirAbs);
  cache.set(dirAbs, { sig, byFile });
  while (cache.size > KEPAN_CACHE_MAX) cache.delete(cache.keys().next().value);
  return byFile.get(name) || null;
}

/**
 * 某一科的經文（科判心智圖的末端科用，v5.3.x）：科判標題下的第一段原文。
 * 各部講記寫法不同，依序判斷：
 *   1. 標題下第一個非空行是 `>` 引言（玅境長老講記）→ 取連續的引言行，科判（干支或章節式）再接上到下一個標題前被講解隔開的引言段（laterQuotes）；
 *   2. 是 `**粗體**` 開頭（智禪瑜伽論）→ 取那一段，去掉粗體記號；
 *   3. 其他（披尋記、法華經、太虛法師…）→ 取標題下第一段（到空行為止）。
 *   `>` 前面先有附註或一段說明時，`>` 才是經文：lib/kepan-passages.js opening()（2026-12-29）。
 * 碰到下一個標題（`#` 或不帶 `#` 的干支科判行）就停，標題下直接接標題的科沒有經文（回傳 ''）。
 * 只取文字：去掉 Markdown 連結、註腳、HTML 標籤與強調記號；保留原文換行（偈頌）；最長 SUTRA_MAX 字。
 *
 * @param {string[]} lines - 整篇講記依行切開（含 frontmatter，行號與 /api/kepan 相同）
 * @param {number} lineNo - 科判標題所在行號（從 1 起算）
 * @returns {string}
 */
const SUTRA_MAX = 2000;
const isKepanHead = l => /^\s{0,3}#{1,6}\s/.test(l) || parseHeadingSegments(l, { plain: true }).length > 0;
/**
 * 經文那一段在 lines 裡的範圍（sutraAt 與 explainAt 共用）。
 * @returns {{ start: number, end: number, quote: boolean, run?: number, notes?: number[], lead?: number[] }}
 *   lines[start..end) 是經文第一段；沒有經文時 start === end。
 *   run＝緊接著的 `>` 段（中間沒有講解）到哪裡為止；notes＝經文前面的括號附註，lead＝經文前面的講解（行索引，-1＝空行）
 */
function sutraSpan(lines, lineNo) {
  const op = passages.opening(lines, lineNo);
  if (op) {
    let e = op.start;
    if (e < 0) return { start: lineNo, end: lineNo, quote: false, run: op.notes[op.notes.length - 1] + 1, notes: op.notes, lead: [] };
    for (; e < lines.length && /^\s*>/.test(lines[e]); e++);
    return { start: op.start, end: e, quote: true, run: passages.runEnd(lines, op.start, e), notes: op.notes, lead: op.lead };
  }
  let i = lineNo;                       // lines[lineNo - 1] 是標題本身
  while (i < lines.length && !lines[i].trim()) i++;
  if (i >= lines.length || isKepanHead(lines[i]) || numbered.isHead(lines, i + 1) || /^\s*(```|~~~|---\s*$|\|)/.test(lines[i])) return { start: i, end: i, quote: false };
  const start = i;
  let quote = false;
  if (/^\s*>/.test(lines[i])) {
    quote = true;
    for (; i < lines.length && /^\s*>/.test(lines[i]); i++);
    return { start, end: i, quote, run: isKpHeadLine(lines[lineNo - 1]) ? passages.runEnd(lines, start, i) : i };
  } else if (/^\s*\*\*/.test(lines[i])) {
    // 粗體是原文、緊接的非粗體行是講解：只取連續的粗體行
    for (; i < lines.length && /^\s*\*\*/.test(lines[i]); i++);
  } else {
    for (; i < lines.length && lines[i].trim() && !isKepanHead(lines[i]); i++);
  }
  return { start, end: i, quote };
}
/** 把 Markdown 行整理成純文字：去段落記號、連結、註腳、HTML、強調記號；空行收成一個換行；最長 max 字 */
function plainText(out, max) {
  let t = out.map(blockIds.stripLine).join('\n')
    .replace(/<sup\b[^>]*>[\s\S]*?<\/sup>/gi, '')   // 上標多半是註腳號
    .replace(/<[^>]+>/g, '')
    .replace(/\[\^[^\]]*\]/g, '')
    .replace(/!\[[^\]]*\]\([^)]*\)/g, '')
    .replace(/\[([^\]]*)\]\([^)]*\)/g, '$1')
    .replace(/\*\*|__|(?<![\w*])\*(?!\s)|(?<!\s)\*(?![\w*])/g, '')
    .replace(/[ \t]+\n/g, '\n')
    .replace(/\n{2,}/g, '\n')
    .trim();
  if (t.length > max) t = t.slice(0, max) + '…';
  return t;
}
/**
 * 引言經文被講解隔開時（2026-12-13）：玅境長老講記常把一科的經文分成幾段引言，
 * 中間夾講解（例：解深密經・分別瑜伽品「庚二、別釋」一者……講解……二者……講解……）。
 * 科判標題下第一段是引言時，往後到下一科之前的引言段都算這一科的經文；「## 第 N 講」等非科判標題跨過去，
 * 換講時重念的同一句只留一次。只用在科判（干支或章節式；大綱心智圖的一般標題仍只取第一段）。程式碼框裡的 `>` 不算。
 * @param {number} [to] - 只讀到這一行之前（解釋欄上方的「經文」只要緊接著的幾段）
 * @returns {string[]} 第一段之後各引言行（已去掉 `>`），段與段之間補一個空行
 */
// 科判行：干支科判（甲一、乙二…），或章節式講記的 Markdown 標題（第X章／節／項、甲、一、，parseChapterHeading）。
// 章節式（攝大乘論 1996 等）原本不算，經文被講解隔開時只取到第一段（2026-12-18 修正）。
const isKpHeadLine = l => parseHeadingSegments(String(l || '').replace(/^\s{0,3}#{1,6}\s+/, ''), { plain: true }).length > 0
  || !!parseChapterHeading(String(l || ''));
const passages = createPassages({ isHead: isKepanHead, isKpHead: isKpHeadLine });
function laterQuotes(lines, lineNo, from, to = lines.length) {
  if (!isKpHeadLine(lines[lineNo - 1])) return [];
  const out = [];
  const seen = new Set(lines.slice(sutraSpan(lines, lineNo).start, from).map(l => squash(l.replace(/^\s*>\s?/, '')).replace(/[^\p{L}\p{N}]/gu, '')).filter(Boolean));
  let fence = false, prevQuote = true;
  for (let i = from; i < to; i++) {
    const l = lines[i];
    if (/^\s*(```|~~~)/.test(l)) { fence = !fence; prevQuote = false; continue; }
    if (fence) continue;
    if (isKepanHead(l)) {
      if (isKpHeadLine(l)) break;        // 下一科
      prevQuote = false; continue;       // 「## 第 N 講」等非科判標題：略過，經文常跨講接著念
    }
    const q = /^\s*>/.test(l);
    if (q) {
      const t = l.replace(/^\s*>\s?/, '');
      const key = squash(t).replace(/[^\p{L}\p{N}]/gu, '');
      // 換講時常把上一講最後一段經文再念一次：同一句不重複
      if (key && seen.has(key)) { prevQuote = q; continue; }
      if (key) seen.add(key);
      if (!prevQuote) out.push('');
      out.push(t);
    }
    prevQuote = q;
  }
  return out;
}
function sutraAt(lines, lineNo) {
  // 數字科號、一科分幾節經文（**3-1-2｜段號 12**）：每一節都要（lib/numbered-passages.js）
  const nr = numbered.rowsAt(lines, lineNo);
  if (nr) return plainText(nr.filter(r => r.q).map(r => r.t), SUTRA_MAX);
  const { start, end, quote } = sutraSpan(lines, lineNo);
  const out = lines.slice(start, end).map(l => (quote ? l.replace(/^\s*>\s?/, '') : l));
  if (quote) out.push(...laterQuotes(lines, lineNo, end));
  return plainText(out, SUTRA_MAX);
}

/**
 * 某一科的解釋（心智圖「解釋」開關，2026-12-02）：經文之後、到下一科之前的講解。
 * - endLine 是閱讀順序下一科（同一篇）的標題行號，沒有就到檔尾；中間的「第 N 講」等非科判標題略過、繼續讀。
 * - 第一段是經文時跳過它（大綱心智圖的「內文」就是第一段，所以「解釋」接在它後面）。
 * - 表格、程式碼框、分隔線、註腳定義略過；最長 EXPLAIN_MAX（600）字，超過結尾加「…」：心智圖只是預覽，看全文請「閱讀此科」。
 *
 * @param {string[]} lines
 * @param {number} lineNo - 科判（或標題）所在行號（從 1 起算）
 * @param {number} [endLine] - 下一科的行號（不含）；省略或不合理時到檔尾
 * @returns {string}
 */
const EXPLAIN_MAX = 600;
function explainAt(lines, lineNo, endLine) {
  return plainText(explainRows(lines, lineNo, endLine, EXPLAIN_MAX).map(r => r.t), EXPLAIN_MAX);
}
/**
 * explainAt 讀進來的那些行（行號＋去掉 `>` 的文字）；累積超過 cap 字就停（cap＝Infinity 讀到下一科）。
 * @returns {{ i: number, t: string }[]} i 是 lines 的索引（行號減 1）
 */
function explainRows(lines, lineNo, endLine, cap, opts) {
  const keepQuotes = !!(opts && opts.quotes);
  const stop = Number.isInteger(endLine) && endLine > lineNo ? Math.min(endLine - 1, lines.length) : lines.length;
  const nr = numbered.rowsAt(lines, lineNo);
  if (nr) {
    // 第一節經文（和緊接著、中間沒有解釋的幾節）放在解釋欄最上面，其餘照原文順序夾在解釋中間（與 laterQuotes 相同）
    const { from, to: firstEnd, notes } = numberedFirst(nr);
    const out = [];
    let len = 0;
    for (let k = 0; k < nr.length && len <= cap; k++) {
      const r = nr[k];
      if (r.i >= stop) break;
      if (notes.includes(k) || (r.q && (!keepQuotes || (k >= from && k < firstEnd)))) continue;
      out.push(r.q ? r : { i: r.i, t: r.t });
      if (!r.q) len += r.t.length;
    }
    return out;
  }
  const { start, end, quote, run, lead } = sutraSpan(lines, lineNo);
  // 經文已接上後面被講解隔開的引言段（laterQuotes）時，解釋就不再重複那些引言
  const skipQuotes = quote && isKpHeadLine(lines[lineNo - 1]);
  const out = [];
  let fence = false, len = 0, inBody = true;
  // 經文前面的講解（lib/kepan-passages.js）：照原文順序排在最前面
  for (const i of lead || []) { out.push({ i, t: i < 0 ? '' : lines[i] }); if (i >= 0) len += lines[i].length; }
  if (out.length) out.push({ i: end, t: '' });
  for (let i = Math.max(lineNo, run || (start === end ? lineNo : end)); i < stop && len <= cap; i++) {
    const l = lines[i];
    if (/^\s*(```|~~~)/.test(l)) { fence = !fence; continue; }
    if (!fence && isKepanHead(l) && isKpHeadLine(l)) inBody = false;
    if (fence || isKepanHead(l) || /^\s*(\||---\s*$|\*\*\*\s*$|\[\^[^\]]*\]:)/.test(l)) continue;
    const isQ = skipQuotes && inBody && /^\s*>/.test(l);
    if (isQ && !keepQuotes) continue;
    const t = l.replace(/^\s*>\s?/, '');
    if (isQ) { out.push({ i, t, q: true }); continue; }   // 解釋欄要照原文順序顯示經文段，但不算解釋字數
    out.push({ i, t });
    len += t.length;
  }
  return out;
}
/**
 * 數字科號的各節（numbered.rowsAt）裡，第一段經文是哪幾列：緊接著、中間沒有解釋的幾節算同一段。
 * @returns {{ from: number, to: number, notes: number[] }} [from, to)，沒有經文時都是 -1；notes＝經文前面的括號附註
 */
function numberedFirst(nr) {
  const from = nr.findIndex(r => r.q && r.t);
  if (from < 0) return { from, to: from, notes: [] };
  const to = nr.findIndex((r, k) => k > from && !r.q && r.t);
  const notes = nr.slice(0, from).flatMap((r, k) => (r.t && NOTE_RE.test(r.t) ? [k] : []));
  return { from, to: to < 0 ? nr.length : to, notes };
}
const charCount = t => (String(t).match(/[^\s\u3000]/g) || []).length;

/**
 * 心智圖「解釋欄」（2026-12-13）：某一科解釋的字數與開頭幾個字（框下「解釋 N 字」標籤、滑鼠停留預覽用）。
 * 不設上限：一科最長有十幾萬字，也只是掃一遍到下一科。
 * @returns {{ n: number, head: string }} n＝不含空白的字數
 */
const EXPLAIN_HEAD = 135;   // 停留預覽的開頭字數（2026-12-14 使用者要求多約 50%，原 90）
function explainCount(lines, lineNo, endLine) {
  const t = plainText(explainRows(lines, lineNo, endLine, Infinity).map(r => r.t), Infinity);
  const flat = t.replace(/\s+/g, ' ').trim();
  return { n: charCount(t), head: flat.length > EXPLAIN_HEAD ? flat.slice(0, EXPLAIN_HEAD) + '…' : flat };
}
/**
 * 心智圖「解釋欄」的全文（2026-12-13）：依原文段落切開，每段帶起始行號（朗讀時標出正在念的那一段）。
 * 最多 max 字（預設 EXPLAIN_FULL_MAX＝2 萬字），超過就截斷並回 cut＝true，讀者按「閱讀此科」看其餘。
 * @returns {{ paras: { l: number, t: string, q?: 1 }[], n: number, cut: boolean, first: string, at?: number[], note?: string }}
 *   l 從 1 起算；n＝全科解釋字數（不截斷、不含 q 經文段與附註）；first＝第一段經文（緊接著的幾段 `>` 都在內）；
 *   at＝first 的起訖行號，經文前面有講解時才帶（朗讀時分辨正在念經文還是那段講解）；note＝經文前面的括號附註，有才帶
 */
const EXPLAIN_FULL_MAX = 20000;
function explainFull(lines, lineNo, endLine, max) {
  const cap = Number.isFinite(max) && max > 0 ? max : EXPLAIN_FULL_MAX;
  // 經文被講解隔開成幾段時（laterQuotes），解釋欄照原文順序把後面那幾段經文也排進來（q: true，前端另外排版），
  // 否則讀者只看到講「意識兩義差別可得……」的解釋卻看不到那句經文（2026-12-18）。經文段不算解釋字數 n。
  const rows = explainRows(lines, lineNo, endLine, Infinity, { quotes: true });
  const paras = [];
  let cur = null, used = 0, usedX = 0, cut = false;
  const flush = () => {
    if (!cur) return;
    let t = plainText(cur.ts, Infinity);
    const q = cur.q;
    cur = null;
    if (!t || cut) return;
    const c = charCount(t);
    if (used + c > cap) {
      // 截在剛好超過上限的那個字
      let k = 0, seen = 0;
      while (k < t.length && seen < cap - used) { if (!/[\s\u3000]/.test(t[k])) seen++; k++; }
      t = t.slice(0, k);
      cut = true;
    }
    used += charCount(t);
    if (!q) usedX += charCount(t);
    if (t) paras.push(q ? { l: cur0, t, q: 1 } : { l: cur0, t });
  };
  let cur0 = 0;
  for (const r of rows) {
    if (!r.t.trim()) { flush(); continue; }
    if (cur && cur.q !== !!r.q) flush();
    if (!cur) { cur = { ts: [], q: !!r.q }; cur0 = r.i + 1; }
    cur.ts.push(r.t);
  }
  flush();
  const n = charCount(plainText(rows.filter(r => !r.q).map(r => r.t), Infinity));
  // first：第一段經文；被講解隔開的後面幾段照原文順序夾在解釋中間（使用者 2026-12-18 要求），
  // 中間沒有講解的幾段是同一段經文，都放在上方（2026-12-29）
  const nr = numbered.rowsAt(lines, lineNo);
  let first, note, at;
  if (nr) {
    const f = numberedFirst(nr), own = f.from < 0 ? [] : nr.slice(f.from, f.to).filter(r => r.q);
    first = plainText(own.map(r => r.t), EXPLAIN_FULL_MAX);
    note = plainText(f.notes.map(k => nr[k].t), SUTRA_MAX);
  } else {
    const sp = sutraSpan(lines, lineNo);
    const out = lines.slice(sp.start, sp.end).map(l => (sp.quote ? l.replace(/^\s*>\s?/, '') : l));
    // 大綱裡「## 第 N 講」自己是一節：只到這一節為止
    const to = Number.isInteger(endLine) && endLine > lineNo ? Math.min(sp.run || 0, endLine - 1) : sp.run;
    if (sp.quote && to > sp.end) out.push(...laterQuotes(lines, lineNo, sp.end, to));
    first = plainText(out, EXPLAIN_FULL_MAX);   // 幾段接在一起可以很長，不用框的 SUTRA_MAX
    note = plainText((sp.notes || []).map(i => lines[i]), SUTRA_MAX);
    if (sp.lead && sp.lead.length) at = [sp.start + 1, sp.run];
  }
  return { paras, n, cut: cut || n > usedX, first, ...(at ? { at } : {}), ...(note ? { note } : {}) };
}

/**
 * 心智圖選字「複製（附出處）」用（2026-12-02）：選的字從原檔第幾行開始。
 * 心智圖框裡是 plainText 整理過的摘錄，所以兩邊都去掉空白與 Markdown 記號再比對；
 * 從科判標題那一行往後找（最多 LOCATE_SPAN 行），找不到傳 0。
 *
 * @param {string[]} lines
 * @param {number} lineNo - 科判（或標題）所在行號（從 1 起算）
 * @param {string} text - 選取的文字
 * @returns {number}
 */
const LOCATE_SPAN = 400;
const squash = t => t.replace(/[\s\u3000]+/g, '');
function locateText(lines, lineNo, text) {
  const probe = squash(String(text || '')).slice(0, 24);
  if (!probe || !Number.isInteger(lineNo) || lineNo < 1) return 0;
  let joined = '';
  const at = [];   // joined 每一段起點對應的行號
  for (let i = lineNo - 1; i < Math.min(lines.length, lineNo - 1 + LOCATE_SPAN); i++) {
    const t = squash(plainText([lines[i].replace(/^\s*>\s?/, '').replace(/^\s{0,3}#{1,6}\s+/, '')], 100000));
    if (!t) continue;
    at.push([joined.length, i + 1]);
    joined += t;
  }
  const k = joined.indexOf(probe);
  if (k < 0) return 0;
  let line = 0;
  for (const [off, ln] of at) { if (off <= k) line = ln; else break; }
  return line;
}

/** 測試用：清空快取 */
function clearKepanCache() {
  cache.clear();
}

/** 測試用：目前快取了幾個資料夾 */
function kepanCacheSize() {
  return cache.size;
}

module.exports = {
  sutraAt,
  locateText,
  SUTRA_MAX,
  explainAt,
  EXPLAIN_MAX,
  explainCount,
  explainFull,
  EXPLAIN_FULL_MAX,
  LEVELS,
  MIN_NODES,
  MIN_NODES_FORCED,
  MIN_NODES_SINGLE,
  parseChapterHeading,
  looksLikeTitle,
  usesChapters,
  buildChapterTree,
  pickScopeDepth,
  kepanFlag,
  groupFiles,
  splitWorks,
  cbetaWorkId,
  linkRounds,
  topicOfTitle,
  bookOfTitle,
  roundTopic,
  describeRounds,
  buildFolder,
  cnNum,
  parseHeadingSegments,
  orderFiles,
  buildKepanTree,
  toClientPayload,
  getKepanForFile,
  clearKepanCache,
  kepanCacheSize,
  KEPAN_CACHE_MAX,
};
