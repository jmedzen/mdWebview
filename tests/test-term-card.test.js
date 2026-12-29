/**
 * @file tests/test-term-card.test.js
 * UI/UX 報告第 6 項（2026-12-20）：選一個詞時，選字小選單上方顯示辭典釋義開頭與讀音。
 */
const { test, describe } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const TC = require('../lib/term-card.js');
const FE = require('../term-card.js');
const read = f => fs.readFileSync(path.join(__dirname, '..', f), 'utf8');

describe('lib/term-card.js 純函式', () => {
  test('cleanQuery：去頭尾標點；太長、沒有漢字不查', () => {
    assert.equal(TC.cleanQuery('「般若」，'), '般若');
    assert.equal(TC.cleanQuery('abc'), '');
    assert.equal(TC.cleanQuery('一'.repeat(TC.MAX_QUERY + 1)), '');
    assert.equal(TC.cleanQuery(''), '');
  });
  test('parseRare：常用字（改讀為同字）略過', () => {
    const m = TC.parseRare('# 註解\n䟽｜疏｜shū｜康熙字典\n行｜行｜xíng｜x\n');
    assert.deepEqual(m.get('䟽'), { reading: 'shū', source: '康熙字典' });
    assert.equal(m.has('行'), false);
  });
  test('findReadings：長詞先、同詞只列一次、其餘字查罕見字表', () => {
    const rows = [{ word: '南無', reading: 'ㄋㄚˊ ㄇㄛˊ', source: '教育部' }, { word: '般若', reading: 'ㄅㄛ ㄖㄜˇ', source: '教育部' }];
    const rare = new Map([['䟽', { reading: 'shū', source: '康熙' }]]);
    assert.deepEqual(TC.findReadings('南無阿彌陀佛', rows, rare).map(r => r.word), ['南無']);
    assert.deepEqual(TC.findReadings('般若般若䟽', rows, rare).map(r => r.word), ['般若', '䟽']);
    assert.deepEqual(TC.findReadings('心經', rows, rare), []);
  });
});

describe('lookup：只取完全同名的詞條，最多兩部辭典', () => {
  test('查得到給釋義開頭與路徑，查不到回空陣列', async () => {
    const tc = TC.create({
      scanDictFiles: async () => [
        { fullPath: __filename, relPath: '甲辭典.md', name: '甲辭典.md' },
        { fullPath: __filename, relPath: 'dict:乙辭典.md', name: '乙辭典.md' },
        { fullPath: __filename, relPath: '丙辭典.md', name: '丙辭典.md' },
      ],
      getSectionIndex: async () => ({ entries: [{ headword: '## 般若', offset: 0, len: 10, lineStart: 3 }, { headword: '## 所緣', offset: 10, len: 10, lineStart: 9 }] }),
      cleanHeadword: h => h.replace(/^#+\s*/, ''),
      readDictExcerpt: async () => '譯為智慧',
      fold: s => s,
      builtinRows: () => [{ word: '般若', reading: 'ㄅㄛ ㄖㄜˇ', source: '教育部' }],
      rarePath: '/nonexistent',
      sendJSON: () => {},
    });
    const r = await tc.lookup('般若');
    assert.equal(r.dict.length, 2);
    assert.deepEqual(r.dict.map(d => d.path), ['dict:甲辭典.md', 'dict:乙辭典.md']);
    assert.equal(r.dict[0].dictName, '甲辭典');
    assert.equal(r.readings[0].reading, 'ㄅㄛ ㄖㄜˇ');
    const none = await tc.lookup('阿賴耶識');
    assert.deepEqual([none.dict, none.readings], [[], []]);
    assert.deepEqual(await tc.lookup('這是一整句很長很長很長很長的話不會去查辭典'), { q: '', dict: [], readings: [] });
  });
});

describe('term-card.js 前端', () => {
  test('shouldLookup 和後端一樣只查短詞', () => {
    assert.equal(FE.shouldLookup('《般若》'), '般若');
    assert.equal(FE.shouldLookup('hello'), '');
    assert.equal(FE.shouldLookup('般 若'), '');
  });
  test('cardHtml：沒有資料不顯示；會跳脫 HTML；有辭典才有「看全文」', () => {
    assert.equal(FE.cardHtml({ dict: [], readings: [] }), '');
    const h = FE.cardHtml({ dict: [{ headword: '般若', dictName: '佛學<辭典>', excerpt: '智慧' }], readings: [{ word: '般若', reading: 'ㄅㄛ ㄖㄜˇ' }] });
    assert.match(h, /sel-term-word">般若</);
    assert.match(h, /佛學&lt;辭典&gt;/);
    assert.match(h, /sel-term-open">看全文/);
    const onlyRd = FE.cardHtml({ dict: [], readings: [{ word: '南無', reading: 'ㄋㄚˊ ㄇㄛˊ' }] });
    assert.doesNotMatch(onlyRd, /看全文/);
    assert.match(onlyRd, /南無 <span class="sel-term-zy">/);
  });
});

describe('接線', () => {
  test('server 有 /api/term-card 路由', () => {
    const s = read('server.js');
    assert.match(s, /require\('\.\/lib\/term-card'\)/);
    assert.match(s, /\/api\/term-card/);
  });
  test('選字小選單出現時查、收起或改成已劃線模式時清掉', () => {
    const app = read('selection-popup.js'); // 2026-12 從 app.js 搬出
    assert.match(app, /window\.MdwTermCard\.update\(popup, currentSelectedText,/);
    assert.match(app, /openDict: \(\) => dictBtn\.click\(\)/);
    assert.ok((app.match(/window\.MdwTermCard\.clear\(popup\)/g) || []).length >= 2);
  });
  test('已登記：index.html、sw.js、Dockerfile', () => {
    assert.match(read('index.html'), /<script src="term-card\.js\?v=__APP_VERSION__" defer><\/script>/);
    assert.match(read('sw.js'), /'\/term-card\.js'/);
    assert.match(read('Dockerfile'), /term-card\.js/);
  });
  test('CSS：小卡在選單最上面、觸控時「看全文」至少 44px', () => {
    const css = read('style.css');
    assert.match(css, /\.selection-share-popup \.sel-term \{\n  order: -1;/);
    assert.match(css, /\.selection-share-popup\.touch \.sel-term-open \{ min-height: 44px;/);
  });
});
