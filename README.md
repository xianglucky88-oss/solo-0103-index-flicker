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

## GIF 截取

「来件 GIF 一轮截取」中上传 GIF，按百分之一秒刻度选起止与画布矩形，点「截取一轮」即可下载只播一轮的截段 GIF。透明跳过、恢复上一底板、清除与零停留更新按来件显示语义处理，初始画布与清除区域用来件有效全局背景（缺失按透明），剩余透明以所选不透明底色铺底；同一画面超过 256 色时自动拆成多个带局部色表的图像块，不丢色。来件含坏块时给出坏块位置与截止刻，超出截止刻的选取会提示可裁到哪里并保留该段供重新选取。

业务规则与可重跑的样例检查见 [PROJECT_SPEC.md](PROJECT_SPEC.md)。
