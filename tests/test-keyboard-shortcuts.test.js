/**
 * @file tests/test-keyboard-shortcuts.test.js
 * 鍵盤快捷鍵審計（2026-12）後的修正：
 *   - Esc 一次只關最上層（global-keys.js 關了一層就 preventDefault，其他處理看 defaultPrevented）
 *   - 中文輸入法選字中的 Enter／Esc 不觸發（isImeKey：isComposing 或 Safari 的 keyCode 229）
 *   - 登入／我的帳號／重新驗證視窗按 Esc 可關
 *   - 全站單鍵在對話框開著時不作用；心智圖的 [ ] 不再傳到閱讀區；燈箱的按鍵只給燈箱
 *   - Ctrl/⌘ 0 回到預設字級、Ctrl/⌘ F 大寫鎖定也認
 *   - 快捷鍵一覽列出實際有的鍵
 */
'use strict';
const { test, describe } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');

const ROOT = path.resolve(__dirname, '..');
const read = (f) => fs.readFileSync(path.join(ROOT, f), 'utf8');

/** 假的 document：只記下 keydown 監聽器，和 global-keys.js 用到的幾個方法 */
function fakeEnv({ dialogs = [] } = {}) {
  const listeners = [];
  const doc = {
    addEventListener: (type, fn) => { if (type === 'keydown') listeners.push(fn); },
    querySelectorAll: () => dialogs,
  };
  return { doc, listeners };
}

function loadGlobalKeys(env) {
  const prevDoc = global.document;
  const prevWin = global.window;
  global.document = env.doc;
  global.window = { innerWidth: 1280 };
  delete require.cache[require.resolve('../global-keys.js')];
  const mod = require('../global-keys.js');
  return { mod, restore: () => { global.document = prevDoc; global.window = prevWin; } };
}

function key(k, extra = {}) {
  return Object.assign({ key: k, defaultPrevented: false, preventDefault() { this.defaultPrevented = true; } }, extra);
}

function makeHost(over = {}) {
  const calls = [];
  const el = (display) => ({ style: { display }, classList: { contains: () => false } });
  const els = { adminSettingsOverlay: el('none'), userSettingsOverlay: el('none'), adminSetupOverlay: el('none'), pageSearchBar: { classList: { contains: () => !!over.pageSearch } }, sidebar: { classList: { contains: () => true } } };
  const host = {
    $: (id) => els[id],
    state: { currentFile: over.currentFile || null, fontSize: 18, defaultFontSize: 16, dictSidebarOpen: !!over.dict },
    isMobileBrowser: () => false,
    isAdminSearchOpen: () => false, openAdminSearch: () => calls.push('openAdminSearch'), closeAdminSearch: () => calls.push('closeAdminSearch'),
    isUserMenuOpen: () => false, closeUserMenu: () => calls.push('closeUserMenu'),
    isLibraryOpen: () => false, closeLibrary: () => calls.push('closeLibrary'),
    closeAdminModal: () => calls.push('closeAdminModal'), closeUserSettingsModal: () => calls.push('closeUserSettingsModal'),
    openPageSearch: () => calls.push('openPageSearch'), closePageSearch: () => calls.push('closePageSearch'),
    toggleDictSidebar: (v) => calls.push('toggleDictSidebar:' + v), closeMobileSidebars: () => calls.push('closeMobileSidebars'),
    applyFontSize: (n) => calls.push('font:' + n), saveAdminCurrentPage: () => calls.push('save'),
  };
  return { host, calls };
}

describe('global-keys.js 工具', () => {
  test('isImeKey：isComposing 或 keyCode 229 都算選字中', () => {
    const { isImeKey } = require('../global-keys.js');
    assert.equal(isImeKey({ isComposing: true }), true);
    assert.equal(isImeKey({ isComposing: false, keyCode: 229 }), true);
    assert.equal(isImeKey({ isComposing: false, keyCode: 13 }), false);
    assert.equal(isImeKey(null), false);
  });

  test('anyDialogOpen：看得到的 aria-modal 才算', () => {
    const shown = { hidden: false, getClientRects: () => [1] };
    const gone = { hidden: false, getClientRects: () => [] };
    const hiddenAttr = { hidden: true, getClientRects: () => [1] };
    let env = fakeEnv({ dialogs: [gone, hiddenAttr] });
    let g = loadGlobalKeys(env);
    try { assert.equal(g.mod.anyDialogOpen(), false); } finally { g.restore(); }
    env = fakeEnv({ dialogs: [gone, shown] });
    g = loadGlobalKeys(env);
    try { assert.equal(g.mod.anyDialogOpen(), true); } finally { g.restore(); }
  });
});

describe('Esc 一次只關最上層', () => {
  function run(over, ev, dialogs) {
    const env = fakeEnv({ dialogs });
    const g = loadGlobalKeys(env);
    try {
      const { host, calls } = makeHost(over);
      g.mod.create(host).setupGlobalKeys();
      assert.equal(env.listeners.length, 1);
      env.listeners[0](ev);
      return calls;
    } finally { g.restore(); }
  }

  test('頁內搜尋與辭典都開著：只關頁內搜尋，並標記已處理', () => {
    const ev = key('Escape');
    const calls = run({ pageSearch: true, dict: true }, ev);
    assert.deepEqual(calls, ['closePageSearch']);
    assert.equal(ev.defaultPrevented, true);
  });

  test('別的處理已經關掉一層（defaultPrevented）：不再關', () => {
    const ev = key('Escape'); ev.defaultPrevented = true;
    assert.deepEqual(run({ pageSearch: true }, ev), []);
  });

  test('輸入法選字中的 Esc：不關任何東西', () => {
    assert.deepEqual(run({ dict: true }, key('Escape', { keyCode: 229 })), []);
    assert.deepEqual(run({ dict: true }, key('Escape', { isComposing: true })), []);
  });

  test('有別的對話框開著（登入、燈箱…）：不去關它後面的辭典', () => {
    const dlg = { hidden: false, getClientRects: () => [1] };
    assert.deepEqual(run({ dict: true }, key('Escape'), [dlg]), []);
  });

  test('Ctrl/⌘ 0 回到預設字級；Ctrl/⌘ F 大寫鎖定也認', () => {
    assert.deepEqual(run({}, key('0', { ctrlKey: true })), ['font:16']);
    assert.deepEqual(run({ currentFile: 'a.md' }, key('F', { metaKey: true })), ['openPageSearch']);
    assert.deepEqual(run({}, key('=', { ctrlKey: true })), ['font:19']);
  });
});

describe('各處的修正', () => {
  const app = read('app.js');

  test('app.js 不再自己處理全站 Esc／字級，改呼叫 setupGlobalKeys()', () => {
    assert.ok(!app.includes('// ESC key → Exit open modals'), '舊的全站鍵盤處理應已搬到 global-keys.js');
    assert.match(app, /\n {4}setupGlobalKeys\(\);\n/);
  });

  test('搜尋框、頁內搜尋框的 Enter 擋輸入法選字', () => {
    assert.match(app, /searchInput\.addEventListener\('keydown', \(e\) => \{\s*if \(e\.key === 'Enter' && !isImeKey\(e\)\)/);
    assert.match(app, /\$\('pageSearchInput'\)\.addEventListener\('keydown', \(e\) => \{\s*if \(isImeKey\(e\)\) return;/);
  });

  test('登入／我的帳號／重新驗證按 Esc 可關；同意條款不行', () => {
    const acc = read('account-ui.js');
    const i = acc.indexOf('const escClose = [');
    assert.ok(i > 0);
    const block = acc.slice(i, acc.indexOf('});', i));
    for (const id of ['reauthOverlay', 'accountAuthOverlay', 'accountSettingsOverlay']) assert.ok(block.includes(`'${id}'`), id);
    assert.ok(!block.includes('consentOverlay'));
    assert.ok(block.includes("finishReauth(false)"), '重新驗證按 Esc 等同取消');
  });

  test('心智圖的 [ ] 不傳到閱讀區；全站 [ ] 與 M 在對話框開著時不作用', () => {
    assert.match(read('kepan-mindmap.js'), /if \(e\.key === '\[' \|\| e\.key === '\]'\) \{ e\.preventDefault\(\); e\.stopPropagation\(\);/);
    assert.match(read('kepan-sidebar.js'), /MdwGlobalKeys\.anyDialogOpen\(\)\)+ return;/);
    assert.match(read('kepan-mindmap.js'), /MdwGlobalKeys\.anyDialogOpen\(\)\)+ return;/);
    assert.match(read('shortcuts-help.js'), /MdwGlobalKeys\.anyDialogOpen\(\)\)+ return;/);
    assert.match(read('notes-panel.js'), /MdwGlobalKeys\.anyDialogOpen\(\)\)+ return;/);
  });

  test('燈箱在 window capture 處理按鍵並 stopPropagation', () => {
    const lb = read('media-lightbox.js');
    assert.match(lb, /if \(handled\) \{ e\.preventDefault\(\); e\.stopPropagation\(\); \}\n {4}\}, true\);/);
  });

  test('快捷鍵一覽列出 M、[ ]、Ctrl/⌘ 0、搜尋結果頁 J K N P、燈箱', () => {
    const sh = read('shortcuts-help.js');
    for (const k of ["['M',", "['[ ]',", "['Ctrl/⌘ 0',", "['↑ ↓ 或 J K',", "['N P',", "['看大圖',", "['Ctrl/⌘ Enter',"]) assert.ok(sh.includes(k), k);
  });
});
