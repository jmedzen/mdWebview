'use strict';
/**
 * 入門次第：站長排的讀經路線（2026-12-20，UI/UX 報告第 13 項）
 *
 * 後台「推薦閱讀」頁的文字框，一條路線一段：
 *
 *   # 初學入門｜先讀短的，認識般若
 *   玅境長老講記/心經/長老-般若波羅蜜多心經.md
 *   玅境長老講記/金剛經/長老-1996金剛經講記.md｜金剛經講記
 *
 * 「#」開頭是路線名稱（全形「｜」後面是一句說明，可省略）；其餘每行一篇，依序讀，
 * 「｜」後面是首頁顯示的篇名（省略時用檔名）。「//」開頭的行是備註，不顯示。
 * 首頁顯示前兩條，其餘收在「其他路線」；每條有進度和「下一篇」（進度只在讀者本機）。
 *
 * 純函式，不碰檔案系統；server.js 傳 exists、isBlacklisted 進 publicPaths。
 */

const MAX_PATHS = 6;
const MAX_STEPS = 40;
const MAX_TITLE = 30;
const MAX_DESC = 60;
const MAX_NAME = 40;

const clip = (s, n) => Array.from(String(s || '').trim()).slice(0, n).join('');
const normPath = p => String(p || '').replace(/\\/g, '/').split('/').map(s => s.trim()).filter(Boolean).join('/');

/** 後台文字框 → [{ title, desc, steps: [{ path, name }] }]；已是陣列時重新整理一次（限長、去空）。 */
function parse(input) {
  if (Array.isArray(input)) return normalize(input);
  const out = [];
  let cur = null;
  for (const raw of String(input || '').split(/\r?\n/)) {
    const line = raw.trim();
    if (!line || line.startsWith('//')) continue;
    if (line.startsWith('#')) {
      const [title, desc] = line.replace(/^#+\s*/, '').split('｜');
      cur = { title: clip(title, MAX_TITLE), desc: clip(desc, MAX_DESC), steps: [] };
      if (cur.title) out.push(cur); else cur = null;
      continue;
    }
    if (!cur) { cur = { title: '入門次第', desc: '', steps: [] }; out.push(cur); }
    const [p, name] = line.split('｜');
    const path = normPath(p.replace(/^\[\[|\]\]$/g, ''));
    if (path && cur.steps.length < MAX_STEPS) cur.steps.push({ path, name: clip(name, MAX_NAME) });
  }
  return out.filter(r => r.steps.length).slice(0, MAX_PATHS);
}

function normalize(arr) {
  const out = [];
  for (const r of arr) {
    if (!r || typeof r !== 'object') continue;
    const title = clip(r.title, MAX_TITLE);
    const steps = (Array.isArray(r.steps) ? r.steps : [])
      .map(s => ({ path: normPath(s && s.path), name: clip(s && s.name, MAX_NAME) }))
      .filter(s => s.path)
      .slice(0, MAX_STEPS);
    if (title && steps.length) out.push({ title, desc: clip(r.desc, MAX_DESC), steps });
  }
  return out.slice(0, MAX_PATHS);
}

/** parse 的反向：給後台文字框。 */
function toText(paths) {
  return normalize(Array.isArray(paths) ? paths : []).map(r =>
    [`# ${r.title}${r.desc ? `｜${r.desc}` : ''}`, ...r.steps.map(s => `${s.path}${s.name ? `｜${s.name}` : ''}`)].join('\n')
  ).join('\n\n');
}

/**
 * 給首頁的路線：拿掉黑名單和不存在的篇（只寫檔名、沒有資料夾的交給前端用 wikilink 對照找），
 * 沒剩任何一篇的路線整條不出。opts：{ exists(path) → bool, isBlacklisted(path) → bool }。
 */
function publicPaths(paths, opts = {}) {
  const exists = opts.exists || (() => true);
  const black = opts.isBlacklisted || (() => false);
  return normalize(Array.isArray(paths) ? paths : []).map(r => ({
    ...r,
    steps: r.steps.filter(s => !black(s.path) && (!s.path.includes('/') || exists(s.path))),
  })).filter(r => r.steps.length);
}

module.exports = { parse, toText, publicPaths, MAX_PATHS, MAX_STEPS };
