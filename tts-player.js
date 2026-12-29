/* ================================================================
   mdWebview — 朗讀播放器（tts-player.js）

   原 app.js §17c：取句、播放、跟讀高亮、播放列、右上角朗讀選單、Media Session、睡眠計時、
   誦經模式、離線下載整篇與離線段落、「離線」分頁。音檔由伺服器 lib/tts.js 生成（ARCHITECTURE §24）。
   拆檔規則見 ARCHITECTURE.md §0.1.1。需要的 app.js 工具由 app.js 第一次用到時
   以 create(host) 傳進來（host 列在下方 const {...} = host）。
   ================================================================ */
(function (root) {
  'use strict';

  function create(host) {
    const { $, isHtmlPage, STORAGE_KEYS, TOAST_ACTION_MIN_MS, animateOut, buildHighlightTextIndex, cancelLeave, closeLibrary, escHtml, hlOffsetOf, hlRangeOf, hlSupported, isHansDisplay, isLeaving, isLibraryDrawerOpen, isPhoneOrTablet, isVirtualizedFile, createHighlightFromRange, listenNextAfter, listenOnFinish, listenOnPlay, listenPlay, loadAdminScripts, log, nudgeHighlightRepaint, openAccountAuth, openFile, openLibrary, openListenView, placeUnder, scrollToLine, setTabCount, setupFolderView, setupListen, setupStateCards, showToast, smoothBehavior, state, storage, ttsAdminApi, ttsRt } = host;

  // ═══════════════════════════════════════════════════════════
  // §17c READ ALOUD（朗讀：TTS 播放器）
  //
  // 音檔由伺服器代理 audio.cpp 逐句生成（lib/tts.js，ARCHITECTURE §24）。前端只傳
  // 「路徑、位置、音色代號、句子序號」，拿回句子清單後逐句播放：
  //   - 只用一個重複使用的 <audio>（iOS 要在使用者手勢內解鎖一次，之後換 src 才不會被擋）；
  //     不用 Web Audio API（切到背景會被暫停）。
  //   - 播到第 k 句時，把後面 2–3 句先送去生成並抓進瀏覽器快取。
  //   - 跟讀高亮用 CSS Custom Highlight API（mdw-tts-current），不改 DOM、不移動
  //     VoiceOver 焦點；播放中不用 aria-live 報讀每一句，只在使用者操作後播報一次狀態。
  // 盲人讀者本來就有 VoiceOver：這裡的原則是不和它搶話、所有功能都能不看螢幕完成。
  // ═══════════════════════════════════════════════════════════
  const TTS_PREFETCH = 3;              // 預取後面幾句
  const TTS_GAP_MS = 220;              // 句間停頓（頁面可見時才插入；背景時計時器會被凍結）
  const TTS_GAP_BLOCK_MS = 480;        // 標題前後、偈頌之後的停頓
  const TTS_RATES = [0.7, 0.8, 0.85, 0.9, 1, 1.1, 1.2, 1.25, 1.3, 1.5, 1.7, 2]; // 只是播放時的 playbackRate，不影響生成與快取
  const TTS_USER_SCROLL_MS = 4000;     // 使用者自己捲動後，這麼久內不自動跟讀
  const TTS_SLOW_WAIT_MS = 8000;       // 第一句等超過這麼久，就提示「朗讀服務暖機中」
  const TTS_RETRY_MS = [5000, 15000, 35000]; // 一句失敗時自動重試的間隔（伺服器 30 秒內不重試同一句）
  const TTS_BG_AHEAD_MS = 120000;      // 切到背景／鎖屏時，先備好約這麼久的音檔（背景計時器凍結，來不及臨時生成）
  const TTS_BG_AHEAD_MAX = 24;         // 背景預取最多幾句
  const TTS_MS_PER_CHAR_EST = 250;     // 還沒生成的句子估算長度：每字約 0.25 秒（ARCHITECTURE §24.3）
  const TTS_RESUME_MAX = 60;           // 「從上次位置繼續」最多記幾篇
  // 0.1 秒的靜音：第一句還在生成時先播它，佔住 iOS 的播放權（data: URI 會被 CSP 擋下，所以由伺服器提供）
  const TTS_SILENCE = '/api/tts/silence.wav';
  const TTS_ICON = {
    play: '<svg width="20" height="20" viewBox="0 0 16 16" fill="currentColor" aria-hidden="true"><path d="M4.5 2.6v10.8a.6.6 0 00.92.5l8.3-5.4a.6.6 0 000-1L5.42 2.1a.6.6 0 00-.92.5z"/></svg>',
    pause: '<svg width="20" height="20" viewBox="0 0 16 16" fill="currentColor" aria-hidden="true"><rect x="3.5" y="2.5" width="3.2" height="11" rx="1"/><rect x="9.3" y="2.5" width="3.2" height="11" rx="1"/></svg>',
    speak: '<svg width="14" height="14" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.4" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M2.5 6.2v3.6h2.4L8.2 12.6V3.4L4.9 6.2z"/><path d="M10.4 5.8a3.2 3.2 0 010 4.4M12.2 4a5.8 5.8 0 010 8"/></svg>',
    // 標題旁的喇叭：viewBox 裁到圖形本身（含線寬），框的中心就是圖形的視覺中心
    speakTight: '<svg viewBox="1.8 1.65 12.7 12.7" fill="none" stroke="currentColor" stroke-width="1.4" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M2.5 6.2v3.6h2.4L8.2 12.6V3.4L4.9 6.2z"/><path d="M10.4 5.8a3.2 3.2 0 010 4.4M12.2 4a5.8 5.8 0 010 8"/></svg>'
  };


  function ttsPrefs() {
    if (!ttsRt.prefs) {
      const p = storage.getJson(STORAGE_KEYS.TTS_PREFS, null) || {};
      ttsRt.prefs = {
        voice: typeof p.voice === 'string' ? p.voice : '',
        rate: TTS_RATES.includes(Number(p.rate)) ? Number(p.rate) : 0,   // 0＝用音色的預設語速
        follow: p.follow !== false,
        shortcuts: p.shortcuts !== false,
        exact: p.exact === true,
        continueNext: p.continueNext === true, // 讀完這一篇接著讀同資料夾的下一篇
        selContinue: p.selContinue !== false,  // 朗讀選取的文字之後，接著往下讀到整篇結束（預設開）
        focusFollow: p.focusFollow === true,   // 朗讀時讓螢幕閱讀器的焦點跟著目前的句子（預設關）
        passageMarks: p.passageMarks !== false, // 經文頁邊顯示離線段落的小耳機（預設開）
        sleepDefault: ['15', '30', '60', 'section'].includes(String(p.sleepDefault)) ? String(p.sleepDefault) : '',
        byPath: p.byPath && typeof p.byPath === 'object' && !Array.isArray(p.byPath) ? p.byPath : {} // 「這部經固定用這個音色」
      };
    }
    return ttsRt.prefs;
  }

  function saveTtsPrefs() { storage.setJson(STORAGE_KEYS.TTS_PREFS, ttsRt.prefs); }

  function ttsVoices() { return (ttsRt.status && ttsRt.status.voices) || []; }

  /** 使用者設定的音色（這部經固定的 → 偏好 → 網站預設），不看正在播的離線段落。 */
  function ttsPrefVoice() {
    const list = ttsVoices(); const p = ttsPrefs();
    const fixed = p.byPath[ttsRt.path || state.currentFile || ''];
    return list.find(v => v.id === fixed) || list.find(v => v.id === p.voice) || list.find(v => v.id === (ttsRt.status && ttsRt.status.defaultVoice)) || list[0] || null;
  }

  /** 目前朗讀的音色：播離線段落時是那段存的音色（音檔就是那個音色生成的）。 */
  function ttsVoice() {
    const P = ttsRt.passage;
    if (P && P.voice) { const v = ttsVoices().find(x => x.id === P.voice); if (v) return v; }
    return ttsPrefVoice();
  }

  /** 播放速率（只是 playbackRate，不影響生成與快取）：離線段落有自己的語速。 */
  function ttsRate() {
    const P = ttsRt.passage;
    if (P && TTS_RATES.includes(P.rate)) return P.rate;
    const p = ttsPrefs(); const v = ttsVoice();
    return p.rate || (v && v.rate) || 1;
  }

  /** 只在使用者操作之後播報一次簡短狀態；播放中不逐句報讀。 */
  function ttsAnnounce(msg) {
    const live = $('ttsLive');
    if (!live) return;
    live.textContent = '';
    setTimeout(() => { live.textContent = msg; }, 30);
  }

  async function ttsApi(url, body, signal) {
    let res;
    try {
      res = await fetch(url, body ? { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body), signal } : (signal ? { signal } : undefined));
    } catch (err) {
      // 斷網（或伺服器連不上）：「下載整篇」過的經，斷句與選取範圍改由存在手機裡的資料回答
      if (!(err && err.name === 'AbortError')) { const off = await ttsOfflineApi(url, body); if (off) return off; }
      throw err;
    }
    let data = null;
    try { data = await res.json(); } catch (_) {}
    if (!res.ok) {
      if (data && data.offline) { const off = await ttsOfflineApi(url, body); if (off) return off; }
      throw Object.assign(new Error((data && data.error) || `HTTP ${res.status}`), { status: res.status, data });
    }
    return data;
  }

  /** 向伺服器問朗讀是否可用（60 秒內不重問）；據此顯示或隱藏所有入口。 */
  /**
   * 後台沒填中文名時，顯示名就是 audio.cpp 的檔名（如 Ref-Audio-male-都A1）。
   * 給讀者看時去掉「Ref-Audio-」「RA-」「male-」這類前綴，以及所有音色共同的前綴；去完是空的就保留原名。
   */
  function tidyTtsVoiceName(name) {
    const t = String(name || '').replace(/^(?:ref[-_ ]*audio|ra)[-_ ]+/i, '').replace(/^(?:male|female|man|woman|voice)[-_ ]+/i, '');
    return trimTtsVoiceName(t.trim() || String(name || ''));
  }

  /** 音色中文名：去掉前後的非中文字（RA-m-米陸 → 米陸），結尾數字保留（芙蓉2）；沒有中文就原樣。與 lib/tts.js trimVoiceName 同規則。 */
  function trimTtsVoiceName(name) {
    const s = String(name || '');
    const t = s.replace(/^[^\p{Script=Han}]+/u, '').replace(/[^\p{Script=Han}\p{N}]+$/u, '');
    return /\p{Script=Han}/u.test(t) ? t : s;
  }
  function tidyTtsVoiceNames(list) {
    if (!Array.isArray(list) || !list.length) return;
    for (const v of list) v.name = tidyTtsVoiceName(v.name);
    if (list.length < 2) return;
    let pre = list[0].name;
    for (const v of list) while (pre && !v.name.startsWith(pre)) pre = pre.slice(0, -1);
    const cut = pre.search(/[-_][^-_]*$/); // 只在檔名式的分隔符號（- _）處切；中文名（男聲・都）不動
    if (cut >= 2 && list.every(v => v.name.length > cut + 1 && !/^\d/.test(v.name.slice(cut + 1)))) for (const v of list) v.name = v.name.slice(cut + 1);
  }

  // 同時有好幾處要狀態（開站時實測同一刻發出 3 次 /api/tts/status）：還在等的那一次大家共用。
  let ttsStatusInflight = null;
  function refreshTtsStatus(force) {
    if (!force && ttsRt.status && Date.now() - ttsRt.statusAt < 60000) return Promise.resolve(ttsRt.status);
    if (ttsStatusInflight) return ttsStatusInflight;
    ttsStatusInflight = refreshTtsStatusNow().finally(() => { ttsStatusInflight = null; });
    return ttsStatusInflight;
  }

  async function refreshTtsStatusNow() {
    try {
      ttsRt.status = await ttsApi('/api/tts/status');
      if (ttsRt.status && ttsRt.status.offline === undefined) storage.setJson(STORAGE_KEYS.TTS_STATUS_LAST, ttsRt.status);
      tidyTtsVoiceNames(ttsRt.status.voices);
    } catch (_) {
      // 連不上：沿用這一頁已有的，或上次存的（只當作「朗讀開放、有這些音色」；服務本身算不可用，只能播已下載的）
      if (!ttsRt.status) {
        const last = storage.getJson(STORAGE_KEYS.TTS_STATUS_LAST, null);
        if (last && last.enabled && Array.isArray(last.voices)) { ttsRt.status = Object.assign({}, last, { available: false, offline: true }); tidyTtsVoiceNames(ttsRt.status.voices); }
      }
      ttsRt.status = ttsRt.status || { enabled: false, available: false, voices: [] };
    }
    ttsRt.statusAt = Date.now();
    document.body.classList.toggle('tts-enabled', !!(ttsRt.status.enabled && ttsVoices().length));
    renderTtsVoiceOptions();
    syncTtsSettings();
    renderOfflinePanes(); // 「把本篇整篇存成離線」要看朗讀有沒有開放
    return ttsRt.status;
  }

  function ttsEnabled() { return !!(ttsRt.status && ttsRt.status.enabled && ttsVoices().length); }

  /** 聽經目錄：經文中間插入的序（ttsRt.skipLines＝[[起行, 止行), …]）不讀，也不算進句數與剩餘時間。 */
  function ttsInSkip(it) { const sk = ttsRt.skipLines; return !!(sk && sk.length && sk.some(([a, b]) => it.line >= a && it.line < b)); }
  function ttsPlayable(it) { return !!it && it.kind !== 'skip' && !ttsInSkip(it); }

  function ttsNextPlayable(from, dir) {
    let k = from;
    while (k >= 0 && k < ttsRt.items.length) {
      if (ttsPlayable(ttsRt.items[k]) && (ttsRt.endIndex < 0 || k <= ttsRt.endIndex)) return k;
      k += dir;
    }
    return -1;
  }

  function ensureTtsAudio() {
    if (ttsRt.audio) return ttsRt.audio;
    const a = new Audio();
    a.preload = 'auto';
    a.setAttribute('playsinline', '');
    a.addEventListener('ended', onTtsEnded);
    a.addEventListener('error', () => { if (a.dataset.ttsSha) onTtsAudioError(); });
    // 解鎖用的靜音檔（沒有 ttsSha）播放時不算「開始念了」：第一句還在生成，等待提示要留著
    a.addEventListener('playing', () => { if (!a.dataset.ttsSha) return; ttsRt.waiting = false; ttsRt.slowWait = false; renderTtsBar(); });
    ttsRt.audio = a;
    return a;
  }

  /** 必須在使用者手勢的同步呼叫內執行：之後換 src 播放才不會被 iOS 擋下。 */
  function ttsUnlock() {
    const a = ensureTtsAudio();
    if (ttsRt.unlocked) return;
    ttsRt.unlocked = true;
    try {
      a.dataset.ttsSha = '';
      a.src = TTS_SILENCE;
      const p = a.play();
      if (p && p.catch) p.catch(() => { ttsRt.unlocked = false; });
    } catch (_) { ttsRt.unlocked = false; }
  }

  // ── 取得句子 ──
  function ttsDocUrl(path, extra) {
    const v = ttsVoice();
    return `/api/tts/doc?path=${encodeURIComponent(path)}${v ? `&voice=${encodeURIComponent(v.id)}` : ''}${extra}`;
  }

  /** 把後面的句子接上來（同一章的下一批，或下一章）。沒有更多時回傳 false。 */
  async function ttsLoadMore() {
    const c = ttsRt.chapter;
    if (!c || ttsRt.endIndex >= 0) return false;
    if (ttsRt.loadingMore) return ttsRt.loadingMore;
    const token = ttsRt.token;
    let extra;
    if (c.more) extra = `&chapter=${c.i}&offset=${c.nextOffset}`;
    else if (c.i + 1 < c.count) extra = `&chapter=${c.i + 1}`;
    else return false;
    ttsRt.loadingMore = ttsApi(ttsDocUrl(ttsRt.path, extra)).then((d) => {
      if (token !== ttsRt.token) return false;
      for (const s of d.sentences) ttsRt.items.push(s);
      ttsRt.chapter = { i: d.chapter.i, count: d.chapter.count, more: d.more, nextOffset: d.to - d.chapter.from, title: d.chapter.title };
      return d.sentences.length > 0;
    }).catch(() => false).finally(() => { ttsRt.loadingMore = null; });
    return ttsRt.loadingMore;
  }

  // 播放列與鎖屏的標題：去掉藏經編號（T0412、X1234_、0001-）與書名號，只留經名；去完是空的就用原名
  // 迷你列音色鈕只放主名（「慧音（女聲・柔和）」→「慧音」），完整名稱在 aria-label 與 title
  function ttsVoiceShortName(name) {
    const t = String(name || '').replace(/\s*[（(].*$/, '').trim();
    return t || String(name || '');
  }

  function ttsCleanTitle(name) {
    const raw = String(name || '');
    const t = raw.replace(/^[A-Za-z]{0,3}\d{2,}[a-z]?(?:[_\-.\s]+|(?=[《〈「]))/, '').replace(/[《》〈〉]/g, '').trim();
    return t || raw;
  }

  function ttsListenerId(prefix) {
    const b = new Uint8Array(9);
    try { crypto.getRandomValues(b); } catch (_) { for (let i = 0; i < b.length; i++) b[i] = Math.floor(Math.random() * 256); }
    return prefix + Array.from(b, x => x.toString(16).padStart(2, '0')).join('');
  }
  function ttsListener() { if (!ttsRt.listener) ttsRt.listener = ttsListenerId('r'); return ttsRt.listener; }
  function ttsSignal() { if (!ttsRt.ctl) ttsRt.ctl = new AbortController(); return ttsRt.ctl.signal; }

  /** 告訴伺服器：這位讀者 gen 比這個舊的句子都不要了（還在排隊的就不會再送到 audio.cpp）。 */
  function ttsCancelServer(listener, gen) {
    if (!listener) return;
    try { fetch('/api/tts/cancel', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ listener, gen }), keepalive: true }).catch(() => {}); } catch (_) {}
  }

  /**
   * 作廢目前這段朗讀的所有非同步工作：token 加一（過期的回應會被丟掉）、中斷還在等的 /api/tts/speak，
   * 並請伺服器把舊 token 還在排隊的句子（例如舊音色的預取）移出佇列。已經在生成的那一句會生成完、留在快取。
   */
  function ttsBumpToken() {
    ttsRt.token++;
    if (ttsRt.ctl) { try { ttsRt.ctl.abort(); } catch (_) {} ttsRt.ctl = null; }
    if (ttsRt.listenerUsed) ttsCancelServer(ttsRt.listener, ttsRt.token);
    return ttsRt.token;
  }

  function ttsResetSession(path) {
    ttsBumpToken();
    clearTimeout(ttsRt.gapTimer);
    ttsRt.path = path;
    ttsRt.title = ttsCleanTitle(path.replace(/^dict:/, '').split('/').pop().replace(/\.md$/i, ''));
    ttsRt.items = []; ttsRt.pos = -1; ttsRt.endIndex = -1; ttsRt.stopLevel = null; ttsRt.chapter = null; ttsRt.chapters = null;
    ttsRt.selFrom = -1; ttsRt.selTo = -1; ttsRt.flags = null; ttsRt.error = null; ttsRt.waiting = false; ttsRt.selOnly = false;
    ttsRt.userScrollAt = 0; ttsRt.stopAtUnit = undefined; ttsRt.sectionStart = undefined; ttsRt.sectionStartUnit = undefined; ttsRt.lastRange = null;
    ttsRt.stopLine = 0; // 聽經目錄：讀到這一行（不含）就停；0＝不限
    ttsRt.skipLines = null; // 聽經目錄：中間不讀的行號區間
    ttsRt.listen = ttsRt.nextListen || null; ttsRt.nextListen = null; // 聽經目錄的經與品（播放列標題、收聽進度）
    ttsRt.afterListen = null; // 讀誦圓滿後的「接著聽」（listenNextAfter）
    if (ttsRt.listen) ttsRt.title = ttsRt.listen.name;
    ttsRt.passage = ttsRt.nextPassage || null; ttsRt.nextPassage = null; // 離線段落：播完就停，有排隊就接下一段
    if (ttsRt.passage) ttsRt.title = `離線段落・${ttsRt.passage.heading || ttsRt.title}`; // 手機播放列很窄：先寫「離線段落」
    return ttsRt.token;
  }

  /**
   * 換一段新的朗讀（選字、朗讀本節、從目前位置）：馬上停掉正在播的那句、作廢還在等的生成與換句計時。
   * 不停的話，新句還在生成時舊句會繼續念完，念完的 ended 還會把新的第一句跳過。
   * 只暫停、不清 src：iOS 已解鎖的 <audio> 保持可用。
   */
  function ttsHaltCurrent() {
    ttsBumpToken();
    clearTimeout(ttsRt.gapTimer);
    const a = ttsRt.audio;
    if (a && a.dataset.ttsSha) {
      a.dataset.ttsSha = ''; // ended／error 事件看到空 sha 就不理
      try { a.pause(); } catch (_) {}
    }
  }

  // ── 匿名使用統計：只送事件種類與白名單內的值（數據分析用）──
  function ttsTrack(type, data) {
    try {
      const body = JSON.stringify(Object.assign({ type }, data || {}));
      fetch('/api/tts/event', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body, keepalive: true, credentials: 'same-origin' }).catch(() => {});
    } catch (_) {}
  }
  /** 收聽時間與句數先累積，每分鐘或停止、切到背景時送一次。 */
  function ttsTrackListen(ms) {
    const st = ttsRt.listenStat || (ttsRt.listenStat = { ms: 0, n: 0, at: Date.now() });
    st.ms += Math.max(0, ms || 0); st.n++;
    if (Date.now() - st.at > 60000) ttsFlushListen();
  }
  function ttsFlushListen() {
    const st = ttsRt.listenStat;
    if (!st || (!st.ms && !st.n)) return;
    const v = ttsVoice();
    ttsTrack('listen', { ms: Math.round(st.ms), n: st.n, voice: v ? v.id : '' });
    ttsRt.listenStat = { ms: 0, n: 0, at: Date.now() };
  }
  /** 下一次開始朗讀算哪一種啟動方式（呼叫各個 ttsStart… 之前設定）。 */
  function ttsSetStartMode(mode) { ttsRt.nextMode = mode; }

  // ── 心智圖（kepan-mindmap.js）朗讀：從某一科／某一節讀到下一科（stopLine，不含） ──
  // 心智圖蓋住播放列，所以朗讀狀態（正在讀哪一行、播放或暫停）以 mdw:tts-state 通知，心智圖自己畫控制鈕與「正在讀」的科
  let lastTtsState = '';
  function notifyTtsState() {
    const it = ttsRt.active && ttsRt.pos >= 0 ? ttsRt.items[ttsRt.pos] : null;
    const d = { active: !!ttsRt.active, playing: !!ttsRt.playing, ended: !!(ttsRt.active && ttsRt.ended), file: ttsRt.active ? ttsRt.path : '', line: it ? it.line : 0 };
    const key = `${d.active}|${d.playing}|${d.ended}|${d.file}|${d.line}`;
    if (key === lastTtsState) return;
    lastTtsState = key;
    document.dispatchEvent(new CustomEvent('mdw:tts-state', { detail: d }));
  }

  async function ttsBegin(loader) {
    if (!state.currentFile) return;
    if (isHtmlPage(state.currentFile)) { showToast(root.MdwInternal && root.MdwInternal.is(state.currentFile) ? '內部測試文章不能朗讀' : '這一頁是互動網頁，不能朗讀', 'info'); return; }
    const mode = ttsRt.nextMode; ttsRt.nextMode = '';
    ttsHaltCurrent();
    ttsUnlock(); // 先解鎖再做任何 await
    const status = await refreshTtsStatus(false);
    if (!ttsEnabled()) { showToast('這個網站沒有啟用朗讀', 'info'); return; }
    const token = ttsResetSession(state.currentFile);
    ttsRt.active = true; ttsRt.playing = true; ttsRt.waiting = true;
    // 章節表（只有章名與字數）：用來估算「約剩幾分鐘」；不等它
    ttsApi(ttsDocUrl(ttsRt.path, '')).then((d) => { if (token === ttsRt.token && d && Array.isArray(d.chapters)) { ttsRt.chapters = d.chapters; renderTtsBar(); } }).catch(() => {});
    document.body.classList.add('tts-active');
    if (ttsPrefs().sleepDefault && !ttsRt.sleep) { const v = ttsPrefs().sleepDefault; setTimeout(() => { if (ttsRt.active && !ttsRt.sleep) ttsSetSleep(v); }, 0); }
    renderTtsBar();
    try {
      const start = await loader(token);
      if (token !== ttsRt.token) return;
      if (start < 0) { ttsStop(); showToast('這裡沒有可朗讀的文字', 'info'); return; }
      if (!status.available && !ttsRt.items.some(it => it.cached)) showToast('朗讀服務暫時無法使用', 'warning', 4000);
      { const v = ttsVoice(); ttsTrack('start', { mode: mode || 'here', voice: v ? v.id : '', path: ttsRt.path }); }
      ttsPlayAt(start);
    } catch (err) {
      if (token !== ttsRt.token) return;
      ttsStop();
      showToast(`無法開始朗讀：${err.message}`, 'error');
    }
  }

  /** 從某一行開始。stopLevel：null 讀到底；數字＝讀到下一個同級或更高級的標題為止（朗讀本節）。 */
  function ttsStartFromLine(line, section, opts) {
    return ttsBegin(async (token) => {
      const d = await ttsApi(ttsDocUrl(state.currentFile, `&line=${line}`));
      if (token !== ttsRt.token) return -1;
      ttsRt.items = d.sentences.slice();
      ttsRt.chapter = { i: d.chapter.i, count: d.chapter.count, more: d.more, nextOffset: d.to - d.chapter.from, title: d.chapter.title };
      let k = ttsRt.items.findIndex(it => it.endLine >= line);
      if (k < 0) k = 0;
      const first = ttsNextPlayable(k, 1);
      if (opts && opts.one && first >= 0) ttsRt.endIndex = first; // 朗讀本句：只到這一句
      if (opts && Array.isArray(opts.skip) && opts.skip.length) ttsRt.skipLines = opts.skip;
      if (opts && opts.stopLine > line) { ttsRt.stopLine = opts.stopLine; ttsFillToLine(token); } // 聽經目錄：只讀這一品／節錄的範圍
      if (section && first >= 0) {
        const head = ttsRt.items[first];
        ttsRt.stopLevel = head.kind === 'heading' ? (head.level || 7) : 7;
        ttsRt.sectionStart = first; ttsRt.sectionStartUnit = head.i;
        ttsFillSection(token); // 本節可能跨好幾章：在背景接上來，「第 N／M 句」才算得出本節的總句數
      }
      return first;
    });
  }

  /** 聽經目錄的停止行：在背景把句子接到那一行，「第 N／M 句」才算得出總數（最多 20 批）。 */
  async function ttsFillToLine(token) {
    for (let n = 0; n < 20 && token === ttsRt.token && ttsRt.stopLine; n++) {
      const last = ttsRt.items[ttsRt.items.length - 1];
      if (last && last.line >= ttsRt.stopLine) break;
      if (!(await ttsLoadMore())) break;
    }
    if (token === ttsRt.token) renderTtsBar();
  }

  /** 朗讀本節：一直接下一批句子，直到出現結束本節的標題或全篇結束（最多 20 批）。 */
  async function ttsFillSection(token) {
    for (let n = 0; n < 20 && token === ttsRt.token && ttsRt.stopLevel !== null; n++) {
      const start = ttsRt.sectionStart !== undefined ? ttsRt.sectionStart + 1 : 0;
      if (ttsRt.items.slice(start).some(o => o.kind === 'heading' && (o.level || 7) <= ttsRt.stopLevel)) break;
      if (!(await ttsLoadMore())) break;
    }
    if (token === ttsRt.token) renderTtsBar();
  }

  /** 朗讀選取的文字：伺服器把範圍吸附到完整句（或依「只讀我選的字」照實切）。 */
  function ttsStartFromSelection(range, opts) {
    const body = $('markdownBody');
    if (!body || !range) return;
    const idx = buildHighlightTextIndex(body);
    const s = hlOffsetOf(idx, range.startContainer, range.startOffset);
    const e = hlOffsetOf(idx, range.endContainer, range.endOffset);
    const a = ttsDomPos(idx, s); const b = ttsDomPos(idx, e);
    const selChars = (idx.text.slice(s, e).match(/[^\s\u3000]/g) || []).length;
    if (!a || !b) { showToast('這裡沒有可朗讀的文字', 'info'); return; }
    return ttsBegin(async (token) => {
      const v = ttsVoice();
      const d = await ttsApi('/api/tts/resolve', { path: state.currentFile, voice: v && v.id, start: a, end: b, exact: ttsPrefs().exact });
      if (token !== ttsRt.token || d.empty || !d.sentences.length) return -1;
      ttsRt.items = d.sentences.slice();
      ttsRt.endIndex = ttsRt.items.length - 1;
      ttsRt.selFrom = d.selFrom; ttsRt.selTo = d.selTo;
      ttsRt.selOnly = !!(opts && opts.only); // 朗讀本句：讀完選的就停，不接後面
      ttsRt.flags = Object.assign({}, d.flags || {});
      // 選到半句也算延伸（伺服器的 extended 只看有沒有多出整句）
      const played = d.sentences.reduce((n, x) => n + (x.kind === 'skip' ? 0 : (x.text.match(/[^\s\u3000]/g) || []).length), 0);
      if (!ttsPrefs().exact && played > selChars) ttsRt.flags.extended = true;
      if (d.truncatedAt !== null && d.truncatedAt !== undefined) { // 很長的選取：之後沿著句子序號繼續要
        ttsRt.endIndex = -1; ttsRt.stopAtUnit = d.to;
        ttsRt.chapter = null;
      }
      if (ttsRt.flags.extended) ttsAnnounce(ttsRt.flags.padded ? '已補讀前後文' : '朗讀範圍已延伸至完整句');
      else if (ttsRt.flags.incomplete) ttsAnnounce('引文太長，只朗讀所選的句子');
      return ttsNextPlayable(0, 1);
    });
  }

  /** 文字索引的位置 → { line, n }：n 是該行中這個點之前的非空白字數。 */
  function ttsDomPos(idx, pos) {
    if (pos === null || pos === undefined) return null;
    const ls = idx.lineStarts;
    let lo = 0, hi = ls.length - 1, at = -1;
    while (lo <= hi) { const mid = (lo + hi) >> 1; if (ls[mid].pos <= pos) { at = mid; lo = mid + 1; } else hi = mid - 1; }
    if (at < 0) return ls.length ? { line: ls[0].line, n: 0 } : null;
    const seg = idx.text.slice(ls[at].pos, pos);
    return { line: ls[at].line, n: (seg.match(/[^\s　]/g) || []).length };
  }

  // ── 播放 ──
  function ttsSetSrc(sha, bust) {
    const a = ensureTtsAudio();
    a.dataset.ttsSha = sha;
    // bust：管理員剛重新生成這一句，網址帶 ?r= 讓瀏覽器與 Service Worker 不用舊的快取
    a.src = `/api/tts/audio/${sha}${bust ? `?r=${encodeURIComponent(bust)}` : ''}`;
    a.playbackRate = ttsRate();
    try { a.preservesPitch = true; a.webkitPreservesPitch = true; } catch (_) {}
    const p = a.play();
    if (p && p.catch) p.catch((err) => {
      if (a.dataset.ttsSha !== sha) return;
      if (err && err.name === 'NotAllowedError') { ttsRt.playing = false; ttsRt.waiting = false; renderTtsBar(); ttsAnnounce('請按播放鍵開始朗讀'); }
    });
    a.playbackRate = ttsRate(); // iOS 換 src 後會把速率重設
  }

  async function ttsPlayAt(k) {
    const token = ttsRt.token;
    clearTimeout(ttsRt.gapTimer);
    if (k < 0 || k >= ttsRt.items.length) return ttsFinish();
    const it = ttsRt.items[k];
    ttsRt.pos = k; ttsRt.error = null; ttsRt.ended = false;
    if (ttsRt.listen) listenOnPlay(it); else ttsSaveResume(it);
    ttsPaintCurrent(true);
    updateTtsMediaSession();
    ttsPrefetch(k);
    if (!ttsRt.playing) { renderTtsBar(); return; }
    clearTimeout(ttsRt.retryTimer); ttsRt.retryNote = '';
    if (it.cached && it.sha) { ttsRt.waiting = false; ttsRt.slowWait = false; renderTtsBar(); ttsSetSrc(it.sha); return; }
    ttsRt.waiting = true; renderTtsBar();
    // 等超過 8 秒多半是 audio.cpp 冷啟動（實測 35–45 秒）：明白告訴讀者要等多久，免得以為壞了
    clearTimeout(ttsRt.slowTimer); ttsRt.slowWait = false;
    ttsRt.slowTimer = setTimeout(() => { if (token === ttsRt.token && ttsRt.pos === k && ttsRt.waiting && ttsRt.playing) { ttsRt.slowWait = true; renderTtsBar(); } }, TTS_SLOW_WAIT_MS);
    try {
      const got = await ttsEnsure([it], 'now');
      if (token !== ttsRt.token || ttsRt.pos !== k) return;
      clearTimeout(ttsRt.slowTimer); ttsRt.slowWait = false;
      const st = got.get(it);
      if (st === 'ready') { ttsRt.failStreak = 0; if (ttsRt.playing) ttsSetSrc(it.sha); else { ttsRt.waiting = false; renderTtsBar(); } return; }
      if (st === 'login') { showToast('這一段還沒有朗讀音檔，登入後就能繼續聽', 'info', 5000); return ttsFail('這一段還沒有朗讀音檔，登入後就能繼續聽', 'login'); }
      if (st === 'quota') return ttsFail('這一小時的朗讀額度用完了，稍後再試', 'quota');
      ttsRecover(k, st === 'unavailable' ? 'unavailable' : 'failed');
    } catch (err) {
      if (token !== ttsRt.token || ttsRt.pos !== k) return;
      clearTimeout(ttsRt.slowTimer); ttsRt.slowWait = false;
      ttsRecover(k, navigator.onLine === false ? 'offline' : 'failed');
    }
  }

  function ttsFail(msg, kind) {
    clearTimeout(ttsRt.retryTimer); clearTimeout(ttsRt.slowTimer);
    ttsRt.waiting = false; ttsRt.slowWait = false; ttsRt.retryNote = ''; ttsRt.error = { msg, kind };
    ttsRt.playing = false;
    renderTtsBar();
    updateTtsMediaSession(); // 鎖屏的播放鍵變成「播放」，按一下就重試
    ttsAnnounce(msg);
  }

  /**
   * 一句生成或播放失敗：先自動重試（5、15、35 秒；伺服器 30 秒內不重試同一句，所以最後一次要等過 30 秒），
   * 仍然失敗就略過這一句接著讀；連續 3 句都失敗、服務連不上或網路中斷才停下來。
   * 鎖屏聽經時讀者看不到畫面，不能一失敗就停。
   */
  function ttsRecover(k, why) {
    const it = ttsRt.items[k];
    if (!it || !ttsRt.active) return;
    const token = ttsRt.token;
    const n = it.autoTries || 0;
    // 前一句已經重試到放棄：服務多半有狀況，後面的句子只再試一次就略過，不要每句都等將近一分鐘
    const maxTries = ttsRt.failStreak > 0 ? 1 : TTS_RETRY_MS.length;
    if (n < maxTries) {
      it.autoTries = n + 1;
      const sec = Math.round(TTS_RETRY_MS[n] / 1000);
      ttsRt.waiting = true; ttsRt.slowWait = false; ttsRt.error = null;
      ttsRt.retryNote = why === 'unavailable' || why === 'offline' ? `朗讀服務暫時連不上，${sec} 秒後重試…` : `這一句生成失敗，${sec} 秒後重試…`;
      renderTtsBar();
      if (n === 0) ttsAnnounce(ttsRt.retryNote);
      clearTimeout(ttsRt.retryTimer);
      ttsRt.retryTimer = setTimeout(() => { if (token === ttsRt.token && ttsRt.pos === k && ttsRt.playing) ttsPlayAt(k); }, TTS_RETRY_MS[n]);
      return;
    }
    it.autoTries = 0;
    if (why === 'offline') return ttsFail('網路中斷，連上網路後按播放繼續', 'failed');
    if (why === 'unavailable') return ttsFail('朗讀服務暫時連不上，已生成的部分仍可聽', 'unavailable');
    ttsRt.failStreak = (ttsRt.failStreak || 0) + 1;
    const next = ttsNextPlayable(k + 1, 1);
    if (ttsRt.failStreak >= 3 || next < 0) {
      ttsRt.failStreak = 0;
      return ttsFail(next < 0 ? '最後一句生成失敗' : '連續幾句都生成失敗，朗讀服務可能暫時連不上', 'failed');
    }
    ttsRt.retryNote = '';
    ttsAnnounce('這一句無法生成，已略過');
    ttsPlayAt(next);
  }

  /**
   * 確保這些句子有音檔：未快取的送去生成，pending 就再問（伺服器每次最多等 25 秒）。
   * @returns {Promise<Map>} item → 'ready' | 'failed' | 'login' | 'quota' | 'unavailable' | 'gone'
   */
  async function ttsEnsure(list, priority) {
    const token = ttsRt.token; const path = ttsRt.path; const v = ttsVoice();
    const out = new Map();
    let todo = list.filter(it => ttsPlayable(it) && !it.cached);
    for (const it of list) if (it.cached) out.set(it, 'ready');
    for (let round = 0; todo.length && round < 12; round++) {
      ttsRt.listenerUsed = true;
      const d = await ttsApi('/api/tts/speak', { path, voice: v && v.id, ids: todo.map(it => it.id || it.i), priority, listener: ttsListener(), gen: token }, ttsSignal());
      if (token !== ttsRt.token) return out;
      const next = [];
      d.items.forEach((r, n) => {
        const it = todo[n];
        if (!it) return;
        if (r.state === 'ready') { it.cached = true; it.sha = r.sha; it.ms = r.ms; out.set(it, 'ready'); }
        else if (r.state === 'pending' || r.state === 'cancelled') next.push(it); // cancelled：被較新的請求撤掉，token 沒變就再要一次
        else out.set(it, r.state);
      });
      todo = next;
    }
    for (const it of todo) out.set(it, 'failed');
    return out;
  }

  /** 把後面幾句先生成並抓進瀏覽器快取（Service Worker 的 mdwebview-tts 快取）。 */
  function ttsPrefetch(k) {
    const token = ttsRt.token;
    const ahead = [];
    // 頁面在前景：後 3 句就夠。背景／鎖屏：計時器會被凍結、下一句只能在前一句結束時才去要，
    // 所以先備好約 2 分鐘的音檔（最多 24 句），生成慢一點也不會斷。
    const bg = document.visibilityState === 'hidden';
    const want = bg ? TTS_BG_AHEAD_MAX : TTS_PREFETCH;
    let estMs = 0;
    for (let j = k + 1; j < ttsRt.items.length && ahead.length < want; j++) {
      if (ttsRt.endIndex >= 0 && j > ttsRt.endIndex) break;
      const it = ttsRt.items[j];
      if (!ttsPlayable(it)) continue;
      ahead.push(it);
      estMs += it.ms || ttsItemChars(it) * TTS_MS_PER_CHAR_EST;
      if (bg && ahead.length >= TTS_PREFETCH && estMs >= TTS_BG_AHEAD_MS) break;
    }
    if (ahead.length < want && ttsRt.items.length - k <= want + 2) {
      const more = ttsLoadMore();
      // 背景時下一章接上來之後，再補足 2 分鐘的預取
      if (bg && more && more.then) more.then((ok) => { if (ok && token === ttsRt.token && ttsRt.pos === k) ttsPrefetch(k); });
    }
    const warm = (it) => { if (it.cached && it.sha && !it.warmed) { it.warmed = true; fetch(`/api/tts/audio/${it.sha}`).catch(() => {}); } };
    ahead.forEach(warm);
    const need = ahead.filter(it => !it.cached && !it.asked);
    if (!need.length) return;
    need.forEach(it => { it.asked = true; });
    // 伺服器一次最多收 8 句：分批依序要，近的先
    (async () => {
      for (let i = 0; i < need.length && token === ttsRt.token; i += 8) {
        const part = need.slice(i, i + 8);
        try { await ttsEnsure(part, 'prefetch'); } catch (_) {}
        if (token === ttsRt.token) part.forEach(warm);
      }
    })().finally(() => need.forEach(it => { it.asked = false; }));
  }

  function ttsItemChars(it) { return it && it.text ? (it.text.match(/[^\s\u3000]/g) || []).length : 0; }

  function onTtsAudioError() {
    if (!ttsRt.active) return;
    const it = ttsRt.items[ttsRt.pos];
    if (it && it.cached && !it.retried) { // 快取的檔被清掉了：重新生成一次
      it.retried = true; it.cached = false;
      ttsPlayAt(ttsRt.pos);
      return;
    }
    ttsRecover(ttsRt.pos, navigator.onLine === false ? 'offline' : 'failed');
  }

  /**
   * 選取的句子讀完了：接著從下一句往下讀（「朗讀選取後繼續往下讀」）。
   * 用最後一句的行號向伺服器要那一章的句子，只接上序號比它大的；之後照一般朗讀接下一批／下一章。
   */
  async function ttsContinueAfterSelection(token) {
    const last = ttsRt.items[ttsRt.endIndex >= 0 ? ttsRt.endIndex : ttsRt.items.length - 1];
    if (!last || !ttsRt.path) return false;
    try {
      const d = await ttsApi(ttsDocUrl(ttsRt.path, `&line=${last.endLine || last.line}`));
      if (token !== ttsRt.token) return false;
      const rest = d.sentences.filter(x => x.i > last.i);
      ttsRt.items.length = ttsRt.endIndex >= 0 ? ttsRt.endIndex + 1 : ttsRt.items.length;
      for (const x of rest) ttsRt.items.push(x);
      ttsRt.endIndex = -1; ttsRt.stopAtUnit = undefined;
      ttsRt.chapter = { i: d.chapter.i, count: d.chapter.count, more: d.more, nextOffset: d.to - d.chapter.from, title: d.chapter.title };
      if (!rest.length) return ttsLoadMore();
      return true;
    } catch (_) { return false; }
  }

  async function onTtsEnded() {
    const a = ttsRt.audio;
    if (!a || !a.dataset.ttsSha || !ttsRt.active) return; // 解鎖用的靜音檔
    ttsTrackListen(Number.isFinite(a.duration) ? a.duration * 1000 / (a.playbackRate || 1) : 0);
    const token = ttsRt.token;
    const cur = ttsRt.items[ttsRt.pos];
    let k = ttsNextPlayable(ttsRt.pos + 1, 1);
    if (k < 0 && ttsRt.endIndex < 0) {
      if (await ttsLoadMore()) { if (token !== ttsRt.token) return; k = ttsNextPlayable(ttsRt.pos + 1, 1); }
    }
    // 朗讀選取：讀完選的句子後接著往下讀（可在設定關掉）
    const selDone = ttsRt.selFrom >= 0 && !ttsRt.selOnly && ttsPrefs().selContinue && (k < 0 || (ttsRt.stopAtUnit !== undefined && ttsRt.items[k] && ttsRt.items[k].i > ttsRt.stopAtUnit));
    if (selDone && await ttsContinueAfterSelection(token)) {
      if (token !== ttsRt.token) return;
      ttsRt.selFrom = -1; ttsRt.selTo = -1; ttsRt.flags = null;
      k = ttsNextPlayable(ttsRt.pos + 1, 1);
    }
    if (token !== ttsRt.token) return;
    if (ttsRt.sleep && (ttsRt.sleep.due || ttsSleepCheck(false))) { ttsRt.sleep = null; ttsFinish('睡眠計時到了，已停止', 'sleep'); return; }
    if (k < 0) { if (await ttsContinueNextDoc()) return; return ttsFinish(); }
    const nx = ttsRt.items[k];
    if (ttsRt.sleep && ttsRt.sleep.section && nx.kind === 'heading') { ttsRt.sleep = null; ttsFinish('本節讀完，已停止', 'sleep'); return; }
    // 朗讀本節：遇到同級或更高級的標題就結束
    if (ttsRt.stopLevel !== null && nx.kind === 'heading' && k !== ttsRt.sectionStart && (nx.level || 7) <= ttsRt.stopLevel) return ttsFinish();
    if (ttsRt.stopAtUnit !== undefined && nx.i > ttsRt.stopAtUnit) return ttsFinish();
    if (ttsRt.stopLine && nx.line >= ttsRt.stopLine) return ttsFinish();
    const block = nx.kind === 'heading' || (cur && (cur.kind === 'heading' || (cur.g && cur.g !== nx.g)));
    const gap = document.visibilityState === 'visible' ? (block ? TTS_GAP_BLOCK_MS : TTS_GAP_MS) : 0;
    if (gap) ttsRt.gapTimer = setTimeout(() => { if (token === ttsRt.token) ttsPlayAt(k); }, gap);
    else ttsPlayAt(k);
  }

  // ── 從上次位置繼續：每篇記住最後念到的那一句（行號），讀完整篇就清掉 ──
  function ttsResumeAll() { return storage.getJson(STORAGE_KEYS.TTS_RESUME, {}) || {}; }
  function ttsResumeOf(path) { const r = ttsResumeAll()[path]; return r && r.line ? r : null; }
  function ttsSaveResume(it) {
    if (!ttsRt.path || !it || ttsRt.listen) return; // 聽經目錄有自己的進度
    const all = ttsResumeAll();
    const prev = all[ttsRt.path];
    if (prev && prev.line === it.line && Date.now() - (prev.at || 0) < 30000) return;
    all[ttsRt.path] = { line: it.line, at: Date.now(), title: ttsRt.title, text: String(it.text || '').slice(0, 24) };
    const keys = Object.keys(all);
    if (keys.length > TTS_RESUME_MAX) { keys.sort((a, b) => (all[a].at || 0) - (all[b].at || 0)); for (const k of keys.slice(0, keys.length - TTS_RESUME_MAX)) delete all[k]; }
    storage.setJson(STORAGE_KEYS.TTS_RESUME, all);
  }
  function ttsClearResume(path) {
    const all = ttsResumeAll();
    if (all[path]) { delete all[path]; storage.setJson(STORAGE_KEYS.TTS_RESUME, all); }
  }
  /** 最近一次沒聽完的經（首頁「繼續聽」用）。 */
  function ttsLatestResume() {
    const all = ttsResumeAll(); let best = null;
    for (const [path, r] of Object.entries(all)) if (r && r.line && (!best || r.at > best.r.at)) best = { path, r };
    return best;
  }
  function ttsStartResume() {
    const r = state.currentFile && ttsResumeOf(state.currentFile);
    if (!r) return ttsStartFromVisible();
    ttsSetStartMode('resume');
    return ttsStartFromLine(r.line, false);
  }
  /** 首頁「繼續聽」：在點擊內先解鎖，再開經文、從上次那一句讀。 */
  async function ttsResumeFromHome() {
    const last = ttsLatestResume();
    if (!last) return;
    ttsUnlock();
    try { if (state.currentFile !== last.path) await openFile(last.path, last.r.line); } catch (_) { return; }
    if (state.currentFile !== last.path) return;
    ttsSetStartMode('resume');
    await ttsStartFromLine(last.r.line, false);
  }
  function renderHomeResume() {
    const chip = $('homeResume'); if (!chip) return;
    const last = ttsEnabled() ? ttsLatestResume() : null;
    chip.hidden = !last;
    if (last) {
      const name = String(last.r.title || last.path.split('/').pop().replace(/\.md$/i, '')).replace(/^[A-Z]\d{3,4}[a-z]?\s*/, '').replace(/^《(.+)》$/, '$1');
      $('homeResumeText').textContent = `繼續聽：${name}`;
      chip.setAttribute('aria-label', `繼續聽 ${name}，從「${last.r.text || ''}」開始`);
    }
  }

  function ttsFinish(msg, why) {
    if (ttsRt.playing) { ttsFlushListen(); ttsTrack('end', { key: why || 'finished' }); }
    if (ttsRt.listen && !why && !msg) {
      listenOnFinish();
      msg = `${ttsRt.listen.name}${ttsRt.listen.only ? ` ${ttsRt.listen.partTitle || ''}` : ''}讀誦圓滿`;
      // 成功之後指出下一步：接著聽下一品／下一部、回聽經目錄（不自動播放，10 種畫面狀態第 10 項）
      ttsRt.afterListen = listenNextAfter(ttsRt.listen);
      if (ttsRt.afterListen) msg += `。可以接著聽${ttsRt.afterListen.label}`;
    }
    if (ttsRt.passage && !why && !msg) msg = ttsPassageFinished();
    // 整篇讀完（不是選取、本節、睡眠計時）才清掉「上次位置」
    if (!why && !msg && ttsRt.path && ttsRt.endIndex < 0 && ttsRt.stopLevel === null && !ttsRt.stopLine) ttsClearResume(ttsRt.path);
    ttsRt.playing = false; ttsRt.waiting = false; ttsRt.ended = true;
    clearTimeout(ttsRt.sleepTimer);
    renderTtsBar();
    updateTtsMediaSession();
    ttsAnnounce(msg || '朗讀結束');
  }

  function ttsTogglePlay() {
    if (!ttsRt.active) return ttsStartFromVisible();
    const a = ensureTtsAudio();
    if (ttsRt.playing) {
      ttsRt.playing = false; clearTimeout(ttsRt.gapTimer);
      try { a.pause(); } catch (_) {}
      ttsRt.waiting = false;
      renderTtsBar(); updateTtsMediaSession();
      ttsAnnounce('已暫停');
      return;
    }
    ttsUnlock();
    ttsRt.playing = true; ttsRt.error = null;
    const it = ttsRt.items[ttsRt.pos];
    const atEnd = ttsNextPlayable(ttsRt.pos + 1, 1) < 0 && a.ended;
    if (it && a.dataset.ttsSha === it.sha && a.src && !a.ended && a.currentTime > 0) {
      a.playbackRate = ttsRate();
      a.play().catch(() => {});
      renderTtsBar(); updateTtsMediaSession();
    } else ttsPlayAt(atEnd ? ttsNextPlayable(ttsRt.endIndex >= 0 ? 0 : ttsRt.pos, 1) : Math.max(0, ttsRt.pos));
  }

  /**
   * 上一句／下一句：一律從那一句開始播（暫停中或已讀完也是），否則只會悄悄移動位置，
   * 使用者以為按鈕沒有作用。解鎖要在第一個 await 之前（仍在點擊的同步呼叫內）。
   */
  async function ttsStep(dir) {
    if (!ttsRt.active) return;
    ttsUnlock();
    let k = ttsNextPlayable(ttsRt.pos + dir, dir);
    if (k < 0 && dir > 0 && await ttsLoadMore()) k = ttsNextPlayable(ttsRt.pos + 1, 1);
    if (k < 0) {
      const msg = dir > 0 ? '已經是最後一句' : '已經是第一句';
      ttsAnnounce(msg); showToast(msg, 'info', 1500);
      return;
    }
    ttsRt.userScrollAt = 0;
    ttsRt.playing = true; ttsRt.error = null;
    try { ttsRt.audio && ttsRt.audio.pause(); } catch (_) {}
    ttsPlayAt(k);
  }

  function ttsStop() {
    if (ttsRt.active) { ttsFlushListen(); if (ttsRt.playing) ttsTrack('end', { key: 'stopped' }); }
    ttsBumpToken();
    clearTimeout(ttsRt.gapTimer);
    if (ttsRt.audio) { try { ttsRt.audio.pause(); ttsRt.audio.dataset.ttsSha = ''; ttsRt.audio.removeAttribute('src'); ttsRt.audio.load(); } catch (_) {} }
    ttsRt.unlocked = false;
    ttsRt.active = false; ttsRt.playing = false; ttsRt.waiting = false; ttsRt.items = []; ttsRt.pos = -1;
    closeTtsChant();
    ttsRt.sleep = null; clearTimeout(ttsRt.sleepTimer);
    document.body.classList.remove('tts-active');
    setTtsPanelOpen(false);
    ttsClearPaint();
    renderTtsBar();
    if ('mediaSession' in navigator) { try { navigator.mediaSession.metadata = null; navigator.mediaSession.playbackState = 'none'; } catch (_) {} }
  }

  /** 從「登入後繼續」登入成功：重新取得朗讀權限，從停下的那一句接著讀。 */
  async function ttsResumeAfterLogin() {
    await refreshTtsStatus(true);
    if (!ttsRt.active || !ttsRt.error || ttsRt.error.kind !== 'login') return;
    ttsRt.error = null; ttsRt.playing = true;
    ttsPlayAt(Math.max(0, ttsRt.pos));
  }

  function ttsSetRate(rate) {
    const p = ttsPrefs();
    const P = ttsRt.passage;
    if (P && TTS_RATES.includes(P.rate)) { // 播離線段落時改的是這段的語速（下次播放也用它），不動一般朗讀的設定
      P.rate = TTS_RATES.includes(rate) ? rate : 1;
      ttsPassageUpdate(P.id, { rate: P.rate });
    } else {
      p.rate = TTS_RATES.includes(rate) ? rate : 1;
      saveTtsPrefs();
    }
    if (ttsRt.audio) ttsRt.audio.playbackRate = ttsRate();
    renderTtsBar();
    ttsAnnounce(`語速 ${ttsRate()} 倍`);
  }

  function ttsNudgeRate(dir) {
    const cur = ttsRate();
    let i = TTS_RATES.findIndex(r => r >= cur - 0.001);
    if (i < 0) i = TTS_RATES.indexOf(1);
    ttsSetRate(TTS_RATES[Math.max(0, Math.min(TTS_RATES.length - 1, i + dir))]);
  }

  /** 換音色：已播到的位置不變，從目前這一句用新音色接著讀。 */
  async function ttsSetVoice(id) {
    const p = ttsPrefs();
    if (!ttsVoices().some(v => v.id === id)) return;
    if (ttsRt.active && p.voice !== id) ttsTrack('feature', { key: 'voice-switch' });
    p.voice = id;
    const path = ttsRt.path || state.currentFile;
    if (path && p.byPath[path]) p.byPath[path] = id; // 這部經固定音色時，換音色就是換固定的那一個
    if (ttsRt.passage) ttsRt.passage.voice = id; // 播離線段落時臨時換音色（要連網生成；段落存的音檔不變）
    saveTtsPrefs();
    const v = ttsVoice();
    ttsAnnounce(`${v.name}，${ttsRate()} 倍`);
    renderTtsBar();
    if (!ttsRt.active || ttsRt.pos < 0) return;
    const token = ttsBumpToken(); // 丟掉舊音色還在路上的回應，伺服器也撤掉舊音色排隊中的預取
    clearTimeout(ttsRt.gapTimer);
    try { ttsRt.audio && ttsRt.audio.pause(); } catch (_) {}
    const cur = ttsRt.items[ttsRt.pos];
    try {
      // 句子的 sha 與快取狀態跟著音色走：依目前的範圍重新要一次
      if (ttsRt.endIndex >= 0) { for (const it of ttsRt.items) { it.cached = false; delete it.sha; delete it.warmed; } }
      else {
        const d = await ttsApi(ttsDocUrl(ttsRt.path, `&line=${cur.line}`));
        if (token !== ttsRt.token) return;
        ttsRt.items = d.sentences.slice();
        ttsRt.chapter = { i: d.chapter.i, count: d.chapter.count, more: d.more, nextOffset: d.to - d.chapter.from, title: d.chapter.title };
        const k = ttsRt.items.findIndex(it => it.i === cur.i);
        ttsRt.pos = k >= 0 ? k : Math.max(0, ttsNextPlayable(0, 1));
        if (ttsRt.sectionStart !== undefined) ttsRt.sectionStart = ttsRt.items.findIndex(it => it.i === ttsRt.sectionStartUnit);
      }
      if (ttsRt.endIndex >= 0) { // 選取朗讀：重新向伺服器問各句在新音色下的 sha
        const got = await ttsEnsure([ttsRt.items[ttsRt.pos]], 'now');
        if (token !== ttsRt.token) return;
        if (got.get(ttsRt.items[ttsRt.pos]) !== 'ready') return ttsFail('這一句生成失敗', 'failed');
      }
      ttsPlayAt(ttsRt.pos);
    } catch (err) { if (token === ttsRt.token) ttsFail(`無法切換音色：${err.message}`, 'failed'); }
  }

  // ── 入口 ──
  /** 沒有選取時：從畫面上第一個可見的行開始（盲人最常用的入口）。 */
  /** 畫面上第一個看得到的行號。 */
  function ttsVisibleLine() {
    const body = $('markdownBody'); const scroller = $('content');
    if (!body) return 1;
    const top = scroller ? scroller.getBoundingClientRect().top + 4 : 0;
    for (const el of body.querySelectorAll('.line-anchor[data-line]')) {
      const r = (el.parentElement || el).getBoundingClientRect();
      if (r.bottom > top) return parseInt(el.getAttribute('data-line'), 10) || 1;
    }
    return 1;
  }

  function ttsStartFromVisible() {
    if (!$('markdownBody') || !state.currentFile) return;
    return ttsStartFromLine(ttsVisibleLine(), false);
  }

  /** 朗讀本節（從選單）：畫面上第一行所在的那一節，從它的標題讀到下一個同級標題。沒有標題就從目前位置讀。 */
  function ttsStartSectionHere() {
    const body = $('markdownBody');
    if (!body || !state.currentFile) return;
    const line = ttsVisibleLine();
    let head = 0;
    for (const h of body.querySelectorAll('h1, h2, h3, h4, h5, h6')) {
      const l = ttsHeadingLine(h);
      if (l && l <= line) head = l; else if (l > line) break;
    }
    return head ? ttsStartFromLine(head, true) : ttsStartFromLine(line, false);
  }

  /** 朗讀本句：有選取就只讀選取的句子；沒有就讀畫面上第一句。讀完就停，不往下接。 */
  function ttsStartOneSentence(range) {
    if (range) return ttsStartFromSelection(range, { only: true });
    if (!$('markdownBody') || !state.currentFile) return;
    return ttsStartFromLine(ttsVisibleLine(), false, { one: true });
  }

  // ── 右上角的朗讀選單（menu button）──
  // 開選單時先把內文裡的選取存起來：點選單時有些瀏覽器會清掉選取，「朗讀本句」要用。
  function ttsSelectionRangeInBody() {
    const sel = window.getSelection(); const body = $('markdownBody');
    if (!sel || sel.isCollapsed || !sel.rangeCount || !body) return null;
    const r = sel.getRangeAt(0);
    return body.contains(r.commonAncestorContainer) && sel.toString().trim() ? r.cloneRange() : null;
  }

  // 收起的「更多…」裡的項目不算（方向鍵只在看得到的項目間移動）
  function ttsMenuItems() { return [...$('ttsStartMenu').querySelectorAll('.tts-menu-item:not([hidden])')].filter(it => !it.closest('.tts-menu-more[hidden]')); }

  /** 朗讀選單第一層只留常用的三種讀法，其餘收在「更多…」（UX 第 10 項）。 */
  function setTtsMenuMore(open, focusFirst) {
    const more = $('ttsMenuMore');
    const btn = $('ttsStartMenu')?.querySelector('[data-tts-act="more"]');
    if (!more || !btn) return;
    more.hidden = !open;
    btn.setAttribute('aria-expanded', open ? 'true' : 'false');
    if (open && focusFirst) {
      const first = [...more.querySelectorAll('.tts-menu-item:not([hidden])')][0];
      if (first) first.focus();
    }
  }

  function openTtsStartMenu(focusLast) {
    const menu = $('ttsStartMenu'); const btn = $('ttsStartBtn');
    if (!menu || !btn) return;
    ttsRt.menuRange = ttsSelectionRangeInBody();
    const toggle = menu.querySelector('[data-tts-act="toggle"]');
    toggle.hidden = !ttsRt.active;
    $('ttsMenuToggleText').textContent = ttsRt.playing ? '暫停朗讀' : '繼續朗讀';
    $('ttsMenuNext').setAttribute('aria-checked', ttsPrefs().continueNext ? 'true' : 'false');
    syncTtsMenuSleep();
    $('ttsMenuSentenceSub').textContent = ttsRt.menuRange ? '只讀選取的句子，讀完就停' : '只讀畫面上第一句，讀完就停';
    // 有選取文字時「朗讀本句」是要讀選取的那句：直接展開「更多…」讓它看得到
    setTtsMenuMore(!!ttsRt.menuRange, false);
    const rs = menu.querySelector('[data-tts-act="resume"]');
    const rr = !ttsRt.active && state.currentFile ? ttsResumeOf(state.currentFile) : null;
    rs.hidden = !rr;
    if (rr) $('ttsMenuResumeSub').textContent = `從「${rr.text || ''}」開始・${ttsAgo(rr.at)}`;
    cancelLeave(menu);
    menu.hidden = false;
    btn.setAttribute('aria-expanded', 'true');
    placeUnder(btn, menu);
    const items = ttsMenuItems();
    (focusLast ? items[items.length - 1] : items[0]).focus();
  }

  function ttsAgo(at) {
    const m = Math.round((Date.now() - (at || 0)) / 60000);
    if (m < 1) return '剛才'; if (m < 60) return `${m} 分鐘前`;
    const h = Math.round(m / 60); if (h < 24) return `${h} 小時前`;
    return `${Math.round(h / 24)} 天前`;
  }

  function ttsSleepValue() {
    if (!ttsRt.sleep) return '';
    if (ttsRt.sleep.section) return 'section';
    const sl = $('ttsSleep'); return sl && sl.value ? sl.value : '';
  }
  function syncTtsMenuSleep() {
    const v = ttsSleepValue();
    $('ttsStartMenu').querySelectorAll('[data-tts-act="sleep"]').forEach(b => b.setAttribute('aria-checked', b.dataset.sleep === v ? 'true' : 'false'));
  }

  function closeTtsStartMenu(refocus) {
    const menu = $('ttsStartMenu'); const btn = $('ttsStartBtn');
    if (!menu || menu.hidden || isLeaving(menu)) return;
    animateOut(menu, () => { menu.hidden = true; });
    btn.setAttribute('aria-expanded', 'false');
    if (refocus) btn.focus();
  }

  async function runTtsMenuAction(act, item) {
    // 勾選類的項目：改設定、選單不關（像系統選單的勾選項）
    if (act === 'next') {
      const p = ttsPrefs(); p.continueNext = !p.continueNext; saveTtsPrefs();
      if (p.continueNext) ttsTrack('feature', { key: 'continue-next' });
      item.setAttribute('aria-checked', p.continueNext ? 'true' : 'false');
      const c = $('settingTtsContinue'); if (c) c.checked = p.continueNext;
      ttsAnnounce(p.continueNext ? '讀完會接著讀下一篇' : '讀完這一篇就停');
      return;
    }
    if (act === 'more') {
      setTtsMenuMore($('ttsMenuMore').hidden, true);
      return;
    }
    if (act === 'sleep') {
      const v = item.dataset.sleep;
      const sl = $('ttsSleep'); if (sl) sl.value = v;
      ttsSetSleep(v); syncTtsMenuSleep();
      return;
    }
    const range = ttsRt.menuRange; ttsRt.menuRange = null;
    closeTtsStartMenu(act === 'toggle');
    if (act === 'toggle') return ttsTogglePlay();
    if (['here', 'section', 'sentence', 'top'].includes(act)) ttsSetStartMode(act);
    // 選單收起後焦點不能掉到 body（VoiceOver 會跳回頁首、播放列又在頁尾）：開始朗讀後移到播放列的暫停鍵
    if (act === 'here') return ttsFocusPlayerAfter(ttsStartFromVisible());
    if (act === 'section') return ttsFocusPlayerAfter(ttsStartSectionHere());
    if (act === 'sentence') return ttsFocusPlayerAfter(ttsStartOneSentence(range));
    if (act === 'top') return ttsFocusPlayerAfter(ttsStartFromLine(1, false));
    if (act === 'resume') return ttsFocusPlayerAfter(ttsStartResume());
    if (act === 'listen') return openListenView(true);
    if (act === 'chant') { if (!ttsRt.active) { ttsSetStartMode('chant'); await ttsStartFromVisible(); } return openTtsChant(); }
    if (act === 'panel') {
      if (!ttsRt.active) { const p = ttsStartFromVisible(); ttsTogglePlayAfter(p); }
      setTtsPanelOpen(true);
      const b = $('ttsExpandBtn'); if (b) b.focus();
    }
  }

  /**
   * 開始朗讀後把焦點交給播放列的播放／暫停鍵（播放列沒出現就回喇叭鈕），並播報開始了哪一篇。
   * 給從選單、聽經目錄等「按了之後按鈕本身消失」的入口用（VoiceOver 審計 2026-12-18 S1）。
   */
  function ttsFocusPlayer(announce) {
    const bar = $('ttsBar'); const play = $('ttsPlayBtn'); const btn = $('ttsStartBtn');
    const target = bar && !bar.hidden && play ? play : btn;
    if (target) { try { target.focus({ preventScroll: true }); } catch (_) { target.focus(); } }
    if (announce && ttsRt.active) {
      const t = $('ttsTitle'); const name = t ? t.textContent.trim() : '';
      ttsAnnounce(`開始朗讀${name ? ` ${name}` : ''}`);
    }
  }
  function ttsFocusPlayerAfter(p) {
    return Promise.resolve(p).then((r) => { ttsFocusPlayer(true); return r; });
  }

  /** 「播放面板與設定」在還沒開始朗讀時：開播放列但先不出聲（使用者在面板裡調好再按播放）。 */
  function ttsTogglePlayAfter(p) {
    Promise.resolve(p).then(() => { if (ttsRt.active && ttsRt.playing) ttsTogglePlay(); });
  }

  function setupTtsStartMenu() {
    const btn = $('ttsStartBtn'); const menu = $('ttsStartMenu');
    if (!btn || !menu) return;
    btn.addEventListener('pointerdown', () => { ttsRt.menuRange = ttsSelectionRangeInBody(); });
    btn.addEventListener('click', () => { hideTtsHint(true); if (menu.hidden || isLeaving(menu)) { const keep = ttsRt.menuRange; openTtsStartMenu(false); ttsRt.menuRange = ttsRt.menuRange || keep; } else closeTtsStartMenu(true); });
    btn.addEventListener('keydown', (e) => {
      if (e.key === 'ArrowDown' || e.key === 'ArrowUp') { e.preventDefault(); openTtsStartMenu(e.key === 'ArrowUp'); }
    });
    menu.addEventListener('click', (e) => { const it = e.target.closest('.tts-menu-item'); if (it) runTtsMenuAction(it.dataset.ttsAct, it); });
    menu.addEventListener('keydown', (e) => {
      const items = ttsMenuItems(); const i = items.indexOf(document.activeElement);
      if (e.key === 'ArrowDown') { e.preventDefault(); items[(i + 1) % items.length].focus(); }
      else if (e.key === 'ArrowUp') { e.preventDefault(); items[(i - 1 + items.length) % items.length].focus(); }
      else if (e.key === 'Home') { e.preventDefault(); items[0].focus(); }
      else if (e.key === 'End') { e.preventDefault(); items[items.length - 1].focus(); }
      else if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); closeTtsStartMenu(true); }
      else if (e.key === 'Tab') closeTtsStartMenu(false);
    });
    document.addEventListener('pointerdown', (e) => { if (!menu.hidden && !isLeaving(menu) && !menu.contains(e.target) && !btn.contains(e.target)) closeTtsStartMenu(false); }, true);
    window.addEventListener('resize', () => closeTtsStartMenu(false));
  }

  function ttsHeadingLine(h) {
    if (!h || !h.querySelector) return 0;
    const a = h.querySelector('.line-anchor[data-line]');
    return a ? parseInt(a.getAttribute('data-line'), 10) : 0;
  }

  /**
   * 每個標題放一顆可聚焦的「朗讀本節」按鈕（只有圖示，沒有文字節點：不影響劃線與大綱）。
   * 按鈕放在標題「前面」當兄弟元素、浮動靠右對齊標題第一行：
   *   - 不另佔一行（標題文字繞著它排）；
   *   - 不在標題裡面，VoiceOver 標題轉盤的名稱保持乾淨；往前滑一下就是「朗讀本節：標題」。
   */
  function decorateTtsHeadings() {
    const body = $('markdownBody');
    if (!body || !ttsEnabled() || isHtmlPage(state.currentFile)) return;
    for (const h of body.querySelectorAll('h1, h2, h3, h4, h5, h6')) {
      const prev = h.previousElementSibling;
      if ((prev && prev.classList.contains('tts-head-btn')) || !ttsHeadingLine(h)) continue;
      const b = document.createElement('button');
      b.type = 'button'; b.className = 'tts-head-btn';
      const name = (h.textContent || '').replace(/\s+/g, ' ').trim().slice(0, 60);
      b.setAttribute('aria-label', `朗讀本節：${name}`);
      b.title = '朗讀本節';
      b.innerHTML = TTS_ICON.speakTight;
      h.before(b);
    }
    alignTtsHeadButtons();
  }

  /** 浮動按鈕的上緣對齊標題第一行的中線（標題的上邊距、字級、行高都會影響，所以用量的）。 */
  function alignTtsHeadButtons() {
    const body = $('markdownBody');
    if (!body) return;
    for (const b of body.querySelectorAll('.tts-head-btn')) {
      const h = b.nextElementSibling;
      if (!h || !/^H[1-6]$/.test(h.tagName)) { b.remove(); continue; }
      const br = b.getBoundingClientRect();
      if (!br.height) continue; // 沒顯示（未啟用、列印、隱藏分頁）
      const cs = getComputedStyle(h);
      const fs = parseFloat(cs.fontSize) || 16;
      const lh = parseFloat(cs.lineHeight) || fs * 1.4;
      const firstLineMid = h.getBoundingClientRect().top + (parseFloat(cs.paddingTop) || 0) + (parseFloat(cs.borderTopWidth) || 0) + lh / 2;
      const cur = parseFloat(b.style.marginTop) || 0;
      const want = Math.round(cur + firstLineMid - (br.top + br.height / 2));
      if (Math.abs(want - cur) >= 1) b.style.marginTop = `${want}px`;
    }
  }

  // ── 跟讀高亮與捲動 ──
  function ttsLineSpan(idx, line, endLine) {
    const ls = idx.lineStarts;
    let lo = 0, hi = ls.length - 1, at = -1;
    while (lo <= hi) { const mid = (lo + hi) >> 1; if (ls[mid].line >= line) { at = mid; hi = mid - 1; } else lo = mid + 1; }
    if (at < 0 || ls[at].line > endLine) return null;
    let e = at;
    while (e + 1 < ls.length && ls[e + 1].line <= endLine) e++;
    return [ls[at].pos, e + 1 < ls.length ? ls[e + 1].pos : idx.text.length, ls[at].line === line];
  }

  /** 句子在畫面文字裡的位置 [s, e)。以「去掉空白後的字」比對，找不到就退回整行。 */
  function ttsLocate(idx, it) {
    const span = ttsLineSpan(idx, it.line, it.endLine);
    if (!span) return null;
    const seg = idx.text.slice(span[0], span[1]);
    const chars = []; const at = [];
    for (let i = 0; i < seg.length; i++) { const c = seg[i]; if (!/[\s　]/.test(c)) { chars.push(c); at.push(i); } }
    const hay = chars.join('');
    const needle = it.text.replace(/[\s　]/g, '');
    if (needle) {
      let best = -1; let from = 0; let hit;
      while ((hit = hay.indexOf(needle, from)) >= 0) { // 同一行有重複的句子時取最接近預期位置的
        if (best < 0 || Math.abs(hit - it.a) < Math.abs(best - it.a)) best = hit;
        from = hit + 1;
      }
      if (best >= 0) return [span[0] + at[best], span[0] + at[best + needle.length - 1] + 1];
    }
    let s = 0, e = seg.length;
    while (s < e && /[\s　]/.test(seg[s])) s++;
    while (e > s && /[\s　]/.test(seg[e - 1])) e--;
    return e > s ? [span[0] + s, span[0] + e] : null;
  }

  const ttsHl = {};
  function ttsSetHighlight(name, ranges) {
    if (!hlSupported()) return;
    let h = ttsHl[name];
    if (!h) { h = ttsHl[name] = new Highlight(); h.priority = 1; }
    h.clear();
    for (const r of ranges) h.add(r);
    if (ranges.length) { if (CSS.highlights.get(name) !== h) CSS.highlights.set(name, h); }
    else CSS.highlights.delete(name);
  }

  function ttsClearPaint() {
    ttsRt.lastRange = null;
    ttsSetHighlight('mdw-tts-current', []); ttsSetHighlight('mdw-tts-padded', []);
    document.querySelectorAll('.tts-line-current').forEach(el => el.classList.remove('tts-line-current'));
    nudgeHighlightRepaint();
  }

  /** 右上角的朗讀鍵只在開著經文時出現；經文區塊標上語言，讓 VoiceOver 選對中文語音。 */
  function syncTtsEntry() {
    const canRead = !!state.currentFile && !isHtmlPage(state.currentFile);
    document.body.classList.toggle('tts-has-file', canRead);
    const lang = isHansDisplay() ? 'zh-Hans' : 'zh-Hant';
    const body = $('markdownBody'); if (body && body.lang !== lang) body.lang = lang;
    const chant = $('ttsChantCurrent'); if (chant && chant.lang !== lang) chant.lang = lang;
    if (ttsRt.active) renderTtsBar(); else syncTtsStartBtn();
    if (canRead && ttsEnabled()) setTimeout(maybeShowTtsHint, 1200);
  }

  function ttsScheduleRepaint() {
    syncTtsEntry();
    if (!ttsEnabled()) return;
    clearTimeout(ttsRt.paintTimer);
    ttsRt.paintTimer = setTimeout(() => { decorateTtsHeadings(); decorateTtsToc(); if (ttsRt.active) ttsPaintCurrent(false); }, 160);
  }

  /** 畫出目前句（與補讀範圍）的高亮；follow＝換句時視情況捲到那裡。 */
  function ttsPaintCurrent(follow) {
    const body = $('markdownBody');
    const it = ttsRt.items[ttsRt.pos];
    if (!body || !it || state.currentFile !== ttsRt.path) { ttsClearPaint(); renderTtsBar(); return; }
    const idx = buildHighlightTextIndex(body);
    const loc = ttsLocate(idx, it);
    const range = loc ? hlRangeOf(idx, loc[0], loc[1]) : null;
    document.querySelectorAll('.tts-line-current').forEach(el => el.classList.remove('tts-line-current'));
    if (!range) {
      ttsRt.lastRange = null; ttsSetHighlight('mdw-tts-current', []);
      // 大檔只載入了一部分：跟讀時把那一段捲進來（載入後由 MutationObserver 重畫）
      if (follow && ttsShouldFollow() && typeof scrollToLine === 'function') scrollToLine(it.line);
      renderTtsBar();
      return;
    }
    ttsRt.lastRange = range;
    if (hlSupported()) {
      ttsSetHighlight('mdw-tts-current', [range]);
      // 選取朗讀時，補讀的句子用較淡的底色，讓讀者看得出哪些不是自己選的
      const padded = [];
      if (ttsRt.endIndex >= 0 && ttsRt.selFrom >= 0) {
        for (const o of ttsRt.items) {
          if (o === it || !ttsPlayable(o) || (o.i >= ttsRt.selFrom && o.i <= ttsRt.selTo)) continue;
          const l2 = ttsLocate(idx, o); const r2 = l2 ? hlRangeOf(idx, l2[0], l2[1]) : null;
          if (r2) padded.push(r2);
        }
      }
      ttsSetHighlight('mdw-tts-padded', padded);
      nudgeHighlightRepaint();
    } else { // 不支援 Custom Highlight：在那一行的區塊加 class
      const el = range.startContainer.nodeType === 1 ? range.startContainer : range.startContainer.parentElement;
      const block = el && el.closest('p, li, h1, h2, h3, h4, h5, h6, blockquote, td, th, pre');
      if (block) block.classList.add('tts-line-current');
    }
    if (follow && ttsShouldFollow()) ttsScrollToRange(range);
    if (follow && ttsPrefs().focusFollow && !ttsChantOpen()) ttsMoveFocusTo(range);
    renderTtsBar();
  }

  /** 偏好開啟時：把焦點移到目前句子所在的段落（不捲動；捲動交給跟讀捲動）。 */
  function ttsMoveFocusTo(range) {
    const el = range.startContainer.nodeType === 1 ? range.startContainer : range.startContainer.parentElement;
    const block = el && el.closest('p, li, h1, h2, h3, h4, h5, h6, blockquote, td, th, pre');
    if (!block || document.activeElement === block) return;
    if (!block.hasAttribute('tabindex')) { block.setAttribute('tabindex', '-1'); block.classList.add('tts-focus-target'); }
    try { block.focus({ preventScroll: true }); } catch (_) {}
  }

  function ttsShouldFollow() {
    return ttsPrefs().follow && Date.now() - ttsRt.userScrollAt > TTS_USER_SCROLL_MS;
  }

  function ttsRangeVisible(range) {
    const scroller = $('content');
    if (!scroller || !range) return true;
    const r = range.getBoundingClientRect(); const c = scroller.getBoundingClientRect();
    const bar = $('ttsBar'); const barH = bar && !bar.hidden ? bar.offsetHeight : 0;
    return r.top >= c.top + 8 && r.bottom <= c.bottom - barH - 8;
  }

  function ttsScrollToRange(range) {
    const scroller = $('content');
    if (!scroller || !range) return;
    const r = range.getBoundingClientRect(); const c = scroller.getBoundingClientRect();
    if (!r.height) return;
    const bar = $('ttsBar'); const barH = bar && !bar.hidden ? bar.offsetHeight : 0;
    const viewH = c.height - barH;
    // 還在視窗中段就不動，免得每一句都捲
    if (r.top >= c.top + viewH * 0.12 && r.bottom <= c.top + viewH * 0.72) return;
    const reduce = window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    ttsRt.autoScrollAt = Date.now();
    scroller.scrollTo({ top: scroller.scrollTop + (r.top - c.top) - viewH * 0.3, behavior: reduce ? 'auto' : 'smooth' });
  }

  /** 回到朗讀位置：不在同一篇就先開那一篇。 */
  function ttsBackToPosition() {
    const it = ttsRt.items[ttsRt.pos];
    if (!it) return;
    ttsRt.userScrollAt = 0;
    if (state.currentFile !== ttsRt.path) { openFile(ttsRt.path, it.line); return; }
    if (ttsRt.lastRange) ttsScrollToRange(ttsRt.lastRange);
    else if (typeof scrollToLine === 'function') scrollToLine(it.line);
    renderTtsBar();
  }

  // ── Media Session：鎖定畫面、控制中心、耳機、媒體鍵 ──
  function updateTtsMediaSession() {
    // 對讀時兩邊都能朗讀，但一次只有一邊出聲（split-view.js）
    if (ttsRt.playing && window.mdwSplit) window.mdwSplit.onTtsPlay();
    if (!('mediaSession' in navigator) || !ttsRt.active) return;
    const ms = navigator.mediaSession;
    const it = ttsRt.items[ttsRt.pos];
    try {
      if (typeof MediaMetadata === 'function') {
        const v = ttsVoice();
        ms.metadata = new MediaMetadata({
          title: ttsRt.title,
          artist: (ttsRt.chapter && ttsRt.chapter.title) || (it ? it.text.slice(0, 40) : ''),
          album: `${state.siteName || 'mdWebview'}${v ? ` · ${v.name}` : ''}`,
          artwork: [{ src: '/icon-192.png', sizes: '192x192', type: 'image/png' }, { src: '/icon-512.png', sizes: '512x512', type: 'image/png' }]
        });
      }
      ms.playbackState = ttsRt.playing ? 'playing' : 'paused';
      if (!ttsRt.msBound) {
        ttsRt.msBound = true;
        const bind = (name, fn) => { try { ms.setActionHandler(name, fn); } catch (_) {} };
        bind('play', () => { if (!ttsRt.playing) ttsTogglePlay(); });
        bind('pause', () => { if (ttsRt.playing) ttsTogglePlay(); });
        bind('previoustrack', () => ttsStep(-1));
        bind('nexttrack', () => ttsStep(1));
        bind('stop', () => ttsStop());
      }
    } catch (_) {}
  }

  // ── 播放列 ──
  /**
   * 估算剩下多久：已載入的句子用實際字數（已生成的用實際長度），還沒載入的章用章節表的字數。
   * 有終點（選取、本節、聽經的品）時只算到終點。回傳毫秒（已除以語速），算不出來回傳 0。
   */
  function ttsRemainingMs() {
    const pos = Math.max(0, ttsRt.pos);
    let last = ttsRt.endIndex >= 0 ? ttsRt.endIndex : ttsRt.items.length - 1;
    const bounded = ttsRt.endIndex >= 0 || ttsRt.stopLevel !== null || !!ttsRt.stopLine;
    let ms = 0; let loadedInChapter = 0;
    const curCh = ttsRt.chapter ? ttsRt.chapter.i : -1;
    for (let k = 0; k <= last; k++) {
      const o = ttsRt.items[k];
      if (!ttsPlayable(o)) continue;
      if (ttsRt.stopLevel !== null && ttsRt.sectionStart !== undefined && k > ttsRt.sectionStart && o.kind === 'heading' && (o.level || 7) <= ttsRt.stopLevel) break;
      if (ttsRt.stopLine && o.line >= ttsRt.stopLine) break;
      const c = ttsItemChars(o);
      if (k >= pos) ms += o.ms || c * TTS_MS_PER_CHAR_EST;
      if (ttsRt.chapters && ttsRt.chapters[curCh] && o.line >= ttsRt.chapters[curCh].line) loadedInChapter += c;
    }
    if (!bounded && ttsRt.chapters && curCh >= 0) {
      const chs = ttsRt.chapters;
      if (ttsRt.chapter.more && chs[curCh]) ms += Math.max(0, chs[curCh].chars - loadedInChapter) * TTS_MS_PER_CHAR_EST;
      for (let i = curCh + 1; i < chs.length; i++) ms += (chs[i].chars || 0) * TTS_MS_PER_CHAR_EST;
    } else if (!bounded && ttsCounts().open) return 0;
    return ms / (ttsRate() || 1);
  }
  function ttsFmtRemain(ms) {
    if (!ms) return '';
    const m = Math.round(ms / 60000);
    if (m < 1) return '不到 1 分鐘';
    if (m < 60) return `約剩 ${m} 分鐘`;
    return `約剩 ${Math.floor(m / 60)} 小時${m % 60 ? ` ${m % 60} 分` : ''}`;
  }

  function ttsCounts() {
    let n = 0, m = 0;
    let last = ttsRt.endIndex >= 0 ? ttsRt.endIndex : ttsRt.items.length - 1;
    let sectionEnded = false;
    if (ttsRt.stopLevel !== null && ttsRt.sectionStart !== undefined) { // 朗讀本節：只算到下一個同級或更高級的標題
      for (let k = ttsRt.sectionStart + 1; k <= last; k++) {
        const o = ttsRt.items[k];
        if (o.kind === 'heading' && (o.level || 7) <= ttsRt.stopLevel) { last = k - 1; sectionEnded = true; break; }
      }
    }
    if (ttsRt.stopLine) { // 聽經目錄：只算到停止的那一行之前
      for (let k = 0; k <= last; k++) if (ttsRt.items[k].line >= ttsRt.stopLine) { last = k - 1; sectionEnded = true; break; }
    }
    for (let k = 0; k <= last; k++) {
      if (!ttsPlayable(ttsRt.items[k])) continue;
      m++; if (k <= ttsRt.pos) n++;
    }
    return { n, m, open: !sectionEnded && ttsRt.endIndex < 0 && !!ttsRt.chapter && (ttsRt.chapter.more || ttsRt.chapter.i + 1 < ttsRt.chapter.count) };
  }

  /** 音色卡片：原生 radio（VoiceOver 讀得出「第 2 個，共 3 個」），有試聽檔的另附試聽鈕。 */
  function renderTtsVoiceOptions() {
    const box = $('ttsVoiceCards');
    if (!box) return;
    const list = ttsVoices(); const cur = ttsVoice();
    box.innerHTML = list.map(v => `
      <div class="tts-voice-card">
        <label title="${escHtml(v.name)}"><input type="radio" name="ttsVoice" value="${escHtml(v.id)}" ${cur && cur.id === v.id ? 'checked' : ''}>
          <span class="tts-voice-dot" aria-hidden="true"></span><span class="tts-voice-text"><span class="tts-voice-name">${escHtml(v.name)}</span>${v.tags && v.tags.length ? `<span class="tts-voice-tags">${escHtml(v.tags.join('・'))}</span>` : ''}</span></label>
        ${v.sample ? `<button type="button" class="tts-voice-sample" data-sample="${escHtml(v.sample)}" aria-label="試聽${escHtml(v.name)}">${TTS_ICON.play}</button>` : ''}
      </div>`).join('');
  }

  function syncTtsVoiceCards() {
    const cur = ttsVoice();
    document.querySelectorAll('#ttsVoiceCards input[name="ttsVoice"]').forEach(r => { r.checked = !!cur && r.value === cur.id; });
    const pin = $('ttsPinVoice'); const path = ttsRt.path || state.currentFile;
    if (pin) { pin.checked = !!(path && ttsPrefs().byPath[path]); pin.disabled = !path; }
  }

  /** 試聽音色：另用一個 Audio，播完不影響朗讀；朗讀中會先暫停。 */
  function ttsPlaySample(url) {
    if (ttsRt.playing) ttsTogglePlay();
    if (!ttsRt.sampleAudio) ttsRt.sampleAudio = new Audio();
    ttsRt.sampleAudio.src = url;
    ttsRt.sampleAudio.play().catch((err) => {
      if (err && err.name === 'AbortError') return; // 又點了別的音色
      log.warn('試聽播放失敗', err);
      showToast(err && err.name === 'NotAllowedError' ? '瀏覽器擋下了播放，請再按一次' : '試聽音檔播放失敗，請稍後再試', err && err.name === 'NotAllowedError' ? 'info' : 'error');
    });
  }

  /**
   * 聽經時把正在念的這句劃線（UI/UX 報告第 9 項）：用跟讀高亮的範圍建一處黃色劃線，
   * 隔天就會出現在首頁「今日複習」。同一句只劃一次；畫面不在朗讀的那一篇時不劃。
   */
  function ttsMarkCurrent() {
    if (!ttsRt.active || !ttsRt.lastRange || state.currentFile !== ttsRt.path) {
      showToast('回到朗讀的那一篇，才能劃下正在念的句子', 'info');
      return;
    }
    const key = `${ttsRt.path}|${ttsRt.pos}`;
    if (ttsRt.markedKey === key) return;
    const id = createHighlightFromRange(ttsRt.lastRange.cloneRange(), 'y', { quiet: true });
    if (!id) return;
    ttsRt.markedKey = key;
    showToast('已劃下這句，之後會出現在首頁「今日複習」', 'success');
    ttsAnnounce('已劃線');
    renderTtsBar();
  }

  function renderTtsBar() {
    notifyTtsState();
    const bar = $('ttsBar');
    if (!bar) return;
    const skip = $('ttsSkipLink');
    bar.hidden = !ttsRt.active;
    if (skip) skip.hidden = !ttsRt.active;
    syncTtsStartBtn();
    if (!ttsRt.active) return;
    const it = ttsRt.items[ttsRt.pos]; const { n, m, open } = ttsCounts();
    const playBtn = $('ttsPlayBtn');
    playBtn.innerHTML = ttsRt.playing ? TTS_ICON.pause : TTS_ICON.play;
    playBtn.setAttribute('aria-label', ttsRt.playing ? '暫停' : '播放');
    playBtn.title = ttsKeyLabel(ttsRt.playing ? '暫停（Alt+R）' : '播放（Alt+R）');
    bar.classList.toggle('is-waiting', !!ttsRt.waiting && ttsRt.playing);
    bar.classList.toggle('is-error', !!ttsRt.error);
    $('ttsTitle').textContent = ttsRt.title;
    const pos = $('ttsPos');
    if (ttsRt.error) pos.textContent = ttsRt.error.msg;
    else if (ttsRt.retryNote && ttsRt.playing) pos.textContent = ttsRt.retryNote;
    else if (ttsRt.waiting && ttsRt.playing) pos.textContent = ttsRt.slowWait ? '朗讀服務暖機或忙碌中，請稍候（第一次約需 40 秒）…' : `第 ${n || 1} 句　生成中…`;
    else {
      const remain = ttsFmtRemain(ttsRemainingMs());
      // 總句數還沒算完（「57+」）時不顯示總數，改顯示剩下的時間
      pos.textContent = n ? `第 ${n}${open && remain ? '' : `／${m}${open ? '+' : ''}`} 句${remain ? `・${remain}` : ''}${ttsRt.sleep ? `　${ttsSleepText()}` : ''}` : '';
    }
    $('ttsProgressFill').style.width = m ? `${Math.round(n / m * 100)}%` : '0%';
    bar.style.setProperty('--tts-p', m ? `${Math.round(n / m * 100)}%` : '0%'); // 手機膠囊：播放鍵外圈的進度環
    renderTtsSubtitle(it);
    const regenBtn = $('ttsRegenBtn');
    if (regenBtn) {
      regenBtn.hidden = !ttsCanRegen(it);
      const busy = !!ttsRt.regenBusy;
      regenBtn.disabled = busy; regenBtn.setAttribute('aria-busy', busy ? 'true' : 'false');
      regenBtn.querySelector('span').textContent = busy ? '生成中…' : '重新生成';
    }
    const retry = $('ttsRetryBtn'); const skipBtn = $('ttsSkipBtn');
    const needLogin = !!ttsRt.error && ttsRt.error.kind === 'login';
    retry.hidden = !ttsRt.error || needLogin; skipBtn.hidden = !ttsRt.error || ttsRt.error.kind !== 'failed';
    $('ttsLoginBtn').hidden = !needLogin;
    // 讀誦圓滿：接著聽下一品／下一部、回聽經目錄
    const nx = !ttsRt.playing && ttsRt.ended ? ttsRt.afterListen : null;
    const nextBtn = $('ttsListenNextBtn'); const catBtn = $('ttsListenCatBtn');
    if (nextBtn) {
      nextBtn.hidden = !nx || !!nx.last;
      if (nx && !nx.last) { nextBtn.textContent = `接著聽${nx.label.replace(/^下一(品|部)：/, '')}`; nextBtn.setAttribute('aria-label', `接著聽${nx.label}`); nextBtn.title = nx.label; }
    }
    if (catBtn) catBtn.hidden = !nx;
    bar.classList.toggle('is-done-next', !!nx);
    const rate = ttsRate(); const v = ttsVoice();
    const rateBtn = $('ttsRateBtn');
    rateBtn.textContent = `${rate} 倍`; rateBtn.setAttribute('aria-label', `語速 ${rate} 倍，按一下調整`);
    const voiceBtn = $('ttsVoiceBtn');
    voiceBtn.textContent = v ? ttsVoiceShortName(v.name) : '音色'; voiceBtn.title = v ? v.name : ''; voiceBtn.setAttribute('aria-label', `音色：${v ? v.name : '未選擇'}，按一下更換`);
    const markBtn = $('ttsMarkBtn');
    if (markBtn) {
      const can = !!ttsRt.lastRange && state.currentFile === ttsRt.path && hlSupported();
      const done = can && ttsRt.markedKey === `${ttsRt.path}|${ttsRt.pos}`;
      markBtn.hidden = !can;
      markBtn.disabled = done;
      markBtn.textContent = done ? '已劃線' : '劃線';
      markBtn.title = ttsKeyLabel('把正在念的這句劃線（Alt+H），之後會出現在首頁「今日複習」');
      markBtn.setAttribute('aria-label', done ? '這句已劃線' : '把正在念的這句劃線');
    }
    const away = state.currentFile !== ttsRt.path || (!!ttsRt.lastRange && !ttsRangeVisible(ttsRt.lastRange)) || (!ttsRt.lastRange && !!it);
    $('ttsBackBtn').hidden = !away;
    // 面板
    const seek = $('ttsSeek');
    seek.max = String(Math.max(1, m)); seek.value = String(Math.max(1, n));
    const remainTxt = ttsFmtRemain(ttsRemainingMs());
    seek.setAttribute('aria-valuetext', `第 ${n} 句，共 ${m}${open ? ' 句以上' : ' 句'}${remainTxt ? `，${remainTxt}` : ''}`);
    seek.style.setProperty('--fill', m > 1 ? `${Math.round((Math.max(1, n) - 1) / (m - 1) * 100)}%` : '0%');
    $('ttsSeekNow').textContent = n ? `第 ${n} 句` : ''; // 剩餘時間只在播放列顯示，面板不重複
    const rs = $('ttsRate');
    rs.max = String(TTS_RATES.length - 1); rs.value = String(Math.max(0, TTS_RATES.findIndex(r => r >= rate - 0.001)));
    rs.setAttribute('aria-valuetext', `${rate} 倍`);
    rs.style.setProperty('--fill', `${Math.round(Number(rs.value) / Math.max(1, Number(rs.max)) * 100)}%`);
    $('ttsRateOut').textContent = `${rate} 倍`;
    document.querySelectorAll('#ttsRatePresets [data-rate]').forEach(b => b.setAttribute('aria-pressed', Math.abs(Number(b.dataset.rate) - rate) < 0.001 ? 'true' : 'false'));
    const sl = $('ttsSleep'); if (sl && document.activeElement !== sl) sl.value = !ttsRt.sleep ? '' : ttsRt.sleep.section ? 'section' : sl.value || '';
    if (!$('ttsPanel').hidden && !ttsRt.offlineBusy) renderTtsOffline();
    renderTtsChant();
    syncTtsVoiceCards();
    const notice = $('ttsNotice'); const f = ttsRt.flags;
    let msg = '';
    if (ttsRt.endIndex >= 0 && f) msg = f.incomplete ? '引文太長，只朗讀所選的句子（未完整補全）。' : f.padded ? '選取太短，已補讀前後文。' : f.extended ? '已延伸至完整句：較淡底色的是補讀的部分。' : '';
    notice.textContent = msg; notice.hidden = !msg;
  }

  /** 播放列字幕（桌面 B 版面）：正在念的句子；出錯時讓位給錯誤訊息。手機膠囊用 CSS 藏起，抽屜裡顯示。 */
  function renderTtsSubtitle(it) {
    const sub = $('ttsSubtitle'); if (!sub) return;
    const text = it && !ttsRt.error ? String(it.text || '') : '';
    if (sub.textContent !== text) {
      sub.textContent = text;
      sub.classList.remove('tts-fade'); void sub.offsetWidth; sub.classList.add('tts-fade');
    }
    sub.hidden = !text;
  }

  /** 播放列收合時的實際高度寫進 --tts-bar-h（字幕一行或兩行、手機膠囊都不同），讓內文留白與浮動按鈕跟著讓位。 */
  function watchTtsBarHeight() {
    const bar = $('ttsBar');
    if (!bar || typeof ResizeObserver !== 'function') return;
    const root = document.documentElement;
    const sync = () => {
      if (bar.hidden || bar.classList.contains('is-open')) return;
      const r = bar.getBoundingClientRect();
      const h = Math.round(window.innerHeight - r.top - (parseFloat(getComputedStyle(bar).paddingBottom) || 0));
      if (h > 0 && h < window.innerHeight / 2) root.style.setProperty('--tts-bar-h', `${h}px`);
    };
    new ResizeObserver(sync).observe(bar);
    window.addEventListener('resize', sync);
  }

  function setTtsPanelOpen(open) {
    const panel = $('ttsPanel'); const btn = $('ttsExpandBtn');
    if (!panel || !btn) return;
    if (open && panel.hidden) ttsTrack('feature', { key: 'panel' });
    panel.hidden = !open;
    btn.setAttribute('aria-expanded', open ? 'true' : 'false');
    btn.setAttribute('aria-label', open ? '收合朗讀設定' : '展開朗讀設定');
    const bar = $('ttsBar'); if (bar) bar.classList.toggle('is-open', open);
    if (open) requestAnimationFrame(ttsKeepCurrentAboveBar);
  }

  /** 面板展開後如果蓋住正在念的句子，把內文往上捲到播放列上方。 */
  function ttsKeepCurrentAboveBar() {
    const r = ttsRt.lastRange; const bar = $('ttsBar'); const scroller = $('content');
    if (!r || !bar || !scroller || bar.hidden || state.currentFile !== ttsRt.path) return;
    let rect; try { rect = r.getBoundingClientRect(); } catch (_) { return; }
    const top = bar.getBoundingClientRect().top;
    if (rect.bottom > top - 16) scroller.scrollBy({ top: rect.bottom - top + Math.min(120, top / 3), behavior: smoothBehavior() });
  }

  // ── 右上角：喇叭一按就開朗讀選單（第一項＝從這裡讀；朗讀中＝暫停／繼續）；Alt+R 仍可直接開始／暫停 ──
  const TTS_HINT_KEY = 'mdWebview-tts-hint-seen';
  function syncTtsStartBtn() {
    const b = $('ttsStartBtn'); if (!b) return;
    const st = !ttsRt.active ? '' : ttsRt.playing ? '（朗讀中）' : '（已暫停）';
    const label = `朗讀選單${st}`;
    if (b.getAttribute('aria-label') !== label) {
      b.setAttribute('aria-label', label);
      b.title = ttsKeyLabel(`朗讀${st}・Alt+R 直接${ttsRt.active ? (ttsRt.playing ? '暫停' : '繼續') : '從這裡讀'}`);
    }
    b.classList.toggle('is-playing', !!ttsRt.active && !!ttsRt.playing);
  }
  function setupTtsQuickEntry() {
    const hc = $('ttsHintClose'); if (hc) hc.addEventListener('click', () => hideTtsHint(true));
    // 播放中點一下內文的某一段：旁邊出現「從這段讀」
    const pill = $('ttsJumpPill');
    document.addEventListener('click', (e) => {
      if (!pill) return;
      if (e.target === pill) return;
      if (!pill.hidden) { pill.hidden = true; clearTimeout(ttsRt.jumpTimer); }
      if (!ttsRt.active || state.currentFile !== ttsRt.path) return;
      const body = $('markdownBody');
      if (!body || !body.contains(e.target) || e.target.closest('a, button, input, select, textarea, label, summary, sup, .tts-head-btn')) return;
      const sel = window.getSelection(); if (sel && !sel.isCollapsed) return;
      const block = e.target.closest('p, li, blockquote, h1, h2, h3, h4, h5, h6, td, dd, pre');
      if (!block || !body.contains(block)) return;
      const line = /^H[1-6]$/.test(block.tagName) ? ttsHeadingLine(block) : (() => { const a = block.querySelector('.line-anchor[data-line]'); return a ? parseInt(a.getAttribute('data-line'), 10) : 0; })();
      if (!line) return;
      pill.dataset.line = String(line);
      pill.hidden = false;
      const w = pill.offsetWidth || 90; const h = pill.offsetHeight || 36;
      // 寬螢幕：放在段落左邊的空白、對齊點的那一行，不蓋住經文；放不下（手機）才浮在點的位置上方
      const br = block.getBoundingClientRect(); const cont = $('content'); const minLeft = (cont ? cont.getBoundingClientRect().left : 0) + 8;
      if (br.left - w - 12 >= minLeft) {
        pill.style.left = `${Math.round(br.left - w - 12)}px`;
        pill.style.top = `${Math.round(Math.max(56, e.clientY - h / 2))}px`;
      } else {
        pill.style.left = `${Math.round(Math.max(8, Math.min(window.innerWidth - w - 8, e.clientX - w / 2)))}px`;
        pill.style.top = `${Math.round(Math.max(56, e.clientY - h - 14))}px`;
      }
      clearTimeout(ttsRt.jumpTimer);
      ttsRt.jumpTimer = setTimeout(() => { pill.hidden = true; }, 4000);
    });
    if (pill) pill.addEventListener('click', () => {
      pill.hidden = true; clearTimeout(ttsRt.jumpTimer);
      const line = parseInt(pill.dataset.line, 10);
      if (!line || !state.currentFile || isHtmlPage(state.currentFile)) return;
      ttsSetStartMode('tap');
      ttsStartFromLine(line, false);
    });
  }
  /** 第一次看到朗讀入口時，提示一次喇叭與 ▾ 的差別（看過或按過就不再出現）。 */
  function maybeShowTtsHint() {
    const hint = $('ttsHint'); const q = $('ttsStartBtn');
    if (!hint || !q || !hint.hidden || ttsRt.active || !state.currentFile || !ttsEnabled()) return;
    if (storage.get(TTS_HINT_KEY)) return;
    const r = q.getBoundingClientRect();
    if (!r.width) return;
    hint.hidden = false;
    const w = hint.offsetWidth;
    hint.style.top = `${Math.round(r.bottom + 8)}px`;
    hint.style.left = `${Math.round(Math.max(8, Math.min(window.innerWidth - w - 8, r.right - w + 24)))}px`;
    clearTimeout(ttsRt.hintTimer);
    ttsRt.hintTimer = setTimeout(() => hideTtsHint(false), 12000);
  }
  function hideTtsHint(seen) {
    const hint = $('ttsHint'); if (!hint) return;
    if (seen) storage.set(TTS_HINT_KEY, '1');
    if (!hint.hidden) { hint.hidden = true; clearTimeout(ttsRt.hintTimer); storage.set(TTS_HINT_KEY, '1'); }
  }

  // ── 管理員「重新生成這一句」：換一個 seed 再生成，換掉快取裡這句的音檔並立刻播新版 ──
  function ttsCanRegen(it) {
    return !!(state.isAdmin || state.isSingleUser) && !!it && !!ttsRt.path && ttsPlayable(it) && (Number.isInteger(it.i) || typeof it.id === 'string');
  }
  /**
   * 把瀏覽器裡這句的舊音檔從一般播放快取拿掉（舊版 Service Worker 不認得 ?r= 也不會再播舊檔）。
   * 離線下載那份不刪：新版 Service Worker 看到 ?r= 會用新檔蓋掉，離線時仍有得聽。
   */
  async function ttsForgetCachedAudio(sha) {
    if (!('caches' in window)) return;
    await caches.open('mdwebview-tts-v1').then(c => c.delete(`/api/tts/audio/${sha}`)).catch(() => {});
  }
  async function ttsRegenCurrent() {
    if (ttsRt.regenBusy) return;
    const k = ttsRt.pos; const it = ttsRt.items[k];
    if (!ttsCanRegen(it)) return;
    const token = ttsRt.token; const v = ttsVoice();
    // 先停在這一句：不然等生成的這段時間已經讀到下一句，新版就沒機會馬上聽
    ttsRt.playing = false; clearTimeout(ttsRt.gapTimer); clearTimeout(ttsRt.retryTimer);
    try { if (ttsRt.audio) ttsRt.audio.pause(); } catch (_) {}
    ttsRt.waiting = false;
    ttsRt.regenBusy = true; renderTtsBar(); updateTtsMediaSession();
    ttsAnnounce('重新生成這一句…');
    try {
      const body = { path: ttsRt.path, voice: v && v.id };
      if (typeof it.id === 'string') body.id = it.id; else body.i = it.i;
      await loadAdminScripts(); // ttsAdminApi 在 admin-tts.js（按需載入）
      const r = await ttsAdminApi('/api/admin/tts/regen', { method: 'POST', body });
      if (!r.ok) {
        const msg = r.status === 401 ? '管理員登入已過期，請重新登入' : ((r.data && r.data.error) || `無法重新生成（HTTP ${r.status}）`);
        showToast(`${msg}。按播放鍵繼續`, 'error', 6000); ttsAnnounce(msg);
        return;
      }
      const d = r.data;
      it.cached = true; it.sha = d.sha; it.ms = d.ms; it.warmed = false; it.retried = false;
      await ttsForgetCachedAudio(d.sha);
      if (token !== ttsRt.token || ttsRt.pos !== k) { showToast('已重新生成那一句', 'success'); return; }
      const bust = (String(d.url || '').match(/[?&]r=([0-9a-f]+)/) || [])[1] || String(Date.now());
      clearTimeout(ttsRt.retryTimer); clearTimeout(ttsRt.slowTimer);
      ttsRt.error = null; ttsRt.waiting = false; ttsRt.slowWait = false; ttsRt.retryNote = ''; ttsRt.ended = false;
      ttsRt.playing = true;
      ttsSetSrc(d.sha, bust);
      showToast(d.pinned ? '已重新生成並播放新版（釘選保留）' : '已重新生成並播放新版', 'success', 3500);
      ttsAnnounce('已重新生成，播放新版');
    } catch (err) {
      showToast(`無法重新生成：${err.message || err}`, 'error');
    } finally {
      ttsRt.regenBusy = false; renderTtsBar();
    }
  }

  // ── 讀者回報「這句念錯了」：只送這篇的第幾句，文字由伺服器從原檔取 ──
  function setupTtsReport() {
    const btn = $('ttsReportBtn'); const form = $('ttsReportForm');
    if (!btn || !form) return;
    btn.addEventListener('click', () => {
      const open = form.hidden;
      form.hidden = !open; btn.setAttribute('aria-expanded', open ? 'true' : 'false');
      if (open) $('ttsReportNote').focus();
    });
    form.addEventListener('submit', async (e) => {
      e.preventDefault();
      const it = ttsRt.items[ttsRt.pos];
      if (!it || !Number.isInteger(it.i) || !ttsRt.path) { showToast('這一句無法回報', 'info'); return; }
      const v = ttsVoice();
      try {
        await ttsApi('/api/tts/report', { path: ttsRt.path, i: it.i, voice: v && v.id, note: $('ttsReportNote').value.trim() });
        $('ttsReportNote').value = ''; form.hidden = true; btn.setAttribute('aria-expanded', 'false');
        showToast('已回報，謝謝！管理員會校正這句的讀音', 'success', 3500);
        ttsAnnounce('已回報這一句');
      } catch (err) { showToast(err.status === 429 ? '回報太頻繁，請稍後再試' : `無法回報：${err.message}`, 'error'); }
    });
  }

  // ── 第五階段：睡眠計時、讀完接下一篇、誦經模式、離線下載整篇 ──
  const TTS_OFFLINE_CACHE = 'mdwebview-tts-offline-v1';
  const TTS_BYTES_PER_MS = 8.3;     // AAC 64 kbps ≈ 8.3 KB／秒
  const TTS_MS_PER_CHAR = 260;      // 還沒生成的句子：每字約 0.26 秒（實測）

  /** 睡眠計時：{ until: 時間戳 } 或 { section: true }（讀到下一個標題前停）；null＝關閉。 */
  function ttsSetSleep(v) {
    clearTimeout(ttsRt.sleepTimer);
    if (v) ttsTrack('feature', { key: 'sleep' });
    if (v === 'section') ttsRt.sleep = { section: true };
    else if (Number(v) > 0) {
      ttsRt.sleep = { until: Date.now() + Number(v) * 60000 };
      // 前景時準時停；背景時計時器會被凍結，改由換句時檢查
      ttsRt.sleepTimer = setTimeout(() => ttsSleepCheck(true), Number(v) * 60000 + 500);
    } else ttsRt.sleep = null;
    renderTtsBar();
    ttsAnnounce(!ttsRt.sleep ? '已關閉睡眠計時' : ttsRt.sleep.section ? '讀完本節後停止' : `${v} 分鐘後停止`);
  }

  /** 時間到了就停（midSentence＝計時器觸發時：讓這一句讀完再停）。回傳是否該停。 */
  function ttsSleepCheck(midSentence) {
    const s = ttsRt.sleep;
    if (!s || !s.until || Date.now() < s.until) return false;
    if (midSentence) { s.due = true; return true; } // 等這一句播完（onTtsEnded 會看到 due）
    ttsRt.sleep = null;
    return true;
  }

  function ttsSleepText() {
    const s = ttsRt.sleep;
    if (!s) return '';
    if (s.section) return '讀完本節停止';
    const min = Math.max(0, Math.ceil((s.until - Date.now()) / 60000));
    return `${min} 分後停止`;
  }

  /** 經文庫中同一個資料夾的下一篇（依目錄樹順序）；沒有則 null。 */
  function ttsNextDocPath(path) {
    if (!path || path.startsWith('dict:') || !Array.isArray(state.treeData)) return null;
    let found = null;
    (function walk(nodes) {
      if (!Array.isArray(nodes) || found !== null) return;
      const files = nodes.filter(n => n.type === 'file' && !n.page); // 互動網頁不能朗讀，跳過
      const k = files.findIndex(n => n.path === path);
      if (k >= 0) { found = files[k + 1] ? files[k + 1].path : ''; return; }
      for (const n of nodes) if (n.children) walk(n.children);
    })(state.treeData);
    return found || null;
  }

  /** 整篇讀完：設定了「讀完接著讀下一篇」就開下一篇從頭讀。回傳是否接上了。 */
  async function ttsContinueNextDoc() {
    if (!ttsPrefs().continueNext || ttsRt.endIndex >= 0 || ttsRt.stopLevel !== null || ttsRt.stopLine || ttsRt.listen) return false; // 聽經目錄的經讀完就停
    const next = ttsNextDocPath(ttsRt.path);
    if (!next) return false;
    const token = ttsRt.token;
    try { await openFile(next); } catch (_) { return false; }
    if (token !== ttsRt.token || state.currentFile !== next) return false;
    ttsAnnounce(`接著朗讀：${next.split('/').pop().replace(/\.md$/i, '')}`);
    ttsSetStartMode('next-doc');
    await ttsStartFromLine(1, false);
    return true;
  }

  // ── 誦經模式（B 方案）：全螢幕大字跟讀 ──
  function ttsChantOpen() { const d = $('ttsChant'); return !!d && !d.hidden; }

  function openTtsChant() {
    const d = $('ttsChant');
    if (!d || !ttsRt.active) return;
    ttsTrack('feature', { key: 'chant' });
    ttsRt.chantReturn = document.activeElement;
    d.hidden = false;
    document.body.classList.add('tts-chant-open');
    for (const id of ['ttsBar']) { const el = $(id); if (el) el.inert = true; }
    const app = document.querySelector('.app'); if (app) app.inert = true;
    renderTtsChant(true);
    setTtsPanelOpen(false);
    $('ttsChantPlay').focus();
    ttsAnnounce('誦經模式');
  }

  function closeTtsChant() {
    const d = $('ttsChant');
    if (!d || d.hidden) return;
    d.hidden = true;
    document.body.classList.remove('tts-chant-open');
    for (const id of ['ttsBar']) { const el = $(id); if (el) el.inert = false; }
    const app = document.querySelector('.app'); if (app) app.inert = false;
    const back = ttsRt.chantReturn;
    const target = back && document.contains(back) && !back.closest('[hidden]') ? back : $('ttsPlayBtn');
    target.focus();
    setTimeout(() => { if (document.activeElement === document.body) target.focus(); }, 0); // 其他 Esc 處理器可能把焦點移走
    ttsBackToPosition();
  }

  function renderTtsChant(force) {
    if (!ttsChantOpen()) return;
    const k = ttsRt.pos; const it = ttsRt.items[k];
    const prev = ttsNextPlayable(k - 1, -1), next = ttsNextPlayable(k + 1, 1);
    const cur = $('ttsChantCurrent');
    const text = it ? it.text : '';
    if (force || cur.dataset.k !== String(k)) {
      cur.dataset.k = String(k);
      cur.textContent = text;
      cur.classList.toggle('is-verse', !!it && it.kind === 'verse');
      cur.classList.toggle('is-heading', !!it && it.kind === 'heading');
      cur.classList.remove('tts-fade'); void cur.offsetWidth; cur.classList.add('tts-fade');
      $('ttsChantPrev').textContent = prev >= 0 ? ttsRt.items[prev].text : '';
      $('ttsChantNext').textContent = next >= 0 ? ttsRt.items[next].text : '';
    }
    const { n, m, open } = ttsCounts(); const v = ttsVoice();
    $('ttsChantTitle').textContent = ttsRt.title;
    const remain = ttsFmtRemain(ttsRemainingMs());
    // 與播放列一致：總句數還沒算完（「57+」）時改顯示剩下的時間
    $('ttsChantMeta').textContent = `第 ${n}${open && remain ? '' : `／${m}${open ? '+' : ''}`} 句${remain ? `・${remain}` : ''}${v ? `　${v.name}` : ''}${ttsRt.sleep ? `　${ttsSleepText()}` : ''}${ttsRt.waiting && ttsRt.playing ? '　生成中…' : ''}${ttsRt.error ? `　${ttsRt.error.msg}` : ''}`;
    const play = $('ttsChantPlay');
    play.innerHTML = ttsRt.playing ? TTS_ICON.pause : TTS_ICON.play;
    play.setAttribute('aria-label', ttsRt.playing ? '暫停' : '播放');
  }

  // ── 離線下載整篇 ──
  //
  // 「下載整篇」存的不只是音檔：斷網後要聽，還需要經文本身（/api/render，大檔是 section-index＋各段）、
  // 科判，以及朗讀的斷句（/api/tts/doc）。以前只存音檔，結果手機下載完、關掉網路，
  // 一開經就是「目前沒有網路」，朗讀鈕也不見了（朗讀狀態、斷句都要連網）。
  // 現在全部存進同一個不自動清理的快取（TTS_OFFLINE_CACHE）；Service Worker 斷網時從這裡回答經文，
  // 斷句與選取範圍則由 ttsOfflineApi 用存下來的斷句表照伺服器的規則算出來。
  function ttsOfflineMap() { return storage.getJson(STORAGE_KEYS.TTS_OFFLINE, {}) || {}; }
  function ttsOfflineKey(path, voiceId) { return `${voiceId}|${path}`; }
  /** 與 sw.js 的 offlineKey 同一套規則：路徑＋排序過的查詢參數（去掉只給前端捲動用的 line）。 */
  function offlineCacheKey(href) {
    const u = new URL(href, location.origin);
    u.searchParams.delete('line');
    u.searchParams.sort();
    const q = u.searchParams.toString();
    return u.pathname + (q ? `?${q}` : '');
  }
  /** 斷句表存在快取裡的鍵（不是真的 API，只是快取裡的名字）。 */
  function ttsOfflineDocKey(path, voiceId) { return offlineCacheKey(`/offline/tts-doc?path=${encodeURIComponent(path)}&voice=${encodeURIComponent(voiceId || '')}`); }

  /** 讀出某篇下載時存的斷句表；這個音色沒下載過就用同一篇其他已下載的音色。 */
  async function ttsOfflineManifest(path, voiceId) {
    if (!path || !window.caches) return null;
    const map = ttsOfflineMap();
    const voices = [voiceId, ...Object.keys(map).filter(k => k.endsWith(`|${path}`)).map(k => k.slice(0, k.indexOf('|')))];
    if (!ttsRt.offlineDocs) ttsRt.offlineDocs = new Map();
    for (const v of voices) {
      if (!v || !map[ttsOfflineKey(path, v)]) continue;
      const key = ttsOfflineDocKey(path, v);
      if (ttsRt.offlineDocs.has(key)) return ttsRt.offlineDocs.get(key);
      try {
        const res = await (await caches.open(TTS_OFFLINE_CACHE)).match(key);
        if (!res) continue;
        const m = await res.json();
        if (m && Array.isArray(m.chapters)) { ttsRt.offlineDocs.set(key, m); return m; }
      } catch (_) { /* 快取讀不到：當作沒下載 */ }
    }
    return null;
  }

  /** 斷網時代替 /api/tts/doc 與 /api/tts/resolve（規則與 lib/tts.js handleDoc／handleResolve 相同，只是一次給整章）。 */
  async function ttsOfflineApi(url, body) {
    try {
      const u = new URL(url, location.origin);
      if (u.pathname === '/api/tts/doc' && !body) {
        const m = await ttsOfflineManifest(u.searchParams.get('path'), u.searchParams.get('voice'));
        return m ? ttsOfflineDocSlice(m, u.searchParams) : null;
      }
      if (u.pathname === '/api/tts/resolve' && body && body.start && body.end) {
        const m = await ttsOfflineManifest(body.path, body.voice);
        if (!m) return null;
        const a = Number(body.start.line) || 1; const b = Number(body.end.line) || a;
        const all = [].concat(...m.chapters.map((c, i) => m.sentences[i] || []));
        const picked = all.filter(x => (x.endLine || x.line) >= a && x.line <= b).map(x => Object.assign({}, x));
        if (!picked.length) return { empty: true, sentences: [] };
        const lastI = picked[picked.length - 1].i;
        return { sentences: picked, selFrom: picked[0].i, selTo: lastI, from: picked[0].i, to: lastI + 1, truncatedAt: null, flags: {}, offline: true };
      }
    } catch (_) {}
    return null;
  }

  function ttsOfflineDocSlice(m, q) {
    const chs = m.chapters || [];
    const base = { path: m.path, title: m.title, layer: m.layer, guessed: m.guessed, total: m.total, voice: m.voice, offline: true };
    const clamp = (v, lo, hi) => { const n = Math.floor(Number(v)); return Number.isFinite(n) ? Math.min(hi, Math.max(lo, n)) : lo; };
    let ci = -1;
    if (q.has('chapter')) ci = clamp(q.get('chapter'), 0, Math.max(0, chs.length - 1));
    else if (q.has('line')) {
      const line = clamp(q.get('line'), 1, 1e9);
      ci = 0;
      for (let k = 0; k < chs.length; k++) if (chs[k].line <= line) ci = k; else break;
    }
    if (ci < 0 || !chs.length) return Object.assign(base, { chapters: chs.map(c => Object.assign({}, c)) });
    const c = chs[ci];
    const offset = clamp(q.get('offset') || 0, 0, Math.max(0, c.to - c.from - 1));
    const from = c.from + offset;
    const sentences = (m.sentences[ci] || []).filter(x => x.i >= from).map(x => Object.assign({}, x));
    return Object.assign(base, { chapter: Object.assign({}, c, { i: ci, count: chs.length }), from, to: c.to, more: false, sentences });
  }

  /** 這一篇在目前音色下的全部句子（逐章、逐批向伺服器要）。manifest 有給就順便記下斷句表（離線用）。 */
  async function ttsAllSentences(path, token, manifest) {
    const out = [];
    const first = await ttsApi(ttsDocUrl(path, ''));
    const count = (first.chapters || []).length;
    if (manifest) Object.assign(manifest, { v: 1, path: first.path, title: first.title, layer: first.layer, guessed: first.guessed, total: first.total, voice: first.voice, chapters: first.chapters || [], sentences: [] });
    for (let c = 0; c < count; c++) {
      let offset = 0;
      if (manifest) manifest.sentences[c] = [];
      for (;;) {
        if (token !== ttsRt.offlineToken) return null;
        const d = await ttsApi(ttsDocUrl(path, `&chapter=${c}&offset=${offset}`));
        if (manifest) manifest.sentences[c].push(...d.sentences); // 同一批物件：之後生成好的 sha 也會記進去
        for (const s of d.sentences) if (s.kind !== 'skip' && s.sha) out.push(s);
        if (!d.more) break;
        offset = d.to - d.chapter.from;
      }
    }
    return out;
  }

  /** API 每秒限 30 次：整篇下載一下子送出幾十個請求，撞到 429 就等一下再試。 */
  async function fetchRetry429(url) {
    let res = null;
    for (let n = 0; n < 4; n++) {
      res = await fetch(url);
      if (res.status !== 429) break;
      await new Promise(r => setTimeout(r, 1100 + n * 600));
    }
    return res;
  }

  /**
   * 把這一篇離線要用的其他東西存進離線快取：斷句表、經文（小檔 /api/render；大檔 section-index＋每一段）、科判。
   * 回傳存了哪些鍵（移除時用）。經文存不到就丟錯（不能算下載完成）。
   */
  async function ttsSaveOfflineDoc(path, voiceId, manifest, cache) {
    const keys = [];
    const mk = ttsOfflineDocKey(path, voiceId);
    await cache.put(mk, new Response(JSON.stringify(manifest), { headers: { 'Content-Type': 'application/json; charset=utf-8' } }));
    keys.push(mk);
    if (ttsRt.offlineDocs) ttsRt.offlineDocs.delete(mk);
    const enc = encodeURIComponent(path);
    const save = async (href, optional) => {
      const res = await fetchRetry429(href);
      if (!res || !res.ok) { if (optional) return null; throw new Error(`經文存檔失敗（HTTP ${res ? res.status : '—'}）`); }
      const key = offlineCacheKey(href);
      await cache.put(key, res.clone());
      keys.push(key);
      return res;
    };
    if (isVirtualizedFile(path)) {
      const si = await (await save(`/api/section-index?path=${enc}`)).json();
      for (const c of (si && si.chunks) || []) await save(`/api/render-chunk?path=${enc}&from=${c.from}&to=${c.to}`);
    } else {
      await save(`/api/render?path=${enc}`);
    }
    await save(`/api/kepan?path=${enc}`, true).catch(() => null); // 科判沒有也不影響閱讀
    return keys;
  }

  function renderTtsOffline(msg) {
    const box = $('ttsOffline'); if (!box) return;
    const path = ttsRt.path || state.currentFile; const v = ttsVoice();
    const rec = path && v ? ttsOfflineMap()[ttsOfflineKey(path, v.id)] : null;
    const busy = !!ttsRt.offlineBusy;
    // 舊版的下載只存了音檔、沒存經文與斷句，斷網後還是打不開：顯示「下載」讓使用者補存（已存的音檔不會重抓）
    const partial = !!rec && !Array.isArray(rec.docKeys);
    $('ttsOfflineBtn').hidden = busy || (!!rec && !partial);
    $('ttsOfflineCancel').hidden = !busy;
    $('ttsOfflineRemove').hidden = busy || !rec;
    if (msg !== undefined) ttsRt.offlineMsg = msg;
    else if (!busy) ttsRt.offlineMsg = '';
    const parts = path ? ttsPassages().filter(p => p.path === path).length : 0;
    const pl = $('ttsOfflineParts');
    if (pl) { pl.hidden = !parts && !rec; pl.textContent = parts ? `本篇另有 ${parts} 段離線段落 ›` : rec ? '在「離線」分頁管理 ›' : ''; }
    $('ttsOfflineInfo').textContent = ttsRt.offlineMsg || (partial ? '之前只下載了音檔，按「下載」補存經文，斷網才打得開' : rec ? `已下載 ${fmtTtsSize(rec.bytes)}・${rec.shas.length} 句，離線可聽` : '下載整篇（目前音色），沒有網路也能聽');
  }

  /** 下載失敗的原因說成人話：空間滿了、斷網最常見，瀏覽器給的是英文。 */
  function ttsOfflineErrorText(err) {
    if (err && err.name === 'QuotaExceededError') return '這台裝置的儲存空間不足，請先移除一些離線內容';
    if (navigator.onLine === false || /Failed to fetch|NetworkError|Load failed/i.test((err && err.message) || '')) return '網路中斷，連上後再按一次補下載';
    return (err && err.message) || '請稍後再試';
  }

  function fmtTtsSize(bytes) { return bytes >= 1048576 ? `${(bytes / 1048576).toFixed(1)} MB` : `${Math.max(1, Math.round(bytes / 1024))} KB`; }

  async function ttsDownloadOffline(forPath, voiceId) {
    const path = (typeof forPath === 'string' && forPath) || ttsRt.path || state.currentFile;
    const v = (typeof voiceId === 'string' && ttsVoices().find(x => x.id === voiceId)) || ttsVoice(); // voiceId：離線段落面板「改存整篇」選的音色
    if (path && isHtmlPage(path)) { showToast(root.MdwInternal && root.MdwInternal.is(state.currentFile) ? '內部測試文章不能朗讀' : '這一頁是互動網頁，不能朗讀', 'info'); return; }
    if (!path || !v || ttsRt.offlineBusy) return;
    ttsTrack('feature', { key: 'offline' });
    if (!window.caches) { renderTtsOffline('這個瀏覽器不支援離線儲存。'); showToast('這個瀏覽器不支援離線儲存', 'warning'); return; }
    const token = ttsRt.offlineToken = (ttsRt.offlineToken || 0) + 1;
    if (!ttsRt.offlineListener) ttsRt.offlineListener = ttsListenerId('o'); // 跟播放分開：換音色不影響下載
    ttsRt.offlineCtl = new AbortController();
    ttsRt.offlineBusy = true; renderTtsOffline('正在整理這一篇的句子…');
    // 進度也顯示在「離線」分頁（整篇下載跟段落放在一起管理）
    ttsRt.offlineJob = { token, path, voice: v.id, title: ttsDocTitleOf(path), done: 0, total: 0, bytes: 0 };
    renderOfflinePanes();
    try {
      const manifest = {};
      const all = await ttsAllSentences(path, token, manifest);
      if (!all) return;
      if (!all.length) { renderTtsOffline('這一篇沒有可朗讀的文字。'); showToast('這一篇沒有可朗讀的文字', 'info'); return; }
      const est = all.reduce((n, s) => n + (s.cached ? (s.ms || 3000) : s.text.length * TTS_MS_PER_CHAR) * TTS_BYTES_PER_MS, 0);
      const missing = all.filter(s => !s.cached).length;
      const go = await passageSheet({
        title: '整篇存成離線朗讀',
        rows: [['範圍', `${ttsDocTitleOf(path)}・全篇 ${all.length} 句`], ['音色', v.name], ['大小', `約 ${fmtTtsSize(est)}`]]
          .concat(missing ? [['生成', `${missing} 句還沒生成，要先生成，可能需要一段時間`]] : []),
        note: '存在這台裝置，沒有網路也能聽。下載進度和管理都在「離線」分頁。',
        ok: '開始下載'
      });
      if (!go || token !== ttsRt.offlineToken) return;
      ttsRequestPersistentStorage();
      ttsRt.offlineJob.total = all.length; renderOfflinePanes();
      showToast('開始下載整篇，進度在「離線」分頁', 'info', TOAST_ACTION_MIN_MS, { action: { label: '查看', onClick: () => openLibrary('offline') } });
      const cache = await caches.open(TTS_OFFLINE_CACHE);
      let done = 0, bytes = 0, failed = 0;
      for (let i = 0; i < all.length; i += 8) {
        if (token !== ttsRt.offlineToken) return;
        const batch = all.slice(i, i + 8);
        const need = batch.filter(s => !s.cached);
        if (need.length) {
          const got = await ttsEnsureFor(path, v.id, need, token);
          if (token !== ttsRt.offlineToken) return;
          for (const s of need) if (got.get(s) !== 'ready') failed++;
          if (need.some(s => ['login', 'quota', 'unavailable'].includes(got.get(s)))) {
            const st = need.map(s => got.get(s)).find(x => ['login', 'quota', 'unavailable'].includes(x));
            renderTtsOffline(st === 'login' ? '有些句子還沒生成，登入後才能下載整篇。' : st === 'quota' ? '這一小時的生成額度用完了，稍後再繼續。' : '朗讀服務暫時無法使用，稍後再試。');
            // 面板多半已經關了，只寫在面板裡看不到
            showToast(`整篇下載停在 ${done}／${all.length} 句：${st === 'login' ? '有些句子還沒生成，登入後才能下載' : st === 'quota' ? '這一小時的生成額度用完了，稍後再繼續' : '朗讀服務暫時無法使用，稍後再試'}`, 'warning', TOAST_ACTION_MIN_MS,
              st === 'login' ? { action: { label: '登入', onClick: () => openAccountAuth('login') } } : { action: { label: '查看', onClick: () => openLibrary('offline') } });
            return;
          }
        }
        // 先記下這批要存的句子，再寫進快取：中途停掉時它們不會變成沒有紀錄、刪不到的孤兒
        ttsPartialAdd(ttsOfflineKey(path, v.id), batch.filter(s => s.cached && s.sha).map(s => s.sha));
        for (const s of batch) {
          if (!s.cached || !s.sha) continue;
          const url = `/api/tts/audio/${s.sha}`;
          try {
            if (!(await cache.match(url))) {
              const res = await fetchRetry429(url);
              if (res && res.ok) { bytes += Number(res.headers.get('content-length')) || 0; await cache.put(url, res); } else failed++;
            }
            else bytes += Number((await cache.match(url)).headers.get('content-length')) || 0;
          } catch (err) { if (err && err.name === 'QuotaExceededError') throw err; failed++; }
          done++;
        }
        renderTtsOffline(`已下載 ${done}／${all.length} 句（${fmtTtsSize(bytes)}）…`);
        if (ttsRt.offlineJob && ttsRt.offlineJob.token === token) { Object.assign(ttsRt.offlineJob, { done, bytes }); renderOfflinePanes(); }
      }
      // 經文、科判、斷句表：斷網後要打開這一篇、照斷句朗讀都靠它們
      let docKeys = null;
      if (!failed) {
        renderTtsOffline('正在存經文…');
        try { docKeys = await ttsSaveOfflineDoc(path, v.id, manifest, cache); } catch (err) { failed++; log.warn('離線存經文失敗', err); }
        // 經過 Service Worker 再要一次朗讀狀態與聽經目錄，讓它們的「最後一份」存進離線快取
        for (const u of ['/api/tts/status', '/api/listen/catalog', '/api/tree-lite', '/api/tts/silence.wav']) await fetchRetry429(u).catch(() => null);
        if (token !== ttsRt.offlineToken) return;
      }
      const map = ttsOfflineMap();
      map[ttsOfflineKey(path, v.id)] = { shas: all.filter(s => s.cached).map(s => s.sha), bytes, at: Date.now(), docKeys: docKeys || [] };
      storage.setJson(STORAGE_KEYS.TTS_OFFLINE, map);
      if (failed) { delete map[ttsOfflineKey(path, v.id)]; storage.setJson(STORAGE_KEYS.TTS_OFFLINE, map); }
      else ttsPartialDrop(ttsOfflineKey(path, v.id)); // 完整紀錄已寫入，不必再當「下載到一半」保留
      ttsRt.offlineBusy = false;
      renderTtsOffline(failed ? `下載完成，但有 ${failed} 句失敗（${fmtTtsSize(bytes)}）。可以再按一次補下載。` : '');
      // 下載要好幾分鐘，面板可能早就關了：用 toast（同時會被螢幕閱讀器念出）告知結果。
      ttsRt.offlineJob = null;
      showToast(failed ? `離線下載未完成：${failed} 句失敗，可以再按一次補下載` : '已下載整篇，沒有網路也能收聽', failed ? 'warning' : 'success', TOAST_ACTION_MIN_MS, { action: { label: '查看', onClick: () => openLibrary('offline') } });
      ttsPassagesChanged(); // 離線清單、段落「含在整篇」
    } catch (err) {
      if (token !== ttsRt.offlineToken) return; // 使用者按了取消：中斷的請求不算失敗
      log.error('整篇離線下載失敗', err);
      const why = ttsOfflineErrorText(err);
      renderTtsOffline(`下載失敗：${why}`);
      showToast(`整篇下載失敗：${why}`, 'error', TOAST_ACTION_MIN_MS, { action: { label: '查看', onClick: () => openLibrary('offline') } });
    } finally {
      if (token === ttsRt.offlineToken && ttsRt.offlineBusy) { ttsRt.offlineBusy = false; renderTtsOffline(ttsRt.offlineMsg); }
      if (ttsRt.offlineJob && ttsRt.offlineJob.token === token) { ttsRt.offlineJob = null; renderOfflinePanes(); }
    }
  }

  /** 和 ttsEnsure 相同，但不綁目前的朗讀（下載的是面板上這一篇，不一定正在播）。 */
  async function ttsEnsureFor(path, voiceId, list, token) {
    const out = new Map(); let todo = list.slice();
    for (let round = 0; todo.length && round < 12; round++) {
      if (token !== undefined && token !== ttsRt.offlineToken) break;
      const d = await ttsApi('/api/tts/speak', { path, voice: voiceId, ids: todo.map(s => s.i), priority: 'prefetch', listener: ttsRt.offlineListener, gen: token || 0 }, ttsRt.offlineCtl && ttsRt.offlineCtl.signal);
      const next = [];
      d.items.forEach((r, n) => {
        const s = todo[n]; if (!s) return;
        if (r.state === 'ready') { s.cached = true; s.sha = r.sha; s.ms = r.ms; out.set(s, 'ready'); }
        else if (r.state === 'pending' || r.state === 'cancelled') next.push(s); else out.set(s, r.state);
      });
      todo = next;
    }
    for (const s of todo) out.set(s, 'failed');
    return out;
  }

  /** 移除某篇（某音色）的整篇離線檔；沒給就是朗讀面板上這一篇、目前音色。段落還要用的句子與經文保留。 */
  async function ttsRemoveOffline(forPath, forVoice, quiet) {
    const path = (typeof forPath === 'string' && forPath) || ttsRt.path || state.currentFile;
    const voiceId = forVoice || (ttsVoice() || {}).id;
    if (!path || !voiceId) return;
    const map = ttsOfflineMap(); const key = ttsOfflineKey(path, voiceId); const rec = map[key];
    if (!rec) return;
    const use = ttsOfflineInUse(key, null); // 同一篇別的音色、離線段落還要用的音檔與經文
    delete map[key];
    storage.setJson(STORAGE_KEYS.TTS_OFFLINE, map);
    ttsPartialDrop(key);
    let removed = true;
    try {
      const cache = await caches.open(TTS_OFFLINE_CACHE);
      for (const s of rec.shas) if (!use.shas.has(s)) await cache.delete(`/api/tts/audio/${s}`);
      for (const k of rec.docKeys || []) if (!use.docs.has(k)) await cache.delete(k);
    } catch (err) { removed = false; log.warn('離線檔刪除失敗', err); }
    if (ttsRt.offlineDocs) ttsRt.offlineDocs.clear();
    renderTtsOffline();
    if (!quiet) { showToast(removed ? '已移除這一篇的離線檔' : '已從清單移除，但有些離線檔刪不掉，仍佔著空間', removed ? 'success' : 'warning'); ttsPassagesChanged(); }
  }

  // ── 離線段落：選一段經文存成離線朗讀（2026-12，使用者選定設計報告的建議） ──
  //
  // 入口：選字彈窗「更多」→ 存成離線朗讀；點已劃線處的彈窗「離線」。
  // 選取補成完整的句子（即使開了「只讀我選的字」），這樣音檔和整篇下載是同一批（以句子雜湊為名），不會重複佔空間。
  // 記錄（只存這台裝置，不跟帳號同步）在 localStorage TTS_PASSAGES；音檔、斷句、經文都放 TTS_OFFLINE_CACHE。
  // 經文：小檔存整篇 /api/render；大檔只存段落所在的區塊（加第一塊，打開時要用）。
  // 播放：打開那部經、跳到段落開頭，只念這段就停；「連續播放全部段落」一段接一段。
  const TTS_PASSAGE_MAX = 200;       // 一段最多 200 句（約 15 分鐘）；再長就請讀者下載整篇
  const passRt = { busy: new Map(), sheet: null, menu: null, ro: null, timer: null, exporting: '', sheetChoice: '' };

  function ttsPassages() { const a = storage.getJson(STORAGE_KEYS.TTS_PASSAGES, []); return Array.isArray(a) ? a.filter(p => p && p.id && p.path) : []; }
  function ttsSavePassages(list) { storage.setJson(STORAGE_KEYS.TTS_PASSAGES, list); ttsPassagesChanged(); }
  function ttsPassageKey(id) { return `/offline/tts-passage?id=${encodeURIComponent(id)}`; }
  function ttsPassageName(p) { return p.name || p.text || '離線段落'; }
  function ttsDocTitleOf(path) { return ttsCleanTitle(String(path || '').replace(/^dict:/, '').split('/').pop().replace(/\.md$/i, '')); }

  function ttsPassagesChanged() {
    schedulePassageMarks();
    renderOfflinePanes();
    updateOfflineCounts();
    if ($('ttsPanel') && !$('ttsPanel').hidden && !ttsRt.offlineBusy) renderTtsOffline();
  }

  /** 這部經（這個音色）整篇已下載、而且經文也存好了。 */
  function ttsWholeRec(path, voiceId) {
    const r = ttsOfflineMap()[ttsOfflineKey(path, voiceId)];
    return r && Array.isArray(r.docKeys) ? r : null;
  }

  /** 還有誰要用的音檔與經文鍵（移除時不能刪）。skipWhole／skipPassage：正在移除的那一筆。 */
  function ttsOfflineInUse(skipWhole, skipPassage) {
    const shas = new Set(); const docs = new Set();
    for (const [k, r] of Object.entries(ttsOfflineMap())) {
      if (k === skipWhole) continue;
      for (const s of r.shas || []) shas.add(s);
      for (const d of r.docKeys || []) docs.add(d);
    }
    for (const p of ttsPassages()) {
      if (p.id === skipPassage) continue;
      for (const s of p.shas || []) shas.add(s);
      for (const d of p.docKeys || []) docs.add(d);
    }
    const now = Date.now();
    for (const [k, r] of Object.entries(ttsPartialMap())) {
      if (k === skipWhole || k === 'p:' + skipPassage || !r || now - (r.at || 0) > TTS_PARTIAL_KEEP_MS) continue;
      for (const s of r.shas || []) shas.add(s);
    }
    return { shas, docs };
  }

  // ── 下載到一半的音檔與孤兒掃除（記憶體／儲存空間審計 #3，2026-12） ──
  //
  // 離線快取（TTS_OFFLINE_CACHE）只在按「移除」時刪紀錄裡列出的句子。以前整篇下載的紀錄要到全部下載完才寫，
  // 中途取消、額度用完、有句子失敗或關掉分頁，已下載的音檔就沒有紀錄指著它，永遠佔著空間。
  // 現在每批寫入前先記到 TTS_OFFLINE_PARTIAL（7 天內再下載同一篇會沿用），App 開啟後閒置時把
  // 沒有任何紀錄（整篇、段落、7 天內的下載到一半）用到的音檔刪掉。只掃音檔，不動經文與斷句。
  const TTS_PARTIAL_KEEP_MS = 7 * 24 * 60 * 60 * 1000;

  function ttsPartialMap() {
    const m = storage.getJson(STORAGE_KEYS.TTS_OFFLINE_PARTIAL, {});
    return m && typeof m === 'object' && !Array.isArray(m) ? m : {};
  }
  function ttsPartialAdd(key, shas) {
    if (!key || !shas || !shas.length) return;
    const m = ttsPartialMap();
    const set = new Set((m[key] && m[key].shas) || []);
    for (const s of shas) if (s) set.add(s);
    m[key] = { shas: [...set], at: Date.now() };
    storage.setJson(STORAGE_KEYS.TTS_OFFLINE_PARTIAL, m);
  }
  function ttsPartialDrop(key) {
    const m = ttsPartialMap();
    if (!m[key]) return null;
    const r = m[key]; delete m[key];
    storage.setJson(STORAGE_KEYS.TTS_OFFLINE_PARTIAL, m);
    return r;
  }

  /** 刪掉離線快取裡沒有任何紀錄用到的音檔；這個分頁正在下載時不做。回傳刪了幾個。 */
  async function ttsSweepOfflineOrphans() {
    if (!window.caches || ttsRt.offlineBusy || passRt.busy.size) return 0;
    const m = ttsPartialMap(); const now = Date.now(); let changed = false;
    for (const [k, r] of Object.entries(m)) if (!r || now - (r.at || 0) > TTS_PARTIAL_KEEP_MS) { delete m[k]; changed = true; }
    if (changed) storage.setJson(STORAGE_KEYS.TTS_OFFLINE_PARTIAL, m);
    const cache = await caches.open(TTS_OFFLINE_CACHE);
    const reqs = await cache.keys();
    // 先列快取、再讀紀錄：別的分頁正在下載的句子是「先記紀錄、再寫快取」，列得到就一定讀得到它的紀錄
    const use = ttsOfflineInUse(null, null);
    let n = 0;
    for (const req of reqs) {
      let sha = '';
      try { const u = new URL(req.url); if (u.pathname.startsWith('/api/tts/audio/')) sha = u.pathname.slice('/api/tts/audio/'.length); } catch (_) {}
      if (!sha || use.shas.has(sha)) continue;
      if (ttsRt.offlineBusy || passRt.busy.size) break; // 掃到一半開始下載了：剩下的下次再掃
      try { if (await cache.delete(req)) n++; } catch (_) {}
    }
    if (n) log.info(`離線快取：清掉 ${n} 個沒有紀錄的音檔`);
    return n;
  }

  /** 段落在這台裝置實際多佔的空間：和整篇下載共用的句子不算。 */
  function ttsPassageOwnBytes(p) {
    const whole = ttsWholeRec(p.path, p.voice);
    if (!whole) return p.bytes || 0;
    const inWhole = new Set(whole.shas || []);
    let n = 0;
    (p.shas || []).forEach((s, i) => { if (!inWhole.has(s)) n += (p.sz && p.sz[i]) || 0; });
    return n;
  }

  function ttsPassageState(p) {
    if (passRt.busy.has(p.id)) return 'loading';
    return p.state === 'ready' ? 'ready' : 'partial';
  }

  // ── 確認面板（手機在下方、桌機置中） ──
  // o.pick：標題下方的選項區（音色、語速）HTML；o.onPick(e)：選項區的 click／change；
  // o.ready(api)：api.set({ title, rows, note, ok, okDisabled }) 可在面板開著時更新內容。
  function passageSheet(o) {
    return new Promise((resolve) => {
      let el = passRt.sheet;
      if (!el) {
        el = passRt.sheet = document.createElement('div');
        el.className = 'tts-psheet-wrap';
        el.innerHTML = `<div class="tts-psheet-scrim"></div>
          <div class="tts-psheet" role="dialog" aria-modal="true" aria-labelledby="ttsPsheetTitle">
            <div class="tts-psheet-grab" aria-hidden="true"></div>
            <h2 class="tts-psheet-title" id="ttsPsheetTitle"></h2>
            <blockquote class="tts-psheet-quote"></blockquote>
            <div class="tts-psheet-pick"></div>
            <dl class="tts-psheet-kv" aria-live="polite"></dl>
            <p class="tts-psheet-note" role="note"></p>
            <div class="tts-psheet-btns"><button type="button" class="tts-psheet-btn" data-ps="no">取消</button><button type="button" class="tts-psheet-btn" data-ps="alt" hidden></button><button type="button" class="tts-psheet-btn primary" data-ps="ok"></button></div>
          </div>`;
        document.body.appendChild(el);
      }
      const ret = document.activeElement;
      const ok = el.querySelector('[data-ps="ok"]');
      const pick = el.querySelector('.tts-psheet-pick');
      const paint = () => {
        el.querySelector('.tts-psheet-title').textContent = o.title || '存成離線朗讀';
        const q = el.querySelector('.tts-psheet-quote'); q.textContent = o.quote || ''; q.hidden = !o.quote;
        el.querySelector('.tts-psheet-kv').innerHTML = (o.rows || []).map(([k, v]) => `<dt>${escHtml(k)}</dt><dd>${escHtml(v)}</dd>`).join('');
        const note = el.querySelector('.tts-psheet-note'); note.textContent = o.note || ''; note.hidden = !o.note;
        ok.textContent = o.ok || '存下來'; ok.hidden = o.ok === null; ok.disabled = !!o.okDisabled;
        el.querySelector('[data-ps="no"]').textContent = o.cancel || '取消';
        const alt = el.querySelector('[data-ps="alt"]'); alt.textContent = o.alt || ''; alt.hidden = !o.alt; // 第三個選擇（例如「改存整篇」）
      };
      pick.innerHTML = o.pick || ''; pick.hidden = !o.pick;
      paint();
      el.hidden = false;
      requestAnimationFrame(() => el.classList.add('open'));
      const done = (v, how) => {
        passRt.sheetChoice = how || (v ? 'ok' : 'no'); // 呼叫端要分辨「取消」和點旁邊關掉時看這個
        el.classList.remove('open'); el.hidden = true;
        el.removeEventListener('click', onClick); el.removeEventListener('change', onChange); document.removeEventListener('keydown', onKey, true);
        pick.innerHTML = ''; o.ready = null;
        if (ret && ret.focus && document.contains(ret)) { try { ret.focus({ preventScroll: true }); } catch (_) {} }
        resolve(v);
      };
      const onClick = (e) => {
        if (e.target.classList.contains('tts-psheet-scrim')) return done(false, 'scrim');
        if (o.onPick && pick.contains(e.target)) return o.onPick(e);
        const b = e.target.closest('[data-ps]'); if (b && !b.disabled) done(b.dataset.ps === 'ok', b.dataset.ps === 'alt' ? 'alt' : '');
      };
      const onChange = (e) => { if (o.onPick && pick.contains(e.target)) o.onPick(e); };
      const onKey = (e) => {
        if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); done(false, 'scrim'); }
        else if (e.key === 'Tab') { // 焦點只在面板裡（同一組 radio 只算選中的那個）
          const f = Array.from(el.querySelectorAll('button, input')).filter(b => !b.hidden && !b.disabled && b.offsetParent !== null && !(b.type === 'radio' && !b.checked));
          const i = f.indexOf(document.activeElement);
          if (e.shiftKey && i <= 0) { e.preventDefault(); f[f.length - 1].focus(); }
          else if (!e.shiftKey && i === f.length - 1) { e.preventDefault(); f[0].focus(); }
        }
      };
      el.addEventListener('click', onClick); el.addEventListener('change', onChange); document.addEventListener('keydown', onKey, true);
      if (o.ready) o.ready({ set: (patch) => { Object.assign(o, patch); paint(); }, root: el });
      setTimeout(() => (ok.hidden || ok.disabled ? el.querySelector('[data-ps="no"]') : ok).focus({ preventScroll: true }), 30);
    });
  }

  // 確認面板的語速選項：常用幾段，加上目前的（如果不在裡面）
  const TTS_PASSAGE_RATES = [0.8, 0.9, 1, 1.1, 1.25, 1.5];
  function passageRateButtons(rate) {
    const list = TTS_PASSAGE_RATES.includes(rate) ? TTS_PASSAGE_RATES : TTS_PASSAGE_RATES.concat(rate).sort((x, y) => x - y);
    return list.map(r => `<button type="button" class="tts-rate-preset" data-psr="${r}" aria-pressed="${Math.abs(r - rate) < 0.001}" aria-label="${r} 倍">${r}×</button>`).join('');
  }

  /** 確認面板的音色、語速選項（沿用朗讀面板的音色膠囊與語速鍵樣式）。 */
  function passagePickHtml(voices, voiceId, rate) {
    const vs = voices.length > 1 ? `<fieldset class="tts-psheet-sec tts-psheet-voices-sec"><legend class="tts-psheet-sec-title">音色</legend>
        <div class="tts-voice-cards tts-psheet-voices" role="radiogroup" aria-label="音色">${voices.map(v => `
          <div class="tts-voice-card">
            <label title="${escHtml(v.name)}"><input type="radio" name="ttsPsVoice" value="${escHtml(v.id)}" ${v.id === voiceId ? 'checked' : ''}>
              <span class="tts-voice-dot" aria-hidden="true"></span><span class="tts-voice-text"><span class="tts-voice-name">${escHtml(v.name)}</span>${v.tags && v.tags.length ? `<span class="tts-voice-tags">${escHtml(v.tags.join('・'))}</span>` : ''}</span></label>
            ${v.sample ? `<button type="button" class="tts-voice-sample" data-sample="${escHtml(v.sample)}" aria-label="試聽${escHtml(v.name)}">${TTS_ICON.play}</button>` : ''}
          </div>`).join('')}</div></fieldset>` : '';
    return `${vs}<div class="tts-psheet-sec" role="group" aria-labelledby="ttsPsRateTitle"><div class="tts-psheet-sec-title" id="ttsPsRateTitle">語速</div>
      <div class="tts-rate-presets tts-psheet-rates">${passageRateButtons(rate)}</div></div>`;
  }

  /** 選取範圍最前面的那個小標題（品名、分節），當段落的位置說明。 */
  function passageHeadingAt(range) {
    const body = $('markdownBody'); if (!body || !range) return '';
    let best = '';
    for (const h of body.querySelectorAll('h2, h3, h4, h5, h6')) {
      if (h.contains(range.startContainer) || (h.compareDocumentPosition(range.startContainer) & Node.DOCUMENT_POSITION_FOLLOWING)) best = h.textContent;
      else break;
    }
    return best.replace(/\s+/g, ' ').trim().slice(0, 30);
  }

  /** 從選取（或劃線）存成離線段落：算出句子 → 確認 → 背景下載。 */
  async function ttsPassageFromRange(range) {
    const body = $('markdownBody'); const path = state.currentFile;
    if (!body || !range || !path) return;
    if (!window.caches) { showToast('這個瀏覽器不支援離線儲存', 'warning'); return; }
    const idx = buildHighlightTextIndex(body);
    const a = ttsDomPos(idx, hlOffsetOf(idx, range.startContainer, range.startOffset));
    const b = ttsDomPos(idx, hlOffsetOf(idx, range.endContainer, range.endOffset));
    if (!a || !b) { showToast('這裡沒有可朗讀的文字', 'info'); return; }
    const heading = passageHeadingAt(range);
    await refreshTtsStatus(false);
    if (!ttsEnabled()) { showToast('這個網站沒有啟用朗讀', 'info'); return; }
    const voices = ttsVoices();
    const v = ttsPrefVoice(); if (!v) return;
    // 每個音色的句子各有一份音檔（sha 不同）：換音色要重問伺服器，問過的記起來
    const resolved = new Map();
    const resolveFor = async (voice) => {
      if (!resolved.has(voice.id)) resolved.set(voice.id, await ttsApi('/api/tts/resolve', { path, voice: voice.id, start: a, end: b, exact: false }));
      return resolved.get(voice.id);
    };
    let d;
    try { d = await resolveFor(v); }
    catch (err) { showToast(navigator.onLine === false ? '目前沒有網路，連上網路後才能存' : `無法存成離線朗讀：${err.message}`, 'warning', 4000); return; }
    const sents = (d && d.sentences) || [];
    const play = sents.filter(s => s.kind !== 'skip' && s.sha);
    if (!play.length) { showToast('這裡沒有可朗讀的文字', 'info'); return; }
    const title = ttsDocTitleOf(path);
    const text = play.map(s => s.text).join('').replace(/\s+/g, '');
    // 太長：其實就是整篇了
    if (play.length > TTS_PASSAGE_MAX || (d.truncatedAt !== null && d.truncatedAt !== undefined)) {
      const go = await passageSheet({ title: '這段太長了', quote: text.slice(0, 60) + '…', note: `一段最多 ${TTS_PASSAGE_MAX} 句（約 15 分鐘）。要聽這麼長，建議下載整篇。`, ok: '下載整篇' });
      if (go) ttsDownloadOffline(path);
      return;
    }
    /** 某個音色下這段的狀態：還沒生成幾句、是否已含在整篇下載、預估長度。 */
    const infoFor = (voice, dd) => {
      const pl = ((dd && dd.sentences) || []).filter(s => s.kind !== 'skip' && s.sha);
      const whole = ttsWholeRec(path, voice.id);
      const wholeSet = new Set(whole ? whole.shas : []);
      return {
        voice, d: dd, play: pl, hasWhole: !!whole,
        allIn: !!whole && pl.every(s => wholeSet.has(s.sha)),
        missing: pl.filter(s => !s.cached).length,
        ms: pl.reduce((n, s) => n + (s.cached ? (s.ms || 3000) : s.text.length * TTS_MS_PER_CHAR), 0)
      };
    };
    let cur = infoFor(v, d);
    // 訪客（後台沒開放訪客生成）：有還沒生成的句子就存不完，先講清楚，不要下載到一半才失敗。
    // 狀態快取最多 60 秒，剛登入的人可能還是舊的「login」，先強制更新一次再判斷。
    if (ttsRt.status && ttsRt.status.generateBlocked === 'login') await refreshTtsStatus(true);
    const blocked = () => !!cur.missing && !cur.allIn && !!ttsRt.status && ttsRt.status.generateBlocked === 'login';
    const cfg = (state.account && state.account.config) || {};
    const canRegister = cfg.registrationMode !== 'closed';
    const quote = text.length > 70 ? `${text.slice(0, 34)}……${text.slice(-30)}` : text;
    const where = heading ? `${title}・${heading}` : title;
    const prefRate = ttsPrefs().rate;
    let rate = prefRate || v.rate || 1; let rateTouched = false; let busy = false; let seq = 0; let api = null;
    const view = () => {
      const range = ['範圍', `${where}・${play.length} 句${d.flags && d.flags.extended ? '（已補成完整句子）' : ''}`];
      const voiceRow = voices.length > 1 ? [] : [['音色', cur.voice.name]]; // 只有一個音色時不放選項，寫出來就好
      if (busy) return { title: '存成離線朗讀', rows: [range, ...voiceRow, ['大小', '計算中…']], note: '', ok: '存下來', okDisabled: true, alt: '' };
      if (blocked()) {
        return {
          title: '需要登入才能存這段',
          rows: [range, ...voiceRow, ['還沒生成', `${cur.missing} 句`]],
          note: `這段有 ${cur.missing} 句還沒有朗讀音檔，登入後才能生成${canRegister ? '；第一次使用也按「登入」，填 Email 就能建立帳號' : ''}。沒登入也能存聽經目錄裡已經準備好的經文${voices.length > 1 ? '，或換一個已經準備好的音色' : ''}。`,
          ok: '登入', okDisabled: false, alt: ''
        };
      }
      return {
        title: '存成離線朗讀',
        rows: [range, ...voiceRow, ['大小', cur.allIn ? '已含在整篇下載，不另佔空間' : `約 ${fmtTtsSize(cur.ms * TTS_BYTES_PER_MS)}・約 ${fmtTtsSecs(cur.ms)}`]]
          .concat(cur.missing && !cur.allIn ? [['生成', `${cur.missing} 句還沒生成，要先生成（約 ${fmtTtsSecs(cur.missing * 9000)}）`]] : []),
        note: '存在這台裝置，沒有網路也能聽。語速只影響播放，之後在朗讀面板改也不必重新下載。',
        ok: '存下來', okDisabled: false, alt: cur.hasWhole ? '' : '改存整篇'
      };
    };
    const syncRate = (root) => { const box = root.querySelector('.tts-psheet-rates'); if (box) box.innerHTML = passageRateButtons(rate); };
    const ok = await passageSheet(Object.assign({
      quote,
      pick: passagePickHtml(voices, v.id, rate),
      ready: (x) => { api = x; },
      onPick: async (e) => {
        const root = api && api.root; if (!root) return;
        if (e.type === 'click') {
          const sb = e.target.closest('.tts-voice-sample'); if (sb) { e.preventDefault(); ttsPlaySample(sb.dataset.sample); return; }
          const rb = e.target.closest('[data-psr]');
          if (rb) { rate = Number(rb.dataset.psr); rateTouched = true; syncRate(root); const nb = root.querySelector(`[data-psr="${rate}"]`); if (nb) nb.focus(); }
          return;
        }
        if (e.type !== 'change' || e.target.name !== 'ttsPsVoice') return;
        const nv = voices.find(x => x.id === e.target.value); if (!nv || nv.id === cur.voice.id) return;
        if (!rateTouched && !prefRate) { rate = nv.rate || 1; syncRate(root); } // 沒自己選語速：跟著音色的預設語速
        const ticket = ++seq;
        if (!resolved.has(nv.id)) { busy = true; api.set(view()); }
        try {
          const dd = await resolveFor(nv);
          if (ticket !== seq) return;
          cur = infoFor(nv, dd);
        } catch (err) {
          if (ticket !== seq) return;
          const back = root.querySelector(`input[name="ttsPsVoice"][value="${CSS.escape(cur.voice.id)}"]`); if (back) back.checked = true;
          showToast(navigator.onLine === false ? '目前沒有網路，換不了音色' : `換音色失敗：${err.message}`, 'warning', 4000);
        }
        busy = false; api.set(view());
      }
    }, view()));
    if (!ok && passRt.sheetChoice === 'alt') { const sl = window.getSelection(); if (sl) sl.removeAllRanges(); ttsDownloadOffline(path, cur.voice.id); return; }
    if (!ok) return;
    if (blocked()) { openAccountAuth('login', { desc: '登入後再選一次那段經文，就能存成離線朗讀。' }); return; }
    const sel = window.getSelection(); if (sel) sel.removeAllRanges();
    const pl = cur.play;
    const rec = {
      id: `p${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`,
      path, title, heading, voice: cur.voice.id, voiceName: cur.voice.name, rate: TTS_RATES.includes(rate) ? rate : 1, a, b,
      line: pl[0].line, endLine: pl[pl.length - 1].endLine || pl[pl.length - 1].line,
      first: ttsPassageAnchor(pl[0]), last: ttsPassageAnchor(pl[pl.length - 1]),
      n: pl.length, ms: cur.ms, text: text.slice(0, 60), shas: pl.map(s => s.sha), sz: [], bytes: 0, docKeys: [], at: Date.now(), state: 'loading'
    };
    ttsTrack('feature', { key: 'offline-passage' });
    const list = ttsPassages(); list.push(rec); ttsSavePassages(list);
    ttsPassageDownload(rec, pl, cur.allIn);
  }

  /** 頁邊記號定位用：句子的行號與位移（ttsLocate 用得到的欄位）。 */
  function ttsPassageAnchor(s) { return { i: s.i, line: s.line, endLine: s.endLine, a: s.a, b: s.b, text: s.text, kind: s.kind }; }

  function fmtTtsSecs(ms) {
    const s = Math.max(1, Math.round(ms / 1000));
    return s < 60 ? `${s} 秒` : `${Math.round(s / 60)} 分鐘`;
  }

  function ttsPassageUpdate(id, patch) {
    const list = ttsPassages(); const p = list.find(x => x.id === id);
    if (!p) return null;
    Object.assign(p, patch); ttsSavePassages(list);
    return p;
  }

  /** 下載（或補下載）一段：生成 → 音檔 → 斷句 → 經文。sents：這段的句子（有 i、sha、text…）。 */
  async function ttsPassageDownload(rec, sents, quiet) {
    if (passRt.busy.has(rec.id)) return;
    ttsRequestPersistentStorage();
    passRt.busy.set(rec.id, { done: 0, total: sents.length });
    ttsPassagesChanged();
    if (!ttsRt.offlineListener) ttsRt.offlineListener = ttsListenerId('o');
    let failed = 0; let stop = '';
    const shas = []; const sz = []; let bytes = 0;
    try {
      const cache = await caches.open(TTS_OFFLINE_CACHE);
      for (let i = 0; i < sents.length && !stop; i += 8) {
        if (!ttsPassages().some(x => x.id === rec.id)) return; // 下載中被移除
        const batch = sents.slice(i, i + 8);
        const need = batch.filter(s => !s.cached);
        if (need.length) {
          const got = await ttsEnsureFor(rec.path, rec.voice, need);
          const bad = need.map(s => got.get(s)).find(x => ['login', 'quota', 'unavailable'].includes(x));
          if (bad) { stop = bad; break; }
          for (const s of need) if (got.get(s) !== 'ready') failed++;
        }
        ttsPartialAdd('p:' + rec.id, batch.filter(s => s.cached && s.sha).map(s => s.sha));
        for (const s of batch) {
          if (!s.cached || !s.sha) continue;
          const url = `/api/tts/audio/${s.sha}`;
          let n = 0;
          try {
            const hit = await cache.match(url);
            if (hit) n = Number(hit.headers.get('content-length')) || 0;
            else {
              const res = await fetchRetry429(url);
              if (res && res.ok) { n = Number(res.headers.get('content-length')) || 0; await cache.put(url, res); } else { failed++; continue; }
            }
          } catch (err) { if (err && err.name === 'QuotaExceededError') throw err; failed++; continue; }
          shas.push(s.sha); sz.push(n); bytes += n;
        }
        passRt.busy.set(rec.id, { done: Math.min(sents.length, i + batch.length), total: sents.length });
        schedulePassageMarks(); renderOfflinePanes();
      }
      let docKeys = [];
      if (!stop && !failed) {
        try { docKeys = await ttsSavePassageDoc(rec, sents, cache); } catch (err) { failed++; log.warn('離線段落存經文失敗', err); }
        for (const u of ['/api/tts/status', '/api/tree-lite', '/api/tts/silence.wav']) await fetchRetry429(u).catch(() => null);
      }
      const ok = !stop && !failed;
      const p = ttsPassageUpdate(rec.id, { shas: shas.length ? shas : rec.shas, sz, bytes, docKeys: docKeys.length ? docKeys : (rec.docKeys || []), state: ok ? 'ready' : 'partial' });
      if (p && ok) ttsPartialDrop('p:' + rec.id); // 句子都記進段落紀錄了
      if (!p) return;
      if (ok) {
        if (!quiet || !ttsWholeRec(rec.path, rec.voice)) showToast(`已存成離線朗讀・${p.n} 句 ${fmtTtsSize(ttsPassageOwnBytes(p) || bytes)}`, 'success', TOAST_ACTION_MIN_MS, { action: { label: '查看', onClick: () => openLibrary('offline') } });
        else showToast('已存成離線朗讀（已含在整篇下載，不另佔空間）', 'success', TOAST_ACTION_MIN_MS, { action: { label: '查看', onClick: () => openLibrary('offline') } });
      } else {
        const why = stop === 'login' ? '有些句子還沒生成，登入後才能存' : stop === 'quota' ? '這一小時的生成額度用完了，稍後再補' : stop === 'unavailable' ? '朗讀服務暫時無法使用，稍後再補' : `${failed} 句沒存到，連上網路後可以補下載`;
        showToast(`離線段落未完成：${why}`, 'warning', 6000, stop === 'login' ? { action: { label: '登入', onClick: () => openAccountAuth('login') } } : { action: { label: '查看', onClick: () => openLibrary('offline') } });
      }
    } catch (err) {
      ttsPassageUpdate(rec.id, { state: 'partial' });
      log.error('離線段落下載失敗', err);
      showToast(`離線段落下載失敗：${ttsOfflineErrorText(err)}`, 'error', 5000);
    } finally {
      passRt.busy.delete(rec.id);
      ttsPassagesChanged();
    }
  }

  /** 段落的斷句（給播放用）與經文（打開那部經用）存進離線快取，回傳存了哪些鍵。 */
  async function ttsSavePassageDoc(rec, sents, cache) {
    const keys = [];
    const pk = ttsPassageKey(rec.id);
    const meta = { v: 1, id: rec.id, path: rec.path, voice: rec.voice, sentences: sents.map(s => Object.assign({}, s, { cached: true })) };
    await cache.put(pk, new Response(JSON.stringify(meta), { headers: { 'Content-Type': 'application/json; charset=utf-8' } }));
    keys.push(pk);
    const enc = encodeURIComponent(rec.path);
    const save = async (href, optional) => {
      const key = offlineCacheKey(href);
      if (await cache.match(key)) { keys.push(key); return cache.match(key); } // 整篇或別段已經存過
      const res = await fetchRetry429(href);
      if (!res || !res.ok) { if (optional) return null; throw new Error(`經文存檔失敗（HTTP ${res ? res.status : '—'}）`); }
      await cache.put(key, res.clone());
      keys.push(key);
      return res;
    };
    if (isVirtualizedFile(rec.path)) {
      const si = await (await save(`/api/section-index?path=${enc}`)).json();
      const chunks = (si && si.chunks) || [];
      chunks.forEach((c, i) => {
        const next = chunks[i + 1] ? chunks[i + 1].lineStart : Infinity;
        c.keep = i === 0 || (c.lineStart <= rec.endLine && next > rec.line); // 第一塊＋段落所在的區塊
      });
      for (const c of chunks) if (c.keep) await save(`/api/render-chunk?path=${enc}&from=${c.from}&to=${c.to}`);
    } else {
      await save(`/api/render?path=${enc}`);
    }
    await save(`/api/kepan?path=${enc}`, true).catch(() => null);
    return keys;
  }

  async function ttsPassageSentences(p) {
    try {
      const res = await (await caches.open(TTS_OFFLINE_CACHE)).match(ttsPassageKey(p.id));
      if (!res) return null;
      const m = await res.json();
      return m && Array.isArray(m.sentences) && m.sentences.length ? m.sentences : null;
    } catch (_) { return null; }
  }

  /** 補下載（之前沒存完的段落）。 */
  async function ttsPassageRetry(id) {
    const p = ttsPassages().find(x => x.id === id); if (!p) return;
    let sents = null;
    try {
      const d = await ttsApi('/api/tts/resolve', { path: p.path, voice: p.voice, start: p.a, end: p.b, exact: false });
      sents = ((d && d.sentences) || []).filter(s => s.kind !== 'skip' && s.sha);
    } catch (err) { showToast(navigator.onLine === false ? '目前沒有網路，連上網路後再補下載' : `補下載失敗：${err.message}`, 'warning'); return; }
    if (!sents.length) { showToast('找不到這段經文了，可能已經改版', 'warning'); return; }
    ttsPassageUpdate(id, { state: 'loading', n: sents.length, shas: sents.map(s => s.sha), first: ttsPassageAnchor(sents[0]), last: ttsPassageAnchor(sents[sents.length - 1]) });
    ttsPassageDownload(Object.assign({}, p, { n: sents.length }), sents, true);
  }

  /**
   * 請瀏覽器把離線朗讀當成「持久儲存」：沒有網路很久、手機空間吃緊時，瀏覽器才不會自己清掉
   * （沒持久化的網站資料，空間不足時可能被整批刪除）。只問一次結果；瀏覽器不給也照常存。
   */
  function ttsRequestPersistentStorage() {
    try {
      if (passRt.persistAsked || !navigator.storage || !navigator.storage.persist) return;
      passRt.persistAsked = true;
      navigator.storage.persisted().then(ok => ok || navigator.storage.persist()).catch(() => {});
    } catch (_) {}
  }

  /** 停掉正在進行的整篇下載（段落下載看到清單裡沒有自己就會停）。 */
  function ttsCancelOfflineDownload() {
    ttsRt.offlineToken = (ttsRt.offlineToken || 0) + 1; ttsRt.offlineBusy = false;
    if (ttsRt.offlineJob) { ttsRt.offlineJob = null; renderOfflinePanes(); }
    if (ttsRt.offlineCtl) { try { ttsRt.offlineCtl.abort(); } catch (_) {} ttsRt.offlineCtl = null; }
    if (ttsRt.offlineListener) ttsCancelServer(ttsRt.offlineListener, ttsRt.offlineToken); // 還沒生成的句子不再排在 audio.cpp 前面
  }

  /** 這台裝置上的離線朗讀：段落幾段、整篇幾篇（登出前的提示用）。 */
  function ttsOfflineCounts() {
    return { passages: ttsPassages().length, whole: Object.keys(ttsOfflineMap()).length };
  }

  /**
   * 登出時清掉這台裝置上的全部離線朗讀（2026-12-08 使用者要求）：段落清單、整篇下載紀錄、
   * 離線快取裡的音檔／斷句／經文，並停掉還在跑的下載。共用裝置上下一個人就看不到。
   * 主題、字級、朗讀偏好等設定不動；一般播放留下的朗讀快取（不是「離線」內容）也不動。
   */
  async function ttsClearAllOffline() {
    let cleared = true;
    ttsCancelOfflineDownload();
    passRt.busy.clear();
    storage.remove(STORAGE_KEYS.TTS_PASSAGES);
    storage.remove(STORAGE_KEYS.TTS_OFFLINE);
    storage.remove(STORAGE_KEYS.TTS_OFFLINE_PARTIAL);
    try { if (window.caches) await caches.delete(TTS_OFFLINE_CACHE); } catch (err) { cleared = false; log.warn('離線朗讀清除失敗', err); }
    if (ttsRt.offlineDocs) ttsRt.offlineDocs.clear();
    ttsRt.offlineMsg = '';
    if ($('ttsPanel') && !$('ttsPanel').hidden) renderTtsOffline('');
    ttsPassagesChanged();
    return cleared;
  }

  async function ttsRemovePassage(id, quiet) {
    const list = ttsPassages(); const p = list.find(x => x.id === id);
    if (!p) return;
    passRt.busy.delete(id);
    const use = ttsOfflineInUse(null, id);
    ttsSavePassages(list.filter(x => x.id !== id));
    const part = ttsPartialDrop('p:' + id);
    let removed = true;
    const mine = new Set([...(p.shas || []), ...((part && part.shas) || [])]);
    try {
      const cache = await caches.open(TTS_OFFLINE_CACHE);
      for (const s of mine) if (s && !use.shas.has(s)) await cache.delete(`/api/tts/audio/${s}`);
      for (const k of p.docKeys || []) if (!use.docs.has(k)) await cache.delete(k);
      await cache.delete(ttsPassageKey(id));
    } catch (err) { removed = false; log.warn('離線段落刪除失敗', err); }
    if (ttsRt.offlineDocs) ttsRt.offlineDocs.clear();
    if (!quiet) showToast(removed ? '已移除這段離線朗讀' : '已從清單移除，但有些離線檔刪不掉，仍佔著空間', removed ? 'success' : 'warning');
  }

  // ── 播放 ──
  async function ttsPlayPassage(p, queue) {
    ttsUnlock(); // 在使用者手勢內先解鎖 iOS 的 <audio>
    const sents = await ttsPassageSentences(p);
    if (!sents) { showToast(ttsPassageState(p) === 'loading' ? '這段還在下載，稍等一下' : '這段的離線資料不完整，請在離線清單補下載', 'warning', 4000); return; }
    try { if (state.currentFile !== p.path) await openFile(p.path, p.line); else if (window.mdwScrollToLine) window.mdwScrollToLine(p.line); else scrollToLine(p.line); } catch (_) { return; }
    if (state.currentFile !== p.path) return;
    ttsRt.nextPassage = { id: p.id, name: ttsPassageName(p), heading: p.heading || '', queue: queue || null, voice: p.voice, rate: TTS_RATES.includes(p.rate) ? p.rate : 0 };
    ttsSetStartMode('passage');
    await ttsBegin(async (token) => {
      if (token !== ttsRt.token) return -1;
      ttsRt.items = sents.map(s => Object.assign({}, s, { cached: true }));
      ttsRt.endIndex = ttsRt.items.length - 1; // 只念這段就停
      ttsRt.selFrom = ttsRt.items[0].i; ttsRt.selTo = ttsRt.items[ttsRt.items.length - 1].i;
      ttsRt.selOnly = true; ttsRt.flags = {};
      return ttsNextPlayable(0, 1);
    });
    ttsRt.nextPassage = null;
    ttsAnnounce(`播放離線段落${p.heading ? ` ${p.heading}` : ''}，${p.n} 句，播完停止`);
  }

  // ── 離線段落「下載音檔」：多句接成一個檔 ──
  // 只用已經存在的音檔（先找離線快取，沒有才向伺服器拿現成檔），絕不重新生成；
  // 接檔在瀏覽器裡做（audio-join.js：m4a 直接重包裝，不重新編碼），所以斷網也能下載。

  /** 句子之間的停頓，跟播放時一樣（標題前後、換偈頌較長）。 */
  function ttsPassageGaps(list) {
    return list.slice(0, -1).map((cur, i) => {
      const nx = list[i + 1];
      const block = nx.kind === 'heading' || cur.kind === 'heading' || (cur.g && cur.g !== nx.g);
      return block ? TTS_GAP_BLOCK_MS : TTS_GAP_MS;
    });
  }

  function ttsPassageAudioName(p) {
    const J = window.AudioJoin;
    const doc = ttsDocTitleOf(p.path);
    const name = ttsPassageName(p);
    return J.safeFileName(name.startsWith(doc) ? name : `${doc}・${name}`, 32);
  }

  /** 把一段的每句音檔讀出來，接成一個檔。回傳 { blob, name, ms, ext } */
  async function ttsPassageBuildAudio(p, onProgress) {
    if (!window.AudioJoin && window.MdwLazy) await window.MdwLazy.ensure('audio-join.js').catch(() => {});
    const J = window.AudioJoin;
    if (!J) throw new Error('接檔元件沒載入，請重新整理頁面');
    const sents = await ttsPassageSentences(p);
    if (!sents) throw new Error(ttsPassageState(p) === 'loading' ? '這段還在下載，稍等一下' : '這段的離線資料不完整，請先補下載');
    const list = sents.filter(s => s.sha);
    if (!list.length) throw new Error('這段沒有可以朗讀的句子');
    const cache = await caches.open(TTS_OFFLINE_CACHE);
    const clips = [];
    for (let i = 0; i < list.length; i++) {
      const url = `/api/tts/audio/${list[i].sha}`;
      let res = await cache.match(url);
      if (!res) { // 快取被清掉了：向伺服器拿現成的檔（伺服器只給已生成的，不會排生成）
        res = await fetchRetry429(url).catch(() => null);
        if (res && res.ok) { try { await cache.put(url, res.clone()); } catch (_) {} }
      }
      if (!res || !res.ok) throw new Error(`第 ${i + 1} 句的音檔不在這台裝置上${navigator.onLine === false ? '（目前沒有網路）' : ''}，請先補下載`);
      clips.push(new Uint8Array(await res.arrayBuffer()));
      if (onProgress && (i % 10 === 9 || i === list.length - 1)) onProgress(i + 1, list.length);
    }
    const gaps = ttsPassageGaps(list);
    const v = ttsVoices().find(x => x.id === p.voice);
    const meta = { title: ttsPassageName(p), album: ttsDocTitleOf(p.path), artist: `${state.siteName || 'mdWebview'}${v || p.voiceName ? ` · ${v ? v.name : p.voiceName}` : ''}` };
    let out = J.joinM4a(clips, gaps, meta);
    if (!out) out = await ttsJoinDecoded(clips, gaps); // 不是同格式的 m4a：解碼後寫 WAV
    return { blob: new Blob([out.bytes], { type: out.type }), name: `${ttsPassageAudioName(p)}.${out.ext}`, ms: out.ms, ext: out.ext };
  }

  /** 後備：用 Web Audio 解碼每句（WAV／MP3／參數不同的 m4a），接成 24 kHz 單聲道 WAV。 */
  async function ttsJoinDecoded(clips, gaps) {
    const Ctx = window.OfflineAudioContext || window.webkitOfflineAudioContext;
    if (!Ctx) throw new Error('這個瀏覽器不能合併音檔');
    const rate = 24000;
    const ctx = new Ctx(1, rate, rate);
    const chunks = [];
    for (const c of clips) {
      const buf = await new Promise((resolve, reject) => {
        const pr = ctx.decodeAudioData(c.buffer.slice(c.byteOffset, c.byteOffset + c.byteLength), resolve, reject);
        if (pr && pr.then) pr.then(resolve, reject);
      });
      const ch = buf.getChannelData(0);
      if (buf.numberOfChannels > 1) { const r = buf.getChannelData(1); const m = new Float32Array(ch.length); for (let i = 0; i < m.length; i++) m[i] = (ch[i] + r[i]) / 2; chunks.push(m); } else chunks.push(ch);
    }
    return window.AudioJoin.joinPcm(chunks, rate, gaps);
  }

  function ttsSaveBlobAs(blob, name) {
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob); a.download = name; a.rel = 'noopener'; a.hidden = true;
    a.addEventListener('click', (e) => e.stopPropagation()); // 不讓全站的連結攔截（站內導覽）吃掉檔名
    document.body.appendChild(a); a.click(); a.remove();
    setTimeout(() => URL.revokeObjectURL(a.href), 60000);
  }

  /**
   * 「下載音檔」：桌機直接存檔；手機（能分享檔案時）先合併，再給一個「儲存／分享」按鈕，
   * 按下去叫系統分享選單（iPhone 可選「儲存到檔案」或傳到 LINE）。
   * 合併要一點時間，過了使用者手勢的時效 iOS 會擋分享，所以需要第二次點按。
   */
  async function ttsPassageSaveAudio(p) {
    if (passRt.exporting) { showToast('正在合併另一段音檔，稍等一下', 'info'); return; }
    passRt.exporting = p.id;
    let res;
    const busy = showToast(`正在合併 ${p.n} 句音檔…`, 'info', 0);
    try {
      res = await ttsPassageBuildAudio(p);
    } catch (err) {
      busy.dismiss();
      showToast(`沒辦法下載音檔：${err.message}`, 'warning', 6000, { action: { label: '查看', onClick: () => openLibrary('offline') } });
      return;
    } finally { passRt.exporting = ''; }
    busy.dismiss();
    ttsTrack('feature', { key: 'offline-passage-audio' });
    const file = typeof File === 'function' ? new File([res.blob], res.name, { type: res.blob.type }) : null;
    let canShare = false;
    try { canShare = !!(file && isPhoneOrTablet() && navigator.canShare && navigator.canShare({ files: [file] })); } catch (_) {}
    const size = fmtTtsSize(res.blob.size);
    if (!canShare) {
      ttsSaveBlobAs(res.blob, res.name);
      showToast(`已下載音檔・${fmtTtsDur(res.ms)}・${size}`, 'success', 4000);
      return;
    }
    const go = await passageSheet({
      title: '音檔準備好了', quote: res.name,
      rows: [['長度', fmtTtsDur(res.ms)], ['大小', size], ['句數', `${p.n} 句`]],
      note: '按「儲存／分享」後，在選單選「儲存到檔案」存在手機上，或直接傳到 LINE 等 App。',
      ok: '儲存／分享', cancel: '改用下載'
    });
    if (!go) { if (passRt.sheetChoice === 'no') ttsSaveBlobAs(res.blob, res.name); return; }
    try { await navigator.share({ files: [file], title: res.name }); }
    catch (err) { if (err && err.name !== 'AbortError') { ttsSaveBlobAs(res.blob, res.name); showToast('分享沒有成功，已改成下載音檔', 'info', 4000); } }
  }

  function fmtTtsDur(ms) {
    const s = Math.max(1, Math.round((ms || 0) / 1000));
    return s >= 3600 ? `${Math.floor(s / 3600)} 小時 ${Math.round(s % 3600 / 60)} 分` : s >= 60 ? `${Math.floor(s / 60)} 分 ${s % 60} 秒` : `${s} 秒`;
  }

  /** 依清單順序（經名、行號）一段接一段播。 */
  function ttsPassageQueueAll() {
    const list = ttsPassageSorted().filter(p => ttsPassageState(p) === 'ready');
    if (!list.length) { showToast('還沒有存好的離線段落', 'info'); return; }
    ttsPlayPassage(list[0], list.slice(1).map(p => p.id));
  }

  function ttsPassageSorted() {
    const cur = state.currentFile;
    return ttsPassages().sort((x, y) => (x.path === cur ? 0 : 1) - (y.path === cur ? 0 : 1) || ttsDocTitleOf(x.path).localeCompare(ttsDocTitleOf(y.path), 'zh-Hant') || x.path.localeCompare(y.path) || x.line - y.line);
  }

  /** ttsFinish 呼叫：段落播完的訊息，有排隊就接下一段。 */
  function ttsPassageFinished() {
    const P = ttsRt.passage; if (!P) return '';
    let msg = `離線段落播完了${P.heading ? `（${P.heading}）` : ''}`;
    const q = (P.queue || []).slice();
    while (q.length) {
      const next = ttsPassages().find(x => x.id === q[0] && ttsPassageState(x) === 'ready');
      q.shift();
      if (next) { msg += '，接著播下一段'; setTimeout(() => ttsPlayPassage(next, q), 900); break; }
    }
    return msg;
  }

  // ── 經文頁邊記號：段落開頭一個小耳機＋細線標到段落結尾 ──
  function schedulePassageMarks() {
    clearTimeout(passRt.timer);
    passRt.timer = setTimeout(renderPassageMarks, 140);
  }

  function ensurePassageLayer(body) {
    let layer = $('ttsPassageMarks');
    if (!layer) {
      layer = document.createElement('div');
      layer.id = 'ttsPassageMarks';
      layer.className = 'tts-pmarks';
      layer.setAttribute('data-no-t2s', '');
      layer.addEventListener('click', (e) => {
        const b = e.target.closest('.tts-pmark'); if (!b) return;
        e.preventDefault(); e.stopPropagation();
        showPassageMenu(b);
      });
    }
    if (layer.parentNode !== body.parentNode) body.parentNode.insertBefore(layer, body);
    if (!passRt.ro && window.ResizeObserver) {
      passRt.ro = new ResizeObserver(() => schedulePassageMarks());
      passRt.ro.observe(body);
      window.addEventListener('resize', schedulePassageMarks);
    }
    return layer;
  }

  function renderPassageMarks() {
    // 換了一篇：離線分頁的「本篇」標記與「把本篇整篇存成離線」跟著換
    if (passRt.paneFile !== state.currentFile) { passRt.paneFile = state.currentFile; renderOfflinePanes(); }
    const body = $('markdownBody');
    const layer = $('ttsPassageMarks');
    const path = state.currentFile;
    const list = path && ttsPrefs().passageMarks && document.body.classList.contains('tts-enabled') ? ttsPassages().filter(p => p.path === path) : [];
    if (!body || !body.parentNode || !list.length || !body.offsetParent) { if (layer) layer.textContent = ''; return; }
    const lay = ensurePassageLayer(body);
    const idx = buildHighlightTextIndex(body);
    const origin = lay.getBoundingClientRect();
    const br = body.getBoundingClientRect();
    const areaLeft = (($('content') || body.parentNode).getBoundingClientRect()).left;
    let html = '';
    for (const p of list) {
      const l1 = p.first ? ttsLocate(idx, p.first) : null;
      if (!l1) continue; // 那一段不在畫面上（大檔還沒載入）
      const l2 = (p.last && ttsLocate(idx, p.last)) || l1;
      const r = hlRangeOf(idx, l1[0], Math.max(l1[1], l2[1])); if (!r) continue;
      const rects = Array.from(r.getClientRects()).filter(x => x.height > 0);
      if (!rects.length) continue;
      const top = rects[0].top - origin.top;
      const bottom = Math.max(...rects.map(x => x.bottom)) - origin.top;
      const x = Math.max(areaLeft - origin.left + 2, br.left - origin.left - 24);
      const st = ttsPassageState(p); const prog = passRt.busy.get(p.id);
      const label = `離線段落：${ttsPassageName(p)}，${p.n} 句${st === 'loading' ? `，下載中${prog ? ` ${prog.done}／${prog.total}` : ''}` : st === 'partial' ? '，還沒存完' : ''}`;
      html += `<button type="button" class="tts-pmark ${st}" data-pmark="${escHtml(p.id)}" style="left:${Math.round(x)}px;top:${Math.round(top)}px;height:${Math.max(22, Math.round(bottom - top))}px" aria-label="${escHtml(label)}" title="${escHtml(label)}">`
        + `<svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" aria-hidden="true"><path d="M4 15v-3a8 8 0 0116 0v3"/><rect x="3" y="14" width="4" height="6.5" rx="1.5"/><rect x="17" y="14" width="4" height="6.5" rx="1.5"/></svg><i aria-hidden="true"></i></button>`;
    }
    lay.innerHTML = html;
  }

  function hidePassageMenu() { if (passRt.menu) passRt.menu.hidden = true; }

  function showPassageMenu(btn) {
    const p = ttsPassages().find(x => x.id === btn.getAttribute('data-pmark')); if (!p) return;
    let m = passRt.menu;
    if (!m) {
      m = passRt.menu = document.createElement('div');
      m.className = 'tts-pmenu'; m.setAttribute('role', 'menu'); m.hidden = true;
      document.body.appendChild(m);
      m.addEventListener('click', (e) => {
        const b = e.target.closest('[data-pm]'); if (!b) return;
        const q = ttsPassages().find(x => x.id === m.dataset.id);
        hidePassageMenu();
        if (!q) return;
        if (b.dataset.pm === 'play') ttsPlayPassage(q);
        else if (b.dataset.pm === 'retry') ttsPassageRetry(q.id);
        else if (b.dataset.pm === 'save-audio') ttsPassageSaveAudio(q);
        else if (b.dataset.pm === 'list') openLibrary('offline');
        else if (b.dataset.pm === 'del') ttsRemovePassage(q.id);
      });
      document.addEventListener('pointerdown', (e) => { if (!m.hidden && !m.contains(e.target) && !e.target.closest('.tts-pmark')) hidePassageMenu(); }, true);
      document.addEventListener('keydown', (e) => { if (e.key === 'Escape' && !m.hidden) hidePassageMenu(); });
    }
    const st = ttsPassageState(p);
    m.dataset.id = p.id;
    m.innerHTML = `<div class="tts-pmenu-head">${escHtml(p.heading || ttsDocTitleOf(p.path))}・${p.n} 句${st === 'loading' ? '・下載中' : ''}</div>`
      + (st === 'partial' ? '<button type="button" role="menuitem" data-pm="retry">補下載</button>' : `<button type="button" role="menuitem" data-pm="play"${st === 'loading' ? ' disabled' : ''}>▶ 播放這段</button>`)
      + (st === 'ready' ? '<button type="button" role="menuitem" data-pm="save-audio">下載音檔</button>' : '')
      + '<button type="button" role="menuitem" data-pm="list">離線清單</button><button type="button" role="menuitem" data-pm="del">移除離線檔</button>';
    m.hidden = false;
    const r = btn.getBoundingClientRect();
    const w = m.offsetWidth; const h = m.offsetHeight;
    m.style.left = `${Math.max(8, Math.min(window.innerWidth - w - 8, r.left))}px`;
    m.style.top = `${Math.max(8, Math.min(window.innerHeight - h - 8, r.top + 24))}px`;
    const first = m.querySelector('button:not([disabled])'); if (first) first.focus({ preventScroll: true });
  }

  // ── 「離線」分頁：整篇與段落、空間用量 ──
  function offlineEntries() {
    const groups = new Map();
    const add = (path) => { if (!groups.has(path)) groups.set(path, { path, title: ttsDocTitleOf(path), whole: [], parts: [] }); return groups.get(path); };
    const voiceName = (id) => { const v = ttsVoices().find(x => x.id === id); return v ? v.name : id; };
    for (const [k, r] of Object.entries(ttsOfflineMap())) {
      const i = k.indexOf('|'); if (i < 0) continue;
      add(k.slice(i + 1)).whole.push({ key: k, voice: k.slice(0, i), voiceName: voiceName(k.slice(0, i)), r });
    }
    for (const p of ttsPassageSorted()) add(p.path).parts.push(p);
    const cur = state.currentFile;
    return [...groups.values()].sort((x, y) => (x.path === cur ? 0 : 1) - (y.path === cur ? 0 : 1) || x.title.localeCompare(y.title, 'zh-Hant'));
  }

  function offlineCount() { return Object.keys(ttsOfflineMap()).length + ttsPassages().length; }

  function updateOfflineCounts() {
    const n = offlineCount();
    for (const id of ['spCountOffline', 'libraryCountOffline']) setTabCount(id, n);
  }

  function offlinePaneHosts() {
    const out = [];
    const sp = $('notesPanelOffline'); if (sp && !sp.hidden) out.push(sp);
    const dr = $('libraryOfflinePane'); if (dr && !dr.hidden) out.push(dr);
    return out;
  }

  function renderOfflinePanes() {
    for (const h of offlinePaneHosts()) renderOfflinePane(h);
    document.dispatchEvent(new CustomEvent('mdw:offline-changed')); // 簡易模式的離線清單
  }

  /** 簡易模式的離線清單：正在下載的、存好的（data-offl 的動作與這裡相同，按了交給 onOfflinePaneClick）。 */
  function offlineSimpleList() {
    const items = [];
    for (const g of offlineEntries()) {
      for (const w of g.whole) items.push({ act: 'play-whole', key: w.key, path: g.path, title: g.title, sub: g.whole.length > 1 ? `整部經・${w.voiceName}` : '整部經' });
      for (const p of g.parts) {
        const st = ttsPassageState(p);
        items.push({ act: st === 'partial' ? 'retry' : 'play', id: p.id, path: g.path, title: ttsPassageName(p), busy: st === 'loading',
          sub: st === 'loading' ? '正在存…' : st === 'partial' ? '還沒存完，按一下繼續存' : `一段・${g.title}` });
      }
    }
    return { job: ttsRt.offlineJob, items };
  }

  /** 這一篇可以存成整篇離線（有朗讀、瀏覽器能存、還沒存過）。 */
  function canSaveOffline(path) {
    const v = ttsVoice();
    return !!(path && v && window.caches && ttsEnabled() && !/^dict:/.test(path) && !isHtmlPage(path) && !ttsWholeRec(path, v.id));
  }

  const OFFL_PLAY = '<svg width="14" height="14" viewBox="0 0 16 16" fill="currentColor" aria-hidden="true"><path d="M4 2.8v10.4a.6.6 0 00.9.52l8.6-5.2a.6.6 0 000-1.04L4.9 2.28A.6.6 0 004 2.8z"/></svg>';

  const OFFL_DL = '<svg width="14" height="14" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M8 2.5v8M4.5 7.5 8 11l3.5-3.5M3 13.5h10"/></svg>';

  /**
   * 離線分頁最上面：整篇下載的進度（可取消），或「把本篇整篇存成離線」按鈕。
   * 整篇和段落都在這裡管理，不必再到朗讀面板找。
   */
  function offlinePaneTop() {
    const job = ttsRt.offlineJob;
    if (job) {
      const prog = job.total ? `已下載 ${job.done}／${job.total} 句${job.bytes ? `・${fmtTtsSize(job.bytes)}` : ''}` : '正在整理句子…';
      const pct = job.total ? Math.round(job.done / job.total * 100) : 0;
      return `<div class="offl-job" role="status"><div class="offl-job-top"><span class="offl-q"><span class="offl-badge">整篇</span>${escHtml(job.title)}</span><button type="button" class="offl-btn" data-offl="cancel-whole">取消</button></div>`
        + `<div class="offl-meter" aria-hidden="true"><b class="w" style="width:${pct}%"></b></div><small>${escHtml(prog)}</small></div>`;
    }
    const path = state.currentFile;
    if (!path || /^dict:/.test(path) || !window.caches || !ttsEnabled()) return '';
    const v = ttsVoice(); if (!v || ttsWholeRec(path, v.id)) return '';
    return `<div class="offl-add"><button type="button" class="offl-btn primary" data-offl="add-whole">${OFFL_DL}把本篇整篇存成離線</button><small>${escHtml(ttsDocTitleOf(path))}・${escHtml(v.name)}</small></div>`;
  }

  function renderOfflinePane(host) {
    const groups = offlineEntries();
    const open = host.dataset.open || '';
    let wholeBytes = 0; let partBytes = 0; let nWhole = 0; let nPart = 0;
    for (const g of groups) {
      for (const w of g.whole) { wholeBytes += w.r.bytes || 0; nWhole++; }
      for (const p of g.parts) { partBytes += ttsPassageOwnBytes(p); nPart++; }
    }
    const top = offlinePaneTop();
    if (!groups.length) {
      const hint = ttsRt.offlineJob ? '下載完成後會列在這裡，沒有網路也能聽。'
        : `${top ? '按上面的按鈕把這部經整篇存下來；或選' : '打開一部經，在這裡把整篇存成離線；或選'}一段經文，在選字彈窗的「更多」按「存成離線朗讀」。存好的內容沒有網路也能聽。`;
      host.innerHTML = `${top}<div class="offl-empty"><p>${ttsRt.offlineJob ? '正在下載整篇。' : '還沒有離線朗讀。'}</p><p>${hint}</p></div>`;
      return;
    }
    const total = wholeBytes + partBytes;
    const pct = (n) => total ? Math.max(n ? 2 : 0, Math.round(n / total * 100)) : 0;
    let html = top + `<div class="offl-store"><div class="offl-store-top"><span>已用 <b>${fmtTtsSize(total || 1)}</b></span><small id="offlQuota-${host.id}"></small></div>`
      + `<div class="offl-meter" aria-hidden="true"><b class="w" style="width:${pct(wholeBytes)}%"></b><b class="p" style="width:${pct(partBytes)}%"></b></div>`
      + `<div class="offl-legend">${nWhole ? `<span><i class="w"></i>整篇 ${nWhole} 部・${fmtTtsSize(wholeBytes || 1)}</span>` : ''}${nPart ? `<span><i class="p"></i>段落 ${nPart} 段・${partBytes ? fmtTtsSize(partBytes) : '含在整篇'}</span>` : ''}</div></div>`;
    for (const g of groups) {
      const sub = [g.whole.length ? '整篇' : '', g.parts.length ? `${g.parts.length} 段` : ''].filter(Boolean).join('＋');
      html += `<div class="offl-group"><h3 class="offl-gt" title="${escHtml(g.path)}">${escHtml(g.title)}${g.path === state.currentFile ? '<span class="offl-here">本篇</span>' : ''}</h3><small>${escHtml(sub)}</small></div>`;
      for (const w of g.whole) {
        const rid = `w:${w.key}`; const isOpen = open === rid;
        const partial = !Array.isArray(w.r.docKeys);
        html += `<div class="offl-row${isOpen ? ' open' : ''}"><button type="button" class="offl-play" data-offl="play-whole" data-k="${escHtml(w.key)}" aria-label="從頭播放 ${escHtml(g.title)}（整篇）">${OFFL_PLAY}</button>`
          + `<button type="button" class="offl-main" data-offl="more" data-k="${escHtml(rid)}" aria-expanded="${isOpen}"><span class="offl-q"><span class="offl-badge">整篇</span>${escHtml(g.title)}</span>`
          + `<span class="offl-m">${(w.r.shas || []).length} 句・${escHtml(w.voiceName)}・${fmtTtsSize(w.r.bytes || 1)}${partial ? '・經文沒存' : ''}</span></button>`
          + `<button type="button" class="offl-more" data-offl="more" data-k="${escHtml(rid)}" aria-expanded="${isOpen}" aria-label="更多：${escHtml(g.title)} 整篇">⋯</button>`
          + (isOpen ? `<div class="offl-acts"><button type="button" data-offl="open" data-path="${escHtml(g.path)}">到經文</button><button type="button" data-offl="del-whole" data-k="${escHtml(w.key)}" class="danger">移除整篇</button></div>` : '')
          + '</div>';
      }
      for (const p of g.parts) {
        const rid = `p:${p.id}`; const isOpen = open === rid;
        const st = ttsPassageState(p); const prog = passRt.busy.get(p.id);
        const own = ttsPassageOwnBytes(p);
        const inWhole = st === 'ready' && !!ttsWholeRec(p.path, p.voice) && own === 0;
        const vn = (p.voiceName || p.voice) + (TTS_RATES.includes(p.rate) && p.rate !== 1 ? ` ${p.rate}×` : '');
        const meta = [p.heading, `${p.n} 句`, vn,
          st === 'loading' ? `下載中 ${prog ? `${prog.done}／${prog.total}` : ''}` : st === 'partial' ? '還沒存完' : (inWhole ? '含在整篇' : fmtTtsSize(own || 1))].filter(Boolean).join('・');
        html += `<div class="offl-row ${st}${isOpen ? ' open' : ''}"><button type="button" class="offl-play" data-offl="${st === 'partial' ? 'retry' : 'play'}" data-id="${escHtml(p.id)}"${st === 'loading' ? ' disabled' : ''} aria-label="${st === 'partial' ? '補下載' : '播放'}：${escHtml(ttsPassageName(p))}">${st === 'partial' ? '↻' : OFFL_PLAY}</button>`
          + `<button type="button" class="offl-main" data-offl="more" data-k="${escHtml(rid)}" aria-expanded="${isOpen}"><span class="offl-q">${escHtml(ttsPassageName(p))}</span><span class="offl-m">${escHtml(meta)}</span></button>`
          + `<button type="button" class="offl-more" data-offl="more" data-k="${escHtml(rid)}" aria-expanded="${isOpen}" aria-label="更多：${escHtml(ttsPassageName(p))}">⋯</button>`
          + (isOpen ? `<div class="offl-acts"><button type="button" data-offl="goto" data-id="${escHtml(p.id)}">到經文</button>`
            + (st === 'ready' ? `<button type="button" data-offl="save-audio" data-id="${escHtml(p.id)}" aria-label="下載音檔：${escHtml(ttsPassageName(p))}（${p.n} 句合成一個檔）">${OFFL_DL}下載音檔</button>` : '')
            + `<button type="button" data-offl="rename" data-id="${escHtml(p.id)}">改名</button>`
            + (ttsWholeRec(p.path, p.voice) ? '' : `<button type="button" data-offl="whole" data-path="${escHtml(p.path)}">改存整篇</button>`)
            + (st === 'partial' ? `<button type="button" data-offl="retry" data-id="${escHtml(p.id)}">補下載</button>` : '')
            + `<button type="button" data-offl="del" data-id="${escHtml(p.id)}" class="danger">移除</button></div>` : '')
          + '</div>';
      }
    }
    html += `<div class="offl-foot">${nPart > 1 ? `<button type="button" class="offl-btn primary" data-offl="queue">${OFFL_PLAY}連續播放全部段落</button>` : ''}<button type="button" class="offl-btn" data-offl="clear">全部移除</button></div>`;
    host.innerHTML = html;
    if (navigator.storage && navigator.storage.estimate) {
      navigator.storage.estimate().then((est) => {
        const el = document.getElementById(`offlQuota-${host.id}`);
        if (el && est && est.quota) el.textContent = `裝置可用約 ${fmtTtsSize(Math.max(0, est.quota - (est.usage || 0)))}`;
      }).catch(() => {});
    }
  }

  async function onOfflinePaneClick(e) {
    const host = e.currentTarget;
    const b = e.target.closest('[data-offl]'); if (!b || b.disabled) return;
    const act = b.dataset.offl; const id = b.dataset.id;
    const p = id ? ttsPassages().find(x => x.id === id) : null;
    const leave = () => { if (isLibraryDrawerOpen()) closeLibrary(false); };
    if (act === 'more') {
      host.dataset.open = host.dataset.open === b.dataset.k ? '' : b.dataset.k;
      renderOfflinePane(host);
      const nb = host.querySelector(`.offl-more[data-k="${CSS.escape(b.dataset.k)}"]`); if (nb) nb.focus({ preventScroll: true });
      return;
    }
    if (act === 'play' && p) { leave(); return ttsPlayPassage(p); }
    if (act === 'retry' && p) return ttsPassageRetry(p.id);
    if (act === 'save-audio' && p) return ttsPassageSaveAudio(p);
    if (act === 'goto' && p) { leave(); return openFile(p.path, p.line); }
    if (act === 'open') { leave(); return openFile(b.dataset.path); }
    if (act === 'play-whole') {
      const k = b.dataset.k; const path = k.slice(k.indexOf('|') + 1);
      leave(); ttsUnlock();
      try { if (state.currentFile !== path) await openFile(path); } catch (_) { return; }
      if (state.currentFile === path) { ttsSetStartMode('offline'); ttsStartFromLine(1); }
      return;
    }
    if (act === 'rename' && p) {
      const name = prompt('段落名稱（清單上顯示的文字）', ttsPassageName(p));
      if (name === null) return;
      ttsPassageUpdate(p.id, { name: name.trim().slice(0, 60) });
      showToast('已改名', 'success');
      return;
    }
    if (act === 'whole') {
      const path = b.dataset.path; leave();
      try { if (state.currentFile !== path) await openFile(path); } catch (_) { return; }
      if (state.currentFile === path) ttsDownloadOffline(path);
      return;
    }
    if (act === 'del' && p) { host.dataset.open = ''; return ttsRemovePassage(p.id); }
    if (act === 'del-whole') {
      const k = b.dataset.k; const i = k.indexOf('|');
      host.dataset.open = '';
      await ttsRemoveOffline(k.slice(i + 1), k.slice(0, i));
      ttsPassagesChanged();
      return;
    }
    if (act === 'queue') { leave(); return ttsPassageQueueAll(); }
    if (act === 'add-whole') { if (state.currentFile) ttsDownloadOffline(state.currentFile); return; }
    if (act === 'cancel-whole') { ttsCancelOfflineDownload(); renderTtsOffline('已取消下載。'); renderOfflinePanes(); return; }
    if (act === 'clear') {
      const n = offlineCount();
      if (!confirm(`確定要移除這台裝置上全部 ${n} 項離線朗讀？之後要聽需要網路。`)) return;
      for (const q of ttsPassages()) await ttsRemovePassage(q.id, true);
      for (const k of Object.keys(ttsOfflineMap())) { const i = k.indexOf('|'); await ttsRemoveOffline(k.slice(i + 1), k.slice(0, i), true); }
      ttsPassagesChanged();
      showToast('已移除全部離線朗讀', 'success');
    }
  }

  function setupOfflinePassages() {
    for (const id of ['notesPanelOffline', 'libraryOfflinePane']) { const el = $(id); if (el) el.addEventListener('click', onOfflinePaneClick); }
    updateOfflineCounts();
    // 另一個分頁存了或移除了段落
    window.addEventListener('storage', (e) => { if (e.key === STORAGE_KEYS.TTS_PASSAGES || e.key === STORAGE_KEYS.TTS_OFFLINE) ttsPassagesChanged(); });
    // 重新整理時還在「下載中」的段落：其實已經停了，改成「還沒存完」
    const list = ttsPassages();
    if (list.some(p => p.state === 'loading')) { list.forEach(p => { if (p.state === 'loading') p.state = 'partial'; }); storage.setJson(STORAGE_KEYS.TTS_PASSAGES, list); }
    // 開啟後閒置時清一次沒有紀錄的離線音檔（不搶開經的頻寬與 I/O）
    if (window.caches) {
      const sweep = () => { ttsSweepOfflineOrphans().catch(() => {}); };
      setTimeout(() => { if (typeof window.requestIdleCallback === 'function') window.requestIdleCallback(sweep, { timeout: 10000 }); else sweep(); }, 20000);
    }
  }

  function syncTtsSettings() {
    const sel = $('settingTtsVoice');
    if (!sel) return;
    const p = ttsPrefs(); const list = ttsVoices();
    sel.innerHTML = list.map(v => `<option value="${escHtml(v.id)}">${escHtml(v.name)}</option>`).join('');
    const def = list.find(v => v.id === p.voice) || list.find(v => v.id === (ttsRt.status && ttsRt.status.defaultVoice)) || list[0];
    if (def) sel.value = def.id;
    $('settingTtsRate').value = String(p.rate || 0);
    $('settingTtsSleep').value = p.sleepDefault || '';
    $('settingTtsFollow').checked = p.follow; $('settingTtsFocusFollow').checked = p.focusFollow;
    $('settingTtsContinue').checked = p.continueNext; $('settingTtsShortcuts').checked = p.shortcuts;
    $('settingTtsSelContinue').checked = p.selContinue; $('settingTtsExact').checked = p.exact;
    if ($('settingTtsPassageMarks')) $('settingTtsPassageMarks').checked = p.passageMarks;
  }

  /** 大綱每一列加「朗讀本節」（hover／focus 才明顯；觸控一直可見）。 */
  function decorateTtsToc() {
    if (!ttsEnabled() || isHtmlPage(state.currentFile)) return;
    document.querySelectorAll('#tocList .toc-item-row[data-target]').forEach(row => {
      if (row.querySelector('.toc-tts-btn')) return;
      const h = document.getElementById(row.dataset.target);
      if (!h || !ttsHeadingLine(h)) return;
      const b = document.createElement('button');
      b.type = 'button'; b.className = 'toc-tts-btn';
      const lab = row.querySelector('.toc-item-label');
      const name = ((lab || row).textContent || '').replace(/\s+/g, ' ').trim().slice(0, 60);
      b.setAttribute('aria-label', `朗讀本節：${name}`); b.title = '朗讀本節';
      b.innerHTML = TTS_ICON.speak;
      b.addEventListener('click', (e) => { e.stopPropagation(); ttsSetStartMode('toc'); const stop = Number(row.dataset.stopLine) || 0; ttsStartFromLine(ttsHeadingLine(h), !stop, stop ? { stopLine: stop } : undefined); });
      row.appendChild(b);
    });
  }

  function setupTtsPhase5() {
    const on = (id, ev, fn) => { const el = $(id); if (el) el.addEventListener(ev, fn); };
    on('ttsSleep', 'change', (e) => ttsSetSleep(e.target.value));
    // 面板只放音色、語速、聆聽方式；其他朗讀偏好集中在偏好設定的「朗讀」分頁
    on('ttsMoreBtn', 'click', () => { const b = $('userMenuSettingsBtn'); if (b) b.click(); const t = $('settingsTab-tts'); if (t) { t.click(); t.focus(); } });
    on('ttsChantBtn', 'click', () => openTtsChant());
    // 偏好設定視窗的朗讀區（與面板同步）
    const prefSel = (id, key, cast) => on(id, 'change', (e) => { ttsPrefs()[key] = cast(e.target.value); saveTtsPrefs(); syncTtsSettings(); renderTtsBar(); });
    prefSel('settingTtsVoice', 'voice', String);
    prefSel('settingTtsRate', 'rate', Number);
    prefSel('settingTtsSleep', 'sleepDefault', String);
    const prefChk = (id, key) => on(id, 'change', (e) => { ttsPrefs()[key] = e.target.checked; saveTtsPrefs(); renderTtsBar(); });
    prefChk('settingTtsFollow', 'follow'); prefChk('settingTtsFocusFollow', 'focusFollow');
    prefChk('settingTtsContinue', 'continueNext'); prefChk('settingTtsShortcuts', 'shortcuts');
    prefChk('settingTtsSelContinue', 'selContinue'); prefChk('settingTtsExact', 'exact');
    prefChk('settingTtsPassageMarks', 'passageMarks');
    on('settingTtsPassageMarks', 'change', () => renderPassageMarks());
    on('settingTtsContinue', 'change', (e) => { if (e.target.checked) ttsTrack('feature', { key: 'continue-next' }); });
    on('settingTtsFollow', 'change', (e) => { if (e.target.checked) ttsBackToPosition(); });
    on('ttsChantClose', 'click', () => closeTtsChant());
    on('ttsChantPlay', 'click', () => { ttsTogglePlay(); renderTtsChant(); });
    on('ttsChantPrevBtn', 'click', () => ttsStep(-1));
    on('ttsChantNextBtn', 'click', () => ttsStep(1));
    on('ttsOfflineBtn', 'click', () => ttsDownloadOffline());
    on('ttsOfflineParts', 'click', () => openLibrary('offline'));
    on('ttsOfflineCancel', 'click', () => { ttsCancelOfflineDownload(); renderTtsOffline('已取消下載。'); });
    on('ttsOfflineRemove', 'click', () => ttsRemoveOffline());
    const chant = $('ttsChant');
    if (chant) chant.addEventListener('keydown', (e) => {
      if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); closeTtsChant(); return; }
      if (e.key !== 'Tab') return; // 焦點留在對話框裡
      const f = [...chant.querySelectorAll('button:not([disabled])')];
      if (!f.length) return;
      const i = f.indexOf(document.activeElement);
      if (e.shiftKey && i <= 0) { e.preventDefault(); f[f.length - 1].focus(); }
      else if (!e.shiftKey && i === f.length - 1) { e.preventDefault(); f[0].focus(); }
    });
  }

  // 只有「打字用」的欄位才讓出快捷鍵。勾選框、滑桿、按鈕不算：剛按完面板裡的
  // 「鍵盤快捷鍵」勾選框，焦點還留在那個勾選框上，快捷鍵也要能用。
  const TTS_TEXT_INPUT = /^(?:text|search|email|url|tel|password|number|date|datetime-local|month|time|week)$/i;
  function isTtsTypingTarget(t) {
    if (!t || !t.tagName) return false;
    if (t.isContentEditable || t.tagName === 'TEXTAREA') return true;
    if (t.tagName === 'INPUT') return TTS_TEXT_INPUT.test(t.type || 'text');
    return false;
  }

  /** Mac 與 iPad 的鍵盤上沒有 Alt，寫成 ⌥ Option。 */
  const TTS_IS_APPLE = /mac|iphone|ipad|ipod/i.test((navigator.userAgentData && navigator.userAgentData.platform) || navigator.platform || navigator.userAgent || '');
  function ttsKeyLabel(text) { return TTS_IS_APPLE ? String(text).replace(/Alt（Option）\+|Alt\+/g, '⌥') : text; }
  function localizeTtsShortcutLabels() {
    if (!TTS_IS_APPLE) return;
    for (const id of ['ttsStartBtn', 'ttsPrevBtn', 'ttsNextBtn']) { const el = $(id); if (el && el.title) el.title = ttsKeyLabel(el.title); }
    for (const sel of ['#ttsSettings .setting-desc']) {
      document.querySelectorAll(sel).forEach(el => { if (/Alt/.test(el.textContent)) el.textContent = ttsKeyLabel(el.textContent); });
    }
  }

  function setupTts() {
    const bar = $('ttsBar');
    if (!bar) return;
    const on = (id, ev, fn) => { const el = $(id); if (el) el.addEventListener(ev, fn); };
    on('ttsPlayBtn', 'click', () => ttsTogglePlay());
    on('ttsPrevBtn', 'click', () => ttsStep(-1));
    on('ttsMarkBtn', 'click', () => ttsMarkCurrent());
    on('ttsNextBtn', 'click', () => ttsStep(1));
    const stopAndRefocus = () => { ttsStop(); const b = $('ttsStartBtn'); if (b) b.focus(); };
    on('ttsCloseBtn', 'click', stopAndRefocus);
    on('ttsBackBtn', 'click', () => ttsBackToPosition());
    on('ttsRetryBtn', 'click', () => { ttsUnlock(); ttsRt.playing = true; ttsRt.failStreak = 0; const it = ttsRt.items[ttsRt.pos]; if (it) { it.retried = false; it.autoTries = 0; } ttsPlayAt(ttsRt.pos); });
    on('ttsLoginBtn', 'click', () => { ttsUnlock(); openAccountAuth('login', { afterLogin: 'tts' }); });
    on('ttsListenNextBtn', 'click', () => {
      const nx = ttsRt.afterListen; if (!nx || nx.last) return;
      ttsRt.afterListen = null;
      listenPlay(nx.item, nx.part, nx.only ? { only: true } : {});
    });
    on('ttsListenCatBtn', 'click', () => { ttsRt.afterListen = null; renderTtsBar(); openListenView(); });
    on('ttsSkipBtn', 'click', () => { ttsUnlock(); ttsRt.playing = true; ttsStep(1); });
    on('ttsExpandBtn', 'click', () => setTtsPanelOpen($('ttsPanel').hidden));
    on('ttsSubtitle', 'click', () => ttsBackToPosition());
    // 手機膠囊：點標題那一塊也能打開抽屜（展開鍵仍是鍵盤／VoiceOver 的入口）
    const info = bar.querySelector('.tts-info');
    if (info) info.addEventListener('click', () => { if (!bar.classList.contains('is-open') && matchMedia('(max-width: 768px)').matches) setTtsPanelOpen(true); });
    watchTtsBarHeight();
    // 手機抽屜：點抽屜外面（變暗的部分）就收起
    document.addEventListener('pointerdown', (e) => {
      if (!bar.classList.contains('is-open') || !matchMedia('(max-width: 768px)').matches) return;
      if (bar.contains(e.target)) return;
      if (e.target.closest && e.target.closest('[role="dialog"], dialog, .tts-menu, .modal, .modal-overlay, .toast-stack')) return; // 抽屜開出來的對話框、選單
      setTtsPanelOpen(false);
    }, true);
    setupTtsQuickEntry();
    setupTtsReport();
    const regenBtn = $('ttsRegenBtn');
    if (regenBtn) regenBtn.addEventListener('click', () => ttsRegenCurrent());
    localizeTtsShortcutLabels();
    setupTtsPhase5();
    on('ttsRateBtn', 'click', () => { setTtsPanelOpen(true); $('ttsRate').focus(); });
    on('ttsVoiceBtn', 'click', () => { setTtsPanelOpen(true); const r = document.querySelector('#ttsVoiceCards input:checked') || document.querySelector('#ttsVoiceCards input'); if (r) r.focus(); });
    on('ttsVoiceCards', 'change', (e) => { if (e.target.name === 'ttsVoice') ttsSetVoice(e.target.value); });
    on('ttsVoiceCards', 'click', (e) => { const b = e.target.closest && e.target.closest('.tts-voice-sample'); if (b) ttsPlaySample(b.dataset.sample); });
    on('ttsPinVoice', 'change', (e) => {
      if (e.target.checked) ttsTrack('feature', { key: 'pin-voice' });
      const p = ttsPrefs(); const path = ttsRt.path || state.currentFile; const v = ttsVoice();
      if (!path) return;
      if (e.target.checked && v) p.byPath[path] = v.id; else delete p.byPath[path];
      const keys = Object.keys(p.byPath); if (keys.length > 300) delete p.byPath[keys[0]];
      saveTtsPrefs();
      ttsAnnounce(e.target.checked ? `這部經固定用${v ? v.name : ''}` : '這部經不再固定音色');
    });
    on('ttsSeek', 'input', (e) => { const r = e.target; r.style.setProperty('--fill', `${Math.round((Number(r.value) - 1) / Math.max(1, Number(r.max) - 1) * 100)}%`); });
    on('ttsRate', 'input', (e) => ttsSetRate(TTS_RATES[Number(e.target.value)] || 1));
    on('ttsRatePresets', 'click', (e) => { const b = e.target.closest && e.target.closest('[data-rate]'); if (b) ttsSetRate(Number(b.dataset.rate)); });
    on('ttsSeek', 'change', (e) => { // 第 N 句（只算可朗讀的）
      let want = Number(e.target.value), k = -1;
      for (let j = 0; j < ttsRt.items.length && want > 0; j++) if (ttsPlayable(ttsRt.items[j])) { want--; k = j; }
      if (k >= 0) { ttsUnlock(); ttsRt.userScrollAt = 0; try { ttsRt.audio.pause(); } catch (_) {} ttsPlayAt(k); }
    });
    setupTtsStartMenu();
    window.addEventListener('pagehide', () => ttsFlushListen());

    // 標題旁的「朗讀本節」
    const body = $('markdownBody');
    // 字級、行寬、主題改變都會讓標題換行位置變：重新對齊浮動按鈕
    if (body && typeof ResizeObserver === 'function') {
      let alignRaf = 0;
      new ResizeObserver(() => {
        if (alignRaf || !ttsEnabled()) return;
        alignRaf = requestAnimationFrame(() => { alignRaf = 0; alignTtsHeadButtons(); });
      }).observe(body);
    }
    if (body) body.addEventListener('click', (e) => {
      const b = e.target.closest && e.target.closest('.tts-head-btn');
      if (!b) return;
      e.preventDefault(); e.stopPropagation();
      const line = ttsHeadingLine(b.nextElementSibling);
      if (line) { ttsSetStartMode('heading'); ttsStartFromLine(line, true); }
    });

    // 使用者自己捲動：暫停跟讀，播放列出現「回到朗讀位置」
    const scroller = $('content');
    const userScroll = () => { if (ttsRt.active && Date.now() - (ttsRt.autoScrollAt || 0) > 900) { ttsRt.userScrollAt = Date.now(); renderTtsBar(); } };
    if (scroller) {
      scroller.addEventListener('wheel', userScroll, { passive: true });
      scroller.addEventListener('touchmove', userScroll, { passive: true });
      scroller.addEventListener('scroll', () => { if (ttsRt.active) { clearTimeout(ttsRt.scrollTimer); ttsRt.scrollTimer = setTimeout(renderTtsBar, 200); } }, { passive: true });
    }

    // 快捷鍵：Alt+R 開始／暫停、Alt+←→ 上下句、Alt+↑↓ 語速、Esc 收合面板或停止。
    // 用 e.code（Mac 的 Option+R 會打出 ®）；不碰 Ctrl+Option（VoiceOver 的修飾鍵）；輸入框內不生效。
    document.addEventListener('keydown', (e) => {
      if (!ttsEnabled()) return;
      if (e.key === 'Escape' && ttsChantOpen()) { e.preventDefault(); closeTtsChant(); return; }
      if (e.key === 'Escape' && ttsRt.active && !e.defaultPrevented) {
        if (!$('ttsPanel').hidden) { setTtsPanelOpen(false); $('ttsExpandBtn').focus(); e.preventDefault(); }
        else if (bar.contains(document.activeElement)) { ttsStop(); e.preventDefault(); }
        return;
      }
      if (!e.altKey || e.ctrlKey || e.metaKey || e.shiftKey || !ttsPrefs().shortcuts || isTtsTypingTarget(e.target)) return;
      if (e.code === 'KeyR') { e.preventDefault(); if (state.currentFile || ttsRt.active) ttsTogglePlay(); }
      else if (!ttsRt.active) return;
      else if (e.code === 'ArrowRight') { e.preventDefault(); ttsStep(1); }
      else if (e.code === 'ArrowLeft') { e.preventDefault(); ttsStep(-1); }
      else if (e.code === 'KeyH') { e.preventDefault(); ttsMarkCurrent(); }
      else if (e.code === 'ArrowUp') { e.preventDefault(); ttsNudgeRate(1); }
      else if (e.code === 'ArrowDown') { e.preventDefault(); ttsNudgeRate(-1); }
    });

    document.addEventListener('visibilitychange', () => {
      if (document.visibilityState === 'visible' && ttsRt.active) ttsPaintCurrent(false);
      if (document.visibilityState === 'hidden') ttsFlushListen(); // 切到背景：把累積的收聽時間送出去
      // 切到背景或鎖屏的那一刻，把預取擴大到約 2 分鐘
      if (document.visibilityState === 'hidden' && ttsRt.active && ttsRt.playing && ttsRt.pos >= 0) ttsPrefetch(ttsRt.pos);
    });
    refreshTtsStatus(true).then(() => ttsScheduleRepaint());
    setupListen();
    setupStateCards();
    setupFolderView();
  }

    return { ttsPrefs, ttsVoice, ttsRate, ttsAnnounce, ttsFocusPlayer, trimTtsVoiceName, refreshTtsStatus, ttsEnabled, ttsUnlock, ttsSetStartMode, ttsStartFromLine, ttsStartFromSelection, ttsResumeFromHome, renderHomeResume, ttsTogglePlay, ttsStop, ttsResumeAfterLogin, ttsScheduleRepaint, renderTtsBar, ttsPassageFromRange, ttsOfflineCounts, ttsClearAllOffline, schedulePassageMarks, offlineCount, renderOfflinePanes, renderOfflinePane, offlineSimpleList, canSaveOffline, onOfflinePaneClick, setupOfflinePassages, isTtsTypingTarget, setupTts };
  }

  const api = { create };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.MdwTtsPlayer = api;
})(typeof window !== 'undefined' ? window : globalThis);
