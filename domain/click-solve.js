import {colorKey} from './histogram.js';
import {distanceSquared, MAX_SWATCHES} from './click-constraint.js';

// 为每个像素选择一个显示槽。槽由 (色样, 动作) 唯一确定，因此同一个全局槽在整部动画里
// 只会对应一种动作；0 号保留为透明跳过槽，绝不分配给实际显示像素。
// 约束：像素 RGB 欧氏误差上限、显示槽数量上限。找不到可行分配时抛出（无解不发布）。
export function solveSlots(frames, constraint) {
  const {swatches, maxSlots, maxError} = constraint;
  const limitSquared = maxError * maxError;
  const pixelCount = frames[0].rgb.length / 3;
  // 全局色表最多 16 项，0 号固定为透明跳过槽，因此显示槽最多 15 个。
  const displayBudget = Math.min(maxSlots - 1, MAX_SWATCHES - 1);

  // 每种出现过的源 RGB 预计算满足误差上限的色样下标，外观只由颜色决定。
  const feasibleByColor = new Map();
  const feasibleOf = (rgb, offset) => {
    const key = colorKey(rgb[offset], rgb[offset + 1], rgb[offset + 2]);
    let options = feasibleByColor.get(key);
    if (options) return options;
    options = [];
    const color = [rgb[offset], rgb[offset + 1], rgb[offset + 2]];
    for (let s = 0; s < swatches.length; s += 1) {
      if (distanceSquared(color, swatches[s]) <= limitSquared) options.push(s);
    }
    feasibleByColor.set(key, options);
    return options;
  };

  // 像素类 = (源颜色, 动作)。同类像素在同一套槽约束下共用同一个决策。
  const classById = new Map();
  const classes = [];
  for (const frame of frames) {
    for (let p = 0; p < pixelCount; p += 1) {
      const at = p * 3;
      const feasible = feasibleOf(frame.rgb, at);
      if (feasible.length === 0) {
        throw new Error('存在给定色样无法在误差上限内表示的像素，无可行解');
      }
      const key = `${colorKey(frame.rgb[at], frame.rgb[at + 1], frame.rgb[at + 2])}#${frame.action[p]}`;
      if (!classById.has(key)) {
        const klass = {action: frame.action[p], feasible, key};
        classById.set(key, klass);
        classes.push(klass);
      }
    }
  }

  const distinctActions = new Set(classes.map((klass) => klass.action)).size;
  if (distinctActions > displayBudget) {
    throw new Error('动作数量超过可用显示槽，无可行解');
  }

  // 候选最少（最受约束）的类先决策，尽早剪枝。
  classes.sort((a, b) => a.feasible.length - b.feasible.length || a.action - b.action);

  // 已占用的 (色样下标, 动作) 键；其数量即显示槽数，受 displayBudget 限制。
  const usedKeys = new Set();
  const deadEnds = new Set();
  const assignment = new Array(classes.length);

  const actionCovered = (action) => {
    for (const key of usedKeys) if (Number(key.slice(key.indexOf('#') + 1)) === action) return true;
    return false;
  };
  const lowerBound = (step) => {
    let extra = 0;
    const seen = new Set();
    for (let i = step; i < classes.length; i += 1) {
      const action = classes[i].action;
      if (seen.has(action) || actionCovered(action)) continue;
      seen.add(action);
      extra += 1;
    }
    return usedKeys.size + extra;
  };

  function backtrack(step) {
    if (step === classes.length) return true;
    if (lowerBound(step) > displayBudget) return false;
    const signature = `${step}|${[...usedKeys].sort().join(',')}`;
    if (deadEnds.has(signature)) return false;

    const klass = classes[step];
    for (const swatchIndex of klass.feasible) {
      const key = `${swatchIndex}#${klass.action}`;
      const already = usedKeys.has(key);
      if (!already) {
        if (usedKeys.size >= displayBudget) continue;
        usedKeys.add(key);
      }
      assignment[step] = swatchIndex;
      if (backtrack(step + 1)) return true;
      if (!already) usedKeys.delete(key);
    }
    deadEnds.add(signature);
    return false;
  }

  if (!backtrack(0)) throw new Error('显示槽数量或误差上限无法同时满足，无可行解');

  // 每个 (色样, 动作) 键对应一个独立显示槽；同一色样服务不同动作时会产生重复 RGB 的槽，
  // 这正是“同 RGB 可用不同槽”。成品色表 0 号为透明跳过槽，其后槽编号连续且与槽表对齐。
  const keys = [...usedKeys].sort((a, b) => {
    const [swatchA, actionA] = a.split('#').map(Number);
    const [swatchB, actionB] = b.split('#').map(Number);
    return swatchA - swatchB || actionA - actionB;
  });
  const slotByKey = new Map(keys.map((key, i) => [key, i + 1]));
  const palette = [[0, 0, 0], ...keys.map((key) => {
    const swatchIndex = Number(key.slice(0, key.indexOf('#')));
    return swatches[swatchIndex];
  })];

  const slotTable = keys.map((key, i) => {
    const hash = key.indexOf('#');
    const swatchIndex = Number(key.slice(0, hash));
    const action = Number(key.slice(hash + 1));
    return {id: i + 1, action, swatch: swatchIndex, rgb: swatches[swatchIndex]};
  });

  // 每个像素类最终落到的成品槽编号。
  const chosenSlot = new Map();
  classes.forEach((klass, i) => chosenSlot.set(klass.key, slotByKey.get(`${assignment[i]}#${klass.action}`)));

  const indexed = frames.map((frame) => {
    const indices = new Uint8Array(pixelCount);
    for (let p = 0; p < pixelCount; p += 1) {
      const at = p * 3;
      const key = `${colorKey(frame.rgb[at], frame.rgb[at + 1], frame.rgb[at + 2])}#${frame.action[p]}`;
      indices[p] = chosenSlot.get(key);
    }
    return {...frame, indices};
  });

  return {indexed, palette, slotTable};
}
