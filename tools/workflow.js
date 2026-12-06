import assert from 'node:assert/strict';

import {demo} from '../domain/demo.js';
import {compile} from '../domain/compiler.js';
import {encode} from '../domain/gif.js';
import {inspectFrame} from '../domain/inspect-frame.js';
import {runProgressiveCheck} from './progressive-check.js';
const asset=demo(), out=compile(asset);
const checks={
  input(){assert.throws(()=>compile({...asset,frames:[{...asset.frames[0],rgba:[]}]}),/长度/);},
  matte(){assert.deepEqual([...out.frames[0].rgb.slice(0,3)],asset.matte);},
  palette(){assert.ok(out.palette.length<=asset.colors+1);assert.ok(out.frames.every(f=>f.indices.every(i=>i>0&&i<out.palette.length)));},
  quantize(){assert.deepEqual(compile(asset).palette,out.palette);assert.ok(out.errors.some(error=>error.rms>0));},
  timing(){assert.equal(out.timeline.at(-1).end,asset.frames.reduce((sum,f)=>sum+f.delay,0));},
  rectangle(){assert.equal(out.patches[0].w,asset.width);assert.ok(out.patches.slice(1,-1).some(p=>p.w<asset.width&&p.h<asset.height));},
  hold(){const p=out.patches.at(-1);assert.equal(p.changed,0);assert.deepEqual([...p.pixels],[0]);assert.equal(p.delay,35);},
  reconstruct(){const canvas=new Uint8Array(asset.width*asset.height);out.patches.forEach((patch,i)=>{for(let y=0;y<patch.h;y+=1)for(let x=0;x<patch.w;x+=1){const value=patch.pixels[y*patch.w+x];if(value)canvas[(patch.y+y)*asset.width+patch.x+x]=value;}assert.deepEqual(canvas,out.frames[i].indices);});},
  frame(){assert.equal(inspectFrame(out,0,'indexed').rgba.length,asset.width*asset.height*4);},
  gif(){const data=encode(out);assert.equal(new TextDecoder().decode(data.slice(0,6)),'GIF89a');assert.equal(data.at(-1),0x3b);assert.deepEqual(data,encode(compile(asset)));},
  async progressive(){const report=await runProgressiveCheck({emitArtifact:false});assert.equal(report.ok,true);assert.equal(report.checks.length,9);}
};

const selected=process.argv[2];
if(selected&&!Object.hasOwn(checks,selected))throw new Error(`未知检查 ${selected}`);
for(const [name,check] of Object.entries(checks)){
  if(!selected||name===selected){await check();console.log(`OK ${name}`);}
}
