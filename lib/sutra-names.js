'use strict';
/**
 * 常用經名對照表（UI/UX 審計第二批：第 1 項、第 A 項；2026-12-22）
 *
 * 讀者打「金剛經」「心經」，經文的檔名卻是《金剛般若波羅蜜經》《般若波羅蜜多心經》。
 * 一張對照表（內建 sutra-names-default.txt，後台可改）同時給兩處用：
 *   - 搜尋：首頁、側欄、全文搜尋，打到常用名稱時本經排第一（mainsFor、publicNames）
 *   - 相關經論：一部經的講記、註疏、異譯；講記和註疏也連回本經（relatedFor）
 *
 * 格式見 sutra-names-default.txt 檔頭。純函式：檔案清單、摺疊函式（簡繁異體）都由呼叫端傳入。
 */

const fs = require('fs');
const path = require('path');

const MAX_TEXT = 100 * 1024;
const MAX_ENTRIES = 1000;
const SERIES_MIN = 3;        // 同一資料夾、同一標題開頭有幾篇以上，合成一項
const DEFAULT_TEXT = fs.readFileSync(path.join(__dirname, 'sutra-names-default.txt'), 'utf8');

const splitList = s => String(s || '').split(/[、,，]/).map(x => x.trim()).filter(Boolean);
const cleanPath = s => String(s || '').trim().replace(/^\[\[|\]\]$/g, '').replace(/\\/g, '/').replace(/\.md$/i, '').replace(/^\/+|\/+$/g, '');
/** 比對用：去掉書名號、標點、空白，英數轉小寫；fold 再換成簡繁異體的代表字。 */
function makeKey(fold) {
  const f = typeof fold === 'function' ? fold : (s => s);
  return s => f(String(s || '').normalize('NFKC').toLowerCase().replace(/[^\p{L}\p{N}]/gu, ''));
}

const FIELDS = { 異譯: 'alts', 講註用字: 'words', 不列: 'omit' };
const FOLDER_LINES = { 講記資料夾: 'lecture', 註疏資料夾: 'commentary', 別本資料夾: 'edition' };

/** 文字 → { entries, folders, errors }；errors 是 [{ line, text, reason }]，壞掉的行略過、其餘照用。 */
function parse(text) {
  const entries = [];
  const folders = { lecture: [], commentary: [], edition: [] };
  const errors = [];
  String(text || '').slice(0, MAX_TEXT).split(/\r?\n/).forEach((raw, i) => {
    const line = raw.replace(/\/\/.*$/, '').trim();
    if (!line) return;
    const bad = reason => errors.push({ line: i + 1, text: raw.trim().slice(0, 80), reason });
    const cols = line.split(/[｜|]/).map(s => s.trim());
    if (FOLDER_LINES[cols[0]]) {
      folders[FOLDER_LINES[cols[0]]].push(...splitList(cols[1]).map(cleanPath));
      return;
    }
    const e = { line: i + 1, main: cleanPath(cols[0]), names: splitList(cols[1]), alts: [], words: [], omit: [] };
    if (!e.main) return bad('沒有寫本經');
    if (!e.names.length) return bad('沒有寫常用名稱');
    for (const col of cols.slice(2)) {
      if (!col) continue;
      const m = col.match(/^(\S+?)[\s:：]+(.+)$/);
      if (!m || !FIELDS[m[1]]) { bad(`看不懂「${col.slice(0, 20)}」，欄位要用「異譯」「講註用字」「不列」開頭`); continue; }
      const list = splitList(m[2]);
      e[FIELDS[m[1]]].push(...(FIELDS[m[1]] === 'alts' ? list.map(cleanPath) : list));
    }
    if (entries.length < MAX_ENTRIES) entries.push(e); else bad(`最多 ${MAX_ENTRIES} 行`);
  });
  return { entries, folders, errors };
}

const baseName = p => p.slice(p.lastIndexOf('/') + 1);
/** 檔名去掉經號：「T0235《金剛般若波羅蜜經》」→「金剛般若波羅蜜經」；別的檔名原樣。 */
function bareTitle(name) {
  const m = String(name).match(/^(?:藏要\d+|[A-Za-z]{1,3}\d+[A-Za-z]?)\s*(.+)$/);
  return (m ? m[1] : String(name)).replace(/^《([^》]*)》$/, '$1');
}
/** 判斷「是不是這部經的另一個本子」用：再去掉整理本的編號與「疏文斷句」。 */
const editionTitle = name => bareTitle(String(name).replace(/^\d{3}\s*/, '').replace(/\s*疏文斷句$/, ''));
const folderTitle = name => String(name).replace(/^[A-Za-z]?\d+[\s.\-、]*/, '') || String(name);
const inFolder = (p, dir) => p === dir || p.startsWith(dir + '/');
const isExtraFile = p => /(^|\/)(z-附件|media|desktop)(\/|$)/i.test(p) || /(^|\/)(0-索引|總目錄|目錄)$/.test(p) || /\.(png|jpe?g|gif|webp|pdf)$/i.test(p);

/** 大正藏的經、律本文（T0001–T1504）和卍續藏「經軌補遺」不是註疏。 */
function isScripture(p) {
  const m = baseName(p).match(/^T(\d{4})/);
  return (!!m && Number(m[1]) < 1505) || p.includes('/01經軌補遺/');
}

/**
 * 建立索引。paths：藏經閣全部檔案的相對路徑（可含 .md，順序＝檔案樹順序）。
 * 回傳 { entries, problems, publicNames(), mainsFor(q), relatedFor(path) }，路徑都不含 .md。
 */
function build(text, paths, opts = {}) {
  const key = makeKey(opts.fold);
  const parsed = parse(text);
  const files = (paths || []).map(cleanPath).filter(Boolean);
  const byPath = new Set(files);
  const byName = new Map();
  const byId = new Map();
  for (const p of files) {
    const name = baseName(p);
    if (!byName.has(name)) byName.set(name, p);
    const id = (name.match(/^([A-Za-z]{1,3}\d+[A-Za-z]?)(?![A-Za-z0-9])/) || [])[1];
    // 同一編號有好幾個檔（T0310 另有單品）：取檔名最短的，也就是全本
    if (id && (!byId.has(id) || baseName(byId.get(id)).length > name.length)) byId.set(id, p);
  }
  const find = ref => (ref.includes('/') ? (byPath.has(ref) ? ref : '') : (byId.get(ref) || byName.get(ref) || ''));

  const problems = parsed.errors.slice();
  const entries = [];
  const nameMap = new Map(); // 常用名稱 key → [本經路徑]
  for (const e of parsed.entries) {
    const main = find(e.main);
    if (!main) { problems.push({ line: e.line, text: e.main, reason: '藏經閣裡找不到這部本經，這一行暫時不生效' }); continue; }
    const pick = (list, label) => list.map(r => {
      const p = find(r);
      if (!p) problems.push({ line: e.line, text: r, reason: `${label}找不到這個檔案，略過` });
      return p;
    }).filter(Boolean);
    const entry = { main, names: e.names, alts: pick(e.alts, '異譯'), omit: new Set(), omitKeys: [] };
    // 不列：找得到檔案就是那個檔案，找不到就當成標題裡的字（「入中論」不算中論的註疏）
    for (const o of e.omit) { const f = find(cleanPath(o)); if (f) entry.omit.add(f); else if (key(o)) entry.omitKeys.push(key(o)); }
    entry.titleKeys = new Set([...e.names, bareTitle(baseName(main))].map(key).filter(Boolean));
    entry.wordKeys = new Set([...entry.titleKeys, ...e.words.map(key).filter(Boolean)]);
    entries.push(entry);
    for (const n of e.names) {
      const k = key(n);
      if (!k) continue;
      const list = nameMap.get(k) || [];
      if (!list.includes(main)) list.push(main);
      nameMap.set(k, list);
    }
  }
  problems.sort((a, b) => a.line - b.line);

  // 講記、註疏：標題裡找對照表的字，長的先認（「觀無量壽經」不會又算成「無量壽經」）
  const words = [];
  entries.forEach((e, i) => e.wordKeys.forEach(w => { if (w.length > 1) words.push([w, i]); }));
  words.sort((a, b) => b[0].length - a[0].length);
  function entriesIn(k) {
    const found = new Set();
    let rest = k;
    for (let i = 0; i < words.length;) {
      const w = words[i][0];
      let j = i;
      while (j < words.length && words[j][0] === w) j++;
      if (rest.includes(w)) {
        for (let n = i; n < j; n++) found.add(words[n][1]);
        rest = rest.split(w).join('\n');
      }
      i = j;
    }
    return found;
  }
  // 資料夾名稱「就是」一部經（10-玅境長老/金剛經、12-智師/智禪心經），裡面每一篇都算；
  // 「06般若心經疏」這種分類資料夾不算，所以只認結尾相同的
  const folderMemo = new Map();
  // 放著一部部藏經編號檔案的是分類資料夾（「19史傳燈錄」），不是一部經
  const classDirs = new Set(files.filter(p => p.includes('/') && /^[A-Z]{1,2}\d{4}/.test(baseName(p)) && !/^Y\d/.test(baseName(p))).map(p => p.slice(0, p.lastIndexOf('/'))));
  function folderEntries(dir) {
    if (folderMemo.has(dir)) return folderMemo.get(dir);
    const own = new Set();
    const k = key(folderTitle(baseName(dir)));
    let best = '';
    if (!classDirs.has(dir)) for (const [w] of words) if (k.endsWith(w)) { best = w; break; }
    if (best) for (const [w, i] of words) if (w === best) own.add(i);
    const up = dir.includes('/') ? folderEntries(dir.slice(0, dir.lastIndexOf('/'))) : new Set();
    const all = own.size ? own : up;
    folderMemo.set(dir, all);
    return all;
  }
  const longest = (dirs, p) => dirs.reduce((n, d) => (inFolder(p, d) ? Math.max(n, d.length) : n), 0);
  const byEntry = entries.map(() => ({ lecture: [], commentary: [], edition: [] }));
  const ofFile = new Map(); // 路徑 → [entry 序號]
  const link = (p, i) => { const l = ofFile.get(p) || []; if (!l.includes(i)) l.push(i); ofFile.set(p, l); };
  for (const p of files) {
    const lec = longest(parsed.folders.lecture, p);
    const com = longest(parsed.folders.commentary, p);
    const ed = longest(parsed.folders.edition, p);
    if ((!lec && !com && !ed) || isExtraFile(p) || (com >= lec && !ed && isScripture(p))) continue;
    const title = key(bareTitle(baseName(p)));
    let hit = entriesIn(title);
    if (!hit.size && p.includes('/')) hit = folderEntries(p.slice(0, p.lastIndexOf('/')));
    for (const i of hit) {
      const e = entries[i];
      if (p === e.main || e.alts.includes(p) || e.omit.has(p) || e.omitKeys.some(w => title.includes(w))) continue;
      const kind = ed ? 'edition' : lec > com ? 'lecture' : (e.titleKeys.has(key(editionTitle(baseName(p)))) ? 'edition' : 'commentary');
      byEntry[i][kind].push(p);
      link(p, i);
    }
  }
  const isMain = new Set(entries.map(e => e.main));
  // 異譯連回本經；自己也是某一行本經的（六十華嚴）不必再連
  entries.forEach((e, i) => { link(e.main, i); e.alts.forEach(p => { if (!isMain.has(p)) link(p, i); }); });
  const altSet = new Set(entries.flatMap(e => e.alts));

  /** 一串檔案 → 顯示用的項目：同一資料夾的連載合成一項，檔名完全相同的只留第一個。 */
  function toItems(list, current) {
    const groups = new Map();
    for (const p of list) {
      const dir = p.slice(0, p.lastIndexOf('/'));
      const isWhole = folderEntries(dir).size > 0;
      const stem = isWhole ? '' : bareTitle(baseName(p)).replace(/[（(\s]*(?:卷|第)?[\d０-９].*$/, '');
      const numbered = isWhole || stem !== bareTitle(baseName(p)); // 「證道歌註」有三部同名的註，不是連載
      const k = numbered ? `${dir}\n${stem}` : p;
      if (!groups.has(k)) groups.set(k, { dir, stem, isWhole, files: [] });
      groups.get(k).files.push(p);
    }
    const out = [];
    const seen = new Set();
    for (const g of groups.values()) {
      if (g.files.length >= SERIES_MIN && (g.isWhole || g.stem.length > 1)) {
        if (g.files.includes(current)) continue; // 正在讀這一套
        const parent = baseName(g.dir.slice(0, Math.max(0, g.dir.lastIndexOf('/'))));
        out.push(g.isWhole
          ? { name: folderTitle(baseName(g.dir)), from: folderTitle(parent), folder: g.dir, count: g.files.length }
          : { name: g.stem.replace(/[-‐—．\s]+$/, ''), from: folderTitle(baseName(g.dir)), path: g.files[0], count: g.files.length });
        continue;
      }
      for (const p of g.files) {
        const name = baseName(p);
        const k = key(name);
        if (p === current || seen.has(k)) continue;
        seen.add(k);
        out.push({ name, from: folderTitle(baseName(g.dir)), path: p });
      }
    }
    return out;
  }

  /** 一篇的相關經論；表裡沒有就回 null。講記、註疏開頭先給本經。 */
  function relatedFor(file) {
    const p = cleanPath(file);
    const own = ofFile.get(p);
    if (!own) return null;
    // 自己就是某一行的本經：以那一行為主（往生論是論本身，也是無量壽經的註疏）
    const list = [...new Set([...own.filter(i => entries[i].main === p), ...own])].slice(0, 3);
    const mains = [], alts = [], lectures = [], commentaries = [];
    const add = (arr, xs) => xs.forEach(x => { if (x !== p && !arr.includes(x)) arr.push(x); });
    for (const i of list) {
      add(mains, [entries[i].main]);
      add(alts, entries[i].alts);
      add(alts, byEntry[i].edition);
      add(lectures, byEntry[i].lecture);
      add(commentaries, byEntry[i].commentary);
    }
    const single = xs => xs.map(x => ({ name: baseName(x), from: folderTitle(baseName(x.slice(0, x.lastIndexOf('/')))), path: x }));
    const out = {
      main: single(mains),
      lectures: toItems(lectures.filter(x => !mains.includes(x)), p),
      commentaries: toItems(commentaries.filter(x => !mains.includes(x) && !alts.includes(x)), p),
      alts: [...single(alts.filter(x => altSet.has(x))), ...toItems(alts.filter(x => !altSet.has(x)), p)],
    };
    return out.main.length || out.lectures.length || out.commentaries.length || out.alts.length ? out : null;
  }

  return {
    entries,
    problems,
    /** 給前端的 [[常用名稱, 本經路徑…]]（首頁與側欄比對用）。 */
    publicNames: () => entries.map(e => [e.main, ...e.names]),
    /** 查詢字串（整句）正好是常用名稱：回本經路徑，不然空陣列。 */
    mainsFor: q => (nameMap.get(key(q)) || []).slice(),
    relatedFor,
  };
}

/** 本經排到經名相符的最前面並標 main；不在相符清單裡（檔名沒有搜尋的字）就補進去。 */
function pinMains(hits, mains, limit = 50) {
  if (!mains || !mains.length) return hits;
  const strip = f => String(f).replace(/\.md$/i, '');
  const pinned = mains.map(p => ({ file: `${p}.md`, fileName: baseName(p), main: true }));
  return [...pinned, ...hits.filter(h => !mains.includes(strip(h.file)))].slice(0, limit);
}

module.exports = { DEFAULT_TEXT, MAX_TEXT, parse, build, pinMains };
