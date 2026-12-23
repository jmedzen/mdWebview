'use strict';
/**
 * @file lib/section-index.js — 章節索引（大檔分塊用）
 *
 * 原 server.js §11：每篇經文的標題／行號索引（大檔虛擬捲動、科判跳轉），
 * 記憶體 LRU、二進位磁碟快取（section-index-cache.bin）、去抖寫盤。詳見 ARCHITECTURE.md §4.1。
 * 原封不動從 server.js 搬出（2026-12）。server.js 啟動時以 create(deps) 建立一次，
 * 需要的 server.js 工具從 deps 傳進來；server.js 留同名轉接函式，呼叫端不用改。
 */
const fs = require('fs');
const path = require('path');

function create(deps) {
  const { INDEX_DIR, Logger, executeIndexJob, invalidateDailyWordCache } = deps;

// ── §11 Document Section Index Engine ─────────────────────────
const LARGE_FILE_MIN_BYTES = 1024 * 1024; // files >= 1MB: 搜尋索引按條目切 unit（見 server.js 建索引）
// 閱讀頁「大檔快速模式」（分塊虛擬渲染）的門檻。2026-12 性能審計第 3 項：過去與上面同為 1 MB，
// 256 KB～1 MB 的經（全庫約 1,000 篇）走全文渲染，中低階手機打開時整頁凍住 2～4 秒
// （830 KB 的〈0-索引〉4.3 秒）；1 MB 以上走分塊反而最多卡 0.5 秒。搜尋索引的切法不受影響。
// 前端 app.js LARGE_FILE_MIN_BYTES 要與這個值相同。
const VIRTUAL_MIN_BYTES = 256 * 1024;
const SECTION_INDEX_CACHE_BIN = path.join(INDEX_DIR, 'section-index-cache.bin');
const DICT_SECTION_INDEX_CACHE_BIN = path.join(INDEX_DIR, 'dict-section-index-cache.bin');
const SECTION_INDEX_MAGIC = 0x53455833; // "SEX3" (v3: groups carry lineStart)
const SECTION_INDEX_MAX_CACHE = 20;     // hot in-memory LRU size (keeps reads cheap)
// Upper bound for the on-disk mirror. Must comfortably exceed the number of
// large files in the vault (currently ~321) so a full scan can persist every
// index it builds instead of only the 20 that happen to be in the LRU.
const SECTION_INDEX_DISK_MAX = 5000;
// Coalesces bursts of index builds into a single write. Without this, every
// rebuilt index rewrote the entire cache file (hundreds of writes / 100+ MB per
// full scan). Also absorbs bulk upload/edit storms. Overridable so tests do not
// have to wait 20s per assertion.
const SECTION_INDEX_SAVE_DEBOUNCE_MS = Number(process.env.SECTION_INDEX_SAVE_DEBOUNCE_MS) || 20000;

const sectionIndexCache = new Map();    // relPath -> section index object (LRU, insertion order)
const dictSectionIndexCache = new Map(); // dict: relPath -> section index (unbounded; only a few dict files)
// Mirror of every index ever built (bounded by SECTION_INDEX_DISK_MAX), decoupled
// from the 20-entry read LRU so the bin file can persist the whole vault rather
// than a snapshot of the least-recently-used hot set. Entries share object
// references with the LRU, so the extra memory is just the index objects.
const sectionIndexDiskCache = new Map();
const sectionIndexPromises = new Map(); // relPath -> Promise (dedupe concurrent builds)
let sectionIndexBinLoaded = false;
let dictSectionIndexBinLoaded = false;
let sectionJobSeq = 0;

/**
 * Observability counters for the three-tier section-index cache.
 *
 * Historically the cache emitted no evidence at all: a vault-wide read storm
 * looked identical to a cold rebuild in the logs, so "is the cache working?"
 * was unanswerable without instrumentation. These counters make each tier
 * explicit and are surfaced on the "Saved section-index cache" INFO line and
 * via /api/admin/status.
 *
 * `lruHit`     - served from the 20-entry hot read LRU.
 * `mirrorHit`  - served from the persistent disk mirror (bin already loaded).
 * `build`      - had to run the worker scan (the slow path).
 * `evictions`  - entries dropped from the read LRU because it exceeded its cap.
 */
const sectionIndexMetrics = {
  lruHit: 0,
  mirrorHit: 0,
  build: 0,
  evictions: 0,
};

/**
 * Per-file cache tracing, OFF by default.
 *
 * A full vault scan reads ~280 large files, so logging every tier decision
 * would flood the 600-entry ring buffer and evict unrelated diagnostics — the
 * exact flooding problem v3.7.9 fixed. The totals are always reported on the
 * "Saved section-index cache" INFO line and via /api/admin/status; set
 * SECTION_INDEX_TRACE=1 only when per-file detail is genuinely needed.
 */
const SECTION_INDEX_TRACE = process.env.SECTION_INDEX_TRACE === '1';

/**
 * Emits a per-file cache trace line when SECTION_INDEX_TRACE=1.
 * @param {string} msg
 * @returns {void}
 */
function traceSectionIndex(msg) {
  if (SECTION_INDEX_TRACE) Logger.debug('Index', msg);
}

/**
 * Stores a freshly built/loaded section index in BOTH the persistent disk mirror
 * and the small read LRU.
 *
 * The mirror is written first so that a full vault scan can persist every index
 * it builds (bounded by SECTION_INDEX_DISK_MAX). The read LRU is then refreshed
 * so the hottest 20 stay instantly available. Both maps hold the SAME object
 * reference, so the extra cost is only the index objects themselves.
 *
 * @param {string} relPath - vault-relative path (dict entries use a `dict:` prefix)
 * @param {Object} idx     - section index object (entries, groups, size, mtimeMs, ...)
 */
function setSectionIndex(relPath, idx) {
  // Mirror to the persistent store first (unbounded-ish; trimmed by disk max).
  if (sectionIndexDiskCache.has(relPath)) sectionIndexDiskCache.delete(relPath);
  sectionIndexDiskCache.set(relPath, idx);
  while (sectionIndexDiskCache.size > SECTION_INDEX_DISK_MAX) {
    const oldest = sectionIndexDiskCache.keys().next().value;
    sectionIndexDiskCache.delete(oldest);
  }

  if (sectionIndexCache.has(relPath)) sectionIndexCache.delete(relPath);
  sectionIndexCache.set(relPath, idx);
  while (sectionIndexCache.size > SECTION_INDEX_MAX_CACHE) {
    const oldest = sectionIndexCache.keys().next().value;
    sectionIndexCache.delete(oldest);
    sectionIndexMetrics.evictions++;
  }
}

/**
 * Evicts one section index from both the read LRU and the persistent mirror.
 * Used when a watched file changes or is deleted, so a stale index is neither
 * served nor written back into the bin file. Callers should then schedule a save.
 *
 * @param {string} relPath - vault-relative path
 */
function deleteSectionIndex(relPath) {
  sectionIndexCache.delete(relPath);
  sectionIndexDiskCache.delete(relPath);
}

function invalidateSectionIndexes() {
  sectionIndexCache.clear();
  sectionIndexDiskCache.clear();
  sectionIndexBinLoaded = false;
}

function invalidateDictSectionIndexes() {
  dictSectionIndexCache.clear();
  dictSectionIndexBinLoaded = false;
  invalidateDailyWordCache();
}

/**
 * Builds a section index for one file in a transient worker_thread.
 * Section scanning is IO-bound, so files are parallelized across workers by the
 * caller (one worker per file), never within a single file.
 */
/**
 * Builds a section index for one file using the persistent IndexWorkerPool.
 * Section scanning is offloaded to the pool, avoiding per-file OS thread spawning.
 */
function buildSectionIndex(relPath, fullPath) {
  return executeIndexJob("section", { fullPath });
}

/**
 * 取得指定檔案的 Section Index（三層快取策略）：
 *   1. 記憶體快取（LRU，依 size + mtime 驗證有效性）
 *   2. 磁碟二進位快取（.bin 檔案，啟動時批量載入）
 *   3. 以 Worker Thread 即時掃描建立（最慢路徑）
 *
 * 辭典檔案使用獨立的無邊界快取（dictSectionIndexCache），
 * 避免其大型索引被保管庫的 20 條目 LRU 淘汰。
 *
 * @param {string}         fullPath - 檔案的絕對路徑
 * @param {fs.Stats}       stat     - 檔案的 stat 物件（用於 size/mtime 快取驗證）
 * @param {string}         relPath  - 相對路徑（辭典檔案以 'dict:' 前綴標識）
 * @returns {Promise<Object>}        Section Index 物件，包含 entries、groups 等欄位
 */
async function getSectionIndex(fullPath, stat, relPath) {
  // Dictionary files use a separate, unbounded cache + dedicated bin so their
  // (large) section indexes are never evicted by the vault's 20-entry LRU.
  const isDict = relPath.startsWith('dict:');
  const cache = isDict ? dictSectionIndexCache : sectionIndexCache;

  // 1. In-memory (validate against current size/mtime)
  const cached = cache.get(relPath);
  if (cached && cached.size === stat.size && cached.mtimeMs === stat.mtimeMs) {
    if (!isDict) setSectionIndex(relPath, cached); // refresh LRU order
    if (!isDict) {
      sectionIndexMetrics.lruHit++;
      traceSectionIndex(`Section-index LRU hit: "${relPath}" (LRU ${sectionIndexCache.size}/${SECTION_INDEX_MAX_CACHE}, mirror ${sectionIndexDiskCache.size})`);
    }
    return cached;
  }

  // 2. Binary disk cache (load all once)
  const binPath = isDict ? DICT_SECTION_INDEX_CACHE_BIN : SECTION_INDEX_CACHE_BIN;
  const binLoaded = isDict ? dictSectionIndexBinLoaded : sectionIndexBinLoaded;
  if (!binLoaded) {
    try {
      const all = await loadAllSectionIndexesFromBinAsync(binPath);
      for (const idx of all) {
        if (isDict) dictSectionIndexCache.set(idx.relPath, idx);
        else setSectionIndex(idx.relPath, idx);
      }
      if (isDict) dictSectionIndexBinLoaded = true;
      else sectionIndexBinLoaded = true;
      Logger.info('Index', `Section-index ${isDict ? 'dictionary' : 'vault'} bin loaded: ${all.length} entr${all.length === 1 ? 'y' : 'ies'} (LRU ${isDict ? dictSectionIndexCache.size : sectionIndexCache.size}/${isDict ? '∞' : SECTION_INDEX_MAX_CACHE}, mirror ${isDict ? dictSectionIndexCache.size : sectionIndexDiskCache.size})`);
    } catch (err) {
      if (err.code !== 'ENOENT') Logger.warn('Index', `Section-index ${isDict ? 'dictionary' : 'vault'} cache unreadable, entries will be rebuilt: ${err.message}`);
    }
  }

  // 2b. Consult the persistent mirror. For the vault the bin file holds every
  // persisted index while the read LRU retains only the hottest 20, so this
  // lookup must NOT be limited to the first call — otherwise indexes loaded from
  // disk would be evicted from the LRU and rebuilt, defeating the cache.
  // (Dictionary files use one unbounded map for both roles, already checked in
  // step 1, so only the vault needs the extra lookup.)
  if (!isDict) {
    const mirrored = sectionIndexDiskCache.get(relPath);
    if (mirrored && mirrored.size === stat.size && mirrored.mtimeMs === stat.mtimeMs) {
      setSectionIndex(relPath, mirrored); // promote into the read LRU
      sectionIndexMetrics.mirrorHit++;
      traceSectionIndex(`Section-index MIRROR hit (LRU evicted): "${relPath}" (LRU ${sectionIndexCache.size}/${SECTION_INDEX_MAX_CACHE}, mirror ${sectionIndexDiskCache.size})`);
      return mirrored;
    }
  }

  // 3. Build (dedupe concurrent builds for the same file)
  const existing = sectionIndexPromises.get(relPath);
  if (existing) return existing;

  const promise = (async () => {
    const buildStart = Date.now();
    const result = await buildSectionIndex(relPath, fullPath);
    const idx = {
      relPath,
      fullPath,
      size: stat.size,
      mtimeMs: stat.mtimeMs,
      entryLevel: result.entryLevel,
      preambleLineCount: result.preambleLineCount,
      totalLines: result.totalLines,
      totalBytes: result.totalBytes,
      entries: result.entries,
      groups: result.groups,
    };
    if (isDict) dictSectionIndexCache.set(relPath, idx);
    else setSectionIndex(relPath, idx);
    sectionIndexPromises.delete(relPath);

    if (!isDict) {
      sectionIndexMetrics.build++;
      traceSectionIndex(`Section-index MISS, built via worker: "${relPath}" in ${Date.now() - buildStart}ms (LRU ${sectionIndexCache.size}/${SECTION_INDEX_MAX_CACHE}, mirror ${sectionIndexDiskCache.size})`);
    }

    // Persist to disk asynchronously in the background
    if (isDict) saveDictSectionIndexBinAsync();
    else saveSectionIndexBinAsync();

    return idx;
  })().catch((err) => {
    sectionIndexPromises.delete(relPath);
    throw err;
  });

  sectionIndexPromises.set(relPath, promise);
  return promise;
}

/**
 * Aggregate binary format (one file, one section each):
 *   magic u32 | fileCount u32 | per-file records...
 * Per-file record:
 *   relPathLen u16 + relPath | size u32 | mtimeMs f64 | entryLevel u8 |
 *   preambleLineCount u32 | totalLines u32 | totalBytes u32 |
 *   entryCount u32 | groupCount u32 |
 *   entries: [ headwordLen u16 + headword | offset u32 | len u32 | lineStart u32 | lineEnd u32 | groupIdx i16 ]
 *   groups:  [ headwordLen u16 + headword | level u8 | lineStart u32 | firstEntry u32 | lastEntry u32 ]
 */
async function loadAllSectionIndexesFromBinAsync(binPath = SECTION_INDEX_CACHE_BIN) {
  const result = [];
  if (!fs.existsSync(binPath)) return result;
  const buf = await fs.promises.readFile(binPath);
  if (buf.length < 8) return result;
  let pos = 0;
  if (buf.readUInt32BE(pos) !== SECTION_INDEX_MAGIC) return result;
  pos += 4;
  const fileCount = buf.readUInt32BE(pos); pos += 4;
  if (fileCount > 50000 || pos + fileCount * 35 > buf.length) return result;

  for (let f = 0; f < fileCount; f++) {
    if (pos + 2 > buf.length) break;
    const relLen = buf.readUInt16BE(pos); pos += 2;
    if (pos + relLen + 33 > buf.length) break;
    const relPath = buf.toString('utf-8', pos, pos + relLen); pos += relLen;
    const size = buf.readUInt32BE(pos); pos += 4;
    const mtimeMs = buf.readDoubleBE(pos); pos += 8;
    const entryLevel = buf.readUInt8(pos); pos += 1;
    const preambleLineCount = buf.readUInt32BE(pos); pos += 4;
    const totalLines = buf.readUInt32BE(pos); pos += 4;
    const totalBytes = buf.readUInt32BE(pos); pos += 4;
    const entryCount = buf.readUInt32BE(pos); pos += 4;
    const groupCount = buf.readUInt32BE(pos); pos += 4;

    if (entryCount > 1000000 || pos + entryCount * 20 > buf.length) break;
    const entries = new Array(entryCount);
    let entryOk = true;
    for (let i = 0; i < entryCount; i++) {
      if (pos + 2 > buf.length) { entryOk = false; break; }
      const hLen = buf.readUInt16BE(pos); pos += 2;
      if (pos + hLen + 18 > buf.length) { entryOk = false; break; }
      const headword = buf.toString('utf-8', pos, pos + hLen); pos += hLen;
      const offset = buf.readUInt32BE(pos); pos += 4;
      const len = buf.readUInt32BE(pos); pos += 4;
      const lineStart = buf.readUInt32BE(pos); pos += 4;
      const lineEnd = buf.readUInt32BE(pos); pos += 4;
      const groupIdx = buf.readInt16BE(pos); pos += 2;
      const level = (groupIdx >= 1 && groupIdx <= 6) ? groupIdx : 1;
      entries[i] = { headword, offset, len, lineStart, lineEnd, groupIdx, level };
    }
    if (!entryOk) break;

    if (groupCount > 500000 || pos + groupCount * 15 > buf.length) break;
    const groups = new Array(groupCount);
    let groupOk = true;
    for (let i = 0; i < groupCount; i++) {
      if (pos + 2 > buf.length) { groupOk = false; break; }
      const hLen = buf.readUInt16BE(pos); pos += 2;
      if (pos + hLen + 13 > buf.length) { groupOk = false; break; }
      const headword = buf.toString('utf-8', pos, pos + hLen); pos += hLen;
      const level = buf.readUInt8(pos); pos += 1;
      const lineStart = buf.readUInt32BE(pos); pos += 4;
      const firstEntry = buf.readUInt32BE(pos); pos += 4;
      const lastEntry = buf.readUInt32BE(pos); pos += 4;
      groups[i] = { headword, level, lineStart, firstEntry, lastEntry };
    }
    if (!groupOk) break;

    result.push({ relPath, size, mtimeMs, entryLevel, preambleLineCount, totalLines, totalBytes, entries, groups });
  }
  return result;
}

// Serializes section-index disk saves. Building several large-file indexes in
// quick succession triggers concurrent saves, and each writer reuses the same
// `.tmp` path — one writer's `rename` consumes it, leaving the other's rename
// failing with ENOENT. Chaining them makes writes strictly sequential.
let sectionIndexSaveChain = Promise.resolve();

// Pending debounce timers per cache kind ('vault' | 'dict').
const sectionIndexSaveTimers = new Map();
const sectionIndexSavePending = new Map();

/**
 * Schedules a debounced persist of a section-index cache.
 *
 * Rebuilding 300+ indexes used to trigger 300+ whole-file rewrites (each
 * serializing the entire cache), totalling 100+ MB of redundant I/O per full
 * scan. Coalescing into a single write after a quiet period turns that into one
 * write, and also absorbs bulk upload/edit storms.
 *
 * @param {string} kind - 'vault' or 'dict'
 */
function scheduleSectionIndexSave(kind) {
  sectionIndexSavePending.set(kind, true);
  if (sectionIndexSaveTimers.has(kind)) clearTimeout(sectionIndexSaveTimers.get(kind));
  const timer = setTimeout(() => {
    sectionIndexSaveTimers.delete(kind);
    flushSectionIndexSave(kind).catch(() => {});
  }, SECTION_INDEX_SAVE_DEBOUNCE_MS);
  if (typeof timer.unref === 'function') timer.unref();
  sectionIndexSaveTimers.set(kind, timer);
}

/**
 * Performs the actual (serialized) write for one cache kind, if one is pending.
 * @param {string} kind - 'vault' or 'dict'
 */
async function flushSectionIndexSave(kind) {
  if (!sectionIndexSavePending.get(kind)) return sectionIndexSaveChain;
  sectionIndexSavePending.set(kind, false);
  if (sectionIndexSaveTimers.has(kind)) {
    clearTimeout(sectionIndexSaveTimers.get(kind));
    sectionIndexSaveTimers.delete(kind);
  }

  if (kind === 'dict') {
    sectionIndexSaveChain = sectionIndexSaveChain.then(
      () => doSaveSectionIndexBin(dictSectionIndexCache, DICT_SECTION_INDEX_CACHE_BIN, 'dict-section-index')
    );
  } else {
    sectionIndexSaveChain = sectionIndexSaveChain.then(
      () => doSaveSectionIndexBin(sectionIndexDiskCache, SECTION_INDEX_CACHE_BIN, 'section-index')
    );
  }
  return sectionIndexSaveChain;
}

/**
 * Writes out any pending section-index caches immediately (used on shutdown so
 * a debounced save is never lost when the process exits).
 */
async function flushAllSectionIndexSaves() {
  await flushSectionIndexSave('vault');
  await flushSectionIndexSave('dict');
}

async function saveSectionIndexBinAsync() {
  scheduleSectionIndexSave('vault');
  return sectionIndexSaveChain;
}

async function saveDictSectionIndexBinAsync() {
  scheduleSectionIndexSave('dict');
  return sectionIndexSaveChain;
}

async function doSaveSectionIndexBin(cache, binPath, label) {
  try {
    const saveStart = Date.now();
    const files = Array.from(cache.values());
    if (files.length === 0) return;

    fs.mkdirSync(INDEX_DIR, { recursive: true });

    let totalBytes = 4 + 4; // magic + fileCount
    for (const idx of files) {
      totalBytes += 2 + Buffer.byteLength(idx.relPath) + 4 + 8 + 1 + 4 + 4 + 4 + 4 + 4;
      for (const e of idx.entries) totalBytes += 2 + Buffer.byteLength(e.headword) + 4 + 4 + 4 + 4 + 2;
      for (const g of idx.groups) totalBytes += 2 + Buffer.byteLength(g.headword) + 1 + 4 + 4 + 4;
    }

    const buf = Buffer.allocUnsafe(totalBytes);
    let pos = 0;
    buf.writeUInt32BE(SECTION_INDEX_MAGIC, pos); pos += 4;
    buf.writeUInt32BE(files.length, pos); pos += 4;

    for (const idx of files) {
      const relB = Buffer.from(idx.relPath);
      buf.writeUInt16BE(relB.length, pos); pos += 2;
      relB.copy(buf, pos); pos += relB.length;
      buf.writeUInt32BE(idx.size, pos); pos += 4;
      buf.writeDoubleBE(idx.mtimeMs, pos); pos += 8;
      buf.writeUInt8(idx.entryLevel, pos); pos += 1;
      buf.writeUInt32BE(idx.preambleLineCount, pos); pos += 4;
      buf.writeUInt32BE(idx.totalLines, pos); pos += 4;
      buf.writeUInt32BE(idx.totalBytes, pos); pos += 4;
      buf.writeUInt32BE(idx.entries.length, pos); pos += 4;
      buf.writeUInt32BE(idx.groups.length, pos); pos += 4;

      for (const e of idx.entries) {
        const hB = Buffer.from(e.headword);
        buf.writeUInt16BE(hB.length, pos); pos += 2;
        hB.copy(buf, pos); pos += hB.length;
        buf.writeUInt32BE(e.offset, pos); pos += 4;
        buf.writeUInt32BE(e.len, pos); pos += 4;
        buf.writeUInt32BE(e.lineStart, pos); pos += 4;
        buf.writeUInt32BE(e.lineEnd, pos); pos += 4;
        const gIdx = e.level || e.groupIdx || 1;
        buf.writeInt16BE(gIdx, pos); pos += 2;
      }
      for (const g of idx.groups) {
        const hB = Buffer.from(g.headword);
        buf.writeUInt16BE(hB.length, pos); pos += 2;
        hB.copy(buf, pos); pos += hB.length;
        buf.writeUInt8(g.level, pos); pos += 1;
        buf.writeUInt32BE(g.lineStart || 0, pos); pos += 4;
        buf.writeUInt32BE(g.firstEntry, pos); pos += 4;
        buf.writeUInt32BE(g.lastEntry, pos); pos += 4;
      }
    }

    const tmpFile = binPath + '.tmp';
    await fs.promises.writeFile(tmpFile, buf);
    try {
      await fs.promises.rename(tmpFile, binPath);
    } catch (err) {
      // Defense-in-depth: if the target already exists (e.g. a stray concurrent
      // save), the cache is effectively committed — ignore the ENOENT rather than
      // logging a spurious error. Any other error is real and rethrown.
      if (err.code === 'ENOENT' && fs.existsSync(binPath)) {
        // no-op: another writer already committed an equivalent file
      } else {
        throw err;
      }
    }
    // INFO is safe here because writes are debounced: a full scan that used to
    // emit hundreds of lines now collapses into a single one per quiet period,
    // so this stays visible for diagnostics without flooding the 600-entry
    // log buffer. Failures below stay at ERROR.
    // The vault line also carries the cumulative three-tier cache counters, so a
    // single grep answers "is the LRU working?" without polling the admin API.
    const stats = label === 'section-index'
      ? ` | cache: LRU ${sectionIndexMetrics.lruHit} hit (${sectionIndexCache.size}/${SECTION_INDEX_MAX_CACHE} entries), mirror ${sectionIndexMetrics.mirrorHit} hit (${sectionIndexDiskCache.size} entries), build ${sectionIndexMetrics.build}, evict ${sectionIndexMetrics.evictions}`
      : '';
    Logger.info('Index', `Saved ${label} cache (${(buf.length / 1024 / 1024).toFixed(2)} MB, ${files.length} file(s)) in ${Date.now() - saveStart}ms${stats}`);
  } catch (err) {
    Logger.error('Index', `Failed to save ${label} cache`, err);
  }
}

  return {
    deleteSectionIndex,
    invalidateSectionIndexes,
    invalidateDictSectionIndexes,
    buildSectionIndex,
    getSectionIndex,
    scheduleSectionIndexSave,
    flushAllSectionIndexSaves,
    LARGE_FILE_MIN_BYTES,
    VIRTUAL_MIN_BYTES,
    SECTION_INDEX_MAX_CACHE,
    SECTION_INDEX_DISK_MAX,
    sectionIndexCache,
    dictSectionIndexCache,
    sectionIndexDiskCache,
    sectionIndexMetrics,
    get sectionIndexBinLoaded() { return sectionIndexBinLoaded; }
  };
}

module.exports = { create };
