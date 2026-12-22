/**
 * @file lib/search-guard.js — 全文搜尋的資源上限
 *
 * - 查詢字數與詞數上限：太長的查詢回 400（一般查詢遠低於此）。
 * - 同時進行的「全庫逐檔掃描」上限：索引幫不上忙時（索引還沒建好、查標點或拉丁字母）
 *   會逐檔讀整個經藏，同時太多就回 503 請稍後再試，不讓整台伺服器被拖慢。
 *   單檔搜尋、檔名搜尋、索引已縮小範圍的搜尋不受此限。
 * - 頁內搜尋（/api/search-file）與辭典全文搜尋（/api/dict-search）套用同樣的字數與詞數上限；
 *   辭典逐檔掃描另有自己的名額 MAX_DICT_SCANS。
 */

'use strict';

const MAX_QUERY_CHARS = 500;
const MAX_TERMS = 20;
const MAX_FULL_SCANS = 2;
const RETRY_AFTER_SEC = 3;

// 辭典全文搜尋：索引縮小不了範圍（例如只查一個字）時會逐檔讀選到的辭典
const MAX_DICT_SCANS = 6;

let activeFullScans = 0;
let activeDictScans = 0;

/** 查詢太長或詞太多時回錯誤訊息，否則回空字串。 */
function queryProblem(q, terms) {
  if (String(q || '').length > MAX_QUERY_CHARS) return `搜尋字句太長，請縮短到 ${MAX_QUERY_CHARS} 字以內`;
  if (Array.isArray(terms) && terms.length > MAX_TERMS) return `搜尋的詞太多，請減少到 ${MAX_TERMS} 個以內`;
  return '';
}

/**
 * 取得一個全庫掃描名額。成功回傳 release()（可重複呼叫），名額已滿回 null。
 */
function tryAcquireFullScan() {
  if (activeFullScans >= MAX_FULL_SCANS) return null;
  activeFullScans++;
  let released = false;
  return () => {
    if (released) return;
    released = true;
    activeFullScans--;
  };
}

/** 取得一個「逐檔掃辭典」名額；用法同 tryAcquireFullScan()。 */
function tryAcquireDictScan() {
  if (activeDictScans >= MAX_DICT_SCANS) return null;
  activeDictScans++;
  let released = false;
  return () => {
    if (released) return;
    released = true;
    activeDictScans--;
  };
}

function busyError() {
  return Object.assign(new Error('Full-library scan is busy'), { code: 'SEARCH_BUSY', status: 503, retryAfter: RETRY_AFTER_SEC });
}

module.exports = {
  MAX_QUERY_CHARS, MAX_TERMS, MAX_FULL_SCANS, MAX_DICT_SCANS, RETRY_AFTER_SEC,
  queryProblem, tryAcquireFullScan, tryAcquireDictScan, busyError,
  _internals: { active: () => activeFullScans, activeDict: () => activeDictScans }
};
