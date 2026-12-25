/* ================================================================
   mdWebview — 安住一境：讀經與靜坐（abide.js，2026-12）

   一個小面板選「多久」，按「讀經」或「靜坐」開始；原本的專注模式併在這裡，就是「不計時」的讀經。
     - 讀經：body.focus-mode 收起標題列、側欄與分頁列，只留經文；上面一條細列（#abideStrip）
       寫「還有 18 分」或「專注中」，右邊「離開」。可以叫回工具列（tools），計時照走，
       剩下的時間改寫在手機分頁列「安住」與電腦右上角的按鈕上。
     - 靜坐：#abideSit 全螢幕轉暗，看著蓮花／一句經文／白骨；倒數一直顯示，按鈕幾秒後隱去。
     - 時間到：讀完引磬兩聲、木魚兩聲，坐完木魚四聲、引磬一聲，休息完引磬一聲（SOUNDS），下面一條（#abideDone）接著靜坐、讀經或休息。
   入口：手機分頁列「安住」、電腦右上角、使用者選單、Alt Z（直接開始不計時的讀經）。

   計時用結束的時刻（endAt）算，分頁被系統暫停也不會走慢；重新整理後接得回來（sessionStorage）。
   選擇與今天的分鐘數存 localStorage（PREFS_KEY），只在這台裝置。
   純函式（pickVerse、leftText）不碰 DOM，Node 測試可直接 require。
   ================================================================ */
(function (root) {
  'use strict';

  const PREFS_KEY = 'mdWebview-user-abide';
  const RUN_KEY = 'mdWebview-abide-run';
  const SETS = [[20, 5], [30, 10], [45, 15]]; // [專注, 休息] 分鐘
  const TEST = [5 / 60, 5 / 60]; // 管理員測試提示音與畫面用：各 5 秒
  const NAMES = { read: '讀經', sit: '靜坐', rest: '休息' };
  // 音檔由 tools/abide/make-sounds.py 產生：引磬一聲；引磬兩聲接大木魚兩聲；木魚四聲由慢到快接引磬一聲
  const SOUNDS = { bell: 'assets/abide/bell.mp3', readEnd: 'assets/abide/read-end.mp3', sitEnd: 'assets/abide/sit-end.mp3', quiet: 'assets/abide/quiet.mp3' };
  const QUIET_SEC = 10;
  const FALLBACK_VERSE = '自淨其意，是諸佛教。';

  /**
   * 從一段文字挑一句帶去靜坐：取 frac（0～1，讀到這段的哪裡）之前最近、長短合適的一句。
   * quotedOnly：講記只取「」裡引的經文，不取講者的話。找不到回空字串。
   */
  function pickVerse(text, frac = 1, quotedOnly = false) {
    const src = String(text || '');
    const found = [];
    const add = (part, at) => {
      const s = part.replace(/[「」『』“”"\s]/g, '').replace(/^[，、：。！？；]+/, '');
      const n = (s.match(/[\u3400-\u9fff]/g) || []).length;
      // 沒有句尾標點的多半是標題、譯者；講記裡引的經文常不帶句號，長一點的才收
      const whole = /[。！？；]$/.test(s) || (quotedOnly && n >= 8 && !/[：，、]$/.test(s));
      if (n >= 6 && s.length <= 40 && whole && !/[（()）\[\]〔〕\d]/.test(s)) { found.push({ s, at }); return true; }
      return s.length <= 40;
    };
    const scan = (part, base) => {
      for (const m of part.matchAll(/[^。！？\n]+[。！？]?/g)) {
        if (add(m[0], base + m.index)) continue;
        for (const k of m[0].matchAll(/[^；。！？]+[；。！？]?/g)) add(k[0], base + m.index + k.index); // 整句太長：取分號隔開的一段
      }
    };
    if (quotedOnly) for (const m of src.matchAll(/「([^「」]{6,})」/g)) scan(m[1], m.index);
    else scan(src, 0);
    if (!found.length) return '';
    const at = src.length * Math.min(1, Math.max(0, frac));
    const before = found.filter(f => f.at <= at);
    return (before.length ? before[before.length - 1] : found[0]).s.replace(/；$/, '。');
  }

  /** 毫秒 → 靜坐畫面的「19:59」。 */
  function leftText(ms) {
    const s = Math.max(0, Math.ceil(ms / 1000));
    return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
  }
  const minutesLeft = (ms) => Math.max(0, Math.ceil(ms / 60000));
  const dayKey = (d) => `${d.getFullYear()}-${d.getMonth() + 1}-${d.getDate()}`;

  const ICON = {
    lotus: '<path d="M12 5c2.6 2.6 3.8 5.2 3.8 7.6 0 2.6-1.4 4.900-3.800 6.400-2.400-1.500-3.800-3.800-3.800-6.400C8.200 10.200 9.400 7.600 12 5z"/><path d="M8.300 11C6.600 9.900 4.900 9.400 3 9.500c.1 5.200 3.400 9.300 9 9.500 5.600-.2 8.900-4.300 9-9.500-1.900-.1-3.600.4-5.300 1.500"/>',
    book: '<path d="M4 19.500A2.500 2.500 0 0 1 6.500 17H20"/><path d="M6.500 2H20v20H6.500A2.500 2.500 0 0 1 4 19.500v-15A2.500 2.500 0 0 1 6.500 2z"/>',
  };
  const ico = (k) => `<svg viewBox="0 0 24 24" width="26" height="26" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true" focusable="false">${ICON[k]}</svg>`;

  function create(host) {
    const { $, a11yAnnounce, anyDialogOpen, closeMobileSidebars, closeUserMenu, escHtml, findSutra, isIOSDevice, isImeKey, isPane, isTypingTarget, lastRead, openFile, placeUnder, resumeRead, shortTitle, showToast, state, storage, ttsRt, ttsTogglePlay } = host;
    const saved = storage.getJson(PREFS_KEY) || {};
    // pick：0～2＝SETS、3＝自訂、4＝不計時、5＝測試（只有管理員看得到；登出後當作 0）
    const prefs = {
      pick: Number.isInteger(saved.pick) && saved.pick >= 0 && saved.pick <= 5 ? saved.pick : 0,
      own: Array.isArray(saved.own) && saved.own.length === 2 && saved.own.every(Number.isFinite) ? saved.own : [40, 10],
      see: ['flower', 'verse', 'bones'].includes(saved.see) ? saved.see : 'flower',
      auto: saved.auto === true, // 休息完自動開始下一段
      day: saved.day || '', read: Number(saved.read) || 0, sit: Number(saved.sit) || 0,
    };
    // { kind: read|sit|rest, min, free, endAt, holdLeft（暫停時剩下的毫秒，否則 null）, tools, verse }
    let run = null;
    let restDone = false; // 休息結束，燈箱裡問接下來做什麼
    let next = 'read'; // 休息完接著做的：預設同剛才那一段
    let ticker = null, ctlTimer = null, lock = null, audio = null;

    const save = () => storage.setJson(PREFS_KEY, prefs);
    const isTest = () => prefs.pick === 5 && state.isAdmin;
    const dur = (min) => (min < 1 ? `${Math.round(min * 60)} 秒` : `${min} 分鐘`);
    const times = () => (isTest() ? TEST : prefs.pick === 5 ? SETS[0] : prefs.pick === 4 ? [0, 0] : prefs.pick === 3 ? prefs.own : SETS[prefs.pick]);
    const leftMs = () => (!run || run.free ? 0 : run.holdLeft !== null ? run.holdLeft : run.endAt - Date.now());
    const isSimple = () => document.documentElement.classList.contains('simple-mode');
    const isCalm = () => !!run && run.kind === 'read' && !run.tools && !!state.currentFile;

    function persistRun() {
      try {
        if (run && !run.free) sessionStorage.setItem(RUN_KEY, JSON.stringify(run));
        else sessionStorage.removeItem(RUN_KEY);
      } catch (_) { /* 無痕模式存不了：重新整理就結束 */ }
    }

    // ── 今天讀了、坐了幾分鐘 ──
    function rollDay() {
      const today = dayKey(new Date());
      if (prefs.day !== today) { prefs.day = today; prefs.read = 0; prefs.sit = 0; }
    }
    function todayText() {
      rollDay();
      const parts = ['read', 'sit'].filter(k => prefs[k] > 0).map(k => `${NAMES[k]} ${prefs[k]} 分鐘`);
      return parts.length ? `今天${parts.join('，')}` : '';
    }

    // ── 木魚與引磬 ──
    // 和朗讀一樣用 <audio>，不用 Web Audio：iPhone 靜音鍵會把 Web Audio 關掉；鎖屏或切走後它會被暫停，
    // 那時敲的聲音會留著，等下一次能出聲才一起放出來（2026-12-25 回報：讀經結束的木魚到休息結束才響）。
    // iOS 計時中另外循環播一段聽不見的音檔（quiet）：網頁鎖屏後不會被暫停，時間到就敲得出來。
    const LATE_MS = 8000; // 超過這麼久才放得出來的聲音就不放，免得讓人以為是下一段的提示
    let rangAt = 0;
    function player() {
      if (audio) return audio;
      audio = new Audio();
      audio.preload = 'auto';
      audio.setAttribute('playsinline', '');
      audio.addEventListener('playing', () => { if (audio.dataset.sound !== 'quiet' && Date.now() - rangAt > LATE_MS) audio.pause(); });
      audio.addEventListener('ended', () => { tick(); if (audio.ended) stayAlive(); }); // 鎖屏時計時器會停，靠這個事件看時間到了沒
      return audio;
    }
    function play(name) {
      const a = player();
      a.dataset.sound = name;
      a.src = SOUNDS[name];
      const p = a.play();
      if (p && p.catch) p.catch(() => { /* 不准出聲或載不到：畫面上仍有時間到的提示 */ });
    }
    /** 開始時（在使用者的點按裡）呼叫：先把音檔載好，時間到時斷線也放得出來。 */
    function loadSounds() {
      for (const url of Object.values(SOUNDS)) fetch(url).catch(() => {});
    }
    function ring(name) { rangAt = Date.now(); play(name); }
    /** iOS：計時中沒有別的聲音在放，就接著放 quiet；剩不到一段時從中間開始，讓它剛好在時間到時放完。 */
    function stayAlive() {
      if (!isIOSDevice() || !run || run.free || run.holdLeft !== null || (ttsRt.active && ttsRt.playing)) return;
      if (audio && !audio.paused && !audio.ended) return;
      play('quiet');
      const left = leftMs() / 1000;
      if (left < QUIET_SEC) audio.addEventListener('loadedmetadata', () => { if (audio.dataset.sound === 'quiet') audio.currentTime = Math.max(0, audio.duration - left); }, { once: true });
    }
    function hushQuiet() { if (audio && audio.dataset.sound === 'quiet') audio.pause(); }

    // ── 計時中不讓螢幕自己關掉（鎖上後網頁會被暫停，引磬不會準時響） ──
    async function keepAwake() {
      if (!run || lock || !navigator.wakeLock || document.visibilityState !== 'visible') return;
      try {
        const got = await navigator.wakeLock.request('screen');
        if (!run || lock) { got.release().catch(() => {}); return; }
        lock = got;
        lock.addEventListener('release', () => { if (lock === got) lock = null; });
      } catch (_) { /* 省電模式等：沒有就算了 */ }
    }
    function letSleep() {
      if (lock) lock.release().catch(() => {});
      lock = null;
    }

    // ── 帶去靜坐的一句 ──
    function verseHere() {
      const body = $('markdownBody'), content = $('content');
      if (state.currentFile && !state.loadError && body && content) {
        const box = content.getBoundingClientRect(), mid = box.top + box.height * 0.45;
        const lecture = /^1[0-2]-/.test(state.currentFile); // 近代講記：只取引用的經文
        const seen = [];
        for (const el of body.querySelectorAll('p, li')) {
          const r = el.getBoundingClientRect();
          if (r.height && r.bottom > box.top && r.top < box.bottom) seen.push({ el, r });
        }
        const above = seen.filter(x => x.r.top <= mid).reverse(), below = seen.filter(x => x.r.top > mid);
        for (const { el, r } of [...above, ...below]) {
          const copy = el.cloneNode(true);
          copy.querySelectorAll('sup, rt, rp, button, svg').forEach(n => n.remove());
          const v = pickVerse(copy.textContent, (mid - r.top) / r.height, lecture && !el.closest('blockquote'));
          if (v) return v;
        }
      }
      const daily = $('homeVerseText');
      return pickVerse(daily && daily.textContent, 0) || FALLBACK_VERSE;
    }

    // ── 畫面 ──
    function sync() {
      if (run && run.free && run.kind === 'read' && !state.currentFile) { stop(); return; } // 回首頁：不計時的專注就結束
      const secs = !!run && !run.free && leftMs() < 60000 && run.min < 1;
      const left = secs ? `${Math.max(0, Math.ceil(leftMs() / 1000))} 秒` : `${minutesLeft(leftMs())} 分`, on = !!run && run.kind !== 'sit';
      const status = !on ? '' : run.free ? '專注中' : run.holdLeft !== null ? '已暫停' : `還有 ${left}`;
      const short = !on ? '' : run.free ? '專注中' : run.holdLeft !== null ? '已暫停' : `${NAMES[run.kind]} ${left}`;
      const set = (id, text) => { const el = $(id); if (el && el.textContent !== text) el.textContent = text; };
      set('abideStat', status);
      set('abideTabText', short || '安住');
      set('abideBtnText', short);
      const btn = $('abideBtn');
      if (btn) { // 平常只有圖示，和右上角其他圖示一樣；計時中才寫剩幾分
        $('abideBtnText').hidden = !short;
        btn.setAttribute('aria-label', short ? `安住一境：${short}` : '安住一境：讀經、靜坐');
      }
      for (const id of ['abideTab', 'abideBtn']) { const el = $(id); if (el) el.classList.toggle('is-on', on); }
      document.body.classList.toggle('focus-mode', isCalm());
      set('abideRunLeft', run && run.free ? '不計時' : `還有 ${left}${secs ? '' : '鐘'}`);
      set('abideRestClock', run && run.kind === 'rest' ? leftText(leftMs()) : '');
      set('abideClock', run && run.kind === 'sit' && !run.free ? leftText(leftMs()) : '');
      const today = $('homeAbideToday');
      if (today) { const t = todayText(); set('homeAbideToday', t); today.hidden = !t; }
    }

    function tick() {
      if (run && !run.free && run.holdLeft === null && leftMs() <= 0) finish(false);
      else { if (audio && audio.ended) stayAlive(); sync(); } // 只在自己放完時接上；被別的 App 暫停的不搶回來
    }

    function setHold(on) {
      if (!run || run.free) return;
      if (on && run.holdLeft === null) run.holdLeft = Math.max(0, run.endAt - Date.now());
      else if (!on && run.holdLeft !== null) { run.endAt = Date.now() + run.holdLeft; run.holdLeft = null; }
      if (on) hushQuiet(); else stayAlive();
      persistRun();
      sync();
    }

    // ── 面板 ──
    const readTarget = () => {
      if (state.currentFile) return { sub: '讀這一篇', path: state.currentFile };
      const r = lastRead();
      if (r) return { sub: '接著讀', path: r.filePath, resume: true };
      const first = findSutra();
      return first ? { sub: '從這部開始', path: first } : null;
    };
    const titleOf = (p) => shortTitle(String(p).split('/').pop());

    const isWork = (k) => k === 'read' || k === 'sit';
    /**
     * 休息時刻的燈箱。倒數中：暫停、多 5 分，選休息完接著讀經或靜坐、要不要自動開始，也可以現在就開始。
     * 時間到：等使用者按了才開始下一段（勾了自動開始的除外，見 finish）。
     */
    function restHtml() {
      const btn = (act, label, main) => `<button type="button" class="abide-btn btn-hover${main ? ' primary' : ''}" data-abide="${act}">${label}</button>`;
      const min = times()[0], long = (k) => `${NAMES[k]}${min ? ` ${dur(min)}` : ''}`;
      if (restDone) {
        const other = next === 'read' ? 'sit' : 'read';
        return `<div><h2 id="abideTitle">休息好了</h2><p class="abide-rest-note">想繼續的時候再按。</p></div>
          <div>${btn(next, `開始${long(next)}`, true)}<div class="abide-acts">${btn(other, NAMES[other])}${btn('more', '再休息 5 分')}${btn('dismiss', '到這裡')}</div></div>`;
      }
      const today = todayText();
      const pick = (k) => `<button type="button" data-abide-next="${k}" aria-pressed="${next === k}">${NAMES[k]}</button>`;
      return `<div><h2 id="abideTitle">休息時刻</h2><p class="abide-rest-clock" id="abideRestClock" role="timer"></p>
          <div class="abide-acts">${btn('hold', run.holdLeft !== null ? '繼續' : '暫停')}${btn('more', '多 5 分')}</div>
          ${today ? `<p class="abide-lab">${today}</p>` : ''}</div>
        <div><p class="abide-lab" id="abideLabNext">休息完接著</p>
          <div class="abide-seg abide-seg-2" role="group" aria-labelledby="abideLabNext">${pick('read')}${pick('sit')}</div>
          <label class="abide-auto"><input type="checkbox" id="abideAuto"${prefs.auto ? ' checked' : ''}>時間到自動開始</label>
          ${btn(next, `現在就開始${NAMES[next]}`, true)}
          <div class="abide-rest-foot"><button type="button" class="abide-close btn-hover" data-abide="close">收起，繼續倒數</button><button type="button" class="abide-close btn-hover" data-abide="end">結束休息</button></div></div>`;
    }

    function runHtml() {
      return `<p class="abide-run">${NAMES[run.kind]}<b id="abideRunLeft"></b></p>
        <div class="abide-acts">${run.free ? '' : `<button type="button" class="abide-btn btn-hover" data-abide="hold">${run.holdLeft !== null ? '繼續' : '暫停'}</button>`}${run.kind === 'read' && state.currentFile ? `<button type="button" class="abide-btn btn-hover" data-abide="tools">${run.tools ? '收起工具列' : '顯示工具列'}</button>` : ''}<button type="button" class="abide-btn btn-hover" data-abide="end">${run.free ? '離開' : '結束'}</button></div>
        ${run.kind === 'read' ? `<button type="button" class="abide-go abide-go-sit" data-abide="sit">${ico('lotus')}<span><strong>改成靜坐</strong><small>${{ flower: '看著蓮花', verse: '帶著剛讀到的一句', bones: '看著白骨' }[prefs.see]}</small></span></button>` : ''}`;
    }

    function pickHtml() {
      const [min] = times(), own = prefs.own, target = readTarget();
      const time = (i, label, sub) => `<button type="button" data-abide-pick="${i}" aria-pressed="${i === (prefs.pick === 5 && !state.isAdmin ? 0 : prefs.pick)}">${label}${sub ? `<small>${sub}</small>` : ''}</button>`;
      const step = (name, i) => `<div class="abide-step"><span>${name}</span><div><button type="button" class="btn-hover" data-abide-step="${i},-5" aria-label="${name}減 5 分">−</button><b>${own[i]} 分</b><button type="button" class="btn-hover" data-abide-step="${i},5" aria-label="${name}加 5 分">＋</button></div></div>`;
      const see = (k, label) => `<button type="button" data-abide-see="${k}" aria-pressed="${prefs.see === k}">${label}</button>`;
      const today = todayText();
      return `<p class="abide-lab" id="abideLabTime">多久</p>
        <div class="abide-seg" role="group" aria-labelledby="abideLabTime">${time(4, '不計時')}${SETS.map((t, i) => time(i, `${t[0]} 分`, `休息 ${t[1]}`)).join('')}${time(3, '自訂', prefs.pick === 3 ? `${own[0]}／${own[1]}` : '')}</div>
        ${state.isAdmin ? `<div class="abide-seg abide-seg-1" role="group" aria-label="管理員測試">${time(5, '測試 5 秒，休息 5 秒')}</div>` : ''}
        ${prefs.pick === 3 ? step('時間', 0) + step('休息', 1) : ''}
        <p class="abide-lab" id="abideLabSee">靜坐時看著</p>
        <div class="abide-seg abide-seg-3" role="group" aria-labelledby="abideLabSee">${see('flower', '蓮花')}${see('verse', '一句經文')}${see('bones', '白骨')}</div>
        <button type="button" class="abide-go abide-go-read" data-abide="read">${ico('book')}<span><strong>讀經${min ? ` ${dur(min)}` : ''}</strong><small>${target ? `${target.sub}《${escHtml(titleOf(target.path))}》` : '先打開一部經'}</small></span></button>
        <button type="button" class="abide-go abide-go-sit" data-abide="sit">${ico('lotus')}<span><strong>靜坐${min ? ` ${dur(min)}` : ''}</strong><small>${min ? '畫面轉暗，時間到敲木魚、引磬' : '畫面轉暗，沒有倒數'}</small></span></button>
        ${today ? `<p class="abide-lab">${today}</p>` : ''}`;
    }

    function draw() {
      const focus = document.activeElement && document.activeElement.closest('#abideCard') ? document.activeElement : null;
      const key = focus && ['abide', 'abidePick', 'abideSee', 'abideStep', 'abideNext'].find(k => focus.dataset[k] !== undefined);
      const val = key && focus.dataset[key];
      const rest = isRest();
      $('abideOverlay').classList.toggle('is-rest', rest);
      $('abideCard').innerHTML = rest ? restHtml() : `<div class="abide-head"><h2 id="abideTitle">安住一境</h2><button type="button" class="abide-close btn-hover" data-abide="close">關閉</button></div>${run ? runHtml() : pickHtml()}`;
      sync();
      if (key) { // 重畫後焦點留在原來的按鈕
        const again = [...$('abideCard').querySelectorAll('button')].find(b => b.dataset[key] === val);
        (again || $('abideCard')).focus({ preventScroll: true });
      }
    }

    const isOpen = () => !$('abideOverlay').hidden;
    const isRest = () => restDone || (!!run && run.kind === 'rest');
    function open() {
      if (isPane() || isSimple()) return;
      hideDone();
      closeUserMenu();
      closeMobileSidebars();
      draw();
      $('abideOverlay').hidden = false;
      placeUnder($('abideStatBtn').getClientRects().length ? $('abideStatBtn') : $('abideBtn'), $('abideCard')); // 專注時標題列收起，改對齊上方的狀態列
      $('abideBtn').setAttribute('aria-expanded', 'true');
      setTimeout(() => { if (isOpen()) $('abideCard').focus({ preventScroll: true }); }, 0);
    }
    const close = () => { $('abideOverlay').hidden = true; restDone = false; $('abideBtn').setAttribute('aria-expanded', 'false'); };

    // ── 開始、結束 ──
    function start(kind, minutes) {
      const target = kind === 'read' ? readTarget() : null;
      if (kind === 'read' && !target) { showToast('請先打開一部經，再按「安住」', 'info'); close(); return; }
      if (run) log();
      const min = minutes || times()[kind === 'rest' ? 1 : 0];
      if (isWork(kind)) next = kind;
      const verse = kind === 'sit' && prefs.see === 'verse' ? verseHere() : '';
      close(); hideDone(); closeMobileSidebars();
      run = { kind, min, free: !min, endAt: Date.now() + min * 60000, holdLeft: null, tools: false, verse, next };
      loadSounds();
      if (min && kind !== 'rest') ring('bell'); else stayAlive();
      if (kind === 'read' && !state.currentFile) { if (target.resume) resumeRead(); else openFile(target.path); }
      if (kind === 'sit') {
        if (ttsRt.active && ttsRt.playing) ttsTogglePlay(); // 靜坐時朗讀先暫停
        showSit();
      }
      begin();
      if (kind === 'rest') open();
      a11yAnnounce(min ? `${NAMES[kind]}開始，${dur(min)}` : kind === 'read' ? '專注讀經，按 Esc 離開' : '靜坐開始');
    }

    function begin() {
      clearInterval(ticker);
      ticker = run.free ? null : setInterval(tick, 500);
      keepAwake();
      persistRun();
      sync();
    }

    /** 記下這一段讀了、坐了幾分鐘（未滿一分鐘不算、休息不算）。 */
    function log() {
      if (!run || run.free) return 0;
      const n = Math.min(run.min, Math.floor((run.min * 60000 - Math.max(0, leftMs())) / 60000));
      if (run.kind !== 'rest' && n > 0) { rollDay(); prefs[run.kind] += n; save(); }
      return n;
    }

    /** 不問接下來做什麼，直接結束（進簡易模式、不計時）。 */
    function stop() {
      run = null;
      hushQuiet();
      clearInterval(ticker); ticker = null;
      clearTimeout(ctlTimer);
      letSleep();
      persistRun();
      close();
      $('abideSit').hidden = true;
      sync();
    }

    function finish(early) {
      if (!run) return;
      const { kind, free, min } = run, n = log(), wasOpen = isOpen(), late = -leftMs();
      const hadFocus = $('abideStrip').contains(document.activeElement);
      stop();
      if (kind === 'rest' && !early && prefs.auto && late < 60000 && (next === 'sit' || readTarget())) { start(next); return; } // 開始時就會敲一聲；離開很久才回來的不自動開始
      if (!early) ring({ sit: 'sitEnd', read: 'readEnd' }[kind] || 'bell');
      if (hadFocus) { const b = $('abideBtn'); if (b && b.getClientRects().length) b.focus({ preventScroll: true }); }
      if (kind === 'rest' && !early && wasOpen) { restDone = true; open(); a11yAnnounce('休息好了'); return; }
      if (!free && !(early && (n < 1 || kind === 'rest'))) showDone(kind, n || min); // 測試不到一分鐘，寫實際秒數
    }

    // ── 時間到 ──
    function showDone(kind, n) {
      const rest = times()[1];
      const btn = (act, label, main) => `<button type="button" class="abide-btn btn-hover${main ? ' primary' : ''}" data-abide="${act}">${label}</button>`;
      const [title, note, acts] = {
        read: [`讀了 ${dur(n)}`, '讀到的地方已經記下。', btn('sit', '靜坐', true) + (rest ? btn('rest', `休息 ${rest < 1 ? dur(rest) : `${rest} 分`}`) : btn('read', '再讀'))],
        sit: [`坐了 ${dur(n)}`, '慢慢動一動，再起身。', btn('read', '接著讀經', true) + (rest ? btn('rest', `休息 ${rest < 1 ? dur(rest) : `${rest} 分`}`) : btn('sit', '再坐'))],
        rest: ['休息好了', '想繼續的時候再按。', btn('read', '讀經', next === 'read') + btn('sit', '靜坐', next === 'sit')],
      }[kind];
      const box = $('abideDone');
      box.innerHTML = `<div><strong>${title}</strong><p>${note}</p><div class="abide-acts">${acts}${btn('dismiss', '到這裡')}</div></div>`;
      box.hidden = false;
      document.body.classList.add('abide-done-on');
      document.documentElement.style.setProperty('--abide-done-h', `${box.offsetHeight}px`);
      a11yAnnounce(`${title}。${note}`);
    }
    function hideDone() {
      $('abideDone').hidden = true;
      document.body.classList.remove('abide-done-on');
    }

    // ── 靜坐 ──
    function showSit() {
      const see = prefs.see, color = (root.HomeLotus ? root.HomeLotus.trioFor(new Date())[0] : 'pink');
      const pic = $('abidePic'), verse = $('abideVerse'), src = `assets/lotus/lotus-${color}.webp`;
      pic.hidden = see === 'verse';
      pic.innerHTML = see === 'bones' ? '<img class="abide-bones" src="assets/abide/bones-sit.webp" alt="盤腿坐的白骨">'
        : see === 'flower' ? `<img class="abide-dim" src="${src}" alt="蓮花"><img class="abide-lit" src="${src}" alt="">` : '';
      verse.hidden = see !== 'verse'; // 看蓮花就只有蓮花，看白骨就只有白骨
      verse.innerHTML = (run.verse.match(/[^，；、。！？]+[，；、。！？]?/g) || []).map(t => `<span>${escHtml(t)}</span>`).join('');
      $('abideSit').hidden = false;
      showControls();
      setTimeout(() => { if (run && run.kind === 'sit') $('abideSit').focus({ preventScroll: true }); }, 0);
    }
    function showControls() {
      if (!run || run.kind !== 'sit') return;
      const hold = $('abideHold');
      hold.hidden = run.free;
      hold.textContent = run.holdLeft !== null ? '繼續' : '暫停';
      $('abideSit').classList.remove('is-quiet');
      clearTimeout(ctlTimer);
      ctlTimer = setTimeout(() => {
        // 暫停中、或鍵盤焦點停在按鈕上時不收
        if (run && run.holdLeft === null && !$('abideCtl').contains(document.activeElement)) $('abideSit').classList.add('is-quiet');
      }, 4000);
    }

    function act(name) {
      if (name === 'close') close();
      else if (name === 'hold') { setHold(run && run.holdLeft === null); draw(); }
      else if (name === 'tools') { run.tools = !run.tools; close(); persistRun(); sync(); }
      else if (name === 'end') finish(true);
      else if (name === 'more' && restDone) start('rest', 5);
      else if (name === 'more') { run.min += 5; if (run.holdLeft !== null) run.holdLeft += 300000; else run.endAt += 300000; persistRun(); sync(); }
      else if (name === 'dismiss') { hideDone(); close(); }
      else if (NAMES[name]) start(name);
    }

    function onKey(e) {
      if (e.defaultPrevented || isImeKey(e)) return;
      if (e.key === 'Escape') {
        if (isOpen()) close();
        else if (run && run.kind === 'sit') { if ($('abideSit').classList.contains('is-quiet')) showControls(); else finish(true); }
        else if (isCalm() && !anyDialogOpen()) { if (run.free) finish(true); else open(); }
        else return;
        e.preventDefault();
        return;
      }
      if (run && run.kind === 'sit') { showControls(); return; }
      // Alt Z：開始／離開不計時的專注讀經；計時中則叫回或收起工具列（輸入框裡、對話框開著時不攔）
      if (!e.altKey || e.ctrlKey || e.metaKey || e.shiftKey || e.code !== 'KeyZ') return;
      if (isTypingTarget(e.target) || anyDialogOpen() || isPane() || isSimple()) return;
      e.preventDefault();
      if (run && run.kind === 'read') { if (run.free) finish(true); else { act('tools'); } return; }
      if (run) return; // 休息中
      const was = prefs.pick;
      prefs.pick = 4;
      start('read');
      prefs.pick = was; // 快捷鍵不改面板上記住的時間
    }

    function restoreRun() {
      let r = null;
      try { r = JSON.parse(sessionStorage.getItem(RUN_KEY) || 'null'); } catch (_) { /* 壞掉的紀錄不理 */ }
      if (!r || !NAMES[r.kind] || !(r.min > 0) || !Number.isFinite(r.endAt)) return;
      run = { kind: r.kind, min: r.min, free: false, endAt: r.endAt, holdLeft: Number.isFinite(r.holdLeft) ? r.holdLeft : null, tools: !!r.tools, verse: String(r.verse || FALLBACK_VERSE) };
      if (isWork(r.next)) run.next = next = r.next;
      if (leftMs() <= 0) { finish(false); return; }
      if (run.kind === 'sit') showSit();
      begin();
      if (run.kind === 'rest') open();
      // 重新整理後還沒碰過畫面，瀏覽器不准出聲：先載好音檔，下一次碰觸或按鍵時接上
      loadSounds();
      for (const type of ['pointerup', 'keydown']) document.addEventListener(type, stayAlive, { once: true, capture: true });
    }

    function setupAbide() {
      const overlay = $('abideOverlay');
      if (!overlay) return;
      if (isPane()) { for (const id of ['abideBtn', 'focusModeBtn']) if ($(id)) $(id).hidden = true; return; }
      $('abideBtn').addEventListener('click', open);
      $('focusModeBtn').addEventListener('click', (e) => { e.currentTarget.blur(); open(); }); // 選單正在收起，別讓它接到 Esc
      $('abideStatBtn').addEventListener('click', open);
      $('abideLeave').addEventListener('click', () => finish(true));
      overlay.addEventListener('click', (e) => {
        if (e.target === overlay) { close(); return; }
        const b = e.target.closest('button');
        if (!b) return;
        const d = b.dataset;
        if (d.abide) { act(d.abide); return; }
        if (d.abidePick) prefs.pick = Number(d.abidePick);
        else if (d.abideSee) prefs.see = d.abideSee;
        else if (d.abideNext) { next = d.abideNext; if (run) run.next = next; persistRun(); }
        else if (d.abideStep) {
          const [i, by] = d.abideStep.split(',').map(Number);
          prefs.own[i] = Math.min(i ? 30 : 120, Math.max(i ? 0 : 5, prefs.own[i] + by));
        }
        save();
        draw();
      });
      overlay.addEventListener('change', (e) => { if (e.target.id === 'abideAuto') { prefs.auto = e.target.checked; save(); } });
      $('abideDone').addEventListener('click', (e) => { const b = e.target.closest('[data-abide]'); if (b) act(b.dataset.abide); });
      $('abideSit').addEventListener('click', showControls);
      $('abideSit').addEventListener('focusin', showControls);
      $('abideHold').addEventListener('click', () => { setHold(run && run.holdLeft === null); });
      $('abideStop').addEventListener('click', (e) => { e.stopPropagation(); finish(true); });
      document.addEventListener('keydown', onKey);
      document.addEventListener('visibilitychange', () => {
        if (document.visibilityState !== 'visible') return;
        keepAwake();
        tick();
      });
      restoreRun();
      sync();
    }

    return { setupAbide, sync, open, stop };
  }

  const api = { create, pickVerse, leftText, PREFS_KEY };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.MdwAbide = api;
})(typeof window !== 'undefined' ? window : globalThis);
