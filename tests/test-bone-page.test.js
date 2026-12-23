/**
 * @file tests/test-bone-page.test.js
 * 白骨觀 3D 骨骼頁 /bones：骨名資料、查詢、經文定位、頁面內容、入口與登記。
 */
'use strict';
const { test, describe } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const vm = require('vm');

const ROOT = path.resolve(__dirname, '..');
const read = (f) => fs.readFileSync(path.join(ROOT, f), 'utf8');
const names = require('../bone-names.js');
const link = require('../bone-link.js');
const { pickVoice } = require('../bone-voice.js');
const page = require('../lib/bone-page');

// 《禪祕要法經》卷上與本頁有關的三段原文（大正藏 T0613，節錄）
const SUTRA = [
  '## 禪祕要法經卷上', '',
  '佛告迦絺羅難陀：「先當繫念著左脚大指上，諦觀指半節，作泡起想，諦觀極使明了。然後作泡潰想，見指半節極令白淨，如有白光。見此事已，次觀一節，令肉劈去，見指一節極令明了，如有白光。」', '',
  '「觀一節已，次觀二節。觀二節已，次觀三節。觀三節已，心漸廣大，當觀五節。見脚五節如有白光，白骨分明。心既住已，復當起想，令足趺肉兩向披，見足趺骨極令了了，見足趺骨白如珂雪。此想成已，次觀踝骨，使肉兩向披，亦見踝骨極令皎白。次觀脛骨，使肉褫落，自見脛骨皎然大白。次觀膝骨，亦使皎然分明。次觀臗骨，亦使極白。次觀脇骨，想肉從一一脇間兩向褫落，但見脇骨白如珂雪，乃至見於脊骨極令分明。次觀肩骨，想肩肉如以刀割，從肩至肘、從肘至腕、從腕至掌、從掌至指端，皆令肉兩向披，見半身白骨。見半身白骨已，次觀頭皮。', '',
  '佛告阿難：「第二觀者，繫念額上。然後自觀頭骨，見頭骨白如頗梨色。如是漸見舉身白骨皎然白淨，身體完全，節節相拄。復見前地諸不淨聚，如上所說。', '',
  '從頭至足有三百六十三解，一一諦觀，令節節各解。若不足者，安心諦觀，令節節各解，唯角相拄。'
].join('\n');

const zh = (q) => (names.find(q) || []).map((r) => r.b.zh);

describe('骨名資料', () => {
  test('成對的算兩塊，共 206 塊，各區塊數正確', () => {
    const n = (r) => names.BONES.filter((b) => !r || b.region === r).reduce((s, b) => s + (b.pair ? 2 : 1), 0);
    assert.equal(n(), 206);
    assert.deepEqual(names.REGIONS.slice(1).map(([k]) => n(k)), [29, 26, 25, 10, 54, 10, 52]);
    assert.equal(new Set(names.BONES.map((b) => b.id)).size, names.BONES.length);
  });

  for (const file of ['bones-model.js', 'bones-female.js']) test(`除了三塊聽小骨，每塊骨在模型裡都有對應，數量資料與內容相符（${file}）`, () => {
    const w = {};
    vm.runInNewContext(read('vendor/bones/' + file), { window: w });
    const have = new Set(w.BONE_PARTS.map((p) => p[0].toLowerCase()));
    for (const b of names.BONES) {
      if (!b.parts) { assert.ok(['malleus', 'incus', 'stapes'].includes(b.id), b.id); continue; }
      for (const s of b.pair ? ['Left', 'Right'] : ['']) for (const p of b.parts(s)) {
        // OpenSkeleton 的胸骨是一整塊（柄、體、劍突不分），掛在「Body of sternum」這個名字下
        if (file === 'bones-female.js' && ['Manubrium', 'Xiphoid process'].includes(p)) {
          const whole = w.BONE_PARTS.find((x) => x[0] === 'Body of sternum');
          assert.ok(whole[7] - whole[4] > .14, '胸骨要是從柄到劍突的整塊');
          continue;
        }
        assert.ok(have.has(p.toLowerCase()), `模型缺 ${p}`);
      }
    }
    const bytes = w.BONE_PARTS.reduce((n, p) => n + p[1] * 6 + p[2] * 2, 0);
    assert.equal(Buffer.from(w.BONE_BIN, 'base64').length, bytes);
  });

  test('腳趾十四節，一節一塊骨，由大趾到小趾、由趾端往腳掌；大腿骨與臗骨分成兩節', () => {
    const toes = names.STEPS.filter((_, i) => names.isToe(i));
    assert.deepEqual(toes.map((s) => s[3].join()), ['o1D', 'o1P', ...[2, 3, 4, 5].flatMap((n) => ['D', 'M', 'P'].map((k) => `o${n}${k}`))]);
    for (const s of toes) assert.ok(s[5], `${s[0]} 要有觀想提示`);
    const at = names.stepAt('thigh');
    assert.deepEqual(names.STEPS.slice(at - 1, at + 2).map((s) => s[3]), [['patella'], ['femur'], ['hip']]);
  });

  test('網址的代號不重複；舊網址 ?step=1～15 開到對應的節', () => {
    assert.equal(new Set(names.STEPS.map((s) => s[6])).size, names.STEPS.length);
    names.STEPS.forEach((s, i) => assert.equal(names.stepAt(s[6]), i));
    const old = Array.from({ length: 15 }, (_, i) => names.STEPS[names.stepAt(String(i + 1))][0]);
    assert.deepEqual(old, ['大趾末節', '第二趾末節', '足趺', '踝骨', '脛骨', '膝骨', '臗骨', '脇骨', '脊骨', '肩至肘', '肘至腕', '腕至指端', '頭骨', '舉身白骨', '節節解']);
    for (const v of ['0', '16', '29', 'x', '', null]) assert.equal(names.stepAt(v), -1);
  });

  test('觀修 28 節，用到的骨都存在', () => {
    assert.equal(names.STEPS.length, 28);
    for (const s of names.STEPS) { assert.ok(s[3].length, s[0]); for (const id of s[3]) assert.ok(names.BY[id], `${s[0]}：${id}`); }
  });
});

describe('查骨名', () => {
  test('現代名、俗名、經文用字、英文、簡體都查得到', () => {
    assert.deepEqual(zh('臗骨'), ['髖骨']);
    assert.deepEqual(zh('髀骨'), ['股骨']);
    assert.equal(zh('膝盖')[0], '髕骨');
    assert.equal(zh('Femur')[0], '股骨');
    assert.equal(zh('胫骨')[0], '脛骨');
    assert.ok(zh('脚五節').includes('大趾遠端趾骨'));
    assert.equal(names.find('  '), null);
    assert.deepEqual(zh('xyz'), []);
  });

  test('所有名稱與別名轉成簡體後仍查得到同一塊骨', () => {
    const conv = require('../vendor/opencc/t2cn.js').Converter({ from: 'tw', to: 'cn' });
    const bad = [];
    for (const b of names.BONES) for (const w of [b.zh, b.sutra, ...b.alias]) if (w && !names.find(conv(w)).some((r) => r.b.id === b.id)) bad.push(w);
    assert.deepEqual(bad, []);
  });

  test('搜尋全藏用經文用字與古名，不用描述範圍的「從肩至肘」', () => {
    assert.deepEqual(names.seekWords(names.BY.femur), ['髀骨', '股骨']);
    assert.deepEqual(names.seekWords(names.BY.hip), ['臗骨', '髖骨']);
    for (const b of names.BONES) { const w = names.seekWords(b); assert.ok(w.length, b.zh); assert.ok(w.every((x) => !/^從/.test(x)), b.zh); }
  });
});

describe('經文定位', () => {
  test('每一節都能在原文逐字找到，字數位置正確', () => {
    const lines = SUTRA.split('\n');
    page.locateSteps(SUTRA).forEach((at, i) => {
      assert.ok(at, `找不到「${names.STEPS[i][0]}」`);
      const solid = Array.from(lines[at.line - 1].replace(/\s/g, '')).slice(at.a, at.b).join('');
      assert.equal(solid, names.STEPS[i][1].replace(/[…。]+$/, ''));
    });
  });

  test('原文不同就回 null，不猜', () => {
    assert.ok(page.locateSteps('別的經文').every((x) => x === null));
  });

  test('只認《禪祕要法經》，不把《治禪病祕要法》當成它', () => {
    const f = (p) => ({ name: path.basename(p), path: p });
    const tree = [{ name: 'a', path: 'a', children: [f('a/T0620《治禪病祕要法》.md'), f('a/T0613《禪祕要法經》.md')] }];
    assert.equal(page.findSutraPath(tree), 'a/T0613《禪祕要法經》.md');
    assert.equal(page.findSutraPath([f('T0620《治禪病祕要法》.md')]), '');
    assert.equal(link.isSutra('a/T0613《禪祕要法經》.md'), true);
    assert.equal(link.isSutra('a/T0620《治禪病祕要法》.md'), false);
    assert.equal(link.isSutra('dict:禪祕要法經.md'), false);
  });
});

describe('頁面', () => {
  test('GET /bones：經庫有這部經時附行號，沒有也能開', async () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'bones-'));
    try {
      fs.writeFileSync(path.join(dir, '禪祕要法經.md'), SUTRA);
      const get = (tree) => new Promise((resolve, reject) => {
        const res = { writeHead(code, h) { this.code = code; this.h = h; }, end(b) { resolve({ code: this.code, headers: this.h, html: String(b) }); } };
        page.handle({ headers: { host: 'x' } }, res, { getTree: async () => tree, getMdRoot: () => dir, theme: { name: 'paper', css: '' } }).catch(reject);
      });
      const data = (r) => JSON.parse(r.html.match(/id="boneInfo">(.*?)<\/script>/)[1]);
      const a = await get([{ name: '禪祕要法經.md', path: '禪祕要法經.md' }]);
      assert.equal(a.code, 200);
      assert.equal(data(a).sutra.path, '禪祕要法經.md');
      assert.equal(data(a).sutra.steps[0].line, 3);
      assert.match(a.headers['Content-Security-Policy'], /script-src 'self'/);
      // CSP 不允許行內腳本：除了資料區塊，每個 <script> 都要有 src；也不連外部網站的程式
      for (const m of a.html.matchAll(/<script\b([^>]*)>/g)) assert.match(m[1], /src="\/|application\/json/);
      assert.match(a.html, /BodyParts3D, © The Database Center for Life Science/);
      assert.match(a.html, /creativecommons\.org\/licenses\/by\/4\.0/);
      const b = await get([]);
      assert.equal(b.code, 200);
      assert.equal(data(b).sutra, null);
    } finally { fs.rmSync(dir, { recursive: true, force: true }); }
  });

  test('操作說明按鈕與內容：滑鼠左右鍵、滾輪、觸控、鍵盤；靜觀也有暫停', () => {
    const html = page.renderHtml(null, { headers: {} }, { name: 'paper', css: '' });
    assert.match(html, /<button id="aboutBtn"[^>]*>操作說明<\/button>/);
    for (const s of ['按住左鍵拖曳', '按住右鍵拖曳', '滾輪', '一指拖曳', '方向鍵']) assert.ok(html.includes(s), s);
    assert.match(html, /<button id="hold">暫停<\/button>/);
    assert.match(html, /id="tools"[^]*data-picks="sit sex"[^]*id="calm"[^]*data-picks="sit"/, '查骨名與靜觀都能換姿勢');
  });

  test('姿勢與男女的切換顯示目前的狀態：兩個選項並排，用 aria-pressed 標出現在這一個', () => {
    const js = read('bone-view.js');
    for (const s of ["['0', '站', '站立'], ['1', '坐', '盤腿坐']", "['m', '男', '男性'], ['f', '女', '女性']", 'aria-pressed="${picked(k) === v}"', "${picks('sit')}${picks('sex')}"]) assert.ok(js.includes(s), s);
  });

  test('網址只認 /bones', () => {
    assert.ok(page.isBoneRoute('/bones') && page.isBoneRoute('/bones/'));
    assert.ok(!page.isBoneRoute('/bones/x') && !page.isBoneRoute('/bone'));
  });

  test('頁面用到的檔案都存在、都打包進映像；模型與 three.js 不放進首頁', () => {
    const docker = read('Dockerfile'), index = read('index.html'), sw = read('sw.js');
    for (const f of ['bone-view.js', 'bone-voice.js', 'bone-names.js', 'bone-pose.js', 'bone-scatter.js', 'bone-view.css']) {
      assert.ok(docker.includes(` ${f} `), `Dockerfile COPY 要有 ${f}`);
      assert.ok(!index.includes(f), `${f} 不該在首頁載入`);
    }
    for (const f of ['vendor/three/three-bones.min.js', 'vendor/three/LICENSE', 'vendor/bones/bones-model.js', 'vendor/bones/bones-female.js']) {
      assert.ok(fs.existsSync(path.join(ROOT, f)), f);
      assert.ok(!index.includes(f) && !sw.includes(`'/${f}'`), `${f} 只在 /bones 載入`);
    }
  });

  test('Service Worker：/bones 存自己的頁面，不換成首頁殼', () => {
    const sw = read('sw.js');
    const own = sw.indexOf("url.pathname === '/bones'"), shell = sw.indexOf("const cachedShell = () =>");
    assert.ok(own > 0 && own < shell);
    assert.match(sw, /cache\.put\('\/bones', copy\)/);
  });
});

describe('入口', () => {
  test('選字小選單只在選到骨名時出現；每個詞在骨骼頁都查得到', () => {
    assert.equal(link.boneWord(' 臗骨 '), '臗骨');
    assert.equal(link.boneWord('腰'), '');
    assert.equal(link.boneWord('次觀臗骨'), '');
    for (const w of link.WORDS) assert.ok(names.find(w).length, `bone-names.js 查不到「${w}」`);
  });

  test('首頁與右上角選單都有「白骨觀」，連到 /bones', () => {
    const index = read('index.html');
    for (const id of ['homeBones', 'userMenuBonesBtn']) assert.match(index, new RegExp(`<a class="[^"]+" id="${id}" href="/bones">`), id);
    const panel = index.slice(index.indexOf('id="userMenuPanel"'), index.indexOf('id="userMenuLogoutBtn"'));
    assert.ok(panel.includes('id="userMenuBonesBtn"'));
  });

  test('閱讀頁經名下的入口由 app.js 呼叫，小選單由 term-card.js 呼叫', () => {
    assert.match(read('app.js'), /MdwBoneLink\.decorateHeader\(header, filePath\)/);
    assert.match(read('term-card.js'), /MdwBoneLink\.showFor\(popup, q\)/);
    assert.match(read('term-card.js'), /MdwBoneLink\.hide\(popup\)/);
  });
});

test('念經文的音色：這部經固定的、平常選的、網站預設，依序', () => {
  const s = { voices: [{ id: 'a' }, { id: 'b' }, { id: 'c' }], defaultVoice: 'b' };
  assert.equal(pickVoice(s, { byPath: { p: 'c' }, voice: 'a' }, 'p').id, 'c');
  assert.equal(pickVoice(s, { voice: 'a' }, 'p').id, 'a');
  assert.equal(pickVoice(s, { voice: '已停用' }, 'p').id, 'b');
  assert.equal(pickVoice({ voices: [] }, {}, 'p'), null);
});
