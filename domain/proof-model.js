// 双底板防连闪校样：输入模型与硬约束（许可、保护、矩形、时段对、面积上限）。
import {integer,list,requireValue} from '../core/validation.js';

export const LIMITS={rectangles:16,pairs:20,colors:63};

// 矩形规范为 {x,y,w,h}，全部零起行列，裁剪到画幅后返回覆盖格序号集合。
export function cellsOf(rect,width,height){
  const x0=Math.max(0,rect.x), y0=Math.max(0,rect.y);
  const x1=Math.min(width,rect.x+rect.w), y1=Math.min(height,rect.y+rect.h);
  const cells=[];
  for(let y=y0;y<y1;y+=1)for(let x=x0;x<x1;x+=1)cells.push(y*width+x);
  return cells.sort((a,b)=>a-b);
}

export function buildProofModel(input){
  integer(input.width,1,512,'画幅宽');
  integer(input.height,1,512,'画幅高');
  const {width,height}=input;
  const area=width*height;
  integer(input.threshold,1,765*3,'通道和门槛');
  integer(input.window,1,100000,'时间窗');
  integer(input.minComponent,1,area,'连通块下限');
  integer(input.areaCap,1,area,'面积上限');
  list(input.frames,1,64,'原段');
  list(input.backgrounds,1,4,'纯色底板');
  input.backgrounds.forEach(bg=>list(bg,3,3,'底板 RGB').forEach(v=>integer(v,0,255,'底板通道')));
  // 原段：每段一块、原时长，rgba 为行优先 RGBA 字节。
  const frames=input.frames.map((frame,index)=>{
    requireValue(frame.rgba.length===area*4,`第 ${index} 段 RGBA 长度不合画幅`);
    integer(frame.delay,1,100000,`第 ${index} 段时长`);
    return {delay:frame.delay,rgba:Uint8Array.from(frame.rgba)};
  });
  // 许可对：{frame,rect}，至多 pairs 个；同段同矩形去重。
  const rawPairs=list(input.permissions,1,LIMITS.pairs,'时段矩形许可对');
  const seen=new Set();
  const permissions=rawPairs.map(pair=>{
    integer(pair.frame,0,frames.length-1,'许可时段');
    requireValue(Number.isInteger(pair.rect?.x)&&Number.isInteger(pair.rect?.y)
      &&Number.isInteger(pair.rect?.w)&&Number.isInteger(pair.rect?.h),'矩形须为整数边界');
    integer(pair.rect.w,1,width,'矩形宽');integer(pair.rect.h,1,height,'矩形高');
    const key=`${pair.frame}:${pair.rect.x},${pair.rect.y},${pair.rect.w},${pair.rect.h}`;
    requireValue(!seen.has(key),'许可对重叠去重');seen.add(key);
    const cells=cellsOf(pair.rect,width,height);
    requireValue(cells.length>0,'许可矩形须覆盖至少一格');
    return {frame:pair.frame,rect:pair.rect,cells};
  });
  // 保护格：许可矩形内的保护格不得挖，裁剪保护格后去重保留其余格。
  const protectedCells=new Set((input.protected??[]).map(cell=>{
    integer(cell,0,area-1,'保护格序号');return cell;
  }));
  const allowed=[];
  for(const pair of permissions){
    const cells=pair.cells.filter(cell=>!protectedCells.has(cell));
    if(cells.length===0)continue;
    const signature=cells.join(',');
    if(!allowed.some(p=>p.frame===pair.frame&&p.cells.join(',')===signature)){
      allowed.push({frame:pair.frame,rect:pair.rect,cells});
    }
  }
  requireValue(allowed.length>0,'保护格裁剪后须保留至少一个许可对');
  return {
    width,height,area,frames,
    threshold:input.threshold,window:input.window,minComponent:input.minComponent,
    areaCap:input.areaCap,backgrounds:input.backgrounds.map(bg=>[...bg]),
    permissions:allowed,protectedCells,
  };
}

// 每段可任取若干许可的并集（重叠去重），外加「不挖」空选项；按字典序稳定排列。
export function frameOptions(model){
  return model.frames.map((_,frame)=>{
    const pairs=model.permissions.filter(p=>p.frame===frame);
    const sets=[[]];
    const signatures=new Set(['']);
    for(let mask=1;mask<(1<<pairs.length);mask+=1){
      const merged=[...new Set(pairs
        .filter((_,i)=>mask&(1<<i))
        .flatMap(p=>p.cells))].sort((a,b)=>a-b);
      const signature=merged.join(',');
      if(!signatures.has(signature)){signatures.add(signature);sets.push(merged);}
    }
    return sets;
  });
}
