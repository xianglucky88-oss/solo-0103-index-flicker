export function bitStream(){
  const bytes=[];let buffer=0,length=0;
  return {append(code,width){
    buffer|=code<<length;length+=width;
    while(length>=8){bytes.push(buffer&255);buffer>>>=8;length-=8;}
  },finish(){if(length)bytes.push(buffer&255);return Uint8Array.from(bytes);}};
}
