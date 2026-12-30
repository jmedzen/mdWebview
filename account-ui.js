/* ================================================================
   mdWebview — 登入與我的帳號（account-ui.js）

   原 app.js §21.7 前半與後段：右上角整合選單、啟動時讀登入者、沒有權限與登入過期、
   登入卡片（含第一次使用建立帳號）與即時檢查、我的帳號。後台的使用者與帳號系統分頁在 admin-accounts.js。
   拆檔規則見 ARCHITECTURE.md §0.1.1。需要的 app.js 工具由 app.js 第一次用到時
   以 create(host) 傳進來（host 列在下方 const {...} = host）。
   ================================================================ */
(function (root) {
  'use strict';

  function create(host) {
    const { $, $$, LIGHT_THEMES, PROVIDER_LABELS, adminPageFromHash, animateOut, applyDisplayScript, stepFontSize, cancelLeave, chooseTheme, dismissDisplayScriptNotice, escHtml, finishLibrarySyncBeforeLogout, internalLib, isLeaving, makeQuoteCard, normalizeDisplayScript, onLibraryAccountChange, openLibrary, openSettingsOverlay, openUserSettingsOverlay, closeUserSettingsModal, placeUnder, refreshTtsStatus, setupLibrary, setupLibrarySync, setupOfflinePassages, showToast, state, takePendingQuoteCard, ttsClearAllOffline, ttsOfflineCounts, ttsResumeAfterLogin, ttsRt, updateLibraryCount } = host;

  // ═══════════════════════════════════════════════════════════
  // §21.7 使用者帳號（登入、註冊、我的帳號、後台「使用者」與「帳號系統」分頁）
  //
  // Session 放在 HttpOnly cookie，前端不保存任何 token；state.account.user
  // 只是畫面用的快照（/api/me）。單機模式沒有帳號，整段功能隱藏。
  // ═══════════════════════════════════════════════════════════
  const ACCOUNT_URL_PARAMS = ['auth', 'token', 'status', 'mode', 'code', 'provider', 'created', 'inviteUnused'];
  const authUi = { view: 'login', loginStep: 'email', lookedUp: '', openedAt: 0, resetToken: '', turnstileWidget: null, turnstileToken: '', needTurnstile: false, pendingReauth: null, afterLogin: '' };

  /** JSON 請求；回傳 { ok, status, data }，不丟出例外（網路錯誤時 status 為 0）。 */
  async function accountApi(url, { method = 'GET', body } = {}) {
    const opts = { method, headers: {}, credentials: 'same-origin' };
    if (body !== undefined) {
      opts.headers['Content-Type'] = 'application/json';
      opts.body = JSON.stringify(body);
    }
    for (let n = 0; ; n++) {
      try {
        const res = await fetch(url, opts);
        let data = {};
        try { data = await res.json(); } catch (_) {}
        // 全站 API 限速（每秒 30 次）擋下的讀取：等一秒再讀。打開後台時各頁同時預載，
        // 以前這些請求被擋掉後燈號就缺了（寄信、登入方式、條款等顯示成灰燈）。
        // 只重試 GET，登入等動作自己的限速（另有錯誤碼）不在此列。
        if (res.status === 429 && method === 'GET' && n < 2 && data && data.error === 'Too Many Requests') {
          await new Promise(r => setTimeout(r, 1100 + n * 400));
          continue;
        }
        return { ok: res.ok, status: res.status, data };
      } catch (_) {
        return { ok: false, status: 0, data: { error: '網路連線失敗，請稍後再試' } };
      }
    }
  }

  /** 需要「10 分鐘內重新驗證」的操作：遇到 REAUTH_REQUIRED 就先請使用者驗證，再重試一次。 */
  async function withReauth(run) {
    const first = await run();
    if (first.status !== 403 || !first.data || first.data.code !== 'REAUTH_REQUIRED') return first;
    const passed = await openReauthOverlay();
    if (!passed) return { ok: false, status: 403, data: { error: '已取消', code: 'REAUTH_CANCELLED' } };
    return run();
  }

  function fmtDateTime(ms) {
    if (!ms) return '—';
    const d = new Date(ms);
    const pad = (n) => String(n).padStart(2, '0');
    return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}`;
  }

  function describeUserAgent(ua) {
    const s = String(ua || '');
    const browser = /Edg\//.test(s) ? 'Edge' : /Chrome\//.test(s) ? 'Chrome' : /Firefox\//.test(s) ? 'Firefox' : /Safari\//.test(s) ? 'Safari' : '瀏覽器';
    const os = /iPhone|iPad/.test(s) ? 'iOS' : /Android/.test(s) ? 'Android' : /Mac OS X/.test(s) ? 'macOS' : /Windows/.test(s) ? 'Windows' : /Linux/.test(s) ? 'Linux' : '';
    return os ? `${browser} · ${os}` : browser;
  }

  function showBox(el, text) {
    if (!el) return;
    el.textContent = text || '';
    el.style.display = text ? 'block' : 'none';
  }

  // ── 右上角整合選單：帳號狀態、繁簡、主題、偏好設定、後台、登出 ──
  function accountsEnabled() {
    return !state.isSingleUser && !!(state.account.config && state.account.config.accountsEnabled);
  }

  /** 新讀者現在能不能建立帳號（後台沒關閉註冊）。 */
  function canCreateAccount() {
    return (state.account.config || {}).registrationMode !== 'closed';
  }

  /** 依登入狀態與部署模式更新按鈕外觀與選單項目；任何時候呼叫都安全。 */
  function updateUserMenu() {
    const btn = $('userMenuBtn');
    if (!btn) return;
    const user = state.account.user;
    const accounts = accountsEnabled();
    const name = user ? String(user.displayName || user.email || user.username || '?') : '';
    const initial = name ? Array.from(name)[0].toUpperCase() : '';

    btn.classList.toggle('signed-in', !!user);
    btn.classList.toggle('no-accounts', !accounts && !user);
    const label = user ? `選單（${name}）：帳號、繁簡、主題與設定` : '選單：帳號、繁簡、主題與設定';
    btn.title = label;
    btn.setAttribute('aria-label', label);
    if ($('userMenuInitial')) $('userMenuInitial').textContent = initial;

    const accountBox = $('userMenuAccount');
    if (accountBox) accountBox.hidden = !accounts && !user;
    const avatar = $('userMenuAvatar');
    if (avatar) {
      if (initial) avatar.textContent = initial;
      else avatar.innerHTML = '<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" aria-hidden="true"><circle cx="12" cy="8" r="4"/><path d="M4 21a8 8 0 0 1 16 0"/></svg>';
      avatar.classList.toggle('signed-out', !user);
    }
    if ($('userMenuName')) $('userMenuName').textContent = user ? name : '尚未登入';
    if ($('userMenuRole')) $('userMenuRole').hidden = !(user && user.role === 'admin');
    const sub = $('userMenuSub');
    if (sub) {
      const detail = user ? (user.email && user.email !== name ? user.email : (user.username && user.username !== name ? user.username : '')) : '登入後可同步書籤與閱讀進度';
      sub.textContent = detail;
      sub.hidden = !detail;
    }
    if ($('userMenuAuthRow')) $('userMenuAuthRow').hidden = !!user;
    if ($('userMenuAuthHint')) $('userMenuAuthHint').hidden = !canCreateAccount();

    // 我的帳號、意見回饋是偏好設定裡的分頁：有帳號功能就顯示，沒登入時分頁裡是登入鈕
    const showAccountTabs = accounts || !!user;
    if ($('userMenuSettingsSub')) $('userMenuSettingsSub').textContent = showAccountTabs ? '排版、帳號、回饋' : '排版、紀錄、備份';
    for (const id of ['settingsTab-account', 'settingsTab-feedback']) if ($(id)) $(id).hidden = !showAccountTabs;
    for (const id of ['accountPaneGuest', 'feedbackPaneGuest']) if ($(id)) $(id).hidden = !!user;
    for (const id of ['accountPaneUser', 'feedbackPaneUser']) if ($(id)) $(id).hidden = !user;
    const showAdmin = state.isSingleUser || state.isAdmin;
    if ($('userMenuAdminBtn')) $('userMenuAdminBtn').hidden = !showAdmin;
    if ($('userMenuAdminLabel')) $('userMenuAdminLabel').textContent = state.isSingleUser ? '系統設定' : '後台系統設定';
    if ($('userMenuLogoutBtn')) $('userMenuLogoutBtn').hidden = !user;
    if ($('userMenuLogoutSep')) $('userMenuLogoutSep').hidden = !user;
    if ($('userMenuFontSize') && state.fontSize) $('userMenuFontSize').textContent = state.fontSize;
    updateLibraryCount();
  }

  function updateUserMenuScript() {
    $$('#userMenuScriptGroup .user-menu-seg-btn').forEach(b => {
      const on = b.getAttribute('data-value') === state.displayScript;
      b.classList.toggle('active', on);
      b.setAttribute('aria-pressed', on ? 'true' : 'false');
    });
  }

  function updateUserMenuTheme(theme) {
    $$('#userMenuThemeGroup .user-menu-theme, #settingThemeGroup .user-menu-theme').forEach(b => {
      const on = b.getAttribute('data-value') === theme;
      b.classList.toggle('active', on);
      b.setAttribute('aria-pressed', on ? 'true' : 'false');
    });
  }

  function isUserMenuOpen() {
    const panel = $('userMenuPanel');
    return !!panel && !panel.hidden && !isLeaving(panel);
  }

  function userMenuItems() {
    return Array.from($$('#userMenuPanel button')).filter(b => !b.hidden && b.offsetParent !== null);
  }

  function openUserMenu() {
    const panel = $('userMenuPanel');
    if (!panel) return;
    dismissDisplayScriptNotice();
    updateUserMenu();
    updateUserMenuScript();
    updateUserMenuTheme(state.themePref || state.currentTheme || document.documentElement.getAttribute('data-theme'));
    cancelLeave(panel);
    panel.hidden = false;
    placeUnder($('userMenuBtn'), panel);
    $('userMenuBtn').setAttribute('aria-expanded', 'true');
    const items = userMenuItems();
    const first = items.find(b => b.classList.contains('active')) || items[0];
    if (first) first.focus({ preventScroll: true });
  }

  function closeUserMenu(returnFocus = false) {
    const panel = $('userMenuPanel');
    if (!panel || panel.hidden || isLeaving(panel)) return;
    animateOut(panel, () => { panel.hidden = true; });
    $('userMenuBtn').setAttribute('aria-expanded', 'false');
    if (returnFocus) $('userMenuBtn').focus({ preventScroll: true });
  }

  /** 點選單項目：先關選單再做事，避免選單蓋在開出來的視窗上。 */
  function userMenuAction(fn) {
    return (e) => {
      e.preventDefault();
      closeUserMenu();
      fn();
    };
  }

  function setupUserMenu() {
    const btn = $('userMenuBtn');
    const panel = $('userMenuPanel');
    if (!btn || !panel) return;

    btn.addEventListener('click', (e) => {
      e.stopPropagation();
      if (isUserMenuOpen()) closeUserMenu();
      else openUserMenu();
    });
    document.addEventListener('click', (e) => {
      if (isUserMenuOpen() && !e.target.closest('#userMenu')) closeUserMenu();
    });
    panel.addEventListener('keydown', (e) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        e.stopPropagation();
        closeUserMenu(true);
        return;
      }
      if (e.key === 'ArrowDown' || e.key === 'ArrowUp' || e.key === 'Home' || e.key === 'End') {
        const items = userMenuItems();
        if (!items.length) return;
        e.preventDefault();
        const i = items.indexOf(document.activeElement);
        let next;
        if (e.key === 'Home') next = 0;
        else if (e.key === 'End') next = items.length - 1;
        else if (e.key === 'ArrowDown') next = i < 0 ? 0 : (i + 1) % items.length;
        else next = i <= 0 ? items.length - 1 : i - 1;
        items[next].focus();
      }
    });
    panel.addEventListener('focusout', (e) => {
      if (e.relatedTarget && !e.relatedTarget.closest('#userMenu')) closeUserMenu();
    });

    // 繁簡與主題：在選單內直接切換，選單保持開著，看得到切換結果
    $$('#userMenuScriptGroup .user-menu-seg-btn').forEach(b => {
      b.addEventListener('click', () => {
        const v = normalizeDisplayScript(b.getAttribute('data-value'));
        if (v && v !== state.displayScript) {
          dismissDisplayScriptNotice();
          applyDisplayScript(v, true, { announce: true });
        }
      });
    });
    $$('#userMenuThemeGroup .user-menu-theme').forEach(b => {
      b.addEventListener('click', () => {
        const theme = b.getAttribute('data-value');
        if (theme && theme !== state.themePref) chooseTheme(theme);
      });
    });

    // 字級：選單保持開著，看得到字變大變小
    $('userMenuFontDec').addEventListener('click', () => stepFontSize(-1));
    $('userMenuFontInc').addEventListener('click', () => stepFontSize(1));
    $('userMenuLibraryBtn').addEventListener('click', userMenuAction(() => openLibrary()));
    setupLibrary();
    setupOfflinePassages();

    $('userMenuLoginBtn').addEventListener('click', userMenuAction(() => openAccountAuth('login')));
    $('userMenuSettingsBtn').addEventListener('click', userMenuAction(() => openUserSettingsOverlay()));
    $('userMenuAdminBtn').addEventListener('click', userMenuAction(() => openSettingsOverlay()));
    $('userMenuLogoutBtn').addEventListener('click', userMenuAction(() => accountLogout()));

    updateUserMenu();
    updateUserMenuScript();
    updateUserMenuTheme(state.themePref || state.currentTheme || document.documentElement.getAttribute('data-theme'));
  }

  // ── 啟動：讀設定、目前登入者、處理信件連結與第三方登入回來的網址 ──
  async function initAccounts() {
    // 先把網址上的 auth 參數拿下來並清掉，避免 token 留在瀏覽紀錄或被分享出去。
    const params = new URLSearchParams(window.location.search);
    const authAction = params.get('auth');
    const authParams = {};
    if (authAction) {
      for (const k of ACCOUNT_URL_PARAMS) {
        if (params.has(k)) authParams[k] = params.get(k);
        params.delete(k);
      }
      const qs = params.toString();
      history.replaceState(history.state, '', window.location.pathname + (qs ? `?${qs}` : '') + window.location.hash);
    }
    const invite = internalLib().takeInvite(); // 邀請連結 /#invite=碼：拿到就從網址清掉
    if (state.isSingleUser) return;

    const cfg = await accountApi('/api/auth/config');
    if (!cfg.ok || !cfg.data.accountsEnabled) {
      state.account.config = cfg.ok ? cfg.data : null;
      return;
    }
    state.account.config = cfg.data;
    updateUserMenu();
    updateLegalLinks();
    setupLibrarySync();
    setupAccountEvents();
    await refreshAccountMe();
    if (authAction) await handleAuthLink(authAction, authParams);
    else if (invite) internalLib().openInvite(invite);
    else explainAdminHashDenied();
  }

  function updateLegalLinks() {
    const legal = (state.account.config && state.account.config.legal) || {};
    const any = !!(legal.privacy || legal.terms);
    const wrap = $('welcomeLegalLinks');
    if (wrap) wrap.hidden = !any;
    if ($('welcomePrivacyLink')) $('welcomePrivacyLink').hidden = !legal.privacy;
    if ($('welcomeTermsLink')) $('welcomeTermsLink').hidden = !legal.terms;
    if ($('accountLegalLinks')) $('accountLegalLinks').hidden = !any;
  }

  // ── 沒有權限、登入過期（10 種畫面狀態：7、8） ──
  //
  // 以前：訪客打開 /#admin/… 什麼都不發生；後台存檔時登入剛好過期，只在表單下方出現英文「Unauthorized」；
  // 書籤同步遇到過期就默默改成「只存本機」。現在：說清楚原因、給回去的路，而且不丟掉手上的東西
  // （後台表單原封不動留著，登入框疊在上面；書籤筆記本來就先存本機，重新登入後自動同步）。

  /** 網址帶 #admin 但不是管理員：訪客請他登入（登入後直接進後台），一般帳號說明沒有權限。 */
  function explainAdminHashDenied() {
    if (state.isSingleUser || state.isAdmin || adminPageFromHash() === null) return;
    history.replaceState(history.state, '', window.location.pathname + window.location.search);
    if (state.account.user) {
      showToast('後台只有管理員能進入，這個帳號沒有管理權限', 'warning', 5000);
    } else {
      openAccountAuth('login', { afterLogin: 'admin', desc: '後台只有管理員能進入。請用管理員帳號登入，登入後會直接打開後台；不是管理員可以按右上角 ✕ 回到經文。' });
    }
  }

  const sessionRt = { handling: false, lastAt: 0 };

  /** 管理端或帳號端回 401：問伺服器現在是誰，分出「登入過期」與「沒有權限」。 */
  async function onApiUnauthorized() {
    if (state.isSingleUser || sessionRt.handling) return;
    if (!state.account.user && !state.isAdmin) return; // 本來就沒登入：不是「過期」
    if (Date.now() - sessionRt.lastAt < 4000) return;
    sessionRt.handling = true;
    try {
      const r = await accountApi('/api/me');
      const user = r.ok ? r.data.user : undefined;
      if (user === undefined) return; // 連不上：交給各自的錯誤訊息
      sessionRt.lastAt = Date.now();
      const adminOpen = ($('adminSettingsOverlay') || {}).style && $('adminSettingsOverlay').style.display === 'flex';
      if (user) {
        // 還登入著，只是不是管理員（例如在別處被降級）
        setAccountUser(user);
        if (user.role !== 'admin') {
          state.isAdmin = false;
          showToast('這個帳號已經沒有管理權限，後台的變更無法儲存', 'warning', 6000);
        }
        return;
      }
      // 登入過期：先不要把人踢出後台，表單內容都還在；登入框疊在上面
      state.account.user = null;
      updateUserMenu();
      internalLib().onAccount(null);
      if (adminOpen) {
        openAccountAuth('login', { afterLogin: 'resume', desc: '登入已過期（閒置太久，或在別處登出了）。後台裡填的內容都還在，重新登入後再按一次「儲存」即可。' });
      } else {
        showToast('登入已過期。書籤與筆記先存在這台裝置，重新登入後會自動同步。', 'warning', 8000, { action: { label: '重新登入', onClick: () => openAccountAuth('login') } });
      }
    } finally {
      sessionRt.handling = false;
    }
  }


  async function refreshAccountMe() {
    if (state.isSingleUser) return null;
    const r = await accountApi('/api/me');
    setAccountUser(r.ok ? r.data.user : null);
    return state.account.user;
  }

  function setAccountUser(user) {
    state.account.user = user || null;
    if (user && user.role === 'admin') state.isAdmin = true;
    if (!user) state.isAdmin = false;
    updateUserMenu();
    if (user && user.needsConsent) openOverlay('consentOverlay');
    onLibraryAccountChange(user);
    internalLib().onAccount(state.account.user); // 側欄「內部測試」
    if (ttsRt.status) refreshTtsStatus(true); // 登入／登出會改變能不能生成新的朗讀音檔
  }

  function openOverlay(id) {
    const el = $(id);
    if (!el) return;
    cancelLeave(el);
    el.style.display = 'flex';
    document.body.classList.add('modal-open');
  }

  function closeOverlay(id) {
    const el = $(id);
    if (!el) return;
    animateOut(el, () => {
      el.style.display = 'none';
      const anyOpen = Array.from(document.querySelectorAll('.modal-overlay')).some(o => o.style.display === 'flex');
      if (!anyOpen) document.body.classList.remove('modal-open');
    });
  }

  const OAUTH_ERRORS = {
    DENIED: '你取消了第三方登入',
    OAUTH_FAILED: '第三方登入失敗，請再試一次',
    NO_BASE_URL: '網站尚未設定對外網址，暫時無法使用第三方登入',
    LOGIN_REQUIRED: '請先登入',
    REAUTH_REQUIRED: '請先重新驗證身分，再試一次綁定',
    IDENTITY_MISMATCH: '這不是你綁定的帳號',
    IDENTITY_IN_USE: '這個第三方帳號已經綁定在別的帳號上',
    ALREADY_LINKED: '你已經綁定了這家的另一個帳號',
    EMAIL_IN_USE: '這個 Email 已有帳號。請先用密碼登入，再到「偏好設定」的「我的帳號」綁定',
    REGISTRATION_CLOSED: '目前暫停開放註冊',
    INVITE_REQUIRED: '目前採邀請制，請用邀請碼以 Email 註冊',
    INVALID_INVITE: '邀請碼無效或已用完',
    RATE_LIMITED: '註冊人數過多，請稍後再試',
    DISPOSABLE_EMAIL: '不接受這個信箱網域',
    ACCOUNT_DISABLED: '這個帳號已被停用'
  };

  async function handleAuthLink(action, p) {
    if (action === 'verify' || action === 'email') {
      const url = action === 'verify' ? '/api/auth/verify' : '/api/auth/confirm-email';
      const r = await accountApi(url, { method: 'POST', body: { token: p.token || '' } });
      if (r.data && r.data.code === 'PASSWORD_REQUIRED') {
        // 用 Email 建立帳號後第一次按確認信：在這裡設定密碼才啟用。
        // Email 一起顯示（不能改），瀏覽器存密碼時才知道是哪個帳號。
        authUi.resetToken = p.token || '';
        openAccountAuth('confirm');
        $('accountEmail').value = r.data.email || '';
        return;
      }
      if (r.ok) {
        if (r.data.user) setAccountUser(r.data.user);
        else await refreshAccountMe();
        showToast(`✅ ${r.data.message || '已完成'}`, 'success', 3500);
      } else {
        showToast(`❌ ${r.data.error || '連結無效或已過期'}`, 'error', 4000);
      }
    } else if (action === 'reset') {
      authUi.resetToken = p.token || '';
      openAccountAuth('reset');
    } else if (action === 'login') {
      if (!state.account.user) openAccountAuth('login');
    } else if (action === 'oauth') {
      if (p.status === 'ok') {
        await refreshAccountMe();
        if (p.mode === 'link') {
          showToast('✅ 已綁定登入方式', 'success');
          openAccountSettings();
        } else if (p.mode === 'reauth') {
          showToast('✅ 已重新驗證身分，請再執行一次剛才的操作', 'success', 4000);
          openAccountSettings();
        } else if (p.created === '1') {
          showToast(`✅ 已用 ${PROVIDER_LABELS[p.provider] || '第三方帳號'} 註冊新帳號並登入，歡迎！`, 'success', 4500);
        } else {
          showToast(p.inviteUnused === '1' ? '✅ 已登入。這個帳號早就註冊過，邀請碼沒有用掉；要讀內部測試文章，請管理員把你加入內測人員' : '✅ 已登入', 'success', p.inviteUnused === '1' ? 8000 : undefined);
        }
      } else if (p.mode === 'login' && NEEDS_SIGNUP_CODES.has(p.code)) {
        guideOAuthSignup(p.provider, p.code);
      } else {
        showToast(`❌ ${OAUTH_ERRORS[p.code] || '第三方登入失敗'}`, 'error', 4500);
      }
    }
  }

  // 第三方帳號在本站還沒有帳號、又不能自動建立（邀請制／暫停註冊／邀請碼不對）：
  // 不只跳一句錯誤就結束，而是打開卡片，說清楚為什麼、下一步怎麼做。
  const NEEDS_SIGNUP_CODES = new Set(['INVITE_REQUIRED', 'INVALID_INVITE', 'REGISTRATION_CLOSED']);

  function guideOAuthSignup(provider, code) {
    const label = PROVIDER_LABELS[provider] || '第三方';
    if (code === 'REGISTRATION_CLOSED') {
      openAccountAuth('login');
      showBox($('accountAuthError'), `這個 ${label} 帳號第一次使用本站，而本站目前暫停開放註冊，所以無法登入。已經有本站帳號的話，請改用 Email 與密碼登入。`);
      return;
    }
    openAccountAuth('register', { showInvite: true });
    showBox($('accountAuthError'), code === 'INVALID_INVITE'
      ? '邀請碼無效或已用完，請確認後再試一次。'
      : `這個 ${label} 帳號第一次使用本站。本站目前採邀請制：請先填入邀請碼，再按上方「使用 ${label} 繼續」；也可以用 Email 建立帳號。`);
    const invite = $('accountInviteCode');
    if (invite && !invite.closest('[hidden]')) setTimeout(() => invite.focus(), 60);
  }

  /**
   * 填了本站沒有（或還沒確認）的 Gmail，或只綁 Google 的帳號：直接帶去 Google。
   * 邀請制要先填邀請碼，所以改成切到建立帳號的卡片、說明要怎麼做。
   */
  function guideToGoogle(data) {
    const email = data.email || '';
    if (data.signup && data.registrationMode === 'invite' && !$('accountInviteCode').value.trim()) {
      gotoAuthViewWithInput('register');
      showBox($('accountAuthSuccess'), '這個 Gmail 第一次使用本站。本站目前採邀請制：請先填入邀請碼，再按上方「使用 Google 繼續」。');
      return;
    }
    showBox($('accountAuthSuccess'), data.signup
      ? '第一次使用，正在帶你用 Google 建立帳號…'
      : '正在帶你用 Google 登入…');
    $('accountAuthSubmit').disabled = true;
    const code = $('accountInviteCode').value.trim();
    const url = `/api/auth/google?mode=login${email ? `&hint=${encodeURIComponent(email)}` : ''}${code ? `&invite=${encodeURIComponent(code)}` : ''}`;
    setTimeout(() => { window.location.href = url; }, 1200);
  }

  /**
   * 本站沒有這個 Email：換到建立帳號，Email 帶過去。
   * 不必再填或勾什麼的話，直接寄出確認信，讀者不用多按一次。
   */
  function guideToRegister(data) {
    gotoAuthViewWithInput('register');
    const cfg = state.account.config || {};
    const legal = cfg.legal || {};
    const needConsent = !!(legal.privacy || legal.terms) && !$('accountAgree').checked;
    const needInvite = data.registrationMode === 'invite' && !$('accountInviteCode').value.trim();
    if (!needConsent && !needInvite && !cfg.turnstileSiteKey) {
      return submitAccountAuth('第一次使用，正在寄確認信給你…');
    }
    showBox($('accountAuthSuccess'), needInvite
      ? '這個 Email 第一次使用本站。本站採邀請制，填入邀請碼就能建立帳號。'
      : `這個 Email 第一次使用本站，${needConsent ? '勾選同意後' : ''}按「寄確認信給我」就能建立帳號。`);
    return undefined;
  }

  /** 建過帳號、還沒按確認信的 Email：還沒有密碼，所以不問密碼，改成重寄確認信。 */
  function guideToConfirmMail() {
    gotoAuthViewWithInput('resend');
    if (!(state.account.config || {}).turnstileSiteKey) {
      return submitAccountAuth('這個 Email 還沒確認，正在重寄確認信…');
    }
    showBox($('accountAuthSuccess'), '這個 Email 還沒確認。按「重寄確認信」，再到信箱按信裡的連結。');
    return undefined;
  }

  /**
   * 登入卡片分兩步：email（只有 Email 一格，按「繼續」）→ password（有這個帳號，再填密碼）。
   * 密碼欄一直在頁面上（只是收起），瀏覽器的密碼自動填入仍然有效。
   */
  function setLoginStep(step) {
    authUi.loginStep = step;
    const pwGroup = $('accountPassword').closest('.form-group');
    if (authUi.view !== 'login') { if (pwGroup) pwGroup.classList.remove('is-collapsed'); return; }
    if (pwGroup) pwGroup.classList.toggle('is-collapsed', step === 'email');
    $('accountAuthSubmit').textContent = step === 'email' ? '繼續' : '登入';
    if (step === 'email') authUi.lookedUp = '';
  }

  /** 從登入卡片帶著剛填的 Email 換到別的畫面，游標停在下一個要做的地方。 */
  function gotoAuthViewWithInput(view) {
    setAuthView(view);
    const todo = [$('accountInviteCode'), $('accountAgree')].find(el => el && !el.closest('[hidden]') && !(el.type === 'checkbox' ? el.checked : el.value.trim()));
    setTimeout(() => (todo || $('accountAuthSubmit')).focus(), 30);
  }

  // ── 登入卡片 ──
  // 對讀者只有「登入」一個入口；register 是「填了沒有帳號的 Email」之後的下一步，沒有別的按鈕會直接打開它。
  const AUTH_VIEWS = {
    login: { title: '登入', submit: '登入' },
    register: { title: '建立帳號', submit: '寄確認信給我' },
    forgot: { title: '忘記密碼', submit: '寄送重設連結' },
    resend: { title: '重寄確認信', submit: '重寄確認信' },
    reset: { title: '設定新密碼', submit: '更新密碼並登入' },
    confirm: { title: '設定密碼', submit: '完成並登入' }
  };

  function openAccountAuth(view = 'login', opts = {}) {
    authUi.afterLogin = opts.afterLogin || '';
    authUi.openedAt = Date.now();
    authUi.lookedUp = '';
    $('accountAgree').checked = false;
    $('accountInviteCode').value = opts.invite || '';
    authUi.showInvite = !!(opts.invite || opts.showInvite);
    setAuthView(view);
    if (opts.desc) $('accountAuthDesc').textContent = opts.desc;
    openOverlay('accountAuthOverlay');
    const first = view === 'reset' || view === 'confirm' ? $('accountPassword') : $('accountEmail');
    if (first) setTimeout(() => first.focus(), 50);
  }

  function setAuthView(view) {
    const cfg = state.account.config || {};
    authUi.view = view;
    authUi.needTurnstile = false;
    const card = document.querySelector('#accountAuthOverlay .account-card');
    if (card) { card.setAttribute('data-view', view); card.classList.remove('is-done'); }
    $('accountAuthDone').hidden = true;
    $$('#accountAuthOverlay [data-views]').forEach(el => {
      el.hidden = !el.getAttribute('data-views').split(' ').includes(view);
    });
    $('accountAuthTitle').textContent = AUTH_VIEWS[view].title;
    $('accountAuthSubmit').textContent = AUTH_VIEWS[view].submit;
    setLoginStep('email');
    // 登入時也能填帳號名稱（管理員用），所以不用 type=email；設定密碼那一步 Email 只給看
    $('accountEmail').type = view === 'login' ? 'text' : 'email';
    $('accountEmail').readOnly = view === 'confirm';
    const pw = $('accountPassword');
    pw.value = '';
    pw.autocomplete = view === 'login' ? 'current-password' : 'new-password';
    $('accountPasswordLabel').textContent = view === 'reset' ? '新密碼' : '密碼';
    pw.placeholder = view === 'login' ? '' : `至少 ${cfg.passwordMinLength || 8} 個字元`;

    const descs = {
      login: canCreateAccount() ? '填 Email 就好：有帳號就登入，第一次使用會幫你建立帳號。' : '填 Email 登入。本站目前暫停開放註冊。',
      register: cfg.registrationPaused ? '註冊功能尚未設定完成，請稍後再來。' : '我們會寄一封確認信給你，按信裡的連結、設定密碼就完成。',
      forgot: '輸入註冊時的 Email，我們會寄一封重設密碼的連結（1 小時內有效）。',
      resend: '我們會再寄一次確認信到這個 Email。',
      reset: '請設定新的密碼。更新後，其他裝置都會登出。',
      confirm: '最後一步：設定登入用的密碼，就完成了。'
    };
    $('accountAuthDesc').textContent = descs[view];
    clearAuthFieldErrors();

    const legal = cfg.legal || {};
    const consentRow = $('accountConsentRow');
    if (consentRow) consentRow.hidden = view !== 'register' || !(legal.privacy || legal.terms);
    const invite = $('accountInviteGroup');
    // 開放註冊時平常不顯示；從邀請連結進來，或按「我有邀請碼」才出現
    const askInvite = cfg.registrationMode === 'invite' || !!authUi.showInvite;
    if (invite) invite.hidden = view !== 'register' || !askInvite;
    $('accountInviteToggle').hidden = view !== 'register' || askInvite || cfg.registrationMode === 'closed';
    if (view === 'register' && $('accountInviteCode').value) descs.register = '邀請碼已經填好了。填你的 Email 建立帳號就可以。';
    $('accountAuthDesc').textContent = descs[view];

    // 建立帳號那一步只有邀請制才再放一次第三方按鈕（要帶著邀請碼過去）；其他情況前一步已經看過了
    const inviteSignup = view === 'register' && askInvite;
    renderProviderButtons($('accountProviders'), 'login', view === 'login' || inviteSignup, inviteSignup);
    $('accountProvidersDivider').hidden = $('accountProviders').hidden;
    showBox($('accountAuthError'), '');
    showBox($('accountAuthSuccess'), '');
    $('accountAuthSubmit').disabled = view === 'register' && (cfg.registrationPaused || cfg.registrationMode === 'closed');
    updateTurnstile();
  }

  function renderProviderButtons(container, mode, visible = true, signup = false /* 邀請制的建立帳號 */) {
    if (!container) return;
    const cfg = state.account.config || {};
    const providers = cfg.providers || [];
    container.innerHTML = '';
    container.hidden = !visible || providers.length === 0;
    for (const id of providers) {
      const a = document.createElement('a');
      a.className = `modal-btn secondary-btn provider-btn provider-${id}`;
      a.href = `/api/auth/${id}?mode=${mode}`;
      const label = PROVIDER_LABELS[id] || id;
      a.textContent = mode === 'reauth' ? `用 ${label} 驗證` : `使用 ${label} 繼續`;
      // 邀請制：用第三方建立帳號也要邀請碼，帶在網址上交給伺服器，確定是新帳號才會用掉。
      // 登入那一步也帶著已填的碼：第一次使用的人按這裡會直接建立帳號。
      if (mode === 'login') {
        a.addEventListener('click', (e) => {
          const input = $('accountInviteCode');
          const code = input ? input.value.trim() : '';
          if (!code && !signup) return;
          if (!code) {
            e.preventDefault();
            setFieldError(input, `請先填入邀請碼，再按「使用 ${label} 繼續」`);
            if (input) input.focus();
            return;
          }
          a.href = `/api/auth/${id}?mode=${mode}&invite=${encodeURIComponent(code)}`;
        });
      }
      container.appendChild(a);
    }
  }

  // Turnstile：註冊、忘記密碼、重寄確認信一定要；登入只在伺服器要求時（連續失敗後）才出現。
  let turnstileLoading = null;
  function loadTurnstile() {
    if (window.turnstile) return Promise.resolve(window.turnstile);
    if (turnstileLoading) return turnstileLoading;
    turnstileLoading = new Promise((resolve, reject) => {
      const s = document.createElement('script');
      s.src = 'https://challenges.cloudflare.com/turnstile/v0/api.js?render=explicit';
      s.async = true;
      s.onload = () => resolve(window.turnstile);
      s.onerror = () => { turnstileLoading = null; reject(new Error('Turnstile load failed')); };
      document.head.appendChild(s);
    });
    return turnstileLoading;
  }

  function mountTurnstile(container, action, onToken) {
    const siteKey = state.account.config && state.account.config.turnstileSiteKey;
    if (!container || !siteKey) return Promise.resolve(null);
    container.hidden = false;
    container.innerHTML = '';
    return loadTurnstile().then(ts => ts.render(container, {
      sitekey: siteKey,
      action,
      theme: LIGHT_THEMES.has(document.documentElement.getAttribute('data-theme')) ? 'light' : 'auto',
      callback: (t) => onToken(t),
      'expired-callback': () => onToken(''),
      'error-callback': () => onToken('')
    })).catch(() => {
      container.textContent = '人機驗證載入失敗，請檢查網路後重新整理頁面。';
      return null;
    });
  }

  function updateTurnstile() {
    const box = $('accountTurnstile');
    const cfg = state.account.config || {};
    const need = !!cfg.turnstileSiteKey && (['register', 'forgot', 'resend'].includes(authUi.view) || (authUi.view === 'login' && authUi.needTurnstile));
    authUi.turnstileToken = '';
    if (authUi.turnstileWidget !== null && window.turnstile) {
      try { window.turnstile.remove(authUi.turnstileWidget); } catch (_) {}
    }
    authUi.turnstileWidget = null;
    if (!need) {
      if (box) { box.hidden = true; box.innerHTML = ''; }
      return;
    }
    mountTurnstile(box, authUi.view, (t) => { authUi.turnstileToken = t; })
      .then(id => { authUi.turnstileWidget = id; });
  }

  function resetTurnstile() {
    authUi.turnstileToken = '';
    if (authUi.turnstileWidget !== null && window.turnstile) {
      try { window.turnstile.reset(authUi.turnstileWidget); } catch (_) {}
    }
  }

  // 寄出信件後，把整張卡片換成一份完整說明：信寄到哪、接下來怎麼做、沒收到怎麼辦。
  // relogin：回登入的連結文字；從這裡回去時 Email 還在，填錯了改一改就好。
  const AUTH_DONE = {
    register: {
      title: '請到信箱收確認信',
      steps: ['打開信箱，找本站寄來的確認信', '按信裡的「確認 Email」（24 小時內有效）', '設定密碼，就直接登入了'],
      resend: true,
      relogin: 'Email 填錯了？重新填'
    },
    resend: {
      title: '確認信已重新寄出',
      steps: ['打開信箱，找最新的那一封確認信', '按信裡的「確認 Email」（24 小時內有效）', '設定密碼，就直接登入了'],
      resend: false,
      relogin: 'Email 填錯了？重新填'
    },
    forgot: {
      title: '重設密碼信已寄出',
      steps: ['打開信箱，找一封重設密碼的信', '點信裡的連結（1 小時內有效）', '設定新密碼後就會自動登入'],
      resend: false
    }
  };

  function showAuthDone(view, email, message) {
    const info = AUTH_DONE[view];
    if (!info) return;
    const card = document.querySelector('#accountAuthOverlay .account-card');
    if (card) card.classList.add('is-done');
    $('accountAuthDoneTitle').textContent = info.title;
    const emailEl = $('accountAuthDoneEmail');
    emailEl.textContent = email ? `寄到：${email}` : '';
    emailEl.hidden = !email;
    const steps = $('accountAuthDoneSteps');
    steps.innerHTML = '';
    for (const text of info.steps) {
      const li = document.createElement('li');
      li.textContent = text;
      steps.appendChild(li);
    }
    const note = message || '如果這個信箱可以使用，我們已寄出信件，請查收。';
    $('accountAuthDoneNote').textContent = /垃圾郵件/.test(note) ? note : `${note}（也請看看垃圾郵件匣）`;
    $('accountAuthDoneResend').hidden = !info.resend;
    $('accountAuthDoneLogin').textContent = info.relogin || '回到登入';
    $('accountAuthDone').hidden = false;
    setTimeout(() => $('accountAuthDoneOk').focus(), 30);
  }

  // ── 表單即時檢查（10 種畫面狀態：9）：錯在哪一格，就在那一格下面說 ──
  // 以前登入／註冊只在送出後於表單最下方出現一句伺服器訊息（例如「請輸入帳號與密碼」），看不出是哪一格。
  const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

  /** 在欄位下方顯示（msg 為空則清除）錯誤；設 aria-invalid 與 aria-describedby 讓讀屏念出來。 */
  function setFieldError(input, msg) {
    if (!input) return;
    const host = input.closest('.form-group, .account-consent') || input.parentElement;
    const id = `${input.id}-err`;
    let el = document.getElementById(id);
    if (!msg) {
      input.removeAttribute('aria-invalid');
      if (el) el.remove();
      return;
    }
    input.setAttribute('aria-invalid', 'true');
    if (!el) {
      el = document.createElement('div');
      el.id = id;
      el.className = 'field-error';
      el.setAttribute('role', 'alert');
      host.appendChild(el);
    }
    el.textContent = msg;
    input.setAttribute('aria-describedby', id);
  }

  /** 檢查一個欄位，回傳錯誤訊息（'' 表示沒問題）。onlyIfFilled：離開欄位時，空的先不唸。 */
  function authFieldProblem(input, view, onlyIfFilled) {
    if (!input || input.closest('[hidden]')) return '';
    const cfg = state.account.config || {};
    const min = cfg.passwordMinLength || 8;
    const v = input.type === 'checkbox' ? input.checked : String(input.value || '');
    switch (input.id) {
      case 'accountEmail': {
        if (view === 'confirm') return ''; // 只給看，由伺服器填
        const t = v.trim();
        if (!t) return onlyIfFilled ? '' : '請輸入 Email';
        if (view !== 'login' && !EMAIL_RE.test(t)) return 'Email 格式不太對，例如 name@example.com';
        return '';
      }
      case 'accountPassword':
        if (view === 'login' && authUi.loginStep === 'email') return '';
        if (!v) return onlyIfFilled ? '' : '請輸入密碼';
        if (view !== 'login' && v.length < min) return `密碼至少要 ${min} 個字元（目前 ${v.length} 個）`;
        return '';
      case 'accountInviteCode':
        return !v.trim() && !onlyIfFilled ? '請輸入邀請碼' : '';
      case 'accountAgree':
        return !v && !onlyIfFilled ? '請先勾選同意隱私權政策與使用條款' : '';
      default: return '';
    }
  }

  const AUTH_FIELD_IDS = ['accountEmail', 'accountPassword', 'accountInviteCode', 'accountAgree'];

  /** 送出前整張表檢查；有錯就把每一格的問題標出來，游標移到第一個錯的格子。 */
  function validateAuthForm(view) {
    let first = null;
    for (const id of AUTH_FIELD_IDS) {
      const input = $(id);
      const msg = authFieldProblem(input, view, false);
      setFieldError(input, msg);
      if (msg && !first) first = input;
    }
    if (first) first.focus();
    return !first;
  }

  function clearAuthFieldErrors() {
    for (const id of AUTH_FIELD_IDS) setFieldError($(id), '');
  }

  function setupAuthFieldValidation() {
    for (const id of AUTH_FIELD_IDS) {
      const input = $(id);
      if (!input) continue;
      // 離開欄位時檢查（空的不唸）；改到正確就立刻收掉紅字
      input.addEventListener('blur', () => setFieldError(input, authFieldProblem(input, authUi.view, true)));
      input.addEventListener(input.type === 'checkbox' ? 'change' : 'input', () => {
        if (input.getAttribute('aria-invalid') === 'true') setFieldError(input, authFieldProblem(input, authUi.view, false));
      });
    }
  }

  /**
   * 寄信類表單附的防機器人資料。伺服器把打開不到 2 秒就送出的當機器人，不寄信也不說；
   * Email 由瀏覽器自動填好的人可能更快，所以不足的時間在這裡等完再送。
   */
  async function antiBotFields() {
    const left = 2100 - (Date.now() - authUi.openedAt);
    if (left > 0) await new Promise(resolve => setTimeout(resolve, left));
    return {
      website: $('accountWebsite').value,
      elapsedMs: Date.now() - authUi.openedAt,
      turnstileToken: authUi.turnstileToken
    };
  }

  /** note：自動往下一步走時，送出期間顯示的說明。 */
  async function submitAccountAuth(note = '') {
    const view = authUi.view;
    const errorEl = $('accountAuthError');
    const okEl = $('accountAuthSuccess');
    showBox(errorEl, '');
    showBox(okEl, note);
    if (!validateAuthForm(view)) { showBox(okEl, ''); return; }
    const email = $('accountEmail').value.trim();
    const password = $('accountPassword').value;
    if (view === 'register' && authUi.lookedUp && authUi.lookedUp !== email) {
      // 在建立帳號這一步改了 Email：新的 Email 可能已有帳號或是 Gmail，重新看一次該去哪
      setAuthView('login');
      await submitAccountAuth();
      return;
    }
    const btn = $('accountAuthSubmit');
    btn.disabled = true;
    let r;
    try {
      if (view === 'login' && (authUi.loginStep === 'email' || authUi.lookedUp !== email)) {
        // 第一步：只看 Email。有帳號才問密碼；沒有就直接建立帳號（Gmail 去 Google）；還沒按確認信的重寄
        const look = await accountApi('/api/auth/lookup', { method: 'POST', body: { identifier: email, turnstileToken: authUi.turnstileToken } });
        if (!look.ok) {
          // 同一來源查太多次：伺服器改要求人機驗證，顯示驗證框後再按一次
          if (look.data.code === 'TURNSTILE_REQUIRED' && !authUi.needTurnstile) {
            authUi.needTurnstile = true;
            updateTurnstile();
          }
          showBox(errorEl, look.data.error || '發生錯誤，請稍後再試');
          return;
        }
        const next = look.data.next;
        if (next === 'password') {
          authUi.lookedUp = email;
          setLoginStep('password');
          // 瀏覽器已自動填好密碼：直接登入，不用再按一次
          if (!password) { setTimeout(() => $('accountPassword').focus(), 30); return; }
        } else {
          if (next === 'google') guideToGoogle(look.data);
          else if (next === 'register') { authUi.lookedUp = email; await guideToRegister(look.data); }
          else if (next === 'verify') await guideToConfirmMail();
          else if (next === 'closed') {
            showBox(errorEl, look.data.reason === 'paused'
              ? '這個 Email 還沒有可用的帳號，註冊功能尚未設定完成，請稍後再來。'
              : '這個 Email 還沒有帳號，本站目前暫停開放註冊。');
          } else {
            showBox(errorEl, '找不到這個帳號。請填 Email，第一次使用也一樣。');
            setFieldError($('accountEmail'), '請填完整的 Email，例如 name@example.com');
          }
          return;
        }
      }
      if (view === 'login') {
        r = await accountApi('/api/auth/login', { method: 'POST', body: { identifier: email, password, turnstileToken: authUi.turnstileToken } });
        if (r.ok) {
          closeOverlay('accountAuthOverlay');
          setAccountUser(r.data.user);
          showToast(`✅ 歡迎回來${r.data.user && r.data.user.displayName ? `，${r.data.user.displayName}` : ''}`, 'success');
          if (authUi.afterLogin === 'admin') {
            authUi.afterLogin = '';
            if (state.isAdmin) await openSettingsOverlay();
            else showToast('已登入，但這個帳號沒有管理權限', 'info', 3500);
          } else if (authUi.afterLogin === 'resume') {
            // 登入過期後重新登入：後台還開著、表單都在，請他再存一次
            authUi.afterLogin = '';
            showToast(state.isAdmin ? '已重新登入，後台的內容都還在，請再按一次「儲存」' : '已登入，但這個帳號沒有管理權限', state.isAdmin ? 'success' : 'warning', 5000);
          } else if (authUi.afterLogin === 'tts') {
            authUi.afterLogin = '';
            ttsResumeAfterLogin();
          } else if (authUi.afterLogin === 'feedback') {
            authUi.afterLogin = '';
            document.dispatchEvent(new CustomEvent('mdw:open-feedback'));
          } else if (authUi.afterLogin === 'quoteCard') {
            authUi.afterLogin = '';
            const pending = takePendingQuoteCard();
            if (pending) makeQuoteCard(pending);
          }
          return;
        }
        if (r.data.code === 'TURNSTILE_REQUIRED') {
          authUi.needTurnstile = true;
          updateTurnstile();
        }
        if (r.data.code === 'INVALID_CREDENTIALS') {
          // 走到這裡一定先查過 Email、有這個帳號：就是密碼錯
          showBox(errorEl, '密碼不對，請再試一次；忘記了可以按「忘記密碼？」重設。');
          $('accountPassword').select();
          return;
        }
      } else if (view === 'register') {
        r = await accountApi('/api/auth/register', {
          method: 'POST',
          body: Object.assign({
            email,
            inviteCode: $('accountInviteCode').value.trim(),
            agree: $('accountAgree').checked
          }, await antiBotFields())
        });
      } else if (view === 'forgot') {
        r = await accountApi('/api/auth/reset-request', { method: 'POST', body: Object.assign({ email }, await antiBotFields()) });
      } else if (view === 'resend') {
        r = await accountApi('/api/auth/resend-verification', { method: 'POST', body: Object.assign({ email }, await antiBotFields()) });
      } else if (view === 'reset' || view === 'confirm') {
        r = await accountApi(view === 'reset' ? '/api/auth/reset' : '/api/auth/verify', { method: 'POST', body: { token: authUi.resetToken, password } });
        if (r.ok) {
          authUi.resetToken = '';
          closeOverlay('accountAuthOverlay');
          setAccountUser(r.data.user);
          showToast(`✅ ${r.data.message || '密碼已更新'}`, 'success', 3500);
          return;
        }
      }
      if (authUi.view !== view) return; // 等待時已經換到別的畫面
      if (r.ok) {
        $('accountPassword').value = '';
        showAuthDone(view, email, r.data.message);
      } else {
        showBox(okEl, '');
        showBox(errorEl, r.data.error || '發生錯誤，請稍後再試');
      }
    } finally {
      btn.disabled = false;
      resetTurnstile();
    }
  }

  // ── 我的帳號（偏好設定的分頁）──
  /** 打開偏好設定並停在「我的帳號」；沒登入就先開登入卡片。 */
  async function openAccountSettings() {
    if (!state.account.user && !(await refreshAccountMe())) {
      openAccountAuth('login');
      return;
    }
    openUserSettingsOverlay('account');
  }

  /** 切到「我的帳號」分頁時（settings-tabs.js 呼叫）：先畫手上的資料，再向伺服器確認。 */
  async function showAccountPane() {
    if (!state.account.user) return; // 分頁裡是登入鈕
    showBox($('accountSettingsMsg'), '');
    showBox($('accountSettingsError'), '');
    const shown = JSON.stringify(state.account.user);
    renderAccountSettings(state.account.user);
    loadMySessions();
    const user = await refreshAccountMe();
    // 沒有變就不重畫，免得清掉剛開始填的欄位
    if (user && JSON.stringify(user) !== shown) renderAccountSettings(user);
  }

  function renderAccountSettings(user) {
    $('accountMeEmail').textContent = user.email ? `${user.email}${user.emailVerified ? '' : '（尚未驗證）'}` : '尚未設定';
    $('accountMeUsernameRow').hidden = !user.username;
    $('accountMeUsername').textContent = user.username || '';
    $('accountMeName').value = user.displayName || '';
    $('accountNewEmail').value = '';
    $('accountCurrentPassword').value = '';
    $('accountNewPassword').value = '';
    $('accountCurrentPasswordRow').hidden = !user.hasPassword;
    $('accountPasswordTitle').textContent = user.hasPassword ? '密碼' : '設定密碼（目前只用第三方登入）';
    $('accountAdminBtn').hidden = user.role !== 'admin';

    const providers = (state.account.config && state.account.config.providers) || [];
    const linked = new Map((user.identities || []).map(i => [i.provider, i]));
    const section = $('accountProvidersSection');
    section.hidden = providers.length === 0 && linked.size === 0;
    const list = $('accountIdentityList');
    list.innerHTML = '';
    const ids = Array.from(new Set(providers.concat(Array.from(linked.keys()))));
    for (const id of ids) {
      const row = document.createElement('div');
      row.className = 'account-list-row';
      const info = linked.get(id);
      row.innerHTML = `<span><strong>${escHtml(PROVIDER_LABELS[id] || id)}</strong> <span class="field-hint">${info ? `已綁定${info.email ? `（${escHtml(info.email)}）` : ''}` : '未綁定'}</span></span>`;
      if (info) {
        const b = document.createElement('button');
        b.type = 'button';
        b.className = 'modal-btn secondary-btn small-btn';
        b.textContent = '解除綁定';
        b.addEventListener('click', async () => {
          if (!confirm(`確定要解除 ${PROVIDER_LABELS[id] || id} 登入嗎？`)) return;
          const r = await withReauth(() => accountApi(`/api/me/identities/${id}`, { method: 'DELETE' }));
          if (r.ok) { setAccountUser(r.data.user); renderAccountSettings(r.data.user); showBox($('accountSettingsMsg'), '已解除綁定'); }
          else showBox($('accountSettingsError'), r.data.error || '解除失敗');
        });
        row.appendChild(b);
      } else if (providers.includes(id)) {
        const a = document.createElement('a');
        a.className = 'modal-btn secondary-btn small-btn';
        a.href = `/api/auth/${id}?mode=link`;
        a.textContent = '綁定';
        // 綁定前要先重新驗證：已驗證過就直接前往，否則先跳出驗證視窗。
        a.addEventListener('click', async (ev) => {
          ev.preventDefault();
          const st = await accountApi('/api/me/reauth');
          if (!(st.ok && st.data && st.data.recent)) {
            const passed = await openReauthOverlay();
            if (!passed) return;
          }
          window.location.href = a.href;
        });
        row.appendChild(a);
      }
      list.appendChild(row);
    }
  }

  async function loadMySessions() {
    const list = $('accountSessionList');
    list.innerHTML = '<div class="field-hint">載入中…</div>';
    const r = await accountApi('/api/me/sessions');
    if (!r.ok) { list.innerHTML = `<div class="field-hint">${escHtml(r.data.error || '載入失敗')}</div>`; return; }
    list.innerHTML = '';
    for (const s of r.data.sessions) {
      const row = document.createElement('div');
      row.className = 'account-list-row';
      row.innerHTML = `<span>${escHtml(describeUserAgent(s.userAgent))}${s.current ? ' <span class="account-badge">這台裝置</span>' : ''}<br><span class="field-hint">${escHtml(s.ip || '')} · 最近使用 ${escHtml(fmtDateTime(s.lastSeenAt))}</span></span>`;
      if (!s.current) {
        const b = document.createElement('button');
        b.type = 'button';
        b.className = 'modal-btn secondary-btn small-btn';
        b.textContent = '登出';
        b.addEventListener('click', async () => {
          const d = await accountApi(`/api/me/sessions/${s.id}`, { method: 'DELETE' });
          if (d.ok) { showBox($('accountSettingsError'), ''); showBox($('accountSettingsMsg'), '已登出那台裝置'); loadMySessions(); }
          else showBox($('accountSettingsError'), d.data.error || '登出失敗');
        });
        row.appendChild(b);
      }
      list.appendChild(row);
    }
  }

  /** 登出前的提示文字：這台裝置有離線朗讀才需要問（沒有就直接登出）。 */
  function logoutOfflineConfirmText(c) {
    if (!c || (!c.passages && !c.whole)) return '';
    const parts = [];
    if (c.passages) parts.push(`${c.passages} 段離線段落`);
    if (c.whole) parts.push(`${c.whole} 篇整篇下載`);
    return `登出後，這台裝置上的離線朗讀內容（${parts.join('、')}）也會一併清除，之後要重新下載。\n\n確定要登出嗎？`;
  }

  async function accountLogout() {
    // 離線朗讀只存在這台裝置、不跟帳號同步：登出時一併清掉（共用裝置下一個人看不到），先問一聲
    const ask = logoutOfflineConfirmText(ttsOfflineCounts());
    if (ask && !confirm(ask)) return;
    // 先把書籤與歷程送上帳號，成功才清掉這台裝置上的本機資料
    const cleared = await finishLibrarySyncBeforeLogout();
    const hadLocal = (state.bookmarks || []).length || (state.recentFiles || []).length;
    const out = await accountApi('/api/auth/logout', { method: 'POST', body: {} });
    closeOverlay('userSettingsOverlay'); // 先收起，免得「我的帳號」分頁閃成登入鈕
    setAccountUser(null);
    const offlineCleared = ask ? await ttsClearAllOffline() !== false : true;
    if (!cleared && hadLocal) showToast('目前無法同步，書籤與歷程先保留在這台裝置，下次登入時會同步', 'info', 4500);
    closeOverlay('consentOverlay');
    // 伺服器沒收到登出：登入 cookie 還在，重新整理會變回登入。共用裝置上一定要讓人知道
    if (!out.ok && out.status !== 401) showToast('伺服器沒有收到登出，重新整理後可能仍是登入狀態。請連上網路再登出一次', 'warning', 8000);
    else if (!offlineCleared) showToast('已登出，但這台裝置上的離線朗讀沒有清乾淨，請在瀏覽器設定清除本站資料', 'warning', 8000);
    else showToast(ask ? '👋 已登出，這台裝置上的離線朗讀也已清除' : '👋 已登出', 'info');
  }

  // 重新驗證：有密碼的人輸入密碼；只用第三方登入的人跳去該家驗證（回來後要再按一次）。
  function openReauthOverlay() {
    const user = state.account.user;
    if (!user) return Promise.resolve(false);
    $('reauthPassword').value = '';
    $('reauthPasswordGroup').hidden = !user.hasPassword;
    $('reauthSubmitBtn').hidden = !user.hasPassword;
    const providers = (user.providers || []).filter(p => ((state.account.config && state.account.config.providers) || []).includes(p));
    const box = $('reauthProviders');
    box.innerHTML = '';
    box.hidden = providers.length === 0;
    for (const id of providers) {
      const a = document.createElement('a');
      a.className = `modal-btn secondary-btn provider-btn provider-${id}`;
      a.href = `/api/auth/${id}?mode=reauth`;
      a.textContent = `用 ${PROVIDER_LABELS[id] || id} 驗證`;
      box.appendChild(a);
    }
    showBox($('reauthError'), '');
    openOverlay('reauthOverlay');
    if (user.hasPassword) setTimeout(() => $('reauthPassword').focus(), 50);
    return new Promise(resolve => { authUi.pendingReauth = resolve; });
  }

  function finishReauth(ok) {
    closeOverlay('reauthOverlay');
    const resolve = authUi.pendingReauth;
    authUi.pendingReauth = null;
    if (resolve) resolve(ok);
  }

  let accountEventsReady = false;
  function setupAccountEvents() {
    if (accountEventsReady) return;
    accountEventsReady = true;

    $('accountAuthCloseBtn').addEventListener('click', () => closeOverlay('accountAuthOverlay'));
    $('accountInviteToggle').addEventListener('click', () => {
      authUi.showInvite = true;
      setAuthView('register');
      $('accountInviteCode').focus();
    });
    $('accountAuthForm').addEventListener('submit', (e) => { e.preventDefault(); submitAccountAuth(); });
    setupAuthFieldValidation();
    $$('#accountAuthOverlay [data-goto]').forEach(b => b.addEventListener('click', () => setAuthView(b.getAttribute('data-goto'))));
    $('accountEmail').addEventListener('input', () => {
      if (authUi.view === 'login' && authUi.loginStep === 'password' && $('accountEmail').value.trim() !== authUi.lookedUp) {
        setLoginStep('email');
        showBox($('accountAuthError'), '');
      }
    });
    $('accountAuthDoneOk').addEventListener('click', () => closeOverlay('accountAuthOverlay'));
    $('accountAuthDoneLogin').addEventListener('click', () => setAuthView('login'));
    $('accountAuthDoneResend').addEventListener('click', () => setAuthView('resend'));

    $('accountPaneLoginBtn').addEventListener('click', () => { closeUserSettingsModal(); openAccountAuth('login'); });
    $('accountLogoutBtn').addEventListener('click', accountLogout);
    $('accountAdminBtn').addEventListener('click', async () => {
      closeUserSettingsModal();
      state.isAdmin = true;
      await openSettingsOverlay();
    });
    $('accountSaveNameBtn').addEventListener('click', async () => {
      const r = await accountApi('/api/me', { method: 'PATCH', body: { displayName: $('accountMeName').value } });
      if (r.ok) { setAccountUser(r.data.user); showBox($('accountSettingsError'), ''); showBox($('accountSettingsMsg'), '名稱已儲存'); }
      else showBox($('accountSettingsError'), r.data.error || '儲存失敗');
    });

    let emailTurnstileToken = '';
    let emailTurnstileShown = false;
    let emailTurnstileWidget = null;
    $('accountChangeEmailBtn').addEventListener('click', async () => {
      const cfg = state.account.config || {};
      if (cfg.turnstileSiteKey && !emailTurnstileToken) {
        if (!emailTurnstileShown) {
          emailTurnstileShown = true;
          mountTurnstile($('accountEmailTurnstile'), 'change_email', (t) => { emailTurnstileToken = t; })
            .then(id => { emailTurnstileWidget = id; });
        }
        showBox($('accountSettingsError'), '請先完成下方的人機驗證，再按一次「變更 Email」');
        return;
      }
      const r = await withReauth(() => accountApi('/api/me/email', { method: 'POST', body: { newEmail: $('accountNewEmail').value.trim(), turnstileToken: emailTurnstileToken } }));
      emailTurnstileToken = '';
      if (window.turnstile && emailTurnstileWidget !== null) { try { window.turnstile.reset(emailTurnstileWidget); } catch (_) {} }
      if (r.ok) { showBox($('accountSettingsError'), ''); showBox($('accountSettingsMsg'), r.data.message); $('accountNewEmail').value = ''; }
      else showBox($('accountSettingsError'), r.data.error || '變更失敗');
    });

    $('accountChangePasswordBtn').addEventListener('click', async () => {
      const body = { currentPassword: $('accountCurrentPassword').value, newPassword: $('accountNewPassword').value };
      const r = await withReauth(() => accountApi('/api/auth/password', { method: 'POST', body }));
      if (r.ok) {
        showBox($('accountSettingsError'), '');
        showBox($('accountSettingsMsg'), r.data.message || '密碼已更新');
        await refreshAccountMe();
        renderAccountSettings(state.account.user);
        loadMySessions();
      } else if (r.data.code !== 'REAUTH_CANCELLED') {
        showBox($('accountSettingsError'), r.data.error || '更新失敗');
      }
    });

    $('accountLogoutOthersBtn').addEventListener('click', async () => {
      const r = await accountApi('/api/me/sessions', { method: 'DELETE' });
      if (r.ok) { showBox($('accountSettingsMsg'), `已登出 ${r.data.removed} 個其他裝置`); loadMySessions(); }
      else showBox($('accountSettingsError'), r.data.error || '登出失敗');
    });

    $('reauthCancelBtn').addEventListener('click', () => finishReauth(false));
    $('reauthForm').addEventListener('submit', async (e) => {
      e.preventDefault();
      const r = await accountApi('/api/auth/reauth', { method: 'POST', body: { password: $('reauthPassword').value } });
      if (r.ok) finishReauth(true);
      else showBox($('reauthError'), r.data.error || '驗證失敗');
    });

    $('consentAcceptBtn').addEventListener('click', async () => {
      const r = await accountApi('/api/auth/accept-terms', { method: 'POST', body: {} });
      if (!r.ok) { showToast(r.data.error || '目前無法送出，請稍後再試', 'error'); return; } // 視窗留著，可以再按一次
      closeOverlay('consentOverlay');
      setAccountUser(r.data.user);
      showToast('已同意條款', 'success');
    });
    $('consentLogoutBtn').addEventListener('click', accountLogout);

    // Esc 關閉：登入／註冊直接關；重新驗證等同按「取消」。
    // 同意條款（consentOverlay）刻意不給 Esc：只能「同意」或「登出」，不能略過。
    // 由上而下：重新驗證可能疊在偏好設定「我的帳號」分頁上面，先關它（偏好設定由 global-keys.js 關）
    const escClose = [['reauthOverlay', () => finishReauth(false)], ['accountAuthOverlay', () => closeOverlay('accountAuthOverlay')]];
    document.addEventListener('keydown', (e) => {
      if (e.key !== 'Escape' || e.defaultPrevented || e.isComposing || e.keyCode === 229) return;
      const hit = escClose.find(([id]) => { const ov = $(id); return ov && ov.style.display === 'flex'; });
      if (!hit) return;
      e.preventDefault();
      hit[1]();
    });
  }

    return { accountApi, withReauth, fmtDateTime, showBox, accountsEnabled, updateUserMenu, updateUserMenuScript, updateUserMenuTheme, isUserMenuOpen, closeUserMenu, userMenuAction, setupUserMenu, initAccounts, updateLegalLinks, onApiUnauthorized, refreshAccountMe, setAccountUser, openAccountAuth, loadTurnstile, openAccountSettings, showAccountPane };
  }

  const api = { create };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.MdwAccountUi = api;
})(typeof window !== 'undefined' ? window : globalThis);
