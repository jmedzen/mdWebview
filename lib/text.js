/**
 * @file text.js — 全文搜尋文字處理與掃描純函式模組
 *
 * 提供 CJK 判定、標點/空白透明判定 (Transparent Set T)、
 * 標點透明 Bigram 提取、寬鬆查詢詞正規化，以及工作執行緒共用的 scanText 掃描器。
 * 純 CommonJS 模組，只依賴 i18n/search-variants.js（字組比對），可由主執行緒、Worker 與測試直接引入。
 */
'use strict';

const searchVariants = require('../i18n/search-variants');
const blockIds = require('../block-ids.js');

// 摘要擷取半徑（前後各 60 字元）
const SNIPPET_RADIUS = 60;
// 結果頁的長上下文（ctx）：命中前 120、後 400 字元，可跨行（只在呼叫端要求時才算）
const CTX_BEFORE = 120;
const CTX_AFTER = 400;

// ── 透明集合 T (Transparent Set) ──────────────────────────────────────────
// T: /[\p{P}\s\u0085]/u
// 包含 Unicode 標點 (\p{P})、所有空白 (\s：半形空白、Tab、全形空格 U+3000、NBSP、
// LF \n、CR \r、LINE SEPARATOR \u2028、PARAGRAPH SEPARATOR \u2029 等) 與 NEL \u0085。
// v4.12.0 起空白也屬於透明集合：寬鬆模式下「菩薩　行深」「菩 薩」都算連續。
// 查詢字串仍以空白切成多個詞（多詞鄰近比對），這是在切詞之後才做的事。
//
// [不變式說明]
// 索引抽取與掃描共用同一個透明集（extractBigramsFromText 用的就是這張表）。索引抽取的集合必須 ⊇ 掃描透明集，
// 否則寬鬆查詢會因候選檔缺少跨字元的 Bigram 而漏掉。改動透明集時必須 bump server.js 的索引 magic 讓舊 .bin 重建。
//
// 索引建置需走訪逾 1GB 文本，建立 65536 大小的 Uint8Array 查表以維持 O(1) 效能；
// 非 BMP 字元 (code >= 0x10000) 則回退至正規表達式。
const TRANSPARENT_RE = /[\p{P}\s\u0085]/u;
const TRANSPARENT_BMP = new Uint8Array(65536);
for (let i = 0; i < 65536; i++) {
  if (TRANSPARENT_RE.test(String.fromCharCode(i))) {
    TRANSPARENT_BMP[i] = 1;
  }
}

/**
 * 判定字元是否為 CJK 統一表意文字（BMP 常用區 0x4E00–0x9FFF 與 擴展A區 0x3400–0x4DBF）
 * @param {string|number} ch - 單一字元字串或 Unicode 碼位數值
 * @returns {boolean}
 */
function isCJKIdeograph(ch) {
  const code = typeof ch === 'number' ? ch : ch.charCodeAt(0);
  return (code >= 0x4E00 && code <= 0x9FFF) || (code >= 0x3400 && code <= 0x4DBF);
}

/**
 * 判定字元是否屬於透明集合 T（標點符號、空白、換行）
 * @param {string|number} ch - 單一字元字串或 Unicode 碼位數值
 * @returns {boolean}
 */
function isTransparent(ch) {
  if (typeof ch === 'number') {
    if (ch >= 0 && ch < 0x10000) return TRANSPARENT_BMP[ch] === 1;
    if (ch >= 0x10000) return TRANSPARENT_RE.test(String.fromCodePoint(ch));
    return false;
  }
  if (typeof ch !== 'string' || ch.length === 0) return false;
  const cp = ch.codePointAt(0);
  if (cp < 0x10000) return TRANSPARENT_BMP[cp] === 1;
  return TRANSPARENT_RE.test(String.fromCodePoint(cp));
}

/**
 * 標點/空白/換行透明 Bigram 提取演算法。
 * - CJK 字元：與前一 CJK 字元組合為 2-gram，並將 currChar 設為 prevChar
 * - T 字元（標點、空白、換行）：略過 (continue) 並保留 prevChar，使 Bigram 跨標點、空白與換行相連
 * - 其他字元（拉丁字母、數字、非 BMP 擴展字）：重設 prevChar = ''，形成斷詞
 *
 * [不變式說明]
 * 索引抽取必須使用 ⊇ 掃描透明集的集合（目前兩者相同）。改動透明集時必須 bump 索引 magic 並重建索引。
 *
 * @param {string} text - 輸入文本
 * @returns {Set<string>} - 不重複的雙字元集合
 */
function extractBigramsFromText(text) {
  const set = new Set();
  scanBigramCodes(text, (code) => { set.add(String.fromCharCode(Math.floor(code / 65536), code % 65536)); });
  return set;
}

/**
 * 依序報出文字裡每個相鄰雙字的編碼（第一字 UTF-16 碼 × 65536 ＋ 第二字，同 lib/bigram-store.js encodeKey），會重複。
 * 建索引（lib/index-build-worker.js）直接用數字，不必產生幾億個小字串；規則與 extractBigramsFromText 是同一份。
 * @param {string} text
 * @param {(code: number) => void} add
 */
function scanBigramCodes(text, add) {
  if (!text) return;
  let prev = 0;
  const len = text.length;

  for (let i = 0; i < len; i++) {
    const ch = text.charCodeAt(i);
    if ((ch >= 0x4E00 && ch <= 0x9FFF) || (ch >= 0x3400 && ch <= 0x4DBF)) {
      if (prev) add(prev * 65536 + ch);
      prev = ch;
    } else if (ch < 0x10000 && TRANSPARENT_BMP[ch] === 1) {
      // BMP 透明字元：略過且保留 prev
      continue;
    } else if (ch >= 0xD800 && ch <= 0xDBFF) {
      // 代理對（非 BMP 字元）
      const cp = text.codePointAt(i);
      if (cp !== undefined && cp >= 0x10000 && TRANSPARENT_RE.test(String.fromCodePoint(cp))) {
        i++;
        continue; // 非 BMP 透明字元：略過且保留 prev
      }
      i++;
      prev = 0; // 非 BMP 符號/文字中斷
    } else {
      prev = 0;
    }
  }
}

/**
 * 寬鬆搜尋詞正規化：移除所有透明字元 T（標點、空白、換行）
 * @param {string} term - 查詢詞
 * @returns {string} - 純實質字元字串
 */
function normalizeLooseTerm(term) {
  if (!term || typeof term !== 'string') return '';
  let res = '';
  const len = term.length;

  for (let i = 0; i < len; i++) {
    const ch = term.charCodeAt(i);
    if (ch >= 0xD800 && ch <= 0xDBFF) {
      const cp = term.codePointAt(i);
      if (cp !== undefined && cp >= 0x10000) {
        if (!TRANSPARENT_RE.test(String.fromCodePoint(cp))) {
          res += term[i] + term[i + 1];
        }
        i++;
        continue;
      }
    }
    if (TRANSPARENT_BMP[ch] !== 1) {
      res += term[i];
    }
  }
  return res;
}

/**
 * 1-based 行號快速計算（二分搜尋換行索引陣列）
 * @param {number[]} lineBreaks - 每行結尾換行字元索引
 * @param {number} pos - 文本內字元位移
 * @returns {number} 1-based 行號
 */
function localLineAt(lineBreaks, pos) {
  let lo = 0, hi = lineBreaks.length;
  while (lo < hi) {
    const mid = (lo + hi) >> 1;
    if (lineBreaks[mid] < pos) lo = mid + 1;
    else hi = mid;
  }
  return lo + 1;
}

/**
 * 寬鬆模式子字串比對器 (Zero Allocation Loose Substring Matcher)
 * 在原文座標中尋找正規化後的 chars 序列，中間遇透明字元 T 略過，遇不匹配字元中斷重試。
 * @param {string} text - 原始文本
 * @param {string|string[]} chars - 已正規化（無 T）之搜尋目標字串或字元陣列
 * @param {number} from - 起始搜尋索引
 * @param {number[]} out - 輸出陣列，扁平推入 [start0, end0, start1, end1, ...]
 * @returns {number[]} out
 */
function findLoose(text, chars, from, out) {
  if (!text || !chars) return out;
  const norm = typeof chars === 'string' ? normalizeLooseTerm(chars) : chars;
  const charList = typeof norm === 'string' ? Array.from(norm) : norm;
  if (charList.length === 0) return out;

  const firstChar = charList[0];
  const firstLen = firstChar.length;
  let pos = from || 0;
  const textLen = text.length;

  while (pos < textLen) {
    const start = text.indexOf(firstChar, pos);
    if (start === -1) break;

    let idx = start + firstLen;
    let k = 1;

    while (idx < textLen && k < charList.length) {
      const code = text.charCodeAt(idx);
      if (code >= 0xD800 && code <= 0xDBFF) {
        const cp = text.codePointAt(idx);
        if (TRANSPARENT_RE.test(String.fromCodePoint(cp))) {
          idx += 2;
          continue;
        }
        const ch = String.fromCodePoint(cp);
        if (ch === charList[k]) {
          k++;
          idx += 2;
        } else {
          break;
        }
      } else {
        if (TRANSPARENT_BMP[code] === 1) {
          idx++;
          continue;
        }
        if (text[idx] === charList[k]) {
          k++;
          idx++;
        } else {
          break;
        }
      }
    }

    if (k === charList.length) {
      out.push(start, idx);
      pos = idx > start ? idx : start + 1;
    } else {
      pos = start + 1;
    }
  }
  return out;
}

/**
 * 寬鬆序列比對器 (Loose Sequence Matcher)
 * 在字元/物件序列中尋找符合 terms 的區間，遇到透明字元略過，遇到非透明不匹配字元中斷。
 * 支援物件序列（如 [{ch: '佛'}, {ch: '，'}, ...]）或純字串/字元陣列。
 *
 * @param {Array<{ch: string}|string>|string} sequence - 輸入序列
 * @param {string[]} terms - 查詢詞清單
 * @param {function(string): boolean} [isTransparentFn=isTransparent] - 透明字元判定函式
 * @returns {Array<{start: number, end: number, term: string}>} - 命中區間清單 [start, end)
 */
function matchLooseSequence(sequence, terms, isTransparentFn = isTransparent) {
  if (!sequence || !terms || terms.length === 0) return [];

  const seq = [];
  if (typeof sequence === 'string') {
    let idx = 0;
    while (idx < sequence.length) {
      const cp = sequence.codePointAt(idx);
      const ch = cp > 0xFFFF ? String.fromCodePoint(cp) : sequence[idx];
      seq.push({ ch });
      idx += ch.length;
    }
  } else {
    for (let i = 0; i < sequence.length; i++) {
      const item = sequence[i];
      if (typeof item === 'string') seq.push({ ch: item });
      else if (item && typeof item.ch === 'string') seq.push(item);
      else seq.push({ ch: '' });
    }
  }

  const seqLen = seq.length;
  const matchedRanges = [];

  for (const term of terms) {
    if (!term || typeof term !== 'string') continue;
    const chars = [];
    let tIdx = 0;
    while (tIdx < term.length) {
      const cp = term.codePointAt(tIdx);
      const ch = cp > 0xFFFF ? String.fromCodePoint(cp) : term[tIdx];
      tIdx += ch.length;
      if (!isTransparentFn(ch)) {
        chars.push(ch);
      }
    }
    if (chars.length === 0) continue;

    const firstChar = chars[0];
    let pos = 0;

    while (pos < seqLen) {
      let start = -1;
      for (let i = pos; i < seqLen; i++) {
        if (seq[i].ch === firstChar) {
          start = i;
          break;
        }
      }
      if (start === -1) break;

      let idx = start + 1;
      let k = 1;
      while (idx < seqLen && k < chars.length) {
        const ch = seq[idx].ch;
        if (isTransparentFn(ch)) {
          idx++;
          continue;
        }
        if (ch === chars[k]) {
          k++;
          idx++;
        } else {
          break;
        }
      }

      if (k === chars.length) {
        matchedRanges.push({ start, end: idx, term });
        pos = idx > start ? idx : start + 1;
      } else {
        pos = start + 1;
      }
    }
  }

  return matchedRanges;
}

// 字組比對用的 RegExp 快取（同一次搜尋會對許多單元重複掃描同一組查詢詞）
const variantRegexCache = new Map();
const VARIANT_REGEX_CACHE_MAX = 256;

/**
 * 字組比對：查詢詞每個字都比對其簡繁字組（i18n/search-variants.js）。
 * @param {string} term - 查詢詞（寬鬆模式下已正規化）
 * @param {boolean} loose - 是否允許字間夾雜透明字元
 * @returns {RegExp} 全域 (gu) RegExp；呼叫端使用前須重設 lastIndex
 */
function variantRegex(term, loose) {
  const key = (loose ? 'L' : 'S') + term;
  let re = variantRegexCache.get(key);
  if (!re) {
    re = new RegExp(searchVariants.termPattern(term, loose), 'gu');
    if (variantRegexCache.size >= VARIANT_REGEX_CACHE_MAX) {
      variantRegexCache.delete(variantRegexCache.keys().next().value);
    }
    variantRegexCache.set(key, re);
  }
  return re;
}

/**
 * 找出查詢詞在文本中所有不重疊命中的原文座標，扁平推入 [start0, end0, start1, end1, ...]。
 * - 嚴格模式：字面 indexOf
 * - 寬鬆模式：findLoose（略過標點、空白與換行）
 * - variants 為 truthy：以字組 RegExp 比對（嚴格／寬鬆皆適用）
 * @param {string} text
 * @param {string} term
 * @param {boolean} loose
 * @param {boolean} variants
 * @param {number[]} out
 * @returns {number[]} out
 */
function findTermPositions(text, term, loose, variants, out) {
  if (variants) {
    const re = variantRegex(term, loose);
    re.lastIndex = 0;
    let m;
    while ((m = re.exec(text)) !== null) {
      if (m[0].length === 0) { re.lastIndex++; continue; }
      out.push(m.index, m.index + m[0].length);
    }
    return out;
  }
  if (loose) return findLoose(text, term, 0, out);
  if (!term) return out;
  let p = 0;
  while (p < text.length) {
    const idx = text.indexOf(term, p);
    if (idx === -1) break;
    out.push(idx, idx + term.length);
    p = idx + term.length;
  }
  return out;
}

/**
 * 摘要去掉 Markdown 記號（UX 第 5 批；2026-12-21 UI/UX 審計第 3 項加連結與表格）：
 * 行首的 # 標題、> 引文、- * + 清單記號，行內的 ** __ 粗體、` 程式碼記號與 [^1] 註腳記號；
 * 行末的段落記號 ^36-091；[[檔名|顯示文字]] 與 [文字](網址) 只留顯示文字；表格的直線與分隔列去掉；換行改成空白。
 * 經文文字本身不動。
 * @param {string} raw
 * @returns {string}
 */
function stripSnippetMarkdown(raw) {
  return raw
    .split(/\r?\n/)
    .map(line => {
      if (/^[\s|:-]*-{3,}[\s|:-]*$/.test(line)) return ''; // 分隔線、表格的 |---|---|
      let t = blockIds.stripLine(line)
        .replace(/^\s{0,3}(?:>\s?)+/, '')
        .replace(/^\s{0,3}#{1,6}(?:\s+|$)/, '')
        .replace(/^\s{0,3}[-*+]\s+/, '')
        .replace(/\[\^[^\]\s]{1,12}\]:?/g, '')
        .replace(/\*\*|__|`/g, '');
      if (t.includes('[[') || t.includes(']]')) {
        t = t
          .replace(/!\[\[[^\[\]]*\]\]/g, '')                              // ![[圖片]]
          .replace(/\[\[(?:[^\[\]]*\\?\|)?([^\[\]|]*)\]\]/g, '$1')         // [[檔名|顯示文字]]、[[檔名]]
          .replace(/\[\[[^\[\]|]*\|(?=[^\[\]|]*$)/, '')                    // 片段在顯示文字中間切斷：去掉前面的檔名
          .replace(/\[\[|\]\]/g, '');
      }
      if (t.includes('](')) t = t.replace(/!?\[([^\[\]]*)\]\((?=[^()\s]*[./#])[^()\s]*\)/g, '$1');
      if (t.includes('|')) t = t.replace(/\s*\\?\|\s*/g, ' ');
      return t;
    })
    .join(' ');
}

/** 檔頭資料（--- 開頭的 frontmatter）結束的位置；沒有就是 0。只有檔案開頭的那一段才會有。 */
function frontMatterEnd(text) {
  const m = /^\uFEFF?---[ \t]*\r?\n(?=[\w-]+[ \t]*:)[\s\S]*?\r?\n---[ \t]*(?:\r?\n|$)/.exec(text);
  return m ? m[0].length : 0;
}

/**
 * 摘要可以取到哪裡：[lo, hi)。內文的命中不往上取到檔頭資料；
 * 命中在檔頭資料裡（例：title: "金剛經 總目錄"）就只取那一欄的內容，不露出 --- 與欄名。
 */
function snippetBounds(text, start, end, fmEnd) {
  if (start >= fmEnd) return [fmEnd, text.length];
  let lo = text.lastIndexOf('\n', start - 1) + 1;
  let hi = text.indexOf('\n', end);
  if (hi === -1) hi = text.length;
  const key = /^\s*(?:[\w-]+[ \t]*:|-)[ \t]*["'[]?/.exec(text.slice(lo, hi));
  if (key && lo + key[0].length <= start) lo += key[0].length;
  const tail = /["'\]]?\s*$/.exec(text.slice(end, hi));
  if (tail) hi -= tail[0].length;
  return [lo, hi];
}

/**
 * 命中前後各取一段：{ pre, rest }。前後兩半分開去記號，命中的字一定留得住，也才算得出它在摘要裡的位置。
 */
function snippetParts(text, start, end, before, after, lo, hi) {
  const s = Math.max(lo, start - before);
  const e = Math.min(hi, end + after);
  let head = text.substring(s, start);
  // 開頭切在 [[檔名|顯示文字]] 的檔名中間：剩下的半截檔名不要
  if (s > lo) head = head.replace(/^[^\[\]|\n]*\|(?=[^\[\]|\n]*\]\])/, '');
  // 開頭切在行末段落記號 ^36-091 的中間：剩下的半截不要
  if (s > lo && /(?:^|\s)\^[A-Za-z0-9-]*$/.test(text.slice(Math.max(lo, s - 40), s))) head = head.replace(/^[A-Za-z0-9-]*[ \t\r]*(?=\n)/, '');
  let tail = text.substring(start, e);
  // 結尾剛好切在段落記號的 ^ 後面：^ 不要（切在編號中間的，stripLine 會去掉）
  if (e < hi) tail = tail.replace(/[ \t]\^$/, '');
  // 結尾切在檔名中間：那個連結整個不要
  if (e < hi) tail = tail.replace(/!?\[\[[^\[\]|\n]*$/, '');
  return {
    pre: (s > lo ? '…' : '') + stripSnippetMarkdown(head).trimStart(),
    rest: stripSnippetMarkdown(tail).trimEnd() + (e < hi ? '…' : ''),
  };
}

/**
 * 結果頁長上下文：{ ctx, ctxAt }，ctxAt 是這一處命中在 ctx 裡的起點
 * （同一段有好幾處命中時，前端靠它對準「這一處」，而不是段落裡第一個出現的詞）。
 */
function ctxSnippet(text, start, end, fmEnd = 0) {
  const [lo, hi] = snippetBounds(text, start, end, fmEnd);
  const { pre, rest } = snippetParts(text, start, end, CTX_BEFORE, CTX_AFTER, lo, hi);
  return { ctx: pre + rest, ctxAt: pre.length };
}

/** 短片段。oneLine：只取命中所在的那一行（嚴格單詞）。 */
function windowSnippet(text, start, end, fmEnd = 0, oneLine = false) {
  let [lo, hi] = snippetBounds(text, start, end, fmEnd);
  if (oneLine) {
    lo = Math.max(lo, text.lastIndexOf('\n', start - 1) + 1);
    const nl = text.indexOf('\n', end);
    if (nl !== -1) hi = Math.min(hi, nl);
  }
  const { pre, rest } = snippetParts(text, start, end, SNIPPET_RADIUS, SNIPPET_RADIUS, lo, hi);
  return pre + rest;
}

/**
 * 掃描單元文本尋找符合詞彙（支援嚴格模式、寬鬆模式與字組比對）
 * - ignorePunct 為 falsy：字面比對
 * - ignorePunct 為 truthy：忽略標點、空白與換行，以原文座標計算行號、鄰近距離與摘要
 * - variants 為 truthy：每個字比對其簡繁字組；未開啟時行為與改動前完全一致
 * @param {string} text - 掃描文本
 * @param {string[]} terms - 查詢詞陣列
 * @param {number} maxProximityDist - 多詞最大鄰近字元距離
 * @param {boolean} [ignorePunct=false] - 是否啟用寬鬆模式
 * @param {boolean} [variants=false] - 是否啟用字組比對
 * @param {boolean} [wantCtx=false] - 另附 ctx／ctxAt（結果頁用的長上下文，前 CTX_BEFORE、後 CTX_AFTER 字元）
 * @returns {Array<{line: number, snippet: string, ctx?: string, ctxAt?: number}>}
 */
function scanText(text, terms, maxProximityDist, ignorePunct, variants, wantCtx) {
  const matches = [];
  const loose = !!ignorePunct;
  const useTerms = loose ? terms.map(normalizeLooseTerm).filter(Boolean) : terms;
  if (useTerms.length === 0) return matches;

  // 多詞字面嚴格模式：任一詞不存在即可提早結束（不必建立換行表）
  if (!loose && !variants && useTerms.length > 1 && !useTerms.every(t => text.includes(t))) return matches;

  const termPositions = [];
  for (const term of useTerms) {
    const posList = findTermPositions(text, term, loose, variants, []);
    if (posList.length === 0) return matches;
    termPositions.push(posList);
  }

  const fmEnd = frontMatterEnd(text);
  const lineBreaks = [];
  for (let i = 0; i < text.length; i++) if (text.charCodeAt(i) === 10) lineBreaks.push(i);

  if (useTerms.length === 1) {
    const positions = termPositions[0];
    for (let i = 0; i < positions.length; i += 2) {
      const start = positions[i];
      const end = positions[i + 1];
      const line = localLineAt(lineBreaks, start);
      // 嚴格單詞：摘要限於命中所在的那一行
      const m = { line, snippet: windowSnippet(text, start, end, fmEnd, !loose) };
      if (wantCtx) Object.assign(m, ctxSnippet(text, start, end, fmEnd));
      matches.push(m);
    }
    return matches;
  }

  // 多詞鄰近過濾（扁平座標陣列 [start0, end0, start1, end1, ...]）
  const p0List = termPositions[0];
  for (let i0 = 0; i0 < p0List.length; i0 += 2) {
    let clusterValid = true;
    let minPos = p0List[i0];
    let maxPos = p0List[i0 + 1];

    for (let tIdx = 1; tIdx < useTerms.length; tIdx++) {
      const list = termPositions[tIdx];
      let foundClose = false;
      const windowStart = minPos - maxProximityDist;
      const count = list.length >> 1;
      let lo = 0, hi = count;
      while (lo < hi) {
        const mid = (lo + hi) >> 1;
        if (list[mid * 2] < windowStart) lo = mid + 1;
        else hi = mid;
      }
      for (let k = lo; k < count; k++) {
        const p = list[k * 2];
        const tEnd = list[k * 2 + 1];
        if (p > maxPos + maxProximityDist) break;
        const potentialMin = Math.min(minPos, p);
        const potentialMax = Math.max(maxPos, tEnd);
        if (potentialMax - potentialMin <= maxProximityDist) {
          minPos = potentialMin;
          maxPos = potentialMax;
          foundClose = true;
          break;
        }
      }
      if (!foundClose) { clusterValid = false; break; }
    }

    if (clusterValid) {
      const m = { line: localLineAt(lineBreaks, minPos), snippet: windowSnippet(text, minPos, maxPos, fmEnd) };
      if (wantCtx) Object.assign(m, ctxSnippet(text, minPos, maxPos, fmEnd));
      matches.push(m);
    }
  }

  return matches;
}

/**
 * 搜尋結果頁「這一處在哪一品／哪一卷」：列出一段文字裡的 Markdown 標題（行號從 1 起算）。
 * @param {string} text
 * @returns {Array<{line:number, level:number, text:string}>}
 */
function headingIndex(text) {
  const out = [];
  const re = /^(#{1,6})[ \t]+(.+?)[ \t]*#*[ \t]*$/gm;
  let m;
  while ((m = re.exec(text))) {
    const t = stripSnippetMarkdown(m[2]).replace(/\s+/g, ' ').trim();
    if (!t) continue;
    // 行號：數到這個標題之前的換行數
    out.push({ pos: m.index, level: m[1].length, text: t });
  }
  if (!out.length) return out;
  let line = 1, from = 0;
  for (const h of out) {
    for (let i = from; i < h.pos; i++) if (text.charCodeAt(i) === 10) line++;
    from = h.pos;
    h.line = line;
    delete h.pos;
  }
  return out;
}

/**
 * 第 line 行屬於哪一節：最近的標題，加上它上一層（最多兩層，「卷第三 › 方便品」）。
 * 檔案的第一個標題（經名）不算；標題太長時從「卷」字截起（「某某論卷上」→「卷上」）。
 * @param {Array<{line:number, level:number, text:string}>} heads headingIndex 的結果
 * @param {number} line
 * @param {boolean} [skipFirst=true] heads[0] 是不是全檔第一個標題（經名）
 * @returns {string}
 */
function sectionLabel(heads, line, skipFirst = true) {
  if (!heads || !heads.length) return '';
  let i = -1;
  let lo = 0, hi = heads.length - 1;
  while (lo <= hi) { const mid = (lo + hi) >> 1; if (heads[mid].line <= line) { i = mid; lo = mid + 1; } else hi = mid - 1; }
  const min = skipFirst ? 1 : 0;
  if (i < min) return '';
  const chain = [heads[i]];
  for (let j = i - 1; j >= min && chain.length < 2; j--) {
    if (heads[j].level < chain[chain.length - 1].level) chain.unshift(heads[j]);
  }
  const short = (t) => {
    const k = t.search(/卷(?:第)?[一二三四五六七八九十百千〇零上中下0-9０-９]/);
    t = k >= 2 ? t.slice(k) : t;
    return Array.from(t).length > 24 ? Array.from(t).slice(0, 23).join('') + '…' : t;
  };
  return chain.map(h => short(h.text)).join(' › ');
}

/**
 * 全庫搜尋回應瘦身（2026-12 性能審計第 4 項）：結果頁每部經先只顯示前 2～3 處
 * （search-view.js srpHitsPerGroup），長上下文 ctx（前 120、後 400 字）只留給每部經的前幾處，
 * 其餘只留短片段 snippet；讀者展開某部經時前端再補要該經的 ctx。
 * 實測「如來」1,635 處：回應 2.8 MB，ctx 佔 86%。
 * @param {Array<{file: string, ctx?: string, ctxAt?: number}>} results 依顯示順序
 * @param {number} perFile 每部經保留幾處的 ctx
 */
function trimSearchCtx(results, perFile) {
  const seen = new Map();
  for (const r of results) {
    if (r.ctx === undefined) continue;
    const n = (seen.get(r.file) || 0) + 1;
    seen.set(r.file, n);
    if (n > perFile) { delete r.ctx; delete r.ctxAt; }
  }
  return results;
}

module.exports = {
  trimSearchCtx,
  isCJKIdeograph,
  stripSnippetMarkdown,
  isTransparent,
  extractBigramsFromText,
  scanBigramCodes,
  normalizeLooseTerm,
  SNIPPET_RADIUS,
  CTX_BEFORE,
  CTX_AFTER,
  localLineAt,
  findLoose,
  matchLooseSequence,
  findTermPositions,
  scanText,
  headingIndex,
  sectionLabel
};
