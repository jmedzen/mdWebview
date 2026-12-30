/**
 * @file lib/db.js — 帳號資料庫（node:sqlite）
 *
 * 所有 SQL 都集中在這個檔案：帳號、第三方登入綁定、信件 token、邀請碼、
 * session、稽核紀錄與帳號相關設定。其他模組只呼叫這裡匯出的函式，將來若要
 * 換成 PostgreSQL 也只需要改這一層。
 *
 * - 只在 web 模式開啟；單機 App 模式不建立 users.db。
 * - 路徑：USERS_DB_PATH，預設與 config.json 同一個目錄（Docker 為 /data/users.db）。
 *   在 `node --test` 底下預設改用記憶體資料庫，測試互不干擾也不弄髒工作目錄。
 * - 結構版本記在 PRAGMA user_version，啟動時依序補跑缺少的遷移（單一交易，
 *   失敗即回滾並丟出錯誤）。遷移前若已有資料，先自動備份成 users-pre-v<N>.db。
 * - 時間一律存 Unix 毫秒；token 與邀請碼只存 SHA-256（hex）。
 */

const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { IS_SINGLE_USER, CONFIG_PATH } = require('./constants');
const { dayWindow, dateKey, validTz } = require('./time-buckets');
const quietLog = require('./quiet-log');

let DatabaseSync = null;
try {
  ({ DatabaseSync } = require('node:sqlite'));
} catch (_) {
  DatabaseSync = null;
}

const IS_TEST_RUN = !!process.env.NODE_TEST_CONTEXT;

function resolveDbPath() {
  const fromEnv = (process.env.USERS_DB_PATH || '').trim();
  if (fromEnv) return fromEnv;
  if (IS_TEST_RUN) return ':memory:';
  return path.join(path.dirname(CONFIG_PATH), 'users.db');
}

function resolveBackupDir(dbPath) {
  const fromEnv = (process.env.DB_BACKUP_DIR || '').trim();
  if (fromEnv) return fromEnv;
  if (dbPath === ':memory:') return null;
  return path.join(path.dirname(dbPath), 'backups');
}

const BACKUP_KEEP = 7;
const DAY_MS = 24 * 60 * 60 * 1000;

// ── 結構遷移 ─────────────────────────────────────────────────
// 只加不減：舊映像遇到較新的 user_version 照常啟動、不跑遷移，所以能退版。
const MIGRATIONS = [
  // v1：帳號、第三方綁定、信件 token、邀請碼、session、同步資料、稽核紀錄、設定
  `
  CREATE TABLE users (
    id                  INTEGER PRIMARY KEY,
    email               TEXT UNIQUE,            -- 去空白、轉小寫；舊管理員可暫無
    username            TEXT UNIQUE,            -- 只給舊管理員沿用原登入名
    email_verified_at   INTEGER,
    display_name        TEXT,
    password_hash       TEXT,                   -- NULL = 只用第三方登入，或 Email 還沒確認
    role                TEXT NOT NULL DEFAULT 'user' CHECK (role IN ('user','admin')),
    status              TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active','disabled')),
    created_at          INTEGER NOT NULL,
    password_changed_at INTEGER,
    last_login_at       INTEGER,
    terms_version       TEXT,
    terms_accepted_at   INTEGER,
    signup_ip           TEXT
  );

  CREATE TABLE user_identities (
    provider   TEXT NOT NULL,
    subject    TEXT NOT NULL,
    user_id    INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    email      TEXT,
    created_at INTEGER NOT NULL,
    PRIMARY KEY (provider, subject)
  );
  CREATE INDEX user_identities_user ON user_identities(user_id);

  CREATE TABLE email_tokens (
    token_hash TEXT PRIMARY KEY,
    user_id    INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    purpose    TEXT NOT NULL CHECK (purpose IN ('verify','reset','change_email')),
    created_at INTEGER NOT NULL,
    expires_at INTEGER NOT NULL,
    used_at    INTEGER,
    new_email  TEXT
  );
  CREATE INDEX email_tokens_user ON email_tokens(user_id);

  CREATE TABLE invites (
    id         INTEGER PRIMARY KEY,
    code_hash  TEXT NOT NULL UNIQUE,
    code_hint  TEXT,
    note       TEXT,
    created_by INTEGER REFERENCES users(id) ON DELETE SET NULL,
    created_at INTEGER NOT NULL,
    expires_at INTEGER,
    uses_left  INTEGER NOT NULL DEFAULT 1,
    uses_count INTEGER NOT NULL DEFAULT 0,
    revoked_at INTEGER
  );

  CREATE TABLE sessions (
    id           INTEGER PRIMARY KEY,
    token_hash   TEXT NOT NULL UNIQUE,
    user_id      INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    created_at   INTEGER NOT NULL,
    last_seen_at INTEGER NOT NULL,
    expires_at   INTEGER NOT NULL,
    reauth_at    INTEGER,
    ip           TEXT,
    user_agent   TEXT
  );
  CREATE INDEX sessions_user ON sessions(user_id);
  CREATE INDEX sessions_expiry ON sessions(expires_at);

  CREATE TABLE user_prefs (
    user_id    INTEGER PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
    data       TEXT NOT NULL,
    version    INTEGER NOT NULL,
    updated_at INTEGER NOT NULL
  );

  CREATE TABLE bookmarks (
    user_id    INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    path       TEXT NOT NULL,
    anchor     TEXT,
    title      TEXT,
    updated_at INTEGER NOT NULL,
    deleted_at INTEGER,
    PRIMARY KEY (user_id, path)
  );

  CREATE TABLE read_progress (
    user_id    INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    path       TEXT NOT NULL,
    position   REAL NOT NULL,
    heading    TEXT,
    updated_at INTEGER NOT NULL,
    PRIMARY KEY (user_id, path)
  );
  CREATE INDEX read_progress_recent ON read_progress(user_id, updated_at DESC);

  CREATE TABLE auth_events (
    id       INTEGER PRIMARY KEY,
    user_id  INTEGER REFERENCES users(id) ON DELETE SET NULL,
    actor_id INTEGER REFERENCES users(id) ON DELETE SET NULL,
    event    TEXT NOT NULL,
    detail   TEXT,
    ip       TEXT,
    at       INTEGER NOT NULL
  );
  CREATE INDEX auth_events_at ON auth_events(at);
  CREATE INDEX auth_events_user ON auth_events(user_id);

  CREATE TABLE app_settings (
    key        TEXT PRIMARY KEY,
    value      TEXT NOT NULL,
    updated_at INTEGER NOT NULL
  );
  `,
  // v2：書籤／歷程同步。seq 是每位使用者遞增的異動序號，裝置用它拉取「上次之後的異動」，
  // 不受各裝置時鐘影響；deleted_at 為墓碑，read_progress 的 position 存閱讀百分比。
  `
  ALTER TABLE bookmarks ADD COLUMN seq INTEGER NOT NULL DEFAULT 0;
  ALTER TABLE read_progress ADD COLUMN title TEXT;
  ALTER TABLE read_progress ADD COLUMN line INTEGER;
  ALTER TABLE read_progress ADD COLUMN deleted_at INTEGER;
  ALTER TABLE read_progress ADD COLUMN seq INTEGER NOT NULL DEFAULT 0;
  CREATE INDEX bookmarks_seq ON bookmarks(user_id, seq);
  CREATE INDEX read_progress_seq ON read_progress(user_id, seq);
  `,
  // v3：書籤自己記閱讀進度（position 為百分比，line 為行號），不再只靠歷程。
  `
  ALTER TABLE bookmarks ADD COLUMN position REAL;
  ALTER TABLE bookmarks ADD COLUMN line INTEGER;
  `,
  // v4：劃重點。每處劃線一列，以 id 為 key（同一檔可有多處）；定位資料（行號、原文、
  // 前後文、顏色）放在 data（JSON）。seq／deleted_at 規則同書籤。
  `
  CREATE TABLE highlights (
    user_id    INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    id         TEXT NOT NULL,
    path       TEXT NOT NULL,
    data       TEXT,
    updated_at INTEGER NOT NULL,
    deleted_at INTEGER,
    seq        INTEGER NOT NULL DEFAULT 0,
    PRIMARY KEY (user_id, id)
  );
  CREATE INDEX highlights_seq ON highlights(user_id, seq);
  `,
  // v5：選字製作的早安圖（選句）。文字由伺服器從經文原檔核對後擷取，網址只帶 id，
  // 所以公開的圖片／預覽網址無法畫出任意文字。text_key = 比對用的正規化字串雜湊（去重）。
  // 帳號刪除時保留選句（已分享出去的連結仍可用），user_id 設為 NULL。
  `
  CREATE TABLE share_quotes (
    id         TEXT PRIMARY KEY,
    user_id    INTEGER REFERENCES users(id) ON DELETE SET NULL,
    path       TEXT NOT NULL,
    line       INTEGER,
    text       TEXT NOT NULL,
    source     TEXT,
    text_key   TEXT NOT NULL,
    created_at INTEGER NOT NULL,
    hidden_at  INTEGER
  );
  CREATE INDEX share_quotes_user ON share_quotes(user_id, created_at);
  CREATE INDEX share_quotes_dedup ON share_quotes(user_id, path, text_key);
  CREATE INDEX share_quotes_created ON share_quotes(created_at);
  `,
  // v6：活躍使用者（日活躍／週活躍）。每位使用者每個「小時」一列（hour = Unix 毫秒 ÷ 3,600,000
  // 取整），登入與 session 每次續期（最多每 5 分鐘）時寫入；以小時為單位才能用任何時區算「每天」。
  // 建表時從既有資料回填：session 建立／最近使用、最近登入、閱讀歷程、書籤、劃重點、偏好設定、早安圖。
  `
  CREATE TABLE user_activity (
    user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    hour    INTEGER NOT NULL,
    PRIMARY KEY (user_id, hour)
  ) WITHOUT ROWID;
  CREATE INDEX user_activity_hour ON user_activity(hour);
  INSERT OR IGNORE INTO user_activity (user_id, hour)
    SELECT user_id, t / 3600000 FROM (
      SELECT user_id, created_at AS t FROM sessions
      UNION ALL SELECT user_id, last_seen_at FROM sessions
      UNION ALL SELECT id, last_login_at FROM users
      UNION ALL SELECT user_id, updated_at FROM read_progress
      UNION ALL SELECT user_id, updated_at FROM bookmarks
      UNION ALL SELECT user_id, updated_at FROM highlights
      UNION ALL SELECT user_id, updated_at FROM user_prefs
      UNION ALL SELECT user_id, created_at FROM share_quotes
    ) WHERE user_id IS NOT NULL AND t IS NOT NULL AND t > 0
      AND t <= CAST(strftime('%s', 'now') AS INTEGER) * 1000 + 3600000
      AND user_id IN (SELECT id FROM users);
  `,
  // v7：劃重點的個人筆記（一處劃線一則）。note 為純文字（'' 表示已刪除筆記），note_at 為筆記最後修改時間；
  // 筆記與劃線本身各自比新舊，改色與寫筆記在兩台裝置同時發生時都不會蓋掉對方。
  `
  ALTER TABLE highlights ADD COLUMN note TEXT;
  ALTER TABLE highlights ADD COLUMN note_at INTEGER;
  `,
  // v8：今日複習的排程（一處劃線一筆）。review 為 JSON { d, s, x? }，review_at 為排程最後修改時間；
  // 跟筆記一樣與劃線各自比新舊，舊版前端沒帶排程時不會清掉。
  `
  ALTER TABLE highlights ADD COLUMN review TEXT;
  ALTER TABLE highlights ADD COLUMN review_at INTEGER;
  `,
  // v9：讀者意見回饋（建議／問題回報，lib/feedback.js）。只有登入的使用者能送；
  // 帳號刪除時一併刪除。handled_at／handled_by：管理員在後台標記已處理。
  `
  CREATE TABLE feedback (
    id          INTEGER PRIMARY KEY,
    user_id     INTEGER REFERENCES users(id) ON DELETE CASCADE,
    kind        TEXT NOT NULL CHECK (kind IN ('idea','bug')),
    message     TEXT NOT NULL,
    page        TEXT,
    app_version TEXT,
    ua          TEXT,
    created_at  INTEGER NOT NULL,
    handled_at  INTEGER,
    handled_by  INTEGER REFERENCES users(id) ON DELETE SET NULL
  );
  CREATE INDEX feedback_created ON feedback(created_at);
  CREATE INDEX feedback_user ON feedback(user_id, created_at);
  `,
  // v10：每一篇讀到哪裡（lib/read-map-store.js）。一位使用者一篇一列，每人最多 5000 篇；
  // 與 read_progress（歷程，最近 200 筆，可刪除）分開。read_map_state 記每位使用者用到的異動序號。
  `
  CREATE TABLE read_map (
    user_id    INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    path       TEXT NOT NULL,
    pct        INTEGER NOT NULL,
    line       INTEGER NOT NULL DEFAULT 0,
    updated_at INTEGER NOT NULL,
    seq        INTEGER NOT NULL,
    PRIMARY KEY (user_id, path)
  ) WITHOUT ROWID;
  CREATE INDEX read_map_seq ON read_map(user_id, seq);
  CREATE TABLE read_map_state (
    user_id INTEGER PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
    seq     INTEGER NOT NULL
  );
  `,
  // v11：內測人員（lib/internal-library.js）。role 有 CHECK 限制不能加第三種，所以另外用欄位記；
  // 邀請碼可綁定內測人員（is_tester），用掉時記下是誰用的（used_by）。
  `
  ALTER TABLE users ADD COLUMN is_tester INTEGER NOT NULL DEFAULT 0;
  ALTER TABLE invites ADD COLUMN is_tester INTEGER NOT NULL DEFAULT 0;
  ALTER TABLE invites ADD COLUMN used_by INTEGER REFERENCES users(id) ON DELETE SET NULL;
  `,
  // v12：內部測試文章的共用註解（lib/internal-notes.js）。帳號刪除後註解留著，只是沒有名字。
  `
  CREATE TABLE internal_notes (
    id         INTEGER PRIMARY KEY AUTOINCREMENT,
    path       TEXT NOT NULL,
    author_id  INTEGER REFERENCES users(id) ON DELETE SET NULL,
    line       INTEGER NOT NULL,
    off        INTEGER NOT NULL,
    quote      TEXT NOT NULL,
    pre        TEXT NOT NULL DEFAULT '',
    suf        TEXT NOT NULL DEFAULT '',
    body       TEXT NOT NULL,
    created_at INTEGER NOT NULL,
    updated_at INTEGER NOT NULL
  );
  CREATE INDEX internal_notes_path ON internal_notes(path);
  CREATE INDEX internal_notes_author ON internal_notes(author_id, created_at);
  `,
  // v13：公開筆記的資料保護。rev 每改一次加一（擋同時修改）；刪除先標記，過 30 天才清掉；
  // 改過的舊內容放 internal_note_versions；internal_note_files 記有筆記的檔案內容指紋，改檔名時用來認出同一篇。
  `
  ALTER TABLE internal_notes ADD COLUMN rev INTEGER NOT NULL DEFAULT 1;
  ALTER TABLE internal_notes ADD COLUMN deleted_at INTEGER;
  ALTER TABLE internal_notes ADD COLUMN deleted_by INTEGER REFERENCES users(id) ON DELETE SET NULL;
  CREATE TABLE internal_note_versions (
    id       INTEGER PRIMARY KEY,
    note_id  INTEGER NOT NULL REFERENCES internal_notes(id) ON DELETE CASCADE,
    body     TEXT NOT NULL,
    saved_at INTEGER NOT NULL
  );
  CREATE INDEX internal_note_versions_note ON internal_note_versions(note_id);
  CREATE TABLE internal_note_files (
    path  TEXT PRIMARY KEY,
    size  INTEGER NOT NULL,
    mtime REAL NOT NULL,
    hash  TEXT NOT NULL
  );
  `,
  // v14：公開筆記的回覆（parent_id，只有一層）、處理狀態、每個人每篇看到什麼時候。
  // internal_members：從什麼時候開始算「新的」（之前就有的不算），以及要不要收 Email 摘要、上次寄到哪裡。
  `
  ALTER TABLE internal_notes ADD COLUMN parent_id INTEGER REFERENCES internal_notes(id) ON DELETE CASCADE;
  ALTER TABLE internal_notes ADD COLUMN status TEXT NOT NULL DEFAULT 'open';
  ALTER TABLE internal_notes ADD COLUMN status_at INTEGER;
  ALTER TABLE internal_notes ADD COLUMN status_by INTEGER REFERENCES users(id) ON DELETE SET NULL;
  CREATE INDEX internal_notes_parent ON internal_notes(parent_id);
  CREATE TABLE internal_reads (
    user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    path    TEXT NOT NULL,
    seen_at INTEGER NOT NULL,
    PRIMARY KEY (user_id, path)
  );
  CREATE TABLE internal_members (
    user_id   INTEGER PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
    since     INTEGER NOT NULL,
    digest    INTEGER NOT NULL DEFAULT 1,
    mailed_at INTEGER
  );
  `,
  // v15：站長可以回覆讀者的意見回饋（lib/feedback.js）。reply_seen_at：讀者看過回覆的時間。
  `
  ALTER TABLE feedback ADD COLUMN reply TEXT;
  ALTER TABLE feedback ADD COLUMN replied_at INTEGER;
  ALTER TABLE feedback ADD COLUMN replied_by INTEGER REFERENCES users(id) ON DELETE SET NULL;
  ALTER TABLE feedback ADD COLUMN reply_seen_at INTEGER;
  `
];

const SCHEMA_VERSION = MIGRATIONS.length;

let db = null;
let dbPath = null;
let backupDir = null;
let lastMigrationAt = null;
let openError = null;
let maintenanceTimer = null;

function sha256(value) {
  return crypto.createHash('sha256').update(String(value)).digest('hex');
}

function now() { return Date.now(); }

function isAvailable() {
  return !!db;
}

function getOpenError() {
  return openError;
}

/** 資料庫所在目錄；記憶體資料庫回傳 null。 */
function getDataDir() {
  if (!dbPath || dbPath === ':memory:') return null;
  return path.dirname(dbPath);
}

function backupFileName(prefix) {
  const d = new Date();
  const pad = n => String(n).padStart(2, '0');
  const stamp = `${d.getUTCFullYear()}${pad(d.getUTCMonth() + 1)}${pad(d.getUTCDate())}`;
  return `${prefix}-${stamp}.db`;
}

/** 以 VACUUM INTO 產生一致的線上快照；WAL 模式下不能直接複製 users.db。 */
function snapshotTo(targetPath) {
  if (!db) throw new Error('Database is not open');
  fs.mkdirSync(path.dirname(targetPath), { recursive: true });
  if (fs.existsSync(targetPath)) fs.rmSync(targetPath);
  db.exec(`VACUUM INTO '${targetPath.replace(/'/g, "''")}'`);
  try { fs.chmodSync(targetPath, 0o600); } catch (_) {}
  return targetPath;
}

function runMigrations() {
  const current = db.prepare('PRAGMA user_version').get().user_version;
  if (current >= SCHEMA_VERSION) return current;
  if (current > 0 && backupDir) {
    snapshotTo(path.join(backupDir, `users-pre-v${current + 1}.db`));
  }
  db.exec('BEGIN');
  try {
    for (let v = current; v < SCHEMA_VERSION; v++) {
      db.exec(MIGRATIONS[v]);
    }
    db.exec(`PRAGMA user_version = ${SCHEMA_VERSION}`);
    db.exec('COMMIT');
  } catch (err) {
    try { db.exec('ROLLBACK'); } catch (_) {}
    throw err;
  }
  lastMigrationAt = now();
  setSetting('db.lastMigrationAt', String(lastMigrationAt));
  return SCHEMA_VERSION;
}

/**
 * 開啟資料庫並跑遷移。單機模式或 node:sqlite 不可用時回傳 null（帳號功能停用）。
 * 遷移失敗會丟出錯誤，由呼叫端決定是否拒絕啟動。
 */
function open(options = {}) {
  if (db) return db;
  if (IS_SINGLE_USER && !options.force) return null;
  if (!DatabaseSync) {
    openError = new Error('node:sqlite is not available in this Node.js version');
    return null;
  }
  dbPath = options.path || resolveDbPath();
  backupDir = options.backupDir !== undefined ? options.backupDir : resolveBackupDir(dbPath);
  if (dbPath !== ':memory:') fs.mkdirSync(path.dirname(dbPath), { recursive: true });
  db = new DatabaseSync(dbPath);
  const journal = (process.env.USERS_DB_JOURNAL || 'wal').trim().toLowerCase() === 'delete' ? 'DELETE' : 'WAL';
  if (dbPath !== ':memory:') db.exec(`PRAGMA journal_mode = ${journal}`);
  db.exec('PRAGMA foreign_keys = ON');
  db.exec('PRAGMA busy_timeout = 5000');
  try {
    runMigrations();
  } catch (err) {
    try { db.close(); } catch (_) {}
    db = null;
    openError = err;
    throw err;
  }
  if (dbPath !== ':memory:') {
    try { fs.chmodSync(dbPath, 0o600); } catch (_) {}
  }
  const stored = getSetting('db.lastMigrationAt');
  if (stored) lastMigrationAt = Number(stored) || lastMigrationAt;
  openError = null;
  return db;
}

function close() {
  if (maintenanceTimer) {
    clearInterval(maintenanceTimer);
    maintenanceTimer = null;
  }
  if (!db) return;
  try { db.close(); } catch (_) {}
  db = null;
}

function getDb() {
  if (!db) throw new Error('Account database is not available');
  return db;
}

function tx(fn) {
  const d = getDb();
  d.exec('BEGIN');
  try {
    const result = fn(d);
    d.exec('COMMIT');
    return result;
  } catch (err) {
    try { d.exec('ROLLBACK'); } catch (_) {}
    throw err;
  }
}

function plain(row) {
  return row ? Object.assign({}, row) : null;
}

// ── 設定（key-value） ────────────────────────────────────────
function getSetting(key, fallback = null) {
  const row = getDb().prepare('SELECT value FROM app_settings WHERE key = ?').get(key);
  return row ? row.value : fallback;
}

function setSetting(key, value) {
  getDb().prepare(`INSERT INTO app_settings (key, value, updated_at) VALUES (?, ?, ?)
    ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at`)
    .run(key, String(value), now());
}

function getJsonSetting(key, fallback) {
  const raw = getSetting(key);
  if (raw === null) return fallback;
  try { return JSON.parse(raw); } catch (_) { return fallback; }
}

function setJsonSetting(key, value) {
  setSetting(key, JSON.stringify(value));
}

// ── 使用者 ───────────────────────────────────────────────────
function normalizeEmail(email) {
  if (typeof email !== 'string') return '';
  return email.trim().toLowerCase();
}

function getUserById(id) {
  return plain(getDb().prepare('SELECT * FROM users WHERE id = ?').get(id));
}

function getUserByEmail(email) {
  const e = normalizeEmail(email);
  if (!e) return null;
  return plain(getDb().prepare('SELECT * FROM users WHERE email = ?').get(e));
}

function getUserByUsername(username) {
  if (typeof username !== 'string' || !username.trim()) return null;
  return plain(getDb().prepare('SELECT * FROM users WHERE username = ?').get(username.trim()));
}

function createUser(fields) {
  const t = now();
  const info = getDb().prepare(`INSERT INTO users
      (email, username, email_verified_at, display_name, password_hash, role, status, created_at,
       password_changed_at, terms_version, terms_accepted_at, signup_ip, is_tester)
      VALUES (?, ?, ?, ?, ?, ?, 'active', ?, ?, ?, ?, ?, ?)`)
    .run(
      fields.email ? normalizeEmail(fields.email) : null,
      fields.username || null,
      fields.emailVerifiedAt || null,
      fields.displayName || null,
      fields.passwordHash || null,
      fields.role === 'admin' ? 'admin' : 'user',
      t,
      fields.passwordHash ? t : null,
      fields.termsVersion || null,
      fields.termsVersion ? t : null,
      fields.signupIp || null,
      fields.isTester ? 1 : 0
    );
  return getUserById(Number(info.lastInsertRowid));
}

const USER_UPDATABLE = {
  email: 'email', username: 'username', emailVerifiedAt: 'email_verified_at', displayName: 'display_name',
  passwordHash: 'password_hash', role: 'role', status: 'status', passwordChangedAt: 'password_changed_at',
  lastLoginAt: 'last_login_at', termsVersion: 'terms_version', termsAcceptedAt: 'terms_accepted_at',
  isTester: 'is_tester'
};

function updateUser(id, fields) {
  const sets = [];
  const values = [];
  for (const [key, column] of Object.entries(USER_UPDATABLE)) {
    if (Object.prototype.hasOwnProperty.call(fields, key)) {
      sets.push(`${column} = ?`);
      let v = fields[key];
      if (key === 'email' && v) v = normalizeEmail(v);
      values.push(v === undefined ? null : v);
    }
  }
  if (!sets.length) return getUserById(id);
  values.push(id);
  getDb().prepare(`UPDATE users SET ${sets.join(', ')} WHERE id = ?`).run(...values);
  return getUserById(id);
}

function deleteUser(id) {
  return tx(d => {
    // 稽核紀錄保留但去識別：user_id 由外鍵設為 NULL，IP 一併清空。
    d.prepare('UPDATE auth_events SET ip = NULL, detail = NULL WHERE user_id = ?').run(id);
    // 自己刪掉的公開筆記一併清掉（不然 deleted_by 變成空的，會被當成管理員刪的）
    require('./internal-notes').dropDeleted(d, 'author_id = ? AND deleted_by = ?', id, id);
    d.prepare('DELETE FROM users WHERE id = ?').run(id);
  });
}

function countUsers(where = {}) {
  let sql = 'SELECT COUNT(*) AS n FROM users WHERE 1=1';
  const params = [];
  if (where.role) { sql += ' AND role = ?'; params.push(where.role); }
  if (where.status) { sql += ' AND status = ?'; params.push(where.status); }
  if (where.since) { sql += ' AND created_at >= ?'; params.push(where.since); }
  if (where.unverified) sql += ' AND email_verified_at IS NULL';
  return getDb().prepare(sql).get(...params).n;
}

function countActiveAdmins() {
  return getDb().prepare("SELECT COUNT(*) AS n FROM users WHERE role = 'admin' AND status = 'active'").get().n;
}

/**
 * 後台使用者清單：搜尋與篩選（Email、名稱、狀態、角色、登入方式），依建立時間新到舊。
 */
function listUsers({ q = '', status = '', role = '', provider = '', verified = '', limit = 50, offset = 0 } = {}) {
  let where = ' WHERE 1=1';
  const params = [];
  if (q) {
    where += ' AND (u.email LIKE ? OR u.display_name LIKE ? OR u.username LIKE ?)';
    const like = `%${q.replace(/[%_]/g, m => '\\' + m)}%`;
    params.push(like, like, like);
    where = where.replace(/LIKE \?/g, "LIKE ? ESCAPE '\\'");
  }
  if (status === 'active' || status === 'disabled') { where += ' AND u.status = ?'; params.push(status); }
  if (role === 'admin' || role === 'user') { where += ' AND u.role = ?'; params.push(role); }
  if (role === 'tester') where += ' AND u.is_tester = 1';
  if (verified === 'yes') where += ' AND u.email_verified_at IS NOT NULL';
  if (verified === 'no') where += ' AND u.email_verified_at IS NULL';
  if (provider === 'password') where += ' AND u.password_hash IS NOT NULL';
  else if (provider) {
    where += ' AND EXISTS (SELECT 1 FROM user_identities i WHERE i.user_id = u.id AND i.provider = ?)';
    params.push(provider);
  }
  const d = getDb();
  const total = d.prepare(`SELECT COUNT(*) AS n FROM users u${where}`).get(...params).n;
  const rows = d.prepare(`SELECT u.id, u.email, u.username, u.display_name, u.role, u.is_tester, u.status, u.email_verified_at,
      u.created_at, u.last_login_at, (u.password_hash IS NOT NULL) AS has_password,
      (SELECT GROUP_CONCAT(provider) FROM user_identities i WHERE i.user_id = u.id) AS providers,
      (SELECT COUNT(*) FROM sessions s WHERE s.user_id = u.id AND s.expires_at > ?) AS session_count
      FROM users u${where} ORDER BY u.created_at DESC LIMIT ? OFFSET ?`)
    .all(now(), ...params, Math.min(Math.max(limit, 1), 200), Math.max(offset, 0))
    .map(plain);
  return { total, rows };
}

// ── 第三方登入綁定 ───────────────────────────────────────────
function getIdentity(provider, subject) {
  return plain(getDb().prepare('SELECT * FROM user_identities WHERE provider = ? AND subject = ?').get(provider, String(subject)));
}

function listIdentities(userId) {
  return getDb().prepare('SELECT provider, subject, email, created_at FROM user_identities WHERE user_id = ? ORDER BY created_at')
    .all(userId).map(plain);
}

function linkIdentity(userId, provider, subject, email) {
  getDb().prepare(`INSERT INTO user_identities (provider, subject, user_id, email, created_at) VALUES (?, ?, ?, ?, ?)
    ON CONFLICT(provider, subject) DO UPDATE SET user_id = excluded.user_id, email = excluded.email`)
    .run(provider, String(subject), userId, email || null, now());
}

function unlinkIdentity(userId, provider) {
  return getDb().prepare('DELETE FROM user_identities WHERE user_id = ? AND provider = ?').run(userId, provider).changes;
}

// ── 信件 token ───────────────────────────────────────────────
function createEmailToken(userId, purpose, ttlMs, newEmail = null) {
  const token = crypto.randomBytes(32).toString('base64url');
  const t = now();
  const d = getDb();
  // 同一用途只留最新幾封未使用的連結（更早的立即失效）。改 Email 的連結帶著新信箱，只留最新一封；
  // 其他用途留 3 封，別人替你的信箱連續申請時，你手上剛收到的連結不會馬上作廢。
  const keep = purpose === 'change_email' ? 0 : 2;
  d.prepare(`DELETE FROM email_tokens WHERE user_id = ? AND purpose = ? AND used_at IS NULL AND token_hash NOT IN
    (SELECT token_hash FROM email_tokens WHERE user_id = ? AND purpose = ? AND used_at IS NULL ORDER BY created_at DESC, rowid DESC LIMIT ?)`)
    .run(userId, purpose, userId, purpose, keep);
  d.prepare(`INSERT INTO email_tokens (token_hash, user_id, purpose, created_at, expires_at, new_email)
    VALUES (?, ?, ?, ?, ?, ?)`).run(sha256(token), userId, purpose, t, t + ttlMs, newEmail ? normalizeEmail(newEmail) : null);
  return token;
}

/** 取用 token：檢查用途與期限，標記為已用。無效時回傳 null。 */
function consumeEmailToken(token, purpose) {
  if (typeof token !== 'string' || !token || token.length > 200) return null;
  const d = getDb();
  const row = d.prepare('SELECT * FROM email_tokens WHERE token_hash = ?').get(sha256(token));
  if (!row || row.purpose !== purpose || row.used_at || row.expires_at < now()) return null;
  d.prepare('UPDATE email_tokens SET used_at = ? WHERE token_hash = ?').run(now(), row.token_hash);
  return plain(row);
}

/** 作廢某人某用途所有未使用的連結（重設密碼成功後，其餘重設連結一起失效）。 */
function deleteEmailTokens(userId, purpose) {
  return getDb().prepare('DELETE FROM email_tokens WHERE user_id = ? AND purpose = ? AND used_at IS NULL').run(userId, purpose).changes;
}

function peekEmailToken(token, purpose) {
  if (typeof token !== 'string' || !token || token.length > 200) return null;
  const row = getDb().prepare('SELECT * FROM email_tokens WHERE token_hash = ?').get(sha256(token));
  if (!row || row.purpose !== purpose || row.used_at || row.expires_at < now()) return null;
  return plain(row);
}

// ── 邀請碼 ───────────────────────────────────────────────────
/** tester：綁定內測人員的邀請碼，一律只能用一次。 */
function createInvite({ createdBy, usesLeft = 1, expiresAt = null, note = '', tester = false }) {
  const code = crypto.randomBytes(9).toString('base64url');
  const uses = tester ? 1 : Math.max(1, Math.min(1000, usesLeft | 0));
  const info = getDb().prepare(`INSERT INTO invites (code_hash, code_hint, note, created_by, created_at, expires_at, uses_left, is_tester)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?)`)
    .run(sha256(code), code.slice(0, 4), note ? String(note).slice(0, 200) : null, createdBy || null, now(), expiresAt, uses, tester ? 1 : 0);
  return { id: Number(info.lastInsertRowid), code };
}

function listInvites() {
  return getDb().prepare(`SELECT id, code_hint, note, created_at, expires_at, uses_left, uses_count, revoked_at, is_tester,
      (SELECT COALESCE(email, username, display_name) FROM users WHERE id = invites.used_by) AS used_by,
      (SELECT COALESCE(email, username) FROM users WHERE id = invites.created_by) AS created_by
      FROM invites ORDER BY created_at DESC LIMIT 200`).all().map(plain);
}

function revokeInvite(id) {
  return getDb().prepare('UPDATE invites SET revoked_at = ? WHERE id = ? AND revoked_at IS NULL').run(now(), id).changes;
}

/** 這個邀請碼現在能不能用；能用就回傳那一列（不扣次數），否則 null。 */
function peekInvite(code) {
  if (typeof code !== 'string' || !code.trim()) return null;
  const row = getDb().prepare('SELECT * FROM invites WHERE code_hash = ?').get(sha256(code.trim()));
  if (!row || row.revoked_at || row.uses_left <= 0) return null;
  if (row.expires_at && row.expires_at < now()) return null;
  return plain(row);
}

/** 用掉一次邀請碼；成功回傳那一列（含 is_tester），否則 null。userId：是誰用的（後台顯示）。 */
function takeInvite(code, userId = null) {
  const row = peekInvite(code);
  if (!row) return null;
  const done = getDb().prepare(`UPDATE invites SET uses_left = uses_left - 1, uses_count = uses_count + 1, used_by = COALESCE(?, used_by)
    WHERE id = ? AND uses_left > 0`).run(userId, row.id).changes;
  return done ? row : null;
}

/** 檢查並用掉一次邀請碼；成功回傳 true。 */
function useInvite(code) {
  return !!takeInvite(code);
}

/**
 * 用邀請碼建立帳號：建帳號與扣次數一起成功或一起取消。碼綁定內測人員時，新帳號就是內測人員。
 * 沒帶碼就只建帳號；碼不能用回傳 null（不建帳號）。
 */
function createUserWithInvite(fields, code) {
  if (!code) return createUser(fields);
  return tx(() => {
    const row = peekInvite(code);
    if (!row) return null;
    const user = createUser(Object.assign({}, fields, { isTester: !!row.is_tester }));
    takeInvite(code, user.id);
    return user;
  });
}

// ── Session ──────────────────────────────────────────────────
function createSession(userId, token, { ttlMs, ip, userAgent }) {
  const t = now();
  getDb().prepare(`INSERT INTO sessions (token_hash, user_id, created_at, last_seen_at, expires_at, reauth_at, ip, user_agent)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?)`)
    .run(sha256(token), userId, t, t, t + ttlMs, t, ip || null, userAgent ? String(userAgent).slice(0, 300) : null);
}

function getSessionByToken(token) {
  if (typeof token !== 'string' || !token || token.length > 200) return null;
  return plain(getDb().prepare('SELECT * FROM sessions WHERE token_hash = ?').get(sha256(token)));
}

function touchSession(id, { lastSeenAt, expiresAt, ip }) {
  getDb().prepare('UPDATE sessions SET last_seen_at = ?, expires_at = ?, ip = COALESCE(?, ip) WHERE id = ?')
    .run(lastSeenAt, expiresAt, ip || null, id);
}

function markSessionReauth(id) {
  getDb().prepare('UPDATE sessions SET reauth_at = ? WHERE id = ?').run(now(), id);
}

function deleteSessionById(id, userId = null) {
  if (userId !== null) {
    return getDb().prepare('DELETE FROM sessions WHERE id = ? AND user_id = ?').run(id, userId).changes;
  }
  return getDb().prepare('DELETE FROM sessions WHERE id = ?').run(id).changes;
}

function deleteSessionByToken(token) {
  if (typeof token !== 'string' || !token) return 0;
  return getDb().prepare('DELETE FROM sessions WHERE token_hash = ?').run(sha256(token)).changes;
}

function deleteUserSessions(userId, exceptId = null) {
  if (exceptId !== null) {
    return getDb().prepare('DELETE FROM sessions WHERE user_id = ? AND id != ?').run(userId, exceptId).changes;
  }
  return getDb().prepare('DELETE FROM sessions WHERE user_id = ?').run(userId).changes;
}

function listUserSessions(userId) {
  return getDb().prepare(`SELECT id, created_at, last_seen_at, expires_at, ip, user_agent FROM sessions
    WHERE user_id = ? AND expires_at > ? ORDER BY last_seen_at DESC`).all(userId, now()).map(plain);
}

/** 角色改變時，把該使用者現有 session 的到期時間套用新規則。 */
/** 尚未過期的 session 數；adminOnly 時只算管理員的。 */
function countActiveSessions({ adminOnly = false } = {}) {
  if (!db) return 0;
  const sql = adminOnly
    ? "SELECT COUNT(*) AS n FROM sessions s JOIN users u ON u.id = s.user_id WHERE s.expires_at > ? AND u.role = 'admin'"
    : 'SELECT COUNT(*) AS n FROM sessions WHERE expires_at > ?';
  return db.prepare(sql).get(now()).n;
}

function clampUserSessions(userId, ttlMs) {
  getDb().prepare('UPDATE sessions SET expires_at = MIN(expires_at, last_seen_at + ?) WHERE user_id = ?').run(ttlMs, userId);
}

// ── 稽核紀錄 ─────────────────────────────────────────────────
function logEvent(event, { userId = null, actorId = null, ip = null, detail = null } = {}) {
  if (!db) return;
  try {
    db.prepare('INSERT INTO auth_events (user_id, actor_id, event, detail, ip, at) VALUES (?, ?, ?, ?, ?, ?)')
      .run(userId, actorId, String(event).slice(0, 60), detail ? String(detail).slice(0, 300) : null, ip, now());
  } catch (err) { quietLog.error('Accounts', `Audit event could not be written (${String(event).slice(0, 60)})`, err, { key: 'audit' }); }
}

function listEvents({ userId = null, ip = '', event = '', limit = 100, before = null } = {}) {
  let sql = `SELECT e.id, e.event, e.detail, e.ip, e.at, e.user_id, e.actor_id,
      COALESCE(u.email, u.username) AS user_label, COALESCE(a.email, a.username) AS actor_label
      FROM auth_events e
      LEFT JOIN users u ON u.id = e.user_id
      LEFT JOIN users a ON a.id = e.actor_id WHERE 1=1`;
  const params = [];
  if (userId) { sql += ' AND e.user_id = ?'; params.push(userId); }
  if (ip) { sql += ' AND e.ip = ?'; params.push(ip); }
  if (event) { sql += ' AND e.event LIKE ?'; params.push(`${event}%`); }
  if (before) { sql += ' AND e.id < ?'; params.push(before); }
  sql += ' ORDER BY e.id DESC LIMIT ?';
  params.push(Math.min(Math.max(limit, 1), 500));
  return getDb().prepare(sql).all(...params).map(plain);
}

function countEventsSince(since, prefix) {
  return getDb().prepare('SELECT event, COUNT(*) AS n FROM auth_events WHERE at >= ? AND event LIKE ? GROUP BY event')
    .all(since, `${prefix}%`).map(plain);
}

function lastEvent(event) {
  return plain(getDb().prepare('SELECT * FROM auth_events WHERE event = ? ORDER BY id DESC LIMIT 1').get(event));
}

// ── 選句（選字製作的早安圖） ─────────────────────────────────
function getShareQuote(id) {
  if (!db || typeof id !== 'string') return null;
  return plain(db.prepare('SELECT * FROM share_quotes WHERE id = ?').get(id));
}

/** 依代號開頭找選句（QR 短網址只帶前 7 碼）；同開頭多筆時取最早建立的。 */
function getShareQuoteByPrefix(prefix) {
  if (!db || !/^[0-9a-f]{1,10}$/.test(String(prefix || ''))) return null;
  return plain(db.prepare('SELECT * FROM share_quotes WHERE id >= ? AND id <= ? ORDER BY created_at ASC LIMIT 1')
    .get(prefix, `${prefix}zzzzzzzzzz`));
}

function findShareQuote(userId, filePath, textKey) {
  return plain(getDb().prepare('SELECT * FROM share_quotes WHERE user_id = ? AND path = ? AND text_key = ? ORDER BY created_at DESC LIMIT 1')
    .get(userId, filePath, textKey));
}

function createShareQuote({ id, userId, path: filePath, line = null, text, source = '', textKey }) {
  getDb().prepare(`INSERT INTO share_quotes (id, user_id, path, line, text, source, text_key, created_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?)`).run(id, userId, filePath, line, text, source, textKey, now());
  return getShareQuote(id);
}

function countShareQuotesSince(userId, since) {
  return getDb().prepare('SELECT COUNT(*) AS n FROM share_quotes WHERE user_id = ? AND created_at >= ?').get(userId, since).n;
}

/** 後台清單：新到舊；q 比對文字或出處。 */
function listShareQuotes({ q = '', limit = 50, offset = 0, ids = null } = {}) {
  let where = ' WHERE 1=1';
  const params = [];
  if (q) { where += ' AND (s.text LIKE ? OR s.source LIKE ? OR s.path LIKE ?)'; params.push(`%${q}%`, `%${q}%`, `%${q}%`); }
  if (Array.isArray(ids)) {
    if (!ids.length) return { total: 0, items: [] };
    where += ` AND s.id IN (${ids.map(() => '?').join(',')})`;
    params.push(...ids);
  }
  const d = getDb();
  const total = d.prepare(`SELECT COUNT(*) AS n FROM share_quotes s${where}`).get(...params).n;
  const items = d.prepare(`SELECT s.*, COALESCE(u.display_name, u.username, u.email) AS user_label
      FROM share_quotes s LEFT JOIN users u ON u.id = s.user_id${where}
      ORDER BY s.created_at DESC LIMIT ? OFFSET ?`)
    .all(...params, Math.min(Math.max(limit, 1), 500), Math.max(offset, 0)).map(plain);
  return { total, items };
}

function setShareQuoteHidden(id, hidden) {
  return getDb().prepare('UPDATE share_quotes SET hidden_at = ? WHERE id = ?').run(hidden ? now() : null, id).changes > 0;
}

// ── 活躍使用者（日活躍／週活躍） ─────────────────────────────
const HOUR_MS = 60 * 60 * 1000;
const ACTIVITY_RETENTION_MS = 400 * DAY_MS;

/** 記下使用者在 t 這個小時有活動；同一小時重複呼叫只留一列。失敗不影響請求。 */
function recordActivity(userId, t = now()) {
  if (!db || !userId) return;
  try {
    db.prepare('INSERT OR IGNORE INTO user_activity (user_id, hour) VALUES (?, ?)').run(userId, Math.floor(t / HOUR_MS));
  } catch (err) { quietLog.warn('Accounts', 'User activity could not be recorded', err); }
}

/**
 * 活躍使用者統計。「活躍」= 這段期間內至少有一次登入或已登入的使用（開網頁、同步、朗讀…），
 * 每人只算一次；停用與已刪除的帳號不算。期間以小時為單位往回推（過去 24 小時／7 天／30 天），
 * 並附上前一段同長度期間的數字供比較，以及最近 days 天（依 tz 時區切日）每天的活躍人數。
 */
function activityStats({ at = now(), tz = 'UTC', days = 14 } = {}) {
  const d = getDb();
  const curHour = Math.floor(at / HOUR_MS);
  const count = (fromHours, toHours = 0) => d.prepare(`SELECT
      COUNT(DISTINCT a.user_id) AS n,
      COUNT(DISTINCT CASE WHEN u.role = 'admin' THEN a.user_id END) AS admins
    FROM user_activity a JOIN users u ON u.id = a.user_id
    WHERE u.status = 'active' AND a.hour > ? AND a.hour <= ?`).get(curHour - fromHours, curHour - toHours);
  const win = (h) => {
    const cur = count(h);
    const prev = count(h * 2, h);
    return { count: cur.n, admins: cur.admins, previous: prev.n };
  };
  const dau = win(24);
  const wau = win(24 * 7);
  const mau = win(24 * 30);
  const total = d.prepare("SELECT COUNT(*) AS n FROM users WHERE status = 'active'").get().n;

  const n = Math.min(Math.max(parseInt(days, 10) || 14, 1), 90);
  // 依 tz 切成最近 n 個日曆日（含今天）；以當地午夜為界，日光節約時間的 23／25 小時日也不會漏掉或重複。
  // user_activity 的 hour 是 UTC 整點，以那一小時的開頭歸日。
  const dw = dayWindow(n, tz, at);
  tz = dw.tz;
  const buckets = dw.keys.map(() => new Set());
  const rows = d.prepare(`SELECT a.user_id, a.hour FROM user_activity a JOIN users u ON u.id = a.user_id
    WHERE u.status = 'active' AND a.hour >= ? AND a.hour <= ?`).all(Math.floor(dw.start / HOUR_MS), curHour);
  for (const r of rows) {
    const b = dw.bucketOf(r.hour * HOUR_MS);
    if (b >= 0) buckets[b].add(r.user_id);
  }
  const daily = dw.keys.map((date, i) => ({ date, count: buckets[i].size }));
  const since = d.prepare('SELECT MIN(hour) AS h FROM user_activity').get().h;
  return {
    tz, at, total, dau, wau, mau, daily,
    since: since == null ? null : since * HOUR_MS
  };
}

const ACTIVITY_WINDOWS = { day: 24, week: 24 * 7, month: 24 * 30 };

/**
 * 某一期間（day＝過去 24 小時、week＝過去 7 天、month＝過去 30 天）內活躍的帳號名單，
 * 依最後活躍時間新到舊。last_active_at 取該期間最後一個活動小時與 session 最近使用時間中較晚者；
 * active_days = 期間內有活動的天數（依 tz 時區切日）。只算啟用中的帳號，與 activityStats 一致。
 */
function listActiveUsers({ window: win = 'day', at = now(), tz = 'UTC', limit = 50, offset = 0 } = {}) {
  const d = getDb();
  const hours = ACTIVITY_WINDOWS[win] || ACTIVITY_WINDOWS.day;
  const curHour = Math.floor(at / HOUR_MS);
  const from = curHour - hours;
  const total = d.prepare(`SELECT COUNT(DISTINCT a.user_id) AS n FROM user_activity a JOIN users u ON u.id = a.user_id
    WHERE u.status = 'active' AND a.hour > ? AND a.hour <= ?`).get(from, curHour).n;
  const lim = Math.min(Math.max(parseInt(limit, 10) || 50, 1), 200);
  const off = Math.max(parseInt(offset, 10) || 0, 0);
  const rows = d.prepare(`SELECT u.id, u.email, u.username, u.display_name, u.role, u.created_at, u.last_login_at,
      MAX(a.hour) AS last_hour,
      (SELECT MAX(s.last_seen_at) FROM sessions s WHERE s.user_id = u.id AND s.last_seen_at <= ?) AS last_seen
    FROM user_activity a JOIN users u ON u.id = a.user_id
    WHERE u.status = 'active' AND a.hour > ? AND a.hour <= ?
    GROUP BY u.id ORDER BY last_hour DESC, u.id DESC LIMIT ? OFFSET ?`).all(at, from, curHour, lim, off).map(plain);
  const zone = validTz(tz);
  const hourStmt = d.prepare('SELECT hour FROM user_activity WHERE user_id = ? AND hour > ? AND hour <= ?');
  const users = rows.map(r => {
    const days = new Set(hourStmt.all(r.id, from, curHour).map(h => dateKey(h.hour * HOUR_MS, zone)));
    // 小時欄只到整點；同一小時內的 session 最近使用時間更精確，就用它。
    const hourStart = r.last_hour * HOUR_MS;
    const lastActive = r.last_seen && r.last_seen >= hourStart ? r.last_seen : hourStart;
    return {
      id: r.id, email: r.email, username: r.username, display_name: r.display_name, role: r.role,
      created_at: r.created_at, last_login_at: r.last_login_at,
      last_active_at: lastActive, last_active_exact: lastActive !== hourStart, active_days: days.size
    };
  });
  return { window: ACTIVITY_WINDOWS[win] ? win : 'day', total, limit: lim, offset: off, users };
}

// ── 例行維護 ─────────────────────────────────────────────────
const EVENT_RETENTION_MS = 365 * DAY_MS;
const UNVERIFIED_RETENTION_MS = 7 * DAY_MS;

function pruneExpired() {
  if (!db) return {};
  const t = now();
  const d = db;
  const sessionsRemoved = d.prepare('DELETE FROM sessions WHERE expires_at < ?').run(t).changes;
  const tokensRemoved = d.prepare('DELETE FROM email_tokens WHERE expires_at < ? OR used_at < ?').run(t, t - DAY_MS).changes;
  const eventsRemoved = d.prepare('DELETE FROM auth_events WHERE at < ?').run(t - EVENT_RETENTION_MS).changes;
  require('./internal-notes').purge(d, t);
  d.prepare('DELETE FROM user_activity WHERE hour < ?').run(Math.floor((t - ACTIVITY_RETENTION_MS) / HOUR_MS));
  // 7 天未驗證的 Email 帳號自動刪除（有第三方綁定或管理員的不刪）。
  const stale = d.prepare(`SELECT id FROM users WHERE email_verified_at IS NULL AND role = 'user' AND created_at < ?
      AND NOT EXISTS (SELECT 1 FROM user_identities i WHERE i.user_id = users.id)`).all(t - UNVERIFIED_RETENTION_MS);
  for (const row of stale) deleteUser(row.id);
  return { sessionsRemoved, tokensRemoved, eventsRemoved, unverifiedRemoved: stale.length };
}

// ── 備份 ─────────────────────────────────────────────────────
function listBackups() {
  if (!backupDir || !fs.existsSync(backupDir)) return [];
  return fs.readdirSync(backupDir)
    .filter(name => /^users-[\w.-]+\.db$/.test(name))
    .map(name => {
      const st = fs.statSync(path.join(backupDir, name));
      return { name, size: st.size, mtime: st.mtimeMs };
    })
    .sort((a, b) => b.mtime - a.mtime);
}

function resolveBackupPath(name) {
  if (!backupDir || typeof name !== 'string' || !/^users-[\w.-]+\.db$/.test(name)) return null;
  const full = path.join(backupDir, name);
  if (path.dirname(full) !== path.resolve(backupDir)) return null;
  return fs.existsSync(full) ? full : null;
}

/** 立即備份；每日例行備份同名覆寫，並只保留最近 7 份每日備份。 */
function backupNow(kind = 'manual') {
  if (!db || !backupDir) return null;
  let name;
  if (kind === 'daily') name = backupFileName('users');
  else {
    const d = new Date();
    const pad = n => String(n).padStart(2, '0');
    name = `users-manual-${d.getUTCFullYear()}${pad(d.getUTCMonth() + 1)}${pad(d.getUTCDate())}-${pad(d.getUTCHours())}${pad(d.getUTCMinutes())}${pad(d.getUTCSeconds())}.db`;
  }
  const target = path.join(backupDir, name);
  snapshotTo(target);
  const daily = listBackups().filter(b => /^users-\d{8}\.db$/.test(b.name));
  for (const old of daily.slice(BACKUP_KEEP)) {
    try { fs.rmSync(path.join(backupDir, old.name)); } catch (err) { quietLog.warn('Accounts', `Old backup ${old.name} could not be deleted`, err); }
  }
  const manual = listBackups().filter(b => b.name.startsWith('users-manual-') || b.name.startsWith('users-before-restore-'));
  for (const old of manual.slice(BACKUP_KEEP)) {
    try { fs.rmSync(path.join(backupDir, old.name)); } catch (err) { quietLog.warn('Accounts', `Old backup ${old.name} could not be deleted`, err); }
  }
  return { name, size: fs.statSync(target).size };
}

/**
 * 還原：先備份現況，關閉資料庫，換檔，重開（重開時會補跑遷移）。
 * 備份當時存在的 session 會重新生效，所以呼叫端應視需要清空 sessions。
 */
function restoreBackup(name) {
  const source = resolveBackupPath(name);
  if (!source) throw new Error('找不到這份備份');
  if (!dbPath || dbPath === ':memory:') throw new Error('記憶體資料庫無法還原');
  // 先確認來源是可開啟的 SQLite 檔。
  const probe = new DatabaseSync(source, { readOnly: true });
  try { probe.prepare('PRAGMA user_version').get(); } finally { probe.close(); }
  const d = new Date();
  const pad = n => String(n).padStart(2, '0');
  const stamp = `${d.getUTCFullYear()}${pad(d.getUTCMonth() + 1)}${pad(d.getUTCDate())}-${pad(d.getUTCHours())}${pad(d.getUTCMinutes())}${pad(d.getUTCSeconds())}`;
  // 同一秒內連續還原（例如立刻還原回剛產生的安全備份）時不能覆寫要還原的來源檔。
  let safety = `users-before-restore-${stamp}.db`;
  for (let n = 2; safety === name || fs.existsSync(path.join(backupDir, safety)); n++) safety = `users-before-restore-${stamp}-${n}.db`;
  snapshotTo(path.join(backupDir, safety));
  const keepPath = dbPath;
  const keepBackupDir = backupDir;
  close();
  for (const suffix of ['-wal', '-shm']) {
    try { fs.rmSync(keepPath + suffix, { force: true }); } catch (_) {}
  }
  fs.copyFileSync(source, keepPath);
  open({ path: keepPath, backupDir: keepBackupDir, force: true });
  startMaintenance();
  return { restored: name, safetyBackup: safety };
}

function getStatus() {
  if (!db) {
    return { available: false, error: openError ? openError.message : null };
  }
  let size = 0;
  let walSize = 0;
  if (dbPath && dbPath !== ':memory:') {
    try { size = fs.statSync(dbPath).size; } catch (_) {}
    try { walSize = fs.statSync(dbPath + '-wal').size; } catch (_) {}
  }
  return {
    available: true,
    userVersion: db.prepare('PRAGMA user_version').get().user_version,
    schemaVersion: SCHEMA_VERSION,
    lastMigrationAt,
    size,
    walSize,
    inMemory: dbPath === ':memory:',
    backupsEnabled: !!backupDir,
    users: countUsers()
  };
}

function runMaintenance() {
  if (!db) return;
  try { pruneExpired(); } catch (err) { quietLog.error('Accounts', 'Pruning expired account data failed', err); }
  try {
    if (backupDir) {
      const today = backupFileName('users');
      if (!fs.existsSync(path.join(backupDir, today))) backupNow('daily');
    }
  } catch (err) {
    // 每小時會再試一次；備份一直失敗時站長必須看得到
    quietLog.error('Accounts', `Daily account backup to ${backupDir} failed`, err, { everyMs: 6 * HOUR_MS });
  }
}

/** 每小時清過期資料，並確保當天有一份每日備份。 */
function startMaintenance() {
  if (maintenanceTimer || !db) return;
  maintenanceTimer = setInterval(runMaintenance, 60 * 60 * 1000);
  if (maintenanceTimer.unref) maintenanceTimer.unref();
  // 啟動後稍等再跑第一次（清過期資料、當天第一份備份），不拖慢開機。
  const first = setTimeout(runMaintenance, 60 * 1000);
  if (first.unref) first.unref();
}

module.exports = {
  open,
  close,
  isAvailable,
  getOpenError,
  getDataDir,
  getDb,
  tx,
  sha256,
  normalizeEmail,
  SCHEMA_VERSION,
  // settings
  getSetting,
  setSetting,
  getJsonSetting,
  setJsonSetting,
  // users
  getUserById,
  getUserByEmail,
  getUserByUsername,
  createUser,
  updateUser,
  deleteUser,
  countUsers,
  countActiveAdmins,
  listUsers,
  // identities
  getIdentity,
  listIdentities,
  linkIdentity,
  unlinkIdentity,
  // email tokens
  createEmailToken,
  consumeEmailToken,
  peekEmailToken,
  deleteEmailTokens,
  // invites
  createInvite,
  listInvites,
  revokeInvite,
  useInvite,
  peekInvite,
  takeInvite,
  createUserWithInvite,
  // sessions
  createSession,
  getSessionByToken,
  touchSession,
  markSessionReauth,
  deleteSessionById,
  deleteSessionByToken,
  deleteUserSessions,
  listUserSessions,
  countActiveSessions,
  clampUserSessions,
  // activity
  recordActivity,
  activityStats,
  listActiveUsers,
  // share quotes
  getShareQuote,
  getShareQuoteByPrefix,
  findShareQuote,
  createShareQuote,
  countShareQuotesSince,
  listShareQuotes,
  setShareQuoteHidden,
  // events
  logEvent,
  listEvents,
  countEventsSince,
  lastEvent,
  // maintenance & backups
  pruneExpired,
  runMaintenance,
  startMaintenance,
  listBackups,
  resolveBackupPath,
  backupNow,
  restoreBackup,
  getStatus
};
