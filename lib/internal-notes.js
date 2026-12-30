'use strict';
/**
 * @file lib/internal-notes.js — 內部測試文章的公開筆記（早期叫「共用註解」）
 *
 * 內測人員與管理員在內部文章上寫的註解，所有內測人員與管理員都看得到。和個人劃線、筆記
 * （highlights 表、只有自己看得到）完全分開：不同步到個人資料，也不從公開 API 送出。
 *
 * 身分由 lib/internal-library.js 先查過；這裡只管資料與「誰能改哪一則」：
 *   - 修改：只有寫的人；刪除：寫的人或管理員。
 *   - 移出內測人員或刪除帳號後，寫過的註解留著（帳號刪除的不顯示名字）。
 * 位置用「行號＋原文＋前後文」記（text-anchor.js），文章改過由前端找回原處；找不到仍列在清單裡。
 * 日誌只記註解編號，不記檔名與內容。
 */
const db = require('./db');

const LIMITS = Object.freeze({ body: 2000, quote: 1000, context: 40, perHour: 60, perFile: 1000 });
const HOUR = 3600 * 1000;

function cleanText(v) {
  return String(v == null ? '' : v).replace(/\r\n?/g, '\n').replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/g, '').trim();
}
const len = s => Array.from(s).length;
const int = v => (Number.isInteger(v) && v >= 0 && v < 1e8 ? v : null);

function checkBody(v) {
  const body = cleanText(v);
  if (!body) return { error: '請先寫筆記的內容', code: 'EMPTY' };
  if (len(body) > LIMITS.body) return { error: `筆記太長，最多 ${LIMITS.body} 字`, code: 'TOO_LONG' };
  return { body };
}

function toWire(row, user) {
  const mine = row.author_id != null && Number(row.author_id) === Number(user.id);
  return {
    id: Number(row.id), line: Number(row.line), off: Number(row.off), q: row.quote, pre: row.pre, suf: row.suf, body: row.body,
    author: row.author_id == null ? '' : (row.display_name || '未填名稱'),
    createdAt: Number(row.created_at), updatedAt: Number(row.updated_at), edited: Number(row.updated_at) > Number(row.created_at),
    mine, canDelete: mine || user.role === 'admin'
  };
}

const SELECT = 'SELECT n.*, u.display_name FROM internal_notes n LEFT JOIN users u ON u.id = n.author_id';
const getRow = id => db.getDb().prepare(`${SELECT} WHERE n.id = ?`).get(id);

function list(filePath, user) {
  return db.getDb().prepare(`${SELECT} WHERE n.path = ? ORDER BY n.line, n.off, n.id`).all(filePath).map(r => toWire(r, user));
}

/** 每篇幾則：{ 路徑: 則數 }。 */
function counts() {
  const out = {};
  for (const r of db.getDb().prepare('SELECT path, COUNT(*) AS n FROM internal_notes GROUP BY path').all()) out[r.path] = Number(r.n);
  return out;
}

/**
 * 文章換了資料夾：註解原本的檔不在了，而目前剛好只有一個同檔名的檔，就把註解接過去。
 * @param {string[]} paths 目前所有的內部文章
 */
function followMoves(paths) {
  if (!paths.length) return;
  const have = new Set(paths);
  const base = p => p.replace(/^internal:/, '').split('/').pop();
  const byName = new Map();
  for (const p of paths) byName.set(base(p), byName.has(base(p)) ? null : p);
  for (const old of Object.keys(counts())) {
    const target = have.has(old) ? null : byName.get(base(old));
    if (target) db.getDb().prepare('UPDATE internal_notes SET path = ? WHERE path = ?').run(target, old);
  }
}

function add(filePath, body, user, now = Date.now()) {
  const b = checkBody(body.body);
  if (b.error) return { status: 400, ...b };
  const quote = typeof body.q === 'string' ? body.q : '';
  const line = int(body.line);
  const off = int(body.off);
  if (!quote.trim() || line === null || off === null) return { status: 400, error: '請先選取文字', code: 'NO_QUOTE' };
  if (quote.length > LIMITS.quote) return { status: 400, error: `一次最多選 ${LIMITS.quote} 個字，請分段寫`, code: 'QUOTE_TOO_LONG' };
  const d = db.getDb();
  if (Number(d.prepare('SELECT COUNT(*) AS n FROM internal_notes WHERE author_id = ? AND created_at > ?').get(user.id, now - HOUR).n) >= LIMITS.perHour) {
    return { status: 429, error: '寫得太快了，請晚一點再寫', code: 'RATE_LIMITED' };
  }
  if (Number(d.prepare('SELECT COUNT(*) AS n FROM internal_notes WHERE path = ?').get(filePath).n) >= LIMITS.perFile) {
    return { status: 409, error: `這一篇的公開筆記已經有 ${LIMITS.perFile} 則，不能再加`, code: 'FULL' };
  }
  const r = d.prepare('INSERT INTO internal_notes (path, author_id, line, off, quote, pre, suf, body, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)')
    .run(filePath, user.id, line, off, quote, String(body.pre || '').slice(-LIMITS.context), String(body.suf || '').slice(0, LIMITS.context), b.body, now, now);
  return { status: 200, note: toWire(getRow(Number(r.lastInsertRowid)), user) };
}

function edit(id, body, user, now = Date.now()) {
  const row = getRow(id);
  if (!row) return { status: 404, error: '這則筆記已經被刪除', code: 'GONE' };
  if (row.author_id == null || Number(row.author_id) !== Number(user.id)) return { status: 403, error: '只有寫的人可以修改', code: 'NOT_AUTHOR' };
  const b = checkBody(body.body);
  if (b.error) return { status: 400, ...b };
  if (b.body !== row.body) db.getDb().prepare('UPDATE internal_notes SET body = ?, updated_at = ? WHERE id = ?').run(b.body, Math.max(now, Number(row.created_at) + 1), id);
  return { status: 200, note: toWire(getRow(id), user) };
}

function remove(id, user) {
  const row = getRow(id);
  if (!row) return { status: 200, removed: false };
  const mine = row.author_id != null && Number(row.author_id) === Number(user.id);
  if (!mine && user.role !== 'admin') return { status: 403, error: '只有寫的人或管理員可以刪除', code: 'NOT_AUTHOR' };
  db.getDb().prepare('DELETE FROM internal_notes WHERE id = ?').run(id);
  return { status: 200, removed: true, byAdmin: !mine };
}

/** 「匯出我的資料」用。 */
function exportFor(userId) {
  return db.getDb().prepare('SELECT path, line, quote, body, created_at, updated_at FROM internal_notes WHERE author_id = ? ORDER BY id').all(userId).map(r => Object.assign({}, r));
}

const isRoute = name => name === 'notes' || name.startsWith('notes/');

/** 路由 /api/internal/notes…；呼叫前已確認是內測人員或管理員。 */
async function handle(req, res, name, query, { user, resolve, sendJSON, guardMutation, readBody, log }) {
  const reply = ({ status, ...body }) => sendJSON(res, status, body);
  const noFile = () => sendJSON(res, 404, { error: '找不到這一篇內部文章', code: 'NO_FILE' });
  if (name === 'notes' && req.method === 'GET') {
    const file = resolve(query.path);
    return file ? sendJSON(res, 200, { notes: list(file.relPath, user), limits: { body: LIMITS.body, quote: LIMITS.quote } }) : noFile();
  }
  if (req.method !== 'POST' || !['notes', 'notes/edit', 'notes/delete'].includes(name)) return sendJSON(res, 404, { error: 'Not found' });
  if (!guardMutation(req, res)) return undefined;
  let body = null;
  try { body = JSON.parse(await readBody(req, 32 * 1024)); } catch (err) {
    if (err && err.status === 413) return sendJSON(res, 413, { error: '內容太長', code: 'TOO_LONG' });
  }
  if (!body || typeof body !== 'object' || Array.isArray(body)) return sendJSON(res, 400, { error: '資料格式錯誤', code: 'BAD_JSON' });
  if (name === 'notes') {
    const file = resolve(body.path);
    return file ? reply(add(file.relPath, body, user)) : noFile();
  }
  const id = int(body.id) || 0;
  if (name === 'notes/edit') return reply(edit(id, body, user));
  const r = remove(id, user);
  if (r.byAdmin) log(`Internal note ${id} deleted by an administrator`, req);
  return reply(r);
}

module.exports = { LIMITS, list, counts, followMoves, add, edit, remove, exportFor, isRoute, handle };
