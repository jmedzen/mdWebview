/**
 * @file tests/test-mindmap-colors.test.js
 *
 * 心智圖配色（2026-12-06 使用者回報）：
 *   1. 同一層「前一科的最後一個子科」和「下一科的第一個子科」同色 → 同一層相鄰兩科一定不同色。
 *   2. 新增彩度切換：高（每科分色）、中（每層一色）、低（不分色）。
 */
const { test, describe } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const MM = require('../kepan-mindmap.js');

const ROOT_DIR = path.resolve(__dirname, '..');
const SRC = fs.readFileSync(path.join(ROOT_DIR, 'kepan-mindmap.js'), 'utf8');
const CSS = fs.readFileSync(path.join(ROOT_DIR, 'style.css'), 'utf8');

function tree(widths) {
  const N = [{ p: -1, k: [] }];
  const add = p => { N.push({ p, k: [] }); N[p].k.push(N.length - 1); return N.length - 1; };
  const grow = (p, d) => { if (d >= widths.length) return; const w = typeof widths[d] === 'function' ? widths[d]() : widths[d]; for (let i = 0; i < w; i++) grow(add(p), d + 1); };
  grow(0, 0);
  return N;
}
function levels(N, root) {
  const out = [];
  const walk = (id, d) => { (out[d] = out[d] || []).push(id); for (const k of N[id].k) walk(k, d + 1); };
  walk(root, 0);
  return out;
}
function rng(seed) { return () => { seed = (seed * 1103515245 + 12345) & 0x7fffffff; return seed / 0x7fffffff; }; }

describe('高彩度：同一層相鄰不同色', () => {
  test('每個父科兩個子科：舊規則下一科的第一個子科會撞色，新規則不會', () => {
    const N = tree([4, 2, 2]);
    for (const lv of levels(N, 0).slice(1)) {
      const cs = lv.map(id => MM.colorIndex(N, 0, id));
      for (let i = 1; i < cs.length; i++) assert.notEqual(cs[i], cs[i - 1], `第 ${i} 個和前一個同色：${cs.join('')}`);
    }
  });
  test('隨機形狀（像真實科判：寬窄不一、有末端）：任何聚焦的根、每一層相鄰都不同色、六個以內的兄弟各不相同', () => {
    const r = rng(7);
    for (let t = 0; t < 40; t++) {
      const N = tree([() => 1 + Math.floor(r() * 5), () => Math.floor(r() * 4), () => Math.floor(r() * 7), () => Math.floor(r() * 3), () => Math.floor(r() * 9)]);
      for (const root of [0, ...N[0].k.slice(0, 2)]) {
        for (const lv of levels(N, root).slice(1)) {
          const cs = lv.map(id => MM.colorIndex(N, root, id));
          for (let i = 1; i < cs.length; i++) assert.notEqual(cs[i], cs[i - 1]);
        }
        for (const id of levels(N, root).flat()) {
          const ks = N[id].k;
          for (let a = 0; a < ks.length; a++) for (let b = a + 1; b < Math.min(ks.length, a + 6); b++) {
            assert.notEqual(MM.colorIndex(N, root, ks[a]), MM.colorIndex(N, root, ks[b]), '兄弟（六個以內）不同色');
          }
        }
      }
    }
  });
  test('第一個子科沿用父色（沒撞到前一科時）', () => {
    const N = tree([3, 3]);
    const first = N[N[0].k[0]].k[0];
    assert.equal(MM.colorIndex(N, 0, first), MM.colorIndex(N, 0, N[0].k[0]));
  });
});

describe('彩度切換', () => {
  test('中彩度：每層一色', () => {
    const N = tree([3, 2, 2]);
    const lv = levels(N, 0);
    for (let d = 1; d < lv.length; d++) for (const id of lv[d]) assert.equal(MM.levelColor(N, 0, id), (d - 1) % 6);
  });
  test('三段循環 高 → 中 → 低 → 高', () => {
    assert.deepEqual(MM.TONES, ['hi', 'mid', 'lo']);
    assert.equal(MM.nextTone('hi'), 'mid');
    assert.equal(MM.nextTone('mid'), 'lo');
    assert.equal(MM.nextTone('lo'), 'hi');
  });
  test('工具列有彩度鈕、低彩度用單一中性色、偏好記住', () => {
    assert.match(SRC, /id="mmTone"/);
    assert.match(SRC, /if \(M\.tone === 'lo'\) return 'var\(--mm-mono\)';/);
    assert.match(SRC, /M\.tone = TONES\.includes\(p\.tone\) \? p\.tone : 'hi';/);
    assert.match(CSS, /--mm-mono: var\(--text-secondary\);/);
  });
});
