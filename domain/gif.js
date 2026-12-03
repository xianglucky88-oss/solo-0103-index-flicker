import {gifHeader,u16} from './gif-header.js';
import {gifImage} from './gif-image.js';
export function encode({size,palette,patches,loop}) {
  const {header,table,minimum}=gifHeader(size,palette);
  const parts=[header,table];
  if(loop!==null)parts.push(Uint8Array.from([33,255,11,78,69,84,83,67,65,80,69,50,46,48,3,1,...u16(loop),0]));
  for(const patch of patches)parts.push(...gifImage(patch,minimum));
  parts.push(Uint8Array.of(0x3b));
  const result=new Uint8Array(parts.reduce((sum,p)=>sum+p.length,0));let offset=0;
  for(const part of parts){result.set(part,offset);offset+=part.length;}
  return result;
}
