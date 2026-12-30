'use strict';
/**
 * @file lib/internal-search.js — 內部測試文章的全文索引與搜尋
 *
 * 和經論資料庫的索引完全分開：記憶體一份、磁碟一個檔（index/internal/search-index-cache.bin）。
 * 經論資料庫的搜尋不會讀到這個檔，這裡也不讀經論資料庫的索引。
 * 斷詞、檔案格式與比對都沿用現成模組（index-build、bigram-store、index-worker 的 search-scan）。
 *
 * 不另外監看資料夾：每次列目錄或搜尋時比一次「檔名＋大小＋修改時間」，不同就在背景重建。
 * 重建完成以前直接掃目前的檔案，所以剛改的字立刻搜得到，也不會搜到已刪除的檔。
 * 互動網頁（.page.html）先抽出純文字，放在 index/internal/pages/，索引與掃描都讀那一份；
 * 檔名是「路徑＋大小＋修改時間」的雜湊，改過或刪掉的舊檔會一起清掉。
 * 日誌不記搜尋的字，也不記檔名。
 */
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { buildInWorkers } = require('./index-build');
const { serializeIndex, parseIndex } = require('./bigram-store');
const { unitsFromSections } = require('./index-units');
const htmlPage = require('./html-page');

const FILE_NAME = 'search-index-cache.bin';
const MAX_PER_FILE = 50;
const MAX_RESULTS = 500;

/**
 * @param {object} deps dir（索引檔放哪）、Logger、getSectionIndex、largeFileBytes、indexCandidates、
 *   normalizeQuery、normalizeTerm、runIndexWorkerPool、queryProblem、maxProximity()
 */
function create(deps) {
  const { dir, Logger, getSectionIndex, largeFileBytes, indexCandidates, normalizeQuery, normalizeTerm, runIndexWorkerPool, queryProblem, maxProximity } = deps;
  const file = path.join(dir, FILE_NAME);
  let index = null;     // { vaultSig, fileList, units, bigrams, createdAt }
  let building = null;  // { sig, promise }
  const pagesDir = path.join(dir, 'pages');
  const texts = new Map(); // 互動網頁抽出的純文字：雜湊 → { file, size }
  let failed = null;    // { sig, at }：同一份內容建失敗，一分鐘內不再試

  function signature(files) {
    const h = crypto.createHash('sha256').update('internal-v2\n');
    for (const f of [...files].sort((a, b) => (a.relPath < b.relPath ? -1 : 1))) h.update(`${f.fullPath}\0${f.size}\0${f.mtime}\n`);
    return h.digest('hex');
  }

  const textKey = f => crypto.createHash('sha256').update(`${f.fullPath}\0${f.size}\0${f.mtime}`).digest('hex').slice(0, 32);

  async function pageTextFile(f) {
    const key = textKey(f);
    if (texts.has(key)) return texts.get(key);
    const out = path.join(pagesDir, `${key}.txt`);
    let size = await fs.promises.stat(out).then(st => st.size, () => -1);
    if (size < 0) {
      try {
        const text = f.size <= htmlPage.MAX_PAGE_BYTES ? htmlPage.pageText(await fs.promises.readFile(f.fullPath, 'utf8')) : '';
        const buf = Buffer.from(text, 'utf8');
        const tmp = `${out}.${crypto.randomBytes(4).toString('hex')}.tmp`;
        await fs.promises.mkdir(pagesDir, { recursive: true });
        await fs.promises.writeFile(tmp, buf, { mode: 0o600 });
        await fs.promises.rename(tmp, out);
        size = buf.length;
      } catch (err) {
        Logger.warn('Internal', `An internal page could not be prepared for search (${err.code || err.name})`);
        return { file: out, size: 0 }; // 這次當作沒有內文，不讓整個搜尋失敗
      }
    }
    texts.set(key, { file: out, size });
    return texts.get(key);
  }

  /** 要掃的檔：互動網頁換成抽出來的純文字，其他照原檔。 */
  async function readable(files) {
    const out = [];
    for (const f of files) {
      if (!f.page) { out.push(f); continue; }
      const t = await pageTextFile(f);
      out.push(Object.assign({}, f, { fullPath: t.file, size: t.size }));
    }
    return out;
  }

  /** 清掉已經改過或刪掉的互動網頁的純文字。 */
  async function dropOldTexts(files) {
    const keep = new Set(files.filter(f => f.page).map(textKey));
    for (const k of [...texts.keys()]) if (!keep.has(k)) texts.delete(k);
    const names = await fs.promises.readdir(pagesDir).catch(() => []);
    for (const n of names) if (n.endsWith('.txt') && !keep.has(n.slice(0, -4))) await fs.promises.unlink(path.join(pagesDir, n)).catch(() => {});
  }

  async function unitsForFile(f) {
    if (!f.page && f.size >= largeFileBytes) {
      try {
        const idx = await getSectionIndex(f.fullPath, await fs.promises.stat(f.fullPath), f.relPath);
        if (idx && idx.entries && idx.entries.length) return unitsFromSections(idx);
      } catch (err) { Logger.warn('Internal', `Sections of an internal article could not be read; indexed as one block (${err.code || err.name})`); }
    }
    return [{ entryIndex: -1, headword: '', byteOffset: 0, byteLength: f.size, lineStart: 1 }];
  }

  async function save(data) {
    const tmp = `${file}.tmp`;
    try {
      await fs.promises.mkdir(dir, { recursive: true });
      await fs.promises.writeFile(tmp, Buffer.concat(serializeIndex(data)), { mode: 0o600 });
      await fs.promises.rename(tmp, file);
    } catch (err) {
      await fs.promises.unlink(tmp).catch(() => {});
      Logger.error('Internal', 'Failed to save the internal search index', err);
    }
  }

  async function load(sig) {
    try {
      const parsed = parseIndex(await fs.promises.readFile(file), sig);
      if (!parsed || parsed.sigMismatch) return null;
      return Object.assign(parsed, { createdAt: (await fs.promises.stat(file)).mtime.toISOString() });
    } catch (_) { return null; }
  }

  async function build(sources, sig) {
    const files = await readable(sources);
    await dropOldTexts(sources);
    const cached = index ? null : await load(sig);
    if (cached) { index = cached; return; }
    const start = Date.now();
    const fileList = files.map((f, id) => ({ id, relPath: f.relPath, name: f.name, fullPath: f.fullPath }));
    const units = [];
    const tasks = [];
    for (let id = 0; id < files.length; id++) {
      const own = (await unitsForFile(files[id])).map((u, i) => Object.assign({ unitId: units.length + i, fileId: id }, u));
      for (const u of own) units.push(u);
      tasks.push({ fullPath: files[id].fullPath, units: own.map(({ unitId, byteOffset, byteLength }) => ({ unitId, byteOffset, byteLength })) });
    }
    const bigrams = await buildInWorkers(tasks, { threads: 1 });
    const next = { vaultSig: sig, fileList, units, bigrams, createdAt: new Date().toISOString() };
    await save(next);
    index = next;
    Logger.info('Internal', `Internal search index built: ${files.length} files, ${units.length} units in ${Date.now() - start}ms`);
  }

  /** 索引和目前的檔案一致就回索引；不一致回 null，並在背景重建。 */
  function ensure(files) {
    if (!files.length) {
      if (!building && (index || fs.existsSync(file))) { index = null; texts.clear(); fs.rmSync(file, { force: true }); fs.rmSync(pagesDir, { recursive: true, force: true }); }
      return null;
    }
    const sig = signature(files);
    if (index && index.vaultSig === sig) return index;
    if (building || (failed && failed.sig === sig && Date.now() - failed.at < 60000)) return null;
    const promise = build(files, sig).catch(err => {
      failed = { sig, at: Date.now() };
      Logger.error('Internal', 'Failed to build the internal search index', err);
    }).finally(() => { building = null; });
    building = { sig, promise };
    return null;
  }

  const fail = (status, error, code) => ({ status, body: { error, code } });

  /** @returns {Promise<{ status: number, body: object }>} 結果依處數多到少排，一篇一組 */
  async function search(files, query) {
    const q = normalizeQuery(query.q || '').trim();
    const loose = query.mode === 'loose';
    const variants = query.variants !== '0';
    let terms = q.split(/\s+/).filter(Boolean);
    if (!terms.length) return fail(400, 'Missing query parameter');
    const tooBig = queryProblem(q, terms);
    if (tooBig) return fail(400, tooBig, 'QUERY_TOO_LONG');
    if (loose) terms = terms.map(normalizeTerm).filter(Boolean);
    const out = { query: q, terms, variants, mode: loose ? 'loose' : 'strict', results: [], total: 0, capped: false };
    if (!terms.length || !files.length) return { status: 200, body: out };

    const idx = ensure(files);
    const whole = f => ({ fullPath: f.fullPath, units: [{ unitId: 0, file: f.relPath, fileName: f.name, entryIndex: -1, headword: '', byteOffset: 0, byteLength: f.size, lineStart: 1 }] });
    let tasks = null;
    const ids = idx ? indexCandidates(idx.bigrams, terms, variants, t => normalizeTerm(t).length) : null;
    if (ids && ids.length) {
      const byFile = new Map();
      for (const id of ids) {
        const u = idx.units[id];
        const f = idx.fileList[u.fileId];
        if (!byFile.has(f.fullPath)) byFile.set(f.fullPath, { fullPath: f.fullPath, units: [] });
        byFile.get(f.fullPath).units.push(Object.assign({ file: f.relPath, fileName: f.name }, u));
      }
      tasks = [...byFile.values()];
    } else if (ids && terms.length === 1) tasks = [];
    // 沒有索引、單一個字、或幾個詞不在同一段：直接掃目前的檔案（內部文章不多）
    if (!tasks) tasks = (await readable(files)).map(whole);

    const groups = [];
    await runIndexWorkerPool(tasks,
      t => ({ type: 'search-scan', payload: { fullPath: t.fullPath, units: t.units, terms, maxProximityDist: maxProximity(), maxPerFile: MAX_PER_FILE, ignorePunct: loose, variants } }),
      (r, t) => {
        if (!r.matches.length) return;
        groups.push({ path: t.units[0].file, name: t.units[0].fileName, more: !!r.truncated, matches: r.matches.map(m => ({ line: m.line, headword: m.headword || undefined, snippet: m.snippet })) });
      }, 2);
    groups.sort((a, b) => b.matches.length - a.matches.length || (a.path < b.path ? -1 : 1));
    for (const g of groups) {
      if (out.total >= MAX_RESULTS) { out.capped = true; break; }
      out.total += g.matches.length;
      if (g.more) out.capped = true;
      out.results.push(g);
    }
    return { status: 200, body: out };
  }

  const status = () => ({ file, ready: !!index, building: !!building, files: index ? index.fileList.length : 0, createdAt: index ? index.createdAt : null });
  /** 測試用：等背景的重建做完。 */
  const idle = () => (building ? building.promise : Promise.resolve());

  return { ensure, search, status, idle };
}

module.exports = { create, FILE_NAME };
