import {decompress} from './lzw.js';
const MAX_PIXELS=1<<22,MAX_IMAGES=4096;
export function parse(bytes) {
  let pos=0;
  const result={version:null,size:null,background:null,loop:null,images:[],corrupt:null};
  const fail=(offset,block,message)=>{const error=new Error(message);error.gif={offset,block};throw error;};
  const u8=(block)=>{if(pos>=bytes.length)fail(pos,block,'数据截断');const value=bytes[pos];pos+=1;return value;};
  const u16=(block)=>u8(block)|(u8(block)<<8);
  const take=(n,block)=>{if(pos+n>bytes.length)fail(pos,block,'数据截断');const out=bytes.subarray(pos,pos+n);pos+=n;return out;};
  const subData=(block)=>{
    const chunks=[];let length=0;
    for(;;){
      const n=u8(block);
      if(n===0)break;
      chunks.push(take(n,block));length+=n;
    }
    const data=new Uint8Array(length);let at=0;
    for(const chunk of chunks){data.set(chunk,at);at+=chunk.length;}
    return data;
  };
  try{
    const tag=String.fromCharCode(...take(6,'文件头'));
    if(tag!=='GIF87a'&&tag!=='GIF89a')fail(0,'文件头','不是 GIF87a/89a 文件');
    result.version=tag.slice(3);
    const width=u16('逻辑屏幕描述'),height=u16('逻辑屏幕描述');
    if(!width||!height||width*height>MAX_PIXELS)fail(pos,'逻辑屏幕描述','画布尺寸无效或过大');
    const packed=u8('逻辑屏幕描述'),bgIndex=u8('逻辑屏幕描述');
    u8('逻辑屏幕描述');
    result.size={width,height};
    let gct=null;
    if(packed&0x80){
      const raw=take(3*(2<<(packed&7)),'全局色表');
      gct=[];for(let i=0;i<raw.length;i+=3)gct.push([raw[i],raw[i+1],raw[i+2]]);
    }
    result.background=gct&&bgIndex<gct.length?gct[bgIndex]:null;
    let gce={delay:0,disposal:0,transparent:-1};
    for(;;){
      if(result.images.length>=MAX_IMAGES)fail(pos,'块头','图像块过多');
      const introducer=u8('块头');
      if(introducer===0x3b)return result;
      if(introducer===0x21){
        const label=u8('扩展块');
        if(label===0xf9){
          const at=pos;
          if(u8('图形控制块')!==4)fail(at,'图形控制块','块长度无效');
          const flags=u8('图形控制块'),delay=u16('图形控制块'),index=u8('图形控制块');
          if(u8('图形控制块')!==0)fail(pos,'图形控制块','结束符缺失');
          gce={delay,disposal:(flags>>2)&7,transparent:flags&1?index:-1};
        }else{
          const data=subData('扩展块');
          if(label===0xff){
            const id=String.fromCharCode(...data.subarray(0,11));
            if((id==='NETSCAPE2.0'||id==='ANIMEXTS1.0')&&data[11]===1&&data.length>=14)result.loop=data[12]|(data[13]<<8);
          }
        }
        continue;
      }
      if(introducer!==0x2c)fail(pos-1,'块头',`未知块 0x${introducer.toString(16)}`);
      const at=pos-1;
      const x=u16('图像描述'),y=u16('图像描述'),w=u16('图像描述'),h=u16('图像描述'),flags=u8('图像描述');
      if(!w||!h)fail(at,'图像描述','图像尺寸无效');
      let palette=gct;
      if(flags&0x80){
        const raw=take(3*(2<<(flags&7)),'局部色表');
        palette=[];for(let i=0;i<raw.length;i+=3)palette.push([raw[i],raw[i+1],raw[i+2]]);
      }
      if(!palette)fail(at,'图像描述','缺少可用色表');
      const minimum=u8('图像数据');
      if(minimum<2||minimum>8)fail(at,'图像数据','LZW 最小码宽无效');
      const data=subData('图像数据');
      let pixels;
      try{pixels=decompress(data,minimum,w*h);}catch(error){fail(at,'图像数据',error.message);}
      for(const index of pixels)if(index>=palette.length)fail(at,'图像数据','色索引越界');
      if(flags&0x40)pixels=deinterlace(pixels,w,h);
      result.images.push({x,y,w,h,delay:gce.delay,disposal:gce.disposal,transparent:gce.transparent,palette,pixels});
      gce={delay:0,disposal:0,transparent:-1};
    }
  }catch(error){
    if(error.gif){result.corrupt={offset:error.gif.offset,block:error.gif.block,message:error.message};return result;}
    throw error;
  }
}
function deinterlace(pixels,w,h) {
  const out=new Uint8Array(pixels.length);
  let row=0;
  for(const [start,step] of [[0,8],[4,8],[2,4],[1,2]])for(let y=start;y<h;y+=step){out.set(pixels.subarray(row*w,(row+1)*w),y*w);row+=1;}
  return out;
}
