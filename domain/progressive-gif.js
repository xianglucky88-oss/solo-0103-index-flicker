// 渐进式 GIF 首画面交付工作台。
// 该模块不依赖 Node API，可同时被 Node 检查脚本和浏览器页面使用。

export class ProgressiveGifError extends Error {
  constructor(message, details = {}) {
    super(message);
    this.name = 'ProgressiveGifError';
    Object.assign(this, details);
  }
}

export class ByteConflictError extends ProgressiveGifError {
  constructor(message, details = {}) {
    super(message, { ...details, code: 'byte-conflict' });
    this.name = 'ByteConflictError';
  }
}

/**
 * GIF 交错扫描行的输出顺序。
 * 非交错图直接使用输出行号；交错图必须把四个 pass 放回实际画布行。
 */
export function interlaceRowOrder(height) {
  const order = [];
  for (let y = 0; y < height; y += 8) order.push(y);
  for (let y = 4; y < height; y += 8) order.push(y);
  for (let y = 2; y < height; y += 4) order.push(y);
  for (let y = 1; y < height; y += 2) order.push(y);
  if (order.length !== height || new Set(order).size !== height) {
    throw new ProgressiveGifError('交错行序与画布高度不一致', { height, order });
  }
  return order;
}

/**
 * 跨 GIF 子块持续承接的 LZW 解码器。
 * 输入是各完整数据子块的净荷拼接；子块长度字节不属于 LZW 实流。
 */
export class LzwCodeDecoder {
  constructor(minimumCodeSize, { onPixels } = {}) {
    if (!Number.isInteger(minimumCodeSize) || minimumCodeSize < 1 || minimumCodeSize > 12) {
      throw new ProgressiveGifError('非法 LZW 最小码宽', { minimumCodeSize });
    }
    this.minimumCodeSize = minimumCodeSize;
    this.clearCode = 1 << minimumCodeSize;
    this.endCode = this.clearCode + 1;
    this.initialCodeSize = minimumCodeSize + 1;
    this.codeSize = this.initialCodeSize;
    this.onPixels = onPixels;
    this.bitBuffer = 0;
    this.bitCount = 0;
    this.oldCode = null;
    this.endSeen = false;
    this.codeCount = 0;
    this.resetDictionary();
  }

  resetDictionary() {
    this.dictionary = Array.from({ length: this.clearCode }, (_, code) => [code]);
    this.dictionary[this.clearCode] = null;
    this.dictionary[this.endCode] = null;
    this.codeSize = this.initialCodeSize;
    this.oldCode = null;
  }

  push(bytes) {
    for (const byte of bytes) {
      this.bitBuffer |= byte << this.bitCount;
      this.bitCount += 8;
      while (this.bitCount >= this.codeSize) {
        const code = this.bitBuffer & ((1 << this.codeSize) - 1);
        this.bitBuffer >>>= this.codeSize;
        this.bitCount -= this.codeSize;
        this.#decodeCode(code);
        if (this.endSeen) return;
      }
    }
  }

  #decodeCode(code) {
    this.codeCount += 1;
    if (code === this.clearCode) {
      this.resetDictionary();
      return;
    }
    if (code === this.endCode) {
      this.endSeen = true;
      return;
    }

    let entry;
    if (this.oldCode === null) {
      if (!Array.isArray(this.dictionary[code])) {
        throw new ProgressiveGifError(`非法 LZW 首码 ${code}`, {
          code, codeSize: this.codeSize, codeCount: this.codeCount,
        });
      }
      entry = this.dictionary[code];
    } else {
      const oldEntry = this.dictionary[this.oldCode];
      if (!Array.isArray(oldEntry)) {
        throw new ProgressiveGifError(`LZW 旧码 ${this.oldCode} 不在字典中`, {
          code: this.oldCode, codeCount: this.codeCount,
        });
      }
      if (Array.isArray(this.dictionary[code])) {
        entry = this.dictionary[code];
      } else if (code === this.dictionary.length) {
        // GIF 规范允许的 KwKw 特例。
        entry = [...oldEntry, oldEntry[0]];
      } else {
        throw new ProgressiveGifError(`非法 LZW 码 ${code}`, {
          code, codeSize: this.codeSize, dictionarySize: this.dictionary.length,
          codeCount: this.codeCount,
        });
      }
      this.dictionary.push([...oldEntry, entry[0]]);
      if (this.dictionary.length === (1 << this.codeSize) && this.codeSize < 12) {
        this.codeSize += 1;
      }
    }

    this.onPixels?.(entry);
    this.oldCode = code;
  }
}

/**
 * 增量 GIF 结构解析器。
 * 只把已经连续收到的前缀字节喂入；内部保留跨包头、跨子块和跨 LZW 码的状态。
 */
export class StreamingGifParser {
  constructor(handlers = {}) {
    this.handlers = handlers;
    this.buffer = new Uint8Array(4096);
    this.length = 0;
    this.position = 0;
    this.bufferBase = 0;

    this.phase = 'header';
    this.version = null;
    this.screen = null;
    this.globalPalette = null;
    this.loopCount = null;
    this.loopDeclared = false;
    this.trailerSeen = false;
    this.trailerOffset = null;
    this.trailingBytes = 0;

    this.frames = [];
    this.currentFrame = null;
    this.pendingControl = null;
    this.extension = null;
    this.eof = false;
  }

  get remaining() {
    return this.length - this.position;
  }

  compact() {
    if (this.position === 0) return;
    this.buffer.copyWithin(0, this.position, this.length);
    this.bufferBase += this.position;
    this.length -= this.position;
    this.position = 0;
  }

  ensureCapacity(required) {
    if (required <= this.buffer.length) return;
    let capacity = this.buffer.length;
    while (capacity < required) capacity *= 2;
    const next = new Uint8Array(capacity);
    next.set(this.buffer.subarray(0, this.length));
    this.buffer = next;
  }

  push(chunk, absoluteBase) {
    const bytes = chunk instanceof Uint8Array ? chunk : Uint8Array.from(chunk);
    this.compact();
    const expectedBase = this.bufferBase + this.length;
    if (absoluteBase !== undefined && absoluteBase !== expectedBase) {
      throw new ProgressiveGifError('解析器收到非连续前缀扩展', {
        absoluteBase, expectedBase,
      });
    }
    this.ensureCapacity(this.length + bytes.length);
    this.buffer.set(bytes, this.length);
    this.length += bytes.length;
    this.parse();
  }

  finish() {
    this.eof = true;
    this.parse();
    if (this.phase === 'done') return this;
    if (!this.trailerSeen) {
      throw new ProgressiveGifError('缺少 GIF 尾标 0x3B', {
        code: 'missing-trailer',
        offset: this.bufferBase + this.length,
        phase: this.phase,
      });
    }
    throw new ProgressiveGifError('GIF 尚未解析完成', {
      code: 'incomplete-gif',
      offset: this.bufferBase + this.length,
      phase: this.phase,
    });
  }

  parse() {
    while (this.phase !== 'done' && this.position < this.length) {
      if (!this.step()) break;
    }
  }

  u8(at = 0) {
    return this.buffer[this.position + at];
  }

  u16(at = 0) {
    return this.u8(at) | (this.u8(at + 1) << 8);
  }

  absoluteOffset(at = 0) {
    return this.bufferBase + this.position + at;
  }

  consume(count) {
    this.position += count;
  }

  ascii(at, count) {
    let text = '';
    for (let i = 0; i < count; i += 1) text += String.fromCharCode(this.u8(at + i));
    return text;
  }

  step() {
    switch (this.phase) {
      case 'header':
        return this.stepHeader();
      case 'logical-screen':
        return this.stepLogicalScreen();
      case 'block-introducer':
        return this.stepBlockIntroducer();
      case 'extension-label':
        return this.stepExtensionLabel();
      case 'gce-size':
        return this.stepGceSize();
      case 'gce-data':
        return this.stepGceData();
      case 'gce-terminator':
        return this.stepGceTerminator();
      case 'extension-subblock-length':
        return this.stepExtensionSubblockLength();
      case 'image-descriptor':
        return this.stepImageDescriptor();
      case 'image-local-palette':
        return this.stepImageLocalPalette();
      case 'image-minimum-code':
        return this.stepImageMinimumCode();
      case 'image-subblock-length':
        return this.stepImageSubblockLength();
      default:
        throw new ProgressiveGifError(`未知解析阶段 ${this.phase}`);
    }
  }

  stepHeader() {
    if (this.remaining < 6) return false;
    const signature = this.ascii(0, 6);
    if (signature !== 'GIF87a' && signature !== 'GIF89a') {
      throw new ProgressiveGifError('不是有效的 GIF 文件头', {
        code: 'bad-gif-header', offset: this.absoluteOffset(0), signature,
      });
    }
    this.version = signature;
    this.consume(6);
    this.phase = 'logical-screen';
    this.handlers.metadata?.({ type: 'header', version: signature });
    return true;
  }

  stepLogicalScreen() {
    if (this.remaining < 7) return false;
    const packed = this.u8(4);
    const globalTableBytes = packed & 0x80 ? 3 * (1 << ((packed & 7) + 1)) : 0;
    if (this.remaining < 7 + globalTableBytes) return false;

    this.screen = {
      width: this.u16(0),
      height: this.u16(2),
      packed,
      globalColorTable: Boolean(packed & 0x80),
      colorResolution: ((packed >> 4) & 7) + 1,
      sort: Boolean(packed & 0x08),
      globalColorTableSize: 1 << (packed & 7),
      backgroundIndex: this.u8(5),
      pixelAspectRatio: this.u8(6),
    };
    if (globalTableBytes > 0) {
      this.globalPalette = this.buffer.slice(
        this.position + 7,
        this.position + 7 + globalTableBytes,
      );
    }
    this.consume(7 + globalTableBytes);
    this.phase = 'block-introducer';
    this.handlers.screen?.({ ...this.screen, palette: this.globalPalette });
    return true;
  }

  stepBlockIntroducer() {
    if (this.remaining < 1) return false;
    const introducer = this.u8(0);
    const offset = this.absoluteOffset(0);
    this.consume(1);

    if (introducer === 0x3b) {
      this.trailerSeen = true;
      this.trailerOffset = offset;
      this.phase = 'done';
      this.handlers.trailer?.({ offset });
      return true;
    }
    if (introducer === 0x2c) {
      this.descriptorOffset = offset;
      this.phase = 'image-descriptor';
      return true;
    }
    if (introducer === 0x21) {
      this.phase = 'extension-label';
      return true;
    }
    throw new ProgressiveGifError(`未知 GIF 块引导字节 0x${introducer.toString(16).padStart(2, '0')}`, {
      code: 'unknown-block', offset,
    });
  }

  stepExtensionLabel() {
    if (this.remaining < 1) return false;
    const label = this.u8(0);
    const offset = this.absoluteOffset(0);
    this.consume(1);
    this.extension = { label, offset, payload: [] };
    if (label === 0xf9) {
      this.phase = 'gce-size';
    } else {
      this.phase = 'extension-subblock-length';
    }
    this.handlers.extensionStart?.({ label, offset });
    return true;
  }

  stepGceSize() {
    if (this.remaining < 1) return false;
    const size = this.u8(0);
    if (size !== 4) {
      throw new ProgressiveGifError(`Graphic Control Extension 长度应为 4，实际 ${size}`, {
        code: 'bad-gce-size', offset: this.absoluteOffset(0),
      });
    }
    this.consume(1);
    this.phase = 'gce-data';
    return true;
  }

  stepGceData() {
    if (this.remaining < 4) return false;
    const packed = this.u8(0);
    const delayCentiseconds = this.u16(1);
    this.pendingControl = {
      packed,
      disposal: (packed >> 2) & 0x07,
      userInput: Boolean(packed & 0x02),
      transparent: Boolean(packed & 0x01),
      transparentIndex: this.u8(3),
      delayCentiseconds,
      delayMilliseconds: delayCentiseconds * 10,
    };
    this.consume(4);
    this.phase = 'gce-terminator';
    return true;
  }

  stepGceTerminator() {
    if (this.remaining < 1) return false;
    const terminator = this.u8(0);
    if (terminator !== 0) {
      throw new ProgressiveGifError('Graphic Control Extension 缺少零终止子块', {
        code: 'bad-gce-terminator', offset: this.absoluteOffset(0),
      });
    }
    this.consume(1);
    this.phase = 'block-introducer';
    this.handlers.control?.(this.pendingControl);
    return true;
  }

  stepExtensionSubblockLength() {
    if (this.remaining < 1) return false;
    const length = this.u8(0);
    const lengthOffset = this.absoluteOffset(0);

    if (length === 0) {
      this.consume(1);
      const extension = this.extension;
      this.extension = null;
      this.phase = 'block-introducer';
      this.handlers.extensionEnd?.(extension);
      return true;
    }
    if (this.remaining < 1 + length) return false;

    const data = this.buffer.slice(this.position + 1, this.position + 1 + length);
    this.consume(1 + length);
    this.extension.payload.push(data);
    this.handleExtensionSubblock(this.extension.label, data, lengthOffset);
    this.handlers.extensionSubblock?.({ label: this.extension.label, data, offset: lengthOffset });
    return true;
  }

  handleExtensionSubblock(label, data) {
    if (label !== 0xff) return;
    if (data.length === 11 && this.asciiBytes(data, 0, 11) === 'NETSCAPE2.0') {
      this.loopDeclared = true;
      return;
    }
    if (data.length === 3 && data[0] === 0x01) {
      this.loopCount = data[1] | (data[2] << 8);
    }
  }

  asciiBytes(bytes, at, count) {
    let text = '';
    for (let i = 0; i < count; i += 1) text += String.fromCharCode(bytes[at + i]);
    return text;
  }

  stepImageDescriptor() {
    if (this.remaining < 9) return false;
    const packed = this.u8(8);
    const frame = {
      index: this.frames.length,
      descriptorOffset: this.descriptorOffset,
      x: this.u16(0),
      y: this.u16(2),
      width: this.u16(4),
      height: this.u16(6),
      packed,
      interlaced: Boolean(packed & 0x40),
      localColorTable: Boolean(packed & 0x80),
      localColorTableEntries: 1 << ((packed & 7) + 1),
      palette: this.globalPalette,
      control: this.pendingControl,
      minimumCodeSize: null,
      lzw: null,
      rowOrder: [],
      outputRowCount: 0,
      canvasRows: Array.from({ length: this.u16(6) }, () => null),
      receivedRows: new Set(),
      pixelQueue: [],
      dataSubblocks: 0,
      completeDataSubblocks: 0,
      payloadBytes: 0,
      terminatorOffset: null,
      complete: false,
    };
    this.pendingControl = null;
    this.currentFrame = frame;
    this.consume(9);

    if (frame.localColorTable) {
      frame.localTableBytes = 3 * frame.localColorTableEntries;
      this.phase = 'image-local-palette';
    } else {
      frame.rowOrder = frame.interlaced ? interlaceRowOrder(frame.height) :
        Array.from({ length: frame.height }, (_, y) => y);
      this.phase = 'image-minimum-code';
    }
    this.handlers.imageStart?.(this.serializeFrame(frame));
    return true;
  }

  stepImageLocalPalette() {
    const frame = this.currentFrame;
    if (this.remaining < frame.localTableBytes) return false;
    frame.palette = this.buffer.slice(this.position, this.position + frame.localTableBytes);
    this.consume(frame.localTableBytes);
    frame.rowOrder = frame.interlaced ? interlaceRowOrder(frame.height) :
      Array.from({ length: frame.height }, (_, y) => y);
    this.phase = 'image-minimum-code';
    return true;
  }

  stepImageMinimumCode() {
    if (this.remaining < 1) return false;
    const minimumCodeSize = this.u8(0);
    if (minimumCodeSize < 1 || minimumCodeSize > 11) {
      throw new ProgressiveGifError(`非法 LZW 最小码宽字节 ${minimumCodeSize}`, {
        code: 'bad-lzw-minimum', offset: this.absoluteOffset(0),
      });
    }
    this.consume(1);
    const frame = this.currentFrame;
    frame.minimumCodeSize = minimumCodeSize;
    frame.lzw = new LzwCodeDecoder(minimumCodeSize, {
      onPixels: (pixels) => this.consumeDecodedPixels(frame, pixels),
    });
    this.phase = 'image-subblock-length';
    return true;
  }

  stepImageSubblockLength() {
    if (this.remaining < 1) return false;
    const length = this.u8(0);
    const lengthOffset = this.absoluteOffset(0);
    const frame = this.currentFrame;

    if (length === 0) {
      this.consume(1);
      frame.terminatorOffset = lengthOffset;
      if (frame.pixelQueue.length !== 0 || frame.outputRowCount !== frame.height) {
        throw new ProgressiveGifError('图像在完整行边界之前结束', {
          code: 'incomplete-image-rows',
          frameIndex: frame.index,
          offset: lengthOffset,
          outputRows: frame.outputRowCount,
          height: frame.height,
          queuedPixels: frame.pixelQueue.length,
        });
      }
      if (!frame.lzw.endSeen) {
        throw new ProgressiveGifError('LZW 流缺少结束码', {
          code: 'missing-lzw-end',
          frameIndex: frame.index,
          offset: lengthOffset,
        });
      }
      frame.complete = true;
      this.frames.push(frame);
      this.currentFrame = null;
      this.phase = 'block-introducer';
      this.handlers.frameComplete?.(this.serializeFrame(frame));
      return true;
    }

    if (this.remaining < 1 + length) return false;
    const payloadOffset = this.absoluteOffset(1);
    const payload = this.buffer.slice(this.position + 1, this.position + 1 + length);
    try {
      frame.lzw.push(payload);
    } catch (error) {
      throw new ProgressiveGifError(error.message, {
        ...(error.details ?? {}),
        code: 'lzw-decode-error',
        causeCode: error.code ?? null,
        frameIndex: frame.index,
        payloadOffset,
        payloadLength: length,
      });
    }
    this.consume(1 + length);
    frame.dataSubblocks += 1;
    frame.completeDataSubblocks += 1;
    frame.payloadBytes += length;
    return true;
  }

  consumeDecodedPixels(frame, pixels) {
    for (const pixel of pixels) frame.pixelQueue.push(pixel);
    while (frame.pixelQueue.length >= frame.width) {
      const outputRow = frame.outputRowCount;
      const indices = Uint8Array.from(frame.pixelQueue.splice(0, frame.width));
      const relativeY = frame.rowOrder[outputRow];
      if (relativeY === undefined) {
        throw new ProgressiveGifError('LZW 解出的行数超过图像高度', {
          code: 'too-many-rows', frameIndex: frame.index, outputRow, height: frame.height,
        });
      }
      frame.outputRowCount += 1;
      frame.canvasRows[relativeY] = indices;
      frame.receivedRows.add(relativeY);
      const event = {
        type: 'row',
        frameIndex: frame.index,
        outputRow,
        relativeY,
        y: frame.y + relativeY,
        x: frame.x,
        width: frame.width,
        height: frame.height,
        interlaced: frame.interlaced,
        indices,
        palette: frame.palette,
        delayCentiseconds: frame.control?.delayCentiseconds ?? null,
      };
      this.handlers.row?.(event);
    }
  }

  serializeFrame(frame) {
    return {
      index: frame.index,
      x: frame.x,
      y: frame.y,
      width: frame.width,
      height: frame.height,
      packed: frame.packed,
      interlaced: frame.interlaced,
      palette: frame.palette ? frame.palette.slice() : null,
      control: frame.control ? { ...frame.control } : null,
      minimumCodeSize: frame.minimumCodeSize,
      dataSubblocks: frame.dataSubblocks,
      completeDataSubblocks: frame.completeDataSubblocks,
      payloadBytes: frame.payloadBytes,
      terminatorOffset: frame.terminatorOffset,
      complete: frame.complete,
      receivedRows: [...frame.receivedRows].sort((a, b) => a - b),
      rows: frame.canvasRows.map((row, y) => ({
        y,
        status: row ? 'received' : 'missing',
        indices: row ? row.slice() : null,
      })),
    };
  }
}

class ByteRangeStore {
  constructor() {
    this.ranges = [];
  }

  add(offset, input) {
    if (!Number.isSafeInteger(offset) || offset < 0) {
      throw new TypeError(`非法绝对偏移 ${offset}`);
    }
    const data = input instanceof Uint8Array ? input : Uint8Array.from(input);
    const start = offset;
    const end = start + data.length;

    for (const range of this.ranges) {
      if (end <= range.start || start >= range.end) continue;
      const overlapStart = Math.max(start, range.start);
      const overlapEnd = Math.min(end, range.end);
      for (let i = 0; i < overlapEnd - overlapStart; i += 1) {
        const incoming = data[overlapStart - start + i];
        const existing = range.data[overlapStart - range.start + i];
        if (incoming !== existing) {
          const conflictOffset = overlapStart + i;
          throw new ByteConflictError('重叠分段在绝对偏移处字节不同，已停在冲突位置', {
            offset: conflictOffset,
            expected: existing,
            received: incoming,
            existingRange: { start: range.start, end: range.end },
            segment: { start, end },
          });
        }
      }
    }

    const affected = this.ranges.filter(
      (range) => !(end < range.start || start > range.end),
    );
    const mergedStart = Math.min(start, ...affected.map((range) => range.start));
    const mergedEnd = Math.max(end, ...affected.map((range) => range.end));
    const merged = new Uint8Array(mergedEnd - mergedStart);
    for (const range of affected) {
      merged.set(range.data, range.start - mergedStart);
    }
    merged.set(data, start - mergedStart);

    this.ranges = this.ranges
      .filter((range) => !affected.includes(range))
      .concat({ start: mergedStart, end: mergedEnd, data: merged })
      .sort((a, b) => a.start - b.start);

    return { start: mergedStart, end: mergedEnd, data: merged };
  }

  get prefixLength() {
    return this.ranges[0]?.start === 0 ? this.ranges[0].end : 0;
  }

  get prefixBytes() {
    const range = this.ranges[0];
    if (!range || range.start !== 0) {
      throw new ProgressiveGifError('连续前缀尚未从偏移 0 开始', { prefixLength: 0 });
    }
    return range.data;
  }

  get maxEnd() {
    return this.ranges.reduce((maximum, range) => Math.max(maximum, range.end), 0);
  }
}

function createProofCanvas(width, height) {
  return {
    width,
    height,
    rgba: new Uint8ClampedArray(width * height * 4),
    rowStatus: new Array(height).fill('missing'),
    paintedRows: new Set(),
  };
}

function paintRow(proof, event) {
  const { y, x, width, indices, palette } = event;
  if (y < 0 || y >= proof.height || x < 0 || x + width > proof.width) {
    throw new ProgressiveGifError('解出行超出画布', { y, x, width, proofWidth: proof.width, proofHeight: proof.height });
  }
  if (proof.paintedRows.has(`${event.frameIndex}:${y}`)) return;
  for (let rowX = 0; rowX < width; rowX += 1) {
    const index = indices[rowX];
    const pixelOffset = ((y * proof.width) + x + rowX) * 4;
    if (palette && index * 3 + 2 < palette.length) {
      proof.rgba[pixelOffset] = palette[index * 3];
      proof.rgba[pixelOffset + 1] = palette[index * 3 + 1];
      proof.rgba[pixelOffset + 2] = palette[index * 3 + 2];
      proof.rgba[pixelOffset + 3] = 255;
    } else {
      // 没有可用色表时保留索引证据，不伪造颜色。
      proof.rgba[pixelOffset] = index;
      proof.rgba[pixelOffset + 1] = index;
      proof.rgba[pixelOffset + 2] = index;
      proof.rgba[pixelOffset + 3] = 255;
    }
  }
  proof.rowStatus[y] = 'received';
  proof.paintedRows.add(`${event.frameIndex}:${y}`);
}

/**
 * 工作台主入口。
 * receive() 按绝对偏移收分段；confirmEnd() 表示发送方已确认交付结束。
 */
export class ProgressiveWorkbench {
  constructor(options = {}) {
    this.options = options;
    this.store = new ByteRangeStore();
    this.expectedLength = options.expectedLength ?? null;
    this.parser = new StreamingGifParser({
      screen: (screen) => {
        this.screen = screen;
        this.proof = createProofCanvas(screen.width, screen.height);
      },
      row: (event) => {
        this.lastRowEvent = event;
        this.rowEvents.push(event);
        if (this.proof) paintRow(this.proof, event);
      },
      trailer: (event) => {
        this.trailerEvent = event;
      },
    });
    this.screen = null;
    this.proof = null;
    this.fedLength = 0;
    this.rowEvents = [];
    this.lastRowEvent = null;
    this.trailerEvent = null;

    this.status = 'receiving';
    this.state = 'receiving';
    this.endConfirmed = false;
    this.playing = false;
    this.ready = false;
    this.diagnostic = null;
    this.conflict = null;
    this.freezeReason = null;
    this.receivedSegmentCount = 0;
    this.duplicateSegmentCount = 0;
  }

  get prefixLength() {
    return this.store.prefixLength;
  }

  get maxReceivedEnd() {
    return this.store.maxEnd;
  }

  get trailerSeen() {
    return this.parser.trailerSeen;
  }

  setExpectedLength(length) {
    if (!Number.isSafeInteger(length) || length < 0) throw new TypeError('expectedLength 必须是非负整数');
    this.expectedLength = length;
    return this;
  }

  receive(offset, data) {
    this.receivedSegmentCount += 1;
    if (this.status === 'conflict' || this.status === 'frozen' || this.status === 'decode-error') {
      return { ok: false, accepted: false, frozen: true, status: this.status, diagnostic: this.diagnostic };
    }

    const wasPrefixComplete = this.store.prefixLength;
    const sameAsExisting = this.#isDuplicate(offset, data);
    try {
      this.store.add(offset, data);
    } catch (error) {
      const diagnostic = this.#normalizeDiagnostic('conflict', error);
      this.conflict = diagnostic;
      this.#freeze('conflict', diagnostic);
      return {
        ok: false, accepted: false, conflict: true, status: this.status,
        conflict: this.conflict, snapshot: this.getSnapshot(),
      };
    }
    if (sameAsExisting) this.duplicateSegmentCount += 1;

    const newPrefixLength = this.store.prefixLength;
    if (newPrefixLength > this.fedLength) {
      const extension = this.store.prefixBytes.subarray(this.fedLength, newPrefixLength);
      try {
        this.parser.push(extension, this.fedLength);
        this.fedLength = newPrefixLength;
      } catch (error) {
        const diagnostic = this.#normalizeDiagnostic('decode-error', error);
        this.#freeze('decode-error', diagnostic);
        return {
          ok: false, accepted: true, decodeError: true, status: this.status,
          diagnostic: this.diagnostic, snapshot: this.getSnapshot(),
        };
      }
    }

    return {
      ok: true,
      accepted: true,
      duplicate: sameAsExisting,
      status: this.status,
      prefixLength: newPrefixLength,
      prefixExtended: newPrefixLength > wasPrefixComplete,
      rowsReceived: this.getReceivedRowCount(),
      snapshot: this.getSnapshot(),
    };
  }

  #isDuplicate(offset, input) {
    const data = input instanceof Uint8Array ? input : Uint8Array.from(input);
    const start = offset;
    const end = start + data.length;
    for (const range of this.store.ranges) {
      if (start >= range.start && end <= range.end) {
        return data.every((byte, i) => byte === range.data[start - range.start + i]);
      }
    }
    return false;
  }

  confirmEnd(options = {}) {
    if (this.status === 'conflict' || this.status === 'decode-error' || this.status === 'frozen') {
      return { ok: false, playing: false, status: this.status, diagnostic: this.diagnostic, snapshot: this.getSnapshot() };
    }
    this.endConfirmed = true;
    const expectedLength = options.expectedLength ?? this.expectedLength ?? this.store.maxEnd;
    const gapOffset = this.prefixLength < expectedLength ? this.prefixLength : null;
    if (gapOffset !== null) {
      const diagnostic = {
        code: 'delivery-gap',
        message: `结束确认时仍有字节缺口，连续前缀止于 ${gapOffset}`,
        offset: gapOffset,
        prefixLength: this.prefixLength,
        expectedLength,
        maxReceivedEnd: this.store.maxEnd,
        gaps: this.findGaps(expectedLength),
      };
      this.#freeze('gap', diagnostic);
      return { ok: false, playing: false, status: this.status, diagnostic, snapshot: this.getSnapshot() };
    }

    try {
      this.parser.finish();
    } catch (error) {
      const diagnostic = {
        code: error.code ?? 'decode-error',
        message: error.message,
        offset: error.offset ?? this.prefixLength,
        ...error.details,
      };
      this.#freeze(error.code === 'missing-trailer' ? 'missing-trailer' : 'decode-error', diagnostic);
      return { ok: false, playing: false, status: this.status, diagnostic, snapshot: this.getSnapshot() };
    }

    if (!this.parser.trailerSeen) {
      const diagnostic = {
        code: 'missing-trailer',
        message: '已收齐字节但未见到 GIF 尾标 0x3B',
        offset: this.prefixLength,
      };
      this.#freeze('missing-trailer', diagnostic);
      return { ok: false, playing: false, status: this.status, diagnostic, snapshot: this.getSnapshot() };
    }

    this.status = 'complete';
    this.state = 'complete';
    this.ready = true;
    this.playing = true;
    this.diagnostic = null;
    return { ok: true, playing: true, status: this.status, snapshot: this.getSnapshot() };
  }

  receiveSegment(offset, data) {
    return this.receive(offset, data);
  }

  /** 结束确认的语义别名；发送方在此声明分段已全部交付。 */
  end(options = {}) {
    return this.confirmEnd(options);
  }

  confirm(options = {}) {
    return this.confirmEnd(options);
  }

  publishBlob(mimeType = 'image/gif') {
    if (!this.canPublish() || typeof Blob === 'undefined') return null;
    return new Blob([this.assembleBytes()], { type: mimeType });
  }

  play() {
    if (this.status !== 'complete' || !this.endConfirmed) return false;
    this.playing = true;
    return true;
  }

  pause() {
    this.playing = false;
    return false;
  }

  findGaps(expectedLength = this.expectedLength ?? this.store.maxEnd) {
    const gaps = [];
    let cursor = 0;
    for (const range of this.store.ranges) {
      if (range.start > cursor) gaps.push({ start: cursor, end: range.start });
      cursor = Math.max(cursor, range.end);
      if (cursor >= expectedLength) break;
    }
    if (cursor < expectedLength) gaps.push({ start: cursor, end: expectedLength });
    return gaps;
  }

  #normalizeDiagnostic(reason, errorOrDiagnostic) {
    if (errorOrDiagnostic instanceof Error) {
      const ownDetails = Object.fromEntries(Object.entries(errorOrDiagnostic));
      return {
        code: reason,
        message: errorOrDiagnostic.message,
        offset: Number.isInteger(errorOrDiagnostic.offset) ? errorOrDiagnostic.offset : null,
        ...ownDetails,
        ...(errorOrDiagnostic.details ?? {}),
        code: errorOrDiagnostic.code ?? reason,
      };
    }
    return { code: reason, ...errorOrDiagnostic };
  }

  #freeze(reason, errorOrDiagnostic) {
    this.freezeReason = reason;
    this.diagnostic = this.#normalizeDiagnostic(reason, errorOrDiagnostic);
    this.status = reason === 'conflict' ? 'conflict' : 'frozen';
    this.state = this.status;
    this.playing = false;
    this.ready = false;
  }

  getReceivedRowCount(frameIndex = 0) {
    return this.parser.frames[frameIndex]?.receivedRows.size ??
      this.parser.currentFrame?.receivedRows.size ?? 0;
  }

  getPreviewRgba() {
    return this.proof ? this.proof.rgba.slice() : null;
  }

  getRowStatus() {
    return this.proof ? this.proof.rowStatus.slice() : null;
  }

  assembleBytes() {
    if (this.prefixLength !== this.store.maxEnd) {
      throw new ProgressiveGifError('字节集合仍有缺口，不能组装完整 GIF', {
        prefixLength: this.prefixLength, maxEnd: this.store.maxEnd,
      });
    }
    return this.store.prefixBytes.slice();
  }

  canPublish() {
    return this.status === 'complete' && this.endConfirmed &&
      this.parser.trailerSeen && this.diagnostic === null &&
      this.prefixLength === this.store.maxEnd;
  }

  getSnapshot() {
    return {
      status: this.status,
      state: this.state,
      frozen: this.status !== 'receiving' && this.status !== 'complete',
      complete: this.status === 'complete',
      ready: this.ready,
      endConfirmed: this.endConfirmed,
      playing: this.playing,
      freezeReason: this.freezeReason,
      diagnostic: this.diagnostic ? structuredCloneSafe(this.diagnostic) : null,
      conflict: this.conflict ? structuredCloneSafe(this.conflict) : null,
      prefixLength: this.prefixLength,
      maxReceivedEnd: this.store.maxEnd,
      expectedLength: this.expectedLength,
      trailerSeen: this.parser.trailerSeen,
      trailerOffset: this.parser.trailerOffset,
      version: this.parser.version,
      screen: this.parser.screen ? { ...this.parser.screen } : null,
      loopCount: this.parser.loopCount,
      loopDeclared: this.parser.loopDeclared,
      receivedSegmentCount: this.receivedSegmentCount,
      duplicateSegmentCount: this.duplicateSegmentCount,
      rowEventCount: this.rowEvents.length,
      rowStatus: this.getRowStatus(),
      frames: this.parser.frames.map((frame) => this.parser.serializeFrame(frame)),
      currentFrame: this.parser.currentFrame
        ? this.parser.serializeFrame(this.parser.currentFrame)
        : null,
    };
  }
}

function structuredCloneSafe(value) {
  return JSON.parse(JSON.stringify(value));
}

/** 一次性完整解析，用于发布前回读校验和外部样例检查。 */
export function parseGif(bytes, handlers = {}) {
  const input = bytes instanceof Uint8Array ? bytes : Uint8Array.from(bytes);
  const parser = new StreamingGifParser(handlers);
  parser.push(input, 0);
  parser.finish();
  return {
    version: parser.version,
    screen: parser.screen ? { ...parser.screen } : null,
    palette: parser.globalPalette ? parser.globalPalette.slice() : null,
    loopCount: parser.loopCount,
    loopDeclared: parser.loopDeclared,
    trailerOffset: parser.trailerOffset,
    frames: parser.frames.map((frame) => parser.serializeFrame(frame)),
    parser,
  };
}

// 面向工单/测试的语义别名。
export const ProgressiveDeliveryWorkbench = ProgressiveWorkbench;
export function createProgressiveWorkbench(options) {
  return new ProgressiveWorkbench(options);
}
export { StreamingGifParser as GifStreamParser, LzwCodeDecoder as StreamingLzwDecoder };
