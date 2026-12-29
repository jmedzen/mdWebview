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
 * 日誌不記搜尋的字，也不記檔名。
 */
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { buildInWorkers } = require('./index-build');
const { serializeIndex, parseIndex } = require('./bigram-store');
const { unitsFromSections } = require('./index-units');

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
  let failed = null;    // { sig, at }：同一份內容建失敗，一分鐘內不再試

  function signature(files) {
    const h = crypto.createHash('sha256').update('internal-v1\n');
    for (const f of [...files].sort((a, b) => (a.relPath < b.relPath ? -1 : 1))) h.update(`${f.fullPath}\0${f.size}\0${f.mtime}\n`);
    return h.digest('hex');
  }

  async function unitsForFile(f) {
    if (f.size >= largeFileBytes) {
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

  async function build(files, sig) {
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
      if (!building && (index || fs.existsSync(file))) { index = null; fs.rmSync(file, { force: true }); }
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
    if (!tasks) tasks = files.map(whole);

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
