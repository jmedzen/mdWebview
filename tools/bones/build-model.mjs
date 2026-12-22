/**
 * 產生白骨觀頁的骨骼模型 vendor/bones/bones-model.js。
 *
 * 來源：npm @dagno/anatomy-model（BodyParts3D 4.0，© The Database Center for Life Science，CC BY 4.0，經 Human Atlas 整理）。
 * 處理：只取骨骼、牙齒與軟骨；合併重複頂點、減面、座標量化成 16 位元；薦骨與尾骨原本一塊，依高度 y=0.892 切開。
 *
 *   mkdir /tmp/bones && cd /tmp/bones && npm init -y && npm i meshoptimizer three@0.186.1 && npm pack @dagno/anatomy-model && tar xzf dagno-*.tgz
 *   cp <repo>/tools/bones/*.mjs . && node build-model.mjs package/model <repo>/vendor/bones/bones-model.js
 *
 * three.js（只含用到的部分）：
 *   <repo>/node_modules/.bin/esbuild three-entry.mjs --bundle --minify --format=iife --global-name=THREE \
 *     --target=es2020 --legal-comments=inline --outfile=<repo>/vendor/three/three-bones.min.js
 */
import fs from 'fs';import zlib from 'zlib';import {MeshoptSimplifier as S} from 'meshoptimizer';
await S.ready;
const [,, SRC, OUT] = process.argv;
if (!SRC || !OUT) { console.error('用法：node build-model.mjs <anatomy-model/package/model 目錄> <輸出 bones-model.js>'); process.exit(1); }
const R=SRC.replace(/\/?$/,'/');
const a=JSON.parse(fs.readFileSync(R+'atlas.json'));
const cache={};const buf=c=>cache[c]??=zlib.gunzipSync(fs.readFileSync(R+a.chunks[c].gzip));
const extra=new Set(['Left lacrimal bone','Right lacrimal bone','Left inferior nasal concha','Right inferior nasal concha']);
const seen=new Set();
const parts=a.parts.filter(p=>{
  if(!(p.system==='skeletal'||extra.has(p.name)))return false;
  if(/levator|subscapularis|tibialis|fibularis|iliotibial|Gingiva|cuneiform cart|corniculate|arytenoid|Thyroid|Cricoid|alar/.test(p.name))return false;
  if(p.name==='Hyoid bone'){if(seen.has('h'))return false;seen.add('h')}
  return true});
function geo(p){const b=buf(p.chunk);
  const pos=new Float32Array(b.buffer.slice(b.byteOffset+p.positions,b.byteOffset+p.positions+p.vertexCount*12));
  // index type: infer by offset of what follows
  const c=a.parts.filter(q=>q.chunk===p.chunk&&q.positions>p.indices).sort((x,y)=>x.positions-y.positions)[0];
  const end=c?c.positions:a.chunks[p.chunk].bytes; const sz=(end-p.indices)/p.indexCount>=3.9?4:2;
  const raw=b.buffer.slice(b.byteOffset+p.indices,b.byteOffset+p.indices+p.indexCount*sz);
  const idx=sz===4?new Uint32Array(raw):Uint32Array.from(new Uint16Array(raw));
  // weld
  const m=new Map(),re=new Uint32Array(p.vertexCount),out=[];
  for(let i=0;i<p.vertexCount;i++){const k=[0,1,2].map(j=>Math.round(pos[3*i+j]*2e4)).join();let v=m.get(k);if(v===undefined){v=out.length/3;m.set(k,v);out.push(pos[3*i],pos[3*i+1],pos[3*i+2])}re[i]=v}
  const I=[];for(let t=0;t<idx.length;t+=3){const x=re[idx[t]],y=re[idx[t+1]],z=re[idx[t+2]];if(x!==y&&y!==z&&x!==z)I.push(x,y,z)}
  return{pos:new Float32Array(out),idx:new Uint32Array(I),sz}}
const list=[];
for(const p of parts){const g=geo(p);
  if(p.name==='Sacrum'){ // split coccyx by height
    const cut=+process.env.CUT||0.892;const A=[],B=[];
    const P=[...g.pos],mm=new Map(),Y=i=>P[3*i+1]-cut;
    const mid=(i,j)=>{const k=i<j?i+'_'+j:j+'_'+i;if(!mm.has(k)){const t=Y(i)/(Y(i)-Y(j));mm.set(k,P.length/3);for(let c=0;c<3;c++)P.push(P[3*i+c]+(P[3*j+c]-P[3*i+c])*t)}return mm.get(k)};
    for(let t=0;t<g.idx.length;t+=3){const v=[g.idx[t],g.idx[t+1],g.idx[t+2]];
      for(const [D,sg] of [[A,1],[B,-1]]){const poly=[];for(let i=0;i<3;i++){const a=v[i],b=v[(i+1)%3];if(Y(a)*sg>=0)poly.push(a);if(Y(a)*Y(b)<0)poly.push(mid(a,b))}for(let i=2;i<poly.length;i++)D.push(poly[0],poly[i-1],poly[i])}}
    const Q=new Float32Array(P);list.push({n:'Sacrum',pos:Q,idx:new Uint32Array(A)},{n:'Coccyx',pos:Q,idx:new Uint32Array(B)});
  } else list.push({n:p.name,pos:g.pos,idx:g.idx})}
let tris=0,verts=0,t0=0;const chunks=[],man=[];let off=0;
for(const g of list){t0+=g.idx.length/3;
  const n=g.idx.length/3;const keep=/tooth|disk/.test(g.n)?.3:n<2000?1:n>3000?.45:.6;
  let [I]=S.simplify(g.idx,g.pos,3,Math.floor(n*keep)*3,0.01);
  const m=new Map(),P=[];const J=new Uint16Array(I.length);
  for(let i=0;i<I.length;i++){let v=m.get(I[i]);if(v===undefined){v=P.length/3;m.set(I[i],v);P.push(...g.pos.subarray(3*I[i],3*I[i]+3))}J[i]=v}
  const mn=[1e9,1e9,1e9],mx=[-1e9,-1e9,-1e9];P.forEach((v,i)=>{mn[i%3]=Math.min(mn[i%3],v);mx[i%3]=Math.max(mx[i%3],v)});
  const Q=new Uint16Array(P.length);P.forEach((v,i)=>{const d=mx[i%3]-mn[i%3]||1;Q[i]=Math.round((v-mn[i%3])/d*65535)});
  chunks.push(Buffer.from(Q.buffer),Buffer.from(J.buffer));
  man.push([g.n,P.length/3,J.length,...mn.map(v=>+v.toFixed(5)),...mx.map(v=>+v.toFixed(5))]);
  tris+=J.length/3;verts+=P.length/3}
const bin=Buffer.concat(chunks);
fs.writeFileSync(OUT,'// BodyParts3D 4.0, (c) The Database Center for Life Science, CC BY 4.0. Simplified and quantized.\n// Each entry: [name, vertexCount, indexCount, minX,minY,minZ, maxX,maxY,maxZ]\nwindow.BONE_PARTS='+JSON.stringify(man).replace(/\],\[/g,'],\n[')+';\nwindow.BONE_BIN="'+bin.toString('base64')+'";\n');
console.log(list.length,'parts',t0,'->',tris,'tris',verts,'verts',bin.length,'bytes; gz',zlib.gzipSync(bin).length);
