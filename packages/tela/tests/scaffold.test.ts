import assert from "node:assert/strict";
import { test } from "node:test";
import { actionTypes, publicCatalog } from "../src/commands/catalog.ts";
import { toUpstreamCall } from "../src/commands/upstream.ts";
import { COMFY_MODEL_FOLDERS } from "../src/contract/comfy.ts";
import { createGateway } from "../src/mock/gateway.ts";
import { route } from "../src/mock/http.ts";
import { canStartVideo } from "../src/ui/media-budget.ts";

test("动作目录和校验模式一致，并指向上游命令", () => {
    const types = actionTypes();
    assert.equal(new Set(types).size, types.length);
    const catalog = publicCatalog();
    assert.deepEqual(catalog.actions.map((item) => item.type), types);
    assert.equal(catalog.actions.find((item) => item.type === "canvas.connect")?.mcpTool, "canvas_apply_ops");
    assert.equal(catalog.actions.find((item) => item.type === "canvas.undo")?.upstreamCommand, "builtin:canvas-undo");
    assert.equal(catalog.transport.command, "POST /api/commands");
});

test("随包预设使用「官方 · 」前缀，缺模型会标出来", () => {
    const gateway = createGateway();
    const state = gateway.publicState();
    const bundled = state.presets.filter((item) => item.tier === "bundled");
    assert.ok(bundled.every((item) => item.name.startsWith("官方 · ") && item.readOnly));
    const missing = state.presets.find((item) => item.id === "official-ref2va");
    assert.deepEqual(missing?.missing, ["h3-ref-int8.safetensors"]);
    assert.deepEqual(state.presets.find((item) => item.id === "official-fasth3")?.missing, []);
});

test("画布动作可撤销重做，组不能作为连线目标", async () => {
    const gateway = createGateway();
    const created = await gateway.command({ source: "http", action: { type: "canvas.createNode", nodeType: "image", title: "参考", x: 10, y: 20 } });
    assert.equal(created.ok, true);
    if (!created.ok) return;
    const node = created.result as { node: { id: string; x: number } };
    const moved = await gateway.command({ source: "agent", action: { type: "canvas.moveNodes", items: [{ id: node.node.id, x: 80 }] } });
    assert.equal(moved.ok, true);
    await gateway.command({ source: "http", action: { type: "canvas.undo" } });
    assert.equal(gateway.publicState().canvas.nodes[0]?.x, 10);
    await gateway.command({ source: "http", action: { type: "canvas.redo" } });
    assert.equal(gateway.publicState().canvas.nodes[0]?.x, 80);

    const text = await gateway.command({ source: "http", action: { type: "canvas.createNode", nodeType: "text", prompt: "上游提示" } });
    assert.equal(text.ok, true);
    if (!text.ok) return;
    const textId = (text.result as { node: { id: string } }).node.id;
    const group = await gateway.command({ source: "http", action: { type: "canvas.group", nodeIds: [node.node.id, textId], title: "一组" } });
    assert.equal(group.ok, true);
    if (!group.ok) return;
    const groupId = (group.result as { group: { id: string } }).group.id;
    const rejected = await gateway.command({ source: "http", action: { type: "canvas.connect", fromNodeId: textId, toNodeId: groupId } });
    assert.equal(rejected.ok, false);
    if (rejected.ok) return;
    assert.equal(rejected.error.code, "CONFLICT");

    const linked = await gateway.command({ source: "http", action: { type: "canvas.connect", fromNodeId: textId, toNodeId: node.node.id } });
    assert.equal(linked.ok, true);
    const upstream = toUpstreamCall({ type: "canvas.createNode", nodeType: "video" });
    assert.equal(upstream.mcp?.name, "canvas_apply_ops");
    assert.equal((upstream.mcp?.arguments.ops as Array<{ type: string }>)[0]?.type, "add_node");
});

test("预设只读，复制后才能改步数和最多两个 LoRA", async () => {
    const gateway = createGateway();
    const blocked = await gateway.command({ source: "ui", action: { type: "preset.update", presetId: "official-fasth3", steps: 4 } });
    assert.equal(blocked.ok, false);
    const copied = await gateway.command({ source: "ui", action: { type: "preset.copy", presetId: "official-fasth3" } });
    assert.equal(copied.ok, true);
    if (!copied.ok) return;
    const presetId = (copied.result as { preset: { id: string; name: string } }).preset.id;
    assert.match((copied.result as { preset: { name: string } }).preset.name, /^我的 · /);
    const updated = await gateway.command({
        source: "ui",
        action: { type: "preset.update", presetId, steps: 6, cfg: 1.5, loras: [{ name: "detail-xl.safetensors", strength: 0.8 }] },
    });
    assert.equal(updated.ok, true);
    const tooMany = await gateway.command({
        source: "ui",
        action: { type: "preset.update", presetId, loras: [{ name: "a", strength: 1 }, { name: "b", strength: 1 }, { name: "c", strength: 1 }] },
    });
    assert.equal(tooMany.ok, false);
    if (tooMany.ok) return;
    assert.equal(tooMany.error.code, "VALIDATION");
    await gateway.command({ source: "ui", action: { type: "canvas.undo" } });
    const mine = gateway.publicState().presets.find((item) => item.id === presetId);
    assert.equal(mine?.sampling.steps, 8);
});

test("生成和超分共用闸门，采样帧可推进，停止后可以再开始", async () => {
    const gateway = createGateway();
    const tooManyImages = await gateway.command({
        source: "agent",
        action: { type: "generation.start", kind: "image.edit", presetId: "official-edit", prompt: "改背景", references: { images: Array.from({ length: 10 }, (_, index) => `img-${index}`) } },
    });
    assert.equal(tooManyImages.ok, false);
    const started = await gateway.command({ source: "ui", action: { type: "generation.start", kind: "image.t2i", presetId: "official-fasth3", prompt: "猫" } });
    assert.equal(started.ok, true);
    if (!started.ok) return;
    const jobId = (started.result as { job: { id: string; warnings: string[] } }).job.id;
    assert.deepEqual((started.result as { job: { warnings: string[] } }).job.warnings, []);
    const busy = await gateway.command({ source: "mcp", action: { type: "node.tool", nodeId: "missing", tool: "video.upscale", params: { engine: "relay-vsr", scale: 2 } } });
    assert.equal(busy.ok, false);
    if (busy.ok) return;
    assert.equal(busy.error.code, "BUSY");
    const frame = gateway.pump();
    assert.equal(frame?.frames.length, 1);
    assert.match(frame?.frames[0]?.imageUrl ?? "", /^data:image\/svg\+xml/);
    const stopped = await gateway.command({ source: "ui", action: { type: "generation.stop", jobId } });
    assert.equal(stopped.ok, true);
    assert.equal(gateway.publicState().gate.holder, null);
    const again = await gateway.command({ source: "ui", action: { type: "generation.start", kind: "video.ref2va", presetId: "official-ref2va", prompt: "<Picture 1>" } });
    assert.equal(again.ok, true);
    if (!again.ok) return;
    assert.ok((again.result as { job: { warnings: string[] } }).job.warnings.length > 0);
});

test("ComfyUI 目录、配音标记、密钥掩码和 HTTP 路由", async () => {
    const gateway = createGateway();
    const scanned = await gateway.command({ source: "http", action: { type: "models.scan", comfyRoot: "/opt/ComfyUI" } });
    assert.equal(scanned.ok, true);
    const folders = gateway.publicState().models.folders.map((folder) => folder.name);
    assert.deepEqual(folders, [...COMFY_MODEL_FOLDERS]);
    assert.equal(gateway.publicState().models.selectedRoot, "/opt/ComfyUI");
    const dubbed = await gateway.command({
        source: "ui",
        action: { type: "audio.dub", voiceId: "voice-narrator", text: "你好", emotion: "happy", speed: 1.2, intensity: "soft", interjection: "laughs", pauseSeconds: 0.5 },
    });
    assert.equal(dubbed.ok, true);
    if (!dubbed.ok) return;
    assert.equal((dubbed.result as { take: { line: string } }).take.line, "你好(laughs)<#0.5#>");
    await gateway.command({ source: "ui", action: { type: "settings.patch", section: "api", value: { minimax: { apiKey: "secret-key" } } } });
    assert.equal(gateway.publicState().settings.api.minimax.apiKeySet, true);
    assert.equal(JSON.stringify(gateway.publicState()).includes("secret-key"), false);

    const health = await route(gateway, "GET", "/api/health", "");
    assert.equal(health.kind, "json");
    if (health.kind !== "json") return;
    assert.equal(health.status, 200);
    const posted = await route(gateway, "POST", "/api/commands", JSON.stringify({ source: "http", action: { type: "version.check" } }));
    assert.equal(posted.kind, "json");
    if (posted.kind !== "json") return;
    assert.equal(posted.status, 200);
    assert.equal(canStartVideo(2, 2), false);
    assert.equal(canStartVideo(1, 2), true);
});

test("注册宿主后画布动作转交上游，不写内存文档", async () => {
    const seen: string[] = [];
    const gateway = createGateway({
        host: {
            async execute(action) {
                seen.push(action.type);
                return { delegated: true };
            },
        },
    });
    const result = await gateway.command({ source: "agent", action: { type: "canvas.createNode", nodeType: "audio" } });
    assert.equal(result.ok, true);
    if (!result.ok) return;
    assert.equal(result.applied, "host");
    assert.deepEqual(seen, ["canvas.createNode"]);
    assert.equal(gateway.publicState().canvas.nodes.length, 0);
    const preset = await gateway.command({ source: "agent", action: { type: "preset.copy", presetId: "builtin-h3-t2i" } });
    assert.equal(preset.ok, true);
    if (!preset.ok) return;
    assert.equal(preset.applied, "gateway");
});
