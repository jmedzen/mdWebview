// 回到頂部（↑）：經文與全文搜尋結果頁（/?search=）共用同一顆（2026-12-09）。
// 以前按鈕放在 #contentWrapper 裡，搜尋結果頁時整個 #contentWrapper 是 display:none，
// 按鈕跟著藏起來，所以結果頁往下捲也看不到。現在按鈕放在 #contentWrapper 外，
// 由 reader-footer.js setupBackToTop 決定何時出現：經文或搜尋結果頁、捲超過 400px；
// 首頁、聽經目錄、資料夾總覽照舊不出現。
const { test, describe } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');

const ROOT_DIR = path.resolve(__dirname, '..');
const read = (f) => fs.readFileSync(path.join(ROOT_DIR, f), 'utf8');

describe('回到頂部：結構', () => {
  test('index.html 的 #backToTop 在 #contentWrapper 外、仍在 #content 裡', () => {
    const html = read('index.html');
    const main = html.indexOf('id="content"');
    const wrap = html.indexOf('id="contentWrapper"');
    const btn = html.indexOf('id="backToTop"');
    const loading = html.indexOf('id="contentLoading"');
    const mainEnd = html.indexOf('</main>', main);
    assert.ok(main > 0 && wrap > main && btn > 0, '找不到 #content／#contentWrapper／#backToTop');
    assert.equal(html.split('id="backToTop"').length, 2, '只能有一顆 #backToTop');
    // #contentWrapper 的結束：從它開始數 <div 與 </div>，找到配對的那個 </div>
    let depth = 0; let wrapEnd = -1;
    const re = /<div\b|<\/div>/g; re.lastIndex = html.lastIndexOf('<div', wrap);
    for (let m; (m = re.exec(html));) {
      depth += m[0] === '</div>' ? -1 : 1;
      if (depth === 0) { wrapEnd = m.index; break; }
    }
    assert.ok(wrapEnd > wrap, '找不到 #contentWrapper 的結尾');
    assert.ok(btn > wrapEnd, '#backToTop 必須在 #contentWrapper 外（搜尋結果頁時 #contentWrapper 是 display:none）');
    assert.ok(btn < mainEnd && btn < loading, '#backToTop 仍放在 #content（主捲動區）裡');
  });
});

describe('回到頂部：何時出現', () => {
  function makeEnv() {
    const cls = () => { const s = new Set(); return { add: (c) => s.add(c), remove: (c) => s.delete(c), contains: (c) => s.has(c), toggle: (c, on) => { if (on === undefined) on = !s.has(c); if (on) s.add(c); else s.delete(c); return on; } }; };
    const listeners = {};
    const content = { scrollTop: 0, addEventListener: (t, f) => { (listeners[t] = listeners[t] || []).push(f); }, scrollTo: (o) => { content.lastScrollTo = o; } };
    const btnListeners = {};
    const btn = { classList: cls(), addEventListener: (t, f) => { btnListeners[t] = f; } };
    const wrapper = { style: { display: 'none' } };
    const els = { content, backToTop: btn, contentWrapper: wrapper, readerFooter: null };
    global.window = {};
    global.document = { body: { classList: cls() }, addEventListener() {} };
    global.requestAnimationFrame = (f) => f();
    delete require.cache[require.resolve('../reader-footer.js')];
    const mod = require('../reader-footer.js').create({ $: (id) => els[id], smoothBehavior: () => 'auto' });
    mod.setupReaderFooter(content, btn);
    const scrollTo = (y) => { content.scrollTop = y; for (const f of listeners.scroll || []) f(); return btn.classList.contains('visible'); };
    return { btn, wrapper, scrollTo, click: () => btnListeners.click(), content };
  }

  test('全文搜尋結果頁：捲超過 400px 出現，點了回到最上面', () => {
    const env = makeEnv();
    document.body.classList.add('search-view-open');
    assert.equal(env.scrollTo(200), false);
    assert.equal(env.scrollTo(900), true, '搜尋結果頁往下捲應出現回到頂部');
    env.click();
    assert.deepEqual(env.content.lastScrollTo, { top: 0, behavior: 'auto' });
  });

  test('經文：和以前一樣，捲超過 400px 出現', () => {
    const env = makeEnv();
    env.wrapper.style.display = '';
    assert.equal(env.scrollTo(100), false);
    assert.equal(env.scrollTo(1200), true);
    assert.equal(env.scrollTo(0), false);
  });

  test('首頁、聽經目錄、資料夾總覽（#contentWrapper 收起、不是搜尋結果頁）：不出現', () => {
    const env = makeEnv();
    assert.equal(env.scrollTo(1500), false);
  });

  test('app.js 不再自己切換 visible（交給 reader-footer.js）', () => {
    const app = read('app.js');
    assert.doesNotMatch(app, /backToTop\.classList\.toggle\('visible'/);
    assert.match(read('reader-footer.js'), /search-view-open/);
  });
});
