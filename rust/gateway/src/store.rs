use crate::scan::{self, IndexedFile, Scan};
use crate::sidecar::Preview;
use serde_json::{json, Value};
use std::fs;
use std::path::{Path, PathBuf};
use std::time::{SystemTime, UNIX_EPOCH};

#[derive(Clone, serde::Serialize, serde::Deserialize)]
#[serde(rename_all = "camelCase")]
struct Preset {
    id: String,
    name: String,
    tier: String,
    read_only: bool,
    task: String,
    base_model: String,
    quantization: String,
    vae: String,
    sampling: Sampling,
    loras: Vec<Lora>,
    required_models: Vec<String>,
}

#[derive(Clone, serde::Serialize, serde::Deserialize)]
struct Sampling { steps: i32, cfg: f64 }

#[derive(Clone, serde::Serialize, serde::Deserialize)]
struct Lora { name: String, strength: f64 }

#[derive(Clone)]
#[allow(dead_code)]
struct Snap { presets: Vec<Preset>, settings: Value, root: String }

pub struct Store {
    pub data: PathBuf,
    presets: Vec<Preset>,
    settings: Value,
    voices: Value,
    takes: Vec<Value>,
    jobs: Vec<Value>,
    pub scan: Scan,
    pub revision: u64,
    undo: Vec<Snap>,
    redo: Vec<Snap>,
    gate: Option<String>,
    seq: u64,
}

impl Store {
    pub fn load(data: PathBuf, home: &Path) -> Self {
        fs::create_dir_all(data.join("assets")).ok();
        fs::create_dir_all(data.join("presets")).ok();
        let settings = read_json(&data.join("settings.json")).unwrap_or_else(default_settings);
        let presets = read_json(&data.join("presets").join("presets.json")).unwrap_or_else(default_presets);
        let voices = read_json(&data.join("voices.json")).unwrap_or_else(default_voices);
        let saved = settings["preferences"]["comfyRoot"].as_str().unwrap_or("");
        let scan = scan::scan(None, saved, home);
        Self { data, presets, settings, voices, takes: Vec::new(), jobs: Vec::new(), scan, revision: 0, undo: Vec::new(), redo: Vec::new(), gate: None, seq: 1 }
    }

    pub fn public_state(&self, device: Value, engine: &str) -> Value {
        let presets = self.presets.iter().map(|preset| {
            let mut value = serde_json::to_value(preset).unwrap_or(json!({}));
            value["missing"] = json!(scan::missing(&preset.required_models, &self.scan.folders));
            value["resolvedCheckpoint"] = json!(self.checkpoint_for_preset(preset));
            value
        }).collect::<Vec<_>>();
        json!({
            "service": "tela-gateway",
            "mode": "gateway",
            "revision": self.revision,
            "version": version(engine),
            "device": device,
            "gate": {"holder": self.gate, "kind": self.gate.as_ref().map(|_| "generation")},
            "presets": presets,
            "models": models_json(&self.scan),
            "settings": public_settings(&self.settings),
            "voices": self.voices,
            "takes": self.takes,
            "jobs": self.jobs,
            "canvas": {"nodes": [], "connections": [], "viewport": {"x": 0, "y": 0, "k": 1}, "selection": {"nodeIds": [], "connectionId": null}},
            "history": {"canUndo": !self.undo.is_empty(), "canRedo": !self.redo.is_empty()},
        })
    }

    pub fn command(&mut self, action: &Value, home: &Path) -> Result<Value, (u16, &'static str, String)> {
        let kind = action.get("type").and_then(|item| item.as_str()).unwrap_or("");
        match kind {
            "models.scan" | "models.setRoot" => {
                self.remember();
                let manual = action.get("comfyRoot").and_then(|item| item.as_str()).or_else(|| action.get("path").and_then(|item| item.as_str()));
                self.scan = scan::scan(manual, "", home);
                if let Some(root) = manual {
                    self.settings["preferences"]["comfyRoot"] = json!(root);
                    self.save_settings();
                }
                self.revision += 1;
                Ok(json!({"models": models_json(&self.scan)}))
            }
            "preset.copy" => {
                self.remember();
                let id = required_str(action, "presetId")?;
                let source = self.presets.iter().find(|item| item.id == id).cloned().ok_or((404, "NOT_FOUND", "没有这个预设".into()))?;
                let mut copy = source;
                copy.id = self.next_id("preset");
                copy.tier = "mine".into();
                copy.read_only = false;
                copy.name = format!("我的 · {}", copy.name.trim_start_matches("官方 · "));
                self.presets.push(copy.clone());
                self.save_presets();
                self.revision += 1;
                let mut value = serde_json::to_value(&copy).unwrap_or(json!({}));
                value["missing"] = json!(scan::missing(&copy.required_models, &self.scan.folders));
                Ok(json!({"preset": value}))
            }
            "preset.update" => {
                let id = required_str(action, "presetId")?;
                let preset = self.presets.iter().find(|item| item.id == id).ok_or((404, "NOT_FOUND", "没有这个预设".into()))?;
                if preset.read_only {
                    return Err((409, "CONFLICT", "内置和随包预设只读，请先复制到我的".into()));
                }
                if action.get("steps").is_none() && action.get("cfg").is_none() && action.get("loras").is_none() {
                    return Err((400, "VALIDATION", "没有要修改的采样参数".into()));
                }
                let loras = action.get("loras").cloned().unwrap_or(json!([]));
                let count = loras.as_array().map(|items| items.len()).unwrap_or(0);
                if count > 2 {
                    return Err((400, "VALIDATION", "LoRA 最多 2 个".into()));
                }
                if let Some(steps) = action.get("steps").and_then(|item| item.as_i64()) {
                    if !(1..=100).contains(&steps) { return Err((400, "VALIDATION", "步数要在 1 到 100".into())); }
                }
                if let Some(cfg) = action.get("cfg").and_then(|item| item.as_f64()) {
                    if !(0.0..=30.0).contains(&cfg) { return Err((400, "VALIDATION", "cfg 要在 0 到 30".into())); }
                }
                self.remember();
                let preset = self.presets.iter_mut().find(|item| item.id == id).unwrap();
                if let Some(steps) = action.get("steps").and_then(|item| item.as_i64()) {
                    preset.sampling.steps = steps as i32;
                }
                if let Some(cfg) = action.get("cfg").and_then(|item| item.as_f64()) {
                    preset.sampling.cfg = cfg;
                }
                if let Some(items) = loras.as_array() {
                    preset.loras = items.iter().filter_map(|item| {
                        Some(Lora { name: item.get("name")?.as_str()?.to_string(), strength: item.get("strength").and_then(|value| value.as_f64()).unwrap_or(1.0) })
                    }).collect();
                }
                self.save_presets();
                self.revision += 1;
                Ok(json!({"preset": self.presets.iter().find(|item| item.id == id)}))
            }
            "settings.patch" => {
                self.remember();
                patch_settings(&mut self.settings, action)?;
                self.save_settings();
                self.revision += 1;
                Ok(json!({"settings": public_settings(&self.settings)}))
            }
            "canvas.undo" => self.step(true),
            "canvas.redo" => self.step(false),
            "device.releaseVram" => Ok(json!({"released": true, "jobContinues": self.gate.is_some()})),
            "version.check" => Ok(version("")),
            "prompt.optimize" => {
                let id = required_str(action, "templateId")?;
                let prompt = required_str(action, "prompt")?;
                let templates = self.settings["templates"].as_array().ok_or((400, "VALIDATION", "没有提示词模板".into()))?;
                let template = templates.iter().find(|item| item["id"].as_str() == Some(&id)).ok_or((404, "NOT_FOUND", "没有这个提示词模板".into()))?;
                let body = template["body"].as_str().unwrap_or("");
                Ok(json!({"templateId": id, "prompt": body.replace("{{prompt}}", &prompt)}))
            }
            "audio.dub" => {
                let voice = required_str(action, "voiceId")?;
                let known = self.voices.as_array().is_some_and(|items| items.iter().any(|item| item["id"].as_str() == Some(&voice)));
                if !known { return Err((404, "NOT_FOUND", "音色库里没有这个音色".into())); }
                let mut line = required_str(action, "text")?;
                if let Some(token) = action.get("interjection").and_then(|item| item.as_str()) {
                    line.push_str(&format!("({token})"));
                }
                if let Some(pause) = action.get("pauseSeconds").and_then(|item| item.as_f64()) {
                    line.push_str(&format!("<#{pause}#>"));
                }
                let id = self.next_id("take");
                let url = format!("/api/assets/{id}.txt");
                let _ = fs::write(self.data.join("assets").join(format!("{id}.txt")), &line);
                let take = json!({"id": id, "voiceId": voice, "line": line, "emotion": action.get("emotion"), "speed": action.get("speed"), "intensity": action.get("intensity"), "url": url});
                self.takes.insert(0, take.clone());
                Ok(json!({"take": take}))
            }
            "generation.start" | "node.tool" => Err((500, "FAILED", "生成要走闸门".into())),
            other if other.starts_with("canvas.") => Err((409, "CONFLICT", "打开中的画布仍由上游命令层修改。网关不保存第二份画布。".into())),
            _ => Err((400, "VALIDATION", format!("不认识的动作 {kind}"))),
        }
    }

    pub fn begin_job(&mut self, kind: &str, preset_id: Option<&str>, prompt: &str, total: i32, warnings: Vec<String>) -> Result<String, (u16, &'static str, String)> {
        if self.gate.is_some() {
            return Err((409, "BUSY", "GPU 闸门正被占用，先停止当前任务".into()));
        }
        if let Some(images) = warnings.iter().find(|item| item.starts_with("refs:")) {
            let _ = images;
        }
        let id = self.next_id("job");
        self.gate = Some(id.clone());
        self.jobs.insert(0, json!({
            "id": id, "kind": kind, "presetId": preset_id, "prompt": prompt, "nodeId": null,
            "status": "running", "frames": [], "totalSteps": total, "warnings": warnings,
            "createdAt": now(),
        }));
        self.jobs.truncate(20);
        self.revision += 1;
        Ok(id)
    }

    pub fn push_frame(&mut self, job_id: &str, frame: &Preview) {
        if let Some(job) = self.jobs.iter_mut().find(|job| job["id"].as_str() == Some(job_id)) {
            let frames = job["frames"].as_array_mut().unwrap();
            frames.push(json!({"index": frames.len(), "step": frame.step, "totalSteps": frame.total, "imageUrl": frame.image}));
        }
    }

    pub fn finish_job(&mut self, job_id: &str, status: &str, error: Option<&str>, result_url: Option<&str>, width: i32, height: i32) {
        if let Some(job) = self.jobs.iter_mut().find(|job| job["id"].as_str() == Some(job_id)) {
            let current = job["status"].as_str().unwrap_or("");
            if current != "stopped" && current != "error" {
                job["status"] = json!(status);
            }
            if let Some(error) = error {
                job["error"] = json!(error);
                if job["status"] != "stopped" {
                    job["status"] = json!("error");
                }
            }
            if let Some(url) = result_url {
                job["resultUrl"] = json!(url);
                job["resultWidth"] = json!(width);
                job["resultHeight"] = json!(height);
            }
        }
        if self.gate.as_deref() == Some(job_id) {
            self.gate = None;
        }
        self.revision += 1;
    }

    pub fn gate_held(&self) -> bool { self.gate.is_some() }

    pub(crate) fn preset(&self, id: &str) -> Option<&Preset> {
        self.presets.iter().find(|item| item.id == id)
    }

    pub fn generation_args(&self, id: &str) -> Option<(String, i32, f64, Vec<String>)> {
        let preset = self.preset(id)?.clone();
        let checkpoint = self.checkpoint_for(&preset).unwrap_or_default();
        Some((checkpoint, preset.sampling.steps, preset.sampling.cfg, preset.required_models.clone()))
    }

    fn checkpoint_for(&self, preset: &Preset) -> Option<String> {
        let chosen = self.settings["preferences"]["checkpointPath"].as_str().unwrap_or("").trim();
        if !chosen.is_empty() && Path::new(chosen).is_file() {
            return Some(chosen.to_string());
        }
        scan::resolve_checkpoint(&preset.task, &preset.required_models, &self.scan.folders)
    }

    fn checkpoint_for_preset(&self, preset: &Preset) -> Option<String> {
        self.checkpoint_for(preset)
    }

    fn remember(&mut self) {
        self.undo.push(Snap { presets: self.presets.clone(), settings: self.settings.clone(), root: self.scan.selected_root.clone() });
        self.redo.clear();
    }

    fn step(&mut self, undo: bool) -> Result<Value, (u16, &'static str, String)> {
        let from = if undo { &mut self.undo } else { &mut self.redo };
        let snap = from.pop().ok_or((409, "CONFLICT", if undo { "没有可撤销的操作" } else { "没有可重做的操作" }.into()))?;
        let current = Snap { presets: self.presets.clone(), settings: self.settings.clone(), root: self.scan.selected_root.clone() };
        if undo { self.redo.push(current); } else { self.undo.push(current); }
        self.presets = snap.presets;
        self.settings = snap.settings;
        self.save_presets();
        self.save_settings();
        self.revision += 1;
        Ok(json!({"direction": if undo { "undo" } else { "redo" }}))
    }

    fn next_id(&mut self, prefix: &str) -> String {
        self.seq += 1;
        format!("{prefix}-{}-{}", now_ms(), self.seq)
    }

    fn save_presets(&self) {
        let _ = write_json(&self.data.join("presets").join("presets.json"), &self.presets);
    }
    fn save_settings(&self) {
        let _ = write_json(&self.data.join("settings.json"), &self.settings);
    }
}

pub fn validate_generation(action: &Value) -> Result<(), (u16, &'static str, String)> {
    let images = action.pointer("/references/images").and_then(|item| item.as_array()).map(|items| items.len()).unwrap_or(0);
    let videos = action.pointer("/references/videos").and_then(|item| item.as_array()).map(|items| items.len()).unwrap_or(0);
    let audios = action.pointer("/references/audios").and_then(|item| item.as_array()).map(|items| items.len()).unwrap_or(0);
    if images > 9 || videos > 3 || audios > 6 {
        return Err((400, "VALIDATION", "参考数量超过上限：9 张图、3 段视频、6 段音频".into()));
    }
    Ok(())
}

fn models_json(scan: &Scan) -> Value {
    json!({
        "selectedRoot": scan.selected_root,
        "selectedSource": scan.selected_source,
        "candidates": scan.candidates,
        "extraModelPaths": scan.extra,
        "folders": scan.folders.iter().map(|(name, files)| json!({"name": name, "files": files.iter().map(file_json).collect::<Vec<_>>()})).collect::<Vec<_>>(),
        "scannedAt": now(),
    })
}

fn file_json(file: &IndexedFile) -> Value {
    json!({"name": file.name, "bytes": file.bytes, "path": file.path})
}

fn public_settings(settings: &Value) -> Value {
    let mut copy = settings.clone();
    if let Some(api) = copy.get_mut("api") {
        mask(api, "promptOptimizer");
        mask(api, "minimax");
    }
    copy
}

fn mask(api: &mut Value, key: &str) {
    if let Some(section) = api.get_mut(key) {
        let set = section.get("apiKey").and_then(|item| item.as_str()).is_some_and(|value| !value.is_empty());
        section["apiKeySet"] = json!(set);
        if let Some(object) = section.as_object_mut() {
            object.remove("apiKey");
        }
    }
}

fn patch_settings(settings: &mut Value, action: &Value) -> Result<(), (u16, &'static str, String)> {
    match action.get("section").and_then(|item| item.as_str()).unwrap_or("") {
        "api" => {
            let value = action.get("value").cloned().unwrap_or(json!({}));
            merge_api(&mut settings["api"]["promptOptimizer"], &value["promptOptimizer"]);
            merge_api(&mut settings["api"]["minimax"], &value["minimax"]);
            Ok(())
        }
        "preferences" => {
            let value = action.get("value").cloned().unwrap_or(json!({}));
            if let Some(object) = value.as_object() {
                for (key, item) in object {
                    settings["preferences"][key] = item.clone();
                }
            }
            Ok(())
        }
        "templates" => {
            let value = action.get("value").cloned().unwrap_or(json!([]));
            let Some(items) = value.as_array() else { return Err((400, "VALIDATION", "模板格式不对".into())); };
            let current = settings["templates"].as_array().cloned().unwrap_or_default();
            if items.len() != current.len() { return Err((400, "VALIDATION", "不能增删提示词模板".into())); }
            settings["templates"] = json!(items);
            Ok(())
        }
        _ => Err((400, "VALIDATION", "不认识的设置分区".into())),
    }
}

fn merge_api(slot: &mut Value, patch: &Value) {
    if !patch.is_object() { return; }
    for key in ["baseUrl", "model", "region"] {
        if let Some(value) = patch.get(key) { slot[key] = value.clone(); }
    }
    if let Some(key) = patch.get("apiKey").and_then(|item| item.as_str()) {
        if !key.is_empty() { slot["apiKey"] = json!(key); }
    }
}

fn version(engine: &str) -> Value {
    json!({
        "current": "0.2.0-gateway",
        "latest": "0.2.0-gateway",
        "updateAvailable": false,
        "channel": "gateway",
        "note": if engine == "tela" { "已加载 libtela ABI 5。" } else { "没有加载到 libtela，推理使用 sidecar 里的回退预览。ABI 定义见 sfumato-ai/tela engine.h（版本 5）。" },
    })
}

fn default_settings() -> Value {
    json!({
        "api": {"promptOptimizer": {"baseUrl": "", "model": "", "apiKey": ""}, "minimax": {"region": "cn", "model": "speech-2.8-hd", "apiKey": ""}},
        "preferences": {"modelDir": "models", "comfyRoot": "", "checkpointPath": "", "defaultImageCount": 1, "centerOnSelect": true, "maxSimultaneousVideos": 2},
        "templates": [
            {"id": "tpl-t2i", "name": "文生图", "workflow": "t2i", "body": "请按「文生图」改写提示词。\n{{prompt}}", "customized": false},
            {"id": "tpl-edit", "name": "改图", "workflow": "edit", "body": "请按「改图」改写提示词。\n{{prompt}}", "customized": false},
            {"id": "tpl-t2v", "name": "文生视频", "workflow": "t2v", "body": "请按「文生视频」改写提示词。\n{{prompt}}", "customized": false},
            {"id": "tpl-ref2va", "name": "全能参考", "workflow": "ref2va", "body": "请按「Ref2VA」改写提示词。\n{{prompt}}", "customized": false},
            {"id": "tpl-reverse", "name": "反推提示词", "workflow": "reverse", "body": "请按「反推」改写提示词。\n{{prompt}}", "customized": false}
        ]
    })
}

fn default_presets() -> Vec<Preset> {
    vec![
        preset("builtin-h3-t2i", "H3 Image 文生图", "builtin", true, "t2i", "h3-image", 20, 4.0, &["h3-image-int8.safetensors", "h3-vae.safetensors"]),
        preset("official-fasth3", "官方 · FastH3 8 步", "bundled", true, "t2i", "fasth3", 8, 1.0, &["fasth3-q8.safetensors", "h3-vae.safetensors"]),
        preset("official-ref2va", "官方 · 全能参考 INT8", "bundled", true, "ref2va", "h3-ref", 16, 3.5, &["h3-ref-int8.safetensors", "h3-vae.safetensors"]),
        preset("official-edit", "官方 · H3-Image INT8 改图", "bundled", true, "edit", "h3-image", 12, 2.5, &["h3-image-int8.safetensors", "h3-vae.safetensors"]),
    ]
}

fn preset(id: &str, name: &str, tier: &str, read_only: bool, task: &str, base: &str, steps: i32, cfg: f64, required: &[&str]) -> Preset {
    Preset {
        id: id.into(), name: name.into(), tier: tier.into(), read_only, task: task.into(), base_model: base.into(),
        quantization: "INT8".into(), vae: "h3-vae.safetensors".into(), sampling: Sampling { steps, cfg }, loras: Vec::new(),
        required_models: required.iter().map(|item| (*item).to_string()).collect(),
    }
}

fn default_voices() -> Value {
    json!([
        {"id": "voice-narrator", "name": "旁白", "tags": ["未分组"], "description": "中性、成年、语速平稳"},
        {"id": "voice-warm", "name": "暖声", "tags": ["角色"], "description": "女声、青年、柔和"}
    ])
}

fn required_str(action: &Value, key: &str) -> Result<String, (u16, &'static str, String)> {
    action.get(key).and_then(|item| item.as_str()).filter(|value| !value.is_empty()).map(|value| value.to_string()).ok_or((400, "VALIDATION", format!("缺少 {key}")))
}

fn read_json<T: serde::de::DeserializeOwned>(path: &Path) -> Option<T> {
    let text = fs::read_to_string(path).ok()?;
    serde_json::from_str(&text).ok()
}

fn write_json<T: serde::Serialize>(path: &Path, value: &T) -> std::io::Result<()> {
    if let Some(parent) = path.parent() { fs::create_dir_all(parent)?; }
    fs::write(path, serde_json::to_vec_pretty(value).unwrap_or_default())
}

pub fn now() -> String {
    let secs = SystemTime::now().duration_since(UNIX_EPOCH).map(|item| item.as_secs()).unwrap_or(0);
    format!("{secs}")
}

fn now_ms() -> u128 {
    SystemTime::now().duration_since(UNIX_EPOCH).map(|item| item.as_millis()).unwrap_or(0)
}

pub fn device_snapshot(engine: &str, detail: &str) -> Value {
    let (ram_used, ram_total) = meminfo();
    let gpu = nvidia();
    let cpu = cpu_percent();
    json!({
        "gpuName": gpu.as_ref().map(|item| item.0.clone()).unwrap_or_else(|| "没有检测到 nvidia-smi".into()),
        "cpuPercent": cpu,
        "gpuPercent": gpu.as_ref().map(|item| item.1).unwrap_or(0),
        "vramUsedMb": gpu.as_ref().map(|item| item.2).unwrap_or(0),
        "vramTotalMb": gpu.as_ref().map(|item| item.3).unwrap_or(0),
        "ramUsedMb": ram_used,
        "ramTotalMb": ram_total,
        "temperatureC": gpu.as_ref().map(|item| item.4).unwrap_or(0),
        "processes": [
            {"name": "tela-gateway", "role": "gateway"},
            {"name": "tela-sidecar", "role": "sidecar", "resident": true},
            {"name": if engine == "tela" { "libtela" } else { "engine-stub" }, "role": "other", "resident": engine == "tela"}
        ],
        "engineDetail": detail,
    })
}

fn meminfo() -> (u64, u64) {
    if let Some(windows) = windows_memory() {
        return windows;
    }
    let Ok(text) = fs::read_to_string("/proc/meminfo") else { return (0, 0) };
    let mut total = 0u64;
    let mut available = 0u64;
    for line in text.lines() {
        if let Some(rest) = line.strip_prefix("MemTotal:") { total = kb(rest); }
        if let Some(rest) = line.strip_prefix("MemAvailable:") { available = kb(rest); }
    }
    let used = total.saturating_sub(available) / 1024;
    (used, total / 1024)
}

fn windows_memory() -> Option<(u64, u64)> {
    if !cfg!(windows) { return None; }
    let output = std::process::Command::new("wmic").args(["OS", "get", "FreePhysicalMemory,TotalVisibleMemorySize", "/value"]).output().ok()?;
    if !output.status.success() { return None; }
    let text = String::from_utf8_lossy(&output.stdout);
    let mut total = 0u64;
    let mut free = 0u64;
    for line in text.lines() {
        if let Some(value) = line.strip_prefix("TotalVisibleMemorySize=") { total = value.trim().parse().unwrap_or(0); }
        if let Some(value) = line.strip_prefix("FreePhysicalMemory=") { free = value.trim().parse().unwrap_or(0); }
    }
    if total == 0 { return None; }
    Some((total.saturating_sub(free) / 1024, total / 1024))
}

fn kb(text: &str) -> u64 {
    text.split_whitespace().next().and_then(|item| item.parse().ok()).unwrap_or(0)
}

fn cpu_percent() -> u32 {
    if let Some(value) = windows_cpu() { return value; }
    let Ok(text) = fs::read_to_string("/proc/stat") else { return 0 };
    let Some(line) = text.lines().next() else { return 0 };
    let nums: Vec<u64> = line.split_whitespace().skip(1).filter_map(|item| item.parse().ok()).collect();
    if nums.len() < 4 { return 0; }
    let idle = nums[3];
    let total: u64 = nums.iter().sum();
    let mut last = CPU_SAMPLE.lock().unwrap_or_else(|item| item.into_inner());
    let percent = if let Some((prev_idle, prev_total)) = *last {
        let idle_delta = idle.saturating_sub(prev_idle);
        let total_delta = total.saturating_sub(prev_total);
        if total_delta == 0 { 0 } else { (100 - idle_delta * 100 / total_delta) as u32 }
    } else { 0 };
    *last = Some((idle, total));
    percent
}

fn windows_cpu() -> Option<u32> {
    if !cfg!(windows) { return None; }
    let output = std::process::Command::new("wmic").args(["cpu", "get", "loadpercentage", "/value"]).output().ok()?;
    if !output.status.success() { return None; }
    let text = String::from_utf8_lossy(&output.stdout);
    text.lines().find_map(|line| line.strip_prefix("LoadPercentage=")).and_then(|value| value.trim().parse().ok())
}

static CPU_SAMPLE: std::sync::Mutex<Option<(u64, u64)>> = std::sync::Mutex::new(None);

fn nvidia() -> Option<(String, u64, u64, u64, i64)> {
    let mut programs = Vec::new();
    if let Some(path) = std::env::var_os("NVIDIA_SMI") {
        programs.push(path);
    }
    programs.push("nvidia-smi".into());
    programs.push(r"C:\Windows\System32\nvidia-smi.exe".into());
    programs.push(r"C:\Program Files\NVIDIA Corporation\NVSMI\nvidia-smi.exe".into());
    for program in programs {
        if program != "nvidia-smi" && !Path::new(&program).is_file() { continue; }
        let Ok(output) = std::process::Command::new(&program)
            .args(["--query-gpu=name,utilization.gpu,memory.used,memory.total,temperature.gpu", "--format=csv,noheader,nounits"])
            .output() else { continue };
        if !output.status.success() { continue; }
        let line = String::from_utf8_lossy(&output.stdout);
        let parts: Vec<&str> = line.lines().next()?.split(',').map(|item| item.trim()).collect();
        if parts.len() < 5 { continue; }
        let n = parts.len();
        let temp = parts[n - 1].parse().ok()?;
        let total = parts[n - 2].parse().ok()?;
        let used = parts[n - 3].parse().ok()?;
        let util = parts[n - 4].parse().ok()?;
        let name = parts[..n - 4].join(", ");
        return Some((name, util, used, total, temp));
    }
    None
}
