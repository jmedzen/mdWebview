/* ================================================================
   mdWebview — 後台：朗讀（TTS）（admin-tts.js）

   原 app.js §21.8、§21.8b：後台「朗讀（TTS）」與「讀音校正」頁：連線、音色白名單、規則、
   讀音字典、快取、預先生成，以及不預先生成的經論。
   拆檔規則見 ARCHITECTURE.md §0.1.1。需要的 app.js 工具由 app.js 第一次用到時
   以 create(host) 傳進來（host 列在下方 const {...} = host）。
   ================================================================ */
(function (root) {
  'use strict';

  function create(host) {
    const { TTS_JOB_STATE, a11yAnnounce, accountApi, adminDirtyEntries, escHtml, formatBytes, getAdminCurrentPage, homeAllFiles, homeSearchKey, homeTitleMatches, markAdminSaved, refreshAdminSaveBar, refreshTtsStatus, rememberAdminField, setAdminCardLight, showToast, state, trimTtsVoiceName, ttsAdmin, ttsScheduleRepaint } = host;
    const $ = (id) => document.getElementById(id);
    const $$ = (sel, r) => (r || document).querySelectorAll(sel);

  // API 見 lib/tts.js 與 ARCHITECTURE §24.7；這一頁的設定走底部儲存列（data-save="tts"）。
  // ═══════════════════════════════════════════════════════════
  const TTS_ADMIN_RATES = [0.8, 0.85, 0.9, 1, 1.1, 1.2, 1.25, 1.3];

  /** accountApi 加上限流重試：開啟後台時各頁一起載入，常撞到每秒 30 次的 API 限流（429）。 */
  async function ttsAdminApi(url, opts) {
    for (let n = 0; ; n++) {
      const r = await accountApi(url, opts);
      if (r.status !== 429 || n >= 3) return r;
      await new Promise(res => setTimeout(res, 1100 + n * 500));
    }
  }

  function ttsAdminPlay(url) {
    if (!ttsAdmin.previewAudio) ttsAdmin.previewAudio = new Audio();
    const a = ttsAdmin.previewAudio;
    a.src = url; a.play().catch((err) => {
      if (err && err.name === 'AbortError') return; // 又點了別的音檔
      if (err && err.name === 'NotAllowedError') showToast('瀏覽器擋下了播放，請再按一次', 'info');
      else showToast('音檔播放失敗，請稍後再試', 'error');
    });
  }

  function fmtTtsBytes(n) {
    if (n >= 1024 * 1024 * 1024) return `${(n / 1024 / 1024 / 1024).toFixed(2)} GB`;
    if (n >= 1024 * 1024) return `${(n / 1024 / 1024).toFixed(1)} MB`;
    return `${Math.round(n / 1024)} KB`;
  }

  function fmtTtsDuration(ms) {
    const m = Math.round(ms / 60000);
    return m >= 60 ? `${Math.floor(m / 60)} 小時 ${m % 60} 分` : `${m} 分`;
  }

  /** 讀者端實際看得到的音色：已開放、而且 audio.cpp 還有它的參考錄音（與伺服器 publicVoices 同一規則）。 */
  function ttsAdminUsableVoices(d) {
    const up = d && Array.isArray(d.upstreamVoices) ? new Set(d.upstreamVoices) : null;
    return ((d && d.settings && d.settings.voices) || []).filter(v => v.enabled && (!up || up.has(v.voice)));
  }

  /**
   * 後台預先生成、覆蓋率、試聽可選的音色：音色表裡參考錄音還在的音色，開放與否都算。
   * 「開放」只管讀者看不看得到：還沒生成完的音色可以先不開放、在後台照樣預先生成，生成好再開放。
   * @param {string[]|null} [upList] audio.cpp 回報的音色名稱（不給就用伺服器健康檢查的清單）
   */
  function ttsAdminPregenVoices(d, upList) {
    const list = upList !== undefined ? upList : (d && Array.isArray(d.upstreamVoices) ? d.upstreamVoices : null);
    const up = list ? new Set(list) : null;
    return ((d && d.settings && d.settings.voices) || []).filter(v => !up || up.has(v.voice));
  }

  /** 後台音色選單上的名字：停用中的音色標「未開放」，提醒讀者還看不到。 */
  function ttsAdminVoiceLabel(v) { return v.enabled ? v.name : `${v.name}（未開放）`; }

  /** 卡片狀態燈；總覽的「待處理」與導覽燈號從這裡來。 */
  function updateTtsAdminLights(d) {
    if (!d) return;
    const s = d.settings;
    // 「開放朗讀」只管讀者端入口：刻意關閉時是上線前的正常狀態，用資訊說明，不當成警告；
    // 燈號照樣反映後台（audio.cpp、音色、ffmpeg），因為預先生成在前台關閉時也會跑。
    const readerOff = !s.enabled;
    const usable = ttsAdminUsableVoices(d);
    // 朗讀已開放但讀者端沒有可用音色時，前台會隱藏所有朗讀入口：後台用明顯的文字說清楚
    const noVoice = !readerOff && !usable.length;
    document.querySelectorAll('[data-tts-novoice-warn]').forEach(el => { el.hidden = !noVoice; });
    document.querySelectorAll('[data-tts-reader-off-note]').forEach(el => { el.hidden = !readerOff; });
    const off = readerOff ? '前台未開放朗讀・' : '';
    if (!s.baseUrl || !s.model) setAdminCardLight('tts', readerOff ? 'off' : 'warn', readerOff ? '前台未開放朗讀；還沒設定伺服器網址或模型' : '朗讀已開放，但還沒設定伺服器網址或模型');
    else if (!d.health.ok) setAdminCardLight('tts', 'bad', `${off}朗讀服務無法使用：${d.health.error || '未知原因'}`);
    else if (!s.voices.some(v => v.enabled)) setAdminCardLight('tts', readerOff ? 'off' : 'warn', `${off}還沒有開放任何音色`);
    else if (!usable.length) setAdminCardLight('tts', readerOff ? 'warn' : 'bad', readerOff ? `${off}開放的音色都找不到參考錄音（可能改名或刪除）；請在音色表勾選現有的音色並儲存` : '開放的音色都找不到參考錄音（可能改名或刪除），讀者端的朗讀入口已全部隱藏；請在音色表勾選現有的音色並儲存');
    else if (!d.ffmpeg.ok) setAdminCardLight('tts', 'warn', `${off}找不到 ffmpeg：音檔存成 WAV，約大十倍`);
    else setAdminCardLight('tts', 'ok', `${off}audio.cpp ${d.health.info && d.health.info.backend ? `（${d.health.info.backend}）` : ''}連線正常`);
    const chip = $('hwTtsStatus');
    if (chip) {
      chip.hidden = !s.enabled && !(s.baseUrl && s.model); // 前台關閉、後台已設定好時也顯示（預先生成靠它）
      const light = chip.querySelector('.admin-nav-light');
      const level = !d.health.ok ? 'bad' : 'ok';
      if (light) light.className = `admin-nav-light ${level}`;
      chip.querySelector('.hw-tts-status-text').textContent = d.health.ok ? '朗讀服務正常' : '朗讀服務無法使用';
    }
  }

  /** 只更新燈號（總覽、系統狀態頁用）。 */
  async function refreshTtsAdminLight() {
    const r = await ttsAdminApi('/api/admin/tts/settings');
    if (r.ok) { ttsAdmin.data = r.data; updateTtsAdminLights(r.data); }
  }

  /** audio.cpp 目前回報的音色名稱（後台檢查優先，其次是伺服器的健康檢查）；不知道時回傳 null。 */
  function ttsAdminUpstreamVoices() {
    const p = ttsAdmin.probe;
    if (p && p.ok && Array.isArray(p.voices)) return p.voices;
    return (ttsAdmin.data && Array.isArray(ttsAdmin.data.upstreamVoices)) ? ttsAdmin.data.upstreamVoices : null;
  }

  function ttsAdminVoiceRow(v, saved, isDefault, gone) {
    const id = saved ? v.id : '';
    const rate = Number(v.rate) || 1;
    return `<tr data-voice="${escHtml(v.voice)}" data-id="${escHtml(id)}"${gone ? ' class="is-gone"' : ''}>
      <td data-label="開放"><input type="checkbox" class="tts-v-on" ${v.enabled ? 'checked' : ''} aria-label="開放 ${escHtml(v.voice)}"></td>
      <td data-label="預設"><input type="radio" name="adminTtsDefault" class="tts-v-def" ${isDefault ? 'checked' : ''} aria-label="預設音色 ${escHtml(v.voice)}"></td>
      <td data-label="名稱"><code>${escHtml(v.voice)}</code>${gone ? ` <span class="tts-v-gone">已不存在</span> <button type="button" class="modal-btn secondary-btn small-btn tts-v-remove" data-no-dirty aria-label="從清單移除 ${escHtml(v.voice)}">移除</button>` : ''}</td>
      <td data-label="中文名"><input type="text" class="tts-v-name" value="${escHtml(v.name || '')}" maxlength="40" aria-label="${escHtml(v.voice)} 的中文名"></td>
      <td data-label="標籤"><input type="text" class="tts-v-tags" value="${escHtml((v.tags || []).join('、'))}" aria-label="${escHtml(v.voice)} 的標籤"></td>
      <td data-label="預設語速"><select class="tts-v-rate" aria-label="${escHtml(v.voice)} 的預設語速">${TTS_ADMIN_RATES.map(r => `<option value="${r}" ${Math.abs(r - rate) < 0.001 ? 'selected' : ''}>${r} 倍</option>`).join('')}</select></td>
      <td data-label="版本"><input type="number" class="tts-v-rev" min="1" max="9999" value="${Number(v.rev) || 1}" aria-label="${escHtml(v.voice)} 的參考錄音版本"></td>
      <td data-label="試聽"><button type="button" class="modal-btn secondary-btn small-btn tts-v-sample" data-no-dirty ${id || !gone ? '' : 'disabled'} aria-label="試聽 ${escHtml(v.name || v.voice)}">▶</button></td>
    </tr>`;
  }

  function renderTtsAdminVoices() {
    const d = ttsAdmin.data; if (!d) return;
    const s = d.settings;
    const up = ttsAdminUpstreamVoices(); const upSet = up ? new Set(up) : null;
    // 已存過的音色：audio.cpp 還有的排前面；參考錄音已刪掉的標「已不存在」排最後（讀者端已經看不到）
    const isGone = (v) => !!upSet && !upSet.has(v.voice);
    const saved = s.voices.filter(v => !isGone(v)).concat(s.voices.filter(isGone));
    const names = new Set(saved.map(v => v.voice));
    const extra = (up || []).filter(n => !names.has(n)).map(n => ({ voice: n, name: trimTtsVoiceName(n) === n ? '' : trimTtsVoiceName(n), tags: [], rate: 1, rev: 1, enabled: false }));
    const body = $('adminTtsVoices').querySelector('tbody');
    body.innerHTML = saved.map(v => ttsAdminVoiceRow(v, true, v.id === s.defaultVoice, isGone(v))).join('') + extra.map(v => ttsAdminVoiceRow(v, false, false, false)).join('')
      || '<tr><td colspan="8" class="field-hint">還沒有音色。按「重新檢查連線」從 audio.cpp 抓回音色清單。</td></tr>';
    // 預先生成與試聽：停用（未開放）的音色也能選，先生成好再開放給讀者
    const opts = ttsAdminPregenVoices(d, up).map(v => `<option value="${escHtml(v.id)}">${escHtml(ttsAdminVoiceLabel(v))}</option>`).join('');
    $('adminTtsJobVoice').innerHTML = opts; $('adminTtsPreviewVoice').innerHTML = opts;
    renderTtsLcVoices();
  }

  // ── 聽經目錄一次預先生成：選音色 → 估算（已有／缺幾句、時間、空間）→ 開始（每個音色一個工作，依序跑）──
  function renderTtsLcVoices() {
    const box = $('adminTtsLcVoices'); const d = ttsAdmin.data; if (!box || !d) return;
    const s = d.settings;
    const prev = new Set([...box.querySelectorAll('input:checked')].map(i => i.value));
    const list = ttsAdminPregenVoices(d, ttsAdminUpstreamVoices()); // 含停用（未開放）的音色
    const pick = (v) => prev.size ? prev.has(v.id) : v.id === s.defaultVoice || (!list.some(x => x.id === s.defaultVoice) && v === list[0]);
    box.innerHTML = '<legend>音色</legend>' + (list.length ? list.map(v => `<label class="tts-lcgen-check"><input type="checkbox" value="${escHtml(v.id)}" data-no-dirty ${pick(v) ? 'checked' : ''}> ${escHtml(ttsAdminVoiceLabel(v))}${v.id === s.defaultVoice ? '（預設）' : ''}</label>`).join('')
      : '<span class="field-hint">音色表裡還沒有音色。</span>');
  }

  /** 預估時間：不到一分鐘、幾分、幾小時、超過兩天改說幾天。 */
  function fmtTtsEta(ms) {
    if (ms < 60000) return '不到 1 分鐘';
    if (ms >= 48 * 3600000) return `約 ${(ms / 86400000).toFixed(1)} 天`;
    return '約 ' + fmtTtsDuration(ms);
  }

  function ttsLcSelectedVoices() { return [...document.querySelectorAll('#adminTtsLcVoices input:checked')].map(i => i.value); }

  function renderTtsLcEstimate(e) {
    const el = $('adminTtsLcEstimate');
    if (!e) { el.innerHTML = ''; return; }
    const t = e.total;
    const row = (v) => `<tr><th scope="row">${escHtml(v.name)}</th><td>${v.sentences.toLocaleString()}</td><td>${v.cached.toLocaleString()}</td><td><strong>${v.missing.toLocaleString()}</strong></td><td>${v.missingChars.toLocaleString()}</td><td>${v.missing ? fmtTtsEta(v.estMs) : '—'}</td><td>${v.missing ? '約 ' + fmtTtsBytes(v.estBytes) : '—'}</td></tr>`;
    const after = e.cache.usedBytes + t.estBytes;
    const over = e.cache.limitBytes && after > e.cache.limitBytes;
    el.innerHTML = `<table class="tts-lcgen-table">
        <caption>聽經目錄 ${e.files} 部經${e.missingFiles ? `（另有 ${e.missingFiles} 部找不到檔案，會略過）` : ''}${e.excludedFiles ? `（已排除 ${e.excludedFiles} 部不預先生成的經）` : ''}，聽完一遍約 ${fmtTtsDuration(e.voices.length ? e.voices[0].audioMs : 0)}</caption>
        <thead><tr><th scope="col">音色</th><th scope="col">句數</th><th scope="col">已生成</th><th scope="col">還缺</th><th scope="col">缺的字數</th><th scope="col">預估時間</th><th scope="col">預估空間</th></tr></thead>
        <tbody>${e.voices.map(row).join('')}</tbody></table>
      <p class="field-hint">${t.missing ? `共要生成 ${t.missing.toLocaleString()} 句，${fmtTtsEta(t.estMs)}、約 ${fmtTtsBytes(t.estBytes)}。` : '全部都已經生成好了，不用再生成。'}${e.rates.measured ? '依這台伺服器最近的生成速度估算。' : '還沒有足夠的生成紀錄，先用一般速度估算。'}一次只跑一個工作、依序生成，讀者的朗讀永遠優先；可隨時暫停、繼續。</p>
      ${over ? `<p class="field-hint lc-err" role="alert">⚠️ 生成完約 ${fmtTtsBytes(after)}，超過快取上限 ${fmtTtsBytes(e.cache.limitBytes)}。建議勾「釘選」或先調高上限，不然較舊的音檔會被清掉。</p>` : ''}
      <div class="account-inline-form">
        ${t.missing ? `<button type="button" class="modal-btn submit-btn small-btn" id="adminTtsLcStartBtn" data-no-dirty>開始生成 ${t.missing.toLocaleString()} 句</button>` : ''}
        <button type="button" class="modal-btn secondary-btn small-btn" id="adminTtsLcCloseBtn" data-no-dirty>${t.missing ? '取消' : '關閉'}</button>
      </div>`;
  }

  function renderTtsAdminHealth() {
    const d = ttsAdmin.data; const p = ttsAdmin.probe; const el = $('adminTtsHealth');
    if (!d) return;
    const rows = [];
    const h = d.health;
    rows.push(`<div class="field-hint">${h.ok ? '✅ 連線正常' : `❌ ${escHtml(h.error || '尚未檢查')}`}${h.info ? `　後端 ${escHtml(h.info.backend || '?')}、版本 ${escHtml(h.info.version || '?')}（${escHtml(h.info.git || '')}）` : ''}</div>`);
    rows.push(`<div class="field-hint">${d.ffmpeg.ok ? `✅ ffmpeg：${escHtml(d.ffmpeg.path)}（音檔轉成 AAC）` : '⚠️ 找不到 ffmpeg：音檔會存成 WAV（約大十倍）。可安裝 ffmpeg 或用環境變數 TTS_FFMPEG 指定路徑。'}</div>`);
    if (p && p.error) rows.push(`<div class="field-hint">❌ ${escHtml(p.error)}</div>`);
    el.innerHTML = rows.join('');
    const sel = $('adminTtsModel'); const cur = d.settings.model;
    const models = (p && p.models) || [];
    const list = models.map(m => m.id);
    if (cur && !list.includes(cur)) list.unshift(cur);
    sel.innerHTML = list.length ? list.map(id => {
      const m = models.find(x => x.id === id);
      return `<option value="${escHtml(id)}">${escHtml(id)}${m ? `（${escHtml(m.family)}${m.loaded ? '' : '，未載入'}）` : '（audio.cpp 沒有列出）'}</option>`;
    }).join('') : '<option value="">（先填網址並檢查連線）</option>';
    sel.value = cur || (list[0] || '');
    renderTtsAdminVoiceDir();
  }

  /** 參考錄音的長度與格式（只看 WAV 檔頭）；太長、太短給提示。 */
  function ttsVoiceDirAudioMeta(a, budget, maxChars) {
    if (!a) return { text: '', warn: '' };
    const sec = a.ms / 1000;
    const text = `${sec < 10 ? sec.toFixed(1) : Math.round(sec)} 秒・${a.rate / 1000} kHz・${a.channels === 1 ? '單聲道' : a.channels + ' 聲道'}`;
    let warn = '';
    // budget：伺服器估算的 drama3 生成空間（參考錄音＋逐字稿吃掉 context 之後，每句還能生成多長）
    if (budget && budget.frames <= 0) warn = '參考錄音＋逐字稿已經塞滿 drama3 的 context，完全無法生成。請剪成 10–30 秒';
    else if (budget && maxChars && budget.maxChars < maxChars) warn = `參考錄音太長：每句最多只能生成約 ${Math.round(budget.maxMs / 1000)} 秒（約 ${budget.maxChars} 字），較長的句子會停在半句。請剪成 10–30 秒`;
    else if (sec > 30) warn = '錄音超過 30 秒：每一句都要重新編碼參考錄音（較慢）。建議剪成 10–30 秒';
    else if (sec < 3) warn = '錄音太短（3 秒以下），音色可能不穩';
    return { text, warn };
  }

  /** 使用者正在改某個逐字稿：定時刷新時不要蓋掉。 */
  function ttsVoiceDirEditing() {
    const el = $('adminTtsVoiceDirStatus'); if (!el) return false;
    return [...el.querySelectorAll('textarea.tts-vd-text')].some(t => t === document.activeElement || t.value !== t.defaultValue);
  }

  /** 音色資料夾的檢查結果：資料夾在不在、有哪些參考錄音、誰缺逐字稿、和 audio.cpp 回報的音色對不對得上。 */
  function renderTtsAdminVoiceDir() {
    const el = $('adminTtsVoiceDirStatus'); const d = ttsAdmin.data;
    if (!el || !d) return;
    const info = d.voiceDir || {};
    const rows = [];
    if (!info.configured) {
      rows.push('<div class="field-hint">尚未填寫。</div>');
    } else if (!info.exists) {
      rows.push(`<div class="field-hint">⚠️ ${info.notDir ? '這個路徑不是資料夾' : '這台主機上找不到這個資料夾'}。如果 audio.cpp 在別台機器或容器裡，這是正常的，這裡只做記錄。</div>`);
    } else {
      const upList = ttsAdminUpstreamVoices();
      const up = new Set((upList || []).map(String));
      const saved = new Set(((d.settings && d.settings.voices) || []).map(v => v.voice));
      const asr = info.asr || {};
      const missing = info.voices.filter(v => !v.transcript);
      rows.push(`<div class="field-hint">✅ 找到 ${info.voices.length} 個參考錄音${info.promptText ? '' : '；⚠️ 沒有 <code>prompt_text</code>（逐字稿檔）'}${missing.length ? `；⚠️ ${missing.length} 個缺逐字稿（drama3 用不了）` : ''}</div>`);
      if (info.voices.length) {
        rows.push('<ul class="tts-voicedir-list">' + info.voices.map(v => {
          const notes = [];
          const busy = asr.running && asr.current === v.name;
          if (!v.transcript) notes.push(busy ? '正在用 ASR 轉寫…' : '缺逐字稿');
          else if (!v.inPrompt) notes.push('prompt_text 還沒有這一行（audio.cpp 讀不到）');
          else if (v.stale) notes.push('.txt 跟 prompt_text 不一致（audio.cpp 用的是 prompt_text）');
          if (up.size && !up.has(v.name)) notes.push('audio.cpp 沒有列出');
          const meta = ttsVoiceDirAudioMeta(v.audio, v.budget, (d.settings && d.settings.maxSentenceChars) || 100);
          if (meta.warn) notes.push(meta.warn);
          if (!saved.has(v.name) && v.transcript && (!up.size || up.has(v.name))) notes.push('還沒加進下方「音色」清單');
          const tid = 'ttsVd-' + v.name.replace(/[^\w-]/g, c => c.charCodeAt(0).toString(16));
          return `<li class="tts-vd-item" data-name="${escHtml(v.name)}"><div class="tts-vd-head"><span class="tts-voicedir-mark" aria-hidden="true">${busy ? '⏳' : notes.length ? '⚠️' : '✅'}</span><code>${escHtml(v.name)}</code>${meta.text ? `<span class="tts-vd-meta">${escHtml(meta.text)}</span>` : ''}${notes.length ? `<span class="field-hint">　${notes.map(escHtml).join('；')}</span>` : ''}</div>` +
            `<details${!v.transcript ? ' open' : ''}><summary>逐字稿${v.text ? `：${escHtml(v.text.length > 40 ? v.text.slice(0, 40) + '…' : v.text)}` : '（無）'}</summary>` +
            `<label class="tts-sr-only" for="${tid}">${escHtml(v.name)} 的逐字稿</label><textarea id="${tid}" class="tts-vd-text" maxlength="3000" placeholder="照錄音一字不差寫下來（含語氣詞），drama3 才能對齊音色">${escHtml(v.text || '')}</textarea>` +
            `<div class="tts-vd-actions"><button type="button" class="modal-btn submit-btn small-btn tts-vd-save" data-no-dirty>儲存逐字稿</button>` +
            `<button type="button" class="modal-btn secondary-btn small-btn tts-vd-asr" data-no-dirty ${asr.running || !/\.wav$/i.test(v.file) ? 'disabled' : ''}>${v.transcript ? '重新用 ASR 轉寫' : '用 ASR 轉寫'}</button>` +
            (v.audio && v.audio.ms > 30000 && /\.wav$/i.test(v.file) ? `<button type="button" class="modal-btn secondary-btn small-btn tts-vd-trim" data-no-dirty ${asr.running || !(d.ffmpeg && d.ffmpeg.ok) ? 'disabled' : ''} title="在 12–28 秒間找停頓切開，原檔移到「_原始錄音」子資料夾，再用 ASR 重做逐字稿">剪成約 20 秒</button>` : '') +
            `</div></details></li>`;
        }).join('') + '</ul>');
      }
      if (asr.running) rows.push(`<div class="field-hint">⏳ 正在用 audio.cpp ASR 補逐字稿${asr.current ? `：<code>${escHtml(asr.current)}</code>` : ''}…</div>`);
      if (asr.done && asr.done.length) rows.push(`<div class="field-hint">✏️ 剛用 ASR 補上：${asr.done.map(x => `<code>${escHtml(x.name)}</code>`).join('、')}。ASR 可能有錯字，請點開逐字稿校對後儲存。</div>`);
      if (asr.errors && asr.errors.length) rows.push(`<div class="field-hint">❌ ${asr.errors.map(x => `<code>${escHtml(x.name)}</code>：${escHtml(x.error)}`).join('；')}</div>`);
      if (info.extraTranscripts && info.extraTranscripts.length) rows.push(`<div class="field-hint">prompt_text 裡有、但找不到錄音檔：${info.extraTranscripts.map(n => `<code>${escHtml(n)}</code>`).join('、')}</div>`);
    }
    clearTimeout(ttsAdmin.asrPoll);
    if (info.asr && info.asr.running) ttsAdmin.asrPoll = setTimeout(refreshTtsAdminVoiceDir, 3000);
    if (info.configured) rows.push(`<div class="field-hint">audio.cpp 啟動參數：<code>--voice-dir "${escHtml(info.path)}"</code>（新增錄音或改逐字稿不必重新啟動）</div>`);
    el.innerHTML = rows.join('');
  }

  /** ASR 模型下拉選單：列出 audio.cpp 上的 ASR 模型；目前設定的不在清單裡也保留。 */
  function renderTtsAdminAsrModels(keep) {
    const sel = $('adminTtsAsrModel'); const d = ttsAdmin.data; if (!sel || !d) return;
    const cur = keep !== undefined ? keep : (d.settings.asrModel || '');
    const p = ttsAdmin.probe;
    const fromProbe = p && Array.isArray(p.asrModels) ? p.asrModels : null;
    const ids = fromProbe ? fromProbe.map(m => m.id) : (Array.isArray(d.asrModels) ? d.asrModels.slice() : []);
    const known = fromProbe || Array.isArray(d.asrModels);
    const list = ids.slice();
    if (cur && !list.includes(cur)) list.unshift(cur);
    sel.innerHTML = list.map(id => {
      const m = fromProbe && fromProbe.find(x => x.id === id);
      const tail = !ids.includes(id) ? (known ? '（audio.cpp 沒有列出）' : '') : (m && !m.loaded ? '（未載入，第一次會比較慢）' : '');
      return `<option value="${escHtml(id)}">${escHtml(id)}${tail}</option>`;
    }).join('') + `<option value="">（不用 ASR）</option>`;
    sel.value = cur;
  }

  /** ASR 補逐字稿進行中：只更新資料夾那一塊，不動表單上還沒存的修改。 */
  async function refreshTtsAdminVoiceDir() {
    if (!ttsAdmin.data || !$('adminTtsVoiceDirStatus') || !$('adminTtsVoiceDirStatus').isConnected) return;
    const r = await ttsAdminApi('/api/admin/tts/settings');
    if (!r.ok || !ttsAdmin.data) return;
    ttsAdmin.data.voiceDir = r.data.voiceDir;
    if (Array.isArray(r.data.upstreamVoices)) ttsAdmin.data.upstreamVoices = r.data.upstreamVoices;
    if (ttsVoiceDirEditing()) { clearTimeout(ttsAdmin.asrPoll); if (r.data.voiceDir && r.data.voiceDir.asr && r.data.voiceDir.asr.running) ttsAdmin.asrPoll = setTimeout(refreshTtsAdminVoiceDir, 3000); return; }
    renderTtsAdminVoiceDir();
  }

  function renderTtsAdmin() {
    const d = ttsAdmin.data; if (!d) return;
    const s = d.settings; const lock = d.locked || {};
    $('adminTtsEnabled').checked = !!s.enabled;
    const base = $('adminTtsBaseUrl'); base.value = s.baseUrl || ''; base.disabled = !!lock.baseUrl;
    $('adminTtsBaseUrlLock').hidden = !lock.baseUrl; $('adminTtsBaseUrlLock').textContent = '由環境變數 TTS_BASE_URL 設定，這裡不能改。';
    $('adminTtsVoiceDir').value = s.voiceDir || '';
    $('adminTtsBuiltinLexicon').checked = s.builtinLexicon !== false;
    $('adminTtsAutoTranscribe').checked = s.autoTranscribe !== false;
    renderTtsAdminAsrModels();
    $('adminTtsModel').disabled = !!lock.model;
    $('adminTtsModelLock').hidden = !lock.model; $('adminTtsModelLock').textContent = '由環境變數 TTS_MODEL 設定，這裡不能改。';
    $('adminTtsMaxChars').value = s.maxSentenceChars; $('adminTtsConcurrency').value = s.concurrency;
    $('adminTtsReadNotes').checked = !!s.readNotes; $('adminTtsReadMantra').checked = !!s.readMantra; $('adminTtsReadNonScripture').checked = !!s.readNonScripture;
    $('adminTtsGuestGenerate').checked = !!s.guestGenerate; $('adminTtsPerUser').value = s.perUserHour; $('adminTtsPerIp').value = s.perIpHour;
    $('adminTtsWarmup').checked = !!s.warmup; $('adminTtsKeepWarm').checked = !!s.keepWarm; $('adminTtsKeepWarmMinutes').value = s.keepWarmMinutes;
    const mb = $('adminTtsCacheMb'); mb.value = s.cacheMb; mb.disabled = !!lock.cacheMb;
    $('adminTtsCacheMbLock').hidden = !lock.cacheMb; $('adminTtsCacheMbLock').textContent = '由環境變數 TTS_CACHE_MB 設定，這裡不能改。';
    $('adminTtsSampleText').textContent = d.sampleText;
    renderTtsAdminHealth(); renderTtsAdminVoices(); updateTtsAdminLights(d);
    // 路徑提示：資料夾與經文（從目錄樹）
    const dl = $('adminTtsPathList');
    if (dl && !dl.childElementCount && Array.isArray(state.treeData)) {
      const out = [];
      const walk = (nodes, depth) => { for (const n of nodes || []) { if (out.length > 3000) return; if (n.type === 'folder' || n.children) { out.push(n.path); if (depth < 3) walk(n.children, depth + 1); } } };
      walk(state.treeData, 0);
      if (state.currentFile && !state.currentFile.startsWith('dict:')) out.unshift(state.currentFile);
      dl.innerHTML = out.filter(Boolean).map(p => `<option value="${escHtml(p)}"></option>`).join('');
    }
    renderTtsExclude();
  }

  // ── §21.8b 不預先生成的經論（settings.tts.pregenExclude）─────────────
  // 經文庫相對路徑：單篇 .md 或資料夾。伺服器在估算、排入、執行（含續做）、讀音訂正補生成時都會跳過。
  // 用經名搜尋（目錄樹的檔名＋資料夾），點一下就加入並儲存；清單上按 ✕ 移除。
  function ttsExcludeList() { return (ttsAdmin.data && Array.isArray(ttsAdmin.data.settings.pregenExclude)) ? ttsAdmin.data.settings.pregenExclude : []; }

  function ttsExcludeFolders() {
    if (ttsAdmin.exFoldersSrc === state.treeData && ttsAdmin.exFolders) return ttsAdmin.exFolders;
    const out = [];
    (function walk(nodes) {
      for (const n of Array.isArray(nodes) ? nodes : []) {
        if ((n.type === 'folder' || n.children) && n.path && !String(n.path).startsWith('dict:')) out.push({ path: n.path, name: n.name || String(n.path).split('/').pop() });
        if (n.children) walk(n.children);
      }
    })(state.treeData);
    ttsAdmin.exFoldersSrc = state.treeData; ttsAdmin.exFolders = out;
    return out;
  }

  /** 排除清單裡一筆的顯示：經名＋路徑；找得到目錄樹裡的經就用它的名稱。 */
  function ttsExcludeLabel(p) {
    const f = homeAllFiles().find(x => x.path === p);
    if (f) return { icon: '📄', name: f.name, path: p };
    if (/\.md$/i.test(p)) return { icon: '📄', name: p.split('/').pop().replace(/\.md$/i, ''), path: p };
    return { icon: '📁', name: p.split('/').pop() + '（整個資料夾）', path: p };
  }

  function renderTtsExclude() {
    const ul = $('adminTtsExcludeChips'); if (!ul) return;
    const list = ttsExcludeList();
    $('adminTtsExcludeCount').textContent = list.length ? `（${list.length}）` : '';
    ul.innerHTML = list.length ? list.map(p => {
      const l = ttsExcludeLabel(p);
      return `<li class="tts-ex-item" data-path="${escHtml(p)}"><span aria-hidden="true">${l.icon}</span><span class="tts-ex-text"><span class="tts-ex-name">${escHtml(l.name)}</span><span class="tts-ex-path">${escHtml(l.path)}</span></span>` +
        `<button type="button" class="tts-ex-remove" data-no-dirty title="移除" aria-label="${escHtml(`移除「${l.name}」，恢復預先生成`)}">✕</button></li>`;
    }).join('') : '<li class="tts-ex-empty field-hint">目前沒有排除任何經論。</li>';
    renderTtsExcludeResults();
  }

  /** 搜尋：經名（和首頁找經同一套比對）＋路徑；再加上名稱或路徑相符的資料夾。 */
  function ttsExcludeMatches(q) {
    const key = homeSearchKey(q);
    if (!key) return [];
    const files = homeAllFiles();
    const seen = new Set();
    const out = [];
    const push = (x) => { if (!seen.has(x.path) && out.length < 12) { seen.add(x.path); out.push(x); } };
    const folders = ttsExcludeFolders();
    const folderHit = (d) => push({ path: d.path, name: d.name, sub: d.path + '（整個資料夾）', icon: '📁' });
    // 資料夾名稱本身相符（例如「法華部類」）排最前面，不然會被底下的經擠到後面
    for (const d of folders) if (out.length < 4 && homeSearchKey(d.name).includes(key)) folderHit(d);
    for (const f of homeTitleMatches(files, q, 10)) push({ path: f.path, name: f.name, sub: f.path, icon: '📄' });
    for (const d of folders) if (out.length < 12 && homeSearchKey(d.path).includes(key)) folderHit(d);
    for (const f of files) { if (out.length >= 12) break; if (homeSearchKey(f.path).includes(key)) push({ path: f.path, name: f.name, sub: f.path, icon: '📄' }); }
    return out;
  }

  function renderTtsExcludeResults() {
    const ul = $('adminTtsExcludeResults'); const input = $('adminTtsExcludeInput');
    if (!ul || !input) return;
    const q = input.value.trim();
    if (!q) { ul.hidden = true; ul.innerHTML = ''; return; }
    const list = ttsExcludeList();
    const isExcluded = (p) => list.some(e => p === e || p.startsWith(e + '/'));
    const hits = ttsExcludeMatches(q);
    ttsAdmin.exHits = hits;
    ul.hidden = false;
    ul.innerHTML = hits.length ? hits.map((h, i) => {
      const done = isExcluded(h.path);
      return `<li><button type="button" class="tts-ex-pick" data-no-dirty data-i="${i}"${done ? ' aria-disabled="true"' : ''} aria-label="${escHtml(done ? `「${h.name}」已排除` : `排除「${h.name}」`)}"><span aria-hidden="true">${h.icon}</span><span class="tts-ex-text"><span class="tts-ex-name">${escHtml(h.name)}</span><span class="tts-ex-path">${escHtml(h.sub)}</span></span>${done ? '<span class="tts-ex-tag">已排除</span>' : ''}</button></li>`;
    }).join('') : '<li class="field-hint" style="padding:8px">找不到相符的經或資料夾。也可以直接輸入完整路徑再按「加入排除」。</li>';
  }

  async function saveTtsExclude(list, msg) {
    const r = await ttsAdminApi('/api/admin/tts/settings', { method: 'POST', body: { settings: { pregenExclude: list } } });
    if (!r.ok) { showToast(`❌ ${r.data.error || '儲存失敗'}`, 'error', 4000); return false; }
    ttsAdmin.data = r.data;
    renderTtsExclude();
    showToast(msg, 'success', 2500);
    a11yAnnounce(msg);
    loadTtsAdminJobs(); // 排隊中的工作總句數會重算
    return true;
  }

  async function addTtsExclude(item) {
    const list = ttsExcludeList();
    if (list.some(e => item.path === e || item.path.startsWith(e + '/'))) { showToast(`「${item.name}」已在排除清單裡`, 'info', 2500); return; }
    // 加資料夾時，清單裡原本在它底下的單篇就不用再列
    const next = list.filter(e => !e.startsWith(item.path + '/')).concat(item.path);
    if (await saveTtsExclude(next, `已排除「${item.name}」，預先生成會跳過`)) { $('adminTtsExcludeInput').value = ''; renderTtsExcludeResults(); $('adminTtsExcludeInput').focus(); }
  }

  function collectTtsAdminSettings() {
    const num = (id) => Number($(id).value);
    const voices = [];
    let defaultVoice = '';
    $('adminTtsVoices').querySelectorAll('tbody tr[data-voice]').forEach(tr => {
      const on = tr.querySelector('.tts-v-on').checked;
      const id = tr.dataset.id;
      if (!on && !id) return; // 沒開放、也沒存過：不必記
      const v = {
        voice: tr.dataset.voice, enabled: on,
        name: trimTtsVoiceName(tr.querySelector('.tts-v-name').value.trim() || tr.dataset.voice),
        tags: tr.querySelector('.tts-v-tags').value.split(/[、,，\s]+/).map(x => x.trim()).filter(Boolean),
        rate: Number(tr.querySelector('.tts-v-rate').value) || 1,
        rev: Number(tr.querySelector('.tts-v-rev').value) || 1
      };
      if (id) v.id = id;
      voices.push(v);
      if (tr.querySelector('.tts-v-def').checked) defaultVoice = id || `__new:${v.voice}`;
    });
    const out = {
      enabled: $('adminTtsEnabled').checked, voices,
      maxSentenceChars: num('adminTtsMaxChars'), concurrency: num('adminTtsConcurrency'),
      readNotes: $('adminTtsReadNotes').checked, readMantra: $('adminTtsReadMantra').checked, readNonScripture: $('adminTtsReadNonScripture').checked,
      guestGenerate: $('adminTtsGuestGenerate').checked, perUserHour: num('adminTtsPerUser'), perIpHour: num('adminTtsPerIp'),
      warmup: $('adminTtsWarmup').checked, keepWarm: $('adminTtsKeepWarm').checked, keepWarmMinutes: num('adminTtsKeepWarmMinutes')
    };
    if (defaultVoice && !defaultVoice.startsWith('__new:')) out.defaultVoice = defaultVoice;
    const lock = (ttsAdmin.data && ttsAdmin.data.locked) || {};
    if (!lock.baseUrl) out.baseUrl = $('adminTtsBaseUrl').value.trim();
    out.voiceDir = $('adminTtsVoiceDir').value.trim();
    out.autoTranscribe = $('adminTtsAutoTranscribe').checked;
    out.asrModel = String($('adminTtsAsrModel').value || '').trim();
    if (!lock.model && $('adminTtsModel').value) out.model = $('adminTtsModel').value;
    if (!lock.cacheMb) out.cacheMb = num('adminTtsCacheMb');
    return { settings: out, newDefault: defaultVoice.startsWith('__new:') ? defaultVoice.slice(6) : '' };
  }

  async function saveTtsAdmin() {
    const btn = $('adminTtsSaveBtn'); btn.disabled = true;
    const { settings, newDefault } = collectTtsAdminSettings();
    let r = await ttsAdminApi('/api/admin/tts/settings', { method: 'POST', body: { settings, check: true } });
    // 新加入的音色被設成預設：存檔後才有代號，再存一次預設值
    if (r.ok && newDefault) {
      const v = r.data.settings.voices.find(x => x.voice === newDefault);
      if (v) r = await ttsAdminApi('/api/admin/tts/settings', { method: 'POST', body: { settings: { defaultVoice: v.id } } });
    }
    btn.disabled = false;
    if (!r.ok) { showToast(`❌ ${r.data.error || '儲存失敗'}`, 'error', 5000); return; }
    ttsAdmin.data = r.data; if (r.data.probe) ttsAdmin.probe = r.data.probe;
    markAdminSaved('tts');
    renderTtsAdmin();
    refreshTtsStatus(true).then(() => ttsScheduleRepaint());
    showToast(r.data.probe && !r.data.probe.ok ? `⚠️ 已儲存，但連不上 audio.cpp：${r.data.probe.error}` : '✅ 朗讀設定已儲存', r.data.probe && !r.data.probe.ok ? 'warning' : 'success', 4000);
  }

  async function loadTtsAdminCache() {
    const r = await ttsAdminApi('/api/admin/tts/cache');
    const el = $('adminTtsCacheStats');
    if (!r.ok) { el.innerHTML = `<div class="field-hint">${escHtml(r.data.error || '無法讀取快取')}</div>`; return; }
    const c = r.data;
    if (!c.available) { el.innerHTML = '<div class="field-hint">快取還沒有建立（設定好伺服器網址與模型、生成過音檔後才會出現）。</div>'; setAdminCardLight('ttscache', 'off', ''); return; }
    const pct = c.limitBytes ? Math.round(c.bytes / c.limitBytes * 100) : 0;
    const sum = (k) => (c.days || []).slice(0, 7).reduce((n, d) => n + (d[k] || 0), 0);
    const hits = sum('hits'), misses = sum('misses');
    const rate = hits + misses ? Math.round(hits / (hits + misses) * 100) : null;
    el.innerHTML = `
      <div class="field-hint">用量 <strong>${fmtTtsBytes(c.bytes)}</strong>／${fmtTtsBytes(c.limitBytes)}（${pct}%），${c.blobs.toLocaleString()} 個音檔，共 ${fmtTtsDuration(c.durationMs)}</div>
      <div class="field-hint">近 7 天：命中率 ${rate === null ? '—' : `${rate}%`}（${hits.toLocaleString()}／${(hits + misses).toLocaleString()} 句）、新生成 ${sum('generated').toLocaleString()} 句、失敗 ${sum('failed').toLocaleString()} 句</div>
      <div class="field-hint">生成佇列：處理中 ${c.queue.running}、排隊 ${c.queue.queued}　快取位置：<code>${escHtml(c.dir || '')}</code></div>`;
    setAdminCardLight('ttscache', pct >= 95 ? 'warn' : 'ok', pct >= 95 ? '快取將滿，最久沒播的音檔會被自動清除' : '');
  }


  /**
   * 預先生成工作的進度，用「句」算：已處理幾句／共幾句。經的長短差很多（一部大經就有幾千句），
   * 用「第幾部」算會讓進度條在大經上停很久。伺服器還沒算出總句數（sentencesTotal 為 null）時，
   * 先用篇數粗估百分比，文字只說已處理幾句。
   * @returns {{ done:number, total:number|null, pct:number, text:string }}
   */
  function ttsJobProgress(j) {
    const done = j.sentencesDone || 0;
    const total = j.sentencesTotal == null ? null : Math.max(j.sentencesTotal, done);
    let frac;
    if (j.state === 'done') frac = 1;
    else if (total) frac = done / total;
    else if (total === 0) frac = 0;
    else {
      const cur = j.current && j.current.total ? j.current : null;
      frac = j.files ? (j.fileIndex + (cur ? cur.done / cur.total : 0)) / j.files : 0;
    }
    const pct = Math.max(0, Math.min(100, Math.floor(frac * 100)));
    const text = total !== null
      ? `已處理 ${done.toLocaleString()}／${total.toLocaleString()} 句（${pct}%）`
      : `已處理 ${done.toLocaleString()} 句（總句數計算中）`;
    return { done, total, pct, text };
  }

  function renderTtsAdminJobs(d) {
    const el = $('adminTtsJobs');
    const voices = (ttsAdmin.data && ttsAdmin.data.settings.voices) || [];
    const vname = (id) => (voices.find(v => v.id === id) || {}).name || id;
    // 排序：生成中 → 排隊中（依實際執行順序）→ 已暫停 → 已結束（新的在前）。
    // 以前一律依建立時間，新排的工作和舊的已取消紀錄混在一起，同一個音色看起來像出現兩次。
    const rank = { running: 0, queued: 1, paused: 2 };
    const jobs = d.jobs.slice().sort((a, b) => {
      const ra = rank[a.state] ?? 3, rb = rank[b.state] ?? 3;
      if (ra !== rb) return ra - rb;
      return ra === 1 ? a.id - b.id : b.id - a.id;
    });
    const activeStates = ['running', 'queued', 'paused'];
    let queuePos = 0;
    el.innerHTML = jobs.length ? jobs.map(j => {
      const active = activeStates.includes(j.state);
      const ahead = j.state === 'queued' ? queuePos++ + (jobs.some(x => x.state === 'running') ? 1 : 0) : 0;
      const stateLabel = j.state === 'queued' && ahead ? `排隊中（前面還有 ${ahead} 個）` : (TTS_JOB_STATE[j.state] || j.state);
      const pausedHint = j.state === 'paused' ? '<div class="field-hint">已暫停：其他工作照常進行；按「繼續」會排回佇列，從停下的那一句接著做。</div>' : '';
      const cur = j.current && j.current.total ? `（目前：${escHtml(j.current.label || j.current.file.split('/').pop())} ${j.current.done}／${j.current.total} 句）` : '';
      const prog = ttsJobProgress(j);
      const acts = [];
      if (j.state === 'running' || j.state === 'queued') acts.push(['pause', '暫停']);
      if (j.state === 'paused') acts.push(['resume', '繼續']);
      if (j.state !== 'done' && j.state !== 'cancelled') acts.push(['cancel', '取消']);
      if ((j.state === 'done' || j.state === 'cancelled') && j.failed > 0) acts.push(['retry', '重試失敗的句子']);
      if (j.state !== 'running') acts.push(['delete', '移除紀錄']);
      // 完成報告：失敗的句子列出經名、行號、開頭幾個字和原因；被截斷（PR #250 起不存入快取）另外標出
      const fails = j.failures || [];
      const report = (j.state === 'done' || j.state === 'cancelled') ? `<div class="field-hint tts-job-report">${j.state === 'done' ? '✅ 完成' : '已取消'}：處理 ${j.sentencesDone.toLocaleString()} 句，新生成 ${j.generated.toLocaleString()} 句，原本已有 ${Math.max(0, j.sentencesDone - j.generated - j.failed).toLocaleString()} 句${j.failed ? `，<strong>失敗 ${j.failed} 句</strong>${j.truncated ? `（其中 ${j.truncated} 句聲音被截斷）` : ''}` : '，沒有失敗'}。</div>
        ${fails.length ? `<details class="tts-job-fails"><summary>看失敗的句子（${fails.length}${j.failed > fails.length ? `／${j.failed}` : ''}）</summary><ul>${fails.map(f => `<li><a href="/?file=${encodeURIComponent(f.path)}&line=${f.line}" target="_blank" rel="noopener">${escHtml(f.label)} 第 ${f.line} 行</a>「${escHtml(f.text)}」— ${escHtml(f.reason)}</li>`).join('')}</ul></details>` : ''}` : '';
      return `<div class="account-row tts-job" data-job="${j.id}">
        <div><strong>${escHtml(j.scope)}</strong>　${escHtml(vname(j.voice))}${j.pin ? '　📌 釘選' : ''}
          <div class="field-hint">${stateLabel}　${prog.text}；原本已有 ${Math.max(0, j.sentencesDone - j.generated - j.failed).toLocaleString()}、新生成 ${j.generated.toLocaleString()}、失敗 ${j.failed}${cur}${active && j.error ? `　⚠️ ${escHtml(j.error)}` : ''}</div>
          ${pausedHint}
          <progress max="100" value="${prog.pct}" aria-label="${escHtml(prog.total !== null ? `已處理 ${prog.done} 句，共 ${prog.total} 句，${prog.pct}%` : `已處理 ${prog.done} 句`)}"></progress>
          ${report}
        </div>
        <div class="account-inline-form">${acts.map(([a, label]) => `<button type="button" class="modal-btn ${a === 'cancel' ? 'cancel-btn' : 'secondary-btn'} small-btn" data-job-action="${a}" data-no-dirty>${label}</button>`).join('')}</div>
      </div>`;
    }).join('') : '<div class="field-hint">還沒有預先生成的工作。</div>';
    clearTimeout(ttsAdmin.jobsTimer);
    if (jobs.some(j => j.state === 'running' || j.state === 'queued') && getAdminCurrentPage() === 'tts') {
      ttsAdmin.jobsTimer = setTimeout(() => { if (getAdminCurrentPage() === 'tts') loadTtsAdminJobs(); }, 4000);
    }
  }

  async function loadTtsAdminJobs() {
    const r = await ttsAdminApi('/api/admin/tts/jobs');
    if (r.ok) renderTtsAdminJobs(r.data);
    else $('adminTtsJobs').innerHTML = `<div class="field-hint">${escHtml(r.data.error || '無法讀取預先生成工作')}</div>`;
  }

  /** 讀音校正頁的燈：有讀者回報「念錯了」還沒處理就亮黃燈（處理完的回報會被移除）。 */
  function updateTtsReportsLight(list) {
    const n = (list || []).length;
    setAdminCardLight('ttslexicon', n ? 'warn' : 'ok', n ? `${n} 則讀者回報念錯，待處理` : '沒有待處理的讀者回報');
  }

  async function refreshTtsReportsLight() {
    const d = ttsAdmin.data;
    if (d && !(d.settings.enabled || (d.settings.baseUrl && d.settings.model))) { setAdminCardLight('ttslexicon', 'off', '朗讀尚未設定'); return; }
    const r = await ttsAdminApi('/api/admin/tts/reports');
    if (r.ok) updateTtsReportsLight(r.data.reports || []);
  }

  /** 讀音校正：讀者回報念錯的句子。 */
  async function loadTtsAdminReports() {
    const tb = $('adminTtsReports') && $('adminTtsReports').querySelector('tbody');
    if (!tb) return;
    const r = await ttsAdminApi('/api/admin/tts/reports');
    if (!r.ok) { tb.innerHTML = `<tr><td colspan="6" class="field-hint">${escHtml(r.data.error || '無法讀取')}</td></tr>`; return; }
    const list = r.data.reports || [];
    updateTtsReportsLight(list);
    const vname = Object.fromEntries((r.data.voices || []).map(v => [v.id, v.name]));
    // 音色：回報當時記下的名稱優先（之後改名或移除仍看得出是哪個聲音），舊的回報只有 id 時用目前的名稱
    for (const x of list) x.voiceLabel = x.voiceName || (x.voice && vname[x.voice]) || x.voice || '';
    tb.innerHTML = list.map(x => {
      const doc = x.path.split('/').pop().replace(/\.md$/i, '');
      const renamed = x.voiceName && x.voice && vname[x.voice] && vname[x.voice] !== x.voiceName;
      const gone = x.voice && !vname[x.voice];
      return `<tr data-key="${escHtml(x.key)}"><td class="tts-report-sent"><div class="tts-report-text">${escHtml(x.text)}</div><div class="field-hint">${escHtml(doc)}</div></td>
        <td class="tts-report-voice" data-label="音色">${x.voiceLabel ? escHtml(x.voiceLabel) : '<span class="field-hint">（未記錄）</span>'}${renamed ? `<div class="field-hint">現名：${escHtml(vname[x.voice])}</div>` : ''}${gone ? '<div class="field-hint">已移除</div>' : ''}</td>
        <td class="tts-report-note" data-label="讀者備註">${escHtml(x.note || '—')}</td><td data-label="次數">${x.n}</td><td data-label="最後回報">${escHtml(new Date(x.lastAt).toLocaleString('zh-TW', { hour12: false }))}</td>
        <td class="tts-lex-act"><button type="button" class="modal-btn secondary-btn small-btn tts-rep-try" data-no-dirty aria-label="試聽這一句">試聽</button>
          <button type="button" class="modal-btn secondary-btn small-btn tts-rep-fill" data-no-dirty aria-label="把這一句放進下方試聽欄">放進試聽</button>
          <button type="button" class="modal-btn secondary-btn small-btn tts-rep-done" data-no-dirty aria-label="標為已處理">已處理</button></td></tr>`;
    }).join('') || '<tr><td colspan="6" class="field-hint">目前沒有讀者回報。</td></tr>';
    ttsAdmin.reports = list;
    const exp = $('adminTtsReportsExport'); if (exp) exp.disabled = !list.length;
    const cnt = $('adminTtsReportCount'); // 待處理數放在標題旁，一打開這頁就看得到
    if (cnt) { cnt.hidden = !list.length; cnt.textContent = list.length ? `${list.length} 則待處理` : ''; }
  }

  /** 讀者回報匯出成 CSV（含回報當時的音色 id 與名稱）；Excel 開啟要 BOM 才認得 UTF-8。 */
  function ttsReportsCsv(list) {
    const cell = v => { const t = String(v == null ? '' : v); return /[",\r\n]/.test(t) ? `"${t.replace(/"/g, '""')}"` : t; };
    const time = ms => (ms ? new Date(ms).toLocaleString('zh-TW', { hour12: false }) : '');
    const head = ['句子', '送去朗讀的文字', '檔案', '句序', '音色 id', '音色名稱', '讀者備註', '次數', '第一次回報', '最後回報'];
    const rows = list.map(x => [x.text, x.spoken, x.path, x.unit, x.voice, x.voiceLabel || x.voiceName || '', x.note, x.n, time(x.firstAt), time(x.lastAt)]);
    return '\ufeff' + [head, ...rows].map(r => r.map(cell).join(',')).join('\r\n') + '\r\n';
  }

  function exportTtsReportsCsv() {
    const list = ttsAdmin.reports || [];
    if (!list.length) { showToast('目前沒有讀者回報', 'info'); return; }
    const blob = new Blob([ttsReportsCsv(list)], { type: 'text/csv;charset=utf-8' });
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = `讀者回報-${new Date().toISOString().slice(0, 10)}.csv`;
    document.body.appendChild(a); a.click(); a.remove();
    setTimeout(() => URL.revokeObjectURL(a.href), 1000);
  }

  /** 讀音校正：自訂字典的文字框＋內建佛經讀音表。 */
  function applyTtsLexiconData(d) {
    ttsAdmin.lexicon = d;
    $('adminTtsLexicon').value = d.text;
    $('adminTtsLexiconInfo').textContent = `${d.count} 條，其中 ${d.replacements} 條改讀音${d.exists ? '' : '（目前是預設內容，尚未存檔）'}`;
    renderTtsBuiltinLexicon();
  }

  function renderTtsBuiltinLexicon() {
    const d = ttsAdmin.lexicon; const tb = $('adminTtsBuiltinTable') && $('adminTtsBuiltinTable').querySelector('tbody');
    if (!d || !tb) return;
    const on = !ttsAdmin.data || ttsAdmin.data.settings.builtinLexicon !== false;
    const q = ($('adminTtsBuiltinFilter').value || '').trim();
    const rows = (d.builtin || []).filter(r => !q || r.word.includes(q) || r.to.includes(q) || r.reading.includes(q) || r.source.includes(q));
    const active = (d.builtin || []).filter(r => !r.overridden).length;
    $('adminTtsBuiltinInfo').textContent = `共 ${(d.builtin || []).length} 條${on ? `，生效 ${active} 條` : '（目前關閉）'}`;
    if (d.rare && d.rare.count) $('adminTtsBuiltinInfo').textContent += `；罕見字讀音表 ${d.rare.count.toLocaleString()} 字（其中 ${d.rare.skipped.toLocaleString()} 字查無讀音、朗讀略過）`;
    tb.innerHTML = rows.map(r => {
      const state = !on ? '<span class="tts-lex-state off">已關閉</span>'
        : r.overridden ? `<span class="tts-lex-state off">${r.override === r.word ? '已停用' : `自訂：${escHtml(r.override)}`}</span> <button type="button" class="modal-btn secondary-btn small-btn tts-lex-enable" data-no-dirty data-word="${escHtml(r.word)}">恢復</button>`
        : `<span class="tts-lex-state on">生效</span> <button type="button" class="modal-btn secondary-btn small-btn tts-lex-disable" data-no-dirty data-word="${escHtml(r.word)}">停用</button>`;
      return `<tr class="${r.overridden || !on ? 'is-off' : ''}"><td><strong>${escHtml(r.word)}</strong></td><td>${escHtml(r.to)}</td><td class="tts-lex-bpmf">${escHtml(r.reading)}</td><td class="tts-lex-src">${escHtml(r.source)}</td>
        <td class="tts-lex-play"><button type="button" class="modal-btn secondary-btn small-btn tts-lex-try" data-no-dirty data-text="${escHtml(r.word)}" aria-label="試聽「${escHtml(r.word)}」校正後的讀法">校正後</button>
        <button type="button" class="modal-btn secondary-btn small-btn tts-lex-try" data-no-dirty data-raw="1" data-text="${escHtml(r.word)}" aria-label="試聽「${escHtml(r.word)}」照原字的讀法">原讀法</button></td>
        <td class="tts-lex-act">${state}</td></tr>`;
    }).join('') || '<tr><td colspan="6" class="field-hint">沒有符合的詞條。</td></tr>';
  }

  async function saveTtsLexiconText(text) {
    const r = await ttsAdminApi('/api/admin/tts/lexicon', { method: 'POST', body: { text } });
    if (!r.ok) { showToast(`❌ ${r.data.error || '儲存失敗'}`, 'error'); return false; }
    applyTtsLexiconData(r.data);
    if (r.data.refresh) renderTtsRefresh(r.data.refresh);
    return true;
  }

  /**
   * 讀音校正後的補生成：顯示這次改到的詞、已預先生成範圍裡讀法變了／缺音檔的句數，
   * 一鍵依原音色與釘選補生成，並把舊讀法的釘選音檔交回快取自動清理。
   */
  function renderTtsRefresh(d) {
    const box = $('adminTtsRefresh'); if (!box || !d) return;
    ttsAdmin.refresh = d;
    const text = $('adminTtsRefreshText'); const apply = $('adminTtsRefreshApply'); const scan = $('adminTtsRefreshScan');
    const r = d.result; const ch = d.changes || [];
    const words = ch.slice(0, 12).map(c => c.to ? `${escHtml(c.word)}→${escHtml(c.to)}` : `${escHtml(c.word)}（移除）`).join('、') + (ch.length > 12 ? ` 等 ${ch.length} 條` : '');
    let html = ''; let canApply = false;
    clearTimeout(ttsAdmin.refreshTimer);
    if (d.state === 'running') {
      html = '⏳ 正在比對已預先生成的經文，算出哪些句子要補生成…';
      ttsAdmin.refreshTimer = setTimeout(loadTtsRefresh, 1500);
    } else if (d.state === 'error') {
      html = `❌ 計算失敗：${escHtml(d.error || '')}`;
    } else if (r) {
      const groups = (r.groups || []).filter(g => g.usable && g.missing);
      if (!r.groups || !r.groups.length) html = '還沒有預先生成過任何經文。讀者播放時會直接用新的讀法現場生成，不用補。';
      else if (!r.missing && !r.stalePinned) html = `✅ 已預先生成的 ${r.files.toLocaleString()} 篇都是目前的讀法，不用補生成。`;
      else {
        const parts = [];
        if (r.missing) parts.push(`需要補生成 <strong>${r.missing.toLocaleString()} 句</strong>（${groups.map(g => `${escHtml(g.name)}${g.pin ? '・釘選' : ''} ${g.missing.toLocaleString()} 句`).join('、')}）`);
        if (r.stalePinned) parts.push(`另有 ${r.stalePinned.toLocaleString()} 個舊讀法的釘選音檔（約 ${formatBytes(r.staleBytes)}）會解除釘選，交給快取自動清理`);
        html = `已預先生成的 ${r.files.toLocaleString()} 篇裡，${ch.length ? `讀法變了的句子有 ${r.affected.toLocaleString()} 句；` : ''}${parts.join('；')}。`;
        if (r.missing) html += '<br><span class="field-hint">缺的句子也可能是先前生成失敗或經文內容改過；已有音檔的句子會直接跳過。</span>';
        canApply = true;
      }
    }
    if (ch.length) html = `<span class="tts-refresh-words">這次讀音訂正：${words}</span><br>` + html;
    if (d.applied && !canApply && d.state !== 'running') {
      const a = d.applied;
      html += `<br>已排入 ${a.jobs} 個補生成工作（共 ${a.sentences.toLocaleString()} 句），進度見「預先生成」${a.unpinned ? `；${a.unpinned.toLocaleString()} 個舊音檔已解除釘選` : ''}。`;
    }
    text.innerHTML = html;
    apply.hidden = !canApply;
    apply.textContent = r && r.missing ? `補生成 ${r.missing.toLocaleString()} 句${r.stalePinned ? '並清理舊音檔' : ''}` : '清理舊音檔';
    scan.disabled = d.state === 'running';
    box.hidden = !html;
  }

  async function loadTtsRefresh() {
    const r = await ttsAdminApi('/api/admin/tts/refresh');
    if (r.ok) renderTtsRefresh(r.data);
  }

  async function ttsLexiconPreview(text, raw, btn, voiceId) {
    // voiceId：讀者回報的「試聽」用回報時的音色（還開放的話），否則用試聽欄選的音色
    const sel = $('adminTtsPreviewVoice');
    const voice = voiceId && [...sel.options].some(o => o.value === voiceId) ? voiceId : sel.value;
    if (!voice) { showToast('請先在「朗讀」頁的音色表加入至少一個音色', 'warning', 4000); return; }
    if (btn) btn.disabled = true;
    const r = await ttsAdminApi('/api/admin/tts/preview', { method: 'POST', body: { voice, text, raw: !!raw } });
    if (btn) btn.disabled = false;
    if (!r.ok) { showToast(`❌ ${r.data.error || '試聽失敗'}`, 'error', 5000); return; }
    $('adminTtsPreviewSpoken').textContent = raw ? `照原字念：${r.data.spoken}` : `實際送去朗讀的文字：${r.data.spoken}（用目前已儲存的字典）`;
    ttsAdminPlay(r.data.url);
  }

  async function loadAdminTtsPane() {
    setupAdminTtsEvents();
    const r = await ttsAdminApi('/api/admin/tts/settings');
    if (!r.ok) { setAdminCardLight('tts', 'bad', r.data.error || '無法載入'); return; }
    ttsAdmin.data = r.data;
    renderTtsAdmin();
    const lx = await ttsAdminApi('/api/admin/tts/lexicon');
    if (lx.ok) applyTtsLexiconData(lx.data);
    await loadTtsRefresh();
    await loadTtsAdminReports();
    // 依序載入，不要一次湧出一批請求（API 有每秒 30 次的限流，後台開啟時其他頁也在載入）
    await loadTtsAdminCache();
    await loadTtsAdminJobs();
    if (r.data.settings.baseUrl) { // 最後才抓模型與音色清單（要連 audio.cpp，比較慢）
      const p = await ttsAdminApi('/api/admin/tts/health');
      if (p.ok) { ttsAdmin.probe = p.data; refreshTtsAdminAfterProbe(); }
    }
  }

  /** 抓回模型與音色清單後重畫，但不蓋掉使用者已經改過、還沒儲存的欄位。 */
  function refreshTtsAdminAfterProbe() {
    const dirty = adminDirtyEntries().some(([el]) => el.closest && el.closest('#adminPaneTts'));
    renderTtsAdminAsrModels($('adminTtsAsrModel') ? $('adminTtsAsrModel').value : undefined);
    renderTtsAdminHealth();
    if (!dirty) renderTtsAdminVoices();
  }

  function setupAdminTtsEvents() {
    if (ttsAdmin.wired) return;
    ttsAdmin.wired = true;
    $('adminTtsSaveBtn').addEventListener('click', saveTtsAdmin);
    $('adminTtsTranscribeBtn').addEventListener('click', async () => {
      const btn = $('adminTtsTranscribeBtn'); btn.disabled = true;
      const r = await ttsAdminApi('/api/admin/tts/voicedir/transcribe', { method: 'POST', body: {} });
      btn.disabled = false;
      if (!r.ok) { showToast(`❌ ${r.data.error || '無法開始'}`, 'error', 5000); return; }
      if (ttsAdmin.data) { ttsAdmin.data.voiceDir = r.data.voiceDir; renderTtsAdminVoiceDir(); }
      showToast(r.data.started ? '已開始補逐字稿' : '沒有缺逐字稿的錄音（或已經在跑）', 'info', 3000);
    });
    // 音色資料夾清單裡的逐字稿：儲存、重新 ASR
    $('adminTtsVoiceDirStatus').addEventListener('click', async (e) => {
      const btn = e.target.closest('.tts-vd-save, .tts-vd-asr, .tts-vd-trim'); if (!btn) return;
      const li = btn.closest('li[data-name]'); const name = li.dataset.name;
      if (btn.classList.contains('tts-vd-trim') && !confirm(`把「${name}」剪成約 20 秒？\n原檔與舊逐字稿會移到音色資料夾裡的「_原始錄音」子資料夾，剪好後自動用 ASR 重做逐字稿。`)) return;
      btn.disabled = true;
      let r;
      if (btn.classList.contains('tts-vd-trim')) {
        r = await ttsAdminApi('/api/admin/tts/voicedir/trim', { method: 'POST', body: { name } });
        if (r.ok) showToast(`✅ 「${name}」已從 ${Math.round(r.data.fromSec)} 秒剪成 ${r.data.toSec.toFixed(1)} 秒${r.data.atPause ? '（切在停頓處）' : ''}，原檔在 ${r.data.original}。正在用 ASR 重做逐字稿，請校對`, 'success', 8000);
      } else if (btn.classList.contains('tts-vd-save')) {
        const text = li.querySelector('textarea.tts-vd-text').value.trim();
        if (!text) { btn.disabled = false; showToast('逐字稿不可空白', 'error'); return; }
        r = await ttsAdminApi('/api/admin/tts/voicedir/transcript', { method: 'POST', body: { name, text } });
        if (r.ok) showToast(`✅ 已儲存「${name}」的逐字稿，audio.cpp 下一句就會用`, 'success', 3000);
      } else {
        r = await ttsAdminApi('/api/admin/tts/voicedir/transcribe', { method: 'POST', body: { name } });
        if (r.ok) showToast(r.data.started ? `已開始用 ASR 轉寫「${name}」` : 'ASR 正在處理別的錄音，請稍候', 'info', 3000);
      }
      btn.disabled = false;
      if (!r.ok) { showToast(`❌ ${r.data.error || '失敗'}`, 'error', 5000); return; }
      if (ttsAdmin.data) { ttsAdmin.data.voiceDir = r.data.voiceDir; renderTtsAdminVoiceDir(); }
    });
    $('adminTtsCheckBtn').addEventListener('click', async () => {
      const btn = $('adminTtsCheckBtn'); btn.disabled = true;
      const p = await ttsAdminApi('/api/admin/tts/health');
      btn.disabled = false;
      if (p.ok) { ttsAdmin.probe = p.data; const s = await ttsAdminApi('/api/admin/tts/settings'); if (s.ok) ttsAdmin.data = s.data; refreshTtsAdminAfterProbe(); updateTtsAdminLights(ttsAdmin.data); }
      showToast(p.ok && p.data.ok ? `✅ 連線正常：${p.data.models.length} 個朗讀模型、${p.data.voices.length} 個音色` : `❌ ${(p.data && p.data.error) || '連不上 audio.cpp'}`, p.ok && p.data.ok ? 'success' : 'error', 4000);
    });
    $('adminTtsAddVoiceBtn').addEventListener('click', () => {
      const name = $('adminTtsAddVoice').value.trim();
      if (!name || /[\/\\]|\.\./.test(name)) { showToast('音色名稱不可空白，也不可含路徑', 'error'); return; }
      const body = $('adminTtsVoices').querySelector('tbody');
      if (body.querySelector(`tr[data-voice="${CSS.escape(name)}"]`)) { showToast('這個音色已經在清單裡', 'info'); return; }
      if (!body.querySelector('tr[data-voice]')) body.innerHTML = '';
      body.insertAdjacentHTML('beforeend', ttsAdminVoiceRow({ voice: name, name: '', tags: [], rate: 1, rev: 1, enabled: true }, false, false));
      const cb = body.querySelector('tr[data-voice]:last-child .tts-v-on');
      rememberAdminField(cb, false); refreshAdminSaveBar(); // 新加的一列算作未儲存
      $('adminTtsAddVoice').value = '';
    });
    $('adminTtsVoices').addEventListener('click', async (e) => {
      const rm = e.target.closest('.tts-v-remove');
      if (rm) { // 參考錄音已刪除的音色：直接從白名單移除並存檔
        const voice = rm.closest('tr').dataset.voice;
        const voices = ttsAdmin.data.settings.voices.filter(v => v.voice !== voice);
        rm.disabled = true;
        const r = await ttsAdminApi('/api/admin/tts/settings', { method: 'POST', body: { settings: { voices } } });
        if (!r.ok) { rm.disabled = false; showToast(`❌ ${r.data.error || '移除失敗'}`, 'error', 5000); return; }
        ttsAdmin.data = r.data; renderTtsAdmin();
        refreshTtsStatus(true);
        showToast(`已移除 ${voice}`, 'success', 3000);
        return;
      }
      const b = e.target.closest('.tts-v-sample');
      if (!b) return;
      const tr = b.closest('tr'); const id = tr.dataset.id;
      b.disabled = true; const old = b.textContent; b.textContent = '…';
      const r = await ttsAdminApi('/api/admin/tts/sample', { method: 'POST', body: id ? { voice: id } : { voiceName: tr.dataset.voice } });
      b.disabled = false; b.textContent = old;
      if (r.ok) { ttsAdminPlay(r.data.url); return; }
      showToast(`❌ ${r.data.error || '試聽失敗'}`, 'error', r.data.code === 'NO_TRANSCRIPT' ? 8000 : 5000);
      if (r.data.code === 'NO_TRANSCRIPT') refreshTtsAdminVoiceDir(); // 顯示 ASR 進度，跑完自動更新
    });
    $('adminTtsRefreshScan').addEventListener('click', async () => {
      const r = await ttsAdminApi('/api/admin/tts/refresh', { method: 'POST', body: { action: 'scan' } });
      if (r.ok) renderTtsRefresh(r.data); else showToast(`❌ ${r.data.error || '無法計算'}`, 'error');
    });
    $('adminTtsRefreshApply').addEventListener('click', async () => {
      const b = $('adminTtsRefreshApply'); b.disabled = true;
      const r = await ttsAdminApi('/api/admin/tts/refresh', { method: 'POST', body: { action: 'apply' } });
      b.disabled = false;
      if (r.data && r.data.state) renderTtsRefresh(r.data);
      if (!r.ok) { showToast(`❌ ${r.data.error || '補生成失敗'}`, 'error', 4000); return; }
      showToast(r.data.ids.length ? `✅ 已排入補生成（${r.data.applied.sentences.toLocaleString()} 句）` : '✅ 已清理舊音檔', 'success', 3000);
      if (r.data.jobs) renderTtsAdminJobs(r.data.jobs);
    });
    $('adminTtsLexiconSaveBtn').addEventListener('click', async () => {
      if (await saveTtsLexiconText($('adminTtsLexicon').value)) showToast('✅ 讀音字典已儲存', 'success', 2500);
    });
    $('adminTtsPreviewBtn').addEventListener('click', () => {
      const text = $('adminTtsPreviewText').value.trim();
      if (!text) { $('adminTtsPreviewText').focus(); return; }
      ttsLexiconPreview(text, false, $('adminTtsPreviewBtn'));
    });
    $('adminTtsPreviewRawBtn').addEventListener('click', () => {
      const text = $('adminTtsPreviewText').value.trim();
      if (!text) { $('adminTtsPreviewText').focus(); return; }
      ttsLexiconPreview(text, true, $('adminTtsPreviewRawBtn'));
    });
    $('adminTtsBuiltinFilter').addEventListener('input', renderTtsBuiltinLexicon);
    $('adminTtsReportsExport').addEventListener('click', exportTtsReportsCsv);
    $('adminTtsReports').addEventListener('click', async (e) => {
      const tr = e.target.closest('tr[data-key]'); if (!tr) return;
      const x = (ttsAdmin.reports || []).find(r => r.key === tr.dataset.key); if (!x) return;
      if (e.target.closest('.tts-rep-try')) return ttsLexiconPreview(x.text, false, e.target.closest('button'), x.voice);
      if (e.target.closest('.tts-rep-fill')) { $('adminTtsPreviewText').value = x.text; $('adminTtsPreviewText').focus(); return; }
      if (e.target.closest('.tts-rep-done')) {
        const r = await ttsAdminApi('/api/admin/tts/reports/delete', { method: 'POST', body: { key: x.key } });
        if (r.ok) { showToast('已標為處理完成', 'success', 2000); loadTtsAdminReports(); } else showToast(`❌ ${r.data.error || '失敗'}`, 'error');
      }
    });
    $('adminTtsBuiltinTable').addEventListener('click', async (e) => {
      const t = e.target.closest('.tts-lex-try');
      if (t) return ttsLexiconPreview(t.dataset.text, t.dataset.raw === '1', t);
      const dis = e.target.closest('.tts-lex-disable'); const en = e.target.closest('.tts-lex-enable');
      const b = dis || en; if (!b) return;
      const w = b.dataset.word;
      let text = $('adminTtsLexicon').value.replace(/\s+$/, '');
      // 先拿掉這個詞原本的自訂行，再依需要加上「詞｜詞」
      text = text.split('\n').filter(line => { const k = line.trim().split(/[｜|]/)[0].trim(); return k !== w || !/[｜|]/.test(line); }).join('\n');
      if (dis) text += `\n${w}｜${w}`;
      b.disabled = true;
      if (await saveTtsLexiconText(text + '\n')) showToast(dis ? `已停用「${w}」的內建讀法` : `已恢復「${w}」的內建讀法`, 'success', 2500);
    });
    $('adminTtsBuiltinLexicon').addEventListener('change', async (e) => {
      const r = await ttsAdminApi('/api/admin/tts/settings', { method: 'POST', body: { settings: { builtinLexicon: e.target.checked } } });
      if (!r.ok) { e.target.checked = !e.target.checked; showToast(`❌ ${r.data.error || '儲存失敗'}`, 'error'); return; }
      ttsAdmin.data = r.data; renderTtsBuiltinLexicon(); loadTtsRefresh();
      showToast(e.target.checked ? '已啟用內建佛經讀音表' : '已關閉內建佛經讀音表', 'success', 2500);
    });
    $('adminTtsClearAllBtn').addEventListener('click', async () => {
      if (!confirm('確定要清除全部的朗讀音檔嗎？清除後要重新生成（很花時間），無法復原。')) return;
      const r = await ttsAdminApi('/api/admin/tts/cache/clear', { method: 'POST', body: { scope: 'all' } });
      if (r.ok) { showToast(`已清除 ${r.data.removed} 個音檔`, 'success'); loadTtsAdminCache(); } else showToast(`❌ ${r.data.error || '清除失敗'}`, 'error');
    });
    $('adminTtsClearPathBtn').addEventListener('click', async () => {
      const p = $('adminTtsClearPath').value.trim();
      if (!p) { $('adminTtsClearPath').focus(); return; }
      const r = await ttsAdminApi('/api/admin/tts/cache/clear', { method: 'POST', body: { scope: 'path', path: p } });
      if (r.ok) { showToast(`已清除這一篇的 ${r.data.removed} 個音檔`, 'success'); loadTtsAdminCache(); } else showToast(`❌ ${r.data.error || '清除失敗'}`, 'error');
    });
    $('adminTtsJobAddBtn').addEventListener('click', async () => {
      const scope = $('adminTtsJobScope').value.trim();
      if (!scope && !confirm('沒有填範圍，要預先生成整個經文庫嗎？這可能要好幾個月。')) return;
      const r = await ttsAdminApi('/api/admin/tts/jobs', { method: 'POST', body: { scope, voice: $('adminTtsJobVoice').value, pin: $('adminTtsJobPin').checked } });
      if (!r.ok) { showToast(`❌ ${r.data.error || '無法建立工作'}`, 'error', 5000); return; }
      $('adminTtsJobScope').value = '';
      renderTtsAdminJobs(r.data);
    });
    $('adminTtsExcludeInput').addEventListener('input', renderTtsExcludeResults);
    $('adminTtsExcludeInput').addEventListener('keydown', (e) => {
      if (e.key === 'Enter' && !e.isComposing && e.keyCode !== 229) { e.preventDefault(); $('adminTtsExcludeAddBtn').click(); }
      else if (e.key === 'ArrowDown') { const b = document.querySelector('#adminTtsExcludeResults .tts-ex-pick'); if (b) { e.preventDefault(); b.focus(); } }
      else if (e.key === 'Escape' && e.target.value) { e.target.value = ''; renderTtsExcludeResults(); }
    });
    $('adminTtsExcludeAddBtn').addEventListener('click', () => {
      const q = $('adminTtsExcludeInput').value.trim().replace(/^\/+|\/+$/g, '');
      if (!q) { $('adminTtsExcludeInput').focus(); return; }
      // 完整路徑（目錄樹裡的經或資料夾）直接加；不然取搜尋結果的第一筆
      const f = homeAllFiles().find(x => x.path === q);
      const d = !f && ttsExcludeFolders().find(x => x.path === q);
      const hit = f ? { path: f.path, name: f.name } : d ? { path: d.path, name: d.name } : (ttsAdmin.exHits || []).find(h => !ttsExcludeList().some(e => h.path === e || h.path.startsWith(e + '/')));
      if (hit) addTtsExclude(hit);
      else if (/\//.test(q) || /\.md$/i.test(q)) addTtsExclude({ path: q, name: q.split('/').pop().replace(/\.md$/i, '') });
      else showToast('找不到相符的經或資料夾', 'info', 2500);
    });
    $('adminTtsExcludeResults').addEventListener('click', (e) => {
      const b = e.target.closest('.tts-ex-pick'); if (!b || b.getAttribute('aria-disabled') === 'true') return;
      const h = (ttsAdmin.exHits || [])[Number(b.dataset.i)]; if (h) addTtsExclude(h);
    });
    $('adminTtsExcludeResults').addEventListener('keydown', (e) => {
      if (e.key !== 'ArrowDown' && e.key !== 'ArrowUp') return;
      const all = [...document.querySelectorAll('#adminTtsExcludeResults .tts-ex-pick')];
      const i = all.indexOf(document.activeElement); if (i < 0) return;
      e.preventDefault();
      if (e.key === 'ArrowUp' && i === 0) $('adminTtsExcludeInput').focus();
      else (all[i + (e.key === 'ArrowDown' ? 1 : -1)] || all[i]).focus();
    });
    $('adminTtsExcludeChips').addEventListener('click', async (e) => {
      const b = e.target.closest('.tts-ex-remove'); if (!b) return;
      const p = b.closest('[data-path]').dataset.path;
      const l = ttsExcludeLabel(p);
      b.disabled = true;
      if (!(await saveTtsExclude(ttsExcludeList().filter(x => x !== p), `已移除「${l.name}」，恢復預先生成`))) { b.disabled = false; return; }
      const first = document.querySelector('#adminTtsExcludeChips .tts-ex-remove');
      (first || $('adminTtsExcludeInput')).focus();
    });
    $('adminTtsLcEstimateBtn').addEventListener('click', async () => {
      const voices = ttsLcSelectedVoices();
      if (!voices.length) { showToast('請至少勾一個音色', 'info'); return; }
      const b = $('adminTtsLcEstimateBtn'); b.disabled = true;
      $('adminTtsLcEstimate').innerHTML = '<p class="field-hint">估算中…（逐句比對快取）</p>';
      const r = await ttsAdminApi('/api/admin/tts/jobs/estimate', { method: 'POST', body: { scope: 'listen:catalog', voices } });
      b.disabled = false;
      if (!r.ok) { $('adminTtsLcEstimate').innerHTML = `<p class="field-hint lc-err" role="alert">${escHtml(r.data.error || '無法估算')}</p>`; return; }
      ttsAdmin.lcVoices = voices;
      renderTtsLcEstimate(r.data);
      const start = $('adminTtsLcStartBtn'); (start || $('adminTtsLcCloseBtn')).focus();
    });
    $('adminTtsLcEstimate').addEventListener('click', async (e) => {
      const b = e.target.closest('button'); if (!b) return;
      if (b.id === 'adminTtsLcCloseBtn') { renderTtsLcEstimate(null); $('adminTtsLcEstimateBtn').focus(); return; }
      if (b.id !== 'adminTtsLcStartBtn') return;
      b.disabled = true;
      const r = await ttsAdminApi('/api/admin/tts/jobs', { method: 'POST', body: { scope: 'listen:catalog', voices: ttsAdmin.lcVoices || ttsLcSelectedVoices(), pin: $('adminTtsLcPin').checked } });
      if (!r.ok) { b.disabled = false; showToast(`❌ ${r.data.error || '無法建立工作'}`, 'error', 5000); return; }
      renderTtsLcEstimate(null);
      showToast(`✅ 已排入 ${r.data.ids.length} 個預先生成工作（聽經目錄）`, 'success');
      renderTtsAdminJobs(r.data);
    });
    $('adminTtsJobs').addEventListener('click', async (e) => {
      const b = e.target.closest('[data-job-action]');
      if (!b) return;
      const id = b.closest('[data-job]').dataset.job;
      const r = await ttsAdminApi(`/api/admin/tts/jobs/${id}`, { method: 'POST', body: { action: b.dataset.jobAction } });
      if (r.ok) renderTtsAdminJobs(r.data); else showToast(`❌ ${r.data.error || '操作失敗'}`, 'error');
    });
  }

    return { fmtTtsDuration, loadAdminTtsPane, refreshTtsAdminLight, refreshTtsReportsLight, renderTtsLcEstimate, ttsAdminApi, ttsAdminPregenVoices, ttsJobProgress };
  }

  const api = { create };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.MdwAdminTts = api;
})(typeof window !== 'undefined' ? window : globalThis);
