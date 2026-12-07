// 只读 GIF 解码器：仅依赖普通 GIF89a 字节流，解出逐图像块的索引画布（含透明跳过），
// 不读取任何额外的富数据。动作信息全部来自独立的静态槽表。
function readSubBlocks(bytes, offset) {
  const chunks = [];
  let size = bytes[offset];
  let cursor = offset + 1;
  while (size !== 0) {
    chunks.push(bytes.subarray(cursor, cursor + size));
    cursor += size;
    size = bytes[cursor];
    cursor += 1;
  }
  const total = chunks.reduce((sum, chunk) => sum + chunk.length, 0);
  const data = new Uint8Array(total);
  let position = 0;
  for (const chunk of chunks) {
    data.set(chunk, position);
    position += chunk.length;
  }
  return {data, next: cursor};
}

function expandLzw(data, minimum) {
  const clear = 1 << minimum;
  const end = clear + 1;
  const output = [];
  let dictionary = [];
  let width = minimum + 1;
  let bitBuffer = 0;
  let bitCount = 0;
  let cursor = 0;

  const reset = () => {
    dictionary = [];
    for (let i = 0; i < clear; i += 1) dictionary.push([i]);
    dictionary.push(null); // clear
    dictionary.push(null); // end
    width = minimum + 1;
  };
  reset();

  const nextCode = () => {
    while (bitCount < width && cursor < data.length) {
      bitBuffer |= data[cursor] << bitCount;
      bitCount += 8;
      cursor += 1;
    }
    const code = bitBuffer & ((1 << width) - 1);
    bitBuffer >>= width;
    bitCount -= width;
    return code;
  };

  let previous = null;
  while (cursor < data.length || bitCount >= width) {
    const code = nextCode();
    if (code === clear) {
      reset();
      previous = null;
      continue;
    }
    if (code === end) break;

    let entry;
    if (code < dictionary.length && dictionary[code]) {
      entry = dictionary[code];
    } else if (previous) {
      entry = [...previous, previous[0]];
    } else {
      break;
    }
    output.push(...entry);
    if (previous) {
      dictionary.push([...previous, entry[0]]);
      if (dictionary.length === (1 << width) && width < 12) width += 1;
    }
    previous = entry;
  }
  return Uint8Array.from(output);
}

export function decodeGif(bytes) {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  if (new TextDecoder().decode(bytes.subarray(0, 6)) !== 'GIF89a') {
    throw new Error('不是 GIF89a 文件');
  }
  const width = view.getUint16(6, true);
  const height = view.getUint16(8, true);
  const packed = bytes[10];
  const globalBits = (packed & 0x07) + 1;
  const globalSize = 1 << globalBits;
  const globalTable = [];
  let offset = 13;
  for (let i = 0; i < globalSize; i += 1) {
    globalTable.push([bytes[offset], bytes[offset + 1], bytes[offset + 2]]);
    offset += 3;
  }
  const backgroundIndex = bytes[offset];
  offset += 1; // background color index
  offset += 1; // pixel aspect ratio

  const blocks = [];
  let pendingDelay = 0;
  let pendingTransparent = false;
  let transparentIndex = 0;

  while (offset < bytes.length) {
    const introducer = bytes[offset];
    offset += 1;
    if (introducer === 0x3b) break; // trailer
    if (introducer === 0x21) { // extension
      const label = bytes[offset];
      offset += 1;
      if (label === 0xf9) { // graphic control
        const blockSize = bytes[offset];
        const flags = bytes[offset + 1];
        pendingDelay = view.getUint16(offset + 2, true);
        pendingTransparent = Boolean(flags & 1);
        transparentIndex = bytes[offset + 4];
        offset += blockSize + 1; // fields
        offset += 1; // block terminator
      } else {
        const skipped = readSubBlocks(bytes, offset);
        offset = skipped.next;
      }
      continue;
    }
    if (introducer !== 0x2c) {
      const skipped = readSubBlocks(bytes, offset - 1);
      offset = skipped.next;
      continue;
    }

    const left = view.getUint16(offset, true);
    const top = view.getUint16(offset + 2, true);
    const blockWidth = view.getUint16(offset + 4, true);
    const blockHeight = view.getUint16(offset + 6, true);
    const imagePacked = bytes[offset + 8];
    offset += 9;

    let table = globalTable;
    if (imagePacked & 0x80) {
      const localBits = (imagePacked & 0x07) + 1;
      const localSize = 1 << localBits;
      table = [];
      for (let i = 0; i < localSize; i += 1) {
        table.push([bytes[offset], bytes[offset + 1], bytes[offset + 2]]);
        offset += 3;
      }
    }
    const minimum = bytes[offset];
    offset += 1;
    const sub = readSubBlocks(bytes, offset);
    offset = sub.next;
    const indices = expandLzw(sub.data, minimum);

    blocks.push({
      x: left,
      y: top,
      width: blockWidth,
      height: blockHeight,
      delay: pendingDelay,
      transparent: pendingTransparent,
      transparentIndex,
      indices: indices.slice(0, blockWidth * blockHeight),
      table,
    });
    pendingDelay = 0;
    pendingTransparent = false;
  }

  return {width, height, backgroundIndex, palette: globalTable, blocks};
}

// 按 GIF 语义把图像块依次贴回完整索引画布；透明跳过槽不覆盖既有像素。
export function reconstructCanvas(decoded) {
  const canvas = new Uint8Array(decoded.width * decoded.height);
  const stages = [];
  for (const block of decoded.blocks) {
    for (let row = 0; row < block.height; row += 1) {
      for (let col = 0; col < block.width; col += 1) {
        const value = block.indices[row * block.width + col];
        if (block.transparent && value === block.transparentIndex) continue;
        canvas[(block.y + row) * decoded.width + (block.x + col)] = value;
      }
    }
    stages.push(Uint8Array.from(canvas));
  }
  return stages;
}
