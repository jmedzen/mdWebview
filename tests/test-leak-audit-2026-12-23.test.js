// Bug 與記憶體洩漏審計（2026-12-23）修正：
//   #1 檔案傳到一半讀者離開要關檔   #2 預先生成不佔住主執行緒   #3 索引喊停後不再派新檔案
//   #4 斷句前就離開的讀者不再排句子   #5 查無結果不重讀整個經藏   #6 資料夾整個換掉後仍偵測更新
//   另：關機時有人在下載也要正常收尾；取消中的排版不影響 worker
const { test, describe, before, after } = require('node:test');
const assert = require('node:assert/strict');
const { spawn } = require('child_process');
const fs = require('fs');
const http = require('http');
const net = require('net');
const os = require('os');
const path = require('path');

const ROOT = path.resolve(__dirname, '..');
const read = (f) => fs.readFileSync(path.join(ROOT, f), 'utf8');
const wait = (ms) => new Promise(r => setTimeout(r, ms));
const until = async (fn, ms = 5000) => { const end = Date.now() + ms; while (Date.now() < end) { if (await fn()) return true; await wait(20); } return false; };
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'mdw-leak-'));
process.env.MDW_USER_DATA = path.join(tmp, 'data');
process.env.TTS_CACHE_DIR = path.join(tmp, 'tts');
fs.mkdirSync(process.env.MDW_USER_DATA, { recursive: true });
after(async () => {
  await require('../lib/worker-pool.js').terminateWorkerPools(); // 載入 lib 會開 worker，不關行程不會結束
  fs.rmSync(tmp, { recursive: true, force: true });
});

describe('#1 lib/send-file.js', () => {
  const { pipeFile } = require('../lib/send-file.js');
  const big = path.join(tmp, 'big.bin');
  let server; let port; const streams = [];
  before(async () => {
    fs.writeFileSync(big, Buffer.alloc(20 << 20));
    server = http.createServer((q, r) => { r.writeHead(200); streams.push(pipeFile(big, r)); });
    await new Promise(r => server.listen(0, '127.0.0.1', r));
    port = server.address().port;
  });
  after(() => { server.closeAllConnections(); server.close(); });

  test('收到第一段就斷線：讀取串流會關閉', async () => {
    for (let i = 0; i < 5; i++) {
      await new Promise((resolve) => {
        const s = net.connect(port, '127.0.0.1', () => s.write('GET / HTTP/1.1\r\nHost: x\r\n\r\n'));
        s.once('data', () => { s.destroy(); resolve(); });
      });
    }
    assert.equal(streams.length, 5);
    assert.ok(await until(() => streams.every(s => s.closed)), '檔案要全部關閉');
  });

  test('分享圖卡、公告圖片、後台備份都用它', () => {
    assert.match(read('server.js'), /pipeFile\(img\.file, res\)/);
    assert.match(read('lib/share-card-api.js'), /pipeFile\(abs, res\)/);
    assert.match(read('lib/accounts.js'), /pipeFile\(file, res\)/);
    for (const f of ['server.js', 'lib/share-card-api.js', 'lib/accounts.js']) assert.doesNotMatch(read(f), /createReadStream\([^\n]*\)\.pipe\(res\)/, f);
  });
});

describe('#2 #4 朗讀', () => {
  const tts = require('../lib/tts.js');
  const store = require('../lib/tts-store.js');
  const I = tts._internals;
  const vault = path.join(tmp, 'vault');
  const settings = { enabled: true, baseUrl: 'http://127.0.0.1:9', model: 'm', guestGenerate: true, voices: [{ id: 'v1', voice: 'x', name: 'x', rate: 1, enabled: true }], defaultVoice: 'v1' };
  before(() => {
    fs.mkdirSync(vault);
    fs.writeFileSync(path.join(vault, 'a.md'), '# 經\n\n' + Array.from({ length: 300 }, (_, i) => `第${i}句，如是我聞。`).join('\n\n') + '\n');
    require('../lib/config.js').config.settings.tts = settings;
    tts.init({ resolveMdPath: p => ({ root: vault, resolved: path.join(vault, p), relPath: p }) });
    I.setHealth({ ok: true });
    store.open(process.env.TTS_CACHE_DIR);
  });
  after(() => tts.stop());

  test('jobState 只回狀態；沒有這筆回 null', () => {
    const j = store.createJob({ scope: 't', voice: 'v1', pin: false, files: ['a.md'] });
    assert.equal(store.jobState(j.id), 'queued');
    store.updateJob(j.id, { state: 'paused' });
    assert.equal(store.jobState(j.id), 'paused');
    store.deleteJob(j.id);
    assert.equal(store.jobState(j.id), null);
  });

  test('全部已在快取裡的經：處理途中會讓出主執行緒，句數不變', async () => {
    const e = await tts.loadDoc('a.md');
    const s = tts.getSettings();
    const key = I.voiceKey(s, s.voices[0]);
    const playable = e.units.filter(u => u.spoken);
    for (const sha of new Set(playable.map(u => I.blobSha(u.spoken, key)))) {
      const t = store.tmpPath(sha); fs.writeFileSync(t, 'x'.repeat(300));
      store.put(sha, t, { ext: 'm4a', ms: 1000, chars: 5, voice: 'v1', flags: 0 });
    }
    const job = store.createJob({ scope: 't', voice: 'v1', pin: false, files: ['a.md'] });
    // 每看一次時鐘過 1 毫秒，不靠機器快慢；數「逐句查快取」途中事件迴圈轉了幾圈
    const realNow = performance.now; const realGet = store.get; let clock = 0; let turns = 0; let running = true;
    const seen = new Set();
    const tick = () => { turns++; if (running) setImmediate(tick); };
    performance.now = () => (clock += 1);
    store.get = (sha) => { seen.add(turns); return realGet(sha); };
    try { setImmediate(tick); await I.runJobs(); } finally { running = false; performance.now = realNow; store.get = realGet; }
    const done = store.getJob(job.id);
    assert.equal(done.state, 'done');
    assert.equal(done.sentencesDone, playable.length);
    assert.ok(seen.size >= 10, `只讓出 ${seen.size} 次`);
  });

  test('斷句做完前就離開：不排句子，登記也會收回', async () => {
    let handled;
    const server = http.createServer((q, r) => { handled = tts.handle(q, r, '/api/tts/speak', {}); });
    await new Promise(r => server.listen(0, '127.0.0.1', r));
    const file = path.join(vault, 'b.md');
    fs.writeFileSync(file, '# 乙\n\n' + Array.from({ length: 4000 }, (_, i) => `乙第${i}句，一時佛在舍衛國。`).join('\n\n'));
    const body = JSON.stringify({ path: 'b.md', ids: [1, 2, 3], voice: 'v1', listener: 'gone0123456789', gen: 1, priority: 'now' });
    let gone = false;
    server.on('request', (q, r) => r.once('close', () => { gone = true; }));
    await new Promise((resolve) => {
      const q = http.request({ port: server.address().port, host: '127.0.0.1', method: 'POST', path: '/', headers: { 'content-type': 'application/json', 'content-length': Buffer.byteLength(body) } });
      q.on('error', () => {}); q.on('close', resolve);
      q.end(body, () => setTimeout(() => q.destroy(), 5));
    });
    await handled;
    assert.ok(await until(() => gone));
    const L = [...I.listeners.entries()].find(([k]) => k.includes('gone0123456789'));
    if (L) assert.equal(L[1].open, 0, '人走了，登記不能還開著');
    server.closeAllConnections(); server.close();
  });
});

describe('#3 索引喊停', () => {
  test('三處建索引都把停止條件傳給工作執行緒', () => {
    // 主庫的整個重建與增量合併在 lib/index-build.js 的專用執行緒：喊停就整個結束執行緒（test-index-build 實測）
    assert.match(read('server.js'), /buildBigramsInWorkers\(tasks, \{ isAborted: \(\) => buildId !== activeIndexBuildId \}\)/);
    assert.match(read('server.js'), /mergeBigramsInWorker\(job, \(\) => buildId !== activeIndexBuildId\)/);
    assert.match(read('lib/dict-index.js'), /\(\) => buildId !== activeDictIndexBuildId\)/);
  });
});

describe('#5 lib/search-empty.js', () => {
  const { filesWithAllTerms } = require('../lib/search-empty.js');
  // 甲檔兩段（0、1），乙檔一段（2）
  const index = { units: [{ fileId: 0 }, { fileId: 0 }, { fileId: 1 }], fileList: [{ relPath: '甲.md' }, { relPath: '乙.md' }] };
  const run = (map) => filesWithAllTerms(index, Object.keys(map), t => map[t]);
  test('有一個詞整個經藏都沒有：空集合', () => assert.deepEqual([...run({ 如是: [0, 2], 龘龘: [] })], []));
  test('兩個詞在同一檔的不同段落：只留那一檔', () => assert.deepEqual([...run({ 如是: [0, 2], 我聞: [1] })], ['甲.md']));
  test('兩個詞各在不同檔：空集合', () => assert.deepEqual([...run({ 如是: [0], 我聞: [2] })], []));
  test('大檔第一個辭條之前的內容沒進索引：這種檔一定留下來掃', () => {
    const big = { units: [{ fileId: 0, byteOffset: 900 }, { fileId: 0, byteOffset: 1800 }, { fileId: 1, byteOffset: 0 }], fileList: index.fileList };
    assert.deepEqual([...filesWithAllTerms(big, ['龘龘'], () => [])], ['甲.md']);
  });
  test('索引無法判斷的詞略過；全部無法判斷回 null（照舊全掃）', () => {
    assert.deepEqual([...run({ abc: null, 我聞: [2] })], ['乙.md']);
    assert.equal(run({ abc: null }), null);
  });
});

describe('#6 資料夾被整個換掉', () => {
  const { watchTreeRecursive } = require('../lib/tree-watch.js');
  const skip = process.platform !== 'linux' && 'Linux 才走逐目錄監聽';
  const swaps = {
    改名替換: (r) => { fs.renameSync(path.join(r, 'A'), path.join(r, '.old')); fs.renameSync(path.join(r, '.new'), path.join(r, 'A')); },
    刪除再複製: (r) => { fs.rmSync(path.join(r, 'A'), { recursive: true }); fs.cpSync(path.join(r, '.new'), path.join(r, 'A'), { recursive: true }); }
  };
  for (const [name, swap] of Object.entries(swaps)) {
    test(`${name}後，裡面的更新仍收得到，監聽數不變`, { skip }, async () => {
      const root = fs.mkdtempSync(path.join(tmp, 'w-'));
      for (const d of ['A', '.new']) { fs.mkdirSync(path.join(root, d, 's'), { recursive: true }); fs.writeFileSync(path.join(root, d, 's', '1.md'), d); }
      const events = [];
      const w = watchTreeRecursive(root, (t, f) => events.push(f));
      try {
        await wait(50);
        swap(root);
        await wait(300);
        assert.equal(w.size(), 3);
        events.length = 0;
        fs.writeFileSync(path.join(root, 'A', 's', 'new.md'), 'x');
        assert.ok(await until(() => events.includes(path.join('A', 's', 'new.md')), 1500));
      } finally { w.close(); }
    });
  }
});

describe('排版 worker', () => {
  test('排版到一半取消：只有那一次失敗，worker 照常接後面的工作', async () => {
    const pool = require('../lib/worker-pool.js');
    pool.initWorkerPool();
    const ac = new AbortController();
    const slow = pool.renderWithWorker('# 大\n\n' + '如是我聞，**一時**佛在舍衛國。\n\n'.repeat(20000), 'a.md', 0, ac.signal);
    setImmediate(() => ac.abort());
    await assert.rejects(slow, /cancelled/);
    const all = await Promise.all(Array.from({ length: 8 }, (_, i) => pool.renderWithWorker(`# 經${i}`, 'b.md', 0)));
    all.forEach((h, i) => assert.ok(h.includes('經' + i)));
  });
});

describe('關機', () => {
  test('有人下載到一半：切斷連線、正常收尾（結束碼 0），不等到強制結束', { skip: process.platform === 'win32' }, async () => {
    const dir = path.join(tmp, 'srv'); const md = path.join(dir, 'md');
    fs.mkdirSync(md, { recursive: true });
    fs.writeFileSync(path.join(md, '甲.md'), '# 甲\n\n如是我聞。\n');
    fs.writeFileSync(path.join(md, 'big.png'), Buffer.alloc(30 << 20));
    const child = spawn(process.execPath, ['server.js'], { cwd: ROOT, env: Object.assign({}, process.env, { PORT: '0', HOST: '127.0.0.1', MD_ROOT: md, MDW_USER_DATA: path.join(dir, 'data'), USERS_DB_PATH: path.join(dir, 'users.db') }) });
    const exited = new Promise(r => child.once('exit', (code) => r(code)));
    try {
      let out = ''; child.stdout.on('data', d => { out += d; }); child.stderr.resume();
      assert.ok(await until(() => /MDWEBVIEW_READY port=\d+/.test(out), 30000), '伺服器要啟動');
      const s = net.connect(+/MDWEBVIEW_READY port=(\d+)/.exec(out)[1], '127.0.0.1');
      s.on('error', () => {});
      s.write('GET /api/media?path=big.png HTTP/1.1\r\nHost: x\r\n\r\n');
      await new Promise(r => s.once('data', () => { s.pause(); r(); }));
      child.kill('SIGTERM');
      assert.equal(await exited, 0);
      s.destroy();
    } finally { if (child.exitCode === null) { child.kill('SIGKILL'); await exited; } }
  });
});
