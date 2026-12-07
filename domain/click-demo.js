// 确定性点击交件示例：
// - 背景用完全透明像素，验证按 matte 铺底，动作仍按标注（背景=无动作）。
// - 固定按钮（部件 1）、移动滑点（部件 2）、半透明光晕（部件 3，验证 alpha 合成）。
// - 指示灯位置颜色在全片不变，但前半段标部件 4、后半段标部件 5：
//   同 RGB 必须落到不同槽，并在原时点切换动作（回绕时亦然）。
export function clickDemo() {
  const width = 14;
  const height = 10;
  const matte = [24, 24, 40];
  const buttonColor = [70, 150, 235, 255];
  const dotColor = [245, 205, 80, 255];
  const glowSource = [255, 255, 255, 128];
  const lampColor = [210, 70, 70, 255];

  const composite = (rgba) => {
    const opacity = rgba[3] / 255;
    return [0, 1, 2].map((c) => Math.round(rgba[c] * opacity + matte[c] * (1 - opacity)));
  };

  const swatches = [
    matte,
    buttonColor.slice(0, 3),
    dotColor.slice(0, 3),
    composite(glowSource),
    lampColor.slice(0, 3),
  ];

  const frames = Array.from({length: 6}, (_, frame) => {
    const rgba = [];
    const action = [];
    const dotX = 8 + frame;
    const lampAction = frame < 3 ? 4 : 5;
    for (let y = 0; y < height; y += 1) {
      for (let x = 0; x < width; x += 1) {
        let pixel = [0, 0, 0, 0];
        let part = 0;
        if (x >= 1 && x <= 4 && y >= 2 && y <= 7) {
          pixel = buttonColor;
          part = 1;
        }
        if (x >= dotX && x <= dotX + 1 && y >= 2 && y <= 3) {
          pixel = dotColor;
          part = 2;
        }
        if (x === 11 && y === 8) {
          pixel = glowSource;
          part = 3;
        }
        if (x === 6 && y === 5) {
          pixel = lampColor;
          part = lampAction;
        }
        rgba.push(...pixel);
        action.push(part);
      }
    }
    return {delay: frame < 4 ? 5 : 8, rgba, action};
  });

  return {
    version: 1,
    width,
    height,
    matte,
    loop: 0,
    constraint: {swatches, maxSlots: 8, maxBlocks: 12, maxError: 8},
    parts: [
      {id: 1, name: '按钮'},
      {id: 2, name: '滑点'},
      {id: 3, name: '光晕'},
      {id: 4, name: '指示灯·红态'},
      {id: 5, name: '指示灯·蓝态'},
    ],
    frames,
  };
}
