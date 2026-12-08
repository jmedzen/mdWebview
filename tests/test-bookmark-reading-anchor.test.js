/**
 * 書籤的閱讀位置定位：行首文字定位（忽略標點與空白）、同步格式與接線。
 */
const { test, describe } = require('node:test');
const { readFrontendSrc } = require('./helpers/frontend-src');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');

const H = require('../highlights.js');
const sync = require('../library-sync.js');

const ROOT = path.join(__dirname, '..');

/** 以「每行一個字串」組出 text 與 lineStarts（行號 1 起算，另可指定起始行）。 */
function build(lines, first = 1) {
  const ls = [];
  let text = '';
  lines.forEach((l, i) => { ls.push({ line: first + i, pos: text.length }); text += l; });
  return { text, ls };
}

const OLD = [
  '觀自在菩薩行深般若波羅蜜多時照見五蘊皆空度一切苦厄',
  '舍利子色不異空空不異色色即是空空即是色',
  '受想行識亦復如是',
  '舍利子是諸法空相不生不滅不垢不淨不增不減',
  '是故空中無色無受想行識無眼耳鼻舌身意'
];

describe('makeReadingAnchor / resolveReadingLine', () => {
  test('unchanged text resolves to the same line', () => {
    const { text, ls } = build(OLD, 10);
    const a = H.makeReadingAnchor(text, ls, 13);
    assert.ok(a && a.q.length >= 4);
    assert.equal(H.resolveReadingLine(text, ls, { line: 13 }, a), 13);
  });

  test('lines inserted above move the bookmark with the text', () => {
    const { text, ls } = build(OLD, 10);
    const a = H.makeReadingAnchor(text, ls, 13);
    const next = build(['新增的一行說明文字，原本沒有', '再加一行'].concat(OLD), 10);
    assert.equal(H.resolveReadingLine(next.text, next.ls, { line: 13 }, a), 15);
  });

  test('re-punctuated text (new 標點 edition, different line breaks) still finds the place', () => {
    const { text, ls } = build(OLD, 10);
    const a = H.makeReadingAnchor(text, ls, 13);
    const punct = [
      '觀自在菩薩，行深般若波羅蜜多時，照見五蘊皆空，度一切苦厄。',
      '舍利子！色不異空，空不異色；色即是空，空即是色。',
      '受想行識，亦復如是。',
      '舍利子！是諸法空相，不生不滅，不垢不淨，不增不減。',
      '是故空中無色，無受想行識，無眼耳鼻舌身意。'
    ];
    const next = build(punct, 10);
    assert.equal(H.resolveReadingLine(next.text, next.ls, { line: 13 }, a), 13);
    // 反方向：舊的有標點、新的沒有
    const b = H.makeReadingAnchor(next.text, next.ls, 13);
    assert.equal(H.resolveReadingLine(text, ls, { line: 13 }, b), 13);
  });

  test('repeated opening words pick the occurrence nearest the old place with matching context', () => {
    const { text, ls } = build(OLD, 10);
    const a = H.makeReadingAnchor(text, ls, 13); // 第二個「舍利子」
    const next = build(['舍利子，新增的段落先出現一次'].concat(OLD), 10);
    assert.equal(H.resolveReadingLine(next.text, next.ls, { line: 13 }, a), 14);
  });

  test('small wording change near the start still resolves; deleted text returns null', () => {
    const { text, ls } = build(OLD, 10);
    const a = H.makeReadingAnchor(text, ls, 14);
    const edited = OLD.slice();
    edited[3] = '舍利子是諸法空像不生不滅不垢不淨不增不減';
    const n1 = build(edited, 10);
    assert.equal(H.resolveReadingLine(n1.text, n1.ls, { line: 14 }, a), 14);
    const gone = build(OLD.slice(0, 3).concat(['完全不同的內容在這裡出現而已']), 10);
    assert.equal(H.resolveReadingLine(gone.text, gone.ls, { line: 13 }, a), null);
  });

  test('too little text yields no anchor', () => {
    const { text, ls } = build(['。。', '字'], 1);
    assert.equal(H.makeReadingAnchor(text, ls, 1), null);
    assert.equal(H.makeReadingAnchor(text, ls, 99), null);
  });
});

describe('wire format', () => {
  test('bookmark wire keeps a sanitised anchor; history does not', () => {
    const raw = { path: 'a.md', updatedAt: 5, line: 3, pct: 10, a: { off: 2, q: '觀自在菩薩行深', pre: 'x', suf: 'y'.repeat(100) } };
    const b = sync.normalizeWireItem(raw, 'bookmark', 1e13);
    assert.deepEqual(b.a, { off: 2, q: '觀自在菩薩行深', pre: 'x', suf: 'y'.repeat(40) });
    assert.equal(sync.normalizeWireItem(raw, 'history', 1e13).a, undefined);
    assert.equal(sync.normalizeWireItem(Object.assign({}, raw, { a: { q: 'ab' } }), 'bookmark', 1e13).a, undefined);
    assert.equal(sync.normalizeWireItem(Object.assign({}, raw, { a: 'x' }), 'bookmark', 1e13).a, undefined);
  });

  test('store and app wiring', () => {
    const store = fs.readFileSync(path.join(ROOT, 'lib/library-store.js'), 'utf8');
    assert.match(store, /anchor = excluded\.anchor/);
    assert.match(store, /w\.a/);
    const app = readFrontendSrc();
    assert.match(app, /readingAnchorForLine\(filePath, line\)/);
    assert.match(app, /scrollToLine\(resolveBookmarkLine\(filePath, scrollToLineNum\)/);
    assert.match(app, /if \(isB && it\.a\) w\.a = it\.a/);
    assert.match(app, /if \(w\.a\) base\.a = w\.a/);
  });
});
