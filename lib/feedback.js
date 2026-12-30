/**
 * 讀者意見回饋（建議／問題回報）。
 *
 * 只有登入的使用者能送（POST /api/me/feedback，經 accounts.handle 的 session 檢查）；
 * 管理員在後台「讀者回饋」頁看清單、標記已處理、刪除（/api/admin/feedback…）。
 * 資料放在帳號資料庫的 feedback 表（lib/db.js v9）；帳號刪除時一併刪除。
 *
 * 限制：內文 5–2000 字；每位使用者每小時 5 則、每天 20 則；總數超過 5000 則時刪最舊的已處理。
 * 站長可以回覆：存回覆時一併標成已處理；讀者在偏好設定「意見回饋」看到自己送過的與回覆，
 * 還沒看過的回覆數放在 /api/me 的 feedbackReplies（登入後提示一次）。
 * 不寄信通知站長（後台導覽燈號會顯示未處理數）。
 */
'use strict';

const db = require('./db');

// 延遲取得：logger 會啟動工作執行緒，單獨載入這個檔案時不需要
const log = (msg, req) => require('./logger').Logger.info('Feedback', msg, req);

const KINDS = ['idea', 'bug'];
const KIND_LABELS = { idea: '建議', bug: '問題回報' };
const LIMITS = Object.freeze({
  messageMin: 5,
  messageMax: 2000,
  pageMax: 500,
  versionMax: 40,
  uaMax: 300,
  perHour: 5,
  perDay: 20,
  keep: 5000,
  bodyMax: 16 * 1024
});
const HOUR = 3600 * 1000;
const DAY = 24 * HOUR;

/** 去掉控制字元（保留換行與 Tab），統一換行，頭尾去空白。 */
function cleanText(v) {
  return String(v == null ? '' : v)
    .replace(/\r\n?/g, '\n')
    .replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/g, '')
    .trim();
}

/** 只收站內路徑（/ 開頭），去掉協定與網域；太長就截斷。 */
function cleanPage(v) {
  let s = cleanText(v).replace(/\s+/g, '');
  if (!s) return '';
  try {
    if (/^https?:\/\//i.test(s)) { const u = new URL(s); s = u.pathname + u.search + u.hash; }
  } catch (_) { return ''; }
  // 瀏覽器把 \\ 當成 /：「/\\別的網站」會連到站外，所以含反斜線一律不收
  if (!s.startsWith('/') || s.startsWith('//') || s.includes('\\')) return '';
  return s.slice(0, LIMITS.pageMax);
}

/**
 * 檢查並整理送來的內容。成功回傳 { value }，失敗回傳 { error, code }。純函式，測試用。
 * @param {any} body { kind, message, page, version }
 * @param {{ua?:string}} [meta]
 */
function validate(body, meta = {}) {
  if (!body || typeof body !== 'object' || Array.isArray(body)) return { error: '資料格式錯誤', code: 'BAD_JSON' };
  const kind = KINDS.includes(body.kind) ? body.kind : null;
  if (!kind) return { error: '請選擇「建議」或「問題回報」', code: 'BAD_KIND' };
  const message = cleanText(body.message);
  const len = Array.from(message).length;
  if (len < LIMITS.messageMin) return { error: `內容太短，請至少寫 ${LIMITS.messageMin} 個字`, code: 'TOO_SHORT' };
  if (len > LIMITS.messageMax) return { error: `內容太長，最多 ${LIMITS.messageMax} 字`, code: 'TOO_LONG' };
  return {
    value: {
      kind,
      message,
      page: cleanPage(body.page),
      version: cleanText(body.version).replace(/[^\w.\-+]/g, '').slice(0, LIMITS.versionMax),
      ua: cleanText(meta.ua).slice(0, LIMITS.uaMax)
    }
  };
}

/** 這位使用者還要等幾秒才能再送；0 = 可以送。 */
function retryAfter(userId, now = Date.now()) {
  const d = db.getDb();
  const windows = [[HOUR, LIMITS.perHour], [DAY, LIMITS.perDay]];
  let wait = 0;
  for (const [span, max] of windows) {
    const rows = d.prepare('SELECT created_at FROM feedback WHERE user_id = ? AND created_at > ? ORDER BY created_at DESC LIMIT ?')
      .all(userId, now - span, max);
    if (rows.length >= max) {
      const oldest = Number(rows[rows.length - 1].created_at);
      wait = Math.max(wait, Math.ceil((oldest + span - now) / 1000));
    }
  }
  return Math.max(0, wait);
}

/** 存一則回饋；回傳新 id。超過總數上限時刪最舊的已處理（都沒處理就刪最舊的）。 */
function insert(userId, v, now = Date.now()) {
  const d = db.getDb();
  const r = d.prepare('INSERT INTO feedback (user_id, kind, message, page, app_version, ua, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)')
    .run(userId, v.kind, v.message, v.page, v.version, v.ua, now);
  const total = Number(d.prepare('SELECT COUNT(*) AS n FROM feedback').get().n) || 0;
  if (total > LIMITS.keep) {
    const extra = total - LIMITS.keep;
    d.prepare('DELETE FROM feedback WHERE id IN (SELECT id FROM feedback ORDER BY handled_at IS NULL, created_at ASC LIMIT ?)').run(extra);
  }
  return Number(r.lastInsertRowid);
}

function counts() {
  const row = db.getDb().prepare(`SELECT
      COUNT(*) AS total,
      SUM(CASE WHEN handled_at IS NULL THEN 1 ELSE 0 END) AS open,
      SUM(CASE WHEN handled_at IS NULL AND kind = 'bug' THEN 1 ELSE 0 END) AS openBugs
    FROM feedback`).get();
  const total = Number(row.total) || 0;
  const open = Number(row.open) || 0;
  return { total, open, handled: total - open, openBugs: Number(row.openBugs) || 0 };
}

/** 後台清單：status = open（預設）／handled／all。 */
function list({ status = 'open', limit = 200 } = {}) {
  const where = status === 'handled' ? 'WHERE f.handled_at IS NOT NULL' : status === 'all' ? '' : 'WHERE f.handled_at IS NULL';
  const n = Math.min(500, Math.max(1, parseInt(limit, 10) || 200));
  const rows = db.getDb().prepare(`SELECT f.id, f.user_id, f.kind, f.message, f.page, f.app_version, f.ua, f.created_at, f.handled_at, f.reply, f.replied_at,
      u.display_name, u.email, u.username, h.display_name AS handled_by_name
    FROM feedback f
    LEFT JOIN users u ON u.id = f.user_id
    LEFT JOIN users h ON h.id = f.handled_by
    ${where}
    ORDER BY f.created_at DESC LIMIT ?`).all(n);
  return {
    items: rows.map(r => ({
      id: Number(r.id),
      kind: r.kind,
      message: r.message,
      page: r.page || '',
      version: r.app_version || '',
      ua: r.ua || '',
      createdAt: Number(r.created_at),
      handledAt: r.handled_at == null ? null : Number(r.handled_at),
      handledBy: r.handled_by_name || '',
      reply: r.reply || '',
      repliedAt: r.replied_at == null ? null : Number(r.replied_at),
      user: r.user_id == null ? null : { id: Number(r.user_id), name: r.display_name || r.username || '', email: r.email || '' }
    })),
    counts: counts()
  };
}

function setHandled(id, handled, adminId, now = Date.now()) {
  const r = db.getDb().prepare('UPDATE feedback SET handled_at = ?, handled_by = ? WHERE id = ?')
    .run(handled ? now : null, handled ? adminId : null, id);
  return r.changes > 0;
}

/** 站長的回覆；空的＝收回。改過內容，讀者會再看到一次提示。 */
function setReply(id, text, adminId, now = Date.now()) {
  const d = db.getDb();
  if (!text) return d.prepare('UPDATE feedback SET reply = NULL, replied_at = NULL, replied_by = NULL, reply_seen_at = NULL WHERE id = ?').run(id).changes > 0;
  return d.prepare('UPDATE feedback SET reply = ?, replied_at = ?, replied_by = ?, reply_seen_at = NULL, handled_at = COALESCE(handled_at, ?), handled_by = COALESCE(handled_by, ?) WHERE id = ?')
    .run(text, now, adminId, now, adminId, id).changes > 0;
}

/** 這位讀者送過的（最近 50 則），含站長的回覆。 */
function mine(userId) {
  return db.getDb().prepare('SELECT id, kind, message, created_at, handled_at, reply, replied_at, reply_seen_at FROM feedback WHERE user_id = ? ORDER BY created_at DESC LIMIT 50').all(userId)
    .map(r => ({
      id: Number(r.id), kind: r.kind, message: r.message, createdAt: Number(r.created_at), handled: r.handled_at != null,
      reply: r.reply || '', repliedAt: r.replied_at == null ? null : Number(r.replied_at), isNew: r.reply != null && r.reply_seen_at == null
    }));
}
const unseenReplies = userId => Number(db.getDb().prepare('SELECT COUNT(*) AS n FROM feedback WHERE user_id = ? AND reply IS NOT NULL AND reply_seen_at IS NULL').get(userId).n);
function markSeen(userId, now = Date.now()) {
  db.getDb().prepare('UPDATE feedback SET reply_seen_at = ? WHERE user_id = ? AND reply IS NOT NULL AND reply_seen_at IS NULL').run(now, userId);
}

function remove(id) {
  return db.getDb().prepare('DELETE FROM feedback WHERE id = ?').run(id).changes > 0;
}

/** 匯出個人資料用：這位使用者送過的回饋。 */
function exportFor(userId) {
  return db.getDb().prepare('SELECT kind, message, page, created_at, handled_at, reply, replied_at FROM feedback WHERE user_id = ? ORDER BY created_at').all(userId)
    .map(r => Object.assign({}, r));
}

async function readJson(req, readBody) {
  try {
    const raw = await readBody(req, LIMITS.bodyMax);
    return { body: raw ? JSON.parse(raw) : {} };
  } catch (err) {
    if (err && err.status === 413) return { status: 413, error: '內容太大', code: 'TOO_LARGE' };
    return { status: 400, error: '資料格式錯誤', code: 'BAD_JSON' };
  }
}

/**
 * POST /api/me/feedback（已通過 session 與同源檢查）。
 * @param {{readBody:Function, json:Function}} io  accounts.js 的工具
 */
async function handleSubmit(req, res, s, io) {
  const { json } = io;
  if (s.user.status && s.user.status !== 'active') return json(res, 403, { error: '這個帳號已停用', code: 'DISABLED' });
  const wait = retryAfter(s.user.id);
  if (wait) {
    res.setHeader('Retry-After', String(wait));
    const mins = Math.max(1, Math.ceil(wait / 60));
    return json(res, 429, { error: `送出太頻繁，請 ${mins} 分鐘後再試`, code: 'RATE_LIMITED', retryAfter: wait });
  }
  const parsed = await readJson(req, io.readBody);
  if (parsed.error) return json(res, parsed.status, { error: parsed.error, code: parsed.code });
  const v = validate(parsed.body, { ua: req.headers['user-agent'] || '' });
  if (v.error) return json(res, 400, { error: v.error, code: v.code });
  const id = insert(s.user.id, v.value);
  log(`Feedback #${id} received (${v.value.kind}) from account id ${s.user.id}`, req);
  return json(res, 200, { ok: true, id });
}

/**
 * 後台路由：GET /api/admin/feedback?status=、POST /api/admin/feedback/:id {handled}、DELETE /api/admin/feedback/:id。
 * 已通過管理員檢查。處理了回傳 true。
 */
async function handleAdmin(req, res, admin, pathname, query, io) {
  const { json } = io;
  const method = req.method;
  if (pathname === '/api/admin/feedback' && method === 'GET') {
    const status = ['open', 'handled', 'all'].includes(query.status) ? query.status : 'open';
    json(res, 200, list({ status, limit: query.limit }));
    return true;
  }
  const m = pathname.match(/^\/api\/admin\/feedback\/(\d+)$/);
  if (m) {
    const id = parseInt(m[1], 10);
    if (method === 'DELETE') {
      if (!remove(id)) json(res, 404, { error: '找不到這則回饋', code: 'NOT_FOUND' });
      else { log(`Feedback #${id} deleted by admin id ${admin.id}`, req); json(res, 200, { ok: true, counts: counts() }); }
      return true;
    }
    if (method === 'POST') {
      const parsed = await readJson(req, io.readBody);
      if (parsed.error) { json(res, parsed.status, { error: parsed.error, code: parsed.code }); return true; }
      if (parsed.body && typeof parsed.body.reply === 'string') {
        const text = cleanText(parsed.body.reply);
        if (Array.from(text).length > LIMITS.messageMax) { json(res, 400, { error: `回覆太長，最多 ${LIMITS.messageMax} 字`, code: 'TOO_LONG' }); return true; }
        if (!setReply(id, text, admin.id)) json(res, 404, { error: '找不到這則回饋', code: 'NOT_FOUND' });
        else { log(`Feedback #${id} reply ${text ? 'saved' : 'removed'} by admin id ${admin.id}`, req); json(res, 200, { ok: true, counts: counts() }); }
        return true;
      }
      const handled = !!(parsed.body && parsed.body.handled);
      if (!setHandled(id, handled, admin.id)) json(res, 404, { error: '找不到這則回饋', code: 'NOT_FOUND' });
      else { log(`Feedback #${id} marked ${handled ? 'handled' : 'open'} by admin id ${admin.id}`, req); json(res, 200, { ok: true, counts: counts() }); }
      return true;
    }
  }
  json(res, 405, { error: 'Method Not Allowed' });
  return true;
}

module.exports = { KINDS, KIND_LABELS, LIMITS, validate, cleanPage, retryAfter, insert, list, counts, setHandled, setReply, mine, unseenReplies, markSeen, remove, exportFor, handleSubmit, handleAdmin };
