// 双底板防连闪校样验收：求解神谕、重开校验定位、预览换底、GIF 往返。
import assert from 'node:assert/strict';
import {writeFileSync,mkdirSync} from 'node:fs';
import {proofDemo,PROOF_CONSTANTS} from '../domain/proof-demo.js';
import {solveProof} from '../domain/proof-solver.js';
import {encodeProof,encodeOpaque} from '../domain/proof-gif.js';
import {decodeGif} from '../domain/gif-decoder.js';
import {verifyProof,previewOn} from '../domain/proof-verify.js';
import {evaluate} from '../domain/flicker.js';

const {centerCell}=PROOF_CONSTANTS;
const black=[0,0,0],gray=[100,100,100];
mkdirSync('out',{recursive:true});

// 空挖（原片）在两底上均应连闪不合格。
function originalFails(){
  const {model}=solveProof(proofDemo());
  const none=model.frames.map(()=>new Set());
  const bad=evaluate(none,model);
  assert.ok(bad,'原片必须被两底连闪规则拦截');
  assert.deepEqual(bad.violation,{a:1,b:2});
  console.log('OK original-fails');
}

// 最优：仅第二段挖中格（序号 2），并集面积一、面积×时长 = 1×2 = 2 格刻。
function optimal(){
  const {model,solution}=solveProof(proofDemo());
  assert.ok(solution,'必须有解');
  assert.equal(solution.unionArea,1);
  assert.equal(solution.cost,2);
  assert.deepEqual([...solution.digSets[0]],[]);
  assert.deepEqual([...solution.digSets[1]],[centerCell]);
  assert.deepEqual([...solution.digSets[2]],[]);
  assert.equal(solution.rectCount,1);
  console.log('OK optimal');
  return {model,solution};
}

// 保护中格后挖两端（序号 1、3），并集面积二、2×2 = 4 格刻。
function protectedVariant(){
  const input=proofDemo({protected:[centerCell]});
  const {model,solution}=solveProof(input);
  assert.ok(solution,'保护中格后仍应有解');
  assert.equal(solution.unionArea,2);
  assert.equal(solution.cost,4);
  assert.deepEqual([...solution.digSets[1]].sort((a,b)=>a-b),[1,3]);
  console.log('OK protected-variant');
  return {model,solution,input};
}

// 面积上限降到 1 时保护变体无解；无解不交（不产生校样文件）。
function noSolution(){
  const input=proofDemo({protected:[centerCell],areaCap:1});
  const {solution}=solveProof(input);
  assert.equal(solution,null,'上限降到一，保护变体必须无解');
  console.log('OK no-solution');
  // 对照：同一下限但不保护，仍可单格求解。
  const free=solveProof(proofDemo({areaCap:1}));
  assert.equal(free.solution.unionArea,1);
  console.log('OK cap-one-free');
}

// 编码：色数 ≤63、透明索引 0、挖处 alpha=0、未挖格保持原 RGB、时长保留。
function encodeRoundtrip(){
  const {model,solution}=optimal();
  const bytes=encodeProof(model,solution);
  writeFileSync('out/proof.gif',bytes);
  assert.equal(new TextDecoder().decode(bytes.slice(0,6)),'GIF89a');
  assert.equal(bytes.at(-1),0x3b);
  const gif=decodeGif(bytes);
  assert.equal(gif.loopCount,0);
  assert.deepEqual(gif.frames.map(f=>f.delay),[6,2,2]);
  assert.equal(gif.frames[1].rgba[centerCell*4+3],0,'挖格实际透明');
  assert.equal(gif.frames[0].rgba[centerCell*4+3],255,'未挖格不透明');
  const cell1=1;
  assert.deepEqual([...gif.frames[0].rgba.slice(cell1*4,cell1*4+3)],[255,255,255],'未挖格保持原 RGB');
  const usedColors=new Set();
  gif.frames.forEach(f=>{for(let p=0;p<model.area;p+=1)if(f.rgba[p*4+3]===255)
    usedColors.add([...f.rgba.slice(p*4,p*4+3)].join(','));});
  assert.ok(usedColors.size<=63,`全片至多 63 色，实际 ${usedColors.size}`);
  console.log('OK encode-roundtrip');
  return {model,solution,bytes};
}

// 重开下载件：从透明起播，验透明/原色/时长/两底连闪全部通过。
function reopenDownload(){
  const {model,solution,bytes}=encodeRoundtrip();
  const result=verifyProof(bytes,model,solution.digSets,[black,gray]);
  assert.equal(result.ok,true);
  console.log('OK reopen-download');
}

// 外部重存为不透明黑洞：即使黑底视觉相同，也须定位到第二段中格首处异常。
function opaqueBlackHole(){
  const {model,solution}=optimal();
  const bytes=encodeOpaque(model); // 普通导出：不透明、无挖空
  writeFileSync('out/opaque.gif',bytes);
  const result=verifyProof(bytes,model,solution.digSets,[black,gray]);
  assert.equal(result.ok,false);
  assert.equal(result.first.kind,'transparency');
  assert.deepEqual(result.first.at,{frame:1,cell:centerCell});
  console.log('OK opaque-black-hole');
}

// 单独延长末段一刻：重开校验在时长处退回（首处异常为末段 delay）。
function extendedLastSegment(){
  const {model,solution}=optimal();
  const tampered={...model,frames:model.frames.map((f,i)=>i===2?{...f,delay:f.delay+1}:f)};
  const bytes=encodeProof(tampered,solution);
  const result=verifyProof(bytes,model,solution.digSets,[black,gray]);
  assert.equal(result.ok,false);
  assert.equal(result.first.kind,'delay');
  assert.deepEqual(result.first.at,{frame:2});
  console.log('OK extended-last-segment');
}

// 预览可换底板：黑底与灰 100 上挖格分别合成为对应底色，未挖格不变。
function previewSwitch(){
  const {model,solution}=optimal();
  const onBlack=previewOn(model,solution.digSets,black);
  const onGray=previewOn(model,solution.digSets,gray);
  assert.deepEqual([...onBlack[1].slice(centerCell*3,centerCell*3+3)],black);
  assert.deepEqual([...onGray[1].slice(centerCell*3,centerCell*3+3)],gray);
  assert.deepEqual([...onGray[0].slice(0,3)],[0,0,0],'未挖格不受底板影响');
  console.log('OK preview-switch');
}

// 确定性重出：同一输入两次求解与编码字节一致。
function deterministic(){
  const a=solveProof(proofDemo()),b=solveProof(proofDemo());
  assert.equal(a.solution.signature,b.solution.signature);
  const ba=encodeProof(a.model,a.solution),bb=encodeProof(b.model,b.solution);
  assert.deepEqual(ba,bb);
  console.log('OK deterministic');
}

const checks={
  originalFails,optimal,protectedVariant,noSolution,encodeRoundtrip,
  reopenDownload,opaqueBlackHole,extendedLastSegment,previewSwitch,deterministic,
};
const selected=process.argv[2];
if(selected&&!Object.hasOwn(checks,selected))throw new Error(`未知检查 ${selected}`);
for(const [name,check] of Object.entries(checks)){
  if(!selected||name===selected){check();}
}
if(!selected)console.log('全部校样检查通过');
