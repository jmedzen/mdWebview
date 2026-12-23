/* ================================================================
   mdWebview — 後台：圖表工具、硬體監控、網站需求熱度（admin-monitor.js）

   原 app.js §21.3、§21.4 前半：SVG 互動圖表工具（computeNiceScale、monotonePath、
   renderInteractiveChart）、硬體監控儀表板、網站需求熱度（/api/admin/load）。
   拆檔規則見 ARCHITECTURE.md §0.1.1。需要的 app.js 工具由 app.js 第一次用到時
   以 create(host) 傳進來（host 列在下方 const {...} = host）。
   ================================================================ */
(function (root) {
  'use strict';

  function create(host) {
    const { escHtml, formatBytes, formatTimestampWithTZ, formatUptime, getEffectiveTimezone, hwLoad, isDictIndexRebuildPolling, isIndexRebuildPolling, refreshTtsAdminLight, shareSlotLabel, showToast, ttsAdmin, updateHardwarePageLight } = host;
    const $ = (id) => document.getElementById(id);
    const $$ = (sel, r) => (r || document).querySelectorAll(sel);

  // ── §21.3 SVG Visualizations & Chart Helpers ───────────────────
  // 純計算 + DOM 繪製，不碰網路與 state；computeNiceScale / monotonePath
  // 由 tests/test-analytics-chart.test.js 直接抽出來實跑驗證。

  /**
   * 選擇「好看」的 Y 軸步長：一定是整數、且剛好涵蓋最大值。
   *
   * 舊版用 Math.round(maxY / 3 * i) 直接算刻度，當 maxY 很小（例如 1）時
   * 會產生 0, 0, 1, 1 這種重複刻度；較大的數字也落在不整齊的間隔上。
   */
  function computeNiceScale(maxValue, tickCount = 4) {
    const safeMax = Math.max(1, Math.ceil(maxValue));
    const rawStep = safeMax / tickCount;
    const exp = Math.pow(10, Math.floor(Math.log10(rawStep)));
    const frac = rawStep / exp;
    // 2.5 也列入，否則 100 這種常見最大值會被推到 0/50/100 三個稀疏刻度，
    // 而不是 0/25/50/75/100 五個。
    const niceFrac = frac <= 1 ? 1 : frac <= 2 ? 2 : frac <= 2.5 ? 2.5 : frac <= 5 ? 5 : 10;
    // 這些都是「次數」，步長至少為 1，否則會出現 0.5 這種無意義刻度。
    const step = Math.max(1, Math.round(niceFrac * exp));
    return { max: Math.ceil(safeMax / step) * step, step };
  }

  /**
   * 單調三次曲線（Fritsch–Carlson）。
   *
   * 比直線柔和，又不像 Catmull–Rom 會在劇烈起伏處 overshoot 到負值——
   * 那會讓折線畫到座標軸下方，看起來像資料出錯。
   */
  function monotonePath(points) {
    const n = points.length;
    if (n === 0) return '';
    if (n === 1) return `M ${points[0].x},${points[0].y}`;
    if (n === 2) {
      return `M ${points[0].x},${points[0].y} L ${points[1].x},${points[1].y}`;
    }

    const dx = [];
    const slope = [];
    for (let i = 0; i < n - 1; i++) {
      dx[i] = points[i + 1].x - points[i].x;
      slope[i] = dx[i] === 0 ? 0 : (points[i + 1].y - points[i].y) / dx[i];
    }

    const tangent = new Array(n);
    tangent[0] = slope[0];
    for (let i = 1; i < n - 1; i++) {
      // 相鄰斜率異號（或為 0）時取 0，形成平坦的極值，避免 overshoot
      tangent[i] = slope[i - 1] * slope[i] <= 0 ? 0 : (slope[i - 1] + slope[i]) / 2;
    }
    tangent[n - 1] = slope[n - 2];

    for (let i = 0; i < n - 1; i++) {
      if (slope[i] === 0) {
        tangent[i] = 0;
        tangent[i + 1] = 0;
        continue;
      }
      const a = tangent[i] / slope[i];
      const b = tangent[i + 1] / slope[i];
      const s = a * a + b * b;
      if (s > 9) {
        const tau = 3 / Math.sqrt(s);
        tangent[i] = tau * a * slope[i];
        tangent[i + 1] = tau * b * slope[i];
      }
    }

    let d = `M ${points[0].x.toFixed(1)},${points[0].y.toFixed(1)}`;
    for (let i = 0; i < n - 1; i++) {
      const h = dx[i];
      const c1x = points[i].x + h / 3;
      const c1y = points[i].y + (tangent[i] * h) / 3;
      const c2x = points[i + 1].x - h / 3;
      const c2y = points[i + 1].y - (tangent[i + 1] * h) / 3;
      d += ` C ${c1x.toFixed(1)},${c1y.toFixed(1)} ${c2x.toFixed(1)},${c2y.toFixed(1)} ` +
           `${points[i + 1].x.toFixed(1)},${points[i + 1].y.toFixed(1)}`;
    }
    return d;
  }

  /**
   * 後台「數據分析」共用互動圖表：畫風與互動都以「全站流量與檢索動態趨勢圖」為準。
   *   - 平滑曲線（monotonePath）、主線下方漸層面積與柔光、虛線格線
   *   - 整片垂直感應區：滑鼠／手指在任一高度都對應到最近的那一格，
   *     顯示垂直游標線、聚焦點，提示框放在游標線側邊
   *   - 長條（可堆疊）用同一套格線、游標與提示框，聚焦那一格會亮起底帶
   *
   * series = [{ name, values, type: 'line'|'bar', tone, dashed, area, format, axis }]
   *   format(v)：提示框顯示的數值文字（例如分鐘換成「1 小時 5 分」）；opts.yFormat(v) 換 Y 軸刻度文字
   *   axis: 'right'：改用右側第二條 Y 軸（單位不同的數據畫在同一張圖，例如次數＋收聽時間）；
   *     右軸刻度與左軸格線對齊，刻度字跟著該數列的顏色，opts.y2Format(v) 換右軸刻度文字
   *   tone：accent | cyan | success | amber | violet | muted
   *   （顏色全走 CSS class；accent/success/muted 跟著主題變數）
   * 依容器實際寬度決定 viewBox 寬，字級在手機上不會被縮成看不見；
   * 容器尺寸改變（切頁、轉向）時以 ResizeObserver 自動重畫。
   */
  const ICHART_TONES = ['accent', 'cyan', 'success', 'amber', 'violet', 'muted'];
  let ichartSeq = 0;

  function renderInteractiveChart(wrapper, opts) {
    if (!wrapper) return;
    wrapper._ichartOpts = opts;
    if (!wrapper._ichartRo && typeof ResizeObserver === 'function') {
      wrapper._ichartRo = new ResizeObserver(() => {
        const w = Math.round(wrapper.clientWidth);
        if (w > 0 && wrapper._ichartOpts && Math.abs(w - (wrapper._ichartW || 0)) > 8) {
          renderInteractiveChart(wrapper, wrapper._ichartOpts);
        }
      });
      wrapper._ichartRo.observe(wrapper);
    }

    const labels = Array.isArray(opts.labels) ? opts.labels : [];
    const count = labels.length;
    if (count === 0) {
      wrapper._ichartW = 0;
      wrapper.innerHTML = `<div class="panel-placeholder"><span class="placeholder-icon">📊</span>` +
        `<span>${escHtml(opts.emptyText || '尚無趨勢數據')}</span></div>`;
      return;
    }

    const cs0 = getComputedStyle(wrapper);
    const innerW0 = wrapper.clientWidth -
      (parseFloat(cs0.paddingLeft) || 0) - (parseFloat(cs0.paddingRight) || 0);
    const width = innerW0 > 0 ? Math.max(280, Math.round(innerW0)) : 720;
    wrapper._ichartW = Math.round(wrapper.clientWidth);
    const height = opts.height || 220;
    const narrow = width < 480;
    const hasRight = (opts.series || []).some(s => s && s.axis === 'right');
    const padding = { top: 26, right: hasRight ? (narrow ? 40 : 50) : (narrow ? 10 : 18), bottom: 34, left: narrow ? 38 : 48 };
    const chartW = Math.max(1, width - padding.left - padding.right);
    const chartH = Math.max(1, height - padding.top - padding.bottom);
    const baseY = padding.top + chartH;

    const series = (opts.series || []).map((s, si) => ({
      ...s,
      type: s.type === 'bar' ? 'bar' : 'line',
      axis: s.axis === 'right' ? 'right' : 'left',
      tone: ICHART_TONES.includes(s.tone) ? s.tone : ICHART_TONES[si % ICHART_TONES.length],
      values: labels.map((_, i) => Math.max(0, Number(s.values && s.values[i]) || 0))
    }));
    const bars = series.filter(s => s.type === 'bar');
    const lines = series.filter(s => s.type === 'line');
    const stacked = !!opts.stacked && bars.length > 1;
    const rightSeries = series.filter(s => s.axis === 'right');

    let rawMax = 0;
    let rawMax2 = 0;
    for (let i = 0; i < count; i++) {
      if (stacked) rawMax = Math.max(rawMax, bars.filter(s => s.axis !== 'right').reduce((t, s) => t + s.values[i], 0));
      for (const s of series) {
        if (s.axis === 'right') rawMax2 = Math.max(rawMax2, s.values[i]);
        else if (!(stacked && s.type === 'bar')) rawMax = Math.max(rawMax, s.values[i]);
      }
    }
    const { max: maxY, step: yStep } = computeNiceScale(Math.max(1, rawMax), 4);
    // 右軸：格數跟左軸一樣，刻度才會落在同一條格線上
    const tickN = Math.max(1, Math.round(maxY / yStep));
    const yStep2 = rightSeries.length ? computeNiceScale(Math.max(1, rawMax2), tickN).step : 1;
    const maxY2 = yStep2 * tickN;

    // 有長條時每格置中；純折線則頭尾貼齊繪圖區（與原趨勢圖相同）
    const slot = chartW / count;
    const getX = bars.length
      ? (i) => padding.left + slot * (i + 0.5)
      : (i) => padding.left + (count === 1 ? chartW / 2 : (i / (count - 1)) * chartW);
    const getY = (v) => padding.top + chartH - (Math.min(Number(v) || 0, maxY) / maxY) * chartH;
    const getY2 = (v) => padding.top + chartH - (Math.min(Number(v) || 0, maxY2) / maxY2) * chartH;
    const yOf = (s, v) => (s.axis === 'right' ? getY2(v) : getY(v));

    // Y 軸格線與刻度（有右軸時，右側同一條格線再標右軸刻度）
    let grid = '';
    const rightTone = rightSeries.length ? rightSeries[0].tone : '';
    for (let k = 0; k <= tickN; k++) {
      const v = k * yStep;
      const y = getY(v).toFixed(1);
      grid += `<line class="trend-grid-line" x1="${padding.left}" y1="${y}" ` +
              `x2="${(padding.left + chartW).toFixed(1)}" y2="${y}" />`;
      grid += `<text class="trend-axis-label" x="${padding.left - 8}" y="${(Number(y) + 3.5).toFixed(1)}" ` +
              `text-anchor="end">${escHtml(typeof opts.yFormat === 'function' ? opts.yFormat(v) : Math.round(v).toLocaleString())}</text>`;
      if (rightSeries.length) {
        const v2 = k * yStep2;
        grid += `<text class="trend-axis-label ichart-axis-right ichart-tone-${rightTone}" x="${(padding.left + chartW + 8).toFixed(1)}" ` +
                `y="${(Number(y) + 3.5).toFixed(1)}" text-anchor="start">` +
                `${escHtml(typeof opts.y2Format === 'function' ? opts.y2Format(v2) : Math.round(v2).toLocaleString())}</text>`;
      }
    }

    // X 軸標籤：依實際寬度決定間隔，避免擁擠
    const axisLabels = Array.isArray(opts.axisLabels) ? opts.axisLabels : labels;
    const maxXLabels = Math.max(3, Math.floor(chartW / 54));
    const labelStep = Math.max(1, Math.ceil(count / maxXLabels));
    let xLabels = '';
    for (let i = 0; i < count; i++) {
      const isLast = i === count - 1;
      if (i % labelStep === 0 || (isLast && (count - 1) % labelStep >= labelStep / 2)) {
        xLabels += `<text class="trend-axis-label" x="${getX(i).toFixed(1)}" y="${height - 10}" ` +
                   `text-anchor="middle">${escHtml(String(axisLabels[i] ?? ''))}</text>`;
      }
    }

    const uid = `ichart${++ichartSeq}`;
    let defs = '';
    let under = '';
    let barMarks = '';
    let lineMarks = '';
    let dots = '';
    let focus = '';

    // 長條：聚焦時亮起的底帶 + 每格長條
    if (bars.length) {
      const groupW = Math.max(2, Math.min(slot * 0.68, 34));
      under += `<rect class="ichart-band" x="0" y="${padding.top}" width="${Math.max(1, slot).toFixed(1)}" ` +
               `height="${chartH}" rx="4" />`;
      for (let i = 0; i < count; i++) {
        let acc = 0;
        bars.forEach((s, bi) => {
          const v = s.values[i];
          if (v <= 0) return;
          const w = stacked ? groupW : groupW / bars.length;
          const x0 = getX(i) - groupW / 2 + (stacked ? 0 : bi * w);
          const y1 = s.axis === 'right' ? getY2(v) : getY(stacked ? acc + v : v);
          const y0 = s.axis === 'right' ? getY2(0) : getY(stacked ? acc : 0);
          acc += v;
          barMarks += `<rect class="ichart-bar ichart-tone-${s.tone}" data-i="${i}" ` +
                      `x="${(x0 + 0.5).toFixed(1)}" y="${y1.toFixed(1)}" ` +
                      `width="${Math.max(1, w - 1).toFixed(1)}" height="${Math.max(0.5, y0 - y1).toFixed(1)}" rx="2.5" />`;
        });
      }
    }

    // 折線：第一條（或標 area 的）畫漸層面積與柔光，其餘只畫線
    const areaSeries = lines.find(s => s.area) || (bars.length ? null : lines[0]);
    lines.forEach((s) => {
      const pts = s.values.map((v, i) => ({ x: getX(i), y: yOf(s, v) }));
      const d = monotonePath(pts);
      if (s === areaSeries && count > 1) {
        const gid = `${uid}-grad`;
        defs += `<linearGradient id="${gid}" class="ichart-tone-${s.tone}" x1="0" y1="0" x2="0" y2="1">` +
                `<stop class="trend-grad-0" offset="0%" /><stop class="trend-grad-1" offset="55%" />` +
                `<stop class="trend-grad-2" offset="100%" /></linearGradient>`;
        under += `<path class="trend-area" d="${d} L ${pts[count - 1].x.toFixed(1)},${baseY} ` +
                 `L ${pts[0].x.toFixed(1)},${baseY} Z" fill="url(#${gid})" />`;
        under += `<path class="trend-glow ichart-tone-${s.tone}" d="${d}" />`;
      }
      const main = s === areaSeries;
      lineMarks += `<path class="trend-line ichart-line ichart-tone-${s.tone}${main ? ' is-main' : ''}` +
                   `${s.dashed ? ' is-dashed' : ''}" d="${d}" />`;
      if (count <= 62) {
        pts.forEach(p => {
          dots += `<circle class="trend-dot ichart-tone-${s.tone}" cx="${p.x.toFixed(1)}" ` +
                  `cy="${p.y.toFixed(1)}" r="${main ? 2.6 : 2.2}" />`;
        });
      }
      focus += `<circle class="trend-focus ichart-focus ichart-tone-${s.tone}" r="${main ? 5 : 4.2}" />`;
    });

    const total = series.reduce((t, s) => t + s.values.reduce((u, v) => u + v, 0), 0);
    const empty = total === 0
      ? `<text class="ichart-empty" x="${(padding.left + chartW / 2).toFixed(1)}" ` +
        `y="${(padding.top + chartH / 2).toFixed(1)}" text-anchor="middle">` +
        `${escHtml(opts.zeroText || '這段期間還沒有資料')}</text>`
      : '';

    const legend = series.map(s =>
      `<span class="chart-legend-item"><span class="${s.type === 'bar' ? 'chart-legend-swatch' : `chart-legend-line${s.dashed ? ' is-dashed' : ''}`} ` +
      `ichart-tone-${s.tone}"></span>` +
      `${escHtml(s.name)}</span>`).join('');

    wrapper.innerHTML = `
      <div class="chart-floating-tooltip" style="display: none;"></div>
      <svg viewBox="0 0 ${width} ${height}" class="analytics-trend-svg" role="img"
           aria-label="${escHtml(opts.ariaLabel || '')}">
        <defs>${defs}</defs>
        ${grid}
        ${xLabels}
        ${under}
        ${barMarks}
        ${lineMarks}
        <line class="chart-cursor-line" x1="0" y1="${padding.top}" x2="0" y2="${baseY}" />
        ${focus}
        ${dots}
        ${empty}
        <!-- 感應區刻意覆蓋整個 SVG：滑鼠移到任一高度都能觸發該格細部數據，
             不必精準命中資料點或細長條。必須放在最後才能蓋在圖形之上。 -->
        <rect class="chart-hit-area" x="0" y="0" width="${width}" height="${height}"
              fill="transparent" />
      </svg>
      <div class="analytics-chart-legend">${legend}</div>
    `;

    const tooltip = wrapper.querySelector('.chart-floating-tooltip');
    const svgEl = wrapper.querySelector('.analytics-trend-svg');
    if (!tooltip || !svgEl) return;
    const cursor = svgEl.querySelector('.chart-cursor-line');
    const hitArea = svgEl.querySelector('.chart-hit-area');
    const band = svgEl.querySelector('.ichart-band');
    const focusEls = Array.from(svgEl.querySelectorAll('.ichart-focus'));
    const barEls = Array.from(svgEl.querySelectorAll('.ichart-bar'));
    if (!cursor || !hitArea) return;

    const hideTooltip = () => {
      cursor.style.opacity = '0';
      if (band) band.style.opacity = '0';
      focusEls.forEach(el => { el.style.opacity = '0'; });
      svgEl.classList.remove('is-focusing');
      barEls.forEach(el => el.classList.remove('is-focus'));
      tooltip.style.display = 'none';
      tooltip.classList.remove('is-left');
    };

    const showTooltip = (evt) => {
      const rect = svgEl.getBoundingClientRect();
      if (!rect.width || !rect.height) return;

      // 只看水平位置：不論在哪個高度，都對應到最近的那一格
      const svgX = (evt.clientX - rect.left) * (width / rect.width);
      let idx = 0;
      let best = Infinity;
      for (let i = 0; i < count; i++) {
        const dist = Math.abs(getX(i) - svgX);
        if (dist < best) {
          best = dist;
          idx = i;
        }
      }

      const x = getX(idx);
      cursor.setAttribute('x1', x.toFixed(1));
      cursor.setAttribute('x2', x.toFixed(1));
      cursor.style.opacity = '1';
      if (band) {
        band.setAttribute('x', (x - slot / 2).toFixed(1));
        band.style.opacity = '1';
      }
      lines.forEach((s, li) => {
        const el = focusEls[li];
        if (!el) return;
        el.setAttribute('cx', x.toFixed(1));
        el.setAttribute('cy', yOf(s, s.values[idx]).toFixed(1));
        el.style.opacity = '1';
      });
      if (barEls.length) {
        svgEl.classList.add('is-focusing');
        barEls.forEach(el => el.classList.toggle('is-focus', el.getAttribute('data-i') === String(idx)));
      }

      let rows = series.map(s =>
        `<span class="chart-tt-row"><span class="chart-tt-swatch ichart-tone-${s.tone}"></span>` +
        `<span>${escHtml(s.name)}</span><b class="chart-tt-num">${escHtml(typeof s.format === 'function' ? s.format(s.values[idx]) : s.values[idx].toLocaleString())}</b></span>`).join('');
      if (stacked) {
        const sum = bars.reduce((t, s) => t + s.values[idx], 0);
        rows += `<span class="chart-tt-row chart-tt-total"><span>合計</span>` +
                `<b class="chart-tt-num">${sum.toLocaleString()}</b></span>`;
      }
      if (typeof opts.tooltipExtra === 'function') {
        const extra = opts.tooltipExtra(idx) || [];
        rows += extra.map(([k, v], ei) => `<span class="chart-tt-row chart-tt-extra${ei === 0 ? ' is-first' : ''}"><span>${escHtml(k)}</span>` +
          `<b class="chart-tt-num">${escHtml(String(v))}</b></span>`).join('');
      }
      tooltip.innerHTML = `<span class="chart-tt-date">${escHtml(String(labels[idx] ?? ''))}</span>${rows}`;
      tooltip.style.display = 'block';

      // 提示框放在游標線「側邊」，才不會蓋住游標線上的資料點。
      // 絕對定位的包含區塊是父層 padding box，原點在 border 內緣：
      //   元素座標 = clientX - (容器 left + border)
      const wrapRect = wrapper.getBoundingClientRect();
      const cs = getComputedStyle(wrapper);
      const originX = wrapRect.left + (parseFloat(cs.borderLeftWidth) || 0);
      const originY = wrapRect.top + (parseFloat(cs.borderTopWidth) || 0);
      const innerW = wrapper.clientWidth;
      const innerH = wrapper.clientHeight;
      const tw = tooltip.offsetWidth;
      const th = tooltip.offsetHeight;

      const anchorX = rect.left + x * (rect.width / width) - originX;
      const GAP = 14;
      let left = anchorX + GAP;
      if (left + tw > innerW) {
        left = anchorX - GAP - tw;
        tooltip.classList.add('is-left');
      } else {
        tooltip.classList.remove('is-left');
      }
      left = Math.max(0, Math.min(left, Math.max(0, innerW - tw)));

      const svgTop = rect.top - originY;
      const top = Math.max(0, Math.min(svgTop, Math.max(0, innerH - th)));
      tooltip.style.left = `${left}px`;
      tooltip.style.top = `${top}px`;
    };

    hitArea.addEventListener('pointermove', showTooltip);
    hitArea.addEventListener('pointerdown', showTooltip);
    hitArea.addEventListener('pointerleave', hideTooltip);
    hitArea.addEventListener('pointercancel', hideTooltip);
  }

  function renderAnalyticsTrendChart(dailyTrend) {
    const wrapper = $('analyticsTrendChartWrapper');
    if (!wrapper) return;
    const trend = Array.isArray(dailyTrend) ? dailyTrend : [];
    const shortDate = (raw) => {
      const s = String(raw || '');
      if (s.includes(' ')) return s.split(' ')[1];
      return s.length >= 10 ? s.slice(5) : s;
    };
    renderInteractiveChart(wrapper, {
      ariaLabel: '全站流量與檢索趨勢圖',
      emptyText: '尚無趨勢數據',
      labels: trend.map(d => String(d.date || '')),
      axisLabels: trend.map(d => shortDate(d.date)),
      series: [
        { name: '閱讀點閱數', tone: 'accent', area: true, values: trend.map(d => Number(d.views) || 0) },
        { name: '獨立訪客數', tone: 'cyan', dashed: true, values: trend.map(d => Number(d.uniqueIps) || 0) }
      ]
    });
  }

  // ── §21.4 Hardware Monitor Dashboard ───────────────────────────
  // 對應後端 /api/admin/hardware（server.js 的 getSystemHardwareStats）。
  // 含索引重建按鈕與自動刷新計時器；計時器握把宣告在 §21 開頭。

  let hwFailing = false;
  async function loadHardwareStats() {
    if (!ttsAdmin.hwChecked) { ttsAdmin.hwChecked = true; refreshTtsAdminLight(); }
    try {
      const res = await fetch('/api/admin/hardware', {
        headers: {}
      });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const data = await res.json();
      hwFailing = false;
      renderHardwareDashboard(data);
      loadLoadStats(!hwLoad.lastChartAt);
    } catch (err) {
      console.error('Failed to load hardware stats:', err);
      // 自動更新會一直重試：只在剛開始失敗時說一次
      if (!hwFailing) showToast('硬體狀態載入失敗，恢復後會自動更新', 'error');
      hwFailing = true;
    }
  }

  function renderHardwareDashboard(data) {
    if (!data) return;
    updateHardwarePageLight(data);

    // Header & Docker badge
    const dockerBadge = $('hwDockerBadge');
    if (dockerBadge) {
      dockerBadge.textContent = data.system.isDocker ? '🐳 Docker 容器環境' : '💻 原生主機環境';
      dockerBadge.className = data.system.isDocker ? 'hardware-badge-docker' : 'hardware-badge-docker host-env';
    }
    const uptimeText = $('hwUptimeText');
    if (uptimeText) {
      uptimeText.textContent = `容器運行時間: ${formatUptime(data.system.processUptime)} (主機: ${formatUptime(data.system.sysUptime)})`;
    }

    // CPU Card
    const cpuModel = $('hwCpuModel');
    if (cpuModel) cpuModel.textContent = `${data.cpu.model} (${data.system.arch})`;
    const cpuCores = $('hwCpuCores');
    if (cpuCores) cpuCores.textContent = `${data.cpu.cores} 核心`;

    const cpuUsageText = $('hwCpuUsageText');
    const cpuUsageFill = $('hwCpuUsageFill');
    if (cpuUsageText) cpuUsageText.textContent = `${data.cpu.usagePct || 0}%`;
    if (cpuUsageFill) {
      const cpuPct = Math.min(100, Math.max(0, data.cpu.usagePct || 0));
      cpuUsageFill.style.width = `${cpuPct}%`;
      cpuUsageFill.className = 'progress-bar-fill' + (cpuPct > 80 ? ' danger' : cpuPct > 50 ? ' warning' : ' fill-accent');
    }



    const load1m = $('hwLoad1m');
    const load5m = $('hwLoad5m');
    const load15m = $('hwLoad15m');
    if (load1m) load1m.textContent = data.cpu.loadAvg[0];
    if (load5m) load5m.textContent = data.cpu.loadAvg[1];
    if (load15m) load15m.textContent = data.cpu.loadAvg[2];

    const cpuBadge = $('hwCpuStatusBadge');
    if (cpuBadge) {
      const loadRatio = data.cpu.loadAvg[0] / (data.cpu.cores || 1);
      if (loadRatio > 1.5) {
        cpuBadge.textContent = '高負載';
        cpuBadge.className = 'metric-status-badge danger';
      } else if (loadRatio > 0.9) {
        cpuBadge.textContent = '上升中';
        cpuBadge.className = 'metric-status-badge warning';
      } else {
        cpuBadge.textContent = '良好';
        cpuBadge.className = 'metric-status-badge';
      }
    }

    // Memory Card
    const rssText = $('hwRssText');
    const rssFill = $('hwRssFill');
    if (rssText) rssText.textContent = `${formatBytes(data.memory.rss)} / ${formatBytes(data.memory.containerLimit)}`;
    if (rssFill) {
      const rssPct = Math.min(100, Math.max(0, data.memory.rssUsagePct || 0));
      rssFill.style.width = `${rssPct}%`;
      rssFill.className = 'progress-bar-fill' + (rssPct > 85 ? ' danger' : rssPct > 65 ? ' warning' : '');
    }

    const heapText = $('hwHeapText');
    const heapFill = $('hwHeapFill');
    if (heapText) heapText.textContent = `${formatBytes(data.memory.heapUsed)} / ${formatBytes(data.memory.heapTotal)}`;
    if (heapFill) {
      const heapPct = Math.min(100, Math.max(0, data.memory.heapUsagePct || 0));
      heapFill.style.width = `${heapPct}%`;
    }

    const externalText = $('hwExternalText');
    if (externalText) externalText.textContent = formatBytes(data.memory.external || 0);
    const arrayBuffersText = $('hwArrayBuffersText');
    if (arrayBuffersText) arrayBuffersText.textContent = formatBytes(data.memory.arrayBuffers || 0);

    const memBadge = $('hwMemStatusBadge');
    if (memBadge) {
      if (data.memory.rssUsagePct > 85) {
        memBadge.textContent = '緊繃';
        memBadge.className = 'metric-status-badge danger';
      } else if (data.memory.rssUsagePct > 65) {
        memBadge.textContent = '偏高';
        memBadge.className = 'metric-status-badge warning';
      } else {
        memBadge.textContent = '健康';
        memBadge.className = 'metric-status-badge';
      }
    }

    // Storage & Filesystem Card
    const diskText = $('hwDiskText');
    const diskFill = $('hwDiskFill');
    const fs = data.storage.vaultFs;
    if (diskText) diskText.textContent = `${formatBytes(fs.used)} / ${formatBytes(fs.total)} (${fs.usagePct}%)`;
    if (diskFill) {
      diskFill.style.width = `${fs.usagePct || 0}%`;
    }

    const nodeVer = $('hwNodeVer');
    if (nodeVer) nodeVer.textContent = `${data.system.nodeVersion}`;
    const platform = $('hwPlatform');
    if (platform) platform.textContent = `${data.system.platform} (${data.system.arch})`;
    const workerStatus = $('hwWorkerStatus');
    if (workerStatus) workerStatus.textContent = `${data.workers.idle}/${data.workers.count} 就緒`;

    const cacheSize = $('hwCacheSize');
    if (cacheSize) cacheSize.textContent = formatBytes(data.storage.cacheSizeBytes);
    const analyticsSize = $('hwAnalyticsSize');
    if (analyticsSize) analyticsSize.textContent = formatBytes(data.storage.analyticsStoreSizeBytes);
    const logsSize = $('hwLogsSize');
    if (logsSize) logsSize.textContent = formatBytes(data.storage.logsDirSizeBytes);
    const indexDirSize = $('hwIndexDirSize');
    if (indexDirSize) indexDirSize.textContent = formatBytes(data.storage.indexDirSizeBytes);

    const vaultPath = $('hwVaultPath');
    if (vaultPath) {
      vaultPath.textContent = data.storage.vaultPath || '--';
      vaultPath.title = data.storage.vaultPath || '';
    }

    // Index Status Card
    const indexStatus = $('hwIndexStatus');
    if (indexStatus) {
      if (data.index.building) {
        indexStatus.textContent = '建置中 ⏳';
      } else if (data.index.ready) {
        indexStatus.textContent = '就緒 ✅';
      } else {
        indexStatus.textContent = '未建置 ⚠️';
      }
    }

    const indexUnits = $('hwIndexUnits');
    if (indexUnits) indexUnits.textContent = (data.index.totalUnits || 0).toLocaleString();

    const bigramCount = $('hwBigramCount');
    if (bigramCount) {
      bigramCount.textContent = `${(data.index.uniqueBigrams || 0).toLocaleString()} 筆 (檔案: ${data.index.totalFiles} 個)`;
    }

    const indexCacheSize = $('hwIndexCacheSize');
    if (indexCacheSize) {
      const bytes = (data.index && data.index.cacheSizeBytes) || (data.storage && data.storage.cacheSizeBytes) || 0;
      indexCacheSize.textContent = formatBytes(bytes);
    }

    const indexCreatedAt = $('hwIndexCreatedAt');
    if (indexCreatedAt) {
      const mtime = data.index.createdAt || data.index.lastModified;
      if (mtime) {
        indexCreatedAt.textContent = formatTimestampWithTZ(mtime);
      } else {
        indexCreatedAt.textContent = '未建立';
      }
    }

    const rebuildBtn = $('hwRebuildIndexBtn');
    if (rebuildBtn) {
      if (data.index.building) {
        rebuildBtn.disabled = true;
        rebuildBtn.textContent = '⏳ 重建中…';
      } else if (!isIndexRebuildPolling()) {
        rebuildBtn.disabled = false;
        rebuildBtn.textContent = '⚡ 手動重建索引';
      }
    }

    // Dictionary Index Status (side-by-side with full-text index)
    if (data.dictIndex) {
      const dictStatus = $('hwDictIndexStatus');
      if (dictStatus) {
        if (!data.dictIndex.enabled) {
          dictStatus.textContent = '未啟用';
        } else if (data.dictIndex.building) {
          dictStatus.textContent = '建置中 ⏳';
        } else if (data.dictIndex.ready) {
          dictStatus.textContent = '就緒 ✅';
        } else {
          dictStatus.textContent = '未建置 ⚠️';
        }
      }

      const dictUnits = $('hwDictIndexUnits');
      if (dictUnits) dictUnits.textContent = (data.dictIndex.totalUnits || 0).toLocaleString();

      const dictBigramCount = $('hwDictBigramCount');
      if (dictBigramCount) {
        dictBigramCount.textContent = `${(data.dictIndex.uniqueBigrams || 0).toLocaleString()} 筆 (檔案: ${data.dictIndex.totalFiles} 個)`;
      }

      const dictCacheSize = $('hwDictIndexCacheSize');
      if (dictCacheSize) dictCacheSize.textContent = formatBytes(data.dictIndex.cacheSizeBytes || 0);

      const dictCreatedAt = $('hwDictIndexCreatedAt');
      if (dictCreatedAt) {
        const mtime = data.dictIndex.createdAt || data.dictIndex.lastModified;
        if (mtime) dictCreatedAt.textContent = formatTimestampWithTZ(mtime);
        else dictCreatedAt.textContent = '未建立';
      }

      const dictRebuildBtn = $('hwRebuildDictIndexBtn');
      if (dictRebuildBtn) {
        if (data.dictIndex.building) {
          dictRebuildBtn.disabled = true;
          dictRebuildBtn.textContent = '⏳ 重建中…';
        } else if (!isDictIndexRebuildPolling()) {
          dictRebuildBtn.disabled = false;
          dictRebuildBtn.textContent = '📖 重建辭典索引';
        }
      }
    }

    // Search Engine & Cache Performance Card
    if (data.search) {
      const searchHitRate = $('hwSearchHitRate');
      if (searchHitRate) searchHitRate.textContent = `${data.search.hitRatePct || 0}% (命中: ${data.search.cacheHits || 0}/${data.search.totalQueries || 0})`;
      
      const searchAvgTime = $('hwSearchAvgTime');
      if (searchAvgTime) searchAvgTime.textContent = `${data.search.avgSearchTimeMs || 0} ms`;
      
      const searchCacheEntries = $('hwSearchCacheEntries');
      if (searchCacheEntries) searchCacheEntries.textContent = `${data.search.cacheEntries || 0} 筆`;
      
      const vaultTotalSize = $('hwVaultTotalSize');
      if (vaultTotalSize) vaultTotalSize.textContent = formatBytes(data.search.vaultTotalSizeBytes || 0);

      const lastSearchTime = $('hwLastSearchTime');
      if (lastSearchTime) lastSearchTime.textContent = `${data.search.lastSearchTimeMs || 0} ms`;
    }

    // Network & Throughput Card
    if (data.network) {
      const networkRpm = $('hwNetworkRpm');
      if (networkRpm) networkRpm.textContent = `${data.network.requestsPerMin || 0} req/min`;
      
      const networkAvgLatency = $('hwNetworkAvgLatency');
      if (networkAvgLatency) networkAvgLatency.textContent = `${data.network.avgResponseTimeMs || 0} ms`;
      
      const networkTotalReqs = $('hwNetworkTotalReqs');
      if (networkTotalReqs) networkTotalReqs.textContent = `${(data.network.totalRequests || 0).toLocaleString()} 次`;
      
      const activeSessions = $('hwActiveSessions');
      if (activeSessions) activeSessions.textContent = `${data.network.activeSessions || 0} 個`;
    }
  }

  // ── 網站需求熱度（/api/admin/load）──────────────────────────
  // 每分鐘請求數、尖峰、回應時間 p50/p95、錯誤率、同時處理中、CPU、主執行緒延遲、朗讀排隊。
  // 硬體頁每次自動更新都刷新上方數字；圖表最多 30 秒重畫一次，免得游標提示一直被洗掉。
  const LOAD_CAT_NAMES = [
    ['page', '頁面', 'accent'], ['read', '閱讀經文', 'cyan'], ['search', '搜尋／辭典', 'violet'],
    ['tts', '朗讀', 'success'], ['share', '分享圖', 'amber'], ['static', '靜態檔', 'muted']
  ];

  function fmtMs(ms) {
    const n = Number(ms) || 0;
    if (n >= 5000) return '> 5 秒';
    return n >= 1000 ? `${(n / 1000).toFixed(1)} 秒` : `${n} ms`;
  }

  /** 熱度判讀：先看撐不撐得住（延遲、錯誤、CPU），再看忙不忙。 */
  function loadVerdict(live) {
    const p95 = Number(live.p95Ms5m) || 0;
    const lag = Number(live.lagMs) || 0;
    const cpu = Number(live.cpuPct) || 0;
    const err = Number(live.errorRatePct5m) || 0;
    if (p95 >= 2500 || lag >= 200 || cpu >= 85 || err >= 2) return ['danger', '吃緊'];
    if (p95 >= 1000 || lag >= 100 || cpu >= 60 || err >= 0.5) return ['warning', '忙碌'];
    if (Math.max(Number(live.rpmLastMinute) || 0, Number(live.rpmCurrent) || 0) < 5) return ['idle', '清閒'];
    return ['ok', '順暢'];
  }

  function loadPointLabel(key, range) {
    if (range === '1h') {
      const d = new Date(Number(key));
      return `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
    }
    return shareSlotLabel(key);
  }

  function renderLoadLive(live) {
    const set = (id, text) => { const el = $(id); if (el) el.textContent = text; };
    set('hwLoadRpm', `${(live.rpmLastMinute || 0).toLocaleString()} 次`);
    set('hwLoadRpmNote', `這一分鐘已 ${(live.rpmCurrent || 0).toLocaleString()} 次`);
    set('hwLoadPeak1h', `${(live.peakRpm1h || 0).toLocaleString()} 次/分`);
    set('hwLoadPeak24h', `24 小時尖峰 ${(live.peakRpm24h || 0).toLocaleString()} 次/分`);
    set('hwLoadInflight', `${live.inflight || 0}`);
    set('hwLoadP95', live.requests5m ? fmtMs(live.p95Ms5m) : '--');
    set('hwLoadP50', live.requests5m ? `中位數 ${fmtMs(live.p50Ms5m)}，最近 5 分鐘` : '最近 5 分鐘沒有請求');
    set('hwLoadErr', live.requests5m ? `${Number(live.errorRatePct5m || 0).toFixed(1)}%` : '--');
    set('hwLoadCpu', live.cpuPct === null || live.cpuPct === undefined ? '--' : `${live.cpuPct}%`);
    set('hwLoadLag', live.lagMs === null || live.lagMs === undefined ? '主執行緒延遲：一分鐘後才有' : `主執行緒延遲 ${live.lagMs} ms`);
    set('hwLoadTts', live.ttsQueue === null || live.ttsQueue === undefined ? '--' : `${live.ttsQueue}`);
    const v = $('hwLoadVerdict');
    if (v) {
      const [cls, text] = loadVerdict(live);
      v.hidden = false;
      v.className = `load-verdict is-${cls}`;
      v.textContent = text;
      v.title = '依最近 5 分鐘回應時間、錯誤率、CPU 與主執行緒延遲判讀';
    }
  }

  function renderLoadCharts(data) {
    const range = data.range;
    const pts = Array.isArray(data.points) ? data.points : [];
    const labels = pts.map(p => (range === '1h' ? loadPointLabel(p.key, range) : String(p.key)));
    const axisLabels = pts.map(p => loadPointLabel(p.key, range));
    const zeroText = '這段期間還沒有請求紀錄';
    const title = $('hwLoadChartTitle');
    if (title) title.textContent = range === '1h' ? '每分鐘請求數' : (range === '1d' ? '每小時：平均與尖峰每分鐘請求數' : '每天：平均與尖峰每分鐘請求數');
    const since = data.live && data.live.trackingSince ? new Date(data.live.trackingSince) : null;
    const emptyText = since ? `從 ${since.toLocaleString()} 開始記錄` : zeroText;
    const extra = (i) => {
      const p = pts[i];
      if (!p) return [];
      const rows = [['請求總數', p.requests.toLocaleString()]];
      if (p.bots) rows.push(['其中爬蟲', p.bots.toLocaleString()]);
      rows.push(['同時處理中最多', String(p.inflightMax)]);
      if (p.errors5xx) rows.push(['伺服器錯誤', `${p.errors5xx}（${p.errorRatePct}%）`]);
      if (p.rateLimited) rows.push(['限速擋下', String(p.rateLimited)]);
      if (p.cpuMaxPct) rows.push(['CPU 最高', `${p.cpuMaxPct}%`]);
      if (p.lagMaxMs) rows.push(['主執行緒延遲最高', `${p.lagMaxMs} ms`]);
      if (p.ttsQueueMax) rows.push(['朗讀排隊最多', String(p.ttsQueueMax)]);
      return rows;
    };
    const rpmSeries = range === '1h'
      ? [{ name: '每分鐘請求', tone: 'accent', type: 'bar', values: pts.map(p => p.requests) }]
      : [
          { name: '尖峰（最忙的一分鐘）', tone: 'amber', values: pts.map(p => p.peakRpm) },
          { name: '平均每分鐘', tone: 'accent', area: true, values: pts.map(p => p.avgRpm) }
        ];
    renderInteractiveChart($('hwLoadChart'), {
      ariaLabel: '每分鐘請求數', labels, axisLabels, zeroText, emptyText, height: 220,
      series: rpmSeries, tooltipExtra: extra
    });
    renderInteractiveChart($('hwLoadMixChart'), {
      ariaLabel: '請求類別', labels, axisLabels, zeroText, emptyText, height: 200, stacked: true,
      series: LOAD_CAT_NAMES.map(([k, name, tone]) => ({
        name, tone, type: 'bar', values: pts.map(p => (p.categories && p.categories[k]) || 0)
      }))
    });
    renderInteractiveChart($('hwLoadLatencyChart'), {
      ariaLabel: '回應時間', labels, axisLabels, zeroText, emptyText, height: 200,
      series: [
        { name: 'p95（最慢的 5%）', tone: 'amber', area: true, values: pts.map(p => (p.requests ? p.p95Ms : 0)) },
        { name: '中位數', tone: 'cyan', dashed: true, values: pts.map(p => (p.requests ? p.p50Ms : 0)) }
      ],
      tooltipExtra: (i) => {
        const p = pts[i];
        return p && p.requests ? [['平均', `${p.avgMs} ms`], ['伺服器錯誤率', `${p.errorRatePct}%`]] : [];
      }
    });
  }

  async function loadLoadStats(force) {
    if (hwLoad.busy) return;
    hwLoad.busy = true;
    try {
      const res = await fetch(`/api/admin/load?range=${encodeURIComponent(hwLoad.range)}&tz=${encodeURIComponent(getEffectiveTimezone())}`);
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const data = await res.json();
      if (data.range !== hwLoad.range) return;
      renderLoadLive(data.live || {});
      const now = Date.now();
      if (force || now - hwLoad.lastChartAt > 30000) {
        hwLoad.lastChartAt = now;
        renderLoadCharts(data);
      }
    } catch (err) {
      console.error('Failed to load request-rate stats:', err);
    } finally {
      hwLoad.busy = false;
    }
  }

  function setupHardwareLoadCard() {
    const nav = $('hwLoadRangeNav');
    if (!nav || hwLoad.bound) return;
    hwLoad.bound = true;
    nav.addEventListener('click', (e) => {
      const btn = e.target.closest('[data-range]');
      if (!btn || btn.dataset.range === hwLoad.range) return;
      hwLoad.range = btn.dataset.range;
      nav.querySelectorAll('[data-range]').forEach(b => {
        const on = b === btn;
        b.classList.toggle('active', on);
        b.setAttribute('aria-pressed', on ? 'true' : 'false');
      });
      hwLoad.busy = false;
      loadLoadStats(true);
    });
  }

    return { loadHardwareStats, renderAnalyticsTrendChart, renderHardwareDashboard, renderInteractiveChart, setupHardwareLoadCard };
  }

  const api = { create };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.MdwAdminMonitor = api;
})(typeof window !== 'undefined' ? window : globalThis);
