/* ================================================================
   mdWebview — 後台「網站與經文庫 › 內部測試文章」卡片（admin-internal.js）

   功能開關、資料夾路徑、檢測路徑。開關與路徑跟同一頁的其他設定一起存（app.js performSaveSettings
   把 values() 併進 POST /api/admin/settings），規則在 lib/internal-library.js 的 planSettings。
   檢測走 POST /api/admin/diagnose-path（type: internal），檢測的是輸入框裡還沒存的路徑。
   單機模式沒有內測人員，整張卡片由 data-web-only 藏起。

   拆檔規則見 ARCHITECTURE.md §0.1.1；host 由 app.js 的 adminInternal() 傳入：
     host.accountApi、host.escHtml、host.setAdminCardLight(card, level, text)、host.isSingleUser()
   ================================================================ */
(function (root) {
  'use strict';

  /** 檢測結果 → { ok, title, lines }，純函式，測試用。 */
  function describe(d) {
    if (d.problem) return { ok: false, title: '這個位置不能用', lines: [d.problem] };
    if (!d.exists) return { ok: false, title: '資料夾不存在', lines: ['按儲存時會問你要不要建立。如果應該已經有了，請檢查路徑，或 Docker 有沒有掛載這個位置。'] };
    if (!d.isDir) return { ok: false, title: '這是檔案，不是資料夾', lines: [] };
    if (!d.readable) return { ok: false, title: '伺服器沒有讀取權限', lines: ['請到主機上調整這個資料夾的權限。'] };
    const lines = [];
    if (d.sampleNames.length) lines.push(`例如：${d.sampleNames.map(n => n.replace(/(?:\.md|\.page\.html)$/i, '')).join('、')}`);
    if (!d.count) lines.push('把 .md 文章或 .page.html 互動網頁放進去就會出現在「內部測試」目錄。');
    if (d.unreadable) lines.push(`有 ${d.unreadable} 個檔案或資料夾沒有讀取權限，讀者會看不到。`);
    if (d.links) lines.push(`有 ${d.links} 個捷徑（symlink）不會列出。`);
    if (d.truncated) lines.push('檔案太多，只檢查了一部分。');
    return { ok: !d.unreadable, title: `可以使用，${d.count}${d.truncated ? '+' : ''} 篇文章${d.images ? `、${d.images} 張圖片` : ''}`, lines };
  }

  /** 卡片燈號，純函式。s：GET /api/internal/status；讀不到時 null。 */
  function lightFor(enabled, s) {
    if (!enabled) return { level: 'off', text: '內部測試文章已關閉' };
    if (!s) return { level: 'warn', text: '讀不到內部測試文章的狀態' };
    if (s.problem) return { level: 'bad', text: s.problem };
    if (!s.exists) return { level: 'off', text: '內部文章的資料夾還沒建立' };
    return { level: 'ok', text: `開啟中，${s.files} 篇` };
  }

  function create(host) {
    const $ = (id) => document.getElementById(id);
    const esc = host.escHtml;
    let info = null; // 伺服器目前的 { enabled, dir, defaultDir }；還沒載入時不送這兩個欄位
    let seq = 0;

    /** 填入目前的設定（打開後台、儲存之後）。 */
    async function fill(next) {
      if (!next || host.isSingleUser()) return;
      wire();
      info = next;
      $('settingsInternalEnabled').checked = next.enabled;
      $('settingsInternalDir').value = next.dir;
      $('settingsInternalDir').placeholder = next.defaultDir;
      $('settingsInternalDefault').textContent = next.defaultDir;
      $('diagnoseInternalResult').style.display = 'none';
      const mine = ++seq;
      const r = next.enabled ? await host.accountApi('/api/internal/status') : null;
      if (mine !== seq) return;
      const l = lightFor(next.enabled, r && r.ok ? r.data : null);
      host.setAdminCardLight('internal', l.level, l.text);
    }

    /** 要併進儲存內容的欄位。 */
    function values() {
      if (!info) return {};
      return { internalEnabled: $('settingsInternalEnabled').checked, internalDir: $('settingsInternalDir').value.trim() };
    }

    async function diagnose() {
      const btn = $('btnDiagnoseInternal');
      const box = $('diagnoseInternalResult');
      const label = btn.textContent;
      btn.disabled = true;
      btn.textContent = '⏳ 檢測中…';
      const r = await host.accountApi('/api/admin/diagnose-path', { method: 'POST', body: { type: 'internal', targetPath: $('settingsInternalDir').value } });
      btn.disabled = false;
      btn.textContent = label;
      const v = r.ok ? describe(r.data) : { ok: false, title: '檢測失敗', lines: [(r.data && r.data.error) || '請再試一次'] };
      box.className = `diagnose-result ${v.ok ? 'success' : 'error'}`;
      box.innerHTML = `${v.ok ? '✅' : '❌'} <b>${esc(v.title)}</b>${r.ok ? `<code class="internal-dir-path">${esc(r.data.path)}</code>` : ''}${v.lines.map(x => `<div>${esc(x)}</div>`).join('')}`;
      box.style.display = 'block';
    }

    let wired = false;
    function wire() {
      if (wired) return;
      wired = true;
      $('btnDiagnoseInternal').addEventListener('click', diagnose);
      $('settingsInternalDir').addEventListener('input', () => { $('diagnoseInternalResult').style.display = 'none'; }); // 路徑改了，舊結果不再適用
    }

    return { fill, values };
  }

  const out = { create, describe, lightFor };
  if (typeof module !== 'undefined' && module.exports) module.exports = out;
  else root.MdwAdminInternal = out;
})(typeof window !== 'undefined' ? window : globalThis);
