'use strict';
// 性能審計 2026-12 第 6 項：已讀經文的離線快取不隨部署清空；程式本體與更新提醒照舊跟著版本走。
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const sw = fs.readFileSync(path.join(__dirname, '..', 'sw.js'), 'utf8');

test('經文快取名稱固定，不含 CACHE_VERSION', () => {
  const m = sw.match(/const CONTENT_CACHE = (.+);/);
  assert.ok(m);
  assert.doesNotMatch(m[1], /CACHE_VERSION|__APP_VERSION__/);
  assert.match(m[1], /^'mdwebview-content-v\d+'$/);
});

test('程式本體快取仍跟版本換新（改版後一定拿到新程式）', () => {
  assert.match(sw, /const SHELL_CACHE = `mdwebview-shell-\$\{CACHE_VERSION\}`;/);
});

test('啟用時先把舊的綁版本經文快取搬過來，再清掉', () => {
  const act = sw.slice(sw.indexOf("addEventListener('activate'"));
  assert.ok(act.indexOf('migrateOldContentCache') < act.indexOf('caches.delete'));
});

test('版本號沒變、只改了網站檔案內容：全站指紋照樣改變（更新提醒會跳）', () => {
  const { createAssetVersioner } = require('../lib/asset-version');
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'sw-content-'));
  try {
    fs.writeFileSync(path.join(tmp, 'app.js'), 'v1');
    let t = 0;
    const v = createAssetVersioner({ root: tmp, appVersion: '1.0.0', ttlMs: 0, now: () => ++t });
    const before = v.get();
    fs.writeFileSync(path.join(tmp, 'app.js'), 'v1 改了內容');
    assert.notEqual(v.get(), before);
    assert.match(v.get(), /^1\.0\.0-[0-9a-f]+$/);
  } finally { fs.rmSync(tmp, { recursive: true, force: true }); }
});
