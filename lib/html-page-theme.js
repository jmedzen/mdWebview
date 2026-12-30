'use strict';
/**
 * lib/html-page-theme.js — 互動網頁（.page.html）自己有沒有設計和網站同名的主題，2026-12
 *
 * 從頁面的原始碼讀，不執行頁面。認得的寫法（ARCHITECTURE.md §29.3）：
 *   - 樣式裡寫給 <html>／<body> 的 [data-theme="paper"]（屬性名含 theme、skin、palette 的 data-* 都算；
 *     其他名字的 data-*，例如 [data-t=paper]，要寫了三種以上同名主題才算，免得把別的用途當成主題）
 *   - class：.theme-paper、.paper-theme，或 html.paper、body.paper
 *   - <html>、<body> 標籤上預設就寫著的同名主題
 * 結果隨 /api/html-page/info 交給閱讀器，由 lib/html-page-bridge.js 在頁面裡套用。
 */

// 網站的主題代號 → 也算同名的寫法（介面上看得到的名稱）。和 index.html 的主題選單一致，測試會比對
const SITE_THEMES = {
  'obsidian-dark': ['night', '夜藍'],
  'obsidian-light': ['mist', '霧灰'],
  paper: ['素紙'],
  moon: ['月白'],
  bamboo: ['竹青'],
  solarized: ['moss', '苔夜'],
  zen: ['禪風'],
  gruvbox: []
};
const BY_NAME = new Map();
for (const [id, names] of Object.entries(SITE_THEMES)) for (const n of [id, ...names]) BY_NAME.set(n, id);

const NAME = '[\\w\\u4e00-\\u9fff-]+';
const ATTR = 'data-[\\w-]+';
const THEME_ATTR_RE = /(?:^|-)(?:theme|skin|palette)(?:-|$)/i;
const MIN_NAMED = 3; // 屬性名看不出是主題時，至少要有幾種同名主題
const ATTR_SEL_RE = new RegExp(`\\[\\s*(${ATTR})\\s*=\\s*["']?(${NAME})["']?\\s*[is]?\\s*\\]`, 'gi');
const CLASS_SEL_RE = new RegExp(`\\.(${NAME})`, 'g');
const TAG_ATTR_RE = new RegExp(`\\s(${ATTR}|class)\\s*=\\s*(?:"([^"]*)"|'([^']*)'|([^\\s>]+))`, 'gi');

/** 選擇器裡，這個位置之前、同一個元素的那一截（只往回看一小段：樣式裡可能有很長的 data: 字型）。 */
const before = (css, at) => /[^\s,{}()>+~;]*$/.exec(css.slice(Math.max(0, at - 120), at))[0];
/** 'theme-paper'、'paper-theme' → 'paper'；不是這種寫法回空字串。 */
const themeOfClass = (c) => { const m = /^(?:theme-(.+)|(.+)-theme)$/i.exec(c); return m ? m[1] || m[2] : ''; };

/**
 * @returns {Object<string, {attr: string, value: string, body: boolean}>} 網站主題代號 → 在頁面裡怎麼套；
 *   attr 是屬性名稱或 'class'，body＝要寫在 <body> 上。頁面沒有同名主題時是空物件。
 */
function pageThemes(html) {
  const src = String(html || '').replace(/<!--[\s\S]*?-->/g, '');
  const css = [...src.matchAll(/<style(?=[\s>])[^>]*>([\s\S]*?)<\/style\s*>/gi)].map(m => m[1]).join('\n').replace(/\/\*[\s\S]*?\*\//g, ' ');
  const found = {}, exact = {};
  const add = (name, attr, value, body) => {
    const id = BY_NAME.get(String(name).toLowerCase());
    if (!id) return;
    const isId = String(name).toLowerCase() === id;
    if (found[id] && (exact[id] || !isId)) return; // 先找到的優先；代號優先於別名
    found[id] = { attr, value, body };
    exact[id] = isId;
  };

  const attrSels = [], named = {}; // named：屬性 → 寫了哪幾種同名主題
  for (const m of css.matchAll(ATTR_SEL_RE)) {
    const id = BY_NAME.get(m[2].toLowerCase()), attr = m[1].toLowerCase();
    if (!id) continue;
    const el = before(css, m.index);
    // 只算寫給整頁的；.swatch[data-theme="paper"] 之類是頁面自己選單上的色塊
    if (el && !/^(?:html|:root|body)(?![\w-])/i.test(el)) continue;
    attrSels.push({ attr, value: m[2], body: /^body/i.test(el) });
    (named[attr] = named[attr] || new Set()).add(id);
  }
  const isThemeAttr = (attr) => THEME_ATTR_RE.test(attr) || (!!named[attr] && named[attr].size >= MIN_NAMED);
  for (const s of attrSels) if (isThemeAttr(s.attr)) add(s.value, s.attr, s.value, s.body);
  for (const m of css.matchAll(CLASS_SEL_RE)) {
    const name = themeOfClass(m[1]);
    if (!name && !BY_NAME.has(m[1].toLowerCase())) continue;
    const el = before(css, m.index);
    const whole = /^(?:html|:root|body)(?![\w-])/i.test(el);
    if (whole || (name && !el)) add(name || m[1], 'class', m[1], /^body/i.test(el));
  }
  for (const tag of ['html', 'body']) {
    const open = new RegExp(`<${tag}(?=[\\s>])[^>]*>`, 'i').exec(src);
    for (const m of open ? open[0].matchAll(TAG_ATTR_RE) : []) {
      const value = m[2] || m[3] || m[4] || '';
      if (m[1].toLowerCase() !== 'class') { if (isThemeAttr(m[1].toLowerCase())) add(value.trim(), m[1].toLowerCase(), value.trim(), tag === 'body'); }
      else for (const c of value.split(/\s+/)) add(themeOfClass(c), 'class', c, tag === 'body');
    }
  }
  return found;
}

module.exports = { pageThemes, SITE_THEMES };
