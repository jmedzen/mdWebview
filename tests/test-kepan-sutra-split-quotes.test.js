/**
 * 科判心智圖末端科經文：經文被講解隔開成幾段引言時要全部接上（2026-12-13）。
 * 回報：解深密經・分別瑜伽品「庚二、別釋」只顯示「一者……」，二者～五者不見了。
 */
const test = require('node:test');
const assert = require('node:assert');
const { sutraAt, explainAt } = require('../lib/kepan.js');

const doc = [
  '### 庚一、標數',               // 1
  '',
  '> 復次，慈氏菩薩當知：',
  '',
  '這裡講解。',
  '',
  '### 庚二、別釋',               // 7
  '',
  '> 一者、於思惟時，剎那剎那融銷一切麤重所依。',
  '',
  '這是第一緣。',
  '',
  '> 二者、離種種想，得樂法樂。',
  '',
  '前面是斷德。',
  '```',
  '> 程式碼框裡的不算',
  '```',
  '## 第 23 講',                  // 19
  '',
  '> 二者、離種種想，得樂法樂。',  // 換講重念：不重複
  '',
  '> 三者、解了十方無差別相無量法光。',
  '',
  '講三者。',
  '',
  '### 庚三、結',                 // 27
  '',
  '> 下一科的經文',
  '',
  '# 一般標題',                   // 31
  '',
  '> 大綱第一段',
  '',
  '講解',
  '',
  '> 大綱第二段引言',
];

test('干支科判：講解隔開的引言段都算經文，跨「第 N 講」、重念的一句只留一次、停在下一科', () => {
  assert.strictEqual(sutraAt(doc, 7),
    '一者、於思惟時，剎那剎那融銷一切麤重所依。\n二者、離種種想，得樂法樂。\n三者、解了十方無差別相無量法光。');
});

test('只有一段引言的科不變', () => {
  assert.strictEqual(sutraAt(doc, 1), '復次，慈氏菩薩當知：');
});

test('一般標題（大綱心智圖）仍只取第一段', () => {
  assert.strictEqual(sutraAt(doc, 31), '大綱第一段');
});

test('解釋開關：已併入經文的引言不在解釋裡重複', () => {
  const t = explainAt(doc, 7, 27);
  assert.match(t, /這是第一緣/);
  assert.match(t, /講三者/);
  assert.doesNotMatch(t, /二者、離種種想|三者、解了/);
});

// 2026-12-18 回報：攝大乘論（長老-攝論1996-02章）「第二項、遮異釋」只顯示第一段經文。
// 章節式講記（第X章／節／項、甲、一、）以前不算科判行，laterQuotes 沒接上後面的引言段。
const chapterDoc = [
  '### 第一節 從聖教中安立阿賴耶識',  // 1
  '',
  '#### 第一項、釋名以證本識之有體',  // 3
  '',
  '> 復次，何緣此識亦復說名阿陀那識？',
  '',
  '講解。',
  '',
  '#### 第二項、遮異釋',              // 9
  '',
  '> 復有一類，謂心意識義一文異。是義不成。',
  '',
  '這是講解。',
  '',
  '## 第五講',
  '',
  '> 意識二義差別可得，當知心義亦應有異。',
  '',
  '講第二段。',
  '',
  '### 第二節 在理論上成立阿賴耶識',  // 21
  '',
  '#### 第一項 安立阿賴耶相',          // 23
  '',
  '##### 甲、三相',                    // 25
  '',
  '> 如是已說阿賴耶識安立異門，安立此相云何可見？',
  '',
  '講甲。',
  '',
  '##### 乙、熏習',                    // 31
  '',
  '> 復次，何等名為熏習？',
];

test('章節式科判（第X項）：講解隔開的引言段也接上，停在下一科', () => {
  assert.strictEqual(sutraAt(chapterDoc, 9),
    '復有一類，謂心意識義一文異。是義不成。\n意識二義差別可得，當知心義亦應有異。');
  assert.strictEqual(sutraAt(chapterDoc, 3), '復次，何緣此識亦復說名阿陀那識？');
  assert.strictEqual(sutraAt(chapterDoc, 25), '如是已說阿賴耶識安立異門，安立此相云何可見？');
});

test('章節式科判：解釋不重複已接上的經文', () => {
  const t = explainAt(chapterDoc, 9, 21);
  assert.match(t, /這是講解/);
  assert.match(t, /講第二段/);
  assert.doesNotMatch(t, /意識二義/);
});

// 2026-12-18 回報：解釋欄（explainFull）把後面幾段經文拿掉了，只剩講那句經文的解釋。
test('解釋欄全文：後面幾段經文照原文順序排進來（q 段），不算解釋字數', () => {
  const { explainFull } = require('../lib/kepan.js');
  const r = explainFull(chapterDoc, 9, 21);
  assert.deepStrictEqual(r.paras.map(p => [p.t, !!p.q]), [
    ['這是講解。', false],
    ['意識二義差別可得，當知心義亦應有異。', true],
    ['講第二段。', false],
  ]);
  assert.strictEqual(r.paras[1].l, 17);
  assert.strictEqual(r.n, '這是講解。講第二段。'.length);
  assert.strictEqual(r.cut, false);
  // 第一段經文已在框內，不重複
  assert.ok(!r.paras.some(p => /復有一類/.test(p.t)));
});

test('解釋欄全文：first 只有標題下第一段經文（上方「經文」不把後面幾段搬到最前面）', () => {
  const { explainFull } = require('../lib/kepan.js');
  assert.strictEqual(explainFull(chapterDoc, 9, 21).first, '復有一類，謂心意識義一文異。是義不成。');
  assert.strictEqual(explainFull(doc, 7, 27).first, '一者、於思惟時，剎那剎那融銷一切麤重所依。');
});

test('mindmap-explain.js：上方經文用 first、q 段排成 .mm-xp-q', () => {
  const XS = require('node:fs').readFileSync(require('node:path').join(__dirname, '..', 'mindmap-explain.js'), 'utf8');
  assert.match(XS, /d\.first !== undefined \? d\.first : host\.sutra\(S\.id\)/);
  assert.match(XS, /p\.q \? ' class="mm-xp-q"'/);
});
