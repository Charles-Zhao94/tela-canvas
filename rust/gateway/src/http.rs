use crate::App;
use serde_json::{json, Value};
use std::fs;
use std::io::{Read, Write};
use std::net::TcpStream;
use std::path::{Path, PathBuf};
use std::sync::mpsc::Receiver;
use std::sync::Arc;
use std::thread;
use std::time::Duration;

pub fn handle(mut stream: TcpStream, app: Arc<App>, web: &Path) {
    let _ = stream.set_read_timeout(Some(Duration::from_secs(30)));
    let mut header = Vec::new();
    let mut byte = [0u8; 1];
    loop {
        if header.len() > 64 * 1024 { let _ = write_json(&mut stream, 400, &json!({"ok": false, "error": {"code": "VALIDATION", "message": "请求头过大"}})); return; }
        match stream.read(&mut byte) {
            Ok(0) | Err(_) => return,
            Ok(_) => header.push(byte[0]),
        }
        if header.ends_with(b"\r\n\r\n") { break; }
    }
    let text = String::from_utf8_lossy(&header);
    let mut lines = text.lines();
    let Some(start) = lines.next() else { return };
    let mut parts = start.split_whitespace();
    let method = parts.next().unwrap_or("");
    let target = parts.next().unwrap_or("/");
    let mut length = 0usize;
    for line in lines {
        if let Some(value) = line.split_once(':').filter(|(name, _)| name.eq_ignore_ascii_case("content-length")).map(|(_, value)| value.trim()) {
            length = value.parse().unwrap_or(0);
        }
    }
    if length > 1_000_000 { let _ = write_json(&mut stream, 400, &json!({"ok": false, "error": {"code": "VALIDATION", "message": "请求体过大"}})); return; }
    let mut body = vec![0u8; length];
    if length > 0 && stream.read_exact(&mut body).is_err() { return; }
    let path = target.split('?').next().unwrap_or("/");
    let path = if path.len() > 1 { path.trim_end_matches('/') } else { path };
    if method == "GET" && path == "/api/events" {
        let _ = write_sse(&mut stream, &app);
        return;
    }
    let result = route(method, path, &body, app, web);
    let _ = write_response(&mut stream, result);
}

fn route(method: &str, path: &str, body: &[u8], app: Arc<App>, web: &Path) -> Response {
    if method == "GET" && path == "/api/health" {
        return Response::json(200, json!({"ok": true, "service": "tela-gateway", "mode": "gateway", "engine": {"loaded": app.sidecar.engine == "tela", "detail": app.sidecar.detail}}));
    }
    if method == "GET" && path == "/api/state" {
        let store = app.store.lock().expect("state");
        return Response::json(200, store.public_state(crate::store::device_snapshot(&app.sidecar.engine, &app.sidecar.detail), &app.sidecar.engine));
    }
    if method == "GET" && path == "/api/device" {
        return Response::json(200, crate::store::device_snapshot(&app.sidecar.engine, &app.sidecar.detail));
    }
    if method == "GET" && path == "/api/version" {
        let store = app.store.lock().expect("state");
        return Response::json(200, store.public_state(json!({}), &app.sidecar.engine)["version"].clone());
    }
    if method == "GET" && path == "/api/commands/catalog" {
        return Response::json(200, catalog());
    }
    if method == "GET" && path == "/api/jobs" {
        let store = app.store.lock().expect("state");
        return Response::json(200, json!({"jobs": store.public_state(json!({}), &app.sidecar.engine)["jobs"]}));
    }
    if method == "GET" && path.starts_with("/api/jobs/") {
        let id = &path["/api/jobs/".len()..];
        let store = app.store.lock().expect("state");
        let jobs = store.public_state(json!({}), &app.sidecar.engine)["jobs"].clone();
        let found = jobs.as_array().and_then(|items| items.iter().find(|job| job["id"].as_str() == Some(id)).cloned());
        return match found {
            Some(job) => Response::json(200, json!({"job": job})),
            None => Response::fail(404, "NOT_FOUND", "没有这个任务"),
        };
    }
    if method == "GET" && path.starts_with("/api/assets/") {
        let name = &path["/api/assets/".len()..];
        let file = app.store.lock().expect("state").data.join("assets").join(name);
        if file.is_file() {
            let bytes = fs::read(&file).unwrap_or_default();
            let content_type = if name.ends_with(".bmp") { "image/bmp" } else if name.ends_with(".png") { "image/png" } else { "application/octet-stream" };
            return Response::bytes(200, content_type, bytes);
        }
        return Response::fail(404, "NOT_FOUND", "没有这个素材");
    }
    if method == "POST" && path == "/api/commands" {
        let payload: Value = match serde_json::from_slice(body) {
            Ok(value) => value,
            Err(_) => return Response::fail(400, "VALIDATION", "请求体不是 JSON"),
        };
        let action = payload.get("action").cloned().unwrap_or(json!({}));
        return dispatch(app, &action);
    }
    if method == "GET" {
        return static_file(web, path);
    }
    Response::fail(404, "NOT_FOUND", "没有这个接口")
}

fn dispatch(app: Arc<App>, action: &Value) -> Response {
    let kind = action.get("type").and_then(|item| item.as_str()).unwrap_or("");
    if kind == "generation.start" || (kind == "node.tool" && matches!(action.get("tool").and_then(|item| item.as_str()), Some("image.upscale" | "video.upscale"))) {
        return start_job(app.clone(), action);
    }
    if kind == "generation.stop" {
        let id = action.get("jobId").and_then(|item| item.as_str()).unwrap_or("");
        app.sidecar.cancel(id);
        app.store.lock().expect("state").finish_job(id, "stopped", None, None, 0, 0);
        app.publish(json!({"type": "generation.stopped", "jobId": id}));
        return Response::json(200, json!({"ok": true, "applied": "gateway", "revision": 0, "result": {"job": {"id": id, "status": "stopped"}}}));
    }
    if kind == "device.releaseVram" {
        let busy = app.store.lock().expect("state").gate_held();
        let released = if busy { false } else { app.sidecar.release_vram() };
        let device = crate::store::device_snapshot(&app.sidecar.engine, &app.sidecar.detail);
        app.publish(json!({"type": "device.updated", "device": device}));
        return Response::json(200, json!({"ok": true, "applied": "gateway", "revision": 0, "result": {"released": released || !busy, "jobContinues": busy}}));
    }
    let home = home_dir();
    let result = app.store.lock().expect("state").command(action, &home);
    match result {
        Ok(result) => Response::json(200, json!({"ok": true, "applied": "gateway", "revision": app.store.lock().expect("state").revision, "result": result})),
        Err((status, code, message)) => Response::fail(status, code, &message),
    }
}

fn start_job(app: Arc<App>, action: &Value) -> Response {
    if let Err((status, code, message)) = crate::store::validate_generation(action) {
        return Response::fail(status, code, &message);
    }
    let upscale = action.get("tool").and_then(|item| item.as_str()).unwrap_or("");
    let (checkpoint, steps, cfg, warnings, prompt, kind) = {
        let store = app.store.lock().expect("state");
        if upscale.is_empty() {
            let preset_id = action.get("presetId").and_then(|item| item.as_str()).unwrap_or("");
            let Some((checkpoint, steps, cfg, required)) = store.generation_args(preset_id) else {
                return Response::fail(404, "NOT_FOUND", "没有这个预设");
            };
            let warnings = crate::scan::missing(&required, &store.scan.folders).into_iter().map(|name| format!("缺少模型 {name}")).collect::<Vec<_>>();
            (checkpoint, steps, cfg, warnings, action.get("prompt").and_then(|item| item.as_str()).unwrap_or("").to_string(), action.get("kind").and_then(|item| item.as_str()).unwrap_or("image.t2i").to_string())
        } else {
            let engine = action.pointer("/params/engine").and_then(|item| item.as_str()).unwrap_or("");
            let scale = action.pointer("/params/scale").and_then(|item| item.as_i64()).unwrap_or(2);
            if !engine.is_empty() && engine != "relay-vsr" && engine != "seedvr2" {
                return Response::fail(400, "VALIDATION", "超分引擎只能是 relay-vsr 或 seedvr2");
            }
            if scale != 2 && scale != 4 {
                return Response::fail(400, "VALIDATION", "超分倍数只能是 2 或 4");
            }
            let upscaler = match (engine, scale) {
                ("relay-vsr", 4) => "relayvsr-x4",
                ("relay-vsr", _) => "relayvsr",
                ("seedvr2", _) => "seedvr2",
                _ => "",
            };
            (upscaler.to_string(), 1, 1.0, Vec::new(), String::new(), upscale.to_string())
        }
    };
    let job_id = match app.store.lock().expect("state").begin_job(&kind, action.get("presetId").and_then(|item| item.as_str()), &prompt, steps.max(1), warnings.clone()) {
        Ok(id) => id,
        Err((status, code, message)) => return Response::fail(status, code, &message),
    };
    app.publish(json!({"type": "generation.started", "jobId": job_id}));
    let upscaler = if upscale.is_empty() { String::new() } else { checkpoint.clone() };
    let checkpoint = if upscale.is_empty() { checkpoint } else { String::new() };
    let output_dir = app.store.lock().expect("state").data.join("assets");
    let dir = output_dir.display().to_string();
    let background = app.clone();
    let job_for_thread = job_id.clone();
    let prompt_for_thread = prompt.clone();
    thread::spawn(move || {
        let result = background.sidecar.render(&job_for_thread, &prompt_for_thread, steps, cfg, &checkpoint, &upscaler, &dir, |frame| {
            background.store.lock().expect("state").push_frame(&job_for_thread, &frame);
            background.publish(json!({"type": "preview.frame", "jobId": job_for_thread, "frame": {"index": frame.step, "step": frame.step, "totalSteps": frame.total, "imageUrl": frame.image}}));
        });
        let url = result.output_path.as_ref().and_then(|path| std::path::Path::new(path).file_name().map(|name| format!("/api/assets/{}", name.to_string_lossy())));
        let status = if result.stopped { "stopped" } else if result.error.is_some() { "error" } else { "completed" };
        background.store.lock().expect("state").finish_job(&job_for_thread, status, result.error.as_deref(), url.as_deref(), result.width, result.height);
        let event = if status == "completed" { "generation.completed" } else if status == "error" { "generation.stopped" } else { "generation.stopped" };
        background.publish(json!({"type": event, "jobId": job_for_thread, "error": result.error}));
    });
    Response::json(200, json!({"ok": true, "applied": "gateway", "revision": 0, "result": {"job": {"id": job_id, "status": "running"}}}))
}

impl App {
    pub fn publish(&self, event: Value) {
        self.events.lock().expect("events").push(event.clone());
        self.listeners.lock().expect("listeners").retain(|listener| listener.send(event.clone()).is_ok());
    }
}

fn catalog() -> Value {
    json!({
        "service": "tela-gateway",
        "protocol": 1,
        "transport": {"command": "POST /api/commands", "events": "GET /api/events", "state": "GET /api/state"},
        "actions": ["models.scan", "models.setRoot", "preset.copy", "preset.update", "settings.patch", "generation.start", "generation.stop", "node.tool", "device.releaseVram", "audio.dub", "prompt.optimize", "version.check", "canvas.undo", "canvas.redo"]
    })
}

fn static_file(web: &Path, path: &str) -> Response {
    if !web.is_dir() {
        return Response::fail(404, "NOT_FOUND", "没有这个接口");
    }
    let relative = path.trim_start_matches('/');
    let candidate = if relative.is_empty() { web.join("index.html") } else { web.join(relative) };
    let file = if candidate.is_file() { candidate } else { web.join("index.html") };
    match fs::read(&file) {
        Ok(bytes) => Response::bytes(200, mime(&file), bytes),
        Err(_) => Response::fail(404, "NOT_FOUND", "没有这个文件"),
    }
}

fn mime(path: &Path) -> &'static str {
    match path.extension().and_then(|item| item.to_str()) {
        Some("html") => "text/html; charset=utf-8",
        Some("js") => "text/javascript; charset=utf-8",
        Some("css") => "text/css; charset=utf-8",
        Some("svg") => "image/svg+xml",
        Some("json") => "application/json",
        _ => "application/octet-stream",
    }
}

fn home_dir() -> PathBuf {
    std::env::var_os("HOME").map(PathBuf::from).unwrap_or_else(|| PathBuf::from("/tmp"))
}

enum Response {
    Json { status: u16, body: Value },
    Raw { status: u16, content_type: &'static str, body: Vec<u8> },
}

impl Response {
    fn json(status: u16, body: Value) -> Self { Self::Json { status, body } }
    fn bytes(status: u16, content_type: &'static str, body: Vec<u8>) -> Self { Self::Raw { status, content_type, body } }
    fn fail(status: u16, code: &str, message: &str) -> Self {
        Self::json(status, json!({"ok": false, "error": {"code": code, "message": message}}))
    }
}

fn write_response(stream: &mut TcpStream, response: Response) -> std::io::Result<()> {
    match response {
        Response::Json { status, body } => write_json(stream, status, &body),
        Response::Raw { status, content_type, body } => {
            write!(stream, "HTTP/1.1 {status} {}\r\ncontent-type: {content_type}\r\ncontent-length: {}\r\ncache-control: no-store\r\nconnection: close\r\n\r\n", reason(status), body.len())?;
            stream.write_all(&body)
        }
    }
}

fn write_json(stream: &mut TcpStream, status: u16, body: &Value) -> std::io::Result<()> {
    let bytes = serde_json::to_vec(body).unwrap_or_default();
    write!(stream, "HTTP/1.1 {status} {}\r\ncontent-type: application/json; charset=utf-8\r\ncontent-length: {}\r\ncache-control: no-store\r\nconnection: close\r\n\r\n", reason(status), bytes.len())?;
    stream.write_all(&bytes)
}

fn write_sse(stream: &mut TcpStream, app: &App) -> std::io::Result<()> {
    let (tx, rx): (std::sync::mpsc::Sender<Value>, Receiver<Value>) = std::sync::mpsc::channel();
    {
        let events = app.events.lock().expect("events");
        for event in events.iter() {
            let _ = tx.send(event.clone());
        }
        app.listeners.lock().expect("listeners").push(tx);
    }
    write!(stream, "HTTP/1.1 200 OK\r\ncontent-type: text/event-stream; charset=utf-8\r\ncache-control: no-cache\r\nconnection: keep-alive\r\n\r\n")?;
    stream.flush()?;
    let _ = stream.set_read_timeout(Some(Duration::from_secs(1)));
    loop {
        match rx.recv_timeout(Duration::from_secs(15)) {
            Ok(event) => {
                let name = event.get("type").and_then(|item| item.as_str()).unwrap_or("message");
                write!(stream, "event: {name}\ndata: {event}\n\n")?;
                stream.flush()?;
            }
            Err(std::sync::mpsc::RecvTimeoutError::Timeout) => {
                write!(stream, ": keep-alive\n\n")?;
                if stream.flush().is_err() { break; }
            }
            Err(std::sync::mpsc::RecvTimeoutError::Disconnected) => break,
        }
    }
    Ok(())
}

fn reason(status: u16) -> &'static str {
    match status {
        200 => "OK",
        400 => "Bad Request",
        404 => "Not Found",
        409 => "Conflict",
        500 => "Internal Server Error",
        _ => "OK",
    }
}
