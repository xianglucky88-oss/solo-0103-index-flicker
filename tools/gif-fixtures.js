import {compress} from '../domain/lzw.js';
import {subBlocks} from '../domain/sub-blocks.js';
import {u16} from '../domain/gif-header.js';
const gce=({delay,disposal=1,transparent=-1})=>Uint8Array.from([0x21,0xf9,4,(disposal<<2)|(transparent>=0?1:0),...u16(delay),transparent>=0?transparent:0,0]);
const descriptor=({x,y,w,h,minimum=2})=>Uint8Array.from([0x2c,...u16(x),...u16(y),...u16(w),...u16(h),0,minimum]);
export function semanticsGif() {
  const parts=[],marks={};
  const here=()=>parts.reduce((sum,part)=>sum+part.length,0);
  const push=(control,image)=>{parts.push(gce(control),descriptor(image),subBlocks(compress(image.pixels,image.minimum??2)));};
  parts.push(Uint8Array.from([71,73,70,56,57,97,...u16(4),...u16(3),0xf1,0,0]));
  parts.push(Uint8Array.from([10,20,30, 200,0,0, 0,200,0, 0,0,200]));
  push({delay:5},{x:0,y:0,w:4,h:2,pixels:Array(8).fill(1)});
  push({delay:4,transparent:2},{x:0,y:1,w:4,h:1,pixels:[3,2,3,3]});
  push({delay:0},{x:2,y:0,w:1,h:1,pixels:[3]});
  push({delay:6,disposal:2},{x:3,y:0,w:1,h:1,pixels:[2]});
  parts.push(gce({delay:3,disposal:3}),descriptor({x:0,y:2,w:2,h:1}));
  marks.midImage4=here()+2;
  parts.push(subBlocks(compress([3,3],2)));
  push({delay:2},{x:1,y:2,w:1,h:1,pixels:[3]});
  parts.push(Uint8Array.of(0x3b));
  const bytes=new Uint8Array(here());let offset=0;
  for(const part of parts){bytes.set(part,offset);offset+=part.length;}
  return {bytes,marks};
}
