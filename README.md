# 帧索工坊

图标制作人员将 RGBA 动画压到全局索引色，在画布语义下选择帧差和保留范围，输出 GIF 以及各帧误差与停留时长。

## 启动

需要 Node.js 22 与 npm。项目使用原生 JavaScript、HTML、CSS，构建直接复制浏览器资源，无需安装 npm 依赖。

```sh
npm run build
npm run check
npm start
```

打开 `http://127.0.0.1:8080`。端口冲突时可以执行 `PORT=8081 npm start`。如需从其他机器访问，请按部署环境设置 `HOST`。

```sh
docker build -t index-flicker .
docker run --rm -p 127.0.0.1:8080:8080 index-flicker
```

Docker 构建需要本地已有 `node:22-bookworm` 镜像或能从镜像仓库拉取它。

## 使用

查看动画和逐帧的源画面与减色画面、停留时长、差分矩形和误差，再下载 GIF89a。「JSON 素材」中可编辑示例数据，也可上传同结构 JSON 后应用。

`version` 为 1。`width`、`height` 定义画布。每帧含行优先 `rgba` 字节数组与 10 毫秒单位的 `delay`。`colors` 是可见色数，`matte` 指定铺底 RGB。`loop` 为 0 时无限循环，省略时不写循环扩展。

业务规则与可重跑的样例检查见 [PROJECT_SPEC.md](PROJECT_SPEC.md)。

## 双底板防连闪校样

无限循环展厅 GIF 在黑、灰等纯色底板上可能因跨圈反向切换产生连闪。校样在允许的时段矩形内「挖格」，挖处写透明索引实际透明，未挖格保持原 RGB 全不透明，并在每块指定底板上复验连闪。

- 规则：RGBA 铺底后取 RGB，全片至多 63 色，索引 0 留透明；至多 16 个可挖矩形、20 个时段矩形许可对，每段可任取多个许可并集（重叠去重），保护格不得挖。
- 连闪判定：任一底板上，含跨圈任两次切换，间隔未超时间窗，同一批像素两次 RGB 通道和值变化均达门槛且反向，并存在规定大小的四连通块，即不合格。
- 优化：先最小化曾挖并集且守面积上限，再最小化面积×时长之和，平手按规范签名稳定重出。无解时不交校样，普通不透明导出照旧。
- 重开校验：对下载件或外部重存件按实际色表、绘制和处置从透明起播，验透明、原色、时长及两底连闪，定位首处异常（帧、格）。

```sh
npm run proof
```

模块位于 `domain/proof-*.js`（建模 `proof-model`、连闪 `flicker`、求解 `proof-solver`、封装 `proof-gif`、解码 `gif-decoder`、校验与预览 `proof-verify`、样例 `proof-demo`），验收脚本为 `tools/proof-check.js`。`previewOn(model, digSets, rgb)` 可换底板预览。
