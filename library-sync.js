/**
 * 書籤與閱讀歷程的同步規則（瀏覽器與伺服器共用，純函式，無 I/O）。
 *
 * 每一筆資料以路徑為 key，帶一個毫秒時間戳 `ts`；刪除以「墓碑」表示（同路徑、
 * 帶刪除時間）。同一路徑在各處的版本中，時間戳最大者勝（last-write-wins），
 * 與裝置、順序、重送次數都無關，因此多次合併的結果一致（可交換、冪等）。
 *
 * 線上格式：{ path, title, updatedAt, deleted?, pct?, line?, a? }（a：書籤閱讀位置的定位資料 { off, q, pre, suf }；書籤與歷程都帶閱讀進度 pct、line）
 */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.MdwLibrarySync = factory();
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';

  const LIMITS = {
    maxPathLength: 500,
    maxTitleLength: 200,
    maxAnchorText: 40,         // 書籤定位文字（行首原文、前後文）各最多幾個字
    maxItemsPerRequest: 500,   // 每次請求、每種資料最多幾筆
    maxBookmarks: 2000,        // 每個帳號
    maxHistory: 200,           // 伺服器保留的歷程筆數（畫面只顯示最近 20 筆）
    maxBookmarkRows: 4000,     // 每個帳號書籤總列數（有效＋墓碑），防止用大量「刪除」灌爆資料庫
    maxHistoryRows: 400,       // 每個帳號歷程總列數（有效＋墓碑）
    maxClockSkewMs: 60 * 1000, // 超過伺服器時間這麼多的時間戳視為未來，截斷
    maxPullRows: 1000,         // 每次回應最多帶回幾筆異動（書籤＋歷程＋劃線合計）；更多就分頁，回應帶 more: true
    maxPushBytes: 600 * 1024,  // 前端每次送出的異動（JSON）大約上限；伺服器收 1 MB
    tombstoneTtlMs: 90 * 24 * 3600 * 1000
  };

  function cleanPath(v) {
    if (typeof v !== 'string') return '';
    const s = v.trim();
    if (!s || s.length > LIMITS.maxPathLength || s.indexOf('\0') >= 0) return '';
    return s;
  }

  function cleanTs(v, now) {
    const n = Number(v);
    if (!Number.isFinite(n) || n <= 0) return 0;
    return Math.min(Math.floor(n), now + LIMITS.maxClockSkewMs);
  }

  /** 書籤的閱讀位置定位資料（行首幾個字與前後文，已去標點）。不合格式回傳 null。 */
  function cleanAnchor(a) {
    if (!a || typeof a !== 'object' || typeof a.q !== 'string') return null;
    const q = a.q.slice(0, LIMITS.maxAnchorText);
    if (q.length < 4) return null;
    const off = Number(a.off);
    return {
      off: Number.isFinite(off) && off >= 0 ? Math.floor(off) : 0,
      q,
      pre: typeof a.pre === 'string' ? a.pre.slice(0, LIMITS.maxAnchorText) : '',
      suf: typeof a.suf === 'string' ? a.suf.slice(0, LIMITS.maxAnchorText) : ''
    };
  }

  /**
   * 整理一筆來自外部的線上資料。無效時回傳 null。
   * @param {'bookmark'|'history'} kind
   */
  function normalizeWireItem(raw, kind, now) {
    if (!raw || typeof raw !== 'object') return null;
    const path = cleanPath(raw.path);
    const updatedAt = cleanTs(raw.updatedAt, now);
    if (!path || !updatedAt) return null;
    const item = { path, updatedAt, deleted: raw.deleted === true };
    item.title = typeof raw.title === 'string' ? raw.title.slice(0, LIMITS.maxTitleLength) : '';
    {
      const pct = raw.pct == null ? NaN : Number(raw.pct);
      item.pct = Number.isFinite(pct) ? Math.max(0, Math.min(100, Math.round(pct))) : null;
      const line = raw.line == null ? NaN : Number(raw.line);
      item.line = Number.isFinite(line) && line > 0 ? Math.floor(line) : null;
    }
    if (kind === 'bookmark') {
      const a = cleanAnchor(raw.a);
      if (a) item.a = a;
    }
    return item;
  }

  /**
   * 把遠端異動併入本機清單。
   * @param {Array} local 本機清單，元素 { filePath, fileName, ts, ... }
   * @param {Object} tombs 本機墓碑 { [path]: deletedTs }
   * @param {Array} remote 線上格式的異動
   * @param {{kind:string, make:(w:Object)=>Object, cap?:number, localKey?:string, wireKey?:string}} opts
   *   make 把線上格式轉成本機元素（需帶 filePath、ts）
   *   localKey／wireKey：本機元素與線上資料的 key 欄位（預設 filePath／path；劃重點用 id／id）
   * @returns {{list:Array, tombs:Object, changed:boolean}}
   */
  function mergeRemote(local, tombs, remote, opts) {
    const lk = opts.localKey || 'filePath';
    const wk = opts.wireKey || 'path';
    const byPath = new Map();
    for (const it of local || []) byPath.set(it[lk], it);
    const nextTombs = Object.assign({}, tombs || {});
    let changed = false;
    for (const w of remote || []) {
      const key = w[wk];
      const cur = byPath.get(key);
      const curTs = Math.max(cur ? (cur.ts || 0) : 0, nextTombs[key] || 0);
      if (w.updatedAt <= curTs) continue;
      changed = true;
      if (w.deleted) {
        byPath.delete(key);
        nextTombs[key] = w.updatedAt;
      } else {
        byPath.set(key, opts.make(w));
        delete nextTombs[key];
      }
    }
    let list = Array.from(byPath.values()).sort((a, b) => (b.ts || 0) - (a.ts || 0));
    if (opts.cap && list.length > opts.cap) {
      list = list.slice(0, opts.cap);
      changed = true;
    }
    return { list, tombs: nextTombs, changed };
  }

  /** 丟掉過舊的墓碑，避免本機中繼資料無限增長。 */
  function pruneTombs(tombs, now) {
    const out = {};
    for (const k of Object.keys(tombs || {})) {
      if (now - tombs[k] < LIMITS.tombstoneTtlMs) out[k] = tombs[k];
    }
    return out;
  }

  return { LIMITS, cleanAnchor, cleanPath, cleanTs, normalizeWireItem, mergeRemote, pruneTombs };
});
