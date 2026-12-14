import type { CommandResponse, PublicState, ActionSource } from "../contract/types.ts";
import type { TelaAction } from "../commands/schema.ts";

export async function fetchState(signal?: AbortSignal): Promise<PublicState> {
    const response = await fetch("/api/state", { signal });
    if (!response.ok) throw new Error("状态接口不可用");
    return response.json() as Promise<PublicState>;
}

export async function postCommand(action: TelaAction, source: ActionSource = "ui", signal?: AbortSignal): Promise<CommandResponse> {
    const response = await fetch("/api/commands", {
        method: "POST",
        signal,
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ source, action }),
    });
    return response.json() as Promise<CommandResponse>;
}
