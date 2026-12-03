import {integer,list} from '../core/validation.js';
export function validateMatte(input) { return list(input,3,3,'底色').map(v=>integer(v,0,255,'底色通道')); }
export function flatten(rgba,matte) {
  const rgb=new Uint8Array(rgba.length/4*3);
  for(let i=0;i<rgba.length/4;i+=1) {
    const opacity=rgba[i*4+3]/255;
    for(let c=0;c<3;c+=1) rgb[i*3+c]=Math.round(rgba[i*4+c]*opacity+matte[c]*(1-opacity));
  }
  return rgb;
}
