'use strict';
/**
 * @file lib/numbered-passages.js — 數字科號講記裡，一科的經文與解釋怎麼分
 *
 * 一科底下可以有好幾節經文，每節前面是「**3-1-2｜段號 12**」標籤：
 *   ### 3-1　發心　（段號 11–15）
 *   **3-1-1｜段號 11**
 *   佛告須菩提：……            ← 經文
 *   **註**　……                 ← 解釋（註、論等粗體開頭的段落、引言、表格，直到下一個段號標籤）
 *   **3-1-2｜段號 12**
 * 標籤也可以寫成標題（###### 3-1-2｜段號 12），那一節就是大綱裡的一個末端節點，規則相同。
 * 經文若標了「**經**　」，只有標了的那一段（和緊接的續段）是經文，其餘（科判、註、論）都算解釋。
 * 大綱心智圖原本只取標題下第一段，拿到的就是標籤本身，看不到經文（2026-12-22 回報）。
 * 哪幾行是科，依 numbered-outline.js（與前端同一份規則）。
 */
const NO = require('../numbered-outline.js');

const cache = new WeakMap();   // lines 陣列 → 索引；lib/file-lines-cache.js 同一個檔案給同一個陣列
function indexOf(lines) {
  if (!cache.has(lines)) {
    const o = NO.fromLines(lines);
    cache.set(lines, o && { labels: o.labels, heads: new Set(o.items.map(x => x.line)), tagged: new Set(o.items.filter(x => !x.bold && NO.headTag(x.text)).map(x => x.line)) });
  }
  return cache.get(lines);
}

/** 第 lineNo 行（從 1 起算）是不是一科（# 標題或粗體科名）；沒有用數字科號的文章一律 false */
function isHead(lines, lineNo) {
  const x = indexOf(lines);
  return !!x && x.heads.has(lineNo);
}

/**
 * 某一科從標題下一行到下一科之前的各段；這一科底下沒有段號標籤時回 null（照一般規則處理）。
 * 只有一節經文時不寫段號（科名後面已經有）；兩節以上每節開頭寫「段號 N　」。
 * @param {string[]} lines
 * @param {number} lineNo - 科名所在行號（從 1 起算）
 * @returns {{ i: number, t: string, q: boolean }[] | null} i 是 lines 的索引；q＝經文，其餘是註、論等解釋
 */
function rowsAt(lines, lineNo) {
  const x = indexOf(lines);
  if (!x || !x.heads.has(lineNo)) return null;
  let stop = lineNo;   // lines[lineNo - 1] 是科名本身
  let n = 0;
  while (stop < lines.length && !x.heads.has(stop + 1)) { if (x.labels.has(stop + 1)) n++; stop++; }
  const own = x.tagged.has(lineNo);   // 這個標題自己就是一節（科號｜段號 N）
  if (!n && !own) return null;
  const JING = /^\s*>?\s*\*\*\s*[經经]\s*\*\*[\s\u3000]*/;
  const marked = lines.slice(lineNo, stop).some(l => JING.test(l));
  const rows = [];
  const COMMENT = /^\s*(>|(\*\*|<(b|strong)\b[^>]*>)\s*[（(【〔［\[]?\s*(無著|无著|世親|世亲)?(註|注|論|论|釋|释|疏|述|記|记|按|案|語體|语体))/i;
  let tag = null, sutra = false, fresh = false, fence = false;
  const flushTag = () => { if (tag && tag.t) rows.push({ i: tag.i, t: tag.t, q: true }, { i: tag.i, t: '', q: true }); tag = null; };
  const begin = (i, t) => { tag = { i, t }; sutra = fresh = !marked; };
  if (own) begin(lineNo - 1, '');
  for (let i = lineNo; i < stop; i++) {
    let l = lines[i];
    if (/^\s*(```|~~~)/.test(l)) { fence = !fence; sutra = false; continue; }
    if (fence) continue;
    const lab = x.labels.get(i + 1);
    if (lab) {
      flushTag();
      begin(i, (n > 1 ? lab.tag : '') + lab.note);
      continue;
    }
    if (marked && JING.test(l)) { l = l.replace(JING, ''); sutra = true; fresh = false; }
    else if (tag && /^[\s\u3000]*（[^（）]*）[\s\u3000]*$/.test(l)) { tag.t += l.trim(); continue; }   // （羅什本沒有這一節……）跟著經文走
    if (!l.trim()) { rows.push({ i, t: '', q: sutra }); fresh = sutra; continue; }
    if (/^\s*(---|\*\*\*)\s*$/.test(l)) { sutra = false; continue; }
    if (/^\s*(\||\[\^[^\]]*\]:)/.test(l)) { sutra = false; continue; }
    // 新的一段以「註、論」等粗體或引言開頭：經文到此為止。緊接標籤的第一段只看是不是這些字（經文本身可能標粗體譯名）
    if (sutra && fresh && (COMMENT.test(l) || (!tag && /^\s*\*\*/.test(l)))) sutra = false;
    fresh = false;
    if (!sutra && !marked) flushTag();
    // [[#3-5-1-2｜段號 45|段號 45]] 只留顯示的字
    const t = l.replace(/^\s*>\s?/, '').replace(/\[\[(?:[^\]|]*\|)?([^\]|]*)\]\]/g, '$1');
    if (sutra && tag) { rows.push({ i, t: tag.t ? `${tag.t}　${t}` : t, q: true }); tag = null; } else rows.push({ i, t, q: sutra });
  }
  flushTag();
  return rows;
}

const hasHyphenNumber = text => NO.headNum(text).includes('-');
/** 大檔（分塊顯示）的大綱用：粗體寫的科，和因此變深的段號標題 `{ heads: [{ h, level, ls }], full }`；沒有用數字科號回 null */
function boldHeads(lines) {
  const o = NO.fromLines(lines);
  return o && o.full ? { heads: o.items.filter(x => x.bold || x.moved).map(x => ({ h: x.text, level: x.level, ls: x.line })), full: true } : null;
}

module.exports = { isHead, rowsAt, hasHyphenNumber, boldHeads };
