import type { ComfyModelFolder } from "./comfy.ts";

export type ActionSource = "ui" | "agent" | "http" | "mcp";

export type NodeType = "image" | "video" | "audio" | "text" | "group";

export type CanvasNode = {
    id: string;
    type: NodeType;
    title: string;
    x: number;
    y: number;
    width: number;
    height: number;
    prompt: string;
    params: Record<string, string | number | boolean | null>;
    members: string[];
};

export type CanvasConnection = {
    id: string;
    fromNodeId: string;
    toNodeId: string;
};

export type CanvasDoc = {
    nodes: CanvasNode[];
    connections: CanvasConnection[];
    viewport: { x: number; y: number; k: number };
    selection: { nodeIds: string[]; connectionId: string | null };
};

export type PresetTier = "builtin" | "bundled" | "mine";

export type LoraRef = { name: string; strength: number };

export type Preset = {
    id: string;
    name: string;
    tier: PresetTier;
    readOnly: boolean;
    task: "t2i" | "edit" | "t2v" | "ref2va";
    baseModel: string;
    quantization: string;
    vae: string;
    sampling: { steps: number; cfg: number };
    loras: LoraRef[];
    requiredModels: string[];
};

export type PublicPreset = Preset & { missing: string[]; resolvedCheckpoint?: string };

export type ModelFile = { name: string; bytes: number; path?: string };

export type ModelFolder = { name: ComfyModelFolder; files: ModelFile[] };

export type ModelIndex = {
    selectedRoot: string;
    selectedSource: "auto" | "manual" | "unset";
    candidates: Array<{ platform: string; path: string; exists: boolean }>;
    extraModelPaths: Array<{ file: string; parsed: boolean; note: string }>;
    folders: ModelFolder[];
    scannedAt: string | null;
};

export type Settings = {
    api: {
        promptOptimizer: { baseUrl: string; model: string; apiKey: string };
        minimax: { region: "cn" | "intl"; model: string; apiKey: string };
    };
    preferences: {
        modelDir: string;
        comfyRoot: string;
        checkpointPath: string;
        defaultImageCount: number;
        centerOnSelect: boolean;
        maxSimultaneousVideos: number;
    };
    templates: Array<{ id: string; name: string; workflow: string; body: string; customized: boolean }>;
};

export type PublicSettings = {
    api: {
        promptOptimizer: { baseUrl: string; model: string; apiKeySet: boolean };
        minimax: { region: "cn" | "intl"; model: string; apiKeySet: boolean };
    };
    preferences: Settings["preferences"];
    templates: Settings["templates"];
};

export type DeviceProcess = { name: string; role: "gateway" | "sidecar" | "other"; resident?: boolean };

export type DeviceStatus = {
    gpuName: string;
    cpuPercent: number;
    gpuPercent: number;
    vramUsedMb: number;
    vramTotalMb: number;
    ramUsedMb: number;
    ramTotalMb: number;
    temperatureC: number;
    processes: DeviceProcess[];
};

export type GateKind = "generation" | "upscale";

export type GateState = { holder: string | null; kind: GateKind | null };

export type PreviewFrame = { index: number; step: number; totalSteps: number; imageUrl: string };

export type Job = {
    id: string;
    kind: string;
    presetId: string | null;
    prompt: string;
    nodeId: string | null;
    status: "running" | "completed" | "stopped" | "error";
    frames: PreviewFrame[];
    totalSteps: number;
    warnings: string[];
    createdAt: string;
    error?: string;
    resultUrl?: string;
    resultWidth?: number;
    resultHeight?: number;
};

export type Voice = { id: string; name: string; tags: string[]; description: string };

export type DubTake = {
    id: string;
    voiceId: string;
    line: string;
    emotion: string;
    speed: number;
    intensity: string;
    url: string;
};

export type VersionInfo = {
    current: string;
    latest: string;
    updateAvailable: boolean;
    channel: "mock";
    note: string;
};

export type TelaEvent =
    | { type: "preview.frame"; jobId: string; frame: PreviewFrame }
    | { type: "generation.started"; jobId: string }
    | { type: "generation.completed"; jobId: string }
    | { type: "generation.stopped"; jobId: string }
    | { type: "device.updated"; device: DeviceStatus };

export type PublicState = {
    service: "tela-gateway";
    mode: "mock" | "gateway";
    revision: number;
    version: VersionInfo;
    device: DeviceStatus;
    gate: GateState;
    presets: PublicPreset[];
    models: ModelIndex;
    settings: PublicSettings;
    voices: Voice[];
    takes: DubTake[];
    jobs: Job[];
    canvas: CanvasDoc;
    history: { canUndo: boolean; canRedo: boolean };
};

export type CommandErrorBody = { code: "VALIDATION" | "NOT_FOUND" | "CONFLICT" | "BUSY" | "FAILED"; message: string };

export type CommandSuccess = {
    ok: true;
    applied: "memory" | "host" | "gateway";
    revision: number;
    result: unknown;
};

export type CommandFailure = { ok: false; error: CommandErrorBody };

export type CommandResponse = CommandSuccess | CommandFailure;
