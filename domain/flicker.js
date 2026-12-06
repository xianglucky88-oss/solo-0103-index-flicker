// 连闪判定：在任一指定纯色底板上，含跨圈任两次切换，间隔未超时间窗，
// 同一批像素两次 RGB 通道和值变化均达门槛且反向，并存在规定大小的四连通块，即不合格。
const sum3=(rgb,i)=>rgb[i]+rgb[i+1]+rgb[i+2];

// 由「每段实际显示的不透明 RGB 缓冲」序列生成切换节点（段边界，回绕）。
export function switches(layers){
  const n=layers.length;
  const nodes=[];
  for(let i=0;i<n;i+=1)nodes.push({from:i,to:(i+1)%n});
  return nodes;
}

// 相邻段开始时刻（刻），用于计算两次切换间隔。
export function switchTimes(delays){
  const times=[0];
  for(let i=1;i<delays.length;i+=1)times.push(times[i-1]+delays[i-1]);
  return times;
}

// 两次切换在循环时间轴上的最小间隔（含跨圈）。
export function gapBetween(a,b,times,total){
  const d=Math.abs(times[a]-times[b]);
  return Math.min(d,total-d);
}

// 单次切换中，通道和变化达门槛的像素及方向（+1 变亮 / -1 变暗）。
function moving(layerA,layerB,threshold,area){
  const dir=new Int8Array(area);
  for(let p=0;p<area;p+=1){
    const d=sum3(layerB,p*3)-sum3(layerA,p*3);
    if(Math.abs(d)>=threshold)dir[p]=d>0?1:-1;
  }
  return dir;
}

function hasComponent(dirA,dirB,area,width,minComponent){
  const seen=new Uint8Array(area);
  const stack=[];
  for(let start=0;start<area;start+=1){
    if(seen[start]||dirA[start]===0||dirB[start]===0||dirA[start]!==-dirB[start])continue;
    let size=0;
    stack.length=0;stack.push(start);seen[start]=1;
    while(stack.length){
      const p=stack.pop();size+=1;
      if(size>=minComponent)return true;
      const x=p%width,y=(p/width)|0;
      const neighbors=[p-width,p+width];
      if(x>0)neighbors.push(p-1);
      if(x<width-1)neighbors.push(p+1);
      for(const q of neighbors){
        if(q<0||q>=area||seen[q])continue;
        if(dirA[q]!==0&&dirB[q]!==0&&dirA[q]===-dirB[q]){seen[q]=1;stack.push(q);}
      }
    }
  }
  return false;
}

// 在单一底板上判定整套切换是否合格：返回首个违例节点对，否则 null。
export function firstFlicker(layers,delays,width,{threshold,window,minComponent}){
  const area=layers[0].length/3, n=layers.length;
  const total=delays.reduce((a,b)=>a+b,0);
  const times=switchTimes(delays);
  const dirs=switches(layers).map(node=>moving(layers[node.from],layers[node.to],threshold,area));
  for(let a=0;a<n;a+=1)for(let b=a+1;b<n;b+=1){
    if(gapBetween(a,b,times,total)>window)continue;
    if(hasComponent(dirs[a],dirs[b],area,width,minComponent))return {a,b};
  }
  return null;
}

// 挖处透明 → 合成到底板；未挖格保持原 RGB。
export function composite(rgbLayer,digSet,bg,area){
  const out=new Uint8Array(area*3);
  for(let p=0;p<area;p+=1){
    const target=digSet.has(p)?bg:[rgbLayer[p*3],rgbLayer[p*3+1],rgbLayer[p*3+2]];
    out[p*3]=target[0];out[p*3+1]=target[1];out[p*3+2]=target[2];
  }
  return out;
}

// 对所有底板做连闪检查，返回 {background,violation} 或 null。
export function evaluate(digSets,model){
  for(const bg of model.backgrounds){
    const layers=model.frames.map((frame,index)=>{
      const rgb=new Uint8Array(model.area*3);
      for(let p=0;p<model.area;p+=1){
        rgb[p*3]=frame.rgba[p*4];rgb[p*3+1]=frame.rgba[p*4+1];rgb[p*3+2]=frame.rgba[p*4+2];
      }
      return composite(rgb,digSets[index],bg,model.area);
    });
    const violation=firstFlicker(layers,model.frames.map(f=>f.delay),model.width,model);
    if(violation)return {background:bg,violation};
  }
  return null;
}
