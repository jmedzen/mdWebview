/**
 * @file tests/test-tts-mark.test.js
 * UI/UX 報告第 9 項（2026-12-20）：聽經時一鍵把正在念的這句劃線（播放列按鈕、Alt+H），之後進今日複習。
 */
const { test, describe } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const read = f => fs.readFileSync(path.join(__dirname, '..', f), 'utf8');
const TTS = read('tts-player.js');
const HTML = read('index.html');

describe('聽經時劃下這句', () => {
  test('播放列有「劃線」鈕，預設藏起', () => {
    assert.match(HTML, /<button type="button" class="tts-chip tts-mark-btn" id="ttsMarkBtn" hidden>劃線<\/button>/);
  });
  test('用跟讀高亮的範圍建黃色劃線；同一句只劃一次；不在朗讀那一篇時不劃', () => {
    const fn = TTS.slice(TTS.indexOf('function ttsMarkCurrent'), TTS.indexOf('function renderTtsBar'));
    assert.match(fn, /state\.currentFile !== ttsRt\.path/);
    assert.match(fn, /createHighlightFromRange\(ttsRt\.lastRange\.cloneRange\(\), 'y', \{ quiet: true \}\)/);
    assert.match(fn, /if \(ttsRt\.markedKey === key\) return;/);
  });
  test('按鈕只在畫面上有正在念的句子時出現；劃過寫「已劃線」並停用', () => {
    assert.match(TTS, /const can = !!ttsRt\.lastRange && state\.currentFile === ttsRt\.path && hlSupported\(\);/);
    assert.match(TTS, /markBtn\.textContent = done \? '已劃線' : '劃線';/);
  });
  test('Alt+H 快捷鍵，列在快捷鍵一覽', () => {
    assert.match(TTS, /else if \(e\.code === 'KeyH'\) \{ e\.preventDefault\(\); ttsMarkCurrent\(\); \}/);
    assert.match(read('shortcuts-help.js'), /\['Alt H', '把正在念的這句劃線'\]/);
  });
  test('app.js 把 createHighlightFromRange 交給朗讀模組', () => {
    assert.match(read('app.js'), /window\.MdwTtsPlayer\.create\(\{[^}]*createHighlightFromRange[^}]*\}\)/);
  });
});
