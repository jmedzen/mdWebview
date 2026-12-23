/**
 * @file tests/test-bone-pose.test.js
 * 白骨觀的盤腿坐姿（bone-pose.js）：用模型的三角面逐塊檢查，骨頭不互相穿過。男、女兩副模型各查一次。
 */
'use strict';
const { test, describe, before } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const vm = require('vm');

const { BONES, STEPS, stepAt, isToe } = require('../bone-names.js');
const pose = require('../bone-pose.js');

let parts = [], joints; // parts：{ key, seg, v: 站姿頂點, f: 三角面 }；joints：女性模型自己的關節
function load(file) {
  const w = {}; parts = [];
  vm.runInNewContext(fs.readFileSync(path.join(__dirname, '..', 'vendor/bones', file), 'utf8'), { window: w });
  joints = w.BONE_JOINTS && JSON.parse(JSON.stringify(w.BONE_JOINTS));
  const where = {};
  for (const b of BONES) if (b.parts) for (const [s, name] of b.pair ? [['L', 'Left'], ['R', 'Right']] : [['', '']]) for (const p of b.parts(name)) where[p.toLowerCase()] = [b.id, s];
  const buf = Buffer.from(w.BONE_BIN, 'base64');
  const bin = buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.length);
  let o = 0;
  for (const [name, vc, ic, ...bb] of w.BONE_PARTS) {
    const q = new Uint16Array(bin, o, vc * 3); o += vc * 6;
    const f = new Uint16Array(bin, o, ic); o += ic * 2;
    const v = Float64Array.from(q, (x, i) => bb[i % 3] + x / 65535 * (bb[i % 3 + 3] - bb[i % 3]));
    // 籽骨跟著第一蹠骨，牙齒與軟骨不動（和 bone-view.js 相同）
    const side = /left/i.test(name) ? 'L' : /right/i.test(name) ? 'R' : '';
    const [id, s] = where[name.toLowerCase()] || (/sesamoid/i.test(name) ? ['mt1', side] : ['', '']);
    parts.push({ key: where[name.toLowerCase()] ? id + s : name, seg: pose.segOf(id, s), v, f });
  }
}

/** 擺成某個姿勢：每塊骨的頂點與包圍盒。 */
function place(t) {
  const at = pose.at(t, joints);
  return parts.map((p) => {
    const m = at[p.seg], v = m ? new Float64Array(p.v.length) : p.v, lo = [1e9, 1e9, 1e9], hi = [-1e9, -1e9, -1e9];
    for (let i = 0; i < v.length; i += 3) {
      if (m) { const r = pose.turn(m.q, [p.v[i], p.v[i + 1], p.v[i + 2]]); for (let k = 0; k < 3; k++) v[i + k] = r[k] + m.t[k]; }
      for (let k = 0; k < 3; k++) { if (v[i + k] < lo[k]) lo[k] = v[i + k]; if (v[i + k] > hi[k]) hi[k] = v[i + k]; }
    }
    return { p, v, lo, hi };
  });
}

/** 線段 a→b 有沒有穿過三角形 c。 */
function pierce(a, b, c) {
  const e1 = [c[3] - c[0], c[4] - c[1], c[5] - c[2]], e2 = [c[6] - c[0], c[7] - c[1], c[8] - c[2]], d = [b[0] - a[0], b[1] - a[1], b[2] - a[2]];
  const h = [d[1] * e2[2] - d[2] * e2[1], d[2] * e2[0] - d[0] * e2[2], d[0] * e2[1] - d[1] * e2[0]], det = e1[0] * h[0] + e1[1] * h[1] + e1[2] * h[2];
  if (Math.abs(det) < 1e-18) return false;
  const s = [a[0] - c[0], a[1] - c[1], a[2] - c[2]], u = (s[0] * h[0] + s[1] * h[1] + s[2] * h[2]) / det;
  if (u < 0 || u > 1) return false;
  const q = [s[1] * e1[2] - s[2] * e1[1], s[2] * e1[0] - s[0] * e1[2], s[0] * e1[1] - s[1] * e1[0]], w = (d[0] * q[0] + d[1] * q[1] + d[2] * q[2]) / det;
  if (w < 0 || u + w > 1) return false;
  const t = (e2[0] * q[0] + e2[1] * q[1] + e2[2] * q[2]) / det;
  return t >= 0 && t <= 1;
}

/** 落在共同範圍裡的三角面：[九個座標, 六個邊界]。 */
function inside({ v, p: { f } }, lo, hi) {
  const out = [];
  for (let i = 0; i < f.length; i += 3) {
    const c = [];
    for (let j = 0; j < 3; j++) for (let k = 0; k < 3; k++) c.push(v[f[i + j] * 3 + k]);
    const a = [0, 1, 2].map((k) => Math.min(c[k], c[k + 3], c[k + 6])), b = [0, 1, 2].map((k) => Math.max(c[k], c[k + 3], c[k + 6]));
    if ([0, 1, 2].every((k) => a[k] <= hi[k] && b[k] >= lo[k])) out.push({ c, a, b });
  }
  return out;
}

function cross(A, B) {
  const lo = A.lo.map((x, k) => Math.max(x, B.lo[k])), hi = A.hi.map((x, k) => Math.min(x, B.hi[k]));
  if (lo.some((x, k) => x > hi[k])) return false;
  const ta = inside(A, lo, hi), tb = ta.length ? inside(B, lo, hi) : [];
  for (const x of ta) for (const y of tb) {
    if (x.a[0] > y.b[0] || y.a[0] > x.b[0] || x.a[1] > y.b[1] || y.a[1] > x.b[1] || x.a[2] > y.b[2] || y.a[2] > x.b[2]) continue;
    for (const [m, n] of [[x.c, y.c], [y.c, x.c]]) for (let i = 0; i < 3; i++) if (pierce(m.slice(i * 3, i * 3 + 3), m.slice(i * 3 + 3).concat(m).slice(0, 3), n)) return true;
  }
  return false;
}

/** 相交的骨（只看會相對移動的：不同段）。 */
function hits(t) {
  const ps = place(t), out = [];
  for (let i = 0; i < ps.length; i++) for (let j = i + 1; j < ps.length; j++) if (ps[i].p.seg !== ps[j].p.seg && cross(ps[i], ps[j])) out.push(`${ps[i].p.key}＋${ps[j].p.key}`);
  return out;
}

for (const [who, file] of [['男性', 'bones-model.js'], ['女性', 'bones-female.js']]) describe(`盤腿坐姿（${who}）`, () => {
  before(() => load(file));

  test('檢查方法有效：把兩腿直接內收會量到相交', () => {
    const ps = place(0), a = ps.find((x) => x.p.key === 'femurL'), b = ps.find((x) => x.p.key === 'femurR');
    assert.equal(cross(a, b), false);
    const move = (x, d) => ({ p: x.p, v: x.v.map((n, i) => i % 3 ? n : n + d), lo: [x.lo[0] + d, x.lo[1], x.lo[2]], hi: [x.hi[0] + d, x.hi[1], x.hi[2]] });
    assert.equal(cross(move(a, -.09), move(b, .09)), true);
  });

  test('四肢每塊骨都屬於某一段；頭、軀幹、骨盆不動', () => {
    const at = pose.at(1, joints);
    for (const b of BONES) {
      const limb = /hand|foot/.test(b.region) || (b.region === 'arm' && !/clavicle|scapula/.test(b.id)) || (b.region === 'leg' && b.id !== 'hip');
      for (const s of b.pair ? ['L', 'R'] : ['']) { const seg = pose.segOf(b.id, s); assert.equal(!!seg, limb, b.id); if (seg) assert.ok(at[seg], seg); }
    }
  });

  test('t＝0 就是模型原本的站姿', () => {
    const at = pose.at(0, joints);
    for (const k in at) { const r = pose.turn(at[k].q, [.1, .9, .02]).map((x, i) => x + at[k].t[i]); [.1, .9, .02].forEach((x, i) => assert.ok(Math.abs(x - r[i]) < 1e-9, k)); }
  });

  test('坐好之後，任兩塊骨都不相交', () => assert.deepEqual(hits(1), []));

  test('坐下的過程中，沒有原本分開的骨互相穿過', () => {
    const rest = new Set(hits(0)); // 模型裡有些關節本來就貼著，例如指節
    for (let i = 1; i < 24; i++) assert.deepEqual(hits(i / 24).filter((x) => !rest.has(x)), [], `t＝${i}/24`);
  });

  test('腳趾逐節排成直線，不歪扭', () => {
    const mid = (key) => { const { v } = parts.find((x) => x.key === key), n = v.length / 3; return [0, 1, 2].map((k) => { let m = 0; for (let i = k; i < v.length; i += 3) m += v[i]; return m / n; }); };
    for (const s of ['L', 'R']) for (const i of [2, 3, 4, 5]) {
      const [a, b, c] = ['P', 'M', 'D'].map((k) => mid(`o${i}${k}${s}`)), u = b.map((x, k) => x - a[k]), w = c.map((x, k) => x - b[k]);
      const bend = Math.acos(u.reduce((n, x, k) => n + x * w[k], 0) / Math.hypot(...u) / Math.hypot(...w)) * 180 / Math.PI;
      const drop = Math.asin(u[1] / Math.hypot(...u)) * 180 / Math.PI, out = Math.atan2(s === 'L' ? u[0] : -u[0], u[2]) * 180 / Math.PI;
      assert.ok(bend < 12 && drop < 5 && drop > -20 && out > 15 && out < 45, `第 ${i} 趾 ${s}：彎 ${bend.toFixed()}°、仰 ${drop.toFixed()}°、外張 ${out.toFixed()}°`);
    }
  });

  test('自觀的鏡頭：每一節、每個視角，連同進出的路線，都離骨頭 6 公分以上', () => {
    const ps = place(1), near = (c) => { let d = 9; for (const { v } of ps) for (let i = 0; i < v.length; i += 3) d = Math.min(d, Math.hypot(v[i] - c[0], v[i + 1] - c[1], v[i + 2] - c[2])); return d; };
    STEPS.slice(0, stepAt('skull')).forEach((s, n) => {
      const lo = [9, 9, 9], hi = [-9, -9, -9];
      for (const x of ps) if (s[3].some((id) => x.p.key === id || x.p.key === id + 'L')) for (let k = 0; k < 3; k++) { lo[k] = Math.min(lo[k], x.lo[k]); hi[k] = Math.max(hi[k], x.hi[k]); }
      const c = lo.map((v, k) => (v + hi[k]) / 2);
      pose.LEAN.forEach((_, i) => {
        const eye = pose.eyeAt(c, i); assert.ok(near(eye) > .06, `${s[0]} 視角 ${i}`);
        if (n % 4) return;
        for (const out of [[.4, 1.2, 1.6], [-.4, 1.2, 1.6]]) for (let t = 0; t <= 1; t += .05) assert.ok(near(pose.curve(pose.wayIn(out, eye), t)) > .06, `${s[0]} 視角 ${i} 路線 ${t.toFixed(2)}`);
      });
    });
  });

  test('沒有自動播放時的起始角度：看得到骨頭的正面，不是側面一條線', () => {
    const ps = place(1);
    // 投影到畫面上，量「短邊／長邊」（主軸的比例），越小越像一條線
    const shape = (ids, d) => {
      const n = Math.hypot(...d), [a, b, c] = d.map((x) => x / n), r = Math.hypot(a, c), pts = [];
      for (const { p, v } of ps) if (ids.some((id) => p.key === id + 'L')) for (let i = 0; i < v.length; i += 3) pts.push([(c * v[i] - a * v[i + 2]) / r, (-a * b * v[i] + r * r * v[i + 1] - b * c * v[i + 2]) / r]);
      assert.ok(pts.length);
      const m = [0, 1].map((k) => pts.reduce((s, q) => s + q[k], 0) / pts.length);
      let xx = 0, yy = 0, xy = 0; for (const [x, y] of pts) { xx += (x - m[0]) ** 2; yy += (y - m[1]) ** 2; xy += (x - m[0]) * (y - m[1]); }
      const h = Math.hypot(xx - yy, 2 * xy); return Math.sqrt((xx + yy - h) / (xx + yy + h));
    };
    assert.deepEqual(Object.keys(pose.SEAT), ['toe', ...STEPS.slice(0, stepAt('skull')).filter((_, i) => !isToe(i)).map((s) => s[6])]);
    const foot = BONES.filter((b) => b.region === 'foot').map((b) => b.id), hand = BONES.filter((b) => b.region === 'hand').map((b) => b.id);
    for (const [ids, step] of [[foot, 'toe'], [hand, 'hand']]) {
      assert.ok(shape(ids, pose.SEAT[step][0]) > .3, `${step} ${shape(ids, pose.SEAT[step][0])}`);
      assert.ok(shape(ids, pose.SEAT[step][0]) > shape(ids, [.3, .5, 1]) * 1.3, `${step} 比平看清楚 ${shape(ids, [.3, .5, 1])}`);
    }
  });

  test('左腳、左手在上（《禪祕要法經》：結跏趺坐……左手著右手上）', () => {
    const at = pose.at(1, joints), y = (id, s) => { const p = parts.find((x) => x.key === id + s), m = at[p.seg]; let sum = 0; for (let i = 0; i < p.v.length; i += 3) sum += pose.turn(m.q, [p.v[i], p.v[i + 1], p.v[i + 2]])[1] + m.t[1]; return sum / (p.v.length / 3); };
    assert.ok(y('mc3', 'L') > y('mc3', 'R') + .008);
    const thigh = y('femur', 'R'); assert.ok(y('talus', 'L') > thigh && y('talus', 'R') > y('femur', 'L'));
  });
});
