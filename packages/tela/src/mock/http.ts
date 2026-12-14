import type { IncomingMessage, ServerResponse } from "node:http";
import type { CommandErrorBody } from "../contract/types.ts";
import { createGateway, type Gateway } from "./gateway.ts";

export type RouteResult =
    | { kind: "json"; status: number; body: unknown }
    | { kind: "sse" };

const JSON_HEADERS = { "content-type": "application/json; charset=utf-8", "cache-control": "no-store" };

export async function route(gateway: Gateway, method: string, rawUrl: string, body: string): Promise<RouteResult> {
    const url = new URL(rawUrl, "http://127.0.0.1");
    const path = url.pathname.length > 1 ? url.pathname.replace(/\/$/, "") : url.pathname;
    if (method === "GET" && path === "/api/health") return json(200, { ok: true, service: "tela-gateway", mode: "mock" });
    if (method === "GET" && path === "/api/state") return json(200, gateway.publicState());
    if (method === "GET" && path === "/api/device") return json(200, gateway.publicState().device);
    if (method === "GET" && path === "/api/version") return json(200, gateway.publicState().version);
    if (method === "GET" && path === "/api/commands/catalog") return json(200, gateway.catalog());
    if (method === "GET" && path === "/api/events") return { kind: "sse" };
    if (method === "GET" && path === "/api/jobs") return json(200, { jobs: gateway.publicState().jobs });
    if (method === "GET" && path.startsWith("/api/jobs/")) {
        const id = decodeURIComponent(path.slice("/api/jobs/".length));
        const job = gateway.publicState().jobs.find((item) => item.id === id);
        return job ? json(200, { job }) : json(404, { ok: false, error: { code: "NOT_FOUND", message: "没有这个任务" } });
    }
    if (method === "POST" && path === "/api/commands") {
        let payload: unknown;
        try {
            payload = body ? JSON.parse(body) : {};
        } catch {
            return json(400, { ok: false, error: { code: "VALIDATION", message: "请求体不是 JSON" } });
        }
        const result = await gateway.command(payload);
        const status = result.ok ? 200 : statusFor(result.error.code);
        return json(status, result);
    }
    return json(404, { ok: false, error: { code: "NOT_FOUND", message: "没有这个接口" } });
}

export async function readBody(req: IncomingMessage, limit = 1_000_000) {
    const chunks: Buffer[] = [];
    let size = 0;
    for await (const chunk of req) {
        const buffer = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
        size += buffer.length;
        if (size > limit) throw new Error("body too large");
        chunks.push(buffer);
    }
    return Buffer.concat(chunks).toString("utf8");
}

export function sendResult(req: IncomingMessage, res: ServerResponse, gateway: Gateway, result: RouteResult) {
    if (result.kind === "sse") {
        res.writeHead(200, {
            "content-type": "text/event-stream; charset=utf-8",
            "cache-control": "no-cache",
            connection: "keep-alive",
        });
        const write = (event: { type: string }) => {
            res.write(`event: ${event.type}\ndata: ${JSON.stringify(event)}\n\n`);
        };
        for (const event of gateway.recentEvents()) write(event);
        const unsubscribe = gateway.subscribe(write);
        req.on("close", unsubscribe);
        return;
    }
    res.writeHead(result.status, JSON_HEADERS);
    res.end(JSON.stringify(result.body));
}

export function attachGateway(gateway: Gateway = createGateway()) {
    const timer = setInterval(() => gateway.pump(), 400);
    timer.unref();
    return {
        gateway,
        stop() {
            clearInterval(timer);
        },
        async handle(req: IncomingMessage, res: ServerResponse) {
            try {
                const body = req.method === "GET" || req.method === "HEAD" ? "" : await readBody(req);
                const result = await route(gateway, req.method ?? "GET", req.url ?? "/", body);
                sendResult(req, res, gateway, result);
            } catch {
                if (res.headersSent) return;
                res.writeHead(400, JSON_HEADERS);
                res.end(JSON.stringify({ ok: false, error: { code: "VALIDATION", message: "无法读取请求" } }));
            }
        },
    };
}

function json(status: number, body: unknown): RouteResult {
    return { kind: "json", status, body };
}

function statusFor(code: CommandErrorBody["code"]) {
    if (code === "VALIDATION") return 400;
    if (code === "NOT_FOUND") return 404;
    if (code === "CONFLICT" || code === "BUSY") return 409;
    return 500;
}
