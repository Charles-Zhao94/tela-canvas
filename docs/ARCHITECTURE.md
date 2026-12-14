# 架构

本文说明第一版怎么放在上游无限画布上，哪些行为来自 [fufay/tela-canvas](https://github.com/fufay/tela-canvas) 的公开文档，哪些是我们补上的推断。上游基线见 [UPSTREAM.md](./UPSTREAM.md)。

## 选定的结构

画布继续用上游工作台。图片、视频、音频、文本、组、连线、缩放、平移、框选、成组、复制粘贴、节点工具、内置助手和 MCP，都还在原来的模块里。

tela 的新增代码在 `packages/tela`：

| 模块 | 作用 |
| --- | --- |
| `src/contract` | 语言中立的 JSON 形状：节点、预设、设备、任务、事件、ComfyUI 目录 |
| `src/commands` | 动作校验、撤销日志、到上游命令 / MCP 工具的对照 |
| `src/mock` | 内存网关。开发服务器在 7416 没有进程时用它 |
| `src/client` | 浏览器里的 `POST /api/commands` 与 `GET /api/state` |
| `src/ui` | 设备条、设置、预设、音色、帮助。不替换画布 |
| `src/vite` | 把 `/api` 转到 `127.0.0.1:7416`，连不上就回退 mock |

`apps/web` 只加了三处：依赖、Vite 代理、在 `bootstrap.tsx` 挂上 `TelaShell`。

参照项目的运行形态是 Go 网关加 C++ sidecar。按本仓库的要求，后续后端改成 Rust：一个网关进程，再加一个常驻 sidecar，通过 C ABI 加载 tela 引擎。这一版不实现这两个进程，只把前端和 mock 已经在用的 HTTP 契约定下来。

## 和参照行为的对应

公开文档里的交互，和当前代码的关系如下。

| 参照描述 | 这一版 |
| --- | --- |
| 右键或拖出菜单创建图片 / 视频 / 音频 / 文本 / 组 | 上游已有，未改 |
| 右侧连接点拖到左侧连接点，上游媒体成为参考 | 上游已有。命令层里的 `canvas.connect` 用同一方向：来源不能是自己，组不能当目标 |
| 选中后的工具条和右键工具 | 上游已有。`node.tool` 返回对应的 `builtin:*` 工具 id，不重做界面 |
| 缩放、平移、框选、成组、复制粘贴 | 上游已有，快捷键见上游文档 |
| 顶部显存 / 内存 / 温度，释放显存 | `TelaShell` 读取 `GET /api/device`，释放走 `device.releaseVram` |
| 生成中停止 | `generation.stop`。mock 只停当前任务 |
| 采样预览帧 | mock 在 `pump()` 里追加帧，`GET /api/events` 用 SSE 推送。壳层用轮询把帧画出来 |
| 预设 = 底模 + 量化 + VAE + 采样；内置 / 「官方 · 」随包 / 我的 | mock 种子数据与预设面板。只读预设要先 `preset.copy` |
| 缺模型标记、复制、改步数和 cfg、最多 2 个 LoRA | 已在命令校验和面板里 |
| 文生图、最多 9 张参考图 | `generation.start` 限制图片 9、视频 3、音频 6。真正出图留给引擎 |
| 图片超分 RelayVSR ×2/×4、SeedVR2 3B/7B，裁剪、切图、多角度、蓝色蒙版局部编辑、反推、存资产、下载、大图、锁比例 | 裁剪、切图、多角度、蒙版、反推、存资产、下载、大图、锁比例上游已有。超分参数在 `node.tool` 里校验，执行仍是 mock |
| 文生视频、首尾帧、Ref2VA、Viggle Remake | 动作的 `kind` 已列出。没有本地推理 |
| 视频超分保留音轨，抽首帧 / 当前帧 / 尾帧，下载、存资产、替换 | 下载和存资产上游已有。超分、抽帧、替换只在命令契约里 |
| 音色库与音频卡配音 | 壳层有音色页和配音表单，合成结果进 mock。还没有嵌进上游音频节点 |
| 文本节点当提示词上游，`<Text N>`，模板优化 | 文本节点和 `@` 引用是上游的。模板存在设置里，`prompt.optimize` 做字符串替换 |
| 设置五个页签 | 壳层里的设置对话框 |
| 应用内帮助、版本检查 | 帮助面板和 `version.check` |
| ComfyUI 模型目录扫描 | 契约和 mock 索引。不读本机磁盘 |

## 文档里写明的，和我们推断的

写明的：

- 节点种类、连线方向、预设三层和「官方 · 」前缀。
- 参考上限：9 图、3 视频、6 音频；LoRA 最多 2 个；文生图 1–15 张。
- 超分引擎与倍数、抽帧三种位置、配音的情绪 / 语速 / 力度。
- 语气词文档点名 `(laughs)`、`(sighs)`、`(gasps)`、`(coughs)`，并说一共 19 种。
- 停顿标记形如 `<#0.5#>`，范围 0.01–99.99 秒。
- 设置页签名称、设备字段、采样预览、停止生成不丢掉已完成结果。
- 参照项目监听 `127.0.0.1:7416`。它的网关是 Go。本仓库按任务要求改走 Rust，这一版还没写。

推断的，实现时标在契约里：

- API 路径（`/api/commands`、`/api/state`、`/api/events` 等）是我们定的，公开文档没有 REST 清单。
- MiniMax「区域」没有枚举。界面用国内 `cn` / 国际 `intl`。
- 另外 15 个语气词没有出现在公开文档里，界面只放了点名的 4 个。
- 蓝色蒙版的具体交互对齐上游已有的局部编辑，不另做一套画笔。
- ComfyUI 子目录名采用其常见 `models` 布局，并预留 `extra_model_paths.yaml`。mock 不解析真实文件。
- 生成和超分共用一把闸门，来自参照文档里的「超分与生成共用 GPU 闸门」，也是本仓库的后端要求。

## 命令层和外部控制

上游已经有一条给界面和 Agent 共用的命令层：

- 页内调用 `executeCommand`（`packages/workbench/src/lib/plugins/commands.ts`）。输入输出用 Zod 校验，画布修改进 `CanvasSession` 的撤销栈。
- 同一批能力注册成 `agentTools`，内置聊天和 MCP 都走它。
- MCP 工具名在 `packages/shared/src/canvas/tools/schemas.ts`：`canvas_get_state`、`canvas_apply_ops`、`canvas_get_nodes` 等。本地服务把工具调用转回当前打开的网页（`CanvasMcpBridge`）。纯 Web 按上游说明不对外提供 MCP。

tela 不复制这套画布事务。`packages/tela/src/commands/upstream.ts` 把 `canvas.*` 动作对到上游的 MCP 工具名和 `builtin:*` 命令 id。`createGateway({ host })` 在注册宿主后把画布动作交给宿主，内存文档保持不动。网页里的画布操作仍直接调用上游 `executeCommand`，所以打开中的画布不会出现第二份状态。

外部 Agent 操作**正在看的画布**，继续用上游 MCP。tela 新增的预设、生成、设备、扫描、配音走同一条 HTTP：

```http
POST /api/commands
{"source":"agent","action":{"type":"generation.stop","jobId":"..."}}

GET /api/commands/catalog
GET /api/events
```

`source` 可以是 `ui`、`agent`、`http`、`mcp`。校验失败返回 `VALIDATION`，冲突是 `CONFLICT`，闸门占用是 `BUSY`。壳层按钮和外部调用都打这个接口。

撤销分成两处：

- 打开中的画布：上游撤销 / 重做。
- mock 网关里的内存画布、预设、设置和扫描结果：`canvas.undo` / `canvas.redo`。生成、停止、释放显存、配音不进这个栈，停止是单独的动作。

WebSocket 帧没有另做服务。事件通道是 `GET /api/events` 的 SSE。目录接口的 JSON 就是以后 MCP 工具列表要挂上的那份描述。Rust 网关按同一 JSON 实现，不必解析 TypeScript。

## Rust 后端（尚未实现）

计划中的进程：

1. **网关**：对浏览器提供上面的 HTTP。负责预设、设置、模型索引、任务状态，并把采样帧转成 SSE。
2. **常驻 sidecar**：单独进程，通过 C ABI 加载 tela 引擎。模型只加载一次。网关崩溃不应把引擎的地址空间卷进去。
3. **一把 GPU 闸门**：生成和超分串行。第二个请求得到 `BUSY`，直到 `generation.stop` 或任务结束。mock 已经按这个规则拒绝并发。

这一版的 mock 把闸门、缺模型警告和预览帧做出来，方便界面在没有引擎时能点。它不加载模型，也不扫描磁盘。

## ComfyUI 扫描

扫描属于网关，不属于浏览器。契约在 `src/contract/comfy.ts`：

- 自动探测的常见根目录：Windows 的 `%USERPROFILE%/Documents/ComfyUI` 与 `%USERPROFILE%/ComfyUI`，Linux 的 `~/ComfyUI`、`~/Documents/ComfyUI`、`/opt/ComfyUI`，macOS 的 `~/Documents/ComfyUI` 与 `~/ComfyUI`。
- 手动指定根目录：`models.setRoot` / 设置里的 ComfyUI 路径。
- 子目录：`checkpoints`、`diffusion_models`、`unet`、`vae`、`loras`、`text_encoders`、`clip`、`upscale_models`、`controlnet`。
- `extra_model_paths.yaml` 留了字段。mock 标明自己没有解析它。

索引用来对照预设的 `requiredModels`。文件只记录路径和大小，权重留在原地。设置里的「模型下载」页展示扫描结果和缺件，下载本身还没做。

## 手机和平板

上游文档写明画布更适合桌面，触控还没有系统做完。这一版不动上游的指针和滚轮，避免把平移、框选和裁剪弄坏。

已经做的：

- 窄屏上 tela 的设备条和面板改成底部抽屉，按钮和输入至少 44px，`touch-action: manipulation`。
- 偏好里的「同时播放视频上限」（1–3，默认 2）。`canStartVideo` 是播放器以后要调用的判断，上游播放器还没接。

还没做，避免和现有指针逻辑打架：

- 双指缩放、长按出菜单、点一下再点一下来连线。
- 节点缩略图、图片懒加载、真正限制同时解码的 `<video>`。
- 把配音表单嵌进音频节点，而不是单独的一页。

上游自己的窄屏导航（顶部打开、点遮罩或 Esc 关闭）保持原样。

## 上游同步

策略写在 [UPSTREAM.md](./UPSTREAM.md)。原则是：上游历史原样保留，tela 的提交单独叠上去；同步时合并 `upstream/main`，不要强推，也不要为了整齐去搬上游文件。
