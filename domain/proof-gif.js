// 校样 GIF 封装：RGBA 铺底后取 RGB，全片至多 63 色；索引 0 留给透明，挖处实际透明，
// 未挖格全不透明且保持原 RGB。每原段一块、原时长，处置恢复背景使重开从透明起播。
import {u16} from './gif-header.js';
import {compress} from './lzw.js';
import {subBlocks} from './sub-blocks.js';
import {LIMITS} from './proof-model.js';

function tableSize(colorCount){ // 含透明位在内需要的 2 的幂
  const need=colorCount+1;
  return Math.max(2,Math.ceil(Math.log2(need)));
}

function block(bytes){return Uint8Array.from([bytes.length,...bytes]);}

function fullFrame(width,height,delay,indices,minimum,transparent){
  // 校样每段一整块全幅自包含帧。处置 2（恢复背景色）保证下一帧从透明起播，
  // 挖处的透明索引不会被上一帧残留像素填充。
  const control=Uint8Array.from([0x21,0xf9,4,
    (transparent?0x01:0)|0x08, // 处置 2 + 透明位
    ...u16(delay),transparent?0:1,0]);
  const image=Uint8Array.from([0x2c,...u16(0),...u16(0),...u16(width),...u16(height),0,minimum]);
  return [control,image,subBlocks(compress(indices,minimum))];
}

// 输入 solution 来自 solveProof；matte 为 RGBA 完全透明像素的铺底色。
export function encodeProof(model,solution,matte=[0,0,0]){
  const {width,height,area}=model;
  // 收集未挖格的实际 RGB（先对 RGBA 铺底）。
  const paletteMap=new Map();
  const palette=[];
  const frameIndices=model.frames.map((frame,index)=>{
    const dig=solution?solution.digSets[index]:new Set();
    const indices=new Uint8Array(area);
    for(let p=0;p<area;p+=1){
      if(dig.has(p)){indices[p]=0;continue;}
      const a=frame.rgba[p*4+3];
      const rgb=a===0?matte:[frame.rgba[p*4],frame.rgba[p*4+1],frame.rgba[p*4+2]];
      const key=rgb.join(',');
      let idx=paletteMap.get(key);
      if(idx===undefined){
        idx=palette.length+1;
        paletteMap.set(key,idx);palette.push(rgb);
      }
      indices[p]=idx;
    }
    return indices;
  });
  if(palette.length>LIMITS.colors)throw new Error(`全片 ${palette.length} 色超出 ${LIMITS.colors} 色上限`);
  const bits=tableSize(palette.length), minimum=Math.max(2,bits);
  const table=new Uint8Array(3*(1<<bits));
  palette.forEach((rgb,i)=>table.set(rgb,(i+1)*3)); // 索引 0 留透明（全零）
  const header=Uint8Array.from([71,73,70,56,57,97,...u16(width),...u16(height),
    0x80|0x70|(bits-1),0,0]); // 全局色表，背景色索引 0（透明）
  const loop=Uint8Array.from([33,255,11,78,69,84,83,67,65,80,69,50,46,48,3,1,0,0,0]);
  const parts=[header,table,loop];
  frameIndices.forEach((indices,index)=>{
    parts.push(...fullFrame(width,height,model.frames[index].delay,indices,minimum,true));
  });
  parts.push(Uint8Array.of(0x3b));
  const out=new Uint8Array(parts.reduce((s,p)=>s+p.length,0));
  let offset=0;for(const p of parts){out.set(p,offset);offset+=p.length;}
  return out;
}

// 普通导出照旧：不挖任何格、无透明索引、无处置位，整帧不透明 GIF。
export function encodeOpaque(model,matte=[0,0,0]){
  const {width,height,area}=model;
  const paletteMap=new Map();const palette=[];
  const frameIndices=model.frames.map(frame=>{
    const indices=new Uint8Array(area);
    for(let p=0;p<area;p+=1){
      const a=frame.rgba[p*4+3];
      const rgb=a===0?matte:[frame.rgba[p*4],frame.rgba[p*4+1],frame.rgba[p*4+2]];
      const key=rgb.join(',');let idx=paletteMap.get(key);
      if(idx===undefined){idx=palette.length;paletteMap.set(key,idx);palette.push(rgb);}
      indices[p]=idx;
    }
    return indices;
  });
  if(palette.length>LIMITS.colors)throw new Error(`全片 ${palette.length} 色超出 ${LIMITS.colors} 色上限`);
  const bits=tableSize(Math.max(1,palette.length-1)), minimum=Math.max(2,bits);
  const table=new Uint8Array(3*(1<<bits));
  palette.forEach((rgb,i)=>table.set(rgb,i*3));
  const header=Uint8Array.from([71,73,70,56,57,97,...u16(width),...u16(height),
    0x80|0x70|(bits-1),0,0]);
  const loop=Uint8Array.from([33,255,11,78,69,84,83,67,65,80,69,50,46,48,3,1,0,0,0]);
  const parts=[header,table,loop];
  frameIndices.forEach((indices,index)=>{
    parts.push(...fullFrame(width,height,model.frames[index].delay,indices,minimum,false));
  });
  parts.push(Uint8Array.of(0x3b));
  const out=new Uint8Array(parts.reduce((s,p)=>s+p.length,0));
  let offset=0;for(const p of parts){out.set(p,offset);offset+=p.length;}
  return out;
}
