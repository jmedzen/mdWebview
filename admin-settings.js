/* ================================================================
   mdWebview — 後台：設定表單（文章挑選、分享預覽、Sitemap、推薦清單、分享卡、每日一句）（admin-settings.js）

   原 app.js §21.6 中段：文章挑選器、OG 分享預覽、Sitemap 動作、推薦清單設定、
   分享卡圖庫與狀態、每日一句。
   拆檔規則見 ARCHITECTURE.md §0.1.1。需要的 app.js 工具由 app.js 第一次用到時
   以 create(host) 傳進來（host 列在下方 const {...} = host）。
   ================================================================ */
(function (root) {
  'use strict';

  function create(host) {
    const { ADMIN_LIGHT_LABEL, closeAdminModal, escHtml, fetchSeoStats, fetchSuggestList, formatBytes, formatSitemapDateTime, getLastAdminSettings, markAdminSaved, refreshAdminSaveBar, rememberAdminField, setAdminPageLight, setLastAdminSettings, setupAdminSeoEvents, showToast, state } = host;
    const $ = (id) => document.getElementById(id);
    const $$ = (sel, r) => (r || document).querySelectorAll(sel);

  function getFlattenedMarkdownFiles() {
    const result = [];
    if (!state.treeData) return result;
    (function walk(list) {
      if (!Array.isArray(list)) return;
      for (const n of list) {
        if (n.type === 'file' && n.path && n.path.toLowerCase().endsWith('.md')) {
          result.push({ name: n.name, path: n.path });
        }
        if (n.children) walk(n.children);
      }
    })(state.treeData);
    return result;
  }

  function setupArticlePicker() {
    const searchInput = $('suggestArticleSearchInput');
    const clearBtn = $('suggestArticleClearBtn');
    const dropdown = $('suggestArticleDropdown');
    const adminTextarea = $('suggestAdminList');

    if (!searchInput || !dropdown || !adminTextarea || searchInput._hasPickerHandler) return;
    searchInput._hasPickerHandler = true;

    function closeDropdown() {
      dropdown.style.display = 'none';
      dropdown.innerHTML = '';
    }

    searchInput.addEventListener('input', () => {
      const q = searchInput.value.trim().toLowerCase();
      if (!q) {
        if (clearBtn) clearBtn.style.display = 'none';
        closeDropdown();
        return;
      }
      if (clearBtn) clearBtn.style.display = 'block';

      const allFiles = getFlattenedMarkdownFiles();
      const matched = [];
      for (const file of allFiles) {
        if (file.name.toLowerCase().includes(q) || file.path.toLowerCase().includes(q)) {
          matched.push(file);
          if (matched.length >= 25) break;
        }
      }

      if (matched.length === 0) {
        dropdown.innerHTML = '<div class="article-picker-item" style="color: var(--text-muted); cursor: default;">未找到符合的經文</div>';
        dropdown.style.display = 'block';
        return;
      }

      dropdown.innerHTML = matched.map(f => `
        <div class="article-picker-item" data-path="${escHtml(f.path)}">
          <span style="font-weight: 500;">${escHtml(f.name)}</span>
          <span class="article-picker-item-path">${escHtml(f.path)}</span>
        </div>
      `).join('');
      dropdown.style.display = 'block';

      dropdown.querySelectorAll('.article-picker-item').forEach(item => {
        item.addEventListener('click', () => {
          const filePath = item.getAttribute('data-path');
          if (!filePath) return;
          const currentLines = adminTextarea.value.split('\n').map(l => l.trim()).filter(Boolean);
          if (!currentLines.includes(filePath)) {
            rememberAdminField(adminTextarea);
            currentLines.push(filePath);
            adminTextarea.value = currentLines.join('\n');
            refreshAdminSaveBar();
            showToast(`➕ 已加入「${filePath}」至推薦清單`, 'info');
          } else {
            showToast(`「${filePath}」已在推薦清單中`, 'info');
          }
          searchInput.value = '';
          if (clearBtn) clearBtn.style.display = 'none';
          closeDropdown();
        });
      });
    });

    if (clearBtn) {
      clearBtn.addEventListener('click', () => {
        searchInput.value = '';
        clearBtn.style.display = 'none';
        closeDropdown();
      });
    }

    document.addEventListener('click', (e) => {
      if (!searchInput.contains(e.target) && !dropdown.contains(e.target)) {
        closeDropdown();
      }
    });
  }

  function updateOgLivePreview() {
    const card = $('ogLivePreviewCard');
    if (!card) return;

    const siteName = ($('settingsSiteName') ? $('settingsSiteName').value.trim() : state.siteName) || 'mdWebview';
    const desc = ($('seoSiteDescription') ? $('seoSiteDescription').value.trim() : '') || '佛典經論電子書閱讀器與辭典查詢系統';
    const ogImg = ($('seoOgImage') ? $('seoOgImage').value.trim() : '') || '/og-preview.png';
    let siteUrl = ($('settingsSiteUrl') ? $('settingsSiteUrl').value.trim() : '') || window.location.origin;

    let domain = 'mbt.mahabodhi.co';
    try {
      const u = new URL(siteUrl.startsWith('http') ? siteUrl : `https://${siteUrl}`);
      domain = u.hostname;
    } catch (_) {
      domain = window.location.hostname || 'mbt.mahabodhi.co';
    }

    const domainEl = $('ogPreviewDomain');
    const titleEl = $('ogPreviewTitle');
    const descEl = $('ogPreviewDesc');
    const imgEl = $('ogPreviewImg');

    if (domainEl) domainEl.textContent = domain;
    if (titleEl) titleEl.textContent = `${siteName} — 佛典經論閱讀器`;
    if (descEl) descEl.textContent = desc;
    if (imgEl) {
      imgEl.src = ogImg || '/og-preview.png';
      imgEl.onerror = () => { imgEl.src = '/icon-512.png'; };
    }
  }

  function setupSeoSitemapActions() {
    const btnRebuild = $('btnRebuildSitemap');
    const btnPing = $('btnPingSearchEngines');
    const resultMsg = $('seoRebuildResultMsg');

    if (btnRebuild && !btnRebuild._hasRebuildHandler) {
      btnRebuild._hasRebuildHandler = true;
      btnRebuild.addEventListener('click', async () => {
        const origText = btnRebuild.textContent;
        btnRebuild.disabled = true;
        btnRebuild.textContent = '🔄 生成中…';
        if (resultMsg) {
          resultMsg.className = 'form-hint';
          resultMsg.innerHTML = '<span style="opacity: 0.7;">正在掃描經文庫並建置最新 Sitemap XML…</span>';
          resultMsg.style.display = 'block';
        }

        try {
          const res = await fetch('/api/admin/rebuild-sitemap', {
            method: 'POST',
            headers: {}
          });
          const data = await res.json();
          if (!res.ok) throw new Error(data.error || '生成失敗');

          if (resultMsg) {
            const formattedTime = formatSitemapDateTime(data.sitemapBuiltAt || Date.now());
            resultMsg.className = 'form-success-text';
            resultMsg.innerHTML = `✅ <b>Sitemap 重建完成</b>：共包含 <b>${data.totalUrls}</b> 個經文網址，耗時 <b>${data.durationMs}ms</b>。<br>建立時間：<b>${formattedTime}</b> | <a href="${data.sitemapUrl}" target="_blank" style="color: var(--accent);">檢視 Sitemap ↗</a>`;
          }
          showToast(`✅ Sitemap 已成功重新生成 (${data.totalUrls} 筆)`, 'success');
          await fetchSeoStats();
        } catch (err) {
          if (resultMsg) {
            resultMsg.className = 'form-error-text';
            resultMsg.textContent = '❌ ' + err.message;
          }
          showToast('❌ Sitemap 重建失敗：' + err.message, 'error');
        } finally {
          btnRebuild.disabled = false;
          btnRebuild.textContent = origText;
        }
      });
    }

    if (btnPing && !btnPing._hasPingHandler) {
      btnPing._hasPingHandler = true;
      btnPing.addEventListener('click', () => {
        const baseUrl = ($('settingsSiteUrl') ? $('settingsSiteUrl').value.trim() : '') || window.location.origin;
        const sitemapUrl = `${baseUrl}/sitemap.xml`;
        const googlePingUrl = `https://www.google.com/ping?sitemap=${encodeURIComponent(sitemapUrl)}`;
        const bingPingUrl = `https://www.bing.com/ping?sitemap=${encodeURIComponent(sitemapUrl)}`;

        window.open(googlePingUrl, '_blank');
        window.open(bingPingUrl, '_blank');

        if (resultMsg) {
          resultMsg.className = 'form-success-text';
          resultMsg.innerHTML = `📡 已在新分頁中向 Google 與 Bing 發送 Sitemap 爬取通知 (${escHtml(sitemapUrl)})`;
          resultMsg.style.display = 'block';
        }
        showToast('📡 已向 Google 與 Bing 發送 Sitemap 爬取通知', 'info');
      });
    }
  }

  let _suggestFormEventsSetup = false;
  function setupSuggestFormEvents() {
    if (_suggestFormEventsSetup) return;
    _suggestFormEventsSetup = true;

    const selectAllBtn = $('suggestDictSelectAllBtn');
    const selectNoneBtn = $('suggestDictSelectNoneBtn');
    if (selectAllBtn) {
      selectAllBtn.addEventListener('click', () => {
        const cbs = document.querySelectorAll('.suggest-dict-cb');
        cbs.forEach(cb => { cb.checked = true; });
      });
    }
    if (selectNoneBtn) {
      selectNoneBtn.addEventListener('click', () => {
        const cbs = document.querySelectorAll('.suggest-dict-cb');
        cbs.forEach(cb => { cb.checked = false; });
      });
    }

    const cancelBtn = $('suggestCancelBtn');
    if (cancelBtn && !cancelBtn._hasCancelHandler) {
      cancelBtn._hasCancelHandler = true;
      cancelBtn.addEventListener('click', () => {
        closeAdminModal();
      });
    }


    const form = $('adminSuggestForm');
    if (!form) return;

    form.addEventListener('submit', async (e) => {
      e.preventDefault();
      const errorEl = $('suggestErrorMsg');
      const successEl = $('suggestSuccessMsg');
      if (errorEl) errorEl.style.display = 'none';
      if (successEl) successEl.style.display = 'none';

      const adminListRaw = ($('suggestAdminList') || {}).value || '';
      const blackListRaw = ($('suggestBlackList') || {}).value || '';
      const adminPickCountRaw = ($('suggestAdminPickCount') || {}).value;
      const hotPickCountRaw = ($('suggestHotPickCount') || {}).value;
      const dailyWordCountRaw = ($('suggestDailyWordCount') || {}).value;
      const dailyWordRotateHourRaw = ($('suggestDailyWordRotateHour') || {}).value;

      const parsedAdminPick = parseInt(adminPickCountRaw, 10);
      const adminPickCount = Number.isFinite(parsedAdminPick) ? Math.max(0, Math.min(20, parsedAdminPick)) : 3;

      const parsedHotPick = parseInt(hotPickCountRaw, 10);
      const hotPickCount = Number.isFinite(parsedHotPick) ? Math.max(0, Math.min(20, parsedHotPick)) : 5;

      const parsedDailyCount = parseInt(dailyWordCountRaw, 10);
      const dailyWordCount = Number.isFinite(parsedDailyCount) ? Math.max(0, Math.min(20, parsedDailyCount)) : 3;

      const parsedDailyRotate = parseInt(dailyWordRotateHourRaw, 10);
      const dailyWordRotateHour = Number.isFinite(parsedDailyRotate) ? Math.max(1, Math.min(168, parsedDailyRotate)) : 12;

      const enabled = !!(($('suggestEnabled') || {}).checked);
      // 每日經文原樣送出（一行一句），由伺服器 lib/home.js parseVerses 解析與限長
      const dailyVerses = ($('suggestDailyVerses') || {}).value || '';
      const parsedVerseRotate = parseInt(($('suggestDailyVerseRotateHours') || {}).value, 10);
      const dailyVerseRotateHours = Number.isFinite(parsedVerseRotate) ? Math.max(1, Math.min(168, parsedVerseRotate)) : 6;
      // 入門次第原樣送出，由伺服器 lib/reading-paths.js parse 解析與限長
      const readingPathsText = ($('suggestReadingPaths') || {}).value;

      // Collect checked dictionaries
      const checkedDicts = [];
      const cbs = document.querySelectorAll('.suggest-dict-cb:checked');
      cbs.forEach(cb => { if (cb.value) checkedDicts.push(cb.value); });

      // Parse textarea lines
      const adminList = adminListRaw.split('\n').map(l => l.trim()).filter(Boolean);
      const blackList = blackListRaw.split('\n').map(l => l.trim()).filter(Boolean);

      try {
        // Fetch current settings to preserve other fields
        const getRes = await fetch('/api/admin/settings', {
          headers: {}
        });
        if (!getRes.ok) throw new Error('Unable to load settings');
        const current = await getRes.json();
        const s = current.settings || {};

        const res = await fetch('/api/admin/settings', {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json'
          },
          body: JSON.stringify({
            settings: {
              suggestList: {
                adminList,
                adminPickCount,
                blackList,
                hotPickCount,
                dailyWordCount,
                dailyWordDicts: checkedDicts,
                dailyWordRotateHour,
                dailyVerses,
                dailyVerseRotateHours,
                ...(readingPathsText !== undefined ? { readingPaths: readingPathsText } : {}),
                enabled
              }
            }
          })
        });
        const data = await res.json();
        if (!res.ok) throw new Error(data.error || '儲存失敗');

        setLastAdminSettings(data.settings || null);
        markAdminSaved('suggest');

        if (successEl) {
          successEl.textContent = '推薦設定已儲存';
          successEl.style.display = 'block';
          setTimeout(() => { successEl.style.display = 'none'; }, 3000);
        }
        showToast('✅ 推薦閱讀設定已儲存', 'success');
        // Refresh the homepage suggest list
        fetchSuggestList();
        loadDailyVerseStatus();
      } catch (err) {
        if (errorEl) {
          errorEl.textContent = err.message;
          errorEl.style.display = 'block';
        }
        showToast('推薦閱讀設定儲存失敗：' + err.message, 'error');
      }
    });

    setupShareCardGalleryEvents();
    setupAdminSeoEvents();
  }

  /**
   * 後台「每日經文」：兩個來源（文字框、經句資料夾）的筆數與狀態燈。
   * 綠：首頁輪播中；黃：資料夾裡有 .md 但一句都沒解析到，或有檔案讀不到；
   * 灰：兩邊都沒有經句（站長刻意不顯示，不算待辦）。
   */
  /** 後台：早安圖的背景圖庫與伺服器畫圖狀態（字型、套件）。 */
  async function loadShareCardStatus() {
    const countEl = $('shareCardPicCount');
    const engineEl = $('shareCardEngine');
    if (!countEl || !engineEl) return;
    try {
      const r = await fetch('/api/admin/share-card');
      if (!r.ok) throw new Error(String(r.status));
      const d = await r.json();
      countEl.textContent = d.picDirExists === false ? '資料夾不存在（用預設漸層背景）'
        : `${d.picCount || 0} 張（含所有子資料夾）`;
      const dir = $('shareCardPicDir');
      dir.textContent = d.picDir || '';
      dir.title = '位置可用環境變數 PIC_CARD_DIR 更改';
      if (!d.renderer) engineEl.textContent = '伺服器不能畫圖，改由讀者的瀏覽器畫；LINE 連結預覽會用網站預設圖';
      else if (!d.serifFont) engineEl.textContent = `伺服器可畫圖，但找不到宋體字型（請放 Noto Serif TC 到 ${(d.fontDirs || [])[1] || 'fonts/'}）`;
      else {
        // v4.24.0：畫好的圖存磁碟（INDEX_DIR/share-card），重開機後也不用重畫
        const cache = !d.cacheDir ? '磁碟快取關閉'
          : `磁碟快取 ${d.cacheBytes == null ? '—' : (d.cacheBytes / 1048576).toFixed(1)} / ${d.cacheLimitMB} MB`;
        engineEl.textContent = `伺服器畫圖正常（字型 ${d.fonts.length} 個；${cache}）`;
        engineEl.title = d.cacheDir ? `快取位置 ${d.cacheDir}（環境變數 SHARE_CARD_CACHE_DIR、SHARE_CARD_CACHE_MB）` : '';
      }
    } catch (_) {
      countEl.textContent = '無法讀取';
      engineEl.textContent = '無法讀取';
    }
  }

  /** 圖庫明細：問題代碼 → 白話。 */
  const SHARE_PIC_PROBLEMS = {
    path: '路徑不合法',
    missing: '檔案不見了（剛被刪掉？）',
    empty: '0 位元組（上傳還沒完成？）',
    'too-large': '超過 30 MB，伺服器不用這張（會變成漸層背景）',
    outside: '捷徑指到圖庫外面，不給讀',
    header: '讀不出圖片資訊（檔案不完整，或不是真的圖片）'
  };
  const SHARE_PIC_SKIPS = {
    format: '格式不收（只收 jpg／jpeg／png／webp）',
    symlink: '是捷徑（symlink），伺服器不跟，請放真的檔案',
    depth: '資料夾太深（最多 8 層），裡面的圖沒讀'
  };

  /** 「3 小時前」「2026/10/30 11:05」。 */
  function sharePicAge(ms) {
    const diff = Date.now() - ms;
    if (diff >= 0 && diff < 3600000) return `${Math.max(1, Math.round(diff / 60000))} 分鐘前`;
    if (diff >= 0 && diff < 48 * 3600000) return `${Math.round(diff / 3600000)} 小時前`;
    return '';
  }

  /** 後台：早安圖圖庫明細（每張圖的大小、寬高、修改時間、可用與否）。rescan = 先立刻重掃。 */
  async function loadShareCardGallery(rescan) {
    const meta = $('shareCardPicsMeta');
    const body = $('shareCardPicsBody');
    const warn = $('shareCardPicsWarn');
    const btn = $('shareCardPicsRescan');
    if (!meta || !body || !warn) return;
    if (btn) btn.disabled = true;
    meta.textContent = rescan ? '重新掃描中…' : '讀取中…';
    try {
      const r = await fetch(`/api/admin/share-card?pics=1${rescan ? '&rescan=1' : ''}`);
      if (!r.ok) throw new Error(String(r.status));
      const d = await r.json();
      const g = d.gallery;
      if (!g) throw new Error('no gallery');
      const when = g.scannedAt ? new Date(g.scannedAt).toLocaleTimeString('zh-TW', { hour12: false }) : '—';
      meta.textContent = !g.exists
        ? `資料夾不存在：${g.dir}`
        : `${g.count} 張，共 ${formatBytes(g.totalBytes)}${g.badCount ? `，其中 ${g.badCount} 張有問題` : '，全部可用'}；掃描時間 ${when}`;

      const notes = [];
      if (g.truncated) notes.push(`圖庫超過 ${g.maxPics} 張，後面的沒讀`);
      for (const sk of g.skipped || []) {
        notes.push(`${escHtml(sk.path)}：${escHtml(SHARE_PIC_SKIPS[sk.reason] || sk.reason)}`);
      }
      warn.innerHTML = notes.map(n => `<li>⚠ ${n}</li>`).join('');
      warn.hidden = notes.length === 0;

      const items = (g.items || []).slice().sort((a, b) => (b.mtimeMs - a.mtimeMs) || (a.path < b.path ? -1 : 1));
      if (!items.length) {
        body.innerHTML = '<tr><td colspan="5" class="share-pics-empty">圖庫裡沒有圖（早安圖會用預設漸層背景）</td></tr>';
        return;
      }
      body.innerHTML = items.map(it => {
        const age = it.mtimeMs ? sharePicAge(it.mtimeMs) : '';
        const time = it.mtimeMs ? new Date(it.mtimeMs).toLocaleString('zh-TW', { hour12: false }) : '—';
        const status = it.problem
          ? `<span class="share-pics-bad">⚠ ${escHtml(SHARE_PIC_PROBLEMS[it.problem] || it.problem)}</span>`
          : '<span class="share-pics-ok">✓ 可用</span>';
        return `<tr class="${it.problem ? 'is-bad' : ''}">
          <td class="share-pics-path"><a href="/api/pic-card?p=${encodeURIComponent(it.path)}" target="_blank" rel="noopener">${escHtml(it.path)}</a>${age ? ` <span class="share-pics-new" title="最近 48 小時內新增或修改">新</span>` : ''}</td>
          <td class="share-pics-num">${it.mtimeMs ? escHtml(formatBytes(it.size)) : '—'}</td>
          <td class="share-pics-num">${it.width ? `${it.width}×${it.height}` : '—'}</td>
          <td>${escHtml(time)}${age ? `<br><span class="share-pics-age">${escHtml(age)}</span>` : ''}</td>
          <td>${status}</td>
        </tr>`;
      }).join('');
    } catch (_) {
      meta.textContent = '無法讀取圖庫明細';
      body.innerHTML = '<tr><td colspan="5" class="share-pics-empty">無法讀取</td></tr>';
      warn.hidden = true;
    } finally {
      if (btn) btn.disabled = false;
    }
  }

  function setupShareCardGalleryEvents() {
    const panel = $('shareCardPics');
    const btn = $('shareCardPicsRescan');
    if (panel) panel.addEventListener('toggle', () => { if (panel.open) loadShareCardGallery(false); });
    if (btn) btn.addEventListener('click', () => loadShareCardGallery(true));
  }

  async function loadDailyVerseStatus() {
    const light = $('dailyVerseLight');
    const text = $('dailyVerseStatusText');
    if (!light || !text) return null;
    let d;
    try {
      const r = await fetch('/api/admin/daily-verses');
      if (!r.ok) throw new Error(String(r.status));
      d = await r.json();
    } catch (_) {
      light.className = 'status-light warn';
      text.textContent = '無法讀取經句來源';
      setAdminPageLight('suggest', 'warn', '無法讀取每日經句來源');
      light.setAttribute('aria-label', '狀態：無法讀取經句來源');
      return null;
    }
    const f = d.folder || {};
    const tb = d.textbox || {};
    $('dailyVerseTextboxCount').textContent = `${tb.count || 0} 句${tb.isDefault ? '（預設清單）' : ''}`;
    let folderText;
    if (!f.exists) folderText = '資料夾不存在（未使用）';
    else if (!f.fileCount) folderText = '0 句（資料夾裡沒有 .md 檔）';
    else folderText = `${f.count || 0} 句，來自 ${f.fileCount} 個 .md 檔`;
    if (f.errors && f.errors.length) folderText += `，${f.errors.length} 個檔案讀不到`;
    $('dailyVerseFolderCount').textContent = folderText;
    const dirEl = $('dailyVerseFolderDir');
    dirEl.textContent = f.dir || '';
    dirEl.title = `位置可用環境變數 ${f.envVar || 'SUTRA_QUOTE_DIR'} 更改`;
    $('dailyVerseTotalCount').textContent = `${d.total || 0} 句${d.duplicates > 0 ? `（去掉重複 ${d.duplicates} 句）` : ''}`;
    loadShareCardStatus();

    let level, msg;
    const hours = d.rotateHours || 6;
    if (f.exists && f.fileCount && !f.count) {
      level = 'warn'; msg = '資料夾裡的 .md 檔沒有含全形「｜」的經句';
    } else if (f.errors && f.errors.length) {
      level = 'warn'; msg = `資料夾有 ${f.errors.length} 個檔案讀不到`;
    } else if (!d.total) {
      level = 'off'; msg = '沒有經句，首頁不顯示經文';
    } else {
      level = 'ok'; msg = `首頁輪播中：共 ${d.total} 句，每 ${hours} 小時換一句`;
    }
    if (d.current && d.nextAt) {
      const next = new Date(d.nextAt);
      msg += level === 'ok' ? `，下次 ${next.getMonth() + 1}/${next.getDate()} ${String(next.getHours()).padStart(2, '0')}:${String(next.getMinutes()).padStart(2, '0')}` : '';
    }
    light.className = `status-light ${level}`;
    light.title = msg;
    light.setAttribute('aria-label', `狀態：${ADMIN_LIGHT_LABEL[level] || ''}，${msg}`);
    text.textContent = msg;
    text.title = d.current ? `目前：${d.current.text}${d.current.source ? `《${d.current.source}》` : ''}` : '';
    setAdminPageLight('suggest', level, `每日經句：${msg}`);
    return d;
  }

  /** 經句陣列 → 後台文字框（一行一句：經句｜出處｜路徑），與 lib/home.js versesToText 相同。 */
  function dailyVersesToText(verses) {
    return (Array.isArray(verses) ? verses : [])
      .map(v => [v.text, v.source, v.path].map(x => String(x || '').trim()))
      .map(([t, src, path]) => path ? `${t}｜${src}｜${path}` : (src ? `${t}｜${src}` : t))
      .join('\n');
  }

  async function loadSuggestSettings(passedSettings = null) {
    const dictListContainer = $('suggestDictCheckboxList');
    const dictNoticeEl = $('suggestDictNotice');

    try {
      // 1. Kick off fetching dict files immediately in parallel
      const dictPromise = fetch('/api/dict-files')
        .then(r => r.ok ? r.json() : { enabled: false, files: [] })
        .catch(err => {
          console.warn('[Admin] Failed to fetch dict files:', err);
          return { enabled: false, files: [] };
        });

      // 2. Resolve settings: use passed, cached, or fetch
      let settings = passedSettings || getLastAdminSettings();
      if (!settings) {
        try {
          const res = await fetch('/api/admin/settings', {
            headers: {}
          });
          if (res.ok) {
            const data = await res.json();
            settings = data.settings || {};
            setLastAdminSettings(settings);
          }
        } catch (err) {
          console.warn('[Admin] Failed to fetch admin settings:', err);
        }
      } else {
        setLastAdminSettings(settings);
      }

      const sl = (settings && settings.suggestList) || {};
      const dictEnabled = settings ? (settings.dictionaryEnabled === true) : true;

      const adminListEl = $('suggestAdminList');
      const blackListEl = $('suggestBlackList');
      const adminPickEl = $('suggestAdminPickCount');
      const hotPickEl = $('suggestHotPickCount');
      const dailyCountEl = $('suggestDailyWordCount');
      const dailyRotateEl = $('suggestDailyWordRotateHour');
      const enabledEl = $('suggestEnabled');

      if (adminListEl && settings) adminListEl.value = (sl.adminList || []).join('\n');
      if (blackListEl && settings) blackListEl.value = (sl.blackList || []).join('\n');
      if (adminPickEl && settings) adminPickEl.value = sl.adminPickCount ?? 3;
      if (hotPickEl && settings) hotPickEl.value = sl.hotPickCount ?? 5;
      if (dailyCountEl && settings) dailyCountEl.value = sl.dailyWordCount ?? 3;
      if (dailyRotateEl && settings) dailyRotateEl.value = sl.dailyWordRotateHour ?? 12;
      if (enabledEl && settings) enabledEl.checked = sl.enabled === true;
      const pathsEl = $('suggestReadingPaths');
      if (pathsEl && settings && window.MdwReadingPaths) pathsEl.value = window.MdwReadingPaths.toText(sl.readingPaths || []);

      // 每日經文：從未設定時文字框顯示伺服器的預設清單；同時抓兩個來源的筆數與狀態
      const versesEl = $('suggestDailyVerses');
      const verseRotateEl = $('suggestDailyVerseRotateHours');
      if (verseRotateEl && settings) verseRotateEl.value = sl.dailyVerseRotateHours ?? 6;
      const verseStatus = await loadDailyVerseStatus();
      if (versesEl && settings) {
        versesEl.value = sl.dailyVerses === undefined
          ? ((verseStatus && verseStatus.textbox && verseStatus.textbox.defaults) || '')
          : dailyVersesToText(sl.dailyVerses);
      }

      // 3. Render dictionary files
      const dictData = await dictPromise;
      const files = dictData.files || [];

      if (!dictEnabled || !dictData.enabled) {
        if (dictNoticeEl) {
          dictNoticeEl.textContent = '⚠️ 系統尚未開啟「辭典查詢」功能（請至「網站設定」Tab 啟用），目前無法抽取每日單詞。';
          dictNoticeEl.style.display = 'block';
        }
      } else {
        if (dictNoticeEl) dictNoticeEl.style.display = 'none';
      }

      if (dictListContainer) {
        if (files.length === 0) {
          dictListContainer.innerHTML = '<span class="suggest-dict-loading">尚未安裝任何辭典檔案</span>';
        } else {
          const selectedDicts = new Set(sl.dailyWordDicts || []);
          const checkAllByDefault = (!sl.dailyWordDicts || sl.dailyWordDicts.length === 0);

          dictListContainer.innerHTML = '';
          for (const df of files) {
            const label = document.createElement('label');
            label.className = 'suggest-dict-checkbox-item';
            const cb = document.createElement('input');
            cb.type = 'checkbox';
            cb.value = df.name;
            cb.checked = checkAllByDefault || selectedDicts.has(df.name) || selectedDicts.has(df.fileName) || selectedDicts.has(df.relPath);
            cb.className = 'suggest-dict-cb';

            const span = document.createElement('span');
            span.textContent = df.name;

            label.appendChild(cb);
            label.appendChild(span);
            dictListContainer.appendChild(label);
          }
        }
      }
    } catch (err) {
      console.error('[Admin] Error loading suggest settings:', err);
      if (dictListContainer) {
        dictListContainer.innerHTML = '<span class="suggest-dict-loading">無法載入辭典清單</span>';
      }
    }
  }

    return { loadDailyVerseStatus, loadSuggestSettings, setupArticlePicker, setupSeoSitemapActions, setupSuggestFormEvents, updateOgLivePreview };
  }

  const api = { create };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.MdwAdminSettings = api;
})(typeof window !== 'undefined' ? window : globalThis);
