import { actionSchema } from "./schema.ts";

export type ActionMeta = {
    title: string;
    undo: "journal" | "host" | "none";
    gate: "generation" | "upscale" | null;
    upstreamCommand: string | null;
    mcpTool: string | null;
    note: string;
};

export const ACTION_META: Record<string, ActionMeta> = {
    "canvas.createNode": { title: "创建节点", undo: "journal", gate: null, upstreamCommand: "builtin:canvas-apply", mcpTool: "canvas_apply_ops", note: "图片、视频、音频、文本、组" },
    "canvas.moveNodes": { title: "移动节点", undo: "journal", gate: null, upstreamCommand: "builtin:canvas-apply", mcpTool: "canvas_apply_ops", note: "绝对坐标优先于位移" },
    "canvas.resizeNode": { title: "调整尺寸", undo: "journal", gate: null, upstreamCommand: "builtin:canvas-apply", mcpTool: "canvas_apply_ops", note: "" },
    "canvas.deleteNodes": { title: "删除节点", undo: "journal", gate: null, upstreamCommand: "builtin:canvas-apply", mcpTool: "canvas_apply_ops", note: "删除组时保留成员" },
    "canvas.connect": { title: "连接节点", undo: "journal", gate: null, upstreamCommand: "builtin:canvas-apply", mcpTool: "canvas_apply_ops", note: "上游右侧连接下游左侧，组不能作为目标" },
    "canvas.disconnect": { title: "断开连线", undo: "journal", gate: null, upstreamCommand: "builtin:canvas-apply", mcpTool: "canvas_apply_ops", note: "" },
    "canvas.setPrompt": { title: "设置提示词", undo: "journal", gate: null, upstreamCommand: "builtin:canvas-apply", mcpTool: "canvas_apply_ops", note: "" },
    "canvas.setParams": { title: "设置参数", undo: "journal", gate: null, upstreamCommand: "builtin:canvas-apply", mcpTool: "canvas_apply_ops", note: "" },
    "canvas.group": { title: "成组", undo: "journal", gate: null, upstreamCommand: "builtin:canvas-group-nodes", mcpTool: "canvas_apply_ops", note: "不支持组套组" },
    "canvas.ungroup": { title: "解散组", undo: "journal", gate: null, upstreamCommand: "builtin:canvas-ungroup-nodes", mcpTool: "canvas_apply_ops", note: "" },
    "canvas.viewport": { title: "设置视口", undo: "journal", gate: null, upstreamCommand: "builtin:canvas-viewport", mcpTool: "canvas_apply_ops", note: "" },
    "canvas.select": { title: "设置选区", undo: "journal", gate: null, upstreamCommand: "builtin:canvas-select", mcpTool: "canvas_apply_ops", note: "" },
    "canvas.undo": { title: "撤销", undo: "host", gate: null, upstreamCommand: "builtin:canvas-undo", mcpTool: null, note: "无宿主时撤销网关日志里的画布、预设、设置和模型索引" },
    "canvas.redo": { title: "重做", undo: "host", gate: null, upstreamCommand: "builtin:canvas-redo", mcpTool: null, note: "" },
    "canvas.getState": { title: "读取画布", undo: "none", gate: null, upstreamCommand: null, mcpTool: "canvas_get_state", note: "活画布读取走上游 MCP" },
    "preset.copy": { title: "复制预设", undo: "journal", gate: null, upstreamCommand: null, mcpTool: null, note: "复制到「我的」，来源保持只读" },
    "preset.update": { title: "修改预设", undo: "journal", gate: null, upstreamCommand: null, mcpTool: null, note: "只能改我的预设；LoRA 最多 2 个" },
    "generation.start": { title: "开始生成", undo: "none", gate: "generation", upstreamCommand: "builtin:node-generate", mcpTool: null, note: "与超分共用一把 GPU 闸门" },
    "generation.stop": { title: "停止生成", undo: "none", gate: null, upstreamCommand: "builtin:node-stop", mcpTool: null, note: "只停止当前任务" },
    "node.tool": { title: "节点工具", undo: "none", gate: null, upstreamCommand: null, mcpTool: null, note: "超分会占闸门；其余工具返回上游工具 id" },
    "device.releaseVram": { title: "释放显存", undo: "none", gate: null, upstreamCommand: null, mcpTool: null, note: "不取消仍在跑的任务" },
    "models.scan": { title: "扫描模型目录", undo: "journal", gate: null, upstreamCommand: null, mcpTool: null, note: "mock 不读磁盘；Rust 网关扫描 ComfyUI" },
    "models.setRoot": { title: "设置 ComfyUI 根目录", undo: "journal", gate: null, upstreamCommand: null, mcpTool: null, note: "" },
    "settings.patch": { title: "修改设置", undo: "journal", gate: null, upstreamCommand: null, mcpTool: null, note: "API、偏好、提示词模板" },
    "audio.dub": { title: "配音", undo: "none", gate: null, upstreamCommand: null, mcpTool: null, note: "音色、台词、情绪、语速、力度、语气词、停顿" },
    "prompt.optimize": { title: "优化提示词", undo: "none", gate: null, upstreamCommand: null, mcpTool: null, note: "按模板改写，mock 只做替换" },
    "version.check": { title: "检查更新", undo: "none", gate: null, upstreamCommand: null, mcpTool: null, note: "" },
};

export function actionTypes() {
    return actionSchema.options.map((option) => option.shape.type.value);
}

export function publicCatalog() {
    return {
        service: "tela-gateway",
        protocol: 1,
        actions: actionTypes().map((type) => ({ type, ...ACTION_META[type] })),
        transport: {
            command: "POST /api/commands",
            events: "GET /api/events",
            state: "GET /api/state",
        },
    };
}

export const NODE_TOOL_UPSTREAM: Record<string, string | null> = {
    "image.upscale": "builtin:image-upscale",
    "image.crop": "builtin:image-crop",
    "image.split": "builtin:image-split",
    "image.angle": "builtin:image-angle",
    "image.mask": "builtin:image-mask",
    "image.reverse-prompt": "builtin:image-reverse-prompt",
    "image.save-asset": "builtin:image-save-asset",
    "image.download": "builtin:image-download",
    "image.view": "builtin:node-preview-image",
    "image.lock-ratio": "builtin:image-resize",
    "video.upscale": null,
    "video.extract-frame": null,
    "video.download": "builtin:video-download",
    "video.save-asset": "builtin:video-save-asset",
    "video.replace": null,
    "audio.dub": null,
};
