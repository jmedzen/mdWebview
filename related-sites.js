/* ================================================================
   mdWebview — 相關網站（related-sites.js）

   首頁頁尾的「相關網站」區塊，以及經文卷終頁尾最後一行的同一組連結。
   網站清單是後台「頁尾與功能開關」的 settings.relatedSites（一行一站「名稱 | 網址」），
   預設是大覺精舍、玅境法軒、行動聽課。解析規則與後端 lib/related-sites.js 相同。
   不依賴 app.js：首頁由 app.js updateWelcomeFooter 呼叫 renderWelcome，
   卷終頁尾由 reader-footer.js 呼叫 html('rf-related')。
   ================================================================ */
(function (root) {
  'use strict';

  const MAX_SITES = 8;
  const MAX_NAME = 20;

  const esc = (s) => String(s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);

  function parseLine(line) {
    const s = String(line || '').trim();
    if (!s) return null;
    const m = s.match(/^(.+?)\s*(?:[|｜]\s*|\s+)(\S+)$/);
    if (!m) return null;
    const name = m[1].replace(/[|｜]\s*$/, '').trim().slice(0, MAX_NAME);
    let raw = m[2].trim();
    if (!/^[a-z][a-z0-9+.-]*:/i.test(raw)) {
      if (!/^[a-z0-9-]+(\.[a-z0-9-]+)+(?::\d+)?(\/\S*)?$/i.test(raw)) return null;
      raw = 'https://' + raw;
    }
    let u;
    try { u = new URL(raw); } catch (_) { return null; }
    if (u.protocol !== 'https:' && u.protocol !== 'http:') return null;
    if (!name) return null;
    return { name, url: (u.pathname === '/' && !u.search && !u.hash) ? u.origin : u.href, host: u.host };
  }

  function parse(text) {
    const out = [];
    for (const line of String(text || '').replace(/\r\n?/g, '\n').split('\n')) {
      const site = parseLine(line);
      if (site) out.push(site);
      if (out.length >= MAX_SITES) break;
    }
    return out;
  }

  /** 一組連結的 HTML；沒有網站回傳空字串。cls 是外層 class（首頁 related-sites，卷終 rf-related）。 */
  function html(text, cls) {
    const sites = parse(text);
    if (!sites.length) return '';
    // 四站以內排一排；五站以上分兩排（5→3+2、8→4+4）。手機每排最多三站，四站排 2×2
    const cols = sites.length <= 4 ? sites.length : Math.ceil(sites.length / 2);
    const phone = cols === 4 ? 2 : cols;
    return `<nav class="${esc(cls || 'related-sites')}" aria-label="相關網站">`
      + `<div class="related-sites-title">相關網站</div><ul style="--rs-cols:${cols};--rs-cols-phone:${phone}">`
      + sites.map(s => `<li><a href="${esc(s.url)}" target="_blank" rel="noopener noreferrer">`
        + `<b>${esc(s.name)}</b><small>${esc(s.host)}</small></a></li>`).join('')
      + `</ul></nav>`;
  }

  /** 首頁頁尾：settings 是後台設定（沒給就用 window.__APP_CONFIG__）。 */
  function renderWelcome(settings) {
    const el = document.getElementById('welcomeRelated');
    if (!el) return;
    const s = settings || root.__APP_CONFIG__ || {};
    if (s.relatedSites === undefined) return; // 這次更新沒帶這個欄位：保留現狀
    const out = html(s.relatedSites, 'related-sites');
    el.innerHTML = out;
    el.hidden = !out;
  }

  root.MdwRelatedSites = { parse, html, renderWelcome };
})(typeof window !== 'undefined' ? window : globalThis);
