/**
 * @file lib/rate-key.js — 限速用的來源鍵與計數表淘汰
 *
 * 只給「限速」用：把同一個 IPv6 /64 網段算成同一個來源（一般住家或主機拿到的就是一整段 /64）。
 * 分析、日誌、稽核紀錄照舊用 getClientIP() 的原始位址，這裡不碰。
 */

const net = require('net');

/**
 * 限速用的來源鍵。IPv4 原樣；IPv6 取前 64 位元（/64 網段）。
 * 無法辨識的值原樣回傳（空字串仍是空字串）。
 */
function rateLimitKey(ip) {
  const s = typeof ip === 'string' ? ip.trim() : '';
  if (!s || net.isIP(s) !== 6) return s;
  const mapped = s.toLowerCase().startsWith('::ffff:') ? s.slice(7) : '';
  if (mapped && net.isIP(mapped) === 4) return mapped;
  const groups = expandIPv6(s);
  if (!groups) return s;
  return `${groups.slice(0, 4).join(':')}::/64`;
}

/** 把 IPv6 展開成 8 組四位十六進位（小寫）；格式不對回 null。 */
function expandIPv6(addr) {
  let s = addr.toLowerCase();
  const zone = s.indexOf('%');
  if (zone >= 0) s = s.slice(0, zone);
  // 結尾內嵌 IPv4（::ffff:1.2.3.4、64:ff9b::1.2.3.4）先換成兩組十六進位
  const m = s.match(/^(.*:)(\d+\.\d+\.\d+\.\d+)$/);
  if (m) {
    const p = m[2].split('.').map(Number);
    s = m[1] + ((p[0] << 8) | p[1]).toString(16) + ':' + ((p[2] << 8) | p[3]).toString(16);
  }
  const halves = s.split('::');
  if (halves.length > 2) return null;
  const head = halves[0] ? halves[0].split(':') : [];
  const tail = halves.length === 2 && halves[1] ? halves[1].split(':') : [];
  const fill = 8 - head.length - tail.length;
  if (halves.length === 1 ? fill !== 0 : fill < 1) return null;
  const groups = head.concat(new Array(halves.length === 2 ? fill : 0).fill('0'), tail);
  if (groups.length !== 8 || groups.some(g => !/^[0-9a-f]{1,4}$/.test(g))) return null;
  return groups.map(g => g.padStart(4, '0'));
}

/**
 * 計數表超過上限時淘汰一筆。先看最舊的 sampleSize 筆，挑「分數最低」的丟掉
 * （分數＝目前累積的次數），被保護的（例如正在鎖定中）不丟。
 * 這樣大量新來源灌進來時，丟掉的是只出現一兩次的，不是累積很多次的。
 * 樣本裡全都被保護時，才丟最舊的那筆，確保表不會無限長大。
 */
function evictLowest(map, score, isProtected = () => false, sampleSize = 200) {
  let victim;
  let best = Infinity;
  let first;
  let i = 0;
  for (const [key, value] of map) {
    if (i === 0) first = key;
    if (i++ >= sampleSize) break;
    if (isProtected(key, value)) continue;
    const s = score(key, value);
    if (s < best) { best = s; victim = key; if (s <= 1) break; }
  }
  map.delete(victim !== undefined ? victim : first);
}

module.exports = { rateLimitKey, expandIPv6, evictLowest };
