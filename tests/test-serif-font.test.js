'use strict';
// 2026-12 性能審計第 1 項：經文宋體改自架、依字頻切塊、先試本機字型、不擋第一次繪製。
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const root = path.join(__dirname, '..');
const html = fs.readFileSync(path.join(root, 'index.html'), 'utf8');
const dir = path.join(root, 'vendor', 'fonts', 'serif');
const css = fs.readFileSync(path.join(dir, 'serif-font.css'), 'utf8');

test('不再從 Google Fonts 載入 Noto Serif TC；改載自架 CSS（media=print，由 boot.js 切換）', () => {
  assert.doesNotMatch(html, /fonts\.googleapis\.com[^"]*Noto\+Serif\+TC/);
  assert.match(html, /<link id="serifFontCss" href="vendor\/fonts\/serif\/serif-font\.css\?v=__APP_VERSION__" rel="stylesheet" media="print">/);
  assert.match(fs.readFileSync(path.join(root, 'i18n', 'boot.js'), 'utf8'), /'serifFontCss'/);
});

test('每條 @font-face 先試 local() 再下載，CSS 引用的檔案都存在、各塊碼位不重疊', () => {
  const faces = [...css.matchAll(/@font-face\{([^}]*)\}/g)].map(m => m[1]);
  assert.ok(faces.length > 10);
  const seen = { 400: new Set(), 700: new Set() };
  for (const f of faces) {
    assert.match(f, /font-family:'Noto Serif TC'/);
    assert.match(f, /src:local\('[^']+'\)(,local\('[^']+'\))*,url\('serif-\d+-\d+-[0-9a-f]{10}\.woff2'\)/);
    const file = f.match(/url\('([^']+)'\)/)[1];
    assert.ok(fs.existsSync(path.join(dir, file)), file);
    const w = f.match(/font-weight:(\d+)/)[1];
    for (const part of f.match(/unicode-range:([^;}]+)/)[1].split(',')) {
      const [a, b] = part.slice(2).split('-').map(x => parseInt(x, 16));
      for (let cp = a; cp <= (b || a); cp++) {
        assert.ok(!seen[w].has(cp), `U+${cp.toString(16)} 出現在兩塊 ${w}`);
        seen[w].add(cp);
      }
    }
  }
  // 最常用的字（之、佛、法）在第一、二塊
  for (const ch of '之佛法') assert.ok(seen[400].has(ch.codePointAt(0)));
});

test('字型塊網址帶雜湊 → immutable 長快取', () => {
  const { staticCacheControl } = require('../lib/static-cache');
  const f = fs.readdirSync(dir).find(x => x.endsWith('.woff2'));
  assert.equal(staticCacheControl(`/vendor/fonts/serif/${f}`, '.woff2'), 'public, max-age=31536000, immutable');
});

test('粗體不另外下載（2026-12-20 性能報告第 3 項）：只有 400 的 @font-face，粗體由瀏覽器合成', () => {
  assert.doesNotMatch(css, /font-weight:700/);
  assert.ok(!fs.readdirSync(dir).some(f => /^serif-700-/.test(f)), '700 的字型塊已移除');
  assert.doesNotMatch(fs.readFileSync(path.join(root, 'style.css'), 'utf8'), /font-synthesis\s*:\s*none/, '不能關掉合成粗體');
});
