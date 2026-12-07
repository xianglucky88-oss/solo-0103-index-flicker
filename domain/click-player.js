import {decodeGif, reconstructCanvas} from './click-decoder.js';

// 只读播放器引擎。它只信任两份交件：
//   1) 普通 GIF 解出的索引画布（含透明跳过槽的差分重建）；
//   2) 静态槽表（槽编号 -> 全片唯一动作）。
// 时间一律按原百分之一秒（delay 单位）计算，支持任意跳时与跨轮回绕。
export class ClickPlayer {
  constructor(gifBytes, document) {
    const decoded = decodeGif(gifBytes);
    if (decoded.width !== document.width || decoded.height !== document.height) {
      throw new Error('槽表画幅与 GIF 不符');
    }
    this.width = decoded.width;
    this.height = decoded.height;
    this.totalDelay = document.totalDelay;
    this.transparentSlot = document.transparentSlot;
    this.canvasStages = reconstructCanvas(decoded);

    this.actionBySlot = new Map();
    for (const slot of document.slots) this.actionBySlot.set(slot.slot, slot.action);
    this.partByAction = new Map(document.parts.map((part) => [part.id, part]));
    this.slotInfo = new Map(document.slots.map((slot) => [slot.slot, slot]));

    this.blocks = document.blocks.map((block, i) => ({
      order: block.order,
      begin: block.begin,
      end: block.end,
      canvas: this.canvasStages[i],
    }));
    if (this.blocks.length !== this.canvasStages.length) {
      throw new Error('槽表图像块数与 GIF 不符');
    }
    this.setTime(0);
  }

  // 把任意（可为负、可超总时长）时间规范化到一个循环内的原百分之一秒时间轴。
  normalize(time) {
    if (this.totalDelay <= 0) return 0;
    let t = time % this.totalDelay;
    if (t < 0) t += this.totalDelay;
    return t;
  }

  // 任意跳时：定位到该时刻应显示的图像块（原时点切换动作，即便画面颜色不变）。
  setTime(time) {
    const t = this.normalize(time);
    let active = this.blocks[0];
    for (const block of this.blocks) {
      if (t >= block.begin && t < block.end) {
        active = block;
        break;
      }
      if (t >= block.begin) active = block; // 末刻回绕保护
    }
    this.time = t;
    this.active = active;
    return active;
  }

  // 回绕试点：相对前进 delta 个百分之一秒，跨循环边界自动回绕。
  advance(delta) {
    return this.setTime(this.time + delta);
  }

  slotAt(x, y) {
    if (x < 0 || y < 0 || x >= this.width || y >= this.height) return null;
    const slot = this.active.canvas[y * this.width + x];
    if (slot === this.transparentSlot) return null; // 透明跳过槽不算部件
    return slot;
  }

  // 点击交件：返回该显示位置此刻的动作。无动作或透明跳过槽返回 null。
  click(x, y, time = this.time) {
    if (time !== this.time) this.setTime(time);
    const slot = this.slotAt(x, y);
    if (slot === null) return null;
    const action = this.actionBySlot.get(slot) ?? 0;
    if (action === 0) return {slot, action: 0, part: null};
    const part = this.partByAction.get(action);
    return {slot, action, part: part ? part.name : `部件 ${action}`};
  }

  // 供界面渲染当前索引画布：逐像素给出 RGB 与是否透明跳过槽。
  snapshot() {
    const canvas = this.active.canvas;
    const rgb = new Uint8Array(canvas.length * 3);
    const alpha = new Uint8Array(canvas.length);
    const infoBySlot = this.slotInfo;
    canvas.forEach((slot, i) => {
      if (slot === this.transparentSlot) {
        alpha[i] = 0;
        return;
      }
      const info = infoBySlot.get(slot);
      const color = info ? info.rgb : [0, 0, 0];
      rgb.set(color, i * 3);
      alpha[i] = 255;
    });
    return {width: this.width, height: this.height, rgb, alpha, indices: canvas};
  }
}
