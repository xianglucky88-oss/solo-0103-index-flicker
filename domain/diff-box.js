export function diffBox(previous,current,{width,height}){
  if(!previous)return {x:0,y:0,w:width,h:height,changed:width*height};
  let left=width,top=height,right=-1,bottom=-1,changed=0;
  current.forEach((value,index)=>{
    if(value===previous[index])return;
    const x=index%width,y=Math.floor(index/width);
    left=Math.min(left,x);right=Math.max(right,x);top=Math.min(top,y);bottom=Math.max(bottom,y);changed+=1;
  });
  return changed?{x:left,y:top,w:right-left+1,h:bottom-top+1,changed}:{x:0,y:0,w:1,h:1,changed:0};
}
