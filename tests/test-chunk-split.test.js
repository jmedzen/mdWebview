// 2026-12-20 性能報告第 5 項：大檔裡單一段落（或沒有標題的整篇）太大時，分塊再切（lib/chunk-split.js）。
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { expandIndexForChunks, findCuts } = require('../lib/chunk-split.js');

function para(n) { return `第${n}段：如是我聞，一時佛在舍衛國祇樹給孤獨園，與大比丘眾千二百五十人俱。`.repeat(8); }
function writeTmp(text) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'mdw-chunk-split-'));
  const f = path.join(dir, 'a.md');
  fs.writeFileSync(f, text);
  return f;
}
// 與 index-worker.js scanSections 相同的欄位（offset/len 為位元組、lineStart 從 1 起算）
function scan(text, level = 2) {
  const entries = [];
  let off = 0;
  const lines = text.split('\n');
  lines.forEach((l, i) => {
    if (new RegExp(`^#{${level}} `).test(l)) entries.push({ headword: l.replace(/^#+ /, ''), level, offset: off, lineStart: i + 1, groupIdx: -1 });
    off += Buffer.byteLength(l) + 1;
  });
  const total = Buffer.byteLength(text);
  entries.forEach((e, i) => { e.len = (entries[i + 1] ? entries[i + 1].offset : total) - e.offset; e.lineEnd = entries[i + 1] ? entries[i + 1].lineStart - 1 : lines.length; });
  return { entryLevel: level, entries, groups: [], totalBytes: total, totalLines: lines.length };
}

test('小段落不動：回傳原本的索引物件', async () => {
  const text = '# 經\n\n' + Array.from({ length: 50 }, (_, i) => `## 品${i}\n\n${para(i)}\n`).join('\n');
  const f = writeTmp(text);
  const idx = scan(text);
  assert.equal(await expandIndexForChunks(idx, f, fs.statSync(f), 'small'), idx);
});

test('一個標題下 600 KB：切成約 128 KB 的合成條目，位置與行號都對', async () => {
  const body = Array.from({ length: 1800 }, (_, i) => para(i)).join('\n\n');
  const text = '---\ntitle: x\n---\n\n# 經\n\n## 第一品\n\n' + body + '\n\n## 第二品\n\n短。\n';
  const f = writeTmp(text);
  const idx = scan(text);
  assert.equal(idx.entries.length, 2);
  const ex = await expandIndexForChunks(idx, f, fs.statSync(f), 'big');
  const syn = ex.entries.filter(e => e.synthetic);
  assert.ok(syn.length >= 3, `應切成多塊（${syn.length}）`);
  const buf = Buffer.from(text);
  for (const e of ex.entries) {
    assert.equal(buf.subarray(0, e.offset).toString().split('\n').length, e.lineStart, '行號與位元組位置一致');
    if (e.synthetic) assert.equal(buf.subarray(e.offset - 2, e.offset).toString(), '\n\n', '切在空行之後');
  }
  for (let i = 0; i < ex.entries.length - 1; i++) {
    assert.equal(ex.entries[i].offset + ex.entries[i].len, ex.entries[i + 1].offset, '條目首尾相接');
    assert.ok(ex.entries[i].len < 200 * 1024);
  }
  assert.equal(ex.entries[ex.entries.length - 1].headword, '第二品', '真的標題都還在');
  assert.equal(idx.entries.length, 2, '原索引不被改動');
});

test('沒有標題的整篇也能切；檔首放一個合成條目，第一塊不會連前言整個吞下', async () => {
  const text = '---\ntitle: x\n---\n\n' + Array.from({ length: 1500 }, (_, i) => para(i)).join('\n\n') + '\n';
  const f = writeTmp(text);
  const idx = { entryLevel: 0, entries: [], groups: [], totalBytes: Buffer.byteLength(text), totalLines: text.split('\n').length };
  const ex = await expandIndexForChunks(idx, f, fs.statSync(f), 'noheading');
  assert.ok(ex.entries.length >= 3);
  assert.equal(ex.entries[0].offset, 0);
  assert.equal(ex.entries[0].lineStart, 1);
  assert.ok(ex.entries.every(e => e.synthetic));
});

test('不切在程式碼區塊、引言、表格、清單前面', () => {
  const big = para(1).repeat(30);
  const text = `${big}\n\n\`\`\`\n${big}\n\n${big}\n\`\`\`\n\n> ${big}\n\n| a | b |\n\n- ${big}\n\n${big}\n`;
  const cuts = findCuts(Buffer.from(text), 0, 1, 1000);
  const buf = Buffer.from(text);
  for (const c of cuts) {
    const line = buf.subarray(c.offset, c.offset + 12).toString();
    assert.doesNotMatch(line, /^(```|>|\||- )/, `不該切在「${line}」前`);
    const before = buf.subarray(0, c.offset).toString();
    assert.equal((before.match(/```/g) || []).length % 2, 0, '不在程式碼區塊裡');
  }
  assert.ok(cuts.length >= 1);
});

test('伺服器兩個端點用同一份展開後的條目，前端大綱略過合成條目', () => {
  const root = path.join(__dirname, '..');
  const server = fs.readFileSync(path.join(root, 'server.js'), 'utf8');
  assert.equal((server.match(/await expandIndexForChunks\(await \(area \|\| sectionIndexMod\)\.getSectionIndex\(r\.resolved, stat, r\.relPath\), r\.resolved, stat, r\.relPath\)/g) || []).length, 2);
  assert.match(server, /if \(e\.synthetic\) o\.syn = 1;/);
  assert.match(server, /-fm-s2/);
  const app = require('./helpers/frontend-src').readFrontendSrc();
  assert.match(app, /if \(e\.syn\) continue;/);
});
