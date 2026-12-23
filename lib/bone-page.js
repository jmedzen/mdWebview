/**
 * @file lib/bone-page.js — 白骨觀頁 GET /bones
 *
 * 獨立頁面，不載入首頁殼（app.js、style.css）；3D 模型與 three.js 只在打開這一頁時下載。
 * 前端：bone-view.js（舞台、觀修、查骨名）、bone-voice.js（念經文）、bone-names.js（骨名與次第）、bone-texts.js（可以選的經文）、bone-veil.js（脹想的人形輪廓與放光）、bone-pose.js（盤腿坐的姿勢）、bone-scatter.js（節節解的散落）、bone-view.css。
 *
 * 觀修的經文引自《禪祕要法經》卷上與《釋禪波羅蜜次第法門》卷十。這裡在本站經庫裡找到這兩部，算出每一步經文的行號
 * （出處連結用）與字數位置（朗讀用）；經庫沒有這部經時，頁面照常使用，只是沒有連結與朗讀。
 */
'use strict';
const fs = require('fs');
const path = require('path');
const { SECURITY_HEADERS, APP_VERSION } = require('./constants');
const { config } = require('./config');
const { getBaseUrl } = require('./utils');
const { sendCompressed, escapeHtmlString } = require('./static-cache');
const { getAssetVersion, getAssetFileVersion } = require('./asset-version');
const { REGIONS, BONES } = require('../bone-names.js');
const { TEXTS } = require('../bone-texts.js');

const ROUTE = '/bones';
const DESCRIPTION = '用 3D 骨骼輔助修白骨觀：依《禪祕要法經》或《釋禪波羅蜜次第法門》初背捨，由左腳大趾逐節觀到全身白骨，並可用現代骨名、俗名、經文用字或英文查全身 206 塊骨頭。';

function isBoneRoute(pathname) { return pathname === ROUTE || pathname === ROUTE + '/'; }

/** 在目錄樹裡找一部經（bone-texts.js 的 files，前面的優先），回傳相對路徑；沒有回空字串。 */
function findSutraPath(tree, text = TEXTS[0]) {
  const hits = [];
  const walk = (nodes) => {
    for (const n of nodes || []) {
      if (n.children) walk(n.children);
      else if (/\.md$/i.test(n.path || '')) {
        const name = path.basename(n.path).normalize('NFC');
        text.files.forEach((re, i) => { if (!hits[i] && re.test(name)) hits[i] = n.path; });
      }
    }
  };
  walk(tree);
  return hits.find(Boolean) || '';
}

/** 一步經文拿來找原文的字串：去掉表示省略的「……」與句尾標點。 */
const anchorOf = (quote) => quote.replace(/[…。]+$/, '');
const solid = (s) => s.replace(/[\s\u3000]/g, '').length;

/**
 * 每一步經文在原文的位置：{ line（1 起算）, a, b }，a、b 是該行裡頭尾之前的非空白字數
 * （/api/tts/resolve 的 { line, n }）。逐字比對，對不上就是 null，不猜。
 */
function locateSteps(source, text = TEXTS[0]) {
  const lines = String(source).split(/\r?\n/);
  const from = text.after ? lines.findIndex((l) => l.startsWith(text.after)) : 0; // 別卷可能有相同的句子
  if (from < 0) return text.steps.map(() => null);
  return text.steps.map(([, quote]) => {
    const key = anchorOf(quote);
    for (let i = from; i < lines.length; i++) {
      const at = lines[i].indexOf(key);
      if (at < 0) continue;
      const a = solid(lines[i].slice(0, at));
      return { line: i + 1, a, b: a + solid(key) };
    }
    return null;
  });
}

const located = new Map(); // 經的代號 → { full, sig, steps }
async function sutraInfo(tree, mdRoot, text) {
  const rel = findSutraPath(tree, text);
  if (!rel) return null;
  const full = path.join(mdRoot, rel);
  try {
    const st = await fs.promises.stat(full);
    const sig = `${st.size}:${st.mtimeMs}`;
    let e = located.get(text.id);
    if (!e || e.full !== full || e.sig !== sig) {
      e = { full, sig, steps: locateSteps(await fs.promises.readFile(full, 'utf8'), text) };
      located.set(text.id, e);
    }
    return { path: rel, steps: e.steps };
  } catch (_) {
    return null;
  }
}
/** 每部經在經庫的位置：{ 代號: { path, steps } 或 null }。 */
async function allSutras(tree, mdRoot) {
  return Object.fromEntries(await Promise.all(TEXTS.map(async (t) => [t.id, await sutraInfo(tree, mdRoot, t)])));
}

function asset(p) { return `/${p}?v=${getAssetFileVersion(p) || getAssetVersion()}`; }

function renderHtml(info, req, theme) {
  const e = escapeHtmlString;
  const settings = config.settings || {};
  const site = settings.siteName || 'mdWebview';
  const base = getBaseUrl(req, settings.siteUrl) || '';
  const title = `白骨觀 3D 骨骼 — ${site}`;
  const data = JSON.stringify({ sutras: info || {} }).replace(/</g, '\\u003c');
  const stepList = (text) => text.steps.map(([name, quote, part, , now, guide]) => `<li><b>${e(name)}</b>：${e(quote)}（${e(part)}）${guide ? `觀想提示：${e(guide)}` : ''}今名：${e(now)}。</li>`).join('');
  const names = REGIONS.slice(1).map(([k, n]) => `<p><b>${e(n)}</b>：${BONES.filter((b) => b.region === k).map((b) => e(b.zh)).join('、')}</p>`).join('');
  return `<!doctype html>
<html lang="zh-Hant" data-theme="${e(theme.name)}"${settings.defaultTheme === 'auto' ? ' data-theme-pref="auto"' : ''}><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1,viewport-fit=cover">
<script src="/legal-theme.js"></script>
<title>${e(title)}</title>
<meta name="description" content="${e(DESCRIPTION)}">
<meta name="theme-color" content="#0e131e">
<link rel="canonical" href="${e(base)}${ROUTE}">
<meta property="og:type" content="website"><meta property="og:title" content="${e(title)}">
<meta property="og:description" content="${e(DESCRIPTION)}"><meta property="og:url" content="${e(base)}${ROUTE}">
<meta property="og:site_name" content="${e(site)}">
<link rel="icon" href="/favicon.svg" type="image/svg+xml"><link rel="apple-touch-icon" href="/apple-touch-icon.png"><link rel="manifest" href="/manifest.json">
<link rel="stylesheet" href="${asset('bone-view.css')}">
<link id="serifFontCss" rel="stylesheet" href="${asset('vendor/fonts/serif/serif-font.css')}" media="print">
<link id="rareFontCss" rel="stylesheet" href="${asset('vendor/fonts/rare/rare-font.css')}" media="print">
<style>${theme.css}</style>
<script src="${asset('i18n/boot.js')}" data-opencc-src="${asset('vendor/opencc/t2cn.js')}"></script>
</head><body>
<header><a id="home" href="/" title="回到${e(site)}"><span aria-hidden="true">‹ </span><span id="homeText">首頁</span></a><h1>白骨觀</h1>
<nav role="tablist" aria-label="用法"><button id="tObs" role="tab" aria-selected="false" aria-controls="stage">觀修</button><button id="tNam" role="tab" aria-selected="false" aria-controls="panel">查骨名</button></nav>
<button id="aboutBtn" aria-haspopup="dialog">操作說明</button></header>
<main>
<aside id="panel" aria-label="查骨名" hidden>
 <div class="find"><label for="q">查骨名</label><div class="box"><input id="q" type="text" inputmode="search" enterkeyhint="search" autocomplete="off" placeholder="骨名、俗名、經文用字、英文"><button id="clr" aria-label="清除" hidden>×</button></div>
 <p id="hint">試試<button>臗骨</button><button>膝蓋</button><button>脊骨</button><button>手腕</button><button>femur</button></p></div>
 <div id="scopes" role="group" aria-label="部位"></div>
 <div id="card" aria-live="polite" hidden></div>
 <div id="list"></div>
</aside>
<section id="stage" aria-label="3D 人體骨骼">
 <div id="halo" aria-hidden="true" hidden></div>
 <div id="load" role="status">正在載入骨骼模型…</div>
 <svg id="lines" aria-hidden="true"></svg><div id="labels"></div><div id="tip" hidden></div>
 <div id="rail" role="group" aria-label="觀修次第，由足至頭" hidden></div>
 <div id="texts" role="group" aria-label="選經文" hidden></div>
 <div id="say" hidden><div id="sayText"></div><div id="ctl" class="ctl"></div></div>
 <div id="tools" hidden><button id="bLab" aria-pressed="true">標名</button><button id="bCar" aria-pressed="true">軟骨</button><label>拆開<input id="ex" type="range" min="0" max="100" value="0"></label><span data-picks="sit sex"></span><button id="bHome">復位</button></div>
 <div id="calm" hidden><button id="hold">暫停</button><span data-picks="sit"></span><button id="back">回到經文</button></div>
</section>
</main>
<dialog id="about" aria-labelledby="aboutT"><button id="shut" aria-label="關閉">×</button><div class="doc">
<h2 id="aboutT">操作說明</h2>
<h3>轉動與縮放</h3>
<table class="keys"><thead><tr><th></th><th>滑鼠</th><th>觸控</th><th>鍵盤（先點一下骨骼）</th></tr></thead><tbody>
<tr><th>換視角</th><td>按住左鍵拖曳</td><td>一指拖曳</td><td>方向鍵</td></tr>
<tr><th>平移</th><td>按住右鍵拖曳</td><td>兩指一起拖曳</td><td>Shift＋方向鍵</td></tr>
<tr><th>放大、縮小</th><td>滾輪</td><td>兩指張開、合攏</td><td>＋、−</td></tr>
<tr><th>看這是哪塊骨</th><td>指到骨頭上；在「查骨名」點一下</td><td>在「查骨名」點一下</td><td>在搜尋框輸入骨名</td></tr>
</tbody></table>
<p>轉亂了想回到原來的角度：「觀修」點一下左側目前這一節，「查骨名」按「復位」。</p>
<h3>觀修</h3>
<ul>
<li>畫面上方選經文：《禪祕要法經》或《釋禪波羅蜜》，亮著的是目前這一部。</li>
<li>《禪祕要法經》依卷上：第一觀由左腳大趾觀到半身白骨，第二觀觀頭骨與全身，第十觀節節分解。</li>
<li>腳趾十四塊骨分成十四節，一節觀一塊：由大趾到小趾，每一趾由趾端往腳掌。經文下方的十四個圓點就是這十四節，點了可以直接跳過去。</li>
<li>《釋禪波羅蜜》依《釋禪波羅蜜次第法門》卷十的「初背捨」，分五段：先觀腫脹，次見白骨，再觀骨骨相拄（分兩段），最後鍊骨放光。</li>
<li>腫脹與膿爛用淡色的人形輪廓表示：觀到的地方鼓起來，皮肉脫落時由頭往下淡去。這裡不畫出血肉。</li>
<li>正在觀的骨最白，觀過的留著微光，還沒觀的只剩淡影。</li>
<li>「引導觀想」依設定的停留時間往下一節走，中間每隔幾秒緩緩換一個角度看這一區的骨頭；間隔在「更多」裡改，也可以選「不換」。</li>
<li>想在某個角度多看一會兒，按「暫停」<span class="mouse">（或空白鍵）</span>，畫面就停在那裡，還可以自己轉動細看；按「繼續」接著播放。</li>
<li>「靜觀」收起經文，只留骨骼。<span class="mouse">動一下滑鼠或</span>碰一下畫面，會出現「暫停」、姿勢切換和「回到經文」。</li>
<li>「站｜坐」切換姿勢，亮著的是目前的姿勢。「坐」讓整副白骨由站立改成跏趺坐，兩手結定印，左手在右手上，依的是《禪祕要法經》卷上「結跏趺坐……左手著右手上」。「查骨名」也可以切換。</li>
<li>「男｜女」切換男性與女性的白骨，亮著的是目前這一副；姿勢與正在觀的這一節都留著。女性的骨骼第一次按下時才下載。</li>
<li>盤腿坐時按「引導觀想」，會從白骨自己的眼睛往下看正在觀的骨，每隔幾秒偏左、偏右或俯近一些。頭骨與全身自己看不到，改成面對面看；脊骨、肩這類自己看不清楚的，改從身外看。</li>
<li class="mouse">鍵盤左右鍵可以換上一節、下一節。</li>
<li id="aboutVoice" hidden>「念經文」用你在本站選的音色，把這一節的經文念出來。</li>
</ul>
<h3>查骨名</h3>
<ul>
<li>可以查現代骨名、俗名與部位（膝蓋、手腕）、經文用字（臗骨、脇骨）和英文。</li>
<li>點模型上的骨頭，也會告訴你它的名稱。「拆開」把骨節推遠，藏在裡面的骨才看得到。</li>
</ul>
<h3>請留意</h3>
<ul>
<li>古今骨名的對應、俗名、說明和「觀想提示」是編者整理的（八色光的顏色與排法也是），不是經文，供參考。經文以「一節、二節、三節、五節」說腳趾，這裡一節配一趾，第四趾依次補上，再細分到每一塊骨；經文由膝直接說到臗，這裡在中間分出「大腿骨」一節，引同一句經文；踝骨取距骨與跟骨；「半身」取左半身。</li>
<li>經中說三百六十三解，與現代所說的 206 塊，算法不同。</li>
<li>6 塊聽小骨太小，沒有模型，查到時標出它所在的顳骨。尾骨與薦骨的交界是近似的。牙齒、籽骨與軟骨有顯示，但不計入 206。</li>
<li>白骨觀宜依經教並親近善知識修習。身心若感到不安，請先停下來。</li>
</ul>
<h3>出處</h3>
<p>經文：<span id="aboutSutra">《禪祕要法經》卷上，大正藏第 15 冊 No. 613</span>；<span id="aboutBeishe">《釋禪波羅蜜次第法門》卷十，大正藏第 46 冊 No. 1916</span>。</p>
<p>骨骼模型：BodyParts3D, © The Database Center for Life Science, licensed under <a href="https://creativecommons.org/licenses/by/4.0/" target="_blank" rel="noopener">CC BY 4.0</a>。經 Human Atlas 與 Dagno 整理，本站再減面並切開尾骨。女性的頸部以下取自 <a href="https://zenodo.org/records/22833546" target="_blank" rel="noopener">OpenSkeleton</a>（CC BY 4.0），由往生者的電腦斷層掃描製成，本站擺成站姿並減面；頭骨沿用前述模型，按女性身材縮小。3D 顯示：three.js（MIT）。</p>
</div></dialog>
<noscript><div class="doc"><p>3D 骨骼需要開啟 JavaScript。以下是觀修次第與骨名。</p>${TEXTS.map((t) => `<h3>${e(t.cite)}</h3><ol>${stepList(t)}</ol>`).join('')}${names}</div></noscript>
<script type="application/json" id="boneInfo">${data}</script>
<script defer src="${asset('i18n/content-terms.js')}"></script>
<script defer src="${asset('i18n/display-script.js')}"></script>
<script defer src="${asset('bone-names.js')}"></script>
<script defer src="${asset('bone-texts.js')}"></script>
<script defer src="${asset('bone-veil.js')}"></script>
<script defer src="${asset('bone-pose.js')}"></script>
<script defer src="${asset('bone-scatter.js')}"></script>
<script defer src="${asset('bone-frame.js')}"></script>
<script defer src="${asset('bone-voice.js')}"></script>
<script defer src="${asset('bone-view.js')}" data-three="${asset('vendor/three/three-bones.min.js')}" data-model="${asset('vendor/bones/bones-model.js')}" data-female="${asset('vendor/bones/bones-female.js')}" data-opencc="${asset('vendor/opencc/t2cn.js')}" data-app="${e(APP_VERSION)}"></script>
</body></html>`;
}

/**
 * @param {{ getTree: () => Promise<Array>, getMdRoot: () => string, theme: { name: string, css: string } }} deps
 *   theme：預設主題與各主題的顏色（lib/accounts.js 的 legalDefaultTheme()、LEGAL_THEME_CSS，與條款頁共用）
 */
async function handle(req, res, deps) {
  let info = null;
  try { info = await allSutras(await deps.getTree(), deps.getMdRoot()); } catch (_) { /* 經庫讀不到：頁面照開 */ }
  const html = renderHtml(info, req, deps.theme);
  sendCompressed(req, res, 200, Object.assign({
    'Content-Type': 'text/html; charset=utf-8',
    'Cache-Control': 'no-cache'
  }, SECURITY_HEADERS), Buffer.from(html, 'utf8'));
}

module.exports = { ROUTE, isBoneRoute, handle, findSutraPath, locateSteps, renderHtml };
