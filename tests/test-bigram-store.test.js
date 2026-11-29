'use strict';
// 全文索引的緊湊存放格式（lib/bigram-store.js）：查詢結果必須與原本的 Map 完全相同，
// 檔案格式要能存回、讀回，舊格式的 Map 也要能無損轉換。

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const { PackedBigrams, serializeIndex, parseIndex, encodeKey, decodeKey } = require('../lib/bigram-store');
const { extractBigramsFromText } = require('../lib/text');

function sampleMap() {
  const m = new Map();
  m.set('般若', 1);                                  // 舊格式：單一筆存成 number
  m.set('波羅', new Uint16Array([1, 2]));            // 舊格式：Uint16Array
  m.set('菩提', new Uint32Array([0, 1, 2]));
  m.set('如來', { buf: new Uint32Array([5, 3, 9, 0]), n: 3 }); // 建置中的 {buf, n}，未排序
  m.set('㐀乙', [7]);                                // 擴充 A
  return m;
}

test('encodeKey / decodeKey 互為反函數，只收兩個 BMP 字', () => {
  for (const bg of ['如來', '㐀乙', '鿿一']) assert.equal(decodeKey(encodeKey(bg)), bg);
  assert.equal(encodeKey('如'), -1);
  assert.equal(encodeKey('𤦲如'), -1); // 代理對
});

test('fromMap 的查詢結果與原 Map 相同（排序後）', () => {
  const store = PackedBigrams.fromMap(sampleMap());
  assert.equal(store.size, 5);
  assert.deepEqual(Array.from(store.get('般若')), [1]);
  assert.deepEqual(Array.from(store.get('波羅')), [1, 2]);
  assert.deepEqual(Array.from(store.get('菩提')), [0, 1, 2]);
  assert.deepEqual(Array.from(store.get('如來')), [3, 5, 9], '{buf,n} 只取前 n 筆並排序');
  assert.deepEqual(Array.from(store.get('㐀乙')), [7]);
  assert.equal(store.get('不在'), undefined);
  assert.equal(store.get('x'), undefined);
  assert.equal(store.has('菩提'), true);
  const keys = Array.from(store.entries(), ([k]) => k).sort();
  assert.deepEqual(keys, ['㐀乙', '如來', '波羅', '般若', '菩提'].sort());
});

test('consume：轉換後清空來源 Map', () => {
  const m = sampleMap();
  PackedBigrams.fromMap(m, { consume: true });
  assert.equal(m.size, 0);
});

test('形狀不符的鍵放在 extra，不會遺失', () => {
  const m = new Map([['如來', [1]], ['ab', [3, 2]], ['𤦲如', [4]]]);
  const store = PackedBigrams.fromMap(m);
  assert.deepEqual(Array.from(store.get('ab')), [2, 3]);
  assert.deepEqual(Array.from(store.get('𤦲如')), [4]);
  assert.equal(store.size, 3);
});

test('serializeIndex → parseIndex 往返一致；簽章不符時回報', () => {
  const fileList = [
    { id: 0, relPath: '01-經/01.md', name: '01.md', fullPath: '/m/01.md' },
    { id: 1, relPath: '01-經/02.md', name: '02.md', fullPath: '/m/02.md' }
  ];
  const units = [
    { unitId: 0, fileId: 0, entryIndex: -1, headword: '', byteOffset: 0, byteLength: 500, lineStart: 1 },
    { unitId: 1, fileId: 1, entryIndex: 0, headword: '般若', byteOffset: 100, byteLength: 200, lineStart: 10 },
    { unitId: 2, fileId: 1, entryIndex: 1, headword: '波羅蜜', byteOffset: 300, byteLength: 400, lineStart: 25 }
  ];
  const bigrams = PackedBigrams.fromMap(new Map([...sampleMap(), ['ab', [2]]]));
  const parts = serializeIndex({ vaultSig: 'sig-1', fileList, units, bigrams });
  // 模擬未對齊的 Buffer：前面多一個位元組再切掉
  const joined = Buffer.concat([Buffer.alloc(1), ...parts]).subarray(1);
  const got = parseIndex(joined, 'sig-1');
  assert.ok(got && !got.sigMismatch);
  assert.deepEqual(got.fileList, fileList);
  assert.deepEqual(got.units, units);
  assert.equal(got.fileMap.get('01-經/02.md'), 1);
  for (const [bg, list] of bigrams.entries()) assert.deepEqual(Array.from(got.bigrams.get(bg)), Array.from(list), bg);
  assert.deepEqual(parseIndex(joined, 'other').sigMismatch, true);
  assert.equal(parseIndex(Buffer.from('nonsense-data-here')), null);
  assert.equal(parseIndex(joined.subarray(0, joined.length - 8), 'sig-1'), null, '截斷的檔案不可當成有效索引');
});

test('unitsWithChar：以該字開頭或結尾的雙字所在段落', () => {
  const texts = ['如來說法', '世尊如是', '佛', '我聞如', '說一切'];
  const m = new Map();
  texts.forEach((t, unitId) => {
    for (const bg of extractBigramsFromText(t)) {
      if (!m.has(bg)) m.set(bg, []);
      m.get(bg).push(unitId);
    }
  });
  const store = PackedBigrams.fromMap(m);
  assert.deepEqual(Array.from(store.unitsWithChar('如', texts.length)), [0, 1, 3]);
  assert.deepEqual(Array.from(store.unitsWithChar('說', texts.length)), [0, 4]);
  assert.deepEqual(Array.from(store.unitsWithChar('魔', texts.length)), []);
  assert.equal(store.unitsWithChar('a', texts.length), null, '非漢字不走索引');
  assert.equal(store.unitsWithChar('如來', texts.length), null);
});

test('server.js 存檔與載入新格式（BGX9）往返', async () => {
  const tmp = await fs.promises.mkdtemp(path.join(os.tmpdir(), 'bgx9-'));
  const file = path.join(tmp, 'x.bin');
  const parts = serializeIndex({
    vaultSig: 's',
    fileList: [{ id: 0, relPath: 'a.md', name: 'a.md', fullPath: '/a.md' }],
    units: [{ unitId: 0, fileId: 0, entryIndex: -1, headword: '', byteOffset: 0, byteLength: 1, lineStart: 1 }],
    bigrams: new Map([['如來', [0]]])
  });
  await fs.promises.writeFile(file, Buffer.concat(parts));
  const got = parseIndex(await fs.promises.readFile(file), 's');
  assert.deepEqual(Array.from(got.bigrams.get('如來')), [0]);
  await fs.promises.rm(tmp, { recursive: true, force: true });
});
