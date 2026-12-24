/**
 * @file tests/test-cite-copy.test.js
 * 引用複製（cite-copy.js、lib/cbeta-cite.js）：格式與 CBETA 線上閱讀的「引用複製」相同。
 * 期望值取自 2026-12-24 在 cbetaonline.dila.edu.tw 實際操作的輸出。
 */
'use strict';
const { test, describe, before, after } = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const C = require('../lib/cbeta-cite');
const UI = require('../cite-copy.js');
const mock = require('./helpers/mock-cbeta');

const T1800 = '此經從人法以標名，人是至慈之大士，法是至良之神呪。人有二義：一通、二別。別是觀音之勝名，通是菩薩之嘉號。別又二義：一能、二所。請字，是標能感之群機。觀世音三字，是標能應之聖主。法有二義：一用、二體。消伏毒害，明其力用。陀羅尼，明其正體。體有二義，此間名為能持能遮，持於三義、遮於二邊。用即為三，一事、二行、三理。事者，虎狼刀劍等也。行者，五住煩惱也。理者，法界無閡，無染而染，即理性之毒也。故言從人法以標名焉。';
const FILES = {
  'T1800《請觀音經疏》.md': `//【經文資訊】大正新脩大藏經 第 39 冊 No. 1800 請觀音經疏\n\n請觀音經疏\n\n${T1800}\n`,
  'T0262《妙法蓮華經》.md': '//【經文資訊】大正新脩大藏經 第 9 冊 No. 262 妙法蓮華經\n\n## 妙法蓮華經卷第一\n\n## 序品第一\n\n如是我聞：\n\n一時，佛住王舍城耆闍崛山中，與大比丘眾萬二千人俱，皆是阿羅漢，諸漏已盡，無復煩惱。\n\n爾時佛放眉間白毫相光，照東方萬八千世界，靡不周遍。\n\n佛與佛乃能究盡諸法實相，所謂諸法如是相，如是性，如是體，已具足。福德性，如是因。\n\n## 妙法蓮華經卷第二\n\n## 譬喻品第三\n\n爾時舍利弗踊躍歡喜，即起合掌。如是我聞：重複的句子\n',
  'X0270《楞嚴經要解》.md': '義不依不了義，依法不依人，直使無明生死畢竟滅盡百萬億人於無上覺立不退轉\n',
  'T9999《沒有的經》.md': '沒有這部經\n',
  '講記.md': '# 講記\n\n## 第一 **序分**\n\n世尊食時，著衣持鉢。\n',
};
let dir, api;
const down = { fetchImpl: async () => { throw new Error('down'); } };
const make = extra => C.create(Object.assign({ cacheDir: path.join(dir, 'c' + Math.random()), logger: { warn() {}, error() {} }, fetchImpl: mock.mockFetch }, extra));
async function cite(file, line, text, opts, use = api, pre = '') {
  const got = await use.lookup('/x/' + file, FILES[file].split('\n'), line, text, pre);
  const d = Object.assign({ text, fileTitle: UI.titleOfFile(file), line, url: '' }, got);
  return UI.buildCitation(d, opts);
}

describe('引用複製：與 CBETA 的輸出一致', () => {
  before(() => { dir = fs.mkdtempSync(path.join(os.tmpdir(), 'mdw-cite-')); api = make(); });
  after(() => fs.rmSync(dir, { recursive: true, force: true }));

  test('使用者截圖的 T1800：不顯示標點', async () => {
    const sel = T1800.slice(T1800.indexOf('士，法是'), T1800.indexOf('住煩惱'));
    assert.equal(await cite('T1800《請觀音經疏》.md', 5, sel, { punc: false }),
      '《請觀音經疏》卷1：「士法是至良之神呪人有二義一通二別別是觀音之勝名通是菩薩之嘉號別又二義一能二所請字是標能感之群機觀世音三字是標能應之聖主法有二義一用二體消伏毒害明其力用陀羅尼明其正體體有二義此間名為能持能遮持於三義遮於二邊用即為三一事二行三理事者虎狼刀劍等也行者五」(CBETA 2026.R3, T39, no. 1800, p. 968a7-15)');
  });

  test('品名、行首資訊、經名在後', async () => {
    const f = 'T0262《妙法蓮華經》.md', sel = '如是我聞：\n\n一時，佛住王舍城耆闍崛山中，與大比丘眾萬二千人俱，皆是阿羅漢，諸漏已盡';
    const q = '「如是我聞：一時，佛住王舍城耆闍崛山中，與大比丘眾萬二千人俱，皆是阿羅漢，諸漏已盡」';
    assert.equal(await cite(f, 7, sel, {}), `《妙法蓮華經》卷1〈1 序品〉：${q}(CBETA 2026.R3, T09, no. 262, p. 1c19-21)`);
    assert.equal(await cite(f, 7, sel, { title: 'after', pin: false }), `${q}《妙法蓮華經》卷1(CBETA 2026.R3, T09, no. 262, p. 1c19-21)`);
    assert.equal(await cite(f, 7, sel, { loc: 'line' }), `《妙法蓮華經》卷1〈1 序品〉：${q}(T09n0262_p0001c19 ~ T09n0262_p0001c21)`);
    assert.match(await cite(f, 7, sel, { para: true }), /「如是我聞：\n一時，佛/);
  });

  test('校勘：標記插在原位；置於一行與分行羅列；關掉就沒有', async () => {
    const f = 'T0262《妙法蓮華經》.md', sel = '爾時佛放眉間白毫相光，照東方萬八千世界，靡不';
    const tail = '(CBETA 2026.R3, T09, no. 262, p. 2b16-17)';
    assert.equal(await cite(f, 11, sel, {}), `《妙法蓮華經》卷1〈1 序品〉：「爾時佛放眉間白[56]毫相光，照東方萬八千世界，靡不」${tail}[56] 毫【大】下同，豪【博】下同`);
    assert.equal(await cite(f, 11, sel, { noteLayout: 'lines' }), `《妙法蓮華經》卷1〈1 序品〉：「爾時佛放眉間白[56]毫相光，照東方萬八千世界，靡不」${tail}\n[56] 毫【大】下同，豪【博】下同`);
    assert.equal(await cite(f, 11, sel, { notes: false }), `《妙法蓮華經》卷1〈1 序品〉：「爾時佛放眉間白毫相光，照東方萬八千世界，靡不」${tail}`);
    assert.equal(await cite(f, 13, '如是體，已具足。福德性', { noteLayout: 'lines' }),
      '《妙法蓮華經》卷1〈2 方便品〉：「如是體，[＊]已具足。[A1]福德性」(CBETA 2026.R3, T09, no. 262, p. 5c12)\n[＊1-1] 已【大】＊，以【宮】＊𤦲\n[A1] 福德【CB】，福【大】(cf. T09n0264_p0136b14)');
  });

  test('重複的句子依檔案位置分到正確的卷', async () => {
    const f = 'T0262《妙法蓮華經》.md';
    assert.match(await cite(f, 7, '如是我聞', {}), /卷1〈1 序品〉.*p\. 1c19\)$/);
    assert.match(await cite(f, 19, '如是我聞', {}), /卷2〈3 譬喻品〉.*p\. 10b28\)$/);
  });

  test('卍續藏附新文豐版與原版頁碼', async () => {
    const f = 'X0270《楞嚴經要解》.md';
    assert.match(await cite(f, 1, '義不依不了義，依法不依人，直使', {}), /\(CBETA 2026\.R3, X11, no\. 270, p\. 776a20-21 \/\/ R17, p\. 681a13-14 \/\/ Z 1:17, p\. 341a13-14\)$/);
    assert.match(await cite(f, 1, FILES[f].trim(), { loc: 'line' }), /\(X11n0270_p0776a20 ~ X11n0270_p0776c06 \/\/ R017_p0681a13 ~ R017_p0682a18 \/\/ Z 1:17_p0341a13 ~ Z 1:17_p0341c18\)$/);
  });

  test('字略有不同仍找得到，並標明不完全相同', async () => {
    const lines = FILES['T1800《請觀音經疏》.md'].replace('陀羅尼', '陀羅你').split('\n');
    const r = await api.lookup('/x/T1800《請觀音經疏》.md', lines, 5, T1800.slice(0, 200).replace('陀羅尼', '陀羅你'), '');
    assert.equal(r.found, true); assert.equal(r.exact, false);
    assert.match(r.pages, /^p\. 968a7-1[56]$/);
  });

  test('連不上、找不到、不是 CBETA：不編造頁碼', async () => {
    const f = 'T1800《請觀音經疏》.md';
    assert.equal(await cite(f, 5, '法是至良之神呪', {}, make(down)), '《請觀音經疏》：「法是至良之神呪」(CBETA, T39, no. 1800)');
    assert.match(await cite(f, 5, '完全不在經文裡的句子', {}), /\(CBETA 2026\.R3, T39, no\. 1800\)$/);
    assert.equal(await cite('T9999《沒有的經》.md', 1, '沒有這部經', {}), '《沒有的經》：「沒有這部經」(第 1 行)');
    assert.equal(await cite('講記.md', 5, '世尊食時，著衣持鉢', {}), '《講記》〈第一 序分〉：「世尊食時，著衣持鉢」(第 5 行)');
  });

  test('只向 CBETA 送經號與卷號；第二次用快取', async () => {
    const use = make();
    mock.calls.length = 0;
    await cite('T1800《請觀音經疏》.md', 5, '法是至良之神呪', {}, use);
    await cite('T1800《請觀音經疏》.md', 5, '人有二義', {}, use);
    assert.equal(mock.calls.length, 2);
    for (const u of mock.calls) assert.doesNotMatch(decodeURIComponent(u), /[\u4e00-\u9fff]/);
  });

  test('頁欄行範圍與中文卷號', () => {
    const at = x => C.splitLb('T09n0262_p' + x);
    assert.equal(C.pageRange(at('0005a10'), at('0005c13')), 'p. 5a10-c13');
    assert.equal(C.pageRange(at('0001c09'), at('0002a05')), 'pp. 1c9-2a5');
    assert.equal(C.splitLb('T85n2917Ap1462b08').no, '2917A');
    assert.deepEqual(['一', '十', '廿三', '一百二十', '二〇一', '六百'].map(C.cnNum), [1, 10, 23, 120, 201, 600]);
    assert.equal(C.workOfFile('02/X0270《楞嚴經要解》.md').work, 'X0270');
    assert.equal(C.workOfFile('長老-本地分T208.md'), null);
  });

  test('選項壞掉時回預設值；附本站連結在最後一行', () => {
    assert.deepEqual(UI.normalizeOptions({ title: 'x', punc: 1 }), UI.DEFAULTS);
    assert.match(UI.buildCitation({ text: '字', fileTitle: '甲', line: 3, url: 'https://a/F1L3' }, {}), /\(第 3 行\)\nhttps:\/\/a\/F1L3$/);
  });
});
