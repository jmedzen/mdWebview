'use strict';
/**
 * @file lib/dict-index.js — 辭典索引與辭典 API
 *
 * 原 server.js §13：辭典 Bigram 索引（建立、二進位快取、資料夾監視）與
 * /api/dict-headwords、/api/dict-files、/api/dict-search、/api/dict-event。
 * 原封不動從 server.js 搬出（2026-12）。server.js 啟動時以 create(deps) 建立一次，
 * 需要的 server.js 工具從 deps 傳進來；server.js 留同名轉接函式，呼叫端不用改。
 */
const crypto = require('crypto');
const fs = require('fs');
const os = require('os');
const path = require('path');
const v8 = require('v8');
const { unitsFromSections } = require('./index-units');
const { filesWithAllTerms } = require('./search-empty');
const searchGuard = require('./search-guard');
const quietLog = require('./quiet-log');

function create(deps) {
  const { ChunkedBinaryWriter, INDEX_DIR, Logger, SECURITY_HEADERS, config, dictSectionIndexCache, getDictionaryPath, getSectionIndex, indexCandidates, invalidateDailyWordCache, invalidateDictSectionIndexes, isIndexRelevantChange, isVariantSearch, readBodyOr413, runIndexWorkerPool, sendCompressed, sendJSON, watchTreeRecursive } = deps;

// ── §13 Dictionary Bigram Index & API ─────────────────────────
// Separate from the vault `searchIndex`: dictionaries live in their own root
// (config.settings.dictionaryPath), are entry-level (one unit per headword), and
// are served by `/api/dict-headwords` + `/api/dict-search` only — never mixed into
// the main vault search or its disk cache.
const DICT_INDEX_CACHE_BIN = path.join(INDEX_DIR, 'dict-index-cache.bin');

let dictIndex = {
  ready: false,
  building: false,
  dictSig: null,
  fileList: [],       // [{ id, relPath:'dict:*.md', name:'*.md', fullPath }]
  fileMap: new Map(), // relPath -> fileId
  units: [],          // unitId -> { fileId, entryIndex, headword, byteOffset, byteLength, lineStart }
  bigrams: new Map(),
};
const DICT_INDEX_DEBOUNCE_MS = 20000; // 20 秒延遲防抖，避免大量檔案異動時 CPU 卡死
let activeDictIndexBuildId = 0;
let dictWatcher = null;
let dictWatcherDebounceTimer = null;
let dictWatcherChangeCount = 0;

// Note: getDictionaryPath is imported from lib/config.js


// Lists `.md` files directly inside the dictionary root (flat, non-recursive).
function cleanHeadword(hw) {
  return String(hw || '').replace(/^【/, '').replace(/】$/, '').trim();
}

const DICT_HEADING_RE = /^(#{1,6})\s+(.*)$/;

// Fallback entry counter: scans a dictionary file's headings directly when its
// section index is unavailable (e.g. index build failed in a fresh container).
// Counts the deepest heading level — the entry level per scanSections() in
// index-worker.js — and only non-empty headwords, matching the count that
// handleDictHeadwords reports from a built index. Ensures 辭典選擇 never shows 0.
async function scanDictEntryCount(fullPath) {
  let headings = [];
  try {
    const text = await fs.promises.readFile(fullPath, 'utf-8');
    for (const line of text.split('\n')) {
      const m = DICT_HEADING_RE.exec(line);
      if (!m) continue;
      headings.push({ depth: m[1].length, clean: !!cleanHeadword(m[2]) });
    }
  } catch (_) {
    return 0;
  }
  if (headings.length === 0) return 0;
  let entryLevel = 0;
  for (const h of headings) if (h.depth > entryLevel) entryLevel = h.depth;
  let count = 0;
  for (const h of headings) if (h.depth === entryLevel && h.clean) count++;
  return count;
}

async function scanDictFiles() {
  const root = getDictionaryPath();
  if (!root) return [];
  let entries;
  try {
    entries = await fs.promises.readdir(root, { withFileTypes: true });
  } catch (err) {
    quietLog.warn('DictIndex', `Dictionary folder ${root} could not be read`, err);
    return [];
  }
  const files = [];
  for (const entry of entries) {
    if (entry.name.startsWith('.') || !entry.isFile() || !entry.name.endsWith('.md')) continue;
    const fullPath = path.join(root, entry.name);
    let size = 0;
    try { size = fs.statSync(fullPath).size; } catch (_) {}
    files.push({ relPath: 'dict:' + entry.name, name: entry.name, fullPath, size });
  }
  files.sort((a, b) => a.relPath.localeCompare(b.relPath));
  return files;
}

// Fingerprint of the dictionary folder (path + size + mtime) so the disk cache
// is only reused when the dictionary files are byte-for-byte unchanged.
async function computeDictSignature(files) {
  const hash = crypto.createHash('md5');
  hash.update(`count:${files.length}\n`);
  for (const f of files) {
    let mtime = '';
    try { mtime = String((await fs.promises.stat(f.fullPath)).mtimeMs); } catch (_) {}
    hash.update(`${f.relPath}\n${f.size}\n${mtime}\n`);
  }
  return hash.digest('hex');
}

async function loadDictIndexFromBinCacheAsync(expectedDictSig) {
  try {
    if (!fs.existsSync(DICT_INDEX_CACHE_BIN)) return false;
    const loadStart = Date.now();
    const binBuf = await fs.promises.readFile(DICT_INDEX_CACHE_BIN);
    if (binBuf.length < 10) return false;

    let readPos = 0;
    const magic = binBuf.readUInt32BE(readPos); readPos += 4;
    // v5 (BGX7/BGX8): punctuation + whitespace + newline transparent bigrams (loose search mode, v4.12.1)
    // v6 (DGX9/DGXA): 每部辭典第一個詞條之前的內容也進索引（lib/index-units.js）；舊檔不用，重建一次
    if (magic !== 0x44475839 && magic !== 0x44475841) return false;
    const isUint16Format = (magic === 0x44475839);

    const sigLen = binBuf.readUInt16BE(readPos); readPos += 2;
    const dictSig = binBuf.toString('utf-8', readPos, readPos + sigLen); readPos += sigLen;
    if (dictSig !== expectedDictSig) return false;

    const fileCount = binBuf.readUInt32BE(readPos); readPos += 4;
    const unitCount = binBuf.readUInt32BE(readPos); readPos += 4;
    const bigramCount = binBuf.readUInt32BE(readPos); readPos += 4;

    if (fileCount > 500000 || readPos + fileCount * 10 > binBuf.length) return false;
    if (unitCount > 5000000 || readPos + unitCount * 22 > binBuf.length) return false;
    if (bigramCount > 5000000 || readPos + bigramCount * 5 > binBuf.length) return false;

    const fileList = new Array(fileCount);
    const fileMap = new Map();
    for (let i = 0; i < fileCount; i++) {
      const id = binBuf.readUInt32BE(readPos); readPos += 4;
      const relLen = binBuf.readUInt16BE(readPos); readPos += 2;
      const relPath = binBuf.toString('utf-8', readPos, readPos + relLen); readPos += relLen;
      const nameLen = binBuf.readUInt16BE(readPos); readPos += 2;
      const name = binBuf.toString('utf-8', readPos, readPos + nameLen); readPos += nameLen;
      const fullLen = binBuf.readUInt16BE(readPos); readPos += 2;
      const fullPath = binBuf.toString('utf-8', readPos, readPos + fullLen); readPos += fullLen;
      const fileObj = { id, relPath, name, fullPath };
      fileList[i] = fileObj;
      fileMap.set(relPath, id);
    }

    const units = new Array(unitCount);
    for (let i = 0; i < unitCount; i++) {
      const unitId = binBuf.readUInt32BE(readPos); readPos += 4;
      const fileId = binBuf.readUInt32BE(readPos); readPos += 4;
      const entryIndex = binBuf.readInt32BE(readPos); readPos += 4;
      const headwordLen = binBuf.readUInt16BE(readPos); readPos += 2;
      const headword = binBuf.toString('utf-8', readPos, readPos + headwordLen); readPos += headwordLen;
      const byteOffset = binBuf.readUInt32BE(readPos); readPos += 4;
      const byteLength = binBuf.readUInt32BE(readPos); readPos += 4;
      const lineStart = binBuf.readUInt32BE(readPos); readPos += 4;
      units[unitId] = { unitId, fileId, entryIndex, headword, byteOffset, byteLength, lineStart };
    }

    const bigrams = new Map();
    for (let i = 0; i < bigramCount; i++) {
      const bgLen = binBuf.readUInt8(readPos); readPos += 1;
      const bgStr = binBuf.toString('utf-8', readPos, readPos + bgLen); readPos += bgLen;
      const count = binBuf.readUInt32BE(readPos); readPos += 4;
      if (count === 1) {
        const singleId = isUint16Format ? binBuf.readUInt16BE(readPos) : binBuf.readUInt32BE(readPos);
        readPos += isUint16Format ? 2 : 4;
        bigrams.set(bgStr, singleId);
      } else {
        const arr = isUint16Format ? new Uint16Array(count) : new Uint32Array(count);
        if (isUint16Format) {
          for (let j = 0; j < count; j++) { arr[j] = binBuf.readUInt16BE(readPos); readPos += 2; }
        } else {
          for (let j = 0; j < count; j++) { arr[j] = binBuf.readUInt32BE(readPos); readPos += 4; }
        }
        bigrams.set(bgStr, arr);
      }
    }

    let createdAt = null;
    try {
      const stat = await fs.promises.stat(DICT_INDEX_CACHE_BIN);
      createdAt = stat.mtime ? stat.mtime.toISOString() : null;
    } catch (_) {}

    dictIndex = { ready: true, building: false, dictSig: expectedDictSig, createdAt, fileList, fileMap, units, bigrams };
    const dictLoadRssGb = (process.memoryUsage().rss / (1024 * 1024 * 1024)).toFixed(2);
    Logger.info('DictIndex', `Loaded dictionary index from disk cache: ${fileCount} files, ${unitCount} units, ${bigrams.size} bigrams (RSS: ${dictLoadRssGb} GB) in ${Date.now() - loadStart}ms`);
    if (global.gc) global.gc();
    return true;
  } catch (err) {
    Logger.warn('DictIndex', 'Failed to read dictionary index cache', err);
    return false;
  }
}

async function saveDictIndexBinCacheAsync(dictSig, fileList, units, bigrams) {
  const tmpCacheFile = DICT_INDEX_CACHE_BIN + '.tmp';
  try {
    const saveStart = Date.now();
    await fs.promises.mkdir(INDEX_DIR, { recursive: true });
    const useUint16 = units.length < 65536;
    // v5 (BGX7/BGX8): punctuation + whitespace + newline transparent bigrams (loose search mode, v4.12.1)
    const magic = useUint16 ? 0x44475839 : 0x44475841;

    const writer = new ChunkedBinaryWriter(tmpCacheFile, 1024 * 1024);

    await writer.writeUInt32BE(magic);
    const sigBuf = Buffer.from(dictSig || '');
    await writer.writeUInt16BE(sigBuf.length);
    await writer.writeBuffer(sigBuf);

    await writer.writeUInt32BE(fileList.length);
    await writer.writeUInt32BE(units.length);
    await writer.writeUInt32BE(bigrams.size);

    for (const f of fileList) {
      await writer.writeUInt32BE(f.id);
      const relB = Buffer.from(f.relPath);
      await writer.writeUInt16BE(relB.length);
      await writer.writeBuffer(relB);
      const nameB = Buffer.from(f.name);
      await writer.writeUInt16BE(nameB.length);
      await writer.writeBuffer(nameB);
      const fullB = Buffer.from(f.fullPath);
      await writer.writeUInt16BE(fullB.length);
      await writer.writeBuffer(fullB);
    }

    for (const u of units) {
      await writer.writeUInt32BE(u.unitId);
      await writer.writeUInt32BE(u.fileId);
      await writer.writeInt32BE(u.entryIndex);
      const hwB = Buffer.from(u.headword || '');
      await writer.writeUInt16BE(hwB.length);
      await writer.writeBuffer(hwB);
      await writer.writeUInt32BE(u.byteOffset);
      await writer.writeUInt32BE(u.byteLength);
      await writer.writeUInt32BE(u.lineStart);
    }

    for (const [bg, val] of bigrams.entries()) {
      const bgB = Buffer.from(bg);
      const isSingle = typeof val === 'number';
      const count = isSingle ? 1 : val.length;
      await writer.writeUInt8(bgB.length);
      await writer.writeBuffer(bgB);
      await writer.writeUInt32BE(count);
      if (useUint16) {
        if (isSingle) {
          await writer.writeUInt16BE(val);
        } else {
          for (let j = 0; j < count; j++) {
            await writer.writeUInt16BE(val[j]);
          }
        }
      } else {
        if (isSingle) {
          await writer.writeUInt32BE(val);
        } else {
          for (let j = 0; j < count; j++) {
            await writer.writeUInt32BE(val[j]);
          }
        }
      }
    }

    await writer.close();

    await fs.promises.rename(tmpCacheFile, DICT_INDEX_CACHE_BIN);
    const sizeMb = (writer.totalBytes / (1024 * 1024)).toFixed(1);
    const rssGb = (process.memoryUsage().rss / (1024 * 1024 * 1024)).toFixed(2);
    Logger.info('DictIndex', `Saved dictionary index cache (${sizeMb} MB, ${units.length} units, RSS ${rssGb} GB) in ${Date.now() - saveStart}ms`);
  } catch (err) {
    try { await fs.promises.unlink(tmpCacheFile); } catch (_) {}
    Logger.error('DictIndex', 'Failed to save dictionary index cache', err);
  }
}

/**
 * 非同步建立/重建辭典專用的 Bigram 雙字元倒排索引。
 * 辭典索引與全庫主索引完全分離，使用獨立的快取路徑（.dict.bin）與 buildId 機制。
 *
 * 流程與 buildSearchIndexAsync 相同但針對辭典檔案：
 *   1. 掃描辭典目錄（dictRoot），計算辭典簽章（dictSig）
 *   2. 若 dictSig 未變且非強制重建，直接回傳（跳過重建）
 *   3. 嘗試從磁碟 .bin 快取載入（loadDictIndexFromBinCacheAsync）
 *   4. 快取無效則透過 Worker Thread Pool 全量分詞建立
 *   5. 完成後非同步觸發 warmDictSectionIndexes() 預熱 section index
 *
 * @param {boolean} [forceRebuild=false] - 是否強制忽略磁碟快取全量重建
 * @returns {Promise<void>}
 */
let dictIndexRebuildPending = false;

async function buildDictIndexAsync(forceRebuild = false) {
  if (dictIndex.building) {
    if (forceRebuild) dictIndexRebuildPending = true;
    return;
  }

  const buildId = ++activeDictIndexBuildId;
  dictIndex.building = true;
  const indexStart = Date.now();

  try {
    const heapLimitMb = Math.round(v8.getHeapStatistics().heap_size_limit / (1024 * 1024));
    const startRssMb = Math.round(process.memoryUsage().rss / (1024 * 1024));
    Logger.info('DictIndex', `Starting dictionary index build #${buildId} (Heap limit: ${heapLimitMb} MB, Current RSS: ${startRssMb} MB)...`);

    const files = await scanDictFiles();
    if (buildId !== activeDictIndexBuildId) return;
    const dictSig = await computeDictSignature(files);

    if (dictIndex.ready && dictIndex.dictSig === dictSig && !forceRebuild) {
      dictIndex.building = false;
      return;
    }

    if (files.length === 0) {
      dictIndex = { ready: false, building: false, dictSig: null, fileList: [], fileMap: new Map(), units: [], bigrams: new Map() };
      return;
    }

    if (!forceRebuild) {
      const loaded = await loadDictIndexFromBinCacheAsync(dictSig);
      if (buildId !== activeDictIndexBuildId) return;
      if (loaded) { dictIndex.building = false; return; }
    }

    // One unit per entry (dictionaries are entry-level; whole-file fallback only
    // if a section index can't be built for a small dictionary file).
    const fileList = [];
    const fileMap = new Map();
    const units = [];
    let unitSeq = 0;

    for (let fIdx = 0; fIdx < files.length; fIdx++) {
      if (buildId !== activeDictIndexBuildId) return;
      const file = files[fIdx];
      const fileId = fIdx;
      fileList[fileId] = { id: fileId, relPath: file.relPath, name: file.name, fullPath: file.fullPath };
      fileMap.set(file.relPath, fileId);

      let idx = null;
      try {
        const stat = await fs.promises.stat(file.fullPath);
        idx = await getSectionIndex(file.fullPath, stat, file.relPath);
      } catch (err) { Logger.warn('DictIndex', `Entries of "${file.relPath}" could not be read; it is left out of the index: ${err.message}`); }
      if (idx && idx.entries && idx.entries.length > 0) {
        for (const u of unitsFromSections(idx)) units.push(Object.assign({ unitId: unitSeq++, fileId }, u));
        continue;
      }
      units.push({ unitId: unitSeq++, fileId, entryIndex: -1, headword: '', byteOffset: 0, byteLength: file.size || 0, lineStart: 1 });
    }

    const byFile = new Map();
    for (const u of units) {
      const fullPath = fileList[u.fileId].fullPath;
      let g = byFile.get(fullPath);
      if (!g) { g = { fullPath, units: [] }; byFile.set(fullPath, g); }
      g.units.push({ unitId: u.unitId, byteOffset: u.byteOffset, byteLength: u.byteLength });
    }
    const tasks = Array.from(byFile.values());

    const bigrams = new Map();
    const concurrency = Math.max(1, Math.min(os.cpus().length - 1, 8));

    await runIndexWorkerPool(tasks,
      (task) => ({ type: 'index-build-file', payload: { fullPath: task.fullPath, units: task.units } }),
      (result) => {
        for (const r of result.results) {
          for (const bg of r.bigrams) {
            let list = bigrams.get(bg);
            if (!list) { list = []; bigrams.set(bg, list); }
            list.push(r.unitId);
          }
        }
      },
      concurrency,
      () => buildId !== activeDictIndexBuildId); // 喊停後不再派新檔案

    if (buildId !== activeDictIndexBuildId) return;

    // Compact posting lists in-place
    const useUint16 = units.length < 65536;
    for (const [bg, list] of bigrams.entries()) {
      if (list.length === 1) bigrams.set(bg, list[0]);
      else { list.sort((a, b) => a - b); bigrams.set(bg, useUint16 ? new Uint16Array(list) : new Uint32Array(list)); }
    }

    dictIndex = {
      ready: true,
      building: false,
      dictSig,
      createdAt: new Date().toISOString(),
      fileList,
      fileMap,
      units,
      bigrams
    };

    const dictRssGb = (process.memoryUsage().rss / (1024 * 1024 * 1024)).toFixed(2);
    Logger.info('DictIndex', `Dictionary full-text index built for ${fileList.length} files / ${units.length} entries (${bigrams.size} unique 2-grams, RSS: ${dictRssGb} GB) in ${Date.now() - indexStart}ms`);
    if (global.gc) global.gc();

    await saveDictIndexBinCacheAsync(dictSig, fileList, units, bigrams);
    if (global.gc) global.gc();
  } catch (err) {
    if (err instanceof RangeError) {
      Logger.error('DictIndex', `[Build #${buildId}] Out of memory / RangeError during dictionary index build (RSS: ${(process.memoryUsage().rss / (1024 * 1024 * 1024)).toFixed(2)} GB).`, err);
    } else {
      Logger.error('DictIndex', 'Failed to build dictionary index', err);
    }
  } finally {
    if (buildId === activeDictIndexBuildId) {
      dictIndex.building = false;
    }
    if (dictIndexRebuildPending) {
      dictIndexRebuildPending = false;
      buildDictIndexAsync(true).catch(() => {});
    }
  }
}

function invalidateDictIndex() {
  activeDictIndexBuildId++;
  dictIndex.ready = false;
  dictIndex.building = false;
  invalidateDailyWordCache();
}

/**
 * Builds the section index for every dictionary file in the background so the
 * first dictionary open is warm even after a restart. buildDictIndexAsync can
 * short-circuit after loading the bigram bin without ever building a section
 * index (server.js:2758-2761), which leaves the first click paying a full
 * 23MB scan; this closes that gap. Fire-and-forget — never blocks boot.
 */
async function warmDictSectionIndexes() {
  try {
    const files = await scanDictFiles();
    for (const f of files) {
      const stat = await fs.promises.stat(f.fullPath);
      await getSectionIndex(f.fullPath, stat, f.relPath);
    }
  } catch (err) { Logger.warn('DictIndex', `Warming dictionary entries failed: ${err.message}`); }
}

function setupDictWatcher() {
  if (dictWatcher) return;
  const root = getDictionaryPath();
  if (!root || !fs.existsSync(root)) return;
  try {
    dictWatcher = watchTreeRecursive(root, (eventType, filename) => {
      if (filename && (filename.startsWith('.') || filename.includes('/.'))) return;
      if (!isIndexRelevantChange(root, eventType, filename)) return;
      invalidateDictIndex();
      if (filename) {
        const dictKey = `dict:${filename}`;
        if (dictSectionIndexCache.has(dictKey)) {
          dictSectionIndexCache.delete(dictKey);
        } else {
          for (const k of dictSectionIndexCache.keys()) {
            if (k === dictKey || k.endsWith('/' + filename)) {
              dictSectionIndexCache.delete(k);
            }
          }
        }
      } else {
        invalidateDictSectionIndexes();
      }

      // 立即中止任何正在進行中的舊辭典索引建置，釋放 CPU
      activeDictIndexBuildId++;
      dictIndex.building = false;

      // 第一次檔案異動事件發生時絕不立即執行重建，必須等待完整 20 秒沉降期
      dictWatcherChangeCount++;
      const isFirstEvent = !dictWatcherDebounceTimer;
      if (dictWatcherDebounceTimer) {
        clearTimeout(dictWatcherDebounceTimer);
      }
      if (isFirstEvent) {
        Logger.info('DictIndex', `Dictionary file changed [#${dictWatcherChangeCount}]: "${filename || 'unknown'}" (${eventType}). Aborting active build & waiting ${DICT_INDEX_DEBOUNCE_MS / 1000}s debounce before index rebuild...`);
      } else {
        Logger.info('DictIndex', `Dictionary file changed [#${dictWatcherChangeCount}]: "${filename || 'unknown'}" (${eventType}). Resetting countdown, waiting another ${DICT_INDEX_DEBOUNCE_MS / 1000}s...`);
      }
      dictWatcherDebounceTimer = setTimeout(() => {
        const totalChanges = dictWatcherChangeCount;
        dictWatcherDebounceTimer = null;
        dictWatcherChangeCount = 0;
        Logger.info('DictIndex', `Dictionary files quiet for ${DICT_INDEX_DEBOUNCE_MS / 1000}s (accumulated ${totalChanges} change events). Starting Dictionary Index build...`);
        buildDictIndexAsync(true).catch(() => {});
      }, DICT_INDEX_DEBOUNCE_MS);
    });
  } catch (err) {
    Logger.error('DictIndex', 'Error setting up dictionary watcher', err);
  }
}

function resetDictWatcher() {
  if (dictWatcherDebounceTimer) { clearTimeout(dictWatcherDebounceTimer); dictWatcherDebounceTimer = null; }
  dictWatcherChangeCount = 0;
  if (dictWatcher) { try { dictWatcher.close(); } catch (_) {} dictWatcher = null; }
  invalidateDictIndex();
  invalidateDictSectionIndexes();
}

// ── API: Dictionary Headwords (client-side prefix/fuzzy index) ────────────
/**
 * 傳回所有辭典詞條索引（GET /api/dict/headwords），供前端在本地執行前綴搜尋。
 * 包含每個辭典檔案的名稱、詞條清單與詞條數量，並附加 ETag 支援 304 Not Modified。
 * 若辭典索引尚未就緒則等待建立完成後再回傳。
 *
 * @param {http.IncomingMessage} req - HTTP 請求物件（可含 If-None-Match 標頭）
 * @param {http.ServerResponse}  res - HTTP 回應物件
 */
async function handleDictHeadwords(req, res) {
  try {
    setupDictWatcher();
    const files = await scanDictFiles();
    if (files.length === 0) {
      return sendJSON(res, 200, { files: [], entries: [] });
    }

    // Compute per-file entry counts (cached section index, or a direct scan).
    const fileList = files.map(f => ({ path: f.relPath, name: f.name.replace(/\.md$/, ''), size: f.size, entryCount: 0 }));
    const perFileIdx = new Array(files.length).fill(null);
    const perFileMtime = new Array(files.length).fill('');
    for (let fi = 0; fi < files.length; fi++) {
      const f = files[fi];
      let stat = null;
      try { stat = await fs.promises.stat(f.fullPath); perFileMtime[fi] = String(stat.mtimeMs); } catch (_) {}
      let idx = null;
      try {
        if (stat) idx = await getSectionIndex(f.fullPath, stat, f.relPath);
      } catch (err) { quietLog.warn('Dict', `Headwords of "${f.relPath}" could not be read`, err); }
      perFileIdx[fi] = idx;
      if (idx && idx.entries && idx.entries.length > 0) {
        for (const e of idx.entries) {
          if (cleanHeadword(e.headword)) fileList[fi].entryCount++;
        }
      } else {
        // Section index unavailable — fall back to a direct heading scan so the
        // entry count reflects the file contents instead of showing 0.
        fileList[fi].entryCount = await scanDictEntryCount(f.fullPath);
      }
    }

    // ETag folds the entry counts in, so a client that cached a `0` count before
    // the section index finished building is invalidated on the next poll instead
    // of being served a stale 304 forever (the old ETag only keyed on size+mtime).
    const etagParts = files.map((f, fi) => `${f.relPath}:${f.size}:${perFileMtime[fi]}:${fileList[fi].entryCount}`);
    const etag = `W/"${crypto.createHash('md5').update(etagParts.join('|')).digest('hex')}"`;
    if (req.headers['if-none-match'] === etag) {
      res.writeHead(304, Object.assign({ 'ETag': etag, 'Cache-Control': 'no-cache' }, SECURITY_HEADERS));
      return res.end();
    }

    // Build the headword entries array from the already-loaded section indexes.
    const entries = [];
    for (let fi = 0; fi < files.length; fi++) {
      const idx = perFileIdx[fi];
      if (!idx || !idx.entries) continue;
      for (let ei = 0; ei < idx.entries.length; ei++) {
        const e = idx.entries[ei];
        const clean = cleanHeadword(e.headword);
        if (!clean) continue;
        entries.push([fi, ei, e.lineStart, clean]);
      }
    }

    const headers = Object.assign({ 'ETag': etag, 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-cache' }, SECURITY_HEADERS);
    sendCompressed(req, res, 200, headers, Buffer.from(JSON.stringify({ files: fileList, entries }), 'utf-8'));
  } catch (err) {
    Logger.error('Dict', 'Failed to list dictionary headwords', err);
    sendJSON(res, 500, { error: 'Failed to list dictionary headwords' });
  }
}

// ── API: Dictionary Files (lightweight list for Admin UI) ────────────────
async function handleDictFiles(req, res) {
  try {
    const root = getDictionaryPath();
    const enabled = config.settings.dictionaryEnabled === true && !!root;
    if (!enabled) {
      return sendJSON(res, 200, { enabled: false, files: [] });
    }
    const files = await scanDictFiles();
    const result = files.map(f => ({
      name: f.name.replace(/\.md$/, ''),
      fileName: f.name,
      relPath: f.relPath,
      size: f.size
    }));
    return sendJSON(res, 200, {
      enabled: true,
      files: result
    });
  } catch (err) {
    Logger.error('Dict', 'Failed to list dict files', err);
    sendJSON(res, 500, { error: 'Failed to list dictionary files' });
  }
}

// ── API: Dictionary Full-text Search ──────────────────────────────────────
/**
 * 在辭典獨立 Bigram 索引中執行全文搜尋（GET /api/dict/search?q=...）。
 * 支援字組比對（簡繁變體，isVariantSearch）；結果依檔案路徑與行號排序。
 *
 * 分頁採游標制（cursor pagination）：每個辭典檔案每頁最多回傳
 * DICT_SEARCH_MAX_PER_FILE（1500）筆命中，避免常見詞（如「一切」）產生數萬筆
 * 結果而撐爆記憶體。`after` 帶入各檔案「已交付筆數」游標，
 * 伺服器只回傳該游標之後的下一頁，並以 `nextAfter` 給出累計後的新游標。
 * 用戶端把 `nextAfter` 原樣回傳為下一頁的 `after`（兩者鍵空間相同，皆為
 * `results[].file` 的 `dict:` relPath）；`done` 則帶入已走完的檔案清單，使其
 * 完全不參與掃描，避免對動輒數萬筆的辭典反覆重掃。
 *
 * @param {http.IncomingMessage} req   - HTTP 請求物件
 * @param {http.ServerResponse}  res   - HTTP 回應物件
 * @param {Object}               query - 查詢參數：
 *   - `q`     必要，查詢字串（空白分隔多詞）
 *   - `files` 可選，逗號分隔的辭典 relPath 限制
 *   - `variants` 可選，'1'/'true' 啟用字組比對（簡繁變體互相命中）；'0' 為字面比對
 *   - `s2t`   可選，舊參數，未帶 `variants` 時代表同一件事（兩者皆未帶時預設啟用）
 *   - `after` 可選，URL-encoded JSON，`dict:` relPath → 該檔已交付的命中數
 *   - `done`  可選，逗號分隔，已走完（可略過掃描）的 `dict:` relPath
 * @returns {Promise<void>} 以 JSON 回應：
 *   - `query`     查詢字串（使用者原文）
 *   - `variants`  是否以字組比對
 *   - `results`   本頁命中（每筆 {file,fileName,entryIndex,headword,line,snippet}）
 *   - `total`     本頁命中數（= results.length）
 *   - `capped`    本頁是否觸及每檔上限（向後相容的舊訊號）
 *   - `nextAfter` 本頁所有掃描檔案的累計游標，可直接作為下一頁的 `after`
 *   - `hasMore`   是否至少還有一個檔案有後續命中
 *   - `exhausted` 累計已走完的 relPath（用戶端可回傳為 `done`）
 *
 * `after` / `done` 皆防禦性解析：缺漏、格式錯誤或非有限數值一律視為「無」，
 * 永不因此回傳錯誤。未帶 `after` / `done` 時，回應除了新增的 `nextAfter`、
 * `hasMore`、`exhausted` 之外，與舊版完全一致（向後相容）。
 */
async function handleDictSearch(req, res, query) {
  // Cap full-text matches per selected dictionary. Without this, a common term
  // (e.g. 一切) yields tens of thousands of matches, and the unbounded `results`
  // array plus the client-side render balloon memory on repeated searches.
  const DICT_SEARCH_MAX_PER_FILE = 1500;
  const q = (query.q || '').trim();
  const variants = isVariantSearch(query);
  if (!q || q.length === 0) {
    return sendJSON(res, 400, { error: 'Missing query parameter' });
  }
  const terms = q.split(/\s+/).filter(Boolean);
  if (terms.length === 0) {
    return sendJSON(res, 400, { error: 'Missing query parameter' });
  }

  const tooBig = searchGuard.queryProblem(q, terms);
  if (tooBig) return sendJSON(res, 400, { error: tooBig, code: 'QUERY_TOO_LONG' });

  // Optional comma-separated list of `dict:` paths restricting the search.
  const filesParam = query.files ? String(query.files).split(',').map(s => s.trim()).filter(Boolean) : null;

  const maxProximityDist = Math.max(10, parseInt(config.settings.maxProximityDistance) || 150);
  let releaseScan = null;

  try {
    if (!dictIndex.ready && !dictIndex.building && !dictWatcherDebounceTimer) {
      buildDictIndexAsync().catch(() => {});
    }
    setupDictWatcher();

    const files = await scanDictFiles();
    if (files.length === 0) {
      return sendJSON(res, 200, { query: q, variants, results: [], total: 0, capped: false });
    }

    let fileSet = null;
    if (filesParam && filesParam.length > 0) fileSet = new Set(filesParam);

    const results = [];
    let candidateUnits = null;
    let maybeFiles = null; // 索引找不到同段落的候選時，只掃「各詞都出現過」的辭典（lib/search-empty.js）

    if (dictIndex.ready && terms.some(t => t.length >= 2) && dictIndex.units && dictIndex.units.length > 0) {
      const finalCandidates = indexCandidates(dictIndex.bigrams, terms, variants, t => t.length);

      if (finalCandidates && finalCandidates.length > 0) {
        candidateUnits = finalCandidates.map(uid => dictIndex.units[uid]).filter(Boolean);
        if (fileSet) {
          candidateUnits = candidateUnits.filter(u => fileSet.has(dictIndex.fileList[u.fileId].relPath));
        }
        if (candidateUnits.length === 0) candidateUnits = null;
      }
      if (finalCandidates && !candidateUnits && !dictIndex.building && !dictWatcherDebounceTimer) {
        maybeFiles = filesWithAllTerms(dictIndex, terms, t => indexCandidates(dictIndex.bigrams, [t], variants, x => x.length));
      }
    }

    let unitsToScan;
    if (candidateUnits && candidateUnits.length > 0) {
      unitsToScan = candidateUnits.map(u => {
        const f = dictIndex.fileList[u.fileId];
        return {
          unitId: u.unitId,
          file: f.relPath,
          fileName: f.name.replace(/\.md$/, ''),
          entryIndex: u.entryIndex,
          headword: u.headword,
          byteOffset: u.byteOffset,
          byteLength: u.byteLength,
          lineStart: u.lineStart,
          fullPath: f.fullPath,
        };
      });
    } else {
      // 逐檔讀整部辭典：同時太多就請稍後再試
      releaseScan = searchGuard.tryAcquireDictScan();
      if (!releaseScan) {
        res.setHeader('Retry-After', String(searchGuard.RETRY_AFTER_SEC));
        return sendJSON(res, 503, { error: '目前搜尋的人比較多，請幾秒後再試', code: 'SEARCH_BUSY', retryAfter: searchGuard.RETRY_AFTER_SEC });
      }
      const scanFiles = files.filter(f => (!fileSet || fileSet.has(f.relPath)) && (!maybeFiles || maybeFiles.has(f.relPath) || !dictIndex.fileMap.has(f.relPath)));
      unitsToScan = scanFiles.map(f => ({
        unitId: -1,
        file: f.relPath,
        fileName: f.name.replace(/\.md$/, ''),
        entryIndex: -1,
        headword: '',
        byteOffset: 0,
        byteLength: f.size || 0,
        lineStart: 1,
        fullPath: f.fullPath,
      }));
    }

    const byFile = new Map();
    for (const u of unitsToScan) {
      let g = byFile.get(u.fullPath);
      if (!g) { g = { fullPath: u.fullPath, units: [] }; byFile.set(u.fullPath, g); }
      g.units.push(u);
    }
    // Units are grouped around `fullPath`, but the public cursor/result identity is the
    // `dict:` relPath, so correlate the two up front (needed for both the cursor maps
    // and the exhausted-file filter below).
    const relPathByFullPath = new Map();
    for (const u of unitsToScan) relPathByFullPath.set(u.fullPath, u.file);

    // Cursor pagination: `after` is a URL-encoded JSON object mapping file path →
    // the number of matches already delivered for that file, e.g.
    // after={"dict:法相辭典.md":1500}. Keys are the same `relPath` values the API
    // returns in `results[].file` (and therefore the same keys as `nextAfter`), so a
    // client can echo `nextAfter` straight back as `after`. Parsed defensively —
    // anything missing, malformed, non-object, or non-finite is treated as page 1.
    let afterMap = {};
    if (query.after !== undefined && query.after !== null && query.after !== '') {
      try {
        const parsed = JSON.parse(String(query.after));
        if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
          for (const [k, v] of Object.entries(parsed)) {
            const n = Number(v);
            if (Number.isFinite(n) && n > 0) afterMap[k] = Math.floor(n);
          }
        }
      } catch (_) {
        afterMap = {};
      }
    }

    // `done` is a comma-separated list of relPaths the client has already walked to the
    // end (the union of the `exhausted` arrays it received on earlier pages). Such files
    // are removed from the scan entirely: re-scanning an exhausted file would count all
    // of its matches again and emit none, which for a 68k-hit dictionary means scanning
    // the whole 9MB file on every remaining page for nothing. Parsed defensively —
    // missing/malformed entries are ignored, and only paths belonging to this query's
    // file set are honoured so a client cannot make the response echo grow unbounded.
    const relPathSet = new Set(unitsToScan.map(u => u.file));
    const doneSet = new Set();
    if (query.done !== undefined && query.done !== null && query.done !== '') {
      for (const rawPart of String(query.done).split(',')) {
        let part = rawPart.trim();
        if (!part) continue;
        // The outer URL decode already happened, but tolerate a double-encoded value.
        if (part.includes('%')) {
          try { part = decodeURIComponent(part); } catch (_) { /* keep raw */ }
        }
        if (relPathSet.has(part)) doneSet.add(part);
      }
    }

    const scanTasks = Array.from(byFile.values())
      .filter(t => !doneSet.has(relPathByFullPath.get(t.fullPath)));
    const concurrency = Math.max(1, Math.min(os.cpus().length - 1, 8));

    const skipFor = (fullPath) => afterMap[relPathByFullPath.get(fullPath)] || 0;

    // Per-file pagination state for the files actually scanned this page. `skip` is the
    // page's starting cursor (needed to compute the next one); `truncated` means at least
    // one further match exists, i.e. the file is NOT yet exhausted.
    const pageStats = new Map();
    for (const t of scanTasks) {
      const relPath = relPathByFullPath.get(t.fullPath);
      pageStats.set(relPath, { skip: skipFor(t.fullPath), delivered: 0, truncated: false });
    }

    let hitCap = false;
    await runIndexWorkerPool(scanTasks,
      (task) => ({ type: 'search-scan', payload: { fullPath: task.fullPath, units: task.units, terms, maxProximityDist, maxPerFile: DICT_SEARCH_MAX_PER_FILE, variants, skip: skipFor(task.fullPath) } }),
      (result, task) => {
        const stat = pageStats.get(relPathByFullPath.get(task.fullPath));
        if (stat) {
          stat.delivered += result.matches.length;
          if (result.truncated) stat.truncated = true;
        }
        // Back-compat: keep the original "page reached the page size" signal for
        // workers/callers that predate `truncated`.
        if (result.matches.length >= DICT_SEARCH_MAX_PER_FILE) hitCap = true;
        if (result.truncated) hitCap = true;
        for (const m of result.matches) {
          results.push({ file: m.file, fileName: m.fileName, headword: m.headword, entryIndex: m.entryIndex, line: m.line, snippet: m.snippet });
        }
      },
      concurrency);

    results.sort((a, b) => (a.file === b.file ? a.line - b.line : a.file.localeCompare(b.file)));

    // nextAfter carries the new cumulative cursor for EVERY file scanned this page —
    // truncated or exhausted. Omitting an exhausted file would drop its cursor, and the
    // next request's `after` object would then have no key for it, making `skipFor`
    // return 0 and restart that file from its first match (a walk that never terminates).
    // Files already in `done` are not rescanned, so instead of recomputing their cursor
    // we carry the one the client sent forward — this keeps the cursor map total for
    // `after`-only clients that never send `done`.
    const nextAfter = {};
    let hasMore = false;
    const exhausted = new Set(doneSet);
    for (const [relPath, stat] of pageStats) {
      nextAfter[relPath] = stat.skip + stat.delivered;
      if (stat.truncated) hasMore = true;
      else exhausted.add(relPath);
    }
    for (const relPath of doneSet) {
      if (nextAfter[relPath] === undefined && afterMap[relPath] !== undefined) {
        nextAfter[relPath] = afterMap[relPath];
      }
    }

    sendJSON(res, 200, { query: q, variants, results, total: results.length, capped: hitCap, nextAfter, hasMore, exhausted: Array.from(exhausted) });
  } catch (err) {
    Logger.error('Dict', `Dictionary search failed for "${q}"`, err);
    sendJSON(res, 500, { error: 'Dictionary search failed' });
  } finally {
    if (releaseScan) releaseScan();
  }
}

// ── API: Dictionary Analytics Event (client-side beacon) ────────────────────
// Fire-and-forget endpoint for the client-side dictionary panel. Dictionary
// queries auto-search on every keystroke (no Enter), so we deliberately do NOT
// count a search when the query is typed or the full-text endpoint is hit.
// Instead a single result CLICK is the only event that counts, and it records
// both 辭典查詢 (the query string that produced the result) and 辭典點閱 (the
// headword that was opened). This keeps the search/lookup counts in lockstep
// with actual user intent rather than debounced keystrokes.
//   kind: 'lookup' → a result was clicked; payload carries { file, headword, query }
// Never blocks the caller; a malformed body simply yields an empty payload.
async function handleDictEvent(req, res) {
  let data = {};
  data = await readBodyOr413(req, res);
  if (data === null) return;
  const kind = String(data.kind || '').trim();
  const file = String(data.file || '').trim().slice(0, 500);
  const headword = String(data.headword || '').trim().slice(0, 300);
  const query = String(data.query || '').trim().slice(0, 500);

  if (kind === 'lookup') {
    if (!file && !headword) return sendJSON(res, 400, { error: 'Missing lookup target' });
    Logger.info('DictLookup', `Lookup: "${headword}" in ${file || '(unknown)'}`, req, { path: file || undefined, query: headword || undefined });
    if (query) {
      Logger.info('DictSearch', `Dictionary query: "${query}" (clicked)`, req, { query });
    }
    return sendJSON(res, 200, { ok: true });
  }
  return sendJSON(res, 400, { error: 'Unknown event kind' });
}

  return {
    cleanHeadword,
    scanDictFiles,
    loadDictIndexFromBinCacheAsync,
    saveDictIndexBinCacheAsync,
    buildDictIndexAsync,
    warmDictSectionIndexes,
    setupDictWatcher,
    resetDictWatcher,
    handleDictHeadwords,
    handleDictFiles,
    handleDictSearch,
    handleDictEvent,
    DICT_INDEX_CACHE_BIN,
    get dictIndex() { return dictIndex; }
  };
}

module.exports = { create };
