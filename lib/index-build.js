/**
 * @file lib/index-build.js — 在工作執行緒建立、合併全文雙字索引（2026-12-23 性能審計第 3、4 項）
 *
 * 用自己的執行緒，不佔用 lib/worker-pool.js 的索引執行緒池：那個池同時要回答搜尋，
 * 一段斷詞要跑好幾秒，排在前面會讓搜尋跟著等。執行緒做完就結束，記憶體一併還給系統。
 */
'use strict';

const os = require('os');
const path = require('path');
const { Worker } = require('worker_threads');
const { PackedBigrams } = require('./bigram-store');

const WORKER_FILE = path.join(__dirname, 'index-build-worker.js');
const ABORT_POLL_MS = 250;
/** 每段約多少位元組的原文：小一點各執行緒才分得平均，太小則合併時段數太多。 */
const PART_BYTES = 64 * 1024 * 1024;

/** 同時斷詞的執行緒數：留至少一核給網站，最多 4 條（再多只是多吃記憶體）。 */
function defaultThreads() { return Math.max(1, Math.min(4, (os.cpus().length || 2) - 1)); }

/** 把工作依序切成幾段，每段約 partBytes；順序不變，段落編號才會一段比一段大。 */
function splitTasks(tasks, partBytes = PART_BYTES) {
  const parts = [];
  let cur = [];
  let bytes = 0;
  for (const t of tasks) {
    const size = t.units.reduce((n, u) => n + (u.byteLength || 0), 0);
    if (cur.length && bytes + size > partBytes) { parts.push(cur); cur = []; bytes = 0; }
    cur.push(t);
    bytes += size;
  }
  if (cur.length) parts.push(cur);
  return parts;
}

/**
 * 開 count 條執行緒，把 jobs 依序發給有空的；回傳依 jobs 順序排好的結果。
 * isAborted() 變成 true 就全部停掉並回傳 null。
 */
function runJobs(jobs, count, isAborted) {
  return new Promise((resolve, reject) => {
    const results = new Array(jobs.length);
    const workers = [];
    let next = 0, done = 0, settled = false;
    const finish = (fn, value) => {
      if (settled) return;
      settled = true;
      clearInterval(timer);
      for (const w of workers) w.terminate().catch(() => {});
      fn(value);
    };
    const timer = setInterval(() => { if (isAborted()) finish(resolve, null); }, ABORT_POLL_MS);
    if (!jobs.length) { finish(resolve, results); return; }
    for (let i = 0; i < Math.min(count, jobs.length); i++) {
      const w = new Worker(WORKER_FILE);
      workers.push(w);
      let idx = -1;
      const give = () => { if (next < jobs.length) { idx = next++; w.postMessage(jobs[idx]); } };
      w.on('message', (m) => {
        if (settled) return;
        if (!m.ok) { finish(reject, Object.assign(new Error(m.error), { code: m.code })); return; }
        results[idx] = m.result;
        jobs[idx] = null;
        if (isAborted()) { finish(resolve, null); return; } // 每段做完也問一次，不只靠計時器
        if (++done === jobs.length) finish(resolve, results); else give();
      });
      w.on('error', (err) => finish(reject, err));
      w.on('exit', (code) => finish(reject, new Error(`index build worker exited (${code})`)));
      give();
    }
  });
}

const toPacked = (r) => new PackedBigrams(r.keys, r.offsets, r.postings, r.extra);

/**
 * 整個重建。tasks 依段落編號由小到大。中途中止回 null。
 * @param {Array} tasks
 * @param {{ isAborted?: () => boolean, threads?: number, partBytes?: number }} [opts]
 * @returns {Promise<PackedBigrams|null>}
 */
async function buildInWorkers(tasks, opts = {}) {
  const isAborted = opts.isAborted || (() => false);
  const jobs = splitTasks(tasks, opts.partBytes).map(t => ({ type: 'part', tasks: t }));
  const parts = await runJobs(jobs, opts.threads || defaultThreads(), isAborted);
  if (!parts) return null;
  if (parts.length === 1) return toPacked(parts[0]);
  const merged = await runJobs([{ type: 'merge-parts', parts }], 1, isAborted);
  return merged && toPacked(merged[0]);
}

/** 放不在共用記憶體裡的陣列（舊格式轉來的）先複製一份，免得傳給執行緒時每次都整份複製兩遍。 */
function share(arr) {
  if (arr.buffer instanceof SharedArrayBuffer) return arr;
  const out = new Uint32Array(new SharedArrayBuffer(arr.length * 4));
  out.set(arr);
  return out;
}

/**
 * 增量更新的合併（給 lib/index-incremental.js 的 merge）。
 * @param {{ old: PackedBigrams, remap: Int32Array, tasks: Array }} job
 * @param {() => boolean} [isAborted]
 * @returns {Promise<PackedBigrams|null>}
 */
async function mergeInWorker({ old, remap, tasks }, isAborted = () => false) {
  const shared = { keys: share(old.keys), offsets: share(old.offsets), postings: share(old.postings), extra: old.extra };
  const r = await runJobs([{ type: 'merge-delta', old: shared, remap, tasks }], 1, isAborted);
  return r && toPacked(r[0]);
}

module.exports = { buildInWorkers, mergeInWorker, splitTasks, defaultThreads };
