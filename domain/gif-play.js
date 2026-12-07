export function playback({size,background,images}) {
  const {width,height}=size,canvas=new Uint8Array(width*height*4);
  if(background)for(let i=0;i<width*height;i+=1)canvas.set([background[0],background[1],background[2],255],i*4);
  const segments=[];
  let saved=null,rect=null,disposal=0,begin=0;
  for(const image of images){
    if(rect){
      if(disposal===2){
        const fill=background?[background[0],background[1],background[2],255]:[0,0,0,0];
        for(let y=0;y<rect.h;y+=1)for(let x=0;x<rect.w;x+=1)canvas.set(fill,((rect.y+y)*width+rect.x+x)*4);
      }else if(disposal===3&&saved)canvas.set(saved);
    }
    if(image.disposal===3)saved=canvas.slice();
    const x0=Math.max(0,image.x),y0=Math.max(0,image.y);
    const x1=Math.min(width,image.x+image.w),y1=Math.min(height,image.y+image.h);
    for(let y=y0;y<y1;y+=1)for(let x=x0;x<x1;x+=1){
      const index=image.pixels[(y-image.y)*image.w+(x-image.x)];
      if(index===image.transparent)continue;
      const color=image.palette[index];
      canvas.set([color[0],color[1],color[2],255],(y*width+x)*4);
    }
    if(image.delay>0){segments.push({begin,end:begin+image.delay,rgba:canvas.slice()});begin+=image.delay;}
    rect={x:x0,y:y0,w:x1-x0,h:y1-y0};disposal=image.disposal;
  }
  return {segments,total:begin};
}
