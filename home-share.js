/* ================================================================
   mdWebview — 每日經句分享與早安圖（home-share.js）

   原 app.js §4 後半：每日經句換一句、分享卡（早安圖）的版型／底色／問候語選擇、
   存圖、複製、傳到 LINE，以及選字製作早安圖（登入的讀者）。畫圖本身在 share-card.js。
   拆檔規則見 ARCHITECTURE.md §0.1.1。需要的 app.js 工具由 app.js 第一次用到時
   以 create(host) 傳進來（host 列在下方 const {...} = host）。
   ================================================================ */
(function (root) {
  'use strict';

  function create(host) {
    const { $, accountApi, downloadBlob, fallbackCopy, openAccountAuth, renderHomeVerse, showToast, state, storage } = host;

  // ── 每日經句：換一句、分享早安圖 ──────────────────────────────────
  // 卡片由伺服器畫（/api/share-card.jpg，og:image 也用同一支）；伺服器沒有畫圖引擎時
  // 回 503，這裡改用 share-card.js 在瀏覽器畫。卡片永遠是畫面上正在顯示的那一句。
  // 面板裡 8 個版型只載小預覽（size=preview，幾十 KB 一張），選中的那張先載；
  // 全尺寸（size=portrait）只預先準備「選中的那一張」，傳到 LINE／存圖片／複製圖片都用全尺寸。

  const SHARE_LAYOUT_KEY = 'mdWebview-share-card-layout';
  const SHARE_QR_KEY = 'mdWebview-share-card-qr';   // '1' = 卡片附 QR 碼（預設不附）
  const SHARE_BASE_KEY = 'mdWebview-share-card-base';   // 底色（ShareCard.BASE_IDS，預設 cream）
  const shareRt = {
    open: false, layout: 'A', base: 'cream', mode: 'image', verse: null, date: '', greeting: '早安', greetingMode: 'time', qr: false,
    blobs: new Map(),      // `${layout}|${size}` → Promise<Blob>
    urls: [],              // 要回收的 blob: 網址
    meta: null, serverOk: true
  };

  /**
   * 早安圖動作回報（後台「流量統計」的早安圖區塊與報表信用）。不等回應、失敗不提示。
   * 只送事件種類、經句代號、版型與日期；背景圖由伺服器自己算。事件定義見 lib/share-stats.js。
   */
  function sendShareEvent(ev, extra = {}) {
    const v = extra.verse || shareRt.verse;
    const isQuote = !!(v && v.kind === 'quote');
    const body = {
      ev,
      verse: (!isQuote && v && v.id) || '',
      ...(isQuote ? { quote: v.id } : {}),
      layout: extra.layout || shareRt.layout || '',
      d: shareRt.date || localYmd(),
      ...(extra.stage ? { stage: extra.stage } : {})
    };
    try {
      fetch('/api/share-card/event', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(body),
        keepalive: true
      }).catch(() => {});
    } catch (_) {}
  }

  function localYmd(d = new Date()) {
    return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
  }

  async function shuffleHomeVerse() {
    const btn = $('homeVerseShuffle');
    const cur = state._homeVerseCurrent;
    if (btn) btn.disabled = true;
    try {
      const r = await fetch(`/api/daily-verse/random?not=${encodeURIComponent((cur && cur.id) || '')}`, { cache: 'no-store' });
      const data = r.ok ? await r.json() : null;
      if (!data || !data.verse) { showToast('目前沒有其他經句可以換', 'info'); return; }
      if (data.total <= 1) showToast('經句清單只有這一句', 'info');
      state._homeVerseOverride = data.verse;
      sendShareEvent('shuffle', { verse: data.verse });
      const box = $('homeVerseText');
      if (box) { box.classList.remove('home-verse-swap'); void box.offsetWidth; box.classList.add('home-verse-swap'); }
      renderHomeVerse();
      syncHomeVerseUrl();
    } catch (_) {
      sendShareEvent('error', { verse: cur, stage: 'shuffle' });
      showToast('換一句失敗，請稍後再試', 'error');
    } finally {
      if (btn) btn.disabled = false;
    }
  }

  /**
   * 首頁網址：換過一句（或從分享連結進來）就是 /?verse=<代號>，否則就是 /。
   * 網址列永遠對應畫面上那一句：重新整理不會跳回別句，直接複製網址列分享也是這一句。
   */
  function homeVerseUrl() {
    const v = state._homeVerseOverride;
    return window.location.pathname + (v && v.id ? `?verse=${encodeURIComponent(v.id)}` : '');
  }

  /** 在首頁時把網址列換成 homeVerseUrl()（不新增上一頁紀錄）。 */
  function syncHomeVerseUrl() {
    if (state.currentFile) return;
    const params = new URLSearchParams(window.location.search);
    if (params.get('file') || params.get('search')) return;
    const want = homeVerseUrl();
    if (window.location.pathname + window.location.search !== want) {
      history.replaceState(history.state, '', want + window.location.hash);
    }
  }

  /** 分享連結 /?verse=<id>&l=A：首頁顯示那一句，分享面板預設那個版型；d/g/l 讀完清掉，verse 留著。 */
  async function applyVerseLinkFromUrl() {
    const params = new URLSearchParams(window.location.search);
    const id = params.get('verse');
    if (!id) return;
    const l = params.get('l');
    if ((l || params.get('b')) && !window.ShareCard && window.MdwLazy) await window.MdwLazy.ensure('share-card.js').catch(() => {});
    if (l && window.ShareCard) storage.set(SHARE_LAYOUT_KEY, window.ShareCard.normalizeLayout(l));
    const b = params.get('b');
    if (b && window.ShareCard && window.ShareCard.normalizeBase) storage.set(SHARE_BASE_KEY, window.ShareCard.normalizeBase(b));
    for (const k of ['d', 'g', 'l', 'b']) params.delete(k);
    const qs = params.toString();
    history.replaceState(history.state, '', window.location.pathname + (qs ? `?${qs}` : '') + window.location.hash);
    try {
      const r = await fetch(`/api/daily-verse?id=${encodeURIComponent(id)}`);
      if (!r.ok && r.status !== 404) throw new Error(`HTTP ${r.status}`);
      const data = r.ok ? await r.json() : null;
      if (data && data.verse) { state._homeVerseOverride = data.verse; renderHomeVerse(); }
      else showToast('找不到這個連結分享的經句，改顯示今天的經句', 'info', 4000);
    } catch (_) { showToast('分享的經句讀取失敗，改顯示今天的經句', 'warning', 4000); }
    // 找不到那一句（後台刪了）就把 ?verse= 拿掉，免得網址列和畫面不一致
    syncHomeVerseUrl();
  }

  function shareCardQuery(layout, size) {
    const v = shareRt.verse;
    const key = v.kind === 'quote' ? 'q' : 'id';
    const qr = shareRt.qr && size !== 'og' ? '&qr=1' : '';
    return `${key}=${encodeURIComponent(v.id)}&layout=${layout}${shareBaseParam('base')}&size=${size}&d=${shareRt.date}&g=${encodeURIComponent(shareRt.greeting)}${qr}`;
  }

  /** 網址上的底色：奶油（預設）不帶，和以前的網址一樣。 */
  function shareBaseParam(key) {
    return shareRt.base && shareRt.base !== 'cream' ? `&${key}=${shareRt.base}` : '';
  }

  /** 連結帶的問候：只有不分時間的（法安／自在／吉祥）才帶；「時間問候」不帶，預覽圖用「吉祥」，
   *  因為收件人可能在別的時區（傳的人是早上，收的人可能是晚上）。 */
  function shareLinkGreeting() {
    return shareRt.greetingMode && shareRt.greetingMode !== 'time' ? `&g=${encodeURIComponent(shareRt.greeting)}` : '';
  }

  function shareLinkUrl() {
    const v = shareRt.verse;
    if (v.kind === 'quote') {
      // 選句：朋友點開直接到那一篇的那一行；quote= 讓預覽圖換成這張早安圖
      return `${window.location.origin}/?file=${encodeURIComponent(v.path)}${v.line ? `&line=${v.line}` : ''}` +
        `&quote=${encodeURIComponent(v.id)}&d=${shareRt.date}${shareLinkGreeting()}&l=${shareRt.layout}${shareBaseParam('b')}`;
    }
    return `${window.location.origin}/?verse=${encodeURIComponent(v.id)}&d=${shareRt.date}${shareLinkGreeting()}&l=${shareRt.layout}${shareBaseParam('b')}`;
  }

  /** QR 產生器（vendor/qrcode，MIT）只有瀏覽器自己畫、又要附 QR 時才載入。 */
  let qrLibLoading = null;
  function loadQrLib() {
    if (window.qrcode) return Promise.resolve(true);
    if (!qrLibLoading) {
      qrLibLoading = new Promise(resolve => {
        const s = document.createElement('script');
        s.src = '/vendor/qrcode/qrcode.js?v=' + encodeURIComponent((window.__APP_CONFIG__ && window.__APP_CONFIG__.appVersion) || 'x');
        s.onload = () => resolve(!!window.qrcode);
        s.onerror = () => { qrLibLoading = null; resolve(false); };
        document.head.appendChild(s);
      });
    }
    return qrLibLoading;
  }

  /** 瀏覽器自己畫（伺服器沒有畫圖引擎時）。 */
  async function renderShareCardLocally(layout, size) {
    const SC = window.ShareCard;
    if (!SC) throw new Error('share-card.js not loaded');
    if (!shareRt.meta) {
      const r = await fetch(`/api/share-card/meta?${shareCardQuery(layout, size)}`);
      if (!r.ok) throw new Error('meta failed');
      shareRt.meta = await r.json();
    }
    const meta = shareRt.meta;
    let img = null;
    if (meta.pic) {
      img = await new Promise(resolve => {
        const im = new Image();
        im.onload = () => resolve(im);
        im.onerror = () => resolve(null);
        im.src = meta.pic;
      });
    }
    if (document.fonts && document.fonts.load) {
      const sample = `${shareRt.greeting}${meta.verse.text}${meta.verse.source || ''}${meta.siteName}星期一二三四五六日〇十月年`;
      await Promise.all([500, 700].map(w => document.fonts.load(`${w} 40px "Noto Serif TC"`, sample).catch(() => {})));
      // 罕見字（例如 𤦲）在 mdRare 的哪一塊，要先載好，canvas 才畫得出來
      await document.fonts.load('40px "mdRare"', sample).catch(() => {});
    }
    const preview = size === 'preview';
    const drawSize = preview ? 'portrait' : size;
    const withQr = shareRt.qr && drawSize === 'portrait' && meta.qrUrl && await loadQrLib();
    const [w, h] = preview && SC.PREVIEW_PIXELS ? SC.PREVIEW_PIXELS : (SC.PIXEL_SIZES || SC.SIZES)[drawSize];
    const canvas = document.createElement('canvas');
    canvas.width = w;
    canvas.height = h;
    SC.draw(canvas.getContext('2d'), {
      layout, base: shareRt.base, size: drawSize, image: img, verse: meta.verse, greeting: shareRt.greeting,
      date: shareRt.date, siteName: meta.siteName || state.siteName, host: meta.host || window.location.host,
      label: meta.label, qr: withQr ? meta.qrUrl : ''
    });
    return new Promise((resolve, reject) => canvas.toBlob(b => (b ? resolve(b) : reject(new Error('toBlob failed'))), 'image/jpeg', preview ? 0.8 : 0.92));
  }

  /** 取得某版型、某尺寸（preview｜portrait｜og）的卡片（Blob），同一次開面板內快取。 */
  function getShareCardBlob(layout, size) {
    const key = `${layout}|${shareRt.base}|${size}|${shareRt.greeting}|${shareRt.qr && size !== 'og' ? 'qr' : ''}`;
    if (shareRt.blobs.has(key)) return shareRt.blobs.get(key);
    const job = (async () => {
      if (shareRt.serverOk) {
        const src = `/api/share-card.jpg?${shareCardQuery(layout, size)}`;
        const r = await fetch(src);
        if (r.ok) {
          const b = await r.blob();
          // 記下這張圖的一般網址：手機「存圖片」大圖用它，不用 blob:（華為瀏覽器、微信等長按存不了 blob:）
          try { b.srcUrl = new URL(src, window.location.href).href; } catch (_) {}
          return b;
        }
        if (r.status !== 503) throw new Error(`HTTP ${r.status}`);
        shareRt.serverOk = false;
      }
      return renderShareCardLocally(layout, size);
    })();
    job.catch(() => shareRt.blobs.delete(key));
    shareRt.blobs.set(key, job);
    return job;
  }

  function shareCardFileName() {
    const site = String(state.siteName || 'mdWebview').replace(/[\\/:*?"<>|\s]+/g, '');
    return `${site}-${shareRt.greeting}圖-${shareRt.date}-${shareRt.layout}${shareRt.base !== 'cream' ? `-${shareRt.base}` : ''}.jpg`;
  }

  // 問候語開關：時間問候（依傳送者本機時間，預設）／法安／自在／吉祥（後三者不分時間，適合跨時區）
  const SHARE_GREETING_KEY = 'mdWebview-share-card-greeting';
  const SHARE_GREETING_MODES = ['time', '法安', '自在', '吉祥'];

  function shareGreetingFor(mode, now = new Date()) {
    return mode === 'time' ? window.ShareCard.greetingForHour(now.getHours()) : mode;
  }

  /** 問候語：一個下拉（時間問候／法安／自在／吉祥），和「附 QR 碼」同一排。 */
  function renderShareGreetings() {
    const wrap = $('shareCardGreetings');
    if (!wrap || !window.ShareCard) return;
    let sel = $('shareCardGreetingSel');
    if (!sel) {
      wrap.textContent = '';
      sel = document.createElement('select');
      sel.id = 'shareCardGreetingSel';
      sel.setAttribute('aria-label', '問候語');
      sel.className = 'share-card-select';
      sel.title = '時間問候：依你現在的時間（早安／午安／晚安）；法安、自在、吉祥不分時間，適合跨時區';
      for (const mode of SHARE_GREETING_MODES) {
        const o = document.createElement('option');
        o.value = mode;
        o.textContent = mode === 'time' ? '時間問候' : mode;
        sel.appendChild(o);
      }
      sel.addEventListener('change', () => selectShareGreeting(sel.value));
      wrap.appendChild(sel);
    }
    sel.value = shareRt.greetingMode;
  }

  function selectShareGreeting(mode) {
    if (!shareRt.open || mode === shareRt.greetingMode) return;
    shareRt.greetingMode = mode;
    storage.set(SHARE_GREETING_KEY, mode);
    shareRt.greeting = shareGreetingFor(mode);
    shareRt.blobs = new Map();
    for (const u of shareRt.urls) URL.revokeObjectURL(u);
    shareRt.urls = [];
    const verse = shareRt.verse;
    $('shareCardTitle').textContent = verse && verse.kind === 'quote' ? `用這段經文做${shareRt.greeting}圖` : `分享${shareRt.greeting}圖`;
    renderShareGreetings();
    renderShareSlides();   // 選中那張的預覽出來後會自己預取全尺寸
  }

  // 底色選擇：一排色票（只影響紙底版型；B/C 滿版圖不變）。記在本機，和版型一樣。
  function renderShareBases() {
    const wrap = $('shareCardBases');
    const SC = window.ShareCard;
    if (!wrap || !SC || !SC.BASE_IDS) return;
    wrap.textContent = '';
    for (const id of SC.BASE_IDS) {
      const t = SC.BASES[id];
      const b = document.createElement('button');
      b.type = 'button';
      const on = id === shareRt.base;
      b.className = 'share-card-base' + (on ? ' is-selected' : '');
      b.dataset.base = id;
      b.setAttribute('role', 'radio');
      b.setAttribute('aria-checked', on ? 'true' : 'false');
      const own = SC.layoutsFor(id).filter(l => !['A', 'B', 'C', 'I', 'J', 'N', 'P', 'Q'].includes(l));
      b.title = `${t.name}底${own.length ? `（專屬版型：${own.map(l => SC.LAYOUT_NAMES[l]).join('、')}）` : id === 'cream' ? '（可用全部版型）' : '（共用版型）'}`;
      b.setAttribute('aria-label', b.title);
      const sw = document.createElement('span');
      sw.className = 'share-card-base-swatch';
      sw.style.background = `linear-gradient(${t.top}, ${t.bottom})`;
      sw.style.color = t.ink;
      sw.textContent = '字';
      sw.setAttribute('aria-hidden', 'true');
      b.append(sw);
      b.addEventListener('click', () => selectShareBase(id));
      wrap.appendChild(b);
    }
  }

  /** 目前底色可用的版型（B 只有奶油；月白／竹青／素紙各多一個專屬版型）。 */
  function shareLayouts() {
    const SC = window.ShareCard;
    return SC.layoutsFor ? SC.layoutsFor(shareRt.base) : SC.LAYOUTS;
  }

  function selectShareBase(id) {
    const base = window.ShareCard.normalizeBase(id);
    storage.set(SHARE_BASE_KEY, base);
    if (!shareRt.open || base === shareRt.base) return;
    shareRt.base = base;
    const before = shareRt.layout;
    let notice = '';
    if (!shareLayouts().includes(shareRt.layout)) {   // 這個底色沒有原本的版型
      shareRt.layout = 'A';
      const SCx = window.ShareCard;
      const owner = SCx.BASE_IDS.find(b => SCx.layoutsFor(b).includes(before));
      notice = `「${SCx.LAYOUT_NAMES[before]}」只有${owner ? SCx.BASE_NAMES[owner] : '別的'}底，已換成「${SCx.LAYOUT_NAMES.A}」`;
    }
    for (const u of shareRt.urls) URL.revokeObjectURL(u);
    shareRt.urls = [];
    renderShareBases();
    if (notice) showToast(notice, 'info', 3200);
    renderShareSlides();   // 選中那張的預覽出來後會自己預取全尺寸
  }

  function renderShareSlides() {
    const SC = window.ShareCard;
    const wrap = $('shareCardSlides');
    if (!wrap || !SC) return;
    const size = 'preview';
    const slideImgs = new Map();
    wrap.textContent = '';
    const layouts = shareLayouts();
    for (const layout of layouts) {
      const fig = document.createElement('button');
      fig.type = 'button';
      fig.className = 'share-card-slide';
      fig.dataset.layout = layout;
      fig.setAttribute('role', 'radio');
      fig.setAttribute('aria-label', `${layout} ${SC.LAYOUT_NAMES[layout]}`);
      const frame = document.createElement('span');
      frame.className = 'share-card-frame is-loading';
      const img = document.createElement('img');
      img.alt = `${SC.LAYOUT_NAMES[layout]}版型預覽`;
      img.decoding = 'async';
      frame.appendChild(img);
      const cap = document.createElement('span');
      cap.className = 'share-card-slide-name';
      cap.textContent = SC.LAYOUT_NAMES[layout];
      fig.append(frame, cap);
      wrap.appendChild(fig);
      slideImgs.set(layout, { img, frame });
    }
    selectShareLayout(shareRt.layout, true);
    // 載入順序：選中的那張 → 它的左右鄰居 → 再外面；同時最多 SHARE_PREVIEW_PARALLEL 張，
    // 免得選中的那張排在瀏覽器的連線佇列後面
    const sel = layouts.indexOf(shareRt.layout);
    const order = layouts.slice().sort((a, b) => Math.abs(layouts.indexOf(a) - sel) - Math.abs(layouts.indexOf(b) - sel));
    const gen = ++sharePreviewGen;
    const loadOne = layout => {
      const { img, frame } = slideImgs.get(layout);
      return getShareCardBlob(layout, size).then(blob => {
        if (!shareRt.open || gen !== sharePreviewGen) return;
        const url = URL.createObjectURL(blob);
        shareRt.urls.push(url);
        img.src = url;
        frame.classList.remove('is-loading');
      }).catch(() => {
        if (gen !== sharePreviewGen) return;
        frame.classList.remove('is-loading');
        frame.classList.add('is-error');
        frame.title = '這張圖畫不出來';
        if (shareRt.open) sendShareEvent('error', { layout, stage: 'preview' });
      });
    };
    sharePreviewQueue = order;
    const worker = async () => {
      while (shareRt.open && gen === sharePreviewGen && sharePreviewQueue.length) {
        await loadOne(sharePreviewQueue.shift());
      }
    };
    // 先等選中那張出來，再開其餘的（和選中那張的全尺寸預取）並行
    const first = sharePreviewQueue.shift();
    loadOne(first).then(() => {
      if (gen !== sharePreviewGen) return;
      prefetchShareBlob();
      for (let i = 0; i < SHARE_PREVIEW_PARALLEL; i++) worker();
    });
  }

  const SHARE_PREVIEW_PARALLEL = 3;
  let sharePreviewGen = 0;
  let sharePreviewQueue = [];

  /** 使用者換到還沒載好的版型：把它的預覽排到佇列最前面。 */
  function bumpSharePreview(layout) {
    const i = sharePreviewQueue.indexOf(layout);
    if (i > 0) { sharePreviewQueue.splice(i, 1); sharePreviewQueue.unshift(layout); }
  }

  function selectShareLayout(layout, scroll) {
    shareRt.layout = layout;
    bumpSharePreview(layout);
    storage.set(SHARE_LAYOUT_KEY, layout);
    const wrap = $('shareCardSlides');
    if (!wrap) return;
    for (const el of wrap.querySelectorAll('.share-card-slide')) {
      const on = el.dataset.layout === layout;
      el.classList.toggle('is-selected', on);
      el.setAttribute('aria-checked', on ? 'true' : 'false');
      if (on && scroll) {
        const left = el.offsetLeft - (wrap.clientWidth - el.offsetWidth) / 2;
        wrap.scrollTo({ left, behavior: 'auto' });
      }
    }
    const L = window.ShareCard ? shareLayouts() : [];
    const i = L.indexOf(layout);
    const prev = $('shareCardPrev'), next = $('shareCardNext');
    if (prev) prev.disabled = i <= 0;
    if (next) next.disabled = i < 0 || i >= L.length - 1;
  }

  /** 選上一個／下一個版型（鍵盤左右鍵、桌機兩側箭頭）。 */
  function stepShareLayout(delta) {
    const L = shareLayouts();
    const i = L.indexOf(shareRt.layout) + delta;
    if (i >= 0 && i < L.length) { selectShareLayout(L[i], true); prefetchShareBlob(); }
  }

  /** 先把要傳的那張準備好：手機分享要在按下的當下就有檔案。 */
  function prefetchShareBlob() {
    getShareCardBlob(shareRt.layout, 'portrait').catch(() => {});
  }

  // ── 選字製作早安圖（登入的讀者；伺服器核對原文後給選句代號） ──────────
  let pendingQuoteCard = null;   // 未登入時先記住選取，登入後接著做

  /** 卡片字數（不含空白），與伺服器 lib/share-quotes.js cardLength 相同算法。 */
  function quoteCardLength(text) {
    return Array.from(String(text || '').replace(/\s+/g, '')).length;
  }

  /** sel = { path, line, text }：向伺服器建立選句，成功就打開早安圖面板。 */
  async function makeQuoteCard(sel) {
    if (!sel || !sel.path || !sel.text) return;
    if (!state.account.user) {
      pendingQuoteCard = sel;
      showToast('登入後就能用選取的經文製作早安圖', 'info', 3000);
      openAccountAuth('login', { afterLogin: 'quoteCard' });
      return;
    }
    let r;
    try {
      r = await accountApi('/api/share-card/quote', { method: 'POST', body: sel });
    } catch (_) {
      r = { ok: false, data: {} };
    }
    if (r.ok && r.data && r.data.quote) {
      openShareCard(r.data.quote);
      return;
    }
    const data = (r && r.data) || {};
    if (data.code === 'LOGIN_REQUIRED') {
      pendingQuoteCard = sel;
      openAccountAuth('login', { afterLogin: 'quoteCard' });
      return;
    }
    if (data.code !== 'TOO_LONG' && data.code !== 'NOT_IN_SOURCE' && data.code !== 'TOO_SHORT') {
      sendShareEvent('error', { verse: { id: '' }, stage: 'quote' });
    }
    showToast(data.error || '製作失敗，請稍後再試', 'error', 3500);
  }

  /**
   * 打開早安圖面板。subject 省略 = 首頁正在顯示的每日經句；
   * 選字製作時傳入選句 { kind: 'quote', id, text, source, path, line }。
   */
  async function openShareCard(subject) {
    if (!window.ShareCard) { try { await window.MdwLazy.ensure('share-card.js'); } catch (_) { /* 下面會提示 */ } }
    const verse = subject && subject.kind === 'quote' ? subject : state._homeVerseCurrent;
    if (!verse || !verse.id || !window.ShareCard) { showToast('這一句還不能分享，請重新整理後再試', 'error'); return; }
    const now = new Date();
    shareRt.open = true;
    shareRt.verse = verse;
    { const lb = $('shareCardLineLabel'); if (lb) lb.textContent = isPhoneOrTablet() && !canShareFiles() ? '傳到 LINE（兩步）' : '傳到 LINE'; }
    shareRt.date = localYmd(now);
    {
      const saved = storage.get(SHARE_GREETING_KEY, 'time');
      shareRt.greetingMode = SHARE_GREETING_MODES.includes(saved) ? saved : 'time';
      shareRt.greeting = shareGreetingFor(shareRt.greetingMode, now);
    }
    shareRt.layout = window.ShareCard.normalizeLayout(storage.get(SHARE_LAYOUT_KEY, 'A'));
    shareRt.base = window.ShareCard.normalizeBase ? window.ShareCard.normalizeBase(storage.get(SHARE_BASE_KEY, 'cream')) : 'cream';
    if (window.ShareCard.layoutFor) shareRt.layout = window.ShareCard.layoutFor(shareRt.layout, shareRt.base);
    shareRt.qr = storage.get(SHARE_QR_KEY, '1') === '1';   // 預設附 QR 碼
    syncShareQrPill();
    shareRt.blobs = new Map();
    shareRt.meta = null;
    shareRt.serverOk = true;
    $('shareCardTitle').textContent = verse.kind === 'quote' ? `用這段經文做${shareRt.greeting}圖` : `分享${shareRt.greeting}圖`;
    const ov = $('shareCardOverlay');
    ov.style.display = 'flex';
    document.body.classList.add('modal-open');
    $('shareCardCopyImg').hidden = !(window.ClipboardItem && navigator.clipboard && navigator.clipboard.write);
    renderShareGreetings();
    renderShareBases();
    renderShareSlides();   // 選中那張的預覽出來後會自己預取全尺寸
    sendShareEvent('open');
    const card = ov.querySelector('.share-card-card');
    if (card) { card.tabIndex = -1; card.focus({ preventScroll: true }); }
  }

  /** QR 膠囊：亮 = 附 QR 碼、暗 = 不附。 */
  function syncShareQrPill() {
    const pill = $('shareCardQr');
    if (!pill) return;
    pill.classList.toggle('is-on', shareRt.qr);
    pill.setAttribute('aria-checked', shareRt.qr ? 'true' : 'false');
  }

  /** 「附 QR 碼」開關：記在本機，換了就重畫面板上的預覽。 */
  function setShareQr(on) {
    shareRt.qr = !!on;
    syncShareQrPill();
    storage.set(SHARE_QR_KEY, shareRt.qr ? '1' : '0');
    if (!shareRt.open) return;
    for (const u of shareRt.urls) URL.revokeObjectURL(u);
    shareRt.urls = [];
    renderShareSlides();   // 選中那張的預覽出來後會自己預取全尺寸
  }

  function closeShareCard() {
    if (!shareRt.open) return;
    shareRt.open = false;
    $('shareCardOverlay').style.display = 'none';
    document.body.classList.remove('modal-open');
    for (const u of shareRt.urls) URL.revokeObjectURL(u);
    shareRt.urls = [];
    const btn = $('homeVerseShare');
    if (btn) btn.focus({ preventScroll: true });
  }

  function copyShareText(text, okMsg) {
    const ok = () => showToast(okMsg, 'success');
    if (navigator.clipboard && navigator.clipboard.writeText) {
      navigator.clipboard.writeText(text).then(ok).catch(() => { if (fallbackCopy(text)) ok(); else showToast('❌ 複製失敗', 'error'); });
    } else if (fallbackCopy(text)) ok();
    else showToast('❌ 複製失敗', 'error');
  }

  function shareLineText() {
    const SC = window.ShareCard;
    const first = SC.packLines(shareRt.verse.text, 99)[0] || shareRt.verse.text;
    return `${shareRt.greeting}！${first}`;
  }

  /**
   * 這個瀏覽器能不能用系統分享選單「傳檔案」？
   * Firefox Android 有 navigator.share 但不收檔案（canShare({files}) 為 false），
   * 以前就掉到「存檔」那條路，變成下載。用一個小的假檔案先問，不必先畫圖。
   */
  function canShareFiles() {
    try {
      if (!navigator.canShare || typeof File !== 'function') return false;
      return !!navigator.canShare({ files: [new File([new Uint8Array(1)], 'x.jpg', { type: 'image/jpeg' })] });
    } catch (_) { return false; }
  }

  /** LINE 官方的「傳文字」網址：手機上會打開 LINE App 選聊天室；連結的預覽圖就是這張早安圖（og:image）。 */
  function lineMsgUrl(text) {
    return `https://line.me/R/msg/text/?${encodeURIComponent(text)}`;
  }

  /**
   * 手機不能分享檔案（Firefox Android 等）：改傳「問候＋分享連結」。
   * 有 navigator.share 就叫系統分享選單（使用者選 LINE）；沒有就直接開 LINE 的傳訊網址。
   * 不先 await 任何東西，免得 Firefox 認為已經不是使用者點的（失去 user activation）。
   */
  function shareLinkToLine() {
    const url = shareLinkUrl();
    const text = shareLineText();
    if (navigator.share) {
      navigator.share({ text, url }).then(() => sendShareEvent('lineLink')).catch(err => {
        if (err && err.name === 'AbortError') return; // 使用者自己關掉
        window.location.href = lineMsgUrl(`${text}\n${url}`);
        sendShareEvent('lineLink');
      });
      return;
    }
    window.location.href = lineMsgUrl(`${text}\n${url}`);
    sendShareEvent('lineLink');
  }

  /**
   * 手機瀏覽器不能把圖片檔交給 LINE（Firefox Android 的 Web Share 只收文字／連結，canShare({files}) 為 false，
   * 網頁也沒有任何辦法直接推圖片進 LINE）。最好的做法：顯示大圖，教兩步——
   * ① 長按圖片「複製／下載」 ② 按「開啟 LINE」貼上或選取圖片；另附「改傳連結」。
   */
  async function lineManualImage() {
    let blob;
    try { blob = await getShareCardBlob(shareRt.layout, 'portrait'); } catch (_) {
      sendShareEvent('error', { stage: 'line' });
      showToast('圖片畫不出來，請稍後再試', 'error');
      return;
    }
    showSaveImageOverlay(blob, '這個瀏覽器不能直接把圖片傳給 LINE。\n① 長按下方圖片，選「複製圖片」或「下載圖片」\n② 按「開啟 LINE」，到聊天室貼上或選取那張圖', [
      { label: '② 開啟 LINE', primary: true, onClick: () => { window.location.href = 'https://line.me/R/'; } },
      { label: '改傳連結（預覽圖）', onClick: () => shareLinkToLine() }
    ]);
    sendShareEvent('lineManual');
  }

  async function shareToLine() {
    if (isPhoneOrTablet() && !canShareFiles()) { lineManualImage(); return; }
    let blob;
    try { blob = await getShareCardBlob(shareRt.layout, 'portrait'); } catch (_) {
      sendShareEvent('error', { stage: 'line' });
      showToast('圖片畫不出來，請稍後再試', 'error');
      return;
    }
    const file = new File([blob], shareCardFileName(), { type: 'image/jpeg' });
    if (navigator.canShare && navigator.canShare({ files: [file] })) {
      try {
        await navigator.share({ files: [file] });
        sendShareEvent('line');
      } catch (err) {
        if (err && err.name === 'NotAllowedError') showToast('圖片準備好了，請再按一次「傳到 LINE」', 'info', 3200);
        else if (!err || err.name !== 'AbortError') showToast('分享沒有成功，請再試一次', 'error');
        // AbortError = 使用者關掉了分享選單，不用提示
      }
      return;
    }
    if (isPhoneOrTablet()) { lineManualImage(); return; }
    // 電腦版瀏覽器多半不能直接把檔案交給 LINE：先存下來
    downloadBlob(blob, file.name);
    sendShareEvent('lineFile');
    showToast('已存下圖片，可以直接拖進 LINE 電腦版的聊天室', 'success', 4200);
  }

  // 手機：網頁不能直接寫進相簿。「存圖片」顯示大圖，請使用者長按選「加入照片／儲存到相簿」，
  // 跟「傳到 LINE」（系統分享選單）做出區別。電腦版維持下載檔案。
  function isPhoneOrTablet() {
    // 純血鴻蒙（HarmonyOS NEXT）的華為瀏覽器 UA 沒有 Android，只有 OpenHarmony／ArkWeb
    return /Android|iPhone|iPad|iPod|OpenHarmony|HarmonyOS|ArkWeb/i.test(navigator.userAgent || '') ||
      (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
  }

  function blobToDataUrl(blob) {
    return new Promise((resolve, reject) => {
      const fr = new FileReader();
      fr.onload = () => resolve(fr.result);
      fr.onerror = () => reject(fr.error || new Error('read'));
      fr.readAsDataURL(blob);
    });
  }

  /**
   * 手機上把圖片直接下載成檔案（「存圖片」大圖的備援按鈕）。
   * 伺服器畫的圖用一般網址加 dl=1（伺服器回 Content-Disposition: attachment），
   * 交給瀏覽器自己的下載管理員；華為瀏覽器等不收 blob: 下載的也能存。
   */
  function downloadShareImage(blob) {
    const name = shareCardFileName();
    if (blob && blob.srcUrl) {
      const a = document.createElement('a');
      a.href = `${blob.srcUrl}&dl=1`;
      a.download = name;
      a.rel = 'noopener';
      document.body.appendChild(a);
      a.click();
      a.remove();
      return;
    }
    downloadBlob(blob, name);
  }

  /**
   * 顯示全尺寸大圖讓使用者長按存下。圖片網址的選擇（重要）：
   * 華為瀏覽器、微信、QQ／UC 等的長按「保存圖片」會交給系統下載器重新抓網址，
   * blob: 網址抓不到，就出現「保存圖片到手機失敗」。所以伺服器畫的圖用一般 https 網址
   * （剛抓過，瀏覽器有快取，顯示不會變慢）；瀏覽器自己畫的才用 data: 網址，最後才退回 blob:。
   */
  function showSaveImageOverlay(blob, tip, actions) {
    const old = document.getElementById('shareSaveOverlay');
    if (old) old.remove();
    let objUrl = '';
    const ov = document.createElement('div');
    ov.id = 'shareSaveOverlay';
    ov.className = 'share-save-overlay';
    ov.innerHTML = '<p class="share-save-tip">長按下方圖片，選「加入照片」（iPhone）或「下載圖片／儲存到相簿」（Android）。長按存不下來時，請按「直接下載」</p><img alt="早安圖"><button type="button" class="share-save-close">完成</button>';
    if (tip) ov.querySelector('.share-save-tip').textContent = tip;
    const img = ov.querySelector('img');
    const useObjUrl = () => { if (!objUrl) objUrl = URL.createObjectURL(blob); img.src = objUrl; };
    if (blob && blob.srcUrl) {
      img.onerror = () => { img.onerror = null; useObjUrl(); };   // 網址突然抓不到（離線）：至少還看得到
      img.src = blob.srcUrl;
    } else {
      blobToDataUrl(blob).then(d => { img.src = d; }).catch(useObjUrl);
    }
    const close = () => { ov.remove(); if (objUrl) URL.revokeObjectURL(objUrl); };
    const doneBtn = ov.querySelector('.share-save-close');
    for (const a of actions || []) {
      const b = document.createElement('button');
      b.type = 'button';
      b.className = 'share-save-act' + (a.primary ? ' is-primary' : '');
      b.textContent = a.label;
      b.addEventListener('click', e => { e.stopPropagation(); a.onClick(); });
      ov.insertBefore(b, doneBtn);
    }
    doneBtn.addEventListener('click', close);
    ov.addEventListener('click', e => { if (e.target === ov) close(); });
    document.body.appendChild(ov);
  }

  async function saveShareImage() {
    try {
      const blob = await getShareCardBlob(shareRt.layout, 'portrait');
      if (isPhoneOrTablet()) {
        showSaveImageOverlay(blob, '', [{ label: '直接下載', onClick: () => downloadShareImage(blob) }]);
        sendShareEvent('save');
        return;
      }
      downloadBlob(blob, shareCardFileName());
      sendShareEvent('save');
    } catch (_) {
      sendShareEvent('error', { stage: 'save' });
      showToast('圖片畫不出來，請稍後再試', 'error');
    }
  }

  /** 這個瀏覽器能不能把 PNG 放進剪貼簿？Firefox（尤其 Android）常常不行。 */
  function canCopyImage() {
    if (!navigator.clipboard || !navigator.clipboard.write || typeof ClipboardItem !== 'function') return false;
    if (typeof ClipboardItem.supports === 'function') {
      try { return ClipboardItem.supports('image/png'); } catch (_) { return false; }
    }
    return true;
  }

  function shareCardPng() {
    // 剪貼簿只收 PNG：把 JPEG 轉一次
    return getShareCardBlob(shareRt.layout, 'portrait').then(blob => new Promise((resolve, reject) => {
      const url = URL.createObjectURL(blob);
      const im = new Image();
      im.onload = () => {
        const c = document.createElement('canvas');
        c.width = im.naturalWidth;
        c.height = im.naturalHeight;
        c.getContext('2d').drawImage(im, 0, 0);
        URL.revokeObjectURL(url);
        c.toBlob(b => (b ? resolve(b) : reject(new Error('png'))), 'image/png');
      };
      im.onerror = () => { URL.revokeObjectURL(url); reject(new Error('img')); };
      im.src = url;
    }));
  }

  /** 不能直接複製時：顯示大圖，請使用者長按自己複製或存下來（Firefox 手機的長按選單有「複製圖片」）。 */
  async function copyImageByHand() {
    try {
      const blob = await getShareCardBlob(shareRt.layout, 'portrait');
      if (isPhoneOrTablet()) {
        showSaveImageOverlay(blob, '這個瀏覽器不能直接複製圖片。請長按下方圖片，選「複製圖片」；或選「下載圖片」再到 LINE 傳送');
        sendShareEvent('copyImage');
        return;
      }
      downloadBlob(blob, shareCardFileName());
      sendShareEvent('save');
      showToast('這個瀏覽器不能複製圖片，已改成存檔，可以拖進 LINE', 'info', 4200);
    } catch (_) {
      sendShareEvent('error', { stage: 'copyImage' });
      showToast('圖片畫不出來，請稍後再試', 'error');
    }
  }

  async function copyShareImage() {
    if (!canCopyImage()) { copyImageByHand(); return; }
    // 用 Promise 交給 ClipboardItem，Safari 才不會說沒有使用者手勢
    const png = shareCardPng();
    try {
      try {
        await navigator.clipboard.write([new ClipboardItem({ 'image/png': png })]);
      } catch (err) {
        // 有些瀏覽器（舊版 Firefox）的 ClipboardItem 不收 Promise：等圖好了再試一次
        await navigator.clipboard.write([new ClipboardItem({ 'image/png': await png })]);
      }
      sendShareEvent('copyImage');
      showToast('已複製圖片，可以貼到 LINE', 'success');
    } catch (_) {
      copyImageByHand();
    }
  }

  function setupShareCard() {
    const shuffle = $('homeVerseShuffle');
    if (shuffle) shuffle.addEventListener('click', shuffleHomeVerse);
    const share = $('homeVerseShare');
    if (share) share.addEventListener('click', () => openShareCard());
    const ov = $('shareCardOverlay');
    if (!ov) return;
    $('shareCardCloseBtn').addEventListener('click', closeShareCard);
    const qrBox = $('shareCardQr');
    if (qrBox) qrBox.addEventListener('click', () => setShareQr(!shareRt.qr));
    ov.addEventListener('click', e => { if (e.target === ov) closeShareCard(); });
    document.addEventListener('keydown', e => {
      if (!shareRt.open) return;
      if (e.key === 'Escape') { e.preventDefault(); closeShareCard(); }
      else if ((e.key === 'ArrowRight' || e.key === 'ArrowLeft') && !e.target.closest('input, textarea, select')) {
        stepShareLayout(e.key === 'ArrowRight' ? 1 : -1);
      }
    });
    const slides = $('shareCardSlides');
    $('shareCardPrev').addEventListener('click', () => stepShareLayout(-1));
    $('shareCardNext').addEventListener('click', () => stepShareLayout(1));
    // 桌機滑鼠滾輪：往下滾＝下一個版型，往上＝上一個（累積到一格才換，避免一滾跳好幾張）
    let wheelAcc = 0, wheelLast = 0, wheelStep = 0;
    slides.addEventListener('wheel', e => {
      if (Math.abs(e.deltaY) <= Math.abs(e.deltaX)) return;
      e.preventDefault();
      const now = Date.now();
      if (now - wheelLast > 300) wheelAcc = 0;
      wheelLast = now;
      wheelAcc += e.deltaMode === 1 ? e.deltaY * 30 : e.deltaY;
      if (Math.abs(wheelAcc) >= 60 && now - wheelStep > 220) {
        stepShareLayout(wheelAcc > 0 ? 1 : -1);
        wheelAcc = 0;
        wheelStep = now;
      }
    }, { passive: false });
    slides.addEventListener('click', e => {
      if (Date.now() - slideLongPressAt < 700) return;   // 長按開了存圖畫面，放開時的 click 不要再處理
      const sl = e.target.closest('.share-card-slide');
      if (sl) { selectShareLayout(sl.dataset.layout, true); prefetchShareBlob(); }
    });
    // 手機長按預覽圖：預覽只有 540×675 的小圖，系統選單「加入照片／下載圖片」會存到低畫質。
    // 改成打開「存圖片」的全尺寸大圖（1620×2025），讓使用者在那裡長按存下高畫質。
    // iOS 的長按選單由 CSS -webkit-touch-callout: none 關掉；Android 擋 contextmenu。
    let slideLongPressAt = 0, slidePress = null;
    const openFullFromSlide = sl => {
      slideLongPressAt = Date.now();
      if (sl.dataset.layout !== shareRt.layout) selectShareLayout(sl.dataset.layout, true);
      saveShareImage();
    };
    const cancelSlidePress = () => { if (slidePress) { clearTimeout(slidePress.timer); slidePress = null; } };
    slides.addEventListener('touchstart', e => {
      cancelSlidePress();
      const sl = e.target.closest('.share-card-slide');
      if (!sl || e.touches.length !== 1) return;
      const t = e.touches[0];
      slidePress = { x: t.clientX, y: t.clientY, timer: setTimeout(() => { slidePress = null; openFullFromSlide(sl); }, 550) };
    }, { passive: true });
    slides.addEventListener('touchmove', e => {
      if (!slidePress) return;
      const t = e.touches[0];
      if (Math.abs(t.clientX - slidePress.x) > 10 || Math.abs(t.clientY - slidePress.y) > 10) cancelSlidePress();
    }, { passive: true });
    slides.addEventListener('touchend', cancelSlidePress, { passive: true });
    slides.addEventListener('touchcancel', cancelSlidePress, { passive: true });
    slides.addEventListener('scroll', cancelSlidePress, { passive: true });
    slides.addEventListener('contextmenu', e => {
      const sl = e.target.closest('.share-card-slide');
      if (!sl || !isPhoneOrTablet()) return;   // 桌機右鍵維持瀏覽器原本的選單；桌機請用「存圖片」按鈕
      e.preventDefault();
      if (Date.now() - slideLongPressAt < 700) return;   // 觸控長按已經打開了
      cancelSlidePress();
      openFullFromSlide(sl);
    });
    // 手機左右滑：停在哪張就選哪張
    let scrollTimer = null;
    slides.addEventListener('scroll', () => {
      // 只有手機（一次一張）才「停在哪張選哪張」；桌機三張並排，捲到最右時中間那張不是選的那張
      if (!window.matchMedia('(max-width: 768px)').matches) return;
      clearTimeout(scrollTimer);
      scrollTimer = setTimeout(() => {
        const mid = slides.scrollLeft + slides.clientWidth / 2;
        let best = null, bestD = Infinity;
        for (const el of slides.querySelectorAll('.share-card-slide')) {
          const d = Math.abs(el.offsetLeft + el.offsetWidth / 2 - mid);
          if (d < bestD) { bestD = d; best = el; }
        }
        if (best && best.dataset.layout !== shareRt.layout) { selectShareLayout(best.dataset.layout, false); prefetchShareBlob(); }
      }, 90);
    }, { passive: true });
    $('shareCardLine').addEventListener('click', shareToLine);
    $('shareCardSave').addEventListener('click', saveShareImage);
    $('shareCardCopyImg').addEventListener('click', copyShareImage);
    $('shareCardCopyLink').addEventListener('click', () => {
      copyShareText(`${shareLineText()}\n${shareLinkUrl()}`, '已複製連結');
      sendShareEvent('copyLink');
    });
    applyVerseLinkFromUrl();
  }

  /** 登入後接著做早安圖：取走未登入時記住的選取（取一次就清掉）。 */
  function takePendingQuoteCard() {
    const pending = pendingQuoteCard;
    pendingQuoteCard = null;
    return pending;
  }

    return { homeVerseUrl, quoteCardLength, makeQuoteCard, copyShareText, isPhoneOrTablet, setupShareCard, takePendingQuoteCard };
  }

  const api = { create };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.MdwHomeShare = api;
})(typeof window !== 'undefined' ? window : globalThis);
