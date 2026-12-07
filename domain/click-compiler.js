import {version} from '../core/validation.js';
import {size} from './size.js';
import {validateMatte} from './matte.js';
import {readConstraint, readParts} from './click-constraint.js';
import {clickFrames} from './click-frames.js';
import {solveSlots} from './click-solve.js';
import {clickBlocks} from './click-blocks.js';
import {verifyErrors} from './click-error.js';

// 点击交件主编译：读取 RGBA 原帧与逐像素动作标注，产出
// 普通 GIF 可用的全局索引画布序列、每轮图像块、静态槽表与全部约束证据。
// 任一约束无法满足即抛错，由调用方决定不发布，旧素材保持不变。
export function compileClick(input) {
  version(input);
  const dimensions = size(input);
  const matte = validateMatte(input.matte);
  const constraint = readConstraint(input.constraint);

  const frames = clickFrames(input.frames, dimensions, matte)
    .map((frame, index) => ({...frame, sourceIndex: index}));
  const parts = readParts(input.parts, frames.map((frame) => frame.action));

  const {indexed, palette, slotTable} = solveSlots(frames, constraint);
  const blocks = clickBlocks(indexed, dimensions);
  if (blocks.length > constraint.maxBlocks) {
    throw new Error(`每轮实际图像块数 ${blocks.length} 超过上限 ${constraint.maxBlocks}，无可行解`);
  }

  const displaySlots = palette.length - 1; // 去掉 0 号透明跳过槽，全局色表至多 16 色
  if (displaySlots > constraint.maxSlots - 1 || palette.length > 16) {
    throw new Error('显示槽数量超过上限，无可行解');
  }

  const errorReport = verifyErrors(indexed, palette, constraint.maxError);
  if (!errorReport.ok) {
    throw new Error('存在像素超过 RGB 欧氏误差上限，无可行解');
  }

  // 槽表只保留播放器需要的静态信息：槽编号 -> 全片唯一动作。透明跳过槽不在其中。
  const staticSlots = slotTable.map((slot) => ({
    slot: slot.id,
    action: slot.action,
    part: slot.action === 0 ? null : parts.get(slot.action)?.name ?? `部件 ${slot.action}`,
    rgb: slot.rgb,
  }));

  let elapsed = 0;
  const timeline = indexed.map((frame) => {
    const begin = elapsed;
    elapsed += frame.delay;
    return {frame: frame.sourceIndex, begin, end: elapsed, ms: frame.delay * 10};
  });

  return {
    version: 1,
    size: dimensions,
    matte,
    palette,
    slots: staticSlots,
    parts: [...parts.values()].filter((part) => part.id !== 0),
    frames: indexed.map((frame) => ({
      sourceIndex: frame.sourceIndex,
      delay: frame.delay,
      indices: frame.indices,
      action: frame.action,
      rgb: frame.rgb,
    })),
    blocks,
    errors: errorReport.perFrame,
    timeline,
    loop: input.loop == null ? null : input.loop,
    constraint,
  };
}
