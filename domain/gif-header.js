export const u16=(n)=>[n&255,n>>8];
export function gifHeader({width,height},palette) {
  const bits=Math.max(1,Math.ceil(Math.log2(palette.length)));
  const header=Uint8Array.from([71,73,70,56,57,97,...u16(width),...u16(height),0x80|0x70|(bits-1),0,0]);
  const table=new Uint8Array(3*(1<<bits));
  palette.forEach((rgb,i)=>table.set(rgb,i*3));
  return {header,table,minimum:Math.max(2,bits)};
}
