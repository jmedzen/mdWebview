'use strict';
/**
 * 字型切換：明體、黑體、楷體（reading-font.js）。
 * - 選項在右上角選單第一層
 * - 每一種字型（含簡體顯示）的 --cjk-serif 都把罕見字後備字型 mdRare 排在裡面；
 *   黑體、楷體另有同字形的補字 mdRareHei、mdRareKai 排在 mdRare 前面
 * - 開機前 boot.js 先掛 data-reading-font；切換會存下來、載入對應網頁字型
 */
const { describe, test } = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const path = require('path');
const vm = require('vm');

const ROOT = path.join(__dirname, '..');
const read = (p) => fs.readFileSync(path.join(ROOT, p), 'utf8');

function cjkSerifOf(css, selector) {
  const esc = selector.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const m = new RegExp(esc + '\\s*\\{[^}]*--cjk-serif:\\s*([^;]+);').exec(css);
  return m ? m[1].split(',').map(s => s.trim().replace(/^'|'$/g, '')) : null;
}

describe('選單', () => {
  const html = read('index.html');
  test('字型列在使用者選單第一層，三個選項依序是明體、黑體、楷體', () => {
    const panel = html.slice(html.indexOf('id="userMenuPanel"'), html.indexOf('id="userMenuLogoutBtn"'));
    const i = panel.indexOf('id="userMenuReadingFontGroup"');
    assert.ok(i > 0, '選單裡要有字型列');
    // 第一層：在第一個選單項目（專注模式）之前，和繁簡、主題、字級同一層
    assert.ok(i < panel.indexOf('id="focusModeBtn"'));
    const group = panel.slice(i, panel.indexOf('</div>', i));
    const values = [...group.matchAll(/data-value="(\w+)"[^>]*>([^<]+)</g)].map(m => [m[1], m[2]]);
    assert.deepStrictEqual(values, [['ming', '明體'], ['hei', '黑體'], ['kai', '楷體']]);
  });
  test('reading-font.js 在 app.js 之前載入', () => {
    const a = html.indexOf('src="reading-font.js');
    assert.ok(a > 0 && a < html.indexOf('src="app.js'));
  });
});

describe('罕見字：每一種字型都由 mdRare 補字', () => {
  const css = read('style.css');
  const cases = {
    'html[data-reading-font="hei"]': 'Noto Sans TC',
    'html[data-reading-font="kai"]': 'LXGW WenKai TC',
    'html[data-display-script="hans"][data-reading-font="kai"]': 'Kaiti SC',
    'html[data-display-script="hans"][data-reading-font="hei"]': 'PingFang SC'
  };
  for (const [sel, first] of Object.entries(cases)) {
    test(sel, () => {
      const stack = cjkSerifOf(css, sel);
      assert.ok(stack, '要有 --cjk-serif');
      assert.strictEqual(stack[0], first);
      assert.ok(stack.includes('mdRare'), `${sel} 少了 mdRare：${stack.join(', ')}`);
    });
  }
  test('繁體的黑體、楷體：網頁字型後面緊接同字形補字，再來 mdRare，系統字型排在它們之後', () => {
    assert.deepStrictEqual(cjkSerifOf(css, 'html[data-reading-font="hei"]').slice(1, 3), ['mdRareHei', 'mdRare']);
    assert.deepStrictEqual(cjkSerifOf(css, 'html[data-reading-font="kai"]').slice(1, 3), ['mdRareKai', 'mdRare']);
  });
  test('簡體的黑體、楷體：同字形補字排在 mdRare 前面', () => {
    for (const [sel, fam] of [['html[data-display-script="hans"][data-reading-font="hei"]', 'mdRareHei'],
      ['html[data-display-script="hans"][data-reading-font="kai"]', 'mdRareKai']]) {
      const stack = cjkSerifOf(css, sel);
      assert.ok(stack.indexOf(fam) >= 0 && stack.indexOf(fam) < stack.indexOf('mdRare'), `${sel}：${stack.join(', ')}`);
    }
  });
  test('明體（預設）沿用 :root 的 Noto Serif TC + mdRare', () => {
    assert.match(css, /--cjk-serif: 'Noto Serif TC', 'mdRare';/);
  });
  test('簡體＋黑體／楷體的選擇器比 §38 多一個屬性，蓋得過簡體預設', () => {
    const hans = css.indexOf('html[data-display-script="hans"] {');
    assert.ok(hans > 0);
    assert.ok(css.indexOf('html[data-display-script="hans"][data-reading-font="hei"]') > 0);
  });
  test('網頁字型都在 CSP 允許的 Google Fonts', () => {
    const src = read('reading-font.js');
    const urls = [...src.matchAll(/css: '([^']*)'/g)].map(m => m[1]).filter(Boolean);
    assert.strictEqual(urls.length, 2);
    for (const u of urls) assert.match(u, /^https:\/\/fonts\.googleapis\.com\/css2\?family=/);
    assert.match(read('lib/constants.js'), /style-src[^;]*fonts\.googleapis\.com/);
  });
});

/** 最小的 DOM：documentElement 的屬性、head 的 <link>、選單按鈕 */
function makeEnv(stored) {
  const attrs = {};
  const links = [];
  const store = new Map(stored ? [['mdWebview-reading-font', stored]] : []);
  const btn = (v) => {
    const a = { 'data-value': v };
    return {
      getAttribute: (k) => a[k], setAttribute: (k, val) => { a[k] = val; },
      classList: { on: false, toggle(_, on) { this.on = on; } },
      listeners: [], addEventListener(t, fn) { this.listeners.push(fn); }, a
    };
  };
  const buttons = ['ming', 'hei', 'kai'].map(btn);
  const document = {
    documentElement: { getAttribute: (k) => (k in attrs ? attrs[k] : null), setAttribute: (k, v) => { attrs[k] = v; } },
    head: { appendChild: (l) => links.push(l) },
    getElementById: (id) => links.find(l => l.id === id) || null,
    createElement: () => ({}),
    fonts: { addEventListener() {}, removeEventListener() {} }
  };
  const localStorage = { getItem: (k) => (store.has(k) ? store.get(k) : null), setItem: (k, v) => store.set(k, String(v)) };
  const win = { document, localStorage, setTimeout, clearTimeout };
  return { win, attrs, links, store, buttons };
}

describe('boot.js 開機前掛上 data-reading-font', () => {
  const boot = read('i18n/boot.js');
  for (const [stored, want] of [['hei', 'hei'], ['kai', 'kai'], ['ming', 'ming'], ['song', undefined], ['bogus', undefined], [null, undefined]]) {
    test(`存的是 ${stored}`, () => {
      const env = makeEnv(stored);
      vm.runInNewContext(boot, { document: Object.assign(env.win.document, { getElementById: () => null, currentScript: null }), localStorage: env.win.localStorage, navigator: { language: 'zh-TW' }, setTimeout });
      assert.strictEqual(env.attrs['data-reading-font'], want);
    });
  }
});

describe('reading-font.js', () => {
  const src = read('reading-font.js');
  function load(stored) {
    const env = makeEnv(stored);
    vm.runInNewContext(src, { window: env.win, globalThis: env.win, setTimeout: () => 0, clearTimeout: () => {} });
    const calls = { recal: 0, announce: [] };
    const mod = env.win.MdwReadingFont.create({
      $$: () => env.buttons,
      a11yAnnounce: (t) => calls.announce.push(t),
      captureTopAnchor: () => ({ line: 1, top: 0 }),
      isVirtualMode: () => true,
      recalibrateVirtualGeometry: () => { calls.recal++; }
    });
    return { env, mod, calls, api: env.win.MdwReadingFont };
  }

  test('沒存過＝明體，不載入額外的網頁字型', () => {
    const { env, mod } = load(null);
    mod.setupReadingFont();
    assert.strictEqual(env.attrs['data-reading-font'], 'ming');
    assert.strictEqual(env.links.length, 0);
    assert.strictEqual(env.buttons[0].a['aria-pressed'], 'true');
  });

  test('切到黑體：存起來、載入 Noto Sans TC、按鈕狀態更新、重算虛擬捲動', () => {
    const { env, mod, calls } = load(null);
    mod.setupReadingFont();
    env.buttons[1].listeners[0]();
    assert.strictEqual(env.attrs['data-reading-font'], 'hei');
    assert.strictEqual(env.store.get('mdWebview-reading-font'), 'hei');
    assert.ok(env.links.some(l => /Noto\+Sans\+TC/.test(l.href)));
    assert.ok(env.links.some(l => /^\/vendor\/fonts\/rare\/rare-hei\.css\?v=/.test(l.href)), '黑體罕見字補字表');
    assert.strictEqual(env.buttons[1].a['aria-pressed'], 'true');
    assert.strictEqual(env.buttons[0].a['aria-pressed'], 'false');
    assert.strictEqual(calls.recal, 1);
    assert.deepStrictEqual(calls.announce, ['字型：黑體']);
  });

  test('存的是楷體：開機就載入霞鶩文楷，樣式表只加一次', () => {
    const { env, mod } = load('kai');
    mod.setupReadingFont();
    mod.applyReadingFont('kai');
    const kai = env.links.filter(l => /LXGW\+WenKai\+TC/.test(l.href));
    assert.strictEqual(kai.length, 1);
    assert.strictEqual(env.links.filter(l => /rare-kai\.css/.test(l.href)).length, 1);
    assert.strictEqual(env.attrs['data-reading-font'], 'kai');
  });

  test('舊版存的宋體（song）當成明體，不載入額外字型', () => {
    const { env, mod } = load('song');
    mod.setupReadingFont();
    assert.strictEqual(env.attrs['data-reading-font'], 'ming');
    assert.strictEqual(env.links.length, 0);
  });

  test('不合法的值當成明體；匯入備份用 setReadingFont', () => {
    const { env, mod, api } = load(null);
    mod.applyReadingFont('comic-sans');
    assert.strictEqual(env.attrs['data-reading-font'], 'ming');
    assert.strictEqual(api.setReadingFont('nope'), false);
    assert.strictEqual(api.setReadingFont('song'), false);
    assert.strictEqual(api.setReadingFont('kai'), true);
    assert.strictEqual(env.attrs['data-reading-font'], 'kai');
  });

  test('偏好設定匯出／匯入帶 readingFont', () => {
    const pb = read('prefs-backup.js');
    assert.match(pb, /readingFont: window\.MdwReadingFont/);
    assert.match(pb, /MdwReadingFont\.setReadingFont\(pref\.readingFont\)/);
  });
});

describe('黑體、楷體的罕見字補字（vendor/fonts/rare/rare-hei.css、rare-kai.css）', () => {
  const RARE_DIR = path.join(ROOT, 'vendor', 'fonts', 'rare');
  function faces(file) {
    const out = [];
    for (const m of fs.readFileSync(path.join(RARE_DIR, file), 'utf8').matchAll(/@font-face\{([^}]*)\}/g)) {
      const body = m[1];
      out.push({
        family: /font-family:'([^']+)'/.exec(body)[1],
        src: /url\('([^']+)'\)/.exec(body)[1],
        ranges: /unicode-range:([^}]*)$/.exec(body)[1].split(',').map((r) => {
          const [a, b] = r.trim().slice(2).split('-');
          return [parseInt(a, 16), parseInt(b || a, 16)];
        })
      });
    }
    return out;
  }
  const covered = (fs_, ch) => fs_.some((f) => f.ranges.some(([a, b]) => ch.codePointAt(0) >= a && ch.codePointAt(0) <= b));

  for (const [style, family] of [['hei', 'mdRareHei'], ['kai', 'mdRareKai']]) {
    test(`rare-${style}.css：每一塊都存在、字型名稱 ${family}、沒有多餘的舊塊`, () => {
      const list = faces(`rare-${style}.css`);
      assert.ok(list.length >= 10, `塊數 ${list.length}`);
      for (const f of list) {
        assert.strictEqual(f.family, family);
        assert.match(f.src, new RegExp(`^${style}-[\\w]+-[0-9a-f]{10}\\.woff2$`));
        assert.ok(fs.existsSync(path.join(RARE_DIR, f.src)), `缺檔 ${f.src}`);
      }
      const used = new Set(list.map((f) => f.src));
      const stray = fs.readdirSync(RARE_DIR).filter((n) => n.startsWith(style + '-') && n.endsWith('.woff2') && !used.has(n));
      assert.deepStrictEqual(stray, []);
    });
  }

  test('黑體涵蓋擴充 A、B、F 的常見罕見字；楷體涵蓋擴充 A、B', () => {
    const hei = faces('rare-hei.css');
    const kai = faces('rare-kai.css');
    for (const ch of ['䟽', '𤦲', '𦦨', '𭋸']) assert.ok(covered(hei, ch), `黑體 ${ch}`);
    for (const ch of ['䟽', '𤦲', '𦦨']) assert.ok(covered(kai, ch), `楷體 ${ch}`);
  });

  test('分塊檔名帶雜湊 → 伺服器回 immutable 快取', () => {
    const { staticCacheControl } = require('../lib/static-cache.js');
    for (const f of [faces('rare-hei.css')[0].src, faces('rare-kai.css')[0].src]) {
      assert.match(String(staticCacheControl(`/vendor/fonts/rare/${f}`, '.woff2')), /immutable/, f);
    }
  });

  test('Service Worker 預快取兩張補字表；授權檔在', () => {
    const sw = read('sw.js');
    assert.ok(sw.includes("'/vendor/fonts/rare/rare-hei.css'"));
    assert.ok(sw.includes("'/vendor/fonts/rare/rare-kai.css'"));
    const lic = fs.readFileSync(path.join(RARE_DIR, 'LICENSE-OFL-hei-kai.txt'), 'utf8');
    assert.match(lic, /SIL OPEN FONT LICENSE Version 1\.1/);
    for (const name of ['Chiron Hei HK', 'Plangothic', 'TW-Kai']) assert.ok(lic.includes(name), name);
  });
});
