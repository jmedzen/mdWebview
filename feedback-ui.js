/* ================================================================
   mdWebview — 意見回饋（feedback-ui.js）

   偏好設定的「意見回饋」分頁（#pane-feedback，2026-12 由右上角選單的獨立視窗併入）：讀者送建議或問題回報給站長。
   只有登入的使用者能送（伺服器 POST /api/me/feedback 也會檢查，見 lib/feedback.js）；
   沒登入時分頁裡是登入鈕，登入後直接回到這個分頁（account-ui.js 的 afterLogin 'feedback'
   發出 mdw:open-feedback 事件）。單機模式或沒開帳號功能時分頁隱藏（account-ui.js）。

   表單下面列出自己送過的與站長的回覆；有還沒看過的回覆時，登入後提示一次、分頁上有記號。

   會一併送出：目前頁面路徑（可取消勾選）、程式版本；瀏覽器資訊由伺服器讀 User-Agent。

   拆檔規則見 ARCHITECTURE.md §0.1.1。需要的 app.js 工具由 app.js 第一次用到時
   以 create(host) 傳進來：
     host.$(id)、host.escHtml(s)、host.showToast(msg, type, ms)
     host.state               讀 state.account.user（登入者）
     host.openAccountAuth(view, opts)
     host.openUserSettingsOverlay(tab)、host.closeUserSettingsModal()
   ================================================================ */
(function (root) {
  'use strict';

  const MESSAGE_MIN = 5;
  const MESSAGE_MAX = 2000;
  const KIND_TEXT = {
    idea: { label: '建議', placeholder: '想要的功能、可以更好的地方……' },
    bug: { label: '問題回報', placeholder: '發生了什麼事？在哪一頁、怎麼操作會出現？' }
  };

  /** 目前頁面的站內路徑（不含網域）；後台與登入相關的參數不送。純函式，測試用。 */
  function currentPagePath(loc) {
    const l = loc || (typeof location !== 'undefined' ? location : { pathname: '/', search: '', hash: '' });
    let search = l.search || '';
    if (search) {
      const p = new URLSearchParams(search);
      ['auth', 'token', 'code', 'invite'].forEach(k => p.delete(k));
      const qs = p.toString();
      search = qs ? `?${qs}` : '';
    }
    const hash = /^#admin/.test(l.hash || '') ? '' : (l.hash || '');
    return ((l.pathname || '/') + search + hash).slice(0, 500);
  }

  /** 程式版本：app.js 的 ?v=（內容雜湊）。 */
  function appVersion() {
    if (typeof document === 'undefined') return '';
    const tag = document.querySelector('script[src*="app.js"]');
    try { return tag ? (new URL(tag.src, location.href).searchParams.get('v') || '') : ''; } catch (_) { return ''; }
  }

  /** 字數（中文一字算一個）。 */
  function charCount(s) { return Array.from(String(s || '').trim()).length; }

  function create(host) {
    const { $, escHtml, showToast, state } = host;
    let el = null;
    let kind = 'idea';
    let sending = false;

    function isSignedIn() { return !!(state.account && state.account.user); }

    /** 第一次打開分頁才畫表單；之後留著，寫到一半換分頁或關掉視窗，內容都還在。 */
    function build() {
      el = $('feedbackPaneUser');
      const kinds = Object.keys(KIND_TEXT).map(k => `<button type="button" class="feedback-kind-btn" role="radio" data-fb-kind="${k}" aria-checked="${k === kind}">${escHtml(KIND_TEXT[k].label)}</button>`).join('');
      el.innerHTML = `<form class="modal-form feedback-form" id="feedbackForm" aria-describedby="feedbackDesc" novalidate>
          <div class="form-group">
            <span class="feedback-label" id="feedbackKindLabel">類型</span>
            <div class="feedback-kinds" role="radiogroup" aria-labelledby="feedbackKindLabel">${kinds}</div>
          </div>
          <div class="form-group">
            <label for="feedbackMessage">內容</label>
            <textarea id="feedbackMessage" rows="6" maxlength="${MESSAGE_MAX}" aria-describedby="feedbackCount feedbackError" required></textarea>
            <div class="feedback-count" id="feedbackCount" aria-live="off">0 / ${MESSAGE_MAX}</div>
          </div>
          <label class="feedback-check"><input type="checkbox" id="feedbackIncludePage" checked><span>附上目前頁面<small class="feedback-page" id="feedbackPagePreview"></small></span></label>
          <p class="feedback-note">也會附上程式版本與瀏覽器類型，方便查問題。</p>
          <p class="feedback-error form-error-text" id="feedbackError" role="alert" hidden></p>
          <button type="submit" class="modal-btn submit-btn feedback-submit" id="feedbackSubmit">送出</button>
        </form>
        <section class="feedback-mine" id="feedbackMine" aria-label="你送過的回饋" hidden></section>`;

      el.addEventListener('click', (e) => {
        const kb = e.target.closest('[data-fb-kind]');
        if (kb) setKind(kb.dataset.fbKind, true);
      });
      el.querySelector('.feedback-kinds').addEventListener('keydown', (e) => {
        // 單選鈕群組：左右（上下）鍵切換
        const keys = { ArrowLeft: -1, ArrowUp: -1, ArrowRight: 1, ArrowDown: 1 };
        if (!(e.key in keys)) return;
        e.preventDefault();
        const order = Object.keys(KIND_TEXT);
        const next = order[(order.indexOf(kind) + keys[e.key] + order.length) % order.length];
        setKind(next, true);
      });
      el.addEventListener('keydown', (e) => {
        if (e.key === 'Enter' && (e.ctrlKey || e.metaKey) && e.target.id === 'feedbackMessage') { e.preventDefault(); submit(); }
      });
      $('feedbackMessage').addEventListener('input', () => { updateCount(); showError(''); });
      $('feedbackForm').addEventListener('submit', (e) => { e.preventDefault(); submit(); });
    }

    function setKind(k, focus) {
      if (!KIND_TEXT[k]) return;
      kind = k;
      el.querySelectorAll('[data-fb-kind]').forEach(b => {
        const on = b.dataset.fbKind === k;
        b.setAttribute('aria-checked', on ? 'true' : 'false');
        b.tabIndex = on ? 0 : -1;
        b.classList.toggle('active', on);
        if (on && focus) b.focus();
      });
      $('feedbackMessage').placeholder = KIND_TEXT[k].placeholder;
    }

    function updateCount() {
      const n = charCount($('feedbackMessage').value);
      const c = $('feedbackCount');
      c.textContent = `${n} / ${MESSAGE_MAX}`;
      c.classList.toggle('is-over', n > MESSAGE_MAX);
    }

    function showError(msg) {
      const box = $('feedbackError');
      box.textContent = msg || '';
      box.hidden = !msg;
      $('feedbackMessage').setAttribute('aria-invalid', msg ? 'true' : 'false');
    }

    /** 切到「意見回饋」分頁時（settings-tabs.js 呼叫）。沒登入時分頁裡是登入鈕（account-ui.js 切換）。 */
    function showPane() {
      if (!isSignedIn()) return;
      if (!el) build();
      setKind(kind, false);
      loadMine();
      $('feedbackPagePreview').textContent = decodeSafe(currentPagePath());
      showError('');
      updateCount();
    }

    const day = (ms) => new Date(ms).toLocaleDateString('zh-TW');
    /** 自己送過的與站長的回覆；看到就算看過。 */
    async function loadMine() {
      const box = $('feedbackMine');
      try {
        const r = await fetch('/api/me/feedback', { credentials: 'same-origin' });
        if (!r.ok) return;
        const { items } = await r.json();
        box.hidden = !items.length;
        box.innerHTML = `<h4>你送過的</h4>${items.map((it) => `<article class="feedback-item"><p class="feedback-item-meta">${escHtml(KIND_TEXT[it.kind].label)}・${day(it.createdAt)}・${it.reply ? '站長已回覆' : it.handled ? '站長已處理' : '站長還沒處理'}</p><p>${escHtml(it.message)}</p>${it.reply ? `<div class="feedback-reply">${it.isNew ? '<span class="annot-new">新</span> ' : ''}<b>站長回覆</b>（${day(it.repliedAt)}）<br>${escHtml(it.reply)}</div>` : ''}</article>`).join('')}`;
        if (!items.some((it) => it.isNew)) return;
        const s = await fetch('/api/me/feedback/seen', { method: 'POST', credentials: 'same-origin', headers: { 'Content-Type': 'application/json' }, body: '{}' });
        if (s.ok && state.account.user) { state.account.user.feedbackReplies = 0; mark(0); }
      } catch (_) { /* 清單讀不到不影響送出回饋 */ }
    }

    /** 分頁上的記號。 */
    function mark(n) {
      const tab = $('settingsTab-feedback');
      if (!tab) return;
      const old = tab.querySelector('.annot-new');
      if (old) old.remove();
      if (n) tab.insertAdjacentHTML('beforeend', ` <span class="annot-new">${n} 則回覆</span>`);
    }
    let told = 0;
    function onAccount(user) {
      const n = (user && user.feedbackReplies) || 0;
      mark(n);
      if (!n || told === user.id) return;
      told = user.id;
      showToast('站長回覆了你的意見回饋', 'info', 8000, { action: { label: '看回覆', onClick: () => host.openUserSettingsOverlay('feedback') } });
    }

    function login(desc) {
      host.closeUserSettingsModal();
      host.openAccountAuth('login', { afterLogin: 'feedback', desc });
    }

    /** 打開偏好設定並停在「意見回饋」。 */
    function open() {
      host.openUserSettingsOverlay('feedback');
      if (isSignedIn()) setTimeout(() => $('feedbackMessage').focus({ preventScroll: true }), 30);
    }

    function decodeSafe(s) { try { return decodeURIComponent(s); } catch (_) { return s; } }

    async function submit() {
      if (sending) return;
      const msg = $('feedbackMessage').value.trim();
      const n = charCount(msg);
      if (n < MESSAGE_MIN) { showError(`請至少寫 ${MESSAGE_MIN} 個字。`); $('feedbackMessage').focus(); return; }
      if (n > MESSAGE_MAX) { showError(`最多 ${MESSAGE_MAX} 字，目前 ${n} 字。`); $('feedbackMessage').focus(); return; }
      const btn = $('feedbackSubmit');
      sending = true;
      btn.disabled = true;
      btn.textContent = '送出中…';
      try {
        const res = await fetch('/api/me/feedback', {
          method: 'POST',
          credentials: 'same-origin',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ kind, message: msg, page: $('feedbackIncludePage').checked ? currentPagePath() : '', version: appVersion() })
        });
        let data = {};
        try { data = await res.json(); } catch (_) {}
        if (res.ok) {
          $('feedbackMessage').value = '';
          host.closeUserSettingsModal();
          showToast(kind === 'bug' ? '感謝回報，站長會盡快查看' : '感謝建議，站長會看到', 'success', 3500);
          return;
        }
        if (res.status === 401) {
          login('登入已過期，請重新登入後再送出（剛才寫的內容還在）。');
          return;
        }
        showError(data.error || `送出失敗（${res.status}），請稍後再試。`);
      } catch (_) {
        showError('網路連線失敗，內容還在，請稍後再按一次送出。');
      } finally {
        sending = false;
        btn.disabled = false;
        btn.textContent = '送出';
      }
    }

    function setupFeedback() {
      const btn = $('feedbackPaneLoginBtn');
      if (btn) btn.addEventListener('click', () => login('意見回饋需要登入，登入後會直接打開回饋表單。第一次使用也填 Email 就好。'));
      document.addEventListener('mdw:open-feedback', () => open());
    }

    return { setupFeedback, onAccount, openFeedback: open, showPane };
  }

  const api = { create, currentPagePath, charCount, MESSAGE_MIN, MESSAGE_MAX };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.MdwFeedbackUi = api;
})(typeof window !== 'undefined' ? window : globalThis);
