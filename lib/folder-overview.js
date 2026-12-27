'use strict';
/**
 * lib/folder-overview.js — 資料夾總覽（沒有手作總目錄的資料夾，自動列出整個資料夾的經目）
 *
 *   - 資料夾短連結 <網站>/D<14 碼>：14 碼＝資料夾路徑（相對經文根目錄，NFC）的 cyrb53，
 *     和單篇經文的 /F<14 碼> 同一套雜湊（lib/share-link.js），伺服器用經文清單推出所有資料夾反查。
 *   - 手作總目錄的檔名判斷（isIndexName）：app.js 的 folderIndexName() 必須逐字相同，
 *     tests/test-folder-overview.test.js 會把兩邊拿出來對照。
 *   - 右側預覽的摘要（parseBrief）：譯者／作者一行、卷數、前幾個標題、開頭一段。
 */

const shareLink = require('./share-link');
const blockIds = require('../block-ids.js');

const DIR_RE = /^\/D([0-9a-f]{14})\/?$/i;

/** 解析 /D0cc8f84595a4c9 → { code }；不符回 null。 */
function parseDirPath(pathname) {
  const m = DIR_RE.exec(String(pathname || ''));
  return m ? { code: m[1].toLowerCase() } : null;
}

/** 資料夾路徑 → 14 碼（與 /F 同一套雜湊）。 */
function dirCode(relDir) {
  return shareLink.pathCode(String(relDir || '').replace(/\/+$/, ''));
}

const dirIndexCache = new WeakMap();

/** 經文清單 [{ relPath }] → Map<碼, 資料夾路徑>（每一層上層資料夾都算）。同一份清單只算一次。 */
function dirIndexFor(files) {
  let idx = dirIndexCache.get(files);
  if (!idx) {
    idx = new Map();
    const seen = new Set();
    for (const f of files) {
      if (!f || !f.relPath) continue;
      const parts = String(f.relPath).normalize('NFC').split('/');
      parts.pop();
      let acc = '';
      for (const p of parts) {
        acc = acc ? `${acc}/${p}` : p;
        if (seen.has(acc)) continue;
        seen.add(acc);
        const code = dirCode(acc);
        if (!idx.has(code) || acc < idx.get(code)) idx.set(code, acc);
      }
    }
    dirIndexCache.set(files, idx);
  }
  return idx;
}

/** 反查：碼 → 資料夾路徑；找不到回 null。 */
function resolveDir(files, code) {
  return dirIndexFor(files).get(String(code || '').toLowerCase()) || null;
}

/**
 * 這個檔名（不含 .md）是不是手作的資料夾總目錄。
 * 例：0法華經_總目錄、智禪攝論_總目錄、《解深密經》0目錄、唯識二十論00筆記目錄、藏要目錄。
 * 經名本身含「目錄」的不算：T2171《青龍寺求法目錄》、B0194《中華大藏經總目錄》、001. 《空海大師全集》《御請來目錄》。
 */
function isIndexName(name) {
  const n = String(name || '').replace(/(?:\.md|\.page\.html)$/i, '').normalize('NFC').trim();
  if (!n) return false;
  const outside = n.replace(/《[^》]*》/g, ''); // 書名號裡的是經名（B0194《中華大藏經總目錄》是一部經）
  if (/總目錄/.test(outside)) return true;
  if (/0+(筆記)?目錄$/.test(outside)) return true;
  return /^[^《》0-9A-Za-z][^《》]*目錄$/.test(n);
}

/**
 * 檔名（不含 .md）→ { code, title }：T0001《長阿含經》→ T0001／長阿含經；057 三自性論 → 057／三自性論。
 * app.js 的 folderParseName() 必須逐字相同（測試對照）。
 */
function parseName(name) {
  const n = String(name || '').replace(/(?:\.md|\.page\.html)$/i, '').trim();
  let m = /^([A-Za-z]*\d+[A-Za-z]?)\s*《(.+?)》(.*)$/.exec(n);
  if (m) return { code: m[1], title: (m[2] + m[3]).trim() };
  m = /^(\d+)[.\s]\s*(.+)$/.exec(n);
  if (m) return { code: m[1], title: m[2].trim() };
  return { code: '', title: n };
}

const BYLINE_RE = /(譯|述|撰|造|集|說|記|註|注|疏|編|著|講|錄|作|輯)$/;

/** 去掉 Markdown 標記與 CBETA 行首的註解，回純文字。 */
function plain(line) {
  return String(line)
    .replace(/\[\[([^\]|]*)\|([^\]]*)\]\]/g, '$2')
    .replace(/\[\[([^\]]*)\]\]/g, '$1')
    .replace(/\[([^\]]*)\]\([^)]*\)/g, '$1')
    .replace(/<[^>]+>/g, '')
    .replace(/[*_`~]+/g, '')
    .replace(/^>\s*/, '')
    .trim();
}

/**
 * 經文 Markdown → 預覽摘要。
 * @param {string} md
 * @param {{maxHeadings?:number, excerptLen?:number}} [opts]
 * @returns {{ byline:string, juan:number, headings:{t:string,l:number,line:number}[], headingCount:number, excerpt:string, chars:number }}
 */
function parseBrief(md, opts = {}) {
  const maxHeadings = opts.maxHeadings || 12;
  const excerptLen = opts.excerptLen || 120;
  let text = String(md || '');
  let author = '';
  let lineOffset = 0; // frontmatter 佔掉的行數：標題的行號要對到原檔（openFile 的 line）
  // frontmatter：author 欄就是作者
  if (/^---\r?\n/.test(text)) {
    const end = text.indexOf('\n---', 4);
    if (end > 0) {
      const fm = text.slice(4, end);
      const m = /^author:\s*["']?(.+?)["']?\s*$/m.exec(fm);
      if (m) author = m[1].trim();
      const cut = text.indexOf('\n', end + 1) + 1;
      lineOffset = text.slice(0, cut).split('\n').length - 1;
      text = text.slice(cut);
    }
  }
  const lines = text.split(/\r?\n/);
  const headings = [];
  let headingCount = 0;
  let juan = 0;
  let byline = '';
  let transLine = ''; // 「……譯」優先（序文作者「釋僧肇述」排在譯者之前）
  let excerpt = '';
  let chars = 0;
  let firstHeadingSeen = false;
  for (let i = 0; i < lines.length; i++) {
    const raw = lines[i];
    const line = raw.trim();
    if (!line) continue;
    if (line.startsWith('//')) continue; // CBETA 檔頭
    const h = /^(#{1,6})\s+(.+?)\s*#*$/.exec(line);
    if (h) {
      const t = plain(h[2]);
      const level = h[1].length;
      if (level === 1 && !firstHeadingSeen) { firstHeadingSeen = true; continue; } // 檔名標題
      firstHeadingSeen = true;
      headingCount++;
      if (/卷第?[一二三四五六七八九十百千〇零0-9]+/.test(t) && /卷/.test(t)) juan++;
      if (headings.length < maxHeadings) headings.push({ t, l: level, line: i + 1 + lineOffset });
      continue;
    }
    const p = plain(blockIds.stripLine(line));
    if (!p) continue;
    chars += p.length;
    if (i < 400 && p.length <= 40 && BYLINE_RE.test(p) && !/[，。；：！？「」]/.test(p) && !/^No\./.test(p)) {
      if (!transLine && /譯$/.test(p)) transLine = p;
      if (!byline) byline = p;
      continue;
    }
    if (!excerpt && p.length >= 24 && !/^No\.\s*\d/.test(p) && !/^[-=|]+$/.test(p)) {
      excerpt = p.length > excerptLen ? p.slice(0, excerptLen) + '……' : p;
    }
  }
  // 計字：已讀完全部行；只計正文（不含標題與檔頭）
  return { byline: author || transLine || byline, juan, headings, headingCount, excerpt, chars };
}

module.exports = { parseName, parseDirPath, dirCode, dirIndexFor, resolveDir, isIndexName, parseBrief };
