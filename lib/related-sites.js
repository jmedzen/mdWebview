'use strict';
/**
 * 相關網站（首頁頁尾、經文卷終最後一行）— 後台設定的驗證與整理。
 *
 * 設定存成多行文字 settings.relatedSites，一行一站：「名稱 | 網址」。
 * 也接受「名稱 網址」與只寫網域（自動補 https://）。只收 http(s)，
 * 最多 8 站、名稱最多 20 字；不合格的行直接丟掉。前端 related-sites.js 用同樣的規則解析。
 */

const MAX_SITES = 8;
const MAX_NAME = 20;

const DEFAULT_RELATED_SITES = [
  '大覺精舍 | https://www.mahabodhi.co',
  '玅境法軒 | https://ui2.mahabodhi.co',
  '行動聽課 | https://miuking.mahabodhi.co'
].join('\n');

/** 一行 → { name, url }；不合格回傳 null。 */
function parseLine(line) {
  const s = String(line || '').trim();
  if (!s) return null;
  const m = s.match(/^(.+?)\s*(?:[|｜]\s*|\s+)(\S+)$/);
  if (!m) return null;
  const name = m[1].replace(/[|｜]\s*$/, '').trim().slice(0, MAX_NAME);
  let raw = m[2].trim();
  if (!/^[a-z][a-z0-9+.-]*:/i.test(raw)) {
    // 只寫網域（ui2.mahabodhi.co）：補 https://
    if (!/^[a-z0-9-]+(\.[a-z0-9-]+)+(?::\d+)?(\/\S*)?$/i.test(raw)) return null;
    raw = 'https://' + raw;
  }
  let u;
  try { u = new URL(raw); } catch (_) { return null; }
  if (u.protocol !== 'https:' && u.protocol !== 'http:') return null;
  if (!name) return null;
  return { name, url: (u.pathname === '/' && !u.search && !u.hash) ? u.origin : u.href };
}

function parseRelatedSites(text) {
  const out = [];
  for (const line of String(text || '').replace(/\r\n?/g, '\n').split('\n')) {
    const site = parseLine(line);
    if (site) out.push(site);
    if (out.length >= MAX_SITES) break;
  }
  return out;
}

/** 存檔前整理成標準格式「名稱 | 網址」。 */
function normalizeRelatedSites(text) {
  return parseRelatedSites(text).map(s => `${s.name} | ${s.url}`).join('\n');
}

module.exports = { DEFAULT_RELATED_SITES, parseRelatedSites, normalizeRelatedSites, MAX_SITES };
