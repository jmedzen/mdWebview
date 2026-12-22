/* ================================================================
   mdWebview — 從閱讀頁通往白骨觀 3D 骨骼頁（bone-link.js）

   1. 讀《禪祕要法經》時，經名下方有一行「配合 3D 骨骼修白骨觀」（decorateHeader，app.js renderContentHeader 呼叫）。
   2. 選取的字正好是骨名（臗骨、髀骨、脛骨…）時，選字小選單多一顆「看這塊骨」
      （showFor／hide，term-card.js 在小選單出現與收起時呼叫）。
   首頁與右上角選單的「白骨觀」是 index.html 裡的普通連結。頁面本身見 lib/bone-page.js、bone-view.js。
   純函式（isSutra、boneWord）不碰 DOM，Node 測試可直接 require。
   ================================================================ */
(function (root) {
  'use strict';

  // 只認明白是骨頭的詞；「腰」「手腕」這類部位名在經文裡太常見，不打擾讀者。
  // 每個詞在 bone-names.js 都要查得到（tests/test-bone-page.test.js 會檢查）。
  const WORDS = new Set(('頭骨 髑髏 額骨 頂骨 顳骨 枕骨 玉枕骨 蝶骨 篩骨 鼻骨 淚骨 顴骨 頰骨 頷骨 腭骨 犁骨 舌骨 聽小骨 上頜骨 下頜骨 ' +
    '頸骨 項骨 頸椎 胸椎 腰椎 脊骨 背骨 腰骨 薦骨 骶骨 尻骨 尾骨 胸骨 肋骨 脇骨 ' +
    '肩骨 鎖骨 肩胛骨 肱骨 臑骨 臂骨 橈骨 尺骨 肘骨 腕骨 掌骨 指骨 ' +
    '髖骨 臗骨 胯骨 髂骨 坐骨 恥骨 骨盆 股骨 髀骨 膝骨 髕骨 臏骨 膝蓋骨 脛骨 腓骨 小腿骨 大腿骨 ' +
    '踝骨 距骨 跟骨 踵骨 跗骨 蹠骨 跖骨 趾骨 足趺').split(' '));

  /** 這篇是不是《禪祕要法經》（《治禪病祕要法》不算）。 */
  function isSutra(filePath) {
    const name = String(filePath || '').normalize('NFC').split('/').pop();
    return !/^dict:/.test(String(filePath || '')) && /禪[祕秘]要法經/.test(name);
  }

  /** 選取的字正好是骨名就回傳那個詞，否則空字串。 */
  function boneWord(text) {
    const t = String(text || '').trim();
    return WORDS.has(t) ? t : '';
  }

  const ICON = '<svg viewBox="0 0 24 24" aria-hidden="true" focusable="false" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linejoin="round" stroke-linecap="round"><path d="M12 3a8 8 0 0 0-8 8c0 2.6 1.2 4.3 3 5.4V20h10v-3.6c1.8-1.1 3-2.8 3-5.4a8 8 0 0 0-8-8z"/><circle cx="8.9" cy="11.5" r="1.7"/><circle cx="15.1" cy="11.5" r="1.7"/><path d="M12 14v1.5M10 17.5V20M14 17.5V20"/></svg>';

  function decorateHeader(header, filePath) {
    if (!header || !isSutra(filePath)) return;
    const a = document.createElement('a');
    a.className = 'bone-entry btn-hover';
    a.href = '/bones';
    a.innerHTML = `${ICON}<span>配合 3D 骨骼修白骨觀</span>`;
    header.appendChild(a);
  }

  function hide(popup) {
    const el = popup && popup.querySelector('.sel-bone');
    if (el) el.hidden = true;
    if (popup) popup.classList.remove('has-bone');
  }

  /** 回傳有沒有顯示（呼叫端據此重新擺放小選單）。 */
  function showFor(popup, text) {
    const w = boneWord(text);
    if (!popup || !w) { hide(popup); return false; }
    let el = popup.querySelector('.sel-bone');
    if (!el) {
      el = document.createElement('a');
      el.className = 'sel-bone btn-hover';
      el.innerHTML = `${ICON}<span>在 3D 骨骼上看這塊骨</span>`;
      popup.insertBefore(el, popup.querySelector('.sel-hl') || popup.firstChild);
    }
    el.href = `/bones?q=${encodeURIComponent(w)}`;
    el.hidden = false;
    popup.classList.add('has-bone');
    return true;
  }

  const api = { isSutra, boneWord, decorateHeader, showFor, hide, WORDS };
  if (typeof document === 'undefined') { if (typeof module !== 'undefined' && module.exports) module.exports = api; }
  else root.MdwBoneLink = api;
})(typeof window !== 'undefined' ? window : globalThis);
