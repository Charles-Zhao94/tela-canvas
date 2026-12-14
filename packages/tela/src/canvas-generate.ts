import { fetchState, postCommand } from "./client/http.ts";
import type { PreviewFrame, PublicPreset } from "./contract/types.ts";

export type TelaPreview = { imageUrl: string; step: number; totalSteps: number };

export function pickImagePreset(presets: PublicPreset[], task: "t2i" | "edit"): PublicPreset | undefined {
    const same = presets.filter((item) => item.task === task);
    return same.find((item) => item.resolvedCheckpoint) ?? same[0] ?? presets.find((item) => item.task === "t2i");
}

export async function telaGatewayAvailable(signal?: AbortSignal): Promise<boolean> {
    if (signal?.aborted) throw abortError();
    try {
        const response = await fetch("/api/health", { signal });
        if (!response.ok) return false;
        const body = await response.json() as { mode?: string };
        return body.mode === "gateway";
    } catch (error) {
        if (signal?.aborted) throw error;
        return false;
    }
}

let queue: Promise<unknown> = Promise.resolve();

export function runTelaImage(options: {
    prompt: string;
    kind: "image.t2i" | "image.edit";
    nodeId?: string;
    signal: AbortSignal;
    onPreview?: (frame: TelaPreview) => void;
}): Promise<{ url: string; width: number; height: number }> {
    const run = queue.then(() => generate(options), () => generate(options));
    queue = run.then(() => undefined, () => undefined);
    return run;
}

async function generate(options: {
    prompt: string;
    kind: "image.t2i" | "image.edit";
    nodeId?: string;
    signal: AbortSignal;
    onPreview?: (frame: TelaPreview) => void;
}): Promise<{ url: string; width: number; height: number }> {
    const state = await fetchState(options.signal);
    const preset = pickImagePreset(state.presets, options.kind === "image.edit" ? "edit" : "t2i");
    if (!preset) throw new Error("没有可用的生图预设");
    const started = await postCommand({
        type: "generation.start",
        kind: options.kind,
        presetId: preset.id,
        prompt: options.prompt,
        ...(options.nodeId ? { nodeId: options.nodeId } : {}),
    }, "ui", options.signal);
    if (!started.ok) throw new Error(started.error.message);
    const jobId = readJobId(started.result);
    if (!jobId) throw new Error("网关没有返回任务编号");
    const stop = () => { void postCommand({ type: "generation.stop", jobId }).catch(() => undefined); };
    options.signal.addEventListener("abort", stop, { once: true });
    try {
        let seen = -1;
        for (;;) {
            options.signal.throwIfAborted();
            const response = await fetch(`/api/jobs/${encodeURIComponent(jobId)}`, { signal: options.signal });
            if (!response.ok) throw new Error("读不到生成进度");
            const body = await response.json() as { job?: { status?: string; error?: string; frames?: PreviewFrame[]; resultUrl?: string; resultWidth?: number; resultHeight?: number } };
            const job = body.job;
            if (!job) throw new Error("读不到生成进度");
            const frame = job.frames?.at(-1);
            if (frame && frame.step !== seen) {
                seen = frame.step;
                options.onPreview?.({ imageUrl: frame.imageUrl, step: frame.step, totalSteps: frame.totalSteps });
                if (job.status === "completed") await wait(400, options.signal);
            }
            if (job.status === "completed" && job.resultUrl) {
                const url = await pngUrl(new URL(job.resultUrl, location.origin).href, options.signal);
                return { url, width: job.resultWidth ?? 0, height: job.resultHeight ?? 0 };
            }
            if (job.status === "error") throw new Error(job.error || "生成失败");
            if (job.status === "stopped") throw abortError();
            await wait(400, options.signal);
        }
    } finally {
        options.signal.removeEventListener("abort", stop);
    }
}

function readJobId(result: unknown) {
    if (!result || typeof result !== "object") return "";
    const job = (result as { job?: { id?: string } }).job;
    return job?.id ?? "";
}

function wait(ms: number, signal: AbortSignal) {
    return new Promise<void>((resolve, reject) => {
        if (signal.aborted) { reject(abortError()); return; }
        const timer = setTimeout(() => { signal.removeEventListener("abort", cancel); resolve(); }, ms);
        const cancel = () => { clearTimeout(timer); reject(abortError()); };
        signal.addEventListener("abort", cancel, { once: true });
    });
}

function abortError() {
    const error = new Error("请求已取消");
    error.name = "AbortError";
    return error;
}

async function pngUrl(url: string, signal: AbortSignal) {
    const response = await fetch(url, { signal });
    if (!response.ok) throw new Error("读不到生成结果");
    const blob = await response.blob();
    if (blob.type === "image/png" || blob.type === "image/jpeg" || blob.type === "image/webp") return url;
    const bitmap = await createImageBitmap(blob);
    const canvas = document.createElement("canvas");
    canvas.width = bitmap.width;
    canvas.height = bitmap.height;
    const context = canvas.getContext("2d");
    if (!context) return url;
    context.drawImage(bitmap, 0, 0);
    bitmap.close();
    const png = await new Promise<Blob>((resolve, reject) => canvas.toBlob((item) => item ? resolve(item) : reject(new Error("无法读取生成结果")), "image/png"));
    return URL.createObjectURL(png);
}
