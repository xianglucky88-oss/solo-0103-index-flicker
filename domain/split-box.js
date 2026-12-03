import {box} from './color-box.js';
export function splitBox(parent) {
  const {axis,colors,weight}=parent;
  const sorted=[...colors].sort((a,b)=>a.rgb[axis]-b.rgb[axis]||a.key-b.key);
  let stop=0,sum=0;
  while(stop<sorted.length-1&&sum<weight/2) sum+=sorted[stop++].count;
  return [box(sorted.slice(0,stop)),box(sorted.slice(stop))];
}
