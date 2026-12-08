// 記憶體洩漏審計（2026-12）修正：
//   #1 經庫／字典資料夾監聽：Linux 上每個目錄只掛一個監聽，改資料夾時間戳、權限不會整棵子樹重複疊加
//   #2 科判快取：最多留 KEPAN_CACHE_MAX 個資料夾（LRU）
//   #3 離線下載中斷留下的音檔：寫入前先記「下載到一半」，App 開啟後閒置時刪掉沒有任何紀錄用到的音檔
const { test, describe, after } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');

const ROOT = path.resolve(__dirname, '..');
const read = (f) => fs.readFileSync(path.join(ROOT, f), 'utf8');
const wait = (ms) => new Promise(r => setTimeout(r, ms));

describe('#1 資料夾監聽不重複疊加', () => {
  const { watchTreeRecursive } = require('../lib/tree-watch.js');
  const linux = process.platform === 'linux';

  test('server.js 與字典監聽都用 lib/tree-watch.js', () => {
    const server = read('server.js');
    assert.match(server, /const treeWatch = require\('\.\/lib\/tree-watch'\);/);
    assert.match(server, /return treeWatch\.watchTreeRecursive\(rootDir, onEvent, \{ logger: Logger \}\);/);
    assert.doesNotMatch(server, /function attachWatchers/);
    assert.match(read('lib/dict-index.js'), /dictWatcher = watchTreeRecursive\(root,/);
  });

  test('改資料夾時間戳幾輪後，監聽數仍等於資料夾數；改名、刪除會拿掉舊的', { skip: !linux && 'Linux 才走逐目錄監聽' }, async () => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'mdw-watch-'));
    after(() => fs.rmSync(root, { recursive: true, force: true }));
    for (let i = 0; i < 6; i++) {
      fs.mkdirSync(path.join(root, 's' + i));
      for (let j = 0; j < 3; j++) fs.mkdirSync(path.join(root, 's' + i, 'j' + j));
    }
    fs.mkdirSync(path.join(root, '.hidden'));
    const events = [];
    const w = watchTreeRecursive(root, (type, rel) => events.push(rel));
    try {
      assert.equal(w.size(), 1 + 6 + 6 * 3, '隱藏資料夾不監聽');
      for (let round = 0; round < 3; round++) {
        const t = new Date(Date.now() + round * 1000);
        for (let i = 0; i < 6; i++) fs.utimesSync(path.join(root, 's' + i), t, t);
        await wait(250);
        assert.equal(w.size(), 25, `第 ${round + 1} 輪後不該多掛`);
      }
      fs.mkdirSync(path.join(root, 'new'));
      await wait(200);
      fs.mkdirSync(path.join(root, 'new', 'deep'));
      await wait(250);
      assert.equal(w.size(), 27, '新資料夾與它的子資料夾都要監聽');

      fs.renameSync(path.join(root, 's0'), path.join(root, 'moved'));
      await wait(300);
      assert.ok(!w.dirs().some(d => d.includes(path.sep + 's0')), '改名前的路徑不再留著');
      assert.ok(w.dirs().includes(path.join(root, 'moved', 'j0')));
      assert.equal(w.size(), 27);

      fs.rmSync(path.join(root, 's1'), { recursive: true });
      await wait(300);
      assert.equal(w.size(), 23, '刪掉的資料夾（含子資料夾）不再留著');

      events.length = 0;
      fs.writeFileSync(path.join(root, 's2', 'a.md'), 'x');
      await wait(200);
      assert.ok(events.includes(path.join('s2', 'a.md')), '事件路徑相對於根目錄');
    } finally {
      w.close();
    }
    assert.equal(w.size(), 0);
  });
});

describe('#2 科判快取有上限', () => {
  const K = require('../lib/kepan.js');
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'mdw-kepan-lru-'));
  after(() => { fs.rmSync(tmp, { recursive: true, force: true }); K.clearKepanCache(); });
  const cn = ['', '一', '二', '三', '四', '五', '六', '七', '八', '九', '十'];
  const body = (r) => {
    let o = `## 甲一、${r}總說\n\n文。\n\n`;
    for (let i = 1; i <= 10; i++) {
      o += `### 乙${cn[i]}、${r}第${cn[i]}段\n\n文。\n\n`;
      for (let j = 1; j <= 3; j++) o += `#### 丙${cn[j]}、${r}第${cn[i]}段之${cn[j]}\n\n文。\n\n`;
    }
    return o;
  };

  test('超過上限只留最近用過的資料夾', async () => {
    K.clearKepanCache();
    const n = K.KEPAN_CACHE_MAX + 5;
    for (let i = 0; i < n; i++) {
      const d = path.join(tmp, '經' + i);
      fs.mkdirSync(d);
      for (const r of ['A', 'B']) fs.writeFileSync(path.join(d, `講記${r}.md`), `---\ntitle: "講記${r}"\nround: "${r}"\n---\n` + body(r));
    }
    const first = await K.getKepanForFile(tmp, '經0/講記A.md');
    assert.ok(first && first.nodes && first.nodes.length > 0, '測試資料要建得出科判樹');
    for (let i = 1; i < n; i++) {
      await K.getKepanForFile(tmp, `經${i}/講記A.md`);
      if (i % 50 === 0) await K.getKepanForFile(tmp, '經0/講記A.md'); // 常用的不被擠掉
    }
    assert.equal(K.kepanCacheSize(), K.KEPAN_CACHE_MAX);
    const again = await K.getKepanForFile(tmp, '經0/講記A.md');
    assert.equal(again, first, '最近用過的資料夾仍在快取（同一個物件）');
  });
});

describe('#3 離線快取的孤兒音檔', () => {
  const src = read('tts-player.js');
  const between = (a, b) => { const i = src.indexOf(a); const j = src.indexOf(b, i); assert.ok(i >= 0 && j > i, a); return src.slice(i, j); };

  test('整篇與段落下載：先記「下載到一半」，再寫進離線快取', () => {
    const whole = between('async function ttsDownloadOffline', 'async function ttsEnsureFor');
    assert.ok(whole.indexOf('ttsPartialAdd(ttsOfflineKey(path, v.id)') < whole.indexOf('await cache.put(url, res)'));
    assert.match(whole, /else ttsPartialDrop\(ttsOfflineKey\(path, v\.id\)\);/);
    const pass = between('async function ttsPassageDownload', 'async function ttsSavePassageDoc');
    assert.ok(pass.indexOf("ttsPartialAdd('p:' + rec.id") < pass.indexOf('await cache.put(url, res)'));
    assert.match(pass, /if \(p && ok\) ttsPartialDrop\('p:' \+ rec\.id\);/);
  });

  test('登出清除也清掉「下載到一半」的紀錄；App 開啟後閒置時掃一次', () => {
    assert.match(read('app.js'), /TTS_OFFLINE_PARTIAL: 'mdWebview-tts-offline-partial'/);
    assert.match(between('async function ttsClearAllOffline', 'async function ttsRemovePassage'), /storage\.remove\(STORAGE_KEYS\.TTS_OFFLINE_PARTIAL\)/);
    assert.match(between('function setupOfflinePassages', 'function syncTtsSettings'), /ttsSweepOfflineOrphans\(\)/);
  });

  // 把 ttsOfflineInUse 到 ttsSweepOfflineOrphans 這一段拿出來，配假的 storage／Cache Storage 實際跑。
  function loadSweep({ whole = {}, passages = [], partial = {}, cacheKeys = [], busy = false }) {
    const block = src.slice(src.indexOf('  function ttsOfflineInUse'), src.indexOf('  /** 段落在這台裝置實際多佔的空間'));
    const store = { 'k-partial': JSON.stringify(partial) };
    const storage = {
      getJson: (k, d) => (store[k] ? JSON.parse(store[k]) : d),
      setJson: (k, v) => { store[k] = JSON.stringify(v); }
    };
    const keys = new Set(cacheKeys);
    const cache = { keys: async () => [...keys].map(u => ({ url: 'https://x' + u })), delete: async (r) => keys.delete(new URL(r.url).pathname) };
    const window = { caches: { open: async () => cache } };
    const fn = new Function('storage', 'STORAGE_KEYS', 'ttsOfflineMap', 'ttsPassages', 'ttsRt', 'passRt', 'window', 'caches', 'TTS_OFFLINE_CACHE', 'log',
      block + '\nreturn { ttsSweepOfflineOrphans, ttsOfflineInUse, ttsPartialMap };');
    const api = fn(storage, { TTS_OFFLINE_PARTIAL: 'k-partial' }, () => whole, () => passages,
      { offlineBusy: busy }, { busy: new Map() }, window, window.caches, 'c', { info() {} });
    return { api, keys, store };
  }

  test('只刪沒有任何紀錄用到的音檔；7 天內下載到一半的留著，過期的連紀錄一起清', async () => {
    const day = 24 * 3600 * 1000;
    const { api, keys, store } = loadSweep({
      whole: { 'v|a.md': { shas: ['w1', 'w2'] } },
      passages: [{ id: 'p1', path: 'b.md', shas: ['p1a'] }],
      partial: { 'v|c.md': { shas: ['half'], at: Date.now() - day }, 'v|d.md': { shas: ['old'], at: Date.now() - 8 * day } },
      cacheKeys: ['/api/tts/audio/w1', '/api/tts/audio/w2', '/api/tts/audio/p1a', '/api/tts/audio/half', '/api/tts/audio/old', '/api/tts/audio/orphan', '/offline/tts-doc?path=a.md']
    });
    const n = await api.ttsSweepOfflineOrphans();
    assert.equal(n, 2);
    assert.deepEqual([...keys].sort(), ['/api/tts/audio/half', '/api/tts/audio/p1a', '/api/tts/audio/w1', '/api/tts/audio/w2', '/offline/tts-doc?path=a.md']);
    assert.deepEqual(Object.keys(JSON.parse(store['k-partial'])), ['v|c.md'], '過期的下載到一半紀錄被拿掉');
  });

  test('這個分頁正在下載時不掃', async () => {
    const { api, keys } = loadSweep({ busy: true, cacheKeys: ['/api/tts/audio/orphan'] });
    assert.equal(await api.ttsSweepOfflineOrphans(), 0);
    assert.equal(keys.size, 1);
  });
});
