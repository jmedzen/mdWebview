/**
 * @file lib/search-ctx.js — 全庫搜尋的長上下文分兩次送（2026-12-23 性能審計第 5 項）
 *
 * 每部經只有前幾處帶長上下文 ctx（lib/text.js trimSearchCtx），但結果分散在幾百部經時加起來仍很大：
 * 實測「應無所住」564 部，回應 525 KB（brotli）裡六成是還沒捲到的 ctx。
 * 第一次回應只帶排在前面的 maxFiles 部；其餘留在伺服器的搜尋快取裡，讀者往下捲時前端用
 * 同一個網址加 &ctxfrom=<第幾部>&ctxn=<幾部> 來拿（search-view.js srpFillBatchCtx）。
 */
'use strict';

const { trimSearchCtx } = require('./text');

const held = new WeakMap(); // 搜尋回應 → [[file, [[line, ctx, ctxAt], …]], …]（依結果順序；前 maxFiles 部是空的）

/**
 * 就地修剪 results，並把拿掉的 ctx 記在 data 名下。
 * @param {object} data 要送出的搜尋回應（data.results 就是 results）
 */
function hold(data, perFile, maxFiles) {
  const results = trimSearchCtx(data.results, perFile);
  const files = new Map();
  for (const r of results) {
    let list = files.get(r.file);
    if (!list) files.set(r.file, (list = []));
    if (files.size <= maxFiles || r.ctx === undefined) continue;
    list.push([r.line, r.ctx, r.ctxAt]);
    delete r.ctx;
    delete r.ctxAt;
  }
  held.set(data, Array.from(files));
  return data;
}

/** 從第 from 部起 count 部經的 ctx：{ ctx: { file: [[line, ctx, ctxAt], …] } }。 */
function slice(data, from, count) {
  const list = held.get(data) || [];
  return { ctx: Object.fromEntries(list.slice(from, from + count).filter(([, items]) => items.length)) };
}

/** 解析 ctxfrom／ctxn；沒帶 ctxfrom 回 null。 */
function parseQuery(query) {
  const from = Number(query.ctxfrom);
  if (!Number.isFinite(from) || from <= 0) return null;
  const n = Number(query.ctxn);
  return { from: Math.floor(from), count: Number.isFinite(n) && n > 0 ? Math.min(Math.floor(n), 1500) : 40 };
}

module.exports = { hold, slice, parseQuery };
