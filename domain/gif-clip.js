import {validateMatte} from './matte.js';
import {playback} from './gif-play.js';
export class Cutoff extends Error {
  constructor(cutoff,message){super(message);this.name='Cutoff';this.cutoff=cutoff;}
}
export function cropFlatten(rgba,stride,{x,y,w,h},matte) {
  const rgb=new Uint8Array(w*h*3);
  for(let j=0;j<h;j+=1)for(let i=0;i<w;i+=1){
    const at=((y+j)*stride+x+i)*4,alpha=rgba[at+3],to=(j*w+i)*3;
    for(let c=0;c<3;c+=1)rgb[to+c]=Math.round((rgba[at+c]*alpha+matte[c]*(255-alpha))/255);
  }
  return rgb;
}
export function clip(parsed,{begin,end,rect,matte}) {
  if(!parsed?.size)throw new Error('来件无法确认画布');
  const {width,height}=parsed.size,flat=validateMatte(matte);
  if(!Number.isInteger(begin)||!Number.isInteger(end)||begin<0||end<=begin)throw new Error('时间范围须是 0 起的百分之一秒刻度且终点在起点之后');
  const {segments,total}=playback(parsed);
  if(begin>=total)throw new Cutoff(total,`起点已在截止刻 ${total} 之后`);
  if(end>total)throw new Cutoff(total,`时间范围超出截止刻，可裁到 ${total} 刻`);
  const {x,y,w,h}=rect;
  if(![x,y,w,h].every(Number.isInteger)||x<0||y<0||w<1||h<1||x+w>width||y+h>height)throw new Error(`矩形须落在 ${width}×${height} 画布内`);
  const frames=[];
  for(const segment of segments){
    const from=Math.max(segment.begin,begin),to=Math.min(segment.end,end);
    if(to<=from)continue;
    const rgb=cropFlatten(segment.rgba,width,{x,y,w,h},flat);
    const last=frames.at(-1);
    if(last&&last.rgb.every((value,i)=>value===rgb[i]))last.delay+=to-from;
    else frames.push({delay:to-from,rgb});
  }
  return {size:{width:w,height:h},frames,total:end-begin};
}
