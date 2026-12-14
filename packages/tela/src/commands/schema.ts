import { z } from "zod";

const nodeType = z.enum(["image", "video", "audio", "text", "group"]);
const jsonValue = z.union([z.string(), z.number(), z.boolean(), z.null()]);
const id = z.string().min(1).max(80);
const lora = z.object({ name: z.string().min(1).max(180), strength: z.number().min(-2).max(2) }).strict();
const moveItem = z.object({
    id,
    x: z.number().finite().optional(),
    y: z.number().finite().optional(),
    dx: z.number().finite().optional(),
    dy: z.number().finite().optional(),
}).strict().refine((item) => item.x !== undefined || item.y !== undefined || item.dx !== undefined || item.dy !== undefined, {
    message: "移动需要坐标或位移",
});

const references = z.object({
    images: z.array(z.string().min(1)).max(9).optional(),
    videos: z.array(z.string().min(1)).max(3).optional(),
    audios: z.array(z.string().min(1)).max(6).optional(),
    texts: z.array(z.string().min(1)).max(9).optional(),
}).strict();

export const nodeToolName = z.enum([
    "image.upscale",
    "image.crop",
    "image.split",
    "image.angle",
    "image.mask",
    "image.reverse-prompt",
    "image.save-asset",
    "image.download",
    "image.view",
    "image.lock-ratio",
    "video.upscale",
    "video.extract-frame",
    "video.download",
    "video.save-asset",
    "video.replace",
    "audio.dub",
]);

export const actionSchema = z.discriminatedUnion("type", [
    z.object({
        type: z.literal("canvas.createNode"),
        nodeType,
        title: z.string().max(120).optional(),
        x: z.number().finite().optional(),
        y: z.number().finite().optional(),
        width: z.number().finite().positive().max(8000).optional(),
        height: z.number().finite().positive().max(8000).optional(),
        prompt: z.string().max(8000).optional(),
    }).strict(),
    z.object({ type: z.literal("canvas.moveNodes"), items: z.array(moveItem).min(1).max(200) }).strict(),
    z.object({
        type: z.literal("canvas.resizeNode"),
        id,
        width: z.number().finite().positive().max(8000),
        height: z.number().finite().positive().max(8000),
    }).strict(),
    z.object({ type: z.literal("canvas.deleteNodes"), nodeIds: z.array(id).min(1).max(200) }).strict(),
    z.object({ type: z.literal("canvas.connect"), fromNodeId: id, toNodeId: id }).strict(),
    z.object({
        type: z.literal("canvas.disconnect"),
        connectionId: id.optional(),
        fromNodeId: id.optional(),
        toNodeId: id.optional(),
    }).strict(),
    z.object({ type: z.literal("canvas.setPrompt"), nodeId: id, prompt: z.string().max(8000) }).strict(),
    z.object({ type: z.literal("canvas.setParams"), nodeId: id, params: z.record(jsonValue) }).strict(),
    z.object({ type: z.literal("canvas.group"), nodeIds: z.array(id).min(2).max(200), title: z.string().max(120).optional() }).strict(),
    z.object({ type: z.literal("canvas.ungroup"), nodeIds: z.array(id).min(1).max(200) }).strict(),
    z.object({ type: z.literal("canvas.viewport"), x: z.number().finite(), y: z.number().finite(), k: z.number().finite().positive().max(8) }).strict(),
    z.object({ type: z.literal("canvas.select"), nodeIds: z.array(id).max(200), connectionId: z.string().nullable() }).strict(),
    z.object({ type: z.literal("canvas.undo") }).strict(),
    z.object({ type: z.literal("canvas.redo") }).strict(),
    z.object({ type: z.literal("canvas.getState") }).strict(),
    z.object({ type: z.literal("preset.copy"), presetId: id }).strict(),
    z.object({
        type: z.literal("preset.update"),
        presetId: id,
        steps: z.number().int().min(1).max(100).optional(),
        cfg: z.number().min(0).max(30).optional(),
        loras: z.array(lora).max(2).optional(),
    }).strict(),
    z.object({
        type: z.literal("generation.start"),
        nodeId: id.optional(),
        kind: z.enum(["image.t2i", "image.edit", "video.t2v", "video.first-last", "video.ref2va", "video.remake", "audio.tts"]),
        presetId: id,
        prompt: z.string().max(8000),
        references: references.optional(),
    }).strict(),
    z.object({ type: z.literal("generation.stop"), jobId: id }).strict(),
    z.object({ type: z.literal("node.tool"), nodeId: id, tool: nodeToolName, params: z.record(jsonValue).optional() }).strict(),
    z.object({ type: z.literal("device.releaseVram") }).strict(),
    z.object({ type: z.literal("models.scan"), comfyRoot: z.string().max(500).optional() }).strict(),
    z.object({ type: z.literal("models.setRoot"), path: z.string().min(1).max(500) }).strict(),
    z.object({ type: z.literal("settings.patch"), section: z.enum(["api", "preferences", "templates"]), value: z.unknown() }).strict(),
    z.object({
        type: z.literal("audio.dub"),
        voiceId: id,
        text: z.string().min(1).max(2000),
        emotion: z.enum(["auto", "happy", "sad", "angry", "fearful", "disgusted", "surprised", "neutral"]),
        speed: z.union([z.literal(0.8), z.literal(1), z.literal(1.2), z.literal(1.5)]),
        intensity: z.enum(["default", "strong", "soft"]),
        interjection: z.enum(["laughs", "sighs", "gasps", "coughs"]).optional(),
        pauseSeconds: z.number().min(0.01).max(99.99).optional(),
    }).strict(),
    z.object({ type: z.literal("prompt.optimize"), templateId: id, prompt: z.string().min(1).max(8000) }).strict(),
    z.object({ type: z.literal("version.check") }).strict(),
]);

export const envelopeSchema = z.object({
    source: z.enum(["ui", "agent", "http", "mcp"]),
    action: actionSchema,
}).strict();

export type TelaAction = z.infer<typeof actionSchema>;
export type CanvasAction = Extract<TelaAction, { type: `canvas.${string}` }>;

export const settingsApiSchema = z.object({
    promptOptimizer: z.object({
        baseUrl: z.string().max(500).optional(),
        model: z.string().max(120).optional(),
        apiKey: z.string().max(500).optional(),
    }).strict().optional(),
    minimax: z.object({
        region: z.enum(["cn", "intl"]).optional(),
        model: z.string().max(120).optional(),
        apiKey: z.string().max(500).optional(),
    }).strict().optional(),
}).strict();

export const settingsPreferencesSchema = z.object({
    modelDir: z.string().max(500).optional(),
    comfyRoot: z.string().max(500).optional(),
    defaultImageCount: z.number().int().min(1).max(15).optional(),
    centerOnSelect: z.boolean().optional(),
    maxSimultaneousVideos: z.number().int().min(1).max(3).optional(),
}).strict();

export const templateSchema = z.object({
    id: id,
    name: z.string().min(1).max(80),
    workflow: z.string().min(1).max(40),
    body: z.string().max(8000),
    customized: z.boolean(),
}).strict();
