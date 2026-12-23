/* ================================================================
   mdWebview — 白骨觀：淡色的人形輪廓（bone-veil.js）

   只有 /bones 頁載入。《釋禪波羅蜜》初背捨的「脹想」「皮肉裂開」「從頭剝落」用它顯示身形：
   把每塊骨的網格沿表面往外推成一層薄殼，合起來就是淡淡的人形；鼓起來就是腫脹，淡去就是皮肉脫落。
   不畫肌肉、血色或膿爛。沒用到之前不建立任何網格，讀《禪祕要法經》時沒有額外負擔。
   畫法：先只寫深度、再畫邊緣較亮的薄殼，所以層層相疊的地方不會愈疊愈白，也看得到裡面的骨。
   ================================================================ */
(function (root) {
  'use strict';

  // 骨頭表面到皮膚大約多厚（公尺），先中先得
  const FLESH = [
    [/^(frontal|parietal|occipital|temporal|sphenoid|ethmoid)$/, .009], [/^(mandible|maxilla|zygomatic|nasal)$/, .012], [/^hyoid$/, .03],
    [/^c\d$/, .034], [/^t\d+$/, .03], [/^l\d$/, .085], [/^(sacrum|coccyx)$/, .05], [/^sternum$/, .018], [/^rib/, .017],
    [/^clavicle$/, .018], [/^scapula$/, .024], [/^humerus$/, .034], [/^(radius|ulna)$/, .024], [/^(mc|f)\d/, .007], [/^(scaphoid|lunate|triquetral|pisiform|trapezium|trapezoid|capitate|hamate)$/, .011],
    [/^hip$/, .05], [/^femur$/, .058], [/^patella$/, .014], [/^(tibia|fibula)$/, .038], [/^(talus|calcaneus)$/, .012], [/^o\d/, .006], [/./, .011]
  ];
  // 四肢的長骨兩頭厚薄不同：[下端, 上端] 是厚度的倍數，膝、踝、腕才會收細
  const TAPER = { femur: [.42, 1.12], tibia: [.32, 1.05], fibula: [.32, .9], humerus: [.62, 1.12], radius: [.45, 1.15], ulna: [.45, 1.15] };
  const fleshOf = id => FLESH.find(([re]) => re.test(id))[1];
  /** 腫脹時的厚度是平常的幾倍；手腳的皮肉薄，要鼓得多一些才看得出來。 */
  const swollen = id => { const f = fleshOf(id); return f < .012 ? 2 : f < .025 ? 1.8 : 1.5; };

  /** @param THREE 頁面上的 three.js（vendor/three） */
  function create(THREE) {
    /** 薄殼的材質：頂點沿法線推出 puff；正對鏡頭的面淡、邊緣亮。depth 為 true 時只寫深度。 */
    function material(puff, ends, half, depth) {
      const mat = new THREE.MeshStandardMaterial({ color: 0xb9c9ea, roughness: 1, metalness: 0, transparent: true, opacity: 0 });
      mat.colorWrite = !depth; mat.depthWrite = depth;
      mat.onBeforeCompile = s => {
        s.uniforms.puff = puff; s.uniforms.ends = { value: new THREE.Vector3(ends[0], ends[1], half) };
        s.vertexShader = s.vertexShader.replace('#include <common>', '#include <common>\nuniform float puff;\nuniform vec3 ends;').replace('#include <begin_vertex>', '#include <begin_vertex>\ntransformed += normalize(objectNormal) * puff * mix(ends.x, ends.y, smoothstep(-ends.z, ends.z * .45, position.y));');
        if (!depth) s.fragmentShader = s.fragmentShader.replace('#include <opaque_fragment>', 'float rim = 1. - abs(dot(normalize(normal), normalize(vViewPosition)));\noutgoingLight = diffuseColor.rgb * (.55 + .6 * rim);\ndiffuseColor.a *= .3 + .7 * rim * rim;\n#include <opaque_fragment>');
      };
      mat.customProgramCacheKey = () => 'bone-veil-' + depth;
      return mat;
    }
    function wrap(m) {
      const puff = { value: 0 }, g = m.mesh.geometry, ends = TAPER[m.id] || [1, 1]; g.computeBoundingBox();
      const half = Math.max(.001, g.boundingBox.max.y);
      const back = new THREE.Mesh(g, material(puff, ends, half, true)), skin = new THREE.Mesh(g, material(puff, ends, half, false));
      back.renderOrder = 1; skin.renderOrder = 2; back.frustumCulled = skin.frustumCulled = false; back.visible = skin.visible = false;
      m.mesh.parent.add(back, skin);
      return { back, skin, puff, op: 0, wide: fleshOf(m.id), to: { op: 0, wide: fleshOf(m.id) }, wait: 0 };
    }
    const bones = M => M.filter(m => m.kind === 'bone');

    /** look(m) 回傳 { op 濃淡, swell 是否腫脹, wait 幾秒後才開始變 }；look 為 null 就全部淡去。 */
    function set(M, look, now) {
      for (const m of bones(M)) {
        const l = look && look(m);
        if (!m.veil) { if (!l || !l.op) continue; m.veil = wrap(m); }
        const v = m.veil;
        v.to = { op: l ? l.op : 0, wide: fleshOf(m.id) * (l && l.swell ? swollen(m.id) : 1) }; v.wait = l && l.wait || 0;
        if (now) { v.op = v.to.op; v.wide = v.to.wide; v.wait = 0; }
      }
    }
    /** 往目標慢慢變；回傳還有沒有在動。 */
    function step(M, dt) {
      let busy = false;
      for (const m of M) {
        const v = m.veil; if (!v) continue;
        if (v.wait > 0) { v.wait -= dt; busy = true; continue; }
        if (Math.abs(v.op - v.to.op) < .003 && Math.abs(v.wide - v.to.wide) < 1e-4) { v.op = v.to.op; v.wide = v.to.wide; continue; }
        const k = Math.min(1, dt * 2.2); v.op += (v.to.op - v.op) * k; v.wide += (v.to.wide - v.wide) * k; busy = true;
      }
      return busy;
    }
    /** 畫之前呼叫：薄殼跟著骨頭的位置與姿勢。 */
    function sync(M) {
      for (const m of M) {
        const v = m.veil; if (!v) continue;
        v.back.visible = v.skin.visible = v.op > .01; if (!v.skin.visible) continue;
        for (const s of [v.back, v.skin]) { s.position.copy(m.mesh.position); s.quaternion.copy(m.mesh.quaternion); }
        v.puff.value = v.wide; v.skin.material.opacity = v.op;
      }
    }
    return { set, step, sync };
  }

  const api = { create, fleshOf, swollen };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.MdwBoneVeil = api;
})(typeof window !== 'undefined' ? window : globalThis);
