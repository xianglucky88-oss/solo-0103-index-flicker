import {demo} from '../domain/demo.js';
import {compile} from '../domain/compiler.js';
import {encode} from '../domain/gif.js';
import {inspectFrame} from '../domain/inspect-frame.js';
import {byId} from './document.js';
import {drawPixels} from './preview.js';
import {showTable} from './table.js';
import {showPalette} from './palette.js';
import {showDownloads} from './actions.js';
export {demo};
export const run=compile;
export function mount(output){
  const bytes=encode(output),image=byId('animation'),old=image.src;
  image.src=URL.createObjectURL(new Blob([bytes],{type:'image/gif'}));
  if(old.startsWith('blob:'))URL.revokeObjectURL(old);
  const control=byId('frame');control.max=output.frames.length-1;control.value=0;
  control.oninput=()=>{
    const index=Number(control.value),time=output.timeline[index];
    drawPixels(byId('quantized'),inspectFrame(output,index,'indexed'));
    drawPixels(byId('original'),inspectFrame(output,index,'original'));
    byId('elapsed').textContent=`${index+1} / ${output.frames.length} · ${time.begin*10} ms`;};
  control.oninput();showPalette(byId('palette'),output.palette);
  showTable(byId('records'),['帧','停留 ms','差分范围','变更像素','RGB RMS'],output.patches.map((p,i)=>[i+1,p.delay*10,`${p.x},${p.y} · ${p.w}×${p.h}`,p.changed,output.errors[i].rms.toFixed(2)]));
  showDownloads(byId('downloads'),[{label:'下载 GIF',file:()=>({name:'indexed.gif',mime:'image/gif',bytes})}]);
}
