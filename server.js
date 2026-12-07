/**
 * @file server.js — mdWebview Backend Server
 *
 * 單一 Node.js HTTP 伺服器（無外部框架），提供：
 *   - SPA 首頁 SSR 注入（主題、字型、站名、公告、config）
 *   - 靜態資源服務（記憶體 LRU 快取 + ETag + Gzip）
 *   - Markdown Worker Thread Pool（SSR 爬蟲預渲染）
 *   - Bigram 雙字元倒排索引（全文搜尋 + 辭典搜尋）
 *   - 90 天持久化 Analytics Log + 7 天修剪排程
 *   - 使用者帳號（SQLite users.db、scrypt 密碼、cookie session、第三方登入）與後台管理 API
 *   - PWA 支援（動態 manifest.json、robots.txt、sitemap.xml）
 *
 * ── 段落索引（Section Map）────────────────────────────────────
 *   §0  Globals & Logging        System log buffer, bot detection, logger utility
 *   §1  Analytics & Log Pruning  90-day analytics store, 7-day pruning job
 *   §2  Worker Thread Pools      render-worker & persistent index-worker pools
 *   §3  Config & Symlink Defense loadConfig, saveConfig, symlink traversal check
 *   §4  Security Headers & SSR   CSP nonce, getIndexHtml() SSR injection
 *   §5  Compression & Helpers    sendCompressed (gzip), sendJSON
 *   §6  File Tree & Watcher      handleTree (/api/tree), fs.watch cache invalidation
 *   §7  SEO & Manifest           robots.txt, manifest.json, sitemap.xml
 *   §8  Crawler SSR              handleCrawlerSsr() pre-render for bots
 *   §9  File & Media Servers     handleFile (/api/file), handleMedia (/api/media)
 *   §10 Large-File Chunked API   handleSectionIndex, handleRender
 *   §11 Section Index Engine     getSectionIndex, binary disk cache (.bin)
 *                                (read LRU decoupled from persisted disk mirror;
 *                                 debounced writes; tier hit/miss counters
 *                                 exported as sectionIndexMetrics — see
 *                                 ARCHITECTURE.md §4.1)
 *   §12 Bigram Search Engine     buildSearchIndexAsync, binary cache, worker jobs
 *   §13 Dictionary Index & API   buildDictIndexAsync, handleDictHeadwords, handleDictSearch
 *                                (full-text search pages via after/done cursor params)
 *   §14 Search Handlers          handleSearch (/api/search), handleFileSearch, handlePageSearch
 *   §15 Static Asset Cache       serveStatic, LRU memory cache, ETag
 *   §16 Auth & Rate Limiting     PBKDF2 hash, session store, sliding window rate limiter
 *   §17 Analytics API            handleAnalytics, handleAnalyticsExport (CSV/JSON)
 *   §18 Daily Words & Suggest    Mulberry32 deterministic RNG, handleSuggestList
 *   §19 System Hardware Stats    getSystemHardwareStats, handleHardwareStats
 *   §19.5 Admin Maintenance      rebuild index/dict, password, path diagnostics,
 *                                sitemap rebuild, cache clear (all requireAdmin)
 *   §20 HTTP Server & Router     Main request dispatch & admin API routes
 *
 * ── 檔案內 §編號並非嚴格遞增 ───────────────────────────────────
 *   實際排列為 §6 → §7 → §8 → §9 → §10 → §14 → §12 → §11 → §13 → §15 → §18
 *   → §19，原因為 §11/§12/§13 是後來插入的大型引擎（章節索引、全文索引、
 *   辭典索引），為了避免搬動既有程式碼而就地插入。搜尋請用函式名，勿依
 *   編號位置推測。
 */

const http = require('http');
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const zlib = require('zlib');
const os = require('os');
const net = require('net');
const v8 = require('v8');
const { PackedBigrams, serializeIndex, parseIndex, MAGIC_PACKED } = require('./lib/bigram-store');
const { Worker } = require('worker_threads');
const { marked } = require('marked');  // Still needed for inline fallback
const searchVariants = require('./i18n/search-variants');
const { migrateLegacyIndexFiles } = require('./lib/index-dir');
const { isIndexRelevantChange } = require('./lib/watch-filter');
const kepan = require('./lib/kepan');

// ── Core Native Modules (Refactored to lib/) ───────────────────────────────
const {
  APP_ROOT, PORT, HOST, CONFIG_PATH, APP_VERSION, MAX_LOG_BUFFER,
  CRAWLER_UA_REGEX, LOG_DIR, INDEX_DIR, ANALYTICS_STORE_PATH, ANALYTICS_STORE_VERSION,
  MIME_TYPES, SECURITY_HEADERS,
  DEPLOY_TARGET, DEPLOY_TARGET_LABEL, IS_SINGLE_USER, IS_LOOPBACK_ONLY,
  PORT_SCAN, PORT_SCAN_RANGE, isUnknownDeployTarget
} = require('./lib/constants');

const {
  escapeXml, formatTimestampInTz, mulberry32, getCrawlerName,
  isCrawlerRequest, isBotEntry, extractAnalyticsPath, extractAnalyticsQuery,
  getRootRealpath, isRealPathWithinRoot, clearRealpathCache,
  flattenMarkdownFiles, getClientIP, getBaseUrl,
  safeDecodeURI, safeDecodeURIComponent,
  hasHiddenSegment, isMarkdownPath, isForbiddenContentRoot, parseByteRange
} = require('./lib/utils');

const {
  config, loadConfig, saveConfig, setupConfigWatcher, resetConfigWatcher,
  getMdRoot, deriveDictRoot, getDictionaryPath, invalidateMdRootMemo,
  isRealPathWithinMdRoot
} = require('./lib/config');

const {
  apiRateLimits, checkApiRateLimit, timingSafeCompare,
  verifySameOrigin, isAuthenticated, getAdminUser, readJSONBody,
  isLoopbackRequest, isAuthorizedAdmin, requireAdmin
} = require('./lib/auth');

const accounts = require('./lib/accounts');
const accountsDb = require('./lib/db');
const home = require('./lib/home');
const sutraQuotes = require('./lib/sutra-quotes');
const announceArticles = require('./lib/announcement-articles');
announceArticles.init(() => config.settings);
const shareCardServer = require('./lib/share-card-server');
const ShareCard = require('./share-card.js');
const shareQuotes = require('./lib/share-quotes');
const shareQr = require('./lib/share-qr');
const shareLink = require('./lib/share-link');
const folderOverview = require('./lib/folder-overview');
const folderCard = require('./lib/folder-card');
const ssrGuard = require('./lib/ssr-guard');
const shareStats = require('./lib/share-stats');
const tts = require('./lib/tts');
const listenCatalog = require('./lib/listen-catalog');
const { createLoadMetrics } = require('./lib/load-metrics');
const { analyticsWindow } = require('./lib/time-buckets');
// 網站需求熱度：每分鐘／每小時請求計數（不含個人資料），後台 /api/admin/load
const loadMetrics = createLoadMetrics({ filePath: process.env.LOAD_METRICS_PATH || path.join(LOG_DIR, 'load-metrics.json') });
loadMetrics.setTtsProbe(() => tts.queueStats());
tts.init({ resolveMdPath, listenCatalogFiles: () => listenCatalog.catalogJobEntries() }); // resolveMdPath 是下方的函式宣告（已提升）
listenCatalog.init({ loadDoc: tts.loadDoc, docSignature: tts.docSignature, ensureDocCacheCapacity: tts.ensureDocCacheCapacity, coverage: tts.coverage, readerEnabled: () => tts.getSettings().enabled === true });

const {
  workerPool, indexWorkerPool, initWorkerPool, initIndexWorkerPool,
  getIndexWorkerPool, renderWithWorker, executeIndexJob, runIndexWorkerPool,
  terminateWorkerPools
} = require('./lib/worker-pool');

const {
  analyticsStore, getLogFilePath, appendToPersistentLog, getAnalyticsEventId,
  cleanAnalyticsDocPath, normalizeDailyBucket,
  updateAnalyticsStoreEntry, saveAnalyticsStore, queueAnalyticsStoreEntry,
  initializeAnalyticsStore, cleanOldLogsJob, buildAggregateAnalyticsData,
  getAnalyticsData, parseAnalyticsRange,
  setInMemoryLogBufferRef
} = require('./lib/analytics');

const {
  systemLogBuffer, pushToLogBuffer, Logger, setErrorSink
} = require('./lib/logger');
// 近期錯誤（伺服器 Logger.error＋讀者瀏覽器回報）：後台「近期錯誤」頁與報表信，存在 LOG_DIR/errors.json
const errorStore = require('./lib/error-store');
errorStore.configure({ dir: process.env.ERROR_STORE_DIR || LOG_DIR });
setErrorSink(errorStore.record);

const {
  sendCompressed, sendJSON, sendJSONCached, indexHtmlHeaders, escapeHtmlString,
  safeJsonForScript, getIndexHtml, serveStatic, staticCache
} = require('./lib/static-cache');

const { getAssetVersion } = require('./lib/asset-version');

const {
  extractBigramsFromText, normalizeLooseTerm
} = require('./lib/text');

const {
  stripFrontmatter
} = require('./lib/markdown');

// Configure marked once at startup
marked.setOptions({ breaks: true, gfm: true, headerIds: true, mangle: false });
marked.use({
  tokenizer: {
    del(src) {
      // Standard GFM double tildes strikethrough only (prevent single tildes ~P11~P12~ range syntax from trigger del)
      const cap = /^~~(?=[^\s~])([\s\S]*?[^\s~])~~/.exec(src);
      if (cap) {
        return {
          type: 'del',
          raw: cap[0],
          text: cap[1],
          tokens: this.lexer.inlineTokens(cap[1])
        };
      }
      return undefined;
    }
  }
});

// ── Last-resort error containment ──────────────────────────────────────────
// Never let an uncaught exception or unhandled rejection take down the whole
// server. Log it and keep serving. The per-request guards above handle the
// known vectors; this is defense-in-depth for anything unexpected.
process.on('uncaughtException', (err) => {
  if (err && (err.code === 'EPIPE' || err.code === 'ERR_STREAM_DESTROYED')) return;
  Logger.error('Process', 'Uncaught exception', err);
});
process.on('unhandledRejection', (reason) => {
  Logger.error('Process', 'Unhandled rejection', reason instanceof Error ? reason : new Error(String(reason)));
});


// ── §2-§5 Worker Pool, Config, Static Cache, and SSR (refactored to lib/) ──

let cachedTree = null;
let cachedSitemapXml = null;
let treeWatcher = null;
const searchCache = new Map(); // key: "mode::variants::folder::q" -> { time, data }
const searchInflight = new Map(); // cacheKey -> Promise<searchData>，同查詢合併
const SEARCH_CACHE_MAX = 30;

const searchMetrics = {
  totalQueries: 0,
  cacheHits: 0,
  cacheMisses: 0,
  totalSearchTimeMs: 0,
  lastSearchTimeMs: 0
};

const httpMetrics = {
  totalRequests: 0,
  totalResponseTimeMs: 0,
  recentRequestTimes: [] // Timestamps for 60s sliding window RPM
};

// Bound the sliding-window RPM buffer so a flood of requests can never grow it
// unboundedly (the 30 req/s API rate limit ≈ 1800/min; 5000 gives ample headroom).
const MAX_RECENT_REQUEST_TIMES = 5000;

const VAULT_INDEX_DEBOUNCE_MS = 20000; // 20 秒延遲防抖，避免大量檔案異動時 CPU 卡死
let activeIndexBuildId = 0;
let treeWatcherDebounceTimer = null;
let treeWatcherStartTime = 0;
let treeWatcherChangeCount = 0;
let sitemapDirty = false;
let sitemapBuilding = false;
let cachedSitemapTime = 0;
const SITEMAP_CACHE_TTL_MS = 120 * 60 * 1000; // 120 分鐘快取保護期，防抖防刷同時確保磁碟異動及時反映
let lastKnownBaseUrl = '';

/**
 * 跨平台目錄遞迴監聽器。
 * macOS / Windows 原生支援 recursive: true；
 * Linux (如 Docker 容器) 原生 inotify 不支援遞迴，此處自動遍歷現有子目錄並分別綁定，
 * 確保在 Docker 容器內深層目錄刪除/新增檔案時，仍能即時捕獲事件。
 */
function watchTreeRecursive(rootDir, onEvent) {
  const watchers = [];
  try {
    if (process.platform === 'darwin' || process.platform === 'win32') {
      const w = fs.watch(rootDir, { recursive: true }, onEvent);
      watchers.push(w);
    } else {
      function attachWatchers(dir) {
        try {
          const w = fs.watch(dir, (eventType, filename) => {
            if (filename) {
              const full = path.join(dir, filename);
              fs.stat(full, (err, stats) => {
                if (!err && stats.isDirectory()) {
                  attachWatchers(full);
                }
              });
            }
            onEvent(eventType, filename ? path.relative(rootDir, path.join(dir, filename)) : '');
          });
          watchers.push(w);
          const entries = fs.readdirSync(dir, { withFileTypes: true });
          for (const ent of entries) {
            if (ent.isDirectory() && !ent.name.startsWith('.')) {
              attachWatchers(path.join(dir, ent.name));
            }
          }
        } catch (_) {}
      }
      attachWatchers(rootDir);
    }
  } catch (err) {
    Logger.error('Index', 'Failed to watch directory: ' + rootDir, err);
  }
  return {
    close: () => {
      for (const w of watchers) {
        try { w.close(); } catch (_) {}
      }
    }
  };
}

function setupTreeWatcher() {
  if (treeWatcher) return;
  try {
    const mdRoot = getMdRoot();
    if (fs.existsSync(mdRoot)) {
      treeWatcherStartTime = Date.now();
      treeWatcher = watchTreeRecursive(mdRoot, (eventType, filename) => {
        // Ignore initial attach noise within 3 seconds of initialization
        if (Date.now() - treeWatcherStartTime < 3000) {
          return;
        }

        // Ignore hidden system files (.DS_Store, .git, .tmp, etc.)
        if (filename && (filename.startsWith('.') || filename.includes('/.'))) {
          return;
        }

        // 索引只收 .md：附件（PDF、圖片…）的異動不重建，免得反覆重建把 RSS 墊高
        if (!isIndexRelevantChange(mdRoot, eventType, filename)) return;

        // Invalidate tree and search cache; mark sitemap as dirty (deferred debounced update)
        cachedTree = null;
        searchCache.clear();
        sitemapDirty = true;
        if (filename) {
          // Evict from BOTH the read LRU and the persistent mirror, so a deleted
          // or edited file's index is not written back into the bin file.
          let evicted = false;
          if (sectionIndexDiskCache.has(filename)) {
            deleteSectionIndex(filename);
            evicted = true;
          } else {
            for (const k of sectionIndexDiskCache.keys()) {
              if (k === filename || k.endsWith('/' + filename)) {
                deleteSectionIndex(k);
                evicted = true;
              }
            }
          }
          // Persist the removal so the bin file does not keep resurrecting a
          // stale entry on the next boot. Debounced, so a bulk upload storm
          // still collapses into a single write.
          if (evicted) scheduleSectionIndexSave('vault');
        } else {
          invalidateSectionIndexes();
        }

        // 立即中止任何正在進行中的舊索引建置，釋放 CPU 資源以因應正在進行的檔案寫入
        activeIndexBuildId++;
        searchIndex.building = false;

        // Debounce index rebuild and sitemap auto-update by 20 seconds to handle batch file operations cleanly.
        // 第一次檔案異動事件發生時絕不立即執行重建，必須等待完整 20 秒沉降期。
        // 若在 20 秒內又有新檔案變更，計時器將自動重置，重新計算 20 秒。
        treeWatcherChangeCount++;
        const isFirstEvent = !treeWatcherDebounceTimer;
        if (treeWatcherDebounceTimer) {
          clearTimeout(treeWatcherDebounceTimer);
        }
        if (isFirstEvent) {
          Logger.info('Index', `Vault file changed [#${treeWatcherChangeCount}]: "${filename || 'unknown'}" (${eventType}). Aborting active build & waiting ${VAULT_INDEX_DEBOUNCE_MS / 1000}s debounce before index & sitemap rebuild...`);
        } else {
          Logger.info('Index', `Vault file changed [#${treeWatcherChangeCount}]: "${filename || 'unknown'}" (${eventType}). Resetting countdown, waiting another ${VAULT_INDEX_DEBOUNCE_MS / 1000}s...`);
        }
        treeWatcherDebounceTimer = setTimeout(() => {
          const totalChanges = treeWatcherChangeCount;
          treeWatcherDebounceTimer = null;
          treeWatcherChangeCount = 0;
          Logger.info('Index', `Vault files quiet for ${VAULT_INDEX_DEBOUNCE_MS / 1000}s (accumulated ${totalChanges} change events). Starting Bigram Index build & Sitemap auto-update...`);
          buildSearchIndexAsync(true).catch(() => {});
          if (sitemapDirty) {
            Logger.info('SEO', `Triggering debounced sitemap auto-update after ${totalChanges} vault change events...`);
            autoRebuildSitemapAsync().catch(() => {});
          }
        }, VAULT_INDEX_DEBOUNCE_MS);
      });
    }
  } catch (err) {
    Logger.error('Index', 'Error setting up tree watcher', err);
  }
}

function resetTreeWatcher() {
  if (treeWatcherDebounceTimer) {
    clearTimeout(treeWatcherDebounceTimer);
    treeWatcherDebounceTimer = null;
  }
  treeWatcherChangeCount = 0;
  if (treeWatcher) {
    try {
      treeWatcher.close();
    } catch (err) {}
    treeWatcher = null;
  }
  invalidateMdRootMemo();
  cachedTree = null;
  cachedSitemapXml = null;
  sitemapDirty = true;
  searchCache.clear();
  searchIndex.ready = false;
  Logger.info('Index', 'Vault configuration changed: Resetting tree watcher, Bigram Index and Sitemap');
}

async function scanDirAsync(dir, relativePath) {
  let entries;
  try {
    entries = await fs.promises.readdir(dir, { withFileTypes: true });
  } catch (err) {
    return [];
  }
  const result = [];
  const promises = [];
  for (const entry of entries) {
    if (entry.name.startsWith('.')) continue;
    const fullPath = path.join(dir, entry.name);
    const relPath = relativePath ? relativePath + '/' + entry.name : entry.name;
    if (entry.isDirectory()) {
      promises.push(
        scanDirAsync(fullPath, relPath).then(children => {
          if (children.length > 0) {
            result.push({
              name: entry.name,
              path: relPath,
              type: 'directory',
              children: children,
            });
          }
        })
      );
    } else if (entry.name.endsWith('.md')) {
      promises.push(
        fs.promises.stat(fullPath)
          .then(st => ({ size: st.size, mtime: st.mtime }))
          .catch(() => ({ size: 0, mtime: null }))
          .then(({ size, mtime }) => {
            result.push({
              name: entry.name.replace(/\.md$/, ''),
              path: relPath,
              type: 'file',
              size,
              mtime
            });
          })
      );
    }
  }
  await Promise.all(promises);
  result.sort((a, b) => {
    if (a.type !== b.type) return a.type === 'directory' ? -1 : 1;
    return a.name.localeCompare(b.name, 'zh-TW', { numeric: true, sensitivity: 'base' });
  });
  return result;
}

// ── §6 API: Directory Tree & Watcher ─────────────────────────
/**
 * 傳回整個 Markdown 保管庫的目錄樹（GET /api/tree）。
 * 首次呼叫時掃描磁碟並快取；後續呼叫命中記憶體快取。
 * 當 fs.watch 偵測到目錄異動時快取會被清除，觸發下次請求重新掃描。
 *
 * @param {http.IncomingMessage} req - HTTP 請求物件
 * @param {http.ServerResponse}  res - HTTP 回應物件
 */
let treeScanPending = null;

/** 重新掃描目錄樹；同一時間只跑一次，同時進來的請求共用同一個結果。 */
function scanTreeOnce() {
  if (!treeScanPending) {
    treeScanPending = scanDirAsync(getMdRoot(), '')
      .then((tree) => { cachedTree = tree; return tree; })
      .finally(() => { treeScanPending = null; });
  }
  return treeScanPending;
}

async function handleTree(req, res) {
  setupTreeWatcher();
  // 同一個 cachedTree 物件只序列化、壓縮一次；帶 If-None-Match 的回訪直接 304
  if (cachedTree) {
    return sendJSONCached(req, res, cachedTree);
  }
  try {
    const tree = await scanTreeOnce();
    sendJSONCached(req, res, tree);
  } catch (err) {
    Logger.error('Tree', 'Failed to scan vault directory', err, req);
    sendJSON(res, 500, { error: 'Failed to load file tree' });
  }
}

// ── §7 SEO: Robots, Manifest & Sitemap ───────────────────────

function handleRobotsTxt(req, res) {
  const baseUrl = getBaseUrl(req, config.settings.siteUrl);
  const lines = [];

  if (!config.settings || config.settings.seoRobotsIndex !== true) {
    lines.push('User-agent: *');
    lines.push('Disallow: /');
  } else {
    lines.push('User-agent: *');
    lines.push('Allow: /');

    const disallowRaw = (config.settings && config.settings.seoDisallowPaths) || '/api/\n/vendor/';
    const disallowList = String(disallowRaw)
      .split(/[\r\n,]+/)
      .map(s => s.trim())
      .filter(Boolean);

    for (const p of disallowList) {
      lines.push(`Disallow: ${p.startsWith('/') ? p : '/' + p}`);
    }

    if (config.settings && config.settings.seoBlockAiBots !== false) {
      lines.push('');
      lines.push('# Block AI Training & Scraper Bots');
      const aiBots = ['GPTBot', 'CCBot', 'ClaudeBot', 'Google-Extended', 'Bytespider', 'Diffbot'];
      for (const bot of aiBots) {
        lines.push(`User-agent: ${bot}`);
        lines.push('Disallow: /');
      }
    }
  }

  lines.push('');
  lines.push(`Sitemap: ${baseUrl}/sitemap.xml`);
  lines.push('');

  const robots = lines.join('\n');
  res.writeHead(200, Object.assign({
    'Content-Type': 'text/plain; charset=utf-8',
    'Cache-Control': 'public, max-age=86400',
    'X-Content-Type-Options': 'nosniff'
  }, SECURITY_HEADERS));
  res.end(robots);
}

let cachedManifestRaw = null;
/**
 * 動態 PWA Web App Manifest 處理器 (GET /manifest.json)。
 * 依據伺服器當前 config.settings.siteName 動態替換 manifest 中的 name 與 short_name，
 * 並提供 ETag 與 1 小時快取控制。
 *
 * @param {http.IncomingMessage} req - HTTP 請求物件
 * @param {http.ServerResponse} res - HTTP 回應物件
 */
/**
 * GET /api/version — 目前伺服器送出的前端資源指紋。
 *
 * 長時間開著的分頁（手機 PWA、整天不關的閱讀視窗）不會重新載入 index.html，
 * 也就拿不到新程式。前端把頁面載入當下的指紋（window.__APP_CONFIG__.assetVersion）
 * 定期與這裡比對，不同就提示使用者重新載入。回應永遠 no-store，且不需登入：
 * 內容只有公開的版本字串，與 index.html 內已經公開的 ?v= 相同。
 */
function handleVersion(req, res) {
  const body = JSON.stringify({ version: APP_VERSION, assetVersion: getAssetVersion() });
  res.writeHead(200, Object.assign({
    'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': 'no-store',
    'Content-Length': Buffer.byteLength(body)
  }, SECURITY_HEADERS));
  res.end(req.method === 'HEAD' ? undefined : body);
}

function handleManifestJson(req, res) {
  const manifestPath = path.join(APP_ROOT, 'manifest.json');
  const generateAndSend = (rawStr) => {
    try {
      const parsed = JSON.parse(rawStr);
      const siteName = (config.settings && config.settings.siteName) ? config.settings.siteName : 'mdWebview';
      parsed.name = `${siteName} — 佛典經論閱讀器`;
      parsed.short_name = siteName;
      const data = Buffer.from(JSON.stringify(parsed, null, 2), 'utf-8');
      const etag = `"${crypto.createHash('md5').update(data).digest('hex')}"`;
      const headers = Object.assign({
        'Content-Type': 'application/manifest+json; charset=utf-8',
        'Cache-Control': 'public, max-age=3600',
        'ETag': etag
      }, SECURITY_HEADERS);
      if (req.headers['if-none-match'] === etag) {
        res.writeHead(304, headers);
        res.end();
        return;
      }
      sendCompressed(req, res, 200, headers, data);
    } catch (e) {
      const data = Buffer.from(rawStr, 'utf-8');
      sendCompressed(req, res, 200, { 'Content-Type': 'application/manifest+json; charset=utf-8' }, data);
    }
  };

  if (cachedManifestRaw) {
    generateAndSend(cachedManifestRaw);
  } else {
    fs.readFile(manifestPath, 'utf8', (err, content) => {
      if (err) {
        res.writeHead(500, Object.assign({ 'Content-Type': 'text/plain' }, SECURITY_HEADERS));
        res.end('Server Error');
        return;
      }
      cachedManifestRaw = content;
      generateAndSend(cachedManifestRaw);
    });
  }
}

/**
 * 遍歷保管庫並產生標準 sitemap.xml 內容。
 * 支援傳入自訂 baseUrl 與預先掃描好的目錄樹（optionalTree），避免重複磁碟 I/O。
 *
 * @param {string} [baseUrl] - 網站基礎網址
 * @param {Array} [optionalTree] - 預先掃描的目錄樹（可選）
 * @returns {Promise<{ xml: string, totalUrls: number }>}
 */
async function generateSitemapXml(baseUrl, optionalTree = null) {
  // 強制重新掃描真實磁碟，確保已在磁碟上移除的檔案不會被納入 Sitemap
  let tree = optionalTree;
  if (!tree) {
    tree = await scanDirAsync(getMdRoot(), '');
    cachedTree = tree;
  }

  const files = flattenMarkdownFiles(tree);
  const today = new Date().toISOString().slice(0, 10);
  const effectiveBaseUrl = (baseUrl || getBaseUrl(null, config.settings.siteUrl)).replace(/\/+$/, '');

  let xml = '<?xml version="1.0" encoding="UTF-8"?>\n';
  xml += '<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n';

  // 1. 首頁
  xml += '  <url>\n';
  xml += `    <loc>${escapeXml(effectiveBaseUrl)}/</loc>\n`;
  xml += `    <lastmod>${today}</lastmod>\n`;
  xml += '    <changefreq>daily</changefreq>\n';
  xml += '    <priority>1.0</priority>\n';
  xml += '  </url>\n';

  // 2. 資料夾總覽 /?dir=…（每個含經文的資料夾，含上層部類）；lastmod 取資料夾內最新一部經
  const dirLastmod = new Map();
  for (const file of files) {
    const segs = String(file.path || '').normalize('NFC').split('/').filter(Boolean);
    const t = file.mtime ? new Date(file.mtime).getTime() : 0;
    for (let i = 1; i < segs.length; i++) {
      const dir = segs.slice(0, i).join('/');
      const prev = dirLastmod.get(dir);
      if (prev === undefined || t > prev) dirLastmod.set(dir, t);
    }
  }
  for (const [dir, t] of dirLastmod) {
    let lastmod = today;
    if (t > 0) { try { lastmod = new Date(t).toISOString().slice(0, 10); } catch (_) {} }
    xml += '  <url>\n';
    xml += `    <loc>${escapeXml(`${effectiveBaseUrl}/?dir=${encodeURIComponent(dir)}`)}</loc>\n`;
    xml += `    <lastmod>${lastmod}</lastmod>\n`;
    xml += '    <changefreq>weekly</changefreq>\n';
    xml += '    <priority>0.6</priority>\n';
    xml += '  </url>\n';
  }

  // 3. 所有 Markdown 檔案
  for (const file of files) {
    const locUrl = `${effectiveBaseUrl}/?file=${encodeURIComponent(file.path)}`;
    let lastmod = today;
    if (file.mtime) {
      try {
        lastmod = new Date(file.mtime).toISOString().slice(0, 10);
      } catch (_) {}
    }
    xml += '  <url>\n';
    xml += `    <loc>${escapeXml(locUrl)}</loc>\n`;
    xml += `    <lastmod>${lastmod}</lastmod>\n`;
    xml += '    <changefreq>monthly</changefreq>\n';
    xml += '    <priority>0.8</priority>\n';
    xml += '  </url>\n';
  }

  xml += '</urlset>\n';
  return { xml, totalUrls: files.length + dirLastmod.size + 1 };
}

/**
 * 背景自動重新建置 sitemap.xml（防抖 20 秒沉降期滿時觸發）。
 * 在大量檔案上傳完畢且靜止後自動執行，防止爬蟲即時請求時承受 CPU 負載。
 */
async function autoRebuildSitemapAsync() {
  // A single-user library has no public address to publish and is never
  // crawled; rebuilding the sitemap would only walk the whole vault on every
  // quiet period for an output nothing can request. Returning early here keeps
  // every caller correct without having to guard each one.
  if (IS_SINGLE_USER) return;
  if (sitemapBuilding) {
    Logger.debug('SEO', 'Background sitemap rebuild already in progress, skipping duplicate trigger');
    return;
  }
  sitemapBuilding = true;
  try {
    const t0 = Date.now();
    Logger.info('SEO', 'Starting debounced background auto-rebuild for sitemap.xml...');
    cachedTree = null; // 強制重置目錄樹快取，確保反映磁碟最新狀態
    const baseUrl = getBaseUrl(null, config.settings.siteUrl);
    const { xml, totalUrls } = await generateSitemapXml(baseUrl, null);
    cachedSitemapXml = xml;
    cachedSitemapTime = Date.now();
    sitemapDirty = false;
    const durationMs = Date.now() - t0;
    const xmlBytes = Buffer.byteLength(xml, 'utf8');
    const xmlKb = (xmlBytes / 1024).toFixed(1);
    Logger.info('SEO', `Sitemap automatically rebuilt in background: ${totalUrls} URLs (${xmlKb} KB) in ${durationMs}ms`);
  } catch (err) {
    Logger.error('SEO', 'Failed to auto-rebuild sitemap in background', err);
  } finally {
    sitemapBuilding = false;
  }
}

function clearSitemapCache() {
  cachedSitemapXml = null;
  cachedSitemapTime = 0;
  cachedTree = null;
  sitemapDirty = true;
}

async function handleSitemapXml(req, res) {
  setupTreeWatcher();
  const baseUrl = getBaseUrl(req, config.settings.siteUrl);
  const isCacheExpired = !cachedSitemapTime || (Date.now() - cachedSitemapTime > SITEMAP_CACHE_TTL_MS);

  // 1. 若已有快取且未過期：
  //    - 若目前處於大量檔案變更 debounce 期間（treeWatcherDebounceTimer 存在），或者 sitemap 尚未變更（!sitemapDirty）：
  //      立即回傳現有快取（Stale-While-Revalidate），避免大量檔案寫入時掃描磁碟造成 CPU 飆高！
  if (cachedSitemapXml && !isCacheExpired && (treeWatcherDebounceTimer || !sitemapDirty)) {
    const isDebouncing = !!treeWatcherDebounceTimer;
    if (isDebouncing) {
      Logger.info('SEO', 'GET /sitemap.xml served from cache during vault write cooldown (debounce protected, Stale-While-Revalidate)', req);
    } else {
      Logger.debug('SEO', 'GET /sitemap.xml served from memory cache', req);
    }
    res.writeHead(200, Object.assign({
      'Content-Type': 'application/xml; charset=utf-8',
      'Cache-Control': 'public, max-age=3600',
      'X-Content-Type-Options': 'nosniff'
    }, SECURITY_HEADERS));
    return res.end(cachedSitemapXml);
  }

  // 2. 若快取過期、不存在或標記 dirty：即時掃描真實磁碟重新建置！
  try {
    const t0 = Date.now();
    cachedTree = null; // 強制重新掃描真實磁碟
    const { xml, totalUrls } = await generateSitemapXml(baseUrl, null);
    cachedSitemapXml = xml;
    cachedSitemapTime = Date.now();
    sitemapDirty = false;
    const durationMs = Date.now() - t0;
    const xmlBytes = Buffer.byteLength(xml, 'utf8');
    const xmlKb = (xmlBytes / 1024).toFixed(1);
    Logger.info('SEO', `GET /sitemap.xml generated on demand from disk: ${totalUrls} URLs (${xmlKb} KB) in ${durationMs}ms`, req);

    res.writeHead(200, Object.assign({
      'Content-Type': 'application/xml; charset=utf-8',
      'Cache-Control': 'public, max-age=3600',
      'X-Content-Type-Options': 'nosniff'
    }, SECURITY_HEADERS));
    res.end(cachedSitemapXml);
  } catch (err) {
    Logger.error('SEO', 'Failed to generate sitemap.xml', err, req);
    res.writeHead(500, Object.assign({ 'Content-Type': 'text/plain' }, SECURITY_HEADERS));
    res.end('Failed to generate sitemap.xml');
  }
}

// ── §8 Crawler SSR Pre-rendering ─────────────────────────────

function extractMarkdownMetadata(rawMarkdown, fallbackName) {
  let title = fallbackName;
  // Match first heading: '# Title' or '## Title'
  const headingMatch = rawMarkdown.match(/^#{1,3}\s+(.+)$/m);
  if (headingMatch) {
    title = headingMatch[1].replace(/[*_~`]/g, '').trim();
  }

  // Extract description: first non-empty paragraph, stripped of markdown symbols
  const lines = rawMarkdown.split('\n');
  const descLines = [];
  let inFrontmatter = false;
  for (const line of lines) {
    const trimmed = line.trim();
    if (!trimmed) {
      if (descLines.length > 0) break;
      continue;
    }
    if (trimmed === '---') {
      inFrontmatter = !inFrontmatter;
      continue;
    }
    if (inFrontmatter) continue;
    if (trimmed.startsWith('#')) continue;
    if (trimmed.startsWith('![')) continue; // skip images
    if (trimmed.startsWith('```')) continue; // skip code blocks

    const cleanLine = trimmed
      .replace(/\[([^\]]+)\]\([^)]+\)/g, '$1') // link text
      .replace(/[*_~`]/g, '')
      .replace(/^>\s*/, '');
    if (cleanLine) {
      descLines.push(cleanLine);
      if (descLines.join(' ').length >= 160) break;
    }
  }

  let description = descLines.join(' ').slice(0, 180).trim();
  if (!description) {
    description = `${title} — 線上閱讀佛典經論釋記。`;
  } else if (description.length >= 180) {
    description += '...';
  }

  return { title, description };
}

/**
 * 為爬蟲/搜尋引擎機器人執行 SSR 預渲染（伺服器端渲染），傳回完整 HTML。
 * 一般使用者請求則由前端 SPA 處理，不進入此函數。
 *
 * 處理流程：
 *   1. 路徑驗證與 symlink 逃逸防護
 *   2. 讀取目標 Markdown 檔案
 *   3. 透過 Markdown Worker Thread Pool 渲染為 HTML
 *   4. 萃取標題/描述（extractMarkdownMetadata）
 *   5. 注入 SSR 內容到 index.html 模板（meta 標籤、Schema.org JSON-LD、正文）
 *
 * @param {http.IncomingMessage} req      - HTTP 請求物件
 * @param {http.ServerResponse}  res      - HTTP 回應物件
 * @param {string}               filePath - 相對於 mdRoot 的 Markdown 路徑
 * @param {Object}               query    - 已解析的 URL 查詢參數
 */
async function handleCrawlerSsr(req, res, filePath, query) {
  const baseUrl = getBaseUrl(req, config.settings.siteUrl);
  const siteName = escapeHtmlString(config.settings.siteName || 'mdWebview');
  let rawOgImage = (config.settings.seoOgImage || '/og-preview.png').trim();
  const ogImageUrl = rawOgImage.startsWith('http://') || rawOgImage.startsWith('https://')
    ? rawOgImage
    : (baseUrl ? `${baseUrl}${rawOgImage.startsWith('/') ? '' : '/'}${rawOgImage}` : rawOgImage);

  // ── Mode A: Crawler Homepage SSR (Rich Semantic Landing Page) ──────────
  if (!filePath) {
    const nonce = crypto.randomBytes(16).toString('base64');
    return getIndexHtml(nonce, req, async (err, baseHtmlBuffer) => {
      if (err) {
        res.writeHead(500, Object.assign({ 'Content-Type': 'text/plain' }, SECURITY_HEADERS));
        return res.end('Server Error');
      }

      let html = baseHtmlBuffer.toString('utf-8');
      const canonicalUrl = `${baseUrl}/`;
      const pageTitle = `${siteName} — 佛典經論閱讀器`;
      const homeSummary = config.settings.seoHomepageSummary || config.settings.seoSiteDescription || `${siteName} — 線上閱讀與經論研習。`;
      const safeDesc = escapeHtmlString(config.settings.seoSiteDescription || homeSummary);

      // Render rich semantic homepage content for bots to eliminate Soft 404
      let crawlBody = `<div class="crawler-homepage-content" style="max-width:860px;margin:32px auto;padding:24px;line-height:1.8;">`;
      crawlBody += `<h1 style="font-size:2rem;margin-bottom:16px;">${siteName}</h1>`;
      crawlBody += `<p style="font-size:1.1rem;color:#555;margin-bottom:24px;">${escapeHtmlString(homeSummary)}</p>`;

      // Inject structured links to suggest list or vault
      try {
        const sl = config.settings.suggestList || {};
        if (sl.adminList && sl.adminList.length > 0) {
          crawlBody += `<h2 style="font-size:1.4rem;margin:24px 0 12px;">精選推薦經文</h2><ul>`;
          for (const item of sl.adminList.slice(0, 15)) {
            const cleanPath = String(item).trim();
            const displayName = path.basename(cleanPath, '.md');
            crawlBody += `<li><a href="${escapeHtmlString(baseUrl)}/?file=${encodeURIComponent(cleanPath)}">${escapeHtmlString(displayName)}</a></li>`;
          }
          crawlBody += `</ul>`;
        }
      } catch (_) {}

      crawlBody += `<p style="margin-top:32px;"><a href="${escapeHtmlString(baseUrl)}/sitemap.xml">檢視全站經文索引 Sitemap.xml</a></p>`;
      crawlBody += `</div>`;

      // Replace Title & Description
      html = html.replace(/<title>.*?<\/title>/i, () => `<title>${pageTitle}</title>`);
      html = html.replace(/<meta name="description" content="[^"]*">/i, () => `<meta name="description" content="${safeDesc}">`);

      // Reveal contentWrapper with rich homepage intro
      html = html.replace(/<div class="welcome-screen" id="welcomeScreen">/i, '<div class="welcome-screen" id="welcomeScreen" style="display:none">');
      html = html.replace(/<div class="content-wrapper" id="contentWrapper" style="display:none">/i, '<div class="content-wrapper" id="contentWrapper" style="display:block">');
      html = html.replace(/<article class="markdown-body" id="markdownBody"><\/article>/i, () => `<article class="markdown-body" id="markdownBody">${crawlBody}</article>`);

      const renderedBuf = Buffer.from(html, 'utf-8');
      const headers = indexHtmlHeaders({
        'Content-Type': 'text/html; charset=utf-8',
        'Cache-Control': 'public, max-age=1800'
      }, nonce);
      return sendCompressed(req, res, 200, headers, renderedBuf);
    });
  }

  // ── Mode B: Crawler Sutra Document SSR ──────────────────────────────────
  if (filePath.includes('\0')) {
    res.writeHead(400, Object.assign({ 'Content-Type': 'text/plain' }, SECURITY_HEADERS));
    return res.end('Invalid file parameter');
  }

  const fullPath = path.join(getMdRoot(), filePath);
  const resolved = path.resolve(fullPath);
  const relative = path.relative(getMdRoot(), resolved);
  if (relative.startsWith('..') || path.isAbsolute(relative) ||
      hasHiddenSegment(relative) || !isMarkdownPath(resolved)) {
    res.writeHead(403, Object.assign({ 'Content-Type': 'text/plain' }, SECURITY_HEADERS));
    return res.end('Access denied');
  }

  try {
    if (!(await isRealPathWithinMdRoot(resolved))) {
      res.writeHead(403, Object.assign({ 'Content-Type': 'text/plain' }, SECURITY_HEADERS));
      return res.end('Access denied');
    }

    // 同一篇（大小、修改時間不變）只渲染一次並快取；同時渲染的數量有上限（lib/ssr-guard.js）。
    // 渲染失敗或排滿時回 503，不再退回主執行緒的 marked.parse（大檔會卡住整個伺服器）。
    const st = await fs.promises.stat(resolved);
    const { title, description, bodyHtml } = await ssrGuard.getOrRender(`${resolved}|${st.size}|${st.mtimeMs}`, async () => {
      const rawMarkdown = await fs.promises.readFile(resolved, 'utf-8');
      const fallbackName = path.basename(filePath, '.md');
      const meta = extractMarkdownMetadata(rawMarkdown, fallbackName);
      // Render markdown to static HTML (strip frontmatter and pass lineOffset)
      const { body: crawlerBody, lineOffset: crawlerLineOffset } = stripFrontmatter(rawMarkdown);
      const html = await renderWithWorker(crawlerBody, filePath, crawlerLineOffset);
      return { title: meta.title, description: meta.description, bodyHtml: html };
    });

    const nonce = crypto.randomBytes(16).toString('base64');
    getIndexHtml(nonce, req, (err, baseHtmlBuffer) => {
      if (err) {
        res.writeHead(500, Object.assign({ 'Content-Type': 'text/plain' }, SECURITY_HEADERS));
        return res.end('Server Error');
      }

      let html = baseHtmlBuffer.toString('utf-8');
      const canonicalUrl = `${baseUrl}/?file=${encodeURIComponent(filePath)}`;
      const pageTitle = `${escapeHtmlString(title)} — ${siteName}`;
      const safeDesc = escapeHtmlString(description);

      // 1. Replace Title & Description
      html = html.replace(/<title>.*?<\/title>/i, () => `<title>${pageTitle}</title>`);
      html = html.replace(/<meta name="description" content="[^"]*">/i, () => `<meta name="description" content="${safeDesc}">`);

      // 2. Replace Canonical & OpenGraph & Twitter tags
      html = html.replace(/<link rel="canonical"[^>]*>/i, () => `<link rel="canonical" href="${escapeHtmlString(canonicalUrl)}">`);
      html = html.replace(/<meta property="og:url"[^>]*>/i, () => `<meta property="og:url" content="${escapeHtmlString(canonicalUrl)}">`);
      html = html.replace(/<meta property="og:title"[^>]*>/i, () => `<meta property="og:title" content="${pageTitle}">`);
      html = html.replace(/<meta property="og:description"[^>]*>/i, () => `<meta property="og:description" content="${safeDesc}">`);
      html = html.replace(/<meta property="og:type"[^>]*>/i, () => `<meta property="og:type" content="article">`);
      html = html.replace(/<meta property="og:image" content="[^"]*">/i, () => `<meta property="og:image" content="${escapeHtmlString(ogImageUrl)}">`);
      html = html.replace(/<meta name="twitter:title"[^>]*>/i, () => `<meta name="twitter:title" content="${pageTitle}">`);
      html = html.replace(/<meta name="twitter:description"[^>]*>/i, () => `<meta name="twitter:description" content="${safeDesc}">`);
      html = html.replace(/<meta name="twitter:image" content="[^"]*">/i, () => `<meta name="twitter:image" content="${escapeHtmlString(ogImageUrl)}">`);

      // 3. Construct Breadcrumbs & Rich Article Schema.org JSON-LD
      const pathSegments = filePath.split('/').filter(Boolean);
      const breadcrumbItems = [
        {
          "@type": "ListItem",
          "position": 1,
          "name": config.settings.siteName || '首頁',
          "item": `${baseUrl}/`
        }
      ];
      for (let bi = 0; bi < pathSegments.length; bi++) {
        const seg = pathSegments[bi];
        const isLast = bi === pathSegments.length - 1;
        breadcrumbItems.push({
          "@type": "ListItem",
          "position": bi + 2,
          "name": isLast ? title : seg.replace(/\.md$/, ''),
          "item": isLast ? canonicalUrl : `${baseUrl}/?dir=${encodeURIComponent(pathSegments.slice(0, bi + 1).join('/'))}`
        });
      }

      const jsonLdGraph = {
        "@context": "https://schema.org",
        "@graph": [
          {
            "@type": "Article",
            "headline": title,
            "description": description,
            "image": ogImageUrl,
            "mainEntityOfPage": canonicalUrl,
            "inLanguage": "zh-TW",
            "publisher": {
              "@type": "Organization",
              "name": config.settings.siteName || 'mdWebview',
              "url": `${baseUrl}/`
            },
            "isPartOf": {
              "@type": "WebSite",
              "name": config.settings.siteName || 'mdWebview',
              "url": `${baseUrl}/`
            }
          },
          {
            "@type": "BreadcrumbList",
            "itemListElement": breadcrumbItems
          }
        ]
      };
      // safeJsonForScript escapes < > & U+2028/2029 so a document title containing
      // "</script>" cannot terminate the JSON-LD block and inject markup.
      const jsonLdTag = `<script type="application/ld+json" nonce="${nonce}">${safeJsonForScript(jsonLdGraph)}</script>`;
      html = html.replace('</head>', () => `  ${jsonLdTag}\n</head>`);

      // 4. Hide welcomeScreen and reveal contentWrapper with pre-rendered markdown
      html = html.replace(/<div class="welcome-screen" id="welcomeScreen">/i, '<div class="welcome-screen" id="welcomeScreen" style="display:none">');
      html = html.replace(/<div class="content-wrapper" id="contentWrapper" style="display:none">/i, '<div class="content-wrapper" id="contentWrapper" style="display:block">');
      html = html.replace(/<div class="content-header" id="contentHeader"><\/div>/i, () => `<div class="content-header" id="contentHeader"><h1 class="file-title">${escapeHtmlString(title)}</h1></div>`);
      html = html.replace(/<article class="markdown-body" id="markdownBody"><\/article>/i, () => `<article class="markdown-body" id="markdownBody">${bodyHtml}</article>`);

      const renderedBuf = Buffer.from(html, 'utf-8');
      const headers = indexHtmlHeaders({
        'Content-Type': 'text/html; charset=utf-8',
        'Cache-Control': 'public, max-age=1800'
      }, nonce);
      sendCompressed(req, res, 200, headers, renderedBuf);
    });
  } catch (err) {
    if (err.code === 'ENOENT') {
      res.writeHead(404, Object.assign({ 'Content-Type': 'text/plain' }, SECURITY_HEADERS));
      return res.end('File not found');
    }
    if (err.code === 'SSR_BUSY' || err.code === 'QUEUE_FULL' || err.statusCode === 503) {
      Logger.warn('SSR', `Crawler SSR busy, answered 503 for "${String(filePath).slice(0, 200)}"`, req);
      res.writeHead(503, Object.assign({ 'Content-Type': 'text/plain', 'Retry-After': '30' }, SECURITY_HEADERS));
      return res.end('Service busy, please retry later');
    }
    Logger.error('SSR', 'Crawler SSR rendering failed', err, req);
    res.writeHead(500, Object.assign({ 'Content-Type': 'text/plain' }, SECURITY_HEADERS));
    res.end('Server Error');
  }
}

// ── §9 API: File & Media Servers ─────────────────────────────
/**
 * 傳回指定 Markdown 檔案的原始內容（GET /api/file?path=...）。
 * 包含路徑遍歷防護與 symlink 逃逸檢查；所有路徑均限制在 mdRoot 內。
 *
 * @param {http.IncomingMessage} req   - HTTP 請求物件
 * @param {http.ServerResponse}  res   - HTTP 回應物件
 * @param {Object}               query - 查詢參數，必須包含 `path`；可選 `line`（開啟時捲動至目標行）
 */
async function handleFile(req, res, query) {
  const filePath = query.path;
  if (!filePath) {
    return sendJSON(res, 400, { error: 'Missing path parameter' });
  }

  const line = query.line;
  if (line) {
    console.log(`[API File] Reading file "${filePath}" with requested line: ${line}`);
  }

  if (filePath.includes('\0')) {
    return sendJSON(res, 400, { error: 'Invalid path' });
  }

  const fullPath = path.join(getMdRoot(), filePath);
  const resolved = path.resolve(fullPath);

  // Check for path traversal using path.relative to prevent partial-name matching
  const relative = path.relative(getMdRoot(), resolved);
  // Inside the vault, not hidden (.obsidian/.git/...), and a Markdown document.
  const isSafe = !relative.startsWith('..') && !path.isAbsolute(relative) &&
                 !hasHiddenSegment(relative) && isMarkdownPath(resolved);

  if (!isSafe) {
    return sendJSON(res, 403, { error: 'Access denied' });
  }

  try {
    // Reject symlinks that escape the vault (realpath throws ENOENT → 404 below)
    if (!(await isRealPathWithinMdRoot(resolved))) {
      return sendJSON(res, 403, { error: 'Access denied' });
    }
    const raw = await fs.promises.readFile(resolved, 'utf-8');
    sendJSON(res, 200, { content: raw, path: filePath, line: line || null });
  } catch (err) {
    sendJSON(res, 404, { error: 'File not found: ' + filePath });
  }
}

// ── API: Media & Image File Server ───────────────────────────
/**
 * 提供 Markdown 文件引用的媒體檔案（圖片、PDF、音訊等，GET /api/media?path=...）。
 * 支援多層路徑解析策略：
 *   1. 相對於文件資料夾（query.doc 指定文件位置）
 *   2. 相對於 mdRoot 根目錄
 *   3. 全庫模糊搜尋（依 basename 比對）
 * 包含 MIME 類型推斷、ETag + Cache-Control、單一範圍請求（Range → 206/416）支援。
 *
 * @param {http.IncomingMessage} req   - HTTP 請求物件（可含 Range 標頭）
 * @param {http.ServerResponse}  res   - HTTP 回應物件
 * @param {Object}               query - 查詢參數，必須包含 `path`；可選 `doc`（來源文件路徑）
 */
async function handleMedia(req, res, query) {
  let rawPath = query.path ? safeDecodeURIComponent(query.path).trim() : '';
  if (!rawPath) {
    res.writeHead(400, Object.assign({ 'Content-Type': 'text/plain' }, SECURITY_HEADERS));
    return res.end('Missing path parameter');
  }

  // Normalize Windows path separators
  if (rawPath.includes('\\')) {
    rawPath = rawPath.replace(/\\/g, '/');
  }
  const baseName = path.basename(rawPath);
  const docPath = query.doc ? safeDecodeURIComponent(query.doc).trim() : '';
  const docFolder = docPath ? path.dirname(docPath) : '';

  const mdRoot = getMdRoot();
  let resolvedPath = null;

  // Candidate paths to check in order of priority (Climb from docFolder up to mdRoot)
  const candidates = [];

  let currFolder = docFolder;
  while (true) {
    if (currFolder && currFolder !== '.') {
      candidates.push(path.join(mdRoot, currFolder, rawPath));
      candidates.push(path.join(mdRoot, currFolder, baseName));
      candidates.push(path.join(mdRoot, currFolder, 'z-附件', baseName));
      candidates.push(path.join(mdRoot, currFolder, 'attachments', baseName));
      candidates.push(path.join(mdRoot, currFolder, 'media', baseName));
    } else {
      candidates.push(path.join(mdRoot, rawPath));
      candidates.push(path.join(mdRoot, baseName));
      candidates.push(path.join(mdRoot, 'z-附件', baseName));
      candidates.push(path.join(mdRoot, 'attachments', baseName));
      candidates.push(path.join(mdRoot, 'media', baseName));
    }
    if (!currFolder || currFolder === '.' || currFolder === '/' || currFolder === '') break;
    const parent = path.dirname(currFolder);
    if (parent === currFolder) break;
    currFolder = (parent === '.' || parent === '/') ? '' : parent;
  }

  // Only image/PDF attachments are served. Anything else (.md, .json, .zip,
  // desktop.ini, ...) is not media and must go through the Markdown endpoints.
  const MEDIA_MIME_TYPES = {
    '.png': 'image/png',
    '.jpg': 'image/jpeg',
    '.jpeg': 'image/jpeg',
    '.gif': 'image/gif',
    '.svg': 'image/svg+xml',
    '.webp': 'image/webp',
    '.ico': 'image/x-icon',
    '.bmp': 'image/bmp',
    '.pdf': 'application/pdf'
  };
  if (!MEDIA_MIME_TYPES[path.extname(baseName).toLowerCase()]) {
    res.writeHead(404, Object.assign({ 'Content-Type': 'text/plain' }, SECURITY_HEADERS));
    return res.end('Media not found');
  }

  for (const cand of candidates) {
    // Discard out-of-vault and hidden candidates BEFORE touching the disk, so
    // the response can never reveal whether a file outside the vault exists,
    // and a bad early candidate cannot shadow a valid later one.
    const candRel = path.relative(mdRoot, path.resolve(cand));
    if (candRel.startsWith('..') || path.isAbsolute(candRel) || hasHiddenSegment(candRel)) continue;
    if (!MEDIA_MIME_TYPES[path.extname(cand).toLowerCase()]) continue;
    try {
      const stat = await fs.promises.stat(cand);
      if (stat.isFile()) {
        resolvedPath = cand;
        break;
      }
    } catch (_) {}
  }

  if (!resolvedPath) {
    res.writeHead(404, Object.assign({ 'Content-Type': 'text/plain' }, SECURITY_HEADERS));
    return res.end('Media not found');
  }

  // Security check: ensure resolvedPath stays within mdRoot
  const relative = path.relative(mdRoot, resolvedPath);
  const isSafe = !relative.startsWith('..') && !path.isAbsolute(relative);
  if (!isSafe) {
    res.writeHead(403, Object.assign({ 'Content-Type': 'text/plain' }, SECURITY_HEADERS));
    return res.end('Access denied');
  }

  // Symlink escape check: canonical target must stay within the vault
  if (!(await isRealPathWithinMdRoot(resolvedPath))) {
    res.writeHead(403, Object.assign({ 'Content-Type': 'text/plain' }, SECURITY_HEADERS));
    return res.end('Access denied');
  }

  const ext = path.extname(resolvedPath).toLowerCase();
  const contentType = MEDIA_MIME_TYPES[ext];

  try {
    const stat = await fs.promises.stat(resolvedPath);
    const etag = `W/"${stat.size}-${stat.mtimeMs}"`;
    if (req.headers['if-none-match'] === etag) {
      res.writeHead(304, Object.assign({ 'ETag': etag, 'Cache-Control': 'public, max-age=86400' }, SECURITY_HEADERS));
      return res.end();
    }

    // Byte ranges (PDF viewers, Safari, resumed downloads). The ETag is weak, and
    // If-Range needs a strong validator, so a conditional range request is
    // answered with the whole file rather than risk splicing two versions.
    const range = req.headers['if-range'] ? null : parseByteRange(req.headers['range'], stat.size);
    if (range && range.unsatisfiable) {
      res.writeHead(416, Object.assign({
        'Content-Range': `bytes */${stat.size}`,
        'Content-Type': 'text/plain'
      }, SECURITY_HEADERS));
      return res.end();
    }

    const mediaHeaders = {
      'Content-Type': contentType,
      'Content-Length': range ? range.end - range.start + 1 : stat.size,
      'Accept-Ranges': 'bytes',
      'ETag': etag,
      'Cache-Control': 'public, max-age=86400'
    };
    if (range) mediaHeaders['Content-Range'] = `bytes ${range.start}-${range.end}/${stat.size}`;
    // Directly navigating to a vault .svg serves an executable same-origin document.
    // A restrictive CSP neutralizes any embedded script without affecting <img> use.
    if (ext === '.svg') {
      mediaHeaders['Content-Security-Policy'] = "default-src 'none'; style-src 'unsafe-inline'";
    }

    if (req.method === 'HEAD') {
      res.writeHead(range ? 206 : 200, Object.assign({}, SECURITY_HEADERS, mediaHeaders));
      return res.end();
    }

    const stream = fs.createReadStream(resolvedPath, range ? { start: range.start, end: range.end } : undefined);
    res.writeHead(range ? 206 : 200, Object.assign({}, SECURITY_HEADERS, mediaHeaders));

    stream.on('error', (streamErr) => {
      Logger.error('Media', `Error streaming media file "${resolvedPath}"`, streamErr, req);
      if (!res.headersSent) {
        res.writeHead(500, Object.assign({ 'Content-Type': 'text/plain' }, SECURITY_HEADERS));
      }
      res.end();
      stream.destroy();
    });

    stream.pipe(res);
    // Destroy the source stream on early client disconnect to avoid fd/buffer leaks.
    const closeStream = () => stream.destroy();
    req.once('close', closeStream);
    res.once('close', closeStream);
  } catch (err) {
    res.writeHead(500, Object.assign({ 'Content-Type': 'text/plain' }, SECURITY_HEADERS));
    res.end('Error serving media');
  }
}


/**
 * 渲染大型 Markdown 檔案的指定分塊（GET /api/render?path=...&chunk=N）。
 * 大型檔案（> 1MB）分為多個分塊以避免一次性渲染阻塞主線程。
 * 渲染工作透過 Worker Thread Pool 非同步執行；結果加入 LRU 記憶體快取。
 *
 * @param {http.IncomingMessage} req   - HTTP 請求物件
 * @param {http.ServerResponse}  res   - HTTP 回應物件
 * @param {Object}               query - 查詢參數：path（必要）、chunk（可選，預設 0）
 */
async function handleRender(req, res, query) {
  let filePath = query.path;
  if (!filePath || filePath.includes('\0')) {
    return sendJSON(res, 400, { error: 'Invalid path' });
  }

  // Normalize path segments (remove spaces around slashes)
  filePath = filePath.replace(/\\/g, '/').split('/').map(s => s.trim()).filter(Boolean).join('/');

  const { root, fsRel } = resolveRoot(filePath);
  if (!root) return sendJSON(res, 404, { error: 'File not found: ' + filePath });
  let resolved = path.resolve(path.join(root, fsRel));

  // Fallback: if resolved file doesn't exist directly, try with .md extension
  if (!fs.existsSync(resolved) && !filePath.endsWith('.md')) {
    const mdCandidate = path.resolve(path.join(root, fsRel + '.md'));
    if (fs.existsSync(mdCandidate)) {
      resolved = mdCandidate;
      filePath = filePath + '.md';
    }
  }

  const relative = path.relative(root, resolved);
  const isSafe = !relative.startsWith('..') && !path.isAbsolute(relative) &&
                 !hasHiddenSegment(relative) && isMarkdownPath(resolved);
  if (!isSafe) return sendJSON(res, 403, { error: 'Access denied' });

  try {
    const renderStart = Date.now();
    const stat = await fs.promises.stat(resolved);
    // Symlink escape check: canonical target must stay within its root
    if (!(await isRealPathWithinRoot(root, resolved))) {
      return sendJSON(res, 403, { error: 'Access denied' });
    }
    const etag = `W/"${stat.size}-${stat.mtimeMs}"`;
    if (req.headers['if-none-match'] === etag) {
      Logger.info('Render', `Loaded document (cached 304): "${filePath}" (${Date.now() - renderStart}ms)`, req, { path: filePath });
      res.writeHead(304, Object.assign({ 'ETag': etag, 'Cache-Control': 'no-cache' }, SECURITY_HEADERS));
      res.end();
      return;
    }

    let raw = await fs.promises.readFile(resolved, 'utf-8');

    // Strip frontmatter before rendering (O(1) fast scanning without regex string-duplication)
    const { body: renderedBody, frontmatter, lineOffset } = stripFrontmatter(raw);

    const abortCtrl = new AbortController();
    req.on('close', () => {
      try { abortCtrl.abort(); } catch (_) {}
    });

    // Offload CPU-bound rendering to worker thread pool
    const html = await renderWithWorker(renderedBody, filePath, lineOffset, abortCtrl.signal);
    Logger.info('Render', `Loaded document: "${filePath}" (${Date.now() - renderStart}ms)`, req, { path: filePath });

    // Encode frontmatter as base64 in response header (avoids JSON wrapping the HTML)
    const metaHeader = Buffer.from(JSON.stringify(frontmatter), 'utf-8').toString('base64');

    const responseHeaders = Object.assign({
      'Content-Type': 'text/html; charset=utf-8',
      'ETag': etag,
      'Cache-Control': 'no-cache',
      'X-Document-Meta': metaHeader,
      // Body varies with Accept-Encoding (gzip below); keep shared caches honest.
      'Vary': 'Accept-Encoding',
    }, SECURITY_HEADERS);

    // Gzip compress if client supports it — reduces payload ~10x
    const acceptEncoding = req.headers['accept-encoding'] || '';
    if (acceptEncoding.includes('gzip')) {
      zlib.gzip(Buffer.from(html, 'utf-8'), { level: zlib.constants.Z_BEST_SPEED }, (err, compressed) => {
        if (err) {
          res.writeHead(200, responseHeaders);
          res.end(html);
          return;
        }
        res.writeHead(200, Object.assign(responseHeaders, {
          'Content-Encoding': 'gzip',
          'Content-Length': compressed.length,
        }));
        res.end(compressed);
      });
    } else {
      res.writeHead(200, responseHeaders);
      res.end(html);
    }
  } catch (err) {
    if (err.message === 'Render cancelled by client' || req.destroyed) return;
    if (err.code === 'ENOENT') {
      return sendJSON(res, 404, { error: 'File not found: ' + filePath });
    }
    if (err.statusCode === 503 || err.code === 'QUEUE_FULL') {
      return sendJSON(res, 503, { error: 'Render queue is full' });
    }
    Logger.error('Render', `Error rendering file ${filePath}: ${err.message}`, err);
    sendJSON(res, 500, { error: 'Internal Server Error' });
  }
}

// ── §10 API: Large-File Chunked Rendering ─────────────────────────────────
// Multi-root path resolution. Dictionary files live outside the vault in
// config.settings.dictionaryPath and are addressed with a `dict:` prefix that rides
// through the client's opaque path string. `fsRel` is joined against the root on
// disk; `relPath` keeps the `dict:` prefix so cache keys / response `file` never
// collide with same-named vault files.
function resolveRoot(filePath) {
  const p = String(filePath || '');
  if (p.startsWith('dict:')) {
    // getDictionaryPath() is null while the dictionary feature is disabled, so
    // dictionary files stop being readable the moment it is switched off.
    return { root: getDictionaryPath(), fsRel: p.slice(5), relPath: p };
  }
  return { root: getMdRoot(), fsRel: p, relPath: p };
}

// Normalizes + resolves a markdown path with the same traversal guard as handleRender.
function resolveMdPath(filePath) {
  let p = String(filePath || '').replace(/\\/g, '/').split('/').map(s => s.trim()).filter(Boolean).join('/');
  if (!p || p.includes('\0')) return null;
  const { root, fsRel, relPath } = resolveRoot(p);
  if (!root) return null;
  let resolved = path.resolve(path.join(root, fsRel));
  let outFsRel = fsRel;
  let outRelPath = relPath;
  if (!fs.existsSync(resolved) && !fsRel.endsWith('.md')) {
    const candidate = path.resolve(path.join(root, fsRel + '.md'));
    if (fs.existsSync(candidate)) { resolved = candidate; outFsRel = fsRel + '.md'; outRelPath = relPath + '.md'; }
  }
  const relative = path.relative(root, resolved);
  const isSafe = !relative.startsWith('..') && !path.isAbsolute(relative) &&
                 !hasHiddenSegment(relative) && isMarkdownPath(resolved);
  if (!isSafe) return null;
  return { resolved, relPath: outRelPath, root };
}

/**
 * 傳回講記所在資料夾的科判樹（GET /api/kepan?path=...，v4.21.0）。
 * 資料夾不是科判系列（科判標題太少）時回傳 `{ kepan: null }`，前端照常顯示「大綱」。
 * 樹依資料夾內檔案數與最新修改時間快取；ETag 也用同一組資訊，未變時回 304。
 *
 * @param {http.IncomingMessage} req   - HTTP 請求物件
 * @param {http.ServerResponse}  res   - HTTP 回應物件
 * @param {Object}               query - 查詢參數，必須包含 `path`（某一篇講記）
 */
async function handleKepan(req, res, query) {
  const r = resolveMdPath(query.path);
  if (!r) return sendJSON(res, 404, { error: 'File not found' });
  // 只處理主經庫；辭典等其他根目錄沒有科判
  if (path.resolve(r.root) !== path.resolve(getMdRoot())) return sendJSON(res, 200, { kepan: null });
  try {
    if (!fs.existsSync(r.resolved)) return sendJSON(res, 404, { error: 'File not found' });
    if (!(await isRealPathWithinRoot(r.root, r.resolved))) {
      return sendJSON(res, 403, { error: 'Access denied' });
    }
    const rel = path.relative(r.root, r.resolved).split(path.sep).join('/');
    const payload = await kepan.getKepanForFile(r.root, rel);
    if (!payload) return sendJSON(res, 200, { kepan: null });
    // 本篇沒有科判標題，但同一部經有：回傳其他講次，側欄提示可以去看（v4.27.15）
    const body = JSON.stringify(payload.none ? { kepan: null, nearby: payload } : { kepan: payload });
    const etag = `W/"kepan-${body.length}-${crypto.createHash('sha1').update(body).digest('hex').slice(0, 16)}"`;
    if (req.headers['if-none-match'] === etag) {
      res.writeHead(304, Object.assign({ 'ETag': etag, 'Cache-Control': 'no-cache' }, SECURITY_HEADERS));
      return res.end();
    }
    return sendCompressed(req, res, 200, Object.assign({
      'Content-Type': 'application/json; charset=utf-8',
      'ETag': etag,
      'Cache-Control': 'no-cache',
    }, SECURITY_HEADERS), Buffer.from(body, 'utf-8'));
  } catch (err) {
    Logger.warn('Kepan', `科判樹建立失敗：${r.relPath}：${err.message}`, req);
    return sendJSON(res, 500, { error: 'Failed to build kepan tree' });
  }
}

/**
 * 科判心智圖末端科的經文（GET /api/kepan/sutra?path=...&lines=12,40,...）。
 * lines 是該篇科判標題的行號（與 /api/kepan 的行號相同，含 frontmatter），一次最多 KEPAN_SUTRA_MAX_LINES 個。
 * 回傳 `{ texts: { 行號: 經文 } }`，抽取規則見 lib/kepan.js sutraAt()。
 * 加 `explain=1&ends=…`（與 lines 一一對應的下一科行號，0＝檔尾）改回該科的解釋（explainAt()，心智圖「解釋」開關）。
 * 檔案權限與 /api/kepan 相同：只限主經庫、不可經符號連結逃出根目錄。
 */
const KEPAN_SUTRA_MAX_LINES = 300;
async function handleKepanSutra(req, res, query) {
  const r = resolveMdPath(query.path);
  if (!r) return sendJSON(res, 404, { error: 'File not found' });
  if (path.resolve(r.root) !== path.resolve(getMdRoot())) return sendJSON(res, 200, { texts: {} });
  const nums = String(query.lines || '').split(',').map(x => Number(x)).filter(n => Number.isInteger(n) && n > 0);
  if (!nums.length || nums.length > KEPAN_SUTRA_MAX_LINES) return sendJSON(res, 400, { error: 'Bad lines' });
  try {
    if (!(await isRealPathWithinRoot(r.root, r.resolved))) return sendJSON(res, 403, { error: 'Access denied' });
    const text = await fs.promises.readFile(r.resolved, 'utf8');
    const lines = text.split(/\r?\n/);
    // 心智圖選字「複製（附出處）」：選的字從第幾行開始（find＝選取的字，lines 只給該科的行號）
    if (typeof query.find === 'string' && query.find) {
      return sendJSON(res, 200, { line: kepan.locateText(lines, nums[0], query.find.slice(0, 200)) });
    }
    const texts = {};
    if (query.explain === '1') {
      // 解釋：ends 與 lines 一一對應，是閱讀順序下一科的行號（0＝到檔尾）
      const ends = String(query.ends || '').split(',').map(x => Number(x));
      const raw = String(query.lines || '').split(',');
      raw.forEach((x, i) => { const n = Number(x); if (Number.isInteger(n) && n > 0 && n <= lines.length) texts[n] = kepan.explainAt(lines, n, Number.isInteger(ends[i]) && ends[i] > 0 ? ends[i] : 0); });
    } else {
      for (const n of nums) if (n <= lines.length) texts[n] = kepan.sutraAt(lines, n);
    }
    const body = JSON.stringify({ texts });
    return sendCompressed(req, res, 200, Object.assign({
      'Content-Type': 'application/json; charset=utf-8',
      'Cache-Control': 'no-cache',
    }, SECURITY_HEADERS), Buffer.from(body, 'utf-8'));
  } catch (err) {
    if (err && err.code === 'ENOENT') return sendJSON(res, 404, { error: 'File not found' });
    Logger.warn('Kepan', `經文擷取失敗：${r.relPath}：${err.message}`, req);
    return sendJSON(res, 500, { error: 'Failed to read sutra text' });
  }
}

/**
 * 傳回大型 Markdown 檔案的 Section Index（GET /api/section-index?path=...）。
 * 若檔案小於 LARGE_FILE_MIN_BYTES（1MB），回傳 `{ large: false }`，前端以普通模式渲染。
 * 若超過閾值，回傳 Section Index 供前端進行虛擬化分塊渲染。
 * Section Index 由 Worker Thread Pool 建立並快取於記憶體與磁碟（.bin）。
 *
 * @param {http.IncomingMessage} req   - HTTP 請求物件
 * @param {http.ServerResponse}  res   - HTTP 回應物件
 * @param {Object}               query - 查詢參數，必須包含 `path`
 */
async function handleSectionIndex(req, res, query) {
  const r = resolveMdPath(query.path);
  if (!r) return sendJSON(res, 404, { error: 'File not found' });

  try {
    const stat = await fs.promises.stat(r.resolved);
    // Symlink escape check: canonical target must stay within the vault
    if (!(await isRealPathWithinRoot(r.root, r.resolved))) {
      return sendJSON(res, 403, { error: 'Access denied' });
    }
    if (stat.size < LARGE_FILE_MIN_BYTES) {
      return sendJSON(res, 200, { large: false });
    }
    const idx = await getSectionIndex(r.resolved, stat, r.relPath);
    if (!idx || idx.entries.length === 0) {
      return sendJSON(res, 200, { large: false });
    }

    const etag = `W/"${stat.size}-${stat.mtimeMs}-fm"`;
    if (req.headers['if-none-match'] === etag) {
      Logger.info('Render', `Loaded document (virtualized 304): "${r.relPath}"`, req, { path: r.relPath });
      res.writeHead(304, Object.assign({ 'ETag': etag, 'Cache-Control': 'no-cache' }, SECURITY_HEADERS));
      res.end();
      return;
    }

    // Trimmed client payload: only what the frontend needs for TOC + navigation.
    const entries = idx.entries.map(e => ({
      h: e.headword,
      ls: e.lineStart,
      le: e.lineEnd,
      level: e.level || (e.groupIdx > 0 ? e.groupIdx : 1)
    }));
    // Groups are the shallower headings (e.g. 卷/品 above the deepest-level
    // entries). The TOC interleaves them with entries, so it needs their level
    // and source line; without them the sidebar outline showed only the deepest
    // heading level of a large file.
    const groups = (idx.groups || []).map(g => ({ h: g.headword, level: g.level || 1, ls: g.lineStart || 0, first: g.firstEntry, last: g.lastEntry }));
    // Precomputed chunk boundaries (byte-bounded), so the client requests exactly
    // the ranges the chunk renderer will produce — no off-by-whole-chunk drift.
    const chunks = computeChunkRanges(idx);

    // Count a large-file open as a "view" so virtualized reads are visible to
    // analytics. `/api/section-index` is fetched once per open (mirroring the
    // Render log in handleRender); we log on the fresh-200 path only, matching
    // handleRender's skip on 304. Never log here per-chunk — that would inflate
    // views by the number of scrolled chunks.
    Logger.info('Render', `Loaded document (virtualized): "${r.relPath}"`, req, { path: r.relPath });

    // Frontmatter (title/author/…) for the content header; the virtual path
    // never reads the whole file, so read just its head.
    const frontmatter = await readFrontmatterHead(r.resolved);

    res.setHeader('ETag', etag);
    sendJSON(res, 200, {
      large: true,
      frontmatter,
      file: idx.relPath,
      entryLevel: idx.entryLevel,
      preambleLineCount: idx.preambleLineCount,
      totalLines: idx.totalLines,
      entries,
      groups,
      chunks,
    });
  } catch (err) {
    sendJSON(res, 404, { error: 'File not found: ' + query.path });
  }
}

// Reads only the head of a file and parses its YAML frontmatter (if any).
const FRONTMATTER_HEAD_BYTES = 64 * 1024;
async function readFrontmatterHead(fullPath) {
  let fh;
  try {
    fh = await fs.promises.open(fullPath, 'r');
    const buf = Buffer.alloc(FRONTMATTER_HEAD_BYTES);
    const { bytesRead } = await fh.read(buf, 0, FRONTMATTER_HEAD_BYTES, 0);
    return stripFrontmatter(buf.subarray(0, bytesRead).toString('utf-8')).frontmatter || {};
  } catch (_) {
    return {};
  } finally {
    if (fh) await fh.close().catch(() => {});
  }
}

// ── API: Chunked Render (renders a slice of a large file) ─────────────────
const CHUNK_ENTRIES = 100;     // default max entries per chunk
const CHUNK_MAX_BYTES = 262144; // 256KB safety cap per render job

// Deterministic tiling of a large file's entries into byte-bounded chunks.
// Mirrors handleRenderChunk's from/to clamping exactly, so the client can
// request chunks by their precomputed [from, to] boundaries.
function computeChunkRanges(idx) {
  const total = idx.entries.length;
  const ranges = [];
  let from = 0;
  while (from < total) {
    let to = Math.min(from + CHUNK_ENTRIES - 1, total - 1);
    let start = (from === 0) ? 0 : idx.entries[from].offset;
    let end = idx.entries[to].offset + idx.entries[to].len;
    while (to > from && (end - start) > CHUNK_MAX_BYTES) {
      to--;
      end = idx.entries[to].offset + idx.entries[to].len;
    }
    ranges.push({
      from,
      to,
      lineStart: (from === 0) ? 1 : idx.entries[from].lineStart,
    });
    from = to + 1;
  }
  return ranges;
}

async function handleRenderChunk(req, res, query) {
  const r = resolveMdPath(query.path);
  if (!r) return sendJSON(res, 404, { error: 'File not found' });

  let from = parseInt(query.from, 10);
  let to = parseInt(query.to, 10);
  if (Number.isNaN(from) || Number.isNaN(to) || from < 0 || to < from) {
    return sendJSON(res, 400, { error: 'Invalid from/to range' });
  }

  try {
    const stat = await fs.promises.stat(r.resolved);
    // Symlink escape check: canonical target must stay within the vault
    if (!(await isRealPathWithinRoot(r.root, r.resolved))) {
      return sendJSON(res, 403, { error: 'Access denied' });
    }
    if (stat.size < LARGE_FILE_MIN_BYTES) {
      return handleRender(req, res, query); // small file: full render
    }
    const idx = await getSectionIndex(r.resolved, stat, r.relPath);
    if (!idx || idx.entries.length === 0) {
      return handleRender(req, res, query);
    }

    const total = idx.entries.length;
    from = Math.max(0, Math.min(from, total - 1));
    to = Math.max(from, Math.min(to, total - 1));
    if (to - from + 1 > CHUNK_ENTRIES) to = from + CHUNK_ENTRIES - 1;

    let start = (from === 0) ? 0 : idx.entries[from].offset;
    let end = idx.entries[to].offset + idx.entries[to].len;
    while (to > from && (end - start) > CHUNK_MAX_BYTES) {
      to--;
      end = idx.entries[to].offset + idx.entries[to].len;
    }

    let lineOffset = (from === 0) ? 0 : (idx.entries[from].lineStart - 1);
    const byteLen = end - start;

    // Answer conditional requests BEFORE reading and rendering: the ETag only
    // depends on the file version and the clamped range, so a 304 needs neither.
    const etag = `W/"${stat.size}-${stat.mtimeMs}-${from}-${to}-fm"`;
    if (req.headers['if-none-match'] === etag) {
      res.writeHead(304, Object.assign({ 'ETag': etag, 'Cache-Control': 'no-cache' }, SECURITY_HEADERS));
      res.end();
      return;
    }

    const fh = await fs.promises.open(r.resolved, 'r');
    let body;
    try {
      const buf = Buffer.alloc(byteLen);
      const { bytesRead } = await fh.read(buf, 0, byteLen, start);
      // The section index is keyed on size+mtime, but the file can still be
      // truncated between stat() and read(). Never render a zero-padded tail.
      if (bytesRead !== byteLen) {
        const err = new Error('File changed while reading chunk');
        err.code = 'ENOENT';
        throw err;
      }
      body = buf.toString('utf-8');
    } finally {
      await fh.close();
    }
    // The first chunk starts at byte 0, so it carries the YAML frontmatter.
    // Strip it like handleRender does; otherwise marked shows it as an <hr>
    // plus a setext <h2> of the raw key/value lines.
    if (from === 0) {
      const fm = stripFrontmatter(body);
      body = fm.body;
      lineOffset = fm.lineOffset;
    }

    const abortCtrl = new AbortController();
    req.on('close', () => {
      try { abortCtrl.abort(); } catch (_) {}
    });

    const html = await renderWithWorker(body, r.relPath, lineOffset, abortCtrl.signal);

    const metaHeader = Buffer.from(JSON.stringify({
      from,
      to,
      lineStart: (from === 0) ? 1 : idx.entries[from].lineStart,
      totalEntries: total,
    }), 'utf-8').toString('base64');

    const responseHeaders = Object.assign({
      'Content-Type': 'text/html; charset=utf-8',
      'ETag': etag,
      'Cache-Control': 'no-cache',
      'X-Chunk-Meta': metaHeader,
      // Body varies with Accept-Encoding (gzip below); keep shared caches honest.
      'Vary': 'Accept-Encoding',
    }, SECURITY_HEADERS);

    const acceptEncoding = req.headers['accept-encoding'] || '';
    if (acceptEncoding.includes('gzip')) {
      zlib.gzip(Buffer.from(html, 'utf-8'), { level: zlib.constants.Z_BEST_SPEED }, (err, compressed) => {
        if (err) {
          res.writeHead(200, responseHeaders);
          res.end(html);
          return;
        }
        res.writeHead(200, Object.assign(responseHeaders, { 'Content-Encoding': 'gzip', 'Content-Length': compressed.length }));
        res.end(compressed);
      });
    } else {
      res.writeHead(200, responseHeaders);
      res.end(html);
    }
  } catch (err) {
    if (err.message === 'Render cancelled by client' || req.destroyed) return;
    if (err.code === 'ENOENT') {
      return sendJSON(res, 404, { error: 'File not found: ' + (query && query.path) });
    }
    if (err.statusCode === 503 || err.code === 'QUEUE_FULL') {
      return sendJSON(res, 503, { error: 'Render queue is full' });
    }
    Logger.error('Render', `Error rendering chunk for ${query && query.path}: ${err.message}`, err);
    sendJSON(res, 500, { error: 'Internal Server Error' });
  }
}

// ── §14 Search Handlers (Full-Text, Filename, In-Page) ───────
async function collectFilesAsync(dir, relativePath = '') {
  let entries;
  try {
    entries = await fs.promises.readdir(dir, { withFileTypes: true });
  } catch (err) {
    return [];
  }
  let files = [];
  const promises = [];
  for (const entry of entries) {
    if (entry.name.startsWith('.')) continue;
    const fullPath = path.join(dir, entry.name);
    const relPath = relativePath ? relativePath + '/' + entry.name : entry.name;
    if (entry.isDirectory()) {
      promises.push(
        collectFilesAsync(fullPath, relPath).then(subFiles => {
          files = files.concat(subFiles);
        })
      );
    } else if (entry.name.endsWith('.md')) {
      files.push({ fullPath, relPath, name: entry.name });
    }
  }
  await Promise.all(promises);
  return files;
}

function flattenTreeToFiles(nodes, mdRoot) {
  const files = [];
  function walk(nodeList) {
    for (const node of nodeList) {
      if (node.type === 'directory' && node.children) {
        walk(node.children);
      } else if (node.type === 'file') {
        files.push({
          fullPath: path.join(mdRoot, node.path),
          relPath: node.path,
          name: node.name + '.md',
          size: node.size || 0
        });
      }
    }
  }
  walk(nodes);
  return files;
}

// ── §12 Full-Text Bigram Search Engine（狀態與常數）─────────────
// 注意：此處只有 searchIndex 狀態物件與快取路徑常數。實際的建置、
// 載入與儲存函式位於約 2030 行之後（「§12 (續)」標記處），因為
// §11 章節索引後來插在中間。直接跳到 §12 (續) 才找得到函式。
const SEARCH_INDEX_CACHE_FILE = path.join(INDEX_DIR, 'search-index-cache.json');
const SEARCH_INDEX_CACHE_BIN = path.join(INDEX_DIR, 'search-index-cache.bin');

let searchIndex = {
  ready: false,
  building: false,
  vaultSig: null,
  createdAt: null,
  fileList: [],         // [{ id, relPath, name, fullPath }]
  fileMap: new Map(),   // relPath -> fileId
  units: [],            // unitId -> { fileId, entryIndex(-1=whole file), headword, byteOffset, byteLength, lineStart }
  bigrams: new Map(),   // bigram (e.g. "成無") -> number or Uint16Array/Uint32Array of unitId
};

// ── §11 Document Section Index Engine ─────────────────────────
const LARGE_FILE_MIN_BYTES = 1024 * 1024; // files >= 1MB get a section index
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
    } catch (_) {}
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

// ── §12 (續) Full-Text Bigram Search Engine ───────────────────
// §11 的章節索引到此為止（setSectionIndex / buildSectionIndex /
// doSaveSectionIndexBin / saveAllSectionIndexes 等）。
//
// 以下才是 §12 的實作本體。開頭的 §12 標記（約 1520 行處）只放了
// searchIndex 狀態與快取路徑常數，實際函式全在這裡，因此依編號
// 閱讀會找不到東西——請以函式名 locate。
//
// computeVaultSignature 為 §11 與 §12 共用：兩者都以 vault 檔案清單的
// md5 指紋判斷快取是否過期。

/**
 * Computes a quick fingerprint of all files in vault based on path, size, and mtime
 */
function computeVaultSignature(files) {
  const sortedPaths = files.map(f => f.relPath).sort();
  const hash = crypto.createHash('md5');
  hash.update(`count:${sortedPaths.length}\n`);
  for (let i = 0; i < sortedPaths.length; i++) {
    hash.update(sortedPaths[i] + '\n');
  }
  return hash.digest('hex');
}

/**
 * Loads Bigram Index from binary disk cache (.bin) for ultra-fast startup and minimal RAM allocation
 */
async function loadSearchIndexFromBinCacheAsync(expectedVaultSig) {
  try {
    if (!fs.existsSync(SEARCH_INDEX_CACHE_BIN)) return false;
    Logger.info('Index', 'Loading Bigram Index from disk cache...');
    const loadStart = Date.now();
    const binBuf = await fs.promises.readFile(SEARCH_INDEX_CACHE_BIN);
    if (binBuf.length < 10) return false;

    // 新格式（BGX9，lib/bigram-store.js）：三段陣列直接使用，不逐筆解析
    if (binBuf.readUInt32BE(0) === MAGIC_PACKED) {
      const parsed = parseIndex(binBuf, expectedVaultSig);
      if (!parsed) return false;
      if (parsed.sigMismatch) {
        Logger.info('Index', `Disk cache signature mismatch (Expected: ${expectedVaultSig.substring(0, 8)}, Cached: ${String(parsed.vaultSig).substring(0, 8)}), rebuilding...`);
        return false;
      }
      let createdAt = null;
      try {
        const stat = await fs.promises.stat(SEARCH_INDEX_CACHE_BIN);
        createdAt = stat.mtime ? stat.mtime.toISOString() : null;
      } catch (_) {}
      searchIndex = {
        ready: true, building: false, vaultSig: expectedVaultSig, createdAt,
        fileList: parsed.fileList, fileMap: parsed.fileMap, units: parsed.units, bigrams: parsed.bigrams
      };
      const rssGb = (process.memoryUsage().rss / (1024 * 1024 * 1024)).toFixed(2);
      Logger.info('Index', `Loaded Bigram Index from disk cache: ${parsed.fileList.length} files, ${parsed.units.length} units, ${parsed.bigrams.size} bigrams (RSS: ${rssGb} GB) in ${Date.now() - loadStart}ms`);
      return true;
    }

    let readPos = 0;
    const magic = binBuf.readUInt32BE(readPos); readPos += 4;
    // v5 (BGX7/BGX8): punctuation + whitespace + newline transparent bigrams (loose search mode, v4.12.1)
    if (magic !== 0x42475837 && magic !== 0x42475838) return false;
    const isUint16Format = (magic === 0x42475837);

    const sigLen = binBuf.readUInt16BE(readPos); readPos += 2;
    const vaultSig = binBuf.toString('utf-8', readPos, readPos + sigLen); readPos += sigLen;

    if (vaultSig !== expectedVaultSig) {
      Logger.info('Index', `Disk cache signature mismatch (Expected: ${expectedVaultSig.substring(0, 8)}, Cached: ${vaultSig.substring(0, 8)}), rebuilding...`);
      return false;
    }

    const fileCount = binBuf.readUInt32BE(readPos); readPos += 4;
    const unitCount = binBuf.readUInt32BE(readPos); readPos += 4;
    const bigramCount = binBuf.readUInt32BE(readPos); readPos += 4;

    if (fileCount > 500000 || readPos + fileCount * 10 > binBuf.length) return false;
    if (unitCount > 5000000 || readPos + unitCount * 22 > binBuf.length) return false;
    if (bigramCount > 5000000 || readPos + bigramCount * 5 > binBuf.length) return false;

    const fileList = new Array(fileCount);
    const fileMap = new Map();
    for (let i = 0; i < fileCount; i++) {
      if (readPos + 4 > binBuf.length) return false;
      const id = binBuf.readUInt32BE(readPos); readPos += 4;

      if (readPos + 2 > binBuf.length) return false;
      const relLen = binBuf.readUInt16BE(readPos); readPos += 2;
      if (readPos + relLen > binBuf.length) return false;
      const relPath = binBuf.toString('utf-8', readPos, readPos + relLen); readPos += relLen;

      if (readPos + 2 > binBuf.length) return false;
      const nameLen = binBuf.readUInt16BE(readPos); readPos += 2;
      if (readPos + nameLen > binBuf.length) return false;
      const name = binBuf.toString('utf-8', readPos, readPos + nameLen); readPos += nameLen;

      if (readPos + 2 > binBuf.length) return false;
      const fullLen = binBuf.readUInt16BE(readPos); readPos += 2;
      if (readPos + fullLen > binBuf.length) return false;
      const fullPath = binBuf.toString('utf-8', readPos, readPos + fullLen); readPos += fullLen;

      const fileObj = { id, relPath, name, fullPath };
      fileList[i] = fileObj;
      fileMap.set(relPath, id);
    }

    const units = new Array(unitCount);
    for (let i = 0; i < unitCount; i++) {
      if (readPos + 12 > binBuf.length) return false;
      const unitId = binBuf.readUInt32BE(readPos); readPos += 4;
      const fileId = binBuf.readUInt32BE(readPos); readPos += 4;
      const entryIndex = binBuf.readInt32BE(readPos); readPos += 4;

      if (readPos + 2 > binBuf.length) return false;
      const headwordLen = binBuf.readUInt16BE(readPos); readPos += 2;
      if (readPos + headwordLen > binBuf.length) return false;
      const headword = binBuf.toString('utf-8', readPos, readPos + headwordLen); readPos += headwordLen;

      if (readPos + 12 > binBuf.length) return false;
      const byteOffset = binBuf.readUInt32BE(readPos); readPos += 4;
      const byteLength = binBuf.readUInt32BE(readPos); readPos += 4;
      const lineStart = binBuf.readUInt32BE(readPos); readPos += 4;

      units[unitId] = { unitId, fileId, entryIndex, headword, byteOffset, byteLength, lineStart };
    }

    const bigrams = new Map();
    const itemBytes = isUint16Format ? 2 : 4;
    for (let i = 0; i < bigramCount; i++) {
      if (readPos + 1 > binBuf.length) return false;
      const bgLen = binBuf.readUInt8(readPos); readPos += 1;
      if (readPos + bgLen + 4 > binBuf.length) return false;
      const bgStr = binBuf.toString('utf-8', readPos, readPos + bgLen); readPos += bgLen;
      const count = binBuf.readUInt32BE(readPos); readPos += 4;

      if (count === 1) {
        if (readPos + itemBytes > binBuf.length) return false;
        const singleId = isUint16Format ? binBuf.readUInt16BE(readPos) : binBuf.readUInt32BE(readPos);
        readPos += itemBytes;
        bigrams.set(bgStr, singleId);
      } else {
        if (readPos + count * itemBytes > binBuf.length) return false;
        const arr = isUint16Format ? new Uint16Array(count) : new Uint32Array(count);
        if (isUint16Format) {
          for (let j = 0; j < count; j++) {
            arr[j] = binBuf.readUInt16BE(readPos); readPos += 2;
          }
        } else {
          for (let j = 0; j < count; j++) {
            arr[j] = binBuf.readUInt32BE(readPos); readPos += 4;
          }
        }
        bigrams.set(bgStr, arr);
      }
    }

    let createdAt = null;
    try {
      const stat = await fs.promises.stat(SEARCH_INDEX_CACHE_BIN);
      createdAt = stat.mtime ? stat.mtime.toISOString() : null;
    } catch (_) {}

    // 舊格式（BGX7/BGX8）：轉成緊湊格式，並在背景改存新格式，下次啟動就不必逐筆解析
    const packed = PackedBigrams.fromMap(bigrams, { consume: true, sorted: true });
    searchIndex = {
      ready: true,
      building: false,
      vaultSig: expectedVaultSig,
      createdAt,
      fileList,
      fileMap,
      units,
      bigrams: packed
    };
    setImmediate(() => {
      saveSearchIndexBinCacheAsync(expectedVaultSig, fileList, units, packed).catch(() => {});
    });

    const loadRssGb = (process.memoryUsage().rss / (1024 * 1024 * 1024)).toFixed(2);
    Logger.info('Index', `Loaded legacy Bigram Index from disk cache: ${fileCount} files, ${unitCount} units, ${packed.size} bigrams (RSS: ${loadRssGb} GB) in ${Date.now() - loadStart}ms; converting to packed format`);
    if (global.gc) global.gc();
    return true;
  } catch (err) {
    // 冷快取讀取失敗屬設計路徑（將改由重建處理），降為 WARN 以免掩蓋真正的錯誤。
    Logger.warn('Index', 'Failed to read binary search index cache', err);
    return false;
  }
}

class ChunkedBinaryWriter {
  constructor(filePath, chunkSize = 1024 * 1024) {
    this.filePath = filePath;
    this.chunkSize = chunkSize;
    this.buffer = Buffer.allocUnsafe(chunkSize);
    this.offset = 0;
    this.stream = fs.createWriteStream(filePath, { highWaterMark: chunkSize });
    this.totalBytes = 0;
    this.error = null;
    this.stream.on('error', (err) => { this.error = err; });
  }

  async _flush() {
    if (this.offset === 0) return;
    if (this.error) throw this.error;
    const slice = Buffer.from(this.buffer.subarray(0, this.offset));
    this.offset = 0;
    if (!this.stream.write(slice)) {
      await new Promise((resolve, reject) => {
        const onDrain = () => { cleanup(); resolve(); };
        const onError = (err) => { cleanup(); reject(err); };
        const cleanup = () => {
          this.stream.removeListener('drain', onDrain);
          this.stream.removeListener('error', onError);
        };
        this.stream.on('drain', onDrain);
        this.stream.on('error', onError);
      });
    }
  }

  async writeUInt8(val) {
    if (this.offset + 1 > this.chunkSize) await this._flush();
    this.buffer.writeUInt8(val, this.offset);
    this.offset += 1;
    this.totalBytes += 1;
  }

  async writeUInt16BE(val) {
    if (this.offset + 2 > this.chunkSize) await this._flush();
    this.buffer.writeUInt16BE(val, this.offset);
    this.offset += 2;
    this.totalBytes += 2;
  }

  async writeInt32BE(val) {
    if (this.offset + 4 > this.chunkSize) await this._flush();
    this.buffer.writeInt32BE(val, this.offset);
    this.offset += 4;
    this.totalBytes += 4;
  }

  async writeUInt32BE(val) {
    if (this.offset + 4 > this.chunkSize) await this._flush();
    this.buffer.writeUInt32BE(val, this.offset);
    this.offset += 4;
    this.totalBytes += 4;
  }

  async writeBuffer(buf) {
    let bufOffset = 0;
    while (bufOffset < buf.length) {
      const available = this.chunkSize - this.offset;
      if (available === 0) {
        await this._flush();
        continue;
      }
      const toCopy = Math.min(available, buf.length - bufOffset);
      buf.copy(this.buffer, this.offset, bufOffset, bufOffset + toCopy);
      this.offset += toCopy;
      bufOffset += toCopy;
      this.totalBytes += toCopy;
    }
  }

  async close() {
    await this._flush();
    if (this.error) throw this.error;
    await new Promise((resolve, reject) => {
      this.stream.end((err) => {
        if (err || this.error) reject(err || this.error);
        else resolve();
      });
    });
  }
}

/**
 * Saves Bigram index as compact binary cache file (.bin) atomically (Crash-Safe)
 */
async function saveSearchIndexBinCacheAsync(vaultSig, fileList, units, bigrams) {
  // 新格式（BGX9）：檔頭＋三段連續陣列整段寫出。舊寫法每個數字 await 一次（1.37 億次，Mac 上最慢 190 秒）。
  const tmpCacheFile = SEARCH_INDEX_CACHE_BIN + '.tmp';
  let fh = null;
  try {
    const saveStart = Date.now();
    await fs.promises.mkdir(INDEX_DIR, { recursive: true });
    const parts = serializeIndex({ vaultSig, fileList, units, bigrams });
    fh = await fs.promises.open(tmpCacheFile, 'w');
    let totalBytes = 0;
    const CHUNK = 64 * 1024 * 1024;
    for (const part of parts) {
      for (let off = 0; off < part.length; off += CHUNK) {
        const chunk = part.subarray(off, Math.min(part.length, off + CHUNK));
        await fh.write(chunk, 0, chunk.length);
        totalBytes += chunk.length;
      }
    }
    await fh.close();
    fh = null;

    // Atomically rename temporary file for 100% crash-safe disk persistence
    await fs.promises.rename(tmpCacheFile, SEARCH_INDEX_CACHE_BIN);

    const sizeMb = (totalBytes / (1024 * 1024)).toFixed(1);
    const rssGb = (process.memoryUsage().rss / (1024 * 1024 * 1024)).toFixed(2);
    Logger.info('Index', `Saved Binary Bigram Index cache (${sizeMb} MB, ${units.length} units, RSS ${rssGb} GB) atomically in ${Date.now() - saveStart}ms`);
  } catch (err) {
    if (fh) { try { await fh.close(); } catch (_) {} }
    try { await fs.promises.unlink(tmpCacheFile); } catch (_) {}
    Logger.error('Index', 'Failed to save binary search index cache', err);
  }
}

/**
 * Tries to load the Bigram index from disk cache if vault fingerprint matches
 */
async function loadSearchIndexFromCacheAsync(expectedVaultSig) {
  // Binary cache is the only on-disk format (the legacy JSON cache is retired).
  return loadSearchIndexFromBinCacheAsync(expectedVaultSig);
}

/**
 * Saves the compiled Bigram index to disk cache for fast server restart
 */
async function saveSearchIndexCacheAsync(vaultSig, fileList, bigrams) {
  try {
    const saveStart = Date.now();
    const bigramsArr = Array.from(bigrams.entries());
    const data = {
      version: '1.0',
      builtAt: new Date().toISOString(),
      vaultSig,
      fileList,
      bigrams: bigramsArr
    };
    const jsonStr = JSON.stringify(data);
    await fs.promises.mkdir(INDEX_DIR, { recursive: true });
    await fs.promises.writeFile(SEARCH_INDEX_CACHE_FILE, jsonStr, 'utf-8');
    const sizeMb = (Buffer.byteLength(jsonStr) / (1024 * 1024)).toFixed(1);
    Logger.info('Index', `Saved Bigram Index to disk cache (${sizeMb} MB) in ${Date.now() - saveStart}ms`);
  } catch (err) {
    Logger.error('Index', 'Failed to save search index cache', err);
  }
}

function extractBigrams(text, onBigram) {
  if (!text || typeof onBigram !== 'function') return;
  const set = extractBigramsFromText(text);
  for (const bg of set) {
    onBigram(bg);
  }
}

function extractQueryBigrams(text) {
  return Array.from(extractBigramsFromText(text));
}

// Sorted-merge intersection of two ascending numeric arrays — O(n+m), zero heap
// allocation. Shared by full-vault search and dictionary full-text search.
function intersectSorted(a, b) {
  const result = [];
  let i = 0, j = 0;
  const aLen = a.length, bLen = b.length;
  while (i < aLen && j < bLen) {
    const av = a[i], bv = b[j];
    if (av < bv) i++;
    else if (av > bv) j++;
    else { result.push(av); i++; j++; }
  }
  return result;
}

function unionSorted(a, b) {
  const result = [];
  let i = 0, j = 0;
  const aLen = a.length, bLen = b.length;
  while (i < aLen && j < bLen) {
    const av = a[i], bv = b[j];
    if (av < bv) { result.push(av); i++; }
    else if (av > bv) { result.push(bv); j++; }
    else { result.push(av); i++; j++; }
  }
  while (i < aLen) result.push(a[i++]);
  while (j < bLen) result.push(b[j++]);
  return result;
}

/**
 * 是否啟用字組比對（簡繁變體，見 i18n/search-variants.js）。
 * `variants` 參數優先；未帶時沿用舊的 `s2t` 參數（未帶亦視為啟用，與舊預設相同）。
 * 用戶端在簡體顯示或開啟「簡繁字形一併比對」時送 variants=1，否則送 variants=0（字面比對）。
 */
function isVariantSearch(query) {
  const on = v => v === '1' || v === 'true';
  if (query.variants !== undefined) return on(query.variants);
  return query.s2t !== undefined ? on(query.s2t) : true;
}

/**
 * 單一查詢 bigram 的 posting（已排序的 unit ID）。字組比對時取所有字組組合的聯集；
 * 組合數超過上限時回傳 null，表示此 bigram 不參與縮小範圍。
 */
function bigramPosting(bigrams, bg, variants) {
  if (!variants) {
    const val = bigrams.get(bg);
    if (val === undefined || val === null) return [];
    return typeof val === 'number' ? [val] : val;
  }
  const combos = searchVariants.expandBigram(bg, searchVariants.DEFAULT_BIGRAM_CAP);
  if (!combos) return null;
  let acc = null;
  for (const c of combos) {
    const val = bigrams.get(c);
    if (val === undefined || val === null) continue;
    const posting = typeof val === 'number' ? [val] : val;
    acc = acc === null ? posting : unionSorted(acc, posting);
  }
  return acc || [];
}

/**
 * 以 Bigram 倒排索引求多詞 AND 的候選 unit（sorted-merge 交集，零 Set 配置）。
 * @param {Map} bigrams - 索引 bigram → posting
 * @param {string[]} terms - 查詢詞
 * @param {boolean} variants - 是否字組比對
 * @param {function(string): number} termLength - 用於判斷詞長是否 ≥ 2（寬鬆模式先去標點）
 * @returns {number[]|null} 候選 unit ID；null 表示索引無法縮小範圍（需全掃描）
 */
function indexCandidates(bigrams, terms, variants, termLength) {
  let finalCandidates = null;
  for (const term of terms) {
    if (termLength(term) < 2) continue;
    const qBigrams = extractQueryBigrams(term);
    if (qBigrams.length === 0) continue;

    let termCandidates = null;
    for (const bg of qBigrams) {
      const posting = bigramPosting(bigrams, bg, variants);
      if (posting === null) continue;
      if (posting.length === 0) { termCandidates = []; break; }
      termCandidates = termCandidates === null ? Array.from(posting) : intersectSorted(termCandidates, posting);
      if (termCandidates.length === 0) break;
    }

    if (termCandidates !== null) {
      finalCandidates = finalCandidates === null ? termCandidates : intersectSorted(finalCandidates, termCandidates);
      if (finalCandidates.length === 0) break;
    }
  }
  return finalCandidates;
}

// Note: activeIndexBuildId is declared above near setupTreeWatcher (L1603)

// Note: runIndexWorkerPool is imported from lib/worker-pool.js


let searchIndexRebuildPending = false;

/**
 * 非同步建立/重建全庫 Bigram 雙字元倒排搜尋索引。
 * 遍歷 mdRoot 所有 Markdown 檔案，透過二進位磁碟快取 (.bin) 或工作執行緒分詞，
 * 支援中止正在執行的舊建置任務 (buildId 機制)。
 *
 * @param {boolean} [forceRebuild=false] - 是否強制忽略磁碟快取全量重建
 * @returns {Promise<void>}
 */
async function buildSearchIndexAsync(forceRebuild = false) {
  if (searchIndex.building) {
    if (forceRebuild) searchIndexRebuildPending = true;
    return;
  }

  const buildId = ++activeIndexBuildId;
  searchIndex.building = true;
  const indexStart = Date.now();

  try {
    if (!cachedTree || forceRebuild) {
      cachedTree = await scanDirAsync(getMdRoot(), '');
      setupTreeWatcher();
    }
    if (buildId !== activeIndexBuildId) {
      Logger.warn('Index', `[Build #${buildId}] Aborted during initial directory scan.`);
      return;
    }

    const files = flattenTreeToFiles(cachedTree, getMdRoot());
    const vaultSig = computeVaultSignature(files);

    // If index is already ready and signature hasn't changed, skip rebuild!
    if (searchIndex.ready && searchIndex.vaultSig === vaultSig && !forceRebuild) {
      searchIndex.building = false;
      return;
    }

    // Try loading index from disk cache first if not forced
    if (!forceRebuild) {
      const loadedFromCache = await loadSearchIndexFromCacheAsync(vaultSig);
      if (buildId !== activeIndexBuildId) return;
      if (loadedFromCache) {
        Logger.info('Index', `Loaded valid Bigram Index from disk cache for ${files.length} files (${searchIndex.bigrams.size} unique 2-grams) in ${Date.now() - indexStart}ms (Vault Unchanged)`);
        searchIndex.building = false;
        return;
      }
    }

    // 重建期間繼續用舊索引回答搜尋（過去會先清空，重建的 2～3 分鐘內每次搜尋都要掃完整個經文庫）。
    // 新索引建好後才一次換上。舊索引是緊湊格式，並存只多約 0.6 GB。

    const heapLimitMb = Math.round(v8.getHeapStatistics().heap_size_limit / (1024 * 1024));
    const startRssMb = Math.round(process.memoryUsage().rss / (1024 * 1024));
    if (heapLimitMb < 4096) {
      Logger.warn('Index', `[Build #${buildId}] Node heap size limit is ${heapLimitMb} MB (< 4096 MB). Bigram index build for large vaults may experience heap pressure. Consider setting NODE_OPTIONS=--max-old-space-size=6144 or higher.`);
    }
    Logger.info('Index', `Starting Full-text Bigram Inverted Index build #${buildId} for ${files.length} files (Heap limit: ${heapLimitMb} MB, Current RSS: ${startRssMb} MB)...`);

    // Build the unit list: large files → one unit per dictionary entry; small files → one whole-file unit.
    const fileList = [];
    const fileMap = new Map();
    const units = [];
    let unitSeq = 0;

    for (let fIdx = 0; fIdx < files.length; fIdx++) {
      if (buildId !== activeIndexBuildId) {
        Logger.warn('Index', `[Build #${buildId}] Aborted during unit construction.`);
        return;
      }
      const file = files[fIdx];
      const fileId = fIdx;
      fileList[fileId] = { id: fileId, relPath: file.relPath, name: file.name, fullPath: file.fullPath };
      fileMap.set(file.relPath, fileId);

      if ((file.size || 0) >= LARGE_FILE_MIN_BYTES) {
        let idx = null;
        try {
          const stat = await fs.promises.stat(file.fullPath);
          idx = await getSectionIndex(file.fullPath, stat, file.relPath);
        } catch (_) {}
        if (idx && idx.entries && idx.entries.length > 0) {
          for (let ei = 0; ei < idx.entries.length; ei++) {
            const e = idx.entries[ei];
            units.push({ unitId: unitSeq++, fileId, entryIndex: ei, headword: e.headword, byteOffset: e.offset, byteLength: e.len, lineStart: e.lineStart });
          }
          continue;
        }
        // Fall through to a whole-file unit if the section index failed to build.
      }
      units.push({ unitId: unitSeq++, fileId, entryIndex: -1, headword: '', byteOffset: 0, byteLength: file.size || 0, lineStart: 1 });
    }

    // Group units by file path so each worker task reads one file handle and reuses it.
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
    let doneUnits = 0;
    const totalUnits = units.length;
    // 每 2000 units 記錄一次進度（見下方跨越門檻判斷）
    let nextProgressMilestone = 2000;

    await runIndexWorkerPool(tasks,
      (task) => ({ type: 'index-build-file', payload: { fullPath: task.fullPath, units: task.units } }),
      (result, task) => {
        for (const r of result.results) {
          for (const bg of r.bigrams) {
            // Growable Uint32Array posting buffer (4 B/entry, no per-element boxing)
            // instead of a JS number[] — roughly halves peak heap during build.
            let list = bigrams.get(bg);
            if (!list) { list = { buf: new Uint32Array(2), n: 0 }; bigrams.set(bg, list); }
            if (list.n === list.buf.length) {
              const grown = new Uint32Array(list.buf.length * 2);
              grown.set(list.buf);
              list.buf = grown;
            }
            list.buf[list.n++] = r.unitId;
          }
          // 逐 unit 累加並檢查里程碑：worker 是一檔一 task 回傳，若只在 task
          // 結束時累加，單一大檔案會一次跳過好幾個里程碑（實測曾一次跳 4200
          // units），進度就無法穩定每 2000 一則。逐 unit 判斷可精準落在門檻上。
          // 同時涵蓋收尾：totalUnits 非 2000 倍數時，最後一個 unit 會觸發
          // doneUnits === totalUnits 而補上 100% 那則；若是倍數則由里程碑
          // 條件本身命中，兩者互斥，不會重複記錄。
          doneUnits++;
          if (doneUnits >= nextProgressMilestone || doneUnits === totalUnits) {
            Logger.info('Index', `Indexing progress (build #${buildId}): ${doneUnits}/${totalUnits} units...`);
            nextProgressMilestone = (Math.floor(doneUnits / 2000) + 1) * 2000;
          }
        }
      },
      concurrency);

    if (buildId !== activeIndexBuildId) {
      Logger.warn('Index', `[Build #${buildId}] Aborted: Vault files modified during indexing.`);
      return;
    }

    // 轉成緊湊格式（排序＋首尾相接，lib/bigram-store.js），邊轉邊清掉暫存的 Map
    const packedBigrams = PackedBigrams.fromMap(bigrams, { consume: true });

    const createdAt = new Date().toISOString();
    searchIndex = {
      ready: true,
      building: false,
      vaultSig,
      createdAt,
      fileList,
      fileMap,
      units,
      bigrams: packedBigrams
    };

    const buildRssGb = (process.memoryUsage().rss / (1024 * 1024 * 1024)).toFixed(2);
    Logger.info('Index', `Full-text Bigram Index built #${buildId} for ${fileList.length} files / ${units.length} units (${packedBigrams.size} unique 2-grams, RSS: ${buildRssGb} GB) in ${Date.now() - indexStart}ms`);

    if (global.gc) global.gc();

    // Save binary cache to disk for ultra-fast server restarts
    await saveSearchIndexBinCacheAsync(vaultSig, fileList, units, packedBigrams);
    if (global.gc) global.gc();
  } catch (err) {
    if (err instanceof RangeError) {
      Logger.error('Index', `[Build #${buildId}] Out of memory / RangeError during Bigram index build (RSS: ${(process.memoryUsage().rss / (1024 * 1024 * 1024)).toFixed(2)} GB). Please increase container memory or NODE_OPTIONS=--max-old-space-size.`, err);
    } else {
      Logger.error('Index', `Failed to build Bigram search index #${buildId}`, err);
    }
  } finally {
    if (buildId === activeIndexBuildId) {
      searchIndex.building = false;
    }
    if (searchIndexRebuildPending) {
      searchIndexRebuildPending = false;
      buildSearchIndexAsync(true).catch(() => {});
    }
  }
}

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
  } catch (_) {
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
    if (magic !== 0x44475837 && magic !== 0x44475838) return false;
    const isUint16Format = (magic === 0x44475837);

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
    const magic = useUint16 ? 0x44475837 : 0x44475838;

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
      } catch (_) {}
      if (idx && idx.entries && idx.entries.length > 0) {
        for (let ei = 0; ei < idx.entries.length; ei++) {
          const e = idx.entries[ei];
          units.push({ unitId: unitSeq++, fileId, entryIndex: ei, headword: e.headword, byteOffset: e.offset, byteLength: e.len, lineStart: e.lineStart });
        }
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
      concurrency);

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
  } catch (_) {}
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
      } catch (_) {}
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

  // Optional comma-separated list of `dict:` paths restricting the search.
  const filesParam = query.files ? String(query.files).split(',').map(s => s.trim()).filter(Boolean) : null;

  const maxProximityDist = Math.max(10, parseInt(config.settings.maxProximityDistance) || 150);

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

    if (dictIndex.ready && terms.some(t => t.length >= 2) && dictIndex.units && dictIndex.units.length > 0) {
      const finalCandidates = indexCandidates(dictIndex.bigrams, terms, variants, t => t.length);

      if (finalCandidates && finalCandidates.length > 0) {
        candidateUnits = finalCandidates.map(uid => dictIndex.units[uid]).filter(Boolean);
        if (fileSet) {
          candidateUnits = candidateUnits.filter(u => fileSet.has(dictIndex.fileList[u.fileId].relPath));
        }
        if (candidateUnits.length === 0) candidateUnits = null;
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
      const scanFiles = fileSet ? files.filter(f => fileSet.has(f.relPath)) : files;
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
  }
}

// ── API: request-body helpers ────────────────────────────────
/** Answer an oversized request body with 413 and close the connection afterwards. */
function sendPayloadTooLarge(res) {
  if (res.headersSent) return;
  // `Connection: close` makes Node hang up once the 413 is out, so a client that
  // keeps streaming a huge body cannot hold the socket open.
  res.setHeader('Connection', 'close');
  sendJSON(res, 413, { error: 'Payload too large', code: 'PAYLOAD_TOO_LARGE' });
}

/**
 * readJSONBody for handlers that treat a malformed body as "no data" (field
 * validation then answers 400). An oversized body is answered here with 413 and
 * the function returns null, so the caller must `return` straight away.
 */
async function readBodyOr413(req, res) {
  try {
    return await readJSONBody(req);
  } catch (err) {
    if (err && err.status === 413) { sendPayloadTooLarge(res); return null; }
    return {};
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

// ── API: 讀者瀏覽器的 JavaScript 錯誤回報（error-report.js） ──────────
// 匿名可送，但只收同源、每個 IP 每小時 30 筆、內容截短；查詢字串與完整 UA 不存。
const clientErrorRate = new Map(); // ip → { t, n }
const CLIENT_ERROR_PER_HOUR = 30;
function clientErrorAllowed(req) {
  const ip = getClientIP(req); const now = Date.now();
  let e = clientErrorRate.get(ip);
  if (!e || now - e.t > 3600000) { e = { t: now, n: 0 }; clientErrorRate.set(ip, e); }
  if (clientErrorRate.size > 5000) {
    for (const [k, v] of clientErrorRate) if (now - v.t > 3600000) clientErrorRate.delete(k);
    while (clientErrorRate.size > 5000) clientErrorRate.delete(clientErrorRate.keys().next().value);
  }
  return ++e.n <= CLIENT_ERROR_PER_HOUR;
}

async function handleClientError(req, res) {
  if (!accounts.lenientSameOrigin(req)) return sendJSON(res, 403, { error: '請求來源不符', code: 'BAD_ORIGIN' });
  const data = await readBodyOr413(req, res);
  if (data === null) return;
  if (CRAWLER_UA_REGEX.test(req.headers['user-agent'] || '')) return sendJSON(res, 200, { ok: true, kept: false });
  if (!clientErrorAllowed(req)) return sendJSON(res, 429, { error: '回報太頻繁', code: 'RATE_LIMITED' });
  const item = errorStore.fromClient(data, { ua: req.headers['user-agent'] || '' });
  if (item) errorStore.record(item);
  return sendJSON(res, 200, { ok: true, kept: !!item });
}

/** GET /api/admin/errors：近期錯誤（合併同類），以及最近 24 小時的次數。 */
function handleAdminErrors(req, res) {
  if (!requireAdmin(req, res, sendJSON)) return;
  const now = Date.now();
  return sendJSON(res, 200, {
    groups: errorStore.list({ limit: 50 }),
    last24h: errorStore.countsBetween(now - 86400000, now + 1),
    now
  });
}

/** POST /api/admin/errors/clear：清空近期錯誤（修好之後重新觀察）。 */
async function handleAdminErrorsClear(req, res) {
  if (!requireAdmin(req, res, sendJSON)) return;
  if (!accounts.lenientSameOrigin(req)) return sendJSON(res, 403, { error: '請求來源不符', code: 'BAD_ORIGIN' });
  errorStore.clear();
  Logger.info('Admin', 'Recent errors cleared', req);
  return sendJSON(res, 200, { ok: true });
}

// ── API: File Tree Filter Event (Debounced Client Beacon) ────
/**
 * 接收前端「檔案瀏覽器」篩選框在輸入靜止（且注音/拼音組字結束）後送出的篩選事件，
 * 寫入 Search 結構化日誌並納入 Analytics 搜尋次數與熱門關鍵字統計。
 */
async function handleTreeFilterEvent(req, res) {
  let data = {};
  data = await readBodyOr413(req, res);
  if (data === null) return;
  const q = String(data.query || '').trim().slice(0, 300);
  if (!q) {
    return sendJSON(res, 400, { error: 'Missing query' });
  }
  const matches = Number.isFinite(Number(data.matches))
    ? Math.max(0, Math.floor(Number(data.matches)))
    : 0;
  searchMetrics.totalQueries++;
  Logger.info('Search', `[tree-filter] Query: "${q}" -> ${matches} matches`, req, { query: q });
  return sendJSON(res, 200, { ok: true });
}

// ── API: Full-text Search ────────────────────────────────────
/**
 * 在全庫 Bigram 倒排索引中執行全文搜尋（GET /api/search?q=...）。
 * 支援多詞 AND 交集搜尋、字組比對（簡繁變體）、資料夾範圍限制（folder 參數）。
 * 結果按 60 秒記憶體快取（cacheKey = mode::variants::folder::q），命中快取直接回傳。
 *
 * @param {http.IncomingMessage} req   - HTTP 請求物件
 * @param {http.ServerResponse}  res   - HTTP 回應物件
 * @param {Object}               query - 查詢參數：q（必要）、folder（可選，限制搜尋範圍）、
 *   mode（strict|loose）、variants（1 = 字組比對；未帶時沿用舊的 s2t 參數，見 isVariantSearch）
 */
/** 全形英數字轉半形、全形空白轉半形空白；其餘字元（含中文全形標點）不動。 */
function halfwidthAlnum(s) {
  return String(s || '').replace(/[\uFF10-\uFF19\uFF21-\uFF3A\uFF41-\uFF5A]/g, (c) => String.fromCharCode(c.charCodeAt(0) - 0xFEE0)).replace(/\u3000/g, ' ');
}

async function handleSearch(req, res, query) {
  const searchStart = Date.now();
  const mode = query.mode === 'loose' ? 'loose' : 'strict';
  // 全形英數（ＲＵ、Ｔ０２３５）先轉半形；中文全形標點不動。
  const q = halfwidthAlnum(query.q || '').trim();
  const variants = isVariantSearch(query);
  if (!q || q.length === 0) {
    return sendJSON(res, 400, { error: 'Missing query parameter' });
  }

  let terms = q.split(/\s+/).filter(Boolean);
  if (terms.length === 0) {
    return sendJSON(res, 400, { error: 'Missing query parameter' });
  }

  if (mode === 'loose') {
    terms = terms.map(normalizeLooseTerm).filter(Boolean);
    if (terms.length === 0) {
      return sendJSON(res, 200, { query: q, mode, variants, terms: [], results: [], total: 0, capped: false });
    }
  }

  const targetFolder = query.folder ? query.folder.trim().replace(/^\/+|\/+$/g, '') : '';
  // 「載入更多」：start＝從第幾個候選檔接著掃（上一頁回傳的 nextStart）；ctx=1＝單檔搜尋也給長上下文（結果頁「載入本經其餘各處」）
  const rawStart = Number(query.start);
  const startAt = Number.isFinite(rawStart) && rawStart > 0 ? Math.floor(rawStart) : 0;
  const wantCtx = query.ctx === '1';
  const cacheKey = `${mode}::${variants ? 'v' : 'x'}::${targetFolder}::${startAt}::${wantCtx ? 'c' : ''}::${q}`;
  const cached = searchCache.get(cacheKey);
  if (cached && (Date.now() - cached.time) < 60000) {
    searchMetrics.totalQueries++;
    searchMetrics.cacheHits++;
    searchMetrics.lastSearchTimeMs = 0;
    Logger.info('Search', `[${mode}] Query: "${q}"${targetFolder ? `, Scope: "${targetFolder}"` : ''} (Cache Hit) -> ${cached.data.results.length} matches (0ms)`, req, { query: q });
    return sendJSON(res, 200, cached.data);
  }

  // 同一個查詢正在跑：等它的結果，不再各自掃一遍（多人同時搜同一個詞、或前端重送時）
  const inflight = searchInflight.get(cacheKey);
  if (inflight) {
    try {
      const data = await inflight;
      searchMetrics.totalQueries++;
      searchMetrics.cacheHits++;
      return sendJSON(res, 200, data);
    } catch (_) {
      return sendJSON(res, 500, { error: 'Search failed' });
    }
  }
  let settleInflight;
  const inflightPromise = new Promise((resolve, reject) => { settleInflight = { resolve, reject }; });
  inflightPromise.catch(() => {});
  searchInflight.set(cacheKey, inflightPromise);

  const results = [];
  const SNIPPET_RADIUS = 60;
  const maxProximityDist = Math.max(10, parseInt(config.settings.maxProximityDistance) || 150);

  try {
    // Reuse cached tree to avoid redundant filesystem traversal
    if (!cachedTree) {
      cachedTree = await scanDirAsync(getMdRoot(), '');
      setupTreeWatcher();
    }
    // Ensure Bigram Index build is triggered in background if not ready (and not in debounce waiting)
    if (!searchIndex.ready && !searchIndex.building && !treeWatcherDebounceTimer) {
      buildSearchIndexAsync().catch(() => {});
    }

    let files = flattenTreeToFiles(cachedTree, getMdRoot());
    const isFilenameOnly = targetFolder === '__FILENAME_ONLY__';
    const folderFilter = isFilenameOnly ? '' : targetFolder;

    // Filter files by target directory or specific file path if specified
    if (folderFilter) {
      files = files.filter(f => f.relPath === folderFilter || f.relPath.startsWith(folderFilter + '/'));
    }

    const initialFileCount = files.length;
    let usedIndex = false;
    let candidateUnits = null; // narrowed unit list (entry-level for large files); null = full scan

    // Bigram Inverted Index filtering using sorted-merge intersection (zero Set allocation)
    // 單字查詢也走索引：含某字的段落＝以它開頭或結尾的雙字位置串聯集（lib/bigram-store.js）
    const canCharIndex = !!(searchIndex.bigrams && typeof searchIndex.bigrams.unitsWithChar === 'function');
    const charTerms = canCharIndex ? terms.map(t => normalizeLooseTerm(t)).filter(t => t.length === 1) : [];
    if (searchIndex.ready && (terms.some(t => normalizeLooseTerm(t).length >= 2) || charTerms.length > 0) && !isFilenameOnly && searchIndex.units && searchIndex.units.length > 0) {
      let finalCandidates = indexCandidates(searchIndex.bigrams, terms, variants, t => normalizeLooseTerm(t).length);
      for (const ch of charTerms) {
        if (finalCandidates && finalCandidates.length === 0) break;
        const chars = variants ? Array.from(new Set([ch, ...Array.from(String(searchVariants.variantsOf(ch)))])) : [ch];
        let acc = null;
        for (const c of chars) {
          const list = searchIndex.bigrams.unitsWithChar(c, searchIndex.units.length);
          if (list === null) { acc = null; break; } // 不是可索引的字（標點、拉丁字母…）：照舊全掃
          acc = acc === null ? list : unionSorted(acc, list);
        }
        if (acc === null) continue;
        finalCandidates = finalCandidates === null ? Array.from(acc) : intersectSorted(finalCandidates, acc);
      }

      if (finalCandidates && finalCandidates.length > 0) {
        candidateUnits = finalCandidates
          .map(uid => searchIndex.units[uid])
          .filter(Boolean);

        if (folderFilter) {
          candidateUnits = candidateUnits.filter(u => {
            const f = searchIndex.fileList[u.fileId];
            return f && (f.relPath === folderFilter || f.relPath.startsWith(folderFilter + '/'));
          });
        }
        if (candidateUnits.length === 0) candidateUnits = null; // all filtered out → full-scan fallback
        else usedIndex = true;
      }
    }

    const isSingleFile = files.length === 1;
    let stoppedEarly = false;
    let nextStart = null;        // 還有沒掃的檔：下一頁的 start
    const truncatedFiles = [];   // 這一頁裡處數超過每經上限（250）、只列出前面的經
    const MAX_RESULTS = isSingleFile ? 5000 : 1500;
    const MAX_FILE_MATCHES = isSingleFile ? 5000 : 250;

    if (isFilenameOnly) {
      for (const file of files) {
        if (results.length >= MAX_RESULTS) break;
        const cleanName = file.name.replace(/\.md$/, '');
        // 字組比對：兩邊都換成字組代表字再比對（fold 不改變長度）
        const norm = s => (variants ? searchVariants.fold(s) : s).toLowerCase();
        const cleanNameLower = norm(mode === 'loose' ? normalizeLooseTerm(cleanName) : cleanName);
        const relPathLower = norm(mode === 'loose' ? normalizeLooseTerm(file.relPath) : file.relPath);

        const matchesAll = terms.every(term => {
          const tLower = norm(mode === 'loose' ? normalizeLooseTerm(term) : term);
          return cleanNameLower.includes(tLower) || relPathLower.includes(tLower);
        });

        if (matchesAll) {
          results.push({
            file: file.relPath,
            fileName: cleanName,
            line: 1,
            snippet: `📄 檔名對比匹配: "${file.relPath}"`,
          });
        }
      }
    } else {
      // Build the list of units to scan. When the bigram index narrowed to a set of
      // candidate entries (large files) we scan only those; otherwise fall back to one
      // whole-file unit per file so every file is still covered.
      let unitsToScan;
      if (candidateUnits && candidateUnits.length > 0) {
        unitsToScan = candidateUnits.map(u => {
          const f = searchIndex.fileList[u.fileId];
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
        unitsToScan = files.map((f, i) => ({
          unitId: i,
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

      // Group units by file → one worker task per file (reuses the file handle inside the worker).
      const byFile = new Map();
      for (const u of unitsToScan) {
        let g = byFile.get(u.fullPath);
        if (!g) { g = { fullPath: u.fullPath, units: [] }; byFile.set(u.fullPath, g); }
        g.units.push(u);
      }
      // 候選檔照固定順序排（索引段落順序／檔案樹順序），「載入更多」才能用「第幾個檔」當游標接著掃
      const allTasks = Array.from(byFile.values());
      const scanTasks = startAt > 0 ? allTasks.slice(startAt) : allTasks;
      const concurrency = Math.max(1, Math.min(os.cpus().length - 1, 8));

      // 結果滿 MAX_RESULTS 就不再派新檔案（過去會把所有候選檔掃完，「如來」要讀 5,233 個檔、1.1 GB）。
      // 檔案依序派出、派出的都會跑完，所以跑完的一定是前面連續的一段；結果在「檔」的邊界切齊：
      // 某部經的處數不會被拆到兩頁，下一頁從 nextStart（下一個檔）接著掃。
      const perTask = new Array(scanTasks.length);
      const taskIdx = new Map(scanTasks.map((t, i) => [t, i]));
      let collected = 0;
      await runIndexWorkerPool(scanTasks,
        (task) => ({ type: 'search-scan', payload: { fullPath: task.fullPath, units: task.units, terms, maxProximityDist, maxPerFile: MAX_FILE_MATCHES, ignorePunct: mode === 'loose', variants, ctx: !isSingleFile || wantCtx } }),
        (result, task) => {
          perTask[taskIdx.get(task)] = result;
          collected += result.matches.length;
        },
        concurrency,
        () => collected >= MAX_RESULTS);
      for (let i = 0; i < scanTasks.length; i++) {
        const r = perTask[i];
        if (!r) { nextStart = startAt + i; break; } // 還沒派出的檔：下一頁從這裡接著
        for (const m of r.matches) {
          if (isSingleFile && results.length >= MAX_RESULTS) { stoppedEarly = true; break; }
          results.push({ file: m.file, fileName: m.fileName, headword: m.headword, entryIndex: m.entryIndex, line: m.line, snippet: m.snippet, ctx: m.ctx, ctxAt: m.ctxAt, sec: m.sec || undefined });
        }
        if (r.truncated && r.matches.length && !isSingleFile) truncatedFiles.push(r.matches[0].file);
        if (isSingleFile && r.truncated) stoppedEarly = true;
        if (!isSingleFile && results.length >= MAX_RESULTS && i < scanTasks.length - 1) { nextStart = startAt + i + 1; break; }
      }
      if (nextStart !== null) stoppedEarly = true;
      const fileOrder = new Map();
      for (const r of results) if (!fileOrder.has(r.file)) fileOrder.set(r.file, fileOrder.size);

      // Post-processing: deduplicate adjacent matches in same file (within 2 lines).
      // 依（檔案順序, 行）排好再去重，順序跟分頁一致。
      if (terms.length > 1 && results.length > 1) {
        results.sort((a, b) => (a.file === b.file ? a.line - b.line : fileOrder.get(a.file) - fileOrder.get(b.file)));
        const deduped = [results[0]];
        for (let di = 1; di < results.length; di++) {
          const prev = deduped[deduped.length - 1];
          const curr = results[di];
          if (prev.file === curr.file && Math.abs(prev.line - curr.line) <= 2) continue;
          deduped.push(curr);
        }
        results.length = 0;
        for (const r of deduped) results.push(r);
      }
    }

    const searchDuration = Date.now() - searchStart;
    searchMetrics.totalQueries++;
    searchMetrics.cacheMisses++;
    searchMetrics.totalSearchTimeMs += searchDuration;
    searchMetrics.lastSearchTimeMs = searchDuration;

    const searchData = { query: q, mode, variants, terms, results, total: results.length, capped: stoppedEarly || (isFilenameOnly && results.length >= MAX_RESULTS), start: startAt, nextStart, truncatedFiles, perFileLimit: MAX_FILE_MATCHES };
    if (searchCache.size >= SEARCH_CACHE_MAX) {
      const oldestKey = searchCache.keys().next().value;
      searchCache.delete(oldestKey);
    }
    searchCache.set(cacheKey, { time: Date.now(), data: searchData });

    const indexInfo = usedIndex ? ` (Index Candidates: ${candidateUnits ? candidateUnits.length : 0}/${searchIndex.units.length} units)` : '';
    Logger.info('Search', `[${mode}] Query: "${q}"${targetFolder ? `, Scope: "${targetFolder}"` : ''}${indexInfo} -> ${results.length} matches in ${searchDuration}ms`, req, { query: q });
    settleInflight.resolve(searchData);
    sendJSON(res, 200, searchData);
  } catch (err) {
    settleInflight.reject(err);
    Logger.error('Search', `Search failed for query "${q}"`, err, req);
    sendJSON(res, 500, { error: 'Search failed' });
  } finally {
    searchInflight.delete(cacheKey);
  }
}

// ── API: In-page (Ctrl+F) full-file search ─────────────────────
// Used by app.js `doPageSearchVirtual` for large files: returns EVERY match in a
// single file (ordered by line), scoped by entry so the client can jump to any
// entry — not just the currently-mounted virtualization chunks.
async function handleSearchFile(req, res, query) {
  const q = (query.q || '').trim();
  const variants = isVariantSearch(query);
  const relPath = query.path;
  if (!q || !relPath) {
    return sendJSON(res, 400, { error: 'Missing query or path parameter' });
  }

  const terms = q.split(/\s+/).filter(Boolean);
  if (terms.length === 0) {
    return sendJSON(res, 400, { error: 'Missing query parameter' });
  }

  const maxProximityDist = Math.max(10, parseInt(config.settings.maxProximityDistance) || 150);
  const MAX_RESULTS = 5000;

  try {
    // 辭典檔（`dict:` 前綴）不在經論樹裡，要從辭典資料夾與辭典索引找；
    // 否則在辭典頁用頁內搜尋（Cmd+F、選字「在本篇中尋找」）一律 404。
    const isDict = String(relPath).startsWith('dict:');
    let file;
    let index;
    if (isDict) {
      if (!getDictionaryPath()) {
        return sendJSON(res, 404, { error: 'File not found: ' + relPath });
      }
      file = (await scanDictFiles()).find(f => f.relPath === relPath);
      index = dictIndex;
    } else {
      if (!cachedTree) {
        cachedTree = await scanDirAsync(getMdRoot(), '');
        setupTreeWatcher();
      }
      if (!searchIndex.ready && !searchIndex.building && !treeWatcherDebounceTimer) {
        buildSearchIndexAsync().catch(() => {});
      }
      file = flattenTreeToFiles(cachedTree, getMdRoot()).find(f => f.relPath === relPath);
      index = searchIndex;
    }
    if (!file) {
      return sendJSON(res, 404, { error: 'File not found: ' + relPath });
    }

    // Prefer entry-level units from the index; fall back to one whole-file unit.
    let units = null;
    if (index.ready && index.fileMap && index.fileMap.has(relPath)) {
      const fileId = index.fileMap.get(relPath);
      const fileUnits = index.units.filter(u => u && u.fileId === fileId);
      if (fileUnits.length > 0) units = fileUnits;
    }
    if (!units) {
      units = [{ unitId: 0, fileId: -1, entryIndex: -1, headword: '', byteOffset: 0, byteLength: file.size || 0, lineStart: 1 }];
    }

    const scanUnits = units.map(u => ({
      unitId: u.unitId,
      file: file.relPath,
      fileName: file.name.replace(/\.md$/, ''),
      entryIndex: u.entryIndex,
      headword: u.headword,
      byteOffset: u.byteOffset,
      byteLength: u.byteLength,
      lineStart: u.lineStart,
    }));

    const matches = [];
    await runIndexWorkerPool([{ fullPath: file.fullPath, units: scanUnits }],
      (t) => ({ type: 'search-scan', payload: { fullPath: t.fullPath, units: t.units, terms, maxProximityDist, maxPerFile: MAX_RESULTS, variants } }),
      (result) => {
        for (const m of result.matches) {
          matches.push({ line: m.line, entryIndex: m.entryIndex, headword: m.headword, snippet: m.snippet });
        }
      },
      1);

    matches.sort((a, b) => a.line - b.line);
    sendJSON(res, 200, { path: relPath, query: q, variants, matches, total: matches.length });
  } catch (err) {
    Logger.error('Search', `Search-file failed for "${relPath}" / "${q}"`, err, req);
    sendJSON(res, 500, { error: 'File search failed' });
  }
}

// ── §15-§17 Static Cache, Auth, Rate Limiting, and Analytics (refactored to lib/) ──

function createBlacklistChecker(blackList) {
  if (!Array.isArray(blackList) || blackList.length === 0) {
    return () => false;
  }

  // Guard: Cap max rules to 100 and max length to 200 chars to prevent rule-flooding DoS
  const MAX_RULES = 100;
  const MAX_RULE_LENGTH = 200;

  const rules = blackList
    .slice(0, MAX_RULES)
    .map(p => String(p || '').trim().replace(/\\/g, '/'))
    .filter(p => p.length > 0 && p.length <= MAX_RULE_LENGTH);

  if (rules.length === 0) return () => false;

  const matchers = rules.map(rawRule => {
    // Collapse consecutive asterisks to prevent exponential backtracking
    let rule = rawRule.replace(/\*+/g, '*');

    // 1. Directory prefix match: e.g. "20-辭典/"
    if (rule.endsWith('/') && !rule.includes('*') && !rule.includes('?')) {
      const prefix = rule.toLowerCase();
      return (path) => path.toLowerCase().startsWith(prefix);
    }

    // 2. Optimized safe wildcard patterns
    if (rule.includes('*') || rule.includes('?')) {
      // 2a. Match all: "*"
      if (rule === '*') return () => true;

      // 2b. Simple suffix match: e.g. "*辭典.md" (only 1 star at start)
      if (rule.startsWith('*') && !rule.slice(1).includes('*') && !rule.includes('?')) {
        const suffix = rule.slice(1).toLowerCase();
        const suffixNoMd = suffix.endsWith('.md') ? suffix.slice(0, -3) : suffix;
        return (path) => {
          const lp = path.toLowerCase();
          return lp.endsWith(suffix) || lp.endsWith(suffixNoMd);
        };
      }

      // 2c. Simple prefix match: e.g. "20-辭典/*" (only 1 star at end)
      if (rule.endsWith('*') && !rule.slice(0, -1).includes('*') && !rule.includes('?')) {
        const prefix = rule.slice(0, -1).toLowerCase();
        return (path) => path.toLowerCase().startsWith(prefix);
      }

      // 2d. Simple substring contains: e.g. "*辭典*" (only 2 stars at ends)
      if (rule.startsWith('*') && rule.endsWith('*') && !rule.slice(1, -1).includes('*') && !rule.includes('?')) {
        const needle = rule.slice(1, -1).toLowerCase();
        return (path) => path.toLowerCase().includes(needle);
      }

      // 2e. General glob: Limit wildcards to max 4 to guarantee linear regex complexity
      const wildcardsCount = (rule.match(/[*?]/g) || []).length;
      if (wildcardsCount > 4) {
        // Fallback to safe substring matching for pathological patterns
        const cleaned = rule.replace(/[*?]/g, '').toLowerCase();
        return (path) => path.toLowerCase().includes(cleaned);
      }

      try {
        // Use segment-bounded [^/]* instead of .* so it never backtracks across directories
        const regexStr = '^' + rule
          .replace(/([.+^${}()|[\]\\])/g, '\\$1')
          .replace(/\*/g, '[^/]*')
          .replace(/\?/g, '[^/]') + '$';
        const regex = new RegExp(regexStr, 'i');
        return (path) => regex.test(path) || regex.test(path.replace(/\.md$/, ''));
      } catch (_) {
        return () => false;
      }
    }

    // 3. Exact file match (with or without .md)
    const ruleLower = rule.toLowerCase();
    const ruleWithMd = ruleLower.endsWith('.md') ? ruleLower : ruleLower + '.md';
    const ruleWithoutMd = ruleLower.endsWith('.md') ? ruleLower.slice(0, -3) : ruleLower;

    return (path) => {
      const lp = path.toLowerCase();
      const pathWithoutMd = lp.endsWith('.md') ? lp.slice(0, -3) : lp;
      return lp === ruleLower || lp === ruleWithMd || pathWithoutMd === ruleWithoutMd;
    };
  });

  return function isBlacklisted(path) {
    if (!path) return false;
    const normPath = String(path).trim().replace(/\\/g, '/');
    return matchers.some(matcher => matcher(normPath));
  };
}

// 熱門閱讀：直接用 analyticsStore.daily 的每日閱讀數（每收到一筆 Render 就即時累加，已濾掉機器人、
// 已去重、保留 90 天），不再逐行重讀原始 access log。計算只要幾 ms，再加 10 分鐘快取，
// 並且同一時間只允許一個重算（其他請求共用同一個 Promise），避免快取剛過期時大家一起重算。
const HOT_LIST_CACHE_TTL = 10 * 60 * 1000;
let hotListCache = null;
let hotListCacheTime = 0;
let hotListCacheKey = "";
let hotListPending = null;
let hotListPendingKey = "";

function invalidateHotListCache() {
  hotListCache = null;
  hotListCacheTime = 0;
}

async function buildHotList(blackList) {
  const now = Date.now();
  const cacheKey = JSON.stringify(blackList || []);
  if (hotListCache && hotListCacheKey === cacheKey && (now - hotListCacheTime) < HOT_LIST_CACHE_TTL) {
    return hotListCache;
  }
  if (hotListPending && hotListPendingKey === cacheKey) return hotListPending;
  hotListPendingKey = cacheKey;
  hotListPending = computeHotList(blackList, now)
    .then((result) => {
      hotListCache = result;
      hotListCacheTime = now;
      hotListCacheKey = cacheKey;
      return result;
    })
    .finally(() => { hotListPending = null; });
  return hotListPending;
}

async function computeHotList(blackList, now) {
  const isBlacklisted = createBlacklistChecker(blackList);
  // Collect top files for 7d, 30d, 90d windows
  const windows = [7, 30, 90];
  const windowMaps = windows.map(() => new Map());
  const maxCutoff = now - (90 * 24 * 60 * 60 * 1000);

  const store = await initializeAnalyticsStore().catch(() => null);
  if (store && store.daily) {
    for (const [dateKey, rawBucket] of Object.entries(store.daily)) {
      const dayEndTime = new Date(`${dateKey}T23:59:59.999Z`).getTime();
      if (Number.isNaN(dayEndTime) || dayEndTime < maxCutoff) continue;

      const bucket = normalizeDailyBucket(rawBucket);
      for (const [rawDocPath, viewCount] of Object.entries(bucket.files || {})) {
        if (!viewCount) continue;
        const docPath = rawDocPath.trim().replace(/\\/g, '/');
        if (!docPath || isBlacklisted(docPath)) continue;
        const fileName = docPath.split('/').pop().replace(/\.md$/, '');
        windows.forEach((days, idx) => {
          if (dayEndTime >= now - (days * 24 * 60 * 60 * 1000)) {
            const m = windowMaps[idx];
            let stat = m.get(docPath);
            if (!stat) { stat = { path: docPath, fileName, views: 0 }; m.set(docPath, stat); }
            stat.views += viewCount;
          }
        });
      }
    }
  }

  // Merge: 7d top5 -> 30d top5 -> 90d top5, deduplicated
  const seen = new Set();
  const result = [];
  for (let idx = 0; idx < windows.length; idx++) {
    const top5 = Array.from(windowMaps[idx].values())
      .sort((a, b) => b.views - a.views)
      .slice(0, 5);
    for (const item of top5) {
      if (!seen.has(item.path)) {
        seen.add(item.path);
        result.push({ path: item.path, fileName: item.fileName, views: item.views, source: `${windows[idx]}d` });
      }
    }
  }
  return result;
}

// ── §18 Daily Words & Suggest List ───────────────────────────────────────
let dailyWordCache = null;

function invalidateDailyWordCache() {
  dailyWordCache = null;
}
// Note: mulberry32 is imported from lib/utils.js


async function getDailyWords() {
  const sl = config.settings.suggestList || {};
  // Condition 1: suggestList must be enabled
  if (sl.enabled === false) return [];
  // Condition 2: dictionaryEnabled must be true with a valid dictionaryPath
  if (!config.settings.dictionaryEnabled) return [];
  const root = getDictionaryPath();
  if (!root) return [];

  const rawCount = parseInt(sl.dailyWordCount, 10);
  const count = Number.isFinite(rawCount) ? Math.max(0, Math.min(20, rawCount)) : 3;
  if (count <= 0) return [];

  const rotateHour = Math.max(1, Math.min(168, parseInt(sl.dailyWordRotateHour) || 12));
  const slotMs = rotateHour * 3600 * 1000;
  const currentSlot = Math.floor(Date.now() / slotMs);

  const selectedDicts = Array.isArray(sl.dailyWordDicts) ? sl.dailyWordDicts.filter(Boolean) : [];
  const cacheKey = `${currentSlot}_${count}_${rotateHour}_${selectedDicts.slice().sort().join(',')}`;

  if (dailyWordCache && dailyWordCache.cacheKey === cacheKey) {
    return dailyWordCache.items;
  }

  const allDictFiles = await scanDictFiles();
  if (!allDictFiles || allDictFiles.length === 0) return [];

  // Filter dictionary files based on selectedDicts
  let targetFiles = allDictFiles;
  if (selectedDicts.length > 0) {
    const selectedSet = new Set(selectedDicts);
    targetFiles = allDictFiles.filter(f =>
      selectedSet.has(f.name) ||
      selectedSet.has(f.name.replace(/\.md$/, '')) ||
      selectedSet.has(f.relPath)
    );
  }

  if (targetFiles.length === 0) {
    dailyWordCache = { cacheKey, items: [] };
    return [];
  }

  targetFiles.sort((a, b) => a.relPath.localeCompare(b.relPath));

  // Load section index for each target file
  const dictCandidates = [];
  for (const f of targetFiles) {
    let stat = null;
    try { stat = await fs.promises.stat(f.fullPath); } catch (_) {}
    if (!stat) continue;
    let idx = null;
    try {
      idx = await getSectionIndex(f.fullPath, stat, f.relPath);
    } catch (_) {}
    if (idx && idx.entries && idx.entries.length > 0) {
      const validEntries = [];
      for (const e of idx.entries) {
        const hw = cleanHeadword(e.headword);
        if (hw && hw.length > 0) {
          validEntries.push({ headword: hw, lineStart: e.lineStart, offset: e.offset, len: e.len });
        }
      }
      if (validEntries.length > 0) {
        dictCandidates.push({
          fullPath: f.fullPath,
          relPath: f.relPath,
          name: f.name.replace(/\.md$/, ''),
          entries: validEntries
        });
      }
    }
  }

  if (dictCandidates.length === 0) {
    dailyWordCache = { cacheKey, items: [] };
    return [];
  }

  // Deterministic Mulberry32 seeded by currentSlot
  const seed = ((currentSlot * 1664525 + 1013904223) ^ 0x5deece66) >>> 0;
  const rng = mulberry32(seed);

  const pickedWords = new Set();
  const result = [];
  const maxAttempts = count * 30;
  let attempts = 0;

  // Rotate starting dictionary deterministically
  let dictIdx = Math.floor(rng() * dictCandidates.length);

  while (result.length < count && attempts < maxAttempts) {
    attempts++;
    const dict = dictCandidates[dictIdx % dictCandidates.length];
    dictIdx++;

    const entryIdx = Math.floor(rng() * dict.entries.length);
    const entry = dict.entries[entryIdx];
    if (!pickedWords.has(entry.headword)) {
      pickedWords.add(entry.headword);
      result.push({
        path: dict.relPath,
        fileName: entry.headword,
        dictName: dict.name,
        line: entry.lineStart,
        type: 'dict',
        // 首頁「每日一詞」卡片顯示條目全文（不截斷，保留換行）
        excerpt: await home.readDictEntryText(dict.fullPath, entry.offset, entry.len)
      });
    }
  }

  dailyWordCache = { cacheKey, items: result };
  return result;
}

// ── 每日經文（兩個來源：後台文字框 + sutra-quote/ 資料夾）────────
/** 每日經文換句用的時區：後台選了特定時區就用它；「自動」時沿用報表信的時區（預設 Asia/Taipei）。 */
function dailyVerseTimezone() {
  const tz = config.settings.timezone;
  if (tz && tz !== 'auto') {
    try { new Intl.DateTimeFormat('en-US', { timeZone: tz }); return tz; } catch (_) {}
  }
  try { return require('./lib/reports').getSettings().timezone || 'Asia/Taipei'; } catch (_) { return 'Asia/Taipei'; }
}

/**
 * 合併兩個來源的經句。後台文字框在前（重複時以後台的出處與路徑為準），資料夾在後。
 * 文字框從未設定時用預設清單；刻意清空就是空的。
 */
async function collectDailyVerses() {
  const sl = config.settings.suggestList || {};
  const textbox = home.resolveVerses(sl.dailyVerses);
  const folder = await sutraQuotes.getFolderVerses();
  const merged = home.mergeVerses(textbox, folder.verses);
  return {
    textbox,
    textboxIsDefault: sl.dailyVerses === undefined || sl.dailyVerses === null,
    folder,
    merged,
    rotateHours: home.normalizeRotateHours(sl.dailyVerseRotateHours),
    timezone: dailyVerseTimezone()
  };
}

/** GET /api/admin/daily-verses：後台「每日經文」區塊的來源筆數與狀態。 */
async function handleAdminDailyVerses(req, res) {
  if (!requireAdmin(req, res, sendJSON)) return;
  try {
    const d = await collectDailyVerses();
    const now = Date.now();
    const pick = home.pickRotatingVerse(d.merged, now, d.rotateHours, d.timezone);
    sendJSON(res, 200, {
      rotateHours: d.rotateHours,
      timezone: d.timezone,
      textbox: { count: d.textbox.length, isDefault: d.textboxIsDefault, defaults: home.versesToText(home.DEFAULT_DAILY_VERSES) },
      folder: {
        dir: d.folder.dir,
        envVar: 'SUTRA_QUOTE_DIR',
        exists: d.folder.exists,
        fileCount: d.folder.files.length,
        files: d.folder.files.slice(0, 50),
        count: d.folder.count,
        errors: d.folder.errors.slice(0, 20)
      },
      total: d.merged.length,
      duplicates: d.textbox.length + d.folder.count - d.merged.length,
      current: pick.verse,
      nextAt: pick.verse ? pick.nextAt : 0
    });
  } catch (err) {
    Logger.error('Suggest', 'Failed to collect daily verses', err, req);
    sendJSON(res, 500, { error: 'Failed to load daily verses' });
  }
}

// ── 每日經句：換一句、分享卡（早安圖） ──────────────────────────────────
// 前端：首頁「↻ 換一句」「分享早安圖」；繪圖程式 share-card.js（前後端共用），
// 伺服器端圖庫／字型／畫圖在 lib/share-card-server.js。

/** 經句加上分享用的代號 id。 */
function withVerseId(verse) {
  if (!verse) return verse;
  return { ...verse, id: home.verseId(verse.text) };
}

/** 依代號在目前的經句清單（後台＋資料夾）裡找那一句。 */
async function findVerseById(id) {
  if (!/^[0-9a-f]{10}$/.test(String(id || ''))) return null;
  const dv = await collectDailyVerses();
  const v = dv.merged.find(x => home.verseId(x.text) === id);
  return v ? withVerseId(v) : null;
}

/** 依代號找選句（選字製作的早安圖）；不存在或後台已隱藏回 null。 */
function findQuoteById(id) {
  const s = String(id || '');
  if (!shareQuotes.ID_RE.test(s) || !accountsDb.isAvailable()) return null;
  let r = null;
  try { r = accountsDb.getShareQuote(s); } catch (_) { r = null; }
  if (!r || r.hidden_at) return null;
  return { kind: 'quote', id: r.id, text: r.text, source: r.source || '', path: r.path, line: r.line || null };
}

/**
 * 早安圖的內容：q=<選句代號> 或 id=<每日經句代號>。
 * 回傳 { kind: 'quote'|'verse', id, text, source, path?, line? } 或 null。
 */
async function findCardSubject(query) {
  if (query.q) return findQuoteById(query.q);
  const v = await findVerseById(query.id);
  return v ? { ...v, kind: 'verse' } : null;
}

/** 卡片頁尾站名後的字。 */
function cardLabel(subject) {
  return subject && subject.kind === 'quote' ? '經文選句' : '每日經句';
}

/** 站名與網址主機名（卡片頁尾用）。 */
function shareCardSite(req) {
  const siteName = String(config.settings.siteName || 'mdWebview');
  let host = '';
  try { host = new URL(getBaseUrl(req, config.settings.siteUrl) || 'http://x').host; } catch (_) {}
  if (host === 'x') host = '';
  return { siteName, host };
}

/** 卡片參數（日期、問候、版型、尺寸）整理成合法值。 */
function shareCardParams(query, req) {
  // 連結沒帶日期時用「網站時區」的今天（不用伺服器的 UTC）；沒帶問候時用不分時間的「吉祥」，
  // 因為這張圖是給不知道在哪個時區的收件人（LINE 預覽的爬蟲）看的。
  // 瀏覽器端畫卡一定會帶上傳送者自己時區的日期與問候。
  const base = ShareCard.normalizeBase(query.base || query.b);   // 沒帶或不認得一律奶油，舊連結不變
  return {
    date: ShareCard.normalizeDate(query.d) || ShareCard.zonedNow(dailyVerseTimezone()).ymd,
    greeting: ShareCard.GREETINGS.includes(query.g) ? query.g : '吉祥',
    // 底色只影響紙底版型；B 只給奶油，月白／竹青／素紙各有專屬版型（K／L／M）
    layout: ShareCard.layoutFor(query.layout || query.l, base),
    base,
    size: ShareCard.normalizeSize(query.size),
    // size=preview：分享面板裡的小預覽（直式版面、較小的畫布），傳出去的仍是 size=portrait
    preview: query.size === 'preview',
    // 預覽圖：瀏覽器的 Accept 有 image/webp 就出 WebP（更小）；其他情況維持 JPEG
    webp: query.size === 'preview' && /image\/webp/.test(String((req && req.headers.accept) || '')),
    qr: query.qr === '1'
  };
}

/** 卡片上 QR 碼的短網址（只有直式、而且分享面板打開 QR 開關時才畫）。 */
function shareCardQrUrl(req, subject, p) {
  if (!p.qr || p.size !== 'portrait' || !subject) return '';
  return shareQr.qrUrl(getBaseUrl(req, config.settings.siteUrl), subject.kind === 'quote' ? 'quote' : 'verse', subject.id, p.layout);
}

/** GET /api/daily-verse?id=… 取某一句；GET /api/daily-verse/random?not=… 隨機換另一句。 */
async function handleDailyVerseApi(req, res, pathname, query) {
  try {
    if (pathname === '/api/daily-verse/random') {
      const dv = await collectDailyVerses();
      const list = dv.merged;
      if (!list.length) return sendJSON(res, 200, { verse: null, total: 0 });
      const not = String(query.not || '');
      const pool = list.length > 1 ? list.filter(v => home.verseId(v.text) !== not) : list;
      const v = pool[crypto.randomInt(pool.length)];
      res.setHeader('Cache-Control', 'no-store');
      return sendJSON(res, 200, { verse: withVerseId(v), total: list.length });
    }
    const v = await findVerseById(query.id);
    if (!v) return sendJSON(res, 404, { error: 'Verse not found' });
    return sendJSON(res, 200, { verse: v });
  } catch (err) {
    Logger.error('ShareCard', 'Failed to load daily verse', err, req, { share: { ev: 'error', stage: 'verse' } });
    return sendJSON(res, 500, { error: 'Failed to load verse' });
  }
}

/**
 * GET /api/share-card/meta?id=&d= — 前端備援（伺服器不能畫圖時在瀏覽器畫）需要的資料：
 * 經句、背景圖網址、站名、伺服器能不能畫。
 */
async function handleShareCardMeta(req, res, query) {
  try {
    const v = await findCardSubject(query);
    if (!v) return sendJSON(res, 404, { error: 'Verse not found' });
    const p = shareCardParams(query);
    const pics = await shareCardServer.listPics();
    const rel = shareCardServer.pickPic(pics.list, v.id, p.date);
    sendJSON(res, 200, {
      verse: v,
      label: cardLabel(v),
      date: p.date,
      pic: rel ? `/api/pic-card?p=${encodeURIComponent(rel)}` : null,
      qrUrl: shareCardQrUrl(req, v, { ...p, qr: true, size: 'portrait' }),
      renderer: shareCardServer.available(),
      ...shareCardSite(req)
    });
  } catch (err) {
    Logger.error('ShareCard', 'Failed to build share card meta', err, req, { share: { ev: 'error', stage: 'meta', verse: query.id, quote: query.q } });
    sendJSON(res, 500, { error: 'Failed to build share card' });
  }
}

/** 網址上的底色參數：奶油（預設）不寫，舊連結與快取網址維持原樣。 */
function shareCardBaseQs(p, key) {
  return p.base && p.base !== 'cream' ? `&${key}=${p.base}` : '';
}

/** GET /api/share-card.jpg?id=&layout=A|B|C&base=cream|moon|…&size=portrait|preview|og&d=YYYY-MM-DD&g=早安 — 畫好的卡片。 */
async function handleShareCardImage(req, res, query) {
  if (!shareCardServer.available()) {
    return sendJSON(res, 503, { error: 'Share card renderer unavailable', renderer: false });
  }
  try {
    const v = await findCardSubject(query);
    if (!v) return sendJSON(res, 404, { error: 'Verse not found' });
    const p = shareCardParams(query, req);
    const pics = await shareCardServer.listPics();
    const rel = shareCardServer.pickPic(pics.list, v.id, p.date);
    let picAbs = rel ? shareCardServer.resolvePic(rel) : null;
    if (picAbs && !(await shareCardServer.isRealPicPath(picAbs))) picAbs = null;
    const timing = {};
    const buf = await shareCardServer.render({ ...p, verse: v, label: cardLabel(v), picAbs, qr: shareCardQrUrl(req, v, p), ...shareCardSite(req) }, timing);
    const etag = `"sc-${crypto.createHash('md5').update(buf).digest('hex').slice(0, 16)}"`;
    const headers = Object.assign({
      'Content-Type': p.webp ? 'image/webp' : 'image/jpeg',
      'Content-Length': buf.length,
      // 預覽圖網址已含 id／版型／日期／問候，內容固定，瀏覽器可放心久存；其餘維持 1 小時
      'Cache-Control': p.size === 'preview' || p.preview ? 'public, max-age=86400' : 'public, max-age=3600',
      'ETag': etag,
      ...(p.preview ? { 'Vary': 'Accept' } : {}),
      // 瀏覽器開發工具「Timing」看得到：解碼背景圖／畫圖／JPEG 編碼各花幾毫秒（快取命中則只有 cache）
      'Server-Timing': shareCardServerTiming(timing)
    }, SECURITY_HEADERS);
    // dl=1：手機「存圖片」的「直接下載」按鈕。用 attachment 讓瀏覽器（含華為瀏覽器）交給下載管理員存檔
    if (query.dl === '1') {
      const fn = `share-card-${p.date}-${p.layout}${p.base !== 'cream' ? `-${p.base}` : ''}.${p.webp ? 'webp' : 'jpg'}`;
      headers['Content-Disposition'] = `attachment; filename="${fn.replace(/[^\w.-]/g, '')}"`;
    }
    // og 尺寸 = 分享連結的預覽圖（LINE／FB 預覽機器人來抓）；面板內的直式預覽不記，
    // 它們是每次打開面板自動畫的，真正的分享動作由前端回報。
    if (p.size === 'og' && req.method === 'GET') {
      const isQuote = v.kind === 'quote';
      Logger.info('ShareCard', `Share card og:image: layout ${p.layout}, ${isQuote ? 'quote' : 'verse'} ${v.id}${rel ? `, pic ${rel}` : ''}`, req,
        { share: { ev: 'og', layout: p.layout, verse: isQuote ? undefined : v.id, quote: isQuote ? v.id : undefined, pic: rel || undefined } });
    }
    if (req.headers['if-none-match'] === etag) {
      res.writeHead(304, headers);
      return res.end();
    }
    res.writeHead(200, headers);
    res.end(req.method === 'HEAD' ? undefined : buf);
  } catch (err) {
    Logger.error('ShareCard', 'Failed to render share card', err, req, { share: { ev: 'error', stage: 'render', verse: query.id, quote: query.q, layout: query.layout || query.l } });
    if (!res.headersSent) sendJSON(res, 500, { error: 'Failed to render share card' });
  }
}

/** render() 填回的耗時 → Server-Timing 標頭。 */
function shareCardServerTiming(t) {
  const parts = [`cache;desc="${t.cache || 'miss'}"`];
  // read = 從磁碟快取讀成品；decode／draw／encode = 真的畫了一張（thread = 在工作執行緒或主執行緒畫）
  for (const k of ['read', 'decode', 'draw', 'encode']) if (Number.isFinite(t[k])) parts.push(`${k};dur=${t[k]}`);
  if (t.thread) parts.push(`thread;desc="${t.thread}"`);
  return parts.join(', ');
}

/** GET /api/pic-card?p=<相對路徑> — 圖庫裡的背景圖（給瀏覽器備援繪圖用）。 */
async function handlePicCard(req, res, query) {
  const abs = shareCardServer.resolvePic(query.p);
  if (!abs || !(await shareCardServer.isRealPicPath(abs))) {
    return sendJSON(res, 404, { error: 'Not found' });
  }
  const ext = path.extname(abs).toLowerCase();
  const type = ext === '.png' ? 'image/png' : ext === '.webp' ? 'image/webp' : 'image/jpeg';
  try {
    const st = await fs.promises.stat(abs);
    const etag = `"pc-${st.size.toString(36)}-${Math.floor(st.mtimeMs).toString(36)}"`;
    const headers = Object.assign({ 'Content-Type': type, 'Cache-Control': 'public, max-age=86400', 'ETag': etag }, SECURITY_HEADERS);
    if (req.headers['if-none-match'] === etag) { res.writeHead(304, headers); return res.end(); }
    headers['Content-Length'] = st.size;
    res.writeHead(200, headers);
    if (req.method === 'HEAD') return res.end();
    fs.createReadStream(abs).on('error', () => res.destroy()).pipe(res);
  } catch (_) {
    if (!res.headersSent) sendJSON(res, 404, { error: 'Not found' });
  }
}

/**
 * POST /api/share-card/event — 早安圖面板的動作回報（不擋使用者、失敗也不提示）。
 * body：{ ev, verse, layout, d, stage }。背景圖由伺服器依經句＋日期自己算，不信任前端。
 * 事件與欄位定義見 lib/share-stats.js；不記帳號或其他個人資料。
 */
async function handleShareCardEvent(req, res) {
  let data = {};
  data = await readBodyOr413(req, res);
  if (data === null) return;
  const ev = String(data.ev || '');
  if (!shareStats.CLIENT_EVENTS.has(ev)) return sendJSON(res, 400, { error: 'Unknown event' });
  const verseIdStr = /^[0-9a-f]{10}$/.test(String(data.verse || '')) ? String(data.verse) : '';
  const quote = data.quote ? findQuoteById(data.quote) : null;
  const v = quote || (verseIdStr ? await findVerseById(verseIdStr).catch(() => null) : null);
  const layout = data.layout ? ShareCard.normalizeLayout(data.layout) : '';
  let pic = '';
  if (v && shareStats.SEND_EVENTS.has(ev)) {
    try {
      const date = ShareCard.normalizeDate(data.d) || ShareCard.normalizeDate(new Date().toISOString().slice(0, 10));
      const pics = await shareCardServer.listPics();
      pic = shareCardServer.pickPic(pics.list, v.id, date) || '';
    } catch (_) {}
  }
  const share = { ev, layout: layout || undefined, verse: v && !quote ? v.id : undefined, quote: quote ? quote.id : undefined,
    pic: pic || undefined, stage: ev === 'error' ? String(data.stage || '') : undefined };
  const parts = [layout && `layout ${layout}`, v && `${quote ? 'quote' : 'verse'} ${v.id}`, pic && `pic ${pic}`, ev === 'error' && `stage ${share.stage || 'other'}`].filter(Boolean);
  Logger.info('ShareCard', `Share card ${ev}${parts.length ? `: ${parts.join(', ')}` : ''}`, req, { share });
  return sendJSON(res, 200, { ok: true });
}

/**
 * GET /api/admin/share-card：後台看畫圖引擎、字型、圖庫狀態。
 * ?pics=1 另附 gallery（每張圖的大小、寬高、修改時間、可用與否，與被略過的檔案）；
 * ?rescan=1 先立刻重掃圖庫（平常最多每分鐘重掃一次），上傳或改檔後想馬上確認時用。
 */
async function handleAdminShareCard(req, res, query = {}) {
  if (!requireAdmin(req, res, sendJSON)) return;
  try {
    await shareCardServer.listPics(undefined, { force: query.rescan === '1' });
    const out = shareCardServer.status();
    if (query.pics === '1') out.gallery = await shareCardServer.describePics();
    sendJSON(res, 200, out);
  } catch (err) {
    Logger.error('ShareCard', 'Failed to read share card gallery', err, req);
    sendJSON(res, 500, { error: 'Failed to read gallery' });
  }
}

// ── 早安圖 QR 碼的短網址（/V…、/Q…，見 lib/share-qr.js） ─────────────────
let qrFileList = { at: 0, files: null, pending: null };
/** 經文檔清單（每日經句沒填路徑時用出處找經；10 分鐘重掃一次）。 */
function listMdFilesForQr() {
  if (qrFileList.files && Date.now() - qrFileList.at < 10 * 60 * 1000) return Promise.resolve(qrFileList.files);
  if (!qrFileList.pending) {
    qrFileList.pending = collectFilesAsync(getMdRoot())
      .then(files => { qrFileList = { at: Date.now(), files, pending: null }; return files; })
      .catch(err => { qrFileList.pending = null; throw err; });
  }
  return qrFileList.pending;
}

/**
 * GET /V<7 碼><版型>、/Q<7 碼><版型>：掃早安圖上的 QR 進來。
 * 記一筆 qrScan，再 302 轉到原文那一行；找不到就回首頁（每日經句顯示那一句）。
 * 用 302（不用 301），經文或行號改了，舊圖上的 QR 也會跟著轉到新的地方。
 */
async function handleShareQrRedirect(req, res, parsed) {
  let location = '/';
  let share = { ev: 'qrScan', layout: parsed.layout || undefined };
  try {
    if (parsed.kind === 'quote') {
      let r = null;
      if (accountsDb.isAvailable()) {
        try { r = accountsDb.getShareQuoteByPrefix(parsed.code); } catch (_) { r = null; }
      }
      if (r && !r.hidden_at && r.path) {
        location = shareQr.fileUrl(r.path, r.line);
        share.quote = r.id;
      }
    } else {
      const dv = await collectDailyVerses();
      const v = dv.merged.find(x => home.verseId(x.text).startsWith(parsed.code));
      if (v) {
        const id = home.verseId(v.text);
        share.verse = id;
        const target = await shareQr.locateVerse(v, { resolveMdPath, listFiles: listMdFilesForQr });
        location = target ? shareQr.fileUrl(target.path, target.line) : `/?verse=${id}`;
      }
    }
  } catch (err) {
    Logger.warn('ShareCard', `QR redirect lookup failed: ${err && err.message ? err.message : err}`, req);
  }
  if (req.method === 'GET') {
    const what = share.quote ? `quote ${share.quote}` : share.verse ? `verse ${share.verse}` : `unknown ${parsed.kind} ${parsed.code}`;
    Logger.info('ShareCard', `Share card qrScan: ${parsed.layout ? `layout ${parsed.layout}, ` : ''}${what} -> ${location}`, req, { share });
  }
  res.writeHead(302, Object.assign({ Location: location, 'Cache-Control': 'no-store' }, SECURITY_HEADERS));
  res.end();
}

/**
 * GET /F<14 碼>[L<行>]：經文某一行的短分享連結（lib/share-link.js）。
 * 用經文清單反查路徑，302 轉到 /?file=…&line=…；找不到（改名、刪除、辭典）回首頁。
 * 用 302 不用 301：檔案改名後換個碼，舊連結不會被瀏覽器永久記成錯的。
 * 爬蟲（LINE、Google Chat 預覽）跟著轉址後，拿到的是原本那一頁的預覽。
 */
async function handleShortFileRedirect(req, res, parsed) {
  let location = '/';
  let found = null;
  try {
    const files = await listMdFilesForQr();
    found = shareLink.resolve(files, parsed.code);
    if (found) {
      location = shareQr.fileUrl(found.path, parsed.line) + (parsed.mindmap ? '&mm=1' : parsed.outlineMap ? '&mm=2' : '');
      if (found.ambiguous) Logger.warn('ShareLink', `Short link code ${parsed.code} matches several files; using ${found.path}`, req);
    }
  } catch (err) {
    Logger.warn('ShareLink', `Short link lookup failed: ${err && err.message ? err.message : err}`, req);
  }
  if (req.method === 'GET') {
    Logger.info('ShareLink', `Short link ${parsed.code}${parsed.line ? ` line ${parsed.line}` : ''} -> ${found ? found.path : 'home (not found)'}`, req, { path: found ? found.path : null, code: parsed.code });
  }
  res.writeHead(302, Object.assign({ Location: location, 'Cache-Control': 'no-store' }, SECURITY_HEADERS));
  res.end();
}

// ── 資料夾總覽與分享整個資料夾（lib/folder-overview.js、lib/folder-card.js） ──────────
/** 資料夾路徑正規化（去頭尾斜線、空段、NFC）；有 ..、隱藏段或 \0 回 null。 */
function normalizeDirParam(dir) {
  const d = String(dir || '').replace(/\\/g, '/').split('/').map(s => s.trim()).filter(Boolean).join('/').normalize('NFC');
  if (!d || d.includes('\0') || d.split('/').some(s => s === '..' || s.startsWith('.'))) return null;
  return d;
}

/** 資料夾裡（含子資料夾）的經文，依路徑排序；資料夾不存在回空陣列。 */
async function listDirFiles(dir) {
  const files = await listMdFilesForQr();
  const prefix = dir + '/';
  return files.filter(f => f && f.relPath && String(f.relPath).normalize('NFC').startsWith(prefix))
    .map(f => String(f.relPath).normalize('NFC')).sort((a, b) => a.localeCompare(b, 'zh-Hant'));
}

/** 卡片與預覽用的資料夾摘要。 */
async function folderSummary(dir) {
  const paths = await listDirFiles(dir);
  if (!paths.length) return null;
  const segs = dir.split('/');
  const strip = s => s.replace(/^[0-9A-Z]+-?(?=\S)/, '') || s;
  const items = paths.slice(0, 16).map(p => folderOverview.parseName(p.split('/').pop()));
  return { name: strip(segs[segs.length - 1]), parent: segs.length > 1 ? strip(segs[segs.length - 2]) : '', count: paths.length, items };
}

/**
 * GET /D<14 碼>：分享整個資料夾的短連結。用經文清單推出所有資料夾反查，302 到 /?dir=…；
 * 找不到（改名、刪除）回首頁。和 /F 一樣用 302。
 */
async function handleShortDirRedirect(req, res, parsed) {
  let location = '/';
  let dir = null;
  try {
    dir = folderOverview.resolveDir(await listMdFilesForQr(), parsed.code);
    if (dir) location = `/?dir=${encodeURIComponent(dir)}`;
  } catch (err) {
    Logger.warn('ShareLink', `Folder short link lookup failed: ${err && err.message ? err.message : err}`, req);
  }
  if (req.method === 'GET') Logger.info('ShareLink', `Folder short link ${parsed.code} -> ${dir || 'home (not found)'}`, req, { dir, code: parsed.code });
  res.writeHead(302, Object.assign({ Location: location, 'Cache-Control': 'no-store' }, SECURITY_HEADERS));
  res.end();
}

/** /?dir=…：首頁 HTML，og 換成這個資料夾（標題、前幾部經名、資料夾預覽圖）。讀者與爬蟲同一份。 */
async function handleDirShareLink(req, res, query) {
  const dir = normalizeDirParam(query.dir);
  let og = null;
  let crawlBody = null;
  try {
    const sum = dir && await folderSummary(dir);
    if (sum) {
      const baseUrl = getBaseUrl(req, config.settings.siteUrl);
      const site = config.settings.siteName || 'mdWebview';
      const titles = sum.items.slice(0, 6).map(i => i.title).join('、');
      og = {
        title: `${sum.name}（共 ${sum.count} 部）— ${site}`,
        desc: `${titles}${sum.count > 6 ? '……' : ''}`,
        img: folderCard.available() ? `${baseUrl}/api/folder-card.jpg?dir=${encodeURIComponent(dir)}` : `${baseUrl}/og-preview.png`,
        url: `${baseUrl}/?dir=${encodeURIComponent(dir)}`,
        canonical: true
      };
      const isBot = isCrawlerRequest(req, query);
      if (req.method === 'GET') Logger.info('ShareLink', `Access folder: "${dir}"`, req, { dir, isBot });
      // 爬蟲：直接在頁面裡放子資料夾與經目連結（讀者照常由前端畫總覽）。
      // 清單來自 listMdFilesForQr 的 10 分鐘快取，和 sitemap 同一份經文清單，不另外掃磁碟。
      if (isBot) crawlBody = folderCrawlerBody(dir, sum.name, await listDirFiles(dir), baseUrl);
    }
  } catch (err) {
    Logger.warn('ShareLink', `Folder share page failed: ${err && err.message ? err.message : err}`, req);
  }
  return sendIndexWithShareOg(req, res, og, crawlBody);
}

/** 爬蟲版資料夾總覽：子資料夾（連到 /?dir=）＋直屬經文（連到 /?file=）。 */
function folderCrawlerBody(dir, name, paths, baseUrl) {
  const base = escapeHtmlString(baseUrl);
  const prefix = dir + '/';
  const subs = new Map();
  const direct = [];
  for (const p of paths) {
    const rest = p.slice(prefix.length);
    const slash = rest.indexOf('/');
    if (slash < 0) direct.push(p);
    else {
      const sub = rest.slice(0, slash);
      subs.set(sub, (subs.get(sub) || 0) + 1);
    }
  }
  const segs = dir.split('/');
  let h = '<div class="crawler-folder-content" style="max-width:860px;margin:32px auto;padding:24px;line-height:1.8;">';
  h += `<nav><a href="${base}/">首頁</a>`;
  for (let i = 0; i < segs.length - 1; i++) {
    h += ` › <a href="${base}/?dir=${encodeURIComponent(segs.slice(0, i + 1).join('/'))}">${escapeHtmlString(segs[i])}</a>`;
  }
  h += '</nav>';
  h += `<h1>${escapeHtmlString(name)}（共 ${paths.length} 部）</h1>`;
  if (subs.size) {
    h += '<h2>子資料夾</h2><ul>';
    for (const [sub, n] of subs) {
      h += `<li><a href="${base}/?dir=${encodeURIComponent(prefix + sub)}">${escapeHtmlString(sub)}</a>（${n} 部）</li>`;
    }
    h += '</ul>';
  }
  if (direct.length) {
    h += '<h2>經目</h2><ul>';
    for (const p of direct) {
      const it = folderOverview.parseName(p.split('/').pop());
      h += `<li><a href="${base}/?file=${encodeURIComponent(p)}">${escapeHtmlString(it.title || p.split('/').pop().replace(/\.md$/, ''))}</a></li>`;
    }
    h += '</ul>';
  }
  return h + '</div>';
}

/** GET /api/folder-card.jpg?dir=…&size=og|portrait：資料夾預覽圖／目錄卡片。 */
async function handleFolderCard(req, res, query) {
  const dir = normalizeDirParam(query.dir);
  if (!dir) return sendJSON(res, 400, { error: 'Missing dir' });
  if (!folderCard.available()) return sendJSON(res, 503, { error: '伺服器不能畫圖' });
  try {
    const sum = await folderSummary(dir);
    if (!sum) return sendJSON(res, 404, { error: 'Folder not found' });
    const baseUrl = getBaseUrl(req, config.settings.siteUrl);
    const buf = await folderCard.render({
      size: query.size, ...sum,
      url: `${baseUrl}/D${folderOverview.dirCode(dir)}`,
      siteName: config.settings.siteName || 'mdWebview'
    });
    res.writeHead(200, Object.assign({
      'Content-Type': 'image/jpeg', 'Content-Length': buf.length, 'Cache-Control': 'public, max-age=600'
    }, SECURITY_HEADERS));
    return res.end(req.method === 'HEAD' ? undefined : buf);
  } catch (err) {
    Logger.error('FolderCard', `Folder card failed for "${dir}": ${err && err.message ? err.message : err}`, req);
    return sendJSON(res, 500, { error: 'Render failed' });
  }
}

const briefCache = new Map();
const BRIEF_CACHE_MAX = 300;
const BRIEF_FULL_SCAN_BYTES = 8 * 1024 * 1024; // 更大的檔只讀前 2 MB（卷數改成「至少」）

/** GET /api/file-brief?path=…：資料夾總覽右側預覽（譯者、卷數、前幾個標題、開頭一段）。 */
async function handleFileBrief(req, res, query) {
  const r = resolveMdPath(query.path);
  if (!r || String(query.path || '').startsWith('dict:')) return sendJSON(res, 404, { error: 'File not found' });
  try {
    if (!(await isRealPathWithinRoot(r.root, r.resolved))) return sendJSON(res, 403, { error: 'Access denied' });
    const st = await fs.promises.stat(r.resolved);
    const key = `${r.resolved}|${st.size}|${st.mtimeMs}`;
    let brief = briefCache.get(key);
    if (!brief) {
      let text;
      let partial = false;
      if (st.size > BRIEF_FULL_SCAN_BYTES) {
        const fh = await fs.promises.open(r.resolved, 'r');
        try {
          const buf = Buffer.alloc(2 * 1024 * 1024);
          const { bytesRead } = await fh.read(buf, 0, buf.length, 0);
          text = buf.slice(0, bytesRead).toString('utf-8');
        } finally { await fh.close(); }
        partial = true;
      } else {
        text = await fs.promises.readFile(r.resolved, 'utf-8');
      }
      brief = folderOverview.parseBrief(text);
      if (partial) { brief.partial = true; delete brief.chars; }
      briefCache.set(key, brief);
      while (briefCache.size > BRIEF_CACHE_MAX) briefCache.delete(briefCache.keys().next().value);
    }
    const etag = `W/"${st.size}-${st.mtimeMs}-brief"`;
    if (req.headers['if-none-match'] === etag) {
      res.writeHead(304, Object.assign({ ETag: etag, 'Cache-Control': 'no-cache' }, SECURITY_HEADERS));
      return res.end();
    }
    res.writeHead(200, Object.assign({ 'Content-Type': 'application/json; charset=utf-8', ETag: etag, 'Cache-Control': 'no-cache' }, SECURITY_HEADERS));
    return res.end(JSON.stringify({ path: r.relPath, size: st.size, ...brief }));
  } catch (err) {
    if (err && err.code === 'ENOENT') return sendJSON(res, 404, { error: 'File not found' });
    Logger.error('FileBrief', `Brief failed for "${query.path}": ${err && err.message ? err.message : err}`, req);
    return sendJSON(res, 500, { error: 'Failed' });
  }
}

/** 首頁 HTML，og／twitter 標籤換成早安圖（og 為 null 時原樣送出）。 */
function sendIndexWithShareOg(req, res, og, crawlBody = null) {
  const nonce = crypto.randomBytes(16).toString('base64');
  getIndexHtml(nonce, req, (err, baseHtmlBuffer) => {
    if (err) {
      res.writeHead(500, Object.assign({ 'Content-Type': 'text/plain' }, SECURITY_HEADERS));
      return res.end('Server Error');
    }
    let html = baseHtmlBuffer.toString('utf-8');
    if (og) {
      const title = escapeHtmlString(og.title);
      const desc = escapeHtmlString(og.desc);
      const img = escapeHtmlString(og.img);
      const url = escapeHtmlString(og.url);
      const rep = (re, tag) => { html = re.test(html) ? html.replace(re, () => tag) : html.replace('</head>', () => `  ${tag}\n</head>`); };
      rep(/<meta property="og:title"[^>]*>/i, `<meta property="og:title" content="${title}">`);
      rep(/<meta property="og:description"[^>]*>/i, `<meta property="og:description" content="${desc}">`);
      rep(/<meta property="og:url"[^>]*>/i, `<meta property="og:url" content="${url}">`);
      rep(/<meta property="og:image" content="[^"]*">/i, `<meta property="og:image" content="${img}">`);
      rep(/<meta property="og:image:type"[^>]*>/i, '<meta property="og:image:type" content="image/jpeg">');
      rep(/<meta name="twitter:title"[^>]*>/i, `<meta name="twitter:title" content="${title}">`);
      rep(/<meta name="twitter:description"[^>]*>/i, `<meta name="twitter:description" content="${desc}">`);
      rep(/<meta name="twitter:image" content="[^"]*">/i, `<meta name="twitter:image" content="${img}">`);
      // 有自己網址的頁面（資料夾總覽）：canonical、<title>、description 也換成這一頁，
      // 否則搜尋引擎會把它當成首頁的重複頁，sitemap 列了也不收錄。
      if (og.canonical) {
        rep(/<link rel="canonical"[^>]*>/i, `<link rel="canonical" href="${url}">`);
        rep(/<meta name="description"[^>]*>/i, `<meta name="description" content="${desc}">`);
        html = html.replace(/<title>[^<]*<\/title>/i, () => `<title>${title}</title>`);
      }
    }
    if (crawlBody) {
      html = html.replace(/<div class="welcome-screen" id="welcomeScreen">/i, '<div class="welcome-screen" id="welcomeScreen" style="display:none">');
      html = html.replace(/<div class="content-wrapper" id="contentWrapper" style="display:none">/i, '<div class="content-wrapper" id="contentWrapper" style="display:block">');
      html = html.replace(/<article class="markdown-body" id="markdownBody"><\/article>/i, () => `<article class="markdown-body" id="markdownBody">${crawlBody}</article>`);
    }
    const headers = indexHtmlHeaders({ 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-cache' }, nonce);
    sendCompressed(req, res, 200, headers, Buffer.from(html, 'utf-8'));
  });
}

/** og:title 用的第一段（去掉句末標點，太長截斷）。 */
function shareOgFirst(text) {
  const plain = Array.from(String(text).replace(/[，。；：、！？,.;:!?]+$/, ''));
  return plain.length > 40 ? `${plain.slice(0, 38).join('')}…` : plain.join('');
}

/**
 * 分享連結 /?verse=<id>&d=&g=&l= ：一般讀者照常拿到首頁（前端會顯示那一句），
 * 但 og:title / og:description / og:image 換成這一句與它的早安圖，LINE、Facebook 預覽就會出現卡片。
 */
async function handleVerseShareLink(req, res, query) {
  const v = await findVerseById(query.verse).catch(() => null);
  let og = null;
  if (v) {
    const p = shareCardParams(query);
    // 有人點開了分享出去的早安圖連結（爬蟲來抓預覽時 isBotEntry 會把它排除）。
    if (req.method === 'GET') {
      Logger.info('ShareCard', `Share card visit: layout ${p.layout}, verse ${v.id}`, req, { share: { ev: 'visit', layout: p.layout, verse: v.id } });
    }
    const baseUrl = getBaseUrl(req, config.settings.siteUrl);
    const site = config.settings.siteName || 'mdWebview';
    const qs = `id=${v.id}&layout=${p.layout}${shareCardBaseQs(p, 'base')}&size=og&d=${p.date}&g=${encodeURIComponent(p.greeting)}`;
    og = {
      title: `${p.greeting}．${shareOgFirst(v.text)}`,
      desc: `${v.text}${v.source ? `　《${v.source}》` : ''}　— ${site} · 每日經句`,
      img: `${baseUrl}/api/share-card.jpg?${qs}`,
      url: `${baseUrl}/?verse=${v.id}&d=${p.date}&g=${encodeURIComponent(p.greeting)}&l=${p.layout}${shareCardBaseQs(p, 'b')}`
    };
  }
  sendIndexWithShareOg(req, res, og);
}

/** 選句的分享連結：打開那一篇並跳到那一行，預覽圖是那張早安圖。 */
function quoteShareUrl(baseUrl, quote, p) {
  return `${baseUrl}/?file=${encodeURIComponent(quote.path)}${quote.line ? `&line=${quote.line}` : ''}` +
    `&quote=${quote.id}&d=${p.date}&g=${encodeURIComponent(p.greeting)}&l=${p.layout}${shareCardBaseQs(p, 'b')}`;
}

/**
 * 選句分享連結 /?file=<經文>&line=<行>&quote=<id>&d=&g=&l= ：讀者直接看到那一篇的那一行，
 * og 換成這段選句的早安圖。代號不存在或已隱藏時就是一般的經文連結。
 */
function handleQuoteShareLink(req, res, query) {
  const q = findQuoteById(query.quote);
  let og = null;
  if (q) {
    const p = shareCardParams(query);
    if (req.method === 'GET') {
      Logger.info('ShareCard', `Share card visit: layout ${p.layout}, quote ${q.id}`, req, { share: { ev: 'visit', layout: p.layout, quote: q.id } });
    }
    const baseUrl = getBaseUrl(req, config.settings.siteUrl);
    const site = config.settings.siteName || 'mdWebview';
    const qs = `q=${q.id}&layout=${p.layout}${shareCardBaseQs(p, 'base')}&size=og&d=${p.date}&g=${encodeURIComponent(p.greeting)}`;
    og = {
      title: `${p.greeting}．${shareOgFirst(q.text)}`,
      desc: `${q.text}${q.source ? `　《${q.source}》` : ''}　— ${site} · 經文選句`,
      img: `${baseUrl}/api/share-card.jpg?${qs}`,
      url: quoteShareUrl(baseUrl, q, p)
    };
  }
  sendIndexWithShareOg(req, res, og);
}

/**
 * POST /api/share-card/quote { path, line, text } — 用選取的經文建立選句（要登入）。
 * 伺服器到原檔核對並擷取文字（見 lib/share-quotes.js），回傳 { quote }。
 * 同一人同一篇同一段字重按拿回同一個代號；每人每小時／每天有配額（管理員不限）。
 */
async function handleCreateShareQuote(req, res) {
  if (IS_SINGLE_USER || !accountsDb.isAvailable()) {
    return sendJSON(res, 503, { error: '這個網站沒有開啟帳號功能', code: 'UNAVAILABLE' });
  }
  if (!accounts.isSameOriginStrict(req)) return sendJSON(res, 403, { error: '請求來源不符', code: 'BAD_ORIGIN' });
  if (!accounts.isJsonRequest(req)) return sendJSON(res, 415, { error: '只接受 JSON 請求', code: 'JSON_REQUIRED' });
  const user = require('./lib/session').getUser(req);
  if (!user) return sendJSON(res, 401, { error: '登入後才能用選取的經文製作早安圖', code: 'LOGIN_REQUIRED' });
  let data = {};
  data = await readBodyOr413(req, res);
  if (data === null) return;
  const text = typeof data.text === 'string' ? data.text : '';
  const r = resolveMdPath(typeof data.path === 'string' ? data.path : '');
  if (!r) return sendJSON(res, 404, { error: '找不到這一篇', code: 'NOT_FOUND' });
  try {
    const inside = await isRealPathWithinRoot(r.root, r.resolved).catch(() => false);
    if (!inside) return sendJSON(res, 404, { error: '找不到這一篇', code: 'NOT_FOUND' });
    const st = await fs.promises.stat(r.resolved);
    if (st.size > 64 * 1024 * 1024) return sendJSON(res, 413, { error: '這一篇太大，無法製作', code: 'TOO_LARGE' });
    const md = await fs.promises.readFile(r.resolved, 'utf-8');
    const lineNum = Number.parseInt(data.line, 10);
    const got = shareQuotes.extractQuote(md, text, Number.isInteger(lineNum) ? lineNum : null);
    if (!got.ok) {
      const msg = {
        EMPTY: '沒有選到文字',
        TOO_LONG: `選取太長，早安圖最多 ${shareQuotes.MAX_CHARS} 字`,
        TOO_SHORT: `請至少選 ${shareQuotes.MIN_CHARS} 個字`,
        NOT_IN_SOURCE: '這段文字對不回經文原文，請重新選取'
      }[got.code] || '無法製作';
      return sendJSON(res, 400, { error: msg, code: got.code, max: shareQuotes.MAX_CHARS, length: got.length });
    }
    const key = shareQuotes.textKey(got.text);
    const existing = accountsDb.findShareQuote(user.id, r.relPath, key);
    if (existing && existing.hidden_at) {
      return sendJSON(res, 403, { error: '這段文字的早安圖已被管理員停用', code: 'HIDDEN' });
    }
    if (existing) return sendJSON(res, 200, { quote: findQuoteById(existing.id), reused: true });
    if (user.role !== 'admin') {
      const t = Date.now();
      if (accountsDb.countShareQuotesSince(user.id, t - 3600 * 1000) >= shareQuotes.QUOTA_PER_HOUR ||
          accountsDb.countShareQuotesSince(user.id, t - 24 * 3600 * 1000) >= shareQuotes.QUOTA_PER_DAY) {
        Logger.warn('ShareCard', `Share quote quota reached for user ${user.id}`, req);
        return sendJSON(res, 429, { error: '今天製作的早安圖太多了，請稍後再試', code: 'QUOTA' });
      }
    }
    let row = null;
    for (let i = 0; i < 3 && !row; i++) {
      const id = crypto.randomBytes(5).toString('hex');
      if (accountsDb.getShareQuote(id)) continue;
      row = accountsDb.createShareQuote({ id, userId: user.id, path: r.relPath, line: got.line, text: got.text,
        source: shareQuotes.sourceTitle(r.relPath), textKey: key });
    }
    if (!row) throw new Error('could not allocate quote id');
    Logger.info('ShareCard', `Share quote created: ${row.id} from "${r.relPath}" line ${got.line}`, req, { path: r.relPath });
    return sendJSON(res, 200, { quote: findQuoteById(row.id) });
  } catch (err) {
    Logger.error('ShareCard', 'Failed to create share quote', err, req, { share: { ev: 'error', stage: 'quote' } });
    if (!res.headersSent) sendJSON(res, 500, { error: '製作失敗，請稍後再試' });
  }
}

/** GET /api/share-card/quote?id= — 選句內容（公開；已隱藏回 404）。 */
function handleGetShareQuote(req, res, query) {
  const q = findQuoteById(query.id);
  if (!q) return sendJSON(res, 404, { error: 'Not found' });
  sendJSON(res, 200, { quote: q });
}

/** GET /api/admin/share-quotes?q=&offset= — 後台選句清單。 */
function handleAdminShareQuotes(req, res, query) {
  if (!requireAdmin(req, res, sendJSON)) return;
  if (!accountsDb.isAvailable()) return sendJSON(res, 200, { total: 0, items: [] });
  const offset = Math.max(0, Number.parseInt(query.offset, 10) || 0);
  const list = accountsDb.listShareQuotes({ q: String(query.q || '').slice(0, 100), limit: 50, offset });
  sendJSON(res, 200, {
    total: list.total,
    offset,
    items: list.items.map(r => ({ id: r.id, text: r.text, source: r.source || '', path: r.path, line: r.line || null,
      user: r.user_label || '', createdAt: r.created_at, hidden: !!r.hidden_at }))
  });
}

/** POST /api/admin/share-quotes/hide { id, hidden } — 隱藏／恢復選句（隱藏後圖片與預覽都失效）。 */
async function handleAdminHideShareQuote(req, res) {
  if (!requireAdmin(req, res, sendJSON)) return;
  if (!accounts.lenientSameOrigin(req)) return sendJSON(res, 403, { error: '請求來源不符', code: 'BAD_ORIGIN' });
  let data = {};
  data = await readBodyOr413(req, res);
  if (data === null) return;
  const id = String(data.id || '');
  if (!shareQuotes.ID_RE.test(id) || !accountsDb.isAvailable()) return sendJSON(res, 400, { error: 'Invalid id' });
  if (!accountsDb.setShareQuoteHidden(id, !!data.hidden)) return sendJSON(res, 404, { error: 'Not found' });
  Logger.info('Admin', `Share quote ${id} ${data.hidden ? 'hidden' : 'restored'}`, req);
  sendJSON(res, 200, { ok: true });
}

// ── 公告說明文章（lib/announcement-articles.js；存在經論資料庫以外的資料夾） ──────────

/** GET /api/announcement-articles[/<id>]：讀者看的清單／單篇（草稿只有管理員看得到）。 */
function handleAnnouncementArticles(req, res, pathname) {
  if (pathname.startsWith(announceArticles.IMAGE_URL)) return sendAnnouncementImage(req, res, pathname);
  const id = decodeURIComponent(pathname.slice('/api/announcement-articles'.length).replace(/^\//, ''));
  if (!id) return sendJSONCached(req, res, { articles: announceArticles.publicList() });
  const a = announceArticles.get(id);
  if (!a || (a.draft && !isAuthorizedAdmin(req))) return sendJSON(res, 404, { error: '找不到這篇說明文章', code: 'NOT_FOUND' });
  const others = announceArticles.publicList().filter(o => o.id !== a.id).slice(0, 8).map(({ id: oid, title, updatedAt }) => ({ id: oid, title, updatedAt }));
  sendJSONCached(req, res, {
    id: a.id, title: a.title, announcement: a.announcement, draft: a.draft,
    createdAt: a.createdAt, updatedAt: a.updatedAt,
    html: announceArticles.renderHtml(a.body),
    others
  });
}

/** GET /api/announcement-articles/images/<檔名>：說明文章的圖片（資料夾 images/ 子資料夾）。 */
function sendAnnouncementImage(req, res, pathname) {
  let name = '';
  try { name = decodeURIComponent(pathname.slice(announceArticles.IMAGE_URL.length)); } catch (_) { name = ''; }
  const img = announceArticles.imageFile(name);
  if (!img) return sendJSON(res, 404, { error: '找不到這張圖片', code: 'NOT_FOUND' });
  const etag = `"ann-${img.size.toString(36)}-${Math.round(img.mtimeMs).toString(36)}"`;
  const headers = {
    'Content-Type': img.type,
    'Cache-Control': 'public, max-age=3600',
    'ETag': etag,
    'X-Content-Type-Options': 'nosniff'
  };
  if (req.headers['if-none-match'] === etag) { res.writeHead(304, headers); return res.end(); }
  headers['Content-Length'] = img.size;
  res.writeHead(200, headers);
  if (req.method === 'HEAD') return res.end();
  fs.createReadStream(img.file).on('error', () => res.destroy()).pipe(res);
}

/** /api/admin/announcement-articles：後台清單、儲存、刪除、預覽。 */
async function handleAdminAnnouncementArticles(req, res, pathname) {
  if (!requireAdmin(req, res, sendJSON)) return;
  if (req.method === 'GET' && pathname === '/api/admin/announcement-articles') {
    announceArticles.scan(true);
    return sendJSON(res, 200, Object.assign(announceArticles.dirInfo(), {
      articles: announceArticles.all(),
      lines: announceArticles.splitAnnouncement(config.settings.announcementMessage)
    }));
  }
  if (req.method !== 'POST') return sendJSON(res, 405, { error: 'Method not allowed' });
  if (!accounts.lenientSameOrigin(req)) return sendJSON(res, 403, { error: '請求來源不符', code: 'BAD_ORIGIN' });
  const data = await readBodyOr413(req, res);
  if (data === null) return;
  try {
    if (pathname === '/api/admin/announcement-articles/preview') {
      return sendJSON(res, 200, { html: announceArticles.renderHtml(String(data.body || '')) });
    }
    if (pathname === '/api/admin/announcement-articles/delete') {
      if (!announceArticles.remove(String(data.id || ''))) return sendJSON(res, 404, { error: '找不到這篇說明文章' });
      Logger.info('Admin', `Announcement article ${data.id} deleted`, req);
      return sendJSON(res, 200, { ok: true });
    }
    if (pathname === '/api/admin/announcement-articles') {
      const saved = announceArticles.save(data);
      Logger.info('Admin', `Announcement article ${saved.id} saved`, req);
      return sendJSON(res, 200, { ok: true, article: saved });
    }
    return sendJSON(res, 404, { error: 'Not found' });
  } catch (err) {
    if (err && err.status) return sendJSON(res, err.status, { error: err.message, code: err.code });
    Logger.error('Admin', 'Announcement article write failed', err, req);
    sendJSON(res, 500, { error: '儲存失敗：' + (err && err.message ? err.message : err) });
  }
}

/**
 * 傳回首頁推薦列表（GET /api/suggest-list），包含公告資訊與推薦項目。
 *
 * 推薦項目組成（依後台設定的數量交錯排列）：
 *   - 管理員手選清單（adminList，從後台設定讀取）
 *   - 熱門閱讀（buildHotList，依 analytics 統計）
 *   - 辭典每日推薦詞（getDailyWords，按 Mulberry32 輪換）
 *
 * 關鍵設計：排序使用 Mulberry32 確定性 RNG，以 currentSlot（當前輪換槽）為種子。
 * 同一輪換視窗內（如 12 小時）的所有請求產生相同排序，避免前端簽章漂移
 * 導致公告彈窗誤觸發。
 *
 * @param {http.IncomingMessage} req - HTTP 請求物件
 * @param {http.ServerResponse}  res - HTTP 回應物件
 */
async function handleSuggestList(req, res) {
  try {
    const sl = config.settings.suggestList || {};
    const adminList = Array.isArray(sl.adminList) ? sl.adminList : [];
    const parsedAdminPick = parseInt(sl.adminPickCount, 10);
    const adminPickCount = Number.isFinite(parsedAdminPick) ? Math.max(0, Math.min(20, parsedAdminPick)) : 3;
    const parsedHotPick = parseInt(sl.hotPickCount, 10);
    const hotPickCount = Number.isFinite(parsedHotPick) ? Math.max(0, Math.min(20, parsedHotPick)) : 5;
    const blackList = Array.isArray(sl.blackList) ? sl.blackList : [];
    const isBlacklisted = createBlacklistChecker(blackList);

    // Rotation slot calculations: guarantees stability within the same rotation slot
    const rotateHour = Math.max(1, Math.min(168, parseInt(sl.dailyWordRotateHour, 10) || 12));
    const slotMs = rotateHour * 3600 * 1000;
    const currentSlot = Math.floor(Date.now() / slotMs);

    // Admin picks: filter blacklist then shuffle deterministically by currentSlot and pick adminPickCount
    const validAdmin = adminList
      .map(p => p.replace(/\\/g, '/').split('/').map(s => s.trim()).filter(Boolean).join('/'))
      .filter(p => p && !isBlacklisted(p));
    // Deterministic shuffle for admin list using Mulberry32 seeded by currentSlot
    const adminRng = mulberry32(((currentSlot * 2654435761) ^ 0xdeadbeef) >>> 0);
    const shuffledAdmin = [...validAdmin];
    for (let i = shuffledAdmin.length - 1; i > 0; i--) {
      const j = Math.floor(adminRng() * (i + 1));
      [shuffledAdmin[i], shuffledAdmin[j]] = [shuffledAdmin[j], shuffledAdmin[i]];
    }
    const adminPicks = shuffledAdmin.slice(0, adminPickCount).map(p => {
      const cleanNoExt = p.replace(/\.md$/i, '').trim();
      const fileName = cleanNoExt.split('/').pop().trim();
      return {
        path: p,
        fileName: fileName || p,
        type: 'admin'
      };
    });

    // Hot picks: from log analysis
    const hotRaw = await buildHotList(blackList);
    const normalizePath = p => (p || '').replace(/\\/g, '/').replace(/\.md$/i, '').trim().toLowerCase();
    const adminPathSet = new Set(adminPicks.map(a => normalizePath(a.path)));
    const hotPicks = hotRaw
      .filter(h => !adminPathSet.has(normalizePath(h.path)))
      .slice(0, hotPickCount)
      .map(h => ({ path: h.path, fileName: h.fileName, type: 'hot', source: h.source, views: h.views || 0 }));

    // Daily word picks: from installed dictionaries
    const dailyWordPicks = await getDailyWords();

    const items = [...adminPicks, ...hotPicks, ...dailyWordPicks];

    const dv = await collectDailyVerses();
    const dailyVerse = { ...home.pickRotatingVerse(dv.merged, Date.now(), dv.rotateHours, dv.timezone), rotateHours: dv.rotateHours };
    // Deterministically shuffle combined items using currentSlot so admin, hot picks and daily words interleave stably
    const interleaveRng = mulberry32(((currentSlot * 1103515245 + 12345) ^ 0x12345678) >>> 0);
    for (let i = items.length - 1; i > 0; i--) {
      const j = Math.floor(interleaveRng() * (i + 1));
      [items[i], items[j]] = [items[j], items[i]];
    }
    sendJSONCached(req, res, {
      items,
      adminPickCount,
      hotPickCount,
      dailyWordCount: dailyWordPicks.length,
      enabled: sl.enabled !== false,
      suggestListUpdatedAt: config.settings.suggestListUpdatedAt || 0,
      // 每日經文：伺服器依時段挑好一句（同一時段所有讀者同一句，不受推薦開關影響）。
      // verseNextAt 到了前端會重新抓。verses 只留這一句，給還沒更新的舊版前端用。
      verse: withVerseId(dailyVerse.verse),
      verseNextAt: dailyVerse.verse ? dailyVerse.nextAt : 0,
      verseRotateHours: dailyVerse.rotateHours,
      verses: dailyVerse.verse ? [withVerseId(dailyVerse.verse)] : [],
      announcement: {
        enabled: !!config.settings.enableAnnouncement,
        message: config.settings.announcementMessage || '',
        updatedAt: config.settings.announcementUpdatedAt || 0,
        collapsed: config.settings.announcementCollapsedCount ?? 3,
        // 每一行公告連到的說明文章 { "<這一行>": { id, title } }
        links: announceArticles.linksFor(config.settings.announcementMessage)
      }
    });
  } catch (err) {
    Logger.error('Suggest', 'Failed to build suggestion list', err, req);
    sendJSON(res, 500, { error: 'Failed to load suggestions' });
  }
}

// ── §19 System Hardware Stats & Monitor ──────────────────────
// 前四個是無狀態的工具函式（只依賴 fs/os/path），可安全複用：
//   getDockerMemoryLimit  讀 cgroup v1/v2 的記憶體上限，非容器則回退 totalmem
//   getDirSizeAsync       遞迴加總目錄大小
//   getCpuUsagePct        以兩次取樣差值計算使用率（狀態僅 lastCpuTimes）
//   isDockerContainer     偵測 /.dockerenv、cgroup 字串

async function getDockerMemoryLimit() {
  try {
    const raw = await fs.promises.readFile('/sys/fs/cgroup/memory.max', 'utf-8');
    const val = raw.trim();
    if (val && val !== 'max') {
      const bytes = parseInt(val, 10);
      if (Number.isFinite(bytes) && bytes > 0) return bytes;
    }
  } catch (_) {}

  try {
    const raw = await fs.promises.readFile('/sys/fs/cgroup/memory/memory.limit_in_bytes', 'utf-8');
    const val = raw.trim();
    if (val) {
      const bytes = parseInt(val, 10);
      if (Number.isFinite(bytes) && bytes > 0 && bytes < 9007199254740991) return bytes;
    }
  } catch (_) {}

  return os.totalmem();
}

async function getDirSizeAsync(dirPath) {
  let size = 0;
  try {
    const entries = await fs.promises.readdir(dirPath, { withFileTypes: true });
    for (const entry of entries) {
      const full = path.join(dirPath, entry.name);
      if (entry.isDirectory()) {
        size += await getDirSizeAsync(full);
      } else if (entry.isFile()) {
        const s = await fs.promises.stat(full).catch(() => null);
        if (s) size += s.size;
      }
    }
  } catch (_) {}
  return size;
}

let lastCpuTimes = null;

function getCpuUsagePct() {
  const cpus = os.cpus();
  if (!cpus || cpus.length === 0) return 0;
  let totalIdle = 0;
  let totalTick = 0;
  for (const cpu of cpus) {
    for (const type in cpu.times) {
      totalTick += cpu.times[type];
    }
    totalIdle += cpu.times.idle;
  }
  if (!lastCpuTimes) {
    lastCpuTimes = { idle: totalIdle, total: totalTick };
    return 0;
  }
  const idleDelta = totalIdle - lastCpuTimes.idle;
  const totalDelta = totalTick - lastCpuTimes.total;
  lastCpuTimes = { idle: totalIdle, total: totalTick };
  if (totalDelta <= 0) return 0;
  const usedPct = 100 - (idleDelta / totalDelta) * 100;
  return parseFloat(Math.min(100, Math.max(0, usedPct)).toFixed(1));
}

function isDockerContainer() {
  try {
    if (fs.existsSync('/.dockerenv') || fs.existsSync('/run/.containerenv')) return true;
    if (fs.existsSync('/proc/1/cgroup')) {
      const content = fs.readFileSync('/proc/1/cgroup', 'utf-8');
      if (content.includes('docker') || content.includes('containerd') || content.includes('kubepods')) return true;
    }
  } catch (_) {}
  return false;
}

// ── §19 (續) Hardware Stats Aggregator ────────────────────────
// getSystemHardwareStats 是「聚合器」而非獨立模組：它讀取約 20 個全域
// 狀態（searchIndex、dictIndex、httpMetrics、sessions、searchMetrics、
// sectionIndexMetrics、workerPool 等）並組成單一回應物件。因此它必須
// 留在 server.js，抽取到 lib/ 需注入全部依賴，反而更難維護。
async function getSystemHardwareStats() {
  const cpus = os.cpus() || [];
  const loadAvg = os.loadavg() || [0, 0, 0];
  const containerMemLimit = await getDockerMemoryLimit();
  const processMem = process.memoryUsage();
  const cpuUsagePct = getCpuUsagePct();
  const isDocker = isDockerContainer();

  let storageStats = { total: 0, free: 0, available: 0, used: 0, usagePct: 0 };
  try {
    const sf = await fs.promises.statfs(getMdRoot());
    const total = sf.blocks * sf.bsize;
    const free = sf.bfree * sf.bsize;
    const avail = sf.bavail * sf.bsize;
    const used = total - free;
    storageStats = {
      total,
      free,
      available: avail,
      used,
      usagePct: total > 0 ? parseFloat(((used / total) * 100).toFixed(1)) : 0
    };
  } catch (_) {}

  let cacheSize = 0;
  try {
    if (fs.existsSync(SEARCH_INDEX_CACHE_BIN)) {
      cacheSize = fs.statSync(SEARCH_INDEX_CACHE_BIN).size;
    } else if (fs.existsSync(SEARCH_INDEX_CACHE_FILE)) {
      cacheSize = fs.statSync(SEARCH_INDEX_CACHE_FILE).size;
    }
  } catch (_) {}

  let analyticsStoreSize = 0;
  try { analyticsStoreSize = (await fs.promises.stat(ANALYTICS_STORE_PATH)).size; } catch (_) {}
  const logsDirSize = await getDirSizeAsync(LOG_DIR);
  const indexDirSize = await getDirSizeAsync(INDEX_DIR);

  let indexFileMtime = searchIndex.createdAt || null;
  try {
    if (fs.existsSync(SEARCH_INDEX_CACHE_BIN)) {
      const stat = fs.statSync(SEARCH_INDEX_CACHE_BIN);
      indexFileMtime = stat.mtime ? stat.mtime.toISOString() : (stat.birthtime ? stat.birthtime.toISOString() : indexFileMtime);
    } else if (fs.existsSync(SEARCH_INDEX_CACHE_FILE)) {
      const stat = fs.statSync(SEARCH_INDEX_CACHE_FILE);
      indexFileMtime = stat.mtime ? stat.mtime.toISOString() : (stat.birthtime ? stat.birthtime.toISOString() : indexFileMtime);
    }
  } catch (err) {
    Logger.warn('Hardware', 'Failed to stat search index cache file', err);
  }

  if (indexFileMtime) {
    searchIndex.createdAt = indexFileMtime;
  }

  let dictCacheSize = 0;
  let dictIndexFileMtime = dictIndex.createdAt || null;
  try {
    if (fs.existsSync(DICT_INDEX_CACHE_BIN)) {
      const stat = fs.statSync(DICT_INDEX_CACHE_BIN);
      dictCacheSize = stat.size;
      dictIndexFileMtime = stat.mtime ? stat.mtime.toISOString() : (stat.birthtime ? stat.birthtime.toISOString() : dictIndexFileMtime);
    }
  } catch (err) {
    Logger.warn('Hardware', 'Failed to stat dictionary index cache file', err);
  }
  if (dictIndexFileMtime) {
    dictIndex.createdAt = dictIndexFileMtime;
  }

  const now = Date.now();
  const cutoff = now - 60000;
  httpMetrics.recentRequestTimes = httpMetrics.recentRequestTimes.filter(t => t >= cutoff);
  const requestsPerMin = httpMetrics.recentRequestTimes.length;
  const avgResponseTimeMs = httpMetrics.totalRequests > 0 ? parseFloat((httpMetrics.totalResponseTimeMs / httpMetrics.totalRequests).toFixed(1)) : 0;
  
  let activeSessions = 0;
  try { activeSessions = accountsDb.countActiveSessions(); } catch (_) {}

  const totalSearchQueries = searchMetrics.totalQueries;
  const searchCacheHits = searchMetrics.cacheHits;
  const searchCacheMisses = searchMetrics.cacheMisses;
  const hitRatePct = totalSearchQueries > 0 ? parseFloat(((searchCacheHits / totalSearchQueries) * 100).toFixed(1)) : 0;
  const avgSearchTimeMs = searchCacheMisses > 0 ? parseFloat((searchMetrics.totalSearchTimeMs / searchCacheMisses).toFixed(1)) : 0;
  const vaultTotalSizeBytes = searchIndex.fileList ? searchIndex.fileList.reduce((acc, f) => acc + (f.size || 0), 0) : 0;

  return {
    timestamp: new Date().toISOString(),
    system: {
      platform: process.platform,
      arch: process.arch,
      nodeVersion: process.version,
      isDocker,
      sysUptime: Math.floor(os.uptime()),
      processUptime: Math.floor(process.uptime())
    },
    cpu: {
      model: cpus.length > 0 ? cpus[0].model : 'Unknown CPU',
      cores: cpus.length,
      usagePct: cpuUsagePct,
      loadAvg: [
        parseFloat(loadAvg[0].toFixed(2)),
        parseFloat(loadAvg[1].toFixed(2)),
        parseFloat(loadAvg[2].toFixed(2))
      ]
    },
    memory: {
      containerLimit: containerMemLimit,
      hostTotal: os.totalmem(),
      hostFree: os.freemem(),
      rss: processMem.rss,
      heapTotal: processMem.heapTotal,
      heapUsed: processMem.heapUsed,
      external: processMem.external,
      arrayBuffers: processMem.arrayBuffers,
      rssUsagePct: parseFloat(((processMem.rss / containerMemLimit) * 100).toFixed(1)),
      heapUsagePct: parseFloat(((processMem.heapUsed / processMem.heapTotal) * 100).toFixed(1))
    },
    storage: {
      vaultPath: getMdRoot(),
      vaultFs: storageStats,
      cacheSizeBytes: cacheSize,
      analyticsStoreSizeBytes: analyticsStoreSize,
      logsDirSizeBytes: logsDirSize,
      indexDirSizeBytes: indexDirSize
    },
    index: {
      ready: searchIndex.ready,
      building: searchIndex.building,
      totalFiles: searchIndex.fileList ? searchIndex.fileList.length : 0,
      totalUnits: searchIndex.units ? searchIndex.units.length : 0,
      uniqueBigrams: searchIndex.bigrams ? searchIndex.bigrams.size : 0,
      cacheSizeBytes: cacheSize,
      vaultSig: searchIndex.vaultSig || '',
      createdAt: indexFileMtime,
      lastModified: indexFileMtime
    },
    dictIndex: {
      enabled: config.settings.dictionaryEnabled === true,
      ready: dictIndex.ready,
      building: dictIndex.building,
      totalFiles: dictIndex.fileList ? dictIndex.fileList.length : 0,
      totalUnits: dictIndex.units ? dictIndex.units.length : 0,
      uniqueBigrams: dictIndex.bigrams ? dictIndex.bigrams.size : 0,
      cacheSizeBytes: dictCacheSize,
      createdAt: dictIndexFileMtime,
      lastModified: dictIndexFileMtime
    },
    search: {
      totalQueries: totalSearchQueries,
      cacheHits: searchCacheHits,
      cacheMisses: searchCacheMisses,
      hitRatePct: hitRatePct,
      avgSearchTimeMs: avgSearchTimeMs,
      lastSearchTimeMs: searchMetrics.lastSearchTimeMs,
      cacheEntries: searchCache.size,
      vaultTotalSizeBytes: vaultTotalSizeBytes
    },
    sectionIndexCache: {
      lruHit: sectionIndexMetrics.lruHit,
      mirrorHit: sectionIndexMetrics.mirrorHit,
      build: sectionIndexMetrics.build,
      evictions: sectionIndexMetrics.evictions,
      // Share of large-file reads that avoided the worker scan entirely.
      hitRatePct: (() => {
        const total = sectionIndexMetrics.lruHit + sectionIndexMetrics.mirrorHit + sectionIndexMetrics.build;
        return total > 0 ? parseFloat((((sectionIndexMetrics.lruHit + sectionIndexMetrics.mirrorHit) / total) * 100).toFixed(1)) : 0;
      })(),
      lruSize: sectionIndexCache.size,
      lruMax: SECTION_INDEX_MAX_CACHE,
      mirrorSize: sectionIndexDiskCache.size,
      mirrorMax: SECTION_INDEX_DISK_MAX,
      binLoaded: sectionIndexBinLoaded,
      dictEntries: dictSectionIndexCache.size
    },
    network: {
      totalRequests: httpMetrics.totalRequests,
      requestsPerMin: requestsPerMin,
      avgResponseTimeMs: avgResponseTimeMs,
      activeSessions: activeSessions
    },
    workers: {
      renderCount: workerPool.length,
      renderIdle: workerPool.filter(w => w.idle).length,
      indexCount: indexWorkerPool.length,
      indexIdle: indexWorkerPool.filter(w => w.idle).length,
      count: workerPool.length + indexWorkerPool.length,
      idle: workerPool.filter(w => w.idle).length + indexWorkerPool.filter(w => w.idle).length
    }
  };
}

async function handleHardwareStats(req, res) {
  if (!requireAdmin(req, res, sendJSON)) return;
  try {
    const stats = await getSystemHardwareStats();
    return sendJSON(res, 200, stats);
  } catch (err) {
    return sendJSON(res, 500, { error: err.message });
  }
}

// ── §19.5 Admin Maintenance Handlers ─────────────────────────
// 這些處理器原本被歸在 §19「系統硬體監控」之下，但它們並非硬體資訊，
// 而是後台維護操作（重建索引、改密碼、路徑診斷、重建 sitemap、清快取）。
// 全部都需要 requireAdmin，且都會改動伺服器狀態。
// 與 §19 唯一的關聯是 handleHardwareStats 同樣需要管理員權限。

async function handleRebuildIndex(req, res) {
  if (!requireAdmin(req, res, sendJSON)) return;
  try {
    searchCache.clear();
    invalidateSectionIndexes();
    buildSearchIndexAsync(true).catch(err => {
      Logger.error('Index', 'Manual index rebuild error', err);
    });
    return sendJSON(res, 200, { success: true, message: 'Index rebuild initiated' });
  } catch (err) {
    return sendJSON(res, 500, { error: err.message });
  }
}

async function handleRebuildDictIndex(req, res) {
  if (!requireAdmin(req, res, sendJSON)) return;
  try {
    buildDictIndexAsync(true).catch(err => {
      Logger.error('DictIndex', 'Manual dictionary index rebuild error', err);
    });
    return sendJSON(res, 200, { success: true, message: 'Dictionary index rebuild initiated' });
  } catch (err) {
    return sendJSON(res, 500, { error: err.message });
  }
}

async function handleAdminPassword(req, res) {
  // A single-user bundle has no administrator account by design: access is
  // decided by the transport (loopback), not by a password. Accepting a
  // password change here would create an account that nothing ever checks and
  // that silently locks the owner out of their own maintenance panel.
  if (IS_SINGLE_USER) {
    return sendJSON(res, 409, {
      error: '單機模式不使用管理員密碼',
      authMode: 'single-user'
    });
  }
  if (!requireAdmin(req, res, sendJSON)) return;
  // 管理員也是一般帳號：改密碼走帳號模組（驗證目前密碼、登出其他裝置、寫入稽核紀錄）。
  try {
    return await accounts.handleChangePassword(req, res, { user: getAdminUser(req), session: require('./lib/session').getSession(req).session });
  } catch (err) {
    Logger.error('Admin', 'Admin password change failed', err, req);
    if (!res.headersSent) return sendJSON(res, 500, { error: 'Internal Server Error' });
  }
}

async function handleAdminDiagnosePath(req, res) {
  if (!requireAdmin(req, res, sendJSON)) return;

  try {
    const data = await readJSONBody(req);
    const { targetPath, type } = data; // type: 'vault' | 'dict'
    if (!targetPath || typeof targetPath !== 'string') {
      return sendJSON(res, 400, { error: '請提供要檢測的路徑' });
    }

    const resolved = path.resolve(targetPath.trim());
    if (!fs.existsSync(resolved)) {
      return sendJSON(res, 200, {
        exists: false,
        path: resolved,
        error: '該路徑不存在。請確認路徑或 Docker 卷是否已正確掛載。'
      });
    }

    const stats = fs.statSync(resolved);
    if (!stats.isDirectory()) {
      return sendJSON(res, 200, {
        exists: true,
        isDir: false,
        path: resolved,
        error: '該路徑存在但不是目錄（為一般檔案）。'
      });
    }

    // Check readability
    try {
      fs.accessSync(resolved, fs.constants.R_OK);
    } catch (e) {
      return sendJSON(res, 200, {
        exists: true,
        isDir: true,
        readable: false,
        path: resolved,
        error: '該目錄無讀取權限 (Permission Denied)。'
      });
    }

    let writable = true;
    try {
      fs.accessSync(resolved, fs.constants.W_OK);
    } catch (_) {
      writable = false;
    }

    let filesCount = 0;
    let sampleNames = [];
    if (type === 'dict') {
      const entries = fs.readdirSync(resolved, { withFileTypes: true });
      const dictFiles = entries.filter(e => e.isFile() && !e.name.startsWith('.'));
      filesCount = dictFiles.length;
      sampleNames = dictFiles.slice(0, 8).map(e => e.name);
    } else {
      // type === 'vault': count markdown files quickly
      const stack = [resolved];
      while (stack.length > 0 && filesCount < 50000) {
        const cur = stack.pop();
        try {
          const entries = fs.readdirSync(cur, { withFileTypes: true });
          for (const ent of entries) {
            if (ent.name.startsWith('.')) continue;
            if (ent.isDirectory()) {
              stack.push(path.join(cur, ent.name));
            } else if (ent.isFile() && ent.name.toLowerCase().endsWith('.md')) {
              filesCount++;
              if (sampleNames.length < 5) sampleNames.push(ent.name);
            }
          }
        } catch (_) {}
      }
    }

    return sendJSON(res, 200, {
      exists: true,
      isDir: true,
      readable: true,
      writable,
      path: resolved,
      count: filesCount,
      sampleNames,
      type: type || 'vault'
    });
  } catch (err) {
    if (err && err.status === 413) return sendPayloadTooLarge(res);
    return sendJSON(res, 500, { error: err.message });
  }
}

async function handleAdminRebuildSitemap(req, res) {
  if (!requireAdmin(req, res, sendJSON)) return;

  try {
    const t0 = Date.now();
    clearSitemapCache(); // 強制重新掃描保管庫目錄樹並清空快取
    const baseUrl = getBaseUrl(req, config.settings.siteUrl);
    const { xml, totalUrls } = await generateSitemapXml(baseUrl, null);
    cachedSitemapXml = xml;
    cachedSitemapTime = Date.now();
    sitemapDirty = false;

    const durationMs = Date.now() - t0;
    Logger.info('SEO', `Sitemap rebuilt: ${totalUrls} URLs generated in ${durationMs}ms`, req);

    return sendJSON(res, 200, {
      success: true,
      totalUrls,
      durationMs,
      sitemapUrl: `${baseUrl}/sitemap.xml`,
      sitemapBuiltAt: cachedSitemapTime
    });
  } catch (err) {
    return sendJSON(res, 500, { error: err.message });
  }
}

function handleAdminClearCache(req, res) {
  if (!requireAdmin(req, res, sendJSON)) return;

  const staticCount = staticCache.size;
  const searchCount = searchCache.size;
  staticCache.clear();
  searchCache.clear();
  cachedSitemapXml = null;
  cachedTree = null;
  sitemapDirty = true;

  Logger.info('Admin', `In-memory caches cleared: ${staticCount} static entries, ${searchCount} search entries`, req);
  return sendJSON(res, 200, {
    success: true,
    staticCount,
    searchCount,
    message: `已清空 ${staticCount} 個靜態資源快取、${searchCount} 筆搜尋快取與 Sitemap 快取。`
  });
}

/**
 * 傳回已聚合的 Analytics 統計資料（GET /api/admin/analytics?range=...&tz=...）。
 * 需要後台認證（isAuthenticated）。
 *
 * @param {http.IncomingMessage} req   - HTTP 請求物件
 * @param {http.ServerResponse}  res   - HTTP 回應物件
 * @param {Object}               query - 查詢參數：range（7d/30d/90d，預設 30d）、tz（時區）
 */
async function handleAnalytics(req, res, query) {
  if (!requireAdmin(req, res, sendJSON)) return;

  try {
    const data = await getAnalyticsData(parseAnalyticsRange(query.range), query.tz || 'auto');
    return sendJSON(res, 200, { ...data, shareCard: await shareStats.withVerseTexts(data.shareCard || shareStats.emptyShareSummary()) });
  } catch (err) {
    return sendJSON(res, 400, { error: err.message });
  }
}

async function handleAnalyticsExport(req, res, query) {
  if (!verifySameOrigin(req)) {
    return sendJSON(res, 403, { error: 'Forbidden: Cross-origin request blocked' });
  }

  // Session tokens must only be supplied in request headers. Query strings are
  // routinely persisted in browser history, access logs, and referrer data.
  if (!requireAdmin(req, res, sendJSON)) return;

  const format = query.format === 'csv' ? 'csv' : 'json';
  let rangeKey;
  try { rangeKey = parseAnalyticsRange(query.range); } catch (err) { return sendJSON(res, 400, { error: err.message }); }
  const raw = await getAnalyticsData(rangeKey, query.tz || 'auto');
  const data = { ...raw, shareCard: await shareStats.withVerseTexts(raw.shareCard || shareStats.emptyShareSummary()) };

  if (format === 'csv') {
    const tz = query.tz || 'auto';
    const formatTime = (ts) => {
      if (!ts) return '';
      try {
        const d = new Date(ts);
        if (Number.isNaN(d.getTime())) return String(ts);
        const timeZone = (tz && tz !== 'auto') ? tz : 'UTC';
        return new Intl.DateTimeFormat('zh-TW', {
          timeZone,
          year: 'numeric', month: '2-digit', day: '2-digit',
          hour: '2-digit', minute: '2-digit', second: '2-digit',
          hour12: false
        }).format(d).replace(/\//g, '-');
      } catch (_) {
        return String(ts);
      }
    };

    let csv = '\uFEFF';
    // 1. Report Metadata & Summary
    csv += `[數據分析報表 - mdWebview]\n`;
    csv += `時間範圍,${rangeKey},統計時區,${tz},報表生成時間,${formatTime(new Date())}\n\n`;

    csv += `[數據摘要]\n`;
    csv += `指標項目,數值\n`;
    csv += `總閱讀點閱數 (PV),${data.summary.totalViews || 0}\n`;
    csv += `獨立訪客數 (UV),${data.summary.uniqueIps || 0}\n`;
    csv += `搜尋總次數,${data.summary.totalSearches || 0}\n`;
    csv += `活躍文章數,${data.summary.activeFiles || 0}\n`;
    const avgViews = (data.summary.activeFiles > 0) ? (data.summary.totalViews / data.summary.activeFiles).toFixed(1) : '0';
    csv += `平均每篇點閱數,${avgViews}\n`;
    csv += `辭典搜尋次數,${data.summary.dictSearches || 0}\n`;
    csv += `辭典查閱詞條數,${data.summary.dictLookups || 0}\n\n`;

    // 2. Top Files
    csv += `[熱門閱讀經論排行 (Top ${data.topFiles.length})]\n`;
    csv += '排名,文章標題/檔名,文章路徑,總點閱數,獨立IP數,最後閱讀時間\n';
    data.topFiles.forEach((f, idx) => {
      csv += `${idx + 1},${sanitizeCsvField(f.fileName)},${sanitizeCsvField(f.path)},${f.views || 0},${f.uniqueIps || 0},${sanitizeCsvField(formatTime(f.lastAccess))}\n`;
    });
    csv += '\n';

    // 3. Top Searches
    if (data.topSearches && data.topSearches.length > 0) {
      csv += `[熱門全文搜尋關鍵字 (Top ${data.topSearches.length})]\n`;
      csv += '排名,搜尋關鍵字,搜尋次數,最後搜尋時間\n';
      data.topSearches.forEach((s, idx) => {
        csv += `${idx + 1},${sanitizeCsvField(s.query)},${s.count || 0},${sanitizeCsvField(formatTime(s.lastSearch))}\n`;
      });
      csv += '\n';
    }

    // 4. Top Dict Lookups
    if (data.topLookups && data.topLookups.length > 0) {
      csv += `[熱門辭典查閱詞條 (Top ${data.topLookups.length})]\n`;
      csv += '排名,查閱詞條,所屬辭典,查閱次數,最後查閱時間\n';
      data.topLookups.forEach((l, idx) => {
        csv += `${idx + 1},${sanitizeCsvField(l.headword)},${sanitizeCsvField(l.fileName || l.path)},${l.count || 0},${sanitizeCsvField(formatTime(l.lastLookup))}\n`;
      });
      csv += '\n';
    }

    // 5. Top Dict Searches
    if (data.topDictSearches && data.topDictSearches.length > 0) {
      csv += `[熱門辭典搜尋關鍵字 (Top ${data.topDictSearches.length})]\n`;
      csv += '排名,辭典關鍵字,搜尋次數,最後搜尋時間\n';
      data.topDictSearches.forEach((s, idx) => {
        csv += `${idx + 1},${sanitizeCsvField(s.query)},${s.count || 0},${sanitizeCsvField(formatTime(s.lastSearch))}\n`;
      });
      csv += '\n';
    }

    // 6. 早安圖（每日經句分享卡）
    const sc = data.shareCard;
    if (sc) {
      csv += `[早安圖分享]\n`;
      csv += '動作,次數\n';
      sc.actions.forEach(a => { csv += `${sanitizeCsvField(a.label)},${a.count || 0}\n`; });
      csv += `分享出去合計,${sc.sends || 0}\n`;
      csv += `打開面板後分享比例 (%),${sc.sendRate === null ? '' : sc.sendRate}\n\n`;
      if (sc.layouts.length) {
        csv += '版型,分享次數\n';
        sc.layouts.forEach(l => { csv += `${sanitizeCsvField(`${l.layout} ${ShareCard.LAYOUT_NAMES[l.layout] || ''}`.trim())},${l.count}\n`; });
        csv += '\n';
      }
      if (sc.verses.length) {
        csv += '排名,經句,出處,代號,分享次數\n';
        sc.verses.forEach((v, idx) => { csv += `${idx + 1},${sanitizeCsvField(v.text || '（已不在清單）')},${sanitizeCsvField(v.source)},${sanitizeCsvField(v.id)},${v.count}\n`; });
        csv += '\n';
      }
      if (sc.pics.length) {
        csv += '排名,背景圖,分享次數\n';
        sc.pics.forEach((p, idx) => { csv += `${idx + 1},${sanitizeCsvField(p.pic)},${p.count}\n`; });
        csv += '\n';
      }
      if (sc.errors.length) {
        csv += '失敗原因,次數\n';
        sc.errors.forEach(e => { csv += `${sanitizeCsvField(e.label)},${e.count}\n`; });
        csv += '\n';
      }
    }

    // 7. Top IPs
    if (data.ipDistribution && data.ipDistribution.length > 0) {
      csv += `[訪客來源 IP 分佈 (Top ${data.ipDistribution.length})]\n`;
      csv += '排名,IP 地址,請求次數,最後訪問時間\n';
      data.ipDistribution.forEach((ip, idx) => {
        csv += `${idx + 1},${sanitizeCsvField(ip.ip)},${ip.requests || 0},${sanitizeCsvField(formatTime(ip.lastAccess))}\n`;
      });
    }

    res.writeHead(200, Object.assign({
      'Content-Type': 'text/csv; charset=utf-8',
      'Content-Disposition': `attachment; filename="analytics-report-${rangeKey}.csv"`
    }, SECURITY_HEADERS));
    return res.end(csv);
  } else {
    res.writeHead(200, Object.assign({
      'Content-Type': 'application/json; charset=utf-8',
      'Content-Disposition': `attachment; filename="analytics-report-${rangeKey}.json"`
    }, SECURITY_HEADERS));
    return res.end(JSON.stringify(data, null, 2));
  }
}

// ── First-run setup token ────────────────────────────────────
// ADMIN_SETUP_TOKEN lets an operator pre-provision the token (e.g. in a
// docker-compose secret); otherwise one is generated per process and printed
// to the console at boot. It is never written to config, the log buffer or
// the jsonl access logs.
// 後台只有一個「時區」設定（網站與經文庫頁）。選了特定地區時，報表信也改用它；
// 「自動」是看後台的人的瀏覽器時區，伺服器無從得知，報表信就維持原本的時區。
function syncReportsTimezone(tz) {
  if (!tz || tz === 'auto') return;
  try { new Intl.DateTimeFormat('en-US', { timeZone: tz }); } catch (_) { return; }
  try {
    const reports = require('./lib/reports');
    if (reports.getSettings().timezone !== tz) reports.saveSettings({ timezone: tz });
  } catch (err) {
    Logger.warn('Reports', `Could not sync report timezone: ${err.message}`);
  }
}

let setupTokenValue = null;
function getSetupToken() {
  if (!setupTokenValue) {
    const fromEnv = (process.env.ADMIN_SETUP_TOKEN || '').trim();
    setupTokenValue = fromEnv || crypto.randomBytes(12).toString('base64url');
  }
  return setupTokenValue;
}

function isAdminSetup() {
  return accounts.hasAdmin() || !!(config.admin && config.admin.username);
}

function announceSetupTokenIfNeeded() {
  if (IS_SINGLE_USER || isAdminSetup()) return;
  const fromEnv = !!(process.env.ADMIN_SETUP_TOKEN || '').trim();
  const token = getSetupToken();
  console.log('  ⚠  No administrator configured yet.');
  if (fromEnv) {
    console.log('     Complete first-run setup with the token from ADMIN_SETUP_TOKEN.');
  } else {
    console.log(`     First-run setup token: ${token}`);
    console.log('     (Enter it in the setup dialog. It changes on every restart until setup is done.)');
  }
  console.log('');
}

/** 匿名 GET /api/admin/status 可以看到的設定欄位（白名單）。 */
const PUBLIC_STATUS_SETTINGS = Object.freeze([
  'defaultFontSize', 'defaultTheme', 'defaultSearchMode', 'siteName', 'siteUrl',
  'enableVersion', 'version', 'enableDownload', 'downloadUrl', 'dictionaryEnabled',
  'enableAnnouncement', 'announcementMessage', 'announcementUpdatedAt', 'announcementCollapsedCount',
  'suggestListUpdatedAt', 'maxProximityDistance', 'timezone',
  'seoSiteDescription', 'seoKeywords', 'seoOgImage', 'seoRobotsIndex', 'seoBlockAiBots', 'seoDisallowPaths',
  'googleSiteVerification', 'bingSiteVerification', 'baiduSiteVerification', 'seoEnableSearchBox', 'seoHomepageSummary',
  'readerFooterVerse'
]);

// ── §20 HTTP Server & Main Request Router ────────────────────
const server = http.createServer((req, res) => {
  const reqStart = Date.now();
  res.once('close', loadMetrics.begin());
  res.reqHeadersAcceptEncoding = req.headers['accept-encoding'] || '';

  let parsed;
  try {
    const rawHost = req.headers.host || 'localhost';
    parsed = new URL(req.url, `http://${rawHost}`);
  } catch (_) {
    res.writeHead(400, Object.assign({ 'Content-Type': 'text/plain; charset=utf-8' }, SECURITY_HEADERS));
    return res.end('Bad Request: Invalid URL or Host header');
  }

  try {
    const pathname = parsed.pathname;
    const query = Object.fromEntries(parsed.searchParams);
    // Redact ?token= (session / email links) and OAuth ?code= / ?state= so they never reach the access log.
    const logSearch = parsed.search ? parsed.search.replace(/([?&](?:token|code|state)=)[^&]*/gi, '$1[REDACTED]') : '';

  // HTTP Access Logging Middleware
  const origEnd = res.end;
  res.end = function(...args) {
    origEnd.apply(res, args);
    const duration = Date.now() - reqStart;
    const now = Date.now();

    httpMetrics.totalRequests++;
    httpMetrics.totalResponseTimeMs += duration;
    if (!res._loadRecorded) {
      res._loadRecorded = true;
      loadMetrics.record({ pathname, method: req.method, status: res.statusCode, durationMs: duration, bot: isCrawlerRequest(req, null) });
    }
    httpMetrics.recentRequestTimes.push(now);
    if (httpMetrics.recentRequestTimes.length > MAX_RECENT_REQUEST_TIMES) {
      httpMetrics.recentRequestTimes.splice(0, httpMetrics.recentRequestTimes.length - MAX_RECENT_REQUEST_TIMES);
    }

    const isSpecialTagRoute = pathname === '/api/search' || pathname === '/api/search-file' || pathname === '/api/render' || pathname === '/api/tree-filter-event' || pathname === '/api/share-card/event';
    if (!isSpecialTagRoute && (pathname.startsWith('/api/') || pathname.startsWith('/admin/') || res.statusCode >= 400 || duration > 50)) {
      Logger.info('HTTP', `${req.method} ${pathname}${logSearch || ''} -> ${res.statusCode} (${duration}ms)`, req, { durationMs: duration });
    } else {
      Logger.debug('HTTP', `${req.method} ${pathname} -> ${res.statusCode} (${duration}ms)`, req, { durationMs: duration });
    }
  };

  // 早安圖 QR 碼的短網址 /V…、/Q…
  if (req.method === 'GET' || req.method === 'HEAD') {
    const qrPath = shareQr.parseQrPath(pathname);
    if (qrPath) return handleShareQrRedirect(req, res, qrPath);
    const shortFile = shareLink.parsePath(pathname);
    if (shortFile) return handleShortFileRedirect(req, res, shortFile);
    const shortDir = folderOverview.parseDirPath(pathname);
    if (shortDir) return handleShortDirRedirect(req, res, shortDir);
  }

  // Log share link access if present, and handle Crawler Dynamic SSR for Homepage or Specific Markdown File
  if (pathname === '/' || pathname === '') {
    // 每日經句分享連結：換成這一句的 og:image（早安圖），一般讀者與爬蟲都一樣
    if (query.verse && !query.file && (req.method === 'GET' || req.method === 'HEAD')) {
      return handleVerseShareLink(req, res, query);
    }
    // 分享整個資料夾 /?dir=…：預覽圖換成資料夾卡（讀者與爬蟲同一份）
    if (query.dir && !query.file && (req.method === 'GET' || req.method === 'HEAD')) {
      return handleDirShareLink(req, res, query);
    }
    // 選句分享連結（?file=&line=&quote=）：預覽圖換成那張早安圖，爬蟲也拿這一份
    if (query.quote && query.file && (req.method === 'GET' || req.method === 'HEAD')) {
      return handleQuoteShareLink(req, res, query);
    }
    const isBot = isCrawlerRequest(req, query);
    const botName = getCrawlerName(req, query);
    // 爬蟲版頁面在 /api/ 限速之前處理，而 User-Agent 誰都能偽造：另外用每個 IP 的速率限制保護。
    if (isBot && (req.method === 'GET' || req.method === 'HEAD') && !ssrGuard.allow(getClientIP(req))) {
      Logger.warn('RateLimit', `Crawler SSR rate limit exceeded for IP: ${getClientIP(req)} [Bot: ${botName}]`, req);
      res.writeHead(429, Object.assign({ 'Content-Type': 'text/plain; charset=utf-8', 'Retry-After': '5' }, SECURITY_HEADERS));
      return res.end('Too Many Requests');
    }
    if (query.file) {
      Logger.info('ShareLink', `Access file: "${query.file}" at line: ${query.line || 'none'}${isBot ? ` [Bot: ${botName}]` : ''}`, req, { path: query.file, isBot, bot: botName, queryObj: query });
      if (isBot && (req.method === 'GET' || req.method === 'HEAD')) {
        return handleCrawlerSsr(req, res, query.file, query);
      }
    } else if (isBot && (req.method === 'GET' || req.method === 'HEAD')) {
      Logger.info('Crawler', `Homepage access from bot: ${botName}`, req, { isBot, bot: botName, queryObj: query });
      return handleCrawlerSsr(req, res, null, query);
    }
  }

  // Global API Rate Limiting Check (30 req/sec max)
  if (pathname.startsWith('/api/')) {
    if (!checkApiRateLimit(req, res, (ip, count) => {
      Logger.warn('RateLimit', `API rate limit exceeded (${count} req/s) for IP: ${ip}`, req);
    })) {
      res.writeHead(429, Object.assign({
        'Content-Type': 'application/json; charset=utf-8',
        'Retry-After': '1'
      }, SECURITY_HEADERS));
      res.end(JSON.stringify({ error: 'Too Many Requests', retryAfter: 1 }));
      return;
    }
  }

  // SEO & PWA routes
  if (pathname === '/robots.txt' && (req.method === 'GET' || req.method === 'HEAD')) {
    // A single-user library is private by definition and is never reachable by
    // a crawler, so answer with an explicit blanket disallow rather than
    // advertising the sitemap location as the web handler does.
    if (IS_SINGLE_USER) {
      const body = 'User-agent: *\nDisallow: /\n';
      res.writeHead(200, Object.assign({
        'Content-Type': 'text/plain; charset=utf-8',
        'Content-Length': Buffer.byteLength(body),
        'Cache-Control': 'no-store'
      }, SECURITY_HEADERS));
      return res.end(req.method === 'HEAD' ? undefined : body);
    }
    return handleRobotsTxt(req, res);
  }
  if (pathname === '/sitemap.xml' && (req.method === 'GET' || req.method === 'HEAD')) {
    // There is no canonical public address to put in a sitemap, and building
    // one costs a full vault walk that nothing will ever consume.
    if (IS_SINGLE_USER) {
      return sendJSON(res, 404, { error: 'Not available in single-user mode', authMode: 'single-user' });
    }
    return handleSitemapXml(req, res);
  }
  if (pathname === '/manifest.json' && (req.method === 'GET' || req.method === 'HEAD')) {
    return handleManifestJson(req, res);
  }
  if (pathname === '/api/version' && (req.method === 'GET' || req.method === 'HEAD')) {
    return handleVersion(req, res);
  }

  // API routes
  if (pathname === '/api/tree' && req.method === 'GET') {
    return handleTree(req, res);
  }
  if (pathname === '/api/file' && req.method === 'GET') {
    return handleFile(req, res, query);
  }
  if (pathname === '/api/media' && (req.method === 'GET' || req.method === 'HEAD')) {
    return handleMedia(req, res, query);
  }
  if (pathname === '/api/render' && req.method === 'GET') {
    return handleRender(req, res, query);
  }
  if (pathname === '/api/file-brief' && req.method === 'GET') {
    return handleFileBrief(req, res, query);
  }
  if (pathname === '/api/folder-card.jpg' && (req.method === 'GET' || req.method === 'HEAD')) {
    return handleFolderCard(req, res, query);
  }
  if (pathname === '/api/section-index' && req.method === 'GET') {
    return handleSectionIndex(req, res, query);
  }
  if (pathname === '/api/kepan' && req.method === 'GET') {
    return handleKepan(req, res, query);
  }
  if (pathname === '/api/kepan/sutra' && req.method === 'GET') {
    return handleKepanSutra(req, res, query);
  }
  if (pathname === '/api/render-chunk' && req.method === 'GET') {
    return handleRenderChunk(req, res, query);
  }
  if (pathname === '/api/search' && req.method === 'GET') {
    return handleSearch(req, res, query);
  }
  if (pathname === '/api/search-file' && req.method === 'GET') {
    return handleSearchFile(req, res, query);
  }
  if (pathname === '/api/dict-headwords' && req.method === 'GET') {
    return handleDictHeadwords(req, res);
  }
  if (pathname === '/api/dict-search' && req.method === 'GET') {
    return handleDictSearch(req, res, query);
  }
  if (pathname === '/api/dict-event' && req.method === 'POST') {
    return handleDictEvent(req, res);
  }
  if (pathname === '/api/client-error' && req.method === 'POST') {
    return handleClientError(req, res);
  }
  if (pathname === '/api/admin/errors' && req.method === 'GET') {
    return handleAdminErrors(req, res);
  }
  if (pathname === '/api/admin/errors/clear' && req.method === 'POST') {
    return handleAdminErrorsClear(req, res);
  }
  if (pathname === '/api/tree-filter-event' && req.method === 'POST') {
    return handleTreeFilterEvent(req, res);
  }
  if (pathname === '/api/dict-files' && req.method === 'GET') {
    return handleDictFiles(req, res);
  }

  // 帳號、登入、/privacy、/terms 與帳號相關的後台 API（lib/accounts.js）。
  // 不是帳號路由時交回下面的路由。
  if (accounts.isAccountRoute(pathname)) {
    accounts.handle(req, res, pathname, query).then(handled => {
      if (!handled && !res.headersSent) sendJSON(res, 404, { error: 'Not found' });
    }).catch(err => {
      Logger.error('Auth', `Account route failed: ${req.method} ${pathname}`, err, req);
      if (!res.headersSent) sendJSON(res, 500, { error: 'Internal Server Error' });
    });
    return;
  }

  // 朗讀（TTS）：/api/tts/* 與 /api/admin/tts/*（lib/tts.js）
  if (tts.isTtsRoute(pathname)) {
    tts.handle(req, res, pathname, query).then(handled => {
      if (!handled && !res.headersSent) sendJSON(res, 404, { error: 'Not found' });
    }).catch(err => {
      if (err && err.status === 413) { if (!res.headersSent) sendPayloadTooLarge(res); return; }
      if (err && err.status === 503) { if (!res.headersSent) { res.setHeader('Retry-After', '10'); sendJSON(res, 503, { error: err.message, code: err.code || 'BUSY' }); } return; }
      Logger.error('TTS', `TTS route failed: ${req.method} ${pathname}`, err, req);
      if (!res.headersSent) sendJSON(res, 500, { error: 'Internal Server Error' });
    });
    return;
  }

  // 聽經目錄：/api/listen/catalog 與 /api/admin/listen/*（lib/listen-catalog.js）
  if (listenCatalog.isListenRoute(pathname)) {
    listenCatalog.handle(req, res, pathname, query).then(handled => {
      if (!handled && !res.headersSent) sendJSON(res, 404, { error: 'Not found' });
    }).catch(err => {
      if (err && err.status === 413) { if (!res.headersSent) sendPayloadTooLarge(res); return; }
      Logger.error('Listen', `Listen catalog route failed: ${req.method} ${pathname}`, err, req);
      if (!res.headersSent) sendJSON(res, 500, { error: 'Internal Server Error' });
    });
    return;
  }

  // Admin API routes
  if (pathname === '/api/admin/status' && req.method === 'GET') {
    // Redact the absolute vault path (and any other filesystem-layout detail) from
    // the anonymous status payload — it is a useful recon primitive for traversal.
    // 白名單：只回前端（讀者畫面、首次設定）真正用到的欄位。以後新增的設定預設不公開。
    // 不公開：mdRoot、dictionaryPath（檔案路徑）、listenCatalog（很大，讀者用 /api/listen/catalog）、
    // tts（朗讀伺服器的區域網路位址，讀者用 /api/tts/status）、suggestList（管理員的黑名單與推薦清單）。
    const safeSettings = {};
    for (const k of PUBLIC_STATUS_SETTINGS) {
      if (Object.prototype.hasOwnProperty.call(config.settings, k)) safeSettings[k] = config.settings[k];
    }
    // `authMode` tells the client which kind of deployment it is talking to:
    //   'single-user' — no login exists; a loopback caller is already the owner
    //   'admin'       — the historical web behaviour, administrator login required
    // `isSetup` is reported as true in single-user mode because the client uses
    // it to decide whether to raise the first-run setup modal. There is no
    // administrator to create, and forcing one would demand a public canonical
    // URL that a local installation does not have — so the modal must stay shut.
    const authMode = IS_SINGLE_USER ? 'single-user' : 'admin';
    const authorized = isAuthorizedAdmin(req);
    return sendJSON(res, 200, {
      isSetup: IS_SINGLE_USER ? true : isAdminSetup(),
      isAuthenticated: authorized,
      accountsAvailable: !IS_SINGLE_USER && accountsDb.isAvailable(),
      authMode,
      deployTarget: DEPLOY_TARGET,
      isSingleUser: IS_SINGLE_USER,
      requiresPassword: !IS_SINGLE_USER,
      settings: safeSettings
    });
  }
  if (pathname === '/api/admin/analytics' && req.method === 'GET') {
    // Visit analytics measure readers arriving from search engines and social
    // media. A single-user bundle has exactly one reader, so the aggregates are
    // meaningless — hide the endpoint rather than serve an empty report.
    if (IS_SINGLE_USER) {
      return sendJSON(res, 404, { error: 'Not available in single-user mode', authMode: 'single-user' });
    }
    return handleAnalytics(req, res, query);
  }
  if (pathname === '/api/admin/analytics/export' && req.method === 'GET') {
    if (IS_SINGLE_USER) {
      return sendJSON(res, 404, { error: 'Not available in single-user mode', authMode: 'single-user' });
    }
    return handleAnalyticsExport(req, res, query);
  }
  if (pathname === '/api/admin/logs' && req.method === 'GET') {
    if (!requireAdmin(req, res, sendJSON)) return;
    return sendJSON(res, 200, { logs: systemLogBuffer });
  }
  if (pathname === '/api/admin/setup' && req.method === 'POST') {
    // Single-user bundles never create an administrator (see /api/admin/status).
    // Refuse explicitly so a stray client cannot plant credentials in the
    // user's config file and then be surprised by them later.
    if (IS_SINGLE_USER) {
      return sendJSON(res, 403, {
        error: '單機模式不需要管理員帳號',
        authMode: 'single-user'
      });
    }
    if (isAdminSetup()) {
      return sendJSON(res, 400, { error: 'Admin already configured' });
    }
    // First-run admin creation is reachable from the network, so it requires a
    // one-time setup token that only the operator can see (ADMIN_SETUP_TOKEN or
    // the token printed to the server console at boot). Without it, whoever
    // reached a fresh deployment first could claim the administrator account.
    // 管理員建立在 users.db（role=admin）；之後 /api/admin/setup 永久停用。
    return readJSONBody(req).then(async data => {
      const { username, password } = data;
      const email = typeof data.email === 'string' ? data.email.trim() : '';
      const siteUrl = (data.siteUrl || data.settingsSiteUrl || '').trim();
      const name = typeof username === 'string' ? username.trim() : '';
      if ((!name && !email) || typeof password !== 'string' || password.trim() === '') {
        return sendJSON(res, 400, { error: 'Username and password are required' });
      }
      if (!siteUrl) {
        return sendJSON(res, 400, { error: '網站網址為必填項目' });
      }
      const cleanSiteUrl = siteUrl.replace(/\/+$/, '');
      if (!/^https?:\/\//i.test(cleanSiteUrl)) {
        return sendJSON(res, 400, { error: '網站網址格式不正確，必須以 http:// 或 https:// 開頭' });
      }
      if (password.length < 12) {
        return sendJSON(res, 400, { error: '管理員密碼長度至少需為 12 個字元' });
      }
      if (!timingSafeCompare(String(data.setupToken || '').trim(), getSetupToken())) {
        Logger.warn('Admin', 'Rejected first-run setup attempt with a missing or invalid setup token', req);
        return sendJSON(res, 403, {
          error: '設定碼不正確。請至伺服器啟動日誌（例如 docker logs）查看一次性設定碼，或設定 ADMIN_SETUP_TOKEN 環境變數。',
          code: 'INVALID_SETUP_TOKEN'
        });
      }
      const result = await accounts.setupFirstAdmin(req, res, { username: name, email, password });
      if (result.status !== 200) return sendJSON(res, result.status, result.body);
      config.settings.siteUrl = cleanSiteUrl;
      cachedSitemapXml = null;
      sitemapDirty = true;
      saveConfig();
      autoRebuildSitemapAsync().catch(() => {});
      Logger.info('Admin', `Admin account "${(name || email).slice(0, 100)}" and siteUrl "${cleanSiteUrl}" successfully initialized from ${getClientIP(req)}`, req);
      return sendJSON(res, 200, result.body);
    }).catch(err => {
      if (err && err.status === 413) return sendPayloadTooLarge(res);
      Logger.error('Admin', 'First-run setup failed', err, req);
      return sendJSON(res, 500, { error: 'Internal Server Error' });
    });
  }
  if (pathname === '/api/admin/login' && req.method === 'POST') {
    // 舊的管理員登入端點（命令列工具、舊版前端）：同一套帳號登入流程，只接受管理員，
    // 回應另附 token 供 X-Admin-Token 使用。限速、鎖定與 Auth 日誌都在 lib/accounts.js。
    if (IS_SINGLE_USER) {
      return sendJSON(res, 403, { error: '單機模式不需要登入', authMode: 'single-user' });
    }
    if (!isAdminSetup()) {
      return sendJSON(res, 400, { error: 'Admin not configured' });
    }
    // 舊端點也要擋跨站表單：Origin／Referer 有帶就必須同源，且只收 JSON（表單送不出 JSON）。
    if (!accounts.lenientSameOrigin(req)) {
      return sendJSON(res, 403, { error: '請求來源不符', code: 'BAD_ORIGIN' });
    }
    if (!accounts.isJsonRequest(req)) {
      return sendJSON(res, 415, { error: '只接受 JSON 請求', code: 'JSON_REQUIRED' });
    }
    return accounts.handleLegacyAdminLogin(req, res).catch(err => {
      Logger.error('Auth', 'Admin login processing failed', err, req);
      if (!res.headersSent) return sendJSON(res, 500, { error: 'Internal Server Error' });
    });
  }
  if (pathname === '/api/admin/logout' && req.method === 'POST') {
    if (!accounts.lenientSameOrigin(req)) {
      return sendJSON(res, 403, { error: '請求來源不符', code: 'BAD_ORIGIN' });
    }
    return accounts.handleLogout(req, res);
  }
  if (pathname === '/api/admin/daily-verses' && req.method === 'GET') {
    return handleAdminDailyVerses(req, res);
  }
  if (pathname === '/api/admin/settings' && req.method === 'GET') {
    if (!requireAdmin(req, res, sendJSON)) return;
    return sendJSON(res, 200, { settings: config.settings });
  }
  if (pathname === '/api/admin/seo-stats' && req.method === 'GET') {
    // SEO reporting describes how a *public* site is being indexed. A local
    // single-user library is never crawled, so there is nothing to report.
    if (IS_SINGLE_USER) {
      return sendJSON(res, 404, { error: 'Not available in single-user mode', authMode: 'single-user' });
    }
    if (!requireAdmin(req, res, sendJSON)) return;
    const baseUrl = getBaseUrl(req, config.settings.siteUrl);
    const files = cachedTree ? flattenMarkdownFiles(cachedTree) : [];
    return sendJSON(res, 200, {
      totalMarkdownFiles: files.length,
      siteUrl: config.settings.siteUrl || '',
      effectiveBaseUrl: baseUrl,
      sitemapUrl: `${baseUrl}/sitemap.xml`,
      robotsUrl: `${baseUrl}/robots.txt`,
      sitemapCached: !!cachedSitemapXml,
      sitemapBuiltAt: cachedSitemapTime || 0,
      robotsIndex: config.settings.seoRobotsIndex === true,
      blockAiBots: config.settings.seoBlockAiBots !== false
    });
  }
  if (pathname === '/api/admin/settings' && req.method === 'POST') {
    if (!requireAdmin(req, res, sendJSON)) return;
    return readJSONBody(req).then(data => {
      // null means "not provided" (an exported settings file may contain nulls);
      // dropping them keeps partial-update semantics and avoids String(null) === 'null'.
      const incomingSettings = (data && typeof data.settings === 'object' && data.settings !== null && !Array.isArray(data.settings))
        ? Object.fromEntries(Object.entries(data.settings).filter(([, v]) => v !== null))
        : {};
      const {
        mdRoot, defaultFontSize, defaultTheme, siteName, siteUrl, timezone, createIfNotExists,
        enableVersion, version, enableDownload, downloadUrl, suggestList, maxProximityDistance, defaultSearchMode,
        dictionaryEnabled, dictionaryPath, enableAnnouncement, announcementMessage, announcementCollapsedCount,
        seoSiteDescription, seoKeywords, seoOgImage, seoRobotsIndex, seoBlockAiBots, seoDisallowPaths,
        googleSiteVerification, bingSiteVerification, baiduSiteVerification, seoEnableSearchBox, seoHomepageSummary,
        readerFooterVerse
      } = incomingSettings;

      // Validate every field's type up front. updateSettings() mutates
      // config.settings field by field, so a late TypeError (e.g. siteName: 123
      // → "siteName.trim is not a function") used to leave the in-memory config
      // half-updated while the file on disk kept the old values.
      const stringFields = { mdRoot, siteName, siteUrl, timezone, version, downloadUrl, dictionaryPath,
        announcementMessage, seoSiteDescription, seoKeywords, seoOgImage, seoDisallowPaths,
        googleSiteVerification, bingSiteVerification, baiduSiteVerification, seoHomepageSummary, defaultTheme,
        readerFooterVerse };
      for (const [field, value] of Object.entries(stringFields)) {
        if (value !== undefined && typeof value !== 'string') {
          return sendJSON(res, 400, { error: `欄位 ${field} 必須為字串`, code: 'INVALID_FIELD_TYPE', field });
        }
      }
      if (suggestList !== undefined && (typeof suggestList !== 'object' || Array.isArray(suggestList))) {
        return sendJSON(res, 400, { error: '欄位 suggestList 必須為物件', code: 'INVALID_FIELD_TYPE', field: 'suggestList' });
      }
      const KNOWN_THEMES = ['auto', 'obsidian-dark', 'obsidian-light', 'solarized', 'zen', 'gruvbox', 'paper', 'moon', 'bamboo'];
      if (defaultTheme && !KNOWN_THEMES.includes(defaultTheme)) {
        return sendJSON(res, 400, { error: `未知的主題：${defaultTheme}`, code: 'INVALID_THEME', field: 'defaultTheme' });
      }

      // Allow partial settings updates: if mdRoot is omitted, preserve existing config.settings.mdRoot
      if (mdRoot !== undefined && (!mdRoot || mdRoot.trim() === '')) {
        return sendJSON(res, 400, { error: 'Directory path cannot be empty' });
      }

      const resolvedPath = (mdRoot !== undefined)
        ? path.resolve(mdRoot.trim())
        : (config.settings.mdRoot ? path.resolve(config.settings.mdRoot) : '');

      if (!resolvedPath) {
        return sendJSON(res, 400, { error: 'Directory path cannot be empty' });
      }
      const nextDictEnabled = dictionaryEnabled !== undefined ? !!dictionaryEnabled : config.settings.dictionaryEnabled;
      const nextDictPath = (dictionaryPath !== undefined)
        ? (String(dictionaryPath).trim() ? path.resolve(String(dictionaryPath).trim()) : deriveDictRoot(resolvedPath))
        : config.settings.dictionaryPath;

      // Every file under mdRoot / dictionaryPath becomes publicly readable, so
      // refuse the filesystem root, system directories and the app directory.
      if (mdRoot !== undefined && isForbiddenContentRoot(resolvedPath, APP_ROOT)) {
        return sendJSON(res, 400, {
          error: `不允許將經文庫設為系統目錄或根目錄："${resolvedPath}"`,
          code: 'FORBIDDEN_ROOT',
          field: 'mdRoot'
        });
      }
      if (dictionaryPath !== undefined && nextDictPath && isForbiddenContentRoot(nextDictPath, APP_ROOT)) {
        return sendJSON(res, 400, {
          error: `不允許將辭典目錄設為系統目錄或根目錄："${nextDictPath}"`,
          code: 'FORBIDDEN_ROOT',
          field: 'dictionaryPath'
        });
      }

      const updateSettings = () => {
        if (config.settings.mdRoot !== resolvedPath) {
          config.settings.mdRoot = resolvedPath;
          resetTreeWatcher();
        }
        if (defaultFontSize) {
          config.settings.defaultFontSize = Math.max(12, Math.min(32, parseInt(defaultFontSize)));
        }
        if (defaultTheme) {
          config.settings.defaultTheme = defaultTheme;
        }
        if (siteName !== undefined) {
          config.settings.siteName = siteName.trim() || 'mdWebview';
        }
        if (siteUrl !== undefined) {
          config.settings.siteUrl = String(siteUrl).trim().replace(/\/+$/, '');
        }
        if (timezone !== undefined) {
          config.settings.timezone = String(timezone).trim() || 'auto';
          syncReportsTimezone(config.settings.timezone);
        }
        if (enableVersion !== undefined) {
          config.settings.enableVersion = !!enableVersion;
        }
        if (version !== undefined) {
          config.settings.version = String(version).trim();
        }
        if (enableDownload !== undefined) {
          config.settings.enableDownload = !!enableDownload;
        }
        if (downloadUrl !== undefined) {
          config.settings.downloadUrl = String(downloadUrl).trim();
        }
        if (readerFooterVerse !== undefined) {
          // 卷終回向偈：每行去頭尾空白、最多 4 行 200 字
          config.settings.readerFooterVerse = String(readerFooterVerse).replace(/\r\n?/g, '\n')
            .split('\n').map(l => l.trim()).filter(Boolean).slice(0, 4).join('\n').slice(0, 200);
        }
        if (enableAnnouncement !== undefined) {
          const nextEnabled = (enableAnnouncement === true || enableAnnouncement === 'true' || enableAnnouncement === 1 || enableAnnouncement === '1' || enableAnnouncement === 'on');
          if (config.settings.enableAnnouncement !== nextEnabled) {
            config.settings.enableAnnouncement = nextEnabled;
            config.settings.announcementUpdatedAt = Date.now();
          }
        }
        if (announcementMessage !== undefined) {
          const cleanMsg = String(announcementMessage).trim();
          if (config.settings.announcementMessage !== cleanMsg) {
            config.settings.announcementMessage = cleanMsg;
            config.settings.announcementUpdatedAt = Date.now();
          }
        }
        if (announcementCollapsedCount !== undefined) {
          const n = parseInt(announcementCollapsedCount, 10);
          // 只是顯示方式，不算公告內容改變：不更新 announcementUpdatedAt，已收起公告的讀者不會被重新打擾
          if (Number.isFinite(n)) config.settings.announcementCollapsedCount = Math.max(0, Math.min(20, n));
        }
        if (maxProximityDistance !== undefined) {
          const dist = parseInt(maxProximityDistance);
          if (!Number.isNaN(dist)) {
            config.settings.maxProximityDistance = Math.max(10, Math.min(5000, dist));
          }
        }
        if (defaultSearchMode !== undefined) {
          if (defaultSearchMode === 'strict' || defaultSearchMode === 'loose') {
            config.settings.defaultSearchMode = defaultSearchMode;
          }
        }
        if (suggestList !== undefined && typeof suggestList === 'object') {
          const sl = suggestList;
          const existing = config.settings.suggestList || {};
          config.settings.suggestList = {
            adminList: Array.isArray(sl.adminList) ? sl.adminList.map(String).filter(p => p.trim()) : existing.adminList || [],
            adminPickCount: Number.isFinite(parseInt(sl.adminPickCount, 10)) ? Math.max(0, Math.min(20, parseInt(sl.adminPickCount, 10))) : (existing.adminPickCount ?? 3),
            blackList: Array.isArray(sl.blackList) ? sl.blackList.map(String).filter(p => p.trim()) : existing.blackList || [],
            hotPickCount: Number.isFinite(parseInt(sl.hotPickCount, 10)) ? Math.max(0, Math.min(20, parseInt(sl.hotPickCount, 10))) : (existing.hotPickCount ?? 5),
            dailyWordCount: Number.isFinite(parseInt(sl.dailyWordCount, 10)) ? Math.max(0, Math.min(20, parseInt(sl.dailyWordCount, 10))) : (existing.dailyWordCount ?? 3),
            dailyWordDicts: Array.isArray(sl.dailyWordDicts) ? sl.dailyWordDicts.map(String).filter(p => p.trim()) : (existing.dailyWordDicts || []),
            dailyWordRotateHour: Number.isFinite(parseInt(sl.dailyWordRotateHour, 10)) ? Math.max(1, Math.min(168, parseInt(sl.dailyWordRotateHour, 10))) : (existing.dailyWordRotateHour ?? 12),
            enabled: sl.enabled !== undefined ? !!sl.enabled : (existing.enabled === true),
            // 每日經文：文字框（一行一句）或陣列；沒送就沿用（包括「從未設定 → 用預設清單」）
            dailyVerses: sl.dailyVerses !== undefined ? home.parseVerses(sl.dailyVerses) : existing.dailyVerses,
            // 每日經文每幾小時換一句（1–168，預設 6）
            dailyVerseRotateHours: sl.dailyVerseRotateHours !== undefined ? home.normalizeRotateHours(sl.dailyVerseRotateHours) : (existing.dailyVerseRotateHours ?? home.DEFAULT_VERSE_ROTATE_HOURS)
          };
          config.settings.suggestListUpdatedAt = Date.now();
          invalidateDailyWordCache();
          hotListCache = null;
        }

        // ── SEO Settings ──
        if (seoSiteDescription !== undefined) config.settings.seoSiteDescription = String(seoSiteDescription).trim();
        if (seoKeywords !== undefined) config.settings.seoKeywords = String(seoKeywords).trim();
        if (seoOgImage !== undefined) config.settings.seoOgImage = String(seoOgImage).trim();
        if (seoRobotsIndex !== undefined) config.settings.seoRobotsIndex = (seoRobotsIndex === true || seoRobotsIndex === 'true' || seoRobotsIndex === 1 || seoRobotsIndex === '1');
        if (seoBlockAiBots !== undefined) config.settings.seoBlockAiBots = (seoBlockAiBots === true || seoBlockAiBots === 'true' || seoBlockAiBots === 1 || seoBlockAiBots === '1');
        if (seoDisallowPaths !== undefined) config.settings.seoDisallowPaths = String(seoDisallowPaths).trim();
        if (googleSiteVerification !== undefined) config.settings.googleSiteVerification = String(googleSiteVerification).trim();
        if (bingSiteVerification !== undefined) config.settings.bingSiteVerification = String(bingSiteVerification).trim();
        if (baiduSiteVerification !== undefined) config.settings.baiduSiteVerification = String(baiduSiteVerification).trim();
        if (seoEnableSearchBox !== undefined) config.settings.seoEnableSearchBox = (seoEnableSearchBox === true || seoEnableSearchBox === 'true' || seoEnableSearchBox === 1 || seoEnableSearchBox === '1');
        if (seoHomepageSummary !== undefined) config.settings.seoHomepageSummary = String(seoHomepageSummary).trim();
        cachedSitemapXml = null;
        sitemapDirty = true;
        Logger.info('SEO', 'SEO configuration modified: Triggering sitemap background rebuild', req);
        autoRebuildSitemapAsync().catch(() => {});

        if (config.settings.dictionaryEnabled !== nextDictEnabled || config.settings.dictionaryPath !== nextDictPath) {
          config.settings.dictionaryEnabled = nextDictEnabled;
          config.settings.dictionaryPath = nextDictPath;
          resetDictWatcher();
        }
        saveConfig();
        return sendJSON(res, 200, { success: true, settings: config.settings });
      };

      // Determine if directory paths or dictionary settings are explicitly being modified
      const isDictExplicitlyUpdated = dictionaryEnabled !== undefined || dictionaryPath !== undefined;
      const isMdRootExplicitlyUpdated = mdRoot !== undefined && resolvedPath !== config.settings.mdRoot;

      const afterVaultOk = () => {
        // Only validate dictionary directory if dictionary settings are explicitly being updated in this request
        if (isDictExplicitlyUpdated && nextDictEnabled && nextDictPath) {
          return fs.promises.stat(nextDictPath).then(ds => {
            if (!ds.isDirectory()) {
              return sendJSON(res, 400, { error: 'Dictionary path is not a directory' });
            }
            return updateSettings();
          }).catch(err => {
            if (err.code === 'ENOENT') {
              if (createIfNotExists) {
                return fs.promises.mkdir(nextDictPath, { recursive: true })
                  .then(() => updateSettings())
                  .catch(mkdirErr => sendJSON(res, 500, { error: 'Failed to create dictionary directory: ' + mkdirErr.message }));
              }
              return sendJSON(res, 404, {
                error: `辭典目錄路徑 "${nextDictPath}" 不存在。`,
                code: 'DIR_NOT_FOUND',
                path: nextDictPath,
                field: 'dictionaryPath'
              });
            }
            return sendJSON(res, 400, { error: `Dictionary path does not exist or is not readable (${err.code || err.message})` });
          });
        }
        return updateSettings();
      };

      // If neither mdRoot nor dictionary settings were modified or specified, bypass directory checks (partial update)
      if (!isMdRootExplicitlyUpdated && !isDictExplicitlyUpdated) {
        return updateSettings();
      }

      // If only dictionary settings were updated, check dictionary directory directly
      if (!isMdRootExplicitlyUpdated) {
        return afterVaultOk();
      }

      return fs.promises.stat(resolvedPath).then(stats => {
        if (!stats.isDirectory()) {
          return sendJSON(res, 400, { error: 'Provided path is not a directory' });
        }
        return afterVaultOk();
      }).catch(err => {
        if (err.code === 'ENOENT') {
          if (createIfNotExists) {
            return fs.promises.mkdir(resolvedPath, { recursive: true })
              .then(() => afterVaultOk())
              .catch(mkdirErr => sendJSON(res, 500, { error: 'Failed to create directory: ' + mkdirErr.message }));
          }
          return sendJSON(res, 404, {
            error: `目錄路徑 "${resolvedPath}" 不存在。`,
            code: 'DIR_NOT_FOUND',
            path: resolvedPath,
            field: 'mdRoot'
          });
        }
        return sendJSON(res, 400, { error: `Directory path does not exist or is not readable (${err.code || err.message})` });
      });
    }).catch(err => {
      if (err && err.status === 413) return sendPayloadTooLarge(res);
      return sendJSON(res, 500, { error: err.message });
    });
  }

  // Admin hardware status API
  if (pathname === '/api/admin/hardware' && req.method === 'GET') {
    return handleHardwareStats(req, res);
  }
  // 網站需求熱度（請求量、尖峰、延遲、錯誤率、負載）
  if (pathname === '/api/admin/load' && req.method === 'GET') {
    if (!requireAdmin(req, res, sendJSON)) return;
    const range = ['1h', '1d', '7d', '30d'].includes(query.range) ? query.range : '1d';
    const win = range === '1h' ? null : analyticsWindow(range, query.tz);
    return sendJSON(res, 200, loadMetrics.snapshot(range, win));
  }

  // Admin rebuild index API
  if (pathname === '/api/admin/rebuild-index' && req.method === 'POST') {
    return handleRebuildIndex(req, res);
  }
  if (pathname === '/api/admin/rebuild-dict-index' && req.method === 'POST') {
    return handleRebuildDictIndex(req, res);
  }

  // Admin password change API
  if (pathname === '/api/admin/password' && req.method === 'POST') {
    return handleAdminPassword(req, res);
  }

  // Admin diagnose path API
  if (pathname === '/api/admin/diagnose-path' && req.method === 'POST') {
    return handleAdminDiagnosePath(req, res);
  }

  // Admin rebuild sitemap API
  if (pathname === '/api/admin/rebuild-sitemap' && req.method === 'POST') {
    return handleAdminRebuildSitemap(req, res);
  }

  // Admin clear cache API
  if (pathname === '/api/admin/clear-cache' && req.method === 'POST') {
    return handleAdminClearCache(req, res);
  }

  // 每日經句：換一句、分享卡（早安圖）
  if ((pathname === '/api/daily-verse' || pathname === '/api/daily-verse/random') && (req.method === 'GET' || req.method === 'HEAD')) {
    return handleDailyVerseApi(req, res, pathname, query);
  }
  if (pathname === '/api/share-card/meta' && req.method === 'GET') {
    return handleShareCardMeta(req, res, query);
  }
  if (pathname === '/api/share-card.jpg' && (req.method === 'GET' || req.method === 'HEAD')) {
    return handleShareCardImage(req, res, query);
  }
  if (pathname === '/api/pic-card' && (req.method === 'GET' || req.method === 'HEAD')) {
    return handlePicCard(req, res, query);
  }
  if (pathname === '/api/share-card/event' && req.method === 'POST') {
    return handleShareCardEvent(req, res);
  }
  if (pathname === '/api/admin/share-card' && req.method === 'GET') {
    return handleAdminShareCard(req, res, query);
  }
  if (pathname === '/api/share-card/quote' && req.method === 'POST') {
    return handleCreateShareQuote(req, res);
  }
  if (pathname === '/api/share-card/quote' && req.method === 'GET') {
    return handleGetShareQuote(req, res, query);
  }
  if (pathname === '/api/admin/share-quotes' && req.method === 'GET') {
    return handleAdminShareQuotes(req, res, query);
  }
  if (pathname === '/api/admin/share-quotes/hide' && req.method === 'POST') {
    return handleAdminHideShareQuote(req, res);
  }

  // Public suggest-list API (no auth required)
  if ((pathname === '/api/announcement-articles' || pathname.startsWith('/api/announcement-articles/')) && req.method === 'GET') {
    return handleAnnouncementArticles(req, res, pathname);
  }
  if (pathname === '/api/admin/announcement-articles' || pathname.startsWith('/api/admin/announcement-articles/')) {
    return handleAdminAnnouncementArticles(req, res, pathname);
  }
  if (pathname === '/api/suggest-list' && req.method === 'GET') {
    return handleSuggestList(req, res);
  }

    // Static files
    serveStatic(req, res, pathname, query);
  } catch (fatalErr) {
    Logger.error('HTTP', 'Unhandled server error during request routing', fatalErr, req);
    if (!res.headersSent) {
      try {
        res.writeHead(500, Object.assign({ 'Content-Type': 'text/plain; charset=utf-8' }, SECURITY_HEADERS));
        res.end('Internal Server Error');
      } catch (_) {}
    }
  }
});

server.requestTimeout = 30000;
server.headersTimeout = 10000;
server.on('clientError', (err, socket) => {
  if (socket && !socket.destroyed) {
    socket.end('HTTP/1.1 400 Bad Request\r\n\r\n');
  }
});

initWorkerPool();
initIndexWorkerPool();

// 帳號資料庫（單機模式不開）。失敗時網站照常運作，只是帳號功能停用並在後台顯示原因。
{
  const accountsInitError = accounts.init();
  if (accountsInitError) {
    Logger.error('Boot', `User accounts disabled: account database failed to open (${accountsInitError.message})`);
  }
}

/**
 * 註冊優雅關機處理常式（僅於真正啟動伺服器時呼叫，模組被 require 時不會註冊）。
 * 收到 SIGTERM/SIGINT 時：記錄訊號原因、停止接受新連線、終止 worker pool 後結束。
 * 具冪等守衛避免雙重訊號重複執行，並設有上限計時器避免卡住的 worker 阻擋結束。
 * @returns {void}
 */
function setupGracefulShutdown() {
  let shuttingDown = false;
  const signals = ['SIGTERM', 'SIGINT'];
  const forceExitMs = 5000;

  const shutdown = (signal) => {
    if (shuttingDown) return;
    shuttingDown = true;

    Logger.info('Boot', `Received ${signal}, starting graceful shutdown (in-flight requests will be abandoned).`);

    // 上限計時器：worker 卡住時仍能結束。unref 避免它本身阻止行程自然退出。
    const forceTimer = setTimeout(() => {
      Logger.warn('Boot', `Graceful shutdown timed out after ${forceExitMs}ms; forcing exit.`);
      process.exit(1);
    }, forceExitMs);
    if (forceTimer && forceTimer.unref) forceTimer.unref();

    server.close(() => {
      // Flush any debounced section-index save FIRST: otherwise up to
      // SECTION_INDEX_SAVE_DEBOUNCE_MS of freshly built indexes would be lost, and
      // worker teardown below can be slow enough that the force-exit timer fires
      // before a later flush would have run.
      flushAllSectionIndexSaves()
        .catch(err => Logger.error('Boot', 'Error flushing section-index caches during shutdown', err))
        .then(() => { errorStore.saveNow(); return Promise.all([terminateWorkerPools(), shareCardServer.shutdown(), loadMetrics.save().catch(() => {})]); })
        .catch(err => Logger.error('Boot', 'Error terminating worker pools during shutdown', err))
        .finally(() => {
          try { accountsDb.close(); } catch (err) { Logger.error('Boot', 'Error closing account database during shutdown', err); }
          try { tts.stop(); } catch (err) { Logger.error('Boot', 'Error closing read-aloud cache during shutdown', err); }
          Logger.info('Boot', `Shutdown complete (${signal}).`);
          process.exit(0);
        });
    });
  };

  for (const signal of signals) {
    process.on(signal, () => shutdown(signal));
  }
}

/**
 * Bind the HTTP server, walking upward through a small port range when the
 * preferred port is taken.
 *
 * Desktop shells pin a stable port on purpose: the page origin is
 * `http://127.0.0.1:<port>`, and localStorage (theme, font size, bookmarks,
 * recent files, reading progress) is scoped to that origin. A random port per
 * launch would silently orphan every user preference, so the port must stay
 * put. The scan exists only so a busy port degrades gracefully — to a nearby
 * port, and only as a last resort to an OS-assigned one — instead of crashing
 * with an unhandled 'error' event.
 *
 * @param {import('http').Server} srv
 * @param {number|string} basePort requested port; 0 means "OS-assigned"
 * @param {string} host
 * @param {(err: Error|null, port: number)=>void} done
 */
function listenWithFallback(srv, basePort, host, done) {
  const base = parseInt(basePort, 10);
  // PORT=0 (or a non-numeric value) is an explicit request for any free port.
  if (!Number.isInteger(base) || base <= 0) {
    srv.listen(0, host, () => done(null, srv.address().port));
    return;
  }

  const lastPort = PORT_SCAN ? base + PORT_SCAN_RANGE : base;
  let candidate = base;

  const onError = (err) => {
    const isBusy = err && err.code === 'EADDRINUSE';

    // Walk to the next port while the scan range still has room.
    if (isBusy && candidate < lastPort) {
      candidate += 1;
      Logger.warn('Boot', `Port ${candidate - 1} is in use; trying ${candidate}…`);
      // A failed listen leaves the server usable for another attempt.
      setImmediate(() => srv.listen(candidate, host, onListening));
      return;
    }

    // Scanning is enabled and the whole range is taken: an OS-assigned port is
    // better than not starting at all, even though the origin — and therefore
    // the user's stored preferences — will differ for this session.
    if (isBusy && PORT_SCAN) {
      Logger.warn('Boot',
        `Ports ${base}-${lastPort} are all in use; falling back to an OS-assigned port. ` +
        'User preferences stored under the usual local address will not be visible in this session.');
      srv.removeListener('error', onError);
      srv.listen(0, host, () => done(null, srv.address().port));
      return;
    }

    // Either the port is busy and scanning is disabled (a deliberate, hard
    // requirement — e.g. the web deployment that must own its port), or the
    // failure is something else entirely. Report it instead of starting on a
    // port nobody is expecting.
    srv.removeListener('error', onError);
    done(err, 0);
  };

  const onListening = () => {
    srv.removeListener('error', onError);
    done(null, srv.address().port);
  };

  srv.on('error', onError);
  srv.listen(candidate, host, onListening);
}

if (require.main === module) {
  // 只有真正的伺服器行程才註冊訊號處理常式；測試 require server.js 時不會註冊。
  setupGracefulShutdown();

  if (isUnknownDeployTarget(process.env.MDW_DEPLOY_TARGET)) {
    Logger.warn('Boot',
      `Unknown MDW_DEPLOY_TARGET "${String(process.env.MDW_DEPLOY_TARGET).slice(0, 40)}"; ` +
      `falling back to "${DEPLOY_TARGET}". Valid values: web, mac-app, win-app, linux-app, ios-app, android-app.`);
  }
  Logger.info('Boot', `Deployment target: ${DEPLOY_TARGET_LABEL}`);

  // 升級：v4.19.0 以前索引快取寫在 logs/，搬到 index/ 免得重建（同步執行，
  // 必須在任何索引載入之前完成）。
  migrateLegacyIndexFiles({ logDir: LOG_DIR, indexDir: INDEX_DIR, logger: Logger });

  listenWithFallback(server, PORT, HOST, (err, actualPort) => {
    if (err) {
      console.error('');
      console.error(`  ✗  mdWebview failed to start: ${err.message}`);
      console.error('');
      Logger.error('Boot', `Failed to bind ${HOST}:${PORT}`, err);
      process.exit(1);
      return;
    }

    console.log('');
    console.log('  🪷  mdWebview is running');
    console.log('  ───────────────────────');
    console.log(`  Local:   http://localhost:${actualPort}`);
    console.log(`  Vault:   ${getMdRoot()}`);
    console.log(`  Mode:    ${DEPLOY_TARGET_LABEL}`);
    console.log('');
    // Emitted on stdout for launchers to parse. Keep this format stable.
    console.log(`MDWEBVIEW_READY port=${actualPort}`);
    announceSetupTokenIfNeeded();
    tts.start(); // 朗讀：audio.cpp 健康檢查與每日維護
    loadMetrics.start(); // 網站需求熱度：每分鐘收格、每 10 分鐘寫檔

    // Eagerly build Bigram Inverted Index & Sitemap in background on boot.
    // The search index is required in every mode; the sitemap only exists to be
    // crawled, so a single-user bundle skips it entirely.
    Logger.info('Boot', 'Pre-warming Bigram Index in background...');
    buildSearchIndexAsync().catch(() => {});
    if (!IS_SINGLE_USER) {
      Logger.info('Boot', 'Pre-warming Sitemap cache in background...');
      autoRebuildSitemapAsync().catch(() => {});
    }

    // Set up the dictionary directory watcher (and index) at boot so the index
    // rebuilds automatically when dictionary files change — not only on fulltext.
    if (config.settings.dictionaryEnabled) {
      setupDictWatcher();
      buildDictIndexAsync().catch(() => {});
      // Warm the (large) dictionary section indexes so the first entry open is
      // fast even after a restart, independent of the bigram index build above.
      warmDictSectionIndexes().catch(() => {});
    }
  });
}

if (typeof module !== "undefined" && module.exports) {
  module.exports = {
    server,
    loadMetrics,
    config,
    workerPool,
    indexWorkerPool,
    executeIndexJob,
    runIndexWorkerPool,
    renderWithWorker,
    buildSectionIndex,
    getSectionIndex,
    computeChunkRanges,
    isCrawlerRequest,
    getCrawlerName,
    getAnalyticsData,
    pushToLogBuffer,
    updateAnalyticsStoreEntry,
    initializeAnalyticsStore,
    formatTimestampInTz,
    isBotEntry,
    extractAnalyticsPath,
    extractAnalyticsQuery,
    buildAggregateAnalyticsData,
    handleAnalyticsExport,
    getDailyWords,
    mulberry32,
    invalidateDailyWordCache,
    scanDictFiles,
    handleSuggestList,
    handleDictFiles,
    resetTreeWatcher,
    resetDictWatcher,
    resetConfigWatcher,
    generateSitemapXml,
    autoRebuildSitemapAsync,
    clearSitemapCache,
    SITEMAP_CACHE_TTL_MS,
    terminateWorkerPools,
    saveSearchIndexBinCacheAsync,
    flushAllSectionIndexSaves,
    sectionIndexMetrics,
    loadSearchIndexFromBinCacheAsync,
    saveDictIndexBinCacheAsync,
    loadDictIndexFromBinCacheAsync,
    buildSearchIndexAsync,
    buildDictIndexAsync,
    isVariantSearch,
    indexCandidates,
    stripFrontmatter,
    ChunkedBinaryWriter,
    getSetupToken
  };
}
