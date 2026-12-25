/* ================================================================
   mdWebview — 簡易模式與字級的級距（simple-mode.js）

   給老人家用的大字、大按鈕版面（2026-12-24）。右上角選單「簡易模式」打開後：
     - 首頁只有接著讀、讀經、聽經、找經、書籤、離線朗讀、字小／字大、回到完整版（index.html #simpleHome，
       放在 #welcomeScreen 裡，所以「哪時候算首頁」完全沿用 goHome 的規則）
     - 閱讀時上面是回首頁、字小、字大，下面是加書籤、念給我聽；朗讀中下面換成完整模式的播放器
       （#ttsBar），只藏起「正在念的句子」，因為上面的經文已經標示出來
   其他工具（側欄、標題列、選字選單、頁尾工具）由 style.css「簡易模式」一段藏起來。

   開關存 localStorage（STORAGE_KEY），<html> 的 simple-mode 類別在畫面出現前就加上
   （lib/static-cache.js 的行內腳本），不會先閃一下完整版。
   簡易模式與完整版各記自己的字級（FONTS_KEY），切回完整版時字級照舊。

   純函式（stepFont、featuredSutras）不碰 DOM，Node 測試可直接 require。
   ================================================================ */
(function (root) {
  'use strict';

  const STORAGE_KEY = 'mdWebview-user-simplemode';
  const SHARE_QUERY = '?simple=1'; // 分享網址：打開就是簡易模式
  const FONTS_KEY = 'mdWebview-user-simplemode-fonts';

  // ── 字級 ──
  const FONT_MIN = 12;
  const FONT_MAX = 56;
  const BIG_STEPS = [32, 40, 48, 56];        // 32 以後一次跳一級（一次加 1 要按二十幾下）
  const SIMPLE_STEPS = [24, 32, 40, 48, 56]; // 簡易模式只有這五級
  const SIMPLE_DEFAULT = 40;

  function nextStep(steps, size, dir) {
    if (dir > 0) return steps.find(s => s > size) || steps[steps.length - 1];
    return [...steps].reverse().find(s => s < size) || steps[0];
  }

  /** 按一次「放大／縮小」後的字級。 */
  function stepFont(size, dir, simple) {
    const n = Math.round(Number(size)) || 16;
    if (simple) return nextStep(SIMPLE_STEPS, n, dir);
    if (dir > 0 ? n >= 32 : n > 32) return nextStep(BIG_STEPS, n, dir);
    return Math.max(FONT_MIN, n + (dir > 0 ? 1 : -1));
  }

  // ── 讀經清單 ──
  // 常讀的幾部排前面、用平常叫的名字；經文與位置取自聽經目錄（後台可改），其餘的收在「更多的經」。
  const FEATURED = [
    ['般若心經', /^(摩訶)?般若波羅蜜多?心經$|^(般若)?心經$/],
    ['阿彌陀經', /^(佛說)?阿彌陀經$/],
    ['金剛經', /^金剛(般若波羅蜜)?經$/],
    ['普門品', /普門品/],
    ['藥師經', /^藥師/],
    ['地藏經', /^地藏(菩薩本願|本願)?經$/],
  ];

  /** 聽經目錄的經 → { first, more }，每項 { label, path, line }。 */
  function featuredSutras(items) {
    const list = (Array.isArray(items) ? items : []).filter(i => i && i.path && i.name);
    const used = new Set();
    const pick = (i, label) => ({ label, path: i.path, line: i.line || null });
    const first = [];
    for (const [label, re] of FEATURED) {
      const hit = list.find(i => !used.has(i) && re.test(String(i.name).replace(/[《》\s]/g, '')));
      if (hit) { used.add(hit); first.push(pick(hit, label)); }
    }
    const more = list.filter(i => !used.has(i)).map(i => pick(i, i.name));
    // 目錄整個換過、一部常讀的都對不上時，直接列目錄
    return first.length ? { first, more } : { first: more, more: [] };
  }

  /** 按鈕上的經名：有書名號取裡面的，否則去掉開頭的經號。 */
  function shortTitle(name) {
    const t = String(name || '').replace(/(?:\.md|\.page\.html)$/i, '').trim();
    const m = t.match(/《([^》]+)》/);
    if (m) return m[1];
    const rest = t.replace(/^[A-Za-z]{0,3}\d+[a-z]?[\s_\-‧·.]*/, '');
    return /[\u3400-\u9fff]/.test(rest) ? rest : t;
  }

  const api = { stepFont, featuredSutras, shortTitle, STORAGE_KEY, FONTS_KEY, FONT_MIN, FONT_MAX, SIMPLE_STEPS };
  if (typeof document === 'undefined') {
    if (typeof module !== 'undefined' && module.exports) module.exports = api;
    return;
  }

  function create(host) {
    const { $, STORAGE_KEYS, a11yAnnounce, applyFontSize, closeMobileSidebars, copyShareText, escHtml, getFileFromURL, goHome,
      homeAllFiles, homeTitleMatches, isPane, isPhoneOrTablet, libraryTitleOf, listenLoad, offline, openFile, openListenView, pinHomeHits,
      restoreReadProgress, state, storage, toggleBookmark, ttsRt, ttsStop, ttsTogglePlay, userMenuAction } = host;
    const html = document.documentElement;
    const FIND_MAX = 8;
    const VIEWS = ['list', 'find', 'bookmarks', 'offline'];
    let view = 'home';

    const isOn = () => html.classList.contains('simple-mode');

    /** 字級放大／縮小一次；選單、快捷鍵、簡易模式的按鈕都走這裡。 */
    function stepFontSize(dir) {
      applyFontSize(stepFont(state.fontSize, dir, isOn()));
      if (isOn()) { a11yAnnounce(`字級 ${state.fontSize}`); syncFontButtons(); }
    }

    function syncFontButtons() {
      document.querySelectorAll('[data-simple-font]').forEach(b => {
        const dir = Number(b.dataset.simpleFont);
        b.disabled = stepFont(state.fontSize, dir, true) === state.fontSize;
      });
    }

    // ── 首頁的畫面：home、list（讀經）、find（找經）、bookmarks（書籤）、offline（離線朗讀） ──
    function setView(name, { push = false, focus = true } = {}) {
      view = VIEWS.includes(name) ? name : 'home';
      if (push) history.pushState({ simpleView: view }, '', location.pathname + location.search);
      document.querySelectorAll('#simpleHome [data-simple-view]').forEach(el => { el.hidden = el.dataset.simpleView !== view; });
      sync();
      const content = $('content');
      if (content) content.scrollTop = 0;
      if (view === 'list') renderList();
      if (view === 'bookmarks') renderBookmarks();
      if (view === 'offline') renderOffline();
      if (!focus) return;
      const target = view === 'find' ? $('simpleFindInput') : document.querySelector(`#simpleHome [data-simple-view="${view}"] h2, #simpleHome [data-simple-view="${view}"] button:not([hidden])`);
      if (target) target.focus({ preventScroll: true });
    }

    function lastRead() {
      return (state.recentFiles || []).find(r => r && r.filePath && !String(r.filePath).startsWith('dict:')) || null;
    }

    function renderResume() {
      const btn = $('simpleResume');
      if (!btn) return;
      const r = lastRead();
      btn.hidden = !r;
      if (r) $('simpleResumeName').textContent = shortTitle(String(r.filePath).split('/').pop());
    }

    function resume() {
      const r = lastRead();
      if (!r) return;
      const saved = storage.getJson(STORAGE_KEYS.LAST_READ_PROGRESS);
      if (saved && saved.filePath === r.filePath) restoreReadProgress(true, saved);
      else openFile(r.filePath, Number(r.line) || undefined);
    }

    const rowText = (title, sub) => (sub ? `<span>${escHtml(title)}<small>${escHtml(sub)}</small></span>` : escHtml(title));
    const sutraBtn = (s) => `<button type="button" class="simple-btn" data-simple-path="${escHtml(s.path)}" data-simple-line="${s.line || ''}">${rowText(s.label, s.sub)}</button>`;

    // ── 書籤 ──
    function renderBookmarks() {
      const box = $('simpleBookmarkList');
      const list = (state.bookmarks || []).filter(b => b && b.filePath);
      box.innerHTML = list.length
        ? list.map(b => sutraBtn({ path: b.filePath, line: b.line, label: shortTitle(libraryTitleOf(b)), sub: b.pct > 0 ? `讀到 ${Math.round(b.pct)}%` : '' })).join('')
        : '<p class="simple-note">還沒有書籤。讀經的時候按下面的「加書籤」，那部經就會出現在這裡。</p>';
    }

    // ── 離線朗讀：清單與動作都由 tts-player.js 提供，這裡只換成大按鈕 ──
    function renderOffline() {
      const box = $('simpleOfflineList');
      const { job, items } = offline().offlineSimpleList();
      const last = lastRead();
      let out = items.map(i => `<button type="button" class="simple-btn" data-offl="${i.act}" data-k="${escHtml(i.key || '')}" data-id="${escHtml(i.id || '')}"${i.busy ? ' disabled' : ''}>${rowText(shortTitle(i.title), i.sub)}</button>`).join('');
      if (!out && !job) out = '<p class="simple-note">這裡還沒有存好的經。先在有網路的地方存下來，之後沒有網路也能聽。</p>';
      if (job) {
        out += `<p class="simple-note">正在存「${escHtml(shortTitle(job.title))}」${job.total ? `：${job.done}／${job.total} 句` : '…'}</p>`
          + '<button type="button" class="simple-btn simple-more" data-offl="cancel-whole">先不要存</button>';
      } else if (last && offline().canSaveOffline(last.filePath)) {
        out += `<button type="button" class="simple-btn simple-more" data-offl="whole" data-path="${escHtml(last.filePath)}">${rowText('存下剛才讀的經', shortTitle(libraryTitleOf(last)))}</button>`;
      }
      if (box.innerHTML !== out) box.innerHTML = out;
    }

    /** 其他地方要開「書籤與歷程」抽屜時（例如下載提示的「查看」），改到這裡的大按鈕清單。 */
    function openView(tab) {
      goHome();
      setView(tab === 'offline' ? 'offline' : 'bookmarks', { push: true });
    }

    async function renderList() {
      const box = $('simpleList');
      if (!box || box.dataset.ready) return;
      box.innerHTML = '<p class="simple-note">載入中…</p>';
      const data = await listenLoad(false);
      const { first, more } = featuredSutras(data && data.items);
      if (!first.length) {
        box.innerHTML = '<p class="simple-note">經目暫時讀不到，請稍後再試，或用「找經」。</p>';
        return;
      }
      box.dataset.ready = '1';
      box.innerHTML = first.map(sutraBtn).join('')
        + (more.length ? `<button type="button" class="simple-btn simple-more" id="simpleMore">更多的經</button><div class="simple-rows" id="simpleMoreList" hidden>${more.map(sutraBtn).join('')}</div>` : '');
    }

    function renderFind() {
      const q = $('simpleFindInput').value.trim();
      const box = $('simpleFindResults');
      if (!q) { box.innerHTML = ''; return; }
      const files = homeAllFiles();
      const hits = pinHomeHits(homeTitleMatches(files, q, FIND_MAX), q, files, FIND_MAX);
      box.innerHTML = hits.length
        ? hits.map(f => sutraBtn({ path: f.path, label: shortTitle(f.name) })).join('')
        : `<p class="simple-note">${files.length ? '找不到這個經名，換幾個字試試。' : '經目還在載入，請稍等一下再試。'}</p>`;
    }

    // ── 底部的加書籤、念給我聽 ──
    function renderBar() {
      const mark = $('simpleMark');
      if (!mark) return;
      const on = (state.bookmarks || []).some(b => b.filePath === state.currentFile);
      mark.setAttribute('aria-pressed', on ? 'true' : 'false');
      $('simpleMarkText').textContent = on ? '已加書籤' : '加書籤';
    }

    /** 依現在的畫面決定要不要「回首頁」與底部按鈕（類別加在 body，樣式在 style.css）。 */
    function sync() {
      if (!isOn()) { document.body.classList.remove('simple-away', 'simple-doc', 'simple-bar-on'); return; }
      const welcome = $('welcomeScreen');
      const onHome = !!welcome && welcome.style.display !== 'none';
      document.body.classList.toggle('simple-away', !onHome || view !== 'home');
      document.body.classList.toggle('simple-doc', !!state.currentFile && !onHome);
      document.body.classList.toggle('simple-bar-on', !!state.currentFile && !onHome && !ttsRt.active); // 朗讀中換成 #ttsBar
      renderResume();
      renderBar();
      syncFontButtons();
    }

    function home() {
      if (ttsRt.active) ttsStop();
      goHome();
      setView('home');
    }

    /** 簡易首頁的網址：網址列一直是這個，直接複製也能分享。 */
    const homeUrl = () => location.pathname + SHARE_QUERY;

    /** 記住開關、換成簡易模式的字級；從選單或分享網址進來都走這裡。 */
    function turnOn() {
      const fonts = storage.getJson(FONTS_KEY) || {};
      fonts.full = state.fontSize;
      storage.setJson(FONTS_KEY, fonts);
      storage.set(STORAGE_KEY, '1');
      html.classList.add('simple-mode');
      applyFontSize(fonts.simple || Math.max(SIMPLE_DEFAULT, state.fontSize));
    }

    function enter() {
      closeMobileSidebars();
      document.body.classList.remove('focus-mode');
      turnOn();
      home();
    }

    /** 分享簡易模式：手機開系統分享選單，電腦複製網址。 */
    function share() {
      const url = location.origin + homeUrl();
      const copy = () => copyShareText(url, '已複製網址，可以貼給親友');
      if (isPhoneOrTablet() && navigator.share) {
        navigator.share({ title: `${state.siteName}（大字簡易版）`, url }).catch(err => { if (!err || err.name !== 'AbortError') copy(); });
      } else copy();
    }

    function leave() {
      const fonts = storage.getJson(FONTS_KEY) || {};
      fonts.simple = state.fontSize;
      storage.setJson(FONTS_KEY, fonts);
      storage.remove(STORAGE_KEY);
      html.classList.remove('simple-mode');
      if (fonts.full) applyFontSize(fonts.full);
      setView('home', { focus: false });
      history.replaceState(null, '', location.pathname); // 拿掉 ?simple=1，重新整理才不會又進來
      goHome(false);
      const menu = $('userMenuBtn');
      if (menu) menu.focus({ preventScroll: true });
    }

    function setupSimpleMode() {
      if (isPane()) { html.classList.remove('simple-mode'); return; } // 對讀的內嵌頁不套用
      if (isOn() && storage.get(STORAGE_KEY) !== '1') turnOn(); // 從分享網址第一次進來
      if (isOn() && !location.search && !location.hash) history.replaceState(history.state, '', homeUrl());
      const entry = $('simpleModeBtn');
      if (entry) entry.addEventListener('click', userMenuAction(enter));
      const box = $('simpleHome');
      if (!box) return;
      $('simpleResume').addEventListener('click', resume);
      $('simpleRead').addEventListener('click', () => setView('list', { push: true }));
      $('simpleListen').addEventListener('click', () => openListenView());
      $('simpleFind').addEventListener('click', () => setView('find', { push: true }));
      $('simpleBookmarks').addEventListener('click', () => setView('bookmarks', { push: true }));
      $('simpleOffline').addEventListener('click', () => setView('offline', { push: true }));
      $('simpleOfflineList').addEventListener('click', (e) => offline().onOfflinePaneClick(e));
      $('simpleLeave').addEventListener('click', leave);
      $('simpleShare').addEventListener('click', share);
      $('simpleHomeBtn').addEventListener('click', home);
      $('simpleFindInput').addEventListener('input', renderFind);
      $('simpleFindForm').addEventListener('submit', (e) => { e.preventDefault(); renderFind(); $('simpleFindInput').blur(); });
      box.addEventListener('click', (e) => {
        const b = e.target.closest('[data-simple-path]');
        if (b) { openFile(b.dataset.simplePath, Number(b.dataset.simpleLine) || undefined); return; }
        if (e.target.closest('#simpleMore')) {
          $('simpleMoreList').hidden = false;
          const next = $('simpleMoreList').querySelector('button');
          $('simpleMore').remove();
          if (next) next.focus({ preventScroll: true });
        }
      });
      document.querySelectorAll('[data-simple-font]').forEach(b => b.addEventListener('click', () => stepFontSize(Number(b.dataset.simpleFont))));
      $('simplePlay').addEventListener('click', ttsTogglePlay);
      $('simpleMark').addEventListener('click', () => {
        const t = document.querySelector('#contentHeader .file-title, .content-header .file-title');
        toggleBookmark(state.currentFile, t && (t.dataset.bmTitle ?? t.textContent).trim());
      });

      // 換畫面（goHome、openFile、聽經目錄）時 #welcomeScreen 的 display 會變；朗讀狀態看播放列
      const mo = new MutationObserver(sync);
      mo.observe($('welcomeScreen'), { attributes: true, attributeFilter: ['style'] });
      mo.observe($('contentWrapper'), { attributes: true, attributeFilter: ['style'] });
      if ($('ttsBar')) mo.observe($('ttsBar'), { attributes: true, attributeFilter: ['class', 'hidden'] });
      document.addEventListener('mdw:tts-state', sync);
      document.addEventListener('mdw:bookmarks', renderBar);
      document.addEventListener('mdw:offline-changed', () => { if (isOn() && view === 'offline') renderOffline(); });

      window.addEventListener('popstate', (e) => {
        if (!isOn()) return;
        const info = getFileFromURL();
        if (info && !info.isHome) return;
        if (!info && (state.currentFile || document.body.classList.contains('listen-open'))) goHome(false);
        setView((e.state && e.state.simpleView) || 'home', { focus: false });
      });
      // 別的分頁開關了簡易模式：這個分頁跟著換，不必重新整理
      window.addEventListener('storage', (e) => {
        if (e.key !== STORAGE_KEY) return;
        html.classList.toggle('simple-mode', e.newValue === '1');
        sync();
      });
      sync();
    }

    return { enter, homeUrl, isOn, openView, setupSimpleMode, stepFontSize };
  }

  root.MdwSimpleMode = Object.assign({ create }, api);
})(typeof window !== 'undefined' ? window : globalThis);
