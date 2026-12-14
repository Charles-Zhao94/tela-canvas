import type { CanvasAction } from "./schema.ts";

export type UpstreamCall = {
    mcp: { name: string; arguments: Record<string, unknown> } | null;
    /** 页内命令。`builtin:canvas-apply` 的 input 使用 MCP 工具操作形状，宿主需要再适配成文档操作。 */
    command: { id: string; input: unknown } | null;
};

const APPLY = "builtin:canvas-apply";

/** 把 tela 画布动作对到上游 MCP 工具和页内 command id。不在这里改画布。 */
export function toUpstreamCall(action: CanvasAction): UpstreamCall {
    switch (action.type) {
        case "canvas.createNode":
            return apply([{
                type: "add_node",
                nodeType: action.nodeType,
                title: action.title,
                x: action.x,
                y: action.y,
                width: action.width,
                height: action.height,
                metadata: action.prompt ? { prompt: action.prompt } : undefined,
            }]);
        case "canvas.moveNodes":
            return apply([{ type: "move_nodes", items: action.items }]);
        case "canvas.resizeNode":
            return apply([{ type: "update_node", id: action.id, patch: { width: action.width, height: action.height } }]);
        case "canvas.deleteNodes":
            return apply([{ type: "delete_node", ids: action.nodeIds }]);
        case "canvas.connect":
            return apply([{ type: "connect_nodes", fromNodeId: action.fromNodeId, toNodeId: action.toNodeId }]);
        case "canvas.disconnect":
            return apply([{
                type: "delete_connections",
                ...(action.connectionId ? { ids: [action.connectionId] } : { fromNodeId: action.fromNodeId, toNodeId: action.toNodeId }),
            }]);
        case "canvas.setPrompt":
            return apply([{ type: "update_node", id: action.nodeId, metadata: { prompt: action.prompt } }]);
        case "canvas.setParams":
            return apply([{ type: "update_node", id: action.nodeId, metadata: action.params }]);
        case "canvas.group":
            return {
                mcp: { name: "canvas_apply_ops", arguments: { ops: [{ type: "group_nodes", ids: action.nodeIds, title: action.title }] } },
                command: { id: "builtin:canvas-group-nodes", input: { nodeIds: action.nodeIds } },
            };
        case "canvas.ungroup":
            return {
                mcp: { name: "canvas_apply_ops", arguments: { ops: [{ type: "ungroup_nodes", ids: action.nodeIds }] } },
                command: { id: "builtin:canvas-ungroup-nodes", input: { nodeIds: action.nodeIds } },
            };
        case "canvas.viewport":
            return {
                mcp: { name: "canvas_apply_ops", arguments: { ops: [{ type: "set_viewport", viewport: { x: action.x, y: action.y, k: action.k } }] } },
                command: { id: "builtin:canvas-viewport", input: { x: action.x, y: action.y, k: action.k } },
            };
        case "canvas.select":
            return {
                mcp: { name: "canvas_apply_ops", arguments: { ops: [{ type: "select_nodes", ids: action.nodeIds }] } },
                command: { id: "builtin:canvas-select", input: { nodeIds: action.nodeIds, connectionId: action.connectionId } },
            };
        case "canvas.undo":
            return { mcp: null, command: { id: "builtin:canvas-undo", input: null } };
        case "canvas.redo":
            return { mcp: null, command: { id: "builtin:canvas-redo", input: null } };
        case "canvas.getState":
            return { mcp: { name: "canvas_get_state", arguments: {} }, command: null };
        default:
            return { mcp: null, command: null };
    }
}

function apply(ops: unknown[]): UpstreamCall {
    return {
        mcp: { name: "canvas_apply_ops", arguments: { ops } },
        command: { id: APPLY, input: { ops } },
    };
}
