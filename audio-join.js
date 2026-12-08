/**
 * @file audio-join.js — 把多句朗讀音檔接成一個檔（離線段落「下載音檔」用）
 *
 * 朗讀快取的音檔是 ffmpeg 轉的 AAC-LC 單聲道 m4a（同一組參數）。AAC 的每一幀可以直接
 * 接在一起，所以這裡只「重新包裝」：讀出每個檔的 AAC 幀，句子之間塞入靜音幀，再寫成一個
 * 新的 m4a。不重新編碼，音質不變，幾百句也只要一瞬間，而且完全在瀏覽器裡做（斷網也能用）。
 *
 * 音檔不是 m4a（例如沒有 ffmpeg 的伺服器存的 WAV／MP3）或參數不一致時，
 * joinM4a() 回傳 null，由呼叫端改用 Web Audio 解碼後 encodeWav() 寫成 WAV。
 *
 * 瀏覽器：window.AudioJoin；Node（測試）：module.exports。
 */
(function (root, factory) {
  const m = factory();
  if (typeof module === 'object' && module.exports) module.exports = m;
  else root.AudioJoin = m;
}(typeof self !== 'undefined' ? self : this, function () {
  'use strict';

  const AAC_FRAME = 1024;            // AAC-LC 每幀 1024 個取樣
  const SAMPLES_PER_CHUNK = 44;      // 寫檔時每個 chunk 約 1 秒（44100 Hz）
  // AAC-LC 單聲道的一個靜音幀（與 hls.js 補洞用的相同）
  const SILENT_MONO = new Uint8Array([0x00, 0xc8, 0x00, 0x80, 0x23, 0x80]);
  const SILENT_STEREO = new Uint8Array([0x21, 0x00, 0x49, 0x90, 0x02, 0x19, 0x00, 0x23, 0x80]);

  const u32 = (u8, o) => ((u8[o] << 24) >>> 0) + (u8[o + 1] << 16) + (u8[o + 2] << 8) + u8[o + 3];
  const type4 = (u8, o) => String.fromCharCode(u8[o], u8[o + 1], u8[o + 2], u8[o + 3]);

  /** 列出 [start, end) 之間的 box。 */
  function boxes(u8, start, end) {
    const out = [];
    let o = start;
    while (o + 8 <= end) {
      let size = u32(u8, o); let hdr = 8;
      if (size === 1) { size = u32(u8, o + 8) * 4294967296 + u32(u8, o + 12); hdr = 16; } else if (size === 0) size = end - o;
      if (size < hdr || o + size > end) break;
      out.push({ type: type4(u8, o + 4), start: o, size, body: o + hdr, end: o + size });
      o += size;
    }
    return out;
  }
  function child(u8, box, type, skip) {
    return boxes(u8, box.body + (skip || 0), box.end).find(b => b.type === type) || null;
  }
  function path(u8, root, types) {
    let b = root;
    for (const t of types) { b = child(u8, b, t); if (!b) return null; }
    return b;
  }

  /** 讀一個 m4a：取樣率、聲道、AudioSpecificConfig、stsd 原樣，以及每一幀在檔中的位置。 */
  function parseM4a(u8) {
    if (!(u8 instanceof Uint8Array)) u8 = new Uint8Array(u8);
    const top = boxes(u8, 0, u8.length);
    if (!top.length || top[0].type !== 'ftyp') return null;
    const moov = top.find(b => b.type === 'moov'); if (!moov) return null;
    const traks = boxes(u8, moov.body, moov.end).filter(b => b.type === 'trak');
    for (const trak of traks) {
      const mdia = child(u8, trak, 'mdia'); if (!mdia) continue;
      const hdlr = child(u8, mdia, 'hdlr');
      if (!hdlr || type4(u8, hdlr.body + 8) !== 'soun') continue;
      const mdhd = child(u8, mdia, 'mdhd');
      const stbl = path(u8, mdia, ['minf', 'stbl']);
      if (!mdhd || !stbl) return null;
      const v = u8[mdhd.body];
      const timescale = v === 1 ? u32(u8, mdhd.body + 20) : u32(u8, mdhd.body + 12);
      const stsd = child(u8, stbl, 'stsd');
      if (!stsd || u32(u8, stsd.body + 4) !== 1) return null;
      const entry = boxes(u8, stsd.body + 8, stsd.end)[0];
      if (!entry || entry.type !== 'mp4a') return null;
      const channels = (u8[entry.body + 16] << 8) | u8[entry.body + 17];
      const sampleRate = u32(u8, entry.body + 24) >>> 16;
      const esds = boxes(u8, entry.body + 28, entry.end).find(b => b.type === 'esds');
      const asc = esds ? audioSpecificConfig(u8, esds.body + 4, esds.end) : null;
      if (!asc) return null;
      // 取樣大小
      const stsz = child(u8, stbl, 'stsz'); if (!stsz) return null;
      const fixed = u32(u8, stsz.body + 4); const count = u32(u8, stsz.body + 8);
      const sizes = new Array(count);
      for (let i = 0; i < count; i++) sizes[i] = fixed || u32(u8, stsz.body + 12 + i * 4);
      // 每幀長度
      const stts = child(u8, stbl, 'stts'); if (!stts) return null;
      const deltas = [];
      for (let i = 0, n = u32(u8, stts.body + 4); i < n; i++) deltas.push([u32(u8, stts.body + 8 + i * 8), u32(u8, stts.body + 12 + i * 8)]);
      // chunk 位置
      const stco = child(u8, stbl, 'stco'); const co64 = child(u8, stbl, 'co64');
      const offs = [];
      if (stco) for (let i = 0, n = u32(u8, stco.body + 4); i < n; i++) offs.push(u32(u8, stco.body + 8 + i * 4));
      else if (co64) for (let i = 0, n = u32(u8, co64.body + 4); i < n; i++) offs.push(u32(u8, co64.body + 8 + i * 8) * 4294967296 + u32(u8, co64.body + 12 + i * 8));
      else return null;
      const stsc = child(u8, stbl, 'stsc'); if (!stsc) return null;
      const runs = [];
      for (let i = 0, n = u32(u8, stsc.body + 4); i < n; i++) runs.push([u32(u8, stsc.body + 8 + i * 12), u32(u8, stsc.body + 12 + i * 12)]);
      const at = new Array(count);
      let s = 0;
      for (let c = 0; c < offs.length && s < count; c++) {
        let r = runs.length - 1; while (r > 0 && runs[r][0] > c + 1) r--;
        let o = offs[c];
        for (let k = 0; k < runs[r][1] && s < count; k++, s++) { at[s] = o; o += sizes[s]; }
      }
      if (s < count) return null;
      for (let i = 0; i < count; i++) if (at[i] + sizes[i] > u8.length) return null;
      return { u8, timescale, sampleRate, channels, asc, stsd: u8.subarray(stsd.start, stsd.end), sizes, at, deltas };
    }
    return null;
  }

  // esds 裡的 DecoderSpecificInfo（tag 5）
  function audioSpecificConfig(u8, o, end) {
    const desc = (p) => { // 回傳 [tag, bodyStart, bodyEnd]
      const tag = u8[p++]; let len = 0;
      for (let i = 0; i < 4; i++) { const b = u8[p++]; len = (len << 7) | (b & 0x7f); if (!(b & 0x80)) break; }
      return [tag, p, Math.min(end, p + len)];
    };
    let [tag, b, e] = desc(o);
    if (tag !== 3) return null;
    const flags = u8[b + 2]; b += 3;
    if (flags & 0x80) b += 2;
    if (flags & 0x40) b += 1 + u8[b];
    if (flags & 0x20) b += 2;
    [tag, b, e] = desc(b);
    if (tag !== 4) return null;
    if (u8[b] !== 0x40) return null; // 只收 MPEG-4 Audio
    [tag, b, e] = desc(b + 13);
    if (tag !== 5) return null;
    return Array.from(u8.subarray(b, e)).join(',');
  }

  // ── 寫檔 ──
  const enc = typeof TextEncoder !== 'undefined' ? new TextEncoder() : null;
  function utf8(s) { return enc.encode(String(s || '')); }
  function be32(n) { return new Uint8Array([(n >>> 24) & 255, (n >>> 16) & 255, (n >>> 8) & 255, n & 255]); }
  function be16(n) { return new Uint8Array([(n >>> 8) & 255, n & 255]); }
  function concat(parts) {
    let n = 0; for (const p of parts) n += p.length;
    const out = new Uint8Array(n); let o = 0;
    for (const p of parts) { out.set(p, o); o += p.length; }
    return out;
  }
  function box(type, ...parts) {
    const body = concat(parts.map(p => (typeof p === 'string' ? utf8(p) : p)));
    const out = new Uint8Array(8 + body.length);
    out.set(be32(out.length), 0);
    for (let i = 0; i < 4; i++) out[4 + i] = type.charCodeAt(i) & 255;
    out.set(body, 8);
    return out;
  }
  const zeros = (n) => new Uint8Array(n);
  const MATRIX = concat([be32(0x10000), be32(0), be32(0), be32(0), be32(0x10000), be32(0), be32(0), be32(0), be32(0x40000000)]);

  function ilstItem(name, text) {
    if (!text) return new Uint8Array(0);
    const t = new Uint8Array([0xa9, name.charCodeAt(0), name.charCodeAt(1), name.charCodeAt(2)]);
    const body = box('data', be32(1), be32(0), utf8(text));
    const out = new Uint8Array(8 + body.length);
    out.set(be32(out.length), 0); out.set(t, 4); out.set(body, 8);
    return out;
  }

  /**
   * 把多個 m4a 接成一個。gapsMs[i] = 第 i 句之後的停頓（毫秒）。
   * meta：{ title, album, artist } 寫進 iTunes 標籤（手機的音樂／檔案 App 會顯示）。
   * 回傳 { bytes: Uint8Array, ms } ；格式不合時回傳 null。
   */
  function joinM4a(clips, gapsMs, meta) {
    if (!clips || !clips.length) return null;
    const parsed = [];
    for (const c of clips) { const p = parseM4a(c); if (!p) return null; parsed.push(p); }
    const a = parsed[0];
    if (a.channels > 2 || a.channels < 1) return null;
    for (const p of parsed) {
      if (p.asc !== a.asc || p.sampleRate !== a.sampleRate || p.channels !== a.channels || p.timescale !== a.timescale) return null;
    }
    const silent = a.channels === 2 ? SILENT_STEREO : SILENT_MONO;
    const frameTicks = Math.round(AAC_FRAME * a.timescale / a.sampleRate);
    // 每一幀：[來源 u8, offset, size]；靜音幀用 null
    const frames = []; const stts = [];
    const pushDelta = (n, d) => { const last = stts[stts.length - 1]; if (last && last[1] === d) last[0] += n; else stts.push([n, d]); };
    parsed.forEach((p, i) => {
      for (let k = 0; k < p.sizes.length; k++) frames.push([p.u8, p.at[k], p.sizes[k]]);
      for (const [n, d] of p.deltas) pushDelta(n, d);
      const gap = i < parsed.length - 1 ? Math.max(0, Number((gapsMs || [])[i]) || 0) : 0;
      const n = Math.round(gap * a.sampleRate / 1000 / AAC_FRAME);
      for (let k = 0; k < n; k++) frames.push(null);
      if (n) pushDelta(n, frameTicks);
    });
    let ticks = 0; for (const [n, d] of stts) ticks += n * d;
    let dataBytes = 0; for (const f of frames) dataBytes += f ? f[2] : silent.length;
    const nChunks = Math.ceil(frames.length / SAMPLES_PER_CHUNK);
    const rem = frames.length - (nChunks - 1) * SAMPLES_PER_CHUNK;

    const moovFor = (dataStart) => {
      const stco = [be32(0), be32(nChunks)];
      let o = dataStart;
      for (let c = 0; c < nChunks; c++) {
        stco.push(be32(o));
        for (let k = c * SAMPLES_PER_CHUNK; k < Math.min(frames.length, (c + 1) * SAMPLES_PER_CHUNK); k++) o += frames[k] ? frames[k][2] : silent.length;
      }
      const stscRuns = rem === SAMPLES_PER_CHUNK || nChunks === 1 ? [[1, nChunks === 1 ? rem : SAMPLES_PER_CHUNK]] : [[1, SAMPLES_PER_CHUNK], [nChunks, rem]];
      const stsz = [be32(0), be32(0), be32(frames.length)];
      for (const f of frames) stsz.push(be32(f ? f[2] : silent.length));
      const stbl = box('stbl',
        a.stsd,
        box('stts', be32(0), be32(stts.length), ...stts.flatMap(([n, d]) => [be32(n), be32(d)])),
        box('stsc', be32(0), be32(stscRuns.length), ...stscRuns.flatMap(([f, n]) => [be32(f), be32(n), be32(1)])),
        box('stsz', ...stsz),
        box('stco', ...stco));
      const minf = box('minf', box('smhd', zeros(8)), box('dinf', box('dref', be32(0), be32(1), box('url ', be32(1)))), stbl);
      const mdia = box('mdia',
        box('mdhd', be32(0), be32(0), be32(0), be32(a.timescale), be32(ticks), be16(0x55c4), be16(0)),
        box('hdlr', be32(0), be32(0), 'soun', zeros(12), 'SoundHandler\0'),
        minf);
      const tkhd = box('tkhd', be32(3), be32(0), be32(0), be32(1), be32(0), be32(ticks), zeros(8), be16(0), be16(1), be16(0x0100), be16(0), MATRIX, be32(0), be32(0));
      const mvhd = box('mvhd', be32(0), be32(0), be32(0), be32(a.timescale), be32(ticks), be32(0x10000), be16(0x0100), zeros(10), MATRIX, zeros(24), be32(2));
      const m = meta || {};
      const ilst = box('ilst', ilstItem('nam', m.title), ilstItem('alb', m.album), ilstItem('ART', m.artist), ilstItem('too', m.tool || 'mdWebview'));
      const udta = box('udta', box('meta', be32(0), box('hdlr', be32(0), be32(0), 'mdir', 'appl', zeros(9)), ilst));
      return box('moov', mvhd, box('trak', tkhd, mdia), udta);
    };
    const ftyp = box('ftyp', 'M4A ', be32(0x200), 'M4A ', 'mp42', 'isom');
    const probe = moovFor(0);
    const moov = moovFor(ftyp.length + probe.length + 8);
    const out = new Uint8Array(ftyp.length + moov.length + 8 + dataBytes);
    out.set(ftyp, 0); out.set(moov, ftyp.length);
    let o = ftyp.length + moov.length;
    out.set(be32(8 + dataBytes), o); out.set([0x6d, 0x64, 0x61, 0x74], o + 4); o += 8;
    for (const f of frames) {
      if (f) { out.set(f[0].subarray(f[1], f[1] + f[2]), o); o += f[2]; } else { out.set(silent, o); o += silent.length; }
    }
    return { bytes: out, ms: Math.round(ticks * 1000 / a.timescale), type: 'audio/mp4', ext: 'm4a' };
  }

  /** 單聲道 Float32 取樣 → 16-bit PCM WAV。 */
  function encodeWav(samples, sampleRate) {
    const n = samples.length;
    const buf = new ArrayBuffer(44 + n * 2); const dv = new DataView(buf);
    const str = (o, s) => { for (let i = 0; i < s.length; i++) dv.setUint8(o + i, s.charCodeAt(i)); };
    str(0, 'RIFF'); dv.setUint32(4, 36 + n * 2, true); str(8, 'WAVE');
    str(12, 'fmt '); dv.setUint32(16, 16, true); dv.setUint16(20, 1, true); dv.setUint16(22, 1, true);
    dv.setUint32(24, sampleRate, true); dv.setUint32(28, sampleRate * 2, true); dv.setUint16(32, 2, true); dv.setUint16(34, 16, true);
    str(36, 'data'); dv.setUint32(40, n * 2, true);
    for (let i = 0; i < n; i++) { const s = Math.max(-1, Math.min(1, samples[i])); dv.setInt16(44 + i * 2, s < 0 ? s * 0x8000 : s * 0x7fff, true); }
    return new Uint8Array(buf);
  }

  /** 已解碼的多句（同一取樣率、單聲道 Float32）＋停頓 → 一個 WAV。 */
  function joinPcm(chunks, sampleRate, gapsMs) {
    let n = 0;
    const gapN = chunks.map((_, i) => (i < chunks.length - 1 ? Math.round(Math.max(0, Number((gapsMs || [])[i]) || 0) * sampleRate / 1000) : 0));
    chunks.forEach((c, i) => { n += c.length + gapN[i]; });
    const all = new Float32Array(n); let o = 0;
    chunks.forEach((c, i) => { all.set(c, o); o += c.length + gapN[i]; });
    return { bytes: encodeWav(all, sampleRate), ms: Math.round(n * 1000 / sampleRate), type: 'audio/wav', ext: 'wav' };
  }

  /** 檔名：去掉檔案系統不收的字元，限制長度。 */
  function safeFileName(s, max) {
    const t = String(s || '').replace(/[\\/:*?"<>|\u0000-\u001f\u007f]+/g, ' ').replace(/\s+/g, ' ').trim().replace(/^\.+/, '');
    const arr = Array.from(t);
    return (arr.length > (max || 60) ? arr.slice(0, max || 60).join('') + '…' : t) || '朗讀';
  }

  return { parseM4a, joinM4a, joinPcm, encodeWav, safeFileName, SILENT_MONO };
}));
