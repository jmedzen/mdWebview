/**
 * 書籤與閱讀歷程的伺服器端同步（POST /api/me/sync）。
 *
 * 規則見 library-sync.js：以路徑為 key、時間戳大者勝、刪除留墓碑。
 * 每次寫入都會取得該使用者遞增的 seq；裝置帶上次收到的 cursor（seq），
 * 伺服器回傳 seq 之後的異動，因此不受裝置時鐘影響。異動很多時（例如新裝置第一次登入）
 * 每次最多回傳 LIMITS.maxPullRows 筆（三種合計、依 seq 排序），回應帶 more: true，
 * cursor 停在這一頁的最後一筆，裝置接著再要下一頁。
 */
'use strict';

const db = require('./db');
const sync = require('../library-sync');
const hl = require('../highlights');

const { LIMITS } = sync;

function maxSeq(d, userId) {
  const a = d.prepare('SELECT COALESCE(MAX(seq), 0) AS m FROM bookmarks WHERE user_id = ?').get(userId).m;
  const b = d.prepare('SELECT COALESCE(MAX(seq), 0) AS m FROM read_progress WHERE user_id = ?').get(userId).m;
  const c = d.prepare('SELECT COALESCE(MAX(seq), 0) AS m FROM highlights WHERE user_id = ?').get(userId).m;
  return Math.max(a, b, c);
}

function toWireBookmark(r) {
  const w = { path: r.path, title: r.title || '', updatedAt: r.deleted_at || r.updated_at,
    pct: r.position == null ? null : Math.round(r.position), line: r.line || null };
  if (r.anchor && !r.deleted_at) {
    try { const a = sync.cleanAnchor(JSON.parse(r.anchor)); if (a) w.a = a; } catch (_) { /* 壞資料略過 */ }
  }
  if (r.deleted_at) w.deleted = true;
  return w;
}

function toWireHistory(r) {
  const w = { path: r.path, title: r.title || '', updatedAt: r.deleted_at || r.updated_at, pct: Math.round(r.position), line: r.line || null };
  if (r.deleted_at) w.deleted = true;
  return w;
}

function toWireHighlight(r) {
  if (r.deleted_at) return { id: r.id, path: r.path, updatedAt: r.deleted_at, deleted: true };
  let data = {};
  try { data = JSON.parse(r.data || '{}') || {}; } catch (_) { data = {}; }
  const w = { id: r.id, path: r.path, updatedAt: r.updated_at, line: data.line || 1, off: data.off || 0,
    q: data.q || '', pre: data.pre || '', suf: data.suf || '', c: data.c || hl.COLORS[0] };
  if (r.note_at) { w.n = r.note || ''; w.nAt = r.note_at; }
  if (r.review_at && r.review) {
    let rv = null;
    try { rv = hl.cleanReview(JSON.parse(r.review)); } catch (_) { rv = null; }
    if (rv) { w.rv = rv; w.rvAt = r.review_at; }
  }
  return w;
}

/**
 * 套用一批異動並回傳 cursor 之後的所有異動。
 * @param {number} userId
 * @param {{cursor?:number, pageSize?:number, bookmarks?:Array, history?:Array, highlights?:Array}} payload
 * @param {number} [now]
 */
/** opts.inner：這個帳號現在能讀內部測試文章；不能讀時 `internal:` 的資料照存、但不回傳（檔名與劃線的字都是內部內容）。 */
function syncLibrary(userId, payload, now = Date.now(), opts = {}) {
  const inner = opts.inner === true;
  const visible = r => inner || !String(r.path || '').startsWith('internal:');
  const d = db.getDb();
  const cursor = Math.max(0, Math.floor(Number(payload && payload.cursor)) || 0);
  const inB = (Array.isArray(payload && payload.bookmarks) ? payload.bookmarks : []).slice(0, LIMITS.maxItemsPerRequest)
    .map(x => sync.normalizeWireItem(x, 'bookmark', now)).filter(Boolean);
  const inH = (Array.isArray(payload && payload.history) ? payload.history : []).slice(0, LIMITS.maxItemsPerRequest)
    .map(x => sync.normalizeWireItem(x, 'history', now)).filter(Boolean);
  const inL = (Array.isArray(payload && payload.highlights) ? payload.highlights : []).slice(0, hl.LIMITS.maxPerRequest)
    .map(x => hl.normalizeWire(x, now)).filter(Boolean);

  let rejected = 0;
  d.exec('BEGIN IMMEDIATE');
  try {
    let seq = maxSeq(d, userId);

    const getB = d.prepare('SELECT updated_at, deleted_at FROM bookmarks WHERE user_id = ? AND path = ?');
    const putB = d.prepare(`INSERT INTO bookmarks (user_id, path, anchor, title, position, line, updated_at, deleted_at, seq) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
      ON CONFLICT(user_id, path) DO UPDATE SET anchor = excluded.anchor, title = excluded.title, position = excluded.position, line = excluded.line, updated_at = excluded.updated_at, deleted_at = excluded.deleted_at, seq = excluded.seq`);
    let liveB = d.prepare('SELECT COUNT(*) AS n FROM bookmarks WHERE user_id = ? AND deleted_at IS NULL').get(userId).n;
    let rowsB = d.prepare('SELECT COUNT(*) AS n FROM bookmarks WHERE user_id = ?').get(userId).n;
    for (const w of inB) {
      const cur = getB.get(userId, w.path);
      const curTs = cur ? Math.max(cur.updated_at, cur.deleted_at || 0) : 0;
      if (w.updatedAt <= curTs) continue;
      const wasLive = !!cur && !cur.deleted_at;
      if (!w.deleted && !wasLive && liveB >= LIMITS.maxBookmarks) { rejected++; continue; }
      // 總列數（含墓碑）也有上限：全新的路徑超過就不收，否則可以用一堆「刪除」撐大資料庫。
      if (!cur && rowsB >= LIMITS.maxBookmarkRows) { rejected++; continue; }
      if (!cur) rowsB++;
      if (!w.deleted && !wasLive) liveB++;
      if (w.deleted && wasLive) liveB--;
      putB.run(userId, w.path, w.deleted || !w.a ? null : JSON.stringify(w.a), w.title, w.pct, w.line, w.deleted ? (cur ? cur.updated_at : w.updatedAt) : w.updatedAt, w.deleted ? w.updatedAt : null, ++seq);
    }

    const getH = d.prepare('SELECT updated_at, deleted_at FROM read_progress WHERE user_id = ? AND path = ?');
    const putH = d.prepare(`INSERT INTO read_progress (user_id, path, position, heading, title, line, updated_at, deleted_at, seq) VALUES (?, ?, ?, NULL, ?, ?, ?, ?, ?)
      ON CONFLICT(user_id, path) DO UPDATE SET position = excluded.position, title = excluded.title, line = excluded.line,
        updated_at = excluded.updated_at, deleted_at = excluded.deleted_at, seq = excluded.seq`);
    let rowsH = d.prepare('SELECT COUNT(*) AS n FROM read_progress WHERE user_id = ?').get(userId).n;
    for (const w of inH) {
      const cur = getH.get(userId, w.path);
      const curTs = cur ? Math.max(cur.updated_at, cur.deleted_at || 0) : 0;
      if (w.updatedAt <= curTs) continue;
      // 新的墓碑列超過總列數上限就不收；有效的歷程照收，事後會被修剪到 maxHistory 筆。
      if (!cur) {
        if (w.deleted && rowsH >= LIMITS.maxHistoryRows) { rejected++; continue; }
        rowsH++;
      }
      putH.run(userId, w.path, w.pct == null ? 0 : w.pct, w.title, w.line, w.deleted ? (cur ? cur.updated_at : w.updatedAt) : w.updatedAt, w.deleted ? w.updatedAt : null, ++seq);
    }

    const getL = d.prepare('SELECT updated_at, deleted_at, note, note_at, review, review_at FROM highlights WHERE user_id = ? AND id = ?');
    const putL = d.prepare(`INSERT INTO highlights (user_id, id, path, data, updated_at, deleted_at, seq, note, note_at, review, review_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      ON CONFLICT(user_id, id) DO UPDATE SET path = excluded.path, data = excluded.data, updated_at = excluded.updated_at,
        deleted_at = excluded.deleted_at, seq = excluded.seq, note = excluded.note, note_at = excluded.note_at,
        review = excluded.review, review_at = excluded.review_at`);
    const putNote = d.prepare('UPDATE highlights SET note = ?, note_at = ?, seq = ? WHERE user_id = ? AND id = ?');
    const putReview = d.prepare('UPDATE highlights SET review = ?, review_at = ?, seq = ? WHERE user_id = ? AND id = ?');
    /** 這筆異動的複習排程較新才收。回傳要寫入的 { review, reviewAt }，不收時回傳 null。 */
    const acceptReview = (w, curAt) => {
      if (!w.rv) return null;
      if (curAt && w.rvAt <= curAt) return null;
      return { review: JSON.stringify(w.rv), reviewAt: w.rvAt };
    };
    // 筆記合計字數（以字元計）：超過 maxNotesTotal 的新筆記不收，舊筆記保留
    let notesTotal = 0;
    for (const r of d.prepare("SELECT note FROM highlights WHERE user_id = ? AND deleted_at IS NULL AND note IS NOT NULL AND note <> ''").all(userId)) {
      notesTotal += hl.noteLength(r.note);
    }
    /** 這筆異動的筆記能不能收：nAt 要較新，且合計字數不超過上限。回傳要寫入的 { note, noteAt }，不收時回傳 null。 */
    const acceptNote = (w, cur) => {
      if (typeof w.n !== 'string') return null;
      if (cur && cur.note_at && w.nAt <= cur.note_at) return null;
      const before = cur && !cur.deleted_at ? hl.noteLength(cur.note) : 0;
      const after = hl.noteLength(w.n);
      if (after > before && notesTotal - before + after > hl.LIMITS.maxNotesTotal) { rejected++; return null; }
      notesTotal += after - before;
      return { note: w.n, noteAt: w.nAt };
    };
    let liveL = d.prepare('SELECT COUNT(*) AS n FROM highlights WHERE user_id = ? AND deleted_at IS NULL').get(userId).n;
    let rowsL = d.prepare('SELECT COUNT(*) AS n FROM highlights WHERE user_id = ?').get(userId).n;
    for (const w of inL) {
      const cur = getL.get(userId, w.id);
      const curTs = cur ? Math.max(cur.updated_at, cur.deleted_at || 0) : 0;
      if (w.updatedAt <= curTs) {
        // 劃線本身較舊（例如另一台裝置剛改過色），但筆記可能是新的：只更新筆記
        if (!w.deleted && cur && !cur.deleted_at) {
          const nn = acceptNote(w, cur);
          if (nn) putNote.run(nn.note, nn.noteAt, ++seq, userId, w.id);
          const rr = acceptReview(w, cur.review_at);
          if (rr) putReview.run(rr.review, rr.reviewAt, ++seq, userId, w.id);
        }
        continue;
      }
      const wasLive = !!cur && !cur.deleted_at;
      if (!w.deleted && !wasLive && liveL >= hl.LIMITS.maxHighlights) { rejected++; continue; }
      // 總列數（含墓碑）也有上限：全新的 id 超過就不收，否則可以用一堆「刪除」撐大資料庫。
      if (!cur && rowsL >= hl.LIMITS.maxHighlightRows) { rejected++; continue; }
      if (!cur) rowsL++;
      if (!w.deleted && !wasLive) liveL++;
      if (w.deleted && wasLive) liveL--;
      const data = w.deleted ? null : JSON.stringify({ line: w.line, off: w.off, q: w.q, pre: w.pre, suf: w.suf, c: w.c });
      // 筆記：刪除劃線就連筆記一起刪；否則較新的筆記才寫入，沒帶筆記或筆記較舊就保留原本的
      let note = cur && !cur.deleted_at ? cur.note : null;
      let noteAt = cur ? cur.note_at : null;
      if (w.deleted) {
        if (wasLive) notesTotal -= hl.noteLength(cur.note);
        note = null; noteAt = null;
      } else {
        if (cur && cur.deleted_at) { note = null; noteAt = null; }
        const nn = acceptNote(w, note == null && noteAt == null ? null : { note, note_at: noteAt, deleted_at: null });
        if (nn) { note = nn.note; noteAt = nn.noteAt; }
      }
      // 複習排程：規則同筆記（刪除劃線就一起清掉；較新的才寫入）
      let review = cur && !cur.deleted_at ? cur.review : null;
      let reviewAt = cur && !cur.deleted_at ? cur.review_at : null;
      if (w.deleted) { review = null; reviewAt = null; }
      else {
        const rr = acceptReview(w, reviewAt);
        if (rr) { review = rr.review; reviewAt = rr.reviewAt; }
      }
      putL.run(userId, w.id, w.path, data, w.deleted ? (cur ? cur.updated_at : w.updatedAt) : w.updatedAt, w.deleted ? w.updatedAt : null, ++seq, note, noteAt, review, reviewAt);
    }

    // 歷程只留最近 maxHistory 筆有效紀錄（其餘直接刪除，不留墓碑：本來就是會被擠掉的舊資料）。
    d.prepare(`DELETE FROM read_progress WHERE user_id = ? AND deleted_at IS NULL AND path NOT IN
      (SELECT path FROM read_progress WHERE user_id = ? AND deleted_at IS NULL ORDER BY updated_at DESC LIMIT ?)`)
      .run(userId, userId, LIMITS.maxHistory);
    // 過舊的墓碑清掉。
    const cutoff = now - LIMITS.tombstoneTtlMs;
    d.prepare('DELETE FROM bookmarks WHERE user_id = ? AND deleted_at IS NOT NULL AND deleted_at < ?').run(userId, cutoff);
    d.prepare('DELETE FROM read_progress WHERE user_id = ? AND deleted_at IS NOT NULL AND deleted_at < ?').run(userId, cutoff);
    d.prepare('DELETE FROM highlights WHERE user_id = ? AND deleted_at IS NOT NULL AND deleted_at < ?').run(userId, cutoff);

    // 回傳 cursor 之後的異動：三種合計最多 page 筆（依 seq）。每種各多取一筆就知道後面還有沒有。
    const page = Math.max(1, Math.floor(Number(payload && payload.pageSize)) || LIMITS.maxPullRows);
    const lim = Math.min(page, LIMITS.maxPullRows) + 1;
    const pgB = d.prepare('SELECT path, anchor, title, position, line, updated_at, deleted_at, seq FROM bookmarks WHERE user_id = ? AND seq > ? ORDER BY seq LIMIT ?').all(userId, cursor, lim);
    const pgH = d.prepare('SELECT path, title, position, line, updated_at, deleted_at, seq FROM read_progress WHERE user_id = ? AND seq > ? ORDER BY seq LIMIT ?').all(userId, cursor, lim);
    const pgL = d.prepare('SELECT id, path, data, updated_at, deleted_at, seq, note, note_at, review, review_at FROM highlights WHERE user_id = ? AND seq > ? ORDER BY seq LIMIT ?').all(userId, cursor, lim);
    const seqs = pgB.map(r => r.seq).concat(pgH.map(r => r.seq), pgL.map(r => r.seq)).sort((a, b) => a - b);
    const more = seqs.length >= lim;
    const upTo = more ? seqs[lim - 2] : seq;
    const outB = pgB.filter(r => r.seq <= upTo && visible(r)).map(toWireBookmark);
    const outH = pgH.filter(r => r.seq <= upTo && visible(r)).map(toWireHistory);
    const outL = pgL.filter(r => r.seq <= upTo && visible(r)).map(toWireHighlight);
    d.exec('COMMIT');
    const out = { cursor: upTo, bookmarks: outB, history: outH, highlights: outL, rejected, serverTime: now, inner };
    if (more) out.more = true;
    return out;
  } catch (err) {
    try { d.exec('ROLLBACK'); } catch (_) {}
    throw err;
  }
}

module.exports = { syncLibrary };
