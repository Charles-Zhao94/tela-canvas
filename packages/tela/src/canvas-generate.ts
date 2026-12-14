import { fetchState, postCommand } from "./client/http.ts";

export type TelaImageResult = { url: string; width: number; height: number };

export async function telaGatewayAvailable() {
    try {
        const response = await fetch("/api/health");
        if (!response.ok) return false;
        const body = await response.json() as { mode?: string };
        return body.mode === "gateway";
    } catch {
        return false;
    }
}

export async function runTelaImage(input: { prompt: string; signal: AbortSignal; onPreview: (url: string) => void }): Promise<TelaImageResult> {
    const state = await fetchState(input.signal);
    const preset = state.presets.find((item) => item.resolvedCheckpoint) ?? state.presets.find((item) => item.task === "t2i") ?? state.presets[0];
    if (!preset) throw new Error("没有可用的预设");
    const started = await postCommand({
        type: "generation.start",
        kind: preset.task === "edit" ? "image.edit" : "image.t2i",
        presetId: preset.id,
        prompt: input.prompt,
    }, "ui", input.signal);
    if (!started.ok) throw new Error(started.error.message);
    const jobId = (started.result as { job?: { id?: string } }).job?.id;
    if (!jobId) throw new Error("网关没有返回任务");
    const stop = () => { void postCommand({ type: "generation.stop", jobId }).catch(() => undefined); };
    input.signal.addEventListener("abort", stop, { once: true });
    try {
        const deadline = Date.now() + 30 * 60 * 1000;
        let lastPreview = "";
        while (Date.now() < deadline) {
            input.signal.throwIfAborted();
            const response = await fetch(`/api/jobs/${encodeURIComponent(jobId)}`, { signal: input.signal });
            const body = await response.json() as { job?: { status?: string; error?: string; frames?: Array<{ imageUrl?: string }>; resultUrl?: string; resultWidth?: number; resultHeight?: number } };
            const job = body.job;
            const frame = job?.frames?.at(-1)?.imageUrl;
            if (frame && frame !== lastPreview) {
                lastPreview = frame;
                input.onPreview(frame);
            }
            if (job?.status === "completed" && job.resultUrl) {
                return { url: new URL(job.resultUrl, window.location.origin).href, width: job.resultWidth || 0, height: job.resultHeight || 0 };
            }
            if (job?.status === "error" || job?.status === "stopped") {
                throw new Error(job.error || (job.status === "stopped" ? "生成已停止" : "生成失败"));
            }
            await new Promise((resolve) => setTimeout(resolve, 400));
        }
        throw new Error("生成超时");
    } finally {
        input.signal.removeEventListener("abort", stop);
    }
}

export function installTelaCanvas() {
    const api = {
        available: telaGatewayAvailable,
        runImage: runTelaImage,
    };
    (globalThis as { __telaCanvas?: typeof api }).__telaCanvas = api;
}
