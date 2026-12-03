import {integer,version} from '../core/validation.js';
import {size} from './size.js';
import {frames} from './frames.js';
import {validateMatte,flatten} from './matte.js';
import {palette} from './palette.js';
import {quantize} from './quantize.js';
import {patches} from './patch.js';
import {colorError} from './error.js';
import {timeline} from './timeline.js';
export function compile(input) {
  version(input);
  const dimensions=size(input), matte=validateMatte(input.matte);
  const flattened=frames(input.frames,dimensions).map(frame=>({delay:frame.delay,rgb:flatten(frame.rgba,matte)}));
  const colors=palette(flattened,integer(input.colors,2,63,'可见色数'));
  const indexed=quantize(flattened,colors);
  return {size:dimensions,palette:colors,frames:indexed,patches:patches(indexed,dimensions),errors:indexed.map(frame=>colorError(frame,colors)),timeline:timeline(indexed),loop:input.loop==null?null:integer(input.loop,0,65535,'循环次数')};
}
