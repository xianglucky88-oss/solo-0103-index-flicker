import {integer, list, requireValue} from '../core/validation.js';

// 点击交件的硬约束。色样最多十六种；槽含 0 号透明跳过槽；像素误差按 RGB 欧氏距离。
export const MAX_SWATCHES = 16;

function rgb(value, label) {
  return list(value, 3, 3, label).map((channel) => integer(channel, 0, 255, label));
}

// 读取并校验一份点击交件的约束配置。缺省时给出内部默认值，但所有数值都来自单一入口。
export function readConstraint(input = {}) {
  const swatches = list(input.swatches ?? [], 1, MAX_SWATCHES, '给定色样')
    .map((color, i) => rgb(color, `第 ${i + 1} 个色样`));
  // 显示槽数可以多于色样数：同一个 RGB 允许在不同动作下占用不同槽。
  const maxSlots = integer(input.maxSlots ?? MAX_SWATCHES + 1, 2, MAX_SWATCHES + 1, '显示槽上限');
  const maxBlocks = integer(input.maxBlocks ?? 32, 1, 64, '每轮图像块上限');
  const maxError = Number(input.maxError ?? 0);
  requireValue(Number.isFinite(maxError) && maxError >= 0 && maxError <= 442, '像素 RGB 欧氏误差上限无效');
  return {
    swatches,
    maxSlots,
    maxBlocks,
    maxError,
  };
}

// 校验部件表并返回以部件编号为键的查找表。0 固定表示无动作。
export function readParts(input, actionAt) {
  const used = new Set();
  for (const labels of actionAt) for (const action of labels) if (action !== 0) used.add(action);
  const byId = new Map([[0, {id: 0, name: '无动作'}]]);
  for (const part of list(input ?? [], 0, 64, '部件表')) {
    const id = integer(part.id, 1, 64, '部件编号');
    requireValue(!byId.has(id), `部件 ${id} 重复定义`);
    requireValue(used.has(id), `部件 ${id} 没有任何像素标注`);
    byId.set(id, {id, name: String(part.name ?? `部件 ${id}`)});
  }
  for (const id of used) requireValue(byId.has(id), `标注引用了未定义的部件 ${id}`);
  return byId;
}

// 两个 RGB 三元组的欧氏距离（不开方的平方值由调用方按需开方）。
export function distanceSquared(a, b) {
  let total = 0;
  for (let c = 0; c < 3; c += 1) {
    const delta = a[c] - b[c];
    total += delta * delta;
  }
  return total;
}
