/**
 * @file tests/helpers/bone-mesh.js
 * 用三角面檢查兩塊骨有沒有相交。骨的格式：{ p: { f: 三角面 }, v: 頂點, lo, hi: 包圍盒 }。
 */
'use strict';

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

module.exports = { cross };
