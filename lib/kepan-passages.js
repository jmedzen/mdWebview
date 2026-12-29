'use strict';
/**
 * @file lib/kepan-passages.js — 科判標題底下，哪一段是經文（心智圖用；2026-12-29）
 *
 * 引言（`>`）在各部講記裡有三種用途，不能一律當經文：
 *   1. 經文本身（玅境長老多數講記、科判經文）；
 *   2. 經文寫成一般文字，後面講解裡引別的經論（隨緣化導、法華經偈頌…）；
 *   3. 經文寫成一般文字，`>` 裡是註書（「《披尋記》八七四頁：」）。
 * 標題下第一段就是 `>` 時沒有疑問。第一段是文字、後面才有 `>` 時，依序判斷：
 *   a. 前面只有整段用全形括號包起來的附註（「（『當知是人』下）」「（段號 11–14）」）→ `>` 是經文，附註另外放；
 *   b. `>` 開頭是「**科號｜段號 N**」→ 是經文；
 *   c. 這篇多數的科標題下直接就是 `>`（quoteStyle），而且前面只有一段文字，或 `>` 之後不再有講解 →
 *      `>` 是經文，前面那段文字算講解；
 *   d. 其他（含 `>` 開頭是「《書名》N頁」的註書）→ null，照舊取標題下第一段。
 * c 的「只有一段」：以全部 842 篇長老講記核對，經文寫成一般文字的科，都是「經文、講解、再引 `>`」，前面至少兩段。
 */
const NUMS = '\\d一二三四五六七八九十百〇○零';
/** 引言是註書的出處：「《披尋記》八七四頁：」「《某論》p12」 */
const CITE_RE = new RegExp(`^\\s*>\\s*(?:\\*\\*)?《(?:披尋記》|[^》]+》[\\s：:]*(?:(?:p{1,2}|pt|page)\\.?\\s*[${NUMS}]|[${NUMS}～~\\-]+\\s*頁))`, 'i');
const LABEL_RE = /^\s*>\s*(?:\*\*)?\s*\d{1,3}(?:[-.]\d{1,3})*\s*｜\s*段[號号]/;
/** 引言自己標明是經文：「> **【經文】……**」（佛遺教經講記）；後面沒標的 `>` 是古註 */
const MARK_RE = /^\s*>\s*(?:\*\*)?【[經经論论]文】/;
const NOTE_RE = /^[\s\u3000]*（(?:[^（）]|（[^（）]*）)*）[\s\u3000]*$/;
const QUOTE_RE = /^\s*>/;
const SKIP_RE = /^\s*(\||---\s*$|\*\*\*\s*$|\[\^[^\]]*\]:)/;
const FENCE_RE = /^\s*(```|~~~)/;

/**
 * @param {Object} host
 * @param {(line: string) => boolean} host.isHead    任何標題或科判行
 * @param {(line: string) => boolean} host.isKpHead  科判（干支、章節式）的標題行
 */
function create(host) {
  const styles = new WeakMap();   // lines 陣列 → 這篇的經文是不是寫在 `>` 裡
  const isKp = l => host.isHead(l) && host.isKpHead(l);

  /**
   * 標題下到第一段 `>` 之前有什麼。
   * @returns {{ notes: number[], texts: number[][], quote: number }} notes、texts 是行索引（texts 每段一組）；quote＝第一段 `>` 的行索引，沒有是 -1
   */
  function before(lines, lineNo) {
    const notes = [], texts = [];
    let para = null;
    for (let i = lineNo; i < lines.length; i++) {
      const l = lines[i];
      if (!l.trim()) { para = null; continue; }
      if (isKp(l) || FENCE_RE.test(l) || SKIP_RE.test(l)) break;
      if (host.isHead(l)) { para = null; continue; }      // 「## 第 N 講」
      if (QUOTE_RE.test(l)) return { notes, texts, quote: i };
      if (!para && NOTE_RE.test(l)) { notes.push(i); continue; }
      if (!para) texts.push(para = []);
      para.push(i);
    }
    return { notes, texts, quote: -1 };
  }

  /** 這篇多數的科，標題下（附註不算）直接就是 `>` */
  function quoteStyle(lines) {
    if (!styles.has(lines)) {
      let q = 0, other = 0;
      for (let i = 0; i < lines.length; i++) {
        if (!isKp(lines[i])) continue;
        const b = before(lines, i + 1);
        if (b.texts.length) other++;
        else if (b.quote >= 0 && !CITE_RE.test(lines[b.quote])) q++;
      }
      styles.set(lines, q > other);
    }
    return styles.get(lines);
  }

  /** 從第 i 行起到下一科之前，還有沒有一般文字（講解） */
  function hasText(lines, i) {
    let fence = false;
    for (; i < lines.length; i++) {
      const l = lines[i];
      if (FENCE_RE.test(l)) { fence = !fence; continue; }
      if (fence || !l.trim() || QUOTE_RE.test(l) || SKIP_RE.test(l)) continue;
      if (isKp(l)) return false;
      if (!host.isHead(l)) return true;
    }
    return false;
  }

  /**
   * 標題下第一段不是 `>` 時，後面的 `>` 才是經文嗎（規則見檔頭）。
   * @param {string[]} lines
   * @param {number} lineNo - 科判標題行號（從 1 起算）
   * @returns {{ start: number, notes: number[], lead: number[] } | null}
   *   start＝經文 `>` 的行索引（這一科只有附註、沒有經文時是 -1）；notes＝括號附註，lead＝經文前面的講解；null＝照舊
   */
  function opening(lines, lineNo) {
    if (!isKp(lines[lineNo - 1] || '')) return null;
    const { notes, texts, quote } = before(lines, lineNo);
    if (!notes.length && !texts.length) return null;
    if (quote < 0) return !texts.length && quoteStyle(lines) ? { start: -1, notes, lead: [] } : null;
    if (CITE_RE.test(lines[quote])) return null;
    const lead = texts.flatMap((p, k) => (k ? [-1, ...p] : p));   // -1＝段落之間的空行
    if (!texts.length || LABEL_RE.test(lines[quote])) return { start: quote, notes, lead };
    return quoteStyle(lines) && (texts.length === 1 || !hasText(lines, quote)) ? { start: quote, notes, lead } : null;
  }

  /**
   * 從第 from 行起，緊接著的 `>` 段（中間沒有講解）到哪裡為止：這些都是同一段經文。
   * 空行、「## 第 N 講」、表格、程式碼框不算隔開；註書（《披尋記》N頁）不接上，第一段標了【經文】時沒標的也不接。
   * @param {number} start - 第一段 `>` 的第一行
   * @returns {number} 最後一行 `>` 的下一個索引；後面沒有緊接的 `>` 就是 from
   */
  function runEnd(lines, start, from) {
    const marked = MARK_RE.test(lines[start]);
    let end = from, fence = false, inQuote = true;
    for (let i = from; i < lines.length; i++) {
      const l = lines[i];
      if (FENCE_RE.test(l)) { fence = !fence; inQuote = false; continue; }
      if (fence) continue;
      if (QUOTE_RE.test(l)) {
        if (!inQuote && (CITE_RE.test(l) || (marked && !MARK_RE.test(l)))) break;
        inQuote = true; end = i + 1; continue;
      }
      inQuote = false;
      if (!l.trim() || SKIP_RE.test(l)) continue;
      if (isKp(l) || !host.isHead(l)) break;
    }
    return end;
  }

  return { opening, runEnd, quoteStyle };
}

module.exports = { create, CITE_RE, NOTE_RE };
