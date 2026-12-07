// 把逐原帧的索引/标注序列压成每轮实际图像块。
// 相邻原时段只有在同一张索引画布、且每个像素动作也完全相同时才共用一块；
// 即便前后画面颜色相同，只要同一位置动作改变，就必须在原时点切开并切换动作。
function sameCanvas(a, b) {
  if (a.indices.length !== b.indices.length || a.action.length !== b.action.length) return false;
  for (let i = 0; i < a.indices.length; i += 1) {
    if (a.indices[i] !== b.indices[i]) return false;
    if (a.action[i] !== b.action[i]) return false;
  }
  return true;
}

export function clickBlocks(indexed, size) {
  const blocks = [];
  for (const frame of indexed) {
    const last = blocks[blocks.length - 1];
    if (last && sameCanvas(last.representative, frame)) {
      last.frameIndexes.push(frame.sourceIndex);
      last.delay += frame.delay;
    } else {
      blocks.push({
        representative: frame,
        frameIndexes: [frame.sourceIndex],
        delay: frame.delay,
        indices: frame.indices,
        action: frame.action,
      });
    }
  }

  // 首块全幅；后续块仅描述相对上一块的差分矩形，未变像素写 0（透明跳过槽）。
  let previous = null;
  return blocks.map((block, order) => {
    const current = block.indices;
    let x = 0;
    let y = 0;
    let w = size.width;
    let h = size.height;
    let changed = current.length;
    if (previous) {
      let left = size.width;
      let top = size.height;
      let right = -1;
      let bottom = -1;
      changed = 0;
      current.forEach((value, index) => {
        if (value === previous[index]) return;
        left = Math.min(left, index % size.width);
        right = Math.max(right, index % size.width);
        top = Math.min(top, Math.floor(index / size.width));
        bottom = Math.max(bottom, Math.floor(index / size.width));
        changed += 1;
      });
      if (changed === 0) {
        x = 0; y = 0; w = 1; h = 1;
      } else {
        x = left; y = top; w = right - left + 1; h = bottom - top + 1;
      }
    }
    const pixels = new Uint8Array(w * h);
    for (let row = 0; row < h; row += 1) {
      for (let col = 0; col < w; col += 1) {
        const canvasIndex = (y + row) * size.width + (x + col);
        const value = current[canvasIndex];
        pixels[row * w + col] = previous && previous[canvasIndex] === value ? 0 : value;
      }
    }
    previous = current;
    return {
      order,
      delay: block.delay,
      frameIndexes: block.frameIndexes,
      x, y, w, h,
      changed,
      pixels,
      transparent: order > 0,
    };
  });
}
