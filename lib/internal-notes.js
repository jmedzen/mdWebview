'use strict';
/**
 * @file lib/internal-notes.js — 內部測試文章的公開筆記（早期叫「共用註解」）
 *
 * 內測人員與管理員在內部文章上寫的註解，所有內測人員與管理員都看得到。和個人劃線、筆記
 * （highlights 表、只有自己看得到）完全分開：不同步到個人資料，也不從公開 API 送出。
 *
 * 身分由 lib/internal-library.js 先查過；這裡只管資料與「誰能改哪一則」：
 *   - 修改：只有寫的人，要帶看到的版本（rev），別的裝置改過就回 409，不覆蓋；舊內容留最近 20 版。
 *   - 刪除：寫的人或管理員。先標記刪除，30 天內可復原，之後由每小時的維護清掉。
 *     自己刪的只有自己看得到；管理員刪的，寫的人與管理員都看得到，只有管理員能復原。
 *   - 改成「自己的」：直接清掉，不留在伺服器的已刪除清單裡。
 *   - 移出內測人員或刪除帳號後，寫過的註解留著（帳號刪除的不顯示名字）。
 * 名字（checkName）：一般人不能用「管理員」這類名稱，內測人員之間不能同名；管理員由系統另外標示。
 * 位置用「行號＋原文＋前後文」記（text-anchor.js），文章改過由前端找回原處；找不到仍列在清單裡。
 * 日誌只記註解編號，不記檔名與內容。
 */
const fs = require('fs');
const crypto = require('crypto');
const db = require('./db');
const { getClientIP } = require('./utils');
const { isPagePath, pageText } = require('./html-page');

const LIMITS = Object.freeze({ body: 2000, quote: 1000, context: 40, perHour: 60, perFile: 1000, versions: 20 });
const HOUR = 3600 * 1000;
const KEEP_DELETED_MS = 30 * 24 * HOUR;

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

// ── 名字 ──
/** 比對用：全形半形、大小寫、空白與看不見的字元都不算差別。 */
const nameKey = v => String(v || '').normalize('NFKC').toLowerCase().replace(/[\s\p{Cf}\p{P}\p{S}]/gu, '');
const RESERVED_RE = /管理[員员者]|站長|站长|版主|系統|系统|官方|^(?:admin|administrator|webmaster|root|system)$/u;

/** 這個名字能不能用；可以回 null。同名只在能讀內部文章的人之間比（管理員也算）。 */
function checkName(name, user) {
  if (user.role === 'admin') return null;
  const key = nameKey(name);
  if (!key) return { status: 400, error: '請填你的名字', code: 'INVALID_NAME', field: 'displayName' };
  if (RESERVED_RE.test(key)) return { status: 400, error: '這個名稱保留給網站管理員，請換一個', code: 'NAME_RESERVED', field: 'displayName' };
  if (!user.is_tester) return null;
  const taken = db.getDb().prepare("SELECT display_name FROM users WHERE id != ? AND status = 'active' AND (role = 'admin' OR is_tester = 1)").all(user.id).some(u => nameKey(u.display_name) === key);
  return taken ? { status: 409, error: '已經有人用這個名字，請換一個，免得大家分不清', code: 'NAME_TAKEN', field: 'displayName' } : null;
}

const isMine = (row, user) => row.author_id != null && Number(row.author_id) === Number(user.id);
const byAuthor = row => row.author_id != null && Number(row.deleted_by) === Number(row.author_id);

function toWire(row, user) {
  const mine = isMine(row, user);
  const out = {
    id: Number(row.id), rev: Number(row.rev), line: Number(row.line), off: Number(row.off), q: row.quote, pre: row.pre, suf: row.suf, body: row.body,
    author: row.author_id == null ? '' : (row.display_name || '未填名稱'), admin: row.role === 'admin',
    createdAt: Number(row.created_at), updatedAt: Number(row.updated_at), edited: Number(row.rev) > 1,
    mine, canDelete: mine || user.role === 'admin'
  };
  if (row.deleted_at != null) Object.assign(out, { deletedAt: Number(row.deleted_at), byAdmin: !byAuthor(row), canRestore: byAuthor(row) ? mine : user.role === 'admin' });
  return out;
}

const SELECT = 'SELECT n.*, u.display_name, u.role FROM internal_notes n LEFT JOIN users u ON u.id = n.author_id';
const getRow = id => db.getDb().prepare(`${SELECT} WHERE n.id = ?`).get(id);
const getLive = id => { const r = getRow(id); return r && r.deleted_at == null ? r : null; };

function list(filePath, user) {
  return db.getDb().prepare(`${SELECT} WHERE n.path = ? AND n.deleted_at IS NULL ORDER BY n.line, n.off, n.id`).all(filePath).map(r => toWire(r, user));
}

/** 還能復原、而且這個人看得到的已刪除筆記。 */
function listDeleted(filePath, user, now = Date.now()) {
  return db.getDb().prepare(`${SELECT} WHERE n.path = ? AND n.deleted_at > ? ORDER BY n.deleted_at DESC LIMIT 50`).all(filePath, now - KEEP_DELETED_MS)
    .filter(r => isMine(r, user) || (user.role === 'admin' && !byAuthor(r))).map(r => toWire(r, user));
}

/** 每篇幾則：{ 路徑: 則數 }。 */
function counts() {
  const out = {};
  for (const r of db.getDb().prepare('SELECT path, COUNT(*) AS n FROM internal_notes WHERE deleted_at IS NULL GROUP BY path').all()) out[r.path] = Number(r.n);
  return out;
}

// ── 文章換位置或改名 ──
const MIN_SURE_QUOTE = 8;
const bare = v => String(v || '').normalize('NFKC').replace(/[^\p{L}\p{N}]/gu, '');

/** 這篇的內容對不對得上這些筆記：至少一半找得到「前後文＋原文」，或找得到夠長的原文。 */
function contentFits(text, notes) {
  const hay = bare(text);
  const ok = notes.filter(n => {
    const q = bare(n.quote);
    return q && (hay.includes(bare(n.pre + n.quote + n.suf)) || (q.length >= MIN_SURE_QUOTE && hay.includes(q)));
  }).length;
  return ok > 0 && ok * 2 >= notes.length;
}

const hashOf = buf => crypto.createHash('sha256').update(buf).digest('hex');
const tried = new Map(); // 比過而不符的：「舊路徑」→ 當時所有檔案的樣子，檔案沒變就不重讀

const read = async f => { try { return await fs.promises.readFile(f.fullPath); } catch (_) { return null; } };
const remember = (f, hash) => db.getDb().prepare('INSERT INTO internal_note_files (path, size, mtime, hash) VALUES (?, ?, ?, ?) ON CONFLICT(path) DO UPDATE SET size = excluded.size, mtime = excluded.mtime, hash = excluded.hash').run(f.relPath, f.size, f.mtime, hash);

/** 剛寫了筆記：記下這個檔現在的樣子，之後改檔名才認得出來。 */
async function rememberFile(file) {
  try {
    const st = await fs.promises.stat(file.resolved);
    const f = { relPath: file.relPath, fullPath: file.resolved, size: st.size, mtime: st.mtimeMs };
    const was = db.getDb().prepare('SELECT size, mtime FROM internal_note_files WHERE path = ?').get(f.relPath);
    if (was && Number(was.size) === f.size && Number(was.mtime) === f.mtime) return;
    const buf = await read(f);
    if (buf) remember(f, hashOf(buf));
  } catch (_) { /* 下次讀目錄時會再記 */ }
}

/**
 * 有筆記的文章不在原位時，找出它搬到哪裡：
 *   1. 內容和原來完全相同的檔（改檔名、換資料夾都認得），剛好一個；
 *   2. 沒有的話，同檔名的檔剛好一個，而且筆記引用的原文找得到（搬家後又改過內容）。
 * 都不符就留著，由管理員在「全部筆記」裡指定。只比檔名會把「甲書/序」的筆記接到「乙書/序」。
 * @param {{relPath: string, fullPath: string, size: number, mtime: number}[]} files 目前所有的內部文章
 */
async function followMoves(files) {
  if (!files.length) return;
  const d = db.getDb();
  const have = new Map(files.map(f => [f.relPath, f]));
  const known = new Map(d.prepare('SELECT * FROM internal_note_files').all().map(r => [r.path, r]));
  const base = p => p.replace(/^internal:/, '').split('/').pop();
  let look = '';
  for (const { path: old } of d.prepare('SELECT DISTINCT path FROM internal_notes').all()) {
    const here = have.get(old);
    const was = known.get(old);
    if (here) {
      if (was && Number(was.size) === here.size && Number(was.mtime) === here.mtime) continue;
      const buf = await read(here);
      if (buf) remember(here, hashOf(buf));
      continue;
    }
    look = look || hashOf(files.map(f => `${f.relPath}|${f.size}|${f.mtime}`).join('\n'));
    if (tried.get(old) === look) continue;
    let target = null;
    if (was) {
      const same = [];
      for (const f of files) if (f.size === Number(was.size)) { const buf = await read(f); if (buf && hashOf(buf) === was.hash) same.push(f); }
      if (same.length === 1) target = same[0];
    }
    if (!target) {
      const named = files.filter(f => base(f.relPath) === base(old));
      const buf = named.length === 1 ? await read(named[0]) : null;
      const notes = buf && d.prepare('SELECT quote, pre, suf FROM internal_notes WHERE path = ? AND deleted_at IS NULL').all(old);
      if (buf && contentFits(isPagePath(named[0].relPath) ? pageText(buf.toString('utf8')) : buf.toString('utf8'), notes)) target = named[0];
    }
    if (target) { moveNotes(old, target.relPath); tried.delete(old); } else { if (tried.size > 1000) tried.clear(); tried.set(old, look); }
  }
}

/** 整篇的筆記改掛到另一篇；回傳幾則。 */
function moveNotes(from, to) {
  const d = db.getDb();
  d.prepare('DELETE FROM internal_note_files WHERE path = ?').run(from);
  return Number(d.prepare('UPDATE internal_notes SET path = ? WHERE path = ?').run(to, from).changes);
}

function add(filePath, body, user, now = Date.now()) {
  const b = checkBody(body.body);
  if (b.error) return { status: 400, ...b };
  const badName = checkName(user.display_name, user);
  if (badName) return badName;
  const quote = typeof body.q === 'string' ? body.q : '';
  const line = int(body.line);
  const off = int(body.off);
  if (!quote.trim() || line === null || off === null) return { status: 400, error: '請先選取文字', code: 'NO_QUOTE' };
  if (quote.length > LIMITS.quote) return { status: 400, error: `一次最多選 ${LIMITS.quote} 個字，請分段寫`, code: 'QUOTE_TOO_LONG' };
  const d = db.getDb();
  if (Number(d.prepare('SELECT COUNT(*) AS n FROM internal_notes WHERE author_id = ? AND created_at > ?').get(user.id, now - HOUR).n) >= LIMITS.perHour) {
    return { status: 429, error: '寫得太快了，請晚一點再寫', code: 'RATE_LIMITED' };
  }
  if (Number(d.prepare('SELECT COUNT(*) AS n FROM internal_notes WHERE path = ? AND deleted_at IS NULL').get(filePath).n) >= LIMITS.perFile) {
    return { status: 409, error: `這一篇的公開筆記已經有 ${LIMITS.perFile} 則，不能再加`, code: 'FULL' };
  }
  const r = d.prepare('INSERT INTO internal_notes (path, author_id, line, off, quote, pre, suf, body, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)')
    .run(filePath, user.id, line, off, quote, String(body.pre || '').slice(-LIMITS.context), String(body.suf || '').slice(0, LIMITS.context), b.body, now, now);
  return { status: 200, note: toWire(getRow(Number(r.lastInsertRowid)), user) };
}

function edit(id, body, user, now = Date.now()) {
  const row = getLive(id);
  if (!row) return { status: 404, error: '這則筆記已經被刪除', code: 'GONE' };
  if (!isMine(row, user)) return { status: 403, error: '只有寫的人可以修改', code: 'NOT_AUTHOR' };
  const b = checkBody(body.body);
  if (b.error) return { status: 400, ...b };
  if (b.body === row.body) return { status: 200, note: toWire(row, user) };
  if (int(body.rev) !== Number(row.rev)) return { status: 409, error: '這則筆記在別的地方改過了', code: 'CONFLICT', note: toWire(row, user) };
  db.tx(d => {
    d.prepare('INSERT INTO internal_note_versions (note_id, body, saved_at) VALUES (?, ?, ?)').run(id, row.body, row.updated_at);
    d.prepare('DELETE FROM internal_note_versions WHERE note_id = ? AND id NOT IN (SELECT id FROM internal_note_versions WHERE note_id = ? ORDER BY id DESC LIMIT ?)').run(id, id, LIMITS.versions);
    d.prepare('UPDATE internal_notes SET body = ?, rev = rev + 1, updated_at = ? WHERE id = ?').run(b.body, now, id);
  });
  return { status: 200, note: toWire(getRow(id), user) };
}

/** 改過的舊內容，新的在前；寫的人與管理員看得到。 */
function history(id, user) {
  const row = getLive(id);
  if (!row) return { status: 404, error: '這則筆記已經被刪除', code: 'GONE' };
  if (!isMine(row, user) && user.role !== 'admin') return { status: 403, error: '只有寫的人與管理員看得到', code: 'NOT_AUTHOR' };
  return { status: 200, versions: db.getDb().prepare('SELECT body, saved_at FROM internal_note_versions WHERE note_id = ? ORDER BY id DESC').all(id).map(v => ({ body: v.body, at: Number(v.saved_at) })) };
}

/** @param {{ withdraw?: boolean }} [opts] withdraw：改成「自己的」，不留已刪除的那一份 */
function remove(id, user, { withdraw = false, rev } = {}, now = Date.now()) {
  const row = getLive(id);
  if (!row) return { status: 200, removed: false };
  const mine = isMine(row, user);
  if (!mine && (withdraw || user.role !== 'admin')) return { status: 403, error: '只有寫的人或管理員可以刪除', code: 'NOT_AUTHOR' };
  if (withdraw && int(rev) !== Number(row.rev)) return { status: 409, error: '這則筆記在別的地方改過了', code: 'CONFLICT', note: toWire(row, user) };
  if (withdraw) db.getDb().prepare('DELETE FROM internal_notes WHERE id = ?').run(id);
  else db.getDb().prepare('UPDATE internal_notes SET deleted_at = ?, deleted_by = ? WHERE id = ?').run(now, user.id, id);
  return { status: 200, removed: true, byAdmin: !mine, authorId: row.author_id };
}

function restore(id, user) {
  const row = getRow(id);
  const gone = { status: 404, error: '這則筆記已經清掉，不能復原', code: 'GONE' };
  if (!row) return gone;
  if (row.deleted_at == null) return { status: 200, note: toWire(row, user) };
  const w = toWire(row, user);
  if (!w.canRestore) return w.mine ? { status: 403, error: '這則是管理員刪除的，請聯絡管理員', code: 'BY_ADMIN' } : gone;
  db.getDb().prepare('UPDATE internal_notes SET deleted_at = NULL, deleted_by = NULL WHERE id = ?').run(id);
  return { status: 200, note: toWire(getRow(id), user), restored: true, authorId: row.author_id };
}

/** 清掉刪除超過 30 天的（db.js 每小時的維護呼叫）。 */
function purge(d, now = Date.now()) {
  d.prepare('DELETE FROM internal_notes WHERE deleted_at < ?').run(now - KEEP_DELETED_MS);
  d.prepare('DELETE FROM internal_note_files WHERE path NOT IN (SELECT path FROM internal_notes)').run();
}

/** 「匯出我的資料」用。inner：現在能不能讀內部文章；不能的話只給自己寫的字，不給檔名與引用的原文。 */
function exportFor(userId, inner) {
  return db.getDb().prepare('SELECT path, line, quote, body, created_at, updated_at FROM internal_notes WHERE author_id = ? AND deleted_at IS NULL ORDER BY id').all(userId)
    .map(r => (inner ? Object.assign({}, r) : { body: r.body, created_at: r.created_at, updated_at: r.updated_at }));
}

const isRoute = name => name === 'notes' || name.startsWith('notes/');

/** 路由 /api/internal/notes…；呼叫前已確認是內測人員或管理員。 */
async function handle(req, res, name, query, { user, resolve, sendJSON, guardMutation, readBody, log }) {
  const reply = ({ status, ...body }) => sendJSON(res, status, body);
  const noFile = () => sendJSON(res, 404, { error: '找不到這一篇內部文章', code: 'NO_FILE' });
  if (name === 'notes' && req.method === 'GET') {
    const file = resolve(query.path);
    return file ? sendJSON(res, 200, { notes: list(file.relPath, user), deleted: listDeleted(file.relPath, user), limits: { body: LIMITS.body, quote: LIMITS.quote } }) : noFile();
  }
  if (name === 'notes/history' && req.method === 'GET') return reply(history(int(Number(query.id)) || 0, user));
  if (req.method !== 'POST' || !['notes', 'notes/edit', 'notes/delete', 'notes/restore'].includes(name)) return sendJSON(res, 404, { error: 'Not found' });
  if (!guardMutation(req, res)) return undefined;
  let body = null;
  try { body = JSON.parse(await readBody(req, 32 * 1024)); } catch (err) {
    if (err && err.status === 413) return sendJSON(res, 413, { error: '內容太長', code: 'TOO_LONG' });
  }
  if (!body || typeof body !== 'object' || Array.isArray(body)) return sendJSON(res, 400, { error: '資料格式錯誤', code: 'BAD_JSON' });
  if (name === 'notes') {
    const file = resolve(body.path);
    if (!file) return noFile();
    const added = add(file.relPath, body, user);
    if (added.status === 200) await rememberFile(file);
    return reply(added);
  }
  const id = int(body.id) || 0;
  if (name === 'notes/edit') return reply(edit(id, body, user));
  // 管理員動到別人的筆記：記進後台的稽核紀錄（只記編號，不記內容與檔名）
  const audit = (event, r) => {
    if (r.authorId != null && Number(r.authorId) === Number(user.id)) return;
    db.logEvent(event, { userId: r.authorId, actorId: user.id, ip: getClientIP(req), detail: `note ${id}` });
    log(`${event} ${id}`, req);
  };
  if (name === 'notes/restore') {
    const { authorId, restored, ...r } = restore(id, user);
    if (restored) audit('admin_note_restore', { authorId });
    return reply(r);
  }
  const { authorId, ...r } = remove(id, user, { withdraw: body.withdraw === true, rev: body.rev });
  if (r.byAdmin) audit('admin_note_delete', { authorId });
  return reply(r);
}

module.exports = { LIMITS, KEEP_DELETED_MS, checkName, contentFits, list, listDeleted, counts, followMoves, moveNotes, add, edit, history, remove, restore, purge, exportFor, isRoute, handle };
