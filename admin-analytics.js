/* ================================================================
   mdWebview — 後台：記錄與數據分析（admin-analytics.js）

   原 app.js §21.5 後半：後台「記錄」分頁（篩選、時區）與「數據分析」分頁
   （趨勢圖、朗讀統計、分享統計、表格篩選）。
   拆檔規則見 ARCHITECTURE.md §0.1.1。需要的 app.js 工具由 app.js 第一次用到時
   以 create(host) 傳進來（host 列在下方 const {...} = host）。
   ================================================================ */
(function (root) {
  'use strict';

  function create(host) {
    const { STORAGE_KEYS, accountApi, activateSearchPanel, activeLocale, closeAdminModal, escHtml, fmtTtsDuration, getAnalyticsRange, openFile, renderAnalyticsTrendChart, renderInteractiveChart, runDictSearch, showToast, storage, toggleDictSidebar, updateLogsPageLight } = host;
    const $ = (id) => document.getElementById(id);
    const $$ = (sel, r) => (r || document).querySelectorAll(sel);

  // ── Admin Logs Tab Logic ─────────────────────────────────
  let stateAdminLogs = [];
  let stateAdminLogCategory = 'all';
  /** 已經抓過記錄了嗎（app.js 換時區時用來決定要不要重畫）。 */
  function hasAdminLogs() { return stateAdminLogs.length > 0; }

  function filterLogEntries(entries, keyword, category) {
    return entries.filter(item => {
      if (category && category !== 'all') {
        const tag = (item.tag || '').toUpperCase();
        const msg = (item.message || '').toLowerCase();
        const lvl = (item.level || '').toUpperCase();

        if (category === 'error') {
          // AUTH is kept in the error/security bucket (login failure/lockout) so the
          // new server-side Auth tag stays reachable from an existing category.
          const isErr = lvl === 'ERROR' || lvl === 'WARN' || tag.includes('ERR') || msg.includes('error') || msg.includes('fail') || tag.includes('AUTH');
          if (!isErr) return false;
        } else if (category === 'security') {
          // 認證與設定變更事件（伺服器新增的 Auth / Config 標籤）。
          if (!tag.includes('AUTH') && !tag.includes('CONFIG')) return false;
        } else if (category === 'http') {
          if (tag !== 'HTTP') return false;
        } else if (category === 'search') {
          if (!tag.includes('SEARCH') && !tag.includes('INDEX')) return false;
        } else if (category === 'render') {
          if (tag !== 'RENDER') return false;
        } else if (category === 'bot') {
          const isBot = item.isBot === true || tag.includes('BOT') || msg.includes('bot') || msg.includes('crawler') || msg.includes('spider');
          if (!isBot) return false;
        }
      }

      if (keyword) {
        const text = `${item.timestamp} ${item.level} ${item.tag} ${item.ip || ''} ${item.message}`.toLowerCase();
        if (!text.includes(keyword.toLowerCase())) return false;
      }
      return true;
    });
  }

  // Timezone Formatting Helper (Centralized Admin Timezone)
  function getEffectiveTimezone() {
    const sel = $('settingsTimezone');
    const val = sel ? sel.value : (storage.get(STORAGE_KEYS.ADMIN_TZ) || 'auto');
    if (val && val !== 'auto') return val;
    try {
      return Intl.DateTimeFormat().resolvedOptions().timeZone || 'Asia/Taipei';
    } catch (_) {
      return 'Asia/Taipei';
    }
  }

  function formatTimestampWithTZ(isoStr, tz) {
    if (!isoStr) return '';
    try {
      const d = new Date(isoStr);
      if (isNaN(d.getTime())) return isoStr;
      const targetTz = (tz === 'auto' || !tz) ? getEffectiveTimezone() : tz;
      const formatter = new Intl.DateTimeFormat(activeLocale(), {
        timeZone: targetTz,
        year: 'numeric',
        month: '2-digit',
        day: '2-digit',
        hour: '2-digit',
        minute: '2-digit',
        second: '2-digit',
        hour12: false
      });
      return formatter.format(d).replace(/\//g, '-');
    } catch (_) {
      return isoStr.replace('T', ' ').replace('Z', '');
    }
  }

  async function fetchAdminLogs() {
    const viewer = $('adminLogViewer');
    if (!viewer) return false;
    viewer.innerHTML = '<div class="search-loading"><div class="spinner"></div><span>載入日誌中…</span></div>';
    try {
      const headers = {};
      const res = await fetch('/api/admin/logs', { headers });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const data = await res.json();
      stateAdminLogs = Array.isArray(data.logs) ? data.logs : [];
      updateLogsPageLight(data);
      renderAdminLogs();
      return true;
    } catch (err) {
      viewer.innerHTML = `<div class="panel-placeholder"><span class="placeholder-icon">⚠️</span><span>無法讀取系統日誌: ${escHtml(err.message)}</span></div>`;
      return false;
    }
  }

  function renderAdminLogs() {
    const viewer = $('adminLogViewer');
    const searchInput = $('adminLogSearchInput');
    const filterText = searchInput ? searchInput.value.trim() : '';
    if (!viewer) return;

    const currentTz = getEffectiveTimezone();
    const filtered = filterLogEntries(stateAdminLogs, filterText, stateAdminLogCategory);

    const countEl = $('adminLogsCount');
    if (countEl) {
      countEl.textContent = `共 ${filtered.length} 條日誌紀錄 (最多顯示最近 600 條)`;
    }

    if (filtered.length === 0) {
      viewer.innerHTML = '<div class="panel-placeholder"><span class="placeholder-icon">📜</span><span>沒有找到匹配的日誌紀錄</span></div>';
      return;
    }

    const html = filtered.map(item => {
      const formattedTime = formatTimestampWithTZ(item.timestamp, currentTz);
      const levelClass = item.level || 'INFO';
      const ipStr = item.ip || '127.0.0.1';
      return `<div class="log-entry"><div class="log-meta"><span class="log-time">[${escHtml(formattedTime)}]</span><span class="log-badge ${escHtml(levelClass)}">${escHtml(item.level)}</span><span class="log-tag">[${escHtml(item.tag)}]</span><span class="log-ip" data-ip="${escHtml(ipStr)}" title="點擊以此 IP 篩選">[IP: ${escHtml(ipStr)}]</span></div><div class="log-msg">${escHtml(item.message)}</div></div>`;
    }).join('');

    viewer.innerHTML = html;

    const autoScrollCb = $('adminLogAutoScroll');
    if (!autoScrollCb || autoScrollCb.checked) {
      viewer.scrollTop = viewer.scrollHeight;
    }

    viewer.querySelectorAll('.log-ip').forEach(el => {
      el.addEventListener('click', (e) => {
        const targetIp = e.currentTarget.getAttribute('data-ip');
        if (targetIp && searchInput) {
          searchInput.value = targetIp;
          renderAdminLogs();
        }
      });
    });
  }

  function setupAdminLogControls() {
    const catContainer = $('adminLogCategories');
    if (catContainer && !catContainer._hasControls) {
      catContainer._hasControls = true;
      catContainer.querySelectorAll('.log-cat-btn').forEach(btn => {
        btn.addEventListener('click', (e) => {
          catContainer.querySelectorAll('.log-cat-btn').forEach(b => b.classList.remove('active'));
          e.currentTarget.classList.add('active');
          stateAdminLogCategory = e.currentTarget.getAttribute('data-cat') || 'all';
          renderAdminLogs();
        });
      });
    }

    const downloadBtn = $('adminLogDownloadBtn');
    if (downloadBtn && !downloadBtn._hasDownloadHandler) {
      downloadBtn._hasDownloadHandler = true;
      downloadBtn.addEventListener('click', () => {
        if (!stateAdminLogs || stateAdminLogs.length === 0) {
          showToast('⚠️ 目前無可下載的日誌', 'warning');
          return;
        }
        const tz = getEffectiveTimezone();
        const searchInput = $('adminLogSearchInput');
        const filterText = searchInput ? searchInput.value.trim() : '';
        const logsToExport = filterLogEntries(stateAdminLogs, filterText, stateAdminLogCategory);

        const lines = logsToExport.map(item => {
          const time = formatTimestampWithTZ(item.timestamp, tz);
          return `[${time}] [${item.level || 'INFO'}] [${item.tag || 'SYS'}] [IP: ${item.ip || '127.0.0.1'}] ${item.message}`;
        });

        const blob = new Blob([lines.join('\n')], { type: 'text/plain;charset=utf-8' });
        const url = URL.createObjectURL(blob);
        const a = document.createElement('a');
        a.href = url;
        a.download = `mdWebview-logs-${new Date().toISOString().slice(0, 10)}.log`;
        document.body.appendChild(a);
        a.click();
        document.body.removeChild(a);
        URL.revokeObjectURL(url);
        showToast(`📥 已成功下載 ${logsToExport.length} 條日誌紀錄`, 'success');
      });
    }
  }

  // Analytics Dashboard Logic

  // ── 數據分析：朗讀（TTS）──
  const TTS_MODE_LABELS = { mindmap: '心智圖朗讀', here: '從這裡讀到結尾', section: '朗讀本節（選單）', heading: '標題旁的朗讀本節', toc: '大綱的朗讀本節', sentence: '朗讀本句', top: '從頭朗讀整篇', selection: '選字朗讀', chant: '誦經模式', 'next-doc': '讀完接下一篇（自動）', resume: '繼續上次', listen: '聽經目錄', tap: '點段落朗讀' };
  const TTS_FEATURE_LABELS = { sleep: '睡眠計時', 'continue-next': '開啟「讀完接下一篇」', chant: '誦經模式', offline: '離線下載整篇', 'pin-voice': '固定這部經的音色', panel: '打開播放面板', 'voice-switch': '朗讀中換音色', rate: '調整語速' };
  const TTS_END_LABELS = { finished: '讀完', stopped: '使用者停止', sleep: '睡眠計時停止' };

  function ttsAnalyticsTable(title, rows, unit) {
    const total = rows.reduce((x, r) => x + r[1], 0) || 1;
    const body = rows.length ? rows.map(([label, n], i) => `<tr><td style="text-align:center">${i + 1}</td><td>${escHtml(label)}</td><td style="text-align:right">${n.toLocaleString()}</td><td style="text-align:right">${Math.round(n / total * 100)}%</td></tr>`).join('')
      : '<tr><td colspan="4" class="analytics-empty">尚無資料</td></tr>';
    return `<div class="tts-analytics-block"><h4 class="tts-analytics-sub">${escHtml(title)}</h4><div class="analytics-table-wrapper"><table class="analytics-table"><thead><tr><th style="width:44px;text-align:center">#</th><th>項目</th><th style="width:90px;text-align:right">${escHtml(unit)}</th><th style="width:64px;text-align:right">占比</th></tr></thead><tbody>${body}</tbody></table></div></div>`;
  }

  /**
   * 趨勢圖：朗讀次數（長條）與收聽人數（線），用後台共用的互動圖表畫，
   * 滑過（或手指點按）任一格會顯示那一格的明細，和上面兩張圖一致。
   * 「1 天」傳 hourly（24 格，每小時一格）；其他範圍傳 daily（每天一格）。
   * 這裡只回傳外框，畫圖在 renderTtsAnalyticsTrend（要等外框放進頁面、量得到寬度）。
   */
  function ttsAnalyticsTrend(d) {
    const hourly = Array.isArray(d.hourly);
    const rows = hourly ? d.hourly : (d.daily || []);
    if (!rows.length) return '';
    const since = hourly && d.since ? `<p class="field-hint tts-analytics-since">按小時的紀錄從 ${escHtml(new Date(d.since).toLocaleString())} 開始，之前的時段顯示為 0。</p>` : '';
    return `<div class="analytics-share-chart-box tts-analytics-trend">
      <div class="analytics-share-chart-title">${hourly ? '最近 24 小時（每小時）朗讀次數、收聽人數與收聽時間' : '每日朗讀次數、收聽人數與收聽時間'}</div>
      <div class="analytics-share-chart" id="analyticsTtsTrendChart"></div>
      <p class="field-hint tts-analytics-since">收聽時間看右側刻度：讀者實際播放出聲的時間（暫停、等待生成的時間不算），每格加總所有收聽者。</p>${since}</div>`;
  }

  /** 收聽時間顯示：不到 1 分用秒，否則「1 小時 5 分」。 */
  function fmtTtsListen(ms) {
    return (ms || 0) < 60000 ? `${Math.round((ms || 0) / 1000)} 秒` : fmtTtsDuration(ms);
  }

  function renderTtsAnalyticsTrend(d) {
    const el = $('analyticsTtsTrendChart');
    if (!el) return;
    const hourly = Array.isArray(d.hourly);
    const rows = hourly ? d.hourly : (d.daily || []);
    const fmtListen = fmtTtsListen;
    // 收聽時間畫在右軸（單位與次數不同）。單位依最大的一格決定：
    // 都在 3 小時內用分鐘，否則用小時，右軸不會混用兩種單位。
    const ms = rows.map(r => Math.max(0, Number(r.listenMs) || 0));
    const inHours = Math.max(0, ...ms) >= 3 * 3600000;
    const div = inHours ? 3600000 : 60000;
    const round1 = (v) => Math.round(v * 10) / 10;
    renderInteractiveChart(el, {
      ariaLabel: hourly ? '最近 24 小時每小時朗讀次數、收聽人數與收聽時間' : '每日朗讀次數、收聽人數與收聽時間',
      labels: rows.map(r => hourly ? `${r.day} ${r.hour}` : r.day),
      axisLabels: rows.map(r => hourly ? `${String(r.hour).slice(0, 2)}時` : shareSlotLabel(r.day)),
      zeroText: '這段期間還沒有朗讀紀錄', emptyText: '這段期間還沒有朗讀紀錄', height: 240,
      y2Format: (v) => `${round1(v).toLocaleString()}${inHours ? '時' : '分'}`,
      series: [
        { name: '朗讀次數', tone: 'accent', type: 'bar', values: rows.map(r => r.starts) },
        { name: hourly ? '收聽人數（當天首次）' : '收聽人數', tone: 'cyan', values: rows.map(r => r.listeners) },
        { name: `收聽時間（右軸・${inHours ? '小時' : '分鐘'}）`, tone: 'success', axis: 'right', dashed: true,
          values: ms.map(m => m / div), format: (v) => fmtListen(v * div) }
      ],
      // 提示框多列幾項明細：播放句數、收聽時間、快取命中、新生成與失敗
      tooltipExtra: (i) => {
        const r = rows[i] || {};
        const look = (r.hits || 0) + (r.misses || 0);
        const out = [['播放句數', (r.sentences || 0).toLocaleString()]];
        if (r.listeners && r.listenMs) out.push([hourly ? '每位（當天首次）平均收聽' : '每位平均收聽', fmtListen(r.listenMs / r.listeners)]);
        if (look) out.push(['快取命中', `${Math.round((r.hits || 0) / look * 100)}%（${(r.hits || 0).toLocaleString()}／${look.toLocaleString()}）`]);
        if (r.generated) out.push(['新生成', `${r.generated.toLocaleString()} 句・平均 ${((r.genMs || 0) / r.generated / 1000).toFixed(1)} 秒`]);
        if (r.failed) out.push(['生成失敗', `${r.failed.toLocaleString()} 句`]);
        return out;
      }
    });
  }

  async function loadTtsAnalytics() {
    const box = $('analyticsTts'); const body = $('analyticsTtsBody');
    if (!box || !body) return;
    let d;
    try {
      const res = await fetch(`/api/admin/tts/analytics?range=${encodeURIComponent(getAnalyticsRange())}&tz=${encodeURIComponent(getEffectiveTimezone())}`);
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      d = await res.json();
    } catch (_) { box.hidden = true; return; }
    if (!d.available && !d.enabled) { box.hidden = true; return; }
    box.hidden = false;
    if (!d.available) { body.innerHTML = '<p class="field-hint">朗讀快取還沒建立，暫無統計。</p>'; return; }
    const t = d.totals || {};
    const lookups = (t.hits || 0) + (t.misses || 0);
    const ends = d.kinds.end || {};
    const endTotal = Object.values(ends).reduce((x, n) => x + n, 0);
    // 平均每單位時間收聽：除以期間的格數（1 天＝24 小時；其他＝天數）
    const hourly = Array.isArray(d.hourly);
    const slots = hourly ? d.hourly.length : (Array.isArray(d.daily) ? d.daily.length : 0);
    const cards = [
      ['▶️', (t.starts || 0).toLocaleString(), '朗讀次數'],
      ['👥', (t.listeners || 0).toLocaleString(), '收聽人數（每日去重加總）'],
      ['⏱️', fmtTtsListen(t.listenMs), '收聽時間'],
      ...(slots ? [['⌛', fmtTtsListen((t.listenMs || 0) / slots), hourly ? '平均每小時收聽時間' : '平均每日收聽時間']] : []),
      ['💬', (t.sentences || 0).toLocaleString(), '播放句數'],
      ['🎯', lookups ? `${Math.round(t.hits / lookups * 100)}%` : '—', '快取命中率'],
      ['⚙️', t.generated ? `${(t.genMs / t.generated / 1000).toFixed(1)} 秒` : '—', `平均生成時間（${(t.generated || 0).toLocaleString()} 句）`],
      ['⚠️', (t.failed || 0).toLocaleString(), '生成失敗'],
      ['✅', endTotal ? `${Math.round((ends.finished || 0) / endTotal * 100)}%` : '—', '讀完率（讀完／結束）']
    ];
    const vname = new Map((d.voices || []).map(v => [v.id, v.name || v.voice]));
    const sortRows = (obj, label) => Object.entries(obj || {}).sort((a, b) => b[1] - a[1]).map(([k, n]) => [label(k), n]);
    const docs = sortRows(d.kinds.doc, k => k.replace(/(?:\.md|\.page\.html)$/i, '')).slice(0, 20);
    body.innerHTML = `<div class="analytics-cards-grid tts-analytics-cards">${cards.map(([i, v, l]) => `<div class="analytics-card"><div class="analytics-card-icon" aria-hidden="true">${i}</div><div class="analytics-card-content"><div class="analytics-card-value">${escHtml(v)}</div><div class="analytics-card-label">${escHtml(l)}</div></div></div>`).join('')}</div>
      ${ttsAnalyticsTrend(d)}
      <div class="tts-analytics-grid">
        ${ttsAnalyticsTable('啟動方式', sortRows(d.kinds.mode, k => TTS_MODE_LABELS[k] || k), '次')}
        ${ttsAnalyticsTable('音色（開始朗讀時）', sortRows(d.kinds.voice, k => vname.get(k) || `（已移除 ${k}）`), '次')}
        ${ttsAnalyticsTable('功能使用', sortRows(d.kinds.feature, k => TTS_FEATURE_LABELS[k] || k), '次')}
        ${ttsAnalyticsTable('結束方式', sortRows(ends, k => TTS_END_LABELS[k] || k), '次')}
      </div>
      ${ttsAnalyticsTable('熱門朗讀文件 Top 20', docs, '次')}`;
    renderTtsAnalyticsTrend(d);
  }

  async function loadAdminAnalytics() {
    const tableBody = $('analyticsTopFilesTable');
    if (tableBody) {
      tableBody.innerHTML = '<tr><td colspan="5" class="analytics-empty">載入數據中…</td></tr>';
    }
    try {
      const headers = {};
      const tz = getEffectiveTimezone();
      const res = await fetch(`/api/admin/analytics?range=${getAnalyticsRange()}&tz=${encodeURIComponent(tz)}`, { headers });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const data = await res.json();
      renderAdminAnalytics(data);
      loadTtsAnalytics();
    } catch (err) {
      if (tableBody) {
        tableBody.innerHTML = `<tr><td colspan="5" class="analytics-empty">⚠️ 載入失敗: ${escHtml(err.message)}</td></tr>`;
      }
    }
  }

  function renderAdminAnalytics(data) {
    if (!data) return;
    const tz = getEffectiveTimezone();

    const totalViewsEl = $('analyticsTotalViews');
    const uniqueIpsEl = $('analyticsUniqueIps');
    const activeFilesEl = $('analyticsActiveFiles');
    const totalSearchesEl = $('analyticsTotalSearches');

    if (totalViewsEl) totalViewsEl.textContent = (data.summary?.totalViews || 0).toLocaleString();
    if (uniqueIpsEl) uniqueIpsEl.textContent = (data.summary?.uniqueIps || 0).toLocaleString();
    if (activeFilesEl) activeFilesEl.textContent = (data.summary?.activeFiles || 0).toLocaleString();
    if (totalSearchesEl) totalSearchesEl.textContent = (data.summary?.totalSearches || 0).toLocaleString();
    const avgViewsEl = $('analyticsAvgViewsPerDoc');
    if (avgViewsEl) {
      const views = data.summary?.totalViews || 0;
      const files = data.summary?.activeFiles || 0;
      avgViewsEl.textContent = files > 0 ? (views / files).toFixed(1) : '0';
    }
    const dictSearchesEl = $('analyticsDictSearches');
    const dictLookupsEl = $('analyticsDictLookups');
    if (dictSearchesEl) dictSearchesEl.textContent = (data.summary?.dictSearches || 0).toLocaleString();
    if (dictLookupsEl) dictLookupsEl.textContent = (data.summary?.dictLookups || 0).toLocaleString();

    // SVG Visualizations
    renderAnalyticsTrendChart(data.dailyTrend || []);

    const topFilesTable = $('analyticsTopFilesTable');
    if (topFilesTable) {
      if (!data.topFiles || data.topFiles.length === 0) {
        topFilesTable.innerHTML = '<tr><td colspan="5" class="analytics-empty">尚無瀏覽紀錄數據</td></tr>';
      } else {
        topFilesTable.innerHTML = data.topFiles.map((file, idx) => {
          const formattedTime = formatTimestampWithTZ(file.lastAccess, tz);
          const fileUrl = `/?file=${encodeURIComponent(file.path)}`;
          return `<tr>
            <td style="text-align: center; font-weight: 600;">${idx + 1}</td>
            <td>
              <div style="display: flex; align-items: center; justify-content: space-between; gap: 8px;">
                <a href="#" class="analytics-file-link" data-path="${escHtml(file.path)}" title="${escHtml(file.path)}" style="color: var(--accent); font-weight: 600; text-decoration: none;">${escHtml(file.fileName)}</a>
                <a href="${escHtml(fileUrl)}" target="_blank" class="table-action-link" title="在新分頁開啟閱讀此經文">📖 檢視 ↗</a>
              </div>
            </td>
            <td style="text-align: right; font-weight: 700; color: var(--link-color);">${file.views.toLocaleString()}</td>
            <td style="text-align: right; font-weight: 600;">${file.uniqueIps.toLocaleString()}</td>
            <td style="color: var(--text-secondary); font-size: 12px;">${escHtml(formattedTime)}</td>
          </tr>`;
        }).join('');

        topFilesTable.querySelectorAll('.analytics-file-link').forEach(link => {
          link.addEventListener('click', (e) => {
            e.preventDefault();
            const filePath = e.currentTarget.getAttribute('data-path');
            if (filePath) {
              closeAdminModal();
              openFile(filePath);
            }
          });
        });
      }
    }

    const topSearchesTable = $('analyticsTopSearchesTable');
    if (topSearchesTable) {
      if (!data.topSearches || data.topSearches.length === 0) {
        topSearchesTable.innerHTML = '<tr><td colspan="4" class="analytics-empty">尚無搜尋紀錄</td></tr>';
      } else {
        topSearchesTable.innerHTML = data.topSearches.map((item, idx) => `<tr>
          <td style="text-align: center; font-weight: 600;">${idx + 1}</td>
          <td style="font-weight: 600;">${escHtml(item.query)}</td>
          <td style="text-align: right; font-weight: 700; color: var(--accent);">${item.count.toLocaleString()}</td>
          <td style="text-align: center;">
            <button type="button" class="table-action-link analytics-replay-search" data-query="${escHtml(item.query)}" title="以這個關鍵字重新搜尋，重現使用者的搜尋結果">🔍 檢視</button>
          </td>
        </tr>`).join('');

        topSearchesTable.querySelectorAll('.analytics-replay-search').forEach(btn => {
          btn.addEventListener('click', (e) => {
            const q = e.currentTarget.getAttribute('data-query');
            if (!q) return;
            closeAdminModal();
            activateSearchPanel(q);
          });
        });
      }
    }

    const topLookupsTable = $('analyticsTopLookupsTable');
    if (topLookupsTable) {
      if (!data.topLookups || data.topLookups.length === 0) {
        topLookupsTable.innerHTML = '<tr><td colspan="6" class="analytics-empty">尚無辭典查閱紀錄</td></tr>';
      } else {
        topLookupsTable.innerHTML = data.topLookups.map((item, idx) => {
          const formattedTime = formatTimestampWithTZ(item.lastLookup, tz);
          return `<tr>
            <td style="text-align: center; font-weight: 600;">${idx + 1}</td>
            <td style="font-weight: 600;">${escHtml(item.headword)}</td>
            <td style="color: var(--text-secondary);">${escHtml(item.fileName)}</td>
            <td style="text-align: right; font-weight: 700; color: var(--link-color);">${item.count.toLocaleString()}</td>
            <td style="color: var(--text-secondary); font-size: calc(12.5px * var(--ui-font-scale, 1));">${escHtml(formattedTime)}</td>
            <td style="text-align: center;">
              <button type="button" class="table-action-link analytics-replay-lookup" data-headword="${escHtml(item.headword)}" title="在辭典側欄重新查詢這個詞條，重現使用者的查閱結果">📖 檢視</button>
            </td>
          </tr>`;
        }).join('');

        topLookupsTable.querySelectorAll('.analytics-replay-lookup').forEach(btn => {
          btn.addEventListener('click', (e) => {
            const hw = e.currentTarget.getAttribute('data-headword');
            if (!hw) return;
            closeAdminModal();
            toggleDictSidebar(true);
            const input = $('dictSearchInput');
            if (input) input.value = hw;
            runDictSearch(hw);
          });
        });
      }
    }

    const topDictSearchesTable = $('analyticsTopDictSearchesTable');
    if (topDictSearchesTable) {
      if (!data.topDictSearches || data.topDictSearches.length === 0) {
        topDictSearchesTable.innerHTML = '<tr><td colspan="4" class="analytics-empty">尚無辭典搜尋紀錄</td></tr>';
      } else {
        topDictSearchesTable.innerHTML = data.topDictSearches.map((item, idx) => `<tr>
          <td style="text-align: center; font-weight: 600;">${idx + 1}</td>
          <td style="font-weight: 600;">${escHtml(item.query)}</td>
          <td style="text-align: right; font-weight: 700; color: var(--accent);">${item.count.toLocaleString()}</td>
          <td style="text-align: center;">
            <button type="button" class="table-action-link analytics-replay-dictsearch" data-query="${escHtml(item.query)}" title="在辭典側欄重新搜尋這個關鍵字，重現使用者的搜尋結果">📖 檢視</button>
          </td>
        </tr>`).join('');

        topDictSearchesTable.querySelectorAll('.analytics-replay-dictsearch').forEach(btn => {
          btn.addEventListener('click', (e) => {
            const q = e.currentTarget.getAttribute('data-query');
            if (!q) return;
            closeAdminModal();
            toggleDictSidebar(true);
            const input = $('dictSearchInput');
            if (input) input.value = q;
            runDictSearch(q);
          });
        });
      }
    }

    renderAnalyticsShareCard(data.shareCard);

    const topIpsTable = $('analyticsTopIpsTable');
    if (topIpsTable) {
      if (!data.ipDistribution || data.ipDistribution.length === 0) {
        topIpsTable.innerHTML = '<tr><td colspan="3" class="analytics-empty">尚無 IP 紀錄</td></tr>';
      } else {
        topIpsTable.innerHTML = data.ipDistribution.map((item, idx) => `<tr>
          <td style="text-align: center; font-weight: 600;">${idx + 1}</td>
          <td><span class="log-ip">${escHtml(item.ip)}</span></td>
          <td style="text-align: right; font-weight: 700; color: var(--link-color);">${item.requests.toLocaleString()}</td>
        </tr>`).join('');
      }
    }

    applyAnalyticsTableFilter();
  }

  /** 早安圖圖表：同樣用共用互動圖表（renderInteractiveChart）畫。 */
  function renderShareChart(chartId, opts) {
    renderInteractiveChart($(chartId), opts);
  }

  /** 時間格標籤：日 = MM/DD，1 天範圍的小時 = HH 時。 */
  function shareSlotLabel(key) {
    const k = String(key || '');
    const h = k.match(/ (\d{2}):00$/);
    if (h) return `${h[1]}時`;
    const d = k.match(/^\d{4}-(\d{2})-(\d{2})/);
    return d ? `${+d[1]}/${+d[2]}` : k;
  }

  function renderShareCharts(sc) {
    const trend = (sc && sc.trend) || [];
    const labels = trend.map(r => String(r.date || ''));
    const axisLabels = trend.map(r => shareSlotLabel(r.date));
    const zeroText = '這段期間還沒有資料';
    renderShareChart('analyticsShareTrendChart', {
      ariaLabel: '早安圖：打開面板、分享出去與從連結進站', labels, axisLabels, zeroText,
      emptyText: '這段期間還沒有資料', height: 230,
      series: [
        { name: '分享出去', tone: 'accent', area: true, values: trend.map(r => r.sends) },
        { name: '從分享連結進站', tone: 'cyan', values: trend.map(r => r.visit) },
        { name: '打開分享面板', tone: 'muted', dashed: true, values: trend.map(r => r.open) }
      ]
    });
    renderShareChart('analyticsShareMethodsChart', {
      ariaLabel: '早安圖分享方式', labels, axisLabels, zeroText, stacked: true,
      emptyText: '這段期間還沒有資料', height: 210,
      series: [
        { name: '傳到 LINE', tone: 'success', type: 'bar', values: trend.map(r => (r.line || 0) + (r.lineFile || 0) + (r.lineLink || 0) + (r.lineManual || 0)) },
        { name: '存圖片', tone: 'cyan', type: 'bar', values: trend.map(r => r.save) },
        { name: '複製圖片', tone: 'violet', type: 'bar', values: trend.map(r => r.copyImage) },
        { name: '複製連結', tone: 'amber', type: 'bar', values: trend.map(r => r.copyLink) }
      ]
    });
    const hours = sc && Array.isArray(sc.hours) ? sc.hours : null;
    const box = $('analyticsShareHoursChart');
    if (box) box.closest('.analytics-share-chart-box').hidden = !hours;
    if (hours) {
      renderShareChart('analyticsShareHoursChart', {
        ariaLabel: '早安圖幾點打開與分享', zeroText, height: 210,
        labels: hours.map(h => `${h.hour} 時`),
        axisLabels: hours.map(h => String(h.hour)),
        series: [
          { name: '打開分享面板', tone: 'muted', type: 'bar', values: hours.map(h => h.open) },
          { name: '分享出去', tone: 'accent', type: 'bar', values: hours.map(h => h.sends) }
        ]
      });
    }
  }

  /** 後台流量統計的「🌅 早安圖分享」區塊（資料來自 /api/admin/analytics 的 shareCard）。 */
  function renderAnalyticsShareCard(sc) {
    const section = $('analyticsShareCardSection');
    if (!section) return;
    const ev = (sc && sc.events) || {};
    const n = v => (Number(v) || 0).toLocaleString();
    const setText = (id, text) => { const el = $(id); if (el) el.textContent = text; };
    setText('analyticsShareOpens', n(ev.open));
    setText('analyticsShareSends', n(sc && sc.sends));
    setText('analyticsShareSendsLabel', sc && sc.sendRate !== null && sc.sendRate !== undefined ? `分享出去 · 佔打開 ${sc.sendRate}%` : '分享出去');
    setText('analyticsShareVisits', n(ev.visit));
    setText('analyticsShareOg', n(ev.og));
    setText('analyticsShareErrors', n(ev.error));
    renderShareCharts(sc);

    const fill = (id, rows, cols, emptyText, rowHtml) => {
      const tb = $(id);
      if (!tb) return;
      tb.innerHTML = rows && rows.length
        ? rows.map(rowHtml).join('')
        : `<tr><td colspan="${cols}" class="analytics-empty">${emptyText}</td></tr>`;
    };
    const names = (window.ShareCard && window.ShareCard.LAYOUT_NAMES) || {};
    const actions = ((sc && sc.actions) || []).filter(a => a.count > 0);
    fill('analyticsShareActionsTable', actions, 2, '尚無早安圖紀錄', a => {
      const errs = a.ev === 'error' && sc.errors && sc.errors.length
        ? `<div class="analytics-share-verse-src">${sc.errors.map(e => `${escHtml(e.label)} ${n(e.count)}`).join('、')}</div>`
        : '';
      return `<tr><td>${escHtml(a.label)}${errs}</td><td style="text-align: right; font-weight: 700; color: var(--accent);">${n(a.count)}</td></tr>`;
    });
    fill('analyticsShareLayoutsTable', sc && sc.layouts, 2, '尚無分享紀錄', l => `<tr>
      <td><b>${escHtml(l.layout)}</b> ${escHtml(names[l.layout] || '')}</td>
      <td style="text-align: right; font-weight: 700; color: var(--accent);">${n(l.count)}</td></tr>`);
    fill('analyticsShareVersesTable', sc && sc.verses, 3, '尚無分享紀錄', (v, i) => `<tr>
      <td style="text-align: center; font-weight: 600;">${i + 1}</td>
      <td>${v.text ? escHtml(v.text) : `<span class="analytics-share-verse-src">（已不在經句清單）${escHtml(v.id)}</span>`}${v.source ? `<div class="analytics-share-verse-src">${escHtml(v.source)}</div>` : ''}</td>
      <td style="text-align: right; font-weight: 700; color: var(--accent);">${n(v.count)}</td></tr>`);
    fill('analyticsSharePicsTable', sc && sc.pics, 3, '尚無分享紀錄', (p, i) => `<tr>
      <td style="text-align: center; font-weight: 600;">${i + 1}</td>
      <td style="word-break: break-all;"><a href="/api/pic-card?p=${encodeURIComponent(p.pic)}" target="_blank" rel="noopener" class="table-action-link" title="在新分頁看這張背景圖">${escHtml(p.pic)} ↗</a></td>
      <td style="text-align: right; font-weight: 700; color: var(--accent);">${n(p.count)}</td></tr>`);
    const qe = (sc && sc.quoteEvents) || {};
    setText('analyticsShareQuoteSummary', qe.open || (sc && sc.quoteSends)
      ? `· 打開 ${n(qe.open)} 次、分享出去 ${n(sc.quoteSends)} 次（含在上面總數）` : '');
    const sendsById = new Map(((sc && sc.quotes) || []).map(q => [q.id, q.count]));
    loadAdminShareQuotes(sendsById);
  }

  /** 後台：讀者選字製作的選句（最新 50 筆），可隱藏（隱藏後圖片與連結預覽失效）。 */
  async function loadAdminShareQuotes(sendsById) {
    const tb = $('analyticsShareQuotesTable');
    if (!tb) return;
    if (sendsById) tb._sends = sendsById;
    const sends = tb._sends || new Map();
    const r = await accountApi('/api/admin/share-quotes');
    const items = (r.ok && r.data && r.data.items) || [];
    if (!items.length) {
      tb.innerHTML = `<tr><td colspan="3" class="analytics-empty">${r.ok ? '還沒有讀者製作' : '無法讀取'}</td></tr>`;
      return;
    }
    const n = v => (Number(v) || 0).toLocaleString();
    tb.innerHTML = items.map(q => {
      const href = `/?file=${encodeURIComponent(q.path)}${q.line ? `&line=${q.line}` : ''}`;
      const when = q.createdAt ? new Date(q.createdAt).toLocaleString() : '';
      return `<tr class="${q.hidden ? 'is-hidden-quote' : ''}">
        <td>${escHtml(q.text)}<div class="analytics-share-verse-src"><a href="${escHtml(href)}" target="_blank" rel="noopener" class="table-action-link">《${escHtml(q.source || q.path)}》${q.line ? ` 第 ${q.line} 行` : ''} ↗</a> · ${escHtml(q.user || '（帳號已刪除）')} · ${escHtml(when)}${q.hidden ? ' · <b>已隱藏</b>' : ''}</div></td>
        <td style="text-align: right; font-weight: 700; color: var(--accent);">${n(sends.get(q.id))}</td>
        <td style="text-align: center;"><button type="button" class="modal-btn secondary-btn small-btn" data-quote-hide="${escHtml(q.id)}" data-hidden="${q.hidden ? '1' : ''}">${q.hidden ? '恢復' : '隱藏'}</button></td></tr>`;
    }).join('');
    if (!tb._hasHideHandler) {
      tb._hasHideHandler = true;
      tb.addEventListener('click', async e => {
        const b = e.target.closest('[data-quote-hide]');
        if (!b) return;
        b.disabled = true;
        const hide = !b.dataset.hidden;
        const res = await accountApi('/api/admin/share-quotes/hide', { method: 'POST', body: { id: b.dataset.quoteHide, hidden: hide } });
        if (res.ok) showToast(hide ? '已隱藏，這張早安圖的圖片與連結預覽不再顯示' : '已恢復', 'success');
        else showToast(res.data.error || '操作失敗', 'error');
        loadAdminShareQuotes();
      });
    }
  }

  function setupAnalyticsTableFilter() {
    const input = $('analyticsTableFilterInput');
    if (!input || input._hasFilterHandler) return;
    input._hasFilterHandler = true;

    input.addEventListener('input', () => {
      applyAnalyticsTableFilter();
    });
  }

  function applyAnalyticsTableFilter() {
    const input = $('analyticsTableFilterInput');
    if (!input) return;
    const q = input.value.trim().toLowerCase();
    const tables = [
      $('analyticsTopFilesTable'),
      $('analyticsTopSearchesTable'),
      $('analyticsTopLookupsTable'),
      $('analyticsTopDictSearchesTable'),
      $('analyticsTopIpsTable')
    ];

    tables.forEach(tbody => {
      if (!tbody) return;
      const rows = tbody.querySelectorAll('tr');
      rows.forEach(tr => {
        if (tr.querySelector('.analytics-empty')) return;
        const text = tr.textContent.toLowerCase();
        tr.style.display = (!q || text.includes(q)) ? '' : 'none';
      });
    });
  }

    return { fetchAdminLogs, formatTimestampWithTZ, getEffectiveTimezone, hasAdminLogs, loadAdminAnalytics, renderAdminLogs, setupAdminLogControls, setupAnalyticsTableFilter, shareSlotLabel };
  }

  const api = { create };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.MdwAdminAnalytics = api;
})(typeof window !== 'undefined' ? window : globalThis);
