/* ================================================================
   mdWebview — 白骨觀的取景（bone-frame.js）

   給一批骨頭表面的點和觀看的方向，算出鏡頭該站在哪裡，讓每一點都落在畫面的空位裡
   （經文與按鈕占掉的部分不算）。純函式，Node 測試（tests/test-bone-frame.test.js）也直接 require。
   點的格式：[x, y, z, 外加的厚度] 接成一長串；厚度給人形輪廓用，沒有就是 0。
   kx、ky：空位的半寬、半高，各除以離鏡頭的距離（即視角一半的正切）。
   ================================================================ */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.MdwBoneFrame = factory();
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';

  const MARGIN = .93; // 四周留 7%
  const unit = (v) => { const n = Math.hypot(...v); return v.map((x) => x / n); };
  const cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
  /** 鏡頭的三軸：右、上、後（back 是從目標指向鏡頭）。 */
  function axes(back, up) { const z = unit(back), x = unit(cross(up, z)); return [x, cross(z, x), z]; }

  // 立方體的 26 個方向（面、稜、角）
  const AROUND = [];
  for (const x of [-1, 0, 1]) for (const y of [-1, 0, 1]) for (const z of [-1, 0, 1]) if (x || y || z) AROUND.push([x, y, z]);
  /**
   * 從一塊骨的頂點（[x, y, z] 接成一長串）挑出取景用的點：平均抽約 48 個，再加上每個方向最突出的那一個。
   * 只平均抽會漏掉髖骨那樣的尖角，鏡頭近時角就露出畫面。
   */
  function sample(v) {
    const n = v.length / 3, keep = new Set(), every = Math.max(1, n / 48 | 0), out = [];
    for (let i = 0; i < n; i += every) keep.add(i);
    for (const d of AROUND) {
      let at = 0, max = -Infinity;
      for (let i = 0; i < n; i++) { const w = v[i * 3] * d[0] + v[i * 3 + 1] * d[1] + v[i * 3 + 2] * d[2]; if (w > max) { max = w; at = i; } }
      keep.add(at);
    }
    for (const i of keep) out.push(v[i * 3], v[i * 3 + 1], v[i * 3 + 2], 0);
    return out;
  }

  /**
   * 從 dir 那個方向看，剛好裝得下所有點的鏡頭：{ t 看的點, p 鏡頭位置, dist }。
   * minR：至少看到這麼寬（公尺），小骨才不會貼到眼前。spin：畫面會繞著轉，每個角度都要裝得下。
   */
  function fit(pts, dir, kx, ky, minR = 0, spin = false) {
    kx *= MARGIN; ky *= MARGIN;
    if (spin) {
      const lo = [1e9, 1e9, 1e9], hi = [-1e9, -1e9, -1e9];
      for (let i = 0; i < pts.length; i += 4) for (let k = 0; k < 3; k++) { lo[k] = Math.min(lo[k], pts[i + k]); hi[k] = Math.max(hi[k], pts[i + k]); }
      const t = lo.map((v, k) => (v + hi[k]) / 2), d = unit(dir), r = Math.hypot(d[0], d[2]); let dist = minR / 2 / Math.min(kx, ky);
      for (let a = 0; a < 16; a++) {
        const [x, y, z] = axes([r * Math.sin(a * Math.PI / 8), d[1], r * Math.cos(a * Math.PI / 8)], [0, 1, 0]);
        for (let i = 0; i < pts.length; i += 4) {
          const q = [pts[i] - t[0], pts[i + 1] - t[1], pts[i + 2] - t[2]], pad = pts[i + 3], u = q[0] * x[0] + q[1] * x[1] + q[2] * x[2], v = q[0] * y[0] + q[1] * y[1] + q[2] * y[2], w = q[0] * z[0] + q[1] * z[1] + q[2] * z[2];
          dist = Math.max(dist, w + (Math.abs(u) + pad) / kx, w + (Math.abs(v) + pad) / ky);
        }
      }
      return { t, p: t.map((v, k) => v + d[k] * dist), dist };
    }
    const [x, y, z] = axes(dir, [0, 1, 0]); let l = -1e9, r = -1e9, b = -1e9, a = -1e9, near = -1e9, far = 1e9;
    for (let i = 0; i < pts.length; i += 4) {
      const [px, py, pz, pad] = [pts[i], pts[i + 1], pts[i + 2], pts[i + 3]], u = px * x[0] + py * x[1] + pz * x[2], v = px * y[0] + py * y[1] + pz * y[2], w = px * z[0] + py * z[1] + pz * z[2];
      r = Math.max(r, u + pad + kx * w); l = Math.max(l, pad - u + kx * w); a = Math.max(a, v + pad + ky * w); b = Math.max(b, pad - v + ky * w); near = Math.max(near, w); far = Math.min(far, w);
    }
    // 鏡頭在 (cx, cy, cz)：左右兩側的點都要在邊線以內
    const cx = (r - l) / 2, cy = (a - b) / 2, mid = (near + far) / 2, cz = Math.max((r + l) / 2 / kx, (a + b) / 2 / ky, mid + minR / 2 / Math.min(kx, ky));
    const at = (w) => [0, 1, 2].map((k) => x[k] * cx + y[k] * cy + z[k] * w);
    return { t: at(mid), p: at(cz), dist: cz - mid };
  }

  /**
   * 鏡頭固定在 eye（自觀）時該往哪裡看、視角要多寬：{ t, k 視角一半的正切 }。
   * wx、wy：空位的半寬、半高除以畫面的半高。有點在眼睛後面就回 k＝無限大，表示自己看不到。
   */
  function look(pts, eye, up, wx, wy, minR = 0) {
    let n = 0; const c = [0, 0, 0];
    for (let i = 0; i < pts.length; i += 4) { n++; for (let k = 0; k < 3; k++) c[k] += pts[i + k]; }
    let to = unit(c.map((v, k) => v / n - eye[k])), far = Math.hypot(...c.map((v, k) => v / n - eye[k])), size = 0;
    for (let step = 0; step < 14; step++) {
      const [x, y, z] = axes(to.map((v) => -v), up); let x0 = 1e9, x1 = -1e9, y0 = 1e9, y1 = -1e9;
      for (let i = 0; i < pts.length; i += 4) {
        const q = [pts[i] - eye[0], pts[i + 1] - eye[1], pts[i + 2] - eye[2]], w = -(q[0] * z[0] + q[1] * z[1] + q[2] * z[2]);
        if (w < .03) return { t: c.map((v) => v / n), k: Infinity };
        const u = (q[0] * x[0] + q[1] * x[1] + q[2] * x[2]) / w, v = (q[0] * y[0] + q[1] * y[1] + q[2] * y[2]) / w, pad = pts[i + 3] / w;
        x0 = Math.min(x0, u - pad); x1 = Math.max(x1, u + pad); y0 = Math.min(y0, v - pad); y1 = Math.max(y1, v + pad);
      }
      size = Math.max(Math.max(x1, -x0) / wx, Math.max(y1, -y0) / wy);
      to = unit(to.map((v, k) => v + x[k] * (x0 + x1) / 2 + y[k] * (y0 + y1) / 2));
      if (Math.abs(x0 + x1) + Math.abs(y0 + y1) < .002) break;
    }
    return { t: eye.map((v, k) => v + to[k] * far), k: Math.max(size / MARGIN, minR / 2 / far / Math.min(wx, wy)) };
  }

  /** 鏡頭離最近的骨頭多遠。 */
  function gap(pts, p) {
    let d = 1e9;
    for (let i = 0; i < pts.length; i += 4) d = Math.min(d, (pts[i] - p[0]) ** 2 + (pts[i + 1] - p[1]) ** 2 + (pts[i + 2] - p[2]) ** 2);
    return Math.sqrt(d);
  }

  /** 同 fit()，但鏡頭會貼到或穿進別的骨頭時（例如從內側看左腳，中間隔著右腳），逐步抬高，由上往下看。 */
  function clear(pts, all, dir, kx, ky, minR) {
    const d = unit(dir), az = Math.atan2(d[0], d[2]); let phi = Math.acos(d[1]), best = null, room = -1;
    for (; ; phi -= .12) {
      const f = fit(pts, [Math.sin(phi) * Math.sin(az), Math.cos(phi), Math.sin(phi) * Math.cos(az)], kx, ky, minR), g = gap(all, f.p) / Math.min(.15, f.dist * .6);
      if (g > room) { best = f; room = g; }
      if (g >= 1 || phi - .12 < .2) return best;
    }
  }

  return { sample, fit, look, gap, clear };
});
