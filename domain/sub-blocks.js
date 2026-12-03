export function subBlocks(data) {
  const result=new Uint8Array(data.length+Math.ceil(data.length/255)+1);
  let position=0;
  for(let i=0;i<data.length;i+=255){
    const chunk=data.subarray(i,i+255);
    result[position++]=chunk.length;result.set(chunk,position);position+=chunk.length;
  }
  return result;
}
