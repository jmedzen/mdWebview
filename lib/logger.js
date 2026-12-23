/**
 * @file lib/logger.js — System Logger and In-Memory Buffer
 */

const net = require('net');
const { MAX_LOG_BUFFER, IS_SINGLE_USER } = require('./constants');
const { getClientIP, getCrawlerName } = require('./utils');
const { appendToPersistentLog, queueAnalyticsStoreEntry, getAnalyticsEventId, setInMemoryLogBufferRef, assignAnalyticsEventSeq } = require('./analytics');
const { sanitizeShareFields } = require('./share-stats');

const systemLogBuffer = [];
setInMemoryLogBufferRef(systemLogBuffer);

// 突發錯誤洪水抑制（例如 broken pipe EPIPE 或重複未捕獲例外）：
// 同一秒內相同 tag+level+message 超過上限時不再寫入持久化 jsonl，防止單日暴增數萬行。
let burstWindowStart = 0;
let burstKey = '';
let burstCount = 0;
const BURST_WINDOW_MS = 1000;
const BURST_MAX_PER_WINDOW = 5;

function shouldPersistEntry(entry) {
  // DEBUG 等級（如靜態資源 GET /style.css、/vendor/*）僅留於記憶體環狀緩衝，
  // 除非顯式開啟 DEBUG 環境變數，否則不落地寫入 access-*.jsonl，大幅降低日常 I/O 與檔案體積。
  if (entry.level === 'DEBUG' && !process.env.DEBUG) {
    return false;
  }
  const now = Date.now();
  const key = `${entry.level}:${entry.tag}:${entry.message}`;
  if (key === burstKey && (now - burstWindowStart) < BURST_WINDOW_MS) {
    burstCount++;
    if (burstCount > BURST_MAX_PER_WINDOW) {
      return false;
    }
  } else {
    burstKey = key;
    burstWindowStart = now;
    burstCount = 1;
  }
  return true;
}

function safeDecodeURI(str) {
  if (typeof str !== 'string' || !str.includes('%')) return str;
  try {
    return decodeURIComponent(str);
  } catch (_) {
    return str.replace(/(?:%[0-9A-Fa-f]{2})+/g, (match) => {
      try {
        return decodeURIComponent(match);
      } catch (_) {
        return match;
      }
    });
  }
}

function safeDecodeURIComponent(str) {
  if (typeof str !== 'string') return str;
  try {
    return decodeURIComponent(str);
  } catch (_) {
    return str;
  }
}

function extractIpFromParam(reqOrIp) {
  if (!reqOrIp) return '127.0.0.1';
  if (typeof reqOrIp === 'string') {
    const clean = reqOrIp.startsWith('::ffff:') ? reqOrIp.substring(7) : reqOrIp;
    return net.isIP(clean) ? clean.substring(0, 45) : '127.0.0.1';
  }
  if (typeof reqOrIp === 'object' && (reqOrIp.headers || reqOrIp.socket)) {
    return getClientIP(reqOrIp);
  }
  return '127.0.0.1';
}

/**
 * 寫入一筆結構化日誌（記憶體緩衝、jsonl 檔、分析聚合）。
 * 這裡是唯一的 URL 解碼點；Logger.info/warn/debug/error 一律傳入原始訊息字串，
 * 由本函式單次解碼，避免 `%2520` 被解碼兩次而破壞結構化欄位。
 * @param {string} level
 * @param {string} tag
 * @param {string|object} msg
 * @param {object|string} [reqOrIp]
 * @param {object} [extra]
 */
function pushToLogBuffer(level, tag, msg, reqOrIp = '127.0.0.1', extra = {}) {
  let messageStr = (typeof msg === 'object' && msg !== null) ? (msg.stack || msg.message || JSON.stringify(msg)) : String(msg);
  messageStr = safeDecodeURI(messageStr);

  if (messageStr.length > 2000) {
    messageStr = messageStr.substring(0, 2000) + '… [truncated]';
  }

  const clientIp = extractIpFromParam(reqOrIp);
  const crawlerName = (extra && extra.bot) || (reqOrIp && typeof reqOrIp === 'object' && reqOrIp.headers ? getCrawlerName(reqOrIp, extra.queryObj || null) : null);
  const isBot = Boolean(extra && extra.isBot !== undefined ? extra.isBot : crawlerName);

  let safePath = extra.path;
  if (safePath && typeof safePath === 'string' && safePath.length > 500) {
    safePath = safePath.substring(0, 500) + '…';
  }

  // query 超過 300 字元時比照 message/path 加上省略標記，避免靜默截斷造成分析資料落差。
  let safeQuery = extra.query;
  if (safeQuery && typeof safeQuery === 'string' && safeQuery.length > 300) {
    safeQuery = safeQuery.substring(0, 300) + '…';
  }

  // 早安圖事件（tag ShareCard）的結構化欄位，只留認得的鍵（見 lib/share-stats.js）。
  const share = extra && extra.share ? sanitizeShareFields(extra.share) : null;

  const entry = {
    id: '',
    timestamp: new Date().toISOString(),
    level,
    tag,
    ip: clientIp,
    message: messageStr,
    ...(isBot ? { isBot: true } : {}),
    ...(crawlerName ? { bot: crawlerName } : {}),
    ...(safePath ? { path: safePath } : {}),
    ...(safeQuery ? { query: String(safeQuery) } : {}),
    ...(extra.durationMs ? { durationMs: extra.durationMs } : {}),
    ...(share ? { share } : {})
  };
  // 指派單調序號後才計算 id，使相同 tuple 的事件仍可區分 (F8)；序號會隨 jsonl 持久化。
  assignAnalyticsEventSeq(entry);
  entry.id = getAnalyticsEventId(entry);

  systemLogBuffer.push(entry);
  if (systemLogBuffer.length > MAX_LOG_BUFFER) {
    systemLogBuffer.shift();
  }

  // 單機模式：仍保留記憶體環狀緩衝（除錯與「系統日誌」面板需要），
  // 但不落地為 jsonl、也不進入流量分析聚合。理由有兩個：
  //   1. 隱私——單一使用者的每一次點擊都是自己的閱讀行為，沒有分析價值，
  //      沒有理由在磁碟上留下逐次瀏覽紀錄。
  //   2. 寫入量——桌面版的使用者資料夾不該為了沒人看的統計而持續增長。
  if (IS_SINGLE_USER) return;

  if (!shouldPersistEntry(entry)) return;

  appendToPersistentLog(entry);
  queueAnalyticsStoreEntry(entry);
}

/**
 * Make a message safe for a single console line. Messages are URL-decoded for
 * readability, so a request like `?q=%0A[ERROR] fake` would otherwise print a
 * forged, separate log line into `docker logs`. CR/LF, other C0/C1 controls
 * and Unicode line separators are shown as escapes instead. (The jsonl and
 * in-memory entries are JSON-encoded and unaffected.)
 */
function sanitizeConsoleLine(str) {
  return String(str).replace(/[\u0000-\u0008\u000a-\u001f\u007f-\u009f\u2028\u2029]/g, (c) => {
    if (c === '\n') return '\\n';
    if (c === '\r') return '\\r';
    return '\\u' + c.charCodeAt(0).toString(16).padStart(4, '0');
  });
}

const Logger = {
  formatTimestamp() {
    return new Date().toISOString();
  },
  /**
   * INFO 層級記錄。console 輸出的解碼版本僅供顯示；交由 pushToLogBuffer 寫入的訊息
   * 一律保持原始字串，由該函式單次解碼，避免 `%2520` 被解碼兩次而破壞結構化欄位。
   * @param {string} tag
   * @param {string} msg
   * @param {object|string} [reqOrIp] HTTP request 或 IP 字串
   * @param {object} [extra]
   */
  info(tag, msg, reqOrIp = '127.0.0.1', extra = {}) {
    const decoded = sanitizeConsoleLine(safeDecodeURI(msg));
    const ip = extractIpFromParam(reqOrIp);
    pushToLogBuffer('INFO', tag, msg, reqOrIp, extra);
    console.log(`[${this.formatTimestamp()}] [INFO] [${tag}] [IP:${ip}] ${decoded}`);
  },
  warn(tag, msg, reqOrIp = '127.0.0.1', extra = {}) {
    // 防呆：把 Error 放在第 3 個參數（和 error() 的順序搞混）時，原因併進訊息，不要整個丟掉。
    if (reqOrIp instanceof Error) {
      msg = `${msg}: ${reqOrIp.message || reqOrIp}`;
      reqOrIp = '127.0.0.1';
    }
    const decoded = sanitizeConsoleLine(safeDecodeURI(msg));
    const ip = extractIpFromParam(reqOrIp);
    pushToLogBuffer('WARN', tag, msg, reqOrIp, extra);
    console.warn(`[${this.formatTimestamp()}] [WARN] [${tag}] [IP:${ip}] ${decoded}`);
  },
  /**
   * ERROR 層級記錄。`err` 為第 3 個參數；若誤將 request 物件放在此位置，
   * 會被偵測並平移至 reqOrIp，同時將 err 視為不存在，避免訊息變成 "[object Object]" 並遺失 IP。
   * 與 info/warn 相同，寫入緩衝的訊息保持原始字串，由 pushToLogBuffer 單次解碼。
   * @param {string} tag
   * @param {string} msg
   * @param {Error|object|null} [err]
   * @param {object|string} [reqOrIp]
   * @param {object} [extra]
   */
  error(tag, msg, err, reqOrIp = '127.0.0.1', extra = {}) {
    // 防呆：request 形狀的物件 (具 headers 或 socket 且非 Error) 誤放 err 欄位時平移至 reqOrIp。
    if (err && typeof err === 'object' && !(err instanceof Error) &&
        (err.headers || err.socket)) {
      reqOrIp = err;
      err = null;
      if (extra === undefined || extra === null) extra = {};
    }
    const combined = err ? `${msg}: ${err.message || err}` : msg;
    const decodedMsg = sanitizeConsoleLine(safeDecodeURI(combined));
    const ip = extractIpFromParam(reqOrIp);
    pushToLogBuffer('ERROR', tag, combined, reqOrIp, extra);
    if (errorSink) {
      try { errorSink({ source: 'server', tag, message: combined, stack: err && err.stack ? String(err.stack) : '' }); } catch (_) { /* 不可讓記錄錯誤本身出錯 */ }
    }
    console.error(`[${this.formatTimestamp()}] [ERROR] [${tag}] [IP:${ip}] ${decodedMsg}`, err ? (err.stack || err) : '');
  },
  debug(tag, msg, reqOrIp = '127.0.0.1', extra = {}) {
    const decoded = sanitizeConsoleLine(safeDecodeURI(msg));
    const ip = extractIpFromParam(reqOrIp);
    pushToLogBuffer('DEBUG', tag, msg, reqOrIp, extra);
    if (process.env.DEBUG) {
      console.log(`[${this.formatTimestamp()}] [DEBUG] [${tag}] [IP:${ip}] ${decoded}`);
    }
  }
};

/**
 * 錯誤收集器（lib/error-store.js 的 record）。由 server.js 開機時接上；
 * 每次 Logger.error 都轉交一份，後台「近期錯誤」與報表信才看得到。
 */
let errorSink = null;
function setErrorSink(fn) { errorSink = typeof fn === 'function' ? fn : null; }

const { setWorkerPoolLogger } = require('./worker-pool');
setWorkerPoolLogger(Logger);

module.exports = {
  systemLogBuffer,
  pushToLogBuffer,
  Logger,
  safeDecodeURI,
  safeDecodeURIComponent,
  extractIpFromParam,
  sanitizeConsoleLine,
  setErrorSink
};
