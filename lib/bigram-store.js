/**
 * @file lib/bigram-store.js — 全文雙字（Bigram）倒排索引的緊湊存放格式
 *
 * 索引的內容與做法不變：每個「相鄰兩個漢字」對應一串含有它的段落（unit）編號。
 * 改的只是放法。過去用 Map：440 萬個雙字字串當鍵、每個鍵一個小陣列，
 * V8 的物件額外開銷讓真實經文庫（1.27 GB）的索引吃掉約 3 GB 記憶體，
 * 從磁碟載入要在主執行緒逐筆解析 1.37 億個數字（Mac 上卡 3～5 秒）。
 *
 * 這裡改成三段連續陣列：
 *   keys     Uint32Array(n)    雙字編碼（第一字 UTF-16 碼 × 65536 ＋ 第二字），遞增排序
 *   offsets  Uint32Array(n+1)  第 i 個雙字的位置串在 postings 的 [offsets[i], offsets[i+1])
 *   postings Uint32Array(total) 所有位置串首尾相接，每串遞增
 *
 * 查詢用二分搜尋；從磁碟載入時三段直接當成陣列使用，不逐筆解析。
 * 對外介面與 Map 相容（get / size / has / entries），所以既有的搜尋程式不用改。
 *
 * 只有兩個 BMP 字元的雙字才放進緊湊陣列（extractBigramsFromText 只產生 CJK 基本區與
 * 擴充 A 的字，都是 BMP）；萬一出現其他形狀的鍵，放在 extra 這個小 Map 裡，不會遺失。
 */
'use strict';

const EMPTY = new Uint32Array(0);

function encodeKey(bg) {
  if (typeof bg !== 'string' || bg.length !== 2) return -1;
  const a = bg.charCodeAt(0), b = bg.charCodeAt(1);
  // 代理對的半邊不能單獨當字
  if ((a >= 0xD800 && a <= 0xDFFF) || (b >= 0xD800 && b <= 0xDFFF)) return -1;
  return a * 65536 + b;
}

function decodeKey(k) {
  return String.fromCharCode(Math.floor(k / 65536), k % 65536);
}

class PackedBigrams {
  /**
   * @param {Uint32Array} keys
   * @param {Uint32Array} offsets
   * @param {Uint32Array} postings
   * @param {Map<string, Uint32Array>} [extra]
   */
  constructor(keys, offsets, postings, extra) {
    this.keys = keys;
    this.offsets = offsets;
    this.postings = postings;
    this.extra = extra || new Map();
  }

  get size() { return this.keys.length + this.extra.size; }

  _find(k) {
    const keys = this.keys;
    let lo = 0, hi = keys.length - 1;
    while (lo <= hi) {
      const mid = (lo + hi) >>> 1;
      const v = keys[mid];
      if (v < k) lo = mid + 1;
      else if (v > k) hi = mid - 1;
      else return mid;
    }
    return -1;
  }

  /** 與 Map.get 相同：找不到回 undefined；找到回遞增的 Uint32Array（共用底層記憶體，勿修改）。 */
  get(bg) {
    const k = encodeKey(bg);
    if (k < 0) return this.extra.get(bg);
    const i = this._find(k);
    if (i < 0) return undefined;
    return this.postings.subarray(this.offsets[i], this.offsets[i + 1]);
  }

  has(bg) { return this.get(bg) !== undefined; }

  *entries() {
    for (let i = 0; i < this.keys.length; i++) {
      yield [decodeKey(this.keys[i]), this.postings.subarray(this.offsets[i], this.offsets[i + 1])];
    }
    yield* this.extra.entries();
  }

  [Symbol.iterator]() { return this.entries(); }

  get postingCount() {
    let n = this.offsets.length ? this.offsets[this.offsets.length - 1] : 0;
    for (const v of this.extra.values()) n += v.length;
    return n;
  }

  /**
   * 含某個字的所有段落：把「以這個字開頭」與「以這個字結尾」的雙字位置串聯集起來。
   * 單字查詢用：雙字索引本身就能回答「哪些段落有這個字（且旁邊至少有一個漢字）」。
   * @param {string} ch 單一 BMP 字元
   * @param {number} unitCount 段落總數（決定點陣大小）
   * @returns {Uint32Array|null} 遞增的段落編號；不是可索引的字時回 null
   */
  unitsWithChar(ch, unitCount) {
    if (typeof ch !== 'string' || ch.length !== 1) return null;
    const c = ch.charCodeAt(0);
    if (!((c >= 0x4E00 && c <= 0x9FFF) || (c >= 0x3400 && c <= 0x4DBF))) return null;
    const mark = new Uint8Array(unitCount);
    const keys = this.keys, offsets = this.offsets, postings = this.postings;
    const markRange = (i) => {
      for (let j = offsets[i]; j < offsets[i + 1]; j++) {
        const u = postings[j];
        if (u < unitCount) mark[u] = 1;
      }
    };
    // 以 c 開頭：鍵在 [c*65536, (c+1)*65536) 之間，是連續的一段
    let lo = 0, hi = keys.length;
    const start = c * 65536;
    while (lo < hi) { const mid = (lo + hi) >>> 1; if (keys[mid] < start) lo = mid + 1; else hi = mid; }
    for (let i = lo; i < keys.length && keys[i] < start + 65536; i++) markRange(i);
    // 以 c 結尾：掃過所有鍵的低 16 位（440 萬個鍵約 10 毫秒）
    for (let i = 0; i < keys.length; i++) if ((keys[i] & 0xFFFF) === c) markRange(i);
    let n = 0;
    for (let u = 0; u < unitCount; u++) n += mark[u];
    const out = new Uint32Array(n);
    let p = 0;
    for (let u = 0; u < unitCount; u++) if (mark[u]) out[p++] = u;
    return out;
  }

  /**
   * 由「雙字 → number | 陣列 | {buf, n}」的 Map 建立。建立過程中逐一清掉來源項目，
   * 讓舊的小陣列可以被回收，壓低重建時的記憶體高峰。
   * @param {Map<string, number|ArrayLike<number>|{buf: Uint32Array, n: number}>} map
   * @param {{ consume?: boolean, sorted?: boolean }} [opts] sorted：位置串已排序（從舊格式載入時）
   */
  static fromMap(map, opts = {}) {
    const consume = !!opts.consume;
    const n0 = map.size;
    const codes = new Uint32Array(n0);
    const lists = new Array(n0);
    const extra = new Map();
    let n = 0;
    for (const [bg, val] of map) {
      let arr;
      if (typeof val === 'number') arr = Uint32Array.of(val);
      else if (val && val.buf) arr = val.buf.subarray(0, val.n);
      else arr = val;
      const k = encodeKey(bg);
      if (k < 0) {
        const copy = Uint32Array.from(arr);
        if (!opts.sorted) copy.sort();
        extra.set(bg, copy);
        continue;
      }
      codes[n] = k;
      lists[n] = arr;
      n++;
    }
    if (consume) map.clear();
    const order = new Uint32Array(n);
    for (let i = 0; i < n; i++) order[i] = i;
    order.sort((x, y) => codes[x] - codes[y]);
    const keys = new Uint32Array(n);
    const offsets = new Uint32Array(n + 1);
    let total = 0;
    for (let r = 0; r < n; r++) {
      const i = order[r];
      keys[r] = codes[i];
      offsets[r] = total;
      total += lists[i].length;
    }
    offsets[n] = total;
    const postings = new Uint32Array(total);
    for (let r = 0; r < n; r++) {
      const i = order[r];
      const dst = postings.subarray(offsets[r], offsets[r + 1]);
      dst.set(lists[i]);
      if (!opts.sorted) dst.sort();
      lists[i] = null;
    }
    return new PackedBigrams(keys, offsets, postings, extra);
  }
}

// ── 檔案格式 ─────────────────────────────────────────────────────
// 'BGX9'（0x42475839）：
//   u32 magic | u16 sigLen | sig | u32 fileCount | u32 unitCount
//   檔案清單、段落清單（同舊格式，大端序）
//   u32 keyCount | u32 postingCount | u32 extraCount
//   extra：每筆 u8 len | 字串 | u32 count | count × u32（大端序）
//   補零到 4 的倍數
//   keys(keyCount × u32 LE) | offsets((keyCount+1) × u32 LE) | postings(postingCount × u32 LE)
// 三段陣列用小端序、4 位元組對齊，載入時可直接當 Uint32Array 使用（x86 與 Apple Silicon 都是小端）。
const MAGIC_PACKED = 0x42475839;
const LITTLE_ENDIAN = new Uint8Array(new Uint32Array([1]).buffer)[0] === 1;

class ByteWriter {
  constructor(size = 1 << 20) { this.buf = Buffer.allocUnsafe(size); this.pos = 0; }
  ensure(n) {
    if (this.pos + n <= this.buf.length) return;
    let size = this.buf.length * 2;
    while (size < this.pos + n) size *= 2;
    const next = Buffer.allocUnsafe(size);
    this.buf.copy(next, 0, 0, this.pos);
    this.buf = next;
  }
  u8(v) { this.ensure(1); this.buf.writeUInt8(v, this.pos); this.pos += 1; }
  u16(v) { this.ensure(2); this.buf.writeUInt16BE(v, this.pos); this.pos += 2; }
  u32(v) { this.ensure(4); this.buf.writeUInt32BE(v, this.pos); this.pos += 4; }
  i32(v) { this.ensure(4); this.buf.writeInt32BE(v, this.pos); this.pos += 4; }
  bytes(b) { this.ensure(b.length); b.copy(this.buf, this.pos); this.pos += b.length; }
  str16(s) { const b = Buffer.from(s || '', 'utf-8'); this.u16(b.length); this.bytes(b); }
  result() { return this.buf.subarray(0, this.pos); }
}

function typedToLEBuffer(arr) {
  const b = Buffer.from(arr.buffer, arr.byteOffset, arr.byteLength);
  if (LITTLE_ENDIAN) return b;
  const copy = Buffer.from(b);
  copy.swap32();
  return copy;
}

/**
 * 序列化成幾段 Buffer（呼叫端依序寫入檔案即可，不必合併成一大塊）。
 * @returns {Buffer[]}
 */
function serializeIndex({ vaultSig, fileList, units, bigrams }) {
  const store = bigrams instanceof PackedBigrams ? bigrams : PackedBigrams.fromMap(bigrams);
  const w = new ByteWriter();
  w.u32(MAGIC_PACKED);
  const sigBuf = Buffer.from(vaultSig || '', 'utf-8');
  w.u16(sigBuf.length); w.bytes(sigBuf);
  w.u32(fileList.length);
  w.u32(units.length);
  for (const f of fileList) {
    w.u32(f.id); w.str16(f.relPath); w.str16(f.name); w.str16(f.fullPath);
  }
  for (const u of units) {
    w.u32(u.unitId); w.u32(u.fileId); w.i32(u.entryIndex); w.str16(u.headword || '');
    w.u32(u.byteOffset); w.u32(u.byteLength); w.u32(u.lineStart);
  }
  w.u32(store.keys.length);
  w.u32(store.offsets[store.keys.length] || 0);
  w.u32(store.extra.size);
  for (const [bg, list] of store.extra) {
    const b = Buffer.from(bg, 'utf-8');
    w.u8(b.length); w.bytes(b); w.u32(list.length);
    for (let j = 0; j < list.length; j++) w.u32(list[j]);
  }
  while (w.pos % 4 !== 0) w.u8(0);
  return [w.result(), typedToLEBuffer(store.keys), typedToLEBuffer(store.offsets), typedToLEBuffer(store.postings)];
}

function u32View(buf, offset, count) {
  const abs = buf.byteOffset + offset;
  if (LITTLE_ENDIAN && abs % 4 === 0) return new Uint32Array(buf.buffer, abs, count);
  // 未對齊（或大端序機器）：複製一份
  const copy = Buffer.from(buf.subarray(offset, offset + count * 4));
  if (!LITTLE_ENDIAN) copy.swap32();
  return new Uint32Array(copy.buffer, copy.byteOffset, count);
}

/**
 * 解析 BGX9 檔。格式不符回 null；簽章不符回 { sigMismatch: true, vaultSig }。
 * @param {Buffer} buf 整個檔案
 * @param {string} [expectedSig]
 */
function parseIndex(buf, expectedSig) {
  if (!buf || buf.length < 10) return null;
  let p = 0;
  const need = (n) => { if (p + n > buf.length) throw new RangeError('truncated'); };
  try {
    if (buf.readUInt32BE(0) !== MAGIC_PACKED) return null;
    p = 4;
    need(2); const sigLen = buf.readUInt16BE(p); p += 2;
    need(sigLen); const vaultSig = buf.toString('utf-8', p, p + sigLen); p += sigLen;
    if (expectedSig !== undefined && vaultSig !== expectedSig) return { sigMismatch: true, vaultSig };
    need(8);
    const fileCount = buf.readUInt32BE(p); p += 4;
    const unitCount = buf.readUInt32BE(p); p += 4;
    if (fileCount > 500000 || unitCount > 50000000) return null;
    const str = () => { need(2); const len = buf.readUInt16BE(p); p += 2; need(len); const s = buf.toString('utf-8', p, p + len); p += len; return s; };
    const fileList = new Array(fileCount);
    const fileMap = new Map();
    for (let i = 0; i < fileCount; i++) {
      need(4); const id = buf.readUInt32BE(p); p += 4;
      const relPath = str(), name = str(), fullPath = str();
      fileList[i] = { id, relPath, name, fullPath };
      fileMap.set(relPath, id);
    }
    const units = new Array(unitCount);
    for (let i = 0; i < unitCount; i++) {
      need(12);
      const unitId = buf.readUInt32BE(p); const fileId = buf.readUInt32BE(p + 4); const entryIndex = buf.readInt32BE(p + 8); p += 12;
      const headword = str();
      need(12);
      const byteOffset = buf.readUInt32BE(p); const byteLength = buf.readUInt32BE(p + 4); const lineStart = buf.readUInt32BE(p + 8); p += 12;
      if (unitId >= unitCount) return null;
      units[unitId] = { unitId, fileId, entryIndex, headword, byteOffset, byteLength, lineStart };
    }
    need(12);
    const keyCount = buf.readUInt32BE(p); p += 4;
    const postingCount = buf.readUInt32BE(p); p += 4;
    const extraCount = buf.readUInt32BE(p); p += 4;
    const extra = new Map();
    for (let i = 0; i < extraCount; i++) {
      need(1); const len = buf.readUInt8(p); p += 1;
      need(len + 4); const bg = buf.toString('utf-8', p, p + len); p += len;
      const count = buf.readUInt32BE(p); p += 4;
      need(count * 4);
      const arr = new Uint32Array(count);
      for (let j = 0; j < count; j++) { arr[j] = buf.readUInt32BE(p); p += 4; }
      extra.set(bg, arr);
    }
    while (p % 4 !== 0) p++;
    const total = (keyCount * 2 + 1 + postingCount) * 4;
    if (p + total > buf.length) return null;
    const keys = u32View(buf, p, keyCount); p += keyCount * 4;
    const offsets = u32View(buf, p, keyCount + 1); p += (keyCount + 1) * 4;
    const postings = u32View(buf, p, postingCount); p += postingCount * 4;
    if (offsets[keyCount] !== postingCount) return null;
    return { vaultSig, fileList, fileMap, units, bigrams: new PackedBigrams(keys, offsets, postings, extra) };
  } catch (err) {
    if (err instanceof RangeError) return null;
    throw err;
  }
}

module.exports = { PackedBigrams, serializeIndex, parseIndex, encodeKey, decodeKey, MAGIC_PACKED, EMPTY };
