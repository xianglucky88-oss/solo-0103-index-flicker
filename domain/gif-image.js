import {u16} from './gif-header.js';
import {compress} from './lzw.js';
import {subBlocks} from './sub-blocks.js';
export function gifImage(patch,minimum) {
  const control=Uint8Array.from([0x21,0xf9,4,4|Number(patch.transparent),...u16(patch.delay),0,0]);
  const image=Uint8Array.from([0x2c,...u16(patch.x),...u16(patch.y),...u16(patch.w),...u16(patch.h),0,minimum]);
  return [control,image,subBlocks(compress(patch.pixels,minimum))];
}
