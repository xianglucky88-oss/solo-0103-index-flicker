import assert from 'node:assert/strict';

import {demo} from '../domain/demo.js';
import {compile} from '../domain/compiler.js';
import {encode} from '../domain/gif.js';
import {inspectFrame} from '../domain/inspect-frame.js';
import {parse} from '../domain/gif-parse.js';
import {playback} from '../domain/gif-play.js';
import {clip,Cutoff} from '../domain/gif-clip.js';
import {tile} from '../domain/gif-tile.js';
import {encodeClip} from '../domain/gif-clip-encode.js';
import {verifyClip} from '../domain/gif-clip-verify.js';
import {semanticsGif} from './gif-fixtures.js';
const asset=demo(), out=compile(asset);
const checks={
  input(){assert.throws(()=>compile({...asset,frames:[{...asset.frames[0],rgba:[]}]}),/长度/);},
  matte(){assert.deepEqual([...out.frames[0].rgb.slice(0,3)],asset.matte);},
  palette(){assert.ok(out.palette.length<=asset.colors+1);assert.ok(out.frames.every(f=>f.indices.every(i=>i>0&&i<out.palette.length)));},
  quantize(){assert.deepEqual(compile(asset).palette,out.palette);assert.ok(out.errors.some(error=>error.rms>0));},
  timing(){assert.equal(out.timeline.at(-1).end,asset.frames.reduce((sum,f)=>sum+f.delay,0));},
  rectangle(){assert.equal(out.patches[0].w,asset.width);assert.ok(out.patches.slice(1,-1).some(p=>p.w<asset.width&&p.h<asset.height));},
  hold(){const p=out.patches.at(-1);assert.equal(p.changed,0);assert.deepEqual([...p.pixels],[0]);assert.equal(p.delay,35);},
  reconstruct(){const canvas=new Uint8Array(asset.width*asset.height);out.patches.forEach((patch,i)=>{for(let y=0;y<patch.h;y+=1)for(let x=0;x<patch.w;x+=1){const value=patch.pixels[y*patch.w+x];if(value)canvas[(patch.y+y)*asset.width+patch.x+x]=value;}assert.deepEqual(canvas,out.frames[i].indices);});},
  frame(){assert.equal(inspectFrame(out,0,'indexed').rgba.length,asset.width*asset.height*4);},
  gif(){const data=encode(out);assert.equal(new TextDecoder().decode(data.slice(0,6)),'GIF89a');assert.equal(data.at(-1),0x3b);assert.deepEqual(data,encode(compile(asset)));},
  clipdecode(){const parsed=parse(encode(out));assert.equal(parsed.corrupt,null);assert.deepEqual(parsed.size,{width:48,height:34});assert.equal(parsed.loop,0);assert.deepEqual(parsed.background,[0,0,0]);assert.equal(parsed.images.length,out.patches.length);const {segments,total}=playback(parsed);assert.equal(total,out.timeline.at(-1).end);assert.equal(segments.length,out.frames.length);segments.forEach((segment,k)=>out.frames[k].indices.forEach((index,p)=>assert.deepEqual([...segment.rgba.slice(p*4,p*4+4)],[...out.palette[index],255])));},
  clipsemantics(){const {bytes}=semanticsGif(),parsed=parse(bytes);assert.equal(parsed.corrupt,null);assert.deepEqual(parsed.background,[10,20,30]);const {segments,total}=playback(parsed);assert.equal(total,20);assert.deepEqual(segments.map(s=>[s.begin,s.end]),[[0,5],[5,9],[9,15],[15,18],[18,20]]);const R=[200,0,0,255],G=[0,200,0,255],B=[0,0,200,255],D=[10,20,30,255];const expect=(segment,rows)=>rows.forEach((row,y)=>row.forEach((color,x)=>assert.deepEqual([...segment.rgba.slice((y*4+x)*4,(y*4+x)*4+4)],color)));expect(segments[0],[[R,R,R,R],[R,R,R,R],[D,D,D,D]]);expect(segments[1],[[R,R,R,R],[B,R,B,B],[D,D,D,D]]);expect(segments[2],[[R,R,B,G],[B,R,B,B],[D,D,D,D]]);expect(segments[3],[[R,R,B,D],[B,R,B,B],[B,B,D,D]]);expect(segments[4],[[R,R,B,D],[B,R,B,B],[D,B,D,D]]);},
  clipcut(){const {bytes}=semanticsGif(),parsed=parse(bytes),matte=[1,2,3];const product=clip(parsed,{begin:3,end:17,rect:{x:1,y:0,w:2,h:3},matte});assert.equal(product.total,14);assert.deepEqual(product.frames.map(f=>f.delay),[2,4,6,2]);const R=[200,0,0],B=[0,0,200],D=[10,20,30],flat=(rows)=>Uint8Array.from(rows.flat(2));assert.deepEqual(product.frames[0].rgb,flat([[R,R],[R,R],[D,D]]));assert.deepEqual(product.frames[1].rgb,flat([[R,R],[R,B],[D,D]]));assert.deepEqual(product.frames[2].rgb,flat([[R,B],[R,B],[D,D]]));assert.deepEqual(product.frames[3].rgb,flat([[R,B],[R,B],[B,D]]));const merged=clip(parsed,{begin:0,end:20,rect:{x:0,y:0,w:1,h:1},matte});assert.deepEqual(merged.frames.map(f=>f.delay),[20]);assert.throws(()=>clip(parsed,{begin:0,end:21,rect:{x:0,y:0,w:1,h:1},matte}),(error)=>error instanceof Cutoff&&error.cutoff===20);},
  clipcolors(){const width=32,height=16,rgb=new Uint8Array(width*height*3);for(let i=0;i<width*height;i+=1){rgb[i*3]=(i&7)*32;rgb[i*3+1]=((i>>3)&7)*32;rgb[i*3+2]=((i>>6)&7)*32;}const product={size:{width,height},frames:[{delay:7,rgb}]};assert.ok(tile(rgb,width,height).every(p=>p.palette.length<=256));const bytes=encodeClip(product),parsed=parse(bytes);assert.equal(parsed.corrupt,null);assert.ok(parsed.images.length>1);assert.deepEqual(verifyClip(bytes,product),{frames:1,ticks:7});const {segments}=playback(parsed);for(let p=0;p<width*height;p+=1)for(let c=0;c<3;c+=1)assert.equal(segments[0].rgba[p*4+c],rgb[p*3+c]);},
  clipcorrupt(){const {bytes,marks}=semanticsGif(),broken=parse(bytes.slice(0,marks.midImage4));assert.ok(broken.corrupt);assert.equal(typeof broken.corrupt.block,'string');assert.ok(broken.corrupt.offset<=marks.midImage4);assert.equal(broken.images.length,4);assert.equal(playback(broken).total,15);assert.throws(()=>clip(broken,{begin:0,end:20,rect:{x:0,y:0,w:1,h:1},matte:[0,0,0]}),(error)=>error instanceof Cutoff&&error.cutoff===15);assert.equal(clip(broken,{begin:10,end:15,rect:{x:0,y:0,w:4,h:3},matte:[0,0,0]}).total,5);const tail=parse(bytes.slice(0,-1));assert.ok(tail.corrupt);assert.equal(tail.images.length,6);assert.equal(playback(tail).total,20);},
  clipround(){const {bytes}=semanticsGif(),parsed=parse(bytes),matte=[9,8,7];const product=clip(parsed,{begin:3,end:17,rect:{x:1,y:0,w:2,h:3},matte});const data=encodeClip(product),again=parse(data);assert.equal(again.corrupt,null);assert.equal(again.loop,null);assert.equal(again.images.length,4);assert.deepEqual(verifyClip(data,product),{frames:4,ticks:14});const source=playback(parsed),reopen=playback(again);const at=(segments,t)=>segments.find(s=>t>=s.begin&&t<s.end);for(let t=3;t<17;t+=1){const src=at(source.segments,t),dst=at(reopen.segments,t-3);for(let y=0;y<3;y+=1)for(let x=0;x<2;x+=1)assert.deepEqual([...dst.rgba.slice((y*2+x)*4,(y*2+x)*4+4)],[...src.rgba.slice((y*4+x+1)*4,(y*4+x+1)*4+3),255]);}}
};

const selected=process.argv[2];
if(selected&&!Object.hasOwn(checks,selected))throw new Error(`未知检查 ${selected}`);
for(const [name,check] of Object.entries(checks)){
  if(!selected||name===selected){check();console.log(`OK ${name}`);}
}
