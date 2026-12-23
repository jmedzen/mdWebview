/* ================================================================
   mdWebview — 白骨觀：骨名資料、觀修次第、骨名查詢（bone-names.js）

   只有 /bones 頁載入（lib/bone-page.js）；純資料與純函式，Node 端（lib/bone-page.js、測試）直接 require。
   骨名一列一種骨：[代號, 名稱, 英文, 別名與俗名, 經文用字, 說明, 視角]。左右成對的骨以 pair 標記，共 206 塊。
   古今骨名的對應與說明文字是編者所擬，不是經文；經文（STEPS 的 quote）逐字取自《禪祕要法經》卷上（T0613）。
   ================================================================ */
(function (root) {
'use strict';
// 視角：f 正面、b 背面、s 側面、t 上方
const U = [];
const add = (region, pair, id, zh, en, alias, sutra, desc, view, parts) =>
  U.push({ region, pair, id, zh, en, alias: alias ? alias.split('、') : [], sutra: sutra || '', desc, view: view || 'f', parts });
const LR = n => side => [side + ' ' + n];
const one = (...n) => () => n;

// ── 頭顱 23＋舌骨與聽小骨（29 塊） ──
const S = (...a) => add('skull', ...a);
S(0,'frontal','額骨','Frontal bone','前額、額頭、腦門','頭骨','前額與眼眶上緣，合圍腦的前方。','f',one('Frontal bone'));
S(1,'parietal','頂骨','Parietal bone','頭頂、天靈蓋、顱頂、髑髏','頭骨','頭頂兩側，左右在正中相接成顱頂。','t',LR('parietal bone'));
S(1,'temporal','顳骨','Temporal bone','太陽穴、鬢骨、耳朵','頭骨','耳的周圍，中耳的三塊聽小骨就藏在裡面。','s',LR('temporal bone'));
S(0,'occipital','枕骨','Occipital bone','後腦、後腦勺、玉枕骨','頭骨','後腦與顱底，脊髓由它的大孔穿出，下接第一頸椎。','b',one('Occipital bone'));
S(0,'sphenoid','蝶骨','Sphenoid bone','顱底、蝴蝶骨','頭骨','形如展翅蝴蝶，橫在顱底中央，與多數顱骨相接。','s',one('Sphenoid bone'));
S(0,'ethmoid','篩骨','Ethmoid bone','鼻腔、眼窩','頭骨','兩眼之間、鼻腔頂部，質薄多孔。從外面幾乎看不到，可用「拆開」來看。','f',one('Ethmoid'));
S(1,'nasal','鼻骨','Nasal bone','鼻梁、鼻樑','頭骨','兩小片並排，構成鼻梁上段。','f',LR('nasal bone'));
S(1,'lacrimal','淚骨','Lacrimal bone','眼角、眼窩','頭骨','眼眶內側的薄片，是面部最小的骨。','f',LR('lacrimal bone'));
S(1,'zygomatic','顴骨','Zygomatic bone','顴、臉頰、頰骨','頭骨','臉頰隆起處，也是眼眶外下緣。','f',LR('zygomatic bone'));
S(1,'maxilla','上頜骨','Maxilla','上顎骨、上頷骨、上巴骨、上牙床','頭骨','上排牙齒所在，構成面部中央。','f',LR('maxilla'));
S(1,'palatine','腭骨','Palatine bone','顎骨、上顎、口蓋骨','頭骨','硬腭的後段，舌抵上腭時的後方。','s',LR('palatine bone'));
S(1,'concha','下鼻甲','Inferior nasal concha','鼻甲骨、鼻腔','頭骨','鼻腔側壁捲曲的薄骨。','f',LR('inferior nasal concha'));
S(0,'vomer','犁骨','Vomer','鼻中隔、梨骨','頭骨','形如犁頭，構成鼻中隔後下部。','s',one('Vomer'));
S(0,'mandible','下頜骨','Mandible','下顎骨、下頷骨、下巴、頷骨、牙車','頭骨','下巴，頭部唯一能大幅活動的骨。','f',one('Mandible'));
S(1,'malleus','鎚骨','Malleus','錘骨、聽小骨、耳朵','','中耳三塊聽小骨之一，貼著鼓膜。','s',null);
S(1,'incus','砧骨','Incus','聽小骨、耳朵','','中耳三塊聽小骨之一，在鎚骨與鐙骨之間。','s',null);
S(1,'stapes','鐙骨','Stapes','馬鐙骨、聽小骨、耳朵','','中耳三塊聽小骨之一，是全身最小的骨。','s',null);
S(0,'hyoid','舌骨','Hyoid bone','喉嚨、舌根','','喉的上方、舌根之下，呈馬蹄形，不與其他骨直接相接。','f',one('Hyoid bone'));

// ── 脊柱 26 ──
const N = ['一','二','三','四','五','六','七','八','九','十','十一','十二'];
const E = ['First','Second','Third','Fourth','Fifth','Sixth','Seventh','Eighth','Ninth','Tenth','Eleventh','Twelfth'];
const V = (...a) => add('spine', 0, ...a);
V('c1','第一頸椎（寰椎）','Atlas, C1','脖子、頸骨、項骨、寰椎、C1','頸骨','環形，沒有椎體，承托頭顱，點頭由此。','b',one('Atlas'));
V('c2','第二頸椎（樞椎）','Axis, C2','脖子、頸骨、項骨、樞椎、C2','頸骨','有一齒突插入寰椎，轉頭由此。','b',one('Axis'));
for (let i = 3; i <= 7; i++) V('c'+i,`第${N[i-1]}頸椎`,`${E[i-1]} cervical vertebra, C${i}`,`脖子、頸骨、項骨、C${i}`+(i===7?'、大椎':''),'頸骨',i===7?'低頭時頸後最突出的一節。':'頸部的脊椎骨。','b',one(E[i-1]+' cervical vertebra'));
for (let i = 1; i <= 12; i++) V('t'+i,`第${N[i-1]}胸椎`,`${E[i-1]} thoracic vertebra, T${i}`,`背、背骨、T${i}`,'脊骨',`上背的脊椎骨，兩側與第${N[i-1]}對肋骨相接。`,'b',one(E[i-1]+' thoracic vertebra'));
for (let i = 1; i <= 5; i++) V('l'+i,`第${N[i-1]}腰椎`,`${E[i-1]} lumbar vertebra, L${i}`,`腰、腰骨、L${i}`,'脊骨',i===5?'最低的腰椎，下接薦骨，承重最大。':'腰部的脊椎骨，椎體粗大，承受上半身重量。','b',one(E[i-1]+' lumbar vertebra'));
V('sacrum','薦骨','Sacrum','骶骨、薦椎、尻骨、屁股、骨盆','脊骨','五節薦椎長成一塊，嵌在兩側髖骨之間。','b',one('Sacrum'));
V('coccyx','尾骨','Coccyx','尾椎、尾閭、屁股','脊骨','脊柱最末端，三到五小節相連。','b',one('Coccyx'));

// ── 胸廓 25 ──
add('thorax',0,'sternum','胸骨','Sternum','胸口、劍突、胸骨柄','','胸前正中，由柄、體、劍突三段組成，上接鎖骨。','f',one('Manubrium','Body of sternum','Xiphoid process'));
for (let i = 1; i <= 12; i++) add('thorax',1,'rib'+i,`第${N[i-1]}肋骨`,`${E[i-1]} rib`,'肋、排骨、脇骨、胸廓','脇骨',
  i<=7?'前端以肋軟骨直接連到胸骨，稱真肋。':i<=10?'前端藉上一肋的軟骨間接連到胸骨，稱假肋。':'前端游離不接胸骨，稱浮肋。', i>10?'b':'f', LR(E[i-1].toLowerCase()+' rib'));

// ── 上肢（不含手）10、手 54 ──
const A = (...a) => add('arm', 1, ...a);
A('clavicle','鎖骨','Clavicle','鎖子骨、缺盆骨、肩膀','肩骨','胸骨到肩峰之間，橫在肩前，皮下可摸到全長。','f',LR('clavicle'));
A('scapula','肩胛骨','Scapula','琵琶骨、肩膀、肩甲骨','肩骨','背上方的三角形扁骨，與肱骨合成肩關節。','b',LR('scapula'));
A('humerus','肱骨','Humerus','上臂骨、臑骨、上臂、手臂','從肩至肘','上臂唯一的長骨，由肩至肘。','f',LR('humerus'));
A('radius','橈骨','Radius','前臂、手臂、下臂、臂骨','從肘至腕','前臂靠拇指一側，翻掌時繞著尺骨轉。','f',LR('radius'));
A('ulna','尺骨','Ulna','肘骨、手肘、前臂、手臂、下臂、臂骨','從肘至腕','前臂靠小指一側，上端就是手肘突起處。','f',LR('ulna'));
const H = (...a) => add('hand', 1, ...a), WR = '從腕至掌';
H('scaphoid','舟狀骨（手）','Scaphoid','手舟骨、手腕、腕骨',WR,'近側腕骨，靠拇指側，跌倒撐地最易骨折。','f',LR('scaphoid'));
H('lunate','月狀骨','Lunate','月骨、手腕、腕骨',WR,'近側腕骨，形如彎月，在正中。','f',LR('lunate'));
H('triquetral','三角骨','Triquetrum','手腕、腕骨',WR,'近側腕骨，靠小指側。','f',LR('triquetral'));
H('pisiform','豆狀骨','Pisiform','豌豆骨、手腕、腕骨',WR,'小如豆，在三角骨掌面，腕部小指側可摸到。','f',LR('pisiform'));
H('trapezium','大多角骨','Trapezium','大菱形骨、手腕、腕骨',WR,'遠側腕骨，托住拇指掌骨，拇指能對掌靠它。','f',LR('trapezium'));
H('trapezoid','小多角骨','Trapezoid','小菱形骨、手腕、腕骨',WR,'遠側腕骨，接食指掌骨。','f',LR('trapezoid'));
H('capitate','頭狀骨','Capitate','手腕、腕骨',WR,'最大的腕骨，在腕部正中。','f',LR('capitate'));
H('hamate','鉤狀骨','Hamate','鈎骨、手腕、腕骨',WR,'遠側腕骨，掌面有鉤狀突起。','f',LR('hamate'));
const FN = ['拇指','食指','中指','無名指','小指'], FE = ['thumb','index finger','middle finger','ring finger','little finger'];
for (let i = 0; i < 5; i++) H('mc'+(i+1),`第${N[i]}掌骨`,`${E[i]} metacarpal bone`,`手掌、掌骨、${FN[i]}`,'從腕至掌',`手掌內，接${FN[i]}。`,'f',LR(`${E[i].toLowerCase()} metacarpal bone`));
const PH = [['Proximal','近端','近節'],['Middle','中間','中節'],['Distal','遠端','末節']];
for (let i = 0; i < 5; i++) for (const [e, z, z2] of PH) { if (i === 0 && e === 'Middle') continue;
  H(`f${i+1}${e[0]}`,`${FN[i]}${z}指骨`,`${e} phalanx of ${FE[i]}`,`手指、指骨、${FN[i]}${z2}指骨`,'從掌至指端',`${FN[i]}的${e==='Proximal'?'第一節，接掌骨':e==='Middle'?'第二節':'最末節，指甲所在'}。`,'f',s => [`${e} phalanx of ${s.toLowerCase()} ${FE[i]}`]); }

// ── 下肢（不含足）10、足 52 ──
const L = (...a) => add('leg', 1, ...a);
L('hip','髖骨','Hip bone','臗骨、胯骨、骨盆、髂骨、坐骨、恥骨、坐骨結節','臗骨','由髂骨、坐骨、恥骨長成一塊。端坐時著地的就是坐骨。','f',LR('hip bone'));
L('femur','股骨','Femur','大腿骨、髀骨、大腿','','大腿的長骨，全身最長最強。','f',LR('femur'));
L('patella','髕骨','Patella','膝蓋骨、臏骨、膝蓋、膝骨','膝骨','膝前的小圓骨，包在肌腱之中。','f',LR('patella'));
L('tibia','脛骨','Tibia','小腿骨、小腿、脛、內踝','脛骨','小腿內側承重的長骨，下端內側即內踝。','f',LR('tibia'));
L('fibula','腓骨','Fibula','小腿、外踝、輔骨','脛骨','小腿外側的細長骨，下端即外踝。','s',LR('fibula'));
const F = (...a) => add('foot', 1, ...a), FT = '足趺';
F('talus','距骨','Talus','腳踝、踝骨、足踝','踝骨','在脛骨、腓骨之下，合成踝關節，把全身重量傳到足。','s',LR('talus'));
F('calcaneus','跟骨','Calcaneus','腳跟、足跟、踵骨、腳後跟','踝骨','腳跟，足部最大的骨。','s',LR('calcaneus'));
F('navicular','舟狀骨（足）','Navicular','足舟骨、足弓、腳背、跗骨',FT,'足弓內側，在距骨前方。','t',s=>[`Navicular bone of ${s.toLowerCase()} foot`]);
F('cuboid','骰骨','Cuboid','腳背、跗骨',FT,'足外側，在跟骨前方。','t',LR('cuboid bone'));
F('cun1','內側楔狀骨','Medial cuneiform','第一楔骨、腳背、跗骨',FT,'足弓內側，接第一蹠骨。','t',LR('medial cuneiform bone'));
F('cun2','中間楔狀骨','Intermediate cuneiform','第二楔骨、腳背、跗骨',FT,'三塊楔狀骨中最小的，接第二蹠骨。','t',LR('intermediate cuneiform bone'));
F('cun3','外側楔狀骨','Lateral cuneiform','第三楔骨、腳背、跗骨',FT,'接第三蹠骨。','t',LR('lateral cuneiform bone'));
const TN = ['大趾','第二趾','第三趾','第四趾','小趾'], TE = ['big toe','second toe','third toe','fourth toe','little toe'];
for (let i = 0; i < 5; i++) F('mt'+(i+1),`第${N[i]}蹠骨`,`${E[i]} metatarsal bone`,`跖骨、腳掌、腳背、${TN[i]}`,FT,`腳掌內，接${TN[i]}。`,'t',LR(`${E[i].toLowerCase()} metatarsal bone`));
for (let i = 0; i < 5; i++) for (const [e, z, z2] of PH) { if (i === 0 && e === 'Middle') continue;
  F(`o${i+1}${e[0]}`,`${TN[i]}${z}趾骨`,`${e} phalanx of ${TE[i]}`,`腳趾、趾骨、${TN[i]}${z2}趾骨${i===0?'、腳大指、大拇趾':''}`,i===0?'脚大指、脚五節':'脚五節',`${TN[i]}的${e==='Proximal'?'第一節，接蹠骨':e==='Middle'?'第二節':'最末節，趾甲所在'}。`,'t',s => [`${e} phalanx of ${s.toLowerCase()} ${TE[i]}`]); }

const REGIONS = [
  ['all','全身'],['skull','頭顱'],['spine','脊柱'],['thorax','胸廓'],['arm','肩臂'],['hand','手'],['leg','胯腿'],['foot','足']];
const BY = Object.fromEntries(U.map(b => [b.id, b]));

// ── 觀修次第：[標題, 經文, 第幾觀, 骨的代號, 今名, 觀想提示, 代號] ──
// 觀想提示是編者所擬，不是經文；代號用在網址（?step=thigh）、鏡頭與坐姿角度，之後再增減節數也不會錯位。
const ids = re => U.filter(b => re.test(b.id)).map(b => b.id);
// 腳趾十四節，一節一塊骨：由大趾到小趾，每一趾由趾端往腳掌。經文以「一節、二節、三節、五節」帶過，這裡一節配一趾；同一趾的各節引同一句。
const TOE_QUOTES = [
  ['先當繫念著左脚大指上，諦觀指半節，作泡起想，諦觀極使明了。', '次觀一節，令肉劈去，見指一節極令明了，如有白光。'],
  '觀一節已，次觀二節。', '觀二節已，次觀三節。', '觀三節已，心漸廣大，當觀五節。', '見脚五節如有白光，白骨分明。'];
const TOE_GUIDES = {
  o1D: '心念放在左腳大趾的趾端，趾甲底下這一節。想它起泡，泡破肉退，露出白淨的骨。',
  o1P: '由趾端往後一節，想肉從兩邊劈開。兩節相接，整隻大趾都是白骨。',
  o2D: '大趾觀明了，移到第二趾的趾端。這一節很小，先看清它的形狀，再想它白淨有光。',
  o2M: '往後一節，想肉向兩邊披開，露出中節，與趾端那一節相接。',
  o2P: '再往後一節，接到腳掌。第二趾三節都明了，再從趾端看一遍。',
  o3D: '移到正中的第三趾，仍從趾端觀起，想肉退去，只見一小節白骨。',
  o3M: '往後一節。心若跑開了，不必懊惱，輕輕帶回這一節骨上。',
  o3P: '再往後一節，接到腳掌。第三趾三節相連，節節白淨。',
  o4D: '經文說完三節，接著就說五節。第四趾照前面的方法，也從趾端觀起。',
  o4M: '往後一節，想肉向兩邊披開，見到中節，白淨如有光。',
  o4P: '再往後一節，接到腳掌。已觀過的四趾，都留著白光。',
  o5D: '移到最外側的小趾。趾端這一節細小，心要更細，看到分明為止。',
  o5M: '往後一節。小趾的中節很短，看清它與前後兩節相接的地方。',
  o5P: '最後一節，接到腳掌。五趾十四節都已觀過，再從大趾到小趾看一遍，心安住在白骨上。'
};
const TOES = TN.flatMap((toe, i) => ['D', 'M', 'P'].filter(k => BY[`o${i + 1}${k}`]).map(k => {
  const id = `o${i + 1}${k}`, q = TOE_QUOTES[i];
  return [toe + { D: '末節', M: '中節', P: '近節' }[k], Array.isArray(q) ? q[+(k === 'P')] : q, '第一觀', [id], BY[id].zh, TOE_GUIDES[id], id];
}));
const STEPS = [
  ...TOES,
  ['足趺', '令足趺肉兩向披，見足趺骨極令了了，見足趺骨白如珂雪。', '第一觀', [...ids(/^mt|^cun/), 'navicular', 'cuboid'], '蹠骨、楔狀骨、舟狀骨、骰骨', '', 'instep'],
  ['踝骨', '次觀踝骨，使肉兩向披，亦見踝骨極令皎白。', '第一觀', ['talus', 'calcaneus'], '距骨、跟骨', '', 'ankle'],
  ['脛骨', '次觀脛骨，使肉褫落，自見脛骨皎然大白。', '第一觀', ['tibia', 'fibula'], '脛骨、腓骨', '', 'shin'],
  ['膝骨', '次觀膝骨，亦使皎然分明。', '第一觀', ['patella'], '髕骨，即膝蓋骨', '', 'knee'],
  ['大腿骨', '次觀臗骨，亦使極白。', '第一觀', ['femur'], '股骨', '經文由膝直接說到臗，這裡先觀中間的大腿骨。想大腿的肉向兩邊披開，露出全身最長的一根骨，由膝直到胯。', 'thigh'],
  ['臗骨', '次觀臗骨，亦使極白。', '第一觀', ['hip'], '髖骨', '順著大腿骨往上，它的圓頭嵌在髖骨外側的凹窩裡。由此看到整塊髖骨，端坐時著地的就是它的下緣。', 'hip'],
  ['脇骨', '次觀脇骨，想肉從一一脇間兩向褫落，但見脇骨白如珂雪。', '第一觀', [...ids(/^rib/), 'sternum'], '肋骨、胸骨', '', 'ribs'],
  ['脊骨', '乃至見於脊骨極令分明。', '第一觀', ids(/^[ctl]\d+$|^sacrum|^coccyx/), '頸椎、胸椎、腰椎、薦骨、尾骨', '', 'spine'],
  ['肩至肘', '次觀肩骨，想肩肉如以刀割，從肩至肘……', '第一觀', ['clavicle', 'scapula', 'humerus'], '鎖骨、肩胛骨、肱骨', '', 'upperarm'],
  ['肘至腕', '從肘至腕……', '第一觀', ['radius', 'ulna'], '橈骨、尺骨', '', 'forearm'],
  ['腕至指端', '從腕至掌、從掌至指端，皆令肉兩向披，見半身白骨。', '第一觀', ids(/^mc|^f\d|^(scaphoid|lunate|triquetral|pisiform|trapezium|trapezoid|capitate|hamate)$/), '腕骨、掌骨、指骨，共 27 塊', '', 'hand'],
  ['頭骨', '然後自觀頭骨，見頭骨白如頗梨色。', '第二觀', ids(/./).filter(i => BY[i].region === 'skull'), '頭顱各骨、舌骨', '', 'skull'],
  ['舉身白骨', '如是漸見舉身白骨皎然白淨，身體完全，節節相拄。', '第二觀', ids(/./), '全身 206 塊', '', 'whole'],
  ['節節解', '從頭至足有三百六十三解，一一諦觀，令節節各解。', '第十觀', ids(/./), '骨節彼此分開，散落在地。經中的「解」數與現代的 206 塊算法不同', '', 'apart'],
];
const isToe = i => i < TOES.length;
// 2026-12-23 以前的網址是 ?step=1～15（腳趾兩節、大腿與臗骨合一節），舊連結仍要開到同一處
const OLD_STEPS = ['o1D', 'o2D', 'instep', 'ankle', 'shin', 'knee', 'hip', 'ribs', 'spine', 'upperarm', 'forearm', 'hand', 'skull', 'whole', 'apart'];
/** 網址的 step 值對應第幾節，認不得回 -1。 */
const stepAt = v => { const k = /^\d+$/.test(v || '') ? OLD_STEPS[v - 1] : v; return STEPS.findIndex(s => s[6] === k); };
const stepOf = id => STEPS.findIndex(s => s[3].includes(id));


// ── 查骨名 ──
const S2T = {}; '颅顱颞顳颧顴颌頜颚顎鼻鼻锁鎖胫脛髌髕跖蹠桡橈锤鎚砧砧镫鐙颈頸荐薦骶骶趾趾钩鉤状狀节節头頭额額顶頂泪淚关關体體盖蓋盘盤后後脑腦脚腳脊脊胁脇髋髖宽寬侧側内內间間远遠无無处處两兩头頭犁犁筛篩颔頷枢樞环環脸臉喉喉脑腦门門灵靈阳陽鬓鬢窝窩颊頰听聽马馬咙嚨闾閭剑劍从從肘肘结結耻恥膑臏辅輔髅髏车車项項'.match(/../gu).forEach(p => { S2T[p[0]] = p[1]; });
const norm = s => s.trim().toLowerCase().replace(/./gu, c => S2T[c] || c).replace(/臺/g, '台').replace(/脚/g, '腳').replace(/鈎/g, '鉤').replace(/腭/g, '顎').replace(/\s+/g, ' ');
function find(q) {
  const k = norm(q); if (!k) return null; const out = [];
  for (const b of U) {
    const f = [[b.zh, 0, ''], [b.sutra, 1, '經文作'], ...b.alias.map(a => [a, 2, '又稱／部位']), [b.en, 3, '']]; let best = null;
    for (const [t, w, why] of f) { if (!t) continue; const n = norm(t), i = n.indexOf(k); if (i < 0) continue; const s = w + (n === k ? 0 : i === 0 ? 10 : 20); if (!best || s < best.s) best = { s, t, why, w }; }
    if (best) out.push({ b, ...best });
  }
  return out.sort((x, y) => x.s - y.s);
}

/** 卡片「搜尋全藏」用的字：經文用字優先，再來是古名與今名。描述範圍的「從肩至肘」不拿來搜。 */
const SEEK = { femur: ['髀骨'], sternum: ['胸骨'] };
const seekWords = b => {
  const own = /^(rib|t|c|l|mc|f|o|mt|cun)\d/.test(b.id) ? [] : [b.zh.replace(/（.*?）/, '')]; // 「第三肋骨」這種編號的名稱經論裡沒有
  const w = [...(SEEK[b.id] || []), ...b.sutra.split('、').filter(x => x && !/^從/.test(x)), ...own];
  return [...new Set(w.length ? w : [b.alias.find(x => /^[掌指]骨$/.test(x)) || b.zh])];
};

const api = { BONES: U, REGIONS, BY, STEPS, stepOf, stepAt, isToe, norm, find, seekWords };
if (typeof module !== 'undefined' && module.exports) module.exports = api;
else root.MdwBoneNames = api;
})(typeof window !== 'undefined' ? window : globalThis);
