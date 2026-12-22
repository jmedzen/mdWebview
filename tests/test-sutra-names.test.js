/**
 * @file tests/test-sutra-names.test.js
 * UI/UX 審計第二批（2026-12-22）：常用經名對照表——搜尋時本經排第一、後台編輯立即生效、
 * 「相關經論」（講記、註疏、異譯）。
 */
'use strict';
const { test, describe, before, after } = require('node:test');
const { spawn } = require('node:child_process');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const S = require('../lib/sutra-names');
const C = require('../sutra-names');
const { lightFor } = require('../admin-sutra-names');
const { fold } = require('../i18n/search-variants');

const DIAMOND = '01-大正藏/03般若部類/T0235《金剛般若波羅蜜經》';
const HEART = '01-大正藏/03般若部類/T0251《般若波羅蜜多心經》';
const LOTUS = '01-大正藏/04法華部類/T0262《妙法蓮華經》';
const FILES = [
  DIAMOND, HEART, LOTUS,
  '01-大正藏/03般若部類/T0237《金剛般若波羅蜜經》',
  '01-大正藏/08釋經論部類/T1700《金剛般若經贊述》',
  '01-大正藏/08釋經論部類/T1802《十一面神呪心經義疏》',
  '01-大正藏/10密教部類/T1071《十一面神呪心經》',
  '02-卍續藏/06般若心經疏/X0454《金剛經註》',
  '02-卍續藏/06般若心經疏/X0526《般若心經註》',
  '02-卍續藏/06般若心經疏/X0999《讚佛偈》',
  '05-新標藏經/藏要/藏要202能斷金剛般若經',
  '10-玅境長老/金剛經/長老-1996金剛經講記',
  '10-玅境長老/法華經/長老-妙法蓮華經01敘品',
  '10-玅境長老/法華經/長老-妙法蓮華經02方便品',
  '10-玅境長老/法華經/長老-普門品筆錄',
  '10-玅境長老/止觀禪修/長老-談靜坐',
  '12-智師/未有名師/202511《金刚经大意》 观音湖',
  '12-智師/智禪心經/智禪心經六譯釋義 1',
  '12-智師/智禪心經/z-附件/圖1.png',
];
const TEXT = [
  '講記資料夾｜10-玅境長老、12-智師', '註疏資料夾｜01-大正藏、02-卍續藏', '別本資料夾｜05-新標藏經/藏要',
  'T0235｜金剛經、金剛般若經｜異譯 T0237｜講註用字 金剛般若 // 請審',
  'T0251｜心經、般若心經｜不列 神呪心經',
  'T0262｜法華經、妙法蓮華經、普門品',
].join('\n');
const build = (text = TEXT, files = FILES) => S.build(text, files.map(f => /\.png$/.test(f) ? f : f + '.md'), { fold });
const names = (xs) => xs.map(x => x.name);

describe('對照表的格式', () => {
  test('備註不影響內容；壞掉的行指出行號，其餘照用', () => {
    const p = S.parse(TEXT + '\nT9｜\n｜甲\nT0099｜雜阿含經｜亂寫\n// 整行備註');
    assert.deepEqual(p.entries[0], { line: 4, main: 'T0235', names: ['金剛經', '金剛般若經'], alts: ['T0237'], words: ['金剛般若'], omit: [] });
    assert.deepEqual(p.errors.map(e => e.line), [7, 8, 9]);
    assert.equal(p.entries.at(-1).main, 'T0099', '欄位寫錯，常用名稱仍生效');
  });
  test('藏經閣裡沒有的本經、異譯列成問題', () => {
    const b = build('T0235｜金剛經｜異譯 T0238\nT0945｜楞嚴經');
    assert.equal(b.entries.length, 1);
    assert.deepEqual(b.problems.map(p => [p.line, p.text]), [[1, 'T0238'], [2, 'T0945']]);
  });
  test('內建的表：沒有寫錯的行、常用名稱不重複，涵蓋 100 部以上', () => {
    const p = S.parse(S.DEFAULT_TEXT);
    assert.deepEqual(p.errors, []);
    assert.ok(p.entries.length >= 100);
    const all = p.entries.flatMap(e => e.names);
    assert.equal(new Set(all).size, all.length);
    assert.equal(new Set(p.entries.map(e => e.main)).size, p.entries.length);
  });
});

describe('常用經名 → 本經', () => {
  test('書名號、簡體都認得；別的字不亂配', () => {
    const b = build();
    for (const q of ['金剛經', '《金剛經》', '金刚经', ' 金剛經 ']) assert.deepEqual(b.mainsFor(q), [DIAMOND]);
    assert.deepEqual(b.mainsFor('普門品'), [LOTUS]);
    assert.deepEqual(b.mainsFor('如是我聞'), []);
  });
  test('全文搜尋：本經排第一並標 main，不重複，檔名沒有搜尋的字也補進去', () => {
    const hits = [{ file: 'a/金剛經註.md', fileName: '金剛經註' }, { file: DIAMOND + '.md', fileName: 'x' }];
    const out = S.pinMains(hits, [DIAMOND]);
    assert.deepEqual(out.map(h => [h.file, !!h.main]), [[DIAMOND + '.md', true], ['a/金剛經註.md', false]]);
    assert.equal(S.pinMains(hits, []), hits);
  });
  test('前端：打完整名稱用正好相符的；還沒打完先給開頭相符的；一個字不給', () => {
    const table = build().publicNames().map(([p, ...n]) => ({ path: p, keys: n.map(x => C.nameKey(x, fold)) }));
    assert.deepEqual(C.findMains(table, '心经', fold), [HEART]);
    assert.deepEqual(C.findMains(table, '金剛', fold), [DIAMOND]);
    assert.deepEqual(C.findMains(table, '金', fold), []);
    const files = [{ path: HEART + '.md', name: 'h' }, { path: 'b.md', name: 'b' }, { path: 'c.md', name: 'c' }];
    assert.deepEqual(C.pinHome([files[1], files[2]], [HEART], files, 2).map(f => [f.name, !!f.main]), [['h', true], ['b', false]]);
  });
});

describe('相關經論', () => {
  test('一部經：講記、註疏、異譯分開；分類資料夾裡不相干的、附件、別部經都不算', () => {
    const r = build().relatedFor(DIAMOND);
    assert.deepEqual(names(r.main), []);
    assert.deepEqual(names(r.lectures), ['長老-1996金剛經講記', '202511《金刚经大意》 观音湖']);
    assert.deepEqual(names(r.commentaries), ['T1700《金剛般若經贊述》', 'X0454《金剛經註》']);
    assert.deepEqual(names(r.alts), ['T0237《金剛般若波羅蜜經》', '藏要202能斷金剛般若經']);
    const h = build().relatedFor(HEART);
    assert.deepEqual(names(h.lectures), ['智禪心經六譯釋義 1']);
    assert.deepEqual(names(h.commentaries), ['X0526《般若心經註》']);
  });
  test('同一套講記合成一項，連到那個資料夾', () => {
    assert.deepEqual(build().relatedFor(LOTUS).lectures, [{ name: '法華經', from: '玅境長老', folder: '10-玅境長老/法華經', count: 3 }]);
  });
  test('連載合成一項；同名的幾部註疏不合併', () => {
    const more = ['甲', '乙', '丙'].map((_, i) => `11/演培/演培-金剛經語體釋${i}`).concat([1, 2, 3].map(i => `02-卍續藏/x/X129${i}《金剛經註》`));
    const r = build(TEXT.replace('12-智師', '12-智師、11'), FILES.concat(more)).relatedFor(DIAMOND);
    assert.ok(r.lectures.some(x => x.count === 3 && x.name === '演培-金剛經語體釋'));
    assert.equal(r.commentaries.filter(x => /X129\d/.test(x.name)).length, 3);
  });
  test('從講記、註疏、異譯連回本經；沒有對應的回 null', () => {
    const b = build();
    for (const f of ['10-玅境長老/金剛經/長老-1996金剛經講記.md', '02-卍續藏/06般若心經疏/X0454《金剛經註》', '01-大正藏/03般若部類/T0237《金剛般若波羅蜜經》']) {
      assert.deepEqual(b.relatedFor(f).main.map(x => x.path), [DIAMOND], f);
    }
    assert.equal(b.relatedFor('10-玅境長老/止觀禪修/長老-談靜坐'), null);
    assert.equal(b.relatedFor('不存在'), null);
  });
  test('HTML：每組先列 6 項，其餘收起；沒有資料就是空字串', () => {
    const esc = (s) => String(s).replace(/</g, '&lt;');
    const many = Array.from({ length: 8 }, (_, i) => ({ name: `註${i}<`, from: '甲', path: `p${i}` }));
    const html = C.relatedHtml({ main: [], lectures: [], commentaries: many, alts: [] }, esc);
    assert.match(html, /其餘 2 種註疏/);
    assert.doesNotMatch(html, /註0<</);
    assert.equal(C.relatedHtml(null, esc), '');
    assert.equal(C.relatedHtml({ main: [], lectures: [], commentaries: [], alts: [] }, esc), '');
  });
});

test('後台燈號', () => {
  assert.equal(lightFor({ count: 3, problems: [] }).level, 'ok');
  assert.equal(lightFor({ count: 3, problems: [{}] }).level, 'warn');
  assert.equal(lightFor(null).level, 'warn');
});

// ── 真的開伺服器和瀏覽器 ──

function loadPlaywright() {
  for (const m of ['playwright', '/opt/node22/lib/node_modules/playwright']) { try { return require(m); } catch (_) {} }
  return null;
}

function startServer(env, timeoutMs = 60000) {
  return new Promise((resolve, reject) => {
    const child = spawn(process.execPath, ['server.js'], { cwd: path.join(__dirname, '..'), env: { ...process.env, ...env }, stdio: ['ignore', 'pipe', 'pipe'] });
    let out = '';
    const timer = setTimeout(() => { child.kill('SIGKILL'); reject(new Error(`server not ready:\n${out}`)); }, timeoutMs);
    const onData = (chunk) => {
      out += chunk.toString();
      const m = out.match(/MDWEBVIEW_READY port=(\d+)/);
      if (m) { clearTimeout(timer); resolve({ child, port: Number(m[1]) }); }
    };
    child.stdout.on('data', onData);
    child.stderr.on('data', onData);
    child.once('exit', (code) => { clearTimeout(timer); reject(new Error(`server exited ${code}:\n${out}`)); });
  });
}

describe('伺服器與瀏覽器實測', () => {
  const pw = loadPlaywright();
  const skip = !pw ? '未安裝 playwright' : false;
  let child, base, tmp, browser;
  const json = async (url, body) => {
    const r = await fetch(base + url, body ? { method: 'POST', headers: { 'Content-Type': 'application/json', Origin: base }, body: JSON.stringify(body) } : undefined);
    return { status: r.status, data: await r.json() };
  };

  before(async () => {
    tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'mdw-names-'));
    const md = path.join(tmp, 'md');
    for (const f of FILES.filter(x => !/\.png$/.test(x))) {
      fs.mkdirSync(path.dirname(path.join(md, f)), { recursive: true });
      const head = f === DIAMOND ? '//------------------------------\n//【經文資訊】大正新脩大藏經第 8 冊 No. 0235\n//------------------------------\n\n' : '';
      fs.writeFileSync(path.join(md, `${f}.md`), `${head}# ${path.basename(f)}\n\n如是我聞。${/註|講記/.test(f) ? '金剛經者，般若之心要。'.repeat(5) : ''}\n`);
    }
    const data = path.join(tmp, 'data');
    fs.mkdirSync(data, { recursive: true });
    fs.writeFileSync(path.join(data, 'config.json'), JSON.stringify({ settings: { mdRoot: md } }));
    const srv = await startServer({ PORT: '0', MDW_USER_DATA: data, MDW_DEPLOY_TARGET: 'linux-app' });
    child = srv.child; base = `http://127.0.0.1:${srv.port}`;
    if (!skip) browser = await pw.chromium.launch();
  });
  after(async () => {
    if (browser) await browser.close();
    if (child && child.exitCode === null) {
      await new Promise((r) => { child.once('exit', r); child.kill('SIGTERM'); setTimeout(() => child.kill('SIGKILL'), 8000).unref(); });
    }
    fs.rmSync(tmp, { recursive: true, force: true });
  });
  const open = async (url, phone) => {
    const ctx = await browser.newContext({ viewport: phone ? { width: 390, height: 844 } : { width: 1280, height: 860 }, serviceWorkers: 'block', locale: 'zh-TW' });
    const page = await ctx.newPage();
    page.errors = [];
    page.on('pageerror', (e) => page.errors.push(String(e)));
    await page.goto(base + url);
    return page;
  };

  test('全文搜尋：本經第一；限定資料夾時不在範圍裡就不加', async () => {
    const all = (await json('/api/search?q=' + encodeURIComponent('金剛經'))).data;
    assert.equal(all.nameHits[0].file, DIAMOND + '.md');
    assert.equal(all.nameHits[0].main, true);
    assert.equal(all.nameHitsTotal, all.nameHits.length);
    const part = (await json('/api/search?q=' + encodeURIComponent('金剛經') + '&folder=' + encodeURIComponent('02-卍續藏'))).data;
    assert.ok(part.nameHits.every(h => !h.main));
  });

  test('首頁、側欄、結果頁都把本經排第一並標「本經」', { skip }, async () => {
    const p = await open('/');
    await p.waitForFunction(() => document.querySelector('#fileTree .tree-item, #fileTree [data-path]'));
    await p.fill('#homeSearchInput', '心经');
    await p.waitForSelector('#homeSearchResults .main-badge');
    assert.match(await p.textContent('#homeSearchResults li:first-child'), /本經T0251/);
    await p.fill('#homeSearchInput', '');
    await p.fill('#fileTreeFilterInput', '心經');
    await p.waitForSelector('#treeMains .tree-main');
    assert.match(await p.textContent('#treeMains'), /T0251/);
    await p.click('#treeMains .tree-main');
    await p.waitForFunction(() => /T0251|心經/.test(document.querySelector('#contentHeader').textContent));
    await p.fill('#fileTreeFilterInput', '');
    await p.waitForSelector('#treeMains', { state: 'detached' });
    await p.goto(base + '/?search=' + encodeURIComponent('金剛經'));
    await p.waitForSelector('.srp-group');
    assert.match(await p.textContent('.srp-group:first-child .srp-gh'), /T0235[\s\S]*本經/);
    assert.deepEqual(p.errors, []);
    await p.context().close();
  });

  test('卷終與「經文資訊」有相關經論，點講記過去、再點本經回來', { skip }, async () => {
    const p = await open('/?file=' + encodeURIComponent(DIAMOND + '.md'), true);
    await p.waitForSelector('#readerFooter .rt-footer');
    assert.deepEqual(await p.$$eval('#readerFooter .rt-label', els => els.map(e => e.firstChild.textContent)), ['講記', '註疏', '異譯、別本']);
    await p.click('details.doc-meta > summary');
    await p.waitForSelector('details.doc-meta .rt-meta .rt-item');
    await p.click('#readerFooter .rt-item:has-text("1996")');
    await p.waitForSelector('#readerFooter .rt-label:has-text("本經")');
    await p.click('#readerFooter .rt-item:has-text("T0235")');
    await p.waitForSelector('#readerFooter .rt-item:has-text("1996")');
    assert.equal(await p.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true);
    assert.deepEqual(p.errors, []);
    await p.context().close();
  });

  test('後台改表：檢查不儲存；儲存後馬上生效、不必重開；空白擋下；回到內建的表不留副本', { skip }, async () => {
    const p = await open('/#admin/sutranames');
    await p.waitForFunction(() => /部經生效/.test((document.getElementById('sutraNamesSummary') || {}).textContent || ''));
    const find = async (q) => (await json('/api/search?q=' + encodeURIComponent(q))).data.nameHits[0];
    assert.equal(await find('靜坐法門'), undefined);
    const mine = TEXT + '\n10-玅境長老/止觀禪修/長老-談靜坐｜靜坐法門\nT9999｜無此經';
    await p.fill('#sutraNamesText', mine);
    await p.click('#sutraNamesCheckBtn');
    await p.waitForSelector('.sn-problem:has-text("T9999")');
    assert.equal(await find('靜坐法門'), undefined);
    await p.click('#sutraNamesSaveBtn');
    await p.waitForFunction(() => /修改過/.test(document.getElementById('sutraNamesState').textContent));
    assert.equal((await find('靜坐法門')).fileName, '長老-談靜坐');
    assert.equal((await json('/api/admin/sutra-names', { text: '  ' })).status, 400);
    await p.click('#sutraNamesResetBtn');
    await p.click('#sutraNamesSaveBtn');
    await p.waitForFunction(() => /內建/.test(document.getElementById('sutraNamesState').textContent));
    assert.equal('sutraNames' in JSON.parse(fs.readFileSync(path.join(tmp, 'data', 'config.json'), 'utf8')).settings, false);
    assert.deepEqual(p.errors.filter(e => !/sandboxed/.test(e)), [], '後台的預覽框本來就不能用 service worker');
    await p.context().close();
  });
});
