/* ================================================================
   mdWebview — 書籤與歷程跨裝置同步（library-sync-client.js）

   原 app.js §14b：登入後把書籤、歷程、劃重點逐筆送到伺服器、拉回其他裝置的異動。
   合併規則（純函式）在 library-sync.js。
   拆檔規則見 ARCHITECTURE.md §0.1.1。需要的 app.js 工具由 app.js 第一次用到時
   以 create(host) 傳進來（host 列在下方 const {...} = host）。
   ================================================================ */
(function (root) {
  'use strict';

  function create(host) {
    const { $, HL, STORAGE_KEYS, accountApi, activeLocale, ensureBookmarksForHighlights, highlightFromWire, librarySnap, log, renderBookmarksList, renderRecentFilesList, safeJsonParse, scheduleHighlightPaint, showToast, state, storage, updateBookmarkButtonUI } = host;

  // ═══════════════════════════════════════════════════════════
  // §14b LIBRARY SYNC（書籤與歷程跨裝置同步）
  //
  // 本機 localStorage 永遠是第一手資料（離線可用）。登入後，異動以「路徑 + 時間戳」
  // 逐筆送到伺服器，並拉回其他裝置的異動；規則見 library-sync.js（時間戳大者勝，刪除留墓碑）。
  // 中繼資料（meta）：uid 這份本機資料屬於誰、cursor 上次拉到的伺服器序號、
  // tb/th 書籤／歷程的墓碑、db/dh 尚未送出的路徑；劃重點以 id 為 key，墓碑 tl、待送出 dl。
  // ═══════════════════════════════════════════════════════════
  const SYNC_URL = '/api/me/sync';
  const SYNC_PUSH_DELAY_MS = 4000;
  // 分頁或分批同步時，下一次請求的間隔（伺服器每人每分鐘最多 60 次）
  const SYNC_MORE_DELAY_MS = 1500;
  // 只是閱讀進度（捲動）造成的異動不急著送：捲動中每次 persist 都會觸發，4 秒一次太頻繁。
  // 頁面隱藏／關閉時 flushLibrarySyncOnHide 會立刻補送，所以拉長不會遺失進度。
  const SYNC_PROGRESS_DELAY_MS = 60000;
  const SYNC_PULL_MIN_GAP_MS = 20000;
  const SYNC_POLL_MS = 90000;
  const SYNC_BEACON_MAX_BYTES = 60000;
  const LibSync = window.MdwLibrarySync;

  let syncMetaMemory = null; // localStorage 不能用（Safari 私密模式等）時的後備
  const syncRt = { timer: null, inflight: null, lastPullAt: 0, timerDue: 0, user: null, status: 'local', retryAt: 0 };

  function syncMeta() {
    let m = storage.getJson(STORAGE_KEYS.SYNC_META, null) || syncMetaMemory;
    if (!m || typeof m !== 'object') m = {};
    m.tb = m.tb || {}; m.th = m.th || {}; m.db = m.db || {}; m.dh = m.dh || {};
    m.tl = m.tl || {}; m.dl = m.dl || {};
    m.cursor = Number(m.cursor) || 0;
    m.uid = m.uid || null;
    return m;
  }

  function saveSyncMeta(m) {
    syncMetaMemory = m;
    storage.setJson(STORAGE_KEYS.SYNC_META, m);
  }

  function rebuildLibrarySnap() {
    librarySnap.b = new Map((state.bookmarks || []).map(i => [i.filePath, i.ts]));
    librarySnap.h = new Map((state.recentFiles || []).map(i => [i.filePath, i.ts]));
    librarySnap.l = new Map((state.highlights || []).map(i => [i.id, i.ts]));
  }

  const LIBRARY_KINDS = {
    b: { list: () => state.bookmarks, key: 'filePath', storageKey: () => STORAGE_KEYS.BOOKMARKS, tombs: 'tb', dirty: 'db' },
    h: { list: () => state.recentFiles, key: 'filePath', storageKey: () => STORAGE_KEYS.RECENT_FILES, tombs: 'th', dirty: 'dh' },
    l: { list: () => state.highlights, key: 'id', storageKey: () => STORAGE_KEYS.HIGHLIGHTS, tombs: 'tl', dirty: 'dl' }
  };

  /** 這台裝置存不下（空間滿了、瀏覽器禁止儲存）：同一段時間只說一次。 */
  let notSavedAt = 0;
  function warnNotSaved() {
    log.warn('書籤或劃線寫不進這台裝置的儲存空間');
    if (notSavedAt && Date.now() - notSavedAt < 60000) return;
    notSavedAt = Date.now();
    showToast(syncRt.user
      ? '這台裝置的儲存空間存不下了，剛才的變更只會同步到你的帳號'
      : '這台裝置的儲存空間存不下了，剛才的變更重新整理後會消失', 'warning', 6000);
  }

  /**
   * 把 state.bookmarks（'b'）或 state.recentFiles（'h'）寫回 localStorage，並與上次的快照比對：
   * 新增或時間戳變動的記為待送出，消失的記為墓碑。所有本機異動都經過這裡。
   */
  function persistLibrary(kind, opts) {
    const K = LIBRARY_KINDS[kind];
    const list = K.list() || [];
    const snap = librarySnap[kind];
    const m = syncMeta();
    const tombs = m[K.tombs];
    const dirty = m[K.dirty];
    const now = Date.now();
    const seen = new Set();
    for (const it of list) {
      if (!it.ts) it.ts = now;
      const key = it[K.key];
      seen.add(key);
      if (snap.get(key) !== it.ts) {
        dirty[key] = 1;
        delete tombs[key];
      }
      snap.set(key, it.ts);
    }
    for (const p of Array.from(snap.keys())) {
      if (seen.has(p)) continue;
      snap.delete(p);
      tombs[p] = Math.max(now, (tombs[p] || 0) + 1);
      dirty[p] = 1;
    }
    const saved = storage.setJson(K.storageKey(), list);
    // 歷程與進度是自動記的，存不下不打擾；書籤與劃線是讀者自己加的，一定要說
    if (!saved && kind !== 'h' && !(opts && opts.progressOnly)) warnNotSaved();
    saveSyncMeta(m);
    scheduleLibrarySync(opts && opts.progressOnly ? SYNC_PROGRESS_DELAY_MS : SYNC_PUSH_DELAY_MS);
  }

  /**
   * 今日複習改了某處劃線的排程（h.rv／h.rvAt）：存回本機並記為待送出。
   * 不動劃線的時間戳 ts，免得蓋掉另一台裝置同時改的顏色，也不會讓劃線在清單裡跳到最前面。
   */
  function persistHighlightReview(id) {
    const m = syncMeta();
    m.dl[id] = 1;
    if (!storage.setJson(STORAGE_KEYS.HIGHLIGHTS, state.highlights || [])) warnNotSaved();
    saveSyncMeta(m);
    scheduleLibrarySync(SYNC_PUSH_DELAY_MS);
  }

  function wireFromLocal(kind, path, m) {
    if (kind === 'l') return highlightWireFromLocal(path, m);
    const isB = kind === 'b';
    const list = (isB ? state.bookmarks : state.recentFiles) || [];
    const it = list.find(i => i.filePath === path);
    const tomb = (isB ? m.tb : m.th)[path] || 0;
    if (it && (it.ts || 0) >= tomb) {
      const w = { path, title: it.fileName || '', updatedAt: it.ts };
      w.pct = typeof it.pct === 'number' ? it.pct : null;
      w.line = it.line || null;
      if (isB && it.a) w.a = it.a;
      return w;
    }
    if (tomb) return { path, title: '', updatedAt: tomb, deleted: true };
    return null;
  }

  function highlightWireFromLocal(id, m) {
    const it = (state.highlights || []).find(i => i.id === id);
    const tomb = m.tl[id] || 0;
    if (it && (it.ts || 0) >= tomb) {
      const w = { id, path: it.filePath, updatedAt: it.ts, line: it.line, off: it.off, q: it.q, pre: it.pre || '', suf: it.suf || '', c: it.c };
      if (typeof it.n === 'string' && it.nAt) { w.n = it.n; w.nAt = it.nAt; }
      if (it.rv && it.rvAt) { w.rv = it.rv; w.rvAt = it.rvAt; }
      return w;
    }
    if (tomb) return { id, path: (it && it.filePath) || '-', updatedAt: tomb, deleted: true };
    return null;
  }

  function buildSyncBody(m) {
    const b = [], h = [], l = [];
    for (const p of Object.keys(m.db)) { const w = wireFromLocal('b', p, m); if (w) b.push(w); }
    for (const p of Object.keys(m.dh)) { const w = wireFromLocal('h', p, m); if (w) h.push(w); }
    for (const p of Object.keys(m.dl)) { const w = wireFromLocal('l', p, m); if (w) l.push(w); }
    const cap = LibSync.LIMITS.maxItemsPerRequest;
    const hlCap = window.MdwHighlights ? window.MdwHighlights.LIMITS.maxPerRequest : 200;
    // 依大小分批：三種輪流放，總長超過 maxPushBytes 就停，其餘留待下一批（仍是待送出）
    const budget = LibSync.LIMITS.maxPushBytes || 600 * 1024;
    const out = { cursor: m.cursor, bookmarks: [], history: [], highlights: [] };
    const queues = [[b, out.bookmarks, cap], [h, out.history, cap], [l, out.highlights, hlCap]];
    let bytes = 64;
    let full = false;
    for (let i = 0; !full; i++) {
      let any = false;
      for (const [src, dst, max] of queues) {
        if (i >= src.length || dst.length >= max) continue;
        any = true;
        const size = JSON.stringify(src[i]).length * 3 + 1; // 中文在 UTF-8 最多 3 bytes
        if (bytes + size > budget && (out.bookmarks.length + out.history.length + out.highlights.length) > 0) { full = true; break; }
        bytes += size;
        dst.push(src[i]);
      }
      if (!any) break;
    }
    if (out.bookmarks.length < b.length || out.history.length < h.length || out.highlights.length < l.length) out.partial = true;
    return out;
  }

  function hasPendingSync() {
    const m = syncMeta();
    return Object.keys(m.db).length > 0 || Object.keys(m.dh).length > 0 || Object.keys(m.dl).length > 0;
  }

  function scheduleLibrarySync(delay = SYNC_PUSH_DELAY_MS) {
    if (!syncRt.user) return;
    const wait = Math.max(delay, syncRt.retryAt - Date.now());
    const due = Date.now() + wait;
    if (syncRt.timer) {
      // 已排程且不會更晚：沿用；若這次需要更早送（例如進度排了 60 秒，之後新增書籤），改排較早的
      if (syncRt.timerDue <= due) return;
      clearTimeout(syncRt.timer);
    }
    syncRt.timerDue = due;
    syncRt.timer = setTimeout(() => { syncRt.timer = null; runLibrarySync('push'); }, wait);
  }

  function setSyncStatus(status) {
    syncRt.status = status;
    renderSyncStatus();
  }

  function renderSyncStatus() {
    const el = $('librarySyncStatus');
    if (!el) return;
    const map = {
      local: ['', false],
      syncing: ['同步中…', true],
      ok: ['已同步到你的帳號', true],
      pending: ['離線中，連線後會自動同步', true],
      error: ['同步暫時失敗，稍後會再試', true]
    };
    const [text, show] = map[syncRt.status] || ['', false];
    el.hidden = !show;
    el.textContent = text;
    el.setAttribute('data-status', syncRt.status);
  }

  function libraryItemFromWire(kind, w) {
    const isB = kind === 'b';
    const fallback = w.path.replace(/^(?:dict|internal):/, '').split('/').pop().replace(/(?:\.md|\.page\.html)$/i, '');
    const base = { filePath: w.path, fileName: w.title || fallback, ts: w.updatedAt };
    if (isB) {
      base.time = new Date(w.updatedAt).toLocaleDateString(activeLocale());
      if (typeof w.pct === 'number') { base.pct = w.pct; base.line = w.line || null; }
      if (w.a) base.a = w.a;
    } else {
      base.time = new Date(w.updatedAt).toLocaleString(activeLocale(), { month: 'numeric', day: 'numeric', hour: '2-digit', minute: '2-digit' });
      if (typeof w.pct === 'number') { base.pct = w.pct; base.line = w.line || null; }
    }
    return base;
  }

  /** 把伺服器回傳的異動併入本機；回傳是否有變動。 */
  function applyRemoteLibrary(res, m) {
    // 「讀到哪一科」只記在本機：同一個位置從線上更新回來時沿用本機記的字
    const keepWhere = (list, it) => { const old = (list || []).find(i => i.filePath === it.filePath); if (old && old.where && old.line === it.line) it.where = old.where; return it; };
    const mb = LibSync.mergeRemote(state.bookmarks, m.tb, res.bookmarks, { make: w => keepWhere(state.bookmarks, libraryItemFromWire('b', w)) });
    const mh = LibSync.mergeRemote(state.recentFiles, m.th, res.history, { make: w => keepWhere(state.recentFiles, libraryItemFromWire('h', w)), cap: 20 });
    // 劃線的筆記與劃線本身各自比新舊：遠端劃線勝出時，若本機筆記較新就帶上本機的筆記
    const localL = new Map((state.highlights || []).map(h => [h.id, h]));
    const remoteL = (res.highlights || []).map(w => {
      const lh = !w.deleted && localL.get(w.id);
      const nn = lh && HL && HL.mergeNote ? HL.mergeNote(lh, w) : null;
      const rr = lh && HL && HL.mergeReview ? HL.mergeReview(lh, w) : null;
      return nn || rr ? Object.assign({}, w, nn || {}, rr || {}) : w;
    });
    const ml = LibSync.mergeRemote(state.highlights, m.tl, remoteL, { make: highlightFromWire, localKey: 'id', wireKey: 'id' });
    if (mb.changed) { state.bookmarks = mb.list; m.tb = mb.tombs; }
    if (mh.changed) { state.recentFiles = mh.list; m.th = mh.tombs; }
    if (ml.changed) { state.highlights = ml.list; m.tl = ml.tombs; }
    // 劃線本身沒被取代（本機較新或一樣），但遠端的筆記較新：只更新筆記
    let notes = false;
    const byId = new Map((state.highlights || []).map(h => [h.id, h]));
    for (const w of remoteL) {
      if (w.deleted || typeof w.n !== 'string') continue;
      const h = byId.get(w.id);
      if (h && (w.nAt || 0) > (h.nAt || 0)) { h.n = w.n; h.nAt = w.nAt; notes = true; }
    }
    // 今日複習的排程也一樣：遠端較新就只更新排程
    for (const w of remoteL) {
      if (w.deleted || !w.rv) continue;
      const h = byId.get(w.id);
      if (h && (w.rvAt || 0) > (h.rvAt || 0)) { h.rv = w.rv; h.rvAt = w.rvAt; notes = true; }
    }
    return mb.changed || mh.changed || ml.changed || notes;
  }

  /**
   * 內部測試文章的劃線與書籤：伺服器回報這個帳號現在能不能讀（inner）。
   * 不能讀了就從這台裝置收掉，不記墓碑（帳號上的資料留著，重新加入內測就回來）；還沒送出的先留到送完。
   * 變成能讀時回傳 true：之前同步略過了那些資料，要從頭再拿一次。
   */
  function applyInnerAccess(inner, m, sentCursor) {
    const out = { changed: false, again: false };
    if (typeof inner !== 'boolean') return out; // 舊版伺服器
    out.again = inner && m.inner !== true && sentCursor > 0;
    m.inner = inner;
    if (inner) return out;
    const gone = (it, key, dirty) => String(it.filePath || '').startsWith('internal:') && !dirty[it[key]];
    const drop = (list, key, dirty) => {
      const keep = (list || []).filter(it => !gone(it, key, dirty));
      if (keep.length === (list || []).length) return list;
      out.changed = true;
      return keep;
    };
    const lostIds = (state.highlights || []).filter(h => gone(h, 'id', m.dl)).map(h => h.id);
    state.highlights = drop(state.highlights, 'id', m.dl);
    state.bookmarks = drop(state.bookmarks, 'filePath', m.db);
    state.recentFiles = drop(state.recentFiles, 'filePath', m.dh);
    if (lostIds.length && window.MdwSectionLabel) window.MdwSectionLabel.forget(lostIds);
    return out;
  }

  /** 跨裝置的「繼續閱讀」：其他裝置讀得比較新時，以歷程第一筆為準（沒有捲動位置，用行號）。 */
  function adoptNewestHistoryAsResume() {
    const top = (state.recentFiles || [])[0];
    if (!top) return;
    const last = storage.getJson(STORAGE_KEYS.LAST_READ_PROGRESS, null);
    if (last && last.filePath === top.filePath) return;
    if (last && (last.timestamp || 0) >= (top.ts || 0)) return;
    storage.setJson(STORAGE_KEYS.LAST_READ_PROGRESS, { filePath: top.filePath, line: top.line || null, timestamp: top.ts || Date.now() });
  }

  function refreshLibraryUi() {
    rebuildLibrarySnap();
    ensureBookmarksForHighlights();
    renderBookmarksList();
    renderRecentFilesList();
    if (state.currentFile) updateBookmarkButtonUI(state.currentFile);
    scheduleHighlightPaint();
  }

  function runLibrarySync(reason) {
    if (!syncRt.user) return Promise.resolve(false);
    if (syncRt.inflight) return syncRt.inflight;
    syncRt.inflight = (async () => {
      try {
        const m0 = syncMeta();
        const body = buildSyncBody(m0);
        const partial = !!body.partial;
        delete body.partial;
        const sent = {
          b: Object.fromEntries(body.bookmarks.map(w => [w.path, w.updatedAt])),
          h: Object.fromEntries(body.history.map(w => [w.path, w.updatedAt])),
          l: Object.fromEntries(body.highlights.map(w => [w.id, w.updatedAt]))
        };
        // 複習排程不動劃線的時間戳，另記送出的 rvAt：送出期間又複習過就保留待送出
        const sentRv = Object.fromEntries(body.highlights.map(w => [w.id, w.rvAt || 0]));
        setSyncStatus('syncing');
        const r = await accountApi(SYNC_URL, { method: 'POST', body });
        if (r.status === 401) { syncRt.user = null; setSyncStatus('local'); return false; }
        if (r.status === 429) {
          syncRt.retryAt = Date.now() + (Number(r.data.retryAfter) || 30) * 1000;
          setSyncStatus('error');
          scheduleLibrarySync(30000);
          return false;
        }
        if (!r.ok) {
          if (r.status !== 0) log.warn(`同步失敗（HTTP ${r.status}）：${(r.data && r.data.error) || ''}`);
          setSyncStatus(r.status === 0 ? 'pending' : 'error');
          if (hasPendingSync()) scheduleLibrarySync(30000);
          return false;
        }
        syncRt.retryAt = 0;
        const m = syncMeta();
        // 送出期間若又改過同一筆，保留待送出狀態
        for (const [kind, dirty, tombs] of [['b', m.db, m.tb], ['h', m.dh, m.th], ['l', m.dl, m.tl]]) {
          for (const p of Object.keys(sent[kind])) {
            const cur = Math.max(librarySnap[kind].get(p) || 0, tombs[p] || 0);
            if (cur !== sent[kind][p]) continue;
            if (kind === 'l') {
              const h = (state.highlights || []).find(i => i.id === p);
              if (h && (h.rvAt || 0) !== sentRv[p]) continue;
            }
            delete dirty[p];
          }
        }
        const merged = applyRemoteLibrary(r.data, m);
        const inner = applyInnerAccess(r.data.inner, m, body.cursor);
        const changed = merged || inner.changed;
        m.cursor = inner.again ? 0 : r.data.cursor;
        m.uid = syncRt.user.id;
        m.tb = LibSync.pruneTombs(m.tb, Date.now());
        m.th = LibSync.pruneTombs(m.th, Date.now());
        m.tl = LibSync.pruneTombs(m.tl, Date.now());
        if (changed) {
          storage.setJson(STORAGE_KEYS.BOOKMARKS, state.bookmarks);
          storage.setJson(STORAGE_KEYS.RECENT_FILES, state.recentFiles);
          storage.setJson(STORAGE_KEYS.HIGHLIGHTS, state.highlights);
          adoptNewestHistoryAsResume();
        }
        saveSyncMeta(m);
        if (changed) refreshLibraryUi();
        syncRt.lastPullAt = Date.now();
        setSyncStatus('ok');
        // 伺服器還有下一頁、或這次只送了一部分：稍後接著同步；否則照常（進度類異動等久一點再送）
        if (r.data.more || partial || inner.again) scheduleLibrarySync(SYNC_MORE_DELAY_MS);
        else if (hasPendingSync()) scheduleLibrarySync(SYNC_PROGRESS_DELAY_MS);
        return true;
      } catch (err) {
        log.error('同步書籤與劃線失敗', err);
        setSyncStatus('error');
        return false;
      } finally {
        syncRt.inflight = null;
      }
    })();
    return syncRt.inflight;
  }

  /** 頁面要被隱藏或關閉：用 sendBeacon（不行就 keepalive fetch）把待送出的異動送出去。 */
  function flushLibrarySyncOnHide() {
    if (!syncRt.user || !hasPendingSync()) return;
    const pb = buildSyncBody(syncMeta());
    delete pb.partial;
    const payload = JSON.stringify(pb);
    try {
      if (navigator.sendBeacon && payload.length < SYNC_BEACON_MAX_BYTES) {
        if (navigator.sendBeacon(SYNC_URL, new Blob([payload], { type: 'application/json' }))) return;
      }
    } catch (_) { /* 退回 fetch */ }
    try {
      if (payload.length < SYNC_BEACON_MAX_BYTES) {
        fetch(SYNC_URL, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: payload, credentials: 'same-origin', keepalive: true }).catch(() => {});
      }
    } catch (_) { /* 放棄；下次開啟會再送 */ }
  }

  function pullLibraryIfStale() {
    if (!syncRt.user || document.visibilityState === 'hidden') return;
    if (Date.now() - syncRt.lastPullAt < SYNC_PULL_MIN_GAP_MS) return;
    runLibrarySync('pull');
  }

  /** 登入狀態改變時由 setAccountUser 呼叫。 */
  function onLibraryAccountChange(user) {
    if (!LibSync) return;
    const prev = syncRt.user;
    syncRt.user = user && !state.isSingleUser ? user : null;
    if (!syncRt.user) { setSyncStatus('local'); return; }
    if (prev && prev.id === syncRt.user.id) return;
    const m = syncMeta();
    if (m.uid && m.uid !== syncRt.user.id) {
      // 這份本機資料屬於別人（同一台電腦換帳號登入）：不可併進新帳號，直接清掉
      clearLocalLibrary();
    }
    const m2 = syncMeta();
    if (!m2.uid) {
      // 第一次登入：把這台裝置原有的書籤與歷程全部標記為待送出，與帳號上的資料合併
      m2.cursor = 0;
      for (const i of state.bookmarks || []) { if (!i.ts) i.ts = Date.now(); m2.db[i.filePath] = 1; }
      for (const i of state.recentFiles || []) { if (!i.ts) i.ts = Date.now(); m2.dh[i.filePath] = 1; }
      for (const i of state.highlights || []) { if (!i.ts) i.ts = Date.now(); m2.dl[i.id] = 1; }
      storage.setJson(STORAGE_KEYS.BOOKMARKS, state.bookmarks);
      storage.setJson(STORAGE_KEYS.RECENT_FILES, state.recentFiles);
      storage.setJson(STORAGE_KEYS.HIGHLIGHTS, state.highlights);
    }
    m2.uid = syncRt.user.id;
    saveSyncMeta(m2);
    rebuildLibrarySnap();
    runLibrarySync('login');
  }

  function clearLocalLibrary() {
    if (window.MdwSectionLabel) window.MdwSectionLabel.forget((state.highlights || []).map(h => h.id));
    state.bookmarks = [];
    state.recentFiles = [];
    state.highlights = [];
    storage.remove(STORAGE_KEYS.BOOKMARKS);
    storage.remove(STORAGE_KEYS.RECENT_FILES);
    storage.remove(STORAGE_KEYS.HIGHLIGHTS);
    storage.remove(STORAGE_KEYS.HIGHLIGHTS_LOST);
    if (STORAGE_KEYS.REVIEW_TODAY) storage.remove(STORAGE_KEYS.REVIEW_TODAY);
    storage.remove(STORAGE_KEYS.LAST_READ_PROGRESS);
    if (host.clearReadingSpots) host.clearReadingSpots();
    storage.remove(STORAGE_KEYS.SYNC_META);
    syncMetaMemory = null;
    refreshLibraryUi();
  }

  /**
   * 登出前：先把異動送上伺服器。成功才清掉本機的書籤與歷程（資料已安全在帳號上）；
   * 送不出去就保留本機資料，不會遺失。回傳是否已清除。
   */
  async function finishLibrarySyncBeforeLogout() {
    if (!syncRt.user) return false;
    if (syncRt.timer) { clearTimeout(syncRt.timer); syncRt.timer = null; }
    if (syncRt.inflight) await syncRt.inflight;
    let ok = true;
    if (hasPendingSync()) ok = await runLibrarySync('logout');
    if (ok && hasPendingSync()) ok = false;
    if (ok) clearLocalLibrary();
    return ok;
  }

  function setupLibrarySync() {
    rebuildLibrarySnap();
    document.addEventListener('visibilitychange', () => {
      if (document.visibilityState === 'hidden') flushLibrarySyncOnHide();
      else pullLibraryIfStale();
    });
    window.addEventListener('pagehide', flushLibrarySyncOnHide);
    window.addEventListener('online', () => runLibrarySync('online'));
    window.addEventListener('offline', () => { if (syncRt.user && hasPendingSync()) setSyncStatus('pending'); });
    setInterval(pullLibraryIfStale, SYNC_POLL_MS);
    // 同一個瀏覽器的其他分頁改了資料：重新讀取並重畫（storage 事件只在「其他」分頁觸發）
    window.addEventListener('storage', (e) => {
      if (e.key !== null && ![STORAGE_KEYS.BOOKMARKS, STORAGE_KEYS.RECENT_FILES, STORAGE_KEYS.HIGHLIGHTS, STORAGE_KEYS.SYNC_META].includes(e.key)) return;
      state.bookmarks = safeJsonParse(STORAGE_KEYS.BOOKMARKS, []);
      state.recentFiles = safeJsonParse(STORAGE_KEYS.RECENT_FILES, []);
      state.highlights = safeJsonParse(STORAGE_KEYS.HIGHLIGHTS, []);
      refreshLibraryUi();
    });
  }

    return { syncMeta, persistLibrary, persistHighlightReview, renderSyncStatus, onLibraryAccountChange, finishLibrarySyncBeforeLogout, setupLibrarySync };
  }

  const api = { create };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.MdwLibrarySyncClient = api;
})(typeof window !== 'undefined' ? window : globalThis);
