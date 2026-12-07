import {parse} from './gif-parse.js';
import {playback} from './gif-play.js';
export function verifyClip(bytes,{size,frames}) {
  const fail=(message)=>{throw new Error(`核对失败：${message}`);};
  const parsed=parse(bytes);
  if(parsed.corrupt)fail(`成品含坏块（${parsed.corrupt.block}：${parsed.corrupt.message}）`);
  if(parsed.loop!==null)fail('成品不应循环');
  if(!parsed.size||parsed.size.width!==size.width||parsed.size.height!==size.height)fail('画布尺寸不符');
  const {segments,total}=playback(parsed);
  const ticks=frames.reduce((sum,frame)=>sum+frame.delay,0);
  if(total!==ticks)fail(`总时长 ${total}≠${ticks}`);
  const merged=[];
  for(const segment of segments){
    const last=merged.at(-1);
    if(last&&last.rgba.every((value,i)=>value===segment.rgba[i]))last.end=segment.end;
    else merged.push({begin:segment.begin,end:segment.end,rgba:segment.rgba});
  }
  if(merged.length!==frames.length)fail(`帧数 ${merged.length}≠${frames.length}`);
  merged.forEach((segment,i)=>{
    if(segment.end-segment.begin!==frames[i].delay)fail(`第 ${i+1} 帧停留 ${segment.end-segment.begin}≠${frames[i].delay}`);
    const {rgb}=frames[i];
    for(let p=0;p<size.width*size.height;p+=1){
      if(segment.rgba[p*4+3]!==255)fail(`第 ${i+1} 帧像素 ${p} 仍透明`);
      for(let c=0;c<3;c+=1)if(segment.rgba[p*4+c]!==rgb[p*3+c])fail(`第 ${i+1} 帧像素 ${p} 颜色不符`);
    }
  });
  return {frames:merged.length,ticks:total};
}
