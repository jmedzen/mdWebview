/* ================================================================
   sw.js — mdWebview Service Worker (Tiered Hybrid Offline Caching)
   - App Shell: Cache-First / Stale-While-Revalidate
   - Sutra Content (/api/render & friends): Network-First with Cache Fallback
   - Search & Admin: Network-Only (no stale cache / quota risk)
   ================================================================ */

const CACHE_VERSION = 'v__APP_VERSION__'; // 由 server 在送出時換成 package.json 的版本
const SHELL_CACHE = `mdwebview-shell-${CACHE_VERSION}`;
// 已讀經文的離線快取不綁網站版本：以前用 CACHE_VERSION 命名，每次部署（指紋一變）就整個清掉，
// 手機斷網時之前讀過的經全打不開。經文 API 是 network-first，有網路時永遠拿新的，舊條目只在斷網時用。
// 只有 /api/render、section-index 等回應的「格式」改到舊前端讀不懂時，才手動把 v2 往上加。
const CONTENT_CACHE = 'mdwebview-content-v2';
// 每個前端檔案自己的內容指紋（{ '/app.js': '<版本>-<雜湊>', … }），由 server 在送出時填入。
// 改版時只有內容變了的檔案網址會變；沒變的檔案從舊快取直接搬進新快取，不必重新下載。
const ASSET_FILE_VERSIONS = /*__ASSET_FILE_VERSIONS__*/{};
function assetVersionFor(pathname) {
  return ASSET_FILE_VERSIONS[pathname] || CACHE_VERSION.replace(/^v/, '');
}

// Core App Shell Assets required for 0ms boot and offline reader UI
const SHELL_ASSETS = [
  '/',
  '/style.css',
  '/app.js',
  '/error-report.js',
  '/boot-guard.js',
  '/boot-doc.js',
  '/lazy-scripts.js',
  '/library-sync.js',
  '/block-ids.js',
  '/para-no.js',
  '/text-anchor.js',
  '/highlights.js',
  '/kepan-sidebar.js',
  '/kepan-mindmap.js',
  '/numbered-outline.js',
  '/mindmap-explain.js',
  '/toast.js',
  '/wikilinks.js',
  '/update-watcher.js',
  '/page-search.js',
  '/media-lightbox.js',
  '/audio-join.js',
  '/pwa-install.js',
  '/home-page.js',
  '/home-lotus.js',
  '/home-share.js',
  '/search-view.js',
  '/search-dict.js',
  '/library-sync-client.js',
  '/folder-view.js',
  '/file-tree.js',
  '/lazy-admin-shell.js',
  '/related-sites.js',
  '/reader-footer.js',
  '/listen-view.js',
  '/prefs-backup.js',
  '/suggest-list.js',
  '/library-lists.js',
  '/panel-resize.js',
  '/row-heights.js',
  '/virtual-toc.js',
  '/keyboard-avoid.js',
  '/ui-icons.js',
  '/shortcuts-help.js',
  '/feedback-ui.js',
  '/settings-tabs.js',
  '/global-keys.js',
  '/a11y-extra.js',
  '/footnote-peek.js',
  '/reading-font.js',
  '/notes-export.js',
  '/cite-copy.js',
  '/mobile-tab-bar.js',
  '/abide.js',
  '/title-card.js',
  '/split-menu.js',
  '/split-search.js',
  '/split-side.js',
  '/reading-spot.js',
  '/split-view.js',
  '/internal-library.js',
  '/internal-notes.js',
  '/internal-notes-all.js',
  '/html-page.js',
  '/page-marks.js',
  '/selection-popup.js',
  '/highlight-ui.js',
  '/notes-panel.js',
  '/tts-player.js',
  '/account-ui.js',
  '/review-cards.js',
  '/section-label.js',
  '/read-map.js',
  '/read-map-sync.js',
  '/bone-link.js',
  '/term-card.js',
  '/reading-paths.js',
  '/user-guide.js',
  '/sutra-names.js',
  '/simple-mode.js',
  '/first-choice.js',
  '/search-input-clear.js',
  // 後台程式 admin-*.js 不預先快取：讀者用不到（13 支約 76 KB），打開後台時才載入並存起來
  '/share-card.js',
  '/marked.min.js',
  '/i18n/boot.js',
  // 每一頁開機都會載入（罕見字後備字型的 @font-face 表）；字型檔本身用到才下載
  '/vendor/fonts/rare/rare-font.css',
  // 黑體、楷體的罕見字補字表：選了那種字型才載入，離線時也要能切換，故一併預快取（各約 12 KB）
  '/vendor/fonts/rare/rare-hei.css',
  '/vendor/fonts/rare/rare-kai.css',
  '/i18n/zh-TW.js',
  '/i18n/zh-CN.js',
  '/i18n/i18n.js',
  '/i18n/content-terms.js',
  '/i18n/display-script.js',
  '/i18n/search-variants.js',
  // 簡體顯示才會載入，但離線時也要能切換，故一併預快取（約 110 KB）
  '/vendor/opencc/t2cn.js',
  '/md-worker.js',
  '/manifest.json',
  '/favicon.svg',
  '/favicon-32.png',
  '/favicon-16.png',
  '/favicon.ico',
  '/icon-192.png',
  '/icon-512.png',
  '/icon-maskable-512.png',
  '/apple-touch-icon.png'
  // 不預先快取：og-preview.png（只給社群預覽與後台用，約 600 KB）、KaTeX 與 Pele
  // （只有含數學式／圖表的文章才載入，約 1 MB）。它們第一次被用到時會由下面的
  // 靜態資源快取（stale-while-revalidate）存起來，之後離線也能用。
];

const MAX_CONTENT_CACHE_ITEMS = 150;

// 檔名本身帶內容雜湊的字型塊（罕見字 mdRare、自架思源宋體）：內容一變檔名就變，等同 ?v= 指紋。
const HASHED_ASSET_RE = /^\/vendor\/fonts\/.+-[0-9a-f]{10}\.woff2$/;

// 弱網路（2026-12-20 性能報告第 7 項）：首頁 HTML 與經目、朗讀狀態這類「最後一次的樣子」仍是網路優先，
// 但網路超過 NETWORK_GRACE_MS 還沒回應、手上又有快取時，先用快取把畫面顯示出來；網路之後回來照樣存進快取，
// 下次開站就是新的（頁面版本不同時，app.js 的新版提示會請讀者重新載入）。沒有快取就照舊一直等網路。
const NETWORK_GRACE_MS = 3000;
function networkFirstWithGrace(networkPromise, cachedPromise, graceMs = NETWORK_GRACE_MS) {
  return new Promise((resolve, reject) => {
    let settled = false;
    const done = (res) => { if (!settled && res) { settled = true; resolve(res); } return !!res; };
    const timer = setTimeout(() => {
      cachedPromise.then(c => { done(c); }).catch(() => {});
    }, graceMs);
    networkPromise.then((res) => { clearTimeout(timer); done(res); }, (err) => {
      clearTimeout(timer);
      if (settled) return;
      cachedPromise.then(c => { if (!done(c)) { settled = true; reject(err); } }, () => { settled = true; reject(err); });
    });
  });
}

// 朗讀（TTS）音檔：以內容雜湊為網址、永不改變，所以快取名稱不綁 app 版本——升版時不會被清掉。
// 不放進 CONTENT_CACHE（那裡只留 150 筆）。播放過與預取的句子都會留在這裡，離線也能重聽。
const TTS_CACHE = 'mdwebview-tts-v1';
const TTS_AUDIO_PREFIX = '/api/tts/audio/';
const ABIDE_SOUND_RE = /^\/assets\/abide\/[a-z-]+\.mp3$/;
const TTS_OFFLINE_CACHE = 'mdwebview-tts-offline-v1'; // 使用者按「下載整篇」存的，不自動清理
const MAX_TTS_CACHE_ITEMS = 6000; // 每句約 40 KB（AAC 64k），約 240 MB

// Which /api/ endpoints may be stored for offline reading. Everything else
// (search, dictionary, admin…) stays network-only: its answers are
// request-specific and would only bloat the quota.
//
// `/api/render` is the endpoint the reader actually calls for a document's
// HTML, so without it "already-read texts stay readable offline" was not true.
// `/api/section-index` and `/api/render-chunk` are what large (>=1MB) texts use
// instead, so they must be cacheable too or those texts break offline.
const CONTENT_PATHS = [
  '/api/render',
  '/api/section-index',
  '/api/render-chunk',
  // 科判側欄（每篇一份）：沒有它，離線開講記時側欄會顯示載入失敗
  '/api/kepan'
];

// 「最後一次的樣子」：整個網站只有一份（或依音色一份）的小資料，離線開機與離線聽經都要用到。
// 放在不綁版本的 STATE_CACHE：網站一升版，CONTENT_CACHE 整個換新，若目錄、朗讀狀態也跟著清掉，
// 已經「下載整篇」的經在斷網後就開不起來（實際發生：手機下載完音檔，關網路後仍顯示載入錯誤）。
// 一樣是 network-first：有網路時永遠拿新的，只有斷網才用存著的。
const STATE_CACHE = 'mdwebview-state-v1';
const STATE_PATHS = [
  '/api/tree',            // 經目（舊版前端）
  '/api/tree-lite',       // 經目精簡版（目前前端讀這個；也決定大檔走分段載入）
  '/api/tts/status',      // 朗讀是否開放、音色清單：沒有它朗讀鈕整個藏起來
  '/api/tts/silence.wav', // iOS 先播一段靜音解鎖 <audio>
  '/api/listen/catalog',  // 聽經目錄
  '/api/listen/ready',    // 聽經目錄各部經是否已生成
  '/api/sutra-names',     // 常用經名對照表：離線時首頁、側欄照樣找得到本經
  '/api/suggest-list'     // 首頁推薦、每日一詞
];

// 「下載整篇以離線收聽」時，前端把經文（/api/render 或大檔的 section-index＋各段）、科判、
// 朗讀斷句一起存進這個快取（與音檔同一個，不自動清理，按「移除」才刪）。
// 鍵用 offlineKey()：路徑＋排序過的查詢參數（前端用同一套規則），不受參數順序與編碼寫法影響。
const OFFLINE_DOCS_CACHE = 'mdwebview-tts-offline-v1';
function offlineKey(href) {
  const u = new URL(href, self.location.origin);
  for (const name of IGNORED_QUERY_PARAMS) u.searchParams.delete(name);
  u.searchParams.sort();
  const q = u.searchParams.toString();
  return u.pathname + (q ? `?${q}` : '');
}

// Query parameters the server ignores when producing a response. Two requests
// differing only in these must share one cache entry: `/api/render` accepts a
// `line` hint that only the client uses for scrolling (the server never reads
// it), so keying on it would store the same document once per scroll position.
const IGNORED_QUERY_PARAMS = ['line'];

/**
 * Build the Cache Storage key for a request, dropping parameters the server
 * ignores. Keeps every meaningful parameter (notably `path`, `from`, `to`), so
 * distinct documents and chunks never collide.
 *
 * The original request is reused as the init so its headers survive: responses
 * carry `Vary: Accept-Encoding`, and Cache Storage matches on the stored
 * request's headers, so a bare `{ method: 'GET' }` key could fail to match the
 * entry it just wrote.
 */
function contentCacheKey(req) {
  const url = new URL(req.url);
  let changed = false;
  for (const name of IGNORED_QUERY_PARAMS) {
    if (url.searchParams.has(name)) {
      url.searchParams.delete(name);
      changed = true;
    }
  }
  return changed ? new Request(url.toString(), req) : req;
}


async function trimCache(cacheName, maxItems) {
  try {
    const cache = await caches.open(cacheName);
    const keys = await cache.keys();
    if (keys.length > maxItems) {
      const toDelete = keys.slice(0, keys.length - maxItems);
      for (const k of toDelete) {
        await cache.delete(k);
      }
    }
  } catch (_) {}
}

// 1. Install: Pre-cache App Shell with allSettled to prevent single-asset failure blocking SW
//
// 預快取必須帶上？v= 版本號，否則會與 fetch 時的版本判斷對不上：
// 不帶參數時 CACHE_VERSION 一升版，舊的無參數條目仍可能被 ignoreSearch 命中。
// 這裡統一補上 ?v=<CACHE_VERSION>，讓快取鍵與頁面請求一致。
const VERSIONED_SHELL_ASSETS = SHELL_ASSETS.map(
  u => (u.includes('?') ? u : `${u}?v=${assetVersionFor(u)}`)
);

// 舊版快取裡已有「同一個網址」（＝同一份內容）就直接搬過來，不再下載
async function precacheAsset(cache, url) {
  try {
    if (url !== '/' && !url.startsWith('/?')) {
      const hit = await caches.match(url);
      if (hit) { await cache.put(url, hit); return; }
    }
    await cache.add(url);
  } catch (err) {
    console.warn(`[SW] Pre-cache asset skipped (${url}):`, err);
  }
}

// 安裝時不呼叫 skipWaiting()。
// 以前裝好就立刻 skipWaiting：新版常是在頁面「正在載入」時被抓到並安裝（頁面一載入就 reg.update()），
// 這時搶著換手，Chromium 實測約一半機率卡住——新版停在「等待中」永遠不啟用，而且之後任何開啟本站
// 的導覽都在等它啟用，整頁白屏轉圈（Playwright 重現：v1 載入 → 改檔 → 重新整理 → 再開一次就卡）。
// 改由頁面在「載入完成、閒置」時才送 SKIP_WAITING（app.js §16.4），6/6 次都正常換手。
// 第一次安裝沒有舊版，本來就會直接啟用，不受影響。
self.addEventListener('install', event => {
  event.waitUntil(
    caches.open(SHELL_CACHE)
      .then(cache => {
        return Promise.allSettled(
          VERSIONED_SHELL_ASSETS.map(url => precacheAsset(cache, url))
        );
      })
      .catch(() => {})
  );
});

async function migrateOldContentCache(keys) {
  try {
    const old = keys.filter(k => k.startsWith('mdwebview-content-') && k !== CONTENT_CACHE);
    if (!old.length) return;
    const target = await caches.open(CONTENT_CACHE);
    if ((await target.keys()).length) return;
    // 最後一個（最新部署）的舊快取最有可能是使用者最近讀的
    const src = await caches.open(old[old.length - 1]);
    for (const req of await src.keys()) {
      const res = await src.match(req);
      if (res) await target.put(req, res);
    }
  } catch (_) { /* 搬不了就算了：頂多少了離線舊條目 */ }
}

// 2. Activate: Clear old cache versions and claim active clients
self.addEventListener('activate', event => {
  event.waitUntil(
    caches.keys().then(async keys => {
      // 從舊的「綁版本」經文快取搬到固定名稱的快取（只做一次：新快取還沒有東西時）
      await migrateOldContentCache(keys);
      return Promise.all(
        keys.map(key => {
          // Only delete cache names owned by this app. Other applications on
          // the same origin may use the origin-wide Cache Storage namespace.
          const isMdWebviewCache = key.startsWith('mdwebview-shell-') || key.startsWith('mdwebview-content-');
          if (isMdWebviewCache && key !== SHELL_CACHE && key !== CONTENT_CACHE) {
            console.log('[SW] Removing stale cache:', key);
            return caches.delete(key);
          }
        })
      );
    })
    .then(() => trimCache(CONTENT_CACHE, MAX_CONTENT_CACHE_ITEMS))
    .then(() => self.clients.claim())
  );
});

// 3. Fetch: Tiered Hybrid Caching Strategy
self.addEventListener('fetch', event => {
  const req = event.request;
  if (req.method !== 'GET') return;

  const url = new URL(req.url);

  // Only handle same-origin requests
  if (url.origin !== self.location.origin) return;

  // 0. 朗讀音檔 -> Cache-First（內容不可變）。快取裡存完整的 200 回應；
  //    <audio> 的 Range 請求由這裡切出 206（iOS Safari 沒有 206 會無法播放或拖曳）。
  if (url.pathname.startsWith(TTS_AUDIO_PREFIX)) {
    event.respondWith(handleTtsAudio(event, req, url));
    return;
  }

  // 0b. 安住一境的木魚與引磬 -> Cache-First，一樣由這裡切出 206；跟著版本換新
  if (ABIDE_SOUND_RE.test(url.pathname)) {
    event.respondWith(handleAbideSound(event, req, url));
    return;
  }

  // A. Dynamic APIs -> Network-Only (never stale, avoid quota bloat)
  // Everything under /api/ is network-only unless it can be read offline.
  if (url.pathname.startsWith('/api/')) {
    if (!CONTENT_PATHS.includes(url.pathname) && !STATE_PATHS.includes(url.pathname)) {
      return;
    }
  }

  // B0. 目錄、朗讀狀態、聽經目錄… -> Network-First，存一份在不綁版本的 STATE_CACHE
  if (STATE_PATHS.includes(url.pathname)) {
    event.respondWith(handleStatePath(event, req, url));
    return;
  }

  // B. Navigation requests (HTML page loads) -> Network-First, fallback to cached App Shell
  // 白骨觀 /bones 是獨立頁面：存自己的一份，離線或網路慢時不要換成首頁殼
  if (req.mode === 'navigate' && url.pathname === '/bones') {
    const cachedPage = () => caches.match('/bones');
    const network = fetch(req).then(res => {
      if (res && res.status === 200) {
        const copy = res.clone();
        event.waitUntil(caches.open(SHELL_CACHE).then(cache => cache.put('/bones', copy)).catch(() => {}));
      }
      return res;
    });
    event.waitUntil(network.catch(() => {}));
    event.respondWith(networkFirstWithGrace(network, cachedPage()));
    return;
  }
  if (req.mode === 'navigate') {
    const cachedShell = () => caches.match('/', { ignoreSearch: true }).then(cached => {
      return cached || caches.match('/index.html', { ignoreSearch: true });
    });
    const network = fetch(req)
      .then(networkRes => {
        if (networkRes && networkRes.status === 200 && (url.pathname === '/' || url.pathname === '/index.html')) {
          const copy = networkRes.clone();
          event.waitUntil(
            caches.open(SHELL_CACHE).then(cache => cache.put('/', copy)).catch(() => {})
          );
        }
        return networkRes;
      });
    event.waitUntil(network.catch(() => {}));
    // 帶 ?file= 等參數的讀經網址：首頁殼一樣，經文由頁面自己再抓
    event.respondWith(networkFirstWithGrace(network, cachedShell()).catch(() => cachedShell()));
    return;
  }

  // C. Content API (/api/render, /api/tree, /api/section-index,
  //    /api/render-chunk) -> Network-First with Cache Fallback, so texts the
  //    user has already opened stay readable without a network.
  if (CONTENT_PATHS.includes(url.pathname)) {
    const cacheKey = contentCacheKey(req);
    event.respondWith(
      fetch(req)
        .then(networkRes => {
          // Only store plain, fully-successful GET responses. A 206 (range) or
          // an error body must never be replayed as if it were the document.
          if (networkRes && networkRes.status === 200 && req.method === 'GET') {
            const copy = networkRes.clone();
            event.waitUntil(
              caches.open(CONTENT_CACHE)
                .then(async cache => {
                  await cache.put(cacheKey, copy);
                  await trimCache(CONTENT_CACHE, MAX_CONTENT_CACHE_ITEMS);
                })
                .catch(() => {})
            );
          }
          return networkRes;
        })
        .catch(() => {
          return caches.match(cacheKey, { ignoreVary: true }).then(async cached => {
            if (cached) return cached;
            // 使用者「下載整篇」存的經文、科判（不隨升版清掉）
            try {
              const saved = await (await caches.open(OFFLINE_DOCS_CACHE)).match(offlineKey(req.url), { ignoreVary: true });
              if (saved) return saved;
            } catch (_) {}
            return new Response(JSON.stringify({
              error: '目前處於離線狀態，此經文尚未快取',
              offline: true
            }), {
              status: 503,
              headers: { 'Content-Type': 'application/json; charset=utf-8' }
            });
          });
        })
    );
    return;
  }

  // D. Static Assets (CSS, JS, Fonts, Icons, Vendor) -> Stale-While-Revalidate
  //
  // index.html 走 network-first，所以伺服器一更新，頁面立刻拿到新 HTML；
  // 但若靜態資源照樣回舊快取，就會出現「HTML 是新的、app.js 還是舊的」
  // 的新舊混用狀態。實際發生過：統計表已長出「操作」欄位，按鈕卻不存在，
  // 因為表頭來自新 HTML，而按鈕程式碼在舊 app.js 裡。
  //
  // 因此當請求帶的 ?v= 與本 SW 的 CACHE_VERSION 不一致時，代表頁面比 SW 新，
  // 改走 network-first，確保不會供應過期的 JS／CSS。版本一致時仍走原本的
  // stale-while-revalidate，維持 0ms 啟動。
  const reqVersion = url.searchParams.get('v');
  const swVersion = CACHE_VERSION.replace(/^v/, '');
  if (reqVersion && reqVersion !== swVersion && reqVersion !== assetVersionFor(url.pathname)) {
    event.respondWith(
      fetch(req)
        .then(networkRes => {
          if (networkRes && networkRes.status === 200) {
            const copy = networkRes.clone();
            event.waitUntil(
              caches.open(SHELL_CACHE).then(cache => cache.put(req, copy)).catch(() => {})
            );
          }
          return networkRes;
        })
        .catch(() => caches.match(req).then(cached => cached || otherVersionOrFail(req)))
    );
    return;
  }

  // 先找「同一個網址」（含 ?v=）的快取；找不到就走網路，斷網時才退回同路徑的任何一版。
  // 以前一開始就用 ignoreSearch 比對：快取裡同時有新舊兩版 app.js 時可能拿到舊的，
  // 配上新的 index.html（後台 HTML 已抽掉）→ 舊 app.js 綁 adminSettingsForm 出錯
  //（2026-12-20 iOS Safari 回報 null is not an object (evaluating '$('adminSettingsForm').addEventListener')）。
  //
  // 網址本身就代表內容、永不改變的檔（?v= 等於該檔指紋或全站版本、檔名帶雜湊的字型塊）：
  // 快取有就直接用，不再背景重抓（2026-12-20 性能報告第 2 項）。過去每次開站約 55 個檔都在背景
  // 再抓一次並重寫進快取（約 2.6 MB），內容不會變，只是耗電、耗流量；iPhone 清掉 HTTP 快取時還會整份重下。
  const immutable = !!reqVersion || HASHED_ASSET_RE.test(url.pathname);
  event.respondWith(
    caches.match(req).then(cached => {
      if (cached && immutable) return cached;
      const fetchPromise = fetch(req)
        .then(networkRes => {
          if (networkRes && networkRes.status === 200) {
            const copy = networkRes.clone();
            event.waitUntil(
              caches.open(SHELL_CACHE).then(cache => cache.put(req, copy)).catch(() => {})
            );
          }
          return networkRes;
        })
        .catch(() => null);

      return cached || fetchPromise.then(res => res || otherVersionOrFail(req));
    })
  );
});

/**
 * 靜態檔抓不到、快取也沒有這一版：斷網時退回同路徑的任何一版。
 * 但有網路時（只是這一次下載失敗、或網站正在重啟）不拿舊版程式充數：舊 app.js 配新 index.html 會出錯，
 * 整頁沒反應（2026-12-26 後台回報：v3.10 的 app.js 找不到 #adminSettingsBtn）。
 * 讓它明白地失敗，頁面的 boot-guard.js 會重新載入。
 */
async function otherVersionOrFail(req) {
  const online = !self.navigator || self.navigator.onLine !== false;
  const stale = online && req.destination === 'script' ? null : await caches.match(req, { ignoreSearch: true });
  return stale || new Response('', { status: 504, statusText: 'Gateway Timeout' });
}

async function handleStatePath(event, req, url) {
  const key = offlineKey(req.url);
  const network = fetch(req).then((networkRes) => {
    if (networkRes && networkRes.status === 200) {
      const copy = networkRes.clone();
      event.waitUntil(caches.open(STATE_CACHE).then(cache => cache.put(key, copy)).catch(() => {}));
    }
    return networkRes;
  });
  event.waitUntil(network.catch(() => {}));
  const cachedState = caches.open(STATE_CACHE).then(cache => cache.match(key, { ignoreVary: true })).catch(() => null);
  try {
    return await networkFirstWithGrace(network, cachedState);
  } catch (err) {
    try {
      const cached = await (await caches.open(STATE_CACHE)).match(key, { ignoreVary: true });
      if (cached) return cached;
    } catch (_) {}
    if (url.pathname.endsWith('.wav')) return new Response('', { status: 504, statusText: 'Offline' });
    return new Response(JSON.stringify({ error: '目前處於離線狀態', offline: true }), {
      status: 503,
      headers: { 'Content-Type': 'application/json; charset=utf-8' }
    });
  }
}

// 4. Message: Support immediate reload on new version
self.addEventListener('message', event => {
  if (event.data && (event.data.type === 'SKIP_WAITING' || event.data.action === 'SKIP_WAITING')) {
    self.skipWaiting();
  }
});

// ── 朗讀音檔 ─────────────────────────────────────────────────────────
// 解析單一位元組範圍；無法使用的標頭回 null（回完整內容），超出範圍回 { unsatisfiable: true }。
function parseTtsRange(header, size) {
  const m = /^\s*bytes\s*=\s*(\d*)\s*-\s*(\d*)\s*$/i.exec(header || '');
  if (!m || (m[1] === '' && m[2] === '')) return null;
  let start; let end;
  if (m[1] === '') {
    const n = Number(m[2]);
    if (n === 0) return { unsatisfiable: true };
    start = Math.max(0, size - n); end = size - 1;
  } else {
    start = Number(m[1]);
    end = m[2] === '' ? size - 1 : Math.min(Number(m[2]), size - 1);
    if (m[2] !== '' && Number(m[2]) < start) return null;
  }
  if (size === 0 || start >= size) return { unsatisfiable: true };
  return { start, end };
}

async function ttsRangeResponse(cached, rangeHeader) {
  if (!rangeHeader) return cached;
  const buf = await cached.arrayBuffer();
  const range = parseTtsRange(rangeHeader, buf.byteLength);
  const type = cached.headers.get('Content-Type') || 'audio/mp4';
  if (!range) return new Response(buf, { status: 200, headers: { 'Content-Type': type, 'Content-Length': String(buf.byteLength), 'Accept-Ranges': 'bytes' } });
  if (range.unsatisfiable) return new Response(null, { status: 416, headers: { 'Content-Range': `bytes */${buf.byteLength}` } });
  return new Response(buf.slice(range.start, range.end + 1), {
    status: 206,
    headers: {
      'Content-Type': type, 'Content-Length': String(range.end - range.start + 1),
      'Content-Range': `bytes ${range.start}-${range.end}/${buf.byteLength}`, 'Accept-Ranges': 'bytes'
    }
  });
}

async function handleAbideSound(event, req, url) {
  const rangeHeader = req.headers.get('range');
  const cache = await caches.open(SHELL_CACHE).catch(() => null);
  const cached = cache && await cache.match(url.pathname).catch(() => null);
  if (cached) return ttsRangeResponse(cached, rangeHeader);
  try {
    const full = await fetch(url.pathname, { cache: 'no-cache' }); // 不帶 Range：要存整份
    if (full.status !== 200) return full;
    if (cache) event.waitUntil(cache.put(url.pathname, full.clone()).catch(() => {}));
    return ttsRangeResponse(full, rangeHeader);
  } catch (_) {
    return new Response('', { status: 504, statusText: 'Offline' });
  }
}

async function handleTtsAudio(event, req, url) {
  const key = url.pathname; // 不含查詢字串與 Range：一個 sha 一筆
  const rangeHeader = req.headers.get('range');
  // ?r=：管理員剛重新生成這一句（同一個 sha 換了新檔）。不用快取裡的舊檔，向伺服器重抓並蓋掉兩份快取
  const fresh = url.searchParams.has('r');
  let cache = null; let offlineHas = false;
  try {
    cache = await caches.open(TTS_CACHE);
    // 先找「下載以離線收聽」的快取（mdwebview-tts-offline-v1，不會被自動清理），再找一般播放留下的
    const offline = await caches.open(TTS_OFFLINE_CACHE).then(c => c.match(key)).catch(() => null);
    offlineHas = !!offline;
    const cached = fresh ? null : (offline || await cache.match(key));
    if (cached) return ttsRangeResponse(cached, rangeHeader);
  } catch (_) { /* Cache Storage 不可用：直接走網路 */ }
  // 快取沒有：向伺服器要完整的檔（不帶 Range），存起來再依原請求回應
  try {
    const full = await fetch(key, fresh ? { credentials: 'same-origin', cache: 'reload' } : { credentials: 'same-origin' });
    if (full.status !== 200 || !/^audio\//i.test(full.headers.get('Content-Type') || '')) return full;
    if (fresh && offlineHas) {
      const off = full.clone();
      event.waitUntil(caches.open(TTS_OFFLINE_CACHE).then(c => c.put(key, off)).catch(() => {}));
    }
    if (cache) {
      const copy = full.clone();
      // 清理要列出所有鍵，幾千筆時不便宜：大約每 50 次寫入才做一次
      event.waitUntil(cache.put(key, copy).then(() => (Math.random() < 0.02 ? trimCache(TTS_CACHE, MAX_TTS_CACHE_ITEMS) : null)).catch(() => {}));
    }
    return ttsRangeResponse(full, rangeHeader);
  } catch (err) {
    return new Response('', { status: 504, statusText: 'TTS audio unavailable offline' });
  }
}
