# 帧索工坊 · 产品规格

图标制作人员将 RGBA 动画压到全局索引色，在画布语义下选择帧差和保留范围，输出 GIF 以及各帧误差与停留时长。

## 输入和产物

`version` 为 1。`width`、`height` 定义画布。每帧含行优先 `rgba` 字节数组与 10 毫秒单位的 `delay`。`colors` 是可见色数，`matte` 指定铺底 RGB。`loop` 为 0 时无限循环，省略时不写循环扩展。

查看动画和逐帧的源画面与减色画面、停留时长、差分矩形和误差，再下载 GIF89a。

## 模块

- `domain/` 保存应用规则与业务计算。
- `core/` 负责基础输入校验。
- `ui/` 负责读写页面、预览与下载。
- `server/` 提供静态文件访问。
- `tools/` 负责构建和有界样例检查。

## 业务检查

| 项目 | 命令 | 可观察结果 |
| --- | --- | --- |
| 帧素材校验 | `npm run check -- input` | RGBA 数组长度不合画幅时拒绝载入。 |
| 透明像素铺底 | `npm run check -- matte` | 完全透明的源像素使用给定底色。 |
| 生成全局色表 | `npm run check -- palette` | 可见色不超过配置阈值，索引 0 留给差分透明。 |
| 定量减色 | `npm run check -- quantize` | 固定输入的色表可复现，样例能测到非零 RGB 误差。 |
| 时间轴合计 | `npm run check -- timing` | 最后一帧结束时刻等于输入停留时长总和。 |
| 局部变更范围 | `npm run check -- rectangle` | 首帧覆盖全幅，样例移动帧中有小于全幅的矩形。 |
| 静止画面延时 | `npm run check -- hold` | 重复末帧用透明单像素追加，并保留原 350 毫秒停留。 |
| 差分重建整帧 | `npm run check -- reconstruct` | 将差分贴回画布后逐帧还原各像素索引。 |
| 单帧探查 | `npm run check -- frame` | 减色 RGBA 预览缓冲区覆盖原画布完整尺寸。 |
| GIF 封装 | `npm run check -- gif` | GIF89a 文件头与结束块有效，固定输入得到相同字节。 |
| 首画面渐进交付 | `npm run check -- progressive` | 64×128 两色无循环向量在 77 字节截止时收全一个首图子块并解出第 0/64 行；验证乱序/重复、跨子块码宽、整行归位、局部变更帧、缺尾标、字节冲突、尾标先到但后帧缺口、结束确认闸门与发布回读。 |

`npm run check` 会执行表中所有检查。`npm run check:progressive` 会额外运行独立渐进交付场景，并把已发布且完整回读的样例写到 `artifacts/progressive-delivery.gif` 与 `artifacts/progressive-delivery-report.json`。构建后可打开 `/ui/progressive.html` 使用浏览器工作台。样例覆盖当前交付的生产入口，全面的设备、平台和性能测试仍待展开。

## 渐进交付语义

- `domain/progressive-gif.js` 提供绝对偏移分段存储、连续前缀消费、冲突检测、增量 GIF/LZW 解析、交错行归位和行校样快照。
- `domain/progressive-fixture.js` 生成工单指定的 64×128、两可见色、无循环扩展、77 字节截止、最多 64 个首图数据子块以及后续 32×8 局部变更帧。
- 色表和 GIF 数据子块收全后才使用；LZW 位流跨子块承接，清表与码宽按实际码流处理。
- 只提交由完整子块解出的完整行；未到齐行标记 `missing`，已显示行不因后续乱序、重复或新帧而消失、变色或移位。
- 只有连续字节收齐、见到 `0x3B` 尾标并收到 `confirmEnd()` 结束确认后才进入播放/发布；缺口、缺尾标或解码错误冻结校样并记录绝对偏移。

