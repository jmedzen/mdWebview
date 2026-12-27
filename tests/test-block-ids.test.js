/**
 * Obsidian 段落記號「^36-091」（block-ids.js、para-no.js，2026-12-27）：
 * 閱讀（三份渲染器）在段首用小字顯示段號，號碼不在內文的字裡；搜尋摘要、科判與心智圖摘錄、朗讀、早安圖選句、匯出、網頁簡介都不出現；
 * 行號不變，行中的 ^、公式、程式碼、註腳照舊。
 */
const { test, describe } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const vm = require('vm');
const { createRequire } = require('module');

const ROOT = path.resolve(__dirname, '..');
const B = require('../block-ids.js');
const read = f => fs.readFileSync(path.join(ROOT, f), 'utf8');

const DOC = [
  '# 卷第三十六', '', '甲一、徵', '',
  '云何真實義？謂略有二種。 ^36-091', '',
  '\t云何真實義者：義謂境界。', '',
  '說頌曰：', '　以彼彼諸名　詮彼彼諸法 ^36-092', '',
  '甲二、釋', '',
  '一者、依如所有性。 ^36-093', ''
].join('\n');

function ssr() {
  const code = read('render-worker.js').replace("const { parentPort } = require('worker_threads');", 'const parentPort = { on: () => {}, postMessage: () => {} };');
  const sb = { global: {}, require: createRequire(path.join(ROOT, 'render-worker.js')), console };
  vm.createContext(sb);
  vm.runInContext(code + '\n;global.__r = renderMarkdownSSR;', sb);
  return s => sb.global.__r(s, 'a.md', 0);
}
function mdWorker() {
  const sb = { console, setTimeout };
  sb.self = sb;
  sb.importScripts = f => vm.runInContext(read(f), sb);
  vm.createContext(sb);
  vm.runInContext(read('md-worker.js') + '\n;self.__parse = parseMarkdown;', sb);
  return s => { const r = sb.__parse(s, 'a.md'); return typeof r === 'string' ? r : r.html; };
}

describe('段落記號：認法', () => {
  test('行末的記號連同前面的空白去掉', () => {
    assert.equal(B.stripLine('謂略有二種。 ^36-091'), '謂略有二種。');
    assert.equal(B.stripLine('謂略有二種。 ^36-091\r'), '謂略有二種。');
    assert.equal(B.stripLine('　偈頌　偈頌  ^100-001  '), '　偈頌　偈頌');
    assert.equal(B.stripLine('^quote-of-the-day'), '');
    assert.equal(B.stripLine('- 一項 ^abc'), '- 一項');
  });
  test('不是記號的照原文', () => {
    for (const s of ['二 ^36-091 種', '10^2', '見註[^1]', '見註 [^36-091]', '謂略有二種。^36-091', 'x ^ y', 'x ^', '## 標題 ^a', '| a ^b', '公式 $a ^2$', '甲 ^段號']) assert.equal(B.stripLine(s), s);
  });
  test('整篇：行數不變；程式碼區塊與 $$ 公式不動；沒有記號原樣傳回', () => {
    const src = '甲 ^a\n```\n乙 ^b\n```\n$$\nx ^2\n$$\n$$ y ^3\n+ z ^4\n$$\n丙 ^c';
    assert.equal(B.strip(src), '甲\n```\n乙 ^b\n```\n$$\nx ^2\n$$\n$$ y ^3\n+ z ^4\n$$\n丙');
    assert.equal(B.strip(DOC).split('\n').length, DOC.split('\n').length);
    assert.equal(B.strip('10^2 與[^1]'), '10^2 與[^1]');
  });
});

describe('段號標記：放在哪裡', () => {
  const M = n => `<span class="para-no" data-no="${n}"></span>`;
  test('一段數行放在第一行；清單一項一號；引言放在 > 之後；粗體、全形空格前', () => {
    assert.equal(B.mark('甲\n乙\n丙 ^1-001'), `${M('1-001')}甲\n乙\n丙`);
    assert.equal(B.mark('- 甲 ^1-001\n- 乙 ^1-002'), `- ${M('1-001')}甲\n- ${M('1-002')}乙`);
    assert.equal(B.mark('> 甲\n> 乙 ^1-001'), `> ${M('1-001')}甲\n> 乙`);
    assert.equal(B.mark('**甲** ^1-001'), `${M('1-001')}**甲**`);
    assert.equal(B.mark('　偈頌 ^1-001'), `${M('1-001')}　偈頌`);
    assert.equal(B.mark('## 標題\n甲 ^1-001'), `## 標題\n${M('1-001')}甲`);
    assert.equal(B.mark('甲 ^36-296b1'), `${M('36-296b1')}甲`);
  });
  test('不是段號的記號只藏不顯示；整塊 HTML、自成一行的記號不加標記', () => {
    assert.equal(B.mark('甲 ^a1b2c3'), '甲');
    assert.equal(B.mark('甲 ^quote-1'), '甲');
    assert.equal(B.mark('<div>甲</div> ^1-001'), '<div>甲</div>');
    assert.equal(B.mark('^1-001'), '');
    assert.equal(B.mark('```\n甲 ^1-001\n```'), '```\n甲 ^1-001\n```');
  });
  test('開關：預設開，關掉存 off，樣式與開機前置都認得', () => {
    const store = new Map(), attrs = new Map();
    const chk = { checked: true, addEventListener(_, f) { this.f = f; } };
    const w = { localStorage: { getItem: k => store.has(k) ? store.get(k) : null, setItem: (k, v) => store.set(k, v), removeItem: k => store.delete(k) },
      document: { documentElement: { setAttribute: (k, v) => attrs.set(k, v), removeAttribute: k => attrs.delete(k) }, getElementById: () => chk }, addEventListener() {} };
    vm.runInNewContext(read('para-no.js'), { window: w });
    let recal = 0;
    w.MdwParaNo.create({ $: () => chk, captureTopAnchor() {}, isVirtualMode: () => false, recalibrateVirtualGeometry: () => { recal++; } }).setupParaNo();
    assert.equal(w.MdwParaNo.paraNoShown(), true);
    chk.checked = false; chk.f();
    assert.deepEqual([w.MdwParaNo.paraNoShown(), attrs.get('data-para-no'), store.get('mdWebview-para-no'), recal], [false, 'off', 'off', 1]);
    chk.checked = true; chk.f();
    assert.deepEqual([w.MdwParaNo.paraNoShown(), attrs.has('data-para-no'), store.size], [true, false, 0]);
    assert.match(read('style.css'), /html\[data-para-no="off"\] \.para-no \{ display: none; \}/);
    assert.match(read('i18n/boot.js'), /mdWebview-para-no/);
  });
});

describe('段落記號：摘錄、朗讀都不出現', () => {
  for (const [name, make] of [['render-worker.js', ssr], ['md-worker.js', mdWorker]]) {
    test(`${name}：段首有段號標記，內文、行號錨點不變`, () => {
      const render = make();
      const html = render(DOC);
      assert.ok(!html.includes('^'), html);
      const bare = html.replace(/<span class="para-no" data-no="[^"]*"><\/span>/g, '');
      assert.equal(bare, render(DOC.replace(/ \^[\d-]+$/gm, '')));
      assert.deepEqual([...html.matchAll(/data-no="([^"]*)"><\/span>(.{4})/g)].map(m => [m[1], m[2]]),
        [['36-091', '云何真實'], ['36-092', '說頌曰：'], ['36-093', '一者、依']]);
      assert.match(html, /data-line="14"/);
    });
  }
  test('app.js 內建備援同樣標出段號', () => {
    assert.match(read('app.js'), /preprocessObsidianFormatting\(window\.MdwBlockIds\.mark\(body\)\)/);
  });
  test('渲染指紋包含 block-ids.js（改了規則，舊的快取會失效）', () => {
    assert.match(read('lib/renderer-tag.js'), /'block-ids\.js'/);
  });

  test('搜尋摘要：命中前後、切在記號中間，都不出現', () => {
    const T = require('../lib/text.js');
    assert.equal(T.stripSnippetMarkdown('謂略有二種。 ^36-091\n甲二、釋'), '謂略有二種。 甲二、釋');
    // 前文長短逐字移動，摘要的起點與終點會落在記號的每一個位置
    for (let n = 0; n < 200; n++) {
      const doc = `前段。 ^36-090\n\n${'甲'.repeat(n)}眼識${'乙'.repeat(n)}。 ^36-091\n\n後段。 ^36-092`;
      for (const loose of [false, true]) {
        const hits = T.scanText(doc, ['眼識'], 5, loose, false, true);
        assert.equal(hits.length, 1);
        assert.equal(hits[0].line, 3);
        assert.doesNotMatch(hits[0].snippet + hits[0].ctx, /\^|\d/, `n=${n}：${hits[0].snippet}｜${hits[0].ctx}`);
        assert.equal(hits[0].ctx.substr(hits[0].ctxAt, 2), '眼識');
      }
    }
  });
  test('科判：經文摘錄與選字定位', () => {
    const K = require('../lib/kepan.js');
    const lines = DOC.split('\n');
    assert.equal(K.sutraAt(lines, 3), '云何真實義？謂略有二種。');
    assert.equal(K.locateText(lines, 3, '謂略有二種'), 5);
  });
  test('朗讀：不念記號，字位照舊對得上原檔', () => {
    const S = require('../tts-segment.js');
    const plain = DOC.replace(/ \^[\d-]+$/gm, '');
    const pick = d => S.segmentDoc(d, {}).units;
    assert.deepEqual(pick(DOC), pick(plain));
  });
  test('早安圖選句、每日經句、資料夾簡介、匯出筆記', () => {
    assert.equal(require('../lib/share-quotes.js').cleanMarkdownLine('謂略有二種。 ^36-091'), '謂略有二種。');
    assert.equal(require('../lib/home.js').plainTextFromMarkdown('謂略有二種。 ^36-091'), '謂略有二種。');
    assert.ok(!JSON.stringify(require('../lib/folder-overview.js').parseBrief(DOC)).includes('^'));
    assert.ok(!require('../highlights.js').plainTextOfMarkdown(DOC).text.includes('^'));
  });
  test('給搜尋引擎的簡介（server.js extractMarkdownMetadata）', () => {
    const src = read('server.js');
    const at = src.indexOf('function extractMarkdownMetadata(');
    const fn = new Function('blockIds', src.slice(at, src.indexOf('\n}\n', at) + 2) + '\nreturn extractMarkdownMetadata;')(B);
    assert.equal(fn('云何真實義？ ^36-091\n', '卷三十六').description, '云何真實義？');
  });
});
