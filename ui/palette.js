import {node} from './document.js';
export function showPalette(container,colors){
  container.replaceChildren(...colors.slice(1).map(([r,g,b])=>{
    const chip=node('span');chip.style.background=`rgb(${r} ${g} ${b})`;chip.title=`${r}, ${g}, ${b}`;return chip;
  }));
}
