export function box(colors) {
  const low=[255,255,255],high=[0,0,0],totals=[0,0,0];let weight=0;
  for(const row of colors){
    weight+=row.count;
    for(let c=0;c<3;c+=1){low[c]=Math.min(low[c],row.rgb[c]);high[c]=Math.max(high[c],row.rgb[c]);totals[c]+=row.rgb[c]*row.count;}
  }
  const ranges=high.map((v,c)=>v-low[c]);
  const axis=ranges.indexOf(Math.max(...ranges));
  return {colors,weight,axis,priority:ranges[axis]*weight,mean:totals.map(v=>Math.round(v/weight))};
}
