'use strict';
/**
 * Google Search Console 404 修正（v5.13.x）：
 *  1. 經文「[組字](反切)」不再被 Markdown 做成連結（render-worker.js、md-worker.js 同步）
 *  2. 爬蟲首頁的「精選推薦經文」先整理後台清單、確認存在，資料夾用 ?dir=（lib/crawler-home-links.js）
 *  3. /api/render、/api/render-chunk 的 ETag 帶渲染程式指紋（lib/renderer-tag.js）
 */
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const vm = require('vm');
const { Worker } = require('worker_threads');

const ROOT = path.join(__dirname, '..');

function renderServer(body) {
  return new Promise((resolve, reject) => {
    const w = new Worker(path.join(ROOT, 'render-worker.js'));
    w.once('message', m => { w.terminate(); m.error ? reject(new Error(m.error)) : resolve(m.html); });
    w.once('error', reject);
    w.postMessage({ jobId: 1, body, filePath: 'x.md', lineOffset: 0 });
  });
}

function renderBrowser(body) {
  const out = [];
  const self = { location: { search: '' }, postMessage: m => out.push(m) };
  self.self = self;
  const ctx = vm.createContext({ self, console });
  ctx.importScripts = f => vm.runInContext(fs.readFileSync(path.join(ROOT, f.split('?')[0]), 'utf8'), ctx);
  vm.runInContext(fs.readFileSync(path.join(ROOT, 'md-worker.js'), 'utf8'), ctx);
  self.onmessage({ data: { id: 1, body, filePath: 'x.md' } });
  assert.ok(out[0] && out[0].ok, out[0] && out[0].error);
  return out[0].html;
}

const SAMPLE = '沙門[口*睘](上於玄反下於冀反)聲，又躁[口*(七到反)](七到反)。\n\n'
  + '[官網](https://example.org) [下卷](下卷.md) [錨](#上) [英](foo) [危險](上<b>反)\n';

for (const [name, render] of [['伺服器 render-worker', renderServer], ['瀏覽器 md-worker', async b => renderBrowser(b)]]) {
  test(`${name}：反切夾註照原文顯示，不做成連結`, async () => {
    const html = await render(SAMPLE);
    assert.ok(html.includes('[口*睘](上於玄反下於冀反)'), html);
    assert.ok(html.includes('(七到反)'), html);
    assert.ok(!/href="[^"]*%E4%B8%8A%E6%96%BC%E7%8E%84/.test(html), 'no 反切 href');
    assert.ok(!/href="%E4%B8%83%E5%88%B0%E5%8F%8D"/.test(html), 'no 七到反 href');
  });

  test(`${name}：真正的連結照舊`, async () => {
    const html = await render(SAMPLE);
    assert.ok(html.includes('<a href="https://example.org">官網</a>'), html);
    assert.ok(/<a href="[^"]*\.md">下卷<\/a>/.test(html), html);
    assert.ok(/<a href="#[^"]*">錨<\/a>/.test(html), html);
    assert.ok(html.includes('<a href="foo">英</a>'), html);
  });

  test(`${name}：照原文輸出時仍會跳脫 HTML`, async () => {
    const html = await render(SAMPLE);
    assert.ok(!html.includes('<b>'), html);
    assert.ok(html.includes('上&lt;b&gt;反'), html);
  });
}

test('爬蟲首頁推薦：麵包屑文字、資料夾、缺 .md、已刪除', () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'mdw-home-'));
  fs.mkdirSync(path.join(root, '01-大正藏', '03般若部類'), { recursive: true });
  fs.writeFileSync(path.join(root, '01-大正藏', '03般若部類', 'T0251《般若波羅蜜多心經》.md'), '# 心經\n');
  fs.mkdirSync(path.join(root, '0-使用者指南'));
  fs.mkdirSync(path.join(root, '.secret'));
  const { hasHiddenSegment } = require('../lib/utils');
  const resolveMdPath = p => {
    let rel = p.endsWith('.md') ? p : (fs.existsSync(path.join(root, p)) ? p : p + '.md');
    const resolved = path.resolve(root, rel);
    if (path.relative(root, resolved).startsWith('..') || !resolved.endsWith('.md')) return null;
    return { resolved, relPath: rel, root };
  };
  const mod = require('../lib/crawler-home-links').create({ getMdRoot: () => root, resolveMdPath, hasHiddenSegment });
  const links = mod.buildLinks([
    '01-大正藏 / 03般若部類 / \nT0251《般若波羅蜜多心經》',
    '01-大正藏/03般若部類/T0251《般若波羅蜜多心經》.md', // 同一部，去重
    '0-使用者指南',
    '05-新標藏經 / 已刪除',
    '../etc/passwd',
    '.secret',
  ]);
  assert.deepStrictEqual(links, [
    { param: 'file', path: '01-大正藏/03般若部類/T0251《般若波羅蜜多心經》.md', name: 'T0251《般若波羅蜜多心經》' },
    { param: 'dir', path: '0-使用者指南', name: '0-使用者指南' },
  ]);
  fs.rmSync(root, { recursive: true, force: true });
});

test('server.js 爬蟲首頁改用 crawler-home-links，不再直接拿清單原字串做 ?file=', () => {
  const src = fs.readFileSync(path.join(ROOT, 'server.js'), 'utf8');
  assert.ok(src.includes('crawlerHomeLinks.buildLinks(sl.adminList'));
  assert.ok(!src.includes('const cleanPath = String(item).trim();'));
});

test('/api/render 與 /api/render-chunk 的 ETag 帶渲染程式指紋', () => {
  const { RENDERER_TAG } = require('../lib/renderer-tag');
  assert.match(RENDERER_TAG, /^r[0-9a-f]{8}$/);
  const src = fs.readFileSync(path.join(ROOT, 'server.js'), 'utf8');
  assert.ok(src.includes('`W/"${stat.size}-${stat.mtimeMs}-${RENDERER_TAG}"`'));
  assert.ok(src.includes('-fm-s2-${RENDERER_TAG}"`'));
});
