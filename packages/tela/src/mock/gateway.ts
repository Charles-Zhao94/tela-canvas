import type { CanvasAction, TelaAction } from "../commands/schema.ts";
import { envelopeSchema, settingsApiSchema, settingsPreferencesSchema, templateSchema } from "../commands/schema.ts";
import { ACTION_META, NODE_TOOL_UPSTREAM, publicCatalog } from "../commands/catalog.ts";
import { applyCanvasAction, createId, emptyDocument } from "../commands/document.ts";
import { CommandError } from "../commands/errors.ts";
import { toUpstreamCall } from "../commands/upstream.ts";
import type {
    CanvasDoc,
    CommandResponse,
    DubTake,
    GateState,
    Job,
    ModelIndex,
    Preset,
    PublicState,
    Settings,
    TelaEvent,
    Voice,
} from "../contract/types.ts";
import { seedDevice, seedModels, seedPresets, seedSettings, seedVoices, templateSeedBody, VERSION } from "./seed.ts";

type Snap = { doc: CanvasDoc; presets: Preset[]; settings: Settings; modelIndex: ModelIndex };

export type CanvasHost = {
    execute(action: CanvasAction, upstream: ReturnType<typeof toUpstreamCall>): Promise<unknown>;
};

export function createGateway(options?: { host?: CanvasHost | null }) {
    let doc = emptyDocument();
    let presets = seedPresets();
    let settings = seedSettings();
    let modelIndex = seedModels();
    let device = seedDevice();
    let voices = seedVoices();
    let takes: DubTake[] = [];
    let jobs: Job[] = [];
    let gate: GateState = { holder: null, kind: null };
    let revision = 0;
    let host = options?.host ?? null;
    const undo: Snap[] = [];
    const redo: Snap[] = [];
    const events: TelaEvent[] = [];
    const listeners = new Set<(event: TelaEvent) => void>();

    function emit(event: TelaEvent) {
        events.push(event);
        if (events.length > 200) events.shift();
        for (const listener of listeners) listener(event);
    }

    function snapshot(): Snap {
        return structuredClone({ doc, presets, settings, modelIndex });
    }

    function restore(snap: Snap) {
        doc = snap.doc;
        presets = snap.presets;
        settings = snap.settings;
        modelIndex = snap.modelIndex;
    }

    function remember() {
        const cleared = redo.splice(0, redo.length);
        undo.push(snapshot());
        return cleared;
    }

    function fail(error: CommandError): CommandResponse {
        return { ok: false, error: { code: error.code, message: error.message } };
    }

    function ok(applied: "memory" | "host" | "gateway", result: unknown): CommandResponse {
        return { ok: true, applied, revision, result };
    }

    async function command(input: unknown): Promise<CommandResponse> {
        const parsed = envelopeSchema.safeParse(input);
        if (!parsed.success) return fail(new CommandError("VALIDATION", formatZod(parsed.error)));
        try {
            return await run(parsed.data.action);
        } catch (error) {
            if (error instanceof CommandError) return fail(error);
            return fail(new CommandError("FAILED", "命令执行失败"));
        }
    }

    async function run(action: TelaAction): Promise<CommandResponse> {
        if (action.type.startsWith("canvas.") && host) {
            const canvasAction = action as CanvasAction;
            const result = await host.execute(canvasAction, toUpstreamCall(canvasAction));
            return ok("host", result);
        }
        const meta = ACTION_META[action.type];
        const journal = meta?.undo === "journal";
        const cleared = journal ? remember() : null;
        try {
            const result = execute(action);
            if (journal || action.type === "canvas.undo" || action.type === "canvas.redo") revision += 1;
            else if (meta?.undo === "none" && action.type !== "canvas.getState" && action.type !== "version.check" && action.type !== "prompt.optimize") revision += 1;
            return ok(action.type.startsWith("canvas.") ? "memory" : "gateway", result);
        } catch (error) {
            if (journal) {
                undo.pop();
                if (cleared?.length) redo.push(...cleared);
            }
            throw error;
        }
    }

    function execute(action: TelaAction): unknown {
        switch (action.type) {
            case "canvas.undo":
                return stepHistory("undo");
            case "canvas.redo":
                return stepHistory("redo");
            case "canvas.getState":
                return doc;
            case "canvas.createNode":
            case "canvas.moveNodes":
            case "canvas.resizeNode":
            case "canvas.deleteNodes":
            case "canvas.connect":
            case "canvas.disconnect":
            case "canvas.setPrompt":
            case "canvas.setParams":
            case "canvas.group":
            case "canvas.ungroup":
            case "canvas.viewport":
            case "canvas.select": {
                const applied = applyCanvasAction(doc, action);
                doc = applied.doc;
                return applied.result;
            }
            case "preset.copy":
                return copyPreset(action.presetId);
            case "preset.update":
                return updatePreset(action);
            case "generation.start":
                return startJob({
                    kind: action.kind,
                    presetId: action.presetId,
                    prompt: action.prompt,
                    nodeId: action.nodeId ?? null,
                    gateKind: "generation",
                    totalSteps: 4,
                });
            case "generation.stop":
                return stopJob(action.jobId);
            case "node.tool":
                return runTool(action);
            case "device.releaseVram":
                device = { ...device, vramUsedMb: 512 };
                emit({ type: "device.updated", device });
                return { released: true, vramUsedMb: device.vramUsedMb, jobContinues: Boolean(gate.holder) };
            case "models.scan":
                return scanModels(action.comfyRoot);
            case "models.setRoot":
                return scanModels(action.path);
            case "settings.patch":
                return patchSettings(action.section, action.value);
            case "audio.dub":
                return dub(action);
            case "prompt.optimize":
                return optimize(action.templateId, action.prompt);
            case "version.check":
                return VERSION;
            default:
                throw new CommandError("FAILED", "未实现的动作");
        }
    }

    function stepHistory(direction: "undo" | "redo") {
        const from = direction === "undo" ? undo : redo;
        const to = direction === "undo" ? redo : undo;
        const snap = from.pop();
        if (!snap) throw new CommandError("CONFLICT", direction === "undo" ? "没有可撤销的操作" : "没有可重做的操作");
        to.push(snapshot());
        restore(snap);
        return { direction, history: { canUndo: undo.length > 0, canRedo: redo.length > 0 } };
    }

    function copyPreset(presetId: string) {
        const source = mustPreset(presetId);
        const copy: Preset = {
            ...structuredClone(source),
            id: createId("preset"),
            tier: "mine",
            readOnly: false,
            name: `我的 · ${source.name.replace(/^官方 · /, "")}`,
        };
        presets = [...presets, copy];
        return { preset: publicPreset(copy) };
    }

    function updatePreset(action: Extract<TelaAction, { type: "preset.update" }>) {
        if (action.steps === undefined && action.cfg === undefined && action.loras === undefined) {
            throw new CommandError("VALIDATION", "没有要修改的采样参数");
        }
        const current = mustPreset(action.presetId);
        if (current.readOnly) throw new CommandError("CONFLICT", "内置和随包预设只读，请先复制到我的");
        const next: Preset = {
            ...current,
            sampling: {
                steps: action.steps ?? current.sampling.steps,
                cfg: action.cfg ?? current.sampling.cfg,
            },
            loras: action.loras ?? current.loras,
        };
        presets = presets.map((item) => item.id === next.id ? next : item);
        return { preset: publicPreset(next) };
    }

    function startJob(input: { kind: string; presetId: string | null; prompt: string; nodeId: string | null; gateKind: "generation" | "upscale"; totalSteps: number }) {
        if (gate.holder) throw new CommandError("BUSY", "GPU 闸门正被占用，先停止当前任务");
        if (input.nodeId && !doc.nodes.some((node) => node.id === input.nodeId)) throw new CommandError("NOT_FOUND", "没有这个节点");
        const preset = input.presetId ? mustPreset(input.presetId) : null;
        const warnings = preset ? missingOf(preset).map((name) => `缺少模型 ${name}`) : [];
        const job: Job = {
            id: createId("job"),
            kind: input.kind,
            presetId: input.presetId,
            prompt: input.prompt,
            nodeId: input.nodeId,
            status: "running",
            frames: [],
            totalSteps: input.totalSteps,
            warnings,
            createdAt: new Date().toISOString(),
        };
        jobs = [job, ...jobs].slice(0, 20);
        gate = { holder: job.id, kind: input.gateKind };
        emit({ type: "generation.started", jobId: job.id });
        return { job };
    }

    function stopJob(jobId: string) {
        const job = jobs.find((item) => item.id === jobId);
        if (!job) throw new CommandError("NOT_FOUND", "没有这个任务");
        if (job.status === "running") {
            job.status = "stopped";
            if (gate.holder === job.id) gate = { holder: null, kind: null };
            emit({ type: "generation.stopped", jobId: job.id });
        }
        return { job };
    }

    function runTool(action: Extract<TelaAction, { type: "node.tool" }>) {
        checkToolParams(action.params);
        const upstreamToolId = NODE_TOOL_UPSTREAM[action.tool] ?? null;
        if (action.tool === "image.upscale" || action.tool === "video.upscale") {
            const started = startJob({
                kind: action.tool,
                presetId: null,
                prompt: "",
                nodeId: action.nodeId,
                gateKind: "upscale",
                totalSteps: 2,
            });
            return { accepted: true, execution: "mock", upstreamToolId, ...started, params: action.params ?? {} };
        }
        if (action.nodeId && !doc.nodes.some((node) => node.id === action.nodeId)) throw new CommandError("NOT_FOUND", "没有这个节点");
        return {
            accepted: true,
            execution: upstreamToolId ? "upstream-tool" : "mock",
            upstreamToolId,
            params: action.params ?? {},
            note: upstreamToolId ? "活画布上的同名工具仍由上游节点工具执行" : "该工具还没有上游实现，正式网关再执行",
        };
    }

    function scanModels(root?: string) {
        const selectedRoot = root?.trim() || modelIndex.selectedRoot;
        modelIndex = {
            ...seedModels(selectedRoot, selectedRoot ? "manual" : "auto"),
            scannedAt: new Date().toISOString(),
            candidates: seedModels().candidates,
        };
        return { models: modelIndex };
    }

    function patchSettings(section: "api" | "preferences" | "templates", value: unknown) {
        if (section === "api") {
            const parsed = settingsApiSchema.safeParse(value);
            if (!parsed.success) throw new CommandError("VALIDATION", formatZod(parsed.error));
            const next = structuredClone(settings.api);
            if (parsed.data.promptOptimizer) {
                const patch = parsed.data.promptOptimizer;
                next.promptOptimizer = {
                    baseUrl: patch.baseUrl ?? next.promptOptimizer.baseUrl,
                    model: patch.model ?? next.promptOptimizer.model,
                    apiKey: patch.apiKey ? patch.apiKey : next.promptOptimizer.apiKey,
                };
            }
            if (parsed.data.minimax) {
                const patch = parsed.data.minimax;
                next.minimax = {
                    region: patch.region ?? next.minimax.region,
                    model: patch.model ?? next.minimax.model,
                    apiKey: patch.apiKey ? patch.apiKey : next.minimax.apiKey,
                };
            }
            settings = { ...settings, api: next };
            return { settings: publicSettings() };
        }
        if (section === "preferences") {
            const parsed = settingsPreferencesSchema.safeParse(value);
            if (!parsed.success) throw new CommandError("VALIDATION", formatZod(parsed.error));
            settings = { ...settings, preferences: { ...settings.preferences, ...parsed.data } };
            return { settings: publicSettings() };
        }
        const parsed = templateSchema.array().safeParse(value);
        if (!parsed.success) throw new CommandError("VALIDATION", formatZod(parsed.error));
        if (parsed.data.length !== settings.templates.length) throw new CommandError("VALIDATION", "不能增删提示词模板");
        settings = {
            ...settings,
            templates: parsed.data.map((item) => {
                if (!settings.templates.some((current) => current.id === item.id)) throw new CommandError("NOT_FOUND", "没有这个提示词模板");
                const seed = templateSeedBody(item.id);
                return { ...item, customized: seed !== null && item.body !== seed };
            }),
        };
        return { settings: publicSettings() };
    }

    function dub(action: Extract<TelaAction, { type: "audio.dub" }>) {
        if (!voices.some((voice) => voice.id === action.voiceId)) throw new CommandError("NOT_FOUND", "音色库里没有这个音色");
        let line = action.text.trim();
        if (action.interjection) line += `(${action.interjection})`;
        if (action.pauseSeconds !== undefined) line += `<#${action.pauseSeconds}#>`;
        const take: DubTake = {
            id: createId("take"),
            voiceId: action.voiceId,
            line,
            emotion: action.emotion,
            speed: action.speed,
            intensity: action.intensity,
            url: `mock://audio/${createId("audio")}.mp3`,
        };
        takes = [take, ...takes].slice(0, 20);
        return { take };
    }

    function optimize(templateId: string, prompt: string) {
        const template = settings.templates.find((item) => item.id === templateId);
        if (!template) throw new CommandError("NOT_FOUND", "没有这个提示词模板");
        return { templateId, prompt: template.body.replaceAll("{{prompt}}", prompt), customized: template.customized };
    }

    function pump() {
        const job = jobs.find((item) => item.status === "running");
        if (!job) return null;
        const step = job.frames.length + 1;
        if (step <= job.totalSteps) {
            const frame = { index: job.frames.length, step, totalSteps: job.totalSteps, imageUrl: frameUri(step, job.totalSteps) };
            job.frames = [...job.frames, frame];
            emit({ type: "preview.frame", jobId: job.id, frame });
        }
        if (job.frames.length >= job.totalSteps) {
            job.status = "completed";
            if (gate.holder === job.id) gate = { holder: null, kind: null };
            emit({ type: "generation.completed", jobId: job.id });
        }
        return job;
    }

    function publicState(): PublicState {
        return {
            service: "tela-gateway",
            mode: "mock",
            revision,
            version: VERSION,
            device,
            gate,
            presets: presets.map(publicPreset),
            models: modelIndex,
            settings: publicSettings(),
            voices,
            takes,
            jobs,
            canvas: doc,
            history: { canUndo: undo.length > 0, canRedo: redo.length > 0 },
        };
    }

    function publicPreset(preset: Preset) {
        return { ...preset, missing: missingOf(preset) };
    }

    function publicSettings() {
        return {
            api: {
                promptOptimizer: {
                    baseUrl: settings.api.promptOptimizer.baseUrl,
                    model: settings.api.promptOptimizer.model,
                    apiKeySet: Boolean(settings.api.promptOptimizer.apiKey),
                },
                minimax: {
                    region: settings.api.minimax.region,
                    model: settings.api.minimax.model,
                    apiKeySet: Boolean(settings.api.minimax.apiKey),
                },
            },
            preferences: settings.preferences,
            templates: settings.templates,
        };
    }

    function missingOf(preset: Preset) {
        const files = new Set(modelIndex.folders.flatMap((folder) => folder.files.map((item) => item.name)));
        return preset.requiredModels.filter((name) => !files.has(name));
    }

    function mustPreset(presetId: string) {
        const preset = presets.find((item) => item.id === presetId);
        if (!preset) throw new CommandError("NOT_FOUND", "没有这个预设");
        return preset;
    }

    return {
        command,
        pump,
        publicState,
        catalog: publicCatalog,
        recentEvents: () => events.slice(),
        subscribe(listener: (event: TelaEvent) => void) {
            listeners.add(listener);
            return () => listeners.delete(listener);
        },
        setHost(next: CanvasHost | null) {
            host = next;
        },
    };
}

export type Gateway = ReturnType<typeof createGateway>;

function formatZod(error: { issues: Array<{ path: PropertyKey[]; message: string }> }) {
    return error.issues.slice(0, 3).map((issue) => {
        const path = issue.path.map(String).join(".");
        return path ? `${path}: ${issue.message}` : issue.message;
    }).join("；") || "动作格式不符合契约";
}

function checkToolParams(params: Record<string, string | number | boolean | null> | undefined) {
    if (!params) return;
    const { engine, scale, variant, which } = params;
    if (engine !== undefined && engine !== "relay-vsr" && engine !== "seedvr2") throw new CommandError("VALIDATION", "超分引擎只能是 relay-vsr 或 seedvr2");
    if (scale !== undefined && scale !== 2 && scale !== 4) throw new CommandError("VALIDATION", "超分倍数只能是 2 或 4");
    if (variant !== undefined && variant !== "3b" && variant !== "7b") throw new CommandError("VALIDATION", "SeedVR2 规格只能是 3b 或 7b");
    if (which !== undefined && which !== "first" && which !== "current" && which !== "last") throw new CommandError("VALIDATION", "抽帧只能是首帧、当前帧或尾帧");
}

function frameUri(step: number, total: number) {
    const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="320" height="180"><rect width="100%" height="100%" fill="#18202b"/><text x="16" y="96" fill="#d5e4ff" font-size="28" font-family="sans-serif">采样 ${step}/${total}</text></svg>`;
    return `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg)}`;
}
