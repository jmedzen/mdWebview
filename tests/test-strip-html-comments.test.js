// 2026-12-20 性能報告第 12 項：送出的首頁與後台 HTML 去掉 <!-- 註解 -->；favicon.svg 內嵌圖縮小。
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const { stripHtmlComments, splitAdminShell } = require('../lib/static-cache.js');

test('去掉註解，<script>、<style>、<textarea>、<pre> 裡的原樣保留', () => {
  const html = '<div><!-- 說明 -->a</div>\n<script>var s = "<!-- keep -->";</script>\n<style>/* x */ a:before{content:"<!--"}</style>\n<pre><!-- pre --></pre><textarea><!-- t --></textarea><!--\n多行\n-->b';
  const out = stripHtmlComments(html);
  assert.equal(out.includes('說明'), false);
  assert.equal(out.includes('多行'), false);
  assert.ok(out.includes('"<!-- keep -->"'));
  assert.ok(out.includes('content:"<!--"'));
  assert.ok(out.includes('<pre><!-- pre --></pre>'));
  assert.ok(out.includes('<textarea><!-- t --></textarea>'));
  assert.ok(out.endsWith('b'));
});

test('真的 index.html：抽出後台後再去註解，首頁與後台都不剩 <!--', () => {
  const src = fs.readFileSync(path.join(__dirname, '..', 'index.html'), 'utf8');
  const { page, shell } = splitAdminShell(src);
  assert.ok(shell, '找得到後台段落');
  const p = stripHtmlComments(page);
  const sh = stripHtmlComments(shell);
  const outside = (h) => h.replace(/<(script|style|textarea|pre)\b[\s\S]*?<\/\1>/gi, '');
  assert.doesNotMatch(outside(p), /<!--/);
  assert.doesNotMatch(outside(sh), /<!--/);
  assert.ok(Buffer.byteLength(p) < Buffer.byteLength(page) - 5000, '首頁至少少 5 KB');
  assert.ok(p.includes('<div id="adminShellMount" hidden></div>'));
});

test('favicon.svg 內嵌圖已縮小（icon.svg 給 PWA 大圖用，維持原樣）', () => {
  const root = path.join(__dirname, '..');
  assert.ok(fs.statSync(path.join(root, 'favicon.svg')).size < 16 * 1024);
  const svg = fs.readFileSync(path.join(root, 'favicon.svg'), 'utf8');
  assert.equal((svg.match(/data:image\/png;base64,/g) || []).length, 2, '深淺兩款都在');
  assert.match(svg, /prefers-color-scheme: light/);
});
