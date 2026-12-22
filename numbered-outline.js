/**
 * @file numbered-outline.js — 數字科號的大綱（瀏覽器＋Node 共用，window.MdwNumberedOutline）
 *
 * 用數字科號（3-4-1-2）寫的科判，科常深過六層，Markdown 的 # 不夠用，較深的科只能寫成一行粗體：
 *   #### 3-4-1　言說法身　（段號 25–34）
 *   　**3-4-1-1　問：未來世頗有眾生生實想**　（段號 25）
 *   **3-4-1-1｜段號 25**          ← 段號標籤，不是科名
 * 大綱與大綱心智圖原本只看 #，這些科就漏掉了（2026-12-22 回報，金剛經無著科判經文 132 科少 60 科）。
 *
 * 認得的條件從嚴，一般文章的粗體字不受影響：
 *   1. 這篇至少有一個 # 標題是帶連字號的科號（3-1、3-4-1…）；
 *   2. 粗體自成一段：整段只有「**科號　科名**」，後面最多再接一個全形括號；
 *   3. 科號的上層（3-4-1）是目前所在、還沒結束的科。
 *      所以前面「科判總覽」裡整份粗體目錄不會重複成第二棵樹。
 * 同一科號已有 # 標題，或粗體重複出現，只留一個（目錄在前、本文在後，留後面那個）。
 *
 * 層級＝上層的層級＋1，可以超過 6。# 數用完、深淺幾層都停在 ##### 的科，也依科號分出上下層。伺服器（lib/numbered-passages.js）用同一份規則讀原檔的行，
 * 前端讀畫面上的 DOM，兩邊認出的科要一致，心智圖才會停在對的地方。
 */
(function (root, factory) {
  const api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  else root.MdwNumberedOutline = api;
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';

  const NUM = '\\d{1,3}(?:-\\d{1,3})*';
  const HEAD_RE = new RegExp(`^(${NUM})[\\s\\u3000]+\\S`);
  const TITLE_RE = new RegExp(`^(\\d{1,3}(?:-\\d{1,3})+)[\\s\\u3000]+\\S`);
  const TAIL_RE = /^(?:（[^（）]*）)?$/;
  const LABEL_RE = new RegExp(`^${NUM}\\s*｜\\s*(段[號号]\\s*\\d+)$`);
  const BOLD_LINE_RE = /^ {0,3}\u3000*\*\*([^*]+)\*\*([^*]*)$/;
  const trim = s => String(s || '').replace(/^[\s\u3000]+|[\s\u3000]+$/g, '');

  /** 一段「粗體＋後面的字」是什麼：{ kind: 'title', num, text }（科名）、{ kind: 'label', tag, note }（段號標籤）或 null */
  function classify(bold, tail) {
    const b = trim(bold), t = trim(tail);
    if (!TAIL_RE.test(t)) return null;
    const lab = LABEL_RE.exec(b);
    if (lab) return { kind: 'label', tag: lab[1], note: t };
    const m = TITLE_RE.exec(b);
    return m ? { kind: 'title', num: m[1], text: t ? `${b}　${t}` : b } : null;
  }
  /** 原檔的一行（前後要不要空行由呼叫端檢查） */
  function classifyLine(line) {
    const m = BOLD_LINE_RE.exec(String(line || ''));
    return m ? classify(m[1], m[2]) : null;
  }

  // 「##### 3-4-1-1｜段號 25」這種段號標題（金剛經三譯對照）：不是科，要掛在寫成粗體的那一科底下
  const HEAD_LABEL_RE = new RegExp(`^(${NUM})\\s*｜`);
  const HEAD_TAG_RE = new RegExp(`^${NUM}\\s*｜\\s*(段[號号]\\s*\\d+)`);
  /** 標題是「科號｜段號 N」時回「段號 N」，不是回空字串 */
  const headTag = text => { const m = HEAD_TAG_RE.exec(trim(text)); return m ? m[1] : ''; };
  const headNum = text => { const m = HEAD_RE.exec(trim(text)); return m ? m[1] : ''; };
  /** 這篇的 # 標題有沒有用帶連字號的科號 */
  const usesNumbers = heads => heads.some(h => headNum(h.text).includes('-'));

  /**
   * 標題與粗體科名（依文件順序）→ 大綱項目。
   * @param {{ level?: number, text: string, bold?: boolean, num?: string }[]} list - bold 的項目帶 num，沒有 level
   * @returns {Object[]} 留下來的項目（粗體的補上 level；段號標題掛到粗體科底下、層級變深的標 moved）
   */
  function build(list) {
    const headNums = new Set(list.filter(x => !x.bold).map(x => headNum(x.text)).filter(Boolean));
    const walk = keep => {
      const stack = [], out = [];
      for (const it of list) {
        let level = it.level, num = '', up = '';
        if (it.bold) {
          if (!keep(it)) continue;
          num = it.num;
          let k = stack.length - 1;
          while (k >= 0 && !(stack[k].num && num.startsWith(stack[k].num + '-'))) k--;
          if (k < 0) continue;
          up = stack[k].num;
          level = stack[k].level + 1;
        } else {
          num = headNum(it.text);
          const lab = num ? null : HEAD_LABEL_RE.exec(trim(it.text));
          // # 數不夠用時，深的科會停在同一級（##### 3-18-6-6 底下還是 ##### 3-18-6-6-2）：改依科號掛到上層底下。
          // 上層淺於第五級的，作者的 # 數照舊
          const full = num || (lab ? lab[1] : '');
          if (full) {
            let k = stack.length - 1;
            while (k >= 0 && !(stack[k].num && (lab ? full + '-' : full).startsWith(stack[k].num + '-'))) k--;
            if (k >= 0 && (stack[k].bold || stack[k].level >= 5)) level = Math.max(level, stack[k].level + 1);
          }
        }
        while (stack.length && stack[stack.length - 1].level >= level) stack.pop();
        stack.push({ num, level, bold: !!it.bold });
        out.push({ it, level, up });
      }
      return out;
    };
    // 同一科號的粗體出現幾次：上層最接近的優先，一樣近就取後面那個
    const best = new Map();
    for (const r of walk(it => !headNums.has(it.num))) {
      if (!r.it.bold) continue;
      const b = best.get(r.it.num);
      if (!b || r.up.length >= b.up.length) best.set(r.it.num, r);
    }
    return walk(it => best.has(it.num) && best.get(it.num).it === it).map(r => (r.it.level === r.level ? r.it : Object.assign(r.it.bold ? r.it : Object.assign({}, r.it), { level: r.level, moved: !r.it.bold })));
  }

  /**
   * 原檔的行 → 這篇的大綱項目。沒有用數字科號的文章回 null。
   * @param {string[]} lines
   * @returns {{ items: { line: number, level: number, text: string, bold?: boolean, num?: string }[], labels: Map<number, {tag:string,note:string}>, full: boolean } | null}
   */
  function fromLines(lines) {
    const list = [], labels = new Map();
    let fence = false;
    const blank = i => i < 0 || i >= lines.length || !trim(lines[i]);
    for (let i = 0; i < lines.length; i++) {
      const l = lines[i];
      if (/^\s*(```|~~~)/.test(l)) { fence = !fence; continue; }
      if (fence) continue;
      const h = /^\s{0,3}(#{1,6})\s+(.*)$/.exec(l);
      if (h) { if (trim(h[2])) list.push({ line: i + 1, level: h[1].length, text: trim(h[2]) }); continue; }
      if (l.indexOf('**') < 0) continue;
      const c = classifyLine(l);
      if (!c) continue;
      if (!blank(i + 1) || !(blank(i - 1) || /^\s{0,3}#{1,6}\s/.test(lines[i - 1]))) continue;   // 不是自成一段
      if (c.kind === 'label') labels.set(i + 1, { tag: c.tag, note: c.note });
      else list.push({ line: i + 1, bold: true, num: c.num, text: c.text });
    }
    if (!usesNumbers(list.filter(x => !x.bold))) return null;
    const items = build(list);
    return { items, labels, full: labels.size > 0 || items.some(x => x.bold || headTag(x.text)) };
  }

  /**
   * 畫面上的內文 → 大綱項目（一般檔，app.js generateTOC 用）。
   * @param {Element} body - #markdownBody
   * @param {{ h: Element, text: string, level: number }[]} heads - # 標題
   * @returns {{ items: { h: Element, text: string, level: number, bold?: boolean }[], full: boolean }} 沒有用數字科號時 items 就是 heads 本身
   */
  function fromDom(body, heads) {
    if (!body || !usesNumbers(heads)) return { items: heads, full: false };
    const list = heads.slice();
    let labels = 0;
    for (const p of body.querySelectorAll('p')) {
      const kids = [...p.childNodes].filter(n => !(n.nodeType === 1 && n.classList.contains('line-anchor')) && !(n.nodeType === 3 && !trim(n.textContent)));
      const b = kids[0];
      if (!b || b.nodeType !== 1 || b.tagName !== 'STRONG' || kids.length > 2 || (kids[1] && kids[1].nodeType !== 3)) continue;
      if (p.closest('blockquote, li, td, .footnotes, .obsidian-callout')) continue;
      const c = classify(b.textContent, kids[1] ? kids[1].textContent : '');
      if (!c) continue;
      if (c.kind === 'label') { labels++; continue; }
      const a = p.querySelector('.line-anchor');
      if (!p.id) p.id = 'numhead-' + (a ? a.dataset.line : list.length);
      list.push({ h: p, text: c.text, bold: true, num: c.num });
    }
    const FOLLOWING = 4;   // Node.DOCUMENT_POSITION_FOLLOWING
    list.sort((x, y) => (x.h === y.h ? 0 : x.h.compareDocumentPosition(y.h) & FOLLOWING ? -1 : 1));
    const items = build(list);
    return { items, full: labels > 0 || items.some(x => x.bold || headTag(x.text)) };
  }

  return { classifyLine, headNum, headTag, build, fromLines, fromDom };
});
