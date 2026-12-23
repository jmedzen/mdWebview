/* ================================================================
   mdWebview — 每一篇的進度跟著帳號走（read-map-sync.js）

   read-map.js 記的「每一篇讀到幾 %」登入後同步到帳號（POST /api/me/read-map，
   伺服器端在 lib/read-map-store.js），總目錄、資料夾總覽與入門次第在每台裝置都看得到。
   合併規則是 read-map.js 的 join()：位置以較新的為準，讀完的不倒退。

   和書籤、歷程的同步（library-sync-client.js）分開：各有自己的游標。舊版前端不認得這份資料，
   共用游標會讓它跳過去，更新之後就再也拉不到。

   減少寫入：讀的時候每 60 秒最多送一次，只送有變動的篇；離開頁面時補送。
   需要的 app.js 工具由 create(host) 傳進來。
   ================================================================ */
(function (root) {
  'use strict';

  const URL_ = '/api/me/read-map';
  const META = 'mdw-read-map-sync-v1';   // { uid 這份紀錄屬於哪個帳號, cursor 上次拉到哪裡 }
  const PUSH_DELAY_MS = 60000;
  const MORE_DELAY_MS = 1500;
  const PULL_MIN_GAP_MS = 60000;
  const POLL_MS = 5 * 60000;
  const MAX_ITEMS = 500;                 // 與伺服器 LIMITS.maxItems 一致
  const BEACON_ITEMS = 100;
  const BEACON_MAX_BYTES = 60000;

  /** host：{ accountApi, log, isSingleUser(), onChange() 其他裝置的進度進來後重畫 } */
  function create(host) {
    const { accountApi, log, isSingleUser, onChange } = host;
    const store = root.MdwReadMap.sync;
    let user = null, timer = null, due = 0, inflight = null, lastRun = 0, retryAt = 0;
    let metaMem = null; // localStorage 不能用時的後備

    function meta() {
      let m = null;
      try { m = JSON.parse(root.localStorage.getItem(META)); } catch (_) { /* 用後備 */ }
      m = m || metaMem || {};
      return { uid: m.uid || null, cursor: Number(m.cursor) || 0 };
    }
    function saveMeta(m) {
      metaMem = m;
      try {
        if (m) root.localStorage.setItem(META, JSON.stringify(m));
        else root.localStorage.removeItem(META);
      } catch (_) { /* 只留在記憶體 */ }
    }

    function schedule(delay) {
      if (!user) return;
      const at = Math.max(Date.now() + delay, retryAt);
      if (timer && due <= at) return;
      clearTimeout(timer);
      due = at;
      timer = setTimeout(() => { timer = null; run(); }, at - Date.now());
    }

    function run() {
      if (!user) return Promise.resolve(false);
      if (!inflight) inflight = exchange().catch(err => { log.error('同步閱讀進度失敗', err); return false; }).finally(() => { inflight = null; });
      return inflight;
    }

    async function exchange() {
      const uid = user.id;
      const items = store.dirty(MAX_ITEMS);
      const r = await accountApi(URL_, { method: 'POST', body: { cursor: meta().cursor, items } });
      // 等回應時登出或換了帳號：這份回應不屬於現在的紀錄
      if (!user || user.id !== uid || meta().uid !== uid) return false;
      if (r.status === 401) { user = null; return false; }
      if (!r.ok) {
        if (r.status !== 0) log.warn(`閱讀進度同步失敗（HTTP ${r.status}）：${(r.data && r.data.error) || ''}`);
        if (r.status === 429) retryAt = Date.now() + (Number(r.data && r.data.retryAfter) || 30) * 1000;
        if (store.hasDirty()) schedule(PUSH_DELAY_MS);
        return false;
      }
      retryAt = 0;
      lastRun = Date.now();
      const changed = store.settle(items, r.data.items);
      saveMeta({ uid, cursor: Number(r.data.cursor) || 0 });
      if (changed) { try { onChange(); } catch (err) { log.error('更新進度畫面失敗', err); } }
      if (r.data.more || items.length === MAX_ITEMS) schedule(MORE_DELAY_MS);
      else if (store.hasDirty()) schedule(PUSH_DELAY_MS);
      return true;
    }

    /** 離開頁面：補送還沒送的。送到與否不知道，記號留著，下次會再送一次（重送無害）。 */
    function flush() {
      if (!user || !store.hasDirty()) return;
      const items = store.dirty(BEACON_ITEMS);
      let blob;
      do {
        blob = new Blob([JSON.stringify({ cursor: meta().cursor, items })], { type: 'application/json' });
      } while (blob.size > BEACON_MAX_BYTES && items.splice(Math.ceil(items.length / 2)).length);
      try {
        if (navigator.sendBeacon && navigator.sendBeacon(URL_, blob)) return;
        fetch(URL_, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: blob, credentials: 'same-origin', keepalive: true }).catch(() => {});
      } catch (_) { /* 下次開啟再送 */ }
    }

    function pullIfStale() {
      if (document.visibilityState !== 'hidden' && Date.now() - lastRun >= PULL_MIN_GAP_MS) run();
    }

    function clearLocal() {
      store.clear();
      saveMeta(null);
    }

    /** 登入狀態改變。 */
    function onAccountChange(next) {
      const prev = user;
      user = next && !isSingleUser() ? next : null;
      if (!user) { clearTimeout(timer); timer = null; return; }
      if (prev && prev.id === user.id) return;
      const m = meta();
      if (m.uid && m.uid !== user.id) clearLocal();   // 上一個帳號的紀錄，不可併進這個帳號
      else if (!m.uid) store.markAllDirty();          // 第一次登入：這台裝置原有的進度全部送上去
      if (m.uid !== user.id) saveMeta({ uid: user.id, cursor: 0 });
      run();
    }

    /** 登出前：全部送完才清掉這台裝置的紀錄；送不出去就留著。 */
    async function finishBeforeLogout() {
      if (!user) return false;
      clearTimeout(timer);
      timer = null;
      if (inflight) await inflight;
      for (let i = 0; i < 12 && store.hasDirty(); i++) if (!(await run())) return false;
      if (store.hasDirty()) return false;
      clearTimeout(timer);
      timer = null;
      user = null;
      clearLocal();
      return true;
    }

    function setup() {
      store.onRecord(() => schedule(PUSH_DELAY_MS));
      document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'hidden') flush(); else pullIfStale(); });
      root.addEventListener('pagehide', flush);
      root.addEventListener('online', () => run());
      setInterval(pullIfStale, POLL_MS);
    }

    return { setup, onAccountChange, finishBeforeLogout };
  }

  root.MdwReadMapSync = { create };
})(window);
