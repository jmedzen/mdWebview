/**
 * 心智圖分經文與解釋（2026-12-29 回報）：
 *   1. 一科有好幾段 `>`、中間沒有講解時，第二段起被放進解釋；
 *   2. `>` 前面有一行文字時，那行字被當成經文，真正的經文變成解釋。
 * 規則在 lib/kepan-passages.js；各例的寫法取自實際講記。
 */
const { test, describe } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const K = require('../lib/kepan.js');
const X = require('../mindmap-explain.js');

const doc = s => s.trim().split('\n');
const at = (L, head) => L.findIndex(l => l.startsWith('#') && l.includes(head)) + 1;
/** 某一科到下一個標題為止 */
const full = (L, head) => { const n = at(L, head); const k = L.findIndex((l, i) => i >= n && /^#{2,6} /.test(l)); return K.explainFull(L, n, k < 0 ? 0 : k + 1); };
const count = (L, head) => { const n = at(L, head); const k = L.findIndex((l, i) => i >= n && /^#{2,6} /.test(l)); return K.explainCount(L, n, k < 0 ? 0 : k + 1); };
const box = (L, head) => K.sutraAt(L, at(L, head));

describe('科判經文：每節經文一段 `>`，沒有講解', () => {
  const L = doc(`
# 科判經文

## 甲一、文前由致分

（段號 1–3）

### 乙一、通由致（五事）

（段號 1–2）

> **1.1.1｜段號 1**　如是我聞。一時，佛在舍衛國。

> **1.1.2｜段號 2**　與大比丘眾千二百五十人俱。

### 乙二、別由致（十事）

（段號 3，「爾時，世尊」下）

> **1.1.3｜段號 3**　爾時，世尊食時。

> **1.1.4｜段號 4**　（贊述本沒有這一節，只見於流支、玄奘）

###### 丁二、如來為答（答初問、釋障不住道）

> **3.15.2｜段號 108**　佛告須菩提：「善男子、善女人發阿耨多羅三藐三菩提心者。」

> **3.15.3｜段號 109**　「所以者何？須菩提！實無有法發阿耨多羅三藐三菩提者。」
`);
  test('幾段 `>` 都在上方「經文」，解釋是空的、沒有字數標籤（截圖的丁二）', () => {
    const f = full(L, '丁二、');
    assert.match(f.first, /段號 108[\s\S]*\n3\.15\.3｜段號 109/);
    assert.deepEqual(f.paras, []);
    assert.equal(f.n, 0);
    assert.deepEqual(count(L, '丁二、'), { n: 0, head: '' });
    assert.equal(box(L, '丁二、'), f.first);
  });
  test('`>` 前面的括號附註不是經文，也不算解釋，另外回傳', () => {
    const f = full(L, '乙二、');
    assert.equal(f.first, '1.1.3｜段號 3　爾時，世尊食時。\n1.1.4｜段號 4　（贊述本沒有這一節，只見於流支、玄奘）');
    assert.equal(f.note, '（段號 3，「爾時，世尊」下）');
    assert.deepEqual([f.n, f.paras], [0, []]);
    assert.equal(box(L, '乙二、'), f.first);
  });
  test('只有附註的上層科：沒有經文，附註照樣顯示', () => {
    const f = full(L, '甲一、');
    assert.deepEqual([f.first, f.note, f.n], ['', '（段號 1–3）', 0]);
    assert.equal(box(L, '甲一、'), '');
  });
});

describe('`>` 前面有沒括號的文字', () => {
  // 菩薩戒本經講記、攝大乘論、1999 金剛經講記：多數的科標題下直接是 `>`，少數先講一段
  const L = doc(`
### 甲一、甲

> 第一段經文。

講解甲。

### 甲二、乙

> 第二段經文。

講解乙。

### 甲三、貪心畜眷屬戒

即貪心收徒弟這條戒。

> **若菩薩，為貪奉事，畜養眷屬者，是名為犯。**

如果這位菩薩收徒弟。

> **不犯者：無貪心畜。**

後一段的講解。

### 甲五、戊

> 第五段經文。

### 甲四、經文寫成一般文字

是名應頌。

這叫做應頌。

> 後面接著引的一段。

講解。
`);
  test('先講一段再列經文：`>` 是經文，那段算講解、排在最前面，後面的經文段照原位置', () => {
    const f = full(L, '甲三、');
    assert.equal(f.first, '若菩薩，為貪奉事，畜養眷屬者，是名為犯。');
    assert.deepEqual(f.paras.map(p => [p.l, p.t, !!p.q]), [
      [15, '即貪心收徒弟這條戒。', false], [19, '如果這位菩薩收徒弟。', false], [21, '不犯者：無貪心畜。', true], [23, '後一段的講解。', false]]);
    assert.equal(f.n, '即貪心收徒弟這條戒。如果這位菩薩收徒弟。後一段的講解。'.length);
    assert.equal(count(L, '甲三、').n, f.n);
    assert.equal(box(L, '甲三、'), '若菩薩，為貪奉事，畜養眷屬者，是名為犯。\n不犯者：無貪心畜。');
  });
  test('朗讀到經文時，不把前面那段講解標成正在念', () => {
    const f = full(L, '甲三、');
    assert.deepEqual(f.at, [17, 17]);
    assert.equal(X.inSutra(f.at, 17), true);
    assert.equal(X.inSutra(f.at, 19), false);
    assert.equal(X.inSutra(undefined, 17), false);
  });
  test('經文、講解都寫成一般文字，之後才引 `>`：照舊取第一段', () => {
    assert.equal(full(L, '甲四、').first, '是名應頌。');
    assert.equal(box(L, '甲四、'), '是名應頌。');
  });
  test('`>` 是註書（《披尋記》N頁）：前面那段才是經文；接在經文後面也不併進經文', () => {
    const P = doc(`
### 甲一、甲

> 經文甲。

講。

### 甲二、乙

> 經文乙。

> 《披尋記》八六三頁：
> 經文乙者：註書的解釋。

講。

### 甲三、結

是名正法。

> 《披尋記》八六三頁：
> 是名正法者：註書的解釋。

講。
`);
    assert.equal(full(P, '甲三、').first, '是名正法。');
    assert.equal(box(P, '甲三、'), '是名正法。');
    const f = full(P, '甲二、');
    assert.equal(f.first, '經文乙。');
    assert.match(f.paras[0].t, /^《披尋記》/);
  });
  test('經文寫成一般文字的講記（法華經、開示集）引的 `>` 不變成經文', () => {
    const P = doc(`
### 甲一、甲

經文甲。

講解甲。

### 甲二、乙

經文乙。

> 譬如工畫師，分布諸彩色。

講解乙。

### 甲三、丙

經文丙。
`);
    const f = full(P, '甲二、');
    assert.equal(f.first, '經文乙。');
    assert.equal(f.paras[0].t, '譬如工畫師，分布諸彩色。');
    assert.equal(f.n, '譬如工畫師，分布諸彩色。講解乙。'.length);
  });
  test('每一科前面都有說明，但 `>` 開頭標了「科號｜段號」：仍是經文', () => {
    const P = doc(`
### 甲一、甲

這一科說明緣起。

> **1.1｜段號 1**　如是我聞。

### 甲二、乙

這一科說明大眾。

> **1.2｜段號 2**　與大比丘眾俱。
`);
    assert.equal(full(P, '甲二、').first, '1.2｜段號 2　與大比丘眾俱。');
    assert.equal(box(P, '甲二、'), '1.2｜段號 2　與大比丘眾俱。');
  });
});

describe('緊接著的幾段 `>`', () => {
  test('有講解隔開時，上方只放隔開之前的（2026-12-18 的要求不變）；換講標題不算隔開，重念的一句只留一次', () => {
    const L = doc(`
### 庚二、別釋

> 一者、經文。

> 二者、經文。

## 第 23 講

> 二者、經文。

> 三者、經文。

講解。

> 四者、經文。

再講。
`);
    const f = K.explainFull(L, 1, 0);
    assert.equal(f.first, '一者、經文。\n二者、經文。\n三者、經文。');
    assert.deepEqual(f.paras.map(p => [p.t, !!p.q]), [['講解。', false], ['四者、經文。', true], ['再講。', false]]);
    assert.equal(K.sutraAt(L, 1), '一者、經文。\n二者、經文。\n三者、經文。\n四者、經文。');
  });
  test('很長的幾段也完整放在上方；大綱裡「第 N 講」自成一節時只取到那裡', () => {
    const L = doc(`### 甲一、甲\n\n> ${'一'.repeat(1500)}\n\n> ${'二'.repeat(1500)}\n\n## 第 5 講\n\n> 三三三`);
    assert.equal(K.explainFull(L, 1, 0).first.replace(/\n/g, '').length, 3003);
    assert.equal(K.explainFull(L, 1, 7).first.replace(/\n/g, '').length, 3000);
  });
  test('第一段標了【經文】，後面沒標的 `>` 是古註，不併進經文（佛遺教經講記）', () => {
    const L = doc('#### 乙一、序分\n\n> **【經文】釋迦牟尼佛初轉法輪。**\n\n> 二入文為三：初序分。\n\n講解。');
    const f = K.explainFull(L, 1, 0);
    assert.equal(f.first, '【經文】釋迦牟尼佛初轉法輪。');
    assert.deepEqual(f.paras.map(p => [p.t, !!p.q]), [['二入文為三：初序分。', true], ['講解。', false]]);
  });
  test('大綱的一般標題（不是科判）不變：內文只取第一段', () => {
    const L = doc('## 一般標題\n\n> 第一段\n\n> 第二段');
    const f = K.explainFull(L, 1, 0);
    assert.equal(f.first, '第一段');
    assert.equal(f.paras.length, 1);
  });
});

describe('數字科號（**3-1-1｜段號 11** 標籤）的同一個問題', () => {
  const L = doc(`
### 3-1　發心　（段號 11–15）

（「佛告須菩提」下）

**3-1-1｜段號 11**

佛告須菩提。

**3-1-2｜段號 12**

我皆令入無餘涅槃而滅度之。

**註**　四相。

**3-1-3｜段號 13**　（只見於玄奘）

何以故？善現！

**註**　玄奘本文字。

### 3-2　波羅蜜相應行

**3-2-1｜段號 16**

菩薩於法應無所住。

**3-2-2｜段號 17**

不住於相。
`);
  test('中間沒有註的幾節都放上方；隔著註的照原位置；附註另放', () => {
    const f = full(L, '3-1　');
    assert.equal(f.first, '段號 11　佛告須菩提。\n段號 12　我皆令入無餘涅槃而滅度之。');
    assert.equal(f.note, '（「佛告須菩提」下）');
    assert.deepEqual(f.paras.map(p => [p.t, !!p.q]), [['註　四相。', false], ['段號 13（只見於玄奘）　何以故？善現！', true], ['註　玄奘本文字。', false]]);
    assert.equal(count(L, '3-1　').n, f.n);
  });
  test('整科沒有註：解釋是空的', () => {
    const f = full(L, '3-2　');
    assert.equal(f.first, '段號 16　菩薩於法應無所住。\n段號 17　不住於相。');
    assert.deepEqual([f.n, f.paras], [0, []]);
  });
});

describe('解釋欄畫面（假 DOM）', () => {
  /** 夠 mindmap-explain.js 用的元素：依 id 取子元素 */
  function fakeEl() {
    const kids = new Map(), cls = new Set();
    return {
      style: { setProperty() {} }, dataset: {}, hidden: false, textContent: '', innerHTML: '', offsetHeight: 0,
      classList: { add: c => cls.add(c), remove: (...c) => c.forEach(x => cls.delete(x)), toggle: (c, on) => (on ? cls.add(c) : cls.delete(c)), contains: c => cls.has(c) },
      setAttribute() {}, addEventListener() {}, appendChild() {}, focus() {}, scrollTo() {},
      querySelector(q) { if (q[0] !== '#') return null; if (!kids.has(q)) kids.set(q, fakeEl()); return kids.get(q); },
    };
  }
  async function show(answer) {
    const keep = { document: global.document, window: global.window, fetch: global.fetch };
    global.document = { createElement: fakeEl, getElementById: () => null, addEventListener() {} };
    global.window = { matchMedia: () => ({ matches: false }), addEventListener() {} };
    global.fetch = async () => ({ ok: true, json: async () => answer });
    try {
      const payload = {};
      const p = X.create({
        main: fakeEl(), root: fakeEl(), node: id => ({ f: 0, l: id }), file: () => 'a.md', endOf: () => 0, title: () => ({ m: '丁二', t: '科名' }),
        words: () => ({ u: '科', text: '經文', exp: '解釋' }), sutra: () => '框裡的經文', needSutra() {}, payload: () => payload, color: () => '#000',
        canSpeak: () => false, layout() {}, focusNode() {},
      });
      p.open(3);
      await new Promise(r => setTimeout(r, 5));
      return id => p.el.querySelector('#' + id);
    } finally { Object.assign(global, keep); }
  }
  test('附註、幾段經文、沒有解釋', async () => {
    const L = doc('### 甲一、甲\n\n（「當知是人」下）\n\n> 經文一\n\n> 經文二');
    const $ = await show(K.explainFull(L, 1, 0));
    assert.deepEqual([$('mmXpNote').textContent, $('mmXpNote').hidden], ['（「當知是人」下）', false]);
    assert.equal($('mmXpSut').textContent, '經文一\n經文二');
    assert.equal($('mmXpN').textContent, '');
    assert.match($('mmXpX').innerHTML, /這一科沒有解釋/);
  });
  test('只有附註：不顯示空的「經文」；沒有附註：那一行藏起來', async () => {
    let $ = await show({ paras: [], n: 0, cut: false, first: '', note: '（段號 1–3）' });
    assert.deepEqual([$('mmXpSut').hidden, $('mmXpSutLab').hidden, $('mmXpNote').hidden], [true, true, false]);
    $ = await show({ paras: [], n: 0, cut: false, first: '經文' });
    assert.deepEqual([$('mmXpSut').hidden, $('mmXpNote').hidden], [false, true]);
  });
});

test('解釋欄有附註那一行，樣式在 style.css', () => {
  const src = fs.readFileSync(path.join(__dirname, '..', 'mindmap-explain.js'), 'utf8');
  const css = fs.readFileSync(path.join(__dirname, '..', 'style.css'), 'utf8');
  assert.match(src, /id="mmXpNote" hidden/);
  assert.match(css, /\.mm-xp-note\[hidden\] \{ display: none; \}/);
});
