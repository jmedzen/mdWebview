/**
 * home-lotus.js：首頁蓮花每天三色（8 取 3 共 56 組）與站名大字字寬。
 */
const { test, describe } = require('node:test');
const assert = require('node:assert/strict');
const path = require('path');

function loadHomeLotus() {
  const listeners = [];
  global.window = {};
  global.document = {
    readyState: 'complete',
    getElementById: () => null,
    querySelector: () => null,
    addEventListener: (...a) => listeners.push(a),
  };
  const file = path.resolve(__dirname, '..', 'home-lotus.js');
  delete require.cache[file];
  require(file);
  const api = global.window.HomeLotus;
  delete global.window;
  delete global.document;
  return api;
}

describe('home-lotus.js：每天三色', () => {
  const H = loadHomeLotus();

  test('56 組，各不相同，每組三個不同顏色', () => {
    assert.equal(H.COLORS.length, 8);
    assert.equal(H.TRIOS.length, 56);
    const keys = H.TRIOS.map(t => [...t].sort().join(''));
    assert.equal(new Set(keys).size, 56);
    for (const t of H.TRIOS) {
      assert.equal(new Set(t).size, 3);
      for (const k of t) assert.ok(k >= 0 && k < 8);
    }
  });

  test('相鄰兩天（含第 56 天接回第 1 天）沒有同色', () => {
    for (let i = 0; i < 56; i++) {
      const a = H.TRIOS[i];
      const b = H.TRIOS[(i + 1) % 56];
      assert.ok(!a.some(x => b.includes(x)), `第 ${i} 與 ${i + 1} 組有同色`);
    }
  });

  test('依當地日期：同一天任何時刻相同，連續 56 天走完一輪', () => {
    assert.deepEqual(H.trioFor(new Date(2026, 11, 14, 0, 1)), H.trioFor(new Date(2026, 11, 14, 23, 59)));
    assert.deepEqual(H.trioFor(new Date(2026, 11, 14)), ['violet', 'yellow', 'cyan']);
    const seen = new Set();
    for (let d = 0; d < 56; d++) seen.add(H.trioFor(new Date(2026, 0, 1 + d)).join());
    assert.equal(seen.size, 56);
    assert.deepEqual(H.trioFor(new Date(2026, 0, 1)), H.trioFor(new Date(2026, 0, 57)));
  });

  test('站名字寬：中文字 1.2、其他 0.8', () => {
    assert.equal(H.titleWidth('大覺藏集'), 4.8);
    assert.equal(H.titleWidth('mdWebview'), 7.2);
    assert.equal(H.titleWidth(''), 1.2);
  });
});
