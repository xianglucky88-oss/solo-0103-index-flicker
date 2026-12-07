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

页面下方的「点击交件工坊」把同样的逐原帧素材扩展为可点击交件：每帧再给一份与像素等长的 `action` 标注（部件编号或 0），并通过 `constraint` 提供最多 16 个给定色样、显示槽上限、每轮图像块上限与逐像素 RGB 欧氏误差上限。编译产出普通 GIF89a 与静态槽表 JSON；两个只读播放器只依赖这两份交件，可独立任意跳时、回绕试点。任一约束无解时不发布并提示原因，旧素材不受影响。

业务规则与可重跑的样例检查见 [PROJECT_SPEC.md](PROJECT_SPEC.md)。
