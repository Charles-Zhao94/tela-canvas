import { useEffect, useRef, useState, type PointerEvent as ReactPointerEvent } from "react";
import { fetchState, postCommand } from "../client/http.ts";
import type { DeviceStatus } from "../contract/types.ts";

const PLACE_KEY = "tela-device-bar";

export function TelaShell() {
    const [device, setDevice] = useState<DeviceStatus | null>(null);
    const [offline, setOffline] = useState(false);
    const [collapsed, setCollapsed] = useState(false);
    const [place, setPlace] = useState<{ x: number; y: number } | null>(null);
    const drag = useRef<{ dx: number; dy: number } | null>(null);
    const barRef = useRef<HTMLDivElement>(null);

    useEffect(() => {
        try {
            const saved = localStorage.getItem(PLACE_KEY);
            if (saved) setPlace(JSON.parse(saved) as { x: number; y: number });
            setCollapsed(localStorage.getItem("tela-device-bar-collapsed") === "1");
        } catch { /* 读不到位置时用默认居中 */ }
    }, []);

    useEffect(() => {
        let stop = false;
        const tick = async () => {
            try {
                const state = await fetchState();
                if (!stop) { setDevice(state.device); setOffline(false); }
            } catch {
                if (!stop) setOffline(true);
            }
        };
        void tick();
        const timer = window.setInterval(tick, 1500);
        return () => { stop = true; window.clearInterval(timer); };
    }, []);

    function onGripDown(event: ReactPointerEvent<HTMLButtonElement>) {
        const bar = barRef.current;
        if (!bar) return;
        const rect = bar.getBoundingClientRect();
        drag.current = { dx: event.clientX - rect.left, dy: event.clientY - rect.top };
        event.currentTarget.setPointerCapture(event.pointerId);
    }

    function onGripMove(event: ReactPointerEvent<HTMLButtonElement>) {
        if (!drag.current) return;
        const x = Math.max(8, event.clientX - drag.current.dx);
        const y = Math.max(8, event.clientY - drag.current.dy);
        setPlace({ x, y });
    }

    function onGripUp(event: ReactPointerEvent<HTMLButtonElement>) {
        if (!drag.current) return;
        drag.current = null;
        event.currentTarget.releasePointerCapture(event.pointerId);
        setPlace((current) => {
            if (current) localStorage.setItem(PLACE_KEY, JSON.stringify(current));
            return current;
        });
    }

    function toggle() {
        setCollapsed((value) => {
            localStorage.setItem("tela-device-bar-collapsed", value ? "0" : "1");
            return !value;
        });
    }

    const cpu = device?.cpuPercent ?? 0;
    const gpu = device?.gpuPercent ?? 0;
    const style = place ? { left: place.x, top: place.y, transform: "none" } : undefined;

    return (
        <div className={`tela-bar${collapsed ? " is-collapsed" : ""}`} ref={barRef} style={style} role="region" aria-label="设备监控">
            <style>{css}</style>
            <button type="button" className="tela-grip" aria-label="拖动设备条" onPointerDown={onGripDown} onPointerMove={onGripMove} onPointerUp={onGripUp}>
                {Array.from({ length: 6 }, (_, index) => <i key={index} />)}
            </button>
            {collapsed ? null : <>
                <Meter label="CPU" percent={cpu} text={offline ? "—" : `${Math.round(cpu)}%`} />
                <Meter label="内存" percent={ratio(device?.ramUsedMb, device?.ramTotalMb)} text={offline || !device ? "—" : pair(device.ramUsedMb, device.ramTotalMb, "G")} />
                <Meter label="GPU" percent={gpu} text={offline ? "—" : `${Math.round(gpu)}%`} />
                <span className="tela-item">显存<i className={`tela-dot${gpu > 0 || (device?.vramUsedMb ?? 0) > 0 ? " is-on" : ""}`} />{offline || !device ? "—" : pair(device.vramUsedMb, device.vramTotalMb, "GB")}</span>
                <span className="tela-item">{offline || !device ? "—" : `${Math.round(device.temperatureC)}°C`}</span>
                <button type="button" className="tela-release" onClick={() => void postCommand({ type: "device.releaseVram" })}>
                    <ChipIcon />释放
                </button>
            </>}
            <button type="button" className="tela-collapse" aria-label={collapsed ? "展开设备条" : "收起设备条"} onClick={toggle}>
                <svg viewBox="0 0 12 12" aria-hidden="true"><path d={collapsed ? "M2 4.5 6 8l4-3.5" : "M2 7.5 6 4l4 3.5"} /></svg>
            </button>
        </div>
    );
}

function Meter({ label, percent, text }: { label: string; percent: number; text: string }) {
    const width = Math.max(0, Math.min(100, percent));
    return <span className="tela-item">{label}<span className="tela-track"><span style={{ width: `${width}%` }} /></span>{text}</span>;
}

function pair(used: number, total: number, unit: "G" | "GB") {
    const scale = unit === "GB" ? 1024 : 1024;
    return `${(used / scale).toFixed(1)}${unit}/${(total / scale).toFixed(1)}${unit}`;
}

function ratio(used?: number, total?: number) {
    if (!used || !total) return 0;
    return used / total * 100;
}

function ChipIcon() {
    return <svg className="tela-chip" viewBox="0 0 16 16" aria-hidden="true"><rect x="4" y="4" width="8" height="8" rx="1.5" /><path d="M6 1.5v2.5M10 1.5v2.5M6 12v2.5M10 12v2.5M1.5 6h2.5M1.5 10h2.5M12 6h2.5M12 10h2.5" /></svg>;
}

const css = `
.tela-bar { position: fixed; z-index: 45; top: 14px; left: 50%; transform: translateX(-50%); display: flex; align-items: center; gap: 10px; height: 36px; padding: 0 8px 0 10px; border-radius: 18px; border: 1px solid var(--canvas-toolbar-border, #d6d3ca); background: var(--canvas-toolbar-panel, rgba(251,250,247,.96)); color: var(--canvas-node-text, #292524); font: 12px/1 inherit; box-shadow: 0 10px 30px rgba(28,25,23,.10); pointer-events: auto; user-select: none; }
.dark .tela-bar { border-color: var(--canvas-toolbar-border, #44403c); background: var(--canvas-toolbar-panel, rgba(31,29,26,.96)); color: var(--canvas-node-text, #f5f5f4); box-shadow: 0 10px 30px rgba(0,0,0,.28); }
.tela-bar.is-collapsed { padding-right: 8px; gap: 6px; }
.tela-grip { display: grid; grid-template-columns: repeat(2, 3px); gap: 2px; width: 14px; height: 22px; padding: 0; border: 0; background: transparent; cursor: grab; align-content: center; color: var(--canvas-node-muted, #78716c); }
.tela-grip i { width: 3px; height: 3px; border-radius: 50%; background: currentColor; }
.tela-item { display: inline-flex; align-items: center; gap: 6px; color: var(--canvas-toolbar-item, #57534e); white-space: nowrap; }
.dark .tela-item { color: var(--canvas-toolbar-item, #d6d3d1); }
.tela-track { width: 36px; height: 4px; border-radius: 2px; background: color-mix(in srgb, currentColor 22%, transparent); overflow: hidden; }
.tela-track > span { display: block; height: 100%; background: var(--workbench-message-success, #52c41a); }
.tela-dot { width: 6px; height: 6px; border-radius: 50%; background: color-mix(in srgb, currentColor 35%, transparent); }
.tela-dot.is-on { background: var(--workbench-message-success, #52c41a); }
.tela-release { display: inline-flex; align-items: center; gap: 4px; height: 26px; padding: 0 10px 0 8px; border-radius: 13px; border: 1px solid var(--canvas-toolbar-border, #d6d3ca); background: var(--canvas-toolbar-activeBg, #e7e5df); color: var(--canvas-toolbar-activeText, #292524); font: inherit; cursor: pointer; }
.dark .tela-release { border-color: var(--canvas-toolbar-border, #44403c); background: var(--canvas-toolbar-activeBg, #3a3631); color: var(--canvas-toolbar-activeText, #f5f5f4); }
.tela-release:hover { filter: brightness(0.97); }
.dark .tela-release:hover { filter: brightness(1.08); }
.tela-chip { width: 14px; height: 14px; fill: none; stroke: currentColor; stroke-width: 1.2; }
.tela-collapse { display: grid; place-items: center; width: 22px; height: 22px; padding: 0; border: 0; background: transparent; color: var(--canvas-node-muted, #78716c); cursor: pointer; }
.dark .tela-collapse { color: var(--canvas-node-muted, #d6d3d1); }
.tela-collapse svg { width: 12px; height: 12px; fill: none; stroke: currentColor; stroke-width: 1.4; stroke-linecap: round; stroke-linejoin: round; }
`;
