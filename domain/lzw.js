import {bitStream} from './bit-stream.js';
export function decompress(bytes,minimum,expected) {
  const clear=1<<minimum,end=clear+1;
  const prefix=new Uint16Array(4096),suffix=new Uint8Array(4096),stack=new Uint8Array(4096);
  const output=new Uint8Array(expected);
  let written=0,width=minimum+1,next=end+1,previous=-1,bit=0;
  const fail=(message)=>{throw new Error(message);};
  const first=(code)=>{while(code>end)code=prefix[code];return code;};
  const emit=(code)=>{
    let current=code,top=0;
    while(current>end){
      if(top===4096)fail('LZW 链过长');
      stack[top]=suffix[current];top+=1;current=prefix[current];
    }
    if(current>=clear)fail('LZW 链无效');
    output[written]=current;written+=1;
    while(top){top-=1;output[written]=stack[top];written+=1;}
    if(written>expected)fail('LZW 像素越界');
    return current;
  };
  const add=(prefixCode,byte)=>{
    if(next>=4096)return;
    prefix[next]=prefixCode;suffix[next]=byte;next+=1;
    if(width<12&&next===(1<<width))width+=1;
  };
  while(written<expected){
    if(bit+width>bytes.length*8)break;
    let code=0;
    for(let i=0;i<width;i+=1)code|=((bytes[(bit+i)>>3]>>((bit+i)&7))&1)<<i;
    bit+=width;
    if(code===clear){width=minimum+1;next=end+1;previous=-1;continue;}
    if(code===end)break;
    if(previous<0){
      if(code>=clear)fail('LZW 首码无效');
      output[written]=code;written+=1;previous=code;continue;
    }
    if(code<next)add(previous,emit(code));
    else if(code===next){
      const head=first(previous);
      emit(previous);output[written]=head;written+=1;
      if(written>expected)fail('LZW 像素越界');
      add(previous,head);
    }
    else fail('LZW 码越界');
    previous=code;
  }
  if(written!==expected)fail('LZW 像素不足');
  return output;
}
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
