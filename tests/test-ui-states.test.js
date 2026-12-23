'use strict';

/**
 * 10 種畫面狀態（2026-12）：錯誤、離線、網路慢、查無結果、沒有權限、登入過期、表單即時檢查。
 *
 * 從 app.js 擷取純函式在 vm 裡實際執行（分類錯誤、錯誤卡按鈕、表單欄位檢查），
 * 其餘用原始碼比對鎖住接線，避免之後改壞又回到「載入失敗: File not found」。
 */
const { test, describe } = require('node:test');
const { readFrontendSrc } = require('./helpers/frontend-src');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const ROOT = path.join(__dirname, '..');
const APP = readFrontendSrc();
const HTML = fs.readFileSync(path.join(ROOT, 'index.html'), 'utf8');

/** 依名稱擷取 `function name(...) { ... }`（含 async），以大括號配對找結尾。 */
function extractFn(name) {
  const re = new RegExp(`(?:async\\s+)?function ${name}\\s*\\(`);
  const m = re.exec(APP);
  assert.ok(m, `找不到 function ${name}`);
  // 先配對參數的小括號（參數可能有 { a = 1 } 解構），再找函式本體的大括號
  let k = m.index + m[0].length - 1;
  for (let pd = 0; k < APP.length; k++) {
    if (APP[k] === '(') pd++;
    else if (APP[k] === ')') { pd--; if (pd === 0) break; }
  }
  let i = APP.indexOf('{', k);
  let depth = 0;
  for (let j = i; j < APP.length; j++) {
    const c = APP[j];
    if (c === '{') depth++;
    else if (c === '}') { depth--; if (depth === 0) return APP.slice(m.index, j + 1); }
  }
  throw new Error(`無法配對 ${name}`);
}
function extractConst(name) {
  const start = APP.indexOf(`const ${name} = `);
  assert.ok(start >= 0, `找不到 const ${name}`);
  const end = APP.indexOf('};\n', start);
  return APP.slice(start, end + 2);
}

function makeCtx(extra = {}) {
  const ctx = Object.assign({
    navigator: { onLine: true },
    uiIconsMod: () => ({ iconHtml: s => s }),
    escHtml: s => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;'),
  }, extra);
  vm.createContext(ctx);
  vm.runInContext([
    extractFn('classifyLoadError'),
    extractConst('LOAD_ERROR_TEXT'),
    extractFn('stateCardHtml'),
    extractFn('loadErrorHtml'),
    'this.classifyLoadError = classifyLoadError; this.loadErrorHtml = loadErrorHtml;',
  ].join('\n'), ctx);
  return ctx;
}

describe('錯誤分類與錯誤卡', () => {
  test('依狀態碼、離線旗標與網路錯誤分類', () => {
    const ctx = makeCtx();
    const e = (o) => Object.assign(new Error(o.msg || 'x'), o);
    assert.equal(ctx.classifyLoadError(e({ status: 404 })), 'missing');
    assert.equal(ctx.classifyLoadError(e({ status: 503, offline: true })), 'offline');
    assert.equal(ctx.classifyLoadError(e({ status: 500 })), 'server');
    assert.equal(ctx.classifyLoadError(e({ status: 429 })), 'busy');
    assert.equal(ctx.classifyLoadError(e({ status: 401 })), 'login');
    assert.equal(ctx.classifyLoadError(Object.assign(new TypeError('Failed to fetch'))), 'network');
    assert.equal(ctx.classifyLoadError(e({})), 'unknown');
    ctx.navigator.onLine = false;
    assert.equal(ctx.classifyLoadError(e({ status: 500 })), 'offline', '瀏覽器說離線就當離線');
  });

  test('錯誤卡說人話、不露英文，404 不給「再試一次」而以下一步當主要按鈕', () => {
    const ctx = makeCtx();
    const html404 = ctx.loadErrorHtml(Object.assign(new Error('File not found'), { status: 404 }), {
      retryAct: 'retry-file', extra: [{ act: 'find-name', arg: '心經', label: '用經名搜尋', only: ['missing'] }, { act: 'home', label: '回首頁' }],
    });
    assert.match(html404, /找不到這一篇/);
    assert.doesNotMatch(html404, /File not found/);
    assert.doesNotMatch(html404, /retry-file/);
    assert.match(html404, /class="state-card-btn primary" data-state-act="find-name"/);
    assert.match(html404, /錯誤代碼 404/);

    const htmlOff = ctx.loadErrorHtml(Object.assign(new Error('x'), { status: 503, offline: true }), {
      retryAct: 'retry-file', extra: [{ act: 'find-name', label: '用經名搜尋', only: ['missing'] }, { act: 'home', label: '回首頁' }],
    });
    assert.match(htmlOff, /目前沒有網路/);
    assert.match(htmlOff, /data-state-act="retry-file"/);
    assert.doesNotMatch(htmlOff, /find-name/, '離線時不建議用經名搜尋（也會失敗）');
    assert.match(htmlOff, /role="alert"/);
  });
});

describe('接線：錯誤、離線、網路慢', () => {
  test('openFile 失敗用錯誤卡並收起卷終頁尾；伺服器回應帶狀態碼', () => {
    assert.match(APP, /if \(!res\.ok\) throw await httpError\(res, '找不到這一篇'\)/);
    assert.doesNotMatch(APP, /throw new Error\('File not found'\)/);
    assert.match(extractFn('showFileLoadError'), /footer\.hidden = true/);
  });
  test('目錄、搜尋、聽經目錄失敗都有「再試一次」', () => {
    assert.match(APP, /loadErrorHtml\(err, \{ what: '經目', retryAct: 'retry-tree'/);
    assert.match(APP, /loadErrorHtml\(err, \{ what: '搜尋', retryAct: 'retry-search'/);
    assert.match(APP, /loadErrorHtml\(listenRt\.error, \{ what: '聽經目錄', retryAct: 'retry-listen'/);
    assert.doesNotMatch(APP, /<p class="listen-empty">讀取中…<\/p>/, '不能再永遠停在讀取中');
  });
  test('網路慢：8 秒後改說明並給重新載入／回首頁', () => {
    assert.match(APP, /const SLOW_NETWORK_MS = 8000;/);
    assert.match(extractFn('beginContentLoading'), /setContentLoadingSlow\(loading, true\)/);
    assert.match(HTML, /class="content-loading-actions" hidden>[\s\S]*data-state-act="retry-file"[\s\S]*data-state-act="home"/);
    assert.match(APP, /網路較慢，還在搜尋…/);
  });
  test('連線恢復時自動重試畫面上的離線錯誤', () => {
    assert.match(extractFn('setupStateCards'), /addEventListener\('online'[\s\S]*openFile\(state\.currentFile\)/);
  });
});

describe('空狀態與查無結果', () => {
  test('搜尋開始畫面說明能搜什麼，並列最近搜尋', () => {
    const fn = extractFn('searchStartHtml');
    assert.match(fn, /最近搜尋/);
    assert.match(fn, /data-state-act="search-term"/);
    assert.match(APP, /rememberSearchQuery\(query\);\n\s*if \(toPage\) openSearchView\(data, \{ folder: scopeVal \}\);\n\s*else renderSearchResults\(data\);/);
  });
  test('全文搜尋查無結果給下一步（寬鬆、全部資料夾、經名、辭典、搜短一點）', () => {
    const fn = extractFn('searchNoResultsHtml');
    for (const act of ['search-loose', 'search-all-folders', 'find-name', 'search-dict', 'search-term']) {
      assert.match(fn, new RegExp(act), act);
    }
    assert.doesNotMatch(APP, /<span>沒有找到結果<\/span><\/div>';\n\s*a11yAnnounce/);
  });
  test('辭典查無結果建議換模式或到經藏搜尋', () => {
    const fn = extractFn('dictNoResultsHtml');
    assert.match(fn, /'dict-mode', arg: 'fuzzy'/);
    assert.match(fn, /'dict-mode', arg: 'fulltext'/);
    assert.match(fn, /search-term-open/);
    assert.doesNotMatch(APP, /dictPlaceholder\('search', '沒有找到結果'\)/);
  });
});

describe('沒有權限、登入過期', () => {
  test('訪客開 #admin：請他登入並說明；一般帳號：說沒有管理權限', () => {
    const fn = extractFn('explainAdminHashDenied');
    assert.match(fn, /後台只有管理員能進入/);
    assert.match(fn, /afterLogin: 'admin'/);
    assert.match(APP, /else explainAdminHashDenied\(\);/);
  });
  test('後台 API 401：不關後台、表單保留，登入框疊上來；其他地方用 toast＋重新登入', () => {
    const fn = extractFn('onApiUnauthorized');
    assert.match(fn, /afterLogin: 'resume'/);
    assert.match(fn, /後台裡填的內容都還在/);
    assert.match(fn, /action: \{ label: '重新登入'/);
    assert.doesNotMatch(fn, /closeAdminModal/);
    assert.match(APP, /\/\^\\\/api\\\/\(admin\\\/\|me\[\/\?\]\|me\$\)\/\.test\(p\)\) onApiUnauthorized\(\)/);
  });
  test('伺服器不再回英文 Unauthorized', () => {
    for (const f of ['lib/auth.js', 'lib/accounts.js', 'lib/analytics.js']) {
      const src = fs.readFileSync(path.join(ROOT, f), 'utf8');
      assert.doesNotMatch(src, /error: 'Unauthorized'/, f);
      assert.match(src, /code: 'ADMIN_REQUIRED'/, f);
    }
  });
});

describe('表單即時檢查', () => {
  function fieldCtx(view, loginStep = 'password') {
    const ctx = { state: { account: { config: { passwordMinLength: 8 } } }, authUi: { loginStep } };
    vm.createContext(ctx);
    vm.runInContext(`const EMAIL_RE = /^[^\\s@]+@[^\\s@]+\\.[^\\s@]+$/;\n${extractFn('authFieldProblem')}\nthis.authFieldProblem = authFieldProblem;`, ctx);
    const input = (id, value, type = 'text') => ({ id, value, type, checked: !!value, closest: () => null });
    return (id, value, onlyIfFilled = false, type) => ctx.authFieldProblem(input(id, value, type), view, onlyIfFilled);
  }
  test('建立帳號與設定密碼：Email 格式、密碼長度、同意條款', () => {
    const p = fieldCtx('register');
    assert.match(p('accountEmail', 'abc@'), /Email 格式不太對/);
    assert.equal(p('accountEmail', 'a@b.co'), '');
    const c = fieldCtx('confirm');
    assert.match(c('accountPassword', '123'), /至少要 8 個字元（目前 3 個）/);
    assert.equal(c('accountPassword', '12345678'), '');
    assert.equal(c('accountEmail', ''), '', '設定密碼那一步 Email 只給看，不檢查');
    assert.match(p('accountAgree', false, false, 'checkbox'), /請先勾選/);
    assert.equal(p('accountEmail', '', true), '', '離開空欄位時先不唸');
  });
  test('登入：帳號名稱不檢查 Email 格式，空的才提示', () => {
    const p = fieldCtx('login');
    assert.equal(p('accountEmail', 'boss'), '');
    assert.match(p('accountEmail', ''), /請輸入 Email/);
    assert.match(p('accountPassword', ''), /請輸入密碼/);
    assert.equal(p('accountPassword', '1'), '', '登入不檢查長度');
  });
  test('登入第一步（只填 Email）：密碼欄收起，不要求密碼', () => {
    const p = fieldCtx('login', 'email');
    assert.equal(p('accountPassword', ''), '');
    assert.match(p('accountEmail', ''), /請輸入 Email/);
  });
  test('送出前先檢查，錯誤顯示在欄位下方並設 aria-invalid', () => {
    assert.match(extractFn('submitAccountAuth'), /if \(!validateAuthForm\(view\)\) \{ showBox\(okEl, ''\); return; \}/);
    const fn = extractFn('setFieldError');
    assert.match(fn, /aria-invalid/);
    assert.match(fn, /aria-describedby/);
  });
});

describe('成功狀態：讀誦圓滿後的下一步', () => {
  function nextCtx(data) {
    const ctx = { listenRt: { data } };
    vm.createContext(ctx);
    vm.runInContext(`${extractFn('listenNextAfter')}\nthis.listenNextAfter = listenNextAfter;`, ctx);
    return ctx.listenNextAfter;
  }
  const data = {
    categories: [{ id: 'a' }, { id: 'b' }],
    items: [
      { id: 'x', cat: 'b', name: '阿彌陀經', parts: [] },
      { id: 'p', cat: 'a', name: '法華經', parts: [{ t: '序品' }, { t: '方便品' }] },
      { id: 'q', cat: 'a', name: '心經', parts: [] },
    ],
  };
  test('只聽一品：接下一品（仍只讀那一品）', () => {
    const r = nextCtx(data)({ id: 'p', part: 0, only: true });
    assert.equal(r.item.id, 'p'); assert.equal(r.part, 1); assert.equal(r.only, true);
    assert.match(r.label, /下一品：方便品/);
  });
  test('整部聽完：依分類順序接下一部，跨分類也接得上', () => {
    const f = nextCtx(data);
    assert.equal(f({ id: 'p', part: 1, only: false }).item.id, 'q');
    assert.equal(f({ id: 'q', part: -1, only: false }).item.id, 'x');
    assert.equal(f({ id: 'x', part: -1, only: false }).last, true, '最後一部只給回聽經目錄');
  });
  test('播放列接線：按鈕不自動播放，按了才 listenPlay', () => {
    assert.match(HTML, /id="ttsListenNextBtn" hidden/);
    assert.match(HTML, /id="ttsListenCatBtn" hidden/);
    assert.match(APP, /ttsRt\.afterListen = listenNextAfter\(ttsRt\.listen\);/);
    assert.match(APP, /on\('ttsListenNextBtn', 'click'[\s\S]{0,200}listenPlay\(nx\.item, nx\.part/);
  });
});
