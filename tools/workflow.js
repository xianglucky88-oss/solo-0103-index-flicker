import assert from 'node:assert/strict';

import {demo} from '../domain/demo.js';
import {compile} from '../domain/compiler.js';
import {encode} from '../domain/gif.js';
import {inspectFrame} from '../domain/inspect-frame.js';
import {clickDemo} from '../domain/click-demo.js';
import {compileClick} from '../domain/click-compiler.js';
import {encodeClickGif, buildSlotDocument} from '../domain/click-gif.js';
import {decodeGif, reconstructCanvas} from '../domain/click-decoder.js';
import {ClickPlayer} from '../domain/click-player.js';
const asset=demo(), out=compile(asset);
const clickAsset=clickDemo(), clickOut=compileClick(clickAsset);
const clickGif=encodeClickGif(clickOut);
const clickDoc=buildSlotDocument(clickOut);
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
  click_input(){
    assert.throws(()=>compileClick({...clickAsset,frames:[{...clickAsset.frames[0],action:[]}]}),/动作标注长度不符/);
    assert.throws(()=>compileClick({...clickAsset,frames:[{...clickAsset.frames[0],rgba:[]}]}),/RGBA 长度不符/);
  },
  click_matte(){
    // 完全透明背景按 matte 合成外观，但动作仍按标注（背景=无动作 0）。
    const corner=clickOut.frames[0];
    assert.deepEqual([...corner.rgb.slice(0,3)],clickAsset.matte);
    assert.equal(corner.action[0],0);
  },
  click_slots(){
    // 每个实际显示槽全片只对应一种动作；透明跳过槽 0 不在槽表；同 RGB 允许不同槽。
    assert.ok(clickOut.palette.length-1<=16);
    assert.ok(clickOut.slots.every((slot)=>slot.slot>=1));
    const actionBySlot=new Map(clickOut.slots.map((s)=>[s.slot,s.action]));
    for(const frame of clickOut.frames)for(const index of frame.indices){
      if(index===0)continue;
      assert.ok(actionBySlot.has(index));
    }
    const lamp=5*clickAsset.width+6;
    assert.notEqual(clickOut.frames[0].indices[lamp],clickOut.frames[3].indices[lamp]);
    assert.deepEqual([...clickOut.frames[0].rgb.slice(lamp*3,lamp*3+3)],[...clickOut.frames[3].rgb.slice(lamp*3,lamp*3+3)]);
  },
  click_error(){
    // 背景、边角、所有像素逐像素 RGB 欧氏误差都在上限内。
    assert.ok(clickOut.errors.every((report)=>report.violations===0));
    assert.ok(Math.max(...clickOut.errors.map((r)=>r.peak))<=clickAsset.constraint.maxError);
  },
  click_blocks(){
    // 块数不超上限；同色但动作变化在原时点切开；各块时长之和等于原停留总和。
    assert.ok(clickOut.blocks.length<=clickAsset.constraint.maxBlocks);
    const total=clickOut.blocks.reduce((sum,block)=>sum+block.delay,0);
    assert.equal(total,clickAsset.frames.reduce((sum,frame)=>sum+frame.delay,0));
    const lamp=5*clickAsset.width+6;
    assert.ok(clickOut.blocks.some((block)=>block.frameIndexes.includes(3)));
  },
  click_decode(){
    // 播放器只用普通 GIF 解出的索引画布；逐块重建与编译期索引完全一致。
    const decoded=decodeGif(clickGif);
    const stages=reconstructCanvas(decoded);
    assert.equal(stages.length,clickOut.blocks.length);
    clickOut.blocks.forEach((block,i)=>{
      const source=clickOut.frames[block.frameIndexes[0]].indices;
      assert.deepEqual(stages[i],source);
    });
  },
  click_player(){
    // 重开两份独立播放器，任意跳时与回绕；同色位置动作在原时点切换，跨轮回绕亦然。
    const a=new ClickPlayer(clickGif,clickDoc);
    const b=new ClickPlayer(clickGif,clickDoc);
    const lamp={x:6,y:5};
    a.setTime(0);assert.equal(a.click(lamp.x,lamp.y).action,4);
    a.setTime(20);assert.equal(a.click(lamp.x,lamp.y).action,5);
    b.setTime(2);assert.equal(b.click(lamp.x,lamp.y).action,4);
    assert.equal(a.click(lamp.x,lamp.y).action,5);
    a.setTime(a.totalDelay);assert.equal(a.click(lamp.x,lamp.y).action,4);
    a.setTime(-2);assert.equal(a.time,a.totalDelay-2);
    a.setTime(a.totalDelay-2);a.advance(10);assert.equal(a.click(lamp.x,lamp.y).action,4);
    assert.equal(a.click(0,0).action,0);
    assert.equal(a.click(99,99),null);
  },
  click_nosolution(){
    // 无解不发布：收紧任一约束都应抛错，且不返回产物。
    assert.throws(()=>compileClick({...clickAsset,constraint:{...clickAsset.constraint,maxBlocks:2}}));
    assert.throws(()=>compileClick({...clickAsset,constraint:{...clickAsset.constraint,maxSlots:3}}));
    assert.throws(()=>compileClick({...clickAsset,constraint:{...clickAsset.constraint,swatches:[[0,0,0]],maxError:5}}));
  }
};

const selected=process.argv[2];
if(selected&&!Object.hasOwn(checks,selected))throw new Error(`未知检查 ${selected}`);
for(const [name,check] of Object.entries(checks)){
  if(!selected||name===selected){check();console.log(`OK ${name}`);}
}
