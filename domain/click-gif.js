import {gifHeader, u16} from './gif-header.js';
import {gifImage} from './gif-image.js';

// 点击交件的 GIF 与现有工坊共用 GIF89a 封装：全局色表的 0 号即透明跳过槽，
// 差分块未变更像素写 0。播放器只用普通 GIF 解出的索引画布，不依赖任何私有扩展。
export function encodeClickGif({size, palette, blocks, loop}) {
  const {header, table, minimum} = gifHeader(size, palette);
  const parts = [header, table];
  if (loop !== null) {
    parts.push(Uint8Array.from([
      0x21, 0xff, 11, 78, 69, 84, 83, 67, 65, 80, 69, 50, 46, 48,
      3, 1, ...u16(loop), 0,
    ]));
  }
  for (const block of blocks) parts.push(...gifImage(block, minimum));
  parts.push(Uint8Array.of(0x3b));
  const result = new Uint8Array(parts.reduce((sum, part) => sum + part.length, 0));
  let offset = 0;
  for (const part of parts) {
    result.set(part, offset);
    offset += part.length;
  }
  return result;
}

// 静态槽表：播放器除 GIF 外唯一需要的交件。只含槽编号到动作的固定映射与时间块边界。
export function buildSlotDocument(output) {
  let elapsed = 0;
  const blockTimeline = output.blocks.map((block) => {
    const begin = elapsed;
    elapsed += block.delay;
    return {
      order: block.order,
      begin,
      end: elapsed,
      beginMs: begin * 10,
      endMs: elapsed * 10,
      delay: block.delay,
      frames: block.frameIndexes,
    };
  });
  return {
    version: 1,
    width: output.size.width,
    height: output.size.height,
    totalDelay: elapsed,
    totalMs: elapsed * 10,
    transparentSlot: 0,
    slots: output.slots,
    blocks: blockTimeline,
    parts: output.parts,
  };
}
