import {distanceSquared} from './click-constraint.js';

// 逐像素核验显示外观误差。背景、边角与所有像素一视同仁，按 RGB 欧氏距离衡量。
// 返回每帧的峰值/均方根误差，以及是否存在超过上限的像素。
export function verifyErrors(indexed, palette, maxError) {
  const perFrame = indexed.map((frame) => {
    let sumSquared = 0;
    let peak = 0;
    let violations = 0;
    const pixelCount = frame.indices.length;
    for (let p = 0; p < pixelCount; p += 1) {
      const target = [frame.rgb[p * 3], frame.rgb[p * 3 + 1], frame.rgb[p * 3 + 2]];
      const actual = palette[frame.indices[p]];
      const squared = distanceSquared(target, actual);
      sumSquared += squared;
      const distance = Math.sqrt(squared);
      peak = Math.max(peak, distance);
      if (distance > maxError) violations += 1;
    }
    return {
      rms: Math.sqrt(sumSquared / (pixelCount * 3)),
      peak,
      violations,
    };
  });
  return {perFrame, ok: perFrame.every((report) => report.violations === 0)};
}
