import { useEffect, useRef, useState, type CSSProperties } from "react";
import { fetchState, postCommand } from "../client/http.ts";
import type { TelaAction } from "../commands/schema.ts";
import type { PublicPreset, PublicState, Settings } from "../contract/types.ts";
import { canStartVideo } from "./media-budget.ts";

type Panel = "settings" | "help" | "presets" | "voices" | null;
type Tab = "api" | "models" | "preferences" | "prompts" | "device";

const TABS: Array<{ id: Tab; label: string }> = [
    { id: "api", label: "API 服务" },
    { id: "models", label: "模型下载" },
    { id: "preferences", label: "偏好设置" },
    { id: "prompts", label: "提示词" },
    { id: "device", label: "设备性能" },
];

const EMOTIONS = [
    ["auto", "自动"],
    ["happy", "高兴"],
    ["sad", "悲伤"],
    ["angry", "愤怒"],
    ["fearful", "害怕"],
    ["disgusted", "厌恶"],
    ["surprised", "惊讶"],
    ["neutral", "中性"],
] as const;

const SPEEDS = [0.8, 1, 1.2, 1.5] as const;
const INTENSITY = [["default", "默认"], ["strong", "强硬"], ["soft", "轻柔"]] as const;
const INTERJECTIONS = [["", "不插入"], ["laughs", "(laughs)"], ["sighs", "(sighs)"], ["gasps", "(gasps)"], ["coughs", "(coughs)"]] as const;

export function TelaShell() {
    const [snapshot, setSnapshot] = useState<PublicState | null>(null);
    const [offline, setOffline] = useState(false);
    const [panel, setPanel] = useState<Panel>(null);
    const [tab, setTab] = useState<Tab>("api");
    const [status, setStatus] = useState("");
    const [selectedId, setSelectedId] = useState<string | null>(null);
    const [steps, setSteps] = useState(8);
    const [cfg, setCfg] = useState(1);
    const [loraA, setLoraA] = useState("");
    const [loraB, setLoraB] = useState("");
    const [preferences, setPreferences] = useState<Settings["preferences"] | null>(null);
    const [optimizer, setOptimizer] = useState({ baseUrl: "", model: "", apiKey: "" });
    const [minimax, setMinimax] = useState({ region: "cn" as "cn" | "intl", model: "speech-2.8-hd", apiKey: "" });
    const [templates, setTemplates] = useState<Settings["templates"]>([]);
    const [voiceId, setVoiceId] = useState("voice-narrator");
    const [line, setLine] = useState("今天的光线很安静。");
    const [emotion, setEmotion] = useState<(typeof EMOTIONS)[number][0]>("auto");
    const [speed, setSpeed] = useState<(typeof SPEEDS)[number]>(1);
    const [intensity, setIntensity] = useState<(typeof INTENSITY)[number][0]>("default");
    const [interjection, setInterjection] = useState("");
    const [pauseSeconds, setPauseSeconds] = useState("");
    const dockRef = useRef<HTMLDivElement>(null);
    const [dockHeight, setDockHeight] = useState(64);

    useEffect(() => {
        let stop = false;
        const tick = async () => {
            try {
                const next = await fetchState();
                if (stop) return;
                setSnapshot(next);
                setOffline(false);
            } catch {
                if (!stop) setOffline(true);
            }
        };
        void tick();
        const timer = window.setInterval(tick, snapshot?.gate.holder ? 400 : 1500);
        return () => {
            stop = true;
            window.clearInterval(timer);
        };
    }, [snapshot?.gate.holder]);

    useEffect(() => {
        const node = dockRef.current;
        if (!node || typeof ResizeObserver === "undefined") return;
        const sync = () => setDockHeight(Math.ceil(node.getBoundingClientRect().height));
        sync();
        const observer = new ResizeObserver(sync);
        observer.observe(node);
        return () => observer.disconnect();
    }, []);

    useEffect(() => {
        if (!panel) return;
        const onKey = (event: KeyboardEvent) => {
            if (event.key === "Escape") setPanel(null);
        };
        window.addEventListener("keydown", onKey);
        return () => window.removeEventListener("keydown", onKey);
    }, [panel]);

    const selected = snapshot?.presets.find((item) => item.id === selectedId) ?? snapshot?.presets[0] ?? null;
    const selectedSignature = selected ? `${selected.id}|${selected.sampling.steps}|${selected.sampling.cfg}|${selected.loras.map((item) => item.name).join(",")}` : "";
    useEffect(() => {
        if (!selected) return;
        setSteps(selected.sampling.steps);
        setCfg(selected.sampling.cfg);
        setLoraA(selected.loras[0]?.name ?? "");
        setLoraB(selected.loras[1]?.name ?? "");
    }, [selectedSignature]);

    async function run(action: TelaAction) {
        setStatus("正在提交…");
        try {
            const result = await postCommand(action);
            if (!result.ok) {
                setStatus(result.error.message);
                return;
            }
            setStatus("");
            setSnapshot(await fetchState());
        } catch {
            setOffline(true);
            setStatus("网关未连接");
        }
    }

    function openSettings() {
        if (snapshot) {
            setPreferences(snapshot.settings.preferences);
            setOptimizer({ baseUrl: snapshot.settings.api.promptOptimizer.baseUrl, model: snapshot.settings.api.promptOptimizer.model, apiKey: "" });
            setMinimax({ region: snapshot.settings.api.minimax.region, model: snapshot.settings.api.minimax.model, apiKey: "" });
            setTemplates(snapshot.settings.templates.map((item) => ({ ...item })));
        }
        setPanel("settings");
    }

    const device = snapshot?.device;
    const latestJob = snapshot?.jobs[0] ?? null;
    const active = latestJob?.status === "running" ? latestJob : null;
    const latestFrame = latestJob?.frames.at(-1) ?? null;
    const loras = snapshot?.models.folders.find((folder) => folder.name === "loras")?.files ?? [];
    const videoBudget = preferences?.maxSimultaneousVideos ?? snapshot?.settings.preferences.maxSimultaneousVideos ?? 2;

    return (
        <div className="tela-root" style={{ "--tela-dock": `${dockHeight}px` } as CSSProperties}>
            <style>{css}</style>
            <div className="tela-dock" ref={dockRef} role="region" aria-label="设备监控">
                <div className="tela-metrics">
                    <span>{offline ? "网关未连接" : device ? `显存 ${device.vramUsedMb}/${device.vramTotalMb} MB` : "正在读取设备…"}</span>
                    {device ? <span>内存 {device.ramUsedMb}/{device.ramTotalMb} MB</span> : null}
                    {device ? <span>{device.temperatureC}°C</span> : null}
                    {snapshot?.gate.holder ? <span>任务占用中</span> : <span>闸门空闲</span>}
                </div>
                <div className="tela-actions">
                    <button type="button" onClick={() => void run({ type: "device.releaseVram" })}>释放显存</button>
                    <button type="button" onClick={() => setPanel("help")}>帮助</button>
                    <button type="button" onClick={openSettings}>设置</button>
                    <button type="button" onClick={() => setPanel("presets")}>预设</button>
                    <button type="button" onClick={() => setPanel("voices")}>音色</button>
                    {active ? <button type="button" onClick={() => void run({ type: "generation.stop", jobId: active.id })}>停止</button> : null}
                    {latestFrame ? <img className="tela-frame" alt={`采样预览第 ${latestFrame.step} 步，共 ${latestFrame.totalSteps} 步`} src={latestFrame.imageUrl} /> : null}
                </div>
                {status ? <p className="tela-status" role="status">{status}</p> : null}
            </div>
            {panel && snapshot ? <button type="button" className="tela-backdrop" aria-label="关闭面板" onClick={() => setPanel(null)} /> : null}
            {panel && snapshot ? (
                <section className="tela-panel" role="dialog" aria-modal="true" aria-label={panelTitle(panel)}>
                    <header>
                        <h2>{panelTitle(panel)}</h2>
                        <button type="button" onClick={() => setPanel(null)}>关闭</button>
                    </header>
                    {panel === "settings" ? (
                        <div className="tela-settings">
                            <div className="tela-tabs" role="tablist">
                                {TABS.map((item) => <button key={item.id} type="button" role="tab" aria-selected={tab === item.id} onClick={() => setTab(item.id)}>{item.label}</button>)}
                            </div>
                            {tab === "api" ? (
                                <form onSubmit={(event) => { event.preventDefault(); void run({ type: "settings.patch", section: "api", value: { promptOptimizer: optimizer, minimax } }); }}>
                                    <h3>提示词优化</h3>
                                    <label>接口地址<input value={optimizer.baseUrl} onChange={(event) => setOptimizer({ ...optimizer, baseUrl: event.target.value })} placeholder="OpenAI 兼容 Base URL" /></label>
                                    <label>模型<input value={optimizer.model} onChange={(event) => setOptimizer({ ...optimizer, model: event.target.value })} /></label>
                                    <label>API Key<input value={optimizer.apiKey} onChange={(event) => setOptimizer({ ...optimizer, apiKey: event.target.value })} placeholder={snapshot.settings.api.promptOptimizer.apiKeySet ? "已保存，留空则不改" : "未填写"} type="password" /></label>
                                    <h3>MiniMax 语音</h3>
                                    <label>区域<select value={minimax.region} onChange={(event) => setMinimax({ ...minimax, region: event.target.value as "cn" | "intl" })}><option value="cn">国内</option><option value="intl">国际</option></select></label>
                                    <label>模型<input value={minimax.model} onChange={(event) => setMinimax({ ...minimax, model: event.target.value })} /></label>
                                    <label>API Key<input value={minimax.apiKey} onChange={(event) => setMinimax({ ...minimax, apiKey: event.target.value })} placeholder={snapshot.settings.api.minimax.apiKeySet ? "已保存，留空则不改" : "未填写"} type="password" /></label>
                                    <button type="submit">保存语音与优化设置</button>
                                </form>
                            ) : null}
                            {tab === "models" ? (
                                <div>
                                    <p>扫描本机 ComfyUI 的模型目录，并按文件名对照预设。mock 不读取磁盘。</p>
                                    <button type="button" onClick={() => void run({ type: "models.scan", ...(preferences?.comfyRoot ? { comfyRoot: preferences.comfyRoot } : {}) })}>扫描模型目录</button>
                                    <p>{snapshot.models.scannedAt ? `上次扫描 ${snapshot.models.scannedAt}` : "还没有扫描"} · {snapshot.models.selectedRoot || "未指定根目录"}</p>
                                    <ul>
                                        {snapshot.models.folders.map((folder) => <li key={folder.name}>{folder.name} · {folder.files.length} 个文件</li>)}
                                    </ul>
                                    <ul>
                                        {snapshot.presets.filter((item) => item.missing.length).map((item) => <li key={item.id}>{item.name} 缺 {item.missing.join("、")}</li>)}
                                    </ul>
                                </div>
                            ) : null}
                            {tab === "preferences" && preferences ? (
                                <form onSubmit={(event) => { event.preventDefault(); void run({ type: "settings.patch", section: "preferences", value: preferences }); }}>
                                    <label>模型目录<input value={preferences.modelDir} onChange={(event) => setPreferences({ ...preferences, modelDir: event.target.value })} /></label>
                                    <label>ComfyUI 根目录<input value={preferences.comfyRoot} onChange={(event) => setPreferences({ ...preferences, comfyRoot: event.target.value })} placeholder="留空则使用自动探测列表" /></label>
                                    <label>默认生图张数<input type="number" min={1} max={15} value={preferences.defaultImageCount} onChange={(event) => setPreferences({ ...preferences, defaultImageCount: Number(event.target.value) })} /></label>
                                    <label className="tela-check"><input type="checkbox" checked={preferences.centerOnSelect} onChange={(event) => setPreferences({ ...preferences, centerOnSelect: event.target.checked })} />选中后自动居中</label>
                                    <label>同时播放视频上限<input type="number" min={1} max={3} value={preferences.maxSimultaneousVideos} onChange={(event) => setPreferences({ ...preferences, maxSimultaneousVideos: Number(event.target.value) })} /></label>
                                    <p>{canStartVideo(0, videoBudget) ? `播放器接入后，同时播放不超过 ${videoBudget} 路。` : "视频路数上限无效。"}</p>
                                    <button type="submit">保存偏好</button>
                                </form>
                            ) : null}
                            {tab === "prompts" ? (
                                <form onSubmit={(event) => { event.preventDefault(); void run({ type: "settings.patch", section: "templates", value: templates }); }}>
                                    {templates.map((item, index) => (
                                        <label key={item.id}>{item.name}{item.customized ? " · 已改" : ""}
                                            <textarea value={item.body} onChange={(event) => setTemplates(templates.map((current, currentIndex) => currentIndex === index ? { ...current, body: event.target.value } : current))} />
                                        </label>
                                    ))}
                                    <button type="submit">保存提示词模板</button>
                                </form>
                            ) : null}
                            {tab === "device" && device ? (
                                <div>
                                    <p>{device.gpuName}</p>
                                    <p>显存 {device.vramUsedMb} / {device.vramTotalMb} MB · 内存 {device.ramUsedMb} / {device.ramTotalMb} MB · {device.temperatureC}°C</p>
                                    <ul>{device.processes.map((item) => <li key={item.name}>{item.name} · {item.role}{item.resident ? " · 常驻" : ""}</li>)}</ul>
                                    <button type="button" onClick={() => void run({ type: "device.releaseVram" })}>释放显存</button>
                                </div>
                            ) : null}
                        </div>
                    ) : null}
                    {panel === "presets" ? (
                        <div className="tela-presets">
                            <div className="tela-preset-list">
                                {snapshot.presets.map((item) => (
                                    <button key={item.id} type="button" aria-pressed={selected?.id === item.id} onClick={() => setSelectedId(item.id)}>
                                        <strong>{item.name}</strong>
                                        <span>{tierLabel(item)} · {item.quantization} · {item.sampling.steps} 步 / cfg {item.sampling.cfg}</span>
                                        {item.missing.length ? <em>缺模型 {item.missing.join("、")}</em> : <em>模型齐全</em>}
                                    </button>
                                ))}
                            </div>
                            {selected ? (
                                <form onSubmit={(event) => {
                                    event.preventDefault();
                                    const loras = [loraA, loraB].filter(Boolean).map((name, index) => ({ name, strength: index === 0 ? 0.8 : 0.6 }));
                                    void run({ type: "preset.update", presetId: selected.id, steps, cfg, loras });
                                }}>
                                    <p>{selected.baseModel} · VAE {selected.vae}</p>
                                    <label>步数<input type="number" min={1} max={100} value={steps} disabled={selected.readOnly} onChange={(event) => setSteps(Number(event.target.value))} /></label>
                                    <label>CFG<input type="number" min={0} max={30} step={0.1} value={cfg} disabled={selected.readOnly} onChange={(event) => setCfg(Number(event.target.value))} /></label>
                                    <label>LoRA 1<select value={loraA} disabled={selected.readOnly} onChange={(event) => setLoraA(event.target.value)}><option value="">不使用</option>{loras.map((item) => <option key={item.name} value={item.name}>{item.name}</option>)}</select></label>
                                    <label>LoRA 2<select value={loraB} disabled={selected.readOnly} onChange={(event) => setLoraB(event.target.value)}><option value="">不使用</option>{loras.map((item) => <option key={item.name} value={item.name}>{item.name}</option>)}</select></label>
                                    <div className="tela-actions">
                                        <button type="button" onClick={() => void run({ type: "preset.copy", presetId: selected.id })}>复制到我的</button>
                                        <button type="submit" disabled={selected.readOnly}>保存步数和 LoRA</button>
                                        <button type="button" onClick={() => void run({ type: "canvas.undo" })}>撤销</button>
                                        <button type="button" onClick={() => void run({ type: "generation.start", kind: selected.task === "edit" ? "image.edit" : selected.task === "ref2va" ? "video.ref2va" : selected.task === "t2v" ? "video.t2v" : "image.t2i", presetId: selected.id, prompt: "窗边的猫，柔和日光" })}>试生成</button>
                                    </div>
                                </form>
                            ) : null}
                        </div>
                    ) : null}
                    {panel === "voices" ? (
                        <form onSubmit={(event) => {
                            event.preventDefault();
                            void run({
                                type: "audio.dub",
                                voiceId,
                                text: line,
                                emotion,
                                speed,
                                intensity,
                                ...(interjection ? { interjection: interjection as "laughs" | "sighs" | "gasps" | "coughs" } : {}),
                                ...(pauseSeconds ? { pauseSeconds: Number(pauseSeconds) } : {}),
                            });
                        }}>
                            <ul>{snapshot.voices.map((voice) => <li key={voice.id}>{voice.name} · {voice.tags.join(" / ")} · {voice.description}</li>)}</ul>
                            <label>音色<select value={voiceId} onChange={(event) => setVoiceId(event.target.value)}>{snapshot.voices.map((voice) => <option key={voice.id} value={voice.id}>{voice.name}</option>)}</select></label>
                            <label>台词<textarea value={line} onChange={(event) => setLine(event.target.value)} /></label>
                            <label>语气<select value={emotion} onChange={(event) => setEmotion(event.target.value as (typeof EMOTIONS)[number][0])}>{EMOTIONS.map(([value, label]) => <option key={value} value={value}>{label}</option>)}</select></label>
                            <label>语速<select value={String(speed)} onChange={(event) => setSpeed(Number(event.target.value) as (typeof SPEEDS)[number])}>{SPEEDS.map((value) => <option key={value} value={value}>{value}×</option>)}</select></label>
                            <label>力度<select value={intensity} onChange={(event) => setIntensity(event.target.value as (typeof INTENSITY)[number][0])}>{INTENSITY.map(([value, label]) => <option key={value} value={value}>{label}</option>)}</select></label>
                            <label>语气词<select value={interjection} onChange={(event) => setInterjection(event.target.value)}>{INTERJECTIONS.map(([value, label]) => <option key={label} value={value}>{label}</option>)}</select></label>
                            <label>停顿秒数<input value={pauseSeconds} onChange={(event) => setPauseSeconds(event.target.value)} placeholder="0.01–99.99，可空" /></label>
                            <button type="submit">合成</button>
                            {snapshot.takes[0] ? <p>最近一句：{snapshot.takes[0].line}</p> : null}
                            <p>公开文档点名了 4 个语气词，并说明一共 19 种。其余条目等官方清单补全。</p>
                        </form>
                    ) : null}
                    {panel === "help" ? (
                        <div>
                            <p>画布程序版本沿用上游。这一层骨架的版本是 {snapshot.version.current}。{snapshot.version.note}</p>
                            <button type="button" onClick={() => void run({ type: "version.check" })}>检查更新</button>
                            <p>画布上的创建、连线、缩放、平移、框选、成组和节点工具来自上游无限画布，这里不另做一套。</p>
                            <p>这层壳对接本地推理：设备、预设、设置、音色和采样预览走同一条命令接口。网关没启动时，开发服务器使用 mock。</p>
                            <p>命令目录：<code>GET /api/commands/catalog</code></p>
                        </div>
                    ) : null}
                </section>
            ) : null}
        </div>
    );
}

function panelTitle(panel: Exclude<Panel, null>) {
    if (panel === "settings") return "设置";
    if (panel === "presets") return "预设";
    if (panel === "voices") return "音色";
    return "使用帮助";
}

function tierLabel(preset: PublicPreset) {
    if (preset.tier === "builtin") return "内置";
    if (preset.tier === "bundled") return "随包";
    return "我的";
}

const css = `
.tela-root { position: fixed; inset: 0; z-index: 40; pointer-events: none; font: 14px/1.45 "PingFang SC", "Microsoft YaHei", sans-serif; color: #e8eef8; }
.tela-dock, .tela-panel, .tela-backdrop { pointer-events: auto; }
.tela-dock { position: fixed; z-index: 4; top: 8px; left: 50%; transform: translateX(-50%); width: max-content; max-width: calc(100% - 16px); display: flex; flex-wrap: nowrap; align-items: center; gap: 8px; padding: 4px; border-radius: 16px; background: rgba(16, 22, 32, .92); border: 1px solid #2c384c; box-shadow: 0 10px 30px rgba(0,0,0,.28); }
.tela-metrics, .tela-actions, .tela-tabs { display: flex; flex-wrap: wrap; gap: 8px; align-items: center; }
.tela-metrics, .tela-actions { flex-wrap: nowrap; }
.tela-root button, .tela-root input, .tela-root select, .tela-root textarea { min-height: 44px; border-radius: 10px; border: 1px solid #3a4860; background: #1b2433; color: inherit; padding: 8px 12px; touch-action: manipulation; }
.tela-root button { cursor: pointer; }
.tela-root button[aria-selected="true"], .tela-root button[aria-pressed="true"] { border-color: #8eb4ff; }
.tela-status { margin: 0; color: #f0c674; flex: 1 0 100%; }
.tela-frame { width: 44px; height: 44px; object-fit: cover; border-radius: 8px; background: #101620; flex: none; }
.tela-backdrop { position: fixed; z-index: 1; inset: 0; border: 0; background: rgba(5, 8, 14, .45); }
.tela-panel { position: fixed; z-index: 2; top: 84px; right: 12px; width: min(460px, calc(100% - 24px)); max-height: calc(100% - 100px); overflow: auto; padding: 16px; border-radius: 16px; background: #121924; border: 1px solid #2c384c; }
.tela-panel header, .tela-panel .tela-actions { position: sticky; background: #121924; }
.tela-panel header { top: 0; display: flex; justify-content: space-between; align-items: center; gap: 12px; z-index: 1; }
.tela-panel .tela-actions { bottom: 0; padding-top: 8px; }
.tela-panel h2, .tela-panel h3, .tela-panel p { margin: 0 0 8px; }
.tela-panel form, .tela-settings, .tela-presets { display: grid; gap: 10px; }
.tela-panel label { display: grid; gap: 4px; }
.tela-check { grid-template-columns: auto 1fr; align-items: center; }
.tela-preset-list { display: grid; gap: 8px; }
.tela-preset-list button { display: grid; text-align: left; }
.tela-preset-list em { font-style: normal; color: #f0c674; }
.tela-panel textarea { min-height: 88px; resize: vertical; }
@media (max-width: 760px) {
  .tela-dock { top: auto; bottom: 0; left: 0; right: 0; transform: none; width: auto; flex-wrap: wrap; border-radius: 16px 16px 0 0; }
  .tela-metrics, .tela-actions { flex-wrap: wrap; }
  .tela-panel { top: 8px; right: 0; bottom: calc(var(--tela-dock, 120px) + 8px); left: 0; width: auto; max-height: none; border-radius: 16px 16px 0 0; }
}
`;
