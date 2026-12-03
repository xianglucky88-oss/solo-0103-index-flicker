import {integer,requireValue} from '../core/validation.js';
export function size(input){
  const width=integer(input.width,2,128,'动画宽度'),height=integer(input.height,2,128,'动画高度');
  requireValue(width*height<=16384,'动画面积过大');return {width,height};
}
