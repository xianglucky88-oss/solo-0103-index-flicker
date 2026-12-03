export function demo() {
  const width=48,height=34;
  const frames=Array.from({length:9},(_,frame)=>{
    const rgba=[];
    const center=frame===8?31:10+frame*3;
    for(let y=0;y<height;y+=1)for(let x=0;x<width;x+=1){
      const ring=Math.hypot(x-center,y-16);
      const shape=ring<8?[248,150+y,99,ring<7?255:170]:y>23&&x%7<4?[85+y*3,69,145,195]:[0,0,0,0];
      rgba.push(...shape);
    }
    return {delay:frame===8?35:8,rgba};
  });
  return {version:1,width,height,colors:16,matte:[36,24,58],loop:0,frames};
}
