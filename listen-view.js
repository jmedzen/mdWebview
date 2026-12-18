/* ================================================================
   mdWebview — 聽經目錄（listen-view.js）

   原 app.js §17d：精選經目 → 品／卷 → 朗讀；網址 /?listen。
   拆檔規則見 ARCHITECTURE.md §0.1.1。需要的 app.js 工具由 app.js 第一次用到時
   以 create(host) 傳進來（host 列在下方 const {...} = host）。
   ================================================================ */
(function (root) {
  'use strict';

  function create(host) {
    const { $, STORAGE_KEYS, a11yAnnounce, escHtml, goHome, httpError, listenRt, loadErrorHtml, offlineCount, openFile, openLibrary, refreshTtsStatus, renderHomeResume, state, storage, ttsAnnounce, ttsEnabled, ttsRate, ttsResumeFromHome, ttsRt, ttsSetStartMode, ttsStartFromLine, ttsUnlock, ttsVoice } = host;

  // ═══════════════════════════════════════════════════════════
  // §17d LISTEN CATALOG（聽經目錄：精選經目 → 品／卷 → 朗讀）
  //
  // 資料由 /api/listen/catalog 提供（lib/listen-catalog.js，ARCHITECTURE §25）。頁面在 #content
  // 裡、網址 /?listen。點一品＝開啟那部經、用現有朗讀從該品第一行開始（ttsStartFromLine），
  // 「只讀這品」或節錄（例如普門品）用 stopLine 停在下一段之前。
  // 無障礙（WAI-ARIA 標準做法）：h1 → 分類 h2 → 每部經 h3；品卷是揭露按鈕（aria-expanded）
  // 加有序清單，不用樹狀角色（每列有多個動作）；篩選膠囊是 aria-pressed；狀態只用 #a11yLive
  // 播報一次，播放時不搶 VoiceOver 的話。
  // ═══════════════════════════════════════════════════════════
  const LISTEN_CHARS_PER_SEC = 4.2; // 估算長度用（實際依音色與語速而定，畫面上一律標「約」）

  /**
   * 不能生成新音檔（訪客）時，向伺服器問每部經已生成幾成，在目錄上標「可直接聽」或「登入後可聽」。
   * 能生成時不問（多花一次查詢，也沒有要提醒的）。
   */
  async function listenLoadReady() {
    const st = ttsRt.status;
    if (!st || !st.enabled || st.canGenerate !== false) { listenRt.ready = null; return null; }
    const v = ttsVoice(); const key = v ? v.id : '';
    if (listenRt.ready && listenRt.readyKey === key) return listenRt.ready;
    try {
      const r = await fetch(`/api/listen/ready?voice=${encodeURIComponent(key)}`, { credentials: 'same-origin' });
      const d = r.ok ? await r.json() : null;
      listenRt.ready = d && d.available ? (d.items || {}) : null; listenRt.readyKey = key;
    } catch (_) { listenRt.ready = null; }
    return listenRt.ready;
  }
  function listenReadyBadge(item) {
    const map = listenRt.ready;
    if (!map) return '';
    const pct = map[item.id] || 0;
    if (pct >= 100) return '<span class="listen-ready ok">可直接聽</span>';
    const login = ttsRt.status && ttsRt.status.generateBlocked === 'login';
    if (pct > 0) return `<span class="listen-ready part">已備好 ${pct}%${login ? '，其餘登入後可聽' : ''}</span>`;
    return login ? '<span class="listen-ready none">登入後可聽</span>' : '';
  }

  function listenMinutes(chars) {
    const r = ttsRate ? (ttsRate() || 1) : 1;
    return Math.max(1, Math.round(chars / LISTEN_CHARS_PER_SEC / r / 60));
  }
  function listenDuration(chars) {
    const m = listenMinutes(chars);
    if (m < 60) return `約 ${m} 分鐘`;
    return `約 ${Math.floor(m / 60)} 小時${m % 60 ? ` ${m % 60} 分` : ''}`;
  }
  function listenPrefs() {
    const p = storage.getJson(STORAGE_KEYS.LISTEN_PREFS, {}) || {};
    return { only: p.only === true };
  }
  function listenProgressAll() { return storage.getJson(STORAGE_KEYS.LISTEN_PROGRESS, {}) || {}; }
  function listenProgress(id) { return listenProgressAll()[id] || null; }
  function listenSaveProgress(id, patch) {
    const all = listenProgressAll();
    const cur = Object.assign({ done: [], times: 0 }, all[id] || {}, patch, { at: Date.now() });
    all[id] = cur;
    const keys = Object.keys(all);
    if (keys.length > 200) { keys.sort((a, b) => (all[a].at || 0) - (all[b].at || 0)); delete all[keys[0]]; }
    storage.setJson(STORAGE_KEYS.LISTEN_PROGRESS, all);
    return cur;
  }

  async function listenLoad(force) {
    if (!force && listenRt.data && Date.now() - listenRt.at < 5 * 60 * 1000) return listenRt.data;
    if (listenRt.loading) return listenRt.loading;
    listenRt.loading = fetch('/api/listen/catalog', { credentials: 'same-origin' })
      .then(async r => { if (!r.ok) throw await httpError(r, '聽經目錄讀取失敗'); return r.json(); })
      .then(d => { if (d && Array.isArray(d.items)) { listenRt.data = d; listenRt.at = Date.now(); listenRt.error = null; } return listenRt.data; })
      .catch(err => { listenRt.error = err; return listenRt.data; })
      .finally(() => { listenRt.loading = null; });
    return listenRt.loading;
  }

  /** 目前這一句屬於第幾品（parts 依行號排序；-1＝在第一品之前）。 */
  function listenPartAt(item, line) {
    let k = -1;
    for (let i = 0; i < item.parts.length; i++) if (item.parts[i].line <= line) k = i; else break;
    return k;
  }

  /** 由朗讀播放器呼叫：每換一句記下聽到哪裡、更新播放列標題。 */
  function listenOnPlay(it) {
    const L = ttsRt.listen; if (!L || !it || it.kind === 'skip') return;
    const item = listenRt.data && listenRt.data.items.find(x => x.id === L.id);
    if (!item) return;
    const k = listenPartAt(item, it.line);
    const title = k >= 0 ? `${item.name} · ${item.parts[k].t}` : item.name;
    if (ttsRt.title !== title) { ttsRt.title = title; L.partTitle = k >= 0 ? item.parts[k].t : ''; }
    const p = listenProgress(item.id) || { done: [] };
    const done = Array.isArray(p.done) ? p.done.slice() : [];
    if (L.part >= 0 && k > L.part && !done.includes(L.part)) done.push(L.part); // 前一品讀完了
    L.part = k;
    const span = Math.max(1, (item.endLine || item.lastLine + 1 || it.line + 1) - item.line);
    const pct = Math.max(0, Math.min(99, Math.round((it.line - item.line) / span * 100)));
    // 每換一品或至少每 5 秒存一次（換句很頻繁）
    if (k !== p.part || Date.now() - listenRt.lastSave > 5000) {
      listenRt.lastSave = Date.now();
      listenSaveProgress(item.id, { part: k, line: it.line, pct, done, finished: false });
    }
  }

  function listenOnFinish() {
    const L = ttsRt.listen; if (!L) return;
    const item = listenRt.data && listenRt.data.items.find(x => x.id === L.id);
    if (!item) return;
    const p = listenProgress(item.id) || { done: [] };
    const done = Array.isArray(p.done) ? p.done.slice() : [];
    if (L.part >= 0 && !done.includes(L.part)) done.push(L.part);
    const whole = !L.only && (!item.parts.length || done.length >= item.parts.length || L.part === item.parts.length - 1);
    listenSaveProgress(item.id, whole ? { part: -1, line: 0, pct: 0, done: [], finished: true, times: (p.times || 0) + 1 } : { done });
    if (listenRt.visible) renderListenView();
  }

  /**
   * 讀誦圓滿後的下一步：只聽一品時是同一部的下一品（同樣只讀那一品），否則是目錄上的下一部（依分類順序）。
   * 回傳 { item, part, only, label }；已是最後一部回傳 { last: true, label: '' }（仍可回聽經目錄）。
   */
  function listenNextAfter(L) {
    const d = listenRt.data; if (!d || !L) return null;
    const item = d.items.find(x => x.id === L.id); if (!item) return null;
    if (L.only && L.part >= 0 && L.part + 1 < item.parts.length) {
      return { item, part: L.part + 1, only: true, label: `下一品：${item.parts[L.part + 1].t}` };
    }
    const order = d.categories.flatMap(c => d.items.filter(i => i.cat === c.id));
    const at = order.findIndex(x => x.id === item.id);
    const next = at >= 0 ? order[at + 1] : null;
    return next ? { item: next, part: -1, only: false, label: `下一部：${next.name}` } : { last: true, label: '' };
  }

  /**
   * 開始讀誦。partIdx＝-1 從頭；only＝只讀這一品。
   * 先開啟經文（跟讀高亮與「回到朗讀位置」都要經文在畫面上），再從該行開始朗讀。
   */
  async function listenPlay(item, partIdx, opts) {
    const o = opts || {};
    const part = partIdx >= 0 ? item.parts[partIdx] : null;
    const only = !!(part && o.only);
    const line = o.line || (part ? part.line : item.line);
    const stopLine = only ? part.endLine : item.endLine;
    ttsUnlock(); // 在使用者手勢內先解鎖 iOS 的 <audio>
    try { if (state.currentFile !== item.path) await openFile(item.path); } catch (_) { return; }
    if (state.currentFile !== item.path) return;
    ttsRt.nextListen = { id: item.id, name: item.name, part: listenPartAt(item, line), partTitle: part ? part.t : '', only };
    ttsSetStartMode('listen');
    ttsAnnounce(`開始讀誦 ${item.name}${part ? ` ${part.t}` : ''}`);
    const ro = {};
    if (stopLine) ro.stopLine = stopLine;
    if (item.skip && item.skip.length) ro.skip = item.skip;
    await ttsStartFromLine(line, false, Object.keys(ro).length ? ro : undefined);
    // 按鈕所在的聽經目錄已換成經文，焦點不能掉到 body：交給播放列的暫停鍵（VoiceOver 審計 2026-12-18 S1）
    const play = document.getElementById('ttsPlayBtn'); const bar = document.getElementById('ttsBar');
    if (play && bar && !bar.hidden) { try { play.focus({ preventScroll: true }); } catch (_) { play.focus(); } }
    ttsRt.nextListen = null; // 沒開始成功（例如網站沒開朗讀）時不要留給下一次朗讀
  }

  function listenResumeTarget() {
    const d = listenRt.data; if (!d) return null;
    const all = listenProgressAll();
    let best = null;
    for (const item of d.items) {
      const p = all[item.id];
      if (!p || p.finished || !p.line || !p.at) continue;
      if (!best || p.at > best.p.at) best = { item, p };
    }
    return best;
  }

  const LISTEN_ICON = {
    play: '<svg width="14" height="14" viewBox="0 0 16 16" fill="currentColor" aria-hidden="true"><path d="M4 2.8v10.4a.6.6 0 00.9.52l8.6-5.2a.6.6 0 000-1.04L4.9 2.28A.6.6 0 004 2.8z"/></svg>',
    playS: '<svg width="10" height="10" viewBox="0 0 16 16" fill="currentColor" aria-hidden="true"><path d="M4 2.8v10.4a.6.6 0 00.9.52l8.6-5.2a.6.6 0 000-1.04L4.9 2.28A.6.6 0 004 2.8z"/></svg>',
    now: '<svg width="12" height="12" viewBox="0 0 16 16" fill="currentColor" aria-hidden="true"><rect x="2" y="5" width="2.6" height="8" rx="1"/><rect x="6.7" y="2" width="2.6" height="11" rx="1"/><rect x="11.4" y="7" width="2.6" height="6" rx="1"/></svg>',
    done: '<svg width="12" height="12" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="2" aria-hidden="true"><path d="M3 8.5l3 3 7-7"/></svg>',
    chev: '<svg class="listen-chev" width="12" height="12" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.8" aria-hidden="true"><path d="M3.5 6l4.5 4.5L12.5 6"/></svg>',
    phones: '<svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" aria-hidden="true"><path d="M4 15v-3a8 8 0 0116 0v3"/><rect x="3" y="14" width="4" height="7" rx="1.5"/><rect x="17" y="14" width="4" height="7" rx="1.5"/></svg>'
  };

  function listenItemHtml(item, all) {
    const p = all[item.id] || null;
    const unit = item.unit || '品';
    const n = item.parts.length;
    const open = n > 0 && listenRt.open.has(item.id);
    const pid = `listenParts-${item.id}`;
    let status = '';
    if (p && !p.finished && p.line) status = p.part >= 0 && item.parts[p.part] ? `上次聽到 ${item.parts[p.part].t}` : `已聽 ${p.pct || 0}%`;
    else if (p && p.times) status = p.times > 1 ? `已聽完 ${p.times} 次` : '已聽完';
    const meta = [item.sub, listenDuration(item.chars), n ? `${n} ${unit}` : ''].filter(Boolean).map(escHtml).join(' · ');
    let parts = '';
    if (open) {
      const done = new Set(p && Array.isArray(p.done) ? p.done : []);
      const nowIdx = p && !p.finished && p.line ? p.part : -1;
      const only = listenPrefs().only;
      const groups = [];
      item.parts.forEach((pt, i) => {
        const g = groups[groups.length - 1];
        if (!g || g.juan !== pt.juan) groups.push({ juan: pt.juan, list: [[pt, i]] }); else g.list.push([pt, i]);
      });
      parts = `<div class="listen-parts" id="${pid}">
        <fieldset class="listen-scope"><legend>點一${escHtml(unit)}：</legend>
          <label class="${only ? '' : 'on'}"><input type="radio" name="listenScope-${escHtml(item.id)}" value="all" ${only ? '' : 'checked'}> 讀到經末</label>
          <label class="${only ? 'on' : ''}"><input type="radio" name="listenScope-${escHtml(item.id)}" value="only" ${only ? 'checked' : ''}> 只讀這${escHtml(unit)}</label>
        </fieldset>
        ${groups.map(g => `${g.juan ? `<h4 class="listen-juan">${escHtml(g.juan)}</h4>` : ''}<ol class="listen-plist">${g.list.map(([pt, i]) => {
          const cls = i === nowIdx ? 'now' : (done.has(i) ? 'done' : '');
          const extra = cls === 'now' ? '，上次聽到這裡' : (cls === 'done' ? '，已聽完' : '');
          const ic = cls === 'now' ? LISTEN_ICON.now : (cls === 'done' ? LISTEN_ICON.done : LISTEN_ICON.playS);
          return `<li><button type="button" class="listen-part ${cls}" data-listen-part="${i}" aria-label="從${escHtml(pt.t)}開始讀誦，${listenDuration(pt.chars)}${extra}"><span class="listen-pi">${ic}</span><span class="listen-pn">${escHtml(pt.t)}</span><span class="listen-pm" aria-hidden="true">${cls === 'now' ? '上次聽到 · ' : ''}${listenMinutes(pt.chars)} 分</span></button></li>`;
        }).join('')}</ol>`).join('')}
      </div>`;
    }
    return `<li class="listen-item${open ? ' open' : ''}" data-listen-id="${escHtml(item.id)}">
      <div class="listen-item-head"><h3 id="listenH-${escHtml(item.id)}">${escHtml(item.name)}</h3>
        <p class="listen-meta">${meta}${status ? ` · <b>${escHtml(status)}</b>` : ''}${listenReadyBadge(item)}</p></div>
      <div class="listen-actions">
        <button type="button" class="listen-btn primary" data-listen-act="play" aria-label="從頭讀誦 ${escHtml(item.name)}">${LISTEN_ICON.play}從頭讀誦</button>
        ${n ? `<button type="button" class="listen-btn" data-listen-act="toggle" aria-expanded="${open}" aria-controls="${pid}">${open ? '收起' : '選擇'}${escHtml(unit)}（${n}）${LISTEN_ICON.chev}</button>` : ''}
        <button type="button" class="listen-btn ghost" data-listen-act="open" aria-label="看經文 ${escHtml(item.name)}">看經文</button>
      </div>${parts}</li>`;
  }

  function renderListenView() {
    const root = $('listenView'); if (!root) return;
    const d = listenRt.data;
    if (!d) {
      // 讀不到就說原因＋再試一次，不再永遠停在「讀取中…」（離線時以前就是這樣）
      root.innerHTML = listenRt.error && !listenRt.loading
        ? `<div class="listen-page">${loadErrorHtml(listenRt.error, { what: '聽經目錄', retryAct: 'retry-listen', extra: [{ act: 'home', label: '回首頁' }] })}</div>`
        : '<div class="listen-page"><div class="search-loading" role="status"><div class="spinner"></div><span>讀取聽經目錄…</span></div></div>';
      return;
    }
    const all = listenProgressAll();
    const cats = d.categories;
    if (listenRt.filter !== 'all' && !cats.some(c => c.id === listenRt.filter)) listenRt.filter = 'all';
    const resume = listenResumeTarget();
    const ttsOk = ttsEnabled();
    let resumeHtml = '';
    if (resume) {
      const pt = resume.p.part >= 0 ? resume.item.parts[resume.p.part] : null;
      resumeHtml = `<section class="listen-resume" aria-labelledby="listenResumeLabel">
        <span class="listen-resume-icon" aria-hidden="true">${LISTEN_ICON.phones}</span>
        <div class="listen-resume-text"><div class="listen-resume-k" id="listenResumeLabel">繼續收聽</div>
          <div class="listen-resume-t">${escHtml(resume.item.name)}${pt ? ` · ${escHtml(pt.t)}` : ''}</div>
          <div class="listen-resume-s">已聽 ${resume.p.pct || 0}%</div></div>
        <button type="button" class="listen-btn primary" data-listen-act="resume" data-listen-id="${escHtml(resume.item.id)}" aria-label="繼續收聽 ${escHtml(resume.item.name)}${pt ? ` ${escHtml(pt.t)}` : ''}">${LISTEN_ICON.play}繼續</button>
      </section>`;
    }
    const shown = cats.filter(c => listenRt.filter === 'all' || c.id === listenRt.filter);
    root.innerHTML = `<div class="listen-page">
      <header class="listen-head"><h1 id="listenTitle" tabindex="-1">聽經</h1>
        <p>選一部經按「從頭讀誦」，或展開後從某一品、某一卷開始。可以關掉螢幕，在背景繼續聽。</p>
        ${ttsOk ? '' : '<p class="listen-warn" role="note">這個網站目前沒有開啟朗讀，只能看經文。</p>'}</header>
      ${resumeHtml}
      ${ttsOk && offlineCount() ? `<button type="button" class="listen-offline-link" data-listen-act="offline"><span aria-hidden="true">${LISTEN_ICON.phones}</span>我的離線（${offlineCount()}）<span aria-hidden="true">›</span></button>` : ''}
      ${cats.length > 1 ? `<div class="listen-filter" role="group" aria-label="依分類篩選">
        <button type="button" data-listen-filter="all" aria-pressed="${listenRt.filter === 'all'}">全部</button>
        ${cats.map(c => `<button type="button" data-listen-filter="${escHtml(c.id)}" aria-pressed="${listenRt.filter === c.id}">${escHtml(c.name)}</button>`).join('')}
      </div>` : ''}
      ${d.items.length ? shown.map(c => {
        const items = d.items.filter(i => i.cat === c.id);
        return `<section class="listen-cat" aria-labelledby="listenCat-${escHtml(c.id)}"><h2 id="listenCat-${escHtml(c.id)}"><span class="listen-cat-name">${escHtml(c.name)}</span>${c.note ? `<small>${escHtml(c.note)}</small>` : ''}</h2>
          <ul class="listen-list">${items.map(i => listenItemHtml(i, all)).join('')}</ul></section>`;
      }).join('') : '<p class="listen-empty">目錄還是空的。管理員可以在後台「聽經目錄」加入經典。</p>'}
    </div>`;
    root.classList.toggle('no-tts', !ttsOk);
  }

  /** 顯示聽經頁（網址 /?listen）。push＝false 用於上一頁／重新整理。 */
  async function openListenView(push = true) {
    goHome(false);
    const welcome = $('welcomeScreen'); const root = $('listenView');
    if (!root) return;
    if (welcome) welcome.style.display = 'none';
    root.hidden = false; listenRt.visible = true;
    document.body.classList.add('listen-open');
    if (push && !/[?&]listen\b/.test(location.search)) history.pushState(null, '', '/?listen');
    document.title = `聽經 — ${state.siteName}`;
    // 標題膠囊顯示「聽經」，不再寫「首頁」（UX 第 13 項）
    const pill = $('headerActiveFile');
    if (pill) {
      pill.innerHTML = '<span class="active-file-icon">🎧</span><span class="active-file-title">聽經</span>';
      pill.title = '聽經目錄';
    }
    renderListenView();
    const content = $('content'); if (content) content.scrollTop = 0;
    const d = await listenLoad(false);
    if (!listenRt.visible) return;
    await refreshTtsStatus(false); await listenLoadReady();
    if (!listenRt.visible) return;
    renderListenView();
    const h = $('listenTitle'); if (h) h.focus({ preventScroll: true });
    if (d) a11yAnnounce(`聽經目錄，${d.items.length} 部經`);
  }

  function closeListenView() {
    const root = $('listenView');
    if (root) root.hidden = true;
    listenRt.visible = false;
    document.body.classList.remove('listen-open');
  }

  function setupListen() {
    const root = $('listenView');
    if (!root) return;
    root.addEventListener('click', async (e) => {
      const t = e.target.closest && e.target.closest('button');
      if (!t || !listenRt.data) return;
      if (t.dataset.listenFilter) {
        listenRt.filter = t.dataset.listenFilter;
        renderListenView();
        const b = root.querySelector(`[data-listen-filter="${CSS.escape(listenRt.filter)}"]`); if (b) b.focus();
        const cat = listenRt.data.categories.find(c => c.id === listenRt.filter);
        const n = cat ? listenRt.data.items.filter(i => i.cat === cat.id).length : listenRt.data.items.length;
        a11yAnnounce(`${cat ? cat.name : '全部'}，${n} 部經`);
        return;
      }
      if (t.dataset.listenAct === 'offline') { openLibrary('offline'); return; }
      const li = t.closest('[data-listen-id]');
      const id = (t.dataset.listenId) || (li && li.dataset.listenId);
      const item = id && listenRt.data.items.find(x => x.id === id);
      if (!item) return;
      const act = t.dataset.listenAct;
      if (act === 'toggle') {
        if (listenRt.open.has(id)) listenRt.open.delete(id); else listenRt.open.add(id);
        renderListenView();
        const nb = root.querySelector(`[data-listen-id="${CSS.escape(id)}"] [data-listen-act="toggle"]`); if (nb) nb.focus();
        return;
      }
      if (act === 'open') { closeListenView(); openFile(item.path); return; }
      if (act === 'play') { closeListenView(); return listenPlay(item, -1); }
      if (act === 'resume') {
        const p = listenProgress(item.id);
        closeListenView();
        return listenPlay(item, p && p.part >= 0 ? p.part : -1, { line: p && p.line });
      }
      if (t.dataset.listenPart !== undefined) {
        closeListenView();
        return listenPlay(item, Number(t.dataset.listenPart), { only: listenPrefs().only });
      }
    });
    root.addEventListener('change', (e) => {
      const r = e.target;
      if (!r || r.type !== 'radio' || !/^listenScope-/.test(r.name)) return;
      storage.setJson(STORAGE_KEYS.LISTEN_PREFS, { only: r.value === 'only' });
      root.querySelectorAll('.listen-scope label').forEach(l => { const i = l.querySelector('input'); l.classList.toggle('on', !!i && i.value === r.value); if (i) i.checked = i.value === r.value; });
      a11yAnnounce(r.value === 'only' ? '點一品只讀這一品' : '點一品會接著讀到經末');
    });
    // Esc：焦點在品卷清單裡時收起，焦點回到展開鈕
    root.addEventListener('keydown', (e) => {
      if (e.key !== 'Escape') return;
      const li = e.target.closest && e.target.closest('.listen-item.open');
      if (!li || !li.querySelector('.listen-parts').contains(e.target)) return;
      e.preventDefault();
      listenRt.open.delete(li.dataset.listenId);
      renderListenView();
      const nb = root.querySelector(`[data-listen-id="${CSS.escape(li.dataset.listenId)}"] [data-listen-act="toggle"]`); if (nb) nb.focus();
    });
    const chip = $('homeListen');
    if (chip) chip.addEventListener('click', () => openListenView(true));
    const rchip = $('homeResume');
    if (rchip) rchip.addEventListener('click', () => ttsResumeFromHome());
    // 首頁的入口：有開朗讀、目錄有經才顯示
    Promise.all([listenLoad(false), refreshTtsStatus(false).catch(() => null)]).then(([d]) => {
      if (chip) chip.hidden = !(d && d.items.length && ttsEnabled());
      renderHomeResume();
      const mi = document.querySelector('#ttsStartMenu [data-tts-act="listen"]');
      if (mi) mi.hidden = !(d && d.items.length);
    });
  }

    return { listenMinutes, listenDuration, listenLoad, listenOnPlay, listenOnFinish, listenNextAfter, listenPlay, renderListenView, openListenView, closeListenView, setupListen };
  }

  const api = { create };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.MdwListenView = api;
})(typeof window !== 'undefined' ? window : globalThis);
