'use strict';
/**
 * 全集資料夾（演培法師、印順法師、太虛大師全書…）的科判樹。
 *
 * 問題：資料夾沒有總目錄、也沒有 round，以前整個資料夾串成一棵樹。每部書都從「甲一」重新開始，
 * 第二部書的甲一就被接到第一部書底下，演培法師 49 篇串成 3,226 科、695 處「層級字不合」，樹完全亂掉。
 * 另外 CBETA 版常把幾層科判黏在同一行、中間沒空白（「甲一　序分乙一　通序丙一　敘事由」），
 * 以前只認得第一層，後面幾層變成科名的一部分，子科全部接錯。
 *
 * 樣本取自演培法師全集的檔頭與科判行（節錄、內文縮短），不改原檔。
 */
const test = require('node:test');
const assert = require('node:assert');
const K = require('../lib/kepan.js');

const head = (no, name) => [
  '//----------------------------------------------------------------------',
  `//【經文資訊】演培法師全集 第 1 冊 No. ${no} ${name}`,
  '//【版本記錄】發行日期：2025-12，最後更新：2025-10-28',
  '//----------------------------------------------------------------------',
  '',
  '自序',
  '',
  '中國佛教學者，無不知大藏中，有部六百卷《大般若經》。',
  '',
].join('\n');

/** 金剛經講記（節錄）：每層一行，全形空白隔開。 */
const JINGANG = head(1, '金剛般若波羅密經講記') + [
  '甲一　序分', '', '乙一　證信序', '如是我聞。', '', '乙二　發起序', '爾時世尊食時著衣持鉢。', '',
  '甲二　正宗分', '乙一　般若道次第', '丙一　開示次第', '丁一　請說', '時長老須菩提。', '丁二　許說', '佛言善哉。',
  '丁三　正說', '戊一　發心菩提', '諸菩薩摩訶薩應如是降伏其心。', '戊二　伏心菩提', '戊三明心菩提', '己一法身離相而見',
  '己二　眾生久行乃信', '庚一　問', '庚二　答', '辛一　戒慧具足', '辛二　久集善根',
  '甲三　流通分', '乙一　付囑流通', '乙二　信受奉行', '',
].join('\n');

/** 維摩詰經講記（節錄）：好幾層黏在同一行、中間沒有空白。 */
const WEIMO = head(11, '維摩詰所說經講記（上）') + [
  '甲一　序分乙一　通序丙一　敘事由丁一　所說法', '如是我聞。', '',
  '丁二　說法時', '一時。', '丁三　說法主', '佛。', '丁四　說法處', '在毘耶離菴羅樹園。',
  '丁五　聽法眾戊一　聲聞眾', '與大比丘眾八千人俱。', '戊二　菩薩眾己一　標數', '菩薩三萬二千。', '己二　歎德', '眾所知識。',
  '丙二　別序', '爾時毘耶離城有長者子。', '甲二　正宗分', '乙一　佛國品', '',
].join('\n');

/** 沒有科判的文集（金剛經概要之類）。 */
const PLAIN = head(2, '金剛經概要') + '本書沒有科判，只有一般段落。\n\n一、緣起\n\n說明。\n';

/** 不是 CBETA 檔、也沒有科判的短文。 */
const ESSAY = '---\ntitle: 演培法師-文摘選\n---\n\n文摘選。\n';

const folder = () => new Map([
  ['YP0001《金剛般若波羅密經講記》', JINGANG],
  ['YP0002《金剛經概要》', PLAIN],
  ['YP0011《維摩詰所說經講記（上）》', WEIMO],
  ['演培法師-文摘選', ESSAY],
]);

/** 依父科算出每科的深度，回傳「深度縮排＋科判字＋科名」。 */
function outline(p) {
  const depth = i => { let d = 0, x = p.nodes[i][0]; while (x > 0) { d++; x = p.nodes[x - 1][0]; } return d; };
  return p.nodes.map((n, i) => '  '.repeat(depth(i)) + n[1] + ' ' + n[2]);
}

test('黏在一起的多層科判拆開，科名不帶前導全形空白', () => {
  const segs = K.parseHeadingSegments('甲一　序分乙一　通序丙一　敘事由丁一　所說法', { plain: true });
  assert.deepStrictEqual(segs.map(s => s.ch + s.num + ':' + s.title),
    ['甲1:序分', '乙1:通序', '丙1:敘事由', '丁1:所說法']);
  assert.deepStrictEqual(K.parseHeadingSegments('丁五　聽法眾戊一　聲聞眾', { plain: true }).map(s => s.title), ['聽法眾', '聲聞眾']);
});

test('層級沒有一層比一層深時不拆（科名裡剛好有干支＋數字）', () => {
  const segs = K.parseHeadingSegments('## 丙一　釋乙二、甲三義', {});
  assert.strictEqual(segs.length, 1);
  assert.strictEqual(segs[0].title, '釋乙二、甲三義');
});

test('括號裡的夾註不拆：「略辯相（寅三、隨別廣2）」', () => {
  const segs = K.parseHeadingSegments('子三、略辯相（寅三、隨別廣2）', { plain: true });
  assert.deepStrictEqual(segs.map(s => s.ch + s.num + ':' + s.title), ['子3:略辯相（寅三、隨別廣2）']);
});

test('cbetaWorkId 讀出全集＋No.', () => {
  assert.strictEqual(K.cbetaWorkId(JINGANG), '演培法師全集#1');
  assert.strictEqual(K.cbetaWorkId(WEIMO), '演培法師全集#11');
  assert.strictEqual(K.cbetaWorkId(ESSAY), '');
});

test('splitWorks：不同 No. 或甲一重新開始就另起一部；跨卷接續的甲二仍是同一部', () => {
  const t = new Map([['a', '甲一　序\n乙一　x\n'], ['b', '甲二　正宗\n乙一　y\n'], ['c', '甲一　別的書\n乙一　z\n']]);
  assert.deepStrictEqual(K.splitWorks(['a', 'b', 'c'], t), [['a', 'b'], ['c']]);
  const t2 = new Map([['a', '甲一　序\n'], ['b', '甲一　序\n乙一　續講\n']]);
  assert.deepStrictEqual(K.splitWorks(['a', 'b'], t2), [['a', 'b']], '跨卷重述同一個甲一（科名相同）不算新書');
  assert.deepStrictEqual(K.splitWorks(['YP0001', 'YP0011'], new Map([['YP0001', JINGANG], ['YP0011', WEIMO]])),
    [['YP0001'], ['YP0011']]);
});

test('演培法師資料夾：每部書各自一棵樹，不再串成一棵', () => {
  const by = K.buildFolder('11-近代/演培法師', folder());
  const jg = by.get('YP0001《金剛般若波羅密經講記》');
  const wm = by.get('YP0011《維摩詰所說經講記（上）》');
  assert.ok(jg && jg.nodes, '金剛經有樹');
  assert.ok(wm && wm.nodes, '維摩詰經有樹');
  assert.notStrictEqual(jg.key, wm.key, '兩部書不是同一棵樹');
  assert.deepStrictEqual(jg.files, ['YP0001《金剛般若波羅密經講記》']);
  assert.deepStrictEqual(wm.files, ['YP0011《維摩詰所說經講記（上）》']);
  assert.strictEqual(jg.problems, 0);
  assert.strictEqual(wm.problems, 0);
  assert.strictEqual(jg.title, 'YP0001《金剛般若波羅密經講記》');
  assert.ok(!jg.rounds, '不同的書不是講輪，沒有講輪切換');
  // 最上層只有自己的甲一～甲三
  assert.deepStrictEqual(jg.nodes.filter(n => n[0] === 0).map(n => n[1] + n[2]), ['甲一序分', '甲二正宗分', '甲三流通分']);
  assert.deepStrictEqual(outline(wm).slice(0, 12), [
    '甲一 序分',
    '  乙一 通序',
    '    丙一 敘事由',
    '      丁一 所說法',
    '      丁二 說法時',
    '      丁三 說法主',
    '      丁四 說法處',
    '      丁五 聽法眾',
    '        戊一 聲聞眾',
    '        戊二 菩薩眾',
    '          己一 標數',
    '          己二 歎德',
  ]);
  // 沒有科判的書不拿別人的樹，也不顯示「本經有其他講次」提示
  assert.strictEqual(by.get('YP0002《金剛經概要》'), undefined);
  assert.strictEqual(by.get('演培法師-文摘選'), undefined);
});

test('行號定位：heads 指向各自檔案的行號', () => {
  const by = K.buildFolder('d', folder());
  const wm = by.get('YP0011《維摩詰所說經講記（上）》');
  const lines = WEIMO.split('\n');
  const [ln, id] = wm.heads[0][0];
  assert.strictEqual(lines[ln - 1], '甲一　序分乙一　通序丙一　敘事由丁一　所說法');
  assert.strictEqual(wm.nodes[id - 1][2], '所說法', '這一行對到最深的一科');
});

test('合計不到 MIN_NODES 科的資料夾不因切開而冒出小樹', () => {
  const small = (no) => head(no, 'x') + '甲一　總說\n乙一　細說\n乙二　結\n乙三　尾\n丙一　甲\n丙二　乙\n';
  const by = K.buildFolder('d', new Map([['A', small(1)], ['B', small(2)]]));
  assert.strictEqual(by.size, 0);
});

test('同一部書分好幾卷（無 CBETA 檔頭、跨卷接續）仍串成一棵樹', () => {
  const vol = (lines) => lines.join('\n') + '\n';
  const v1 = vol(['甲一　序分', ...Array.from({ length: 20 }, (_, i) => `乙${'一二三四五六七八九十'[i % 10]}　科${i}`)]);
  const v2 = vol(['甲二　正宗分', ...Array.from({ length: 20 }, (_, i) => `乙${'一二三四五六七八九十'[i % 10]}　科${i}`)]);
  const by = K.buildFolder('d', new Map([['卷1', v1], ['卷2', v2]]));
  assert.strictEqual(by.get('卷1'), by.get('卷2'));
  assert.deepStrictEqual(by.get('卷1').files, ['卷1', '卷2']);
});
