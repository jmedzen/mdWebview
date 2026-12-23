'use strict';
/**
 * 名相小卡（2026-12-20，UI/UX 報告第 6 項）：GET /api/term-card?q=般若
 *
 * 讀者選一個詞（手機長按、桌機雙擊）時，選字小選單上方直接顯示：
 *   ‧ 辭典裡同名詞條的釋義開頭（最多 2 部辭典，每部前約 110 字）；
 *   ‧ 這個詞裡有佛門讀音或罕見字時的讀音（內建佛經讀音表的注音、罕見字表的拼音，附依據）。
 * 不用打開辭典面板、不離開正文。查不到就回空陣列，前端不顯示。
 *
 * 純函式（cleanQuery、findReadings、parseRare）不碰檔案系統，Node 測試可直接 require。
 */
const fs = require('fs');
const path = require('path');

const MAX_QUERY = 16;      // 只查短詞：選一整句時不出小卡
const MAX_DICTS = 2;
const EXCERPT_CHARS = 110;
const MAX_READINGS = 4;
const EDGE_PUNCT = /^[「『（("“'‘【《〈`*=_~#\s]+|[」』）)"”'’】》〉`*=_~#\s，、。；：！？!?.,;:]+$/g;

/** 去掉頭尾標點與空白；太長或沒有漢字回傳空字串。 */
function cleanQuery(q) {
  const t = String(q || '').replace(EDGE_PUNCT, '').trim();
  if (!t || Array.from(t).length > MAX_QUERY) return '';
  if (!/[\u3400-\u9fff\u{20000}-\u{3134f}]/u.test(t)) return '';
  return t;
}

/** 罕見字表文字（字｜改讀為｜讀音｜依據）→ Map(字 → { reading, source })；改讀為與原字相同的（常用字）略過。 */
function parseRare(text) {
  const map = new Map();
  for (const line of String(text || '').split(/\r?\n/)) {
    const s = line.trim();
    if (!s || s[0] === '#') continue;
    const [ch, to, reading, source] = s.split('｜').map(x => (x || '').trim());
    if (!ch || Array.from(ch).length !== 1 || !reading || to === ch) continue;
    map.set(ch, { reading, source: source || '' });
  }
  return map;
}

/**
 * 在 q 裡找讀音：詞表（{word, reading, source}）由左到右、長的詞先；沒有詞命中的字再查罕見字表。
 * 回傳 [{ word, reading, source }]，最多 MAX_READINGS 條，同一個詞只列一次。
 */
function findReadings(q, rows, rare) {
  const words = new Map();
  let maxLen = 0;
  for (const r of rows || []) {
    if (!r || !r.word || !r.reading || words.has(r.word)) continue;
    words.set(r.word, r);
    maxLen = Math.max(maxLen, Array.from(r.word).length);
  }
  const chars = Array.from(String(q || ''));
  const out = [];
  const seen = new Set();
  for (let i = 0; i < chars.length && out.length < MAX_READINGS;) {
    let hit = null;
    for (let L = Math.min(maxLen, chars.length - i); L >= 2 && !hit; L--) {
      const w = chars.slice(i, i + L).join('');
      if (words.has(w)) hit = words.get(w);
    }
    if (hit) {
      if (!seen.has(hit.word)) { seen.add(hit.word); out.push({ word: hit.word, reading: hit.reading, source: hit.source || '' }); }
      i += Array.from(hit.word).length;
      continue;
    }
    const ch = chars[i];
    const r = rare && rare.get(ch);
    if (r && !seen.has(ch)) { seen.add(ch); out.push({ word: ch, reading: r.reading, source: r.source }); }
    i++;
  }
  return out;
}

/**
 * deps：{ scanDictFiles, getSectionIndex, cleanHeadword, readDictExcerpt, fold, builtinRows, rarePath, sendJSON }
 */
function create(deps) {
  let headCache = { sig: '', map: null };
  let rareMap = null;

  function rare() {
    if (rareMap) return rareMap;
    let text = '';
    try { text = fs.readFileSync(deps.rarePath || path.join(__dirname, 'tts-lexicon-rare.txt'), 'utf8'); } catch (_) {}
    rareMap = parseRare(text);
    return rareMap;
  }

  const foldKey = s => (deps.fold ? deps.fold(s) : s);

  /** 詞條名 → [{ fullPath, relPath, name, headword, offset, len, line, fi, ei }]（lib/dict-hits.js 也用）；辭典檔有變動（大小、修改時間）才重建。 */
  async function headwordMap() {
    const files = await deps.scanDictFiles();
    const stats = [];
    for (const f of files) {
      let st = null;
      try { st = await fs.promises.stat(f.fullPath); } catch (_) {}
      stats.push(st);
    }
    const sig = files.map((f, i) => `${f.relPath}:${stats[i] ? stats[i].size : 0}:${stats[i] ? stats[i].mtimeMs : 0}`).join('|');
    if (headCache.map && headCache.sig === sig) return headCache.map;
    const map = new Map();
    for (let i = 0; i < files.length; i++) {
      const f = files[i], st = stats[i];
      if (!st) continue;
      let idx = null;
      try { idx = await deps.getSectionIndex(f.fullPath, st, f.relPath); } catch (_) {}
      if (!idx || !Array.isArray(idx.entries)) continue;
      for (let ei = 0; ei < idx.entries.length; ei++) {
        const e = idx.entries[ei];
        const hw = deps.cleanHeadword(e.headword);
        if (!hw) continue;
        const k = foldKey(hw);
        if (!map.has(k)) map.set(k, []);
        map.get(k).push({ fullPath: f.fullPath, relPath: f.relPath, name: String(f.name || '').replace(/\.md$/i, ''), headword: hw, offset: e.offset, len: e.len, line: e.lineStart, fi: i, ei });
      }
    }
    headCache = { sig, map };
    return map;
  }

  async function lookup(rawQ) {
    const q = cleanQuery(rawQ);
    if (!q) return { q: '', dict: [], readings: [] };
    const readings = findReadings(q, deps.builtinRows ? deps.builtinRows() : [], rare());
    let dict = [];
    try {
      const map = await headwordMap();
      const hits = (map.get(foldKey(q)) || []).slice(0, MAX_DICTS);
      for (const h of hits) {
        const excerpt = await deps.readDictExcerpt(h.fullPath, h.offset, h.len, EXCERPT_CHARS);
        dict.push({ headword: h.headword, dictName: h.name, path: String(h.relPath).startsWith('dict:') ? h.relPath : `dict:${h.relPath}`, line: h.line, excerpt });
      }
    } catch (_) { dict = []; }
    return { q, dict, readings };
  }

  async function handle(req, res, query) {
    const data = await lookup(query && query.q);
    res.setHeader && res.setHeader('Cache-Control', 'private, max-age=300');
    deps.sendJSON(res, 200, data);
  }

  return { lookup, handle, headwordMap, _resetCache: () => { headCache = { sig: '', map: null }; rareMap = null; } };
}

module.exports = { create, cleanQuery, findReadings, parseRare, MAX_QUERY, MAX_READINGS };
