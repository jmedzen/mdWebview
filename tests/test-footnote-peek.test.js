/**
 * @file tests/test-footnote-peek.test.js
 * 註腳就地預覽（footnote-peek.js，2026-12 學習增強方案第 1 項，版面 A：卡片／底部面板）。
 * 沒有瀏覽器 DOM，這裡測純函式與接線：點註號交給 footnote-peek.js、偏好設定開關、
 * 卡片的無障礙屬性、複製註文時拿掉 id、樣式段落與列印隱藏。
 */
'use strict';
const { test, describe } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');

const ROOT = path.resolve(__dirname, '..');
const read = (f) => fs.readFileSync(path.join(ROOT, f), 'utf8');
const src = read('footnote-peek.js');
const app = read('app.js');
const html = read('index.html');
const css = read('style.css');
const prefs = read('prefs-backup.js');

function withFakeStorage(fn) {
  const store = new Map();
  const fake = {
    getItem: (k) => (store.has(k) ? store.get(k) : null),
    setItem: (k, v) => store.set(k, String(v)),
    removeItem: (k) => store.delete(k),
  };
  const desc = Object.getOwnPropertyDescriptor(globalThis, 'localStorage');
  Object.defineProperty(globalThis, 'localStorage', { value: fake, configurable: true, writable: true });
  try { return fn(store); } finally {
    if (desc) Object.defineProperty(globalThis, 'localStorage', desc);
    else delete globalThis.localStorage;
  }
}

const peek = require('../footnote-peek.js');

describe('footnote-peek.js 純函式', () => {
  test('footnoteIdOf 取出 #fn-def- 之後的 id', () => {
    const ref = (href) => ({ getAttribute: () => href });
    assert.equal(peek.footnoteIdOf(ref('#fn-def-12')), '12');
    assert.equal(peek.footnoteIdOf(ref('#fn-def-note-a')), 'note-a');
    assert.equal(peek.footnoteIdOf(ref('#L12')), '');
    assert.equal(peek.footnoteIdOf(ref(null)), '');
    assert.equal(peek.footnoteIdOf(null), '');
  });

  test('預設就地開卡；偏好設定打開才直接跳到篇末（只存在這台裝置）', () => {
    withFakeStorage((store) => {
      assert.equal(peek.jumpPreferred(), false);
      peek.setJumpPreferred(true);
      assert.equal(store.get(peek.JUMP_STORAGE), 'on');
      assert.equal(peek.jumpPreferred(), true);
      peek.setJumpPreferred(false);
      assert.equal(store.has(peek.JUMP_STORAGE), false);
      assert.equal(peek.jumpPreferred(), false);
    });
  });
});

describe('接線：app.js 只留轉接', () => {
  test('#markdownBody 的點擊委派把註號與 ↩ 交給 handleFootnoteClick', () => {
    assert.match(app, /if \(handleFootnoteClick\(e\)\) return;/);
    // 舊的跳轉程式已搬走，app.js 不再自己處理 .footnote-ref 點擊
    assert.ok(!/const refLink = e\.target\.closest\('\.footnote-ref'\)/.test(app));
    assert.ok(!/const backLink = e\.target\.closest\('\.footnote-backlink'\)/.test(app));
    assert.match(app, /setupFootnotePeek\(\);/);
  });

  test('原本「跳到篇末」的行為保留在 jumpToFootnote：置中、焦點跟過去、閃一下', () => {
    const i = src.indexOf('function jumpToFootnote(');
    const body = src.slice(i, src.indexOf('function jumpBack(', i));
    assert.ok(body.includes("safeScrollToElement(targetEl, $('content'), 'center')"));
    assert.ok(body.includes("setAttribute('tabindex', '-1')"));
    assert.ok(body.includes('targetEl.focus({ preventScroll: true })'));
    assert.ok(body.includes('flash(targetEl)'));
  });

  test('點註號：偏好跳轉、篇末註文裡的註號、找不到註文時都照舊跳到篇末；再點同一個關閉', () => {
    const i = src.indexOf('function handleFootnoteClick(');
    const body = src.slice(i, src.indexOf('function setupFootnotePeek(', i));
    assert.ok(body.includes("ref.closest('.footnotes')"));
    assert.ok(body.includes('if (jumpPreferred()) { jumpToFootnote(ref); return true; }'));
    assert.ok(body.includes('if (!openPeek(ref)) jumpToFootnote(ref);'));
    assert.ok(body.includes('closePeek(true)'));
    assert.ok(body.includes("closest('.footnote-backlink')"));
  });
});

describe('卡片', () => {
  test('是對話框：role=dialog、標題、Esc 關閉並把焦點還給註號', () => {
    assert.ok(src.includes("setAttribute('role', 'dialog')"));
    assert.ok(src.includes("setAttribute('aria-labelledby', 'fnPeekTitle')"));
    assert.ok(/e\.key === 'Escape'[^\n]*closePeek\(true\)/.test(src));
    assert.ok(src.includes("aria-modal', ui.mode === 'sheet' ? 'true' : 'false'"), '只有底部面板是 modal');
    // 輸入法選字中的 Esc 不關卡
    assert.ok(src.includes('e.isComposing || e.keyCode === 229'));
  });

  test('上一則、下一則、到篇末、關閉四個按鈕', () => {
    for (const cls of ['fn-peek-prev', 'fn-peek-next', 'fn-peek-end', 'fn-peek-close']) {
      assert.ok(src.includes(`class="${cls}"`), cls);
    }
    assert.ok(src.includes('‹ 上一則') && src.includes('下一則 ›') && src.includes('到篇末'));
  });

  test('手機與直向平板用底部面板，判斷式和筆記編輯框一樣', () => {
    assert.ok(src.includes("'(max-width: 768px), (pointer: coarse) and (orientation: portrait)'"));
    // 面板蓋住註號時把那一行捲到面板上方
    assert.ok(src.includes('content.scrollBy({ top: r.bottom - sheetTop + 48, behavior: smoothBehavior() })'));
  });

  test('複製註文時拿掉 id、行號錨點與 ↩，避免畫面上出現重複的 id', () => {
    const i = src.indexOf('function cloneDefContent(');
    const body = src.slice(i, src.indexOf('function defPlainText(', i));
    assert.ok(body.includes(".footnote-backlink').forEach(n => n.remove())"));
    assert.ok(body.includes(".line-anchor').forEach(n => n.remove())"));
    assert.ok(body.includes("[id]').forEach(n => n.removeAttribute('id'))"));
  });

  test('虛擬捲動：先在同一區塊找註文，再找整篇', () => {
    assert.ok(src.includes("ref.closest('section.chunk')"));
  });

  test('註文已是畫面上轉好的繁／簡字，卡片內文不再轉一次；換繁簡就關卡', () => {
    assert.ok(src.includes('<div class="fn-peek-body" data-no-t2s>'));
    assert.ok(src.includes("attributeFilter: ['data-display-script']"));
  });

  test('滑過預覽只在有滑鼠的裝置，延遲 0.4 秒', () => {
    assert.ok(src.includes("'(hover: hover) and (pointer: fine)'"));
    assert.ok(src.includes('const TIP_DELAY_MS = 400;'));
  });
});

describe('偏好設定與樣式', () => {
  test('偏好設定有「點註腳直接跳到篇末」開關，並納入偏好備份', () => {
    assert.ok(html.includes('id="settingFootnoteJumpCheck"'));
    assert.ok(html.includes('點註腳直接跳到篇末'));
    assert.ok(src.includes("$('settingFootnoteJumpCheck')"));
    assert.ok(prefs.includes('footnoteJump: !!(window.MdwFootnotePeek && window.MdwFootnotePeek.jumpPreferred())'));
    assert.ok(prefs.includes('window.MdwFootnotePeek.setJumpPreferred(pref.footnoteJump)'));
  });

  test('style.css 檔尾有一段註腳預覽，用既有顏色變數，列印時隱藏', () => {
    const i = css.indexOf('§40 註腳就地預覽');
    // 之後的新功能也一律加在檔尾，這一段會慢慢往前移；只要求在後段（2026-12-20 由 0.9、2026-12-25 由 0.8 放寬）
    assert.ok(i > css.length * 0.75, '樣式要加在 style.css 檔尾');
    const seg = css.slice(i);
    assert.ok(seg.includes('.fn-peek.sheet'));
    assert.ok(seg.includes('var(--bg-primary)') && seg.includes('var(--border-color)'));
    assert.ok(!/#[0-9a-f]{3,6}\b/i.test(seg.replace(/rgba?\([^)]*\)/g, '')), '不另外定色');
    assert.ok(seg.includes('@media print { .fn-peek, .fn-peek-tip { display: none !important; } }'));
  });
});
