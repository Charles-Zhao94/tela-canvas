import type { CanvasConnection, CanvasDoc, CanvasNode, NodeType } from "../contract/types.ts";
import { CommandError } from "./errors.ts";
import type { CanvasAction } from "./schema.ts";

const TITLES: Record<NodeType, string> = { image: "图片", video: "视频", audio: "音频", text: "文本", group: "组" };

export function emptyDocument(): CanvasDoc {
    return {
        nodes: [],
        connections: [],
        viewport: { x: 0, y: 0, k: 1 },
        selection: { nodeIds: [], connectionId: null },
    };
}

export function applyCanvasAction(doc: CanvasDoc, action: Exclude<CanvasAction, { type: "canvas.undo" | "canvas.redo" | "canvas.getState" }>): { doc: CanvasDoc; result: unknown } {
    const next = clone(doc);
    switch (action.type) {
        case "canvas.createNode": {
            const node = makeNode(action.nodeType, action);
            next.nodes.push(node);
            next.selection = { nodeIds: [node.id], connectionId: null };
            return { doc: next, result: { node } };
        }
        case "canvas.moveNodes": {
            for (const item of action.items) {
                const node = mustNode(next, item.id);
                if (item.x !== undefined) node.x = item.x;
                else if (item.dx !== undefined) node.x += item.dx;
                if (item.y !== undefined) node.y = item.y;
                else if (item.dy !== undefined) node.y += item.dy;
            }
            return { doc: next, result: { nodeIds: action.items.map((item) => item.id) } };
        }
        case "canvas.resizeNode": {
            const node = mustNode(next, action.id);
            node.width = action.width;
            node.height = action.height;
            return { doc: next, result: { id: node.id, width: node.width, height: node.height } };
        }
        case "canvas.deleteNodes": {
            const ids = new Set(action.nodeIds);
            for (const nodeId of ids) mustNode(next, nodeId);
            next.nodes = next.nodes.filter((node) => !ids.has(node.id)).map((node) => ({ ...node, members: node.members.filter((id) => !ids.has(id)) }));
            next.connections = next.connections.filter((connection) => !ids.has(connection.fromNodeId) && !ids.has(connection.toNodeId));
            next.selection = {
                nodeIds: next.selection.nodeIds.filter((id) => !ids.has(id)),
                connectionId: next.connections.some((connection) => connection.id === next.selection.connectionId) ? next.selection.connectionId : null,
            };
            return { doc: next, result: { deleted: [...ids] } };
        }
        case "canvas.connect": {
            if (action.fromNodeId === action.toNodeId) throw new CommandError("VALIDATION", "节点不能连接自己");
            const source = mustNode(next, action.fromNodeId);
            const target = mustNode(next, action.toNodeId);
            if (target.type === "group") throw new CommandError("CONFLICT", "组可以连出，不能作为连线目标");
            if (source.type === "group" && source.members.includes(target.id)) throw new CommandError("CONFLICT", "组成员不能再被组连一次");
            if (next.connections.some((connection) => connection.fromNodeId === source.id && connection.toNodeId === target.id)) {
                throw new CommandError("CONFLICT", "这两个节点已经连过");
            }
            const connection: CanvasConnection = { id: createId("c"), fromNodeId: source.id, toNodeId: target.id };
            next.connections.push(connection);
            next.selection = { nodeIds: [], connectionId: connection.id };
            return { doc: next, result: { connection } };
        }
        case "canvas.disconnect": {
            if (!action.connectionId && !(action.fromNodeId && action.toNodeId)) {
                throw new CommandError("VALIDATION", "断开连线需要 connectionId，或同时给出两端节点");
            }
            const before = next.connections.length;
            next.connections = next.connections.filter((connection) => {
                if (action.connectionId) return connection.id !== action.connectionId;
                return !(connection.fromNodeId === action.fromNodeId && connection.toNodeId === action.toNodeId);
            });
            if (next.connections.length === before) throw new CommandError("NOT_FOUND", "没有这条连线");
            if (action.connectionId && next.selection.connectionId === action.connectionId) next.selection = { ...next.selection, connectionId: null };
            return { doc: next, result: { removed: before - next.connections.length } };
        }
        case "canvas.setPrompt": {
            mustNode(next, action.nodeId).prompt = action.prompt;
            return { doc: next, result: { nodeId: action.nodeId } };
        }
        case "canvas.setParams": {
            const node = mustNode(next, action.nodeId);
            node.params = { ...node.params, ...action.params };
            return { doc: next, result: { nodeId: action.nodeId, params: node.params } };
        }
        case "canvas.group": {
            const members = action.nodeIds.map((nodeId) => mustNode(next, nodeId));
            if (members.some((node) => node.type === "group")) throw new CommandError("CONFLICT", "组不能再套组");
            const group = makeNode("group", { title: action.title ?? "组", x: Math.min(...members.map((node) => node.x)), y: Math.min(...members.map((node) => node.y)) - 48 });
            group.members = members.map((node) => node.id);
            next.nodes.push(group);
            next.selection = { nodeIds: [group.id], connectionId: null };
            return { doc: next, result: { group } };
        }
        case "canvas.ungroup": {
            for (const nodeId of action.nodeIds) {
                const node = mustNode(next, nodeId);
                if (node.type !== "group") throw new CommandError("CONFLICT", "只能解散组节点");
            }
            const ids = new Set(action.nodeIds);
            next.nodes = next.nodes.filter((node) => !ids.has(node.id));
            next.connections = next.connections.filter((connection) => !ids.has(connection.fromNodeId) && !ids.has(connection.toNodeId));
            next.selection = { nodeIds: [], connectionId: null };
            return { doc: next, result: { ungrouped: [...ids] } };
        }
        case "canvas.viewport":
            next.viewport = { x: action.x, y: action.y, k: action.k };
            return { doc: next, result: { viewport: next.viewport } };
        case "canvas.select": {
            for (const nodeId of action.nodeIds) mustNode(next, nodeId);
            if (action.connectionId && !next.connections.some((connection) => connection.id === action.connectionId)) {
                throw new CommandError("NOT_FOUND", "没有这条连线");
            }
            next.selection = { nodeIds: [...action.nodeIds], connectionId: action.connectionId };
            return { doc: next, result: { selection: next.selection } };
        }
        default:
            throw new CommandError("FAILED", "未实现的画布动作");
    }
}

function mustNode(doc: CanvasDoc, id: string) {
    const node = doc.nodes.find((item) => item.id === id);
    if (!node) throw new CommandError("NOT_FOUND", "没有这个节点");
    return node;
}

function makeNode(type: NodeType, input: { title?: string; x?: number; y?: number; width?: number; height?: number; prompt?: string }): CanvasNode {
    return {
        id: createId("n"),
        type,
        title: input.title || TITLES[type],
        x: input.x ?? 80,
        y: input.y ?? 80,
        width: input.width ?? (type === "text" ? 280 : 320),
        height: input.height ?? (type === "text" ? 160 : 240),
        prompt: input.prompt ?? "",
        params: {},
        members: [],
    };
}

function clone(doc: CanvasDoc): CanvasDoc {
    return structuredClone(doc);
}

export function createId(prefix: string) {
    return `${prefix}-${crypto.randomUUID()}`;
}
