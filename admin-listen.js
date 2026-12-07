/* ================================================================
   mdWebview — 後台：聽經目錄（admin-listen.js）

   原 app.js §21.9：後台「聽經目錄」頁（#adminPaneListen，伺服器端 lib/listen-catalog.js）。
   拆檔規則見 ARCHITECTURE.md §0.1.1。需要的 app.js 工具由 app.js 第一次用到時
   以 create(host) 傳進來（host 列在下方 const {...} = host）。
   ================================================================ */
(function (root) {
  'use strict';

  function create(host) {
    const { a11yAnnounce, escHtml, homeAllFiles, isAdminNarrow, listenDuration, listenMinutes, listenRt, renderTtsLcEstimate, setAdminCardLight, showToast, ttsAdmin, ttsAdminApi, ttsAdminPregenVoices } = host;
    const $ = (id) => document.getElementById(id);
    const $$ = (sel, r) => (r || document).querySelectorAll(sel);

  //
  // 編輯的是一份本地副本（lcAdmin.cat），按「儲存」才送出；品卷由伺服器依目前的設定偵測
  // （POST /api/admin/listen/detect），所以畫面上的起點行號、長度和讀者端一致。
  // 自動分段時只存管理員的覆寫（改名、不收錄），以「開頭文字＋行號」對應，檔案改版也找得回來。
  // ═══════════════════════════════════════════════════════════
  const lcAdmin = { cat: null, saved: '', status: {}, sel: null, detect: null, detectKey: '', coverage: null, voice: '', voices: [], ttsReady: false, wired: false, editCat: null };
  const LC_SPLITS = [['auto', '自動・有品依品'], ['juan', '自動・依卷'], ['none', '不分段'], ['manual', '手動']];

  function lcDirty() { return !!lcAdmin.cat && JSON.stringify(lcAdmin.cat) !== lcAdmin.saved; }
  function lcItem() { return lcAdmin.cat && lcAdmin.cat.items.find(i => i.id === lcAdmin.sel); }
  function lcMarkDirty() { const d = $('lcDirty'); if (d) d.textContent = lcDirty() ? '有尚未儲存的變更' : ''; renderLcIssues(); }
  function lcNewId() { return Math.random().toString(16).slice(2, 12); }

  /** 加一部新的經到某個群組的最後（沒指定就是第一個群組），選起來、游標放到經文檔案。 */
  function lcAddItem(catId) {
    const c = lcAdmin.cat; if (!c || !c.categories.length) return;
    const cat = c.categories.find(x => x.id === catId) || c.categories[0];
    const it = { id: lcNewId(), name: '新的經', sub: '', cat: cat.id, path: '', enabled: true, split: 'auto', range: null, parts: [], trim: true };
    const dest = c.items.filter(x => x.cat === cat.id); const last = dest[dest.length - 1];
    c.items.splice(last ? c.items.indexOf(last) + 1 : c.items.length, 0, it);
    lcAdmin.sel = it.id; lcAdmin.detect = { error: '請填入經文檔案（可以從清單挑選）。' }; lcAdmin.detectKey = '';
    lcChanged(); renderLcList(); renderLcEdit(); renderLcParts(); renderLcGen();
    const p = $('lcPath'); if (p) p.focus();
    a11yAnnounce(`已在群組「${cat.name}」加入一部新的經`);
  }

  async function loadAdminListenPane() {
    setupAdminListenEvents();
    if (lcDirty()) return; // 有沒存的變更就不覆蓋
    const r = await ttsAdminApi('/api/admin/listen/catalog');
    if (!r.ok) { setAdminCardLight('listenlist', 'bad', r.data.error || '無法載入'); return; }
    lcApplyServer(r.data);
    // 用後台的朗讀設定（不是讀者端的 /api/tts/status）：「開放朗讀」關閉時也能看覆蓋率、預先生成
    const ts = await ttsAdminApi('/api/admin/tts/settings').catch(() => null);
    if (ts && ts.ok) ttsAdmin.data = ts.data;
    const d = ts && ts.ok ? ts.data : null;
    lcAdmin.voices = d ? ttsAdminPregenVoices(d) : []; // 含停用（未開放）的音色：可以先預先生成、看覆蓋率
    lcAdmin.ttsReady = !!(d && d.settings.baseUrl && d.settings.model && lcAdmin.voices.length);
    const def = d && lcAdmin.voices.find(v => v.id === d.settings.defaultVoice);
    lcAdmin.voice = def ? def.id : (lcAdmin.voices[0] ? lcAdmin.voices[0].id : '');
    const dl = $('lcPathList');
    if (dl && !dl.childElementCount) dl.innerHTML = homeAllFiles().map(f => `<option value="${escHtml(f.path)}"></option>`).join('');
    lcLoadCoverage();
  }

  function lcApplyServer(data) {
    lcAdmin.cat = JSON.parse(JSON.stringify(data.catalog));
    lcAdmin.saved = JSON.stringify(lcAdmin.cat);
    lcAdmin.status = data.status || {};
    if (!lcItem()) lcAdmin.sel = lcAdmin.cat.items.length ? lcAdmin.cat.items[0].id : null;
    lcAdmin.detect = null; lcAdmin.detectKey = '';
    renderLcAdmin();
    lcMarkDirty();
    updateListenCatalogLight(data);
  }

  /** 經目卡片（與導覽「聽經目錄」）的燈號：找不到檔案是紅燈、品卷對不到是黃燈。 */
  function updateListenCatalogLight(data) {
    const status = Object.values(data.status || {});
    const bad = status.filter(s => !s.ok).length;
    const warn = status.filter(s => s.ok && s.issues && s.issues.length).length;
    if (bad) setAdminCardLight('listenlist', 'bad', `${bad} 部經找不到檔案`);
    else if (warn) setAdminCardLight('listenlist', 'warn', `${warn} 部經有品卷對不到`);
    else setAdminCardLight('listenlist', 'ok', `${((data.catalog && data.catalog.items) || []).filter(i => i.enabled !== false).length} 部經顯示中${data.seeded ? '（預設經目，尚未存檔）' : ''}`);
  }

  function lcLight(it) {
    const s = lcAdmin.status[it.id];
    if (!s) return ['off', '尚未檢查（儲存後檢查）'];
    if (!s.ok) return ['bad', '找不到檔案'];
    if (s.issues && s.issues.length) return ['warn', '有品卷或節錄範圍對不到'];
    return ['ok', '正常'];
  }

  /**
   * 存檔前的檢查（和伺服器 lib/listen-catalog.js validateCatalog() 同樣的規則）：
   * errors 擋住儲存，warnings 只提示。每筆 { msg, cat?, item? }，清單上對應的群組／經會標紅或標黃。
   */
  function lcValidate(c) {
    const errors = []; const warnings = [];
    if (!c) return { errors, warnings };
    const t = (v) => String(v == null ? '' : v).trim();
    if (!c.categories.length) errors.push({ msg: '至少要有一個群組' });
    const names = new Set();
    for (const cat of c.categories) {
      const n = t(cat.name);
      if (!n) { errors.push({ msg: '有群組沒有名稱', cat: cat.id }); continue; }
      if (names.has(n)) errors.push({ msg: `群組名稱「${n}」重複`, cat: cat.id });
      names.add(n);
    }
    const seen = new Map();
    for (const it of c.items) {
      const n = t(it.name); const label = n || '（沒有名稱）'; const p = t(it.path);
      if (!n) errors.push({ msg: '有經沒有顯示名稱', item: it.id });
      if (!p) errors.push({ msg: `「${label}」沒有經文檔案`, item: it.id });
      else if (!/\.md$/i.test(p)) errors.push({ msg: `「${label}」的經文檔案要是 .md`, item: it.id });
      if (!c.categories.some(x => x.id === it.cat)) errors.push({ msg: `「${label}」不在任何群組裡`, item: it.id });
      if (p && it.enabled !== false) {
        const key = p + '|' + JSON.stringify(it.range || null);
        if (seen.has(key)) warnings.push({ msg: `「${label}」和「${seen.get(key)}」是同一個檔案的同一段`, item: it.id });
        else seen.set(key, label);
      }
    }
    for (const cat of c.categories) {
      if (t(cat.name) && !c.items.some(i => i.cat === cat.id && i.enabled !== false)) warnings.push({ msg: `群組「${t(cat.name)}」沒有顯示中的經，讀者頁不會出現`, cat: cat.id });
    }
    return { errors, warnings };
  }

  function renderLcIssues() {
    const box = $('lcIssues'); if (!box) return;
    const v = lcValidate(lcAdmin.cat);
    const li = (x, kind) => `<li class="${kind}"><button type="button" class="lc-issue-go" data-lc-go-item="${escHtml(x.item || '')}" data-lc-go-cat="${escHtml(x.cat || '')}" data-no-dirty>${escHtml(x.msg)}</button></li>`;
    box.hidden = !v.errors.length && !v.warnings.length;
    box.innerHTML = v.errors.length || v.warnings.length
      ? `<p class="lc-issues-title">${v.errors.length ? `有 ${v.errors.length} 個問題要先修正才能儲存` : '提醒'}</p><ul>${v.errors.map(x => li(x, 'err')).join('')}${v.warnings.map(x => li(x, 'warn')).join('')}</ul>`
      : '';
    const save = $('lcSaveBtn'); if (save) save.setAttribute('aria-describedby', v.errors.length ? 'lcIssues' : 'lcDirty');
    return v;
  }

  /** 顯示中的經數與總長度（用伺服器上次檢查的字數；沒存過的新經不算）。 */
  function lcTotals() {
    const c = lcAdmin.cat; if (!c) return '';
    const on = c.items.filter(i => i.enabled !== false && c.categories.some(x => x.id === i.cat));
    const chars = on.reduce((n, i) => n + ((lcAdmin.status[i.id] && lcAdmin.status[i.id].chars) || 0), 0);
    const unknown = on.filter(i => !(lcAdmin.status[i.id] && lcAdmin.status[i.id].ok)).length;
    return `${c.categories.length} 個群組・${on.length} 部經顯示中${chars ? `・全部讀完${listenDuration(chars)}` : ''}${unknown ? `（${unknown} 部儲存後才算得出長度）` : ''}`;
  }

  function renderLcList() {
    const box = $('lcList'); const c = lcAdmin.cat; if (!box || !c) return;
    const v = lcValidate(c);
    const badCat = new Set(v.errors.filter(x => x.cat).map(x => x.cat));
    const warnCat = new Set(v.warnings.filter(x => x.cat).map(x => x.cat));
    const badItem = new Set(v.errors.filter(x => x.item).map(x => x.item));
    const order = c.categories.map(cat => cat.id);
    box.innerHTML = c.categories.map((cat, ck) => {
      const items = c.items.filter(i => i.cat === cat.id);
      const editing = lcAdmin.editCat === cat.id;
      const name = cat.name.trim() || '（沒有名稱）';
      const prevCat = c.categories[ck - 1]; const nextCat = c.categories[ck + 1];
      const head = editing
        ? `<div class="lc-group-edit">
            <label><span>群組名稱</span><input type="text" class="lc-in" data-lc-cf="name" value="${escHtml(cat.name)}" maxlength="30" ${badCat.has(cat.id) ? 'aria-invalid="true"' : ''} data-no-dirty></label>
            <label><span>說明</span><input type="text" class="lc-in" data-lc-cf="note" value="${escHtml(cat.note || '')}" placeholder="讀者頁群組標題旁的小字（可空白）" maxlength="40" data-no-dirty></label>
            <button type="button" class="modal-btn submit-btn small-btn" data-lc-cact="done" data-no-dirty>完成</button>
          </div>`
        : `<div class="lc-group-head${badCat.has(cat.id) ? ' bad' : ''}">
            <span class="lc-group-title" role="heading" aria-level="4">${escHtml(name)}${cat.note ? `<small>${escHtml(cat.note)}</small>` : ''}</span>
            <span class="lc-group-count">${items.length} 部${warnCat.has(cat.id) && !badCat.has(cat.id) ? '・讀者看不到' : ''}</span>
            <button type="button" class="lc-mini" data-lc-cact="edit" data-no-dirty aria-label="改群組名稱 ${escHtml(name)}" title="改名稱與說明">✎</button>
            <button type="button" class="lc-mini" data-lc-cact="up" data-no-dirty aria-label="群組 ${escHtml(name)} 往上" title="整個群組往上" ${ck === 0 ? 'disabled' : ''}>⇡</button>
            <button type="button" class="lc-mini" data-lc-cact="down" data-no-dirty aria-label="群組 ${escHtml(name)} 往下" title="整個群組往下" ${ck === order.length - 1 ? 'disabled' : ''}>⇣</button>
            <button type="button" class="lc-mini" data-lc-cact="del" data-no-dirty aria-label="刪除群組 ${escHtml(name)}" title="刪除群組" ${c.categories.length < 2 ? 'disabled' : ''}>✕</button>
          </div>`;
      return `<section class="lc-group" data-lc-cat="${escHtml(cat.id)}" aria-label="群組 ${escHtml(name)}">${head}
        <ul class="lc-rows">${items.map((it, k) => {
          const [lv, lt] = badItem.has(it.id) ? ['bad', '要先修正才能儲存'] : lcLight(it); const s = lcAdmin.status[it.id];
          const info = it.range ? '節錄' : (s && s.ok && s.parts && s.parts.length ? `${s.parts.filter(p => !p.off).length} ${s.unit || '段'}` : '整部');
          // 群組裡第一部再往上＝移到上一個群組的最後；最後一部再往下＝移到下一個群組的最前
          const upTo = k === 0 && prevCat ? prevCat : null; const downTo = k === items.length - 1 && nextCat ? nextCat : null;
          const upLbl = upTo ? `把 ${it.name} 移到群組「${upTo.name}」` : `上移 ${it.name}`;
          const downLbl = downTo ? `把 ${it.name} 移到群組「${downTo.name}」` : `下移 ${it.name}`;
          return `<li class="lc-row${it.id === lcAdmin.sel ? ' sel' : ''}${it.enabled === false ? ' off' : ''}" data-lc-id="${escHtml(it.id)}">
            <span class="status-light ${lv}" role="img" aria-label="${escHtml(lt)}" title="${escHtml(lt)}"></span>
            <button type="button" class="lc-row-name" data-lc-act="select" data-no-dirty aria-current="${it.id === lcAdmin.sel ? 'true' : 'false'}">${escHtml(it.name || '（沒有名稱）')}<small>${escHtml(info)}${it.enabled === false ? '・不顯示' : ''}</small></button>
            <button type="button" class="lc-mini${upTo ? ' cross' : ''}" data-lc-act="up" data-no-dirty aria-label="${escHtml(upLbl)}" title="${escHtml(upTo ? `移到「${upTo.name}」` : '上移')}" ${k === 0 && !prevCat ? 'disabled' : ''}>↑</button>
            <button type="button" class="lc-mini${downTo ? ' cross' : ''}" data-lc-act="down" data-no-dirty aria-label="${escHtml(downLbl)}" title="${escHtml(downTo ? `移到「${downTo.name}」` : '下移')}" ${k === items.length - 1 && !nextCat ? 'disabled' : ''}>↓</button>
          </li>`;
        }).join('')}</ul>
        <button type="button" class="lc-add-in" data-lc-cact="additem" data-no-dirty>＋ 加入經到「${escHtml(name)}」</button>
      </section>`;
    }).join('') || '<p class="field-hint">還沒有群組。按「＋ 新增群組」。</p>';
    const tot = $('lcTotals'); if (tot) tot.textContent = lcTotals();
    renderLcIssues();
  }

  function renderLcEdit() {
    const box = $('lcEdit'); const it = lcItem(); if (!box) return;
    if (!it) { box.innerHTML = '<p class="field-hint">從左邊選一部經來編輯。</p>'; return; }
    const c = lcAdmin.cat; const d = lcAdmin.detect;
    const heads = d && d.headings ? d.headings : [];
    const opt = (h, cur) => `<option value="${escHtml(h.head)}|${h.line}" ${cur && cur.head === h.head && Math.abs((cur.line || h.line) - h.line) < 400 ? 'selected' : ''}>第 ${h.line} 行　${escHtml(h.head)}</option>`;
    box.innerHTML = `<h3 class="lc-edit-title">${escHtml(it.name)}</h3>
      <div class="lc-form">
        <label for="lcName">顯示名稱</label><input type="text" class="lc-in" id="lcName" data-lc-f="name" value="${escHtml(it.name)}" maxlength="60" data-no-dirty>
        <label for="lcSub">副標</label><input type="text" class="lc-in" id="lcSub" data-lc-f="sub" value="${escHtml(it.sub || '')}" maxlength="60" placeholder="譯者，例如：姚秦 鳩摩羅什 譯" data-no-dirty>
        <label for="lcCat">群組</label><select class="lc-in" id="lcCat" data-lc-f="cat" data-no-dirty>${c.categories.map(cat => `<option value="${escHtml(cat.id)}" ${cat.id === it.cat ? 'selected' : ''}>${escHtml(cat.name)}</option>`).join('')}</select>
        <label for="lcPath">經文檔案</label><div class="lc-path"><input type="text" class="lc-in" id="lcPath" data-lc-f="path" value="${escHtml(it.path)}" list="lcPathList" spellcheck="false" data-no-dirty><a class="modal-btn secondary-btn small-btn" href="/?file=${encodeURIComponent(it.path)}" target="_blank" rel="noopener">開啟</a></div>
        <span class="lc-label">顯示</span><label class="lc-check"><input type="checkbox" data-lc-f="enabled" ${it.enabled !== false ? 'checked' : ''} data-no-dirty> 在聽經頁顯示</label>
        <span class="lc-label" id="lcRangeLbl">範圍</span>
        <div><div class="lc-seg" role="radiogroup" aria-labelledby="lcRangeLbl">
          <label><input type="radio" name="lcRange" value="all" ${it.range ? '' : 'checked'} data-no-dirty> 整個檔案</label>
          <label><input type="radio" name="lcRange" value="part" ${it.range ? 'checked' : ''} data-no-dirty> 只取一段（節錄）</label></div>
          ${it.range ? `<div class="lc-range">
            <label>從 <select class="lc-in" data-lc-range="from" data-no-dirty>${heads.map(h => opt(h, it.range.from)).join('')}</select></label>
            <label>到（不含）<select class="lc-in" data-lc-range="to" data-no-dirty><option value="">檔案結尾</option>${heads.map(h => opt(h, it.range.to)).join('')}</select></label>
          </div>` : '<p class="field-hint">節錄例：普門品＝法華經第二十五品；普賢行願品＝四十華嚴卷四十。</p>'}
          <label class="lc-check"><input type="checkbox" data-lc-f="trim" ${it.trim !== false ? 'checked' : ''} data-no-dirty> 略過經前與經文中間他人寫的序、經後的後序與品目清單</label>
          <p class="field-hint">${lcSkippedHint(it, d)}</p>
        </div>
        <span class="lc-label" id="lcSplitLbl">分段方式</span>
        <div><div class="lc-seg" role="radiogroup" aria-labelledby="lcSplitLbl">${LC_SPLITS.map(([v, t]) => `<label><input type="radio" name="lcSplit" value="${v}" ${it.split === v ? 'checked' : ''} data-no-dirty> ${t}</label>`).join('')}</div>
          <p class="field-hint">${d && d.resolved ? (d.resolved.parts.length ? `偵測到 ${d.resolved.parts.length} ${escHtml(d.resolved.unit || '段')}；全部約 ${listenMinutes(d.resolved.chars)} 分鐘。` : `不分段；全部約 ${listenMinutes(d.resolved.chars)} 分鐘。`) : '偵測中…'}${it.split === 'manual' ? ' 手動：在下方用「＋ 加一段」挑每一段的開頭。' : ''}</p></div>
      </div>
      <div class="lc-edit-foot"><button type="button" class="modal-btn cancel-btn small-btn" data-lc-act="delete" data-no-dirty>從目錄移除這部經</button></div>`;
  }

  /** 自動略過了哪些（經名前的序、經名後的附錄），讓管理員看得到、不對可以關掉或改用節錄。 */
  function lcSkippedHint(it, d) {
    if (it.trim === false) return '整個範圍都讀，包括經名前的序與經後的附錄。';
    const sk = d && d.resolved && d.resolved.skipped;
    if (!sk) return '自動找「經名＋譯者」那一行當起點、最後一個經名行當終點。';
    const out = [];
    if (sk.head) out.push(`經前第 ${sk.head.line}–${sk.head.endLine - 1} 行（約 ${sk.head.chars} 字，從「${escHtml(sk.head.text)}」起）`);
    if (sk.tail) out.push(`經後第 ${sk.tail.line} 行起（約 ${sk.tail.chars} 字，從「${escHtml(sk.tail.text)}」起）`);
    for (const m of sk.mid || []) out.push(`經文中間第 ${m.line}–${m.endLine - 1} 行（約 ${m.chars} 字，「${escHtml(m.text)}」）`);
    return out.length ? '不讀：' + out.join('；') + '。' : '這部沒有序或附錄要略過。';
  }

  function renderLcParts() {
    const box = $('lcParts'); const it = lcItem(); if (!box) return;
    const d = lcAdmin.detect;
    if (!it) { box.innerHTML = ''; return; }
    if (!d) { box.innerHTML = '<p class="field-hint">讀取品卷中…</p>'; return; }
    if (d.error) { box.innerHTML = `<p class="field-hint lc-err">${escHtml(d.error)}</p>`; return; }
    const parts = d.resolved.parts; const manual = it.split === 'manual';
    const issues = (d.resolved.issues || []).map(x => x.replace(/^part:/, '對不到：').replace('range-start', '節錄的起點對不到').replace('range-end', '節錄的終點對不到'));
    let rows = ''; let lastJ = null;
    parts.forEach((p, i) => {
      if (p.juan && p.juan !== lastJ) { rows += `<tr class="lc-juan"><td colspan="6">${escHtml(p.juan)}</td></tr>`; lastJ = p.juan; }
      rows += `<tr data-lc-head="${escHtml(p.head)}" data-lc-line="${p.line}"${p.off ? ' class="off"' : ''}>
        <td><input type="checkbox" data-lc-pf="on" ${p.off ? '' : 'checked'} aria-label="收錄 ${escHtml(p.t)}" data-no-dirty></td>
        <td class="lc-num">${i + 1}</td>
        <td><input type="text" class="lc-in" data-lc-pf="title" value="${escHtml(p.t)}" aria-label="第 ${i + 1} 段讀者看到的名稱" maxlength="60" data-no-dirty></td>
        <td class="lc-num"><a href="/?file=${encodeURIComponent(d.path)}&line=${p.line}" target="_blank" rel="noopener" aria-label="在經文中查看第 ${p.line} 行">第 ${p.line} 行</a></td>
        <td class="lc-num">約 ${listenMinutes(p.chars)} 分</td>
        <td>${manual ? `<button type="button" class="lc-mini" data-lc-pact="del" data-no-dirty aria-label="刪除 ${escHtml(p.t)}">✕</button>` : ''}</td></tr>`;
    });
    const heads = d.headings || [];
    box.innerHTML = `<div class="lc-parts-head"><h3>品卷（${parts.filter(p => !p.off).length}）</h3>
        <button type="button" class="modal-btn secondary-btn small-btn" data-lc-act="redetect" data-no-dirty>重新偵測</button></div>
      ${issues.length ? `<p class="field-hint lc-err" role="alert">${issues.map(escHtml).join('；')}</p>` : ''}
      ${parts.length ? `<table class="lc-table"><thead><tr><th scope="col"><span class="tts-sr-only">收錄</span></th><th scope="col">#</th><th scope="col">讀者看到的名稱</th><th scope="col">起點</th><th scope="col">長度</th><th scope="col"><span class="tts-sr-only">操作</span></th></tr></thead><tbody>${rows}</tbody></table>`
        : `<p class="field-hint">${manual ? '還沒有分段。' : '這部經沒有偵測到品或卷，讀者會看到「從頭讀誦」整部。'}</p>`}
      ${manual ? `<div class="lc-addpart"><label for="lcAddPart">＋ 加一段，從</label>
        <select class="lc-in" id="lcAddPart" data-no-dirty><option value="">選一個標題或段首…</option>${heads.map(h => `<option value="${escHtml(h.head)}|${h.line}">第 ${h.line} 行　${escHtml(h.head)}</option>`).join('')}</select>
        <button type="button" class="modal-btn secondary-btn small-btn" data-lc-pact="add" data-no-dirty>加入</button></div>` : ''}`;
  }

  function renderLcGen() {
    const box = $('lcGen'); const it = lcItem(); if (!box) return;
    const cov = lcAdmin.coverage;
    const ttsOn = lcAdmin.ttsReady;
    const one = it && cov && cov.items ? cov.items[it.id] : null;
    const totals = cov && cov.items ? Object.values(cov.items).filter(Boolean).reduce((a, x) => ({ v: a.v + x.voiced, c: a.c + x.cached }), { v: 0, c: 0 }) : null;
    const pct = (x) => (x && x.voiced ? Math.floor(x.cached / x.voiced * 100) : 0);
    const voice = (lcAdmin.voices.find(v => v.id === lcAdmin.voice) || {}).name || lcAdmin.voice;
    box.innerHTML = `<div class="lc-parts-head"><h3>預先生成語音</h3><span class="field-hint">${voice ? `音色：${escHtml(voice)}（預設）` : ''}</span></div>
      ${!ttsOn ? '<p class="field-hint">還沒設定 audio.cpp 伺服器網址與模型，或沒有開放的音色。請先到「朗讀（TTS）」設定（不必打開「開放朗讀」）。</p>' : `
      <div class="lc-stat">
        <div><b>${one ? pct(one) + '%' : '—'}</b><span>這部經已生成${one ? `（${one.cached.toLocaleString()}／${one.voiced.toLocaleString()} 句）` : ''}</span></div>
        <div><b>${totals && totals.v ? Math.floor(totals.c / totals.v * 100) + '%' : '—'}</b><span>整個目錄已生成${totals ? `（${totals.c.toLocaleString()}／${totals.v.toLocaleString()} 句）` : ''}</span></div>
      </div>
      <div class="lc-bar" role="progressbar" aria-label="這部經已生成" aria-valuemin="0" aria-valuemax="100" aria-valuenow="${one ? pct(one) : 0}"><i style="width:${one ? pct(one) : 0}%"></i></div>
      <p class="field-hint">目錄裡的經最常被聽。先生成好，讀者按下就播，不用等。這裡用預設音色生成選中的這一部；整個目錄（可選多個音色、先估算時間與空間）在「朗讀（TTS）」頁的預先生成區。</p>
      <div class="lc-tool">
        <button type="button" class="modal-btn submit-btn small-btn" data-lc-act="gen-one" data-no-dirty ${it ? '' : 'disabled'}>預先生成這部經</button>
        <label class="lc-check"><input type="checkbox" id="lcGenPin" checked data-no-dirty> 釘選（不被自動清除）</label>
        <button type="button" class="modal-btn secondary-btn small-btn" data-lc-act="goto-gen-all" data-no-dirty>整個目錄：到朗讀頁選音色、估算後生成…</button>
      </div>`}`;
  }

  function renderLcAdmin() {
    renderLcList(); renderLcEdit(); renderLcParts(); renderLcGen();
    lcDetect();
  }

  /** 依目前（可能還沒存）的設定請伺服器偵測品卷；設定沒變就不重送。 */
  async function lcDetect(force) {
    const it = lcItem(); if (!it) return;
    const key = JSON.stringify([it.path, it.split, it.range, it.parts, it.trim !== false]);
    if (!force && key === lcAdmin.detectKey) return;
    lcAdmin.detectKey = key;
    const r = await ttsAdminApi('/api/admin/listen/detect', { method: 'POST', body: { path: it.path, split: it.split, range: it.range, parts: it.parts, trim: it.trim } });
    if (key !== lcAdmin.detectKey) return;
    lcAdmin.detect = r.ok ? r.data : { error: r.status === 404 ? '找不到這個檔案。請確認路徑（可以從清單挑選）。' : (r.data.error || '偵測失敗') };
    renderLcEdit(); renderLcParts();
  }

  async function lcLoadCoverage() {
    if (!lcAdmin.ttsReady) { renderLcGen(); return; }
    const r = await ttsAdminApi(`/api/admin/listen/coverage?voice=${encodeURIComponent(lcAdmin.voice)}`);
    lcAdmin.coverage = r.ok ? r.data : null;
    renderLcGen();
  }

  function lcChanged(opts) {
    lcMarkDirty();
    const o = opts || {};
    if (o.list) renderLcList();
    if (o.edit) renderLcEdit();
    if (o.detect) { lcAdmin.detect = null; renderLcParts(); lcDetect(); }
  }

  /** 自動分段的覆寫：只存跟偵測結果不同的（改名或不收錄）。 */
  function lcSetOverride(it, head, line, patch) {
    let ov = it.parts.find(o => o.head === head && Math.abs((o.line || line) - line) < 400);
    if (!ov) { ov = { head, line, title: '', on: true }; it.parts.push(ov); }
    Object.assign(ov, patch);
    if (it.split !== 'manual' && ov.on !== false && !ov.title) it.parts.splice(it.parts.indexOf(ov), 1); // 沒有覆寫就不存
  }

  function setupAdminListenEvents() {
    if (lcAdmin.wired) return;
    lcAdmin.wired = true;
    const pane = $('adminPaneListen');
    pane.addEventListener('click', async (e) => {
      const b = e.target.closest && e.target.closest('button'); if (!b || !lcAdmin.cat) return;
      const c = lcAdmin.cat;
      const row = b.closest('[data-lc-id]');
      const act = b.dataset.lcAct;
      if (row && act) {
        const id = row.dataset.lcId; const it = c.items.find(x => x.id === id);
        if (act === 'select') { lcAdmin.sel = id; lcAdmin.detect = null; lcAdmin.detectKey = ''; renderLcAdmin(); const n = $('lcName'); if (n && isAdminNarrow()) n.focus(); return; }
        if (act === 'up' || act === 'down') {
          const up = act === 'up';
          const same = c.items.filter(x => x.cat === it.cat); const k = same.indexOf(it); const other = same[k + (up ? -1 : 1)];
          let msg;
          if (other) {
            const a = c.items.indexOf(it); const bI = c.items.indexOf(other);
            c.items[a] = other; c.items[bI] = it;
            msg = `${it.name} 已${up ? '上移' : '下移'}`;
          } else {
            // 跨群組：移到上一個群組的最後，或下一個群組的最前
            const ck = c.categories.findIndex(x => x.id === it.cat); const to = c.categories[ck + (up ? -1 : 1)];
            if (!to) return;
            c.items.splice(c.items.indexOf(it), 1);
            const dest = c.items.filter(x => x.cat === to.id);
            it.cat = to.id;
            if (up) { const last = dest[dest.length - 1]; c.items.splice(last ? c.items.indexOf(last) + 1 : c.items.length, 0, it); }
            else { const first = dest[0]; c.items.splice(first ? c.items.indexOf(first) : c.items.length, 0, it); }
            msg = `${it.name} 已移到群組「${to.name}」`;
            if (id === lcAdmin.sel) renderLcEdit(); // 右邊的「群組」選單跟著變
          }
          lcChanged({ list: true });
          const nb = $('lcList').querySelector(`[data-lc-id="${CSS.escape(id)}"] [data-lc-act="${act}"]`);
          (nb && !nb.disabled ? nb : $('lcList').querySelector(`[data-lc-id="${CSS.escape(id)}"] .lc-row-name`)).focus();
          a11yAnnounce(msg);
          return;
        }
      }
      if (act === 'delete') {
        const it = lcItem(); if (!it) return;
        if (!confirm(`從聽經目錄移除「${it.name}」？（經文檔案不會被刪除）`)) return;
        c.items.splice(c.items.indexOf(it), 1);
        lcAdmin.sel = c.items.length ? c.items[0].id : null; lcAdmin.detect = null; lcAdmin.detectKey = '';
        lcChanged(); renderLcAdmin(); return;
      }
      if (act === 'redetect') { lcDetect(true); return; }
      if (act === 'gen-one') {
        const it = lcItem();
        if (lcDirty()) { showToast('請先儲存目錄，再預先生成', 'info'); return; }
        const r = await ttsAdminApi('/api/admin/tts/jobs', { method: 'POST', body: { scope: it.path, voice: lcAdmin.voice, pin: !!($('lcGenPin') && $('lcGenPin').checked) } });
        if (r.ok) showToast(`✅ 已排入預先生成（${it.name}）`, 'success'); else showToast(`❌ ${r.data.error || '無法排入'}`, 'error');
        return;
      }
      // 整個目錄只有一個入口：朗讀頁的「🎧 聽經目錄」區（可選音色、先估算），這裡帶過去
      if (act === 'goto-gen-all') {
        if (lcDirty()) { showToast('請先儲存目錄，再預先生成', 'info'); return; }
        const nav = document.querySelector('#adminShell .admin-nav-item[data-page="tts"]'); if (nav) nav.click();
        setTimeout(() => { const t = $('adminTtsLcGenTitle'); if (t) { t.scrollIntoView({ block: 'center' }); const f = document.querySelector('#adminTtsLcVoices input'); if (f) f.focus({ preventScroll: true }); } }, 300);
        return;
      }
      const pact = b.dataset.lcPact; const it = lcItem();
      if (pact && it) {
        if (pact === 'add') {
          const v = $('lcAddPart').value; if (!v) return;
          const i = v.lastIndexOf('|'); const head = v.slice(0, i); const line = Number(v.slice(i + 1));
          if (!it.parts.some(p => p.head === head && p.line === line)) it.parts.push({ head, line, title: head, on: true });
          it.parts.sort((x, y) => x.line - y.line);
          lcChanged({ detect: true, list: true }); return;
        }
        if (pact === 'del') {
          const tr = b.closest('tr'); const head = tr.dataset.lcHead; const line = Number(tr.dataset.lcLine);
          it.parts = it.parts.filter(p => !(p.head === head && Math.abs(p.line - line) < 400));
          lcChanged({ detect: true, list: true }); return;
        }
      }
      const cact = b.dataset.lcCact;
      if (cact) {
        const sec = b.closest('[data-lc-cat]'); const k = sec ? c.categories.findIndex(x => x.id === sec.dataset.lcCat) : -1;
        const cat = c.categories[k];
        const focusCat = (cid, sel) => { const el = $('lcList').querySelector(`[data-lc-cat="${CSS.escape(cid)}"] ${sel}`); if (el) { el.focus(); if (el.select) el.select(); } };
        if (cact === 'add') {
          const nc = { id: lcNewId(), name: '新群組', note: '' };
          c.categories.push(nc); lcAdmin.editCat = nc.id;
          lcChanged({ list: true, edit: true });
          focusCat(nc.id, '[data-lc-cf="name"]');
          return;
        }
        if (!cat) return;
        if (cact === 'edit') { lcAdmin.editCat = cat.id; renderLcList(); focusCat(cat.id, '[data-lc-cf="name"]'); return; }
        if (cact === 'done') { lcAdmin.editCat = null; lcChanged({ list: true, edit: true }); focusCat(cat.id, '[data-lc-cact="edit"]'); return; }
        if (cact === 'additem') { lcAddItem(cat.id); return; }
        if (cact === 'up' || cact === 'down') {
          const j = k + (cact === 'up' ? -1 : 1); if (j < 0 || j >= c.categories.length) return;
          [c.categories[k], c.categories[j]] = [c.categories[j], c.categories[k]];
          lcChanged({ list: true, edit: true });
          const nb = $('lcList').querySelector(`[data-lc-cat="${CSS.escape(cat.id)}"] [data-lc-cact="${cact}"]`);
          (nb && !nb.disabled ? nb : $('lcList').querySelector(`[data-lc-cat="${CSS.escape(cat.id)}"] [data-lc-cact="edit"]`)).focus();
          a11yAnnounce(`群組「${cat.name}」已${cact === 'up' ? '上移' : '下移'}`);
          return;
        }
        if (cact === 'del') {
          if (c.categories.length < 2) return;
          const inside = c.items.filter(i => i.cat === cat.id);
          const to = c.categories[k - 1] || c.categories[k + 1];
          if (inside.length && !confirm(`群組「${cat.name}」裡還有 ${inside.length} 部經。刪除群組後，這些經會移到「${to.name}」。（經文檔案不會被刪除）`)) return;
          // 移到目的群組的最後，順序不變
          for (const it of inside) { c.items.splice(c.items.indexOf(it), 1); it.cat = to.id; }
          const dest = c.items.filter(x => x.cat === to.id); const last = dest[dest.length - 1];
          c.items.splice(last ? c.items.indexOf(last) + 1 : c.items.length, 0, ...inside);
          c.categories.splice(k, 1);
          if (lcAdmin.editCat === cat.id) lcAdmin.editCat = null;
          lcChanged({ list: true, edit: true });
          focusCat(to.id, '[data-lc-cact="edit"]');
          a11yAnnounce(`已刪除群組「${cat.name}」${inside.length ? `，${inside.length} 部經移到「${to.name}」` : ''}`);
          return;
        }
      }
    });
    pane.addEventListener('input', (e) => {
      const t = e.target; const it = lcItem();
      if (t.dataset.lcF && it && (t.dataset.lcF === 'name' || t.dataset.lcF === 'sub')) {
        it[t.dataset.lcF] = t.value;
        if (t.dataset.lcF === 'name') { const h = $('lcEdit').querySelector('.lc-edit-title'); if (h) h.textContent = t.value; }
        lcMarkDirty(); return;
      }
      if (t.dataset.lcCf) {
        const cat = lcAdmin.cat.categories.find(x => x.id === t.closest('[data-lc-cat]').dataset.lcCat);
        if (cat) { cat[t.dataset.lcCf] = t.value; lcMarkDirty(); }
        return;
      }
      if (t.dataset.lcPf === 'title' && it) {
        const tr = t.closest('tr');
        lcSetOverride(it, tr.dataset.lcHead, Number(tr.dataset.lcLine), { title: t.value.trim() });
        lcMarkDirty();
      }
    });
    pane.addEventListener('keydown', (e) => {
      if (e.key !== 'Enter' && e.key !== 'Escape') return;
      const t = e.target; if (!t.dataset || !t.dataset.lcCf) return;
      e.preventDefault();
      const done = t.closest('[data-lc-cat]') && t.closest('[data-lc-cat]').querySelector('[data-lc-cact="done"]');
      if (done) done.click();
    });
    pane.addEventListener('change', (e) => {
      const t = e.target; const it = lcItem(); if (!lcAdmin.cat) return;
      if (t.dataset.lcCf) { lcChanged({ edit: true }); return; } // 名稱改完：右邊「群組」選單跟著變；清單等按「完成」再重畫，不搶焦點
      if (!it) return;
      if (t.dataset.lcF === 'cat') { // 換群組：排到新群組的最後
        const c = lcAdmin.cat; c.items.splice(c.items.indexOf(it), 1); it.cat = t.value;
        const dest = c.items.filter(x => x.cat === it.cat); const last = dest[dest.length - 1];
        c.items.splice(last ? c.items.indexOf(last) + 1 : c.items.length, 0, it);
        lcChanged({ list: true }); return;
      }
      if (t.dataset.lcF === 'name') { renderLcList(); return; }
      if (t.dataset.lcF === 'enabled') { it.enabled = t.checked; lcChanged({ list: true }); return; }
      if (t.dataset.lcF === 'trim') { it.trim = t.checked; lcChanged({ edit: true, detect: true }); return; }
      if (t.dataset.lcF === 'path') { it.path = t.value.trim(); it.parts = it.split === 'manual' ? [] : it.parts; it.range = null; lcChanged({ edit: true, detect: true }); return; }
      if (t.name === 'lcRange') {
        if (t.value === 'all') it.range = null;
        else { const h = (lcAdmin.detect && lcAdmin.detect.headings || [])[0]; it.range = { from: h ? { head: h.head, line: h.line } : { head: '', line: 1 }, to: null }; it.split = 'none'; }
        lcChanged({ edit: true, detect: true }); return;
      }
      if (t.dataset.lcRange) {
        const v = t.value; const i = v.lastIndexOf('|');
        const a = v ? { head: v.slice(0, i), line: Number(v.slice(i + 1)) } : null;
        if (t.dataset.lcRange === 'from' && a) it.range.from = a; else if (t.dataset.lcRange === 'to') it.range.to = a;
        lcChanged({ detect: true }); return;
      }
      if (t.name === 'lcSplit') {
        const was = it.split; it.split = t.value;
        if (t.value === 'manual' && was !== 'manual' && lcAdmin.detect) { // 從偵測結果開始手動調整
          it.parts = lcAdmin.detect.resolved.parts.map(p => ({ head: p.head, line: p.line, title: p.t, on: !p.off }));
        } else if (was === 'manual' && t.value !== 'manual') it.parts = [];
        lcChanged({ detect: true, list: true }); return;
      }
      if (t.dataset.lcPf === 'on') {
        const tr = t.closest('tr');
        lcSetOverride(it, tr.dataset.lcHead, Number(tr.dataset.lcLine), { on: t.checked });
        tr.classList.toggle('off', !t.checked);
        lcChanged({ detect: true, list: true }); return;
      }
      if (t.dataset.lcPf === 'title') lcDetect();
    });
    $('lcAddBtn').addEventListener('click', () => { const cur = lcItem(); lcAddItem(cur ? cur.cat : null); });
    $('lcAddCatBtn').addEventListener('click', () => {
      const c = lcAdmin.cat; if (!c) return;
      const nc = { id: lcNewId(), name: '新群組', note: '' };
      c.categories.push(nc); lcAdmin.editCat = nc.id;
      lcChanged({ list: true, edit: true });
      const el = $('lcList').querySelector(`[data-lc-cat="${CSS.escape(nc.id)}"] [data-lc-cf="name"]`); if (el) { el.focus(); el.select(); }
    });
    $('lcIssues').addEventListener('click', (e) => {
      const b = e.target.closest('.lc-issue-go'); if (!b) return;
      if (b.dataset.lcGoItem) {
        lcAdmin.sel = b.dataset.lcGoItem; lcAdmin.detect = null; lcAdmin.detectKey = ''; renderLcAdmin();
        const f = $('lcName'); if (f) { f.scrollIntoView({ block: 'center' }); f.focus(); }
      } else if (b.dataset.lcGoCat) {
        lcAdmin.editCat = b.dataset.lcGoCat; renderLcList();
        const f = $('lcList').querySelector(`[data-lc-cat="${CSS.escape(b.dataset.lcGoCat)}"] [data-lc-cf="name"]`); if (f) { f.scrollIntoView({ block: 'center' }); f.focus(); }
      }
    });
    $('lcRevertBtn').addEventListener('click', () => {
      if (!lcDirty()) return;
      lcAdmin.cat = JSON.parse(lcAdmin.saved); if (!lcItem()) lcAdmin.sel = lcAdmin.cat.items.length ? lcAdmin.cat.items[0].id : null;
      lcAdmin.detect = null; lcAdmin.detectKey = ''; renderLcAdmin(); lcMarkDirty();
      a11yAnnounce('已放棄變更');
    });
    $('lcPreviewBtn').addEventListener('click', () => window.open('/?listen', '_blank', 'noopener'));
    $('lcSaveBtn').addEventListener('click', async () => {
      const c = lcAdmin.cat; if (!c) return;
      const v = lcValidate(c);
      if (v.errors.length) {
        renderLcIssues(); showToast(`還有 ${v.errors.length} 個問題，修正後才能儲存`, 'warning');
        const first = $('lcIssues').querySelector('.err .lc-issue-go'); if (first) first.focus();
        return;
      }
      lcAdmin.editCat = null;
      const btn = $('lcSaveBtn'); btn.disabled = true;
      const r = await ttsAdminApi('/api/admin/listen/catalog', { method: 'POST', body: { catalog: c } });
      btn.disabled = false;
      if (!r.ok) { showToast(`❌ ${r.data.error || '儲存失敗'}`, 'error', 5000); return; }
      lcApplyServer(r.data);
      listenRt.data = null; // 讀者頁下次重新讀取
      renderTtsLcEstimate(null); // 朗讀頁的「預先生成聽經目錄」估算是舊目錄的，收起來重估
      showToast('✅ 聽經目錄已儲存', 'success');
      lcLoadCoverage();
    });
  }

    return { loadAdminListenPane, updateListenCatalogLight };
  }

  const api = { create };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.MdwAdminListen = api;
})(typeof window !== 'undefined' ? window : globalThis);
