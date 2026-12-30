/* ================================================================
   mdWebview — 後台「讀者回饋」頁（admin-feedback.js）

   資料來源：GET /api/admin/feedback?status=open|handled|all（lib/feedback.js）。
   登入的讀者從偏好設定「意見回饋」分頁送來的建議與問題回報（feedback-ui.js）。
   每則可回覆（讀者在偏好設定「意見回饋」看到；存回覆就算已處理）、「標記已處理」／「改回未處理」、刪除（按兩下確認）。

   拆檔規則見 ARCHITECTURE.md §0.1.1；host 由 app.js 的 adminFeedback() 傳入：
     host.escHtml(s)、host.showToast(msg, type)
     host.setAdminPageLight(page, level, text)  導覽燈號
     host.timezone()                             後台時區（顯示時間用）
   ================================================================ */
(function (root) {
  'use strict';

  const KIND_LABELS = { idea: '建議', bug: '問題回報' };

  /** 燈號：有未處理的就黃燈。純函式，測試用。 */
  function lightFor(data) {
    if (!data || !data.counts) return { level: 'warn', text: '無法讀取讀者回饋' };
    const c = data.counts;
    if (!c.open) return { level: 'ok', text: c.total ? '回饋都處理完了' : '還沒有讀者回饋' };
    return { level: 'warn', text: `${c.open} 則未處理${c.openBugs ? `（問題回報 ${c.openBugs}）` : ''}` };
  }

  /** 是不是本站裡的路徑。瀏覽器把反斜線當斜線、會略過換行與 Tab，照同樣規則解析後網域要不變才算。純函式。 */
  function isSitePath(p) {
    const s = String(p || '');
    if (!s.startsWith('/')) return false;
    try { return new URL(s, 'https://site.invalid').origin === 'https://site.invalid'; } catch (_) { return false; }
  }

  /** 瀏覽器字串簡化成「Safari · iOS」。純函式。 */
  function shortUa(ua) {
    const s = String(ua || '');
    if (!s) return '';
    const browser = /Edg\//.test(s) ? 'Edge' : /CriOS|Chrome\//.test(s) ? 'Chrome' : /FxiOS|Firefox\//.test(s) ? 'Firefox' : /Safari\//.test(s) ? 'Safari' : '瀏覽器';
    const os = /iPhone/.test(s) ? 'iPhone' : /iPad/.test(s) ? 'iPad' : /Android/.test(s) ? 'Android' : /Mac OS X/.test(s) ? 'macOS' : /Windows/.test(s) ? 'Windows' : /Linux/.test(s) ? 'Linux' : '';
    return os ? `${browser} · ${os}` : browser;
  }

  function create(host) {
    const $ = (id) => document.getElementById(id);
    const esc = host.escHtml;
    let data = null;
    let status = 'open';
    let wired = false;
    let editing = null; // 正在寫回覆的那一則
    let draft = '';
    const armed = new Map(); // 刪除：第一下變「再按一次刪除」，4 秒內再按才刪

    function fmtTime(ms) {
      try {
        return new Date(ms).toLocaleString('zh-TW', { timeZone: host.timezone(), hour12: false, year: 'numeric', month: 'numeric', day: 'numeric', hour: '2-digit', minute: '2-digit' });
      } catch (_) { return new Date(ms).toLocaleString(); }
    }

    function updateLight(d) {
      const l = lightFor(d);
      host.setAdminPageLight('feedback', l.level, l.text);
    }

    function decodeSafe(s) { try { return decodeURIComponent(s); } catch (_) { return s; } }

    function render() {
      const list = $('adminFeedbackList');
      const summary = $('adminFeedbackSummary');
      if (!list || !summary || !data) return;
      const c = data.counts || { open: 0, handled: 0, total: 0 };
      summary.textContent = c.total ? `未處理 ${c.open} 則、已處理 ${c.handled} 則。` : '還沒有讀者回饋。';
      const items = Array.isArray(data.items) ? data.items : [];
      if (!items.length) {
        const empty = status === 'open' ? '沒有未處理的回饋。' : status === 'handled' ? '還沒有標記已處理的回饋。' : '還沒有讀者回饋。';
        list.innerHTML = `<li class="admin-errors-empty">${empty}</li>`;
        return;
      }
      list.innerHTML = items.map(it => {
        const who = it.user ? `${esc(it.user.name || '（未填名稱）')}${it.user.email ? ` <span class="admin-fb-email">${esc(it.user.email)}</span>` : ''}` : '（帳號已刪除）';
        const page = isSitePath(it.page)
          ? `<a href="${esc(it.page)}" target="_blank" rel="noopener">${esc(decodeSafe(it.page))}</a>` : '';
        const meta = [
          `<span>${who}</span>`,
          `<span>${esc(fmtTime(it.createdAt))}</span>`,
          page ? `<span class="admin-fb-page">頁面 ${page}</span>` : '',
          it.ua ? `<span>${esc(shortUa(it.ua))}</span>` : '',
          it.version ? `<span>版本 ${esc(it.version.slice(0, 8))}</span>` : ''
        ].filter(Boolean).join('<span class="admin-fb-dot" aria-hidden="true">・</span>');
        const done = it.handledAt != null;
        return `<li class="admin-fb-item${done ? ' is-handled' : ''}" data-id="${it.id}">
          <div class="admin-fb-head">
            <span class="admin-fb-kind is-${it.kind === 'bug' ? 'bug' : 'idea'}">${esc(KIND_LABELS[it.kind] || it.kind)}</span>
            ${done ? `<span class="admin-fb-done">已處理${it.handledBy ? `（${esc(it.handledBy)}）` : ''}</span>` : ''}
          </div>
          <p class="admin-fb-msg">${esc(it.message)}</p>
          <div class="admin-fb-meta">${meta}</div>
          ${editing === it.id ? `<form class="admin-fb-reply-form"><textarea rows="3" maxlength="2000" aria-label="回覆內容" placeholder="讀者會在偏好設定的「意見回饋」看到">${esc(draft)}</textarea>
            <div class="admin-fb-actions"><button type="submit" class="modal-btn submit-btn small-btn">儲存回覆</button><button type="button" class="modal-btn cancel-btn small-btn" data-fb-act="cancel">取消</button></div></form>`
            : it.reply ? `<p class="admin-fb-reply"><b>站長回覆</b>（${esc(fmtTime(it.repliedAt))}）<br>${esc(it.reply)}</p>` : ''}
          <div class="admin-fb-actions"${editing === it.id ? ' hidden' : ''}>
            ${it.user ? `<button type="button" class="modal-btn secondary-btn small-btn" data-fb-act="reply">${it.reply ? '修改回覆' : '回覆'}</button>` : ''}
            <button type="button" class="modal-btn secondary-btn small-btn" data-fb-act="${done ? 'reopen' : 'handle'}">${done ? '改回未處理' : '標記已處理'}</button>
            <button type="button" class="modal-btn cancel-btn small-btn" data-fb-act="delete" aria-label="刪除這則回饋">刪除</button>
          </div>
        </li>`;
      }).join('');
    }

    let loadSeq = 0;
    async function load() {
      wire();
      const seq = ++loadSeq; // 換分類、存回覆連著來時，只用最後一次的
      const list = $('adminFeedbackList');
      if (list && !data) list.innerHTML = '<li class="admin-errors-empty">載入中…</li>';
      try {
        const r = await fetch(`/api/admin/feedback?status=${encodeURIComponent(status)}`, { credentials: 'same-origin' });
        if (!r.ok) throw new Error(`HTTP ${r.status}`);
        const d = await r.json();
        if (seq !== loadSeq) return data;
        data = d;
        updateLight(data);
        render();
      } catch (err) {
        updateLight(null);
        if (list) list.innerHTML = `<li class="admin-errors-empty">無法讀取讀者回饋：${esc(err.message)}</li>`;
      }
      return data;
    }

    async function saveReply(id, btn) {
      const text = draft.trim();
      const it = data.items.find((x) => x.id === id);
      if (!text && !it.reply) { host.showToast('請先寫回覆的內容', 'warning'); return; }
      btn.disabled = true;
      try {
        const r = await fetch(`/api/admin/feedback/${id}`, { method: 'POST', credentials: 'same-origin', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ reply: text }) });
        const d = await r.json().catch(() => ({}));
        if (!r.ok) throw new Error(d.error || `HTTP ${r.status}`);
        editing = null;
        host.showToast(text ? '已回覆，讀者下次打開網站會看到' : '已收回回覆', 'success');
        await load();
      } catch (err) { btn.disabled = false; host.showToast(`沒有存起來：${err.message}`, 'error'); }
    }

    async function act(id, kind, btn) {
      if (kind === 'reply' || kind === 'cancel') {
        const it = data.items.find((x) => x.id === id);
        const old = editing && data.items.find((x) => x.id === editing);
        if (editing && draft.trim() !== ((old && old.reply) || '') && !root.confirm('回覆還沒儲存，確定不要了嗎？')) return;
        editing = kind === 'reply' ? id : null;
        draft = kind === 'reply' ? it.reply : '';
        render();
        const box = $('adminFeedbackList').querySelector('.admin-fb-reply-form textarea');
        if (box) box.focus();
        return;
      }
      if (kind === 'delete') {
        const until = armed.get(id) || 0;
        if (Date.now() > until) {
          armed.set(id, Date.now() + 4000);
          btn.textContent = '再按一次刪除';
          setTimeout(() => { if (Date.now() > (armed.get(id) || 0) && btn.isConnected) btn.textContent = '刪除'; }, 4100);
          return;
        }
        armed.delete(id);
      }
      btn.disabled = true;
      try {
        const opts = kind === 'delete'
          ? { method: 'DELETE', credentials: 'same-origin' }
          : { method: 'POST', credentials: 'same-origin', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ handled: kind === 'handle' }) };
        const r = await fetch(`/api/admin/feedback/${id}`, opts);
        if (!r.ok) throw new Error(`HTTP ${r.status}`);
        host.showToast(kind === 'delete' ? '已刪除' : kind === 'handle' ? '已標記為已處理' : '已改回未處理', 'success');
        await load();
      } catch (err) {
        btn.disabled = false;
        host.showToast(`操作失敗：${err.message}`, 'error');
      }
    }

    function wire() {
      if (wired) return;
      wired = true;
      const refresh = $('adminFeedbackRefreshBtn');
      if (refresh) refresh.addEventListener('click', () => load());
      const cats = $('adminFeedbackCats');
      if (cats) cats.addEventListener('click', (e) => {
        const b = e.target.closest('[data-status]');
        if (!b) return;
        status = b.dataset.status;
        cats.querySelectorAll('[data-status]').forEach(x => {
          const on = x === b;
          x.classList.toggle('active', on);
          x.setAttribute('aria-pressed', on ? 'true' : 'false');
        });
        load();
      });
      const list = $('adminFeedbackList');
      if (list) list.addEventListener('input', (e) => { if (e.target.closest('.admin-fb-reply-form')) draft = e.target.value; });
      if (list) list.addEventListener('submit', (e) => { e.preventDefault(); saveReply(Number(e.target.closest('[data-id]').dataset.id), e.target.querySelector('[type="submit"]')); });
      if (list) list.addEventListener('click', (e) => {
        const b = e.target.closest('[data-fb-act]');
        const li = b && b.closest('[data-id]');
        if (!li) return;
        act(Number(li.dataset.id), b.dataset.fbAct, b);
      });
    }

    return { load, updateLight };
  }

  const api = { create, isSitePath, lightFor, shortUa };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.MdwAdminFeedback = api;
})(typeof window !== 'undefined' ? window : globalThis);
