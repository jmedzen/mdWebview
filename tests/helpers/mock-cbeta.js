/**
 * @file tests/helpers/mock-cbeta.js
 * 測試用的 CBETA：讀 tests/fixtures/cbeta/<經號>_<卷>.json（節錄自 CBETA API 的實際輸出）。
 * 伺服器程序用 `node --require` 載入時會換掉全域 fetch；MOCK_CBETA=down 模擬連不上。
 */
'use strict';
const fs = require('fs');
const path = require('path');
const calls = [];
const reply = (status, body) => ({ ok: status < 400, status, headers: new Map(), text: async () => body });

async function mockFetch(url) {
  calls.push(String(url));
  if (process.env.MOCK_CBETA === 'down') throw new Error('network down');
  const u = new URL(url);
  if (u.pathname.endsWith('/getData.php')) return reply(200, '_GLOBALS.currentVersion = "2026.R3";');
  const f = path.join(__dirname, '..', 'fixtures', 'cbeta', `${u.searchParams.get('work')}_${u.searchParams.get('juan')}.json`);
  return reply(200, fs.existsSync(f) ? fs.readFileSync(f, 'utf8') : '{"num_found":0,"results":[]}');
}
if (process.env.MOCK_CBETA) {
  const real = globalThis.fetch;
  globalThis.fetch = (url, o) => (/dila\.edu\.tw/.test(String(url)) ? mockFetch(url) : real(url, o));
}
module.exports = { mockFetch, calls };
