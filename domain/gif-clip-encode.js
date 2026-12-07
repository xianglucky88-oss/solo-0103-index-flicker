import {u16} from './gif-header.js';
import {compress} from './lzw.js';
import {subBlocks} from './sub-blocks.js';
import {tile} from './gif-tile.js';
const gce=(delay)=>Uint8Array.from([0x21,0xf9,4,4,...u16(delay),0,0]);
const block=({x,y,w,h,palette,pixels})=>{
  const bits=Math.max(1,Math.ceil(Math.log2(palette.length))),minimum=Math.max(2,bits);
  const table=new Uint8Array(3*(1<<bits));
  palette.forEach((rgb,i)=>table.set(rgb,i*3));
  return [Uint8Array.from([0x2c,...u16(x),...u16(y),...u16(w),...u16(h),0x80|(bits-1)]),table,Uint8Array.of(minimum),subBlocks(compress(pixels,minimum))];
};
export function encodeClip({size,frames}) {
  const parts=[Uint8Array.from([71,73,70,56,57,97,...u16(size.width),...u16(size.height),0x70,0,0])];
  for(const {delay,rgb} of frames){
    const tiles=tile(rgb,size.width,size.height);
    let rest=delay;
    do{
      const dwell=Math.min(rest,65535);rest-=dwell;
      tiles.forEach((piece,i)=>parts.push(gce(i===tiles.length-1?dwell:0),...block(piece)));
    }while(rest>0);
  }
  parts.push(Uint8Array.of(0x3b));
  const result=new Uint8Array(parts.reduce((sum,p)=>sum+p.length,0));let offset=0;
  for(const part of parts){result.set(part,offset);offset+=part.length;}
  return result;
}
