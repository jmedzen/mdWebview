/**
 * @file tests/test-reading-paths.test.js
 * UI/UX 報告第 13 項（2026-12-20）：站長在後台排讀經路線，首頁「入門次第」顯示進度與下一篇。
 */
const { test, describe } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const RP = require('../lib/reading-paths.js');
const FE = require('../reading-paths.js');
const read = f => fs.readFileSync(path.join(__dirname, '..', f), 'utf8');

const SAMPLE = `# 初學入門｜先讀短的
心經/心經講記.md｜心經講記
// 備註不顯示
金剛經\\金剛經講記.md

# 唯識
[[八識規矩頌]]
#
空的「#」後面的篇歸到預設路線`;

describe('lib/reading-paths.js', () => {
  test('parse：「#」開頭是路線，其餘每行一篇；「｜」後是說明或篇名；備註略過；反斜線改正斜線', () => {
    const r = RP.parse(SAMPLE);
    assert.equal(r.length, 3);
    assert.equal(r[2].title, '入門次第');
    assert.deepEqual(r[0], { title: '初學入門', desc: '先讀短的', steps: [{ path: '心經/心經講記.md', name: '心經講記' }, { path: '金剛經/金剛經講記.md', name: '' }] });
    assert.deepEqual(r[1].steps, [{ path: '八識規矩頌', name: '' }]);
  });
  test('parse：沒寫路線名稱的篇歸到「入門次第」；空路線不留；最多 6 條、每條 40 篇', () => {
    assert.equal(RP.parse('a/b.md')[0].title, '入門次第');
    assert.deepEqual(RP.parse('# 空的\n# 也空'), []);
    const many = Array.from({ length: 8 }, (_, i) => `# 路線${i}\n` + Array.from({ length: 50 }, (_, j) => `x/${i}-${j}.md`).join('\n')).join('\n');
    const r = RP.parse(many);
    assert.equal(r.length, RP.MAX_PATHS);
    assert.equal(r[0].steps.length, RP.MAX_STEPS);
  });
  test('toText 與 parse 互為反向', () => {
    const r = RP.parse(SAMPLE).slice(0, 2);
    assert.deepEqual(RP.parse(RP.toText(r)), r);
    assert.equal(FE.toText(r), RP.toText(r));
  });
  test('publicPaths：拿掉黑名單與不存在的篇（只寫檔名的留給前端找），整條空了就不出', () => {
    const r = RP.parse('# A\na/1.md\na/2.md\n只寫檔名\n# B\nb/x.md');
    const out = RP.publicPaths(r, { exists: p => p !== 'a/2.md' && p !== 'b/x.md', isBlacklisted: p => p === 'a/1.md' });
    assert.deepEqual(out, [{ title: 'A', desc: '', steps: [{ path: '只寫檔名', name: '' }] }]);
    assert.deepEqual(RP.publicPaths(undefined), []);
  });
});

describe('reading-paths.js 前端純函式', () => {
  const steps = [{ path: 'a' }, { path: 'b' }, { path: 'c' }];
  test('summarize：讀完幾篇、第一篇還沒讀完的是下一篇', () => {
    const prog = { a: { pct: 100 }, b: { pct: 40, line: 12 } };
    assert.deepEqual(FE.summarize(steps, s => prog[s.path] || null), { total: 3, done: 1, next: { index: 1, pct: 40, line: 12 } });
    assert.deepEqual(FE.summarize(steps, () => null).next, { index: 0, pct: null, line: 0 });
    assert.equal(FE.summarize(steps, () => ({ pct: 100 })).next, null);
  });
  test('跳著讀：讀完的不算在前面，下一篇是第一篇還沒讀完的', () => {
    const prog = { c: { pct: 100 } };
    const s = FE.summarize(steps, x => prog[x.path] || null);
    assert.equal(s.done, 1);
    assert.equal(s.next.index, 0);
  });
  test('stepLabel、stepName', () => {
    assert.equal(FE.stepLabel(99), '讀完');
    assert.equal(FE.stepLabel(0.2), '1%');
    assert.equal(FE.stepLabel(null), '');
    assert.equal(FE.stepName({ path: '心經/長老-心經.md' }), '長老-心經');
    assert.equal(FE.stepName({ path: 'x.md', name: '心經講記' }), '心經講記');
  });
});

describe('接線', () => {
  test('server：存設定時解析文字框；/api/suggest-list 回 readingPaths，檔案要存在', () => {
    const s = read('server.js');
    assert.match(s, /readingPaths: sl\.readingPaths !== undefined \? readingPaths\.parse\(sl\.readingPaths\) : \(existing\.readingPaths \|\| \[\]\)/);
    assert.match(s, /const paths = readingPaths\.publicPaths\(sl\.readingPaths, \{/);
    assert.match(s, /exists: p => \{ const r = resolveMdPath\(p\); return !!r && fs\.existsSync\(r\.resolved\); \}/);
    assert.match(s, /readingPaths: paths,/);
  });
  test('後台有文字框，載入與儲存都接上', () => {
    assert.match(read('index.html'), /<textarea id="suggestReadingPaths"/);
    const a = read('admin-settings.js');
    assert.match(a, /\$\('suggestReadingPaths'\)/);
    assert.match(a, /window\.MdwReadingPaths\.toText\(sl\.readingPaths \|\| \[\]\)/);
  });
  test('首頁有區塊，renderHome 會畫，向下提示也算它', () => {
    assert.match(read('index.html'), /<section class="home-paths" id="homePaths" hidden aria-labelledby="homePathsLabel"><\/section>/);
    const h = read('home-page.js');
    assert.match(h, /renderHomeContinue\(\);\n    renderHomePaths\(\);/);
    assert.match(h, /\['homeContinue', 'homeReview', 'homePaths', 'homeNotice', 'homeColumns'\]/);
  });
  test('已登記：index.html、sw.js、Dockerfile', () => {
    assert.match(read('index.html'), /<script src="reading-paths\.js\?v=__APP_VERSION__" defer><\/script>/);
    assert.match(read('sw.js'), /'\/reading-paths\.js'/);
    assert.match(read('Dockerfile'), /reading-paths\.js/);
  });
  test('CSS：手機一欄、「下一篇」至少 44px', () => {
    const css = read('style.css');
    assert.match(css, /\.rp-card \.rp-next \{\n  margin: auto 0 0;[^}]*min-height: 44px;/);
    assert.match(css, /@media \(max-width: 768px\) \{\n  \.home-paths \{ margin-top: 64px; \}\n  \.rp-grid \{ grid-template-columns: minmax\(0, 1fr\);/);
  });
});
