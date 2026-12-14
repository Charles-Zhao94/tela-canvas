# tela-canvas

面向本地创作的无限画布。图片、视频、音频、文本和组在同一块画布上连线，上游素材作为下游的参考。这一版在 [basketikun/infinite-canvas](https://github.com/basketikun/infinite-canvas) 上叠了一层可评审的骨架：命令契约、mock 网关、设备与设置界面。本地推理引擎还没有接上。

许可：MIT。上游版权声明保留在 [LICENSE](LICENSE)，修改说明见 [NOTICE](NOTICE)。

## 来源

| 项目 | 关系 |
| --- | --- |
| [basketikun/infinite-canvas](https://github.com/basketikun/infinite-canvas) | 本仓库的 fork 基底，MIT。画布、工作台、插件和本地服务的源码来自这里。基线提交 `63f6c597911a18954ea7ae26aa0b56dea27fbfce` |
| [fufay/tela-canvas](https://github.com/fufay/tela-canvas) | 只参考其公开文档（README、FEATURES、docs/FEATURES、CHANGELOG、NOTICE）里的前端行为。没有使用或反编译其未公开源码和二进制 |

没有把其他应用的源码复制进来。上游原有的第三方库仍按它们自己的许可使用。本仓库新增的运行时库是 [Zod](https://zod.dev)，用来校验命令。

后续改动从 [docs/FEATURE_INDEX.md](docs/FEATURE_INDEX.md) 开始：按条目打开来源章节和代码路径，不要通读整份说明。

## 功能

已能使用（来自上游，这次没有删）：

- 图片、视频、音频、文本、组；创建、移动、缩放、删除、连线。
- 缩放、平移、框选、成组、复制粘贴、撤销重做。
- 图片工具：裁剪、切图、多角度、局部编辑、反推提示词、存资产、下载、查看大图、锁定比例，以及上游原有的放大。
- 渠道生图 / 生视频 / 生音频、创作页、提示词库、资产、插件、内置助手。
- CLI / 桌面版的 MCP，外部 Agent 继续用上游那套工具操作打开中的画布。

这一版新增的骨架（界面可点，数据来自 mock）：

- 顶部设备条：显存、内存、温度，释放显存。
- 设置五个页签：API 服务、模型下载、偏好设置、提示词、设备性能。
- 预设：内置、带「官方 · 」前缀的随包、我的；缺模型标记；复制；修改步数、cfg 和最多两个 LoRA。
- 音色页和配音表单：音色、台词、情绪、语速、力度、文档里点名的语气词、停顿。
- 试生成时的采样预览和停止。
- 应用内帮助和版本检查。
- ComfyUI 目录的 API、假索引和设置里的扫描按钮。mock 不读磁盘。

还没做：

- Rust 网关、常驻 sidecar、tela 引擎和真实 GPU 调度。
- RelayVSR、SeedVR2、Ref2VA、Viggle Remake 的实际推理，以及保留音轨的视频超分、抽帧、替换视频。
- 把配音表单嵌进音频节点。
- 真正的模型下载和 ComfyUI 磁盘扫描。
- 画布上的双指缩放、长按菜单、点按连线；缩略图和同时解码视频的限制还没接到播放器。

逐条状态、来源章节和代码路径见 [docs/FEATURE_INDEX.md](docs/FEATURE_INDEX.md)。核对过程见 [docs/FEATURE-CHECKLIST.md](docs/FEATURE-CHECKLIST.md)。

## 架构

说明在 [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md)。短版本：

```text
浏览器工作台（上游无限画布）
    └─ TelaShell / 以后的 Agent
          └─ POST /api/commands
                ├─ 127.0.0.1:7416  将来的 Rust 网关 + sidecar
                └─ 开发态 mock     7416 没有进程时由 Vite 回退
```

打开中的画布仍由上游 `executeCommand` 修改，撤销栈也在那里。内置助手和 MCP 复用同一批工具。tela 的预设、生成、设备和扫描走 `POST /api/commands`，界面和外部调用共用这一条。

## 目录

```text
apps/web          上游 Web 入口。这里只加了代理和 TelaShell
apps/cli          上游本地命令行
apps/desktop      上游桌面版
apps/docs         上游文档站
packages/workbench 上游画布和工作台
packages/plugin-sdk
packages/shared
packages/server   上游本地服务与 MCP
packages/tela     本仓库新增：契约、命令、mock、壳层
plugins           上游插件
docs              功能索引、架构、上游同步、功能核对
```

## 技术栈

TypeScript、React 19、Vite 7、Zod、pnpm workspace，加上 Rust 网关和 sidecar。画布状态、插件和 MCP 沿用上游。推理调用 [sfumato-ai/tela](https://github.com/sfumato-ai/tela) 公开的 C ABI（`native/include/tela/engine.h`，ABI 5）。本仓库不附带该引擎；它的许可是 BSL 1.1。ComfyUI 在这里只作为模型目录来扫描，生成不改走 ComfyUI 节点。

## 环境

- Node.js 22
- pnpm 12.6（仓库的 `packageManager` 字段）
- Rust 1.83（`rustc` / `cargo`）
- 现代浏览器

没有 GPU 和 libtela 时，sidecar 仍会启动并返回采样预览回退图。装了 tela 0.5（ABI 5）的 `libtela.so`（Windows 是 `tela.dll`）后，用 `TELA_LIBRARY` 指向它，sidecar 才会调用 `tela_open` / `tela_render`。分词器目录可以用 `TELA_ASSETS` 指向含 `qwen2-tokenizer` 的资源目录。

## 安装、运行、构建

```bash
pnpm install
pnpm dev:web
```

浏览器打开 <http://localhost:3000>。开发服务器把 `/api` 代理到 `127.0.0.1:7416`。该端口没有进程时，请求由进程内 mock 回答，画布生图仍走原来的渠道。网关在跑且 `/api/health` 的 `mode` 为 `gateway` 时，图片节点用节点上的提示词调用 `generation.start`，采样预览和停止显示在这个节点上，完成后把整图放回节点。

Windows 可以双击仓库根目录的 `start-tela.cmd`。缺少可执行文件时它会先 `cargo build`，然后启动网关（7416）和 `pnpm dev:web`，并打开 <http://localhost:3000>。`pnpm dev:web` / `pnpm build:web` 使用 Vite 的 `--configLoader runner`，这样 Windows 上的 Node 能加载 `packages/tela` 里的 `.ts` 配置。

Rust 网关（推荐，和前端一起用）：

```bash
cargo build --manifest-path rust/Cargo.toml --bins
TELA_DATA=./data TELA_PORT=7416 TELA_WEB=apps/web/dist rust/target/debug/tela-gateway
```

`TELA_DATA` 放预设、设置、音色和素材。`TELA_WEB` 是 `pnpm build:web` 的产物，网关会把它当作静态文件。`TELA_LIBRARY` 指向 `libtela.so`（可选）。`TELA_MODELS` 由网关在扫描到 ComfyUI 目录后传给 sidecar。

只想要假数据、不编译 Rust 时：

```bash
pnpm dev:gateway-mock
```

端口可用环境变量 `TELA_PORT` 改。改了之后要同时改 Vite 配置里的代理目标。

构建与预览：

```bash
pnpm build:web
pnpm --filter @infinite-canvas/web start
```

预览服务器同样代理 `/api`，并在 7416 不可达时回退 mock。

上游原有的 CLI、桌面和文档站命令还在根目录 `package.json`：`pnpm dev`、`pnpm dev:desktop`、`pnpm dev:docs`。

## 测试和检查

```bash
pnpm --filter @tela/canvas test
pnpm --filter @tela/canvas typecheck
pnpm test
pnpm lint:plugins
pnpm lint:boundaries
pnpm build:web
```

`pnpm test` 会跑工作区里所有带测试脚本的包，包括上游测试。`apps/web` 的 `typecheck` 会连带检查上游工作台源码；若那里报错，先看是不是基线里就有的类型问题，再看是不是这次改动引进的。

## 配置

这一版没有必填环境变量。设置对话框里的字段会写进 mock：

| 位置 | 内容 |
| --- | --- |
| API 服务 | 提示词优化的 OpenAI 兼容地址、模型和密钥；MiniMax 语音的区域、模型 `speech-2.8-hd` 和密钥 |
| 模型下载 | 扫描结果、预设缺件。扫描不会下载文件 |
| 偏好设置 | 模型目录、ComfyUI 根目录、默认生图张数、选中居中、同时播放视频上限 |
| 提示词 | 文生图、改图、文生视频、全能参考、反推。改过的模板标成已改 |
| 设备性能 | 显存、内存、温度、进程列表、释放显存 |

密钥只存在 mock 进程内存里。`GET /api/state` 只返回是否已填写，不返回密钥本身。

## 命令层和 Agent

活画布的外部控制继续用上游 MCP（`canvas_get_state`、`canvas_apply_ops` 等），见上游文档 `apps/docs/content/docs/development/canvas-mcp.mdx`。纯 Web 按上游的设计不对外提供 MCP。

tela 扩展命令，界面和 Agent 都用：

```http
POST /api/commands
Content-Type: application/json

{"source":"agent","action":{"type":"device.releaseVram"}}
```

`GET /api/commands/catalog` 返回动作名、是否可撤销、对应的上游命令 id 和 MCP 工具名。`GET /api/events` 是采样预览的 SSE。动作用 JSON 表达，Zod 在网关里校验。Rust 侧实现同一份 JSON，不必依赖 TypeScript。

画布类动作的名字包括创建、移动、缩放、删除、连接、断开、提示词、参数、成组、视口、撤销和读取。没有注册画布宿主时，这些动作作用在 mock 的内存文档上，方便测试。注册 `createGateway({ host })` 之后，它们转交宿主，由宿主调用上游 `executeCommand`。当前网页还没有把打开中的会话注册进去，因此 HTTP 里的画布动作不会改你正在看的那块画布。

生成和超分共用一把闸门。已有任务时再开始，会得到 `BUSY`。

## 与上游同步

步骤、基线 SHA 和合并后要跑的检查写在 [docs/UPSTREAM.md](docs/UPSTREAM.md)。不要强推 `main`。不要为了整理目录去移动上游文件。

## 路线

1. 把打开中的画布会话注册成命令宿主，让 HTTP 画布动作进上游撤销栈。配音表单嵌进音频节点。
2. Rust 网关实现现有 HTTP，并扫描本机 ComfyUI（含 `extra_model_paths.yaml`），模型就地引用。
3. 常驻 sidecar 通过 C ABI 加载 tela。生成和超分串行，采样帧经网关 SSE 推到节点。
4. 接上 RelayVSR、SeedVR2、Ref2VA、抽帧和保留音轨的视频超分。
5. 在不破坏现有指针操作的前提下补触控：双指缩放、长按菜单、点按连线，以及缩略图和视频并发限制。

## 参与

在 `main` 上开分支，提交分开：上游合并是上游合并，tela 的功能是 tela 的提交。避免整文件重排。

```bash
pnpm --filter @tela/canvas test
pnpm --filter @tela/canvas typecheck
```

改了界面就在 `pnpm dev:web` 里点一遍设备条、设置、预设和停止生成。画布原有操作也要点一次，确认没有被壳层挡住。

问题与合并请求请发到本仓库。上游行为的缺陷应先确认是否属于 infinite-canvas，再决定送到哪一边。

## 许可

MIT。见 [LICENSE](LICENSE) 与 [NOTICE](NOTICE)。
