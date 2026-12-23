/**
 * @file tests/test-bone-scatter.test.js
 * 白骨觀「節節解」（bone-scatter.js）：骨頭散落在地，落定後互不穿過。男、女兩副各查一次。
 */
'use strict';
const { test, describe } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const vm = require('vm');
const { scatter, drop } = require('../bone-scatter.js');
const { turn } = require('../bone-pose.js');
const { cross } = require('./helpers/bone-mesh');

/** 模型裡的骨（不含軟骨）；牙齒跟著上下頜骨，和 bone-view.js 相同。 */
function load(file) {
  const w = {};
  vm.runInNewContext(fs.readFileSync(path.join(__dirname, '..', 'vendor/bones', file), 'utf8'), { window: w });
  const buf = Buffer.from(w.BONE_BIN, 'base64'), bin = buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.length), out = [];
  let o = 0;
  for (const [name, vc, ic, ...bb] of w.BONE_PARTS) {
    const q = new Uint16Array(bin, o, vc * 3); o += vc * 6;
    const f = new Uint16Array(bin, o, ic); o += ic * 2;
    if (/disk|costal/i.test(name)) continue;
    const c = [0, 1, 2].map((i) => (bb[i] + bb[i + 3]) / 2);
    const v = Float64Array.from(q, (x, i) => bb[i % 3] + x / 65535 * (bb[i % 3 + 3] - bb[i % 3]) - c[i % 3]);
    const key = /tooth/i.test(name) ? (/upper/i.test(name) ? (/left/i.test(name) ? 'left maxilla' : 'right maxilla') : 'mandible') : name.toLowerCase();
    out.push({ key, c, v, f });
  }
  return out;
}

for (const [who, file] of [['男性', 'bones-model.js'], ['女性', 'bones-female.js']]) describe(`節節解（${who}）`, () => {
  const parts = load(file), at = scatter(parts);
  const down = parts.map((p, i) => {
    const v = new Float64Array(p.v.length), lo = [9, 9, 9], hi = [-9, -9, -9];
    for (let j = 0; j < v.length; j += 3) { const r = turn(at[i].q, [p.v[j], p.v[j + 1], p.v[j + 2]]); for (let k = 0; k < 3; k++) { v[j + k] = r[k] + at[i].p[k]; lo[k] = Math.min(lo[k], v[j + k]); hi[k] = Math.max(hi[k], v[j + k]); } }
    return { p, v, lo, hi };
  });

  test('落定後，任兩塊骨都不相交', () => {
    const bad = [];
    for (let i = 0; i < down.length; i++) for (let j = i + 1; j < down.length; j++) if (parts[i].key !== parts[j].key && cross(down[i], down[j])) bad.push(`${parts[i].key}＋${parts[j].key}`);
    assert.deepEqual(bad, []);
  });

  test('每塊骨都碰到地面、不陷下去；全部散在三公尺以內', () => {
    const low = {};
    down.forEach((d) => { low[d.p.key] = Math.min(low[d.p.key] ?? 9, d.lo[1]); });
    for (const k in low) assert.ok(Math.abs(low[k]) < 1e-4, `${k} ${low[k]}`);
    for (const k of [0, 2]) { const w = Math.max(...down.map((d) => d.hi[k])) - Math.min(...down.map((d) => d.lo[k])); assert.ok(w > 1.2 && w < 2.9, `${w}`); }
  });

  test('方向散亂：長骨指向各方，不是照原來的樣子推開', () => {
    const long = ['left femur', 'right femur', 'left tibia', 'right tibia', 'left humerus', 'right humerus', 'left ulna', 'right ulna'];
    const dir = long.map((k) => { const i = parts.findIndex((p) => p.key === k), r = turn(at[i].q, [0, 1, 0]); return Math.floor(((Math.atan2(r[0], r[2]) + Math.PI) % Math.PI) / (Math.PI / 4)); });
    assert.ok(new Set(dir).size >= 3, dir.join());
  });

  test('同一副白骨每次散落的樣子相同', () => assert.deepEqual(scatter(parts), at));
});

test('落下的進度：開始都在原處，結束都落定', () => {
  for (const w of [0, .5, 1]) { assert.deepEqual(drop(0, w), [0, 0]); drop(1, w).forEach((x) => assert.ok(Math.abs(x - 1) < 1e-9)); }
});
