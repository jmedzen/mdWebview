/**
 * 公告說明文章：存放位置（不可在經論資料庫裡）、讀寫、公告連結、Markdown 安全、前後端接線。
 */
const { test, describe, before, after } = require('node:test');
const { readFrontendSrc } = require('./helpers/frontend-src');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');

const ROOT_DIR = path.resolve(__dirname, '..');
const arts = require('../lib/announcement-articles');
const adminAnnounce = require('../admin-announce.js');
const read = (f) => fs.readFileSync(path.join(ROOT_DIR, f), 'utf8');

let tmp;
let settings;
before(() => {
  tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'mdw-ann-'));
  settings = { mdRoot: path.join(tmp, 'md'), dictionaryPath: path.join(tmp, 'dicts') };
  fs.mkdirSync(settings.mdRoot);
  process.env.ANNOUNCEMENT_ARTICLE_DIR = path.join(tmp, 'announcement-articles');
  arts.init(() => settings);
});
after(() => {
  delete process.env.ANNOUNCEMENT_ARTICLE_DIR;
  fs.rmSync(tmp, { recursive: true, force: true });
});

describe('存放位置', () => {
  test('預設在 config.json 旁的 articles/；相對路徑以 config.json 資料夾為準', () => {
    const base = path.dirname(path.resolve(require('../lib/constants').CONFIG_PATH));
    assert.equal(arts.articlesDir({}), path.join(base, 'articles'));
    assert.equal(arts.articlesDir({ ANNOUNCEMENT_ARTICLE_DIR: 'x/y' }), path.join(base, 'x/y'));
    assert.equal(arts.articlesDir({ ANNOUNCEMENT_ARTICLE_DIR: '/abs/dir' }), '/abs/dir');
  });

  test('落在經論資料庫或辭典目錄裡（或把它們包進來）一律拒絕', () => {
    const s = { mdRoot: '/data/md', dictionaryPath: '/data/dicts' };
    assert.match(arts.conflictReason('/data/md/公告', s), /經論資料庫/);
    assert.match(arts.conflictReason('/data/md', s), /經論資料庫/);
    assert.match(arts.conflictReason('/data/dicts/a', s), /辭典/);
    assert.match(arts.conflictReason('/data', s), /不能包含/);
    assert.equal(arts.conflictReason('/data/announcement-articles', s), '');
    assert.equal(arts.conflictReason('/data/md-notes', s), '', '名字開頭相同但不在裡面的資料夾可以');
  });

  test('資料夾在 mdRoot 裡時，儲存會被擋下、也不讀取', () => {
    const prev = process.env.ANNOUNCEMENT_ARTICLE_DIR;
    process.env.ANNOUNCEMENT_ARTICLE_DIR = path.join(settings.mdRoot, '公告');
    try {
      assert.throws(() => arts.save({ title: 'x', body: 'y' }), (e) => e.status === 409);
      assert.equal(fs.existsSync(path.join(settings.mdRoot, '公告')), false, '不可在經論資料庫建資料夾');
      assert.ok(arts.dirInfo().error);
    } finally {
      process.env.ANNOUNCEMENT_ARTICLE_DIR = prev;
      arts.scan(true);
    }
  });

  test('Docker 與 git：資料夾在 ./data 掛載點內、不進版控與映像', () => {
    assert.match(read(".gitignore"), /^\/articles\/$/m);
    assert.match(read(".dockerignore"), /^articles$/m);
    assert.match(read('docker-compose.yml'), /CONFIG_PATH=\/data\/config\.json/);
    // 從主機放進來的文章／圖片，啟動時交給 node，後台才能儲存
    assert.match(read('docker-entrypoint.sh'), /ARTICLES="\$\{ANNOUNCEMENT_ARTICLE_DIR:-articles\}"[\s\S]*chown -R node:node "\$ARTICLES"/);
  });
});

describe('讀寫與公告連結', () => {
  test('新增 → 存成 <id>.md（frontmatter + 正文），讀得回來', () => {
    const a = arts.save({ title: '新功能：選段離線朗讀', announcement: '* 新增選段離線朗讀', body: '## 怎麼用\n\n1. 選一段經文' });
    assert.match(a.id, /^\d{8}-[0-9a-f]{4}$/);
    const file = path.join(process.env.ANNOUNCEMENT_ARTICLE_DIR, `${a.id}.md`);
    const raw = fs.readFileSync(file, 'utf8');
    assert.match(raw, /^---\ntitle: 新功能：選段離線朗讀\nannouncement: 新增選段離線朗讀\ndraft: false\n/);
    assert.match(raw, /## 怎麼用/);
    const got = arts.get(a.id);
    assert.equal(got.announcement, '新增選段離線朗讀', '行首項目符號去掉');
    assert.equal(got.body.trim(), '## 怎麼用\n\n1. 選一段經文');
  });

  test('linksFor：公告的每一行對到文章；草稿不算；同一行取最新', async () => {
    const msg = '- 新增選段離線朗讀\n- 首頁改版\n沒有說明的一則';
    let links = arts.linksFor(msg);
    assert.deepEqual(Object.keys(links), ['新增選段離線朗讀']);
    const d = arts.save({ title: '首頁改版說明', announcement: '首頁改版', body: 'x', draft: true });
    assert.equal(arts.linksFor(msg)['首頁改版'], undefined, '草稿不連');
    await new Promise(r => setTimeout(r, 5));
    arts.save({ id: d.id, title: '首頁改版說明', announcement: '首頁改版', body: 'x', draft: false });
    links = arts.linksFor(msg);
    assert.equal(links['首頁改版'].id, d.id);
    assert.equal(links['首頁改版'].title, '首頁改版說明');
    assert.equal(arts.publicList().length, 2);
  });

  test('修改保留 createdAt；標題必填；代號格式受限', () => {
    const a = arts.save({ title: '甲', body: '' });
    const b = arts.save({ id: a.id, title: '乙', body: '' });
    assert.equal(b.createdAt, a.createdAt);
    assert.equal(b.title, '乙');
    assert.throws(() => arts.save({ title: '  ', body: '' }), (e) => e.status === 400);
    assert.throws(() => arts.save({ id: '../x', title: 'x' }), (e) => e.code === 'BAD_ID');
  });

  test('刪除 = 改名成點開頭的檔案保留，不再出現在清單', () => {
    const a = arts.save({ title: '要刪的', body: '' });
    assert.ok(arts.remove(a.id));
    assert.equal(arts.get(a.id), null);
    const left = fs.readdirSync(process.env.ANNOUNCEMENT_ARTICLE_DIR).filter(n => n.startsWith(`.deleted-${a.id}-`));
    assert.equal(left.length, 1);
    assert.equal(arts.remove(a.id), false);
  });

  test('標題開頭結尾是引號也能原樣存回來', () => {
    const a = arts.save({ title: '「新版」說明', announcement: '"引號"開頭', body: '' });
    assert.equal(arts.get(a.id).title, '「新版」說明');
    assert.equal(arts.get(a.id).announcement, '"引號"開頭');
  });
});

describe('Markdown 轉 HTML 的安全性', () => {
  test('原始 HTML 當文字、javascript:/data: 連結去掉、站外連結開新分頁', () => {
    const html = arts.renderHtml('<script>alert(1)</script>\n\n<img src=x onerror=alert(1)>\n\n[a](javascript:alert(1)) [b](https://example.com) [c](/?file=a.md)\n\n![x](data:text/html,1)');
    assert.ok(!/<script/i.test(html));
    assert.ok(!/<img src=x/i.test(html));
    assert.ok(!/javascript:/i.test(html));
    assert.ok(!/data:text/i.test(html));
    assert.match(html, /<a target="_blank" rel="noopener noreferrer" href="https:\/\/example\.com">b<\/a>/);
    assert.match(html, /<a href="\/\?file=a\.md">c<\/a>/);
  });
});

describe('前後端比對規則一致', () => {
  test('admin-announce.js 的 normLine 和伺服器相同', () => {
    for (const s of ['* 甲', '- 乙  丙', '• 丁', '1. 戊', '2、己', '  庚  ', '3) 辛']) {
      assert.equal(adminAnnounce.normLine(s), arts.normLine(s), s);
    }
  });
});

describe('接線', () => {
  const server = read('server.js');
  const app = readFrontendSrc();
  const html = read('index.html');
  test('伺服器：讀者 API、後台 API（要管理員＋同源）、首頁公告附上 links', () => {
    assert.match(server, /pathname === '\/api\/announcement-articles' \|\| pathname\.startsWith\('\/api\/announcement-articles\/'\)/);
    const h = server.slice(server.indexOf('async function handleAdminAnnouncementArticles'));
    assert.ok(h.indexOf('requireAdmin(req, res, sendJSON)') > 0 && h.indexOf('lenientSameOrigin') > 0);
    assert.match(server, /links: announceArticles\.linksFor\(config\.settings\.announcementMessage\)/);
    assert.match(read('lib/static-cache.js'), /links: announcementLinks\(config\.settings\.announcementMessage\)/);
  });
  test('讀者：有說明的公告變成按鈕、點了打開說明視窗、?news= 分享連結', () => {
    assert.match(app, /btn\.className = 'home-notice-link'/);
    assert.match(app, /openAnnouncementArticle\(b\.dataset\.article\)/);
    assert.match(app, /searchParams\.get\('news'\)/);
    assert.match(html, /id="annArticleOverlay"[^>]*role="dialog"[^>]*aria-modal="true"/);
    assert.ok(app.includes("'annArticleOverlay'"), '要加進焦點圈住的 MODAL_IDS');
  });
  test('後台：卡片在「首頁頁尾與公告」頁，欄位不進全頁儲存列', () => {
    assert.match(html, /data-page="homepage"[^>]*data-cards="[^"]*announcearticles/);
    for (const id of ['annAdminTitle', 'annAdminLink', 'annAdminBody', 'annAdminDraft']) {
      assert.match(html, new RegExp(`id="${id}"[^>]*data-no-dirty`), id);
    }
    assert.match(app, /if \(page === 'homepage'\) loadAdminAnnounceArticles\(\);/);
  });
});

describe('圖片（images/ 子資料夾）', () => {
  test('正文 images/<檔名> 改成伺服器送圖網址；外部網址、怪檔名不改', () => {
    const html = arts.renderHtml('![心智圖](images/mindmap-1.jpg)\n\n![b](./images/a_b.PNG)\n\n![c](https://x.test/y.png)\n\n![d](images/../config.json)');
    assert.match(html, /src="\/api\/announcement-articles\/images\/mindmap-1\.jpg"/);
    assert.match(html, /src="\/api\/announcement-articles\/images\/a_b\.PNG"/);
    assert.match(html, /src="https:\/\/x\.test\/y\.png"/);
    assert.ok(!html.includes('/api/announcement-articles/images/..'));
  });
  test('imageFile 只給 images/ 裡、副檔名是圖片的檔案', () => {
    const dir = path.join(process.env.ANNOUNCEMENT_ARTICLE_DIR, 'images');
    fs.mkdirSync(dir, { recursive: true });
    fs.writeFileSync(path.join(dir, 'a.jpg'), 'x');
    fs.writeFileSync(path.join(process.env.ANNOUNCEMENT_ARTICLE_DIR, 'secret.png'), 'x');
    const ok = arts.imageFile('a.jpg');
    assert.equal(ok.type, 'image/jpeg');
    assert.equal(ok.file, path.join(dir, 'a.jpg'));
    for (const bad of ['../secret.png', '..%2Fsecret.png', 'nope.jpg', 'a.svg', '.hidden.png', '', 'a/b.png']) {
      assert.equal(arts.imageFile(bad), null, bad);
    }
  });
  test('接線：伺服器送圖、讀者點圖放大、放大時 Esc 先關圖', () => {
    const server = read('server.js');
    const app = readFrontendSrc();
    assert.match(server, /pathname\.startsWith\(announceArticles\.IMAGE_URL\)\) return sendAnnouncementImage/);
    assert.match(server, /'X-Content-Type-Options': 'nosniff'/);
    assert.match(app, /closest\('#annArticleBody img'\)[\s\S]{0,200}openMediaLightbox/);
    assert.match(app, /mediaLightboxState\.isOpen\) return; \/\/ 先關放大的圖/);
  });
});
