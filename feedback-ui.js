/* ================================================================
   mdWebview — 意見回饋（feedback-ui.js）

   右上角使用者選單的「意見回饋」：讀者送建議或問題回報給站長。
   只有登入的使用者能送（伺服器 POST /api/me/feedback 也會檢查，見 lib/feedback.js）；
   沒登入按下去會打開登入卡片，登入後直接打開回饋表單（account-ui.js 的 afterLogin 'feedback'
   發出 mdw:open-feedback 事件）。單機模式或沒開帳號功能時選單項目隱藏（account-ui.js）。

   會一併送出：目前頁面路徑（可取消勾選）、程式版本；瀏覽器資訊由伺服器讀 User-Agent。

   拆檔規則見 ARCHITECTURE.md §0.1.1。需要的 app.js 工具由 app.js 第一次用到時
   以 create(host) 傳進來：
     host.$(id)、host.escHtml(s)、host.showToast(msg, type, ms)
     host.state               讀 state.account.user（登入者）
     host.userMenuAction(fn)  關掉選單後再執行
     host.openAccountAuth(view, opts)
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
    const { $, escHtml, showToast, state, userMenuAction } = host;
    let el = null;
    let returnFocus = null;
    let kind = 'idea';
    let sending = false;

    function isSignedIn() { return !!(state.account && state.account.user); }

    function build() {
      el = document.createElement('div');
      el.className = 'modal-overlay feedback-overlay';
      el.id = 'feedbackOverlay';
      el.setAttribute('role', 'dialog');
      el.setAttribute('aria-modal', 'true');
      el.setAttribute('aria-labelledby', 'feedbackTitle');
      el.setAttribute('aria-describedby', 'feedbackDesc');
      el.style.display = 'none';
      const kinds = Object.keys(KIND_TEXT).map(k => `<button type="button" class="feedback-kind-btn" role="radio" data-fb-kind="${k}" aria-checked="${k === kind}">${escHtml(KIND_TEXT[k].label)}</button>`).join('');
      el.innerHTML = `<div class="modal-card feedback-card">
        <div class="modal-header"><h2 id="feedbackTitle">意見回饋</h2>
          <button type="button" class="modal-close-btn" data-fb-close aria-label="關閉意見回饋" title="關閉（Esc）"><svg width="14" height="14" viewBox="0 0 16 16" fill="currentColor" aria-hidden="true"><path d="M3.72 3.72a.75.75 0 011.06 0L8 6.94l3.22-3.22a.75.75 0 111.06 1.06L9.06 8l3.22 3.22a.75.75 0 11-1.06 1.06L8 9.06l-3.22 3.22a.75.75 0 01-1.06-1.06L6.94 8 3.72 4.78a.75.75 0 010-1.06z"/></svg></button>
        </div>
        <p class="modal-desc" id="feedbackDesc">有想要的功能，或遇到問題，都歡迎告訴我們。站長會在後台看到。</p>
        <form class="modal-form feedback-form" id="feedbackForm" novalidate>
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
          <div class="modal-actions">
            <span></span>
            <div class="modal-right-actions">
              <button type="button" class="modal-btn secondary-btn" data-fb-close>取消</button>
              <button type="submit" class="modal-btn submit-btn" id="feedbackSubmit">送出</button>
            </div>
          </div>
        </form>
      </div>`;
      document.body.appendChild(el);

      el.addEventListener('click', (e) => {
        if (e.target === el || e.target.closest('[data-fb-close]')) { close(); return; }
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
        if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); close(); return; }
        if (e.key === 'Tab') trapTab(e);
        if (e.key === 'Enter' && (e.ctrlKey || e.metaKey) && e.target.id === 'feedbackMessage') { e.preventDefault(); submit(); }
      });
      $('feedbackMessage').addEventListener('input', () => { updateCount(); showError(''); });
      $('feedbackForm').addEventListener('submit', (e) => { e.preventDefault(); submit(); });
    }

    function trapTab(e) {
      const items = Array.from(el.querySelectorAll('button, textarea, input')).filter(x => !x.disabled && x.getClientRects().length && x.tabIndex !== -1);
      if (!items.length) return;
      const first = items[0];
      const last = items[items.length - 1];
      if (e.shiftKey && document.activeElement === first) { e.preventDefault(); last.focus(); }
      else if (!e.shiftKey && document.activeElement === last) { e.preventDefault(); first.focus(); }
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

    function open() {
      if (!isSignedIn()) {
        host.openAccountAuth('login', { afterLogin: 'feedback', desc: '意見回饋需要登入，登入後會直接打開回饋表單。還沒有帳號，填 Email 就能註冊。' });
        return;
      }
      if (!el) build();
      returnFocus = document.activeElement;
      setKind(kind, false);
      const page = currentPagePath();
      $('feedbackPagePreview').textContent = decodeSafe(page);
      showError('');
      updateCount();
      el.style.display = 'flex';
      setTimeout(() => $('feedbackMessage').focus({ preventScroll: true }), 30);
    }

    function decodeSafe(s) { try { return decodeURIComponent(s); } catch (_) { return s; } }

    function close() {
      if (!el || el.style.display === 'none') return;
      el.style.display = 'none';
      if (returnFocus && returnFocus.focus && document.contains(returnFocus)) returnFocus.focus({ preventScroll: true });
      else { const b = $('userMenuBtn'); if (b) b.focus({ preventScroll: true }); }
    }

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
          close();
          showToast(kind === 'bug' ? '感謝回報，站長會盡快查看' : '感謝建議，站長會看到', 'success', 3500);
          return;
        }
        if (res.status === 401) {
          close();
          host.openAccountAuth('login', { afterLogin: 'feedback', desc: '登入已過期，請重新登入後再送出（剛才寫的內容還在）。' });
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
      const btn = $('userMenuFeedbackBtn');
      if (btn) btn.addEventListener('click', userMenuAction(() => open()));
      document.addEventListener('mdw:open-feedback', () => open());
    }

    return { setupFeedback, openFeedback: open, closeFeedback: close };
  }

  const api = { create, currentPagePath, charCount, MESSAGE_MIN, MESSAGE_MAX };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.MdwFeedbackUi = api;
})(typeof window !== 'undefined' ? window : globalThis);
