/**
 * @file tests/test-keyboard-shortcuts.test.js
 * 鍵盤快捷鍵審計（2026-12）後的修正：
 *   - Esc 一次只關最上層（global-keys.js 關了一層就 preventDefault，其他處理看 defaultPrevented）
 *   - 中文輸入法選字中的 Enter／Esc 不觸發（isImeKey：isComposing 或 Safari 的 keyCode 229）
 *   - 登入／我的帳號／重新驗證視窗按 Esc 可關
 *   - 全站單鍵在對話框開著時不作用；心智圖的 [ ] 不再傳到閱讀區；燈箱的按鍵只給燈箱
 *   - Ctrl/⌘ 0 回到預設字級、Ctrl/⌘ F 大寫鎖定也認
 *   - 快捷鍵一覽列出實際有的鍵
 *   - 建議 9：偏好設定「單鍵快捷鍵」總開關（關掉時 ? / M [ ] J K N P 不作用）
 *   - 建議 10：Alt D 辭典、Alt B 左側欄、Alt PageUp／PageDown 上下篇、閱讀頁 / 全文搜尋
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
    applyFontSize: (n) => calls.push('font:' + n), stepFontSize: (d) => calls.push('step:' + d), saveAdminCurrentPage: () => calls.push('save'),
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
    assert.deepEqual(run({}, key('=', { ctrlKey: true })), ['step:1']);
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
    assert.match(read('kepan-mindmap.js'), /if \(\(e\.key === '\[' \|\| e\.key === '\]'\) && [^{]*\{ e\.preventDefault\(\); e\.stopPropagation\(\);/);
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

describe('建議 10：Alt D／B／PageUp／PageDown 與閱讀頁 /', () => {
  function run(over, ev, opts = {}) {
    const env = fakeEnv({ dialogs: opts.dialogs });
    const prevDoc = global.document, prevWin = global.window;
    global.document = env.doc;
    global.window = { innerWidth: 1280, localStorage: opts.storage };
    delete require.cache[require.resolve('../global-keys.js')];
    const mod = require('../global-keys.js');
    try {
      const { host, calls } = makeHost(over);
      const btn = (id, shown = true) => ({ hidden: false, getClientRects: () => (shown ? [1] : []), click: () => calls.push('click:' + id) });
      const els = {
        dictToggleBtn: btn('dictToggleBtn', opts.dictBtn !== false),
        sidebarToggle: btn('sidebarToggle'),
        globalSearchInput: { focus: () => calls.push('focus:search'), select() {} },
      };
      const base$ = host.$;
      host.$ = (id) => (id in els ? els[id] : base$(id));
      host.openSidebarTab = (name) => calls.push('tab:' + name);
      host.goAdjacentDoc = (step) => calls.push('doc:' + step);
      mod.create(host).setupGlobalKeys();
      env.listeners[0](ev);
      return { calls, ev };
    } finally { global.document = prevDoc; global.window = prevWin; }
  }
  const alt = (code, extra = {}) => key(code === 'PageUp' || code === 'PageDown' ? code : '∂', Object.assign({ code, altKey: true, target: { tagName: 'BODY' } }, extra));

  test('Alt D 開關辭典、Alt B 開關左側欄（看 e.code，Mac Option 也行）', () => {
    let r = run({}, alt('KeyD'));
    assert.deepEqual(r.calls, ['click:dictToggleBtn']);
    assert.equal(r.ev.defaultPrevented, true);
    assert.deepEqual(run({}, alt('KeyB')).calls, ['click:sidebarToggle']);
  });

  test('網站沒開辭典（按鈕藏起來）時 Alt D 不攔截', () => {
    const r = run({}, alt('KeyD'), { dictBtn: false });
    assert.deepEqual(r.calls, []);
    assert.equal(r.ev.defaultPrevented, false);
  });

  test('Alt PageUp／PageDown：閱讀時開上一篇／下一篇，首頁不作用', () => {
    assert.deepEqual(run({ currentFile: 'a.md' }, alt('PageUp')).calls, ['doc:-1']);
    assert.deepEqual(run({ currentFile: 'a.md' }, alt('PageDown')).calls, ['doc:1']);
    assert.deepEqual(run({}, alt('PageDown')).calls, []);
  });

  test('在輸入框、選字中或有對話框開著時，Alt 鍵與 / 都不作用', () => {
    assert.deepEqual(run({}, alt('KeyD', { target: { tagName: 'INPUT' } })).calls, []);
    assert.deepEqual(run({}, alt('KeyB', { keyCode: 229 })).calls, []);
    const dlg = { hidden: false, getClientRects: () => [1] };
    assert.deepEqual(run({}, alt('KeyB'), { dialogs: [dlg] }).calls, []);
    assert.deepEqual(run({ currentFile: 'a.md' }, key('/', { target: { tagName: 'TEXTAREA' } })).calls, []);
  });

  test('閱讀頁按 /：打開側欄全文搜尋並把游標放進搜尋框；首頁的 / 留給 home-page.js', () => {
    const r = run({ currentFile: 'a.md' }, key('/', { target: { tagName: 'BODY' } }));
    assert.deepEqual(r.calls, ['tab:search', 'focus:search']);
    assert.equal(r.ev.defaultPrevented, true);
    assert.deepEqual(run({}, key('/', { target: { tagName: 'BODY' } })).calls, []);
  });

  test('單鍵快捷鍵關掉時，閱讀頁的 / 不作用；Alt 鍵不受影響', () => {
    const off = { getItem: () => 'off' };
    assert.deepEqual(run({ currentFile: 'a.md' }, key('/', { target: { tagName: 'BODY' } }), { storage: off }).calls, []);
    assert.deepEqual(run({}, alt('KeyD'), { storage: off }).calls, ['click:dictToggleBtn']);
  });
});

describe('建議 9：單鍵快捷鍵總開關', () => {
  function withStorage(fn) {
    const store = new Map();
    const ls = { getItem: (k) => (store.has(k) ? store.get(k) : null), setItem: (k, v) => store.set(k, String(v)), removeItem: (k) => store.delete(k) };
    const prevWin = global.window;
    global.window = { localStorage: ls };
    delete require.cache[require.resolve('../global-keys.js')];
    try { return fn(require('../global-keys.js'), store); } finally { global.window = prevWin; delete require.cache[require.resolve('../global-keys.js')]; }
  }

  test('預設開著；關掉存 off，再打開就刪掉', () => {
    withStorage((g, store) => {
      assert.equal(g.singleKeysEnabled(), true);
      g.setSingleKeysEnabled(false);
      assert.equal(store.get(g.SINGLE_KEYS_STORAGE), 'off');
      assert.equal(g.singleKeysEnabled(), false);
      g.setSingleKeysEnabled(true);
      assert.equal(store.has(g.SINGLE_KEYS_STORAGE), false);
      assert.equal(g.singleKeysEnabled(), true);
    });
  });

  test('localStorage 讀不到（無痕模式）時當作開著', () => {
    const prevWin = global.window;
    global.window = { get localStorage() { throw new Error('denied'); } };
    delete require.cache[require.resolve('../global-keys.js')];
    try { assert.equal(require('../global-keys.js').singleKeysEnabled(), true); } finally { global.window = prevWin; delete require.cache[require.resolve('../global-keys.js')]; }
  });

  test('? / M [ ] J K N P 各自看總開關；↑ ↓ 不受影響', () => {
    const gate = /MdwGlobalKeys && !window\.MdwGlobalKeys\.singleKeysEnabled\(\)/;
    for (const f of ['shortcuts-help.js', 'home-page.js', 'kepan-sidebar.js', 'kepan-mindmap.js', 'search-view.js']) assert.match(read(f), gate, f);
    const sv = read('search-view.js');
    assert.match(sv, /\(k === 'j' \|\| k === 'k' \|\| k === 'n' \|\| k === 'p'\) && window\.MdwGlobalKeys/);
  });

  test('偏好設定有開關、一覽與 README 寫了新鍵與開關、偏好備份帶上開關', () => {
    const html = read('index.html');
    assert.match(html, /<input type="checkbox" id="settingSingleKeysCheck" checked>/);
    const sh = read('shortcuts-help.js');
    for (const k of ["['Alt B',", "['Alt D',", "['Alt PageUp／PageDown',", '單鍵快捷鍵']) assert.ok(sh.includes(k), k);
    const readme = read('README.md');
    for (const k of ['<kbd>Alt</kbd> + <kbd>D</kbd>', '<kbd>Alt</kbd> + <kbd>B</kbd>', '<kbd>PageUp</kbd>', '單鍵快捷鍵', 'Single-key shortcuts']) assert.ok(readme.includes(k), k);
    const pb = read('prefs-backup.js');
    assert.match(pb, /singleKeys: /);
    assert.match(pb, /setSingleKeysEnabled\(pref\.singleKeys\)/);
  });

  test('卷終頁尾提供 goAdjacentDoc，和頁尾按鈕同一個上一篇／下一篇', () => {
    const rf = read('reader-footer.js');
    assert.match(rf, /function goAdjacentDoc\(step\) \{[\s\S]*?readerFooterModel\(state\.currentFile\)[\s\S]*?openFile\(target\);/);
    assert.match(rf, /return \{ goAdjacentDoc,/);
  });
});
