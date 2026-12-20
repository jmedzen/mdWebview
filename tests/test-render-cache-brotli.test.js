// 2026-12-20 性能報告第 11 項：經文 HTML 快取第一次用 brotli 5 級送出，之後在背景改壓 11 級換上。
const { test } = require('node:test');
const assert = require('node:assert/strict');
const zlib = require('zlib');
const { createRenderCache } = require('../lib/render-cache.js');

const html = Array.from({ length: 3000 }, (_, i) => `<p><span id="L${i}" data-line="${i}" class="line-anchor"></span>如是我聞，一時佛在舍衛國祇樹給孤獨園，與大比丘眾千二百五十人俱。第${i}段。</p>`).join('\n');
const get = (c, key, e) => new Promise((resolve, reject) => c.compressed(key, e, 'br', (err, out) => err ? reject(err) : resolve(out)));

test('第一次回 brotli；背景改壓後同一筆變小，解開內容不變', async () => {
  const c = createRenderCache({ maxBytes: 64 * 1024 * 1024 });
  const e = c.set('k', html, {});
  const first = await get(c, 'k', e);
  assert.equal(first.encoding, 'br');
  await c.idle();
  const second = await get(c, 'k', e);
  assert.ok(second.body.length <= first.body.length, `${first.body.length} → ${second.body.length}`);
  assert.equal(zlib.brotliDecompressSync(second.body).toString('utf8'), html);
  assert.equal(c.stats().bytes, Buffer.byteLength(html) + second.body.length, '總量跟著更新');
});

test('upgradeBrotli:false 時不改壓；清除快取時佇列一起清', async () => {
  const c = createRenderCache({ upgradeBrotli: false });
  const e = c.set('k', html, {});
  const first = await get(c, 'k', e);
  await c.idle();
  assert.equal((await get(c, 'k', e)).body, first.body);
  c.clear();
  assert.equal(c.stats().entries, 0);
});
