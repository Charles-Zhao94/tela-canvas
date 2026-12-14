import assert from "node:assert/strict";
import test from "node:test";
import { pickImagePreset } from "../src/canvas-generate.ts";
import type { PublicPreset } from "../src/contract/types.ts";

function preset(id: string, task: PublicPreset["task"], resolved?: string): PublicPreset {
    return {
        id, name: id, tier: "builtin", readOnly: true, task, baseModel: "h3", quantization: "INT8", vae: "vae",
        sampling: { steps: 4, cfg: 1 }, loras: [], requiredModels: [], missing: resolved ? [] : ["missing.safetensors"],
        ...(resolved ? { resolvedCheckpoint: resolved } : {}),
    };
}

test("文生图优先用已经对应到底模的预设", () => {
    const chosen = pickImagePreset([preset("plain", "t2i"), preset("matched", "t2i", "/models/h3.safetensors")], "t2i");
    assert.equal(chosen?.id, "matched");
});

test("没有改图预设时回落到文生图", () => {
    const chosen = pickImagePreset([preset("plain", "t2i")], "edit");
    assert.equal(chosen?.id, "plain");
});
