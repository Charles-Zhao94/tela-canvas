use serde_json::{json, Value};
use std::fs;
use std::path::{Path, PathBuf};

pub const FOLDERS: &[&str] = &[
    "checkpoints",
    "diffusion_models",
    "unet",
    "vae",
    "loras",
    "text_encoders",
    "clip",
    "upscale_models",
    "controlnet",
];

const EXTENSIONS: &[&str] = &["safetensors", "ckpt", "pt", "pth", "bin", "gguf", "sft"];

#[derive(Clone)]
pub struct IndexedFile {
    pub name: String,
    pub bytes: u64,
    pub path: String,
}

pub struct Scan {
    pub selected_root: String,
    pub selected_source: &'static str,
    pub candidates: Vec<Value>,
    pub extra: Vec<Value>,
    pub folders: Vec<(String, Vec<IndexedFile>)>,
}

pub fn search_roots(home: &Path) -> Vec<(&'static str, String, PathBuf)> {
    let mut roots = Vec::new();
    if let Some(profile) = std::env::var_os("USERPROFILE") {
        let profile = PathBuf::from(profile);
        roots.push(("windows", "%USERPROFILE%/Documents/ComfyUI".into(), profile.join("Documents").join("ComfyUI")));
        roots.push(("windows", "%USERPROFILE%/ComfyUI".into(), profile.join("ComfyUI")));
    } else {
        roots.push(("windows", "%USERPROFILE%/Documents/ComfyUI".into(), PathBuf::from("%USERPROFILE%/Documents/ComfyUI")));
        roots.push(("windows", "%USERPROFILE%/ComfyUI".into(), PathBuf::from("%USERPROFILE%/ComfyUI")));
    }
    roots.push(("linux", "~/ComfyUI".into(), home.join("ComfyUI")));
    roots.push(("linux", "~/Documents/ComfyUI".into(), home.join("Documents").join("ComfyUI")));
    roots.push(("linux", "/opt/ComfyUI".into(), PathBuf::from("/opt/ComfyUI")));
    roots.push(("mac", "~/Documents/ComfyUI".into(), home.join("Documents").join("ComfyUI")));
    roots.push(("mac", "~/ComfyUI".into(), home.join("ComfyUI")));
    roots
}

pub fn scan(manual: Option<&str>, saved: &str, home: &Path) -> Scan {
    let roots = search_roots(home);
    let candidates: Vec<Value> = roots.iter().map(|(platform, label, path)| {
        json!({"platform": platform, "path": label, "exists": path.is_dir()})
    }).collect();
    let chosen = manual.filter(|value| !value.trim().is_empty()).map(|value| expand(value.trim(), home))
        .or_else(|| {
            let saved = saved.trim();
            if saved.is_empty() { None } else { Some(expand(saved, home)) }
        })
        .or_else(|| roots.iter().find(|(_, _, path)| models_dir(path).is_some()).map(|(_, _, path)| path.clone()));
    let source = if manual.filter(|value| !value.trim().is_empty()).is_some() {
        "manual"
    } else if !saved.trim().is_empty() {
        "manual"
    } else if chosen.is_some() {
        "auto"
    } else {
        "unset"
    };
    let Some(root) = chosen else {
        return Scan {
            selected_root: String::new(),
            selected_source: source,
            candidates,
            extra: Vec::new(),
            folders: empty_folders(),
        };
    };
    let models = models_dir(&root).unwrap_or(root.join("models"));
    let mut folders = empty_folders();
    if models.is_dir() {
        for (name, files) in folders.iter_mut() {
            *files = read_folder(&models.join(name));
        }
    }
    let mut extra = Vec::new();
    for yaml in [root.join("extra_model_paths.yaml"), models.join("extra_model_paths.yaml")] {
        if !yaml.is_file() {
            continue;
        }
        match fs::read_to_string(&yaml) {
            Ok(text) => {
                let added = apply_extra(&text, &mut folders);
                extra.push(json!({"file": yaml.display().to_string(), "parsed": true, "note": format!("合并了 {added} 个额外目录")}));
            }
            Err(error) => extra.push(json!({"file": yaml.display().to_string(), "parsed": false, "note": error.to_string()})),
        }
    }
    if extra.is_empty() {
        extra.push(json!({"file": "extra_model_paths.yaml", "parsed": false, "note": "未找到 extra_model_paths.yaml"}));
    }
    Scan { selected_root: root.display().to_string(), selected_source: source, candidates, extra, folders }
}

pub fn resolve_checkpoint(task: &str, required: &[String], folders: &[(String, Vec<IndexedFile>)]) -> Option<String> {
    let pool: Vec<&IndexedFile> = folders.iter().filter(|(name, _)| matches!(name.as_str(), "checkpoints" | "diffusion_models" | "unet")).flat_map(|(_, files)| files).collect();
    for name in required {
        if name.to_ascii_lowercase().contains("vae") { continue; }
        if let Some(found) = pool.iter().find(|file| file.name == *name) {
            return Some(found.path.clone());
        }
    }
    let image = task == "t2i" || task == "edit";
    let mut best: Option<(&IndexedFile, i32)> = None;
    for file in pool {
        let name = file.name.to_ascii_lowercase();
        if name.contains("vae") { continue; }
        let mut score = 0;
        if image {
            if name.contains("image") { score += 5; }
            if name.contains("h3") || name.contains("minimax") { score += 2; }
            if name.contains("fl2va") || name.contains("video") || name.contains("ref2va") { score -= 4; }
        } else if name.contains("fl2va") || name.contains("ref2va") || name.contains("video") {
            score += 5;
        }
        if score > 0 && score > best.map(|item| item.1).unwrap_or(0) {
            best = Some((file, score));
        }
    }
    best.map(|item| item.0.path.clone())
}

pub fn missing<'a>(required: &'a [String], folders: &[(String, Vec<IndexedFile>)]) -> Vec<&'a str> {
    required.iter().filter(|name| !folders.iter().any(|(_, files)| files.iter().any(|file| file.name == **name))).map(String::as_str).collect()
}

fn empty_folders() -> Vec<(String, Vec<IndexedFile>)> {
    FOLDERS.iter().map(|name| ((*name).to_string(), Vec::new())).collect()
}

fn expand(path: &str, home: &Path) -> PathBuf {
    if let Some(rest) = path.strip_prefix("~/") {
        return home.join(rest);
    }
    if path == "~" {
        return home.to_path_buf();
    }
    PathBuf::from(path)
}

fn models_dir(root: &Path) -> Option<PathBuf> {
    let nested = root.join("models");
    if FOLDERS.iter().any(|name| nested.join(name).is_dir()) {
        return Some(nested);
    }
    if FOLDERS.iter().any(|name| root.join(name).is_dir()) {
        return Some(root.to_path_buf());
    }
    None
}

fn read_folder(dir: &Path) -> Vec<IndexedFile> {
    let mut files = Vec::new();
    collect(dir, 0, &mut files);
    files.sort_by(|a, b| a.name.cmp(&b.name));
    files
}

fn collect(dir: &Path, depth: usize, out: &mut Vec<IndexedFile>) {
    if depth > 4 || !dir.is_dir() {
        return;
    }
    let Ok(entries) = fs::read_dir(dir) else { return };
    for entry in entries.flatten() {
        let path = entry.path();
        let name = entry.file_name().to_string_lossy().to_string();
        if name.starts_with('.') {
            continue;
        }
        if path.is_dir() {
            collect(&path, depth + 1, out);
        } else if path.is_file() && is_model(&name) {
            let bytes = entry.metadata().map(|meta| meta.len()).unwrap_or(0);
            out.push(IndexedFile { name, bytes, path: path.display().to_string() });
        }
    }
}

fn is_model(name: &str) -> bool {
    name.rsplit('.').next().is_some_and(|ext| EXTENSIONS.iter().any(|item| ext.eq_ignore_ascii_case(item)))
}

fn apply_extra(text: &str, folders: &mut [(String, Vec<IndexedFile>)]) -> usize {
    let Ok(value) = serde_yaml::from_str::<serde_yaml::Value>(text) else { return 0 };
    let Some(map) = value.as_mapping() else { return 0 };
    let mut added = 0;
    for (_, config) in map {
        let Some(config) = config.as_mapping() else { continue };
        let base = config.get(serde_yaml::Value::String("base_path".into())).and_then(|item| item.as_str()).unwrap_or("");
        for (name, files) in folders.iter_mut() {
            let Some(relative) = config.get(serde_yaml::Value::String(name.clone())).and_then(|item| item.as_str()) else { continue };
            let path = if Path::new(relative).is_absolute() {
                PathBuf::from(relative)
            } else if base.is_empty() {
                continue;
            } else {
                Path::new(base).join(relative)
            };
            if path.is_dir() {
                files.extend(read_folder(&path));
                added += 1;
            }
        }
    }
    for (_, files) in folders.iter_mut() {
        files.sort_by(|a, b| a.path.cmp(&b.path));
        files.dedup_by(|a, b| a.path == b.path);
    }
    added
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::io::Write;

    #[test]
    fn scans_a_tree_and_extra_yaml() {
        let root = std::env::temp_dir().join(format!("tela-comfy-{}", std::process::id()));
        let _ = fs::remove_dir_all(&root);
        fs::create_dir_all(root.join("models/checkpoints")).unwrap();
        fs::create_dir_all(root.join("models/vae")).unwrap();
        fs::write(root.join("models/checkpoints/fasth3-q8.safetensors"), b"weights").unwrap();
        let extra_root = root.join("extra");
        fs::create_dir_all(extra_root.join("loras")).unwrap();
        fs::write(extra_root.join("loras/detail-xl.safetensors"), b"lora").unwrap();
        let mut yaml = fs::File::create(root.join("extra_model_paths.yaml")).unwrap();
        write!(yaml, "other:\n  base_path: {}\n  loras: loras\n", extra_root.display()).unwrap();
        let found = scan(Some(root.to_str().unwrap()), "", &root);
        assert_eq!(found.selected_source, "manual");
        let checkpoints = found.folders.iter().find(|(name, _)| name == "checkpoints").unwrap();
        assert_eq!(checkpoints.1[0].name, "fasth3-q8.safetensors");
        assert!(checkpoints.1[0].path.contains("fasth3-q8.safetensors"));
        let loras = found.folders.iter().find(|(name, _)| name == "loras").unwrap();
        assert_eq!(loras.1[0].name, "detail-xl.safetensors");
        assert!(missing(&["fasth3-q8.safetensors".into(), "missing.safetensors".into()], &found.folders).contains(&"missing.safetensors"));
        fs::write(root.join("models/checkpoints/minimax-h3-image-int4.safetensors"), b"image").unwrap();
        let again = scan(Some(root.to_str().unwrap()), "", &root);
        let resolved = resolve_checkpoint("t2i", &["h3-image-int8.safetensors".into()], &again.folders);
        assert!(resolved.unwrap().contains("minimax-h3-image-int4"));
        let _ = fs::remove_dir_all(&root);
    }
}
