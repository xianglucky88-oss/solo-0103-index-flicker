export function tile(rgb,width,height) {
  const tiles=[];
  const emit=(x,y,w,h)=>{
    const seen=new Map(),palette=[],pixels=new Uint8Array(w*h);
    for(let j=0;j<h;j+=1)for(let i=0;i<w;i+=1){
      const at=((y+j)*width+x+i)*3,key=(rgb[at]<<16)|(rgb[at+1]<<8)|rgb[at+2];
      let index=seen.get(key);
      if(index===undefined){
        if(palette.length===256){split(x,y,w,h);return;}
        index=palette.length;seen.set(key,index);palette.push([rgb[at],rgb[at+1],rgb[at+2]]);
      }
      pixels[j*w+i]=index;
    }
    tiles.push({x,y,w,h,palette,pixels});
  };
  const split=(x,y,w,h)=>{
    if(w>1&&(w>=h||h===1)){const left=Math.ceil(w/2);emit(x,y,left,h);emit(x+left,y,w-left,h);}
    else if(h>1){const top=Math.ceil(h/2);emit(x,y,w,top);emit(x,y+top,w,h-top);}
    else throw new Error('单像素超出 256 色');
  };
  emit(0,0,width,height);
  return tiles;
}
