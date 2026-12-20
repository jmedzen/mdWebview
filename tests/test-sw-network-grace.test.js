// 2026-12-20 性能報告第 7 項：弱網路時，首頁與經目等「最後一次的樣子」等網路 3 秒仍沒回應就先用快取。
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');

const sw = fs.readFileSync(path.join(__dirname, '..', 'sw.js'), 'utf8');
const src = sw.slice(sw.indexOf('function networkFirstWithGrace'), sw.indexOf('\n}\n', sw.indexOf('function networkFirstWithGrace')) + 2);
const networkFirstWithGrace = new Function('NETWORK_GRACE_MS', `${src}; return networkFirstWithGrace;`)(3000);
const later = (v, ms) => new Promise(r => setTimeout(() => r(v), ms));
const fail = (ms) => new Promise((_, j) => setTimeout(() => j(new Error('offline')), ms));

test('寬限 3 秒，首頁導覽與 STATE_PATHS 都用它', () => {
  assert.match(sw, /const NETWORK_GRACE_MS = 3000;/);
  assert.match(sw, /event\.respondWith\(networkFirstWithGrace\(network, cachedShell\(\)\)/);
  assert.match(sw, /return await networkFirstWithGrace\(network, cachedState\);/);
});

test('網路先回來 → 用網路', async () => {
  assert.equal(await networkFirstWithGrace(later('net', 5), later('cache', 1), 30), 'net');
});

test('網路太慢、有快取 → 先用快取', async () => {
  assert.equal(await networkFirstWithGrace(later('net', 200), later('cache', 1), 20), 'cache');
});

test('網路太慢、沒有快取 → 繼續等網路', async () => {
  assert.equal(await networkFirstWithGrace(later('net', 60), later(null, 1), 20), 'net');
});

test('斷網 → 用快取；連快取都沒有 → 失敗交給呼叫端處理', async () => {
  assert.equal(await networkFirstWithGrace(fail(5), later('cache', 1), 50), 'cache');
  await assert.rejects(networkFirstWithGrace(fail(5), later(null, 1), 50), /offline/);
});
