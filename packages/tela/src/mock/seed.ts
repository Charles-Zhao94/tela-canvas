import { COMFY_MODEL_FOLDERS, COMFY_SEARCH_ROOTS } from "../contract/comfy.ts";
import type { DeviceStatus, ModelFile, ModelIndex, Preset, Settings, VersionInfo, Voice } from "../contract/types.ts";

const MB = 1024 * 1024;

function file(name: string, bytes: number): ModelFile {
    return { name, bytes };
}

export const VERSION: VersionInfo = {
    current: "0.1.0-scaffold",
    latest: "0.1.0-scaffold",
    updateAvailable: false,
    channel: "mock",
    note: "骨架版本没有安装包更新。正式网关再接版本检查。",
};

export function seedDevice(): DeviceStatus {
    return {
        gpuName: "Mock GPU",
        cpuPercent: 1,
        gpuPercent: 1,
        vramUsedMb: 1741,
        vramTotalMb: 8192,
        ramUsedMb: 12288,
        ramTotalMb: 32768,
        temperatureC: 61,
        processes: [
            { name: "tela-gateway", role: "gateway" },
            { name: "tela-sidecar", role: "sidecar", resident: true },
        ],
    };
}

export function seedVoices(): Voice[] {
    return [
        { id: "voice-narrator", name: "旁白", tags: ["未分组"], description: "中性、成年、语速平稳" },
        { id: "voice-warm", name: "暖声", tags: ["角色"], description: "女声、青年、柔和" },
    ];
}

export function seedPresets(): Preset[] {
    return [
        {
            id: "builtin-h3-t2i",
            name: "H3 Image 文生图",
            tier: "builtin",
            readOnly: true,
            task: "t2i",
            baseModel: "h3-image",
            quantization: "INT8",
            vae: "h3-vae.safetensors",
            sampling: { steps: 20, cfg: 4 },
            loras: [],
            requiredModels: ["h3-image-int8.safetensors", "h3-vae.safetensors"],
        },
        {
            id: "official-fasth3",
            name: "官方 · FastH3 8 步",
            tier: "bundled",
            readOnly: true,
            task: "t2i",
            baseModel: "fasth3",
            quantization: "INT8",
            vae: "h3-vae.safetensors",
            sampling: { steps: 8, cfg: 1 },
            loras: [],
            requiredModels: ["fasth3-q8.safetensors", "h3-vae.safetensors"],
        },
        {
            id: "official-ref2va",
            name: "官方 · 全能参考 INT8",
            tier: "bundled",
            readOnly: true,
            task: "ref2va",
            baseModel: "h3-ref",
            quantization: "INT8",
            vae: "h3-vae.safetensors",
            sampling: { steps: 16, cfg: 3.5 },
            loras: [],
            requiredModels: ["h3-ref-int8.safetensors", "h3-vae.safetensors"],
        },
        {
            id: "official-edit",
            name: "官方 · H3-Image INT8 改图",
            tier: "bundled",
            readOnly: true,
            task: "edit",
            baseModel: "h3-image",
            quantization: "INT8",
            vae: "h3-vae.safetensors",
            sampling: { steps: 12, cfg: 2.5 },
            loras: [],
            requiredModels: ["h3-image-int8.safetensors", "h3-vae.safetensors"],
        },
    ];
}

export function seedTemplates(): Settings["templates"] {
    const body = (hint: string) => `请按「${hint}」改写提示词，保留主体与参考标记（如 <Picture 1>、<Text 1>）。\n{{prompt}}`;
    return [
        { id: "tpl-t2i", name: "文生图", workflow: "t2i", body: body("文生图"), customized: false },
        { id: "tpl-edit", name: "改图", workflow: "edit", body: body("改图"), customized: false },
        { id: "tpl-t2v", name: "文生视频", workflow: "t2v", body: body("文生视频"), customized: false },
        { id: "tpl-ref2va", name: "全能参考", workflow: "ref2va", body: body("Ref2VA"), customized: false },
        { id: "tpl-reverse", name: "反推提示词", workflow: "reverse", body: body("反推"), customized: false },
    ];
}

export function seedSettings(): Settings {
    return {
        api: {
            promptOptimizer: { baseUrl: "", model: "", apiKey: "" },
            minimax: { region: "cn", model: "speech-2.8-hd", apiKey: "" },
        },
        preferences: {
            modelDir: "models",
            comfyRoot: "",
            checkpointPath: "",
            defaultImageCount: 1,
            centerOnSelect: true,
            maxSimultaneousVideos: 2,
        },
        templates: seedTemplates(),
    };
}

export function seedModelFiles(): Record<string, ModelFile[]> {
    return {
        checkpoints: [file("fasth3-q8.safetensors", 8200 * MB), file("h3-image-int8.safetensors", 6400 * MB)],
        diffusion_models: [],
        unet: [],
        vae: [file("h3-vae.safetensors", 320 * MB), file("flash-vae.safetensors", 180 * MB)],
        loras: [file("detail-xl.safetensors", 140 * MB), file("style-a.safetensors", 90 * MB)],
        text_encoders: [],
        clip: [],
        upscale_models: [file("relay-vsr-x2.safetensors", 400 * MB), file("seedvr2-3b.safetensors", 3000 * MB)],
        controlnet: [],
    };
}

export function seedModels(root = "", source: ModelIndex["selectedSource"] = "unset"): ModelIndex {
    const files = seedModelFiles();
    return {
        selectedRoot: root,
        selectedSource: source,
        candidates: COMFY_SEARCH_ROOTS.map((item) => ({ platform: item.platform, path: item.path, exists: false })),
        extraModelPaths: [{
            file: "extra_model_paths.yaml",
            parsed: false,
            note: "真实网关会解析该文件里的额外模型目录。mock 不读取本机文件。",
        }],
        folders: COMFY_MODEL_FOLDERS.map((name) => ({ name, files: files[name] ?? [] })),
        scannedAt: null,
    };
}

export function templateSeedBody(id: string) {
    return seedTemplates().find((item) => item.id === id)?.body ?? null;
}
