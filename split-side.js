/* ================================================================
   mdWebview — 對讀：左側欄跟著正在讀的那一篇（split-side.js）

   2026-12-25 新功能。對讀時只有主頁這一個左側欄：
   - 最上面一行寫明現在是哪一篇。
   - 「大綱／科判」：正在讀的是內嵌頁那一篇時，把它的大綱或科判照樣搬過來（mirror）。
     內嵌頁自己的側欄照常運作，只是看不見、大小跟主頁這一格一樣；這裡是它的分身，
     按鍵、捲動、輸入都轉給它，它一更新分身就跟著更新。所以篩選、收合、朗讀此科都能用，不必另寫一套。
   - 檔案樹：每一篇開著的經文都標出來，並寫在左邊還是右邊。
   純函式（morph、pathOf、nodeAt）供測試。說明見 ARCHITECTURE.md §28.5。
   ================================================================ */
(function (root) {
  'use strict';

  // 指到別的元素的屬性不抄：分身的 id 改名了，抄過來會指到主頁自己的元件
  const SKIP_ATTR = new Set(['for', 'aria-controls', 'aria-labelledby', 'aria-describedby', 'aria-owns', 'aria-activedescendant']);
  const nameFor = (n) => (n === 'id' ? 'data-mid' : n);

  /** 讓 dst 長得和 src 一樣；同類的節點就地修改，焦點、捲動位置才留得住。 */
  function morph(src, dst) {
    const keep = new Set();
    for (const a of Array.from(src.attributes)) {
      if (SKIP_ATTR.has(a.name)) continue;
      const n = nameFor(a.name);
      keep.add(n);
      if (dst.getAttribute(n) !== a.value) dst.setAttribute(n, a.value);
    }
    for (const a of Array.from(dst.attributes)) if (!keep.has(a.name)) dst.removeAttribute(a.name);
    const from = src.childNodes;
    for (let i = 0; i < from.length; i++) {
      const s = from[i], d = dst.childNodes[i];
      if (d && d.nodeType === s.nodeType && d.nodeName === s.nodeName) {
        if (s.nodeType === 1) morph(s, d);
        else if (d.data !== s.data) d.data = s.data;
      } else {
        const fresh = dst.ownerDocument.importNode(s, false);
        if (s.nodeType === 1) morph(s, fresh);
        if (d) dst.replaceChild(fresh, d); else dst.appendChild(fresh);
      }
    }
    while (dst.childNodes.length > from.length) dst.lastChild.remove();
  }

  /** el 在 top 底下的位置（每一層第幾個子節點）；不在底下回 null。 */
  function pathOf(el, top) {
    const path = [];
    for (let n = el; n !== top; n = n.parentNode) {
      if (!n || !n.parentNode) return null;
      path.unshift(Array.prototype.indexOf.call(n.parentNode.childNodes, n));
    }
    return path;
  }
  const nodeAt = (top, path) => path.reduce((n, i) => (n ? n.childNodes[i] : null), top);

  /**
   * @param host.paneWin (slot) → 內嵌頁的 window（還沒好回 null）
   */
  function create(host) {
    const { $, isOn, active, count, side, fileOf, titleOf, paneWin, findTreeRow, closeMobileSidebars, state } = host;
    const rt = { win: null, src: null, box: null, mo: null, raf: 0, off: [], size: null, treeRaf: 0 };

    // ── 最上面一行：現在是哪一篇 ──
    function syncWhich() {
      const el = $('splitWhichName');
      if (el) el.textContent = isOn() ? `${side(active())}：${titleOf(active())}` : '';
    }

    // ── 檔案樹 ──
    function markTree() {
      const tree = $('fileTree');
      if (!tree) return;
      for (const el of tree.querySelectorAll('[data-split-side]')) { el.removeAttribute('data-split-side'); el.classList.remove('split-open'); }
      if (!isOn()) return;
      for (let s = count() - 1; s >= 0; s--) {
        const f = fileOf(s), row = f && findTreeRow(f, 'file');
        if (!row) continue;
        row.classList.toggle('split-open', s > 0);
        const was = row.getAttribute('data-split-side');
        row.setAttribute('data-split-side', side(s) + (was ? '、' + was : ''));
      }
    }

    // ── 大綱／科判的分身 ──
    const mainTabs = () => ['toc', 'kepan'].map(t => document.querySelector(`.sidebar-tab[data-tab="${t}"]`));
    const paneActive = () => rt.win.document.querySelector('#sidebar .sidebar-panel.active');

    function schedule() { if (!rt.raf && rt.win) rt.raf = root.requestAnimationFrame(() => { rt.raf = 0; draw(); }); }

    /** 內嵌頁那一格要和分身一樣大：它只畫看得到的那幾列。 */
    function syncSize() {
      const r = rt.box.getBoundingClientRect();
      if (!r.width || !r.height) return;
      const st = rt.win.document.documentElement.style;
      st.setProperty('--mirror-w', Math.round(r.width) + 'px');
      st.setProperty('--mirror-h', Math.round(r.height) + 'px');
      rt.win.dispatchEvent(new rt.win.Event('resize'));
    }

    function draw() {
      const box = rt.box, src = rt.win && paneActive();
      if (!box || !src || !/^(?:toc|kepan)$/.test(src.dataset.panel || '')) return;
      const changed = src !== rt.src;
      rt.src = src;
      if (changed || !box.firstChild) box.replaceChildren(document.createElement('div'));
      const dst = box.firstChild;
      morph(src, dst);
      dst.removeAttribute('role');
      // value 與捲動位置不是屬性，另外抄；正在打字的那一格不動它
      src.querySelectorAll('input, select').forEach((s) => {
        const d = nodeAt(dst, pathOf(s, src));
        if (d && d !== document.activeElement && d.value !== s.value) d.value = s.value;
      });
      src.querySelectorAll('.toc-list, .kepan-tree, .kepan-results').forEach(copyScroll);
      const label = src.dataset.panel === 'kepan' ? '科判' : '大綱';
      const [toc, kepan] = mainTabs(), use = kepan && !kepan.hidden ? kepan : toc;
      for (const t of [toc, kepan]) {
        if (!t) continue;
        t.classList.toggle('mirror-off', t !== use);
        const l = t.querySelector('.tab-label');
        if (l) l.textContent = t === use ? label : (t === kepan ? '科判' : '大綱');
        if (t !== use && t.classList.contains('active')) use.click();
      }
    }
    function copyScroll(s) {
      const d = nodeAt(rt.box.firstChild, pathOf(s, rt.src) || []);
      if (d && d.nodeType === 1 && Math.abs(d.scrollTop - s.scrollTop) > 1) d.scrollTop = s.scrollTop;
    }

    const twin = (el) => {
      const p = rt.box.firstChild && pathOf(el, rt.box.firstChild);
      return p && rt.src ? nodeAt(rt.src, p) : null;
    };

    function onClick(e) {
      const t = twin(e.target);
      if (!t) return;
      e.stopPropagation();
      const go = e.target.closest('.toc-item-row, .kepan-row, [data-hit]') && !e.target.closest('button, .toc-item-chevron, [data-toggle]');
      if (!/^(?:INPUT|SELECT|OPTION)$/.test(t.nodeName)) {
        e.preventDefault();
        t.dispatchEvent(new rt.win.MouseEvent('click', { bubbles: true, cancelable: true, detail: e.detail }));
      }
      if (go) closeMobileSidebars();
      schedule();
    }
    function onInput(e) {
      const t = twin(e.target);
      if (!t) return;
      t.value = e.target.value;
      t.dispatchEvent(new rt.win.Event(e.type, { bubbles: true }));
    }
    function onCompose(e) {
      const t = twin(e.target);
      if (!t) return;
      t.value = e.target.value;
      t.dispatchEvent(new rt.win.Event(e.type, { bubbles: true }));
    }
    /** 方向鍵、Enter、Esc 交給本尊處理；它移動了停點，焦點就跟到分身裡同一列。 */
    function onKey(e) {
      const t = twin(e.target);
      if (!t || e.altKey || e.ctrlKey || e.metaKey) return;
      const typing = e.target.nodeName === 'INPUT';
      if (e.target.nodeName === 'SELECT' || (typing && !/^(?:Enter|Escape|ArrowDown|ArrowUp)$/.test(e.key))) return;
      if (e.target.nodeName === 'BUTTON' && (e.key === 'Enter' || e.key === ' ')) return;
      const copy = new rt.win.KeyboardEvent('keydown', { key: e.key, code: e.code, shiftKey: e.shiftKey, bubbles: true, cancelable: true });
      if (t.dispatchEvent(copy)) return;
      e.preventDefault();
      e.stopPropagation();
      draw();
      if (typing && e.key !== 'ArrowDown') return;
      const row = rt.box.querySelector('[role=treeitem][tabindex="0"]');
      if (row) row.focus({ preventScroll: false });
    }
    function onScroll(e) {
      const t = e.target.nodeType === 1 && twin(e.target);
      if (t && Math.abs(t.scrollTop - e.target.scrollTop) > 1) t.scrollTop = e.target.scrollTop;
    }

    function buildBox() {
      rt.box = document.createElement('div');
      rt.box.id = 'splitMirror';
      rt.box.className = 'split-mirror';
      rt.box.setAttribute('data-no-t2s', ''); // 本尊已經轉過繁簡
      $('panelKepan').after(rt.box);
      rt.box.addEventListener('click', onClick);
      for (const t of ['input', 'change']) rt.box.addEventListener(t, onInput);
      for (const t of ['compositionstart', 'compositionend']) rt.box.addEventListener(t, onCompose);
      rt.box.addEventListener('keydown', onKey);
      rt.box.addEventListener('scroll', onScroll, true);
      if (typeof root.ResizeObserver === 'function') new root.ResizeObserver(() => { if (rt.win) { syncSize(); schedule(); } }).observe(rt.box);
    }

    function detach() {
      if (!rt.win) return;
      root.cancelAnimationFrame(rt.raf); rt.raf = 0;
      if (rt.mo) rt.mo.disconnect();
      for (const f of rt.off.splice(0)) f();
      try { rt.win.document.body.classList.remove('is-mirrored'); } catch (_) { /* 內嵌頁已經移除 */ }
      rt.win = rt.src = rt.mo = null;
      rt.box.replaceChildren();
      document.body.classList.remove('side-mirror');
      const [toc, kepan] = mainTabs();
      for (const [t, l] of [[toc, '大綱'], [kepan, '科判']]) if (t) { t.classList.remove('mirror-off'); t.querySelector('.tab-label').textContent = l; }
      const now = document.querySelector('.sidebar-tab.active'), ok = kepan && !kepan.hidden ? kepan : toc;
      if (now && now.hidden && ok) ok.click();
    }

    function attach(win) {
      if (!rt.box) buildBox();
      const doc = win.document, bar = doc.getElementById('sidebar');
      if (!bar) return;
      rt.win = win;
      document.body.classList.add('side-mirror');
      doc.body.classList.add('is-mirrored');
      const tab = doc.querySelector('.sidebar-tab[data-tab="kepan"]:not([hidden])') || doc.querySelector('.sidebar-tab[data-tab="toc"]');
      if (tab && !tab.classList.contains('active')) tab.click();
      rt.mo = new root.MutationObserver(schedule);
      rt.mo.observe(bar, { childList: true, subtree: true, attributes: true, characterData: true });
      const scrolled = (e) => { if (rt.src && e.target.nodeType === 1 && rt.src.contains(e.target)) copyScroll(e.target); };
      bar.addEventListener('scroll', scrolled, true);
      rt.off.push(() => { try { bar.removeEventListener('scroll', scrolled, true); } catch (_) { /* 已移除 */ } });
      draw();
      syncSize();
    }

    /** 換了正在讀的那一篇、開檔、關檔時呼叫。 */
    function sync() {
      syncWhich();
      markTree();
      const win = isOn() && active() ? paneWin(active()) : null;
      if (win === rt.win) { if (win) schedule(); return; }
      detach();
      if (win && state.sidebarTab !== undefined) attach(win);
    }

    function setup() {
      const tree = $('fileTree');
      if (tree) new root.MutationObserver(() => {
        if (!isOn() || rt.treeRaf) return;
        rt.treeRaf = root.requestAnimationFrame(() => { rt.treeRaf = 0; markTree(); });
      }).observe(tree, { childList: true, subtree: true });
      // 切到大綱分頁時，分身才有大小
      for (const t of document.querySelectorAll('.sidebar-tab')) t.addEventListener('click', () => { if (rt.win) schedule(); });
    }

    return { setup, sync, syncWhich };
  }

  const api = { create, morph, pathOf, nodeAt };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.MdwSplitSide = api;
})(typeof window !== 'undefined' ? window : globalThis);
