'use strict';

/**
 * 跨平台目錄遞迴監聽器（經庫、字典資料夾共用）。
 *
 * macOS / Windows 原生支援 recursive: true；
 * Linux（如 Docker 容器）的 inotify 不支援遞迴，這裡自己遍歷子目錄、逐一綁定，
 * 讓容器內深層目錄新增／刪除檔案時仍能即時收到事件。
 *
 * Linux 分支每個目錄只掛一個監聽（以絕對路徑為鍵）。以前每收到一個「檔名是資料夾」的事件，
 * 就把那個資料夾連同整棵子樹再掛一次：同步工具（rsync -t、Synology Drive、cp -a）或 chmod、
 * 改名一動到資料夾的時間戳或權限，監聽就整棵翻倍，永不釋放；碰到 inotify 上限後新的監聽
 * 靜靜失敗，新加的經文不再自動重建索引。（記憶體審計 #1，2026-12）
 */

const fs = require('fs');
const path = require('path');

/**
 * @param {string} rootDir
 * @param {(eventType: string, relPath: string) => void} onEvent
 * @param {object} [opts]
 * @param {{ warn?: Function, error?: Function }} [opts.logger]
 * @param {string} [opts.platform] - 測試用，預設 process.platform
 * @returns {{ close: () => void, size: () => number, dirs: () => string[] }}
 */
function watchTreeRecursive(rootDir, onEvent, opts = {}) {
  const logger = opts.logger || null;
  const platform = opts.platform || process.platform;
  const watchers = new Map(); // 目錄絕對路徑 → FSWatcher
  const ids = new Map(); // 目錄絕對路徑 → 掛上監聽時的目錄身分（見 dirId）
  let closed = false;
  let limitWarned = false;

  function drop(dir) {
    const w = watchers.get(dir);
    if (!w) return;
    watchers.delete(dir);
    ids.delete(dir);
    try { w.close(); } catch (_) {}
  }

  /** 拿掉某個目錄和它底下所有子目錄的監聽（資料夾被刪掉或改名搬走時）。 */
  function dropTree(dir) {
    const prefix = dir + path.sep;
    for (const k of [...watchers.keys()]) {
      if (k === dir || k.startsWith(prefix)) drop(k);
    }
  }

  /**
   * 目錄的身分。整個資料夾被換掉（刪除再複製、改名替換）後路徑相同，舊監聽卻還綁在舊目錄上，
   * 之後的更新都收不到（審計 2026-12-23 #6）。inode 編號會被重用，所以連建立時間一起比。
   */
  function dirId(dir) {
    try {
      const s = fs.statSync(dir, { bigint: true });
      return `${s.dev}:${s.ino}:${s.birthtimeNs}`;
    } catch (_) { return ''; }
  }

  function warnLimit(dir, err) {
    if (limitWarned || !logger || !logger.warn) return;
    limitWarned = true;
    logger.warn('Index', `Cannot watch more directories (${err.code}); new files under ${dir} may not be picked up. Consider raising fs.inotify.max_user_watches.`);
  }

  function attachWatchers(dir) {
    if (closed) return;
    const id = dirId(dir);
    if (watchers.has(dir) && ids.get(dir) !== id) dropTree(dir);
    if (!watchers.has(dir)) {
      let w;
      try {
        w = fs.watch(dir, (eventType, filename) => {
          if (closed) return;
          if (filename) {
            const full = path.join(dir, String(filename));
            fs.stat(full, (err, stats) => {
              if (closed) return;
              if (err) { if (err.code === 'ENOENT') dropTree(full); return; }
              if (stats.isDirectory() && !path.basename(full).startsWith('.')) attachWatchers(full);
            });
          }
          onEvent(eventType, filename ? path.relative(rootDir, path.join(dir, String(filename))) : '');
        });
      } catch (err) {
        if (err && (err.code === 'ENOSPC' || err.code === 'EMFILE')) warnLimit(dir, err);
        else if (err && err.code !== 'ENOENT' && logger && logger.warn) logger.warn('Index', `Cannot watch ${dir} (${err.code || err.message}); changes there need a manual rebuild.`);
        return;
      }
      // 監聽的目錄被刪掉時有些平台會發 error；沒有處理器會變成未捕捉的例外。
      w.on('error', () => dropTree(dir));
      watchers.set(dir, w);
      ids.set(dir, id);
    }
    let entries;
    try {
      entries = fs.readdirSync(dir, { withFileTypes: true });
    } catch (_) {
      return;
    }
    for (const ent of entries) {
      if (ent.isDirectory() && !ent.name.startsWith('.')) {
        attachWatchers(path.join(dir, ent.name));
      }
    }
  }

  try {
    if (platform === 'darwin' || platform === 'win32') {
      const w = fs.watch(rootDir, { recursive: true }, onEvent);
      w.on('error', () => {});
      watchers.set(rootDir, w);
    } else {
      attachWatchers(path.resolve(rootDir));
    }
  } catch (err) {
    if (logger && logger.error) logger.error('Index', 'Failed to watch directory: ' + rootDir, err);
  }

  return {
    close() {
      closed = true;
      for (const w of watchers.values()) {
        try { w.close(); } catch (_) {}
      }
      watchers.clear();
      ids.clear();
    },
    size() { return watchers.size; },
    dirs() { return [...watchers.keys()]; }
  };
}

module.exports = { watchTreeRecursive };
