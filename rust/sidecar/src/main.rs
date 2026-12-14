use serde::Deserialize;
use serde_json::{json, Value};
use std::ffi::{CStr, CString};
use std::io::{BufRead, BufReader, Write};
use std::os::raw::{c_char, c_int, c_uchar};
use std::path::PathBuf;
use std::sync::atomic::{AtomicBool, AtomicI32, Ordering};
use std::sync::mpsc;
use std::sync::Mutex;
use std::thread;

extern "C" {
    fn glue_loaded() -> c_int;
    fn glue_detail() -> *const c_char;
    fn glue_try_load(path: *const c_char) -> c_int;
    fn glue_set_preview(cb: extern "C" fn(*const c_char, c_int, c_int, *const c_uchar, c_int, c_int));
    fn glue_set_output(cb: extern "C" fn(*const c_uchar, c_int, c_int));
    fn glue_render(job: *const c_char, checkpoint: *const c_char, prompt: *const c_char, steps: c_int, cfg: f32, upscaler: *const c_char, tokenizer: *const c_char) -> c_int;
    fn glue_cancel();
    fn glue_free_vram() -> c_int;
}

static CANCEL: AtomicBool = AtomicBool::new(false);
static PREVIEW_STEP: AtomicI32 = AtomicI32::new(0);
static OUTPUT_PATH: Mutex<String> = Mutex::new(String::new());
static STDOUT: Mutex<()> = Mutex::new(());

#[derive(Deserialize)]
struct Request {
    op: String,
    #[serde(default)]
    job_id: String,
    #[serde(default)]
    prompt: String,
    #[serde(default)]
    steps: i32,
    #[serde(default)]
    cfg: f32,
    #[serde(default)]
    checkpoint: String,
    #[serde(default)]
    upscaler: String,
    #[serde(default)]
    output_dir: String,
}

fn detail() -> String {
    unsafe { CStr::from_ptr(glue_detail()).to_string_lossy().into_owned() }
}

fn emit(value: Value) {
    let guard = STDOUT.lock().expect("stdout");
    let mut out = std::io::stdout().lock();
    let _ = writeln!(out, "{value}");
    let _ = out.flush();
    drop(guard);
}

extern "C" fn on_preview(job: *const c_char, step: c_int, steps: c_int, rgb: *const c_uchar, w: c_int, h: c_int) {
    if CANCEL.load(Ordering::Relaxed) {
        unsafe { glue_cancel() };
    }
    let job = unsafe { CStr::from_ptr(job) }.to_string_lossy();
    let step = PREVIEW_STEP.fetch_add(1, Ordering::Relaxed) + 1;
    let image = if !rgb.is_null() && w > 0 && h > 0 {
        let bytes = unsafe { std::slice::from_raw_parts(rgb, (w as usize) * (h as usize) * 3) };
        bmp_data_uri(bytes, w, h)
    } else {
        svg_data_uri(step, steps)
    };
    emit(json!({
        "op": "preview",
        "jobId": job,
        "step": step,
        "total": steps,
        "image": image,
    }));
}

fn svg_data_uri(step: i32, total: i32) -> String {
    let svg = format!(
        r##"<svg xmlns="http://www.w3.org/2000/svg" width="320" height="180"><rect width="100%" height="100%" fill="#18202b"/><text x="16" y="96" fill="#d5e4ff" font-size="28" font-family="sans-serif">采样 {step}/{total}</text></svg>"##
    );
    format!("data:image/svg+xml;charset=utf-8,{}", urlencoding_min(&svg))
}

fn urlencoding_min(text: &str) -> String {
    let mut out = String::new();
    for byte in text.bytes() {
        match byte {
            b'A'..=b'Z' | b'a'..=b'z' | b'0'..=b'9' | b'-' | b'_' | b'.' | b'~' => out.push(byte as char),
            _ => out.push_str(&format!("%{byte:02X}")),
        }
    }
    out
}

fn bmp_data_uri(rgb: &[u8], width: i32, height: i32) -> String {
    let (width, height, rgb) = downscale(rgb, width.max(1) as usize, height.max(1) as usize, 160);
    let row_stride = (width * 3 + 3) & !3;
    let pixel_bytes = row_stride * height;
    let mut pixels = vec![0u8; pixel_bytes];
    for y in 0..height {
        for x in 0..width {
            let src = (y * width + x) * 3;
            let dst = (height - 1 - y) * row_stride + x * 3;
            pixels[dst] = rgb[src + 2];
            pixels[dst + 1] = rgb[src + 1];
            pixels[dst + 2] = rgb[src];
        }
    }
    let mut bmp = Vec::with_capacity(54 + pixel_bytes);
    let file_size = (54 + pixel_bytes) as u32;
    bmp.extend_from_slice(b"BM");
    bmp.extend_from_slice(&file_size.to_le_bytes());
    bmp.extend_from_slice(&0u32.to_le_bytes());
    bmp.extend_from_slice(&54u32.to_le_bytes());
    bmp.extend_from_slice(&40u32.to_le_bytes());
    bmp.extend_from_slice(&(width as i32).to_le_bytes());
    bmp.extend_from_slice(&(height as i32).to_le_bytes());
    bmp.extend_from_slice(&1u16.to_le_bytes());
    bmp.extend_from_slice(&24u16.to_le_bytes());
    bmp.extend_from_slice(&0u32.to_le_bytes());
    bmp.extend_from_slice(&(pixel_bytes as u32).to_le_bytes());
    bmp.extend_from_slice(&[0u8; 16]);
    bmp.extend_from_slice(&pixels);
    format!("data:image/bmp;base64,{}", base64(&bmp))
}

fn downscale(rgb: &[u8], width: usize, height: usize, max_w: usize) -> (usize, usize, Vec<u8>) {
    if width <= max_w {
        return (width, height, rgb.to_vec());
    }
    let out_w = max_w;
    let out_h = (height * max_w / width).max(1);
    let mut out = vec![0u8; out_w * out_h * 3];
    for y in 0..out_h {
        for x in 0..out_w {
            let sx = x * width / out_w;
            let sy = y * height / out_h;
            let src = (sy * width + sx) * 3;
            let dst = (y * out_w + x) * 3;
            out[dst..dst + 3].copy_from_slice(&rgb[src..src + 3]);
        }
    }
    (out_w, out_h, out)
}

fn base64(bytes: &[u8]) -> String {
    const TABLE: &[u8] = b"ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";
    let mut out = String::new();
    let mut i = 0;
    while i + 3 <= bytes.len() {
        let n = ((bytes[i] as u32) << 16) | ((bytes[i + 1] as u32) << 8) | bytes[i + 2] as u32;
        out.push(TABLE[((n >> 18) & 63) as usize] as char);
        out.push(TABLE[((n >> 12) & 63) as usize] as char);
        out.push(TABLE[((n >> 6) & 63) as usize] as char);
        out.push(TABLE[(n & 63) as usize] as char);
        i += 3;
    }
    if i < bytes.len() {
        let b0 = bytes[i] as u32;
        let b1 = if i + 1 < bytes.len() { bytes[i + 1] as u32 } else { 0 };
        let n = (b0 << 16) | (b1 << 8);
        out.push(TABLE[((n >> 18) & 63) as usize] as char);
        out.push(TABLE[((n >> 12) & 63) as usize] as char);
        if i + 1 < bytes.len() {
            out.push(TABLE[((n >> 6) & 63) as usize] as char);
            out.push('=');
        } else {
            out.push('=');
            out.push('=');
        }
    }
    out
}

fn library_candidates() -> Vec<PathBuf> {
    let mut paths = Vec::new();
    if let Ok(path) = std::env::var("TELA_LIBRARY") {
        if !path.is_empty() {
            paths.push(PathBuf::from(path));
        }
    }
    if let Ok(exe) = std::env::current_exe() {
        if let Some(dir) = exe.parent() {
            paths.push(dir.join(if cfg!(windows) { "tela.dll" } else { "libtela.so" }));
            paths.push(dir.join(if cfg!(windows) { "tela_w4a4.dll" } else { "libtela_w4a4.so" }));
        }
    }
    paths.push(PathBuf::from(if cfg!(windows) { "tela.dll" } else { "libtela.so" }));
    paths.push(PathBuf::from("/usr/local/lib/libtela.so"));
    paths.push(PathBuf::from("/usr/lib/libtela.so"));
    paths
}

fn tokenizer_dir() -> Option<PathBuf> {
    let mut roots = Vec::new();
    if let Ok(path) = std::env::var("TELA_ASSETS") {
        if !path.is_empty() { roots.push(PathBuf::from(path)); }
    }
    if let Ok(library) = std::env::var("TELA_LIBRARY") {
        if let Some(bin) = PathBuf::from(&library).parent() {
            roots.push(bin.join("..").join("assets"));
            roots.push(bin.join("assets"));
        }
    }
    if let Ok(exe) = std::env::current_exe() {
        if let Some(dir) = exe.parent() {
            roots.push(dir.join("assets"));
        }
    }
    for root in roots {
        let nested = root.join("qwen2-tokenizer");
        if nested.is_dir() { return Some(nested); }
        if root.file_name().and_then(|name| name.to_str()) == Some("qwen2-tokenizer") && root.is_dir() {
            return Some(root);
        }
    }
    None
}

fn link_assets_beside_exe(tokenizer: &std::path::Path) {
    let Some(assets) = tokenizer.parent() else { return };
    let Ok(exe) = std::env::current_exe() else { return };
    let Some(dir) = exe.parent() else { return };
    let dest = dir.join("assets");
    if dest.exists() { return; }
    #[cfg(unix)]
    { let _ = std::os::unix::fs::symlink(assets, &dest); }
    #[cfg(windows)]
    { let _ = std::os::windows::fs::symlink_dir(assets, &dest); }
}

fn load_engine() {
    unsafe {
        glue_set_preview(on_preview);
        glue_set_output(on_output);
    }
    for path in library_candidates() {
        if !path.exists() {
            continue;
        }
        let c = CString::new(path.to_string_lossy().as_bytes()).unwrap_or_else(|_| CString::new("").unwrap());
        if unsafe { glue_try_load(c.as_ptr()) } == 1 {
            return;
        }
    }
    let empty = CString::new("").unwrap();
    unsafe { glue_try_load(empty.as_ptr()) };
}

fn engine_name() -> &'static str {
    if unsafe { glue_loaded() } == 1 { "tela" } else { "stub" }
}

fn stub_render(job_id: &str, steps: i32, output_dir: &str) {
    let steps = steps.clamp(1, 4);
    for step in 1..=steps {
        if CANCEL.load(Ordering::Relaxed) {
            emit(json!({"op":"stopped","jobId":job_id,"engine":"stub"}));
            return;
        }
        emit(json!({
            "op": "preview",
            "jobId": job_id,
            "step": step,
            "total": steps,
            "image": svg_data_uri(step, steps),
        }));
    }
    if !output_dir.is_empty() {
        let path = format!("{}/{job_id}.bmp", output_dir.trim_end_matches(['/', '\\']));
        let mut rgb = vec![0u8; 320 * 180 * 3];
        for y in 0..180 {
            for x in 0..320 {
                let i = (y * 320 + x) * 3;
                rgb[i] = 24;
                rgb[i + 1] = 32 + (x / 8) as u8;
                rgb[i + 2] = 43 + (y / 6) as u8;
            }
        }
        if write_bmp_file(std::path::Path::new(&path), &rgb, 320, 180).is_ok() {
            emit(json!({"op":"output","path": path, "width": 320, "height": 180}));
        }
    }
    emit(json!({"op":"done","jobId":job_id,"engine":"stub","detail": detail()}));
}

extern "C" fn on_output(rgb: *const c_uchar, w: c_int, h: c_int) {
    if rgb.is_null() || w <= 0 || h <= 0 { return; }
    let path = OUTPUT_PATH.lock().expect("output").clone();
    if path.is_empty() { return; }
    let bytes = unsafe { std::slice::from_raw_parts(rgb, (w as usize) * (h as usize) * 3) };
    if write_bmp_file(std::path::Path::new(&path), bytes, w as usize, h as usize).is_ok() {
        emit(json!({"op":"output","path": path, "width": w, "height": h}));
    }
}

fn write_bmp_file(path: &std::path::Path, rgb: &[u8], width: usize, height: usize) -> std::io::Result<()> {
    if let Some(parent) = path.parent() { std::fs::create_dir_all(parent)?; }
    let row_stride = (width * 3 + 3) & !3;
    let pixel_bytes = row_stride * height;
    let mut pixels = vec![0u8; pixel_bytes];
    for y in 0..height {
        for x in 0..width {
            let src = (y * width + x) * 3;
            let dst = (height - 1 - y) * row_stride + x * 3;
            if src + 2 >= rgb.len() { break; }
            pixels[dst] = rgb[src + 2];
            pixels[dst + 1] = rgb[src + 1];
            pixels[dst + 2] = rgb[src];
        }
    }
    let mut bmp = Vec::with_capacity(54 + pixel_bytes);
    bmp.extend_from_slice(b"BM");
    bmp.extend_from_slice(&((54 + pixel_bytes) as u32).to_le_bytes());
    bmp.extend_from_slice(&0u32.to_le_bytes());
    bmp.extend_from_slice(&54u32.to_le_bytes());
    bmp.extend_from_slice(&40u32.to_le_bytes());
    bmp.extend_from_slice(&(width as i32).to_le_bytes());
    bmp.extend_from_slice(&(height as i32).to_le_bytes());
    bmp.extend_from_slice(&1u16.to_le_bytes());
    bmp.extend_from_slice(&24u16.to_le_bytes());
    bmp.extend_from_slice(&0u32.to_le_bytes());
    bmp.extend_from_slice(&(pixel_bytes as u32).to_le_bytes());
    bmp.extend_from_slice(&[0u8; 16]);
    bmp.extend_from_slice(&pixels);
    std::fs::write(path, bmp)
}

fn native_render(job_id: &str, request: &Request) {
    PREVIEW_STEP.store(0, Ordering::Relaxed);
    if let Some(tokenizer) = tokenizer_dir() {
        link_assets_beside_exe(&tokenizer);
    }
    let output = if request.output_dir.is_empty() { String::new() } else { format!("{}/{job_id}.bmp", request.output_dir.trim_end_matches(['/', '\\'])) };
    *OUTPUT_PATH.lock().expect("output") = output;
    let job = CString::new(job_id).unwrap_or_else(|_| CString::new("job").unwrap());
    let prompt = CString::new(request.prompt.as_str()).unwrap_or_else(|_| CString::new("").unwrap());
    let checkpoint = CString::new(request.checkpoint.as_str()).unwrap_or_else(|_| CString::new("").unwrap());
    let upscaler = CString::new(request.upscaler.as_str()).unwrap_or_else(|_| CString::new("").unwrap());
    let tokenizer = tokenizer_dir().unwrap_or_default();
    let tokenizer = CString::new(tokenizer.to_string_lossy().as_bytes()).unwrap_or_else(|_| CString::new("").unwrap());
    let steps = if request.steps <= 0 { 4 } else { request.steps };
    let rc = unsafe {
        glue_render(job.as_ptr(), checkpoint.as_ptr(), prompt.as_ptr(), steps, request.cfg, upscaler.as_ptr(), tokenizer.as_ptr())
    };
    if CANCEL.load(Ordering::Relaxed) {
        emit(json!({"op":"stopped","jobId":job_id,"engine":"tela"}));
        return;
    }
    if rc != 0 {
        emit(json!({"op":"error","jobId":job_id,"message": detail()}));
        return;
    }
    emit(json!({"op":"done","jobId":job_id,"engine":"tela","detail": detail()}));
}

fn handle(request: Request) {
    match request.op.as_str() {
        "ping" => emit(json!({"op":"pong","engine": engine_name(), "detail": detail()})),
        "release_vram" => {
            let rc = unsafe { glue_free_vram() };
            emit(json!({"op":"vram","ok": rc == 0, "detail": detail()}));
        }
        "render" => {
            CANCEL.store(false, Ordering::Relaxed);
            if unsafe { glue_loaded() } == 1 {
                native_render(&request.job_id, &request);
            } else {
                stub_render(&request.job_id, if request.steps <= 0 { 4 } else { request.steps.min(4) }, &request.output_dir);
            }
        }
        other => emit(json!({"op":"error","jobId": request.job_id, "message": format!("未知操作 {other}")})),
    }
}

fn main() {
    load_engine();
    emit(json!({"op":"ready","engine": engine_name(), "detail": detail()}));
    let (tx, rx) = mpsc::channel::<Request>();
    thread::spawn(move || {
        let stdin = std::io::stdin();
        for line in BufReader::new(stdin.lock()).lines() {
            let Ok(line) = line else { break };
            if line.trim().is_empty() {
                continue;
            }
            let request: Request = match serde_json::from_str(&line) {
                Ok(request) => request,
                Err(error) => {
                    emit(json!({"op":"error","jobId":"","message": format!("无法解析命令: {error}")}));
                    continue;
                }
            };
            if request.op == "cancel" {
                CANCEL.store(true, Ordering::Relaxed);
                unsafe { glue_cancel() };
                continue;
            }
            if tx.send(request).is_err() {
                break;
            }
        }
    });
    while let Ok(request) = rx.recv() {
        handle(request);
    }
}
