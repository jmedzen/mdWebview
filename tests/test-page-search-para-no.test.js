/**
 * 本頁搜尋找得到段號「36-091」（2026-12-29，《披尋記》原序本）。
 * 段號畫在段首（block-ids.js 的 .para-no 標記），不是內文的字：
 *   - 輸入段號：跳到那一段並標亮號碼（一般檔比對標記，大檔由 /api/search-file 回傳 no）。
 *   - 只打段的號碼（055、55）：找到 04-055；整個號碼相同才算，不找 155。讀者多半這樣找。
 *   - 只打到一半（36-0、36-）：找出號碼這樣開頭的每一段，依文件順序；完全相同的那一段一定排第一。
 *   - 內文裡有這些數字的地方排在後面；大檔也不會把記號裡的數字當成內文。
 *   - 標亮只加樣式，清掉後內文與標記都原樣。全文搜尋（/api/search）不變。
 */
const { test, describe, before, after } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');

const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'mdweb-parano-'));
const vault = path.join(tmpRoot, 'vault');
const logs = path.join(tmpRoot, 'logs');
const configPath = path.join(tmpRoot, 'config.json');
fs.mkdirSync(vault, { recursive: true });
fs.mkdirSync(logs, { recursive: true });
const DOC = [
  '# 卷第三十六',                                  // 1
  '',
  '云何真實義？謂略有二種，見 36-093b。 ^36-091',  // 3
  '',
  '說頌曰：',                                      // 5
  '　以彼彼諸名　詮彼彼諸法 ^36-092',
  '',
  '## 第二科',                                     // 8
  '',
  '一者、依如所有性，見 36-091，共36種。 ^36-093', // 10
  '',
  '二者、切開的一段。 ^36-093b',                   // 12
  ''
].join('\n');
fs.writeFileSync(path.join(vault, 'a.md'), DOC);
fs.writeFileSync(configPath, JSON.stringify({ settings: { mdRoot: vault, dictionaryEnabled: false } }), 'utf-8');
process.env.LOG_DIR = logs;
process.env.INDEX_DIR = logs;
process.env.CONFIG_PATH = configPath;
process.env.MD_ROOT = vault;

const B = require('../block-ids.js');
const { create } = require('../page-search.js');
const { apiRateLimits } = require('../lib/auth.js');

describe('段號的認法（block-ids.js）', () => {
  test('parseNo：段號、段的號碼、打到一半的段號', () => {
    for (const [q, no] of [['36-091', '36-091'], [' 36-091 ', '36-091'], ['^36-091', '36-091'], ['３６－０９１', '36-091'], ['36–091', '36-091'], ['36-296B1', '36-296b1'], ['36-', '36-'], ['36-0', '36-0'], ['^36-09', '36-09'], ['３６－０', '36-0'], ['055', '055'], ['55', '55'], ['５５', '55'], ['296b', '296b']]) assert.equal(B.parseNo(q), no, q);
    for (const q of ['', null, '-091', '-', '36-b', '經', '第55', '5 5', '見 36-091', '36-091 云何', '36-091-2', 'a1b2c3']) assert.equal(B.parseNo(q), '', String(q));
  });
  test('noRank：完全相同 0、這樣開頭 1、其他 -1', () => {
    assert.deepEqual([['36-093', '36-093'], ['36-093b', '36-093'], ['36-093', '36-'], ['136-093', '36-0'], ['36-093', '36-093b'], ['36-093', ''], [null, '36-']].map(a => B.noRank(...a)), [0, 1, 1, -1, -1, -1, -1]);
  });
  test('noRank：只打段的號碼，整個號碼相同才算；4-55 也找得到 04-055', () => {
    const NOS = ['04-005', '04-050', '04-055', '04-055a', '04-155', '04-550', '05-055', '14-055'];
    const find = q => { const t = B.parseNo(q); return NOS.map(n => [B.noRank(n, t), n]).filter(x => x[0] >= 0).sort((a, b) => a[0] - b[0]).map(x => x[1]); };
    for (const q of ['055', '55', '５５', '0055']) assert.deepEqual(find(q), ['04-055', '04-055a', '05-055', '14-055'], q);
    assert.deepEqual(find('55a'), ['04-055a']);
    assert.deepEqual(find('5'), ['04-005']);
    assert.deepEqual(find('4-55'), ['04-055', '04-055a', '04-550']);
    for (const q of ['04-055', '4-055']) assert.deepEqual(find(q), ['04-055', '04-055a'], q);
    assert.deepEqual(find('04-05'), ['04-050', '04-055', '04-055a'], '打了前面的 0：從頭對起，不當成第 5 段');
    assert.deepEqual(find('4-'), ['04-005', '04-050', '04-055', '04-055a', '04-155', '04-550']);
    for (const q of ['0', '000', '6-055', '955']) assert.deepEqual(find(q), [], q);
  });
  test('mask：只有記號變成空白，字數、行數與每個字的位置不變', () => {
    const m = B.mask(DOC);
    assert.equal(m.length, DOC.length);
    assert.doesNotMatch(m, /\^/);
    assert.equal(m.indexOf('一者'), DOC.indexOf('一者'));
    assert.deepEqual(m.split('\n').map(l => l.trimEnd()), B.strip(DOC).split('\n'));
    assert.match(m, /見 36-091，共36種。/);
    assert.equal(B.mask('10^2'), '10^2');
    assert.equal(B.mask('```\n甲 ^1-001\n```\n乙 ^1-002'), '```\n甲 ^1-001\n```\n乙       ');
  });
  test('numbers：行號就是閱讀畫面放標記的那一行', () => {
    assert.deepEqual(B.numbers(DOC), [{ line: 3, no: '36-091' }, { line: 5, no: '36-092' }, { line: 10, no: '36-093' }, { line: 12, no: '36-093b' }]);
    const drawn = B.mark(DOC).split('\n').flatMap((l, i) => { const m = /data-no="([^"]+)"/.exec(l); return m ? [{ line: i + 1, no: m[1] }] : []; });
    assert.deepEqual(B.numbers(DOC), drawn);
    assert.deepEqual(B.numbers('沒有記號'), []);
  });
});

describe('大檔：/api/search-file', () => {
  let srv, port;
  before(async () => {
    srv = require('../server.js');
    await new Promise(r => srv.server.listen(0, '127.0.0.1', r));
    port = srv.server.address().port;
    await srv.buildSearchIndexAsync(true); // 先建好：查詢時才不會另外在背景重建，測試結束後還留著監看
  });
  after(async () => {
    srv.resetTreeWatcher();
    srv.resetDictWatcher();
    srv.resetConfigWatcher();
    await srv.terminateWorkerPools();
    srv.server.closeAllConnections();
    await new Promise(r => srv.server.close(r));
    fs.rmSync(tmpRoot, { recursive: true, force: true });
  });
  const get = async (p, params) => { apiRateLimits.clear(); return (await fetch(`http://127.0.0.1:${port}${p}?${new URLSearchParams(params)}`)).json(); };
  const hits = async q => (await get('/api/search-file', { path: 'a.md', q, variants: '1' })).matches.map(m => (m.no ? [m.line, m.no] : m.line));

  test('段號、段的號碼、打到一半、沒有的號碼', async () => {
    assert.deepEqual(await hits('36-091'), [[3, '36-091'], 10], '號碼一筆，內文提到的也照列');
    assert.deepEqual(await hits('^36-092'), [[5, '36-092']], '號碼畫在一段的第一行');
    assert.deepEqual(await hits('36-093b'), [[12, '36-093b'], 3], '號碼排第一，前面內文提到的在後');
    assert.deepEqual(await hits('36-093'), [[10, '36-093'], [12, '36-093b'], 3], '完全相同的在前，接著是這樣開頭的，內文最後');
    const all = [[3, '36-091'], [5, '36-092'], [10, '36-093'], [12, '36-093b']];
    for (const q of ['36-', '36-0', '36-09', '３６－０９']) assert.deepEqual(await hits(q), q[0] === '3' ? [...all, 3, 10] : all, q);
    assert.deepEqual(await hits('6-09'), [3, 10], '號碼要從頭對起');
    assert.deepEqual(await hits('36'), [3, 10, 10], '沒有第 36 段，只有內文；卷的 36 不算');
    for (const q of ['092', '92', '９２']) assert.deepEqual(await hits(q), [[5, '36-092']], q);
    assert.deepEqual(await hits('091'), [[3, '36-091'], 10], '內文有這些數字的排在後面');
    assert.deepEqual(await hits('93'), [[10, '36-093'], [12, '36-093b'], 3]);
    assert.deepEqual(await hits('36-92'), [[5, '36-092']]);
    assert.deepEqual(await hits('9'), [3, 10], '不是整個號碼，只找內文');
    assert.deepEqual(await hits('36-999'), []);
    assert.deepEqual(await hits('二種'), [3]);
  });
  test('全文搜尋照舊找得到段號', async () => {
    const r = await get('/api/search', { q: '36-092', mode: 'loose' });
    assert.deepEqual(r.results.map(x => x.file), ['a.md']);
  });
});

// ── page-search.js：只做它用到的 DOM ──
class Text { constructor(t) { this.textContent = t; } }
class El {
  constructor(tag, no) {
    const set = new Set(no ? ['para-no'] : []);
    this.tag = tag; this.no = no; this.textContent = '';
    this.classList = { add: (...c) => c.forEach(x => set.add(x)), remove: (...c) => c.forEach(x => set.delete(x)), contains: c => set.has(c), toString: () => [...set].join(' ') };
  }
  set className(c) { this.classList.add(...c.split(' ')); }
  getAttribute(k) { return k === 'data-no' ? this.no : null; }
  focus() {} select() {} contains() { return false; }
  compareDocumentPosition(o) { return this.parentNode.kids.indexOf(o) > this.parentNode.kids.indexOf(this) ? 4 : 2; }
}
class Body extends El {
  constructor(kids) { super('div'); this.kids = kids; for (const k of kids) k.parentNode = this; this.textContent = 'x'; }
  replaceChild(n, old) { const add = n.kids || [n]; this.kids.splice(this.kids.indexOf(old), 1, ...add); for (const k of add) k.parentNode = this; }
  querySelectorAll(sel) { return this.kids.filter(k => k instanceof El && k.classList.contains(sel.slice(1))); }
  normalize() {
    this.kids = this.kids.reduce((a, k) => { const p = a[a.length - 1]; if (k instanceof Text && p instanceof Text) p.textContent += k.textContent; else a.push(k); return a; }, []);
  }
}
const no = n => new El('span', n);
const show = body => body.kids.map(k => (k instanceof Text ? k.textContent : k.no ? `<${k.no}${k.classList.contains('para-no-hit') ? '*' : ''}${k.classList.contains('active') ? '!' : ''}>` : `[${k.textContent}${k.classList.contains('active') ? '!' : ''}]`)).join('');

function setup(kids, { virtual = null, matches = [] } = {}) {
  const body = new Body(kids);
  const els = { markdownBody: body, pageSearchCount: new El('span'), pageSearchInput: new El('input'), pageSearchBar: new El('div'), content: new El('div') };
  const calls = [], toasts = [];
  const g = {
    window: { MdwBlockIds: B }, Node: { DOCUMENT_POSITION_FOLLOWING: 4 }, NodeFilter: { SHOW_TEXT: 4 },
    document: {
      getElementById: id => els[id] || body.kids.find(k => k.id === id) || null,
      createTreeWalker: () => { const t = body.kids.filter(k => k instanceof Text); let i = -1; return { get currentNode() { return t[i]; }, nextNode: () => ++i < t.length }; },
      createDocumentFragment: () => ({ kids: [], appendChild(n) { this.kids.push(n); } }),
      createTextNode: t => new Text(t), createElement: t => new El(t)
    },
    fetch: async url => { calls.push(['fetch', new URL(url, 'http://x').searchParams.get('q')]); return { ok: true, json: async () => ({ matches }) }; }
  };
  for (const k of Object.keys(g)) { saved[k] = Object.getOwnPropertyDescriptor(globalThis, k); Object.defineProperty(globalThis, k, { value: g[k], configurable: true, writable: true }); }
  const state = { pageSearchMatches: [], pageSearchIndex: -1, virtual };
  let gate = null;
  const ps = create({
    state, isVirtualMode: () => !!virtual, isNarrowView: () => false, s2tQueryEnabled: () => false, variantsParam: () => '0', updateSidebarBackdrop() {},
    safeScrollToElement: el => calls.push(['scroll', el.no || el.textContent]), showToast: m => toasts.push(m),
    centerNextJump: () => calls.push(['center']), setJumpOccurrence: (l, n) => calls.push(['occ', l, n]),
    occurrenceInLine: (list, idx, get) => list.slice(0, idx).filter(x => get(x) === get(list[idx])).length,
    scrollToLineVirtual: async (l, q) => { calls.push(['jump', l, q]); if (gate) await gate; }
  });
  return { ps, body, state, calls, toasts, count: () => els.pageSearchCount.textContent, hold: p => { gate = p; } };
}
const saved = {};
const flush = () => new Promise(r => setImmediate(r));

describe('頁內搜尋：段號（page-search.js）', () => {
  after(() => { for (const [k, d] of Object.entries(saved)) { if (d) Object.defineProperty(globalThis, k, d); else delete globalThis[k]; } });

  test('一般檔：先跳到那一段並標亮號碼，內文提到的排在後面；上一個、下一個、清除', async () => {
    const t = setup([no('36-090'), new Text('前見36-091。'), no('36-091'), new Text('云何真實義？'), no('36-092'), new Text('後見36-091。')]);
    const before = show(t.body);
    await t.ps.doPageSearch('36-091');
    assert.equal(t.count(), '1/3');
    assert.equal(show(t.body), '<36-090>前見[36-091]。<36-091*!>云何真實義？<36-092>後見[36-091]。');
    assert.deepEqual(t.calls.at(-1), ['scroll', '36-091']);
    t.ps.navigatePageSearch(1);
    assert.equal(t.count(), '2/3');
    assert.match(show(t.body), /前見\[36-091!\]。<36-091\*>/);
    t.ps.navigatePageSearch(-1);
    assert.equal(t.count(), '1/3');
    assert.match(show(t.body), /\[36-091\]。<36-091\*!>/);
    t.ps.closePageSearch();
    assert.equal(show(t.body), before, '關掉後內文與號碼原樣');
    assert.deepEqual(t.toasts, []);
  });

  test('一般檔：卷的號碼 36 只找內文；沒有的段號照舊提示', async () => {
    const t = setup([no('36-091'), new Text('共36種。')]);
    await t.ps.doPageSearch('36');
    assert.equal(show(t.body), '<36-091>共[36!]種。');
    await t.ps.doPageSearch('36-08');
    assert.equal(t.count(), '0/0');
    assert.equal(show(t.body), '<36-091>共36種。');
    assert.equal(t.toasts.length, 1);
  });

  test('一般檔：只打到一半，這樣開頭的每一段都找到，依序走；打完整就排第一', async () => {
    const t = setup([no('4-210b'), new Text('甲'), no('4-210'), new Text('乙'), no('4-211'), new Text('丙見4-21。'), no('4-220'), new Text('丁')]);
    await t.ps.doPageSearch('4-21');
    assert.equal(t.count(), '1/4');
    assert.equal(show(t.body), '<4-210b*!>甲<4-210*>乙<4-211*>丙見[4-21]。<4-220>丁');
    t.ps.navigatePageSearch(1);
    t.ps.navigatePageSearch(1);
    assert.equal(show(t.body), '<4-210b*>甲<4-210*>乙<4-211*!>丙見[4-21]。<4-220>丁');
    await t.ps.doPageSearch('4-210');
    assert.equal(t.count(), '1/2');
    assert.equal(show(t.body), '<4-210b*>甲<4-210*!>乙<4-211>丙見4-21。<4-220>丁');
    await t.ps.doPageSearch('4-');
    assert.equal(t.count(), '1/5');
    t.ps.closePageSearch();
    assert.equal(show(t.body), '<4-210b>甲<4-210>乙<4-211>丙見4-21。<4-220>丁');
  });

  test('一般檔：只打 55，跳到 04-055；內文的 55 排在後面', async () => {
    const t = setup([no('4-054'), new Text('共55種。'), no('04-055'), new Text('甲'), no('04-155'), new Text('乙')]);
    for (const q of ['055', '55']) {
      await t.ps.doPageSearch(q);
      assert.match(show(t.body), /<04-055\*!>甲<04-155>乙/, q);
      assert.deepEqual(t.calls.at(-1), ['scroll', '04-055']);
    }
    assert.equal(t.count(), '1/2');
    t.ps.navigatePageSearch(1);
    assert.equal(show(t.body), '<4-054>共[55!]種。<04-055*>甲<04-155>乙');
    assert.equal(await t.ps.findQuiet('55'), 2, '對讀走同一套');
  });

  test('大檔：只打到一半，畫面上這樣開頭的都標亮，目前這一個最亮', async () => {
    const at = l => Object.assign(new El('a'), { id: 'L' + l });
    const t = setup([at(3), no('4-210'), at(5), no('4-211'), at(7), no('4-220')], { virtual: { filePath: 'a.md' }, matches: [{ line: 3, no: '4-210' }, { line: 5, no: '4-211' }] });
    await t.ps.doPageSearch('4-21');
    const marks = () => t.body.querySelectorAll('.para-no').map(e => (e.classList.contains('active') ? 2 : e.classList.contains('para-no-hit') ? 1 : 0));
    assert.deepEqual([t.count(), marks()], ['1/2', [2, 1, 0]]);
    t.ps.navigatePageSearch(1);
    await flush();
    assert.deepEqual([t.count(), marks()], ['2/2', [1, 2, 0]]);
    assert.deepEqual(t.calls.slice(-2), [['center'], ['jump', 5, null]]);
  });

  test('對讀：回報幾處、跳到第幾處、清掉', async () => {
    const t = setup([no('36-091'), new Text('甲')]);
    assert.equal(await t.ps.findQuiet('36-091'), 1);
    t.ps.goToMatch(0);
    assert.equal(show(t.body), '<36-091*!>甲');
    t.ps.clearFind();
    assert.equal(show(t.body), '<36-091>甲');
    assert.equal(await t.ps.findQuiet('36-099'), 0);
    assert.deepEqual(t.toasts, []);
  });

  test('大檔：段號置中跳行後標亮，不拿號碼去反白內文；同一行的內文從第 0 處算起', async () => {
    const anchor = Object.assign(new El('a'), { id: 'L10' });
    const t = setup([no('36-093'), anchor, no('36-093'), new Text('見36-093')], { virtual: { filePath: 'a.md' }, matches: [{ line: 10, no: '36-093' }, { line: 10 }] });
    await t.ps.doPageSearch('36-093');
    assert.deepEqual(t.calls, [['fetch', '36-093'], ['center'], ['jump', 10, null]]);
    assert.equal(t.count(), '1/2');
    assert.deepEqual(t.body.querySelectorAll('.para-no').map(e => e.classList.contains('active')), [false, true], '標亮那一行之後的號碼');
    t.ps.navigatePageSearch(1);
    await flush();
    assert.deepEqual(t.calls.slice(-2), [['occ', 10, 0], ['jump', 10, '36-093']]);
    assert.equal(t.body.querySelectorAll('.para-no-hit').length, 0, '換到內文那一處，號碼不再標亮');
  });

  test('大檔：段落還在載入就關掉搜尋，載入後不會再標亮', async () => {
    let go;
    const t = setup([no('36-091')], { virtual: { filePath: 'a.md' }, matches: [{ line: 3, no: '36-091' }] });
    t.hold(new Promise(r => { go = r; }));
    const p = t.ps.doPageSearch('36-091');
    await flush();
    t.ps.closePageSearch();
    go();
    await p;
    assert.equal(show(t.body), '<36-091>');
  });

  test('關掉「顯示段號」時，找到的那一個照樣露出來', () => {
    const css = fs.readFileSync(path.join(__dirname, '..', 'style.css'), 'utf8');
    const off = css.indexOf('html[data-para-no="off"] .para-no { display: none; }');
    assert.ok(off > 0 && css.indexOf('html[data-para-no="off"] .para-no.para-no-hit { display: inline; }') > off);
  });
});
