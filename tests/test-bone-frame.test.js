/**
 * @file tests/test-bone-frame.test.js
 * 白骨觀的取景（bone-frame.js）：不管從哪個方向看、空位多寬多窄，骨頭都整塊落在空位裡。
 */
'use strict';
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { sample, fit, look, gap, clear } = require('../bone-frame.js');

let seed = 7;
const rnd = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
const cloud = (c, size, pad = 0) => Array.from({ length: 80 }, () => [...c.map((v, k) => v + (rnd() - .5) * size[k]), pad]).flat();
const unit = (v) => v.map((x) => x / Math.hypot(...v));
const cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const dot = (a, b) => a.reduce((n, x, k) => n + x * b[k], 0);

/** 從 p 看向 t，最靠邊的點用掉多少空位（1＝剛好碰到邊）。 */
function used(pts, p, t, up, kx, ky) {
  const z = unit(p.map((v, k) => v - t[k])), x = unit(cross(up, z)), y = cross(z, x); let max = 0;
  for (let i = 0; i < pts.length; i += 4) {
    const q = [0, 1, 2].map((k) => pts[i + k] - p[k]), w = -dot(q, z), pad = pts[i + 3];
    assert.ok(w > 0, '點在鏡頭後面');
    max = Math.max(max, (Math.abs(dot(q, x)) + pad) / w / kx, (Math.abs(dot(q, y)) + pad) / w / ky);
  }
  return max;
}

const SHAPES = [[.1, 1.7, .1], [.6, 1.7, .3], [.45, .1, .1], [.1, .1, .5], [.02, .02, .02]], ROOMS = [[.25, .25], [.09, .2], [.3, .06]];

test('身外看：每個方向、每種空位都裝得下，也不會退得太遠', () => {
  for (const size of SHAPES) for (const [kx, ky] of ROOMS) for (const dir of [[.35, .1, 1], [0, 2.4, 1], [-1, .3, -.2], [.3, 1.1, 1]]) for (const pad of [0, .03]) {
    const pts = cloud([.1, .8, 0], size, pad), f = fit(pts, dir, kx, ky), u = used(pts, f.p, f.t, [0, 1, 0], kx, ky);
    assert.ok(u <= .94 && u > .8, `${size} ${kx},${ky} ${dir}：${u}`);
  }
});

test('至少看到指定的寬度，小骨不會貼到眼前', () => {
  const f = fit(cloud([0, 0, 0], [.01, .01, .01]), [0, 0, 1], .25, .2, .1);
  assert.ok(f.dist * .2 * 2 >= .1);
});

test('靜觀慢慢轉一圈，每個角度都裝得下', () => {
  const pts = cloud([0, .8, .1], [.6, 1.7, .5]), f = fit(pts, [.12, .3, 1], .2, .25, 0, true), d = f.p.map((v, k) => v - f.t[k]), r = Math.hypot(d[0], d[2]);
  for (let a = 0; a < 6.28; a += .1) assert.ok(used(pts, [f.t[0] + r * Math.sin(a), f.p[1], f.t[2] + r * Math.cos(a)], f.t, [0, 1, 0], .2, .25) < 1);
});

test('自觀：眼睛不動，轉頭並調整視角就裝得下；在背後的看不到', () => {
  const eye = [0, 1.6, .17], up = unit([0, .35, 1]);
  for (const c of [[.1, .9, .4], [-.3, .85, .3], [.2, 1.1, .2]]) for (const [wx, wy] of [[1, .9], [.4, .3], [1.2, .8]]) {
    const pts = cloud(c, [.2, .1, .3]), g = look(pts, eye, up, wx, wy);
    const u = used(pts, eye, g.t, up, g.k * wx, g.k * wy);
    assert.ok(u <= .96 && u > .8, `${c} ${wx}：${u}`);
  }
  assert.equal(look(cloud([0, 1.8, -.2], [.3, 2, .3]), eye, up, 1, 1).k, Infinity);
});

test('鏡頭會貼到別的骨頭時抬高，仍裝得下要看的骨', () => {
  const foot = cloud([.1, .02, .1], [.08, .03, .1]), other = cloud([-.12, .03, .1], [.1, .08, .3]), all = [...foot, ...other], k = [.25, .2];
  const low = fit(foot, [-1, .1, 0], ...k), f = clear(foot, all, [-1, .1, 0], ...k);
  assert.ok(gap(all, low.p) < .06 && gap(all, f.p) > .1, `${gap(all, low.p)} ${gap(all, f.p)}`);
  assert.ok(f.p[1] > low.p[1] && used(foot, f.p, f.t, [0, 1, 0], ...k) <= .94);
});

test('挑點時不漏掉尖角：每個方向最突出的頂點都在裡面', () => {
  const v = []; for (let i = 0; i < 5000; i++) v.push(rnd() * .1, rnd() * .1, rnd() * .1);
  const tips = [[.2, .05, .05], [.05, -.1, .05], [.17, .17, .16], [-.07, .05, .18]];
  tips.forEach((p, k) => v.splice((k * 700 + 13) * 3, 3, ...p));
  const out = sample(v), has = (p) => { for (let i = 0; i < out.length; i += 4) if (p.every((x, k) => out[i + k] === x)) return true; return false; };
  for (const p of tips) assert.ok(has(p), `${p}`);
  assert.ok(out.length / 4 < 80);
});
