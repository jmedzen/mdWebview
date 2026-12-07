/**
 * @file tests/test-frontend-split.test.js
 * 從 app.js 拆出去的獨立檔案（ARCHITECTURE.md §0.1.1）都要四處登記：
 * index.html 在 app.js 之前載入、sw.js 預快取、Dockerfile 打包、app.js 檔頭清單。
 * 也檢查 app.js 留下的轉接函式名稱都還在，呼叫端不用改。
 */
'use strict';
const { test, describe } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const { SPLIT_FILES } = require('./helpers/frontend-src');

const ROOT = path.resolve(__dirname, '..');
const read = (f) => fs.readFileSync(path.join(ROOT, f), 'utf8');
const html = read('index.html');
const sw = read('sw.js');
const docker = read('Dockerfile');
const app = read('app.js');

describe('拆出去的前端檔案都有登記', () => {
  const appTag = html.indexOf('<script src="app.js?v=__APP_VERSION__" defer></script>');
  for (const f of SPLIT_FILES) {
    test(f, () => {
      assert.ok(fs.existsSync(path.join(ROOT, f)), `${f} 不存在`);
      const tag = html.indexOf(`<script src="${f}?v=__APP_VERSION__" defer></script>`);
      assert.ok(tag !== -1 && tag < appTag, `index.html 要在 app.js 之前 defer 載入 ${f}`);
      assert.ok(sw.includes(`'/${f}',`), `sw.js SHELL_ASSETS 要有 /${f}`);
      assert.ok(docker.includes(` ${f} `), `Dockerfile COPY 要有 ${f}`);
      assert.ok(app.slice(0, 6000).includes(f), `app.js 檔頭「拆出去的獨立檔案」要列 ${f}`);
    });
  }
});

describe('app.js 留下的轉接', () => {
  const wrappers = {
    'toast.js': ['showToast', 'layoutToastStack'],
    'wikilinks.js': ['buildWikilinkIndex', 'convertWikilinks', 'handleWikilinkClick', 'scrollToHeadingByText'],
    'update-watcher.js': ['activateWaitingWorker', 'checkForNewVersion', 'initUpdateWatcher'],
    'page-search.js': ['openPageSearch', 'closePageSearch', 'dismissHeaderSearchFor', 'doPageSearch', 'navigatePageSearch'],
    'media-lightbox.js': ['openMediaLightbox', 'initMediaLightboxEvents'],
    'admin-tts.js': ['loadAdminTtsPane', 'refreshTtsAdminLight', 'ttsAdminApi', 'ttsJobProgress'],
    'admin-listen.js': ['loadAdminListenPane', 'updateListenCatalogLight'],
    'admin-accounts.js': ['loadAdminUsersTab', 'loadAdminAccountSystemTab', 'loadAdminReportsTab', 'setupAdminAccountEvents', 'refreshAdminConfigLights']
  };
  for (const [f, names] of Object.entries(wrappers)) {
    test(f, () => {
      const mod = read(f);
      for (const n of names) {
        assert.match(app, new RegExp(`function ${n}\\(`), `app.js 要留 ${n}() 轉接`);
        assert.match(mod, new RegExp(`function ${n}\\(`), `${f} 要有 ${n}()`);
      }
    });
  }
});
