export function colorKey(r,g,b) {return (r<<16)|(g<<8)|b;}
export function histogram(frames) {
  const counts=new Map();
  for(const {rgb,delay} of frames)for(let i=0;i<rgb.length;i+=3){
    const key=colorKey(rgb[i],rgb[i+1],rgb[i+2]);counts.set(key,(counts.get(key)??0)+delay);
  }
  return Array.from(counts,([key,count])=>({key,count,rgb:[key>>16,(key>>8)&255,key&255]}));
}
