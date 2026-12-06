// 最小 GIF89a 解码器：按实际色表、绘制和处置从透明起播，重放无限循环的首圈。
// 输出每帧 {delay, rgba（行优先，透明处 alpha=0）, disposal, transparentIndex}。
class Reader{
  constructor(bytes){this.b=bytes;this.i=0;}
  u8(){return this.b[this.i++];}
  u16(){return this.b[this.i++]+(this.b[this.i++]<<8);}
  take(n){const v=this.b.slice(this.i,this.i+n);this.i+=n;return v;}
}

function readTable(reader,size){
  const colors=[];
  for(let i=0;i<size;i+=1)colors.push([reader.u8(),reader.u8(),reader.u8()]);
  return colors;
}

function skipSubBlocks(reader){let n;do{n=reader.u8();reader.i+=n;}while(n);}

// LZW 解码，返回索引字节数组。
function lzwDecode(reader,minimum,pixelCount){
  const chunks=[];
  let blockSize=reader.u8();
  while(blockSize){chunks.push(reader.take(blockSize));blockSize=reader.u8();}
  const data=Uint8Array.from(chunks.flatMap(chunk=>Array.from(chunk)));
  let bit=0;
  const totalBits=data.length*8;
  const readCode=(width)=>{
    if(bit+width>totalBits)throw new Error('GIF LZW 码流提前结束');
    let code=0;
    for(let k=0;k<width;k+=1){
      const byte=data[(bit+k)>>3];
      if(byte&(1<<((bit+k)&7)))code|=1<<k;
    }
    bit+=width;return code;
  };
  const clear=1<<minimum, end=clear+1;
  const out=[];
  let dict=[],width=minimum+1;
  const reset=()=>{
    dict=Array.from({length:clear},(_,i)=>[i]);
    dict.push(null,null);width=minimum+1;
  };
  reset();
  let prev=null;
  while(true){
    const code=readCode(width);
    if(code===clear){reset();prev=null;continue;}
    if(code===end)break;
    let entry;
    if(code<dict.length&&dict[code])entry=dict[code];
    else if(prev)entry=[...prev,prev[0]];
    else throw new Error('GIF LZW 码流异常');
    out.push(...entry);
    if(prev){
      dict.push([...prev,entry[0]]);
      if(dict.length===(1<<width)&&width<12)width+=1;
    }
    prev=entry;
  }
  return Uint8Array.from(out.slice(0,pixelCount));
}

export function decodeGif(bytes){
  const reader=new Reader(bytes);
  const sig=new TextDecoder().decode(reader.take(6));
  if(sig!=='GIF87a'&&sig!=='GIF89a')throw new Error('非 GIF 文件头');
  const width=reader.u16(),height=reader.u16();
  const packed=reader.u8();
  const bgIndex=reader.u8();reader.u8(); // 像素宽高比忽略
  const globalTable=packed&0x80?readTable(reader,1<<((packed&7)+1)):null;
  const frames=[];
  let loopCount=null,pendingDelay=null,pendingDisposal=0,pendingTransparent=null,pendingHasTransparent=false;
  while(true){
    const introducer=reader.u8();
    if(introducer===0x3b)break;
    if(introducer===0x21){ // 扩展块
      const label=reader.u8();
      if(label===0xf9){ // 图形控制扩展
        reader.u8();
        const gce=reader.u8();
        pendingDisposal=(gce>>2)&3;
        pendingHasTransparent=!!(gce&1);
        pendingDelay=reader.u16();
        pendingTransparent=reader.u8();
        reader.u8(); // 块结束
      }else if(label===0xff){ // 应用扩展（NETSCAPE 循环）
        const size=reader.u8();const app=new TextDecoder().decode(reader.take(size));
        if(app==='NETSCAPE2.0'){
          const sub=reader.u8();reader.u8();loopCount=reader.u16();reader.i+=sub-3;
          let n;do{n=reader.u8();reader.i+=n;}while(n);
        }else skipSubBlocks(reader);
      }else skipSubBlocks(reader);
      continue;
    }
    if(introducer!==0x2c)throw new Error('GIF 结构异常');
    const x=reader.u16(),y=reader.u16(),w=reader.u16(),h=reader.u16();
    const imgPacked=reader.u8();
    const localTable=imgPacked&0x80?readTable(reader,1<<((imgPacked&7)+1)):null;
    const table=localTable??globalTable;
    if(!table)throw new Error('GIF 缺少色表');
    const minimum=reader.u8();
    const indices=lzwDecode(reader,minimum,w*h);
    frames.push({x,y,w,h,delay:pendingDelay??10,disposal:pendingDisposal,
      transparentIndex:pendingHasTransparent?pendingTransparent:null,table,indices});
    pendingDelay=null;pendingDisposal=0;pendingTransparent=null;pendingHasTransparent=false;
  }
  // 按处置从透明画布重放，得到每帧全幅 RGBA。
  const canvas=Array.from({length:width*height},()=>[0,0,0,0]);
  const rendered=frames.map(frame=>{
    // 处置 3（恢复前置）：绘制前先快照当前画布。
    const snapshot=frame.disposal===3?canvas.map(px=>[...px]):null;
    for(let yy=0;yy<frame.h;yy+=1)for(let xx=0;xx<frame.w;xx+=1){
      const idx=frame.indices[yy*frame.w+xx];
      if(idx===frame.transparentIndex)continue;
      const rgb=frame.table[idx];
      if(!rgb)throw new Error('GIF 索引超出实际色表');
      canvas[(frame.y+yy)*width+(frame.x+xx)]=[...rgb,255];
    }
    const rgba=new Uint8Array(width*height*4);
    canvas.forEach((px,p)=>rgba.set(px,p*4));
    const result={delay:frame.delay,rgba,disposal:frame.disposal,
      transparentIndex:frame.transparentIndex,bgIndex,loopCount,width,height};
    // 处置在本帧呈现之后生效：2 恢复背景（透明），3 恢复绘制前快照。
    if(frame.disposal===2)canvas.forEach((_,p)=>{canvas[p]=[0,0,0,0];});
    else if(frame.disposal===3&&snapshot)snapshot.forEach((px,p)=>{canvas[p]=px;});
    return result;
  });
  return {width,height,loopCount,bgIndex,frames:rendered};
}
