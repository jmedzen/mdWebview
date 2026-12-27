/* ================================================================
   mdWebview — 讀到哪一行（reading-spot.js）

   存閱讀進度時記「畫面最上面那一行」。原本記的是頂端以下第一個段落開頭，停在長段落
   中間就記成下一段，重開後沒讀完的那一段被跳過；分段載入的大檔更只用平均行高估算。

   現在記的是頂端那一行所在的段落（行號），再加上這一段已經捲過多少（off，0–1）。
   行號照原本的地方存、會隨帳號同步；off 只對這台裝置有用，另存 localStorage
   （mdw-reading-spot，最多 MAX_FILES 篇），行號對得上才用。
   ================================================================ */
(function (root) {
  'use strict';

  const STORE = 'mdw-reading-spot';
  const MAX_FILES = 100;
  const REF = 22;   // 還原時段落開頭離頂端多遠
  const REACH = 30; // 開頭在這條線以上就算正在讀這一段；要比跳行停的位置（12px，容許差 16px）低

  /** tops：各段開頭的位置（由上到下）。回傳最後一個在 y 以上的是第幾個；都在下面回 0。 */
  function lastAbove(count, topOf, y) {
    let lo = 0, hi = count - 1, best = 0;
    while (lo <= hi) {
      const mid = (lo + hi) >> 1;
      if (topOf(mid) <= y) { best = mid; lo = mid + 1; } else hi = mid - 1;
    }
    return best;
  }

  /** 這一段已經捲過多少（0–1）。top 是段落開頭、span 是到下一段開頭的高度。 */
  function offsetIn(top, span, ref) {
    if (!(span > 0) || top >= ref) return 0;
    return Math.round(Math.min(0.999, (ref - top) / span) * 1e4) / 1e4;
  }

  /** 存下的 off：檔案與行號都對得上才算，否則 0（停在段落開頭）。 */
  function offOf(map, file, line) {
    const e = map && typeof map === 'object' ? map[file] : null;
    return e && e.l === line && e.o > 0 && e.o < 1 ? e.o : 0;
  }

  /** 加上一篇；超過上限先丟最舊的。 */
  function put(map, file, line, off, now) {
    const out = Object.assign({}, map, { [file]: { l: line, o: off, t: now } });
    const keys = Object.keys(out);
    if (keys.length > MAX_FILES) for (const k of keys.sort((a, b) => (out[a].t || 0) - (out[b].t || 0)).slice(0, keys.length - MAX_FILES)) delete out[k];
    return out;
  }

  const BLOCK = 'p, li, h1, h2, h3, h4, h5, h6, tr, pre, blockquote';

  function create(host) {
    const { $, estimateLineFromScrollTop, isVirtualMode, stickyTopInset } = host;

    // 註腳排在正文後面，行號不照順序，不算
    const anchors = () => document.querySelectorAll('#markdownBody .line-anchor:not([data-fn])');
    const topOf = (el) => el.getBoundingClientRect().top;
    const spanOf = (list, i) => (i + 1 < list.length ? topOf(list[i + 1]) : $('markdownBody').getBoundingClientRect().bottom) - topOf(list[i]);

    /** 畫面最上面那一行：{ line, off }；沒有行號可用時 line 是 null。 */
    function here(content) {
      const list = anchors();
      const rough = () => ({ line: isVirtualMode() ? estimateLineFromScrollTop() : null, off: 0 });
      if (!list.length) return rough();
      const box = content.getBoundingClientRect();
      const top = box.top + stickyTopInset(content);
      // 大檔快速捲到還沒載入的地方：畫面上沒有段落，先用估算的
      if (isVirtualMode() && (topOf(list[0]) > box.bottom || list[list.length - 1].closest('.chunk, #markdownBody').getBoundingClientRect().bottom < top)) return rough();
      let i = lastAbove(list.length, k => topOf(list[k]), top + REACH);
      const block = list[i].closest(BLOCK);
      // 頂端正好在兩段之間的空白：上一段已經看不到了，算下一段
      if (block && i + 1 < list.length && block.getBoundingClientRect().bottom <= top + 4 && topOf(list[i + 1]) < box.bottom) i++;
      return { line: parseInt(list[i].dataset.line, 10) || null, off: offsetIn(topOf(list[i]), spanOf(list, i), top + REF) };
    }

    /** 要回到 line 這一段的 off 處，段落開頭該離內容區頂端多遠（px，可以是負的）。 */
    function topFor(line, off) {
      const ref = REF + stickyTopInset($('content'));
      if (!off) return ref;
      const list = anchors();
      for (let i = 0; i < list.length; i++) if (Number(list[i].dataset.line) === line) return ref - off * Math.max(0, spanOf(list, i));
      return ref;
    }

    function read() {
      try { return JSON.parse(root.localStorage.getItem(STORE) || '{}') || {}; } catch (_) { return {}; }
    }
    function save(file, at) {
      if (!file || !at.line) return;
      try { root.localStorage.setItem(STORE, JSON.stringify(put(read(), file, at.line, at.off, Date.now()))); } catch (_) { /* 無痕模式存不了就算了 */ }
    }

    return {
      here, topFor, save,
      topVisibleLine: (content) => here(content).line,
      savedOff: (file, line) => offOf(read(), file, line),
      clear: () => { try { root.localStorage.removeItem(STORE); } catch (_) {} }
    };
  }

  const api = { create, lastAbove, offsetIn, offOf, put, MAX_FILES };
  root.MdwReadingSpot = api;
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
})(typeof window !== 'undefined' ? window : globalThis);
