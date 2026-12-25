/**
 * @file tests/test-first-choice.test.js
 * 第一次開首頁先選「大字簡易版」或「完整版」（first-choice.js）：什麼時候問、選了記住。
 */
'use strict';
const { test, describe, before, after } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawn } = require('node:child_process');

const ROOT = path.resolve(__dirname, '..');
let playwright = null;
try { playwright = require('playwright'); } catch (_) { /* 沒裝就跳過 */ }

const PHONE = { viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true };
const DESK = { viewport: { width: 1280, height: 800 } };

describe('第一次開站先選版本', { skip: playwright ? false : '沒有 playwright' }, () => {
  let dir, browser;
  const children = [];
  const servers = {};

  function start(target) {
    const user = path.join(dir, target);
    fs.mkdirSync(user);
    // 有管理員，首次設定視窗才不會擋住畫面
    fs.writeFileSync(path.join(user, 'config.json'), JSON.stringify({ admin: { username: 'ci-admin', passwordHash: '0'.repeat(64), salt: 'ci' }, settings: { mdRoot: path.join(dir, 'md'), siteName: '測試藏經' } }));
    return new Promise((resolve, reject) => {
      const child = spawn(process.execPath, ['server.js'], { cwd: ROOT, stdio: ['ignore', 'pipe', 'pipe'], env: { ...process.env, PORT: '0', HOST: '127.0.0.1', MDW_DEPLOY_TARGET: target, MDW_USER_DATA: user, CONFIG_PATH: path.join(user, 'config.json'), USERS_DB_PATH: path.join(user, 'users.db'), MD_ROOT: path.join(dir, 'md'), LOG_DIR: path.join(user, 'logs'), INDEX_DIR: path.join(user, 'index'), PUBLIC_BASE_URL: 'http://127.0.0.1', DICTIONARY_ENABLED: 'false', MDW_RENDER_POOL_SIZE: '1', MDW_INDEX_POOL_SIZE: '1' } });
      children.push(child);
      let out = '';
      const timer = setTimeout(() => reject(new Error('server not ready:\n' + out)), 60000);
      const on = c => { out += c; const m = out.match(/MDWEBVIEW_READY port=(\d+)/); if (m) { clearTimeout(timer); resolve(`http://127.0.0.1:${m[1]}`); } };
      child.stdout.on('data', on); child.stderr.on('data', on);
    });
  }

  before(async () => {
    dir = fs.mkdtempSync(path.join(os.tmpdir(), 'mdw-first-'));
    fs.mkdirSync(path.join(dir, 'md'));
    fs.writeFileSync(path.join(dir, 'md', '心經.md'), '# 心經\n\n觀自在菩薩，行深般若波羅蜜多時。\n');
    [servers.web, servers.app] = await Promise.all([start('web'), start('linux-app')]);
    browser = await playwright.chromium.launch();
  });
  after(async () => {
    if (browser) await browser.close();
    children.forEach(c => c.kill('SIGKILL'));
    if (dir) fs.rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
  });

  async function open(opts, url = '/', prefs = {}, base = servers.web) {
    const ctx = await browser.newContext({ serviceWorkers: 'block', ...opts });
    await ctx.addInitScript(p => { if (sessionStorage.seeded) return; sessionStorage.seeded = '1'; for (const k of Object.keys(p)) localStorage.setItem(k, p[k]); }, prefs);
    const page = await ctx.newPage();
    const errors = [];
    page.on('pageerror', e => errors.push(String(e)));
    const go = async (u) => {
      await new Promise(r => setTimeout(r, 1100)); // 連續重新整理會撞到每秒 30 次的 API 限速
      await page.goto(base + u);
      await page.waitForFunction(() => document.querySelectorAll('#fileTree .tree-item-row').length > 0);
    };
    await go(url);
    return { ctx, page, errors, go, asked: () => page.locator('#firstChoice').isVisible() };
  }

  for (const [name, opts] of [['手機', PHONE], ['桌面', DESK]]) {
    test(`${name}：沒選就重新整理會再問；選大字進簡易首頁，之後不再問，也回得到完整版`, async () => {
      const { ctx, page, errors, go, asked } = await open(opts);
      assert.equal(await asked(), true);
      assert.equal(await page.locator('.fc-site-name').textContent(), '測試藏經');
      assert.equal(await page.locator('#userMenuBtn').isVisible(), false, '後面的畫面不能用');
      const m = await page.evaluate(() => {
        const box = document.getElementById('firstChoice');
        return { x: box.scrollWidth - box.clientWidth, y: box.scrollHeight - box.clientHeight };
      });
      assert.deepEqual(m, { x: 0, y: 0 }, '一個畫面放得下');
      await go('/');
      assert.equal(await asked(), true);
      await page.click('[data-first-choice="simple"]');
      await page.waitForSelector('#simpleRead', { state: 'visible' });
      assert.equal(await asked(), false);
      await go('/');
      assert.equal(await asked(), false);
      assert.equal(await page.locator('#simpleRead').isVisible(), true);
      await page.click('#simpleLeave');
      await page.waitForSelector('#homeSearchInput', { state: 'visible' });
      await go('/');
      assert.equal(await asked(), false);
      assert.deepEqual(errors, []);
      await ctx.close();
    });
    test(`${name}：選完整版到原來的首頁，提示之後怎麼換，不再問`, async () => {
      const { ctx, page, errors, go, asked } = await open(opts);
      await page.click('[data-first-choice="full"]');
      await page.waitForSelector('#homeSearchInput', { state: 'visible' });
      await page.waitForSelector('#toastStack :text("簡易模式")', { state: 'visible' });
      await go('/');
      assert.equal(await asked(), false);
      assert.equal(await page.locator('#simpleRead').isVisible(), false);
      assert.deepEqual(errors, []);
      await ctx.close();
    });
  }

  test('從連結進來不問，之後開首頁也不問', async () => {
    const { ctx, go, asked } = await open(PHONE, '/?file=' + encodeURIComponent('心經.md'));
    assert.equal(await asked(), false);
    await go('/');
    assert.equal(await asked(), false);
    await ctx.close();
  });
  test('?simple=1、?home=1 不問；社群平台加的追蹤參數不影響', async () => {
    for (const [url, want] of [['/?simple=1', false], ['/?home=1', false], ['/?fbclid=abc&utm_source=line', true]]) {
      const { ctx, asked } = await open(PHONE, url);
      assert.equal(await asked(), want, url);
      await ctx.close();
    }
  });
  test('舊讀者、搜尋引擎、單機版不問', async () => {
    for (const args of [
      [PHONE, '/', { 'mdWebview-user-theme': 'zen' }],
      [PHONE, '/', { 'mdWebview-user-fontsize': '20' }],
      [{ ...PHONE, userAgent: 'Mozilla/5.0 (compatible; Googlebot/2.1; +http://www.google.com/bot.html)' }],
      [DESK, '/', {}, servers.app],
    ]) {
      const { ctx, asked } = await open(...args);
      assert.equal(await asked(), false, JSON.stringify(args));
      await ctx.close();
    }
  });
});
