/**
 * 今日複習（review-cards.js）：排程、挑句、遮字的純函式；劃線線上格式保留排程（highlights.js）；
 * 首頁與前端的接線。
 */
'use strict';
const { test, describe } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const R = require('../review-cards.js');
const HL = require('../highlights.js');

const ROOT = path.join(__dirname, '..');
const read = (f) => fs.readFileSync(path.join(ROOT, f), 'utf8');
const idAt = (ms, tail = 'abcd1234') => ms.toString(36) + tail;

describe('今日複習：排程', () => {
  test('記得：依 1、3、7、14、30、60 天往後排，之後固定 60 天', () => {
    const t = '2026-12-10';
    let h = { id: 'a' };
    const days = [];
    for (let i = 0; i < 8; i++) {
      days.push(R.nextDays(h));
      h = { id: 'a', rv: R.grade(h, true, t) };
    }
    assert.deepEqual(days, [1, 3, 7, 14, 30, 60, 60, 60]);
    assert.deepEqual(R.grade({ rv: { d: t, s: 2 } }, true, t), { d: '2026-12-17', s: 3 });
  });

  test('再看：回到第一級，明天再出現', () => {
    assert.deepEqual(R.grade({ rv: { d: '2026-12-10', s: 5 } }, false, '2026-12-10'), { d: '2026-12-11', s: 0 });
  });

  test('日期用本地日、跨月跨年', () => {
    assert.equal(R.addDays('2026-12-31', 1), '2027-01-01');
    assert.equal(R.addDays('2028-02-28', 1), '2028-02-29');
    assert.equal(R.localDate(new Date(2026, 0, 5, 23, 59)), '2026-01-05');
  });
});

describe('今日複習：挑哪些句子', () => {
  const today = '2026-12-10';
  const yesterday = new Date(2026, 11, 9, 12).getTime();
  const now = new Date(2026, 11, 10, 9).getTime();

  test('新劃的第二天才進來；辭典與不再複習的不算；未到期的不算', () => {
    const list = [
      { id: idAt(yesterday), filePath: 'a.md', q: '昨天劃的' },
      { id: idAt(now), filePath: 'a.md', q: '今天劃的' },
      { id: idAt(yesterday, 'd'), filePath: 'dict:佛學.md', q: '辭典' },
      { id: 'x1', filePath: 'b.md', q: '不再複習', rv: { d: '2026-12-01', s: 2, x: 1 } },
      { id: 'x2', filePath: 'b.md', q: '還沒到', rv: { d: '2026-12-11', s: 2 } },
      { id: 'x3', filePath: 'b.md', q: '   ', rv: { d: '2026-12-01', s: 0 } }
    ];
    assert.deepEqual(R.pickToday(list, today), [idAt(yesterday)]);
  });

  test('到期的先（日期早、再看過、有筆記優先），再來沒複習過的；每天最多 5 則', () => {
    const list = [
      { id: idAt(yesterday - 9e7, 'new1'), filePath: 'a.md', q: '新一' },
      { id: 'due-late', filePath: 'a.md', q: '晚到期', rv: { d: '2026-12-10', s: 2 } },
      { id: 'due-early', filePath: 'a.md', q: '早到期', rv: { d: '2026-12-08', s: 3 } },
      { id: 'due-again', filePath: 'a.md', q: '再看過', rv: { d: '2026-12-10', s: 0 } },
      { id: 'due-note', filePath: 'a.md', q: '有筆記', n: '筆記', rv: { d: '2026-12-10', s: 2 } },
      { id: idAt(yesterday, 'new2'), filePath: 'a.md', q: '新二', n: '有筆記' },
      { id: idAt(yesterday - 8e7, 'new3'), filePath: 'a.md', q: '新三' }
    ];
    assert.deepEqual(R.pickToday(list, today), ['due-early', 'due-again', 'due-note', 'due-late', idAt(yesterday, 'new2')]);
    assert.equal(R.pickToday(list, today, 10).length, 7);
  });

  test('讀不出建立時間的 id 用 ts', () => {
    assert.equal(R.createdAt({ id: 'zz', ts: 123 }), 123);
    assert.equal(R.createdAt({ id: idAt(yesterday) }), yesterday);
  });
});

describe('今日複習：遮字', () => {
  test('長句露出前約一半，停在標點後面', () => {
    const m = R.maskParts('觀自在菩薩行深般若波羅蜜多時，照見五蘊皆空，度一切苦厄');
    assert.equal(m.kind, 'tail');
    assert.equal(m.head, '觀自在菩薩行深般若波羅蜜多時，');
    assert.equal(m.hidden, 12);
  });
  test('8 字以內整段挖空（用前後文當提示）', () => {
    assert.deepEqual(R.maskParts('五蘊皆空'), { kind: 'cloze', hidden: 4 });
    assert.deepEqual(R.maskParts('𠀀𠀁𠀂'), { kind: 'cloze', hidden: 3 }, '罕見字算一個字');
  });
});

describe('劃線線上格式保留複習排程', () => {
  const NOW = Date.now();
  const base = { id: 'abc', path: 'a.md', updatedAt: NOW - 1000, q: '如是我聞', c: 'r' };

  test('normalizeWire 留下 rv／rvAt，壞的排程丟掉', () => {
    const w = HL.normalizeWire(Object.assign({}, base, { rv: { d: '2026-12-11', s: 99, x: true, junk: 1 }, rvAt: NOW - 10 }), NOW);
    assert.deepEqual(w.rv, { d: '2026-12-11', s: 9, x: 1 });
    assert.equal(w.rvAt, NOW - 10);
    const noAt = HL.normalizeWire(Object.assign({}, base, { rv: { d: '2026-12-11', s: 1 } }), NOW);
    assert.equal(noAt.rvAt, base.updatedAt, '沒帶 rvAt 用劃線時間');
    for (const bad of [{ d: '12/11', s: 1 }, { s: 1 }, 'x', null]) {
      const b = HL.normalizeWire(Object.assign({}, base, { rv: bad, rvAt: NOW }), NOW);
      assert.equal(b.rv, undefined);
      assert.equal(b.rvAt, undefined);
    }
  });

  test('mergeReview：rvAt 新的勝，沒有排程的一方不算', () => {
    const a = { rv: { d: '2026-12-11', s: 1 }, rvAt: 5 };
    const b = { rv: { d: '2026-12-14', s: 2 }, rvAt: 9 };
    assert.deepEqual(HL.mergeReview(a, b), { rv: b.rv, rvAt: 9 });
    assert.deepEqual(HL.mergeReview(b, a), { rv: b.rv, rvAt: 9 });
    assert.deepEqual(HL.mergeReview(a, {}), { rv: a.rv, rvAt: 5 });
    assert.equal(HL.mergeReview({}, {}), null);
  });
});

describe('今日複習：前端接線', () => {
  const html = read('index.html');
  const app = read('app.js');
  const home = read('home-page.js');
  const sync = read('library-sync-client.js');
  const mod = read('review-cards.js');

  test('首頁在書架下面留複習卡的位置', () => {
    const shelf = html.indexOf('id="homeContinue"');
    const review = html.indexOf('id="homeReview"');
    const word = html.indexOf('id="homeWord"');
    assert.ok(shelf > 0 && review > shelf && word > review);
  });

  test('書架更新時一起更新複習卡', () => {
    const fn = home.slice(home.indexOf('function renderHomeContinue() {'));
    assert.ok(fn.slice(0, 400).includes('renderHomeReview()'));
    assert.match(app, /window\.MdwHomePage\.create\(\{[^}]*renderHomeReview/);
  });

  test('複習不動劃線的時間戳：直接記待送出，送完比對 rvAt 才清掉', () => {
    const fn = sync.slice(sync.indexOf('function persistHighlightReview('), sync.indexOf('function persistHighlightReview(') + 500);
    assert.ok(fn.includes('m.dl[id] = 1'));
    assert.ok(!/\.ts\s*=/.test(fn));
    assert.ok(sync.includes('sentRv'));
    assert.ok(mod.includes('persistHighlightReview(h.id)'));
    assert.ok(!/h\.ts\s*=/.test(mod), 'review-cards.js 不改 h.ts');
  });

  test('線上格式帶出排程，收到的排程合併進本機', () => {
    assert.match(sync, /if \(it\.rv && it\.rvAt\) \{ w\.rv = it\.rv; w\.rvAt = it\.rvAt; \}/);
    assert.ok(sync.includes('HL.mergeReview'));
    assert.match(read('highlight-ui.js'), /if \(w\.rv\) \{ h\.rv = w\.rv; h\.rvAt = w\.rvAt \|\| w\.updatedAt; \}/);
  });

  test('鍵盤：只在複習卡或全螢幕裡接，接了就不讓全站單鍵快捷鍵再處理', () => {
    const fn = mod.slice(mod.indexOf('function onKey('), mod.indexOf('function bindOnce('));
    assert.ok(fn.includes("e.key === '1'") && fn.includes("e.key === '2'") && fn.includes("'Escape'"));
    assert.ok(fn.includes('e.stopPropagation()'));
    assert.ok(!/document\.addEventListener\('keydown'/.test(mod), '不在 document 上聽鍵盤');
  });

  test('換帳號清本機資料時也清掉今天這一輪', () => {
    const fn = sync.slice(sync.indexOf('function clearLocalLibrary('), sync.indexOf('function clearLocalLibrary(') + 700);
    assert.ok(fn.includes('STORAGE_KEYS.REVIEW_TODAY'));
    assert.match(app, /REVIEW_TODAY: 'mdWebview-review-today'/);
  });
});
