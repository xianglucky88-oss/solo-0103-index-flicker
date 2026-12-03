export function colorError(frame,palette) {
  let sum=0,peak=0;
  frame.indices.forEach((index,i)=>{
    const color=palette[index];
    for(let c=0;c<3;c+=1){const delta=Math.abs(frame.rgb[i*3+c]-color[c]);peak=Math.max(peak,delta);sum+=delta*delta;}
  });
  return {rms:Math.sqrt(sum/frame.rgb.length),peak};
}
