/**
 * 數字科號的科判（numbered-outline.js、lib/numbered-passages.js，2026-12-22 回報：心智圖會漏掉內容）：
 *   - 深過三層、寫成粗體的科也列進大綱，依科號巢狀，層級可超過六層
 *   - 前面的粗體總覽不會變成第二棵樹；一般文章的粗體、數字粗體不受影響
 *   - 末端科顯示這一科全部段號的經文；註、論留在解釋
 *   - 大檔（分塊顯示）由 /api/section-index 附上粗體科
 *
 * 必須在 require('../server.js') 之前設定環境變數。
 */
const { test, describe, before, after } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const http = require('http');

const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'mdweb-numbered-'));
const tmpVault = path.join(tmpRoot, 'vault');
const tmpLogs = path.join(tmpRoot, 'logs');
const tmpConfig = path.join(tmpRoot, 'config.json');
fs.mkdirSync(tmpVault, { recursive: true });
fs.mkdirSync(tmpLogs, { recursive: true });
fs.writeFileSync(tmpConfig, JSON.stringify({ settings: { mdRoot: tmpVault } }), 'utf-8');
Object.assign(process.env, { LOG_DIR: tmpLogs, INDEX_DIR: tmpLogs, CONFIG_PATH: tmpConfig, MD_ROOT: tmpVault });

const NO = require('../numbered-outline.js');
const MM = require('../kepan-mindmap.js');
const K = require('../lib/kepan.js');
const read = f => fs.readFileSync(path.join(__dirname, '..', f), 'utf8');

const DOC = `---
kepan: false
---

# 金剛經科判經文

## 科判總覽

**3　行所住處**　（段號 11–28）

　**3-1　發心**　（段號 11–12）

　**3-4　欲得法身**　（段號 25–28）

　　**3-4-1　言說法身**　（段號 25–28）

　　　**3-4-1-1　問：未來世頗有眾生生實想**　（段號 25）

　　　**3-4-1-2　答：有能生實想者**　（段號 26–28）

　　　　**3-4-1-2-1　修行（有戒、有功德）**　（段號 26）

　　　　**3-4-1-2-2　集因**　（段號 27–28）

## 科判經文

## 3　行所住處　（段號 11–28）

### 3-1　發心　（段號 11–12）

**3-1-1｜段號 11**

佛告須菩提：「諸菩薩摩訶薩應如是降伏其心：

**註**　四相。

**3-1-2｜段號 12**　（羅什本沒有這一節，只見於玄奘）

<b style="color:#d97706">玄奘</b>　何以故？善現！無有少法名為發趣菩薩乘者。

<b style="color:#2563eb">論</b>　論曰：此顯示發心。

論的第二段。

### 3-4　欲得法身　（段號 25–28）

#### 3-4-1　言說法身　（段號 25–28）

　**3-4-1-1　問：未來世頗有眾生生實想**　（段號 25）

**3-4-1-1｜段號 25**

世尊！頗有眾生，得聞如是言說章句，生實信不？

　**3-4-1-2　答：有能生實想者**　（段號 26–28）

　　**3-4-1-2-1　修行（有戒、有功德）**　（段號 26）

**3-4-1-2-1｜段號 26**

莫作是說。

　　**3-4-1-2-2　集因**　（段號 27–28）

**3-4-1-2-2-1｜段號 27**

當知是人，

不於一佛二佛種諸善根。

**3-4-1-2-2-2｜段號 28**

聞是章句。

---

經文依大正藏本。
`;
const LINES = DOC.split('\n');
const lineOf = s => LINES.lastIndexOf(LINES.filter(l => l.includes(s)).pop()) + 1;

describe('數字科號的大綱', () => {
  const o = NO.fromLines(LINES);
  const N = MM.outlineNodes(o.items, '');
  const by = num => N.find(n => n.t.startsWith(num + '　'));

  test('粗體寫的深層科都在，依科號掛在上層底下，每科只有一個', () => {
    const nums = N.filter(n => /^\d/.test(n.t)).map(n => n.t.split('　')[0]);
    assert.deepEqual(nums, ['3', '3-1', '3-4', '3-4-1', '3-4-1-1', '3-4-1-2', '3-4-1-2-1', '3-4-1-2-2'], '總覽的粗體清單不重複成第二棵樹');
    for (const n of nums.slice(1)) assert.equal(N[by(n).p].t.split('　')[0], n.replace(/-\d+$/, ''), n);
    assert.equal(by('3-4-1-2-1').t, '3-4-1-2-1　修行（有戒、有功德）　（段號 26）');
    assert.equal(o.full, true);
  });

  test('層級可以超過六層', () => {
    const deep = ['## 1　a', '', '### 1-1　b', ''];
    let num = '1-1';
    for (let i = 0; i < 6; i++) { num += '-1'; deep.push(`**${num}　科**`, ''); }
    const items = NO.fromLines(deep).items;
    assert.deepEqual(items.map(i => i.level), [2, 3, 4, 5, 6, 7, 8, 9]);
    const M = MM.outlineNodes(items, 'x');   // 唯一的最高層標題當根
    assert.deepEqual(M.map(n => n.p), [-1, 0, 1, 2, 3, 4, 5, 6]);
  });

  test('段號標籤不是科名；一般文章的粗體不受影響', () => {
    assert.ok(!o.items.some(x => /｜段號/.test(x.text)));
    assert.equal(NO.fromLines(['# 文章', '', '## 1　前言', '', '**1-1　小標**', '', '內文']), null, '標題沒有連字號科號：照原樣');
    assert.equal(NO.fromLines(['## 前言', '', '**3-1 重點**', '', '內文']), null);
    const x = NO.fromLines(['### 3-1　發心', '', '**重點**　說明', '', '**3-1-1　科名** 後面接內文', '', '- **3-1-2　清單**', '', '> **3-1-3　引言**', '', '**4-1　別的科**', '', '**3-1-4　連著下一行**', '內文']);
    assert.deepEqual(x.items.map(i => i.text), ['3-1　發心']);
    assert.equal(x.full, false);
  });

  test('已有 # 標題的科號，粗體不再列；粗體重複時留本文那個', () => {
    const x = NO.fromLines(['## 3　a', '', '**3-1　目錄**', '', '**3-1-1　目錄**', '', '### 3-1　b', '', '**3-1-1　科**', '']);
    assert.deepEqual(x.items.map(i => i.line), [1, 7, 9]);
  });

  test('「科號｜段號」寫成標題時，掛在粗體寫的那一科底下（三譯對照）', () => {
    const x = NO.fromLines(['#### 3-4-1　言說', '', '**3-4-1-1　問**', '', '##### 3-4-1-1｜段號 25', '', '甲', '', '**3-4-1-2　答**', '', '##### 3-4-1-2-1｜段號 26', '', '##### 3-4-1-2-2｜段號 27', '', '#### 3-4-2　證得', '', '##### 3-4-2-1｜段號 35']);
    assert.deepEqual(x.items.map(i => i.level), [4, 5, 6, 5, 6, 6, 4, 5]);
  });
});

describe('末端科的經文與解釋', () => {
  test('一科多節：每一節都在，標出段號；註與論不在經文裡', () => {
    assert.equal(K.sutraAt(LINES, lineOf('### 3-1　')), '段號 11　佛告須菩提：「諸菩薩摩訶薩應如是降伏其心：\n段號 12（羅什本沒有這一節，只見於玄奘）　玄奘　何以故？善現！無有少法名為發趣菩薩乘者。');
    assert.equal(K.sutraAt(LINES, lineOf('**3-4-1-2-2　')), '段號 27　當知是人，\n不於一佛二佛種諸善根。\n段號 28　聞是章句。');
  });
  test('一科一節：科名已有段號，框裡只寫經文', () => {
    assert.equal(K.sutraAt(LINES, lineOf('**3-4-1-1　')), '世尊！頗有眾生，得聞如是言說章句，生實信不？');
    assert.equal(K.explainCount(LINES, lineOf('**3-4-1-1　'), lineOf('**3-4-1-2　')).n, 0);
  });
  test('還有下一層的科，自己沒有經文（不會拿下一科的科名當經文）', () => {
    assert.equal(K.sutraAt(LINES, lineOf('#### 3-4-1　')), '');
    assert.equal(K.sutraAt(LINES, lineOf('**3-4-1-2　')), '');
  });
  test('解釋欄：第一節經文在上，其餘照原文順序；字數只算註與論', () => {
    const f = K.explainFull(LINES, lineOf('### 3-1　'), lineOf('### 3-4　'));
    assert.match(f.first, /^段號 11　佛告須菩提/);
    assert.deepEqual(f.paras.map(p => (p.q ? '經 ' : '') + p.t.slice(0, 5)), ['註　四相。', '經 段號 12', '論　論曰：', '論的第二段']);
    assert.equal(f.cut, false);
    assert.equal(K.explainCount(LINES, lineOf('### 3-1　'), lineOf('### 3-4　')).n, f.n);
    assert.ok(!/段號/.test(K.explainAt(LINES, lineOf('### 3-1　'), lineOf('### 3-4　'))));
  });
  test('段號寫成標題、經文標「經」（金剛經無著科判經文附無著論）：# 停在五級的科仍依科號分層，每節有經文', () => {
    const l = ['### 3-18　上求佛地', '', '#### 3-18-6　心具足', '', '##### 3-18-6-6　行住淨', '', '論科。', '', '##### 3-18-6-6-2　名色觀破', '', '##### 3-18-6-6-2-1　細末方便', '',
      '###### 3-18-6-6-2-1-1｜段號 183', '', '（羅什本沒有這一節，只見於玄奘本）', '', '**經**　<b style="color:#d97706">玄奘</b>　微塵眾寧為多不？', '', '**註**　註文。', '', '<b style="color:#2563eb">論</b>　和[[#3-1｜段號 184|段號 184]]合在一起解釋。', '',
      '###### 3-18-6-6-2-1-2｜段號 184', '', '科判：甲一', '', '> **經**　甚多，世尊！', '', '##### 3-18-6-6-3　不染行住', '', '#### 3-18-7　x'];
    const o = NO.fromLines(l), N = MM.outlineNodes(o.items, 'x');
    assert.deepEqual(o.items.map(i => i.level), [3, 4, 5, 6, 7, 8, 8, 6, 4]);
    assert.equal(o.full, true);
    assert.equal(N[N.findIndex(n => n.t.includes('段號 184'))].k.length, 0);
    assert.equal(K.sutraAt(l, 13), '（羅什本沒有這一節，只見於玄奘本）　玄奘　微塵眾寧為多不？');
    assert.equal(K.sutraAt(l, 23), '甚多，世尊！');
    assert.deepEqual(K.explainFull(l, 13, 23).paras.map(p => p.t), ['註　註文。', '論　和段號 184合在一起解釋。']);
    assert.deepEqual(K.explainFull(l, 23, 29).paras.map(p => p.t), ['科判：甲一']);
  });
  test('沒有用數字科號的標題照舊：只取第一段', () => {
    const l = ['## 緣起', '', '第一段。', '', '**3-1-1｜段號 1**', '', '第二段。'];
    assert.equal(K.sutraAt(l, 1), '第一段。');
  });
});

describe('API 與接線', () => {
  let server, port, mod;
  const get = u => new Promise((ok, no) => http.get({ port, path: u, agent: false, headers: { Connection: 'close' } }, r => { let b = ''; r.on('data', c => b += c); r.on('end', () => ok({ status: r.statusCode, body: b })); }).on('error', no));
  before(async () => {
    fs.writeFileSync(path.join(tmpVault, 'a.md'), DOC);
    fs.writeFileSync(path.join(tmpVault, 'big.md'), DOC.replace('論的第二段。', '論的第二段。'.repeat(20000)));
    fs.writeFileSync(path.join(tmpVault, 'plain.md'), '# 篇\n\n## 前言\n\n**1-1　粗體**\n\n' + '內文。'.repeat(40000));
    mod = require('../server.js');
    server = mod.server;
    await new Promise(r => server.listen(0, '127.0.0.1', r));
    port = server.address().port;
  });
  after(async () => {
    mod.resetTreeWatcher(); mod.resetDictWatcher(); mod.resetConfigWatcher();
    server.closeAllConnections();
    await new Promise(r => server.close(r));
    await mod.terminateWorkerPools();
    fs.rmSync(tmpRoot, { recursive: true, force: true });
  });

  test('/api/kepan/sutra 對粗體科名的行號也回經文', async () => {
    const l = lineOf('**3-4-1-2-2　');
    const r = JSON.parse((await get(`/api/kepan/sutra?path=a.md&lines=${l}`)).body);
    assert.match(r.texts[l], /^段號 27　當知是人/);
  });
  test('大檔：section-index 附上粗體科；一般大檔沒有這個欄位', async () => {
    const r = JSON.parse((await get('/api/section-index?path=big.md')).body);
    assert.equal(r.large, true);
    assert.deepEqual(r.numbered.heads.map(h => [h.h.split('　')[0], h.level]), [['3-4-1-1', 5], ['3-4-1-2', 5], ['3-4-1-2-1', 6], ['3-4-1-2-2', 6]]);
    assert.equal(r.numbered.full, true);
    const p = JSON.parse((await get('/api/section-index?path=plain.md')).body);
    assert.equal(p.large, true);
    assert.equal(p.numbered, undefined);
  });
  test('接線：大綱清單、心智圖、朗讀本節', () => {
    const app = require('./helpers/frontend-src').readFrontendSrc(), mm = read('kepan-mindmap.js');
    assert.match(app, /MdwNumberedOutline\.fromDom\(\$\('markdownBody'\), validItems\)/);
    assert.match(app, /v\.numbered && v\.numbered\.heads/);
    assert.match(mm, /payload\.full/, '數字科號的科判，末端科預設顯示全部經文');
    assert.match(read('tts-player.js'), /row\.dataset\.stopLine/);
  });
});
