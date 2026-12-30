/* ================================================================
   mdWebview — 後台：使用者與帳號系統（admin-accounts.js）

   原 app.js §21.7 後半：後台「使用者」「帳號系統」「報表」分頁、活躍帳號名單、
   區塊狀態燈、第三方登入設定引導、寄信設定、報表信。
   拆檔規則見 ARCHITECTURE.md §0.1.1。需要的 app.js 工具由 app.js 第一次用到時
   以 create(host) 傳進來（host 列在下方 const {...} = host）。
   ================================================================ */
(function (root) {
  'use strict';

  function create(host) {
    const { ADMIN_LIGHT_LABEL, ADMIN_LIGHT_RANK, PROVIDER_LABELS, accountApi, closeAdminModal, debounce, downloadBlob, escHtml, fmtDateTime, formatBytes, loadTurnstile, markAdminSaved, openLoginOverlay, refreshAdminSaveBar, rememberAdminField, setAccountUser, showAdminPage, showAdminPageForCard, showBox, showToast, smoothBehavior, state, updateAdminNavLights, updateLegalLinks, updateReadingPageLight, withReauth } = host;
    const $ = (id) => document.getElementById(id);
    const $$ = (sel, r) => (r || document).querySelectorAll(sel);

  // ── 後台：使用者分頁 ──
  const adminUsersState = { page: 1, limit: 50, total: 0, eventsBefore: null };

  function adminNotice(id, text) {
    showBox($(id), text);
  }

  async function loadAdminUsersTab() {
    enhanceAdminCards();
    adminUsersState.page = 1;
    $('adminUserDetail').hidden = true;
    await Promise.all([loadAdminUsers(), loadAdminUserActivity(), loadAdminRegistration(), loadAdminInvites(), loadAdminBotStats(), loadAdminLockouts(), loadAdminEvents(true)]);
  }

  /** 日活躍／週活躍／月活躍與最近 14 天每日活躍人數（/api/admin/users/activity）。 */
  function adminActivityDelta(cur, prev, label) {
    const diff = cur - prev;
    if (!prev && !cur) return '';
    if (diff === 0) return `與${label}持平`;
    return `比${label}${diff > 0 ? '多' : '少'} ${Math.abs(diff)} 位`;
  }

  async function loadAdminUserActivity() {
    const r = await accountApi('/api/admin/users/activity?days=14');
    const box = $('adminUsersActivity');
    if (!box) return;
    if (!r.ok) {
      box.hidden = true;
      return;
    }
    box.hidden = false;
    const a = r.data;
    const adminNote = (w) => (w.admins ? `，含管理員 ${w.admins} 位` : '');
    $('adminActTabN-day').textContent = String(a.dau.count);
    $('adminActTabN-week').textContent = String(a.wau.count);
    $('adminActTabN-month').textContent = String(a.mau.count);
    setupAdminActiveList();
    selectAdminActiveWindow(adminActiveState.window);
    $('adminDauValue').textContent = String(a.dau.count);
    $('adminDauNote').textContent = adminActivityDelta(a.dau.count, a.dau.previous, '再前 24 小時') + adminNote(a.dau);
    $('adminWauValue').textContent = String(a.wau.count);
    $('adminWauNote').textContent = adminActivityDelta(a.wau.count, a.wau.previous, '再前 7 天') + adminNote(a.wau);
    $('adminMauValue').textContent = String(a.mau.count);
    $('adminMauNote').textContent = a.total ? `占全部 ${a.total} 位的 ${Math.round(a.mau.count / a.total * 100)}%` : '';
    $('adminStickValue').textContent = a.mau.count ? `${Math.round(a.dau.count / a.mau.count * 100)}%` : '—';
    $('adminStickNote').textContent = a.mau.count ? '越高代表越多人天天回來' : '還沒有活躍資料';
    $('adminUsersDailyTz').textContent = `（${a.tz} 時區切日，與報表信相同）`;
    const bars = $('adminUsersDailyBars');
    const max = Math.max(1, ...a.daily.map(d => d.count));
    bars.innerHTML = a.daily.map(d => {
      const [, m, day] = d.date.split('-');
      const label = `${Number(m)}/${Number(day)}`;
      const pct = d.count ? Math.max(4, Math.round(d.count / max * 100)) : 0;
      const wd = '日一二三四五六'[new Date(`${d.date}T12:00:00Z`).getUTCDay()];
      return `<div class="admin-daily-bar" role="listitem" tabindex="0" title="${escHtml(`${label}（${wd}）${d.count} 位`)}" aria-label="${escHtml(`${label} 星期${wd}，${d.count} 位活躍`)}">
        <span class="admin-daily-bar-n">${d.count || ''}</span>
        <span class="admin-daily-bar-track"><span class="admin-daily-bar-fill" style="height:${pct}%"></span></span>
        <span class="admin-daily-bar-date${wd === '日' ? ' is-sunday' : ''}">${escHtml(label)}</span>
      </div>`;
    }).join('');
  }

  // ── 活躍帳號名單：日活躍／週活躍／月活躍三個分頁，各自列出該期間活躍的帳號 ──
  const ADMIN_ACTIVE_WINDOWS = {
    day: { label: '日活躍', span: '過去 24 小時', days: 1 },
    week: { label: '週活躍', span: '過去 7 天', days: 7 },
    month: { label: '月活躍', span: '過去 30 天', days: 30 }
  };
  const adminActiveState = { window: 'day', offset: 0, limit: 20, seq: 0, ready: false };

  function fmtAgo(ms) {
    const diff = Math.max(0, Date.now() - ms);
    const min = Math.floor(diff / 60000);
    if (min < 5) return '剛剛';
    if (min < 60) return `${min} 分鐘前`;
    const h = Math.floor(min / 60);
    if (h < 24) return `${h} 小時前`;
    return `${Math.floor(h / 24)} 天前`;
  }

  function setupAdminActiveList() {
    if (adminActiveState.ready) return;
    adminActiveState.ready = true;
    const tabs = [...document.querySelectorAll('.admin-active-tab')];
    tabs.forEach((tab, i) => {
      tab.addEventListener('click', () => selectAdminActiveWindow(tab.dataset.window));
      tab.addEventListener('keydown', (e) => {
        if (e.key !== 'ArrowRight' && e.key !== 'ArrowLeft') return;
        e.preventDefault();
        const next = tabs[(i + (e.key === 'ArrowRight' ? 1 : tabs.length - 1)) % tabs.length];
        next.focus();
        selectAdminActiveWindow(next.dataset.window);
      });
    });
    document.querySelectorAll('.admin-kpi-pick').forEach(tile => {
      const go = () => {
        selectAdminActiveWindow(tile.dataset.window);
        const list = document.querySelector('.admin-active-list');
        if (list) list.scrollIntoView({ behavior: smoothBehavior(), block: 'nearest' });
      };
      tile.addEventListener('click', go);
      tile.addEventListener('keydown', (e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); go(); } });
    });
    $('adminActMore').addEventListener('click', () => loadAdminActiveList(true));
  }

  function selectAdminActiveWindow(win) {
    if (!ADMIN_ACTIVE_WINDOWS[win]) return;
    adminActiveState.window = win;
    document.querySelectorAll('.admin-active-tab').forEach(t => {
      const on = t.dataset.window === win;
      t.setAttribute('aria-selected', on ? 'true' : 'false');
      t.tabIndex = on ? 0 : -1;
    });
    document.querySelectorAll('.admin-kpi-pick').forEach(t => t.classList.toggle('is-picked', t.dataset.window === win));
    $('adminActivePanel').setAttribute('aria-labelledby', `adminActTab-${win}`);
    loadAdminActiveList(false);
  }

  async function loadAdminActiveList(append) {
    const win = adminActiveState.window;
    const meta = ADMIN_ACTIVE_WINDOWS[win];
    if (!append) adminActiveState.offset = 0;
    const seq = ++adminActiveState.seq;
    const q = new URLSearchParams({ window: win, limit: String(adminActiveState.limit), offset: String(adminActiveState.offset) });
    const r = await accountApi(`/api/admin/users/activity/list?${q}`);
    if (seq !== adminActiveState.seq) return; // 已切到別的分頁
    const tbody = $('adminActTbody');
    $('adminActHint').textContent = `${meta.span}內有登入或使用網站的帳號，依最後活躍時間排列；點一列看帳號詳情。`;
    $('adminActDaysHead').textContent = win === 'day' ? '活躍天數' : `${meta.days} 天中來了幾天`;
    if (!r.ok) {
      tbody.innerHTML = `<tr><td colspan="3" class="analytics-empty">${escHtml(r.data.error || '載入失敗')}</td></tr>`;
      $('adminActMore').hidden = true;
      return;
    }
    const { total, users } = r.data;
    if (!append) tbody.innerHTML = '';
    if (!total) {
      tbody.innerHTML = `<tr><td colspan="3" class="analytics-empty">${meta.span}內沒有活躍的帳號</td></tr>`;
    }
    for (const u of users) {
      const tr = document.createElement('tr');
      tr.className = 'admin-user-row';
      tr.tabIndex = 0;
      const when = fmtDateTime(u.last_active_at);
      tr.innerHTML = `<td><strong>${escHtml(u.display_name || u.username || '')}</strong>${u.role === 'admin' ? ' <span class="account-badge">管理員</span>' : ''}<br><span class="field-hint">${escHtml(u.email || u.username || '')}</span></td>
        <td title="${escHtml(when)}${u.last_active_exact ? '' : '（整點，誤差一小時內）'}">${escHtml(fmtAgo(u.last_active_at))}<br><span class="field-hint">${escHtml(when)}</span></td>
        <td class="admin-active-days${win === 'day' ? ' is-none' : ''}">${win === 'day' ? '—' : `${u.active_days}<span class="field-hint"> / ${meta.days} 天</span>`}</td>`;
      tr.addEventListener('click', () => loadAdminUserDetail(u.id));
      tr.addEventListener('keydown', (e) => { if (e.key === 'Enter') loadAdminUserDetail(u.id); });
      tbody.appendChild(tr);
    }
    adminActiveState.offset += users.length;
    const shown = adminActiveState.offset;
    $('adminActInfo').textContent = total ? `${meta.label}共 ${total} 位，已顯示 ${shown} 位` : '';
    const more = $('adminActMore');
    more.hidden = shown >= total;
    more.textContent = `再顯示 ${Math.min(adminActiveState.limit, total - shown)} 位`;
  }

  async function loadAdminUsers() {
    const q = new URLSearchParams({
      q: $('adminUsersSearch').value.trim(),
      status: $('adminUsersStatus').value,
      role: $('adminUsersRole').value,
      provider: $('adminUsersProvider').value,
      verified: $('adminUsersVerified').value,
      page: String(adminUsersState.page),
      limit: String(adminUsersState.limit)
    });
    const r = await accountApi(`/api/admin/users?${q}`);
    const tbody = $('adminUsersTbody');
    if (!r.ok) {
      adminNotice('adminUsersNotice', r.data.error || '載入使用者失敗');
      tbody.innerHTML = '';
      return;
    }
    adminNotice('adminUsersNotice', '');
    adminUsersState.total = r.data.total;
    $('adminUsersTotal').textContent = `共 ${r.data.total} 位`;
    setAdminCardLight('users', 'ok', `共 ${r.data.total} 位使用者`);
    const pages = Math.max(1, Math.ceil(r.data.total / r.data.limit));
    $('adminUsersPageInfo').textContent = `第 ${r.data.page} / ${pages} 頁`;
    $('adminUsersPrev').disabled = r.data.page <= 1;
    $('adminUsersNext').disabled = r.data.page >= pages;
    if (!r.data.users.length) {
      tbody.innerHTML = '<tr><td colspan="5" class="analytics-empty">沒有符合的使用者</td></tr>';
      return;
    }
    tbody.innerHTML = '';
    for (const u of r.data.users) {
      const tr = document.createElement('tr');
      tr.className = 'admin-user-row';
      const methods = [u.has_password ? '密碼' : ''].concat(String(u.providers || '').split(',').filter(Boolean).map(p => PROVIDER_LABELS[p] || p)).filter(Boolean).join('、') || '—';
      tr.innerHTML = `<td><strong>${escHtml(u.display_name || '')}</strong><br><span class="field-hint">${escHtml(u.email || u.username || '')}${u.email && !u.email_verified_at ? '（未驗證）' : ''}</span></td>
        <td>${escHtml(methods)}</td>
        <td>${u.role === 'admin' ? '管理員' : u.is_tester ? '內測人員' : '使用者'}${u.status === 'disabled' ? ' · <span class="account-badge danger">停用</span>' : ''}</td>
        <td>${escHtml(fmtDateTime(u.created_at))}</td>
        <td>${escHtml(fmtDateTime(u.last_login_at))}</td>`;
      tr.addEventListener('click', () => loadAdminUserDetail(u.id));
      tbody.appendChild(tr);
    }
  }

  async function loadAdminUserDetail(id) {
    const box = $('adminUserDetail');
    const r = await accountApi(`/api/admin/users/${id}`);
    if (!r.ok) { adminNotice('adminUsersNotice', r.data.error || '載入失敗'); return; }
    renderAdminUserDetail(r.data.user);
    box.hidden = false;
    box.scrollIntoView({ behavior: smoothBehavior(), block: 'nearest' });
  }

  function renderAdminUserDetail(u) {
    const box = $('adminUserDetail');
    const me = state.account.user;
    box.innerHTML = `<div class="admin-user-detail-head"><strong>${escHtml(u.displayName || u.email || u.username)}</strong>
      <span class="field-hint">#${u.id} · ${escHtml(u.email || '沒有 Email')}${u.username ? ` · 帳號名稱 ${escHtml(u.username)}` : ''}</span></div>
      <div class="field-hint">註冊 ${escHtml(fmtDateTime(u.createdAt))} · 最近登入 ${escHtml(fmtDateTime(u.lastLoginAt))} · 登入中的裝置 ${u.sessions.length} 個 · 同意條款版本 ${escHtml(u.termsVersion || '—')}</div>
      <div class="admin-user-actions"></div>
      <details><summary>最近紀錄</summary><div class="account-list">${u.recentEvents.map(e => `<div class="account-list-row"><span>${escHtml(fmtDateTime(e.at))} · ${escHtml(e.event)}${e.detail ? ` · ${escHtml(e.detail)}` : ''}</span><span class="field-hint">${escHtml(e.ip || '')}</span></div>`).join('') || '<div class="field-hint">沒有紀錄</div>'}</div></details>`;
    const actions = box.querySelector('.admin-user-actions');
    const add = (label, handler, cls = 'secondary-btn') => {
      const b = document.createElement('button');
      b.type = 'button';
      b.className = `modal-btn ${cls} small-btn`;
      b.textContent = label;
      b.addEventListener('click', handler);
      actions.appendChild(b);
    };
    const done = async (r, msg) => {
      if (r.ok) {
        showToast(`✅ ${typeof msg === 'function' ? msg(r) : msg}`, 'success');
        if (r.data.user) renderAdminUserDetail(r.data.user);
        else box.hidden = true;
        loadAdminUsers();
      } else if (r.data.code !== 'REAUTH_CANCELLED') {
        showToast(`❌ ${r.data.error || '操作失敗'}`, 'error', 3500);
      }
    };
    const isSelf = me && me.id === u.id;
    if (u.status === 'active') {
      if (!isSelf) add('停用', async () => {
        if (!confirm('停用後這個帳號會立即登出且無法登入。確定嗎？')) return;
        done(await accountApi(`/api/admin/users/${u.id}/status`, { method: 'POST', body: { status: 'disabled' } }), '已停用');
      });
    } else {
      add('啟用', async () => done(await accountApi(`/api/admin/users/${u.id}/status`, { method: 'POST', body: { status: 'active' } }), '已啟用'));
    }
    if (u.role === 'admin') {
      if (!isSelf) add('取消管理員', async () => {
        done(await withReauth(() => accountApi(`/api/admin/users/${u.id}/role`, { method: 'POST', body: { role: 'user' } })), '已改為一般使用者');
      });
    } else {
      add('設為管理員', async () => {
        if (!confirm('管理員可以修改網站設定與管理所有帳號。確定嗎？')) return;
        done(await withReauth(() => accountApi(`/api/admin/users/${u.id}/role`, { method: 'POST', body: { role: 'admin' } })), '已設為管理員');
      });
    }
    if (u.role !== 'admin') {
      add(u.isTester ? '移出內測人員' : '加入內測人員', async () => {
        done(await accountApi(`/api/admin/users/${u.id}/tester`, { method: 'POST', body: { tester: !u.isTester } }), u.isTester ? '已移出內測人員，立即生效' : (r) => (r.data && r.data.mailed ? '已加入內測人員，也寄信通知對方了' : '已加入內測人員，可以讀內部測試文章。沒有寄信通知，請自己告訴對方'));
      });
    }
    if (u.sessions.length) add('強制登出', async () => done(await accountApi(`/api/admin/users/${u.id}/logout`, { method: 'POST', body: {} }), '已登出所有裝置'));
    if (u.email && !u.emailVerified) add('重寄驗證信', async () => done(await accountApi(`/api/admin/users/${u.id}/resend-verification`, { method: 'POST', body: {} }), '已寄出驗證信'));
    if (u.email) add('寄重設密碼信', async () => done(await withReauth(() => accountApi(`/api/admin/users/${u.id}/send-reset`, { method: 'POST', body: {} })), '已寄出重設密碼信'));
    for (const p of u.providers || []) {
      add(`解除 ${PROVIDER_LABELS[p] || p}`, async () => {
        if (!confirm(`解除這個帳號的 ${PROVIDER_LABELS[p] || p} 登入？`)) return;
        done(await accountApi(`/api/admin/users/${u.id}/unlink`, { method: 'POST', body: { provider: p } }), '已解除綁定');
      });
    }
    add('匯出資料', async () => {
      const r = await accountApi(`/api/admin/users/${u.id}/export`);
      if (!r.ok) { showToast(`❌ ${r.data.error || '匯出失敗'}`, 'error'); return; }
      downloadJson(r.data, `account-${u.id}.json`);
    });
    if (!isSelf) add('刪除帳號', async () => {
      if (!confirm(`確定要刪除「${u.email || u.username || u.id}」？帳號與同步資料會立即刪除，無法復原。`)) return;
      done(await withReauth(() => accountApi(`/api/admin/users/${u.id}`, { method: 'DELETE' })), '帳號已刪除');
    }, 'danger-btn');
  }

  function downloadJson(data, filename) {
    const blob = new Blob([JSON.stringify(data, null, 2)], { type: 'application/json' });
    downloadBlob(blob, filename);
  }

  const REG_BLOCKER_TEXT = { PUBLIC_BASE_URL: '尚未設定網站網址（到「網站與經文庫」填寫網站網址）', MAIL: '尚未設定寄信（到「寄信」頁設定）' };

  let adminRegModeKnown = '';
  let adminLegalVersionKnown = null;

  /** 條款沒發布只有在開放註冊（含邀請制）時才要提醒；關閉註冊的站不需要。 */
  function refreshAdminLegalLight() {
    if (adminLegalVersionKnown === null) return;
    const v = adminLegalVersionKnown;
    const needed = adminRegModeKnown && adminRegModeKnown !== 'closed';
    setAdminCardLight('legal', v ? 'ok' : needed ? 'warn' : 'off',
      v ? `已發布第 ${v} 版` : needed ? '尚未發布，開放註冊前應先發布' : '尚未發布（關閉註冊時不需要）');
  }

  /** 後台卡片的資料讀不到：以前卡片停在空白或舊值，看不出是失敗。401 由登入流程處理。 */
  function adminLoadFailed(what, r) {
    if (r.status === 401) return;
    console.warn(`[Admin] ${what}讀取失敗（HTTP ${r.status}）`);
    if (r.status === 429) return; // 剛打開後台時請求太密，換頁會再讀
    showToast(`後台資料讀取失敗：${r.data.error || `HTTP ${r.status}`}`, 'error'); // 不寫是哪一張卡：同時失敗時只會疊成一則
  }

  async function loadAdminRegistration() {
    const r = await accountApi('/api/admin/registration');
    if (!r.ok) { adminLoadFailed('註冊設定', r); return; }
    $('adminRegMode').value = r.data.mode;
    $('adminRegCap').value = r.data.hourlyCap;
    $('adminRegDomains').value = (r.data.disposableDomains || []).join('\n');
    const blockers = (r.data.blockers || []).map(b => REG_BLOCKER_TEXT[b] || b);
    adminRegModeKnown = r.data.mode;
    // 關閉註冊是站長的選擇：灰燈、不列入待辦；開放時缺寄信或網址才是紅燈。
    const closed = r.data.mode === 'closed';
    setAdminCardLight('registration', closed ? 'off' : blockers.length ? 'bad' : 'ok',
      closed ? '已關閉註冊' : blockers.length ? `註冊暫停中：${blockers.join('；')}` : r.data.mode === 'invite' ? '需邀請碼註冊' : '開放註冊');
    refreshAdminLegalLight();
    showBox($('adminRegBlockers'), blockers.length ? `註冊與寄信類功能暫停中：${blockers.join('；')}` : '');
  }

  async function loadAdminInvites() {
    const r = await accountApi('/api/admin/invites');
    if (r.ok) renderAdminInvites(r.data.invites);
    // 內部測試文章放在哪、讀到幾篇；資料夾有問題時說明原因
    const s = await accountApi('/api/internal/status');
    const el = $('adminInternalInfo');
    if (el && s.ok) {
      el.hidden = false;
      el.textContent = s.data.problem ? `內部測試文章目前關閉：${s.data.problem}（${s.data.dir}）`
        : s.data.exists ? `內部測試文章：${s.data.files} 篇，放在 ${s.data.dir}；全文索引${s.data.index.ready ? `已建立（${s.data.index.files} 篇），` : s.data.index.building ? '建立中，' : '在有人打開目錄或搜尋時建立，'}另存一個檔：${s.data.index.file}`
          : `內部測試文章的資料夾還沒建立。請建立 ${s.data.dir}，把 .md 檔放進去。`;
    }
  }

  function renderAdminInvites(invites) {
    const list = $('adminInviteList');
    list.innerHTML = '';
    if (!invites.length) { list.innerHTML = '<div class="field-hint">還沒有邀請碼</div>'; return; }
    for (const inv of invites) {
      const expired = inv.expires_at && inv.expires_at < Date.now();
      const state_ = inv.revoked_at ? '已作廢' : expired ? '已過期' : inv.uses_left <= 0 ? '已用完' : `剩 ${inv.uses_left} 次`;
      const row = document.createElement('div');
      row.className = 'account-list-row';
      row.innerHTML = `<span><code>…${escHtml(inv.code_hint || '')}</code> ${inv.is_tester ? '<span class="account-badge">內測人員</span> ' : ''}${escHtml(inv.note || '')}<br><span class="field-hint">${escHtml(state_)} · 已用 ${inv.uses_count} 次${inv.is_tester && inv.used_by ? `（${escHtml(inv.used_by)}）` : ''} · ${inv.expires_at ? `到 ${escHtml(fmtDateTime(inv.expires_at))}` : '不過期'}</span></span>`;
      if (!inv.revoked_at && !expired && inv.uses_left > 0) {
        const b = document.createElement('button');
        b.type = 'button';
        b.className = 'modal-btn secondary-btn small-btn';
        b.textContent = '作廢';
        b.addEventListener('click', async () => {
          const d = await accountApi(`/api/admin/invites/${inv.id}/revoke`, { method: 'POST', body: {} });
          if (d.ok) { renderAdminInvites(d.data.invites); showToast('邀請碼已作廢', 'success'); }
          else showToast(`❌ ${d.data.error || '作廢失敗，請稍後再試'}`, 'error');
        });
        row.appendChild(b);
      }
      list.appendChild(row);
    }
  }

  async function loadAdminBotStats() {
    const r = await accountApi('/api/admin/bot-stats');
    if (!r.ok) { adminLoadFailed('防機器人統計', r); return; }
    const b = r.data.blocked || {};
    const ts = r.data.turnstile || {};
    setAdminCardLight('bots', r.data.capHitAt ? 'warn' : 'off', r.data.capHitAt ? `最近達到每小時註冊上限（${fmtDateTime(r.data.capHitAt)}）` : '');
    $('adminBotStats').innerHTML = `<div class="account-list">
      <div class="account-list-row"><span>人機驗證未通過</span><strong>${b.turnstile || 0}</strong></div>
      <div class="account-list-row"><span>隱藏欄位／填表太快</span><strong>${b.honeypot || 0}</strong></div>
      <div class="account-list-row"><span>超過註冊次數限制</span><strong>${b.ratelimit || 0}</strong></div>
      <div class="account-list-row"><span>拒絕的信箱網域</span><strong>${b.disposable || 0}</strong></div>
      <div class="account-list-row"><span>新註冊（24 小時／最近 1 小時）</span><strong>${r.data.signups24h} / ${r.data.signupsLastHour}</strong></div>
    </div>
    <div class="field-hint">Turnstile：${ts.configured ? '已啟用' : '未設定（只靠隱藏欄位與限速）'}${r.data.capHitAt ? ` · 最近一次達到每小時上限：${escHtml(fmtDateTime(r.data.capHitAt))}` : ''}</div>`;
  }

  async function loadAdminLockouts() {
    const r = await accountApi('/api/admin/lockouts');
    if (r.ok) renderAdminLockouts(r.data);
  }

  function renderAdminLockouts(data) {
    const list = $('adminLockoutList');
    list.innerHTML = '';
    setAdminCardLight('lockouts', data.accounts.length + data.ips.length ? 'warn' : 'ok', data.accounts.length + data.ips.length ? `${data.accounts.length + data.ips.length} 個帳號或 IP 被鎖定中` : '沒有被鎖定的帳號或 IP');
    const rows = data.accounts.map(a => ({ key: a.key, text: `帳號 ${a.key}：失敗 ${a.fails} 次${a.lockedUntil ? `，鎖到 ${fmtDateTime(a.lockedUntil)}` : ''}` }))
      .concat(data.ips.map(i => ({ key: i.ip, text: `IP ${i.ip}：15 分鐘內失敗 ${i.fails} 次${i.locked ? '（暫停登入）' : ''}` })));
    if (!rows.length) { list.innerHTML = '<div class="field-hint">目前沒有被鎖定的帳號或 IP</div>'; return; }
    for (const row of rows) {
      const el = document.createElement('div');
      el.className = 'account-list-row';
      el.innerHTML = `<span>${escHtml(row.text)}</span>`;
      const b = document.createElement('button');
      b.type = 'button';
      b.className = 'modal-btn secondary-btn small-btn';
      b.textContent = '解除';
      b.addEventListener('click', async () => {
        const d = await accountApi('/api/admin/lockouts/clear', { method: 'POST', body: { key: row.key } });
        if (d.ok) { renderAdminLockouts(d.data); showToast('已解除鎖定', 'success'); }
        else showToast(`❌ ${d.data.error || '解除失敗，請稍後再試'}`, 'error');
      });
      el.appendChild(b);
      list.appendChild(el);
    }
  }

  async function loadAdminEvents(reset) {
    if (reset) adminUsersState.eventsBefore = null;
    const q = new URLSearchParams({ limit: '100' });
    const ev = $('adminEventsFilter').value.trim();
    const ip = $('adminEventsIp').value.trim();
    if (ev) q.set('event', ev);
    if (ip) q.set('ip', ip);
    if (adminUsersState.eventsBefore) q.set('before', String(adminUsersState.eventsBefore));
    const r = await accountApi(`/api/admin/auth-events?${q}`);
    const tbody = $('adminEventsTbody');
    if (!r.ok) { adminLoadFailed('登入紀錄', r); return; }
    if (reset) tbody.innerHTML = '';
    for (const e of r.data.events) {
      const tr = document.createElement('tr');
      const evLabel = adminEventLabel(e.event);
      tr.innerHTML = `<td>${escHtml(fmtDateTime(e.at))}</td><td title="${escHtml(e.event)}">${escHtml(evLabel)}${evLabel !== e.event ? `<br><span class="field-hint">${escHtml(e.event)}</span>` : ''}</td><td>${escHtml(e.user_label || (e.user_id ? `#${e.user_id}` : '—'))}${e.actor_label ? `<br><span class="field-hint">由 ${escHtml(e.actor_label)}</span>` : ''}</td><td>${escHtml(e.ip || '')}</td><td>${escHtml(e.detail || '')}</td>`;
      tbody.appendChild(tr);
    }
    if (reset && !r.data.events.length) tbody.innerHTML = '<tr><td colspan="5" class="analytics-empty">沒有紀錄</td></tr>';
    const last = r.data.events[r.data.events.length - 1];
    adminUsersState.eventsBefore = last ? last.id : null;
    $('adminEventsMoreBtn').hidden = r.data.events.length < 100;
  }

  // 登入與帳號紀錄：事件代碼換成中文，代碼仍留在下方小字（篩選欄位要用代碼開頭）
  const ADMIN_EVENT_LABELS = {
    login_ok: '登入成功', login_fail: '登入失敗', login_blocked: '登入被鎖定', logout: '登出',
    admin_setup: '建立管理員', admin_migrated: '管理員搬進帳號資料庫', admin_db_restore: '還原帳號資料庫',
    password_rehash: '更新密碼雜湊', admin_tester: '改內測人員身分',
    admin_note_delete: '管理員刪除別人的筆記', admin_note_restore: '管理員復原別人的筆記', admin_note_move: '管理員把筆記接到另一篇'
  };
  function adminEventLabel(code) {
    if (ADMIN_EVENT_LABELS[code]) return ADMIN_EVENT_LABELS[code];
    if (/^bot_/.test(code)) return '擋下機器人';
    return code;
  }

  // ── 後台：帳號系統分頁 ──
  // ── 後台區塊狀態燈與收合 ──
  // 每張 .config-card 標題前有紅綠燈（綠＝正常、黃＝需要注意、紅＝有問題、灰＝沒有需要監控的狀態），
  // 右側有展開／收合箭頭；收合狀態記在 localStorage。燈號由各區塊載入時拿到的真實設定／健康資料決定。
  const ADMIN_COLLAPSE_KEY = 'mdwebview.adminCollapsed';
  const adminLightParts = {};

  function readAdminCollapsed() {
    try { return JSON.parse(localStorage.getItem(ADMIN_COLLAPSE_KEY) || '{}') || {}; } catch (_) { return {}; }
  }

  function writeAdminCollapsed(map) {
    try { localStorage.setItem(ADMIN_COLLAPSE_KEY, JSON.stringify(map)); } catch (_) {}
  }

  function setAdminCardCollapsed(card, collapsed, persist) {
    card.classList.toggle('collapsed', collapsed);
    const btn = card.querySelector('.config-card-toggle');
    if (btn) {
      btn.setAttribute('aria-expanded', String(!collapsed));
      btn.title = collapsed ? '展開' : '收合';
    }
    if (persist && card.dataset.card) {
      const map = readAdminCollapsed();
      if (collapsed) map[card.dataset.card] = 1; else delete map[card.dataset.card];
      writeAdminCollapsed(map);
    }
  }

  /**
   * 幫每張卡片補上狀態燈（只做一次）。
   * 後台改成一頁一件事之後，每頁只有一到三個區塊，不再提供收合：
   * 舊版留下的收合紀錄一併清掉，避免整頁只剩一條標題列。
   */
  function enhanceAdminCards() {
    try { localStorage.removeItem(ADMIN_COLLAPSE_KEY); } catch (_) {}
    document.querySelectorAll('.config-card[data-card]').forEach(card => {
      if (card.dataset.lightsReady) return;
      const header = card.querySelector('.config-card-header');
      if (!header) return;
      card.dataset.lightsReady = '1';
      // HTML 裡已經寫好燈號的卡片（朗讀服務、音檔快取、經目）不要再補一顆：
      // 兩顆燈都用 margin-left:auto，會把看得見的那顆擠到標題列正中間。
      if (header.querySelector(':scope > .status-light')) { setAdminCardCollapsed(card, false, false); renderAdminCardLight(card.dataset.card); return; }
      const light = document.createElement('span');
      light.className = 'status-light off';
      light.setAttribute('role', 'img');
      light.setAttribute('aria-label', '狀態：未啟用');
      light.title = '這個區塊沒有需要監控的狀態';
      header.insertBefore(light, header.firstChild);
      const text = document.createElement('span');
      text.className = 'status-light-text';
      header.insertBefore(text, header.querySelector('.config-card-title').nextSibling);
      setAdminCardCollapsed(card, false, false);
      renderAdminCardLight(card.dataset.card);
    });
  }

  function renderAdminCardLight(key) {
    const card = document.querySelector(`.config-card[data-card="${key}"]`);
    if (!card) return;
    const parts = Object.values(adminLightParts[key] || {});
    const worst = parts.reduce((a, b) => (ADMIN_LIGHT_RANK[b.level] > ADMIN_LIGHT_RANK[a.level] ? b : a), { level: 'off', text: '' });
    const light = card.querySelector('.status-light');
    const label = card.querySelector('.status-light-text');
    if (!light) return;
    light.className = `status-light ${worst.level}`;
    const notable = parts.filter(p => p.level === worst.level).map(p => p.text).filter(Boolean).join('；');
    const text = notable || (worst.level === 'off' ? '' : ADMIN_LIGHT_LABEL[worst.level]);
    light.title = text || '這個區塊沒有需要監控的狀態';
    light.setAttribute('aria-label', `狀態：${ADMIN_LIGHT_LABEL[worst.level]}${text ? `，${text}` : ''}`);
    label.textContent = text;
    updateAdminNavLights();
  }

  /** level: ok | warn | bad | off。同一張卡片可由多個 part 回報，取最嚴重的那個。 */
  function setAdminCardLight(key, level, text, part) {
    (adminLightParts[key] = adminLightParts[key] || {})[part || 'main'] = { level, text: text || '' };
    renderAdminCardLight(key);
  }

  let adminLightsWired = false;
  function wireAdminConfigLights() {
    if (adminLightsWired) return;
    adminLightsWired = true;
    const onEdit = ev => { if (ev.target.closest && ev.target.closest('#adminPaneConfig, #adminPaneSeo')) refreshAdminConfigLights(); };
    document.addEventListener('input', onEdit);
    document.addEventListener('change', onEdit);
  }

  function refreshAdminConfigLights() {
    const val = id => { const el = $(id); return el ? (el.type === 'checkbox' ? el.checked : String(el.value || '').trim()) : ''; };
    const L = setAdminCardLight;
    L('site', !val('settingsMdRoot') ? 'bad' : !val('settingsSiteUrl') ? 'warn' : 'ok',
      !val('settingsMdRoot') ? '尚未設定經文目錄' : !val('settingsSiteUrl') ? '未設定網站網址（影響驗證信連結與 SEO）' : '經文目錄與網址都已設定');
    updateReadingPageLight();
    const footerIssues = [];
    if (val('settingsEnableDownload') && !val('settingsDownloadUrl')) footerIssues.push('已開啟離線下載但沒有填下載網址');
    if (val('settingsEnableDictionary') && !val('settingsDictionaryPath')) footerIssues.push('已開啟辭典但沒有填辭典路徑');
    L('footer', footerIssues.length ? 'warn' : 'ok', footerIssues.join('；'));
    L('announce', val('settingsEnableAnnouncement') ? 'ok' : 'off', val('settingsEnableAnnouncement') ? '首頁顯示中' : '');
    L('cfgbackup', 'off');
    const robots = val('seoRobotsIndex');
    // 不開放搜尋引擎收錄是站長的選擇（有些站本來就不要被搜尋到），顯示灰燈、不列入待辦。
    L('indexing', !robots ? 'off' : val('seoSiteDescription') ? 'ok' : 'warn',
      !robots ? '未開放搜尋引擎收錄' : val('seoSiteDescription') ? '允許收錄，已填網站描述' : '允許收錄，但還沒有填網站描述');
    // 留白時伺服器會用內建的 /og-preview.png，所以不算問題。
    L('og', 'ok', val('seoOgImage') ? '已設定分享預覽圖' : '使用內建的分享預覽圖');
    const verified = ['googleSiteVerification', 'bingSiteVerification', 'baiduSiteVerification'].filter(id => val(id)).length;
    L('webmaster', verified ? 'ok' : 'off', verified ? `已填 ${verified} 個驗證碼` : '');
    L('schema', val('seoEnableSearchBox') ? 'ok' : 'off', val('seoEnableSearchBox') ? '已啟用站內搜尋框結構化資料' : '');
  }

  async function loadAdminAccountSystemTab() {
    enhanceAdminCards();
    const ov = await accountApi('/api/admin/accounts-overview');
    if (!ov.ok) {
      adminNotice('adminAccountSysNotice', ov.data.error || '帳號功能目前無法使用');
      return;
    }
    const o = ov.data;
    const notes = [];
    if (o.adminNeedsEmail) notes.push('你的管理員帳號還沒有 Email，忘記密碼時無法自行重設。請到右上角選單的「偏好設定 → 我的帳號」補上。');
    adminNotice('adminAccountSysNotice', notes.join(' '));
    $('adminPublicBaseUrl').textContent = o.publicBaseUrl ? `${o.publicBaseUrl}${o.publicBaseUrlSource === 'env' ? '（環境變數）' : '（網站網址）'}` : '未設定';
    renderAdminDbStatus(o.database);
    renderAdminSetup(o.setup);
    await Promise.all([loadAdminTurnstile(), loadAdminProviders(), loadAdminMail(), loadAdminMailDns(), loadAdminLegal(), loadAdminBackups()]);
  }

  // 開站設定：每一步對應一張卡片，按「前往」捲到那張卡片。
  const ADMIN_SETUP_HINTS = {
    baseUrl: '驗證信裡的連結要用網站的正式網址，在「網站與經文庫」頁填寫網站網址',
    mail: '填入 Resend 的 API 金鑰與寄件 Email',
    mailTest: '寄一封信給自己，確認收得到（也請看看是不是被當成垃圾信）',
    turnstile: '填入 Cloudflare Turnstile 的 Site key 與 Secret key',
    turnstileTest: '親自通過一次驗證，確認網域設定正確',
    sso: '在「第三方登入」填入金鑰並打開開關，讀者就能用 Google、Facebook、Apple 帳號登入'
  };
  const ADMIN_SETUP_TARGETS = { baseUrl: 'config', mail: 'adminMailCard', mailTest: 'adminMailTestTo', turnstile: 'adminTurnstileCard', turnstileTest: 'adminTurnstileLiveBtn', sso: 'adminSsoCard' };

  function renderAdminSetup(setup) {
    if (!setup) return;
    updateAdminSetupDot(setup);
    const list = $('adminSetupSteps');
    list.innerHTML = '';
    const current = setup.steps.find(st => !st.done);
    setup.steps.forEach((st, i) => {
      const li = document.createElement('li');
      li.className = `setup-step${st.done ? ' done' : ''}${st === current ? ' current' : ''}`;
      li.innerHTML = `<span class="setup-step-mark">${st.done ? '✓' : i + 1}</span>
        <span class="setup-step-text"><strong>${escHtml(st.label)}</strong>${st.required ? '' : ' <span class="field-hint" style="display:inline">（建議）</span>'}
        <span class="field-hint">${st.done && st.at ? `完成於 ${escHtml(fmtDateTime(st.at))}` : escHtml(ADMIN_SETUP_HINTS[st.id] || '')}</span></span>`;
      if (!st.done) {
        const go = document.createElement('button');
        go.type = 'button';
        go.className = `modal-btn ${st === current ? 'submit-btn' : 'secondary-btn'} small-btn`;
        go.textContent = '前往';
        go.addEventListener('click', () => goToAdminSetupStep(st.id));
        li.appendChild(go);
      }
      list.appendChild(li);
    });
    const badge = $('adminSetupBadge');
    const done = setup.steps.filter(st => st.done).length;
    setAdminCardLight('setup', !setup.requiredComplete ? 'bad' : setup.complete ? 'ok' : 'warn',
      !setup.requiredComplete ? `必要步驟尚未完成（${done} / ${setup.steps.length}）` : setup.complete ? '全部完成' : `必要步驟完成，還有建議步驟（${done} / ${setup.steps.length}）`);
    badge.textContent = setup.complete ? '全部完成' : `${done} / ${setup.steps.length}`;
    badge.classList.toggle('danger', !setup.requiredComplete);
  }

  function updateAdminSetupDot(setup) {
    const dot = $('adminAccountSysDot');
    if (dot) dot.hidden = !setup || setup.requiredComplete;
  }

  function goToAdminSetupStep(id) {
    const target = ADMIN_SETUP_TARGETS[id];
    if (target === 'config') {
      showAdminPage('site');
      setTimeout(() => { const el = $('settingsSiteUrl'); if (el) { el.scrollIntoView({ behavior: smoothBehavior(), block: 'center' }); el.focus(); } }, 300);
      return;
    }
    const el = $(target);
    if (!el) return;
    const card = el.closest('.config-card');
    if (card && card.dataset.card) showAdminPageForCard(card.dataset.card);
    const howto = card && card.querySelector('details.setup-howto');
    if (howto && (id === 'mail' || id === 'turnstile')) howto.open = true;
    el.scrollIntoView({ behavior: smoothBehavior(), block: 'start' });
    if (el.tagName === 'INPUT' || el.tagName === 'BUTTON') setTimeout(() => el.focus(), 400);
  }

  /** 登入後台時檢查一次，開站設定沒完成就在「帳號系統」分頁上亮紅點。 */
  async function refreshAdminSetupDot() {
    const r = await accountApi('/api/admin/accounts-overview');
    if (r.ok) updateAdminSetupDot(r.data.setup);
    return r.ok ? r.data.setup : null;
  }

  // ── 第三方登入（Google、Facebook、Apple）──
  // 設定引導：依本站實際的對外網址產生要貼進服務商後台的值，每個值都有複製鈕。
  function ssoValue(value) {
    return '<span class="sso-val"><code>' + escHtml(value) + '</code><button type="button" class="sso-copy-val" data-copy="' + escHtml(value) + '">複製</button></span>';
  }

  function ssoHowto(id, p) {
    let origin = '', host = '', parent = '';
    try { const u = new URL(p.callbackUrl); origin = u.origin; host = u.hostname; } catch (_) { /* 還沒設對外網址 */ }
    if (host && !/^\d+\.\d+\.\d+\.\d+$/.test(host)) parent = host.split('.').slice(-2).join('.');
    const cb = p.callbackUrl;
    const noUrl = '<strong>（還沒有對外網址：請先到「網站與經文庫」頁填寫網站網址，這裡才會顯示要貼的值。）</strong>';
    const v = (x) => x ? ssoValue(x) : noUrl;
    const privacy = origin ? origin + '/privacy' : '';
    const terms = origin ? origin + '/terms' : '';
    if (id === 'google') return [
      '<strong>建立專案。</strong>開 <a href="https://console.cloud.google.com/projectcreate" target="_blank" rel="noopener">Google Cloud 建立專案</a>，專案名稱隨意（例如本站名稱），按「建立」，然後確認畫面上方的專案選單選的是它。',
      '<strong>設定「Google 驗證平台」（OAuth 同意畫面）。</strong>開 <a href="https://console.cloud.google.com/auth/overview" target="_blank" rel="noopener">Google 驗證平台</a>，按「開始使用」，依序填：<ul>' +
        '<li>應用程式名稱：讀者在 Google 授權畫面上看到的名稱，建議用本站名稱。</li>' +
        '<li>使用者支援電子郵件：選你自己的 Gmail。</li>' +
        '<li>目標對象：選「外部」（只有 Google Workspace 組織內部使用才選「內部」）。</li>' +
        '<li>聯絡資訊：填一個你收得到信的信箱。</li>' +
        '<li>同意《Google API 服務使用者資料政策》後按「建立」。</li></ul>',
      '<strong>品牌宣傳。</strong>到左側「品牌宣傳」，填「已授權網域」' + (parent ? '：' + ssoValue(parent) + '（只填主網域，不含 https:// 與子網域）' : '，填網站的主網域（例如 example.com，不含 https:// 與子網域）') + '，並填：<ul>' +
        '<li>應用程式首頁：' + v(origin) + '</li>' +
        '<li>應用程式隱私權政策連結：' + v(privacy) + '</li>' +
        '<li>應用程式服務條款連結：' + v(terms) + '</li></ul>' +
        '最下面按「儲存」。畫面出現「已儲存品牌宣傳變更！」就是成功。',
      '<strong>資料存取（範圍）。</strong>到左側「資料存取」→「新增或移除範圍」，勾選 <code>.../auth/userinfo.email</code>、<code>.../auth/userinfo.profile</code> 與 <code>openid</code>，儲存。只用這三個「非機密」範圍，不需要送 Google 審查。',
      '<strong>建立 OAuth 用戶端。</strong>到左側「用戶端」→「建立用戶端」（或 <a href="https://console.cloud.google.com/auth/clients/create" target="_blank" rel="noopener">直接開這頁</a>），「應用程式類型」選「網頁應用程式」，名稱隨意，然後兩個欄位這樣填：<ul>' +
        '<li><strong>已授權的 JavaScript 來源</strong>（必填，留空會顯示「來源無效：URI 不得留空」）：按「新增 URI」貼上 ' + v(origin) + '。這是網站的「來源」，只有 https://網域，<strong>後面不要加路徑、不要加結尾斜線</strong>。本站是伺服器端登入，這欄實際上用不到，但 Google 要求一定要填。</li>' +
        '<li><strong>已授權的重新導向 URI</strong>：按「新增 URI」貼上 ' + v(cb) + '。這個要<strong>一字不差</strong>，包含 https、網域、路徑，結尾沒有斜線。</li></ul>' +
        '「Use this client for an AI-powered agent」不要勾。按「建立」。',
      '<strong>複製金鑰。</strong>建立後出現的視窗有「用戶端 ID」與「用戶端密鑰」，分別貼到下面對應欄位。密鑰之後只能在該用戶端頁面查看／新增，貼完再離開比較保險。',
      '<strong>發布狀態。</strong>到「目標對象」：狀態是「測試中」時，只有你加入「測試使用者」名單的 Gmail（最多 100 個）能登入，其他人會看到「存取遭封鎖」。要開放給所有讀者，按「發布應用程式」改成「正式版」。只用上述三個範圍，不需要 Google 驗證審查；未驗證時畫面可能多出提示，不影響登入。',
      '<strong>等待生效。</strong>Google 說明「設定可能需要 5 分鐘至數小時才會生效」。剛儲存就檢查若出現 redirect_uri_mismatch，先等幾分鐘再按「檢查設定」。',
      '<strong>常見錯誤。</strong><ul>' +
        '<li><code>redirect_uri_mismatch</code>（錯誤 400）：「已授權的重新導向 URI」與回調網址不是一字不差。常見原因：http／https 不同、有多餘斜線、網域有 www 或沒有、改了設定還沒生效。</li>' +
        '<li><code>access_blocked</code>／「存取遭封鎖」：發布狀態仍是「測試中」而該 Gmail 不在測試使用者名單；到「目標對象」加入或改成「正式版」。</li>' +
        '<li>「來源無效：URI 不得留空」：「已授權的 JavaScript 來源」沒填，貼上網站來源即可。</li>' +
        '<li><code>invalid_client</code>：用戶端 ID 或密鑰貼錯，或貼到前後多了空白。</li>' +
        '<li>授權畫面顯示的是舊名稱或不是本站：到「品牌宣傳」修改應用程式名稱。</li></ul>'
    ];
    if (id === 'facebook') return [
      '<strong>建立應用程式。</strong>開 <a href="https://developers.facebook.com/apps/" target="_blank" rel="noopener">Meta for Developers</a>，用你的 Facebook 帳號登入並註冊為開發人員，按「建立應用程式」。名稱用本站名稱，聯絡電子郵件填你收得到信的信箱；用途選「驗證和要求用戶資料」（使用 Facebook 登入）；商家選「我還不想連結商家資產管理組合」即可。',
      '<strong>加入 Facebook 登入。</strong>在應用程式面板的「使用案例」，點「驗證和要求用戶資料」→「自訂」，新增 <code>email</code> 權限（<code>public_profile</code> 預設就有）。這兩個是基本權限，不需要送 Meta 審核。',
      '<strong>填登入設定。</strong>到「Facebook 登入」→「設定」，確認：<ul>' +
        '<li>用戶端 OAuth 登入：開</li><li>網頁版 OAuth 登入：開</li><li>強制使用 HTTPS 進行 OAuth 重新導向：開</li>' +
        '<li><strong>有效的 OAuth 重新導向 URI</strong>：貼上 ' + v(cb) + '（一字不差，結尾沒有斜線），按「儲存變更」。</li></ul>',
      '<strong>基本資料。</strong>「應用程式設定」→「基本資料」，填：<ul>' +
        '<li>應用程式網域：' + v(host) + '</li>' +
        '<li>隱私權政策網址：' + v(privacy) + '</li>' +
        '<li>服務條款網址：' + v(terms) + '</li>' +
        '<li>使用者資料刪除：選「資料刪除說明網址」，填 ' + v(privacy) + '（本站隱私權政策已說明如何申請刪除）。</li>' +
        '<li>類別：選「教育」或最接近的項目。</li></ul>按「儲存變更」。',
      '<strong>複製金鑰。</strong>同一頁最上面有「應用程式編號」（App ID）與「應用程式密鑰」（按「顯示」，會要你輸入 Facebook 密碼），貼到下面對應欄位。',
      '<strong>切換到「上線」。</strong>頁面最上方的應用程式模式開關從「開發中」切到「上線」。必須先填好隱私權政策網址與類別才能切換。開發中時，只有應用程式的管理員、開發人員與測試人員能登入，其他人會看到「此應用程式目前無法使用」。',
      '<strong>常見錯誤。</strong><ul>' +
        '<li>「URL 已遭封鎖：重新導向失敗」：回調網址沒加到「有效的 OAuth 重新導向 URI」，或「用戶端／網頁版 OAuth 登入」沒開。</li>' +
        '<li>「無法載入網址：這個網址的網域未包含在應用程式網域中」：「基本資料」的應用程式網域沒填對。</li>' +
        '<li>「此應用程式目前無法使用」：還在「開發中」模式。</li>' +
        '<li>登入成功但沒有電子郵件：使用者的 Facebook 帳號沒有已驗證的信箱，或拒絕提供；這種情況本站不會自動合併到既有帳號。</li></ul>'
    ];
    return [
      '<strong>前置條件。</strong>需要付費的 <a href="https://developer.apple.com/programs/" target="_blank" rel="noopener">Apple Developer Program</a> 會員（美金 99 元／年）。網站必須是 https，不能是 localhost 或 IP。以下都在 <a href="https://developer.apple.com/account/resources/identifiers/list" target="_blank" rel="noopener">Certificates, Identifiers &amp; Profiles</a>。',
      '<strong>建立 App ID。</strong>Identifiers → 「+」→ App IDs → App → 填描述與 Bundle ID（例如 <code>' + escHtml(parent ? parent.split('.').reverse().join('.') + '.web' : 'com.example.web') + '</code>），Capabilities 勾選「Sign in with Apple」，Continue → Register。',
      '<strong>建立 Services ID。</strong>Identifiers → 「+」→ Services IDs → 描述填本站名稱，Identifier 填例如 <code>' + escHtml(parent ? parent.split('.').reverse().join('.') + '.signin' : 'com.example.signin') + '</code>。這個 Identifier 就是下面的「Services ID」。Register 之後再點進去，勾選「Sign in with Apple」→ Configure：<ul>' +
        '<li>Primary App ID：選上一步的 App ID。</li>' +
        '<li>Domains and Subdomains：' + v(host) + '（不含 https://）。</li>' +
        '<li>Return URLs：' + v(cb) + '（一字不差）。</li></ul>按 Next → Done → Continue → Save。',
      '<strong>建立 Key。</strong>Keys → 「+」→ 名稱隨意，勾選「Sign in with Apple」→ Configure 選剛才的 App ID → Save → Continue → Register。<strong>Download 只能下載一次</strong>，請保存好 <code>.p8</code> 檔；頁面上的 Key ID（10 碼）貼到下面。',
      '<strong>Team ID。</strong>在 <a href="https://developer.apple.com/account#MembershipDetailsCard" target="_blank" rel="noopener">會員資格詳細資料</a> 的 Team ID（10 碼英數字）。',
      '<strong>貼私鑰。</strong>把 .p8 檔的完整內容（含 BEGIN／END PRIVATE KEY 那兩行）貼到私鑰欄位，或按「選擇檔案」載入。本站會自動產生 Apple 要求的 client secret，不需要自己算。',
      '<strong>注意事項。</strong><ul>' +
        '<li>Apple 只在使用者<strong>第一次</strong>授權時提供姓名；之後登入不會再給。</li>' +
        '<li>使用者可選「隱藏我的電子郵件」，信箱會是 <code>@privaterelay.appleid.com</code>。要寄信給這類地址，須到 Services → Sign in with Apple for Email Communication 登記寄信網域與寄件信箱（Resend 的寄信網域）。</li>' +
        '<li>Return URLs 必須是 https 的公開網址，Apple 會用跨站 POST 呼叫它。</li></ul>',
      '<strong>常見錯誤。</strong><ul>' +
        '<li><code>invalid_client</code>：Services ID、Team ID、Key ID 或私鑰其中之一不對；Services ID 要填 Services ID，不是 App ID。</li>' +
        '<li><code>invalid_request</code>／Invalid redirect_uri：Return URLs 與回調網址不一致，或網域沒登記。</li>' +
        '<li>登入後跳回本站出現錯誤：確認網站是 https 且反向代理沒有擋掉 POST 回調。</li></ul>'
    ];
  }

  async function loadAdminProviders() {
    const r = await accountApi('/api/admin/auth-providers');
    if (!r.ok) { adminLoadFailed('登入方式', r); return; }
    const list = $('adminProviderList');
    list.innerHTML = '';
    const active = r.data.providers.filter(p => p.active).length;
    const idle = r.data.providers.filter(p => p.configured && !p.active).length;
    // 第三方登入是選用的：沒啟用是灰燈，不列入待辦。
    setAdminCardLight('sso', active ? 'ok' : 'off', active ? `${active} 個登入方式啟用中${idle ? `，${idle} 個已關閉` : ''}` : idle ? '金鑰已設定但全部關閉' : '還沒有啟用任何第三方登入（選用）');
    for (const p of r.data.providers) {
      const section = document.createElement('section');
      section.className = 'sso-provider';
      section.dataset.provider = p.id;
      list.appendChild(section);
      renderAdminProvider(section, p);
    }
  }

  function ssoStatusBadge(p) {
    if (p.active) return '<span class="account-badge">啟用中</span>';
    if (p.configured) return '<span class="account-badge danger">已關閉</span>';
    return '<span class="account-badge danger">未設定</span>';
  }

  function renderAdminProvider(section, p) {
    const id = p.id;
    const canToggle = p.configured;
    const webSet = p.fields.filter(f => f.source === 'web');
    const locked = p.fields.filter(f => f.locked);
    section.innerHTML = `
      <div class="sso-head">
        <strong>${escHtml(p.label)}</strong>
        <span class="sso-status">${ssoStatusBadge(p)}</span>
        <label class="toggle-switch sso-toggle-wrap" title="${canToggle ? '在登入畫面顯示這個登入方式' : '金鑰填齊並通過檢查後才能開啟'}">
          <input type="checkbox" class="sso-toggle" data-no-dirty ${p.enabled && p.configured ? 'checked' : ''} ${canToggle ? '' : 'disabled'} aria-label="${escHtml(p.label)} 登入開關">
          <span class="toggle-slider"></span>
        </label>
      </div>
      <details class="setup-howto"><summary>怎麼申請 ${escHtml(p.label)} 的金鑰？（完整逐步說明）</summary><ol class="sso-steps">${ssoHowto(id, p).map(t => `<li>${t}</li>`).join('')}</ol></details>
      <div class="sso-callback">
        <span class="field-hint">回調網址（加到 ${escHtml(p.label)} 後台的重新導向 URI）</span>
        ${p.callbackUrl ? `<div class="account-inline-form"><input type="text" readonly class="sso-callback-input" value="${escHtml(p.callbackUrl)}" aria-label="${escHtml(p.label)} 回調網址"><button type="button" class="modal-btn secondary-btn small-btn sso-copy">複製</button></div>` : '<span class="field-hint">還沒有對外網址，請先到「網站與經文庫」頁填寫網站網址。</span>'}
      </div>
      <div class="setup-form sso-fields"></div>
      <div class="field-hint sso-lock-note"></div>
      <div class="account-inline-form">
        <button type="button" class="modal-btn submit-btn small-btn sso-save admin-legacy-save">儲存並檢查</button>
        <button type="button" class="modal-btn secondary-btn small-btn sso-check" ${p.configured ? '' : 'hidden'}>檢查設定</button>
        <button type="button" class="modal-btn secondary-btn small-btn sso-clear" ${webSet.length ? '' : 'hidden'}>清除網頁上設定的金鑰</button>
      </div>
      <div class="setup-result sso-result" style="display: none;"></div>`;

    const fieldsBox = section.querySelector('.sso-fields');
    const inputs = {};
    for (const f of p.fields) {
      const wrap = document.createElement('div');
      wrap.className = 'sso-field';
      const inputId = `sso-${id}-${f.key}`;
      const label = document.createElement('label');
      label.className = 'field-hint';
      label.htmlFor = inputId;
      label.textContent = f.label;
      const input = document.createElement(f.multiline ? 'textarea' : 'input');
      input.id = inputId;
      if (f.multiline) { input.rows = 4; } else { input.type = f.secret ? 'password' : 'text'; }
      input.autocomplete = 'off';
      input.spellcheck = false;
      input.disabled = !!f.locked;
      input.placeholder = f.set && f.secret ? (f.source === 'file' ? '已由伺服器上的私鑰檔設定' : `已設定（${f.masked}），要更換才需要填`) : (f.placeholder || '');
      if (!f.secret && f.value) input.value = f.value;
      inputs[f.key] = input;
      wrap.appendChild(label);
      wrap.appendChild(input);
      if (f.locked) {
        const note = document.createElement('span');
        note.className = 'field-hint';
        note.textContent = f.source === 'file' ? `由環境變數 ${p.keyFile ? p.keyFile.env : 'APPLE_PRIVATE_KEY_PATH'} 指定的檔案提供` : `由環境變數 ${f.env} 設定，優先於網頁設定`;
        wrap.appendChild(note);
      }
      if (f.unreadable) {
        const note = document.createElement('span');
        note.className = 'field-hint';
        note.textContent = '之前存的內容無法解密（伺服器上的 secrets.key 可能遺失），請重新填寫。';
        wrap.appendChild(note);
      }
      if (f.multiline && !f.locked) {
        // 瀏覽器原生的檔案鈕是英文（Choose File），包成一般按鈕的樣子
        const pickBtn = document.createElement('label');
        pickBtn.className = 'modal-btn secondary-btn small-btn sso-file-btn';
        pickBtn.textContent = '從檔案讀入（.p8）';
        const pick = document.createElement('input');
        pick.type = 'file';
        pick.accept = '.p8,.pem,.txt';
        pick.className = 'sso-file';
        pick.setAttribute('aria-label', '選擇 .p8 檔');
        pick.addEventListener('change', async () => {
          const file = pick.files && pick.files[0];
          if (!file) return;
          rememberAdminField(input);
          input.value = await file.text();
          pickBtn.firstChild.textContent = `已讀入 ${file.name}`;
          refreshAdminSaveBar();
        });
        pickBtn.appendChild(pick);
        wrap.appendChild(pickBtn);
      }
      fieldsBox.appendChild(wrap);
    }
    if (p.keyFile && !p.keyFile.readable) {
      section.querySelector('.sso-lock-note').textContent = `環境變數 ${p.keyFile.env} 指向的私鑰檔讀不到，請確認路徑與權限，或改在網頁上貼私鑰。`;
    } else if (locked.length && locked.some(f => f.source !== 'file')) {
      section.querySelector('.sso-lock-note').textContent = '標示「由環境變數設定」的欄位優先於網頁設定，要改請改伺服器的 .env。';
    }

    const result = section.querySelector('.sso-result');
    const messages = {
      valid: '✅ 服務商接受這組金鑰',
      invalid: '❌ 服務商不接受這組金鑰，請回到它的後台重新複製',
      incomplete: '金鑰還沒填齊',
      unreachable: '⚠️ 暫時連不上服務商，稍後再試',
      uncertain: '⚠️ 服務商回了無法判斷的結果，請實際用這個方式登入一次確認',
      redirect_mismatch: '⚠️ 金鑰正確，但回調網址還沒登記到服務商後台，請把上面的回調網址加進它的重新導向 URI（要一字不差），否則登入會失敗'
    };
    const refresh = (providers) => {
      const fresh = providers.find(x => x.id === id);
      if (fresh) renderAdminProvider(section, fresh);
      return section.querySelector('.sso-result');
    };
    const afterSave = async (r, { toggle }) => {
      if (!r.ok) {
        if (r.data.code === 'REAUTH_CANCELLED') { if (toggle) refresh([p]); return; }
        if (toggle) { const out = refresh([p]); showSetupResult(out, 'error', [`❌ ${r.data.error || '儲存失敗'}`]); }
        else showSetupResult(result, 'error', [`❌ ${r.data.error || '儲存失敗'}`]);
        return;
      }
      const out = refresh(r.data.providers);
      refreshAdminSaveBar();
      const lines = [toggle ? '✅ 已更新' : '✅ 已儲存'];
      if (r.data.check && r.data.check.state === 'valid') lines.push('服務商接受這組金鑰');
      (r.data.warnings || []).forEach(w => lines.push(`⚠️ ${w}`));
      const fresh = r.data.providers.find(x => x.id === id);
      if (!toggle && fresh && fresh.configured && !fresh.enabled) lines.push('下一步：打開上方的開關，讀者就能在登入畫面看到這個登入方式。');
      if (!toggle && fresh && fresh.configured && fresh.enabled) lines.push('已經顯示在登入畫面。建議用另一個瀏覽器實際登入一次確認回調網址有設對。');
      showSetupResult(out, (r.data.warnings || []).length ? '' : 'ok', lines);
      renderAdminSetup(r.data.setup);
      refreshAccountConfig();
    };

    section.querySelector('.sso-toggle').addEventListener('change', async (e) => {
      const enabled = e.target.checked;
      e.target.disabled = true;
      const r = await withReauth(() => accountApi('/api/admin/auth-providers/settings', { method: 'POST', body: { provider: id, enabled } }));
      await afterSave(r, { toggle: true });
    });

    section.querySelector('.sso-save').addEventListener('click', async () => {
      const btn = section.querySelector('.sso-save');
      const fields = {};
      for (const f of p.fields) {
        if (f.locked) continue;
        fields[f.key] = inputs[f.key].value;
      }
      btn.disabled = true;
      showSetupResult(result, '', ['向 ' + p.label + ' 確認金鑰中…']);
      const r = await withReauth(() => accountApi('/api/admin/auth-providers/settings', { method: 'POST', body: { provider: id, fields } }));
      btn.disabled = false;
      await afterSave(r, { toggle: false });
    });

    section.querySelector('.sso-check').addEventListener('click', async () => {
      showSetupResult(result, '', ['向 ' + p.label + ' 確認金鑰中…']);
      const r = await accountApi('/api/admin/auth-providers/check', { method: 'POST', body: { provider: id } });
      if (!r.ok) { showSetupResult(result, 'error', [`❌ ${r.data.error || '檢查失敗'}`]); return; }
      const st = r.data.check.state;
      showSetupResult(result, st === 'valid' ? 'ok' : (st === 'invalid' ? 'error' : ''), [messages[st] || st, r.data.check.detail && st === 'invalid' ? r.data.check.detail : '']);
    });

    section.querySelector('.sso-clear').addEventListener('click', async () => {
      if (!confirm(`清除網頁上設定的 ${p.label} 金鑰？清除後讀者無法再用 ${p.label} 登入，已綁定的帳號仍保留。`)) return;
      const clear = p.fields.filter(f => f.source === 'web').map(f => f.key);
      const r = await withReauth(() => accountApi('/api/admin/auth-providers/settings', { method: 'POST', body: { provider: id, clear } }));
      await afterSave(r, { toggle: true });
    });

    section.querySelectorAll('.sso-copy-val').forEach((b) => b.addEventListener('click', async () => {
      try { await navigator.clipboard.writeText(b.dataset.copy); showToast('✅ 已複製', 'success', 1500); }
      catch (_) { showToast('複製失敗，請手動選取', 'info', 2500); }
    }));
    const copy = section.querySelector('.sso-copy');
    if (copy) {
      copy.addEventListener('click', async () => {
        const input = section.querySelector('.sso-callback-input');
        try { await navigator.clipboard.writeText(input.value); showToast('✅ 已複製回調網址', 'success', 1800); }
        catch (_) { input.select(); document.execCommand('copy'); showToast('已選取，請按 Ctrl/⌘+C 複製', 'info', 2500); }
      });
    }
  }

  async function loadAdminMail() {
    const r = await accountApi('/api/admin/mail');
    if (r.ok) { renderAdminMail(r.data); fillAdminMailForm(r.data); }
  }

  function settingSourceText(d) {
    if (!d || !d.source) return '未設定';
    return d.source === 'env' ? `由環境變數 ${d.env} 設定` : '在網頁上設定';
  }

  function parseMailFrom(from) {
    const m = String(from || '').trim().match(/^(?:(.*?)\s*<\s*([^\s<>@]+@[^\s<>@]+)\s*>|([^\s<>@]+@[^\s<>@]+))$/);
    if (!m) return { name: '', address: '' };
    return m[2] ? { name: m[1].replace(/^"|"$/g, '').trim(), address: m[2] } : { name: '', address: m[3] };
  }

  function fillAdminMailForm(m) {
    const st = m.settings || {};
    const provider = $('adminMailProvider');
    provider.value = m.provider || (st.provider && st.provider.source ? '' : 'resend');
    provider.disabled = !!(st.provider && st.provider.locked);
    const key = $('adminMailApiKey');
    key.value = '';
    key.disabled = !!(st.apiKey && st.apiKey.locked);
    key.placeholder = st.apiKey && st.apiKey.set ? `已設定（${st.apiKey.masked}），要更換才需要填` : 're_ 開頭';
    const from = parseMailFrom(m.from);
    $('adminMailFromName').value = from.name || (m.from ? '' : (($('settingsSiteName') || {}).value || 'mdWebview').trim());
    $('adminMailFromAddress').value = from.address;
    const fromLocked = !!(st.from && st.from.locked);
    $('adminMailFromName').disabled = fromLocked;
    $('adminMailFromAddress').disabled = fromLocked;
    $('adminMailClearKeyBtn').hidden = !(st.apiKey && st.apiKey.source === 'web');
    const locked = ['provider', 'apiKey', 'from'].filter(k => st[k] && st[k].locked).map(k => st[k].env);
    const notes = [];
    if (locked.length) notes.push(`${locked.join('、')} 已在伺服器的環境變數設定，優先於網頁設定，這裡不能修改。`);
    if (st.apiKey && st.apiKey.unreadable) notes.push('之前存的金鑰無法解密（伺服器上的 secrets.key 可能遺失），請重新貼上金鑰。');
    $('adminMailLockNote').textContent = notes.join(' ');
    syncAdminMailFormState();
  }

  function syncAdminMailFormState() {
    $('adminMailResendFields').hidden = $('adminMailProvider').value !== 'resend';
  }

  function showSetupResult(el, kind, lines) {
    el.classList.add('setup-result');
    el.classList.toggle('ok', kind === 'ok');
    el.classList.toggle('error', kind === 'error');
    el.textContent = lines.filter(Boolean).join('\n');
    el.style.display = lines.some(Boolean) ? 'block' : 'none';
  }

  function renderAdminMail(m) {
    const st = m.settings || {};
    const mailOk = m.configured && m.provider === 'resend';
    setAdminCardLight('mail', mailOk ? (m.failures24h > 0 ? 'warn' : 'ok') : m.provider === 'log' ? 'warn' : 'bad',
      mailOk ? (m.failures24h > 0 ? `24 小時內寄送失敗 ${m.failures24h} 封` : '可以寄信') : m.provider === 'log' ? '測試模式，信不會真的寄出' : '無法寄信，註冊與重設密碼信都寄不出去');
    const providerText = m.provider === 'resend' ? 'Resend' : m.provider === 'log' ? '只寫進日誌（測試用，不會真的寄出）' : '停用';
    const missingLabels = { MAIL_PROVIDER: '寄信服務', MAIL_API_KEY: 'API 金鑰', MAIL_FROM: '寄件 Email' };
    const missing = (m.missingEnv || []).length ? `<div class="account-list-row"><span>還缺</span><span class="account-badge danger">${escHtml(m.missingEnv.map(n => missingLabels[n] || n).join('、'))}</span></div>` : '';
    $('adminMailStatus').innerHTML = `
      <div class="account-list-row"><span>狀態</span><span>${m.configured && m.provider === 'resend' ? '<span class="account-badge">可以寄信</span>' : m.provider === 'log' ? '<span class="account-badge danger">測試模式</span>' : '<span class="account-badge danger">無法寄信</span>'}</span></div>
      <div class="account-list-row"><span>寄信服務</span><span>${escHtml(providerText)}<br><span class="field-hint">${escHtml(settingSourceText(st.provider))}</span></span></div>
      <div class="account-list-row"><span>寄件人</span><span>${escHtml(m.from || '未設定')}${m.from ? `<br><span class="field-hint">${escHtml(settingSourceText(st.from))}</span>` : ''}</span></div>
      <div class="account-list-row"><span>API 金鑰</span><span>${m.apiKeySet ? `<span class="account-badge">已設定 ${escHtml((st.apiKey && st.apiKey.masked) || '')}</span><br><span class="field-hint">${escHtml(settingSourceText(st.apiKey))}</span>` : '<span class="account-badge danger">未設定</span>'}</span></div>
      ${missing}
      <div class="account-list-row"><span>最近一次寄出</span><span>${m.lastSentAt ? escHtml(fmtDateTime(m.lastSentAt)) : '—'}</span></div>
      <div class="account-list-row"><span>24 小時內寄送失敗</span><span>${m.failures24h}</span></div>`;
  }


  // ── 報表信（📬 報表分頁，後端 lib/reports.js） ──────────────
  const REPORT_WEEKDAYS = ['日', '一', '二', '三', '四', '五', '六'];
  let adminReportsEventsReady = false;

  function setupAdminReportsEvents() {
    if (adminReportsEventsReady) return;
    adminReportsEventsReady = true;
    const hours = Array.from({ length: 24 }, (_, h) => `<option value="${h}">${String(h).padStart(2, '0')}:00</option>`).join('');
    $('adminReportsDailyHour').innerHTML = hours;
    $('adminReportsWeeklyHour').innerHTML = hours;

    $('adminReportsSaveBtn').addEventListener('click', async () => {
      const body = {
        timezone: $('adminReportsTz').value.trim() || 'Asia/Taipei',
        recipients: $('adminReportsRecipients').value.split(/[\s,;]+/).map(x => x.trim()).filter(Boolean),
        daily: { enabled: $('adminReportsDailyOn').checked, hour: Number($('adminReportsDailyHour').value) },
        weekly: { enabled: $('adminReportsWeeklyOn').checked, weekday: Number($('adminReportsWeeklyDay').value), hour: Number($('adminReportsWeeklyHour').value) }
      };
      const r = await accountApi('/api/admin/reports/settings', { method: 'POST', body });
      if (!r.ok) { showToast(`❌ ${r.data.error || '儲存失敗'}`, 'error', 4000); return; }
      showToast('✅ 報表設定已儲存', 'success');
      markAdminSaved('reports');
      renderAdminReports(r.data);
    });

    const preview = async (kind) => {
      const frame = $('adminReportsPreview');
      const info = $('adminReportsPreviewInfo');
      info.textContent = '產生中…';
      const r = await accountApi(`/api/admin/reports/preview?kind=${kind}`);
      if (!r.ok) { info.textContent = r.data.error || '產生失敗'; return; }
      info.textContent = `主旨：${r.data.subject}`;
      frame.hidden = false;
      frame.srcdoc = r.data.html;
      $('adminReportsSendKind').value = kind;
    };
    $('adminReportsPreviewDailyBtn').addEventListener('click', () => preview('daily'));
    $('adminReportsPreviewWeeklyBtn').addEventListener('click', () => preview('weekly'));

    $('adminReportsSendBtn').addEventListener('click', async () => {
      const btn = $('adminReportsSendBtn');
      btn.disabled = true;
      const r = await accountApi('/api/admin/reports/send', {
        method: 'POST',
        body: { kind: $('adminReportsSendKind').value, to: $('adminReportsTestTo').value.trim() }
      });
      btn.disabled = false;
      if (r.data && r.data.status) renderAdminReports(r.data.status);
      if (r.ok) showToast(`✅ ${r.data.message}，請到信箱確認（也看看垃圾郵件匣）`, 'success', 5000);
      else showToast(`❌ ${r.data.error || '寄信失敗'}`, 'error', 5000);
    });
  }

  async function loadAdminReportsTab() {
    const r = await accountApi('/api/admin/reports');
    if (!r.ok) {
      $('adminReportsStatus').innerHTML = `<div class="field-hint">${escHtml(r.data.error || '無法載入報表設定')}</div>`;
      setAdminCardLight('reports', 'bad', r.data.error || '無法載入');
      return;
    }
    renderAdminReports(r.data);
  }

  function renderAdminReports(d) {
    const s = d.settings;
    $('adminReportsTz').value = s.timezone;
    $('adminReportsTzText').textContent = s.timezone;
    $('adminReportsDailyOn').checked = s.daily.enabled;
    $('adminReportsDailyHour').value = String(s.daily.hour);
    $('adminReportsWeeklyOn').checked = s.weekly.enabled;
    $('adminReportsWeeklyDay').value = String(s.weekly.weekday);
    $('adminReportsWeeklyHour').value = String(s.weekly.hour);
    $('adminReportsRecipients').value = s.recipients.join('\n');
    $('adminReportsRecipients').placeholder = d.adminEmails.length ? `留白會寄給：${d.adminEmails.join('、')}` : '管理員帳號都還沒有 Email，請填收件人';

    const notice = $('adminReportsNotice');
    const problems = [];
    if (!d.mail.configured) problems.push('寄信還沒設定好，報表不會寄出。請先到「寄信」頁設定 Resend。');
    else if (d.mail.provider === 'log') problems.push('寄信目前是測試模式（只寫進日誌），報表不會真的寄出。');
    if (!d.recipients.length) problems.push('沒有收件人：請填收件人，或替管理員帳號設定 Email。');
    notice.textContent = problems.join('\n');
    notice.style.display = problems.length ? '' : 'none';

    const anyOn = s.daily.enabled || s.weekly.enabled;
    const lastFail = (d.history || []).find(h => h.trigger !== 'test');
    setAdminCardLight('reports',
      !anyOn ? 'off' : problems.length ? 'bad' : lastFail && !lastFail.ok ? 'warn' : 'ok',
      !anyOn ? '' : problems.length ? '報表寄不出去' : lastFail && !lastFail.ok ? '上次寄送失敗' : '會依排程寄出');

    const when = (ms) => (ms ? fmtDateTime(ms) : '—');
    $('adminReportsStatus').innerHTML = `
      <div class="account-list-row"><span>收件人</span><span>${d.recipients.length ? escHtml(d.recipients.join('、')) : '<span class="account-badge danger">沒有收件人</span>'}</span></div>
      <div class="account-list-row"><span>下次寄日報</span><span>${s.daily.enabled ? escHtml(when(d.nextRun.daily)) : '已關閉'}</span></div>
      <div class="account-list-row"><span>下次寄週報</span><span>${s.weekly.enabled ? `${escHtml(when(d.nextRun.weekly))}（週${REPORT_WEEKDAYS[s.weekly.weekday]}）` : '已關閉'}</span></div>
      <div class="account-list-row"><span>排程已處理到</span><span>日報 ${escHtml(d.lastSent.daily || '—')}・週報 ${escHtml(d.lastSent.weekly || '—')}</span></div>
      <div class="field-hint">時間以你的瀏覽器時區顯示；報表本身以 ${escHtml(s.timezone)} 切日。</div>`;

    const kindName = { daily: '日報', weekly: '週報' };
    const trig = { schedule: '排程', manual: '手動', test: '測試' };
    const hist = d.history || [];
    $('adminReportsHistory').innerHTML = hist.length ? hist.map(h => `
      <div class="account-list-row"><span>${escHtml(fmtDateTime(h.at))}・${escHtml(kindName[h.kind] || h.kind)} ${escHtml(h.period)}・${escHtml(trig[h.trigger] || h.trigger)}<br><span class="field-hint">${escHtml((h.to || []).join('、'))}${h.error ? `｜${escHtml(h.error)}` : ''}</span></span>
      <span class="account-badge${h.ok ? '' : ' danger'}">${h.ok ? `已寄 ${h.sent}` : '失敗'}</span></div>`).join('')
      : '<div class="field-hint">還沒有寄過報表。</div>';
  }

  async function loadAdminMailDns() {
    const box = $('adminMailDns');
    box.innerHTML = '<div class="field-hint">檢查中…</div>';
    const r = await accountApi('/api/admin/mail/dns');
    if (!r.ok) { box.innerHTML = `<div class="field-hint">${escHtml(r.data.error || '檢查失敗')}</div>`; return; }
    renderAdminMailDns(r.data);
  }

  function renderAdminMailDns(d) {
    const box = $('adminMailDns');
    if (!d.domain) { box.innerHTML = '<div class="field-hint">先在上面填好寄件 Email，才能檢查寄件網域的 DNS。</div>'; return; }
    box.innerHTML = '';
    for (const rec of d.records) {
      const badge = rec.ok ? '<span class="account-badge">正常</span>' : rec.required ? '<span class="account-badge danger">找不到</span>' : '<span class="account-badge danger">建議新增</span>';
      const row = document.createElement('div');
      row.className = 'account-list-row';
      row.innerHTML = `<span><strong>${escHtml(rec.label)}</strong> ${badge}${rec.required ? '' : ' <span class="field-hint">（選用）</span>'}
        <br><span class="field-hint">${escHtml(rec.type)} <code>${escHtml(rec.name)}</code></span>
        ${rec.ok ? '' : `<br><span class="field-hint">${escHtml(rec.hint)}</span>`}
        ${rec.found.length ? `<br><span class="field-hint">目前：${escHtml(rec.found.join(' ； '))}</span>` : ''}</span>`;
      box.appendChild(row);
    }
    const resendText = {
      known: d.resend && d.resend.domainStatus === 'verified' ? '✅ Resend 回報這個網域已驗證，可以寄信' : `⚠️ Resend 回報這個網域的狀態是「${d.resend && d.resend.domainStatus}」，驗證通過前寄不出信（DNS 剛改過的話，到 Resend 的 Domains 頁面按 Verify DNS Records）`,
      domain_missing: `⚠️ Resend 帳號裡沒有 ${d.domain} 這個網域，請先在 Resend 的 Domains 新增`,
      send_only: '這把金鑰只能寄信，查不到 Resend 上的驗證狀態；以上是 DNS 實際查到的結果。到 Resend 的 Domains 頁面看到 Verified 就代表可以寄信',
      invalid: '⚠️ Resend 不接受目前的 API 金鑰，無法查詢網域狀態',
      unreachable: '暫時連不上 Resend，無法查詢網域狀態'
    };
    const lines = [];
    if (d.resend && resendText[d.resend.state]) lines.push(resendText[d.resend.state]);
    if (d.note) lines.push(d.note);
    lines.push(`檢查時間：${fmtDateTime(d.checkedAt)}。DNS 剛修改後可能要幾分鐘才會生效；Cloudflare 的記錄請設為「僅 DNS」（灰雲）。`);
    for (const text of lines) {
      const foot = document.createElement('div');
      foot.className = 'field-hint';
      foot.textContent = text;
      box.appendChild(foot);
    }
  }

  async function loadAdminTurnstile() {
    const r = await accountApi('/api/admin/turnstile');
    if (r.ok) { renderAdminTurnstile(r.data); fillAdminTurnstileForm(r.data); }
  }

  function fillAdminTurnstileForm(t) {
    const st = t.settings || {};
    const site = $('adminTurnstileSiteKey');
    site.value = t.siteKey || '';
    site.disabled = !!(st.siteKey && st.siteKey.locked);
    const secret = $('adminTurnstileSecret');
    secret.value = '';
    secret.disabled = !!(st.secret && st.secret.locked);
    secret.placeholder = st.secret && st.secret.set ? `已設定（${st.secret.masked}），要更換才需要填` : '0x 開頭';
    $('adminTurnstileHowtoHost').textContent = t.expectedHostname || '你的網域';
    $('adminTurnstileDisableBtn').hidden = !((st.siteKey && st.siteKey.source === 'web') || (st.secret && st.secret.source === 'web'));
    const locked = ['siteKey', 'secret'].filter(k => st[k] && st[k].locked).map(k => st[k].env);
    const notes = [];
    if (locked.length) notes.push(`${locked.join('、')} 已在伺服器的環境變數設定，優先於網頁設定，這裡不能修改。`);
    if (st.secret && st.secret.unreadable) notes.push('之前存的 secret 無法解密（伺服器上的 secrets.key 可能遺失），請重新貼上。');
    $('adminTurnstileLockNote').textContent = notes.join(' ');
    $('adminTurnstileLiveBtn').disabled = !t.configured;
  }

  function renderAdminTurnstile(t) {
    setAdminCardLight('turnstile', t.configured ? 'ok' : 'off', t.configured ? '已設定' : '未設定（選用，用來擋機器人註冊）');
    const yes = text => `<span class="account-badge">${text}</span>`;
    const no = text => `<span class="account-badge danger">${text}</span>`;
    const last = t.lastResult;
    $('adminTurnstileStatus').innerHTML = `
      <div class="account-list-row"><span>狀態</span><span>${t.configured ? yes('已啟用') : no('未啟用')}</span></div>
      <div class="account-list-row"><span>Site key</span><span>${t.siteKey ? `<code>${escHtml(t.siteKey)}</code>` : no('未設定')}</span></div>
      <div class="account-list-row"><span>Secret</span><span>${t.secretSet ? yes(`已設定 ${escHtml((t.settings && t.settings.secret && t.settings.secret.masked) || '')}`) : no('未設定')}</span></div>
      ${t.usesTestKeys ? '<div class="account-list-row"><span>金鑰種類</span><span class="account-badge danger">Cloudflare 測試金鑰，正式網站請換掉</span></div>' : ''}
      <div class="account-list-row"><span>Cloudflare 上要允許的網域</span><span>${escHtml(t.expectedHostname || '—')}</span></div>
      <div class="account-list-row"><span>最近一次驗證</span><span>${last ? `${last.ok ? '通過' : `未通過 ${escHtml(last.reason || '')}`} · ${escHtml(fmtDateTime(last.at))}` : '—'}</span></div>
      <div class="account-list-row"><span>保護的動作</span><span>${escHtml((t.protects || []).join('、'))}</span></div>
      ${t.configured ? '' : '<div class="field-hint">未啟用時，註冊與登入只靠隱藏欄位、停留時間與次數限制擋機器人。</div>'}`;
  }

  const TURNSTILE_REASON_TEXT = {
    'hostname-mismatch': '網域不符：Cloudflare 上這個 widget 的 Hostname 沒有包含目前的網站網域',
    'invalid-input-secret': 'Secret 不對',
    'invalid-input-response': '驗證碼無效或已過期，請再試一次',
    'timeout-or-duplicate': '驗證碼已過期或用過了，請再試一次',
    'missing-input-response': '沒有取得驗證碼'
  };

  let adminTurnstileWidget = null;
  async function startAdminTurnstileLiveTest() {
    const box = $('adminTurnstileLiveBox');
    const out = $('adminTurnstileCheckResult');
    const info = await accountApi('/api/admin/turnstile');
    if (!info.ok || !info.data.configured) { out.textContent = '請先填好 Site key 與 Secret key'; return; }
    box.hidden = false;
    box.innerHTML = '';
    out.textContent = '請完成下方的驗證…';
    let ts;
    try { ts = await loadTurnstile(); } catch (_) { out.textContent = '載入 Turnstile 失敗，請檢查網路或瀏覽器的擋廣告外掛'; return; }
    if (adminTurnstileWidget !== null) { try { ts.remove(adminTurnstileWidget); } catch (_) {} }
    adminTurnstileWidget = ts.render(box, {
      sitekey: info.data.siteKey,
      action: 'admin-test',
      theme: document.documentElement.getAttribute('data-theme') === 'light' ? 'light' : 'dark',
      callback: async (token) => {
        out.textContent = '向 Cloudflare 確認中…';
        const r = await accountApi('/api/admin/turnstile/verify', { method: 'POST', body: { token } });
        if (!r.ok) { out.textContent = r.data.error || '驗證失敗'; return; }
        out.textContent = r.data.ok
          ? '✅ 實測通過，訪客可以正常註冊'
          : `❌ ${TURNSTILE_REASON_TEXT[r.data.reason] || (r.data.unavailable ? '暫時連不上 Cloudflare' : r.data.reason || '未通過')}`;
        renderAdminTurnstile(r.data.info);
        renderAdminSetup(r.data.setup);
      },
      'error-callback': (code) => {
        out.textContent = String(code).startsWith('110200')
          ? '❌ 網域不符：請到 Cloudflare 的 Turnstile 設定，把目前的網域加進 Hostname'
          : `❌ Turnstile 顯示失敗（${code}），請確認 Site key 是否正確`;
        return true;
      }
    });
  }

  async function loadAdminLegal() {
    const r = await accountApi('/api/admin/legal');
    if (!r.ok) { adminLoadFailed('條款', r); return; }
    $('adminLegalPrivacy').value = r.data.privacy || '';
    $('adminLegalTerms').value = r.data.terms || '';
    $('adminLegalMajor').checked = false;
    adminLegalVersionKnown = r.data.version || 0;
    refreshAdminLegalLight();
    $('adminLegalVersion').textContent = r.data.version ? `第 ${r.data.version} 版 · ${fmtDateTime(r.data.updatedAt)}` : '尚未發布';
  }

  function renderAdminDbStatus(d) {
    const box = $('adminDbStatus');
    setAdminCardLight('db', !d || !d.available ? 'bad' : d.inMemory ? 'warn' : 'ok',
      !d || !d.available ? '資料庫無法使用' : d.inMemory ? '記憶體資料庫，重啟後資料消失' : '資料庫正常', 'db');
    if (!d || !d.available) {
      box.innerHTML = `<div class="account-list-row"><span>資料庫</span><strong>無法使用</strong></div>${d && d.error ? `<div class="field-hint">${escHtml(d.error)}</div>` : ''}`;
      return;
    }
    box.innerHTML = `
      <div class="account-list-row"><span>結構版本</span><span>${d.userVersion} / ${d.schemaVersion}${d.lastMigrationAt ? `（${escHtml(fmtDateTime(d.lastMigrationAt))} 升級）` : ''}</span></div>
      <div class="account-list-row"><span>大小</span><span>${escHtml(formatBytes(d.size + d.walSize))}${d.inMemory ? '（記憶體資料庫，重啟後消失）' : ''}</span></div>
      <div class="account-list-row"><span>帳號數</span><span>${d.users}</span></div>`;
  }

  async function loadAdminBackups() {
    const r = await accountApi('/api/admin/db-backups');
    if (r.ok) renderAdminBackups(r.data.backups, r.data.status);
  }

  function renderAdminBackups(backups, status) {
    const list = $('adminBackupList');
    list.innerHTML = '';
    $('adminBackupNowBtn').disabled = !!(status && status.inMemory) || !(status && status.backupsEnabled);
    setAdminCardLight('db', !(status && status.backupsEnabled) ? 'warn' : backups.length ? 'ok' : 'warn',
      !(status && status.backupsEnabled) ? '自動備份未啟用' : backups.length ? '' : '還沒有任何備份', 'backups');
    if (!backups.length) { list.innerHTML = '<div class="field-hint">還沒有備份</div>'; return; }
    for (const b of backups) {
      const row = document.createElement('div');
      row.className = 'account-list-row';
      row.innerHTML = `<span>${escHtml(b.name)}<br><span class="field-hint">${escHtml(fmtDateTime(b.mtime))} · ${escHtml(formatBytes(b.size))}</span></span>`;
      const dl = document.createElement('button');
      dl.type = 'button';
      dl.className = 'modal-btn secondary-btn small-btn';
      dl.textContent = '下載';
      dl.addEventListener('click', async () => {
        const fetchFile = async () => {
          const res = await fetch(`/api/admin/db-backups/download?name=${encodeURIComponent(b.name)}`, { credentials: 'same-origin' });
          if (res.ok) return { ok: true, status: 200, blob: await res.blob(), data: {} };
          let data = {};
          try { data = await res.json(); } catch (_) {}
          return { ok: false, status: res.status, data };
        };
        const r = await withReauth(fetchFile);
        if (r.ok) downloadBlob(r.blob, b.name);
        else if (r.data.code !== 'REAUTH_CANCELLED') showToast(`❌ ${r.data.error || '下載失敗'}`, 'error');
      });
      const rs = document.createElement('button');
      rs.type = 'button';
      rs.className = 'modal-btn danger-btn small-btn';
      rs.textContent = '還原';
      rs.addEventListener('click', async () => {
        if (!confirm(`用 ${b.name} 覆蓋目前的帳號資料庫？備份之後新增或修改的帳號會消失（還原前會先自動備份目前的資料庫）。`)) return;
        const clearSessions = $('adminRestoreClearSessions').checked;
        const r = await withReauth(() => accountApi('/api/admin/db-backups/restore', { method: 'POST', body: { name: b.name, clearSessions } }));
        if (r.ok) {
          showToast('✅ 已還原帳號資料庫', 'success', 3500);
          if (clearSessions) {
            setAccountUser(null);
            closeAdminModal();
            openLoginOverlay();
            return;
          }
          loadAdminAccountSystemTab();
        } else if (r.data.code !== 'REAUTH_CANCELLED') {
          showToast(`❌ ${r.data.error || '還原失敗'}`, 'error', 4000);
        }
      });
      row.appendChild(dl);
      row.appendChild(rs);
      list.appendChild(row);
    }
  }

  let adminAccountEventsReady = false;
  function setupAdminAccountEvents() {
    if (adminAccountEventsReady) return;
    adminAccountEventsReady = true;
    const reload = () => { adminUsersState.page = 1; loadAdminUsers(); };
    $('adminUsersSearch').addEventListener('input', debounce(reload, 300));
    ['adminUsersStatus', 'adminUsersRole', 'adminUsersProvider', 'adminUsersVerified'].forEach(id => $(id).addEventListener('change', reload));
    $('adminUsersPrev').addEventListener('click', () => { adminUsersState.page = Math.max(1, adminUsersState.page - 1); loadAdminUsers(); });
    $('adminUsersNext').addEventListener('click', () => { adminUsersState.page += 1; loadAdminUsers(); });

    $('adminRegSaveBtn').addEventListener('click', async () => {
      const r = await accountApi('/api/admin/registration', {
        method: 'POST',
        body: { mode: $('adminRegMode').value, hourlyCap: $('adminRegCap').value, disposableDomains: $('adminRegDomains').value }
      });
      if (r.ok) { showToast('✅ 註冊設定已儲存', 'success'); markAdminSaved('registration'); loadAdminRegistration(); refreshAccountConfig(); }
      else showToast(`❌ ${r.data.error || '儲存失敗'}`, 'error');
    });

    // 內測人員的碼只能用一次：次數那一欄鎖在 1
    $('adminInviteTester').addEventListener('change', (e) => {
      $('adminInviteUses').disabled = e.target.checked;
      if (e.target.checked) $('adminInviteUses').value = '1';
    });
    // 連結把碼放在 # 後面，不會送到伺服器、也不進日誌；打開就帶好邀請碼
    $('adminInviteLinkBtn').addEventListener('click', async () => {
      const url = `${window.location.origin}/#invite=${$('adminInviteNewCode').textContent}`;
      try { await navigator.clipboard.writeText(url); showToast('✅ 已複製邀請連結，傳給對方就可以', 'success', 2500); }
      catch (_) { window.prompt('請複製這個邀請連結', url); }
    });
    $('adminInviteCopyBtn').addEventListener('click', async () => {
      const code = $('adminInviteNewCode').textContent;
      try { await navigator.clipboard.writeText(code); showToast('✅ 已複製邀請碼', 'success', 1800); }
      catch (_) {
        const range = document.createRange();
        range.selectNodeContents($('adminInviteNewCode'));
        const sel = window.getSelection(); sel.removeAllRanges(); sel.addRange(range);
        showToast('請按 Ctrl+C／⌘C 複製已選取的邀請碼', 'info', 3000);
      }
    });

    $('adminInviteCreateBtn').addEventListener('click', async () => {
      const r = await accountApi('/api/admin/invites', {
        method: 'POST',
        body: { usesLeft: $('adminInviteUses').value, expiresInDays: $('adminInviteDays').value, note: $('adminInviteNote').value, tester: $('adminInviteTester').checked }
      });
      if (!r.ok) { showToast(`❌ ${r.data.error || '產生失敗'}`, 'error'); return; }
      $('adminInviteNewCode').textContent = r.data.code;
      $('adminInviteNew').hidden = false;
      $('adminInviteNote').value = '';
      renderAdminInvites(r.data.invites);
    });

    $('adminLockoutClearAllBtn').addEventListener('click', async () => {
      const r = await accountApi('/api/admin/lockouts/clear', { method: 'POST', body: {} });
      if (r.ok) renderAdminLockouts(r.data);
    });
    $('adminEventsRefreshBtn').addEventListener('click', () => loadAdminEvents(true));
    $('adminEventsMoreBtn').addEventListener('click', () => loadAdminEvents(false));

    $('adminMailTestBtn').addEventListener('click', async () => {
      const r = await accountApi('/api/admin/mail/test', { method: 'POST', body: { to: $('adminMailTestTo').value.trim() } });
      if (r.ok) { showToast(`✅ ${r.data.message}，請到信箱確認（也看看垃圾郵件匣）`, 'success', 5000); renderAdminMail(r.data.status); renderAdminSetup(r.data.setup); }
      else showToast(`❌ ${r.data.error || '寄信失敗'}`, 'error', 4000);
    });

    $('adminMailDnsBtn').addEventListener('click', loadAdminMailDns);

    $('adminTurnstileCheckBtn').addEventListener('click', async () => {
      const out = $('adminTurnstileCheckResult');
      out.textContent = '檢查中…';
      const r = await accountApi('/api/admin/turnstile/test', { method: 'POST', body: {} });
      if (!r.ok) { out.textContent = r.data.error || '檢查失敗'; return; }
      const msg = {
        not_set: 'Secret 尚未設定',
        unreachable: `連不上 Cloudflare（${r.data.detail || ''}），請稍後再試`,
        invalid_secret: '❌ Cloudflare 不接受這個 secret，請確認 TURNSTILE_SECRET_KEY',
        test_secret: '⚠️ 這是 Cloudflare 測試 secret，任何人都會通過驗證',
        valid: '✅ Cloudflare 接受這個 secret'
      };
      out.textContent = msg[r.data.state] || r.data.state;
      renderAdminTurnstile(r.data.info);
    });


    $('adminMailProvider').addEventListener('change', syncAdminMailFormState);

    $('adminMailSaveBtn').addEventListener('click', async () => {
      const btn = $('adminMailSaveBtn');
      const out = $('adminMailSaveResult');
      const name = $('adminMailFromName').value.trim().replace(/[<>"]/g, '');
      const address = $('adminMailFromAddress').value.trim();
      const body = {};
      if (!$('adminMailProvider').disabled) body.provider = $('adminMailProvider').value;
      const resend = $('adminMailProvider').value === 'resend';
      const key = resend ? $('adminMailApiKey').value.trim() : '';
      if (resend) {
        if (!key && !$('adminMailApiKey').disabled && !$('adminMailApiKey').placeholder.startsWith('已設定')) {
          showSetupResult(out, 'error', ['請貼上 Resend 的 API 金鑰']);
          return;
        }
        if (!$('adminMailFromAddress').disabled) {
          if (!address) { showSetupResult(out, 'error', ['請填寄件 Email，例如 noreply@你的網域']); return; }
          body.from = name ? `${name} <${address}>` : address;
        }
        if (key) body.apiKey = key;
      }
      btn.disabled = true;
      showSetupResult(out, '', [key ? '向 Resend 確認金鑰中…' : '儲存中…']);
      const r = await withReauth(() => accountApi('/api/admin/mail/settings', { method: 'POST', body }));
      btn.disabled = false;
      if (!r.ok) {
        if (r.data.code === 'REAUTH_CANCELLED') { showSetupResult(out, '', []); return; }
        showSetupResult(out, 'error', [`❌ ${r.data.error || '儲存失敗'}`]);
        return;
      }
      const lines = ['✅ 已儲存'];
      if (r.data.keyCheck && r.data.keyCheck.state === 'valid_send_only') lines.push('Resend 金鑰有效（只能寄信，這是建議的權限）');
      if (r.data.keyCheck && r.data.keyCheck.state === 'valid') lines.push('Resend 金鑰有效（完整權限）');
      (r.data.warnings || []).forEach(w => lines.push(`⚠️ ${w}`));
      if (r.data.mail.configured && r.data.mail.provider === 'resend') lines.push('下一步：確認下方 DNS 都是「正常」，然後寄一封測試信給自己。');
      showSetupResult(out, (r.data.warnings || []).length ? '' : 'ok', lines);
      markAdminSaved('mail');
      renderAdminMail(r.data.mail);
      fillAdminMailForm(r.data.mail);
      renderAdminSetup(r.data.setup);
      loadAdminMailDns();
      refreshAccountConfig();
    });

    $('adminMailClearKeyBtn').addEventListener('click', async () => {
      if (!confirm('移除網頁上設定的 Resend 金鑰？移除後無法寄驗證信，註冊與忘記密碼會暫停。')) return;
      const r = await withReauth(() => accountApi('/api/admin/mail/settings', { method: 'POST', body: { clearApiKey: true } }));
      if (!r.ok) { if (r.data.code !== 'REAUTH_CANCELLED') showToast(`❌ ${r.data.error || '移除失敗'}`, 'error'); return; }
      showSetupResult($('adminMailSaveResult'), '', ['已移除金鑰']);
      renderAdminMail(r.data.mail);
      fillAdminMailForm(r.data.mail);
      renderAdminSetup(r.data.setup);
      refreshAccountConfig();
    });

    $('adminTurnstileSaveBtn').addEventListener('click', async () => {
      const btn = $('adminTurnstileSaveBtn');
      const out = $('adminTurnstileSaveResult');
      const body = {};
      if (!$('adminTurnstileSiteKey').disabled) body.siteKey = $('adminTurnstileSiteKey').value.trim();
      const secret = $('adminTurnstileSecret').value.trim();
      if (secret) body.secret = secret;
      btn.disabled = true;
      showSetupResult(out, '', [secret ? '向 Cloudflare 確認 secret 中…' : '儲存中…']);
      const r = await withReauth(() => accountApi('/api/admin/turnstile/settings', { method: 'POST', body }));
      btn.disabled = false;
      if (!r.ok) {
        if (r.data.code === 'REAUTH_CANCELLED') { showSetupResult(out, '', []); return; }
        showSetupResult(out, 'error', [`❌ ${r.data.error || '儲存失敗'}`]);
        return;
      }
      const lines = ['✅ 已儲存'];
      if (r.data.secretCheck && r.data.secretCheck.state === 'valid') lines.push('Cloudflare 接受這個 secret');
      (r.data.warnings || []).forEach(w => lines.push(`⚠️ ${w}`));
      if (r.data.info.configured) lines.push('下一步：按「開始實測」親自通過一次驗證。');
      showSetupResult(out, (r.data.warnings || []).length ? '' : 'ok', lines);
      markAdminSaved('turnstile');
      renderAdminTurnstile(r.data.info);
      fillAdminTurnstileForm(r.data.info);
      renderAdminSetup(r.data.setup);
      refreshAccountConfig();
    });

    $('adminTurnstileDisableBtn').addEventListener('click', async () => {
      if (!confirm('停用 Turnstile？之後註冊只靠隱藏欄位與次數限制擋機器人。')) return;
      const r = await withReauth(() => accountApi('/api/admin/turnstile/settings', { method: 'POST', body: { disable: true } }));
      if (!r.ok) { if (r.data.code !== 'REAUTH_CANCELLED') showToast(`❌ ${r.data.error || '停用失敗'}`, 'error'); return; }
      showSetupResult($('adminTurnstileSaveResult'), '', ['已停用 Turnstile']);
      $('adminTurnstileLiveBox').hidden = true;
      renderAdminTurnstile(r.data.info);
      fillAdminTurnstileForm(r.data.info);
      renderAdminSetup(r.data.setup);
      refreshAccountConfig();
    });

    $('adminTurnstileLiveBtn').addEventListener('click', startAdminTurnstileLiveTest);

    $('adminLegalSaveBtn').addEventListener('click', async () => {
      const major = $('adminLegalMajor').checked;
      if (major && !confirm('勾選「重大變更」後，所有已註冊的人下次登入都要重新同意。確定發布嗎？')) return;
      const r = await accountApi('/api/admin/legal', {
        method: 'POST',
        body: { privacy: $('adminLegalPrivacy').value, terms: $('adminLegalTerms').value, major }
      });
      if (r.ok) { showToast('✅ 已發布', 'success'); markAdminSaved('legal'); loadAdminLegal(); refreshAccountConfig(); }
      else showToast(`❌ ${r.data.error || '發布失敗'}`, 'error');
    });

    $('adminBackupNowBtn').addEventListener('click', async () => {
      const r = await accountApi('/api/admin/db-backups', { method: 'POST', body: {} });
      if (r.ok) { showToast(`✅ 已備份 ${r.data.backup.name}`, 'success'); renderAdminBackups(r.data.backups, { backupsEnabled: true }); }
      else showToast(`❌ ${r.data.error || '備份失敗'}`, 'error');
    });
  }

  async function refreshAccountConfig() {
    const cfg = await accountApi('/api/auth/config');
    if (cfg.ok) {
      state.account.config = cfg.data;
      updateLegalLinks();
    }
  }

    return { enhanceAdminCards, loadAdminAccountSystemTab, loadAdminBackups, loadAdminReportsTab, loadAdminUsersTab, refreshAdminConfigLights, refreshAdminSetupDot, renderAdminDbStatus, setAdminCardCollapsed, setAdminCardLight, setupAdminAccountEvents, setupAdminReportsEvents, wireAdminConfigLights };
  }

  const api = { create };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.MdwAdminAccounts = api;
})(typeof window !== 'undefined' ? window : globalThis);
