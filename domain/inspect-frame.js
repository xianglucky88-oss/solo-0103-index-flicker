export function inspectFrame(output,index,view){
  const frame=output.frames[index];
  const rgba=new Uint8ClampedArray(frame.indices.length*4);
  for(let i=0;i<frame.indices.length;i+=1){
    const color=view==='indexed'?output.palette[frame.indices[i]]:frame.rgb.subarray(i*3,i*3+3);
    rgba.set(color,i*4);rgba[i*4+3]=255;
  }
  return {...output.size,rgba};
}
