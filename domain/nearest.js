export function nearest(rgb,offset,palette) {
  let index=1,best=Infinity;
  for(let i=1;i<palette.length;i+=1){
    const color=palette[i], score=(rgb[offset]-color[0])**2+(rgb[offset+1]-color[1])**2+(rgb[offset+2]-color[2])**2;
    if(score<best){best=score;index=i;}
  }
  return index;
}
