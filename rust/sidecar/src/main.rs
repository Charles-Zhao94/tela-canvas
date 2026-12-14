use serde::Deserialize;
use serde_json::{json, Value};
use std::ffi::{CStr, CString};
use std::io::{BufRead, BufReader, Write};
use std::os::raw::{c_char, c_int, c_uchar};
use std::path::PathBuf;
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::mpsc;
use std::sync::Mutex;
use std::thread;

extern "C" {
    fn glue_loaded() -> c_int;
    fn glue_detail() -> *const c_char;
    fn glue_try_load(path: *const c_char) -> c_int;
    fn glue_set_preview(cb: extern "C" fn(*const c_char, c_int, c_int, *const c_uchar, c_int, c_int));
    fn glue_render(job: *const c_char, checkpoint: *const c_char, prompt: *const c_char, steps: c_int, cfg: f32, upscaler: *const c_char) -> c_int;
    fn glue_cancel();
    fn glue_free_vram() -> c_int;
}

static CANCEL: AtomicBool = AtomicBool::new(false);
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
            paths.push(dir.join("libtela.so"));
            paths.push(dir.join("libtela_w4a4.so"));
        }
    }
    paths.push(PathBuf::from("libtela.so"));
    paths.push(PathBuf::from("/usr/local/lib/libtela.so"));
    paths.push(PathBuf::from("/usr/lib/libtela.so"));
    paths
}

fn load_engine() {
    unsafe { glue_set_preview(on_preview) };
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

fn stub_render(job_id: &str, steps: i32) {
    let steps = steps.clamp(1, 8);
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
    emit(json!({"op":"done","jobId":job_id,"engine":"stub","detail": detail()}));
}

fn native_render(job_id: &str, request: &Request) {
    let job = CString::new(job_id).unwrap_or_else(|_| CString::new("job").unwrap());
    let prompt = CString::new(request.prompt.as_str()).unwrap_or_else(|_| CString::new("").unwrap());
    let checkpoint = CString::new(request.checkpoint.as_str()).unwrap_or_else(|_| CString::new("").unwrap());
    let upscaler = CString::new(request.upscaler.as_str()).unwrap_or_else(|_| CString::new("").unwrap());
    let steps = if request.steps <= 0 { 4 } else { request.steps };
    let rc = unsafe {
        glue_render(job.as_ptr(), checkpoint.as_ptr(), prompt.as_ptr(), steps, request.cfg, upscaler.as_ptr())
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
                stub_render(&request.job_id, if request.steps <= 0 { 4 } else { request.steps.min(4) });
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
