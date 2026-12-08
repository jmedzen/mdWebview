// 2026-12-01 UX 審查第 8 批：朗讀選單第一層精簡、主題色票顯示名稱、聽經頁膠囊顯示「聽經」。
const { test } = require('node:test');
const { readFrontendSrc } = require('./helpers/frontend-src');
const assert = require('node:assert');
const fs = require('fs');
const path = require('path');

const root = path.join(__dirname, '..');
const js = readFrontendSrc();
const html = fs.readFileSync(path.join(root, 'index.html'), 'utf8');

const menu = html.slice(html.indexOf('id="ttsStartMenu"'), html.indexOf('<!-- 誦經模式'));
const more = menu.slice(menu.indexOf('id="ttsMenuMore"'));
const first = menu.slice(0, menu.indexOf('id="ttsMenuMore"'));

test('朗讀選單第一層：從這裡讀到結尾、朗讀本節、從頭朗讀整篇、更多…', () => {
  for (const act of ['here', 'section', 'top', 'more']) assert.match(first, new RegExp(`data-tts-act="${act}"`));
  assert.match(first, />更多…</);
  for (const act of ['sentence', 'listen', 'next', 'sleep', 'chant', 'panel']) {
    assert.doesNotMatch(first, new RegExp(`data-tts-act="${act}"`), `${act} 應收進「更多…」`);
    assert.match(more, new RegExp(`data-tts-act="${act}"`));
  }
  assert.match(menu, /class="tts-menu-more" id="ttsMenuMore" role="group" aria-label="更多朗讀選項" hidden/);
});

test('方向鍵略過收起的「更多…」，有選取文字時自動展開', () => {
  assert.match(js, /filter\(it => !it\.closest\('\.tts-menu-more\[hidden\]'\)\)/);
  assert.match(js, /setTtsMenuMore\(!!ttsRt\.menuRange, false\)/);
  assert.match(js, /if \(act === 'more'\)/);
});

test('主題色票下方顯示名稱', () => {
  const names = html.match(/<span class="user-menu-theme-name" aria-hidden="true">[^<]+<\/span>/g) || [];
  assert.equal(names.length, 9);
  assert.ok(names.some(n => n.includes('素紙')));
  assert.ok(names.some(n => n.includes('自動')));
});

test('聽經頁標題膠囊顯示「聽經」', () => {
  assert.match(js, /<span class="active-file-title">聽經<\/span>/);
});
