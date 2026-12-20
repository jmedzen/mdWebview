// 2026-12-20 性能報告第 10 項：介面字型 Inter 改自架，首次開站不必再連 Google 兩個網域。
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const root = path.join(__dirname, '..');
const html = fs.readFileSync(path.join(root, 'index.html'), 'utf8');
const dir = path.join(root, 'vendor', 'fonts', 'inter');
const css = fs.readFileSync(path.join(dir, 'inter-font.css'), 'utf8');

test('index.html 改載自架的 inter-font.css（media=print，由 boot.js 切換），不再預先連 Google', () => {
  assert.match(html, /<link id="webFontsCss" href="vendor\/fonts\/inter\/inter-font\.css\?v=__APP_VERSION__" rel="stylesheet" media="print">/);
  assert.doesNotMatch(html, /fonts\.googleapis\.com\/css2\?family=Inter/);
  assert.doesNotMatch(html, /rel="preconnect"/);
  assert.match(fs.readFileSync(path.join(root, 'i18n', 'boot.js'), 'utf8'), /\['webFontsCss', 'serifFontCss', 'rareFontCss'\]/);
});

test('每條 @font-face 引用的檔案都在、是 woff2、檔名帶雜湊 → immutable；附授權', () => {
  const faces = [...css.matchAll(/@font-face\{([^}]*)\}/g)].map(m => m[1]);
  assert.ok(faces.length >= 2);
  const { staticCacheControl } = require('../lib/static-cache');
  for (const f of faces) {
    assert.match(f, /font-family:'Inter'/);
    assert.match(f, /font-weight:400 700/);
    const file = f.match(/url\('([^']+)'\)/)[1];
    const buf = fs.readFileSync(path.join(dir, file));
    assert.equal(buf.subarray(0, 4).toString('latin1'), 'wOF2', file);
    assert.equal(staticCacheControl(`/vendor/fonts/inter/${file}`, '.woff2'), 'public, max-age=31536000, immutable', file);
  }
  assert.match(css, /latin/);
  assert.ok(fs.existsSync(path.join(dir, 'LICENSE-OFL.txt')));
});
