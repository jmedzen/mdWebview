/* ================================================================
   home-lotus.js — 首頁封面：大覺精舍蓮花（每天三色）與站名大字（新功能）

   首頁第一屏（index.html #homeMasthead）：站名大字當封面，蓮花壓在字的下半，
   經句落在水面倒影上。樣式在 style.css 檔尾「首頁封面：站名大字＋蓮花」段。

   蓮花：八色（藍紫粉紅橙黃綠青），每天依讀者當地日期從 8 取 3 共 56 組挑一組。
   56 組排成相鄰兩天沒有同色的順序；第一色墊底，第二、三色輪流淡入（CSS 動畫）。
   每天只載入 3 張花與 3 張倒影（assets/lotus/，720px webp）。
   系統設定「減少動態」時只顯示第一色、不浮動（style.css）。

   站名大字：依站名寬度算字級（--cover-em：站名含字距約幾個 em 寬；中文字算 1.2、
   拉丁字母等算 0.8），長站名自動縮小不溢出；站名換了（後台設定載入後 app.js
   改 .welcome-title）也會跟著重算。
   ================================================================ */
(function () {
  'use strict';

  const COLORS = ['blue', 'violet', 'pink', 'red', 'orange', 'yellow', 'green', 'cyan'];

  // 8 取 3 的 56 組，排成相鄰兩組（含第 56 組接回第 1 組）沒有同色的順序；數字是 COLORS 的索引
  const TRIOS = (
    '012 345 016 347 026 357 126 457 013 245 017 246 037 256 137 456 023 145 027 146 ' +
    '237 156 024 135 046 157 034 167 234 567 014 235 067 123 047 125 467 015 236 045 ' +
    '267 035 127 346 057 134 257 136 025 367 124 036 147 056 247 356'
  ).split(' ').map(t => Array.from(t, Number));

  /** 當地日期的日序號：同一天任何時刻都相同（與 home-page.js localDayIndex 同算法）。 */
  function dayIndex(date) {
    return Math.floor(Date.UTC(date.getFullYear(), date.getMonth(), date.getDate()) / 86400000);
  }

  /** 某日的三色：['violet', 'yellow', 'cyan'] 之類。 */
  function trioFor(date) {
    const n = TRIOS.length;
    const i = ((dayIndex(date) % n) + n) % n;
    return TRIOS[i].map(k => COLORS[k]);
  }

  /** 把今天的三色放進 #homeLotus；同一天重畫不會重新載入圖片。 */
  function render(date) {
    const box = document.getElementById('homeLotus');
    if (!box) return;
    const trio = trioFor(date || new Date());
    const key = trio.join(',');
    if (box.dataset.trio === key) return;
    box.dataset.trio = key;
    const flowers = box.querySelectorAll('.home-lotus-flower img');
    const reflects = box.querySelectorAll('.home-lotus-reflect img');
    trio.forEach((c, i) => {
      if (flowers[i]) flowers[i].src = `assets/lotus/lotus-${c}.webp`;
      if (reflects[i]) reflects[i].src = `assets/lotus/lotus-${c}-r.webp`;
    });
  }

  /** 站名含字距（.2em）約幾個 em 寬：中日韓字算 1.2，其他（拉丁字母、數字）算 0.8。 */
  function titleWidth(text) {
    let w = 0;
    for (const ch of Array.from(String(text || '').trim())) {
      w += /[⺀-鿿豈-﫿\u{20000}-\u{3134f}]/u.test(ch) ? 1.2 : 0.8;
    }
    return Math.max(1.2, Math.round(w * 100) / 100);
  }

  function fitTitle() {
    const el = document.querySelector('#homeMasthead .welcome-title');
    if (!el) return;
    el.closest('.home-masthead').style.setProperty('--cover-em', String(titleWidth(el.textContent)));
  }

  function setup() {
    render(new Date());
    fitTitle();
    const title = document.querySelector('#homeMasthead .welcome-title');
    if (title && 'MutationObserver' in window) {
      new MutationObserver(fitTitle).observe(title, { childList: true, characterData: true, subtree: true });
    }
    // 頁面開過夜：回到前景時若已換日就換花色
    document.addEventListener('visibilitychange', () => {
      if (document.visibilityState === 'visible') render(new Date());
    });
  }

  window.HomeLotus = { COLORS, TRIOS, trioFor, render, titleWidth, fitTitle };

  // index.html 把這支放在 #homeLotus 後面 async 載入：執行時蓮花元素通常已經在，
  // 不等 DOMContentLoaded（要等 50 多支 defer 腳本）就先填圖片網址。
  if (document.readyState !== 'loading' || document.getElementById('homeLotus')) {
    setup();
  } else {
    document.addEventListener('DOMContentLoaded', setup, { once: true });
  }
})();
