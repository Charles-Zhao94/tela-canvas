import http from "node:http";
import type { Plugin, PreviewServer, ViteDevServer } from "vite";
import { attachGateway } from "../mock/http.ts";

let reachable: { at: number; ok: boolean } | null = null;

async function gatewayReachable() {
    const now = Date.now();
    if (reachable && now - reachable.at < 1000) return reachable.ok;
    const ok = await new Promise<boolean>((resolve) => {
        const req = http.get("http://127.0.0.1:7416/api/health", { timeout: 250 }, (res) => {
            res.resume();
            resolve(true);
        });
        req.on("error", () => resolve(false));
        req.on("timeout", () => {
            req.destroy();
            resolve(false);
        });
    });
    reachable = { at: now, ok };
    return ok;
}

function attach(server: ViteDevServer | PreviewServer, mock: ReturnType<typeof attachGateway>) {
    server.httpServer?.on("close", () => mock.stop());
    server.middlewares.use((req, res, next) => {
        const path = req.url?.split("?")[0] ?? "";
        if (!path.startsWith("/api")) {
            next();
            return;
        }
        void gatewayReachable().then((up) => {
            if (up) {
                reachable = { at: Date.now(), ok: true };
                next();
                return;
            }
            reachable = { at: Date.now(), ok: false };
            return mock.handle(req, res);
        }).catch((error) => next(error));
    });
}

/** 开发服务器把 /api 转到 127.0.0.1:7416；端口没有进程时用进程内 mock。 */
export function telaDevApiPlugin(): Plugin {
    const mock = attachGateway();
    return {
        name: "tela-dev-api",
        configureServer(server) {
            attach(server, mock);
        },
        configurePreviewServer(server) {
            attach(server, mock);
        },
    };
}
