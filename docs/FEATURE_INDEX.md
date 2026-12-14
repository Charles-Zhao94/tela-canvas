# 功能索引

后续改动从这里开始。状态只用 `done` / `partial` / `planned`。来源写文档和章节，代码只写入口文件。细节说明在 [ARCHITECTURE.md](./ARCHITECTURE.md)，这次核对的结论在 [FEATURE-CHECKLIST.md](./FEATURE-CHECKLIST.md)。

上游基线 `63f6c597911a18954ea7ae26aa0b56dea27fbfce`。参照文档是 [fufay/tela-canvas](https://github.com/fufay/tela-canvas) 的 `FEATURES.md` 与 `docs/FEATURES.md`（内容相同，章节号以根目录 FEATURES 为准）。

## 上游 infinite-canvas

来源文件：`apps/docs/content/docs/overview/features.mdx`。这些行都是 `done`，本次没有改对应文件。

| 功能 | 来源 | 代码 |
| --- | --- | --- |
| 首页创作 / 画布切换、提示词素材 | §首页 | `packages/workbench/src/pages/home/index.tsx` |
| 侧栏与窄屏顶部导航 | §首页、§画布项目 | `packages/workbench/src/layouts/user-layout.tsx` |
| 多画布项目：新建、重命名、删除、导入导出 | §画布项目 | `packages/workbench/src/pages/canvas/index.tsx` |
| 平移、滚轮缩放、缩放滑杆、重置视图 | §无限画布；`canvas-shortcuts.mdx` §视图 | `packages/workbench/src/components/canvas/infinite-canvas.tsx`、`packages/workbench/src/pages/canvas/project.tsx` |
| 小地图、三种背景、浅色深色主题 | §无限画布 | `packages/workbench/src/components/canvas/canvas-mini-map.tsx`、画布外观 |
| 框选、多选、全选、取消选择 | §无限画布；`canvas-shortcuts.mdx` §选择 | `packages/workbench/src/pages/canvas/project.tsx` |
| 复制粘贴节点和连线 | §无限画布；`canvas-shortcuts.mdx` §编辑 | `packages/workbench/src/pages/canvas/clipboard.ts` |
| 撤销、重做 | §无限画布 | `packages/plugin-sdk/src/builtin.ts`（`canvasUndo` / `canvasRedo`）、`packages/workbench/src/lib/plugins/commands.ts` |
| 节点连线，高亮上下游 | §无限画布 | `packages/workbench/src/components/canvas/canvas-connections.tsx` |
| 快捷键帮助 | §无限画布 | `apps/docs/content/docs/canvas/canvas-shortcuts.mdx` |
| 文本 / 图片 / 视频 / 音频 / 组 | §节点 | `packages/shared/src/canvas/schema/canvas.ts`、`packages/workbench/src/components/canvas/nodes/builtin-nodes.tsx` |
| 拖拽移动、四角缩放、左右连接点 | §节点 | `packages/workbench/src/pages/canvas/project.tsx` |
| 锁比例 / 自由比例、节点信息、删除 | §节点 | `packages/workbench/src/components/canvas/nodes/builtin-image-tools.tsx` |
| 上传、拖入、替换、下载、存资产 | §图片工作流 | `builtin-image-tools.tsx`、`builtin-media-tools.tsx` |
| 裁剪、切图、多角度、局部编辑、反推、查看大图、通用放大 | §图片工作流；工具实现在源码 | `builtin-image-tools.tsx`、`packages/workbench/src/components/canvas/canvas-node-crop-dialog.tsx`、`canvas-node-split-dialog.tsx`、`canvas-node-angle-dialog.tsx`、`canvas-node-mask-edit-dialog.tsx` |
| 批量出图叠卡 | §图片工作流 | `packages/workbench/src/components/canvas/canvas-node-batch-frame.tsx` |
| 渠道生图 / 视频 / 音频、调用脚本、`@` 引用 | §AI 生成 | `packages/workbench/src/services/api/models/`、`packages/model-runtime/`、`canvas-node-prompt-panel.tsx` |
| 创作页与历史 | §AI 生成 | `packages/workbench/src/pages/create/` |
| 内置画布助手 | §画布助手与外部 Agent | `packages/workbench/src/components/agent/` |
| 外部 MCP（CLI / 桌面） | §画布助手与外部 Agent | `packages/server/src/server/mcp.ts`、`packages/shared/src/canvas/tools/schemas.ts`、`packages/workbench/src/components/agent/canvas-mcp-bridge.tsx` |
| 插件、主题、WebDAV、调用统计 | §插件 | `plugins/`、`packages/plugin-sdk/` |
| 提示词库与七个内置来源 | §素材 | `packages/workbench/src/pages/prompts/` |
| 资产文件夹、搜索、插入画布 | §资产 | `packages/workbench/src/pages/assets/` |
| 模型渠道、密钥、本地代理、对象存储、版本说明 | §配置和同步 | `packages/workbench/src/components/layout/app-config-modal.tsx` |

上游文档 §运行模式差异写明：纯 Web 不做外部 MCP；移动端触控尚未系统完善。见下方「手机和平板」。

## 参照 fufay/tela-canvas

| 功能 | 状态 | 来源 | 代码 |
| --- | --- | --- | --- |
| 五种节点、右键或拖出创建 | done | FEATURES §1 | 上游创建菜单，`builtin-nodes.tsx` |
| 右侧圆点连到左侧圆点，上游作参考 | done | FEATURES §1 | `canvas-connections.tsx`；命令 `packages/tela/src/commands/document.ts` `canvas.connect` |
| 选中工具条与右键同一套工具 | done | FEATURES §1 | `canvas-node-hover-toolbar.tsx`、`builtin-image-tools.tsx` |
| 缩放、平移、框选、成组、复制粘贴 | done | FEATURES §1 | 见上游表 |
| 顶部设备条：CPU / 内存 / GPU / 显存 / 温度，释放显存 | partial | FEATURES §1、§8 设备性能 | `packages/tela/src/ui/TelaShell.tsx`。手柄、占用条、释放、收起；颜色跟画布亮暗主题。可拖动。数字来自 `/api/device`：Linux 读 `/proc`，Windows 用 `wmic` 和 `nvidia-smi` 的常见路径。本机没有显卡时 GPU 为 0 |
| 生成中停止，不丢已完成结果 | partial | FEATURES §1 | 图片节点 `image.tsx` 的「停止」走 `nodeStop`，并 `POST generation.stop`。已完成的槽位保留 |
| 采样预览帧 | partial | FEATURES §0、§1 | `canvas-generate.ts` 轮询 `GET /api/jobs/:id`，预览画在正在生成的图片节点上。无 libtela 时是回退图 |
| 预设 = 底模 + 量化 + VAE + 采样 | partial | FEATURES §2 | `packages/tela/src/contract/types.ts`、`packages/tela/src/mock/seed.ts` |
| 内置 / 「官方 · 」随包 / 我的 | partial | FEATURES §2 | `seed.ts`、预设面板 |
| 缺模型标记，去下载 | partial | FEATURES §2、§7 | 标记在 `gateway.ts` `missingOf`。下载未做 |
| 复制预设，改步数 / cfg，最多 2 个 LoRA | partial | FEATURES §2 | `preset.copy` / `preset.update`，`packages/tela/src/commands/schema.ts` |
| 文生图，1–15 张 | partial | FEATURES §3 | 网关 `mode=gateway` 时图片节点走 `generation.start`，整图写回该节点；否则仍走上游渠道。真实 H3 权重仍要本机 libtela |
| 1–9 张参考图，`<Picture N>` | partial | FEATURES §3、§10 | 数量上限在 `schema.ts` `generation.start`。提示词标记未自动编号 |
| 图片超分 RelayVSR ×2/×4、SeedVR2 3B/7B | planned | FEATURES §3 | 只校验 `node.tool` 参数。上游 `builtin:image-upscale` 仍是通用放大 |
| 裁剪、切图、多角度、蓝色蒙版局部编辑 | done | FEATURES §3 | 上游对话框，见上表 |
| 反推、存资产、下载、大图、锁比例 | done | FEATURES §3 | `builtin-image-tools.tsx` |
| 文生视频、时长 / 分辨率 / 比例 | partial | FEATURES §4 | 上游视频节点与 `video-settings-panel.tsx`。本地引擎未接 |
| 首尾帧 1–2 张 | planned | FEATURES §4 | 动作种类 `video.first-last`。无执行 |
| Ref2VA：9 图 + 3 视频 + 6 音频，`<Audio N>` | partial | FEATURES §4 | 上限在 `schema.ts`。无执行 |
| Viggle Remake：换主体 / 文字编辑并保留未提及元素 | planned | FEATURES §4 | 动作种类 `video.remake` |
| 视频超分并保留音轨 | planned | FEATURES §4 | `node.tool` `video.upscale` 只占 mock 闸门 |
| 抽首帧 / 当前帧 / 尾帧 | planned | FEATURES §4 | `video.extract-frame` 的 `which` 校验 |
| 视频下载、存资产 | done | FEATURES §4 | `builtin-media-tools.tsx` |
| 替换视频 | planned | FEATURES §4 | 图片替换已有。视频替换无入口 |
| 音色库：新建、试听、导入、改名、删除、标签 | partial | FEATURES §5 | 设置里的「音色」。只有列表和 mock 合成 |
| 配音：音色、台词、情绪、语速、力度 | partial | FEATURES §5 | `audio.dub`。未嵌进音频节点 |
| 语气词 19 种、停顿 `<#0.5#>` | partial | FEATURES §5 | 只放了文档点名的 4 个：laughs / sighs / gasps / coughs |
| MiniMax Speech 2.8、API Key、区域、402 | partial | FEATURES §5、§8 | 设置页保存 Key。不发真实请求 |
| 文本节点作提示词上游，`<Text N>` | partial | FEATURES §6 | 上游文本节点和 `@` 引用。`<Text N>` 自动编号未做 |
| 按模板优化提示词 | partial | FEATURES §6 | `prompt.optimize`、设置「提示词」 |
| 模型下载、断点续传、独立超分组件 | planned | FEATURES §7 | 设置页只列出 mock 缺件 |
| 模型目录可改，保存后重启网关 | planned | FEATURES §7 | 偏好里能保存路径。不重启进程 |
| API / 模型下载 / 偏好 / 提示词 / 设备，以及预设、音色、帮助 | partial | FEATURES §8 | 原设置窗口 `app-config-modal.tsx`。顶栏不再放这些按钮 |
| 应用内帮助、版本检查 | partial | FEATURES 文首、CHANGELOG 0.0.1 | 帮助面板、`version.check`。版本号 `0.1.0-scaffold` |
| 采样预览由常驻 sidecar 推送 | partial | README「特色」、FEATURES §0 | `rust/sidecar` 推帧，网关写入任务帧并转发 SSE。画布节点读 `GET /api/jobs/:id`。无 libtela 时是回退图 |

## 本仓库追加要求

| 功能 | 状态 | 来源 | 代码 |
| --- | --- | --- | --- |
| 在 infinite-canvas 上二次开发，不删画布能力 | done | 任务要求 1 | 上游只在图片生成入口和图片节点加载态加了挂钩。见 `use-node-generation.ts`、`image.tsx` |
| 保留 fork 历史，改动单独提交，中文同步步骤，记录基线 SHA | done | 任务要求 2 | [UPSTREAM.md](./UPSTREAM.md) |
| 命令层：创建 / 移动 / 缩放 / 删除 / 连线 / 提示词 / 参数 / 预设 / 工具 / 生成停止 / 读状态 / 视口 | partial | 任务要求 3 | `packages/tela/src/commands/schema.ts`、`document.ts`、`catalog.ts` |
| 校验、序列化、撤销 | partial | 任务要求 3 | Zod：`schema.ts`。内存撤销：`gateway.ts`。活画布撤销仍是上游 `executeCommand` |
| UI 与 Agent 共用同一入口 | partial | 任务要求 3 | 图片生成：节点按钮和 `nodeGenerate` 都进 `use-node-generation.ts`，网关可用时再 `POST generation.start`。其余画布操作仍是上游 `executeCommand`。HTTP 客户端在 `packages/tela/src/client/http.ts` |
| 外部控制面：命令 API，以及 MCP 或 WebSocket/HTTP | partial | 任务要求 3 | HTTP + `GET /api/commands/catalog` + `GET /api/events`。活画布 MCP 仍是 `packages/server/src/server/mcp.ts`。WebSocket 未做 |
| 画布宿主可把 tela 动作交回上游命令 | partial | 任务要求 3；[ARCHITECTURE.md](./ARCHITECTURE.md) §命令层 | `createGateway({ host })`、`packages/tela/src/commands/upstream.ts`。网页尚未注册宿主 |
| Rust 网关 + 常驻 sidecar + C ABI + 进程隔离 | partial | 任务要求 4 | `rust/gateway`、`rust/sidecar`、`glue.c`（ABI 5）。Windows：`LoadLibraryExW`、`tela.dll`、`tela-sidecar.exe`、tokenizer 目录。库或尺寸对不上就回退。失败记为 `error`，用户取消才是 `stopped`。完整输出是 BMP |
| 一把 GPU 闸门串行生成和超分，预览帧经网关推送 | partial | 任务要求 4 | `store.rs` `begin_job` 拒绝并发。预览进任务帧，SSE 在 `GET /api/events`，画布读 `GET /api/jobs/:id`。本机没有 GPU 库 |
| 开发服务器把 `/api` 代理到 `127.0.0.1:7416`，无网关时 mock | done | 任务要求 4 | `apps/web/vite.config.ts`、`packages/tela/src/vite/plugin.ts`。`apps/web/package.json` 的 dev/build/start 使用 `--configLoader runner`，Windows 才能加载这份 `.ts` 配置 |
| 画布图片节点生成接到 tela，整图写回节点 | partial | 任务要求 4；FEATURES §1、§3 | `packages/tela/src/canvas-generate.ts`、`use-node-generation.ts`、`image.tsx`。`mode=gateway` 才接管；否则走上游渠道。真实 H3 权重仍要本机 libtela |
| Windows 一键启动 | partial | README | `start-tela.cmd`：缺二进制时编译，再开 7416 和 `pnpm dev:web`。尚未在 Windows 机器上跑过 |
| 扫描本机 ComfyUI：自动探测、手填路径、模型子目录、`extra_model_paths.yaml` | done | 任务要求 5 | `rust/gateway/src/scan.rs`。设置页 `models.scan` 打到网关。mock 仍不读盘 |
| 索引模型、对照预设、就地引用 | done | 任务要求 5 | `scan.rs` 记录绝对路径；预设 `missing` 按文件名对照 |
| 手机平板：抽屉 / 底栏、更大点击区 | partial | 任务要求 6 | 设备条是固定胶囊，没有底栏抽屉。触控本轮暂停 |
| 画布触控：平移、双指缩放、长按菜单、点按连线 | planned | 任务要求 6 | 上游指针与滚轮未改。见 `infinite-canvas.tsx`、`canvas-shortcuts.mdx` |
| 缩略图、懒加载、限制同时播放的视频 | partial | 任务要求 6 | 偏好 `maxSimultaneousVideos`、`packages/tela/src/ui/media-budget.ts`。播放器未接 |
| 中文 README、架构、目录、技术栈、安装运行、路线、贡献、许可 | done | 任务要求 7、9 | `README.md`、[ARCHITECTURE.md](./ARCHITECTURE.md) |
| 写明 fork 基底与文档参照，以及其他被使用的源码 | done | 任务要求 7 | `README.md` §来源、`NOTICE` |
| MIT，保留上游 LICENSE，增加 NOTICE | done | 任务要求 8 | `LICENSE`、`NOTICE` |
| 上游同步策略写进架构文档 | done | 任务要求 9 | [ARCHITECTURE.md](./ARCHITECTURE.md) §上游同步、[UPSTREAM.md](./UPSTREAM.md) |
