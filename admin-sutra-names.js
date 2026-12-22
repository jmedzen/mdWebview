/* ================================================================
   mdWebview — 後台「經名對照」頁（admin-sutra-names.js）

   一行一部經的文字表（格式與內建的表在 lib/sutra-names*.）。儲存後立即生效，不必重新部署。
   GET／POST /api/admin/sutra-names（lib/sutra-names-server.js）。
   「檢查」與儲存都會列出看不懂的行、藏經閣裡找不到的編號；點一項跳到那一行。

   拆檔規則見 ARCHITECTURE.md §0.1.1；host 由 app.js 的 adminSutraNames() 傳入：
     host.escHtml、host.showToast、host.setAdminPageLight(page, level, text)
     host.reloadNames()  存檔後重抓前端的對照表
   ================================================================ */
(function (root) {
  'use strict';

  /** 燈號：有找不到的檔案或看不懂的行就黃燈。純函式，測試用。 */
  function lightFor(d) {
    if (!d || !Array.isArray(d.problems)) return { level: 'warn', text: '無法讀取經名對照表' };
    if (d.problems.length) return { level: 'warn', text: `${d.problems.length} 處要檢查` };
    return { level: 'ok', text: `${d.count} 部經` };
  }

  function create(host) {
    const $ = (id) => document.getElementById(id);
    const esc = host.escHtml;
    let saved = '';
    let wired = false;

    const dirty = () => $('sutraNamesText').value !== saved;

    function showProblems(d) {
      $('sutraNamesSummary').textContent = `${d.count} 部經生效${d.problems.length ? `，${d.problems.length} 處要檢查：` : '，沒有問題。'}`;
      $('sutraNamesProblems').innerHTML = d.problems.map(p =>
        `<li><button type="button" class="sn-problem" data-line="${p.line}">第 ${p.line} 行「${esc(p.text)}」：${esc(p.reason)}</button></li>`).join('');
    }

    function apply(d) {
      saved = d.text;
      $('sutraNamesText').value = d.text;
      $('sutraNamesState').textContent = d.isDefault ? '目前使用內建的表' : '目前使用您修改過的表';
      $('sutraNamesResetBtn').disabled = d.isDefault;
      showProblems(d);
      const l = lightFor(d);
      host.setAdminPageLight('sutranames', l.level, l.text);
    }

    async function send(body) {
      const res = await fetch('/api/admin/sutra-names', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
      const d = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(d.error || '儲存失敗');
      return d;
    }

    async function run(body, done) {
      const btns = ['sutraNamesSaveBtn', 'sutraNamesCheckBtn', 'sutraNamesResetBtn'].map($);
      btns.forEach(b => { b.disabled = true; });
      try {
        const d = await send(body);
        btns.forEach(b => { b.disabled = false; });
        done(d);
      } catch (err) {
        btns.forEach(b => { b.disabled = false; });
        host.showToast('經名對照表：' + err.message, 'error');
      }
    }

    /** 選取第 n 行並捲到那裡。 */
    function goLine(n) {
      const ta = $('sutraNamesText');
      const lines = ta.value.split('\n');
      const start = lines.slice(0, n - 1).join('\n').length + (n > 1 ? 1 : 0);
      ta.focus();
      ta.setSelectionRange(start, start + (lines[n - 1] || '').length);
      ta.scrollTop = Math.max(0, (n - 3) * (ta.scrollHeight / Math.max(1, lines.length)));
    }

    function wire() {
      if (wired) return;
      wired = true;
      $('sutraNamesCheckBtn').addEventListener('click', () => run({ text: $('sutraNamesText').value, check: true }, showProblems));
      $('sutraNamesSaveBtn').addEventListener('click', () => run({ text: $('sutraNamesText').value }, d => {
        apply(d); host.reloadNames(); host.showToast('經名對照表已儲存，立即生效', 'success');
      }));
      // 回復預設：只把內建的表放進文字框，按「儲存」才生效，免得一按就蓋掉修改
      $('sutraNamesResetBtn').addEventListener('click', () => {
        $('sutraNamesText').value = defaultText;
        host.showToast('已放入內建的表，按「儲存」才會生效', 'info');
      });
      $('sutraNamesProblems').addEventListener('click', (e) => {
        const b = e.target.closest('[data-line]');
        if (b) goLine(Number(b.dataset.line));
      });
    }

    let defaultText = '';
    async function load() {
      wire();
      if (saved && dirty()) return; // 還沒存的修改不蓋掉
      try {
        const res = await fetch('/api/admin/sutra-names');
        if (!res.ok) throw new Error(`HTTP ${res.status}`);
        const d = await res.json();
        defaultText = d.defaultText;
        apply(d);
      } catch (err) {
        $('sutraNamesSummary').textContent = '讀取失敗：' + err.message;
      }
    }

    return { load };
  }

  const api = { create, lightFor };
  root.MdwAdminSutraNames = api;
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
})(typeof window !== 'undefined' ? window : globalThis);
