# 功能核对

按条目查状态和代码请用 [FEATURE_INDEX.md](./FEATURE_INDEX.md)。本文只记录这次核对的结论。

核对范围：上游基线 `63f6c597911a18954ea7ae26aa0b56dea27fbfce` 的画布能力，以及 [fufay/tela-canvas](https://github.com/fufay/tela-canvas) 公开文档里的行为。

核对方法：上游画布能力仍在原文件。tela 只在图片生成入口 `use-node-generation.ts` 和图片节点 `image.tsx` 加了挂钩，并在配置窗口追加页签。下表里的「保留」表示对应实现还在，界面入口没有删。

## 上游无限画布

依据 `apps/docs/content/docs/overview/features.mdx` 与 `apps/docs/content/docs/canvas/canvas-shortcuts.mdx`，并对照节点工具源码。

| 能力 | 状态 | 位置 |
| --- | --- | --- |
| 多画布项目，重命名、删除、导入导出 | 保留 | `packages/workbench/src/pages/canvas`、首页 |
| 拖拽平移、滚轮缩放、缩放滑杆、重置视图、小地图 | 保留 | `infinite-canvas.tsx`、`project.tsx` |
| 点阵 / 网格 / 空白背景，浅色深色主题 | 保留 | 画布外观 |
| 框选、多选、全选、取消选择 | 保留 | 快捷键文档；`project.tsx` 选区 |
| 复制粘贴节点和连线 | 保留 | `pages/canvas/clipboard.ts` |
| 撤销、重做 | 保留 | `builtin:canvas-undo` / `canvas-redo` |
| 文本、图片、视频、音频、组 | 保留 | `CanvasNodeType` |
| 左右连接点、上下游参考 | 保留 | 连线与引用 |
| 拖拽移动、四角缩放、锁比例 / 自由比例 | 保留 | 图片工具 `resize` |
| 图片上传、拖入、替换、下载、存资产 | 保留 | `builtin-image-tools.tsx` |
| 裁剪、多角度、切图、局部编辑、反推提示词、查看大图 | 保留 | 同上，`builtin:image-crop` 等 |
| 放大（上游通用放大，不是 RelayVSR / SeedVR2） | 保留 | `builtin:image-upscale` |
| 文本 / 图片 / 视频 / 音频生成与渠道、调用脚本 | 保留 | 工作台模型层 |
| 节点输入框 `@` 引用 | 保留 | 提示词面板 |
| 创作页、提示词库、资产、插件、主题、WebDAV | 保留 | 对应页面与 `plugins/` |
| 内置画布助手 | 保留 | `components/agent` |
| 外部 MCP（CLI / 桌面） | 保留 | `packages/server/src/server/mcp.ts` |
| 窄屏顶部导航 | 保留 | `user-layout.tsx`。上游写明触控尚未系统完善 |

## 参照项目 FEATURES.md

| 能力 | 状态 |
| --- | --- |
| 五种节点、右键或拖出创建、右拉左连 | 保留（上游） |
| 选中工具条与右键同一套工具 | 保留（上游） |
| 缩放、平移、框选、成组、复制粘贴 | 保留（上游） |
| 顶部 CPU / 内存 / GPU / 显存 / 温度，释放显存 | 设备条。数字来自 `/api/device`，释放在条上。无显卡时 GPU 为 0 |
| 生成中停止，且不删已完成结果 | 图片节点上的「停止」调用 `generation.stop`。已完成的槽位保留 |
| 采样预览帧 | 任务帧画在正在生成的图片节点上。无 libtela 时是回退图，不是 latent |
| 预设三层、「官方 · 」前缀、缺模型、复制、步数 / cfg、最多 2 个 LoRA | 骨架。面板和校验已通，权重是假数据 |
| 文生图、最多 9 张参考、`<Picture N>` | 网关可用时图片节点走 `generation.start`，整图写回节点；否则走上游渠道。`<Picture N>` 未自动编号。真实 H3 仍要 libtela |
| RelayVSR ×2/×4、SeedVR2 3B/7B | 只校验参数。执行未接 |
| 裁剪、切图、多角度、局部编辑、反推、存资产、下载、大图、锁比例 | 保留（上游） |
| 文生视频、首尾帧、Ref2VA（9 图 + 3 视频 + 6 音频）、Viggle Remake | 动作种类和数量上限已写入契约。推理未接 |
| 视频超分并保留音轨，抽首 / 当前 / 尾帧，替换视频 | 契约已列。上游已有视频下载和存资产 |
| 音色库（MiniMax Speech 2.8）与配音面板 | 骨架页。未嵌进音频节点。语气词只放了文档点名的 4 个 |
| 文本上游、提示词模板、`<Text N>` | 文本节点保留。模板和 `prompt.optimize` 是骨架 |
| 设置：API、模型下载、偏好、提示词、设备，以及预设、音色、帮助 | 原配置窗口里的页签。模型下载不真正下载 |
| 应用内帮助、版本检查 | 骨架。版本号 `0.1.0-scaffold` |
| ComfyUI 目录扫描、就地引用 | `rust/gateway/src/scan.rs` 读磁盘和 `extra_model_paths.yaml`。mock 不读盘 |
| Rust 网关 + sidecar + 单 GPU 闸门 | `rust/gateway` 与 `rust/sidecar`。闸门在 `begin_job`。无 libtela 时回退 |
| Windows 启动 | `start-tela.cmd`，Vite `--configLoader runner`，sidecar 在 Windows 上为 `tela-sidecar.exe`。尚未在 Windows 上跑过 |
| 手机双指缩放、长按菜单、点按连线、缩略图与视频路数限制 | 触控本轮暂停。视频上限只有偏好和 `canStartVideo`。画布手势未改 |

没有为了加 tela 而删掉上表「保留」项。
