import {colorKey} from './histogram.js';
import {nearest} from './nearest.js';
export function quantize(frames,palette){
  const cache=new Map();
  return frames.map(frame=>{
    const {rgb}=frame,indices=new Uint8Array(rgb.length/3);
    for(let i=0;i<indices.length;i+=1){
      const at=i*3,key=colorKey(rgb[at],rgb[at+1],rgb[at+2]);
      if(!cache.has(key))cache.set(key,nearest(rgb,at,palette));
      indices[i]=cache.get(key);
    }
    return {...frame,indices};
  });
}
