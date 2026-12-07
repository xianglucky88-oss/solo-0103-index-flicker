import {integer, list, requireValue} from '../core/validation.js';
import {flatten} from './matte.js';

// 每原帧同时给出铺底后的显示 RGB（透明/半透明按原底合成）与逐像素动作标注。
// 外观随 alpha 合成，动作仍严格按标注，不随透明度改变。
export function clickFrames(input, {width, height}, matte) {
  const pixels = width * height;
  return list(input, 1, 32, '动画帧').map((frame, frameIndex) => {
    requireValue(Array.isArray(frame.rgba) && frame.rgba.length === pixels * 4, `第 ${frameIndex + 1} 帧 RGBA 长度不符`);
    requireValue(Array.isArray(frame.action) && frame.action.length === pixels, `第 ${frameIndex + 1} 帧动作标注长度不符`);
    const rgba = Uint8Array.from(frame.rgba, (v) => integer(v, 0, 255, '像素通道'));
    const action = Uint8Array.from(frame.action, (v) => integer(v, 0, 64, '动作编号'));
    return {
      delay: integer(frame.delay, 2, 6000, '停留（百分之一秒）'),
      rgb: flatten(rgba, matte),
      action,
    };
  });
}
