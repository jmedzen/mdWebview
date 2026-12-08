// 全站按鈕滑過效果統一（B+，2026-12-07）：一組主題變數＋一條共用規則，舊的各自 :hover 不再出現。
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const path = require('path');

const css = fs.readFileSync(path.join(__dirname, '..', 'style.css'), 'utf8');
const start = css.indexOf('§39 全站按鈕滑過效果');
const block = css.slice(start);
const before = css.slice(0, start).replace(/\/\*[\s\S]*?\*\//g, '');

/** §39 共用規則清單裡的按鈕 class（單一 class 的項目）。 */
function sharedButtonClasses() {
  const a = block.indexOf(':is(\n');
  const b = block.indexOf('\n)', a);
  return block.slice(a + 5, b).split('\n').map(s => s.trim().replace(/,$/, ''))
    .filter(s => /^\.[a-z0-9-]+$/.test(s)).map(s => s.slice(1));
}

test('§39 存在，且每個主題都拿得到 B+ 變數', () => {
  assert.ok(start > 0, 'style.css 應有 §39 全站按鈕滑過效果');
  for (const v of ['--btn-hover-bg', '--btn-hover-border', '--btn-hover-text', '--btn-hover-ring', '--btn-hover-dur']) {
    assert.match(block, new RegExp(`:root \\{[^}]*${v}:`), `:root 應定義 ${v}`);
  }
  // 暗色主題（夜藍、苔夜、Gruvbox）用 30% 強調色底、近白字
  assert.match(block, /\[data-theme="obsidian-dark"\],\n\[data-theme="solarized"\],\n\[data-theme="gruvbox"\] \{[^}]*--btn-hover-bg: color-mix\(in srgb, var\(--accent\) 30%, transparent\)/);
  assert.match(block, /--btn-hover-text: color-mix\(in srgb, var\(--accent-hover\) 12%, #fff\)/);
});

test('滑過只在有滑鼠的裝置生效，觸控用按下回饋', () => {
  assert.match(block, /@media \(hover: hover\) \{\n  :is\(/);
  assert.match(block, /@media \(hover: none\) \{\n  :is\([\s\S]*?\):active:not\(/);
});

test('共用規則：淡底＋內框線＋外圈光暈，排除已選取與停用狀態', () => {
  const notList = block.match(/\):hover:not\((.*?)\) \{/)[1];
  for (const s of [':disabled', '.active', '.is-on', '[aria-pressed="true"]', '.primary', '.bookmarked']) {
    assert.ok(notList.includes(s), `共用滑過規則應排除 ${s}`);
  }
  assert.match(block, /background-color: var\(--btn-hover-bg\);\n    border-color: transparent;\n    color: var\(--btn-hover-text\);/);
  assert.match(block, /box-shadow: inset 0 0 0 1px var\(--btn-hover-border\), 0 0 0 2px var\(--btn-hover-ring\);/);
});

test('涵蓋總覽鈕、標題列圖示鈕、後台按鈕、心智圖與朗讀按鈕', () => {
  const list = sharedButtonClasses();
  for (const c of ['tree-overview-btn', 'control-btn', 'sidebar-toggle', 'secondary-btn', 'cancel-btn', 'btn-diagnose',
    'link-btn', 'mm-btn', 'tts-btn', 'folder-btn', 'listen-btn', 'page-search-close', 'modal-close-btn']) {
    assert.ok(list.includes(c), `共用清單應包含 .${c}`);
  }
  assert.ok(list.length >= 100, `共用清單只有 ${list.length} 個`);
});

test('共用清單裡的按鈕不再有自己的 :hover（避免又長出不同的滑過樣式）', () => {
  const offenders = [];
  for (const c of sharedButtonClasses()) {
    // 允許「狀態＋hover」（例如 .bookmark-btn.bookmarked:hover）與父層 hover 帶出子元素
    const re = new RegExp(`(?:^|[\\s,}>])(?:[a-z]+)?\\.${c}(?::not\\([^)]*\\))?:hover(?![\\w-])`, 'g');
    if (re.test(before)) offenders.push(c);
  }
  assert.deepStrictEqual(offenders, [], `這些按鈕仍有各自的 :hover：${offenders.join(', ')}`);
});

test('資料夾總覽鈕不再整顆反白（強調色實心底）', () => {
  assert.doesNotMatch(css, /\.tree-overview-btn:(?:hover|focus-visible)[^{]*\{[^}]*background: var\(--accent\)/);
  assert.match(block, /\.tree-overview-btn:focus-visible \{ background-color: var\(--btn-hover-bg\)/);
});

test('實心主要按鈕保持實心，滑過只加光暈', () => {
  assert.match(block, /\.submit-btn[\s\S]*?\.tts-btn\.tts-play[\s\S]*?\):hover:not\([^)]*\)[^{]*\{\n    filter: var\(--btn-primary-hover-filter\);\n    box-shadow: 0 0 0 2px var\(--btn-hover-ring\);/);
});

test('§39b 分頁標籤與分段切換也用 B+ 淡底，目前分頁不套滑過', () => {
  const tabs = css.slice(css.indexOf('§39b 分頁標籤與分段切換'));
  assert.ok(tabs.length > 100, '應有 §39b');
  for (const c of ['.sidebar-tab', '.library-tab', '.settings-tab-btn', '.dict-tab', '.segment-btn', '.analytics-range-btn',
    '.user-menu-seg-btn', '.home-search-opt', '.srp-seg button', '.admin-active-tab', '.ann-admin-tab']) {
    assert.ok(tabs.includes(c), `§39b 應包含 ${c}`);
  }
  assert.match(tabs, /@media \(hover: hover\) \{[\s\S]*?\):hover:not\(:disabled, \[disabled\], \.active, \[aria-selected="true"\], \[aria-pressed="true"\]\) \{\n    background-color: var\(--btn-hover-bg\);\n    color: var\(--btn-hover-text\);/);
  const pre = css.slice(0, css.indexOf('§39 全站按鈕滑過效果')).replace(/\/\*[\s\S]*?\*\//g, '');
  for (const c of ['sidebar-tab', 'library-tab', 'settings-tab-btn', 'dict-tab', 'segment-btn', 'analytics-range-btn', 'user-menu-seg-btn', 'home-search-opt']) {
    assert.doesNotMatch(pre, new RegExp(`\\.${c}:hover`), `.${c} 不應再有自己的 :hover`);
  }
  assert.doesNotMatch(pre, /\.srp-seg button:hover/);
});
