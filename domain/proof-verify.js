// 重开校验：对下载件或外部重存件按实际色表、绘制和处置从透明起播，
// 验透明、未挖格原色、时长，并在黑/灰两块底板上验连闪；定位首处异常。
import {decodeGif} from './gif-decoder.js';
import {evaluate} from './flicker.js';

// expectedModel: buildProofModel 产物；expectedDig: solution.digSets（可空表示普通不透明导出）。
export function verifyProof(bytes,expectedModel,expectedDig,backgrounds){
  let gif;
  try{gif=decodeGif(bytes);}catch(error){return {ok:false,first:{kind:'decode',message:error.message}};}
  const {width,height,area}=expectedModel;
  const check=(kind,at,message)=>({ok:false,first:{kind,at,message}});
  if(gif.width!==width||gif.height!==height)
    return check('size',null,`画幅 ${gif.width}×${gif.height} 与期望 ${width}×${height} 不符`);
  if(gif.frames.length!==expectedModel.frames.length)
    return check('frameCount',null,`段数 ${gif.frames.length} 与期望 ${expectedModel.frames.length} 不符`);
  if(gif.loopCount!==0)return check('loop',null,'无限循环扩展缺失或计数非 0');

  const actualDig=expectedModel.frames.map(()=>new Set());
  for(let f=0;f<gif.frames.length;f+=1){
    const frame=gif.frames[f], src=expectedModel.frames[f];
    if(frame.delay!==src.delay)
      return check('delay',{frame:f},`第 ${f} 段时长 ${frame.delay} 与原时长 ${src.delay} 不符`);
    for(let p=0;p<area;p+=1){
      const a=frame.rgba[p*4+3];
      const wantDig=expectedDig?expectedDig[f].has(p):false;
      if(wantDig){
        if(a!==0)return check('transparency',{frame:f,cell:p},
          `第 ${f} 段第 ${p} 格应为实际透明，重存件 alpha=${a}`);
        actualDig[f].add(p);
      }else if(a!==255){
        return check('opacity',{frame:f,cell:p},`未挖格 ${p} 必须全不透明，alpha=${a}`);
      }else{
        const got=[frame.rgba[p*4],frame.rgba[p*4+1],frame.rgba[p*4+2]];
        const want=[src.rgba[p*4],src.rgba[p*4+1],src.rgba[p*4+2]];
        if(got.some((v,i)=>v!==want[i]))
          return check('color',{frame:f,cell:p},`未挖格 ${p} RGB ${got} 偏离原色 ${want}`);
      }
    }
  }
  // 两底（或指定底板）连闪复核：按实际挖空从透明合成。
  const verifyModel={...expectedModel,backgrounds};
  const flicker=evaluate(actualDig,verifyModel);
  if(flicker)return check('flicker',flicker.violation,
    `底板 ${flicker.background.join('/')} 上切换对 ${flicker.violation.a}↔${flicker.violation.b} 连闪不合格`);
  return {ok:true,actualDig,frames:gif.frames};
}

// 预览：换一块纯色底板，把每段挖空合成到底色上，返回行优先 RGB 帧。
export function previewOn(model,digSets,background){
  return model.frames.map((frame,index)=>{
    const rgb=new Uint8Array(model.area*3);
    for(let p=0;p<model.area;p+=1){
      if(digSets[index].has(p))rgb.set(background,p*3);
      else rgb.set([frame.rgba[p*4],frame.rgba[p*4+1],frame.rgba[p*4+2]],p*3);
    }
    return rgb;
  });
}
