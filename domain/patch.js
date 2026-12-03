import {diffBox} from './diff-box.js';
export function patches(frames,size) {
  return frames.map((frame,i)=>{
    const previous=frames[i-1]?.indices;
    const box=diffBox(previous,frame.indices,size);
    const pixels=new Uint8Array(box.w*box.h);
    for(let y=0;y<box.h;y+=1)for(let x=0;x<box.w;x+=1){
      const offset=(y+box.y)*size.width+x+box.x,current=frame.indices[offset];
      pixels[y*box.w+x]=previous?.[offset]===current?0:current;
    }
    return {...box,pixels,delay:frame.delay,transparent:i>0};
  });
}
