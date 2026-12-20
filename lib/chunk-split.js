/**
 * @file lib/chunk-split.js — 大檔分塊：單一段落太大時再切（2026-12-20 性能報告第 5 項）
 *
 * 大檔（≥ 256 KB）依「最深一層標題」（entries）分塊，每塊最多 256 KB。但一個標題底下若有幾百 KB 的文字
 * （例：〈入中論頌〉一段 591 KB），或整篇幾乎沒有標題，那一塊仍整塊一次渲染，手機會卡住 2～4 秒。
 *
 * 這裡在章節索引之上，把超過 SPLIT_OVER_BYTES（192 KB）的段落（第一塊連同檔首前言一起算），在約 TARGET_BYTES 處的「空行之後、
 * 一般段落開頭」再切開，補上合成條目（synthetic: true）：
 *   - 只給分塊用：/api/section-index 的 entries 帶 syn:1，前端大綱與詞頭對照不列它們；
 *     /api/render-chunk 用同一份展開後的條目算位元組範圍，兩邊的條目編號一致。
 *   - 不動 lib/section-index.js 的索引本身（全文搜尋的切段、磁碟快取格式都不變）。
 *   - 不切在程式碼區塊（``` / ~~~）裡，也不切在引言、表格、清單、縮排之前，避免拆壞 Markdown 結構。
 *   - 結果依檔案大小＋修改時間快取在記憶體。
 */
'use strict';

const fs = require('fs');

const SPLIT_OVER_BYTES = 192 * 1024;
const TARGET_BYTES = 128 * 1024;
const MAX_CACHE = 64;

const cache = new Map(); // relPath → { key, out }

// 這些開頭的行接在前一段之後，切在它前面會拆壞結構
const CONTINUATION_RE = /^(?:[ \t]|>|\||[-*+][ \t]|\d+[.)][ \t]|\[\^|<\/)/;
const FENCE_RE = /^(?:```|~~~)/;

/**
 * 在一段文字（buf，從 baseOffset、baseLine 開始）裡找切點。回傳 [{ offset, line }]（絕對位置）。
 * @param {Buffer} buf
 * @param {number} baseOffset
 * @param {number} baseLine
 * @param {number} [target]
 */
function findCuts(buf, baseOffset, baseLine, target = TARGET_BYTES) {
  const cuts = [];
  let pos = 0;
  let line = baseLine;
  let inFence = false;
  let prevBlank = false;
  let lastCut = 0;
  const len = buf.length;
  while (pos < len) {
    let nl = buf.indexOf(10, pos);
    if (nl === -1) nl = len;
    const text = buf.toString('utf8', pos, Math.min(nl, pos + 16)).replace(/\r$/, '');
    const blank = /^[ \t\r]*$/.test(buf.toString('utf8', pos, nl));
    if (!inFence && prevBlank && !blank && pos - lastCut >= target && len - pos >= target / 4 &&
        !CONTINUATION_RE.test(text) && !FENCE_RE.test(text)) {
      cuts.push({ offset: baseOffset + pos, line });
      lastCut = pos;
    }
    if (FENCE_RE.test(text)) inFence = !inFence;
    prevBlank = blank;
    pos = nl + 1;
    line++;
  }
  return cuts;
}

async function readRange(fullPath, start, length) {
  const fh = await fs.promises.open(fullPath, 'r');
  try {
    const buf = Buffer.alloc(length);
    const { bytesRead } = await fh.read(buf, 0, length, start);
    return buf.subarray(0, bytesRead);
  } finally {
    await fh.close().catch(() => {});
  }
}

/**
 * 展開章節索引：太大的段落補上合成條目。不需要時回傳原物件。
 * @param {object} idx  getSectionIndex() 的結果（entries[].offset/len/lineStart/lineEnd、groups[].firstEntry/lastEntry）
 * @param {string} fullPath
 * @param {fs.Stats} stat
 * @param {string} [relPath]
 * @param {{ over?: number, target?: number }} [opts]
 */
async function expandIndexForChunks(idx, fullPath, stat, relPath, opts = {}) {
  if (!idx) return idx;
  const over = opts.over || SPLIT_OVER_BYTES;
  const target = opts.target || TARGET_BYTES;
  const entries = idx.entries || [];
  const totalBytes = idx.totalBytes || (stat && stat.size) || 0;

  // 要切的區段：第一塊一定從檔首開始（含前言），所以「前言＋第一個條目」合起來看；
  // 整篇沒有條目時就是整篇。其餘條目各自看。
  const firstEnd = entries.length ? entries[0].offset + entries[0].len : totalBytes;
  const needFirst = firstEnd > over;
  const bigEntries = [];
  for (let i = 1; i < entries.length; i++) if (entries[i].len > over) bigEntries.push(i);
  if (!needFirst && bigEntries.length === 0) return idx;

  const key = `${stat ? stat.size : totalBytes}-${stat ? stat.mtimeMs : 0}-${over}-${target}`;
  const cacheKey = relPath || fullPath;
  const hit = cache.get(cacheKey);
  if (hit && hit.key === key) return hit.out;

  const cutsFor = async (start, end, line) => findCuts(await readRange(fullPath, start, end - start), start, line, target);
  const firstCuts = needFirst ? await cutsFor(0, firstEnd, 1) : [];
  const preEnd = entries.length ? entries[0].offset : totalBytes;
  const preCuts = firstCuts.filter(c => c.offset < preEnd);
  // 第一塊從檔首算到第一個條目結束：前言被切開時，在檔首也放一個合成條目，第一塊才只到第一個切點
  if (preCuts.length && preCuts[0].offset > 0) preCuts.unshift({ offset: 0, line: 1 });
  const entryCuts = new Map();
  if (entries.length) entryCuts.set(0, firstCuts.filter(c => c.offset > preEnd));
  for (const i of bigEntries) {
    const e = entries[i];
    entryCuts.set(i, await cutsFor(e.offset, e.offset + e.len, e.lineStart));
  }
  if (!preCuts.length && ![...entryCuts.values()].some(c => c.length)) {
    cache.set(cacheKey, { key, out: idx });
    return idx;
  }

  const out = [];
  const firstNew = new Array(entries.length);
  const lastNew = new Array(entries.length);
  const level = idx.entryLevel || 1;
  const syn = (c, groupIdx) => ({ headword: '', level, offset: c.offset, lineStart: c.line, lineEnd: -1, len: 0, groupIdx, synthetic: true });
  for (const c of preCuts) out.push(syn(c, -1));
  for (let i = 0; i < entries.length; i++) {
    firstNew[i] = out.length;
    out.push(Object.assign({}, entries[i]));
    for (const c of (entryCuts.get(i) || [])) out.push(syn(c, entries[i].groupIdx));
    lastNew[i] = out.length - 1;
  }
  // 長度與結束行：依下一個條目重算
  for (let k = 0; k < out.length; k++) {
    const next = out[k + 1];
    out[k].len = (next ? next.offset : totalBytes) - out[k].offset;
    out[k].lineEnd = next ? next.lineStart - 1 : (idx.totalLines || out[k].lineStart);
  }
  const groups = (idx.groups || []).map(g => Object.assign({}, g, {
    firstEntry: g.firstEntry < entries.length ? firstNew[g.firstEntry] : out.length,
    lastEntry: g.lastEntry < entries.length ? lastNew[g.lastEntry] : out.length
  }));
  const expanded = Object.assign({}, idx, { entries: out, groups, entryLevel: idx.entryLevel || level });

  if (cache.size >= MAX_CACHE) cache.delete(cache.keys().next().value);
  cache.set(cacheKey, { key, out: expanded });
  return expanded;
}

function clearChunkSplitCache() { cache.clear(); }

module.exports = { expandIndexForChunks, findCuts, clearChunkSplitCache, SPLIT_OVER_BYTES, TARGET_BYTES };
