import {histogram} from './histogram.js';
import {box} from './color-box.js';
import {splitBox} from './split-box.js';
export function palette(frames,budget){
  const groups=[box(histogram(frames))];
  while(groups.length<budget){
    let best=-1;
    for(let i=0;i<groups.length;i+=1)if(groups[i].colors.length>1&&(best<0||groups[i].priority>groups[best].priority))best=i;
    if(best<0)break;
    groups.splice(best,1,...splitBox(groups[best]));
  }
  return [[0,0,0],...groups.map(group=>group.mean)];
}
