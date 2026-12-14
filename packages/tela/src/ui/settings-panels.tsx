import { useEffect, useState, type ReactNode } from "react";
import { Button } from "@infinite-canvas/plugin-sdk/ui/button";
import { Input } from "@infinite-canvas/plugin-sdk/ui/input";
import { Textarea } from "@infinite-canvas/plugin-sdk/ui/textarea";
import { fetchState, postCommand } from "../client/http.ts";
import type { PublicState, Settings } from "../contract/types.ts";
import { canStartVideo } from "./media-budget.ts";

function Field({ label, children }: { label: string; children: ReactNode }) {
    return <label className="mb-4 grid gap-2 text-sm leading-[22px]">{label}{children}</label>;
}

function Panel({ children, wide }: { children: ReactNode; wide?: boolean }) {
    return <div className={`settings-network generation-workspace-controls ${wide ? "max-w-[640px]" : "max-w-[420px]"}`}>{children}</div>;
}

const fieldClass = "settings-network-field w-full";

function Note({ children }: { children: ReactNode }) {
    return <p className="text-sm leading-[22px] text-(--channel-tertiary)">{children}</p>;
}

function useTelaState() {
    const [snapshot, setSnapshot] = useState<PublicState | null>(null);
    const [status, setStatus] = useState("");
    const reload = async () => {
        try {
            setSnapshot(await fetchState());
            setStatus("");
        } catch {
            setStatus("网关未连接");
        }
    };
    useEffect(() => { void reload(); }, []);
    async function save(action: Parameters<typeof postCommand>[0]) {
        setStatus("正在保存…");
        const result = await postCommand(action).catch(() => null);
        if (!result) { setStatus("网关未连接"); return; }
        if (!result.ok) { setStatus(result.error.message); return; }
        setStatus("已保存");
        await reload();
    }
    return { snapshot, status, save, reload };
}

export function TelaApiSettings() {
    const { snapshot, status, save } = useTelaState();
    const [optimizer, setOptimizer] = useState({ baseUrl: "", model: "", apiKey: "" });
    const [minimax, setMinimax] = useState({ region: "cn" as "cn" | "intl", model: "speech-2.8-hd", apiKey: "" });
    useEffect(() => {
        if (!snapshot) return;
        setOptimizer({ baseUrl: snapshot.settings.api.promptOptimizer.baseUrl, model: snapshot.settings.api.promptOptimizer.model, apiKey: "" });
        setMinimax({ region: snapshot.settings.api.minimax.region, model: snapshot.settings.api.minimax.model, apiKey: "" });
    }, [snapshot]);
    if (!snapshot) return <p className="text-sm">{status || "正在读取本地推理设置…"}</p>;
    return <form className="settings-network generation-workspace-controls max-w-[420px]" onSubmit={(event) => { event.preventDefault(); void save({ type: "settings.patch", section: "api", value: { promptOptimizer: optimizer, minimax } }); }}>
        <h3 className="mb-2 text-sm font-semibold">提示词优化</h3>
        <Field label="接口地址"><Input className={fieldClass} value={optimizer.baseUrl} onChange={(event) => setOptimizer({ ...optimizer, baseUrl: event.target.value })} placeholder="OpenAI 兼容 Base URL" /></Field>
        <Field label="模型"><Input className={fieldClass} value={optimizer.model} onChange={(event) => setOptimizer({ ...optimizer, model: event.target.value })} /></Field>
        <Field label="API Key"><Input className={fieldClass} type="password" value={optimizer.apiKey} onChange={(event) => setOptimizer({ ...optimizer, apiKey: event.target.value })} placeholder={snapshot.settings.api.promptOptimizer.apiKeySet ? "已保存，留空则不改" : "未填写"} /></Field>
        <h3 className="mb-2 text-sm font-semibold">MiniMax 语音</h3>
        <Field label="区域"><select className={fieldClass} value={minimax.region} onChange={(event) => setMinimax({ ...minimax, region: event.target.value as "cn" | "intl" })}><option value="cn">国内</option><option value="intl">国际</option></select></Field>
        <Field label="模型"><Input className={fieldClass} value={minimax.model} onChange={(event) => setMinimax({ ...minimax, model: event.target.value })} /></Field>
        <Field label="API Key"><Input className={fieldClass} type="password" value={minimax.apiKey} onChange={(event) => setMinimax({ ...minimax, apiKey: event.target.value })} placeholder={snapshot.settings.api.minimax.apiKeySet ? "已保存，留空则不改" : "未填写"} /></Field>
        <Button type="submit" variant="outline">保存语音与优化设置</Button>
        {status ? <Note>{status}</Note> : null}
    </form>;
}

export function TelaModelSettings() {
    const { snapshot, status, save, reload } = useTelaState();
    const [root, setRoot] = useState("");
    useEffect(() => { if (snapshot) setRoot(snapshot.settings.preferences.comfyRoot); }, [snapshot]);
    if (!snapshot) return <p className="text-sm">{status || "正在读取模型目录…"}</p>;
    const checkpoints = snapshot.models.folders.filter((folder) => ["checkpoints", "diffusion_models", "unet"].includes(folder.name)).flatMap((folder) => folder.files);
    return <Panel>
        <Note>扫描本机 ComfyUI 的模型目录。文件留在原地，预设按文件名或相近的 H3 权重对应。</Note>
        <Field label="ComfyUI 根目录"><Input className={fieldClass} value={root} onChange={(event) => setRoot(event.target.value)} placeholder="留空则自动探测" /></Field>
        <Button type="button" variant="outline" onClick={() => void save({ type: "models.scan", ...(root ? { comfyRoot: root } : {}) }).then(reload)}>扫描模型目录</Button>
        <p className="my-4 leading-[22px] text-(--channel-tertiary)">{snapshot.models.scannedAt ? `上次扫描 ${snapshot.models.scannedAt}` : "还没有扫描"} · {snapshot.models.selectedRoot || "未指定根目录"}</p>
        <ul className="mb-4 grid gap-1">{snapshot.models.folders.map((folder) => <li key={folder.name}>{folder.name} · {folder.files.length} 个文件</li>)}</ul>
        <ul className="mb-4 grid gap-1">{snapshot.presets.filter((item) => item.missing.length).map((item) => <li key={item.id}>{item.name} 缺 {item.missing.join("、")}{item.resolvedCheckpoint ? ` · 将使用 ${item.resolvedCheckpoint.split(/[/\\]/).pop()}` : ""}</li>)}</ul>
        <Field label="指定底模">
            <select className={fieldClass} value={snapshot.settings.preferences.checkpointPath} onChange={(event) => void save({ type: "settings.patch", section: "preferences", value: { checkpointPath: event.target.value } })}>
                <option value="">按预设自动对应</option>
                {checkpoints.map((file) => <option key={file.path ?? file.name} value={file.path ?? file.name}>{file.name}</option>)}
            </select>
        </Field>
        {status ? <Note>{status}</Note> : null}
    </Panel>;
}

export function TelaPreferenceSection() {
    const { snapshot, status, save } = useTelaState();
    const [preferences, setPreferences] = useState<Settings["preferences"] | null>(null);
    useEffect(() => { if (snapshot) setPreferences(snapshot.settings.preferences); }, [snapshot]);
    if (!preferences) return null;
    return <section className="mt-8 border-t border-(--channel-line) pt-6">
        <h3 className="mb-2 text-sm font-semibold">本地推理</h3>
        <form className="settings-network generation-workspace-controls max-w-[420px]" onSubmit={(event) => { event.preventDefault(); void save({ type: "settings.patch", section: "preferences", value: preferences }); }}>
            <Field label="模型目录"><Input className={fieldClass} value={preferences.modelDir} onChange={(event) => setPreferences({ ...preferences, modelDir: event.target.value })} /></Field>
            <Field label="同时播放视频上限"><Input className={fieldClass} type="number" min={1} max={3} value={preferences.maxSimultaneousVideos} onChange={(event) => setPreferences({ ...preferences, maxSimultaneousVideos: Number(event.target.value) })} /></Field>
            <Note>{canStartVideo(0, preferences.maxSimultaneousVideos) ? `播放器接入后，同时播放不超过 ${preferences.maxSimultaneousVideos} 路。默认生图张数和选中居中用上面的画布设置。` : "视频路数上限无效。"}</Note>
            <Button type="submit" variant="outline" className="mt-4">保存本地推理偏好</Button>
            {status ? <Note>{status}</Note> : null}
        </form>
    </section>;
}

export function TelaPromptTemplates() {
    const { snapshot, status, save } = useTelaState();
    const [templates, setTemplates] = useState<Settings["templates"]>([]);
    useEffect(() => { if (snapshot) setTemplates(snapshot.settings.templates.map((item) => ({ ...item }))); }, [snapshot]);
    if (!snapshot) return <p className="text-sm">{status || "正在读取提示词模板…"}</p>;
    return <form className="settings-network generation-workspace-controls max-w-[640px]" onSubmit={(event) => { event.preventDefault(); void save({ type: "settings.patch", section: "templates", value: templates }); }}>
        <Note>这里改的是本地推理用的提示词模板，和「提示词来源」里的素材库不是一回事。</Note>
        {templates.map((item, index) => <Field key={item.id} label={`${item.name}${item.customized ? " · 已改" : ""}`}><Textarea className="min-h-24" value={item.body} onChange={(event) => setTemplates(templates.map((current, currentIndex) => currentIndex === index ? { ...current, body: event.target.value } : current))} /></Field>)}
        <Button type="submit" variant="outline">保存提示词模板</Button>
        {status ? <Note>{status}</Note> : null}
    </form>;
}

export function TelaDeviceSettings() {
    const { snapshot, status } = useTelaState();
    if (!snapshot) return <p className="text-sm">{status || "正在读取设备…"}</p>;
    const device = snapshot.device;
    return <Panel>
        <p>{device.gpuName}</p>
        <p className="mt-2">显存 {device.vramUsedMb} / {device.vramTotalMb} MB · 内存 {device.ramUsedMb} / {device.ramTotalMb} MB · {device.temperatureC}°C</p>
        <ul className="mt-3 grid gap-1">{device.processes.map((item) => <li key={item.name}>{item.name} · {item.role}{item.resident ? " · 常驻" : ""}</li>)}</ul>
        <Note>释放显存在顶部设备条上，不在这里重复。</Note>
        {status ? <Note>{status}</Note> : null}
    </Panel>;
}

const EMOTIONS = [["neutral", "平静"], ["happy", "高兴"], ["sad", "难过"], ["angry", "生气"], ["fearful", "害怕"], ["disgusted", "厌恶"], ["surprised", "惊讶"]] as const;
const SPEEDS = [0.8, 1, 1.2, 1.5] as const;
const INTENSITY = [["default", "默认"], ["soft", "轻"], ["strong", "重"]] as const;
const INTERJECTIONS = [["", "无"], ["laughs", "笑"], ["sighs", "叹气"], ["gasps", "倒吸气"], ["coughs", "咳嗽"]] as const;

export function TelaPresetSettings() {
    const { snapshot, status, save } = useTelaState();
    const [selectedId, setSelectedId] = useState("");
    const [steps, setSteps] = useState(20);
    const [cfg, setCfg] = useState(1);
    const [loraA, setLoraA] = useState("");
    const [loraB, setLoraB] = useState("");
    if (!snapshot) return <p className="text-sm">{status || "正在读取预设…"}</p>;
    const selected = snapshot.presets.find((item) => item.id === (selectedId || snapshot.presets[0]?.id));
    const loras = snapshot.models.folders.find((folder) => folder.name === "loras")?.files ?? [];
    return <div className="settings-network generation-workspace-controls max-w-[640px] text-sm">
        <div className="mb-4 grid gap-2">
            {snapshot.presets.map((item) => <button key={item.id} type="button" className="rounded-md border px-3 py-2 text-left" style={{ borderColor: "var(--generation-border)", background: "var(--generation-control)" }} aria-pressed={selected?.id === item.id} onClick={() => { setSelectedId(item.id); setSteps(item.sampling.steps); setCfg(item.sampling.cfg); }}>
                <strong>{item.name}</strong>
                <span className="block text-(--channel-tertiary)">{item.quantization} · {item.sampling.steps} 步 / cfg {item.sampling.cfg}</span>
                <span className="block">{item.missing.length ? `缺模型 ${item.missing.join("、")}` : "模型齐全"}</span>
            </button>)}
        </div>
        {selected ? <form className="max-w-[420px]" onSubmit={(event) => { event.preventDefault(); void save({ type: "preset.update", presetId: selected.id, steps, cfg, loras: [loraA, loraB].filter(Boolean).map((name, index) => ({ name, strength: index === 0 ? 0.8 : 0.6 })) }); }}>
            <Note>{selected.baseModel} · VAE {selected.vae}</Note>
            <Field label="步数"><Input className={fieldClass} type="number" min={1} max={100} value={steps} disabled={selected.readOnly} onChange={(event) => setSteps(Number(event.target.value))} /></Field>
            <Field label="CFG"><Input className={fieldClass} type="number" min={0} max={30} step={0.1} value={cfg} disabled={selected.readOnly} onChange={(event) => setCfg(Number(event.target.value))} /></Field>
            <Field label="LoRA 1"><select className={fieldClass} value={loraA} disabled={selected.readOnly} onChange={(event) => setLoraA(event.target.value)}><option value="">不使用</option>{loras.map((item) => <option key={item.name} value={item.name}>{item.name}</option>)}</select></Field>
            <Field label="LoRA 2"><select className={fieldClass} value={loraB} disabled={selected.readOnly} onChange={(event) => setLoraB(event.target.value)}><option value="">不使用</option>{loras.map((item) => <option key={item.name} value={item.name}>{item.name}</option>)}</select></Field>
            <div className="flex flex-wrap gap-2 pb-2">
                <Button type="button" variant="outline" onClick={() => void save({ type: "preset.copy", presetId: selected.id })}>复制到我的</Button>
                <Button type="submit" variant="outline" disabled={selected.readOnly}>保存</Button>
                <Button type="button" variant="ghost" onClick={() => void save({ type: "canvas.undo" })}>撤销</Button>
            </div>
        </form> : null}
        {status ? <Note>{status}</Note> : null}
    </div>;
}

export function TelaVoiceSettings() {
    const { snapshot, status, save } = useTelaState();
    const [voiceId, setVoiceId] = useState("");
    const [line, setLine] = useState("你好，这是一句配音。");
    const [emotion, setEmotion] = useState<(typeof EMOTIONS)[number][0]>("neutral");
    const [speed, setSpeed] = useState<(typeof SPEEDS)[number]>(1);
    const [intensity, setIntensity] = useState<(typeof INTENSITY)[number][0]>("default");
    const [interjection, setInterjection] = useState("");
    const [pauseSeconds, setPauseSeconds] = useState("");
    if (!snapshot) return <p className="text-sm">{status || "正在读取音色…"}</p>;
    const current = voiceId || snapshot.voices[0]?.id || "";
    return <form className="settings-network generation-workspace-controls max-w-[420px] pb-2 text-sm" onSubmit={(event) => {
        event.preventDefault();
        void save({
            type: "audio.dub",
            voiceId: current,
            text: line,
            emotion,
            speed,
            intensity,
            ...(interjection ? { interjection: interjection as "laughs" | "sighs" | "gasps" | "coughs" } : {}),
            ...(pauseSeconds ? { pauseSeconds: Number(pauseSeconds) } : {}),
        });
    }}>
        <ul className="mb-4 grid gap-1 leading-[22px]">{snapshot.voices.map((voice) => <li key={voice.id}>{voice.name} · {voice.tags.join(" / ")} · {voice.description}</li>)}</ul>
        <Field label="音色"><select className={fieldClass} value={current} onChange={(event) => setVoiceId(event.target.value)}>{snapshot.voices.map((voice) => <option key={voice.id} value={voice.id}>{voice.name}</option>)}</select></Field>
        <Field label="台词"><Textarea value={line} onChange={(event) => setLine(event.target.value)} /></Field>
        <Field label="语气"><select className={fieldClass} value={emotion} onChange={(event) => setEmotion(event.target.value as (typeof EMOTIONS)[number][0])}>{EMOTIONS.map(([value, label]) => <option key={value} value={value}>{label}</option>)}</select></Field>
        <Field label="语速"><select className={fieldClass} value={String(speed)} onChange={(event) => setSpeed(Number(event.target.value) as (typeof SPEEDS)[number])}>{SPEEDS.map((value) => <option key={value} value={value}>{value}×</option>)}</select></Field>
        <Field label="力度"><select className={fieldClass} value={intensity} onChange={(event) => setIntensity(event.target.value as (typeof INTENSITY)[number][0])}>{INTENSITY.map(([value, label]) => <option key={value} value={value}>{label}</option>)}</select></Field>
        <Field label="语气词"><select className={fieldClass} value={interjection} onChange={(event) => setInterjection(event.target.value)}>{INTERJECTIONS.map(([value, label]) => <option key={label} value={value}>{label}</option>)}</select></Field>
        <Field label="停顿秒数"><Input className={fieldClass} value={pauseSeconds} onChange={(event) => setPauseSeconds(event.target.value)} placeholder="0.01–99.99，可空" /></Field>
        <Button type="submit" variant="outline">合成</Button>
        {snapshot.takes[0] ? <p className="mt-3">最近一句：{snapshot.takes[0].line}</p> : null}
        {status ? <Note>{status}</Note> : null}
    </form>;
}

export function TelaHelpSettings() {
    const { snapshot, status, save } = useTelaState();
    if (!snapshot) return <p className="text-sm">{status || "正在读取版本…"}</p>;
    return <div className="settings-network generation-workspace-controls max-w-[640px] text-sm leading-[22px]">
        <p>画布程序版本沿用上游。这一层骨架的版本是 {snapshot.version.current}。{snapshot.version.note}</p>
        <Button type="button" variant="outline" className="my-4" onClick={() => void save({ type: "version.check" })}>检查更新</Button>
        <p>创建、连线、缩放、平移、框选、成组和节点工具来自上游无限画布。</p>
        <p className="mt-2">顶部只有设备条。预设、音色和帮助在这个设置窗口里。采样预览和停止在正在生成的画布节点上。</p>
        <p className="mt-2">命令目录：<code>GET /api/commands/catalog</code></p>
        {status ? <Note>{status}</Note> : null}
    </div>;
}
