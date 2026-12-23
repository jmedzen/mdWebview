'use strict';
// 2026-12-23 性能審計第 5 項：長上下文只給前幾部經，其餘用 ctxfrom 再拿。
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { hold, slice, parseQuery } = require('../lib/search-ctx');

const make = () => ({ results: Array.from({ length: 5 }, (_, f) => Array.from({ length: 4 }, (_, i) => ({ file: `f${f}.md`, line: i * 10, snippet: 's', ctx: `c${f}-${i}`, ctxAt: i }))).flat() });

test('前 2 部各留 3 處，其餘拿掉；ctxfrom 拿得回來', () => {
  const data = hold(make(), 3, 2);
  assert.equal(data.results.filter(r => r.ctx !== undefined).length, 6);
  assert.deepEqual(Object.keys(slice(data, 2, 2).ctx), ['f2.md', 'f3.md']);
  assert.deepEqual(slice(data, 4, 40).ctx['f4.md'], [[0, 'c4-0', 0], [10, 'c4-1', 1], [20, 'c4-2', 2]]);
  assert.deepEqual(slice(data, 0, 2).ctx, {});
  assert.ok(!JSON.stringify(data).includes('c4-0'));
});

test('ctxfrom／ctxn 的界線', () => {
  assert.equal(parseQuery({}), null);
  assert.equal(parseQuery({ ctxfrom: 'x' }), null);
  assert.deepEqual(parseQuery({ ctxfrom: '30' }), { from: 30, count: 40 });
  assert.deepEqual(parseQuery({ ctxfrom: '30', ctxn: '99999' }), { from: 30, count: 1500 });
});
