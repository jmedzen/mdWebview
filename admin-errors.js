/* ================================================================
   mdWebview — 後台「近期錯誤」頁（admin-errors.js）

   資料來源：GET /api/admin/errors（lib/error-store.js），包含伺服器的 Logger.error
   與讀者瀏覽器回報的錯誤（error-report.js）。同一種錯誤合併成一列，記次數與最後一次時間。

   這是從 app.js 拆出來的獨立檔案（拆檔規則見 ARCHITECTURE.md「前端拆檔」）：
   檔案本身不碰 app.js 的內部變數，需要的東西由 app.js 建立時傳進來（host）：
     host.escHtml(s)                跳脫 HTML
     host.showToast(msg, type)      右下角提示
     host.setAdminPageLight(page, level, text)  導覽燈號
     host.timezone()                後台時區（顯示時間用）
   ================================================================ */
(function (root) {
  'use strict';

  const DAY_MS = 24 * 3600 * 1000;

  /** 燈號：近 24 小時有錯誤就黃燈，讀不到資料也黃燈。純函式，測試用。 */
  function lightFor(data) {
    if (!data || !data.last24h) return { level: 'warn', text: '無法讀取近期錯誤' };
    const c = data.last24h;
    if (!c.total) return { level: 'ok', text: '近 24 小時沒有錯誤' };
    const parts = [];
    if (c.server) parts.push(`伺服器 ${c.server}`);
    if (c.client) parts.push(`讀者端 ${c.client}`);
    return { level: 'warn', text: `近 24 小時 ${parts.join('、')} 次` };
  }

  /** 只留某一類（all／server／client）。 */
  function filterGroups(groups, kind) {
    const list = Array.isArray(groups) ? groups : [];
    return kind === 'server' || kind === 'client' ? list.filter(g => g.source === kind) : list;
  }

  function create(host) {
    const $ = (id) => document.getElementById(id);
    const esc = host.escHtml;
    let data = null;
    let kind = 'all';
    let wired = false;
    let clearArmedUntil = 0;

    function fmtTime(ms) {
      try {
        return new Date(ms).toLocaleString('zh-TW', { timeZone: host.timezone(), hour12: false, month: 'numeric', day: 'numeric', hour: '2-digit', minute: '2-digit' });
      } catch (_) { return new Date(ms).toLocaleString(); }
    }

    function updateLight(d) {
      const l = lightFor(d);
      host.setAdminPageLight('errors', l.level, l.text);
    }

    function render() {
      const list = $('adminErrorsList');
      const summary = $('adminErrorsSummary');
      if (!list || !summary) return;
      if (!data) return;
      const c = data.last24h || { total: 0, server: 0, client: 0 };
      summary.textContent = c.total
        ? `近 24 小時：伺服器 ${c.server} 次、讀者端 ${c.client} 次。`
        : '近 24 小時沒有錯誤。';
      const groups = filterGroups(data.groups, kind);
      if (!groups.length) {
        list.innerHTML = `<li class="admin-errors-empty">${kind === 'all' ? '目前沒有記錄到錯誤。' : '這一類沒有錯誤。'}</li>`;
        return;
      }
      const recent = (data.now || Date.now()) - DAY_MS;
      list.innerHTML = groups.map(g => {
        const src = g.source === 'client' ? '讀者端' : '伺服器';
        const details = [
          g.where ? `<div><span class="admin-errors-k">位置</span>${esc(g.where)}</div>` : '',
          g.pages && g.pages.length ? `<div><span class="admin-errors-k">頁面</span>${g.pages.map(p => esc(p)).join('<br>')}</div>` : '',
          g.ua ? `<div><span class="admin-errors-k">瀏覽器</span>${esc(g.ua)}${g.version ? `・版本 ${esc(g.version)}` : ''}</div>` : '',
          `<div><span class="admin-errors-k">第一次</span>${esc(fmtTime(g.firstAt))}</div>`,
          g.stack ? `<pre class="admin-errors-stack">${esc(g.stack)}</pre>` : ''
        ].join('');
        return `<li class="admin-errors-item${g.lastAt >= recent ? ' is-recent' : ''}"><details>
          <summary>
            <span class="admin-errors-src is-${g.source === 'client' ? 'client' : 'server'}">${src}</span>
            <span class="admin-errors-msg">${g.tag ? `<b>${esc(g.tag)}</b> ` : ''}${esc(g.message)}</span>
            <span class="admin-errors-meta">${g.count} 次・最後 ${esc(fmtTime(g.lastAt))}</span>
          </summary>
          <div class="admin-errors-detail">${details}</div>
        </details></li>`;
      }).join('');
    }

    async function load() {
      wire();
      const list = $('adminErrorsList');
      if (list && !data) list.innerHTML = '<li class="admin-errors-empty">載入中…</li>';
      try {
        const r = await fetch('/api/admin/errors');
        if (!r.ok) throw new Error(`HTTP ${r.status}`);
        data = await r.json();
        updateLight(data);
        render();
      } catch (err) {
        updateLight(null);
        if (list) list.innerHTML = `<li class="admin-errors-empty">無法讀取近期錯誤：${esc(err.message)}</li>`;
      }
      return data;
    }

    /** 只更新燈號（打開後台時在背後讀一次）。 */
    async function refreshLight() {
      try {
        const r = await fetch('/api/admin/errors');
        updateLight(r.ok ? await r.json() : null);
      } catch (_) { updateLight(null); }
    }

    async function clearAll() {
      const btn = $('adminErrorsClearBtn');
      // 不用瀏覽器的 confirm：第一下變成「再按一次清空」，4 秒內再按才清
      if (Date.now() > clearArmedUntil) {
        clearArmedUntil = Date.now() + 4000;
        if (btn) btn.textContent = '再按一次清空';
        setTimeout(() => { if (btn && Date.now() > clearArmedUntil) btn.textContent = '清空'; }, 4100);
        return;
      }
      clearArmedUntil = 0;
      if (btn) btn.textContent = '清空';
      try {
        const r = await fetch('/api/admin/errors/clear', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{}' });
        if (!r.ok) throw new Error(`HTTP ${r.status}`);
        host.showToast('已清空近期錯誤', 'success');
        data = null;
        await load();
      } catch (err) {
        host.showToast(`清空失敗：${err.message}`, 'error');
      }
    }

    function wire() {
      if (wired) return;
      wired = true;
      const refresh = $('adminErrorsRefreshBtn');
      if (refresh) refresh.addEventListener('click', () => load());
      const clear = $('adminErrorsClearBtn');
      if (clear) clear.addEventListener('click', clearAll);
      const cats = $('adminErrorsCats');
      if (cats) cats.addEventListener('click', (e) => {
        const b = e.target.closest('[data-kind]');
        if (!b) return;
        kind = b.dataset.kind;
        cats.querySelectorAll('[data-kind]').forEach(x => {
          const on = x === b;
          x.classList.toggle('active', on);
          x.setAttribute('aria-pressed', on ? 'true' : 'false');
        });
        render();
      });
    }

    return { load, refreshLight, updateLight };
  }

  const api = { create, lightFor, filterGroups };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.MdwAdminErrors = api;
})(typeof window !== 'undefined' ? window : globalThis);
