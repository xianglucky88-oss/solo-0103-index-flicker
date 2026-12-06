// 校样求解：先最小化曾挖并集且守面积上限，再最小化面积×时长之和，平手稳定重出。
import {LIMITS,buildProofModel,frameOptions} from './proof-model.js';
import {evaluate} from './flicker.js';

const key=(cells)=>cells.join(',');
const canonical=(digSets)=>digSets.map(set=>[...set].sort((a,b)=>a-b).join(',')).join('|');

export function solveProof(rawInput){
  const model=buildProofModel(rawInput);
  const options=frameOptions(model);
  const delays=model.frames.map(f=>f.delay);
  // 稳定排序：每段选项按格数、再按字典序，保证平手时重出同一解。
  options.forEach(sets=>sets.sort((a,b)=>a.length-b.length||key(a).localeCompare(key(b))));

  let best=null; // {union,cost,signature,digSets,rectCount}
  let minUnion=Infinity; // 第一目标：可行解的最小曾挖并集
  const chosen=options.map(()=>null);
  const union=new Set();

  function rectCountUpTo(frameIndex){
    let count=0;
    for(let i=0;i<=frameIndex&&i<chosen.length;i+=1)if(chosen[i]&&chosen[i].length)count+=1;
    return count;
  }

  function dfs(index){
    if(index===model.frames.length){
      if(union.size===0||union.size>model.areaCap||union.size>minUnion)return;
      if(rectCountUpTo(index-1)>LIMITS.rectangles)return;
      const digSets=chosen.map(cells=>new Set(cells));
      if(evaluate(digSets,model)!==null)return;
      const cost=digSets.reduce((sum,set,i)=>sum+set.size*delays[i],0);
      const signature=canonical(digSets);
      if(!best
        ||union.size<best.union
        ||(union.size===best.union&&cost<best.cost)
        ||(union.size===best.union&&cost===best.cost&&signature<best.signature)){
        best={union:union.size,cost,signature,digSets,rectCount:rectCountUpTo(index-1)};
        minUnion=union.size;
      }
      return;
    }
    for(const cells of options[index]){
      if(union.size+cells.filter(c=>!union.has(c)).length>model.areaCap)continue;
      if(union.size>minUnion)continue; // 只保留达到第一目标的分支
      const added=[];
      cells.forEach(c=>{if(!union.has(c)){union.add(c);added.push(c);}});
      chosen[index]=cells;
      if(rectCountUpTo(index)<=LIMITS.rectangles)dfs(index+1);
      added.forEach(c=>union.delete(c));
      chosen[index]=null;
    }
  }
  dfs(0);

  if(!best)return {model,solution:null};
  // 回填每个时段实际采用的矩形许可（与选项单元格一致的许可）。
  const used=best.digSets.map((set,frame)=>{
    if(set.size===0)return null;
    const match=model.permissions.find(p=>p.frame===frame
      &&p.cells.length===set.size&&p.cells.every(c=>set.has(c)));
    return match?{frame,rect:match.rect,cells:[...set].sort((a,b)=>a-b)}:null;
  });
  return {model,solution:{unionArea:best.union,cost:best.cost,digSets:best.digSets,used,rectCount:best.rectCount}};
}
