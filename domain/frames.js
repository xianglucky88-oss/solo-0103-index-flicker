import {integer,list,requireValue} from '../core/validation.js';
export function frames(input,{width,height}) {
  return list(input,1,32,'动画帧').map((frame,i)=>{
    requireValue(Array.isArray(frame.rgba)&&frame.rgba.length===width*height*4,`第 ${i+1} 帧 RGBA 长度不符`);
    return {rgba:Uint8Array.from(frame.rgba,v=>integer(v,0,255,'像素通道')),delay:integer(frame.delay,2,6000,'停留（百分之一秒）')};
  });
}
