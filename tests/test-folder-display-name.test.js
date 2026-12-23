'use strict';
/** 資料夾顯示名：只去掉排序編號與藏經代號，英文名（NLM）與編號範圍照原名（2026-12-23）。 */
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');

const read = (f) => fs.readFileSync(path.join(__dirname, '..', f), 'utf8');
const RULE = /\.replace\((\/\^\(\?:\\d\+-.*?\/), ''\)/;
const front = RULE.exec(read('folder-view.js'));
const back = RULE.exec(read('lib/folder-api.js'));

test('總覽頁與分享卡片用同一條規則', () => {
  assert.ok(front && back);
  assert.equal(front[1], back[1]);
});

test('各種資料夾名', () => {
  const re = new RegExp(front[1].slice(1, -1));
  const cases = {
    'NLM': 'NLM', 'NLM筆記': 'NLM筆記', 'AI筆記': 'AI筆記', 'miuking': 'miuking', '2024': '2024',
    '01-大正藏': '大正藏', '01阿含部類': '阿含部類', '01-Notes': 'Notes', '01-NLM': 'NLM',
    'B大藏經補編選錄': '大藏經補編選錄', 'JB嘉興藏選錄': '嘉興藏選錄', 'ZW藏外佛教文獻': '藏外佛教文獻',
    '057-166《唯識論書》': '057-166《唯識論書》', '310 《成唯識論述記論議》': '310 《成唯識論述記論議》', '': ''
  };
  for (const [name, want] of Object.entries(cases)) assert.equal(name.replace(re, ''), want, name);
});
