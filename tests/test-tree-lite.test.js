'use strict';
const { test, describe } = require('node:test');
const assert = require('node:assert/strict');
const { toLite, liteTreeFor } = require('../lib/tree-lite');
const { expandLite } = require('../file-tree.js');

const full = [
  { name: '01-大正藏', path: '01-大正藏', type: 'directory', children: [
    { name: '阿含', path: '01-大正藏/阿含', type: 'directory', children: [
      { name: 'T0001《長阿含經》', path: '01-大正藏/阿含/T0001《長阿含經》.md', type: 'file', size: 750726, mtime: '2026-12-01T23:26:30.028Z' }
    ] }
  ] },
  { name: '說明', path: '說明.md', type: 'file', size: 12, mtime: null }
];

describe('精簡版經目 /api/tree-lite', () => {
  test('不帶 path／type，前端補回後與完整經目相同', () => {
    const lite = toLite(full);
    const s = JSON.stringify(lite);
    assert.ok(!s.includes('"path"') && !s.includes('"type"'));
    const back = expandLite(JSON.parse(s));
    assert.deepEqual(JSON.parse(JSON.stringify(back, ['name', 'path', 'type', 'size', 'mtime', 'children'])),
      JSON.parse(JSON.stringify(full, ['name', 'path', 'type', 'size', 'mtime', 'children'])));
  });

  test('同一個 tree 物件只轉一次', () => {
    assert.equal(liteTreeFor(full), liteTreeFor(full));
  });

  test('前端讀精簡版，SW 離線也存精簡版', () => {
    const fs = require('node:fs');
    const path = require('node:path');
    const app = fs.readFileSync(path.join(__dirname, '..', 'app.js'), 'utf8');
    const sw = fs.readFileSync(path.join(__dirname, '..', 'sw.js'), 'utf8');
    assert.match(app, /fetch\('\/api\/tree-lite'\)/);
    assert.match(app, /MdwFileTree\.expandLite\(/);
    assert.match(sw.match(/const STATE_PATHS = \[([\s\S]*?)\];/)[1], /'\/api\/tree-lite'/);
  });
});
