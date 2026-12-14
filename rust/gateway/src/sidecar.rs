use serde_json::{json, Value};
use std::io::{BufRead, BufReader, Write};
use std::path::PathBuf;
use std::process::{Child, Command, Stdio};
use std::sync::mpsc::{self, Receiver, Sender};
use std::thread;
use std::time::Duration;

pub struct Preview {
    pub step: i32,
    pub total: i32,
    pub image: String,
}

pub struct RenderResult {
    pub engine: String,
    pub stopped: bool,
    pub error: Option<String>,
    pub output_path: Option<String>,
    pub width: i32,
    pub height: i32,
}

enum Cmd {
    Render { job_id: String, prompt: String, steps: i32, cfg: f64, checkpoint: String, upscaler: String, output_dir: String, preview: Sender<Preview>, done: Sender<RenderResult> },
    Cancel { job_id: String },
    Release { done: Sender<bool> },
}

pub struct Sidecar {
    tx: Sender<Cmd>,
    pub engine: String,
    pub detail: String,
}

impl Sidecar {
    pub fn spawn(bin: PathBuf, models: Option<&str>) -> Result<Self, String> {
        let mut command = Command::new(&bin);
        command.stdin(Stdio::piped()).stdout(Stdio::piped()).stderr(Stdio::null());
        if let Some(models) = models {
            command.env("TELA_MODELS", models);
            command.env("COMFYUI_MODELS", models);
        }
        if let Ok(library) = std::env::var("TELA_LIBRARY") {
            command.env("TELA_LIBRARY", library);
        }
        let mut child = command.spawn().map_err(|error| format!("无法启动 sidecar {}: {error}", bin.display()))?;
        let stdin = child.stdin.take().ok_or("sidecar 没有标准输入")?;
        let stdout = child.stdout.take().ok_or("sidecar 没有标准输出")?;
        let (tx, rx) = mpsc::channel();
        let (ready_tx, ready_rx) = mpsc::channel();
        thread::spawn(move || run(child, stdin, stdout, rx, ready_tx));
        let ready = ready_rx.recv_timeout(Duration::from_secs(5)).unwrap_or_else(|_| json!({"engine":"stub","detail":"sidecar 没有按时就绪"}));
        Ok(Self {
            tx,
            engine: ready.get("engine").and_then(|item| item.as_str()).unwrap_or("stub").to_string(),
            detail: ready.get("detail").and_then(|item| item.as_str()).unwrap_or("").to_string(),
        })
    }

    pub fn render(&self, job_id: &str, prompt: &str, steps: i32, cfg: f64, checkpoint: &str, upscaler: &str, output_dir: &str, mut on_preview: impl FnMut(Preview)) -> RenderResult {
        let (preview_tx, preview_rx) = mpsc::channel();
        let (done_tx, done_rx) = mpsc::channel();
        let command = Cmd::Render {
            job_id: job_id.to_string(),
            prompt: prompt.to_string(),
            steps,
            cfg,
            checkpoint: checkpoint.to_string(),
            upscaler: upscaler.to_string(),
            output_dir: output_dir.to_string(),
            preview: preview_tx,
            done: done_tx,
        };
        if self.tx.send(command).is_err() {
            return RenderResult { engine: self.engine.clone(), stopped: false, error: Some("sidecar 已退出".into()), output_path: None, width: 0, height: 0 };
        }
        let started = std::time::Instant::now();
        loop {
            if started.elapsed() > Duration::from_secs(30 * 60) {
                self.cancel(job_id);
                return RenderResult { engine: self.engine.clone(), stopped: false, error: Some("推理超时".into()), output_path: None, width: 0, height: 0 };
            }
            match preview_rx.recv_timeout(Duration::from_millis(200)) {
                Ok(frame) => on_preview(frame),
                Err(mpsc::RecvTimeoutError::Timeout) => {
                    if let Ok(result) = done_rx.try_recv() {
                        while let Ok(frame) = preview_rx.try_recv() {
                            on_preview(frame);
                        }
                        return result;
                    }
                }
                Err(mpsc::RecvTimeoutError::Disconnected) => {
                    while let Ok(frame) = preview_rx.try_recv() {
                        on_preview(frame);
                    }
                    return done_rx.recv_timeout(Duration::from_secs(2)).unwrap_or(RenderResult {
                        engine: self.engine.clone(),
                        stopped: false,
                        error: Some("sidecar 中断了预览".into()),
                        output_path: None,
                        width: 0,
                        height: 0,
                    });
                }
            }
        }
    }

    pub fn cancel(&self, job_id: &str) {
        let _ = self.tx.send(Cmd::Cancel { job_id: job_id.to_string() });
    }

    pub fn release_vram(&self) -> bool {
        let (done_tx, done_rx) = mpsc::channel();
        if self.tx.send(Cmd::Release { done: done_tx }).is_err() {
            return false;
        }
        done_rx.recv_timeout(Duration::from_secs(10)).unwrap_or(false)
    }
}

fn run(mut child: Child, mut stdin: std::process::ChildStdin, stdout: std::process::ChildStdout, rx: Receiver<Cmd>, ready: Sender<Value>) {
    let (line_tx, line_rx) = mpsc::channel();
    let stdout = BufReader::new(stdout);
    thread::spawn(move || {
        for line in stdout.lines() {
            let Ok(line) = line else { break };
            if line_tx.send(line).is_err() {
                break;
            }
        }
    });
    if let Ok(line) = line_rx.recv_timeout(Duration::from_secs(5)) {
        if let Ok(value) = serde_json::from_str::<Value>(&line) {
            let _ = ready.send(value);
        }
    }
    let mut active: Option<Active> = None;
    let mut pending_vram: Option<Sender<bool>> = None;
    loop {
        if let Ok(command) = rx.try_recv() {
            match command {
                Cmd::Cancel { job_id } => {
                    let _ = writeln!(stdin, "{}", json!({"op":"cancel","job_id": job_id}));
                    let _ = stdin.flush();
                }
                Cmd::Release { done } => {
                    let _ = writeln!(stdin, "{}", json!({"op":"release_vram"}));
                    let _ = stdin.flush();
                    pending_vram = Some(done);
                }
                Cmd::Render { job_id, prompt, steps, cfg, checkpoint, upscaler, output_dir, preview, done } => {
                    let message = json!({"op":"render","job_id": job_id, "prompt": prompt, "steps": steps, "cfg": cfg, "checkpoint": checkpoint, "upscaler": upscaler, "output_dir": output_dir});
                    if writeln!(stdin, "{message}").and_then(|_| stdin.flush()).is_err() {
                        let _ = done.send(RenderResult { engine: "stub".into(), stopped: false, error: Some("无法写入 sidecar".into()), output_path: None, width: 0, height: 0 });
                        break;
                    }
                    active = Some(Active { job_id, preview, done, output_path: None, width: 0, height: 0 });
                }
            }
        }
        match line_rx.recv_timeout(Duration::from_millis(50)) {
            Ok(line) => {
                let Ok(event) = serde_json::from_str::<Value>(&line) else { continue };
                if let Some(current) = active.as_mut() {
                    if event.get("jobId").and_then(|item| item.as_str()).is_some_and(|id| id != current.job_id) {
                        continue;
                    }
                    match event.get("op").and_then(|item| item.as_str()) {
                        Some("preview") => {
                            let _ = current.preview.send(Preview {
                                step: event.get("step").and_then(|item| item.as_i64()).unwrap_or(0) as i32,
                                total: event.get("total").and_then(|item| item.as_i64()).unwrap_or(0) as i32,
                                image: event.get("image").and_then(|item| item.as_str()).unwrap_or("").to_string(),
                            });
                        }
                        Some("output") => {
                            if let Some(path) = event.get("path").and_then(|item| item.as_str()) {
                                current.output_path = Some(path.to_string());
                                current.width = event.get("width").and_then(|item| item.as_i64()).unwrap_or(0) as i32;
                                current.height = event.get("height").and_then(|item| item.as_i64()).unwrap_or(0) as i32;
                            }
                        }
                        Some("done") => {
                            let current = active.take().unwrap();
                            let _ = current.done.send(RenderResult { engine: event.get("engine").and_then(|item| item.as_str()).unwrap_or("stub").into(), stopped: false, error: None, output_path: current.output_path, width: current.width, height: current.height });
                        }
                        Some("stopped") => {
                            let current = active.take().unwrap();
                            let _ = current.done.send(RenderResult { engine: event.get("engine").and_then(|item| item.as_str()).unwrap_or("stub").into(), stopped: true, error: None, output_path: current.output_path, width: current.width, height: current.height });
                        }
                        Some("error") => {
                            let current = active.take().unwrap();
                            let _ = current.done.send(RenderResult { engine: "stub".into(), stopped: false, error: Some(event.get("message").and_then(|item| item.as_str()).unwrap_or("推理失败").into()), output_path: current.output_path, width: current.width, height: current.height });
                        }
                        Some("vram") => {
                            if let Some(done) = pending_vram.take() {
                                let _ = done.send(event.get("ok").and_then(|item| item.as_bool()) == Some(true));
                            }
                        }
                        _ => {}
                    }
                } else if event.get("op").and_then(|item| item.as_str()) == Some("vram") {
                    if let Some(done) = pending_vram.take() {
                        let _ = done.send(event.get("ok").and_then(|item| item.as_bool()) == Some(true));
                    }
                }
            }
            Err(mpsc::RecvTimeoutError::Timeout) => {
                if child.try_wait().ok().flatten().is_some() {
                    if let Some(current) = active.take() {
                        let _ = current.done.send(RenderResult { engine: "stub".into(), stopped: false, error: Some("sidecar 进程退出了".into()), output_path: current.output_path.clone(), width: current.width, height: current.height });
                    }
                    break;
                }
            }
            Err(mpsc::RecvTimeoutError::Disconnected) => break,
        }
    }
}

struct Active {
    job_id: String,
    preview: Sender<Preview>,
    done: Sender<RenderResult>,
    output_path: Option<String>,
    width: i32,
    height: i32,
}

pub fn sidecar_path() -> PathBuf {
    if let Ok(path) = std::env::var("TELA_SIDECAR") {
        if !path.is_empty() {
            return PathBuf::from(path);
        }
    }
    let name = if cfg!(windows) { "tela-sidecar.exe" } else { "tela-sidecar" };
    std::env::current_exe().ok().and_then(|exe| exe.parent().map(|dir| dir.join(name))).unwrap_or_else(|| PathBuf::from(name))
}
