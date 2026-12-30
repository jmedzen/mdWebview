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
 *   §11 Section Index Engine     → lib/section-index.js（這裡只留接線）
 *                                getSectionIndex, binary disk cache (.bin),
 *                                sectionIndexMetrics — see ARCHITECTURE.md §4.1
 *   §12 Bigram Search Engine     buildSearchIndexAsync, binary cache, worker jobs
 *   §13 Dictionary Index & API   → lib/dict-index.js（這裡只留接線）
 *                                buildDictIndexAsync, handleDictHeadwords, handleDictSearch
 *   §14 Search Handlers          handleSearch (/api/search), handleFileSearch, handlePageSearch
 *   §15 Static Asset Cache       serveStatic, LRU memory cache, ETag
 *   §16 Auth & Rate Limiting     PBKDF2 hash, session store, sliding window rate limiter
 *   §17 Analytics API            handleAnalytics, handleAnalyticsExport (CSV/JSON)
 *   §18 Daily Words & Suggest    Mulberry32 deterministic RNG, handleSuggestList
 *                                每日經文、早安圖、經句分享 API → lib/share-card-api.js
 *                                資料夾總覽 API → lib/folder-api.js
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
const { RENDERER_TAG } = require('./lib/renderer-tag');
const zlib = require('zlib');
const os = require('os');
const net = require('net');
const v8 = require('v8');
const { PackedBigrams, serializeIndex, parseIndex, MAGIC_PACKED } = require('./lib/bigram-store');
const { Worker } = require('worker_threads');
const { marked } = require('marked');  // Still needed for inline fallback
const searchVariants = require('./i18n/search-variants');
const nameMatch = require('./lib/name-match');
const sutraNamesServer = require('./lib/sutra-names-server');
const searchRank = require('./lib/search-rank');
const readingPaths = require('./lib/reading-paths');
const { normalizeRelatedSites } = require('./lib/related-sites');
/** 全文搜尋一次最多列幾部「經名相符」的經（其餘請改選「只比對經名」）。 */
const NAME_HITS_LIMIT = 50;
const { migrateLegacyIndexFiles } = require('./lib/index-dir');
const { isIndexRelevantChange } = require('./lib/watch-filter');
const treeWatch = require('./lib/tree-watch');
const kepan = require('./lib/kepan');
const numberedPassages = require('./lib/numbered-passages');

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
const { rateLimitKey } = require('./lib/rate-key');
const searchGuard = require('./lib/search-guard');
const searchCtx = require('./lib/search-ctx');
const { filesWithAllTerms } = require('./lib/search-empty');
const { unitsFromSections, filesWithUnindexedHead } = require('./lib/index-units');
const { pipeFile } = require('./lib/send-file');
const mediaLookup = require('./lib/media-lookup');
const { pickPublic } = require('./lib/public-settings');

const accounts = require('./lib/accounts');
const accountsDb = require('./lib/db');
const home = require('./lib/home');
const sutraQuotes = require('./lib/sutra-quotes');
const quietLog = require('./lib/quiet-log');
const announceArticles = require('./lib/announcement-articles');
announceArticles.init(() => config.settings);
const shareCardServer = require('./lib/share-card-server');
const ShareCard = require('./share-card.js');
const shareQuotes = require('./lib/share-quotes');
const blockIds = require('./block-ids.js');
const shareQr = require('./lib/share-qr');
const shareLink = require('./lib/share-link');
const folderOverview = require('./lib/folder-overview');
const folderCard = require('./lib/folder-card');
const htmlPage = require('./lib/html-page');
const bonePage = require('./lib/bone-page');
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
  safeJsonForScript, getIndexHtml, getAdminShellHtml, setIndexPreloadHook, serveStatic, staticCache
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
 * 跨平台目錄遞迴監聽器（實作在 lib/tree-watch.js；Linux 每個目錄只掛一個監聽，不會重複疊加）。
 * 字典監聽（lib/dict-index.js）也經由 deps 用同一支。
 */
function watchTreeRecursive(rootDir, onEvent) {
  return treeWatch.watchTreeRecursive(rootDir, onEvent, { logger: Logger });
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

        // 互動網頁（.page.html）：目錄與 sitemap 要更新，全文索引不收、不用重建
        if (filename && htmlPage.isPagePath(filename)) { cachedTree = null; searchCache.clear(); sitemapDirty = true; return; }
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
          // 索引更新時已經重掃過目錄樹，sitemap 接在後面沿用同一棵樹，不再掃第二次
          buildSearchIndexAsync(true).catch(() => {}).then(() => {
            if (!sitemapDirty || treeWatcherDebounceTimer) return; // 又有檔案變更：等下一次
            Logger.info('SEO', `Triggering debounced sitemap auto-update after ${totalChanges} vault change events...`);
            return autoRebuildSitemapAsync(cachedTree);
          }).catch(() => {});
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

// 排序用同一個 Collator：localeCompare 每次比較都重新解析語系選項，全庫掃描時主執行緒會停頓
const treeNameCollator = new Intl.Collator('zh-TW', { numeric: true, sensitivity: 'base' });
/** 經庫裡有資料夾讀不到：裡面的經文會從目錄與搜尋消失，要留紀錄。子資料夾剛被刪掉不算。 */
function warnUnreadableDir(dir, relativePath, err) {
  if (relativePath && quietLog.isMissing(err)) return;
  quietLog.warn('Index', `Folder "${relativePath || dir}" could not be read; its files are missing from the library`, err);
}

async function scanDirAsync(dir, relativePath) {
  let entries;
  try {
    entries = await fs.promises.readdir(dir, { withFileTypes: true });
  } catch (err) {
    warnUnreadableDir(dir, relativePath, err);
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
    } else if (entry.name.endsWith('.md') || htmlPage.isPagePath(entry.name)) {
      promises.push(
        fs.promises.stat(fullPath)
          .then(st => ({ size: st.size, mtime: st.mtime }))
          .catch(() => ({ size: 0, mtime: null }))
          .then(({ size, mtime }) => {
            const node = { name: htmlPage.stripDocExt(entry.name), path: relPath, type: 'file', size, mtime };
            if (htmlPage.isPagePath(entry.name)) node.page = 1; // 互動網頁（lib/html-page.js）
            result.push(node);
          })
      );
    }
  }
  await Promise.all(promises);
  result.sort((a, b) => {
    if (a.type !== b.type) return a.type === 'directory' ? -1 : 1;
    return treeNameCollator.compare(a.name, b.name);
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

async function handleTree(req, res, lite = false) {
  setupTreeWatcher();
  const shape = (tree) => (lite ? liteTreeFor(tree) : tree);
  // 同一個 cachedTree 物件只序列化、壓縮一次；帶 If-None-Match 的回訪直接 304
  if (cachedTree) {
    return sendJSONCached(req, res, shape(cachedTree));
  }
  try {
    const tree = await scanTreeOnce();
    sendJSONCached(req, res, shape(tree));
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
        Logger.error('HTTP', 'manifest.json could not be read', err, req);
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

  // 白骨觀 3D 骨骼頁
  xml += `  <url>\n    <loc>${escapeXml(effectiveBaseUrl)}${bonePage.ROUTE}</loc>\n    <changefreq>monthly</changefreq>\n    <priority>0.7</priority>\n  </url>\n`;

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

  // 3. 所有 Markdown 檔案（每 500 筆讓出一次主執行緒，不擋讀者的請求）
  let sinceYield = 0;
  for (const file of files) {
    if (++sinceYield % 500 === 0) await new Promise(resolve => setImmediate(resolve));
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
  return { xml, totalUrls: files.length + dirLastmod.size + 2 };
}

/**
 * 背景自動重新建置 sitemap.xml（防抖 20 秒沉降期滿時觸發）。
 * 在大量檔案上傳完畢且靜止後自動執行，防止爬蟲即時請求時承受 CPU 負載。
 * @param {Array|null} [freshTree] 剛掃描好的目錄樹；沒給就重新掃描磁碟
 */
async function autoRebuildSitemapAsync(freshTree = null) {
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
    if (!freshTree) cachedTree = null; // 強制重置目錄樹快取，確保反映磁碟最新狀態
    const baseUrl = getBaseUrl(null, config.settings.siteUrl);
    const { xml, totalUrls } = await generateSitemapXml(baseUrl, freshTree);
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

    const cleanLine = blockIds.stripLine(trimmed)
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
        Logger.error('SSR', 'index.html could not be read for a crawler page', err, req);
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
        // 推薦清單可能是麵包屑文字或資料夾：整理後確認存在才列（lib/crawler-home-links.js）
        const homeLinks = crawlerHomeLinks.buildLinks(sl.adminList, 15);
        if (homeLinks.length > 0) {
          crawlBody += `<h2 style="font-size:1.4rem;margin:24px 0 12px;">精選推薦經文</h2><ul>`;
          for (const link of homeLinks) {
            crawlBody += `<li><a href="${escapeHtmlString(baseUrl)}/?${link.param}=${encodeURIComponent(link.path)}">${escapeHtmlString(link.name)}</a></li>`;
          }
          crawlBody += `</ul>`;
        }
      } catch (err) { quietLog.warn('SSR', 'Recommended links could not be added to the crawler home page', err); }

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
  const isPage = htmlPage.isPagePath(resolved); // 互動網頁：標題、簡介與純文字（lib/html-page.js describe）
  if (relative.startsWith('..') || path.isAbsolute(relative) ||
      hasHiddenSegment(relative) || !(isMarkdownPath(resolved) || isPage)) {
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
      if (isPage && st.size > htmlPage.MAX_PAGE_BYTES) throw new Error('page too large');
      const rawMarkdown = await fs.promises.readFile(resolved, 'utf-8');
      if (isPage) return htmlPage.describe(rawMarkdown, htmlPage.stripDocExt(path.basename(filePath)));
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
        Logger.error('SSR', 'index.html could not be read for a crawler page', err, req);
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
async function handleMedia(req, res, query, area = null) {
  let rawPath = query.path ? safeDecodeURIComponent(query.path).trim() : '';
  if (!rawPath) {
    res.writeHead(400, Object.assign({ 'Content-Type': 'text/plain' }, SECURITY_HEADERS));
    return res.end('Missing path parameter');
  }

  // Normalize Windows path separators
  if (rawPath.includes('\\')) {
    rawPath = rawPath.replace(/\\/g, '/');
  }
  let docPath = query.doc ? safeDecodeURIComponent(query.doc).trim() : '';
  if (mediaLookup.tooLong(rawPath, docPath)) {
    res.writeHead(400, Object.assign({ 'Content-Type': 'text/plain' }, SECURITY_HEADERS));
    return res.end('Path too long');
  }

  // Only image/PDF attachments are served. Anything else (.md, .json, .zip,
  // desktop.ini, ...) is not media and must go through the Markdown endpoints.
  if (!mediaLookup.mimeOf(rawPath)) {
    res.writeHead(404, Object.assign({ 'Content-Type': 'text/plain' }, SECURITY_HEADERS));
    return res.end('Media not found');
  }

  const own = area ? area.media(docPath) : null; // 內部測試文章的圖片只從它自己的資料夾找
  if (area && !own) {
    res.writeHead(404, Object.assign({ 'Content-Type': 'text/plain' }, SECURITY_HEADERS));
    return res.end('Media not found');
  }
  const mdRoot = own ? own.root : getMdRoot();
  if (own) docPath = own.docPath;
  let resolvedPath = null;

  // 從文件的資料夾往上找到根目錄，一次試一個位置（lib/media-lookup.js）
  for (const cand of mediaLookup.candidatePaths(mdRoot, rawPath, docPath)) {
    // Discard out-of-vault and hidden candidates BEFORE touching the disk, so
    // the response can never reveal whether a file outside the vault exists,
    // and a bad early candidate cannot shadow a valid later one.
    const candRel = path.relative(mdRoot, path.resolve(cand));
    if (candRel.startsWith('..') || path.isAbsolute(candRel) || hasHiddenSegment(candRel)) continue;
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
  if (!(await (own ? own.isWithin(resolvedPath) : isRealPathWithinMdRoot(resolvedPath)))) {
    res.writeHead(403, Object.assign({ 'Content-Type': 'text/plain' }, SECURITY_HEADERS));
    return res.end('Access denied');
  }

  const ext = path.extname(resolvedPath).toLowerCase();
  const contentType = mediaLookup.mimeOf(resolvedPath);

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
    Logger.error('Media', `Error serving media file "${resolvedPath}"`, err, req);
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
async function handleRender(req, res, query, area = null) {
  let filePath = query.path; // area：內部測試文章（lib/internal-library.js），沒給就是經論資料庫與辭典
  if (!filePath || filePath.includes('\0')) {
    return sendJSON(res, 400, { error: 'Invalid path' });
  }

  // Normalize path segments (remove spaces around slashes)
  filePath = filePath.replace(/\\/g, '/').split('/').map(s => s.trim()).filter(Boolean).join('/');

  const { root, fsRel } = area ? (area.resolve(filePath) || {}) : resolveRoot(filePath);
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
    const etag = `W/"${stat.size}-${stat.mtimeMs}-${RENDERER_TAG}"`; // 渲染程式改了，舊 ETag 也要失效
    if (req.headers['if-none-match'] === etag) {
      if (!area) Logger.info('Render', `Loaded document (cached 304): "${filePath}" (${Date.now() - renderStart}ms)`, req, { path: filePath });
      res.writeHead(304, Object.assign({ 'ETag': etag, 'Cache-Control': 'no-cache' }, SECURITY_HEADERS));
      res.end();
      return;
    }

    // 已渲染過（同一檔、大小與修改時間沒變）：直接用快取的 HTML 與壓好的版本（lib/render-cache.js）
    const cacheKey = `${resolved}|${etag}`;
    let entry = renderCache.get(cacheKey);
    if (!entry) {
      let raw = await fs.promises.readFile(resolved, 'utf-8');

      // Strip frontmatter before rendering (O(1) fast scanning without regex string-duplication)
      const { body: renderedBody, frontmatter, lineOffset } = stripFrontmatter(raw);

      const abortCtrl = new AbortController();
      req.on('close', () => {
        try { abortCtrl.abort(); } catch (_) {}
      });

      // Offload CPU-bound rendering to worker thread pool
      let html = await renderWithWorker(renderedBody, filePath, lineOffset, abortCtrl.signal);
      if (area) html = area.rewriteHtml(html);
      entry = renderCache.set(cacheKey, html, frontmatter);
      if (!area) Logger.info('Render', `Loaded document: "${filePath}" (${Date.now() - renderStart}ms)`, req, { path: filePath });
    } else if (!area) {
      Logger.info('Render', `Loaded document (render cache): "${filePath}" (${Date.now() - renderStart}ms)`, req, { path: filePath });
    }

    // Encode frontmatter as base64 in response header (avoids JSON wrapping the HTML)
    const metaHeader = Buffer.from(JSON.stringify(entry.meta), 'utf-8').toString('base64');

    const responseHeaders = Object.assign({
      'Content-Type': 'text/html; charset=utf-8',
      'ETag': etag,
      'Cache-Control': 'no-cache',
      'X-Document-Meta': metaHeader,
      // Body varies with Accept-Encoding (br/gzip below); keep shared caches honest.
      'Vary': 'Accept-Encoding',
    }, SECURITY_HEADERS);

    // 支援就送 Brotli，否則 gzip（壓好的版本跟著快取）
    renderCache.compressed(cacheKey, entry, req.headers['accept-encoding'] || '', (err, out) => {
      if (err || !out.encoding) {
        res.writeHead(200, responseHeaders);
        res.end(entry.html);
        return;
      }
      res.writeHead(200, Object.assign(responseHeaders, {
        'Content-Encoding': out.encoding,
        'Content-Length': out.body.length,
      }));
      res.end(out.body);
    });
  } catch (err) {
    if (err.message === 'Render cancelled by client' || req.destroyed) return;
    if (err.code === 'ENOENT') {
      return sendJSON(res, 404, { error: 'File not found: ' + filePath });
    }
    if (err.statusCode === 503 || err.code === 'QUEUE_FULL') {
      quietLog.warn('Render', 'Render queue is full; readers were asked to retry', null, { everyMs: 60000 });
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
 * 加 `explain=1&ends=…`（與 lines 一一對應的下一科行號，0＝檔尾）改回該科的解釋（explainAt()，最多 600 字，科判列表用）。
 * `explain=count&ends=…` 回 `{ counts: { 行號: 字數 }, heads: { 行號: 開頭 } }`（心智圖框下「解釋 N 字」標籤）；
 * `explain=full&ends=…` 只看第一個行號，回 `{ paras: [{ l, t }], n, cut, first, note?, at? }`（解釋欄全文，最多 2 萬字，explainFull()）。
 * 檔案權限與 /api/kepan 相同：只限主經庫、不可經符號連結逃出根目錄。
 */
const KEPAN_SUTRA_MAX_LINES = 300;
// 同一篇講記在心智圖裡會連續查很多次：切好的行依大小＋修改時間快取（lib/file-lines-cache.js）
const kepanLinesCache = require('./lib/file-lines-cache').createFileLinesCache();
async function handleKepanSutra(req, res, query) {
  const r = resolveMdPath(query.path);
  if (!r) return sendJSON(res, 404, { error: 'File not found' });
  if (path.resolve(r.root) !== path.resolve(getMdRoot())) return sendJSON(res, 200, { texts: {} });
  const nums = String(query.lines || '').split(',').map(x => Number(x)).filter(n => Number.isInteger(n) && n > 0);
  if (!nums.length || nums.length > KEPAN_SUTRA_MAX_LINES) return sendJSON(res, 400, { error: 'Bad lines' });
  try {
    if (!(await isRealPathWithinRoot(r.root, r.resolved))) return sendJSON(res, 403, { error: 'Access denied' });
    const lines = await kepanLinesCache.getLines(r.resolved);
    // 心智圖選字「複製（附出處）」：選的字從第幾行開始（find＝選取的字，lines 只給該科的行號）
    if (typeof query.find === 'string' && query.find) {
      return sendJSON(res, 200, { line: kepan.locateText(lines, nums[0], query.find.slice(0, 200)) });
    }
    const texts = {};
    // 解釋欄（2026-12-13）：explain=count 回每科解釋字數與開頭；explain=full 只回 lines 第一科的全文（分段、帶行號）
    if (query.explain === 'count' || query.explain === 'full') {
      const ends = String(query.ends || '').split(',').map(x => Number(x));
      const endOf = i => (Number.isInteger(ends[i]) && ends[i] > 0 ? ends[i] : 0);
      let out;
      if (query.explain === 'full') {
        out = nums[0] <= lines.length ? kepan.explainFull(lines, nums[0], endOf(0)) : { paras: [], n: 0, cut: false };
      } else {
        const counts = {}, heads = {};
        nums.forEach((n, i) => { if (n <= lines.length) { const c = kepan.explainCount(lines, n, endOf(i)); counts[n] = c.n; if (c.n) heads[n] = c.head; } });
        out = { counts, heads };
      }
      return sendCompressed(req, res, 200, Object.assign({
        'Content-Type': 'application/json; charset=utf-8',
        'Cache-Control': 'no-cache',
      }, SECURITY_HEADERS), Buffer.from(JSON.stringify(out), 'utf-8'));
    }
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
 * 若檔案小於 VIRTUAL_MIN_BYTES（256 KB），回傳 `{ large: false }`，前端以普通模式渲染。
 * 若超過閾值，回傳 Section Index 供前端進行虛擬化分塊渲染。
 * Section Index 由 Worker Thread Pool 建立並快取於記憶體與磁碟（.bin）。
 *
 * @param {http.IncomingMessage} req   - HTTP 請求物件
 * @param {http.ServerResponse}  res   - HTTP 回應物件
 * @param {Object}               query - 查詢參數，必須包含 `path`
 */
async function handleSectionIndex(req, res, query, area = null) {
  const r = area ? area.resolve(query.path) : resolveMdPath(query.path);
  if (!r) return sendJSON(res, 404, { error: 'File not found' });

  try {
    const stat = await fs.promises.stat(r.resolved);
    // Symlink escape check: canonical target must stay within the vault
    if (!(await isRealPathWithinRoot(r.root, r.resolved))) {
      return sendJSON(res, 403, { error: 'Access denied' });
    }
    if (stat.size < VIRTUAL_MIN_BYTES) {
      return sendJSON(res, 200, { large: false });
    }
    // 單一段落（或沒有標題的整篇）太大時再切成小塊（lib/chunk-split.js，2026-12-20 性能報告第 5 項）
    const idx = await expandIndexForChunks(await (area || sectionIndexMod).getSectionIndex(r.resolved, stat, r.relPath), r.resolved, stat, r.relPath);
    if (!idx || idx.entries.length === 0) {
      return sendJSON(res, 200, { large: false });
    }

    const etag = `W/"${stat.size}-${stat.mtimeMs}-fm-s3"`; // -s3：多了 numbered（數字科號的粗體科名）；-s2：條目含 lib/chunk-split.js 的合成條目，舊快取的編號對不上
    if (req.headers['if-none-match'] === etag) {
      if (!area) Logger.info('Render', `Loaded document (virtualized 304): "${r.relPath}"`, req, { path: r.relPath });
      res.writeHead(304, Object.assign({ 'ETag': etag, 'Cache-Control': 'no-cache' }, SECURITY_HEADERS));
      res.end();
      return;
    }

    // Trimmed client payload: only what the frontend needs for TOC + navigation.
    const entries = idx.entries.map(e => {
      const o = {
        h: e.headword,
        ls: e.lineStart,
        le: e.lineEnd,
        level: e.level || (e.groupIdx > 0 ? e.groupIdx : 1)
      };
      if (e.synthetic) o.syn = 1; // 只為分塊而切的段落：前端大綱不列
      return o;
    });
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
    if (!area) Logger.info('Render', `Loaded document (virtualized): "${r.relPath}"`, req, { path: r.relPath });

    // Frontmatter (title/author/…) for the content header; the virtual path
    // never reads the whole file, so read just its head.
    const frontmatter = await readFrontmatterHead(r.resolved);

    // 數字科號、深過六層的科寫成粗體（numbered-outline.js）：有這種標題的檔才讀全文找
    const numbered = [...entries, ...groups].some(x => numberedPassages.hasHyphenNumber(x.h))
      ? numberedPassages.boldHeads(await kepanLinesCache.getLines(r.resolved)) : null;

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
      ...(numbered ? { numbered } : {}),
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

async function handleRenderChunk(req, res, query, area = null) {
  const r = area ? area.resolve(query.path) : resolveMdPath(query.path);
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
    if (stat.size < VIRTUAL_MIN_BYTES) {
      return handleRender(req, res, query, area); // small file: full render
    }
    // 與 /api/section-index 用同一份展開後的條目，前端送來的 from/to 才對得上
    const idx = await expandIndexForChunks(await (area || sectionIndexMod).getSectionIndex(r.resolved, stat, r.relPath), r.resolved, stat, r.relPath);
    if (!idx || idx.entries.length === 0) {
      return handleRender(req, res, query, area);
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
    const etag = `W/"${stat.size}-${stat.mtimeMs}-${from}-${to}-fm-s2-${RENDERER_TAG}"`;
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

    let html = await renderWithWorker(body, r.relPath, lineOffset, abortCtrl.signal);
    if (area) html = area.rewriteHtml(html);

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
      quietLog.warn('Render', 'Render queue is full; readers were asked to retry', null, { everyMs: 60000 });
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
    warnUnreadableDir(dir, relativePath, err);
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
    } else if (htmlPage.isPagePath(entry.name)) {
      files.push({ fullPath, relPath, name: entry.name, page: true }); // 短連結、分享資料夾要認得互動網頁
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
      } else if (node.type === 'file' && !node.page) { // 互動網頁不進全文索引、經名對照
        files.push({
          fullPath: path.join(mdRoot, node.path),
          relPath: node.path,
          name: node.name + '.md',
          size: node.size || 0,
          // 增量更新索引用（lib/index-incremental.js fileStamp）
          mtimeMs: node.mtime ? new Date(node.mtime).getTime() || 0 : 0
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
// 每個檔案建索引當時的「大小:修改時間」（lib/index-incremental.js）：有它才能只重斷改過的檔案
const SEARCH_INDEX_STAMPS = SEARCH_INDEX_CACHE_BIN + '.stamps.json';
const { fileStamp: indexFileStamp, diffFiles: diffIndexFiles, updateIndexIncrementally } = require('./lib/index-incremental');
const { buildInWorkers: buildBigramsInWorkers, mergeInWorker: mergeBigramsInWorker } = require('./lib/index-build');

async function saveIndexStampsAsync(vaultSig, stamps) {
  if (!stamps) return;
  const tmp = SEARCH_INDEX_STAMPS + '.tmp';
  try {
    await fs.promises.writeFile(tmp, JSON.stringify({ vaultSig, stamps: Array.from(stamps) }));
    await fs.promises.rename(tmp, SEARCH_INDEX_STAMPS);
  } catch (err) {
    Logger.warn('Index', `Failed to save index file stamps: ${err.message}`);
  }
}

async function loadIndexStampsAsync(vaultSig) {
  try {
    const d = JSON.parse(await fs.promises.readFile(SEARCH_INDEX_STAMPS, 'utf8'));
    if (d && d.vaultSig === vaultSig && Array.isArray(d.stamps)) return new Map(d.stamps);
  } catch (_) {}
  return null;
}

/** 一個檔案的段落：大檔依辭條切（section index），其餘整檔一段。整個重建與增量更新共用。 */
async function indexUnitsForFile(file) {
  if ((file.size || 0) >= LARGE_FILE_MIN_BYTES) {
    let idx = null;
    try {
      const stat = await fs.promises.stat(file.fullPath);
      idx = await getSectionIndex(file.fullPath, stat, file.relPath);
    } catch (err) { quietLog.warn('Index', `Sections of "${file.relPath}" could not be read; indexed as one block`, err); }
    if (idx && idx.entries && idx.entries.length > 0) {
      return unitsFromSections(idx);
    }
  }
  return [{ entryIndex: -1, headword: '', byteOffset: 0, byteLength: file.size || 0, lineStart: 1 }];
}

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

// ── §11 Document Section Index Engine → 已搬到 lib/section-index.js（2026-12） ──
// 這裡只留接線：啟動時建立一次，函式名稱不變，呼叫端不用改。
const sectionIndexMod = require('./lib/section-index').create({ INDEX_DIR, Logger, executeIndexJob, invalidateDailyWordCache });
const LARGE_FILE_MIN_BYTES = sectionIndexMod.LARGE_FILE_MIN_BYTES;
const VIRTUAL_MIN_BYTES = sectionIndexMod.VIRTUAL_MIN_BYTES;
const { liteTreeFor } = require('./lib/tree-lite');
const { expandIndexForChunks, clearChunkSplitCache } = require('./lib/chunk-split');
// 全庫搜尋：每部經前幾處帶長上下文（search-view.js srpHitsPerGroup 桌機 3、手機 2）
const SEARCH_CTX_PER_FILE = 3;
// 只有排在前面的幾部經帶（結果頁先畫這幾部）；其餘捲到時前端再要（lib/search-ctx.js）
const SEARCH_CTX_FILES = 30;
// 已渲染的經文 HTML（/api/render；鍵含檔案大小與修改時間，改檔自動失效）
const renderCache = require('./lib/render-cache').createRenderCache({ maxBytes: 64 * 1024 * 1024 });
// 讀經網址 /?file= 的經文預先下載（index.html <head> 加 preload，見 lib/index-preload.js）
setIndexPreloadHook(require('./lib/index-preload').createIndexPreload({ resolveMdPath, virtualMinBytes: VIRTUAL_MIN_BYTES }));
const SECTION_INDEX_MAX_CACHE = sectionIndexMod.SECTION_INDEX_MAX_CACHE;
const SECTION_INDEX_DISK_MAX = sectionIndexMod.SECTION_INDEX_DISK_MAX;
const sectionIndexCache = sectionIndexMod.sectionIndexCache;
const dictSectionIndexCache = sectionIndexMod.dictSectionIndexCache;
const sectionIndexDiskCache = sectionIndexMod.sectionIndexDiskCache;
const sectionIndexMetrics = sectionIndexMod.sectionIndexMetrics;
function deleteSectionIndex(...args) { return sectionIndexMod.deleteSectionIndex(...args); }
function invalidateSectionIndexes(...args) { return sectionIndexMod.invalidateSectionIndexes(...args); }
function invalidateDictSectionIndexes(...args) { return sectionIndexMod.invalidateDictSectionIndexes(...args); }
function buildSectionIndex(...args) { return sectionIndexMod.buildSectionIndex(...args); }
function getSectionIndex(...args) { return sectionIndexMod.getSectionIndex(...args); }
function scheduleSectionIndexSave(...args) { return sectionIndexMod.scheduleSectionIndexSave(...args); }
async function flushAllSectionIndexSaves() {
  await Promise.all([sectionIndexMod.flushAllSectionIndexSaves(), internalSectionIndex.flushAllSectionIndexSaves()]);
}

// 內部測試文章（內測人員與管理員）→ lib/internal-library.js。索引檔另放 index/internal/，不和經論資料庫混在一起。
// 注意：不要把 `internal:` 字首加進 resolveRoot／resolveMdPath，公開 API 都用它們找檔。
const internalSectionIndex = require('./lib/section-index').create({ INDEX_DIR: path.join(INDEX_DIR, 'internal'), Logger, executeIndexJob, invalidateDailyWordCache: () => {} });
const internalLibraryMod = require('./lib/internal-library');
const internalLibrary = internalLibraryMod.create({
  getUser: req => require('./lib/session').getUser(req),
  getMdRoot, getDictionaryPath, sendJSON,
  getSectionIndex: internalSectionIndex.getSectionIndex,
  search: require('./lib/internal-search').create({
    dir: path.join(INDEX_DIR, 'internal'), Logger, getSectionIndex: internalSectionIndex.getSectionIndex, largeFileBytes: LARGE_FILE_MIN_BYTES,
    indexCandidates, normalizeQuery: halfwidthAlnum, normalizeTerm: normalizeLooseTerm, runIndexWorkerPool, queryProblem: searchGuard.queryProblem,
    maxProximity: () => Math.max(10, parseInt(config.settings.maxProximityDistance) || 150)
  }),
  guardMutation: (req, res) => require('./lib/accounts').guardMutation(req, res),
  readBody: (req, max) => require('./lib/accounts').readBody(req, max),
  log: (msg, req) => Logger.info('Internal', msg, req),
  handlers: { render: handleRender, sectionIndex: handleSectionIndex, renderChunk: handleRenderChunk, media: handleMedia, searchFile: handleSearchFile,
    htmlPage: (...a) => htmlPageApi.handlePage(...a), htmlPageInfo: (...a) => htmlPageApi.handleInfo(...a) }
});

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

/** 整個檔讀進共用記憶體：索引的三段陣列直接用這塊，增量更新傳給工作執行緒時不必複製 600 MB。 */
async function readFileShared(file) {
  const fh = await fs.promises.open(file, 'r');
  try {
    const { size } = await fh.stat();
    const buf = Buffer.from(new SharedArrayBuffer(size));
    let pos = 0;
    while (pos < size) {
      const { bytesRead } = await fh.read(buf, pos, Math.min(size - pos, 64 * 1024 * 1024), pos);
      if (!bytesRead) break;
      pos += bytesRead;
    }
    return buf.subarray(0, pos);
  } finally {
    await fh.close();
  }
}

/**
 * Loads Bigram Index from binary disk cache (.bin) for ultra-fast startup and minimal RAM allocation
 */
async function loadSearchIndexFromBinCacheAsync(expectedVaultSig) {
  try {
    if (!fs.existsSync(SEARCH_INDEX_CACHE_BIN)) return false;
    Logger.info('Index', 'Loading Bigram Index from disk cache...');
    const loadStart = Date.now();
    const binBuf = await readFileShared(SEARCH_INDEX_CACHE_BIN);
    if (binBuf.length < 10) return false;

    // 新格式（BGX9，lib/bigram-store.js）：三段陣列直接使用，不逐筆解析
    if (binBuf.readUInt32BE(0) === MAGIC_PACKED) {
      let parsed = parseIndex(binBuf, expectedVaultSig);
      if (!parsed) return false;
      let staleStamps = null;
      if (parsed.sigMismatch) {
        // 檔案清單變了（網站關著時新增、刪除、改名）：有逐檔紀錄就先用舊索引，呼叫端再增量更新；沒有才整個重建
        staleStamps = await loadIndexStampsAsync(parsed.vaultSig);
        const usable = staleStamps ? parseIndex(binBuf, parsed.vaultSig) : null;
        // 經文資料夾換了位置：舊索引記的完整路徑不能用
        const f0 = usable && usable.fileList[0];
        if (!f0 || path.join(getMdRoot(), f0.relPath) !== path.normalize(f0.fullPath)) {
          Logger.info('Index', `Disk cache signature mismatch (Expected: ${expectedVaultSig.substring(0, 8)}, Cached: ${String(parsed.vaultSig).substring(0, 8)}), rebuilding...`);
          return false;
        }
        parsed = usable;
      }
      let createdAt = null;
      try {
        const stat = await fs.promises.stat(SEARCH_INDEX_CACHE_BIN);
        createdAt = stat.mtime ? stat.mtime.toISOString() : null;
      } catch (_) {}
      searchIndex = {
        ready: true, building: false, vaultSig: parsed.vaultSig, createdAt,
        fileList: parsed.fileList, fileMap: parsed.fileMap, units: parsed.units, bigrams: parsed.bigrams, fileStamps: staleStamps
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
async function buildSearchIndexAsync(forceRebuild = false, opts = {}) {
  // opts.full：一定整個重建（後台「重建索引」）；否則先試增量更新，只重斷改過的檔案
  if (searchIndex.building) {
    if (forceRebuild) searchIndexRebuildPending = opts.full ? 'full' : (searchIndexRebuildPending || true);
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

    let tryIncremental = forceRebuild && !opts.full;
    // Try loading index from disk cache first if not forced
    if (!forceRebuild) {
      const loadedFromCache = await loadSearchIndexFromCacheAsync(vaultSig);
      if (buildId !== activeIndexBuildId) return;
      if (loadedFromCache) {
        const stale = searchIndex.vaultSig !== vaultSig;
        searchIndex.building = true; // 載入時換了新物件，要補回「建置中」
        if (!stale) searchIndex.fileStamps = await loadIndexStampsAsync(vaultSig);
        Logger.info('Index', `Loaded valid Bigram Index from disk cache for ${files.length} files (${searchIndex.bigrams.size} unique 2-grams) in ${Date.now() - indexStart}ms (${stale ? 'File List Changed' : 'Vault Unchanged'})`);
        // 舊版建的索引少了大檔開頭：把這些檔當成改過的，只補建它們（沒有逐檔紀錄就整個重建）
        const headless = filesWithUnindexedHead(searchIndex.units);
        if (headless.length) {
          Logger.info('Index', `${headless.length} large file(s) were indexed without their opening section; re-indexing them...`);
          if (searchIndex.fileStamps) for (const id of headless) searchIndex.fileStamps.delete(searchIndex.fileList[id].relPath);
        }
        // 伺服器關著時改過、新增、刪除的檔案：有逐檔紀錄就補做增量更新
        const diff = searchIndex.fileStamps ? diffIndexFiles(files, searchIndex.fileStamps) : null;
        const pending = diff ? diff.changed.size + diff.removed.length : 0;
        if (!pending && !headless.length) {
          searchIndex.building = false;
          return;
        }
        Logger.info('Index', `${pending} file(s) changed since the cached index was built; updating incrementally...`);
        tryIncremental = true;
      }
    }

    // 增量更新：只重斷新增／改過的檔案，其餘沿用舊索引（lib/index-incremental.js）
    if (tryIncremental && searchIndex.ready && searchIndex.fileStamps) {
      const incStart = Date.now();
      const next = await updateIndexIncrementally({
        oldIndex: searchIndex,
        files,
        vaultSig,
        unitsForFile: (file) => indexUnitsForFile(file),
        merge: (job) => mergeBigramsInWorker(job, () => buildId !== activeIndexBuildId),
        isAborted: () => buildId !== activeIndexBuildId,
      });
      if (buildId !== activeIndexBuildId) return;
      if (next) {
        searchIndex = next;
        searchCache.clear();
        const rssGb = (process.memoryUsage().rss / (1024 * 1024 * 1024)).toFixed(2);
        Logger.info('Index', `Bigram Index updated incrementally #${buildId}: ${next.incremental.changed} changed, ${next.incremental.removed} removed, ${next.units.length} units (RSS: ${rssGb} GB) in ${Date.now() - incStart}ms`);
        await saveSearchIndexBinCacheAsync(vaultSig, next.fileList, next.units, next.bigrams);
        await saveIndexStampsAsync(vaultSig, next.fileStamps);
        if (global.gc) global.gc();
        return;
      }
      Logger.info('Index', `[Build #${buildId}] Too many changes for an incremental update; doing a full rebuild.`);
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
    const fileStamps = new Map();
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
      fileStamps.set(file.relPath, indexFileStamp(file));
      for (const u of await indexUnitsForFile(file)) units.push(Object.assign({ unitId: unitSeq++, fileId }, u));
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

    // 斷詞、排序、合併都在工作執行緒做（lib/index-build.js），主執行緒照常回應讀者
    const packedBigrams = await buildBigramsInWorkers(tasks, { isAborted: () => buildId !== activeIndexBuildId });
    if (!packedBigrams || buildId !== activeIndexBuildId) {
      Logger.warn('Index', `[Build #${buildId}] Aborted: Vault files modified during indexing.`);
      return;
    }

    const createdAt = new Date().toISOString();
    searchIndex = {
      ready: true,
      building: false,
      vaultSig,
      createdAt,
      fileList,
      fileMap,
      units,
      bigrams: packedBigrams,
      fileStamps
    };

    const buildRssGb = (process.memoryUsage().rss / (1024 * 1024 * 1024)).toFixed(2);
    Logger.info('Index', `Full-text Bigram Index built #${buildId} for ${fileList.length} files / ${units.length} units (${packedBigrams.size} unique 2-grams, RSS: ${buildRssGb} GB) in ${Date.now() - indexStart}ms`);

    if (global.gc) global.gc();

    // Save binary cache to disk for ultra-fast server restarts
    await saveSearchIndexBinCacheAsync(vaultSig, fileList, units, packedBigrams);
    await saveIndexStampsAsync(vaultSig, fileStamps);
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
      const full = searchIndexRebuildPending === 'full';
      searchIndexRebuildPending = false;
      buildSearchIndexAsync(true, { full }).catch(() => {});
    }
  }
}

// ── §13 Dictionary Bigram Index & API → 已搬到 lib/dict-index.js（2026-12） ──
// 這裡只留接線：啟動時建立一次，函式名稱不變，呼叫端不用改。
const dictIndexMod = require('./lib/dict-index').create({ ChunkedBinaryWriter, INDEX_DIR, Logger, SECURITY_HEADERS, config, dictSectionIndexCache, getDictionaryPath, getSectionIndex, indexCandidates, invalidateDailyWordCache, invalidateDictSectionIndexes, isIndexRelevantChange, isVariantSearch, readBodyOr413, runIndexWorkerPool, sendCompressed, sendJSON, watchTreeRecursive });
const DICT_INDEX_CACHE_BIN = dictIndexMod.DICT_INDEX_CACHE_BIN;
function cleanHeadword(...args) { return dictIndexMod.cleanHeadword(...args); }
function scanDictFiles(...args) { return dictIndexMod.scanDictFiles(...args); }
const termCard = require('./lib/term-card').create({
  scanDictFiles: () => (getDictionaryPath() ? scanDictFiles() : Promise.resolve([])),
  getSectionIndex: (...a) => getSectionIndex(...a),
  cleanHeadword: (...a) => cleanHeadword(...a),
  readDictExcerpt: home.readDictExcerpt,
  fold: s => searchVariants.fold(s),
  builtinRows: () => require('./lib/tts-lexicon').builtinRows(),
  sendJSON: (...a) => sendJSON(...a),
});
const dictHits = require('./lib/dict-hits').create({
  headwordMap: termCard.headwordMap,
  readDictExcerpt: home.readDictExcerpt,
  fold: s => searchVariants.fold(s),
  isVariantSearch: (...a) => isVariantSearch(...a),
  sendJSON: (...a) => sendJSON(...a),
  onError: err => Logger.error('Dict', 'Headword lookup for the search page failed', err),
});
// 引用複製（cite-copy.js）的 CBETA 頁欄行與校勘 → lib/cbeta-cite.js
const cbetaCite = require('./lib/cbeta-cite').create({
  cacheDir: path.join(INDEX_DIR, 'cbeta-cache'),
  resolveMdPath: (...a) => resolveMdPath(...a),
  getMdRoot: (...a) => getMdRoot(...a),
  isRealPathWithinRoot: (...a) => isRealPathWithinRoot(...a),
  readBodyOr413: (...a) => readBodyOr413(...a),
  sendJSON: (...a) => sendJSON(...a),
  sameOrigin: req => accounts.lenientSameOrigin(req),
  clientKey: req => rateLimitKey(getClientIP(req)),
  isBot: req => CRAWLER_UA_REGEX.test(req.headers['user-agent'] || ''),
  logger: Logger,
});
function loadDictIndexFromBinCacheAsync(...args) { return dictIndexMod.loadDictIndexFromBinCacheAsync(...args); }
function saveDictIndexBinCacheAsync(...args) { return dictIndexMod.saveDictIndexBinCacheAsync(...args); }
function buildDictIndexAsync(...args) { return dictIndexMod.buildDictIndexAsync(...args); }
function warmDictSectionIndexes(...args) { return dictIndexMod.warmDictSectionIndexes(...args); }
function setupDictWatcher(...args) { return dictIndexMod.setupDictWatcher(...args); }
function resetDictWatcher(...args) { return dictIndexMod.resetDictWatcher(...args); }
function handleDictHeadwords(...args) { return dictIndexMod.handleDictHeadwords(...args); }
function handleDictFiles(...args) { return dictIndexMod.handleDictFiles(...args); }
function handleDictSearch(...args) { return dictIndexMod.handleDictSearch(...args); }
function handleDictEvent(...args) { return dictIndexMod.handleDictEvent(...args); }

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

// ── API: 讀者瀏覽器的 JavaScript 錯誤回報（error-report.js） ──────────
// 匿名可送，但只收同源、每個 IP 每小時 30 筆、內容截短；查詢字串與完整 UA 不存。
const clientErrorRate = new Map(); // ip → { t, n }
const CLIENT_ERROR_PER_HOUR = 30;
function clientErrorAllowed(req) {
  const ip = rateLimitKey(getClientIP(req)); const now = Date.now(); // IPv6 以 /64 網段計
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
  const tooBig = searchGuard.queryProblem(q, terms);
  if (tooBig) return sendJSON(res, 400, { error: tooBig, code: 'QUERY_TOO_LONG' });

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
  // ctxfrom：同一次搜尋，只要後面幾部經的長上下文（lib/search-ctx.js）；不算一次新的搜尋
  const ctxPart = searchCtx.parseQuery(query);
  const reply = (data) => sendJSON(res, 200, ctxPart ? searchCtx.slice(data, ctxPart.from, ctxPart.count) : data);
  const cached = searchCache.get(cacheKey);
  if (cached && ctxPart) return reply(cached.data);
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
      return reply(data);
    } catch (err) {
      if (err && err.code === 'SEARCH_BUSY') {
        res.setHeader('Retry-After', String(err.retryAfter));
        return sendJSON(res, 503, { error: '目前搜尋的人比較多，請幾秒後再試', code: 'SEARCH_BUSY', retryAfter: err.retryAfter });
      }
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
  let releaseFullScan = null;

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
    let pages = htmlPage.pagesInTree(cachedTree, getMdRoot()); // 互動網頁：只比對名稱，不搜內文
    const isFilenameOnly = targetFolder === '__FILENAME_ONLY__';
    const folderFilter = isFilenameOnly ? '' : targetFolder;

    // Filter files by target directory or specific file path if specified
    if (folderFilter) {
      files = files.filter(f => f.relPath === folderFilter || f.relPath.startsWith(folderFilter + '/'));
      pages = pages.filter(f => f.relPath.startsWith(folderFilter + '/'));
    }

    const initialFileCount = files.length;
    // 經名相符（lib/name-match.js）：只比對檔案清單上的名字、不讀檔；只在第一頁給（「載入更多」沿用第一頁的）
    let nameHits = [];
    let nameHitsTotal = 0;
    if (!isFilenameOnly && startAt === 0 && !/\.md$/i.test(folderFilter)) {
      const nm = nameMatch.matchFileNames(files.concat(pages), terms, { loose: mode === 'loose', normalize: normalizeLooseTerm, fold: variants ? searchVariants.fold : null, limit: NAME_HITS_LIMIT });
      nameHits = nm.hits;
      nameHitsTotal = nm.total;
    }
    // 查詢是常用經名（「金剛經」「心經」）：本經排第一（後台「經名對照」，lib/sutra-names.js）
    if (startAt === 0 && !/\.md$/i.test(folderFilter)) {
      const pinned = sutraNamesApi.pinHits(cachedTree, q, nameHits, files, NAME_HITS_LIMIT);
      nameHits = pinned.hits;
      nameHitsTotal += pinned.added;
    }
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
        if (candidateUnits.length === 0) candidateUnits = null;
        else usedIndex = true;
      }
      // 索引說沒有同段落的候選：只掃「各詞都出現過」的檔；一檔都沒有就直接回報沒有結果（lib/search-empty.js）。
      // 檔案剛改過、索引還在更新時不能相信「沒有」，照舊全掃。
      if (finalCandidates && !candidateUnits && !searchIndex.building && !treeWatcherDebounceTimer) {
        const maybe = filesWithAllTerms(searchIndex, terms, t => indexCandidates(searchIndex.bigrams, [t], variants, x => normalizeLooseTerm(x).length));
        if (maybe) files = files.filter(f => maybe.has(f.relPath) || !searchIndex.fileMap.has(f.relPath));
      }
    }

    const isSingleFile = initialFileCount === 1;
    let stoppedEarly = false;
    let nextStart = null;        // 還有沒掃的檔：下一頁的 start
    const truncatedFiles = [];   // 這一頁裡處數超過每經上限（250）、只列出前面的經
    const MAX_RESULTS = isSingleFile ? 5000 : 1500;
    const MAX_FILE_MATCHES = isSingleFile ? 5000 : 250;

    if (isFilenameOnly) {
      for (const file of files.concat(pages)) {
        if (results.length >= MAX_RESULTS) break;
        const cleanName = htmlPage.stripDocExt(file.name);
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
        // 索引沒縮小範圍、要逐檔讀整個經藏：同時只允許少數幾個，其餘請稍後再試
        if (files.length > 1) {
          releaseFullScan = searchGuard.tryAcquireFullScan();
          if (!releaseFullScan) throw searchGuard.busyError();
        }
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
      // 含關鍵詞的段落多的檔先掃（lib/search-rank.js；順序固定，「載入更多」的游標照樣接得上）
      const allTasks = searchRank.orderTasks(Array.from(byFile.values()));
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

    // 相關度：這一頁的結果整部經一起依「經名相符 → 處數多 → 原順序」排（lib/search-rank.js）
    if (!isSingleFile && !isFilenameOnly) searchRank.rankResultsByFile(results, nameHits.map(h => h.file));
    const searchData = { query: q, mode, variants, terms, results, total: results.length, capped: stoppedEarly || (isFilenameOnly && results.length >= MAX_RESULTS), start: startAt, nextStart, truncatedFiles, perFileLimit: MAX_FILE_MATCHES, nameHits, nameHitsTotal };
    // 長上下文 ctx 只給前 30 部經、每部前 3 處（結果頁先顯示 2～3 處）；其餘捲到、展開時前端再要
    if (!isSingleFile && !isFilenameOnly) searchCtx.hold(searchData, SEARCH_CTX_PER_FILE, SEARCH_CTX_FILES);
    if (searchCache.size >= SEARCH_CACHE_MAX) {
      const oldestKey = searchCache.keys().next().value;
      searchCache.delete(oldestKey);
    }
    searchCache.set(cacheKey, { time: Date.now(), data: searchData });

    const indexInfo = usedIndex ? ` (Index Candidates: ${candidateUnits ? candidateUnits.length : 0}/${searchIndex.units.length} units)` : '';
    if (!ctxPart) Logger.info('Search', `[${mode}] Query: "${q}"${targetFolder ? `, Scope: "${targetFolder}"` : ''}${indexInfo} -> ${results.length} matches in ${searchDuration}ms`, req, { query: q });
    settleInflight.resolve(searchData);
    reply(searchData);
  } catch (err) {
    settleInflight.reject(err);
    if (err && err.code === 'SEARCH_BUSY') {
      Logger.warn('Search', `Full-library scan busy; asked client to retry (query "${q}")`, req);
      if (!res.headersSent) res.setHeader('Retry-After', String(err.retryAfter));
      sendJSON(res, 503, { error: '目前搜尋的人比較多，請幾秒後再試', code: 'SEARCH_BUSY', retryAfter: err.retryAfter });
    } else {
      Logger.error('Search', `Search failed for query "${q}"`, err, req);
      sendJSON(res, 500, { error: 'Search failed' });
    }
  } finally {
    if (releaseFullScan) releaseFullScan();
    searchInflight.delete(cacheKey);
  }
}

// ── API: In-page (Ctrl+F) full-file search ─────────────────────
// Used by app.js `doPageSearchVirtual` for large files: returns EVERY match in a
// single file (ordered by line), scoped by entry so the client can jump to any
// entry — not just the currently-mounted virtualization chunks.
async function handleSearchFile(req, res, query, area = null) {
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

  const tooBig = searchGuard.queryProblem(q, terms);
  if (tooBig) return sendJSON(res, 400, { error: tooBig, code: 'QUERY_TOO_LONG' });

  const maxProximityDist = Math.max(10, parseInt(config.settings.maxProximityDistance) || 150);
  const MAX_RESULTS = 5000;
  const paraNo = blockIds.parseNo(q);

  try {
    // 辭典檔（`dict:` 前綴）不在經論樹裡，要從辭典資料夾與辭典索引找；
    // 否則在辭典頁用頁內搜尋（Cmd+F、選字「在本篇中尋找」）一律 404。
    const isDict = String(relPath).startsWith('dict:');
    let file;
    let index;
    if (area) {
      const r = area.resolve(relPath);
      if (r) file = { relPath: r.relPath, fullPath: r.resolved, name: path.basename(r.resolved), size: fs.statSync(r.resolved).size };
      index = {}; // 整篇當一段掃，不查經論資料庫的索引
    } else if (isDict) {
      if (!getDictionaryPath()) {
        return sendJSON(res, 404, { error: 'File not found: ' + relPath });
      }
      file = (await scanDictFiles()).find(f => f.relPath === relPath);
      index = dictIndexMod.dictIndex;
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
      (t) => ({ type: 'search-scan', payload: { fullPath: t.fullPath, units: t.units, terms, maxProximityDist, maxPerFile: MAX_RESULTS, variants, hideBlockIds: true, paraNo } }),
      (result) => {
        for (const m of result.matches) {
          matches.push({ line: m.line, entryIndex: m.entryIndex, headword: m.headword, snippet: m.snippet, ...(m.no ? { no: m.no } : {}) });
        }
      },
      1);

    // 就是那個段號的段排第一，接著是這樣開頭的各段，最後是內文
    const rank = m => (m.no ? blockIds.noRank(m.no, paraNo) : 2);
    matches.sort((a, b) => rank(a) - rank(b) || a.line - b.line);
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
        const fileName = docPath.split('/').pop().replace(/(?:\.md|\.page\.html)$/i, '');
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
    } catch (err) { quietLog.warn('Dict', `Entries of "${f.relPath}" could not be read`, err); }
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

// ── 每日經文、每日經句、早安圖、QR 短網址、分享連結 → 已搬到 lib/share-card-api.js（2026-12） ──
// 這裡只留接線：啟動時建立一次，函式名稱不變，呼叫端不用改。
const shareCardApiMod = require('./lib/share-card-api').create({ IS_SINGLE_USER, Logger, SECURITY_HEADERS, ShareCard, collectFilesAsync, config, escapeHtmlString, getBaseUrl, getIndexHtml, getMdRoot, indexHtmlHeaders, isRealPathWithinRoot, readBodyOr413, requireAdmin, resolveMdPath, sendCompressed, sendJSON });
function collectDailyVerses(...args) { return shareCardApiMod.collectDailyVerses(...args); }
function handleAdminDailyVerses(...args) { return shareCardApiMod.handleAdminDailyVerses(...args); }
function withVerseId(...args) { return shareCardApiMod.withVerseId(...args); }
function handleDailyVerseApi(...args) { return shareCardApiMod.handleDailyVerseApi(...args); }
function handleShareCardMeta(...args) { return shareCardApiMod.handleShareCardMeta(...args); }
function handleShareCardImage(...args) { return shareCardApiMod.handleShareCardImage(...args); }
function handlePicCard(...args) { return shareCardApiMod.handlePicCard(...args); }
function handleShareCardEvent(...args) { return shareCardApiMod.handleShareCardEvent(...args); }
function handleAdminShareCard(...args) { return shareCardApiMod.handleAdminShareCard(...args); }
function listMdFilesForQr(...args) { return shareCardApiMod.listMdFilesForQr(...args); }
function handleShareQrRedirect(...args) { return shareCardApiMod.handleShareQrRedirect(...args); }
function handleShortFileRedirect(...args) { return shareCardApiMod.handleShortFileRedirect(...args); }
function sendIndexWithShareOg(...args) { return shareCardApiMod.sendIndexWithShareOg(...args); }
function handleVerseShareLink(...args) { return shareCardApiMod.handleVerseShareLink(...args); }
function handleQuoteShareLink(...args) { return shareCardApiMod.handleQuoteShareLink(...args); }
function handleCreateShareQuote(...args) { return shareCardApiMod.handleCreateShareQuote(...args); }
function handleGetShareQuote(...args) { return shareCardApiMod.handleGetShareQuote(...args); }
function handleAdminShareQuotes(...args) { return shareCardApiMod.handleAdminShareQuotes(...args); }
function handleAdminHideShareQuote(...args) { return shareCardApiMod.handleAdminHideShareQuote(...args); }

// ── 資料夾總覽與分享整個資料夾 → 已搬到 lib/folder-api.js（2026-12） ──
// 這裡只留接線：啟動時建立一次，函式名稱不變，呼叫端不用改。
const folderApiMod = require('./lib/folder-api').create({ Logger, SECURITY_HEADERS, config, escapeHtmlString, getBaseUrl, isCrawlerRequest, isRealPathWithinRoot, listMdFilesForQr, resolveMdPath, sendIndexWithShareOg, sendJSON });
function handleShortDirRedirect(...args) { return folderApiMod.handleShortDirRedirect(...args); }
function handleDirShareLink(...args) { return folderApiMod.handleDirShareLink(...args); }
function handleFolderCard(...args) { return folderApiMod.handleFolderCard(...args); }
function handleFileBrief(...args) { return folderApiMod.handleFileBrief(...args); }
const htmlPageApi = htmlPage.create({ getMdRoot, hasHiddenSegment, isRealPathWithinRoot, sendJSON, sendCompressed, SECURITY_HEADERS, Logger });
const crawlerHomeLinks = require('./lib/crawler-home-links').create({ getMdRoot, resolveMdPath, hasHiddenSegment });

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
    id: a.id, title: a.title, draft: a.draft,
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
  pipeFile(img.file, res);
}

/** /api/admin/announcement-articles：後台清單、儲存、刪除、預覽。 */
async function handleAdminAnnouncementArticles(req, res, pathname) {
  if (!requireAdmin(req, res, sendJSON)) return;
  if (req.method === 'GET' && pathname === '/api/admin/announcement-articles') {
    announceArticles.scan(true);
    return sendJSON(res, 200, Object.assign(announceArticles.dirInfo(), {
      // 草稿在前，其餘照首頁公告的順序
      articles: announceArticles.all().filter(a => a.draft).concat(announceArticles.publishedInOrder())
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
// 常用經名對照表與相關經論（lib/sutra-names-server.js）
const sutraNamesApi = sutraNamesServer.create({
  getSettings: () => config.settings,
  saveConfig,
  getTree: async () => { setupTreeWatcher(); return cachedTree || scanTreeOnce(); },
  flattenTree: (tree) => flattenTreeToFiles(tree, getMdRoot()),
  fold: searchVariants.fold,
  requireAdmin, sendJSON, sendJSONCached,
  readBody: readBodyOr413,
  onChange: () => searchCache.clear(),
  log: (msg, req) => Logger.info('Admin', msg, req),
  logError: (msg, err, req) => Logger.error('SutraNames', msg, err, req),
});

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
    // 入門次第：站長排的讀經路線（lib/reading-paths.js，UI/UX 報告第 13 項）；不受推薦開關影響
    const paths = readingPaths.publicPaths(sl.readingPaths, {
      exists: p => { const r = resolveMdPath(p); return !!r && fs.existsSync(r.resolved); },
      isBlacklisted,
    });
    sendJSONCached(req, res, {
      items,
      readingPaths: paths,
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
      announcement: announceArticles.notice(config.settings) // 已發布文章的標題，一篇一則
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
  let dictIndexFileMtime = dictIndexMod.dictIndex.createdAt || null;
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
    dictIndexMod.dictIndex.createdAt = dictIndexFileMtime;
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
      ready: dictIndexMod.dictIndex.ready,
      building: dictIndexMod.dictIndex.building,
      totalFiles: dictIndexMod.dictIndex.fileList ? dictIndexMod.dictIndex.fileList.length : 0,
      totalUnits: dictIndexMod.dictIndex.units ? dictIndexMod.dictIndex.units.length : 0,
      uniqueBigrams: dictIndexMod.dictIndex.bigrams ? dictIndexMod.dictIndex.bigrams.size : 0,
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
      binLoaded: sectionIndexMod.sectionIndexBinLoaded,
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
    Logger.error('Hardware', 'Failed to collect system statistics', err, req);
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
    Logger.info('Index', 'Full index rebuild requested from the admin panel', req);
    searchCache.clear();
    invalidateSectionIndexes();
    buildSearchIndexAsync(true, { full: true }).catch(err => {
      Logger.error('Index', 'Manual index rebuild error', err);
    });
    return sendJSON(res, 200, { success: true, message: 'Index rebuild initiated' });
  } catch (err) {
    Logger.error('Index', 'Manual index rebuild could not start', err, req);
    return sendJSON(res, 500, { error: err.message });
  }
}

async function handleRebuildDictIndex(req, res) {
  if (!requireAdmin(req, res, sendJSON)) return;
  try {
    Logger.info('DictIndex', 'Dictionary index rebuild requested from the admin panel', req);
    buildDictIndexAsync(true).catch(err => {
      Logger.error('DictIndex', 'Manual dictionary index rebuild error', err);
    });
    return sendJSON(res, 200, { success: true, message: 'Dictionary index rebuild initiated' });
  } catch (err) {
    Logger.error('DictIndex', 'Manual dictionary index rebuild could not start', err, req);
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
    const { targetPath, type } = data; // type: 'vault' | 'dict' | 'internal'
    if (type === 'internal') return sendJSON(res, 200, await internalLibraryMod.diagnose(targetPath, { mdRoot: getMdRoot(), dictionaryPath: config.settings.dictionaryPath }));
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
    Logger.error('Admin', 'Path diagnosis failed', err, req);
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
    Logger.error('SEO', 'Manual sitemap rebuild failed', err, req);
    return sendJSON(res, 500, { error: err.message });
  }
}

function handleAdminClearCache(req, res) {
  if (!requireAdmin(req, res, sendJSON)) return;

  const staticCount = staticCache.size;
  const searchCount = searchCache.size;
  staticCache.clear();
  searchCache.clear();
  renderCache.clear();
  clearChunkSplitCache();
  kepanLinesCache.clear();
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
    // Redact ?token= (session / email links) and OAuth ?code= / ?state= and ?invite= so they never reach the access log.
    // 內部測試文章（lib/internal-library.js）整段不記：檔名會被當成閱讀紀錄，跑進首頁熱門推薦。
    const logSearch = internalLibrary.isRoute(pathname) ? '' : parsed.search ? parsed.search.replace(/([?&](?:token|code|state|invite)=)[^&]*/gi, '$1[REDACTED]') : '';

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

    const isSpecialTagRoute = pathname === '/api/search' || pathname === '/api/search-file' || pathname === '/api/render' || pathname === '/api/html-page' || pathname === '/api/html-page/info' || pathname === '/api/tree-filter-event' || pathname === '/api/share-card/event';
    if (!isSpecialTagRoute && (pathname.startsWith('/api/') || pathname.startsWith('/admin/') || res.statusCode >= 400 || duration > 50)) {
      // 5xx 記成 WARN，後台日誌篩「警告」就找得到；真正的原因由各路由自己的 ERROR 記錄
      const level = res.statusCode >= 500 ? 'warn' : 'info';
      Logger[level]('HTTP', `${req.method} ${pathname}${logSearch || ''} -> ${res.statusCode} (${duration}ms)`, req, { durationMs: duration });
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
    // 簡易模式的分享網址 /?simple=1：預覽寫明是大字簡易版（畫面由 simple-mode.js 切換）
    if (query.simple === '1' && !query.file && (req.method === 'GET' || req.method === 'HEAD')) {
      const base = getBaseUrl(req, config.settings.siteUrl);
      return sendIndexWithShareOg(req, res, { title: `${config.settings.siteName || 'mdWebview'}（大字簡易版）`, desc: '大字、大按鈕：讀經、聽經、找經', img: `${base}/og-preview.png`, url: `${base}/?simple=1` });
    }
    // 選句分享連結（?file=&line=&quote=）：預覽圖換成那張早安圖，爬蟲也拿這一份
    if (query.quote && query.file && (req.method === 'GET' || req.method === 'HEAD')) {
      return handleQuoteShareLink(req, res, query);
    }
    const isBot = isCrawlerRequest(req, query);
    const botName = getCrawlerName(req, query);
    // 爬蟲版頁面在 /api/ 限速之前處理，而 User-Agent 誰都能偽造：另外用每個 IP 的速率限制保護。
    if (isBot && (req.method === 'GET' || req.method === 'HEAD') && !ssrGuard.allow(rateLimitKey(getClientIP(req)))) {
      Logger.warn('RateLimit', `Crawler SSR rate limit exceeded for IP: ${getClientIP(req)} [Bot: ${botName}]`, req);
      res.writeHead(429, Object.assign({ 'Content-Type': 'text/plain; charset=utf-8', 'Retry-After': '5' }, SECURITY_HEADERS));
      return res.end('Too Many Requests');
    }
    if (query.file && !query.file.startsWith(internalLibraryMod.PREFIX)) { // 內部測試文章的檔名不進閱讀紀錄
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
  // 後台 HTML（首頁送出時抽掉，打開後台才載入；lib/static-cache.js splitAdminShell）
  if (pathname === '/admin-shell.html' && req.method === 'GET') {
    return getAdminShellHtml((err, html) => {
      if (err) {
        Logger.error('Admin', 'admin-shell.html could not be read', err, req);
        return sendJSON(res, 500, { error: 'Failed to load admin shell' });
      }
      const buf = Buffer.from(html, 'utf-8');
      const etag = `"as-${crypto.createHash('sha1').update(buf).digest('hex').slice(0, 16)}"`;
      if (req.headers['if-none-match'] === etag) {
        res.writeHead(304, Object.assign({ 'ETag': etag, 'Cache-Control': 'no-cache' }, SECURITY_HEADERS));
        return res.end();
      }
      sendCompressed(req, res, 200, Object.assign({
        'Content-Type': 'text/html; charset=utf-8', 'ETag': etag, 'Cache-Control': 'no-cache'
      }, SECURITY_HEADERS), buf);
    });
  }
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
  if (pathname === '/api/tree-lite' && req.method === 'GET') {
    return handleTree(req, res, true);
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
  // 互動網頁（.page.html）：頁面本身帶隔離標頭，只給閱讀器的內嵌頁用（lib/html-page.js）
  if (pathname === '/api/html-page' && req.method === 'GET') {
    return htmlPageApi.handlePage(req, res, query);
  }
  if (pathname === '/api/html-page/info' && req.method === 'GET') {
    return htmlPageApi.handleInfo(req, res, query);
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
  // 名相小卡：選一個詞時，選字小選單上方的辭典釋義開頭與讀音（lib/term-card.js，UI/UX 報告第 6 項）
  if (pathname === '/api/term-card' && req.method === 'GET') {
    return termCard.handle(req, res, query);
  }
  // 引用複製：選取經文的 CBETA 頁欄行、品名與校勘（lib/cbeta-cite.js）
  if (pathname === '/api/cite' && req.method === 'POST') {
    return cbetaCite.handle(req, res);
  }
  // 全文搜尋結果頁的「辭典詞條」（lib/dict-hits.js）
  if (pathname === '/api/dict-hits' && req.method === 'GET') {
    return dictHits.handle(req, res, query);
  }
  if (pathname === '/api/dict-event' && req.method === 'POST') {
    if (!accounts.lenientSameOrigin(req)) return sendJSON(res, 403, { error: '請求來源不符', code: 'BAD_ORIGIN' });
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
    if (!accounts.lenientSameOrigin(req)) return sendJSON(res, 403, { error: '請求來源不符', code: 'BAD_ORIGIN' });
    return handleTreeFilterEvent(req, res);
  }
  if (pathname === '/api/dict-files' && req.method === 'GET') {
    return handleDictFiles(req, res);
  }

  // 內部測試文章：不是內測人員或管理員一律 404（lib/internal-library.js）
  if (internalLibrary.isRoute(pathname)) {
    internalLibrary.handle(req, res, pathname, query).catch(err => {
      Logger.error('Internal', `Internal library route failed: ${req.method} ${pathname}`, err, req);
      if (!res.headersSent) sendJSON(res, 500, { error: 'Internal Server Error' });
    });
    return;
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

  // 白骨觀 3D 骨骼頁（lib/bone-page.js）
  if (bonePage.isBoneRoute(pathname) && (req.method === 'GET' || req.method === 'HEAD')) {
    bonePage.handle(req, res, { getTree: async () => { setupTreeWatcher(); return cachedTree || scanTreeOnce(); }, getMdRoot, theme: { name: accounts.legalDefaultTheme(), css: accounts.LEGAL_THEME_CSS } }).catch(err => {
      Logger.error('Bones', 'Failed to render /bones', err, req);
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
    const safeSettings = pickPublic(config.settings);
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
    return sendJSON(res, 200, { settings: config.settings, internal: internalLibraryMod.settingsInfo() });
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
        dictionaryEnabled, dictionaryPath, enableAnnouncement, announcementCollapsedCount,
        seoSiteDescription, seoKeywords, seoOgImage, seoRobotsIndex, seoBlockAiBots, seoDisallowPaths,
        googleSiteVerification, bingSiteVerification, baiduSiteVerification, seoEnableSearchBox, seoHomepageSummary,
        readerFooterVerse, relatedSites
      } = incomingSettings;

      // Validate every field's type up front. updateSettings() mutates
      // config.settings field by field, so a late TypeError (e.g. siteName: 123
      // → "siteName.trim is not a function") used to leave the in-memory config
      // half-updated while the file on disk kept the old values.
      const stringFields = { mdRoot, siteName, siteUrl, timezone, version, downloadUrl, dictionaryPath,
        seoSiteDescription, seoKeywords, seoOgImage, seoDisallowPaths,
        googleSiteVerification, bingSiteVerification, baiduSiteVerification, seoHomepageSummary, defaultTheme,
        readerFooterVerse, relatedSites };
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

      // 內部測試文章的開關與資料夾（lib/internal-library.js）；資料夾不能落在公開的經文庫、辭典裡（或反過來）
      const internalPlan = internalLibraryMod.planSettings(incomingSettings, { mdRoot: resolvedPath, dictionaryPath: nextDictPath });
      if (internalPlan.error) return sendJSON(res, 400, internalPlan);
      for (const [field, value, dir] of [['mdRoot', mdRoot, resolvedPath], ['dictionaryPath', dictionaryPath, nextDictPath]]) {
        if (value !== undefined && internalLibraryMod.conflictsWithContentRoot(dir, internalPlan.dir)) {
          return sendJSON(res, 400, { error: `這個目錄和內部測試文章的資料夾重疊，內部文章會變成公開："${dir}"`, code: 'FORBIDDEN_ROOT', field });
        }
      }

      // 網址（寄出的信件連結會用它）、經文目錄、辭典目錄真的要改時，要求 10 分鐘內重新驗證身分。
      if (!IS_SINGLE_USER && !accounts.hasRecentReauthFor(req)) {
        const sameDir = (a, b) => (a ? path.resolve(String(a)) : '') === (b ? path.resolve(String(b)) : '');
        const changed = [];
        if (siteUrl !== undefined && String(siteUrl).trim().replace(/\/+$/, '') !== String(config.settings.siteUrl || '')) changed.push('siteUrl');
        if (mdRoot !== undefined && !sameDir(resolvedPath, config.settings.mdRoot)) changed.push('mdRoot');
        if (dictionaryPath !== undefined && !sameDir(nextDictPath, config.settings.dictionaryPath)) changed.push('dictionaryPath');
        if (internalPlan.dirChanged) changed.push('internalDir');
        if (changed.length) {
          return sendJSON(res, 403, { error: '這個操作需要先重新驗證身分（10 分鐘內有效）', code: 'REAUTH_REQUIRED', fields: changed });
        }
      }

      const updateSettings = async () => {
        const internalError = await internalLibraryMod.prepareDir(internalPlan, createIfNotExists);
        if (internalError) return sendJSON(res, internalError.status, internalError.body);
        const settingsBefore = Object.fromEntries(Object.entries(config.settings).map(([k, v]) => [k, JSON.stringify(v)]));
        if (config.settings.mdRoot !== resolvedPath) {
          config.settings.mdRoot = resolvedPath;
          resetTreeWatcher();
        }
        Object.assign(config.settings, internalPlan.values);
        if (defaultFontSize) {
          config.settings.defaultFontSize = Math.max(12, Math.min(56, parseInt(defaultFontSize)));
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
        if (relatedSites !== undefined) {
          config.settings.relatedSites = normalizeRelatedSites(relatedSites);
        }
        if (enableAnnouncement !== undefined) {
          const nextEnabled = (enableAnnouncement === true || enableAnnouncement === 'true' || enableAnnouncement === 1 || enableAnnouncement === '1' || enableAnnouncement === 'on');
          if (config.settings.enableAnnouncement !== nextEnabled) {
            config.settings.enableAnnouncement = nextEnabled;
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
            dailyVerseRotateHours: sl.dailyVerseRotateHours !== undefined ? home.normalizeRotateHours(sl.dailyVerseRotateHours) : (existing.dailyVerseRotateHours ?? home.DEFAULT_VERSE_ROTATE_HOURS),
            // 入門次第：文字框（一段一條路線）或陣列；沒送就沿用
            readingPaths: sl.readingPaths !== undefined ? readingPaths.parse(sl.readingPaths) : (existing.readingPaths || [])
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
        // 只記改了哪些欄位，不記內容（公告、經句可能很長）
        const changed = Object.keys(config.settings).filter(k => k !== 'suggestListUpdatedAt' && JSON.stringify(config.settings[k]) !== settingsBefore[k]);
        Logger.info('Admin', `Site settings saved; changed: ${changed.join(', ') || 'none'}`, req);
        return sendJSON(res, 200, { success: true, settings: config.settings, internal: internalLibraryMod.settingsInfo() });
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
                  .catch(mkdirErr => {
                    Logger.error('Admin', `Creating dictionary folder ${nextDictPath} failed`, mkdirErr, req);
                    return sendJSON(res, 500, { error: 'Failed to create dictionary directory: ' + mkdirErr.message });
                  });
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
              .catch(mkdirErr => {
                Logger.error('Admin', `Creating library folder ${resolvedPath} failed`, mkdirErr, req);
                return sendJSON(res, 500, { error: 'Failed to create directory: ' + mkdirErr.message });
              });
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
      Logger.error('Admin', 'Saving site settings failed', err, req);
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
  if (sutraNamesApi.owns(pathname)) {
    return sutraNamesApi.handle(req, res, pathname, query);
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
  const drainMs = 2000;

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

    // 有人正在下載（或手機斷訊、連線掛著）時 server.close 會一直等：給 2 秒收尾，之後切斷連線，
    // 下面的存檔與關資料庫才輪得到，不會等到強制結束。
    const drainTimer = setTimeout(() => server.closeAllConnections(), drainMs);
    drainTimer.unref();

    server.close(() => {
      clearTimeout(drainTimer);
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
    require('./lib/internal-digest').start(internalLibrary.files); // 內部文章的新筆記：每天最多一封提醒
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
