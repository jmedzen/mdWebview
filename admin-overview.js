/* ================================================================
   mdWebview — 後台：總覽（admin-overview.js）

   原 app.js §21.6：後台「總覽」頁：待辦清單、流量趨勢、主機健康、朗讀預先生成進度，
   以及打開後台時預先讀取各頁狀態燈。
   拆檔規則見 ARCHITECTURE.md §0.1.1。需要的 app.js 工具由 app.js 第一次用到時
   以 create(host) 傳進來（host 列在下方 const {...} = host）。
   ================================================================ */
(function (root) {
  'use strict';

  function create(host) {
    const { ADMIN_LIGHT_LABEL, ADMIN_LIGHT_RANK, ADMIN_PANES, TTS_JOB_STATE, accountApi, adminNavItem, adminNavItems, closeAdminModal, escHtml, formatBytes, formatUptime, getAdminCurrentPage, getAdminCurrentPane, getEffectiveTimezone, isAdminNavAvailable, loadAdminAccountSystemTab, loadAdminReportsTab, loadAdminUsersTab, loadSeoSettings, openAccountSettings, preloadAdminPageLights, refreshAdminConfigLights, refreshTtsAdminLight, setAdminPageLight, setupAdminAccountEvents, setupAdminReportsEvents, showAdminPage, showToast, smoothBehavior, state, ttsAdmin, ttsAdminApi, ttsJobProgress, updateAnalyticsPageLight } = host;
    const $ = (id) => document.getElementById(id);
    const $$ = (sel, r) => (r || document).querySelectorAll(sel);

  // ── 總覽 ──
  // 待辦＝所有卡片中亮紅燈、黃燈的項目（加上管理員沒有 Email）；數字與趨勢
  // 來自數據分析，系統健康來自硬體監控。打開後台時先預載各頁資料
  // （preloadAdminLights），所以不用逐頁點開燈號也會齊全。
  let adminOverviewExtra = { adminNeedsEmail: false };
  const ADMIN_TODOS_SHOWN = 5;
  let adminTodosExpanded = false;

  /** 某張卡片屬於哪一頁（導覽項目）。 */
  function adminNavItemForCard(card) {
    const pane = card.closest('.admin-tab-pane');
    const paneKey = Object.keys(ADMIN_PANES).find(k => ADMIN_PANES[k] === (pane && pane.id));
    return adminNavItems().find(b => b.dataset.pane === paneKey &&
      (!(b.dataset.cards || '') || b.dataset.cards.split(',').includes(card.dataset.card)));
  }

  function collectAdminTodos() {
    const todos = [];
    document.querySelectorAll('#adminShell .config-card[data-card]').forEach(card => {
      const light = card.querySelector('.status-light');
      if (!light) return;
      const level = light.classList.contains('bad') ? 'bad' : light.classList.contains('warn') ? 'warn' : '';
      if (!level) return;
      const btn = adminNavItemForCard(card);
      if (!isAdminNavAvailable(btn)) return;
      const title = (card.querySelector('.config-card-title') || {}).textContent || '';
      const text = (card.querySelector('.status-light-text') || {}).textContent || light.title || '';
      todos.push({ level, title, text, page: btn.dataset.page, pageLabel: btn.querySelector('.admin-nav-label').textContent, card: card.dataset.card });
    });
    if (adminOverviewExtra.adminNeedsEmail) {
      todos.push({ level: 'warn', title: '管理員帳號沒有 Email', text: '忘記密碼時無法自行重設', account: true });
    }
    return todos.sort((a, b) => ADMIN_LIGHT_RANK[b.level] - ADMIN_LIGHT_RANK[a.level]);
  }

  function renderAdminOverviewStatus() {
    const todos = collectAdminTodos();
    const list = $('ovTodoList');
    if (list) {
      const shown = adminTodosExpanded ? todos : todos.slice(0, ADMIN_TODOS_SHOWN);
      list.innerHTML = todos.length ? shown.map((t, i) => `
        <div class="ov-todo">
          <span class="admin-nav-light ${t.level}" role="img" aria-label="${ADMIN_LIGHT_LABEL[t.level]}"></span>
          <div class="ov-todo-text"><strong>${escHtml(t.title)}</strong>${t.pageLabel ? `<span class="ov-todo-page">${escHtml(t.pageLabel)}</span>` : ''}
            ${t.text ? `<small>${escHtml(t.text)}</small>` : ''}</div>
          <button type="button" class="modal-btn ${i === 0 && t.level === 'bad' ? 'submit-btn' : 'cancel-btn'} small-btn" data-todo="${i}">${t.account ? '我的帳號' : '前往'}</button>
        </div>`).join('') + (todos.length > ADMIN_TODOS_SHOWN
          ? `<button type="button" class="ov-link ov-todo-more" id="ovTodoMore">${adminTodosExpanded ? '收起' : `再顯示 ${todos.length - ADMIN_TODOS_SHOWN} 件`}</button>` : '')
        : '<div class="ov-empty">目前沒有需要處理的事 ✓</div>';
      const more = $('ovTodoMore');
      if (more) more.addEventListener('click', () => { adminTodosExpanded = !adminTodosExpanded; renderAdminOverviewStatus(); });
      list.querySelectorAll('[data-todo]').forEach(b => b.addEventListener('click', () => {
        const t = todos[Number(b.dataset.todo)];
        if (t.account) { closeAdminModal(); openAccountSettings(); return; }
        showAdminPage(t.page);
        const card = document.querySelector(`#adminShell .config-card[data-card="${t.card}"]`);
        if (card) setTimeout(() => card.scrollIntoView({ behavior: smoothBehavior(), block: 'start' }), 50);
      }));
    }
    const sub = $('ovTodoSub');
    if (sub) sub.textContent = todos.length ? `${todos.length} 件需要處理` : '';
    const count = $('adminNavTodoCount');
    if (count) { count.hidden = !todos.length; count.textContent = String(todos.length); }
    const homeBtn = adminNavItem('overview');
    const homeDot = homeBtn && homeBtn.querySelector('.admin-nav-light');
    if (homeDot) {
      homeDot.className = `admin-nav-light ${todos.length ? todos[0].level : 'ok'}`;
      homeDot.title = todos.length ? `${todos.length} 件需要處理` : '目前沒有需要處理的事';
    }

    const pages = $('ovPages');
    if (pages) {
      pages.innerHTML = adminNavItems().filter(b => b.dataset.page !== 'overview' && isAdminNavAvailable(b)).map(b => {
        const lv = b.dataset.light || 'off';
        return `<button type="button" class="ov-page" data-goto-page="${escHtml(b.dataset.page)}">
          <span class="admin-nav-light ${lv}"></span>
          <span class="ov-page-label">${escHtml(b.querySelector('.admin-nav-label').textContent)}</span>
          <span class="ov-page-text">${escHtml(b.dataset.lightText || '')}</span></button>`;
      }).join('');
    }
  }

  function ovDelta(cur, prev) {
    if (!prev) return cur ? '昨天 0' : '';
    const pct = Math.round((cur - prev) / prev * 100);
    return `${pct >= 0 ? '▲' : '▼'} ${Math.abs(pct)}% 比昨天`;
  }

  function renderOverviewTrend(trend) {
    const box = $('ovTrend');
    if (!box) return;
    if (!trend.length) { box.innerHTML = '<div class="ov-empty">還沒有資料</div>'; return; }
    const W = 600, H = 120, P = 6;
    const max = Math.max(1, ...trend.map(d => d.views || 0));
    const step = trend.length > 1 ? (W - P * 2) / (trend.length - 1) : 0;
    const pts = trend.map((d, i) => [P + i * step, H - P - (d.views || 0) / max * (H - P * 2)]);
    const line = pts.map((p, i) => `${i ? 'L' : 'M'}${p[0].toFixed(1)},${p[1].toFixed(1)}`).join(' ');
    const total = trend.reduce((a, d) => a + (d.views || 0), 0);
    box.innerHTML = `<div class="ov-trend-total">${total.toLocaleString()} <small>次閱讀</small></div>
      <svg viewBox="0 0 ${W} ${H}" preserveAspectRatio="none" class="ov-trend-svg" role="img" aria-label="近 7 天每日閱讀">
        <path d="${line} L${pts[pts.length - 1][0]},${H} L${pts[0][0]},${H} Z" class="ov-trend-area"/>
        <path d="${line}" class="ov-trend-line" vector-effect="non-scaling-stroke"/></svg>
      <div class="ov-trend-axis">${trend.map(d => `<span title="${escHtml(d.date)}：${(d.views || 0).toLocaleString()}">${escHtml(String(d.date).slice(5).replace('-', '/'))}</span>`).join('')}</div>`;
  }

  /** 系統健康的各列：[名稱, 燈號, 數值, 是否算進「系統狀態」頁的燈]。總覽與系統狀態頁共用。 */
  function adminHealthRows(hw, db) {
    const lvPct = (v, warn, bad) => v >= bad ? 'bad' : v >= warn ? 'warn' : 'ok';
    const rows = [];
    const cpu = Number(hw.cpu && hw.cpu.usagePct) || 0;
    rows.push(['CPU', lvPct(cpu, 70, 90), `${cpu.toFixed(1)}%`, true]);
    const mem = hw.memory || {};
    rows.push(['記憶體', lvPct(Number(mem.rssUsagePct) || 0, 75, 90), formatBytes(mem.rss || 0), true]);
    const disk = hw.storage && hw.storage.vaultFs ? Number(hw.storage.vaultFs.usagePct) || 0 : null;
    if (disk !== null) rows.push(['磁碟', lvPct(disk, 80, 92), `${disk}%`, true]);
    const idx = hw.index || {};
    rows.push(['全文索引', idx.ready ? 'ok' : idx.building ? 'warn' : 'bad', idx.ready ? '就緒' : idx.building ? '建立中' : '未建立', true]);
    const di = hw.dictIndex || {};
    if (di.enabled) rows.push(['辭典索引', di.ready ? 'ok' : di.building ? 'warn' : 'bad', di.ready ? '就緒' : di.building ? '建立中' : '未建立', true]);
    // 每分鐘請求數：原本只在系統狀態頁的「網路流量」裡，總覽也看得到
    const net = hw.network || {};
    rows.push(['請求', 'ok', `${(Number(net.requestsPerMin) || 0).toLocaleString()} req/min`, false]);
    if (db) rows.push(['帳號資料庫', db.available ? (db.backupsEnabled ? 'ok' : 'warn') : 'bad',
      db.available ? (db.backupsEnabled ? `${db.users} 位使用者` : '自動備份未開啟') : '無法使用', false]);
    rows.push(['已運作', 'ok', formatUptime(hw.system ? hw.system.processUptime : 0), false]);
    return rows;
  }

  /** 系統狀態頁在導覽上的燈：CPU、記憶體、磁碟、索引裡最嚴重的那個。 */
  function updateHardwarePageLight(hw) {
    if (!hw) { setAdminPageLight('hardware', 'warn', '無法取得系統狀態'); return; }
    const rows = adminHealthRows(hw, null).filter(r => r[3]);
    const worst = rows.reduce((a, r) => (ADMIN_LIGHT_RANK[r[1]] > ADMIN_LIGHT_RANK[a] ? r[1] : a), 'ok');
    const notes = rows.filter(r => r[1] === worst && worst !== 'ok').map(r => `${r[0]} ${r[2]}`);
    setAdminPageLight('hardware', worst, notes.length ? notes.join('、') : `CPU ${rows[0][2]}・記憶體 ${rows[1][2]}`);
  }

  function renderOverviewHealth(hw, db) {
    const box = $('ovHealth');
    updateHardwarePageLight(hw);
    if (!box) return;
    if (!hw) { box.innerHTML = '<div class="ov-empty">無法取得系統狀態</div>'; return; }
    box.innerHTML = adminHealthRows(hw, db).map(([label, lv, val]) => `<div class="ov-health-row"><span class="admin-nav-light ${lv}"></span><span>${escHtml(label)}</span><span class="ov-health-val">${escHtml(val)}</span></div>`).join('');
  }

  // ── 總覽：朗讀預先生成 ──
  // 有預先生成的工作（生成中、排隊中、已暫停）時才出現，可以直接暫停、繼續；
  // 和「朗讀」頁的預先生成工作清單用同一組 API（/api/admin/tts/jobs）。
  const OV_PREGEN_ACTIVE = ['running', 'queued', 'paused'];
  let ovPregenTimer = null;
  let ovPregenWired = false;

  async function loadOverviewPregen() {
    clearTimeout(ovPregenTimer);
    if (!$('ovPregenCard')) return;
    const r = await ttsAdminApi('/api/admin/tts/jobs').catch(() => null);
    renderOverviewPregen(r && r.ok ? r.data : null);
  }

  function renderOverviewPregen(d) {
    const card = $('ovPregenCard');
    const list = $('ovPregenList');
    if (!card || !list) return;
    clearTimeout(ovPregenTimer);
    const rank = { running: 0, queued: 1, paused: 2 };
    const jobs = ((d && d.jobs) || []).filter(j => OV_PREGEN_ACTIVE.includes(j.state))
      .sort((a, b) => (rank[a.state] - rank[b.state]) || (a.id - b.id));
    card.hidden = !jobs.length;
    if (!jobs.length) { list.innerHTML = ''; return; }
    const voices = (ttsAdmin.data && ttsAdmin.data.settings && ttsAdmin.data.settings.voices) || [];
    const vname = (id) => { const v = voices.find(x => x.id === id); return v ? (v.name || v.voice) : id; };
    const count = (st) => jobs.filter(j => j.state === st).length;
    const parts = [];
    if (count('running')) parts.push(`${count('running')} 個生成中`);
    if (count('queued')) parts.push(`${count('queued')} 個排隊`);
    if (count('paused')) parts.push(`${count('paused')} 個已暫停`);
    $('ovPregenSub').textContent = parts.join('・');
    const canPause = jobs.some(j => j.state !== 'paused');
    const canResume = jobs.some(j => j.state === 'paused');
    $('ovPregenAll').innerHTML = jobs.length > 1
      ? (canPause ? '<button type="button" class="modal-btn cancel-btn small-btn" data-ov-job-all="pause">⏸ 全部暫停</button>' : '')
        + (canResume ? '<button type="button" class="modal-btn cancel-btn small-btn" data-ov-job-all="resume">▶ 全部繼續</button>' : '')
      : '';
    let ahead = count('running');
    list.innerHTML = jobs.map(j => {
      const cur = j.current && j.current.total ? j.current : null;
      const prog = ttsJobProgress(j);
      const pct = prog.pct;
      let stateLabel = TTS_JOB_STATE[j.state] || j.state;
      if (j.state === 'queued') { stateLabel = ahead ? `排隊中（前面還有 ${ahead} 個）` : '排隊中'; ahead++; }
      const kept = Math.max(0, j.sentencesDone - j.generated - j.failed);
      const detail = [prog.total !== null ? `已處理 ${prog.done.toLocaleString()}／${prog.total.toLocaleString()} 句` : `已處理 ${prog.done.toLocaleString()} 句（總句數計算中）`, `新生成 ${j.generated.toLocaleString()}、原本已有 ${kept.toLocaleString()}${j.failed ? `、失敗 ${j.failed}` : ''}`];
      if (cur) detail.push(`目前：${cur.label || String(cur.file || '').split('/').pop()} ${cur.done}／${cur.total} 句`);
      const pause = j.state !== 'paused';
      const who = `${j.scope} ${vname(j.voice)}`;
      return `<div class="ov-pregen-row is-${j.state}" data-job="${j.id}">
        <div class="ov-pregen-main">
          <div class="ov-pregen-head"><strong>${escHtml(j.scope)}</strong><span class="ov-todo-page">${escHtml(vname(j.voice))}</span><span class="ov-pregen-state">${escHtml(stateLabel)}</span><span class="ov-pregen-pct">${pct}%</span></div>
          <progress max="100" value="${pct}" aria-label="${escHtml(`${who} 進度 ${pct}%`)}"></progress>
          <small>${escHtml(detail.join('・'))}${j.error ? `　⚠️ ${escHtml(j.error)}` : ''}</small>
        </div>
        <button type="button" class="modal-btn ${pause ? 'cancel-btn' : 'submit-btn'} small-btn" data-ov-job-action="${pause ? 'pause' : 'resume'}" aria-label="${escHtml(`${pause ? '暫停' : '繼續'}：${who}`)}">${pause ? '⏸ 暫停' : '▶ 繼續'}</button>
      </div>`;
    }).join('');
    if (jobs.some(j => j.state !== 'paused') && getAdminCurrentPage() === 'overview') {
      ovPregenTimer = setTimeout(() => { if (getAdminCurrentPage() === 'overview') loadOverviewPregen(); }, 5000);
    }
  }

  function wireOverviewPregen() {
    if (ovPregenWired || !$('ovPregenCard')) return;
    ovPregenWired = true;
    $('ovPregenCard').addEventListener('click', async (e) => {
      const one = e.target.closest('[data-ov-job-action]');
      const all = e.target.closest('[data-ov-job-all]');
      if (!one && !all) return;
      const btn = one || all;
      btn.disabled = true;
      let ids;
      let action;
      if (one) {
        ids = [one.closest('[data-job]').dataset.job];
        action = one.dataset.ovJobAction;
      } else {
        action = all.dataset.ovJobAll;
        ids = Array.from(document.querySelectorAll('#ovPregenList [data-job]'))
          .filter(row => (action === 'resume') === row.classList.contains('is-paused'))
          .map(row => row.dataset.job);
      }
      let last = null;
      for (const id of ids) {
        const r = await ttsAdminApi(`/api/admin/tts/jobs/${id}`, { method: 'POST', body: { action } });
        if (!r.ok) { showToast(`❌ ${r.data.error || '操作失敗'}`, 'error'); break; }
        last = r.data;
      }
      if (last) {
        renderOverviewPregen(last);
        showToast(action === 'pause' ? '⏸ 已暫停預先生成' : '▶ 已繼續預先生成', 'success', 2500);
      } else btn.disabled = false;
    });
  }

  async function loadAdminOverview() {
    renderAdminOverviewStatus();
    wireOverviewPregen();
    // 朗讀服務連不上時列入待處理；音色名稱讀到之後再畫預先生成
    refreshTtsAdminLight().then(() => { renderAdminOverviewStatus(); loadOverviewPregen(); });
    const web = !state.isSingleUser;
    const get = async (url) => {
      try { const r = await fetch(url); return r.ok ? await r.json() : null; } catch (_) { return null; }
    };
    const tz = encodeURIComponent(getEffectiveTimezone());
    // 「今日」各數字都取 7 天趨勢的最後一格（後台時區的今天 0 點到現在）；
    // 以前檢索次數用「1 天」＝最近 24 小時，與今日閱讀、訪客不是同一段時間，也多掃一次日誌。
    const [hw, week, ov] = await Promise.all([
      get('/api/admin/hardware'),
      web ? get(`/api/admin/analytics?range=7d&tz=${tz}`) : null,
      web ? accountApi('/api/admin/accounts-overview').then(r => (r.ok ? r.data : null)) : null
    ]);
    if (web) {
      const trend = (week && week.dailyTrend) || [];
      const t = trend[trend.length - 1] || {};
      const y = trend[trend.length - 2] || {};
      $('ovKpiViews').textContent = (t.views || 0).toLocaleString();
      $('ovKpiViewsNote').textContent = ovDelta(t.views || 0, y.views || 0);
      $('ovKpiVisitors').textContent = (t.uniqueIps || 0).toLocaleString();
      $('ovKpiVisitorsNote').textContent = ovDelta(t.uniqueIps || 0, y.uniqueIps || 0);
      $('ovKpiSearches').textContent = (t.searches || 0).toLocaleString();
      $('ovKpiSearchesNote').textContent = week ? `辭典查閱 ${(t.dictLookups || 0).toLocaleString()} 次` : '';
      const c = ov && ov.counts;
      $('ovKpiUsers').textContent = c ? c.users.toLocaleString() : '—';
      $('ovKpiUsersNote').textContent = c ? `未驗證 ${c.unverified}・停用 ${c.disabled}` : '';
      renderOverviewTrend(trend);
      adminOverviewExtra.adminNeedsEmail = !!(ov && ov.adminNeedsEmail);
      updateAnalyticsPageLight(week);
    }
    renderOverviewHealth(hw, ov && ov.database);
    renderAdminOverviewStatus();
  }

  /** 打開後台時在背後把各頁資料載一次，讓導覽燈號與總覽待辦一開始就齊全。 */
  async function preloadAdminLights(settings) {
    const jobs = [];
    if (!state.isSingleUser) {
      setupAdminAccountEvents();
      setupAdminReportsEvents();
      jobs.push(loadSeoSettings(settings).then(() => refreshAdminConfigLights()));
      if (getAdminCurrentPane() !== 'users') jobs.push(loadAdminUsersTab());
      if (getAdminCurrentPane() !== 'accountsys') jobs.push(loadAdminAccountSystemTab());
      if (getAdminCurrentPane() !== 'reports') jobs.push(loadAdminReportsTab());
    }
    await Promise.allSettled(jobs);
    renderAdminOverviewStatus();
    // 等上面那一批讀完再一個一個讀，不然打開後台的瞬間請求太多，會撞到每秒 30 次的 API 限速
    await preloadAdminPageLights();
  }

    return { loadAdminOverview, preloadAdminLights, renderAdminOverviewStatus, updateHardwarePageLight };
  }

  const api = { create };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.MdwAdminOverview = api;
})(typeof window !== 'undefined' ? window : globalThis);
