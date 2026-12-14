/** ComfyUI `models/` 下需要索引的子目录。真实扫描在 Rust 网关。 */
export const COMFY_MODEL_FOLDERS = [
    "checkpoints",
    "diffusion_models",
    "unet",
    "vae",
    "loras",
    "text_encoders",
    "clip",
    "upscale_models",
    "controlnet",
] as const;

export type ComfyModelFolder = (typeof COMFY_MODEL_FOLDERS)[number];

/** 自动探测时会查看的常见安装位置。路径里的 ~ 与 %USERPROFILE% 由网关展开。 */
export const COMFY_SEARCH_ROOTS = [
    { platform: "windows", path: "%USERPROFILE%/Documents/ComfyUI" },
    { platform: "windows", path: "%USERPROFILE%/ComfyUI" },
    { platform: "linux", path: "~/ComfyUI" },
    { platform: "linux", path: "~/Documents/ComfyUI" },
    { platform: "linux", path: "/opt/ComfyUI" },
    { platform: "mac", path: "~/Documents/ComfyUI" },
    { platform: "mac", path: "~/ComfyUI" },
] as const;
