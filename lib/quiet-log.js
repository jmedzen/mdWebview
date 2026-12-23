/**
 * @file lib/quiet-log.js — 給「失敗了也照常往下走」的地方用的記錄工具
 *
 * 很多錯誤刻意不影響請求（統計少記一筆、快取寫不進去、某個資料夾讀不到就跳過），
 * 以前整個吞掉，出事時日誌裡什麼都沒有。這裡把原因記下來，但同一件事一段時間內只記一次，
 * 免得磁碟滿了或資料庫鎖住時，每個請求都寫一行。被略過的次數會附在下一次的訊息裡。
 *
 * logger 用「已經載入才用」的方式取得：lib/logger.js 會啟動工作執行緒，
 * 單獨載入 lib/db.js 之類的程式（例如測試、指令稿）不該因為記一行錯誤就把它們帶起來；
 * 那種情況退回 console。
 */
'use strict';

const DEFAULT_EVERY_MS = 10 * 60 * 1000;
const MAX_KEYS = 500;
const seen = new Map(); // key → { at, skipped }

function getLogger() {
  const mod = require.cache[require.resolve('./logger')];
  return mod && mod.exports && mod.exports.Logger ? mod.exports.Logger : null;
}

/** 檔案或資料夾不存在：多半是正常情況（第一次啟動、剛被刪掉），呼叫端可用來略過。 */
function isMissing(err) {
  return !!err && (err.code === 'ENOENT' || err.code === 'ENOTDIR');
}

/** 這個 key 現在該不該記；回傳 -1（不記）或上次之後略過的次數。 */
function due(key, everyMs, now) {
  const s = seen.get(key);
  if (s && now - s.at < everyMs) { s.skipped++; return -1; }
  seen.delete(key);
  seen.set(key, { at: now, skipped: 0 });
  if (seen.size > MAX_KEYS) seen.delete(seen.keys().next().value);
  return s ? s.skipped : 0;
}

function write(level, tag, msg, err, opts) {
  const o = opts || {};
  const skipped = due(`${level}|${tag}|${o.key || msg}`, o.everyMs === undefined ? DEFAULT_EVERY_MS : o.everyMs, Date.now());
  if (skipped < 0) return false;
  const text = skipped ? `${msg} (${skipped} similar suppressed)` : msg;
  const detail = err ? `: ${err.message || err}` : '';
  try {
    const logger = getLogger();
    if (!logger) console[level](`[${tag}] ${text}${detail}`);
    else if (level === 'error') logger.error(tag, text, err || null);
    else logger.warn(tag, text + detail);
  } catch (_) { /* 記錄失敗不可影響原本的流程 */ }
  return true;
}

/**
 * 記一筆警告／錯誤，同一個 key 在 everyMs 內只記一次（預設 10 分鐘）。
 * error 會進後台「近期錯誤」與報表信：只用在需要站長處理的事（備份失敗、稽核寫不進去）。
 * @param {string} tag
 * @param {string} msg
 * @param {Error|null} [err]
 * @param {{key?:string, everyMs?:number}} [opts] key 預設就是 msg；訊息含檔名時各檔分開算
 * @returns {boolean} 這次有沒有真的寫
 */
const warn = (tag, msg, err, opts) => write('warn', tag, msg, err, opts);
const error = (tag, msg, err, opts) => write('error', tag, msg, err, opts);

module.exports = { warn, error, isMissing, _reset: () => seen.clear() };
