import type { UserConfig } from "vite";
import { workbenchViteConfig } from "../../packages/workbench/vite";
import { telaDevApiPlugin } from "@tela/canvas/vite";

const config = workbenchViteConfig(new URL("./", import.meta.url)) as UserConfig;

// /api 转到本机 Rust 网关。7416 没有进程时，插件改用 mock。
export default {
    ...config,
    plugins: [...(config.plugins ?? []), telaDevApiPlugin()],
    server: {
        ...config.server,
        proxy: {
            "/api": {
                target: "http://127.0.0.1:7416",
                changeOrigin: true,
                ws: true,
            },
        },
    },
    preview: {
        ...config.preview,
        proxy: {
            "/api": {
                target: "http://127.0.0.1:7416",
                changeOrigin: true,
                ws: true,
            },
        },
    },
};
