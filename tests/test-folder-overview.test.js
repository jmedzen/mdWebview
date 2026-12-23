/**
 * 資料夾總覽（lib/folder-overview.js、lib/folder-card.js、server.js /D 與 /api/file-brief、app.js §17e）：
 *   1. 手作總目錄的檔名判斷（經名本身含「目錄」的不算）
 *   2. 檔名拆編號與經名
 *   3. 預覽摘要：譯者優先、卷數、標題行號含 frontmatter
 *   4. 資料夾短碼 /D<14 碼> 反查
 *   5. 前端契約：app.js 的 folderIndexName／folderParseName 與 lib 逐字相同；檔案樹 SVG 總覽鈕
 *   6. 伺服器：/D 轉址、/?dir= 的 og 標籤、/api/file-brief 擋路徑穿越
 */
const { test, describe, after } = require('node:test');
const { readFrontendSrc } = require('./helpers/frontend-src');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const http = require('http');
const { spawn } = require('child_process');

const fo = require('../lib/folder-overview.js');
const ROOT = path.resolve(__dirname, '..');
const APP = readFrontendSrc();

describe('isIndexName：手作總目錄', () => {
  test('是總目錄', () => {
    for (const n of ['0法華經_總目錄', '智禪攝論_總目錄.md', '《解深密經》0目錄', '唯識二十論00筆記目錄', '藏要目錄', '瑜論講記總目錄', '智道法師-真實義品-0目錄']) {
      assert.equal(fo.isIndexName(n), true, n);
    }
  });
  test('經名含「目錄」的不是', () => {
    for (const n of ['T2171《青龍寺求法目錄》', 'B0194《中華大藏經總目錄》', '001. 《空海大師全集》《御請來目錄》', 'T0001《長阿含經》', '', '目錄說明.txt']) {
      assert.equal(fo.isIndexName(n), false, n);
    }
  });
});

describe('parseName', () => {
  test('藏經編號＋書名號', () => {
    assert.deepEqual(fo.parseName('T0001《長阿含經》.md'), { code: 'T0001', title: '長阿含經' });
    assert.deepEqual(fo.parseName('X1582《宗門拈古彙集》卷上'), { code: 'X1582', title: '宗門拈古彙集卷上' });
  });
  test('數字編號與無編號', () => {
    assert.deepEqual(fo.parseName('057 三自性論'), { code: '057', title: '三自性論' });
    assert.deepEqual(fo.parseName('001. 導論'), { code: '001', title: '導論' });
    assert.deepEqual(fo.parseName('心經講記'), { code: '', title: '心經講記' });
  });
});

describe('parseBrief', () => {
  const md = [
    '---', 'title: x', '---',
    '# T0262《妙法蓮華經》', '',
    '妙法蓮華經弘傳序', '', '後秦釋僧肇述', '',
    '姚秦三藏法師鳩摩羅什譯', '',
    '## 妙法蓮華經卷第一', '',
    '如是我聞：一時佛住王舍城耆闍崛山中，與大比丘眾萬二千人俱，皆是阿羅漢。', '',
    '### 序品第一', '',
    '## 妙法蓮華經卷第二', '',
  ].join('\n');
  const b = fo.parseBrief(md);
  test('譯者優先於序文作者', () => assert.equal(b.byline, '姚秦三藏法師鳩摩羅什譯'));
  test('卷數與標題（略過檔名 H1）', () => {
    assert.equal(b.juan, 2);
    assert.equal(b.headingCount, 3);
    assert.equal(b.headings[0].t, '妙法蓮華經卷第一');
  });
  test('標題行號對到原檔（含 frontmatter）', () => {
    const lines = md.split('\n');
    for (const h of b.headings) assert.ok(lines[h.line - 1].includes(h.t), `${h.t} @ ${h.line}`);
  });
  test('開頭一段', () => assert.match(b.excerpt, /^如是我聞/));
  test('frontmatter author 最優先', () => {
    assert.equal(fo.parseBrief('---\nauthor: 玅境長老\n---\n# x\n\n某某譯\n').byline, '玅境長老');
  });
});

describe('資料夾短碼', () => {
  const files = [
    { relPath: '01-大正藏/01阿含部類/T0001《長阿含經》.md' },
    { relPath: '01-大正藏/02本緣部類/T0152《六度集經》.md' },
  ];
  test('每一層上層資料夾都能反查', () => {
    for (const d of ['01-大正藏', '01-大正藏/01阿含部類', '01-大正藏/02本緣部類']) {
      assert.equal(fo.resolveDir(files, fo.dirCode(d)), d);
    }
    assert.equal(fo.resolveDir(files, '00000000000000'), null);
  });
  test('parseDirPath', () => {
    assert.deepEqual(fo.parseDirPath('/D0CC8F84595A4C9'), { code: '0cc8f84595a4c9' });
    assert.equal(fo.parseDirPath('/F0cc8f84595a4c9'), null);
    assert.equal(fo.parseDirPath('/D123'), null);
  });
  test('尾斜線不影響', () => assert.equal(fo.dirCode('a/b/'), fo.dirCode('a/b')));
});

describe('前端契約', () => {
  const fnSrc = (src, name) => {
    const m = new RegExp(`function ${name}\\(name\\) \\{[\\s\\S]*?\\n {0,2}\\}`).exec(src);
    assert.ok(m, name);
    return m[0].replace(/^function \w+/, 'function f').split('\n').map(l => l.trim()).filter(l => l && !l.startsWith('//')).join('\n').replace(/\s*\/\/.*$/gm, '');
  };
  const LIB = fs.readFileSync(path.join(ROOT, 'lib/folder-overview.js'), 'utf8');
  test('folderIndexName 與 isIndexName 逐字相同', () => {
    assert.equal(fnSrc(APP, 'folderIndexName'), fnSrc(LIB, 'isIndexName'));
  });
  test('folderParseName 與 parseName 逐字相同', () => {
    assert.equal(fnSrc(APP, 'folderParseName'), fnSrc(LIB, 'parseName'));
  });
  test('檔案樹資料夾列是 SVG 總覽鈕（保留 title／aria-label），不是檔案數或 emoji', () => {
    assert.match(APP, /class="tree-overview-btn"[^>]*title="總覽"[^>]*aria-label="打開「\$\{escHtml\(node\.name\)\}」資料夾總覽"><svg class="tree-overview-icon" viewBox="0 0 16 16" fill="none" stroke="currentColor"[^>]*aria-hidden="true" focusable="false">[^`]*?<\/svg><\/button>/);
    assert.doesNotMatch(APP, /tree-overview-emoji|🗂️<\/span>/, 'emoji 已換成 SVG');
    assert.doesNotMatch(APP, />總覽 ›<\/button>/, '舊的「總覽 ›」文字不應再出現');
    // 點擊範圍：::after 往外擴，觸控約 44px
    const CSS = fs.readFileSync(path.join(ROOT, 'style.css'), 'utf8');
    assert.match(CSS, /\.tree-overview-btn::after \{ content: ""; position: absolute; inset: -12px -6px; \}/);
    assert.doesNotMatch(APP, /class="tree-file-count"/);
  });
  test('總覽鈕平常跟側欄分頁同配色（淡字透明底），滑過／聚焦用全站 B+ 淡底（不再整顆反白）', () => {
    const CSS = fs.readFileSync(path.join(ROOT, 'style.css'), 'utf8');
    const rest = CSS.match(/\n\.tree-overview-btn \{([^}]*)\}/);
    assert.ok(rest, '找不到 .tree-overview-btn 規則');
    assert.match(rest[1], /color:\s*var\(--text-muted\)/);
    assert.match(rest[1], /background:\s*transparent/);
    assert.doesNotMatch(rest[1], /var\(--accent\)/, '平常不可用強調色');
    assert.doesNotMatch(CSS, /\.tree-overview-btn:(?:hover|focus-visible)[^{]*\{[^}]*background: var\(--accent\)/);
    assert.match(CSS, /\.tree-overview-btn:focus-visible \{ background-color: var\(--btn-hover-bg\); color: var\(--btn-hover-text\); \}/);
    assert.match(CSS, /\[data-theme="zen"\] \.tree-overview-btn \{ color: var\(--text-secondary\); \}/, 'zen 的淡字不到 AA，要改次要字色');
  });
  test('/?dir= 路由、清單是 listbox', () => {
    assert.match(APP, /searchParams\.has\('dir'\)/);
    assert.match(APP, /id="folderList"[^>]*role="listbox"|role="listbox"[^>]*id="folderList"/);
    const html = fs.readFileSync(path.join(ROOT, 'index.html'), 'utf8');
    assert.match(html, /id="folderView"/);
  });
});

describe('伺服器路由', () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'mdw-folder-'));
  const md = path.join(tmp, 'md');
  fs.mkdirSync(path.join(md, '01-大正藏/01阿含部類'), { recursive: true });
  fs.writeFileSync(path.join(md, '01-大正藏/01阿含部類/T0001《長阿含經》.md'), '# T0001《長阿含經》\n\n後秦弘始年佛陀耶舍共竺佛念譯\n\n## 長阿含經卷第一\n\n如是我聞：一時佛在舍衛國祇樹花林窟，與大比丘眾千二百五十人俱。\n');
  fs.writeFileSync(path.join(md, '01-大正藏/01阿含部類/T0002《七佛經》.md'), '# T0002《七佛經》\n\n經文。\n');
  fs.writeFileSync(path.join(tmp, 'config.json'), JSON.stringify({ settings: {} }));

  let child, port;
  const start = () => new Promise((resolve, reject) => {
    child = spawn(process.execPath, ['server.js'], {
      cwd: ROOT,
      env: Object.assign({}, process.env, {
        PORT: '0', HOST: '127.0.0.1', MD_ROOT: md, CONFIG_PATH: path.join(tmp, 'config.json'),
        MDW_USER_DATA: path.join(tmp, 'data'), USERS_DB_PATH: path.join(tmp, 'users.db'),
      }),
    });
    let buf = '';
    child.stdout.on('data', c => { buf += c; const m = /MDWEBVIEW_READY port=(\d+)/.exec(buf); if (m && !port) { port = +m[1]; resolve(); } });
    child.stderr.on('data', () => {});
    child.on('exit', code => { if (!port) reject(new Error(`server exited (${code}): ${buf.slice(-400)}`)); });
    setTimeout(() => reject(new Error('server not ready')), 30000).unref();
  });
  const get = (p, headers = {}) => new Promise((resolve, reject) => {
    http.get({ host: '127.0.0.1', port, path: encodeURI(p), headers }, res => {
      let body = ''; res.setEncoding('utf8'); res.on('data', d => { body += d; });
      res.on('end', () => resolve({ status: res.statusCode, headers: res.headers, body }));
    }).on('error', reject);
  });
  // 先等伺服器結束再刪資料夾：反過來時伺服器還在寫檔，刪除失敗，伺服器也沒人關，整套測試會卡住
  after(async () => {
    if (child && child.exitCode === null) {
      const gone = new Promise((r) => child.once('exit', r));
      child.kill('SIGTERM');
      await gone;
    }
    fs.rmSync(tmp, { recursive: true, force: true });
  });

  test('/D<碼> 轉到 /?dir=', async () => {
    await start();
    const r = await get('/D' + fo.dirCode('01-大正藏/01阿含部類'));
    assert.equal(r.status, 302);
    assert.equal(decodeURIComponent(r.headers.location), '/?dir=01-大正藏/01阿含部類');
    const miss = await get('/D00000000000000'); // 找不到就回首頁（和 /F 一樣）
    assert.equal(miss.headers.location, '/');
  });
  test('/?dir= 的連結預覽標題', async () => {
    const r = await get('/?dir=01-大正藏/01阿含部類');
    assert.equal(r.status, 200);
    assert.match(r.body, /<meta property="og:title" content="阿含部類（共 2 部）/);
  });
  test('/?dir= 有自己的 canonical 與 <title>（不被當成首頁的重複頁）', async () => {
    const r = await get('/?dir=01-大正藏/01阿含部類');
    const enc = encodeURIComponent('01-大正藏/01阿含部類');
    assert.match(r.body, new RegExp(`<link rel="canonical" href="[^"]*/\\?dir=${enc}">`));
    assert.match(r.body, /<title>阿含部類（共 2 部）/);
  });
  test('/?dir= 給爬蟲的頁面直接帶子資料夾與經目連結，一般讀者不帶', async () => {
    const UA = { 'User-Agent': 'Mozilla/5.0 (compatible; Googlebot/2.1; +http://www.google.com/bot.html)' };
    const top = await get('/?dir=01-大正藏', UA);
    assert.ok(top.body.includes('class="crawler-folder-content"'), '爬蟲應拿到伺服器產生的清單');
    assert.ok(top.body.includes(`/?dir=${encodeURIComponent('01-大正藏/01阿含部類')}"`), '子資料夾連到 /?dir=');
    const leaf = await get('/?dir=01-大正藏/01阿含部類', UA);
    assert.ok(leaf.body.includes(`/?file=${encodeURIComponent('01-大正藏/01阿含部類/T0001《長阿含經》.md')}"`), '經目連到 /?file=');
    assert.ok(leaf.body.includes(`/?dir=${encodeURIComponent('01-大正藏')}"`), '麵包屑連回上層');
    const human = await get('/?dir=01-大正藏/01阿含部類');
    assert.ok(!human.body.includes('crawler-folder-content'), '一般讀者照常由前端畫總覽');
  });
  test('sitemap.xml 列出各層資料夾總覽 /?dir=', async () => {
    const r = await get('/sitemap.xml');
    assert.equal(r.status, 200);
    for (const d of ['01-大正藏', '01-大正藏/01阿含部類']) {
      assert.ok(r.body.includes(`/?dir=${encodeURIComponent(d)}</loc>`), d);
    }
    const n = (r.body.match(/\/\?dir=01-%E5%A4%A7%E6%AD%A3%E8%97%8F<\/loc>/g) || []).length;
    assert.equal(n, 1, '同一個資料夾只列一次');
  });
  test('/api/file-brief 回摘要、擋路徑穿越', async () => {
    const r = await get('/api/file-brief?path=01-大正藏/01阿含部類/T0001《長阿含經》.md');
    assert.equal(r.status, 200);
    const j = JSON.parse(r.body);
    assert.equal(j.byline, '後秦弘始年佛陀耶舍共竺佛念譯');
    assert.equal(j.juan, 1);
    const bad = await get('/api/file-brief?path=../config.json');
    assert.ok(bad.status >= 400, String(bad.status));
  });
});
