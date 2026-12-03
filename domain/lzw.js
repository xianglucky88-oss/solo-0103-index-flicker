import {bitStream} from './bit-stream.js';
export function compress(pixels,minimum) {
  const clear=1<<minimum,end=clear+1;
  const stream=bitStream();
  let dictionary=new Map(),next=end+1,width=minimum+1;
  const emit=(code)=>stream.append(code,width);
  emit(clear);
  let phrase=pixels[0];
  for(let i=1;i<pixels.length;i+=1){
    const symbol=pixels[i], key=phrase*256+symbol;
    const joined=dictionary.get(key);
    if(joined!==undefined){phrase=joined;continue;}
    emit(phrase);
    if(width<12&&next===(1<<width))width+=1;
    if(next<4096){dictionary.set(key,next++);}else{
      emit(clear);dictionary=new Map();next=end+1;width=minimum+1;
    }
    phrase=symbol;
  }
  emit(phrase);
  if(width<12&&next===(1<<width))width+=1;
  emit(end);
  return stream.finish();
}
