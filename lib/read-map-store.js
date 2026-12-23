/**
 * 每一篇讀到哪裡的伺服器端同步（POST /api/me/read-map）。
 *
 * 一位使用者一篇一列，只存路徑、百分比、行號、時間，同一篇再讀是更新同一列。
 * 合併規則用 read-map.js 的 join()（瀏覽器與伺服器共用）。每次寫入取得該使用者遞增的 seq，
 * 裝置帶上次的 cursor 拉取之後的異動，不受裝置時鐘影響。seq 另存在 read_map_state：
 * 超過上限會刪掉最舊的列，若從現有的列取最大值，刪掉後序號會重複，別的裝置就漏拉。
 */
'use strict';

const db = require('./db');
const { join, same, normalizeWire, MAX_ENTRIES } = require('../read-map');

const LIMITS = { maxItems: 500, maxPull: 1000, maxEntries: MAX_ENTRIES };

/**
 * 套用一批進度，回傳 cursor 之後的異動。
 * @param {number} userId
 * @param {{cursor?:number, items?:Array<{path:string,p:number,l?:number,t:number}>}} payload
 */
function syncReadMap(userId, payload, now = Date.now()) {
  const d = db.getDb();
  const cursor = Math.max(0, Math.floor(Number(payload.cursor)) || 0);
  const items = (Array.isArray(payload.items) ? payload.items : []).slice(0, LIMITS.maxItems)
    .map(x => normalizeWire(x, now)).filter(Boolean);
  d.exec('BEGIN IMMEDIATE');
  try {
    const st = d.prepare('SELECT seq FROM read_map_state WHERE user_id = ?').get(userId);
    const start = st ? st.seq : 0;
    let seq = start;
    const get = d.prepare('SELECT pct AS p, line AS l, updated_at AS t FROM read_map WHERE user_id = ? AND path = ?');
    const put = d.prepare(`INSERT INTO read_map (user_id, path, pct, line, updated_at, seq) VALUES (?, ?, ?, ?, ?, ?)
      ON CONFLICT(user_id, path) DO UPDATE SET pct = excluded.pct, line = excluded.line, updated_at = excluded.updated_at, seq = excluded.seq`);
    for (const w of items) {
      const cur = get.get(userId, w.path);
      const next = join(cur, w);
      if (same(cur, next)) continue;
      put.run(userId, w.path, next.p, next.l, next.t, ++seq);
    }
    if (seq !== start) {
      d.prepare('INSERT INTO read_map_state (user_id, seq) VALUES (?, ?) ON CONFLICT(user_id) DO UPDATE SET seq = excluded.seq').run(userId, seq);
      const over = d.prepare('SELECT COUNT(*) AS n FROM read_map WHERE user_id = ?').get(userId).n - LIMITS.maxEntries;
      if (over > 0) {
        d.prepare(`DELETE FROM read_map WHERE user_id = ? AND path IN
          (SELECT path FROM read_map WHERE user_id = ? ORDER BY updated_at LIMIT ?)`).run(userId, userId, over);
      }
    }
    const rows = d.prepare('SELECT path, pct AS p, line AS l, updated_at AS t, seq FROM read_map WHERE user_id = ? AND seq > ? ORDER BY seq LIMIT ?')
      .all(userId, cursor, LIMITS.maxPull + 1);
    d.exec('COMMIT');
    const more = rows.length > LIMITS.maxPull;
    if (more) rows.pop();
    const out = { cursor: more ? rows[rows.length - 1].seq : seq, items: rows.map(r => ({ path: r.path, p: r.p, l: r.l, t: r.t })) };
    if (more) out.more = true;
    return out;
  } catch (err) {
    try { d.exec('ROLLBACK'); } catch (_) { /* 已經回復 */ }
    throw err;
  }
}

/** 給「匯出我的資料」。 */
function exportFor(userId) {
  return db.getDb().prepare('SELECT path, pct, line, updated_at FROM read_map WHERE user_id = ? ORDER BY updated_at DESC').all(userId).map(r => Object.assign({}, r));
}

module.exports = { syncReadMap, exportFor, LIMITS };
