import { compress } from './lzw.js';
import { gifHeader, u16 } from './gif-header.js';
import { interlaceRowOrder } from './progressive-gif.js';

export const TICKET = Object.freeze({
  width: 64,
  height: 128,
  visibleColors: 2,
  byteCutoff: 77,
  maxFirstImageDataSubblocks: 64,
  firstChunkBytes: 6,
  secondChunkBytes: 32,
  firstFrameDelayCentiseconds: 35,
  secondFrameDelayCentiseconds: 20,
  localChange: Object.freeze({ x: 32, y: 64, width: 32, height: 8, index: 1 }),
});

export const TICKET_PALETTE = Object.freeze([
  [214, 39, 40],   // 索引 0：条纹与左半幅
  [30, 64, 175],   // 索引 1：非条纹行右半幅
]);

export function ticketPattern(width = TICKET.width, height = TICKET.height) {
  const indices = new Uint8Array(width * height);
  for (let y = 0; y < height; y += 1) {
    // 工单明确限定 0–64 行：其中 8 的倍数为纯色；其余行左右半幅异色。
    const solidStripe = y <= 64 && y % 8 === 0;
    for (let x = 0; x < width; x += 1) {
      indices[y * width + x] = solidStripe ? 0 : (x < width / 2 ? 0 : 1);
    }
  }
  return indices;
}

export function localChangePixels(rect = TICKET.localChange) {
  return new Uint8Array(rect.width * rect.height).fill(rect.index);
}

export function balancedChunkSizes(total, count) {
  if (!Number.isInteger(count) || count <= 0) throw new Error('子块数量必须为正整数');
  if (total < count) throw new Error(`LZW 净荷 ${total} 字节不足以拆成 ${count} 个非空子块`);
  const base = Math.floor(total / count);
  const remainder = total % count;
  return Array.from({ length: count }, (_, i) => base + (i < remainder ? 1 : 0));
}

/** 生成带长度字节和最终零终止符的 GIF 数据子块区。 */
export function buildSubblockSection(payload, sizes) {
  const chunkSizes = sizes ?? balancedChunkSizes(
    payload.length,
    Math.max(1, Math.ceil(payload.length / 255)),
  );
  const sum = chunkSizes.reduce((total, size) => total + size, 0);
  if (sum !== payload.length) {
    throw new Error(`子块长度合计 ${sum} 与 LZW 净荷 ${payload.length} 不一致`);
  }
  if (chunkSizes.some((size) => size < 1 || size > 255)) {
    throw new Error('每个 GIF 数据子块长度必须在 1–255 之间');
  }
  const section = new Uint8Array(payload.length + chunkSizes.length + 1);
  let cursor = 0;
  let write = 0;
  for (const size of chunkSizes) {
    section[write++] = size;
    section.set(payload.subarray(cursor, cursor + size), write);
    write += size;
    cursor += size;
  }
  section[write] = 0;
  return section.subarray(0, write + 1);
}

export function graphicControlExtension(delayCentiseconds, options = {}) {
  const packed = ((options.disposal ?? 0) << 2) |
    (options.userInput ? 0x02 : 0) |
    (options.transparent ? 0x01 : 0);
  return Uint8Array.from([
    0x21, 0xf9, 0x04, packed,
    delayCentiseconds & 0xff, (delayCentiseconds >> 8) & 0xff,
    options.transparentIndex ?? 0, 0x00,
  ]);
}

export function imageDescriptor({ x = 0, y = 0, width, height, interlaced = false, packed = 0 }) {
  if (!width || !height) throw new Error('图像描述符宽高必须为正');
  return Uint8Array.from([
    0x2c,
    ...u16(x), ...u16(y), ...u16(width), ...u16(height),
    (interlaced ? 0x40 : 0) | (packed & 0x3f),
  ]);
}

export function netscapeLoopExtension(loopCount) {
  return Uint8Array.from([
    0x21, 0xff, 0x0b,
    78, 69, 84, 83, 67, 65, 80, 69, 50, 46, 48,
    0x03, 0x01, loopCount & 0xff, (loopCount >> 8) & 0xff, 0x00,
  ]);
}

export function concatBytes(parts) {
  const length = parts.reduce((sum, part) => sum + part.length, 0);
  const result = new Uint8Array(length);
  let offset = 0;
  for (const part of parts) {
    result.set(part, offset);
    offset += part.length;
  }
  return result;
}

/**
 * 构造一个规范 GIF 文档。frames 中的 indices 是解码器输出顺序；
 * interlaced=true 时调用方应已按 GIF 四 pass 顺序重排。
 */
export function encodeGifDocument({
  width,
  height,
  palette = TICKET_PALETTE,
  loopCount = null,
  frames,
}) {
  const { header, table, minimum } = gifHeader({ width, height }, palette);
  const parts = [header, table];
  if (loopCount !== null && loopCount !== undefined) {
    parts.push(netscapeLoopExtension(loopCount));
  }

  const layouts = [];
  for (const frame of frames) {
    const layout = {};
    if (frame.delayCentiseconds !== null && frame.delayCentiseconds !== undefined) {
      layout.controlOffset = concatBytes(parts).length;
      parts.push(graphicControlExtension(frame.delayCentiseconds, frame.control ?? {}));
    }
    layout.descriptorOffset = concatBytes(parts).length;
    parts.push(imageDescriptor({
      x: frame.x ?? 0,
      y: frame.y ?? 0,
      width: frame.width,
      height: frame.height,
      interlaced: Boolean(frame.interlaced),
      packed: frame.packed ?? 0,
    }));
    layout.minimumCodeOffset = concatBytes(parts).length;
    parts.push(Uint8Array.of(frame.minimumCodeSize ?? minimum));

    const lzw = compress(frame.indices, frame.minimumCodeSize ?? minimum);
    layout.lzwLength = lzw.length;
    const section = buildSubblockSection(lzw, frame.chunkSizes);
    layout.dataOffset = concatBytes(parts).length;
    layout.subblockCount = frame.chunkSizes?.length ?? 1;
    layout.terminatorOffset = layout.dataOffset + section.length - 1;
    parts.push(section);
    layouts.push(layout);
  }

  const trailerOffset = concatBytes(parts).length;
  parts.push(Uint8Array.of(0x3b));
  const bytes = concatBytes(parts);
  return { bytes, layout: { width, height, frames: layouts, trailerOffset } };
}

/** 工单指定的 64×128、两色、无循环扩展、77 字节截止向量。 */
export function buildTicketArtifact() {
  const indices = ticketPattern();
  const firstLzw = compress(indices, 2);

  // 用实际 LZW 长度把 77 字节截止点设计成：
  // 第一个 6 字节子块已完整并能解出第 0 行；第二个 32 字节子块只差最后一个字节。
  const firstChunkBytes = TICKET.firstChunkBytes;
  const secondChunkBytes = TICKET.secondChunkBytes;
  const remainingPayload = firstLzw.length - firstChunkBytes - secondChunkBytes;
  const remainingSubblocks = TICKET.maxFirstImageDataSubblocks - 2;
  if (remainingPayload < remainingSubblocks) {
    throw new Error('无法在 64 个数据子块上限内安排 77 字节截止向量');
  }
  const firstChunkSizes = [
    firstChunkBytes,
    secondChunkBytes,
    ...balancedChunkSizes(remainingPayload, remainingSubblocks),
  ];
  if (firstChunkSizes.length > TICKET.maxFirstImageDataSubblocks) {
    throw new Error('首图数据子块超过工单上限');
  }

  const local = TICKET.localChange;
  const document = encodeGifDocument({
    width: TICKET.width,
    height: TICKET.height,
    palette: TICKET_PALETTE,
    loopCount: null,
    frames: [
      {
        width: TICKET.width,
        height: TICKET.height,
        indices,
        delayCentiseconds: TICKET.firstFrameDelayCentiseconds,
        chunkSizes: firstChunkSizes,
      },
      {
        x: local.x,
        y: local.y,
        width: local.width,
        height: local.height,
        indices: localChangePixels(local),
        delayCentiseconds: TICKET.secondFrameDelayCentiseconds,
      },
    ],
  });

  const firstControlOffset = 19; // GIF 头 13 + 两色全局表 6
  const firstDescriptorOffset = firstControlOffset + 8;
  const firstMinimumOffset = firstDescriptorOffset + 10;
  const firstDataOffset = firstMinimumOffset + 1;
  const firstLengthOffset = firstDataOffset;
  const firstPayloadOffset = firstLengthOffset + 1;
  const secondLengthOffset = firstPayloadOffset + firstChunkBytes;
  const secondPayloadOffset = secondLengthOffset + 1;
  const secondLastDataOffset = secondPayloadOffset + secondChunkBytes - 1;

  const layout = {
    ...document.layout,
    ticket: TICKET,
    palette: TICKET_PALETTE,
    pattern: indices,
    firstLzwLength: firstLzw.length,
    firstChunkSizes,
    cutoff: {
      absoluteBytes: TICKET.byteCutoff,
      firstControlOffset,
      firstDescriptorOffset,
      firstMinimumOffset,
      firstDataOffset,
      firstLengthOffset,
      firstPayloadOffset,
      firstChunkBytes,
      secondLengthOffset,
      secondPayloadOffset,
      secondChunkBytes,
      secondLastDataOffset,
      cutoffExcludesSecondLastPayload: secondLastDataOffset === TICKET.byteCutoff,
    },
  };
  return { bytes: document.bytes, layout, firstLzw };
}

/** 构造同图案的交错版本，用于验证四 pass 行归位。 */
export function buildInterlacedTicketArtifact() {
  const source = ticketPattern();
  const order = interlaceRowOrder(TICKET.height);
  const reordered = new Uint8Array(source.length);
  for (let outputRow = 0; outputRow < TICKET.height; outputRow += 1) {
    const actualY = order[outputRow];
    reordered.set(source.subarray(actualY * TICKET.width, (actualY + 1) * TICKET.width), outputRow * TICKET.width);
  }
  return encodeGifDocument({
    width: TICKET.width,
    height: TICKET.height,
    palette: TICKET_PALETTE,
    loopCount: null,
    frames: [{
      width: TICKET.width,
      height: TICKET.height,
      indices: reordered,
      interlaced: true,
      delayCentiseconds: TICKET.firstFrameDelayCentiseconds,
    }],
  });
}

/** 把字节流切成固定长度的绝对偏移分段，最后一段可能较短。 */
export function splitByteRanges(bytes, chunkSize = 32) {
  const ranges = [];
  for (let offset = 0; offset < bytes.length; offset += chunkSize) {
    ranges.push({ offset, data: bytes.subarray(offset, Math.min(bytes.length, offset + chunkSize)) });
  }
  return ranges;
}
