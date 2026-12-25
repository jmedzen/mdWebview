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

describe('讀寫與首頁公告', () => {
  const clear = () => arts.all().slice().forEach(a => arts.remove(a.id));
  const put = (id, fm) => fs.writeFileSync(path.join(process.env.ANNOUNCEMENT_ARTICLE_DIR, `${id}.md`), `---\n${fm}\n---\n\n正文\n`);

  test('新增 → 存成 <id>.md（frontmatter + 正文），讀得回來', () => {
    const a = arts.save({ title: '新功能：選段離線朗讀', body: '## 怎麼用\n\n1. 選一段經文' });
    assert.match(a.id, /^\d{8}-[0-9a-f]{4}$/);
    const raw = fs.readFileSync(path.join(process.env.ANNOUNCEMENT_ARTICLE_DIR, `${a.id}.md`), 'utf8');
    assert.match(raw, /^---\ntitle: 新功能：選段離線朗讀\ndraft: false\n/, '不再寫 announcement');
    assert.match(raw, /\npublishedAt: /);
    assert.equal(arts.get(a.id).body.trim(), '## 怎麼用\n\n1. 選一段經文');
    clear();
  });

  test('首頁公告 = 已發布文章的標題，新發布的在上面；草稿不列；改內容不會換順序', async () => {
    const wait = () => new Promise(r => setTimeout(r, 5));
    const s = { enableAnnouncement: true, announcementCollapsedCount: 5 };
    assert.deepEqual(arts.notice(s), { enabled: true, message: '', updatedAt: 0, collapsed: 5, links: {} });
    const draft = arts.save({ title: '先寫的草稿', body: 'x', draft: true });
    await wait();
    const a = arts.save({ title: '甲', body: 'x' });
    await wait();
    arts.save({ title: '乙', body: 'x' });
    assert.equal(arts.notice(s).message, '* 乙\n* 甲');
    assert.deepEqual(arts.notice(s).links['甲'], { id: a.id, title: '甲' });
    const at = arts.notice(s).updatedAt;
    await wait();
    arts.save({ id: a.id, title: '甲', body: '改過內容' });
    assert.equal(arts.notice(s).message, '* 乙\n* 甲');
    assert.equal(arts.notice(s).updatedAt, at, '只改內容，收起公告的讀者不會再看到');
    await wait();
    arts.save({ id: draft.id, title: '先寫的草稿', body: 'x', draft: false });
    assert.equal(arts.notice(s).message, '* 先寫的草稿\n* 乙\n* 甲', '依發布時間，不是建立時間');
    arts.save({ id: a.id, title: '甲', body: 'x', draft: true });
    arts.save({ id: a.id, title: '甲（新標題）', body: 'x', draft: false });
    assert.equal(arts.notice(s).message, '* 先寫的草稿\n* 乙\n* 甲（新標題）', '收回草稿再發布，位置不變');
    clear();
  });

  test('改版前的公告：顯示文章標題、沿用原本的順序，新文章排在最上面', () => {
    put('old-a', 'title: 聽經朗讀：讓經文念給你聽\nannouncement: 聽經朗讀功能\ndraft: false\ncreatedAt: 2026-12-07T08:00:00.000Z');
    put('old-b', 'title: 註冊帳號\nannouncement: 帳號申請\ndraft: false\ncreatedAt: 2026-12-07T11:40:00.000Z');
    arts.scan(true);
    const s = { enableAnnouncement: true, announcementMessage: '* 聽經朗讀功能\n* 帳號申請\n* 沒有文章的一則' };
    assert.equal(arts.notice(s).message, '* 聽經朗讀：讓經文念給你聽\n* 註冊帳號');
    arts.save({ title: '新的一篇', body: 'x' });
    const b = arts.get('old-b');
    arts.save({ id: 'old-b', title: '註冊帳號（改）', body: b.body });
    assert.equal(arts.notice(s).message, '* 新的一篇\n* 聽經朗讀：讓經文念給你聽\n* 註冊帳號（改）');
    clear();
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
    const a = arts.save({ title: '"新版"說明', body: '' });
    assert.equal(arts.get(a.id).title, '"新版"說明');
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

describe('接線', () => {
  const server = read('server.js');
  const app = readFrontendSrc();
  const html = read('index.html');
  test('伺服器：讀者 API、後台 API（要管理員＋同源）、首頁公告取自文章標題', () => {
    assert.match(server, /pathname === '\/api\/announcement-articles' \|\| pathname\.startsWith\('\/api\/announcement-articles\/'\)/);
    const h = server.slice(server.indexOf('async function handleAdminAnnouncementArticles'));
    assert.ok(h.indexOf('requireAdmin(req, res, sendJSON)') > 0 && h.indexOf('lenientSameOrigin') > 0);
    assert.match(server, /announcement: announceArticles\.notice\(config\.settings\)/);
    assert.match(read('lib/static-cache.js'), /clientSettings\.announcement = homeNotice\(\);/);
  });
  test('讀者：公告是按鈕、點了打開說明視窗、?news= 分享連結', () => {
    assert.match(app, /btn\.className = 'home-notice-link'/);
    assert.match(app, /openAnnouncementArticle\(b\.dataset\.article\)/);
    assert.match(app, /searchParams\.get\('news'\)/);
    assert.match(html, /id="annArticleOverlay"[^>]*role="dialog"[^>]*aria-modal="true"/);
    assert.ok(app.includes("'annArticleOverlay'"), '要加進焦點圈住的 MODAL_IDS');
  });
  test('後台：卡片在「首頁頁尾與公告」頁，欄位不進全頁儲存列', () => {
    assert.match(html, /data-page="homepage"[^>]*data-cards="[^"]*announcearticles/);
    for (const id of ['annAdminTitle', 'annAdminBody', 'annAdminDraft']) {
      assert.match(html, new RegExp(`id="${id}"[^>]*data-no-dirty`), id);
    }
    assert.ok(!html.includes('settingsAnnouncementMessage') && !html.includes('annAdminLink'), '公告文字不另外填');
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
