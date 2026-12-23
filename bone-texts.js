/* ================================================================
   mdWebview — 白骨觀：可以選的經文（bone-texts.js）

   只有 /bones 頁載入（lib/bone-page.js）；純資料與純函式，Node 端（lib/bone-page.js、測試）直接 require。
   TEXTS 一部一筆：禪祕要法經的各節在 bone-names.js（STEPS），釋禪波羅蜜卷十「初背捨」的各節在這裡。
   各節的經文逐字取自《釋禪波羅蜜次第法門》卷十（T1916）；標題、今名、觀想提示是編者所擬。
   再加一部經：在 TEXTS 加一筆，lib/bone-page.js 會自己去經庫找出處與行號。
   ================================================================ */
(function (root) {
'use strict';
const names = typeof module !== 'undefined' && module.exports ? require('./bone-names.js') : root.MdwBoneNames;
const { BONES, STEPS } = names;
const ids = re => BONES.filter(b => re.test(b.id)).map(b => b.id);
const region = (...r) => BONES.filter(b => r.includes(b.region)).map(b => b.id);

const ALL = ids(/./), FOOT = region('foot'), LEG = region('foot', 'leg'), ARM = region('arm', 'hand'), SKULL = region('skull');
const ANKLE = ['talus', 'calcaneus'], SHIN = ['tibia', 'fibula'], TOES = ids(/^o\d/), SOLE = FOOT.filter(i => !TOES.includes(i) && !ANKLE.includes(i));
const NECK = ids(/^c\d$/), BACK = ids(/^t\d+$/), LOIN = [...ids(/^l\d$/), 'sacrum', 'coccyx'], RIBS = [...ids(/^rib/), 'sternum'];
const SHOULDER = ['clavicle', 'scapula'], FOREARM = ['humerus', 'radius', 'ulna'], WRIST = ids(/^(scaphoid|lunate|triquetral|pisiform|trapezium|trapezoid|capitate|hamate)$/), PALM = ids(/^mc/), FINGERS = ids(/^f\d/);

// 前七欄同 bone-names.js 的 STEPS：[標題, 經文, 哪一段, 骨的代號, 今名, 觀想提示, 代號]，第八欄：
//   look  畫面怎麼顯示：swell 脹想（人形輪廓鼓起）、rot 壞爛、open 皮肉裂開見骨、peel 從頭剝落、prop 骨骨相拄、glow 放光；沒寫就是全身白骨
//   side  看哪一側（沒寫是左）；like 鏡頭與坐姿角度照禪祕要法經的哪一節（toe、shin…）
//   halo  八色光從哪裡放出：brow 眉間、body 遍身
const SWELL = '脹想', OPEN = '見白骨', PROP1 = '相拄（足至肋）', PROP2 = '相拄（項至指）', GLOW = '鍊骨放光';
const BEISHE = [
  ['足大拇指', '諦觀足大拇指，想如大豆脹黑，亦如脚繭之相。', SWELL, ['o1D', 'o1P'], '大趾', '', 'sw-toe1', { look: 'swell', like: 'toe' }],
  ['二指至五指', '次觀二指，三、四、五指亦然。', SWELL, TOES.filter(i => !/^o1/.test(i)), '第二趾到小趾', '', 'sw-toes', { look: 'swell', like: 'toe' }],
  ['脚心、脚踵、脚踝', '次觀脚法，復見腫脹，乃至脚心、脚踵、脚踝', SWELL, [...SOLE, ...ANKLE], '腳掌、腳跟、腳踝', '', 'sw-foot', { look: 'swell', like: 'instep' }],
  ['𨄔膝、髀臗', '𨄔膝、髀臗，悉見腫脹。', SWELL, region('leg'), '小腿、膝、大腿、胯', '', 'sw-leg', { look: 'swell', like: 'shin' }],
  ['右脚', '次觀右脚亦如是。', SWELL, LEG, '右腳，由大趾到胯', '', 'sw-right', { look: 'swell', side: 'R', like: 'shin' }],
  ['腰脊腹背胸脇', '復當靜心諦想大小便道、腰脊、腹背、胸脇，悉見腫脹。', SWELL, [...LOIN, ...BACK, ...RIBS], '腰、背、腹、胸、兩脇', '', 'sw-trunk', { look: 'swell', side: 'B', like: 'ribs' }],
  ['左胛至五指', '復當靜心諦觀左胛、臂肘、腕掌、五指，悉見腫脹', SWELL, ARM, '左肩胛、手臂、手腕、手掌、手指', '', 'sw-arm', { look: 'swell', like: 'upperarm' }],
  ['右胛至五指', '乃至右胛亦復如是。', SWELL, ARM, '右肩胛到手指', '', 'sw-arm2', { look: 'swell', side: 'R', like: 'upperarm' }],
  ['頸項頭頷', '復當靜心諦觀頸項、頭頷，悉見腫脹。', SWELL, [...NECK, ...SKULL], '頸、頭、下巴', '', 'sw-head', { look: 'swell', side: 'B', like: 'skull' }],
  ['舉身腫脹', '舉身項直，如是從頭至足，從足至頭，循身觀察，但見腫脹，心生厭惡。', SWELL, ALL, '全身', '', 'sw-whole', { look: 'swell', side: 'B', like: 'whole' }],
  ['壞膿爛', '復當觀壞膿爛，血污不淨，大小便道蟲膿流出。腹既坼破，見諸內臟及三十六物臭爛不淨，心生厭惡', SWELL, ALL, '全身', '畫面只留淡淡的人形，不畫出膿爛；依經文在心中作想。', 'rot', { look: 'rot', side: 'B', like: 'whole' }],

  ['眉間', '諦觀眉間，想皮肉裂開，見白骨如爪大，的的分明。', OPEN, ['frontal', 'nasal'], '兩眉之間，額骨與鼻骨相接處', '', 'brow', { look: 'open', like: 'skull' }],
  ['額骨、髮際骨', '次當以心向上，裂開皮肉，即見額骨及髮際骨㘈然而開，即見骨相。', OPEN, ['frontal'], '額骨', '', 'forehead', { look: 'open', like: 'skull' }],
  ['頂骨、髑髏骨', '復觀頂骨，亦見皮肉脫落，髑髏骨出。', OPEN, SKULL, '頂骨與整個頭顱', '', 'crown', { look: 'open', like: 'skull' }],
  ['從頭剝落至足', '復當定心，從頭向下，想皮肉皆隨心漸漸剝落至足。', OPEN, ALL, '全身', '', 'peel', { look: 'peel', side: 'B', like: 'whole' }],
  ['骨人端坐', '皮肉既脫，但見骨人節節相拄，端坐不動。', OPEN, ALL, '全身 206 塊', '按「坐」，白骨就盤腿端坐。', 'sitting', { side: 'B', like: 'whole' }],

  ['指骨拄足骨', '諦觀此骨從因緣生，依因指骨以拄足骨', PROP1, [...TOES, ...SOLE], '趾骨、蹠骨與跗骨', '', 'p-foot', { look: 'prop', like: 'instep' }],
  ['足骨拄踝骨', '依因足骨以拄踝骨', PROP1, [...SOLE, ...ANKLE], '蹠骨與跗骨、距骨與跟骨', '', 'p-ankle', { look: 'prop', like: 'ankle' }],
  ['踝骨拄𨄔骨', '依因踝骨以拄𨄔骨', PROP1, [...ANKLE, ...SHIN], '距骨與跟骨、脛骨與腓骨', '', 'p-shin', { look: 'prop', like: 'shin' }],
  ['𨄔骨拄膝骨', '依因𨄔骨以拄膝骨', PROP1, [...SHIN, 'patella'], '脛骨與腓骨、髕骨', '', 'p-knee', { look: 'prop', like: 'shin' }],
  ['膝骨拄髀骨', '依因膝骨以拄髀骨', PROP1, ['patella', 'femur'], '髕骨、股骨', '', 'p-thigh', { look: 'prop', like: 'thigh' }],
  ['髀骨拄臗骨', '依因髀骨以拄臗骨', PROP1, ['femur', 'hip'], '股骨、髖骨', '', 'p-hip', { look: 'prop', like: 'hip' }],
  ['臗骨拄腰骨', '依因臗骨以拄腰骨', PROP1, ['hip', ...LOIN], '髖骨、薦骨、尾骨、腰椎', '', 'p-loin', { look: 'prop', side: 'B', like: 'spine' }],
  ['腰骨拄脊骨', '依因腰骨以拄脊骨', PROP1, [...LOIN, ...BACK], '腰椎、胸椎', '', 'p-spine', { look: 'prop', like: 'spine' }],
  ['脊骨拄肋骨', '依因脊骨以拄肋骨。', PROP1, [...BACK, ...RIBS], '胸椎、肋骨、胸骨', '', 'p-ribs', { look: 'prop', side: 'B', like: 'ribs' }],

  ['脊骨上拄項骨', '復因脊骨上拄項骨', PROP2, [...BACK, ...NECK], '胸椎、頸椎', '', 'p-neck', { look: 'prop', like: 'spine' }],
  ['項骨拄頷骨', '依因項骨以拄頷骨', PROP2, [...NECK, 'mandible', 'hyoid'], '頸椎、下頜骨', '', 'p-jaw', { look: 'prop', side: 'B', like: 'skull' }],
  ['頷骨拄牙齒，上有髑髏', '依因頷骨以拄牙齒，上有髑髏。', PROP2, SKULL, '下頜骨、牙齒、頭顱', '', 'p-skull', { look: 'prop', side: 'B', like: 'skull' }],
  ['項骨拄肩骨', '復因項骨以拄肩骨', PROP2, [...NECK, ...SHOULDER], '頸椎、鎖骨、肩胛骨', '', 'p-shoulder', { look: 'prop', like: 'upperarm' }],
  ['肩骨拄臂骨', '依因肩骨以拄臂骨', PROP2, [...SHOULDER, ...FOREARM], '鎖骨與肩胛骨、肱骨、橈骨、尺骨', '', 'p-arm', { look: 'prop', like: 'upperarm' }],
  ['臂骨拄腕骨', '依因臂骨以拄腕骨', PROP2, [...FOREARM, ...WRIST], '肱骨、橈骨、尺骨、腕骨', '', 'p-wrist', { look: 'prop', like: 'forearm' }],
  ['腕骨拄掌骨', '依因腕骨以拄掌骨', PROP2, [...WRIST, ...PALM], '腕骨、掌骨', '', 'p-palm', { look: 'prop', like: 'hand' }],
  ['掌骨拄指骨', '依因掌骨以拄指骨。', PROP2, [...PALM, ...FINGERS], '掌骨、指骨', '', 'p-finger', { look: 'prop', like: 'hand' }],
  ['無主無我', '如是展轉相依，有三百六十骨，一一諦觀，知大知小，知強知軟，共相依假，是中無主無我，何者是身見？', PROP2, ALL, '全身。經中的「三百六十骨」與現代的 206 塊算法不同', '', 'no-self', { side: 'B', like: 'whole' }],

  ['深鍊白骨', '從頭至足，從足至頭，循身諦觀，深鍊白骨，乃經百千許，遍骨人筋骨既盡，骨色如珂如貝，深觀不已，即見骨上白光煜爚。', GLOW, ALL, '全身', '', 'refine', { look: 'glow', side: 'B', like: 'whole' }],
  ['眉間白光', '即當諦觀眉間，當觀時亦見白光焴焴，悉來趣心。行者不取光相，但定心眉間。', GLOW, ['frontal', 'nasal'], '兩眉之間', '', 'brow-light', { look: 'glow', like: 'skull' }],
  ['眉間八色光', '即於眉間見八色光明旋轉而出，遍照十方，皆悉明淨。八色者，謂地、水、火、風、青、黃、赤、白。', GLOW, SKULL, '兩眉之間', '', 'eight', { look: 'glow', side: 'B', like: 'skull', halo: 'brow' }],
  ['次第觀髮際至頸項', '如是次第定心，觀髮際、頂、兩耳孔、眉骨、眼骨、鼻、口、齒、頷骨、頸項骨。', GLOW, [...SKULL, ...NECK], '頭顱各骨、頸椎', '', 'in-turn', { look: 'glow', side: 'B', like: 'skull', halo: 'brow' }],
  ['遍身放光', '行者攝心轉細，從頭至足，從足至頭，觀此骨人，悉見遍身放光，普照一切，悉皆明淨。', GLOW, ALL, '全身', '', 'radiant', { look: 'glow', side: 'B', like: 'whole', halo: 'body' }]
];

/** 每部經：id 用在網址（?text=），files 依序比對檔名，after 是從哪一句之後才開始找各節經文。 */
const TEXTS = [
  { id: 'chanmi', name: '禪祕要法經', cite: '《禪祕要法經》卷上', files: [/禪[祕秘]要法經/], steps: STEPS },
  { id: 'beishe', name: '釋禪波羅蜜', cite: '《釋禪波羅蜜次第法門》卷十，初背捨', files: [/^T1916\D.*釋禪波羅蜜/, /^《?釋禪波羅蜜次第法門》?\.md$/], after: '所言初背捨者', steps: BEISHE }
];

/** 網址的 text 值對應哪一部，認不得就是第一部。 */
const textOf = id => TEXTS.find(t => t.id === id) || TEXTS[0];
/** 網址的 step 值在這部經是第幾節，認不得回 -1。 */
const stepAt = (text, v) => text.steps === STEPS ? names.stepAt(v) : text.steps.findIndex(s => s[6] === v);
/** 次第線上的一格：禪祕要法經的腳趾十四節合成一格，其餘一節一格；釋禪波羅蜜一段一格。 */
const groupOf = (text, i) => text.steps !== STEPS ? text.steps[i][2] : names.isToe(i) ? '腳趾' : STEPS[i][0];
/** 這一節用哪種鏡頭角度：禪祕要法經各節的代號，腳趾一律是 toe。 */
const viewOf = (text, i) => text.steps[i][7]?.like || (text.steps === STEPS && names.isToe(i) ? 'toe' : text.steps[i][6]);
/** 這一節看哪一側：L、R，或 B 兩側都看。 */
const sideOf = (text, i) => text.steps[i][7]?.side || (/^(skull|whole|apart)$/.test(viewOf(text, i)) ? 'B' : 'L');

const api = { TEXTS, textOf, stepAt, groupOf, viewOf, sideOf };
if (typeof module !== 'undefined' && module.exports) module.exports = api;
else root.MdwBoneTexts = api;
})(typeof window !== 'undefined' ? window : globalThis);
