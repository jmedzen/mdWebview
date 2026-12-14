/**
 * @file tests/test-no-lookbehind-frontend.test.js
 * 瀏覽器端的 JS 不可用 lookbehind（反向預查）或具名群組。
 * iOS Safari 16.4 以前不支援，整個檔案會在解析時丟
 * 「SyntaxError: Invalid regular expression: invalid group specifier name」，頁面直接壞掉
 * （2026-12-14 錯誤記錄：app.js:884 數學公式、wikilinks.js:55 雙鏈）。
 * 伺服器端（server.js、lib/）跑在 Node，不受限制。
 */
'use strict';
const { test } = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const path = require('path');

const ROOT = path.resolve(__dirname, '..');
// 根目錄的 .js 除了 server.js 都會送到瀏覽器（含 worker、sw.js、admin-*.js）
const BROWSER_FILES = fs.readdirSync(ROOT).filter(f => f.endsWith('.js') && f !== 'server.js');

// (?<=  (?<!  (?<name>  \k<name>
const BAD = /\(\?<[=!]|\(\?<[A-Za-z_$]|\\k<[A-Za-z_$]/;

test('瀏覽器端 JS 檔清單不是空的', () => {
  assert.ok(BROWSER_FILES.includes('app.js'));
  assert.ok(BROWSER_FILES.includes('wikilinks.js'));
  assert.ok(BROWSER_FILES.includes('md-worker.js'));
});

test('瀏覽器端 JS 不用 lookbehind 或具名群組（舊版 iOS Safari 不支援）', () => {
  const hits = [];
  for (const f of BROWSER_FILES) {
    const lines = fs.readFileSync(path.join(ROOT, f), 'utf8').split('\n');
    lines.forEach((line, i) => {
      if (BAD.test(line)) hits.push(`${f}:${i + 1}: ${line.trim().slice(0, 120)}`);
    });
  }
  assert.deepStrictEqual(hits, [], '請改寫成不用 lookbehind／具名群組的寫法：\n' + hits.join('\n'));
});

test('改寫後的數學行內公式規則行為不變', () => {
  const rule = /^\$(?!\s)([^$\n]*?[^$\s])\$/;
  assert.strictEqual(rule.exec('$x$ y')[1], 'x');
  assert.strictEqual(rule.exec('$a + b$')[1], 'a + b');
  assert.strictEqual(rule.exec('$ a$'), null);
  assert.strictEqual(rule.exec('$a $'), null);
  assert.strictEqual(rule.exec('$$'), null);
  assert.strictEqual(rule.exec('$a\nb$'), null);
});

test('wikilinks.js：反引號後面的 [[ ]] 不轉成連結，其他照轉', () => {
  const { create } = require(path.join(ROOT, 'wikilinks.js'));
  const escHtml = (t) => String(t).replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
  const api = create({ escHtml, headingTextMap: new Map(), wikilinkIndex: new Map(), state: {} });
  const out = api.convertWikilinks('甲 [[經名]] 乙 `[[不轉]]` 丙');
  assert.match(out, /<a [^>]*>經名<\/a>/);
  assert.ok(out.includes('`[[不轉]]`'), out);
});
