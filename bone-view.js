/* ================================================================
   mdWebview — 白骨觀 3D 骨骼頁（bone-view.js）

   只有 /bones 頁載入（lib/bone-page.js）。舞台（three.js）、觀修次第、查骨名、網址狀態。
   骨名與查詢比對在 bone-names.js，可以選的經文與各節在 bone-texts.js，脹想的人形輪廓在 bone-veil.js，念經文在 bone-voice.js，盤腿坐的骨骼位置在 bone-pose.js，「節節解」散落的位置在 bone-scatter.js，取景的計算在 bone-frame.js。
   three.js（vendor/three）與骨骼模型（vendor/bones，約 1.4 MB）由這支檔案載入，其他頁不會下載。
   畫面只在需要時重畫，省電。
   ================================================================ */
(function () {
  'use strict';
  const self = document.currentScript;
  const INFO = JSON.parse(document.getElementById('boneInfo').textContent);
  const { BONES, REGIONS, BY, norm, find, seekWords } = window.MdwBoneNames, { TEXTS, textOf, ...PLAN } = window.MdwBoneTexts, POSE = window.MdwBonePose, SCATTER = window.MdwBoneScatter, FRAME = window.MdwBoneFrame;

  // 從本站別頁點進來的，「返回」回到原來的位置；直接開這一頁的就回首頁
  {
    const home = document.getElementById('home');
    let from = null;
    try { from = document.referrer && new URL(document.referrer); } catch (_) { /* 沒有來源頁 */ }
    if (from && from.origin === location.origin && from.pathname !== location.pathname && history.length > 1) {
      if (from.search) document.getElementById('homeText').textContent = '返回';
      home.addEventListener('click', e => { if (e.metaKey || e.ctrlKey || e.shiftKey || e.button) return; e.preventDefault(); history.back(); });
    }
  }
  for (const [id, el] of [['chanmi', 'aboutSutra'], ['beishe', 'aboutBeishe']]) {
    const own = INFO.sutras[id], box = document.getElementById(el); if (!own) continue;
    const at = own.steps[0], a = document.createElement('a');
    a.href = `/?file=${encodeURIComponent(own.path)}${at ? `&line=${at.line}` : ''}`;
    a.textContent = box.textContent;
    box.replaceChildren(a);
  }

  // 簡體顯示：和閱讀頁共用同一個設定（i18n/boot.js 已先判斷並隱藏畫面，轉好再顯示）
  const root0 = document.documentElement;
  if (root0.getAttribute('data-display-script') === 'hans' && window.mdDisplayScript) {
    window.mdDisplayScript.load(self.dataset.opencc)
      .then(() => window.mdDisplayScript.enable(root0))
      .catch(() => { /* 載入失敗就照繁體顯示 */ })
      .finally(() => root0.setAttribute('data-t2s-ready', '1'));
  }

  const script = src => new Promise((ok, no) => {
    const s = document.createElement('script');
    s.src = src; s.onload = ok; s.onerror = () => { s.remove(); no(new Error(src)); };
    document.head.append(s);
  });
  Promise.all([script(self.dataset.three), script(self.dataset.model)]).then(main, () => {
    const box = document.getElementById('load'), b = document.createElement('button');
    b.textContent = '重新載入'; b.onclick = () => location.reload();
    box.replaceChildren('骨骼模型沒有載入成功，請檢查網路後再試一次。', b);
  });

  function main() {
  const THREE = window.THREE, { OrbitControls } = THREE;
  const $ = id => document.getElementById(id);
  const esc = s => String(s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
  const calm = matchMedia('(prefers-reduced-motion: reduce)').matches;
  // 直放的手機、平板：經文在下、次第在左。橫放的手機很矮，用左右並排（條件和 bone-view.css 的兩段 @media 一致）
  const narrow = matchMedia('(max-width:599px),(max-width:820px) and (min-height:481px)'), phone = () => narrow.matches;
  const count = r => BONES.filter(b => r === 'all' || b.region === r).reduce((n, b) => n + (b.pair ? 2 : 1), 0);
  const ids = re => BONES.filter(b => re.test(b.id)).map(b => b.id);

  // 目前這部經與它的各節；換經文時由 pickText() 一起換掉
  let TEXT = TEXTS[0], STEPS = TEXT.steps;
  const viewOf = i => PLAN.viewOf(TEXT, i), sideOf = i => PLAN.sideOf(TEXT, i), groupOf = i => PLAN.groupOf(TEXT, i);
  const isToe = i => viewOf(i) === 'toe', lookOf = i => STEPS[i][7]?.look;
  /** 這塊骨在哪一節：先找目前這一段，再找整部。 */
  const stepOf = id => { const own = STEPS.findIndex((s, i) => groupOf(i) === groupOf(st.step) && s[3].includes(id) && s[3].length < 100); return own >= 0 ? own : STEPS.findIndex(s => s[3].includes(id)); };

  const st = { mode: 'observe', scope: 'all', sel: null, side: 'L', q: '', only: false, step: 0, labels: true, cart: true, ex: 0, still: false, play: false, paused: false, hold: false, secs: 20, turn: 8, more: false, voice: 'off', sit: false, sex: 'm' };

  // ── 舞台 ──
  const stage = $('stage');
  let renderer;
  try { renderer = new THREE.WebGLRenderer({ antialias: true, alpha: true, preserveDrawingBuffer: false }); }
  catch (_) { $('load').textContent = '這個瀏覽器沒有開啟 WebGL，無法顯示 3D 骨骼。骨名仍可查詢，經文仍可閱讀。'; }
  const sph = new THREE.Vector3(), scene = new THREE.Scene(), cam = new THREE.PerspectiveCamera(28, 1, .01, 30), root = new THREE.Group();
  scene.add(root);
  scene.add(new THREE.HemisphereLight(0xdfe8ff, 0x2b2a33, .85));
  for (const [c, i, x, y, z] of [[0xfff3df, 1.75, 1.5, 2.6, 2.5], [0x9db7ff, 1.3, -2.5, 1.2, -2], [0xffffff, .3, -2, .6, 2]]) { const l = new THREE.DirectionalLight(c, i); l.position.set(x, y, z); cam.add(l); }
  scene.add(cam);

  const veil = window.MdwBoneVeil.create(THREE);
  const M = []; // {mesh,key,side,kind,center,mat}
  // 男、女兩副白骨：各有自己的網格、關節與包圍盒，切換時換掉 M 與 body
  const BODIES = {};
  let body;
  let BOX = {}; // 目前姿勢下每塊骨的包圍盒，鍵為 id+側
  /** 把剛載入的模型檔（window.BONE_PARTS、BONE_BIN，女性另有 BONE_JOINTS）做成一副白骨。 */
  function build(key) {
    const list = [], group = new THREE.Group();
    const bin = Uint8Array.from(atob(window.BONE_BIN), c => c.charCodeAt(0)).buffer; window.BONE_BIN = '';
    const where = {};
    for (const b of BONES) if (b.parts) for (const [s, w] of b.pair ? [['L', 'Left'], ['R', 'Right']] : [['', '']]) for (const p of b.parts(w)) where[p.toLowerCase()] = [b.id, s];
    let o = 0;
    for (const [n, vc, ic, ...bb] of window.BONE_PARTS) {
      const q = new Uint16Array(bin, o, vc * 3); o += vc * 6;
      const idx = new Uint16Array(bin, o, ic); o += ic * 2;
      const c = [0, 1, 2].map(i => (bb[i] + bb[i + 3]) / 2), pos = new Float32Array(vc * 3);
      for (let i = 0; i < pos.length; i++) { const k = i % 3; pos[i] = bb[k] + q[i] / 65535 * (bb[k + 3] - bb[k]) - c[k]; }
      const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.BufferAttribute(pos, 3)); g.setIndex(new THREE.BufferAttribute(idx, 1)); g.computeVertexNormals();
      const hit = where[n.toLowerCase()], kind = hit ? 'bone' : /disk|costal/i.test(n) ? 'cart' : /tooth/.test(n) ? 'tooth' : 'ses';
      const mat = new THREE.MeshStandardMaterial({ color: 0xf0eadb, roughness: .72, metalness: 0, transparent: true });
      const mesh = new THREE.Mesh(g, mat); mesh.position.set(...c); group.add(mesh);
      const it = { mesh, mat, n, kind, id: hit?.[0], side: hit ? hit[1] : /left/i.test(n) ? 'L' : /right/i.test(n) ? 'R' : '', c: new THREE.Vector3(...c), op: 1, col: new THREE.Color(0xf0eadb), em: 0, to: null };
      it.p = it.c.clone(); it.q = mesh.quaternion.clone(); // 目前姿勢下的位置與旋轉（c 是站姿）
      // 牙齒跟著上下頜骨，籽骨跟著第一蹠骨
      it.host = kind === 'tooth' ? (/upper/.test(n) ? 'maxilla' : 'mandible') : kind === 'ses' ? 'mt1' : it.id;
      it.seg = POSE.segOf(it.host, it.side);
      mesh.userData = it; list.push(it);
    }
    BODIES[key] = { list, group, joints: window.BONE_JOINTS, boxes: {}, pts: {} }; window.BONE_JOINTS = undefined;
  }
  function wear(key) { body = BODIES[key]; M.splice(0, M.length, ...body.list); root.clear(); root.add(body.group); }
  build('m'); wear('m');
  // ── 姿勢：poseNow 0 站、1 盤腿坐 ──
  let poseNow = 0;
  function pose(t) {
    poseNow = t; const at = POSE.at(t, body.joints);
    for (const m of M) if (m.seg) { const { q, t: d } = at[m.seg]; m.q.set(...q); m.p.copy(m.c).applyQuaternion(m.q).add(sph.set(...d)); }
  }
  /** 站姿、坐姿各算一次包圍盒與取景用的點，鏡頭依「要去的姿勢」取景。 */
  function measure(sit) {
    const boxes = body.boxes;
    if (!boxes[sit]) {
      const b = boxes[sit] = {}, pts = body.pts[sit] = { all: [] }, was = poseNow, v = new THREE.Vector3(); pose(sit ? 1 : 0);
      for (const m of M) if (m.kind === 'bone') { const k = m.id + m.side, a = m.mesh.geometry.attributes.position, box = b[k] ??= new THREE.Box3(); const own = pts[k] ??= [], every = Math.max(1, a.count / 48 | 0);
        for (let i = 0; i < a.count; i++) { box.expandByPoint(v.fromBufferAttribute(a, i).applyQuaternion(m.q).add(m.p)); if (i % every === 0) { own.push(v.x, v.y, v.z, 0); pts.all.push(v.x, v.y, v.z, 0); } } }
      pose(was);
    }
    BOX = boxes[sit];
  }
  /** 「節節解」散落在地的位置，第一次觀到時才算；每副白骨各一份。 */
  function fallen() {
    if (!body.fallen) {
      const ms = body.list.filter(m => m.kind !== 'cart'), g = m => m.mesh.geometry;
      SCATTER.scatter(ms.map(m => ({ key: m.host + m.side, c: m.c.toArray(), v: g(m).attributes.position.array, f: g(m).index.array }))).forEach((d, i) => { ms[i].drop = { q: ms[i].q.clone().set(...d.q), p: new THREE.Vector3(...d.p), wait: d.wait }; });
      body.fallen = []; const v = new THREE.Vector3();
      for (const m of ms) { const a = g(m).attributes.position; for (let i = 0; i < a.count; i += Math.max(1, a.count / 48 | 0)) { v.fromBufferAttribute(a, i).applyQuaternion(m.drop.q).add(m.drop.p); body.fallen.push(v.x, v.y, v.z, 0); } }
    }
    return body.fallen;
  }
  const apart = () => st.mode === 'observe' && viewOf(st.step) === 'apart';
  const SMALL = { malleus: 1, incus: 1, stapes: 1 };
  const real = id => SMALL[id] ? 'temporal' : id;
  const boxOf = (list, side) => { const b = new THREE.Box3(); for (const i of list) { const r = real(i); for (const s of BY[r].pair ? (side === 'B' ? ['L', 'R'] : [side]) : ['']) if (BOX[r + s]) b.union(BOX[r + s]); } return b; };
  /** 這些骨頭表面的點，給取景用。swell：外面多一層人形輪廓；ex：「拆開」推遠了多少。 */
  function ptsOf(list, side, swell, ex) {
    const out = [], c = ex && core();
    for (const i of list) {
      const r = real(i), pad = swell ? window.MdwBoneVeil.fleshOf(r) * window.MdwBoneVeil.swollen(r) : 0;
      for (const s of BY[r].pair ? (side === 'B' ? ['L', 'R'] : [side]) : ['']) {
        const p = body.pts[st.sit][r + s]; if (!p) continue;
        const d = ex ? spread(BOX[r + s].getCenter(new THREE.Vector3()), c, ex) : sph.set(0, 0, 0);
        for (let k = 0; k < p.length; k += 4) out.push(p[k] + d.x, p[k + 1] + d.y, p[k + 2] + d.z, pad);
      }
    }
    return out;
  }

  let ctrl, eyed = false, upright = false, dirty = true, flight = null, last = 0;
  const paint = () => { dirty = true; };
  if (renderer) {
    renderer.setPixelRatio(Math.min(devicePixelRatio, 2));
    stage.prepend(renderer.domElement);
    const cv = renderer.domElement; cv.tabIndex = 0; cv.addEventListener('webglcontextrestored', paint); cv.setAttribute('role', 'img'); cv.setAttribute('aria-label', '人體骨骼模型。拖曳換視角，右鍵或兩指拖曳平移，滾輪或兩指縮放；方向鍵換視角，Shift 加方向鍵平移，加減鍵縮放。');
    ctrl = new OrbitControls(cam, cv); ctrl.enableDamping = !calm; ctrl.dampingFactor = .12; ctrl.minDistance = .12; ctrl.maxDistance = 14; ctrl.zoomToCursor = false;
    ctrl.addEventListener('change', paint); ctrl.addEventListener('start', () => { flight = null; upright = true; armView(); $('tip').hidden = true; });
    new ResizeObserver(() => { size(); aim(true); }).observe(stage);
    cv.addEventListener('keydown', e => {
      const pan = e.shiftKey && { ArrowLeft: [1, 0], ArrowRight: [-1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] }[e.key];
      if (pan) { // Shift＋方向鍵平移：骨頭往按的方向移動
        e.preventDefault(); e.stopPropagation(); flight = null; upright = true; armView();
        const far = cam.position.distanceTo(ctrl.target) * .05, d = new THREE.Vector3().setFromMatrixColumn(cam.matrix, 0).multiplyScalar(pan[0] * far).addScaledVector(new THREE.Vector3().setFromMatrixColumn(cam.matrix, 1), pan[1] * far);
        cam.position.add(d); ctrl.target.add(d); paint(); return;
      }
      const a = { ArrowLeft: [-.15, 0], ArrowRight: [.15, 0], ArrowUp: [0, -.12], ArrowDown: [0, .12] }[e.key];
      if (a || e.key === '+' || e.key === '=' || e.key === '-') { e.preventDefault(); e.stopPropagation();
        const v = cam.position.clone().sub(ctrl.target), s = new THREE.Spherical().setFromVector3(v);
        if (a) { s.theta += a[0]; s.phi = Math.min(3, Math.max(.1, s.phi + a[1])); } else s.radius = Math.min(14, Math.max(.12, s.radius * (e.key === '-' ? 1.15 : .87)));
        flight = null; upright = true; armView(); cam.position.copy(ctrl.target).add(new THREE.Vector3().setFromSpherical(s)); paint(); }
    });
  }
  let W = 1, Hh = 1;
  function size() { W = stage.clientWidth || 1; Hh = stage.clientHeight || 1; renderer.setSize(W, Hh, false); cam.aspect = W / Hh; $('lines').setAttribute('viewBox', `0 0 ${W} ${Hh}`); }

  // 經文或工具占掉的邊，鏡頭要避開
  function inset() {
    if (st.mode === 'observe' && !st.still) return phone() ? { l: innerWidth < 600 ? 34 : 120, r: 8, t: 50, b: Math.min($('say').offsetHeight || 270, Hh * .78) - 34 } : { l: Math.min(170, $('rail').offsetWidth || 170), r: ($('say').offsetWidth || Math.min(W * .38, 440)) + 6, t: 14, b: 16 };
    if (st.mode === 'names') return st.labels ? (W < 560 ? { l: 76, r: 76, t: 10, b: 58 } : { l: 170, r: 170, t: 18, b: 66 }) : { l: 10, r: 10, t: 14, b: 60 };
    return { l: 10, r: 10, t: 16, b: 16 };
  }
  const DIR = { f: [.12, .06, 1], b: [-.25, .12, -1], s: [1, .1, .45], t: [.35, .8, 1] };
  /** 畫面的空位：把鏡頭中心移到空位正中，回傳空位的半寬、半高除以畫面半高。 */
  function room() {
    const p = inset(); cam.setViewOffset(W, Hh, (p.r - p.l) / 2, (p.b - p.t) / 2, W, Hh);
    return [Math.max(80, W - p.l - p.r) / Hh, Math.max(80, Hh - p.t - p.b) / Hh];
  }
  /** 從 dir 的方向看 pts，每一點都在空位裡（bone-frame.js）；spin：靜觀時會慢慢轉，轉到哪裡都要裝得下。 */
  function fly(pts, dir, minR, now, secs = 1.1, spin = false) {
    if (!renderer || !pts.length) return;
    const k = Math.tan(FOV * Math.PI / 360), [wx, wy] = room(), all = apart() || st.ex ? [] : body.pts[st.sit].all;
    const f = spin ? FRAME.fit(pts, dir, k * wx, k * wy, minR, true) : FRAME.clear(pts, all, dir, k * wx, k * wy, minR);
    travel({ t: new THREE.Vector3(...f.t), p: new THREE.Vector3(...f.p), fov: FOV, up: UP }, now, secs);
  }
  /** 鏡頭移到 to：t 看的點、p 鏡頭位置、fov 視角寬窄、up 畫面的上方。 */
  function travel(to, now, secs = 1.1) {
    const was = eyed; eyed = !!to.eye;
    if (now || calm) { ctrl.target.copy(to.t); cam.position.copy(to.p); cam.fov = to.fov; cam.up.copy(to.up); flight = null; }
    else if (was || eyed) {
      // 進出自觀的視角：從身側繞到頭頂後上方，再越過頭頂到臉前（或反過來），不從骨頭中間穿過；在臉前換角度則直接移過去
      const a = cam.position.toArray(), p = to.p.toArray();
      flight = { a: ctrl.target.clone(), way: was === eyed ? [a, p] : eyed ? POSE.wayIn(a, p) : POSE.wayIn(p, a).reverse(), was, to, k: 0, secs: was === eyed ? secs : Math.max(secs, 5), fov: cam.fov, up: cam.up.clone() };
    } else {
      // 繞著目標走弧線（走直線會從骨頭中間穿過去），左右取近的那一邊
      const from = new THREE.Spherical().setFromVector3(cam.position.clone().sub(ctrl.target)), end = new THREE.Spherical().setFromVector3(to.p.clone().sub(to.t));
      const turn = Math.atan2(Math.sin(end.theta - from.theta), Math.cos(end.theta - from.theta));
      flight = { a: ctrl.target.clone(), from, end, turn, to, k: 0, secs, fov: cam.fov, up: cam.up.clone() };
    }
    cam.updateProjectionMatrix(); paint();
  }
  const swing = new THREE.Spherical();
  const soft = x => { x = Math.min(1, Math.max(0, x)); return x * x * (3 - 2 * x); };
  function glide(dt) {
    const f = flight; f.k = Math.min(1, f.k + dt / f.secs);
    const e = f.k * f.k * f.k * (f.k * (f.k * 6 - 15) + 10); // 起步與停下都是緩的
    if (f.way) {
      // 快到臉前時，畫面上方才由頭頂轉成身前
      const u = f.was === !!f.to.eye ? e : soft((f.k - (f.was ? .3 : .45)) / .25);
      ctrl.target.lerpVectors(f.a, f.to.t, e); cam.position.set(...POSE.curve(f.way, f.k));
      cam.fov = f.fov + (f.to.fov - f.fov) * e; cam.updateProjectionMatrix(); cam.up.lerpVectors(f.up, f.to.up, u).normalize();
      if (f.k === 1) flight = null;
      return;
    }
    swing.set(f.from.radius + (f.end.radius - f.from.radius) * e, f.from.phi + (f.end.phi - f.from.phi) * e, f.from.theta + f.turn * e);
    ctrl.target.lerpVectors(f.a, f.to.t, e); cam.position.setFromSpherical(swing).add(ctrl.target);
    if (cam.fov !== f.to.fov) { cam.fov = f.fov + (f.to.fov - f.fov) * e; cam.updateProjectionMatrix(); }
    cam.up.lerpVectors(f.up, f.to.up, e).normalize();
    if (f.k === 1) flight = null;
  }
  // 自動播放時輪流看的角度：[繞著骨頭轉多少度, 抬高多少度]，每次往同一個方向轉，五個角度剛好一圈
  const VIEWS = [[0, 0], [75, 8], [150, 28], [225, 4], [300, 16]];
  let view = 0;
  function turned(dir) {
    if (!view) return dir;
    const [az, up] = VIEWS[view], s = new THREE.Spherical().setFromVector3(new THREE.Vector3(...dir));
    s.theta += az * Math.PI / 180; s.phi = Math.max(.35, s.phi - up * Math.PI / 180);
    return new THREE.Vector3().setFromSpherical(s).toArray();
  }
  /** 正在自動播放，或播放中按了暫停。 */
  const touring = () => st.play || st.paused;

  // ── 盤腿坐的自動播放：自觀 ──
  // 鏡頭放在白骨眼睛前方（離臉約 8 公分，不碰到骨頭），低頭看正在觀的骨；每次換視角只是頭偏左、偏右、俯近、抬高，不繞到身外。
  // 頭骨與全身自己看不到，改在正前方與眼同高相對而看，左右略作變化。
  const FOV = 28, UP = new THREE.Vector3(0, 1, 0), AHEAD = new THREE.Vector3(0, .35, 1).normalize();
  const FACE = [0, 16, 7, -16, -7];
  const selfView = () => st.sit && st.mode === 'observe' && touring();
  const MAX_K = .7; // 眼睛最多看這麼寬（視角一半的正切，約 70 度），再寬就變形
  /** 從自己的眼睛看 pts；看不到（在背後、或寬得裝不下）就回 null，改從身外看。頭、脊骨、肩本來就看不到。 */
  function gaze(pts, c, minR) {
    if (!selfView() || /skull|whole|apart|spine|upperarm/.test(viewOf(st.step))) return null;
    const [wx, wy] = room(), from = i => { const eye = POSE.eyeAt(c, i); return { eye, ...FRAME.look(pts, eye, AHEAD.toArray(), wx, wy, minR) }; };
    const flat = from(0); if (flat.k > MAX_K) return null;
    let g = from(view); if (g.k > MAX_K) g = flat; // 俯近了裝不下，就留在原來的位置看
    return { t: new THREE.Vector3(...g.t), p: new THREE.Vector3(...g.eye), fov: Math.atan(Math.max(.1, g.k)) * 360 / Math.PI, up: AHEAD, eye: true };
  }
  /** 盤腿坐查四肢的骨：手、腳由上往下看，其他由斜上方看。 */
  const seatDir = region => /hand|foot/.test(region) ? POSE.TOP : DIR.t;
  const SV = { all: 'f', skull: 'f', spine: 's', thorax: 'f', arm: 'f', hand: 'f', leg: 'f', foot: 't' };
  /** 觀腳趾時五趾一起取景，才看得出是哪一趾。 */
  const TOES = ids(/^o\d/);
  function aim(now, secs) {
    if (!renderer) return;
    if (st.mode === 'observe') {
      const s = STEPS[st.step], all = s[3].length > 100, like = viewOf(st.step), side = sideOf(st.step), away = d => side === 'R' ? [-d[0], d[1], d[2]] : d;
      const spin = st.still && !touring() && !calm, toe = like === 'toe', swell = /swell|rot|open/.test(lookOf(st.step));
      if (apart()) return fly(fallen(), turned([.12, 1.15, 1]), .3, now, fall < 1 ? 4.5 : secs, spin); // 散落在地，由斜上方看；鏡頭跟著骨頭落下
      if (st.still && !touring() || all && !selfView()) return fly(ptsOf(ids(/./), 'B', swell), turned(DIR.f), .2, now, secs, spin);
      const list = toe ? TOES : s[3], pts = ptsOf(list, side, swell), eye = gaze(pts, boxOf(list, side).getCenter(sph).toArray(), .12);
      if (eye) return travel(eye, now, secs);
      if (selfView() && /skull|whole/.test(like)) return fly(pts, [Math.sin(FACE[view] * Math.PI / 180), .04, Math.cos(FACE[view] * Math.PI / 180)], .2, now, secs);
      const seat = st.sit && POSE.SEAT[like];
      if (seat) return fly(pts, turned(away(seat[0])), seat[1], now, secs);
      const v = toe ? [.3, 1.1, 1] : /instep|ankle/.test(like) ? [.75, .55, 1] : like === 'spine' ? [.95, .1, .5] : [.35, .1, 1];
      return fly(pts, turned(away(v)), toe ? .1 : /instep|ankle|knee/.test(like) ? .18 : .3, now, secs);
    }
    if (st.sel) { const b = BY[st.sel], size = boxOf([st.sel], st.side).getSize(sph).length(), d = st.sit && POSE.segOf(real(st.sel), 'L') ? seatDir(b.region) : DIR[b.view]; return fly(ptsOf([st.sel], st.side), st.side === 'R' ? [-d[0], d[1], d[2]] : d, Math.max(.1, size * 1.7), now, secs); }
    const hits = hitSet();
    const list = hits ? [...hits] : BONES.filter(b => st.scope === 'all' || b.region === st.scope).map(b => b.id);
    const one = !hits && (st.scope === 'hand' || st.scope === 'foot');
    fly(ptsOf(list, one ? 'L' : 'B', false, st.ex / 100), !hits && st.sit && /hand|leg|foot/.test(st.scope) ? seatDir(st.scope) : DIR[hits ? 'f' : SV[st.scope]], hits ? .35 : .1, now, secs);
  }

  // ── 每塊骨的外觀 ──
  const C = { bone: new THREE.Color(0xf0eadb), white: new THREE.Color(0xffffff), done: new THREE.Color(0x9aa5b8), ghost: new THREE.Color(0x8fa3c8), red: new THREE.Color(0xe0573e), cart: new THREE.Color(0x8a9bb8) };
  function look() {
    const obs = st.mode === 'observe', s = STEPS[st.step], full = obs && s[3].length > 100;
    // 正在觀的與觀過的骨，記成「代號＋側」。禪祕要法經由足到頭是一整路，釋禪波羅蜜每一段重新觀起
    const part = obs && lookOf(st.step), cur = marks([st.step]), before = marks(STEPS.map((_, i) => i).filter(i => i < st.step && (!STEPS[i][7] || groupOf(i) === groupOf(st.step))));
    const sel = st.sel && real(st.sel), hits = hitSet();
    for (const m of M) {
      let col = C.bone, op = 1, em = 0; const id = m.host, mid = m.side === '' || (id && !BY[id].pair);
      if (obs) {
        const left = mid || m.side === 'L' || (id && BY[id].region === 'skull'), at = mid ? id : id + m.side;
        if (part) [col, op, em] = staged(part, m, cur.has(at), before.has(at));
        else if (st.still && !touring() || full) { col = C.white; em = .03; if (m.kind === 'cart') { col = C.cart; op = apart() ? 0 : .4; } }
        else if (m.kind === 'cart') op = 0;
        else if (cur.has(at)) { col = C.white; em = .1; }
        else if (before.has(at)) { col = C.done; op = .5; }
        else { col = C.ghost; op = isToe(st.step) && left && BY[id]?.region === 'foot' ? .4 : .17; } // 觀腳趾時整隻左腳淡淡顯出來，才看得出是哪一節
      } else {
        const inS = m.kind === 'cart' ? (st.scope === 'all' || (/disk/i.test(m.n) ? st.scope === 'spine' : st.scope === 'thorax')) : st.scope === 'all' || (BY[id].region === st.scope && !((st.scope === 'hand' || st.scope === 'foot') && m.side === 'R'));
        if (m.kind === 'cart') { col = C.cart; op = st.cart && inS ? .55 : 0; } else if (!inS) { col = C.ghost; op = .07; }
        if (hits && m.kind !== 'cart') { if (hits.has(m.id)) { col = C.red; em = .1; } else if (op > .5) op = .3; }
        if (sel) { if (m.id === sel && (!m.side || st.side === 'B' || m.side === st.side)) { col = C.red; op = 1; em = .1; } else if (st.only || SMALL[st.sel]) { op = m.kind === 'cart' ? 0 : st.only ? 0 : .07; col = C.ghost; } else if (op > .5 && m.kind !== 'cart') op = near(m, sel) ? .5 : 1; }
      }
      m.to = { col, op, em }; m.wait = part === 'peel' ? fromTop(m) : 0;
      if (calm) { m.col.copy(col); m.op = op; m.em = em; }
    }
    veil.set(M, /swell|rot|open|peel/.test(part) ? m => skin(part, m, cur, before) : null, calm);
    halo(obs && STEPS[st.step][7]?.halo || ''); explode(); paint();
  }
  /** 這幾節觀的骨：{ 代號＋側 }；成對的骨照這一節看的那一側，不分左右的（正中的骨、牙齒）用代號。 */
  function marks(list) {
    const out = new Set();
    for (const i of list) for (const id of STEPS[i][3]) { out.add(id); for (const w of sideOf(i) === 'B' || BY[id].region === 'skull' ? ['L', 'R'] : [sideOf(i)]) out.add(id + w); }
    return out;
  }
  const topOf = m => m.p.y, PEEL_SECS = 5;
  /** 「從頭剝落至足」：愈高的地方愈先開始，由頭到足約五秒。 */
  const fromTop = m => { const hi = st.sit ? 1.65 : 1.7, lo = st.sit ? .75 : 0; return PEEL_SECS * Math.min(1, Math.max(0, (hi - topOf(m)) / (hi - lo))); };
  /** 《釋禪波羅蜜》各段的骨：[顏色, 濃淡, 發亮]。 */
  function staged(part, m, now, done) {
    if (m.kind === 'cart') return [C.cart, /peel|glow/.test(part) ? .4 : 0, .03];
    if (part === 'swell' || part === 'rot') return [C.ghost, now ? .34 : .16, 0];
    if (part === 'open') return now ? [C.white, 1, .12] : done ? [C.white, .9, .03] : [C.ghost, .16, 0];
    if (part === 'glow') return [C.white, 1, now ? .3 : .06];
    if (part === 'prop') return now ? [C.white, 1, .12] : [C.done, done ? .55 : .3, 0];
    return [C.white, 1, .03];
  }
  /** 人形輪廓：腫脹的一段逐處鼓起；見白骨的一段，裂開的地方先沒有皮肉。 */
  function skin(part, m, cur, before) {
    const at = m.id + m.side, now = cur.has(at), done = before.has(at);
    if (part === 'swell') return { op: now ? .95 : done ? .6 : .26, swell: now || done };
    if (part === 'rot') return { op: .32, swell: true };
    if (part === 'open') return { op: now || done ? 0 : .3 };
    return { op: 0, wait: fromTop(m) };
  }
  /** 八色光：在骨骼後面的一圈光（bone-view.css 的 #halo），中心跟著眉間或胸口。 */
  let haloAt = '';
  function halo(at) { haloAt = at; $('halo').hidden = !at; $('halo').dataset.at = at; }
  function placeHalo() {
    if (!haloAt) return;
    const m = M.find(x => x.id === (haloAt === 'brow' ? 'nasal' : 't8')), far = cam.position.distanceTo(m.mesh.position);
    v3.copy(m.mesh.position); if (haloAt === 'brow') { v3.x = 0; v3.y += .02; }
    v3.project(cam);
    const size = (haloAt === 'brow' ? .62 : 2.5) / far / Math.tan(cam.fov * Math.PI / 360) * Hh / 2;
    $('halo').style.transform = `translate(${((v3.x + 1) / 2 * W - size / 2).toFixed(1)}px,${((1 - v3.y) / 2 * Hh - size / 2).toFixed(1)}px)`;
    $('halo').style.width = $('halo').style.height = size.toFixed(1) + 'px';
  }
  /** 查到好幾種骨、還沒選定時，模型上一起標出來。 */
  function hitSet() {
    if (st.mode !== 'names' || st.sel || !st.q) return null;
    const r = find(st.q);
    return r && r.length ? new Set(r.map(h => real(h.b.id))) : null;
  }
  // 選取的骨若藏在別的骨裡面，讓同一區的骨半透明
  const DEEP = new Set(['ethmoid', 'vomer', 'palatine', 'concha', 'sphenoid', 'lacrimal']);
  const near = (m, sel) => DEEP.has(sel) && BY[m.host]?.region === 'skull';
  let exNow = 0, fall = 0; // fall：「節節解」散落的進度，0 完整、1 落定
  const FALL_SECS = 3.5;
  /** 「拆開」以哪一點為中心推開。 */
  function core() {
    const sc = st.mode === 'names' ? st.scope : 'all';
    return sc === 'all' ? new THREE.Vector3(0, st.sit ? 1.15 : .95, 0) : boxOf(BONES.filter(b => b.region === sc).map(b => b.id), sc === 'hand' || sc === 'foot' ? 'L' : 'B').getCenter(new THREE.Vector3());
  }
  /** 位置在 p 的骨，拆開 v（0～1）時從中心 c 推遠多少。 */
  function spread(p, c, v) {
    const d = p.clone().sub(c);
    return st.mode === 'names' && st.scope !== 'all' ? d.multiplyScalar(v * 1.1) : new THREE.Vector3(d.x * 1.1, d.y * .55, d.z * 1.2).multiplyScalar(v);
  }
  function explode() {
    const v = exNow / 100, c = core();
    for (const m of M) {
      m.mesh.position.copy(m.p); m.mesh.quaternion.copy(m.q);
      if (fall && m.drop) { const [k, y] = SCATTER.drop(fall, m.drop.wait), { p, q } = m.drop; m.mesh.position.set(m.p.x + (p.x - m.p.x) * k, m.p.y + (p.y - m.p.y) * y, m.p.z + (p.z - m.p.z) * k); m.mesh.quaternion.slerp(q, k); continue; }
      if (v) m.mesh.position.add(spread(m.p, c, v));
    }
  }

  function tick(t) {
    requestAnimationFrame(tick);
    if (document.hidden) return;
    const dt = Math.min(.05, (t - last) / 1000); last = t; let busy = dirty;
    if (flight) { glide(dt); upright = false; busy = true; }
    else if (upright && cam.up.y < .9999) { cam.up.lerp(UP, Math.min(1, dt * 6)).normalize(); busy = true; } // 讀者自己轉動時，畫面緩緩擺正
    const to = st.sit ? 1 : 0;
    if (poseNow !== to) { pose(calm ? to : to ? Math.min(1, poseNow + dt / POSE_SECS) : Math.max(0, poseNow - dt / POSE_SECS)); explode(); busy = true; }
    const down = apart() ? 1 : 0;
    if (fall !== down) { fallen(); fall = calm ? down : down ? Math.min(1, fall + dt / FALL_SECS) : Math.max(0, fall - dt / FALL_SECS * 2); explode(); busy = true; }
    const goal = st.mode === 'observe' ? 0 : st.ex;
    if (Math.abs(goal - exNow) > .2) { exNow = calm ? goal : exNow + (goal - exNow) * Math.min(1, dt * 3.5); explode(); busy = true; } else if (exNow !== goal) { exNow = goal; explode(); busy = true; }
    const k = Math.min(1, dt * 6);
    if (veil.step(M, dt)) busy = true;
    for (const m of M) if (m.wait > 0) { m.wait -= dt; busy = true; } else if (m.to && (Math.abs(m.op - m.to.op) > .004 || Math.abs(m.em - m.to.em) > .004 || Math.abs(m.col.r - m.to.col.r) + Math.abs(m.col.b - m.to.col.b) > .006)) { m.op += (m.to.op - m.op) * k; m.em += (m.to.em - m.em) * k; m.col.lerp(m.to.col, k); busy = true; }
    ctrl.autoRotate = st.still && !touring() && !st.hold && !calm; ctrl.autoRotateSpeed = .9; ctrl.update(dt || .016);
    if (busy || dirty || st.still) draw();
  }
  function draw() {
    dirty = false;
    for (const m of M) { m.mesh.visible = m.op > .02; m.mat.opacity = m.op; m.mat.transparent = m.op < .97; m.mat.depthWrite = m.op > .45; m.mat.color.copy(m.col); m.mat.emissive.copy(m.col).multiplyScalar(m.em); }
    veil.sync(M); renderer.render(scene, cam); placeHalo(); tags();
  }

  // ── 舞台上的骨名標示 ──
  const MAIN = ['frontal', 'mandible', 'clavicle', 'sternum', 'rib5', 'humerus', 'l3', 'radius', 'ulna', 'hip', 'sacrum', 'capitate', 'femur', 'patella', 'tibia', 'fibula', 'talus', 'mt3', 'scapula', 'parietal', 'zygomatic', 'c4', 'o1D', 'f3D'];
  const MAINNAME = { rib5: '肋骨', l3: '腰椎', c4: '頸椎', capitate: '腕骨', mt3: '蹠骨', o1D: '趾骨', f3D: '指骨' };
  const v3 = new THREE.Vector3();
  let tagEls = new Map(), HID = new Set(), hidAt = '', hidT = 0;
  function tags() {
    let list = [];
    if (st.mode === 'names' && st.labels) {
      const hits = hitSet();
      if (st.sel) list = [st.sel];
      else if (hits) list = [...hits].filter(id => BY[id].parts);
      else if (st.scope === 'all') list = MAIN;
      else { list = BONES.filter(b => b.region === st.scope && b.parts).map(b => b.id); if (st.scope === 'thorax') list.unshift(...list.splice(-1, 0)); }
    }
    const cap = Math.floor((Hh - 96) / (phone() ? 25 : 28)), L = [], R = [], mid = (inset().l + W - inset().r) / 2;
    for (const id of list) {
      const b = BY[id], r = real(id);
      let side = !BY[r].pair ? '' : st.sel ? (st.side === 'B' ? 'L' : st.side) : 'L';
      if (!st.sel && BY[r].pair && (st.scope === 'all' || st.scope === 'thorax' || st.scope === 'skull') && list.indexOf(id) % 2) side = 'R';
      const m = M.find(x => x.id === r && x.side === side); if (!m) continue;
      v3.copy(m.mesh.position).project(cam); const x = (v3.x + 1) / 2 * W, y = (1 - v3.y) / 2 * Hh;
      if (x < 0 || x > W || y < 0 || y > Hh) continue;
      (x > (st.sel ? mid - 40 : mid) ? R : L).push({ id, side, x, y, t: list === MAIN && MAINNAME[id] || b.zh.replace(/（(手|足)）/, '') });
    }
    // 兩側輪流平衡
    for (const [a, b] of [[L, R], [R, L]]) while (a.length > b.length + 1 && a.length > 3) { a.sort((p, q) => a === L ? q.x - p.x : p.x - q.x); b.push(a.shift()); }
    let d = ''; const used = new Set();
    for (const [col, right] of [[L, 0], [R, 1]]) {
      col.length = Math.min(col.length, cap); col.sort((p, q) => p.y - q.y);
      const gap = phone() ? 25 : 28, top = 18, bot = Hh - 78; let y = top;
      for (const c of col) { c.ly = Math.max(y, Math.min(bot, c.y)); y = c.ly + gap; }
      for (let i = col.length - 1, lim = bot; i >= 0; i--) { col[i].ly = Math.min(col[i].ly, lim); lim = col[i].ly - gap; }
      for (const c of col) {
        let e = tagEls.get(c.id); if (!e) { e = document.createElement('button'); e.tabIndex = -1; e.t = e.textContent = c.t; e.onclick = () => pick(c.id, e.dataset.s || 'L'); $('labels').append(e); tagEls.set(c.id, e); e.w = 0; }
        if (e.t !== c.t) { e.t = e.textContent = c.t; e.w = 0; } e.dataset.s = c.side; e.className = c.id === st.sel ? 'on' : HID.has(c.id) ? 'hid' : ''; used.add(c.id); e.w ||= e.offsetWidth;
        const pad = phone() ? 4 : 18, lx = right ? W - pad - e.w : pad; e.style.transform = `translate(${lx}px,${c.ly - 13}px)`;
        const ax = right ? lx - 2 : lx + e.w + 2, el = right ? ax - 10 : ax + 10;
        d += `<path d="M${ax} ${c.ly}H${el}L${c.x.toFixed(1)} ${c.y.toFixed(1)}"/><circle cx="${c.x.toFixed(1)}" cy="${c.y.toFixed(1)}" r="2.5"${HID.has(c.id) ? ' class="hid"' : ''}/>`;
      }
    }
    for (const [k, e] of tagEls) if (!used.has(k)) { e.remove(); tagEls.delete(k); }
    $('lines').innerHTML = d;
    // 停下來之後再算哪些骨被擋在後面，名稱改成較淡、圓點改成空心
    const at = cam.position.toArray().map(n => n.toFixed(3)).join() + st.scope + st.sel + Math.round(exNow) + poseNow + fall;
    if (at !== hidAt) { hidAt = at; clearTimeout(hidT); hidT = setTimeout(() => occlude([...L, ...R]), 160); }
  }
  function occlude(cs) {
    const ms = M.filter(m => m.mesh.visible && m.op > .3 && m.kind !== 'cart').map(m => m.mesh), h = new Set();
    for (const c of cs) { pt.set(c.x / W * 2 - 1, 1 - c.y / Hh * 2); ray.setFromCamera(pt, cam); const u = ray.intersectObjects(ms, false)[0]?.object.userData; if (u && u.host !== real(c.id)) h.add(c.id); }
    HID = h; paint();
  }

  // ── 點選與滑過 ──
  const ray = new THREE.Raycaster(), pt = new THREE.Vector2();
  function under(e) { const r = stage.getBoundingClientRect(); pt.set((e.clientX - r.left) / W * 2 - 1, 1 - (e.clientY - r.top) / Hh * 2); ray.setFromCamera(pt, cam); const h = ray.intersectObjects(M.filter(m => m.mesh.visible && m.op > .3 && m.kind !== 'cart').map(m => m.mesh), false)[0]; return h?.object.userData; }
  const sideName = { L: '左', R: '右', '': '' };
  if (renderer) {
    let dn = null, hov = 0; const cv = renderer.domElement;
    cv.addEventListener('pointerdown', e => { dn = e.button || !e.isPrimary ? null : [e.clientX, e.clientY]; }); // 右鍵平移、雙指縮放不算點選
    cv.addEventListener('pointerup', e => {
      if (!dn || Math.hypot(e.clientX - dn[0], e.clientY - dn[1]) > 6) return void (dn = null); dn = null;
      if (st.still) return; // 靜觀時點畫面只叫出按鈕，由「回到經文」離開
      const m = under(e); if (st.mode === 'names') { if (m?.host) pick(m.host, m.side || 'L'); else if (st.sel) pick(null); }
      else if (m?.host && !st.play) { const i = stepOf(m.host); if (i >= 0) go(i); }
    });
    cv.addEventListener('pointermove', e => { if (e.pointerType !== 'mouse' || e.buttons || st.still) return; const now = performance.now(); if (now - hov < 50) return; hov = now;
      const m = under(e), t = $('tip'); t.hidden = !m?.host; cv.style.cursor = m?.host ? 'pointer' : 'grab';
      if (m?.host) { t.textContent = (m.kind === 'tooth' ? '牙齒' : m.kind === 'ses' ? '籽骨' : (sideName[m.side] + BY[m.host].zh)); const r = stage.getBoundingClientRect(); t.style.transform = `translate(${Math.min(W - t.offsetWidth - 4, e.clientX - r.left + 14)}px,${e.clientY - r.top + 16}px)`; } });
    cv.addEventListener('pointerleave', () => { $('tip').hidden = true; });
  }

  // ── 查骨名（比對在 bone-names.js）──
  const mk = (t, q) => { const i = norm(t).indexOf(norm(q)); return i < 0 || !q ? esc(t) : esc(t.slice(0, i)) + '<mark>' + esc(t.slice(i, i + q.trim().length)) + '</mark>' + esc(t.slice(i + q.trim().length)); };
  const row = (b, q, h) => `<button class="row" data-id="${b.id}" aria-current="${st.sel === b.id}"><b>${mk(b.zh, q || '')}</b><small>${h && h.w && h.w < 3 ? h.why + ' ' + mk(h.t, q) : mk(b.en, q || '')}</small></button>`;
  function list() {
    const r = find(st.q), box = $('list'); let html = '';
    if (r) html = r.length ? `<h2>找到 ${r.length} 種<span>「${esc(st.q)}」</span></h2>` + r.map(h => row(h.b, st.q, h)).join('') : `<p class="none">查不到「${esc(st.q)}」。可以改用部位來找，例如「腰」「腳背」，或直接點模型上的骨頭。</p>`;
    else for (const [k, n] of REGIONS.slice(1)) if (st.scope === 'all' || st.scope === k) html += `<h2>${n}<span>${count(k)} 塊</span></h2>` + BONES.filter(b => b.region === k).map(b => row(b)).join('');
    box.innerHTML = html; $('clr').hidden = !st.q;
    $('scopes').innerHTML = REGIONS.map(([k, n]) => `<button data-k="${k}" aria-pressed="${st.scope === k}">${n} ${count(k)}</button>`).join('');
  }
  function card() {
    const b = st.sel && BY[st.sel], el = $('card'); el.hidden = !b; if (!b) return;
    const i = stepOf(b.id), step = STEPS[i];
    el.innerHTML = `<div class="top"><div><h2>${b.zh}</h2><p class="en">${b.en}${b.pair ? '，左右各一' : '，單一塊'}</p></div><button id="x" aria-label="關閉這塊骨">×</button></div>
  <p>${b.desc}</p><dl><dt>又稱、部位</dt><dd>${b.alias.join('、') || '無'}</dd>${b.sutra ? `<dt>經文用字</dt><dd class="markdown-body">${b.sutra}</dd>` : ''}<dt>搜尋全藏</dt><dd>${seekWords(b).map(w => `<a class="markdown-body" href="/?search=${encodeURIComponent(w)}">${w}</a>`).join('、')}</dd></dl>
  ${SMALL[b.id] ? '<p class="en">這塊骨太小，目前的模型沒有收錄，圖上標出的是它所在的顳骨。</p>' : ''}
  ${i >= 0 ? `<button class="go" id="toStep">到觀修「${step[0]}」這一步</button>` : ''}
  <div class="seg">${b.pair ? [['L', '左'], ['R', '右'], ['B', '雙側']].map(([k, n]) => `<button data-s="${k}" aria-pressed="${st.side === k}">${n}</button>`).join('') : ''}<button id="only" aria-pressed="${st.only}">只看這塊</button></div>`;
  }
  function pick(id, side) {
    st.sel = id; if (id) st.side = BY[id].pair ? (side || 'L') : 'L'; else st.only = false;
    if (id && st.scope !== 'all' && BY[id].region !== st.scope) st.scope = 'all';
    card(); list(); look(); aim(); save();
    if (id) { if (phone()) $('panel').scrollTop = $('card').offsetTop - $('panel').offsetTop; else document.querySelector('.row[aria-current=true]')?.scrollIntoView({ block: 'nearest' }); }
  }
  let typed = 0;
  $('q').addEventListener('input', e => { st.q = e.target.value; if (st.sel) { st.sel = null; st.only = false; card(); } list(); clearTimeout(typed); typed = setTimeout(() => { look(); aim(); save(); }, 250); });
  $('q').addEventListener('keydown', e => { if (e.key === 'Enter' && !e.isComposing) { seek(st.q); } });
  $('clr').onclick = () => { st.q = $('q').value = ''; list(); look(); aim(); save(); $('q').focus(); };
  /** 查一個詞：只有一種骨正好叫這個名字就直接選它，有好幾種就列出來、在模型上一起標示。 */
  function seek(q) {
    st.q = $('q').value = q; st.scope = 'all'; st.only = false;
    const r = find(q) || [], k = norm(q), exact = r.filter(h => norm(h.t) === k);
    // 今名完全相同的優先：「脛骨」在經文裡兼指腓骨，但查的多半是脛骨
    const one = r.length === 1 ? r[0] : r.find(h => norm(h.b.zh) === k) || (exact.length === 1 ? exact[0] : null);
    pick(one ? one.b.id : null);
  }
  for (const b of $('hint').querySelectorAll('button')) b.dataset.q = b.textContent; // 簡體顯示會改寫按鈕上的字，查詢用原字
  $('hint').onclick = e => { if (e.target.tagName === 'BUTTON') { seek(e.target.dataset.q); if (phone()) $('panel').scrollTop = 0; } };
  $('list').onclick = e => { const r = e.target.closest('.row'); if (r) pick(r.dataset.id); };
  $('scopes').onclick = e => { const k = e.target.dataset.k; if (!k) return; st.scope = k; st.sel = null; st.only = false; st.q = $('q').value = ''; $('list').scrollTop = 0; card(); list(); look(); aim(); save(); };
  $('card').onclick = e => { const t = e.target; if (t.id === 'x') pick(null); else if (t.id === 'only') { st.only = !st.only; card(); look(); } else if (t.dataset.s) { st.side = t.dataset.s; card(); look(); aim(); } else if (t.id === 'toStep') { st.step = stepOf(st.sel); mode('observe'); } };
  $('bLab').onclick = e => { st.labels = !st.labels; e.target.setAttribute('aria-pressed', st.labels); aim(); };
  $('bCar').onclick = e => { st.cart = !st.cart; e.target.setAttribute('aria-pressed', st.cart); look(); };
  $('ex').oninput = e => { st.ex = +e.target.value; aim(); };
  $('bHome').onclick = () => { st.ex = 0; $('ex').value = 0; st.scope = 'all'; st.q = $('q').value = ''; pick(null); };

  // ── 站立／盤腿坐 ──
  const POSE_SECS = 4;
  let sexBusy = false;
  /** 換成男性或女性的白骨；女性模型第一次用到才下載。姿勢、正在觀的一節與鏡頭都留著。 */
  async function sex(k, now) {
    if (sexBusy || k === st.sex) return;
    if (!BODIES[k]) {
      sexBusy = true; poseButtons();
      try { await script(self.dataset.female); build(k); } catch (_) { note = '女性骨骼沒有載入成功，請檢查網路後再試一次。'; resay(); return; } finally { sexBusy = false; poseButtons(); }
    }
    st.sex = k; wear(k); if (fall) fallen(); measure(st.sit); pose(poseNow); poseButtons(); look();
    for (const m of M) { m.op = m.to.op; m.em = m.to.em; m.wait = 0; m.col.copy(m.to.col); }
    explode(); aim(now); save(); paint();
  }
  /** 「站｜坐」「男｜女」：兩個選項並排，亮著的是目前的狀態。觀修、查骨名、靜觀三處都由這裡產生。 */
  const PICKS = { sit: ['姿勢', [['0', '站', '站立'], ['1', '坐', '盤腿坐']]], sex: ['骨骼', [['m', '男', '男性'], ['f', '女', '女性']]] };
  const picked = k => k === 'sit' ? String(+st.sit) : st.sex;
  const picks = k => `<span class="picks" role="group" aria-label="${PICKS[k][0]}">${PICKS[k][1].map(([v, t, full]) => `<button data-${k}="${v}" aria-label="${full}" title="${full}" aria-pressed="${picked(k) === v}">${t}</button>`).join('')}</span>`;
  function poseButtons() {
    for (const k in PICKS) for (const b of document.querySelectorAll(`.picks [data-${k}]`)) b.setAttribute('aria-pressed', picked(k) === b.dataset[k]);
    for (const b of document.querySelectorAll('.picks [data-sex]')) { b.disabled = sexBusy; b.setAttribute('aria-busy', sexBusy && b.dataset.sex !== st.sex); }
  }
  for (const e of document.querySelectorAll('[data-picks]')) e.outerHTML = e.dataset.picks.split(' ').map(picks).join('');
  $('stage').addEventListener('click', e => {
    const b = e.target.closest?.('.picks button'); if (!b) return;
    if (b.dataset.sex) sex(b.dataset.sex); else if (b.dataset.sit && +b.dataset.sit !== +st.sit) sit(!st.sit);
  });
  function sit(on, now) {
    st.sit = on; measure(on); poseButtons();
    if (now) { pose(on ? 1 : 0); explode(); }
    look(); aim(now, POSE_SECS); save(); paint();
  }

  // ── 觀修 ──
  // 次第線上一格是一組（bone-texts.js groupOf）：腳趾十四節合成一格，釋禪波羅蜜一段一格；細分的圓點在經文區
  let RAIL = [];
  function rail() {
    RAIL = STEPS.map((_, i) => [i, groupOf(i)]).filter(([i, n]) => !i || n !== groupOf(i - 1));
    $('rail').innerHTML = RAIL.map(([i, n]) => `<button data-i="${i}" aria-label="${n}"><i></i><span>${n}</span></button>`).join('');
    $('rail').setAttribute('aria-label', TEXT === TEXTS[0] ? '觀修次第，由足至頭' : '觀修次第，由下往上');
  }
  /** 腳趾十四節：五趾各一組，由趾端往腳掌排，點了直接跳到那一節。 */
  function toeMap() {
    const toes = [];
    STEPS.forEach((s, i) => { if (isToe(i)) (toes[s[6][1] - 1] ??= []).push(i); });
    return `<div id="toes" role="group" aria-label="腳趾十四節">${toes.map(t => { const n = STEPS[t[0]][0].slice(0, -2); return `<span role="group" aria-label="${n}" style="--n:${t.length}"><small aria-hidden="true">${n}</small><b>${t.map(dot).join('')}</b></span>`; }).join('')}</div>`;
  }
  const dot = i => `<button id="toe${i}" data-toe="${i}" aria-label="${STEPS[i][0]}" title="${STEPS[i][0]}"${i < st.step ? ' class="done"' : i === st.step ? ' aria-current="step"' : ''}></button>`;
  /** 這一組不只一節時的圓點。 */
  function dots() {
    if (isToe(st.step) && TEXT === TEXTS[0]) return toeMap();
    const n = groupOf(st.step), own = STEPS.map((_, i) => i).filter(i => groupOf(i) === n);
    return own.length < 2 ? '' : `<div id="toes" class="one" role="group" aria-label="${n}，共 ${own.length} 節"><span><small>${n}　${own.indexOf(st.step) + 1}／${own.length}</small><b>${own.map(dot).join('')}</b></span></div>`;
  }
  $('rail').onclick = e => { const b = e.target.closest('button'); if (b) go(+b.dataset.i); };
  /** 經文出處：經庫有這部經就連到那一行。 */
  function cite(i) {
    const own = INFO.sutras[TEXT.id], at = own?.steps[i], t = TEXT === TEXTS[0] ? `${TEXT.cite}，${STEPS[i][2]}` : TEXT.cite;
    return `<cite class="markdown-body">${at ? `<a href="/?file=${encodeURIComponent(own.path)}&line=${at.line}">${t}</a>` : t}</cite>`;
  }
  const VOICE_TEXT = { off: '念經文', loading: '準備中…', playing: '停止念', rest: '停止念' };
  let hasVoice = false, note = '', drawn = '';
  function say() {
    const s = STEPS[st.step];
    const on = RAIL.findLastIndex(([i]) => i <= st.step);
    [...$('rail').children].forEach((b, i) => { b.className = (i < on ? 'done' : '') + (Math.abs(i - on) < 2 ? ' near' : ''); i === on ? b.setAttribute('aria-current', 'step') : b.removeAttribute('aria-current'); });
    // 經文與按鈕分開畫：按鈕列固定在經文區底部，內容沒變就不重畫，連按「下一節」不會落空
    $('sayText').innerHTML = `<div aria-live="polite"><h2>${s[0]}</h2><blockquote class="markdown-body">${s[1]}</blockquote>${cite(st.step)}${s[5] ? `<p class="guide"><b>觀想提示</b>${s[5]}</p>` : ''}</div>${dots()}<p class="now">今名：${s[4]}</p>${note ? `<p class="note" role="status">${note}</p>` : ''}`;
    $('sayText').scrollTop = note ? $('sayText').scrollHeight : 0;
    const ctl = `<label id="moreBox" ${st.more ? '' : 'hidden'}>引導觀想時換視角<select id="turn">${[5, 8, 15, 30, 0].map(n => `<option value="${n}" ${n === st.turn ? 'selected' : ''}>${n ? `每 ${n} 秒` : '不換'}</option>`).join('')}</select></label>
  <div class="main-row"><button id="pv" ${st.step ? '' : 'disabled'}>上一節</button><button class="main" id="nx">${st.step < STEPS.length - 1 ? '下一節' : '再觀'}</button><span class="auto"><button id="pl">${st.play ? '暫停' : st.paused ? '繼續' : '引導觀想'}</button><select id="sec" aria-label="引導觀想時，每節停留時間">${[10, 20, 60, 180].map(n => `<option value="${n}" ${n === st.secs ? 'selected' : ''}>${n < 60 ? n + ' 秒' : n / 60 + ' 分'}</option>`).join('')}</select></span></div>
  <div class="sub-row">${hasVoice ? `<button id="vo" aria-pressed="${st.voice !== 'off'}">${VOICE_TEXT[st.voice]}</button>` : ''}${picks('sit')}${picks('sex')}<button id="qt">靜觀</button><button id="more" aria-expanded="${st.more}" aria-controls="moreBox">更多</button></div>`;
    if (ctl !== drawn) $('ctl').innerHTML = drawn = ctl;
    if (phone()) document.body.style.setProperty('--say-h', $('say').offsetHeight + 'px'); // 經文長短不一，次第線與鏡頭讓出這麼高
  }
  let timer = 0, viewTimer = 0;
  // 念經文時，等念完才開始算停留時間
  function arm() { clearTimeout(timer); if (st.play && st.mode === 'observe' && st.voice !== 'loading' && st.voice !== 'playing') timer = setTimeout(() => { if (st.step < STEPS.length - 1) go(st.step + 1); else { st.play = false; armView(); resay(); held(); } }, st.secs * 1000); }
  /** 自動播放時，每隔 st.turn 秒緩緩轉到下一個角度。讀者自己轉動畫面就重新計時。 */
  function armView() {
    clearTimeout(viewTimer);
    if (st.play && st.turn && st.mode === 'observe') viewTimer = setTimeout(() => { view = (view + 1) % VIEWS.length; aim(false, 3); armView(); }, st.turn * 1000);
  }
  /** 自動／暫停／繼續。暫停時畫面停在當下的角度，不換視角也不往下一節，讀者可以自己轉動細看。 */
  function playPause() {
    st.play = !st.play; st.paused = !st.play;
    if (!st.play) { flight = null; paint(); } else if (st.sit) aim(false, 3); // 坐姿一開始播放就轉到自觀的視角
    resay(); look(); arm(); armView(); held();
  }
  /** 靜觀時的暫停：自動播放中就暫停播放，否則停住慢慢的轉動。 */
  function holdStill() { if (touring()) playPause(); else { st.hold = !st.hold; held(); } }
  function held() { const off = touring() ? !st.play : st.hold; $('hold').textContent = off ? '繼續' : '暫停'; }
  /** 重畫經文區，鍵盤焦點留在原來的按鈕上。 */
  function resay() { const f = document.activeElement?.id; say(); if (f && $('say').querySelector('#' + CSS.escape(f))) $(f).focus({ preventScroll: true }); }
  function go(i) { st.step = i; view = 0; armView(); note = ''; resay(); st.ex = 0; look(); aim(); if (st.voice !== 'off') voice.play(i); arm(); save(); }
  const voice = window.MdwBoneVoice.create({ sutra: INFO.sutras[TEXT.id], onState(s, msg) { st.voice = s; note = msg || ''; if (st.mode === 'observe') resay(); arm(); }, onDone() {} });
  const hear = () => { const t = TEXT; return voice.init().then(ok => { if (t !== TEXT) return; hasVoice = ok; if (ok) $('aboutVoice').hidden = false; if (st.mode === 'observe') resay(); }); };

  // ── 選經文 ──
  $('texts').innerHTML = `<span class="picks">${TEXTS.map(t => `<button data-text="${t.id}" title="${t.cite}">${t.name}</button>`).join('')}</span>`;
  $('texts').onclick = e => { const id = e.target.dataset.text; if (id && id !== TEXT.id) { pickText(id); go(0); } };
  /** 換一部經：次第、經文出處、朗讀都跟著換。呼叫後再 go() 到要看的那一節。 */
  function pickText(id) {
    TEXT = textOf(id); STEPS = TEXT.steps; st.step = 0; rail();
    for (const b of $('texts').querySelectorAll('button')) b.setAttribute('aria-pressed', b.dataset.text === TEXT.id);
    voice.use(INFO.sutras[TEXT.id]); hasVoice = false; hear();
  }
  $('say').onclick = e => { const k = e.target.id; if (e.target.dataset.toe) go(+e.target.dataset.toe); if (k === 'pv') go(st.step - 1); if (k === 'nx') go((st.step + 1) % STEPS.length); if (k === 'pl') playPause(); if (k === 'vo') { if (st.voice === 'off') { voice.unlock(); voice.play(st.step); } else voice.stop(); } if (k === 'qt') still(true); if (k === 'more') { st.more = !st.more; resay(); aim(); } };
  $('say').onchange = e => { if (e.target.id === 'sec') { st.secs = +e.target.value; arm(); } if (e.target.id === 'turn') { st.turn = +e.target.value; armView(); } };
  // 靜觀時只留兩顆按鈕，幾秒後隱去；動一下滑鼠、碰一下畫面或按鍵再出現
  let calmTimer = 0;
  function showCalm() { clearTimeout(calmTimer); $('calm').classList.remove('fade'); calmTimer = setTimeout(() => $('calm').classList.add('fade'), 4000); }
  function still(on) { st.still = on; st.hold = false; document.body.classList.toggle('still', on); $('calm').hidden = !on; if (on) { held(); showCalm(); } look(); requestAnimationFrame(() => aim()); }
  $('back').onclick = () => still(false);
  $('hold').onclick = () => { holdStill(); showCalm(); };
  for (const t of ['pointermove', 'pointerdown', 'keydown']) addEventListener(t, () => { if (st.still) showCalm(); });
  addEventListener('keydown', e => { if ($('about').open || /INPUT|SELECT/.test(e.target.tagName)) return; if (e.key === 'Escape') { if (st.still) still(false); else if (st.mode === 'names' && st.sel) pick(null); } if (e.key === ' ' && st.mode === 'observe' && !/^(BUTTON|A)$/.test(e.target.tagName)) { e.preventDefault(); if (st.still) holdStill(); else playPause(); } if (st.mode === 'observe' && e.target.tagName !== 'CANVAS') { if (e.key === 'ArrowRight' && st.step < STEPS.length - 1) go(st.step + 1); if (e.key === 'ArrowLeft' && st.step) go(st.step - 1); } });

  // ── 模式、網址、保留狀態 ──
  function mode(m, now) {
    if (st.still) still(false); if (m !== 'observe') { if (st.voice !== 'off') voice.stop(); st.play = st.paused = false; } view = 0; st.mode = m; armView(); if (m === 'observe') { st.sel = null; st.only = false; } st.ex = 0; $('ex').value = 0;
    const o = m === 'observe'; $('tObs').setAttribute('aria-selected', o); $('tNam').setAttribute('aria-selected', !o);
    $('panel').hidden = $('tools').hidden = o; $('rail').hidden = $('say').hidden = $('texts').hidden = !o; $('tip').hidden = true;
    say(); list(); card(); arm(); if (renderer) size(); look(); aim(now);
    save();
  }
  $('tObs').onclick = () => mode('observe'); $('tNam').onclick = () => mode('names');
  $('aboutBtn').onclick = () => $('about').showModal(); $('shut').onclick = () => $('about').close();
  $('about').onclick = e => { if (e.target === $('about')) $('about').close(); };

  /** 網址記住目前看到哪裡：/bones?step=knee、/bones?step=p-knee&text=beishe、/bones?bone=femur、/bones?q=髀骨，盤腿坐再加 pose=sit，重新整理或分享都回到同一處。 */
  function save() {
    let p = st.mode === 'observe' ? (st.step ? `?step=${STEPS[st.step][6]}` : '') + (TEXT === TEXTS[0] ? '' : `${st.step ? '&' : '?'}text=${TEXT.id}`) : st.sel ? `?bone=${st.sel}` : st.q ? `?q=${encodeURIComponent(st.q)}` : '?names';
    if (st.sit) p += (p ? '&' : '?') + 'pose=sit';
    if (st.sex === 'f') p += (p ? '&' : '?') + 'body=female';
    if (location.pathname + location.search !== '/bones' + p) history.replaceState(history.state, '', '/bones' + p);
  }
  function start() {
    const p = new URLSearchParams(location.search), q = (p.get('q') || '').slice(0, 40), bone = p.get('bone');
    pickText(p.get('text')); const step = PLAN.stepAt(TEXT, p.get('step')); if (step >= 0) st.step = step;
    st.sit = p.get('pose') === 'sit'; measure(st.sit); pose(st.sit ? 1 : 0); poseButtons();
    if (BY[bone]) { mode('names', true); pick(bone); } else if (q) { mode('names', true); seek(q); } else mode(p.has('names') ? 'names' : 'observe', true);
    aim(true);
    if (!renderer) return;
    $('load').hidden = true;
    for (const m of M) if (m.to) { m.op = m.to.op; m.em = m.to.em; m.col.copy(m.to.col); }
    requestAnimationFrame(tick);
    if (p.get('body') === 'female') sex('f', true);
  }
  // 測試與截圖用
  window.__view = { st, cam, ctrl, pick, seek, go, mode, pickText, get text() { return TEXT; }, still, sit, sex, pose, aim, draw, M, get poseNow() { return poseNow; }, look(v) { view = v; aim(true); draw(); }, settle() { flight = null; pose(st.sit ? 1 : 0); aim(true); exNow = st.mode === 'observe' ? 0 : st.ex; if (apart()) fallen(); fall = +apart(); explode(); for (const m of M) { m.wait = 0; if (m.veil) m.veil.wait = 0; if (m.to) { m.op = m.to.op; m.em = m.to.em; m.col.copy(m.to.col); } } veil.step(M, 99); ctrl.update(); draw(); } };
  start();

  }
})();
