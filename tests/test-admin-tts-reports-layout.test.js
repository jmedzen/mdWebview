// 後台「讀者回報」表格：長句、長備註要換行，不能蓋到旁邊的欄位；窄畫面改成卡片
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const { readFrontendSrc } = require('./helpers/frontend-src');

const ROOT = path.resolve(__dirname, '..');
const html = fs.readFileSync(path.join(ROOT, 'index.html'), 'utf8');
const app = readFrontendSrc();
const css = fs.readFileSync(path.join(ROOT, 'style.css'), 'utf8');

test('句子與備註欄覆寫後台表格的 nowrap', () => {
  assert.match(app, /<td class="tts-report-sent"><div class="tts-report-text">/);
  assert.match(app, /<td class="tts-report-note" data-label="讀者備註">/);
  assert.match(css, /\.admin-shell \.tts-report-table td\.tts-report-sent,\n\.admin-shell \.tts-report-table td\.tts-report-note \{ white-space: normal;/);
});

test('窄於 640px 改成卡片，欄名用 data-label 顯示', () => {
  assert.match(html, /class="tts-admin-table-wrap tts-report-wrap"><table class="tts-admin-table tts-report-table" id="adminTtsReports">/);
  assert.match(css, /\.admin-shell \.tts-report-wrap \{ container: tts-report \/ inline-size; \}/);
  assert.match(css, /@container tts-report \(max-width: 639px\)/);
  for (const label of ['音色', '次數', '最後回報']) assert.match(app, new RegExp(`data-label="${label}"`));
});
