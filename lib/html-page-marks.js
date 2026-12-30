/* mdview 頁面小幫手（劃線與筆記）：由 lib/html-page.js 接在 html-page-bridge.js、text-anchor.js 後面放進每一個 .page.html。
   頁面在隔離區裡，劃線資料由閱讀器（page-marks.js）保管；這裡只負責頁面裡面的部分：
   告訴閱讀器選了哪些字、把閱讀器交來的劃線畫出來、點到劃線或筆記記號時通知、捲到某一處劃線。
   筆記的內容不會送進頁面，只送「這一處有沒有筆記」。
   畫線用 CSS Custom Highlight，不改頁面的內文；筆記記號放在 <body> 外面的一層（shadow DOM）。
   這份程式直接送到瀏覽器：不能用 Node 的東西，也不能出現會提早結束 script 的字串。 */
(function () {
  'use strict';
  var A = window.MdwTextAnchor;
  try { delete window.MdwTextAnchor; } catch (e) { /* 留著也無妨 */ }
  if (!A || window.parent === window || typeof MutationObserver !== 'function') return;

  var root = document.documentElement;
  var MAX_QUOTE = 500;       // 和 highlights.js 的 LIMITS.maxQuote 一致（測試會比對）
  var MAX_TEXT = 200000;     // 複製用的選取文字最多送多少字元
  var COLORS = ['r', 'y', 'g', 'b'];
  var SHARED = ['n', 'on'];  // 內部測試文章的公開筆記：點線、正在看的那一則
  var rawMax = 0;            // 有公開筆記時：筆記一次能選的字數（公開筆記用選到的字，不和劃線合併）
  var FLASH_MS = 1600;
  var SKIP = /^(?:script|style|noscript|template|textarea|select|iframe|object|svg|math|head)$/i;
  var BLOCK = 'p,div,li,td,th,h1,h2,h3,h4,h5,h6,section,article,blockquote,dt,dd,figcaption,pre,summary,header,footer,main,nav,aside,body';
  var canPaint = !!(window.CSS && CSS.highlights && typeof Highlight === 'function' && 'adoptedStyleSheets' in document);

  function post(msg) {
    msg.mdview = 1;
    try { window.parent.postMessage(msg, '*'); } catch (e) { /* 閱讀器已經關掉這一頁 */ }
  }

  // ── 文字索引：所有文字節點依序接起來。原始碼的換行與縮排不算字，頁面重新排版過也找得回來 ──
  function squeeze(raw) {
    if (!/[\n\r\t]| {2}/.test(raw)) return { t: raw, map: null };
    var t = '', map = [], i = 0;
    while (i < raw.length) {
      if (!/[ \n\r\t]/.test(raw[i])) { t += raw[i]; map.push(i); i++; continue; }
      var j = i;
      while (j < raw.length && /[ \n\r\t]/.test(raw[j])) j++;
      // 夾在英文、數字之間的換行等於一個空格；中文之間的不算
      if (/[\x21-\x7e]/.test(raw[i - 1] || '') && /[\x21-\x7e]/.test(raw[j] || '')) { t += ' '; map.push(i); }
      i = j;
    }
    return { t: t, map: map };
  }

  function buildIndex() {
    var nodes = [], starts = [], heads = [], byNode = new Map(), parts = [], len = 0, line = 0, lastBlock = null, lastHead = null;
    if (!document.body) return { text: '', nodes: nodes, starts: starts, heads: heads, byNode: byNode };
    var walker = document.createTreeWalker(document.body, NodeFilter.SHOW_ELEMENT | NodeFilter.SHOW_TEXT, {
      acceptNode: function (n) {
        if (n.nodeType === 3) return NodeFilter.FILTER_ACCEPT;
        return SKIP.test(n.localName) ? NodeFilter.FILTER_REJECT : NodeFilter.FILTER_SKIP;
      }
    });
    for (var n = walker.nextNode(); n; n = walker.nextNode()) {
      var q = squeeze(n.data);
      if (!q.t || !n.parentElement) continue;
      var block = n.parentElement.closest(BLOCK);
      if (block !== lastBlock) {
        lastBlock = block;
        starts.push({ line: ++line, pos: len });
        var h = block && /^h[2-6]$/.test(block.localName) ? block : null;
        if (h && h !== lastHead) heads.push({ pos: len, text: h.textContent.replace(/\s+/g, ' ').trim().slice(0, 80) });
        lastHead = h;
      }
      byNode.set(n, nodes.length);
      nodes.push({ n: n, pos: len, len: q.t.length, map: q.map });
      parts.push(q.t);
      len += q.t.length;
    }
    return { text: parts.join(''), nodes: nodes, starts: starts, heads: heads, byNode: byNode };
  }

  /** arr（pos 遞增）裡 pos ≤ p 的最後一個；沒有回 -1。 */
  function lastAt(arr, p) {
    var lo = 0, hi = arr.length - 1, ans = -1;
    while (lo <= hi) {
      var mid = (lo + hi) >> 1;
      if (arr[mid].pos <= p) { ans = mid; lo = mid + 1; } else hi = mid - 1;
    }
    return ans;
  }

  function rangeOf(idx, s, e) {
    var i = lastAt(idx.nodes, s), j = lastAt(idx.nodes, e - 1);
    if (e <= s || i < 0 || j < 0) return null;
    var a = idx.nodes[i], b = idx.nodes[j];
    try {
      var r = document.createRange();
      r.setStart(a.n, a.map ? a.map[s - a.pos] : s - a.pos);
      r.setEnd(b.n, b.map ? b.map[e - 1 - b.pos] + 1 : e - b.pos);
      return r;
    } catch (err) { return null; }
  }

  /** 選取的一端在文字索引裡的位置。 */
  function posOf(idx, node, offset) {
    if (idx.byNode.has(node)) {
      var nd = idx.nodes[idx.byNode.get(node)];
      if (!nd.map) return nd.pos + Math.min(nd.len, offset);
      var k = 0;
      while (k < nd.map.length && nd.map[k] < offset) k++;
      return nd.pos + k;
    }
    // 端點在元素或空白節點上：取該點之後第一個文字節點的起點
    var probe = document.createRange();
    try { probe.setStart(node, offset); } catch (err) { return null; }
    probe.collapse(true);
    var lo = 0, hi = idx.nodes.length - 1, ans = -1;
    while (lo <= hi) {
      var mid = (lo + hi) >> 1, cmp = 1;
      try { cmp = probe.comparePoint(idx.nodes[mid].n, 0); } catch (err) { cmp = 1; }
      if (cmp >= 0) { ans = mid; hi = mid - 1; } else lo = mid + 1;
    }
    return ans < 0 ? idx.text.length : idx.nodes[ans].pos;
  }

  function whereAt(idx, pos) {
    var i = lastAt(idx.heads, pos);
    return i < 0 ? '' : idx.heads[i].text;
  }

  // ── 位置：閱讀器要的是內嵌頁可見範圍的座標。字級用 zoom 做，新舊瀏覽器回報的座標不同 ──
  var zoomedRects = 'currentCSSZoom' in root;   // 新規格：getBoundingClientRect 已經含 zoom
  function zoom() { return parseFloat(root.style.zoom) || 1; }

  /** [第一行, 最後一行, 整段]，各是 [左, 上, 右, 下]；沒有顯示在畫面上時回 null。 */
  function rectsOf(range) {
    var list = Array.prototype.filter.call(range.getClientRects(), function (r) { return r.width > 0 && r.height > 0; });
    if (!list.length) return null;
    var k = zoomedRects ? 1 : zoom();
    return [list[0], list[list.length - 1], range.getBoundingClientRect()].map(function (r) {
      return [r.left, r.top, r.right, r.bottom].map(function (v) { return Math.round(v * k * 10) / 10; });
    });
  }

  // ── 畫劃線 ────────────────────────────────────────────────
  var marks = [];      // 閱讀器交來的：[{ id, line, off, q, pre, suf, c, note }]
  var found = [];      // 找到的：[{ m, range, where }]
  var hl = {}, sheet = null;

  function setRanges(name, ranges) {
    if (!canPaint) return;
    var h = hl[name] || (hl[name] = new Highlight());
    h.clear();
    ranges.forEach(function (r) { h.add(r); });
    if (ranges.length) CSS.highlights.set('mdview-' + name, h);
    else CSS.highlights.delete('mdview-' + name);
  }

  function setLook(look) {
    if (!look) return;
    colors = look.colors;
    if (!canPaint) return;
    var css = COLORS.map(function (c) {
      return '::highlight(mdview-' + c + '){' + (look.fill
        ? 'background-color:' + look.fills[c]
        : 'text-decoration:underline 2px ' + look.colors[c]) + '}';
    }).join('') + (look.shared ? '::highlight(mdview-n){text-underline-offset:.45em;text-decoration:underline dotted 2px ' + look.shared.line + '}'
      + '::highlight(mdview-on){background-color:' + look.shared.fill + ';text-decoration:underline 2px ' + look.shared.line + '}' : '')
      + '::highlight(mdview-flash){background-color:' + look.flash + '}'
      // 底線離字遠一點，不壓到中文字的下緣（和閱讀器的經文一樣）；頁面自己寫了就照頁面的
      + (look.fill ? '' : ':where(body){text-underline-offset:.28em;text-decoration-skip-ink:none}')
      // 強制色彩（Windows 高對比）會吃掉底色：退回底線
      + '@media (forced-colors:active){' + COLORS.map(function (c) { return '::highlight(mdview-' + c + '){text-decoration:underline 2px CanvasText}'; }).join('') + '}';
    if (!sheet) sheet = new CSSStyleSheet();
    sheet.replaceSync(css);
    if (Array.prototype.indexOf.call(document.adoptedStyleSheets, sheet) < 0) {
      document.adoptedStyleSheets = Array.prototype.slice.call(document.adoptedStyleSheets).concat(sheet);
    }
  }

  function paint() {
    paintTimer = 0;
    found = [];
    if (marks.length) {
      var idx = buildIndex();
      marks.forEach(function (m) {
        var at = A.locate(idx.text, m, idx.starts);
        var range = at && rangeOf(idx, at.s, at.e);
        if (range) found.push({ m: m, range: range, where: whereAt(idx, at.s) });
      });
    }
    COLORS.concat(SHARED).forEach(function (c) {
      setRanges(c, found.filter(function (f) { return f.m.c === c; }).map(function (f) { return f.range; }));
    });
    place();
  }

  /** 記號重新對位，並把每一處劃線現在的位置告訴閱讀器。 */
  function place() {
    placeTimer = 0;
    placeDots();
    post({ type: 'hits', hits: found.map(function (f) { return { id: f.m.id, rects: rectsOf(f.range), where: f.where }; }) });
  }

  var paintTimer = 0, placeTimer = 0;
  function paintSoon() { if (marks.length && !paintTimer) paintTimer = setTimeout(paint, 150); }
  function placeSoon() { if (marks.length && !paintTimer && !placeTimer) placeTimer = setTimeout(place, 150); }

  // 頁面自己的按鈕會換內容（重新找位置）或只是展開、收合（重新對位）
  var watching = false;
  var textWatch = new MutationObserver(paintSoon);
  var lookWatch = new MutationObserver(placeSoon);
  var sizeWatch = typeof ResizeObserver === 'function' ? new ResizeObserver(placeSoon) : null;
  function watch(on) {
    if (on === watching || !document.body) return;
    watching = on;
    if (on) {
      textWatch.observe(document.body, { childList: true, subtree: true, characterData: true });
      lookWatch.observe(root, { attributes: true, subtree: true, attributeFilter: ['class', 'style', 'hidden', 'open', 'data-theme'] });
      if (sizeWatch) sizeWatch.observe(document.body);
    } else {
      textWatch.disconnect();
      lookWatch.disconnect();
      if (sizeWatch) sizeWatch.disconnect();
    }
  }

  // ── 筆記記號 ✎：放在 <body> 外面的一層，頁面的樣式與程式碰不到 ──────────
  var layer = null, shadow = null, colors = {};
  function placeDots() {
    var noted = found.filter(function (f) { return f.m.note; });
    if (!noted.length) { if (layer) { layer.remove(); layer = null; } return; }
    if (!layer) {
      layer = document.createElement('mdview-marks');
      layer.style.cssText = 'all:initial;position:absolute;left:0;top:0;width:0;height:0;z-index:2147483000';
      shadow = layer.attachShadow({ mode: 'closed' });
      shadow.innerHTML = '<style>button{all:unset;position:absolute;box-sizing:border-box;width:16px;height:16px;border-radius:50%;'
        + 'font:12px/16px sans-serif;text-align:center;color:#fff;cursor:pointer;-webkit-tap-highlight-color:transparent}'
        + 'button.dark{color:#1b1b1b}'
        + 'button::before{content:"";position:absolute;inset:-9px}button:focus-visible{outline:2px solid currentColor;outline-offset:2px}'
        + '@media print{button{display:none}}</style><div></div>';
      root.appendChild(layer);
    }
    var box = shadow.lastChild;
    var o = layer.getBoundingClientRect();
    var k = zoomedRects ? zoom() : 1;
    var dark = root.getAttribute('data-theme') === 'dark';
    var focused = shadow.activeElement && shadow.activeElement.getAttribute('data-id');
    box.textContent = '';
    noted.forEach(function (f) {
      var rs = Array.prototype.filter.call(f.range.getClientRects(), function (r) { return r.width > 0 && r.height > 0; });
      var r = rs[rs.length - 1];
      if (!r || clipped(f.range.endContainer, r)) return;
      var b = document.createElement('button');
      b.type = 'button';
      b.textContent = '✎';
      b.title = '筆記';
      b.setAttribute('aria-label', '這處劃線有筆記，打開筆記');
      b.setAttribute('data-id', f.m.id);
      if (dark) b.className = 'dark';
      b.style.background = colors[f.m.c] || '#c4402f';
      // 貼在最後一個字的右上角；靠右緣時往內收，不把頁面撐寬
      b.style.left = Math.max(0, Math.min(r.right - 2 * k, root.clientWidth * (zoomedRects ? 1 : 1 / zoom()) - 17 * k) - o.left) / k + 'px';
      b.style.top = Math.max(0, r.top - 10 * k - o.top) / k + 'px';
      b.addEventListener('click', function (e) {
        e.preventDefault();
        e.stopPropagation();
        post({ type: 'mark', id: f.m.id, rects: rectsOf(f.range), note: 1, touch: touch });
      });
      box.appendChild(b);
      if (focused === f.m.id) b.focus({ preventScroll: true });
    });
  }

  /** 字在頁面自己的捲動區裡、已經捲出去看不到了：不畫記號。 */
  function clipped(node, r) {
    for (var p = node.parentElement; p && p !== document.body && p !== root; p = p.parentElement) {
      if (getComputedStyle(p).overflowY === 'visible') continue;
      var b = p.getBoundingClientRect();
      if (r.bottom <= b.top || r.top >= b.bottom || r.right <= b.left || r.left >= b.right) return true;
    }
    return false;
  }

  // ── 選字：停手後把選到的字與定位資料交給閱讀器，由外面的小選單決定要不要劃線 ──
  var touch = false, dragging = false, selTimer = 0, told = '';

  function typing() {
    var el = document.activeElement;
    return !!el && (/^(?:input|textarea|select)$/i.test(el.localName) || el.isContentEditable);
  }

  function tellSelection() {
    selTimer = 0;
    var sel = window.getSelection();
    var text = sel ? sel.toString().trim() : '';
    if (!text || !sel.rangeCount || sel.isCollapsed || typing()) return clearTold();
    var range = sel.getRangeAt(0);
    var rects = rectsOf(range);
    if (!rects || !document.body.contains(range.commonAncestorContainer)) return clearTold();
    var idx = buildIndex();
    var s = posOf(idx, range.startContainer, range.startOffset);
    var e = posOf(idx, range.endContainer, range.endOffset);
    var t = s === null || e === null ? null : A.trimRange(idx.text, s, e);
    if (!t) return clearTold();
    var raw = rawMax && t.e - t.s <= rawMax ? A.makeAnchor(idx.text, t.s, t.e, idx.starts) : null;
    // 和已有的劃線重疊：合成一處（公開筆記不算）
    var over = [];
    marks.forEach(function (m) {
      if (SHARED.indexOf(m.c) >= 0) return;
      var at = A.locate(idx.text, m, idx.starts);
      if (!at || at.s >= t.e || at.e <= t.s) return;
      over.push(m.id);
      t = { s: Math.min(t.s, at.s), e: Math.max(t.e, at.e) };
    });
    told = text;
    post({
      type: 'select', text: text.slice(0, MAX_TEXT), rects: rects, touch: touch, over: over,
      where: whereAt(idx, t.s),
      anchor: t.e - t.s > MAX_QUOTE ? null : A.makeAnchor(idx.text, t.s, t.e, idx.starts), raw: raw
    });
  }
  function clearTold() {
    if (!told) return;
    told = '';
    post({ type: 'select', text: '' });
  }
  function checkSoon(ms) { clearTimeout(selTimer); selTimer = setTimeout(tellSelection, ms); }

  window.addEventListener('pointerdown', function (e) {
    touch = e.pointerType === 'touch' || e.pointerType === 'pen';
    dragging = e.pointerType === 'mouse' && e.button === 0;
  }, true);
  window.addEventListener('mouseup', function () { dragging = false; checkSoon(touch ? 400 : 50); }, true);
  window.addEventListener('touchend', function () { touch = true; dragging = false; checkSoon(400); }, { capture: true, passive: true });
  document.addEventListener('selectionchange', function () {
    var sel = window.getSelection();
    if (!sel || sel.isCollapsed) { clearTimeout(selTimer); clearTold(); return; }
    if (!dragging) checkSoon(300);
  });
  // 小選單在外面，頁面裡按鍵它收不到：開著時把 Esc 與 Alt+M（移到小選單）轉過去
  window.addEventListener('keydown', function (e) {
    if (!told) return;
    if (e.key === 'Escape') post({ type: 'key', key: 'Escape' });
    else if ((e.altKey && e.code === 'KeyM') || e.key === 'ContextMenu') { e.preventDefault(); post({ type: 'key', key: 'menu' }); }
  }, true);

  // ── 點已劃線處 ────────────────────────────────────────────
  window.addEventListener('click', function (e) {
    if (!found.length || e.defaultPrevented) return;
    var sel = window.getSelection();
    if (sel && !sel.isCollapsed && sel.toString().trim()) return;
    var el = e.target && e.target.closest ? e.target : null;
    if (!el || el.closest('mdview-marks,a[href],button,input,textarea,select,label,summary,[role="button"],[onclick]')) return;
    var k = zoomedRects ? 1 : 1 / zoom(), x = e.clientX * k, y = e.clientY * k;
    // 劃線與公開筆記疊在一起時，點到的是自己的劃線（小選單會列出公開筆記）；都是公開筆記就取比較短的
    var hit = null, rank = function (f) { return SHARED.indexOf(f.m.c) < 0 ? 0 : 1; };
    found.forEach(function (f) {
      if (hit && (rank(f) - rank(hit) || f.m.q.length - hit.m.q.length) >= 0) return;
      if (Array.prototype.some.call(f.range.getClientRects(), function (r) {
        return x >= r.left - 1 && x <= r.right + 1 && y >= r.top - 1 && y <= r.bottom + 6;
      })) hit = f;
    });
    if (hit) post({ type: 'mark', id: hit.m.id, rects: rectsOf(hit.range), touch: touch });
  });

  window.addEventListener('scroll', placeSoon, { passive: true, capture: true });
  window.addEventListener('resize', placeSoon);

  // ── 跳到某一處劃線 ────────────────────────────────────────
  var lastGo = null;
  function go(id, edit) {
    if (paintTimer) { clearTimeout(paintTimer); paint(); }
    show(found.filter(function (x) { return x.m.id === id; })[0], id, edit);
  }
  /** 捲到搜尋結果的那一處；a 是搜尋到的字與前後文。 */
  function find(a) {
    var idx = buildIndex();
    var at = A.locate(idx.text, a, idx.starts);
    var range = at && rangeOf(idx, at.s, at.e);
    show(range && { range: range }, '', false);
  }
  function show(f, id, edit) {
    if (f) {
      for (var p = f.range.startContainer.parentElement; p; p = p.parentElement) {
        if (p.localName === 'details' && !p.open) p.open = true;
      }
    }
    var rects = f && rectsOf(f.range);
    if (!rects) { post({ type: 'gone', id: id, edit: !!edit }); return; }
    if (rects[0][1] < 60 || rects[1][3] > window.innerHeight - 40) {
      f.range.startContainer.parentElement.scrollIntoView({ block: 'center', behavior: 'instant' });
      var top = rectsOf(f.range)[0][1];
      if (top < 60 || top > window.innerHeight * 0.6) window.scrollBy({ top: top - window.innerHeight / 3, behavior: 'instant' });
    }
    setRanges('flash', [f.range]);
    setTimeout(function () { setRanges('flash', []); }, FLASH_MS);
    place();
    post({ type: 'at', id: id, rects: rectsOf(f.range), edit: !!edit });
  }

  window.addEventListener('message', function (e) {
    var d = e.data;
    if (e.source !== window.parent || !d || d.mdview !== 1) return;
    if (d.type === 'marks' && Array.isArray(d.list)) {
      marks = d.list;
      rawMax = d.raw > 0 ? d.raw : 0;
      setLook(d.look);
      watch(marks.length > 0);
      clearTimeout(paintTimer);
      paint();
    } else if (d.type === 'go') {
      lastGo = { id: d.id, at: Date.now() };
      go(d.id, d.edit);
    } else if (d.type === 'find' && d.a) {
      lastGo = { a: d.a, at: Date.now() };
      find(d.a);
    } else if (d.type === 'unselect') {
      told = '';
      var sel = window.getSelection();
      if (sel) sel.removeAllRanges();
    } else if (d.type === 'look') setTimeout(placeSoon, 0);
  });
  // 剛打開就要跳到某一處，之後圖片、字型才載完把字往下推：再對一次
  window.addEventListener('load', function () {
    if (!lastGo || Date.now() - lastGo.at > 5000) return;
    if (lastGo.a) find(lastGo.a); else go(lastGo.id, false);
  });
})();
