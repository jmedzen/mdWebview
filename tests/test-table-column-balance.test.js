// 表格欄寬平衡：一欄長文時，短欄不再被擠成一字一行（雜阿含經總目錄「內容綱要導覽」）。
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const path = require('path');
const vm = require('vm');

const root = path.join(__dirname, '..');
const js = fs.readFileSync(path.join(root, 'app.js'), 'utf8');
const css = fs.readFileSync(path.join(root, 'style.css'), 'utf8');

function extract(name) {
  const start = js.indexOf(`  function ${name}(`);
  assert.ok(start >= 0, name);
  const end = js.indexOf('\n  }\n', start);
  return js.slice(start, end + 4);
}

const ctx = {};
vm.runInNewContext(extract('tableTextEms') + extract('tableColumnEms') + 'this.tableTextEms = tableTextEms; this.tableColumnEms = tableColumnEms;', ctx);

test('字寬：中文 1、英數 0.55，空白壓縮', () => {
  assert.strictEqual(ctx.tableTextEms('篇名'), 2);
  assert.ok(Math.abs(ctx.tableTextEms('01') - 1.1) < 1e-9);
  assert.strictEqual(ctx.tableTextEms('  篇   名 '), 2.55);
});

test('每欄取最長字數', () => {
  const cols = ctx.tableColumnEms([
    ['篇次', '篇名', '所依經文', '主題要旨'],
    ['01', '尊者難陀為五百比丘尼說法', '《雜阿含經》卷十一 第276經', '佛因年邁'.repeat(50)]
  ]);
  assert.strictEqual(cols[0], 2);
  assert.strictEqual(cols[1], 12);
  assert.strictEqual(cols[3], 200);
});

test('渲染後套用，短欄給固定寬度、長欄拿剩下', () => {
  assert.match(js, /balanceTableColumns\(container\);\n\s*renderMath\(container\);/);
  assert.match(js, /cell\.classList\.add\('col-fit'\)/);
  assert.match(css, /\.markdown-body th\.col-fit \{\s*\/\*[^*]*\*\/\s*width: calc\(min\(var\(--col-em, 4\) \* 1em, 8em\) \+ 24px\);/);
  assert.match(css, /\.markdown-body td \{\s*word-break: normal;/);
});
