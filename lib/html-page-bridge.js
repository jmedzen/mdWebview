/* mdview 頁面小幫手：由 lib/html-page.js 放進每一個 .page.html 的 <head> 最前面，在頁面自己的程式之前執行。
   頁面在隔離區（不同來源）裡，碰不到網站的 cookie、localStorage 與登入；這裡只做四件事：
   深淺色與字級、記住讀者的選擇、站內外連結、讀到哪裡。全部用 postMessage 和閱讀器（html-page.js）往來。
   這份程式直接送到瀏覽器：不能用 Node 的東西，也不能出現會提早結束 script 的字串。 */
(function () {
  'use strict';
  var init = {};
  try { init = JSON.parse(window.name || '{}').mdview || {}; } catch (e) { init = {}; }
  var inReader = window.parent !== window;
  var root = document.documentElement;

  function post(msg) {
    if (!inReader) return;
    msg.mdview = 1;
    try { window.parent.postMessage(msg, '*'); } catch (e) { /* 閱讀器已經關掉這一頁 */ }
  }

  // ── 深淺色、字級：頁面用 :root[data-theme="dark"] 或 light-dark() 就會跟著閱讀器 ──
  // 頁面自己有和網站同名的主題（init.themes，伺服器從原始碼讀出來的）時，改套那一個
  var themes = init.themes || {};
  var now = { theme: '', name: '' };
  var undo = []; // 換到頁面沒有的主題時，還原成頁面原來的樣子
  function setAttr(el, attr, value) {
    var old = el.getAttribute(attr);
    if (old === value) return;
    undo.push(function () { if (old === null) el.removeAttribute(attr); else el.setAttribute(attr, old); });
    el.setAttribute(attr, value);
  }
  function setClass(el, value, wanted) {
    Object.keys(themes).forEach(function (id) { // 同時只留一個主題
      var c = themes[id].value;
      if (themes[id].attr !== 'class' || c === value || !el.classList.contains(c)) return;
      el.classList.remove(c);
      undo.push(function () { el.classList.add(c); });
    });
    if (!wanted || el.classList.contains(value)) return;
    el.classList.add(value);
    undo.push(function () { el.classList.remove(value); });
  }
  function ownTheme() { return Object.prototype.hasOwnProperty.call(themes, now.name) ? themes[now.name] : null; }
  function applyOwn() {
    var t = ownTheme(), body = document.body;
    if (!t) return;
    if (t.attr === 'class') {
      setClass(root, t.value, !t.body);
      if (body) setClass(body, t.value, t.body);
    } else {
      if (!t.body) setAttr(root, t.attr, t.value);
      if (body && (t.body || body.hasAttribute(t.attr))) setAttr(body, t.attr, t.value);
    }
    markMenu(t.value);
  }
  // 頁面自己的主題選單：跟著標出現在用的那一個。只改標示（aria-pressed、aria-checked、下拉選單），不觸發頁面的程式
  function markMenu(value) {
    var names = Object.keys(themes).map(function (id) { return themes[id].value; });
    function isMenu(values) { return values.indexOf(value) >= 0 && values.filter(function (v) { return names.indexOf(v) >= 0; }).length >= 2; }
    ['aria-pressed', 'aria-checked'].forEach(function (state) {
      var groups = {}; // 同一個 data-* 的按鈕算一組
      document.querySelectorAll('[' + state + ']').forEach(function (el) {
        Array.prototype.forEach.call(el.attributes, function (a) {
          if (a.name.indexOf('data-') === 0) (groups[a.name] = groups[a.name] || []).push({ el: el, v: a.value });
        });
      });
      Object.keys(groups).forEach(function (k) {
        if (!isMenu(groups[k].map(function (b) { return b.v; }))) return;
        groups[k].forEach(function (b) { b.el.setAttribute(state, String(b.v === value)); });
      });
    });
    document.querySelectorAll('select').forEach(function (s) {
      if (isMenu(Array.prototype.map.call(s.options, function (o) { return o.value; }))) s.value = value;
    });
  }
  function look(o) {
    if ((o.theme === 'dark' || o.theme === 'light') && (o.theme !== now.theme || o.name !== now.name)) { // 只換字級時，不動讀者在頁面裡自己選的主題
      now = { theme: o.theme, name: o.name };
      while (undo.length) undo.pop()();
      var t = ownTheme();
      if (!t || t.attr !== 'data-theme' || t.body) root.setAttribute('data-theme', o.theme);
      root.style.colorScheme = o.theme;
      applyOwn();
      // 頁面自己的主題選單可以聽這個，跟著改標示
      if (t) document.dispatchEvent(new CustomEvent('mdview:theme', { detail: { theme: t.value } }));
    }
    if (typeof o.zoom === 'number' && o.zoom >= 0.5 && o.zoom <= 3) root.style.zoom = o.zoom === 1 ? '' : String(o.zoom);
  }
  look(init);
  // 寫在 <body> 上的主題：<body> 一出現就套，不先閃一下預設的樣子
  if (ownTheme() && !document.body && typeof MutationObserver === 'function') {
    new MutationObserver(function (_, ob) { if (document.body) { ob.disconnect(); applyOwn(); } }).observe(root, { childList: true });
  }
  window.addEventListener('message', function (e) {
    if (!inReader || e.source !== window.parent || !e.data || e.data.mdview !== 1) return;
    if (e.data.type === 'look') look(e.data);
  });

  // ── 記住讀者的選擇：隔離區裡原本的 localStorage 一碰就出錯，換成一份會請閱讀器代存的 ──
  var MAX_STORE = 64 * 1024; // 字元，和 html-page.js 的 STORE_MAX 一致
  function makeStorage(seed, onChange) {
    var data = Object.create(null);
    Object.keys(seed || {}).forEach(function (k) { data[k] = String(seed[k]); });
    function size() { return Object.keys(data).reduce(function (n, k) { return n + k.length + data[k].length; }, 0); }
    var api = {
      getItem: function (k) { k = String(k); return k in data ? data[k] : null; },
      setItem: function (k, v) {
        k = String(k); v = String(v);
        var had = k in data, old = data[k];
        if (had && old === v) return;
        data[k] = v;
        if (size() > MAX_STORE) {
          if (had) data[k] = old; else delete data[k];
          throw new DOMException('這一頁能存的資料已滿', 'QuotaExceededError');
        }
        onChange(data);
      },
      removeItem: function (k) { k = String(k); if (k in data) { delete data[k]; onChange(data); } },
      clear: function () { Object.keys(data).forEach(function (k) { delete data[k]; }); onChange(data); },
      key: function (i) { var ks = Object.keys(data); return i >= 0 && i < ks.length ? ks[i] : null; }
    };
    Object.defineProperty(api, 'length', { get: function () { return Object.keys(data).length; } });
    if (typeof Proxy !== 'function') return api;
    // localStorage.xxx = … 這種寫法也要能用
    return new Proxy(api, {
      get: function (t, k) { return k in t || typeof k !== 'string' ? t[k] : (k in data ? data[k] : undefined); },
      set: function (t, k, v) { api.setItem(k, v); return true; },
      has: function (t, k) { return k in t || k in data; },
      deleteProperty: function (t, k) { api.removeItem(k); return true; }
    });
  }
  var pending = false;
  function saveSoon(data) {
    if (pending) return;
    pending = true;
    Promise.resolve().then(function () { pending = false; post({ type: 'store', data: Object.assign({}, data) }); });
  }
  function install(name, value) {
    try { Object.defineProperty(window, name, { value: value, configurable: true, enumerable: true }); } catch (e) { /* 舊瀏覽器不給換：頁面照樣能看，只是記不住 */ }
  }
  install('localStorage', makeStorage(init.store, saveSoon));
  install('sessionStorage', makeStorage(null, function () {}));

  // ── 連結：# 開頭在頁內跳；站內經文交給閱讀器打開；其他開新分頁 ──────────
  function readerTarget(raw) {
    var u;
    try { u = new URL(raw, document.baseURI); } catch (e) { return null; }
    if (u.origin !== location.origin) return null;
    // /?file=…、?file=…（可加 &line=）與 /?dir=…
    var line = parseInt(u.searchParams.get('line'), 10) || 0;
    if (/(^|[?&])file=/.test(raw)) return { file: u.searchParams.get('file') || '', line: line };
    if (/(^|[?&])dir=/.test(raw)) return { dir: u.searchParams.get('dir') || '' };
    // 旁邊的檔案：直接寫相對路徑（T0235.md、../論/甲.page.html）
    var m = /^([^?#]+\.(?:md|html))(?:[?#].*)?$/i.exec(raw);
    if (!m || raw.charAt(0) === '/' || /^[a-z][a-z0-9+.-]*:/i.test(raw) || !init.path) return null;
    var parts = init.path.split('/').slice(0, -1);
    var rel = m[1];
    try { rel = decodeURIComponent(rel); } catch (e) { /* 照原樣 */ }
    rel.split('/').forEach(function (s) { if (s === '..') parts.pop(); else if (s && s !== '.') parts.push(s); });
    return { file: parts.join('/'), line: 0 };
  }
  window.addEventListener('click', function (e) {
    if (e.defaultPrevented) return;
    var a = e.target && e.target.closest ? e.target.closest('a[href]') : null;
    var raw = a && a.getAttribute('href').trim();
    if (!raw || raw.charAt(0) === '#' || /^(?:javascript|mailto|tel|data|blob):/i.test(raw)) return;
    var to = inReader ? readerTarget(raw) : null;
    if (to) {
      e.preventDefault();
      post({ type: 'open', file: to.file, line: to.line, dir: to.dir });
      return;
    }
    a.setAttribute('target', '_blank');
    a.setAttribute('rel', 'noopener noreferrer');
  });

  // 在頁面裡按一下，閱讀器收不到：告訴它，開著的選單才會收起來
  window.addEventListener('pointerdown', function () { post({ type: 'press' }); }, true);

  // ── 讀到哪裡：回報給標題列與歷程；重新打開時回到原位 ──────────────────
  function maxScroll() {
    var el = document.scrollingElement || root;
    return Math.max(0, el.scrollHeight - window.innerHeight);
  }
  var timer = 0;
  function report() {
    timer = 0;
    var max = maxScroll();
    post({ type: 'scroll', at: max > 0 ? Math.min(1, Math.max(0, window.scrollY / max)) : 1 });
  }
  window.addEventListener('scroll', function () { if (!timer) timer = setTimeout(report, 150); }, { passive: true });

  var moved = false;
  ['wheel', 'touchstart', 'keydown', 'pointerdown'].forEach(function (t) {
    window.addEventListener(t, function () { moved = true; }, { passive: true, capture: true });
  });
  function goBack() {
    if (moved || location.hash || !(init.at > 0)) return;
    window.scrollTo(0, Math.round(init.at * maxScroll()));
  }
  // 頁面的程式啟動時常會套自己的預設主題：等它跑完再套一次。讀者已經動手操作就不再改
  function settleTheme() {
    if (!moved) applyOwn();
    setTimeout(function () { if (!moved) applyOwn(); }, 0);
  }
  document.addEventListener('DOMContentLoaded', function () {
    settleTheme();
    goBack();
    post({ type: 'ready' });
  });
  window.addEventListener('load', function () { settleTheme(); goBack(); report(); });
})();
