/**
 * 心智圖：跨講重述的同一科只畫一次（2026-12-13 回報）。
 * 講記第 17 講講到「辛二 → 壬一、能得勝果」，第 18 講開頭重述「辛二 → 壬一、能得勝果」，
 * 科判樹把第二個壬一建成同名兄弟科，心智圖出現兩張一模一樣的框。側欄動態科判維持兩次（符合閱讀順序），
 * 只在心智圖合併（kepan-mindmap.js mergeRepeats）。
 */
const { test, describe } = require('node:test');
const assert = require('node:assert/strict');
const K = require('../lib/kepan.js');
const MM = require('../kepan-mindmap.js');

/** 和 kepan-sidebar.js 一樣，把 /api/kepan 的精簡格式還原成節點陣列 */
function nodesOf(tree) {
  const p = K.toClientPayload(tree, 'x');
  const N = [{ id: 0, p: -1, d: -1, m: '', t: p.title, k: [] }];
  p.nodes.forEach((a, i) => {
    const id = i + 1;
    N.push({ id, p: a[0], d: N[a[0]].d + 1, m: a[1], t: a[2], pg: a[3], f: a[4], l: a[5], k: [] });
    N[a[0]].k.push(id);
  });
  return N;
}
const label = (N, id) => N[id].m + N[id].t;
const kidsOf = (N, id) => N[id].k.map(k => label(N, k));

// 仿 解深密經 分別瑜伽品 第 17／18 講交界（行號為 1 起算）
const TEXT = [
  '## 第 17 講',                    // 1
  '### 庚一、釋（分二科）',          // 2
  '### 辛一、釋總緣相',              // 3
  '經文一',                          // 4
  '### 辛二、顯勝勢用（分二科）',    // 5
  '### 壬一、能得勝果',              // 6
  '> 此一切法，隨順真如',            // 7
  '## 第 18 講',                    // 8
  '### 辛二、顯勝勢用（分二科）',    // 9
  '### 壬一、能得勝果',              // 10
  '講解續',                          // 11
  '### 壬二、能善宣說',              // 12
  '經文二',                          // 13
  '### 庚二、結',                    // 14
].join('\n');

// 整段重講：第二講從「丁一」重新講起，底下的戊一、戊二、己一…整棵重複
const TEXT_SUBTREE = [
  '### 丙九、依法不依法門（分三科）', // 1
  '### 丁一、問答依不依法（分二科）', // 2
  '### 戊一、菩薩請問',               // 3
  '### 戊二、如來正答（分二科）',     // 4
  '### 己一、對問正說',               // 5
  '## 第 17 講',                     // 6
  '### 丙九、依法不依法門（分三科）', // 7
  '### 丁一、問答依不依法（分二科）', // 8
  '### 戊一、菩薩請問',               // 9
  '### 戊二、如來正答（分二科）',     // 10
  '### 己一、對問正說',               // 11
  '### 己二、施設根性',               // 12
  '### 丁二、明依法中問答',           // 13
].join('\n');

describe('mergeRepeats：跨講重述的同一科', () => {
  test('科判樹本身（側欄動態科判）仍有兩個 壬一（不改）', () => {
    const N = nodesOf(K.buildKepanTree([{ name: 'a', text: TEXT }]));
    const xin2 = N.findIndex(n => n.m === '辛二');
    assert.deepEqual(kidsOf(N, xin2), ['壬一能得勝果', '壬一能得勝果', '壬二能善宣說']);
  });

  test('心智圖只畫一次；重述的科留在陣列裡（id 不變）指向先出現的那一科', () => {
    const N = nodesOf(K.buildKepanTree([{ name: 'a', text: TEXT }]));
    const M = MM.mergeRepeats(N);
    assert.notEqual(M, N, '有重述時回傳新陣列');
    assert.equal(M.length, N.length);
    const xin2 = M.findIndex(n => n.m === '辛二');
    assert.deepEqual(kidsOf(M, xin2), ['壬一能得勝果', '壬二能善宣說']);
    const [first, again] = N.map((n, i) => i).filter(i => N[i].m === '壬一');
    assert.equal(M[again].alias, first);
    assert.equal(M[again].p, -1);
    assert.equal(MM.canonId(M, again), first);
    assert.equal(MM.canonId(M, first), first);
    // 傳入的樹沒被改動
    assert.equal(N[xin2].k.length, 3);
    assert.equal(N[again].alias, undefined);
  });

  test('朗讀此科：讀到真正的下一科（壬二），不在重述處停；第 18 講重述那幾行算在同一科', () => {
    const M = MM.mergeRepeats(nodesOf(K.buildKepanTree([{ name: 'a', text: TEXT }])));
    const first = M.findIndex(n => n.m === '壬一' && !n.alias);
    const r = MM.speakRange(M, first);
    assert.equal(r.line, 6);
    assert.equal(r.stopLine, 12);
    assert.equal(MM.speakNodeAt(M, 0, 11), first);
  });

  test('整段重講：整棵子樹合併，同一層不重複', () => {
    const N = nodesOf(K.buildKepanTree([{ name: 'a', text: TEXT_SUBTREE }]));
    const M = MM.mergeRepeats(N);
    const live = M.filter((n, i) => i > 0 && !n.alias).map(n => n.m + n.t);
    assert.deepEqual(live, ['丙九依法不依法門', '丁一問答依不依法', '戊一菩薩請問', '戊二如來正答', '己一對問正說', '己二施設根性', '丁二明依法中問答']);
    const wu2 = M.findIndex(n => n.m === '戊二' && !n.alias);
    assert.deepEqual(kidsOf(M, wu2), ['己一對問正說', '己二施設根性']);
    // 層級跟著上層
    for (let i = 1; i < M.length; i++) if (!M[i].alias) assert.equal(M[i].d, M[M[i].p].d + 1);
    // 底下幾科只算一次
    const c = MM.descCount(M);
    assert.equal(c[0], 7);
  });

  test('沒有重述時回傳原陣列；大綱（沒有科判字）不合併', () => {
    const N = nodesOf(K.buildKepanTree([{ name: 'a', text: '### 甲一、序\n### 甲二、正\n### 乙一、略\n### 乙二、廣' }]));
    assert.equal(MM.mergeRepeats(N), N);
    const O = MM.outlineNodes([{ level: 2, text: '第一講', line: 1 }, { level: 3, text: '能得勝果', line: 2 }, { level: 3, text: '能得勝果', line: 5 }], 'x');
    assert.equal(MM.mergeRepeats(O), O);
  });

  test('接線：科判來源用合併後的樹，目前位置與上一／下一科跳過重述科', () => {
    const src = require('fs').readFileSync(require('path').join(__dirname, '..', 'kepan-mindmap.js'), 'utf8');
    assert.match(src, /M\.N = src === 'kepan' \? merged\(s\.N\) : s\.N/);
    assert.match(src, /function hereOf\(\) \{[\s\S]{0,200}?canonId\(M\.N, s\.hereId \|\| 0\)/);
    assert.doesNotMatch(src.replace(/function hereOf\(\) \{[\s\S]*?\n  \}/, ''), /S\(\)\.hereId/);
    assert.match(src, /while \(M\.N\[id\] && M\.N\[id\]\.alias\) id \+=/);
    assert.match(src, /!M\.N\[id\]\.alias && !fileIds\.includes\(id\)/);
  });
});
