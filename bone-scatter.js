/* ================================================================
   mdWebview — 白骨觀「節節解」：骨頭散落在地的位置（bone-scatter.js）

   每塊骨躺平（最薄的方向朝上），方向隨意，散在一片圓形的地上。
   位置用「從上往下看的輪廓」逐塊排：輪廓互不重疊，落定的骨頭就不會互相穿過
   （tests/test-bone-scatter.test.js 用三角面檢查）。
   亂數用固定的種子，同一副白骨每次散落的樣子相同。純函式，Node 測試也直接 require。
   ================================================================ */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.MdwBoneScatter = factory();
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';

  const CELL = .005, N = 1000; // 地面切成 5 公釐的格子，共 5 公尺見方
  const RADIUS = .6, FAR = 1.15, TILT = .1; // 散落的半徑（公尺，中間密、外圍疏，放不下時往外擴）、最遠、躺得不平的程度（弧度）

  /** 固定種子的亂數，0～1。 */
  function dice(seed) {
    return () => { seed = (seed + 0x6D2B79F5) | 0; let t = Math.imul(seed ^ (seed >>> 15), 1 | seed); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
  }

  /** 對稱 3×3 矩陣的三個主軸，由最長到最薄（Jacobi 法）。 */
  function axes(m) {
    const v = [[1, 0, 0], [0, 1, 0], [0, 0, 1]];
    for (let n = 0; n < 24; n++) for (const [p, q] of [[0, 1], [0, 2], [1, 2]]) {
      if (Math.abs(m[p][q]) < 1e-14) continue;
      const a = .5 * Math.atan2(2 * m[p][q], m[q][q] - m[p][p]), c = Math.cos(a), s = Math.sin(a);
      for (let k = 0; k < 3; k++) { const x = m[k][p], y = m[k][q]; m[k][p] = c * x - s * y; m[k][q] = s * x + c * y; }
      for (let k = 0; k < 3; k++) { const x = m[p][k], y = m[q][k]; m[p][k] = c * x - s * y; m[q][k] = s * x + c * y; }
      for (let k = 0; k < 3; k++) { const x = v[k][p], y = v[k][q]; v[k][p] = c * x - s * y; v[k][q] = s * x + c * y; }
    }
    return [0, 1, 2].sort((a, b) => m[b][b] - m[a][a]).map((i) => v.map((r) => r[i]));
  }
  const cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
  const times = (A, B) => A.map((r) => [0, 1, 2].map((k) => r[0] * B[0][k] + r[1] * B[1][k] + r[2] * B[2][k]));
  const apply = (R, x, y, z) => R.map((r) => r[0] * x + r[1] * y + r[2] * z);
  /** 旋轉矩陣換成四元數 x,y,z,w。 */
  function quat(R) {
    const t = R[0][0] + R[1][1] + R[2][2];
    if (t > 0) { const s = Math.sqrt(t + 1) * 2; return [(R[2][1] - R[1][2]) / s, (R[0][2] - R[2][0]) / s, (R[1][0] - R[0][1]) / s, s / 4]; }
    const i = R[0][0] > R[1][1] && R[0][0] > R[2][2] ? 0 : R[1][1] > R[2][2] ? 1 : 2, j = (i + 1) % 3, k = (i + 2) % 3;
    const s = Math.sqrt(1 + R[i][i] - R[j][j] - R[k][k]) * 2, q = [0, 0, 0, (R[k][j] - R[j][k]) / s];
    q[i] = s / 4; q[j] = (R[j][i] + R[i][j]) / s; q[k] = (R[k][i] + R[i][k]) / s;
    return q;
  }

  /** 一組骨轉好之後，從上往下看蓋住哪些格子（相對於中心），以及最低點。 */
  function shadow(group, R, mid) {
    const cells = new Set(); let low = 1e9;
    for (const { c, v, f } of group) {
      const p = new Float64Array(v.length);
      for (let i = 0; i < v.length; i += 3) { const r = apply(R, v[i] + c[0] - mid[0], v[i + 1] + c[1] - mid[1], v[i + 2] + c[2] - mid[2]); p[i] = r[0] / CELL; p[i + 1] = r[1]; p[i + 2] = r[2] / CELL; if (r[1] < low) low = r[1]; }
      for (let i = 0; i < f.length; i += 3) {
        const [a, b, d] = [f[i] * 3, f[i + 1] * 3, f[i + 2] * 3], ux = p[b] - p[a], uz = p[b + 2] - p[a + 2], wx = p[d] - p[a], wz = p[d + 2] - p[a + 2];
        const n = Math.max(1, Math.ceil(Math.max(Math.hypot(ux, uz), Math.hypot(wx, wz), Math.hypot(ux - wx, uz - wz)) * 1.5));
        for (let s = 0; s <= n; s++) for (let t = 0; s + t <= n; t++) cells.add((Math.round(p[a] + (ux * s + wx * t) / n) + 512) * 1024 + Math.round(p[a + 2] + (uz * s + wz * t) / n) + 512);
      }
    }
    return { cells: Int32Array.from(cells), low };
  }

  /**
   * parts：[{ key, c: 站姿時的中心, v: 相對中心的頂點, f: 三角面 }]，key 相同的（牙齒與頜骨）一起落下。
   * 回傳與 parts 同序的 [{ q, p, wait }]：落定的旋轉與中心位置；wait 0～1，越小越早落下。
   */
  function scatter(parts, seed = 613) {
    const rnd = dice(seed), groups = new Map(), out = [];
    parts.forEach((p, i) => { if (!groups.has(p.key)) groups.set(p.key, []); groups.get(p.key).push({ ...p, i }); });
    const laid = [...groups.values()].map((group) => {
      const mid = [0, 0, 0], m = [[0, 0, 0], [0, 0, 0], [0, 0, 0]]; let n = 0;
      for (const { c, v } of group) for (let i = 0; i < v.length; i += 3) { n++; for (let k = 0; k < 3; k++) mid[k] += v[i + k] + c[k]; }
      for (let k = 0; k < 3; k++) mid[k] /= n;
      for (const { c, v } of group) for (let i = 0; i < v.length; i += 3) { const d = [0, 1, 2].map((k) => v[i + k] + c[k] - mid[k]); for (let a = 0; a < 3; a++) for (let b = 0; b < 3; b++) m[a][b] += d[a] * d[b]; }
      const [long, , thin] = axes(m), up = rnd() < .5 ? thin : thin.map((x) => -x);
      const a = rnd() * Math.PI * 2, t = (rnd() - .5) * 2 * TILT, ca = Math.cos(a), sa = Math.sin(a), ct = Math.cos(t), st = Math.sin(t);
      const R = times([[ca, 0, sa], [0, 1, 0], [-sa, 0, ca]], times([[ct, -st, 0], [st, ct, 0], [0, 0, 1]], [long, up, cross(long, up)]));
      return { group, mid, R, ...shadow(group, R, mid) };
    }).sort((a, b) => b.cells.length - a.cells.length); // 大骨先放，小骨填在空處
    const floor = new Uint8Array(N * N);
    for (const { group, mid, R, cells, low } of laid) {
      let x = 0, z = 0;
      for (let k = 0; ; k++) {
        // 各方向遠近不一，邊緣才不會是整齊的圓
        const a = rnd() * Math.PI * 2, wide = 1 + .22 * Math.sin(2 * a + 1) + .16 * Math.sin(5 * a);
        const r = Math.min(FAR, RADIUS * wide * Math.sqrt(-Math.log(1 - rnd()))) * (1 + k / 400) / CELL;
        x = Math.round(N / 2 + r * Math.cos(a)); z = Math.round(N / 2 + r * Math.sin(a));
        if (cells.every((q) => { const i = (x + (q >> 10) - 512) * N + z + (q & 1023) - 512; return !floor[i]; })) break;
      }
      // 記下時四周多留一格，兩塊骨之間就一定有空隙
      for (const q of cells) { const i = (x + (q >> 10) - 512) * N + z + (q & 1023) - 512; for (let a = -1; a < 2; a++) for (let b = -1; b < 2; b++) floor[i + a * N + b] = 1; }
      const at = [(x - N / 2) * CELL, -low, (z - N / 2) * CELL], q = quat(R), wait = rnd();
      for (const { c, i } of group) out[i] = { q, p: apply(R, c[0] - mid[0], c[1] - mid[1], c[2] - mid[2]).map((v, k) => v + at[k]), wait };
    }
    return out;
  }

  /** 落下的過程：u 是整體進度 0～1，回傳這塊骨的 [水平與旋轉, 下落] 進度。各骨先後不一，越落越快。 */
  function drop(u, wait) {
    const t = Math.min(1, Math.max(0, u * 1.6 - wait * .6));
    return [t * (2 - t), t * t];
  }

  return { scatter, drop };
});
