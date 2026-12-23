// 2026-12-23：大檔與辭典第一個最深層標題之前的內容（經題、前言）也要進搜尋索引。
// 過去別處有結果時，這一段就搜不到。舊版建的索引更新後要自動補上。
const { test, describe, after } = require('node:test');
const assert = require('node:assert/strict');
const { spawn } = require('child_process');
const fs = require('fs');
const http = require('http');
const os = require('os');
const path = require('path');

const ROOT = path.resolve(__dirname, '..');
const { unitsFromSections, filesWithUnindexedHead } = require('../lib/index-units.js');
const { parseIndex, serializeIndex } = require('../lib/bigram-store.js');

describe('lib/index-units.js', () => {
  const entries = [{ headword: '甲', offset: 50, len: 30, lineStart: 5 }, { headword: '乙', offset: 80, len: 20, lineStart: 9 }];
  test('開頭補成一段，各段首尾相接', () => {
    const u = unitsFromSections({ entries });
    assert.deepEqual(u[0], { entryIndex: -1, headword: '', byteOffset: 0, byteLength: 50, lineStart: 1 });
    assert.deepEqual(u.map(x => x.entryIndex), [-1, 0, 1]);
    for (let i = 1; i < u.length; i++) assert.equal(u[i].byteOffset, u[i - 1].byteOffset + u[i - 1].byteLength);
  });
  test('檔案一開頭就是條目：不多補', () => {
    assert.deepEqual(unitsFromSections({ entries: [{ headword: '甲', offset: 0, len: 9, lineStart: 1 }] }).map(x => x.entryIndex), [0]);
  });
  test('認得舊版索引缺開頭的檔', () => {
    assert.deepEqual(filesWithUnindexedHead([{ fileId: 0, byteOffset: 0 }, { fileId: 1, byteOffset: 50 }, { fileId: 1, byteOffset: 80 }]), [1]);
  });
});

describe('伺服器', () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'mdw-head-'));
  const md = path.join(tmp, 'md'); const dict = path.join(tmp, 'dict'); const data = path.join(tmp, 'data');
  const bin = path.join(data, 'index', 'search-index-cache.bin');
  for (const d of [md, dict, data]) fs.mkdirSync(d);
  fs.writeFileSync(path.join(md, '小經.md'), '# 小經\n\n殊勝序文在此。\n');
  fs.writeFileSync(path.join(md, '大經.md'), '# 大經\n\n此經殊勝序文，開卷即見。\n\n' + Array.from({ length: 400 }, (_, i) => `## 卷${i}\n\n${'如是我聞一時佛在舍衛國。'.repeat(90)}\n`).join('\n'));
  fs.writeFileSync(path.join(dict, '甲辭典.md'), '# 甲辭典\n\n編者凡例說明。\n\n##### 比丘\n\n出家男眾。\n');
  fs.writeFileSync(path.join(dict, '乙辭典.md'), '# 乙辭典\n\n##### 凡例\n\n編者凡例說明之條。\n');
  fs.writeFileSync(path.join(data, 'config.json'), JSON.stringify({ settings: { mdRoot: md, dictionaryEnabled: true, dictionaryPath: dict } }));
  let child = null; let exited = null; let port = 0; let log = '';
  const wait = (ms) => new Promise(r => setTimeout(r, ms));
  const until = async (fn) => { const end = Date.now() + 25000; while (Date.now() < end) { if (await fn()) return true; await wait(100); } return false; };
  const start = async () => {
    log = '';
    const env = Object.assign({}, process.env, { PORT: '0', HOST: '127.0.0.1', MDW_USER_DATA: data });
    delete env.MD_ROOT;
    child = spawn(process.execPath, ['server.js'], { cwd: ROOT, env });
    exited = new Promise(r => child.once('exit', r));
    child.stdout.on('data', d => { log += d; }); child.stderr.resume();
    assert.ok(await until(() => /MDWEBVIEW_READY port=\d+/.test(log)), '伺服器要啟動');
    port = +/MDWEBVIEW_READY port=(\d+)/.exec(log)[1];
  };
  const stop = async () => { if (child && child.exitCode === null) { child.kill('SIGTERM'); await exited; } };
  after(async () => { await stop(); fs.rmSync(tmp, { recursive: true, force: true }); });
  const get = (p) => new Promise((resolve, reject) => {
    http.get({ host: '127.0.0.1', port, path: p, agent: false }, (r) => { let b = ''; r.setEncoding('utf8'); r.on('data', d => { b += d; }); r.on('end', () => resolve(JSON.parse(b))); }).on('error', reject);
  });
  const files = (d) => [...new Set((d.results || []).map(r => r.file))].sort();
  const search = (q) => get('/api/search?variants=0&q=' + encodeURIComponent(q));

  test('大檔開頭與別的經同時有結果：兩部都列出，行號正確', async () => {
    await start();
    assert.ok(await until(() => fs.existsSync(bin + '.stamps.json')), '索引要建好');
    const d = await search('殊勝序文');
    assert.deepEqual(files(d), ['大經.md', '小經.md']);
    assert.equal(d.results.find(r => r.file === '大經.md').line, 3);
  });

  test('辭典開頭與別部辭典同時有結果：兩部都列出；查無結果回空', async () => {
    // 先查一次會觸發辭典索引；索引檔存好後再驗
    await get('/api/dict-search?q=' + encodeURIComponent('比丘'));
    assert.ok(await until(() => fs.existsSync(path.join(data, 'index', 'dict-index-cache.bin'))), '辭典索引要建好');
    const d = await get('/api/dict-search?variants=0&q=' + encodeURIComponent('編者凡例'));
    assert.deepEqual(files(d), ['dict:乙辭典.md', 'dict:甲辭典.md']);
    assert.equal((await get('/api/dict-search?variants=0&q=' + encodeURIComponent('龘龘'))).total, 0);
  });

  test('舊版索引（大檔缺開頭）：啟動後自動補上，不必整個重建', async () => {
    await stop();
    const idx = parseIndex(fs.readFileSync(bin));
    const big = idx.fileMap.get('大經.md');
    const head = idx.units.find(u => u.fileId === big && u.byteOffset === 0);
    head.byteOffset = 10; head.byteLength = 1; // 仿舊版：開頭那一段不在索引裡
    fs.writeFileSync(bin, Buffer.concat(serializeIndex(idx)));
    await start();
    assert.ok(await until(() => /updated incrementally/.test(log)), log.slice(-600));
    assert.doesNotMatch(log, /Starting Full-text Bigram/);
    assert.deepEqual(files(await search('殊勝序文')), ['大經.md', '小經.md']);
    assert.ok(await until(() => filesWithUnindexedHead(parseIndex(fs.readFileSync(bin)) ? parseIndex(fs.readFileSync(bin)).units : [{ fileId: 0, byteOffset: 1 }]).length === 0), '補好的索引要存檔');
  });
});
