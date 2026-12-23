/* ================================================================
   mdWebview — 白骨觀：念經文（bone-voice.js）

   只有 /bones 頁載入。用本站的朗讀（/api/tts/*，lib/tts.js）把目前這一節的經文念出來，
   音色與語速沿用讀者在閱讀頁選的（localStorage mdWebview-tts-prefs）。
   經文在原文的位置由 lib/bone-page.js 算好；朗讀沒開放、或經庫沒有這部經時 init() 回 false，不出現按鈕。
   ================================================================ */
(function (root) {
  'use strict';

  const WHY = {
    login: '這一節還沒有朗讀音檔，在本站登入後就能聽。',
    quota: '這一小時的朗讀額度用完了，稍後再試。',
    unavailable: '朗讀服務暫時連不上，稍後再試。',
    failed: '這一節念不出來，稍後再試。'
  };

  /** 依讀者的設定挑音色：這部經固定的、平常選的、網站預設。 */
  function pickVoice(status, prefs, path) {
    const list = status.voices || [];
    const by = prefs.byPath && typeof prefs.byPath === 'object' ? prefs.byPath[path] : '';
    return list.find(v => v.id === by) || list.find(v => v.id === prefs.voice) || list.find(v => v.id === status.defaultVoice) || list[0] || null;
  }

  /** @param {{ sutra: {path:string, steps:Array}|null, onState: (s:string, msg?:string)=>void, onDone: ()=>void }} o */
  function create(o) {
    let sutra = o.sutra;
    const cache = new Map();
    const listener = 'bones-' + Math.random().toString(36).slice(2, 12);
    let audio = null, voice = null, rate = 1, token = 0, release = null;

    async function post(url, body) {
      const r = await fetch(url, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
      if (!r.ok) throw new Error(`HTTP ${r.status}`);
      return r.json();
    }

    async function init() {
      if (!sutra || !sutra.steps.some(Boolean)) return false;
      try {
        const s = await (await fetch('/api/tts/status')).json();
        if (!s.enabled) return false;
        let p = {};
        try { p = JSON.parse(localStorage.getItem('mdWebview-tts-prefs')) || {}; } catch (_) { /* 沒存過 */ }
        voice = pickVoice(s, p, sutra.path);
        rate = Number(p.rate) || (voice && voice.rate) || 1;
        return !!voice;
      } catch (_) { return false; }
    }

    /** 要在點按的當下同步呼叫一次，之後換音檔 iOS 才肯播。 */
    function unlock() {
      if (audio) return;
      audio = new Audio();
      audio.preload = 'auto';
      audio.src = '/api/tts/silence.wav';
      const p = audio.play();
      if (p && p.catch) p.catch(() => {});
    }

    /** 這一節的句子；頭尾不是整句的，伺服器照選取的範圍切。 */
    async function sentences(i) {
      if (cache.has(i)) return cache.get(i);
      const at = sutra.steps[i];
      if (!at) return [];
      const d = await post('/api/tts/resolve', { path: sutra.path, voice: voice.id, exact: true, start: { line: at.line, n: at.a }, end: { line: at.line, n: at.b } });
      const list = d.sentences.filter(s => s.kind !== 'skip');
      cache.set(i, list);
      return list;
    }

    /** 等這幾句的音檔備好；伺服器每次最多等一段時間就回 pending，要再問。 */
    async function ready(list, my, priority) {
      for (let round = 0; round < 12; round++) {
        const need = list.filter(s => !s.url);
        if (!need.length || my !== token) return '';
        const d = await post('/api/tts/speak', { path: sutra.path, voice: voice.id, ids: need.map(s => s.id || s.i), priority, listener, gen: my });
        let bad = '';
        d.items.forEach((it, k) => {
          if (it.state === 'ready') need[k].url = it.url;
          else if (it.state === 'gone') { cache.clear(); bad = 'failed'; }
          else if (it.state !== 'pending' && it.state !== 'cancelled') bad = it.state === 'skip' ? bad : it.state;
        });
        if (bad) return WHY[bad] ? bad : 'failed';
      }
      return 'failed';
    }

    function sound(url) {
      return new Promise((resolve) => {
        const end = (ok) => { audio.onended = audio.onerror = null; release = null; resolve(ok); };
        release = () => end(false);
        audio.onended = () => end(true);
        audio.onerror = () => end(false);
        audio.src = url;
        audio.playbackRate = rate;
        const p = audio.play();
        if (p && p.catch) p.catch(() => end(false));
      });
    }

    async function play(i) {
      stop(true);
      const my = token;
      const fail = (why) => { if (my === token) { token++; o.onState('off', WHY[why] || WHY.failed); } };
      o.onState('loading');
      try {
        const list = await sentences(i);
        if (my !== token) return;
        for (const s of list) {
          const bad = await ready([s], my, 'now');
          if (my !== token) return;
          if (bad) return fail(bad);
          o.onState('playing');
          if (!await sound(s.url)) return my === token ? fail('failed') : undefined;
          if (my !== token) return;
        }
        o.onState('rest');
        o.onDone();
        if (i + 1 < sutra.steps.length) sentences(i + 1).then(l => ready(l, my, 'prefetch')).catch(() => {});
      } catch (_) { fail('unavailable'); }
    }

    function stop(keep) {
      token++;
      if (audio && release) { audio.pause(); release(); }
      if (!keep) o.onState('off');
    }

    /** 換一部經；換完要再 init() 一次，音色可能依經不同。 */
    function use(next) { stop(); sutra = next; cache.clear(); }

    return { init, use, unlock, play, stop, voiceName: () => (voice ? voice.name : '') };
  }

  const api = { create, pickVoice };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.MdwBoneVoice = api;
})(typeof window !== 'undefined' ? window : globalThis);
