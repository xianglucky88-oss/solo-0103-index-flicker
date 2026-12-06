// 题述 5×2 零起校样：首行 1–3 列前两段白、末段黑；次行 4 列仅第二段白，其余黑。
// 时长 6/2/2 刻；门槛 765、窗 2 刻、连通至少两格；底板黑与灰 100；面积上限三。
const WHITE=[255,255,255,255], BLACK=[0,0,0,255];
const W=5,H=2;

function frame(pattern,delay){
  const rgba=[];
  for(let y=0;y<H;y+=1)for(let x=0;x<W;x+=1)rgba.push(...(pattern(y,x)?WHITE:BLACK));
  return {delay,rgba};
}

// 许可：首行三个单格（列 1/2/3）及整条首行（每段各一组），共 12 对。
const makeRect=(x,y,w,h)=>({x,y,w,h});
function permissions(){
  const list=[];
  for(let f=0;f<3;f+=1){
    for(const x of [1,2,3])list.push({frame:f,rect:makeRect(x,0,1,1)});
    list.push({frame:f,rect:makeRect(0,0,5,1)});
  }
  return list;
}

export function proofDemo(overrides={}){
  const frames=[
    frame((y,x)=>y===0&&x>=1&&x<=3,6),
    frame((y,x)=>(y===0&&x>=1&&x<=3)||(y===1&&x===3),2),
    frame(()=>false,2),
  ];
  return {
    version:1,width:W,height:H,
    threshold:765,window:2,minComponent:2,areaCap:3,
    backgrounds:[[0,0,0],[100,100,100]],
    frames,permissions:permissions(),protected:[],
    ...overrides,
  };
}

export const PROOF_CONSTANTS={W,H,row0Cells:[1,2,3],centerCell:2,secondRowWhite:8};
