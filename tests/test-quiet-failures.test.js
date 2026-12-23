/**
 * @file tests/test-quiet-failures.test.js
 * 「失敗了也照常往下走」的地方要留紀錄或提示：lib/quiet-log.js 的節流、Logger.warn 不丟掉錯誤原因、
 * 帳號備份與稽核失敗看得到，以及讀者端存不下書籤／劃線時會提醒。
 */
'use strict';
const { test, describe, after } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const vm = require('vm');

const ROOT = path.resolve(__dirname, '..');
const TMP = fs.mkdtempSync(path.join(os.tmpdir(), 'mdwebview-quiet-'));
process.env.LOG_DIR = TMP;
process.env.INDEX_DIR = TMP;

const quietLog = require('../lib/quiet-log');
const { Logger, systemLogBuffer, setErrorSink } = require('../lib/logger');
const { terminateWorkerPools } = require('../lib/worker-pool');
const db = require('../lib/db');

after(async () => {
  await terminateWorkerPools().catch(() => {});
  try { fs.rmSync(TMP, { recursive: true, force: true }); } catch (_) {}
});

const last = () => systemLogBuffer[systemLogBuffer.length - 1];

describe('lib/quiet-log.js', () => {
  test('同一件事一段時間只記一次，下一次附上略過幾次', () => {
    quietLog._reset();
    assert.equal(quietLog.warn('T', 'disk write failed', new Error('ENOSPC'), { everyMs: 1e6 }), true);
    assert.equal(last().level, 'WARN');
    assert.equal(last().message, 'disk write failed: ENOSPC');
    const n = systemLogBuffer.length;
    assert.equal(quietLog.warn('T', 'disk write failed', new Error('ENOSPC'), { everyMs: 1e6 }), false);
    assert.equal(quietLog.warn('T', 'disk write failed', new Error('ENOSPC'), { everyMs: 1e6 }), false);
    assert.equal(systemLogBuffer.length, n);
    assert.equal(quietLog.warn('T', 'disk write failed', new Error('ENOSPC'), { everyMs: 0 }), true);
    assert.match(last().message, /2 similar suppressed/);
  });

  test('不同訊息、不同 key 分開算', () => {
    quietLog._reset();
    assert.equal(quietLog.warn('T', 'a.md unreadable'), true);
    assert.equal(quietLog.warn('T', 'b.md unreadable'), true);
    assert.equal(quietLog.warn('T', 'x', null, { key: 'k' }), true);
    assert.equal(quietLog.warn('T', 'y', null, { key: 'k' }), false);
  });

  test('單獨載入時不把 logger（工作執行緒）帶起來', () => {
    const { execFileSync } = require('child_process');
    const out = execFileSync(process.execPath, ['-e',
      "const q=require('./lib/quiet-log');q.warn('T','alone',new Error('why'));console.log(Object.keys(require.cache).some(k=>/worker-pool/.test(k)))"],
      { cwd: ROOT, timeout: 20000, stdio: ['ignore', 'pipe', 'ignore'] }).toString();
    assert.equal(out.trim(), 'false');
  });
});

describe('Logger.warn', () => {
  test('第 3 個參數放了 Error：原因併進訊息', () => {
    Logger.warn('Index', 'Failed to read cache', new Error('bad magic'));
    assert.equal(last().message, 'Failed to read cache: bad magic');
    assert.equal(last().ip, '127.0.0.1');
  });
});

describe('帳號資料庫', () => {
  test('每日備份失敗會進近期錯誤', (t) => {
    quietLog._reset();
    const blocked = path.join(TMP, 'not-a-folder');
    fs.writeFileSync(blocked, 'x');
    const dir = path.join(TMP, 'backups');
    if (!db.open({ path: path.join(TMP, 'users.db'), backupDir: dir, force: true })) return t.skip('沒有 node:sqlite');
    fs.rmSync(dir, { recursive: true, force: true });
    fs.renameSync(blocked, dir); // 備份資料夾的位置變成一個檔案：寫不進去
    const got = [];
    setErrorSink(e => got.push(e));
    try { db.runMaintenance(); } finally { setErrorSink(null); db.close(); }
    assert.ok(got.some(e => /Daily account backup .* failed/.test(e.message)), JSON.stringify(got));
  });
});

describe('讀者端', () => {
  function client({ ok, user }) {
    const toasts = [];
    const ctx = { window: { addEventListener() {} }, document: { addEventListener() {}, visibilityState: 'visible' }, navigator: {}, setTimeout: () => 0, clearTimeout() {}, console, Date, Map, Object, Number, JSON, Math, Array, Set, Promise };
    ctx.window.window = ctx.window;
    ctx.globalThis = ctx.window;
    vm.runInNewContext(fs.readFileSync(path.join(ROOT, 'library-sync-client.js'), 'utf8'), ctx);
    const state = { bookmarks: [{ filePath: 'a.md', ts: 1 }], recentFiles: [{ filePath: 'a.md', ts: 1 }], highlights: [], account: {} };
    const mod = ctx.window.MdwLibrarySyncClient.create({
      $: () => null, STORAGE_KEYS: { BOOKMARKS: 'b', RECENT_FILES: 'h', HIGHLIGHTS: 'l', SYNC_META: 'm' }, state,
      librarySnap: { b: new Map(), h: new Map(), l: new Map() },
      storage: { getJson: (k, d) => d, setJson: () => ok },
      log: { warn() {}, error() {}, info() {} }, showToast: (m, t) => toasts.push([m, t])
    });
    return { mod, toasts };
  }

  test('書籤存不下會提醒，連續操作只說一次；自動記的歷程不提醒', () => {
    const { mod, toasts } = client({ ok: false });
    mod.persistLibrary('h');
    mod.persistLibrary('b', { progressOnly: true });
    assert.equal(toasts.length, 0);
    mod.persistLibrary('b');
    mod.persistLibrary('b');
    assert.equal(toasts.length, 1);
    assert.equal(toasts[0][1], 'warning');
    assert.match(toasts[0][0], /存不下/);
  });

  test('存得下就不出聲', () => {
    const { mod, toasts } = client({ ok: true });
    mod.persistLibrary('b');
    assert.equal(toasts.length, 0);
  });

  test('log.error 只回報程式錯誤，不回報斷網、伺服器回的錯誤與取消', () => {
    const src = fs.readFileSync(path.join(ROOT, 'app.js'), 'utf8');
    const m = src.match(/function isUnexpectedError\(err\) \{[\s\S]*?\n  \}/);
    assert.ok(m);
    const f = vm.runInNewContext(`(${m[0]})`);
    assert.equal(f(new TypeError("Cannot read properties of undefined (reading 'x')")), true);
    assert.equal(f(new TypeError('Failed to fetch')), false);
    assert.equal(f(new TypeError('Load failed')), false);
    assert.equal(f(Object.assign(new Error('找不到'), { status: 404 })), false);
    assert.equal(f(Object.assign(new Error('x'), { name: 'AbortError' })), false);
    assert.equal(f(new Error('HTTP 500')), false);
  });

  test('離線檔刪不掉時不說「已清除」', () => {
    const src = fs.readFileSync(path.join(ROOT, 'account-ui.js'), 'utf8');
    assert.match(src, /else if \(!offlineCleared\) showToast\(/);
    assert.match(src, /if \(!out\.ok && out\.status !== 401\) showToast\(/);
  });
});
